'use strict';
/**
 * MiKollection packages: settings from the separate apps.
 *
 * The first time, a package takes over what each separate app remembered on
 * this computer. The separate apps' own folders are only read.
 *
 *   settings()   when the package starts: recent files, folders last used, and
 *                the rest of the app's settings file
 *   prefs(id)    just before an app first opens: how its screens were set up
 *                (its page's localStorage). The separate app must be closed.
 *
 * Anything already set in the package stays. carried.json says what is done.
 * Not taken: whether a phone has got through to the app (Windows allows that
 * program by program) and an unfinished MiKallbook session.
 */
const { BrowserWindow, session } = require('electron');
const fs = require('fs');
const path = require('path');

const RECENTS = 8;                                         // as in every app
const LEAVE = [/^mikast\.signin\.reached$/, /^micallbook\.net\.reached$/, /^micallbook\.session\./];

module.exports = function carryOver({ appData, userData, apps }) {
  const doneFile = path.join(userData, 'carried.json');
  const tmpRoot = path.join(userData, 'carry-tmp');
  const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const read = p => { try { return obj(JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))); } catch (_) { return null; } };
  const write = (p, data) => {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p + '.tmp', JSON.stringify(data, null, 2));
    fs.renameSync(p + '.tmp', p);
  };
  const done = read(doneFile) || {};
  const mark = (id, what) => {
    done[id] = Object.assign({}, done[id], { [what]: new Date().toISOString() });
    try { write(doneFile, done); } catch (err) { console.error('[carry-over]', err); }
  };
  const samePath = p => (process.platform === 'win32' ? String(p).toLowerCase() : String(p));

  function merge(old, mine) {
    const out = Object.assign({}, old, mine);
    if (old.dirs || mine.dirs) out.dirs = Object.assign({}, obj(old.dirs), obj(mine.dirs));
    const seen = new Set(), recents = [];
    for (const r of [].concat(Array.isArray(mine.recents) ? mine.recents : [], Array.isArray(old.recents) ? old.recents : [])) {
      if (!r || typeof r.path !== 'string' || seen.has(samePath(r.path))) continue;
      seen.add(samePath(r.path));
      recents.push(r);
    }
    if (recents.length) out.recents = recents.slice(0, RECENTS);
    return out;
  }

  // Before anything opens. Returns the names of the apps something came from.
  function settings() {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}      // from the last start
    const names = [];
    for (const [id, def] of Object.entries(apps)) {
      if (obj(done[id]).settings) continue;
      const old = read(path.join(appData, id, def.settings));
      if (!old) continue;                                  // not used on this computer (yet): look again next time
      const to = path.join(userData, 'apps', id, def.settings);
      try {
        write(to, merge(old, read(to) || {}));
        mark(id, 'settings');
        names.push(def.name);
      } catch (err) { console.error(`[carry-over] ${def.name} settings:`, err); }
    }
    return names;
  }

  const oldStore = id => path.join(appData, id, 'Local Storage');
  const prefsWaiting = id => !obj(done[id]).prefs && fs.existsSync(path.join(oldStore(id), 'leveldb'));

  // Run something in a hidden page that sees the localStorage of `ses`
  async function inPage(ses, code) {
    const w = new BrowserWindow({ show: false, width: 200, height: 120, webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    try {
      await w.loadFile(path.join(__dirname, 'blank.html'));
      return await w.webContents.executeJavaScript(code);
    } finally { if (!w.isDestroyed()) w.destroy(); }
  }

  async function takePrefs(id) {
    // A copy is read, so the separate app's own folder is never opened
    const tmp = path.join(tmpRoot, id + '-' + Date.now());
    const from = path.join(oldStore(id), 'leveldb'), to = path.join(tmp, 'Local Storage', 'leveldb');
    fs.mkdirSync(to, { recursive: true });
    for (const f of fs.readdirSync(from)) if (f !== 'LOCK') fs.copyFileSync(path.join(from, f), path.join(to, f));
    const all = await inPage(session.fromPath(tmp), 'Object.entries(localStorage)');
    const take = all.filter(([k]) => !LEAVE.some(rx => rx.test(k)));
    if (take.length) {
      const ses = session.fromPartition('persist:' + id);
      await inPage(ses, `(${JSON.stringify(take)}).forEach(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }); void 0;`);
      ses.flushStorageData();
    }
    mark(id, 'prefs');
  }
  // Never keeps an app from opening: on any trouble it is tried again next time
  async function prefs(id) {
    if (!prefsWaiting(id)) return;
    let timer;
    try {
      await Promise.race([takePrefs(id), new Promise((_, no) => { timer = setTimeout(() => no(new Error('took too long')), 8000); })]);
    } catch (err) { console.error(`[carry-over] ${apps[id].name} preferences:`, err); } finally { clearTimeout(timer); }
  }

  return { settings, prefs, prefsWaiting };
};
