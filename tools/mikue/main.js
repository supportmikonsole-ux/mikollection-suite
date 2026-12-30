'use strict';

/**
 * MiKue: Electron main process
 *
 *   - One main window (same reveal pattern as MiKonsole: born at work-area
 *     size, maximized at opacity 0, then revealed; 10 s failsafe)
 *   - Show files: open, save, and media consolidation (every audio file a
 *     show uses is copied into the show folder's media/ subfolder on save)
 *   - Audio file picker and file reads for the renderer
 *   - Close requests go to the page first so unsaved changes can be kept
 *
 * MiKue does not start a relay. Its MiKonsole cues talk to the relay that
 * MiKonsole already runs on http://localhost:8080.
 */

const { app, BrowserWindow, ipcMain, dialog, screen, session, shell, clipboard, Menu } = require('electron');
const path = require('path');
const fs   = require('fs');

// ── Settings carried over from MiCue (renamed MiKue 2026-10-19) ──────────
// The app's data folder follows package.json "name" (micue → mikue). The
// first time MiKue starts with no data folder of its own, MiCue's is copied
// in (settings, saved preferences, unsaved-session recovery). The old folder
// is left as it was. Must run before anything uses userData (single-instance
// lock, sessions, localStorage).
(function carryOverOldSettings() {
  try {
    const oldDir = path.join(app.getPath('appData'), 'micue');
    const newDir = app.getPath('userData');
    if (path.resolve(oldDir).toLowerCase() === path.resolve(newDir).toLowerCase()) return;
    if (!fs.existsSync(oldDir)) return;
    if (fs.existsSync(path.join(newDir, 'Local Storage')) || fs.existsSync(path.join(newDir, 'micue-settings.json'))) return;
    const skip = new Set(['lockfile', 'SingletonLock', 'SingletonCookie', 'SingletonSocket',
                          'Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Crashpad']);
    fs.cpSync(oldDir, newDir, { recursive: true, force: false, errorOnExist: false,
                                 filter: src => !skip.has(path.basename(src)) });
  } catch (err) {
    console.error('Could not carry over MiCue settings:', err && err.message);
  }
})();

// Same Windows DPI handling as MiKonsole (see its main.js for the history)
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('high-dpi-support', 'true');
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
}

const SHOW_EXT   = 'mikue';
const OLD_EXT    = 'micue';   // MiCue show files (before 2026-10-19): opened, then saved as .mikue beside them
const AUDIO_EXTS = ['wav', 'mp3', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'webm'];

let mainWindow = null;
let allowClose = false;

// ── Window ────────────────────────────────────────────────────────────────
function createMainWindow() {
  // Window/taskbar icon at runtime; the installer icons live in build/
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
    title: 'MiKue',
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
      nodeIntegration: false,
      // Pre-waits, auto-follows and fades run on timers; keep them at full
      // rate when the window is minimised or covered.
      backgroundThrottling: false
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


// ── Remembered folders: file dialogs open where you were last ────────────
// 'shows' = the folder that holds the show folders (Open, first Save,
// Save As); the import kinds = the folder last picked from. Kept in this
// computer's settings; a folder that no longer exists falls back to Documents.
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
// <Shows>/<Name>/<Name>.ext -> <Shows> (a show file not in its own folder -> its folder)
function showsDirOf(showPath) {
  const dir = path.dirname(showPath);
  return path.basename(dir) === path.basename(showPath, path.extname(showPath)) ? path.dirname(dir) : dir;
}

// ── IPC: show files ───────────────────────────────────────────────────────
// ── Recent files, for the start screen (2026.01 step 2; the same as MiStage) ──
const RECENT_MAX = 8;
function recentKind() { return 'show'; }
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
ipcMain.handle('show:recents', () => recentList()
  .filter(x => { try { return fs.statSync(x.path).isFile(); } catch (_) { return false; } })
  .map(x => ({ path: x.path, name: String(x.name || path.basename(x.path, path.extname(x.path))), kind: String(x.kind || recentKind()), folder: path.dirname(x.path) })));
// Open one of them. Only paths on the recent list, so the page can't ask for any file.
ipcMain.handle('show:openPath', (_e, p) => {
  p = String(p || '');
  if (!recentList().some(x => x.path === p) && !launchPaths.has(p)) return { error: 'That file is not on the recent list.' };
  return readShowFile(p);
});

ipcMain.handle('show:open', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Show',
    defaultPath: rememberedDir('shows'),
    filters: [{ name: 'MiKue Show', extensions: [SHOW_EXT, OLD_EXT] }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };

  return readShowFile(r.filePaths[0]);
});

// Read a show file (Open, and the start screen's Recent list)
function readShowFile(filePath) {
  let showPath = filePath;
  const showDir  = path.dirname(showPath);
  // An old .micue show is read as it is; showPath becomes <Name>.mikue beside it,
  // so the first save writes the new file and the old one is never touched.
  let convertedPath = null;
  if (path.extname(showPath).toLowerCase() === '.' + OLD_EXT) {
    const newPath = path.join(showDir, path.basename(showPath, path.extname(showPath)) + '.' + SHOW_EXT);
    if (fs.existsSync(newPath)) {
      const c = dialog.showMessageBoxSync(mainWindow, {
        type: 'question', buttons: ['Open the MiKue copy', 'Cancel'], defaultId: 0, cancelId: 1,
        message: `This show has already been saved as "${path.basename(newPath)}".`,
        detail: 'Open that copy instead? (The old .micue file is kept as it was.)'
      });
      if (c !== 0) return { canceled: true };
      showPath = newPath;
    } else {
      convertedPath = newPath;
    }
  }
  rememberDir('shows', showsDirOf(showPath));
  let show;
  try {
    show = JSON.parse(fs.readFileSync(showPath, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return { error: `"${path.basename(showPath)}" is no longer there. It may have been moved or deleted.` };
    return { error: 'Could not read show file: ' + err.message };
  }
  if (!show || show.format !== 'micue' || !Array.isArray(show.cues)) {
    return { error: 'Not a MiKue show file.' };
  }

  const missing = [];
  // Audio cues and sound pads both carry { audio: { path } }
  for (const cue of [...show.cues, ...(Array.isArray(show.pads) ? show.pads : [])]) {
    if (cue && cue.audio && cue.audio.path) {
      const p = path.isAbsolute(cue.audio.path) ? cue.audio.path : path.join(showDir, cue.audio.path);
      cue.audio.path = p;
      if (!fs.existsSync(p)) missing.push(p);
    }
  }
  if (!convertedPath) addRecent(showPath, show);
  if (convertedPath) return { show, showPath: convertedPath, missing, converted: true };
  return { show, showPath, missing };
}

ipcMain.handle('show:save', async (_e, show, existingPath) => {
  let showPath = existingPath;

  if (!showPath) {
    const base0 = (show && show.name ? String(show.name) : 'Untitled Show').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Untitled Show';
    const r = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Show (a show folder is created for it)',
      defaultPath: path.join(rememberedDir('shows'), base0 + '.' + SHOW_EXT),
      filters: [{ name: 'MiKue Show', extensions: [SHOW_EXT] }]
    });
    if (r.canceled || !r.filePath) return { canceled: true };

    let chosen = r.filePath;
    if (path.extname(chosen).toLowerCase() !== '.' + SHOW_EXT) chosen += '.' + SHOW_EXT;
    const base = path.basename(chosen, path.extname(chosen));
    const dir  = path.dirname(chosen);

    // Each show lives in its own folder: <Name>/<Name>.mikue + <Name>/media/
    const showDir = path.basename(dir) === base ? dir : path.join(dir, base);
    showPath = path.join(showDir, base + '.' + SHOW_EXT);
    if (showPath !== chosen && fs.existsSync(showPath)) {
      const c = dialog.showMessageBoxSync(mainWindow, {
        type: 'warning', buttons: ['Replace', 'Cancel'], defaultId: 1, cancelId: 1,
        message: `A show named "${base}" already exists in that location.`,
        detail: 'Replace it?'
      });
      if (c !== 0) return { canceled: true };
    }
  }

  const showDir  = path.dirname(showPath);
  const mediaDir = path.join(showDir, 'media');
  rememberDir('shows', showsDirOf(showPath));
  try {
    fs.mkdirSync(mediaDir, { recursive: true });
  } catch (err) {
    return { error: 'Could not create the show folder: ' + err.message };
  }

  // Consolidate media. pathMap tells the page where each file now lives.
  const out = JSON.parse(JSON.stringify(show));
  const pathMap = {};
  const missing = [];
  const copied  = new Map();   // source -> target, so a file used twice is copied once

  for (const cue of [...(out.cues || []), ...(Array.isArray(out.pads) ? out.pads : [])]) {
    const a = cue && cue.audio;
    if (!a || !a.path) continue;
    const src = a.path;
    let target;

    if (isInside(src, mediaDir)) {
      target = src;
    } else if (copied.has(src)) {
      target = copied.get(src);
    } else if (!fs.existsSync(src)) {
      missing.push(src);
      continue;                       // keep the old absolute path in the file
    } else {
      try {
        const st = fs.statSync(src);
        const u  = uniqueTarget(mediaDir, path.basename(src), st);
        if (!u.exists) fs.copyFileSync(src, u.target);
        target = u.target;
        copied.set(src, target);
      } catch (err) {
        return { error: `Could not copy "${path.basename(src)}" into the show folder: ${err.message}` };
      }
    }
    pathMap[src] = target;
    a.path = path.relative(showDir, target).split(path.sep).join('/');
  }

  out.format  = 'micue';
  out.version = 1;
  out.savedAt = new Date().toISOString();

  try {
    writeFileAtomic(showPath, JSON.stringify(out, null, 2));
  } catch (err) {
    return { error: 'Could not write the show file: ' + err.message };
  }
  addRecent(showPath, out);
  return { showPath, pathMap, missing };
});

// ── IPC: media ────────────────────────────────────────────────────────────
ipcMain.handle('media:pick', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Add Audio',
    defaultPath: rememberedDir('audio'),
    filters: [{ name: 'Audio', extensions: AUDIO_EXTS }],
    properties: ['openFile', 'multiSelections']
  });
  if (!r.canceled && r.filePaths.length) rememberDir('audio', path.dirname(r.filePaths[0]));
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('media:read', async (_e, p) => {
  if (typeof p !== 'string' || !p) throw new Error('No file path');
  const ext = path.extname(p).slice(1).toLowerCase();
  if (!AUDIO_EXTS.includes(ext)) throw new Error('Not a supported audio file: ' + path.basename(p));
  const data = await fs.promises.readFile(p);
  return data;   // arrives in the page as a Uint8Array
});

// ── Freesound ─────────────────────────────────────────────────────────────
// Search and preview downloads go through here (not the page), so the
// page stays limited to local files and the API key never sits in it.
// Key: the user's own (saved in userData) wins over the built-in one
// (freesound-key.json next to this file).
const FREESOUND_API = process.env.MICUE_FREESOUND_API || 'https://freesound.org/apiv2';
const FS_PAGE_SIZE  = 20;

function settingsPath() { return path.join(app.getPath('userData'), 'micue-settings.json'); }
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) || {}; } catch (_) { return {}; }
}
function writeSettings(obj) {
  try { writeFileAtomic(settingsPath(), JSON.stringify(obj, null, 2)); return true; } catch (_) { return false; }
}
function builtInFreesoundKey() {
  try {
    const k = JSON.parse(fs.readFileSync(path.join(__dirname, 'freesound-key.json'), 'utf8')).key;
    return typeof k === 'string' ? k.trim() : '';
  } catch (_) { return ''; }
}
function freesoundKey() {
  const own = (readSettings().freesoundKey || '').trim();
  return own ? { key: own, own: true } : { key: builtInFreesoundKey(), own: false };
}
function freesoundStatus() {
  const k = freesoundKey();
  return { hasKey: !!k.key, ownKey: k.own, builtIn: !!builtInFreesoundKey() };
}

function licenseShort(url) {
  const u = String(url || '').toLowerCase();
  if (u.includes('publicdomain/zero')) return 'CC0';
  if (u.includes('/by-nc')) return 'BY-NC';
  if (u.includes('sampling+')) return 'Sampling+';
  if (u.includes('/by/') || u.includes('attribution')) return 'BY';
  return 'Other';
}

const LICENSE_FILTERS = {
  safe: 'license:("Creative Commons 0" OR "Attribution")',
  cc0:  'license:"Creative Commons 0"',
  all:  ''
};
const SORTS = { score: 'score', rating: 'rating_desc', downloads: 'downloads_desc', shortest: 'duration_asc' };

async function freesoundGet(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    return await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'MiKue' } });
  } finally {
    clearTimeout(timer);
  }
}

ipcMain.handle('fs:status', () => freesoundStatus());

ipcMain.handle('fs:setKey', (_e, key) => {
  const s = readSettings();
  const k = typeof key === 'string' ? key.trim() : '';
  if (k) s.freesoundKey = k; else delete s.freesoundKey;
  writeSettings(s);
  return freesoundStatus();
});

ipcMain.handle('fs:search', async (_e, q) => {
  const { key } = freesoundKey();
  if (!key) return { error: 'No Freesound API key yet.', noKey: true };
  const query = String((q && q.query) || '').trim();
  if (!query) return { count: 0, results: [], next: false };

  const filters = [];
  const lic = LICENSE_FILTERS[q.license] ?? LICENSE_FILTERS.safe;
  if (lic) filters.push(lic);
  const maxDur = Number(q.maxDuration);
  if (Number.isFinite(maxDur) && maxDur > 0) filters.push(`duration:[0 TO ${maxDur}]`);

  const params = new URLSearchParams({
    query,
    page: String(Math.max(1, Math.floor(q.page || 1))),
    page_size: String(FS_PAGE_SIZE),
    fields: 'id,name,username,license,duration,previews,images,url',
    sort: SORTS[q.sort] || 'score',
    token: key
  });
  if (filters.length) params.set('filter', filters.join(' '));

  let r;
  try {
    r = await freesoundGet(`${FREESOUND_API}/search/text/?${params}`);
  } catch (err) {
    return { error: 'Can’t reach Freesound. Check the internet connection.' };
  }
  if (r.status === 401 || r.status === 403) return { error: 'Freesound didn’t accept the API key.', badKey: true };
  if (r.status === 429) return { error: 'Freesound’s request limit was reached. Try again in a minute.' };
  if (!r.ok) return { error: `Freesound answered ${r.status}.` };
  let data;
  try { data = await r.json(); } catch (_) { return { error: 'Freesound sent an unreadable answer.' }; }

  const results = (data.results || []).map(x => ({
    id: x.id,
    name: String(x.name || `Sound ${x.id}`),
    username: String(x.username || ''),
    license: String(x.license || ''),
    licenseShort: licenseShort(x.license),
    duration: Number(x.duration) || 0,
    previewUrl: (x.previews && (x.previews['preview-hq-mp3'] || x.previews['preview-lq-mp3'])) || '',
    waveformUrl: (x.images && (x.images.waveform_m || x.images.waveform_l)) || '',
    url: String(x.url || `https://freesound.org/s/${x.id}/`)
  }));
  return { count: data.count || 0, results, next: !!data.next };
});

// Download a preview into MiKue's cache and return the local path.
// Saving a show copies it into the show's media folder like any file.
ipcMain.handle('fs:fetch', async (_e, item) => {
  const id = Number(item && item.id);
  const src = String((item && item.previewUrl) || '');
  if (!Number.isInteger(id) || id <= 0 || !src) throw new Error('Nothing to download.');
  let host;
  try { host = new URL(src).hostname; } catch (_) { throw new Error('Bad preview address.'); }
  const testHost = process.env.MICUE_FREESOUND_API ? new URL(FREESOUND_API).hostname : null;
  if (!(host === 'freesound.org' || host.endsWith('.freesound.org') || host === testHost)) {
    throw new Error('Preview isn’t from Freesound.');
  }

  const dir = path.join(app.getPath('userData'), 'freesound-cache');
  fs.mkdirSync(dir, { recursive: true });
  const safe = String(item.name || 'sound').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 80) || 'sound';
  const file = path.join(dir, `${safe} (freesound ${id}).mp3`);
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return file;

  let r;
  try { r = await freesoundGet(src); } catch (_) { throw new Error('Can’t reach Freesound to download it.'); }
  if (!r.ok) throw new Error(`Download failed (${r.status}).`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length) throw new Error('Download was empty.');
  fs.writeFileSync(file + '.part', buf);
  fs.renameSync(file + '.part', file);
  return file;
});

// ── Remote control listener ──────────────────────────────────────────────
// Lets another app (MiKallbook) drive MiKue: GO, go to a cue by number,
// set standby, stop all, and read status. This computer only (127.0.0.1).
//   GET  /status                      -> show, standby, cues (with then, and mk for
//                                        MiKonsole GO cues), running
//   POST /command  { cmd: 'go' }
//                  { cmd: 'goto',    number: '12' }   fire cue 12, standby moves past it
//                  { cmd: 'standby', number: '12' }   just move standby
//                  { cmd: 'stopAll' }
//                  { cmd: 'stop',    number: '12' }   stop cue 12 and its Continue/Follow chain (1 s fade)
// Commands run immediately or fail; nothing is queued, so nothing fires late.
const http = require('http');
const REMOTE_PORT = Number(process.env.MICUE_PORT) || 8090;
let remoteServer = null;
let remoteError = null;
let remoteSeq = 1;
const remotePending = new Map();   // request id -> { resolve, timer }

// Ask the page to carry out a remote request; it answers on 'remote:result'
function askPage(payload) {
  return new Promise(resolve => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) {
      resolve({ ok: false, error: 'MiKue is not ready.' });
      return;
    }
    const id = remoteSeq++;
    const timer = setTimeout(() => {
      remotePending.delete(id);
      resolve({ ok: false, error: 'MiKue did not answer.' });
    }, 2000);
    remotePending.set(id, { resolve, timer });
    mainWindow.webContents.send('remote:request', { id, ...payload });
  });
}

ipcMain.on('remote:result', (_e, msg) => {
  const p = msg && remotePending.get(msg.id);
  if (!p) return;
  clearTimeout(p.timer);
  remotePending.delete(msg.id);
  p.resolve(msg.result || { ok: false, error: 'No result.' });
});

function remoteSend(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}

function startRemoteServer() {
  remoteServer = http.createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    if (req.method === 'OPTIONS') return remoteSend(res, 204, {});
    if (req.method === 'GET' && p === '/status') {
      return remoteSend(res, 200, await askPage({ kind: 'status' }));
    }
    if (req.method === 'POST' && p === '/command') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 10000) req.destroy(); });
      req.on('end', async () => {
        let cmd;
        try { cmd = JSON.parse(body || '{}'); } catch (_) { return remoteSend(res, 400, { ok: false, error: 'Bad JSON.' }); }
        if (!cmd || typeof cmd.cmd !== 'string') return remoteSend(res, 400, { ok: false, error: 'Missing cmd.' });
        const r = await askPage({ kind: 'command', cmd: cmd.cmd, number: cmd.number != null ? String(cmd.number) : null });
        remoteSend(res, r.ok ? 200 : 409, r);
      });
      return;
    }
    remoteSend(res, 404, { ok: false, error: 'Not found.' });
  });
  remoteServer.on('error', err => {
    console.error('[remote] listener failed:', err.message);
    remoteServer = null;
    remoteError = err.code === 'EADDRINUSE' ? `port ${REMOTE_PORT} is in use` : err.message;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('remote:state', { on: false, port: REMOTE_PORT, error: remoteError });
    }
  });
  remoteServer.listen(REMOTE_PORT, '127.0.0.1', () => console.log(`[remote] listening on 127.0.0.1:${REMOTE_PORT}`));
}

ipcMain.handle('remote:info', () => ({ on: !!(remoteServer && remoteServer.listening), port: REMOTE_PORT, error: remoteError }));

// Recent permission checks, for the MIDI window's troubleshooting line
const permEvents = [];
function permLog(kind, permission, ok) {
  const line = `${kind} ${permission} ${ok ? 'allowed' : 'refused'}`;
  if (permEvents[permEvents.length - 1] !== line) { permEvents.push(line); if (permEvents.length > 20) permEvents.shift(); }
  if (!ok) console.log('[permission]', line);     // only refusals reach the terminal
}
ipcMain.handle('app:permLog', () => permEvents.slice());

ipcMain.on('app:copy', (_e, text) => {
  try { clipboard.writeText(String(text || '')); } catch (_) {}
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

// ── User Manual window (? button / F1) ─────────────────────────────────────
// One window, reused if already open. Exit closes it with everything else.
const MANUAL_FILE = 'MiKue_Manual_v2.html';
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
    title: 'MiKue Manual',
    backgroundColor: '#111110',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  manualWindow.setMenuBarVisibility(false);
  manualWindow.loadFile(file);
  manualWindow.on('page-title-updated', e => e.preventDefault());   // keep "MiKue Manual"
  manualWindow.on('closed', () => { manualWindow = null; });
});

// ── Klick View window (MiKlick) ────────────────────────────────────────────
// The conductor's view of a running Klick cue: measure number, beats and a
// scrolling strip. One window, reused. Opens maximized: on a second monitor
// when there is one (like MiKonsole's pop-out), otherwise over MiKue on the
// same screen; closing it with its X just
// closes it. The page in the main window owns all state: it sends what to
// show ('klick:state') and gets the view's buttons and keys back
// ('klick:command').
let klickWindow = null;

function otherDisplay() {
  try {
    const all = screen.getAllDisplays();
    if (all.length < 2 || !mainWindow || mainWindow.isDestroyed()) return null;
    const mainDisp = screen.getDisplayMatching(mainWindow.getBounds());
    return all.find(d => d.id !== mainDisp.id) || null;
  } catch (_) { return null; }
}

function openKlickWindow(background) {
  if (klickWindow && !klickWindow.isDestroyed()) {
    if (!background) {
      if (klickWindow.isMinimized()) klickWindow.restore();
      klickWindow.show();
      klickWindow.focus();
    }
    return;
  }
  const file = path.join(__dirname, 'klick-view.html');
  if (!fs.existsSync(file)) { console.error('[main] klick view not found:', file); return; }
  const iconPath = path.join(__dirname, 'icon.png');
  let disp = otherDisplay();
  if (!disp) {
    try { disp = screen.getDisplayMatching(mainWindow.getBounds()); } catch (_) { disp = null; }
  }
  const wa = disp ? disp.workArea : null;
  klickWindow = new BrowserWindow({
    ...(wa ? { x: wa.x, y: wa.y, width: wa.width, height: wa.height } : { width: 1100, height: 720 }),
    minWidth: 480, minHeight: 360,
    title: 'MiKue · Klick View',
    backgroundColor: '#111111',
    show: false,
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload-klick.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false     // keeps the beat moving when it isn't the focused window
    }
  });
  klickWindow.setMenuBarVisibility(false);
  klickWindow.loadFile(file);
  klickWindow.on('page-title-updated', e => e.preventDefault());
  klickWindow.once('ready-to-show', () => {
    if (!klickWindow || klickWindow.isDestroyed()) return;
    klickWindow.maximize();
    // Opened by a GO: don't take focus from the main window (Space = GO there)
    if (background) klickWindow.showInactive(); else klickWindow.show();
  });
  klickWindow.on('closed', () => { klickWindow = null; });
}

ipcMain.on('klick:open', (_e, o) => openKlickWindow(!!(o && o.background)));
ipcMain.on('klick:state', (_e, st) => {
  if (klickWindow && !klickWindow.isDestroyed()) klickWindow.webContents.send('klick:state', st);
});
ipcMain.on('klick:command', (_e, m) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('klick:command', m);
});

ipcMain.on('app:quit', () => {
  allowClose = true;
  releaseWindows();
  app.quit();
});

// ── Outside links open in the browser ─────────────────────────────────────
app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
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
function utilityMenuItems(isMac) {
  const out = [];
  for (const it of utilMenuItems) {
    if (it.hidden) continue;
    if (it.sep) { if (out.length && out[out.length - 1].type !== 'separator') out.push({ type: 'separator' }); continue; }
    if (it.note) { out.push({ label: menuEsc(it.label), enabled: false }); continue; }
    if (isMac && it.id === 'miAbout') continue;                  // Mac: About is in the app menu
    const item = { label: menuEsc(it.label), enabled: !it.disabled, click: () => runPageCmd('util', it.id) };
    const key = /^(F\d{1,2}|Ctrl\+[A-Z0-9])$/i.test(it.key || '') ? it.key.replace(/^Ctrl\+/i, 'CmdOrCtrl+') : '';
    if (key && !isMac) { item.accelerator = key; item.registerAccelerator = false; }
    out.push(item);
  }
  while (out.length && out[out.length - 1].type === 'separator') out.pop();
  return out.length ? out : [{ label: 'Nothing here yet', enabled: false }];
}

function installAppMenu() {
  const isMac = process.platform === 'darwin';
  const acc = a => isMac ? { accelerator: a } : { accelerator: a, registerAccelerator: false };
  const sep = { type: 'separator' };
  const fileMenu = { label: isMac ? 'File' : '&File', submenu: [
    { label: 'New',           ...acc('CmdOrCtrl+N'),       click: () => runPageCmd('new') },
    { label: 'Open…',    ...acc('CmdOrCtrl+O'),       click: () => runPageCmd('open') },
    { label: 'Open Recent', submenu: recentMenuItems() },
    sep,
    { label: 'Save',          ...acc('CmdOrCtrl+S'),       click: () => runPageCmd('save') },
    { label: 'Save As…', ...acc('CmdOrCtrl+Shift+S'), click: () => runPageCmd('saveas') },
    sep,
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

const OPEN_EXTS = ["mikue", "micue"];   // files this app opens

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

  // Output-device names: the page lists audio outputs by name, which
  // Chromium only reveals when the 'media' permission check passes.
  // MIDI (MiKlick's MIDI triggers) also needs a permission, and Electron
  // doesn't always name it 'midi'. MiKonsole sets no handler at all, so
  // Electron allows everything there, and its MIDI works. MiKue only ever
  // loads its own local pages, so it now does the same, refusing just the
  // few permissions it has no use for.
  const REFUSED = new Set(['geolocation', 'notifications', 'idle-detection', 'display-capture', 'window-management']);
  const allowed = (p) => !REFUSED.has(String(p));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
    const ok = allowed(permission); permLog('check', permission, ok); return ok;
  });
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    const ok = allowed(permission); permLog('request', permission, ok); cb(ok);
  });

  mainWindow = createMainWindow();
  installAppMenu();                                   // menu bar (2026-11-20)
  mainWindow.webContents.on('did-start-loading', () => { openReady = false; });
  startRemoteServer();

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
  if (remoteServer) { try { remoteServer.close(); } catch (_) {} }
});
app.on('window-all-closed', () => app.quit());
