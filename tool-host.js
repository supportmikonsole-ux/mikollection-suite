'use strict';
/**
 * MiKollection packages: the host.
 *
 * Runs each app's own main.js, unchanged, inside one Electron program. Each
 * app is given a stand-in for `electron`, so it goes on believing it is alone:
 *
 *   ipcMain         only its own windows' messages (webContents.ipc)
 *   BrowserWindow   getAllWindows() is only its own; its windows keep its own
 *                   stored preferences (a session partition per app)
 *   app             quit() ends the app inside the package; userData is a
 *                   folder of its own; name and version are the app's
 *   Menu            Mac: its menu bar shows while it is in front.
 *                   Windows: its menu bar gets Go To added
 *                   Its Utilities menu gets the package's own items
 *   session         defaultSession is its own
 *   dialog          the real one, counted, so Exit knows one is open
 *
 * Exit in any app exits the package (Mike, 2026-12-22): when an app's page says
 * it is ready to go ('app:quit'), nothing closes yet. Every other app with
 * unsaved changes comes to the front and asks first; only when all of them are
 * ready does everything close together. Cancel in any of them keeps all of them.
 *
 * It also remembers each file as it was when an app last read or saved it. If
 * another copy or another computer has changed it since, Save asks first.
 * (MiKast has a check of its own: "savesCheck" in packages/apps.json.)
 *
 * With a production's folder open (production.js, through the `files` it is
 * given), a file that is read has its links pointed at the same folder's files,
 * a new file's first Save goes into the folder, and the windows for choosing a
 * linked file start at the production's own.
 *
 * Its timers are stopped when it closes. On its own, the program ending did
 * that; here the program goes on.
 */
const electron = require('electron');
const Module = require('module');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const WIN = process.platform === 'win32';
const norm = p => { const r = path.resolve(p); return WIN ? r.toLowerCase() : r; };

module.exports = function createHost({ toolsDir, pageAddDir, apps, goToMenu, utilityItems, onChange, onExit, onSaved, onFocus, startTiles, files, kind, dialogWords, fileWords }) {
  const running = new Map();      // id -> tool
  const closing = new Set();      // apps whose window has gone, not cleaned up yet
  let front = null;               // the app last in front

  function toolOfFile(filename) {
    if (typeof filename !== 'string') return null;
    const f = norm(filename);
    for (const t of running.values()) if (f.startsWith(t.root)) return t;
    return null;
  }

  // ── The app's files load with its own `electron` and its own timers ──────
  const realLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron' && parent) {
      const t = toolOfFile(parent.filename);
      if (t) return t.electron;
    }
    if (request === 'fs' && parent && fileWords) {
      const t = toolOfFile(parent.filename);
      if (t && fileWords[t.id]) return t.fs;
    }
    return realLoad.apply(this, arguments);
  };
  const realCompile = Module.prototype._compile;
  Module.prototype._compile = function (content, filename, ...rest) {
    const t = toolOfFile(filename);
    if (!t || !/\.js$/i.test(filename) || filename.includes('node_modules')) return realCompile.call(this, content, filename, ...rest);
    // On the first line, so line numbers in errors stay right
    const src = 'return (function (setTimeout, clearTimeout, setInterval, clearInterval) {' +
      reword(t, filename, content.replace(/^\uFEFF/, '')) + '\n}).apply(this, module.__miTimers);';
    this.__miTimers = t.timers.api;
    return realCompile.call(this, src, filename, ...rest);
  };

  // ── An app's own files in the package's words (packages/<package>.json, fileWords) ──
  // Whole phrases in the files named there. The app's copy in tools/ isn't changed.
  const wordsFor = (t, file) => (((fileWords || {})[t.id] || {})[path.basename(file)] && norm(path.dirname(file)) + path.sep === t.root ? fileWords[t.id][path.basename(file)] : null);
  function reword(t, file, text) {
    const words = wordsFor(t, file);
    return words ? words.reduce((v, [from, to]) => v.split(from).join(to), text) : text;
  }
  // The page to load in a window: a copy in those words, in the app's settings folder
  function wordedCopy(t, file) {
    if (typeof file !== 'string' || !wordsFor(t, file)) return file;
    try {
      const to = path.join(electron.app.getPath('userData'), 'apps', t.id, 'pages', path.basename(file));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, reword(t, file, fs.readFileSync(file, 'utf8')), 'utf8');
      return to;
    } catch (err) { console.error(`[host] ${t.name} page words:`, err); return file; }
  }
  const wordedFs = t => new Proxy(fs, {
    get(real, k) {
      const v = Reflect.get(real, k);
      if (k !== 'readFileSync') return v;
      return (file, ...rest) => { const r = v.call(real, file, ...rest); return typeof r === 'string' && typeof file === 'string' ? reword(t, file, r) : r; };
    }
  });

  function makeTimers() {
    const live = new Set();
    const api = [
      (fn, ms, ...a) => { const h = setTimeout(() => { live.delete(h); fn(...a); }, ms); live.add(h); return h; },
      h => { live.delete(h); clearTimeout(h); },
      (fn, ms, ...a) => { const h = setInterval(fn, ms, ...a); live.add(h); return h; },
      h => { live.delete(h); clearInterval(h); }
    ];
    return { api, stopAll() { live.forEach(h => { clearTimeout(h); clearInterval(h); }); live.clear(); } };
  }

  // ── Files as an app last knew them ──────────────────────────────────────
  // The time and size answer at once; the contents are compared only when those
  // differ, so a copy or a sync that touched the file without changing it is no alarm.
  function stampOf(file) {
    try {
      const st = fs.statSync(file);
      return { mtimeMs: st.mtimeMs, size: st.size, hash: crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex') };
    } catch (_) { return null; }
  }
  const pathIn = (t, r) => { const p = r && (r[t.def.fileVar] || r.filePath); return typeof p === 'string' ? p : null; };
  function remember(t, r) {
    const p = pathIn(t, r);
    if (!p || r.error || r.canceled) return;
    const s = stampOf(p);
    if (s) t.stamps.set(norm(p), s); else t.stamps.delete(norm(p));
  }
  // Its stamp now, if it isn't the file this app knew; else null
  function changedStamp(t, file) {
    const was = t.stamps.get(norm(file));
    if (!was) return null;
    try { const st = fs.statSync(file); if (st.mtimeMs === was.mtimeMs && st.size === was.size) return null; } catch (_) { return null; }
    const now = stampOf(file);
    if (!now) return null;
    if (now.hash === was.hash) { t.stamps.set(norm(file), now); return null; }
    return now;
  }
  async function mayReplace(t, file) {
    const now = changedStamp(t, file);
    if (!now) return true;
    const when = new Date(now.mtimeMs).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    const opts = { type: 'warning', buttons: ['Replace It', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true, title: t.name,
      message: `“${path.basename(file, path.extname(file))}” was changed after you opened it here.`,
      detail: `Another copy of ${t.name}, or another computer, saved it on ${when}.\n\nReplace It keeps your version and loses that one. To keep both, cancel and use Save As.` };
    t.dialogs++;                                          // Exit waits for the answer
    try {
      const r = t.main && !t.main.isDestroyed() ? await electron.dialog.showMessageBox(t.main, opts) : await electron.dialog.showMessageBox(opts);
      return r.response === 0;
    } finally { t.dialogs--; }
  }

  // A window for choosing a file, starting somewhere else than the app would
  function withStart(a, file, dir) {
    if (dir) { try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {} }
    const o = Object.assign({}, a[a.length - 1], { defaultPath: file });
    return [...a.slice(0, -1), o];
  }
  // The package's words in an app's own windows (packages/<package>.json, dialogWords)
  function inWords(t, a) {
    const words = (dialogWords || {})[t.id], o = a[a.length - 1];
    if (!words || !o || typeof o !== 'object') return a;
    // Not what is in quotation marks: that is a name someone typed
    const say = s => (typeof s === 'string' ? s.split(/("[^"]*"|“[^”]*”)/).map((x, i) => (i % 2 ? x : words.reduce((v, [from, to]) => v.split(from).join(to), x))).join('') : s);
    const n = Object.assign({}, o);
    ['title', 'message', 'detail'].forEach(f => { if (f in n) n[f] = say(n[f]); });
    if (Array.isArray(n.filters)) n.filters = n.filters.map(f => Object.assign({}, f, { name: say(f.name) }));
    return [...a.slice(0, -1), n];
  }
  async function chooseOwn(t, a, own) {
    const o = { type: 'question', noLink: true, title: t.name, message: own.length > 1 ? 'Which file?' : `Use “${own[0].name}”?`,
      detail: `${own.length > 1 ? 'These are' : 'It is'} the ${own[0].appName} ${own.length > 1 ? 'files' : 'file'} in ${own[0].where}.`,
      buttons: [...own.map(f => (own.length > 1 ? f.name.replace(/&/g, '&&') : 'Use It')), 'Another File…', 'Cancel'], defaultId: 0, cancelId: own.length + 1 };
    const w = a.length > 1 && a[0] ? a[0] : t.main;
    const r = w && !w.isDestroyed() ? await electron.dialog.showMessageBox(w, o) : await electron.dialog.showMessageBox(o);
    return r.response < own.length ? { path: own[r.response].path } : { other: r.response === own.length };
  }
  // Has the page's file never been saved? No answer counts as no: then the app's Save window opens as usual.
  async function isNew(t) {
    const r = t.def.fileVar ? await host.ask(t, `({ at: ${t.def.fileVar} || null })`) : null;
    return !!r && r.at === null;
  }

  // ── One app ─────────────────────────────────────────────────────────────
  function makeTool(id) {
    const def = apps[id];
    const dir = path.join(toolsDir, id);
    let info = {};
    try { info = JSON.parse(fs.readFileSync(path.join(dir, 'app-info.json'), 'utf8')); } catch (_) {}
    const t = {
      id, def, dir, root: norm(dir) + path.sep, name: def.name, version: info.version || '',
      partition: 'persist:' + id, wins: new Set(), main: null, menu: null,
      events: new EventEmitter(), timers: makeTimers(), handles: new Map(), listeners: [],
      stamps: new Map(), saving: Promise.resolve(), savesOn: 0, dialogs: 0, ready: null, realQuit: null, saveAt: null, autoPick: null, dressed: null, isDressed: null, ending: false, ended: false
    };

    // Messages: put on each of the app's windows, so two apps can use the same names
    t.dressed = new Promise(r => { t.isDressed = r; });
    const eachIpc = fn => t.wins.forEach(w => { if (!w.isDestroyed()) fn(w.webContents.ipc); });
    const listen = (channel, fn, once) => { t.listeners.push({ channel, fn, once }); eachIpc(i => i[once ? 'once' : 'on'](channel, fn)); };
    const ipcMain = {
      handle(channel, fn) {
        if (t.handles.has(channel)) throw new Error(`${t.name}: a second handler for '${channel}'`);
        const saves = def.saves || [];
        let run = fn;
        if (saves.includes(channel)) {
          const save = async (...a) => {                   // (event, data, path the file has now)
            if (!a[2] && await isNew(t)) {                 // a new file, not Save As
              const to = files.firstSave(t, a[1]), made = !!(a[3] && a[3].from);
              // Made from another file (MiKostume's New Year): the app says it will ask where, so the window
              // comes up, starting in the open production's folder and not beside the file it came from
              if (to && to.path && made) t.saveAt = { ask: path.join(path.dirname(path.dirname(to.path)), path.basename(to.path)), dir: path.dirname(path.dirname(to.path)) };
              else if (to && to.path) a[2] = to.path;
              else if (to) t.saveAt = to;
            }
            if (!def.savesCheck && typeof a[2] === 'string' && a[2] && !(await mayReplace(t, a[2]))) return { canceled: true };
            let r;
            try { r = await fn(...a); } finally { t.saveAt = null; }
            remember(t, r);
            if (r && !r.error && !r.canceled && pathIn(t, r)) files.used(t, pathIn(t, r));
            // A finished Save is passed on, so linked apps can follow it
            if (r && !r.error && !r.canceled && !r.changedOnDisk) setImmediate(() => onSaved(t));
            return r;
          };
          // One at a time: MiKhoral goes on copying attachments after its file is written
          run = (...a) => {
            t.savesOn++;
            const p = t.saving.then(() => save(...a));
            t.saving = p.catch(() => {}).then(() => { t.savesOn--; });
            return p;
          };
        } else if (saves.some(s => channel === s.replace(/:save$/, ':open') || channel === s.replace(/:save$/, ':openPath'))) {
          run = async (...a) => {
            const r = await fn(...a);
            remember(t, r);
            if (r && !r.error && !r.canceled && pathIn(t, r)) {
              try { files.fixLinks(t, r[def.dataKey], pathIn(t, r)); } catch (err) { console.error(`[host] ${t.name} links:`, err); }
              files.used(t, pathIn(t, r));
            }
            return r;
          };
        }
        // The page asks for the file it is to open. It gets it once page-add/ is in, or the
        // app's own previews would come up for changes the package brings in by itself.
        if (channel === 'menubar:take-pending') run = async (...a) => { await t.dressed; return fn(...a); };
        t.handles.set(channel, run);
        eachIpc(i => i.handle(channel, run));
      },
      removeHandler(channel) { t.handles.delete(channel); eachIpc(i => i.removeHandler(channel)); },
      on(channel, fn) {
        if (channel === 'app:quit') {                     // the page is ready to exit: see exitAll()
          t.realQuit = fn;
          listen(channel, () => { if (t.ready) t.ready(); else onExit(t); }, false);
        } else listen(channel, fn, false);
        return ipcMain;
      },
      once(channel, fn) { listen(channel, fn, true); return ipcMain; },
      removeListener(channel, fn) {
        t.listeners = t.listeners.filter(l => !(l.channel === channel && l.fn === fn));
        eachIpc(i => i.removeListener(channel, fn));
        return ipcMain;
      },
      removeAllListeners(channel) {
        t.listeners = t.listeners.filter(l => channel !== undefined && l.channel !== channel);
        eachIpc(i => i.removeAllListeners(channel));
        return ipcMain;
      }
    };
    ipcMain.off = ipcMain.removeListener;
    ipcMain.addListener = ipcMain.on;

    // Windows
    const BrowserWindow = new Proxy(electron.BrowserWindow, {
      construct(Real, [opts]) {
        const o = Object.assign({}, opts);
        const isMain = !t.main;
        o.webPreferences = Object.assign({}, o.webPreferences, { partition: t.partition });
        if (isMain) o.webPreferences.additionalArguments = (o.webPreferences.additionalArguments || []).concat('--mi-nav=' + id);
        const w = new Real(o);
        if (fileWords && fileWords[id]) { const load = w.loadFile.bind(w); w.loadFile = (file, ...rest) => load(wordedCopy(t, file), ...rest); }
        t.wins.add(w);
        t.handles.forEach((fn, ch) => w.webContents.ipc.handle(ch, fn));
        t.listeners.forEach(l => w.webContents.ipc[l.once ? 'once' : 'on'](l.channel, l.fn));
        t.events.emit('web-contents-created', {}, w.webContents);     // the apps send outside links to the browser here
        if (isMain) {
          t.main = w;
          w.webContents.on('dom-ready', () => { dress(t, w.webContents).then(t.isDressed, t.isDressed); });
          if (process.platform !== 'darwin') {
            const setMenu = w.setMenu.bind(w);
            w.setMenu = menu => { if (menu) { addUtilities(menu); menu.append(new electron.MenuItem(goToMenu())); } setMenu(menu); };
          }
          const setTitle = w.setTitle.bind(w);           // the title says the file and whether it is saved
          w.setTitle = title => { setTitle(title); onChange(); };
        }
        w.on('focus', () => { front = t; if (process.platform === 'darwin') showMacMenu(t); if (w === t.main && onFocus) onFocus(t); });
        w.on('closed', () => {
          t.wins.delete(w);
          if (w === t.main) { t.main = null; end(t); }
        });
        return w;
      },
      get(Real, k) {
        if (k === 'getAllWindows') return () => [...t.wins].filter(w => !w.isDestroyed());
        const v = Reflect.get(Real, k);
        return typeof v === 'function' ? v.bind(Real) : v;
      }
    });

    // The app itself
    const emitCancelable = name => {
      let stopped = false;
      t.events.emit(name, { preventDefault() { stopped = true; }, get defaultPrevented() { return stopped; } });
      return !stopped;
    };
    t.quit = () => {
      if (t.ending) return;
      if (!emitCancelable('before-quit')) return;        // it is asking about unsaved changes
      t.ending = true;
      t.wins.forEach(w => { if (w !== t.main && !w.isDestroyed()) w.destroy(); });
      if (t.main && !t.main.isDestroyed()) t.main.destroy();
    };
    const OWN_EVENTS = new Set(['before-quit', 'will-quit', 'quit', 'window-all-closed', 'activate', 'second-instance', 'open-file', 'web-contents-created']);
    const app = new Proxy(electron.app, {
      get(real, k) {
        switch (k) {
          case 'quit': case 'exit': return () => t.quit();
          case 'name': return t.name;
          case 'getName': return () => t.name;
          case 'getVersion': return () => t.version;
          case 'requestSingleInstanceLock': return () => true;
          case 'hasSingleInstanceLock': return () => true;
          case 'commandLine': return { appendSwitch() {}, appendArgument() {}, hasSwitch: s => real.commandLine.hasSwitch(s), getSwitchValue: s => real.commandLine.getSwitchValue(s) };
          case 'getPath': return name => {
            // appData too: MiKue and MiKallbook look there for the settings of their old names (MiCue,
            // MiCallbook), which must not come in ahead of the current ones (carry-over, Phase 4)
            if (name !== 'userData' && name !== 'appData') return real.getPath(name);
            const d = path.join(real.getPath('userData'), 'apps', id);
            fs.mkdirSync(d, { recursive: true });
            return d;
          };
          case 'on': case 'addListener': case 'once': return (name, fn) => {
            if (!OWN_EVENTS.has(name)) throw new Error(`${t.name}: app.on('${name}') isn't handled in a package yet`);
            t.events[k](name, fn);
            return app;
          };
          case 'removeListener': case 'off': return (name, fn) => { t.events.removeListener(name, fn); return app; };
        }
        const v = Reflect.get(real, k);
        return typeof v === 'function' ? v.bind(real) : v;
      }
    });

    const Menu = new Proxy(electron.Menu, {
      get(Real, k) {
        if (k === 'setApplicationMenu') return menu => {
          if (process.platform !== 'darwin') return;     // Windows: no program-wide menu, as in the apps
          if (menu) addUtilities(menu);
          if (menu) menu.insert(Math.max(0, menu.items.length - 1), new electron.MenuItem(goToMenu()));
          t.menu = menu;
          if (front === t) showMacMenu(t);
        };
        const v = Reflect.get(Real, k);
        return typeof v === 'function' ? v.bind(Real) : v;
      }
    });

    const session = new Proxy(electron.session, {
      get(real, k) {
        if (k === 'defaultSession') return real.fromPartition(t.partition);
        const v = Reflect.get(real, k);
        return typeof v === 'function' ? v.bind(real) : v;
      }
    });

    const dialog = new Proxy(electron.dialog, {
      get(real, k) {
        const v = Reflect.get(real, k);
        if (typeof v !== 'function') return v;
        return (...a) => {
          a = inWords(t, a);
          if (k === 'showSaveDialog' && t.saveAt) a = withStart(a, t.saveAt.ask, t.saveAt.dir);
          if (k === 'showOpenDialog') {
            const o = a[a.length - 1];
            const exts = o && Array.isArray(o.filters) && o.filters[0] ? o.filters[0].extensions : [];
            const pick = t.autoPick;
            t.autoPick = null;
            if (pick && exts.includes(path.extname(pick).slice(1).toLowerCase())) return Promise.resolve({ canceled: false, filePaths: [pick] });
            // Another app's file: this production's own, or a window to find a different one
            const own = files.own(t, exts);
            if (own.length) {
              t.dialogs++;
              return (async () => {
                const c = await chooseOwn(t, a, own);
                if (c.path) return { canceled: false, filePaths: [c.path] };
                return c.other ? await v.apply(real, withStart(a, own[0].path)) : { canceled: true, filePaths: [] };
              })().finally(() => { t.dialogs--; });
            }
            const at = files.startAt(exts);
            if (at) a = withStart(a, at);
          }
          const r = v.apply(real, a);
          if (r && typeof r.then === 'function') { t.dialogs++; const done = () => { t.dialogs--; }; r.then(done, done); }
          return r;
        };
      }
    });

    t.fs = wordedFs(t);
    const own = { app, BrowserWindow, ipcMain, Menu, session, dialog };
    t.electron = new Proxy(electron, { get: (real, k) => Object.prototype.hasOwnProperty.call(own, k) ? own[k] : Reflect.get(real, k) });
    return t;
  }

  // Small differences from the standalone app, made in its page as it loads
  async function dress(t, wc) {
    // Kinds of file this package doesn't offer on the start screen (packages/<package>.json)
    wc.executeJavaScript(`window.__miPackageKind = ${JSON.stringify(kind || '')}; void 0;`).catch(() => {});       // for page-add
    const st = (startTiles || {})[t.id];
    if (st) {
      wc.executeJavaScript(`window.__miHidden = ${JSON.stringify(st.hide)}; void 0;`).catch(() => {});    // for page-add
      wc.insertCSS(st.hide.map(k => `.st-tile[data-start="${k}"]`).join(', ') + ' { display: none !important; }\n' +
        (st.columns === 2 ? '.st-tiles { grid-template-columns: repeat(2, minmax(0, 280px)) !important; justify-content: center; }'      // as the apps' own two-tile screens
          : `.st-tiles { grid-template-columns: repeat(${st.columns}, 1fr) !important; }`)).catch(() => {});
    }
    // "Exit MiKast?" asks about the package. With another app unsaved it isn't asked: that app's own question comes next.
    await wc.executeJavaScript(`(() => {
      const own = window.ask;
      if (typeof own !== 'function' || !window.miPackage) return;
      window.ask = async function (message, detail, buttons, ...rest) {
        if (/^Exit Mi[A-Za-z]+\\?$/.test(String(message))) {
          const x = await window.miPackage.exitInfo().catch(() => null);
          const plain = 'Are you sure you want to exit?';
          if (x && x.changing) {                          // another production is being opened: the apps close, the package doesn't
            if (detail === plain) return true;
            message = 'Close ' + ${JSON.stringify(t.name)} + '?';
            detail = String(detail || '').replace(plain, x.changing);
            buttons = (buttons || []).map(b => (b && b.label === 'Exit' ? Object.assign({}, b, { label: 'Close It' }) : b));
          } else if (x) {
            if (x.othersUnsaved && detail === plain) return true;
            message = 'Exit ' + x.name + '?';
            if (x.others) detail = String(detail || '').replace(plain, 'This closes every app that is open.');
          }
        }
        return own.call(this, message, detail, buttons, ...rest);
      };
    })(); void 0;`).catch(err => console.error(`[host] ${t.name} exit question:`, err && err.message));
    // What the package adds to this app's page, if anything
    for (const add of ['all.js', t.id + '.js'].map(f => path.join(pageAddDir, f))) {
      if (!fs.existsSync(add)) continue;
      await wc.executeJavaScript(fs.readFileSync(add, 'utf8') + '\n; void 0;')
        .catch(err => console.error(`[host] ${t.name} page-add:`, err && err.message));
    }
  }

  // The package's own items, at the end of the app's Utilities menu
  function addUtilities(menu) {
    const items = utilityItems ? utilityItems() : [];
    const u = items.length && menu.items.find(m => m.submenu && m.label.replace(/&/g, '') === 'Utilities');
    if (!u) return;
    u.submenu.append(new electron.MenuItem({ type: 'separator' }));
    items.forEach(i => u.submenu.append(new electron.MenuItem(i)));
  }
  function showMacMenu(t) { if (t.menu) electron.Menu.setApplicationMenu(t.menu); }

  // Forget an app's code, so opening it again starts fresh
  function forget(t) {
    running.delete(t.id);
    if (front === t) front = null;
    for (const k of Object.keys(require.cache)) if (norm(k).startsWith(t.root)) delete require.cache[k];
  }

  // Its main window has gone: let it clean up as if the program were ending
  function end(t) {
    if (t.ended) return;
    t.ended = true;
    forget(t);
    t.wins.forEach(w => { if (!w.isDestroyed()) w.destroy(); });
    t.cleanUp = () => {
      if (t.cleaned) return;
      t.cleaned = true;
      closing.delete(t);
      try {
        if (!t.ending) { t.ending = true; t.events.emit('before-quit', { preventDefault() {} }); }
        t.events.emit('will-quit', { preventDefault() {} });
        t.events.emit('quit', {}, 0);
      } catch (err) { console.error(`[host] ${t.name} closing:`, err); }
      t.timers.stopAll();
      onChange();
    };
    closing.add(t);
    setImmediate(t.cleanUp);                              // after the app's own 'closed' handlers
  }
  // The program may be ending with it: clean up before it does
  electron.app.on('will-quit', () => [...closing].forEach(t => t.cleanUp()));

  function bringUp(w) {
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  }

  // ── What the package uses ───────────────────────────────────────────────
  const host = {
    running,
    isOpen: id => running.has(id),
    toolOf: wc => [...running.values()].find(t => t.main && !t.main.isDestroyed() && t.main.webContents === wc) || null,
    frontWindow: () => (front && front.main && !front.main.isDestroyed() ? front.main : null),

    open(id) {
      if (!apps[id]) return null;
      const cur = running.get(id);
      if (cur && cur.main && !cur.main.isDestroyed()) { bringUp(cur.main); return cur; }
      if (cur) return cur;                                // still starting
      const t = makeTool(id);
      running.set(id, t);
      front = t;
      try {
        require(path.join(t.dir, 'main.js'));
      } catch (err) {
        console.error(`[host] ${t.name} could not start:`, err);
        t.ended = t.ending = true;
        t.wins.forEach(w => { if (!w.isDestroyed()) w.destroy(); });
        t.timers.stopAll();
        forget(t);
        electron.dialog.showErrorBox(`${t.name} could not start`, String((err && err.stack) || err));
        return null;
      }
      setImmediate(onChange);
      return t;
    },

    // Ask the page something; null if it can't answer
    async ask(t, code) {
      const w = t.main;
      if (!w || w.isDestroyed() || w.webContents.isCrashed() || w.webContents.isLoading()) return null;
      let timer;
      try {
        return await Promise.race([
          w.webContents.executeJavaScript(code),
          new Promise(r => { timer = setTimeout(() => r(null), 2000); })
        ]);
      } catch (_) { return null; } finally { clearTimeout(timer); }
    },

    // Does any app but `except` have a question to ask before it can exit?
    async anyToAsk(except) {
      for (const t of [...running.values()]) {
        if (t === except) continue;
        if (await host.ask(t, `(typeof dirty !== 'undefined' && !!dirty) || (typeof window.__miExitAsk === 'function' && !!window.__miExitAsk())`)) return true;
      }
      return false;
    },

    // Has the file this app has open been changed by something else? Null, or { file, key }.
    async changedFile(t) {
      const file = t.def.fileVar ? await host.ask(t, `typeof ${t.def.fileVar} === 'string' ? ${t.def.fileVar} : null`) : null;
      const now = file && !t.savesOn ? changedStamp(t, file) : null;
      return now ? { file, key: norm(file) + '|' + now.hash } : null;
    },
    say: (t, msg) => host.ask(t, `typeof toast === 'function' && (toast(${JSON.stringify(msg)}, 'note'), true)`),

    // Tell every other app's page that `from` has saved a file
    tellSaved(from) {
      for (const t of running.values()) {
        if (t !== from) host.ask(t, `typeof window.__miSaved === 'function' && (window.__miSaved(), true)`);
      }
    },

    // Open a file in its app (Home, or double-clicked). Already open there: just show it.
    appFor(file) {
      const ext = path.extname(file).slice(1).toLowerCase();
      return Object.keys(apps).find(k => apps[k].exts.includes(ext)) || null;
    },
    async openFile(file) {
      const id = host.appFor(file);
      if (!id) return false;
      const was = host.isOpen(id);
      const t = host.open(id);
      if (!t) return false;
      if (was && t.def.fileVar) {
        const v = t.def.fileVar;
        const now = await host.ask(t, `typeof ${v} === 'string' ? ${v} : null`);
        if (now && norm(now) === norm(file)) return true;
      }
      if (t.ended) return false;
      t.events.emit('open-file', { preventDefault() {} }, path.resolve(file));
      return true;
    },

    /**
     * Exit: ask every app with unsaved changes, then close them all together.
     * An app can also have something to ask with nothing unsaved (window.__miExitAsk):
     * MiKast does while people can sign in, MiKue while sound is playing.
     * `from` is the app whose own question has been answered already, if any.
     * Resolves false, with everything still open, if any of them said Cancel.
     * `keep` = Home, when only the apps are to close (another production).
     */
    async exitAll(from, keep) {
      const ready = new Set(from ? [from] : []);
      for (;;) {
        // Asked afresh each time round: something may have changed while a question was open
        let next = null;
        for (const t of [...running.values()]) {
          if (ready.has(t) || t.ended) continue;
          const st = await host.ask(t, `({ dirty: (typeof dirty !== 'undefined' && !!dirty) || (typeof window.__miExitAsk === 'function' && !!window.__miExitAsk()), modal: typeof modalOpen === 'function' && !!modalOpen() })`);
          if (!st) continue;                              // crashed or still loading: nothing it can save
          if (st.modal || t.dialogs > 0) { bringUp(t.main); return false; }    // it has a question open: leave it there
          if (st.dirty) { next = t; break; }
        }
        if (!next) break;
        bringUp(next.main);
        if (!(await askToExit(next))) return false;
        ready.add(next);
      }
      // Everyone is ready: an app that kept something going until now stops it (MiKue's sound)
      await Promise.all([...running.values()].map(t => host.ask(t, `typeof window.__miClosing === 'function' && (window.__miClosing(), true)`)));
      // Out of sight first, so they don't flash past one by one
      electron.BrowserWindow.getAllWindows().forEach(w => { if (w !== keep && !w.isDestroyed()) w.hide(); });
      for (const t of [...running.values()]) {
        if (t.realQuit) t.realQuit({ sender: t.main ? t.main.webContents : null });
        else t.quit();
      }
      if (keep) for (let i = 0; (running.size || closing.size) && i < 100; i++) await new Promise(r => setTimeout(r, 30));
      return true;
    },

    /**
     * Save All: every app with unsaved changes saves, one after another, as its
     * own Save does. An app that has something to ask comes to the front.
     * { saved: [names], stopped: the app that didn't save, or null }
     */
    async saveAll() {
      const saved = new Set();
      // Twice: what one app saves can bring a change into another that was unsaved
      for (let round = 0; round < 2; round++) {
        let any = false;
        for (const t of [...running.values()]) {
          if (t.ended) continue;
          const st = await host.ask(t, `({ dirty: typeof dirty !== 'undefined' && !!dirty, modal: typeof modalOpen === 'function' && !!modalOpen() })`);
          if (!st || !st.dirty) continue;
          if (st.modal || t.dialogs > 0) { bringUp(t.main); return { saved: [...saved], stopped: t.name }; }
          any = true;
          let done = false;
          const p = t.main.webContents.executeJavaScript(`(async () => {
            const a = document.activeElement;             // what is being typed counts too
            if (a && a !== document.body && a.blur) a.blur();
            return !!(await ${t.def.saveFn}(false));
          })()`).catch(err => { console.error(`[host] ${t.name} Save All:`, err && err.message); return false; });
          p.then(() => { done = true; });
          let shown = false;
          while (!done && !t.ended) {
            await new Promise(r => setTimeout(r, 60));
            if (done || shown) continue;
            const q = await host.ask(t, `typeof modalOpen === 'function' && !!modalOpen()`);
            if (!done && (q || t.dialogs > 0)) { shown = true; bringUp(t.main); }
          }
          if (t.ended || !(await p)) return { saved: [...saved], stopped: t.name };
          saved.add(t.name);
        }
        if (!any) break;
        if (!round) await new Promise(r => setTimeout(r, 1200));
      }
      return { saved: [...saved], stopped: null };
    }
  };

  // Have an app ask about its changes (Save / Don't Save / Cancel), as its own
  // Exit does. True when it says it is ready. Kept open = its question has gone
  // and nothing else is happening for about 1.5 seconds.
  async function askToExit(t) {
    let ready = false;
    t.ready = () => { ready = true; };
    try {
      t.main.close();
      let quiet = 0;
      while (!ready && !t.ended) {
        await new Promise(r => setTimeout(r, 150));
        if (ready || t.ended) break;
        const open = await host.ask(t, `typeof modalOpen === 'function' && !!modalOpen()`);
        if (open || t.dialogs > 0) quiet = 0;
        else if (++quiet >= 10) return ready;
      }
      return true;
    } finally { t.ready = null; }
  }

  return host;
};
