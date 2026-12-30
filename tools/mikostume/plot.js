'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKostume: Looks and the costume plot (Phase 4, MiKostume_Phase4_Plan.md)
   Show Choir and Play / Musical files. Choir files have none of this.
   - Scenes (Play / Musical: Act › Scene) or Songs (Show Choir): typed,
     pasted as a list, or pulled from a MiStage file (Decision 16). A scene
     deleted in MiStage is flagged and kept (Mike, 2026-11-01).
   - Tracks (Play / Musical): one per Role / track on the people's cards,
     made automatically; several actors on one track (Ensemble) stay one
     track (Mike, 2026-11-01). Tracks can be typed too. Show Choir: the
     singers are the rows.
   - Who's In: a tick grid, separate from the looks (Mike, 2026-11-01), so
     "in the scene, no look yet" shows as "needs look".
   - Looks: one complete costume. A look can be worn by several tracks or
     singers (shared), and Split gives one of them a copy of their own
     (Mike, 2026-11-01). doc.plot[owner][scene] = look id.
   - The costume plot: rows = tracks / singers, columns = scenes / songs.
   Pieces (what a look is made of) are in pieces.js; they are separate from
   the numbered garments of Phase 2 (Mike, 2026-11-01).
   Split Track (Mike, 2026-11-03): a track with several actors (Ensemble)
   becomes one track per actor, each starting with the track's Who's In
   and looks. A role track keeps the people split off it in except[], so
   they aren't on both rows; a split track's actor drops off it if they
   are recast (the track and its looks stay, as with any recast).
   Phase 5: each look has a vision board (board.js), shown small on the
   look card, and the Timeline tab lays a track's or singer's looks out
   in show order, each with its board (Decision 22).
   Phase 6: the look card's To-dos (fittings.js).
   Loaded after app.js, setup.js, wear.js.
   ════════════════════════════════════════════════════════════════════ */

const PIECE_TYPES_PRESET = ['Garment', 'Shoes', 'Hat / headpiece', 'Wig / hair', 'Accessory', 'Jewelry', 'Undergarment / foundation', 'Mask', 'Other'];
const PIECE_SOURCES = ['Stock', 'Bought', 'Built', 'Rented', 'Borrowed', 'Actor’s own'];
// Decision 17: Needed → Sourcing → Pulled / Bought / Building → Fitting → Alterations → Ready → In show → Struck
const PIECE_STATUSES = [
  { id: 'needed', label: 'Needed' }, { id: 'sourcing', label: 'Sourcing' },
  { id: 'pulled', label: 'Pulled' }, { id: 'bought', label: 'Bought' }, { id: 'building', label: 'Building' },
  { id: 'fitting', label: 'Fitting' }, { id: 'alterations', label: 'Alterations' }, { id: 'ready', label: 'Ready' },
  { id: 'inshow', label: 'In show' }, { id: 'struck', label: 'Struck' }
];
function okStatus(s) { return PIECE_STATUSES.some(x => x.id === s) ? s : 'needed'; }
function statusLabel(s) { const x = PIECE_STATUSES.find(y => y.id === s); return x ? x.label : 'Needed'; }
const LOOK_COLORS = ['#8a5aa0', '#3f74a8', '#4f8f5e', '#b07a3a', '#a8434f', '#3f8f8a', '#8f8040', '#5f63b0', '#b0608f', '#6f9040', '#9a5440', '#50709a'];

function hasPlot() { return doc.kind === 'showchoir' || doc.kind === 'production'; }
function sceneWord(n) { return (isProd() ? 'scene' : 'song') + (n === 1 ? '' : 's'); }
function SceneWord(n) { const w = sceneWord(n); return w[0].toUpperCase() + w.slice(1); }
function ownerWord(n) { return (isProd() ? 'track' : 'singer') + (n === 1 ? '' : 's'); }

// ── Model ─────────────────────────────────────────────────────────────
function splitRoles(role) {
  const seen = new Set(), out = [];
  String(role || '').split(/\s*[\/,;]\s*/).map(x => x.trim()).filter(Boolean).forEach(x => { const k = x.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(x); } });
  return out;
}
function ownerIdsIn(d) { return new Set(d.kind === 'production' ? d.tracks.map(t => t.id) : d.people.map(p => p.id)); }

function normalizePlotDoc(raw, out) {
  out.scenes = []; out.tracks = []; out.looks = []; out.pieces = []; out.plot = {}; out.mistageLink = null;
  out.pieceTypes = PIECE_TYPES_PRESET.slice();
  if (out.kind === 'choir') return;
  const s = str;
  const uniq = (list, key) => { const seen = new Set(); return list.filter(x => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true; }); };
  const objs = v => (Array.isArray(v) ? v : []).filter(x => x && typeof x === 'object');
  const prod = out.kind === 'production';
  const people = new Set(out.people.map(p => p.id));

  out.pieceTypes = (() => {
    const t = [...new Set((Array.isArray(raw.pieceTypes) ? raw.pieceTypes : []).map(x => s(x).trim()).filter(Boolean))];
    return t.length ? t : PIECE_TYPES_PRESET.slice();
  })();
  out.tracks = prod ? uniq(objs(raw.tracks).map(t => ({
    id: s(t.id) || uid(), name: s(t.name).trim() || 'Track', source: t.source === 'role' ? 'role' : 'typed',
    actorIds: t.source === 'role' ? [] : [...new Set((Array.isArray(t.actorIds) ? t.actorIds : []).map(String))].filter(id => people.has(id)),
    notes: s(t.notes),
    except: t.source === 'role' ? [...new Set((Array.isArray(t.except) ? t.except : []).map(String))].filter(id => people.has(id)) : [],   // split off into their own tracks
    splitFrom: t.source === 'role' ? '' : s(t.splitFrom)
  })), t => t.id) : [];
  // One role track per role name
  const remap = {};
  const roleSeen = new Map();
  out.tracks = out.tracks.filter(t => {
    if (t.source !== 'role') return true;
    const k = t.name.toLowerCase();
    if (roleSeen.has(k)) {
      remap[t.id] = roleSeen.get(k);
      const keep = out.tracks.find(x => x.id === roleSeen.get(k));
      keep.except = [...new Set([...keep.except, ...t.except])];
      return false;
    }
    roleSeen.set(k, t.id); return true;
  });
  const trackIds = new Set(out.tracks.map(t => t.id));
  out.tracks.forEach(t => { if (t.splitFrom) { t.splitFrom = remap[t.splitFrom] || t.splitFrom; if (!trackIds.has(t.splitFrom)) t.splitFrom = ''; } });
  const owners = ownerIdsIn(out);
  const own = id => { id = String(id); id = remap[id] || id; return owners.has(id) ? id : ''; };

  out.scenes = uniq(objs(raw.scenes).map(x => ({
    id: s(x.id) || uid(), act: prod ? s(x.act).trim() : '', name: s(x.name).trim() || (prod ? 'Scene' : 'Song'),
    source: x.source === 'mistage' && x.mistageId ? 'mistage' : 'typed', mistageId: x.source === 'mistage' ? s(x.mistageId) : '',
    inIds: [...new Set((Array.isArray(x.inIds) ? x.inIds : []).map(own).filter(Boolean))],
    gone: x.source === 'mistage' && !!x.gone
  })), x => x.id);
  const ml = raw.mistageLink;
  out.mistageLink = ml && typeof ml === 'object' && ml.path ? { path: s(ml.path), stageId: s(ml.stageId), name: s(ml.name) || 'MiStage file', kind: s(ml.kind), savedAt: s(ml.savedAt), lastSync: s(ml.lastSync) } : null;

  out.pieces = uniq(objs(raw.pieces).map(p => ({
    id: s(p.id) || uid(), tag: s(p.tag).trim(), type: s(p.type).trim() || 'Garment', desc: s(p.desc), color: s(p.color), size: s(p.size),
    source: s(p.source).trim(), status: okStatus(p.status), location: s(p.location), cost: s(p.cost), notes: s(p.notes),
    added: s(p.added) || new Date().toISOString(),
    photos: uniq(objs(p.photos).map(ph => ({ id: s(ph.id) || uid(), file: okPhotoRel(ph.file), thumb: okPhotoRel(ph.thumb), caption: s(ph.caption) }))
      .filter(ph => ph.file).map(ph => Object.assign(ph, { thumb: ph.thumb || ph.file })), ph => ph.id)       // Phase 5
  })), p => p.id);
  const pieceIds = new Set(out.pieces.map(p => p.id));
  out.looks = uniq(objs(raw.looks).map((l, i) => ({
    id: s(l.id) || uid(), name: s(l.name).trim() || 'Look',
    color: /^#[0-9a-f]{6}$/i.test(s(l.color)) ? s(l.color) : LOOK_COLORS[i % LOOK_COLORS.length],
    ownerIds: [...new Set((Array.isArray(l.ownerIds) ? l.ownerIds : []).map(own).filter(Boolean))],
    pieceIds: [...new Set((Array.isArray(l.pieceIds) ? l.pieceIds : []).map(String))].filter(id => pieceIds.has(id)),
    notes: s(l.notes),
    board: null
  })), l => l.id);
  // Phase 5: the vision board; a Source's piece must be one of the look's own
  const rawLooks = new Map(objs(raw.looks).map(l => [s(l.id), l]));
  out.looks.forEach(l => { const r = rawLooks.get(l.id); l.board = r ? normalizeBoard(r.board, new Set(l.pieceIds)) : null; });
  const looks = new Map(out.looks.map(l => [l.id, l]));
  const scenes = new Set(out.scenes.map(x => x.id));
  const plot = raw.plot && typeof raw.plot === 'object' && !Array.isArray(raw.plot) ? raw.plot : {};
  Object.keys(plot).forEach(o0 => {
    const o = own(o0), row = plot[o0];
    if (!o || !row || typeof row !== 'object') return;
    Object.keys(row).forEach(sid => {
      const l = looks.get(String(row[sid]));
      if (!scenes.has(sid) || !l) return;
      (out.plot[o] = out.plot[o] || {})[sid] = l.id;
      if (!l.ownerIds.includes(o)) l.ownerIds.push(o);
    });
  });
  syncTracksIn(out);
}

// Play / Musical: a track for every Role / track on the people's cards (Mike, 2026-11-01: automatically).
// Never deleted here: a recast leaves the old track and its looks in place.
function syncTracksIn(d) {
  if (!d || d.kind !== 'production') return 0;
  let n = 0;
  const have = new Set(d.tracks.filter(t => t.source === 'role').map(t => t.name.toLowerCase()));
  d.people.filter(p => !p.crew).forEach(p => splitRoles(p.role).forEach(r => {
    const k = r.toLowerCase();
    if (have.has(k)) return;
    have.add(k);
    d.tracks.push({ id: uid(), name: r, source: 'role', actorIds: [], notes: '', except: [], splitFrom: '' });
    n++;
  }));
  return n;
}
function plotSyncTracks() { return syncTracksIn(doc); }

function trackById(id) { return doc.tracks.find(t => t.id === id) || null; }
function sceneById(id) { return doc.scenes.find(x => x.id === id) || null; }
function lookById(id) { return doc.looks.find(l => l.id === id) || null; }
function pieceById(id) { return doc.pieces.find(p => p.id === id) || null; }
function hasRole(p, name) { const k = String(name).toLowerCase(); return !p.crew && splitRoles(p.role).some(r => r.toLowerCase() === k); }
// Everyone whose Role / track names this role track, split off or not
function roleHolders(t) { return doc.people.filter(p => hasRole(p, t.name)); }
function trackActors(t) {
  if (t.source !== 'role') {
    const a = t.actorIds.map(personById).filter(Boolean);
    const parent = t.splitFrom ? trackById(t.splitFrom) : null;
    return parent && parent.source === 'role' ? a.filter(p => hasRole(p, parent.name)) : a;    // recast: off the split track
  }
  return roleHolders(t).filter(p => !t.except.includes(p.id));
}
function splitChildren(t) { return doc.tracks.filter(x => x.splitFrom === t.id); }
// A track everyone was split off, with nothing left on it: not a row in the plot (still in Tracks)
function emptySplitParent(t) {
  return !!t && splitChildren(t).length > 0 && !trackActors(t).length && !Object.keys(doc.plot[t.id] || {}).length && !doc.scenes.some(x => x.inIds.includes(t.id));
}
function trackBilling(t) {
  const a = trackActors(t).filter(p => p.active);
  return a.length ? a.map(p => p.billing).sort((x, y) => billingRank(x) - billingRank(y))[0] : '';
}
function isOwner(id) { return isProd() ? !!trackById(id) : !!personById(id); }
function ownerName(id) {
  if (isProd()) { const t = trackById(id); return t ? t.name : '(gone)'; }
  const p = personById(id); return p ? (fullName(p) || '(no name)') : '(gone)';
}
function ownerSub(id) {
  if (isProd()) {
    const t = trackById(id); if (!t) return '';
    const a = trackActors(t);
    return a.length ? a.map(p => fullName(p) || '(no name)').join(', ') : '(not cast)';
  }
  const p = personById(id); return p ? (p.part || 'no part') : '';
}

// Rows of the plot and the tick grid
const PL_ROWS_KEY = 'mikostume.plotRows.';
let plotRows = 'billing';
function loadPlotRows() { try { plotRows = localStorage.getItem(PL_ROWS_KEY + doc.kind) || ''; } catch (_) { plotRows = ''; } if (!['billing', 'name', 'first'].includes(plotRows)) plotRows = 'billing'; }
function firstSceneIndex(o) {
  const i = doc.scenes.findIndex(x => x.inIds.includes(o) || cellLookId(o, x.id));
  return i < 0 ? 1e6 : i;
}
function ownerRows(all) {
  const nameCmp = (a, b) => ownerName(a).toLowerCase().localeCompare(ownerName(b).toLowerCase());
  let ids;
  if (isProd()) ids = doc.tracks.filter(t => all || !emptySplitParent(t)).map(t => t.id);
  else ids = doc.people.filter(p => !p.crew && (p.active || Object.keys(doc.plot[p.id] || {}).length)).map(p => p.id);
  const kindCmp = isProd()
    ? (a, b) => billingRank(trackBilling(trackById(a))) - billingRank(trackBilling(trackById(b)))
    : (a, b) => { const x = personById(a), y = personById(b); return partRank(x.part) - partRank(y.part) || x.part.localeCompare(y.part) || sortName(x).localeCompare(sortName(y)); };
  if (plotRows === 'name') ids.sort((a, b) => isProd() ? nameCmp(a, b) : sortName(personById(a)).localeCompare(sortName(personById(b))));
  else if (plotRows === 'first') ids.sort((a, b) => firstSceneIndex(a) - firstSceneIndex(b) || kindCmp(a, b) || nameCmp(a, b));
  else ids.sort((a, b) => kindCmp(a, b) || nameCmp(a, b));
  return ids;
}

// Cells
function cellLookId(o, sid) { const r = doc.plot[o]; return (r && r[sid]) || ''; }
function setCell(o, sid, lookId) {
  if (lookId) {
    (doc.plot[o] = doc.plot[o] || {})[sid] = lookId;
    const l = lookById(lookId);
    if (l && !l.ownerIds.includes(o)) l.ownerIds.push(o);
  } else if (doc.plot[o]) {
    delete doc.plot[o][sid];
    if (!Object.keys(doc.plot[o]).length) delete doc.plot[o];
  }
}
function isIn(o, sid) { const x = sceneById(sid); return !!x && x.inIds.includes(o); }
function setIn(o, sid, v) {
  const x = sceneById(sid); if (!x) return;
  const has = x.inIds.includes(o);
  if (v && !has) x.inIds.push(o);
  if (!v && has) x.inIds = x.inIds.filter(y => y !== o);
}
function looksOf(o) { return doc.looks.filter(l => l.ownerIds.includes(o)); }
function lookScenes(l, o) {
  return doc.scenes.filter(x => o ? cellLookId(o, x.id) === l.id : l.ownerIds.some(w => cellLookId(w, x.id) === l.id));
}
// A track's or singer's looks in show order (by each one's first scene for them); not placed yet at the end
function ownerLooksInOrder(o) {
  return looksOf(o).map(l => ({ l, sc: lookScenes(l, o) }))
    .sort((a, b) => (a.sc.length ? doc.scenes.indexOf(a.sc[0]) : 1e6) - (b.sc.length ? doc.scenes.indexOf(b.sc[0]) : 1e6));
}
function nextLookColor() {
  const used = new Map(LOOK_COLORS.map(c => [c, 0]));
  doc.looks.forEach(l => { if (used.has(l.color)) used.set(l.color, used.get(l.color) + 1); });
  return [...used].sort((a, b) => a[1] - b[1])[0][0];
}

// Scene labels and spans
function sceneLabel(x) { return isProd() && x.act ? `${x.act} › ${x.name}` : x.name; }
function actGroups(scenes) {
  const out = [];
  scenes.forEach(x => { const last = out[out.length - 1]; if (last && last.act === x.act) last.scenes.push(x); else out.push({ act: x.act, scenes: [x] }); });
  return out;
}
// "Act 1: Scene 2–Scene 4, Scene 6" from a set of scenes, in show order
function spanText(list) {
  if (!list.length) return '';
  const idx = list.map(x => doc.scenes.indexOf(x)).filter(i => i >= 0).sort((a, b) => a - b);
  const runs = [];
  idx.forEach(i => { const r = runs[runs.length - 1]; if (r && i === r[1] + 1 && doc.scenes[i].act === doc.scenes[r[1]].act) r[1] = i; else runs.push([i, i]); });
  const byAct = [];
  runs.forEach(([a, b]) => {
    const x = doc.scenes[a], y = doc.scenes[b];
    const t = a === b ? x.name : `${x.name}–${y.name}`;
    const last = byAct[byAct.length - 1];
    if (last && last.act === x.act) last.parts.push(t); else byAct.push({ act: x.act, parts: [t] });
  });
  return byAct.map(g => (isProd() && g.act ? g.act + ': ' : '') + g.parts.join(', ')).join(' · ');
}

// Owner gone (track or person deleted): off every look, cell and scene
function plotForgetOwner(o) {
  delete doc.plot[o];
  doc.looks.forEach(l => { l.ownerIds = l.ownerIds.filter(x => x !== o); });
  doc.scenes.forEach(x => { x.inIds = x.inIds.filter(y => y !== o); });
}
function plotForgetPerson(pid) {
  if (!hasPlot()) return;
  if (!isProd()) plotForgetOwner(pid);
  doc.tracks.forEach(t => { t.actorIds = t.actorIds.filter(x => x !== pid); t.except = (t.except || []).filter(x => x !== pid); });
}

// ── View state ────────────────────────────────────────────────────────
const PL_TAB_KEY = 'mikostume.plotTab';
let plotTab = 'plot';                   // 'plot' | 'timeline' | 'who' | 'scenes' | 'tracks'
try { const t = localStorage.getItem(PL_TAB_KEY); if (['plot', 'timeline', 'who', 'scenes', 'tracks'].includes(t)) plotTab = t; } catch (_) {}
let plotTlOwner = '';                   // the Timeline's track or singer
let plotSel = null;                     // { kind:'cells', o, ids[] } | { kind:'owner', id } | { kind:'scene', id } | { kind:'look', id } | { kind:'link' }
let plotAnchor = null;                  // { o, i } for Shift-click and drag in a row
let plotAct = '*';                      // act filter (Play / Musical)
const plotMain = document.getElementById('plotMain');
const plotCard = document.getElementById('plotCard');

function plotReset() { plotSel = null; plotAnchor = null; plotAct = '*'; loadPlotRows(); }

function visibleScenes() { return doc.scenes.filter(x => plotAct === '*' || x.act === plotAct); }

function renderPlot() {
  const on = hasPlot();
  document.getElementById('btnModePlot').hidden = !on;
  document.getElementById('btnModePieces').hidden = !on;
  if (!on) { if (mode === 'plot' || mode === 'pieces') setMode('people'); return; }
  plotSyncTracks();
  if (plotTab === 'tracks' && !isProd()) plotTab = 'plot';
  if (plotAct !== '*' && !doc.scenes.some(x => x.act === plotAct)) plotAct = '*';
  if (plotSel && !plotSelValid()) plotSel = null;
  renderPlotToolbar();
  if (mode !== 'plot') return;
  renderPlotMain();
  renderPlotCard();
}
function plotSelValid() {
  const s = plotSel;
  if (s.kind === 'cells') return isOwner(s.o) && s.ids.every(sceneById);
  if (s.kind === 'owner') return isOwner(s.id);
  if (s.kind === 'scene') return !!sceneById(s.id);
  if (s.kind === 'look') return !!lookById(s.id);
  if (s.kind === 'link') return !!doc.mistageLink;
  return false;
}

function renderPlotToolbar() {
  const tabs = [['plot', 'Costume Plot'], ['timeline', 'Timeline'], ['who', 'Who’s In'], ['scenes', SceneWord(2)]].concat(isProd() ? [['tracks', 'Tracks']] : []);
  document.getElementById('plotTabs').innerHTML = tabs.map(([k, t]) => `<button class="mi-btn seg-btn${plotTab === k ? ' on' : ''}" data-ptab="${k}">${esc(t)}</button>`).join('');
  const add = document.getElementById('btnPlotAdd');
  add.textContent = plotTab === 'scenes' ? '+ ' + SceneWord(1) : plotTab === 'tracks' ? '+ Track' : '+ Look';
  add.title = plotTab === 'scenes' ? `Add a ${sceneWord(1)} (Ctrl+Shift+N)` : plotTab === 'tracks' ? 'Add a track typed in here (Ctrl+Shift+N)' : plotTab === 'timeline' ? `A new look for this ${ownerWord(1)} (Ctrl+Shift+N)` : 'A new look for the selected track or singer (Ctrl+Shift+N)';
  add.hidden = plotTab === 'who';
  document.getElementById('btnPlotPaste').hidden = plotTab !== 'scenes';
  document.getElementById('btnPlotStage').hidden = plotTab !== 'scenes';
  document.getElementById('btnPlotStage').textContent = doc.mistageLink ? 'Re-sync MiStage' : 'Link to MiStage…';
  const grid = plotTab === 'plot' || plotTab === 'who';
  const rw = document.getElementById('plotRowsWrap');
  rw.hidden = !grid;
  const rs = document.getElementById('plotRows');
  rs.innerHTML = [['billing', isProd() ? 'Rows by billing' : 'Rows by part'], ['name', 'Rows by name'], ['first', 'Rows by first entrance']].map(([v, t]) => `<option value="${v}"${plotRows === v ? ' selected' : ''}>${t}</option>`).join('');
  const aw = document.getElementById('plotActWrap');
  const acts = [...new Set(doc.scenes.map(x => x.act))];
  aw.hidden = !grid || !isProd() || acts.length < 2;
  document.getElementById('plotAct').innerHTML = `<option value="*">All acts</option>` + acts.map(a => `<option value="${esc(a)}"${plotAct === a ? ' selected' : ''}>${esc(a || '(no act)')}</option>`).join('');
  const n = doc.scenes.length, nl = doc.looks.length;
  document.getElementById('plotCount').textContent = `${n} ${sceneWord(n)} · ${nl} look${nl === 1 ? '' : 's'}`;
}

function renderPlotMain() {
  const head = document.getElementById('plotHead');
  if (plotTab === 'scenes') { head.textContent = (isProd() ? 'Acts and scenes' : 'Songs') + ' in show order'; plotMain.innerHTML = scenesListHtml(); return; }
  if (plotTab === 'tracks') { head.textContent = 'Tracks: from each person’s Role / track, or typed in'; plotMain.innerHTML = tracksListHtml(); return; }
  if (plotTab === 'timeline') { head.textContent = `Timeline: each look’s board in show order. Click a card to open its board.`; plotMain.innerHTML = timelineHtml(); return; }
  head.textContent = plotTab === 'who' ? `Who’s in each ${sceneWord(1)}: click or drag to tick` : `Costume plot: click a cell to set its look, drag along a row for several`;
  const scenes = visibleScenes(), rows = ownerRows();
  if (!doc.scenes.length) {
    plotMain.innerHTML = `<div class="p-empty">No ${sceneWord(2)} yet.<br>Add them under <b>${esc(SceneWord(2))}</b>: type them, paste a list, or link to MiStage.<br><button class="mi-btn" data-ptab="scenes">${esc(SceneWord(2))}</button></div>`;
    return;
  }
  if (!rows.length) {
    plotMain.innerHTML = isProd()
      ? `<div class="p-empty">No tracks yet. Tracks come from each person’s <b>Role / track</b> (or MiKast’s), or add one under <b>Tracks</b>.<br><button class="mi-btn" data-ptab="tracks">Tracks</button></div>`
      : `<div class="p-empty">No singers yet. Add people under <b>People</b>, or link to MiKast.</div>`;
    return;
  }
  plotMain.innerHTML = plotTab === 'who' ? whoGridHtml(scenes, rows) : plotGridHtml(scenes, rows);
}

function gridHeadHtml(scenes) {
  const groups = actGroups(scenes);
  const two = isProd() && groups.some(g => g.act);
  const corner = `<th class="pl-corner"${two ? ' rowspan="2"' : ''}>${esc(isProd() ? 'Track' : 'Singer')}</th>`;
  const actRow = two ? `<tr>${corner}${groups.map(g => `<th class="pl-act" colspan="${g.scenes.length}">${esc(g.act || '(no act)')}</th>`).join('')}</tr>` : '';
  const selIds = plotSel && plotSel.kind === 'scene' ? [plotSel.id] : [];
  const sc = scenes.map(x => `<th class="pl-scene${selIds.includes(x.id) ? ' sel' : ''}${x.gone ? ' gone' : ''}" data-scene="${esc(x.id)}" title="${esc(sceneLabel(x))}${x.gone ? ' (not in MiStage any more)' : ''}">${x.gone ? '⚠ ' : ''}${esc(x.name)}</th>`).join('');
  return `<thead>${actRow}<tr class="pl-srow${two ? ' two' : ''}">${two ? '' : corner}${sc}</tr></thead>`;
}
function rowHeadHtml(o) {
  const sel = plotSel && ((plotSel.kind === 'owner' && plotSel.id === o) || (plotSel.kind === 'cells' && plotSel.o === o));
  return `<th class="pl-owner${sel ? ' sel' : ''}" data-owner="${esc(o)}" title="${esc(ownerSub(o))}"><div class="pl-on">${esc(ownerName(o))}</div><div class="pl-os">${esc(ownerSub(o))}</div></th>`;
}
function plotGridHtml(scenes, rows) {
  const selCells = plotSel && plotSel.kind === 'cells' ? plotSel : null;
  const body = rows.map(o => {
    let last = '';
    // The change marks follow the whole show, not just the act shown
    const chg = new Set();
    doc.scenes.forEach(x => { const l = cellLookId(o, x.id); if (l) { if (l !== last) chg.add(x.id); last = l; } });
    return `<tr>${rowHeadHtml(o)}${scenes.map(x => {
      const l = lookById(cellLookId(o, x.id)), inn = x.inIds.includes(o);
      const sel = selCells && selCells.o === o && selCells.ids.includes(x.id);
      let inner = '';
      if (l) inner = `<span class="pl-look${chg.has(x.id) ? ' chg' : ''}" style="--lc:${l.color}">${chg.has(x.id) ? '<b>▸</b> ' : ''}${esc(l.name)}${inn ? '' : ' <span class="pl-warn" title="Not ticked in this ' + sceneWord(1) + ' (Who’s In)">⚠</span>'}</span>`;
      else if (inn) inner = '<span class="pl-need">needs look</span>';
      return `<td class="pl-cell${inn ? ' in' : ''}${sel ? ' sel' : ''}" data-o="${esc(o)}" data-s="${esc(x.id)}">${inner}</td>`;
    }).join('')}</tr>`;
  }).join('');
  return `<table class="pl-grid">${gridHeadHtml(scenes)}<tbody>${body}</tbody></table>`;
}
function whoGridHtml(scenes, rows) {
  const body = rows.map(o => `<tr>${rowHeadHtml(o)}${scenes.map(x => {
    const inn = x.inIds.includes(o);
    return `<td class="pl-cell who${inn ? ' in' : ''}" data-o="${esc(o)}" data-s="${esc(x.id)}">${inn ? '✓' : ''}</td>`;
  }).join('')}</tr>`).join('');
  return `<table class="pl-grid who-grid">${gridHeadHtml(scenes)}<tbody>${body}</tbody></table>`;
}

function scenesListHtml() {
  const ml = doc.mistageLink;
  const link = `<div class="t-row t-file${plotSel && plotSel.kind === 'link' ? ' sel' : ''}" data-plink="1"><span class="t-icon">🔗</span><span class="t-name">${ml ? esc(ml.name) : 'No MiStage link'}</span><span class="t-meta">${ml ? 'MiStage' + (ml.lastSync ? ' · synced ' + esc(fmtWhen(ml.lastSync)) : '') : 'type or paste instead'}</span></div>`;
  if (!doc.scenes.length) return link + `<div class="p-empty">No ${sceneWord(2)} yet.<br>Use <b>+ ${esc(SceneWord(1))}</b>, <b>Paste a List…</b> or <b>Link to MiStage…</b>.</div>`;
  let lastAct = null;
  return link + doc.scenes.map((x, i) => {
    let h = '';
    if (isProd() && x.act !== lastAct) { h = `<div class="pl-acthead">${esc(x.act || '(no act)')}</div>`; lastAct = x.act; }
    const sel = plotSel && plotSel.kind === 'scene' && plotSel.id === x.id;
    const nLooks = new Set(Object.keys(doc.plot).map(o => doc.plot[o][x.id]).filter(Boolean)).size;
    return h + `<div class="t-row${sel ? ' sel' : ''}${x.gone ? ' gone' : ''}" data-pscene="${esc(x.id)}"><span class="cc-num">${i + 1}</span>
      <span class="t-name">${x.gone ? '<span class="warn" title="Not in MiStage any more">⚠</span> ' : ''}${esc(x.name)}</span>
      <span class="t-meta">${x.inIds.length} in · ${nLooks} look${nLooks === 1 ? '' : 's'}${x.source === 'mistage' ? ' · MiStage' : ''}</span></div>`;
  }).join('');
}
function tracksListHtml() {
  if (!doc.tracks.length) return `<div class="p-empty">No tracks yet.<br>Each <b>Role / track</b> on a person’s card (or from MiKast) becomes a track by itself.<br>Use <b>+ Track</b> for one nobody has yet.</div>`;
  return ownerRows(true).map(id => {
    const t = trackById(id), sel = plotSel && plotSel.kind === 'owner' && plotSel.id === id;
    const a = trackActors(t), nl = looksOf(id).length;
    return `<div class="t-row${sel ? ' sel' : ''}" data-powner="${esc(id)}"><span class="t-icon">${t.source === 'role' ? '◆' : '◇'}</span>
      <span class="t-name">${esc(t.name)} <span class="pl-os">${a.length ? esc(a.map(p => fullName(p)).join(', ')) : '(not cast)'}</span></span>
      <span class="t-meta">${esc(billingLabel(trackBilling(t)) || '')}${nl ? ` · ${nl} look${nl === 1 ? '' : 's'}` : ''}</span></div>`;
  }).join('');
}

// ── Timeline (Phase 5, Decision 22) ───────────────────────────────────
function timelineOwner() {
  const rows = ownerRows();
  const s = plotSel;
  const want = s && s.kind === 'owner' ? s.id : s && s.kind === 'cells' ? s.o : plotTlOwner;
  plotTlOwner = rows.includes(want) ? want : rows.includes(plotTlOwner) ? plotTlOwner : rows[0] || '';
  return plotTlOwner;
}
function timelineHtml() {
  const rows = ownerRows();
  if (!rows.length) return `<div class="p-empty">No ${ownerWord(2)} yet.</div>`;
  const o = timelineOwner(), i = rows.indexOf(o);
  const list = ownerLooksInOrder(o);
  const bar = `<div class="tl-bar"><button class="mi-btn" data-tl="prev" title="Previous ${ownerWord(1)}"${i > 0 ? '' : ' disabled'}>‹</button>
    <select class="mi-select" id="tlOwner">${rows.map(r => `<option value="${esc(r)}"${r === o ? ' selected' : ''}>${esc(ownerName(r))}${isProd() ? ' · ' + esc(ownerSub(r)) : ''}</option>`).join('')}</select>
    <button class="mi-btn" data-tl="next" title="Next ${ownerWord(1)}"${i < rows.length - 1 ? '' : ' disabled'}>›</button>
    <span class="t-meta">${list.length} look${list.length === 1 ? '' : 's'}</span></div>`;
  if (!list.length) return bar + `<div class="p-empty">${esc(ownerName(o))} has no looks yet.<br>Use <b>+ Look</b>, or give them looks in the Costume Plot.</div>`;
  const card = ({ l, sc }) => {
    const sw = boardSwatches(l.board).slice(0, 6);
    const mini = boardMiniHtml(l.board, 236, 150, { thumbs: true });
    return `<div class="tl-card" data-tl-look="${esc(l.id)}" style="--lc:${l.color}" title="Open the board">
      <div class="tl-mini">${mini || '<div class="tl-empty">No board yet<br><span>click to start one</span></div>'}</div>
      <div class="tl-name">${esc(l.name)}</div>
      <div class="tl-span">${sc.length ? esc(spanText(sc)) : 'not placed yet'}</div>
      <div class="tl-foot">${sw.map(x => `<span class="tl-sw" style="background:${esc(x.color)}" title="${esc(x.name || x.color)}"></span>`).join('')}<span class="tb-fill"></span>${l.ownerIds.length > 1 ? `<span class="tl-shared">shared with ${l.ownerIds.length - 1}</span>` : ''}</div></div>`;
  };
  const placed = list.filter(x => x.sc.length), loose = list.filter(x => !x.sc.length);
  // the gap between two cards is where a quick-change marker goes (Phase 7)
  return bar + `<div class="tl-row">${placed.map(card).join('<div class="tl-gap">›</div>')}</div>` +
    (loose.length ? `<div class="tl-loose">Not placed yet</div><div class="tl-row">${loose.map(card).join('')}</div>` : '');
}
function timelineSetOwner(o) { plotTlOwner = o; plotSel = { kind: 'owner', id: o }; renderPlotMain(); renderPlotCard(); }

// What the card shows, for Ctrl+V (photos.js): a look, and whose
function plotCardLookId() {
  const s = plotSel; if (!s || mode !== 'plot') return '';
  if (s.kind === 'look') return lookById(s.id) ? s.id : '';
  if (s.kind === 'cells') { const ls = [...new Set(s.ids.map(id => cellLookId(s.o, id)))]; return ls.length === 1 && ls[0] ? ls[0] : ''; }
  return '';
}
function plotCardOwnerId() { const s = plotSel; return s && s.kind === 'cells' ? s.o : plotTab === 'timeline' ? plotTlOwner : ''; }

// ── The card on the right ─────────────────────────────────────────────
function renderPlotCard() {
  const s = plotSel;
  if (!s) {
    const help = {
      plot: `Click a cell to give that ${ownerWord(1)} a look in that ${sceneWord(1)}. Drag along a row (or Shift-click) for several ${sceneWord(2)}; right-click for a menu.<br><br><b>▸</b> marks a change of look. <span class="pl-need">needs look</span>: ticked in Who’s In, no look yet.`,
      who: `Click a cell to tick who is in each ${sceneWord(1)}; drag to tick (or untick) several. Click a name or a ${sceneWord(1)} heading to tick the whole row or column.`,
      scenes: `Click a ${sceneWord(1)} to rename it or move it.`,
      tracks: 'Click a track to see its actors and looks.',
      timeline: `Pick a ${ownerWord(1)} to see their looks in show order. Click a card to open its vision board.`
    }[plotTab];
    plotCard.innerHTML = `<div class="card-empty"><div>${help}</div></div>`;
    return;
  }
  if (s.kind === 'cells') { plotCard.innerHTML = cellsCardHtml(s); const c = plotCard.querySelector('[data-mixed]'); if (c) c.indeterminate = true; }
  else if (s.kind === 'owner') plotCard.innerHTML = ownerCardHtml(s.id);
  else if (s.kind === 'scene') plotCard.innerHTML = sceneCardHtml(sceneById(s.id));
  else if (s.kind === 'look') { const l = lookById(s.id); plotCard.innerHTML = `<div class="cc-head"><div class="cc-sub">Look</div><div class="cc-title">${esc(l.name)}</div></div>${lookCardHtml(l)}`; }
  else if (s.kind === 'link') plotCard.innerHTML = linkCardHtml();
}

function lookOptions(o, cur, mixed) {
  const mine = looksOf(o), others = doc.looks.filter(l => !l.ownerIds.includes(o));
  const opt = l => `<option value="${esc(l.id)}"${cur === l.id ? ' selected' : ''}>${esc(l.name)}${l.ownerIds.length > 1 ? ` (${l.ownerIds.length} ${ownerWord(2)})` : ''}</option>`;
  return (mixed ? '<option value="" selected disabled>(mixed)</option>' : '') +
    `<option value=""${!mixed && !cur ? ' selected' : ''}>— no look —</option>` +
    (mine.length ? `<optgroup label="${esc(ownerName(o))}’s looks">${mine.map(opt).join('')}</optgroup>` : '') +
    (others.length ? `<optgroup label="Share a look already worn by others">${others.map(l => opt(l).replace('</option>', ` · ${esc(l.ownerIds.slice(0, 2).map(ownerName).join(', '))}${l.ownerIds.length > 2 ? '…' : ''}</option>`)).join('')}</optgroup>` : '');
}
function cellsCardHtml(s) {
  const scenes = s.ids.map(sceneById);
  const looks = [...new Set(s.ids.map(id => cellLookId(s.o, id)))];
  const mixed = looks.length > 1, cur = mixed ? '' : looks[0];
  const nIn = s.ids.filter(id => isIn(s.o, id)).length;
  const l = !mixed && cur ? lookById(cur) : null;
  return `<div class="cc-head"><div class="cc-sub">${esc(isProd() ? 'Track' : 'Singer')} · <button class="t-link" data-pl-act="owner">${esc(ownerName(s.o))}</button></div>
      <div class="cc-title">${scenes.length === 1 ? esc(sceneLabel(scenes[0])) : `${scenes.length} ${sceneWord(2)}`}</div>
      ${scenes.length > 1 ? `<div class="cc-sub">${esc(spanText(scenes))}</div>` : ''}</div>
    <div class="f-row"><span class="mi-label">In it</span><label class="f-check"><input type="checkbox" data-pl="in"${nIn === s.ids.length ? ' checked' : ''}${nIn && nIn < s.ids.length ? ' data-mixed="1"' : ''}>
      ${scenes.length === 1 ? `In this ${sceneWord(1)}` : `In these ${sceneWord(2)} (${nIn} of ${s.ids.length} now)`}</label></div>
    <div class="f-row"><span class="mi-label">Look</span><div class="pl-lookpick"><select class="mi-select" data-pl="setlook" id="plLookSel">${lookOptions(s.o, cur, mixed)}</select>
      <button class="mi-btn" data-pl-act="newlook" title="A new look for ${esc(ownerName(s.o))} in ${scenes.length === 1 ? 'this ' + sceneWord(1) : 'these ' + sceneWord(2)}">New Look…</button></div></div>
    ${l ? `<div class="f-sep"></div><div class="cc-sub lk-head">Look</div>${lookCardHtml(l)}` : ''}`;
}

function lookCardHtml(l) {
  const colors = LOOK_COLORS.map(c => `<button class="lk-sw${l.color === c ? ' on' : ''}" style="background:${c}" data-lk-color="${c}" title="Color in the plot"></button>`).join('');
  const notWearing = (isProd() ? doc.tracks.map(t => t.id) : ownerRows()).filter(o => !l.ownerIds.includes(o));
  const wearers = l.ownerIds.map(o => `<span class="chip on lk-wearer"><button class="t-link" data-lk-owner="${esc(o)}">${esc(ownerName(o))}</button><button class="lk-x" data-lk-unwear="${esc(o)}" title="Take ${esc(ownerName(o))} off this look (and its cells)">×</button></span>`).join('');
  const spans = l.ownerIds.map(o => { const sc = lookScenes(l, o); return `<div class="lk-span"><b>${esc(ownerName(o))}</b>: ${sc.length ? esc(spanText(sc)) : '<span class="p-none">not placed yet</span>'}</div>`; }).join('');
  const pieces = l.pieceIds.map(pieceById).filter(Boolean);
  const others = doc.pieces.filter(p => !l.pieceIds.includes(p.id));
  return `<div class="lk-card" data-look="${esc(l.id)}">
    <div class="f-row"><span class="mi-label">Name</span><input class="mi-input" data-lk="name" value="${esc(l.name)}" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Color</span><div class="lk-colors">${colors}</div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Worn by</span><div>
      <div class="chips">${wearers || '<span class="f-static dim">No one yet</span>'}</div>
      ${notWearing.length ? `<select class="mi-select lk-add-sel" data-lk="addwearer"><option value="">+ Also worn by…</option>${notWearing.map(o => `<option value="${esc(o)}">${esc(ownerName(o))}</option>`).join('')}</select>` : ''}</div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:2px">Worn in</span><div class="lk-spans">${spans || '<span class="f-static dim">—</span>'}</div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Pieces</span><div>
      <div class="lk-pieces">${pieces.map(p => `<div class="lk-piece" data-lk-piece="${esc(p.id)}" title="Open in Pieces"><span class="pc-st st-${p.status}">${esc(statusLabel(p.status))}</span>
        <span class="lk-pd">${esc(p.desc || '(no description)')}</span><span class="lk-pt">${esc([p.type, p.tag].filter(Boolean).join(' · '))}</span>
        <button class="lk-x" data-lk-unpiece="${esc(p.id)}" title="Take this piece out of the look (the piece stays in Pieces)">×</button></div>`).join('') || '<div class="f-static dim">No pieces yet</div>'}</div>
      <div class="lk-addp"><input class="mi-input" data-lk="newpiece" placeholder="New piece, e.g. Red sequin dress" spellcheck="true"><button class="mi-btn" data-lk-act="addpiece">Add</button></div>
      ${others.length ? `<select class="mi-select lk-add-sel" data-lk="addexisting"><option value="">+ Add a piece from another look…</option>${others.map(p => `<option value="${esc(p.id)}">${esc(p.desc || '(no description)')}${p.tag ? ' · ' + esc(p.tag) : ''}</option>`).join('')}</select>` : ''}
    </div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Board</span><div>
      ${(() => { const m = boardMiniHtml(l.board, 300, 160, { thumbs: true }); const n = boardItems(l).length;
        return `<div class="lk-board${m ? '' : ' empty'}" data-lk-act="board" role="button" title="Open the vision board">${m || '<span>No board yet: paste a picture (Ctrl+V), or open it to start</span>'}</div>
        <div class="lk-bact"><button class="mi-btn" data-lk-act="board">Open Board</button>${n ? `<span class="f-hint inline">${n} item${n === 1 ? '' : 's'}</span>` : ''}</div>`; })()}</div></div>
    ${typeof todoMiniHtml === 'function' ? todoMiniHtml({ lookId: l.id }) : ''}
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-lk="notes" rows="2" placeholder="Anything about this look">${esc(l.notes)}</textarea></div>
    <div class="cc-actions">
      ${l.ownerIds.length > 1 ? `<select class="mi-select lk-add-sel" data-lk="split" title="Give one of them a copy of this look of their own, to change"><option value="">Split for…</option>${l.ownerIds.map(o => `<option value="${esc(o)}">${esc(ownerName(o))}</option>`).join('')}</select>` : ''}
      <button class="mi-btn" data-lk-act="dup" title="A copy with the same pieces, worn by no one yet">Duplicate</button>
      <div class="tb-fill"></div>
      <button class="mi-btn mi-btn-stop" data-lk-act="delete">Delete Look</button></div>
  </div>`;
}

function ownerCardHtml(o) {
  const looks = looksOf(o).map(l => ({ l, sc: lookScenes(l, o) })).sort((a, b) => (a.sc.length ? doc.scenes.indexOf(a.sc[0]) : 1e6) - (b.sc.length ? doc.scenes.indexOf(b.sc[0]) : 1e6));
  const nIn = doc.scenes.filter(x => x.inIds.includes(o)).length;
  const need = doc.scenes.filter(x => x.inIds.includes(o) && !cellLookId(o, x.id));
  const looksHtml = looks.map(({ l, sc }) => `<div class="cc-item" data-lk-open="${esc(l.id)}"><span class="lk-dot" style="background:${l.color}"></span><span class="t-name">${esc(l.name)}${l.ownerIds.length > 1 ? ` <span class="pl-os">shared · ${l.ownerIds.length}</span>` : ''}</span><span class="t-meta">${sc.length ? esc(spanText(sc)) : 'not placed yet'}</span></div>`).join('');
  let top;
  if (isProd()) {
    const t = trackById(o), a = trackActors(t);
    const others = doc.people.filter(p => !p.crew && !t.actorIds.includes(p.id));
    const parent = t.splitFrom ? trackById(t.splitFrom) : null, kids = splitChildren(t);
    top = `<div class="cc-head"><div class="cc-sub">Track${parent ? ` · split from <button class="t-link" data-tr-go="${esc(parent.id)}">${esc(parent.name)}</button>` : t.source === 'role' ? ' · from Role / track' : ' · typed in'}</div><div class="cc-title">${esc(t.name)}</div></div>
      ${t.source === 'typed' ? `<div class="f-row"><span class="mi-label">Name</span><input class="mi-input" data-tr="name" value="${esc(t.name)}" spellcheck="false"></div>` : ''}
      <div class="f-row top"><span class="mi-label" style="padding-top:4px">Actors</span><div>
        <div class="chips">${a.map(p => `<span class="chip on lk-wearer"><button class="t-link" data-tr-person="${esc(p.id)}">${esc(fullName(p) || '(no name)')}</button>${t.source === 'typed' ? `<button class="lk-x" data-tr-unact="${esc(p.id)}" title="Take off this track">×</button>` : ''}</span>`).join('') || '<span class="f-static dim">(not cast)</span>'}</div>
        ${t.source === 'role' ? `<div class="f-hint">Everyone whose Role / track says “${esc(t.name)}”${kids.length ? ', except those split into their own tracks' : ''}. Change it on their card (or in MiKast). Recasting keeps this track and its looks.</div>`
          : others.length ? `<select class="mi-select lk-add-sel" data-tr="addactor"><option value="">+ Actor…</option>${others.map(p => `<option value="${esc(p.id)}">${esc(fullName(p) || '(no name)')}</option>`).join('')}</select>` : ''}</div></div>
      ${kids.length ? `<div class="f-row top"><span class="mi-label" style="padding-top:4px">Split into</span><div class="chips">${kids.map(k => `<button class="chip" data-tr-go="${esc(k.id)}">${esc(k.name)}</button>`).join('')}</div></div>` : ''}
      <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-tr="notes" rows="2">${esc(t.notes)}</textarea></div>`;
  } else {
    const p = personById(o);
    top = `<div class="cc-head"><div class="cc-sub">Singer · ${esc(p.part || 'no part')}</div><div class="cc-title">${esc(fullName(p) || '(no name)')}</div>
      <div class="cc-sub"><button class="t-link" data-tr-person="${esc(p.id)}">Open in People</button></div></div>`;
  }
  return `${top}
    <div class="f-row"><span class="mi-label">In</span><div class="f-static">${nIn} of ${doc.scenes.length} ${sceneWord(2)}${need.length ? ` · <span class="warn">${need.length} need${need.length === 1 ? 's' : ''} a look</span>` : ''}</div></div>
    <div class="f-sep"></div>
    <div class="mi-label">Looks</div>
    <div class="cc-list">${looksHtml || '<div class="f-static dim">No looks yet.</div>'}</div>
    <div class="cc-actions"><button class="mi-btn mi-btn-go" data-pl-act="ownerlook">+ Look</button>
      ${isProd() && trackActors(trackById(o)).length > 1 ? `<button class="mi-btn" data-pl-act="splittrack" title="One track for each actor, each starting with this track's Who's In and looks">Split Track…</button>` : ''}
      ${isProd() ? `<div class="tb-fill"></div><button class="mi-btn mi-btn-stop" data-pl-act="deltrack">Delete Track</button>` : ''}</div>`;
}

function sceneCardHtml(x) {
  const i = doc.scenes.indexOf(x);
  const ms = x.source === 'mistage';
  const ro = ms ? ' readonly title="This comes from MiStage: change it there, then Re-sync"' : '';
  const acts = [...new Set(doc.scenes.map(y => y.act).filter(Boolean))];
  const wear = ownerRows().map(o => ({ o, l: lookById(cellLookId(o, x.id)), inn: x.inIds.includes(o) })).filter(r => r.l || r.inn);
  return `<div class="cc-head"><div class="cc-sub">${esc(SceneWord(1))} ${i + 1} of ${doc.scenes.length}${ms ? ' · from MiStage' : ''}</div><div class="cc-title">${esc(sceneLabel(x))}</div></div>
    ${x.gone ? `<div class="mk-flag">⚠ Not in MiStage any more. Its looks are kept; delete it here once they’re moved.</div>` : ''}
    ${isProd() ? `<div class="f-row"><span class="mi-label">Act</span><input class="mi-input" data-sc="act" value="${esc(x.act)}" list="dlActs" placeholder="e.g. Act 1" spellcheck="false"${ro}><datalist id="dlActs">${acts.map(a => `<option value="${esc(a)}">`).join('')}</datalist></div>` : ''}
    <div class="f-row"><span class="mi-label">Name</span><input class="mi-input" data-sc="name" value="${esc(x.name)}" spellcheck="false"${ro}></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:2px">Who’s in</span><div class="lk-spans">${wear.map(r => `<div class="lk-span"><b>${esc(ownerName(r.o))}</b>: ${r.l ? `<span class="lk-dot" style="background:${r.l.color}"></span>${esc(r.l.name)}` : '<span class="pl-need">needs look</span>'}${r.l && !r.inn ? ' <span class="warn">⚠ not ticked in</span>' : ''}</div>`).join('') || '<span class="f-static dim">No one yet (Who’s In)</span>'}</div></div>
    <div class="cc-actions">
      ${ms && !x.gone ? '' : `<button class="mi-btn" data-sc-act="up"${i === 0 ? ' disabled' : ''}>▲ Up</button><button class="mi-btn" data-sc-act="down"${i === doc.scenes.length - 1 ? ' disabled' : ''}>▼ Down</button>`}
      <button class="mi-btn" data-sc-act="after">+ ${esc(SceneWord(1))} After</button>
      <div class="tb-fill"></div>
      ${ms && !x.gone ? '<span class="f-hint inline">From MiStage</span>' : '<button class="mi-btn mi-btn-stop" data-sc-act="delete">Delete</button>'}</div>`;
}

function linkCardHtml() {
  const ml = doc.mistageLink;
  if (!ml) return `<div class="cc-head"><div class="cc-title">MiStage</div></div><div class="f-static">Not linked. <button class="t-link" data-pl-act="mslink">Link to MiStage…</button></div>`;
  const n = doc.scenes.filter(x => x.source === 'mistage').length, g = doc.scenes.filter(x => x.gone).length;
  return `<div class="cc-head"><div class="cc-sub">MiStage link</div><div class="cc-title">${esc(ml.name)}</div></div>
    <div class="f-row"><span class="mi-label">File</span><div class="f-static mk-path" title="${esc(ml.path)}">${esc(ml.path)}</div></div>
    <div class="f-row"><span class="mi-label">Last sync</span><div class="f-static">${esc(ml.lastSync ? fmtWhen(ml.lastSync) : '—')}</div></div>
    <div class="f-row"><span class="mi-label">${esc(SceneWord(2))}</span><div class="f-static">${n} from MiStage${g ? ` · <span class="warn">${g} not there any more</span>` : ''}</div></div>
    <div class="f-hint">MiStage is only read. Its ${sceneWord(2)} keep MiStage’s names and order; ${sceneWord(2)} typed here stay where you put them. Checked each time this ${esc(fileNoun())} opens.</div>
    <div class="cc-actions"><button class="mi-btn mi-btn-go" data-pl-act="msresync">Re-sync</button><button class="mi-btn" data-pl-act="msfind">Find File…</button>
      <div class="tb-fill"></div><button class="mi-btn mi-btn-stop" data-pl-act="msunlink">Unlink</button></div>`;
}

// ── Selecting ─────────────────────────────────────────────────────────
function plotSelect(sel) { plotSel = sel; renderPlotMain(); renderPlotCard(); }
function plotSetTab(t) {
  plotTab = t; try { localStorage.setItem(PL_TAB_KEY, t); } catch (_) {}
  if (plotSel && ((t === 'scenes' && !['scene', 'link'].includes(plotSel.kind)) || (t === 'tracks' && plotSel.kind !== 'owner'))) plotSel = null;
  if (t === 'timeline' && plotSel && plotSel.kind === 'cells') plotSel = { kind: 'owner', id: plotSel.o };
  renderPlot();
}
function cellRange(o, i0, i1) {
  const vs = visibleScenes();
  const a = Math.min(i0, i1), b = Math.max(i0, i1);
  return vs.slice(a, b + 1).map(x => x.id);
}

// Mouse in the grids: drag along a row picks cells (plot) or ticks / unticks (Who's In)
let plDrag = null;            // { kind:'pick', o, i0 } | { kind:'tick', val }
plotMain.addEventListener('mousedown', e => {
  if (e.button !== 0) return;
  const td = e.target.closest('td.pl-cell');
  if (!td) return;
  e.preventDefault();
  if (isField(document.activeElement)) document.activeElement.blur();      // keys come back to the grid
  const o = td.dataset.o, sid = td.dataset.s, i = visibleScenes().findIndex(x => x.id === sid);
  if (plotTab === 'who') {
    const val = !isIn(o, sid);
    plDrag = { kind: 'tick', val };
    setIn(o, sid, val); td.classList.toggle('in', val); td.textContent = val ? '✓' : '';
    markDirty();
    return;
  }
  if (e.shiftKey && plotAnchor && plotAnchor.o === o) {
    plotSelect({ kind: 'cells', o, ids: cellRange(o, plotAnchor.i, i) });
  } else {
    plotAnchor = { o, i };
    plDrag = { kind: 'pick', o, i0: i, i1: i };
    plotSel = { kind: 'cells', o, ids: [sid] };
    paintPick();
  }
});
plotMain.addEventListener('mouseover', e => {
  if (!plDrag) return;
  const td = e.target.closest('td.pl-cell');
  if (!td) return;
  if (plDrag.kind === 'tick') {
    if (isIn(td.dataset.o, td.dataset.s) !== plDrag.val) { setIn(td.dataset.o, td.dataset.s, plDrag.val); td.classList.toggle('in', plDrag.val); td.textContent = plDrag.val ? '✓' : ''; markDirty(); }
    return;
  }
  if (td.dataset.o !== plDrag.o) return;
  const i = visibleScenes().findIndex(x => x.id === td.dataset.s);
  if (i === plDrag.i1) return;
  plDrag.i1 = i;
  plotSel = { kind: 'cells', o: plDrag.o, ids: cellRange(plDrag.o, plDrag.i0, i) };
  paintPick();
});
function paintPick() {
  plotMain.querySelectorAll('td.pl-cell.sel').forEach(td => td.classList.remove('sel'));
  plotMain.querySelectorAll('.pl-owner.sel, .pl-scene.sel').forEach(th => th.classList.remove('sel'));
  if (!plotSel || plotSel.kind !== 'cells') return;
  const ids = new Set(plotSel.ids);
  plotMain.querySelectorAll(`td.pl-cell[data-o="${CSS.escape(plotSel.o)}"]`).forEach(td => { if (ids.has(td.dataset.s)) td.classList.add('sel'); });
  const th = plotMain.querySelector(`.pl-owner[data-owner="${CSS.escape(plotSel.o)}"]`); if (th) th.classList.add('sel');
}
window.addEventListener('mouseup', () => {
  if (!plDrag) return;
  const d = plDrag; plDrag = null;
  if (d.kind === 'tick') { renderPlotToolbar(); if (plotSel) renderPlotCard(); return; }
  plotAnchor = { o: d.o, i: d.i0 };
  renderPlotCard();
});
plotMain.addEventListener('change', e => { if (e.target.id === 'tlOwner') timelineSetOwner(e.target.value); });
plotMain.addEventListener('dblclick', e => {
  if (plotTab !== 'plot' || !e.target.closest('td.pl-cell')) return;
  const sel = document.getElementById('plLookSel');
  if (sel) { sel.focus(); try { sel.showPicker(); } catch (_) {} }
});
plotMain.addEventListener('click', e => {
  const tab = e.target.closest('[data-ptab]');
  if (tab) { plotSetTab(tab.dataset.ptab); return; }
  const tl = e.target.closest('[data-tl]');
  if (tl) { const rows = ownerRows(), i = rows.indexOf(plotTlOwner) + (tl.dataset.tl === 'next' ? 1 : -1); if (rows[i]) timelineSetOwner(rows[i]); return; }
  const tc = e.target.closest('[data-tl-look]');
  if (tc) { plotSel = { kind: 'look', id: tc.dataset.tlLook }; renderPlotCard(); openBoard(tc.dataset.tlLook, plotTlOwner); return; }
  const oh = e.target.closest('.pl-owner');
  if (oh) {
    const o = oh.dataset.owner;
    if (plotTab === 'who') {
      const vs = visibleScenes(), all = vs.every(x => x.inIds.includes(o));
      vs.forEach(x => setIn(o, x.id, !all)); markDirty(); renderPlotMain(); renderPlotToolbar();
      return;
    }
    plotSelect({ kind: 'owner', id: o }); return;
  }
  const sh = e.target.closest('.pl-scene');
  if (sh) {
    const sid = sh.dataset.scene;
    if (plotTab === 'who') {
      const rows = ownerRows(), x = sceneById(sid), all = rows.every(o => x.inIds.includes(o));
      rows.forEach(o => setIn(o, sid, !all)); markDirty(); renderPlotMain(); renderPlotToolbar();
      return;
    }
    plotSelect({ kind: 'scene', id: sid }); return;
  }
  const sr = e.target.closest('[data-pscene]');
  if (sr) { plotSelect({ kind: 'scene', id: sr.dataset.pscene }); return; }
  const lr = e.target.closest('[data-plink]');
  if (lr) { plotSelect(doc.mistageLink ? { kind: 'link' } : null); if (!doc.mistageLink) msLink(); return; }
  const tr = e.target.closest('[data-powner]');
  if (tr) { plotSelect({ kind: 'owner', id: tr.dataset.powner }); return; }
});
plotMain.addEventListener('contextmenu', e => {
  const td = e.target.closest('td.pl-cell');
  if (!td || plotTab !== 'plot') return;
  e.preventDefault();
  const o = td.dataset.o, sid = td.dataset.s;
  if (!(plotSel && plotSel.kind === 'cells' && plotSel.o === o && plotSel.ids.includes(sid))) { plotAnchor = { o, i: visibleScenes().findIndex(x => x.id === sid) }; plotSelect({ kind: 'cells', o, ids: [sid] }); }
  openPlotMenu(e.clientX, e.clientY);
});

// ── Right-click menu ──────────────────────────────────────────────────
const plMenu = document.getElementById('plMenu');
function plotMenuOpen() { return plMenu.classList.contains('open'); }
function closePlotMenu() { plMenu.classList.remove('open'); }
function openPlotMenu(x, y) {
  const s = plotSel; if (!s || s.kind !== 'cells') return;
  const mine = looksOf(s.o);
  const allIn = s.ids.every(id => isIn(s.o, id));
  plMenu.innerHTML = `<div class="pm-title">${esc(ownerName(s.o))} · ${s.ids.length === 1 ? esc(sceneById(s.ids[0]).name) : s.ids.length + ' ' + sceneWord(2)}</div>
    ${mine.map(l => `<button class="menu-item" data-pm-look="${esc(l.id)}"><span><span class="lk-dot" style="background:${l.color}"></span>${esc(l.name)}</span></button>`).join('')}
    <button class="menu-item" data-pm="new"><span>New Look…</span></button>
    ${(() => { const ls = [...new Set(s.ids.map(id => cellLookId(s.o, id)))]; return ls.length === 1 && ls[0] ? `<div class="menu-sep"></div><button class="menu-item" data-pm="board" data-pm-board="${esc(ls[0])}"><span>Open Board</span><span class="menu-hint">${esc(lookById(ls[0]).name)}</span></button>` : ''; })()}
    <div class="menu-sep"></div>
    <button class="menu-item" data-pm="clear"><span>Clear the look</span><span class="menu-hint">Delete</span></button>
    <button class="menu-item" data-pm="in"><span>${allIn ? 'Not in' : 'In'} ${s.ids.length === 1 ? 'this ' + sceneWord(1) : 'these ' + sceneWord(2)}</span><span class="menu-hint">Space</span></button>`;
  plMenu.classList.add('open');
  const r = plMenu.getBoundingClientRect();
  plMenu.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px';
  plMenu.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';
}
plMenu.addEventListener('click', e => {
  const b = e.target.closest('.menu-item'); if (!b) return;
  closePlotMenu();
  if (b.dataset.pmLook) setCellsLook(b.dataset.pmLook);
  else if (b.dataset.pm === 'new') newLookForCells();
  else if (b.dataset.pm === 'board') openBoard(b.dataset.pmBoard, plotSel && plotSel.o);
  else if (b.dataset.pm === 'clear') setCellsLook('');
  else if (b.dataset.pm === 'in') toggleCellsIn();
});
document.addEventListener('pointerdown', e => { if (plotMenuOpen() && !plMenu.contains(e.target)) closePlotMenu(); }, true);

// ── Changes ───────────────────────────────────────────────────────────
function plotChanged() { markDirty(); renderPlotMain(); renderPlotCard(); renderPlotToolbar(); if (typeof renderPieces === 'function' && mode === 'pieces') renderPieces(); }
function setCellsLook(lookId) {
  const s = plotSel; if (!s || s.kind !== 'cells') return;
  s.ids.forEach(id => setCell(s.o, id, lookId));
  plotChanged();
}
function toggleCellsIn() {
  const s = plotSel; if (!s || s.kind !== 'cells') return;
  const all = s.ids.every(id => isIn(s.o, id));
  s.ids.forEach(id => setIn(s.o, id, !all));
  plotChanged();
}
function makeLook(name, ownerIds) {
  const l = { id: uid(), name: name.trim() || 'Look', color: nextLookColor(), ownerIds: [...ownerIds], pieceIds: [], notes: '', board: null };
  doc.looks.push(l);
  return l;
}
async function newLookForCells() {
  const s = plotSel; if (!s || s.kind !== 'cells') return;
  const n = looksOf(s.o).length + 1;
  const name = await plAskText({ title: 'New Look', sub: `${ownerName(s.o)} · ${spanText(s.ids.map(sceneById))}`, label: 'Look name', value: `Look ${n}`, ok: 'Make Look' });
  if (name == null) return;
  const l = makeLook(name, [s.o]);
  s.ids.forEach(id => setCell(s.o, id, l.id));
  plotChanged();
}
async function newLookForOwner(o) {
  const n = looksOf(o).length + 1;
  const name = await plAskText({ title: 'New Look', sub: ownerName(o), label: 'Look name', value: `Look ${n}`, ok: 'Make Look' });
  if (name == null) return;
  const l = makeLook(name, [o]);
  plotSelect({ kind: 'look', id: l.id });
  markDirty(); renderPlotToolbar();
}
async function plotAdd() {
  if (plotTab === 'scenes') { addScene(plotSel && plotSel.kind === 'scene' ? plotSel.id : null); return; }
  if (plotTab === 'tracks') {
    const name = await plAskText({ title: 'New Track', sub: 'For a track nobody has as their Role / track yet (an understudy, a swing)', label: 'Track name', value: '', ok: 'Add Track' });
    if (name == null || !name.trim()) return;
    const t = { id: uid(), name: name.trim(), source: 'typed', actorIds: [], notes: '', except: [], splitFrom: '' };
    doc.tracks.push(t);
    markDirty();
    plotSelect({ kind: 'owner', id: t.id });
    return;
  }
  const s = plotSel;
  const o = s && (s.kind === 'cells' ? s.o : s.kind === 'owner' ? s.id : '');
  if (s && s.kind === 'cells') { newLookForCells(); return; }
  if (o) { newLookForOwner(o); return; }
  toast(`Pick a ${ownerWord(1)} first: click their name or a cell in their row.`, '');
}

function splitLook(l, o) {
  const l2 = { id: uid(), name: `${l.name} (${ownerName(o)})`, color: nextLookColor(), ownerIds: [o], pieceIds: l.pieceIds.slice(), notes: l.notes, board: copyBoard(l.board) };
  doc.looks.push(l2);
  l.ownerIds = l.ownerIds.filter(x => x !== o);
  Object.keys(doc.plot[o] || {}).forEach(sid => { if (doc.plot[o][sid] === l.id) doc.plot[o][sid] = l2.id; });
  return l2;
}
async function deleteLook(l) {
  const cells = Object.keys(doc.plot).reduce((n, o) => n + Object.values(doc.plot[o]).filter(v => v === l.id).length, 0);
  const only = l.pieceIds.filter(pid => !doc.looks.some(x => x !== l && x.pieceIds.includes(pid))).length;
  const ok = await ask(`Delete the look “${l.name}”?`,
    (cells ? `It comes off ${cells} cell${cells === 1 ? '' : 's'} of the plot. ` : '') + (only ? `Its ${only} piece${only === 1 ? '' : 's'} stay${only === 1 ? 's' : ''} in Pieces, in no look.` : ''),
    [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  Object.keys(doc.plot).forEach(o => Object.keys(doc.plot[o]).forEach(sid => { if (doc.plot[o][sid] === l.id) setCell(o, sid, ''); }));
  if (typeof todoForgetLook === 'function') todoForgetLook(l);         // fittings.js
  doc.looks = doc.looks.filter(x => x !== l);
  if (plotSel && plotSel.kind === 'look') plotSel = null;
  plotChanged();
}
function unwear(l, o) {
  Object.keys(doc.plot[o] || {}).forEach(sid => { if (doc.plot[o][sid] === l.id) setCell(o, sid, ''); });
  l.ownerIds = l.ownerIds.filter(x => x !== o);
}
function newPiece(fields) {
  const p = Object.assign({ id: uid(), tag: '', type: doc.pieceTypes[0] || 'Garment', desc: '', color: '', size: '', source: '', status: 'needed', location: '', cost: '', notes: '', added: new Date().toISOString(), photos: [] }, fields || {});
  doc.pieces.push(p);
  return p;
}

// The card's events
plotCard.addEventListener('input', e => {
  const el = e.target;
  const lk = el.closest('[data-look]'), l = lk && lookById(lk.dataset.look);
  if (l && (el.dataset.lk === 'name' || el.dataset.lk === 'notes')) {
    l[el.dataset.lk] = el.value; markDirty();
    if (el.dataset.lk === 'name') { const t = plotCard.querySelector('.cc-title'); if (plotSel.kind === 'look' && t) t.textContent = l.name; plQueueMain(); }
    return;
  }
  const tr = plotSel && plotSel.kind === 'owner' && isProd() ? trackById(plotSel.id) : null;
  if (tr && (el.dataset.tr === 'name' || el.dataset.tr === 'notes')) { tr[el.dataset.tr] = el.value; markDirty(); if (el.dataset.tr === 'name') { const t = plotCard.querySelector('.cc-title'); if (t) t.textContent = tr.name; plQueueMain(); } return; }
  const sc = plotSel && plotSel.kind === 'scene' ? sceneById(plotSel.id) : null;
  if (sc && el.dataset.sc && !el.readOnly) { sc[el.dataset.sc] = el.value; markDirty(); const t = plotCard.querySelector('.cc-title'); if (t) t.textContent = sceneLabel(sc); plQueueMain(); }
});
let plMainQueued = false;
function plQueueMain() { if (plMainQueued) return; plMainQueued = true; requestAnimationFrame(() => { plMainQueued = false; renderPlotMain(); renderPlotToolbar(); }); }
plotCard.addEventListener('change', e => {
  const el = e.target;
  // Trim when a box is left
  if (el.tagName === 'INPUT' && el.type !== 'checkbox' && (el.dataset.lk === 'name' || el.dataset.tr === 'name' || el.dataset.sc)) {
    const v = el.value.trim();
    const lk = el.closest('[data-look]'), l = lk && lookById(lk.dataset.look);
    if (el.dataset.lk === 'name' && l) l.name = v || 'Look';
    if (el.dataset.tr === 'name') { const t = trackById(plotSel.id); if (t) t.name = v || 'Track'; }
    if (el.dataset.sc) { const x = sceneById(plotSel.id); if (x && !el.readOnly) x[el.dataset.sc] = el.dataset.sc === 'name' ? (v || SceneWord(1)) : v; }
    renderPlotMain(); renderPlotCard(); renderPlotToolbar();
    return;
  }
  if (el.dataset.pl === 'in') { toggleCellsIn(); return; }
  if (el.dataset.pl === 'setlook') { setCellsLook(el.value); return; }
  const lk = el.closest('[data-look]'), l = lk && lookById(lk.dataset.look);
  if (l && el.dataset.lk === 'addwearer' && el.value) { if (!l.ownerIds.includes(el.value)) l.ownerIds.push(el.value); plotChanged(); return; }
  if (l && el.dataset.lk === 'addexisting' && el.value) { if (!l.pieceIds.includes(el.value)) l.pieceIds.push(el.value); plotChanged(); return; }
  if (l && el.dataset.lk === 'split' && el.value) {
    const o = el.value, l2 = splitLook(l, o);
    if (plotSel.kind === 'look') plotSel = { kind: 'look', id: l2.id };
    plotChanged();
    toast(`${ownerName(o)} has their own copy now: “${l2.name}”. It starts with the same pieces; replace the ones that differ.`, 'ok');
    return;
  }
  if (el.dataset.tr === 'addactor' && el.value) { const t = trackById(plotSel.id); if (t && !t.actorIds.includes(el.value)) t.actorIds.push(el.value); plotChanged(); }
});
plotCard.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.dataset && e.target.dataset.lk === 'newpiece') { e.preventDefault(); addPieceFromCard(e.target); }
});
function addPieceFromCard(inp) {
  const lk = inp.closest('[data-look]'), l = lk && lookById(lk.dataset.look);
  if (!l) return;
  const desc = inp.value.trim();
  if (!desc) { inp.focus(); return; }
  const p = newPiece({ desc });
  l.pieceIds.push(p.id);
  plotChanged();
  const again = plotCard.querySelector(`[data-look="${CSS.escape(l.id)}"] [data-lk="newpiece"]`);
  if (again) again.focus();
}
plotCard.addEventListener('click', async e => {
  const t = e.target;
  const lk = t.closest('[data-look]'), l = lk && lookById(lk.dataset.look);
  if (t.closest('[data-lk-color]') && l) { l.color = t.closest('[data-lk-color]').dataset.lkColor; plotChanged(); return; }
  if (t.closest('[data-lk-unwear]') && l) {
    const o = t.closest('[data-lk-unwear]').dataset.lkUnwear;
    const n = Object.values(doc.plot[o] || {}).filter(v => v === l.id).length;
    if (n) {
      const ok = await ask(`Take ${ownerName(o)} off “${l.name}”?`, `The look comes off their ${n} ${sceneWord(n)} in the plot.`, [{ label: 'Cancel', value: false }, { label: 'Take Off', value: true, cls: 'mi-btn-go' }], false);
      if (!ok) return;
    }
    unwear(l, o); plotChanged(); return;
  }
  if (t.closest('[data-lk-owner]')) { plotSelect({ kind: 'owner', id: t.closest('[data-lk-owner]').dataset.lkOwner }); return; }
  if (t.closest('[data-lk-unpiece]') && l) { const pid = t.closest('[data-lk-unpiece]').dataset.lkUnpiece; l.pieceIds = l.pieceIds.filter(x => x !== pid); boardForgetPiece(pid, l.id); plotChanged(); return; }
  if (t.closest('[data-lk-piece]')) { if (typeof piecesOpen === 'function') piecesOpen(t.closest('[data-lk-piece]').dataset.lkPiece); return; }
  if (t.closest('[data-lk-open]')) { plotSelect({ kind: 'look', id: t.closest('[data-lk-open]').dataset.lkOpen }); return; }
  if (t.closest('[data-tr-go]')) { plotSelect({ kind: 'owner', id: t.closest('[data-tr-go]').dataset.trGo }); return; }
  if (t.closest('[data-tr-unact]')) {
    const tr = trackById(plotSel.id), pid = t.closest('[data-tr-unact]').dataset.trUnact;
    tr.actorIds = tr.actorIds.filter(x => x !== pid);
    const parent = tr.splitFrom ? trackById(tr.splitFrom) : null;          // back on the track they were split from
    if (parent && parent.source === 'role') parent.except = parent.except.filter(x => x !== pid);
    plotChanged(); return;
  }
  if (t.closest('[data-tr-person]')) { const p = personById(t.closest('[data-tr-person]').dataset.trPerson); if (p) { setMode('people'); showPerson(p); } return; }
  const la = t.closest('[data-lk-act]');
  if (la && l) {
    const a = la.dataset.lkAct;
    if (a === 'addpiece') addPieceFromCard(lk.querySelector('[data-lk="newpiece"]'));
    else if (a === 'board') openBoard(l.id, plotSel && plotSel.kind === 'cells' ? plotSel.o : plotTab === 'timeline' ? plotTlOwner : '');
    else if (a === 'dup') {
      const c = { id: uid(), name: l.name + ' copy', color: nextLookColor(), ownerIds: [], pieceIds: l.pieceIds.slice(), notes: l.notes, board: copyBoard(l.board) };
      doc.looks.push(c); markDirty(); plotSelect({ kind: 'look', id: c.id }); renderPlotToolbar();
    }
    else if (a === 'delete') deleteLook(l);
    return;
  }
  const pa = t.closest('[data-pl-act]');
  if (pa) {
    const a = pa.dataset.plAct;
    if (a === 'newlook') newLookForCells();
    else if (a === 'owner') plotSelect({ kind: 'owner', id: plotSel.o });
    else if (a === 'ownerlook') newLookForOwner(plotSel.id);
    else if (a === 'deltrack') deleteTrack(trackById(plotSel.id));
    else if (a === 'splittrack') splitTrackCmd(trackById(plotSel.id));
    else if (a === 'mslink') msLink();
    else if (a === 'msresync') msResync(false);
    else if (a === 'msfind') msFind();
    else if (a === 'msunlink') msUnlink();
    return;
  }
  const sa = t.closest('[data-sc-act]');
  if (sa) {
    const x = sceneById(plotSel.id), i = doc.scenes.indexOf(x), a = sa.dataset.scAct;
    if (a === 'up' && i > 0) { doc.scenes.splice(i, 1); doc.scenes.splice(i - 1, 0, x); plotChanged(); }
    else if (a === 'down' && i < doc.scenes.length - 1) { doc.scenes.splice(i, 1); doc.scenes.splice(i + 1, 0, x); plotChanged(); }
    else if (a === 'after') addScene(x.id);
    else if (a === 'delete') deleteScene(x);
  }
});

async function deleteTrack(t) {
  if (t.source === 'role' && roleHolders(t).length) {
    toast(trackActors(t).length ? `Someone still has “${t.name}” as their Role / track. Change that on their card first.`
      : `“${t.name}” is everyone’s Role / track, split into their own tracks; it would come straight back. With nothing on it, it isn’t a row in the plot.`, 'err');
    return;
  }
  const nl = Object.keys(doc.plot[t.id] || {}).length;
  const ok = await ask(`Delete the track “${t.name}”?`, (nl ? `Its ${nl} plot cell${nl === 1 ? '' : 's'} are cleared and it comes off its looks. ` : '') + 'The looks and pieces themselves stay.',
    [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  plotForgetOwner(t.id);
  doc.tracks = doc.tracks.filter(x => x !== t);
  // A split track's actors go back onto the track they came from
  const parent = t.splitFrom ? trackById(t.splitFrom) : null;
  if (parent && parent.source === 'role') parent.except = parent.except.filter(x => !t.actorIds.includes(x));
  doc.tracks.forEach(x => { if (x.splitFrom === t.id) x.splitFrom = ''; });
  // A role track that's deleted would come back at once if someone gets the role again: that's wanted
  plotSel = null;
  plotChanged();
}

// ── Split Track (Mike, 2026-11-03) ────────────────────────────────────
async function splitTrackCmd(t) {
  if (!t) return;
  const actors = trackActors(t);
  if (actors.length < 2) { toast('Split Track needs a track with two or more actors.', ''); return; }
  const nIn = doc.scenes.filter(x => x.inIds.includes(t.id)).length, looks = looksOf(t.id);
  const v = await plDialog({ title: `Split “${t.name}”`, ok: 'Split',
    sub: `Each actor ticked gets a track of their own, starting with ${t.name}’s ${nIn} ${sceneWord(nIn)} in Who’s In${looks.length ? ` and its ${looks.length} look${looks.length === 1 ? '' : 's'}` : ''}. Then untick the ${sceneWord(2)} they aren’t in.`,
    html: `<div class="sp-list">${actors.map(p => `<label class="f-check"><input type="checkbox" data-sp="${esc(p.id)}" checked> ${esc(fullName(p) || '(no name)')}</label>`).join('')}</div>
      ${looks.length ? `<div class="f-sep"></div><div class="mi-label">Looks</div>
        <label class="f-check"><input type="radio" name="spLooks" value="share" checked> Share ${looks.length === 1 ? 'the look' : 'the looks'} <span class="f-hint inline">one look worn by them all; Split it later for anyone whose costume differs</span></label>
        <label class="f-check"><input type="radio" name="spLooks" value="copy"> Give each their own copy <span class="f-hint inline">to change one person’s costume without the others</span></label>` : ''}`,
    value: () => ({ ids: [...plBody.querySelectorAll('[data-sp]')].filter(c => c.checked).map(c => c.dataset.sp),
      copy: !!plBody.querySelector('input[name="spLooks"][value="copy"]:checked') }) });
  if (!v || !v.ids.length) return;
  const made = splitTrack(t, v.ids, v.copy);
  plotSel = { kind: 'owner', id: made[0] };
  plotChanged();
  toast(`${made.length} track${made.length === 1 ? '' : 's'} split from “${t.name}”.${trackActors(t).length ? '' : ` ${t.name} has no one left; it’s no longer a row in the plot.`}`, 'ok');
}
// Returns the new tracks' ids, in actor order
function splitTrack(t, personIds, copyLooks) {
  const everyone = trackActors(t).every(p => personIds.includes(p.id));
  const taken = new Set(doc.tracks.map(x => x.name.toLowerCase()));
  const ids = [];
  personIds.map(personById).filter(Boolean).forEach(p => {
    let name = `${t.name} – ${fullName(p) || 'Actor'}`, n = 2;
    while (taken.has(name.toLowerCase())) name = `${t.name} – ${fullName(p) || 'Actor'} (${n++})`;
    taken.add(name.toLowerCase());
    const nt = { id: uid(), name, source: 'typed', actorIds: [p.id], notes: '', except: [], splitFrom: t.id };
    doc.tracks.push(nt);
    ids.push(nt.id);
    if (t.source === 'role') { if (!t.except.includes(p.id)) t.except.push(p.id); }
    else t.actorIds = t.actorIds.filter(x => x !== p.id);
    // Who's In and the plot: the same as the track's
    doc.scenes.forEach(x => { if (x.inIds.includes(t.id)) x.inIds.push(nt.id); });
    const row = doc.plot[t.id] || {};
    // Looks: shared (the new track wears the same ones), or a copy of each for this actor, placed or not
    const copies = new Map();
    looksOf(t.id).forEach(l => {
      if (!copyLooks) { if (!l.ownerIds.includes(nt.id)) l.ownerIds.push(nt.id); return; }
      const c = { id: uid(), name: `${l.name} (${fullName(p) || 'Actor'})`, color: nextLookColor(), ownerIds: [nt.id], pieceIds: l.pieceIds.slice(), notes: l.notes, board: copyBoard(l.board) };
      doc.looks.push(c); copies.set(l.id, c.id);
    });
    Object.keys(row).forEach(sid => setCell(nt.id, sid, copyLooks ? copies.get(row[sid]) || row[sid] : row[sid]));
  });
  // Everyone gone: the old row's ticks and cells go (the looks stay, worn by the new tracks)
  if (everyone) {
    const own = looksOf(t.id);
    delete doc.plot[t.id];
    doc.scenes.forEach(x => { x.inIds = x.inIds.filter(y => y !== t.id); });
    doc.looks.forEach(l => { l.ownerIds = l.ownerIds.filter(y => y !== t.id); });
    // with copies, the originals worn by no one now are gone (every copy has their pieces, notes and board)
    if (copyLooks) { const drop = new Set(own.filter(l => !l.ownerIds.length).map(l => l.id)); doc.looks = doc.looks.filter(l => !drop.has(l.id)); }
  }
  return ids;
}

// ── Scenes ────────────────────────────────────────────────────────────
function addScene(afterId) {
  const at = afterId ? doc.scenes.findIndex(x => x.id === afterId) : doc.scenes.length - 1;
  const prev = doc.scenes[at];
  const act = isProd() ? (prev ? prev.act : 'Act 1') : '';
  const nInAct = doc.scenes.filter(x => x.act === act).length;
  const x = { id: uid(), act, name: isProd() ? `Scene ${nInAct + 1}` : `Song ${doc.scenes.length + 1}`, source: 'typed', mistageId: '', inIds: [], gone: false };
  doc.scenes.splice(at + 1, 0, x);
  if (plotTab !== 'scenes') plotTab = 'scenes';
  markDirty();
  plotSelect({ kind: 'scene', id: x.id });
  renderPlotToolbar();
  const inp = plotCard.querySelector('[data-sc="name"]'); if (inp) { inp.focus(); inp.select(); }
}
async function deleteScene(x) {
  const n = Object.keys(doc.plot).filter(o => doc.plot[o][x.id]).length;
  const ok = await ask(`Delete “${sceneLabel(x)}”?`, (n ? `${n} ${ownerWord(n)} wear a look in it; that comes off the plot (the looks stay). ` : '') + (x.inIds.length ? 'Its Who’s In ticks go too.' : ''),
    [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const i = doc.scenes.indexOf(x);
  Object.keys(doc.plot).forEach(o => setCell(o, x.id, ''));
  doc.scenes.splice(i, 1);
  const next = doc.scenes[i] || doc.scenes[i - 1];
  plotSel = next ? { kind: 'scene', id: next.id } : null;
  plotChanged();
}

// Paste a list: one per line; "Act …" lines start an act (Play / Musical)
function parseSceneList(text) {
  const out = [];
  let act = isProd() ? ((doc.scenes[doc.scenes.length - 1] || {}).act || 'Act 1') : '';
  String(text || '').split(/\r?\n/).map(l => l.replace(/^\s*(?:[-*•·]|\d+[.)])\s+/, '').trim()).filter(Boolean).forEach(l => {
    if (isProd() && /^act\s+\w+\s*:?$/i.test(l)) { act = l.replace(/\s*:$/, ''); return; }
    const m = isProd() ? /^(act\s+[\w]+)\s*[›>:,\-–]\s*(.+)$/i.exec(l) : null;
    if (m) { act = m[1]; out.push({ act, name: m[2].trim() }); return; }
    out.push({ act, name: l.slice(0, 120) });
  });
  return out;
}
async function plotPaste() {
  const res = await plDialog({
    title: `Paste a List of ${SceneWord(2)}`,
    sub: isProd() ? 'One per line. A line like “Act 2” starts a new act; “Act 1: Opening” works too.' : 'One song per line, in show order.',
    html: `<textarea class="mi-input pl-paste" id="plPasteText" rows="10" placeholder="${isProd() ? 'Act 1\nScene 1 - The Train\nScene 2 - River City\nAct 2\nScene 1 - The Footbridge' : 'Opener\nBallad\nCloser'}"></textarea><div class="f-hint" id="plPasteCount">Nothing yet.</div>`,
    ok: 'Add',
    onInput: () => {
      const list = parseSceneList(document.getElementById('plPasteText').value);
      const acts = new Set(list.map(x => x.act));
      document.getElementById('plPasteCount').textContent = list.length ? `${list.length} ${sceneWord(list.length)}${isProd() ? ` in ${acts.size} act${acts.size === 1 ? '' : 's'}` : ''}, added at the end.` : 'Nothing yet.';
    },
    value: () => document.getElementById('plPasteText').value
  });
  if (res == null) return;
  const list = parseSceneList(res);
  if (!list.length) return;
  list.forEach(x => doc.scenes.push({ id: uid(), act: x.act, name: x.name, source: 'typed', mistageId: '', inIds: [], gone: false }));
  markDirty();
  plotSel = null;
  renderPlot();
  toast(`${list.length} ${sceneWord(list.length)} added`, 'ok');
}

// ── MiStage link (Decision 16) ────────────────────────────────────────
// Dramatic files: Act › Scene. Show Choir files: their songs (measures left out).
function msWantKind() { return isProd() ? 'dramatic' : 'showchoir'; }
function msItems(stage) {
  if (stage.kind === 'dramatic') return stage.acts.flatMap(a => a.scenes.map(x => ({ mid: x.id, act: a.name || 'Act', name: x.name || 'Scene' })));
  return stage.acts.map(a => ({ mid: a.id, act: '', name: a.name || 'Song' }));
}
function msPlan(stage) {
  const items = msItems(stage);
  const byMid = new Map(doc.scenes.filter(x => x.source === 'mistage').map(x => [x.mistageId, x]));
  const plan = { stage, items, add: [], match: [], rename: [], gone: [], back: [], map: new Map() };
  const typedFree = doc.scenes.filter(x => x.source === 'typed');
  const key = (a, n) => `${String(a).trim().toLowerCase()}|${String(n).trim().toLowerCase()}`;
  items.forEach(it => {
    const x = byMid.get(it.mid);
    if (x) {
      plan.map.set(it.mid, x);
      if (x.gone) plan.back.push(x);
      if (x.act !== it.act || x.name !== it.name) plan.rename.push({ x, act: it.act, name: it.name });
      return;
    }
    // A scene typed before the link, with the same act and name, becomes this one (its looks stay)
    const i = typedFree.findIndex(y => key(y.act, y.name) === key(it.act, it.name));
    if (i >= 0) { const y = typedFree.splice(i, 1)[0]; plan.match.push({ x: y, it }); plan.map.set(it.mid, y); return; }
    plan.add.push(it);
  });
  const mids = new Set(items.map(i => i.mid));
  doc.scenes.filter(x => x.source === 'mistage' && !x.gone && !mids.has(x.mistageId)).forEach(x => plan.gone.push(x));
  // The new order: MiStage's, with typed (and gone) scenes kept after the scene they followed
  const order = [];
  const floaters = new Map();               // mistage scene id (or '') -> scenes that follow it
  let anchor = '';
  doc.scenes.forEach(x => {
    if (x.source === 'mistage' && mids.has(x.mistageId)) { anchor = x.mistageId; return; }
    if (plan.match.some(m => m.x === x)) { anchor = plan.match.find(m => m.x === x).it.mid; return; }
    if (!floaters.has(anchor)) floaters.set(anchor, []);
    floaters.get(anchor).push(x);
  });
  (floaters.get('') || []).forEach(x => order.push({ x }));
  items.forEach(it => {
    order.push(plan.map.has(it.mid) ? { x: plan.map.get(it.mid), it } : { it, isNew: true });
    (floaters.get(it.mid) || []).forEach(x => order.push({ x }));
  });
  plan.order = order;
  const oldIds = doc.scenes.map(x => x.id).join(',');
  plan.moved = !plan.add.length && order.map(o => o.x ? o.x.id : '').join(',') !== oldIds;
  plan.count = plan.add.length + plan.match.length + plan.rename.length + plan.gone.length + plan.back.length + (plan.moved ? 1 : 0);
  return plan;
}
function msApply(plan, path) {
  const now = new Date().toISOString();
  plan.rename.forEach(r => { r.x.act = r.act; r.x.name = r.name; });
  plan.match.forEach(m => { Object.assign(m.x, { source: 'mistage', mistageId: m.it.mid, act: m.it.act, name: m.it.name, gone: false }); });
  plan.back.forEach(x => { x.gone = false; });
  plan.gone.forEach(x => { x.gone = true; });
  doc.scenes = plan.order.map(o => o.x || { id: uid(), act: o.it.act, name: o.it.name, source: 'mistage', mistageId: o.it.mid, inIds: [], gone: false });
  const st = plan.stage;
  doc.mistageLink = { path: path || (doc.mistageLink && doc.mistageLink.path) || '', stageId: st.id, name: st.name, kind: st.kind, savedAt: st.savedAt, lastSync: now };
  markDirty();
  renderPlot();
}
function msPreviewHtml(plan) {
  const sec = (t, rows) => rows.length ? `<div class="mk-sec"><div class="mk-sec-title">${esc(t)} <span>${rows.length}</span></div><div class="mk-rows">${rows.map(r => `<div class="mk-row">${r}</div>`).join('')}</div></div>` : '';
  const lab = (a, n) => esc(isProd() && a ? `${a} › ${n}` : n);
  return `<div class="mk-list mi-scroll">
    ${sec('Added', plan.add.map(it => lab(it.act, it.name)))}
    ${sec(`Matched to ${sceneWord(2)} typed here`, plan.match.map(m => lab(m.it.act, m.it.name)))}
    ${sec('Renamed', plan.rename.map(r => `${lab(r.x.act, r.x.name)} → ${lab(r.act, r.name)}`))}
    ${sec('Not in MiStage any more (kept here, flagged)', plan.gone.map(x => lab(x.act, x.name)))}
    ${sec('Back in MiStage', plan.back.map(x => lab(x.act, x.name)))}
    ${plan.moved ? sec('Order', [`The ${sceneWord(2)} follow MiStage’s order.`]) : ''}
    ${plan.count ? '' : '<div class="f-static dim" style="padding:10px 0">Already up to date.</div>'}</div>`;
}
async function msLink() {
  if (doc.mistageLink) { msResync(false); return; }
  let r;
  try { r = await bridge.mistage.pick(); } catch (err) { r = { error: cleanErr(err) }; }
  if (!r || r.canceled) return;
  if (r.error) { toast(r.error, 'err'); return; }
  if (r.stage.kind !== msWantKind()) {
    toast(`That is a MiStage ${r.stage.kind === 'dramatic' ? 'Dramatic' : r.stage.kind === 'showchoir' ? 'Show Choir' : 'Choir'} file. A ${isProd() ? 'Play / Musical needs a Dramatic' : 'Show Choir needs a Show Choir'} file (with ${isProd() ? 'acts and scenes' : 'songs'}).`, 'err');
    return;
  }
  const plan = msPlan(r.stage);
  if (!plan.items.length) { toast(`“${r.stage.name}” has no ${isProd() ? 'acts or scenes' : 'songs'} yet.`, 'err'); return; }
  const ok = await plDialog({ title: `Link to ${r.stage.name}`, sub: `MiStage ${isProd() ? 'Act › Scene' : 'songs'}: what changes in this ${fileNoun()}`, html: msPreviewHtml(plan), ok: 'Link', value: () => true });
  if (!ok) return;
  msApply(plan, r.path);
  plotSel = { kind: 'link' };
  if (plotTab !== 'scenes') plotSetTab('scenes'); else renderPlot();
  toast(`Linked to MiStage: ${plan.items.length} ${sceneWord(plan.items.length)}`, 'ok');
}
// quiet: on open, only show the preview when something changed
async function msResync(quiet) {
  const ml = doc.mistageLink; if (!ml) return;
  let r;
  try { r = await bridge.mistage.read(ml.path); } catch (err) { r = { error: cleanErr(err) }; }
  if (!r || r.missing) { toast(`MiStage file not found: ${ml.name}. Use Find File… on the MiStage link (${SceneWord(2)}).`, 'err'); return; }
  if (r.error) { toast('MiStage: ' + r.error, 'err'); return; }
  if (ml.stageId && r.stage.id !== ml.stageId) { toast(`The MiStage file at that path is now a different file. Use Find File… on the link.`, 'err'); return; }
  if (quiet && r.stage.savedAt === ml.savedAt) return;
  const plan = msPlan(r.stage);
  if (!plan.count) {
    const wasDirty = dirty;
    Object.assign(ml, { savedAt: r.stage.savedAt, name: r.stage.name, lastSync: new Date().toISOString() });
    if (quiet && !wasDirty) { dirty = false; renderHeader(); }
    else { markDirty(); toast('Already up to date with MiStage', 'ok'); }
    renderPlot();
    return;
  }
  const ok = await plDialog({ title: quiet ? 'MiStage Has Changed' : 'Re-sync with MiStage', sub: `${ml.name}: what changes in this ${fileNoun()}`, html: msPreviewHtml(plan), ok: 'Apply', value: () => true });
  if (!ok) return;
  msApply(plan, ml.path);
}
async function msFind() {
  const ml = doc.mistageLink; if (!ml) return;
  let r;
  try { r = await bridge.mistage.pick(); } catch (err) { r = { error: cleanErr(err) }; }
  if (!r || r.canceled) return;
  if (r.error) { toast(r.error, 'err'); return; }
  if (ml.stageId && r.stage.id !== ml.stageId) { toast(`That is “${r.stage.name}”, a different MiStage file. To use it, Unlink and link to it instead.`, 'err'); return; }
  ml.path = r.path;
  markDirty();
  msResync(false);
}
// Unlink: keep MiStage's scenes as typed ones, or remove them (Mike, 2026-11-02). Typed scenes always stay.
async function msUnlink() {
  const ms = doc.scenes.filter(x => x.source === 'mistage');
  const n = ms.length;
  const ids = new Set(ms.map(x => x.id));
  const withLooks = ms.filter(x => Object.keys(doc.plot).some(o => doc.plot[o][x.id])).length;
  const withTicks = ms.filter(x => x.inIds.length).length;
  const used = withLooks || withTicks
    ? `\n\nRemove Scenes: ${withLooks ? `${withLooks} of them ${withLooks === 1 ? 'has' : 'have'} looks on the plot; those cells come off (the looks themselves stay). ` : ''}${withTicks ? `${withTicks} ${withTicks === 1 ? 'has' : 'have'} Who’s In ticks, which go too.` : ''}`
    : '';
  const ans = await ask('Unlink from MiStage?',
    `Keep ${SceneWord(2)}: the ${n} ${sceneWord(n)} from MiStage stay here as if typed in, with their looks.\nRemove ${SceneWord(2)}: the ${n} ${sceneWord(n)} from MiStage are deleted. ${SceneWord(2)} typed here stay.` + used,
    [{ label: 'Cancel', value: '' }, { label: `Remove ${SceneWord(2)}`, value: 'remove', cls: 'mi-btn-red' }, { label: `Keep ${SceneWord(2)}`, value: 'keep' }], '');   // Enter = Keep (the safe one)
  if (!ans) return;
  if (ans === 'remove') {
    Object.keys(doc.plot).forEach(o => ids.forEach(sid => setCell(o, sid, '')));
    doc.scenes = doc.scenes.filter(x => !ids.has(x.id));
  } else {
    doc.scenes.forEach(x => { if (x.source === 'mistage') { x.source = 'typed'; x.mistageId = ''; x.gone = false; } });
  }
  doc.mistageLink = null;
  plotSel = null;
  markDirty();
  renderPlot();
  if (ans === 'remove') toast(`Unlinked; ${n} ${sceneWord(n)} removed`, 'ok');
}
async function plotCheckOnOpen() {
  if (!hasPlot() || !doc.mistageLink) return;
  const d = doc;
  await new Promise(r => setTimeout(r, 400));
  while (doc === d && (mikastOpen() || modalOpen() || plOpen())) await new Promise(r => setTimeout(r, 500));
  if (doc === d) msResync(true);
}

// ── Small windows: a name, a pasted list, the MiStage preview ─────────
const plOverlay = document.getElementById('plOverlay');
const plBody = document.getElementById('plBody');
let plDlg = null;
function plOpen() { return plOverlay.classList.contains('open'); }
function plDialog(o) {
  return new Promise(resolve => {
    plDlg = { resolve, o };
    plBody.innerHTML = `<div class="modal-title">${esc(o.title)}</div>${o.sub ? `<div class="modal-sub">${esc(o.sub)}</div>` : ''}
      <div class="pl-dlg-body">${o.html}</div>
      <div class="modal-btns"><button class="mi-btn" data-pld="cancel">Cancel</button><button class="mi-btn mi-btn-go" data-pld="ok" style="padding:9px 18px">${esc(o.ok || 'OK')}</button></div>`;
    plOverlay.classList.add('open');
    const f = plBody.querySelector('input, textarea');
    if (f) setTimeout(() => { f.focus(); if (f.select) f.select(); }, 0);
  });
}
function plClose(ok) {
  if (!plDlg) return;
  const d = plDlg; plDlg = null;
  const v = ok ? d.o.value() : null;
  plOverlay.classList.remove('open');
  plBody.innerHTML = '';
  d.resolve(v);
}
function plAskText(o) {
  return plDialog({ title: o.title, sub: o.sub, ok: o.ok,
    html: `<label class="pl-ask"><span class="mi-label">${esc(o.label)}</span><input class="mi-input" id="plAskIn" value="${esc(o.value || '')}" spellcheck="false"></label>`,
    value: () => document.getElementById('plAskIn').value.trim() });
}
plBody.addEventListener('click', e => { const b = e.target.closest('[data-pld]'); if (b) plClose(b.dataset.pld === 'ok'); });
plBody.addEventListener('input', () => { if (plDlg && plDlg.o.onInput) plDlg.o.onInput(); });

// ── Toolbar and keys ──────────────────────────────────────────────────
document.getElementById('plotTabs').addEventListener('click', e => { const b = e.target.closest('[data-ptab]'); if (b) plotSetTab(b.dataset.ptab); });
document.getElementById('btnPlotAdd').addEventListener('click', plotAdd);
document.getElementById('btnPlotPaste').addEventListener('click', plotPaste);
document.getElementById('btnPlotStage').addEventListener('click', msLink);
document.getElementById('plotRows').addEventListener('change', e => { plotRows = e.target.value; try { localStorage.setItem(PL_ROWS_KEY + doc.kind, plotRows); } catch (_) {} renderPlot(); });
document.getElementById('plotAct').addEventListener('change', e => { plotAct = e.target.value; if (plotSel && plotSel.kind === 'cells') plotSel = null; renderPlot(); });
document.getElementById('btnModePlot').addEventListener('click', () => setMode('plot'));

function plotKeydown(e, ctrl) {
  if (plOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); plClose(false); }
    else if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); plClose(true); }
    else if (e.key === 'Enter' && ctrl) { e.preventDefault(); plClose(true); }
    return true;
  }
  if (plotMenuOpen()) { if (e.key === 'Escape') { e.preventDefault(); closePlotMenu(); } return true; }
  if (mode !== 'plot') return false;
  if (anyWindowOpen()) return false;                    // another window is over the plot: its keys, not the grid's
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); plotAdd(); return true; }
  if (isField(e.target)) return false;
  const s = plotSel;
  if (plotTab === 'plot' && s && s.kind === 'cells') {
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); setCellsLook(''); return true; }
    if (e.key === ' ') { e.preventDefault(); toggleCellsIn(); return true; }
    if (e.key === 'Enter') { e.preventDefault(); const sel = document.getElementById('plLookSel'); if (sel) sel.focus(); return true; }
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const vs = visibleScenes(), rows = ownerRows();
      let i = vs.findIndex(x => x.id === s.ids[e.key === 'ArrowLeft' ? 0 : s.ids.length - 1]), r = rows.indexOf(s.o);
      if (e.key === 'ArrowLeft') i = Math.max(0, i - 1);
      if (e.key === 'ArrowRight') i = Math.min(vs.length - 1, i + 1);
      if (e.key === 'ArrowUp') r = Math.max(0, r - 1);
      if (e.key === 'ArrowDown') r = Math.min(rows.length - 1, r + 1);
      plotAnchor = { o: rows[r], i };
      plotSelect({ kind: 'cells', o: rows[r], ids: [vs[i].id] });
      const td = plotMain.querySelector('td.pl-cell.sel'); if (td) td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return true;
    }
  }
  if (plotTab === 'timeline' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    const rows = ownerRows(), i = rows.indexOf(plotTlOwner) + (e.key === 'ArrowDown' ? 1 : -1);
    if (rows[i]) timelineSetOwner(rows[i]);
    return true;
  }
  if (plotTab === 'scenes' && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && doc.scenes.length) {
    e.preventDefault();
    let i = s && s.kind === 'scene' ? doc.scenes.findIndex(x => x.id === s.id) : -1;
    i = i < 0 ? 0 : Math.max(0, Math.min(doc.scenes.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    plotSelect({ kind: 'scene', id: doc.scenes[i].id });
    return true;
  }
  return false;
}
