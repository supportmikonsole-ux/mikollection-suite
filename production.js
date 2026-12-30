'use strict';
/**
 * MiKollection packages: a production's folder (a school year's, in Choirs).
 *
 *   Merry Ol Missouri 2026\
 *      Merry Ol Missouri 2026.mikollection      the file to open
 *      MiKast\<name>\<name>.mikast              each app's own files, in the
 *      MiStage\<name>\<name>.mistage            folders the apps make themselves
 *      ...
 *
 * The .mikollection file only marks the folder and says what it is. The app
 * files are found by looking in the folder each time, so one that is added,
 * renamed or copied in by hand is never missed and there is no list to go out
 * of date. Which of an app's files was used last is remembered on this computer
 * (production-settings.json), not in the folder, so two computers sharing the
 * folder don't write over each other.
 *
 * fixLinks(): the apps keep full paths to each other's files. When a file from
 * a production's folder is read, its links are pointed at that same folder's
 * files, matched by id. A copied folder therefore never goes on reading the
 * original's files. Links to anything that isn't in the folder are left alone.
 *
 * A MiKhoral library goes on from year to year, so it isn't kept in a school
 * year's folder. The .mikollection file names the one the year uses, and each
 * computer remembers where it has it.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const EXT = 'mikollection';
const VERSION = 1;
// Folders beside an app's file where it keeps its own things: not looked in (MiKast's backups are .mikast files)
const SKIP = new Set(['backups', 'headshots', 'media', 'photos', 'reports', 'script', 'share', 'videos', 'programs', 'scores', 'recordings', 'part tracks', 'node_modules']);
const MAX_DEPTH = 4;
const MAX_RECENT = 10;

const WIN = process.platform === 'win32';
const norm = p => { const r = path.resolve(p); return WIN ? r.toLowerCase() : r; };
const stem = p => path.basename(p, path.extname(p));
const isInside = (dir, p) => norm(p).startsWith(norm(dir).replace(/[\\/]+$/, '') + path.sep);
const isFile = p => { try { return fs.statSync(p).isFile(); } catch (_) { return false; } };
function cleanName(s) {
  const n = String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/[. ]+$/, '').trim();
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n) ? n + ' -' : n;
}
function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, file); }
  catch (err) { try { fs.unlinkSync(tmp); } catch (_) {} throw err; }
}

// apps: every app in packages/apps.json, not only this package's: a folder may hold files from both
module.exports = function createProductions({ apps, settingsFile, askName, outside }) {
  const extToApp = {};
  Object.keys(apps).forEach(id => apps[id].exts.forEach(x => { extToApp[x] = id; }));
  let current = null;                        // { file, dir, name, id, kind }

  function settings() {
    let s = null;
    try { s = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch (_) {}
    if (!s || typeof s !== 'object') s = {};
    return { recents: Array.isArray(s.recents) ? s.recents.filter(p => typeof p === 'string') : [], last: s.last && typeof s.last === 'object' ? s.last : {},
      libraries: s.libraries && typeof s.libraries === 'object' ? s.libraries : {},
      computer: typeof s.computer === 'string' ? s.computer : '', copyPlace: typeof s.copyPlace === 'string' ? s.copyPlace : '' };
  }
  function keep(s) {
    try { fs.mkdirSync(path.dirname(settingsFile), { recursive: true }); writeAtomic(settingsFile, JSON.stringify(s, null, 2)); }
    catch (err) { console.error('[production] settings:', err.message); }
  }

  // ── Reading ─────────────────────────────────────────────────────────────
  function read(file) {
    file = path.resolve(String(file || ''));
    let d;
    try { d = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
    catch (err) {
      return { error: err.code === 'ENOENT' ? `“${stem(file)}” is no longer there. It may have been moved, or its drive may not be connected.` : `“${stem(file)}” could not be read: ${err.message}` };
    }
    if (!d || d.format !== 'mikollection') return { error: `“${path.basename(file)}” isn’t a MiKollection production.` };
    if (Number(d.version) > VERSION) return { error: `“${stem(file)}” was made by a newer MiKollection. Update this one to open it.` };
    return { file, dir: path.dirname(file), name: stem(file), id: String(d.id || ''), kind: d.kind === 'choirs' ? 'choirs' : 'theatre' };
  }
  function markerIn(dir) {
    try { return fs.readdirSync(dir).filter(f => path.extname(f).toLowerCase() === '.' + EXT && isFile(path.join(dir, f))).sort()[0] || null; } catch (_) { return null; }
  }
  // The production folder a file or folder is in, or null
  function rootOf(p) {
    let d = path.resolve(p);
    for (let i = 0; i <= MAX_DEPTH + 1; i++) {
      if (markerIn(d)) return d;
      const up = path.dirname(d);
      if (up === d) return null;
      d = up;
    }
    return null;
  }

  // Every app file in the folder: [{ app, path, name, at }]
  function scan(dir) {
    const out = [];
    (function look(d, depth) {
      let list;
      try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
      if (depth && list.some(e => e.isFile() && path.extname(e.name).toLowerCase() === '.' + EXT)) return;    // another production's folder
      const appHere = list.some(e => e.isFile() && extToApp[path.extname(e.name).slice(1).toLowerCase()]);
      for (const e of list) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) {
          if (!depth && e.name.toLowerCase() === 'replaced') continue;         // what Bring Back Changes put aside (copies.js)
          if (depth < MAX_DEPTH && !e.name.startsWith('.') && !(appHere && SKIP.has(e.name.toLowerCase()))) look(p, depth + 1);
          continue;
        }
        const app = extToApp[path.extname(e.name).slice(1).toLowerCase()];
        if (!app || e.name.startsWith('.')) continue;
        try { out.push({ app, path: p, name: stem(e.name), at: fs.statSync(p).mtimeMs }); } catch (_) {}
      }
    })(dir, 0);
    // A synced drive that got two versions keeps the second beside the first, with the computer's name
    // added ("Show-DELL.mikast") or a number: listed, and never opened by itself
    for (const f of out) {
      f.dup = out.some(o => o !== f && o.app === f.app && path.dirname(o.path) === path.dirname(f.path) && f.name.length > o.name.length &&
        f.name.startsWith(o.name) && /^(-[^ ].*| ?\(.+\))$/.test(f.name.slice(o.name.length)));
    }
    return out.sort((a, b) => b.at - a.at || a.path.localeCompare(b.path));
  }

  // The one used last on this computer, or the one saved last
  function pickFrom(files, dir) {
    if (files.some(f => !f.dup)) files = files.filter(f => !f.dup);
    if (files.length < 2) return files[0] || null;
    const l = (settings().last[norm(dir)] || {})[files[0].app];
    return (l && files.find(f => norm(path.join(dir, l)) === norm(f.path))) || files[0];
  }

  const ids = new Map();                     // path -> { sig, id }: the big files aren't read again for nothing
  function idOf(p) {
    try {
      const st = fs.statSync(p), sig = st.mtimeMs + ':' + st.size, had = ids.get(p);
      if (had && had.sig === sig) return had.id;
      const id = String(JSON.parse(fs.readFileSync(p, 'utf8')).id || '');
      ids.set(p, { sig, id });
      return id;
    } catch (_) { return ''; }
  }

  // ── Links ───────────────────────────────────────────────────────────────
  // data: an app's file as just read. Changed in place; returns how many links were pointed somewhere else.
  function fixLinks(app, data, file) {
    if (!data || typeof data !== 'object' || !file) return 0;
    const links = [];                        // [app it goes to, the link, the id it names]
    const add = (to, l, id) => { if (l && typeof l === 'object' && typeof l.path === 'string' && l.path) links.push([to, l, String(l[id] || '')]); };
    const arr = x => (Array.isArray(x) ? x : []);
    if (app === 'mistage') { arr(data.mikastLinks).forEach(l => add('mikast', l, 'prodId')); arr(data.performances).forEach(p => p && add('mikhoral', p.mikhoral, 'libraryId')); }
    if (app === 'mikostume') { arr(data.mikastLinks).forEach(l => add('mikast', l, 'prodId')); add('mistage', data.mistageLink, 'stageId'); }
    if (app === 'mikhoral') arr(data.mikastLinks).forEach(l => add('mikast', l, 'prodId'));
    if (app === 'mikallbook') { add('mikast', data.mikast, 'prodId'); add('mikhoral', data.mikhoral, 'libraryId'); }
    // The school year's library is outside its folder, and still follows it
    const lib = app === 'mikhoral' && current ? libraryOf(current.dir) : null;
    const dir = rootOf(path.dirname(file)) || (lib && lib.path && norm(lib.path) === norm(file) ? current.dir : null);
    if (!dir) return 0;
    let n = ownPaths(app, data, file);
    if (!links.length) return n;
    const files = scan(dir);
    const casts = new Set();
    for (const [to, l, id] of links) {
      const linkName = l.path.split(/[\\/]/).pop().toLowerCase();        // it may be another system's path
      const mine = files.filter(f => f.app === to && !f.dup);
      // By id. A link from before it had one: by its file name.
      const fits = id ? mine.filter(f => idOf(f.path) === id) : mine.filter(f => path.basename(f.path).toLowerCase() === linkName);
      if (to === 'mikhoral' && !fits.length) { const y = libraryOf(dir); if (y && y.path && id && y.id === id) fits.push({ app: to, path: y.path }); }
      if (to === 'mikast') { const f = fits.find(x => norm(x.path) === norm(l.path)); if (f) casts.add(f.path); }
      if (!fits.length || fits.some(f => norm(f.path) === norm(l.path))) continue;
      // A Save As keeps the id, so two files can fit: the one with the link's file name, then the one in use
      const best = fits.find(f => path.basename(f.path).toLowerCase() === linkName) || pickFrom(fits, dir);
      l.path = best.path;
      if (to === 'mikast') casts.add(best.path);
      if (typeof l.rel === 'string') l.rel = path.relative(path.dirname(file), best.path).split(path.sep).join('/');
      n++;
    }
    // MiKostume also remembers where each MiKast headshot is
    if (app === 'mikostume' && casts.size) for (const p of arr(data.people)) {
      const m = p && typeof p.mikastShot === 'string' ? /[\\/](headshots[\\/].+)$/i.exec(p.mikastShot) : null;
      if (!m || isInside(dir, p.mikastShot)) continue;
      const at = [...casts].map(c => path.join(path.dirname(c), ...m[1].split(/[\\/]/))).find(isFile);
      if (at) { p.mikastShot = at; n++; }
    }
    return n;
  }
  // MiStage: the Share PDFs in its own share folder
  function ownPaths(app, data, file) {
    if (app !== 'mistage') return 0;
    const home = path.dirname(file);
    let n = 0;
    const all = [...(Array.isArray(data.performances) ? data.performances : []).map(p => p && p.share), ...Object.values(data.blockShare && typeof data.blockShare === 'object' ? data.blockShare : {})];
    for (const s of all) {
      const m = s && typeof s === 'object' && typeof s.path === 'string' ? /[\\/](share[\\/][^\\/]+)$/i.exec(s.path) : null;
      if (!m) continue;
      const at = path.join(home, ...m[1].split(/[\\/]/));
      if (norm(at) !== norm(s.path) && isFile(at)) { s.path = at; n++; }
    }
    return n;
  }

  // ── A school year's MiKhoral library ────────────────────────────────────
  function readMarker(dir) {
    const m = markerIn(dir);
    if (!m) return null;
    try { const d = JSON.parse(fs.readFileSync(path.join(dir, m), 'utf8').replace(/^\uFEFF/, '')); return d && typeof d === 'object' ? { file: path.join(dir, m), d } : null; } catch (_) { return null; }
  }
  // { id, name, path }; path is '' when it can't be found on this computer. Null: none chosen.
  function libraryOf(dir) {
    const m = readMarker(dir), l = m && m.d.library;
    if (!l || typeof l !== 'object' || !l.id) return null;
    const id = String(l.id), here = settings().libraries[id];
    const at = [here, l.path, typeof l.rel === 'string' && l.rel ? path.resolve(dir, l.rel) : '']
      .find(p => typeof p === 'string' && p && path.isAbsolute(p) && isFile(p) && idOf(p) === id);
    return { id, name: at ? stem(at) : String(l.name || 'MiKhoral library'), path: at || '' };
  }

  // ── The open production ─────────────────────────────────────────────────
  const api = {
    EXT, read, rootOf, scan, pickFrom, fixLinks, cleanName, idOf,
    markerData: readMarker,                  // { file, d } of a folder's .mikollection, or null
    patchMarker(dir, change) {
      const m = readMarker(dir);
      if (!m) return false;
      change(m.d);
      try { writeAtomic(m.file, JSON.stringify(m.d, null, 2)); return true; } catch (err) { console.error('[production] marker:', err.message); return false; }
    },
    // This computer, for the notes in a shared folder (open-notes.js)
    computer() {
      const s = settings();
      if (!s.computer) { s.computer = crypto.randomUUID(); keep(s); }
      return s.computer;
    },
    markerOf: dir => { const m = markerIn(dir); return m ? path.join(dir, m) : null; },
    get current() { return current; },
    set(p) {
      current = p;
      if (!p) return;
      const s = settings();
      s.recents = [p.file, ...s.recents.filter(x => norm(x) !== norm(p.file))].slice(0, MAX_RECENT);
      keep(s);
    },
    recents: () => settings().recents.filter(isFile).map(p => ({ path: p, name: stem(p), folder: path.dirname(path.dirname(p)), at: fs.statSync(p).mtimeMs })),
    lastPlace: () => { const r = settings().recents.find(p => { try { return fs.statSync(path.dirname(path.dirname(p))).isDirectory(); } catch (_) { return false; } }); return r ? path.dirname(path.dirname(r)) : null; },

    // chosen: the path from the Save window. A folder is made for it, as the apps do.
    create(chosen, kind) {
      const base = cleanName(path.extname(chosen).toLowerCase() === '.' + EXT ? stem(chosen) : path.basename(chosen));
      if (!base) return { error: 'Type a name for it.' };
      const at = path.dirname(path.resolve(chosen));
      const dir = path.join(at, base);
      if (rootOf(at)) return { error: 'That place is inside another production’s folder. Choose a place outside it.' };
      let there = null;
      try { there = fs.readdirSync(dir); } catch (err) { if (err.code !== 'ENOENT') return { error: `“${base}” can’t be used there: ${err.message}` }; }
      if (there && there.length) return { error: markerIn(dir) ? `“${base}” is already there. Use Open… to open it.` : `There is already a folder named “${base}” there with something in it. Choose another name or place.` };
      const file = path.join(dir, base + '.' + EXT);
      try {
        fs.mkdirSync(dir, { recursive: true });
        writeAtomic(file, JSON.stringify({ format: 'mikollection', version: VERSION, id: crypto.randomUUID(), kind, created: new Date().toISOString() }, null, 2));
      } catch (err) { return { error: `Could not make the folder: ${err.message}` }; }
      return read(file);
    },

    there: () => !!current && isFile(current.file),
    files: () => (current ? scan(current.dir) : []),
    fileFor: (app, files) => (current ? pickFrom((files || api.files()).filter(f => f.app === app), current.dir) : null),
    owns: p => !!current && isInside(current.dir, p),

    library: () => (current ? libraryOf(current.dir) : null),
    // The library this school year uses. Returns { error } or { ok }.
    setLibrary(file) {
      const m = current && readMarker(current.dir), id = idOf(file);
      if (!m) return { error: 'The folder can’t be reached.' };
      if (!id) return { error: `“${stem(file)}” isn’t a MiKhoral library, or it can’t be read.` };
      const s = settings();
      s.libraries[id] = path.resolve(file);
      keep(s);
      const rel = path.relative(current.dir, file);
      const was = m.d.library && typeof m.d.library === 'object' ? m.d.library : {};
      if (was.id === id) return { ok: true };             // the same one, found again: the folder isn't touched
      m.d.library = { id, name: stem(file), path: path.resolve(file), rel: path.isAbsolute(rel) ? '' : rel.split(path.sep).join('/') };
      try { writeAtomic(m.file, JSON.stringify(m.d, null, 2)); } catch (err) { return { error: `Could not write to the folder: ${err.message}` }; }
      return { ok: true };
    },

    copyPlace(p) { const s = settings(); if (p) { s.copyPlace = p; keep(s); } return s.copyPlace; },

    // An app opened or saved this file
    used(app, p) {
      if (!current || !isInside(current.dir, p)) return;
      const s = settings(), key = norm(current.dir), rel = path.relative(current.dir, p);
      const mine = s.last[key] || {};
      if (mine[app] === rel) return;
      mine[app] = rel;
      delete s.last[key];
      s.last[key] = mine;
      const keys = Object.keys(s.last);
      keys.slice(0, Math.max(0, keys.length - 50)).forEach(k => { delete s.last[k]; });
      keep(s);
    },

    // The first Save of a new file: { path } = there, without asking; { ask } = the Save window starts there; null = as the app does
    firstSave(app, name) {
      if (!api.there() || (outside || []).includes(app)) return null;
      const home = path.join(current.dir, apps[app].name);
      const typed = cleanName(name);
      const own = typed && !/^untitled/i.test(typed) ? typed : '';
      const ext = '.' + apps[app].exts[0];
      if ((askName || []).includes(app) || api.fileFor(app)) return { ask: path.join(home, (own || current.name) + ext), dir: home };
      const base = own || current.name;
      for (let i = 1; ; i++) {
        const b = i === 1 ? base : `${base} ${i}`;
        const dir = path.join(home, b);
        if (!fs.existsSync(path.join(dir, b + ext))) return { path: path.join(dir, b + ext) };
      }
    }
  };
  return api;
};
