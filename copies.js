'use strict';
/**
 * MiKollection packages: a production on another computer (Phase 5d).
 *
 *   copyTo()    Copy for Another Computer: the whole folder, or without private details
 *   operator(), copyOperator()   Copy for an Operator: only the files a department runs from
 *   compare()   Bring Back Changes: what a returned copy has that is different
 *   bring()     takes the chosen apps' files; what they replace goes into Replaced\
 *
 * The .mikollection file of a copy says where it came from and how everything
 * was at that moment:
 *   place   an id for this folder ('' for the one the user made)
 *   chain   the copies it came through: [{ at, from (place), private, units }]
 *   seen    what was brought back before: { place: { unit: state } }
 *
 * A unit is one app file with what the app keeps beside it, named by its path in
 * the folder. Its state leaves out what changes without anybody changing the
 * show: when it was saved, where linked files are, reports and backups.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const REPLACED = 'Replaced';
const INCOMING = '.incoming';
const JUNK = /^(open\.json|desktop\.ini|thumbs\.db|\.ds_store|\._.*|.*\.tmp)$/i;
// What counts as a change, beside the app's own file: not reports, backups, or things the app doesn't know
const STATE = {
  mikast: /^(headshots\/|(attendance|conflicts)\.json$)/i, mistage: /^(share|videos)\//i, mikue: /^media\//i, mikostume: /^photos\//i,
  mikallbook: /^script\//i, mikhoral: /^(programs|scores|recordings|part tracks|program art)\//i
};
// Kept inside a file, but not a change anybody made to the show
const ASIDE = new Set(['savedAt', 'lastSync', 'syncedAt', 'rel', 'mikastShot', 'measBase', 'measPending', 'measFrom', 'measFromMk']);
// What a private copy takes along, by app. Everything else is left out and named.
const MIC_NAMES = 'mic-names.json';       // in an operator's copy: who wears each mic, and nothing else from MiKast
const SHARED = { mikast: [], mistage: ['share', 'videos'], mikue: ['media'], mikostume: ['photos'], mikallbook: ['script'] };

const arr = v => (Array.isArray(v) ? v : []);
const str = v => (v == null ? '' : String(v));
const sha = s => crypto.createHash('sha1').update(s).digest('hex');
const slash = p => p.split(path.sep).join('/');
const nfc = s => s.normalize('NFC');
const isAbs = p => typeof p === 'string' && (path.isAbsolute(p) || /^([a-z]:)?[\\/]/i.test(p));
const statOf = p => { try { return fs.statSync(p); } catch (_) { return null; } };

module.exports = function createCopies({ apps, productions, tools }) {
  const { copy, hashOf, why } = tools;
  const readDoc = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

  function filesIn(dir, out = [], rel = '') {
    let es;
    try { es = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch (_) { return out; }
    for (const e of es) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (JUNK.test(e.name)) continue;
      if (e.isDirectory()) { if (!e.name.startsWith('.') && (rel || e.name !== REPLACED)) filesIn(dir, out, r); }
      else if (e.isFile()) out.push(r);
    }
    return out;
  }

  // ── Units and their states ──────────────────────────────────────────────
  // [{ key, app, name, path, dir, at, files: [paths from dir, the app's file not among them] }]
  function units(root) {
    const list = productions.scan(root), taken = new Set();
    return list.map(f => {
      const dir = path.dirname(f.path), first = !taken.has(dir) && dir !== root && !f.dup;
      if (first) taken.add(dir);
      const names = new Set(list.filter(x => path.dirname(x.path) === dir).map(x => path.basename(x.path)));
      return { key: nfc(slash(path.relative(root, f.path))), app: f.app, name: f.name, path: f.path, dir, at: f.at, dup: !!f.dup,
        files: first ? filesIn(dir).filter(r => !names.has(r)) : [] };
    });
  }
  // The file's meaning: without save times and the places of linked files
  function meaning(v) {
    if (Array.isArray(v)) return v.map(meaning);
    if (!v || typeof v !== 'object') return v;
    const out = {};
    for (const k of Object.keys(v).sort()) {
      if (ASIDE.has(k)) continue;
      if (k === 'path' && isAbs(v[k])) continue;
      out[k] = meaning(v[k]);
    }
    return out;
  }
  async function stateOf(u, doc) {
    const files = {};
    for (const r of u.files) if (STATE[u.app].test(r)) files[nfc(r)] = await hashOf(path.join(u.dir, r));
    return { state: sha(JSON.stringify([meaning(doc || readDoc(u.path)), Object.keys(files).sort().map(k => [k, files[k]])])), files: Object.keys(files) };
  }
  // MiKast's measurements, so MiKostume can tell later which of the two changed one
  function measOf(doc) {
    const out = {};
    arr(doc.people).forEach(p => { if (p && p.id && p.meas && Object.keys(p.meas).length) out[p.id] = p.meas; });
    return { prod: str(doc.id), people: out };
  }

  // ── Without private details ─────────────────────────────────────────────
  function strip(app, doc) {
    if (app === 'mikast') {
      const used = new Set();
      const number = () => { let n; do n = String(crypto.randomInt(10000, 100000)); while (used.has(n)); used.add(n); return n; };
      // A made-up number each: MiKast replaces a missing one and says so
      arr(doc.people).forEach(p => { if (p && typeof p === 'object') Object.assign(p, { phone: '', email: '', notes: '', headshot: null, number: number() }); });
    }
    // Reports name who was absent, late or hurt
    if (app === 'mikallbook') doc.reports = [];
    return doc;
  }
  // Every phone number, email and sign-in number of the original, looked for in the finished copy
  function leaks(root, casts) {
    const plain = s => str(s).toLowerCase();
    const mails = new Set(), phones = new Set(), numbers = new Set();
    casts.forEach(d => arr(d.people).forEach(p => {
      if (!p) return;
      str(p.email).split(/[\s,;]+/).forEach(m => { if (m.includes('@')) mails.add(plain(m)); });
      const t = str(p.phone).replace(/\D/g, ''); if (t.length >= 7) phones.add(t.slice(-10));
      if (/^\d{5,}$/.test(str(p.number))) numbers.add(str(p.number));
    }));
    const found = new Set();
    for (const u of units(root)) {
      let doc;
      try { doc = readDoc(u.path); } catch (_) { continue; }
      (function look(v, key) {
        if (typeof v === 'string') {
          const low = plain(v), digits = v.replace(/\D/g, '');
          if ([...mails].some(m => low.includes(m)) || (digits.length >= 7 && [...phones].some(p => digits.includes(p)))) found.add(u);
          else if (key !== 'number' && (v.match(/\b\d{5,}\b/g) || []).some(n => numbers.has(n)) && !/(id|at|date|path|file|hash|sig|url)$/i.test(key)) found.add(u);
        } else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => look(x, Array.isArray(v) ? key : k));
      })(doc, '');
    }
    return [...found].map(u => `${apps[u.app].name} “${u.name}”`);
  }

  // ── Copy for Another Computer ───────────────────────────────────────────
  function planOf(root, priv) {
    const us = units(root), out = [], left = [];
    if (!priv) {
      const docs = new Map(us.map(u => [u.key, u]));
      filesIn(root).forEach(r => { if (path.extname(r).toLowerCase() !== '.' + productions.EXT || r.includes('/')) out.push({ rel: r, unit: docs.get(nfc(r)) || null }); });
      return { list: out, left, units: us };
    }
    const in_ = new Set();
    for (const u of us) {
      const base = slash(path.relative(root, u.dir));
      const at = r => (base ? base + '/' + r : r);
      in_.add(nfc(at(path.basename(u.path))));
      if (!SHARED[u.app] || u.dup) { left.push(at(path.basename(u.path))); u.out = true; continue; }
      out.push({ rel: at(path.basename(u.path)), unit: u });
      u.files = u.files.filter(r => {
        in_.add(nfc(at(r)));
        const top = r.split('/')[0].toLowerCase();
        if (SHARED[u.app].includes(top) && r.includes('/')) { out.push({ rel: at(r), unit: null }); return true; }
        // Reports, attendance and the like are what this choice is about; anything else is said
        if (!/^(reports|backups|headshots)\//i.test(r) && !/^(attendance|conflicts|measurements-in)[^/]*\.json$/i.test(r)) left.push(at(r));
        return false;
      });
    }
    filesIn(root).forEach(r => { if (!in_.has(nfc(r)) && path.extname(r).toLowerCase() !== '.' + productions.EXT) left.push(r); });
    return { list: out, left, units: us.filter(u => !u.out) };
  }
  const sizeOf = (root, plan) => plan.list.reduce((a, x) => a + ((statOf(path.join(root, x.rel)) || {}).size || 0), 0);
  const sizes = root => ({ all: sizeOf(root, planOf(root, false)), private: sizeOf(root, planOf(root, true)) });

  function badPlace(place) {
    if (!statOf(place) || !statOf(place).isDirectory()) return 'That place can’t be reached.';
    return productions.rootOf(place) ? 'That place is inside a production’s folder. Choose a place outside it.' : '';
  }
  async function noRoom(place, total) {
    try {
      const s = await fsp.statfs(place), free = s.bavail * s.bsize;
      if (free < total * 1.02) return `There isn’t enough room there: ${Math.ceil(total / 1048576)} MB are needed and ${Math.floor(free / 1048576)} MB are free.`;
    } catch (_) {}
    return '';
  }
  function freeName(place, name) {
    let to = path.join(place, name);
    for (let i = 2; fs.existsSync(to); i++) to = path.join(place, `${name} (${i})`);
    return to;
  }
  async function copyTo(root, place, priv, onProgress) {
    const m = productions.markerData(root);
    if (!m) return { error: 'The production’s folder can’t be reached.' };
    const bad = badPlace(place);
    if (bad) return { error: bad };
    const plan = planOf(root, priv), total = sizeOf(root, plan);
    const full = await noRoom(place, total);
    if (full) return { error: full };
    const to = freeName(place, path.basename(m.file, path.extname(m.file)));
    const entry = { at: new Date().toISOString(), from: str(m.d.place), private: !!priv, units: {} };
    const casts = [];
    let sofar = 0;
    try {
      await fsp.mkdir(to, { recursive: true });
      for (const x of plan.list) {
        const from = path.join(root, x.rel), size = (statOf(from) || {}).size || 0;
        onProgress({ part: total ? Math.min(1, sofar / total) : 1, name: x.rel });
        if (x.unit) {
          // How it is now, from the same reading that is written
          const text = await fsp.readFile(from, 'utf8');
          let doc = null;
          try { doc = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (_) {}
          if (doc) {
            const src = await stateOf(x.unit, doc);
            const e = entry.units[x.unit.key] = { src: src.state, dst: src.state, files: src.files };
            if (x.unit.app === 'mikast') { e.meas = measOf(doc); casts.push(JSON.parse(text.replace(/^\uFEFF/, ''))); }
            await fsp.mkdir(path.dirname(path.join(to, x.rel)), { recursive: true });
            if (priv) { strip(x.unit.app, doc); e.dst = (await stateOf(x.unit, doc)).state; }
            const out = priv ? JSON.stringify(doc, null, 2) : text;
            await fsp.writeFile(path.join(to, x.rel), out, 'utf8');
            if ((await fsp.readFile(path.join(to, x.rel), 'utf8')) !== out) throw new Error('the copy didn’t match');
            const st = await fsp.stat(from);
            await fsp.utimes(path.join(to, x.rel), st.atime, st.mtime).catch(() => {});
            sofar += size;
            continue;
          }
          if (priv) { plan.left.push(x.rel); continue; }        // it can't be read, so it can't be cleaned
        }
        await copy(from, path.join(to, x.rel));
        sofar += size;
      }
      // The marker last: without it the folder isn't a production
      const d = JSON.parse(JSON.stringify(m.d));
      delete d.seen;
      d.place = crypto.randomUUID();
      d.chain = [...arr(m.d.chain), entry].slice(-6);
      if (priv) d.private = true;
      await fsp.writeFile(path.join(to, path.basename(m.file)), JSON.stringify(d, null, 2), 'utf8');
    } catch (err) {
      await fsp.rm(to, { recursive: true, force: true }).catch(() => {});             // the folder made just now
      return { error: `It wasn’t copied: ${why(err)}. Nothing was left there.` };
    }
    return { to, count: plan.list.length, size: total, left: plan.left, found: priv ? leaks(to, casts) : [] };
  }

  // ── Copy for an Operator ────────────────────────────────────────────────
  // Only what a department runs from: MiKue's file with its sounds, MiKallbook's with its script and
  // without reports. No .mikollection file: it isn't the production, and nothing comes back from it.
  const OPERATES = ['mikallbook', 'mikue'];
  // An app's file with what goes along from beside it: [{ rel (in the production), size }]
  function kitOf(root, u) {
    const at = r => slash(path.relative(root, path.join(u.dir, r)));
    const list = [path.basename(u.path)];
    SHARED[u.app].forEach(d => filesIn(path.join(u.dir, d)).forEach(r => list.push(d + '/' + r)));
    return list.map(r => ({ rel: at(r), size: (statOf(path.join(u.dir, r)) || {}).size || 0 }));
  }
  function operator(root) {
    const us = units(root).filter(u => OPERATES.includes(u.app) && !u.dup);
    const files = OPERATES.flatMap(app => {
      const mine = us.filter(u => u.app === app), use = productions.pickFrom(mine, root);
      return mine.map(u => ({ key: u.key, app, appName: apps[app].name, name: u.name, at: u.at, inUse: u === use, size: kitOf(root, u).reduce((a, x) => a + x.size, 0) }));
    });
    // The departments of the MiKallbook file in use; without one, sound is what there is
    let depts = [];
    const book = us.find(u => files.some(f => f.inUse && f.app === 'mikallbook' && f.key === u.key));
    if (book) {
      try {
        depts = arr(readDoc(book.path).departments).filter(d => d && str(d.name || d.code).trim())
          .map(d => ({ name: str(d.name || d.code).trim(), code: str(d.code).trim(), sound: d.target === 'micue', lights: d.target === 'mikonsole', mics: !!d.mics }));
      } catch (_) {}
    }
    if (files.some(f => f.app === 'mikue') && !depts.some(d => d.sound)) depts.push({ name: 'Sound', code: '', sound: true, lights: false, mics: false });
    if (book && !depts.length) depts.push({ name: 'Operator', code: '', sound: false, lights: false, mics: false });
    return { files, depts };
  }
  // MiKallbook's file for an operator. names: what its MiKast says about the mics, or null.
  function forOperator(doc, names) {
    doc.reports = [];
    doc.mikast = names ? { path: MIC_NAMES, rel: MIC_NAMES, prodId: names.id, name: names.name, dismissed: [] } : null;
    // The running order stays as it is: the library isn't there to follow
    doc.mikhoral = null;
    arr(doc.document && doc.document.items).forEach(it => { if (it && typeof it === 'object') { delete it.kh; delete it.khs; delete it.gone; } });
    return doc;
  }
  // In the shape MiKallbook reads from a MiKast file. Names as MiKast shortens them there ("Jane D."), of mic wearers only.
  function micNames(doc, casts) {
    const c = doc.mikast && casts.find(x => str(x.id) === str(doc.mikast.prodId)), l = c && c.link;
    if (!l || !l.mics || typeof l.mics !== 'object' || Array.isArray(l.mics) || !Object.keys(l.mics).length) return null;
    const names = {};
    Object.values(l.mics).forEach(id => { if (l.names && l.names[id]) names[id] = str(l.names[id]); });
    return { format: 'mikast', id: str(c.id), name: str(c.name), link: { v: 1, calls: [], names, mics: l.mics } };
  }
  // Sounds or a script the file names that didn't come along
  function absent(app, doc, dir) {
    const refs = app === 'mikue' ? [...arr(doc.cues), ...arr(doc.pads)].map(c => c && c.audio) : [doc.document && doc.document.pdf];
    return [...new Set(refs.filter(x => x && typeof x.path === 'string' && x.path)
      .filter(x => isAbs(x.path) || !statOf(path.join(dir, ...x.path.split(/[\\/]/)))).map(x => x.path.split(/[\\/]/).pop()))];
  }
  // o: { place, keys, dept (its name), mics }
  async function copyOperator(root, o, onProgress) {
    const m = productions.markerData(root);
    if (!m) return { error: 'The production’s folder can’t be reached.' };
    const bad = badPlace(o.place);
    if (bad) return { error: bad };
    const all = units(root), us = all.filter(u => OPERATES.includes(u.app) && !u.dup && o.keys.includes(u.key));
    if (!us.length) return { error: 'Choose at least one file.' };
    const kits = us.map(u => kitOf(root, u)), total = kits.flat().reduce((a, x) => a + x.size, 0);
    const full = await noRoom(o.place, total);
    if (full) return { error: full };
    const casts = [];
    all.filter(u => u.app === 'mikast').forEach(u => { try { casts.push(readDoc(u.path)); } catch (_) {} });
    const to = freeName(o.place, productions.cleanName(`${path.basename(m.file, path.extname(m.file))} - ${str(o.dept) || 'Operator'}`));
    const files = [], missing = [], done = new Set();
    let sofar = 0, count = 0, mics = false;
    try {
      await fsp.mkdir(to, { recursive: true });
      for (let i = 0; i < us.length; i++) {
        const u = us[i], out = path.join(to, slash(path.relative(root, u.path))), dir = path.dirname(out);
        for (const x of kits[i].slice(1)) {
          onProgress({ part: total ? Math.min(1, sofar / total) : 1, name: x.rel });
          if (done.has(x.rel)) continue;                                       // two files that share one folder
          done.add(x.rel);
          await copy(path.join(root, x.rel), path.join(to, x.rel));
          sofar += x.size; count++;
        }
        const text = await fsp.readFile(u.path, 'utf8');
        let doc;
        try { doc = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (_) { throw new Error(`${apps[u.app].name} “${u.name}” can’t be read`); }
        let now = text;
        await fsp.mkdir(dir, { recursive: true });
        const write = async (p, t) => { await fsp.writeFile(p, t, 'utf8'); if ((await fsp.readFile(p, 'utf8')) !== t) throw new Error('the copy didn’t match'); count++; };
        if (u.app === 'mikallbook') {
          const names = o.mics ? micNames(doc, casts) : null;
          now = JSON.stringify(forOperator(doc, names), null, 2);
          if (names) { await write(path.join(dir, MIC_NAMES), JSON.stringify(names, null, 2)); mics = true; }
        }
        await write(out, now);
        const st = await fsp.stat(u.path);
        await fsp.utimes(out, st.atime, st.mtime).catch(() => {});
        absent(u.app, doc, dir).forEach(n => missing.push(`${n} (${apps[u.app].name} “${u.name}”)`));
        files.push({ appName: apps[u.app].name, app: u.app, rel: path.relative(to, out) });
      }
    } catch (err) {
      await fsp.rm(to, { recursive: true, force: true }).catch(() => {});             // the folder made just now
      return { error: `It wasn’t copied: ${why(err)}. Nothing was left there.` };
    }
    return { to, count, size: total, files, missing, mics, found: leaks(to, casts) };
  }

  // ── Bring Back Changes ──────────────────────────────────────────────────
  // For one unit: the states the two had in common, as { here: [...], there: [...] }
  function common(here, there, key) {
    const h = [], t = [], e = {};
    let pair = null;                        // how both were at the copy: not the same for a copy without private details
    const chainHere = arr(here.chain), chainThere = arr(there.chain);
    // The returned copy came from this folder
    const fromHere = [...chainThere].reverse().find(c => str(c.from) === str(here.place));
    if (fromHere && fromHere.units[key]) { h.push(fromHere.units[key].src); t.push(fromHere.units[key].dst); pair = [fromHere.units[key].src, fromHere.units[key].dst]; Object.assign(e, fromHere.units[key]); }
    else {
      // This folder is a copy of that one, or both are copies of the same
      const places = [str(there.place), ...chainThere.map(c => str(c.from))];
      const up = [...chainHere].reverse().find(c => places.includes(str(c.from)));
      if (up && up.units[key]) {
        pair = [up.units[key].dst, up.units[key].src];
        h.push(up.units[key].dst); Object.assign(e, up.units[key]);
        t.push(up.units[key].src);
        // That one may be a later copy of the same folder: it brings nothing new if that hadn't changed
        chainThere.filter(c => str(c.from) === str(up.from) && c.units[key] && c.units[key].src === up.units[key].src).forEach(c => t.push(c.units[key].dst));
      }
    }
    // Brought back, or looked at and left, before
    [str(there.place), ...chainThere.map(c => str(c.from))].forEach(p => { const s = here.seen && here.seen[p] && here.seen[p][key]; if (s) { t.push(s.there); if (s.here) h.push(s.here); } });
    return { h, t, base: e, pair };
  }
  async function compare(root, file, onProgress) {
    const other = productions.read(file);
    if (other.error) return other;
    const here = productions.markerData(root), there = productions.markerData(other.dir);
    if (!here || !there) return { error: 'One of the two folders can’t be reached.' };
    if (path.resolve(other.dir) === path.resolve(root)) return { error: 'That is this production, not a copy of it.' };
    if (!here.d.id || here.d.id !== there.d.id) return { error: `“${other.name}” isn’t a copy of this production. To add its files, use Gather Existing Files.` };
    const mine = units(root).filter(u => !u.dup), theirs = units(other.dir).filter(u => !u.dup);
    const priv = !!there.d.private;
    const rows = [];
    let i = 0;
    for (const t of theirs) {
      onProgress({ part: i++ / Math.max(1, theirs.length), name: `${apps[t.app].name} “${t.name}”` });
      const h = mine.find(u => u.key.toLowerCase() === t.key.toLowerCase());
      const row = { key: t.key, app: t.app, appName: apps[t.app].name, name: t.name, there: t.at, here: h ? h.at : 0 };
      if (t.app === 'mikast' && priv) { rows.push({ ...row, state: 'private' }); continue; }
      let ts, hs;
      try { ts = await stateOf(t); } catch (_) { rows.push({ ...row, state: 'bad' }); continue; }
      if (!h) { rows.push({ ...row, state: 'new', ts: ts.state }); continue; }
      try { hs = await stateOf(h); } catch (_) { hs = { state: '' }; }
      const c = common(here.d, there.d, t.key);
      const thereSame = c.t.includes(ts.state), hereSame = c.h.includes(hs.state);
      const state = ts.state === hs.state || (c.pair && c.pair[0] === hs.state && c.pair[1] === ts.state) ? 'same' : !c.t.length ? 'unknown' : thereSame ? 'here' : hereSame ? 'there' : 'both';
      rows.push({ ...row, state, ts: ts.state, hs: hs.state });
    }
    const gone = mine.filter(u => !theirs.some(t => t.key.toLowerCase() === u.key.toLowerCase())).map(u => `${apps[u.app].name} “${u.name}”`);
    return { name: other.name, folder: other.dir, file: other.file, private: priv, rows, gone };
  }

  // MiKostume and MiKast each keep the measurements. With only one of the two brought back,
  // the box values at the time of the copy say which side changed one, so MiKostume sends,
  // takes or asks, as it always does, and nothing typed on either computer is lost.
  function settleMeas(doc, meas) {
    let n = 0;
    arr(doc.people).forEach(p => {
      if (!p || p.source !== 'mikast' || str(p.mikastProd) !== meas.prod) return;
      const base = meas.people[p.mikastId] || {};
      if (JSON.stringify(p.measBase || {}) !== JSON.stringify(base) || Object.keys(p.measPending || {}).length) n++;
      p.measBase = { ...base };
      p.measPending = {};
    });
    // Read MiKast again when it opens
    arr(doc.mikastLinks).forEach(l => { if (l && str(l.prodId) === meas.prod) l.savedAt = ''; });
    return n;
  }
  // From a copy without private details: its new reports join the ones here
  function joinReports(theirs, mine) {
    const ids = new Set(arr(mine).map(r => r && r.id)), calls = new Set(arr(mine).map(r => r && r.call && str(typeof r.call === 'object' ? r.call.id : r.call)).filter(Boolean));
    const callOf = r => str(r.call && typeof r.call === 'object' ? r.call.id : r.call);
    return [...arr(mine), ...arr(theirs).filter(r => r && !ids.has(r.id) && !r.planned && !(callOf(r) && calls.has(callOf(r))))];
  }

  // keys: the units to take. rows: compare()'s, for what was looked at.
  async function bring(root, from, keys, rows, onProgress) {
    const here = productions.markerData(root), there = productions.markerData(from);
    if (!here || !there) return { error: 'One of the two folders can’t be reached.' };
    const mine = units(root).filter(u => !u.dup), theirs = units(from).filter(u => !u.dup);
    const priv = !!there.d.private, d = new Date(), two = n => String(n).padStart(2, '0');
    const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}${two(d.getMinutes())}`;
    let kept = path.join(root, REPLACED, day);
    for (let i = 2; fs.existsSync(kept); i++) kept = path.join(root, REPLACED, `${day} (${i})`);
    const report = { done: [], failed: [], kept: '' };
    const took = new Set();
    const total = theirs.filter(t => keys.includes(t.key)).reduce((a, t) => a + 1 + t.files.length, 0);
    let n = 0;
    const stage = path.join(root, INCOMING);
    await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
    const put = async (a, b) => { await fsp.mkdir(path.dirname(b), { recursive: true }); await fsp.rename(a, b); };

    for (const t of theirs) {
      if (!keys.includes(t.key) || (t.app === 'mikast' && priv)) continue;
      const label = `${apps[t.app].name} “${t.name}”`;
      const h = mine.find(u => u.key.toLowerCase() === t.key.toLowerCase());
      const dir = h ? h.dir : path.join(root, path.dirname(t.key)), mainName = h ? path.basename(h.path) : path.basename(t.path);
      const undo = [];
      try {
        // All of it here first, checked, before anything is replaced
        const st = path.join(stage, String(n));
        for (const r of [path.basename(t.path), ...t.files]) {
          onProgress({ part: total ? n / total : 1, name: label });
          await copy(path.join(t.dir, r), path.join(st, r));
          n++;
        }
        if (priv && t.app === 'mikallbook' && h) {
          const f = path.join(st, path.basename(t.path)), doc = readDoc(f), s = await fsp.stat(f);
          doc.reports = joinReports(doc.reports, readDoc(h.path).reports);
          await fsp.writeFile(f, JSON.stringify(doc, null, 2), 'utf8');
          await fsp.utimes(f, s.atime, s.mtime).catch(() => {});
        }
        const keep = slash(path.relative(root, dir));
        const aside = async r => { const a = path.join(dir, r), b = path.join(kept, keep, r); if (!statOf(a)) return; await put(a, b); undo.push([b, a]); };
        // What was there when the copy was made and has been taken out since goes, too
        const base = common(here.d, there.d, t.key).base, had = new Set(arr(base.files)), now = new Set(t.files.map(nfc));
        if (h) for (const r of h.files) if (had.has(nfc(r)) && !now.has(nfc(r))) await aside(r);
        for (const r of t.files) {
          const a = path.join(dir, r), s = statOf(a);
          if (s && s.size === statOf(path.join(st, r)).size && (await hashOf(a)) === (await hashOf(path.join(st, r)))) continue;
          await aside(r);
          await put(path.join(st, r), a);
          undo.push([a, null]);
        }
        await aside(mainName);
        await put(path.join(st, path.basename(t.path)), path.join(dir, mainName));
        undo.push([path.join(dir, mainName), null]);
        took.add(t.key.toLowerCase());
        report.done.push(label);
      } catch (err) {
        // Put this app's files back as they were
        for (const [a, b] of undo.reverse()) { try { if (b) await put(a, b); else await fsp.unlink(a); } catch (_) {} }
        report.failed.push(`${label}: ${why(err)}. It is as it was.`);
      }
    }
    await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});

    // Measurements, where MiKast and MiKostume now come from different computers
    const is = (u, app) => u.app === app;
    for (const k of mine.filter(u => is(u, 'mikast')).concat(theirs.filter(t => is(t, 'mikast') && took.has(t.key.toLowerCase()) && !mine.some(m => m.key.toLowerCase() === t.key.toLowerCase())))) {
      const meas = common(here.d, there.d, k.key).base.meas;
      if (!meas) continue;
      for (const c of units(root).filter(u => is(u, 'mikostume') && !u.dup)) {
        if (took.has(c.key.toLowerCase()) === took.has(k.key.toLowerCase())) continue;
        try {
          const doc = readDoc(c.path), s = await fsp.stat(c.path);
          if (!settleMeas(doc, meas)) continue;
          if (!took.has(c.key.toLowerCase())) { const b = path.join(kept, c.key); await fsp.mkdir(path.dirname(b), { recursive: true }); await fsp.copyFile(c.path, b); }
          await fsp.writeFile(c.path + '.tmp', JSON.stringify(doc, null, 2), 'utf8');
          await fsp.rename(c.path + '.tmp', c.path);
          await fsp.utimes(c.path, s.atime, s.mtime).catch(() => {});
        } catch (err) { report.failed.push(`${apps[c.app].name} “${c.name}”: its measurements (${why(err)})`); }
      }
    }

    // Remember what was seen, so the same copy brought back again doesn't ask about it again
    const now = units(root);
    const seen = {};
    for (const r of rows) {
      if (!r.ts || (keys.includes(r.key) && !took.has(r.key.toLowerCase()))) continue;
      const u = now.find(x => x.key.toLowerCase() === r.key.toLowerCase());
      seen[r.key] = { there: r.ts };
      if (u && (took.has(r.key.toLowerCase()) || r.state === 'same')) { try { seen[r.key].here = (await stateOf(u)).state; } catch (_) {} }
    }
    productions.patchMarker(root, x => { const p = str(there.d.place); if (!x.seen || typeof x.seen !== 'object') x.seen = {}; x.seen[p] = Object.assign({}, x.seen[p], seen); });
    if (fs.existsSync(kept)) report.kept = kept;
    return report;
  }

  return { sizes, copyTo, operator, copyOperator, compare, bring };
};
