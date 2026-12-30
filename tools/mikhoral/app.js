'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: the page. File model, the start screen, header and modes,
   files (new / open / save), Utilities, About, modal, prompt, toasts, keys.
   Phase 1 of MiKhoral_Scope.md (§14): library, fields, CSV import /
   export, search. The Library view is library.js, the Fields view is
   fields.js, Import / Export is import.js (all loaded after this).
   Phase 2: IDs, copies and loans are copies.js, the MiKast link is
   mikast.js, Fast Scan and scanning anywhere are scan.js.
   Phase 2b: labels and reports are print.js (barcodes and sheets: mi-labels.js).
   Phase 3a: programs and performance history are programs.js (the Programs mode).
   Phase 4: festivals are festivals.js (the Festivals mode; the checks are festCheck in khor-io.js).
   Phase 4b: the MSHSAA PML list is pml.js (Utilities ▸ PML List…).
   Phase 5: orders are orders.js (the Orders mode).
   ════════════════════════════════════════════════════════════════════ */

const bridge = window.mikhoral;
const DEFAULT_NAME = 'Untitled Library';

// ── State ─────────────────────────────────────────────────────────────
let doc     = newDoc(false);
let docPath = null;
let attHome = null;          // the .mikhoral whose folder holds the attached files (docPath; the old one after Save As until it is done)
let dirty   = false;
let mode    = 'lib';         // 'lib' | 'programs' | 'festivals' | 'orders' | 'fields'
const MODES = ['lib', 'programs', 'festivals', 'orders', 'fields'];
const MODE_KEY = 'mikhoral.mode';
try { const m = localStorage.getItem(MODE_KEY); if (MODES.includes(m)) mode = m; } catch (_) {}

// ── Model ─────────────────────────────────────────────────────────────
//  doc = { format:'mikhoral', version:1, id, name, org, notes,
//          fields:[{ id, name, type, role, options[], list, hidden }],
//          titles:[{ id, added, v:{ fieldId: text | [tags] | true/false },
//                    files:[{ id, kind:'score'|'recording'|'parttrack', rel, label, part }],
//                    links:[{ id, url, label }] }],
//          searches:[{ id, name, q, filters[] }],
//          importMaps:[{ id, name, sig, map:{ heading: fieldId | 'skip' } }],
//          Phase 2: idLetters, nextId, loans[], mikastLinks[], calcCols[] }
//  Phase 2 on a title: tid, tidPrinted, copies:[{ n, cond, status, note, printed, loan, log[] }]
//  Phase 2b: doc.boxes:[{ id, location, printed }] (box labels; the ID is from the titles' number series)
//  Phase 3a: doc.programs[], doc.history[], doc.recentYears (programs.js has the shapes)
//  Phase 3c: program.booklet, doc.bookletDefaults (booklet.js has the shapes); file version 4
//  Phase 4: doc.festivals[], doc.festivalDefaults (festivals.js has the shapes); file version 5
//  Phase 4b: doc.pml (pml.js has the shape); file version 6
//  Phase 5: doc.wish[], doc.orders[], doc.orderSettings, title.purchases (orders.js has the shapes); file version 7
//  (copies.js has the loan and copy shapes)
function newDoc(builtinOnly) {
  return {
    format: 'mikhoral', version: 2, id: uid(), name: DEFAULT_NAME, org: '', notes: '',
    fields: starterFields(builtinOnly), titles: [], searches: [], importMaps: [],
    idLetters: 'K', nextId: 1, loans: [], mikastLinks: [], boxes: [], calcCols: ['@out', '@avail'],    // CALC_DEFAULT (not yet defined when the first doc is made)
    programs: [], history: [], recentYears: 4,
    bookletDefaults: {},                        // Phase 3c (booklet.js fills it in)
    festivals: [], festivalDefaults: null,      // Phase 4 (festivals.js)
    pml: null,                                  // Phase 4b (pml.js)
    wish: [], orders: [], orderSettings: { spare: 10, vendors: vendorStarters() }   // Phase 5 (orders.js)
  };
}

// ── Columns MiKhoral works out (Phase 2): shown and filtered like fields, never typed ──
const CALC_DEFS = [
  { id: '@id',      name: 'ID',        type: 'text',   hint: 'The title’s ID (its folder label); copies are this + -01, -02…' },
  { id: '@out',     name: 'Out',       type: 'number', hint: 'Copies checked out now' },
  { id: '@avail',   name: 'Available', type: 'number', hint: 'Owned, less out and missing' },
  { id: '@missing', name: 'Missing',   type: 'number', hint: 'Copies marked missing' },
  { id: '@overdue', name: 'Overdue',   type: 'number', hint: 'Copies out past their due date' },
  { id: '@status',  name: 'Status',    type: 'status', hint: 'Has copies out, overdue or missing', filterOnly: true },
  // Phase 3a: performance history (programs.js works them out)
  { id: '@lastPerf',  name: 'Last performed',  type: 'date',   hint: 'The latest performance: the history, or the Last performed field', noFilter: true },
  { id: '@timesPerf', name: 'Times performed', type: 'number', hint: 'Performances in the history' },
  { id: '@notSince',  name: 'Not performed since', type: 'text', hint: 'Not performed since a year or date (never performed included)', filterOnly: true, history: true },
  { id: '@never',     name: 'Never performed', type: 'yesno',  hint: 'No performance in the history or the Last performed field', filterOnly: true, history: true },
  { id: '@perfBy',    name: 'Performed by',    type: 'tags',   hint: 'The choirs that have performed it', filterOnly: true, history: true }
];
const CALC_DEFAULT = ['@out', '@avail'];
function calcDef(id) { const d = CALC_DEFS.find(x => x.id === id); return d ? Object.assign({ calc: true, role: '', options: [], list: false, hidden: false }, d) : null; }
// A field, or one of the worked-out columns
function anyField(id) { return fieldById(id) || calcDef(id); }

function normalizeField(raw, seen) {
  const f = {
    id: raw && typeof raw.id === 'string' && raw.id && !seen.has(raw.id) ? raw.id : uid(),
    name: str(raw && raw.name).trim() || 'Field',
    type: okType(raw && raw.type),
    role: typeof (raw && raw.role) === 'string' && Object.prototype.hasOwnProperty.call(ROLE_INFO, raw.role) ? raw.role : '',
    options: Array.isArray(raw && raw.options) ? splitTags(raw.options.map(str)) : [],
    list: !!(raw && raw.list),
    hidden: !!(raw && raw.hidden)
  };
  if (f.role === 'copyMode') { f.type = 'choice'; f.options = COPY_MODES.slice(); }
  if (f.role === 'copies') f.type = 'number';                 // Phase 2: copies are made from it
  if (f.role === 'title') { f.hidden = false; if (f.type !== 'text') f.type = 'text'; }
  seen.add(f.id);
  return f;
}
function normalizeTitle(raw, fieldById, seen) {
  const t = {
    id: raw && typeof raw.id === 'string' && raw.id && !seen.has(raw.id) ? raw.id : uid(),
    added: raw && typeof raw.added === 'string' && raw.added ? raw.added : new Date().toISOString(),
    v: {}, files: [], links: [],
    // Phase 2
    tid: okId(raw && raw.tid) ? normId(raw.tid) : '',
    tidPrinted: !!(raw && raw.tidPrinted),
    copies: normalizeCopies(raw && raw.copies),
    purchases: typeof normalizePurchases === 'function' ? normalizePurchases(raw && raw.purchases) : []    // Phase 5 (orders.js)
  };
  const v = raw && raw.v && typeof raw.v === 'object' ? raw.v : {};
  for (const k of Object.keys(v)) {
    const f = fieldById.get(k);
    if (!f) continue;                                  // a field that is gone
    const val = coerceValue(f.type, v[k]);
    if (!isBlank(val)) t.v[k] = val;
  }
  const fseen = new Set();
  (Array.isArray(raw && raw.files) ? raw.files : []).forEach(x => {
    if (!x || typeof x.rel !== 'string' || !x.rel) return;
    const kind = ['score', 'recording', 'parttrack'].includes(x.kind) ? x.kind : 'score';
    const id = typeof x.id === 'string' && x.id && !fseen.has(x.id) ? x.id : uid();
    fseen.add(id);
    t.files.push({ id, kind, rel: x.rel, label: str(x.label), part: str(x.part) });
  });
  (Array.isArray(raw && raw.links) ? raw.links : []).forEach(x => {
    if (!x || !str(x.url).trim()) return;
    t.links.push({ id: typeof x.id === 'string' && x.id ? x.id : uid(), url: str(x.url).trim(), label: str(x.label) });
  });
  seen.add(t.id);
  return t;
}
function normalizeDoc(raw) {
  if (!raw || raw.format !== 'mikhoral') throw new Error('Not a MiKhoral file.');
  const fseen = new Set();
  let fields = (Array.isArray(raw.fields) ? raw.fields : []).map(f => normalizeField(f, fseen));
  // Each role once; the built-in ones are always there (a file without one gets it back)
  const roleSeen = new Set();
  fields.forEach(f => { if (f.role && roleSeen.has(f.role)) f.role = ''; else if (f.role) roleSeen.add(f.role); });
  const starter = starterFields(true);
  for (const r of BUILTIN_ROLES) {
    if (!roleSeen.has(r)) fields.push(normalizeField(starter.find(f => f.role === r), fseen));
  }
  const fieldById = new Map(fields.map(f => [f.id, f]));
  const tseen = new Set();
  const idLetters = ID_LETTERS_RX.test(str(raw.idLetters)) ? str(raw.idLetters) : '';
  const d = {
    format: 'mikhoral', version: 1,
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
    name: str(raw.name).trim() || DEFAULT_NAME,
    org: str(raw.org), notes: str(raw.notes),
    fields,
    titles: (Array.isArray(raw.titles) ? raw.titles : []).map(t => normalizeTitle(t, fieldById, tseen)),
    searches: (Array.isArray(raw.searches) ? raw.searches : []).filter(s => s && str(s.name).trim()).map(s => ({
      id: typeof s.id === 'string' && s.id ? s.id : uid(), name: str(s.name).trim(), q: str(s.q),
      filters: Array.isArray(s.filters) ? s.filters.filter(x => x && fieldById.has(x.fieldId)).map(cleanFilter) : []
    })),
    importMaps: (Array.isArray(raw.importMaps) ? raw.importMaps : []).filter(m => m && typeof m.sig === 'string' && m.map && typeof m.map === 'object').map(m => ({
      id: typeof m.id === 'string' && m.id ? m.id : uid(), name: str(m.name).trim() || 'Saved mapping', sig: m.sig,
      map: Object.fromEntries(Object.entries(m.map).filter(([, v]) => typeof v === 'string'))
    })),
    // Phase 2 (a Phase 1 file has none of these: copies.js makes the IDs and copies on open)
    idLetters: idLetters || 'K',
    nextId: Math.max(1, Math.floor(Number(raw.nextId)) || 1),
    loans: [],
    mikastLinks: (Array.isArray(raw.mikastLinks) ? raw.mikastLinks : []).filter(l => l && typeof l.path === 'string' && l.path).map(l => ({
      id: typeof l.id === 'string' && l.id ? l.id : uid(), path: l.path, prodId: str(l.prodId), name: str(l.name) || stripExt(baseName(l.path))
    })),
    calcCols: Array.isArray(raw.calcCols) ? raw.calcCols.filter(id => calcDef(id) && !calcDef(id).filterOnly) : CALC_DEFAULT.slice()
  };
  d.needLetters = !idLetters;                                   // ask for the ID letters once (not saved)
  // Saved searches may filter by a worked-out column
  (Array.isArray(raw.searches) ? raw.searches : []).forEach((s0, i) => {
    const s1 = d.searches.find(x => x.id === s0.id);
    if (s1 && Array.isArray(s0.filters)) s1.filters = s0.filters.filter(x => x && (fieldById2(fields, x.fieldId) || calcDef(x.fieldId))).map(cleanFilter);
  });
  const titleIds = new Set(d.titles.map(t => t.id));
  d.loans = (Array.isArray(raw.loans) ? raw.loans : []).map(normalizeLoan).filter(l => l && titleIds.has(l.titleId));
  // Box labels (2b): an ID a title has, or one seen already, is dropped (the box gets a new one when printed)
  const idSeen = new Set(d.titles.map(t => t.tid).filter(Boolean));
  const locSeen = new Set();
  d.boxes = (Array.isArray(raw.boxes) ? raw.boxes : []).filter(b => b && okId(b.id) && str(b.location).trim()).map(b => ({
    id: normId(b.id), location: str(b.location).trim(), printed: !!b.printed
  })).filter(b => {
    const k = fold(b.location);
    if (idSeen.has(b.id) || locSeen.has(k) || parseCopyId(b.id)) return false;
    idSeen.add(b.id); locSeen.add(k);
    return true;
  });
  // Phase 3a: programs and history (programs.js); a Phase 2 file's "Last performed" column gets its role
  d.programs = normalizePrograms(raw.programs, new Set(d.titles.map(t => t.id)), d.titles);
  // Phase 4: festivals (festivals.js); their history entries keep the festival
  d.festivals = normalizeFestivals(raw.festivals, titleIds);
  d.festivalDefaults = normalizeFestivalDefaults(raw.festivalDefaults);
  d.pml = normalizePml(raw.pml);                                // Phase 4b: the PML list
  // Phase 5: orders; a field named like Purchase Year gets the role (receiving fills it)
  d.wish = normalizeWish(raw.wish, titleIds);
  d.orders = normalizeOrders(raw.orders, d.wish);
  const sp = Number(raw.orderSettings && raw.orderSettings.spare);
  d.orderSettings = { spare: raw.orderSettings && raw.orderSettings.spare != null && raw.orderSettings.spare !== '' && Number.isFinite(sp) ? Math.max(0, Math.min(100, Math.floor(sp))) : 10,
    vendors: normalizeVendors(raw.orderSettings && raw.orderSettings.vendors) };     // the Vendors list (none yet: the starters)
  if (Number(raw.version) < 7 && !fields.some(f => f.role === 'purchased')) {
    const pf = fields.find(f => !f.role && guessRole(f.name) === 'purchased');
    if (pf) pf.role = 'purchased';
  }
  d.history = normalizeHistory(raw.history, titleIds, new Set(d.programs.map(p => p.id)), new Set(d.festivals.map(f => f.id)));
  d.recentYears = Math.max(1, Math.min(20, Math.floor(Number(raw.recentYears)) || 4));
  // Phase 3c: the printed programs' library defaults (booklet.js)
  d.bookletDefaults = typeof normalizeBookletDefaults === 'function' ? normalizeBookletDefaults(raw.bookletDefaults) : {};
  if (Number(raw.version) < 3 && !fields.some(f => f.role === 'lastPerformed')) {
    const lp = fields.find(f => !f.role && guessRole(f.name) === 'lastPerformed');
    if (lp) lp.role = 'lastPerformed';
  }
  // Never reuse a number: next is past every ID in the file
  d.nextId = Math.max(d.nextId, ...d.titles.map(t => idNumberOf(t.tid) + 1), ...d.boxes.map(b => idNumberOf(b.id) + 1));
  return d;
}
// A title or box ID that can be kept: letters and digits, or digits only (a dash would read as a copy ID)
function okId(v) { const k = classifyId(v); return k === 'lettered' || k === 'number'; }
function fieldById2(fields, id) { return fields.find(f => f.id === id) || null; }
// A filter as stored: only what its kind uses
function cleanFilter(x) {
  const out = { fieldId: str(x.fieldId) };
  if (Array.isArray(x.values)) out.values = x.values.map(v => fold(v));
  else if (x.text != null) out.text = str(x.text);
  else if (x.yes != null) out.yes = !!x.yes;
  else { out.min = str(x.min); out.max = str(x.max); }
  return out;
}

function fieldById(id) { return doc.fields.find(f => f.id === id) || null; }
function fieldByRole(role) { return doc.fields.find(f => f.role === role) || null; }
function titleById(id) { return doc.titles.find(t => t.id === id) || null; }
function titleField() { return fieldByRole('title'); }
function valOf(t, role) { const f = fieldByRole(role); return f ? t.v[f.id] : undefined; }
function titleName(t) { const v = valOf(t, 'title'); return str(v).trim(); }

// ── Dirty / header ────────────────────────────────────────────────────
function markDirty() {
  if (!dirty) { dirty = true; renderHeader(); }
}
function renderHeader() {
  const nameEl = document.getElementById('fileName');
  nameEl.textContent = doc.name || DEFAULT_NAME;
  nameEl.title = docPath || 'Not saved yet';
  const st = document.getElementById('fileStatus');
  st.textContent = !docPath ? 'unsaved' : dirty ? 'unsaved changes' : 'saved';
  st.className = 'mi-file-status' + (docPath && !dirty ? ' ok' : dirty ? ' warn' : '');
  document.getElementById('btnExit').classList.toggle('dirty', dirty);
  document.getElementById('brandSub').textContent = doc.org.trim() || 'Choral Library';
  document.getElementById('miFolder').disabled = !docPath;
  bridge.setTitle(`MiKhoral · ${doc.name || DEFAULT_NAME}${dirty ? ' *' : ''}`);
}

// ── Mode: Library | Fields ────────────────────────────────────────────
function setMode(m) {
  mode = MODES.includes(m) ? m : 'lib';
  try { localStorage.setItem(MODE_KEY, mode); } catch (_) {}
  const ci = document.getElementById('consoleInner');
  ci.classList.toggle('mode-fields', mode === 'fields');
  ci.classList.toggle('mode-programs', mode === 'programs');
  ci.classList.toggle('mode-festivals', mode === 'festivals');
  ci.classList.toggle('mode-orders', mode === 'orders');
  document.getElementById('btnModeLib').classList.toggle('on', mode === 'lib');
  document.getElementById('btnModeProg').classList.toggle('on', mode === 'programs');
  document.getElementById('btnModeFest').classList.toggle('on', mode === 'festivals');
  document.getElementById('btnModeOrd').classList.toggle('on', mode === 'orders');
  document.getElementById('btnModeFields').classList.toggle('on', mode === 'fields');
  if (typeof closeFilterPop === 'function') closeFilterPop();
  if (mode === 'fields') renderFields(); else if (mode === 'programs') renderPrograms(); else if (mode === 'festivals') renderFestivals(); else if (mode === 'orders') renderOrders(); else renderLibrary();
  if (typeof updateProgPrintItem === 'function') updateProgPrintItem();     // programs.js: File ▸ Print Program…
  if (typeof updateFestPrintItem === 'function') updateFestPrintItem();     // festivals.js: File ▸ Print Festival…
  if (typeof updateOrdPrintItem === 'function') updateOrdPrintItem();       // orders.js: File ▸ Print Order…
}

function renderAll() {
  renderHeader();
  renderLibrary();       // library.js
  renderFields();        // fields.js
  renderPrograms();      // programs.js
  renderFestivals();     // festivals.js
  renderOrders();        // orders.js
}

// ── Files ─────────────────────────────────────────────────────────────
function serializeDoc() {
  const out = JSON.parse(JSON.stringify(doc));
  delete out.needLetters;
  out.version = 7;
  return out;
}

async function askToSave() {
  if (!dirty) return 'discard';
  const ans = await ask(`Save changes to “${doc.name || DEFAULT_NAME}”?`, 'Your changes will be lost if you don’t save them.', [
    { label: 'Cancel', value: 'cancel' },
    { label: 'Don’t Save', value: 'discard' },
    { label: 'Save', value: 'save', cls: 'mi-btn-go' }
  ], 'cancel');
  if (ans === 'save') return (await saveDoc(false)) ? 'saved' : 'cancel';
  return ans;
}

let saving = false;
async function saveDoc(saveAs) {
  if (saving) return false;
  if (typeof commitCardEdits === 'function') commitCardEdits();     // library.js: a box being typed in
  saving = true;
  let r;
  try {
    r = await bridge.saveFile(serializeDoc(), saveAs ? null : docPath, { from: attHome });
  } catch (err) {
    toast('Save failed: ' + cleanErr(err), 'err');
    return false;
  } finally {
    saving = false;
  }
  if (!r || r.canceled) return false;
  if (r.error) { toast(r.error, 'err'); return false; }
  docPath = r.filePath;
  attHome = docPath;
  doc.name = stripExt(baseName(docPath));
  dirty = false;
  renderAll();
  toast('Saved', 'ok');
  if (r.missingFiles) toast(`${plural(r.missingFiles, 'attached file')} could not be copied: ${r.missingFiles === 1 ? 'it is' : 'they are'} missing from the old library folder.`, 'err');
  if (typeof checkAttachments === 'function') checkAttachments();   // library.js
  const sb = document.getElementById('btnSave');
  sb.classList.add('flash');
  setTimeout(() => sb.classList.remove('flash'), 400);
  return true;
}

function resetView() {
  if (typeof libReset === 'function') libReset();          // library.js
  if (typeof fieldsReset === 'function') fieldsReset();    // fields.js
  if (typeof progReset === 'function') progReset();        // programs.js
  if (typeof festReset === 'function') festReset();        // festivals.js
  if (typeof ordReset === 'function') ordReset();          // orders.js
}

// New asks what to start with, on the start screen
function newDocCmd() { showStart(true); }

// builtinOnly: "From a Spreadsheet" starts with only the built-in fields; the CSV's columns become the rest
async function startNew(fromSheet) {
  if ((await askToSave()) === 'cancel') return false;
  doc = newDoc(!!fromSheet);
  docPath = null;
  attHome = null;
  dirty = false;
  resetView();
  hideStart();
  setMode('lib');
  renderAll();
  if (fromSheet) openImport(true);                         // import.js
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
  if (r && r.error && startOpen()) renderStart();     // it may have gone: list again
  loadOpened(r);
}
function loadOpened(r) {
  if (!r || r.canceled) return;
  if (r.error) { toast(r.error, 'err'); return; }
  let d;
  try {
    d = normalizeDoc(r.file);
  } catch (err) {
    toast('That MiKhoral file could not be read: ' + cleanErr(err), 'err');
    return;
  }
  doc = d;
  doc.name = stripExt(baseName(r.filePath));
  docPath = r.filePath;
  attHome = r.filePath;
  dirty = false;
  resetView();
  hideStart();
  setMode(mode);
  renderAll();
  if (typeof checkAttachments === 'function') checkAttachments();   // library.js: files missing from the folder
  if (typeof mkLoadAll === 'function') mkLoadAll();                 // mikast.js: the borrowers
  if (typeof upgradeIds === 'function') upgradeIds();               // copies.js: IDs and copies a Phase 1 file doesn't have yet
}

// ── Start screen ──────────────────────────────────────────────────────
// Shown when MiKhoral opens, and for New. When MiKhoral opens it can't be
// closed: the user starts a library or opens one.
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
  // An octavo with a plus
  new: '<rect x="11" y="6" width="22" height="34" rx="2"/><path d="M15 13 H29" /><path d="M15 21 H29 M15 24.5 H29 M15 28 H29" class="dim"/><circle cx="35" cy="36" r="8" class="f"/><path d="M35 32 V40 M31 36 H39" style="stroke:#2c2c2c;stroke-width:2"/>',
  // A spreadsheet going into an octavo
  sheet: '<rect x="4" y="9" width="20" height="24" rx="1.5"/><path d="M4 16 H24 M4 23 H24 M11 9 V33" class="dim"/><path d="M26 21 H31 M28.5 18 L31.5 21 L28.5 24"/><rect x="33" y="8" width="11" height="26" rx="1.5"/><path d="M35.5 13 H41.5 M35.5 18 H41.5 M35.5 21 H41.5" class="dim"/>',
  open: '<path d="M6 14 H19 L22 18 H42 V38 H6 Z" /><path d="M6 22 H42" />'
};
function startIcon(k) { return `<svg class="st-icon" viewBox="0 0 48 48" fill="none">${START_ICONS[k]}</svg>`; }
async function renderStart() {
  const tile = (k, title, text) => `<button class="st-tile" data-start="${k}">${startIcon(k)}<span class="st-t">${esc(title)}</span><span class="st-d">${esc(text)}</span></button>`;
  startBody.innerHTML = `
    ${startCanClose ? '<button class="st-close" data-start="close" title="Back (Esc)">✕</button>' : ''}
    <div class="st-brand">M<span class="mi-brand-i">i</span>KHORAL</div>
    <div class="st-q">Your choral music library</div>
    <div class="st-tiles three">
      ${tile('new', 'New Library', 'Start with the usual fields: composer, arranger, voicing, length, location, copies…')}
      ${tile('sheet', 'From a Spreadsheet', 'Import a CSV of the library you have: its columns become the fields')}
      ${tile('open', 'Open File…', 'A library saved before (Ctrl+O)')}
    </div>
    <div class="st-recent" id="stRecent"></div>
    <div class="st-foot"><button class="mi-btn help-btn" data-start="manual" title="User Manual (F1)">?</button><div class="tb-fill"></div><button class="mi-btn mi-btn-exit" data-start="exit">Exit</button></div>`;
  let list = [];
  try { list = (await bridge.recents()) || []; } catch (_) {}
  const box = document.getElementById('stRecent');
  if (!box || !startOpen()) return;
  box.innerHTML = list.length ? `<div class="mi-label">Recent</div>` + list.map(r => `
      <button class="st-rec" data-recent="${esc(r.path)}" title="${esc(r.path)}">
        <span class="st-rec-name">${esc(r.name)}</span><span class="st-rec-kind">Library</span><span class="st-rec-path">${esc(r.folder || '')}</span></button>`).join('') : '';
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
  startNew(k === 'sheet');
});
function startKeydown(e) {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape' && startCanClose) { e.preventDefault(); hideStart(); return; }
  if (e.key === 'F1') { e.preventDefault(); manualNote(); return; }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openDocCmd(); }
}

async function exitCmd() {
  if (dirty) {
    if ((await askToSave()) === 'cancel') return;
  } else {
    // Nothing to save: still confirm, so a stray click can't close it (same as the other Mi apps)
    const ok = await ask('Exit MiKhoral?', 'Are you sure you want to exit?', [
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
// The user manual (Phase 6): its own window; F1 again brings it to the front
function manualNote() { bridge.openManual(); }

// ── Utilities menu ────────────────────────────────────────────────────
function utilMenuOpen() { return document.getElementById('utilWrap').classList.contains('open'); }
function setUtilMenu(open) {
  document.getElementById('utilWrap').classList.toggle('open', open);
  document.getElementById('btnUtil').setAttribute('aria-expanded', open ? 'true' : 'false');
}
document.getElementById('btnUtil').addEventListener('click', e => { e.stopPropagation(); setUtilMenu(!utilMenuOpen()); });
document.getElementById('utilMenu').addEventListener('click', e => { if (e.target.closest('.menu-item')) setUtilMenu(false); });
document.addEventListener('pointerdown', e => { if (utilMenuOpen() && !document.getElementById('utilWrap').contains(e.target)) setUtilMenu(false); }, true);
document.getElementById('miImport').addEventListener('click', () => openImport(false));
document.getElementById('miCsv').addEventListener('click', () => exportCsv());
document.getElementById('miFolder').addEventListener('click', async () => {
  if (!docPath) { toast('Save the library first: its folder is made then.', 'note'); return; }
  const r = await bridge.revealLibrary(docPath);
  if (r && r.error) toast(r.error, 'err');
});
document.getElementById('miAbout').addEventListener('click', showAbout);
document.getElementById('miManual').addEventListener('click', () => bridge.openManual());
document.getElementById('miLabels').addEventListener('click', () => openLabels(null));     // print.js
document.getElementById('miReports').addEventListener('click', () => openReports(null));   // print.js

// ── About: name, version from package.json, who made it ───────────────
const ABOUT = { name: 'MiKhoral', what: 'Choral music library', line: 'Every octavo found, counted and programmed.' };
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

// ── Modal + prompt + toasts ───────────────────────────────────────────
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
function modalOpen() { return !!modalResolve || promptOpen(); }

// A line of text to type: resolves to the text, or null (Cancel / Esc)
let promptResolve = null;
const promptIn = document.getElementById('promptIn');
function promptOpen() { return !!promptResolve; }
function promptText(message, detail, value, okLabel) {
  return new Promise(resolve => {
    if (promptResolve) closePrompt(null);
    document.getElementById('promptMsg').textContent = message;
    document.getElementById('promptDetail').textContent = detail || '';
    document.getElementById('promptOk').textContent = okLabel || 'OK';
    promptIn.value = value || '';
    promptResolve = resolve;
    document.getElementById('promptOverlay').classList.add('open');
    setTimeout(() => { promptIn.focus({ preventScroll: true }); promptIn.select(); }, 0);
  });
}
function closePrompt(value) {
  document.getElementById('promptOverlay').classList.remove('open');
  const r = promptResolve;
  promptResolve = null;
  if (r) r(value);
}
document.getElementById('promptOk').addEventListener('click', () => { const v = promptIn.value.trim(); if (v) closePrompt(v); });
document.getElementById('promptCancel').addEventListener('click', () => closePrompt(null));
promptIn.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); const v = promptIn.value.trim(); if (v) closePrompt(v); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePrompt(null); }
});

function toast(msg, kind) {
  const el = document.createElement('div');
  el.className = 'toast' + (kind ? ' ' + kind : '');
  el.textContent = msg;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'err' || kind === 'note' ? 6000 : 2500);   // note: plain look, stays longer (same in every app)
}

// ── Header buttons ────────────────────────────────────────────────────
document.getElementById('btnModeLib').addEventListener('click', () => setMode('lib'));
document.getElementById('btnModeProg').addEventListener('click', () => setMode('programs'));
document.getElementById('btnModeFest').addEventListener('click', () => setMode('festivals'));
document.getElementById('btnModeOrd').addEventListener('click', () => setMode('orders'));
document.getElementById('btnModeFields').addEventListener('click', () => setMode('fields'));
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

// ── Keys ──────────────────────────────────────────────────────────────
window.addEventListener('keydown', e => {
  if (promptOpen()) return;                     // its own box handles Enter / Esc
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
  if (e.key === 'F1') { e.preventDefault(); if (!e.repeat) manualNote(); return; }
  if (importKeydown(e, ctrl)) return;           // import.js: its window
  if (fastKeydown(e, ctrl)) return;             // scan.js: Fast Scan
  if (bkKeydown(e, ctrl)) return;               // booklet.js: the Printed Program window
  if (pmlKeydown(e)) return;                    // pml.js: the PML List window
  if (printKeydown(e, ctrl)) return;            // print.js: Labels, Reports
  if (cpKeydown(e, ctrl)) return;               // copies.js: its windows
  if (scanKeydown(e, ctrl)) return;             // scan.js: a scan anywhere
  if (libKeydown(e, ctrl)) return;              // library.js: menus, filter settings, the Library view
  if (progKeydown(e, ctrl)) return;             // programs.js: the Programs view
  if (festKeydown(e, ctrl)) return;             // festivals.js: the Festivals view
  if (ordKeydown(e, ctrl)) return;              // orders.js: the Orders view
  if (fieldsKeydown(e, ctrl)) return;           // fields.js

  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); saveDoc(e.shiftKey); return; }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openDocCmd(); return; }
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newDocCmd(); return; }
});

bridge.onCloseRequest(() => { if (!modalOpen()) { if (typeof closeFast === 'function') closeFast(); exitCmd(); } });

// A file or link dropped anywhere that doesn't take files does nothing (main.js also blocks navigating away)
document.addEventListener('dragover', e => { if (!e.defaultPrevented) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });
document.addEventListener('drop', e => { e.preventDefault(); });

// Is any window open over the views? (keys for the views wait)
function anyWindowOpen() { return !!document.querySelector('.modal-overlay.open, .start-overlay.open, .fast-overlay.open'); }

// ── Keep the layout pinned ────────────────────────────────────────────
// (see MiKue: a focused box inside an overflow-hidden frame can scroll it)
for (const id of ['libBody', 'fieldsBody', 'progBody', 'festBody', 'ordBody']) {
  for (let el = document.getElementById(id); el && el !== document.documentElement; el = el.parentElement) {
    el.addEventListener('scroll', () => { if (el.scrollLeft || el.scrollTop) { el.scrollLeft = 0; el.scrollTop = 0; } });
  }
}
window.addEventListener('scroll', () => { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); });

// ── Start ─────────────────────────────────────────────────────────────
// After the other scripts have loaded (they define renderLibrary, renderFields…)
window.addEventListener('DOMContentLoaded', () => {
  resetView();
  setMode(mode);
  renderAll();
  if (!docPath) showStart(false);         // a double-clicked file may already be opening (mi-menubar.js); it hides this
});
