'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: formation tools (Phase 14, MiStage_Formation_Tools_Plan.md)
   - Selecting several members: Ctrl-click (or Shift-click) a circle to add
     or take it out; drag a box over empty floor (risers and seating charts:
     Shift + drag, since a plain drag moves the drawing); Ctrl+A for everyone
     placed (on the floor: everyone on stage). Esc or a click on empty space
     clears it. The selection belongs to the drawing it was made on.
   - The Arrange ▾ button on every drawing's toolbar, and the right-click
     menu on a circle:
       Stagger…              singers "in windows" (risers, floors)
       Space Along the Step… / Align & Space…   (risers / floors)
       Flip Across Center, Mirror Partner       (everywhere)
       Swap Members…         places swapped in this plot, the rest, or all
       Height Order          shortest to the front, within each part
       Auto-Arrange by Part… SATB, STBA, SBTA, S & A front / T & B back,
                             Mixed quartets; Reverse (risers, seating
                             charts, Show Choir floors)
     Dramatic files get Stagger, Align & Space, Flip, Mirror and Swap.
   - Every tool is one undo step on the drawing (Swap across several plots:
     one in each). Inactive members are never moved. The words never say
     "men" or "women": parts are named by their letters (Mike, 2026-10-29).
   - Height: typed on the member card, or MiKast's Height (mikast.js), or
     else the Icon size. Shown on hover only; never printed or shared.
   Loaded after canvas.js, seating.js, floor.js and platforms.js.
   ════════════════════════════════════════════════════════════════════ */

const AR_GAP = 2 / 12;                                       // 2″ between shoulders
const AR_HEIGHT_PROXY = { child: 48, teen: 63, adult: 69 };  // inches, for Icon size when no height is known
const AR_LAYOUTS = [
  { id: 'satb',     label: 'SATB',                    hint: 'S, A, T, B left to right' },
  { id: 'stba',     label: 'STBA',                    hint: 'S, T, B, A left to right' },
  { id: 'sbta',     label: 'SBTA',                    hint: 'S, B, T, A left to right' },
  { id: 'safront',  label: 'S & A front, T & B back', hint: 'S and A on the front rows (S on the left), T and B behind (T on the left)' },
  { id: 'quartets', label: 'Mixed quartets',          hint: 'One S, A, T and B side by side, repeated; each row starts two parts on, so no part stands behind itself' }
];

// ── Height ────────────────────────────────────────────────────────────
function arHeight(m) {
  if (isFinite(m.height) && m.height > 0) return m.height;
  if (isFinite(m.mikastHeight) && m.mikastHeight > 0) return m.mikastHeight;
  return null;
}
function arHeightKey(m) { const h = arHeight(m); return h != null ? h : (AR_HEIGHT_PROXY[m.age] || 63); }
function arHeightTip(m) { const h = arHeight(m); return h ? fmtHeight(h) : ''; }

// The member card's Height row (not in Dramatic files: no Height Order there)
function arHeightRowHtml(m) {
  if (ens.kind === 'dramatic') return '';
  const mk = isFinite(m.mikastHeight) && m.mikastHeight > 0 ? m.mikastHeight : null;
  return `<div class="f-row top"><span class="mi-label" style="padding-top:6px">Height</span>
      <div><input class="mi-input ht-in" data-ht="1" value="${esc(isFinite(m.height) && m.height > 0 ? fmtHeight(m.height) : '')}" placeholder="${esc(mk ? fmtHeight(mk) : '5′ 6″')}" maxlength="16" spellcheck="false" title="For Height Order: 5′ 6″, 5'6, 66 or 167 cm">
      <div id="htNote">${arHeightNote(m)}</div></div></div>`;
}
function arHeightNote(m) {
  const mk = isFinite(m.mikastHeight) && m.mikastHeight > 0 ? fmtHeight(m.mikastHeight) : '';
  const typed = isFinite(m.height) && m.height > 0;
  if (m.source === 'mikast' && m.mikastHeightRaw && !mk) return `<div class="f-hint">MiKast's height “${esc(m.mikastHeightRaw)}” can't be read. ${typed ? 'Using the one typed here.' : `Type it here, or Height Order uses the Icon size.`}</div>`;
  if (mk && typed) return `<div class="f-hint">Typed here (MiKast says ${esc(mk)}). Clear the box to use MiKast's.</div>`;
  if (mk) return `<div class="f-hint">From MiKast: ${esc(mk)}. Type a height to use another.</div>`;
  return `<div class="f-hint">Optional, for Height Order. Without it the Icon size is used. Only shown when you point at a circle.</div>`;
}
cardEl.addEventListener('change', e => {
  const el = e.target;
  if (!el.dataset || !el.dataset.ht) return;
  const m = memberById(cardEl.dataset.id);
  if (!m) return;
  const t = el.value.trim();
  const v = t ? parseHeight(t, 'in') : null;
  if (t && v == null) {
    toast(`Can't read “${t}” as a height. Try 5′ 6″, 5'6, 66 or 167 cm.`, 'err');
    el.value = isFinite(m.height) && m.height > 0 ? fmtHeight(m.height) : '';
    return;
  }
  el.value = v ? fmtHeight(v) : '';
  if ((m.height || null) === (v || null)) return;
  m.height = v || null;
  markDirty();
  const note = document.getElementById('htNote');
  if (note) note.innerHTML = arHeightNote(m);
});
cardEl.addEventListener('keydown', e => { if (e.target.dataset && e.target.dataset.ht && e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });

// ── Selecting several ─────────────────────────────────────────────────
// arSel holds member ids in the order picked; it counts only while cvSel is one of them on the
// drawing it was made on (so a print, a click on a marker or another drawing clears it).
let arSel = new Set(), arFor = null;
let arPick = null;                                           // Swap with…: { id, setupId }
function arCurId() { return setupCardEl.dataset.id || null; }
function arValid() { return !!(cvSel && cvSel.kind === 'member' && arFor && arFor === arCurId() && arSel.has(cvSel.id)); }
function arIsSel(id) { return arValid() && arSel.has(id); }
function arClear() { arSel = new Set(); arFor = null; }
function arSetSel(s, ids) {
  if (!ids.length) { arClear(); cvSel = null; return; }
  arSel = new Set(ids); arFor = s.id; cvSel = { kind: 'member', id: ids[ids.length - 1] };
}
function arPlacedSet(s) { return new Set(s.placements.map(p => p.memberId)); }
// The selected members who are placed and active, in the order picked
function arSelected(s) {
  const ids = arValid() ? [...arSel] : cvSel && cvSel.kind === 'member' ? [cvSel.id] : [];
  const placed = arPlacedSet(s);
  return ids.filter(id => { const m = memberById(id); return m && m.active && placed.has(id); });
}
const arPl = (s, id) => s.placements.find(p => p.memberId === id);
const arName = m => fullName(m) || '(no name)';

// From canvas.js pointerdown on a circle: Swap with… picks, Ctrl / Shift add or take out.
// true = handled (no drag)
function arPointerMember(e, s, m) {
  if (arPick) { e.preventDefault(); arFinishPick(s, m); return true; }
  if (e.ctrlKey || e.metaKey || e.shiftKey) {
    e.preventDefault();
    const placed = arPlacedSet(s);
    const ids = arValid() ? [...arSel] : (cvSel && cvSel.kind === 'member' && placed.has(cvSel.id) ? [cvSel.id] : []);
    const i = ids.indexOf(m.id);
    if (i >= 0) ids.splice(i, 1); else ids.push(m.id);
    arSetSel(s, ids);
    cvRender(s);
    return true;
  }
  if (!arIsSel(m.id)) arClear();
  return false;
}
// ── Dragging several (Mike, 2026-11-14) ────────────────────────────────
// Grab any circle of a selection of several and they all move by the same
// amount, keeping their spacing. The circle under the pointer snaps as it
// does on its own. One undo step.
//   Floor:   the same distance; anyone pushed off the drawing stops at the edge
//            of the stage and wings.
//   Risers:  the same steps up or down and the same feet along the step; if
//            anyone would end off the risers, nothing moves.
//   Seating: the same rows and chairs; someone not selected on a chair the
//            selection needs takes a chair it left (as Flip does); a chair
//            that isn't there means nothing moves.
// Into the Not placed list (risers, seating): all of them go there.
function arGroupIds(s, m) {
  if (!arIsSel(m.id)) return null;
  const g = cvGeom(s);
  const ids = arSelected(s).filter(id => { const pl = arPl(s, id); return pl && cvValid(s, g, pl); });
  return ids.length > 1 && ids.includes(m.id) ? ids : null;
}
// Where everyone goes when the grabbed circle goes to `place`: { to: Map(id → place), bump: [[pl, place]] } or { why }
function arGroupPlan(s, g, d, place) {
  const ids = d.group, po = arPl(s, d.m.id);
  if (!place || !po) return null;
  const to = new Map(), bump = [];
  if (cvIsFloor(s)) {
    const a = flPoint(g, po), b = flPoint(g, place);
    const dx = b.x - a.x, dy = b.y - a.y, X = g.W / 2 + g.Ww;
    ids.forEach(id => {
      if (id === d.m.id) { to.set(id, { x: place.x, y: place.y, wing: place.wing || null }); return; }
      const p = flPoint(g, arPl(s, id));
      const x = Math.max(-X, Math.min(X, p.x + dx)), y = Math.max(-g.D, Math.min(0, p.y + dy));
      to.set(id, x > g.W / 2 ? { x: x - g.W / 2, y, wing: 'L' } : x < -g.W / 2 ? { x: -g.W / 2 - x, y, wing: 'R' } : { x, y, wing: null });
    });
    return { to, bump };
  }
  if (cvIsSeat(s)) {
    const dr = place.row - po.row, dc = place.seat - po.seat;
    for (const id of ids) {
      const p = arPl(s, id), q = { row: p.row + dr, seat: p.seat + dc };
      if (!stValid(g, q)) return { why: `${arName(memberById(id))} would be where there is no chair` };
      to.set(id, q);
    }
    const key = p => p.row + ':' + p.seat;
    const toKeys = new Set([...to.values()].map(key));
    const sel = new Set(ids);
    const bumped = s.placements.filter(p => !sel.has(p.memberId) && toKeys.has(key(p)));
    const freed = ids.map(id => arPl(s, id)).filter(p => !toKeys.has(key(p))).map(p => ({ row: p.row, seat: p.seat }));
    bumped.forEach((p, i) => { if (freed[i]) bump.push([p, freed[i]]); });
    return { to, bump };
  }
  // Risers: steps and feet along the whole row (rowPos), so a move can cross from one unit to the next
  const dStep = place.step - po.step, ds = rowPos(g, place) - rowPos(g, po);
  for (const id of ids) {
    if (id === d.m.id) { to.set(id, { unit: place.unit, step: place.step, u: place.u }); continue; }
    const p = arPl(s, id), k = p.step + dStep;
    if (!rowExists(g, k)) return { why: `${arName(memberById(id))} would be off the risers` };
    const len = rowLengths(g, k).reduce((x, y) => x + y, 0), at = rowPos(g, p) + ds;
    if (at < -0.05 || at > len + 0.05) return { why: `${arName(memberById(id))} would be off the end of the row` };
    to.set(id, fromRowPos(g, k, Math.max(0, Math.min(len, at))));
  }
  return { to, bump };
}
// While dragging: the selection's circles fade and their ghosts show where they'll go
function arGroupMove(s, d) {
  if (!d.faded) {
    d.faded = [...document.querySelectorAll('#cv [data-m]')].filter(el => d.group.includes(el.dataset.m) && !el.classList.contains('ghost'));
    d.faded.forEach(el => { el.style.opacity = '0.25'; });
  }
  const gh = document.getElementById('cvGhost');
  if (!gh) return;
  const g = cvGeom(s), plan = arGroupPlan(s, g, d, d.place);
  d.plan = plan;
  if (!plan || plan.why) { gh.innerHTML = ''; if (d.float) d.float.classList.remove('dim'); return; }
  const flip = s.view === 'singers';
  gh.innerHTML = [...plan.to].map(([id, q]) => { const m = memberById(id), pt = cvPoint(s, g, q); return m && pt ? cvCircleSvg(s, m, pt, flip, 'ghost') : ''; }).join('');
}
function arGroupDrop(s, d, toTray) {
  if (toTray && !cvIsFloor(s)) {                         // all of them back to Not placed
    const ids = new Set(d.group);
    cvSel = null; arClear();
    cvChange(s, () => { s.placements = s.placements.filter(p => !ids.has(p.memberId)); });
    return;
  }
  const plan = d.place ? arGroupPlan(s, cvGeom(s), d, d.place) : null;
  if (!plan) { cvRender(s); return; }                      // nowhere near a row or chair: they stay put
  if (plan.why) { toast(plan.why + ', so nobody moved.', 'err'); cvRender(s); return; }
  cvChange(s, () => {
    plan.to.forEach((q, id) => arSetPlace(s, arPl(s, id), q));
    plan.bump.forEach(([p, q]) => arSetPlace(s, p, q));
  });
}
// A circle clicked (not dragged) inside a bigger selection: just that one
function arCollapse(id) { if (arIsSel(id) && arSel.size > 1) arClear(); }
// From canvas.js: a press on the Not placed list or the floor's members list while picking
function arPickTray(s, m) { if (!arPick) return false; arFinishPick(s, m); return true; }

function arSelectAll(s) {
  const g = cvGeom(s);
  const ids = s.placements.filter(p => { const m = memberById(p.memberId); return m && m.active && cvValid(s, g, p) && !(cvIsFloor(s) && p.wing); })
    .map(p => p.memberId);
  arSetSel(s, ids);
  cvRender(s);
  if (!ids.length) toast(cvIsFloor(s) ? 'No one is on stage.' : 'No one is placed yet.');
}

// The box: drag over empty floor (risers and seating charts: Shift + drag). Ctrl keeps the selection and adds.
function arBandStart(e, s) {
  e.preventDefault();
  const w = cvWorldPt(e);
  cvDrag = { kind: 'band', pid: e.pointerId, moved: false, sx: e.clientX, sy: e.clientY, x0: w.x, y0: w.y, x1: w.x, y1: w.y, add: e.ctrlKey || e.metaKey };
  document.getElementById('cv').setPointerCapture(e.pointerId);
  return true;
}
function arBandMove(e) {
  const w = cvWorldPt(e);
  cvDrag.x1 = w.x; cvDrag.y1 = w.y;
  const gh = document.getElementById('cvGhost');
  if (!gh) return;
  const x = Math.min(cvDrag.x0, w.x), y = Math.min(cvDrag.y0, w.y), sw = cvPxFt() * 1.5;
  gh.innerHTML = `<rect class="cv-band" x="${f2(x)}" y="${f2(y)}" width="${f2(Math.abs(w.x - cvDrag.x0))}" height="${f2(Math.abs(w.y - cvDrag.y0))}" style="stroke-width:${f2(sw)}"/>`;
}
function arBandEnd(s, d) {
  const gh = document.getElementById('cvGhost');
  if (gh) gh.innerHTML = '';
  if (!d.moved) { if (cvSel) { cvSel = null; arClear(); cvRender(s); } return; }
  const g = cvGeom(s);
  const x0 = Math.min(d.x0, d.x1), x1 = Math.max(d.x0, d.x1), y0 = Math.min(d.y0, d.y1), y1 = Math.max(d.y0, d.y1);
  const hits = s.placements.filter(p => { const m = memberById(p.memberId); return m && m.active && cvValid(s, g, p); })
    .map(p => ({ id: p.memberId, pt: cvPoint(s, g, p) }))
    .filter(h => h.pt && h.pt.x >= x0 && h.pt.x <= x1 && h.pt.y >= y0 && h.pt.y <= y1)
    .sort((a, b) => a.pt.x - b.pt.x || b.pt.y - a.pt.y).map(h => h.id);
  const base = d.add ? arSelected(s) : [];
  arSetSel(s, base.concat(hits.filter(id => !base.includes(id))));
  cvRender(s);
}

// Keys (from canvas.js canvasKeydown). true = handled
function arKeydown(e, s, ctrl) {
  const k = e.key.toLowerCase();
  if (arPick && e.key === 'Escape') { e.preventDefault(); arPick = null; toast('Swap cancelled'); return true; }
  if (ctrl && !e.shiftKey && !e.altKey && k === 'a') { e.preventDefault(); arSelectAll(s); return true; }
  if (!ctrl && (e.key === 'Delete' || e.key === 'Backspace') && !cvIsFloor(s) && arValid() && arSel.size > 1) {
    e.preventDefault();
    const ids = new Set(arSelected(s));
    cvSel = null; arClear();
    cvChange(s, () => { s.placements = s.placements.filter(p => !ids.has(p.memberId)); });
    return true;
  }
  return false;
}

// ── Which tools where ─────────────────────────────────────────────────
function arKind(s) { return cvIsFloor(s) ? (ens.kind === 'dramatic' ? 'drama' : 'sc') : cvIsSeat(s) ? 'seat' : 'risers'; }
const AR_WHERE = {
  stagger: ['risers', 'sc', 'drama'],
  arrange: ['risers', 'sc', 'drama'],
  flip:    ['risers', 'seat', 'sc', 'drama'],
  partner: ['risers', 'seat', 'sc', 'drama'],
  swap:    ['risers', 'seat', 'sc', 'drama'],
  height:  ['risers', 'seat', 'sc'],
  auto:    ['risers', 'seat', 'sc']
};
const arHas = (s, t) => AR_WHERE[t].includes(arKind(s));
function arBoxHint(s) { return cvIsFloor(s) ? 'Ctrl-click circles, or drag a box over the floor' : 'Ctrl-click circles, or Shift + drag a box'; }

function arToolsBtnHtml(s) {
  return `<button class="mi-btn" data-ar="menu" title="Stagger, spacing, mirror, swap, height order and auto-arrange for the selected members. To select several: ${esc(arBoxHint(s))}; Ctrl+A for everyone.">Arrange ▾</button>`;
}

// The tools, for the Arrange ▾ menu and the right-click menu
function arToolItems(s) {
  const ids = arSelected(s), n = ids.length;
  const A = n === 2 ? memberById(ids[0]) : null, B = n === 2 ? memberById(ids[1]) : null;
  const items = [];
  const add = (t, it) => { if (arHas(s, t)) items.push(it); };
  add('stagger', { label: 'Stagger…', hint: n < 2 ? 'select 2 or more' : '', disabled: n < 2, run: () => arStaggerDlg(s) });
  add('arrange', { label: cvIsFloor(s) ? 'Align & Space…' : 'Space Along the Step…', hint: n < 1 ? 'select 1 or more' : '', disabled: n < 1, run: () => arArrangeDlg(s) });
  if (items.length) items.push('-');
  add('flip', { label: 'Flip Across Center', hint: n < 1 ? 'select 1 or more' : '', disabled: n < 1, run: () => arFlip(s) });
  if (arHas(s, 'partner')) {
    if (A && B) items.push({ label: `Move ${arName(B)} opposite ${arName(A)}`, run: () => arPartner(s, A, B) },
      { label: `Move ${arName(A)} opposite ${arName(B)}`, run: () => arPartner(s, B, A) });
    else items.push({ label: 'Mirror Partner', hint: 'select 2', disabled: true });
  }
  add('swap', A && B ? { label: `Swap ${arName(A)} and ${arName(B)}…`, run: () => arSwapDlg(s, A, B) }
    : { label: 'Swap Members…', hint: 'select 2', disabled: true });
  if (arHas(s, 'height') || arHas(s, 'auto')) items.push('-');
  add('height', { label: 'Height Order', hint: n < 2 ? 'select 2 or more' : 'shortest in front', disabled: n < 2, run: () => arHeightOrderCmd(s) });
  add('auto', { label: 'Auto-Arrange by Part…', run: () => arAutoDlg(s) });
  return items;
}

function arMenu(s, btn) {
  const n = arSelected(s).length;
  const r = btn.getBoundingClientRect();
  ctxShow({ clientX: r.left, clientY: r.bottom + 4 }, [
    { head: n ? `Arrange · ${n} selected` : `Arrange · ${arBoxHint(s)}` },
    ...arToolItems(s), '-',
    { label: cvIsFloor(s) ? 'Select Everyone on Stage' : 'Select Everyone Placed', hint: 'Ctrl+A', run: () => arSelectAll(s) },
    { label: 'Clear Selection', hint: 'Esc', disabled: !n, run: () => { cvSel = null; arClear(); cvRender(s); } }]);
}
setupCardEl.addEventListener('click', e => {
  const b = e.target.closest('[data-ar="menu"]');
  if (!b) return;
  const s = curCanvasSetup();
  if (s) arMenu(s, b);
});

// Right-click on a circle (canvas.js): Swap with…, and the tools when it's in a selection of several
function arCtxItems(s, m) {
  if (!m.active) return [];
  const items = ['-', { label: 'Swap with…', hint: 'then click the other', run: () => { arPick = { id: m.id, setupId: s.id }; toast(`Click who swaps places with ${arName(m)}. Esc to cancel.`); } }];
  if (arIsSel(m.id) && arSelected(s).length > 1) items.push('-', { head: `${arSelected(s).length} selected` }, ...arToolItems(s));
  return items;
}
function arFinishPick(s, m) {
  const p = arPick;
  arPick = null;
  if (p.setupId !== s.id) { toast('Swap cancelled: that was another drawing.'); return; }
  const a = memberById(p.id);
  if (!a || a.id === m.id) { toast('Swap cancelled'); return; }
  if (!m.active) { toast(`${arName(m)} isn't active.`, 'err'); return; }
  arSwapDlg(s, a, m);
}

// ── Shared bits ───────────────────────────────────────────────────────
const arDia = m => ageOf(m).inches / 12;
const arPair = (a, b) => (arDia(a) + arDia(b)) / 2 + AR_GAP;          // centre to centre, shoulder to shoulder
const arR = v => Math.round(v * 1000) / 1000;
// A line of members centred on c: offsets from the pair spacing (or a fixed pitch)
function arLine(ms, c, pitch) {
  const pos = [0];
  for (let i = 1; i < ms.length; i++) pos.push(pos[i - 1] + (pitch || arPair(ms[i - 1], ms[i])));
  const mid = (pos[0] + pos[pos.length - 1]) / 2;
  return pos.map(v => v - mid + c);
}
// Slide a line to sit inside lo…hi (a circle's edge on each end); null if it's too long
function arFit(pos, ms, lo, hi) {
  const a = lo + arDia(ms[0]) / 2, b = hi - arDia(ms[ms.length - 1]) / 2;
  if (pos[pos.length - 1] - pos[0] > b - a + 1e-6) return null;
  let d = 0;
  if (pos[0] < a) d = a - pos[0];
  else if (pos[pos.length - 1] > b) d = b - pos[pos.length - 1];
  return pos.map(v => v + d);
}
function arDone(s, msg) { if (msg) toast(msg); }
function arPeople(n) { return `${n} member${n === 1 ? '' : 's'}`; }

// Rows of the selection, front first. Risers: by step (floor rows in front). Floor: on stage,
// grouped by depth (within 1′ of the one before). Seating: by row.
function arRows(s, ids) {
  const g = cvGeom(s);
  const pls = ids.map(id => ({ m: memberById(id), pl: arPl(s, id) })).filter(x => x.m && x.pl);
  if (cvIsFloor(s)) {
    const on = pls.filter(x => !x.pl.wing).sort((a, b) => b.pl.y - a.pl.y);
    const rows = [];
    on.forEach(x => {
      const last = rows[rows.length - 1];
      if (last && Math.abs(last.items[last.items.length - 1].pl.y - x.pl.y) <= 1 + 1e-6) last.items.push(x);
      else rows.push({ items: [x] });
    });
    return { g, rows: rows.map((r, k) => ({ key: k, items: r.items.sort((a, b) => a.pl.x - b.pl.x), along: x => x.pl.x })), wings: pls.length - on.length };
  }
  const key = x => cvIsSeat(s) ? x.pl.row : x.pl.step;
  const along = x => cvIsSeat(s) ? g.rows[x.pl.row].slots[x.pl.seat] : rowPos(g, x.pl);
  const map = new Map();
  pls.forEach(x => { const k = key(x); if (!map.has(k)) map.set(k, []); map.get(k).push(x); });
  return { g, rows: [...map.keys()].sort((a, b) => a - b).map(k => ({ key: k, items: map.get(k).sort((a, b) => along(a) - along(b)), along })), wings: 0 };
}
const arTotal = (g, step) => rowLengths(g, step).reduce((a, b) => a + b, 0);
// The point on a riser row nearest a point on the drawing, as feet along the row
function arProject(g, step, pt) {
  let best = null;
  g.units.forEach((u, i) => {
    const l = toLocal(u.pose, pt), sp = rowSpan(g, i, step);
    const off = l.x < -sp.l ? -sp.l - l.x : l.x > sp.r ? l.x - sp.r : 0;
    if (!best || off < best.off - 1e-9) best = { off, unit: i, u: Math.max(0, Math.min(1, (l.x + sp.l) / (sp.l + sp.r))) };
  });
  return best ? rowPos(g, { unit: best.unit, step, u: best.u }) : 0;
}
// Snap to the number line (floor, when Snap to numbers is on)
function arSnapX(g, x) {
  if (!g.st.numberLine.snap) return x;
  let best = 0;
  g.marks.forEach(mk => { if (Math.abs(mk.x - x) < Math.abs(best - x)) best = mk.x; });
  return best;
}

// ── How wide (Mike, 2026-10-29: spread across the risers, not packed in the middle) ─────
// wide: { mode: 'pack' | 'now' | 'all' | 'units', from, to }. pack = shoulder to shoulder; now = as wide as
// each row stands now; all = the whole riser set (Show Choir: the platform set); units = units from–to
// (Show Choir: platform columns from–to).
function arUnitCount(s) { return cvIsFloor(s) ? (ens.kind === 'showchoir' ? plSet().cols : 0) : cvIsSeat(s) ? 0 : cvGeom(s).units.length; }
function arWideModes(s, auto) {
  if (cvIsSeat(s)) return [];
  if (cvIsFloor(s) && ens.kind !== 'showchoir') return auto ? [] : ['pack', 'now'];
  return auto ? ['pack', 'all', 'units'] : ['pack', 'now', 'all', 'units'];
}
function arWideLabel(s, m) {
  const fl = cvIsFloor(s);
  return { pack: 'Shoulder to shoulder', now: 'As wide as now', all: fl ? 'Whole platform set' : 'Whole riser set', units: fl ? 'Platform columns' : 'Units' }[m];
}
function arWideOk(s, w, auto) {
  const modes = arWideModes(s, auto);
  const n = arUnitCount(s);
  const o = { mode: modes.includes(w && w.mode) ? w.mode : (modes.includes('all') && auto ? 'all' : modes.includes('now') ? 'now' : 'pack'),
    from: Math.max(1, Math.min(n || 1, Math.round(+(w && w.from)) || 1)), to: Math.max(1, Math.min(n || 1, Math.round(+(w && w.to)) || n || 1)) };
  if (o.from > o.to) [o.from, o.to] = [o.to, o.from];
  return o;
}
// The row in the window ("Spread")
function arWideHtml(s, w, auto) {
  const modes = arWideModes(s, auto);
  if (!modes.length) return '';
  const n = arUnitCount(s);
  return `<div class="pr-row top"><span class="mi-label" style="padding-top:6px">Spread</span><div>
      <div class="ar-lays">${modes.map(m => `<button class="mi-btn seg-btn${w.mode === m ? ' on' : ''}" data-ard="wide" data-v="${m}">${esc(arWideLabel(s, m))}</button>`).join('')}</div>
      ${w.mode === 'units' ? `<div class="ar-fixed"><input class="mi-input" type="number" data-ard="wfrom" value="${w.from}" min="1" max="${n}" step="1"><span class="fl-u">to</span><input class="mi-input" type="number" data-ard="wto" value="${w.to}" min="1" max="${n}" step="1"><span class="f-hint inline">of ${n}, numbered from the left in Director View</span></div>` : ''}
      <div class="f-hint">${{ pack: 'Each row as close as the circles allow, centred.', now: 'Each row spread evenly between where its two end people stand now.', all: 'Each row spread evenly across its whole length.', units: 'Each row spread evenly across those units only.' }[w.mode]}</div></div></div>`;
}
function arWideClick(b, w, s) {
  if (b.dataset.ard === 'wide') { w.mode = b.dataset.v; if (w.mode === 'units' && !w.to) w.to = arUnitCount(s); return true; }
  return false;
}
function arWideInput(ev, w) {
  const a = ev.target.dataset.ard;
  if (a === 'wfrom' || a === 'wto') { w[a === 'wfrom' ? 'from' : 'to'] = parseInt(ev.target.value, 10) || 1; return true; }
  return false;
}
// The stretch of a row to spread across, as { lo, hi } along it; null = pack shoulder to shoulder.
// key: the step (risers); the floor uses the platform set's x. cur: the row's positions now (for 'now').
function arWideSpan(s, g, key, w, cur) {
  if (!w || w.mode === 'pack') return null;
  if (w.mode === 'now') {
    if (!cur || cur.length < 2) return null;
    const a = Math.min(...cur), b = Math.max(...cur), gap = (b - a) / (cur.length - 1);
    return { lo: a - gap / 2, hi: b + gap / 2 };
  }
  const n = arUnitCount(s), a = Math.max(0, Math.min(n - 1, (w.from || 1) - 1)), b = Math.max(a, Math.min(n - 1, (w.mode === 'all' ? n : w.to || n) - 1));
  if (cvIsFloor(s)) {
    const B = plBase(plSet());
    return w.mode === 'all' ? { lo: B.x0, hi: B.x1 } : { lo: B.x0 + a * PL_W, hi: B.x0 + (b + 1) * PL_W };
  }
  const L = rowLengths(g, key), sum = k => L.slice(0, k).reduce((x, y) => x + y, 0);
  return w.mode === 'all' ? { lo: 0, hi: sum(L.length) } : { lo: sum(a), hi: sum(b + 1) };
}
// n people spread evenly across lo…hi (each in the middle of an equal share); too tight: shoulder to shoulder, centred
function arEvenRow(ms, lo, hi) {
  const n = ms.length, gap = (hi - lo) / n;
  let need = 0;
  for (let i = 1; i < n; i++) need = Math.max(need, arPair(ms[i - 1], ms[i]));
  if (n === 1 || gap >= need) return ms.map((_, k) => lo + (k + 0.5) * gap);
  return arFit(arLine(ms, (lo + hi) / 2), ms, lo, hi);
}

// ── Stagger ───────────────────────────────────────────────────────────
// rows: [{ ms, c, lo, hi, toWorld(s), project(pt) }] in the order they're done (the first stays put).
// Each row after the first goes in the gaps of the row done before it.
function arStaggerRows(rows) {
  const out = [];
  let failed = 0, ref = null;
  rows.forEach(R => {
    const n = R.ms.length;
    if (!ref) {
      const pos = R.wide ? arEvenRow(R.ms, R.lo, R.hi) : arFit(arLine(R.ms, R.c), R.ms, R.lo, R.hi);
      if (!pos) { failed += n; return; }
      out.push({ R, pos }); ref = { R, pos };
      return;
    }
    let pR = 0;
    for (let i = 1; i < n; i++) pR += arPair(R.ms[i - 1], R.ms[i]);
    pR = n > 1 ? pR / (n - 1) : arDia(R.ms[0]) + AR_GAP;
    // Spread rows: the gaps of the row in front set the spacing, and a circle may reach the end of its stretch
    if (R.wide && ref.pos.length > 1) pR = Math.max(pR, (ref.pos[ref.pos.length - 1] - ref.pos[0]) / (ref.pos.length - 1));
    const W = ref.pos.map(v => ref.R.toWorld(v));
    const C = [];
    if (R.wide && W.length > 1) {
      // The gaps outside the two ends: half a space past them, found on the drawing like the inside ones
      const e0 = W[0], e1 = W[1], f0 = W[W.length - 1], f1 = W[W.length - 2];
      C.push(R.project({ x: e0.x + (e0.x - e1.x) / 2, y: e0.y + (e0.y - e1.y) / 2 }), R.project({ x: f0.x + (f0.x - f1.x) / 2, y: f0.y + (f0.y - f1.y) / 2 }));
    } else C.push(R.project(W[0]) - pR / 2, R.project(W[W.length - 1]) + pR / 2);
    for (let j = 0; j + 1 < W.length; j++) C.push(R.project({ x: (W[j].x + W[j + 1].x) / 2, y: (W[j].y + W[j + 1].y) / 2 }));
    C.sort((a, b) => a - b);
    while (C.length < n + 4) { C.unshift(C[0] - pR); C.push(C[C.length - 1] + pR); }
    // Spread rows: a gap just past the end of the stretch still counts (the circle is then pulled back onto it)
    const a = R.wide ? R.lo - pR * 0.6 : R.lo + arDia(R.ms[0]) / 2, b = R.wide ? R.hi + pR * 0.6 : R.hi - arDia(R.ms[n - 1]) / 2;
    let best = null;
    const odd = out.length % 2 === 1;
    for (let k = 0; k + n <= C.length; k++) {
      if (C[k] < a - 1e-6 || C[k + n - 1] > b + 1e-6) continue;
      const dc = Math.abs((C[k] + C[k + n - 1]) / 2 - R.c);
      // Two equally good choices (a row as long as the one in front): alternate sides row by row
      if (!best || dc < best.dc - 1e-6 || (Math.abs(dc - best.dc) <= 1e-6 && !odd)) best = { k, dc };
    }
    if (!best) {
      // A spread row with more people than gaps in front: spread evenly (not staggered)
      const pos = R.wide ? arEvenRow(R.ms, R.lo, R.hi) : null;
      if (!pos) { failed += n; return; }
      out.push({ R, pos }); ref = { R, pos };
      return;
    }
    let pos = C.slice(best.k, best.k + n);
    if (R.wide) {                                                         // keep the end circles on the step
      const lo = R.lo + arDia(R.ms[0]) / 2, hi = R.hi - arDia(R.ms[n - 1]) / 2;
      pos = pos.map(v => Math.max(lo, Math.min(hi, v)));
    }
    out.push({ R, pos }); ref = { R, pos };
  });
  return { out, failed };
}
// Stagger the given members (also used by Auto-Arrange). back: the back row stays put. Returns how many didn't fit.
function arStaggerApply(s, ids, back, wide) {
  const { g, rows, wings } = arRows(s, ids);
  const floor = cvIsFloor(s);
  const R = rows.map(r => {
    const ms = r.items.map(x => x.m), al = r.items.map(r.along);
    let o;
    if (floor) {
      const y = Math.round(r.items.reduce((a, x) => a + x.pl.y, 0) / r.items.length * 4) / 4;
      o = { row: r, ms, c: (al[0] + al[al.length - 1]) / 2, lo: -g.W / 2, hi: g.W / 2, y, toWorld: v => ({ x: v, y }), project: pt => pt.x };
    } else {
      const step = r.key;
      o = { row: r, ms, c: (al[0] + al[al.length - 1]) / 2, lo: 0, hi: arTotal(g, step), step,
        toWorld: v => placePoint(g, fromRowPos(g, step, v)), project: pt => arProject(g, step, pt) };
    }
    const sp = arWideSpan(s, g, r.key, wide, al);
    if (sp) Object.assign(o, { wide: true, lo: Math.max(o.lo, sp.lo), hi: Math.min(o.hi, sp.hi), c: (Math.max(o.lo, sp.lo) + Math.min(o.hi, sp.hi)) / 2 });
    return o;
  });
  if (back) R.reverse();
  const res = arStaggerRows(R);
  res.out.forEach(({ R: r, pos }) => r.row.items.forEach((x, i) => {
    if (floor) { x.pl.x = arR(Math.max(-g.W / 2, Math.min(g.W / 2, pos[i]))); x.pl.y = r.y; x.pl.wing = null; }
    else Object.assign(x.pl, fromRowPos(g, r.step, pos[i]));
  }));
  return { failed: res.failed, wings };
}
let arStagWide = { mode: 'now', from: 1, to: 0 };
function arStaggerDlg(s) {
  const ids = arSelected(s);
  let back = false;
  const w = arWideOk(s, arStagWide, false);
  arOpenDlg(() => `<div class="modal-title">Stagger</div>
      <div class="modal-sub">${arPeople(ids.length)}: every other row moved half a space, so everyone stands in the gap between the two in front.</div>
      <div style="margin-top:12px">${arWideHtml(s, w, false)}<div class="pr-row"><span class="mi-label">Stays put</span><div class="seg" role="group">
        <button class="mi-btn seg-btn${back ? '' : ' on'}" data-ard="front">Front row</button><button class="mi-btn seg-btn${back ? ' on' : ''}" data-ard="back">Back row</button></div></div></div>
      <div class="modal-btns"><button class="mi-btn" data-ard="cancel">Cancel</button><button class="mi-btn mi-btn-go" data-ard="ok" style="padding:9px 18px">Stagger</button></div>`,
  {
    click: (ev, d) => {
      const b = ev.target.closest('[data-ard]');
      if (!b) return;
      const a = b.dataset.ard;
      if (arWideClick(b, w, s)) d.draw();
      else if (a === 'front' || a === 'back') { back = a === 'back'; d.draw(); }
      else if (a === 'cancel') d.close();
      else if (a === 'ok') d.ok();
    },
    input: ev => { arWideInput(ev, w); },
    ok: d => {
      d.close();
      const ww = arWideOk(s, w, false);
      arStagWide = Object.assign({}, ww);
      let r = null;
      cvChange(s, () => { r = arStaggerApply(s, ids, back, ww); });
      arDone(s, (r.failed ? `${arPeople(r.failed)} didn't fit their row and stayed where they were. ` : '') + (r.wings ? `${arPeople(r.wings)} in the wings left out.` : '') || null);
    }
  });
}

// ── Align & Space (floor) / Space Along the Step (risers) ─────────────
let arSpacing = { mode: 'shoulder', ft: 2, inch: 0 };
let arSpaceWide = { mode: 'all', from: 1, to: 0 };                    // Spread across (risers): the whole set or units
function arPitch() { return arSpacing.mode === 'fixed' ? Math.max(0.25, (+arSpacing.ft || 0) + (+arSpacing.inch || 0) / 12) : 0; }
// Spread a sorted list of positions: Even keeps the two ends; Fixed and Shoulder centre on the middle
function arSpread(ms, cur, lo, hi) {
  const n = ms.length;
  if (n < 2) return cur.slice();
  if (arSpacing.mode === 'even') return cur.map((_, i) => cur[0] + (cur[n - 1] - cur[0]) * i / (n - 1));
  return arFit(arLine(ms, (cur[0] + cur[n - 1]) / 2, arPitch()), ms, lo, hi);
}
function arArrangeDlg(s) {
  const floor = cvIsFloor(s), ids = arSelected(s);
  if (floor && arSpacing.mode === 'wide') arSpacing.mode = 'shoulder';             // Spread across is for risers
  const seg = (k, label) => `<button class="mi-btn seg-btn${arSpacing.mode === k ? ' on' : ''}" data-ard="mode" data-v="${k}">${label}</button>`;
  const btn = (k, label, title) => `<button class="mi-btn" data-ard="do" data-v="${k}" title="${esc(title)}">${label}</button>`;
  arOpenDlg(() => `<div class="modal-title">${floor ? 'Align & Space' : 'Space Along the Step'}</div>
      <div class="modal-sub">${arPeople(ids.length)}${floor ? ' on stage (anyone in a wing stays there)' : ', each step on its own'}. Each button is one undo.</div>
      <div style="margin-top:12px">
        <div class="pr-row"><span class="mi-label">Spacing</span><div><div class="seg" role="group">${seg('even', 'Even')}${seg('fixed', 'Fixed')}${seg('shoulder', 'Shoulder to shoulder')}${floor ? '' : seg('wide', 'Spread across')}</div>
          ${arSpacing.mode === 'wide' ? `<div class="ar-lays" style="margin-top:8px">${['all', 'units'].map(m => `<button class="mi-btn seg-btn${arSpaceWide.mode === m ? ' on' : ''}" data-ard="wide" data-v="${m}">${esc(arWideLabel(s, m))}</button>`).join('')}</div>
            ${arSpaceWide.mode === 'units' ? `<div class="ar-fixed"><input class="mi-input" type="number" data-ard="wfrom" value="${arSpaceWide.from}" min="1" max="${arUnitCount(s)}" step="1"><span class="fl-u">to</span><input class="mi-input" type="number" data-ard="wto" value="${arSpaceWide.to || arUnitCount(s)}" min="1" max="${arUnitCount(s)}" step="1"><span class="f-hint inline">of ${arUnitCount(s)}, from the left in Director View</span></div>` : ''}
            <div class="f-hint">Each step's group spread evenly across ${arSpaceWide.mode === 'units' ? 'those units' : 'the whole step'}.</div>`
          : arSpacing.mode === 'fixed' ? `<div class="ar-fixed"><input class="mi-input" type="number" data-ard="ft" value="${esc(arSpacing.ft)}" min="0" max="20" step="1"><span class="fl-u">ft</span><input class="mi-input" type="number" data-ard="inch" value="${esc(arSpacing.inch)}" min="0" max="11.5" step="0.5"><span class="fl-u">in</span><span class="f-hint inline">centre to centre</span></div>`
            : `<div class="f-hint">${arSpacing.mode === 'even' ? 'The two at the ends stay; everyone between is spaced evenly.' : 'By Icon size, 2″ between shoulders, centred where the group is now.'}</div>`}</div></div>
        ${floor ? `<div class="pr-row"><span class="mi-label">Space out</span><div class="ar-btns">${btn('across', 'Across', 'One row, spaced across the stage (depth stays)')}${btn('depth', 'Up / Downstage', 'Spaced from upstage to downstage (across stays)')}</div></div>
        <div class="pr-row"><span class="mi-label">Align</span><div class="ar-btns">${btn('sr', 'Stage Right edge', 'Everyone in line with the one furthest stage right')}${btn('cx', 'Center', 'Everyone in line with the middle of the group, across')}${btn('sl', 'Stage Left edge', 'Everyone in line with the one furthest stage left')}${btn('up', 'Upstage edge', 'Everyone level with the one furthest upstage')}${btn('down', 'Downstage edge', 'Everyone level with the one furthest downstage')}</div></div>
        <div class="pr-row"><span class="mi-label">Move</span><div class="ar-btns">${btn('center0', 'Center on Stage', 'The group keeps its shape, its middle on 0')}</div></div>`
        : `<div class="pr-row"><span class="mi-label">Each step</span><div class="ar-btns">${btn('space', 'Space Out', 'Spaced along each step')}${btn('centerR', 'Center on the Risers', 'Each step’s group keeps its spacing, its middle in the middle of the step')}</div></div>`}
        ${floor && flStage().numberLine.snap ? '<div class="f-hint">Snap to numbers is on: everyone ends on the nearest number across the stage.</div>' : ''}
      </div>
      <div class="modal-btns"><button class="mi-btn" data-ard="cancel">Close</button></div>`,
  {
    click: (ev, d) => {
      const b = ev.target.closest('[data-ard]');
      if (!b) return;
      const a = b.dataset.ard;
      if (a === 'mode') { arSpacing.mode = b.dataset.v; d.draw(); }
      else if (arWideClick(b, arSpaceWide, s)) d.draw();
      else if (a === 'cancel') d.close();
      else if (a === 'do') { d.close(); arArrangeApply(s, ids, b.dataset.v); }
    },
    input: ev => { const a = ev.target.dataset.ard; if (a === 'ft' || a === 'inch') arSpacing[a] = Math.max(0, parseFloat(ev.target.value) || 0); else arWideInput(ev, arSpaceWide); }
  });
}
function arArrangeApply(s, ids, act) {
  if (arSpacing.mode === 'fixed' && ['space', 'across', 'depth'].includes(act) && arPitch() < 0.5) {
    toast('A fixed spacing needs at least 6″.', 'err'); return;
  }
  const { g, rows, wings } = arRows(s, ids);
  let failed = 0;
  if (!cvIsFloor(s)) {
    cvChange(s, () => rows.forEach(r => {
      const ms = r.items.map(x => x.m), cur = r.items.map(r.along), tot = arTotal(g, r.key);
      let pos;
      if (act === 'centerR') { const d = tot / 2 - (cur[0] + cur[cur.length - 1]) / 2; pos = arFit(cur.map(v => v + d), ms, 0, tot); }
      else if (arSpacing.mode === 'wide') { const sp = arWideSpan(s, g, r.key, arWideOk(s, arSpaceWide, true)); pos = sp ? arEvenRow(ms, sp.lo, sp.hi) : null; }
      else pos = arSpread(ms, cur, 0, tot);
      if (!pos) { failed += ms.length; return; }
      r.items.forEach((x, i) => Object.assign(x.pl, fromRowPos(g, r.key, pos[i])));
    }));
    arDone(s, failed ? `${arPeople(failed)} didn't fit their step at that spacing and stayed where they were.` : null);
    return;
  }
  const on = rows.flatMap(r => r.items);
  if (!on.length) { toast('No one selected is on stage.'); return; }
  const W2 = g.W / 2, clampX = v => Math.max(-W2, Math.min(W2, v)), clampY = v => Math.max(-g.D, Math.min(0, v));
  cvChange(s, () => {
    const xs = on.map(x => x.pl.x), ys = on.map(x => x.pl.y);
    if (act === 'sr') on.forEach(x => { x.pl.x = Math.min(...xs); });
    else if (act === 'sl') on.forEach(x => { x.pl.x = Math.max(...xs); });
    else if (act === 'cx') on.forEach(x => { x.pl.x = arR((Math.min(...xs) + Math.max(...xs)) / 2); });
    else if (act === 'up') on.forEach(x => { x.pl.y = Math.min(...ys); });
    else if (act === 'down') on.forEach(x => { x.pl.y = Math.max(...ys); });
    else if (act === 'center0') {
      const d = -(Math.min(...xs) + Math.max(...xs)) / 2;
      on.forEach(x => { x.pl.x = arR(clampX(x.pl.x + d)); });
    } else if (act === 'across' || act === 'depth') {
      const key = act === 'across' ? 'x' : 'y';
      const sorted = on.slice().sort((a, b) => a.pl[key] - b.pl[key] || (key === 'x' ? b.pl.y - a.pl.y : a.pl.x - b.pl.x));
      const pos = arSpread(sorted.map(x => x.m), sorted.map(x => x.pl[key]), key === 'x' ? -W2 : -g.D, key === 'x' ? W2 : 0);
      if (!pos) { failed = sorted.length; return; }
      sorted.forEach((x, i) => { x.pl[key] = arR(key === 'x' ? clampX(pos[i]) : clampY(pos[i])); });
    }
    if (act === 'across' && g.st.numberLine.snap && !failed) {
      // Spaced across with Snap to numbers: each on their own number, in the same order
      const sorted = on.slice().sort((a, b) => a.pl.x - b.pl.x), marks = g.marks.map(mk => mk.x).sort((a, b) => a - b);
      let k = 0;
      const want = sorted.map(x => arSnapX(g, x.pl.x));
      if (marks.length >= sorted.length) {
        const at = want.map(v => marks.indexOf(v));
        for (let i = 0; i < at.length; i++) at[i] = Math.max(at[i], i ? at[i - 1] + 1 : 0);
        for (let i = at.length - 1; i >= 0; i--) at[i] = Math.min(at[i], i < at.length - 1 ? at[i + 1] - 1 : marks.length - 1);
        sorted.forEach((x, i) => { x.pl.x = marks[at[i]]; });
        k = 1;
      }
      if (!k) sorted.forEach((x, i) => { x.pl.x = want[i]; });
    } else on.forEach(x => { x.pl.x = arR(clampX(arSnapX(g, x.pl.x))); });
    on.forEach(x => { x.pl.x = arR(clampX(x.pl.x)); x.pl.y = clampY(x.pl.y); });
  });
  arDone(s, failed ? `They don't fit across the stage at that spacing. Nothing moved.` : wings ? `${arPeople(wings)} in the wings left out.` : null);
}

// ── Mirror ────────────────────────────────────────────────────────────
// Where a place's mirror image across center is
function arMirrorPlace(s, g, pl) {
  if (cvIsFloor(s)) return pl.wing ? { x: pl.x, y: pl.y, wing: pl.wing === 'L' ? 'R' : 'L' } : { x: arR(-pl.x), y: pl.y, wing: null };
  if (cvIsSeat(s)) return { row: pl.row, seat: g.rows[pl.row].n - 1 - pl.seat };
  return { unit: g.units.length - 1 - pl.unit, step: pl.step, u: arR(1 - pl.u) };
}
function arSetPlace(s, pl, place) {
  if (cvIsSeat(s)) { pl.row = place.row; pl.seat = place.seat; }
  else Object.assign(pl, place);
}
function arFlip(s) {
  const ids = arSelected(s);
  const g = cvGeom(s);
  cvChange(s, () => {
    if (!cvIsSeat(s)) { ids.forEach(id => { const pl = arPl(s, id); arSetPlace(s, pl, arMirrorPlace(s, g, pl)); }); return; }
    // Seating: one person per chair. Chairs taken by someone not selected go to the chairs the selection left.
    const sel = ids.map(id => arPl(s, id));
    const key = p => p.row + ':' + p.seat;
    const to = sel.map(p => arMirrorPlace(s, g, p));
    const toKeys = new Set(to.map(key));
    const bumped = s.placements.filter(p => !ids.includes(p.memberId) && toKeys.has(key(p)));
    const freed = sel.filter(p => !toKeys.has(key(p))).map(p => ({ row: p.row, seat: p.seat }));
    sel.forEach((p, i) => arSetPlace(s, p, to[i]));
    bumped.forEach((p, i) => { if (freed[i]) arSetPlace(s, p, freed[i]); });
  });
}
// B goes to A's mirror image (A stays)
function arPartner(s, A, B) {
  const g = cvGeom(s), pa = arPl(s, A.id), pb = arPl(s, B.id);
  if (!pa || !pb) return;
  const place = arMirrorPlace(s, g, pa);
  if (cvIsSeat(s) && place.row === pa.row && place.seat === pa.seat) { toast(`${arName(A)} is on the center chair: there's no chair opposite.`); return; }
  cvChange(s, () => {
    if (cvIsSeat(s)) stPlace(s, B.id, place);                              // a taken chair: the two swap
    else arSetPlace(s, pb, place);
  });
}

// ── Swap Members ──────────────────────────────────────────────────────
function arSwapScopes(s) {
  if (cvIsFloor(s)) {
    const x = beatById(s.id);
    if (!x) return [{ id: 'one', label: 'This one only', list: [s] }];
    const all = allBeats().map(b => b.beat);
    if (twoLv()) {
      const song = x.act.scenes.flatMap(sc => sc.beats), i = song.indexOf(s);
      return [{ id: 'one', label: 'This position only', list: [s] },
        { id: 'rest', label: `This one and the rest of ${x.act.name}`, list: song.slice(Math.max(0, i)) },
        { id: 'all', label: 'Every position in the show', list: all }];
    }
    const sc = x.scene.beats, i = sc.indexOf(s);
    const act = x.act.scenes.flatMap(z => z.beats), j = act.indexOf(s);
    return [{ id: 'one', label: 'This beat only', list: [s] },
      { id: 'rest', label: `This one and the rest of ${x.scene.name}`, list: sc.slice(Math.max(0, i)) },
      { id: 'act', label: `This one and the rest of ${x.act.name}`, list: act.slice(Math.max(0, j)) },
      { id: 'all', label: 'Every beat in the show', list: all }];
  }
  const x = setupById(s.id), list = x.perf.setups, i = list.indexOf(s);
  const w = x.perf.seating ? 'seating chart' : 'stage plot';
  return [{ id: 'one', label: `This ${w} only`, list: [s] },
    { id: 'rest', label: `This one and the ones after it in ${x.perf.name}`, list: list.slice(Math.max(0, i)) },
    { id: 'all', label: `Every ${w} in ${x.perf.name}`, list }];
}
function arSwapCount(list, A, B) { return list.filter(o => o.placements.some(p => p.memberId === A.id || p.memberId === B.id)).length; }
function arSwapDlg(s, A, B) {
  const scopes = arSwapScopes(s);
  let pick = scopes[0].id;
  const word = () => cvIsFloor(s) ? (twoLv() ? 'position' : 'beat') : setupById(s.id) && setupById(s.id).perf.seating ? 'seating chart' : 'stage plot';
  arOpenDlg(() => {
    const sc = scopes.find(z => z.id === pick), n = arSwapCount(sc.list, A, B);
    return `<div class="modal-title">Swap Members</div>
      <div class="modal-sub">${esc(arName(A))} and ${esc(arName(B))} change places${cvIsFloor(s) ? ' (on stage or in a wing)' : cvIsSeat(s) ? ' (chairs)' : ' (and Not placed)'}. Parts${ens.kind === 'dramatic' ? ', roles and billing' : ''} stay with each person.</div>
      <div class="ar-scopes">${scopes.map(z => `<label class="pr-kind"><input type="radio" name="arScope" value="${z.id}"${z.id === pick ? ' checked' : ''}> ${esc(z.label)} <span>${arSwapCount(z.list, A, B)}</span></label>`).join('')}</div>
      <div class="ar-confirm">Swap ${esc(arName(A))} and ${esc(arName(B))} in ${n} ${word()}${n === 1 ? '' : 's'}?</div>
      ${sc.list.length > 1 ? `<div class="f-hint">Undo (Ctrl+Z) works in each ${word()} on its own.</div>` : ''}
      <div class="modal-btns"><button class="mi-btn" data-ard="cancel">Cancel</button><button class="mi-btn mi-btn-go" data-ard="ok" style="padding:9px 18px"${n ? '' : ' disabled'}>Swap</button></div>`;
  }, {
    change: (ev, d) => { if (ev.target.name === 'arScope') { pick = ev.target.value; d.draw(); } },
    click: (ev, d) => { const a = ev.target.dataset.ard; if (a === 'cancel') d.close(); else if (a === 'ok') d.ok(); },
    ok: d => {
      const sc = scopes.find(z => z.id === pick);
      d.close();
      let n = 0;
      const swap = o => {
        cvEnsure(o);
        const pa = o.placements.find(p => p.memberId === A.id), pb = o.placements.find(p => p.memberId === B.id);
        if (!pa && !pb) return false;
        if (pa) pa.memberId = B.id;
        if (pb) pb.memberId = A.id;
        n++;
        return true;
      };
      sc.list.filter(o => o !== s).forEach(o => {
        if (!o.placements.some(p => p.memberId === A.id || p.memberId === B.id)) return;
        cvPush(o);
        swap(o);
      });
      if (sc.list.includes(s)) cvChange(s, () => { swap(s); });
      else { markDirty(); cvRender(s); renderTree(); }
      toast(`Swapped ${arName(A)} and ${arName(B)} in ${n} ${word()}${n === 1 ? '' : 's'}`, 'ok');
    }
  });
}

// ── Height Order ──────────────────────────────────────────────────────
// Within each part (as colored in this plot), the shortest go to the front rows and the tallest to
// the back; members only change places with others of their part in the selection, and keep their
// left-to-right order within a row. Ties keep their order, so a second run changes nothing.
function arHeightOrder(s, ids) {
  const { rows } = arRows(s, ids);
  const slots = [];
  rows.forEach((r, ri) => r.items.forEach(x => slots.push({ x, rank: ri, along: r.along(x),
    place: cvIsSeat(s) ? { row: x.pl.row, seat: x.pl.seat } : cvIsFloor(s) ? { x: x.pl.x, y: x.pl.y, wing: null } : { unit: x.pl.unit, step: x.pl.step, u: x.pl.u } })));
  const byPart = new Map();
  slots.forEach(sl => { const k = memberColorId(s, sl.x.m) || ''; if (!byPart.has(k)) byPart.set(k, []); byPart.get(k).push(sl); });
  byPart.forEach(list => {
    const order = list.slice().sort((a, b) => a.rank - b.rank || a.along - b.along);
    const people = list.slice().sort((a, b) => arHeightKey(a.x.m) - arHeightKey(b.x.m) || a.rank - b.rank || a.along - b.along);
    let k = 0;
    while (k < order.length) {
      const rank = order[k].rank;
      let e = k;
      while (e < order.length && order[e].rank === rank) e++;
      const here = order.slice(k, e), who = people.slice(k, e).sort((a, b) => a.rank - b.rank || a.along - b.along);
      here.forEach((sl, i) => arSetPlace(s, who[i].x.pl, sl.place));
      k = e;
    }
  });
}
function arHeightOrderCmd(s) {
  const ids = arSelected(s);
  const known = ids.filter(id => arHeight(memberById(id)) != null).length;
  cvChange(s, () => arHeightOrder(s, ids));
  toast(known === ids.length ? 'Height order: shortest in front' : `Height order: ${known} of ${ids.length} have a height; the rest go by Icon size`);
}

// ── Auto-Arrange by Part ──────────────────────────────────────────────
function arAutoDefaults() { return { layout: 'satb', reverse: false, fill: 'front', height: true, stagger: false, who: 'tray', wide: { mode: 'all', from: 1, to: 0 } }; }
function arNormalize(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const d = arAutoDefaults();
  return {
    layout: AR_LAYOUTS.some(l => l.id === raw.layout) ? raw.layout : d.layout,
    reverse: !!raw.reverse,
    fill: raw.fill === 'back' ? 'back' : 'front',
    height: raw.height !== false,
    stagger: !!raw.stagger,
    who: raw.who === 'all' ? 'all' : 'tray',
    wide: { mode: raw.wide && ['pack', 'all', 'units'].includes(raw.wide.mode) ? raw.wide.mode : 'all',
      from: Math.max(1, Math.min(32, Math.round(+(raw.wide && raw.wide.from)) || 1)), to: Math.max(0, Math.min(32, Math.round(+(raw.wide && raw.wide.to)) || 0)) }
  };
}
// A part's letter: its name's first letter when that's S, A, T or B (S1 → S, Baritone → B); '' otherwise
function arLetter(pid) { const c = String(partName(pid) || '').trim().charAt(0).toUpperCase(); return 'SATB'.includes(c) && c ? c : ''; }
const arByPartName = (a, b) => partOrder(a.part) - partOrder(b.part) || sortName(a).localeCompare(sortName(b));

// Who Auto-Arrange places: the Not placed list (on the floor: the wings), or everyone active
function arAutoWho(s, who) {
  const placed = arPlacedSet(s);
  return ens.members.filter(m => m.active).filter(m => {
    if (who === 'all') return true;
    if (cvIsFloor(s)) { const p = arPl(s, m.id); return !p || !!p.wing; }
    return !placed.has(m.id);
  });
}

// The places to fill: [{ rank (smaller = further front), f (0–1 left to right across that row's people),
// along, place }]. Risers and platforms: every step (platform row) is used and the count is shared out
// evenly, so the choir stands as a block in the middle; Fill decides which rows get the extra ones.
// Seating charts: rows filled whole, front (or back) first. Floor rows in front of the risers, and
// the floor in front of the platforms, only take who doesn't fit.
// tight: Everyone is being placed, so rows are spaced again person by person afterwards (arRespace);
// otherwise the spacing allows for the largest circle, so no one lands on someone already there.
function arAutoSlots(s, M, fill, keepIds, tight, wide) {
  const g = cvGeom(s);
  const n = M.length;
  if (!n) return { g, slots: [] };
  const dias = M.map(arDia), P = (tight ? dias.reduce((a, b) => a + b, 0) / n : Math.max(...dias)) + AR_GAP, avg = P - AR_GAP;
  const keep = s.placements.filter(p => keepIds.has(p.memberId));
  const out = [];
  let left = n;
  const grid = (lo, hi) => {
    const len = hi - lo;
    if (len < avg) return [];
    const c = Math.floor((len - avg) / P + 1e-6) + 1, start = lo + (len - (c - 1) * P) / 2;
    return Array.from({ length: c }, (_, k) => start + k * P);
  };
  const free = (cands, taken) => cands.filter(v => !taken.some(t => Math.abs(t - v) < P - 1e-6));
  // rows: [{ cands, centre, mk(v) }] in fill order; main: how many of them share the people out.
  // spread: each main row gets a share in proportion to its room, taken evenly across it (not from the middle)
  const fillRows = (rows, main, balanced, spread) => {
    const used = rows.map(() => new Set());
    if (spread && main) {
      const room = rows.slice(0, main).map(R => R.cands.length), tot = room.reduce((a, b) => a + b, 0);
      if (tot) {
        const want = room.map(c => Math.min(c, n * c / tot));
        const cnt = want.map(Math.floor);
        let extra = Math.min(n, tot) - cnt.reduce((a, b) => a + b, 0);
        want.map((w, k) => ({ k, r: w - cnt[k] })).sort((a, b) => b.r - a.r || a.k - b.k).forEach(x => { if (extra > 0 && cnt[x.k] < room[x.k]) { cnt[x.k]++; extra--; } });
        cnt.forEach((t, k) => {
          const C = rows[k].cands.slice().sort((a, b) => a - b);
          for (let j = 0; j < t; j++) used[k].add(C[Math.floor((j + 0.5) * C.length / t)]);
          left -= t;
        });
      }
    }
    const take = (k, limit) => {
      const R = rows[k], have = used[k];
      const t = Math.min(left, limit, R.cands.length - have.size);
      if (t <= 0) return;
      R.cands.filter(v => !have.has(v)).sort((a, b) => Math.abs(a - R.centre) - Math.abs(b - R.centre) || a - b).slice(0, t).forEach(v => have.add(v));
      left -= t;
    };
    if (balanced) {
      const per = Math.ceil(n / Math.max(1, main));
      for (let k = 0; k < main; k++) take(k, per);
    }
    for (let k = 0; k < rows.length; k++) take(k, Infinity);
    rows.forEach((R, k) => {
      const vs = [...used[k]].sort((a, b) => a - b);
      vs.forEach(v => { const o = R.mk(v); o.f = vs.length > 1 ? (v - vs[0]) / (vs[vs.length - 1] - vs[0]) : 0.5; out.push(o); });
    });
  };
  if (cvIsSeat(s)) {
    const order = g.rows.map((r, k) => k);
    if (fill === 'back') order.reverse();
    fillRows(order.map(k => {
      const r = g.rows[k];
      const taken = new Set(keep.filter(p => p.row === k).map(p => p.seat));
      return { cands: r.slots.filter((v, i) => !taken.has(i)), centre: 0, mk: v => ({ rank: k, along: v, place: { row: k, seat: r.slots.indexOf(v) } }) };
    }), 0, false);
    return { g, slots: out, left };
  }
  if (cvIsFloor(s)) {
    const B = plBase(plSet()), PS = plSet();
    const rows = [];
    const sp = arWideSpan(s, g, 0, wide);
    for (let r = 0; r < PS.rows; r++) rows.push({ y: -(B.F + (r + 0.5) * PL_D), lo: sp ? sp.lo : B.x0, hi: sp ? sp.hi : B.x1 });
    if (fill === 'back') rows.reverse();
    const front = [];                                                     // who doesn't fit: rows on the floor in front of the set, 2′6″ apart
    for (let y = -B.F + 1.25; y <= -1.2 + 1e-6; y += 2.5) front.push({ y, lo: -g.W / 2, hi: g.W / 2 });
    front.sort((a, b) => a.y - b.y);
    fillRows(rows.concat(front).map(R => ({
      cands: free(grid(R.lo, R.hi), keep.filter(p => !p.wing && Math.abs(p.y - R.y) < 2).map(p => p.x)), centre: (R.lo + R.hi) / 2,
      mk: v => ({ rank: -R.y, along: v, place: { x: arR(v), y: R.y, wing: null } })      // nearer the audience (y = 0) = further front
    })), rows.length, true, !!sp);
    return { g, slots: out, left };
  }
  const steps = [];
  for (let k = 0; k < g.steps; k++) steps.push(k);
  if (fill === 'back') steps.reverse();
  const main = steps.length;
  for (let k = 1; k <= g.floors; k++) steps.push(-k);                     // floor rows when the steps are full
  let spread = false;
  fillRows(steps.map((step, k) => {
    const tot = arTotal(g, step), sp = k < main ? arWideSpan(s, g, step, wide) : null;   // floor rows: only who doesn't fit, packed
    if (sp) spread = true;
    const lo = sp ? sp.lo : 0, hi = sp ? sp.hi : tot;
    return { cands: free(grid(lo, hi), keep.filter(p => p.step === step).map(p => rowPos(g, p))), centre: (lo + hi) / 2,
      mk: v => ({ rank: step, along: v, place: fromRowPos(g, step, v) }) };
  }), main, true, spread);
  return { g, slots: out, left };
}
// Everyone placed: each row spaced again shoulder to shoulder by who is actually there, centred
function arRespace(s, ids, wide) {
  if (cvIsSeat(s)) return;
  const { g, rows } = arRows(s, ids);
  rows.forEach(r => {
    const ms = r.items.map(x => x.m);
    // Spread: evenly across the riser set, the chosen units, or the platforms (floor rows in front: packed)
    const sp = cvIsFloor(s) ? (r.items[0].pl.y <= -plBase(plSet()).F ? arWideSpan(s, g, 0, wide) : null) : r.key >= 0 ? arWideSpan(s, g, r.key, wide) : null;
    if (sp) {
      const pos = arEvenRow(ms, sp.lo, sp.hi);
      if (pos) r.items.forEach((x, i) => { if (cvIsFloor(s)) x.pl.x = arR(pos[i]); else Object.assign(x.pl, fromRowPos(g, r.key, pos[i])); });
      return;
    }
    if (cvIsFloor(s)) {
      const pos = arFit(arLine(ms, 0), ms, -g.W / 2, g.W / 2);
      if (pos) r.items.forEach((x, i) => { x.pl.x = arR(pos[i]); });
      return;
    }
    const tot = arTotal(g, r.key), pos = arFit(arLine(ms, tot / 2), ms, 0, tot);
    if (pos) r.items.forEach((x, i) => Object.assign(x.pl, fromRowPos(g, r.key, pos[i])));
  });
}

// Who goes in which slot. Returns [{ m, slot }]
function arAutoAssign(M, slots, o) {
  // Reverse is the mirror image of the layout: worked out on the slots turned left for right
  if (o.reverse) slots = slots.map(z => Object.assign({}, z, { f: 1 - z.f }));
  const groups = { S: [], A: [], T: [], B: [] }, other = [];
  M.slice().sort(arByPartName).forEach(m => { const L = arLetter(m.part); if (L) groups[L].push(m); else other.push(m); });
  const res = [];
  const byF = (a, b) => a.f - b.f || a.rank - b.rank;
  const front = (a, b) => a.rank - b.rank || a.f - b.f;
  // A block left to right: its parts (S1, S2…) side by side, each filled front first
  const fillBlock = (members, sl) => {
    sl = sl.slice().sort(byF);
    const parts = [];
    members.forEach(m => { const p = parts.find(z => z.id === m.part); if (p) p.ms.push(m); else parts.push({ id: m.part, ms: [m] }); });
    let k = 0;
    parts.forEach(p => {
      const mine = sl.slice(k, k + p.ms.length).sort(front);
      p.ms.forEach((m, i) => { if (mine[i]) res.push({ m, slot: mine[i] }); });
      k += p.ms.length;
    });
  };
  const n = Math.min(M.length, slots.length);
  if (o.layout === 'quartets') {
    const letters = ['S', 'A', 'T', 'B'].filter(L => groups[L].length);
    const q = letters.length ? Math.min(...letters.map(L => groups[L].length)) : 0;
    const quart = {}, extra = [];
    letters.forEach(L => { quart[L] = groups[L].slice(0, q); extra.push(...groups[L].slice(q)); });
    extra.sort(arByPartName);
    extra.push(...other);
    const sl = slots.slice(0, n).sort(byF);
    const nq = Math.min(q * letters.length, n);
    const nx = n - nq, nl = Math.ceil(nx / 2);
    const ends = sl.slice(0, nl).concat(sl.slice(sl.length - (nx - nl)));
    const mid = sl.slice(nl, sl.length - (nx - nl));
    // Leftovers at the two ends, by part
    extra.slice(0, ends.length).forEach((m, i) => res.push({ m, slot: ends[i] }));
    // The quartets: row by row, each row starting two parts further on
    const ranks = [...new Set(mid.map(z => z.rank))].sort((a, b) => a - b);
    ranks.forEach((rk, ri) => {
      const row = mid.filter(z => z.rank === rk).sort(byF);
      row.forEach((z, i) => {
        for (let t = 0; t < letters.length; t++) {
          const L = letters[(i + ri * 2 + t) % letters.length];
          if (quart[L].length) { res.push({ m: quart[L].shift(), slot: z }); break; }
        }
      });
    });
    return res;
  }
  if (o.layout === 'safront') {
    const fr = ['S', 'A'], bk = ['T', 'B'];
    const fm = fr.flatMap(L => groups[L]), bm = bk.flatMap(L => groups[L]).concat(other);
    const sl = slots.slice(0, n).slice().sort(front);
    const fs = sl.slice(0, Math.min(fm.length, sl.length)), bs = sl.slice(fs.length);
    fillBlock(fm.slice(0, fs.length), fs);
    fillBlock(bm.slice(0, bs.length), bs);
    return res;
  }
  const order = { satb: ['S', 'A', 'T', 'B'], stba: ['S', 'T', 'B', 'A'], sbta: ['S', 'B', 'T', 'A'] }[o.layout] || ['S', 'A', 'T', 'B'];
  const sl = slots.slice(0, n).sort(byF);
  let k = 0;
  order.map(L => groups[L]).concat([other]).forEach(ms => {
    if (!ms.length || k >= sl.length) return;
    const take = ms.slice(0, sl.length - k);
    fillBlock(take, sl.slice(k, k + take.length));
    k += take.length;
  });
  return res;
}

function arAutoRun(s, o) {
  const M = arAutoWho(s, o.who);
  if (!M.length) { toast(o.who === 'all' ? 'No active members.' : cvIsFloor(s) ? 'No one is in the wings.' : 'Everyone is placed already.'); return; }
  const ids = new Set(M.map(m => m.id));
  const keepIds = new Set(s.placements.filter(p => !ids.has(p.memberId) && !(cvIsFloor(s) && p.wing)).map(p => p.memberId));
  // On risers and the floor, people kept where they are (inactive members) don't block anyone
  if (!cvIsSeat(s)) ens.members.filter(m => !m.active).forEach(m => keepIds.delete(m.id));
  const wide = arWideOk(s, o.wide, true);
  const { slots, left } = arAutoSlots(s, M, o.fill, keepIds, o.who === 'all', wide);
  const plan = arAutoAssign(M, slots, o);
  const placedIds = plan.map(x => x.m.id);
  let st = { failed: 0 };
  cvChange(s, () => {
    if (o.who === 'all' && !cvIsFloor(s)) s.placements = s.placements.filter(p => !ids.has(p.memberId));
    plan.forEach(({ m, slot }) => {
      if (cvIsFloor(s)) flPlace(s, m.id, slot.place);
      else if (cvIsSeat(s)) { s.placements = s.placements.filter(p => p.memberId !== m.id); s.placements.push({ memberId: m.id, row: slot.place.row, seat: slot.place.seat }); }
      else cvPlace(s, m.id, slot.place);
    });
    // Everyone on the floor who didn't fit goes to the Stage Right wing (not left standing where the others now are)
    if (cvIsFloor(s)) {
      const g = flGeom(), got = new Set(placedIds);
      M.filter(m => !got.has(m.id)).forEach(m => { const p = arPl(s, m.id); if (p && !p.wing) flPlace(s, m.id, flWingSpot(s, g, 'R', s.placements.filter(q => q.memberId !== m.id))); });
    }
    if (o.height) arHeightOrder(s, placedIds);
    if (o.who === 'all') arRespace(s, placedIds, wide);
    if (o.stagger && arHas(s, 'stagger')) st = arStaggerApply(s, placedIds, o.fill === 'back', wide);
  });
  arSetSel(s, placedIds);
  cvRender(s);
  const out = M.length - placedIds.length;
  void left;
  toast(`Placed ${arPeople(placedIds.length)}` + (out ? ` · ${out} didn't fit and ${cvIsFloor(s) ? 'are in the Stage Right wing' : 'stay Not placed'}` : '') + (st.failed ? ` · ${st.failed} couldn't be staggered` : ''), out ? 'err' : 'ok');
}

function arAutoDlg(s) {
  const o = Object.assign(arAutoDefaults(), ens.autoArrange || {});
  o.wide = arWideOk(s, o.wide, true);
  const counts = () => {
    const M = arAutoWho(s, o.who);
    const c = { S: 0, A: 0, T: 0, B: 0, other: 0 };
    M.forEach(m => { const L = arLetter(m.part); if (L) c[L]++; else c.other++; });
    return { M, c };
  };
  const otherParts = () => [...new Set(arAutoWho(s, o.who).filter(m => !arLetter(m.part)).map(m => partName(m.part) || 'no part'))];
  const seg = (key, v, label, title) => `<button class="mi-btn seg-btn${o[key] === v ? ' on' : ''}" data-ard="set" data-k="${key}" data-v="${v}"${title ? ` title="${esc(title)}"` : ''}>${esc(label)}</button>`;
  const already = () => s.placements.filter(p => { const m = memberById(p.memberId); return m && m.active && !(cvIsFloor(s) && p.wing); }).length;
  const where = cvIsFloor(s) ? 'platforms' : cvIsSeat(s) ? 'chairs' : 'risers';
  arOpenDlg(() => {
    const { M, c } = counts(), op = otherParts();
    const lay = AR_LAYOUTS.find(l => l.id === o.layout);
    return `<div class="modal-title">Auto-Arrange by Part</div>
      <div class="modal-sub">Fills the ${where} by part letter: S1 and S2 make the S block, A1 and A2 the A block, and so on. Parts are seen from the front, the way the director sees them.</div>
      <div style="margin-top:10px">
        <div class="pr-row"><span class="mi-label">Who</span><div class="seg" role="group">${seg('who', 'tray', cvIsFloor(s) ? 'Those in the wings' : 'Not placed only')}${seg('who', 'all', 'Everyone')}</div></div>
        <div class="pr-row top"><span class="mi-label" style="padding-top:6px">Layout</span><div><div class="ar-lays">${AR_LAYOUTS.map(l => `<button class="mi-btn seg-btn${o.layout === l.id ? ' on' : ''}" data-ard="set" data-k="layout" data-v="${l.id}" title="${esc(l.hint)}">${esc(l.label)}</button>`).join('')}</div>
          <div class="f-hint">${esc(lay.hint)}.</div>
          <label class="f-check"><input type="checkbox" data-ard="reverse"${o.reverse ? ' checked' : ''}> Reverse <span class="f-hint inline">${esc(arReverseText(o.layout))}</span></label></div></div>
        ${arWideHtml(s, o.wide, true)}
        <div class="pr-row"><span class="mi-label">Fill</span><div class="seg" role="group">${seg('fill', 'front', 'Front to back', cvIsSeat(s) ? 'Front rows full first' : 'The front rows get any extra people')}${seg('fill', 'back', 'Back to front', cvIsSeat(s) ? 'Back rows full first' : 'The back rows get any extra people')}</div></div>
        <div class="pr-row"><span class="mi-label">Then</span><div>
          <label class="f-check"><input type="checkbox" data-ard="height"${o.height ? ' checked' : ''}> Height Order <span class="f-hint inline">shortest in front, within each part</span></label>
          ${arHas(s, 'stagger') ? `<label class="f-check"><input type="checkbox" data-ard="stagger"${o.stagger ? ' checked' : ''}> Stagger <span class="f-hint inline">every other row half a space over</span></label>` : ''}</div></div>
      </div>
      <div class="ar-counts">${arPeople(M.length)} to place: S ${c.S} · A ${c.A} · T ${c.T} · B ${c.B}${c.other ? ` · other ${c.other}` : ''}</div>
      ${op.length ? `<div class="f-hint">${esc(op.join(', '))} ${op.length === 1 ? 'doesn’t' : 'don’t'} start with S, A, T or B, so ${op.length === 1 ? 'it goes' : 'they go'} at the end${o.layout === 'quartets' ? ', with the leftovers' : o.layout === 'safront' ? ', at the back' : ''} (on the ${o.reverse ? 'left' : 'right'}).</div>` : ''}
      ${o.who === 'all' && already() ? `<div class="f-warn">${arPeople(already())} already ${cvIsFloor(s) ? 'on stage' : 'placed'} move too. Undo (Ctrl+Z) puts them back.</div>` : ''}
      <div class="modal-btns"><button class="mi-btn" data-ard="cancel">Cancel</button><button class="mi-btn mi-btn-go" data-ard="ok" style="padding:9px 18px"${M.length ? '' : ' disabled'}>Arrange</button></div>`;
  }, {
    click: (ev, d) => {
      const b = ev.target.closest('[data-ard]');
      if (!b) return;
      const a = b.dataset.ard;
      if (a === 'set') { o[b.dataset.k] = b.dataset.v; d.draw(); }
      else if (arWideClick(b, o.wide, s)) d.draw();
      else if (a === 'cancel') d.close();
      else if (a === 'ok') d.ok();
    },
    change: (ev, d) => { const a = ev.target.dataset.ard; if (['reverse', 'height', 'stagger'].includes(a)) { o[a] = !!ev.target.checked; d.draw(); } },
    input: ev => { arWideInput(ev, o.wide); },
    ok: d => {
      if (!counts().M.length) return;
      d.close();
      const keep = arNormalize(o);
      if (JSON.stringify(keep) !== JSON.stringify(ens.autoArrange)) { ens.autoArrange = keep; markDirty(); }
      arAutoRun(s, keep);
    }
  });
}
function arReverseText(layout) {
  return 'the mirror image: ' + ({ satb: 'B, T, A, S', stba: 'A, B, T, S', sbta: 'A, T, B, S', safront: 'A left of S, B left of T', quartets: 'each quartet B, T, A, S' }[layout] || '');
}

// ── A small window (the canvas prompt overlay) ────────────────────────
function arOpenDlg(render, h) {
  const ov = document.getElementById('cvPromptOverlay'), body = document.getElementById('cvPromptBody');
  const d = {
    draw: () => {
      const f = document.activeElement && body.contains(document.activeElement) ? document.activeElement.dataset.ard : null;
      body.innerHTML = render();
      const keep = f && body.querySelector(`[data-ard="${f}"]`);
      (keep || body.querySelector('.mi-btn-go') || body.querySelector('[data-ard="cancel"]') || body).focus();
    },
    close: () => { ov.classList.remove('open'); body.classList.remove('ar-dlg'); body.onclick = body.onchange = body.oninput = body.onkeydown = null; },
    ok: () => { if (h.ok) h.ok(d); }
  };
  body.classList.add('ar-dlg');
  body.innerHTML = render();
  ov.classList.add('open');
  body.onclick = ev => { if (h.click) h.click(ev, d); };
  body.onchange = ev => { if (h.change) h.change(ev, d); };
  body.oninput = ev => { if (h.input) h.input(ev, d); };
  body.onkeydown = ev => {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); d.close(); }
    else if (ev.key === 'Enter' && h.ok && ev.target.tagName !== 'SELECT' && ev.target.tagName !== 'BUTTON') { ev.preventDefault(); d.ok(); }
  };
  setTimeout(() => { const f = body.querySelector('.mi-btn-go') || body.querySelector('[data-ard="cancel"]'); if (f) f.focus(); }, 0);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { arStaggerRows, arLine, arFit, arAutoAssign, arLetter, arNormalize };
}
