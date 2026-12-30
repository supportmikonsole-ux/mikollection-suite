'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: printing and sharing blocking (Phase 13, Blocking Scope §5, §13)
   Print & PDF for Show Choir and Dramatic beats (positions), in the same
   window as Choir (print.js's overlay, preview frame and PDF saving):
   - What: this beat / chosen beats / this scene / this act / the whole show
     (Show Choir: this position / chosen positions / this song / whole show)
   - View: Director, Performers', or both; Labels or Full names under circles
   - Extras: the billing / voice-part legend; at the end (Mike, 2026-10-25:
     altogether, like Choir) a Full Name & Label Listing and a Where everyone
     stands list
   - Paper: landscape, one beat a page; portrait, one or two a page (Mike)
   The drawing is the screen's without the grid (as in the videos).
   Share for blocking (share.js): the same four steps as Choir, for the whole
   show, an act or a scene (song), each with its own PDF and Drive link
   (Mike: give the choice). No Find Me.
   Loaded after print.js, share.js and floor.js.
   ════════════════════════════════════════════════════════════════════ */

let bp = null;   // { x, range, picked:Set(beat id), view, names, legend, roster, where, orient, perPage }
function bpRanges() {
  return twoLv()
    ? [['beat', 'This position'], ['pick', 'Chosen positions'], ['song', 'This song'], ['show', 'The whole show']]
    : [['beat', 'This beat'], ['pick', 'Chosen beats'], ['scene', `This ${lvLower(1)}`], ['act', `This ${lvLower(0)}`], ['show', 'The whole show']];
}
// Every beat (position) in show order: [{ act, scene, beat }]
function bpAll() { return pbSeq('show', null); }
function bpList(o) {
  o = o || bp;
  if (o.range === 'beat') return [o.x];
  if (o.range === 'pick') return bpAll().filter(y => o.picked.has(y.beat.id));
  return pbSeq(o.range, o.x);
}
function bpWord(n) { const w = twoLv() ? 'position' : 'beat'; return n == null ? w : `${n} ${w}${n === 1 ? '' : 's'}`; }

// ── Opening (print.js openPrint hands blocking here) ──────────────────
function bpOpenPrint() {
  if (mode !== 'setups') setMode('setups');
  const x = pbHere() || bpAll()[0];
  if (!x) { toast(`Add ${twoLv() ? 'a song and its positions' : 'an act, a scene and its beats'} first, then print them.`, 'err'); return; }
  pbStop();
  const showing = !!pbHere();
  bp = { x, range: showing ? 'beat' : 'show', picked: new Set([x.beat.id]), view: x.beat.view === 'singers' ? 'singers' : 'director',
    names: !!flStage().names, legend: true, roster: false, where: false, orient: 'landscape', perPage: 1 };
  bpRender();
  prOverlay.classList.add('open');
}
function bpClose() { prOverlay.classList.remove('open'); prBody.innerHTML = ''; bp = null; }

function bpRender() {
  const list = bpList();
  const radio = (name, val, cur, label, hint) => `<label class="pr-kind"><input type="radio" name="${name}" value="${val}"${cur === val ? ' checked' : ''}> ${esc(label)}${hint ? ` <span>${esc(hint)}</span>` : ''}</label>`;
  const where = r => r === 'beat' ? (twoLv() ? bp.x.scene.name : `${bp.x.scene.name} · ${bp.x.beat.name}`) : r === 'scene' ? bp.x.scene.name : r === 'act' || r === 'song' ? bp.x.act.name : r === 'show' ? bpWord(bpAll().length) : '';
  let picks = '';
  if (bp.range === 'pick') {
    const all = bpAll();
    let last = '';
    picks = `<div class="prt-picks mi-scroll">${all.map(y => {
      const head = twoLv() ? y.act.id : y.scene.id;
      const h = head !== last ? `<div class="bp-ph">${esc(twoLv() ? y.act.name : `${y.act.name} › ${y.scene.name}`)}</div>` : '';
      last = head;
      return h + `<label class="f-check"><input type="checkbox" data-bpick="${esc(y.beat.id)}"${bp.picked.has(y.beat.id) ? ' checked' : ''}> ${esc(twoLv() ? `${y.scene.name}${y.scene.measure ? ` · m. ${y.scene.measure}` : ''}` : y.beat.name)}</label>`;
    }).join('')}</div>`;
  }
  prBody.innerHTML = `
    <div class="prt-side">
      <div class="modal-title">Print &amp; PDF</div>
      <div class="modal-sub">${esc(ens.name || untitledName(ens.kind))}</div>
      <div class="prt-sec"><div class="mi-label">What</div>
        ${bpRanges().map(([v, l]) => radio('bpWhat', v, bp.range, l, where(v)) + (v === 'pick' ? picks : '')).join('')}
      </div>
      <div class="prt-sec"><div class="mi-label">View</div>
        ${radio('bpView', 'director', bp.view, 'Director View', 'as the audience sees it')}
        ${radio('bpView', 'singers', bp.view, "Performers' View", 'as the performers see it')}
        ${radio('bpView', 'both', bp.view, 'Both', 'a drawing of each')}
      </div>
      <div class="prt-sec"><div class="mi-label">Circles</div>
        ${radio('bpNames', 'labels', bp.names ? 'names' : 'labels', 'Labels only')}
        ${radio('bpNames', 'names', bp.names ? 'names' : 'labels', 'Full names', 'under every circle')}
      </div>
      <div class="prt-sec"><div class="mi-label">Extras</div>
        <label class="f-check"><input type="checkbox" id="bpLegend"${bp.legend ? ' checked' : ''}> ${ens.kind === 'dramatic' ? 'Billing' : 'Part'} legend</label>
        <label class="f-check"><input type="checkbox" id="bpRoster"${bp.roster ? ' checked' : ''}> Full Name &amp; Label Listing <span class="f-hint inline">A–Z, at the end</span></label>
        <label class="f-check"><input type="checkbox" id="bpWhere"${bp.where ? ' checked' : ''}> Where everyone stands <span class="f-hint inline">each ${bpWord()}, at the end</span></label>
      </div>
      <div class="prt-sec"><div class="mi-label">Paper</div>
        <div class="seg" role="group">${['landscape', 'portrait'].map(o => `<button class="mi-btn seg-btn${bp.orient === o ? ' on' : ''}" data-bporient="${o}">${o === 'landscape' ? 'Landscape' : 'Portrait'}</button>`).join('')}</div>
        ${bp.orient === 'portrait' ? `<div class="bp-per"><span class="mi-label">On each page</span><div class="seg" role="group">${[1, 2].map(k => `<button class="mi-btn seg-btn${bp.perPage === k ? ' on' : ''}" data-bpper="${k}">${k}</button>`).join('')}</div></div>` : ''}
        <div class="f-hint">US Letter. Inactive members are left off.</div>
      </div>
      <div class="tb-fill"></div>
      <div class="prt-count" id="prCount"></div>
      <div class="modal-btns">
        <button class="mi-btn" id="bpCancel">Cancel</button>
        <button class="mi-btn" id="bpPrint"${list.length ? '' : ' disabled'}>Print…</button>
        <button class="mi-btn mi-btn-go" id="bpPdf" style="padding:9px 18px"${list.length ? '' : ' disabled'}>Save PDF</button>
      </div>
    </div>
    <div class="prt-preview"><iframe id="prFrame" title="Preview"></iframe></div>`;
  bpPreview();
}
function bpOpts() {
  return { view: bp.view, names: bp.names, legend: bp.legend, roster: bp.roster, where: bp.where, orient: bp.orient, perPage: bp.orient === 'portrait' ? bp.perPage : 1 };
}
function bpPreview() {
  const frame = document.getElementById('prFrame');
  if (!frame) return;
  const list = bpList(), doc = bpDocument(list, bpOpts());
  const pages = (doc.match(/class="pp-page /g) || []).length;
  document.getElementById('prCount').textContent = list.length ? `${bpWord(list.length)} · ${pages} page${pages === 1 ? '' : 's'}` : 'Nothing chosen to print.';
  frame.onload = () => {
    try {
      const d = frame.contentDocument;
      const pageW = (bp && bp.orient === 'portrait' ? 7.7 : 10.2) * 96 + 40;
      const st = d.createElement('style');
      st.textContent = `@media screen { html { zoom: ${Math.min(1, (frame.clientWidth - 24) / pageW).toFixed(3)}; } }`;
      d.head.appendChild(st);
    } catch (_) {}
  };
  frame.srcdoc = doc;
}
prBody.addEventListener('change', e => {
  if (!bp) return;
  const t = e.target;
  if (t.name === 'bpWhat') { bp.range = t.value; if (bp.range === 'pick' && !bp.picked.size) bp.picked.add(bp.x.beat.id); bpRender(); return; }
  if (t.name === 'bpView') bp.view = t.value;
  else if (t.name === 'bpNames') bp.names = t.value === 'names';
  else if (t.id === 'bpLegend') bp.legend = t.checked;
  else if (t.id === 'bpRoster') bp.roster = t.checked;
  else if (t.id === 'bpWhere') bp.where = t.checked;
  else if (t.dataset.bpick) { if (t.checked) bp.picked.add(t.dataset.bpick); else bp.picked.delete(t.dataset.bpick); const keep = document.querySelector('.prt-picks') && document.querySelector('.prt-picks').scrollTop; bpRender(); const pk = document.querySelector('.prt-picks'); if (pk && keep) pk.scrollTop = keep; return; }
  else return;
  bpPreview();
});
prBody.addEventListener('click', e => {
  if (!bp) return;
  const o = e.target.closest('[data-bporient]');
  if (o) { bp.orient = o.dataset.bporient; bpRender(); return; }
  const k = e.target.closest('[data-bpper]');
  if (k) { bp.perPage = +k.dataset.bpper === 2 ? 2 : 1; bpRender(); return; }
  if (e.target.id === 'bpCancel') bpClose();
  else if (e.target.id === 'bpPrint') prPrintNow();
  else if (e.target.id === 'bpPdf') bpSavePdf();
});
function bpRangeTitle(o) {
  o = o || bp;
  const x = o.x;
  if (o.range === 'beat') return twoLv() ? `${x.act.name} - ${x.scene.name}` : `${x.act.name} - ${x.scene.name} - ${x.beat.name}`;
  if (o.range === 'pick') return `${ens.name || untitledName(ens.kind)} - chosen ${bpWord()}s`;
  if (o.range === 'scene') return `${x.act.name} - ${x.scene.name}`;
  if (o.range === 'act' || o.range === 'song') return x.act.name;
  return ens.name || untitledName(ens.kind);
}
async function bpSavePdf() {
  const list = bpList();
  if (!list.length) return;
  if (!ensPath) {
    const N = fileNoun();
    const ok = await ask(`Save the ${N} first?`, `The PDF goes into the ${N}’s reports folder, so the ${N} needs saving first.`,
      [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
    if (!ok || !(await saveEns(false))) return;
  }
  const btn = document.getElementById('bpPdf');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  let r;
  try { r = await bridge.reports.savePdf(bpDocument(list, bpOpts()), ensPath, bpRangeTitle() + '.pdf'); }
  catch (err) { r = { error: cleanErr(err) }; }
  if (btn) { btn.disabled = false; btn.textContent = 'Save PDF'; }
  if (!r || r.error) { toast((r && r.error) || 'Could not save the PDF.', 'err'); return; }
  bpClose();
  const ans = await ask(`Saved ${r.path.split(/[\\/]/).pop()}`, r.path, [
    { label: 'Close', value: '' }, { label: 'Show in Folder', value: 'reveal' }, { label: 'Open', value: 'open', cls: 'mi-btn-go' }], '');
  if (ans === 'open') bridge.reports.open(r.path);
  else if (ans === 'reveal') bridge.reports.reveal(r.path);
}

// ── The document ──────────────────────────────────────────────────────
// list: [{ act, scene, beat }]; o: { view, names, legend, roster, where, orient, perPage, printed }
function bpDocument(list, o) {
  const portrait = o.orient === 'portrait';
  const css = PR_CSS.replace('{ORIENT}', portrait ? 'portrait' : 'landscape')
    .replace(/\{PW\}/g, portrait ? '7.7' : '10.2').replace(/\{PH\}/g, portrait ? '10.15' : '7.65').replace('{COLS}', portrait ? '2' : '3') + BP_CSS;
  const views = o.view === 'both' ? ['director', 'singers'] : [o.view];
  const printed = o.printed || new Date().toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  const g = flGeom();
  const gN = Object.assign({}, g, { st: Object.assign({}, g.st, { names: !!o.names }) });
  // One frame for every drawing in a view, so the stage sits in the same place page to page
  const boxes = {};
  views.forEach(v => { list.forEach(y => { flEnsure(y.beat); const b = cvFitBox(y.beat, g, v); const B = boxes[v]; boxes[v] = !B ? b : { x: Math.min(B.x, b.x), y: Math.min(B.y, b.y), w: Math.max(B.x + B.w, b.x + b.w) - Math.min(B.x, b.x), h: Math.max(B.y + B.h, b.y + b.h) - Math.min(B.y, b.y) }; }); });
  const blocks = [];
  list.forEach(y => views.forEach(v => blocks.push({ y, v })));
  const per = portrait && o.perPage === 2 ? 2 : 1;
  let pages = '', n = 0;
  for (let i = 0; i < blocks.length; i += per) {
    const here = blocks.slice(i, i + per);
    const fill = per === 2 && here.length < 2 ? '<div class="bp-blk bp-empty"></div>' : '';   // the last one stays half a page, like the rest
    pages += `<div class="pp-page bp${per === 2 ? ' two' : ''}">${here.map(bk => bpBlock(bk.y, bk.v, gN, boxes[bk.v], o)).join('')}${fill}${prFoot(printed, ++n)}</div>`;
  }
  refreshLabels();
  if (o.where && list.length) pages += bpWherePages(list, portrait, printed, () => ++n);
  if (o.roster && list.length) pages += bpRosterPages(list, portrait, printed, () => ++n);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(ens.name || '')}</title>
<link rel="stylesheet" href="mi-fonts.css"><link rel="stylesheet" href="mistage.css">
<style>${css}</style></head><body>${pages || '<div class="pp-empty">Nothing chosen to print.</div>'}</body></html>`;
}
const BP_CSS = `
.pp-page.bp.two .bp-blk { flex: 1 1 0; }
.bp-blk { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.pp-page.bp.two .bp-blk + .bp-blk { margin-top: 10px; padding-top: 6px; border-top: 1px dashed #999; }
.pp-page.bp.two .bp-blk.bp-empty { border-top: none; }
.bp-notes { font-size: 12px; color: #333; margin-top: 3px; }
.bp-where { column-gap: 22px; margin-top: 10px; font-size: 11px; flex: 1; min-height: 0; }
.bp-sec { break-inside: avoid-column; margin-bottom: 10px; }
.bp-sec h3 { font-size: 13px; border-bottom: 1px solid #999; margin-bottom: 2px; }
.bp-sec div { display: flex; gap: 8px; line-height: 1.3; }
.bp-sec .nm { flex: 0 0 42%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bp-sec .at { color: #444; }
.bp-sec .off .at { color: #888; font-style: italic; }
`;
function bpHead(y, v) {
  const two = twoLv();
  const title = two ? `${y.scene.name}${y.scene.measure ? ` · m. ${y.scene.measure}` : ''}` : `${y.scene.name} · ${y.beat.name}`;
  const sub = `${ens.name || untitledName(ens.kind)} · ${y.act.name}`;
  const notes = (two ? y.scene.notes : y.beat.notes) || '';
  const right = v === 'singers' ? `Performers' View<span>as the performers see it, looking out</span>` : `Director View<span>as the director and the audience see it</span>`;
  return `<div class="pp-head"><div><div class="pp-title">${esc(title)}</div><div class="pp-sub">${esc(sub)}</div></div>
    <div class="pp-fill"></div><div class="pp-view">${right}</div></div>${notes.trim() ? `<div class="bp-notes">${esc(notes.trim())}</div>` : ''}`;
}
function bpBlock(y, v, g, box, o) {
  return `<div class="bp-blk">${bpHead(y, v)}<div class="pp-draw">${bpSvg(y, v, g, box)}</div>${o.legend ? bpLegend(y) : ''}</div>`;
}
// The drawing: the screen's, without the grid, selections or inactive members
function bpSvg(y, v, g, box) {
  const flip = v === 'singers', s = y.beat;
  const keep = cvSel;
  cvSel = null;
  try {
    flEnsure(s);
    refreshLabels(ens.kind === 'dramatic' ? y.scene.roleOverrides : null);
    let audY = g.bbox.maxY + 2;
    s.layout.markers.forEach(mk => { audY = Math.max(audY, mk.y + 3); });
    const aud = `<text class="aud" transform="translate(0 ${f2(audY)})${flip ? ' rotate(180)' : ''}">AUDIENCE</text>`;
    const circles = s.placements.map(pl => ({ pl, m: memberById(pl.memberId) })).filter(x => x.m && x.m.active && flValid(x.pl))
      .map(x => cvCircleSvg(s, x.m, flPoint(g, x.pl), flip, x.pl.wing ? 'off' : '', '', flNameSvg(g, x.m, flip))).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f2(box.x)} ${f2(box.y)} ${f2(box.w)} ${f2(box.h)}" preserveAspectRatio="xMidYMid meet">
      <g transform="${flip ? 'rotate(180)' : ''}"><g>${flDrawBase(s, g, flip)}</g>${aud}
        <g>${s.layout.markers.map(mk => cvMarkerSvg(mk, flip)).join('')}</g><g>${circles}</g></g></svg>`;
  } finally { cvSel = keep; }
}
// Who is in which billing / part on stage in this beat (and how many in the wings)
function bpLegend(y) {
  const s = y.beat, counts = new Map();
  let off = 0;
  s.placements.forEach(pl => {
    const m = memberById(pl.memberId);
    if (!m || !m.active || !flValid(pl)) return;
    if (pl.wing) { off++; return; }
    const pid = memberColorId(s, m) || '';
    counts.set(pid, (counts.get(pid) || 0) + 1);
  });
  const order = [...counts.keys()].sort((a, b) => partOrder(a) - partOrder(b));
  return `<div class="pp-legend">${order.map(pid => `<span><i style="background:${partColor(pid)}"></i>${esc(partName(pid) || (ens.kind === 'dramatic' ? 'No billing' : 'No part'))}<b>${counts.get(pid)}</b></span>`).join('')}
    ${off ? `<span>In the wings<b>${off}</b></span>` : ''}${!order.length && !off ? '<span>No one placed</span>' : ''}</div>`;
}
// Where everyone stands, every beat, at the end: name (role) and place, on stage first
function bpWherePages(list, portrait, printed, next) {
  const g = flGeom();
  const secs = list.map(y => {
    refreshLabels(ens.kind === 'dramatic' ? y.scene.roleOverrides : null);
    const rows = y.beat.placements.map(pl => ({ pl, m: memberById(pl.memberId) })).filter(x => x.m && x.m.active && flValid(x.pl))
      .sort((a, b) => (!!a.pl.wing - !!b.pl.wing) || sortName(a.m).localeCompare(sortName(b.m)))
      .map(x => `<div class="${x.pl.wing ? 'off' : ''}"><span class="nm">${esc(hoverName(x.m))}</span><span class="at">${esc(flWhere(g.st, x.pl))}</span></div>`).join('');
    const t = twoLv() ? `${y.act.name} · ${y.scene.name}${y.scene.measure ? ` · m. ${y.scene.measure}` : ''}` : `${y.act.name} › ${y.scene.name} · ${y.beat.name}`;
    return `<div class="bp-sec"><h3>${esc(t)}</h3>${rows || '<div class="at">No one placed</div>'}</div>`;
  });
  refreshLabels();
  const head = `<div class="pp-head"><div><div class="pp-title">Where everyone stands</div><div class="pp-sub">${esc(ens.name || untitledName(ens.kind))}</div></div>
    <div class="pp-fill"></div><div class="pp-view">${bpWord(list.length)}<span>across from center (SL / SR, the number line), feet upstage, platform</span></div></div>`;
  // The browser flows the sections into columns; a long show runs onto more pages by chunks
  const perPage = portrait ? 4 : 6;
  let out = '';
  for (let i = 0; i < secs.length; i += perPage) {
    out += `<div class="pp-page where">${head}<div class="bp-where" style="column-count:${portrait ? 2 : 3}">${secs.slice(i, i + perPage).join('')}</div>${prFoot(printed, next())}</div>`;
  }
  return out;
}
// Full Name & Label Listing: print.js's table, with each person's role in Dramatic files
function bpRosterPages(list, portrait, printed, next) {
  const ids = new Set();
  list.forEach(y => y.beat.placements.forEach(pl => { const m = memberById(pl.memberId); if (m && m.active) ids.add(m.id); }));
  const people = ens.members.filter(m => ids.has(m.id)).sort((a, b) => sortName(a).localeCompare(sortName(b)));
  const drama = ens.kind === 'dramatic';
  const head = `<div class="pp-head"><div><div class="pp-title">Names &amp; Labels</div><div class="pp-sub">${esc(ens.name || untitledName(ens.kind))}</div></div>
    <div class="pp-fill"></div><div class="pp-view">${people.length} ${people.length === 1 ? 'person' : 'people'}<span>A–Z by last name${drama ? ' · usual roles' : ''}</span></div></div>`;
  const rowsPer = portrait ? 46 : 32, cols = drama ? 2 : (portrait ? 2 : 3);
  const per = rowsPer * cols;
  let out = '';
  for (let i = 0; i < Math.max(1, people.length); i += per) {
    const chunk = people.slice(i, i + per), r = Math.ceil(chunk.length / cols);
    const th = Array.from({ length: cols }, (_, c) => `<th${c ? ' class="gap"' : ''}>Name</th>${drama ? '<th>Role</th>' : ''}<th>Label</th>`).join('');
    let trs = '';
    for (let k = 0; k < r; k++) {
      let tds = '';
      for (let c = 0; c < cols; c++) {
        const m = chunk[c * r + k];
        tds += m ? `<td${c ? ' class="gap"' : ''}>${esc(fullName(m) || '(no name)')}</td>${drama ? `<td>${esc(roleText(m))}</td>` : ''}<td class="lb">${esc(labelOf(m))}</td>`
          : `<td${c ? ' class="gap"' : ''}></td>${drama ? '<td></td>' : ''}<td></td>`;
      }
      trs += `<tr>${tds}</tr>`;
    }
    const cg = Array.from({ length: cols }, () => `<col>${drama ? '<col>' : ''}<col style="width:4.6em">`).join('');
    out += `<div class="pp-page roster">${head}<div class="pp-rwrap">${people.length ? `<table class="pp-roster" style="font-size:12px"><colgroup>${cg}</colgroup><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>` : '<div class="pp-empty">No one placed.</div>'}</div>${prFoot(printed, next())}</div>`;
  }
  return out;
}

function bpReset() { bp = null; }                                   // print.js prClose

// ── Share for blocking (share.js calls these) ─────────────────────────
// One share (PDF, Drive link, QR) for each choice: the whole show, an act, a scene, a song
function bshKeys(x) {
  const out = [['show', 'The whole show']];
  if (!x) return out;
  if (twoLv()) out.push([`song:${x.act.id}`, `This song (${x.act.name})`]);
  else { out.push([`act:${x.act.id}`, `This ${lvLower(0)} (${x.act.name})`]); out.push([`scene:${x.scene.id}`, `This ${lvLower(1)} (${x.act.name} › ${x.scene.name})`]); }
  return out;
}
function bshTarget(key) {
  const [k, id] = String(key).split(':');
  let list = () => bpAll(), name = ens.name || untitledName(ens.kind);
  if (k === 'act' || k === 'song') { const a = actById(id); if (a) { name = a.name; list = () => pbSeq(k, { act: a, scene: a.scenes[0] }); } }
  if (k === 'scene') { const x = sceneById(id); if (x) { name = `${x.act.name} - ${x.scene.name}`; list = () => pbSeq('scene', x); } }
  return { blk: true, key, name, date: '', list,
    get share() { return (ens.blockShare || {})[key] || null; },
    set share(v) { if (!ens.blockShare) ens.blockShare = {}; ens.blockShare[key] = v; } };
}
function bshDocument(p, printed) {
  return bpDocument(p.list(), { view: 'singers', names: true, legend: true, roster: false, where: true, orient: 'landscape', perPage: 1, printed });
}
function bshOpen() {
  if (mode !== 'setups') setMode('setups');
  const x = pbHere() || bpAll()[0];
  if (!x) { toast(`Add ${twoLv() ? 'a song and its positions' : 'an act, a scene and its beats'} first, then share them.`, 'err'); return; }
  pbStop();
  sh = { blk: true, x, key: 'show', urlDraft: '' };
  sh.urlDraft = (shPerf().share && shPerf().share.url) || '';
  shRender();
  shOverlay.classList.add('open');
}
function bshChooserHtml() {
  return `<div class="sh-what"><span class="mi-label">What to share</span>${bshKeys(sh.x).map(([k, l]) => `<label class="pr-kind"><input type="radio" name="bshWhat" value="${esc(k)}"${sh.key === k ? ' checked' : ''}> ${esc(l)} <span>${bpWord(bshTarget(k).list().length)}${bshTarget(k).share && bshTarget(k).share.url ? ' · linked' : ''}</span></label>`).join('')}
    <div class="f-hint">Each has its own PDF, Drive link and QR code.</div></div>`;
}
shBody.addEventListener('change', e => {
  if (!sh || !sh.blk || e.target.name !== 'bshWhat') return;
  sh.key = e.target.value;
  const S = shPerf().share;
  sh.urlDraft = (S && S.url) || '';
  shRender();
});
function normalizeBlockShare(raw) {
  const out = {}, s = v => (v == null ? '' : String(v));
  if (raw && typeof raw === 'object') Object.keys(raw).forEach(k => {
    const v = raw[k];
    if (!/^(show|act:|scene:|song:)/.test(k) || !v || typeof v !== 'object') return;
    out[k] = { url: s(v.url), savedAt: s(v.savedAt), hash: s(v.hash), file: s(v.file), path: s(v.path) };
  });
  return out;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { bpList };
