'use strict';

/**
 * MiKhoral: Electron main process
 *
 *   - One main window (same reveal pattern as the other Mi apps: born at
 *     work-area size, maximized at opacity 0, then revealed; 10 s failsafe).
 *     Maximized on Windows and Mac alike.
 *   - Library files: open and save, and the recent list for the start screen.
 *     Each library lives in its own folder (MiKhoral_Scope.md §3):
 *       <Name>/<Name>.mikhoral   (JSON)
 *       <Name>/programs/         printed / exported programs (Phase 3)
 *       <Name>/scores/           octavo PDFs
 *       <Name>/recordings/       reference recordings
 *       <Name>/part tracks/      rehearsal part tracks
 *       <Name>/reports/          CSV and PDF reports; reports/labels/ the label PDFs
 *   - Attached files: copied into the library's folders, opened in the
 *     computer's own app, and copied along on Save As to a new folder.
 *   - CSV import (read a file) and export (into reports/)
 *   - MiKast link (Phase 2): borrowers read from .mikast files, read only.
 *     Sign-in numbers are passed to the page for Fast Scan and never saved.
 *   - Menu bar, double-clicked files, close requests to the page first:
 *     the same as the other Mi apps (2026-11-20).
 *
 * Nothing here uploads anything.
 */

const { app, BrowserWindow, ipcMain, dialog, screen, shell, Menu, nativeImage } = require('electron');
const path = require('path');
const fs   = require('fs');

// Same Windows DPI handling as MiKonsole
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('high-dpi-support', 'true');
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
}

const FILE_EXT    = 'mikhoral';
const REPORT_DIR  = 'reports';
// The library's folders (Scope decision 2). 'programs' fills in Phase 3.
const LIB_DIRS    = ['programs', 'scores', 'recordings', 'part tracks', REPORT_DIR];
const ATT_DIRS    = { score: 'scores', recording: 'recordings', parttrack: 'part tracks' };
const ATT_EXTS    = {
  score:     ['pdf'],
  recording: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'aif', 'aiff', 'wma', 'mp4', 'm4v', 'mov', 'webm', 'mid', 'midi'],
  parttrack: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'aif', 'aiff', 'wma', 'mp4', 'm4v', 'mov', 'webm', 'mid', 'midi']
};
const ATT_MAX     = 2 * 1024 * 1024 * 1024;      // 2 GB a file
const ATT_REL_RX  = /^(scores|recordings|part tracks|program art)\/[^\\/:*?"<>|\x00-\x1f]{1,200}$/;
const ART_DIR     = 'program art';             // pictures for printed programs (Phase 3c)
const IMPORT_EXTS = ['csv', 'txt', 'tsv'];
// File version: 2 adds title IDs, copies, loans and MiKast links (Phase 2); 3 programs and
// history (3a); 4 printed programs (3c: program.booklet, bookletDefaults); 5 festivals
// (Phase 4: doc.festivals, festivalDefaults, festival history); 6 the PML list (4b: doc.pml); 7 orders (Phase 5: doc.wish, doc.orders,
// title.purchases). A file newer
// than this build knows is refused, so an older copy can't open it and drop what it
// doesn't know on save.
const FILE_VERSION = 7;

let mainWindow = null;
let allowClose = false;

// ── Window ────────────────────────────────────────────────────────────────
function createMainWindow() {
  const iconPath = path.join(__dirname, 'icon.png');

  let bounds = null;
  try {
    bounds = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  } catch (err) {
    console.error('[main] could not read display work area:', err);
  }

  const win = new BrowserWindow({
    ...(bounds ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
               : { width: 1600, height: 900 }),
    minWidth: 1100,
    minHeight: 680,
    title: 'MiKhoral',
    backgroundColor: '#141414',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    show: false,
    opacity: 0,
    // Closable: the title-bar X, Alt+F4 and taskbar Close all reach the 'close'
    // handler below, which hands them to the page's Exit (Save changes? / Exit?).
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  win.setMenuBarVisibility(false);
  // A file or link dropped where the page doesn't take it must not replace the page (unsaved work)
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile(path.join(__dirname, 'index.html'));

  let revealed = false;
  const forceReveal = () => {
    if (revealed || win.isDestroyed()) return;
    revealed = true;
    try { win.setOpacity(1); } catch (_) {}
    if (!win.isVisible()) win.show();
  };
  const failsafe = setTimeout(() => {
    console.error('[main] ready-to-show did not fire within 10s; forcing reveal');
    forceReveal();
  }, 10000);

  win.once('ready-to-show', () => {
    clearTimeout(failsafe);
    win.maximize();
    win.show();
    setTimeout(forceReveal, 250);
  });

  // Close goes through the page so it can ask about unsaved changes.
  // A crashed or never-loaded page must not be able to block closing.
  win.on('close', (e) => {
    if (allowClose) return;
    const wc = win.webContents;
    if ((typeof wc.isCrashed === 'function' && wc.isCrashed()) || wc.isLoading()) return;
    e.preventDefault();
    wc.send('app:close-request');
  });
  win.on('session-end', () => { allowClose = true; releaseWindows(); });
  win.on('closed', () => { clearTimeout(failsafe); if (mainWindow === win) mainWindow = null; });

  return win;
}

// ── Helpers ───────────────────────────────────────────────────────────────
function writeFileAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}
function busyErr(err) { return !!(err && (err.code === 'EBUSY' || err.code === 'EPERM')); }
function errText(err) { return (err && err.message) || String(err); }

function settingsPath() { return path.join(app.getPath('userData'), 'mikhoral-settings.json'); }
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) || {}; } catch (_) { return {}; }
}
function writeSettings(obj) {
  try { writeFileAtomic(settingsPath(), JSON.stringify(obj, null, 2)); } catch (_) {}
}

// ── Remembered folders: file dialogs open where you were last ────────────
// 'files' = the folder that holds the library folders; 'import' = last CSV folder; 'attach' = last attached file's folder.
function rememberedDir(kind) {
  const d = (readSettings().dirs || {})[kind];
  try { if (d && fs.statSync(d).isDirectory()) return d; } catch (_) {}
  return app.getPath('documents');
}
function rememberDir(kind, dir) {
  if (!dir) return;
  const s = readSettings();
  s.dirs = Object.assign({}, s.dirs, { [kind]: dir });
  writeSettings(s);
}
// <Files>/<Name>/<Name>.mikhoral -> <Files> (a file not in its own folder -> its folder)
function filesDirOf(p) {
  const dir = path.dirname(p);
  return path.basename(dir) === path.basename(p, path.extname(p)) ? path.dirname(dir) : dir;
}
// A saved library file path the page sent, checked
function libPath(p) {
  return typeof p === 'string' && p && path.extname(p).toLowerCase() === '.' + FILE_EXT && path.isAbsolute(p) ? p : null;
}
// A file name that is safe on Windows and Mac
function cleanName(name, fallback) {
  const s = String(name || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 150);
  return s || fallback;
}

// ── Recent files, for the start screen ────────────────────────────────────
const RECENT_MAX = 8;
function recentList() {
  const r = readSettings().recents;
  return Array.isArray(r) ? r.filter(x => x && typeof x.path === 'string' && x.path) : [];
}
function addRecent(p) {
  const s = readSettings();
  const key = q => path.resolve(q).toLowerCase();
  s.recents = [{ path: p, name: path.basename(p, path.extname(p)) }]
    .concat(recentList().filter(x => key(x.path) !== key(p)))
    .slice(0, RECENT_MAX);
  writeSettings(s);
  try { app.addRecentDocument(s.recents[0].path); } catch (_) {}   // Windows Jump List / Mac Dock menu
  installAppMenu();                                                // File > Open Recent
}

// ── IPC: library files ────────────────────────────────────────────────────
function readLibFile(p) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return { error: `"${path.basename(p)}" is no longer there. It may have been moved or deleted.` };
    return { error: 'Could not read the MiKhoral file: ' + errText(err) };
  }
  if (!data || data.format !== 'mikhoral' || !Array.isArray(data.titles) || !Array.isArray(data.fields)) {
    return { error: 'Not a MiKhoral file.' };
  }
  if (Number(data.version) > FILE_VERSION) {
    return { error: `"${path.basename(p)}" was saved by a newer MiKhoral. Update MiKhoral on this computer to open it.` };
  }
  rememberDir('files', filesDirOf(p));
  addRecent(p);
  return { file: data, filePath: p };
}

ipcMain.handle('file:open', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Library',
    defaultPath: rememberedDir('files'),
    filters: [{ name: 'MiKhoral library', extensions: [FILE_EXT] }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  return readLibFile(r.filePaths[0]);
});

// The start screen's list: files that are still there
ipcMain.handle('file:recents', () => recentList()
  .filter(x => { try { return fs.statSync(x.path).isFile(); } catch (_) { return false; } })
  .map(x => ({ path: x.path, name: String(x.name || path.basename(x.path, path.extname(x.path))), folder: path.dirname(x.path) })));

// Open one of them. Only paths on the recent list (or double-clicked), so the page can't ask for any file.
ipcMain.handle('file:openPath', (_e, p) => {
  p = String(p || '');
  if (!recentList().some(x => x.path === p) && !launchPaths.has(p)) return { error: 'That file is not on the recent list.' };
  return readLibFile(p);
});

ipcMain.handle('file:save', async (_e, data, existingPath, opts) => {
  let filePath = libPath(existingPath);

  if (!filePath) {
    const base0 = cleanName(data && data.name, 'Untitled Library');
    const r = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Library (a folder is created for it)',
      defaultPath: path.join(rememberedDir('files'), base0 + '.' + FILE_EXT),
      filters: [{ name: 'MiKhoral library', extensions: [FILE_EXT] }]
    });
    if (r.canceled || !r.filePath) return { canceled: true };

    let chosen = r.filePath;
    if (path.extname(chosen).toLowerCase() !== '.' + FILE_EXT) chosen += '.' + FILE_EXT;
    const base = path.basename(chosen, path.extname(chosen));
    const dir  = path.dirname(chosen);

    // Each library lives in its own folder: <Name>/<Name>.mikhoral + its folders
    const ownDir = path.basename(dir) === base ? dir : path.join(dir, base);
    filePath = path.join(ownDir, base + '.' + FILE_EXT);
    if (filePath !== chosen && fs.existsSync(filePath)) {
      const c = dialog.showMessageBoxSync(mainWindow, {
        type: 'warning', buttons: ['Replace', 'Cancel'], defaultId: 1, cancelId: 1,
        message: `A MiKhoral library named "${base}" already exists in that location.`,
        detail: 'Replace it?'
      });
      if (c !== 0) return { canceled: true };
    }
  }

  const ownDir = path.dirname(filePath);
  try {
    for (const d of LIB_DIRS) fs.mkdirSync(path.join(ownDir, d), { recursive: true });
  } catch (err) {
    return { error: 'Could not create the library folder: ' + errText(err) };
  }

  const out = JSON.parse(JSON.stringify(data));
  out.format  = 'mikhoral';
  out.version = FILE_VERSION;
  out.savedAt = new Date().toISOString();

  rememberDir('files', filesDirOf(filePath));
  try {
    writeFileAtomic(filePath, JSON.stringify(out, null, 2));
  } catch (err) {
    return { error: busyErr(err) ? 'The library file is in use by another program. Close it and try again.' : 'Could not write the library file: ' + errText(err) };
  }
  addRecent(filePath);

  // Save As to another folder: the attached files come along
  let missingFiles = 0;
  const from = libPath(opts && opts.from);
  if (from && path.dirname(from).toLowerCase() !== ownDir.toLowerCase()) {
    try { missingFiles = await copyAttachments(out, path.dirname(from), ownDir); }
    catch (err) { console.error('[main] attachments after Save As:', err); }
  }
  return { filePath, missingFiles };
});

// ── Attached files (Scope §4c) ────────────────────────────────────────────
// Stored in the library file as paths relative to the library folder
// ("scores/Gloria - Rutter.pdf"), so the folder can move between computers.
function attRefs(d) {
  const out = new Set();
  (d && Array.isArray(d.titles) ? d.titles : []).forEach(t => {
    (Array.isArray(t.files) ? t.files : []).forEach(f => { if (f && typeof f.rel === 'string' && ATT_REL_RX.test(f.rel)) out.add(f.rel); });
  });
  // Printed programs' pictures (Phase 3c)
  artRefs(d).forEach(r => out.add(r));
  return [...out];
}
function artRefs(d) {
  const out = new Set();
  const add = r => { if (typeof r === 'string' && r.startsWith(ART_DIR + '/') && ATT_REL_RX.test(r)) out.add(r); };
  const fromBk = b => {
    if (!b || typeof b !== 'object') return;
    if (b.cover) { add(b.cover.art); add(b.cover.logo); }
    add(b.logo);
    (Array.isArray(b.bios) ? b.bios : []).forEach(x => x && add(x.photo));
    (Array.isArray(b.ads) ? b.ads : []).forEach(x => x && add(x.art));
  };
  (d && Array.isArray(d.programs) ? d.programs : []).forEach(p => p && fromBk(p.booklet));
  fromBk(d && d.bookletDefaults);
  return [...out];
}
function attFull(libDir, rel) {
  if (typeof rel !== 'string' || !ATT_REL_RX.test(rel) || rel.split('/').some(seg => seg === '..' || seg === '.')) return null;
  const full = path.join(libDir, ...rel.split('/'));
  const rootOk = path.resolve(full).toLowerCase().startsWith(path.resolve(libDir).toLowerCase() + path.sep.toLowerCase());
  return rootOk ? full : null;
}
async function copyAttachments(d, fromDir, toDir) {
  let missing = 0;
  for (const rel of attRefs(d)) {
    const src = attFull(fromDir, rel), dst = attFull(toDir, rel);
    if (!src || !dst) continue;
    if (fs.existsSync(dst)) continue;
    if (!fs.existsSync(src)) { missing++; continue; }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    await fs.promises.copyFile(src, dst);
  }
  return missing;
}
// "<Title> - <original name>", unless the name already has the title in it; (2), (3)… if taken
function attTarget(dir, srcPath, titleName) {
  const ext = path.extname(srcPath);
  let base = path.basename(srcPath, ext);
  const t = cleanName(titleName, '');
  if (t && !base.toLowerCase().includes(t.toLowerCase())) base = `${t} - ${base}`;
  base = cleanName(base, 'File');
  let name = base + ext, n = 2;
  while (fs.existsSync(path.join(dir, name))) name = `${base} (${n++})${ext}`;
  return path.join(dir, name);
}
async function attCopyIn(libFile, kind, srcPaths, titleName) {
  const libDir = path.dirname(libFile);
  const sub = ATT_DIRS[kind];
  const out = [];
  for (const src of srcPaths) {
    const name = path.basename(String(src || ''));
    try {
      const ext = path.extname(name).toLowerCase().replace(/^\./, '');
      if (!ATT_EXTS[kind].includes(ext)) { out.push({ name, error: `${name}: not a ${kind === 'score' ? 'PDF' : 'sound or video'} file.` }); continue; }
      const st = fs.statSync(src);
      if (!st.isFile()) { out.push({ name, error: `${name}: not a file.` }); continue; }
      if (st.size > ATT_MAX) { out.push({ name, error: `${name}: over 2 GB.` }); continue; }
      const dir = path.join(libDir, sub);
      fs.mkdirSync(dir, { recursive: true });
      // Already in this folder (chosen from it): link it as it is
      let target;
      if (path.resolve(path.dirname(src)).toLowerCase() === path.resolve(dir).toLowerCase()) target = src;
      else { target = attTarget(dir, src, titleName); await fs.promises.copyFile(src, target, fs.constants.COPYFILE_EXCL); }
      out.push({ name, rel: sub + '/' + path.basename(target), size: st.size });
    } catch (err) {
      out.push({ name, error: busyErr(err) ? `${name} is in use by another program.` : `${name}: ${errText(err)}` });
    }
  }
  return out;
}
const ATT_PICK_NAME = { score: 'Score PDFs', recording: 'Reference recordings', parttrack: 'Part tracks' };
ipcMain.handle('att:choose', async (_e, libFile, kind, titleName) => {
  libFile = libPath(libFile);
  if (!libFile || !ATT_DIRS[kind]) return { error: 'Save the library first.' };
  const r = await dialog.showOpenDialog(mainWindow, {
    title: `Add ${ATT_PICK_NAME[kind]}`,
    defaultPath: rememberedDir('attach'),
    filters: [{ name: ATT_PICK_NAME[kind], extensions: ATT_EXTS[kind] }],
    properties: ['openFile', 'multiSelections']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  rememberDir('attach', path.dirname(r.filePaths[0]));
  return { files: await attCopyIn(libFile, kind, r.filePaths.slice(0, 50), titleName) };
});
// Files dropped on the card: the page gives their paths (preload webUtils.getPathForFile)
ipcMain.handle('att:addPaths', async (_e, libFile, kind, paths, titleName) => {
  libFile = libPath(libFile);
  if (!libFile || !ATT_DIRS[kind]) return { error: 'Save the library first.' };
  const list = (Array.isArray(paths) ? paths : []).map(String).filter(p => p && path.isAbsolute(p)).slice(0, 50);
  if (!list.length) return { files: [] };
  return { files: await attCopyIn(libFile, kind, list, titleName) };
});
// Which of these are missing from the folder?
ipcMain.handle('att:check', (_e, libFile, rels) => {
  libFile = libPath(libFile);
  if (!libFile) return { missing: [] };
  const dir = path.dirname(libFile);
  const missing = (Array.isArray(rels) ? rels : []).slice(0, 20000).filter(rel => {
    const full = attFull(dir, String(rel || ''));
    try { return !full || !fs.statSync(full).isFile(); } catch (_) { return true; }
  });
  return { missing };
});
ipcMain.handle('att:open', async (_e, libFile, rel) => {
  libFile = libPath(libFile);
  const full = libFile && attFull(path.dirname(libFile), String(rel || ''));
  if (!full || !fs.existsSync(full)) return { error: 'That file is not in the library folder any more.' };
  const err = await shell.openPath(full);
  return err ? { error: err } : { ok: true };
});
ipcMain.handle('att:reveal', (_e, libFile, rel) => {
  libFile = libPath(libFile);
  const full = libFile && attFull(path.dirname(libFile), String(rel || ''));
  if (!full || !fs.existsSync(full)) return { error: 'That file is not in the library folder any more.' };
  shell.showItemInFolder(full);
  return { ok: true };
});
// ── Cover thumbnails of score PDFs (thumbs.js draws them in the page) ──
// The page gets the PDF's bytes to draw page 1, and saves the picture back as
// <library>/thumbs/<pdf name>.jpg. A thumbnail older than its PDF is drawn again.
const THUMB_DIR = 'thumbs';
function thumbPath(libDir, rel) { return path.join(libDir, THUMB_DIR, path.basename(rel).replace(/\.pdf$/i, '') + '.jpg'); }
ipcMain.handle('att:bytes', async (_e, libFile, rel) => {
  libFile = libPath(libFile);
  const full = libFile && attFull(path.dirname(libFile), String(rel || ''));
  if (!full || !/\.pdf$/i.test(full)) return { error: 'Not a score PDF.' };
  try {
    const st = fs.statSync(full);
    if (st.size > 200 * 1024 * 1024) return { error: 'Too large.' };
    const buf = await fs.promises.readFile(full);
    return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) };
  } catch (err) { return { error: errText(err) }; }
});
ipcMain.handle('thumb:get', (_e, libFile, rel) => {
  libFile = libPath(libFile);
  const full = libFile && attFull(path.dirname(libFile), String(rel || ''));
  if (!full) return { none: true };
  const tp = thumbPath(path.dirname(libFile), rel);
  try {
    const tst = fs.statSync(tp), pst = fs.statSync(full);
    if (tst.mtimeMs + 1000 < pst.mtimeMs) return { none: true };          // the PDF was replaced
    return { url: require('url').pathToFileURL(tp).href + '?v=' + Math.round(tst.mtimeMs) };
  } catch (_) { return { none: true }; }
});
ipcMain.handle('thumb:save', (_e, libFile, rel, dataUrl) => {
  libFile = libPath(libFile);
  const full = libFile && attFull(path.dirname(libFile), String(rel || ''));
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!full || !m) return { error: 'Not a thumbnail.' };
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 2 * 1024 * 1024) return { error: 'Too large.' };
  const tp = thumbPath(path.dirname(libFile), rel);
  try {
    fs.mkdirSync(path.dirname(tp), { recursive: true });
    writeFileAtomicBin(tp, buf);
    return { url: require('url').pathToFileURL(tp).href + '?v=' + Date.now() };
  } catch (err) { return { error: errText(err) }; }
});
function writeFileAtomicBin(file, buf) { const tmp = file + '.tmp'; fs.writeFileSync(tmp, buf); fs.renameSync(tmp, file); }

// ── Pictures for printed programs (Phase 3c) ───────────────────────────
// Copied into <library>/program art/, made no larger than 2400 px (300 dpi at 8 in),
// PNG kept as PNG (a logo's clear background), anything else saved as JPEG.
ipcMain.handle('art:choose', async (_e, libFile, label) => {
  libFile = libPath(libFile);
  if (!libFile || !fs.existsSync(libFile)) return { error: 'Save the library first.' };
  const r = await dialog.showOpenDialog(mainWindow, {
    title: String(label || 'A picture'), defaultPath: rememberedDir('art'),
    filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg'] }], properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  const src = r.filePaths[0];
  rememberDir('art', path.dirname(src));
  try {
    let img = nativeImage.createFromPath(src);
    if (img.isEmpty()) return { error: `${path.basename(src)} can’t be read as a picture (PNG or JPEG).` };
    const { width, height } = img.getSize();
    const big = Math.max(width, height);
    if (big > 2400) img = img.resize(width >= height ? { width: 2400, quality: 'best' } : { height: 2400, quality: 'best' });
    const png = /\.png$/i.test(src);
    const buf = png ? img.toPNG() : img.toJPEG(90);
    const dir = path.join(path.dirname(libFile), ART_DIR);
    fs.mkdirSync(dir, { recursive: true });
    const base = cleanName(path.basename(src, path.extname(src)), 'Picture'), ext = png ? '.png' : '.jpg';
    let name = base + ext, n = 2;
    while (fs.existsSync(path.join(dir, name))) name = `${base} (${n++})${ext}`;
    writeFileAtomicBin(path.join(dir, name), buf);
    const rel = ART_DIR + '/' + name;
    const s = img.getSize();
    return { rel, url: require('url').pathToFileURL(path.join(dir, name)).href, w: s.width, h: s.height };
  } catch (err) { return { error: 'Could not copy the picture: ' + errText(err) }; }
});
// ── A printed program as a Word file (booklet-docx.js builds the parts) ──
// Into <Name>/programs/<school year>/. The page gives document.xml with {{IMG:n}} marks and
// each picture's box in inches; here each picture is sized to fit its box and packed.
function crc32(buf) {
  let c, crc = 0xFFFFFFFF;
  if (!crc32.t) { crc32.t = new Uint32Array(256); for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crc32.t[n] = c >>> 0; } }
  for (let i = 0; i < buf.length; i++) crc = crc32.t[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
// A .zip of [{ name, data:Buffer }] (deflated; the dates are today's)
function zipBuffers(files) {
  const zlib = require('zlib');
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const local = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const raw = f.data, comp = zlib.deflateRawSync(raw), crc = crc32(raw);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt16LE(dosTime, 10); h.writeUInt16LE(dosDate, 12); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    local.push(h, name, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt16LE(dosTime, 12); c.writeUInt16LE(dosDate, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + comp.length;
  }
  const cen = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cen.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cen, end]);
}
ipcMain.handle('report:docx', async (_e, filePath, year, fileName, parts) => {
  const base = reportsDirOf(filePath);
  if (!base) return { error: 'The library has not been saved.' };
  const name = cleanName(fileName, 'Program.docx');
  if (!/\.docx$/i.test(name)) return { error: 'Only .docx files.' };
  if (!parts || typeof parts.document !== 'string' || typeof parts.styles !== 'string' || parts.document.length > 40 * 1024 * 1024) return { error: 'Nothing to save.' };
  const libDir = path.dirname(filePath);
  const dir = path.join(path.dirname(base), PROGRAM_DIR, cleanName(year, 'Programs'));
  const EMU = 914400;
  const media = [], rels = [];
  let missing = 0, docPr = 100;
  const byRel = new Map();
  const pics = (Array.isArray(parts.images) ? parts.images : []).slice(0, 300).map(im => {
    const rel = typeof im.rel === 'string' && im.rel.startsWith(ART_DIR + '/') ? im.rel : '';
    const full = rel ? attFull(libDir, rel) : null;
    if (!full || !fs.existsSync(full)) { missing++; return ''; }
    let m = byRel.get(rel);
    if (!m) {
      const img = nativeImage.createFromPath(full);
      if (img.isEmpty()) { missing++; return ''; }
      const ext = /\.png$/i.test(full) ? 'png' : 'jpeg';
      m = { id: 'rIdImg' + (media.length + 1), file: `image${media.length + 1}.${ext === 'png' ? 'png' : 'jpg'}`, size: img.getSize() };
      media.push({ name: 'word/media/' + m.file, data: fs.readFileSync(full) });
      rels.push(`<Relationship Id="${m.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.file}"/>`);
      byRel.set(rel, m);
    }
    const bw = Math.max(0.2, Number(im.w) || 1), bh = Math.max(0.2, Number(im.h) || 1);
    const k = Math.min(bw / m.size.width, bh / m.size.height);
    const cx = Math.round(m.size.width * k * EMU), cy = Math.round(m.size.height * k * EMU);
    const id = ++docPr;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/>`
      + `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">`
      + `<pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${m.file}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${m.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
      + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  });
  const document = parts.document.replace(/\{\{IMG:(\d+)\}\}/g, (mm, n) => pics[Number(n)] || '');
  const files = [
    { name: '[Content_Types].xml', data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`) },
    { name: '_rels/.rels', data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`) },
    { name: 'docProps/core.xml', data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${String(name).replace(/\.docx$/i, '').replace(/[<>&"]/g, '')}</dc:title><dc:creator>MiKhoral</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:created></cp:coreProperties>`) },
    { name: 'word/document.xml', data: Buffer.from(document) },
    { name: 'word/styles.xml', data: Buffer.from(parts.styles) },
    { name: 'word/footer1.xml', data: Buffer.from(String(parts.footer || '')) },
    { name: 'word/_rels/document.xml.rels', data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdFooter1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>${rels.join('')}</Relationships>`) },
    ...media
  ];
  const target = path.join(dir, name);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(target + '.tmp', zipBuffers(files));
    fs.renameSync(target + '.tmp', target);
    return { path: target, missing };
  } catch (err) {
    return { error: busyErr(err) ? `${name} is open in another program (Word?). Close it and try again.` : 'Could not save the Word file: ' + errText(err) };
  }
});
// rel -> file URL ('' when the file isn't there)
ipcMain.handle('art:urls', (_e, libFile, rels) => {
  libFile = libPath(libFile);
  const out = {};
  if (!libFile || !Array.isArray(rels)) return out;
  rels.slice(0, 500).forEach(rel => {
    const full = typeof rel === 'string' && rel.startsWith(ART_DIR + '/') ? attFull(path.dirname(libFile), rel) : null;
    let url = '';
    try { if (full && fs.existsSync(full)) url = require('url').pathToFileURL(full).href + '?v=' + Math.round(fs.statSync(full).mtimeMs); } catch (_) {}
    out[rel] = url;
  });
  return out;
});

// The library folder in Explorer / Finder
ipcMain.handle('lib:reveal', (_e, libFile) => {
  libFile = libPath(libFile);
  if (!libFile || !fs.existsSync(libFile)) return { error: 'Save the library first.' };
  shell.showItemInFolder(libFile);
  return { ok: true };
});

// A web link opens in the browser (web addresses only)
ipcMain.handle('link:open', async (_e, url) => {
  try { const u = new URL(String(url || '')); if (u.protocol === 'http:' || u.protocol === 'https:') { await shell.openExternal(u.href); return true; } } catch (_) {}
  return false;
});

// ── IPC: MiKast link (Phase 2): borrowers, read only ─────────────────────
// The page gets only what MiKhoral uses: the production's id, name, save time,
// sign-in number mode and groups, and each person's id, name, section, groups,
// active flag and sign-in number (for finding them by a scanned student ID in
// Fast Scan; the page never saves it). No phone numbers, emails or attendance.
function mikastSummary(prod, prodPath) {
  const s = v => (v == null ? '' : String(v));
  return {
    id: s(prod.id),
    name: path.basename(prodPath, path.extname(prodPath)),      // MiKast names a production by its file
    savedAt: s(prod.savedAt),
    numbers: prod.numbers && prod.numbers.mode === 'school' ? 'school' : 'random',
    groups: (Array.isArray(prod.groups) ? prod.groups : []).filter(g => g && typeof g === 'object' && g.id)
      .map(g => ({ id: s(g.id), name: s(g.name) || 'Group' })),
    people: (Array.isArray(prod.people) ? prod.people : []).filter(p => p && typeof p === 'object' && p.id)
      .map(p => ({ id: s(p.id), first: s(p.first).trim(), last: s(p.last).trim(), section: s(p.section).trim(),
        groups: Array.isArray(p.groups) ? p.groups.map(s) : [], active: p.active !== false,
        number: /^\d{4,10}$/.test(s(p.number).trim()) ? s(p.number).trim() : '' }))
  };
}
function readMikast(p) {
  if (typeof p !== 'string' || path.extname(p).toLowerCase() !== '.mikast') return { error: 'Not a MiKast production file.' };
  if (!fs.existsSync(p)) return { missing: true };
  let prod;
  try { prod = JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (err) {
    return { error: busyErr(err) ? 'The MiKast file is in use. Try again in a moment.' : 'Could not read the MiKast file: ' + errText(err) };
  }
  if (!prod || prod.format !== 'mikast' || !Array.isArray(prod.people)) return { error: 'Not a MiKast production file.' };
  return { prod: mikastSummary(prod, p) };
}
ipcMain.handle('mikast:pick', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Borrowers from MiKast',
    defaultPath: rememberedDir('mikast'),
    filters: [{ name: 'MiKast Production', extensions: ['mikast'] }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  const p = r.filePaths[0];
  rememberDir('mikast', filesDirOf(p));
  const out = readMikast(p);
  return out.prod ? { path: p, prod: out.prod } : out;
});
ipcMain.handle('mikast:read', (_e, p) => readMikast(p));

// ── IPC: CSV import ───────────────────────────────────────────────────────
ipcMain.handle('import:pick', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Import Titles (CSV)',
    defaultPath: rememberedDir('import'),
    filters: [{ name: 'CSV or text', extensions: IMPORT_EXTS }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  const p = r.filePaths[0];
  rememberDir('import', path.dirname(p));
  try {
    const st = fs.statSync(p);
    if (st.size > 20 * 1024 * 1024) return { error: `"${path.basename(p)}" is too large for a library list (over 20 MB).` };
    const buf = fs.readFileSync(p);
    let text = buf.toString('utf8');
    // Not UTF-8 (an older Excel "CSV" is Windows-1252): read it that way so é and ñ survive
    if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    return { name: path.basename(p), text };
  } catch (err) {
    return { error: busyErr(err) ? `"${path.basename(p)}" is open in another program (Excel?). Close it and try again.` : 'Could not read the file: ' + errText(err) };
  }
});

// ── IPC: the MSHSAA Prescribed Graded Music List (Phase 4b) ───────────────
// An .xlsx is a zip of XML parts: the parts a sheet needs go to the page, which reads
// them with DOMParser (khor-io.js pmlRowsFromXlsx). A CSV or text file goes as text.
// No package: the zip is read here with zlib (inflateRaw), like the .docx writer.
function unzipParts(buf, want) {
  let e = buf.length - 22;
  const stop = Math.max(0, buf.length - 22 - 65535);
  while (e >= stop && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < stop) throw new Error('not a zip');
  const n = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const zlib = require('zlib');
  const out = {};
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (!want(name)) continue;
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('bad zip entry');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + csize);
    const raw = method === 0 ? data : method === 8 ? zlib.inflateRawSync(data) : null;
    if (raw) out[name] = raw.toString('utf8');
  }
  return out;
}
ipcMain.handle('pml:pick', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Import the Prescribed Graded Music List',
    defaultPath: rememberedDir('import'),
    filters: [{ name: 'Excel or CSV', extensions: ['xlsx', 'csv', 'txt'] }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  const p = r.filePaths[0];
  rememberDir('import', path.dirname(p));
  const name = path.basename(p);
  try {
    const st = fs.statSync(p);
    if (st.size > 60 * 1024 * 1024) return { error: `"${name}" is too large (over 60 MB).` };
    const buf = fs.readFileSync(p);
    if (/\.xlsx$/i.test(p)) {
      if (buf.readUInt32LE(0) !== 0x04034b50) return { error: `"${name}" isn't an .xlsx workbook. Save it from Excel as .xlsx or CSV.` };
      const parts = unzipParts(buf, n => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/i.test(n));
      if (!parts['xl/workbook.xml']) return { error: `"${name}" has no workbook in it.` };
      return { name, xlsx: parts };
    }
    let text = buf.toString('utf8');
    if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buf);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    return { name, text };
  } catch (err) {
    return { error: busyErr(err) ? `"${name}" is open in another program (Excel?). Close it and try again.` : `Could not read "${name}": ` + errText(err) };
  }
});

// ── IPC: CSV into <Name>/reports/ (starts with a BOM so Excel reads UTF-8) ─
function reportsDirOf(filePath) {
  const p = libPath(filePath);
  return p ? path.join(path.dirname(p), REPORT_DIR) : null;
}
ipcMain.handle('report:text', async (_e, text, filePath, fileName) => {
  const dir = reportsDirOf(filePath);
  if (!dir) return { error: 'The library has not been saved.' };
  const name = cleanName(fileName, 'Titles.csv');
  if (!/\.(csv|txt)$/i.test(name)) return { error: 'Only .csv or .txt files.' };
  const target = path.join(dir, name);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = target + '.tmp';
    fs.writeFileSync(tmp, '﻿' + String(text || ''), 'utf8');
    fs.renameSync(tmp, target);
    return { path: target };
  } catch (err) {
    return { error: busyErr(err) ? `${name} is open in another program (Excel?). Close it and try again.` : errText(err) };
  }
});
// ── IPC: PDF into <Name>/reports/ (labels: <Name>/reports/labels/) (Phase 2b) ──
// The page builds the printed pages as one HTML document. It is written to a
// file in the temp folder, opened in a hidden window with scripts off,
// printed to PDF at the page's own @page size, then removed. (As MiKostume
// and MiStage.) Labels print with no margins of Chromium's own, so each
// label lands where the sheet's measurements put it.
const LABEL_DIR = 'labels';
// The app's own style sheets (fonts) by their full address, for a page opened from the temp folder
function appHrefs(html) {
  const appUrl = require('url').pathToFileURL(__dirname).href.replace(/\/?$/, '/');
  return html.replace(/href="((?:vendor\/[a-z0-9-]+\/)?[a-z0-9-]+\.css)"/g, (m, f) => `href="${appUrl}${f}"`);
}
const PROGRAM_DIR = 'programs';
ipcMain.handle('report:pdf', async (_e, html, filePath, fileName, opts) => {
  const base = reportsDirOf(filePath);
  if (!base) return { error: 'The library has not been saved.' };
  const labels = !!(opts && opts.labels);
  // Programs (Phase 3a): <Name>/programs/<school year>/
  const year = opts && typeof opts.program === 'string' ? cleanName(opts.program, 'Programs') : '';
  const dir = year ? path.join(path.dirname(base), PROGRAM_DIR, year) : labels ? path.join(base, LABEL_DIR) : base;
  const name = cleanName(fileName, 'Report.pdf');
  if (!/\.pdf$/i.test(name)) return { error: 'Only .pdf files.' };
  if (typeof html !== 'string' || !html.startsWith('<!DOCTYPE html>') || html.length > 60 * 1024 * 1024) return { error: 'Nothing to print.' };
  const target = path.join(dir, name);
  const docHtml = appHrefs(html);
  const tmp = path.join(app.getPath('temp'), `mikhoral-print-${process.pid}-${Date.now()}.html`);
  let win = null;
  try {
    fs.writeFileSync(tmp, docHtml, 'utf8');
    win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    await win.loadFile(tmp);
    await new Promise(r => setTimeout(r, 400));                       // fonts settle
    const data = await win.webContents.printToPDF(Object.assign({ printBackground: true, preferCSSPageSize: true },
      labels || (opts && opts.exact) ? { margins: { top: 0, bottom: 0, left: 0, right: 0 } } : {}));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(target + '.tmp', data);
    fs.renameSync(target + '.tmp', target);
    return { path: target };
  } catch (err) {
    return { error: busyErr(err) ? `${name} is open in another program (a PDF viewer?). Close it and try again.` : 'Could not save the PDF: ' + errText(err) };
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    try { fs.unlinkSync(tmp); } catch (_) {}
  }
});

// ── IPC: Print… (2026-12-16: the page's own print did nothing from the preview frame) ──
// The same document in a hidden window, then the system's print dialog. Labels print with
// no margins of Chromium's own, so each label lands where the sheet's measurements put it.
// Printed programs (3c): exact (no margins), the sheet size, landscape, and both sides
// flipped on the short edge for a folded booklet.
ipcMain.handle('report:print', async (_e, html, opts) => {
  if (typeof html !== 'string' || !html.startsWith('<!DOCTYPE html>') || html.length > 60 * 1024 * 1024) return { ok: false, reason: 'Nothing to print.' };
  const labels = !!(opts && (opts.labels || opts.exact));
  const docHtml = appHrefs(html);
  const extra = {};
  const pw = Number(opts && opts.pageW), ph = Number(opts && opts.pageH);
  if (pw > 0 && ph > 0 && pw <= 30 && ph <= 30) {
    extra.pageSize = { width: Math.round(Math.min(pw, ph) * 25400), height: Math.round(Math.max(pw, ph) * 25400) };
    extra.landscape = pw > ph;
  }
  if (opts && opts.duplex) extra.duplexMode = opts.duplex === 'long' ? 'longEdge' : 'shortEdge';      // 'short' (a booklet) or 'long'
  const tmp = path.join(app.getPath('temp'), `mikhoral-print-${process.pid}-${Date.now()}.html`);
  let win = null;
  try {
    fs.writeFileSync(tmp, docHtml, 'utf8');
    win = new BrowserWindow({ show: false, width: 1100, height: 850, parent: mainWindow || undefined, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    await win.loadFile(tmp);
    await new Promise(r => setTimeout(r, 400));                       // fonts settle
    return await new Promise(resolve => {
      win.webContents.print(Object.assign({ silent: false, printBackground: true }, labels ? { margins: { marginType: 'none' } } : {}, extra), (ok, reason) => {
        resolve({ ok: !!ok, reason: ok ? '' : String(reason || '') });
      });
    });
  } catch (err) {
    return { ok: false, reason: errText(err) };
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    try { fs.unlinkSync(tmp); } catch (_) {}
  }
});

// Only files MiKhoral made, in a reports/ (or reports/labels/) folder, can be opened or shown
function isReportFile(p) {
  if (typeof p !== 'string' || !/^\.(pdf|csv|txt|docx)$/i.test(path.extname(p)) || !fs.existsSync(p)) return false;
  const d = path.dirname(p);
  return path.basename(d) === REPORT_DIR || (path.basename(d) === LABEL_DIR && path.basename(path.dirname(d)) === REPORT_DIR) ||
    path.basename(path.dirname(d)) === PROGRAM_DIR;
}
ipcMain.handle('report:open', async (_e, p) => { if (isReportFile(p)) await shell.openPath(p); return true; });
ipcMain.handle('report:reveal', (_e, p) => { if (isReportFile(p)) shell.showItemInFolder(p); return true; });

// ── IPC: app ──────────────────────────────────────────────────────────────
ipcMain.handle('app:version', () => app.getVersion());   // About

// ── IPC: the user manual (F1, ? on the start screen, Utilities › User Manual) ──
const MANUAL_FILE = 'MiKhoral_Manual_v1.html';
let manualWindow = null;
ipcMain.on('app:manual', () => {
  if (manualWindow && !manualWindow.isDestroyed()) {
    if (manualWindow.isMinimized()) manualWindow.restore();
    manualWindow.focus();
    return;
  }
  const file = path.join(__dirname, MANUAL_FILE);
  if (!fs.existsSync(file)) { console.error('[main] manual not found:', file); return; }
  const iconPath = path.join(__dirname, 'icon.png');
  manualWindow = new BrowserWindow({
    width: 1200, height: 800,
    title: 'MiKhoral Manual',
    backgroundColor: '#111110',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  manualWindow.setMenuBarVisibility(false);
  manualWindow.loadFile(file);
  manualWindow.on('page-title-updated', e => e.preventDefault());   // keep "MiKhoral Manual"
  manualWindow.on('closed', () => { manualWindow = null; });
});

ipcMain.on('app:title', (_e, t) => {
  if (process.platform === 'darwin' && mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.setDocumentEdited(/\s\*$/.test(String(t || ''))); } catch (_) {}
  }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle(String(t || 'MiKhoral'));
});

function releaseWindows() {
  BrowserWindow.getAllWindows().forEach(w => {
    if (!w.isDestroyed()) { try { w.setClosable(true); } catch (_) {} }
  });
}

ipcMain.on('app:quit', () => {
  allowClose = true;
  releaseWindows();
  app.quit();
});

// ── Outside links open in the browser ─────────────────────────────────────
app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
});

// ── Lifecycle ─────────────────────────────────────────────────────────────
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const fileArg = findFileArg(argv);              // a file double-clicked while running
    if (fileArg) setTimeout(() => queueOpen(fileArg), 0);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

// ── Menu bar: File / Utilities (the same as the other Mi apps) ────────────
// Replaces the header's New / Open / Save / Save As buttons, its Utilities
// dropdown and its Exit button (mi-menubar.js in the page hides them). Every
// item runs what the header button did: runPageCmd() asks the page, which
// clicks that same button.
// Windows: the menu is set on the main window only (setMenu); the application
// menu stays null. Only our own items: no Reload or Developer Tools.
// Mac: the menu belongs to the app. App menu (About, Hide, Quit), File, Edit,
// Utilities, Window. Cmd+Q goes through before-quit, which asks the page first.
let utilMenuItems = [];          // the page's Utilities dropdown ('menubar:util')
let pendingOpen   = null;        // a file double-clicked before the page was ready
let openReady     = false;
const launchPaths = new Set();   // double-clicked files: openPath accepts them too

function runPageCmd(cmd, arg) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
  const code = 'window.__mkMenuCmd && window.__mkMenuCmd(' + JSON.stringify(String(cmd)) + ',' +
               JSON.stringify(arg == null ? null : String(arg)) + '); void 0;';
  mainWindow.webContents.executeJavaScript(code, true)
    .catch(err => console.error('[main] menu command failed:', cmd, err && err.message));
}

const menuEsc = t => process.platform === 'win32' ? String(t).replace(/&/g, '&&') : String(t);   // & is a Windows mnemonic

function recentMenuItems() {
  const list = recentList().filter(x => { try { return fs.statSync(x.path).isFile(); } catch (_) { return false; } });
  if (!list.length) return [{ label: 'No recent files', enabled: false }];
  const nameOf = x => String(x.name || path.basename(x.path, path.extname(x.path)));
  const items = list.map((x, i) => {
    const n = nameOf(x);
    const dup = list.some((y, j) => j !== i && nameOf(y).toLowerCase() === n.toLowerCase());
    const label = dup ? `${n}  —  ${path.basename(path.dirname(x.path))}` : n;
    return { label: menuEsc(label), click: () => runPageCmd('open-path', x.path) };
  });
  return [...items, { type: 'separator' }, { label: 'Clear Recent', click: clearRecents }];
}
function clearRecents() {
  const s = readSettings();
  s.recents = [];
  writeSettings(s);
  try { app.clearRecentDocuments(); } catch (_) {}
  installAppMenu();
}

// Utilities items shown in the File menu instead, the traditional place, in groups
// (Import / Export, then printing: Phase 3a, Mike 2026-12-14)
const FILE_MENU_GROUPS = [['miImport', 'miCsv'], ['miProgPrint', 'miBooklet', 'miFestPrint', 'miOrdPrint', 'miLabels', 'miReports']];
const FILE_MENU_UTIL_IDS = FILE_MENU_GROUPS.flat();
function utilMenuItem(it, isMac) {
  const item = { label: menuEsc(it.label), enabled: !it.disabled, click: () => runPageCmd('util', it.id) };
  const key = /^(F\d{1,2}|Ctrl\+[A-Z0-9])$/i.test(it.key || '') ? it.key.replace(/^Ctrl\+/i, 'CmdOrCtrl+') : '';
  if (key && !isMac) { item.accelerator = key; item.registerAccelerator = false; }
  return item;
}
function fileUtilItems(isMac) {
  const out = [];
  FILE_MENU_GROUPS.forEach(ids => {
    const items = ids.map(id => utilMenuItems.find(it => it.id === id && !it.hidden && !it.sep && !it.note)).filter(Boolean).map(it => utilMenuItem(it, isMac));
    if (items.length) { if (out.length) out.push({ type: 'separator' }); out.push(...items); }
  });
  return out;
}
function utilityMenuItems(isMac) {
  const out = [];
  for (const it of utilMenuItems) {
    if (it.hidden || FILE_MENU_UTIL_IDS.includes(it.id)) continue;
    if (it.sep) { if (out.length && out[out.length - 1].type !== 'separator') out.push({ type: 'separator' }); continue; }
    if (it.note) { out.push({ label: menuEsc(it.label), enabled: false }); continue; }
    if (isMac && it.id === 'miAbout') continue;                  // Mac: About is in the app menu
    out.push(utilMenuItem(it, isMac));
  }
  while (out.length && out[out.length - 1].type === 'separator') out.pop();
  while (out.length && out[0].type === 'separator') out.shift();
  return out.length ? out : [{ label: 'Nothing here yet', enabled: false }];
}

function installAppMenu() {
  const isMac = process.platform === 'darwin';
  const acc = a => isMac ? { accelerator: a } : { accelerator: a, registerAccelerator: false };
  const sep = { type: 'separator' };
  const fromUtil = fileUtilItems(isMac);   // Import and Export CSV
  const fileMenu = { label: isMac ? 'File' : '&File', submenu: [
    { label: 'New',           ...acc('CmdOrCtrl+N'),       click: () => runPageCmd('new') },
    { label: 'Open…',         ...acc('CmdOrCtrl+O'),       click: () => runPageCmd('open') },
    { label: 'Open Recent', submenu: recentMenuItems() },
    sep,
    { label: 'Save',          ...acc('CmdOrCtrl+S'),       click: () => runPageCmd('save') },
    { label: 'Save As…',      ...acc('CmdOrCtrl+Shift+S'), click: () => runPageCmd('saveas') },
    sep,
    ...(fromUtil.length ? [...fromUtil, sep] : []),
    isMac
      ? { role: 'close' }    // Cmd+W: the window's close, which asks
      : { label: 'E&xit', accelerator: 'Alt+F4', registerAccelerator: false,
          click: () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close(); } }
  ] };
  const utilMenu = { label: isMac ? 'Utilities' : '&Utilities', submenu: utilityMenuItems(isMac) };

  if (isMac) {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: app.name, submenu: [
        { label: 'About ' + app.name, click: () => runPageCmd('about') },
        sep, { role: 'services' },
        sep, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        sep, { role: 'quit' }   // -> before-quit, which asks the page
      ] },
      fileMenu,
      { role: 'editMenu' },
      utilMenu,
      { label: 'Window', role: 'window', submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        sep,
        { role: 'togglefullscreen' },
        sep,
        { role: 'front' }
      ] }
    ]));
    return;
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setMenu(Menu.buildFromTemplate([fileMenu, utilMenu]));
  mainWindow.setMenuBarVisibility(true);
}

// Page -> main: the Utilities dropdown, whenever it changes
ipcMain.on('menubar:util', (event, items) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents || !Array.isArray(items)) return;
  const s = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
  utilMenuItems = items.slice(0, 60).map(it => ({
    id: s(it && it.id, 80), label: s(it && it.label, 100), key: s(it && it.key, 20),
    sep: !!(it && it.sep), note: !!(it && it.note), hidden: !!(it && it.hidden), disabled: !!(it && it.disabled)
  }));
  installAppMenu();
});

const OPEN_EXTS = [FILE_EXT];   // files this app opens

// ── Double-clicked files (file association in package.json) ──────────────
function findFileArg(argv) {
  if (!Array.isArray(argv)) return null;
  for (const a of argv.slice(1)) {
    if (typeof a !== 'string' || a.startsWith('-')) continue;
    const ext = path.extname(a).toLowerCase().replace(/^\./, '');
    if (!OPEN_EXTS.includes(ext)) continue;
    try { if (fs.statSync(a).isFile()) return path.resolve(a); } catch (_) {}
  }
  return null;
}
function queueOpen(p) {
  if (!p) return;
  launchPaths.add(p);
  if (openReady && mainWindow && !mainWindow.isDestroyed()) runPageCmd('open-path', p);
  else pendingOpen = p;
}
pendingOpen = findFileArg(process.argv);
if (pendingOpen) launchPaths.add(pendingOpen);
app.on('open-file', (e, p) => { e.preventDefault(); queueOpen(p); });

// The page has started: from now on files open straight away. Returns the
// file double-clicked to start the app, if any (once).
ipcMain.handle('menubar:take-pending', (event) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return null;
  openReady = true;
  const p = pendingOpen;
  pendingOpen = null;
  return p;
});

app.whenReady().then(() => {
  if (!gotLock) return;
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  mainWindow = createMainWindow();
  installAppMenu();
  mainWindow.webContents.on('did-start-loading', () => { openReady = false; });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow();
  });
});

app.on('before-quit', (e) => {
  // Mac Cmd+Q / Dock > Quit: ask the page first, as the X does.
  if (!allowClose && mainWindow && !mainWindow.isDestroyed()) {
    const wc = mainWindow.webContents;
    const dead = (typeof wc.isCrashed === 'function' && wc.isCrashed()) || wc.isLoading();
    if (!dead) { e.preventDefault(); wc.send('app:close-request'); return; }
  }
  allowClose = true;
  releaseWindows();
});
app.on('window-all-closed', () => app.quit());
