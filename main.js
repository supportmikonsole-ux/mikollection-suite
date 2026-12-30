'use strict';
/**
 * MiKollection packages: Electron main process
 *
 *   MiKollection for Choirs   npm start
 *   MiKollection for Theatre  npm run theatre
 *
 * One program holding several of the apps. packages/<package>.json says which;
 * packages/apps.json describes each app; tools/<app>/ is a copy of the app
 * made by sync-apps.js. tool-host.js runs the apps. This file has what sits
 * around them: Home, the tabs' answers, the Go To menu, double-clicked files,
 * and Exit. production.js knows a production's folder. carry-over.js brings settings from the separate apps, and
 * other-copies.js finds an app that is also open somewhere else.
 */
const { app, BrowserWindow, Menu, dialog, ipcMain, screen, session, shell } = require('electron');
const os = require('os');
const path = require('path');
const fs = require('fs');
const createHost = require('./tool-host');
const carryOver = require('./carry-over');
const otherCopies = require('./other-copies');
const createProductions = require('./production');
const createGather = require('./gather');
const createCopies = require('./copies');
const openNotes = require('./open-notes');
const createSample = require('./sample');

const isMac = process.platform === 'darwin';

// The same Windows DPI handling as the apps. It must be set before the program is ready.
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('high-dpi-support', 'true');
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
}

const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));
// Which package: an installed one says so in its package.json (builder.config.js); npm start gives --package
const which = readJson(path.join(__dirname, 'package.json')).miPackage ||
  (process.argv.find(a => /^--package=(choirs|theatre)$/.test(a)) || '--package=choirs').split('=')[1];
// samples/ and guides/ sit beside an installed program's archive, not in it
const BESIDE = app.isPackaged ? process.resourcesPath : __dirname;
const PKG = readJson(path.join(__dirname, 'packages', which + '.json'));
const REG = readJson(path.join(__dirname, 'packages', 'apps.json'));
const TOOLS = path.join(__dirname, 'tools');
const APPS = {};
PKG.apps.forEach(id => { APPS[id] = Object.assign({}, REG[id], (PKG.about || {})[id] ? { about: PKG.about[id] } : {}); });

app.setName(PKG.name);
app.setPath('userData', path.join(app.getPath('appData'), PKG.id));
if (process.platform === 'win32') app.setAppUserModelId(PKG.appId);

const others = otherCopies({ appData: app.getPath('appData'), userData: app.getPath('userData'),
  packages: ['choirs', 'theatre'].map(p => readJson(path.join(__dirname, 'packages', p + '.json'))) });
const carry = carryOver({ appData: app.getPath('appData'), userData: app.getPath('userData'), apps: APPS });
let homeNotice = '';              // said once on Home
let homeBad = false;              // it says something went wrong
let gBusy = false;                // files are being gathered: nothing opens or closes meanwhile
const NOUN = PKG.production.noun;  // "Production", or "School Year" in Choirs
const productions = createProductions({ apps: REG, settingsFile: path.join(app.getPath('userData'), 'production-settings.json'),
  askName: PKG.production.askName, outside: PKG.production.outside });

// A file given on the command line (double-clicked). The apps look there too,
// each time one starts, so it is taken off once read.
function fileArg(argv) {
  const exts = new Set([productions.EXT, ...Object.values(APPS).flatMap(a => a.exts)]);
  for (const a of (argv || []).slice(1)) {
    if (typeof a !== 'string' || a.startsWith('-') || !exts.has(path.extname(a).slice(1).toLowerCase())) continue;
    try { if (fs.statSync(a).isFile()) return path.resolve(a); } catch (_) {}
  }
  return null;
}
let pendingFile = fileArg(process.argv);
process.argv.splice(1);

let homeWin = null;
let exiting = false;              // Exit is under way
let exitOk = false;               // everything has closed: let the program end

const icons = {};
function iconOf(id) {
  if (!icons[id]) {
    try { icons[id] = 'data:image/png;base64,' + fs.readFileSync(path.join(TOOLS, id, 'icon.png')).toString('base64'); }
    catch (_) { icons[id] = ''; }
  }
  return icons[id];
}

// ── Going places ──────────────────────────────────────────────────────────
async function go(id) {
  if (gBusy) return;
  if (id === 'home') showHome();
  else if (host.isOpen(id)) host.open(id);
  else if (isLibraryApp(id)) await openLibrary(id);
  else {
    // With a production open, an app opens on its file there
    const f = productions.there() ? productions.fileFor(id) : null;
    if (!(await readyToOpen(id))) return;
    if (f && !host.isOpen(id)) { if (await notElsewhere(id, f.path)) host.openFile(f.path); } else host.open(id);
  }
}
// False if it stayed closed: not one of this package's files, or Cancel
async function openFile(p) {
  if (gBusy) return false;
  if (path.extname(p).toLowerCase() === '.' + productions.EXT) return openProduction(p);
  const id = host.appFor(p);
  // A file from a production's folder, with nothing else going on: that production is open too
  if (id && !productions.current && !host.running.size) {
    const dir = productions.rootOf(path.dirname(path.resolve(p)));
    const pr = dir ? productions.read(productions.markerOf(dir)) : null;
    if (pr && !pr.error) { productions.set(pr); onChange(); }
  }
  return !!id && await readyToOpen(id) && await notElsewhere(id, p) && host.openFile(p);
}

// ── Shared folders: who has a file open (open-notes.js) ──────────────────
const notes = openNotes({ id: productions.computer(), name: os.hostname().replace(/\.local$/i, '') });
const inProduction = p => { const dir = p && productions.rootOf(path.dirname(p)); return dir ? { dir, rel: path.relative(dir, p) } : null; };
// Another computer has it open? True = go on.
async function notElsewhere(id, p) {
  for (;;) {
    const at = inProduction(path.resolve(p));
    const who = at && notes.elsewhere(id, at.dir, at.rel);
    if (!who) return true;
    const r = await askBox({ type: 'warning', title: PKG.name, buttons: ['Check Again', 'Open Anyway', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
      message: `“${path.basename(p, path.extname(p))}” is open in ${APPS[id].name} on ${who}.`,
      detail: 'If both computers change it, one can save over the other’s work. Close it there first. Other apps’ files in this folder can be used here meanwhile.' });
    if (r.response === 1) return true;
    if (r.response !== 0) return false;
  }
}
function noteOpen(t, file) {
  const at = inProduction(file);
  if (!at) { notes.clear(t.id); return; }
  notes.set(t.id, at.dir, at.rel);
  const who = notes.elsewhere(t.id, at.dir, at.rel), key = file + '|' + who;
  if (who && t.toldWho !== key) setTimeout(() => host.say(t, `This file is also open on ${who}. Don’t change it on both.`), 1200);
  t.toldWho = who ? key : '';
}
// Every two minutes: still open, and still the same file?
setInterval(async () => {
  for (const id of notes.apps()) {
    const t = host.running.get(id);
    if (!t) { notes.clear(id); continue; }
    const r = await host.ask(t, `({ at: ${APPS[id].fileVar} || null })`);
    if (r && !r.at) notes.clear(id); else if (r) noteOpen(t, r.at);
  }
  notes.renew();
}, 120000).unref();
app.on('will-quit', () => notes.clearAll());

// ── Productions (production.js) ───────────────────────────────────────────
let changing = '';                // what the apps' questions say while another production is being opened
// The open apps close first, each asking about its unsaved changes. False if any said Cancel: everything stays open.
async function closeApps(why) {
  if (!host.running.size) return true;
  if (exiting) return false;
  exiting = true;
  changing = why;
  showHome();                     // the program goes on with Home
  try { return await host.exitAll(null, homeWin); }
  catch (err) { console.error('[main] closing the apps:', err); return false; }
  finally { exiting = false; changing = ''; onChange(); }
}
function tellHome(msg) {              // something that couldn't be done
  homeNotice = msg;
  homeBad = true;
  showHome();
  onChange();
}
async function openProduction(file) {
  const p = productions.read(file);
  if (p.error) { tellHome(p.error); return true; }
  const cur = productions.current;
  if (!cur || cur.file !== p.file) {
    // Made in the other package, and not opened here before: Windows may have sent it to this one
    if (p.kind !== which && !productions.recents().some(r => r.path === p.file)) {
      const made = readJson(path.join(__dirname, 'packages', p.kind + '.json')).name;
      const r = await askBox({ type: 'question', title: PKG.name, buttons: ['Open It Here', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
        message: `“${p.name}” was made in ${made}.`,
        detail: `${PKG.name} doesn’t have all the same apps. To open it in the other one, choose Open… on its Home${process.platform === 'win32' ? ', or right-click the file and choose Open with' : ''}.` });
      if (r.response !== 0) { if (!host.running.size) showHome(); return true; }
    }
    if (!(await closeApps(`The apps close before “${p.name}” opens.`))) return true;
    productions.set(p);
  }
  showHome();
  onChange();
  return true;
}
async function newProduction() {
  if (gBusy || !homeWin || homeWin.isDestroyed()) return;
  let at = productions.lastPlace();
  if (!at) try { at = app.getPath('documents'); } catch (_) { at = app.getPath('home'); }
  const r = await dialog.showSaveDialog(homeWin, { title: `New ${NOUN} (a folder is made for it)`, buttonLabel: 'Create',
    defaultPath: path.join(at, `New ${NOUN}.${productions.EXT}`), filters: [{ name: `MiKollection ${NOUN}`, extensions: [productions.EXT] }] });
  if (r.canceled || !r.filePath) return;
  const p = productions.create(r.filePath, which);
  if (p.error) { tellHome(p.error); return; }
  await openProduction(p.file);
}
async function closeProduction() {
  const p = productions.current;
  if (p && !gBusy && await closeApps(`The apps close with “${p.name}”.`)) productions.set(null);
  onChange();
}
// Gather Existing Files (gather.js; its window is home-gather.js)
const gather = createGather({ apps: REG, productions, use: PKG.apps });
let gFolders = [], gItems = [];
function gatherLook() {
  const cur = productions.current;
  gItems = gather.find(recentFiles().map(r => r.path), gFolders).filter(it => !cur || !productions.owns(it.path));
  return { items: gItems, folders: gFolders };
}
const gatherOk = paths => (Array.isArray(paths) ? paths : []).filter(p => gItems.some(it => it.path === p));
const GATHER = {
  start() {
    gFolders = [];
    const cur = productions.there() ? productions.current : null;
    let place = productions.lastPlace();
    if (!place) try { place = app.getPath('documents'); } catch (_) { place = app.getPath('home'); }
    return { ...gatherLook(), noun: NOUN, current: cur ? cur.name : '', place, library: PKG.apps.includes('mikhoral') };
  },
  async addFolder() {
    const r = await dialog.showOpenDialog(homeWin, { title: 'Look in a Folder', buttonLabel: 'Look Here', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths.length) return null;
    const had = gItems.length;
    if (!gFolders.includes(r.filePaths[0])) gFolders.push(r.filePaths[0]);
    return { ...gatherLook(), added: gItems.length - had };
  },
  async place() {
    const r = await dialog.showOpenDialog(homeWin, { title: `Where the ${NOUN.toLowerCase()}’s folder goes`, buttonLabel: 'Use This Place', properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0] || null;
  },
  plan: (paths, into) => gather.plan(gatherOk(paths), into === 'current' && productions.there() ? productions.current.dir : null),
  async run(o) {
    if (gBusy || !o || typeof o !== 'object') return { canceled: true };
    const paths = gatherOk(o.paths);
    if (!paths.length) return { error: 'Nothing is chosen.' };
    gBusy = true;
    try {
      const cur = o.into === 'current' && productions.there() ? productions.current : null;
      if (o.into === 'current' && (!cur || cur.name !== o.current)) return { error: 'Another production has been opened, or the folder can’t be reached. Cancel and start again.' };
      // Everything saved first: the files on the disk are what is copied
      if (!(await closeApps('The apps close while the files are copied.'))) return { canceled: true };
      const name = productions.cleanName(o.name);
      if (!cur && !name) return { error: 'Type a name for it.' };
      const p = cur || productions.create(path.join(String(o.place || ''), name), which);
      if (p.error) return p;
      const r = await gather.run({ paths, scenes: o.scenes, dir: p.dir }, x => { if (homeWin && !homeWin.isDestroyed()) homeWin.webContents.send('mi-home:gathering', x); });
      if (r.error || !r.done.length) {
        // The folder made for nothing goes again; rmdir only takes empty ones
        if (!cur) try {
          PKG.apps.forEach(id => { try { fs.rmdirSync(path.join(p.dir, APPS[id].name)); } catch (_) {} });
          fs.unlinkSync(p.file);
          fs.rmdirSync(p.dir);
        } catch (_) {}
        return r.error ? r : { error: `Nothing could be copied. ${r.failed.join('; ')}` };
      }
      if (!cur) productions.set(p);
      // A gathered MiStage performance made from a MiKhoral program says which library the year uses
      if (OUTSIDE.some(isLibraryApp) && !productions.library()) for (const f of productions.files().filter(x => x.app === 'mistage')) {
        let lib = null;
        try { lib = (readJson(f.path).performances || []).map(x => x && x.mikhoral && x.mikhoral.path).find(x => typeof x === 'string' && path.isAbsolute(x) && fs.existsSync(x)); } catch (_) {}
        if (lib && productions.setLibrary(lib).ok) break;
      }
      onChange();
      return { ...r, name: p.name, folder: p.dir };
    } catch (err) {
      console.error('[main] gather:', err);
      return { error: 'Something went wrong: ' + ((err && err.message) || err) };
    } finally { gBusy = false; }
  }
};
ipcMain.handle('mi-home:gather', (e, what, ...a) => (fromHome(e) && Object.prototype.hasOwnProperty.call(GATHER, what) ? GATHER[what](...a) : null));

// ── Other computers (copies.js; its windows are in home-copies.js) ────────
const copies = createCopies({ apps: REG, productions, tools: gather.tools });
// ── The sample show (sample.js) ───────────────────────────────────────────
const sample = PKG.sample ? createSample({ from: path.join(BESIDE, 'samples'), name: PKG.sample, library: PKG.sampleLibrary || '', documents: () => app.getPath('documents'), productions, tools: gather.tools }) : null;
const SAMPLE_WORD = `sample ${NOUN === 'Production' ? 'show' : NOUN.toLowerCase()}`;
let askingSample = false;
async function openSample() {
  if (!sample || gBusy || exiting || askingSample) return;
  askingSample = true;
  try {
    const mine = sample.mine();
    const closes = host.running.size ? '\n\nThe apps that are open close first, and ask about unsaved changes.' : '';
    const r = await askBox({ type: 'question', title: PKG.name, noLink: true, defaultId: 0, cancelId: mine ? 2 : 1,
      buttons: mine ? ['Open My Copy', 'Start Fresh', 'Cancel'] : ['Open the Sample', 'Cancel'],
      message: `Open the ${SAMPLE_WORD}, “${PKG.sample}”?`,
      detail: (mine ? `Your copy is in ${mine.dir}. Start Fresh makes a new one and leaves that one as it is.`
        : `It is made up, for exploring. A copy goes into ${sample.place()}, so you can change anything in it.`) + closes });
    if (r.response === (mine ? 2 : 1)) return;
    let file = mine && r.response === 0 ? mine.file : null;
    if (!file) {
      const c = await whileBusy(() => sample.copy());
      if (c.canceled) return;
      if (c.error) { tellHome(c.error); return; }
      file = c.file;
    }
    await openProduction(file);
  } finally { askingSample = false; }
}
// What the package adds to every Utilities menu
const utilityItems = () => [
  ...(PKG.guide ? [{ label: 'Getting Started Guide', click: () => openGuide() }] : []),
  ...(sample ? [{ label: `Open the ${SAMPLE_WORD.replace(/\b\w/g, c => c.toUpperCase())}…`, click: () => openSample() }] : [])
];
// The guide to how the apps work together (guides/), in one window, as the apps open their manuals
let guideWin = null;
function openGuide() {
  if (guideWin && !guideWin.isDestroyed()) { if (guideWin.isMinimized()) guideWin.restore(); guideWin.focus(); return; }
  const file = path.join(BESIDE, 'guides', PKG.guide);
  if (!fs.existsSync(file)) { tellHome('The guide is missing from the program.'); return; }
  const win = guideWin = new BrowserWindow({ width: 1200, height: 860, title: `${PKG.name}: Getting Started`, backgroundColor: '#111110',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  if (!isMac) win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('page-title-updated', e => e.preventDefault());
  win.on('closed', () => { if (guideWin === win) guideWin = null; });
  win.loadFile(file);
}

let returned = null;              // what compare() last said: { file, folder, rows }
const progress = x => { if (homeWin && !homeWin.isDestroyed()) homeWin.webContents.send('mi-home:gathering', x); };
// MiKast in a copy without private details says so, once each time it opens there
function tellPrivate(t, file) {
  if (t.id !== 'mikast' || t.toldPrivate === file) return;
  t.toldPrivate = file;
  const at = inProduction(file), m = at && productions.markerData(at.dir);
  if (m && m.d.private) setTimeout(() => host.say(t, 'This copy has no contact details, headshots or attendance, and its sign-in numbers are made up. Changes made to MiKast here can’t be brought back.'), 1000);
}
async function whileBusy(fn) {
  if (gBusy) return { canceled: true };
  gBusy = true;
  try { return await fn(); }
  catch (err) { console.error('[main] copies:', err); return { error: 'Something went wrong: ' + ((err && err.message) || err) }; }
  finally { gBusy = false; onChange(); }
}
// Only what is saved is copied. Null: go ahead.
async function savedFirst() {
  if (!appStates().some(a => a.unsaved)) return null;
  const r = await askBox({ type: 'question', title: PKG.name, buttons: ['Save All and Copy', 'Copy What Is Saved', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
    message: 'Save all changes first?', detail: 'Only what is saved is copied.' });
  if (r.response === 2) return { canceled: true };
  if (r.response === 0) { const s = await host.saveAll(); if (s.stopped) return { error: `${s.stopped} wasn’t saved, so nothing was copied.` }; }
  return null;
}
function copyPlace() {
  const p = productions.copyPlace();
  try { return p && fs.statSync(p).isDirectory() ? p : ''; } catch (_) { return ''; }
}
const COPIES = {
  start() {
    if (!productions.there()) return null;
    const p = productions.current, l = OUTSIDE.some(isLibraryApp) ? productions.library() : null, m = productions.markerData(p.dir);
    return { name: p.name, noun: NOUN, sizes: copies.sizes(p.dir), library: l ? l.name : '', place: copyPlace(), privateCopy: !!(m && m.d.private), unsaved: appStates().filter(a => a.unsaved).map(a => a.name) };
  },
  async place() {
    const r = await dialog.showOpenDialog(homeWin, { title: 'Where the copy goes', buttonLabel: 'Use This Place', properties: ['openDirectory', 'createDirectory'], ...(productions.copyPlace() ? { defaultPath: productions.copyPlace() } : {}) });
    return r.canceled ? null : r.filePaths[0] || null;
  },
  async copy(o) {
    if (!productions.there() || !o || typeof o.place !== 'string' || !path.isAbsolute(o.place)) return { error: 'Choose where the copy goes.' };
    const dir = productions.current.dir, stop = await savedFirst();
    if (stop) return stop;
    return whileBusy(async () => {
      const r = await copies.copyTo(dir, o.place, !!o.private, progress);
      if (!r.error) { productions.copyPlace(o.place); lastCopy = r.to; }
      return r;
    });
  },
  operator() {
    if (!productions.there()) return null;
    return { name: productions.current.name, noun: NOUN, place: copyPlace(), ...copies.operator(productions.current.dir) };
  },
  async copyOperator(o) {
    if (!productions.there() || !o || typeof o.place !== 'string' || !path.isAbsolute(o.place)) return { error: 'Choose where the copy goes.' };
    const dir = productions.current.dir, stop = await savedFirst();
    if (stop) return stop;
    return whileBusy(async () => {
      const r = await copies.copyOperator(dir, { place: o.place, keys: (Array.isArray(o.keys) ? o.keys : []).map(String), dept: String(o.dept || ''), mics: !!o.mics }, progress);
      if (!r.error) { productions.copyPlace(o.place); lastCopy = r.to; }
      return r;
    });
  },
  showCopy: () => { if (lastCopy) shell.openPath(lastCopy); },
  showKept: () => { if (lastKept) shell.openPath(lastKept); },
  async pick() {
    if (!productions.there()) return null;
    const r = await dialog.showOpenDialog(homeWin, { title: `The returned copy of “${productions.current.name}”`, buttonLabel: 'Compare', properties: ['openFile'],
      filters: [{ name: `MiKollection ${NOUN}`, extensions: [productions.EXT] }], ...(productions.copyPlace() ? { defaultPath: productions.copyPlace() } : {}) });
    if (r.canceled || !r.filePaths.length) return null;
    // What is on the disk is compared, so everything here is saved and closed first
    if (!(await closeApps('The apps close while the two are compared.'))) return { canceled: true };
    return whileBusy(async () => { returned = null; const c = await copies.compare(productions.current.dir, r.filePaths[0], progress); if (!c.error) returned = { ...c, root: productions.current.dir }; return c; });
  },
  async bring(keys) {
    const c = returned;
    if (!c || !productions.there() || productions.current.dir !== c.root) return { error: 'Compare the two again.' };
    const ok = (Array.isArray(keys) ? keys : []).filter(k => c.rows.some(r => r.key === k && !['private', 'bad', 'same'].includes(r.state)));
    if (!(await closeApps('The apps close while changes are brought back.'))) return { canceled: true };
    returned = null;
    return whileBusy(async () => { const r = await copies.bring(c.root, c.folder, ok, c.rows, progress); if (r.kept) lastKept = r.kept; return r; });
  }
};
let lastCopy = '', lastKept = '';
ipcMain.handle('mi-home:copies', (e, what, ...a) => (fromHome(e) && Object.prototype.hasOwnProperty.call(COPIES, what) ? COPIES[what](...a) : null));

// Save All (Mike, 2026-12-28: its own command; Ctrl+S is still the app in front)
let savingAll = false;
async function saveAll() {
  if (savingAll || exiting) return;
  savingAll = true;
  const w = BrowserWindow.getFocusedWindow();
  try {
    const r = await host.saveAll();
    const names = r.saved.join(', ');
    const msg = r.stopped ? `${r.stopped} wasn’t saved.${names ? ' Saved: ' + names + '.' : ''}` : names ? `Saved: ${names}` : 'Nothing to save';
    if (r.stopped) { const t = [...host.running.values()].find(x => x.name === r.stopped); if (t) host.say(t, msg); return; }
    const t = w && !w.isDestroyed() ? host.toolOf(w.webContents) : null;
    if (w && !w.isDestroyed() && !w.isFocused()) w.focus();
    if (t) host.say(t, msg); else { homeNotice = msg; onChange(); }
  } finally { savingAll = false; onChange(); }
}

// ── A school year's MiKhoral library (production.js) ─────────────────────
const OUTSIDE = PKG.production.outside || [];
// It isn't in the folder, but the year says which one it uses
const isLibraryApp = id => OUTSIDE.includes(id) && productions.there() && !productions.fileFor(id);
const ownFile = id => { const f = productions.fileFor(id); if (f) return f.path; const l = isLibraryApp(id) ? productions.library() : null; return l ? l.path : null; };
const askBox = o => { const w = BrowserWindow.getFocusedWindow() || homeWin; return w && !w.isDestroyed() ? dialog.showMessageBox(w, o) : dialog.showMessageBox(o); };
// Which library? A path, 'new', or null. `lost`: the one the year uses, when it can't be found here.
async function chooseLibrary(id, lost, change) {
  const known = recentFiles().filter(r => r.app === id);
  if (lost) {                                              // already known on this computer, somewhere else
    const same = known.find(r => productions.idOf(r.path) === lost.id);
    if (same) return same.path;
  }
  const cur = change ? productions.library() : null;
  const offer = lost ? [] : known.filter(r => !cur || r.path !== cur.path).slice(0, 2);
  const buttons = [...offer.map(r => `Use “${r.name.replace(/&/g, '&&')}”`), lost ? 'Find It…' : offer.length ? 'Another Library…' : 'Choose a Library…', ...(lost || change ? [] : ['New Library']), 'Cancel'];
  const r = await askBox({ type: 'question', title: PKG.name, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true,
    message: lost ? `Where is “${lost.name}”?` : `Which ${APPS[id].name} library does “${productions.current.name}” use?`,
    detail: lost ? `This ${NOUN.toLowerCase()} uses that library, and it isn’t where it was. Find it once and this computer remembers.`
      : `The library stays where it is, because it goes on from year to year. This ${NOUN.toLowerCase()} remembers which one it uses.` });
  if (r.response === buttons.length - 1) return null;
  if (r.response < offer.length) return offer[r.response].path;
  if (r.response > offer.length) return 'new';
  const w = BrowserWindow.getFocusedWindow() || homeWin;
  const opts = { title: `Choose the ${APPS[id].name} Library`, properties: ['openFile'], filters: [{ name: `${APPS[id].name} library`, extensions: APPS[id].exts }], ...(known[0] ? { defaultPath: known[0].path } : {}) };
  const f = w && !w.isDestroyed() ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
  if (f.canceled || !f.filePaths.length) return null;
  const p = f.filePaths[0];
  if (lost && productions.idOf(p) && productions.idOf(p) !== lost.id) {
    const c = await askBox({ type: 'warning', title: PKG.name, buttons: ['Use This One', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
      message: `That isn’t “${lost.name}”.`, detail: `It is a different library. Use it for this ${NOUN.toLowerCase()} from now on?` });
    if (c.response !== 0) return null;
  }
  return p;
}
let choosing = false;
async function pickLibrary(id, change) {
  if (choosing) return null;
  choosing = true;
  try {
    const l = productions.library();
    const p = await chooseLibrary(id, !change && l && !l.path ? l : null, change);
    if (!p || p === 'new') return p;
    const r = productions.setLibrary(p);
    if (r.error) { tellHome(r.error); return null; }
    onChange();
    return p;
  } finally { choosing = false; }
}
async function openLibrary(id) {
  const l = productions.library();
  const p = l && l.path ? l.path : await pickLibrary(id, false);
  if (!p || !(await readyToOpen(id))) return;
  if (p !== 'new' && !host.isOpen(id)) host.openFile(p); else host.open(id);
}
// The first library opened or saved with the year open, when it has none yet
function usedLibrary(t, file) {
  if (!OUTSIDE.includes(t.id) || !isLibraryApp(t.id) || productions.library()) return;
  if (productions.setLibrary(file).ok) setTimeout(() => host.say(t, `“${productions.current.name}” now uses this library`), 900);
}

// Before an app opens: is another copy open, and are its old preferences here yet?
const getting = new Map();        // id -> the answer being worked out
let preparing = 0;                // hidden pages come and go meanwhile: not the end of the program
function readyToOpen(id) {
  if (host.isOpen(id)) return Promise.resolve(true);
  if (!getting.has(id)) {
    preparing++;
    getting.set(id, (async () => {
      try {
        if (!(await otherCopyOk(id))) return false;
        if (!others.alone(id)) await carry.prefs(id);
        return true;
      } catch (err) { console.error('[main] opening', id, err); return true; }
      finally { getting.delete(id); setImmediate(() => { preparing--; }); }
    })());
  }
  return getting.get(id);
}
const whereOpen = o => (o.alone ? 'on its own' : `in ${o.name}`);
async function otherCopyOk(id) {
  for (;;) {
    const o = others.find(id);
    if (!o) return true;
    const name = APPS[id].name;
    const opts = { type: 'warning', buttons: ['Check Again', 'Open Anyway', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true, title: PKG.name,
      message: `${name} is already open ${whereOpen(o)}.`,
      detail: `Close it there first. If both have the same file open, one can save over the other’s work.` +
        (id === 'mikue' ? '\n\nMiKonsole and MiKallbook can control only one MiKue at a time.' : '') +
        (o.alone && carry.prefsWaiting(id) ? `\n\nThis is also the first time ${name} opens here. Its preferences come over once the other one is closed.` : '') };
    const parent = BrowserWindow.getFocusedWindow();
    const r = parent && !parent.isDestroyed() ? await dialog.showMessageBox(parent, opts) : await dialog.showMessageBox(opts);
    if (r.response === 1) return true;
    if (r.response !== 0) return false;
  }
}

// An app came to the front: say, once and without stopping anything, if its file was
// changed by something else, or if another copy of it has been opened meanwhile
async function onAppFocus(t) {
  if (t.looking) return;
  t.looking = true;
  try {
    const c = await host.changedFile(t);
    if (c && t.toldFile !== c.key) {
      t.toldFile = c.key;
      host.say(t, `“${path.basename(c.file, path.extname(c.file))}” was changed by another copy or another computer. Open it again to see the changes.`);
    }
    const o = others.find(t.id);
    if (o && !t.toldCopy) host.say(t, `${t.name} is also open ${whereOpen(o)}. Don’t open the same file in both.`);
    t.toldCopy = !!o;
  } finally { t.looking = false; }
}

function goToMenu() {
  return {
    label: isMac ? 'Go To' : '&Go To',
    submenu: [
      { label: 'Home', accelerator: 'CmdOrCtrl+0', click: () => go('home') },
      { type: 'separator' },
      ...PKG.apps.map((id, i) => ({ label: APPS[id].name, accelerator: 'CmdOrCtrl+' + (i + 1), click: () => go(id) })),
      { type: 'separator' },
      { label: 'Save All', accelerator: 'CmdOrCtrl+Alt+S', click: () => saveAll() }
    ]
  };
}

let changeTimer = null;
function onChange() {
  if (changeTimer) return;
  changeTimer = setTimeout(() => {
    changeTimer = null;
    others.tell([...host.running.keys()]);
    notes.apps().forEach(id => { if (!host.isOpen(id)) notes.clear(id); });
    if (homeWin && !homeWin.isDestroyed()) homeWin.webContents.send('mi-home:changed');
  }, 100);
}

const host = createHost({ toolsDir: TOOLS, pageAddDir: path.join(__dirname, 'page-add'), apps: APPS, goToMenu, utilityItems, onChange,
  onSaved: t => host.tellSaved(t), startTiles: PKG.startTiles, kind: which, dialogWords: PKG.dialogWords, fileWords: PKG.fileWords, onExit: t => exitAll(t), onFocus: t => onAppFocus(t),
  files: {
    firstSave: (t, data) => productions.firstSave(t.id, data && data.name),
    fixLinks: (t, data, file) => productions.fixLinks(t.id, data, file),
    used: (t, file) => { productions.used(t.id, file); usedLibrary(t, file); noteOpen(t, file); tellPrivate(t, file); onChange(); },
    // The production's files for a window that chooses another app's file
    own: (t, exts) => {
      const id = exts.length ? Object.keys(REG).find(k => REG[k].exts.includes(String(exts[0]).toLowerCase())) : null;
      if (!id || id === t.id || !productions.there()) return [];
      let list = productions.files().filter(f => f.app === id);
      if (!list.length && ownFile(id)) list = [{ path: ownFile(id), name: path.basename(ownFile(id), path.extname(ownFile(id))) }];
      return list.slice(0, 4).map(f => ({ path: f.path, name: f.name, appName: REG[id].name, where: `“${productions.current.name}”` }));
    },
    // Where a window for choosing one of the apps' files starts
    startAt: exts => {
      const id = exts.length ? Object.keys(REG).find(k => REG[k].exts.includes(String(exts[0]).toLowerCase())) : null;
      return id && productions.there() ? ownFile(id) : null;
    }
  } });

// ── Home ──────────────────────────────────────────────────────────────────
function showHome() {
  if (homeWin && !homeWin.isDestroyed()) {
    if (homeWin.isMinimized()) homeWin.restore();
    homeWin.show();
    homeWin.focus();
    return;
  }
  let bounds = null;
  try { bounds = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea; } catch (_) {}
  const win = new BrowserWindow({
    ...(bounds ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } : { width: 1600, height: 900 }),
    minWidth: 900, minHeight: 620,
    title: PKG.name,
    backgroundColor: '#141414',
    show: false,
    webPreferences: { preload: path.join(__dirname, 'home-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  homeWin = win;
  win.on('page-title-updated', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  // Exit here is Exit everywhere, as in the apps (Mike, 2026-12-22)
  win.on('close', e => { if (gBusy) { e.preventDefault(); return; } if (!exitOk && host.running.size) { e.preventDefault(); exitAll(); } });
  win.on('session-end', () => { exitOk = true; });
  win.on('closed', () => { if (homeWin === win) homeWin = null; if (guideWin && !guideWin.isDestroyed()) guideWin.close(); });
  if (isMac) win.on('focus', () => Menu.setApplicationMenu(homeMenu()));
  else win.setMenu(Menu.buildFromTemplate([
    { label: '&File', submenu: [{ label: `New ${NOUN}…`, accelerator: 'CmdOrCtrl+N', click: () => newProduction() }, { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: () => browse() }, { type: 'separator' }, { label: 'E&xit', accelerator: 'Alt+F4', registerAccelerator: false, click: () => win.close() }] },
    ...(utilityItems().length ? [{ label: '&Utilities', submenu: utilityItems() }] : []),
    goToMenu()
  ]));
  win.loadFile(path.join(__dirname, 'home.html'));
}
function homeMenu() {
  return Menu.buildFromTemplate([
    { label: PKG.name, submenu: [{ role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
    { label: 'File', submenu: [{ label: `New ${NOUN}…`, accelerator: 'CmdOrCtrl+N', click: () => newProduction() }, { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: () => browse() }] },
    ...(utilityItems().length ? [{ label: 'Utilities', submenu: utilityItems() }] : []),
    goToMenu(),
    { role: 'windowMenu' }
  ]);
}

function appStates() {
  return PKG.apps.map(id => {
    const t = host.running.get(id);
    const w = t && t.main && !t.main.isDestroyed() ? t.main : null;
    return { id, name: APPS[id].name, about: APPS[id].about, tint: APPS[id].tint, icon: iconOf(id),
      open: !!w, unsaved: !!w && / \*$/.test(w.getTitle()) };          // every app's title ends " *" while unsaved
  });
}

// Every app's own recent files, newest first by when each was last saved
function recentFiles() {
  const out = [];
  for (const id of PKG.apps) {
    let list = [];
    try { list = readJson(path.join(app.getPath('userData'), 'apps', id, APPS[id].settings)).recents; } catch (_) {}
    for (const r of Array.isArray(list) ? list : []) {
      if (!r || typeof r.path !== 'string') continue;
      let at = 0;
      try { const st = fs.statSync(r.path); if (!st.isFile()) continue; at = st.mtimeMs; } catch (_) { continue; }
      out.push({ app: id, appName: APPS[id].name, path: r.path, name: path.basename(r.path, path.extname(r.path)), folder: path.dirname(r.path), at });
    }
  }
  return out.sort((a, b) => b.at - a.at).slice(0, 16);
}

function productionState() {
  const p = productions.current;
  if (!p) return null;
  const files = productions.files().filter(f => APPS[f.app]);
  const uses = {};
  PKG.apps.forEach(id => { const f = productions.fileFor(id, files); if (f) uses[id] = f.path; });
  // A school year's library isn't in the folder; it is listed with the rest
  const lib = OUTSIDE.find(id => APPS[id] && isLibraryApp(id));
  const l = lib ? productions.library() : null;
  if (l && l.path) { uses[lib] = l.path; try { files.push({ app: lib, path: l.path, name: l.name, at: fs.statSync(l.path).mtimeMs }); } catch (_) {} }
  files.sort((a, b) => PKG.apps.indexOf(a.app) - PKG.apps.indexOf(b.app) || b.at - a.at);
  return { name: p.name, folder: p.dir, missing: !productions.there(), uses, library: lib ? { app: lib, name: l ? l.name : '', lost: !!l && !l.path } : null,
    files: files.map(f => ({ app: f.app, appName: APPS[f.app].name, path: f.path, name: f.name, folder: path.relative(p.dir, path.dirname(f.path)), at: f.at, dup: !!f.dup, who: notes.elsewhere(f.app, p.dir, path.relative(p.dir, f.path)) || '' })) };
}

const fromHome = e => !!homeWin && !homeWin.isDestroyed() && e.sender === homeWin.webContents;
ipcMain.handle('mi-home:state', e => {
  if (!fromHome(e)) return null;
  const notice = homeNotice ? { text: homeNotice, bad: homeBad } : null;
  homeBad = false;
  homeNotice = '';
  return { name: PKG.name, noun: NOUN, apps: appStates(), recents: productions.current ? [] : recentFiles(), notice,
    production: productionState(), productions: productions.current ? [] : productions.recents() };
});
// Open…: a production, or any of the package's files
async function browse() {
  if (!homeWin || homeWin.isDestroyed()) return;
  const exts = PKG.apps.flatMap(id => APPS[id].exts);
  const r = await dialog.showOpenDialog(homeWin, { title: 'Open', properties: ['openFile'],
    filters: [{ name: 'MiKollection files', extensions: [productions.EXT, ...exts] }, { name: `MiKollection ${NOUN}`, extensions: [productions.EXT] }, ...PKG.apps.map(id => ({ name: APPS[id].name, extensions: APPS[id].exts }))] });
  if (!r.canceled && r.filePaths.length) await openFile(r.filePaths[0]);
}
ipcMain.handle('mi-home:browse', e => (fromHome(e) ? browse() : null));
ipcMain.handle('mi-home:open-file', async (e, p) => {
  if (!fromHome(e)) return null;
  if (!recentFiles().some(r => r.path === p) && !productions.files().some(f => f.path === p) && !OUTSIDE.some(id => isLibraryApp(id) && ownFile(id) === p)) return { error: 'That file is no longer there. It may have been moved or deleted.' };
  await openFile(p);
  return { ok: true };
});
ipcMain.handle('mi-home:new-production', e => (fromHome(e) ? newProduction() : null));
ipcMain.handle('mi-home:open-production', async (e, p) => {
  if (!fromHome(e)) return null;
  if (!productions.recents().some(r => r.path === p)) return { error: 'It is no longer there. It may have been moved, or its drive may not be connected.' };
  await openProduction(p);
  return { ok: true };
});
ipcMain.handle('mi-home:close-production', e => (fromHome(e) ? closeProduction() : null));
ipcMain.handle('mi-home:library', async e => { const id = OUTSIDE.find(isLibraryApp); if (fromHome(e) && id && !gBusy) await pickLibrary(id, !(productions.library() && !productions.library().path)); });
ipcMain.handle('mi-home:save-all', e => (fromHome(e) ? saveAll() : null));
ipcMain.on('mi-home:exit', e => { if (fromHome(e)) exitAll(); });

// ── The tabs (nav-preload.js) ─────────────────────────────────────────────
ipcMain.handle('mi-nav:list', e => (host.toolOf(e.sender) ? appStates() : null));
ipcMain.handle('mi-nav:exit-info', async e => {
  const me = host.toolOf(e.sender);
  if (!me) return null;
  if (changing) return { name: PKG.name, changing };
  const others = appStates().filter(a => a.open && a.id !== me.id);
  return { name: PKG.name, others: others.length > 0, othersUnsaved: await host.anyToAsk(me) };
});
ipcMain.handle('mi-nav:production', e => {
  if (!host.toolOf(e.sender) || !productions.there()) return null;
  const f = productions.fileFor('mikast');
  return { name: productions.current.name, mikast: f ? { name: f.name, id: productions.idOf(f.path) } : null, rosters: productions.files().filter(x => x.app === 'mikast').map(x => productions.idOf(x.path)), library: ownFile('mikhoral') || '' };
});
ipcMain.handle('mi-nav:link-next', (e, id) => {
  const t = host.toolOf(e.sender);
  const f = t && REG[id] && productions.there() ? ownFile(id) : null;
  if (t) t.autoPick = f;
  return !!f;
});
ipcMain.handle('mi-nav:file-changed', async e => {
  const t = host.toolOf(e.sender);
  return !!t && !!(await host.changedFile(t));
});
ipcMain.on('mi-nav:go', (e, id) => {
  if (!fromHome(e) && !host.toolOf(e.sender)) return;
  if (id === 'home' || APPS[id]) go(id);
});

// ── Exit: from any app, Home, or the Mac's Quit ───────────────────────────
// `from` = the app whose Exit was used; its page has asked its question already.
async function exitAll(from) {
  if (exiting || gBusy) return;          // files are being copied: Home says so
  exiting = true;
  try {
    // From Home or the Mac's Quit, nothing unsaved anywhere: one question, as each app's own Exit asks
    if (!from && host.running.size && !(await host.anyToAsk(null))) {
      const parent = BrowserWindow.getFocusedWindow() || homeWin || host.frontWindow();
      const opts = { type: 'question', buttons: ['Exit', 'Cancel'], defaultId: 0, cancelId: 1, noLink: true,
        title: PKG.name, message: `Exit ${PKG.name}?`, detail: 'This closes every app that is open.' };
      const r = parent && !parent.isDestroyed() ? await dialog.showMessageBox(parent, opts) : await dialog.showMessageBox(opts);
      if (r.response !== 0) return;
    }
    if (!(await host.exitAll(from))) return;
    exitOk = true;
    app.quit();
  } catch (err) {
    console.error('[main] exit:', err);
  } finally {
    exiting = false;
  }
}

app.on('before-quit', e => {
  if (gBusy) { e.preventDefault(); return; }
  if (exitOk || !host.running.size) return;
  e.preventDefault();
  exitAll();
});
app.on('window-all-closed', () => { if (preparing) return; exitOk = true; app.quit(); });

// ── Lifecycle ─────────────────────────────────────────────────────────────
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on('second-instance', (_e, argv) => {
    const f = fileArg(argv);
    if (f) { if (app.isReady()) openFile(f); else pendingFile = f; return; }
    const w = host.frontWindow() || homeWin;
    if (w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); } else if (app.isReady()) showHome();
  });
  app.on('open-file', (e, p) => {
    e.preventDefault();
    if (app.isReady()) openFile(p); else pendingFile = p;
  });
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) showHome(); });

  app.whenReady().then(async () => {
    if (!isMac) Menu.setApplicationMenu(null);
    PKG.apps.forEach(id => session.fromPartition('persist:' + id)
      .registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'nav-preload.js') }));
    const from = carry.settings();
    if (from.length) homeNotice = `Recent files and settings came over from ${from.length > 1 ? from.slice(0, -1).join(', ') + ' and ' : ''}${from[from.length - 1]}. The separate apps haven’t been changed.`;
    others.tell([]);
    // A double-clicked file skips Home
    if (pendingFile && await openFile(pendingFile)) return;
    showHome();
  });
}
