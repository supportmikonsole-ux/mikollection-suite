'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: labels and reports (Phase 2b, MiKhoral_Phase2_Plan.md §5–§6)
   The same window as MiKostume's and MiStage's Print & PDF: choices on
   the left, a live preview on the right, Print… or Save PDF.
   Labels (barcodes and sheets: mi-labels.js):
   - Copy labels (a copy's ID: K000031-14), folder labels (the title's
     ID), box labels (a location, what's in it, and the box's ID)
   - Avery 5167 / 5160 / 5163 / 5164 layouts and custom sheets (kept on
     this computer); start at any label of a part-used sheet; a test grid
     and an alignment nudge, kept per sheet on this computer
   - Code 128 bars never narrower than 10 mil; a label too small for its
     barcode is flagged and not printed
   - After printing, the labels can be marked printed ("not printed yet"
     leaves them out next time; a changed ID warns)
   Reports: still out (by borrower or title), end of term (with a line to
   sign), copy history, inventory. Print, PDF (reports/) and CSV.
   Loaded after scan.js.
   ════════════════════════════════════════════════════════════════════ */

const prtOverlay = document.getElementById('prtOverlay');
const prtBody = document.getElementById('prtBody');
let lb = null;             // the Labels window's state
let rp = null;             // the Reports window's state
let pq = null;             // a program's prints (Phase 3a): Concert Order, Folder List
let fq = null;             // a festival's prints and CSV (Phase 4; festivals.js)
let oq = null;             // an order's or the wish list's print and CSV (Phase 5; orders.js)
function prtOpen() { return prtOverlay.classList.contains('open'); }
function closePrt() { prtOverlay.classList.remove('open'); prtBody.innerHTML = ''; lb = null; rp = null; pq = null; fq = null; oq = null; }
function printKeydown(e, ctrl) {
  if (!prtOpen()) return false;
  if (e.key === 'Escape') {
    e.preventDefault();
    if (lb && lb.edit) { lb.edit = null; lbRender(); } else closePrt();
  } else if (ctrl && e.key.toLowerCase() === 'p') {
    e.preventDefault();
    const pb = document.getElementById('prtPrintBtn');
    if (!pb || pb.disabled) return true;
    if (lb && !lb.edit) lbPrint(false); else if (rp) rpPrint(); else if (pq) pqPrint(); else if (fq) fqPrint(); else if (oq) oqPrint();
  }
  return true;
}

// The titles the list shows (a search or filters), in list order
function shownTitles() {
  const terms = libTerms(searchEl.value);
  return visibleTitles().filter(t => titleMatches(t, terms));
}
function allTitlesInOrder() { return doc.titles.slice().sort(titleCompare); }
function roleText(t, role) {
  const f = fieldByRole(role);
  return f && !isBlank(t.v[f.id]) ? showValue(f.type, t.v[f.id]) : '';
}
function creditText(t) {
  const c = roleText(t, 'composer'), a = roleText(t, 'arranger');
  return [c, a ? 'arr. ' + a : ''].filter(Boolean).join(' · ');
}
// "3, 7-9" -> [3, 7, 8, 9] (null if it can't be read)
function parseNums(s) {
  const out = new Set();
  for (const part of String(s || '').split(/[,;\s]+/).filter(Boolean)) {
    const m = /^#?(\d{1,4})(?:-#?(\d{1,4}))?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
    if (b < a || b - a > 999) return null;
    for (let n = a; n <= b; n++) out.add(n);
  }
  return [...out].sort((x, y) => x - y);
}
async function needSaved(what) {
  if (docPath) return true;
  const ok = await ask('Save the library first?', `The ${what} goes into the library’s reports folder, so the library needs saving first.`,
    [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
  return !!ok && (await saveDoc(false));
}
async function savedAsk(r, detail) {
  const ans = await ask(`Saved ${baseName(r.path)}`, (detail ? detail + '\n' : '') + r.path, [
    { label: 'Close', value: '' }, { label: 'Show in Folder', value: 'reveal' }, { label: 'Open', value: 'open', cls: 'mi-btn-go' }], '');
  if (ans === 'open') bridge.reports.open(r.path);
  else if (ans === 'reveal') bridge.reports.reveal(r.path);
}
function dateStamp() { return isoToday(); }
function fileSafe(s) { return String(s || '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60); }

// The preview: an iframe given the document; resolves when it has loaded
function prtFrame(html, pageW) {
  const frame = document.getElementById('prtFrame');
  if (!frame) return Promise.resolve();
  return new Promise(resolve => {
    frame.onload = () => {
      try {
        const d = frame.contentDocument;
        const st = d.createElement('style');
        st.textContent = `@media screen { html { zoom: ${Math.min(1, (frame.clientWidth - 24) / (pageW * 96 + 40)).toFixed(3)}; } }`;
        d.head.appendChild(st);
      } catch (_) {}
      resolve();
    };
    frame.srcdoc = html;
  });
}
// Print… goes through the main process (a hidden window and the system print dialog):
// printing from the preview frame did nothing (Mike, 2026-12-16). True when it printed.
async function prtPrintDoc(html, labels) {
  let r;
  try { r = await bridge.reports.print(html, labels && typeof labels === 'object' ? labels : !!labels); } catch (err) { r = { ok: false, reason: cleanErr(err) }; }
  if (r && r.ok) return true;
  if (r && r.reason && !/cancel/i.test(r.reason)) toast('Could not print: ' + r.reason, 'err');
  return false;
}

/* ══ Labels ═══════════════════════════════════════════════════════════ */

const LB_KEY = 'mikhoral.labels';
const SHEETS_KEY = 'mikhoral.sheets';
const NUDGE_KEY = 'mikhoral.nudge';
const LB_KINDS = [
  { id: 'copy', label: 'Copy labels', hint: 'a copy’s ID, for each octavo' },
  { id: 'folder', label: 'Folder labels', hint: 'the title’s ID' },
  { id: 'box', label: 'Box labels', hint: 'a location and what’s in it' },
  { id: 'grid', label: 'Test grid', hint: 'outlines, to line up the printer' }
];
const LB_DEFAULT_SHEET = { copy: 'avery5167', folder: 'avery5160', box: 'avery5164', grid: 'avery5167' };
const LB_FONT = `'Barlow Condensed', 'Arial Narrow', sans-serif`;

function lsGet(key, def) { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? def : v; } catch (_) { return def; } }
function lsSet(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (_) {} }
function customSheets() {
  const list = lsGet(SHEETS_KEY, []);
  return Array.isArray(list) ? list.filter(s => s && typeof s.id === 'string' && s.id.startsWith('c-') && !MiLabels.sheetProblem(s)) : [];
}
function allSheets() { return MiLabels.SHEETS.concat(customSheets()); }
function sheetById(id) { return allSheets().find(s => s.id === id) || null; }
function sheetLabel(s) { return s.sub ? `${s.name} (${s.sub})` : `${s.name} (custom)`; }
function nudgeOf(id) { const n = lsGet(NUDGE_KEY, {})[id]; return { x: Number(n && n.x) || 0, y: Number(n && n.y) || 0 }; }
function setNudge(id, n) { const all = lsGet(NUDGE_KEY, {}); all[id] = n; lsSet(NUDGE_KEY, all); }

// t: the title on the card (or null from Utilities)
function openLabels(t, kind) {
  const saved = lsGet(LB_KEY, {});
  const k = kind || (LB_KINDS.some(x => x.id === saved.kind) ? saved.kind : 'copy');
  const one = t || titleById(selectedId);
  lb = {
    kind: k, titleId: one ? one.id : '', scope: t ? 'one' : searching() ? 'shown' : 'all',
    which: 'new', nums: '', start: 1, locs: null, edit: null,
    sheets: Object.assign({}, LB_DEFAULT_SHEET, saved.sheets || {}), qr: Object.assign({ copy: false, folder: false, box: false }, saved.qr || {})
  };
  for (const kk of Object.keys(lb.sheets)) if (!sheetById(lb.sheets[kk])) lb.sheets[kk] = LB_DEFAULT_SHEET[kk];
  if (lb.kind !== 'grid' && lb.kind !== 'box' && !lbItems().length) lb.which = 'all';
  rp = null; pq = null; fq = null; oq = null;
  prtOverlay.classList.add('open');
  lbRender();
}
function lbRemember() { lsSet(LB_KEY, { kind: lb.kind, sheets: lb.sheets, qr: lb.qr }); }
function lbSheet() { return (lb.edit && lb.edit.sheet) || sheetById(lb.sheets[lb.kind]) || MiLabels.SHEETS[0]; }
function lbTitle() { return titleById(lb.titleId); }
function lbScopeTitles() {
  if (lb.scope === 'one') return lbTitle() ? [lbTitle()] : [];
  return lb.scope === 'shown' ? shownTitles() : allTitlesInOrder();
}
// Every location in use, and every box already made (by folded name)
function lbLocations() {
  const f = fieldByRole('location');
  const m = new Map();
  if (f) doc.titles.forEach(t => {
    const v = str(t.v[f.id]).trim();
    if (!v) return;
    const k = fold(v);
    if (!m.has(k)) m.set(k, { key: k, name: v, titles: [] });
    m.get(k).titles.push(t);
  });
  (doc.boxes || []).forEach(b => { const k = fold(b.location); if (!m.has(k)) m.set(k, { key: k, name: b.location, titles: [] }); });
  const list = [...m.values()];
  list.forEach(x => { x.box = (doc.boxes || []).find(b => fold(b.location) === x.key) || null; x.titles.sort((a, b) => fold(titleName(a)).localeCompare(fold(titleName(b)))); });
  return list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}
// Box IDs for the locations, as they will be when printed (provisional ones are made when printing)
function lbBoxIds(locs, make) {
  const out = new Map();
  const used = new Set([...doc.titles.map(t => t.tid).filter(Boolean), ...(doc.boxes || []).map(b => b.id)]);
  let next = doc.nextId;
  locs.forEach(x => {
    if (x.box) { out.set(x.key, x.box.id); return; }
    if (make) {
      const id = newTid(used);
      doc.boxes.push({ id, location: x.name, printed: false });
      x.box = doc.boxes[doc.boxes.length - 1];
      out.set(x.key, id);
      return;
    }
    let id;
    do { id = makeTid(doc.idLetters || 'K', next++); } while (used.has(id));
    used.add(id);
    out.set(x.key, id);
  });
  return out;
}

// What will print: [{ t, c }] copy labels, [t] folder labels, [loc] box labels; with any that can't
function lbItems() {
  if (lb.kind === 'copy') {
    const nums = lb.scope === 'one' && lb.nums.trim() ? parseNums(lb.nums) : null;
    const out = [];
    lbScopeTitles().forEach(t => {
      if (!t.tid || !isNumbered(t)) return;
      t.copies.forEach(c => {
        if (c.status === 'retired') return;
        if (nums) { if (nums.includes(c.n)) out.push({ t, c }); return; }
        if (c.status === 'missing') return;
        if (lb.which === 'new' && c.printed) return;
        out.push({ t, c });
      });
    });
    return out;
  }
  if (lb.kind === 'folder') return lbScopeTitles().filter(t => t.tid && (lb.which === 'all' || !t.tidPrinted));
  if (lb.kind === 'box') {
    const all = lbLocations();
    if (!lb.locs) lb.locs = new Set(all.filter(x => !(x.box && x.box.printed)).map(x => x.key));
    return all.filter(x => lb.locs.has(x.key));
  }
  return [];
}

// ── Drawing one label ──────────────────────────────────────────────────
const PT = 1 / 72;                    // a point in inches
function lineH(pt) { return pt * PT * 1.18; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function padsOf(s) { return { x: clamp(s.w * 0.035, 0.05, 0.12), y: clamp(s.h * 0.06, 0.025, 0.1) }; }
function fz(pt) { return `font-size:${pt.toFixed(2)}pt`; }
// The bars and the ID under them, in a band `bandW` wide; null if the ID won't fit at 10 mil
function barBand(id, bandW, barsH, idPt, s, gapX) {
  const m = MiLabels.fitModule(id, bandW, { gapX });
  if (!m) return null;
  return `<div class="lx-bars" style="height:${barsH.toFixed(4)}in">${MiLabels.barcodeSvg(id, m, barsH)}</div>
    <div class="lx-id" style="${fz(idPt)}">${esc(id)}</div>`;
}
function tooSmall(id, s) { return `<div class="lx-bad">${esc(id)}: too long for this label (needs ${MiLabels.needIn(id, s).toFixed(2)}″ across)</div>`; }

function copyLabelHtml(s, t, c, qr) {
  const p = padsOf(s), id = copyId(t, c.n);
  const qrOn = qr && s.h >= 0.75;
  const qrSize = s.h - 2 * p.y;
  const big = s.h >= 0.75;
  const t1 = big ? clamp(s.h * 10, 8, 14) : 6.5, t3 = big ? clamp(s.h * 7.5, 6.5, 10) : 5.5;
  const barsH = clamp(s.h - 2 * p.y - lineH(t1) - lineH(t3) - 0.02, 0.12, 0.7);
  const bandW = qrOn ? s.w - qrSize - p.x - 0.06 : s.w;
  const band = barBand(id, bandW, barsH, t3, s, qrOn ? 0 : s.gapX);
  if (!band) return { html: tooSmall(id, s), bad: id };
  const org = doc.org.trim();
  const text = `<div class="lx-l1" style="${fz(t1)}"><span class="lx-tt">${esc(titleName(t) || '(untitled)')}</span><span class="lx-nn">#${String(c.n).padStart(2, '0')}</span></div>
    ${band.replace('<div class="lx-id"', `<div class="lx-id lx-row"`).replace(`${esc(id)}</div>`, `<span>${esc(id)}</span>${org ? `<span class="lx-org">${esc(org)}</span>` : ''}</div>`)}`;
  return { html: qrOn
    ? `<div class="lx" style="padding:${p.y}in ${p.x}in"><div class="lx-side">${MiLabels.qrSvg(id, qrSize)}<div class="lx-col">${text}</div></div></div>`
    : `<div class="lx" style="padding:${p.y}in ${p.x}in">${text}</div>` };
}
function folderLabelHtml(s, t, qr) {
  const p = padsOf(s), id = t.tid;
  const k = clamp(s.h, 0.5, 2.2);
  const compact = s.h < 0.75;
  const qrOn = qr && !compact;
  const qrSize = Math.min(s.h - 2 * p.y, s.w * 0.32);
  const tPt = compact ? 6.5 : Math.min(18, 10 * k), sPt = compact ? 0 : Math.min(12, 7.5 * k), iPt = compact ? 5.5 : Math.min(10, 6.5 * k);
  let lines = [{ cls: 'lx-tt lx-big', pt: tPt, text: titleName(t) || '(untitled)' }];
  if (!compact) {
    const sub = creditText(t), meta = [roleText(t, 'voicing'), roleText(t, 'location')].filter(Boolean).join(' · ');
    if (sub) lines.push({ cls: 'lx-sub', pt: sPt, text: sub });
    if (meta) lines.push({ cls: 'lx-sub', pt: sPt, text: meta });
  }
  // Drop the smaller lines until the bars have room
  const room = () => s.h - 2 * p.y - lines.reduce((a, l) => a + lineH(l.pt), 0) - lineH(iPt) - 0.03;
  while (lines.length > 1 && room() < 0.18) lines.pop();
  const barsH = clamp(room(), 0.12, 0.6);
  const bandW = qrOn ? s.w - qrSize - p.x - 0.06 : s.w;
  const band = barBand(id, bandW, barsH, iPt, s, qrOn ? 0 : s.gapX);
  if (!band) return { html: tooSmall(id, s), bad: id };
  const text = lines.map(l => `<div class="${l.cls}" style="${fz(l.pt)}">${esc(l.text)}</div>`).join('') + `<div class="lx-fill"></div>` + band;
  return { html: qrOn
    ? `<div class="lx" style="padding:${p.y}in ${p.x}in"><div class="lx-side">${MiLabels.qrSvg(id, qrSize)}<div class="lx-col">${text}</div></div></div>`
    : `<div class="lx" style="padding:${p.y}in ${p.x}in">${text}</div>` };
}
function boxLabelHtml(s, loc, id, qr) {
  const p = padsOf(s);
  const lPt = clamp(s.h * 7, 10, 26), mPt = clamp(s.h * 3.2, 6.5, 10), iPt = clamp(s.h * 3, 6.5, 10), idPt = clamp(s.h * 2.6, 6, 9);
  const qrOn = qr && s.h >= 1.5;
  const qrSize = qrOn ? Math.min(0.9, s.h * 0.3) : 0;
  const barsH = clamp(s.h * 0.16, 0.2, 0.5);
  const listH = s.h - 2 * p.y - Math.max(lineH(lPt) + lineH(mPt), qrSize) - 0.06 - barsH - lineH(idPt) - 0.04;
  const cols = s.w >= 3 ? 2 : 1;
  const per = Math.max(0, Math.floor(listH / lineH(iPt)));
  const n = loc.titles.length;
  let room = Math.min(12, per * cols);
  let shown = n <= room ? n : Math.max(0, room - 1);
  const items = loc.titles.slice(0, shown).map(t => { const v = roleText(t, 'voicing'); return `<div class="lx-it">${esc(titleName(t) || '(untitled)')}${v ? ` <span class="lx-v">${esc(v)}</span>` : ''}</div>`; });
  if (n > shown) items.push(`<div class="lx-it lx-more">and ${n - shown} more</div>`);
  const band = barBand(id, s.w, barsH, idPt, s, s.gapX);
  if (!band) return { html: tooSmall(id, s), bad: id };
  return { html: `<div class="lx" style="padding:${p.y}in ${p.x}in">
    <div class="lx-boxhead"><div class="lx-col"><div class="lx-tt lx-big" style="${fz(lPt)}">${esc(loc.name)}</div>
      <div class="lx-sub" style="${fz(mPt)}">${esc(plural(n, 'title'))}${doc.org.trim() ? ' · ' + esc(doc.org.trim()) : ''}</div></div>
      ${qrOn ? MiLabels.qrSvg(id, qrSize) : ''}</div>
    <div class="lx-list" style="${fz(iPt)};column-count:${cols};height:${Math.max(0, per * lineH(iPt)).toFixed(4)}in">${items.join('')}</div>
    <div class="lx-fill"></div>${band}</div>` };
}
function gridLabelHtml(s, i, first) {
  const n = nudgeOf(s.id);
  return `<div class="lx-grid"><span class="lx-cross"></span><span class="lx-num">${i + 1}</span>
    ${first ? `<span class="lx-gnote">${esc(s.name)}${s.sub ? ' · ' + esc(s.sub) : ''} · nudge ${nudgeText(n)}</span>` : ''}</div>`;
}
const LX_CSS = `
.lx { position: absolute; inset: 0; display: flex; flex-direction: column; font-family: ${LB_FONT}; line-height: 1.18; color: #000; overflow: hidden; }
.lx-side { display: flex; gap: 0.06in; align-items: center; height: 100%; min-width: 0; }
.lx-side > .mil-qr { flex: none; }
.lx-col { flex: 1; min-width: 0; display: flex; flex-direction: column; height: 100%; }
.lx-l1 { display: flex; gap: 4px; white-space: nowrap; }
.lx-tt { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.lx-big { font-weight: 700; flex: none; }
.lx-nn { flex: none; font-weight: 700; }
.lx-sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #222; }
.lx-fill { flex: 1; min-height: 0; }
.lx-bars { display: flex; justify-content: center; align-items: flex-end; flex: none; margin-top: 0.01in; }
.lx-id { flex: none; text-align: center; white-space: nowrap; letter-spacing: 0.5px; }
.lx-row { display: flex; justify-content: center; gap: 8px; }
.lx-org { color: #444; overflow: hidden; text-overflow: ellipsis; letter-spacing: 0; }
.lx-boxhead { display: flex; gap: 0.08in; align-items: flex-start; flex: none; }
.lx-list { margin-top: 0.05in; column-gap: 0.15in; column-fill: auto; overflow: hidden; flex: none; }
.lx-v { color: #555; font-size: 0.85em; }
.lx-it { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; break-inside: avoid; }
.lx-more { font-style: italic; color: #444; }
.lx-bad { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center; padding: 2px 4px; font: 600 7pt ${LB_FONT}; color: #b00; }
@media print { .lx-bad { display: none; } }
.lx-grid { position: absolute; inset: 0; font: 7pt ${LB_FONT}; }
.lx-cross { position: absolute; left: 50%; top: 50%; width: 0.16in; height: 0.16in; margin: -0.08in 0 0 -0.08in;
  background: linear-gradient(#000, #000) center/0.5pt 100% no-repeat, linear-gradient(#000, #000) center/100% 0.5pt no-repeat; }
.lx-num { position: absolute; left: 3px; top: 1px; }
.lx-gnote { position: absolute; left: 3px; bottom: 1px; right: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }`;
function nudgeText(n) {
  const one = (v, pos, neg) => v ? `${v > 0 ? pos : neg} ${Math.abs(v)}/32″` : '';
  return [one(n.x, '→', '←'), one(n.y, '↓', '↑')].filter(Boolean).join(' ') || 'none';
}

// The labels to draw: { labels:[html], bad:[ids], count }
function lbBuild(forPrint) {
  const s = lbSheet();
  if (lb.edit || lb.kind === 'grid') {
    const per = s.cols * s.rows;
    return { labels: Array.from({ length: per }, (_, i) => gridLabelHtml(s, i, i === 0)), bad: [], count: per, grid: true };
  }
  const qr = !!lb.qr[lb.kind] && MiLabels.qrReady();
  const items = lbItems();
  const out = { labels: [], bad: [], count: items.length };
  const add = r => { out.labels.push(r.html); if (r.bad) out.bad.push(r.bad); };
  if (lb.kind === 'copy') items.forEach(x => add(copyLabelHtml(s, x.t, x.c, qr)));
  else if (lb.kind === 'folder') items.forEach(t => add(folderLabelHtml(s, t, qr)));
  else {
    const ids = lbBoxIds(items, !!forPrint);
    items.forEach(x => add(boxLabelHtml(s, x, ids.get(x.key), qr)));
  }
  return out;
}
function lbDocument(forPrint) {
  const s = lbSheet();
  const b = lbBuild(forPrint);
  const start = b.grid ? 0 : Math.max(0, (lb.start || 1) - 1);
  return { b, html: MiLabels.sheetDocument({ sheet: s, labels: b.labels, start, nudge: lb.edit ? { x: 0, y: 0 } : (() => { const n = nudgeOf(s.id); return { x: n.x / 32, y: n.y / 32 }; })(),
    css: LX_CSS, grid: b.grid, fontsHref: 'mi-fonts.css', title: 'MiKhoral labels' }), start };
}

// ── The window ────────────────────────────────────────────────────────
function lbRender() {
  if (!lb) return;
  if (lb.edit) { lbEditRender(); return; }
  const s = lbSheet();
  const t = lbTitle();
  const radio = k => `<label class="pr-kind"><input type="radio" name="lbKind" value="${k.id}"${lb.kind === k.id ? ' checked' : ''}> ${esc(k.label)} <span>${esc(k.hint)}</span></label>`;
  const shownN = shownTitles().length;
  const scopeSel = `<select class="mi-select" id="lbScope">
      ${t ? `<option value="one"${lb.scope === 'one' ? ' selected' : ''}>This title: ${esc((titleName(t) || '(untitled)').slice(0, 40))}</option>` : ''}
      ${searching() ? `<option value="shown"${lb.scope === 'shown' ? ' selected' : ''}>The ${plural(shownN, 'title')} the list shows</option>` : ''}
      <option value="all"${lb.scope === 'all' ? ' selected' : ''}>Every title (${doc.titles.length})</option></select>`;
  let which = '';
  if (lb.kind === 'copy' || lb.kind === 'folder') {
    const what = lb.kind === 'copy' ? 'copies' : 'folders';
    which = `<div class="prt-sec"><div class="mi-label">Which</div>${scopeSel}
      <label class="f-check"><input type="radio" name="lbWhich" value="new"${lb.which === 'new' ? ' checked' : ''}> Not printed yet</label>
      <label class="f-check"><input type="radio" name="lbWhich" value="all"${lb.which === 'all' ? ' checked' : ''}> All ${what}</label>
      ${lb.kind === 'copy' && lb.scope === 'one' ? `<label class="lb-nums"><span class="mi-label">Copy numbers</span><input class="mi-input" id="lbNums" value="${esc(lb.nums)}" placeholder="all, or 3, 7-9" spellcheck="false"></label>
        <div class="f-hint">Numbers print whether or not they were printed before (a new label for a worn one).</div>` : ''}
      ${lb.kind === 'copy' ? `<div class="f-hint">Retired and missing copies are left out; count-only titles have folder labels only.</div>` : ''}</div>`;
  } else if (lb.kind === 'box') {
    const locs = lbLocations();
    lbItems();
    which = `<div class="prt-sec"><div class="mi-label">Locations</div>
      ${locs.length ? `<div class="lb-locs mi-scroll">${locs.map(x => `<label class="f-check"><input type="checkbox" data-lb-loc="${esc(x.key)}"${lb.locs.has(x.key) ? ' checked' : ''}> ${esc(x.name)} <span class="im-dim">${x.titles.length}${x.box ? ' · ' + esc(x.box.id) + (x.box.printed ? ' · printed' : '') : ''}</span></label>`).join('')}</div>
        <div class="cc-actions"><button class="t-link" data-lb="locall">All</button><button class="t-link" data-lb="locnone">None</button></div>
        <div class="f-hint">Each box gets an ID from the titles’ number series when it is first printed. Scanning it shows what’s in that location.</div>`
      : '<div class="f-hint">No title has a Location yet.</div>'}</div>`;
  }
  const cellH = Math.round(clamp(((128 - (s.cols - 1) * 2) / s.cols) * s.h / s.w, 3, 22));    // the mini sheet's cells keep the labels' shape
  const qrFits = lb.kind === 'copy' || lb.kind === 'folder' ? s.h >= 0.75 : s.h >= 1.5;
  const n = nudgeOf(s.id);
  const custom = s.id.startsWith('c-');
  prtBody.innerHTML = `
    <div class="prt-side">
      <div class="modal-title">Labels</div>
      <div class="modal-sub">${esc(doc.name)}</div>
      <div class="prt-sec"><div class="mi-label">What</div>${LB_KINDS.map(radio).join('')}</div>
      ${which}
      <div class="prt-sec"><div class="mi-label">Sheet</div>
        <select class="mi-select" id="lbSheet">${allSheets().map(x => `<option value="${esc(x.id)}"${x.id === s.id ? ' selected' : ''}>${esc(sheetLabel(x))}</option>`).join('')}</select>
        <div class="cc-actions"><button class="mi-btn sm-btn" data-lb="newsheet" title="Your own sheet or a roll printer: page, rows and columns, label size, margins">New Sheet…</button>
          ${custom ? '<button class="mi-btn sm-btn" data-lb="editsheet">Edit…</button><button class="mi-btn sm-btn" data-lb="delsheet">Delete</button>' : ''}</div></div>
      ${lb.kind === 'grid' ? '' : `<div class="prt-sec"><div class="mi-label">Start at label</div>
        <div class="lb-start"><input class="mi-input" id="lbStart" type="number" min="1" max="${s.cols * s.rows}" value="${lb.start}">
          <span class="f-hint inline">of ${s.cols * s.rows}; or click the sheet</span></div>
        <div class="lb-mini" style="grid-template-columns:repeat(${s.cols}, 1fr)">${Array.from({ length: s.cols * s.rows }, (_, i) =>
          `<button class="lb-cell${i < lb.start - 1 ? ' used' : i === lb.start - 1 ? ' on' : ''}" style="height:${cellH}px" data-lb-start="${i + 1}" title="Start at label ${i + 1}"></button>`).join('')}</div></div>
      <div class="prt-sec"><label class="f-check${qrFits ? '' : ' static'}"><input type="checkbox" id="lbQr"${lb.qr[lb.kind] && qrFits ? ' checked' : ''}${qrFits ? '' : ' disabled'}> Add a QR code</label>
        ${qrFits ? '' : `<div class="f-hint">No room for a QR code on this label (${lb.kind === 'box' ? '1½' : '¾'}″ tall or more).</div>`}</div>`}
      <div class="prt-sec"><div class="mi-label">Line up the printer</div>
        <div class="lb-nudge"><button class="mi-btn sm-btn" data-lb-nudge="-1,0" title="Left 1/32″">←</button><button class="mi-btn sm-btn" data-lb-nudge="1,0" title="Right 1/32″">→</button>
          <button class="mi-btn sm-btn" data-lb-nudge="0,-1" title="Up 1/32″">↑</button><button class="mi-btn sm-btn" data-lb-nudge="0,1" title="Down 1/32″">↓</button>
          <span class="lb-nv">${esc(nudgeText(n))}</span>${n.x || n.y ? '<button class="t-link" data-lb="nudge0">Reset</button>' : ''}</div>
        <div class="f-hint">Print the Test grid on plain paper, hold it over a sheet of labels against the light, and nudge until the outlines match. Kept for this sheet on this computer. Print at actual size (100%), not “fit to page”.</div></div>
      <div class="tb-fill"></div>
      <div class="prt-count" id="prtCount"></div>
      <div class="modal-btns">
        <button class="mi-btn" data-prt="cancel">Cancel</button>
        <button class="mi-btn" data-prt="print" id="prtPrintBtn">Print…</button>
        <button class="mi-btn mi-btn-go" data-prt="pdf" id="prtPdfBtn" style="padding:9px 18px">Save PDF</button>
      </div>
    </div>
    <div class="prt-preview"><iframe id="prtFrame" title="Preview"></iframe></div>`;
  lbRefresh();
}
function lbRefresh() {
  if (!lb) return Promise.resolve();
  const s = lbSheet();
  const d = lbDocument(false);
  const count = document.getElementById('prtCount');
  const bad = [...new Set(d.b.bad)];
  const pages = MiLabels.pagesFor(s, d.b.count, d.start);
  if (count) {
    count.innerHTML = lb.edit ? '' : !d.b.count ? 'Nothing to print.'
      : `${plural(d.b.count, 'label')} · ${plural(pages, 'sheet')}${d.start ? ` · starting at label ${d.start + 1}` : ''}` +
        (bad.length ? `<div class="f-warn">${plural(bad.length, 'ID')} too long for this label at the narrowest bars a scanner reads (10 mil): ${esc(bad.slice(0, 3).join(', '))}${bad.length > 3 ? '…' : ''}. Choose a wider label.</div>` : '');
  }
  const can = d.b.count > 0 && !bad.length;
  const pb = document.getElementById('prtPrintBtn'), qb = document.getElementById('prtPdfBtn');
  if (pb) pb.disabled = !can;
  if (qb) qb.disabled = !can;
  return prtFrame(d.html, s.pageW);
}
prtBody.addEventListener('change', e => {
  const el = e.target;
  if (lb && !lb.edit) {
    if (el.name === 'lbKind') {
      lb.kind = el.value;
      if (lb.kind === 'copy' || lb.kind === 'folder') { lb.which = 'new'; if (!lbItems().length) lb.which = 'all'; }
      lbRemember(); lbRender(); return;
    }
    if (el.id === 'lbScope') { lb.scope = el.value; lbRender(); return; }
    if (el.name === 'lbWhich') { lb.which = el.value; lbRefresh(); return; }
    if (el.id === 'lbSheet') { lb.sheets[lb.kind] = el.value; lb.start = Math.min(lb.start, lbSheet().cols * lbSheet().rows); lbRemember(); lbRender(); return; }
    if (el.id === 'lbQr') { lb.qr[lb.kind] = el.checked; lbRemember(); lbRefresh(); return; }
    if (el.id === 'lbStart') { lbSetStart(el.value); return; }
    if (el.dataset.lbLoc != null) { if (el.checked) lb.locs.add(el.dataset.lbLoc); else lb.locs.delete(el.dataset.lbLoc); lbRefresh(); return; }
  }
  if (lb && lb.edit) lbEditChange(el);
  if (rp) rpChange(el);
  if (pq) pqChange(el);
  if (fq) fqChange(el);
  if (oq) oqChange(el);
});
let lbNumsTimer = 0;
prtBody.addEventListener('input', e => {
  if (lb && !lb.edit && e.target.id === 'lbNums') {
    lb.nums = e.target.value;
    clearTimeout(lbNumsTimer);
    lbNumsTimer = setTimeout(() => { if (lb) { lbRefresh(); const bad = lb.nums.trim() && !parseNums(lb.nums); e.target.classList.toggle('bad', !!bad); } }, 300);
  }
});
function lbSetStart(v) {
  const s = lbSheet();
  lb.start = clamp(Math.floor(Number(v)) || 1, 1, s.cols * s.rows);
  lbRender();
}
prtBody.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (b.dataset.prt === 'cancel') { if (lb && lb.edit) { lb.edit = null; lbRender(); } else closePrt(); return; }
  if (lb && !lb.edit) {
    if (b.dataset.prt === 'print') { lbPrint(false); return; }
    if (b.dataset.prt === 'pdf') { lbPrint(true); return; }
    if (b.dataset.lbStart) { lbSetStart(b.dataset.lbStart); return; }
    if (b.dataset.lbNudge) {
      const s = lbSheet(), n = nudgeOf(s.id), [dx, dy] = b.dataset.lbNudge.split(',').map(Number);
      setNudge(s.id, { x: clamp(n.x + dx, -32, 32), y: clamp(n.y + dy, -32, 32) });
      lbRender(); return;
    }
    const a = b.dataset.lb;
    if (a === 'nudge0') { setNudge(lbSheet().id, { x: 0, y: 0 }); lbRender(); }
    else if (a === 'locall') { lb.locs = new Set(lbLocations().map(x => x.key)); lbRender(); }
    else if (a === 'locnone') { lb.locs = new Set(); lbRender(); }
    else if (a === 'newsheet') lbEditOpen(null);
    else if (a === 'editsheet') lbEditOpen(lbSheet());
    else if (a === 'delsheet') lbDeleteSheet();
    return;
  }
  if (lb && lb.edit) { if (b.dataset.prt === 'savesheet') lbEditSave(); return; }
  if (rp) rpClick(b);
  if (pq) pqClick(b);
  if (fq) fqClick(b);
  if (oq) oqClick(b);
});

async function lbPrint(pdf) {
  if (!lb || lb.edit) return;
  if (pdf && !(await needSaved('PDF'))) return;
  if (!lb) return;
  const kind = lb.kind, s = lbSheet();
  const items = kind === 'grid' ? [] : lbItems();
  if (kind !== 'grid' && !items.length) return;
  const madeBoxes = kind === 'box' && items.some(x => !x.box);
  const d = lbDocument(true);                          // box IDs are made now
  if (madeBoxes) { markDirty(); bumpNextId(); }
  if (d.b.bad.length || (kind !== 'grid' && !d.b.count)) { lbRefresh(); return; }
  if (pdf) {
    const name = kind === 'grid' ? `Test grid - ${fileSafe(s.sub ? s.sub.split(' / ')[0] : s.name)}.pdf`
      : `${LB_KINDS.find(k => k.id === kind).label}${lb.scope === 'one' && kind !== 'box' && lbTitle() ? ' - ' + fileSafe(titleName(lbTitle()) || lbTitle().tid) : ''} ${dateStamp()}.pdf`;
    const btn = document.getElementById('prtPdfBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    let r;
    try { r = await bridge.reports.savePdf(d.html, docPath, name, true); } catch (err) { r = { error: cleanErr(err) }; }
    if (btn) { btn.disabled = false; btn.textContent = 'Save PDF'; }
    if (!r || r.error) { toast((r && r.error) || 'Could not save the PDF.', 'err'); return; }
    if (kind !== 'grid') await lbMarkPrinted(kind, items, d.b.count, true);
    closePrt();
    savedAsk(r, kind === 'grid' ? 'Print it at actual size (100%).' : `${plural(d.b.count, 'label')}. Print it at actual size (100%), not “fit to page”.`);
    return;
  }
  await prtFrame(d.html, s.pageW);                     // the IDs as made
  if (!(await prtPrintDoc(d.html, true))) { if (lb) lbRender(); return; }
  if (kind !== 'grid') await lbMarkPrinted(kind, items, d.b.count, false);
  if (lb) lbRender();
}
async function lbMarkPrinted(kind, items, count, pdf) {
  const ok = await ask(`Mark ${plural(count, 'label')} as printed?`,
    `${pdf ? 'Once the PDF is printed. ' : 'If they printed well. '}“Not printed yet” then leaves them out next time, and changing an ID warns that its labels are on the music.`,
    [{ label: 'Not Yet', value: false }, { label: 'Mark Printed', value: true, cls: 'mi-btn-go' }], false);
  if (!ok) return;
  const touched = new Set();
  if (kind === 'copy') items.forEach(x => { x.c.printed = true; touched.add(x.t); });
  else if (kind === 'folder') items.forEach(t => { t.tidPrinted = true; touched.add(t); });
  else items.forEach(x => { const b = (doc.boxes || []).find(y => fold(y.location) === x.key); if (b) b.printed = true; });
  markDirty();
  if (mode === 'fields') renderFields();
  toast(`${plural(count, 'label')} marked printed.`, 'ok');
}

// ── Custom sheets ─────────────────────────────────────────────────────
const PAGE_SIZES = [{ id: 'letter', name: 'Letter (8½ × 11″)', w: 8.5, h: 11 }, { id: 'a4', name: 'A4 (210 × 297 mm)', w: 8.2677, h: 11.6929 }];
const SHEET_FIELDS = [
  ['cols', 'Columns', 'labels across'], ['rows', 'Rows', 'labels down'],
  ['w', 'Label width', 'inches'], ['h', 'Label height', 'inches'],
  ['top', 'Top margin', 'to the first label'], ['left', 'Left margin', 'to the first label'],
  ['gapX', 'Gap across', 'between labels'], ['gapY', 'Gap down', 'between labels']
];
function lbEditOpen(sheet) {
  const base = sheet || lbSheet();
  const page = PAGE_SIZES.find(p => Math.abs(p.w - base.pageW) < 0.01 && Math.abs(p.h - base.pageH) < 0.01);
  const vals = {};
  MiLabels.SHEET_KEYS.forEach(k => { vals[k] = MiLabels.fmtInches(base[k]); });
  lb.edit = { id: sheet && sheet.id.startsWith('c-') ? sheet.id : '', name: sheet && sheet.id.startsWith('c-') ? sheet.name : '', page: page ? page.id : 'custom', vals, problem: '', sheet: null };
  lbEditApply();
  lbRender();
}
function lbEditApply() {
  const e = lb.edit, s = { id: e.id || 'c-new', name: e.name || 'New sheet' };
  for (const k of MiLabels.SHEET_KEYS) s[k] = k === 'cols' || k === 'rows' ? Number(e.vals[k]) : MiLabels.parseInches(e.vals[k]);
  const page = PAGE_SIZES.find(p => p.id === e.page);
  if (page) { s.pageW = page.w; s.pageH = page.h; }
  e.problem = MiLabels.sheetProblem(s);
  e.sheet = e.problem ? null : s;
}
function lbEditRender() {
  const e = lb.edit;
  const inp = (k, label, hint) => `<label class="lb-ef"><span class="mi-label">${esc(label)}</span><input class="mi-input" data-lbe="${k}" value="${esc(e.vals[k])}" spellcheck="false"><span class="f-hint inline">${esc(hint)}</span></label>`;
  prtBody.innerHTML = `
    <div class="prt-side">
      <div class="modal-title">${e.id ? 'Edit Sheet' : 'New Sheet'}</div>
      <div class="modal-sub">Measure a sheet of labels with a ruler, or copy the sizes from the box. Inches (1.75, 1 3/4) or mm (44.5mm). Kept on this computer.</div>
      <div class="prt-sec"><label class="lb-ef wide"><span class="mi-label">Name</span><input class="mi-input" data-lbe="name" value="${esc(e.name)}" placeholder="e.g. Brady 2″ × 1″ roll" spellcheck="false"></label>
        <label class="lb-ef wide"><span class="mi-label">Page</span><select class="mi-select" data-lbe="page">${PAGE_SIZES.map(p => `<option value="${p.id}"${e.page === p.id ? ' selected' : ''}>${p.name}</option>`).join('')}<option value="custom"${e.page === 'custom' ? ' selected' : ''}>Other size</option></select></label>
        ${e.page === 'custom' ? inp('pageW', 'Page width', 'inches') + inp('pageH', 'Page height', 'inches') : ''}
        ${SHEET_FIELDS.map(([k, l, h]) => inp(k, l, h)).join('')}
        <div class="f-hint">A roll printer that prints one label at a time: 1 column, 1 row, and the page the size of the label.</div></div>
      <div class="tb-fill"></div>
      <div class="prt-count" id="prtCount">${e.problem ? `<span class="warn">${esc(e.problem)}</span>` : 'The preview shows the outlines.'}</div>
      <div class="modal-btns">
        <button class="mi-btn" data-prt="cancel">Cancel</button>
        <button class="mi-btn mi-btn-go" data-prt="savesheet" style="padding:9px 18px"${e.problem ? ' disabled' : ''}>Save Sheet</button>
      </div>
    </div>
    <div class="prt-preview"><iframe id="prtFrame" title="Preview"></iframe></div>`;
  lbEditPreview();
}
function lbEditPreview() {
  const e = lb.edit;
  const s = e.sheet;
  if (!s) { prtFrame('<!DOCTYPE html><html><body style="background:#5c5c5c"></body></html>', 8.5); return; }
  const per = s.cols * s.rows;
  prtFrame(MiLabels.sheetDocument({ sheet: s, labels: Array.from({ length: per }, (_, i) => gridLabelHtml(s, i, false)), start: 0, css: LX_CSS, grid: true, fontsHref: 'mi-fonts.css' }), s.pageW);
}
function lbEditChange(el) {
  const k = el.dataset.lbe;
  if (!k) return;
  const e = lb.edit;
  if (k === 'name') e.name = el.value.trim();
  else if (k === 'page') {
    const cur = PAGE_SIZES.find(p => p.id === e.page);
    if (cur && el.value === 'custom') { e.vals.pageW = MiLabels.fmtInches(cur.w); e.vals.pageH = MiLabels.fmtInches(cur.h); }
    e.page = el.value;
    lbEditApply(); lbEditRender(); return;
  } else e.vals[k] = el.value.trim();
  lbEditApply();
  const c = document.getElementById('prtCount');
  if (c) c.innerHTML = e.problem ? `<span class="warn">${esc(e.problem)}</span>` : 'The preview shows the outlines.';
  const sb = prtBody.querySelector('[data-prt="savesheet"]');
  if (sb) sb.disabled = !!e.problem;
  lbEditPreview();
}
function lbEditSave() {
  const e = lb.edit;
  lbEditApply();
  if (e.problem) return;
  const name = e.name || `${MiLabels.fmtInches(e.sheet.w)}″ × ${MiLabels.fmtInches(e.sheet.h)}″, ${e.sheet.cols * e.sheet.rows}-up`;
  const list = customSheets();
  if (list.some(x => x.id !== e.id && fold(x.name) === fold(name)) || MiLabels.SHEETS.some(x => fold(x.name) === fold(name))) { toast(`There is already a sheet called “${name}”.`, 'err'); return; }
  const s = Object.assign({}, e.sheet, { id: e.id || 'c-' + uid(), name });
  delete s.sub;
  const i = list.findIndex(x => x.id === s.id);
  if (i >= 0) list[i] = s; else list.push(s);
  lsSet(SHEETS_KEY, list);
  lb.sheets[lb.kind] = s.id;
  lb.start = Math.min(lb.start, s.cols * s.rows);
  lb.edit = null;
  lbRemember();
  lbRender();
  toast(`Sheet “${name}” saved on this computer.`, 'ok');
}
async function lbDeleteSheet() {
  const s = lbSheet();
  if (!s.id.startsWith('c-')) return;
  const ok = await ask(`Delete the sheet “${s.name}”?`, 'Only its measurements, on this computer. Labels already printed still scan.',
    [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok || !lb) return;
  lsSet(SHEETS_KEY, customSheets().filter(x => x.id !== s.id));
  for (const k of Object.keys(lb.sheets)) if (lb.sheets[k] === s.id) lb.sheets[k] = LB_DEFAULT_SHEET[k];
  lbRemember();
  lbRender();
}

// A scanned box label: the list narrowed to that location
function showBoxTitles(b) {
  if (mode !== 'lib') setMode('lib');
  const f = fieldByRole('location');
  if (!f) return;
  searchEl.value = '';
  filters = [{ fieldId: f.id, values: [fold(b.location)] }];
  afterFilterChange();
  const n = visibleTitles().length;
  toast(`Box ${b.id}: ${b.location}, ${plural(n, 'title')}.`, 'note');
}

/* ══ Reports ══════════════════════════════════════════════════════════ */

const RP_KEY = 'mikhoral.reports';
const RP_KINDS = [
  { id: 'out', label: 'Still out', hint: 'who has what, due dates' },
  { id: 'term', label: 'End of term', hint: 'everything out and missing, to sign' },
  { id: 'history', label: 'Copy history', hint: 'one title’s copies' },
  { id: 'inventory', label: 'Inventory', hint: 'owned, out, missing' }
];
const ACT_TEXT = { added: 'Added', out: 'Checked out', in: 'Checked in', missing: 'Marked missing', found: 'Found', retired: 'Retired', restored: 'Back in use' };

function openReports(t, kind) {
  const saved = lsGet(RP_KEY, {});
  const one = t || titleById(selectedId);
  rp = {
    kind: kind || (RP_KINDS.some(k => k.id === saved.kind) ? saved.kind : 'out'),
    titleId: one ? one.id : '', who: '*', by: saved.by === 'title' ? 'title' : 'who', overdue: false,
    scope: searching() ? 'shown' : 'all', copyN: ''
  };
  lb = null; pq = null; fq = null; oq = null;
  rpWhoPasses.cache = null;
  prtOverlay.classList.add('open');
  rpRender();
}
function rpRemember() { lsSet(RP_KEY, { kind: rp.kind, by: rp.by }); }

// Borrowers the report is for: '*' everyone, 'outside', or a MiKast group key
function rpWhoPasses(w) {
  if (rp.who === '*') return true;
  if (rp.who === 'outside') return w.kind === 'outside';
  if (!rpWhoPasses.cache || rpWhoPasses.cache.key !== rp.who) {
    rpWhoPasses.cache = { key: rp.who, set: new Set(mkPeople().filter(p => p.groupIds.some(g => p.link + ':' + g === rp.who)).map(p => p.key)) };
  }
  return w.kind === 'mikast' && rpWhoPasses.cache.set.has(whoKey(w));
}
function rpWhoLabel() {
  if (rp.who === '*') return 'Everyone';
  if (rp.who === 'outside') return 'Outside borrowers';
  const g = mkGroups().find(x => x.key === rp.who);
  return g ? g.name : 'A group';
}
function loanWhat(t, l) {
  return l.copies ? loanOpenCopies(l).map(n => copyId(t, n)).join(', ') : `${loanOpenCount(l)} (count only)`;
}
function openLoans() {
  return doc.loans.filter(l => loanOpenCount(l) > 0 && titleById(l.titleId) && rpWhoPasses(l.who) && (!rp.overdue || loanOverdue(l)));
}
const byWhoName = (a, b) => fold(a.who.name).localeCompare(fold(b.who.name));

// A report: { title, sub, sections:[{ head, note, cols:[{ label, w, num }], rows:[{ cells, warn }], sign }], groupLabel, empty }
function rpReport() {
  const D = d => d ? fmtDate(d) : '';
  if (rp.kind === 'out' || rp.kind === 'term') {
    const loans = openLoans();
    const sections = [];
    const groupBy = rp.kind === 'term' ? 'who' : rp.by;
    if (groupBy === 'who') {
      const m = new Map();
      loans.forEach(l => { const k = whoKey(l.who); if (!m.has(k)) m.set(k, { who: l.who, loans: [] }); m.get(k).loans.push(l); });
      [...m.values()].sort(byWhoName).forEach(g => {
        const rows = g.loans.map(l => { const t = titleById(l.titleId); return { t, l }; })
          .sort((a, b) => fold(titleName(a.t)).localeCompare(fold(titleName(b.t))))
          .map(({ t, l }) => ({ cells: [titleName(t) || '(untitled)', loanWhat(t, l), D(l.out), (loanOverdue(l) ? 'OVERDUE ' : '') + D(l.due)], warn: loanOverdue(l) }));
        const n = g.loans.reduce((s, l) => s + loanOpenCount(l), 0);
        sections.push({ head: whoText(g.who), note: plural(n, 'copy', 'copies'), sign: rp.kind === 'term',
          cols: [{ label: 'Title', w: 40 }, { label: 'Copies', w: 30 }, { label: 'Out', w: 13 }, { label: 'Due', w: 17 }], rows });
      });
    } else {
      const m = new Map();
      loans.forEach(l => { if (!m.has(l.titleId)) m.set(l.titleId, []); m.get(l.titleId).push(l); });
      [...m.entries()].map(([id, ls]) => ({ t: titleById(id), ls })).sort((a, b) => fold(titleName(a.t)).localeCompare(fold(titleName(b.t)))).forEach(g => {
        const rows = g.ls.slice().sort(byWhoName).map(l => ({ cells: [whoText(l.who), loanWhat(g.t, l), D(l.out), (loanOverdue(l) ? 'OVERDUE ' : '') + D(l.due)], warn: loanOverdue(l) }));
        const n = g.ls.reduce((s, l) => s + loanOpenCount(l), 0);
        sections.push({ head: `${titleName(g.t) || '(untitled)'}  ${g.t.tid}`, note: plural(n, 'copy', 'copies') + ' out',
          cols: [{ label: 'Borrower', w: 38 }, { label: 'Copies', w: 32 }, { label: 'Out', w: 13 }, { label: 'Due', w: 17 }], rows });
      });
    }
    if (rp.kind === 'term') {
      const rows = [];
      doc.titles.forEach(t => t.copies.filter(c => c.status === 'missing').forEach(c => {
        const last = c.log.slice().reverse().find(x => x.act === 'missing');
        rows.push({ cells: [titleName(t) || '(untitled)', copyId(t, c.n), last ? last.who : '', last ? D(last.d) : ''] });
      }));
      rows.sort((a, b) => fold(a.cells[0]).localeCompare(fold(b.cells[0])) || a.cells[1].localeCompare(b.cells[1]));
      if (rows.length && rp.who === '*') sections.push({ head: 'Marked missing', note: plural(rows.length, 'copy', 'copies'),
        cols: [{ label: 'Title', w: 40 }, { label: 'Copy', w: 22 }, { label: 'Last borrower', w: 25 }, { label: 'Since', w: 13 }], rows });
    }
    const total = loans.reduce((s, l) => s + loanOpenCount(l), 0);
    return { title: rp.kind === 'term' ? 'End of term' : 'Still out' + (rp.overdue ? ': overdue' : ''),
      sub: `${rpWhoLabel()} · ${plural(total, 'copy', 'copies')} out`, groupLabel: rp.kind === 'term' || rp.by === 'who' ? 'Borrower' : 'Title',
      sections, empty: rp.overdue ? 'Nothing is overdue.' : 'Nothing is checked out.' };
  }
  if (rp.kind === 'history') {
    const t = titleById(rp.titleId);
    if (!t) return { title: 'Copy history', sub: '', sections: [], empty: 'Click a title in the list first, then open Reports (or History… on its card).' };
    const rows = [];
    if (isNumbered(t)) {
      const one = rp.copyN ? Number(rp.copyN) : 0;
      t.copies.filter(c => !one || c.n === one).forEach(c => c.log.forEach((x, i) => rows.push({ d: x.d, n: c.n, i,
        cells: [D(x.d), copyId(t, c.n), ACT_TEXT[x.act] || x.act, x.who, x.cond === 'Good' ? '' : x.cond, x.note] })));
      rows.sort((a, b) => a.d.localeCompare(b.d) || a.n - b.n || a.i - b.i);
    } else {
      loansOf(t).forEach(l => {
        rows.push({ d: l.out, cells: [D(l.out), `${l.count}`, 'Checked out', whoText(l.who), '', l.due ? 'due ' + D(l.due) : ''] });
        l.back.forEach(b => rows.push({ d: b.d, cells: [D(b.d), `${b.count}`, 'Checked in', whoText(l.who), b.cond, ''] }));
      });
      rows.sort((a, b) => a.d.localeCompare(b.d));
    }
    return { title: 'Copy history', sub: `${titleName(t) || '(untitled)'} · ${t.tid}${rp.copyN ? ' · copy #' + String(rp.copyN).padStart(2, '0') : ''}`, groupLabel: '',
      sections: rows.length ? [{ head: '', cols: [{ label: 'Date', w: 12 }, { label: isNumbered(t) ? 'Copy' : 'How many', w: 15 }, { label: 'What', w: 16 }, { label: 'Who', w: 27 }, { label: 'Condition', w: 11 }, { label: 'Note', w: 19 }],
        rows: rows.map(r => ({ cells: r.cells })) }] : [], empty: 'No history yet.' };
  }
  // Inventory
  const list = rp.scope === 'shown' ? shownTitles() : allTitlesInOrder();
  const tot = { owned: 0, out: 0, missing: 0, retired: 0, avail: 0 };
  const rows = list.map(t => {
    const s = titleStats(t);
    for (const k of Object.keys(tot)) tot[k] += s[k];
    return { cells: [t.tid, titleName(t) || '(untitled)', creditText(t), roleText(t, 'voicing'), roleText(t, 'location'), s.owned, s.out, s.missing, s.retired, s.avail], warn: s.missing > 0 };
  });
  if (rows.length > 1) rows.push({ cells: ['', `Total: ${plural(list.length, 'title')}`, '', '', '', tot.owned, tot.out, tot.missing, tot.retired, tot.avail], total: true });
  return { title: 'Inventory', sub: rp.scope === 'shown' ? `The ${plural(list.length, 'title')} the list shows` : `Every title (${list.length})`, groupLabel: '',
    sections: list.length ? [{ head: '', cols: [{ label: 'ID', w: 9 }, { label: 'Title', w: 24 }, { label: 'Composer / arr.', w: 18 }, { label: 'Voicing', w: 9 }, { label: 'Location', w: 10 },
      { label: 'Owned', w: 6, num: true }, { label: 'Out', w: 5, num: true }, { label: 'Missing', w: 7, num: true }, { label: 'Retired', w: 6, num: true }, { label: 'Avail.', w: 6, num: true }], rows }] : [],
    empty: 'No titles.' };
}

const RP_CSS = `
@page { size: letter portrait; margin: 0.5in; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #fff; color: #111; font-family: 'Barlow Condensed', 'Arial Narrow', sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.pp-page { width: 7.5in; }
.pp-head { display: flex; align-items: flex-end; gap: 12px; border-bottom: 1.5px solid #222; padding-bottom: 5px; }
.pp-title { font-size: 24px; font-weight: 700; line-height: 1.05; }
.pp-sub { font-size: 13px; color: #444; margin-top: 2px; }
.pp-fill { flex: 1; }
.pp-right { text-align: right; font-size: 13px; color: #444; }
.pp-foot { display: flex; justify-content: space-between; font-size: 9.5px; color: #777; padding-top: 6px; border-top: 1px solid #ccc; margin-top: 14px; }
.sg { margin-top: 12px; break-inside: avoid; }
.sg.flow { break-inside: auto; }
.sg-head { display: flex; gap: 10px; align-items: baseline; font-size: 15px; font-weight: 700; border-bottom: 1px solid #999; padding-bottom: 2px; }
.sg-note { font-size: 12px; font-weight: 400; color: #555; }
table.pt { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 12.5px; margin-top: 3px; }
.pt th { font-size: 10.5px; text-transform: uppercase; letter-spacing: 1px; text-align: left; color: #444; border-bottom: 1.5px solid #222; padding: 0 5px 3px; }
.pt td { padding: 3px 5px; line-height: 1.3; border-bottom: 1px solid #e2e2e2; vertical-align: top; overflow-wrap: anywhere; }
.pt .n { text-align: right; }
.pt tr { break-inside: avoid; }
.pt tr.warn td { color: #9a1c1c; }
.pt tr.total td { font-weight: 700; border-top: 1.5px solid #222; }
.sh-sign { display: flex; gap: 28px; margin-top: 22px; font-size: 12px; }
.sh-sign div { flex: 1; border-top: 1px solid #222; padding-top: 3px; }
.sh-sign .d { flex: 0 0 1.6in; }
.pp-empty { color: #777; font-style: italic; margin-top: 20px; }
@media screen {
  html { background: #5c5c5c; }
  body { padding: 14px; background: #5c5c5c; }
  .pp-page { background: #fff; padding: 0.5in; width: 8.5in; min-height: 11in; margin: 0 auto 14px; box-shadow: 0 3px 14px rgba(0,0,0,0.45); }
}`;
function rpDocument(r) {
  const printed = new Date().toLocaleDateString();
  const table = sec => `<table class="pt"><colgroup>${sec.cols.map(c => `<col style="width:${c.w}%">`).join('')}</colgroup>
    <thead><tr>${sec.cols.map(c => `<th${c.num ? ' class="n"' : ''}>${esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody>${sec.rows.map(row => `<tr class="${row.warn ? 'warn' : ''}${row.total ? ' total' : ''}">${row.cells.map((v, i) => `<td${sec.cols[i] && sec.cols[i].num ? ' class="n"' : ''}>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const body = r.sections.length ? r.sections.map(sec => `<div class="sg${sec.head && sec.rows.length < 25 ? '' : ' flow'}">
      ${sec.head ? `<div class="sg-head">${esc(sec.head)}${sec.note ? `<span class="sg-note">${esc(sec.note)}</span>` : ''}</div>` : ''}
      ${table(sec)}
      ${sec.sign ? '<div class="sh-sign"><div>Returned all music: signature</div><div class="d">Date</div></div>' : ''}</div>`).join('')
    : `<div class="pp-empty">${esc(r.empty)}</div>`;
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="mi-fonts.css"><style>${RP_CSS}</style></head><body>
    <div class="pp-page"><div class="pp-head"><div><div class="pp-title">${esc(r.title)}</div><div class="pp-sub">${esc(r.sub)}</div></div><div class="pp-fill"></div>
      <div class="pp-right">${esc(doc.org.trim() || doc.name)}</div></div>
    ${body}
    <div class="pp-foot"><span>MiKhoral · ${esc(doc.name)}</span><span>printed ${esc(printed)}</span></div></div></body></html>`;
}
function rpCsv(r) {
  const lines = [];
  const head = r.sections[0] ? r.sections[0].cols.map(c => c.label) : [];
  lines.push((r.groupLabel ? [r.groupLabel] : []).concat(head).map(csvCell).join(','));
  r.sections.forEach(sec => sec.rows.forEach(row => {
    if (row.total) return;
    lines.push((r.groupLabel ? [sec.head] : []).concat(row.cells).map(csvCell).join(','));
  }));
  return lines.join('\r\n') + '\r\n';
}
function rpFileBase(r) {
  const extra = rp.kind === 'history' ? ' - ' + fileSafe(r.sub.split(' · ')[0]) : rp.who !== '*' && rp.kind !== 'inventory' ? ' - ' + fileSafe(rpWhoLabel()) : '';
  return `${RP_KINDS.find(k => k.id === rp.kind).label}${extra} ${dateStamp()}`;
}

function rpRender() {
  if (!rp) return;
  const radio = k => `<label class="pr-kind"><input type="radio" name="rpKind" value="${k.id}"${rp.kind === k.id ? ' checked' : ''}> ${esc(k.label)} <span>${esc(k.hint)}</span></label>`;
  const groups = mkGroups();
  const whoSel = `<select class="mi-select" id="rpWho"><option value="*"${rp.who === '*' ? ' selected' : ''}>Everyone</option>
      ${groups.map(g => `<option value="${esc(g.key)}"${rp.who === g.key ? ' selected' : ''}>${esc(g.name)}${doc.mikastLinks.length > 1 ? ' · ' + esc(g.linkName) : ''}</option>`).join('')}
      <option value="outside"${rp.who === 'outside' ? ' selected' : ''}>Outside borrowers</option></select>`;
  const t = titleById(rp.titleId);
  let opts = '';
  if (rp.kind === 'out') opts = `<div class="prt-sec"><div class="mi-label">Borrowers</div>${whoSel}
      <div class="mi-label" style="margin-top:6px">Group by</div>
      <label class="f-check"><input type="radio" name="rpBy" value="who"${rp.by === 'who' ? ' checked' : ''}> Borrower (a list each, for reminders)</label>
      <label class="f-check"><input type="radio" name="rpBy" value="title"${rp.by === 'title' ? ' checked' : ''}> Title</label>
      <label class="f-check"><input type="checkbox" id="rpOverdue"${rp.overdue ? ' checked' : ''}> Only overdue</label></div>`;
  else if (rp.kind === 'term') opts = `<div class="prt-sec"><div class="mi-label">Borrowers</div>${whoSel}
      <div class="f-hint">Each borrower’s music with a line to sign. With Everyone, the copies marked missing are listed at the end.</div></div>`;
  else if (rp.kind === 'history') opts = `<div class="prt-sec"><div class="mi-label">Title</div>
      <div class="f-static">${t ? esc(titleName(t) || '(untitled)') + ' · ' + esc(t.tid) : '<span class="warn">Click a title in the list first.</span>'}</div>
      ${t && isNumbered(t) && t.copies.length ? `<div class="mi-label" style="margin-top:6px">Copies</div><select class="mi-select" id="rpCopy"><option value="">Every copy</option>
        ${t.copies.map(c => `<option value="${c.n}"${String(c.n) === String(rp.copyN) ? ' selected' : ''}>${esc(copyId(t, c.n))}${c.status !== 'in' ? ' · ' + c.status : ''}</option>`).join('')}</select>` : ''}</div>`;
  else opts = `<div class="prt-sec"><div class="mi-label">Titles</div><select class="mi-select" id="rpScope">
      ${searching() ? `<option value="shown"${rp.scope === 'shown' ? ' selected' : ''}>The ${plural(shownTitles().length, 'title')} the list shows</option>` : ''}
      <option value="all"${rp.scope === 'all' || !searching() ? ' selected' : ''}>Every title (${doc.titles.length})</option></select></div>`;
  if (rp.kind === 'inventory' && !searching()) rp.scope = 'all';
  prtBody.innerHTML = `
    <div class="prt-side">
      <div class="modal-title">Reports</div>
      <div class="modal-sub">${esc(doc.name)}</div>
      <div class="prt-sec"><div class="mi-label">What</div>${RP_KINDS.map(radio).join('')}</div>
      ${opts}
      <div class="tb-fill"></div>
      <div class="prt-count" id="prtCount"></div>
      <div class="modal-btns">
        <button class="mi-btn" data-prt="cancel">Cancel</button>
        <button class="mi-btn" data-rp="csv" id="rpCsvBtn" title="The same rows as a spreadsheet, into the reports folder">CSV</button>
        <button class="mi-btn" data-rp="print" id="prtPrintBtn">Print…</button>
        <button class="mi-btn mi-btn-go" data-rp="pdf" id="prtPdfBtn">Save PDF</button>
      </div>
    </div>
    <div class="prt-preview"><iframe id="prtFrame" title="Preview"></iframe></div>`;
  rpRefresh();
}
function rpRefresh() {
  const r = rpReport();
  const n = r.sections.reduce((s, x) => s + x.rows.filter(row => !row.total).length, 0);
  const c = document.getElementById('prtCount');
  if (c) c.textContent = n ? plural(n, 'line') : 'Nothing to print.';
  ['rpCsvBtn', 'prtPrintBtn', 'prtPdfBtn'].forEach(id => { const b = document.getElementById(id); if (b) b.disabled = !n; });
  return prtFrame(rpDocument(r), 8.5);
}
function rpChange(el) {
  if (el.name === 'rpKind') { rp.kind = el.value; rpRemember(); rpRender(); return; }
  if (el.id === 'rpWho') { rp.who = el.value; rpWhoPasses.cache = null; }
  else if (el.name === 'rpBy') { rp.by = el.value; rpRemember(); }
  else if (el.id === 'rpOverdue') rp.overdue = el.checked;
  else if (el.id === 'rpCopy') rp.copyN = el.value;
  else if (el.id === 'rpScope') rp.scope = el.value;
  else return;
  rpRefresh();
}
async function rpClick(b) {
  const a = b.dataset.rp;
  if (a === 'print') rpPrint();
  else if (a === 'pdf' || a === 'csv') {
    if (!(await needSaved(a === 'pdf' ? 'PDF' : 'CSV')) || !rp) return;
    const r = rpReport();
    let res;
    try {
      res = a === 'pdf' ? await bridge.reports.savePdf(rpDocument(r), docPath, rpFileBase(r) + '.pdf', false)
        : await bridge.reports.saveText(rpCsv(r), docPath, rpFileBase(r) + '.csv');
    } catch (err) { res = { error: cleanErr(err) }; }
    if (!res || res.error) { toast((res && res.error) || 'Could not save it.', 'err'); return; }
    closePrt();
    savedAsk(res, '');
  }
}
async function rpPrint() {
  if (!rp) return;
  await rpRefresh();
  prtPrintDoc(rpDocument(rpReport()), false);
}

/* ══ A program's prints (Phase 3a) ═════════════════════════════════════ */

const PQ_KEY = 'mikhoral.progPrint';
const PQ_KINDS = [
  { id: 'order', label: 'Concert order', hint: 'the program with credits' },
  { id: 'folders', label: 'Folder list', hint: 'each choir’s titles and copies' }
];
function openProgPrint(p, kind) {
  const saved = lsGet(PQ_KEY, {});
  pq = { progId: p.id, kind: kind || 'order', times: !!saved.times, nums: saved.nums !== false, choir: '*' };
  lb = null; rp = null; fq = null; oq = null;
  prtOverlay.classList.add('open');
  pqRender();
}
function pqProg() { return pq && programById(pq.progId); }
function pqRemember() { lsSet(PQ_KEY, { times: pq.times, nums: pq.nums }); }
// "John Rutter" · "Traditional, arr. James Erb" · "Text: …"; names First Last (khor-io.js firstLast)
function creditLine(t) {
  const c = firstLast(roleText(t, 'composer')), a = firstLast(roleText(t, 'arranger')), l = firstLast(roleText(t, 'lyricist'));
  return [[c, a ? 'arr. ' + a : ''].filter(Boolean).join(', '), l ? 'text: ' + l : ''].filter(Boolean).join('; ');
}
const PQ_CSS = `
.co-head { text-align: center; padding: 6px 0 14px; border-bottom: 1.5px solid #222; }
.co-name { font-size: 30px; font-weight: 700; line-height: 1.05; }
.co-when { font-size: 15px; color: #333; margin-top: 4px; }
.co-org { font-size: 13px; color: #555; margin-top: 2px; }
.co-list { margin-top: 14px; }
.co-item { display: grid; grid-template-columns: 26px 1fr auto; gap: 2px 10px; padding: 7px 0; border-bottom: 1px solid #e3e3e3; break-inside: avoid; }
.co-item.nonum { grid-template-columns: 1fr auto; }
.co-n { font-size: 13px; color: #777; padding-top: 2px; }
.co-t { font-size: 17px; font-weight: 700; }
.co-c { font-size: 14px; font-style: italic; color: #333; text-align: right; white-space: nowrap; }
.co-m { grid-column: 2 / 4; font-size: 13px; color: #444; }
.co-item.nonum .co-m { grid-column: 1 / 3; }
.co-other { text-align: center; font-size: 15px; letter-spacing: 2px; text-transform: uppercase; color: #444; padding: 10px 0; border-bottom: 1px solid #e3e3e3; break-inside: avoid; }
.co-other .co-on { font-size: 12px; letter-spacing: 0; text-transform: none; display: block; color: #666; }
.co-time { font-size: 11.5px; color: #777; text-align: right; }
.co-total { text-align: right; font-size: 13px; color: #444; margin-top: 10px; }`;
function pqOrderHtml(p) {
  const rt = runTimes(p);
  let n = 0;
  const rows = p.items.map((it, i) => {
    const t = itemTitle(it);
    const when = pq.times ? `<span class="co-time">${esc(clockAt(p, rt.starts[i]) || '+' + fmtDuration(rt.starts[i]))} · ${esc(itemSecs(it) == null ? '–:––' : fmtDuration(itemSecs(it)))}</span>` : '';
    if (!t) return `<div class="co-other">${esc(it.text || kindLabel(it.kind))}${it.notes && pq.times ? `<span class="co-on">${esc(it.notes)}</span>` : ''}${when ? `<span class="co-on">${when}</span>` : ''}</div>`;
    n++;
    const meta = [itemChoirs(p, it).map(c => c.name).join(' and '), featuredText(it.soloists), it.accomp ? 'Accompanist: ' + it.accomp : ''].filter(Boolean).join(' · ');
    return `<div class="co-item${pq.nums ? '' : ' nonum'}">${pq.nums ? `<span class="co-n">${n}</span>` : ''}<span class="co-t">${esc(titleName(t) || '(untitled)')}</span><span class="co-c">${esc(creditLine(t))}</span>
      ${meta || when ? `<span class="co-m">${esc(meta)}${meta && when ? ' ' : ''}${when}</span>` : ''}</div>`;
  }).join('');
  return `<div class="pp-page"><div class="co-head"><div class="co-name">${esc(p.name)}</div>
      <div class="co-when">${esc([progDateText(p), p.venue].filter(Boolean).join(' · '))}</div>
      ${doc.org.trim() ? `<div class="co-org">${esc(doc.org.trim())}</div>` : ''}</div>
    <div class="co-list">${rows || '<div class="pp-empty">No items yet.</div>'}</div>
    ${pq.times ? `<div class="co-total">Running time ${esc(fmtDuration(rt.total))}${rt.unknown ? ` (+ ${plural(rt.unknown, 'item')} without a length)` : ''}, with ${esc(p.changeover)} changeovers</div>` : ''}
    <div class="pp-foot"><span>MiKhoral · ${esc(doc.name)}</span><span>printed ${esc(new Date().toLocaleDateString())}</span></div></div>`;
}
// Each choir's titles: [{ choir, titles:[t], need }]
function pqFolderGroups(p) {
  const out = [];
  p.choirs.filter(c => pq.choir === '*' || pq.choir === c.id).forEach(c => {
    const seen = new Set();
    const titles = p.items.filter(it => it.kind === 'title' && itemChoirs(p, it).some(x => x.id === c.id) && titleById(it.titleId) && !seen.has(it.titleId) && seen.add(it.titleId)).map(it => titleById(it.titleId));
    if (titles.length) out.push({ name: c.name, need: choirSize(c), titles });
  });
  if (pq.choir === '*') {
    const seen = new Set();
    const none = p.items.filter(it => it.kind === 'title' && !itemChoirs(p, it).length && titleById(it.titleId) && !seen.has(it.titleId) && seen.add(it.titleId)).map(it => titleById(it.titleId));
    if (none.length) out.push({ name: 'No choir chosen', need: 0, titles: none });
  }
  return out;
}
function pqFoldersHtml(p) {
  const groups = pqFolderGroups(p);
  const body = groups.map(g => `<div class="sg flow"><div class="sg-head">${esc(g.name)}<span class="sg-note">${g.need ? plural(g.need, 'singer') + ' · ' : ''}${plural(g.titles.length, 'title')}</span></div>
    <table class="pt"><colgroup><col style="width:5%"><col style="width:31%"><col style="width:22%"><col style="width:9%"><col style="width:10%"><col style="width:8%"><col style="width:8%"><col style="width:7%"></colgroup>
    <thead><tr><th>#</th><th>Title</th><th>Credits</th><th>Voicing</th><th>Location</th><th class="n">Need</th><th class="n">On hand</th><th class="n">Avail.</th></tr></thead>
    <tbody>${g.titles.map((t, i) => { const s = titleStats(t); const usable = s.owned - s.missing; const short = g.need && g.need > usable;
      return `<tr class="${short ? 'warn' : ''}"><td>${i + 1}</td><td>${esc(titleName(t) || '(untitled)')} <span class="dim">${esc(t.tid)}</span></td><td>${esc(creditLine(t))}</td><td>${esc(roleText(t, 'voicing'))}</td><td>${esc(roleText(t, 'location'))}</td>
        <td class="n">${g.need || ''}</td><td class="n">${usable}</td><td class="n">${s.avail}</td></tr>`; }).join('')}</tbody></table></div>`).join('');
  return `<div class="pp-page"><div class="pp-head"><div><div class="pp-title">Folder list: ${esc(p.name)}</div><div class="pp-sub">${esc([progDateText(p), p.venue].filter(Boolean).join(' · '))}</div></div><div class="pp-fill"></div>
      <div class="pp-right">${esc(doc.org.trim() || doc.name)}</div></div>
    ${body || '<div class="pp-empty">No titles with a choir yet.</div>'}
    <div class="pp-foot"><span>MiKhoral · ${esc(doc.name)} · On hand = owned less missing</span><span>printed ${esc(new Date().toLocaleDateString())}</span></div></div>`;
}
function pqDocument() {
  const p = pqProg();
  if (!p) return '<!DOCTYPE html><html><body></body></html>';
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="mi-fonts.css"><style>${RP_CSS}${PQ_CSS}</style></head><body>${pq.kind === 'order' ? pqOrderHtml(p) : pqFoldersHtml(p)}</body></html>`;
}
function pqRender() {
  const p = pqProg();
  if (!p) { closePrt(); return; }
  const radio = k => `<label class="pr-kind"><input type="radio" name="pqKind" value="${k.id}"${pq.kind === k.id ? ' checked' : ''}> ${esc(k.label)} <span>${esc(k.hint)}</span></label>`;
  const opts = pq.kind === 'order'
    ? `<div class="prt-sec"><div class="mi-label">Show</div>
        <label class="f-check"><input type="checkbox" id="pqNums"${pq.nums ? ' checked' : ''}> Numbers on the titles</label>
        <label class="f-check"><input type="checkbox" id="pqTimes"${pq.times ? ' checked' : ''}> Start times, lengths and notes (a director’s copy)</label></div>`
    : `<div class="prt-sec"><div class="mi-label">Choir</div><select class="mi-select" id="pqChoir"><option value="*">Every choir</option>${p.choirs.map(c => `<option value="${esc(c.id)}"${pq.choir === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        <div class="f-hint">Need is the choir’s size; a title with fewer on hand is in red.</div></div>`;
  prtBody.innerHTML = `
    <div class="prt-side">
      <div class="modal-title">Print: ${esc(p.name)}</div>
      <div class="modal-sub">Saved in programs\\${esc(progYear(p) || 'No school year')}\\</div>
      <div class="prt-sec"><div class="mi-label">What</div>${PQ_KINDS.map(radio).join('')}</div>
      ${opts}
      <div class="tb-fill"></div>
      <div class="prt-count" id="prtCount"></div>
      <div class="modal-btns">
        <button class="mi-btn" data-prt="cancel">Cancel</button>
        <button class="mi-btn" data-pq="print" id="prtPrintBtn">Print…</button>
        <button class="mi-btn mi-btn-go" data-pq="pdf" id="prtPdfBtn">Save PDF</button>
      </div>
    </div>
    <div class="prt-preview"><iframe id="prtFrame" title="Preview"></iframe></div>`;
  pqRefresh();
}
function pqRefresh() {
  const p = pqProg();
  const c = document.getElementById('prtCount');
  const n = pq.kind === 'order' ? p.items.length : pqFolderGroups(p).reduce((s, g) => s + g.titles.length, 0);
  if (c) c.textContent = n ? (pq.kind === 'order' ? plural(n, 'item') : plural(n, 'line')) : 'Nothing to print.';
  ['prtPrintBtn', 'prtPdfBtn'].forEach(id => { const b = document.getElementById(id); if (b) b.disabled = !n; });
  return prtFrame(pqDocument(), 8.5);
}
function pqChange(el) {
  if (el.name === 'pqKind') { pq.kind = el.value; pqRender(); return; }
  if (el.id === 'pqNums') { pq.nums = el.checked; pqRemember(); }
  else if (el.id === 'pqTimes') { pq.times = el.checked; pqRemember(); }
  else if (el.id === 'pqChoir') pq.choir = el.value;
  else return;
  pqRefresh();
}
async function pqPrint() { if (!pq) return; await pqRefresh(); prtPrintDoc(pqDocument(), false); }
async function pqClick(b) {
  const a = b.dataset.pq;
  if (a === 'print') { pqPrint(); return; }
  if (a !== 'pdf') return;
  if (!(await needSaved('PDF')) || !pq) return;
  const p = pqProg();
  if (!p) return;
  const choir = pq.kind === 'folders' && pq.choir !== '*' ? p.choirs.find(c => c.id === pq.choir) : null;
  const name = `${fileSafe(p.name)} - ${pq.kind === 'order' ? (pq.times ? 'order (director)' : 'order') : 'folder list' + (choir ? ' - ' + fileSafe(choir.name) : '')}.pdf`;
  let r;
  try { r = await bridge.reports.savePdf(pqDocument(), docPath, name, false, progYear(p) || 'No school year'); } catch (err) { r = { error: cleanErr(err) }; }
  if (!r || r.error) { toast((r && r.error) || 'Could not save the PDF.', 'err'); return; }
  closePrt();
  savedAsk(r, '');
}
