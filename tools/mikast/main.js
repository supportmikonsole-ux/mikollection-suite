'use strict';

/**
 * MiKast: Electron main process
 *
 *   - One main window (same reveal pattern as MiKonsole, MiKue and
 *     MiKallbook: born at work-area size, maximized at opacity 0, then
 *     revealed; 10 s failsafe)
 *   - Production files: open and save. Each production lives in its own folder:
 *       <Production>/<Production>.mikast   (JSON)
 *       <Production>/headshots/            (headshot images, copied in on save)
 *       <Production>/reports/              (roster, contact sheet, sign-in numbers, call sheets, schedule; PDFs and CSV)
 *   - Close requests go to the page first so unsaved changes can be kept
 *   - User Manual in its own window (Utilities › User Manual, F1)
 *   - Sign-in from phones and the door kiosk, and attendance.json (signin-main.js)
 *
 * Rosters hold people's contact details (often minors' in school shows):
 * nothing here uploads anything. Everything stays in the production folder.
 */

const { app, BrowserWindow, ipcMain, dialog, screen, shell, clipboard, Menu } = require('electron');
const path = require('path');
const fs   = require('fs');

// Same Windows DPI handling as MiKonsole (see its main.js for the history)
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('high-dpi-support', 'true');
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
}

const PROD_EXT      = 'mikast';
const HEADSHOT_DIR  = 'headshots';
const REPORT_DIR    = 'reports';
const IMAGE_EXTS    = ['jpg', 'jpeg', 'png', 'webp'];
const HEADSHOT_MAX  = 2 * 1024 * 1024;      // 2 MB (Mike, 2026-10-19)
const IMPORT_EXTS   = ['csv', 'txt', 'tsv'];
const MANUAL_FILE   = 'MiKast_Manual_v7.html';

let mainWindow = null;
let allowClose = false;

// Sign-in sharing and attendance.json (Phase 3)
const signin = require('./signin-main')({ ipcMain, getMainWindow: () => mainWindow, isQuitting: () => allowClose, electron: { BrowserWindow, screen } });
// MiKostume's measurements in, and open.json while a production is open (mikostume-main.js)
const kostume = require('./mikostume-main')({ ipcMain, getMainWindow: () => mainWindow });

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
    title: 'MiKast',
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
function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function uniqueTarget(dir, fileName, srcStat) {
  const ext  = path.extname(fileName);
  const stem = path.basename(fileName, ext);
  let candidate = path.join(dir, fileName);
  let n = 2;
  while (fs.existsSync(candidate)) {
    // Same name and same size: treat as the same file already copied
    try {
      if (fs.statSync(candidate).size === srcStat.size) return { target: candidate, exists: true };
    } catch (_) {}
    candidate = path.join(dir, `${stem} (${n})${ext}`);
    n++;
  }
  return { target: candidate, exists: false };
}

function writeFileAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

function settingsPath() { return path.join(app.getPath('userData'), 'mikast-settings.json'); }
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) || {}; } catch (_) { return {}; }
}
function writeSettings(obj) {
  try { writeFileAtomic(settingsPath(), JSON.stringify(obj, null, 2)); } catch (_) {}
}

// ── Remembered folders: file dialogs open where you were last ────────────
// 'productions' = the folder that holds the production folders (Open, first
// Save, Save As); 'headshots' and 'import' = the folder last picked from.
// A folder that no longer exists falls back to Documents.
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
// <Productions>/<Name>/<Name>.mikast -> <Productions> (a file not in its own folder -> its folder)
function prodsDirOf(prodPath) {
  const dir = path.dirname(prodPath);
  return path.basename(dir) === path.basename(prodPath, path.extname(prodPath)) ? path.dirname(dir) : dir;
}

// Every person's headshot reference: { path } objects inside the production
function headshotRefs(prod) {
  return (prod && Array.isArray(prod.people) ? prod.people : [])
    .map(p => p && p.headshot)
    .filter(h => h && typeof h.path === 'string' && h.path);
}

// ── IPC: production files ─────────────────────────────────────────────────
// ── Recent files, for the start screen (2026.01 step 2; the same as MiStage) ──
const RECENT_MAX = 8;
function recentKind() { return 'production'; }
function recentList() {
  const r = readSettings().recents;
  return Array.isArray(r) ? r.filter(x => x && typeof x.path === 'string' && x.path) : [];
}
function addRecent(p, data) {
  const s = readSettings();
  const key = q => path.resolve(q).toLowerCase();
  s.recents = [{ path: p, name: path.basename(p, path.extname(p)), kind: recentKind(data) }]
    .concat(recentList().filter(x => key(x.path) !== key(p)))
    .slice(0, RECENT_MAX);
  writeSettings(s);
  try { app.addRecentDocument(s.recents[0].path); } catch (_) {}   // Windows Jump List / Mac Dock menu
  installAppMenu();                                                // File > Open Recent (2026-11-20)
}
// The start screen's list: files that are still there
ipcMain.handle('prod:recents', () => recentList()
  .filter(x => { try { return fs.statSync(x.path).isFile(); } catch (_) { return false; } })
  .map(x => ({ path: x.path, name: String(x.name || path.basename(x.path, path.extname(x.path))), kind: String(x.kind || recentKind()), folder: path.dirname(x.path) })));
// Open one of them. Only paths on the recent list, so the page can't ask for any file.
ipcMain.handle('prod:openPath', (_e, p) => {
  p = String(p || '');
  if (!recentList().some(x => x.path === p) && !launchPaths.has(p)) return { error: 'That file is not on the recent list.' };
  return readProdFile(p);
});

ipcMain.handle('prod:open', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Production',
    defaultPath: rememberedDir('productions'),
    filters: [{ name: 'MiKast Production', extensions: [PROD_EXT] }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };

  return readProdFile(r.filePaths[0]);
});

// Read a production file (Open, and the start screen's Recent list)
function readProdFile(prodPath) {
  const prodDir  = path.dirname(prodPath);
  rememberDir('productions', prodsDirOf(prodPath));
  let prod;
  try {
    prod = JSON.parse(fs.readFileSync(prodPath, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return { error: `"${path.basename(prodPath)}" is no longer there. It may have been moved or deleted.` };
    return { error: 'Could not read the production file: ' + err.message };
  }
  if (!prod || prod.format !== 'mikast' || !Array.isArray(prod.people)) {
    return { error: 'Not a MiKast production file.' };
  }

  const missing = [];
  for (const h of headshotRefs(prod)) {
    const p = path.isAbsolute(h.path) ? h.path : path.join(prodDir, h.path);
    h.path = p;
    if (!fs.existsSync(p)) missing.push(p);
  }
  addRecent(prodPath);
  return { prod, prodPath, missing, mtime: fileMtime(prodPath), attendance: signin.readAttendance(prodPath), conflicts: signin.readConflicts(prodPath) };
}

// The file's modified time, so a save can tell if something else (MiKostume) wrote it since
function fileMtime(p) { try { return fs.statSync(p).mtimeMs; } catch (_) { return 0; } }

// opts.expectMtime: the time from the last open / save. If the file on disk is newer,
// nothing is written and { changedOnDisk } comes back (the page asks); opts.force writes anyway.
ipcMain.handle('prod:save', async (_e, prod, existingPath, opts) => {
  let prodPath = existingPath;
  const o = opts && typeof opts === 'object' ? opts : {};
  if (prodPath && !o.force && Number(o.expectMtime) > 0) {
    const now = fileMtime(prodPath);
    if (now && Math.abs(now - Number(o.expectMtime)) > 1) return { changedOnDisk: true };
  }

  if (!prodPath) {
    const base0 = (prod && prod.name ? String(prod.name) : 'Untitled Production').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Untitled Production';
    const r = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Production (a production folder is created for it)',
      defaultPath: path.join(rememberedDir('productions'), base0 + '.' + PROD_EXT),
      filters: [{ name: 'MiKast Production', extensions: [PROD_EXT] }]
    });
    if (r.canceled || !r.filePath) return { canceled: true };

    let chosen = r.filePath;
    if (path.extname(chosen).toLowerCase() !== '.' + PROD_EXT) chosen += '.' + PROD_EXT;
    const base = path.basename(chosen, path.extname(chosen));
    const dir  = path.dirname(chosen);

    // Each production lives in its own folder: <Name>/<Name>.mikast + headshots/ + reports/
    const prodDir = path.basename(dir) === base ? dir : path.join(dir, base);
    prodPath = path.join(prodDir, base + '.' + PROD_EXT);
    if (prodPath !== chosen && fs.existsSync(prodPath)) {
      const c = dialog.showMessageBoxSync(mainWindow, {
        type: 'warning', buttons: ['Replace', 'Cancel'], defaultId: 1, cancelId: 1,
        message: `A production named "${base}" already exists in that location.`,
        detail: 'Replace it?'
      });
      if (c !== 0) return { canceled: true };
    }
  }

  const prodDir = path.dirname(prodPath);
  const shotDir = path.join(prodDir, HEADSHOT_DIR);
  try {
    fs.mkdirSync(shotDir, { recursive: true });
    fs.mkdirSync(path.join(prodDir, REPORT_DIR), { recursive: true });
  } catch (err) {
    return { error: 'Could not create the production folder: ' + err.message };
  }

  // Copy headshots into headshots/. pathMap tells the page where each now lives.
  const out = JSON.parse(JSON.stringify(prod));
  const pathMap = {};
  const missing = [];
  const copied  = new Map();
  for (const h of headshotRefs(out)) {
    const src = h.path;
    let target;
    if (isInside(src, shotDir)) {
      target = src;
    } else if (copied.has(src)) {
      target = copied.get(src);
    } else if (!fs.existsSync(src)) {
      missing.push(src);              // keep the old absolute path in the file
      continue;
    } else {
      try {
        const st = fs.statSync(src);
        const u  = uniqueTarget(shotDir, path.basename(src), st);
        if (!u.exists) fs.copyFileSync(src, u.target);
        target = u.target;
        copied.set(src, target);
      } catch (err) {
        return { error: `Could not copy "${path.basename(src)}" into the production folder: ${err.message}` };
      }
    }
    pathMap[src] = target;
    h.path = path.relative(prodDir, target).split(path.sep).join('/');
  }

  rememberDir('productions', prodsDirOf(prodPath));
  out.format  = 'mikast';
  out.version = 1;
  out.savedAt = new Date().toISOString();

  try {
    writeFileAtomic(prodPath, JSON.stringify(out, null, 2));
  } catch (err) {
    return { error: 'Could not write the production file: ' + err.message };
  }
  addRecent(prodPath);
  return { prodPath, pathMap, missing, mtime: fileMtime(prodPath) };
});

// ── IPC: headshots ────────────────────────────────────────────────────────
// The page checks the shape (portrait or square) (it has the decoded image); size and type
// are checked here.
function checkHeadshotFile(p) {
  if (typeof p !== 'string' || !p) return { error: 'No file.' };
  const ext = path.extname(p).slice(1).toLowerCase();
  if (!IMAGE_EXTS.includes(ext)) return { error: `"${path.basename(p)}" isn't a JPG, PNG or WebP image.` };
  let st;
  try { st = fs.statSync(p); } catch (_) { return { error: `"${path.basename(p)}" can't be read.` }; }
  if (!st.isFile()) return { error: `"${path.basename(p)}" isn't a file.` };
  if (st.size > HEADSHOT_MAX) {
    return { error: `"${path.basename(p)}" is ${(st.size / 1048576).toFixed(2)} MB. Headshots can be 2 MB at most.` };
  }
  return { path: p, size: st.size };
}

ipcMain.handle('headshot:pick', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose Headshot (portrait or square, 2 MB at most)',
    defaultPath: rememberedDir('headshots'),
    filters: [{ name: 'Images', extensions: IMAGE_EXTS }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  rememberDir('headshots', path.dirname(r.filePaths[0]));
  return checkHeadshotFile(r.filePaths[0]);
});

ipcMain.handle('headshot:check', (_e, p) => checkHeadshotFile(p));

// ── IPC: roster import (CSV / tab-separated text) ─────────────────────────
ipcMain.handle('import:pick', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Import Roster (CSV)',
    defaultPath: rememberedDir('import'),
    filters: [{ name: 'CSV or text', extensions: IMPORT_EXTS }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  const p = r.filePaths[0];
  rememberDir('import', path.dirname(p));
  try {
    const st = fs.statSync(p);
    if (st.size > 5 * 1024 * 1024) return { error: `"${path.basename(p)}" is too large for a roster (over 5 MB).` };
    let text = fs.readFileSync(p, 'utf8');
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    return { name: path.basename(p), text };
  } catch (err) {
    const busy = err && (err.code === 'EBUSY' || err.code === 'EPERM');
    return { error: busy ? `"${path.basename(p)}" is open in another program (Excel?). Close it and try again.` : 'Could not read the file: ' + err.message };
  }
});

// ── IPC: app ──────────────────────────────────────────────────────────────
ipcMain.on('app:title', (_e, t) => {
  if (process.platform === 'darwin' && mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.setDocumentEdited(/\s\*$/.test(String(t || ''))); } catch (_) {}   // 2026-11-20
  }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle(t);
});

ipcMain.on('app:copy', (_e, text) => {
  try { clipboard.writeText(String(text || '')); } catch (_) {}
});

// ── IPC: reports (PDF into <Production>/reports/, or print) ───────────────
// The page sends a complete HTML document. It is loaded into a hidden
// window (scripts off) and printed from there. Headshots are file:// images.
async function loadReportWindow(html) {
  const tmp = path.join(app.getPath('temp'), `mikast-report-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(tmp, String(html || ''), 'utf8');
  const win = new BrowserWindow({
    show: false, width: 816, height: 1056,
    webPreferences: { contextIsolation: true, nodeIntegration: false, javascript: false, sandbox: true }
  });
  try {
    await win.loadFile(tmp);
  } catch (err) {
    try { win.destroy(); } catch (_) {}
    try { fs.unlinkSync(tmp); } catch (_) {}
    throw err;
  }
  return { win, tmp };
}
function closeReportWindow(r) {
  try { if (!r.win.isDestroyed()) r.win.destroy(); } catch (_) {}
  try { fs.unlinkSync(r.tmp); } catch (_) {}
}
function reportsDirOf(prodPath) {
  if (typeof prodPath !== 'string' || path.extname(prodPath).toLowerCase() !== '.' + PROD_EXT) return null;
  return path.join(path.dirname(prodPath), REPORT_DIR);
}
function cleanName(fileName, fallback) {
  return String(fileName || fallback).replace(/[\\/:*?"<>|]+/g, '-').trim() || fallback;
}

ipcMain.handle('report:pdf', async (_e, html, prodPath, fileName, opts) => {
  const dir = reportsDirOf(prodPath);
  if (!dir) return { error: 'The production has not been saved.' };
  let name = cleanName(fileName, 'Roster');
  if (path.extname(name).toLowerCase() !== '.pdf') name += '.pdf';
  const target = path.join(dir, name);
  let r;
  try {
    fs.mkdirSync(dir, { recursive: true });
    r = await loadReportWindow(html);
    const data = await r.win.webContents.printToPDF({
      pageSize: opts && opts.paper === 'Legal' ? 'Legal' : 'Letter', printBackground: true, landscape: !!(opts && opts.landscape),
      margins: { top: 0.5, bottom: 0.5, left: 0.6, right: 0.6 }
    });
    const tmp = target + '.tmp';
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, target);              // replaces the earlier PDF of the same name
    return { path: target };
  } catch (err) {
    const busy = err && (err.code === 'EBUSY' || err.code === 'EPERM');
    return { error: busy ? `${name} is open in another program. Close it and try again.` : (err && err.message) || String(err) };
  } finally {
    if (r) closeReportWindow(r);
  }
});

ipcMain.handle('report:print', async (_e, html, opts) => {
  let r;
  try { r = await loadReportWindow(html); }
  catch (err) { return { ok: false, reason: (err && err.message) || String(err) }; }
  return await new Promise(resolve => {
    r.win.webContents.print({ silent: false, printBackground: true, landscape: !!(opts && opts.landscape),
      pageSize: opts && opts.paper === 'Legal' ? 'Legal' : 'Letter' }, (ok, reason) => {
      closeReportWindow(r);
      resolve({ ok: !!ok, reason: ok ? '' : String(reason || '') });
    });
  });
});

// A CSV into <Production>/reports/. Starts with a BOM so Excel reads it as UTF-8.
ipcMain.handle('report:text', async (_e, text, prodPath, fileName) => {
  const dir = reportsDirOf(prodPath);
  if (!dir) return { error: 'The production has not been saved.' };
  const name = cleanName(fileName, 'Roster.csv');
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

// Open a saved report, or show it in Explorer (PDF / CSV in a reports folder only)
function isReportFile(p) {
  return typeof p === 'string' && /^\.(pdf|csv|txt)$/i.test(path.extname(p)) &&
         path.basename(path.dirname(p)) === REPORT_DIR && fs.existsSync(p);
}
ipcMain.handle('report:open', async (_e, p) => { if (isReportFile(p)) await shell.openPath(p); return true; });
ipcMain.handle('report:reveal', (_e, p) => { if (isReportFile(p)) shell.showItemInFolder(p); return true; });

// ── User Manual window (Utilities › User Manual / F1) ─────────────────────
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
    title: 'MiKast Manual',
    backgroundColor: '#111110',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  manualWindow.setMenuBarVisibility(false);
  manualWindow.loadFile(file);
  manualWindow.on('page-title-updated', e => e.preventDefault());   // keep "MiKast Manual"
  manualWindow.on('closed', () => { manualWindow = null; });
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

const OPEN_EXTS = ["mikast"];   // files this app opens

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
  try { signin.shutdown(); } catch (_) {}
  try { kostume.shutdown(); } catch (_) {}
  allowClose = true;
  releaseWindows();
});
app.on('window-all-closed', () => app.quit());
