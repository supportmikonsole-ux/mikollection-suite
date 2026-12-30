'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: seating charts (Phase 4)
   - Rows of chairs, each row with its own chair count (Mike, 2026-10-24).
   - Aisles can go between any two chairs. An aisle is stored as a position
     across the front row (feet from the centre line; 0 = centre aisle) and
     runs through every row: straight up the room, or along the radius
     when the rows are curved, so it lines up from front to back.
   - Straight or Curved rows (Gentle / Medium / Deep). Curved rows arc
     around a point in front of the front row, where the director stands.
   - Chairs are filled from the centre out, so a row is always centred;
     a chair that would land in an aisle moves to its far side.
   - Chairs 24" apart, rows 3' apart (fixed, Mike 2026-10-24).
   - A place is stored as { row, seat }: row 0 = front, seat 0 = the left
     end in Director View. One person per chair. Changing aisles or the
     curve never moves anyone to a different chair.
   - Initials in the circles, or a Names view: first name + last initial
     under every chair, for taking roll.
   Uses canvas.js (the drawing, tray, drag, undo, markers, views) and is
   loaded after it. Everything is in feet.
   ════════════════════════════════════════════════════════════════════ */

const SEAT_PITCHES = { '20': 20 / 12, '22': 22 / 12, '24': 2, '26': 26 / 12, '28': 28 / 12, '30': 2.5 };   // chair centre to centre
const ROW_GAPS = { '30': 2.5, '36': 3, '42': 3.5, '48': 4 };                                               // row to row
const SEAT_CURVES = { none: 0, gentle: 60, medium: 90, deep: 120 };       // degrees the front row spans
const AISLE_W = 3;                                                       // 3' aisles
const CHAIR_W = 1.5, CHAIR_D = 1.5;                                      // a chair seat as drawn (18")
const MAX_ROWS = 12, MAX_SEATS = 40;

// ── Layout model ──────────────────────────────────────────────────────
function stDefault() {
  return { v: 1, kind: 'seating', rows: [10, 10, 10, 10], aisles: [0], pitch: '24', gap: '36', curve: 'none', names: false, markers: [] };
}
function stNormalize(raw) {
  const L = raw && typeof raw === 'object' && raw.v === 1 && raw.kind === 'seating' ? raw : null;
  if (!L) return null;
  const rows = (Array.isArray(L.rows) ? L.rows : []).slice(0, MAX_ROWS)
    .map(n => Math.max(1, Math.min(MAX_SEATS, Math.round(+n) || 1)));
  const aisles = [...new Set((Array.isArray(L.aisles) ? L.aisles : []).filter(x => isFinite(x) && Math.abs(x) < 200).map(x => Math.round(+x * 1000) / 1000))].sort((a, b) => a - b);
  return {
    v: 1, kind: 'seating',
    rows: rows.length ? rows : stDefault().rows,
    aisles,
    // Fixed at 24" chair to chair and 3' row to row (Mike, 2026-10-24: no spacing settings)
    pitch: '24',
    gap: '36',
    curve: SEAT_CURVES[L.curve] != null ? L.curve : 'none',
    names: !!L.names,
    markers: (Array.isArray(L.markers) ? L.markers : []).filter(m => m && MARKER_TYPES[m.type] && isFinite(m.x) && isFinite(m.y))
      .map(m => ({ id: String(m.id || uid()), type: m.type, x: +m.x, y: +m.y, rot: isFinite(m.rot) ? ((+m.rot % 360) + 360) % 360 : 0, text: String(m.text || '') }))
  };
}
// A seating setup always has a usable layout; a new one gets 4 rows of 10, a centre aisle and the director in front
function stEnsure(s) {
  if (s.layout && cvChecked.has(s.layout)) return s.layout;
  const L = stNormalize(s.layout);
  if (L) { s.layout = L; cvChecked.add(L); stDropBad(s); return L; }
  s.layout = stDefault();
  cvChecked.add(s.layout);
  s.layout.markers.push({ id: uid(), type: 'director', x: 0, y: 5, rot: 0, text: '' });
  stDropBad(s);
  return s.layout;
}
// Places that don't fit (no such chair, or two people on one chair) go back to Not placed
function stDropBad(s) {
  const g = stGeom(s.layout);
  const taken = new Set();
  s.placements = s.placements.filter(p => {
    if (!stValid(g, p)) return false;
    const k = p.row + ':' + p.seat;
    if (taken.has(k)) return false;
    taken.add(k);
    return true;
  });
}

// ── Geometry ──────────────────────────────────────────────────────────
// Seat positions along one row (s = feet along the row from its centre),
// filled from the centre out and pushed past any aisle band
function stRowSlots(n, P, bands) {
  const hit = (s) => bands.find(b => s + P / 2 > b.lo + 1e-6 && s - P / 2 < b.hi - 1e-6);
  const centreAisle = bands.some(b => b.lo < 0 && b.hi > 0);
  const out = [];
  let right, left, sR, sL;
  if (n % 2 === 1 && !centreAisle) { out.push(0); right = left = (n - 1) / 2; sR = P; sL = -P; }
  else { right = Math.ceil(n / 2); left = Math.floor(n / 2); sR = P / 2; sL = -P / 2; }
  for (let i = 0; i < right; i++) {
    let b; while ((b = hit(sR))) sR = b.hi + P / 2;
    out.push(sR); sR += P;
  }
  for (let i = 0; i < left; i++) {
    let b; while ((b = hit(sL))) sL = b.lo - P / 2;
    out.push(sL); sL -= P;
  }
  return out.sort((a, b) => a - b);
}

function stGeom(L) {
  const P = SEAT_PITCHES[L.pitch] || 2, G = ROW_GAPS[L.gap] || 3;
  const span = (SEAT_CURVES[L.curve] || 0) * Math.PI / 180;
  // Straight bands first (front-row coordinates); the front row's width sets the curve's radius
  const flatBands = L.aisles.map(x => ({ lo: x - AISLE_W / 2, hi: x + AISLE_W / 2, x }));
  const front = stRowSlots(L.rows[0], P, flatBands);
  const W1 = front[front.length - 1] - front[0] + P;
  const R1 = span ? Math.max(6, W1 / span) : 0;
  const rows = L.rows.map((n, k) => {
    const Rk = R1 + k * G;
    // An aisle keeps its angle from the centre point, so it runs along the radius
    const bands = span ? L.aisles.map(x => { const c = x / R1 * Rk; return { lo: c - AISLE_W / 2, hi: c + AISLE_W / 2, x }; }) : flatBands;
    const slots = stRowSlots(n, P, bands);
    const at = sv => span ? { x: Rk * Math.sin(sv / Rk), y: R1 - Rk * Math.cos(sv / Rk), rot: sv / Rk * 180 / Math.PI }
                          : { x: sv, y: -k * G, rot: 0 };
    return { n, R: Rk, bands, slots, at, seats: slots.map(sv => Object.assign({ s: sv }, at(sv))) };
  });
  // Extent: every chair (with room for its back) and the row labels at the left
  const pts = [];
  rows.forEach(r => {
    r.seats.forEach(p => { pts.push({ x: p.x - 1, y: p.y - 1.1 }, { x: p.x + 1, y: p.y + 0.9 }); });
    const lab = r.at(r.slots[0] - P * 0.5 - 1.2);
    pts.push({ x: lab.x - 1, y: lab.y });
  });
  const bbox = { minX: Math.min(...pts.map(p => p.x)), maxX: Math.max(...pts.map(p => p.x)), minY: Math.min(...pts.map(p => p.y)), maxY: Math.max(...pts.map(p => p.y)) };
  return { rows, P, G, R1, span, bbox };
}
function stValid(g, pl) { return Number.isInteger(pl.row) && Number.isInteger(pl.seat) && pl.row >= 0 && pl.row < g.rows.length && pl.seat >= 0 && pl.seat < g.rows[pl.row].n; }
function stPoint(g, pl) { return stValid(g, pl) ? g.rows[pl.row].seats[pl.seat] : null; }
function stOccupant(s, row, seat, notId) { return s.placements.find(p => p.row === row && p.seat === seat && p.memberId !== notId) || null; }

// The chair nearest a point: { row, seat } or null when nothing is close.
// From the Not placed list, a drop on someone finds the nearest empty chair instead.
function stSnap(s, g, pt, mid, fromTray) {
  let best = null;
  g.rows.forEach((r, k) => r.seats.forEach((p, i) => {
    const d = Math.hypot(p.x - pt.x, p.y - pt.y);
    if (fromTray && stOccupant(s, k, i, mid)) return;
    if (!best || d < best.d) best = { d, row: k, seat: i };
  }));
  const reach = fromTray ? 3 : g.P * 0.9;
  return best && best.d <= Math.max(reach, 1.2) ? { row: best.row, seat: best.seat } : null;
}
// Sit someone down; on a taken chair the two swap (or the other goes back to Not placed if this one came from the list)
function stPlace(s, mid, place) {
  const mine = s.placements.find(p => p.memberId === mid);
  const other = stOccupant(s, place.row, place.seat, mid);
  if (other) {
    if (mine) { other.row = mine.row; other.seat = mine.seat; }
    else s.placements = s.placements.filter(p => p !== other);
  }
  if (mine) { mine.row = place.row; mine.seat = place.seat; delete mine.unit; delete mine.step; delete mine.u; }
  else s.placements.push({ memberId: mid, row: place.row, seat: place.seat });
}

// ── Drawing ───────────────────────────────────────────────────────────
// Short name for the Names view: "Jane Q." (the whole last name when two members would read the same)
function stShortNames() {
  const short = m => `${m.first || ''}${m.last ? ' ' + m.last[0] + '.' : ''}`.trim() || fullName(m) || '?';
  const count = new Map();
  ens.members.forEach(m => { const k = short(m).toLowerCase(); count.set(k, (count.get(k) || 0) + 1); });
  const out = new Map();
  ens.members.forEach(m => out.set(m.id, count.get(short(m).toLowerCase()) > 1 ? (fullName(m) || short(m)) : short(m)));
  return out;
}

function stDrawBase(s, g, flip) {
  const L = s.layout;
  const up = flip ? ' rotate(180)' : '';
  let out = '';
  g.rows.forEach((r, k) => {
    r.seats.forEach((p, i) => {
      out += `<g class="chair" data-chair="${k}:${i}" transform="translate(${f2(p.x)} ${f2(p.y)}) rotate(${f2(p.rot)})">
        <title>Row ${k + 1}, seat ${i + 1}</title>
        <rect class="chair-seat" x="${f2(-CHAIR_W / 2)}" y="${f2(-CHAIR_D / 2)}" width="${CHAIR_W}" height="${CHAIR_D}" rx="0.18"/>
        <rect class="chair-back" x="${f2(-CHAIR_W / 2)}" y="${f2(-CHAIR_D / 2 - 0.22)}" width="${CHAIR_W}" height="0.22" rx="0.08"/></g>`;
    });
    const lab = r.at(r.slots[0] - g.P * 0.5 - 1.1);
    out += `<text class="row-lbl" transform="translate(${f2(lab.x)} ${f2(lab.y)})${up}">ROW ${k + 1}</text>`;
  });
  return out;
}
// Names under the chairs (Names view), drawn above the circles.
// full (print): first name over last name, for a roll sheet; activeOnly leaves inactive members off
function stNamesSvg(s, g, flip, full, activeOnly) {
  if (!s.layout.names && !full) return '';
  const names = stShortNames();
  const dy = flip ? -1 : 1;
  return s.placements.map(pl => {
    const p = stPoint(g, pl), m = memberById(pl.memberId);
    if (!p || !m || (activeOnly && !m.active)) return '';
    if (full) {
      const line = (t, y) => `<text class="pc-name full" transform="translate(${f2(p.x)} ${f2(p.y + dy * y)})${flip ? ' rotate(180)' : ''}"${t.length > 10 ? ` textLength="${f2(g.P * 0.98)}" lengthAdjust="spacingAndGlyphs"` : ''}>${esc(t)}</text>`;
      const y0 = flip ? 1.25 : 1.0;                                    // Performers' View: clear of the chair back
      return line(m.first || '', y0) + (m.last ? line(m.last, y0 + 0.4) : '');
    }
    const t = names.get(m.id) || '';
    const fit = t.length > 9 ? ` textLength="${f2(g.P * 0.98)}" lengthAdjust="spacingAndGlyphs"` : '';
    return `<text class="pc-name${m.active ? '' : ' gone'}" transform="translate(${f2(p.x)} ${f2(p.y + dy * (flip ? 1.22 : 1.02))})${flip ? ' rotate(180)' : ''}"${fit}>${esc(t)}</text>`;
  }).join('');
}

// ── Toolbar ───────────────────────────────────────────────────────────
function stToolsHtml(p, s) {
  const L = s.layout;
  const total = L.rows.reduce((a, b) => a + b, 0);
  const aisleSel = !L.aisles.length ? 'none' : L.aisles.length === 1 && Math.abs(L.aisles[0]) < 1e-6 ? 'centre' : 'custom';
  // A short toolbar (Mike, 2026-10-24): rows, chairs and aisles in one window, names as a checkbox
  const shape = L.curve === 'none' ? 'straight' : `${L.curve} curve`;
  const aisles = aisleSel === 'none' ? 'no aisles' : aisleSel === 'centre' ? 'centre aisle' : `${L.aisles.length} aisle${L.aisles.length === 1 ? '' : 's'}`;
  return `
      <button class="mi-btn" data-st="seatdlg" title="Rows, chairs in each row, straight or curved, aisles">Seating: ${L.rows.length} row${L.rows.length === 1 ? '' : 's'}, ${total} chairs, ${esc(shape)}, ${esc(aisles)}</button>
      <select class="mi-select" data-cv="add" title="Add to the drawing">
        ${cvAddOptions()}</select>
      <div class="fl-chks"><label class="fl-chk" title="First name and last initial under every chair, for taking roll"><input type="checkbox" data-st="names"${s.layout.names ? ' checked' : ''}>Names under chairs</label></div>
      ${typeof arToolsBtnHtml === 'function' ? arToolsBtnHtml(s) : ''}
      <div class="tb-fill"></div>
      <button class="mi-btn" data-cv="all" title="Copy these rows, aisles, pianos, musicians' chairs and labels to every other seating chart in ${esc(p.name)} (not who sits where)">Use for All in ${esc(p.name)}</button>`;
}
function stViewHtml(s) {
  return `<div class="seg" role="group" title="What goes in each chair"><button class="mi-btn seg-btn${!s.layout.names ? ' on' : ''}" data-st="names" data-v="0" title="Initials in the circles">Initials</button><button class="mi-btn seg-btn${s.layout.names ? ' on' : ''}" data-st="names" data-v="1" title="First name and last initial under every chair, for taking roll">Names</button></div>`;
}

// Changes that could take chairs away go through cvLayoutChange (asks first)
setupCardEl.addEventListener('click', e => {
  const s = curCanvasSetup();
  const b = e.target.closest('[data-st]');
  if (!s || s.layoutType !== 'seating' || !b || b.tagName === 'SELECT') return;
  const a = b.dataset.st;
  if (a === 'rows+') cvLayoutChange(s, L => { L.rows.push(L.rows[L.rows.length - 1]); }, 'Add a row');
  else if (a === 'rows-') cvLayoutChange(s, L => { L.rows.pop(); }, 'Remove the back row');
  else if (a === 'straight') { if (s.layout.curve !== 'none') cvLayoutChange(s, L => { L.curve = 'none'; }, 'Straight rows'); }
  else if (a === 'curved') { if (s.layout.curve === 'none') cvLayoutChange(s, L => { L.curve = 'gentle'; }, 'Curved rows'); }
  else if (a === 'rowsdlg') stRowsDialog(s);
  else if (a === 'seatdlg') stSeatDialog(s);
});
setupCardEl.addEventListener('change', e => {
  const s = curCanvasSetup();
  const el = e.target.closest('[data-st]');
  if (!s || s.layoutType !== 'seating' || !el) return;
  const a = el.dataset.st;
  if (a === 'names') { const on = !!el.checked; if (on !== s.layout.names) cvChange(s, () => { s.layout.names = on; }); return; }
  if (a === 'curve') cvLayoutChange(s, L => { L.curve = SEAT_CURVES[el.value] ? el.value : 'gentle'; }, 'Change the curve');
  else if (a === 'aisles') cvLayoutChange(s, L => { L.aisles = el.value === 'centre' ? [0] : []; }, el.value === 'centre' ? 'Centre aisle' : 'No aisles');
});

// ── Seating window: rows, curve, aisles, and the chairs in each row ───
function stSeatDialog(s) {
  const ov = document.getElementById('cvPromptOverlay');
  const body = document.getElementById('cvPromptBody');
  const d = JSON.parse(JSON.stringify(s.layout));
  const clamp = v => Math.max(1, Math.min(MAX_SEATS, Math.round(+v) || 1));
  const aisleSel = () => !d.aisles.length ? 'none' : d.aisles.length === 1 && Math.abs(d.aisles[0]) < 1e-6 ? 'centre' : 'custom';
  const draw = () => {
    const total = d.rows.reduce((a, b) => a + b, 0);
    body.innerHTML = `<div class="modal-title">Seating</div>
      <div class="modal-sub">Chairs 24″ apart, rows 3′ apart. Row 1 is the front row; fewer chairs takes them off the right end (Director View). Right-click a chair on the drawing for an aisle anywhere.</div>
      <div style="margin-top:10px">
        <div class="pr-row"><span class="mi-label">Rows</span><div class="seg" role="group">
          <button class="mi-btn seg-btn${d.curve === 'none' ? ' on' : ''}" data-sd="straight">Straight</button>
          ${['gentle', 'medium', 'deep'].map(c => `<button class="mi-btn seg-btn${d.curve === c ? ' on' : ''}" data-sd="curve" data-v="${c}">${c[0].toUpperCase() + c.slice(1)} curve</button>`).join('')}</div></div>
        <div class="pr-row"><span class="mi-label">Aisles</span><select class="mi-select" data-sd="aisles">
          <option value="none"${aisleSel() === 'none' ? ' selected' : ''}>No aisles</option>
          <option value="centre"${aisleSel() === 'centre' ? ' selected' : ''}>Centre aisle</option>
          ${aisleSel() === 'custom' ? `<option value="custom" selected>${d.aisles.length} aisle${d.aisles.length === 1 ? '' : 's'} (as set on the drawing)</option>` : ''}</select></div>
      </div>
      <div class="mi-label" style="margin-top:8px">Chairs in each row · ${total} in all</div>
      <div class="st-rows mi-scroll">${d.rows.map((n, k) => `<div class="st-row"><span class="mi-label">Row ${k + 1}</span>
        <button class="mi-btn" data-rd="-" data-k="${k}"${n <= 1 ? ' disabled' : ''}>−</button>
        <input class="mi-input st-n" data-rk="${k}" type="number" min="1" max="${MAX_SEATS}" value="${n}">
        <button class="mi-btn" data-rd="+" data-k="${k}"${n >= MAX_SEATS ? ' disabled' : ''}>+</button></div>`).join('')}</div>
      <div class="st-row st-all"><span class="mi-label">Rows</span><button class="mi-btn" data-sd="rows-"${d.rows.length <= 1 ? ' disabled' : ''}>− Back row</button><button class="mi-btn" data-sd="rows+"${d.rows.length >= MAX_ROWS ? ' disabled' : ''}>+ Row at the back</button></div>
      <div class="st-row st-all"><span class="mi-label">All rows</span><input class="mi-input st-n" id="stAllN" type="number" min="1" max="${MAX_SEATS}" placeholder="—"><button class="mi-btn" id="stAllGo">Set All</button></div>
      <div class="modal-btns"><button class="mi-btn" id="cvPromptCancel">Cancel</button><button class="mi-btn mi-btn-go" id="cvPromptOk" style="padding:9px 18px">OK</button></div>`;
  };
  draw();
  ov.classList.add('open');
  const done = ok => {
    ov.classList.remove('open');
    body.onclick = body.oninput = body.onchange = body.onkeydown = null;
    if (!ok || JSON.stringify(d) === JSON.stringify(s.layout)) return;
    cvLayoutChange(s, L => { L.rows = d.rows.slice(); L.curve = d.curve; L.aisles = d.aisles.slice(); }, 'Change the seating');
  };
  body.onclick = ev => {
    const t = ev.target;
    if (t.id === 'cvPromptOk') return done(true);
    if (t.id === 'cvPromptCancel') return done(false);
    if (t.id === 'stAllGo') { const v = document.getElementById('stAllN').value; if (v !== '') { d.rows.fill(clamp(v)); draw(); } return; }
    const r = t.closest('[data-rd]');
    if (r) { const k = +r.dataset.k; d.rows[k] = clamp(d.rows[k] + (r.dataset.rd === '+' ? 1 : -1)); draw(); return; }
    const b = t.closest('button[data-sd]');
    if (!b) return;
    const a = b.dataset.sd;
    if (a === 'straight') d.curve = 'none';
    else if (a === 'curve') d.curve = SEAT_CURVES[b.dataset.v] ? b.dataset.v : 'gentle';
    else if (a === 'rows+' && d.rows.length < MAX_ROWS) d.rows.push(d.rows[d.rows.length - 1]);
    else if (a === 'rows-' && d.rows.length > 1) d.rows.pop();
    draw();
  };
  body.oninput = ev => { const k = ev.target.dataset.rk; if (k != null && ev.target.value !== '') d.rows[+k] = clamp(ev.target.value); };
  body.onchange = ev => { if (ev.target.dataset.sd === 'aisles' && ev.target.value !== 'custom') { d.aisles = ev.target.value === 'centre' ? [0] : []; } };
  body.onkeydown = ev => {
    if (ev.key === 'Enter' && ev.target.tagName !== 'SELECT') { ev.preventDefault(); if (ev.target.id === 'stAllN') document.getElementById('stAllGo').click(); else done(true); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); done(false); }
  };
  setTimeout(() => { const f = body.querySelector('#cvPromptOk'); if (f) f.focus(); }, 0);
}

// ── Chairs in each row: a small window ────────────────────────────────
function stRowsDialog(s) {
  const ov = document.getElementById('cvPromptOverlay');
  const body = document.getElementById('cvPromptBody');
  const rows = s.layout.rows.slice();
  const draw = () => {
    body.innerHTML = `<div class="modal-title">Chairs in Each Row</div>
      <div class="modal-sub">Row 1 is the front row. Fewer chairs takes them off the right end (Director View).</div>
      <div class="st-rows mi-scroll">${rows.map((n, k) => `<div class="st-row"><span class="mi-label">Row ${k + 1}</span>
        <button class="mi-btn" data-rd="-" data-k="${k}"${n <= 1 ? ' disabled' : ''}>−</button>
        <input class="mi-input st-n" data-rk="${k}" type="number" min="1" max="${MAX_SEATS}" value="${n}">
        <button class="mi-btn" data-rd="+" data-k="${k}"${n >= MAX_SEATS ? ' disabled' : ''}>+</button></div>`).join('')}</div>
      <div class="st-row st-all"><span class="mi-label">All rows</span><input class="mi-input st-n" id="stAllN" type="number" min="1" max="${MAX_SEATS}" placeholder="—"><button class="mi-btn" id="stAllGo">Set All</button></div>
      <div class="modal-btns"><button class="mi-btn" id="cvPromptCancel">Cancel</button><button class="mi-btn mi-btn-go" id="cvPromptOk" style="padding:9px 18px">OK</button></div>`;
  };
  const clamp = v => Math.max(1, Math.min(MAX_SEATS, Math.round(+v) || 1));
  draw();
  ov.classList.add('open');
  const done = ok => {
    ov.classList.remove('open');
    body.onclick = body.oninput = body.onkeydown = null;
    if (!ok || rows.every((n, k) => n === s.layout.rows[k])) return;
    cvLayoutChange(s, L => { L.rows = rows.slice(); }, 'Change the chairs in each row');
  };
  body.onclick = ev => {
    const t = ev.target;
    if (t.id === 'cvPromptOk') return done(true);
    if (t.id === 'cvPromptCancel') return done(false);
    if (t.id === 'stAllGo') { const v = document.getElementById('stAllN').value; if (v !== '') { rows.fill(clamp(v)); draw(); } return; }
    const b = t.closest('[data-rd]');
    if (b) { const k = +b.dataset.k; rows[k] = clamp(rows[k] + (b.dataset.rd === '+' ? 1 : -1)); draw(); }
  };
  body.oninput = ev => { const k = ev.target.dataset.rk; if (k != null && ev.target.value !== '') rows[+k] = clamp(ev.target.value); };
  body.onkeydown = ev => {
    if (ev.key === 'Enter') { ev.preventDefault(); if (ev.target.id === 'stAllN') document.getElementById('stAllGo').click(); else done(true); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); done(false); }
  };
  setTimeout(() => { const f = body.querySelector('.st-n'); if (f) { f.focus(); f.select(); } }, 0);
}

// ── Right-click: a chair (also under the circle of whoever sits on it) ─
// The aisle next to a seat on one side (dir -1 left, +1 right): its index in L.aisles, or -1
function stAisleBeside(g, L, row, seat, dir) {
  const r = g.rows[row], sv = r.slots[seat];
  const next = r.slots[seat + dir];
  for (let i = 0; i < r.bands.length; i++) {
    const c = (r.bands[i].lo + r.bands[i].hi) / 2;
    const between = next != null ? (dir > 0 ? c > sv && c < next : c < sv && c > next) : (dir > 0 ? c > sv && c - sv < g.P + AISLE_W : c < sv && sv - c < g.P + AISLE_W);
    if (between) return L.aisles.indexOf(r.bands[i].x);
  }
  return -1;
}
// Where a new aisle goes, in front-row feet: just outside the chair nearer the centre, so that chair stays put
function stNewAisleX(g, row, seat, dir) {
  const r = g.rows[row], a = r.slots[seat], b = r.slots[seat + dir];
  const inner = Math.abs(a) <= Math.abs(b) ? a : b, outer = inner === a ? b : a;
  let c;
  if ((a < 0 && b > 0) || (a > 0 && b < 0)) c = (a + b) / 2;                           // the two chairs either side of the centre: a centre aisle
  else c = inner + Math.sign(outer - inner) * (g.P / 2 + AISLE_W / 2);
  return g.span ? Math.round(c / r.R * g.R1 * 1000) / 1000 : Math.round(c * 1000) / 1000;
}
function stChairItems(s, row, seat) {
  const L = s.layout, g = stGeom(L);
  const r = g.rows[row];
  const lr = s.view === 'singers' ? ['right', 'left'] : ['left', 'right'];      // as seen on screen
  const items = [{ head: `Row ${row + 1} · seat ${seat + 1} of ${r.n}` }];
  items.push(
    { label: `Add a chair to its ${lr[0]}`, disabled: r.n >= MAX_SEATS, run: () => stInsertSeat(s, row, seat) },
    { label: `Add a chair to its ${lr[1]}`, disabled: r.n >= MAX_SEATS, run: () => stInsertSeat(s, row, seat + 1) },
    { label: 'Remove this chair', disabled: r.n <= 1, run: () => stRemoveSeat(s, row, seat) }, '-');
  [-1, 1].forEach(dir => {
    const side = dir < 0 ? lr[0] : lr[1];
    const ai = stAisleBeside(g, L, row, seat, dir);
    if (ai >= 0) items.push({ label: `Remove the aisle to its ${side}`, run: () => cvLayoutChange(s, L2 => { L2.aisles.splice(ai, 1); }, 'Remove the aisle') });
    else if (r.slots[seat + dir] != null) items.push({ label: `Add an aisle to its ${side}`, run: () => { const x = stNewAisleX(g, row, seat, dir); cvLayoutChange(s, L2 => { if (!L2.aisles.some(v => Math.abs(v - x) < 0.5)) { L2.aisles.push(x); L2.aisles.sort((p, q) => p - q); } }, 'Add an aisle'); } });
  });
  items.push('-',
    { label: 'Add a row in front of it', disabled: L.rows.length >= MAX_ROWS, run: () => stInsertRow(s, row) },
    { label: 'Add a row behind it', disabled: L.rows.length >= MAX_ROWS, run: () => stInsertRow(s, row + 1) },
    { label: 'Remove this row', disabled: L.rows.length <= 1, run: () => stRemoveRow(s, row) });
  return items;
}
function stInsertSeat(s, row, at) {
  cvChange(s, () => {
    s.layout.rows[row]++;
    s.placements.forEach(p => { if (p.row === row && p.seat >= at) p.seat++; });
  });
}
async function stRemoveSeat(s, row, at) {
  const on = stOccupant(s, row, at, null);
  if (on) {
    const m = memberById(on.memberId);
    const ok = await ask('Remove this chair?', `${(m && fullName(m)) || 'Someone'} sits on it and goes back to the Not placed list.`,
      [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, cls: 'mi-btn-red' }], false);
    if (!ok) return;
  }
  cvChange(s, () => {
    s.layout.rows[row]--;
    s.placements = s.placements.filter(p => !(p.row === row && p.seat === at));
    s.placements.forEach(p => { if (p.row === row && p.seat > at) p.seat--; });
  });
}
function stInsertRow(s, at) {
  cvChange(s, () => {
    s.layout.rows.splice(at, 0, s.layout.rows[Math.min(at, s.layout.rows.length - 1)]);
    s.placements.forEach(p => { if (p.row >= at) p.row++; });
  });
  cvView.vb = null;
  cvRender(s);
}
async function stRemoveRow(s, at) {
  const on = s.placements.filter(p => p.row === at).length;
  if (on) {
    const ok = await ask(`Remove row ${at + 1}?`, `${on} member${on === 1 ? ' sits' : 's sit'} in it and go${on === 1 ? 'es' : ''} back to the Not placed list.`,
      [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, cls: 'mi-btn-red' }], false);
    if (!ok) return;
  }
  cvChange(s, () => {
    s.layout.rows.splice(at, 1);
    s.placements = s.placements.filter(p => p.row !== at);
    s.placements.forEach(p => { if (p.row > at) p.row--; });
  });
  cvView.vb = null;
  cvRender(s);
}

// ── Keys with a seated member selected ────────────────────────────────
// ← → the next chair along the row, ↑ ↓ the nearest chair in the row behind / in front.
// A taken chair swaps the two.
function stKeydown(e, s, pl) {
  const g = stGeom(s.layout);
  const f = s.view === 'singers' ? -1 : 1;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    const seat = pl.seat + (e.key === 'ArrowRight' ? 1 : -1) * f;
    if (seat >= 0 && seat < g.rows[pl.row].n) cvChange(s, () => stPlace(s, pl.memberId, { row: pl.row, seat }));
    return true;
  }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    const row = pl.row + (e.key === 'ArrowUp' ? 1 : -1) * f;
    if (row < 0 || row >= g.rows.length) return true;
    // Same place across the room: compare in front-row terms so curved rows line up too
    const here = g.rows[pl.row].slots[pl.seat] / (g.span ? g.rows[pl.row].R : 1);
    const r2 = g.rows[row];
    let best = 0;
    r2.slots.forEach((sv, i) => { if (Math.abs(sv / (g.span ? r2.R : 1) - here) < Math.abs(r2.slots[best] / (g.span ? r2.R : 1) - here)) best = i; });
    cvChange(s, () => stPlace(s, pl.memberId, { row, seat: best }));
    return true;
  }
  return false;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { stGeom, stRowSlots, stNormalize, stDefault };
}
