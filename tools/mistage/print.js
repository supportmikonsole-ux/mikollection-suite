'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: printing and PDF (Phase 5, scope §6)
   The Print & PDF window: Utilities ▸ Print & PDF…, Print… on a setup or a
   performance, or Ctrl+P.
   - What:   this setup, chosen setups, or every setup in the performance
   - View:   Director View, Performers' View, or both (a page each)
   - Labels: initials, or full names under the chairs (seating charts);
             riser charts can add first name + last initial under the circles
             (Names under circles, Mike 2026-12-01; was initials only)
   - Extras: a part legend, and a Full Name & Label Listing (one page at the
             end, A–Z, in wrapping Name | Label columns; Mike, 2026-10-24).
             share.js's PDF still has its who-is-where-by-row pages.
   - Paper:  US Letter, landscape or portrait
   - Print (the system print dialog) or Save PDF into the Ensemble's
     reports folder, the same as Export Members CSV.
   Inactive members are left off the printed charts.
   The pages are built here as one HTML document: the preview shows it in
   a frame, Print prints that frame, and Save PDF hands it to main.js,
   which prints it to a PDF from a hidden window. Loaded after seating.js.
   ════════════════════════════════════════════════════════════════════ */

const prOverlay = document.getElementById('prOverlay');
const prBody = document.getElementById('prBody');
let pr = null;   // { perfId, mode:'this'|'pick'|'all', thisId, picked:Set, view, labels, legend, roster, orient }

function prOpen() { return prOverlay.classList.contains('open'); }
function prClose() { prOverlay.classList.remove('open'); prBody.innerHTML = ''; pr = null; if (typeof bpReset === 'function') bpReset(); }

// ── Open ──────────────────────────────────────────────────────────────
function openPrint() {
  if (isBlocking() && !currentPerf()) { bpOpenPrint(); return; }       // bprint.js: beats and positions (Phase 13); a seating chart prints below
  if (mode !== 'setups') setMode('setups');
  const xs = sel.kind === 'setup' ? setupById(sel.id) : null;
  const perf = xs ? xs.perf : currentPerf();
  if (!perf) { toast('Add a performance and its stage plots first, then print them.', 'err'); return; }
  if (!perf.setups.length) { toast(`${perf.name} has no stage plots to print yet.`, 'err'); return; }
  const s0 = xs ? xs.setup : perf.setups[0];
  pr = {
    perfId: perf.id,
    mode: xs ? 'this' : 'all',
    thisId: s0.id,
    picked: new Set(perf.setups.map(s => s.id)),
    view: s0.view === 'singers' ? 'singers' : 'director',
    labels: s0.layoutType === 'seating' && s0.layout && s0.layout.names ? 'names' : 'initials',
    riserNames: s0.layoutType !== 'seating' && !!(s0.layout && s0.layout.names),   // starts as the stage plot's Names box
    legend: true,
    roster: false,
    orient: 'landscape'
  };
  prRenderDialog();
  prOverlay.classList.add('open');
}

function prPerf() { return pr && perfById(pr.perfId); }
function prSetups() {
  const p = prPerf();
  if (!p) return [];
  if (pr.mode === 'this') return p.setups.filter(s => s.id === pr.thisId);
  if (pr.mode === 'pick') return p.setups.filter(s => pr.picked.has(s.id));
  return p.setups.slice();
}

// ── The window ────────────────────────────────────────────────────────
function prRenderDialog() {
  const p = prPerf();
  const thisS = p.setups.find(s => s.id === pr.thisId) || p.setups[0];
  const anySeat = prSetups().some(s => s.layoutType === 'seating');
  const anyRiser = prSetups().some(s => s.layoutType !== 'seating');
  const radio = (name, val, cur, label, hint) => `<label class="pr-kind"><input type="radio" name="${name}" value="${val}"${cur === val ? ' checked' : ''}> ${label}${hint ? ` <span>${hint}</span>` : ''}</label>`;
  prBody.innerHTML = `
    <div class="prt-side">
      <div class="modal-title">Print &amp; PDF</div>
      <div class="modal-sub">${esc(p.name)}</div>
      <div class="prt-sec"><div class="mi-label">What</div>
        ${radio('prWhat', 'this', pr.mode, `This stage plot`, esc(thisS.name))}
        ${radio('prWhat', 'pick', pr.mode, 'Chosen stage plots')}
        ${pr.mode === 'pick' ? `<div class="prt-picks mi-scroll">${p.setups.map(s => `<label class="f-check"><input type="checkbox" data-pick="${esc(s.id)}"${pr.picked.has(s.id) ? ' checked' : ''}> ${esc(s.name)}</label>`).join('')}</div>` : ''}
        ${radio('prWhat', 'all', pr.mode, `Every stage plot in ${esc(p.name)}`, `${p.setups.length}`)}
      </div>
      <div class="prt-sec"><div class="mi-label">View</div>
        ${radio('prView', 'director', pr.view, "Director View", 'as the audience sees it')}
        ${radio('prView', 'singers', pr.view, "Performers' View", 'as the performers see it')}
        ${radio('prView', 'both', pr.view, 'Both', 'a page of each')}
      </div>
      <div class="prt-sec${anySeat ? '' : ' off'}"><div class="mi-label">Seating charts</div>
        ${radio('prLabels', 'initials', pr.labels, 'Initials')}
        ${radio('prLabels', 'names', pr.labels, 'Full names', 'under every chair, for roll')}
        ${anySeat ? '' : '<div class="f-hint">No seating charts in what is chosen.</div>'}
      </div>
      <div class="prt-sec${anyRiser ? '' : ' off'}"><div class="mi-label">Riser charts</div>
        <label class="f-check"><input type="checkbox" id="prRNames"${pr.riserNames ? ' checked' : ''}> Names under circles <span class="f-hint inline">first name, last initial</span></label>
        ${anyRiser ? '' : '<div class="f-hint">No riser charts in what is chosen.</div>'}
      </div>
      <div class="prt-sec"><div class="mi-label">Extras</div>
        <label class="f-check"><input type="checkbox" id="prLegend"${pr.legend ? ' checked' : ''}> Part legend</label>
        <label class="f-check"><input type="checkbox" id="prRoster"${pr.roster ? ' checked' : ''}> Full Name &amp; Label Listing <span class="f-hint inline">A–Z, at the end</span></label>
      </div>
      <div class="prt-sec"><div class="mi-label">Paper</div>
        <div class="seg" role="group">${['landscape', 'portrait'].map(o => `<button class="mi-btn seg-btn${pr.orient === o ? ' on' : ''}" data-orient="${o}">${o === 'landscape' ? 'Landscape' : 'Portrait'}</button>`).join('')}</div>
        <div class="f-hint">US Letter. Inactive members are left off.</div>
      </div>
      <div class="tb-fill"></div>
      <div class="prt-count" id="prCount"></div>
      <div class="modal-btns">
        <button class="mi-btn" id="prCancel">Cancel</button>
        <button class="mi-btn" id="prPrint">Print…</button>
        <button class="mi-btn mi-btn-go" id="prPdf" style="padding:9px 18px">Save PDF</button>
      </div>
    </div>
    <div class="prt-preview"><iframe id="prFrame" title="Preview"></iframe></div>`;
  prRefreshPreview();
}

// The preview: the same document that prints, scaled to the frame's width
function prRefreshPreview() {
  const frame = document.getElementById('prFrame');
  if (!frame) return;
  const list = prSetups();
  const doc = prDocument(list);
  const pages = (doc.match(/class="pp-page /g) || []).length;
  document.getElementById('prCount').textContent = list.length
    ? `${list.length} stage plot${list.length === 1 ? '' : 's'} · ${pages} page${pages === 1 ? '' : 's'}`
    : 'Nothing chosen to print.';
  document.getElementById('prPrint').disabled = !list.length;
  document.getElementById('prPdf').disabled = !list.length;
  frame.onload = () => {
    try {
      const d = frame.contentDocument;
      const pageW = (pr && pr.orient === 'portrait' ? 7.7 : 10.2) * 96 + 40;
      const st = d.createElement('style');
      st.textContent = `@media screen { html { zoom: ${Math.min(1, (frame.clientWidth - 24) / pageW).toFixed(3)}; } }`;
      d.head.appendChild(st);
    } catch (_) {}
  };
  frame.srcdoc = doc;
}

prBody.addEventListener('change', e => {
  if (!pr || pr.grid) return;                                              // attend.js has the Attendance grid
  const t = e.target;
  if (t.name === 'prWhat') { pr.mode = t.value; prRenderDialog(); return; }
  if (t.name === 'prView') pr.view = t.value;
  else if (t.name === 'prLabels') pr.labels = t.value;
  else if (t.id === 'prLegend') pr.legend = t.checked;
  else if (t.id === 'prRoster') pr.roster = t.checked;
  else if (t.id === 'prRNames') pr.riserNames = t.checked;
  else if (t.dataset.pick) { if (t.checked) pr.picked.add(t.dataset.pick); else pr.picked.delete(t.dataset.pick); prRenderDialog(); return; }
  prRefreshPreview();
});
prBody.addEventListener('click', e => {
  if (!pr || pr.grid) return;
  const o = e.target.closest('[data-orient]');
  if (o) { pr.orient = o.dataset.orient; prRenderDialog(); return; }
  if (e.target.id === 'prCancel') prClose();
  else if (e.target.id === 'prPrint') prPrintNow();
  else if (e.target.id === 'prPdf') prSavePdf();
});

// ── Print / Save PDF ──────────────────────────────────────────────────
function prPrintNow() {
  const frame = document.getElementById('prFrame');
  if (!frame || !frame.contentWindow) return;
  try { frame.contentWindow.focus(); frame.contentWindow.print(); }
  catch (err) { toast('Could not print: ' + cleanErr(err), 'err'); }
}
function prFileName(list) {
  const p = prPerf();
  return (list.length === 1 ? `${p.name} - ${list[0].name}` : `${p.name}`) + '.pdf';
}
async function prSavePdf() {
  const list = prSetups();
  if (!list.length) return;
  if (!ensPath) {
    const ok = await ask('Save the Ensemble first?', 'The PDF goes into the Ensemble’s reports folder, so the Ensemble needs saving first.',
      [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
    if (!ok || !(await saveEns(false))) return;
  }
  const btn = document.getElementById('prPdf');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  let r;
  try { r = await bridge.reports.savePdf(prDocument(list), ensPath, prFileName(list)); }
  catch (err) { r = { error: cleanErr(err) }; }
  if (btn) { btn.disabled = false; btn.textContent = 'Save PDF'; }
  if (!r || r.error) { toast((r && r.error) || 'Could not save the PDF.', 'err'); return; }
  prClose();
  const ans = await ask(`Saved ${r.path.split(/[\\/]/).pop()}`, r.path, [
    { label: 'Close', value: '' }, { label: 'Show in Folder', value: 'reveal' }, { label: 'Open', value: 'open', cls: 'mi-btn-go' }], '');
  if (ans === 'open') bridge.reports.open(r.path);
  else if (ans === 'reveal') bridge.reports.reveal(r.path);
}

// Keys while the window is open (called first from app.js)
function printKeydown(e, ctrl) {
  if (!prOpen()) return false;
  if (e.key === 'Escape') { e.preventDefault(); prClose(); }
  else if (ctrl && e.key.toLowerCase() === 'p') { e.preventDefault(); prPrintNow(); }
  return true;
}

// ── The document ──────────────────────────────────────────────────────
const PR_CSS = `
@page { size: letter ${'{ORIENT}'}; margin: 0.4in; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #fff; color: #111; font-family: 'Barlow Condensed', 'Arial Narrow', sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.pp-page { width: {PW}in; height: {PH}in; display: flex; flex-direction: column; overflow: hidden; page-break-after: always; break-after: page; }
.pp-page:last-child { page-break-after: auto; break-after: auto; }
.pp-head { display: flex; align-items: flex-end; gap: 12px; border-bottom: 1.5px solid #222; padding-bottom: 5px; }
.pp-title { font-size: 24px; font-weight: 700; line-height: 1.05; }
.pp-sub { font-size: 13px; color: #444; margin-top: 2px; }
.pp-fill { flex: 1; }
.pp-view { text-align: right; font-size: 15px; font-weight: 700; }
.pp-view span { display: block; font-size: 11px; font-weight: 400; color: #555; }
.pp-draw { flex: 1; min-height: 0; margin-top: 6px; }
.pp-draw svg { width: 100%; height: 100%; display: block; }
.pp-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; padding-top: 5px; border-top: 1px solid #ccc; }
.pp-legend i { display: inline-block; width: 11px; height: 11px; border-radius: 50%; border: 1px solid #222; margin-right: 4px; vertical-align: -1px; }
.pp-legend b { color: #666; font-weight: 400; margin-left: 2px; }
.pp-foot { display: flex; justify-content: space-between; font-size: 9.5px; color: #777; padding-top: 3px; }
.pp-list { flex: 1; min-height: 0; column-count: {COLS}; column-gap: 22px; margin-top: 10px; font-size: 12px; }
.pp-row { break-inside: avoid; margin-bottom: 9px; }
.pp-row h3 { font-size: 13px; text-transform: uppercase; letter-spacing: 1px; border-bottom: 1px solid #999; margin-bottom: 2px; }
.pp-row div { display: flex; gap: 6px; line-height: 1.35; }
.pp-row .n { width: 22px; text-align: right; color: #666; }
.pp-row .pt { margin-left: auto; color: #555; }
.pp-empty { color: #777; font-style: italic; margin-top: 20px; }
.pp-rwrap { flex: 1; min-height: 0; }
.pp-roster { width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: 10px; }
.pp-roster th { font-size: 11px; text-transform: uppercase; letter-spacing: 1px; text-align: left; color: #444; border-bottom: 1.5px solid #222; padding: 0 6px 3px; }
.pp-roster td { padding: 0 6px; line-height: 1.45; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-bottom: 1px solid #e2e2e2; }
.pp-roster .lb { font-weight: 700; }
.pp-roster .gap { border-left: 1.5px solid #999; }
.pc-name.full { font-size: 0.36px; }
.pc-name.riser { font-size: 0.4px; }
@media screen {
  html { background: #5c5c5c; }
  body { padding: 14px; background: #5c5c5c; }
  .pp-page { background: #fff; padding: 0.4in; width: calc({PW}in + 0.8in); height: calc({PH}in + 0.8in); margin: 0 auto 14px; box-shadow: 0 3px 14px rgba(0,0,0,0.45); }
}`;

// The options a document is built with: the Print window's, or share.js's own
let prCur = null;   // { perf, view, labels, legend, list (who is where, share.js), roster, orient, riserNames, printed }
function prDocument(list, opts) {
  const o = opts || { perf: prPerf(), view: pr.view, labels: pr.labels, legend: pr.legend, list: false, roster: pr.roster, orient: pr.orient, riserNames: !!pr.riserNames };
  const keep = prCur;
  prCur = o;
  try { return prBuild(list, o); } finally { prCur = keep; }
}
function prBuild(list, o) {
  const p = o.perf;
  const portrait = o.orient === 'portrait';
  const css = PR_CSS.replace('{ORIENT}', portrait ? 'portrait' : 'landscape')
    .replace(/\{PW\}/g, portrait ? '7.7' : '10.2').replace(/\{PH\}/g, portrait ? '10.15' : '7.65').replace('{COLS}', portrait ? '2' : '3');
  const views = o.view === 'both' ? ['director', 'singers'] : [o.view];
  const printed = o.printed || new Date().toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  refreshLabels();
  let pages = '', n = 0;
  list.forEach(s => {
    views.forEach(v => { pages += prChartPage(p, s, v, printed, ++n); });
    if (o.list) pages += prListPage(p, s, views[0], printed, ++n);
  });
  if (o.roster && list.length) prRosterPages(p, list, portrait, printed).forEach(pg => { pages += pg(++n); });
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(p.name)}</title>
<link rel="stylesheet" href="mi-fonts.css"><link rel="stylesheet" href="mistage.css">
<style>${css}</style></head><body>${pages || '<div class="pp-empty">Nothing chosen to print.</div>'}</body></html>`;
}

function prHead(p, s, title, right) {
  return `<div class="pp-head"><div><div class="pp-title">${esc(title)}</div>
    <div class="pp-sub">${esc(ens.name || 'Untitled Ensemble')} · ${esc(p.name)}${p.date ? ' · ' + esc(fmtDate(p.date)) : ''}</div></div>
    <div class="pp-fill"></div><div class="pp-view">${right}</div></div>`;
}
function prFoot(printed, n) { return `<div class="pp-foot"><span>MiStage · printed ${esc(printed)}</span><span>${n}</span></div>`; }
function prViewText(s, v) {
  return v === 'singers' ? `Performers' View<span>as the performers see it, looking out</span>`
    : `Director View<span>as the director and the ${s.layoutType === 'seating' ? 'room' : 'audience'} see it</span>`;
}

// One chart page
function prChartPage(p, s, v, printed, n) {
  return `<div class="pp-page ${s.layoutType}">${prHead(p, s, s.name, prViewText(s, v))}
    <div class="pp-draw">${prDrawingSvg(s, v, n)}</div>
    ${prCur.legend ? prLegend(s) : ''}${prFoot(printed, n)}</div>`;
}

// The drawing for paper: the same as on screen, without selections, handles or inactive members
function prDrawingSvg(s, v, n) {
  const keepSel = cvSel;
  cvSel = null;
  try {
    const L = cvEnsure(s);
    const g = cvGeomOf(s, L);
    const flip = v === 'singers';
    const seat = cvIsSeat(s);
    const gs = GRID_SIZES[cvGrid] || 1;
    const base = seat ? stDrawBase(s, g, flip) : cvRiserBase(L, g, flip);
    // On paper AUDIENCE / FRONT sits just past the front row or the markers, so the chart fills the page
    const audY = Math.max(g.bbox.maxY + 2.5, ...L.markers.map(mk => mk.y + Math.max(MARKER_TYPES[mk.type].w, MARKER_TYPES[mk.type].l, 1.5) / 2 + 1.5));
    const aud = `<text class="aud" transform="translate(0 ${f2(audY)})${flip ? ' rotate(180)' : ''}">${seat ? 'FRONT' : 'AUDIENCE'}</text>`;
    const placed = s.placements.map(pl => ({ pl, m: memberById(pl.memberId) })).filter(x => x.m && x.m.active && cvValid(s, g, x.pl));
    const circles = placed.map(x => cvCircleSvg(s, x.m, cvPoint(s, g, x.pl), flip)).join('')
      + (seat && prCur.labels === 'names' ? stNamesSvg(s, g, flip, true, true) : '')   // the print choice, not the screen's Names toggle
      + (!seat && prCur.riserNames ? prRiserNames(s, g, placed, flip) : '');
    // Fit, with room for AUDIENCE / FRONT and the names
    // The view box: everything drawn, plus AUDIENCE / FRONT and room for the names (not the screen's extra room in front)
    let minX = g.bbox.minX, maxX = g.bbox.maxX, minY = g.bbox.minY - 1.5, maxY = audY + 1.2;
    L.markers.forEach(mk => { const r = Math.max(MARKER_TYPES[mk.type].w, MARKER_TYPES[mk.type].l, 2) / 2 + 0.5, rx = isChairMk(mk) ? Math.max(r, chairName(mk).length * 0.13 + 0.3) : r; minX = Math.min(minX, mk.x - rx); maxX = Math.max(maxX, mk.x + rx); minY = Math.min(minY, mk.y - r); maxY = Math.max(maxY, mk.y + r); });
    minX -= 1.5; maxX += 1.5;
    let x = minX, y = minY, w = maxX - minX, h = maxY - minY;
    if (flip) { x = -(minX + w); y = -(minY + h); }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f2(x)} ${f2(y)} ${f2(w)} ${f2(h)}" preserveAspectRatio="xMidYMid meet">
      <defs>
        <pattern id="pg${n}a" width="${gs}" height="${gs}" patternUnits="userSpaceOnUse"><path d="M ${gs} 0 L 0 0 0 ${gs}" class="grid-minor"/></pattern>
        <pattern id="pg${n}b" width="${gs * 5}" height="${gs * 5}" patternUnits="userSpaceOnUse"><path d="M ${gs * 5} 0 L 0 0 0 ${gs * 5}" class="grid-major"/></pattern>
      </defs>
      <g transform="${flip ? 'rotate(180)' : ''}">
        <rect x="-200" y="-200" width="400" height="400" fill="url(#pg${n}a)"/>
        <rect x="-200" y="-200" width="400" height="400" fill="url(#pg${n}b)"/>
        <g>${base}</g>${aud}
        <g>${L.markers.map(mk => cvMarkerSvg(mk, flip)).join('')}</g>
        <g>${circles}</g>
      </g></svg>`;
  } finally { cvSel = keepSel; }
}

// Short names under the riser circles: Print's Names under circles, and the shared PDF (phones
// can't tap a circle for its name). The same drawing as on screen (canvas.js).
function prRiserNames(s, g, placed, flip) { return cvRiserNamesSvg(s, g, placed, flip, true); }

// The parts on this chart (setup-only parts count as what they show), with how many
function prLegend(s) {
  const counts = new Map();
  const g = cvGeom(s);
  s.placements.forEach(pl => {
    const m = memberById(pl.memberId);
    if (!m || !m.active || !cvValid(s, g, pl)) return;
    const pid = memberColorId(s, m) || '';
    counts.set(pid, (counts.get(pid) || 0) + 1);
  });
  if (!counts.size) return '';
  const order = [...counts.keys()].sort((a, b) => partOrder(a) - partOrder(b));
  return `<div class="pp-legend">${order.map(pid => `<span><i style="background:${partColor(pid)}"></i>${esc(partName(pid) || 'No part')}<b>${counts.get(pid)}</b></span>`).join('')}</div>`;
}

// Who is where, by row: the rows as they are drawn top to bottom, each left to right
function prRows(s, v) {
  const g = cvGeom(s);
  const flip = v === 'singers';
  const people = s.placements.map(pl => ({ pl, m: memberById(pl.memberId) })).filter(x => x.m && x.m.active && cvValid(s, g, x.pl));
  const rows = [];
  if (cvIsSeat(s)) {
    g.rows.forEach((r, k) => {
      const here = people.filter(x => x.pl.row === k).sort((a, b) => a.pl.seat - b.pl.seat);
      rows.push({ name: `Row ${k + 1}${k === 0 ? ' (front)' : k === g.rows.length - 1 && k > 0 ? ' (back)' : ''}`, items: here.map(x => ({ n: x.pl.seat + 1, x })) });
    });
    rows.reverse();                                                       // the back row is at the top in Director View
  } else {
    for (let k = g.steps - 1; k >= 0; k--) rows.push({ step: k, name: `Step ${k + 1}${k === g.steps - 1 ? ' (back)' : k === 0 ? ' (front)' : ''}` });
    for (let k = 1; k <= g.floors; k++) rows.push({ step: -k, name: `Floor row ${k}` });
    rows.forEach(r => {
      const here = people.filter(x => x.pl.step === r.step).sort((a, b) => rowPos(g, a.pl) - rowPos(g, b.pl));
      r.items = here.map((x, i) => ({ n: i + 1, x }));
    });
  }
  if (flip) { rows.reverse(); rows.forEach(r => { r.items.reverse(); if (!cvIsSeat(s)) r.items.forEach((it, i) => { it.n = i + 1; }); }); }
  return rows;
}
function prListPage(p, s, v, printed, n) {
  const rows = prRows(s, v).filter(r => r.items.length);
  const seat = cvIsSeat(s);
  const body = rows.length ? rows.map(r => `<div class="pp-row"><h3>${esc(r.name)}</h3>${r.items.map(it => {
      const pid = memberColorId(s, it.x.m);
      return `<div><span class="n">${it.n}</span><span>${esc(fullName(it.x.m) || '(no name)')}</span><span class="pt">${esc(partName(pid) || '')}</span></div>`;
    }).join('')}</div>`).join('')
    : '<div class="pp-empty">No one is placed on this stage plot yet.</div>';
  const note = seat ? 'Seat numbers count from the left in Director View.' : `Places count from the left in ${v === 'singers' ? "Performers'" : 'Director'} View.`;
  return `<div class="pp-page list">${prHead(p, s, s.name + ' · Who is where', `${v === 'singers' ? "Performers' View" : 'Director View'}<span>${note}</span>`)}
    <div class="pp-list">${body}</div>${prFoot(printed, n)}</div>`;
}

// Full Name & Label Listing (Mike, 2026-10-24): everyone on the printed charts, A–Z by last
// name, as a table of Name | Label pairs that wrap down one column and into the next.
// It picks the biggest type and fewest columns that get everyone on one page; a very large
// ensemble goes onto more pages at the smallest size. Returns page builders (page number → HTML).
function prRosterPages(p, list, portrait, printed) {
  const ids = new Set();
  list.forEach(s => {
    const g = cvGeom(s);
    s.placements.forEach(pl => { const m = memberById(pl.memberId); if (m && m.active && cvValid(s, g, pl)) ids.add(m.id); });
  });
  const key = m => [m.last, m.first].map(x => String(x || '').trim().toLowerCase()).join('\u0000');
  const people = ens.members.filter(m => ids.has(m.id)).sort((a, b) => key(a).localeCompare(key(b)) || labelOf(a).localeCompare(labelOf(b)));
  const title = list.length === 1 ? `${list[0].name} · Names & Labels` : 'Names & Labels';
  const sub = list.length === 1 ? 'A–Z by last name' : `A–Z by last name · everyone on ${list.length} stage plots`;
  const page = body => n => `<div class="pp-page roster">${prHead(p, null, title, `${people.length} ${people.length === 1 ? 'person' : 'people'}<span>${sub}</span>`)}
    ${body}${prFoot(printed, n)}</div>`;
  if (!people.length) return [page('<div class="pp-rwrap"><div class="pp-empty">No one is placed on what is chosen yet.</div></div>')];
  // Room for the table: the page less the header (~0.62in), footer (~0.2in), gap and column headings
  const availIn = (portrait ? 10.15 : 7.65) - 0.62 - 0.2 - 0.14;
  const minCols = portrait ? 2 : 3, maxCols = portrait ? 3 : 5;
  const fit = (font, cols) => {
    const lineIn = font * 1.45 / 96 + 1 / 96;                                // a row and its rule
    const rows = Math.floor((availIn - (font * 1.45 + 6) / 96) / lineIn);
    return rows * cols >= people.length ? Math.ceil(people.length / cols) : 0;
  };
  let font = 0, cols = 0, rows = 0;
  // Fewest columns first (down to 10px type), then more columns and smaller type
  outer: for (let c = minCols; c <= maxCols; c++) for (let f = 14; f >= (c === maxCols ? 8 : 10); f -= 0.5) { const r = fit(f, c); if (r) { font = f; cols = c; rows = r; break outer; } }
  let perPage;
  if (!font) {                                                                 // too many for one page
    font = 8; cols = maxCols;
    const lineIn = font * 1.45 / 96 + 1 / 96;
    rows = Math.floor((availIn - (font * 1.45 + 6) / 96) / lineIn);
    perPage = rows * cols;
    perPage = Math.ceil(people.length / Math.ceil(people.length / perPage));   // even out the pages
  } else perPage = people.length;
  const colgroup = Array.from({ length: cols }, () => '<col><col style="width:5.2em">').join('');
  const head = `<tr>${Array.from({ length: cols }, (_, c) => `<th${c ? ' class="gap"' : ''}>Name</th><th>Label</th>`).join('')}</tr>`;
  const pages = [];
  for (let start = 0; start < people.length; start += perPage) {
    const chunk = people.slice(start, start + perPage);
    const r = Math.ceil(chunk.length / cols);
    let trs = '';
    for (let i = 0; i < r; i++) {
      let tds = '';
      for (let c = 0; c < cols; c++) {
        const m = chunk[c * r + i];
        tds += m ? `<td${c ? ' class="gap"' : ''}>${esc(fullName(m) || '(no name)')}</td><td class="lb">${esc(labelOf(m))}</td>`
          : `<td${c ? ' class="gap"' : ''}></td><td></td>`;
      }
      trs += `<tr>${tds}</tr>`;
    }
    pages.push(page(`<div class="pp-rwrap"><table class="pp-roster" style="font-size:${font}px"><colgroup>${colgroup}</colgroup><thead>${head}</thead><tbody>${trs}</tbody></table></div>`));
  }
  return pages;
}

document.getElementById('miPrint').addEventListener('click', openPrint);

if (typeof module !== 'undefined' && module.exports) module.exports = { prDocument };
