'use strict';
/**
 * MiKollection packages: Gather Existing Files (Phase 5b).
 *
 * Copies app files made before into a production's folder, each with what the
 * app keeps beside it, checks every copy, and links the copies to each other.
 * The originals are only ever read.
 *
 *   find(recents, folders)     what there is: recent files, the files they link to, and added folders
 *   plan(paths, intoDir)       what would be copied, what is missing, and MiKostume's scenes to match
 *   run({ paths, scenes, dir }, onProgress)
 *
 * A MiKostume file linked to another version of the MiStage file has other ids
 * for its scenes. They are matched by name (the user checks them on Home) and
 * the ids are replaced in the copy, so every look stays on its scene. MiKostume
 * brings in MiStage's names and order itself when the copy is opened.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const WIN = process.platform === 'win32';
const norm = p => { const r = path.resolve(p); return WIN ? r.toLowerCase() : r; };
const stem = p => path.basename(p, path.extname(p));
const str = v => (v == null ? '' : String(v));
const arr = v => (Array.isArray(v) ? v : []);
const statOf = p => { try { return fs.statSync(p); } catch (_) { return null; } };
const inside = (dir, p) => norm(p).startsWith(norm(dir).replace(/[\\/]+$/, '') + path.sep);

// What each app keeps beside its file. asset: where it puts a picture, sound or script it is given.
const KEEPS = {
  mikast:     { dirs: ['headshots', 'reports', 'backups'], files: ['attendance.json', 'conflicts.json', 'measurements-in.json'], asset: 'headshots' },
  mistage:    { dirs: ['reports', 'share', 'videos'], files: [], asset: null },
  mikue:      { dirs: ['media'], files: [], asset: 'media' },
  mikostume:  { dirs: ['photos', 'reports'], files: [], asset: null },
  mikallbook: { dirs: ['script', 'reports'], files: [], asset: 'script' }
};
const LEFT_OUT = /^(open\.json|desktop\.ini|thumbs\.db|\..*|.*\.tmp)$/i;          // nothing the user would miss
// Folders not looked in when a folder is added
const SKIP = new Set(['node_modules', 'dist', 'build', 'backups', 'headshots', 'media', 'photos', 'reports', 'script', 'share', 'videos', 'claude outputs', 'replaced', 'appdata', '$recycle.bin']);
const KINDS = { choir: 'Choir', showchoir: 'Show Choir', dramatic: 'Dramatic', production: 'Play / Musical' };
const MAX_FOUND = 400, MAX_DIRS = 20000;

module.exports = function createGather({ apps, productions, use }) {
  const list = use.filter(id => KEEPS[id]);                       // this package's apps; a MiKhoral library stays where it is
  const extToApp = {};
  list.forEach(id => apps[id].exts.forEach(x => { extToApp[x] = id; }));
  const appOf = p => extToApp[path.extname(p).slice(1).toLowerCase()] || null;
  const readData = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

  // ── Finding ─────────────────────────────────────────────────────────────
  function linksOf(app, d) {
    const out = [];
    const add = (to, l, id, name) => { if (l && typeof l === 'object' && l.path) { const x = { app: to, path: str(l.path), id: str(l[id]), name: str(l[name]) || stem(str(l.path).split(/[\\/]/).pop()) }; if (!out.some(o => o.app === to && o.id === x.id && o.path === x.path)) out.push(x); } };
    if (app === 'mistage' || app === 'mikostume') arr(d.mikastLinks).forEach(l => add('mikast', l, 'prodId', 'prodName'));
    if (app === 'mikostume') add('mistage', d.mistageLink, 'stageId', 'name');
    if (app === 'mikallbook') add('mikast', d.mikast, 'prodId', 'name');
    return out;
  }
  function look(p) {
    const app = appOf(p), st = app && statOf(p);
    if (!st || !st.isFile()) return null;
    const it = { path: path.resolve(p), app, appName: apps[app].name, name: stem(p), folder: path.dirname(path.resolve(p)), at: st.mtimeMs, id: '', kind: '', links: [], bad: false };
    try {
      const d = readData(p);
      if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('not an app file');
      it.id = str(d.id);
      it.kind = KINDS[d.kind] || '';
      it.links = linksOf(app, d);
    } catch (_) { it.bad = true; }
    return it;
  }
  function walk(dir, found) {
    let dirs = 0;
    (function go(d, depth) {
      if (found.length >= MAX_FOUND || ++dirs > MAX_DIRS) return;
      let es;
      try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
      for (const e of es) {
        const p = path.join(d, e.name);
        if (e.isFile()) { if (appOf(p) && !e.name.startsWith('.')) found.push(p); }
        else if (e.isDirectory() && depth < 7 && !e.name.startsWith('.') && !SKIP.has(e.name.toLowerCase()) && !/^before /i.test(e.name)) go(p, depth + 1);
      }
    })(dir, 0);
  }
  function find(recents, folders) {
    const queue = recents.slice(), seen = new Set(), out = [];
    (folders || []).forEach(f => walk(f, queue));
    while (queue.length && out.length < MAX_FOUND) {
      const p = queue.shift();
      if (typeof p !== 'string' || !path.isAbsolute(p) || seen.has(norm(p))) continue;
      seen.add(norm(p));
      const it = look(p);
      if (!it) continue;
      out.push(it);
      it.links.forEach(l => queue.push(l.path));
    }
    return out.sort((a, b) => list.indexOf(a.app) - list.indexOf(b.app) || b.at - a.at);
  }

  // ── What a file needs ───────────────────────────────────────────────────
  // The places in a file that name a picture, a sound or the script: { path } objects
  function refs(app, d) {
    const ok = x => x && typeof x === 'object' && typeof x.path === 'string' && x.path;
    if (app === 'mikast') return arr(d.people).map(p => p && p.headshot).filter(ok);
    if (app === 'mikue') return [...arr(d.cues), ...arr(d.pads)].map(c => c && c.audio).filter(ok);
    if (app === 'mikallbook') return [d.document && d.document.pdf].filter(ok);
    return [];
  }
  function photoNames(d) {                                        // MiKostume: every "photos/…" it names
    const out = new Set();
    (function go(v) {
      if (typeof v === 'string') { if (/^photos\/[^\\:*?"<>|]+\.(jpe?g|png|webp)$/i.test(v) && !v.includes('..')) out.add(v); }
      else if (v && typeof v === 'object') Object.values(v).forEach(go);
    })([d.looks, d.pieces, d.wear, d.fittings]);
    return [...out];
  }
  function filesIn(dir, rel, out) {
    let es;
    try { es = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch (_) { return out; }
    for (const e of es) {
      const r = path.join(rel, e.name);
      if (e.isDirectory()) filesIn(dir, r, out);
      else if (e.isFile() && !LEFT_OUT.test(e.name)) out.push(r);
    }
    return out;
  }

  // One file with everything that goes along:
  // copies: [{ from, to (relative to the new folder), size }], moved: [[ref path, new relative path]], missing, left
  function needs(p) {
    const app = appOf(p), dir = path.dirname(p), k = KEEPS[app], d = readData(p);
    const copies = new Map(), moved = new Map(), missing = [];
    const put = (from, to) => { const st = statOf(from); if (st && st.isFile()) copies.set(to.toLowerCase(), { from, to, size: st.size }); };
    // Another file of the same app in that folder: only what this one names is surely its own
    let beside = [];
    try { beside = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) {}
    const alone = beside.filter(e => e.isFile() && appOf(e.name) === app).length < 2;
    if (alone) {
      k.dirs.forEach(s => filesIn(dir, s, []).forEach(r => put(path.join(dir, r), r)));
      k.files.forEach(f => put(path.join(dir, f), f));
    }
    for (const r of refs(app, d)) {
      if (moved.has(r.path)) continue;
      const abs = path.isAbsolute(r.path) || /^[a-z]:[\\/]/i.test(r.path);
      const from = abs ? r.path : path.join(dir, ...r.path.split(/[\\/]/));
      const st = statOf(from);
      if (!st || !st.isFile()) { if (!missing.includes(r.path)) missing.push(r.path); continue; }
      const rel = path.relative(dir, from);
      if (inside(dir, from) && k.dirs.includes(rel.split(path.sep)[0].toLowerCase())) { put(from, rel); continue; }
      // Kept somewhere else: it comes into the folder too
      const ext = path.extname(from), base = path.basename(from, ext);
      let to = path.join(k.asset, base + ext);
      for (let i = 2; copies.has(to.toLowerCase()); i++) to = path.join(k.asset, `${base} (${i})${ext}`);
      put(from, to);
      moved.set(r.path, to.split(path.sep).join('/'));
    }
    if (app === 'mikostume') photoNames(d).forEach(r => { const f = path.join(dir, ...r.split('/')); if (statOf(f)) put(f, path.join(...r.split('/'))); else missing.push(r); });
    // Other things in the file's own folder aren't the app's: named, not copied
    const own = alone && path.basename(dir).toLowerCase() === stem(p).toLowerCase();
    const left = own ? beside.map(e => e.name).filter(n => !LEFT_OUT.test(n) && !k.dirs.includes(n.toLowerCase()) && !k.files.includes(n.toLowerCase()) && norm(path.join(dir, n)) !== norm(p)) : [];
    return { app, data: d, copies: [...copies.values()], moved, missing, left, size: statOf(p).size };
  }

  // ── Matching scenes ─────────────────────────────────────────────────────
  const LITTLE = new Set(['the', 'a', 'an', 'of', 'and', 'to']);
  const words = s => str(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’‘`]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const plain = s => words(s).join(' ');
  const main = s => { const w = words(s).filter(x => !LITTLE.has(x)); return new Set(w.length ? w : words(s)); };
  function stageItems(d) {                                        // as MiKostume lists them (plot.js msItems)
    if (d.kind === 'dramatic') return arr(d.acts).flatMap(a => arr(a.scenes).map(x => ({ mid: str(x.id), act: str(a.name) || 'Act', name: str(x.name) || 'Scene' })));
    return arr(d.acts).map(a => ({ mid: str(a.id), act: '', name: str(a.name) || 'Song' }));
  }
  // scenes: [{ id, act, name }], items: [{ mid, act, name }] -> { sceneId: { mid, sure } }
  function match(scenes, items) {
    const out = {}, free = new Set(items);
    const take = (s, it, sure) => { out[s.id] = { mid: it.mid, sure }; free.delete(it); };
    const left = () => scenes.filter(s => !out[s.id]);
    // The same act and name
    for (const s of scenes) { const it = [...free].find(x => plain(x.act) === plain(s.act) && plain(x.name) === plain(s.name)); if (it) take(s, it, true); }
    // The same name. Sure only when no other scene has it ("Scene 1" is in every act).
    for (const s of left()) {
      const it = [...free].find(x => plain(x.name) === plain(s.name));
      if (it) take(s, it, scenes.filter(x => plain(x.name) === plain(s.name)).length === 1 && items.filter(x => plain(x.name) === plain(s.name)).length === 1);
    }
    // Most of the same words: a guess, best first
    const pairs = [];
    for (const s of left()) for (const it of free) {
      const a = main(s.name), b = main(it.name), n = [...a].filter(w => b.has(w)).length;
      const score = n / Math.min(a.size, b.size);
      if (n && score >= 0.6) pairs.push({ s, it, score: score + n / 100 });
    }
    pairs.sort((x, y) => y.score - x.score).forEach(({ s, it }) => { if (!out[s.id] && free.has(it)) take(s, it, false); });
    // One left on each side: likely each other
    if (left().length === 1 && free.size === 1) take(left()[0], [...free][0], false);
    return out;
  }

  // ── The plan ────────────────────────────────────────────────────────────
  function plan(paths, intoDir) {
    const files = [], notes = [], scenes = [];
    const there = intoDir ? productions.scan(intoDir).filter(f => KEEPS[f.app]).map(f => look(f.path)).filter(Boolean) : [];
    const chosen = paths.map(look).filter(Boolean);
    for (const it of chosen) {
      if (it.bad) { files.push({ path: it.path, app: it.app, name: it.name, error: 'This file can’t be read. It is left out.' }); continue; }
      let n;
      try { n = needs(it.path); } catch (err) { files.push({ path: it.path, app: it.app, name: it.name, error: `This file can’t be read (${err.message}). It is left out.` }); continue; }
      files.push({ path: it.path, app: it.app, name: it.name, at: it.at, size: n.size + n.copies.reduce((a, c) => a + c.size, 0), count: n.copies.length, missing: n.missing.map(m => m.split(/[\\/]/).pop()), left: n.left });
      const same = it.id && there.find(x => x.app === it.app && x.id === it.id);
      if (same) notes.push(`${it.appName} “${it.name}”: a version of this file is in the production already. Both will be there.`);
      for (const l of it.links) {
        const all = [...chosen.filter(x => !x.bad), ...there].filter(x => x.app === l.app);
        if (all.some(x => (l.id ? x.id === l.id : norm(x.path) === norm(l.path)))) continue;
        if (l.app === 'mistage' && it.app === 'mikostume') {
          const want = n.data.kind === 'production' ? 'dramatic' : 'showchoir';
          const mine = arr(n.data.scenes).filter(s => s && s.source === 'mistage' && s.mistageId).map(s => ({ id: str(s.id), act: str(s.act), name: str(s.name) }));
          const stages = all.map(x => { try { const d = readData(x.path); return d.kind === want ? { path: x.path, id: x.id, name: x.name, at: x.at, items: stageItems(d) } : null; } catch (_) { return null; } }).filter(Boolean);
          if (stages.length) {
            stages.forEach(s => { s.match = match(mine, s.items); s.score = Object.values(s.match).reduce((a, m) => a + (m.sure ? 3 : 1), 0); });
            stages.sort((a, b) => b.score - a.score || b.at - a.at);
            const looks = {};
            Object.values(n.data.plot || {}).forEach(row => Object.entries(row || {}).forEach(([sid, v]) => { if (v) looks[sid] = (looks[sid] || 0) + 1; }));
            scenes.push({ file: it.path, name: it.name, from: l.name, word: want === 'dramatic' ? 'scene' : 'song', stages, scenes: mine.map(s => ({ ...s, looks: looks[s.id] || 0 })) });
            continue;
          }
        }
        notes.push(`${it.appName} “${it.name}” is linked to ${apps[l.app].name} “${l.name}”, which isn’t in this list. It goes on using that file where it is now.`);
      }
    }
    return { files, notes, scenes, total: files.reduce((a, f) => a + (f.size || 0), 0) };
  }

  // ── Copying ─────────────────────────────────────────────────────────────
  const hashOf = p => new Promise((ok, no) => { const h = crypto.createHash('sha1'); fs.createReadStream(p).on('error', no).on('data', c => h.update(c)).on('end', () => ok(h.digest('hex'))); });
  async function copy(from, to) {
    await fsp.mkdir(path.dirname(to), { recursive: true });
    for (let go = 0; ; go++) {
      await fsp.copyFile(from, to);
      const [a, b] = [await hashOf(from), await hashOf(to)];
      if (a === b) break;
      if (go) throw new Error('the copy didn’t match');
    }
    const st = await fsp.stat(from);
    await fsp.utimes(to, st.atime, st.mtime).catch(() => {});
  }
  const why = err => (err && { ENOSPC: 'the drive is full', EACCES: 'not allowed', EPERM: 'not allowed, or in use', EBUSY: 'in use by another program', ENOENT: 'no longer there' }[err.code]) || (err && err.message) || String(err);

  // pick: { stage: path or '', map: { sceneId: mid or '' } }
  function matchScenes(d, pick) {
    const own = arr(d.scenes).filter(s => s && s.source === 'mistage');
    const typed = s => { s.source = 'typed'; s.mistageId = ''; s.gone = false; };
    if (!pick || !pick.stage) { own.forEach(typed); d.mistageLink = null; return; }
    const st = readData(pick.stage), items = new Set(stageItems(st).map(x => x.mid)), used = new Set();
    for (const s of own) {
      const mid = str((pick.map || {})[s.id]);
      if (items.has(mid) && !used.has(mid)) { used.add(mid); s.mistageId = mid; s.gone = false; } else typed(s);
    }
    // savedAt empty: MiKostume brings in the names, the order and any new scenes when it opens
    d.mistageLink = { path: pick.stage, stageId: str(st.id), name: stem(pick.stage), kind: str(st.kind), savedAt: '', lastSync: '' };
  }

  async function run({ paths, scenes, dir }, onProgress) {
    const report = { done: [], failed: [], missing: [], left: [] };
    const jobs = [];
    for (const p of paths) {
      const label = `${apps[appOf(p)].name} “${stem(p)}”`;
      try { jobs.push({ p, label, n: needs(p) }); } catch (err) { report.failed.push(`${label}: ${why(err)}`); }
    }
    const total = jobs.reduce((a, j) => a + j.n.size + j.n.copies.reduce((x, c) => x + c.size, 0), 0);
    try {
      const s = await fsp.statfs(dir), free = s.bavail * s.bsize;
      if (free < total * 1.02) return { error: `There isn’t enough room there: ${Math.ceil(total / 1048576)} MB are needed and ${Math.floor(free / 1048576)} MB are free.` };
    } catch (_) {}
    let sofar = 0;
    const step = (size, name) => { sofar += size; onProgress({ part: total ? Math.min(1, sofar / total) : 1, name }); };
    const made = [];
    for (const { p, label, n } of jobs) {
      const home = path.join(dir, apps[n.app].name);
      let base = stem(p);
      for (let i = 2; fs.existsSync(path.join(home, base)); i++) base = `${stem(p)} ${i}`;
      const to = path.join(home, base), file = path.join(to, base + path.extname(p).toLowerCase());
      onProgress({ part: total ? sofar / total : 0, name: label });
      try {
        await fsp.mkdir(to, { recursive: true });
        // What goes along first; the app's file last, so there is never one without its things
        const lost = [];
        for (const c of n.copies) {
          try { await copy(c.from, path.join(to, c.to)); } catch (err) { if (err && err.code === 'ENOSPC') throw err; lost.push(`${c.to} (${why(err)})`); }
          step(c.size, label);
        }
        const pick = n.app === 'mikostume' && scenes ? scenes[p] : undefined;
        if (n.moved.size || pick) {
          refs(n.app, n.data).forEach(r => { if (n.moved.has(r.path)) r.path = n.moved.get(r.path); });
          if (pick) matchScenes(n.data, pick);
          await fsp.writeFile(file, JSON.stringify(n.data, null, 2), 'utf8');
          const st = await fsp.stat(p);
          await fsp.utimes(file, st.atime, st.mtime).catch(() => {});
        } else await copy(p, file);
        step(n.size, label);
        made.push({ from: p, file, app: n.app, label });
        report.done.push({ app: n.app, name: base, count: n.copies.length - lost.length });
        if (n.missing.length) report.missing.push(...n.missing.map(m => `${label}: ${m.split(/[\\/]/).pop()}`));
        if (lost.length) report.failed.push(...lost.map(x => `${label}: ${x}`));
        if (n.left.length) report.left.push(`${label}: ${n.left.join(', ')}`);
      } catch (err) {
        await fsp.rm(to, { recursive: true, force: true }).catch(() => {});       // only the folder made just now
        report.failed.push(`${label}: ${why(err)}`);
        if (err && err.code === 'ENOSPC') break;
      }
    }
    // Written into the copies too, so an app opened on its own doesn't go to the originals
    for (const m of made) {
      try {
        const d = readData(m.file);
        // The MiStage file chosen for the scenes: its copy
        if (d.mistageLink && m.app === 'mikostume') { const s = made.find(x => norm(x.from) === norm(str(d.mistageLink.path))); if (s) { d.mistageLink.path = s.file; d.mistageLink.name = stem(s.file); } }
        const before = JSON.stringify(readData(m.file));
        productions.fixLinks(m.app, d, m.file);
        if (JSON.stringify(d) === before) continue;
        const st = await fsp.stat(m.file), tmp = m.file + '.tmp';
        await fsp.writeFile(tmp, JSON.stringify(d, null, 2), 'utf8');
        await fsp.rename(tmp, m.file);
        await fsp.utimes(m.file, st.atime, st.mtime).catch(() => {});
      } catch (err) { report.failed.push(`${m.label}: its links (${why(err)})`); }
    }
    return report;
  }

  return { find, plan, run, match, apps: list, tools: { copy, hashOf, why } };
};
