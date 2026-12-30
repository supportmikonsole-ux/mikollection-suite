'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKostume: Pieces (Phase 4, MiKostume_Phase4_Plan.md §7)
   What a look is made of: type, description, color, size, tag, source,
   status (Decision 17), location, cost, notes. One piece can be in
   several looks (a shared look, or a Split copy). Pieces are the design
   ("Red sequin dress"); the numbered garments of Phase 2 stay separate
   (Mike, 2026-11-01).
   Phase 5: photos on the piece card (Add Photo…, drag or paste; JPEG),
   the board pictures linked to it as its Source, and a thumbnail in the
   list.
   - The Pieces view: list (click-to-sort headings, filters, Ctrl / Shift
     to pick several and set their status at once) and the piece card
   - Utilities ▸ Piece Types…, Export Pieces CSV
   Phase 6: the piece card's To-dos (fittings.js).
   Loaded after plot.js.
   ════════════════════════════════════════════════════════════════════ */

let pcSel = null;                       // the piece on the card
let pcPicked = new Set();               // several picked (Ctrl / Shift click)
let pcAnchor = null;
let pcF = { type: '*', status: '*' };
let pcSort = { key: 'status', dir: 1 };
let pcOrder = [];
let pcSticky = null;
const pcSearchEl = document.getElementById('pcSearch');
const pcListEl = document.getElementById('pcList');
const pcCardEl = document.getElementById('pcCard');
const PC_SORT_KEY = 'mikostume.pieceSort';
try { const v = JSON.parse(localStorage.getItem(PC_SORT_KEY) || 'null'); if (v && v.key) pcSort = { key: String(v.key), dir: v.dir === -1 ? -1 : 1 }; } catch (_) {}

function piecesReset() { pcSel = null; pcPicked = new Set(); pcAnchor = null; pcF = { type: '*', status: '*' }; pcSearchEl.value = ''; pcSticky = null; pcResort(); }

function pieceLooks(p) { return doc.looks.filter(l => l.pieceIds.includes(p.id)); }
function pieceWearers(p) { return [...new Set(pieceLooks(p).flatMap(l => l.ownerIds))]; }
function pieceWornText(p) {
  const looks = pieceLooks(p);
  if (!looks.length) return '';
  return looks.map(l => `${l.name}${l.ownerIds.length ? ' (' + l.ownerIds.map(ownerName).join(', ') + ')' : ''}`).join('; ');
}
const STATUS_RANK = new Map(PIECE_STATUSES.map((s, i) => [s.id, i]));
const PC_COLS = [
  { key: 'tag', label: 'Tag' }, { key: 'desc', label: 'Description' }, { key: 'type', label: 'Type' },
  { key: 'status', label: 'Status' }, { key: 'worn', label: 'Look · worn by' }, { key: 'source', label: 'Source' }
];
function pcValue(p, k) {
  if (k === 'status') return STATUS_RANK.get(p.status);
  if (k === 'worn') return pieceWornText(p).toLowerCase() || '￿';
  return String(p[k] || '').toLowerCase() || '￿';
}
function pcCompare(a, b) {
  const x = pcValue(a, pcSort.key), y = pcValue(b, pcSort.key);
  const c = typeof x === 'number' ? x - y : x.localeCompare(y, undefined, { numeric: true });
  return (c * pcSort.dir) || a.desc.toLowerCase().localeCompare(b.desc.toLowerCase()) || a.added.localeCompare(b.added);
}
function pcResort() { pcOrder = doc.pieces.slice().sort(pcCompare).map(p => p.id); }
function pcSortBy(k) {
  pcSort = pcSort.key === k ? { key: k, dir: -pcSort.dir } : { key: k, dir: 1 };
  try { localStorage.setItem(PC_SORT_KEY, JSON.stringify(pcSort)); } catch (_) {}
  pcResort(); renderPiecesList();
}
function pcMatches(p) {
  if (pcF.type !== '*' && p.type !== pcF.type) return false;
  if (pcF.status === 'shop' && !['needed', 'sourcing'].includes(p.status)) return false;
  if (pcF.status === 'nolook' && pieceLooks(p).length) return false;
  if (!['*', 'shop', 'nolook'].includes(pcF.status) && p.status !== pcF.status) return false;
  const q = pcSearchEl.value.trim().toLowerCase();
  if (!q) return true;
  const hay = [p.tag, p.desc, p.type, p.color, p.size, p.source, p.location, p.notes, statusLabel(p.status), pieceWornText(p), ...p.photos.map(ph => ph.caption)].join(' ').toLowerCase();
  return q.split(/\s+/).every(w => hay.includes(w));
}
function visiblePieces() {
  const known = new Set(pcOrder);
  const all = pcOrder.map(pieceById).filter(Boolean).concat(doc.pieces.filter(p => !known.has(p.id)));   // added since the last sort: at the bottom
  return all.filter(p => p.id === pcSticky || pcMatches(p));
}

function renderPieces() {
  if (!hasPlot()) return;
  renderPiecesFilters();
  if (mode !== 'pieces') return;
  renderPiecesList();
  renderPiecesCard();
}
function renderPiecesFilters() {
  const types = [...new Set(doc.pieceTypes.concat(doc.pieces.map(p => p.type)))];
  if (pcF.type !== '*' && !types.includes(pcF.type)) pcF.type = '*';
  const tSel = document.getElementById('pcType');
  tSel.innerHTML = `<option value="*">All types</option>` + types.map(t => `<option value="${esc(t)}"${pcF.type === t ? ' selected' : ''}>${esc(t)} (${doc.pieces.filter(p => p.type === t).length})</option>`).join('');
  const n = f => doc.pieces.filter(f).length;
  const sSel = document.getElementById('pcStatus');
  sSel.innerHTML = `<option value="*">Every status (${doc.pieces.length})</option>
    <option value="shop"${pcF.status === 'shop' ? ' selected' : ''}>Shopping: Needed + Sourcing (${n(p => ['needed', 'sourcing'].includes(p.status))})</option>
    <option value="nolook"${pcF.status === 'nolook' ? ' selected' : ''}>In no look (${n(p => !pieceLooks(p).length)})</option>` +
    PIECE_STATUSES.map(s => `<option value="${s.id}"${pcF.status === s.id ? ' selected' : ''}>${esc(s.label)} (${n(p => p.status === s.id)})</option>`).join('');
}
function renderPiecesList() {
  document.getElementById('pcHead').innerHTML = PC_COLS.map(c => `<span><button class="sort-h${pcSort.key === c.key ? ' on' : ''}" data-pcsort="${c.key}" title="Sort by ${esc(c.label.toLowerCase())}">${esc(c.label)}${pcSort.key === c.key ? `<span class="sort-arrow">${pcSort.dir > 0 ? '▲' : '▼'}</span>` : ''}</button></span>`).join('');
  const list = visiblePieces();
  document.getElementById('pcCount').textContent = `${list.length} of ${doc.pieces.length} piece${doc.pieces.length === 1 ? '' : 's'}`;
  if (!doc.pieces.length) {
    pcListEl.innerHTML = `<div class="p-empty">No pieces yet.<br>Add them to a look (Plot ▸ a look’s card), or use <b>+ Piece</b>.</div>`;
    return;
  }
  if (!list.length) { pcListEl.innerHTML = '<div class="p-empty">No pieces match.</div>'; return; }
  pcListEl.innerHTML = list.map(p => `<div class="w-row pc-row${p.id === pcSel ? ' sel' : ''}${pcPicked.has(p.id) ? ' picked' : ''}" data-pc="${esc(p.id)}">
    <span class="p-cell mono">${esc(p.tag) || '<span class="p-none">—</span>'}</span>
    <span class="p-cell pc-desc">${pieceThumbHtml(p)}<span class="pc-dt"><b>${esc(p.desc || '(no description)')}</b>${p.color ? ` <span class="p-none">${esc(p.color)}</span>` : ''}</span></span>
    <span class="p-cell">${esc(p.type)}</span>
    <span class="p-cell"><span class="pc-st st-${p.status}">${esc(statusLabel(p.status))}</span></span>
    <span class="p-cell${pieceLooks(p).length ? '' : ' dim'}">${esc(pieceWornText(p) || 'in no look')}</span>
    <span class="p-cell">${esc(p.source)}</span></div>`).join('');
}
// The list's thumbnail: the piece's first photo, else its first linked Source picture (Phase 5)
function pieceThumbRel(p) {
  if (p.photos && p.photos.length) return p.photos[0].thumb || p.photos[0].file;
  const s = pieceSourcePictures(p.id)[0];
  return s ? s.it.thumb || s.it.file : '';
}
function pieceThumbHtml(p) {
  const rel = pieceThumbRel(p);
  return rel ? `<img class="pc-thumb" src="${esc(photoUrl(rel))}" alt="" draggable="false">` : '<span class="pc-thumb none"></span>';
}
function pcOptions(list, cur) {
  const all = cur && !list.includes(cur) ? list.concat([cur]) : list;
  return all.map(v => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
}
function renderPiecesCard() {
  if (pcPicked.size > 1) {
    const ps = [...pcPicked].map(pieceById).filter(Boolean);
    const st = [...new Set(ps.map(p => p.status))];
    pcCardEl.innerHTML = `<div class="cc-head"><div class="cc-title">${ps.length} pieces</div><div class="cc-sub">Ctrl-click to add or remove one, Shift-click for a range</div></div>
      <div class="f-row"><span class="mi-label">Status</span><select class="mi-select" data-pcm="status">${st.length > 1 ? '<option value="" selected disabled>(mixed)</option>' : ''}${PIECE_STATUSES.map(s => `<option value="${s.id}"${st.length === 1 && st[0] === s.id ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}</select></div>
      <div class="f-row"><span class="mi-label">Location</span><input class="mi-input" data-pcm="location" placeholder="Set for all ${ps.length}: e.g. Rack B" spellcheck="false"></div>
      <div class="cc-list">${ps.map(p => `<div class="cc-item" data-pc-one="${esc(p.id)}"><span class="pc-st st-${p.status}">${esc(statusLabel(p.status))}</span><span class="t-name">${esc(p.desc || '(no description)')}</span><span class="t-meta">${esc(p.type)}</span></div>`).join('')}</div>
      <div class="cc-actions"><div class="tb-fill"></div><button class="mi-btn mi-btn-stop" data-pc-act="delmany">Delete ${ps.length} Pieces</button></div>`;
    return;
  }
  const p = pieceById(pcSel);
  if (!p) {
    pcCardEl.innerHTML = `<div class="card-empty"><div>${doc.pieces.length ? 'Click a piece to see it. Ctrl-click or Shift-click to pick several and set their status together.' : 'Pieces are what each look is made of. Add them on a look’s card in the Plot, or with <b>+ Piece</b>.'}</div></div>`;
    return;
  }
  const looks = pieceLooks(p);
  const others = doc.looks.filter(l => !l.pieceIds.includes(p.id));
  pcCardEl.innerHTML = `<div class="cc-head"><div class="cc-sub">${esc(p.type)}${p.tag ? ' · ' + esc(p.tag) : ''}</div><div class="cc-title" id="pcTitle">${esc(p.desc || '(no description)')}</div></div>
    <div class="f-row"><span class="mi-label">Description</span><input class="mi-input" data-pf="desc" value="${esc(p.desc)}" placeholder="e.g. Red sequin dress" spellcheck="true"></div>
    <div class="f-row"><span class="mi-label">Type</span><select class="mi-select" data-pf="type">${pcOptions(doc.pieceTypes, p.type)}</select></div>
    <div class="f-row"><span class="mi-label">Status</span><select class="mi-select" data-pf="status">${PIECE_STATUSES.map(s => `<option value="${s.id}"${p.status === s.id ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}</select></div>
    <div class="f-row"><span class="mi-label">Tag</span><input class="mi-input pc-short" data-pf="tag" value="${esc(p.tag)}" placeholder="e.g. W-14" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Color</span><input class="mi-input" data-pf="color" value="${esc(p.color)}" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Size</span><input class="mi-input pc-short" data-pf="size" value="${esc(p.size)}" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Source</span><div><input class="mi-input" data-pf="source" value="${esc(p.source)}" list="dlPcSource" placeholder="Stock, Bought, Built, Rented, Borrowed, Actor’s own" spellcheck="false"><datalist id="dlPcSource">${PIECE_SOURCES.map(s => `<option value="${esc(s)}">`).join('')}</datalist></div></div>
    <div class="f-row"><span class="mi-label">Location</span><input class="mi-input" data-pf="location" value="${esc(p.location)}" placeholder="e.g. Rack B, Quick-change booth SL" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Cost</span><input class="mi-input pc-short" data-pf="cost" value="${esc(p.cost)}" placeholder="e.g. $24.99" spellcheck="false"></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-pf="notes" rows="3">${esc(p.notes)}</textarea></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:8px">Photos</span><div>${photoStripHtml(p.photos, '+ Add Photo…')}
      <div class="f-hint">Photos of the piece itself. Drag or paste pictures onto this card too.</div></div></div>
    ${(() => { const src = pieceSourcePictures(p.id); return src.length ? `<div class="f-row top"><span class="mi-label" style="padding-top:8px">From boards</span><div class="pc-src">${src.map(({ l, it }) =>
      `<div class="pc-srcrow"><button class="ph-tile sm" data-pc-board="${esc(l.id)}" title="Open the board"><img src="${esc(photoUrl(it.thumb || it.file))}" alt="" draggable="false"></button>
        <div class="pc-srct"><div>${esc(it.caption || 'Source picture')}${it.price ? ` · <b>${esc(it.price)}</b>` : ''}</div>
        <div class="t-meta">${esc(l.name)}${it.url ? ` · <button class="t-link" data-pc-url="${esc(it.url)}">${esc(shortUrl(it.url))}</button>` : ''}</div></div></div>`).join('')}</div></div>` : ''; })()}
    ${typeof todoMiniHtml === 'function' ? todoMiniHtml({ pieceId: p.id }) : ''}
    <div class="f-sep"></div>
    <div class="mi-label">In ${looks.length === 1 ? 'look' : 'looks'}</div>
    <div class="cc-list">${looks.map(l => `<div class="cc-item" data-pc-look="${esc(l.id)}" title="Open the look in the Plot"><span class="lk-dot" style="background:${l.color}"></span><span class="t-name">${esc(l.name)}</span><span class="t-meta">${esc(l.ownerIds.map(ownerName).join(', ') || 'worn by no one yet')}</span><button class="lk-x" data-pc-unlook="${esc(l.id)}" title="Take the piece out of this look">×</button></div>`).join('') || '<div class="f-static dim">In no look.</div>'}</div>
    ${others.length ? `<select class="mi-select lk-add-sel" data-pf="addlook"><option value="">+ Add to a look…</option>${others.map(l => `<option value="${esc(l.id)}">${esc(l.name)}${l.ownerIds.length ? ' · ' + esc(l.ownerIds.map(ownerName).slice(0, 3).join(', ')) : ''}</option>`).join('')}</select>` : ''}
    <div class="cc-actions"><button class="mi-btn" data-pc-act="dup" title="A copy in the same looks">Duplicate</button><div class="tb-fill"></div>
      <button class="mi-btn mi-btn-stop" data-pc-act="delete">Delete Piece</button></div>`;
}

function shortUrl(u) { try { const x = new URL(u); return x.hostname.replace(/^www\./, '') + (x.pathname.length > 1 ? '/…' : ''); } catch (_) { return u.slice(0, 40); } }

// ── Photos (Phase 5) ──────────────────────────────────────────────────
function pieceForPhotos() { return mode === 'pieces' && pcPicked.size <= 1 ? pieceById(pcSel) : null; }
async function addPiecePhotos(p, srcs) {
  const got = await importPictures(srcs, 'piece');
  if (!got.length || !pieceById(p.id)) return;
  got.forEach(g => p.photos.push({ id: g.id, file: g.file, thumb: g.thumb, caption: '' }));
  markDirty();
  renderPiecesList(); if (pcSel === p.id) renderPiecesCard();
  const small = got.filter(isSmallPicture).length;
  if (small) toast(`${small === 1 ? 'That photo is' : small + ' of them are'} small (under ${PH_SMALL} px).`, '');
}
function openPiecePhotos(p, i) {
  openPhotoViewer({ title: p.desc || 'Piece', list: p.photos, i,
    onCaption: (j, t) => { if (p.photos[j]) { p.photos[j].caption = t; markDirty(); } },
    onMove: (j, k) => { const [x] = p.photos.splice(j, 1); p.photos.splice(k, 0, x); markDirty(); },
    onDelete: j => { p.photos.splice(j, 1); markDirty(); },
    onClose: () => { renderPiecesList(); if (pcSel === p.id) renderPiecesCard(); } });
}
photoDropZone(pcCardEl, () => !!pieceForPhotos(), srcs => addPiecePhotos(pieceForPhotos(), srcs));

function pcSelect(id, scroll) {
  pcSel = id; pcSticky = id;
  renderPiecesList(); renderPiecesCard();
  if (scroll) { const r = pcListEl.querySelector(`[data-pc="${CSS.escape(id)}"]`); if (r) r.scrollIntoView({ block: 'nearest' }); }
}
// From a look's card in the Plot
function piecesOpen(id) {
  if (!pieceById(id)) return;
  pcPicked = new Set();
  setMode('pieces');
  if (!pcMatches(pieceById(id))) { pcF = { type: '*', status: '*' }; pcSearchEl.value = ''; renderPiecesFilters(); }
  pcSelect(id, true);
}
function addPieceCmd() {
  const p = newPiece({});
  pcPicked = new Set();
  markDirty();
  pcSelect(p.id, true);
  renderPiecesFilters();
  const d = pcCardEl.querySelector('[data-pf="desc"]'); if (d) d.focus();
}

pcListEl.addEventListener('click', e => {
  const r = e.target.closest('[data-pc]'); if (!r) return;
  const id = r.dataset.pc;
  if (e.ctrlKey || e.metaKey) {
    if (!pcPicked.size && pcSel) pcPicked.add(pcSel);
    pcPicked.has(id) ? pcPicked.delete(id) : pcPicked.add(id);
    pcAnchor = id;
    if (pcPicked.size === 1) { pcSel = [...pcPicked][0]; pcPicked = new Set(); }
    renderPiecesList(); renderPiecesCard(); return;
  }
  if (e.shiftKey && (pcAnchor || pcSel)) {
    const list = visiblePieces().map(p => p.id);
    const a = list.indexOf(pcAnchor || pcSel), b = list.indexOf(id);
    if (a >= 0 && b >= 0) { pcPicked = new Set(list.slice(Math.min(a, b), Math.max(a, b) + 1)); renderPiecesList(); renderPiecesCard(); return; }
  }
  pcPicked = new Set(); pcAnchor = id;
  pcSelect(id);
});
document.getElementById('pcHead').addEventListener('click', e => { const b = e.target.closest('[data-pcsort]'); if (b) pcSortBy(b.dataset.pcsort); });

pcCardEl.addEventListener('input', e => {
  const el = e.target, p = pieceById(pcSel);
  if (pcPicked.size > 1 && el.dataset.pcm === 'location') {
    pcPicked.forEach(id => { const x = pieceById(id); if (x) x.location = el.value; });
    markDirty(); queuePcList(); return;
  }
  if (!p || !el.dataset.pf || el.tagName === 'SELECT') return;
  p[el.dataset.pf] = el.value;
  pcSticky = p.id;
  markDirty();
  if (el.dataset.pf === 'desc') document.getElementById('pcTitle').textContent = p.desc || '(no description)';
  queuePcList();
});
let pcQueued = false;
function queuePcList() { if (pcQueued) return; pcQueued = true; requestAnimationFrame(() => { pcQueued = false; renderPiecesList(); }); }
pcCardEl.addEventListener('change', e => {
  const el = e.target;
  if (pcPicked.size > 1) {
    if (el.dataset.pcm === 'status') { pcPicked.forEach(id => { const x = pieceById(id); if (x) x.status = okStatus(el.value); }); markDirty(); renderPieces(); }
    return;
  }
  const p = pieceById(pcSel); if (!p) return;
  const f = el.dataset.pf;
  if (f === 'addlook') { const l = lookById(el.value); if (l && !l.pieceIds.includes(p.id)) l.pieceIds.push(p.id); markDirty(); renderPieces(); return; }
  if (f === 'type' || f === 'status') { p[f] = f === 'status' ? okStatus(el.value) : el.value; markDirty(); renderPieces(); return; }
  if (f && el.tagName !== 'SELECT') {
    const v = f === 'notes' ? el.value.replace(/\s+$/, '') : el.value.trim();
    p[f] = v; if (el.value !== v) el.value = v;
    renderPiecesList();
  }
});
pcCardEl.addEventListener('click', async e => {
  const t = e.target;
  const one = t.closest('[data-pc-one]');
  if (one) { pcPicked = new Set(); pcSelect(one.dataset.pcOne, true); return; }
  const p = pieceById(pcSel);
  const un = t.closest('[data-pc-unlook]');
  if (un && p) { const l = lookById(un.dataset.pcUnlook); if (l) { l.pieceIds = l.pieceIds.filter(x => x !== p.id); boardForgetPiece(p.id, l.id); } markDirty(); renderPieces(); return; }
  const phi = t.closest('[data-ph-i]');
  if (phi && p) { openPiecePhotos(p, +phi.dataset.phI); return; }
  if (t.closest('[data-ph-add]') && p) { const srcs = await picturesFromChoose('Add Photos of the Piece'); if (srcs.length) addPiecePhotos(p, srcs); return; }
  const pb = t.closest('[data-pc-board]');
  if (pb) { setMode('plot'); plotSelect({ kind: 'look', id: pb.dataset.pcBoard }); openBoard(pb.dataset.pcBoard); return; }
  const pu = t.closest('[data-pc-url]');
  if (pu) { bridge.openLink(pu.dataset.pcUrl); return; }
  const lk = t.closest('[data-pc-look]');
  if (lk) { setMode('plot'); plotSelect({ kind: 'look', id: lk.dataset.pcLook }); return; }
  const a = t.closest('[data-pc-act]'); if (!a) return;
  if (a.dataset.pcAct === 'dup' && p) {
    const c = newPiece(Object.assign({}, p, { id: uid(), added: new Date().toISOString(), desc: p.desc ? p.desc + ' (copy)' : '',
      photos: p.photos.map(ph => Object.assign({}, ph, { id: uid() })) }));            // the same picture files
    pieceLooks(p).forEach(l => l.pieceIds.push(c.id));
    markDirty(); pcSelect(c.id, true); renderPiecesFilters();
  } else if (a.dataset.pcAct === 'delete' && p) {
    deletePieces([p]);
  } else if (a.dataset.pcAct === 'delmany') {
    deletePieces([...pcPicked].map(pieceById).filter(Boolean));
  }
});
async function deletePieces(list) {
  const inLooks = list.filter(p => pieceLooks(p).length).length;
  const ok = await ask(list.length === 1 ? `Delete “${list[0].desc || 'this piece'}”?` : `Delete ${list.length} pieces?`,
    inLooks ? `${inLooks === 1 && list.length === 1 ? 'It comes' : `${inLooks} of them come`} out of ${inLooks === 1 && list.length === 1 ? 'its looks' : 'their looks'} too.` : '',
    [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const ids = new Set(list.map(p => p.id));
  const vis = visiblePieces();
  const i = vis.findIndex(p => ids.has(p.id));
  ids.forEach(id => { if (typeof todoForgetPiece === 'function') todoForgetPiece(id); });   // fittings.js: before the piece goes, so its to-dos keep its name
  doc.pieces = doc.pieces.filter(p => !ids.has(p.id));
  doc.looks.forEach(l => { l.pieceIds = l.pieceIds.filter(x => !ids.has(x)); });
  ids.forEach(id => boardForgetPiece(id));
  const next = vis.slice(i).find(p => !ids.has(p.id)) || vis.slice(0, i).reverse().find(p => !ids.has(p.id));
  pcSel = next ? next.id : null; pcPicked = new Set();
  markDirty();
  renderPieces();
}

// Utilities ▸ Piece Types…
async function openPieceTypes() {
  if (!hasPlot()) return;
  const v = await plDialog({ title: 'Piece Types', sub: 'One per line, in the order the menus show them. Pieces keep their type if it is taken off the list.',
    html: `<textarea class="mi-input pl-paste" id="pcTypesText" rows="12">${esc(doc.pieceTypes.join('\n'))}</textarea>
      <div class="f-hint"><button class="t-link" id="pcTypesPreset">Put back the usual list</button></div>`,
    ok: 'Save', value: () => document.getElementById('pcTypesText').value });
  if (v == null) return;
  const list = [...new Set(v.split(/\r?\n/).map(x => x.trim()).filter(Boolean))];
  doc.pieceTypes = list.length ? list : PIECE_TYPES_PRESET.slice();
  markDirty();
  renderPieces();
}
document.getElementById('plBody').addEventListener('click', e => {
  if (e.target.id === 'pcTypesPreset') document.getElementById('pcTypesText').value = PIECE_TYPES_PRESET.join('\n');
});

// Utilities ▸ Export Pieces CSV (reports/Pieces.csv)
async function exportPiecesCsv() {
  if (!hasPlot()) return;
  if (!docPath) {
    const ok = await ask(`Save the ${fileNoun()} first?`, `The CSV goes into the reports folder, so the ${fileNoun()} needs saving first.`,
      [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
    if (!ok || !(await saveDoc(false))) return;
  }
  const head = ['Tag', 'Description', 'Type', 'Status', 'Color', 'Size', 'Source', 'Location', 'Cost', 'Looks', isProd() ? 'Tracks' : 'Singers', 'Notes'];
  const rows = doc.pieces.slice().sort((a, b) => STATUS_RANK.get(a.status) - STATUS_RANK.get(b.status) || a.desc.localeCompare(b.desc)).map(p =>
    [p.tag, p.desc, p.type, statusLabel(p.status), p.color, p.size, p.source, p.location, p.cost, pieceLooks(p).map(l => l.name).join('; '), pieceWearers(p).map(ownerName).join('; '), p.notes]);
  const text = [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  let r;
  try { r = await bridge.reports.saveText(text, docPath, 'Pieces.csv'); } catch (err) { r = { error: cleanErr(err) }; }
  if (r.error) { toast(r.error, 'err'); return; }
  const ans = await ask('Saved Pieces.csv', r.path, [{ label: 'Close', value: '' }, { label: 'Show in Folder', value: 'reveal' }, { label: 'Open', value: 'open', cls: 'mi-btn-go' }], '');
  if (ans === 'open') bridge.reports.open(r.path); else if (ans === 'reveal') bridge.reports.reveal(r.path);
}

// Toolbar and keys
document.getElementById('btnModePieces').addEventListener('click', () => setMode('pieces'));
document.getElementById('btnAddPiece').addEventListener('click', addPieceCmd);
pcSearchEl.addEventListener('input', () => { pcSticky = null; renderPiecesList(); });
document.getElementById('pcType').addEventListener('change', e => { pcF.type = e.target.value; pcSticky = null; renderPiecesList(); });
document.getElementById('pcStatus').addEventListener('change', e => { pcF.status = e.target.value; pcSticky = null; renderPiecesList(); });
document.getElementById('miPieceTypes').addEventListener('click', openPieceTypes);
document.getElementById('miPiecesCsv').addEventListener('click', exportPiecesCsv);

function piecesKeydown(e, ctrl) {
  if (mode !== 'pieces') return false;
  if (anyWindowOpen()) return false;
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); addPieceCmd(); return true; }
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); pcSearchEl.focus({ preventScroll: true }); pcSearchEl.select(); return true; }
  if (e.key === 'Escape' && e.target === pcSearchEl && pcSearchEl.value) { e.preventDefault(); pcSearchEl.value = ''; renderPiecesList(); return true; }
  if (isField(e.target)) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const list = visiblePieces(); if (!list.length) return true;
    e.preventDefault();
    let i = list.findIndex(p => p.id === pcSel);
    i = i < 0 ? (e.key === 'ArrowDown' ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    pcPicked = new Set(); pcSelect(list[i].id, true);
    return true;
  }
  return false;
}
