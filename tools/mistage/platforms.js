'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: the show choir platform set (Phase 9, MiStage_Blocking_Scope.md §7)
   - Fixed for the whole Ensemble, not per position: ens.platforms.
   - Base set: rows × columns of 4′×8′ platforms, the 8′ side to the audience,
     centred on 0, its front edge `front` feet upstage of the downstage edge.
     Default 4 × 4 (32′ × 16′) at 8″ / 16″ / 24″ / 32″ front to back, 10′ upstage.
   - Add-ons: 2′×4′, 4′×4′, 4′×8′ (the long side to the audience unless turned),
     beside the set (outside) or on top of one row of it. A piece on top adds
     its height to the row's.
   - Stair units: on either side of any row 24″ or higher (answer 12, 22):
     8″ risers, 9″ treads, the platform is the top step, 4′ wide.
   - The Platforms window is the only place the set changes, so a position
     can't move it by mistake.
   Same frame as floor.js: x feet from centre (+ = stage left), y feet from the
   downstage edge (− = upstage). Loaded after floor.js.
   ════════════════════════════════════════════════════════════════════ */

const PL_W = 8, PL_D = 4;                         // a base platform: 8′ across, 4′ deep
const PL_RISE = 8, PL_TREAD = 0.75;               // stairs: 8″ risers, 9″ treads
const PL_STAIR_MIN = 24;                          // stairs beside rows this high or higher
const PL_ROWS_MAX = 6, PL_COLS_MAX = 8;
const PL_ROW_HEIGHTS = [8, 16, 24, 32, 40, 48];   // inches, for a base row
const PL_ADD_HEIGHTS = [8, 16, 24, 32];           // inches, for an add-on
const ADDON_SIZES = {
  '2x4': { w: 4, d: 2, label: '2′×4′' },
  '4x4': { w: 4, d: 4, label: '4′×4′' },
  '4x8': { w: 8, d: 4, label: '4′×8′' }
};
const PL_DEFAULT = { rows: 4, cols: 4, front: 10, heights: [8, 16, 24, 32] };

// ── Model ─────────────────────────────────────────────────────────────
function plRowHeight(prev) { return Math.min(48, (prev || 0) + 8); }
function normalizePlatforms(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const int = (v, lo, hi, dv) => Number.isInteger(+v) && v !== null && v !== '' && +v >= lo && +v <= hi ? +v : dv;
  const rows = int(r.rows, 1, PL_ROWS_MAX, PL_DEFAULT.rows);
  const cols = int(r.cols, 1, PL_COLS_MAX, PL_DEFAULT.cols);
  const front = r.front !== null && r.front !== '' && isFinite(r.front) && +r.front >= 0 ? Math.min(100, Math.round(+r.front * 4) / 4) : PL_DEFAULT.front;
  const hs = Array.isArray(r.heights) ? r.heights : PL_DEFAULT.heights;
  const heights = [];
  for (let k = 0; k < rows; k++) {
    const h = +hs[k];
    heights.push(PL_ROW_HEIGHTS.includes(h) ? h : (PL_DEFAULT.heights[k] || plRowHeight(heights[k - 1])));
  }
  const addons = (Array.isArray(r.addons) ? r.addons : []).filter(a => a && ADDON_SIZES[a.size] && isFinite(a.x) && isFinite(a.y)).slice(0, 60)
    .map(a => ({ id: String(a.id || uid()), size: a.size, turn: !!a.turn, x: Math.round(+a.x * 4) / 4, y: Math.round(+a.y * 4) / 4,
      height: PL_ADD_HEIGHTS.includes(+a.height) ? +a.height : 8 }));
  const seen = new Set();
  const stairs = (Array.isArray(r.stairs) ? r.stairs : []).filter(t => t && Number.isInteger(+t.row) && +t.row >= 0 && +t.row < rows && (t.side === 'L' || t.side === 'R'))
    .map(t => ({ row: +t.row, side: t.side }))
    .filter(t => heights[t.row] >= PL_STAIR_MIN && !seen.has(t.row + t.side) && seen.add(t.row + t.side));
  return { rows, cols, front, heights, addons, stairs };
}
// The Ensemble's set (Show Choir only); made on first use for files saved before Phase 9
function plSet() {
  if (ens.kind !== 'showchoir') return null;
  if (!ens.platforms || !Array.isArray(ens.platforms.heights)) ens.platforms = normalizePlatforms(ens.platforms);
  return ens.platforms;
}

// ── Geometry ──────────────────────────────────────────────────────────
function plBase(P) {
  const H = P.cols * PL_W / 2, Dp = P.rows * PL_D;
  return { H, F: P.front, Dp, x0: -H, x1: H, y0: -P.front - Dp, y1: -P.front };
}
function plDims(a) { const S = ADDON_SIZES[a.size]; return a.turn ? { w: S.d, d: S.w } : { w: S.w, d: S.d }; }
function plRectAt(a, x, y) { const { w, d } = plDims(a); return { x0: x - w / 2, x1: x + w / 2, y0: y - d / 2, y1: y + d / 2, w, d }; }
function plRect(a) { return plRectAt(a, a.x, a.y); }
const plHit = (p, q) => p.x0 < q.x1 - 1e-6 && q.x0 < p.x1 - 1e-6 && p.y0 < q.y1 - 1e-6 && q.y0 < p.y1 - 1e-6;
// The row of the base set an add-on stands on, or −1 when it's beside the set
function plTopRow(P, a) {
  const B = plBase(P);
  if (Math.abs(a.x) >= B.H - 1e-6 || a.y <= B.y0 + 1e-6 || a.y >= B.y1 - 1e-6) return -1;
  return Math.max(0, Math.min(P.rows - 1, Math.floor((-a.y - B.F) / PL_D)));
}
// Stairs: risers, treads and where they are drawn
function plStairInfo(h) { const risers = Math.max(1, Math.ceil(h / PL_RISE)); return { risers, treads: risers - 1, run: (risers - 1) * PL_TREAD }; }
function plStairs(P) {
  const B = plBase(P);
  return P.stairs.filter(t => t.row < P.rows && P.heights[t.row] >= PL_STAIR_MIN).map(t => {
    const h = P.heights[t.row], si = plStairInfo(h);
    const y1 = -B.F - t.row * PL_D, y0 = y1 - PL_D;
    const x0 = t.side === 'L' ? B.H : -B.H - si.run, x1 = t.side === 'L' ? B.H + si.run : -B.H;
    return Object.assign({ row: t.row, side: t.side, h, x0, x1, y0, y1 }, si);
  });
}
// How far the set reaches: the number line's span each side (answer 18: the base set, extended by
// add-ons outside it; stairs don't extend it), and the stage it needs
function plSpan(P) {
  const B = plBase(P);
  let L = B.H, R = B.H;
  P.addons.forEach(a => {
    if (plTopRow(P, a) >= 0) return;
    const q = plRect(a);
    if (q.x1 > B.H + 1e-6) L = Math.max(L, q.x1);
    if (q.x0 < -B.H - 1e-6) R = Math.max(R, -q.x0);
  });
  return { L, R };
}
function plNeeds(P) {
  const B = plBase(P);
  let half = B.H, depth = B.F + B.Dp;
  P.addons.forEach(a => { const q = plRect(a); half = Math.max(half, Math.abs(q.x0), Math.abs(q.x1)); depth = Math.max(depth, -q.y0); });
  plStairs(P).forEach(t => { half = Math.max(half, Math.abs(t.x0), Math.abs(t.x1)); });
  return { width: Math.ceil(2 * half * 4 - 1e-6) / 4, depth: Math.ceil(depth * 4 - 1e-6) / 4 };
}
// Add-ons that overlap another add-on on the same level (drawn red in the window)
function plClashes(P) {
  const bad = new Set();
  P.addons.forEach((a, i) => P.addons.forEach((b, j) => {
    if (j <= i || (plTopRow(P, a) >= 0) !== (plTopRow(P, b) >= 0)) return;
    if (plHit(plRect(a), plRect(b))) { bad.add(a.id); bad.add(b.id); }
  }));
  return bad;
}

// Where an add-on goes when it's dropped with its centre at (rx, ry): on a 1′ grid lined up with the
// set; on top of the set when its centre is over it (kept within one row: a turned 4′×8′ is too deep
// and goes beside it), otherwise pushed out flush against the set and its stairs.
function plSettle(P, a, rx, ry) {
  const B = plBase(P), { w, d } = plDims(a);
  let x = Math.round(rx), ly = Math.round(-ry - B.F);              // ly: feet upstage of the set's front edge
  const over = Math.abs(rx) < B.H && -ry > B.F && -ry < B.F + B.Dp;
  if (over && d <= PL_D && w <= 2 * B.H) {
    x = Math.max(-B.H + w / 2, Math.min(B.H - w / 2, x));
    const r = Math.max(0, Math.min(P.rows - 1, Math.floor((-ry - B.F) / PL_D)));
    ly = Math.max(r * PL_D + d / 2, Math.min(r * PL_D + PL_D - d / 2, ly));
    return { x, y: -B.F - ly };
  }
  let y = -B.F - ly;
  const lim = STAGE_MAX / 2 - w / 2;
  x = Math.max(-lim, Math.min(lim, x));
  y = Math.min(-d / 2, Math.max(-STAGE_MAX + d / 2, y));                       // not past the downstage edge
  const obst = [B, ...plStairs(P)];
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    obst.forEach(o => {
      const q = plRectAt(a, x, y);
      if (!plHit(q, o)) return;
      const opts = [[-(q.x1 - o.x0), 0], [o.x1 - q.x0, 0], [0, -(q.y1 - o.y0)], [0, o.y1 - q.y0]]
        .filter(([, dy]) => y + dy + d / 2 <= 1e-6)                                 // stays on stage
        .sort((p, q2) => Math.abs(p[0] + p[1]) - Math.abs(q2[0] + q2[1]));
      if (!opts.length) return;
      x += opts[0][0]; y += opts[0][1]; moved = true;
    });
    if (!moved) break;
  }
  return { x: Math.round(x * 4) / 4, y: Math.round(y * 4) / 4 };
}
// Before the base set grows or shrinks by dH each side (columns) or dD at the back (rows): add-ons
// beside it move with its edge, so they stay against it
function plShiftOut(P, dH, dD) {
  const B = plBase(P);
  P.addons.forEach(a => {
    if (plTopRow(P, a) >= 0) return;
    const q = plRect(a);
    if (q.x0 >= B.x1 - 1e-6) a.x += dH;
    else if (q.x1 <= B.x0 + 1e-6) a.x -= dH;
    if (q.y1 <= B.y0 + 1e-6) a.y -= dD;
  });
}
function plSettleAll(P) {
  P.addons.forEach(a => { const p = plSettle(P, a, a.x, a.y); a.x = p.x; a.y = p.y; });
  P.stairs = P.stairs.filter(t => t.row < P.rows && P.heights[t.row] >= PL_STAIR_MIN);
}
// A new add-on: beside the set, front row first, stage left then stage right, clear of the others
function plNewSpot(P, a) {
  const B = plBase(P), { w, d } = plDims(a);
  const taken = (x, y) => { const q = plRectAt(a, x, y); return P.addons.some(o => plTopRow(P, o) < 0 && plHit(q, plRect(o))) || plStairs(P).some(t => plHit(q, t)); };
  for (let out = 0; out < 6; out++) for (let r = 0; r < Math.max(1, Math.floor(B.Dp / d)); r++) for (const side of [1, -1]) {
    const x = side * (B.H + w / 2 + out * w), y = -B.F - r * d - d / 2;
    if (!taken(x, y)) return { x, y };
  }
  return { x: B.H + w / 2, y: -B.F - d / 2 };
}

// ── Where a performer stands, in words (floor.js flWhere) ─────────────
function plOnWhat(P, x, y) {
  if (!P) return '';
  const inR = q => x >= q.x0 - 1e-6 && x <= q.x1 + 1e-6 && y >= q.y0 - 1e-6 && y <= q.y1 + 1e-6;
  const B = plBase(P);
  const top = P.addons.filter(a => plTopRow(P, a) >= 0 && inR(plRect(a)));
  if (top.length) { const a = top[top.length - 1], r = plTopRow(P, a); return `on a ${ADDON_SIZES[a.size].label} on Row ${r + 1} (${P.heights[r] + a.height}″)`; }
  const side = P.addons.filter(a => plTopRow(P, a) < 0 && inR(plRect(a)));
  if (side.length) { const a = side[side.length - 1]; return `on a ${ADDON_SIZES[a.size].label} add-on (${a.height}″)`; }
  if (inR(B)) {
    const r = Math.max(0, Math.min(P.rows - 1, Math.floor((-y - B.F) / PL_D)));
    const c = Math.max(0, Math.min(P.cols - 1, Math.floor((x + B.H) / PL_W)));
    return `on Row ${r + 1}, platform ${c + 1} (${P.heights[r]}″)`;
  }
  const st = plStairs(P).find(inR);
  if (st) return `on the ${st.side === 'L' ? 'stage left' : 'stage right'} stairs to Row ${st.row + 1}`;
  return '';
}

// ── Drawing (the beat's floor, and the Platforms window) ──────────────
function plFill(h) {
  const t = Math.max(0, Math.min(1, h / 56));
  const mix = (a, b) => Math.round(a + (b - a) * t);
  return `rgb(${mix(243, 196)},${mix(239, 186)},${mix(228, 160)})`;
}
// opts: { edit: true (the window: add-ons can be picked up), sel: addon id, bad: Set of ids }
function plDrawSvg(P, flip, opts) {
  opts = opts || {};
  const B = plBase(P);
  const up = flip ? ' rotate(180)' : '';
  const hLbl = (x, y, txt, cls) => `<text class="pl-h${cls ? ' ' + cls : ''}" transform="translate(${f2(x)} ${f2(y)})${up}">${txt}</text>`;
  let out = '<g class="pl-set">';
  // Stairs first (under the set's outline), treads every 9″ and an arrow pointing up the stairs, to the set
  plStairs(P).forEach(t => {
    out += `<g class="pl-stair-g"><title>Stairs to Row ${t.row + 1} (${t.h}″), ${t.side === 'L' ? 'stage left' : 'stage right'}: ${t.risers} risers, ${t.treads} tread${t.treads === 1 ? '' : 's'}</title>
      <rect class="pl-stair" x="${f2(t.x0)}" y="${f2(t.y0)}" width="${f2(t.x1 - t.x0)}" height="${f2(PL_D)}"/>`;
    for (let k = 1; k < t.treads; k++) { const x = t.side === 'L' ? t.x1 - k * PL_TREAD : t.x0 + k * PL_TREAD; out += `<line class="pl-tread" x1="${f2(x)}" y1="${f2(t.y0)}" x2="${f2(x)}" y2="${f2(t.y1)}"/>`; }
    const ym = (t.y0 + t.y1) / 2, xa = t.side === 'L' ? t.x1 - 0.2 : t.x0 + 0.2, xb = t.side === 'L' ? t.x0 + 0.25 : t.x1 - 0.25, s = t.side === 'L' ? 1 : -1;
    out += `<path class="pl-arrow" d="M ${f2(xa)} ${f2(ym)} H ${f2(xb)} M ${f2(xb + s * 0.3)} ${f2(ym - 0.28)} L ${f2(xb)} ${f2(ym)} L ${f2(xb + s * 0.3)} ${f2(ym + 0.28)}"/></g>`;
  });
  // The base set: platform 1 at stage right (the left in Director View)
  for (let r = 0; r < P.rows; r++) for (let c = 0; c < P.cols; c++) {
    const x0 = -B.H + c * PL_W, y0 = -B.F - (r + 1) * PL_D, h = P.heights[r];
    out += `<g><title>Row ${r + 1}, platform ${c + 1} · ${h}″</title><rect class="pl-plat" x="${f2(x0)}" y="${f2(y0)}" width="${PL_W}" height="${PL_D}" style="fill:${plFill(h)}"/></g>`;
    out += hLbl(x0 + 0.55, y0 + PL_D - 0.4, `${h}″`);
  }
  out += `<rect class="pl-outline" x="${f2(B.x0)}" y="${f2(B.y0)}" width="${f2(2 * B.H)}" height="${f2(B.Dp)}"/>`;
  // Add-ons: beside the set first, then those on top (heavier outline)
  const order = P.addons.slice().sort((a, b) => (plTopRow(P, a) >= 0) - (plTopRow(P, b) >= 0));
  order.forEach(a => {
    const q = plRect(a), r = plTopRow(P, a), top = r >= 0, h = top ? P.heights[r] + a.height : a.height;
    const cls = `pl-add${top ? ' top' : ''}${opts.sel === a.id ? ' sel' : ''}${opts.bad && opts.bad.has(a.id) ? ' bad' : ''}`;
    out += `<g class="${cls}"${opts.edit ? ` data-pa="${esc(a.id)}"` : ''}><title>${ADDON_SIZES[a.size].label} add-on ${top ? `on Row ${r + 1}: ${P.heights[r]}″ + ${a.height}″ = ${h}″` : `beside the set: ${h}″`}</title>
      <rect x="${f2(q.x0)}" y="${f2(q.y0)}" width="${f2(q.w)}" height="${f2(q.d)}" style="fill:${plFill(h)}"/></g>`;
    out += hLbl(q.x0 + 0.55, q.y1 - 0.4, `${h}″`, top ? 'top' : '');
  });
  return out + '</g>';
}
function plSummary(P) {
  const n = P.addons.length, k = P.stairs.length;
  return `Platforms: ${P.rows} × ${P.cols}${n ? ` · ${n} add-on${n === 1 ? '' : 's'}` : ''}${k ? ` · ${k} stair unit${k === 1 ? '' : 's'}` : ''}`;
}

// ── The Platforms window ──────────────────────────────────────────────
const plOverlay = document.getElementById('plOverlay');
const plBody = document.getElementById('plBody');
let plD = null;            // { P: draft, sel: addon id, past: [], future: [], drag }
function plIsOpen() { return plOverlay.classList.contains('open'); }
function platOpen() {
  const P = plSet();
  if (!P) return;
  plD = { P: JSON.parse(JSON.stringify(P)), sel: null, past: [], future: [], drag: null };
  plRender();
  plOverlay.classList.add('open');
}
function plClose() { plOverlay.classList.remove('open'); plD = null; }
function plEdit(fn) {
  plD.past.push(JSON.stringify(plD.P));
  if (plD.past.length > 100) plD.past.shift();
  plD.future = [];
  fn(plD.P);
  plSettleAll(plD.P);
  plRender();
}
function plUndo(redo) {
  const from = redo ? plD.future : plD.past, to = redo ? plD.past : plD.future;
  if (!from.length) return;
  to.push(JSON.stringify(plD.P));
  plD.P = JSON.parse(from.pop());
  if (!plD.P.addons.some(a => a.id === plD.sel)) plD.sel = null;
  plRender();
}
// The stage as it will be after OK: made bigger if the set needs it
function plStageFor(P) {
  const st = flStage(), need = plNeeds(P);
  return Object.assign({}, st, { width: Math.min(STAGE_MAX, Math.max(st.width, need.width)), depth: Math.min(STAGE_MAX, Math.max(st.depth, need.depth)) });
}
function plGeomFor(P) {
  const st = plStageFor(P);
  return { st, W: st.width, D: st.depth, Ww: st.wingWidth, P, marks: nlMarks(st, P) };
}
function plDrawWindow() {
  const svg = document.getElementById('plSvg');
  if (!svg || !plD) return;
  const P = plD.P, g = plGeomFor(P);
  const x0 = -g.W / 2 - g.Ww - 1, x1 = g.W / 2 + g.Ww + 1, y0 = -g.D - 2.2, y1 = 3.2;
  svg.setAttribute('viewBox', `${f2(x0)} ${f2(y0)} ${f2(x1 - x0)} ${f2(y1 - y0)}`);
  svg.innerHTML = `<defs><pattern id="plGridMinor" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M 1 0 L 0 0 0 1" class="grid-minor"/></pattern>
      <pattern id="plGridMajor" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M 4 0 L 0 0 0 4" class="grid-major"/></pattern></defs>
    <rect class="cv-bg" x="${f2(x0)}" y="${f2(y0)}" width="${f2(x1 - x0)}" height="${f2(y1 - y0)}"/>
    <g id="plWorld"><rect x="${f2(x0)}" y="${f2(y0)}" width="${f2(x1 - x0)}" height="${f2(y1 - y0)}" fill="url(#plGridMinor)"/>
      <rect x="${f2(x0)}" y="${f2(y0)}" width="${f2(x1 - x0)}" height="${f2(y1 - y0)}" fill="url(#plGridMajor)"/>
      ${flDrawBase(null, Object.assign({}, g, { plOpts: { edit: true, sel: plD.sel, bad: plClashes(P) } }), false)}
      <text class="aud" transform="translate(0 2.4)" style="font-size:1px">AUDIENCE</text></g>`;
}
function plRender() {
  const P = plD.P, B = plBase(P), st = flStage(), g = plStageFor(P);
  const a = P.addons.find(x => x.id === plD.sel) || null;
  const row = (label, html) => `<div class="pl-row"><span class="mi-label">${label}</span><div class="pl-ctl">${html}</div></div>`;
  const pm = (key, n, lo, hi, word) => `<div class="rs-units"><button class="mi-btn" data-pl="${key}-"${n <= lo ? ' disabled' : ''}>−</button><span>${n} ${word}${n === 1 ? '' : 's'}</span><button class="mi-btn" data-pl="${key}+"${n >= hi ? ' disabled' : ''}>+</button></div>`;
  const has = (r, side) => P.stairs.some(t => t.row === r && t.side === side);
  const rows = P.heights.map((h, r) => `<div class="pl-hrow"><span class="pl-rn">Row ${r + 1}</span>
      <select class="mi-select" data-pl="height" data-row="${r}">${PL_ROW_HEIGHTS.map(v => `<option value="${v}"${v === h ? ' selected' : ''}>${v}″</option>`).join('')}</select>
      ${['R', 'L'].map(side => `<label class="f-check pl-st${h < PL_STAIR_MIN ? ' off' : ''}" title="${h < PL_STAIR_MIN ? `Stairs go beside rows ${PL_STAIR_MIN}″ or higher` : `${plStairInfo(h).risers} risers, ${plStairInfo(h).treads} treads, ${fmtFtIn(plStairInfo(h).run)} out from the set`}"><input type="checkbox" data-pl="stair" data-row="${r}" data-side="${side}"${has(r, side) ? ' checked' : ''}${h < PL_STAIR_MIN ? ' disabled' : ''}> Stairs ${side === 'L' ? 'SL' : 'SR'}</label>`).join('')}</div>`).reverse().join('');
  let selHtml = '<div class="f-hint">Click an add-on on the drawing to change it.</div>';
  if (a) {
    const r = plTopRow(P, a);
    selHtml = `<div class="pl-selt">${esc(ADDON_SIZES[a.size].label)} add-on · ${r >= 0 ? `on Row ${r + 1} (${P.heights[r]}″ + ${a.height}″ = ${P.heights[r] + a.height}″)` : `beside the set (${a.height}″)`}</div>
      <div class="pl-selc"><span class="mi-label">Height</span><select class="mi-select" data-pl="aheight">${PL_ADD_HEIGHTS.map(v => `<option value="${v}"${v === a.height ? ' selected' : ''}>${v}″</option>`).join('')}</select>
        ${a.size !== '4x4' ? '<button class="mi-btn" data-pl="turn" title="Turn it 90° (R)">Turn 90°</button>' : ''}
        <button class="mi-btn mi-btn-red" data-pl="del" title="Delete">Delete</button></div>`;
  }
  const grow = g.width > st.width || g.depth > st.depth;
  const bad = plClashes(P).size;
  plBody.innerHTML = `
    <div class="pl-side mi-scroll">
      <div class="modal-title">Platforms</div>
      <div class="modal-sub">The platform set for every position of every song in this ${esc(fileNoun().toLowerCase())}. It changes only here.</div>
      <div class="pl-sec">Base set · 4′×8′ platforms, the 8′ side to the audience</div>
      ${row('Rows', pm('rows', P.rows, 1, PL_ROWS_MAX, 'row'))}
      ${row('Across', pm('cols', P.cols, 1, PL_COLS_MAX, 'platform'))}
      ${row('Front edge', `<input class="mi-input pl-front" type="number" data-pl="front" value="${f2(P.front)}" min="0" max="100" step="0.5"><span class="fl-u">feet upstage</span>`)}
      <div class="f-hint">${f2(2 * B.H)}′ wide × ${f2(B.Dp)}′ deep, centered on 0.</div>
      <div class="pl-sec">Heights, back to front</div>
      <div class="pl-hrows">${rows}</div>
      <div class="pl-sec">Add-ons</div>
      <div class="pl-adds">${Object.keys(ADDON_SIZES).map(k => `<button class="mi-btn" data-pl="add" data-size="${k}">+ ${ADDON_SIZES[k].label}</button>`).join('')}</div>
      <div class="f-hint">Drag one beside the set, or onto a row to stack it there. It snaps to the set's edges and to a 1′ grid.</div>
      <div class="pl-selbox">${selHtml}</div>
      ${bad ? '<div class="pl-warn">Red add-ons overlap each other.</div>' : ''}
      ${grow ? `<div class="pl-warn">The stage will be made ${g.width > st.width ? `${f2(g.width)}′ wide` : ''}${g.width > st.width && g.depth > st.depth ? ' and ' : ''}${g.depth > st.depth ? `${f2(g.depth)}′ deep` : ''} to hold the platforms.</div>` : ''}
      <div class="modal-btns"><button class="mi-btn" id="plCancel">Cancel</button><button class="mi-btn mi-btn-go" id="plOk" style="padding:9px 18px">OK</button></div>
    </div>
    <div class="pl-draw">
      <div class="pl-tb"><span class="mi-label">Director View</span><span class="pl-tb-fill"></span>
        <button class="mi-btn" data-pl="undo" title="Undo (Ctrl+Z)"${plD.past.length ? '' : ' disabled'}>↶</button><button class="mi-btn" data-pl="redo" title="Redo (Ctrl+Y)"${plD.future.length ? '' : ' disabled'}>↷</button></div>
      <svg id="plSvg" class="cv pl-svg" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet"></svg>
    </div>`;
  plDrawWindow();
}

plBody.addEventListener('click', e => {
  if (!plD) return;
  if (e.target.id === 'plCancel') { plClose(); return; }
  if (e.target.id === 'plOk') { plApply(); return; }
  const b = e.target.closest('button[data-pl]');
  if (!b || b.disabled) return;
  const k = b.dataset.pl;
  const a = plD.P.addons.find(x => x.id === plD.sel);
  if (k === 'undo') return plUndo(false);
  if (k === 'redo') return plUndo(true);
  if (k === 'rows+') return plEdit(P => { if (P.rows < PL_ROWS_MAX) { plShiftOut(P, 0, PL_D); P.rows++; P.heights.push(plRowHeight(P.heights[P.heights.length - 1])); } });
  if (k === 'rows-') return plEdit(P => { if (P.rows > 1) { plShiftOut(P, 0, -PL_D); P.rows--; P.heights.pop(); } });
  if (k === 'cols+') return plEdit(P => { if (P.cols < PL_COLS_MAX) { plShiftOut(P, PL_W / 2, 0); P.cols++; } });
  if (k === 'cols-') return plEdit(P => { if (P.cols > 1) { plShiftOut(P, -PL_W / 2, 0); P.cols--; } });
  if (k === 'add') {
    const n = { id: uid(), size: ADDON_SIZES[b.dataset.size] ? b.dataset.size : '4x8', turn: false, x: 0, y: 0, height: 8 };
    plD.sel = n.id;
    return plEdit(P => { const p = plNewSpot(P, n); n.x = p.x; n.y = p.y; P.addons.push(n); });
  }
  if (k === 'turn' && a) return plTurn(a);
  if (k === 'del' && a) { plD.sel = null; return plEdit(P => { P.addons = P.addons.filter(x => x.id !== a.id); }); }
});
function plTurn(a) {
  plEdit(P => { const x = P.addons.find(o => o.id === a.id); if (!x) return; x.turn = !x.turn; const p = plSettle(P, x, x.x, x.y); x.x = p.x; x.y = p.y; });
}
plBody.addEventListener('change', e => {
  if (!plD) return;
  const el = e.target, k = el.dataset && el.dataset.pl;
  if (k === 'height') { const r = +el.dataset.row, v = +el.value; return plEdit(P => { if (PL_ROW_HEIGHTS.includes(v)) P.heights[r] = v; }); }
  if (k === 'stair') {
    const r = +el.dataset.row, side = el.dataset.side, on = el.checked;
    return plEdit(P => { P.stairs = P.stairs.filter(t => !(t.row === r && t.side === side)); if (on) P.stairs.push({ row: r, side }); });
  }
  if (k === 'aheight') { const v = +el.value; return plEdit(P => { const x = P.addons.find(o => o.id === plD.sel); if (x && PL_ADD_HEIGHTS.includes(v)) x.height = v; }); }
  if (k === 'front') {
    let v = parseFloat(el.value);
    if (!isFinite(v) || v < 0) v = 0;
    v = Math.min(100, Math.round(v * 4) / 4);
    if (v === plD.P.front) { el.value = f2(v); return; }
    const old = plD.P.front;
    // The add-ons move with the set
    return plEdit(P => { P.front = v; P.addons.forEach(x => { x.y -= v - old; }); });
  }
});
plBody.addEventListener('keydown', e => {
  if (e.target.dataset && e.target.dataset.pl === 'front' && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); e.target.blur(); }
});

// Dragging an add-on in the window
function plWorldPt(e) {
  const w = document.getElementById('plWorld');
  const svg = document.getElementById('plSvg');
  const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  return pt.matrixTransform(w.getScreenCTM().inverse());
}
plBody.addEventListener('pointerdown', e => {
  if (!plD || e.button !== 0 || !e.target.closest('#plSvg')) return;
  const ga = e.target.closest('[data-pa]');
  const svg = document.getElementById('plSvg');
  if (!ga) { if (plD.sel) { plD.sel = null; plRender(); } return; }
  e.preventDefault();
  const a = plD.P.addons.find(x => x.id === ga.dataset.pa);
  if (!a) return;
  const w = plWorldPt(e);
  plD.drag = { id: a.id, pid: e.pointerId, ox: a.x - w.x, oy: a.y - w.y, sx: e.clientX, sy: e.clientY, moved: false, before: JSON.stringify(plD.P), x0: a.x, y0: a.y };
  if (plD.sel !== a.id) { plD.sel = a.id; plRender(); }
  const s2 = document.getElementById('plSvg') || svg;
  try { s2.setPointerCapture(e.pointerId); } catch (_) {}
});
plBody.addEventListener('pointermove', e => {
  const d = plD && plD.drag;
  if (!d || e.pointerId !== d.pid) return;
  if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 3) return;
  d.moved = true;
  const a = plD.P.addons.find(x => x.id === d.id);
  if (!a) return;
  const w = plWorldPt(e);
  const p = plSettle(plD.P, a, w.x + d.ox, w.y + d.oy);
  if (p.x === a.x && p.y === a.y) return;
  a.x = p.x; a.y = p.y;
  plDrawWindow();
});
function plDragEnd(e) {
  const d = plD && plD.drag;
  if (!d || e.pointerId !== d.pid) return;
  plD.drag = null;
  const a = plD.P.addons.find(x => x.id === d.id);
  if (!d.moved || !a || (a.x === d.x0 && a.y === d.y0)) { if (d.moved) plDrawWindow(); return; }
  plD.past.push(d.before);
  plD.future = [];
  plRender();                                   // the selected add-on's words (beside or on top) and the stage note
}
plBody.addEventListener('pointerup', plDragEnd);
plBody.addEventListener('pointercancel', plDragEnd);

// OK: one undoable change in the beat showing (the stage grows if the set needs it)
function plApply() {
  const P = normalizePlatforms(plD.P);
  plSettleAll(P);
  const cur = plSet();
  plClose();
  if (JSON.stringify(P) === JSON.stringify(cur)) return;
  const st = flStage(), need = plNeeds(P);
  const grow = need.width > st.width || need.depth > st.depth;
  const apply = () => {
    ens.platforms = P;
    st.width = Math.min(STAGE_MAX, Math.max(st.width, need.width));
    st.depth = Math.min(STAGE_MAX, Math.max(st.depth, need.depth));
  };
  const s = flCur();
  if (s) { cvChange(s, apply); cvView.vb = null; renderSetupCard(); }
  else { apply(); markDirty(); renderSetupCard(); }
  if (grow) toast(`The stage is now ${f2(st.width)}′ × ${f2(st.depth)}′ to hold the platforms.`, 'ok');
}

// Keys while the window is open (from blocking.js blkKeydown)
function platKeydown(e) {
  if (!plIsOpen()) return false;
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (e.key === 'Escape') { e.preventDefault(); plClose(); return true; }
  if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); plUndo(false); return true; }
  if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); plUndo(true); return true; }
  if (isField(e.target)) return true;
  if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); plApply(); return true; }
  const a = plD && plD.P.addons.find(x => x.id === plD.sel);
  if (!a) return true;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); plD.sel = null; plEdit(P => { P.addons = P.addons.filter(x => x.id !== a.id); }); return true; }
  if (k === 'r' && !ctrl) { e.preventDefault(); if (a.size !== '4x4') plTurn(a); return true; }
  const mv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (mv) {
    e.preventDefault();
    plEdit(P => { const x = P.addons.find(o => o.id === a.id); const p = plSettle(P, x, x.x + mv[0] * (e.shiftKey ? 4 : 1), x.y + mv[1] * (e.shiftKey ? 4 : 1)); x.x = p.x; x.y = p.y; });
  }
  return true;
}

// ── Buttons that open it: the position's tools row and the Ensemble card ─
function platEnsRowHtml() {
  const P = plSet();
  if (!P) return '';
  return `<div class="f-row"><span class="mi-label">Platforms</span><div class="f-static">${esc(plSummary(P).replace(/^Platforms: /, ''))}
    <button class="mi-btn pl-open" data-plat="open" title="The platform set for the whole ${esc(fileNoun().toLowerCase())}">Platforms…</button></div></div>`;
}
setupCardEl.addEventListener('click', e => {
  const b = e.target.closest('[data-plat="open"]');
  if (b) platOpen();
});

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { normalizePlatforms, plBase, plSettle, plSpan, plNeeds, plStairs, plTopRow, plOnWhat };
}
