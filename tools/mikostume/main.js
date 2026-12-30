'use strict';

/**
 * MiKostume: Electron main process
 *
 *   - One main window (same reveal pattern as MiKonsole, MiKue, MiKallbook,
 *     MiKast and MiStage: born at work-area size, maximized at opacity 0,
 *     then revealed; 10 s failsafe). Maximized on Windows and Mac alike.
 *   - MiKostume files: open and save, and the recent list for the start screen.
 *     A file is a School Year (Choir), an Ensemble (Show Choir) or a
 *     Production (Play / Musical): file.kind. Each lives in its own folder:
 *       <Name>/<Name>.mikostume   (JSON)
 *       <Name>/reports/           (CSV and PDF)
 *   - MiKast link: read, and (Phase 3) measurements written back: straight
 *     into the .mikast when MiKast doesn't have it open (a backup first), or
 *     into measurements-in.json for MiKast to pick up when it does (its
 *     open.json says so). MiKostume_Phase3_Plan.md.
 *   - Pictures (Phase 5): <Name>/photos/{boards,pieces,wear,fittings,thumbs}/. The page
 *     decodes, resizes and encodes them; main.js reads chosen files, decodes
 *     iPhone HEIC (heic-worker.js), downloads a picture dropped as a link,
 *     writes the files, copies them on Save As / New Year, and on Save moves
 *     files nothing uses any more to photos/removed/ (emptied after 30 days).
 *   - User Manual in its own window (Utilities › User Manual, ? button, F1)
 *   - Close requests go to the page first so unsaved changes can be kept
 *
 * Rosters and measurements are often students': nothing here uploads anything.
 */

const { app, BrowserWindow, ipcMain, dialog, screen, shell, session, Menu } = require('electron');
const path = require('path');
const fs   = require('fs');
const { pathToFileURL } = require('url');
const os   = require('os');

// Same Windows DPI handling as MiKonsole
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('high-dpi-support', 'true');
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
}

const FILE_EXT    = 'mikostume';
const REPORT_DIR  = 'reports';
const IMPORT_EXTS = ['csv', 'txt', 'tsv'];
const MANUAL_FILE = 'MiKostume_Manual_v1.html';
// File version: 2 adds scenes, tracks, looks, pieces and the plot (Phase 4); 3 adds vision boards,
// piece photos and garment photos (Phase 5); 4 adds fittings and the to-do list (Phase 6). A file
// newer than this build knows is refused, so an older copy can't open it and drop what it doesn't
// know on save.
const FILE_VERSION = 4;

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
    title: 'MiKostume',
    backgroundColor: '#141414',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    show: false,
    opacity: 0,
    // Closable (2026-11-20, as MiKonsole): the title-bar X, Alt+F4 and taskbar
    // Close all reach the 'close' handler below, which hands them to the page's
    // Exit (Save changes? / Exit?). File > Exit in the menu bar does the same.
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

function settingsPath() { return path.join(app.getPath('userData'), 'mikostume-settings.json'); }
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) || {}; } catch (_) { return {}; }
}
function writeSettings(obj) {
  try { writeFileAtomic(settingsPath(), JSON.stringify(obj, null, 2)); } catch (_) {}
}

// ── Remembered folders: file dialogs open where you were last ────────────
// 'files' = the folder that holds the file folders; 'import' = last CSV folder; 'mikast' = MiKast's.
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
// <Files>/<Name>/<Name>.ext -> <Files> (a file not in its own folder -> its folder)
function filesDirOf(p) {
  const dir = path.dirname(p);
  return path.basename(dir) === path.basename(p, path.extname(p)) ? path.dirname(dir) : dir;
}

// What a file is called for its kind
function okKind(kind) { return kind === 'showchoir' || kind === 'production' ? kind : 'choir'; }
function fileNoun(kind) { return { choir: 'School Year', showchoir: 'Ensemble', production: 'Production' }[okKind(kind)]; }

// ── Recent files, for the start screen ────────────────────────────────────
const RECENT_MAX = 8;
function recentList() {
  const r = readSettings().recents;
  return Array.isArray(r) ? r.filter(x => x && typeof x.path === 'string' && x.path) : [];
}
function addRecent(p, kind) {
  const s = readSettings();
  const key = q => path.resolve(q).toLowerCase();
  s.recents = [{ path: p, name: path.basename(p, path.extname(p)), kind: okKind(kind) }]
    .concat(recentList().filter(x => key(x.path) !== key(p)))
    .slice(0, RECENT_MAX);
  writeSettings(s);
  try { app.addRecentDocument(s.recents[0].path); } catch (_) {}   // Windows Jump List / Mac Dock menu
  installAppMenu();                                                // File > Open Recent (2026-11-20)
}

// ── IPC: MiKostume files ──────────────────────────────────────────────────
function readKostFile(p) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return { error: `"${path.basename(p)}" is no longer there. It may have been moved or deleted.` };
    return { error: 'Could not read the MiKostume file: ' + err.message };
  }
  if (!data || data.format !== 'mikostume' || !Array.isArray(data.people)) {
    return { error: 'Not a MiKostume file.' };
  }
  if (Number(data.version) > FILE_VERSION) {
    return { error: `"${path.basename(p)}" was saved by a newer MiKostume. Update MiKostume on this computer to open it.` };
  }
  rememberDir('files', filesDirOf(p));
  addRecent(p, data.kind);
  setTimeout(() => purgeRemoved(p), 2000);              // Phase 5: old unused pictures
  return { file: data, filePath: p };
}

ipcMain.handle('file:open', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Open (School Year, Ensemble or Production)',
    defaultPath: rememberedDir('files'),
    filters: [{ name: 'MiKostume file', extensions: [FILE_EXT] }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  return readKostFile(r.filePaths[0]);
});

// The start screen's list: files that are still there
ipcMain.handle('file:recents', () => recentList()
  .filter(x => { try { return fs.statSync(x.path).isFile(); } catch (_) { return false; } })
  .map(x => ({ path: x.path, name: String(x.name || path.basename(x.path, path.extname(x.path))), kind: okKind(x.kind), folder: path.dirname(x.path) })));

// Open one of them. Only paths on the recent list, so the page can't ask for any file.
ipcMain.handle('file:openPath', (_e, p) => {
  p = String(p || '');
  if (!recentList().some(x => x.path === p) && !launchPaths.has(p)) return { error: 'That file is not on the recent list.' };
  return readKostFile(p);
});

ipcMain.handle('file:save', async (_e, data, existingPath, opts) => {
  let filePath = typeof existingPath === 'string' && path.extname(existingPath).toLowerCase() === '.' + FILE_EXT ? existingPath : null;

  const noun = fileNoun(data && data.kind);
  if (!filePath) {
    const base0 = (data && data.name ? String(data.name) : 'Untitled ' + noun).replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Untitled ' + noun;
    const r = await dialog.showSaveDialog(mainWindow, {
      title: `Save ${noun} (a folder is created for it)`,
      defaultPath: path.join(rememberedDir('files'), base0 + '.' + FILE_EXT),
      filters: [{ name: 'MiKostume ' + noun, extensions: [FILE_EXT] }]
    });
    if (r.canceled || !r.filePath) return { canceled: true };

    let chosen = r.filePath;
    if (path.extname(chosen).toLowerCase() !== '.' + FILE_EXT) chosen += '.' + FILE_EXT;
    const base = path.basename(chosen, path.extname(chosen));
    const dir  = path.dirname(chosen);

    // Each file lives in its own folder: <Name>/<Name>.mikostume + reports/
    const ownDir = path.basename(dir) === base ? dir : path.join(dir, base);
    filePath = path.join(ownDir, base + '.' + FILE_EXT);
    if (filePath !== chosen && fs.existsSync(filePath)) {
      const c = dialog.showMessageBoxSync(mainWindow, {
        type: 'warning', buttons: ['Replace', 'Cancel'], defaultId: 1, cancelId: 1,
        message: `A MiKostume file named "${base}" already exists in that location.`,
        detail: 'Replace it?'
      });
      if (c !== 0) return { canceled: true };
    }
  }

  const ownDir = path.dirname(filePath);
  try {
    fs.mkdirSync(path.join(ownDir, REPORT_DIR), { recursive: true });
  } catch (err) {
    return { error: `Could not create the ${noun} folder: ` + err.message };
  }

  const out = JSON.parse(JSON.stringify(data));
  out.format  = 'mikostume';
  out.version = FILE_VERSION;
  out.savedAt = new Date().toISOString();

  rememberDir('files', filesDirOf(filePath));
  try {
    writeFileAtomic(filePath, JSON.stringify(out, null, 2));
  } catch (err) {
    return { error: busyErr(err) ? `The ${noun} file is in use by another program. Close it and try again.` : `Could not write the ${noun} file: ` + err.message };
  }
  addRecent(filePath, out.kind);
  // Phase 5: pictures. Save As / New Year copy them from the old folder; files nothing uses go to photos/removed/
  let missingPhotos = 0;
  try { missingPhotos = photosAfterSave(out, filePath, opts && opts.from, opts && opts.keep); }
  catch (err) { console.error('[main] photos after save:', err); }
  return { filePath, missingPhotos };
});

// ── Pictures (Phase 5) ────────────────────────────────────────────────────
// The page decodes, resizes and encodes (Chromium reads JPEG, PNG, WebP, GIF,
// BMP and AVIF, and writes JPEG and WebP); main.js does what the page can't:
// read a chosen file, decode HEIC, download a link, and write into the file's
// own photos/ folder. File names are ids; nothing is named after the original.
const PHOTO_DIR    = 'photos';
const PHOTO_SUBS   = ['boards', 'pieces', 'wear', 'fittings', 'thumbs'];
const REMOVED_DIR  = 'removed';
const REMOVED_DAYS = 30;
const IMG_EXTS     = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'heic', 'heif'];
const IMG_READ_MAX = 200 * 1024 * 1024;     // a chosen file (no size refusal in practice: Decision 20)
const IMG_SAVE_MAX = 40 * 1024 * 1024;      // an encoded 1600 px picture is well under 2 MB
const DL_MAX       = 25 * 1024 * 1024;
const DL_TIMEOUT   = 15000;
const PHOTO_REL_RX = /^photos\/(boards|pieces|wear|fittings|thumbs)\/[A-Za-z0-9_-]{1,64}\.(jpg|webp)$/;

function kostDirOf(filePath) {
  if (typeof filePath !== 'string' || path.extname(filePath).toLowerCase() !== '.' + FILE_EXT) return null;
  const dir = path.dirname(filePath);
  try { return fs.statSync(dir).isDirectory() ? dir : null; } catch (_) { return null; }
}
// A file in its own folder (<Name>/<Name>.mikostume) owns that folder's photos/
function ownsFolder(filePath) { return path.basename(path.dirname(filePath)) === path.basename(filePath, path.extname(filePath)); }

// HEIC / HEIF (iPhone): ISO-BMFF 'ftyp' with a HEVC brand. AVIF shares the box but Chromium reads it.
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs']);
function isHeic(buf) {
  if (!buf || buf.length < 16 || buf.toString('latin1', 4, 8) !== 'ftyp') return false;
  const major = buf.toString('latin1', 8, 12);
  if (HEIC_BRANDS.has(major)) return true;
  if (major !== 'mif1' && major !== 'msf1') return false;
  const size = Math.min(buf.readUInt32BE(0), buf.length, 256);
  for (let i = 16; i + 4 <= size; i += 4) if (HEIC_BRANDS.has(buf.toString('latin1', i, i + 4))) return true;
  return false;
}
function sniffImage(buf) {
  if (!buf || buf.length < 12) return false;
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return true;                         // JPEG
  if (buf.readUInt32BE(0) === 0x89504E47) return true;                                             // PNG
  const a = buf.toString('latin1', 0, 4);
  if (a === 'GIF8' || (a === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP')) return true;    // GIF, WebP
  if (buf[0] === 0x42 && buf[1] === 0x4D) return true;                                             // BMP
  return buf.toString('latin1', 4, 8) === 'ftyp';                                                  // HEIC, AVIF
}

// HEIC is decoded off the main thread (libheif in WebAssembly, ~1–2 s a photo). Packaged, the worker and
// heic-decode sit in app.asar.unpacked (package.json build.asarUnpack).
let heicWorker = null, heicSeq = 0;
const heicWaiting = new Map();
function heicDecode(buf) {
  return new Promise(resolve => {
    try {
      if (!heicWorker) {
        const { Worker } = require('worker_threads');
        heicWorker = new Worker(path.join(__dirname, 'heic-worker.js').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'));
        heicWorker.on('message', m => { const w = heicWaiting.get(m.id); if (w) { heicWaiting.delete(m.id); clearTimeout(w.t); w.resolve(m); } });
        const fail = err => {
          heicWaiting.forEach(w => { clearTimeout(w.t); w.resolve({ error: String((err && err.message) || err || 'stopped') }); });
          heicWaiting.clear(); heicWorker = null;
        };
        heicWorker.on('error', fail);
        heicWorker.on('exit', () => fail('stopped'));
      }
      const id = ++heicSeq;
      const t = setTimeout(() => { heicWaiting.delete(id); resolve({ error: 'took too long' }); }, 90000);
      heicWaiting.set(id, { resolve, t });
      const copy = new Uint8Array(buf.length); copy.set(buf);
      heicWorker.postMessage({ id, buf: copy }, [copy.buffer]);
    } catch (err) { resolve({ error: String((err && err.message) || err) }); }
  });
}
// Bytes for the page: HEIC comes back as raw RGBA (the page draws it), anything else as it is
async function pictureForPage(buf, name) {
  if (isHeic(buf)) {
    const r = await heicDecode(buf);
    if (r.error) return { name, error: `MiKostume couldn’t read this iPhone photo (${r.error}). Save it as JPEG and try again.` };
    return { name, heic: { width: r.width, height: r.height, data: r.data } };
  }
  return { name, bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.length) };
}

ipcMain.handle('image:choose', async (_e, title) => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: String(title || 'Choose Pictures'),
    defaultPath: rememberedDir('images'),
    filters: [{ name: 'Pictures', extensions: IMG_EXTS }],
    properties: ['openFile', 'multiSelections']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  rememberDir('images', path.dirname(r.filePaths[0]));
  const out = [];
  for (const p of r.filePaths.slice(0, 60)) {
    const name = path.basename(p);
    try {
      const st = fs.statSync(p);
      if (st.size > IMG_READ_MAX) { out.push({ name, error: `“${name}” is over 200 MB.` }); continue; }
      out.push(await pictureForPage(fs.readFileSync(p), name));
    } catch (err) {
      out.push({ name, error: busyErr(err) ? `“${name}” is open in another program.` : `Could not read “${name}”: ${err.message}` });
    }
  }
  return { files: out };
});

// A dropped or pasted picture that is HEIC (the page can't decode it)
ipcMain.handle('image:heic', async (_e, bytes) => {
  if (!(bytes instanceof Uint8Array) || bytes.length > IMG_READ_MAX) return { error: 'Not a picture.' };
  return pictureForPage(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length), '');
});

// A picture dropped from a browser as a link only (Mike, 2026-11-03: downloading is fine).
// Its own in-memory session: no cookies or sign-ins go with it.
ipcMain.handle('image:download', async (_e, url) => {
  let u;
  try { u = new URL(String(url || '')); } catch (_) { return { error: 'That isn’t a web address.' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'Only web pictures (http or https) can be downloaded.' };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), DL_TIMEOUT);
  try {
    const res = await session.fromPartition('mikostume-download').fetch(u.href, { signal: ac.signal, redirect: 'follow', credentials: 'omit', headers: { Accept: 'image/*,*/*;q=0.5' } });
    if (!res.ok) return { error: `The site wouldn’t give the picture (${res.status}). Save it, then drag it in.` };
    if (Number(res.headers.get('content-length') || 0) > DL_MAX) return { error: 'That picture is over 25 MB.' };
    const chunks = []; let total = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > DL_MAX) { try { await reader.cancel(); } catch (_) {} return { error: 'That picture is over 25 MB.' }; }
      chunks.push(Buffer.from(value));
    }
    const buf = Buffer.concat(chunks);
    const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!sniffImage(buf) && !type.startsWith('image/')) return { error: 'That link isn’t a picture. Save the picture, then drag it in.' };
    return Object.assign(await pictureForPage(buf, ''), { url: res.url || u.href });
  } catch (err) {
    if (ac.signal.aborted) return { error: 'The download took too long. Save the picture, then drag it in.' };
    return { error: 'Couldn’t download the picture (no network?). Save it, then drag it in.' };
  } finally {
    clearTimeout(timer);
  }
});

// Write one encoded picture into <Name>/photos/<sub>/<name>
ipcMain.handle('image:save', (_e, filePath, rel, bytes) => {
  const dir = kostDirOf(filePath);
  if (!dir) return { error: `Save the file first: pictures are kept in its folder.` };
  rel = String(rel || '');
  if (!PHOTO_REL_RX.test(rel)) return { error: 'Not a picture name.' };
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > IMG_SAVE_MAX) return { error: 'Nothing to save.' };
  const target = path.join(dir, ...rel.split('/'));
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target + '.tmp', Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length));
    fs.renameSync(target + '.tmp', target);
    return { rel };
  } catch (err) {
    return { error: 'Could not save the picture: ' + err.message };
  }
});

// Every picture a saved file uses (boards, piece photos, garment photos, fitting photos, their thumbnails)
function photoRefs(d) {
  const out = new Set();
  const add = v => { if (typeof v === 'string' && PHOTO_REL_RX.test(v)) out.add(v); };
  (Array.isArray(d.looks) ? d.looks : []).forEach(l => { const items = l && l.board && Array.isArray(l.board.items) ? l.board.items : []; items.forEach(it => { if (it) { add(it.file); add(it.thumb); } }); });
  (Array.isArray(d.pieces) ? d.pieces : []).forEach(p => (p && Array.isArray(p.photos) ? p.photos : []).forEach(ph => { if (ph) { add(ph.file); add(ph.thumb); } }));
  (Array.isArray(d.wear) ? d.wear : []).forEach(w => { if (w && w.photo) { add(w.photo.file); add(w.photo.thumb); } });
  (Array.isArray(d.fittings) ? d.fittings : []).forEach(f => (f && Array.isArray(f.photos) ? f.photos : []).forEach(ph => { if (ph) { add(ph.file); add(ph.thumb); } }));   // Phase 6
  return out;
}
function moveFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try { fs.renameSync(from, to); } catch (_) { fs.copyFileSync(from, to); fs.unlinkSync(from); }
}
// After a save: bring pictures over from the old folder (Save As, New Year), put back any the file uses
// again (Undo after a save), and move the ones nothing uses to photos/removed/. Returns how many the
// file uses that couldn't be found.
function photosAfterSave(d, filePath, fromPath, keepList) {
  const dir = path.dirname(filePath);
  const refs = photoRefs(d);
  const keep = new Set((Array.isArray(keepList) ? keepList : []).filter(v => typeof v === 'string' && PHOTO_REL_RX.test(v)));
  const fromDir = typeof fromPath === 'string' && path.extname(fromPath).toLowerCase() === '.' + FILE_EXT ? path.dirname(fromPath) : null;
  const same = fromDir && path.resolve(fromDir).toLowerCase() === path.resolve(dir).toLowerCase();
  const abs = (base, rel) => path.join(base, ...rel.split('/'));
  const removedOf = (base, rel) => path.join(base, PHOTO_DIR, REMOVED_DIR, ...rel.split('/').slice(1));
  let missing = 0;
  [...refs, ...keep].forEach(rel => {
    const t = abs(dir, rel);
    if (fs.existsSync(t)) return;
    try {
      if (fs.existsSync(removedOf(dir, rel))) { moveFile(removedOf(dir, rel), t); return; }
      if (fromDir && !same) {
        const src = [abs(fromDir, rel), removedOf(fromDir, rel)].find(f => fs.existsSync(f));
        if (src) { fs.mkdirSync(path.dirname(t), { recursive: true }); fs.copyFileSync(src, t); return; }
      }
    } catch (err) { console.error('[main] photo copy:', err.message); }
    if (refs.has(rel)) missing++;
  });
  // Files nothing uses: only in a folder that is this file's own, never a shared one
  if (!ownsFolder(filePath)) return missing;
  const now = new Date();
  PHOTO_SUBS.forEach(sub => {
    const sdir = path.join(dir, PHOTO_DIR, sub);
    let names = [];
    try { names = fs.readdirSync(sdir); } catch (_) { return; }
    names.forEach(n => {
      const rel = `${PHOTO_DIR}/${sub}/${n}`;
      if (!PHOTO_REL_RX.test(rel) || refs.has(rel) || keep.has(rel)) return;
      try { const to = removedOf(dir, rel); moveFile(path.join(sdir, n), to); fs.utimesSync(to, now, now); }
      catch (err) { console.error('[main] photo move:', err.message); }
    });
  });
  return missing;
}
// On open: pictures moved to photos/removed/ more than 30 days ago are deleted
function purgeRemoved(filePath) {
  try {
    if (!ownsFolder(filePath)) return;
    const rdir = path.join(path.dirname(filePath), PHOTO_DIR, REMOVED_DIR);
    const cutoff = Date.now() - REMOVED_DAYS * 86400000;
    PHOTO_SUBS.forEach(sub => {
      const sdir = path.join(rdir, sub);
      let names = [];
      try { names = fs.readdirSync(sdir); } catch (_) { return; }
      names.forEach(n => { const f = path.join(sdir, n); try { if (fs.statSync(f).mtimeMs < cutoff) fs.unlinkSync(f); } catch (_) {} });
    });
  } catch (_) {}
}

// A Source picture's link opens in the browser (web addresses only)
ipcMain.handle('link:open', async (_e, url) => {
  try { const u = new URL(String(url || '')); if (u.protocol === 'http:' || u.protocol === 'https:') { await shell.openExternal(u.href); return true; } } catch (_) {}
  return false;
});

// ── IPC: people import (CSV / tab-separated text) ─────────────────────────
ipcMain.handle('import:pick', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Import People (CSV)',
    defaultPath: rememberedDir('import'),
    filters: [{ name: 'CSV or text', extensions: IMPORT_EXTS }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  const p = r.filePaths[0];
  rememberDir('import', path.dirname(p));
  try {
    const st = fs.statSync(p);
    if (st.size > 5 * 1024 * 1024) return { error: `"${path.basename(p)}" is too large for a people list (over 5 MB).` };
    let text = fs.readFileSync(p, 'utf8');
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    return { name: path.basename(p), text };
  } catch (err) {
    return { error: busyErr(err) ? `"${path.basename(p)}" is open in another program (Excel?). Close it and try again.` : 'Could not read the file: ' + err.message };
  }
});

// ── IPC: MiKast link (read only in Phase 1) ──────────────────────────────
// The page gets only what MiKostume uses: the production's id, name, save
// time, length unit and groups, and each person's id, name, pronouns,
// section, role / track, billing, groups, active flag, measurements and
// headshot (as a full path, only when the image is there). No phone
// numbers, emails, sign-in numbers or attendance.
const MEAS_MAX = 400;              // characters per box (Costume notes is the long one)
function mikastSummary(prod, prodPath) {
  const s = v => (v == null ? '' : String(v));
  const prodDir = path.dirname(prodPath);
  const meas = raw => {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const k of Object.keys(raw)) {
      if (!/^[A-Za-z][A-Za-z0-9]{0,31}$/.test(k)) continue;
      const v = raw[k];
      if (typeof v !== 'string' && typeof v !== 'number') continue;
      const t = String(v).trim().slice(0, MEAS_MAX);
      if (t) out[k] = t;
    }
    return out;
  };
  const shot = h => {
    if (!h || typeof h.path !== 'string' || !h.path) return '';
    const p = path.isAbsolute(h.path) ? h.path : path.join(prodDir, h.path);
    try { return fs.statSync(p).isFile() && /\.(jpe?g|png|webp|gif|bmp)$/i.test(p) ? p : ''; } catch (_) { return ''; }
  };
  return {
    id: s(prod.id),
    name: path.basename(prodPath, path.extname(prodPath)),      // MiKast names a production by its file
    savedAt: s(prod.savedAt),
    measUnit: prod.measUnit === 'cm' ? 'cm' : 'in',
    groups: (Array.isArray(prod.groups) ? prod.groups : []).filter(g => g && typeof g === 'object')
      .map(g => ({ id: s(g.id), name: s(g.name) || 'Group' })),
    people: (Array.isArray(prod.people) ? prod.people : []).filter(p => p && typeof p === 'object' && p.id)
      .map(p => ({ id: s(p.id), first: s(p.first), last: s(p.last), pronouns: s(p.pronouns).trim().slice(0, 40),
        section: s(p.section).trim(), role: s(p.role).trim(),
        billing: ['principal', 'supporting', 'chorus'].includes(s(p.billing)) ? s(p.billing) : '',
        groups: Array.isArray(p.groups) ? p.groups.map(s) : [], active: p.active !== false,
        meas: meas(p.meas), shot: shot(p.headshot) }))
  };
}
function readMikast(p) {
  if (typeof p !== 'string' || path.extname(p).toLowerCase() !== '.mikast') return { error: 'Not a MiKast production file.' };
  if (!fs.existsSync(p)) return { missing: true };
  let prod;
  try { prod = JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (err) {
    return { error: busyErr(err) ? 'The MiKast file is in use. Try again in a moment.' : 'Could not read the MiKast file: ' + err.message };
  }
  if (!prod || prod.format !== 'mikast' || !Array.isArray(prod.people)) return { error: 'Not a MiKast production file.' };
  return { prod: mikastSummary(prod, p) };
}
ipcMain.handle('mikast:pick', async (_e, title) => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: String(title || 'Link to MiKast'),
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

// Live from MiKast (Phase 4, A): while a file is open, its linked .mikast files are watched.
// fs.watchFile polls (every 2 s), which also works on network and cloud folders. The page is
// told a file changed; it reads it and decides (MiKostume's own writes leave savedAt alone).
const mkWatched = new Map();                     // path -> listener
ipcMain.handle('mikast:watch', (_e, paths) => {
  const want = new Set((Array.isArray(paths) ? paths : []).map(String).filter(q => path.extname(q).toLowerCase() === '.mikast').slice(0, 40));
  for (const [q, fn] of mkWatched) if (!want.has(q)) { fs.unwatchFile(q, fn); mkWatched.delete(q); }
  for (const q of want) {
    if (mkWatched.has(q)) continue;
    const fn = (cur, prev) => {
      if (cur.mtimeMs === prev.mtimeMs) return;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('mikast:changed', q);
    };
    fs.watchFile(q, { interval: 2000, persistent: false }, fn);
    mkWatched.set(q, fn);
  }
  return { ok: true };
});

// ── IPC: MiStage link (Phase 4, Decision 16): the scene / song list, read only ──
// The page gets the file's id, name, kind, save time, and its acts with their scenes
// (Dramatic: Act › Scene; Show Choir: songs, whose measures are left out). Nothing else.
function readMistage(p) {
  if (typeof p !== 'string' || path.extname(p).toLowerCase() !== '.mistage') return { error: 'Not a MiStage file.' };
  if (!fs.existsSync(p)) return { missing: true };
  let d;
  try { d = JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (err) { return { error: busyErr(err) ? 'The MiStage file is in use. Try again in a moment.' : 'Could not read the MiStage file: ' + err.message }; }
  if (!d || d.format !== 'mistage') return { error: 'Not a MiStage file.' };
  const s = v => (v == null ? '' : String(v)).slice(0, 200);
  const kind = ['showchoir', 'dramatic'].includes(d.kind) ? d.kind : 'choir';
  const acts = (Array.isArray(d.acts) ? d.acts : []).filter(a => a && typeof a === 'object' && a.id).slice(0, 500)
    .map(a => ({ id: s(a.id), name: s(a.name).trim(),
      scenes: kind === 'dramatic' ? (Array.isArray(a.scenes) ? a.scenes : []).filter(x => x && typeof x === 'object' && x.id).slice(0, 500)
        .map(x => ({ id: s(x.id), name: s(x.name).trim() })) : [] }));
  return { stage: { id: s(d.id), name: path.basename(p, path.extname(p)), kind, savedAt: s(d.savedAt), acts } };
}
ipcMain.handle('mistage:pick', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Link to MiStage (scenes and songs)',
    defaultPath: rememberedDir('mistage'),
    filters: [{ name: 'MiStage file', extensions: ['mistage'] }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  const p = r.filePaths[0];
  rememberDir('mistage', filesDirOf(p));
  const out = readMistage(p);
  return out.stage ? { path: p, stage: out.stage } : out;
});
ipcMain.handle('mistage:read', (_e, p) => readMistage(p));

// ── IPC: measurements back to MiKast (Phase 3) ───────────────────────────
const MK_OPEN_FILE  = 'open.json';               // written by MiKast while the production is open
const MK_IN_FILE    = 'measurements-in.json';    // MiKast picks these up while it's open
const MK_BACKUP_DIR = 'backups';
const MK_OPEN_STALE = 3 * 60 * 1000;             // MiKast refreshes open.json every minute
const MK_BACKUPS_KEPT = 10;
function todayIsoMain() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
// Is MiKast open on this production (on this computer or another one sharing the folder)?
function mikastOpenOn(prodPath) {
  let o;
  try { o = JSON.parse(fs.readFileSync(path.join(path.dirname(prodPath), MK_OPEN_FILE), 'utf8')); } catch (_) { return null; }
  if (!o || o.app !== 'mikast') return null;
  if (o.file && path.basename(String(o.file)).toLowerCase() !== path.basename(prodPath).toLowerCase()) return null;
  const at = Date.parse(o.at);
  if (!isFinite(at) || Date.now() - at > MK_OPEN_STALE) return null;              // left behind by a crash
  if (o.host === os.hostname() && Number.isInteger(o.pid)) {
    try { process.kill(o.pid, 0); } catch (err) { if (err && err.code === 'ESRCH') return null; }
  }
  return { host: String(o.host || 'another computer') };
}
const MK_KEY_RE = /^[A-Za-z][A-Za-z0-9]{0,31}$/;
function cleanChanges(changes) {
  const s = v => (v == null ? '' : String(v)).trim().slice(0, MEAS_MAX);
  return (Array.isArray(changes) ? changes : []).filter(c => c && typeof c === 'object' && c.personId && c.boxes && typeof c.boxes === 'object')
    .map(c => {
      const boxes = {};
      Object.keys(c.boxes).forEach(k => { const b = c.boxes[k]; if (MK_KEY_RE.test(k) && b && typeof b === 'object') boxes[k] = { was: s(b.was), now: s(b.now) }; });
      return { personId: String(c.personId), boxes };
    }).filter(c => Object.keys(c.boxes).length);
}
function pruneBackups(dir, base) {
  try {
    const mine = fs.readdirSync(dir).filter(f => f.startsWith(base + ' before MiKostume ') && f.endsWith('.mikast'))
      .map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    mine.slice(MK_BACKUPS_KEPT).forEach(x => { try { fs.unlinkSync(path.join(dir, x.f)); } catch (_) {} });
  } catch (_) {}
}
ipcMain.handle('mikast:sendMeas', (_e, prodPath, changes, fromName) => {
  if (typeof prodPath !== 'string' || path.extname(prodPath).toLowerCase() !== '.mikast') return { error: 'Not a MiKast production file.' };
  if (!fs.existsSync(prodPath)) return { error: 'The MiKast file is no longer there (use Find File…).' };
  const list = cleanChanges(changes);
  if (!list.length) return { written: true, conflicts: [] };
  const dir = path.dirname(prodPath);
  const open = mikastOpenOn(prodPath);
  const date = todayIsoMain();
  try {
    if (open) {
      // MiKast has it open: never touch the .mikast; MiKast picks these up and saves them
      const f = path.join(dir, MK_IN_FILE);
      let cur = null;
      try { cur = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}
      const entries = cur && cur.format === 'mikostume-meas' && Array.isArray(cur.entries) ? cur.entries : [];
      list.forEach(c => entries.push({ id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), from: 'MiKostume',
        file: String(fromName || '').slice(0, 120), sent: new Date().toISOString(), date, personId: c.personId, boxes: c.boxes }));
      writeFileAtomic(f, JSON.stringify({ format: 'mikostume-meas', version: 1, entries }, null, 2));
      return { queued: true, host: open.host };
    }
    // MiKast closed: write only these boxes into the .mikast, after a backup
    const text = fs.readFileSync(prodPath, 'utf8');
    const prod = JSON.parse(text);
    if (!prod || prod.format !== 'mikast' || !Array.isArray(prod.people)) return { error: 'Not a MiKast production file.' };
    const conflicts = [];
    let changed = false;
    list.forEach(c => {
      const p = prod.people.find(x => x && x.id === c.personId);
      if (!p) return;
      if (!p.meas || typeof p.meas !== 'object' || Array.isArray(p.meas)) p.meas = {};
      const done = [];
      Object.entries(c.boxes).forEach(([k, b]) => {
        const cur = p.meas[k] == null ? '' : String(p.meas[k]).trim();
        if (cur !== b.was && cur !== b.now) { conflicts.push({ personId: c.personId, k, cur }); return; }   // changed in MiKast meanwhile
        if (b.now) p.meas[k] = b.now; else delete p.meas[k];
        done.push(k);
      });
      if (done.length) {
        const prev = p.measFrom && Array.isArray(p.measFrom.boxes) ? p.measFrom.boxes.map(String) : [];   // kept until typed over in MiKast
        p.measFrom = { app: 'MiKostume', date, boxes: [...new Set([...prev, ...done])] };      // MiKast shows "Updated by MiKostume (date)"
        changed = true;
      }
    });
    if (changed) {
      const bdir = path.join(dir, MK_BACKUP_DIR);
      const base = path.basename(prodPath, path.extname(prodPath));
      const n = new Date(), stamp = `${todayIsoMain()} ${String(n.getHours()).padStart(2, '0')}${String(n.getMinutes()).padStart(2, '0')}${String(n.getSeconds()).padStart(2, '0')}`;
      fs.mkdirSync(bdir, { recursive: true });
      fs.writeFileSync(path.join(bdir, `${base} before MiKostume ${stamp}.mikast`), text, 'utf8');
      pruneBackups(bdir, base);
      // savedAt left alone (Mike, 2026-11-01): MiStage and MiKallbook don't see a production change
      writeFileAtomic(prodPath, JSON.stringify(prod, null, 2));
    }
    return { written: true, conflicts };
  } catch (err) {
    return { error: busyErr(err) ? 'The MiKast file is in use. Try again in a moment.' : 'Could not write to MiKast: ' + ((err && err.message) || String(err)) };
  }
});

// ── IPC: CSV into <Name>/reports/ (starts with a BOM so Excel reads UTF-8)
function reportsDirOf(filePath) {
  if (typeof filePath !== 'string' || path.extname(filePath).toLowerCase() !== '.' + FILE_EXT) return null;
  return path.join(path.dirname(filePath), REPORT_DIR);
}
function cleanName(fileName, fallback) {
  return String(fileName || fallback).replace(/[\\/:*?"<>|]+/g, '-').trim() || fallback;
}
ipcMain.handle('report:text', async (_e, text, filePath, fileName) => {
  const dir = reportsDirOf(filePath);
  if (!dir) return { error: 'The file has not been saved.' };
  const name = cleanName(fileName, 'People.csv');
  if (!/\.(csv|txt)$/i.test(name)) return { error: 'Only .csv or .txt files.' };
  const target = path.join(dir, name);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = target + '.tmp';
    fs.writeFileSync(tmp, '﻿' + String(text || ''), 'utf8');
    fs.renameSync(tmp, target);
    return { path: target };
  } catch (err) {
    return { error: busyErr(err) ? `${name} is open in another program (Excel?). Close it and try again.` : (err && err.message) || String(err) };
  }
});

// ── IPC: PDF into <Name>/reports/ (Phase 2) ──────────────────────────
// The page builds the printed pages as one HTML document. It is written to a
// file in the temp folder, opened in a hidden window with scripts off,
// printed to PDF (US Letter, the page's own margins), then removed. (As MiStage.)
ipcMain.handle('report:pdf', async (_e, html, filePath, fileName) => {
  const dir = reportsDirOf(filePath);
  if (!dir) return { error: 'The file has not been saved.' };
  const name = cleanName(fileName, 'Report.pdf');
  if (!/\.pdf$/i.test(name)) return { error: 'Only .pdf files.' };
  if (typeof html !== 'string' || !html.startsWith('<!DOCTYPE html>') || html.length > 40 * 1024 * 1024) return { error: 'Nothing to print.' };
  const target = path.join(dir, name);
  const appUrl = pathToFileURL(__dirname).href.replace(/\/?$/, '/');
  const docHtml = html.replace('href="mi-fonts.css"', `href="${appUrl}mi-fonts.css"`);
  const tmp = path.join(app.getPath('temp'), `mikostume-print-${process.pid}-${Date.now()}.html`);
  let win = null;
  try {
    fs.writeFileSync(tmp, docHtml, 'utf8');
    win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    await win.loadFile(tmp);
    await new Promise(r => setTimeout(r, 400));                       // fonts settle
    const data = await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(target + '.tmp', data);
    fs.renameSync(target + '.tmp', target);
    return { path: target };
  } catch (err) {
    return { error: busyErr(err) ? `${name} is open in another program (a PDF viewer?). Close it and try again.` : 'Could not save the PDF: ' + ((err && err.message) || String(err)) };
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    try { fs.unlinkSync(tmp); } catch (_) {}
  }
});

// Only files MiKostume made, in a reports/ folder, can be opened or shown
function isReportFile(p) {
  return typeof p === 'string' && /^\.(pdf|csv|txt)$/i.test(path.extname(p)) &&
         path.basename(path.dirname(p)) === REPORT_DIR && fs.existsSync(p);
}
ipcMain.handle('report:open', async (_e, p) => { if (isReportFile(p)) await shell.openPath(p); return true; });
ipcMain.handle('report:reveal', (_e, p) => { if (isReportFile(p)) shell.showItemInFolder(p); return true; });

// ── User Manual window (Utilities › User Manual / ? / F1) ─────────────────
// One window, reused if already open. Exit closes it with everything else.
let manualWindow = null;
ipcMain.handle('app:version', () => app.getVersion());   // About (row 8)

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
    title: 'MiKostume Manual',
    backgroundColor: '#111110',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  manualWindow.setMenuBarVisibility(false);
  manualWindow.loadFile(file);
  manualWindow.on('page-title-updated', e => e.preventDefault());   // keep "MiKostume Manual"
  manualWindow.on('closed', () => { manualWindow = null; });
});

// ── IPC: app ──────────────────────────────────────────────────────────────
ipcMain.on('app:title', (_e, t) => {
  if (process.platform === 'darwin' && mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.setDocumentEdited(/\s\*$/.test(String(t || ''))); } catch (_) {}   // 2026-11-20
  }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle(String(t || 'MiKostume'));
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
    const fileArg = findFileArg(argv);              // a file double-clicked while running (2026-11-20)
    if (fileArg) setTimeout(() => queueOpen(fileArg), 0);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

// ── Menu bar: File / Utilities (2026-11-20, the same as MiKonsole) ──────────
// Replaces the header's New / Open / Save / Save As buttons, its Utilities
// dropdown and its Exit button (mi-menubar.js in the page hides them). Every
// item runs what the header button did: runPageCmd() asks the page, which
// clicks that same button, so nothing about saving or opening changed.
//
// Windows: the menu is set on the main window only (setMenu); the application
// menu stays null, so the manual and every other window still have no menu
// bar. Only our own items: no Reload (Ctrl+R) or Developer Tools
// (Ctrl+Shift+I) as in Electron's default menu (2026.01, row 12/13). The page
// keeps its own Ctrl+N/O/S/Shift+S keys (registerAccelerator:false: the menu
// only shows them).
// Mac: the menu belongs to the app. App menu (About, Hide, Quit), File, Edit
// (Electron's role: copy / paste / undo in text boxes), Utilities, Window.
// Cmd+Q goes through before-quit, which asks the page first.
let utilMenuItems = [];          // the page's Utilities dropdown ('menubar:util')
let pendingOpen   = null;        // a file double-clicked before the page was ready
let openReady     = false;
const launchPaths = new Set();   // double-clicked files: openPath accepts them too

// Run a command in the page. userGesture=true, as a click would be (some
// Utilities items open file pickers or print).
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
    // Two files with the same name: add the folder each is in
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

// The page's Utilities dropdown as menu items: hidden items left out,
// separators tidied, a key shown in a hint (F1, Ctrl+P) shown beside the item.
// Utilities items shown in the File menu instead, the traditional place (Mike, 2026-11-20)
const FILE_MENU_UTIL_IDS = ['miPrint', 'miCsv', 'miWearCsv', 'miPiecesCsv'];
function utilMenuItem(it, isMac) {
  const item = { label: menuEsc(it.label), enabled: !it.disabled, click: () => runPageCmd('util', it.id) };
  const key = /^(F\d{1,2}|Ctrl\+[A-Z0-9])$/i.test(it.key || '') ? it.key.replace(/^Ctrl\+/i, 'CmdOrCtrl+') : '';
  if (key && !isMac) { item.accelerator = key; item.registerAccelerator = false; }
  return item;
}
function fileUtilItems(isMac) {
  return FILE_MENU_UTIL_IDS
    .map(id => utilMenuItems.find(it => it.id === id && !it.hidden && !it.sep && !it.note))
    .filter(Boolean)
    .map(it => utilMenuItem(it, isMac));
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
  return out.length ? out : [{ label: 'Nothing here yet', enabled: false }];
}

function installAppMenu() {
  const isMac = process.platform === 'darwin';
  const acc = a => isMac ? { accelerator: a } : { accelerator: a, registerAccelerator: false };
  const sep = { type: 'separator' };
  const fromUtil = fileUtilItems(isMac);   // Print & PDF… and the CSV exports
  const fileMenu = { label: isMac ? 'File' : '&File', submenu: [
    { label: 'New',           ...acc('CmdOrCtrl+N'),       click: () => runPageCmd('new') },
    { label: 'Open…',    ...acc('CmdOrCtrl+O'),       click: () => runPageCmd('open') },
    { label: 'Open Recent', submenu: recentMenuItems() },
    sep,
    { label: 'Save',          ...acc('CmdOrCtrl+S'),       click: () => runPageCmd('save') },
    { label: 'Save As…', ...acc('CmdOrCtrl+Shift+S'), click: () => runPageCmd('saveas') },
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
  const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
  utilMenuItems = items.slice(0, 60).map(it => ({
    id: str(it && it.id, 80), label: str(it && it.label, 100), key: str(it && it.key, 20),
    sep: !!(it && it.sep), note: !!(it && it.note), hidden: !!(it && it.hidden), disabled: !!(it && it.disabled)
  }));
  installAppMenu();
});

const OPEN_EXTS = ["mikostume"];   // files this app opens

// ── Double-clicked files (file association in package.json) ──────────────
// Windows passes the file on the command line, to a first launch
// (process.argv) or to the running app (second-instance). The Mac uses
// 'open-file'. The page asks for a waiting file once it has started.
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
  // Windows: no application menu (every window would get it); the main
  // window's own menu bar is set by installAppMenu() once it exists. Mac: the app menu.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  mainWindow = createMainWindow();
  installAppMenu();                                   // menu bar (2026-11-20)
  mainWindow.webContents.on('did-start-loading', () => { openReady = false; });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow();
  });
});

app.on('before-quit', (e) => {
  // Mac Cmd+Q / Dock > Quit (2026-11-20): ask the page first, as the X does.
  // Its Exit sends 'app:quit', which sets allowClose and quits.
  if (!allowClose && mainWindow && !mainWindow.isDestroyed()) {
    const wc = mainWindow.webContents;
    const dead = (typeof wc.isCrashed === 'function' && wc.isCrashed()) || wc.isLoading();
    if (!dead) { e.preventDefault(); wc.send('app:close-request'); return; }
  }
  allowClose = true;
  releaseWindows();
  if (heicWorker) { try { heicWorker.terminate(); } catch (_) {} }
});
app.on('window-all-closed', () => app.quit());
