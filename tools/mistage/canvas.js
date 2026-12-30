'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: the riser canvas (Phase 3)
   - Wenger risers drawn to scale from the published sheets (scope §5a):
     18" steps, front 4'5-1/2" (53.5"), sides at 9-1/2°, so a 3-step unit
     is 6' at the back and a 4-step unit 6'6". Units sit end to end;
     a Flipped unit is reversed (wide at the front), so Normal-Flipped-
     Normal makes a straight section (Mike, 2026-10-23).
   - Up to two floor rows in front, each standing or chairs, reaching 2'
     past each end of the bottom step (Mike, 2026-10-24); pianos (6'6" grand 78"×59",
     upright 59-1/2"×24"), director, musicians' chairs (percussion, strings,
     brass, woodwinds, other; 18" seats, each with a name), text labels.
   - Circles snap to a row (a step, or the floor row) and slide along it.
     A place is stored as { unit, step, u }: u is 0–1 across that step of
     that unit, so it stays right when the risers are drawn again.
     step -1 = floor row 1 (next to the risers), -2 = floor row 2 (in front of it).
   - Gray grid on white (Mike: no dark background; same on screen and print).
   - Director/Audience view, or Performers' view (the mirror: turned 180°).
   Everything is in feet. Loaded after setups.js.
   Seating charts (Phase 4, seating.js) use this same drawing, list, drag,
   undo and markers; the cv… helpers below pick risers or chairs. So does
   the open floor of Show Choir and Dramatic beats (Phase 8, floor.js).
   ════════════════════════════════════════════════════════════════════ */

const STEP_D = 1.5;                              // 18" step depth (Wenger)
const FLOOR_D = 2;                               // each floor row: 2' deep, in front of the first step
const FLOOR_EXT = 2;                             // floor rows reach 2' past each end of the bottom step
// Wenger Signature and Tourmaster 6′ share this footprint and 9-1/2° (tech sheets),
// so they are one choice (Mike, 2026-10-24). The list stays for show choir
// platforms and an open stage later.
const RISER_MODELS = {
  choral: { name: 'Choral Risers', front: 53.5 / 12, side: 9.5 }
};
const DEFAULT_MODEL = 'choral';
const MARKER_TYPES = {
  grand:    { label: 'Grand piano (6′6″)', w: 59 / 12, l: 78 / 12 },
  upright:  { label: 'Upright piano',      w: 59.5 / 12, l: 2 },
  director: { label: 'Director',           w: 1.5, l: 1.5 },
  // Musicians' chairs, below the risers (Mike, 2026-10-24): an 18" seat like the
  // seating charts' chairs, tinted by section, with its name under it (editable)
  perc:     { label: 'Percussion chair',     w: 1.5, l: 1.5, chair: 'Perc',     fill: '#e4e0f0' },
  strings:  { label: 'Strings chair',        w: 1.5, l: 1.5, chair: 'Strings',  fill: '#f2e4d4' },
  brass:    { label: 'Brass chair',          w: 1.5, l: 1.5, chair: 'Brass',    fill: '#f4eabc' },
  winds:    { label: 'Woodwinds chair',      w: 1.5, l: 1.5, chair: 'Winds',    fill: '#d8ecdf' },
  musician: { label: 'Other musician chair', w: 1.5, l: 1.5, chair: 'Musician', fill: '#f6f6f6' },
  label:    { label: 'Text label',         w: 0, l: 0 },
  // Set pieces on the open floor (Phase 8, Blocking Scope §6): placeholders, sized one by one (mk.w × mk.l)
  'sp-rect':   { label: 'Rectangle',    w: 6, l: 3,     sp: true },
  'sp-round':  { label: 'Round',        w: 4, l: 4,     sp: true },
  'sp-wall':   { label: 'Wall / flat',  w: 8, l: 1 / 3, sp: true },
  'sp-stairs': { label: 'Stairs',       w: 4, l: 3,     sp: true },
  'sp-arc':    { label: 'Arc',          w: 8, l: 1.75,  sp: true }
};
const isChairMk = mk => !!(MARKER_TYPES[mk.type] && MARKER_TYPES[mk.type].chair);
const isSetPiece = mk => !!(MARKER_TYPES[mk.type] && MARKER_TYPES[mk.type].sp);
// A marker's size: set pieces have their own; everything else is its type's
function mkSize(mk) {
  const T = MARKER_TYPES[mk.type];
  return { w: isFinite(mk.w) && mk.w > 0 ? +mk.w : T.w, l: isFinite(mk.l) && mk.l > 0 ? +mk.l : T.l };
}
const chairName = mk => mk.text || MARKER_TYPES[mk.type].chair;
// The + Add… list, grouped (risers and seating charts share it)
function cvAddOptions() {
  const grp = (label, keys) => `<optgroup label="${label}">${keys.map(k => `<option value="${k}">${esc(MARKER_TYPES[k].label)}</option>`).join('')}</optgroup>`;
  return `<option value="">+ Add…</option>` +
    grp('Pianos and director', ['grand', 'upright', 'director']) +
    grp('Musicians', ['perc', 'strings', 'brass', 'winds', 'musician']) +
    grp('Other', ['label']);
}
const GRID_SIZES = { '6in': 0.5, '1ft': 1, '2ft': 2, '5ft': 5 };
const GRID_KEY = 'mistage.grid';
let cvGrid = '1ft';
try { if (GRID_SIZES[localStorage.getItem(GRID_KEY)]) cvGrid = localStorage.getItem(GRID_KEY); } catch (_) {}
const LIST_KEY = 'mistage.listHidden';
let cvListHidden = false;
try { cvListHidden = localStorage.getItem(LIST_KEY) === '1'; } catch (_) {}

// ── Layout model ──────────────────────────────────────────────────────
function defaultLayout() {
  return { model: DEFAULT_MODEL, steps: 3, units: [0, 1, 2, 3, 4].map(() => ({ flipped: false })), floor: 'none', floor2: 'none', names: false, markers: [], v: 1 };
}
function normalizeLayout(raw) {
  const L = raw && typeof raw === 'object' && raw.v === 1 && raw.kind !== 'seating' ? raw : null;
  if (!L) return null;
  const units = (Array.isArray(L.units) ? L.units : []).slice(0, 16).map(u => ({ flipped: !!(u && u.flipped) }));
  return {
    v: 1,
    model: RISER_MODELS[L.model] ? L.model : DEFAULT_MODEL,           // 'signature' / 'tourmaster6' from older files
    steps: L.steps === 4 ? 4 : 3,
    units: units.length ? units : defaultLayout().units,
    floor: ['standing', 'chairs'].includes(L.floor) ? L.floor : 'none',
    // A second floor row only in front of a first one
    floor2: ['standing', 'chairs'].includes(L.floor) && ['standing', 'chairs'].includes(L.floor2) ? L.floor2 : 'none',
    names: !!L.names,                                                  // Names under the circles (Mike, 2026-12-01)
    markers: (Array.isArray(L.markers) ? L.markers : []).filter(m => m && MARKER_TYPES[m.type] && isFinite(m.x) && isFinite(m.y))
      .map(m => ({ id: String(m.id || uid()), type: m.type, x: +m.x, y: +m.y, rot: isFinite(m.rot) ? ((+m.rot % 360) + 360) % 360 : 0, text: String(m.text || '') }))
  };
}
// A risers setup always has a usable layout; a new one gets 5 choral 3-step units
// and the director out front (Mike, 2026-10-23)
// Checked once per layout object, so markers keep their identity while being edited
const cvChecked = new WeakSet();
function ensureLayout(s) {
  if (s.layout && cvChecked.has(s.layout)) return s.layout;
  const L = normalizeLayout(s.layout);
  if (L) { s.layout = L; cvChecked.add(L); cvDropMissing(s); return L; }   // a place on a row the file no longer has goes back to Not placed
  s.layout = defaultLayout();
  cvChecked.add(s.layout);
  const g = riserGeom(s.layout);
  s.layout.markers.push({ id: uid(), type: 'director', x: 0, y: g.bbox.maxY + 5, rot: 0, text: '' });
  return s.layout;
}

// ── Geometry ──────────────────────────────────────────────────────────
// Each unit in its own frame: front edge along x at y = 0, steps going
// up the screen (−y). half(d) = half the width at depth d from the front.
function rot(p, a) { const c = Math.cos(a), s = Math.sin(a); return { x: c * p.x - s * p.y, y: s * p.x + c * p.y }; }
function toWorld(pose, p) { const r = rot(p, pose.a); return { x: r.x + pose.x, y: r.y + pose.y }; }
function toLocal(pose, p) { return rot({ x: p.x - pose.x, y: p.y - pose.y }, -pose.a); }

function riserGeom(L) {
  const M = RISER_MODELS[L.model] || RISER_MODELS[DEFAULT_MODEL];
  const t = Math.tan(M.side * Math.PI / 180);
  const D = L.steps * STEP_D;
  const hf = M.front / 2, hb = hf + D * t;
  const units = L.units.map(u => ({
    flipped: u.flipped,
    half: d => u.flipped ? hb - d * t : hf + d * t
  }));
  // Chain the units: each one's left side lies on the previous one's right side
  units.forEach((u, i) => {
    if (i === 0) { u.pose = { a: 0, x: 0, y: 0 }; return; }
    const p = units[i - 1];
    const P0 = toWorld(p.pose, { x: p.half(0), y: 0 }), P1 = toWorld(p.pose, { x: p.half(D), y: -D });
    const Q0 = { x: -u.half(0), y: 0 }, Q1 = { x: -u.half(D), y: -D };
    const a = Math.atan2(P1.y - P0.y, P1.x - P0.x) - Math.atan2(Q1.y - Q0.y, Q1.x - Q0.x);
    const q = rot(Q0, a);
    u.pose = { a, x: P0.x - q.x, y: P0.y - q.y };
  });
  // Turn the whole row so it faces straight down the page (first and last units mirror each other)
  const turn = -(units[0].pose.a + units[units.length - 1].pose.a) / 2;
  if (turn) units.forEach(u => { const p = rot({ x: u.pose.x, y: u.pose.y }, turn); u.pose = { a: u.pose.a + turn, x: p.x, y: p.y }; });
  // Centre it: middle at x = 0, the front-most point at y = 0
  const pts = [];
  const nFloor = floorRows(L).length;
  const fl = nFloor * FLOOR_D;
  const last = units.length - 1;
  units.forEach((u, i) => {
    const xl = fl && i === 0 ? floorEnd(u, -fl) : u.half(-fl), xr = fl && i === last ? floorEnd(u, -fl) : u.half(-fl);
    const yl = fl && i === 0 ? floorEnd(u, 0) : u.half(0), yr = fl && i === last ? floorEnd(u, 0) : u.half(0);
    [[-xl, fl], [xr, fl], [-yl, 0], [yr, 0], [-u.half(D), -D], [u.half(D), -D]]
      .forEach(([x, y]) => pts.push(toWorld(u.pose, { x, y })));
  });
  const minX = Math.min(...pts.map(p => p.x)), maxX = Math.max(...pts.map(p => p.x));
  const maxY0 = Math.max(...pts.map(p => p.y));
  const dx = -(minX + maxX) / 2, dy = -maxY0;
  units.forEach(u => { u.pose.x += dx; u.pose.y += dy; });
  const minY = Math.min(...pts.map(p => p.y)) + dy;
  return { units, D, t, floorD: fl, floors: nFloor, steps: L.steps, bbox: { minX: minX + dx, maxX: maxX + dx, minY, maxY: 0 },
    width: maxX - minX, depth: -minY };
}

// The floor rows in use, nearest the risers first: ['standing'|'chairs', …]
function floorRows(L) { return [L.floor, L.floor2].filter((f, k) => f === 'standing' || f === 'chairs' ? (k === 0 || L.floor !== 'none') : false); }
// Centre line of a row in one unit: step 0.. on the risers, -1 / -2 = floor row 1 / 2
function rowDepth(step) { return step < 0 ? (step + 0.5) * FLOOR_D : (step + 0.5) * STEP_D; }
// The outer end of a floor row on an end unit, at depth d (feet from the unit's centre line):
// 2' past the bottom step's front corner, square to the front, at every depth (Mike, 2026-10-24)
function floorEnd(u, d) { return Math.max(u.half(d), u.half(0)) + FLOOR_EXT; }
// How far a row reaches left and right of a unit's centre line at its depth
function rowSpan(g, i, step) {
  const u = g.units[i], d = rowDepth(step), h = u.half(d);
  const end = step < 0 ? floorEnd(u, d) : h;
  return { l: i === 0 ? end : h, r: i === g.units.length - 1 ? end : h };
}
function placePoint(g, pl) {
  const u = g.units[pl.unit];
  if (!u) return null;
  const sp = rowSpan(g, pl.unit, pl.step);
  return toWorld(u.pose, { x: -sp.l + pl.u * (sp.l + sp.r), y: -rowDepth(pl.step) });
}
function rowExists(g, step) { return step < 0 ? -step <= g.floors : step < g.steps; }

// The row nearest a point (world, feet): { unit, step, u } or null when nothing is close
function snapToRow(g, pt) {
  let best = null;
  const steps = [];
  for (let k = g.floors; k >= 1; k--) steps.push(-k);
  for (let k = 0; k < g.steps; k++) steps.push(k);
  g.units.forEach((u, i) => {
    const l = toLocal(u.pose, pt);
    steps.forEach(k => {
      const d = rowDepth(k), sp = rowSpan(g, i, k);
      const off = l.x < -sp.l ? -sp.l - l.x : l.x > sp.r ? l.x - sp.r : 0;
      const score = Math.abs(-l.y - d) + off * 1.5;
      if (!best || score < best.score) best = { score, unit: i, step: k, u: Math.max(0, Math.min(1, (l.x + sp.l) / (sp.l + sp.r))) };
    });
  });
  return best && best.score <= 3 ? { unit: best.unit, step: best.step, u: best.u } : null;
}

// Where a place is along its whole row (feet from the row's left end), and back
function rowLengths(g, step) { return g.units.map((u, i) => { const sp = rowSpan(g, i, step); return sp.l + sp.r; }); }
function rowPos(g, pl) { const L = rowLengths(g, pl.step); return L.slice(0, pl.unit).reduce((a, b) => a + b, 0) + pl.u * L[pl.unit]; }
function fromRowPos(g, step, s) {
  const L = rowLengths(g, step);
  let acc = 0;
  for (let i = 0; i < L.length; i++) {
    if (s <= acc + L[i] || i === L.length - 1) return { unit: i, step, u: Math.max(0, Math.min(1, (s - acc) / L[i])) };
    acc += L[i];
  }
  return { unit: 0, step, u: 0 };
}

// ── Undo / redo (per setup, this session) ─────────────────────────────
const cvHist = new Map();     // setupId -> { past: [json], future: [json] }
function cvSnap(s) {
  const o = { layout: s.layout, placements: s.placements, partOverrides: s.partOverrides };
  if (cvIsFloor(s)) { o.setPieces = s.layout.markers; o.stage = ens.stage; if (ens.platforms) o.platforms = ens.platforms; o.roles = flSceneRoles(s); }   // floor.js: the scene's set pieces, the stage, and (Show Choir) the platforms
  return JSON.stringify(o);
}
function cvPush(s) {
  if (!cvHist.has(s.id)) cvHist.set(s.id, { past: [], future: [] });
  const h = cvHist.get(s.id);
  h.past.push(cvSnap(s));
  if (h.past.length > 100) h.past.shift();
  h.future = [];
}
function cvRestore(s, json) {
  const o = JSON.parse(json);
  s.layout = o.layout; s.placements = o.placements; s.partOverrides = o.partOverrides;
  if (cvIsFloor(s)) flRestore(s, o);                                     // floor.js
}
function cvUndo(s, redo) {
  const h = cvHist.get(s.id);
  if (!h) return;
  const from = redo ? h.future : h.past, to = redo ? h.past : h.future;
  if (!from.length) return;
  to.push(cvSnap(s));
  cvRestore(s, from.pop());
  cvSel = null;
  markDirty();
  cvRender(s);
  renderTree();
}
function cvForget(id) { cvHist.delete(id); }
// Every change: history first, then the change, then save state and redraw
function cvChange(s, fn) { cvPush(s); fn(); markDirty(); cvRender(s); renderTree(); }

// ── Risers or chairs ──────────────────────────────────────────────────
function cvIsSeat(s) { return s.layoutType === 'seating'; }
function cvIsFloor(s) { return s.layoutType === 'floor'; }                  // a beat's open floor (floor.js)
function cvEnsure(s) { return cvIsFloor(s) ? flEnsure(s) : cvIsSeat(s) ? stEnsure(s) : ensureLayout(s); }
function cvGeomOf(s, L) { return cvIsFloor(s) ? flGeom() : cvIsSeat(s) ? stGeom(L) : riserGeom(L); }
function cvGeom(s) { return cvGeomOf(s, cvEnsure(s)); }
function cvPoint(s, g, pl) { return cvIsFloor(s) ? flPoint(g, pl) : cvIsSeat(s) ? stPoint(g, pl) : placePoint(g, pl); }
function cvValid(s, g, pl) { return cvIsFloor(s) ? flValid(pl) : cvIsSeat(s) ? stValid(g, pl) : (Number.isInteger(pl.unit) && pl.unit < g.units.length && rowExists(g, pl.step)); }
function cvSnapAt(s, g, pt, mid, fromTray) { return cvIsFloor(s) ? flSnap(g, pt) : cvIsSeat(s) ? stSnap(s, g, pt, mid, fromTray) : snapToRow(g, pt); }
// Draw the card again (after a view or layout change)
function cvRerender(s) {
  if (cvIsFloor(s)) { const x = beatById(s.id); if (x) flRenderBeat(x.act, x.scene, x.beat); return; }
  renderRiserSetup(...riserCtx(s));
}
// Words for the questions: singers stand on steps; members sit on chairs
function cvNoPlace(s, n) { return cvIsSeat(s) ? `${n} member${n === 1 ? ' sits' : 's sit'} where there would be no chair` : `${n} singer${n === 1 ? ' stands' : 's stand'} where there would be no step`; }

// ── The setup card for risers ─────────────────────────────────────────
let cvView = null;            // { setupId, vb: {x,y,w,h} } the current zoom / pan
let cvSel = null;             // { kind: 'member' | 'marker', id }

// The setup whose drawing is showing: risers, a seating chart, or a beat's open floor
function curCanvasSetup() {
  if (sel.kind === 'beat' && isBlocking()) { const b = beatById(sel.id); return b && setupCardEl.dataset.id === b.beat.id ? b.beat : null; }
  if (sel.kind === 'scene' && isBlocking() && twoLv()) {                      // Show Choir: a measure's chart
    const x = sceneById(sel.id), b = x && x.scene.beats[0];
    return b && setupCardEl.dataset.id === b.id ? b : null;
  }
  if (sel.kind !== 'setup') return null;
  const x = setupById(sel.id);
  return x && (x.setup.layoutType === 'risers' || x.setup.layoutType === 'seating') ? x.setup : null;
}
function curRiserSetup() { return curCanvasSetup(); }                   // older name, used by app.js

function renderRiserSetup(p, s) {
  cvEnsure(s);
  const seat = cvIsSeat(s);
  const i = p.setups.indexOf(s);
  const L = s.layout;
  if (!cvView || cvView.setupId !== s.id) { cvView = { setupId: s.id, vb: null }; cvSel = null; }
  const body = document.getElementById('setupsBody');
  body.classList.add('can-hide');                                          // the list's ◂ / ▸ shows only with a drawing
  body.classList.toggle('list-hidden', cvListHidden);
  const lt = document.getElementById('btnListToggle');
  if (lt) { lt.textContent = cvListHidden ? '▸' : '◂'; lt.title = cvListHidden ? 'Show the performances list' : 'Hide the list for more room'; }
  setupCardEl.dataset.kind = 'setup';
  setupCardEl.dataset.id = s.id;
  // One row of what this stage plot is, one row of tools (Mike, 2026-10-24: the same as the blocking beats)
  setupCardEl.innerHTML = `
    <div class="rs-head fl-head">
      <div class="fl-title"><div class="cc-sub">${p.seating ? `Seating chart ${i + 1} of ${p.setups.length}` : `${esc(p.name)} · stage plot ${i + 1} of ${p.setups.length}`}</div>
        <input class="mi-input fl-name-in" data-s="name" value="${esc(s.name)}" spellcheck="false" title="${p.seating ? 'Seating chart name' : 'Song/Scene name'}"></div>
      ${p.seating ? '' : `<div class="seg" role="group" title="Risers or a seating chart">${LAYOUTS.map(l => `<button class="mi-btn seg-btn${s.layoutType === l.id ? ' on' : ''}" data-layout="${l.id}" title="${esc(l.hint)}">${esc(l.label)}</button>`).join('')}</div>`}
      ${typeof attButtonHtml === 'function' ? attButtonHtml(s) : ''}
      <div class="tb-fill"></div>
      <button class="mi-btn" data-act="print" title="Print or save a PDF (Ctrl+P)">Print…</button>
      <button class="mi-btn" data-act="dup-setup" title="A copy of this ${p.seating ? 'seating chart' : 'stage plot'}, right after it (Ctrl+D)">Duplicate</button>
      ${p.seating ? '' : '<button class="mi-btn" data-act="copy-to" title="Copy this stage plot into another performance">Copy To…</button>'}
    </div>
    <div class="rs-tools fl-tools">${seat ? stToolsHtml(p, s) : `
      <button class="mi-btn" data-cv="risers" title="Units, steps, arc or straight, and floor rows">${esc(cvRisersText(L))}</button>
      <select class="mi-select" data-cv="add" title="Add to the drawing">
        ${cvAddOptions()}</select>
      ${typeof arToolsBtnHtml === 'function' ? arToolsBtnHtml(s) : ''}
      <div class="fl-chks"><label class="fl-chk" title="First name and last initial under every circle"><input type="checkbox" data-cv="names"${L.names ? ' checked' : ''}>Names</label></div>
      <div class="tb-fill"></div>
      <button class="mi-btn" data-cv="all" title="Copy these risers, floor row, pianos, musicians' chairs and labels to every other riser stage plot in ${esc(p.name)} (not who stands where)">Use for All in ${esc(p.name)}</button>`}
    </div>
    <div class="rs-body">
      <div class="cv-wrap">
        <svg id="cv" class="cv" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet"></svg>
        <div class="cv-float cv-tl">
          <div class="seg" role="group"><button class="mi-btn seg-btn${s.view !== 'singers' ? ' on' : ''}" data-cv="view" data-v="director" title="As the director and the audience see it">Director View</button><button class="mi-btn seg-btn${s.view === 'singers' ? ' on' : ''}" data-cv="view" data-v="singers" title="As the performers see it, looking out (the mirror image)">Performers' View</button></div>
        </div>
        <div class="cv-float cv-bl att-box" id="attBox" hidden></div>
        <div class="cv-float cv-tr">
          <button class="mi-btn" data-cv="undo" title="Undo (Ctrl+Z)">↶</button><button class="mi-btn" data-cv="redo" title="Redo (Ctrl+Y)">↷</button>
          <select class="mi-select" data-cv="grid" title="Grid size">${Object.keys(GRID_SIZES).map(k => `<option value="${k}"${cvGrid === k ? ' selected' : ''}>Grid ${k.replace('in', '″').replace('ft', '′')}</option>`).join('')}</select>
          <button class="mi-btn" data-cv="zout" title="Zoom out">−</button><button class="mi-btn" data-cv="fit" title="Fit everything (double-click empty space)">Fit</button><button class="mi-btn" data-cv="zin" title="Zoom in (or the mouse wheel)">+</button>
        </div>
      </div>
      <div class="cv-tray-box">
        <div class="mi-label" id="cvTrayHead"></div>
        <div class="cv-tray mi-scroll" id="cvTray"></div>
      </div>
    </div>`;
  if (typeof attRenderFloat === 'function') attRenderFloat(s);            // attend.js: the call and counts while Attendance is on
  cvRender(s);
}

// ── Drawing ───────────────────────────────────────────────────────────
const SVGNS = 'http://www.w3.org/2000/svg';
function f2(n) { return Math.round(n * 1000) / 1000; }
function polyPts(pose, pts) { return pts.map(p => { const w = toWorld(pose, p); return f2(w.x) + ',' + f2(w.y); }).join(' '); }

function memberColorId(s, m) { return s.partOverrides[m.id] != null ? s.partOverrides[m.id] : m.part; }

// The names of musicians' chairs and pianos (and later, set pieces) turn with them up to 60°
// either way, so they read along the chair or piano; past 60° they lie flat again (Mike,
// 2026-10-24: 30°, then 60°). Returns the on-screen tilt in degrees, the same in Director and
// Performers' View: 0 = flat.
const TEXT_TILT_MAX = 60;
function textTilt(rot) {
  const d = ((rot % 360) + 540) % 360 - 180;                           // −180…180
  return Math.abs(d) <= TEXT_TILT_MAX ? d : 0;
}
// Where a marker's name goes, as an SVG transform inside the marker's turned group. pts is the
// marker's outline in its own (unturned) feet, with its front (the audience side of a chair, a
// piano's keyboard) at the largest y. Tilted: just in front of the front edge, turned with the
// marker. Flat: below the marker on the drawing, clear of the outline's lowest point at this
// angle (the real outline, so a grand's curved side doesn't push the name away).
function nameXform(rot, flipText, pts) {
  const GAP = 0.42, tilt = textTilt(rot);
  let x = 0, y = Math.max(...pts.map(p => p[1])) + GAP;
  if (!tilt) {
    const ra = rot * Math.PI / 180, sn = Math.sin(ra), cs = Math.cos(ra);
    const down = Math.max(...pts.map(p => p[0] * sn + p[1] * cs)) + GAP;   // lowest point on the drawing, plus the gap
    x = down * sn; y = down * cs;                                       // straight down on the drawing, turned back by the angle
  }
  return `translate(${f2(x)} ${f2(y)}) rotate(${f2((flipText ? 180 : 0) - rot + tilt)})`;
}
const rectPts = (W, yMin, yMax) => [[-W / 2, yMin], [W / 2, yMin], [W / 2, yMax], [-W / 2, yMax]];
// The grand's outline: its SVG path and points along it, from one description so they always match.
// Keyboard edge at y = +L/2 (front), tail towards −y; straight bass side on the left.
function grandShape(W, L) {
  const y0 = L / 2, y1 = -L / 2;
  const P = [-W / 2, y0], segs = [
    ['L', [W / 2, y0]],
    ['L', [W / 2, y0 - L * 0.36]],
    ['C', [W / 2, y0 - L * 0.62], [W * 0.04, y0 - L * 0.56], [-W * 0.06, y0 - L * 0.82]],
    ['C', [-W * 0.14, y1 - L * 0.02], [-W / 2, y1], [-W / 2, y1 + L * 0.1]]
  ];
  let d = `M ${f2(P[0])} ${f2(P[1])}`, pts = [P], cur = P;
  segs.forEach(([k, ...q]) => {
    if (k === 'L') { d += ` L ${f2(q[0][0])} ${f2(q[0][1])}`; pts.push(q[0]); }
    else {
      d += ` C ${q.map(p => f2(p[0]) + ' ' + f2(p[1])).join(' ')}`;
      for (let i = 1; i <= 16; i++) {
        const t = i / 16, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t;
        pts.push([a * cur[0] + b * q[0][0] + c * q[1][0] + e * q[2][0], a * cur[1] + b * q[0][1] + c * q[1][1] + e * q[2][1]]);
      }
    }
    cur = q[q.length - 1];
  });
  return { d: d + ' Z', pts };
}

// Locked set pieces (Mike, 2026-11-02): a small padlock at the piece's corner, on screen only
// (prints and videos don't show it). Locked: can't be dragged, turned, resized, nudged or deleted.
let cvLockToastAt = 0;
function cvLocked(mk) { return !!(mk && mk.locked); }
function cvLockSvg(mk) {
  if (!cvLocked(mk)) return '';
  const Z = mkSize(mk), sc = cvPxFt();                                    // drawn in screen pixels, so it reads at any zoom
  const x = mk.x + (Z.w || 1) / 2, y = mk.y - (Z.l || 1) / 2;
  return `<g class="cv-lock" transform="translate(${f2(x)} ${f2(y)}) scale(${sc})" pointer-events="none"><title>Locked in place (right-click to unlock)</title>
    <circle r="10" fill="#2c2c2c" stroke="#d4a84b" stroke-width="1.2"/>
    <path d="M -3.2 -1 V -3.4 A 3.2 3.2 0 0 1 3.2 -3.4 V -1" fill="none" stroke="#d4a84b" stroke-width="1.6"/>
    <rect x="-4.8" y="-1.2" width="9.6" height="7" rx="1.2" fill="#d4a84b"/></g>`;
}
function cvMarkerSvg(mk, flipText) {
  const T = MARKER_TYPES[mk.type];
  const sel = cvSel && cvSel.kind === 'marker' && cvSel.id === mk.id;
  const up = `rotate(${flipText ? 180 - mk.rot : -mk.rot})`;          // keep text upright
  let body = '';
  if (mk.type === 'grand') {
    const W = T.w, Lg = T.l, gs = grandShape(W, Lg);
    body = `<path class="mk-body" d="${gs.d}"/>
      <rect class="mk-keys" x="${f2(-W / 2)}" y="${f2(Lg / 2 - 0.5)}" width="${f2(W)}" height="0.5"/>
      <text class="mk-text name" transform="${nameXform(mk.rot, flipText, gs.pts)}">Grand</text>`;
  } else if (mk.type === 'upright') {
    const W = T.w, Lu = T.l;
    body = `<rect class="mk-body" x="${f2(-W / 2)}" y="${f2(-Lu / 2)}" width="${f2(W)}" height="${f2(Lu)}"/>
      <rect class="mk-keys" x="${f2(-W / 2)}" y="${f2(Lu / 2 - 0.45)}" width="${f2(W)}" height="0.45"/>
      <text class="mk-text name" transform="${nameXform(mk.rot, flipText, rectPts(W, -Lu / 2, Lu / 2))}">Upright</text>`;
  } else if (mk.type === 'director') {
    body = `<circle class="mk-dir" r="0.75"/><text class="mk-text dir" transform="${up}">DIR</text>`;
  } else if (T.chair) {
    // Seat with its back away from the audience (−y). The name sits in front of the seat, tilting
    // with it up to 60°, or flat below the chair past that (nameXform).
    const W = T.w, D = T.l;
    body = `<title>${esc(chairName(mk))} (${esc(T.label)})</title>
      <rect class="mk-chair" x="${f2(-W / 2)}" y="${f2(-D / 2)}" width="${f2(W)}" height="${f2(D)}" rx="0.18" style="fill:${T.fill}"/>
      <rect class="mk-chair-back" x="${f2(-W / 2)}" y="${f2(-D / 2 - 0.22)}" width="${f2(W)}" height="0.22" rx="0.08"/>
      <text class="mk-text name" transform="${nameXform(mk.rot, flipText, rectPts(W, -D / 2 - 0.22, D / 2))}">${esc(chairName(mk))}</text>`;
  } else if (T.sp) {
    body = setPieceSvg(mk, flipText);
  } else {
    body = `<text class="mk-label" transform="${up}">${esc(mk.text || 'Label')}</text>`;
  }
  const Z = mkSize(mk);
  return `<g class="mk${sel ? ' sel' : ''}" data-mk="${esc(mk.id)}" transform="translate(${f2(mk.x)} ${f2(mk.y)}) rotate(${f2(mk.rot)})">${body}
    ${sel && mk.type !== 'label' ? `<rect class="mk-sel" x="${f2(-Z.w / 2 - 0.25)}" y="${f2(-Z.l / 2 - 0.25)}" width="${f2(Z.w + 0.5)}" height="${f2(Z.l + 0.5)}"/>` : ''}</g>`;
}

// A set piece, in its own turned frame, front (downstage) at +y. Its name sits in the middle
// (a wall's and an arc's in front of it), tilting with it up to 60° (textTilt)
function setPieceSvg(mk, flipText) {
  const T = MARKER_TYPES[mk.type], { w, l } = mkSize(mk);
  const name = esc(mk.text || T.label);
  const mid = `rotate(${f2((flipText ? 180 : 0) - mk.rot + textTilt(mk.rot))})`;
  const nameAt = xf => `<text class="mk-text name sp" transform="${xf}">${name}</text>`;
  // An invisible margin to grab, at least 1′6″ across, so thin walls and arcs are easy to pick up
  const hw = Math.max(w + 0.6, 1.5), hl = Math.max(l + 0.6, 1.5);
  const hit = `<rect class="sp-hit" x="${f2(-hw / 2)}" y="${f2(-hl / 2)}" width="${f2(hw)}" height="${f2(hl)}" rx="0.3"/>`;
  if (mk.type === 'sp-round') return `${hit}<ellipse class="sp-body" rx="${f2(w / 2)}" ry="${f2(l / 2)}"/>${nameAt(mid)}`;
  if (mk.type === 'sp-wall') return `${hit}<rect class="sp-wall" x="${f2(-w / 2)}" y="${f2(-l / 2)}" width="${f2(w)}" height="${f2(l)}"/>${nameAt(nameXform(mk.rot, flipText, rectPts(w, -l / 2, l / 2)))}`;
  if (mk.type === 'sp-arc') {
    // A curved wall from end to end, bowed upstage by its depth
    const c = w, sg = Math.max(0.1, l - 0.35), R = (c * c / 4 + sg * sg) / (2 * sg);
    const y0 = l / 2 - 0.175;
    const pts = [];
    for (let k = 0; k <= 12; k++) { const x = -c / 2 + c * k / 12; pts.push([x, y0 - (Math.sqrt(Math.max(0, R * R - x * x)) - (R - sg))]); }
    const d = `M ${f2(-c / 2)} ${f2(y0)} A ${f2(R)} ${f2(R)} 0 0 1 ${f2(c / 2)} ${f2(y0)}`;
    return `${hit}<path class="sp-arc-hit" d="${d}"/><path class="sp-arc" d="${d}"/>` +
      nameAt(nameXform(mk.rot, flipText, pts.concat([[-c / 2, y0 + 0.175], [c / 2, y0 + 0.175]])));
  }
  let extra = '';
  if (mk.type === 'sp-stairs') {
    // Treads across, about 9″ apart, and an arrow pointing up the stairs (upstage)
    const n = Math.max(2, Math.round(l / 0.75));
    for (let k = 1; k < n; k++) { const y = l / 2 - k * l / n; extra += `<line class="sp-tread" x1="${f2(-w / 2)}" y1="${f2(y)}" x2="${f2(w / 2)}" y2="${f2(y)}"/>`; }
    const ax = w / 2 - Math.min(0.6, w * 0.15);
    extra += `<path class="sp-arrow" d="M ${f2(ax)} ${f2(l / 2 - 0.3)} V ${f2(-l / 2 + 0.35)} M ${f2(ax - 0.25)} ${f2(-l / 2 + 0.65)} L ${f2(ax)} ${f2(-l / 2 + 0.35)} L ${f2(ax + 0.25)} ${f2(-l / 2 + 0.65)}"/>`;
  }
  return `${hit}<rect class="sp-body" x="${f2(-w / 2)}" y="${f2(-l / 2)}" width="${f2(w)}" height="${f2(l)}"/>${extra}${nameAt(mid)}`;
}

function cvCircleSvg(s, m, pt, flipText, extraCls, tip, under) {
  const dia = ageOf(m).inches / 12, r = dia / 2;
  const color = partColor(memberColorId(s, m));
  const lab = labelOf(m);
  const fs = dia * (lab.length > 2 ? 0.34 : 0.42);
  const over = s.partOverrides[m.id] != null;
  const sel = cvSel && cvSel.kind === 'member' && (cvSel.id === m.id || (typeof arIsSel === 'function' && arIsSel(m.id)));   // arrange.js: several selected
  return `<g class="pc${sel ? ' sel' : ''}${over ? ' over' : ''}${m.active ? '' : ' gone'}${extraCls ? ' ' + extraCls : ''}" data-m="${esc(m.id)}" transform="translate(${f2(pt.x)} ${f2(pt.y)})">
    <title>${esc(hoverName(m))}${tip ? ` · ${esc(tip)}` : ''}${over ? ` · ${esc(partName(s.partOverrides[m.id]))} in this ${cvIsFloor(s) ? 'beat' : 'stage plot'} (usually ${esc(partName(m.part) || 'no part')})` : ''}</title>
    <circle r="${f2(r)}" fill="${color}"/>${sel ? `<circle class="pc-ring" r="${f2(r + 0.12)}"/>` : ''}
    <text transform="${flipText ? 'rotate(180)' : ''}" font-size="${f2(fs)}" fill="${labelInk(color)}">${esc(lab)}</text>${under || ''}</g>`;
}

function cvRender(s) {
  const svg = document.getElementById('cv');
  if (!svg || setupCardEl.dataset.id !== s.id) return;
  refreshLabels(cvIsFloor(s) ? flSceneRoles(s) : null);                     // floor.js: Role in this scene
  const L = cvEnsure(s);
  const g = cvGeomOf(s, L);
  const flip = s.view === 'singers';
  const gs = GRID_SIZES[cvGrid] || 1;
  const floor = cvIsFloor(s);
  const risers = floor ? flDrawBase(s, g, flip) : cvIsSeat(s) ? stDrawBase(s, g, flip) : cvRiserBase(L, g, flip);
  // Audience side (the front of the room for a seating chart)
  const aud = { x: 0, y: g.bbox.maxY + (floor ? 2 : 9) };
  L.markers.forEach(mk => { aud.y = Math.max(aud.y, mk.y + 3); });
  const audTxt = `<text class="aud" transform="translate(0 ${f2(aud.y)})${flip ? ' rotate(180)' : ''}">${cvIsSeat(s) ? 'FRONT' : 'AUDIENCE'}</text>`;
  // Circles (on the floor: inactive members aren't drawn, and people in the wings are dimmed).
  // Attendance (attend.js, 2026-12-01/02): on screen only, while the view is on. Signed in = gray
  const placed = s.placements.map(pl => ({ pl, m: memberById(pl.memberId) })).filter(x => x.m && cvValid(s, g, x.pl) && (!floor || x.m.active));
  // Hover: the height, when there is one (arrange.js; on screen only, never in print or video)
  const ht = m => typeof arHeightTip === 'function' && ens.kind !== 'dramatic' ? arHeightTip(m) : '';
  const tip = (...t) => t.filter(Boolean).join(' · ');
  const at = m => typeof attCircle === 'function' ? attCircle(s, m, ageOf(m).inches / 24, flip) : null;
  const circles = placed.map(x => {
    const a = at(x.m);
    if (floor) return cvCircleSvg(s, x.m, cvPoint(s, g, x.pl), flip, [x.pl.wing ? 'off' : '', a ? a.cls : ''].filter(Boolean).join(' '),
      tip(flWhere(g.st, x.pl), a ? a.tip : '', ht(x.m)), flNameSvg(g, x.m, flip) + (a ? a.extra : ''));
    return a ? cvCircleSvg(s, x.m, cvPoint(s, g, x.pl), flip, a.cls, tip(a.tip, ht(x.m)), a.extra) : cvCircleSvg(s, x.m, cvPoint(s, g, x.pl), flip, '', ht(x.m));
  }).join('') + (cvIsSeat(s) ? stNamesSvg(s, g, flip) : '')
    + (!floor && !cvIsSeat(s) ? cvRiserNamesSvg(s, g, placed, flip) : '');
  cvPaint(s, svg, g, gs, flip, risers, audTxt, circles);
  if (!floor && !cvIsSeat(s)) { const nb = setupCardEl.querySelector('[data-cv="names"]'); if (nb) nb.checked = !!L.names; }   // after Undo / Redo
}

// Names under the riser circles (the Names box, Mike 2026-12-01): "Jane Q.". Drawn above every
// circle, so the row in front doesn't hide them. The same drawing on screen, in Print (its Names
// under circles option) and in the shared PDF: always = draw them whatever the box says.
// Text size: .pc-name.riser (mistage.css, and print.js's PR_CSS), 0.4' (bigger, Mike 2026-12-01).
function cvRiserNamesSvg(s, g, placed, flip, always) {
  if (!always && !s.layout.names) return '';
  const names = stShortNames();                                       // seating.js
  const dy = flip ? -1 : 1;
  return placed.map(x => {
    const pt = cvPoint(s, g, x.pl);
    const dia = ageOf(x.m).inches / 12;
    const t = names.get(x.m.id) || '';
    const fit = t.length * 0.19 > dia * 1.3 ? ` textLength="${f2(dia * 1.3)}" lengthAdjust="spacingAndGlyphs"` : '';   // long names squeezed to fit
    return `<text class="pc-name riser${x.m.active ? '' : ' gone'}" transform="translate(${f2(pt.x)} ${f2(pt.y + dy * (dia / 2 + 0.25))})${flip ? ' rotate(180)' : ''}"${fit}>${esc(t)}</text>`;
  }).join('');
}

// The risers, floor rows and their labels
function cvRiserBase(L, g, flip) {
  const D = g.D;
  let risers = '';
  const floors = floorRows(L);
  g.units.forEach((u, i) => {
    const last = g.units.length - 1;
    floors.forEach((f, k) => {
      const n = -k * FLOOR_D, fr = -(k + 1) * FLOOR_D;                                       // back and front depth
      const L0 = d => i === 0 ? floorEnd(u, d) : u.half(d), R0 = d => i === last ? floorEnd(u, d) : u.half(d);   // 2' past the ends
      risers += `<polygon class="floor${f === 'chairs' ? ' chairs' : ''}" points="${polyPts(u.pose, [{ x: -L0(fr), y: -fr }, { x: R0(fr), y: -fr }, { x: R0(n), y: -n }, { x: -L0(n), y: -n }])}"/>`;
    });
    for (let k = 0; k < g.steps; k++) {
      const d0 = k * STEP_D, d1 = (k + 1) * STEP_D;
      risers += `<polygon class="step s${k % 2}" data-unit="${i}" points="${polyPts(u.pose, [{ x: -u.half(d0), y: -d0 }, { x: u.half(d0), y: -d0 }, { x: u.half(d1), y: -d1 }, { x: -u.half(d1), y: -d1 }])}"/>`;
    }
    risers += `<polygon class="unit" data-unit="${i}" points="${polyPts(u.pose, [{ x: -u.half(0), y: 0 }, { x: u.half(0), y: 0 }, { x: u.half(D), y: -D }, { x: -u.half(D), y: -D }])}"/>`;
    const c = toWorld(u.pose, { x: 0, y: -D - 0.45 });
    risers += `<text class="unit-no" transform="translate(${f2(c.x)} ${f2(c.y)})${flip ? ' rotate(180)' : ''}">${i + 1}${u.flipped ? ' F' : ''}</text>`;
  });
  floors.forEach((f, k) => {
    // Near the front edge of its row, under the middle unit
    const c = toWorld(g.units[Math.floor(g.units.length / 2)].pose, { x: 0, y: (k + 1) * FLOOR_D - 0.25 });
    risers += `<text class="floor-lbl" transform="translate(${f2(c.x)} ${f2(c.y)})${flip ? ' rotate(180)' : ''}">FLOOR${floors.length > 1 ? ' ' + (k + 1) : ''} · ${f === 'chairs' ? 'CHAIRS' : 'STANDING'}</text>`;
  });
  return risers;
}

function cvPaint(s, svg, g, gs, flip, risers, audTxt, circles) {
  const L = s.layout;
  svg.innerHTML = `
    <defs>
      <pattern id="cvGridMinor" width="${gs}" height="${gs}" patternUnits="userSpaceOnUse"><path d="M ${gs} 0 L 0 0 0 ${gs}" class="grid-minor"/></pattern>
      <pattern id="cvGridMajor" width="${gs * 5}" height="${gs * 5}" patternUnits="userSpaceOnUse"><path d="M ${gs * 5} 0 L 0 0 0 ${gs * 5}" class="grid-major"/></pattern>
    </defs>
    <rect class="cv-bg" x="-400" y="-400" width="800" height="800"/>
    <g id="cvWorld" transform="${flip ? 'rotate(180)' : ''}">
      <rect x="-200" y="-200" width="400" height="400" fill="url(#cvGridMinor)"/>
      <rect x="-200" y="-200" width="400" height="400" fill="url(#cvGridMajor)"/>
      <g class="cv-risers">${risers}</g>
      ${audTxt}
      <g class="cv-markers">${L.markers.map(mk => cvMarkerSvg(mk, flip) + cvLockSvg(mk)).join('')}</g>
      <g class="cv-circles">${circles}</g>
      <g id="cvGhost"></g>
      <g id="cvHandles">${cvRotHandleSvg(s)}</g>
    </g>`;
  if (!cvView.vb) cvFit(s, g);
  else cvApplyVb();
  if (cvIsFloor(s)) { flRenderList(s); flRenderSel(s); } else cvRenderTray(s);
  const h = cvHist.get(s.id);
  const ub = setupCardEl.querySelector('[data-cv="undo"]'), rb = setupCardEl.querySelector('[data-cv="redo"]');
  if (ub) ub.disabled = !(h && h.past.length);
  if (rb) rb.disabled = !(h && h.future.length);
}

function fmtFtIn(ft) {
  const inch = Math.round(ft * 12);
  return `${Math.floor(inch / 12)}′${inch % 12 ? (inch % 12) + '″' : ''}`;
}

function cvRenderTray(s) {
  const tray = document.getElementById('cvTray');
  if (!tray) return;
  const active = ens.members.filter(m => m.active);
  const placed = new Set(s.placements.map(p => p.memberId));
  const un = active.filter(m => !placed.has(m.id)).sort(byPartThenName);
  document.getElementById('cvTrayHead').textContent = `Not placed · ${un.length} of ${active.length}`;
  const selId = cvSel && cvSel.kind === 'member' ? cvSel.id : '';
  const attCls = m => typeof attTrayCls === 'function' ? attTrayCls(s, m) : '';   // attend.js: missing and not on this chart
  tray.innerHTML = un.length ? un.map(m => `<span class="tray-c${m.id === selId ? ' sel' : ''}${attCls(m)}" data-tm="${esc(m.id)}">${circleHtml(m, agePx(m, 46), s.partOverrides[m.id])}</span>`).join('')
    : '<div class="f-hint">Everyone is placed.</div>';
}

// ── Rotation handle (pianos and musicians' chairs) ──────────────────────────────────────────
// As MiKonsole's Magic Sheet does for fixtures (Mike, 2026-10-24): a curved
// double arrow on a short dashed stem above the selected piano. Drag it to
// turn the piano, 1° at a time (Shift: 15° steps); the angle shows beside it.
const ROT_TYPES = ['grand', 'upright', 'perc', 'strings', 'brass', 'winds', 'musician',   // pianos and musicians' chairs (Mike, 2026-10-24)
  'sp-rect', 'sp-round', 'sp-wall', 'sp-stairs', 'sp-arc'];                                   // and set pieces (Phase 8)
// Feet per screen pixel at the current zoom (the drawing is fitted 'meet')
function cvPxFt() {
  const svg = document.getElementById('cv');
  const v = cvView && cvView.vb;
  if (!svg || !v) return 0.05;
  const r = svg.getBoundingClientRect();
  if (!r.width || !r.height) return 0.05;
  return Math.max(v.w / r.width, v.h / r.height);
}
function cvRotHandleSvg(s) {
  if (!cvSel || cvSel.kind !== 'marker') return '';
  const mk = s.layout.markers.find(x => x.id === cvSel.id);
  if (!mk || !ROT_TYPES.includes(mk.type) || cvLocked(mk)) return '';
  if (cvDrag && cvDrag.kind === 'marker') return '';                       // hidden while the piano is moved
  const T = mkSize(mk);
  const flip = s.view === 'singers';
  const sc = cvPxFt();
  const a = mk.rot * Math.PI / 180;
  const halfH = (Math.abs(T.w * Math.sin(a)) + Math.abs(T.l * Math.cos(a))) / 2;   // half its height as drawn
  const up = flip ? 1 : -1;                                                // up the screen, in feet
  const top = mk.y + up * (halfH + 0.25);
  const gx = mk.x, gy = top + up * 26 * sc;
  const turning = cvDrag && cvDrag.kind === 'rotate' && cvDrag.mk === mk;
  return `<line class="cv-rot-stem" x1="${f2(gx)}" y1="${f2(top)}" x2="${f2(gx)}" y2="${f2(gy - up * 10 * sc)}"/>
    <g class="cv-rot" data-rot="${esc(mk.id)}" transform="translate(${f2(gx)} ${f2(gy)})${flip ? ' rotate(180)' : ''} scale(${sc})">
      <title>Drag to rotate (Shift = 15° steps)</title>
      <circle r="12" fill="#000" fill-opacity="0.01"/>
      <circle class="cv-rot-disc" r="10"/>
      <path d="M -6 2 A 6 6 0 0 1 6 2" fill="none" stroke="#f0e8d0" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M -9.2 1 L -2.8 1 L -6 6.4 Z M 2.8 1 L 9.2 1 L 6 6.4 Z" fill="#f0e8d0"/>
      ${turning ? `<text class="cv-rot-read" x="15" y="4">${Math.round(mk.rot)}°</text>` : ''}
    </g>`;
}
function cvRefreshHandles() {
  const hg = document.getElementById('cvHandles');
  const s = curRiserSetup();
  if (hg && s) hg.innerHTML = cvRotHandleSvg(s);
}

// ── Zoom / pan ────────────────────────────────────────────────────────
function cvApplyVb() {
  const svg = document.getElementById('cv');
  if (!svg || !cvView.vb) return;
  const v = cvView.vb;
  svg.setAttribute('viewBox', `${f2(v.x)} ${f2(v.y)} ${f2(v.w)} ${f2(v.h)}`);
  cvRefreshHandles();
}
function cvFit(s, g) {
  const b = cvFitBox(s, g);
  let { x, y, w, h } = b;
  if (!cvIsFloor(s)) { y -= h * 0.1; h *= 1.1; }                             // room under the buttons along the top (the floor's even margins already leave it)
  cvView.vb = { x, y, w, h };
  cvApplyVb();
}
// Everything in the drawing, with a margin, as a view box (turned for Performers' View); print.js uses it too
function cvFitBox(s, g, view) {
  g = g || cvGeom(s);
  let { minX, maxX, minY, maxY } = g.bbox;
  s.layout.markers.forEach(mk => { const Z = mkSize(mk), r = Math.max(Z.w, Z.l, 2) / 2 + 0.5, rx = isChairMk(mk) ? Math.max(r, chairName(mk).length * 0.13 + 0.3) : r; minX = Math.min(minX, mk.x - rx); maxX = Math.max(maxX, mk.x + rx); minY = Math.min(minY, mk.y - r); maxY = Math.max(maxY, mk.y + r); });
  maxY = Math.max(maxY, g.bbox.maxY + (cvIsFloor(s) ? 3.5 : 10));            // room for AUDIENCE
  const m = 2;
  let x = minX - m, y = minY - m, w = maxX - minX + 2 * m, h = maxY - minY + 2 * m;
  if (cvIsFloor(s)) {
    // The open floor: as much room above the stage as below it, so the stage sits in the middle in
    // Director View and Performers' View alike (Mike, 2026-10-25)
    const c = -g.D / 2, half = Math.max(c - y, y + h - c);
    y = c - half; h = 2 * half;
  }
  if ((view || s.view) === 'singers') {                                       // turned 180°
    const nx = -(x + w);
    const ny = -(y + h);
    x = nx; y = ny;
  }
  return { x, y, w, h };
}
function cvZoom(factor, cx, cy) {
  const v = cvView.vb;
  if (!v) return;
  const nw = Math.max(4, Math.min(400, v.w * factor)), k = nw / v.w;
  const nh = v.h * k;
  if (cx == null) { cx = v.x + v.w / 2; cy = v.y + v.h / 2; }
  cvView.vb = { x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k, w: nw, h: nh };
  cvApplyVb();
}
// Pointer → root SVG coordinates, and → world (feet, unturned)
function cvRootPt(e) {
  const svg = document.getElementById('cv');
  const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}
function cvWorldPt(e) {
  const w = document.getElementById('cvWorld');
  const pt = document.getElementById('cv').createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  return pt.matrixTransform(w.getScreenCTM().inverse());
}

// ── Pointer: drag circles, markers, pan ───────────────────────────────
let cvDrag = null;   // { kind: 'tray'|'member'|'marker'|'pan', ... }
let cvLastMkTap = null;   // { id, t } of the last press on a marker, for double-click to edit

function overTray(e) { const t = document.getElementById('cvTray'); const box = t && t.closest('.cv-tray-box'); if (!box) return false; const r = box.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; }
function overCanvas(e) { const svg = document.getElementById('cv'); if (!svg) return false; const r = svg.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; }

function cvGhostAt(s, m, place) {
  const gh = document.getElementById('cvGhost');
  if (!gh) return;
  if (!place) { gh.innerHTML = ''; return; }
  const g = cvGeom(s);
  gh.innerHTML = cvCircleSvg(s, m, cvPoint(s, g, place), s.view === 'singers', 'ghost');
}

// The open floor stays put under the mouse (Mike, 2026-10-24: grabbing a set piece and missing it
// moved the whole stage). There the drawing moves with the middle button, or Space + drag.
let cvSpace = false;
window.addEventListener('keydown', e => {
  if (e.code !== 'Space' || isField(e.target) || cvSpace || document.querySelector('.modal-overlay.open')) return;
  const s = curRiserSetup();
  if (!s || !cvIsFloor(s) || mode !== 'setups') return;
  e.preventDefault();
  cvSpace = true;
  cvSpaceTap = { t: Date.now(), panned: false };
  const svg = document.getElementById('cv');
  if (svg) svg.classList.add('panning');
}, true);
// Space held and dragged moves the drawing; a quick tap without a drag plays / pauses (play.js)
let cvSpaceTap = null;
function cvSpaceUp() { cvSpace = false; const svg = document.getElementById('cv'); if (svg) svg.classList.remove('panning'); }
window.addEventListener('keyup', e => {
  if (e.code !== 'Space') return;
  const tap = cvSpace && cvSpaceTap && !cvSpaceTap.panned && Date.now() - cvSpaceTap.t < 350;
  cvSpaceUp();
  cvSpaceTap = null;
  if (tap && typeof pbToggle === 'function') pbToggle();
}, true);
window.addEventListener('blur', cvSpaceUp);
// No middle-button autoscroll over the drawing
setupCardEl.addEventListener('mousedown', e => { if (e.button === 1 && e.target.closest('#cv')) e.preventDefault(); });

setupCardEl.addEventListener('pointerdown', e => {
  const s = curRiserSetup();
  if (!s) return;
  const midPan = e.button === 1 && !!e.target.closest('#cv');
  if (e.button !== 0 && !midPan) return;
  if (midPan || (cvSpace && e.target.closest('#cv'))) {
    e.preventDefault();
    if (cvSpaceTap) cvSpaceTap.panned = true;
    const r0 = cvRootPt(e);
    cvDrag = { kind: 'pan', pid: e.pointerId, rx: r0.x, ry: r0.y, vb: Object.assign({}, cvView.vb), moved: false, sx: e.clientX, sy: e.clientY, keepSel: true };
    document.getElementById('cv').setPointerCapture(e.pointerId);
    return;
  }
  const trayC = e.target.closest('[data-tm]');
  if (trayC) {
    const m = memberById(trayC.dataset.tm);
    if (!m) return;
    e.preventDefault();
    if (typeof arPickTray === 'function' && arPickTray(s, m)) return;      // arrange.js: Swap with…
    const float = document.createElement('div');
    float.className = 'cv-float-circ';
    float.innerHTML = circleHtml(m, agePx(m, 46), s.partOverrides[m.id]);
    document.body.appendChild(float);
    cvDrag = { kind: 'tray', m, float, pid: e.pointerId, place: null, sx: e.clientX, sy: e.clientY, moved: false };
    try { document.body.setPointerCapture(e.pointerId); } catch (_) {}     // keep the moves coming wherever the pointer goes
    cvMoveFloat(e);
    return;
  }
  if (!e.target.closest('#cv')) return;
  const rh = e.target.closest('[data-rot]');
  if (rh) {
    e.preventDefault();
    const mk = s.layout.markers.find(x => x.id === rh.dataset.rot);
    if (!mk) return;
    const w = cvWorldPt(e);
    cvDrag = { kind: 'rotate', mk, pid: e.pointerId, moved: false, sx: e.clientX, sy: e.clientY, rot0: mk.rot,
      a0: Math.atan2(w.y - mk.y, w.x - mk.x) * 180 / Math.PI };
    document.getElementById('cv').setPointerCapture(e.pointerId);
    return;
  }
  const pc = e.target.closest('[data-m]');
  const mkEl = e.target.closest('[data-mk]');
  if (pc && !pc.classList.contains('ghost')) {
    e.preventDefault();
    const m = memberById(pc.dataset.m);
    if (typeof arPointerMember === 'function' && arPointerMember(e, s, m)) return;   // arrange.js: Ctrl-click, Swap with…
    cvSel = { kind: 'member', id: m.id };
    cvDrag = { kind: 'member', m, pid: e.pointerId, moved: false, sx: e.clientX, sy: e.clientY, place: null, el: pc };
    // A circle inside a selection of several: the whole selection moves (arrange.js, 2026-11-14)
    if (typeof arGroupIds === 'function') cvDrag.group = arGroupIds(s, m);
    document.getElementById('cv').setPointerCapture(e.pointerId);
    pc.classList.add('sel');
    return;
  }
  if (mkEl) {
    e.preventDefault();
    const mk = s.layout.markers.find(x => x.id === mkEl.dataset.mk);
    if (!mk) return;
    // A second press on the same label or chair within 450 ms edits it. (The first press's
    // redraw replaces the element, so the browser's dblclick never reaches it.)
    const now = Date.now(), tap = cvLastMkTap;
    cvLastMkTap = { id: mk.id, t: now };
    if (tap && tap.id === mk.id && now - tap.t < 450 && (mk.type === 'label' || isChairMk(mk) || isSetPiece(mk))) { cvLastMkTap = null; cvEditLabel(s, mk); return; }
    cvSel = { kind: 'marker', id: mk.id };
    if (cvLocked(mk)) { cvRender(s); return; }                              // locked: selected, not moved
    const w = cvWorldPt(e);
    cvDrag = { kind: 'marker', mk, pid: e.pointerId, moved: false, sx: e.clientX, sy: e.clientY, ox: mk.x - w.x, oy: mk.y - w.y, el: mkEl, x0: mk.x, y0: mk.y };
    document.getElementById('cv').setPointerCapture(e.pointerId);
    return;
  }
  // Empty space: pan (and clear the selection). On the open floor it only clears the selection.
  // A box to select several (arrange.js): a drag on the open floor, Shift + drag on risers and chairs
  if (typeof arBandStart === 'function' && (cvIsFloor(s) || e.shiftKey) && arBandStart(e, s)) return;
  const r = cvRootPt(e);
  cvDrag = cvIsFloor(s) ? { kind: 'empty', pid: e.pointerId, moved: false, sx: e.clientX, sy: e.clientY }
    : { kind: 'pan', pid: e.pointerId, rx: r.x, ry: r.y, vb: Object.assign({}, cvView.vb), moved: false, sx: e.clientX, sy: e.clientY };
  document.getElementById('cv').setPointerCapture(e.pointerId);
});

// ◂ / ▸ in the top right corner of the performances list (Mike, 2026-10-24): hide it for more room
document.getElementById('btnListToggle').addEventListener('click', () => {
  const s = curRiserSetup();
  if (!s) return;
  cvListHidden = !cvListHidden;
  try { localStorage.setItem(LIST_KEY, cvListHidden ? '1' : '0'); } catch (_) {}
  cvView.vb = null;
  cvRerender(s);
});

// No native drag-and-drop of a circle or the drawing: it would cancel our drag part way
setupCardEl.addEventListener('dragstart', e => { if (e.target.closest && e.target.closest('#cv, .cv-tray-box')) e.preventDefault(); });

function cvMoveFloat(e) {
  if (!cvDrag || !cvDrag.float) return;
  cvDrag.float.style.left = e.clientX + 'px';
  cvDrag.float.style.top = e.clientY + 'px';
}

document.addEventListener('pointermove', e => {
  if (!cvDrag || e.pointerId !== cvDrag.pid) return;
  const s = curRiserSetup();
  if (!s) return;
  if (cvDrag.kind === 'tray') {
    if (Math.hypot(e.clientX - cvDrag.sx, e.clientY - cvDrag.sy) >= 3) cvDrag.moved = true;
    cvMoveFloat(e);
    cvDrag.place = overCanvas(e) ? cvSnapAt(s, cvGeom(s), cvWorldPt(e), cvDrag.m.id, true) : null;
    cvDrag.float.classList.toggle('dim', !!cvDrag.place);
    cvGhostAt(s, cvDrag.m, cvDrag.place);
    return;
  }
  if (!cvDrag.moved && Math.hypot(e.clientX - cvDrag.sx, e.clientY - cvDrag.sy) < 3) return;
  cvDrag.moved = true;
  if (cvDrag.kind === 'member') {
    const toTray = overTray(e);
    cvDrag.place = toTray ? null : cvSnapAt(s, cvGeom(s), cvWorldPt(e), cvDrag.m.id, false);
    if (cvDrag.group) arGroupMove(s, cvDrag);                              // arrange.js: ghosts for everyone
    else {
      cvDrag.el.style.opacity = '0.25';
      cvGhostAt(s, cvDrag.m, cvDrag.place);
    }
    // Off the rows (over the grid, the gap or the list) the circle floats with the pointer (Mike, 2026-10-24)
    if (!cvDrag.float) {
      cvDrag.float = document.createElement('div');
      cvDrag.float.className = 'cv-float-circ';
      cvDrag.float.innerHTML = circleHtml(cvDrag.m, agePx(cvDrag.m, 46), s.partOverrides[cvDrag.m.id]);
      document.body.appendChild(cvDrag.float);
    }
    cvMoveFloat(e);
    cvDrag.float.classList.toggle('dim', !!cvDrag.place && !(cvDrag.plan && cvDrag.plan.why));   // a group that can't go there: not dimmed
    document.getElementById('cvTray').classList.toggle('drop', toTray);
  } else if (cvDrag.kind === 'marker') {
    const w = cvWorldPt(e);
    const snap = v => GRID_SIZES[cvGrid] && e.shiftKey ? v : Math.round(v / 0.25) * 0.25;   // quarter-foot steps; Shift: free
    cvDrag.mk.x = snap(w.x + cvDrag.ox); cvDrag.mk.y = snap(w.y + cvDrag.oy);
    cvDrag.el.setAttribute('transform', `translate(${f2(cvDrag.mk.x)} ${f2(cvDrag.mk.y)}) rotate(${f2(cvDrag.mk.rot)})`);
    cvRefreshHandles();
  } else if (cvDrag.kind === 'rotate') {
    const w = cvWorldPt(e);
    const ang = Math.atan2(w.y - cvDrag.mk.y, w.x - cvDrag.mk.x) * 180 / Math.PI;
    let r = cvDrag.rot0 + (ang - cvDrag.a0);
    r = e.shiftKey ? Math.round(r / 15) * 15 : Math.round(r);             // Shift = 15° steps
    r = ((r % 360) + 360) % 360;
    cvDrag.mk.rot = r;
    const mg = document.querySelector('#cv .cv-markers');
    if (mg) mg.innerHTML = s.layout.markers.map(mk => cvMarkerSvg(mk, s.view === 'singers') + cvLockSvg(mk)).join('');
    cvRefreshHandles();
  } else if (cvDrag.kind === 'band') {
    arBandMove(e);                                                          // arrange.js
  } else if (cvDrag.kind === 'pan') {
    const svg = document.getElementById('cv');
    const k = cvDrag.vb.w / svg.getBoundingClientRect().width;
    const kk = Math.max(k, cvDrag.vb.h / svg.getBoundingClientRect().height);
    cvView.vb = { x: cvDrag.vb.x - (e.clientX - cvDrag.sx) * kk, y: cvDrag.vb.y - (e.clientY - cvDrag.sy) * kk, w: cvDrag.vb.w, h: cvDrag.vb.h };
    cvApplyVb();
  }
});

function cvPlace(s, mid, place) {
  if (cvIsFloor(s)) { flPlace(s, mid, place); return; }                    // floor.js
  if (cvIsSeat(s)) { stPlace(s, mid, place); return; }
  const i = s.placements.findIndex(p => p.memberId === mid);
  const pl = { memberId: mid, unit: place.unit, step: place.step, u: place.u };
  if (i >= 0) s.placements[i] = pl; else s.placements.push(pl);
}

document.addEventListener('pointerup', e => {
  if (!cvDrag || e.pointerId !== cvDrag.pid) return;
  const d = cvDrag;
  cvDrag = null;
  const s = curRiserSetup();
  if (d.float) d.float.remove();
  const tray = document.getElementById('cvTray');
  if (tray) tray.classList.remove('drop');
  if (!s) return;
  if (d.kind === 'tray') {
    if (d.place) { cvSel = { kind: 'member', id: d.m.id }; cvChange(s, () => cvPlace(s, d.m.id, d.place)); }
    else if (!d.moved) { cvSel = { kind: 'member', id: d.m.id }; cvRender(s); }    // a click: selected (for Members)
    else cvGhostAt(s, null, null);
    return;
  }
  if (d.kind === 'rotate') {
    const r = d.mk.rot;
    d.mk.rot = d.rot0;                                                      // history gets the old angle
    if (d.moved && r !== d.rot0) cvChange(s, () => { d.mk.rot = r; });
    else cvRender(s);
    return;
  }
  if (d.kind === 'band') { arBandEnd(s, d); return; }                    // arrange.js
  if (d.kind === 'member') {
    if (!d.moved) { if (typeof arCollapse === 'function') arCollapse(d.m.id); cvRender(s); return; }   // a click: selected (just this one)
    if (d.group) { arGroupDrop(s, d, overTray(e)); return; }               // arrange.js: several at once
    if (overTray(e) && !cvIsFloor(s)) { cvSel = null; cvChange(s, () => { s.placements = s.placements.filter(p => p.memberId !== d.m.id); }); return; }   // on the floor everyone stays placed
    if (d.place) cvChange(s, () => cvPlace(s, d.m.id, d.place));
    else cvRender(s);                                                       // nowhere near a row: stays put
    return;
  }
  if (d.kind === 'marker') {
    if (!d.moved) { cvRender(s); return; }
    const x = d.mk.x, y = d.mk.y;
    d.mk.x = d.x0; d.mk.y = d.y0;                                           // history gets the old place
    cvChange(s, () => { d.mk.x = x; d.mk.y = y; });
    return;
  }
  if ((d.kind === 'empty' || (d.kind === 'pan' && !d.keepSel)) && !d.moved && cvSel) { cvSel = null; cvRender(s); }
});
document.addEventListener('pointercancel', e => {
  if (!cvDrag || e.pointerId !== cvDrag.pid) return;
  if (cvDrag.float) cvDrag.float.remove();
  cvDrag = null;
  const s = curRiserSetup();
  if (s) cvRender(s);
});

setupCardEl.addEventListener('wheel', e => {
  if (!e.target.closest('#cv') || !cvView || !cvView.vb) return;
  e.preventDefault();
  const r = cvRootPt(e);
  cvZoom(e.deltaY > 0 ? 1.12 : 1 / 1.12, r.x, r.y);
}, { passive: false });
setupCardEl.addEventListener('dblclick', e => {
  const s = curRiserSetup();
  if (!s || !e.target.closest('#cv') || e.target.closest('[data-rot]')) return;
  const mkEl = e.target.closest('[data-mk]');
  if (mkEl) { const mk = s.layout.markers.find(x => x.id === mkEl.dataset.mk); if (mk && (mk.type === 'label' || isChairMk(mk) || isSetPiece(mk))) cvEditLabel(s, mk); return; }
  if (!e.target.closest('[data-m]')) cvFit(s);
});

// ── Toolbar ───────────────────────────────────────────────────────────
// Placements on a unit or step that no longer exists go back to the tray
function cvDropMissing(s) {
  const g = cvGeomOf(s, s.layout);
  s.placements = s.placements.filter(p => cvValid(s, g, p));
}
function cvLostBy(s, L2) {
  const g = cvGeomOf(s, L2);
  return s.placements.filter(p => !cvValid(s, g, p)).length;
}
async function cvLayoutChange(s, mutate, what) {
  const L2 = JSON.parse(JSON.stringify(s.layout));
  mutate(L2);
  const lost = cvLostBy(s, L2);
  if (lost) {
    const ok = await ask(`${what}?`, `${cvNoPlace(s, lost)}. They go back to the Not placed list.`,
      [{ label: 'Cancel', value: false }, { label: 'Change', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) { cvRender(s); cvRerender(s); return; }
  }
  cvChange(s, () => { s.layout = L2; cvDropMissing(s); });
  cvView.vb = null;
  cvRerender(s);
}
function riserCtx(s) { const x = setupById(s.id); return [x.perf, x.setup]; }

// The Risers button: what's there, in a few words
function cvRisersText(L) {
  const shape = L.units.every(u => !u.flipped) ? 'arc' : L.units.length > 1 && L.units.every((u, k) => u.flipped === (k % 2 === 1)) ? 'straight' : 'mixed';
  const fl = floorRows(L).length;
  return `Risers: ${L.units.length} × ${L.steps}-step, ${shape}${fl ? ` · ${fl} floor row${fl === 1 ? '' : 's'}` : ''}`;
}
// The Risers window: everything about the riser row, applied together on OK (asks first if
// anyone would lose their step)
function cvRisersDialog(s) {
  const ov = document.getElementById('cvPromptOverlay');
  const body = document.getElementById('cvPromptBody');
  const d = JSON.parse(JSON.stringify(s.layout));
  const shape = () => d.units.every(u => !u.flipped) ? 'arc' : d.units.length > 1 && d.units.every((u, k) => u.flipped === (k % 2 === 1)) ? 'straight' : 'mixed';
  const floorSel = (key, label) => `<select class="mi-select" data-rd="${key}"${key === 'floor2' && d.floor === 'none' ? ' disabled' : ''}>
      <option value="none"${d[key] === 'none' ? ' selected' : ''}>None</option>
      <option value="standing"${d[key] === 'standing' ? ' selected' : ''}>Standing</option>
      <option value="chairs"${d[key] === 'chairs' ? ' selected' : ''}>Chairs</option></select>`;
  const draw = () => {
    body.innerHTML = `<div class="modal-title">Risers</div>
      <div class="modal-sub">${esc(RISER_MODELS[d.model].name)} (Wenger). Right-click a unit on the drawing to flip just that one, or add or remove a unit beside it.</div>
      <div style="margin-top:12px">
        <div class="pr-row"><span class="mi-label">Steps</span><div class="seg" role="group">${[3, 4].map(n => `<button class="mi-btn seg-btn${d.steps === n ? ' on' : ''}" data-rd="steps" data-n="${n}">${n}-step</button>`).join('')}</div></div>
        <div class="pr-row"><span class="mi-label">Units</span><div class="rs-units"><button class="mi-btn" data-rd="units-"${d.units.length <= 1 ? ' disabled' : ''}>−</button><span>${d.units.length} unit${d.units.length === 1 ? '' : 's'}</span><button class="mi-btn" data-rd="units+"${d.units.length >= 16 ? ' disabled' : ''}>+</button></div></div>
        <div class="pr-row"><span class="mi-label">Shape</span><div class="seg" role="group">
          <button class="mi-btn seg-btn${shape() === 'arc' ? ' on' : ''}" data-rd="arc" title="No units flipped">Arc</button>
          <button class="mi-btn seg-btn${shape() === 'straight' ? ' on' : ''}" data-rd="straight" title="Every other unit flipped">Straight</button></div>
          ${shape() === 'mixed' ? '<span class="f-hint inline">some units flipped one by one</span>' : ''}</div>
        <div class="pr-row"><span class="mi-label">Floor row 1</span>${floorSel('floor')}</div>
        <div class="pr-row"><span class="mi-label">Floor row 2</span>${floorSel('floor2')}</div>
      </div>
      <div class="modal-btns"><button class="mi-btn" id="cvPromptCancel">Cancel</button><button class="mi-btn mi-btn-go" id="cvPromptOk" style="padding:9px 18px">OK</button></div>`;
  };
  draw();
  ov.classList.add('open');
  const done = ok => {
    ov.classList.remove('open');
    body.onclick = body.onchange = body.onkeydown = null;
    if (!ok || JSON.stringify(d) === JSON.stringify(s.layout)) return;
    cvLayoutChange(s, L => { L.steps = d.steps; L.units = d.units; L.floor = d.floor; L.floor2 = d.floor === 'none' ? 'none' : d.floor2; }, 'Change the risers');
  };
  body.onclick = ev => {
    const t = ev.target;
    if (t.id === 'cvPromptOk') return done(true);
    if (t.id === 'cvPromptCancel') return done(false);
    const b = t.closest('button[data-rd]');
    if (!b) return;
    const a = b.dataset.rd;
    if (a === 'steps') d.steps = +b.dataset.n === 4 ? 4 : 3;
    else if (a === 'units+' && d.units.length < 16) d.units.push({ flipped: d.units.length ? !d.units[d.units.length - 1].flipped && d.units.some(u => u.flipped) : false });
    else if (a === 'units-' && d.units.length > 1) d.units.pop();
    else if (a === 'arc') d.units.forEach(u => { u.flipped = false; });
    else if (a === 'straight') d.units.forEach((u, k) => { u.flipped = k % 2 === 1; });
    draw();
  };
  body.onchange = ev => {
    const k = ev.target.dataset && ev.target.dataset.rd;
    if (k === 'floor') { d.floor = ev.target.value; if (d.floor === 'none') d.floor2 = 'none'; draw(); }
    else if (k === 'floor2') d.floor2 = ev.target.value;
  };
  body.onkeydown = ev => {
    if (ev.key === 'Enter' && ev.target.tagName !== 'SELECT') { ev.preventDefault(); done(true); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); done(false); }
  };
  setTimeout(() => { const f = body.querySelector('#cvPromptOk'); if (f) f.focus(); }, 0);
}

setupCardEl.addEventListener('click', e => {
  const s = curRiserSetup();
  const b = e.target.closest('[data-cv]');
  if (!s || !b || b.tagName === 'SELECT') return;
  const a = b.dataset.cv;
  if (a === 'steps') {
    const n = +b.dataset.n;
    if (n !== s.layout.steps) cvLayoutChange(s, L => { L.steps = n; }, `Change to ${n}-step risers`);
  } else if (a === 'units+') cvLayoutChange(s, L => { L.units.push({ flipped: L.units.length ? !L.units[L.units.length - 1].flipped && L.units.some(u => u.flipped) : false }); }, 'Add a unit');
  else if (a === 'units-') cvLayoutChange(s, L => { L.units.pop(); }, 'Remove the last unit');
  else if (a === 'arc') cvLayoutChange(s, L => { L.units.forEach(u => { u.flipped = false; }); }, 'Make an arc');
  else if (a === 'straight') cvLayoutChange(s, L => { L.units.forEach((u, k) => { u.flipped = k % 2 === 1; }); }, 'Make a straight row');
  else if (a === 'view') {
    const v = b.dataset.v === 'singers' ? 'singers' : 'director';
    if (v === s.view) return;
    s.view = v;
    markDirty();
    cvView.vb = null;
    if (cvView.floor) cvView.view = v;
    cvRerender(s);
  }
  else if (a === 'undo') cvUndo(s, false);
  else if (a === 'redo') cvUndo(s, true);
  else if (a === 'fit') cvFit(s);
  else if (a === 'zin') cvZoom(1 / 1.25);
  else if (a === 'zout') cvZoom(1.25);
  else if (a === 'all') cvUseForAll(s);
  else if (a === 'risers') cvRisersDialog(s);
});
setupCardEl.addEventListener('change', e => {
  const s = curRiserSetup();
  const el = e.target.closest('[data-cv]');
  if (!s || !el) return;
  const a = el.dataset.cv;
  if (a === 'names') { const on = !!el.checked; if (on !== !!s.layout.names) cvChange(s, () => { s.layout.names = on; }); return; }
  if (a === 'model') cvLayoutChange(s, L => { L.model = el.value; }, 'Change the riser model');
  else if (a === 'floor') cvLayoutChange(s, L => { L.floor = el.value; if (L.floor === 'none') L.floor2 = 'none'; },
    el.value === 'none' ? (s.layout.floor2 !== 'none' ? 'Remove both floor rows' : 'Remove the floor row') : 'Change floor row 1');
  else if (a === 'floor2') cvLayoutChange(s, L => { L.floor2 = L.floor === 'none' ? 'none' : el.value; }, el.value === 'none' ? 'Remove floor row 2' : 'Change floor row 2');
  else if (a === 'grid') {
    cvGrid = GRID_SIZES[el.value] ? el.value : '1ft';
    try { localStorage.setItem(GRID_KEY, cvGrid); } catch (_) {}
    cvRender(s);
  } else if (a === 'add') {
    const type = el.value;
    el.value = '';
    if (!MARKER_TYPES[type]) return;
    cvAddMarker(s, type);
  }
});

// A musician's chair goes in a row in front of the risers (or chairs), 2'6" apart: beside
// the last chair of its section if there is one, otherwise the free place nearest the
// middle; a new row 3' further forward when the row is full. A chair's space includes
// its name under it (a piano too), so names don't run into the director or another chair.
const CHAIR_GAP = 2.5, CHAIR_ROW = 3;
function cvMkBox(m) {
  const T = MARKER_TYPES[m.type];
  if (T.chair) return { x0: m.x - 1, x1: m.x + 1, y0: m.y - T.l / 2 - 0.25, y1: m.y + T.l / 2 + 0.7 };
  const named = m.type === 'grand' || m.type === 'upright';             // a piano's name is in front of its keyboard
  return { x0: m.x - T.w / 2, x1: m.x + T.w / 2, y0: m.y - T.l / 2, y1: m.y + T.l / 2 + (named ? 0.7 : 0) };
}
function cvChairSpot(s, g, type) {
  const taken = (x, y) => {
    const b = cvMkBox({ type, x, y });
    return s.layout.markers.some(m => {
      if (m.type === 'label') return false;
      const o = cvMkBox(m);
      return b.x0 < o.x1 + 0.2 && o.x0 < b.x1 + 0.2 && b.y0 < o.y1 + 0.2 && o.y0 < b.y1 + 0.2;
    });
  };
  const same = s.layout.markers.filter(m => m.type === type);
  if (same.length) {
    const last = same[same.length - 1];
    for (let k = 1; k <= 40; k++) for (const x of [last.x + CHAIR_GAP * k, last.x - CHAIR_GAP * k]) if (!taken(x, last.y)) return { x, y: last.y };
  }
  const half = Math.max(5, (g.bbox.maxX - g.bbox.minX) / 2);
  for (let r = 0; r < 8; r++) {
    const y = g.bbox.maxY + 2.5 + r * CHAIR_ROW;
    for (let k = 0; k * CHAIR_GAP <= half; k++) for (const x of k ? [-CHAIR_GAP * k, CHAIR_GAP * k] : [0]) if (!taken(x, y)) return { x, y };
  }
  return { x: 0, y: g.bbox.maxY + 2.5 };
}

function cvAddMarker(s, type) {
  const g = cvGeom(s);
  const v = cvView.vb;
  if (cvIsFloor(s)) { flAddSetPiece(s, type); return; }                     // floor.js
  if (MARKER_TYPES[type].chair) {
    const p = cvChairSpot(s, g, type);
    const mk = { id: uid(), type, x: p.x, y: p.y, rot: 0, text: '' };
    cvSel = { kind: 'marker', id: mk.id };
    cvChange(s, () => s.layout.markers.push(mk));
    if (v && (p.x - 1 < v.x || p.x + 1 > v.x + v.w || p.y - 1 < v.y || p.y + 1.5 > v.y + v.h)) cvFit(s);
    return;
  }
  // Grand to the front left, upright to the front right, labels behind the risers;
  // a second one of the same kind goes beside the first
  const T = MARKER_TYPES[type];
  let x = type === 'grand' ? g.bbox.minX - T.w / 2 - 1 : type === 'upright' ? g.bbox.maxX + T.w / 2 + 1 : 0;
  let y = type === 'label' ? g.bbox.minY - 2 : g.bbox.maxY + (type === 'director' ? 5 : 3);
  const step = type === 'upright' ? -(T.w + 1) : type === 'grand' ? T.w + 1 : 3;
  while (s.layout.markers.some(m => m.type === type && Math.abs(m.x - x) < 0.5 && Math.abs(m.y - y) < 0.5)) x += step;
  const mk = { id: uid(), type, x, y, rot: 0, text: type === 'label' ? 'Label' : '' };
  cvSel = { kind: 'marker', id: mk.id };
  cvChange(s, () => s.layout.markers.push(mk));
  if (v && (x < v.x || x > v.x + v.w || y < v.y || y > v.y + v.h)) cvFit(s);
  if (type === 'label') cvEditLabel(s, mk);
}

// Even Out (spacing a row's singers equally) was taken out, button and menu item (Mike, 2026-10-24):
// it moved people already placed. The earlier canvas.js in Claude outputs still has it.

async function cvUseForAll(s) {
  const x = setupById(s.id);
  const seat = cvIsSeat(s);
  const others = x.perf.setups.filter(o => o !== s && o.layoutType === s.layoutType);
  if (!others.length) { toast(`No other ${seat ? 'seating charts' : 'riser stage plots'} in ${x.perf.name}.`); return; }
  const L = JSON.parse(JSON.stringify(s.layout));
  others.forEach(o => cvEnsure(o));
  const lost = others.reduce((n, o) => n + cvLostBy(o, L), 0);
  const ok = await ask(seat ? `Use this seating for all of ${x.perf.name}?` : `Use these risers for all of ${x.perf.name}?`,
    (seat ? `The rows, chairs, aisles, pianos, musicians' chairs, director and labels are copied to ${others.length} other seating chart${others.length === 1 ? '' : 's'}: ${others.map(o => o.name).join(', ')}. Who sits where stays as it is in each.`
      : `The risers, floor rows, pianos, musicians' chairs, director and labels are copied to ${others.length} other stage plot${others.length === 1 ? '' : 's'}: ${others.map(o => o.name).join(', ')}. Who stands where stays as it is in each.`) +
    (lost ? `\n\n${lost} member${lost === 1 ? '' : 's'} in those stage plots would have no ${seat ? 'chair' : 'step'} and go back to their Not placed list.` : ''),
    [{ label: 'Cancel', value: false }, { label: 'Use for All', value: true, cls: 'mi-btn-go' }], false);
  if (!ok) return;
  others.forEach(o => {
    cvPush(o);
    o.layout = JSON.parse(JSON.stringify(L));
    o.layout.markers.forEach(mk => { mk.id = uid(); });
    cvDropMissing(o);
  });
  markDirty();
  renderTree();
  toast(`${seat ? 'Seating' : 'Risers'} copied to ${others.length} stage plot${others.length === 1 ? '' : 's'}`, 'ok');
}

// ── Right-click menus ─────────────────────────────────────────────────
const ctxEl = document.getElementById('ctxMenu');
let ctx = null;
function ctxOpen() { return ctxEl.classList.contains('open'); }
function ctxClose() { ctxEl.classList.remove('open'); ctx = null; }
function ctxShow(e, items, data) {
  ctx = Object.assign({ items }, data);
  ctxEl.innerHTML = items.map((it, i) => it === '-' ? '<div class="menu-sep"></div>'
    : it.head ? `<div class="ctx-head">${esc(it.head)}</div>`
    : `<button class="menu-item${it.on ? ' on' : ''}" data-i="${i}"${it.disabled ? ' disabled' : ''}>${it.html || esc(it.label)}${it.hint ? `<span class="menu-hint">${esc(it.hint)}</span>` : ''}</button>`).join('');
  ctxEl.classList.add('open');
  const r = ctxEl.getBoundingClientRect();
  ctxEl.style.left = Math.min(e.clientX, window.innerWidth - r.width - 8) + 'px';
  ctxEl.style.top = Math.min(e.clientY, window.innerHeight - r.height - 8) + 'px';
}
ctxEl.addEventListener('click', e => {
  const b = e.target.closest('[data-i]');
  if (!b || !ctx) return;
  const it = ctx.items[+b.dataset.i];
  ctxClose();
  if (it && it.run) it.run();
});
document.addEventListener('pointerdown', e => { if (ctxOpen() && !ctxEl.contains(e.target)) ctxClose(); }, true);

setupCardEl.addEventListener('contextmenu', e => {
  const s = curRiserSetup();
  if (!s || !e.target.closest('#cv, #cvTray')) return;
  e.preventDefault();
  const pc = e.target.closest('[data-m], [data-tm]');
  if (pc) {
    const m = memberById(pc.dataset.m || pc.dataset.tm);
    if (!m) return;
    const placed = s.placements.find(p => p.memberId === m.id);
    const cur = memberColorId(s, m);
    const sw = id => `<span class="swatch" style="background:${partColor(id)}"></span>`;
    const items = [{ head: `${fullName(m) || '(no name)'} · ${ens.kind === 'dramatic' ? 'billing' : 'part'} in this ${cvIsFloor(s) ? 'beat' : 'stage plot'}` },
      { html: `${sw(m.part)}Usual ${ens.kind === 'dramatic' ? 'billing' : 'part'} (${esc(partName(m.part) || 'none')})`, on: s.partOverrides[m.id] == null, run: () => cvChange(s, () => { delete s.partOverrides[m.id]; }) },
      ...ens.parts.filter(p => p.id !== m.part).map(p => ({ html: `${sw(p.id)}${esc(p.name)}`, on: cur === p.id && s.partOverrides[m.id] != null,
        run: () => cvChange(s, () => { s.partOverrides[m.id] = p.id; }) }))];
    if (placed && cvIsFloor(s)) items.push('-', ...flMemberItems(s, m));              // floor.js: into a wing, Role in this scene
    else if (placed) items.push('-',
      { label: 'Back to Not placed', hint: 'Delete', run: () => { cvSel = null; cvChange(s, () => { s.placements = s.placements.filter(p => p.memberId !== m.id); }); } });
    if (placed && cvIsSeat(s) && pc.dataset.m && stValid(cvGeom(s), placed)) items.push('-', ...stChairItems(s, placed.row, placed.seat));
    if (typeof arCtxItems === 'function') items.push(...arCtxItems(s, m));        // arrange.js: Swap with…, and the tools for a selection
    ctxShow(e, items);
    return;
  }
  const chairEl = e.target.closest('[data-chair]');
  if (chairEl && cvIsSeat(s)) {
    const [row, seat] = chairEl.dataset.chair.split(':').map(Number);
    ctxShow(e, stChairItems(s, row, seat));
    return;
  }
  const mkEl = e.target.closest('[data-mk]');
  if (mkEl) {
    const mk = s.layout.markers.find(x => x.id === mkEl.dataset.mk);
    if (!mk) return;
    cvSel = { kind: 'marker', id: mk.id };
    const turn = deg => cvChange(s, () => { mk.rot = ((mk.rot + deg) % 360 + 360) % 360; });
    const locked = cvLocked(mk), canLock = cvIsFloor(s) && (isSetPiece(mk) || mk.type === 'label');
    const lockItem = canLock ? [{ label: locked ? 'Unlock' : 'Lock in Place', hint: locked ? '🔒' : '', run: () => cvChange(s, () => { if (locked) delete mk.locked; else mk.locked = true; }) }, '-'] : [];
    const turns = ROT_TYPES.includes(mk.type) || locked ? [] : [
      { label: 'Turn 90° clockwise', hint: 'R', run: () => turn(90) },
      { label: 'Turn 15° clockwise', hint: 'Shift+R', run: () => turn(15) },
      { label: 'Turn 15° counter-clockwise', run: () => turn(-15) }, '-'];
    ctxShow(e, [{ head: MARKER_TYPES[mk.type].label },
      ...(mk.type === 'label' ? [{ label: 'Edit text…', run: () => cvEditLabel(s, mk) }, '-'] : []),
      ...(isChairMk(mk) || isSetPiece(mk) ? [{ label: 'Name…', hint: 'double-click', run: () => cvEditLabel(s, mk) }, '-'] : []),
      ...(cvIsFloor(s) ? [{ label: 'Copy', hint: 'Ctrl+C', run: () => flCopy(mk) },                       // floor.js
        { label: flPasteLabel(), hint: 'Ctrl+V', disabled: !flClip, run: () => flPaste(s, null) }, '-'] : []),
      ...lockItem,
      ...turns,
      { label: 'Delete', hint: 'Delete', disabled: locked, run: () => { cvSel = null; cvChange(s, () => { s.layout.markers = s.layout.markers.filter(x => x !== mk); }); } }]);
    cvRender(s);
    return;
  }
  if (cvIsFloor(s) && e.target.closest('#cv')) {                               // floor.js: paste a set piece where you clicked
    const w = cvWorldPt(e);
    ctxShow(e, [{ head: 'Set piece' }, { label: flPasteLabel() + ' here', hint: 'Ctrl+V', disabled: !flClip, run: () => flPaste(s, w) }]);
    return;
  }
  const unitEl = e.target.closest('[data-unit]');
  if (unitEl) {
    const i = +unitEl.dataset.unit;
    const u = s.layout.units[i];
    ctxShow(e, [{ head: `Unit ${i + 1}${u.flipped ? ' (flipped)' : ''}` },
      { label: u.flipped ? 'Unflip this unit' : 'Flip this unit', hint: 'wide end to the front', run: () => cvLayoutChange(s, L => { L.units[i].flipped = !L.units[i].flipped; }, 'Flip the unit') },
      { label: 'Add a unit to its left', run: () => cvInsertUnit(s, i) },
      { label: 'Add a unit to its right', run: () => cvInsertUnit(s, i + 1) },
      { label: 'Remove this unit', disabled: s.layout.units.length <= 1, run: () => cvRemoveUnit(s, i) }]);
  }
});

// Inserting or removing a unit in the middle shifts the unit numbers of the singers after it
function cvInsertUnit(s, at) {
  cvChange(s, () => {
    s.layout.units.splice(at, 0, { flipped: false });
    s.placements.forEach(p => { if (p.unit >= at) p.unit++; });
  });
  cvView.vb = null;
  renderRiserSetup(...riserCtx(s));
}
async function cvRemoveUnit(s, at) {
  const on = s.placements.filter(p => p.unit === at).length;
  if (on) {
    const ok = await ask(`Remove unit ${at + 1}?`, `${on} singer${on === 1 ? ' stands' : 's stand'} on it and go${on === 1 ? 'es' : ''} back to the Not placed list.`,
      [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, cls: 'mi-btn-red' }], false);
    if (!ok) return;
  }
  cvChange(s, () => {
    s.layout.units.splice(at, 1);
    s.placements = s.placements.filter(p => p.unit !== at);
    s.placements.forEach(p => { if (p.unit > at) p.unit--; });
  });
  cvView.vb = null;
  renderRiserSetup(...riserCtx(s));
}

// ── Text label: a small question window ───────────────────────────────
function cvEditLabel(s, mk) {
  const ov = document.getElementById('cvPromptOverlay');
  const body = document.getElementById('cvPromptBody');
  const chair = isChairMk(mk), piece = isSetPiece(mk);
  body.innerHTML = `<div class="modal-title">${chair ? 'Chair Name' : piece ? 'Set Piece Name' : 'Label Text'}</div>
    ${chair ? `<div class="modal-sub">Who or what sits here: Violin, Trumpet 1, Drums, Ana… Leave it empty for “${esc(MARKER_TYPES[mk.type].chair)}”.</div>` : ''}
    ${piece ? `<div class="modal-sub">What it stands for: Table, Bed, Door, Stairs to the loft… Leave it empty for “${esc(MARKER_TYPES[mk.type].label)}”.</div>` : ''}
    <input class="mi-input cv-prompt-in" id="cvPromptIn" value="${esc(chair ? chairName(mk) : mk.text)}" maxlength="${chair ? 30 : piece ? 40 : 60}" spellcheck="false">
    <div class="modal-btns"><button class="mi-btn" id="cvPromptCancel">Cancel</button><button class="mi-btn mi-btn-go" id="cvPromptOk" style="padding:9px 18px">OK</button></div>`;
  ov.classList.add('open');
  const inp = document.getElementById('cvPromptIn');
  setTimeout(() => { inp.focus(); inp.select(); }, 0);
  const done = ok => {
    ov.classList.remove('open');
    if (ok) {
      let t = inp.value.trim();
      if (chair) { if (t === MARKER_TYPES[mk.type].chair) t = ''; }
      else if (piece) { if (t === MARKER_TYPES[mk.type].label) t = ''; }
      else t = t || 'Label';
      if (t !== mk.text) cvChange(s, () => { mk.text = t; });
    }
  };
  document.getElementById('cvPromptOk').onclick = () => done(true);
  document.getElementById('cvPromptCancel').onclick = () => done(false);
  inp.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); done(true); } else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); done(false); } };
}
function cvPromptOpen() { return document.getElementById('cvPromptOverlay').classList.contains('open'); }

// ── Keys (called from setupsKeydown) ──────────────────────────────────
function canvasKeydown(e, ctrl) {
  if (cvPromptOpen()) return true;
  if (ctxOpen()) { if (e.key === 'Escape') { e.preventDefault(); ctxClose(); } return true; }
  const s = curRiserSetup();
  if (!s || isField(e.target)) return false;
  const k = e.key.toLowerCase();
  if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); cvUndo(s, false); return true; }
  if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); cvUndo(s, true); return true; }
  if (ctrl && cvIsFloor(s) && !e.shiftKey && (k === 'c' || k === 'v')) {          // floor.js: copy / paste a set piece
    const mk = k === 'c' && cvSel && cvSel.kind === 'marker' ? s.layout.markers.find(x => x.id === cvSel.id) : null;
    if (k === 'c' && !mk) return false;
    e.preventDefault();
    if (k === 'c') flCopy(mk); else flPaste(s, null);
    return true;
  }
  if (typeof arKeydown === 'function' && arKeydown(e, s, ctrl)) return true;   // arrange.js: Ctrl+A, Delete for several, Esc while picking
  if (ctrl || !cvSel) return false;
  if (e.key === 'Escape') { e.preventDefault(); cvSel = null; cvRender(s); return true; }
  if (cvSel.kind === 'marker') {
    const mk = s.layout.markers.find(x => x.id === cvSel.id);
    if (!mk) return false;
    if (cvLocked(mk) && (e.key === 'Delete' || e.key === 'Backspace' || k === 'r' || e.key.startsWith('Arrow'))) {
      e.preventDefault();
      if (!cvLockToastAt || Date.now() - cvLockToastAt > 3000) { cvLockToastAt = Date.now(); toast('That piece is locked in place. Right-click it ▸ Unlock to change it.'); }
      return true;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); cvSel = null; cvChange(s, () => { s.layout.markers = s.layout.markers.filter(x => x !== mk); }); return true; }
    if (k === 'r') { e.preventDefault(); const deg = e.shiftKey ? 15 : 90; cvChange(s, () => { mk.rot = (mk.rot + deg) % 360; }); return true; }
    const nudge = { ArrowLeft: [-0.25, 0], ArrowRight: [0.25, 0], ArrowUp: [0, -0.25], ArrowDown: [0, 0.25] }[e.key];
    if (nudge) { e.preventDefault(); const f = s.view === 'singers' ? -1 : 1; cvChange(s, () => { mk.x += nudge[0] * f; mk.y += nudge[1] * f; }); return true; }
    return false;
  }
  const pl = s.placements.find(p => p.memberId === cvSel.id);
  if (!pl) return false;
  if (cvIsFloor(s)) return flKeydown(e, s, pl);                            // floor.js
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); cvSel = null; cvChange(s, () => { s.placements = s.placements.filter(p => p !== pl); }); return true; }
  if (cvIsSeat(s)) return stKeydown(e, s, pl);                           // seating.js
  const g = riserGeom(s.layout);
  const f = s.view === 'singers' ? -1 : 1;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    // Slide along the row, 3" at a time (Shift: 1')
    e.preventDefault();
    const dir = (e.key === 'ArrowRight' ? 1 : -1) * f;
    const total = rowLengths(g, pl.step).reduce((a, b) => a + b, 0);
    const pos = Math.max(0, Math.min(total, rowPos(g, pl) + dir * (e.shiftKey ? 1 : 0.25)));
    cvChange(s, () => Object.assign(pl, fromRowPos(g, pl.step, pos)));
    return true;
  }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    // To the row behind / in front, at the same point along it
    e.preventDefault();
    const dir = (e.key === 'ArrowUp' ? 1 : -1) * f;
    const next = pl.step + dir;
    if (!rowExists(g, next)) return true;
    const frac = rowPos(g, pl) / rowLengths(g, pl.step).reduce((a, b) => a + b, 0);
    const total2 = rowLengths(g, next).reduce((a, b) => a + b, 0);
    cvChange(s, () => Object.assign(pl, fromRowPos(g, next, frac * total2)));
    return true;
  }
  return false;
}

// Resizing the window: keep the drawing fitted if it hasn't been zoomed
window.addEventListener('resize', () => { const s = curRiserSetup(); if (s && cvView) cvApplyVb(); });

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { riserGeom, defaultLayout, normalizeLayout, snapToRow, placePoint, rowPos, fromRowPos, rowLengths };
}
