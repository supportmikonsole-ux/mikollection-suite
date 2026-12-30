'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKostume: performance wear (Phase 2, MiKostume_Phase2_Plan.md)
   - Numbered items (Robe 14, Stole 14…) and kits that go together
   - Two steps (Mike, 2026-11-01): an item is ASSIGNED to a person
     (theirs for the year), then HANDED OUT and CHECKED IN on concert
     days; the assignment stays between concerts until it is ended
   - Condition and notes on every hand-out and check-in (Decision 12)
   - The Wear view (list + card), the Performance wear section of the
     person card, and the windows: Add a Run, Kits by Number, Assign,
     Hand Out, Check In, Wear Types
   Phase 5: one photo per garment (Mike, 2026-11-03): on the card (Add /
   Replace / Remove, drag or paste), in the list (Photos on / off) and in
   the Inventory print. JPEG, in photos/wear/.
   Fast check-in / check-out is fast.js; printing is print.js.
   Loaded after app.js and setup.js, before mikast.js.
   ════════════════════════════════════════════════════════════════════ */

// Garment types by kind of file (Mike, 2026-11-01: the concert list stays out of plays and musicals)
const GARMENT_PRESETS = {
  choir:      ['Robe', 'Stole', 'Concert dress', 'Tux jacket', 'Tux pants', 'Vest', 'Bow tie', 'Cummerbund', 'Shirt', 'Other'],
  showchoir:  ['Dress', 'Skirt', 'Top', 'Vest', 'Shirt', 'Pants', 'Jacket', 'Tie', 'Shoes', 'Accessory', 'Other'],
  production: ['Dress', 'Gown', 'Skirt', 'Blouse', 'Shirt', 'Pants', 'Jacket', 'Coat', 'Vest', 'Suit', 'Hat', 'Shoes', 'Cape', 'Accessory', 'Other']
};
const WEAR_TYPES_PRESET = GARMENT_PRESETS.choir;               // files saved before 2026-11-01 22:15 had this list in every kind
function garmentPreset(kind) { return (GARMENT_PRESETS[kind] || GARMENT_PRESETS.choir).slice(); }
const CONDITIONS = ['Excellent', 'Good', 'Fair', 'Needs cleaning', 'Needs repair', 'Retired'];      // Mike, 2026-11-01: keep
const ATTENTION = new Set(['Needs cleaning', 'Needs repair']);
// The measurements that help pick a size, by type (anything else: height, chest, waist)
const SIZE_HELP = {
  'robe': ['height', 'chest', 'shoulder'],
  'stole': ['height'],
  'concert dress': ['chest', 'waist', 'hips', 'hollowHem', 'dress'],
  'tux jacket': ['chest', 'shoulder', 'armShoulder', 'blazer'],
  'tux pants': ['waist', 'hips', 'inseam', 'pant'],
  'vest': ['chest', 'waist'],
  'bow tie': ['neck', 'shirt'],
  'cummerbund': ['waist'],
  'shirt': ['neck', 'armBack', 'shirt'],
  'dress': ['chest', 'waist', 'hips', 'hollowHem', 'dress'],
  'gown': ['chest', 'waist', 'hips', 'hollowHem', 'dress'],
  'skirt': ['waist', 'hips', 'hollowHem'],
  'top': ['chest', 'waist', 'tshirt'],
  'blouse': ['chest', 'armBack', 'shirt'],
  'pants': ['waist', 'hips', 'inseam', 'pant'],
  'jacket': ['chest', 'shoulder', 'armShoulder', 'blazer'],
  'coat': ['chest', 'shoulder', 'armShoulder', 'blazer'],
  'suit': ['chest', 'waist', 'inseam', 'blazer', 'pant'],
  'tie': ['neck', 'shirt'],
  'hat': ['head'],
  'shoes': ['shoe'],
  'cape': ['height', 'shoulder', 'hollowHem']
};
function sizeHelpKeys(type) { return SIZE_HELP[String(type || '').trim().toLowerCase()] || ['height', 'chest', 'waist']; }

// ── Model ─────────────────────────────────────────────────────────────
function todayIso() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function okDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? String(s) : ''; }
function fmtDate(iso) {
  if (!okDate(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString();
}
function okCond(c) { return CONDITIONS.includes(c) ? c : 'Good'; }

function normalizeWearDoc(raw, out) {
  const s = v => (v == null ? '' : String(v));
  const personIds = new Set(out.people.map(p => p.id));
  out.wearTypes = [...new Set((Array.isArray(raw.wearTypes) ? raw.wearTypes : garmentPreset(out.kind)).map(t => s(t).trim()).filter(Boolean))];
  // A Show Choir or Play / Musical file that still has the concert list from before 2026-11-01 gets its own
  // kind's list (keeping any types its garments already use)
  const oldList = WEAR_TYPES_PRESET.join('|');
  if (out.kind !== 'choir' && out.wearTypes.join('|') === oldList) {
    const used = new Set((Array.isArray(raw.wear) ? raw.wear : []).map(w => w && s(w.type).trim()).filter(Boolean));
    out.wearTypes = [...new Set([...garmentPreset(out.kind), ...[...used]])];
  }
  out.wearNote = s(raw.wearNote);
  const seen = new Set(), keyTaken = new Set();
  const holder = o => o && typeof o === 'object' && personIds.has(s(o.personId))
    ? { personId: s(o.personId), date: okDate(o.date) || todayIso(), by: s(o.by), note: s(o.note), ...(o.cond ? { cond: okCond(o.cond) } : {}) } : null;
  out.wear = (Array.isArray(raw.wear) ? raw.wear : []).filter(w => w && typeof w === 'object').map(w => {
    const it = {
      id: s(w.id) || uid(), type: s(w.type).trim() || 'Other', number: s(w.number).trim(),
      size: s(w.size), length: s(w.length), desc: s(w.desc), condition: okCond(w.condition),
      kitId: s(w.kitId) || null, notes: s(w.notes), added: s(w.added) || new Date().toISOString(),
      photo: w.photo && typeof w.photo === 'object' && okPhotoRel(w.photo.file) ? { file: okPhotoRel(w.photo.file), thumb: okPhotoRel(w.photo.thumb) || okPhotoRel(w.photo.file) } : null,
      assign: holder(w.assign), out: holder(w.out),
      log: (Array.isArray(w.log) ? w.log : []).filter(e => e && typeof e === 'object' && ['assign', 'unassign', 'out', 'in'].includes(e.act))
        .map(e => ({ id: s(e.id) || uid(), act: e.act, personId: s(e.personId), date: okDate(e.date) || '', by: s(e.by), note: s(e.note),
          cond: e.cond ? okCond(e.cond) : '', partial: !!e.partial }))
    };
    if (it.out && !it.out.cond) it.out.cond = it.condition;
    if (it.condition === 'Retired') { it.assign = null; it.out = null; }
    return it;
  }).filter(it => { if (seen.has(it.id)) it.id = uid(); seen.add(it.id); return true; })
    .map(it => {                                                // numbers unique within their type
      let k = wearKey(it.type, it.number);
      if (it.number && keyTaken.has(k)) { let n = 2; while (keyTaken.has(wearKey(it.type, it.number + '-' + n))) n++; it.number += '-' + n; k = wearKey(it.type, it.number); }
      keyTaken.add(k);
      return it;
    });
  out.wear.forEach(it => { if (!out.wearTypes.some(t => t.toLowerCase() === it.type.toLowerCase())) out.wearTypes.push(it.type); });
  // Kits: two or more items that exist
  const ids = new Set(out.wear.map(w => w.id));
  out.kits = (Array.isArray(raw.kits) ? raw.kits : []).filter(k => k && typeof k === 'object')
    .map(k => ({ id: s(k.id) || uid(), itemIds: [...new Set((Array.isArray(k.itemIds) ? k.itemIds : []).map(String))].filter(id => ids.has(id)) }));
  const inKit = new Set();
  out.kits = out.kits.map(k => ({ id: k.id, itemIds: k.itemIds.filter(id => { if (inKit.has(id)) return false; inKit.add(id); return true; }) }))
    .filter(k => k.itemIds.length >= 2);
  const kitOf = new Map(); out.kits.forEach(k => k.itemIds.forEach(id => kitOf.set(id, k.id)));
  out.wear.forEach(it => { it.kitId = kitOf.get(it.id) || null; });
}
function wearKey(type, number) { return `${String(type).trim().toLowerCase()}|${String(number).trim().toLowerCase()}`; }

function itemById(id) { return doc.wear.find(w => w.id === id) || null; }
function itemLabel(it) { return `${it.type} ${it.number || '—'}`; }
function kitById(id) { return doc.kits.find(k => k.id === id) || null; }
function kitItems(it) { const k = it && it.kitId ? kitById(it.kitId) : null; return k ? k.itemIds.map(itemById).filter(Boolean) : (it ? [it] : []); }
function kitLabel(it) { return kitItems(it).map(itemLabel).join(' + '); }
function isRetired(it) { return it.condition === 'Retired'; }
function itemStatus(it) { return isRetired(it) ? 'retired' : it.out ? 'out' : it.assign ? 'assigned' : 'available'; }
function statusText(it) {
  const st = itemStatus(it);
  if (st === 'out') return `Out since ${fmtDate(it.out.date)}`;
  if (st === 'assigned') return 'In storage';
  return st === 'retired' ? 'Retired' : 'Available';
}
function personItems(p) { return doc.wear.filter(w => (w.assign && w.assign.personId === p.id) || (w.out && w.out.personId === p.id)); }
function personName(id) { const p = personById(id); return p ? fullName(p) || '(no name)' : '(deleted)'; }
// Type order from the Wear Types list, then number (numeric)
function typeRank(t) { const i = doc.wearTypes.findIndex(x => x.toLowerCase() === String(t).toLowerCase()); return i < 0 ? 999 : i; }
function byTypeNumber(a, b) { return typeRank(a.type) - typeRank(b.type) || a.type.localeCompare(b.type) || a.number.localeCompare(b.number, undefined, { numeric: true }) || a.added.localeCompare(b.added); }

// ── Operations (each keeps the history) ───────────────────────────────
const BY_KEY = 'mikostume.by';
function lastBy() { try { return localStorage.getItem(BY_KEY) || ''; } catch (_) { return ''; } }
function rememberBy(v) { try { localStorage.setItem(BY_KEY, String(v || '').trim()); } catch (_) {} }
function logEntry(it, act, personId, o) {
  it.log.push({ id: uid(), act, personId, date: o.date || todayIso(), by: o.by || '', note: o.note || '', cond: o.cond || '', partial: !!o.partial });
}
function wearAssign(items, personId, o) {
  items.forEach(it => {
    if (isRetired(it) || (it.assign && it.assign.personId === personId)) return;
    if (it.assign) logEntry(it, 'unassign', it.assign.personId, { date: o.date, by: o.by, note: 'Reassigned' });
    it.assign = { personId, date: o.date || todayIso(), by: o.by || '', note: o.note || '' };
    logEntry(it, 'assign', personId, o);
  });
}
function wearHandOut(items, personId, o) {
  items.forEach(it => {
    if (isRetired(it) || it.out) return;
    const to = personId || (it.assign && it.assign.personId);
    if (!to) return;
    it.out = { personId: to, date: o.date || todayIso(), by: o.by || '', note: o.note || '', cond: it.condition };
    logEntry(it, 'out', to, Object.assign({}, o, { cond: it.condition }));
  });
}
// o.cond: '' keeps each item's condition; o.end: end the assignment too; o.partial: part of a kit came back
function wearCheckIn(items, o) {
  items.forEach(it => {
    if (it.out) {
      if (o.cond) it.condition = o.cond;
      logEntry(it, 'in', it.out.personId, { date: o.date, by: o.by, note: o.note, cond: it.condition, partial: o.partial });
      it.out = null;
    }
    if (o.end && it.assign) { logEntry(it, 'unassign', it.assign.personId, { date: o.date, by: o.by, note: o.endNote || '' }); it.assign = null; }
  });
}
function wearUnassign(items, o) { wearCheckIn(items, Object.assign({}, o, { end: true })); }

// Everyone's items when a person is deleted: back to stock
function wearForgetPerson(p, note) {
  const items = personItems(p);
  if (items.length) wearCheckIn(items, { date: todayIso(), note: note || `${fullName(p) || 'Person'} deleted`, endNote: `${fullName(p) || 'Person'} deleted`, end: true });
  return items.length;
}

// ── Sorting (click a heading, as People) ──────────────────────────────
const WSORT_KEY = 'mikostume.wearSort';
let wearSort = { key: 'item', dir: 1 };
let wearOrder = [];
try { const s = JSON.parse(localStorage.getItem(WSORT_KEY) || 'null'); if (s && s.key) wearSort = { key: s.key, dir: s.dir === -1 ? -1 : 1 }; } catch (_) {}
const WEAR_COLS = [{ label: 'Item', key: 'item' }, { label: 'Size', key: 'size' }, { label: 'Length / fit', key: 'length' }, { label: 'Condition', key: 'cond' },
  { label: 'Assigned to', key: 'who' }, { label: 'Status', key: 'status' }, { label: 'Kit', key: 'kit' }];
function wearSortValue(it, key) {
  switch (key) {
    case 'size':   return it.size.trim() ? [0, it.size.toLowerCase()] : [1, ''];
    case 'length': return it.length.trim() ? [0, it.length.toLowerCase()] : [1, ''];
    case 'cond':   return [0, String(CONDITIONS.indexOf(it.condition))];
    case 'who':    { const p = it.assign && personById(it.assign.personId); return p ? [0, sortName(p)] : [1, '']; }
    case 'status': return [0, { out: '0', assigned: '1', available: '2', retired: '3' }[itemStatus(it)] + (it.out ? it.out.date : '')];
    case 'kit':    return it.kitId ? [0, kitLabel(it).toLowerCase()] : [1, ''];
    default:       return [0, String(typeRank(it.type)).padStart(3, '0') + it.type.toLowerCase() + '|' + it.number.toLowerCase()];
  }
}
function wearCompare(a, b) {
  const va = wearSortValue(a, wearSort.key), vb = wearSortValue(b, wearSort.key);
  if (va[0] !== vb[0]) return va[0] - vb[0];
  return (va[1].localeCompare(vb[1], undefined, { numeric: true }) * wearSort.dir) || byTypeNumber(a, b);
}
function wearResort() { wearOrder = doc.wear.slice().sort(wearCompare).map(w => w.id); }

// ── The Wear view ─────────────────────────────────────────────────────
const wearListEl = document.getElementById('wearList');
const wearCardEl = document.getElementById('wearCard');
const wearSearchEl = document.getElementById('wearSearch');
let wearSel = null;                 // the item on the card
let wearPicked = new Set();         // several chosen (Ctrl / Shift click)
let wearAnchor = null;
let wearF = { type: '*', status: 'active', ens: '*' };
let wearStickyId = null;

function wearReset() { wearSel = null; wearPicked = new Set(); wearAnchor = null; wearF = { type: '*', status: 'active', ens: '*' }; wearSearchEl.value = ''; wearStickyId = null; wearResort(); }

function wearMatches(it) {
  if (wearF.type !== '*' && it.type !== wearF.type) return false;
  const st = itemStatus(it);
  if (wearF.status === 'active' && st === 'retired') return false;
  if (['available', 'assigned', 'out', 'retired'].includes(wearF.status) && st !== wearF.status) return false;
  if (wearF.status === 'attention' && !ATTENTION.has(it.condition)) return false;
  if (isChoir() && wearF.ens !== '*') {
    const pid = (it.out && it.out.personId) || (it.assign && it.assign.personId);
    const p = pid && personById(pid);
    if (!p || !personEnsembleIds(p).includes(wearF.ens)) return false;
  }
  const q = wearSearchEl.value.trim().toLowerCase();
  if (q) {
    const who = [it.assign && personName(it.assign.personId), it.out && personName(it.out.personId)].filter(Boolean).join(' ');
    const hay = [itemLabel(it), it.size, it.length, it.desc, it.notes, it.condition, who].join(' ').toLowerCase();
    if (!q.split(/\s+/).every(w => hay.includes(w))) return false;
  }
  return true;
}
function visibleWear() {
  const at = new Map(wearOrder.map((id, i) => [id, i]));
  const pos = it => at.has(it.id) ? at.get(it.id) : Infinity;
  return doc.wear.filter(it => it.id === wearStickyId || wearMatches(it)).sort((a, b) => (pos(a) - pos(b)) || a.added.localeCompare(b.added));
}

function renderWear() {
  renderWearFilters();
  renderWearList();
  renderWearCard();
}
function renderWearFilters() {
  const tSel = document.getElementById('wearType');
  if (wearF.type !== '*' && !doc.wearTypes.includes(wearF.type)) wearF.type = '*';
  const nT = t => doc.wear.filter(w => !isRetired(w) && w.type === t).length;
  tSel.innerHTML = `<option value="*">All types</option>` + doc.wearTypes.map(t => `<option value="${esc(t)}">${esc(t)} (${nT(t)})</option>`).join('');
  tSel.value = wearF.type;
  const sSel = document.getElementById('wearStatus');
  const n = st => doc.wear.filter(w => st === 'attention' ? ATTENTION.has(w.condition) && !isRetired(w) : st === 'active' ? !isRetired(w) : itemStatus(w) === st).length;
  sSel.innerHTML = [['active', 'All in use'], ['available', 'Available'], ['assigned', 'Assigned, in storage'], ['out', 'Out'], ['attention', 'Needs attention'], ['retired', 'Retired']]
    .map(([v, l]) => `<option value="${v}">${l} (${n(v)})</option>`).join('');
  sSel.value = wearF.status;
  const eWrap = document.getElementById('wearEnsWrap');
  eWrap.hidden = !isChoir();
  if (isChoir()) {
    if (wearF.ens !== '*' && !ensembleById(wearF.ens)) wearF.ens = '*';
    const eSel = document.getElementById('wearEns');
    eSel.innerHTML = `<option value="*">All ensembles</option>` + doc.ensembles.map(e => `<option value="${esc(e.id)}">${esc(e.name)}</option>`).join('');
    eSel.value = wearF.ens;
  }
}
function renderWearList() {
  const list = visibleWear();
  const total = doc.wear.filter(w => !isRetired(w)).length;
  document.getElementById('wearCount').textContent = list.length === total ? `${total} ${total === 1 ? 'item' : 'items'}` : `${list.length} shown · ${total} in use`;
  document.getElementById('wearHead').innerHTML = WEAR_COLS.map(c => `<button class="sort-h${wearSort.key === c.key ? ' on' : ''}" data-wsort="${c.key}" title="Sort by ${esc(c.label.toLowerCase())}">${esc(c.label)}<span class="sort-arrow">${wearSort.key === c.key ? (wearSort.dir === 1 ? '▲' : '▼') : ''}</span></button>`).join('');
  if (!doc.wear.length) {
    wearListEl.innerHTML = `<div class="p-empty">No garments yet.<br>Add them one at a time, or a whole numbered run at once (e.g. 1–60).
      <div><button class="mi-btn mi-btn-go" data-wact="add">+ Garment</button> <button class="mi-btn" data-wact="run">Add a Run…</button></div></div>`;
    return;
  }
  if (!list.length) { wearListEl.innerHTML = `<div class="p-empty">Nothing matches.</div>`; return; }
  wearListEl.innerHTML = list.map(it => {
    const st = itemStatus(it);
    const who = it.assign ? personName(it.assign.personId) : '';
    const outTo = it.out && (!it.assign || it.out.personId !== it.assign.personId) ? ` <span class="p-none">(with ${esc(personName(it.out.personId))})</span>` : '';
    return `<div class="w-row${it.id === wearSel ? ' sel' : ''}${wearPicked.has(it.id) ? ' picked' : ''}${st === 'retired' ? ' inactive' : ''}" data-id="${esc(it.id)}">
      <div class="p-name">${wearPhotos ? (it.photo ? `<img class="w-thumb" src="${esc(photoUrl(it.photo.thumb))}" alt="" draggable="false">` : '<span class="w-thumb none"></span>') : ''}${esc(itemLabel(it))}</div>
      <div class="p-cell">${esc(it.size) || '<span class="p-none">—</span>'}</div>
      <div class="p-cell" title="${esc(it.length)}">${esc(it.length) || '<span class="p-none">—</span>'}</div>
      <div class="p-cell${ATTENTION.has(it.condition) ? ' warn' : ''}">${esc(it.condition)}</div>
      <div class="p-cell" title="${esc(who)}">${who ? esc(who) : '<span class="p-none">—</span>'}${outTo}</div>
      <div class="p-cell st-${st}">${esc(statusText(it))}</div>
      <div class="p-cell dim" title="${esc(it.kitId ? kitLabel(it) : '')}">${it.kitId ? esc(kitItems(it).filter(x => x.id !== it.id).map(itemLabel).join(', ')) : ''}</div>
    </div>`;
  }).join('');
}

// Phase 5: photos in the list (on / off, remembered; long choir lists read faster without)
const WPHOTO_KEY = 'mikostume.wearPhotos';
let wearPhotos = false;
try { wearPhotos = localStorage.getItem(WPHOTO_KEY) === '1'; } catch (_) {}
document.getElementById('wearPhotos').checked = wearPhotos;
document.getElementById('wearPhotos').addEventListener('change', e => {
  wearPhotos = e.target.checked;
  try { localStorage.setItem(WPHOTO_KEY, wearPhotos ? '1' : '0'); } catch (_) {}
  wearListEl.classList.toggle('with-photos', wearPhotos);
  renderWearList();
});
wearListEl.classList.toggle('with-photos', wearPhotos);

function wearForPhoto() { return mode === 'wear' && wearPicked.size <= 1 ? itemById(wearSel) : null; }
async function setWearPhoto(it, srcs) {
  const got = await importPictures(srcs.slice(0, 1), 'wear');
  if (!got.length || !itemById(it.id)) return;
  it.photo = { file: got[0].file, thumb: got[0].thumb };
  markDirty();
  renderWearList(); if (wearSel === it.id) renderWearCard();
  if (srcs.length > 1) toast('A garment has one photo: the first one was used.', '');
}
photoDropZone(wearCardEl, () => !!wearForPhoto(), srcs => setWearPhoto(wearForPhoto(), srcs));

function wearSelect(id, scroll) {
  if (id !== wearSel && wearStickyId && wearStickyId !== id) { wearStickyId = null; wearSel = id; renderWearList(); }
  wearSel = id;
  wearListEl.querySelectorAll('.w-row').forEach(r => { r.classList.toggle('sel', r.dataset.id === id); r.classList.toggle('picked', wearPicked.has(r.dataset.id)); });
  renderWearCard();
  if (scroll) { const row = wearListEl.querySelector(`.w-row[data-id="${CSS.escape(id || '')}"]`); if (row) row.scrollIntoView({ block: 'nearest' }); }
}

// ── The item card ─────────────────────────────────────────────────────
function historyHtml(entries, showItem) {
  if (!entries.length) return '<div class="f-static dim">Nothing yet.</div>';
  const word = { assign: 'Assigned to', unassign: 'Assignment ended:', out: 'Handed out to', in: 'Checked in from' };
  return `<div class="w-hist">${entries.map(({ e, it }) => `<div class="w-hrow">
      <span class="w-hdate">${esc(fmtDate(e.date))}</span>
      <span>${showItem ? `<b>${esc(itemLabel(it))}</b> · ` : ''}${word[e.act]} ${esc(personName(e.personId))}${e.cond && (e.act === 'in' || e.act === 'out') ? ` · <span class="${ATTENTION.has(e.cond) ? 'warn' : ''}">${esc(e.cond)}</span>` : ''}${e.partial ? ' · <span class="warn">part of the kit</span>' : ''}${e.by ? ` <span class="p-none">by ${esc(e.by)}</span>` : ''}${e.note ? `<div class="w-hnote">${esc(e.note)}</div>` : ''}</span></div>`).join('')}</div>`;
}
function itemHistory(it) { return it.log.slice().reverse().map(e => ({ e, it })); }

function renderWearCard() {
  if (wearPicked.size > 1) { wearCardEl.innerHTML = wearMultiHtml(); return; }
  const it = itemById(wearSel);
  if (!it) {
    wearCardEl.innerHTML = `<div class="card-empty"><div>${doc.wear.length ? 'Click a garment to see its details and history. Ctrl-click or Shift-click to choose several (to make a kit).' : 'Add garments with <b>+ Garment</b> or <b>Add a Run…</b>'}</div></div>`;
    wearCardEl.dataset.id = '';
    return;
  }
  wearCardEl.dataset.id = it.id;
  const st = itemStatus(it);
  const typeOpts = [...new Set([...doc.wearTypes, it.type])].map(t => `<option value="${esc(t)}"${t === it.type ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const kit = kitItems(it);
  wearCardEl.innerHTML = `
    <div class="cc-head"><div class="cc-title" id="wTitle">${esc(itemLabel(it))}</div>
      <div class="cc-sub st-${st}">${esc(statusText(it))}${it.assign ? ` · assigned to ${esc(personName(it.assign.personId))}` : ''}</div></div>
    <div class="f-row"><span class="mi-label">Type</span><select class="mi-select" data-w="type">${typeOpts}</select></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Number</span><div><input class="mi-input w-num" data-w="number" value="${esc(it.number)}" spellcheck="false"><div id="wNumNote"></div></div></div>
    <div class="f-row"><span class="mi-label">Size</span><input class="mi-input w-num" data-w="size" value="${esc(it.size)}" placeholder="S, M, L, 8, 40R…" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Length / fit</span><input class="mi-input" data-w="length" value="${esc(it.length)}" placeholder="e.g. 56&quot; length, 32&quot; inseam" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Description</span><input class="mi-input" data-w="desc" value="${esc(it.desc)}" placeholder="Color, fabric, style" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Condition</span><select class="mi-select" data-w="condition">${CONDITIONS.map(c => `<option${c === it.condition ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-w="notes" rows="2">${esc(it.notes)}</textarea></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:8px">Photo</span><div class="w-photo">
      ${it.photo ? `<button class="ph-tile lg" data-wact="photo" title="See it large"><img src="${esc(photoUrl(it.photo.thumb))}" alt="" draggable="false"></button>` : ''}
      <div class="cc-actions"><button class="mi-btn" data-wact="addphoto">${it.photo ? 'Replace…' : 'Add Photo…'}</button>${it.photo ? '<button class="mi-btn mi-btn-stop" data-wact="rmphoto">Remove</button>' : ''}</div>
      ${it.photo ? '' : '<div class="f-hint">Or drag or paste a picture onto this card.</div>'}</div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Kit</span><div>${it.kitId
      ? `<div class="f-static">${kit.map(x => x.id === it.id ? `<b>${esc(itemLabel(x))}</b>` : `<button class="t-link" data-wgo="${esc(x.id)}">${esc(itemLabel(x))}</button>`).join(' + ')}</div>
         ${kit.some(x => x.photo) ? `<div class="ph-strip w-kitph">${kit.map(x => x.photo ? `<button class="ph-tile sm${x.id === it.id ? ' on' : ''}" data-wgo="${esc(x.id)}" title="${esc(itemLabel(x))}"><img src="${esc(photoUrl(x.photo.thumb))}" alt="" draggable="false"></button>` : '').join('')}</div>` : ''}
         <div class="cc-actions"><button class="mi-btn" data-wact="breakkit">Break Kit</button></div>`
      : '<div class="f-static dim">Not in a kit. Ctrl-click other items in the list, then Make Kit.</div>'}</div></div>
    <div class="f-sep"></div>
    ${st === 'retired' ? '<div class="f-static dim">Retired: kept on record, left out of assigning and handing out. Change the condition to bring it back.</div>' : `
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Assigned</span><div>${it.assign
      ? `<div class="f-static"><button class="t-link big" data-pgo="${esc(it.assign.personId)}">${esc(personName(it.assign.personId))}</button> since ${esc(fmtDate(it.assign.date))}</div>
         <div class="cc-actions"><button class="mi-btn" data-wact="reassign">Reassign…</button><button class="mi-btn mi-btn-stop" data-wact="unassign">End Assignment…</button></div>`
      : `<div class="f-static dim">Not assigned.</div><div class="cc-actions"><button class="mi-btn mi-btn-go" data-wact="assign">Assign…</button></div>`}</div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Now</span><div>${it.out
      ? `<div class="f-static">Out with <button class="t-link big" data-pgo="${esc(it.out.personId)}">${esc(personName(it.out.personId))}</button> since ${esc(fmtDate(it.out.date))}${it.out.cond ? ` · went out ${esc(it.out.cond)}` : ''}</div>
         <div class="cc-actions"><button class="mi-btn mi-btn-go" data-wact="checkin">Check In…</button></div>`
      : `<div class="f-static dim">In storage.</div><div class="cc-actions"><button class="mi-btn${it.assign ? ' mi-btn-go' : ''}" data-wact="handout">Hand Out…</button></div>`}</div></div>`}
    <div class="f-sep"></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">History</span><div>${historyHtml(itemHistory(it), false)}</div></div>
    <div class="card-foot"><span class="card-meta">added ${esc(new Date(it.added).toLocaleDateString())}</span>
      ${it.log.length ? '' : '<button class="mi-btn mi-btn-stop" data-wact="delete">Delete Item</button>'}</div>`;
}
function wearMultiHtml() {
  const items = [...wearPicked].map(itemById).filter(Boolean).sort(byTypeNumber);
  const out = items.filter(i => i.out), handable = items.filter(i => !i.out && i.assign && !isRetired(i));
  return `<div class="cc-head"><div class="cc-title">${items.length} items chosen</div><div class="cc-sub">Ctrl-click to add or remove; click one item to go back to one.</div></div>
    <div class="cc-list w-multi">${items.map(i => `<div class="cc-item" data-wgo="${esc(i.id)}"><span class="t-name">${esc(itemLabel(i))}</span><span class="t-meta">${esc(statusText(i))}${i.assign ? ' · ' + esc(personName(i.assign.personId)) : ''}</span></div>`).join('')}</div>
    <div class="cc-actions">
      <button class="mi-btn mi-btn-go" data-wact="makekit" title="These items go out together from now on">Make Kit</button>
      ${items.some(i => i.kitId) ? '<button class="mi-btn" data-wact="breakkits">Break Their Kits</button>' : ''}
      ${handable.length ? `<button class="mi-btn" data-wact="handoutmany">Hand Out ${handable.length} to Their Singers…</button>` : ''}
      ${out.length ? `<button class="mi-btn" data-wact="checkinmany">Check In ${out.length}…</button>` : ''}
      <button class="mi-btn" data-wact="clearpick">Clear Choice</button>
    </div>`;
}

// ── Card events ───────────────────────────────────────────────────────
wearCardEl.addEventListener('input', e => {
  const el = e.target, f = el.dataset && el.dataset.w;
  const it = itemById(wearCardEl.dataset.id);
  if (!it || !f) return;
  wearStickyId = it.id;
  if (f === 'number' || f === 'type') return;                 // checked on change
  if (f === 'condition') {
    const was = it.condition;
    it.condition = okCond(el.value);
    if (it.condition === 'Retired' && (it.assign || it.out)) {
      it.condition = was; el.value = was;
      toast('Check it in and end its assignment before retiring it.', 'err');
      return;
    }
    markDirty(); renderWearFilters(); renderWearList();
    if ((was === 'Retired') !== (it.condition === 'Retired')) renderWearCard();
    return;
  }
  it[f] = el.value;
  markDirty();
  queueWearList();
});
wearCardEl.addEventListener('change', e => {
  const el = e.target, f = el.dataset && el.dataset.w;
  const it = itemById(wearCardEl.dataset.id);
  if (!it || !f) return;
  if (f === 'number' || f === 'type') {
    const v = el.value.trim();
    const type = f === 'type' ? v : it.type, number = f === 'number' ? v : it.number;
    const clash = number && doc.wear.find(w => w.id !== it.id && wearKey(w.type, w.number) === wearKey(type, number));
    if (clash) {
      el.value = it[f];
      const n = document.getElementById('wNumNote');
      if (n) n.innerHTML = `<div class="f-warn">${esc(type)} ${esc(number)} already exists.</div>`;
      return;
    }
    it[f] = v;
    if (f === 'number') el.value = v;
    markDirty();
    const n = document.getElementById('wNumNote'); if (n) n.innerHTML = '';
    const t = document.getElementById('wTitle'); if (t) t.textContent = itemLabel(it);
    renderWearFilters(); renderWearList();
    return;
  }
  if (typeof it[f] === 'string' && f !== 'condition') { const v = f === 'notes' ? el.value.replace(/\s+$/, '') : el.value.trim(); it[f] = v; if (el.value !== v) el.value = v; queueWearList(); }
});
let wearListQueued = false;
function queueWearList() { if (wearListQueued) return; wearListQueued = true; requestAnimationFrame(() => { wearListQueued = false; renderWearList(); }); }

wearCardEl.addEventListener('click', async e => {
  const pg = e.target.closest('[data-pgo]');
  if (pg) { const p = personById(pg.dataset.pgo); if (p) showPerson(p); return; }
  const go = e.target.closest('[data-wgo]');
  if (go) { wearPicked = new Set(); wearSelect(go.dataset.wgo, true); return; }
  const b = e.target.closest('[data-wact]');
  if (!b) return;
  const act = b.dataset.wact;
  const it = itemById(wearCardEl.dataset.id);
  const picked = [...wearPicked].map(itemById).filter(Boolean);
  if (act === 'makekit') makeKit(picked);
  else if (act === 'breakkits') { breakKits(picked); }
  else if (act === 'clearpick') { wearPicked = new Set(); renderWearList(); renderWearCard(); }
  else if (act === 'handoutmany') openHandOut(picked.filter(i => !i.out && i.assign && !isRetired(i)), null);
  else if (act === 'checkinmany') openCheckIn(picked.filter(i => i.out));
  else if (!it) return;
  else if (act === 'breakkit') breakKits([it]);
  else if (act === 'photo' && it.photo) openPhotoViewer({ title: itemLabel(it), list: [{ file: it.photo.file, caption: '' }], i: 0 });
  else if (act === 'addphoto') { const srcs = await picturesFromChoose(`Photo of ${itemLabel(it)}`); if (srcs.length) setWearPhoto(it, srcs); }
  else if (act === 'rmphoto') {
    const ok = await ask(`Remove the photo of ${itemLabel(it)}?`, 'The picture file is moved out of the photos folder the next time the file is saved.',
      [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, cls: 'mi-btn-red' }], false);
    if (!ok) return;
    it.photo = null; markDirty(); renderWearList(); renderWearCard();
  }
  else if (act === 'assign' || act === 'reassign') openAssign({ items: kitItems(it), personId: null });
  else if (act === 'unassign') openCheckIn(kitItems(it).filter(i => i.assign), { end: true });
  else if (act === 'handout') openHandOut(kitItems(it).filter(i => !i.out && !isRetired(i)), it.assign ? it.assign.personId : null);
  else if (act === 'checkin') openCheckIn(kitItems(it).filter(i => i.out));
  else if (act === 'delete') {
    const ok = await ask(`Delete ${itemLabel(it)}?`, 'It has never been assigned or handed out. To keep a used item on record, set its condition to Retired instead.',
      [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
    if (!ok) return;
    if (it.kitId) breakKits([it], true);
    doc.wear = doc.wear.filter(w => w.id !== it.id);
    wearSel = null; markDirty(); renderWear();
  }
});

// ── List events ───────────────────────────────────────────────────────
wearListEl.addEventListener('click', e => {
  const b = e.target.closest('[data-wact]');
  if (b) { if (b.dataset.wact === 'add') addItem(); else if (b.dataset.wact === 'run') openRun(); return; }
  const row = e.target.closest('.w-row');
  if (!row) return;
  const id = row.dataset.id;
  if (e.shiftKey && wearAnchor) {
    const ids = visibleWear().map(w => w.id), a = ids.indexOf(wearAnchor), z = ids.indexOf(id);
    if (a >= 0 && z >= 0) { wearPicked = new Set(ids.slice(Math.min(a, z), Math.max(a, z) + 1)); wearSel = id; renderWearList(); renderWearCard(); return; }
  }
  if (e.ctrlKey || e.metaKey) {
    if (!wearPicked.size && wearSel) wearPicked.add(wearSel);
    if (wearPicked.has(id)) wearPicked.delete(id); else wearPicked.add(id);
    wearAnchor = id; wearSel = id;
    if (wearPicked.size === 1) { wearSel = [...wearPicked][0]; wearPicked = new Set(); }
    renderWearList(); renderWearCard();
    return;
  }
  wearPicked = new Set(); wearAnchor = id;
  wearListEl.querySelectorAll('.w-row.picked').forEach(r => r.classList.remove('picked'));
  wearSelect(id);
});
document.getElementById('wearHead').addEventListener('click', e => {
  const b = e.target.closest('[data-wsort]');
  if (!b) return;
  wearSort = wearSort.key === b.dataset.wsort ? { key: wearSort.key, dir: -wearSort.dir } : { key: b.dataset.wsort, dir: 1 };
  try { localStorage.setItem(WSORT_KEY, JSON.stringify(wearSort)); } catch (_) {}
  wearStickyId = null; wearResort(); renderWearList();
});
document.getElementById('wearType').addEventListener('change', e => { wearF.type = e.target.value; wearStickyId = null; renderWearList(); });
document.getElementById('wearStatus').addEventListener('change', e => { wearF.status = e.target.value; wearStickyId = null; renderWearList(); });
document.getElementById('wearEns').addEventListener('change', e => { wearF.ens = e.target.value; wearStickyId = null; renderWearList(); });
wearSearchEl.addEventListener('input', () => { wearStickyId = null; renderWearList(); });
document.getElementById('btnAddItem').addEventListener('click', () => addItem());
document.getElementById('btnAddRun').addEventListener('click', () => openRun());
document.getElementById('btnKitsByNumber').addEventListener('click', () => openKitsByNumber());

// ── Adding items ──────────────────────────────────────────────────────
function newItem(o) {
  return { id: uid(), type: o.type || 'Robe', number: o.number || '', size: o.size || '', length: o.length || '', desc: o.desc || '', condition: okCond(o.condition),
    kitId: null, notes: '', added: new Date().toISOString(), assign: null, out: null, log: [], photo: null };
}
// The next free number for a type
function nextNumber(type) {
  const nums = doc.wear.filter(w => w.type.toLowerCase() === type.toLowerCase()).map(w => parseInt(w.number, 10)).filter(n => isFinite(n));
  let n = nums.length ? Math.max(...nums) + 1 : 1;
  while (doc.wear.some(w => wearKey(w.type, w.number) === wearKey(type, String(n)))) n++;
  return String(n);
}
function addItem() {
  if (mode !== 'wear') setMode('wear');
  const type = wearF.type !== '*' ? wearF.type : (doc.wearTypes[0] || 'Robe');
  const it = newItem({ type, number: nextNumber(type) });
  doc.wear.push(it);
  markDirty();
  wearPicked = new Set();
  if (wearSearchEl.value) wearSearchEl.value = '';
  renderWearFilters(); renderWearList();
  wearSelect(it.id, true);
  const sz = wearCardEl.querySelector('[data-w="size"]'); if (sz) sz.focus({ preventScroll: true });
}

// ── Kits ──────────────────────────────────────────────────────────────
function makeKit(items) {
  items = items.filter(Boolean);
  if (items.length < 2) return;
  const types = items.map(i => i.type.toLowerCase());
  breakKits(items, true);
  const k = { id: uid(), itemIds: items.sort(byTypeNumber).map(i => i.id) };
  doc.kits.push(k);
  items.forEach(i => { i.kitId = k.id; });
  markDirty();
  wearPicked = new Set(); wearSel = items[0].id;
  renderWear();
  toast(`Kit made: ${kitLabel(items[0])}${new Set(types).size < types.length ? ' (two of the same type: is that right?)' : ''}`, 'ok');
}
function breakKits(items, quiet) {
  const ids = new Set(items.map(i => i.kitId).filter(Boolean));
  if (!ids.size) return;
  doc.kits = doc.kits.filter(k => !ids.has(k.id));
  doc.wear.forEach(w => { if (ids.has(w.kitId)) w.kitId = null; });
  markDirty();
  if (!quiet) { renderWear(); toast(ids.size === 1 ? 'Kit broken: the items stay, unlinked' : `${ids.size} kits broken`, 'ok'); }
}

// ── The windows ───────────────────────────────────────────────────────
const wdOverlay = document.getElementById('wdOverlay');
const wdBody = document.getElementById('wdBody');
let wd = null;                    // the open window's state: { kind, … }
function wdOpen() { return wdOverlay.classList.contains('open'); }
function wdShow() { wdRender(); wdOverlay.classList.add('open'); setTimeout(() => { const f = wdBody.querySelector('[data-autofocus]'); if (f) { f.focus({ preventScroll: true }); if (f.select) f.select(); } }, 0); }
function wdClose() { wdOverlay.classList.remove('open'); wd = null; wdBody.innerHTML = ''; }
function wdKeydown(e) {
  if (!wdOpen()) return false;
  if (e.key === 'Escape') { e.preventDefault(); wdClose(); }
  else if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') {
    const go = wdBody.querySelector('#wdGo'); if (go && !go.disabled) { e.preventDefault(); go.click(); }
  }
  return true;
}
function wdRender() {
  const R = { run: renderRun, kits: renderKits, assign: renderAssign, handout: renderHandOut, checkin: renderCheckIn, types: renderTypes }[wd.kind];
  if (R) R();
}
const typeOptions = cur => doc.wearTypes.map(t => `<option value="${esc(t)}"${t === cur ? ' selected' : ''}>${esc(t)}</option>`).join('');
const byField = () => `<div class="pr-row"><span class="mi-label">By</span><input class="mi-input" id="wdBy" value="${esc(wd.by)}" placeholder="Who is doing this (remembered)" spellcheck="false"></div>`;
const dateField = () => `<div class="pr-row"><span class="mi-label">Date</span><input class="mi-input f-date" type="date" id="wdDate" value="${esc(wd.date)}"></div>`;
const noteField = ph => `<div class="pr-row"><span class="mi-label">Note</span><input class="mi-input" id="wdNote" value="${esc(wd.note || '')}" placeholder="${esc(ph || 'Optional')}" spellcheck="true"></div>`;

wdBody.addEventListener('input', e => {
  if (!wd) return;
  const id = e.target.id;
  if (id === 'wdBy') wd.by = e.target.value;
  else if (id === 'wdDate') wd.date = okDate(e.target.value) || todayIso();
  else if (id === 'wdNote') wd.note = e.target.value;
  else if (wd.kind === 'run' && e.target.dataset.r) { wd[e.target.dataset.r] = e.target.value; runPreview(); }
  else if (wd.kind === 'assign' && (id === 'asWho' || id === 'asSize')) { wd[id === 'asWho' ? 'whoQ' : 'sizeQ'] = e.target.value; assignLists(); }
  else if (wd.kind === 'types' && e.target.dataset.ti != null) { /* applied on change */ }
});
wdBody.addEventListener('change', e => {
  if (!wd) return;
  const t = e.target;
  if (wd.kind === 'run' && t.dataset.r) {               // only the type re-draws (a re-draw on blur would swallow the click on Add)
    wd[t.dataset.r] = t.value;
    if (t.dataset.r === 'type') { wd.from = nextNumber(t.value); wd.to = ''; renderRun(); } else runPreview();
    return;
  }
  if (wd.kind === 'kits' && t.dataset.kt) { if (t.checked) wd.types.add(t.dataset.kt); else wd.types.delete(t.dataset.kt); renderKits(); return; }
  if (wd.kind === 'assign') {
    if (t.id === 'asType') { wd.type = t.value; wd.itemId = ''; assignLists(); return; }
    if (t.id === 'asEns') { wd.ens = t.value; assignLists(); return; }
    if (t.id === 'asKit') { wd.withKit = t.checked; return; }
    if (t.id === 'asOut') { wd.handOut = t.checked; return; }
  }
  if (wd.kind === 'handout' && t.id === 'hoAssign') { wd.assignToo = t.checked; return; }
  if (wd.kind === 'checkin') {
    if (t.dataset.ci) { if (t.checked) wd.back.add(t.dataset.ci); else wd.back.delete(t.dataset.ci); renderCheckIn(); return; }
    if (t.id === 'ciCond') { wd.cond = t.value; return; }
    if (t.id === 'ciEnd') { wd.end = t.checked; renderCheckIn(); return; }
  }
  if (wd.kind === 'types' && t.dataset.ti != null) { renameType(+t.dataset.ti, t.value); return; }
});
wdBody.addEventListener('click', e => {
  if (!wd) return;
  if (e.target.id === 'wdCancel') { wdClose(); return; }
  const go = e.target.closest('#wdGo');
  if (wd.kind === 'assign') {
    const pp = e.target.closest('[data-aspick]'); if (pp) { wd.personId = pp.dataset.aspick; renderAssign(); return; }
    const ai = e.target.closest('[data-asitem]'); if (ai) { wd.itemId = ai.dataset.asitem; assignLists(); return; }
    if (e.target.id === 'asChange') { wd.personId = null; renderAssign(); return; }
  }
  if (wd.kind === 'handout') {
    const pp = e.target.closest('[data-hopick]'); if (pp) { wd.personId = pp.dataset.hopick; renderHandOut(); return; }
  }
  if (wd.kind === 'types') {
    const b = e.target.closest('[data-tact]'); if (b) { typeAct(b.dataset.tact, +b.dataset.i); return; }
  }
  if (!go) return;
  ({ run: doRun, kits: doKits, assign: doAssign, handout: doHandOut, checkin: doCheckIn, types: wdClose }[wd.kind])();
});

// Add a Run
function openRun() {
  if (mode !== 'wear') setMode('wear');
  const type = wearF.type !== '*' ? wearF.type : (doc.wearTypes[0] || 'Robe');
  wd = { kind: 'run', type, from: nextNumber(type), to: '', size: '', length: '', condition: 'Good' };
  wdShow();
}
function runNumbers() {
  const a = parseInt(wd.from, 10), z = parseInt(wd.to === '' ? wd.from : wd.to, 10);
  if (!isFinite(a) || !isFinite(z) || z < a || z - a > 999) return null;
  const nums = []; for (let n = a; n <= z; n++) nums.push(String(n));
  return nums;
}
function runPreview() {
  const el = document.getElementById('runPrev'), go = document.getElementById('wdGo');
  const nums = runNumbers();
  if (!nums) { el.textContent = 'Type the first and last numbers (up to 1000 at a time).'; go.disabled = true; return; }
  const have = nums.filter(n => doc.wear.some(w => wearKey(w.type, w.number) === wearKey(wd.type, n)));
  const add = nums.length - have.length;
  el.textContent = `${add} new ${esc(wd.type)}${add === 1 ? '' : 's'}${have.length ? ` · ${have.length} already exist${have.length === 1 ? 's' : ''} (skipped)` : ''}`;
  go.disabled = !add;
  go.textContent = add ? `Add ${add}` : 'Add';
}
function renderRun() {
  wdBody.innerHTML = `<div class="modal-title">Add a Run</div>
    <div class="modal-sub">Numbered garments of one type, all at once: 1 to 60. Sizes can be changed item by item afterwards.</div>
    <div class="pr-row"><span class="mi-label">Type</span><select class="mi-select" data-r="type">${typeOptions(wd.type)}</select></div>
    <div class="pr-row"><span class="mi-label">Numbers</span><div class="w-range"><input class="mi-input" data-r="from" value="${esc(wd.from)}" data-autofocus> to <input class="mi-input" data-r="to" value="${esc(wd.to)}" placeholder="${esc(wd.from)}"></div></div>
    <div class="pr-row"><span class="mi-label">Size</span><input class="mi-input" data-r="size" value="${esc(wd.size)}" placeholder="Optional: the same for all"></div>
    <div class="pr-row"><span class="mi-label">Length / fit</span><input class="mi-input" data-r="length" value="${esc(wd.length)}" placeholder="Optional"></div>
    <div class="pr-row"><span class="mi-label">Condition</span><select class="mi-select" data-r="condition">${CONDITIONS.filter(c => c !== 'Retired').map(c => `<option${c === wd.condition ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
    <div class="im-note" id="runPrev"></div>
    <div class="modal-btns"><button class="mi-btn" id="wdCancel">Cancel</button><button class="mi-btn mi-btn-go" id="wdGo" style="padding:9px 18px">Add</button></div>`;
  runPreview();
}
function doRun() {
  const nums = runNumbers(); if (!nums) return;
  let n = 0;
  nums.forEach(num => {
    if (doc.wear.some(w => wearKey(w.type, w.number) === wearKey(wd.type, num))) return;
    doc.wear.push(newItem({ type: wd.type, number: num, size: wd.size.trim(), length: wd.length.trim(), condition: wd.condition })); n++;
  });
  const type = wd.type;
  wdClose();
  markDirty(); wearResort(); renderWear();
  toast(`Added ${n} ${type}${n === 1 ? '' : 's'}`, 'ok');
}

// Kits by Number
function openKitsByNumber() {
  if (mode !== 'wear') setMode('wear');
  const used = doc.wearTypes.filter(t => doc.wear.some(w => w.type === t && !isRetired(w)));
  wd = { kind: 'kits', types: new Set(used.slice(0, 2)) };
  wdShow();
}
function kitsPlan() {
  const types = [...wd.types];
  if (types.length < 2) return { kits: [], skipped: 0 };
  const byNum = new Map();
  doc.wear.filter(w => types.includes(w.type) && !isRetired(w) && w.number).forEach(w => {
    const k = w.number.toLowerCase(); if (!byNum.has(k)) byNum.set(k, []); byNum.get(k).push(w);
  });
  const kits = []; let skipped = 0;
  for (const list of byNum.values()) {
    const one = types.map(t => list.find(w => w.type === t)).filter(Boolean);
    if (one.length < types.length || one.some(w => w.kitId)) { skipped++; continue; }
    kits.push(one);
  }
  return { kits, skipped };
}
function renderKits() {
  const used = doc.wearTypes.filter(t => doc.wear.some(w => w.type === t && !isRetired(w)));
  const P = kitsPlan();
  wdBody.innerHTML = `<div class="modal-title">Kits by Number</div>
    <div class="modal-sub">Every item with the same number in the types ticked becomes one kit: Robe 14 + Stole 14. Items already in a kit, and numbers missing from a type, are skipped.</div>
    <div class="w-types">${used.length ? used.map(t => `<label class="f-check"><input type="checkbox" data-kt="${esc(t)}"${wd.types.has(t) ? ' checked' : ''}> ${esc(t)}</label>`).join('') : '<div class="f-static dim">No items yet.</div>'}</div>
    <div class="im-note">${wd.types.size < 2 ? 'Tick two or more types.' : `${P.kits.length} kit${P.kits.length === 1 ? '' : 's'} to make${P.skipped ? ` · ${P.skipped} number${P.skipped === 1 ? '' : 's'} skipped` : ''}`}</div>
    <div class="modal-btns"><button class="mi-btn" id="wdCancel">Cancel</button><button class="mi-btn mi-btn-go" id="wdGo" style="padding:9px 18px"${P.kits.length ? '' : ' disabled'}>Make ${P.kits.length || ''} Kits</button></div>`;
}
function doKits() {
  const P = kitsPlan();
  P.kits.forEach(items => { const k = { id: uid(), itemIds: items.map(i => i.id) }; doc.kits.push(k); items.forEach(i => { i.kitId = k.id; }); });
  wdClose(); markDirty(); renderWear();
  toast(`${P.kits.length} kit${P.kits.length === 1 ? '' : 's'} made`, 'ok');
}

// Assign: o = { items?: [], personId?: id } — choose whichever is missing
function openAssign(o) {
  const items = (o.items || []).filter(i => !isRetired(i));
  wd = { kind: 'assign', personId: o.personId || null, presetItems: items.length ? items.map(i => i.id) : null,
    type: items[0] ? items[0].type : (doc.wearTypes.find(t => doc.wear.some(w => w.type === t && itemStatus(w) === 'available')) || doc.wearTypes[0] || 'Robe'),
    itemId: '', withKit: true, handOut: false, whoQ: '', sizeQ: '', ens: '*', date: todayIso(), by: lastBy(), note: '' };
  wdShow();
}
function measText(p, keys) {
  const unit = measUnitLabel(doc.units);
  const bits = keys.map(k => { const f = measField(k), v = p.meas[k]; return v ? `${f ? f.short : k} ${v}${f && f.kind === 'len' ? unit : ''}` : ''; }).filter(Boolean);
  return bits.length ? bits.join(' · ') : 'no measurements for this yet';
}
function renderAssign() {
  const preset = wd.presetItems ? wd.presetItems.map(itemById).filter(Boolean) : null;
  const p = wd.personId && personById(wd.personId);
  const who = p ? `<div class="pr-row"><span class="mi-label">To</span><div class="as-who">${photoHtml(p, 'xs')}<b>${esc(fullName(p) || '(no name)')}</b>
        <span class="p-none">${esc([p.part || p.role, isChoir() ? ensembleNames(p).join(', ') : ''].filter(Boolean).join(' · '))}</span>${wd.presetItems ? '<button class="t-link" id="asChange">Change</button>' : ''}</div></div>`
    : `<div class="pr-row top"><span class="mi-label">To</span><div>
        <div class="as-search"><input class="mi-input" id="asWho" value="${esc(wd.whoQ)}" placeholder="Type a name…" spellcheck="false" data-autofocus>
        ${isChoir() ? `<select class="mi-select" id="asEns"><option value="*">All ensembles</option>${doc.ensembles.map(e => `<option value="${esc(e.id)}"${wd.ens === e.id ? ' selected' : ''}>${esc(e.name)}</option>`).join('')}</select>` : ''}</div>
        <div class="as-list mi-scroll" id="asPeople"></div></div></div>`;
  const what = preset ? `<div class="pr-row"><span class="mi-label">Item${preset.length === 1 ? '' : 's'}</span><div class="f-static">${esc(preset.map(itemLabel).join(' + '))}${preset.some(i => i.assign) ? ` <span class="warn">(now assigned to ${esc(personName(preset.find(i => i.assign).assign.personId))})</span>` : ''}</div></div>`
    : `<div class="pr-row"><span class="mi-label">Type</span><select class="mi-select" id="asType">${typeOptions(wd.type)}</select></div>
       ${p ? `<div class="pr-row"><span class="mi-label">Fit</span><div class="f-static as-fit">${esc(measText(p, sizeHelpKeys(wd.type)))}</div></div>` : ''}
       <div class="pr-row top"><span class="mi-label">Item</span><div>
         <input class="mi-input" id="asSize" value="${esc(wd.sizeQ)}" placeholder="Filter by number, size or length…" spellcheck="false">
         <div class="as-list mi-scroll" id="asItems"></div>
         <label class="f-check"><input type="checkbox" id="asKit"${wd.withKit ? ' checked' : ''}> With the rest of its kit</label></div></div>`;
  wdBody.innerHTML = `<div class="modal-title">Assign</div>
    <div class="modal-sub">Theirs for the year (or the season). Handing out and checking in on concert days doesn't end it.</div>
    ${who}${what}
    ${dateField()}${byField()}${noteField()}
    <div class="pr-row"><span></span><label class="f-check"><input type="checkbox" id="asOut"${wd.handOut ? ' checked' : ''}> Hand it out now as well</label></div>
    <div class="modal-btns"><button class="mi-btn" id="wdCancel">Cancel</button><button class="mi-btn mi-btn-go" id="wdGo" style="padding:9px 18px">Assign</button></div>`;
  assignLists();
}
function assignLists() {
  const go = document.getElementById('wdGo');
  const pl = document.getElementById('asPeople');
  if (pl) {
    const q = wd.whoQ.trim().toLowerCase();
    const people = doc.people.filter(p => p.active && !p.crew && (wd.ens === '*' || personEnsembleIds(p).includes(wd.ens)) &&
      (!q || q.split(/\s+/).every(w => [p.first, p.last, p.part, p.role].join(' ').toLowerCase().includes(w)))).sort((a, b) => sortName(a).localeCompare(sortName(b)));
    pl.innerHTML = people.length ? people.slice(0, 200).map(p => {
      const has = personItems(p).filter(i => i.assign && i.assign.personId === p.id);
      return `<button class="as-row" data-aspick="${esc(p.id)}">${photoHtml(p, 'xs')}<span class="t-name">${esc(fullName(p) || '(no name)')}</span><span class="t-meta">${esc(p.part || p.role || '')}${has.length ? ' · has ' + esc(has.map(itemLabel).join(', ')) : ''}</span></button>`;
    }).join('') : '<div class="f-static dim" style="padding:6px">No one matches.</div>';
  }
  const il = document.getElementById('asItems');
  if (il) {
    const q = wd.sizeQ.trim().toLowerCase();
    const items = doc.wear.filter(w => w.type === wd.type && itemStatus(w) === 'available' &&
      (!q || q.split(/\s+/).every(t => [w.number, w.size, w.length, w.desc].join(' ').toLowerCase().includes(t)))).sort(byTypeNumber);
    if (wd.itemId && !items.some(i => i.id === wd.itemId)) wd.itemId = '';
    il.innerHTML = items.length ? items.slice(0, 300).map(w => `<button class="as-row${w.id === wd.itemId ? ' on' : ''}" data-asitem="${esc(w.id)}"><span class="t-name">${esc(itemLabel(w))}</span>
        <span class="t-meta">${esc([w.size, w.length].filter(Boolean).join(' · ') || 'no size')}${w.kitId ? ' · kit: ' + esc(kitItems(w).filter(x => x.id !== w.id).map(itemLabel).join(', ')) : ''}${w.condition !== 'Good' && w.condition !== 'Excellent' ? ' · ' + esc(w.condition) : ''}</span></button>`).join('')
      : `<div class="f-static dim" style="padding:6px">No available ${esc(wd.type)} items${q ? ' match' : ''}.</div>`;
  }
  if (go) go.disabled = !(wd.personId && (wd.presetItems || wd.itemId));
}
function doAssign() {
  const p = personById(wd.personId);
  let items = wd.presetItems ? wd.presetItems.map(itemById).filter(Boolean) : [itemById(wd.itemId)].filter(Boolean);
  if (!p || !items.length) return;
  if (!wd.presetItems && wd.withKit) items = kitItems(items[0]).filter(i => !isRetired(i) && (!i.assign || i.assign.personId === p.id) && !i.out);
  rememberBy(wd.by);
  const o = { date: wd.date, by: wd.by.trim(), note: wd.note.trim() };
  const handOut = wd.handOut;
  wearAssign(items, p.id, o);
  if (handOut) wearHandOut(items, p.id, o);
  wdClose(); markDirty(); afterWearChange();
  toast(`${items.map(itemLabel).join(' + ')} assigned to ${fullName(p)}${handOut ? ' and handed out' : ''}`, 'ok');
}

// Hand Out: items in storage; personId preset (their singer) or chosen
function openHandOut(items, personId) {
  items = items.filter(i => !i.out && !isRetired(i));
  if (!items.length) return;
  const assignees = new Set(items.map(i => i.assign && i.assign.personId));
  wd = { kind: 'handout', items: items.map(i => i.id), personId: personId || (assignees.size === 1 && !assignees.has(null) ? [...assignees][0] : null),
    toAssignees: assignees.size > 1 && !assignees.has(null) && !personId, assignToo: true, whoQ: '', date: todayIso(), by: lastBy(), note: '' };
  wdShow();
}
function renderHandOut() {
  const items = wd.items.map(itemById).filter(Boolean);
  const p = wd.personId && personById(wd.personId);
  const unassigned = items.filter(i => !i.assign);
  const toWhom = wd.toAssignees
    ? `<div class="pr-row top"><span class="mi-label">To</span><div class="f-static">Each item to the singer it is assigned to:${items.map(i => `<div class="p-none">${esc(itemLabel(i))} → ${esc(personName(i.assign.personId))}</div>`).join('')}</div></div>`
    : p ? `<div class="pr-row"><span class="mi-label">To</span><div class="as-who">${photoHtml(p, 'xs')}<b>${esc(fullName(p))}</b></div></div>`
    : `<div class="pr-row top"><span class="mi-label">To</span><div><input class="mi-input" id="hoWho" value="${esc(wd.whoQ)}" placeholder="Type a name…" spellcheck="false" data-autofocus><div class="as-list mi-scroll" id="hoPeople"></div></div></div>`;
  wdBody.innerHTML = `<div class="modal-title">Hand Out</div>
    <div class="modal-sub">${esc(items.map(itemLabel).join(', '))}</div>
    ${toWhom}
    ${unassigned.length && !wd.toAssignees ? `<div class="pr-row"><span></span><label class="f-check"><input type="checkbox" id="hoAssign"${wd.assignToo ? ' checked' : ''}> Assign ${unassigned.length === 1 ? 'it' : 'them'} to this person too (theirs for the year)</label></div>` : ''}
    ${dateField()}${byField()}${noteField()}
    <div class="modal-btns"><button class="mi-btn" id="wdCancel">Cancel</button><button class="mi-btn mi-btn-go" id="wdGo" style="padding:9px 18px"${wd.toAssignees || p ? '' : ' disabled'}>Hand Out</button></div>`;
  const inp = document.getElementById('hoWho');
  if (inp) { const fill = () => { wd.whoQ = inp.value; hoList(); }; inp.addEventListener('input', fill); hoList(); }
}
function hoList() {
  const el = document.getElementById('hoPeople'); if (!el) return;
  const q = wd.whoQ.trim().toLowerCase();
  const people = doc.people.filter(p => p.active && (!q || [p.first, p.last].join(' ').toLowerCase().includes(q))).sort((a, b) => sortName(a).localeCompare(sortName(b)));
  el.innerHTML = people.slice(0, 200).map(p => `<button class="as-row" data-hopick="${esc(p.id)}">${photoHtml(p, 'xs')}<span class="t-name">${esc(fullName(p) || '(no name)')}</span><span class="t-meta">${esc(p.part || p.role || '')}</span></button>`).join('') || '<div class="f-static dim" style="padding:6px">No one matches.</div>';
}
function doHandOut() {
  const items = wd.items.map(itemById).filter(Boolean);
  rememberBy(wd.by);
  const o = { date: wd.date, by: wd.by.trim(), note: wd.note.trim() };
  if (!wd.toAssignees) {
    if (!wd.personId) return;
    if (wd.assignToo) wearAssign(items.filter(i => !i.assign), wd.personId, o);
    wearHandOut(items, wd.personId, o);
  } else wearHandOut(items, null, o);
  const n = items.filter(i => i.out).length;
  wdClose(); markDirty(); afterWearChange();
  toast(`${n} item${n === 1 ? '' : 's'} handed out`, 'ok');
}

// Check In (and End Assignment): o.end preset for End Assignment
function openCheckIn(items, o) {
  items = items.filter(i => i.out || ((o && o.end) && i.assign));
  if (!items.length) return;
  wd = { kind: 'checkin', items: items.map(i => i.id), back: new Set(items.map(i => i.id)), cond: '', end: !!(o && o.end),
    date: todayIso(), by: lastBy(), note: '' };
  wdShow();
}
function renderCheckIn() {
  const items = wd.items.map(itemById).filter(Boolean);
  const out = items.filter(i => i.out);
  const kitty = items.some(i => i.kitId);
  wdBody.innerHTML = `<div class="modal-title">${wd.end && !out.length ? 'End Assignment' : 'Check In'}</div>
    <div class="modal-sub">${wd.end ? 'Back to stock: the item is no longer theirs.' : 'Back in storage. It stays assigned to the same singer for next time.'}</div>
    <div class="pr-row top"><span class="mi-label">Items</span><div class="ci-items">${items.map(i => `<label class="f-check"><input type="checkbox" data-ci="${esc(i.id)}"${wd.back.has(i.id) ? ' checked' : ''}>
        ${esc(itemLabel(i))} <span class="p-none">${i.out ? 'from ' + esc(personName(i.out.personId)) + ', out since ' + esc(fmtDate(i.out.date)) : 'assigned to ' + esc(personName(i.assign.personId)) + ', in storage'}</span></label>`).join('')}
      ${kitty && items.length > 1 ? '<div class="f-hint">Untick a piece that didn’t come back: it stays out, and the check-in notes part of the kit.</div>' : ''}</div></div>
    ${out.length ? `<div class="pr-row"><span class="mi-label">Condition</span><select class="mi-select" id="ciCond"><option value=""${wd.cond ? '' : ' selected'}>Keep each item’s (${esc([...new Set(out.map(i => i.condition))].join(', '))})</option>${CONDITIONS.filter(c => c !== 'Retired').map(c => `<option${c === wd.cond ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></div>` : ''}
    ${dateField()}${byField()}${noteField('Damage, missing buttons, cleaning needed…')}
    <div class="pr-row"><span></span><label class="f-check"><input type="checkbox" id="ciEnd"${wd.end ? ' checked' : ''}> End the assignment too (back to stock, e.g. end of the year)</label></div>
    <div class="modal-btns"><button class="mi-btn" id="wdCancel">Cancel</button><button class="mi-btn mi-btn-go" id="wdGo" style="padding:9px 18px"${wd.back.size ? '' : ' disabled'}>${wd.end ? (out.length ? 'Check In & End' : 'End Assignment') : 'Check In'}</button></div>`;
}
function doCheckIn() {
  const items = wd.items.map(itemById).filter(Boolean);
  const back = items.filter(i => wd.back.has(i.id));
  if (!back.length) return;
  rememberBy(wd.by);
  const partial = back.length < items.length && items.some(i => i.kitId);
  const end = wd.end, wasOut = back.some(i => i.out);
  wearCheckIn(back, { date: wd.date, by: wd.by.trim(), note: wd.note.trim(), cond: wd.cond, end, partial });
  wdClose(); markDirty(); afterWearChange();
  toast(`${back.length} item${back.length === 1 ? '' : 's'} ${wasOut ? 'checked in' : 'back to stock'}${wasOut && end ? ', assignments ended' : ''}`, 'ok');
}

// Wear Types (Utilities)
function openWearTypes() { wd = { kind: 'types' }; wdShow(); }
function renderTypes() {
  const n = t => doc.wear.filter(w => w.type === t).length;
  wdBody.innerHTML = `<div class="modal-title">Garment Types</div>
    <div class="modal-sub">The kinds of garment in this ${esc(fileNoun())}, in the order the lists use.</div>
    <div class="g-list mi-scroll">${doc.wearTypes.map((t, i) => `<div class="g-row type-row">
      <input class="mi-input" data-ti="${i}" value="${esc(t)}" spellcheck="false" maxlength="30">
      <span class="g-count">${n(t)} item${n(t) === 1 ? '' : 's'}</span>
      <button class="icon-btn" data-tact="up" data-i="${i}" title="Move up"${i ? '' : ' disabled'}>▲</button>
      <button class="icon-btn del" data-tact="del" data-i="${i}" title="${n(t) ? 'Items use this type' : 'Delete'}"${n(t) ? ' disabled' : ''}>✕</button></div>`).join('')}</div>
    <div class="g-add"><input class="mi-input" id="wtNew" placeholder="New type (e.g. Choir dress, Sash)" spellcheck="false" maxlength="30"><button class="mi-btn" data-tact="add" data-i="-1">+ Add</button></div>
    <div class="modal-btns"><button class="mi-btn mi-btn-go" id="wdGo" style="padding:9px 18px">Close</button></div>`;
}
function renameType(i, v) {
  const old = doc.wearTypes[i]; v = String(v || '').trim();
  if (!v || v === old) { renderTypes(); return; }
  if (doc.wearTypes.some((t, j) => j !== i && t.toLowerCase() === v.toLowerCase())) { toast(`There is already a type called ${v}.`, 'err'); renderTypes(); return; }
  const clash = doc.wear.filter(w => w.type === old).some(w => doc.wear.some(x => x.type.toLowerCase() === v.toLowerCase() && x.number.toLowerCase() === w.number.toLowerCase()));
  if (clash) { toast('Numbers would clash with items already of that type.', 'err'); renderTypes(); return; }
  doc.wearTypes[i] = v;
  doc.wear.forEach(w => { if (w.type === old) w.type = v; });
  if (wearF.type === old) wearF.type = v;
  markDirty(); renderTypes(); renderWear();
}
function typeAct(act, i) {
  if (act === 'add') {
    const inp = document.getElementById('wtNew'), v = inp.value.trim();
    if (!v) { inp.focus(); return; }
    if (doc.wearTypes.some(t => t.toLowerCase() === v.toLowerCase())) { toast(`There is already a type called ${v}.`, 'err'); return; }
    doc.wearTypes.push(v); markDirty(); renderTypes(); renderWearFilters();
    const n = document.getElementById('wtNew'); if (n) n.focus();
  } else if (act === 'up' && i > 0) {
    [doc.wearTypes[i - 1], doc.wearTypes[i]] = [doc.wearTypes[i], doc.wearTypes[i - 1]]; markDirty(); renderTypes(); renderWearFilters();
  } else if (act === 'del' && !doc.wear.some(w => w.type === doc.wearTypes[i])) {
    doc.wearTypes.splice(i, 1); markDirty(); renderTypes(); renderWearFilters();
  }
}

// After any assign / hand-out / check-in: the Wear view, and the person card
function afterWearChange() {
  if (mode === 'wear') { renderWearFilters(); renderWearList(); renderWearCard(); }
  else if (mode === 'people') { renderCard(); }
}

// ── The person card's Performance wear section ────────────────────────
function wearPersonHtml(p) {
  if (p.crew) return '';
  const items = personItems(p).sort(byTypeNumber);
  const inStore = items.filter(i => !i.out && i.assign && i.assign.personId === p.id);
  const out = items.filter(i => i.out && i.out.personId === p.id);
  const hist = doc.wear.flatMap(it => it.log.filter(e => e.personId === p.id).map(e => ({ e, it })))
    .sort((a, b) => (b.e.date || '').localeCompare(a.e.date || '') || b.e.id.localeCompare(a.e.id)).slice(0, 12);      // newest first
  return `<div class="wp">
    <div class="wp-head">Garments</div>
    ${items.length ? `<div class="wp-items">${items.map(i => `<div class="wp-item">
        <button class="t-link" data-wopen="${esc(i.id)}">${esc(itemLabel(i))}</button>
        <span class="p-none">${esc([i.size, i.length].filter(Boolean).join(' · '))}</span>
        <span class="st-${itemStatus(i)}">${i.out ? `Out since ${esc(fmtDate(i.out.date))}${i.out.personId !== p.id ? '' : ''}` : 'In storage'}</span>
        ${i.assign && i.assign.personId !== p.id ? `<span class="warn">assigned to ${esc(personName(i.assign.personId))}</span>` : ''}
        ${!i.assign || i.assign.personId !== p.id ? '<span class="p-none">(borrowed)</span>' : ''}</div>`).join('')}</div>`
      : '<div class="f-static dim">Nothing assigned.</div>'}
    <div class="cc-actions">
      <button class="mi-btn mi-btn-go" data-w-act="assign">Assign…</button>
      ${inStore.length ? `<button class="mi-btn" data-w-act="handout">Hand Out${inStore.length > 1 ? ' All' : ''}…</button>` : ''}
      ${out.length ? `<button class="mi-btn" data-w-act="checkin">Check In${out.length > 1 ? ' All' : ''}…</button>` : ''}
      ${items.some(i => i.assign && i.assign.personId === p.id) ? '<button class="mi-btn mi-btn-stop" data-w-act="end">End Assignments…</button>' : ''}
    </div>
    ${hist.length ? `<details class="wp-hist"><summary>History</summary>${historyHtml(hist, true)}</details>` : ''}
  </div>`;
}
function wearPersonAct(act, p, b) {
  const mine = personItems(p);
  if (act === 'assign') openAssign({ personId: p.id });
  else if (act === 'handout') openHandOut(mine.filter(i => !i.out && i.assign && i.assign.personId === p.id), p.id);
  else if (act === 'checkin') openCheckIn(mine.filter(i => i.out && i.out.personId === p.id));
  else if (act === 'end') openCheckIn(mine.filter(i => i.assign && i.assign.personId === p.id), { end: true });
}
function wearOpenItem(id) {
  setMode('wear');
  if (!visibleWear().some(w => w.id === id)) { wearF = { type: '*', status: 'active', ens: '*' }; wearSearchEl.value = ''; const it = itemById(id); if (it && isRetired(it)) wearF.status = 'retired'; renderWearFilters(); renderWearList(); }
  wearPicked = new Set();
  wearSelect(id, true);
}

// Keys in the Wear view: ↑ / ↓, Ctrl+Shift+N = + Item
function wearKeydown(e, ctrl) {
  if (mode !== 'wear') return false;
  if (anyWindowOpen()) return false;
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); addItem(); return true; }
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); wearSearchEl.focus({ preventScroll: true }); wearSearchEl.select(); return true; }
  if (e.key === 'Escape' && e.target === wearSearchEl && wearSearchEl.value) { e.preventDefault(); wearSearchEl.value = ''; renderWearList(); return true; }
  if (isField(e.target)) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const list = visibleWear(); if (!list.length) return true;
    e.preventDefault();
    let i = list.findIndex(w => w.id === wearSel);
    i = i < 0 ? (e.key === 'ArrowDown' ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    wearPicked = new Set(); wearSelect(list[i].id, true);
    return true;
  }
  return false;
}

// ── Export Wear CSV ───────────────────────────────────────────────────
async function exportWearCsv() {
  if (!docPath) {
    const ok = await ask(`Save the ${fileNoun()} first?`, `The CSV goes into the reports folder, so the ${fileNoun()} needs saving first.`,
      [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
    if (!ok || !(await saveDoc(false))) return;
  }
  const head = ['Type', 'Number', 'Size', 'Length / fit', 'Description', 'Condition', 'Kit', 'Assigned to', 'Assigned on', 'Status', 'Out to', 'Out since', 'Notes'];
  const rows = doc.wear.slice().sort(byTypeNumber).map(it => [it.type, it.number, it.size, it.length, it.desc, it.condition, it.kitId ? kitLabel(it) : '',
    it.assign ? personName(it.assign.personId) : '', it.assign ? it.assign.date : '', statusText(it), it.out ? personName(it.out.personId) : '', it.out ? it.out.date : '', it.notes]);
  const text = [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  let r;
  try { r = await bridge.reports.saveText(text, docPath, 'Garments.csv'); } catch (err) { r = { error: cleanErr(err) }; }
  if (r.error) { toast(r.error, 'err'); return; }
  const ans = await ask('Saved Garments.csv', r.path, [{ label: 'Close', value: '' }, { label: 'Show in Folder', value: 'reveal' }, { label: 'Open', value: 'open', cls: 'mi-btn-go' }], '');
  if (ans === 'open') bridge.reports.open(r.path); else if (ans === 'reveal') bridge.reports.reveal(r.path);
}

// New Year (Decision 15): the stock and anything assigned or out carry over; the history stays behind
function wearForNextYear(d) {
  d.wear.forEach(it => { it.log = []; });
  return new Set(d.wear.flatMap(it => [it.assign && it.assign.personId, it.out && it.out.personId]).filter(Boolean));
}
