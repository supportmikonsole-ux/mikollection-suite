'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: the open floor for Show Choir and Dramatic beats (Phase 8,
   MiStage_Blocking_Scope.md §4–6)
   - The stage: width × depth (feet), set once for the file, centre stage
     at x = 0, the downstage edge at y = 0, upstage towards −y (the same
     frame as the risers). A wing on each side, Stage Left on the +x side
     (the performers' left: the right of the screen in Director View).
   - Every active member is on stage or in a wing in every beat; a member
     with no place yet lands in the Stage Right wing, stacked in rows.
     A place is { x, y, wing }: on stage (wing null) x is feet from centre;
     in a wing, x is feet out from that side's stage edge, so places in the
     wings follow when the stage is made wider or narrower.
   - The number line along the downstage edge (§5): 0 at centre, marks
     every 2' or 4', each side labelled its own way. Snap to numbers.
   - Set pieces belong to the scene (answer 13): every beat of a scene
     shows the same pieces; the beat's layout.markers is the scene's list.
   canvas.js draws, drags, undoes and turns things for this file as it
   does for risers and chairs (the cv… helpers pick floor when
   s.layoutType === 'floor'). Loaded after canvas.js and blocking.js.
   ════════════════════════════════════════════════════════════════════ */

// ── The stage (file-wide) ─────────────────────────────────────────────
const NL_STYLES = [
  { id: 'feet',   label: 'Feet from center', hint: '2, 4, 6… (4, 8, 12… at 4′)' },
  { id: 'num',    label: 'Numbers',          hint: '1, 2, 3…' },
  { id: 'even',   label: 'Even numbers',     hint: '2, 4, 6…' },
  { id: 'odd',    label: 'Odd numbers',      hint: '1, 3, 5…' },
  { id: 'alpha',  label: 'Letters',          hint: 'A, B, C…' },
  { id: 'custom', label: 'Custom',           hint: 'typed, in order out from center' }
];
const STAGE_MAX = 200;
const FL_TRANSITIONS = [0, 0.25, 0.5, 0.75, 1, 1.5, 2, 3];   // the Transition choices, seconds

function stageDefaults(kind) {
  return { width: 40, depth: kind === 'showchoir' ? 30 : 24, wingWidth: 10 };
}
// The smallest stage: in Show Choir it holds the platform set with its add-ons and stairs
// (platforms.js; the base 4 × 4 is 32′ wide, from 10′ to 26′ upstage)
function stageMins(kind, P) {
  if (kind !== 'showchoir') return { width: 8, depth: 6 };
  const need = plNeeds(P || (typeof ens !== 'undefined' && ens && ens.platforms) || normalizePlatforms(null));
  return { width: Math.max(8, need.width), depth: Math.max(6, need.depth) };
}

function normalizeSide(raw, dflt) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const style = NL_STYLES.some(s => s.id === r.style) ? r.style : dflt;
  const start = r.start == null || r.start === '' ? null : String(r.start).trim().slice(0, 4);
  return { style, start: start || null, custom: (Array.isArray(r.custom) ? r.custom : []).map(x => String(x == null ? '' : x).trim().slice(0, 6)).slice(0, 60) };
}
function normalizeStage(raw, kind, P) {
  const d = stageDefaults(kind), mins = stageMins(kind, P);
  const r = raw && typeof raw === 'object' ? raw : {};
  // A missing or unreadable size takes the default; one under the smallest becomes the smallest
  // (Phase 9: the platform set can need more than the default 40′ × 30′)
  const num = (v, lo, dv) => {
    const ok = (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && isFinite(+v);
    return Math.min(STAGE_MAX, Math.max(lo, ok ? Math.round(+v * 4) / 4 : dv));
  };
  const nl = r.numberLine && typeof r.numberLine === 'object' ? r.numberLine : {};
  return {
    width: num(r.width, mins.width, d.width),
    depth: num(r.depth, mins.depth, d.depth),
    wingWidth: num(r.wingWidth, 3, d.wingWidth),
    centerLine: r.centerLine !== false,
    snapGrid: !!r.snapGrid,
    names: !!r.names,                                   // Names under the circles (Phase 10, Blocking Scope §3)
    transition: FL_TRANSITIONS.includes(+r.transition) ? +r.transition : 0,   // seconds: circles move to the next position (Mike, 2026-10-25)
    numberLine: {
      interval: nl.interval === 4 ? 4 : 2,
      center: nl.center == null ? '0' : String(nl.center).trim().slice(0, 4),
      left: normalizeSide(nl.left, 'feet'),            // stage left
      right: normalizeSide(nl.right, 'feet'),          // stage right
      upstage: !!nl.upstage,
      guides: !!nl.guides,
      snap: !!nl.snap
    }
  };
}
function flStage() {
  if (!ens.stage || !ens.stage.numberLine) ens.stage = normalizeStage(ens.stage, ens.kind, plSet());
  return ens.stage;
}

// ── Number line ───────────────────────────────────────────────────────
// How far the marks run each side of 0 (answer 18): across the platform set in Show Choir, extended on
// each side by add-ons outside it (platforms.js plSpan); the stage in Dramatic. { L: stage left, R: stage right }
function nlSpans(st, P) {
  const half = st.width / 2;
  if (ens.kind !== 'showchoir') return { L: half, R: half };
  const sp = plSpan(P || plSet());
  return { L: Math.min(half, sp.L), R: Math.min(half, sp.R) };
}
function nlCount(st, side, P) { const sp = nlSpans(st, P); return Math.floor((side === 'R' ? sp.R : sp.L) / st.numberLine.interval + 1e-6); }
function alphaLabel(n) {                                   // 0 → A, 25 → Z, 26 → AA
  let s = '';
  n = Math.max(0, n);
  do { s = String.fromCharCode(65 + n % 26) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return s;
}
// The label of mark k (1 = the first out from 0) on one side
function nlLabel(nl, side, k) {
  const sd = side === 'L' ? nl.left : nl.right;
  const st = sd.start;
  switch (sd.style) {
    case 'feet': return String(k * nl.interval);
    case 'num':  return String((parseInt(st, 10) || 1) + k - 1);
    case 'even': { let a = parseInt(st, 10); if (!isFinite(a)) a = 2; if (a % 2) a++; return String(a + 2 * (k - 1)); }
    case 'odd':  { let a = parseInt(st, 10); if (!isFinite(a)) a = 1; if (!(a % 2)) a++; return String(a + 2 * (k - 1)); }
    case 'alpha': { const c = /^[A-Za-z]$/.test(st || '') ? st.toUpperCase().charCodeAt(0) - 65 : 0; return alphaLabel(c + k - 1); }
    default: return sd.custom[k - 1] || '';
  }
}
// The marks, centre first: [{ x, label, side: 'C'|'L'|'R', k }]
function nlMarks(st, P) {
  const nl = st.numberLine, nL = nlCount(st, 'L', P), nR = nlCount(st, 'R', P);
  const out = [{ x: 0, label: nl.center, side: 'C', k: 0 }];
  for (let k = 1; k <= Math.max(nL, nR); k++) {
    if (k <= nL) out.push({ x: k * nl.interval, label: nlLabel(nl, 'L', k), side: 'L', k });     // stage left: +x
    if (k <= nR) out.push({ x: -k * nl.interval, label: nlLabel(nl, 'R', k), side: 'R', k });
  }
  return out;
}

// Where a place is, in words: "SL 4, 6′ upstage", "Stage Left wing"
function flWhere(st, pl) {
  if (pl.wing === 'L') return 'Stage Left wing';
  if (pl.wing === 'R') return 'Stage Right wing';
  const x = Math.max(-st.width / 2, Math.min(st.width / 2, pl.x));
  const up = Math.max(0, -pl.y);
  const nl = st.numberLine, k = Math.round(Math.abs(x) / nl.interval), n = nlCount(st, x > 0 ? 'L' : 'R');
  let across;
  if (k === 0) across = `Center${nl.center ? ' ' + nl.center : ''}`;
  else if (k <= n) across = `${x > 0 ? 'SL' : 'SR'} ${nlLabel(nl, x > 0 ? 'L' : 'R', k)}`;
  else across = `${x > 0 ? 'SL' : 'SR'}, ${fmtFtIn(Math.abs(x))} from center`;
  const on = ens.kind === 'showchoir' ? plOnWhat(plSet(), x, Math.max(-st.depth, Math.min(0, pl.y))) : '';   // platforms.js
  return `${across}, ${up < 0.125 ? 'on the downstage edge' : fmtFtIn(up) + ' upstage'}${on ? ', ' + on : ''}`;
}

// ── Geometry for canvas.js ────────────────────────────────────────────
function flGeom() {
  const st = flStage(), P = plSet();
  const W = st.width, D = st.depth, Ww = st.wingWidth;
  return { st, W, D, Ww, P, marks: nlMarks(st, P),
    bbox: { minX: -W / 2 - Ww, maxX: W / 2 + Ww, minY: -D - (st.numberLine.upstage ? 1.8 : 0), maxY: 1.8 } };
}
// A stored place → a point on the drawing
function flPoint(g, pl) {
  const y = Math.max(-g.D, Math.min(0, pl.y));
  if (pl.wing === 'L') return { x: g.W / 2 + Math.max(0, Math.min(g.Ww, pl.x)), y };
  if (pl.wing === 'R') return { x: -g.W / 2 - Math.max(0, Math.min(g.Ww, pl.x)), y };
  return { x: Math.max(-g.W / 2, Math.min(g.W / 2, pl.x)), y };
}
function flValid(pl) { return !!pl && isFinite(pl.x) && isFinite(pl.y); }
// A point on the drawing → a place (null when it's well off the stage and wings)
function flSnap(g, pt) {
  const outX = Math.abs(pt.x) - (g.W / 2 + g.Ww);
  if (outX > 4 || pt.y > 4 || pt.y < -g.D - 4) return null;
  let x = Math.max(-g.W / 2 - g.Ww, Math.min(g.W / 2 + g.Ww, pt.x));
  let y = Math.max(-g.D, Math.min(0, pt.y));
  const st = g.st, gs = GRID_SIZES[cvGrid] || 1;
  const onStage = Math.abs(x) <= g.W / 2;
  if (onStage && st.numberLine.snap) {
    let best = 0;
    g.marks.forEach(m => { if (Math.abs(m.x - x) < Math.abs(best - x)) best = m.x; });
    x = best;
    if (st.snapGrid) y = Math.round(y / gs) * gs;
    else y = Math.round(y / 0.25) * 0.25;
  } else if (st.snapGrid) {
    x = Math.round(x / gs) * gs; y = Math.round(y / gs) * gs;
  } else {
    x = Math.round(x / 0.25) * 0.25; y = Math.round(y / 0.25) * 0.25;   // 3″ steps
  }
  y = Math.max(-g.D, Math.min(0, y));
  if (x > g.W / 2) return { x: Math.min(g.Ww, x - g.W / 2), y, wing: 'L' };
  if (x < -g.W / 2) return { x: Math.min(g.Ww, -g.W / 2 - x), y, wing: 'R' };
  return { x, y, wing: null };
}
function flPlace(s, mid, place) {
  const i = s.placements.findIndex(p => p.memberId === mid);
  const pl = { memberId: mid, x: place.x, y: place.y, wing: place.wing || null };
  if (i >= 0) s.placements[i] = pl; else s.placements.push(pl);
}

// A free spot in a wing for someone with no place: rows from downstage up, out from the stage edge
function flWingSpot(s, g, side, taken) {
  const step = 1.75;
  const used = (taken || s.placements).filter(p => p.wing === side).map(p => ({ x: p.x, y: p.y }));
  for (let y = -1; y >= -g.D + 0.75; y -= step) {
    for (let x = 1; x <= g.Ww - 0.5; x += step) {
      if (!used.some(u => Math.hypot(u.x - x, u.y - y) < 1.4)) return { x: Math.round(x * 4) / 4, y: Math.round(y * 4) / 4, wing: side };
    }
  }
  return { x: 1, y: -1, wing: side };                      // full: on top of the first spot
}
// Everyone active gets a place (Blocking Scope §4: stage or wing in every beat)
function flFill(s) {
  const g = flGeom();
  const have = new Set(s.placements.map(p => p.memberId));
  ens.members.filter(m => m.active && !have.has(m.id)).sort(byPartThenName).forEach(m => {
    const p = flWingSpot(s, g, 'R');
    s.placements.push({ memberId: m.id, x: p.x, y: p.y, wing: 'R' });
  });
}

// ── Set pieces (Blocking Scope §6) ─────────────────────────────────────
const SP_TYPES = ['sp-rect', 'sp-round', 'sp-wall', 'sp-stairs', 'sp-arc'];
function normalizeSetPieces(raw) {
  return (Array.isArray(raw) ? raw : []).filter(m => m && (SP_TYPES.includes(m.type) || m.type === 'label') && isFinite(m.x) && isFinite(m.y))
    .map(m => {
      const T = MARKER_TYPES[m.type];
      const o = { id: String(m.id || uid()), type: m.type, x: +m.x, y: +m.y, rot: isFinite(m.rot) ? ((+m.rot % 360) + 360) % 360 : 0, text: String(m.text || '').slice(0, 40) };
      if (m.type !== 'label') {
        o.w = isFinite(m.w) && +m.w > 0 ? Math.min(100, +m.w) : T.w;
        o.l = isFinite(m.l) && +m.l > 0 ? Math.min(100, +m.l) : T.l;
      }
      if (m.locked === true) o.locked = true;                              // locked in place (Mike, 2026-11-02)
      return o;
    });
}

// ── The beat's layout ─────────────────────────────────────────────────
// The beat stores only { v, kind: 'floor' }; its markers are its scene's set pieces,
// through a property that isn't saved with the beat (so they're saved once, in the scene).
const flChecked = new WeakSet();
function flEnsure(s) {
  const x = beatById(s.id);
  if (!s.layout || typeof s.layout !== 'object' || Array.isArray(s.layout)) s.layout = {};
  if (!flChecked.has(s.layout)) {
    s.layout.v = 1;
    s.layout.kind = 'floor';
    Object.defineProperty(s.layout, 'markers', {
      configurable: true, enumerable: false,
      get: () => (x ? x.scene.setPieces : []),
      set: v => { if (x) x.scene.setPieces = v; }
    });
    flChecked.add(s.layout);
  }
  flStage();
  flFill(s);
  return s.layout;
}
// Undo (canvas.js cvRestore): the scene's set pieces and the stage come back too
function flRestore(s, o) {
  const x = beatById(s.id);
  if (x && Array.isArray(o.setPieces)) x.scene.setPieces = normalizeSetPieces(o.setPieces);
  if (x && o.roles && typeof o.roles === 'object') x.scene.roleOverrides = Object.assign({}, o.roles);   // Role in this scene
  if (o.platforms && ens.kind === 'showchoir') ens.platforms = normalizePlatforms(o.platforms);    // platforms.js
  if (o.stage) {
    const t = flStage().transition;                     // the Transition choice isn't part of undo
    ens.stage = normalizeStage(o.stage, ens.kind, plSet());
    ens.stage.transition = t;
  }
}

// ── Drawing ───────────────────────────────────────────────────────────
function flDrawBase(s, g, flip) {
  const st = g.st, nl = st.numberLine;
  const up = () => flip ? ' rotate(180)' : '';
  let out = '';
  // Wings, then the stage
  out += `<rect class="fl-wing" x="${f2(-g.W / 2 - g.Ww)}" y="${f2(-g.D)}" width="${f2(g.Ww)}" height="${f2(g.D)}"/>`;
  out += `<rect class="fl-wing" x="${f2(g.W / 2)}" y="${f2(-g.D)}" width="${f2(g.Ww)}" height="${f2(g.D)}"/>`;
  out += `<rect class="fl-stage" x="${f2(-g.W / 2)}" y="${f2(-g.D)}" width="${f2(g.W)}" height="${f2(g.D)}"/>`;
  if (g.P) out += plDrawSvg(g.P, flip, g.plOpts);                                       // Show Choir: the platform set (platforms.js)
  out += `<text class="fl-wing-lbl" transform="translate(${f2(-g.W / 2 - g.Ww / 2)} ${f2(-g.D - 0.9)})${up()}">STAGE RIGHT WING</text>`;
  out += `<text class="fl-wing-lbl" transform="translate(${f2(g.W / 2 + g.Ww / 2)} ${f2(-g.D - 0.9)})${up()}">STAGE LEFT WING</text>`;
  // Guides and the centre line
  if (nl.guides) g.marks.forEach(m => { if (m.side !== 'C') out += `<line class="fl-guide" x1="${f2(m.x)}" y1="0" x2="${f2(m.x)}" y2="${f2(-g.D)}"/>`; });
  if (st.centerLine) out += `<line class="fl-center" x1="0" y1="0" x2="0" y2="${f2(-g.D)}"/>`;
  // The number line along the downstage edge (and the upstage edge when chosen)
  const edge = (y0, dir) => g.marks.map(m => `<line class="fl-tick${m.side === 'C' ? ' c' : ''}" x1="${f2(m.x)}" y1="${f2(y0)}" x2="${f2(m.x)}" y2="${f2(y0 + dir * (m.side === 'C' ? 0.7 : 0.5))}"/>` +
    (m.label ? `<text class="fl-mark${m.side === 'C' ? ' c' : ''}" transform="translate(${f2(m.x)} ${f2(y0 + dir * 1.2)})${up()}">${esc(m.label)}</text>` : '')).join('');
  out += edge(0, 1);
  if (nl.upstage) out += edge(-g.D, -1);
  return out;
}

// Names under a circle (the Names box): first name, then last name, inside the circle's group so
// they move with it (drags, transitions). Turned with the view, always under it on screen.
function flNameSvg(g, m, flip) {
  if (!g.st.names) return '';
  const r = ageOf(m).inches / 24, dy = flip ? -1 : 1, rot = flip ? ' rotate(180)' : '';
  const line = (t, y) => t ? `<text class="pc-name full fl-nm-u" transform="translate(0 ${f2(dy * y)})${rot}">${esc(t)}</text>` : '';
  return line(m.first || '', r + 0.3) + line(m.last || '', r + 0.7);
}

// The members list beside the drawing: who is where, on stage first
function flRenderList(s) {
  const tray = document.getElementById('cvTray');
  if (!tray) return;
  tray.classList.add('fl-list');
  const g = flGeom();
  const by = id => s.placements.find(p => p.memberId === id);
  const act = ens.members.filter(m => m.active && by(m.id)).sort(byPartThenName);
  const onStage = act.filter(m => !by(m.id).wing).length;
  document.getElementById('cvTrayHead').textContent = `On stage · ${onStage} of ${act.length}`;
  const selId = cvSel && cvSel.kind === 'member' ? cvSel.id : '';
  // One list in part order; once someone is on stage their row dims, so who is still off stage stands out
  // (Mike, 2026-10-25: replaces the On stage / wing groups)
  tray.innerHTML = act.map(m => {
    const pl = by(m.id), at = pl.wing === 'L' ? 'SL wing' : pl.wing ? '' : flWhere(g.st, pl).split(',')[0];
    return `<div class="fl-row${pl.wing ? '' : ' on'}${typeof attTrayCls === 'function' ? attTrayCls(s, m) : ''}${m.id === selId || (typeof arIsSel === 'function' && arIsSel(m.id)) ? ' sel' : ''}" data-tm="${esc(m.id)}" title="${esc(hoverName(m))} · ${esc(flWhere(g.st, pl))}">
      ${circleHtml(m, 22, s.partOverrides[m.id])}<span class="fl-nm">${esc(fullName(m) || '(no name)')}</span><span class="fl-at">${esc(at)}</span></div>`;
  }).join('') || '<div class="f-hint">No active members yet. Add them in Members.</div>';
}

// ── The beat's card (the drawing) ─────────────────────────────────────
function flRenderBeat(a, sc, b) {
  flEnsure(b);
  const st = flStage();
  let from = null;                                       // where everyone was, for the transition
  const mv = typeof pbTakeMove === 'function' ? pbTakeMove() : null;   // play.js: a Play / step move
  const tr = mv != null ? mv : st.transition;
  // Director View / Performers' View stays as last chosen when stepping between positions or beats
  // (Mike, 2026-10-25). Not a change to the file, so it doesn't mark it unsaved.
  if (cvView && cvView.floor && cvView.setupId !== b.id && (cvView.view === 'singers' || cvView.view === 'director')) b.view = cvView.view;
  if (!cvView || cvView.setupId !== b.id) {
    const px = cvView && cvView.floor && tr > 0 ? beatById(cvView.setupId) : null;
    if (px) { const g0 = flGeom(); from = new Map(px.beat.placements.filter(flValid).map(p => [p.memberId, flPoint(g0, p)])); }
    // Stepping from beat to beat keeps the zoom when the view is the same, so moves are easy to compare
    const keep = cvView && cvView.floor && cvView.view === b.view ? cvView.vb : null;
    cvView = { setupId: b.id, vb: keep, floor: true, view: b.view };
    cvSel = null;
  }
  setupCardEl.classList.add('riser-mode');
  const body = document.getElementById('setupsBody');
  body.classList.add('can-hide');
  body.classList.toggle('list-hidden', cvListHidden);
  const lt = document.getElementById('btnListToggle');
  if (lt) { lt.textContent = cvListHidden ? '▸' : '◂'; lt.title = cvListHidden ? `Show the ${lvLower(0)}s list` : 'Hide the list for more room'; }
  setupCardEl.dataset.kind = 'beat';
  setupCardEl.dataset.id = b.id;
  // Show Choir: the drawing is the measure's (Song › Measure); its name and notes are the measure's
  const two = twoLv(), o = two ? sc : b, list = two ? a.scenes : sc.beats, k = list.indexOf(o);
  const chk = (key, on, label, title) => `<label class="fl-chk" title="${esc(title)}"><input type="checkbox" data-fl="${key}"${on ? ' checked' : ''}>${esc(label)}</label>`;
  // One row of what this beat is, one row of tools (Mike, 2026-10-24: the header was too busy)
  setupCardEl.innerHTML = `
    <div class="rs-head fl-head">
      <div class="fl-title"><div class="cc-sub">${two ? `${esc(a.name)} · position ${k + 1} of ${list.length}` : `${esc(a.name)} › ${esc(sc.name)} · beat ${k + 1} of ${list.length}`}</div>
        <input class="mi-input fl-name-in" data-b="name" value="${esc(o.name)}" spellcheck="false" title="${two ? 'Position' : 'Beat'} name"></div>
      ${typeof attButtonHtml === 'function' ? attButtonHtml(b) : ''}
      ${two ? `<label class="fl-meas" title="The measure (or measures, 17–24) where this position is reached"><span class="mi-label">Measure #</span><input class="mi-input" data-b="measure" value="${esc(sc.measure || '')}" maxlength="12" placeholder="—" spellcheck="false"></label>` : ''}
      <input class="mi-input fl-notes-in" data-b="notes" value="${esc(o.notes)}" placeholder="${two ? 'Notes: counts, a lift, a formation change' : 'Notes: a lift, a cross, a line of dialogue'}" spellcheck="false" title="Notes for this ${two ? 'position' : 'beat'}">
      <button class="mi-btn mi-btn-go" data-act="${two ? 'blk-add1' : 'blk-add2'}" title="A new ${two ? 'position' : 'beat'} after this one: a copy of where everyone is (Ctrl+Shift+N)">+ ${two ? 'Position' : 'Beat'}</button>
      <button class="mi-btn" data-act="blk-dup" title="A copy of this ${two ? 'position' : 'beat'}, right after it (Ctrl+D)">Duplicate</button>
      <button class="mi-btn" data-act="blk-copy" title="Copy this ${two ? 'position into another song' : 'beat into another ' + esc(lvLower(1))}">Copy To…</button>
    </div>
    <div class="rs-tools fl-tools">
      <button class="mi-btn" data-fl="stage" title="Stage width and depth, and the wings, for the whole ${esc(fileNoun().toLowerCase())}">Stage: ${f2(st.width)}′ × ${f2(st.depth)}′</button>
      ${ens.kind === 'showchoir' ? `<button class="mi-btn" data-fl="platforms" title="The platform set for the whole ${esc(fileNoun().toLowerCase())}: rows, heights, add-ons and stairs">${esc(plSummary(plSet()))}</button>` : ''}
      <button class="mi-btn" data-fl="numberline" title="How the marks along the downstage edge are numbered">Number Line…</button>
      <select class="mi-select" data-fl="add" title="Add a set piece to this ${esc(lvLower(1))}">${flAddOptions()}</select>
      <button class="mi-btn" data-act="blk-set" title="Put this ${esc(lvLower(1))}'s set pieces into other ${esc(lvLower(1))}s: all of them, this ${esc(lvLower(0))}'s, or the ones you pick">Use This Set In…</button>
      ${typeof arToolsBtnHtml === 'function' ? arToolsBtnHtml(b) : ''}
      <div class="fl-chks">
        ${chk('center', st.centerLine, 'Center line', 'A dashed line from 0 up the middle of the stage')}
        ${chk('guides', st.numberLine.guides, 'Guides', 'Faint lines up the stage from every mark')}
        ${chk('snapmarks', st.numberLine.snap, 'Snap to numbers', 'Dragged circles go to the nearest number across the stage')}
        ${chk('snapgrid', st.snapGrid, 'Snap to grid', 'Dragged circles go to the grid (otherwise 3″ steps)')}
        ${chk('names', st.names, 'Names', 'Each performer’s first and last name under their circle')}
      </div>
    </div>
    <div class="rs-body">
      <div class="cv-wrap">
        <svg id="cv" class="cv" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet"></svg>
        <div class="cv-float cv-tl">
          <div class="seg" role="group"><button class="mi-btn seg-btn${b.view !== 'singers' ? ' on' : ''}" data-cv="view" data-v="director" title="As the director and the audience see it">Director View</button><button class="mi-btn seg-btn${b.view === 'singers' ? ' on' : ''}" data-cv="view" data-v="singers" title="As the performers see it, looking out (turned around)">Performers' View</button></div>
        </div>
        <div class="cv-float cv-tr">
          <button class="mi-btn" data-cv="undo" title="Undo (Ctrl+Z)">↶</button><button class="mi-btn" data-cv="redo" title="Redo (Ctrl+Y)">↷</button>
          <select class="mi-select" data-cv="grid" title="Grid size">${Object.keys(GRID_SIZES).map(k => `<option value="${k}"${cvGrid === k ? ' selected' : ''}>Grid ${k.replace('in', '″').replace('ft', '′')}</option>`).join('')}</select>
          <button class="mi-btn" data-cv="zout" title="Zoom out">−</button><button class="mi-btn" data-cv="fit" title="Fit everything (double-click empty space)">Fit</button><button class="mi-btn" data-cv="zin" title="Zoom in (or the mouse wheel)">+</button>
        </div>
        <div class="cv-float cv-bl fl-sel" id="flSel"></div>
        <div class="cv-float att-box att-top" id="attBox" hidden></div>
        ${typeof pbBarHtml === 'function' ? pbBarHtml(beatById(b.id)) : ''}
      </div>
      <div class="cv-tray-box">
        <div class="mi-label" id="cvTrayHead"></div>
        <div class="cv-tray mi-scroll" id="cvTray"></div>
      </div>
    </div>`;
  if (typeof attRenderFloat === 'function') attRenderFloat(b);            // attend.js: the call and counts while Attendance is on
  cvRender(b);
  if (from) flAnimate(from, b, tr);
}

// ── Transition between positions (Mike, 2026-10-25) ───────────────────
// Clicking from one position (or beat) to another moves every circle in a straight line from where
// it was to where it is now, over the Transition time in the list's footer. 0 = no movement.
let flAnimRaf = 0;
function flAnimate(from, s, secs) {
  cancelAnimationFrame(flAnimRaf);
  flAnimRaf = 0;
  const g = flGeom();
  const moves = [...document.querySelectorAll('#cv .cv-circles .pc[data-m]')].map(el => {
    const pl = s.placements.find(p => p.memberId === el.dataset.m), a = from.get(el.dataset.m);
    if (!pl || !a) return null;
    const b = flPoint(g, pl);
    return a.x === b.x && a.y === b.y ? null : { el, a, b };
  }).filter(Boolean);
  if (!moves.length) return;
  const at = (o, e) => o.el.setAttribute('transform', `translate(${f2(o.a.x + (o.b.x - o.a.x) * e)} ${f2(o.a.y + (o.b.y - o.a.y) * e)})`);
  moves.forEach(o => at(o, 0));
  const t0 = performance.now(), dur = secs * 1000;
  const step = now => {
    const t = Math.min(1, (now - t0) / dur), e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;   // ease in and out
    let live = 0;
    moves.forEach(o => { if (o.el.isConnected) { at(o, e); live++; } });
    flAnimRaf = t < 1 && live ? requestAnimationFrame(step) : 0;           // a redraw (a drag, a click) ends it
  };
  flAnimRaf = requestAnimationFrame(step);
}

// The Transition chooser under the songs and positions (Show Choir and Dramatic; setups.js renderTree)
function flRenderTreeFoot() {
  const foot = document.getElementById('treeFoot');
  if (!foot) return;
  const blk = isBlocking();
  foot.hidden = !blk;
  if (!blk) { foot.innerHTML = ''; return; }
  const t = flStage().transition;
  const sec = v => v === 0 ? 'None' : `${v} s`;
  foot.innerHTML = `<label class="tf-row" title="When you click from one ${twoLv() ? 'position' : 'beat'} to another, everyone moves to their new place over this time"><span class="mi-label">Transition</span>
    <select class="mi-select" id="flTransition">${FL_TRANSITIONS.map(v => `<option value="${v}"${v === t ? ' selected' : ''}>${sec(v)}</option>`).join('')}</select></label>`;
}
document.getElementById('treeFoot').addEventListener('change', e => {
  if (e.target.id !== 'flTransition' || !isBlocking()) return;
  const v = +e.target.value;
  flStage().transition = FL_TRANSITIONS.includes(v) ? v : 0;
  markDirty();
  e.target.blur();
});

// The + Add… list for set pieces
function flAddOptions() {
  return `<option value="">+ Set Piece…</option>` + [...SP_TYPES, 'label'].map(k => `<option value="${k}">${esc(MARKER_TYPES[k].label)}</option>`).join('');
}

// The selected set piece: its name and size, beside the tools
function flRenderSel(s) {
  const box = document.getElementById('flSel');
  if (!box) return;
  const mk = cvSel && cvSel.kind === 'marker' ? s.layout.markers.find(x => x.id === cvSel.id) : null;
  // While a set piece's name and size show (bottom left), the play bar (bottom right) is hidden,
  // so the two don't overlap (Mike, 2026-11-02). It comes back when the piece is deselected.
  const wrap = box.closest('.cv-wrap');
  if (wrap) wrap.classList.toggle('sp-on', !!(mk && SP_TYPES.includes(mk.type)));
  if (!mk || !SP_TYPES.includes(mk.type)) { box.innerHTML = ''; return; }
  const T = MARKER_TYPES[mk.type];
  const [wl, ll] = mk.type === 'sp-round' ? ['Across', null] : mk.type === 'sp-wall' ? ['Length', 'Thick'] : ['Width', 'Depth'];
  const lk = !!mk.locked;
  const n = (lab, key, v) => `<label class="fl-dim"><span class="mi-label">${lab}</span><input class="mi-input" type="number" data-sp="${key}" value="${f2(v)}" min="0.25" max="100" step="0.25"${lk ? ' disabled title="Locked in place: right-click the piece ▸ Unlock"' : ''}><span class="fl-u">ft</span></label>`;
  box.innerHTML = `<span class="mi-label fl-grp-lbl">${lk ? '🔒 ' : ''}${esc(T.label)}</span>
    <label class="fl-dim fl-name"><span class="mi-label">Name</span><input class="mi-input" data-sp="text" value="${esc(mk.text)}" placeholder="${esc(T.label)}" maxlength="40" spellcheck="false"></label>
    ${n(wl, 'w', mk.w)}${ll ? n(ll, 'l', mk.l) : ''}`;
}

// A new set piece: upstage of centre, beside any already there
function flAddSetPiece(s, type) {
  const g = flGeom(), T = MARKER_TYPES[type];
  let x = 0, y = type === 'label' ? -g.D + 1 : -g.D / 2;
  while (s.layout.markers.some(m => Math.abs(m.x - x) < 0.5 && Math.abs(m.y - y) < 0.5)) x += (T.w || 3) + 1;
  const mk = { id: uid(), type, x, y, rot: 0, text: type === 'label' ? 'Label' : '' };
  if (type !== 'label') { mk.w = T.w; mk.l = T.l; }
  cvSel = { kind: 'marker', id: mk.id };
  cvChange(s, () => s.layout.markers.push(mk));
  if (type === 'label') cvEditLabel(s, mk);
}

// Copy / Paste a set piece (Mike, 2026-10-25): right-click a piece, or empty floor, or Ctrl+C / Ctrl+V.
// The copy lasts for the session and pastes into any beat, scene, position or song.
let flClip = null;
function flPieceName(mk) { return mk.text || MARKER_TYPES[mk.type].label; }
function flPasteLabel() { return flClip ? `Paste ${flPieceName(flClip)}` : 'Paste'; }
function flCopy(mk) {
  if (!mk) return;
  flClip = JSON.parse(JSON.stringify(mk));
  toast(`Copied ${flPieceName(mk)}`);
}
// at: where to put its centre (a right-click on the floor); otherwise where it was copied from,
// moved 1′ right and 1′ down the screen while something is already there
function flPaste(s, at) {
  if (!flClip) return;
  const mk = Object.assign(JSON.parse(JSON.stringify(flClip)), { id: uid() });
  delete mk.locked;                                                      // a pasted copy starts unlocked, so it can be placed
  const q = v => Math.round(v * 4) / 4;
  if (at) { mk.x = q(at.x); mk.y = q(at.y); }
  else {
    const f = s.view === 'singers' ? -1 : 1;
    for (let n = 0; n < 40 && s.layout.markers.some(m => Math.abs(m.x - mk.x) < 0.25 && Math.abs(m.y - mk.y) < 0.25); n++) { mk.x += f; mk.y += f; }
  }
  cvSel = { kind: 'marker', id: mk.id };
  cvChange(s, () => s.layout.markers.push(mk));
}

// ── Toolbar ───────────────────────────────────────────────────────────
function flCur() { const s = curCanvasSetup(); return s && s.layoutType === 'floor' ? s : null; }

setupCardEl.addEventListener('click', e => {
  const s = flCur();
  const b = e.target.closest('[data-fl]');
  if (!s || !b || b.tagName !== 'BUTTON') return;
  if (b.dataset.fl === 'numberline') nlOpen();
  else if (b.dataset.fl === 'stage') stgOpen();
  else if (b.dataset.fl === 'platforms') platOpen();                 // platforms.js
});
setupCardEl.addEventListener('change', e => {
  const s = flCur();
  if (!s) return;
  const el = e.target;
  if (el.dataset.fl === 'add') { const t = el.value; el.value = ''; if (MARKER_TYPES[t]) flAddSetPiece(s, t); return; }
  const st = flStage();
  const flip = { center: () => { st.centerLine = el.checked; }, guides: () => { st.numberLine.guides = el.checked; },
    snapmarks: () => { st.numberLine.snap = el.checked; }, snapgrid: () => { st.snapGrid = el.checked; },
    names: () => { st.names = el.checked; } }[el.dataset.fl];
  if (flip) { cvChange(s, flip); return; }
  const sp = el.dataset.sp;
  if (sp) {
    const mk = cvSel && cvSel.kind === 'marker' ? s.layout.markers.find(x => x.id === cvSel.id) : null;
    if (!mk) return;
    if (sp === 'text') { const t = el.value.trim().slice(0, 40); if (t !== mk.text) cvChange(s, () => { mk.text = t; }); return; }
    let v = parseFloat(el.value);
    if (!isFinite(v) || v <= 0) { el.value = f2(mk[sp]); return; }
    v = Math.min(100, Math.max(0.25, Math.round(v * 4) / 4));
    el.value = f2(v);
    if (v === mk[sp]) return;
    cvChange(s, () => { mk[sp] = v; if (mk.type === 'sp-round') mk.l = v; });
  }
});
// Name typed in the set piece box: Enter keeps it
setupCardEl.addEventListener('keydown', e => {
  if (e.target.dataset && e.target.dataset.sp && e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
});

// ── Stage window: width, depth and wings (for the whole file) ─────────
// It shares the Number Line window's overlay; nlMode says which is showing.
let nlMode = 'nl';
function stgOpen() {
  const st = flStage(), mins = stageMins(ens.kind, plSet());
  const B = ens.kind === 'showchoir' ? plBase(plSet()) : null;
  nlMode = 'stage';
  nlDraft = { width: st.width, depth: st.depth, wingWidth: st.wingWidth };
  const row = (key, label, v, min, hint) => `<div class="pr-row"><span class="mi-label">${label}</span>
      <div class="stg-in"><input class="mi-input" type="number" data-stg="${key}" value="${f2(v)}" min="${min}" max="${STAGE_MAX}" step="0.5"><span class="fl-u">feet</span><span class="f-hint inline">${esc(hint)}</span></div></div>`;
  nlBody.innerHTML = `
    <div class="modal-title">Stage</div>
    <div class="modal-sub">For every ${twoLv() ? 'position' : 'beat'} of this ${esc(fileNoun().toLowerCase())}. People in the wings stay in the wings when the stage changes size.</div>
    <div style="margin-top:12px">
      ${row('width', 'Width', st.width, mins.width, `at least ${f2(mins.width)}′${B ? ', the platform set' : ''}`)}
      ${row('depth', 'Depth', st.depth, mins.depth, `downstage edge to the back; at least ${f2(mins.depth)}′${B ? ` (the set starts ${f2(B.F)}′ upstage, ${f2(B.Dp)}′ deep)` : ''}`)}
      ${row('wingWidth', 'Each wing', st.wingWidth, 3, 'at least 3′')}
    </div>
    <div class="modal-btns"><button class="mi-btn" id="nlCancel">Cancel</button><button class="mi-btn mi-btn-go" id="nlOk" style="padding:9px 18px">OK</button></div>`;
  nlOverlay.classList.add('open');
  setTimeout(() => { const f = nlBody.querySelector('[data-stg="width"]'); if (f) { f.focus(); f.select(); } }, 0);
}
function stgApply() {
  const s = flCur(), st = flStage(), mins = stageMins(ens.kind, plSet());
  const lo = { width: mins.width, depth: mins.depth, wingWidth: 3 };
  const next = {}, notes = [];
  Object.keys(lo).forEach(k => {
    const inp = nlBody.querySelector(`[data-stg="${k}"]`);
    let v = parseFloat(inp && inp.value);
    if (!isFinite(v)) v = st[k];
    if (v < lo[k]) { notes.push(`${k === 'wingWidth' ? 'Wings' : k === 'width' ? 'Width' : 'Depth'} is at least ${lo[k]}′`); v = lo[k]; }
    next[k] = Math.min(STAGE_MAX, Math.round(v * 4) / 4);
  });
  nlClose();
  if (notes.length) toast(notes.join('. ') + (ens.kind === 'showchoir' ? ' (the platform set).' : '.'), 'err');
  if (Object.keys(next).every(k => next[k] === st[k])) return;
  if (s) { cvChange(s, () => Object.assign(st, next)); cvView.vb = null; renderSetupCard(); }
  else { Object.assign(st, next); markDirty(); }
}

// ── Number Line window ────────────────────────────────────────────────
const nlOverlay = document.getElementById('nlOverlay');
const nlBody = document.getElementById('nlBody');
let nlDraft = null;
function nlIsOpen() { return nlOverlay.classList.contains('open'); }
function nlOpen() {
  nlMode = 'nl';
  nlDraft = JSON.parse(JSON.stringify(flStage().numberLine));
  nlRender();
  nlOverlay.classList.add('open');
}
function nlClose() { nlOverlay.classList.remove('open'); nlDraft = null; }
function nlSideHtml(side, title) {
  const sd = side === 'L' ? nlDraft.left : nlDraft.right;
  const startOk = ['num', 'even', 'odd', 'alpha'].includes(sd.style);
  return `<div class="nl-side"><div class="nl-side-t">${esc(title)}</div>
    <select class="mi-select" data-nl="style" data-side="${side}">${NL_STYLES.map(x => `<option value="${x.id}"${sd.style === x.id ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select>
    <div class="f-hint">${esc(NL_STYLES.find(x => x.id === sd.style).hint)}</div>
    ${startOk ? `<label class="nl-start"><span class="mi-label">Start at</span><input class="mi-input" data-nl="start" data-side="${side}" value="${esc(sd.start || '')}" placeholder="${sd.style === 'alpha' ? 'A' : sd.style === 'even' ? '2' : '1'}" maxlength="4" spellcheck="false"></label>` : ''}
    ${sd.style === 'custom' ? `<label class="nl-start"><span class="mi-label">Labels</span><input class="mi-input nl-custom" data-nl="custom" data-side="${side}" value="${esc(sd.custom.join(', '))}" placeholder="1, 2, 3, 3½, 4" spellcheck="false"></label>` : ''}
  </div>`;
}
function nlPreview() {
  // The marks as the director sees them: stage right on the left
  const st = Object.assign({}, flStage(), { numberLine: nlDraft });
  const marks = nlMarks(st).sort((p, q) => p.x - q.x);
  const sp = nlSpans(st), span = Math.max(4, sp.L, sp.R);
  const sx = x => 20 + (x + span) / (2 * span) * 640;
  return `<svg class="nl-prev" viewBox="0 0 680 64" preserveAspectRatio="xMidYMid meet">
    <line x1="10" y1="16" x2="670" y2="16" class="nl-edge"/>
    ${marks.map(m => `<line x1="${f2(sx(m.x))}" y1="16" x2="${f2(sx(m.x))}" y2="${m.side === 'C' ? 30 : 26}" class="nl-t"/><text x="${f2(sx(m.x))}" y="46" class="nl-l${m.side === 'C' ? ' c' : ''}">${esc(m.label)}</text>`).join('')}
    <text x="12" y="10" class="nl-s">STAGE RIGHT</text><text x="668" y="10" class="nl-s" text-anchor="end">STAGE LEFT</text>
    <text x="340" y="62" class="nl-s" text-anchor="middle">AUDIENCE · Director View</text></svg>`;
}
// Show Choir: how far the marks run, in words
function nlSpanWords(st) {
  const sp = nlSpans(st), half = plBase(plSet()).H;
  if (sp.L === half && sp.R === half) return `they run across the platform set (${f2(2 * half)}′)`;
  return `they run across the platform set and the add-ons beside it (${f2(sp.R)}′ stage right, ${f2(sp.L)}′ stage left)`;
}
function nlRender() {
  const st = flStage();
  nlBody.innerHTML = `
    <div class="modal-title">Number Line</div>
    <div class="modal-sub">The marks along the downstage edge, for every ${twoLv() ? 'position' : 'beat'} of this ${esc(fileNoun().toLowerCase())}. 0 is center stage; ${ens.kind === 'showchoir' ? `${nlSpanWords(st)}` : `they run to the edges of the stage (${f2(st.width)}′)`}. Stage left is the performers' left.</div>
    <div class="nl-grid">
      <div class="nl-row"><span class="mi-label">Marks every</span>
        <div class="seg" role="group">${[2, 4].map(n => `<button class="mi-btn seg-btn${nlDraft.interval === n ? ' on' : ''}" data-nl="interval" data-v="${n}">${n}′</button>`).join('')}</div>
        <span class="mi-label" style="margin-left:18px">Center</span><input class="mi-input nl-center" data-nl="center" value="${esc(nlDraft.center)}" maxlength="4" spellcheck="false" title="The label at center stage: 0, C, CS…"></div>
      <div class="nl-sides">${nlSideHtml('R', 'Stage right')}${nlSideHtml('L', 'Stage left')}</div>
      <div class="nl-row">
        <label class="f-check"><input type="checkbox" data-nl="upstage"${nlDraft.upstage ? ' checked' : ''}> Also along the upstage edge</label>
        <label class="f-check"><input type="checkbox" data-nl="guides"${nlDraft.guides ? ' checked' : ''}> Guides up the stage</label>
        <label class="f-check"><input type="checkbox" data-nl="snap"${nlDraft.snap ? ' checked' : ''}> Snap to numbers</label></div>
    </div>
    <div class="nl-prev-wrap" id="nlPrev">${nlPreview()}</div>
    <div class="modal-btns"><button class="mi-btn" id="nlCancel">Cancel</button><button class="mi-btn mi-btn-go" id="nlOk" style="padding:9px 18px">OK</button></div>`;
}
nlBody.addEventListener('input', e => {
  const d = e.target.dataset || {};
  if (!nlDraft || !d.nl || nlMode !== 'nl') return;
  const sd = d.side === 'L' ? nlDraft.left : nlDraft.right;
  if (d.nl === 'center') nlDraft.center = e.target.value.trim().slice(0, 4);
  else if (d.nl === 'start') sd.start = e.target.value.trim().slice(0, 4) || null;
  else if (d.nl === 'custom') sd.custom = e.target.value.split(',').map(x => x.trim().slice(0, 6));
  else return;
  document.getElementById('nlPrev').innerHTML = nlPreview();
});
nlBody.addEventListener('change', e => {
  const d = e.target.dataset || {};
  if (!nlDraft || !d.nl || nlMode !== 'nl') return;
  if (d.nl === 'style') { const sd = d.side === 'L' ? nlDraft.left : nlDraft.right; sd.style = e.target.value; sd.start = null; nlRender(); return; }
  if (['upstage', 'guides', 'snap'].includes(d.nl)) { nlDraft[d.nl] = e.target.checked; }
});
nlBody.addEventListener('click', e => {
  if (!nlDraft) return;
  const b = e.target.closest('[data-nl="interval"]');
  if (b) { nlDraft.interval = +b.dataset.v === 4 ? 4 : 2; nlRender(); return; }
  if (e.target.id === 'nlCancel') { nlClose(); return; }
  if (e.target.id === 'nlOk') { if (nlMode === 'stage') stgApply(); else nlApply(); }
});
function nlApply() {
  const s = flCur();
  const nl = normalizeStage({ numberLine: nlDraft }, ens.kind).numberLine;
  nlClose();
  if (!s) { flStage().numberLine = nl; markDirty(); return; }
  cvChange(s, () => { flStage().numberLine = nl; });
  renderSetupCard();                                    // the toggles beside the drawing
}
function nlKeydown(e) {
  if (!nlIsOpen()) return false;
  if (e.key === 'Escape') { e.preventDefault(); nlClose(); }
  else if (e.key === 'Enter' && e.target.tagName !== 'SELECT' && e.target.tagName !== 'BUTTON') { e.preventDefault(); if (nlMode === 'stage') stgApply(); else nlApply(); }
  return true;
}

// ── Keys for a selected circle on the floor (from canvasKeydown) ──────
function flKeydown(e, s, pl) {
  const f = s.view === 'singers' ? -1 : 1;
  const d = e.shiftKey ? 1 : 0.25;
  const mv = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return true; }   // everyone stays on stage or in a wing
  if (!mv) return false;
  e.preventDefault();
  const g = flGeom();
  const p0 = flPoint(g, pl);
  const place = flSnap(Object.assign({}, g, { st: Object.assign({}, g.st, { snapGrid: false, numberLine: Object.assign({}, g.st.numberLine, { snap: false }) }) }),
    { x: p0.x + mv[0] * f, y: p0.y + mv[1] * f });
  if (place) cvChange(s, () => { pl.x = place.x; pl.y = place.y; pl.wing = place.wing; });
  return true;
}
// Role in this scene (Dramatic, Phase 10 step 5; Blocking Scope answer 21): the scene's overrides
function flSceneRoles(s) { const x = beatById(s.id); return x && x.scene.roleOverrides ? x.scene.roleOverrides : {}; }
function flEditSceneRole(s, m) {
  const x = beatById(s.id);
  if (!x) return;
  const ov = x.scene.roleOverrides || (x.scene.roleOverrides = {});
  const ovl = document.getElementById('cvPromptOverlay'), body = document.getElementById('cvPromptBody');
  body.innerHTML = `<div class="modal-title">Role in ${esc(x.scene.name)}</div>
    <div class="modal-sub">${esc(fullName(m) || '(no name)')} plays this in every beat of ${esc(x.act.name)} › ${esc(x.scene.name)}. Leave it empty for their usual role${roleText(m) ? ` (${esc(roleText(m))})` : ''}.</div>
    <input class="mi-input cv-prompt-in" id="cvPromptIn" value="${esc(ov[m.id] || '')}" placeholder="${esc(roleText(m) || 'e.g. Policeman')}" maxlength="60" spellcheck="false">
    <div class="modal-btns"><button class="mi-btn" id="cvPromptCancel">Cancel</button><button class="mi-btn mi-btn-go" id="cvPromptOk" style="padding:9px 18px">OK</button></div>`;
  ovl.classList.add('open');
  const inp = document.getElementById('cvPromptIn');
  setTimeout(() => { inp.focus(); inp.select(); }, 0);
  const done = ok => {
    ovl.classList.remove('open');
    if (!ok) return;
    const t = inp.value.trim().replace(/\s+/g, ' ');
    const v = t && t !== roleText(m) ? t : '';
    if (v === (ov[m.id] || '')) return;
    cvChange(s, () => { if (v) ov[m.id] = v; else delete ov[m.id]; });
  };
  document.getElementById('cvPromptOk').onclick = () => done(true);
  document.getElementById('cvPromptCancel').onclick = () => done(false);
  inp.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); done(true); } else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); done(false); } };
}

// Right-click a circle: into a wing; in Dramatic files, Role in this scene
function flMemberItems(s, m) {
  const g = flGeom();
  const pl = s.placements.find(p => p.memberId === m.id);
  const to = side => () => cvChange(s, () => { const p = flWingSpot(s, g, side, s.placements.filter(q => q.memberId !== m.id)); flPlace(s, m.id, p); });
  const x = beatById(s.id), ov = x && x.scene.roleOverrides && x.scene.roleOverrides[m.id];
  return [...(ens.kind === 'dramatic' && x ? [{ label: `Role in this ${lvLower(1)}…`, hint: ov ? ov : roleText(m) || 'none', run: () => flEditSceneRole(s, m) },
      ...(ov ? [{ label: `Back to ${roleText(m) ? `“${roleText(m)}”` : 'no role'}`, run: () => cvChange(s, () => { delete x.scene.roleOverrides[m.id]; }) }] : []), '-'] : []),
    { label: 'To the Stage Left wing', disabled: pl && pl.wing === 'L', run: to('L') },
    { label: 'To the Stage Right wing', disabled: pl && pl.wing === 'R', run: to('R') }];
}
