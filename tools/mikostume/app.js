'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKostume: the page. File model, kinds of file, the start screen,
   People (list, card, measurements), Import People, Export CSV, files,
   New Year from This One, Utilities, modal, keys.
   Phase 1 of MiKostume_Scope.md. The Ensembles / Ensemble / Production
   view is setup.js; the MiKast link is mikast.js (both loaded after this).
   Phase 6: the Fittings view (fittings and the to-do list) is fittings.js;
   the person card shows their fittings above Measurements.
   ════════════════════════════════════════════════════════════════════ */

const bridge = window.mikostume;

// ── Kinds of file (Decision 3) ────────────────────────────────────────
// Chosen on the start screen and fixed for the life of the file.
const KINDS = {
  choir:      { label: 'Choir',          file: 'School Year', sub: 'Choir Garments',   setup: 'Ensembles',  setupHead: 'School year and ensembles' },
  showchoir:  { label: 'Show Choir',     file: 'Ensemble',    sub: 'Show Choir',       setup: 'Ensemble',   setupHead: 'Ensemble' },
  production: { label: 'Play / Musical', file: 'Production',  sub: 'Costumes',         setup: 'Production', setupHead: 'Production' }
};
function okKind(k) { return Object.prototype.hasOwnProperty.call(KINDS, k) ? k : 'choir'; }
function kindInfo() { return KINDS[okKind(doc && doc.kind)]; }
function fileNoun() { return kindInfo().file; }
function isChoir() { return doc.kind === 'choir'; }
function isProd() { return doc.kind === 'production'; }
function usesParts() { return doc.kind !== 'production'; }            // Choir and Show Choir: voice parts
function usesCrew() { return doc.kind !== 'choir'; }                  // Show Choir and Play / Musical: crew (dressers)
function defaultName(kind) {
  kind = okKind(kind);
  return kind === 'choir' ? 'Untitled School Year' : 'Untitled ' + KINDS[kind].file;   // Mike, 2026-11-14: a new year must not look like the existing one
}

// ── State ─────────────────────────────────────────────────────────────
let doc        = newDoc('choir');
let docPath    = null;
let photoHome  = null;          // Phase 5: the .mikostume whose photos/ holds this file's pictures (docPath, or the old file's after New Year until saved)
let dirty      = false;
let selectedId = null;          // person card
let filterSel  = '*';           // '*' = everyone; else an ensemble id / part / billing (by kind)
let showInactive = false;
let mode       = 'people';      // 'people' | 'wear' | 'setup' | 'plot' | 'pieces' | 'fits'

const MODE_KEY = 'mikostume.mode';
const MEAS_OPEN_KEY = 'mikostume.measOpen';
let measOpen = true;
const MODES = ['people', 'wear', 'setup', 'plot', 'pieces', 'fits'];
try { const m = localStorage.getItem(MODE_KEY); if (MODES.includes(m)) mode = m; } catch (_) {}
try { measOpen = localStorage.getItem(MEAS_OPEN_KEY) !== '0'; } catch (_) {}

// ── Model ─────────────────────────────────────────────────────────────
function uid() { return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function str(v) { return v == null ? '' : String(v); }

function newDoc(kind) {
  kind = okKind(kind);
  return {
    format: 'mikostume', version: 1, id: uid(), kind, name: defaultName(kind),
    year: kind === 'choir' ? schoolYear() : '',       // Choir: the school year (Decision 11)
    units: 'in',                                      // measurements: 'in' | 'cm' (labels only)
    notes: '',
    ensembles: [],                                    // Choir: [{id, name, notes}]
    mikastLinks: [],                                  // mikast.js: [{id, path, prodId, prodName, groupId, groupName, ensembleId, savedAt, lastSync}]
    mikastLeftOut: [],                                // 'prodId:personId' of MiKast people deleted here
    people: [],
    wearTypes: typeof garmentPreset === 'function' ? garmentPreset(kind) : [],   // wear.js (Phase 2): garment types by kind; not loaded yet for the first, empty file
    wear: [], kits: [], wearNote: '',
    // plot.js (Phase 4): Show Choir and Play / Musical
    scenes: [], tracks: [], looks: [], pieces: [], plot: {}, mistageLink: null,
    pieceTypes: typeof PIECE_TYPES_PRESET !== 'undefined' ? PIECE_TYPES_PRESET.slice() : [],
    fittings: [], todos: []                           // fittings.js (Phase 6): all three kinds
  };
}

function normalizePerson(raw, ensIds) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const mk = r.source === 'mikast' && r.mikastId;
  return {
    id: str(r.id) || uid(),
    first: str(r.first), last: str(r.last),
    pronouns: str(r.pronouns).trim(),
    part: str(r.part).trim(),                          // Choir / Show Choir: voice part, as typed or from MiKast's Section
    role: str(r.role).trim(),                          // Play / Musical: role / track (tracks of their own come in Phase 4)
    billing: normBilling(r.billing),                   // Play / Musical: '' | principal | supporting | chorus
    crew: !!r.crew,                                    // Show Choir / Play / Musical: crew (dressers, wardrobe)
    notes: str(r.notes),
    active: r.active !== false,
    ensembleIds: [...new Set((Array.isArray(r.ensembleIds) ? r.ensembleIds : []).map(String))].filter(id => ensIds.has(id)),   // Choir: chosen here
    meas: normalizeMeas(r.meas),
    added: str(r.added) || new Date().toISOString(),
    // MiKast link (mikast.js). mikastFlag: '' | 'inactive' | 'notInGroup' | 'removed'
    source: mk ? 'mikast' : 'manual',
    mikastId: mk ? str(r.mikastId) : null,
    mikastProd: mk ? str(r.mikastProd) : '',
    mikastLinks: mk && Array.isArray(r.mikastLinks) ? [...new Set(r.mikastLinks.map(String))] : [],
    mikastFlag: mk && ['inactive', 'notInGroup', 'removed'].includes(r.mikastFlag) ? r.mikastFlag : '',
    mikastPart: mk ? str(r.mikastPart) : '',           // MiKast's Section, Role, Billing as last read
    mikastRole: mk ? str(r.mikastRole) : '',
    mikastBilling: mk ? normBilling(r.mikastBilling) : '',
    partManual: !!(mk && r.partManual),                // set by hand here: a re-sync never changes it
    roleManual: !!(mk && r.roleManual),
    billingManual: !!(mk && r.billingManual),
    mikastShot: mk ? str(r.mikastShot) : '',           // MiKast's headshot (full path), as last read
    mikastUnit: mk && r.mikastUnit === 'cm' ? 'cm' : 'in',
    measBase: mk ? normalizeMeas(r.measBase) : {},     // MiKast's measurements at the last sync
    measPending: mk ? normalizePending(r.measPending) : {},   // Phase 3: sent while MiKast was open, waiting for it to pick them up
    measFromMk: mk ? normalizeMeasFrom(r.measFromMk) : null,  // Phase 4 (C): boxes MiKast changed, at the last sync that brought any in
    measUnsent: false, measWaiting: false, measUnsentKeys: []   // worked out below
  };
}
// { date:'YYYY-MM-DD', boxes:[key] } | null: the boxes MiKast changed (C, Phase 4). Typing one here takes it off.
function normalizeMeasFrom(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.boxes)) return null;
  const keys = new Set(MEAS_FIELDS.map(f => f.key));
  const boxes = [...new Set(v.boxes.map(String))].filter(k => keys.has(k));
  return boxes.length ? { date: /^\d{4}-\d{2}-\d{2}$/.test(str(v.date)) ? str(v.date) : '', boxes } : null;
}
function isoDay(d) { d = d || new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function dayText(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString() : ''; }
// { key: value } where '' means "emptied" (so not normalizeMeas, which drops empties)
function normalizePending(raw) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) Object.keys(raw).forEach(k => { const v = raw[k]; if (typeof v === 'string' || typeof v === 'number') out[k] = String(v).trim(); });
  return out;
}
// Changed here and not sent (●), or sent and waiting for MiKast to pick up (◐)
function refreshUnsent(p) {
  if (p.source !== 'mikast') { p.measUnsentKeys = []; p.measUnsent = false; p.measWaiting = false; return; }
  const pend = p.measPending || {};
  p.measUnsentKeys = measDiff(p.meas, p.measBase).filter(k => !(Object.prototype.hasOwnProperty.call(pend, k) && pend[k] === (p.meas[k] || '')));
  p.measUnsent = p.measUnsentKeys.length > 0;
  p.measWaiting = Object.keys(pend).some(k => pend[k] === (p.meas[k] || ''));
}

function normalizeDoc(raw) {
  const kind = okKind(raw.kind);
  const seenEns = new Set();
  const ensembles = kind !== 'choir' ? [] : (Array.isArray(raw.ensembles) ? raw.ensembles : [])
    .filter(e => e && typeof e === 'object')
    .map(e => ({ id: str(e.id) || uid(), name: str(e.name).trim() || 'Ensemble', notes: str(e.notes) }))
    .filter(e => { if (seenEns.has(e.id)) return false; seenEns.add(e.id); return true; });
  const ensIds = new Set(ensembles.map(e => e.id));
  const seen = new Set();
  const people = (Array.isArray(raw.people) ? raw.people : [])
    .filter(p => p && typeof p === 'object')
    .map(p => normalizePerson(p, ensIds))
    .map(p => { if (seen.has(p.id)) p.id = uid(); seen.add(p.id); return p; });
  const out = {
    format: 'mikostume', version: 1, id: str(raw.id) || uid(), kind,
    name: str(raw.name) || defaultName(kind),
    year: kind === 'choir' ? str(raw.year).trim() : '',
    units: raw.units === 'cm' ? 'cm' : 'in',
    notes: str(raw.notes),
    ensembles,
    mikastLinks: normalizeLinks(raw.mikastLinks, ensIds, kind),          // mikast.js
    mikastLeftOut: [...new Set((Array.isArray(raw.mikastLeftOut) ? raw.mikastLeftOut : []).map(String))],
    people
  };
  // A person's links must be links this file still has
  const linkIds = new Set(out.mikastLinks.map(l => l.id));
  out.people.forEach(p => { p.mikastLinks = p.mikastLinks.filter(id => linkIds.has(id)); refreshUnsent(p); });
  normalizeWearDoc(raw, out);                                          // wear.js: items, kits, types
  normalizePlotDoc(raw, out);                                          // plot.js: scenes, tracks, looks, pieces, the plot
  normalizeFitDoc(raw, out);                                           // fittings.js: fittings and to-dos
  return out;
}

function personById(id) { return doc.people.find(p => p.id === id) || null; }
function ensembleById(id) { return doc.ensembles.find(e => e.id === id) || null; }
// Choir: the ensembles a person is in: chosen here, plus those of the MiKast groups they are in
function linkedEnsembleIds(p) {
  if (!isChoir() || p.source !== 'mikast') return [];
  return [...new Set(p.mikastLinks.map(id => { const l = linkById(id); return l ? l.ensembleId : ''; }).filter(id => id && ensembleById(id)))];
}
function personEnsembleIds(p) {
  const ids = new Set([...p.ensembleIds, ...linkedEnsembleIds(p)]);
  return doc.ensembles.filter(e => ids.has(e.id)).map(e => e.id);        // in the ensembles' order
}
function ensembleNames(p) { return personEnsembleIds(p).map(id => ensembleById(id).name); }
function ensembleMembers(eid) { return doc.people.filter(p => personEnsembleIds(p).includes(eid)); }

// ── Dirty / header ────────────────────────────────────────────────────
function markDirty() {
  if (!dirty) { dirty = true; renderHeader(); }
}

function renderHeader() {
  const nameEl = document.getElementById('fileName');
  nameEl.textContent = doc.name || defaultName(doc.kind);
  nameEl.title = docPath || 'Not saved yet';
  const st = document.getElementById('fileStatus');
  st.textContent = !docPath ? 'unsaved' : dirty ? 'unsaved changes' : 'saved';
  st.className = 'mi-file-status' + (docPath && !dirty ? ' ok' : dirty ? ' warn' : '');
  document.getElementById('btnExit').classList.toggle('dirty', dirty);
  bridge.setTitle(`MiKostume · ${doc.name || defaultName(doc.kind)}${dirty ? ' *' : ''}`);
  renderKindUi();
}

// Words that follow the kind of file
function renderKindUi() {
  const K = kindInfo();
  const setText = (id, t) => { const el = document.getElementById(id); if (el && el.textContent !== t) el.textContent = t; };
  setText('fileLabel', K.file);
  setText('brandSub', K.sub);
  setText('btnModeSetup', K.setup);
  document.getElementById('btnModeSetup').title = isChoir() ? 'The school year, its ensembles and their MiKast links' : `The ${K.file.toLowerCase()}'s settings and MiKast link`;
  document.getElementById('miNewYear').hidden = !isChoir();
  document.getElementById('miYearSep').hidden = !isChoir();
  document.getElementById('btnAddEnsemble').hidden = !isChoir();
  document.getElementById('miPieceTypes').hidden = isChoir();          // Phase 4: looks and pieces are Show Choir / Play / Musical only
  document.getElementById('miPiecesCsv').hidden = isChoir();
  setText('setupHead', K.setupHead);
  document.getElementById('search').placeholder = isProd() ? 'Search names, roles, notes…  (Ctrl+F)' : 'Search names, parts, notes…  (Ctrl+F)';
}

// ── Mode: People | Ensembles ──────────────────────────────────────────
function setMode(m) {
  mode = MODES.includes(m) ? m : 'people';
  if ((mode === 'plot' || mode === 'pieces') && doc.kind === 'choir') mode = 'people';   // Choir files have no looks
  try { localStorage.setItem(MODE_KEY, mode); } catch (_) {}
  const ci = document.getElementById('consoleInner');
  ci.classList.toggle('mode-setup', mode === 'setup');
  ci.classList.toggle('mode-wear', mode === 'wear');
  ci.classList.toggle('mode-plot', mode === 'plot');
  ci.classList.toggle('mode-pieces', mode === 'pieces');
  ci.classList.toggle('mode-fits', mode === 'fits');
  document.getElementById('btnModePlot').classList.toggle('on', mode === 'plot');
  document.getElementById('btnModePieces').classList.toggle('on', mode === 'pieces');
  document.getElementById('btnModePeople').classList.toggle('on', mode === 'people');
  document.getElementById('btnModeWear').classList.toggle('on', mode === 'wear');
  document.getElementById('btnModeSetup').classList.toggle('on', mode === 'setup');
  document.getElementById('btnModeFits').classList.toggle('on', mode === 'fits');
  if (typeof tdKeep !== 'undefined' && mode !== 'fits') { tdKeep = new Set(); tdResort(); }     // fittings.js: ticked rows settle once the list is left
  if (mode === 'setup') renderSetup(); else if (mode === 'wear') renderWear();
  else if (mode === 'plot') renderPlot(); else if (mode === 'pieces') renderPieces();
  else if (mode === 'fits') renderFits(); else renderPeople();
}

// ── People list ───────────────────────────────────────────────────────
const listEl   = document.getElementById('peopleList');
const cardEl   = document.getElementById('personCard');
const searchEl = document.getElementById('search');

function matchesSearch(p, q) {
  if (!q) return true;
  const hay = [p.first, p.last, p.pronouns, p.part, p.role, billingLabel(p.billing), p.notes, isChoir() ? ensembleNames(p).join(' ') : '', p.crew ? 'crew' : ''].join(' ').toLowerCase();
  return q.split(/\s+/).every(w => hay.includes(w));
}

function byKindOrder(a, b) {
  if (isProd()) {
    return (a.crew - b.crew) || billingRank(a.billing) - billingRank(b.billing) || sortName(a).localeCompare(sortName(b)) || a.added.localeCompare(b.added);
  }
  if (doc.kind === 'showchoir' && a.crew !== b.crew) return a.crew - b.crew;
  return partRank(a.part) - partRank(b.part) || a.part.toLowerCase().localeCompare(b.part.toLowerCase()) ||
    sortName(a).localeCompare(sortName(b)) || a.added.localeCompare(b.added);
}

// The filter menu's choices for this kind of file: [{ v, label, test(p) }]
function filterChoices() {
  const all = { v: '*', label: 'Everyone', test: () => true };
  if (isChoir()) {
    return [Object.assign({}, all, { label: 'All ensembles' }),
      ...doc.ensembles.map(e => ({ v: 'e:' + e.id, label: e.name, test: p => personEnsembleIds(p).includes(e.id) })),
      { v: 'e:', label: 'In no ensemble', test: p => !personEnsembleIds(p).length }];
  }
  if (isProd()) {
    return [all,
      ...BILLINGS.map(b => ({ v: 'b:' + b.id, label: b.label, test: p => !p.crew && p.billing === b.id })),
      { v: 'b:', label: 'No billing', test: p => !p.crew && !p.billing },
      { v: 'crew', label: 'Crew', test: p => p.crew }];
  }
  const parts = [...new Set(doc.people.map(p => p.part).filter(Boolean))].sort((a, b) => partRank(a) - partRank(b) || a.localeCompare(b));
  return [Object.assign({}, all, { label: 'All parts' }),
    ...parts.map(t => ({ v: 'p:' + t, label: t, test: p => !p.crew && p.part === t })),
    { v: 'p:', label: 'No part', test: p => !p.crew && !p.part },
    { v: 'crew', label: 'Crew', test: p => p.crew }];
}
function filterTest() { const c = filterChoices().find(x => x.v === filterSel); return c ? c.test : () => true; }

// ── Sorting: only when a column heading is clicked (Mike, 2026-11-01) ──
// The list never sorts itself while people are edited. Clicking a heading sorts by that column
// (again: the other way round). Opening a file, importing and MiKast changes sort by the current
// column once; people added since show at the bottom until the next sort. The sort is remembered
// per kind of file on this computer.
const SORT_KEY = 'mikostume.sort.';
let sortBy = { key: 'name', dir: 1 };
let listOrder = [];                     // ids in sorted order
let stickyId = null;                    // the person being edited stays shown even if a filter or search would hide them

function sortCols() {
  if (isChoir()) return [{ label: 'Name', key: 'name' }, { label: 'Part', key: 'part' }, { label: 'Ensembles', key: 'ens' }, { label: 'Measured', key: 'meas' }, { label: 'From', key: 'from' }];
  if (isProd())  return [{ label: 'Name', key: 'name' }, { label: 'Role / track', key: 'role' }, { label: 'Billing', key: 'billing' }, { label: 'Measured', key: 'meas' }, { label: 'From', key: 'from' }];
  return [{ label: 'Name', key: 'name' }, { label: 'Part', key: 'part' }, { label: 'Notes', key: '' }, { label: 'Measured', key: 'meas' }, { label: 'From', key: 'from' }];
}
function loadSort() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(SORT_KEY + doc.kind) || 'null'); } catch (_) {}
  const ok = s && sortCols().some(c => c.key && c.key === s.key);
  sortBy = ok ? { key: s.key, dir: s.dir === -1 ? -1 : 1 } : { key: 'name', dir: 1 };
}
function saveSort() { try { localStorage.setItem(SORT_KEY + doc.kind, JSON.stringify(sortBy)); } catch (_) {} }

// The value a column sorts by: [blank?, value]. Blanks always go last, either way round.
function sortValue(p, key) {
  switch (key) {
    case 'part':    return p.crew ? [2, ''] : !p.part ? [1, ''] : [0, String(partRank(p.part)).padStart(4, '0') + p.part.toLowerCase()];
    case 'role':    return p.crew ? [2, ''] : !p.role ? [1, ''] : [0, p.role.toLowerCase()];
    case 'billing': return p.crew ? [2, ''] : !p.billing ? [1, ''] : [0, String(billingRank(p.billing))];
    case 'ens':     { const ids = personEnsembleIds(p); return ids.length ? [0, ids.map(id => String(doc.ensembles.findIndex(e => e.id === id)).padStart(3, '0')).join(',')] : [1, '']; }
    case 'meas':    return [0, String(measCount(p.meas)).padStart(3, '0')];
    case 'from':    return [0, p.source === 'mikast' ? '0' : '1'];
    default:        return [(p.first || p.last) ? 0 : 1, sortName(p)];
  }
}
function sortCompare(a, b) {
  const va = sortValue(a, sortBy.key), vb = sortValue(b, sortBy.key);
  if (va[0] !== vb[0]) return va[0] - vb[0];
  const c = va[1].localeCompare(vb[1], undefined, { numeric: true }) * sortBy.dir;
  return c || sortName(a).localeCompare(sortName(b)) || a.added.localeCompare(b.added);
}
function resortList() { listOrder = doc.people.slice().sort(sortCompare).map(p => p.id); }
function sortByColumn(key) {
  if (!key) return;
  sortBy = sortBy.key === key ? { key, dir: -sortBy.dir } : { key, dir: 1 };
  saveSort();
  stickyId = null;
  resortList();
  renderPeopleList();
  const row = listEl.querySelector(`.p-row[data-id="${CSS.escape(selectedId || '')}"]`);
  if (row) row.scrollIntoView({ block: 'nearest' });
}
function holdSelected(p) { stickyId = p.id; }

function visiblePeople() {
  const q = searchEl.value.trim().toLowerCase();
  const test = filterTest();
  const at = new Map(listOrder.map((id, i) => [id, i]));
  const pos = p => at.has(p.id) ? at.get(p.id) : Infinity;
  return doc.people
    .filter(p => p.id === stickyId || ((showInactive || p.active) && test(p) && matchesSearch(p, q)))
    .sort((a, b) => (pos(a) - pos(b)) || a.added.localeCompare(b.added));
}

// A headshot from MiKast, or the person's initials (a missing image falls back to them too)
function photoHtml(p, cls) {
  return p.mikastShot
    ? `<span class="photo ${cls || ''}"><img class="shot-img" src="${esc(fileUrl(p.mikastShot))}" alt="" draggable="false" data-init="${esc(initials(p))}"></span>`
    : `<span class="photo ${cls || ''}"><span class="photo-init">${esc(initials(p))}</span></span>`;
}
// No inline handlers (CSP): one listener catches every broken headshot
document.addEventListener('error', e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains('shot-img')) return;
  const span = document.createElement('span');
  span.className = 'photo-init';
  span.textContent = img.dataset.init || '?';
  img.replaceWith(span);
}, true);

function measCell(p) {
  const n = measCount(p.meas);
  const t = p.measUnsent ? 'Changed here: goes to MiKast when you save' : p.measWaiting ? 'Sent, waiting for MiKast (it is open) to pick it up' : `${n} of ${MEAS_SIZES.length} measurements and sizes`;
  return `<div class="p-cell mono${p.measUnsent || p.measWaiting ? ' warn' : ''}" title="${esc(t)}">${n ? `${n}/${MEAS_SIZES.length}` : '<span class="p-none">—</span>'}${p.measUnsent ? ' ●' : p.measWaiting ? ' ◐' : ''}</div>`;
}

function renderPeopleList() {
  const list = visiblePeople();
  const total = doc.people.filter(p => p.active).length;
  const plain = filterSel === '*' && !searchEl.value.trim() && !showInactive;
  document.getElementById('peopleCount').textContent =
    plain || list.length === total ? `${total} ${total === 1 ? 'person' : 'people'}` : `${list.length} of ${total} shown`;
  document.getElementById('peopleHead').innerHTML = '<span></span>' + sortCols().map(c => !c.key ? `<span>${esc(c.label)}</span>`
    : `<button class="sort-h${sortBy.key === c.key ? ' on' : ''}" data-sort="${c.key}" title="Sort by ${esc(c.label.toLowerCase())}${sortBy.key === c.key ? ' (click again to reverse)' : ''}">${esc(c.label)}<span class="sort-arrow">${sortBy.key === c.key ? (sortBy.dir === 1 ? '▲' : '▼') : ''}</span></button>`).join('');

  if (!doc.people.length) {
    listEl.innerHTML = `<div class="p-empty">No one in this ${esc(fileNoun())} yet.<br>Add people one at a time, import a list from a spreadsheet, or link to MiKast.
      <div><button class="mi-btn mi-btn-go" data-act="add">+ Person</button> <button class="mi-btn" data-act="import">Import People…</button> <button class="mi-btn" data-act="link">Link to MiKast…</button></div></div>`;
    return;
  }
  if (!list.length) { listEl.innerHTML = `<div class="p-empty">No one matches.</div>`; return; }
  listEl.innerHTML = list.map(p => {
    const flag = p.mikastFlag ? ' ⚠' : '';
    const c3 = isProd() ? (p.crew ? '<span class="p-none">Crew</span>' : esc(p.role) || '<span class="p-none">—</span>')
      : (p.crew ? '<span class="p-none">Crew</span>' : esc(p.part) || '<span class="p-none">—</span>');
    const c4 = isChoir() ? (esc(ensembleNames(p).join(', ')) || '<span class="p-none">none</span>')
      : isProd() ? (p.crew ? '' : esc(billingLabel(p.billing)) || '<span class="p-none">—</span>')
      : esc(p.notes);
    const c4title = isChoir() ? ensembleNames(p).join(', ') : isProd() ? '' : p.notes;
    return `
    <div class="p-row${p.id === selectedId ? ' sel' : ''}${p.active ? '' : ' inactive'}" data-id="${esc(p.id)}">
      <div class="p-photo">${photoHtml(p, 'sm')}</div>
      <div class="p-name">${esc(fullName(p) || '(no name)')}${p.pronouns ? `<span class="p-pron">${esc(p.pronouns)}</span>` : ''}${p.active ? '' : '<span class="p-left">inactive</span>'}</div>
      <div class="p-cell" title="${esc(isProd() ? p.role : p.part)}">${c3}</div>
      <div class="p-cell" title="${esc(c4title)}">${c4}</div>
      ${measCell(p)}
      <div class="p-cell dim${p.mikastFlag ? ' warn' : ''}" title="${esc(p.mikastFlag ? mikastFlagText(p.mikastFlag) : '')}">${p.source === 'mikast' ? 'MiKast' + flag : 'Typed'}</div>
    </div>`;
  }).join('');
}

function renderFilter() {
  const sel = document.getElementById('filter');
  const choices = filterChoices();
  if (!choices.some(c => c.v === filterSel)) filterSel = '*';
  const n = c => doc.people.filter(p => p.active && c.test(p)).length;
  sel.innerHTML = choices.map(c => `<option value="${esc(c.v)}">${esc(c.label)}${c.v === '*' ? '' : ` (${n(c)})`}</option>`).join('');
  sel.value = filterSel;
  document.getElementById('filterLabel').textContent = isChoir() ? 'Ensemble' : isProd() ? 'Billing' : 'Part';
}

function select(id, scroll) {
  if (id !== selectedId && stickyId && stickyId !== id) { stickyId = null; selectedId = id; renderPeopleList(); }
  selectedId = id;
  listEl.querySelectorAll('.p-row').forEach(r => r.classList.toggle('sel', r.dataset.id === id));
  renderCard();
  if (scroll) {
    const row = listEl.querySelector(`.p-row[data-id="${CSS.escape(id || '')}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }
}

function renderPeople() {
  renderFilter();
  renderPeopleList();
  renderCard();
}

function renderAll() {
  renderHeader();
  renderPeople();
  if (typeof renderSetup === 'function') renderSetup();       // setup.js
  if (typeof renderWear === 'function') renderWear();         // wear.js
  if (typeof renderPlot === 'function') renderPlot();         // plot.js (Phase 4)
  if (typeof renderPieces === 'function') renderPieces();     // pieces.js (Phase 4)
  if (typeof renderFits === 'function') renderFits();         // fittings.js (Phase 6)
  if (typeof mkWatchSync === 'function') mkWatchSync();       // mikast.js: watch the linked MiKast files (A)
}

let listQueued = false;
function queueListRender() {
  if (listQueued) return;
  listQueued = true;
  requestAnimationFrame(() => { listQueued = false; renderPeopleList(); });
}

// ── Person card ───────────────────────────────────────────────────────
function cardSubText(p) {
  if (p.crew) return 'Crew';
  if (isProd()) return [p.role, billingLabel(p.billing)].filter(Boolean).join(' · ') || 'No role yet';
  const bits = [p.part || 'No part'];
  if (isChoir()) bits.push(ensembleNames(p).join(', ') || 'no ensemble');
  return bits.join(' · ');
}

function partOptions() {
  const used = new Set(PART_PRESET);
  doc.people.forEach(p => { if (p.part) used.add(p.part); });
  return [...used].sort((a, b) => partRank(a) - partRank(b) || a.localeCompare(b)).map(t => `<option value="${esc(t)}">`).join('');
}
function pronounOptions() {
  const all = new Set(['she/her', 'he/him', 'they/them']);
  doc.people.forEach(p => { if (p.pronouns) all.add(p.pronouns); });
  return [...all].map(t => `<option value="${esc(t)}">`).join('');
}

function ensembleChips(p) {
  if (!doc.ensembles.length) return `<div class="f-static dim">No ensembles yet. <button class="t-link" data-act="go-setup">Add them under Ensembles</button></div>`;
  const linked = new Set(linkedEnsembleIds(p));
  return `<div class="chips">${doc.ensembles.map(e => {
    const on = p.ensembleIds.includes(e.id) || linked.has(e.id);
    return `<button class="chip${on ? ' on' : ''}${linked.has(e.id) ? ' locked' : ''}" data-ens="${esc(e.id)}"${linked.has(e.id) ? ' title="From the MiKast group linked to this ensemble"' : ''}>${linked.has(e.id) ? '🔗 ' : ''}${esc(e.name)}</button>`;
  }).join('')}</div>`;
}

const RO_MK = ' readonly title="This comes from MiKast: change it there, then Re-sync"';

function renderCard() {
  const p = personById(selectedId);
  if (!p) {
    cardEl.innerHTML = `<div class="card-empty"><div>${doc.people.length
      ? 'Click a name to see their details and measurements.'
      : 'Add the first person with <b>+ Person</b>, use <b>Utilities ▸ Import People…</b>, or link to MiKast.'}</div></div>`;
    cardEl.dataset.id = '';
    return;
  }
  cardEl.dataset.id = p.id;
  const mk = p.source === 'mikast';
  cardEl.innerHTML = `
    <div class="card-top">
      <div class="card-photo" id="cardPhoto">${photoHtml(p, 'lg')}</div>
      <div class="card-id">
        <div class="card-name" id="cardName">${esc(fullName(p) || '(no name)')}</div>
        <div class="card-role" id="cardSub">${esc(cardSubText(p))}</div>
        <div class="card-meta">${mk ? 'From MiKast' : 'Typed in'} · added ${esc(new Date(p.added).toLocaleDateString())}</div>
      </div>
    </div>
    ${typeof mikastCardHtml === 'function' ? mikastCardHtml(p) : ''}

    <div class="f-row"><span class="mi-label">First name</span><input class="mi-input" data-f="first" value="${esc(p.first)}" spellcheck="false"${mk ? RO_MK : ''}></div>
    <div class="f-row"><span class="mi-label">Last name</span><input class="mi-input" data-f="last" value="${esc(p.last)}" spellcheck="false"${mk ? RO_MK : ''}></div>
    <div class="f-row"><span class="mi-label">Pronouns</span><input class="mi-input" data-f="pronouns" value="${esc(p.pronouns)}" list="dlPronouns" placeholder="e.g. she/her, they/them" spellcheck="false"${mk ? RO_MK : ''}><datalist id="dlPronouns">${pronounOptions()}</datalist></div>
    ${usesParts() ? `<div class="f-row top"><span class="mi-label" style="padding-top:6px">Voice part</span>
      <div><input class="mi-input part-in" data-f="part" value="${esc(p.part)}" list="dlParts" placeholder="S1, A2, T1…" spellcheck="false"><datalist id="dlParts">${partOptions()}</datalist>
      <div id="partNote">${typeof mikastPartNote === 'function' ? mikastPartNote(p) : ''}</div></div></div>` : ''}
    ${isProd() ? `<div class="f-row top"><span class="mi-label" style="padding-top:6px">Role / track</span>
      <div><input class="mi-input" data-f="role" value="${esc(p.role)}" placeholder="e.g. Harold Hill, Beverley / Annette" spellcheck="false">
      <div id="roleNote">${typeof mikastRoleNote === 'function' ? mikastRoleNote(p) : ''}</div></div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Billing</span>
      <div><select class="mi-select" data-f="billing"><option value=""${p.billing ? '' : ' selected'}>—</option>${BILLINGS.map(b => `<option value="${b.id}"${p.billing === b.id ? ' selected' : ''}>${esc(b.label)}</option>`).join('')}</select>
      <div id="billingNote">${typeof mikastBillingNote === 'function' ? mikastBillingNote(p) : ''}</div></div></div>` : ''}
    ${isChoir() ? `<div class="f-row top"><span class="mi-label" style="padding-top:6px">Ensembles</span><div id="cardEns">${ensembleChips(p)}</div></div>` : ''}
    ${usesCrew() ? `<div class="f-row"><span class="mi-label">Crew</span><label class="f-check" title="Dressers and wardrobe crew: assigned to quick changes in Phase 7"><input type="checkbox" data-f="crew" ${p.crew ? 'checked' : ''}> Crew (dresser, wardrobe), not a performer</label></div>` : ''}
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-f="notes" rows="3" placeholder="Anything about this person the costume crew should know">${esc(p.notes)}</textarea></div>
    <div class="f-row"><span class="mi-label">Status</span>
      <label class="f-check"><input type="checkbox" data-f="active" ${p.active ? 'checked' : ''}> Active in this ${esc(fileNoun())}</label></div>

    ${typeof wearPersonHtml === 'function' ? wearPersonHtml(p) : ''}

    ${typeof fitPersonHtml === 'function' ? fitPersonHtml(p) : ''}

    ${measHtml(p)}

    <div class="card-foot">
      <span class="card-meta"></span>
      <button class="mi-btn mi-btn-stop" data-act="delete">Delete Person</button>
    </div>`;
}

// ── Measurements on the card (Decision 6: editable here) ──────────────
function measCountText(p) { return `${measCount(p.meas)} of ${MEAS_SIZES.length}`; }
function measUnsentHtml(p) {
  if (p.source !== 'mikast') return '<div class="meas-note">Typed in here: these measurements stay in MiKostume.</div>';
  const lab = keys => keys.map(k => { const f = measField(k); return f ? f.label : k; }).join(', ');
  const waitKeys = Object.keys(p.measPending || {}).filter(k => p.measPending[k] === (p.meas[k] || ''));
  let html = '';
  if (p.measUnsent) html += `<div class="meas-note warn">● Not yet in MiKast: ${esc(lab(p.measUnsentKeys))}. They go to MiKast when you save.
    <button class="t-link" data-act="meas-revert" title="Put back what MiKast has">Use MiKast’s</button></div>`;
  if (waitKeys.length) html += `<div class="meas-note warn">◐ Waiting for MiKast: ${esc(lab(waitKeys))}. MiKast is open, and saves them when it picks them up.</div>`;
  if (p.measFromMk) html += `<div class="meas-note mk-from">Updated from MiKast${p.measFromMk.date ? ' ' + esc(dayText(p.measFromMk.date)) : ''}: ${esc(lab(p.measFromMk.boxes))}</div>`;
  return html || `<div class="meas-note">From MiKast. Changes made here go back to MiKast when you save.</div>`;
}
function measHtml(p) {
  const unit = measUnitLabel(doc.units);
  const box = f => {
    const v = p.meas[f.key] || '';
    if (f.kind === 'long') return `<label class="m-box m-long" title="${esc(f.tip)}"><span class="mi-label">${esc(f.label)}</span>
      <textarea class="mi-input" data-m="${f.key}" rows="2" spellcheck="true">${esc(v)}</textarea></label>`;
    return `<label class="m-box" title="${esc(f.tip)}"><span class="mi-label">${esc(f.label)}</span>
      <span class="m-in"><input class="mi-input" data-m="${f.key}" value="${esc(v)}" spellcheck="false"${f.ph ? ` placeholder="${esc(f.ph)}"` : ''}>${f.kind === 'len' ? `<span class="m-unit">${unit}</span>` : ''}${f.key === 'measDate' ? '<button class="mi-btn m-today" data-act="meas-today" title="Fill in today\'s date">Today</button>' : ''}</span></label>`;
  };
  const otherUnit = p.source === 'mikast' && p.mikastUnit !== doc.units
    ? `<div class="meas-note warn">MiKast measures this production in ${measUnitLabel(p.mikastUnit)}; this ${esc(fileNoun())} is set to ${unit}. Numbers are never converted.</div>` : '';
  return `<div class="meas${measOpen ? ' open' : ''}" id="measBox">
    <button class="meas-head" data-act="meas-fold" title="Show or hide measurements"><span class="meas-arrow">▸</span>Measurements<span class="meas-count" id="measCount">${measCountText(p)}</span><span class="meas-dot" id="measDot"${p.measUnsent || p.measWaiting ? '' : ' hidden'}>${p.measUnsent ? '● not yet in MiKast' : '◐ waiting for MiKast'}</span></button>
    <div class="meas-body">
      <div class="meas-unit"><span>Lengths in</span>
        <div class="seg" role="group" aria-label="Unit">
          <button class="mi-btn seg-btn${unit === 'in' ? ' on' : ''}" data-act="meas-unit" data-u="in" title="Inches. Only changes the label: numbers already typed are not converted">in</button>
          <button class="mi-btn seg-btn${unit === 'cm' ? ' on' : ''}" data-act="meas-unit" data-u="cm" title="Centimetres. Only changes the label: numbers already typed are not converted">cm</button>
        </div><span class="meas-hint">for the whole ${esc(fileNoun())} · hover a box for where to measure</span></div>
      ${otherUnit}
      <div id="measNote">${measUnsentHtml(p)}</div>
      ${MEAS_GROUPS.map(g => `<div class="meas-grp">${esc(g)}</div>
        <div class="meas-grid${g === 'Fitting' ? ' fit' : ''}">${MEAS_FIELDS.filter(f => f.group === g).map(box).join('')}</div>`).join('')}
    </div>
  </div>`;
}
function todayText() { return new Date().toLocaleDateString(); }
// Typed here: that box is no longer "from MiKast" (C)
function measFromMkEdited(p, k) {
  if (!p.measFromMk) return;
  p.measFromMk.boxes = p.measFromMk.boxes.filter(x => x !== k);
  if (!p.measFromMk.boxes.length) p.measFromMk = null;
}
function afterMeasChange(p) {
  refreshUnsent(p);
  const c = document.getElementById('measCount'); if (c) c.textContent = measCountText(p);
  const d = document.getElementById('measDot'); if (d) { d.hidden = !p.measUnsent && !p.measWaiting; d.textContent = p.measUnsent ? '● not yet in MiKast' : '◐ waiting for MiKast'; }
  const n = document.getElementById('measNote'); if (n) n.innerHTML = measUnsentHtml(p);
  queueListRender();
}

cardEl.addEventListener('input', e => {
  const el = e.target;
  const p = personById(cardEl.dataset.id);
  if (!p || !el.dataset) return;
  holdSelected(p);
  const mkey = el.dataset.m;
  if (mkey) {
    if (el.value.trim()) p.meas[mkey] = el.value; else delete p.meas[mkey];
    measFromMkEdited(p, mkey);
    markDirty();
    afterMeasChange(p);
    return;
  }
  const f = el.dataset.f;
  if (!f || el.readOnly) return;
  if (f === 'active') { p.active = !!el.checked; markDirty(); renderFilter(); renderPeopleList(); return; }
  if (f === 'crew') {
    p.crew = !!el.checked; markDirty();
    document.getElementById('cardSub').textContent = cardSubText(p);
    renderFilter(); renderPeopleList(); return;
  }
  if (f === 'billing') {
    p.billing = normBilling(el.value);
    if (p.source === 'mikast') p.billingManual = p.billing !== p.mikastBilling;
    const bn = document.getElementById('billingNote');
    if (bn && typeof mikastBillingNote === 'function') bn.innerHTML = mikastBillingNote(p);
  } else {
    p[f] = el.value;
  }
  markDirty();
  if (f === 'part' && p.source === 'mikast') {
    p.partManual = p.part.trim() !== p.mikastPart;
    const pn = document.getElementById('partNote');
    if (pn && typeof mikastPartNote === 'function') pn.innerHTML = mikastPartNote(p);
  }
  if (f === 'role' && p.source === 'mikast') {
    p.roleManual = p.role.trim() !== p.mikastRole;
    const rn = document.getElementById('roleNote');
    if (rn && typeof mikastRoleNote === 'function') rn.innerHTML = mikastRoleNote(p);
  }
  if (f === 'first' || f === 'last') {
    document.getElementById('cardName').textContent = fullName(p) || '(no name)';
    if (!p.mikastShot) document.getElementById('cardPhoto').innerHTML = photoHtml(p, 'lg');
  }
  if (['part', 'role', 'billing'].includes(f)) document.getElementById('cardSub').textContent = cardSubText(p);
  if (f === 'part' || f === 'billing') renderFilter();
  queueListRender();
});
// Trim text when a box is left
cardEl.addEventListener('change', e => {
  const el = e.target;
  const p = personById(cardEl.dataset.id);
  if (!p || !el.dataset || el.type === 'checkbox' || el.tagName === 'SELECT') return;
  holdSelected(p);
  if (el.dataset.m) {
    const k = el.dataset.m, v = el.value.trim();
    if (v) p.meas[k] = v; else delete p.meas[k];
    if (el.value !== v) el.value = v;
    afterMeasChange(p);
    return;
  }
  const f = el.dataset.f;
  if (!f || el.readOnly || typeof p[f] !== 'string') return;
  const v = f === 'notes' ? el.value.replace(/\s+$/, '') : el.value.trim();
  p[f] = v;
  if (el.value !== v) el.value = v;
  if (f === 'part' && p.source === 'mikast') p.partManual = p.part !== p.mikastPart;
  if (f === 'role' && p.source === 'mikast') p.roleManual = p.role !== p.mikastRole;
  if (f === 'part' || f === 'role') { renderFilter(); queueListRender(); }
});

cardEl.addEventListener('click', async e => {
  const p = personById(cardEl.dataset.id);
  if (!p) return;
  const chip = e.target.closest('[data-ens]');
  if (chip) {
    const id = chip.dataset.ens;
    if (linkedEnsembleIds(p).includes(id)) { toast('This ensemble comes from the linked MiKast group. Change the group in MiKast, then Re-sync.', ''); return; }
    holdSelected(p);
    p.ensembleIds = p.ensembleIds.includes(id) ? p.ensembleIds.filter(x => x !== id) : [...p.ensembleIds, id];
    markDirty();
    document.getElementById('cardEns').innerHTML = ensembleChips(p);
    document.getElementById('cardSub').textContent = cardSubText(p);
    renderFilter(); renderPeopleList();
    return;
  }
  const wo = e.target.closest('[data-wopen]');
  if (wo) { wearOpenItem(wo.dataset.wopen); return; }               // wear.js
  const wa = e.target.closest('[data-w-act]');
  if (wa) { wearPersonAct(wa.dataset.wAct, p, wa); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'delete') deletePerson(p);
  else if (act === 'go-setup') setMode('setup');
  else if (act === 'meas-fold') {
    measOpen = !measOpen;
    try { localStorage.setItem(MEAS_OPEN_KEY, measOpen ? '1' : '0'); } catch (_) {}
    document.getElementById('measBox').classList.toggle('open', measOpen);
  }
  else if (act === 'meas-unit') {
    const u = b.dataset.u === 'cm' ? 'cm' : 'in';
    if (u === doc.units) return;
    doc.units = u;
    markDirty();
    renderCard();
    if (typeof renderSetup === 'function') renderSetup();
  }
  else if (act === 'meas-today') {
    const inp = cardEl.querySelector('[data-m="measDate"]');
    if (inp) { inp.value = todayText(); p.meas.measDate = inp.value; markDirty(); afterMeasChange(p); }
  }
  else if (act === 'meas-revert') {
    const ok = await ask(`Use MiKast’s measurements for ${fullName(p) || 'this person'}?`,
      'The changes made here (marked “not yet in MiKast”) are replaced by what MiKast had at the last sync. Anything already sent to MiKast stays there.',
      [{ label: 'Cancel', value: false }, { label: 'Use MiKast’s', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
    p.meas = Object.assign({}, p.measBase);
    p.measPending = {};
    markDirty();
    refreshUnsent(p);
    renderCard();
    renderPeopleList();
  }
  else if (act.startsWith('mk-')) mikastCardAct(act, p);     // mikast.js
});

function addPerson() {
  if (mode !== 'people') setMode('people');
  const raw = { id: uid() };
  // A filter in use gives the new person that ensemble / part / billing
  if (filterSel.startsWith('e:') && filterSel.length > 2) raw.ensembleIds = [filterSel.slice(2)];
  if (filterSel.startsWith('p:')) raw.part = filterSel.slice(2);
  if (filterSel.startsWith('b:')) raw.billing = filterSel.slice(2);
  if (filterSel === 'crew') raw.crew = true;
  const p = normalizePerson(raw, new Set(doc.ensembles.map(e => e.id)));
  doc.people.push(p);
  markDirty();
  if (searchEl.value) searchEl.value = '';
  renderFilter();
  renderPeopleList();
  select(p.id, true);
  const first = cardEl.querySelector('[data-f="first"]');
  if (first) first.focus({ preventScroll: true });
}

async function deletePerson(p) {
  const nWear = personItems(p).length;
  const fc = fitDeleteCounts(p);                                       // fittings.js (Mike, 2026-11-07: their fittings go with them)
  const nTodo = doc.todos.filter(t => t.personId === p.id).length;
  const ok = await ask(`Delete ${fullName(p) || 'this person'}?`,
    (nWear ? `Their ${nWear} garment${nWear === 1 ? '' : 's'} go${nWear === 1 ? 'es' : ''} back to stock (checked in, assignment ended, noted in each garment's history). ` : '') +
    (fc.fits ? `Their ${fc.fits} fitting${fc.fits === 1 ? '' : 's'} go${fc.fits === 1 ? 'es' : ''} too, with ${fc.fits === 1 ? 'its' : 'their'} to-dos${fc.open ? ` (${fc.open} still open)` : ''}. ` : '') +
    (nTodo > fitTodoCount(p) ? `Their other to-dos stay on the list, for no one. ` : '') +
    (Object.keys(p.meas).length ? 'Their measurements in this file go too. ' : '') +
    (p.source === 'mikast' ? 'They come from MiKast, so re-syncs will leave them out from now on (the MiKast section of the settings card can bring them back). Nothing is deleted in MiKast. ' : '') +
    `To keep them on record, untick “Active in this ${fileNoun()}” instead.`, [
    { label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const vis = visiblePeople();
  const i = vis.findIndex(x => x.id === p.id);
  wearForgetPerson(p);                                                 // wear.js
  plotForgetPerson(p.id);                                              // plot.js
  fitForgetPerson(p);                                                  // fittings.js
  doc.people = doc.people.filter(x => x.id !== p.id);
  if (p.source === 'mikast') { const k = p.mikastProd + ':' + p.mikastId; if (!doc.mikastLeftOut.includes(k)) doc.mikastLeftOut.push(k); }
  markDirty();
  const next = vis[i + 1] || vis[i - 1] || null;
  selectedId = next ? next.id : null;
  renderPeople();
  if (typeof renderSetup === 'function') renderSetup();
}

// Select a person in the list, clearing a search or filter that would hide them
function showPerson(p) {
  if (mode !== 'people') setMode('people');
  if (!visiblePeople().includes(p)) {
    searchEl.value = '';
    filterSel = '*';
    if (!p.active) { showInactive = true; const cb = document.getElementById('showInactive'); if (cb) cb.checked = true; }
    renderFilter();
    renderPeopleList();
  }
  select(p.id, true);
}

// ── List interaction ──────────────────────────────────────────────────
listEl.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b) {
    if (b.dataset.act === 'add') addPerson();
    else if (b.dataset.act === 'import') openImport();
    else if (b.dataset.act === 'link') { setMode('setup'); if (typeof setupStartLink === 'function') setupStartLink(); }
    return;
  }
  const row = e.target.closest('.p-row');
  if (!row) return;
  select(row.dataset.id);
});

// ── Import People window ──────────────────────────────────────────────
const importOverlay = document.getElementById('importOverlay');
const importBody = document.getElementById('importBody');
let imp = null;   // { source, rows, header, map: {field: colIndex|-1}, pasted, ensembleId }
function importOpen() { return importOverlay.classList.contains('open'); }

function openImport() {
  imp = { source: '', rows: [], header: false, map: {}, pasted: '',
    ensembleId: isChoir() && filterSel.startsWith('e:') && filterSel.length > 2 ? filterSel.slice(2) : '' };
  renderImport();
  importOverlay.classList.add('open');
  setTimeout(() => { const ta = document.getElementById('imPaste'); if (ta) ta.focus({ preventScroll: true }); }, 0);
}
function closeImport() { importOverlay.classList.remove('open'); imp = null; }

function setImportText(text, source) {
  const rows = parseDelimited(text);
  imp.rows = rows;
  imp.source = source;
  imp.header = rows.length > 0 && looksLikeHeader(rows[0]);
  autoMap();
}
function autoMap() {
  imp.map = {};
  importFields(doc.kind).forEach(f => { imp.map[f.key] = -1; });
  const cols = colCount();
  if (imp.header) {
    for (let c = 0; c < cols; c++) {
      const f = guessField(imp.rows[0][c]);
      if (f && imp.map[f] === -1) imp.map[f] = c;
    }
    if (imp.map.first >= 0 && imp.map.full >= 0) imp.map.full = -1;
  } else if (cols) {
    imp.map.full = 0;                       // no headings: the first column is the name
  }
}
function colCount() { return imp.rows.reduce((n, r) => Math.max(n, r.length), 0); }
function dataRows() { return imp.header ? imp.rows.slice(1) : imp.rows; }

function rowPerson(r) {
  const get = k => (imp.map[k] >= 0 ? (r[imp.map[k]] || '').trim() : '');
  let first = get('first'), last = get('last');
  if (!first && !last && get('full')) ({ first, last } = splitFullName(get('full')));
  if (!first && !last) return null;
  return { first, last, part: get('part'), role: get('role').replace(/\s+/g, ' '), billing: normBilling(get('billing')),
    pronouns: get('pronouns'), notes: get('notes'), ensembles: isChoir() ? splitList(get('ensemble')) : [] };
}
function nameKey(first, last) { return `${String(first || '').trim().toLowerCase()}|${String(last || '').trim().toLowerCase()}`; }

// Names already in the file are skipped. The same name twice in the list is kept and flagged.
function importPlan() {
  const have = new Set(doc.people.map(p => nameKey(p.first, p.last)));
  const seen = new Map();
  const plan = dataRows().map(r => {
    const p = rowPerson(r);
    if (!p) return { p: null, why: 'no name' };
    const k = nameKey(p.first, p.last);
    if (have.has(k)) return { p, why: 'already here' };
    seen.set(k, (seen.get(k) || 0) + 1);
    return { p, why: '', k };
  });
  plan.forEach(x => { x.twice = !!(x.k && seen.get(x.k) > 1); });
  return plan;
}
function ensByName(name) { return doc.ensembles.find(e => e.name.trim().toLowerCase() === String(name).trim().toLowerCase()) || null; }

function renderImport() {
  const cols = colCount();
  const head = imp.header ? imp.rows[0] : [];
  const colName = c => (head[c] && head[c].trim()) ? head[c].trim() : `Column ${c + 1}`;
  const plan = cols ? importPlan() : [];
  const add = plan.filter(x => !x.why);
  const skip = plan.filter(x => x.why);
  const twice = add.filter(x => x.twice).length;
  const newEns = isChoir() ? [...new Set(add.flatMap(x => x.p.ensembles).filter(n => !ensByName(n)).map(n => n.trim()))] : [];
  const fields = importFields(doc.kind);
  const mapSel = f => `<label title="${esc(f.hint || '')}"><span class="mi-label">${esc(f.label)}</span>
        <select class="mi-select" data-map="${f.key}"><option value="-1">—</option>${Array.from({ length: cols }, (_, c) =>
          `<option value="${c}"${imp.map[f.key] === c ? ' selected' : ''}>${esc(colName(c))}</option>`).join('')}</select></label>`;
  const shown = fields.filter(f => !['first', 'last', 'full'].includes(f.key));
  const cell = (p, k) => {
    if (k === 'billing') return esc(billingLabel(p.billing));
    if (k === 'ensemble') return p.ensembles.map(n => ensByName(n) ? esc(n) : `${esc(n)} <span class="im-new">new</span>`).join(', ');
    return esc(p[k]);
  };
  importBody.innerHTML = `
    <div class="modal-title">Import People</div>
    <div class="modal-sub">Choose a CSV file, or copy the cells in Excel or Google Sheets and paste them below. Names already in this ${esc(fileNoun())} are skipped. Measurements come from MiKast, or are typed on each card.</div>
    <div class="im-top">
      <button class="mi-btn" id="imFile">Choose CSV File…</button>
      <span class="im-note" style="margin:0">${imp.source ? esc(imp.source) + ` · ${dataRows().length} row${dataRows().length === 1 ? '' : 's'}` : 'or paste:'}</span>
      <div class="tb-fill"></div>
      ${cols ? `<label class="f-check"><input type="checkbox" id="imHeader" ${imp.header ? 'checked' : ''}> First row is column names</label>` : ''}
    </div>
    ${imp.source && imp.source !== 'Pasted text' ? '' : `<textarea class="mi-input im-paste mi-scroll" id="imPaste" spellcheck="false" placeholder="Paste the list here: one person per line, columns separated by tabs (from a spreadsheet) or commas.">${esc(imp.pasted || '')}</textarea>`}
    ${cols ? `
    <div class="im-map">${fields.map(mapSel).join('')}
      ${isChoir() ? `<label title="Everyone imported also goes into this ensemble"><span class="mi-label">Add all to</span>
        <select class="mi-select" id="imEns"><option value="">— no ensemble —</option>${doc.ensembles.map(e => `<option value="${esc(e.id)}"${imp.ensembleId === e.id ? ' selected' : ''}>${esc(e.name)}</option>`).join('')}</select></label>` : ''}</div>
    <div class="im-prev-wrap mi-scroll"><table class="im-prev"><thead><tr><th></th><th>First name</th><th>Last name</th>${shown.map(f => `<th>${esc(f.label)}</th>`).join('')}</tr></thead><tbody>
      ${plan.slice(0, 300).map(x => `<tr class="${x.why ? 'skip' : ''}" title="${esc(x.why || (x.twice ? 'Same name twice in the list: both are added' : ''))}">
        <td class="im-why">${x.why ? esc(x.why) : x.twice ? 'same name twice' : ''}</td>
        <td>${x.p ? esc(x.p.first) : ''}</td><td>${x.p ? esc(x.p.last) : ''}</td>
        ${shown.map(f => `<td>${x.p ? cell(x.p, f.key) : ''}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>
    <div class="im-note">${add.length} ${add.length === 1 ? 'person' : 'people'} will be added${skip.length ? ` · ${skip.length} skipped (crossed out)` : ''}${newEns.length ? ` · new ensemble${newEns.length === 1 ? '' : 's'}: ${esc(newEns.join(', '))}` : ''}${twice ? ` · ${twice} share a name` : ''}.</div>`
    : '<div class="im-note">Nothing read yet.</div>'}
    <div class="im-foot">
      <div class="tb-fill"></div>
      <button class="mi-btn" id="imCancel">Cancel</button>
      <button class="mi-btn mi-btn-go" id="imGo" style="padding:9px 18px"${add.length ? '' : ' disabled'}>Import ${add.length || ''}</button>
    </div>`;
}

importBody.addEventListener('input', e => {
  if (e.target.id !== 'imPaste') return;
  imp.pasted = e.target.value;
  const keep = e.target.selectionStart;
  setImportText(imp.pasted, 'Pasted text');
  renderImport();
  const ta = document.getElementById('imPaste');
  if (ta) { ta.focus({ preventScroll: true }); try { ta.setSelectionRange(keep, keep); } catch (_) {} }
});
importBody.addEventListener('change', e => {
  if (e.target.id === 'imHeader') { imp.header = e.target.checked; autoMap(); renderImport(); return; }
  if (e.target.id === 'imEns') { imp.ensembleId = ensembleById(e.target.value) ? e.target.value : ''; return; }
  const k = e.target.dataset && e.target.dataset.map;
  if (k) {
    const v = Number(e.target.value);
    if (v >= 0) Object.keys(imp.map).forEach(x => { if (imp.map[x] === v) imp.map[x] = -1; });   // a column feeds one field
    imp.map[k] = v;
    if (k === 'full' && v >= 0) { imp.map.first = -1; imp.map.last = -1; }
    if ((k === 'first' || k === 'last') && v >= 0) imp.map.full = -1;
    renderImport();
  }
});
importBody.addEventListener('click', async e => {
  if (e.target.id === 'imCancel') { closeImport(); return; }
  if (e.target.id === 'imFile') {
    let r;
    try { r = await bridge.importPick(); } catch (err) { r = { error: cleanErr(err) }; }
    if (!r || r.canceled || !imp) return;
    if (r.error) { toast(r.error, 'err'); return; }
    setImportText(r.text, r.name);
    renderImport();
    return;
  }
  if (e.target.id === 'imGo') doImport();
});

function doImport() {
  const plan = importPlan().filter(x => !x.why);
  if (!plan.length) return;
  const before = doc.ensembles.length;
  for (const { p } of plan) {
    const ensIds = new Set();
    if (imp.ensembleId && ensembleById(imp.ensembleId)) ensIds.add(imp.ensembleId);
    p.ensembles.forEach(n => {
      let en = ensByName(n);
      if (!en) { en = { id: uid(), name: n.trim(), notes: '' }; doc.ensembles.push(en); }
      ensIds.add(en.id);
    });
    doc.people.push(normalizePerson({ id: uid(), first: p.first, last: p.last, pronouns: p.pronouns, part: p.part, role: p.role, billing: p.billing,
      notes: p.notes, ensembleIds: [...ensIds], source: 'manual' }, new Set(doc.ensembles.map(x => x.id))));
  }
  const newEns = doc.ensembles.length - before;
  markDirty();
  closeImport();
  resortList();
  if (mode !== 'people') setMode('people'); else renderPeople();
  if (typeof renderSetup === 'function') renderSetup();
  toast(`Imported ${plan.length} ${plan.length === 1 ? 'person' : 'people'}${newEns ? ` · ${newEns} new ensemble${newEns === 1 ? '' : 's'}` : ''}`, 'ok');
}

// ── Export CSV ────────────────────────────────────────────────────────
async function exportCsv() {
  if (!docPath) {
    const N = fileNoun();
    const ok = await ask(`Save the ${N} first?`, `The CSV goes into the ${N}’s reports folder, so the ${N} needs saving first.`,
      [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
    if (!ok || !(await saveDoc(false))) return;
  }
  const list = doc.people.slice().sort(sortCompare);
  const cols = [
    { head: 'First name', get: p => p.first }, { head: 'Last name', get: p => p.last }, { head: 'Pronouns', get: p => p.pronouns },
    ...(usesParts() ? [{ head: 'Voice part', get: p => p.part }] : []),
    ...(isChoir() ? [{ head: 'Ensembles', get: p => ensembleNames(p).join(', ') }] : []),
    ...(isProd() ? [{ head: 'Role / track', get: p => p.role }, { head: 'Billing', get: p => billingLabel(p.billing) }] : []),
    ...(usesCrew() ? [{ head: 'Crew', get: p => p.crew ? 'yes' : '' }] : []),
    { head: 'Notes', get: p => p.notes }, { head: 'Active', get: p => p.active ? 'yes' : 'no' },
    { head: 'From', get: p => p.source === 'mikast' ? 'MiKast' : 'Typed' },
    { head: 'Not yet in MiKast', get: p => p.measUnsent ? 'yes' : '' }
  ];
  let r;
  try { r = await bridge.reports.saveText(peopleCsv(list, cols, doc.units), docPath, 'People.csv'); }
  catch (err) { r = { error: cleanErr(err) }; }
  if (r.error) { toast(r.error, 'err'); return; }
  const ans = await ask('Saved People.csv', r.path, [
    { label: 'Close', value: '' }, { label: 'Show in Folder', value: 'reveal' }, { label: 'Open', value: 'open', cls: 'mi-btn-go' }], '');
  if (ans === 'open') bridge.reports.open(r.path);
  else if (ans === 'reveal') bridge.reports.reveal(r.path);
}

// ── Files ─────────────────────────────────────────────────────────────
function serializeDoc() {
  const out = JSON.parse(JSON.stringify(doc));
  out.people.forEach(p => { delete p.measUnsent; delete p.measWaiting; delete p.measUnsentKeys; });   // worked out again on open
  return out;
}

async function askToSave() {
  if (!dirty) return 'discard';
  const ans = await ask(`Save changes to “${doc.name || defaultName(doc.kind)}”?`, 'Your changes will be lost if you don’t save them.', [
    { label: 'Cancel', value: 'cancel' },
    { label: 'Don’t Save', value: 'discard' },
    { label: 'Save', value: 'save', cls: 'mi-btn-go' }
  ], 'cancel');
  if (ans === 'save') return (await saveDoc(false)) ? 'saved' : 'cancel';
  return ans;
}

async function saveDoc(saveAs) {
  if (typeof boardCommitText === 'function') boardCommitText();      // board.js: a note being typed
  // Phase 3: measurements changed here go to MiKast first (Mike, 2026-11-01: automatically on save)
  if (typeof mikastSend === 'function' && doc.people.some(p => p.measUnsent)) {
    try { await mikastSend(true); } catch (err) { toast('Measurements not sent to MiKast: ' + cleanErr(err), 'err'); }
    renderPeopleList(); renderCard();
  }
  let r;
  try {
    r = await bridge.saveFile(serializeDoc(), saveAs ? null : docPath,
      { from: photoHome, keep: typeof boardKeepFiles === 'function' ? boardKeepFiles() : [] });   // pictures come along on Save As / New Year
  } catch (err) {
    toast('Save failed: ' + cleanErr(err), 'err');
    return false;
  }
  if (!r || r.canceled) return false;
  if (r.error) { toast(r.error, 'err'); return false; }
  docPath = r.filePath;
  photoHome = docPath;
  doc.name = stripExt(baseName(docPath));
  dirty = false;
  renderAll();
  toast('Saved', 'ok');
  if (r.missingPhotos) toast(`${r.missingPhotos} picture${r.missingPhotos === 1 ? ' is' : 's are'} missing from the photos folder.`, 'err');
  const sb = document.getElementById('btnSave');
  sb.classList.add('flash');
  setTimeout(() => sb.classList.remove('flash'), 400);
  return true;
}

function resetView() {
  selectedId = null;
  stickyId = null;
  loadSort();
  resortList();
  filterSel = '*';
  searchEl.value = '';
  if (typeof setupReset === 'function') setupReset();          // setup.js
  if (typeof wearReset === 'function') wearReset();            // wear.js
  if (typeof plotReset === 'function') plotReset();            // plot.js
  if (typeof piecesReset === 'function') piecesReset();        // pieces.js
  if (typeof fitsReset === 'function') fitsReset();            // fittings.js
}

// New asks what kind of file first, on the start screen
function newDocCmd() { showStart(true); }

async function startNew(kind) {
  if ((await askToSave()) === 'cancel') return false;
  doc = newDoc(kind);
  docPath = null;
  photoHome = null;
  dirty = false;
  resetView();
  hideStart();
  setMode(kind === 'choir' ? 'setup' : 'people');               // a new school year starts with its ensembles
  renderAll();
  return true;
}

async function openDocCmd() {
  if ((await askToSave()) === 'cancel') return;
  let r;
  try { r = await bridge.openFile(); } catch (err) { toast('Open failed: ' + cleanErr(err), 'err'); return; }
  loadOpened(r);
}
async function openRecent(p) {
  if ((await askToSave()) === 'cancel') return;
  let r;
  try { r = await bridge.openPath(p); } catch (err) { toast('Open failed: ' + cleanErr(err), 'err'); return; }
  if (r && r.error) renderStart();                    // it may have gone: list again
  loadOpened(r);
}
function loadOpened(r) {
  if (!r || r.canceled) return;
  if (r.error) { toast(r.error, 'err'); return; }
  let d;
  try {
    d = normalizeDoc(r.file);
  } catch (err) {
    toast('That MiKostume file could not be read: ' + cleanErr(err), 'err');
    return;
  }
  doc = d;
  doc.name = stripExt(baseName(r.filePath));
  docPath = r.filePath;
  photoHome = r.filePath;
  dirty = false;
  resetView();
  hideStart();
  renderAll();
  if (doc.mikastLinks.length) mikastCheckOnOpen();      // mikast.js: show what changed in MiKast
  plotCheckOnOpen();                                     // plot.js: and in MiStage (waits for MiKast's preview)
}

// ── New Year from This One (Decision 15) ──────────────────────────────
// Next year's file: the ensembles, their MiKast links and (by choice) the
// people. Garments and anything still checked out carry over too
// once Phase 2 is built. This year's file is left as it is.
const nyOverlay = document.getElementById('nyOverlay');
const nyBody = document.getElementById('nyBody');
let ny = null;
function nyOpen() { return nyOverlay.classList.contains('open'); }
function openNewYear() {
  if (!isChoir()) return;
  const year = nextYearText(doc.year) || schoolYear(new Date(new Date().getFullYear() + 1, 7, 1));
  const name = nextYearText(doc.name) || `${doc.name} ${year}`;
  ny = { year, name, people: true, links: true };
  renderNewYear();
  nyOverlay.classList.add('open');
  setTimeout(() => { const el = document.getElementById('nyYear'); if (el) { el.focus({ preventScroll: true }); el.select(); } }, 0);
}
function closeNewYear() { nyOverlay.classList.remove('open'); ny = null; }
function renderNewYear() {
  const act = doc.people.filter(p => p.active).length, inact = doc.people.length - act;
  nyBody.innerHTML = `
    <div class="modal-title">New Year from This One</div>
    <div class="modal-sub">Makes next year’s file from “${esc(doc.name)}”. This year’s file stays as it is, with its history.</div>
    <div class="pr-row"><span class="mi-label">School year</span><input class="mi-input" id="nyYear" value="${esc(ny.year)}" spellcheck="false"></div>
    <div class="pr-row"><span class="mi-label">File name</span><input class="mi-input" id="nyName" value="${esc(ny.name)}" spellcheck="false"></div>
    <div class="pr-row top"><span class="mi-label">Carry over</span><div class="ny-opts">
      <div class="f-check static">✓ The ${doc.ensembles.length} ensemble${doc.ensembles.length === 1 ? '' : 's'} and the length unit (${measUnitLabel(doc.units)})</div>
      <label class="f-check"><input type="checkbox" id="nyPeople"${ny.people ? ' checked' : ''}> The ${act} active ${act === 1 ? 'person' : 'people'}, with their ensembles and measurements${inact ? ` <span class="p-none">(${inact} inactive left behind)</span>` : ''}</label>
      <label class="f-check"><input type="checkbox" id="nyLinks"${ny.links ? ' checked' : ''}${doc.mikastLinks.length ? '' : ' disabled'}> The MiKast links${doc.mikastLinks.length ? ` (${doc.mikastLinks.length})` : ' <span class="p-none">(none)</span>'}</label>
      <div class="f-check static">✓ The garments (${doc.wear.length}), with what is assigned or out. People who still have a garment come along even if not ticked above; the history stays in this year’s file.</div>
      ${doc.todos.some(t => !t.done) ? `<div class="f-check static">✓ The ${doc.todos.filter(t => !t.done).length} open to-do${doc.todos.filter(t => !t.done).length === 1 ? '' : 's'}, marked with this year. Fittings and done to-dos stay in this year’s file.</div>` : ''}
      <div class="f-hint">If MiKast has a new file for next year, use Find File… on each link afterwards.</div>
    </div></div>
    <div class="modal-btns"><button class="mi-btn" id="nyCancel">Cancel</button><button class="mi-btn mi-btn-go" id="nyGo" style="padding:9px 18px">Make Next Year…</button></div>`;
}
nyBody.addEventListener('input', e => {
  if (!ny) return;
  if (e.target.id === 'nyYear') {
    const before = ny.year;
    ny.year = e.target.value;
    // The name follows the year while it still holds the year as offered
    const nameEl = document.getElementById('nyName');
    if (nameEl && before && nameEl.value.includes(before) && ny.year.trim()) { ny.name = nameEl.value.replace(before, ny.year); nameEl.value = ny.name; }
  }
  else if (e.target.id === 'nyName') ny.name = e.target.value;
});
nyBody.addEventListener('change', e => {
  if (!ny) return;
  if (e.target.id === 'nyPeople') ny.people = e.target.checked;
  else if (e.target.id === 'nyLinks') ny.links = e.target.checked;
});
nyBody.addEventListener('click', async e => {
  if (!ny) return;
  if (e.target.id === 'nyCancel') { closeNewYear(); return; }
  if (e.target.id !== 'nyGo') return;
  const opts = Object.assign({}, ny, { year: ny.year.trim(), name: ny.name.replace(/[\\/:*?"<>|]+/g, '-').trim() });
  if (!opts.name) { toast('Type a file name for next year.', 'err'); return; }
  closeNewYear();
  if (dirty) {
    const ans = await ask(`Save this year first?`, `“${doc.name}” has unsaved changes. Save them before making next year’s file?`, [
      { label: 'Cancel', value: 'cancel' }, { label: 'Don’t Save', value: 'discard' }, { label: 'Save', value: 'save', cls: 'mi-btn-go' }], 'cancel');
    if (ans === 'cancel') return;
    if (ans === 'save' && !(await saveDoc(false))) return;
  }
  makeNextYear(opts);
});
function nextYearDoc(src, opts) {
  const d = JSON.parse(JSON.stringify(src));
  d.id = uid();
  d.name = opts.name;
  d.year = opts.year;
  d.notes = '';
  if (!opts.links) {
    d.mikastLinks = [];
    d.mikastLeftOut = [];
  } else {
    d.mikastLinks.forEach(l => { l.lastSync = ''; l.savedAt = ''; });   // read MiKast fresh next time
  }
  const holders = wearForNextYear(d);                     // wear.js: people who have an item assigned or out come along
  fitForNextYear(d, src);                                 // fittings.js: open to-dos come along; fittings stay
  if (!opts.people) d.people = d.people.filter(p => holders.has(p.id));
  else {
    d.people = d.people.filter(p => p.active || holders.has(p.id));
    if (!opts.links) d.people.forEach(p => {                 // no links: everyone becomes typed in, keeping what they have
      Object.assign(p, { source: 'manual', mikastId: null, mikastProd: '', mikastLinks: [], mikastFlag: '', mikastPart: '', mikastRole: '', mikastBilling: '',
        partManual: false, roleManual: false, billingManual: false, mikastShot: '', measBase: {}, measPending: {} });
      p.ensembleIds = [...new Set([...p.ensembleIds, ...linkedEnsembleIds(src.people.find(x => x.id === p.id) || p)])];
    });
  }
  return normalizeDoc(d);
}
async function makeNextYear(opts) {
  const next = nextYearDoc(doc, opts);
  doc = next;
  docPath = null;                                         // photoHome stays: the garment photos come from this year's folder on Save
  dirty = true;
  resetView();
  renderAll();
  toast(`${opts.name}: choose where to save it`, 'ok');
  if (!(await saveDoc(true))) toast('Not saved yet: next year’s file is open. Save it with Ctrl+S.', '');
}

// ── Start screen ──────────────────────────────────────────────────────
// Shown when MiKostume opens, and for New. When MiKostume opens it can't be
// closed: the user picks what they are costuming, or opens a file.
const startOverlay = document.getElementById('startOverlay');
const startBody = document.getElementById('startBody');
let startCanClose = false;
function startOpen() { return startOverlay.classList.contains('open'); }
function hideStart() { startOverlay.classList.remove('open'); }
function showStart(canClose) {
  startCanClose = !!canClose;
  startOverlay.classList.add('open');
  renderStart();
}
const START_ICONS = {
  // A robe on a hanger, with a stole
  choir: '<path d="M24 10 C24 7.5 27 7.4 27 5.6 C27 4.2 25.6 3.2 24 3.2 C22.5 3.2 21.3 4.1 21.2 5.4"/><path d="M24 10 L9 17 H39 Z"/><path d="M15 17 L11 42 H37 L33 17"/><path d="M20 17 L22 34 M28 17 L26 34" class="dim"/><path d="M15 26 H11.8 M33 26 H36.2"/>',
  // A vest and bow tie, with a sparkle
  showchoir: '<path d="M17 9 L24 16 L31 9"/><path d="M17 9 L11 13 L12 41 H22 L24 16 L26 41 H36 L37 13 L31 9"/><path d="M20 14 L24 16 L20 18 Z M28 14 L24 16 L28 18 Z" class="f"/><circle cx="21.2" cy="25" r="1" class="f"/><circle cx="21.6" cy="31" r="1" class="f"/><path d="M40 6 V12 M37 9 H43"/>',
  // A dress form
  production: '<path d="M24 4 V8"/><path d="M17 8 H31 C32 13 29 16 29.5 20 C30 24 33 26 33 31 H15 C15 26 18 24 18.5 20 C19 16 16 13 17 8 Z"/><path d="M24 31 V41 M17 44 H31 M24 41 L18 44 M24 41 L30 44"/><path d="M18.5 20 H29.5" class="dim"/>',
  open: '<path d="M6 14 H19 L22 18 H42 V38 H6 Z" /><path d="M6 22 H42" />'
};
function startIcon(k) { return `<svg class="st-icon" viewBox="0 0 48 48" fill="none">${START_ICONS[k]}</svg>`; }
async function renderStart() {
  const tile = (k, title, text) => `<button class="st-tile" data-start="${k}">${startIcon(k)}<span class="st-t">${esc(title)}</span><span class="st-d">${esc(text)}</span></button>`;
  startBody.innerHTML = `
    ${startCanClose ? '<button class="st-close" data-start="close" title="Back (Esc)">✕</button>' : ''}
    <div class="st-brand">M<span class="mi-brand-i">i</span>KOSTUME</div>
    <div class="st-q">What are you costuming?</div>
    <div class="st-tiles">
      ${tile('choir', 'Choir', 'A school year of choirs: robes, dresses and tuxes checked out to singers')}
      ${tile('showchoir', 'Show Choir', 'Each singer’s outfits song by song, plus any garments checked out to them')}
      ${tile('production', 'Play / Musical', 'Costumes by track and scene, fittings, quick changes and the run')}
      ${tile('open', 'Open File…', 'A School Year, Ensemble or Production saved before (Ctrl+O)')}
    </div>
    <div class="st-recent" id="stRecent"></div>
    <div class="st-foot"><button class="mi-btn help-btn" data-start="manual" title="User Manual (F1)">?</button><div class="tb-fill"></div><button class="mi-btn mi-btn-exit" data-start="exit">Exit</button></div>`;
  let list = [];
  try { list = (await bridge.recents()) || []; } catch (_) {}
  const box = document.getElementById('stRecent');
  if (!box || !startOpen()) return;
  box.innerHTML = list.length ? `<div class="mi-label">Recent</div>` + list.map(r => `
      <button class="st-rec" data-recent="${esc(r.path)}" title="${esc(r.path)}">
        <span class="st-rec-name">${esc(r.name)}</span><span class="st-rec-kind">${esc(KINDS[okKind(r.kind)].label)}</span><span class="st-rec-path">${esc(r.folder || '')}</span></button>`).join('') : '';
}
startBody.addEventListener('click', async e => {
  const rec = e.target.closest('[data-recent]');
  if (rec) { openRecent(rec.dataset.recent); return; }
  const b = e.target.closest('[data-start]');
  if (!b) return;
  const k = b.dataset.start;
  if (k === 'close') { if (startCanClose) hideStart(); return; }
  if (k === 'exit') { exitCmd(); return; }
  if (k === 'manual') { bridge.openManual(); return; }
  if (k === 'open') { openDocCmd(); return; }
  startNew(k);
});
function startKeydown(e) {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape' && startCanClose) { e.preventDefault(); hideStart(); return; }
  if (e.key === 'F1') { e.preventDefault(); if (!e.repeat) bridge.openManual(); return; }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openDocCmd(); }
}

async function exitCmd() {
  if (dirty) {
    if ((await askToSave()) === 'cancel') return;
  } else {
    // Nothing to save: still confirm, so a stray click can't close it (same as the other Mi apps)
    const ok = await ask('Exit MiKostume?', 'Are you sure you want to exit?', [
      { label: 'Cancel', value: false },
      { label: 'Exit', value: true, cls: 'mi-btn-exit' }
    ], false);
    if (!ok) return;
  }
  bridge.quit();
}

function baseName(p) { return String(p || '').split(/[\\/]/).pop(); }
function stripExt(s) { return s.replace(/\.[^.]+$/, ''); }
function cleanErr(err) { return String((err && err.message) || err || 'error').replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }

// ── Utilities menu ────────────────────────────────────────────────────
function utilMenuOpen() { return document.getElementById('utilWrap').classList.contains('open'); }
function setUtilMenu(open) {
  document.getElementById('utilWrap').classList.toggle('open', open);
  document.getElementById('btnUtil').setAttribute('aria-expanded', open ? 'true' : 'false');
}
document.getElementById('btnUtil').addEventListener('click', e => { e.stopPropagation(); setUtilMenu(!utilMenuOpen()); });
document.getElementById('utilMenu').addEventListener('click', e => { if (e.target.closest('.menu-item')) setUtilMenu(false); });
document.addEventListener('pointerdown', e => { if (utilMenuOpen() && !document.getElementById('utilWrap').contains(e.target)) setUtilMenu(false); }, true);
document.getElementById('miImport').addEventListener('click', openImport);
document.getElementById('miCsv').addEventListener('click', exportCsv);
document.getElementById('miNewYear').addEventListener('click', openNewYear);
document.getElementById('miManual').addEventListener('click', () => bridge.openManual());
document.getElementById('miAbout').addEventListener('click', showAbout);

// ── About (2026.01 step 2, row 8): name, version from package.json, who made it ──
const ABOUT = { name: 'MiKostume', what: 'Costume tracking', line: 'Every costume, robe and tux jacket accounted for.' };
function fmtVersion(v) {      // package.json 2026.1.0 -> 2026.01 (a patch shows: 2026.01.2)
  const m = /^(\d{4})\.(\d+)\.(\d+)/.exec(String(v || ''));
  return m ? `${m[1]}.${m[2].padStart(2, '0')}${m[3] !== '0' ? '.' + m[3] : ''}` : String(v || '');
}
async function showAbout() {
  let v = '';
  try { v = await bridge.version(); } catch (_) {}
  await ask(ABOUT.name, `${ABOUT.what}: ${ABOUT.line}\nVersion ${fmtVersion(v) || '?'}\n\nPart of MiKollection. Free to use.\n© 2026 Michael A. Pierson. All rights reserved.`,
    [{ label: 'OK', value: true, cls: 'mi-btn-go' }], true);
}
document.getElementById('miPrint').addEventListener('click', () => openPrint());
document.getElementById('miWearTypes').addEventListener('click', () => openWearTypes());
document.getElementById('miWearCsv').addEventListener('click', () => exportWearCsv());
document.getElementById('btnModeWear').addEventListener('click', () => setMode('wear'));
document.getElementById('btnFastOut').addEventListener('click', () => openFast('out'));
document.getElementById('btnFastIn').addEventListener('click', () => openFast('in'));

// ── Modal + toasts ────────────────────────────────────────────────────
let modalResolve = null;
let modalCancel = null;

function ask(message, detail, buttons, cancelValue) {
  return new Promise(resolve => {
    if (modalResolve) closeModal(modalCancel);
    document.getElementById('modalMsg').textContent = message;
    document.getElementById('modalDetail').textContent = detail || '';
    const box = document.getElementById('modalBtns');
    box.innerHTML = '';
    buttons.forEach((b, i) => {
      const el = document.createElement('button');
      el.className = 'mi-btn ' + (b.cls || '');
      if (b.cls === 'mi-btn-go') el.style.padding = '9px 18px';
      el.textContent = b.label;
      el.addEventListener('click', () => closeModal(b.value));
      box.appendChild(el);
      if (i === buttons.length - 1) setTimeout(() => el.focus({ preventScroll: true }), 0);
    });
    modalResolve = resolve;
    modalCancel = cancelValue;
    document.getElementById('modalOverlay').classList.add('open');
  });
}
function closeModal(value) {
  document.getElementById('modalOverlay').classList.remove('open');
  const r = modalResolve;
  modalResolve = null;
  if (r) r(value);
}
function modalOpen() { return !!modalResolve; }

function toast(msg, kind) {
  const el = document.createElement('div');
  el.className = 'toast' + (kind ? ' ' + kind : '');
  el.textContent = msg;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'err' || kind === 'note' ? 6000 : 2500);   // note: plain look, stays longer (same in every app)
}

// ── Toolbar ───────────────────────────────────────────────────────────
document.getElementById('btnAddPerson').addEventListener('click', addPerson);
searchEl.addEventListener('input', () => { stickyId = null; renderPeopleList(); });
document.getElementById('filter').addEventListener('change', e => { filterSel = e.target.value; stickyId = null; renderPeopleList(); });
document.getElementById('showInactive').addEventListener('change', e => { showInactive = e.target.checked; stickyId = null; renderPeopleList(); });
document.getElementById('peopleHead').addEventListener('click', e => { const b = e.target.closest('[data-sort]'); if (b) sortByColumn(b.dataset.sort); });
document.getElementById('btnModePeople').addEventListener('click', () => setMode('people'));
document.getElementById('btnModeSetup').addEventListener('click', () => setMode('setup'));

document.getElementById('btnNew').addEventListener('click', newDocCmd);
document.getElementById('btnOpen').addEventListener('click', openDocCmd);
document.getElementById('btnSave').addEventListener('click', () => saveDoc(false));
document.getElementById('btnSaveAs').addEventListener('click', () => saveDoc(true));
document.getElementById('btnExit').addEventListener('click', exitCmd);

// Buttons give up focus after a click, so keys go back to the page
document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b && !document.getElementById('modalOverlay').contains(b)) setTimeout(() => b.blur(), 0);
}, true);

function isField(el) {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true;
  return el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'range', 'color'].includes(el.type);
}

window.addEventListener('keydown', e => {
  if (modalOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); closeModal(modalCancel); }
    return;
  }
  if (startOpen()) { startKeydown(e); return; }
  if (utilMenuOpen()) {
    setUtilMenu(false);                       // any key closes the menu
    if (e.key === 'Escape') { e.preventDefault(); return; }
  }
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'F1') { e.preventDefault(); if (!e.repeat) bridge.openManual(); return; }
  if (fastKeydown(e)) return;                 // fast.js: Fast Check-In / Check-Out
  if (wdKeydown(e)) return;                   // wear.js: its windows
  if (printKeydown(e, ctrl)) return;          // print.js (before the views: keys mustn't reach the plot behind it)
  if (photosKeydown(e, ctrl)) return;         // photos.js: the photo viewer
  if (boardKeydown(e, ctrl)) return;          // board.js: the vision board window
  if (plotKeydown(e, ctrl)) return;           // plot.js: its windows and the Plot view
  if (piecesKeydown(e, ctrl)) return;         // pieces.js
  if (fitsKeydown(e, ctrl)) return;           // fittings.js
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); openPrint(); return; }
  if (importOpen()) { if (e.key === 'Escape') { e.preventDefault(); closeImport(); } return; }
  if (nyOpen())     { if (e.key === 'Escape') { e.preventDefault(); closeNewYear(); } return; }
  if (typeof mikastKeydown === 'function' && mikastKeydown(e)) return;     // mikast.js: its windows
  if (typeof setupKeydown === 'function' && setupKeydown(e, ctrl)) return; // setup.js: keys in its view
  if (wearKeydown(e, ctrl)) return;                                         // wear.js: keys in the Wear view

  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); addPerson(); return; }
  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); saveDoc(e.shiftKey); return; }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openDocCmd(); return; }
  if (ctrl && e.key.toLowerCase() === 'n') { e.preventDefault(); newDocCmd(); return; }
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); if (mode !== 'people') setMode('people'); searchEl.focus({ preventScroll: true }); searchEl.select(); return; }
  if (e.key === 'Escape' && e.target === searchEl && searchEl.value) { e.preventDefault(); searchEl.value = ''; stickyId = null; renderPeopleList(); return; }
  if (isField(e.target)) return;

  // ↑ / ↓ step through the list
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && mode === 'people') {
    const list = visiblePeople();
    if (!list.length) return;
    e.preventDefault();
    let i = list.findIndex(p => p.id === selectedId);
    i = i < 0 ? (e.key === 'ArrowDown' ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    select(list[i].id, true);
  }
});

bridge.onCloseRequest(() => { if (!modalOpen() && !plOpen()) exitCmd(); });

// A file or link dropped anywhere that doesn't take pictures does nothing (main.js also blocks navigating away)
document.addEventListener('dragover', e => { if (!e.defaultPrevented) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });
document.addEventListener('drop', e => { e.preventDefault(); });

// Is any window open over the views? (keys for the views wait)
function anyWindowOpen() { return !!document.querySelector('.modal-overlay.open, .fast-overlay.open, .start-overlay.open'); }

// ── Keep the layout pinned ────────────────────────────────────────────
// (see MiKue: a focused box inside an overflow-hidden frame can scroll it)
for (let el = document.getElementById('peopleBody'); el && el !== document.documentElement; el = el.parentElement) {
  el.addEventListener('scroll', () => { if (el.scrollLeft || el.scrollTop) { el.scrollLeft = 0; el.scrollTop = 0; } });
}
window.addEventListener('scroll', () => { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); });
