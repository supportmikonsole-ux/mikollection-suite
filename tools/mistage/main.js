'use strict';

/**
 * MiStage: Electron main process
 *
 *   - One main window (same reveal pattern as MiKonsole, MiKue, MiKallbook
 *     and MiKast: born at work-area size, maximized at opacity 0, then
 *     revealed; 10 s failsafe). Maximized on Windows and Mac alike, the
 *     same as MiKue (Mike, 2026-10-24: no true full screen on Mac).
 *   - MiStage files: open and save, and the recent list for the start screen.
 *     A file is an Ensemble (Choir or Show Choir) or a Production
 *     (Dramatic): ens.kind, Phase 7. Each lives in its own folder:
 *       <Ensemble>/<Ensemble>.mistage   (JSON)
 *       <Ensemble>/reports/             (charts and lists: PDFs and CSV, Phase 5)
 *       <Ensemble>/share/               (the Performers' View PDF for phones, its QR code and poster)
 *   - Close requests go to the page first so unsaved changes can be kept
 *
 * Member lists are often students' names: nothing here uploads anything.
 */

const { app, BrowserWindow, ipcMain, dialog, screen, shell, Menu } = require('electron');
const path = require('path');
const fs   = require('fs');
const { pathToFileURL } = require('url');

// Same Windows DPI handling as MiKonsole
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('high-dpi-support', 'true');
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
}

const ENS_EXT     = 'mistage';
const REPORT_DIR  = 'reports';
const SHARE_DIR   = 'share';
const VIDEO_DIR   = 'videos';                       // Phase 12: blocking videos
const IMPORT_EXTS = ['csv', 'txt', 'tsv'];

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
    title: 'MiStage',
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

function settingsPath() { return path.join(app.getPath('userData'), 'mistage-settings.json'); }
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) || {}; } catch (_) { return {}; }
}
function writeSettings(obj) {
  try { writeFileAtomic(settingsPath(), JSON.stringify(obj, null, 2)); } catch (_) {}
}

// ── Remembered folders: file dialogs open where you were last ────────────
// 'ensembles' = the folder that holds the Ensemble folders; 'import' = last CSV folder.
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
// <Ensembles>/<Name>/<Name>.mistage -> <Ensembles> (a file not in its own folder -> its folder)
function ensDirOf(ensPath) {
  const dir = path.dirname(ensPath);
  return path.basename(dir) === path.basename(ensPath, path.extname(ensPath)) ? path.dirname(dir) : dir;
}

// What a file is called for its kind (Phase 7)
function fileNoun(kind) { return kind === 'dramatic' ? 'Production' : 'Ensemble'; }      // Show Choir files are Ensembles too
function okKind(kind) { return kind === 'showchoir' || kind === 'dramatic' ? kind : 'choir'; }

// ── Recent files, for the start screen (Phase 7) ──────────────────────────
const RECENT_MAX = 8;
function recentList() {
  const r = readSettings().recents;
  return Array.isArray(r) ? r.filter(x => x && typeof x.path === 'string' && x.path) : [];
}
function addRecent(ensPath, kind) {
  const s = readSettings();
  const key = p => path.resolve(p).toLowerCase();
  s.recents = [{ path: ensPath, name: path.basename(ensPath, path.extname(ensPath)), kind: okKind(kind) }]
    .concat(recentList().filter(x => key(x.path) !== key(ensPath)))
    .slice(0, RECENT_MAX);
  writeSettings(s);
  try { app.addRecentDocument(s.recents[0].path); } catch (_) {}   // Windows Jump List / Mac Dock menu
  installAppMenu();                                                // File > Open Recent (2026-11-20)
}

// ── IPC: MiStage files ────────────────────────────────────────────────────
function readEnsFile(ensPath) {
  let ens;
  try {
    ens = JSON.parse(fs.readFileSync(ensPath, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return { error: `"${path.basename(ensPath)}" is no longer there. It may have been moved or deleted.` };
    return { error: 'Could not read the MiStage file: ' + err.message };
  }
  if (!ens || ens.format !== 'mistage' || !Array.isArray(ens.members)) {
    return { error: 'Not a MiStage file.' };
  }
  rememberDir('ensembles', ensDirOf(ensPath));
  addRecent(ensPath, ens.kind);
  return { ens, ensPath };
}

ipcMain.handle('ens:open', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Open (Ensemble or Production)',
    defaultPath: rememberedDir('ensembles'),
    filters: [{ name: 'MiStage file', extensions: [ENS_EXT] }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  return readEnsFile(r.filePaths[0]);
});

// The start screen's list: files that are still there
ipcMain.handle('ens:recents', () => recentList()
  .filter(x => { try { return fs.statSync(x.path).isFile(); } catch (_) { return false; } })
  .map(x => ({ path: x.path, name: String(x.name || path.basename(x.path, path.extname(x.path))), kind: okKind(x.kind), folder: path.dirname(x.path) })));

// Open one of them. Only paths on the recent list, so the page can't ask for any file.
ipcMain.handle('ens:openPath', (_e, p) => {
  p = String(p || '');
  if (!recentList().some(x => x.path === p) && !launchPaths.has(p)) return { error: 'That file is not on the recent list.' };
  return readEnsFile(p);
});

ipcMain.handle('ens:save', async (_e, ens, existingPath) => {
  let ensPath = existingPath;

  const noun = fileNoun(ens && ens.kind);
  if (!ensPath) {
    const base0 = (ens && ens.name ? String(ens.name) : 'Untitled ' + noun).replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Untitled ' + noun;
    const r = await dialog.showSaveDialog(mainWindow, {
      title: `Save ${noun} (a folder is created for it)`,
      defaultPath: path.join(rememberedDir('ensembles'), base0 + '.' + ENS_EXT),
      filters: [{ name: 'MiStage ' + noun, extensions: [ENS_EXT] }]
    });
    if (r.canceled || !r.filePath) return { canceled: true };

    let chosen = r.filePath;
    if (path.extname(chosen).toLowerCase() !== '.' + ENS_EXT) chosen += '.' + ENS_EXT;
    const base = path.basename(chosen, path.extname(chosen));
    const dir  = path.dirname(chosen);

    // Each Ensemble lives in its own folder: <Name>/<Name>.mistage + reports/
    const ensDir = path.basename(dir) === base ? dir : path.join(dir, base);
    ensPath = path.join(ensDir, base + '.' + ENS_EXT);
    if (ensPath !== chosen && fs.existsSync(ensPath)) {
      const c = dialog.showMessageBoxSync(mainWindow, {
        type: 'warning', buttons: ['Replace', 'Cancel'], defaultId: 1, cancelId: 1,
        message: `A MiStage file named "${base}" already exists in that location.`,
        detail: 'Replace it?'
      });
      if (c !== 0) return { canceled: true };
    }
  }

  const ensDir = path.dirname(ensPath);
  try {
    fs.mkdirSync(path.join(ensDir, REPORT_DIR), { recursive: true });
  } catch (err) {
    return { error: `Could not create the ${noun} folder: ` + err.message };
  }

  const out = JSON.parse(JSON.stringify(ens));
  out.format  = 'mistage';
  out.version = 1;
  out.savedAt = new Date().toISOString();

  rememberDir('ensembles', ensDirOf(ensPath));
  try {
    writeFileAtomic(ensPath, JSON.stringify(out, null, 2));
  } catch (err) {
    const busy = err && (err.code === 'EBUSY' || err.code === 'EPERM');
    return { error: busy ? `The ${noun} file is in use by another program. Close it and try again.` : `Could not write the ${noun} file: ` + err.message };
  }
  addRecent(ensPath, out.kind);
  return { ensPath };
});

// ── IPC: member import (CSV / tab-separated text) ─────────────────────────
ipcMain.handle('import:pick', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Import Members (CSV)',
    defaultPath: rememberedDir('import'),
    filters: [{ name: 'CSV or text', extensions: IMPORT_EXTS }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  const p = r.filePaths[0];
  rememberDir('import', path.dirname(p));
  try {
    const st = fs.statSync(p);
    if (st.size > 5 * 1024 * 1024) return { error: `"${path.basename(p)}" is too large for a member list (over 5 MB).` };
    let text = fs.readFileSync(p, 'utf8');
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    return { name: path.basename(p), text };
  } catch (err) {
    const busy = err && (err.code === 'EBUSY' || err.code === 'EPERM');
    return { error: busy ? `"${path.basename(p)}" is open in another program (Excel?). Close it and try again.` : 'Could not read the file: ' + err.message };
  }
});

// ── IPC: MiKast link (Phase 2) ───────────────────────────────────────────
// MiStage only READS a .mikast file, and passes the page only what it needs:
// the production's id, name, save time, groups, and each person's id, name,
// section, groups and active flag, and (Phase 10, for Dramatic files) role / track and billing.
// Of the measurements, only Height (Phase 14, for Height Order) and the production's in / cm unit.
// No contact details, numbers or other measurements.
function mikastSummary(prod, prodPath) {
  const s = v => (v == null ? '' : String(v));
  return {
    id: s(prod.id),
    name: path.basename(prodPath, path.extname(prodPath)),      // MiKast names a production by its file
    savedAt: s(prod.savedAt),
    measUnit: prod.measUnit === 'cm' ? 'cm' : 'in',
    groups: (Array.isArray(prod.groups) ? prod.groups : []).filter(g => g && typeof g === 'object')
      .map(g => ({ id: s(g.id), name: s(g.name) || 'Group' })),
    people: (Array.isArray(prod.people) ? prod.people : []).filter(p => p && typeof p === 'object' && p.id)
      .map(p => ({ id: s(p.id), first: s(p.first), last: s(p.last), section: s(p.section).trim(),
        role: s(p.role).trim(), billing: ['principal', 'supporting', 'chorus'].includes(s(p.billing)) ? s(p.billing) : '',
        height: p.meas && typeof p.meas === 'object' ? s(p.meas.height).trim().slice(0, 40) : '',
        groups: Array.isArray(p.groups) ? p.groups.map(s) : [], active: p.active !== false }))
  };
}
function readMikast(p) {
  if (typeof p !== 'string' || path.extname(p).toLowerCase() !== '.mikast') return { error: 'Not a MiKast production file.' };
  if (!fs.existsSync(p)) return { missing: true };
  let prod;
  try { prod = JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (err) {
    const busy = err && (err.code === 'EBUSY' || err.code === 'EPERM');
    return { error: busy ? 'The MiKast file is in use. Try again in a moment.' : 'Could not read the MiKast file: ' + err.message };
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
  rememberDir('mikast', ensDirOf(p));
  const out = readMikast(p);
  return out.prod ? { path: p, prod: out.prod } : out;
});
ipcMain.handle('mikast:read', (_e, p) => readMikast(p));

// ── MiKhoral: a concert program for a Performance (khoral.js) ─────────────
// Reads the library (never writes it). mikhoral-read-main.js is shared with MiKallbook.
require('./mikhoral-read-main')({ ipcMain, dialog, getMainWindow: () => mainWindow, rememberedDir, rememberDir });

// ── IPC: MiKast sign-ins, for the Attendance view and grid (2026-12-01) ───
// claude/MiStage_Attendance_and_SchoolIDs_Plan.md. Read only, like the link:
//   - the calls from the saved .mikast's link block (MiKast works out who is
//     called and writes it there on every save: id, date, kind, times, called[])
//   - the sign-ins from attendance.json next to it (written by MiKast the moment
//     each one happens): per call, per person, only the status and its time.
// No names, notes, "by", numbers or contact details.
// Watching polls every 2 s (MiKast replaces attendance.json by rename, which
// fs.watch misses), the same as MiKallbook's MiKast link.
const ATT_STATES = ['in', 'late', 'absent', 'excused', 'extra'];
const attLast = new Map();               // path -> the last good payload (a file caught mid-write keeps it)
function attSig(p) {
  const one = f => { try { const st = fs.statSync(f); return `${st.mtimeMs}:${st.size}`; } catch (_) { return 'none'; } };
  return one(p) + '|' + one(path.join(path.dirname(p), 'attendance.json'));
}
function readAttendance(p) {
  if (typeof p !== 'string' || path.extname(p).toLowerCase() !== '.mikast') return { path: String(p || ''), error: 'Not a MiKast production file.' };
  if (!fs.existsSync(p)) return { path: p, missing: true };
  const s = v => (v == null ? '' : String(v));
  let prod;
  try { prod = JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (err) {
    const last = attLast.get(p);
    if (last) return Object.assign({}, last, { stale: true });
    const busy = err && (err.code === 'EBUSY' || err.code === 'EPERM');
    return { path: p, error: busy ? 'The MiKast file is in use.' : 'Could not read the MiKast file.' };
  }
  if (!prod || prod.format !== 'mikast') return { path: p, error: 'Not a MiKast production file.' };
  const link = prod.link && typeof prod.link === 'object' ? prod.link : null;
  const calls = (link && Array.isArray(link.calls) ? link.calls : []).filter(c => c && typeof c === 'object' && c.id)
    .map(c => ({ id: s(c.id), date: s(c.date), kind: s(c.kind), start: s(c.start), end: s(c.end), show: s(c.show),
      called: Array.isArray(c.called) ? c.called.map(s) : [] }));
  const att = {};
  let attError = '';
  const ap = path.join(path.dirname(p), 'attendance.json');
  if (fs.existsSync(ap)) {
    try {
      const raw = JSON.parse(fs.readFileSync(ap, 'utf8'));
      const rc = raw && typeof raw === 'object' && raw.calls && typeof raw.calls === 'object' ? raw.calls : {};
      for (const [cid, ac] of Object.entries(rc)) {
        if (!ac || typeof ac !== 'object' || !ac.att || typeof ac.att !== 'object') continue;
        const one = {};
        for (const [pid, r] of Object.entries(ac.att)) {
          if (r && typeof r === 'object' && ATT_STATES.includes(r.s)) one[pid] = { s: r.s, at: s(r.at) };
        }
        att[cid] = one;
      }
    } catch (_) {
      const last = attLast.get(p);
      if (last) return Object.assign({}, last, { stale: true });  // caught mid-write: keep what we had, read again next time
      attError = 'Could not read the sign-ins (attendance.json).';
    }
  }
  const out = { path: p, prodId: s(prod.id), name: path.basename(p, path.extname(p)), savedAt: s(prod.savedAt), hasLink: !!link, calls, att, attError };
  if (!attError) attLast.set(p, out);
  return out;
}
function attPaths(list) {
  return [...new Set((Array.isArray(list) ? list : []).map(x => String(x || '')).filter(x => path.extname(x).toLowerCase() === '.mikast'))].slice(0, 20);
}
ipcMain.handle('attend:read', (_e, list) => attPaths(list).map(readAttendance));
let attWatch = null;                     // { paths, sigs: Map, timer }
function attStop() { if (attWatch) clearInterval(attWatch.timer); attWatch = null; }
ipcMain.handle('attend:watch', (e, list) => {
  attStop();
  const paths = attPaths(list);
  if (!paths.length) return [];
  const sender = e.sender;
  const sigs = new Map(paths.map(x => [x, attSig(x)]));
  const timer = setInterval(() => {
    if (sender.isDestroyed()) { attStop(); return; }
    let changed = false;
    paths.forEach(x => { const g = attSig(x); if (g !== sigs.get(x)) { sigs.set(x, g); changed = true; } });
    if (!changed) return;
    const data = paths.map(readAttendance);
    data.forEach(d => { if (d.stale) sigs.set(d.path, ''); });              // caught mid-write: read again on the next tick
    sender.send('attend:data', data);
  }, 2000);
  attWatch = { paths, sigs, timer };
  return paths.map(readAttendance);
});
ipcMain.handle('attend:unwatch', () => { attStop(); return true; });

// ── IPC: CSV into <Ensemble>/reports/ (starts with a BOM so Excel reads UTF-8)
function reportsDirOf(ensPath) {
  if (typeof ensPath !== 'string' || path.extname(ensPath).toLowerCase() !== '.' + ENS_EXT) return null;
  return path.join(path.dirname(ensPath), REPORT_DIR);
}
function cleanName(fileName, fallback) {
  return String(fileName || fallback).replace(/[\\/:*?"<>|]+/g, '-').trim() || fallback;
}
ipcMain.handle('report:text', async (_e, text, ensPath, fileName) => {
  const dir = reportsDirOf(ensPath);
  if (!dir) return { error: 'The Ensemble has not been saved.' };
  const name = cleanName(fileName, 'Members.csv');
  if (!/\.(csv|txt)$/i.test(name)) return { error: 'Only .csv or .txt files.' };
  const target = path.join(dir, name);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = target + '.tmp';
    fs.writeFileSync(tmp, '﻿' + String(text || ''), 'utf8');
    fs.renameSync(tmp, target);
    return { path: target };
  } catch (err) {
    const busy = err && (err.code === 'EBUSY' || err.code === 'EPERM');
    return { error: busy ? `${name} is open in another program (Excel?). Close it and try again.` : (err && err.message) || String(err) };
  }
});
// ── IPC: PDF into <Ensemble>/reports/ (Phase 5) ──────────────────────────
// The page builds the printed pages as one HTML document. It is written to a
// file in the temp folder, opened in a hidden window with scripts off,
// printed to PDF (US Letter, the page's own margins), then removed.
function shareDirOf(ensPath) {
  if (typeof ensPath !== 'string' || path.extname(ensPath).toLowerCase() !== '.' + ENS_EXT) return null;
  return path.join(path.dirname(ensPath), SHARE_DIR);
}
ipcMain.handle('report:pdf', (_e, html, ensPath, fileName) => htmlToPdf(html, reportsDirOf(ensPath), fileName));
ipcMain.handle('share:pdf', (_e, html, ensPath, fileName) => htmlToPdf(html, shareDirOf(ensPath), fileName));
async function htmlToPdf(html, dir, fileName) {
  if (!dir) return { error: 'The Ensemble has not been saved.' };
  const name = cleanName(fileName, 'Chart.pdf');
  if (!/\.pdf$/i.test(name)) return { error: 'Only .pdf files.' };
  if (typeof html !== 'string' || !html.startsWith('<!DOCTYPE html>') || html.length > 40 * 1024 * 1024) return { error: 'Nothing to print.' };
  const target = path.join(dir, name);
  // The stylesheets the pages use, from the app's own folder
  const appUrl = pathToFileURL(__dirname).href.replace(/\/?$/, '/');
  const doc = html.replace('href="mi-fonts.css"', `href="${appUrl}mi-fonts.css"`).replace('href="mistage.css"', `href="${appUrl}mistage.css"`);
  const tmp = path.join(app.getPath('temp'), `mistage-print-${process.pid}-${Date.now()}.html`);
  let win = null;
  try {
    fs.writeFileSync(tmp, doc, 'utf8');
    win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    await win.loadFile(tmp);
    await new Promise(r => setTimeout(r, 400));                       // fonts settle
    const data = await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
    fs.mkdirSync(dir, { recursive: true });
    const part = target + '.tmp';
    fs.writeFileSync(part, data);
    fs.renameSync(part, target);
    return { path: target };
  } catch (err) {
    const busy = err && (err.code === 'EBUSY' || err.code === 'EPERM');
    return { error: busy ? `${name} is open in another program (a PDF viewer?). Close it and try again.` : 'Could not save the PDF: ' + ((err && err.message) || String(err)) };
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    try { fs.unlinkSync(tmp); } catch (_) {}
  }
}

// The QR code as a picture, into <Ensemble>/share/ (sharing)
ipcMain.handle('share:png', async (_e, dataUrl, ensPath, fileName) => {
  const dir = shareDirOf(ensPath);
  if (!dir) return { error: 'The Ensemble has not been saved.' };
  const name = cleanName(fileName, 'QR code.png');
  if (!/\.png$/i.test(name)) return { error: 'Only .png files.' };
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m || m[1].length > 8 * 1024 * 1024) return { error: 'Nothing to save.' };
  const target = path.join(dir, name);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(target + '.tmp', Buffer.from(m[1], 'base64'));
    fs.renameSync(target + '.tmp', target);
    return { path: target };
  } catch (err) {
    const busy = err && (err.code === 'EBUSY' || err.code === 'EPERM');
    return { error: busy ? `${name} is open in another program. Close it and try again.` : 'Could not save the picture: ' + ((err && err.message) || String(err)) };
  }
});

// ── IPC: video (Phase 12) ─────────────────────────────────────────────
// The fonts (Barlow Condensed only) and drawing styles, for the stage picture drawn into each video
ipcMain.handle('video:assets', () => {
  try {
    const fonts = fs.readFileSync(path.join(__dirname, 'mi-fonts.css'), 'utf8');
    const faces = (fonts.match(/@font-face\s*\{[^}]*\}/g) || []).filter(b => /Barlow Condensed/.test(b)).join('\n');
    const css = fs.readFileSync(path.join(__dirname, 'mistage.css'), 'utf8');
    return { css: faces + '\n' + css };
  } catch (err) { return { css: '', error: String((err && err.message) || err) }; }
});
// A finished video into <folder>/videos/
ipcMain.handle('video:save', async (_e, bytes, ensPath, fileName) => {
  if (typeof ensPath !== 'string' || path.extname(ensPath).toLowerCase() !== '.' + ENS_EXT) return { error: 'The file has not been saved.' };
  const dir = path.join(path.dirname(ensPath), VIDEO_DIR);
  const name = cleanName(fileName, 'Video.mp4');
  if (!/\.(mp4|webm)$/i.test(name)) return { error: 'Only .mp4 or .webm files.' };
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 4 * 1024 * 1024 * 1024) return { error: 'Nothing to save.' };
  const target = path.join(dir, name);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(target + '.tmp', Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    fs.renameSync(target + '.tmp', target);
    return { path: target };
  } catch (err) {
    const busy = err && (err.code === 'EBUSY' || err.code === 'EPERM');
    return { error: busy ? `${name} is open in another program (a video player?). Close it and try again.` : 'Could not save the video: ' + ((err && err.message) || String(err)) };
  }
});

// Only files MiStage made, in an Ensemble's reports/, share/ or videos/ folder, can be opened or shown
function isReportFile(p) {
  return typeof p === 'string' && /^\.(pdf|csv|txt|png|mp4|webm)$/i.test(path.extname(p)) &&
         [REPORT_DIR, SHARE_DIR, VIDEO_DIR].includes(path.basename(path.dirname(p))) && fs.existsSync(p);
}
ipcMain.handle('report:open', async (_e, p) => { if (isReportFile(p)) await shell.openPath(p); return true; });
ipcMain.handle('report:reveal', (_e, p) => { if (isReportFile(p)) shell.showItemInFolder(p); return true; });

// ── IPC: the user manual (F1, ?, Utilities › User Manual) ─────────────────
const MANUAL_FILE = 'MiStage_Manual_v3.html';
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
    title: 'MiStage Manual',
    backgroundColor: '#111110',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  manualWindow.setMenuBarVisibility(false);
  manualWindow.loadFile(file);
  manualWindow.on('page-title-updated', e => e.preventDefault());   // keep "MiStage Manual"
  manualWindow.on('closed', () => { manualWindow = null; });
});

// ── IPC: app ──────────────────────────────────────────────────────────────
ipcMain.on('app:title', (_e, t) => {
  if (process.platform === 'darwin' && mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.setDocumentEdited(/\s\*$/.test(String(t || ''))); } catch (_) {}   // 2026-11-20
  }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle(t);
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
const FILE_MENU_UTIL_IDS = ['miPrint', 'miCsv'];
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

const OPEN_EXTS = ["mistage"];   // files this app opens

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
});
app.on('window-all-closed', () => app.quit());
