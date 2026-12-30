'use strict';

/* ════════════════════════════════════════════════════════════════════
   mi-labels.js: labels and barcodes for the Mi apps (shared).
   Written for MiKhoral (Phase 2b); MiKostume can use it for garment tags.
   No app globals: everything goes in and comes out as arguments.
   - Code 128 (sets B and C: C for runs of digits, to keep the bars short),
     drawn as SVG in inches: sharp at any size and in a PDF
   - QR codes through vendor/qrcode/qrcode.js (global `qrcode`, loaded first)
   - Label sheets: Avery 5167 / 5160 / 5163 / 5164 layouts, and custom ones
   - A sheet as one printable HTML document (@page = the sheet, margin 0),
     labels placed absolutely, with an alignment nudge and a start label
   ════════════════════════════════════════════════════════════════════ */

const MiLabels = (() => {
  // ── Code 128 ────────────────────────────────────────────────────────
  // Bar / space widths of values 0–105; 106 is Stop (7 elements)
  const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 ' +
    '221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
    '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
    '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
    '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 ' +
    '231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
    '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
    '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
    '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 ' +
    '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
    '114131 311141 411131 211412 211214 211232 2331112').split(' ');
  const START_B = 104, START_C = 105, TO_B = 100, TO_C = 99, STOP = 106;
  const QUIET = 10;                                     // modules of blank each side

  // Only printable ASCII (space to ~) can be put in set B
  function encodable(s) { return typeof s === 'string' && s.length > 0 && /^[\x20-\x7e]+$/.test(s); }

  // Values (start, data, checksum, stop) for the shortest usual encoding
  function values(s) {
    if (!encodable(s)) return null;
    const run = i => { let k = i; while (k < s.length && s.charCodeAt(k) >= 48 && s.charCodeAt(k) <= 57) k++; return k - i; };
    const v = [];
    let set, i = 0;
    const r0 = run(0);
    if (r0 >= 4 || (r0 === s.length && r0 >= 2 && r0 % 2 === 0)) { set = 'C'; v.push(START_C); }
    else { set = 'B'; v.push(START_B); }
    while (i < s.length) {
      if (set === 'C') {
        if (run(i) >= 2) { v.push(Number(s.substr(i, 2))); i += 2; continue; }
        v.push(TO_B); set = 'B'; continue;
      }
      const r = run(i);
      if ((r >= 4 && i + r === s.length) || r >= 6) {
        if (r % 2) { v.push(s.charCodeAt(i) - 32); i++; }      // odd run: one digit in B first
        v.push(TO_C); set = 'C'; continue;
      }
      v.push(s.charCodeAt(i) - 32); i++;
    }
    let sum = v[0];
    for (let k = 1; k < v.length; k++) sum += v[k] * k;
    v.push(sum % 103, STOP);
    return v;
  }
  // { bars:[{ x, w }] in modules, modules } (without the quiet zones)
  function code128(s) {
    const v = values(s);
    if (!v) return null;
    const bars = [];
    let x = 0;
    v.forEach(val => {
      const p = C128[val];
      for (let k = 0; k < p.length; k++) {
        const w = Number(p[k]);
        if (k % 2 === 0) bars.push({ x, w });
        x += w;
      }
    });
    return { bars, modules: x };
  }
  function modulesOf(s) { const c = code128(s); return c ? c.modules : 0; }
  // The bars as SVG, `module` and `height` in inches (no quiet zone drawn: leave it blank around)
  function barcodeSvg(s, module, height) {
    const c = code128(s);
    if (!c) return '';
    const h = 100;
    return `<svg class="mil-bars" xmlns="http://www.w3.org/2000/svg" width="${(c.modules * module).toFixed(4)}in" height="${height.toFixed(4)}in" viewBox="0 0 ${c.modules} ${h}" preserveAspectRatio="none" shape-rendering="crispEdges">` +
      `<path fill="#000" d="${c.bars.map(b => `M${b.x} 0h${b.w}v${h}h-${b.w}z`).join('')}"/></svg>`;
  }

  // ── QR (optional) ───────────────────────────────────────────────────
  function qrReady() { return typeof qrcode === 'function'; }
  function qrSvg(s, size) {
    if (!qrReady() || !s) return '';
    let q;
    try { q = qrcode(0, 'M'); q.addData(String(s)); q.make(); } catch (_) { return ''; }
    const n = q.getModuleCount(), m = 2;               // 2 modules of white round it
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
    const t = n + m * 2;
    return `<svg class="mil-qr" xmlns="http://www.w3.org/2000/svg" width="${size.toFixed(4)}in" height="${size.toFixed(4)}in" viewBox="0 0 ${t} ${t}" shape-rendering="crispEdges"><rect width="${t}" height="${t}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`;
  }

  // ── Sheets (inches) ─────────────────────────────────────────────────
  const SHEETS = [
    { id: 'avery5167', name: '80-up · ½″ × 1¾″', sub: 'Avery 5167 / 8167', pageW: 8.5, pageH: 11, cols: 4, rows: 20, w: 1.75, h: 0.5, top: 0.5, left: 0.3, gapX: 0.3, gapY: 0 },
    { id: 'avery5160', name: '30-up · 1″ × 2⅝″', sub: 'Avery 5160 / 8160', pageW: 8.5, pageH: 11, cols: 3, rows: 10, w: 2.625, h: 1, top: 0.5, left: 0.1875, gapX: 0.125, gapY: 0 },
    { id: 'avery5163', name: '10-up · 2″ × 4″', sub: 'Avery 5163 / 8163', pageW: 8.5, pageH: 11, cols: 2, rows: 5, w: 4, h: 2, top: 0.5, left: 0.15625, gapX: 0.1875, gapY: 0 },
    { id: 'avery5164', name: '6-up · 3⅓″ × 4″', sub: 'Avery 5164 / 8164', pageW: 8.5, pageH: 11, cols: 2, rows: 3, w: 4, h: 10 / 3, top: 0.5, left: 0.15625, gapX: 0.1875, gapY: 0 }
  ];
  const SHEET_KEYS = ['pageW', 'pageH', 'cols', 'rows', 'w', 'h', 'top', 'left', 'gapX', 'gapY'];
  // '1.75', '1 3/4', '3/4', '1¾', '44.5mm' -> inches (null if not a size)
  function parseInches(v) {
    let s = String(v == null ? '' : v).trim().toLowerCase().replace(/["″]|in(ches)?$/g, '').trim();
    const frac = { '¼': 0.25, '½': 0.5, '¾': 0.75, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875, '⅓': 1 / 3, '⅔': 2 / 3 };
    let mm = false;
    if (/mm$/.test(s)) { mm = true; s = s.replace(/mm$/, '').trim(); }
    let n = null, m;
    if ((m = /^(\d+(?:\.\d+)?)?\s*([¼½¾⅛⅜⅝⅞⅓⅔])$/.exec(s))) n = (m[1] ? Number(m[1]) : 0) + frac[m[2]];
    else if ((m = /^(\d+)\s+(\d+)\/(\d+)$/.exec(s))) n = Number(m[1]) + Number(m[2]) / Number(m[3]);
    else if ((m = /^(\d+)\/(\d+)$/.exec(s))) n = Number(m[1]) / Number(m[2]);
    else if (/^\d*\.?\d+$/.test(s)) n = Number(s);
    if (n == null || !isFinite(n)) return null;
    return mm ? n / 25.4 : n;
  }
  function fmtInches(n) { return String(Math.round(n * 10000) / 10000); }
  // A problem with a sheet's measurements, or ''
  function sheetProblem(s) {
    if (!s) return 'No sheet.';
    for (const k of SHEET_KEYS) if (!(typeof s[k] === 'number' && isFinite(s[k]))) return 'Fill in every size.';
    if (s.pageW < 1 || s.pageH < 1 || s.pageW > 20 || s.pageH > 30) return 'The page size isn’t right.';
    if (!(s.cols >= 1 && s.rows >= 1) || s.cols !== Math.floor(s.cols) || s.rows !== Math.floor(s.rows) || s.cols * s.rows > 400) return 'Columns and rows are whole numbers (up to 400 labels a sheet).';
    if (s.w < 0.25 || s.h < 0.25) return 'A label is at least ¼″ each way.';
    if (s.top < 0 || s.left < 0 || s.gapX < 0 || s.gapY < 0) return 'Margins and gaps can’t be less than 0.';
    const eps = 0.02;
    if (s.left + s.cols * s.w + (s.cols - 1) * s.gapX > s.pageW + eps) return 'The labels across are wider than the page.';
    if (s.top + s.rows * s.h + (s.rows - 1) * s.gapY > s.pageH + eps) return 'The labels down are taller than the page.';
    return '';
  }
  // Where label i (0-based, across then down) sits on its page
  function slot(s, i) {
    const per = s.cols * s.rows, k = i % per;
    const col = k % s.cols, row = Math.floor(k / s.cols);
    return { page: Math.floor(i / per), col, row, x: s.left + col * (s.w + s.gapX), y: s.top + row * (s.h + s.gapY) };
  }
  // How much blank there must be each side of the bars inside the label:
  // the gap to the next label counts toward the 10-module quiet zone
  function quietIn(s, module) { return Math.max(0.03, QUIET * module - s.gapX / 2); }
  // The widest module (10 to 15 mil) that fits the bars of `text` into `avail` inches, or 0
  const MOD_MIN = 0.010, MOD_MAX = 0.015;
  function fitModule(text, avail, s) {
    const mods = modulesOf(text);
    if (!mods) return 0;
    for (let m = MOD_MAX; m >= MOD_MIN - 1e-9; m -= 0.0005) {
      if (mods * m + 2 * quietIn(s, m) <= avail + 1e-6) return Math.round(m * 10000) / 10000;
    }
    return 0;
  }
  function needIn(text, s) { const mods = modulesOf(text); return mods ? mods * MOD_MIN + 2 * quietIn(s, MOD_MIN) : 0; }

  // ── The printable document ──────────────────────────────────────────
  // o: { sheet, labels:[html], start (0-based), nudge:{ x, y } (inches), css, grid (test grid: outlines print),
  //      fontsHref, title }
  // On screen (the preview) every position is outlined; positions before `start` are shaded.
  function sheetDocument(o) {
    const s = o.sheet, nx = (o.nudge && o.nudge.x) || 0, ny = (o.nudge && o.nudge.y) || 0;
    const start = Math.max(0, Math.floor(o.start || 0));
    const total = start + o.labels.length;
    const per = s.cols * s.rows;
    const pages = Math.max(1, Math.ceil(total / per));
    const box = (x, y, cls, inner) => `<div class="mil-lb${cls}" style="left:${(x + nx).toFixed(4)}in;top:${(y + ny).toFixed(4)}in">${inner || ''}</div>`;
    let html = '';
    for (let p = 0; p < pages; p++) {
      let cells = '';
      for (let k = 0; k < per; k++) {
        const i = p * per + k;
        const sl = slot(s, i);
        if (i < start) cells += box(sl.x, sl.y, ' skip');
        else if (i < total) cells += box(sl.x, sl.y, ' on', o.labels[i - start]);
        else cells += box(sl.x, sl.y, ' empty');
      }
      html += `<div class="mil-page">${cells}</div>`;
    }
    const css = `
@page { size: ${fmtInches(s.pageW)}in ${fmtInches(s.pageH)}in; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #fff; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.mil-page { position: relative; width: ${fmtInches(s.pageW)}in; height: ${fmtInches(s.pageH)}in; overflow: hidden; page-break-after: always; break-after: page; }
.mil-page:last-child { page-break-after: auto; break-after: auto; }
.mil-lb { position: absolute; width: ${fmtInches(s.w)}in; height: ${fmtInches(s.h)}in; overflow: hidden; }
.mil-lb.skip, .mil-lb.empty { visibility: hidden; }
${o.grid ? '.mil-lb.on { outline: 0.5pt solid #000; outline-offset: -0.25pt; }' : ''}
.mil-bars, .mil-qr { display: block; }
@media screen {
  html, body { background: #5c5c5c; }
  body { padding: 14px; }
  .mil-page { background: #fff; margin: 0 auto 14px; box-shadow: 0 3px 14px rgba(0,0,0,0.45); }
  .mil-lb { outline: 1px dashed #b9b9b9; outline-offset: -1px; }
  .mil-lb.skip, .mil-lb.empty { visibility: visible; }
  .mil-lb.skip { background: repeating-linear-gradient(135deg, #e4e4e4 0 4px, #f6f6f6 4px 8px); }
  ${o.grid ? '.mil-lb.on { outline: 1px solid #000; }' : ''}
}
${o.css || ''}`;
    return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${(o.title || 'Labels').replace(/[<&]/g, '')}</title>${o.fontsHref ? `<link rel="stylesheet" href="${o.fontsHref}">` : ''}<style>${css}</style></head><body>${html}</body></html>`;
  }
  function pagesFor(s, count, start) { return Math.max(1, Math.ceil((Math.max(0, start) + count) / (s.cols * s.rows))); }

  return { encodable, values, code128, modulesOf, barcodeSvg, qrReady, qrSvg, SHEETS, SHEET_KEYS, parseInches, fmtInches,
    sheetProblem, slot, quietIn, fitModule, needIn, MOD_MIN, MOD_MAX, sheetDocument, pagesFor };
})();
