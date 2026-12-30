'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKast: the page. Production model, production files, people list,
   person card, headshots, groups, roster import, printing, Utilities.
   Phase 1 of the scope (MiKast_Scope.md): production + roster.
   Phase 2 (calls) is in calls.js and Phase 3 (sign-in) in signin.js,
   both loaded after this file.
   ════════════════════════════════════════════════════════════════════ */

const bridge = window.mikast;

// ── State ─────────────────────────────────────────────────────────────
let prod       = newProd();
let prodPath   = null;
let dirty      = false;
let selectedId = null;
let prodMtime = 0;           // the file's modified time at the last open / save (a save checks it: MiKostume may have written since)
let view       = 'list';     // 'list' | 'photos'
let groupSel   = '';         // '' = everyone, else a group id
let showInactive = false;

const VIEW_KEY = 'mikast.view';
try { if (localStorage.getItem(VIEW_KEY) === 'photos') view = 'photos'; } catch (_) {}

// Section suggestions for choirs (any text is allowed)
const SECTION_SUGGEST = ['S1', 'S2', 'A1', 'A2', 'T1', 'T2', 'B1', 'B2', 'Soprano', 'Alto', 'Tenor', 'Bass', 'Baritone'];
// Pronoun suggestions (any text is allowed)
const PRONOUN_SUGGEST = ['she/her', 'he/him', 'they/them', 'she/they', 'he/they', 'any/all', 'ask me'];
// Measurements fold on the card: open or closed, remembered on this computer
const MEAS_OPEN_KEY = 'mikast.measOpen';
let measOpen = false;
try { measOpen = localStorage.getItem(MEAS_OPEN_KEY) === '1'; } catch (_) {}
// Group suggestions in the Groups window
const GROUP_SUGGEST = ['Cast', 'Crew', 'Ensemble', 'Leads', 'Dancers', 'Band', 'Pit', 'Understudies', 'Sopranos', 'Altos', 'Tenors', 'Basses'];

// ── Model ─────────────────────────────────────────────────────────────
function uid() { return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

function newProd() {
  return {
    format: 'mikast', version: 1, id: uid(), name: 'Untitled Production',
    measUnit: 'in',                                                     // measurements: 'in' | 'cm' (labels only)
    numbers: { mode: 'random' },                                        // sign-in numbers: 'random' | 'school' (roster-io.js NUM_MODES); by: 'name' signs in by name (2026-12-05)
    groups: [{ id: uid(), name: 'Cast' }, { id: uid(), name: 'Crew' }],
    people: [],
    calls: [],
    mics: { count: 16, plots: [{ id: uid(), name: 'Main', rows: {} }] }   // mics.js
  };
}

function str(v) { return v == null ? '' : String(v); }

// The production's sign-in number mode ('random' | 'school')
function curNumMode() { return numMode(prod && prod.numbers ? prod.numbers.mode : ''); }
// How people sign in: 'number' (their sign-in number) or 'name' (first name + last initial, 2026-12-05).
// Numbers are kept either way and still follow curNumMode().
function curSignBy() { return prod && prod.numbers && prod.numbers.by === 'name' ? 'name' : 'number'; }
// What this person types to sign in by name (roster-io.js signNameOf)
function signName(p) { return signNameOf(p, prod.people); }
function signNameHtml(p) {
  const s = signName(p);
  if (!s.text) return '<span class="num-none">Needs a first or last name</span>';
  return esc(s.text) + (s.pick ? '<span class="num-pick">Same name as someone else: they pick theirs from a list</span>' : '');
}

// mode: the sign-in number rule to check against (default: the open production's)
function normalizePerson(raw, used, mode) {
  const nm = mode === undefined ? curNumMode() : numMode(mode);
  const p = {
    id: str(raw && raw.id) || uid(),
    first: str(raw && raw.first), last: str(raw && raw.last), display: str(raw && raw.display),
    pronouns: str(raw && raw.pronouns),
    number: str(raw && raw.number),
    role: str(raw && raw.role), section: str(raw && raw.section),
    billing: normBilling(raw && raw.billing),                            // roster-io.js: '' | principal | supporting | chorus (2026-10-25)
    groups: Array.isArray(raw && raw.groups) ? raw.groups.map(String) : [],
    phone: formatPhone(str(raw && raw.phone)), email: str(raw && raw.email), notes: str(raw && raw.notes),
    active: !(raw && raw.active === false),
    headshot: raw && raw.headshot && typeof raw.headshot.path === 'string' && raw.headshot.path ? normalizeShot(raw.headshot) : null,
    meas: normalizeMeas(raw && raw.meas),                                // roster-io.js
    measFrom: normalizeMeasFrom(raw && raw.measFrom),                    // boxes MiKostume last wrote (mikostume-link.js)
    added: str(raw && raw.added) || new Date().toISOString()
  };
  if (!p.measFrom) delete p.measFrom;
  // Every person keeps a unique number that fits the production's rule:
  // Random = 5 digits; School = 4 to 10 digits (2026-12-01). A missing one gets a random number.
  if (!numberFits(p.number, nm) || used.has(p.number)) p.number = randomNumber(used);
  used.add(p.number);
  return p;
}

// { app:'MiKostume', date:'YYYY-MM-DD', boxes:[key] } or null: only boxes that are measurement keys
function normalizeMeasFrom(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.boxes)) return null;
  const keys = new Set(MEAS_FIELDS.map(f => f.key));
  const boxes = [...new Set(v.boxes.map(String))].filter(k => keys.has(k));
  const date = /^\d{4}-\d{2}-\d{2}$/.test(str(v.date)) ? str(v.date) : '';
  return boxes.length ? { app: 'MiKostume', date, boxes } : null;
}

function normalizeShot(h) {
  const out = { path: h.path };
  const ok = v => typeof v === 'number' && isFinite(v);
  if (h.pos && ok(h.pos.x) && ok(h.pos.y)) out.pos = { x: Math.max(0, Math.min(100, h.pos.x)), y: Math.max(0, Math.min(100, h.pos.y)) };
  return out;
}

function normalizeProd(raw) {
  const groups = (Array.isArray(raw.groups) ? raw.groups : [])
    .filter(g => g && typeof g === 'object')
    .map(g => ({ id: str(g.id) || uid(), name: str(g.name).trim() || 'Group' }));
  const gids = new Set(groups.map(g => g.id));
  const used = new Set();
  const numbers = { mode: numMode(raw.numbers && raw.numbers.mode) };   // read before the people: their numbers are checked against it
  if (raw.numbers && raw.numbers.by === 'name') numbers.by = 'name';     // sign-in by name (2026-12-05); an older MiKast ignores it and uses the numbers
  const people = (Array.isArray(raw.people) ? raw.people : []).filter(p => p && typeof p === 'object').map(p => normalizePerson(p, used, numbers.mode));
  people.forEach(p => { p.groups = [...new Set(p.groups)].filter(id => gids.has(id)); });
  return {
    format: 'mikast', version: 1, id: str(raw.id) || uid(),
    name: str(raw.name) || 'Untitled Production',
    measUnit: raw.measUnit === 'cm' ? 'cm' : 'in',
    numbers,
    groups, people,
    calls: normalizeCalls(raw.calls, people, groups),     // calls.js
    mics: normalizeMics(raw.mics, people)                 // mics.js
  };
}

function personById(id) { return prod.people.find(p => p.id === id) || null; }
function groupById(id)  { return prod.groups.find(g => g.id === id) || null; }
function groupName(id)  { const g = groupById(id); return g ? g.name : ''; }
function usedNumbers(exceptId) { return new Set(prod.people.filter(p => p.id !== exceptId).map(p => p.number)); }
function membersOf(gid) { return prod.people.filter(p => p.groups.includes(gid)); }

function makePerson(fields) {
  const p = normalizePerson(Object.assign({ id: uid() }, fields || {}), usedNumbers());
  return p;
}

// ── Dirty / header ────────────────────────────────────────────────────
function markDirty() {
  if (!dirty) { dirty = true; renderHeader(); }
  queueSaveBar();
}

function renderHeader() {
  const nameEl = document.getElementById('prodName');
  nameEl.textContent = prod.name || 'Untitled Production';
  nameEl.title = prodPath || 'Not saved yet';
  const st = document.getElementById('fileStatus');
  st.textContent = !prodPath ? 'unsaved' : dirty ? 'unsaved changes' : 'saved';
  st.className = 'mi-file-status' + (prodPath && !dirty ? ' ok' : dirty ? ' warn' : '');
  document.getElementById('btnExit').classList.toggle('dirty', dirty);
  bridge.setTitle(`MiKast · ${prod.name || 'Untitled Production'}${dirty ? ' *' : ''}`);
  renderSaveBar();
}

// ── Save reminder (Mike, 2026-10-20) ──────────────────────────────────
// MiKallbook reads calls, names and mics from the saved file. While what it
// would read differs from the last save, a bar under the header says so,
// with Save Now. Still unsaved 5 minutes later, the bar flashes once.
const SAVE_NUDGE_MS = 5 * 60 * 1000;
let savedLinkSig = '';         // the link block as last saved or opened
let saveBarSince = 0;          // when the bar appeared (0 = hidden)
let saveBarNudged = false;
let saveBarQueued = null;
// Pronouns are left out of the bar's check (Mike, 2026-12-01): a pronoun change
// only marks the file unsaved (Save on Exit). MiKallbook still gets them on the next save.
function linkSig() { try { const l = mikallbookLink(); delete l.pronouns; return JSON.stringify(l); } catch (_) { return ''; } }
function markLinkSaved() { savedLinkSig = linkSig(); }
function queueSaveBar() {
  clearTimeout(saveBarQueued);
  saveBarQueued = setTimeout(renderSaveBar, 250);
}
function renderSaveBar() {
  const bar = document.getElementById('saveBar');
  if (!bar) return;
  const changed = linkSig() !== savedLinkSig;
  const show = changed && (!!prodPath || (prod.calls || []).length > 0);
  if (show) {
    document.getElementById('saveBarText').textContent = prodPath
      ? 'Calls, names or mics changed since the last save. MiKallbook still has the saved ones.'
      : 'This production isn’t saved yet. MiKallbook can link to it once it is.';
    if (!saveBarSince) { saveBarSince = Date.now(); saveBarNudged = false; }
  } else {
    saveBarSince = 0;
    saveBarNudged = false;
    bar.classList.remove('nudge');
  }
  bar.classList.toggle('show', show);
}
setInterval(() => {
  if (!saveBarSince || saveBarNudged || Date.now() - saveBarSince < SAVE_NUDGE_MS) return;
  saveBarNudged = true;
  const bar = document.getElementById('saveBar');
  bar.classList.remove('nudge');
  void bar.offsetWidth;                  // restart the animation
  bar.classList.add('nudge');
}, 15000);

// ── People list ───────────────────────────────────────────────────────
const listEl   = document.getElementById('peopleList');
const cardEl   = document.getElementById('cardWrap');
const photosEl = document.getElementById('photos');
const searchEl = document.getElementById('search');

// ── Ticks: people picked in the list (Mike, 2026-11-30) ───────────────
// The tick box on each row is separate from the row selection (the card).
// Ticks are for actions on many people at once: Email now, and later batch
// changes (pronouns, section, billing, groups). Any such action reads
// tickedPeople() and puts its button in #tickActs next to Email; after a batch
// change it calls renderList() and the ticks stay, so a second change can
// follow. Ticks belong to this session only: never saved with the production,
// kept through search and Group filter changes, cleared on New / Open and when
// the app closes. A deleted person's tick goes with them.
const ticked = new Set();
function tickedPeople() {
  return prod.people.filter(p => ticked.has(p.id)).sort((a, b) => sortName(a).localeCompare(sortName(b)));
}
function clearTicks() { ticked.clear(); }
function setTick(id, on) { if (on) ticked.add(id); else ticked.delete(id); }
// Header box, row shading and the action buttons follow the ticks (no list rebuild)
function renderTickState() {
  for (const id of [...ticked]) if (!personById(id)) ticked.delete(id);    // gone since (safety)
  const vis = view === 'list' ? visiblePeople() : [];
  const on = vis.filter(p => ticked.has(p.id)).length;
  const all = document.getElementById('tickAll');
  if (all) {
    all.checked = vis.length > 0 && on === vis.length;
    all.indeterminate = on > 0 && on < vis.length;
    all.disabled = !vis.length;
    all.title = all.checked ? 'Untick everyone shown' : 'Tick everyone shown';
  }
  listEl.querySelectorAll('.p-row').forEach(r => {
    const t = ticked.has(r.dataset.id);
    r.classList.toggle('ticked', t);
    const box = r.querySelector('input[data-tick]');
    if (box && box.checked !== t) box.checked = t;
  });
  const n = ticked.size;
  const hidden = n - on;
  const btn = document.getElementById('btnEmail');
  btn.disabled = n === 0;
  btn.textContent = n ? `Email (${n})` : 'Email';
  btn.title = n
    ? `Copy the email addresses of the ${n} ticked ${n === 1 ? 'person' : 'people'}${hidden > 0 && view === 'list' ? ` (${hidden} not shown now)` : ''}, to paste into your own email`
    : 'Tick people in the list to copy their email addresses';
}

// ── Email lists (Mike, 2026-11-30) ────────────────────────────────────
// Copies addresses, "; " between them, to paste into the user's own email.
// Used by the People list (ticked people) and the call card (everyone
// called); MiKallbook and MiKostume follow the same rules. A person's Email
// box may hold more than one address (a parent's and a student's): each one
// is used. The same address twice is copied once.
const EMAIL_RE = /^[^\s@;,<>]+@[^\s@;,<>]+\.[^\s@;,<>]+$/;
function emailAddresses(people) {
  const seen = new Set(), out = [], none = [], bad = [];
  for (const p of people) {
    const parts = str(p.email).split(/[\s,;]+/).map(x => x.trim()).filter(Boolean);
    if (!parts.length) { none.push(p); continue; }
    const good = parts.filter(x => EMAIL_RE.test(x));
    if (!good.length) { bad.push(p); continue; }
    for (const e of good) {
      const k = e.toLowerCase();
      if (!seen.has(k)) { seen.add(k); out.push(e); }
    }
  }
  return { out, none, bad };
}
function namesShort(list) {
  const n = list.map(p => fullName(p) || '(no name)');
  return n.length > 4 ? `${n.slice(0, 4).join(', ')} and ${n.length - 4} more` : n.join(', ');
}
// extra: a note added to the toast (the call card: how many have a conflict)
function copyEmails(people, extra) {
  const { out, none, bad } = emailAddresses(people);
  const miss = [];
  if (none.length) miss.push(`no email for ${namesShort(none)}`);
  if (bad.length) miss.push(`not an email address for ${namesShort(bad)}`);
  if (!out.length) {
    toast(people.length ? `No email addresses to copy: ${miss.join(' · ')}` : 'No one to email.', 'err');
    return;
  }
  bridge.copyText(out.join('; '));
  const tail = [...(extra ? [extra] : []), ...miss];
  toast(`Copied ${out.length} email ${out.length === 1 ? 'address' : 'addresses'}${tail.length ? ' · ' + tail.join(' · ') : ''}`, tail.length ? 'note' : 'ok');
}

function matchesSearch(p, q) {
  if (!q) return true;
  const hay = [p.first, p.last, p.display, displayName(p), p.pronouns, p.role, billingLabel(p.billing), p.section, p.number, p.email, p.phone, p.phone.replace(/\D/g, ''),
    ...p.groups.map(groupName)].join(' ').toLowerCase();
  return q.split(/\s+/).every(w => hay.includes(w));
}

// ── Sorting: only when a column heading is clicked (Mike, 2026-11-02; as MiKostume) ──
// The list (and the photo board) never sorts itself while people are edited. Clicking a heading
// sorts by that column (again: the other way round). Opening a production and importing sort by
// the current column once; people added since show at the bottom until the next sort. The person
// being edited stays shown even if a filter or search would hide them. Remembered on this computer.
const SORT_KEY = 'mikast.sort';
const SORT_COLS = [{ label: 'Name', key: 'name' }, { label: 'Pronouns', key: 'pronouns' }, { label: 'Email', key: 'email' }, { label: 'Phone', key: 'phone' },
  { label: 'Role / Track', key: 'role' }, { label: 'Section', key: 'section' }, { label: 'Groups', key: 'groups' }];
let sortBy = { key: 'name', dir: 1 };
try { const s = JSON.parse(localStorage.getItem(SORT_KEY) || 'null'); if (s && SORT_COLS.some(c => c.key === s.key)) sortBy = { key: s.key, dir: s.dir === -1 ? -1 : 1 }; } catch (_) {}
let listOrder = [];
let stickyId = null;
// [blank?, value]: blanks always go last, either way round
function sortValue(p, key) {
  if (key === 'name') return [(p.first || p.last) ? 0 : 1, sortName(p)];
  if (key === 'groups') { const g = p.groups.map(id => prod.groups.findIndex(x => x.id === id)).filter(i => i >= 0).sort((a, b) => a - b); return g.length ? [0, g.map(i => String(i).padStart(3, '0')).join(',')] : [1, '']; }
  const v = String(p[key] || '').trim().toLowerCase();
  return v ? [0, v] : [1, ''];
}
function sortCompare(a, b) {
  const va = sortValue(a, sortBy.key), vb = sortValue(b, sortBy.key);
  if (va[0] !== vb[0]) return va[0] - vb[0];
  const c = va[1].localeCompare(vb[1], undefined, { numeric: true }) * sortBy.dir;
  return c || sortName(a).localeCompare(sortName(b)) || a.added.localeCompare(b.added);
}
function resortList() { listOrder = prod.people.slice().sort(sortCompare).map(p => p.id); }
function sortByColumn(key) {
  if (!key) return;
  sortBy = sortBy.key === key ? { key, dir: -sortBy.dir } : { key, dir: 1 };
  try { localStorage.setItem(SORT_KEY, JSON.stringify(sortBy)); } catch (_) {}
  stickyId = null;
  resortList();
  renderList();
  const row = listEl.querySelector(`.p-row[data-id="${CSS.escape(selectedId || '')}"]`);
  if (row) row.scrollIntoView({ block: 'nearest' });
}
function renderPeopleHead() {
  document.getElementById('peopleHead').innerHTML = '<label class="p-tick"><input type="checkbox" id="tickAll"></label><span></span>' + SORT_COLS.map(c =>
    `<button class="sort-h${sortBy.key === c.key ? ' on' : ''}" data-sort="${c.key}" title="Sort by ${esc(c.label.toLowerCase())}${sortBy.key === c.key ? ' (click again to reverse)' : ''}">${esc(c.label)}<span class="sort-arrow">${sortBy.key === c.key ? (sortBy.dir === 1 ? '▲' : '▼') : ''}</span></button>`).join('');
}

function visiblePeople() {
  const q = searchEl.value.trim().toLowerCase();
  const at = new Map(listOrder.map((id, i) => [id, i]));
  const pos = p => at.has(p.id) ? at.get(p.id) : Infinity;
  return prod.people
    .filter(p => p.id === stickyId || ((showInactive || p.active) && (!groupSel || p.groups.includes(groupSel)) && matchesSearch(p, q)))
    .sort((a, b) => (pos(a) - pos(b)) || a.added.localeCompare(b.added));
}

function thumbHtml(p, cls) {
  return p.headshot && p.headshot.path
    ? `<img src="${esc(fileUrl(p.headshot.path))}" alt="" draggable="false" data-init="${esc(initials(p))}" style="object-position:${shotPos(p.headshot)}">`
    : `<span class="p-init">${esc(initials(p))}</span>`;
}

// A missing headshot shows the initials instead (no inline handlers: CSP)
function thumbFallback(e) {
  const img = e.target;
  if (!img || img.tagName !== 'IMG' || !img.dataset.init) return;
  const span = document.createElement('span');
  span.className = 'p-init';
  span.textContent = img.dataset.init;
  img.replaceWith(span);
}

function renderList() {
  renderPeopleHead();
  const people = visiblePeople();
  const total = prod.people.filter(p => p.active).length;
  document.getElementById('peopleCount').textContent =
    people.length === total || (!groupSel && !searchEl.value.trim() && !showInactive)
      ? `${total} ${total === 1 ? 'person' : 'people'}`
      : `${people.length} of ${total} shown`;

  if (!prod.people.length) {
    listEl.innerHTML = `<div class="p-empty">No one in this production yet.<br>Add people one at a time, or import the roster from a spreadsheet.
      <div><button class="mi-btn mi-btn-go" data-act="add">+ Person</button> <button class="mi-btn" data-act="import">Import Roster…</button></div></div>`;
  } else if (!people.length) {
    listEl.innerHTML = `<div class="p-empty">No one matches.</div>`;
  } else {
    listEl.innerHTML = people.map(p => `
      <div class="p-row${p.id === selectedId ? ' sel' : ''}${p.active ? '' : ' inactive'}${ticked.has(p.id) ? ' ticked' : ''}" data-id="${esc(p.id)}">
        <label class="p-tick" title="Tick for Email"><input type="checkbox" data-tick="${esc(p.id)}"${ticked.has(p.id) ? ' checked' : ''}></label>
        <div class="p-thumb">${thumbHtml(p)}</div>
        <div class="p-name">${esc(fullName(p) || '(no name)')}${p.active ? '' : '<span class="p-left">inactive</span>'}</div>
        <div class="p-cell">${esc(p.pronouns)}</div>
        <div class="p-cell" title="${esc(p.email)}">${esc(p.email)}</div>
        <div class="p-cell">${esc(p.phone)}</div>
        <div class="p-cell">${esc(p.role)}</div>
        <div class="p-cell">${esc(p.section)}</div>
        <div class="p-cell">${esc(p.groups.map(groupName).filter(Boolean).join(', '))}</div>
      </div>`).join('');
  }
  renderPhotos(people);
  renderTickState();
}

function renderPhotos(people) {
  if (view !== 'photos') { photosEl.innerHTML = ''; return; }
  people = people || visiblePeople();
  photosEl.innerHTML = people.length ? people.map(p => `
    <div class="tile${p.active ? '' : ' inactive'}" data-id="${esc(p.id)}" title="${esc(fullName(p))}">
      <div class="tile-shot">${thumbHtml(p)}</div>
      <div class="tile-name">${esc(fullName(p) || '(no name)')}</div>
      <div class="tile-role">${esc([p.role, p.section].filter(Boolean).join(' · '))}</div>
    </div>`).join('')
    : `<div class="p-empty" style="grid-column:1/-1">No one ${prod.people.length ? 'matches' : 'in this production yet'}.</div>`;
}

function renderGroupFilter() {
  const sel = document.getElementById('groupFilter');
  if (groupSel && !groupById(groupSel)) groupSel = '';
  sel.innerHTML = `<option value="">Everyone</option>` +
    prod.groups.map(g => `<option value="${esc(g.id)}">${esc(g.name)} (${membersOf(g.id).filter(p => p.active).length})</option>`).join('');
  sel.value = groupSel;
}

function setView(v) {
  view = v === 'photos' ? 'photos' : 'list';
  try { localStorage.setItem(VIEW_KEY, view); } catch (_) {}
  document.getElementById('body').classList.toggle('photos-view', view === 'photos');
  document.getElementById('peopleToolbar').classList.toggle('photos-view', view === 'photos');
  document.getElementById('btnViewList').classList.toggle('on', view === 'list');
  document.getElementById('btnViewPhotos').classList.toggle('on', view === 'photos');
  renderList();
}

function select(id, scroll) {
  selectedId = id;
  listEl.querySelectorAll('.p-row').forEach(r => r.classList.toggle('sel', r.dataset.id === id));
  renderCard();
  if (scroll) {
    const row = listEl.querySelector(`.p-row[data-id="${CSS.escape(id || '')}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }
}

function renderAll() {
  renderHeader();
  renderGroupFilter();
  renderList();
  renderCard();
  if (typeof renderCalls === 'function') renderCalls();   // calls.js (not loaded yet on the first call)
  if (typeof renderSignin === 'function' && mode === 'signin') renderSignin();   // signin.js
  if (typeof renderMics === 'function' && mode === 'mics') renderMics();         // mics.js
}

// ── Person card ───────────────────────────────────────────────────────
function sectionOptions() {
  const all = new Set(SECTION_SUGGEST);
  prod.people.forEach(p => { if (p.section.trim()) all.add(p.section.trim()); });
  return [...all].map(s => `<option value="${esc(s)}">`).join('');
}

function renderCard() {
  const p = personById(selectedId);
  if (!p) {
    cardEl.innerHTML = `<div class="card-empty">${prod.people.length
      ? 'Click a name to see and change their details.'
      : 'Add the first person with <b>+ Person</b>, or use <b>Utilities ▸ Import Roster…</b>'}</div>`;
    cardEl.dataset.id = '';
    return;
  }
  cardEl.dataset.id = p.id;
  const hasShot = !!(p.headshot && p.headshot.path);
  cardEl.innerHTML = `
    <div class="card-top">
      <div>
        <div class="shot${hasShot ? ' has' : ''}" id="shotBox" title="${hasShot ? 'Drag the photo to frame it · Double-click to centre it again\n' + esc(p.headshot.path) : 'Click to choose a headshot, or drop an image here'}">
          ${hasShot
            ? `<img src="${esc(fileUrl(p.headshot.path))}" alt="" draggable="false" id="shotImg" style="object-position:${shotPos(p.headshot)}">`
            : `<div class="shot-hint">Headshot<br>Click or drop an image<br><span style="font-size:12px">Portrait or square · 2 MB at most</span></div>`}
        </div>
        <div class="shot-btns">
          <button class="mi-btn" data-act="shot-pick">${hasShot ? 'Change' : 'Choose…'}</button>
          ${hasShot ? '<button class="mi-btn mi-btn-stop" data-act="shot-remove">Remove</button>' : ''}
        </div>
      </div>
      <div class="card-id">
        <div class="card-name" id="cardName">${esc(fullName(p) || '(no name)')}</div>
        <div class="card-pron" id="cardPron">${esc(p.pronouns)}</div>
        <div class="card-role" id="cardRole">${esc(cardRoleText(p))}</div>
        ${curSignBy() === 'name' ? `<div class="num-box">
          <div class="mi-label">Signs in as</div>
          <div class="num-big name" id="numBig">${signNameHtml(p)}</div>
          <div class="num-note">Sign-in number ${esc(p.number)} is kept, unused while people sign in by name</div>
        </div>` : `<div class="num-box">
          <div class="mi-label">Sign-in number</div>
          <div class="num-big${p.number.length > 6 ? ' long' : ''}" id="numBig">${esc(p.number)}</div>
          <div class="num-row" id="numRow">
            <button class="mi-btn" data-act="num-edit" title="${curNumMode() === 'school' ? 'Type their school number (4 to 10 digits)' : 'Type a different 5-digit number'}">Change</button>
            <button class="mi-btn" data-act="num-new" title="Give a new random number (the old one stops working)">New Number</button>
          </div>
        </div>`}
      </div>
    </div>

    <div class="f-row"><span class="mi-label">First name</span><input class="mi-input" data-f="first" value="${esc(p.first)}" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Last name</span><input class="mi-input" data-f="last" value="${esc(p.last)}" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Signs in as</span><input class="mi-input" data-f="display" value="${esc(p.display)}" placeholder="${esc(autoDisplay(p) || 'First name + last initial')}" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Pronouns</span><input class="mi-input" data-f="pronouns" value="${esc(p.pronouns)}" list="dlPronouns" placeholder="e.g. she/her, they/them" spellcheck="false"><datalist id="dlPronouns">${pronounOptions()}</datalist></div>
    <div class="f-row"><span class="mi-label">Role / track</span><input class="mi-input" data-f="role" value="${esc(p.role)}" placeholder="e.g. Maria, Ensemble, Stage Left Crew"></div>
    <div class="f-row"><span class="mi-label">Billing</span><select class="mi-select f-billing" data-f="billing" title="Principal, Supporting or Chorus: MiStage colors performers by it">
      <option value=""${p.billing ? '' : ' selected'}>—</option>${BILLINGS.map(b => `<option value="${b.id}"${p.billing === b.id ? ' selected' : ''}>${esc(b.label)}</option>`).join('')}</select></div>
    <div class="f-row"><span class="mi-label">Section</span><input class="mi-input" data-f="section" value="${esc(p.section)}" list="dlSections" placeholder="e.g. S1, Tenor, Dancer"><datalist id="dlSections">${sectionOptions()}</datalist></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Groups</span>
      <div class="chips" id="cardGroups">${groupChips(p)}</div></div>
    ${typeof micCardHtml === 'function' ? micCardHtml(p) : ''}
    ${typeof conflictCardHtml === 'function' ? conflictCardHtml(p) : ''}
    <div class="f-sep"></div>
    <div class="f-row"><span class="mi-label">Phone</span><input class="mi-input" data-f="phone" value="${esc(p.phone)}" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Email</span><input class="mi-input" data-f="email" value="${esc(p.email)}" spellcheck="false"></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-f="notes" rows="3" placeholder="Allergies, parent / guardian, anything the SM should know">${esc(p.notes)}</textarea></div>
    <div class="f-row"><span class="mi-label">Status</span>
      <label class="f-check"><input type="checkbox" data-f="active" ${p.active ? 'checked' : ''}> Active in this production</label></div>
    ${measCardHtml(p)}

    <div class="card-foot">
      <span class="card-meta">Added ${esc(new Date(p.added).toLocaleDateString())}</span>
      <button class="mi-btn mi-btn-stop" data-act="delete">Delete Person</button>
    </div>`;
  const img = document.getElementById('shotImg');
  if (img) img.addEventListener('error', () => {
    const box = document.getElementById('shotBox');
    if (!box) return;
    box.classList.add('missing');
    box.innerHTML = '<div class="shot-hint">Image missing<br><span style="font-size:12px">Choose it again</span></div>';
  }, { once: true });
}

// Under the name on the card: role · billing · section
function cardRoleText(p) { return [p.role, billingLabel(p.billing), p.section].filter(Boolean).join(' · '); }

function pronounOptions() {
  const all = new Set(PRONOUN_SUGGEST);
  prod.people.forEach(p => { if (p.pronouns.trim()) all.add(p.pronouns.trim()); });
  return [...all].map(s => `<option value="${esc(s)}">`).join('');
}

// ── Measurements on the card ──────────────────────────────────────────
function measCountText(p) { return `${measCount(p)} of ${MEAS_SIZES.length}`; }
function measCardHtml(p) {
  const m = p.meas;
  const unit = measUnitLabel(prod.measUnit);
  const box = f => {
    const tip = `${f.label}: ${f.tip}`;
    if (f.kind === 'long') return `<div class="m-long"><span class="mi-label" title="${esc(tip)}">${esc(f.label)}</span>
      <textarea class="mi-input" data-m="${f.key}" rows="2" placeholder="${esc(f.tip)}">${esc(m[f.key] || '')}</textarea></div>`;
    return `<label class="m-cell${f.kind === 'text' ? ' wide' : ''}" title="${esc(tip)}"><span class="m-lbl">${esc(f.label)}</span>
      <span class="m-in"><input class="mi-input" data-m="${f.key}" value="${esc(m[f.key] || '')}" spellcheck="false"${f.ph ? ` placeholder="${esc(f.ph)}"` : ''}>${f.kind === 'len' ? `<span class="m-unit">${unit}</span>` : ''}${f.key === 'measDate' ? '<button class="mi-btn m-today" data-act="meas-today" title="Fill in today\'s date">Today</button>' : ''}</span></label>`;
  };
  return `<div class="meas${measOpen ? ' open' : ''}" id="measBox">
    <button class="meas-head" data-act="meas-fold" title="Show or hide measurements"><span class="meas-arrow">▸</span>Measurements<span class="meas-count" id="measCount">${measCountText(p)}</span></button>
    <div class="meas-body">
      <div class="meas-unit"><span>Lengths for this production in</span>
        <div class="seg" role="group" aria-label="Units">
          <button class="mi-btn seg-btn${unit === 'in' ? ' on' : ''}" data-act="meas-unit" data-u="in" title="Inches. Only changes the label: numbers already typed are not converted">in</button>
          <button class="mi-btn seg-btn${unit === 'cm' ? ' on' : ''}" data-act="meas-unit" data-u="cm" title="Centimetres. Only changes the label: numbers already typed are not converted">cm</button>
        </div><span class="meas-hint">Hover a box for where to measure</span></div>
      ${typeof measFromHtml === 'function' ? measFromHtml(p) : ''}
      ${MEAS_GROUPS.map(g => `<div class="meas-grp">${esc(g)}</div>
        <div class="meas-grid">${MEAS_FIELDS.filter(f => f.group === g).map(box).join('')}</div>`).join('')}
    </div>
  </div>`;
}
function todayText() { return new Date().toLocaleDateString(); }

function groupChips(p) {
  return prod.groups.map(g => `<button class="chip${p.groups.includes(g.id) ? ' on' : ''}" data-group="${esc(g.id)}">${esc(g.name)}</button>`).join('') +
    `<button class="chip manage" data-act="groups">Groups…</button>`;
}

// Typing in the card changes the person; the list follows without
// rebuilding the card under the cursor.
cardEl.addEventListener('input', e => {
  const el = e.target;
  const f = el.dataset && el.dataset.f;
  const p = personById(cardEl.dataset.id);
  const mk = el.dataset && el.dataset.m;
  if (p) stickyId = p.id;                    // stays in the list while edited
  if (mk && p) {
    if (el.value.trim()) p.meas[mk] = el.value; else delete p.meas[mk];
    measFromEdited(p, mk);                   // mikostume-link.js: typed here, so no longer MiKostume's
    const c = document.getElementById('measCount');
    if (c) c.textContent = measCountText(p);
    markDirty();
    return;
  }
  if (!f || !p) return;
  if (f === 'active') { p.active = !!el.checked; markDirty(); renderGroupFilter(); renderList(); return; }
  p[f] = el.value;
  markDirty();
  if (f === 'first' || f === 'last') {
    document.getElementById('cardName').textContent = fullName(p) || '(no name)';
    const nb = document.getElementById('numBig');
    if (nb && curSignBy() === 'name') nb.innerHTML = signNameHtml(p);
    const d = cardEl.querySelector('[data-f="display"]');
    if (d) d.placeholder = autoDisplay(p) || 'First name + last initial';
  }
  if (f === 'pronouns') document.getElementById('cardPron').textContent = p.pronouns;
  if (f === 'billing') p.billing = normBilling(p.billing);
  if (f === 'role' || f === 'section' || f === 'billing') document.getElementById('cardRole').textContent = cardRoleText(p);
  queueListRender();
});
cardEl.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset && el.dataset.m) {
    const p = personById(cardEl.dataset.id);
    if (!p) return;
    const k = el.dataset.m, v = el.value.trim();
    if (v) p.meas[k] = v; else delete p.meas[k];
    if (el.value !== v) el.value = v;
    return;
  }
  if (el.dataset && el.dataset.f && el.type !== 'checkbox') {
    const p = personById(cardEl.dataset.id);
    if (p && typeof p[el.dataset.f] === 'string') { p[el.dataset.f] = el.dataset.f === 'phone' ? formatPhone(el.value) : el.value.trim(); if (el.value !== p[el.dataset.f]) el.value = p[el.dataset.f]; }
    renderList();
  }
});

let listQueued = false;
function queueListRender() {
  if (listQueued) return;
  listQueued = true;
  requestAnimationFrame(() => { listQueued = false; renderList(); });
}

cardEl.addEventListener('click', async e => {
  const p = personById(cardEl.dataset.id);
  if (!p) return;
  if (e.target.closest('[data-group], [data-part]')) stickyId = p.id;   // a chip changed: they stay in the list
  const chip = e.target.closest('[data-group]');
  if (chip) {
    const gid = chip.dataset.group;
    p.groups = p.groups.includes(gid) ? p.groups.filter(x => x !== gid) : [...p.groups, gid];
    chip.classList.toggle('on', p.groups.includes(gid));
    markDirty();
    renderGroupFilter();
    renderList();
    return;
  }
  const b = e.target.closest('[data-act]');
  const box = e.target.closest('#shotBox');
  const act = b ? b.dataset.act : (box && !box.classList.contains('has') ? 'shot-pick' : '');
  if (!act) return;
  if (act === 'shot-pick') pickHeadshot(p);
  else if (act === 'shot-remove') {
    const ok = await ask(`Remove ${fullName(p) || 'this person'}'s headshot?`, 'The image file itself is not deleted.', [
      { label: 'Cancel', value: false }, { label: 'Remove', value: true, cls: 'mi-btn-red' }], false);
    if (ok) { p.headshot = null; markDirty(); renderCard(); renderList(); }
  }
  else if (act === 'num-new') {
    const ok = await ask(`Give ${fullName(p) || 'this person'} a new sign-in number?`,
      `${p.number} stops working. Make sure they get the new number before they next sign in.`, [
      { label: 'Cancel', value: false }, { label: 'New Number', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
    p.number = randomNumber(usedNumbers(p.id).add(p.number));
    markDirty(); renderCard(); toast(`New sign-in number: ${p.number}`, 'ok');
  }
  else if (act === 'num-edit') editNumber(p);
  else if (act === 'conf-add') openConflictEditor(null, p.id);      // conflicts.js
  else if (act === 'conf-edit') openConflictEditor(b.dataset.kid);
  else if (act === 'meas-fold') {
    measOpen = !measOpen;
    try { localStorage.setItem(MEAS_OPEN_KEY, measOpen ? '1' : '0'); } catch (_) {}
    document.getElementById('measBox').classList.toggle('open', measOpen);
  }
  else if (act === 'meas-unit') {
    const u = b.dataset.u === 'cm' ? 'cm' : 'in';
    if (u === prod.measUnit) return;
    prod.measUnit = u;
    markDirty();
    cardEl.querySelectorAll('[data-act="meas-unit"]').forEach(x => x.classList.toggle('on', x.dataset.u === u));
    cardEl.querySelectorAll('.m-unit').forEach(x => { x.textContent = u; });
    toast(`Lengths now labelled in ${u === 'cm' ? 'centimetres' : 'inches'} for the whole production. Nothing typed was converted.`);
  }
  else if (act === 'meas-today') {
    const inp = cardEl.querySelector('[data-m="measDate"]');
    if (inp) { inp.value = todayText(); p.meas.measDate = inp.value; markDirty(); }
  }
  else if (act === 'groups') openGroups();
  else if (act === 'mics') setMode('mics');
  else if (act === 'delete') deletePerson(p);
});

function editNumber(p) {
  const row = document.getElementById('numRow');
  const school = curNumMode() === 'school';
  row.innerHTML = `<input class="mi-input num-edit${school ? ' long' : ''}" id="numInput" maxlength="${numRule(curNumMode()).max}" inputmode="numeric" value="${esc(p.number)}">
    <button class="mi-btn mi-btn-go" id="numOk">Set</button><button class="mi-btn" id="numCancel">Cancel</button>`;
  const inp = document.getElementById('numInput');
  inp.focus({ preventScroll: true }); inp.select();
  const done = apply => {
    if (apply) {
      const v = inp.value.trim();
      // Random: 10000 to 99999, as before. School: 4 to 10 digits, leading zeros allowed (2026-12-01)
      const bad = school ? !numberFits(v, 'school') : (!/^\d{5}$/.test(v) || v.startsWith('0'));
      if (bad) { toast(school ? 'A sign-in number is 4 to 10 digits.' : 'A sign-in number is 5 digits, 10000 to 99999.', 'err'); inp.focus({ preventScroll: true }); return; }
      if (v !== p.number && usedNumbers(p.id).has(v)) {
        const other = prod.people.find(o => o.id !== p.id && o.number === v);
        toast(`${v} already belongs to ${other ? fullName(other) : 'someone else'}.`, 'err'); inp.focus({ preventScroll: true }); return;
      }
      if (v !== p.number) { p.number = v; markDirty(); }
    }
    renderCard();
  };
  document.getElementById('numOk').addEventListener('click', () => done(true));
  document.getElementById('numCancel').addEventListener('click', () => done(false));
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); done(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
  });
}

function addPerson() {
  const p = makePerson({});
  if (groupSel) p.groups = [groupSel];      // adding while a group is shown puts them in it
  prod.people.push(p);
  markDirty();
  if (searchEl.value) searchEl.value = '';
  if (view === 'photos') setView('list');
  renderGroupFilter();
  renderList();
  select(p.id, true);
  const first = cardEl.querySelector('[data-f="first"]');
  if (first) first.focus({ preventScroll: true });
}

async function deletePerson(p) {
  const ok = await ask(`Delete ${fullName(p) || 'this person'}?`,
    'They are removed from the production, from every call and mic, with their sign-in number. To keep them on record, untick "Active in this production" instead.', [
    { label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const vis = visiblePeople();
  const i = vis.findIndex(x => x.id === p.id);
  prod.people = prod.people.filter(x => x.id !== p.id);
  ticked.delete(p.id);
  callsForgetPerson(p.id);
  micsForgetPerson(p.id);
  markDirty();
  const next = vis[i + 1] || vis[i - 1] || null;
  selectedId = next ? next.id : null;
  renderGroupFilter();
  renderList();
  renderCard();
}

// ── Headshots ─────────────────────────────────────────────────────────
// Portrait or square (not wider than tall), 2 MB at most (Mike, 2026-10-19).
// main.js checks type and size; the shape is checked here on the decoded image.
function imageSize(path) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = fileUrl(path) + '?t=' + Date.now();
  });
}

async function setHeadshot(p, r) {
  if (!r || r.canceled) return;
  if (r.error) { toast(r.error, 'err'); return; }
  const size = await imageSize(r.path);
  if (!size) { toast('That image can\'t be read.', 'err'); return; }
  if (size.w > size.h) {
    toast(`Headshots must be portrait or square, not wider than tall. This one is ${size.w} × ${size.h}.`, 'err');
    return;
  }
  p.headshot = { path: r.path };     // a new photo starts centred
  markDirty();
  if (cardEl.dataset.id === p.id) renderCard();
  renderList();
}

async function pickHeadshot(p) {
  let r;
  try { r = await bridge.headshot.pick(); } catch (err) { r = { error: cleanErr(err) }; }
  await setHeadshot(p, r);
}

// Drag the photo inside its frame to choose what shows (object-position).
// The photo fills the 3:4 frame, so only the direction it overflows can move.
let pan = null;
cardEl.addEventListener('pointerdown', e => {
  const img = e.target.closest('#shotImg');
  const p = personById(cardEl.dataset.id);
  if (!img || !p || !p.headshot || e.button !== 0 || !img.naturalWidth) return;
  e.preventDefault();
  const box = img.parentElement;
  const W = box.clientWidth, H = box.clientHeight;
  const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
  const pos = p.headshot.pos || { x: 50, y: 50 };
  pan = { p, img, box, id: e.pointerId, sx: e.clientX, sy: e.clientY, x0: pos.x, y0: pos.y,
          ox: img.naturalWidth * scale - W, oy: img.naturalHeight * scale - H, moved: false };
  img.setPointerCapture(e.pointerId);
  box.classList.add('panning');
});
cardEl.addEventListener('pointermove', e => {
  if (!pan || e.pointerId !== pan.id) return;
  const dx = e.clientX - pan.sx, dy = e.clientY - pan.sy;
  if (!pan.moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
  pan.moved = true;
  const clamp = v => Math.max(0, Math.min(100, Math.round(v * 10) / 10));
  const x = pan.ox > 0.5 ? clamp(pan.x0 - dx / pan.ox * 100) : 50;
  const y = pan.oy > 0.5 ? clamp(pan.y0 - dy / pan.oy * 100) : 50;
  pan.img.style.objectPosition = `${x}% ${y}%`;
  pan.x = x; pan.y = y;
});
function endPan(e) {
  if (!pan || (e && e.pointerId !== pan.id)) return;
  const { p, box, moved, x, y } = pan;
  box.classList.remove('panning');
  pan = null;
  if (!moved || !p.headshot) return;
  p.headshot.pos = { x, y };
  markDirty();
  renderList();
}
cardEl.addEventListener('pointerup', endPan);
cardEl.addEventListener('pointercancel', endPan);
cardEl.addEventListener('dblclick', e => {
  const p = personById(cardEl.dataset.id);
  if (!e.target.closest('#shotImg') || !p || !p.headshot || !p.headshot.pos) return;
  delete p.headshot.pos;
  e.target.style.objectPosition = '50% 50%';
  markDirty();
  renderList();
});

// Drop an image on the headshot box (or on a person's row)
function dropPath(e) {
  const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  return f ? bridge.pathForFile(f) : '';
}
cardEl.addEventListener('dragover', e => {
  const box = e.target.closest('#shotBox');
  if (!box || !e.dataTransfer.types.includes('Files')) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; box.classList.add('drop');
});
cardEl.addEventListener('dragleave', e => { const box = e.target.closest('#shotBox'); if (box) box.classList.remove('drop'); });
cardEl.addEventListener('drop', async e => {
  const box = e.target.closest('#shotBox');
  if (!box) return;
  e.preventDefault(); box.classList.remove('drop');
  const p = personById(cardEl.dataset.id);
  const path = dropPath(e);
  if (!p || !path) return;
  let r;
  try { r = await bridge.headshot.check(path); } catch (err) { r = { error: cleanErr(err) }; }
  await setHeadshot(p, r);
});
listEl.addEventListener('dragover', e => {
  if (!e.dataTransfer.types.includes('Files') || !e.target.closest('.p-row')) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
});
listEl.addEventListener('drop', async e => {
  const row = e.target.closest('.p-row');
  if (!row) return;
  e.preventDefault();
  const p = personById(row.dataset.id);
  const path = dropPath(e);
  if (!p || !path) return;
  select(p.id);
  let r;
  try { r = await bridge.headshot.check(path); } catch (err) { r = { error: cleanErr(err) }; }
  await setHeadshot(p, r);
});
// A file dropped anywhere else must not open in the window
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => e.preventDefault());

listEl.addEventListener('error', thumbFallback, true);
photosEl.addEventListener('error', thumbFallback, true);

// ── List interaction ──────────────────────────────────────────────────
listEl.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b) { if (b.dataset.act === 'add') addPerson(); else if (b.dataset.act === 'import') openImport(); return; }
  if (e.target.closest('.p-tick')) return;          // tick box: see 'change' below (not a row click)
  const row = e.target.closest('.p-row');
  if (row) select(row.dataset.id);
});
listEl.addEventListener('change', e => {
  const box = e.target.closest('input[data-tick]');
  if (!box) return;
  setTick(box.dataset.tick, box.checked);
  renderTickState();
});
photosEl.addEventListener('click', e => {
  const t = e.target.closest('.tile');
  if (!t) return;
  selectedId = t.dataset.id;
  setView('list');
  select(t.dataset.id, true);
});

// ── Groups window ─────────────────────────────────────────────────────
const groupsOverlay = document.getElementById('groupsOverlay');
const groupsBody = document.getElementById('groupsBody');
function groupsOpen() { return groupsOverlay.classList.contains('open'); }

function openGroups() {
  renderGroups();
  groupsOverlay.classList.add('open');
}
function closeGroups() {
  groupsOverlay.classList.remove('open');
  renderGroupFilter();
  renderList();
  renderCard();
}

function renderGroups(focusId) {
  const have = new Set(prod.groups.map(g => g.name.toLowerCase()));
  const sugg = GROUP_SUGGEST.filter(s => !have.has(s.toLowerCase()));
  groupsBody.innerHTML = `
    <div class="modal-title">Groups</div>
    <div class="modal-sub">Groups are how people are called: Full company, Dancers, Act 1, Sopranos… A person can be in several.</div>
    <div class="g-list mi-scroll">${prod.groups.length ? prod.groups.map((g, i) => `
      <div class="g-row" data-gid="${esc(g.id)}">
        <input class="mi-input" data-g="name" value="${esc(g.name)}" spellcheck="false">
        <span class="g-count">${membersOf(g.id).length} ${membersOf(g.id).length === 1 ? 'person' : 'people'}</span>
        <button class="icon-btn" data-g="up" title="Move up"${i === 0 ? ' disabled' : ''}>▲</button>
        <button class="icon-btn del" data-g="del" title="Delete this group">✕</button>
      </div>`).join('') : '<div class="im-note">No groups yet.</div>'}</div>
    <div class="g-add"><input class="mi-input" id="gNew" placeholder="New group name" spellcheck="false"><button class="mi-btn" id="gAdd">+ Add</button></div>
    ${sugg.length ? `<div class="g-suggest"><span class="mi-label">Add:</span>${sugg.map(s => `<button class="chip" data-sugg="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : ''}
    <div class="modal-btns"><button class="mi-btn mi-btn-go" id="gClose">Close</button></div>`;
  if (focusId) {
    const inp = groupsBody.querySelector(`.g-row[data-gid="${CSS.escape(focusId)}"] input`);
    if (inp) { inp.focus({ preventScroll: true }); inp.select(); }
  }
}

function addGroup(name) {
  name = String(name || '').trim();
  if (!name) return null;
  const same = prod.groups.find(g => g.name.toLowerCase() === name.toLowerCase());
  if (same) return same;
  const g = { id: uid(), name };
  prod.groups.push(g);
  markDirty();
  return g;
}

groupsBody.addEventListener('input', e => {
  const inp = e.target.closest('[data-g="name"]');
  if (!inp) return;
  const g = groupById(inp.closest('.g-row').dataset.gid);
  if (g) { g.name = inp.value; markDirty(); }
});
groupsBody.addEventListener('change', e => {
  const inp = e.target.closest('[data-g="name"]');
  if (!inp) return;
  const g = groupById(inp.closest('.g-row').dataset.gid);
  if (g) { g.name = inp.value.trim() || 'Group'; inp.value = g.name; }
});
groupsBody.addEventListener('click', async e => {
  if (e.target.id === 'gClose') { closeGroups(); return; }
  if (e.target.id === 'gAdd') {
    const inp = document.getElementById('gNew');
    if (!inp.value.trim()) { inp.focus({ preventScroll: true }); return; }
    addGroup(inp.value); renderGroups();
    document.getElementById('gNew').focus({ preventScroll: true });
    return;
  }
  const s = e.target.closest('[data-sugg]');
  if (s) { addGroup(s.dataset.sugg); renderGroups(); return; }
  const b = e.target.closest('[data-g]');
  if (!b || b.dataset.g === 'name') return;
  const gid = b.closest('.g-row').dataset.gid;
  const i = prod.groups.findIndex(g => g.id === gid);
  if (i < 0) return;
  if (b.dataset.g === 'up' && i > 0) {
    [prod.groups[i - 1], prod.groups[i]] = [prod.groups[i], prod.groups[i - 1]];
    markDirty(); renderGroups();
  } else if (b.dataset.g === 'del') {
    const n = membersOf(gid).length;
    const nc = callsUsingGroup(gid).length;
    if (n || nc) {
      const ok = await ask(`Delete the group “${prod.groups[i].name}”?`,
        `${n} ${n === 1 ? 'person is' : 'people are'} in it. They stay in the production; only the group goes.` +
        (nc ? `\n\n${nc} ${nc === 1 ? 'call calls' : 'calls call'} this group. The people in it stay called on ${nc === 1 ? 'that call' : 'those calls'}, one by one.` : ''), [
        { label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
      if (!ok) return;
    }
    callsForgetGroup(gid);                 // before the members lose the group
    prod.groups.splice(i, 1);
    prod.people.forEach(p => { p.groups = p.groups.filter(x => x !== gid); });
    markDirty(); renderGroups();
  }
});
groupsBody.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.id === 'gNew') { e.preventDefault(); document.getElementById('gAdd').click(); }
  else if (e.key === 'Enter' && e.target.dataset && e.target.dataset.g === 'name') { e.preventDefault(); e.target.blur(); }
});

// ── Import Roster window ──────────────────────────────────────────────
const importOverlay = document.getElementById('importOverlay');
const importBody = document.getElementById('importBody');
let imp = null;   // { source, rows, header, map: {field: colIndex|-1}, group }
function importOpen() { return importOverlay.classList.contains('open'); }

function openImport() {
  imp = { source: '', rows: [], header: false, map: {}, group: groupSel || '' };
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
  IMPORT_FIELDS.concat(IMPORT_MEAS).forEach(f => { imp.map[f.key] = -1; });
  const cols = colCount();
  if (imp.header) {
    for (let c = 0; c < cols; c++) {
      const f = guessField(imp.rows[0][c]);
      if (f && imp.map[f] < 0) imp.map[f] = c;
    }
    if (imp.map.first >= 0 && imp.map.full >= 0) imp.map.full = -1;
  } else if (cols) {
    // No headings: assume the first column is the full name
    imp.map.full = 0;
  }
}
function colCount() { return imp.rows.reduce((m, r) => Math.max(m, r.length), 0); }
function dataRows() { return imp.header ? imp.rows.slice(1) : imp.rows; }

// One row → the fields it would give, or null when it has no name
function rowPerson(r) {
  const get = k => (imp.map[k] >= 0 ? (r[imp.map[k]] || '').trim() : '');
  let first = get('first'), last = get('last');
  if (!first && !last && get('full')) ({ first, last } = splitFullName(get('full')));
  if (!first && !last) return null;
  const meas = {};
  IMPORT_MEAS.forEach(f => { const v = get(f.key); if (v) meas[f.key.slice(2)] = v; });
  return { first, last, display: get('display'), pronouns: get('pronouns'), role: get('role'), billing: normBilling(get('billing')), section: get('section'),
    groupNames: splitGroups(get('groups')), phone: get('phone'), email: get('email'), notes: get('notes'), meas,
    number: get('number').replace(/\s+/g, '') };
}
function nameKey(first, last) { return `${first.trim().toLowerCase()}|${last.trim().toLowerCase()}`; }

// School numbers only: whether an imported sign-in number is used ('') or
// why a random one is given instead. Only in a School production; a Random
// production never takes numbers from a file (Mike, 2026-12-01).
function importNumbers() { return curNumMode() === 'school' && imp.map.number >= 0; }
function importPlan() {
  const have = new Set(prod.people.map(p => nameKey(p.first, p.last)));
  const seen = new Set();
  const usedNow = usedNumbers();
  const numSeen = new Set();
  const nums = importNumbers();
  return dataRows().map(r => {
    const p = rowPerson(r);
    if (!p) return { r, p: null, why: 'no name' };
    const k = nameKey(p.first, p.last);
    if (have.has(k)) return { r, p, why: 'already in the roster' };
    if (seen.has(k)) return { r, p, why: 'listed twice' };
    seen.add(k);
    let numWhy = '';
    if (!nums || !p.number) p.useNumber = '';
    else if (!numberFits(p.number, 'school')) numWhy = /\D/.test(p.number) ? 'not only digits' : p.number.length < 4 ? 'too short' : 'too long';
    else if (usedNow.has(p.number)) numWhy = 'already someone else’s';
    else if (numSeen.has(p.number)) numWhy = 'twice in the list';
    if (nums && p.number && !numWhy) { p.useNumber = p.number; numSeen.add(p.number); }
    else p.useNumber = '';
    return { r, p, why: '', numWhy };
  });
}
// School numbers of different lengths: Excel may have dropped leading zeros
function importMixedLengths(plan) {
  if (!importNumbers()) return false;
  const lens = new Set(plan.filter(x => !x.why && x.p && x.p.useNumber).map(x => x.p.useNumber.length));
  return lens.size > 1;
}

function renderImport() {
  const cols = colCount();
  const head = imp.header ? imp.rows[0] : [];
  const colName = c => (head[c] && head[c].trim()) ? head[c].trim() : `Column ${c + 1}`;
  const plan = cols ? importPlan() : [];
  const add = plan.filter(x => !x.why);
  const skip = plan.filter(x => x.why);
  const school = curNumMode() === 'school';
  const shown = ['first', 'last', 'pronouns', 'role', 'billing', 'section', 'groups', 'phone', 'email'];
  if (importNumbers()) shown.splice(2, 0, 'number');
  // A Random production doesn't take sign-in numbers from a file: the field isn't offered
  const fields = IMPORT_FIELDS.filter(f => school || f.key !== 'number');
  const numCol = !school && imp.map.number >= 0 ? imp.map.number : -1;
  const numCell = x => !x.p ? '' : x.numWhy ? `<span class="im-num-bad" title="A random number is given instead">${esc(x.p.number)} · ${esc(x.numWhy)}</span>`
    : x.p.useNumber ? esc(x.p.useNumber) : '<span class="im-num-rand">random</span>';
  const measMapped = IMPORT_MEAS.filter(f => imp.map[f.key] >= 0).length;
  const mapSel = f => `<label title="${esc(f.hint || '')}"><span class="mi-label">${esc(f.label)}</span>
        <select class="mi-select" data-map="${f.key}"><option value="-1">—</option>${Array.from({ length: cols }, (_, c) =>
          `<option value="${c}"${imp.map[f.key] === c ? ' selected' : ''}>${esc(colName(c))}</option>`).join('')}</select></label>`;
  importBody.innerHTML = `
    <div class="modal-title">Import Roster</div>
    <div class="modal-sub">Choose a CSV file, or copy the cells in Excel or Google Sheets and paste them below. Names already in the roster are skipped.</div>
    <div class="im-top">
      <button class="mi-btn" id="imFile">Choose CSV File…</button>
      <span class="im-note" style="margin:0">${imp.source ? esc(imp.source) + ` · ${dataRows().length} row${dataRows().length === 1 ? '' : 's'}` : 'or paste:'}</span>
      <div class="tb-fill"></div>
      ${cols ? `<label class="f-check"><input type="checkbox" id="imHeader" ${imp.header ? 'checked' : ''}> First row is column names</label>` : ''}
    </div>
    ${imp.source && imp.source !== 'Pasted text' ? '' : `<textarea class="mi-input im-paste mi-scroll" id="imPaste" spellcheck="false" placeholder="Paste the roster here: one person per line, columns separated by tabs (from a spreadsheet) or commas.">${imp.source === 'Pasted text' ? esc(imp.pasted || '') : ''}</textarea>`}
    ${cols ? `
    <div class="im-map">${fields.map(mapSel).join('')}
      <label><span class="mi-label">Add all to</span>
        <select class="mi-select" id="imGroup"><option value="">(no group)</option>${prod.groups.map(g =>
          `<option value="${esc(g.id)}"${imp.group === g.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
    </div>
    <details class="im-meas"${imp.measOpen || measMapped ? ' open' : ''}><summary class="im-meas-sum">Measurements <span>${measMapped ? `${measMapped} column${measMapped === 1 ? '' : 's'} matched` : 'none matched'}</span></summary>
      <div class="im-map mi-scroll">${IMPORT_MEAS.map(mapSel).join('')}</div></details>
    <div class="im-prev-wrap mi-scroll"><table class="im-prev"><thead><tr><th></th>${shown.map(k => `<th>${esc(IMPORT_FIELDS.find(f => f.key === k).label)}</th>`).join('')}</tr></thead><tbody>
      ${plan.slice(0, 200).map(x => `<tr class="${x.why ? 'skip' : ''}" title="${esc(x.why)}"><td style="text-decoration:none;color:var(--mi-text-muted);font-size:12px">${x.why ? esc(x.why) : ''}</td>
        ${shown.map(k => `<td>${k === 'number' ? numCell(x) : x.p ? esc(k === 'groups' ? x.p.groupNames.join(', ') : k === 'billing' ? billingLabel(x.p.billing) : x.p[k]) : ''}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>
    ${numCol >= 0 ? `<div class="im-warn">“${esc(colName(numCol))}” looks like sign-in numbers. This production uses MiKast’s random numbers, so they aren’t imported. To use school numbers, cancel and choose <b>Utilities ▸ Sign-in Numbers…</b> first.</div>` : ''}
    ${importMixedLengths(plan) ? '<div class="im-warn">The sign-in numbers aren’t all the same length. If they should be, Excel may have dropped leading zeros (00412 became 412). Format that column as Text in Excel, save the CSV again, and import it again.</div>' : ''}
    <div class="im-note">${add.length} ${add.length === 1 ? 'person' : 'people'} will be added${skip.length ? ` · ${skip.length} skipped (shown crossed out)` : ''}. ${importNumbers() ? `Numbers from the list are kept; ${plan.filter(x => !x.why && x.p && !x.p.useNumber).length || 'no one'} ${plan.filter(x => !x.why && x.p && !x.p.useNumber).length === 1 ? 'gets' : 'get'} a random number.` : 'Each gets a sign-in number.'} New group names make new groups.</div>`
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
  const keepFocus = e.target.selectionStart;
  setImportText(imp.pasted, 'Pasted text');
  renderImport();
  const ta = document.getElementById('imPaste');
  if (ta) { ta.focus({ preventScroll: true }); try { ta.setSelectionRange(keepFocus, keepFocus); } catch (_) {} }
});
importBody.addEventListener('change', e => {
  if (e.target.id === 'imHeader') { imp.header = e.target.checked; autoMap(); renderImport(); return; }
  if (e.target.id === 'imGroup') { imp.group = e.target.value; return; }
  const m = e.target.dataset && e.target.dataset.map;
  if (m) {
    const v = Number(e.target.value);
    // A column feeds one field: take it away from any other
    if (v >= 0) Object.keys(imp.map).forEach(k => { if (imp.map[k] === v) imp.map[k] = -1; });
    imp.map[m] = v;
    if (m === 'full' && v >= 0) { imp.map.first = -1; imp.map.last = -1; }
    if ((m === 'first' || m === 'last') && v >= 0) imp.map.full = -1;
    renderImport();
  }
});
importBody.addEventListener('click', async e => {
  if (e.target.id === 'imCancel') { closeImport(); return; }
  const sum = e.target.closest('.im-meas-sum');
  if (sum) { imp.measOpen = !sum.parentElement.open; return; }   // click comes before the toggle
  if (e.target.id === 'imFile') {
    let r;
    try { r = await bridge.importPick(); } catch (err) { r = { error: cleanErr(err) }; }
    if (!r || r.canceled) return;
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
  const used = usedNumbers();
  // School numbers from the list are held back first, so a random number given to
  // an earlier row can never take one of them
  const held = new Set(plan.map(x => x.p.useNumber).filter(Boolean));
  plan.forEach(({ p }) => {
    if (p.useNumber) return;
    p.useNumber = randomNumber(new Set([...used, ...held]));
    held.add(p.useNumber);
  });
  let newGroups = 0;
  for (const { p } of plan) {
    const gids = new Set(imp.group ? [imp.group] : []);
    for (const name of p.groupNames) {
      const before = prod.groups.length;
      const g = addGroup(name);
      if (prod.groups.length > before) newGroups++;
      if (g) gids.add(g.id);
    }
    const person = normalizePerson({ id: uid(), first: p.first, last: p.last, display: p.display, pronouns: p.pronouns, role: p.role, billing: p.billing, section: p.section,
      groups: [...gids], phone: p.phone, email: p.email, notes: p.notes, meas: p.meas, number: p.useNumber || '' }, used);
    prod.people.push(person);
  }
  markDirty();
  resortList();                         // an import sorts the list once
  closeImport();
  renderGroupFilter();
  renderList();
  toast(`Imported ${plan.length} ${plan.length === 1 ? 'person' : 'people'}${newGroups ? ` · ${newGroups} new group${newGroups === 1 ? '' : 's'}` : ''}`, 'ok');
}

// ── Print & PDF window ────────────────────────────────────────────────
const printOverlay = document.getElementById('printOverlay');
const printBody = document.getElementById('printBody');
const PRINT_KEY = 'mikast.print';
let pr = { kind: 'roster', group: '', inactive: false, headshots: true, pronouns: true, measLayout: 'table' };
try { Object.assign(pr, JSON.parse(localStorage.getItem(PRINT_KEY) || '{}')); } catch (_) {}
function printOpen() { return printOverlay.classList.contains('open'); }

function openPrint() {
  // Each view opens on its own printouts: People on the roster, Calls on the call sheet, Sign-in on attendance
  const want = PRINT_BY_MODE[mode] || PRINT_BY_MODE.people;
  const last = (pr.lastByMode || {})[mode];
  if (!want.includes(pr.kind)) pr.kind = want.includes(last) ? last : want[0];
  callsPrintPrepare();
  if (pr.group && !groupById(pr.group)) pr.group = '';
  if (!pr.group && groupSel) pr.group = groupSel;
  renderPrint();
  printOverlay.classList.add('open');
}
function closePrint() {
  printOverlay.classList.remove('open');
  try { localStorage.setItem(PRINT_KEY, JSON.stringify({ kind: pr.kind, lastByMode: pr.lastByMode, inactive: pr.inactive, headshots: pr.headshots, pronouns: pr.pronouns, measLayout: pr.measLayout })); } catch (_) {}
}

function printPeople() {
  return prod.people
    .filter(p => pr.inactive || p.active)
    .filter(p => !pr.group || p.groups.includes(pr.group))
    .sort((a, b) => sortName(a).localeCompare(sortName(b)));
}

const PRINT_KINDS = {
  roster:   { label: 'Roster', file: 'Roster', note: 'Names, roles, sections and groups' },
  contacts: { label: 'Contact sheet', file: 'Contact Sheet', note: 'Names with phone and email' },
  numbers:  { label: 'Sign-in numbers', file: 'Sign-in Numbers', note: 'For the SM: each person\'s sign-in number' },
  measures: { label: 'Measurements', file: 'Measurements', note: 'For wardrobe: a table, or one fitting sheet per person' },
  callsheet: { label: 'Call sheet', file: 'Call Sheet', note: 'One day: each call with who is called' },
  schedule:  { label: 'Schedule', file: 'Schedule', note: 'One line per call over a span of dates' },
  conflicts: { label: 'Conflicts', file: 'Conflicts', note: 'Who can\'t make what, by date or by person' },
  attendance: { label: 'Attendance', file: 'Attendance', note: 'Who signed in, late, absent, excused, with notes' },
  attgrid:   { label: 'Attendance grid', file: 'Attendance Grid', note: 'A roll book: names down the side, calls across (landscape)' },
  poster:    { label: 'Sign-in poster', file: 'Sign-in Poster', note: 'QR code for the call board' },
  itsheet:   { label: 'Sheet for IT', file: 'Sign-in for IT', note: 'What the school must allow for phones and tablets to sign in' },
  micplot:   { label: 'Mic plot', file: 'Mic Plot', note: 'Each mic with who wears it, in every plot' }
};
// Which printouts each view offers (the window opens on the one used last in that view)
const PRINT_BY_MODE = { people: ['roster', 'contacts', 'numbers', 'measures'], calls: ['callsheet', 'schedule', 'conflicts'], signin: ['attendance', 'attgrid', 'poster', 'itsheet'], mics: ['micplot'] };
if (!PRINT_KINDS[pr.kind]) pr.kind = 'roster';

// Sign-in by name: the numbers printout becomes what everyone types (2026-12-05)
function syncNumbersKind() {
  Object.assign(PRINT_KINDS.numbers, curSignBy() === 'name'
    ? { label: 'Sign-in names', file: 'Sign-in Names', note: 'What each person types to sign in' }
    : { label: 'Sign-in numbers', file: 'Sign-in Numbers', note: 'For the SM: each person\'s sign-in number' });
}
function renderPrint() {
  syncNumbersKind();
  const isMics = isMicsPrintKind(pr.kind);
  const isCalls = !isMics && isCallsPrintKind(pr.kind);
  const n = isMics ? micsPrintCount() : isCalls ? callsPrintCount(pr.kind) : printPeople().length;
  printBody.innerHTML = `
    <div class="modal-title">Print &amp; PDF</div>
    <div class="pr-row" style="align-items:start"><span class="mi-label" style="padding-top:3px">What</span>
      <div class="pr-kinds">${Object.entries(PRINT_KINDS).map(([k, v]) => `
        <label class="pr-kind"><input type="radio" name="prKind" value="${k}"${pr.kind === k ? ' checked' : ''}> ${esc(v.label)} <span>${esc(v.note)}</span></label>`).join('')}</div></div>
    ${isMics ? micsPrintOptionsHtml() : isCalls ? callsPrintOptionsHtml(pr.kind) : `<div class="pr-row"><span class="mi-label">Who</span>
      <select class="mi-select" id="prGroup"><option value="">Everyone</option>${prod.groups.map(g =>
        `<option value="${esc(g.id)}"${pr.group === g.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>
    <div class="pr-row"><span></span><label class="f-check"><input type="checkbox" id="prInactive"${pr.inactive ? ' checked' : ''}> Include inactive people</label></div>`}
    ${pr.kind === 'measures' ? `<div class="pr-row"><span class="mi-label">Layout</span>
      <div class="pr-lay"><label class="f-check"><input type="radio" name="prMeasLay" value="table"${pr.measLayout !== 'sheets' ? ' checked' : ''}> Table (landscape)</label>
      <label class="f-check"><input type="radio" name="prMeasLay" value="sheets"${pr.measLayout === 'sheets' ? ' checked' : ''}> One fitting sheet per person</label></div></div>` : ''}
    ${pr.kind === 'roster' || (pr.kind === 'measures' && pr.measLayout === 'sheets') ? `<div class="pr-row"><span></span><label class="f-check"><input type="checkbox" id="prShots"${pr.headshots ? ' checked' : ''}> Headshots</label></div>` : ''}
    ${pr.kind === 'roster' || pr.kind === 'contacts' ? `<div class="pr-row"><span></span><label class="f-check"><input type="checkbox" id="prPron"${pr.pronouns ? ' checked' : ''}> Pronouns</label></div>` : ''}
    ${pr.kind === 'numbers' && curSignBy() !== 'name' ? '<div class="pr-warn">Keep this list private: anyone with a number can sign that person in.</div>' : ''}
    <div class="im-note">${isMics ? micsPrintUnit(n) : isCalls ? callsPrintUnit(pr.kind, n) : `${n} ${n === 1 ? 'person' : 'people'}`}. Save PDF puts the file in the production's <b>reports</b> folder.</div>
    <div class="modal-btns">
      <button class="mi-btn" id="prCancel">Cancel</button>
      <button class="mi-btn" id="prPrint"${n ? '' : ' disabled'}>Print</button>
      <button class="mi-btn mi-btn-go" id="prPdf" style="padding:9px 18px"${n ? '' : ' disabled'}>Save PDF</button>
    </div>`;
}

printBody.addEventListener('change', e => {
  if (micsPrintChange(e) || callsPrintChange(e)) { renderPrint(); return; }
  if (e.target.name === 'prKind') {
    pr.kind = e.target.value;
    const m = Object.keys(PRINT_BY_MODE).find(k => PRINT_BY_MODE[k].includes(pr.kind));
    pr.lastByMode = Object.assign({}, pr.lastByMode, { [m]: pr.kind });
  }
  else if (e.target.id === 'prGroup') pr.group = e.target.value;
  else if (e.target.id === 'prInactive') pr.inactive = e.target.checked;
  else if (e.target.id === 'prShots') pr.headshots = e.target.checked;
  else if (e.target.id === 'prPron') pr.pronouns = e.target.checked;
  else if (e.target.name === 'prMeasLay') pr.measLayout = e.target.value === 'sheets' ? 'sheets' : 'table';
  renderPrint();
});
printBody.addEventListener('click', e => {
  if (e.target.id === 'prCancel') closePrint();
  else if (e.target.id === 'prPrint') doPrint(false);
  else if (e.target.id === 'prPdf') doPrint(true);
});

function printDoc() {
  if (isMicsPrintKind(pr.kind)) return micsPrintDoc();
  if (isCallsPrintKind(pr.kind)) return callsPrintDoc(pr.kind);
  const g = groupById(pr.group);
  return reportHtml(pr.kind, printPeople(), {
    prodName: prod.name || 'Untitled Production', groupLabel: g ? g.name : 'Everyone',
    headshots: pr.headshots, groupName, pronouns: pr.pronouns, unit: prod.measUnit, measLayout: pr.measLayout,
    signName: curSignBy() === 'name' ? signName : null
  });
}
function printFileName(ext) {
  if (isMicsPrintKind(pr.kind)) return micsPrintFileName(ext);
  if (isCallsPrintKind(pr.kind)) return callsPrintFileName(pr.kind, ext);
  const g = groupById(pr.group);
  syncNumbersKind();
  return `${PRINT_KINDS[pr.kind].file}${pr.kind === 'measures' && pr.measLayout === 'sheets' ? ' - Fitting Sheets' : ''}${g ? ' - ' + g.name : ''}.${ext}`;
}
// The Measurements table and the attendance grid print landscape
function printLandscape() { return (pr.kind === 'measures' && pr.measLayout !== 'sheets') || pr.kind === 'attgrid'; }
// Letter, or Legal for the attendance grid when chosen (signin.js apr.paper)
function printPaper() { return pr.kind === 'attgrid' && typeof apr !== 'undefined' && apr.paper === 'Legal' ? 'Legal' : 'Letter'; }

// A report needs the production folder: offer to save first
async function needSaved(what) {
  if (prodPath) return true;
  const ok = await ask('Save the production first?', `${what} goes in the production's reports folder, so the production needs saving first.`, [
    { label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
  return ok ? await saveProd(false) : false;
}

async function afterSaved(path) {
  const ans = await ask('Saved', path, [
    { label: 'Show in Folder', value: 'folder' }, { label: 'Open', value: 'open' }, { label: 'OK', value: 'ok', cls: 'mi-btn-go' }], 'ok');
  if (ans === 'open') bridge.reports.open(path);
  else if (ans === 'folder') bridge.reports.reveal(path);
}

async function doPrint(pdf) {
  if (pdf) {
    if (!(await needSaved('The PDF'))) return;
    let r;
    try { r = await bridge.reports.savePdf(printDoc(), prodPath, printFileName('pdf'), { landscape: printLandscape(), paper: printPaper() }); } catch (err) { r = { error: cleanErr(err) }; }
    if (r.error) { toast(r.error, 'err'); return; }
    closePrint();
    afterSaved(r.path);
  } else {
    let r;
    try { r = await bridge.reports.print(printDoc(), { landscape: printLandscape(), paper: printPaper() }); } catch (err) { r = { ok: false, reason: cleanErr(err) }; }
    if (!r.ok && r.reason && !/cancel/i.test(r.reason)) toast('Print failed: ' + r.reason, 'err');
    else if (r.ok) closePrint();
  }
}

async function exportCsv() {
  if (!prod.people.length) { toast('No one to export yet.'); return; }
  if (!(await needSaved('The CSV file'))) return;
  const people = [...prod.people].sort((a, b) => sortName(a).localeCompare(sortName(b)));
  let r;
  try { r = await bridge.reports.saveText(rosterCsv(people, groupName, prod.measUnit), prodPath, 'Roster.csv'); } catch (err) { r = { error: cleanErr(err) }; }
  if (r.error) { toast(r.error, 'err'); return; }
  afterSaved(r.path);
}

// ── Production files ──────────────────────────────────────────────────
// A phone still being typed (no blur yet, e.g. Ctrl+S) is formatted on the way out too
function serializeProd() {
  prod.people.forEach(p => { p.phone = formatPhone(p.phone); });
  (prod.calls || []).forEach(c => { c.absentAt = absentRule(c).at; });
  const out = JSON.parse(JSON.stringify(prod));
  out.link = mikallbookLink();
  return out;
}

// What MiKallbook reads from this file (Phase 4): each call with the people it
// calls worked out (groups, people added, people taken off, inactive left out),
// and the names they sign in as, with pronouns where given (2026-10-20).
// No contact details, no measurements.
function mikallbookLink() {
  const names = {}, pronouns = {};
  prod.people.forEach(p => {
    names[p.id] = displayName(p) || fullName(p) || '(no name)';
    if (p.pronouns.trim()) pronouns[p.id] = p.pronouns.trim();
  });
  return {
    v: 1,
    calls: sortedCalls().map(c => ({
      id: c.id, date: c.date, kind: c.kind, start: c.start, end: c.end, show: c.show,
      place: c.place, work: c.work, called: [...calledSet(c)]
    })),
    names,
    pronouns,
    mics: mainMicMap()          // mics.js: Main's mic plot, { '<n>': personId }
  };
}

async function askToSave() {
  if (!dirty) return 'discard';
  const ans = await ask(`Save changes to “${prod.name || 'Untitled Production'}”?`, 'Your changes will be lost if you don’t save them.', [
    { label: 'Cancel', value: 'cancel' },
    { label: 'Don’t Save', value: 'discard' },
    { label: 'Save', value: 'save', cls: 'mi-btn-go' }
  ], 'cancel');
  if (ans === 'save') return (await saveProd(false)) ? 'saved' : 'cancel';
  return ans;
}

async function saveProd(saveAs) {
  const oldPath = prodPath;
  let r;
  try {
    r = await bridge.saveProd(serializeProd(), saveAs ? null : prodPath, { expectMtime: saveAs ? 0 : prodMtime });
    // Something else wrote the file since it was opened here (MiKostume, while MiKast looked closed)
    if (r && r.changedOnDisk) {
      const go = await ask('This production was changed outside MiKast', 'Another app (MiKostume, or MiKast on another computer) saved this file after you opened it here.\n\n' +
        'Save Over It replaces that version with what you have here. Cancel leaves the file alone: use Save As to keep yours separately, or Open it again to see theirs.', [
        { label: 'Cancel', value: false },
        { label: 'Save Over It', value: true, cls: 'mi-btn-go' }
      ], false);
      if (!go) return false;
      r = await bridge.saveProd(serializeProd(), prodPath, { force: true });
    }
  } catch (err) {
    toast('Save failed: ' + cleanErr(err), 'err');
    return false;
  }
  if (!r || r.canceled) return false;
  if (r.error) { toast(r.error, 'err'); return false; }

  // Point headshots at their copies in the production folder
  const map = r.pathMap || {};
  for (const p of prod.people) {
    if (p.headshot && map[p.headshot.path]) p.headshot.path = map[p.headshot.path];
  }
  prodPath = r.prodPath;
  prodMtime = Number(r.mtime) || 0;
  prod.name = stripExt(baseName(prodPath));
  dirty = false;
  markLinkSaved();
  bridge.kostume.open(prodPath);         // mikostume-main.js: open.json follows the file (Save As)
  signinAfterSave(oldPath);              // signin.js: sign-ins follow to a new folder
  conflictsAfterSave(oldPath);           // conflicts.js: so do conflicts
  renderAll();
  if (r.missing && r.missing.length) {
    ask('Saved, but some headshots were missing', 'These were not copied into the production folder:\n\n' + r.missing.map(baseName).join('\n'),
      [{ label: 'OK', value: 'ok' }], 'ok');
  } else {
    toast('Saved', 'ok');
  }
  const sb = document.getElementById('btnSave');
  sb.classList.add('flash');
  setTimeout(() => sb.classList.remove('flash'), 400);
  return true;
}

// New asks first, on the start screen (2026.01 step 2)
function newProdCmd() { showStart(true); }

// The start screen's New
async function startNewProd() {
  if ((await askToSave()) === 'cancel') return false;
  hideStart();
  prod = newProd();
  prodPath = null;
  prodMtime = 0;
  bridge.kostume.open(null);             // mikostume-main.js
  dirty = false;
  selectedId = null;
  stickyId = null;
  clearTicks();
  listOrder = [];
  groupSel = '';
  searchEl.value = '';
  callsReset();
  micsReset();
  conflictsLoad(null);                  // conflicts.js (before signinLoad: the Absent rule uses them)
  signinLoad(null);
  markLinkSaved();
  renderAll();
}

async function openProdCmd() {
  if ((await askToSave()) === 'cancel') return;
  let r;
  try { r = await bridge.openProd(); } catch (err) { toast('Open failed: ' + cleanErr(err), 'err'); return; }
  await loadOpenedProd(r);
}
// A file from the start screen's Recent list
async function openRecent(p) {
  if ((await askToSave()) === 'cancel') return;
  let r;
  try { r = await bridge.openPath(p); } catch (err) { toast('Open failed: ' + cleanErr(err), 'err'); return; }
  if (r && r.error) renderStart();                    // it may have gone: list again
  await loadOpenedProd(r);
}
async function loadOpenedProd(r) {
  if (!r || r.canceled) return;
  if (r.error) { toast(r.error, 'err'); return; }
  hideStart();
  prod = normalizeProd(r.prod);
  prod.name = stripExt(baseName(r.prodPath));
  prodPath = r.prodPath;
  prodMtime = Number(r.mtime) || 0;
  // A missing or duplicate sign-in number was replaced while reading: that needs saving
  const before = (Array.isArray(r.prod.people) ? r.prod.people : []).filter(p => p && typeof p === 'object').map(p => str(p.number));
  const fixedPeople = prod.people.filter((p, i) => p.number !== before[i]);
  const fixed = fixedPeople.length;
  dirty = fixed > 0;
  selectedId = null;
  stickyId = null;
  clearTicks();
  resortList();                         // opening sorts the list once
  groupSel = '';
  searchEl.value = '';
  callsReset();
  micsReset();
  conflictsLoad(r.conflicts);           // conflicts.js: conflicts.json (before signinLoad: the Absent rule uses them)
  signinLoad(r.attendance);             // signin.js: attendance.json from the production folder
  markLinkSaved();
  renderAll();
  bridge.kostume.open(prodPath);         // mikostume-main.js: open.json, and MiKostume's measurements that are waiting
  // Named, so the SM knows whose number changed (2026-12-01: a school number can't be silently swapped)
  if (fixed) toast(`${fixed} sign-in number${fixed === 1 ? ' was' : 's were'} missing, shared or not ${numLenText(curNumMode())}, and ${fixed === 1 ? 'has' : 'have'} been replaced: ${namesShort(fixedPeople)}. Save to keep ${fixed === 1 ? 'it' : 'them'}.`, 'err');
  if (r.missing && r.missing.length) {
    ask('Some headshots are missing', 'These images could not be found:\n\n' + r.missing.join('\n') +
      '\n\nChoose each person\'s headshot again on their card.', [{ label: 'OK', value: 'ok' }], 'ok');
  }
}

async function exitCmd() {
  const live = signinLiveText();              // signin.js: people can sign in right now (2026-12-23)
  const wasDirty = dirty;
  if (wasDirty && (await askToSave()) === 'cancel') return;
  if (!wasDirty || live) {
    // Nothing to save: still confirm, so a stray click can't close it (same as the other Mi apps)
    const ok = await ask('Exit MiKast?', wasDirty ? live : 'Are you sure you want to exit?' + (live ? '\n\n' + live : ''), [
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
document.getElementById('miGroups').addEventListener('click', openGroups);
document.getElementById('miNumbers').addEventListener('click', openNumbersSetting);
document.getElementById('miConflicts').addEventListener('click', () => openConfWindow());   // conflicts.js
document.getElementById('miPrint').addEventListener('click', openPrint);
document.getElementById('miCsv').addEventListener('click', exportCsv);
document.getElementById('miManual').addEventListener('click', () => bridge.openManual());
document.getElementById('miAbout').addEventListener('click', showAbout);

// ── Sign-in numbers: Random or School (Mike, 2026-12-01) ──────────────
// Random: MiKast's random 5-digit numbers. School: the school's own numbers
// (a student ID, 4 to 10 digits), imported with the roster or typed on the card.
// Going back to Random gives everyone a new random number: never a mix.
// By name (2026-12-05): people type their first name and last initial instead.
// Everyone keeps their number (Random or School), so going back to numbers
// changes no one's number.
const NAME_SIGNIN_TEXT = 'Sign in by name: people type their first name and the first letter of their last name (Sarah J). Capitals, spaces and accents don’t matter. When two people would type the same thing, the card shows who types a second letter (Sarah Jo, Sarah Ja), and people with the very same name pick theirs from a list on the phone.\n\n' +
  'Anyone can sign in someone else by typing their name, so use this only where that isn’t a worry.';
async function openNumbersSetting() {
  const n = prod.people.length;
  const nameBtn = { label: 'Sign In by Name', value: 'name', cls: 'mi-btn-go' };
  if (curSignBy() === 'name') {
    const kept = curNumMode() === 'school' ? 'school numbers' : 'random 5-digit numbers';
    const go = await ask('Sign-in: by name',
      'People sign in with their first name and the first letter of their last name (Sarah J).\n\n' +
      `Everyone still has their ${kept}. Going back to numbers changes no one’s number: phones just ask for the number again.`,
      [{ label: 'Cancel', value: false }, { label: 'Use Sign-in Numbers', value: true, cls: 'mi-btn-go' }], false);
    if (!go) return;
    delete prod.numbers.by;
    afterNumModeChange();
    toast(`Sign-in by number again (${kept}).`, 'ok');
    return;
  }
  if (curNumMode() === 'random') {
    const go = await ask('Sign-in numbers: MiKast’s random numbers',
      'Everyone has a random 5-digit number from MiKast.\n\n' +
      'School numbers uses the numbers the school gives (a student ID, 4 to 10 digits). Import them with the roster (a Student ID column), or type each one on the person’s card. Everyone keeps their current number until it is changed.\n\n' +
      'School numbers are easier for others to guess than random ones, so a phone that types 8 numbers that aren’t found waits 2 minutes (15 with random numbers).\n\n' +
      NAME_SIGNIN_TEXT + ' Everyone keeps their random number for going back.',
      [{ label: 'Cancel', value: false }, nameBtn, { label: 'Use School Numbers', value: true, cls: 'mi-btn-go' }], false);
    if (!go) return;
    if (go === 'name') { useNameSignin(); return; }
    prod.numbers.mode = 'school';
    afterNumModeChange();
    toast('School numbers: import a Student ID column, or type each number on the person’s card.', 'ok');
    return;
  }
  const go = await ask('Sign-in numbers: school numbers',
    'Sign-in numbers are the school’s numbers, 4 to 10 digits.\n\n' +
    (n ? `Going back to MiKast’s random numbers gives all ${n} ${n === 1 ? 'person' : 'people'} a new random 5-digit number. Their school numbers stop working for sign-in.` : 'Going back to MiKast’s random numbers changes nothing yet: there’s no one in the roster.') +
    '\n\n' + NAME_SIGNIN_TEXT + ' Everyone keeps their school number for going back.',
    [{ label: 'Cancel', value: false }, nameBtn, { label: 'Use Random Numbers', value: true, cls: n ? 'mi-btn-red' : 'mi-btn-go' }], false);
  if (!go) return;
  if (go === 'name') { useNameSignin(); return; }
  if (n) {
    const sure = await ask(`Give all ${n} ${n === 1 ? 'person' : 'people'} new random numbers?`,
      'Their school numbers stop working for sign-in. Phones that remembered a number will ask for the new one. Print the new list for handing out.\n\n(Closing without saving puts the school numbers back.)',
      [{ label: 'Cancel', value: false }, { label: 'New Numbers for Everyone', value: true, cls: 'mi-btn-red' }], false);
    if (!sure) return;
    const used = new Set();
    prod.people.forEach(p => { p.number = randomNumber(used); used.add(p.number); });
  }
  prod.numbers.mode = 'random';
  afterNumModeChange();
  if (!n) return;
  const print = await ask('New sign-in numbers given', `All ${n} ${n === 1 ? 'person has' : 'people have'} a new random number. Save the production to keep them.`,
    [{ label: 'Later', value: false }, { label: 'Print Sign-in Numbers…', value: true, cls: 'mi-btn-go' }], false);
  if (print) {
    if (mode !== 'people') setMode('people');
    pr.kind = 'numbers';
    openPrint();
  }
}
// Sign-in by name: names that can't be told apart by any letter are listed, so the SM knows
async function useNameSignin() {
  prod.numbers.by = 'name';
  afterNumModeChange();
  const act = prod.people.filter(p => p.active);
  const noName = act.filter(p => !signName(p).text);
  const same = act.filter(p => signName(p).text && signName(p).pick);
  const longer = act.filter(p => signName(p).k > 1);
  const lines = [];
  if (longer.length) lines.push(`Type more of their last name (shown on their card): ${longer.map(p => signName(p).text).join(', ')}.`);
  if (same.length) lines.push(`Same name, so they pick theirs from a list on the phone: ${namesShort(same)}.`);
  if (noName.length) lines.push(`No name, so they can’t sign in until one is typed on their card: ${noName.length}.`);
  const print = await ask('Sign-in by name is on',
    'Phones and the kiosk now ask for a first name and last initial. Save the production to keep this.' + (lines.length ? '\n\n' + lines.join('\n\n') : '') +
    '\n\nPrint the Sign-in Names list to see what everyone types.',
    [{ label: 'Later', value: false }, { label: 'Print Sign-in Names…', value: true, cls: 'mi-btn-go' }], false);
  if (print) {
    if (mode !== 'people') setMode('people');
    pr.kind = 'numbers';
    openPrint();
  }
}
function afterNumModeChange() {
  markDirty();
  pushNumRule();
  renderAll();
}
// The rule the sign-in server checks numbers against (signin-main.js)
function pushNumRule() {
  const rule = curSignBy() === 'name' ? Object.assign({ mode: 'name' }, NAME_SIGNIN) : numRule(curNumMode());
  try { if (bridge.signin && bridge.signin.setRule) bridge.signin.setRule(rule); } catch (_) {}
}

// ── About (2026.01 step 2, row 8): name, version from package.json, who made it ──
const ABOUT = { name: 'MiKast', what: 'Cast & company', line: 'Everyone in the company, and where they need to be.' };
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
searchEl.addEventListener('input', () => { stickyId = null; renderList(); });
document.getElementById('groupFilter').addEventListener('change', e => { groupSel = e.target.value; stickyId = null; renderList(); });
document.getElementById('showInactive').addEventListener('change', e => { showInactive = e.target.checked; stickyId = null; renderList(); });
document.getElementById('peopleHead').addEventListener('click', e => { const b = e.target.closest('[data-sort]'); if (b) sortByColumn(b.dataset.sort); });
// Tick-all: ticks everyone shown, or unticks them when all are ticked (people hidden by search or Group keep theirs)
document.getElementById('peopleHead').addEventListener('change', e => {
  if (e.target.id !== 'tickAll') return;
  const vis = visiblePeople();
  const all = vis.length > 0 && vis.every(p => ticked.has(p.id));
  vis.forEach(p => setTick(p.id, !all));
  renderTickState();
});
document.getElementById('btnEmail').addEventListener('click', () => copyEmails(tickedPeople()));
document.getElementById('btnViewList').addEventListener('click', () => setView('list'));
document.getElementById('btnViewPhotos').addEventListener('click', () => setView('photos'));

document.getElementById('btnNew').addEventListener('click', newProdCmd);
document.getElementById('btnOpen').addEventListener('click', openProdCmd);
document.getElementById('btnSave').addEventListener('click', () => saveProd(false));
document.getElementById('btnSaveAs').addEventListener('click', () => saveProd(true));
document.getElementById('btnExit').addEventListener('click', exitCmd);

// Buttons give up focus after a click, so keys go back to the page
document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b && !document.getElementById('modalOverlay').contains(b)) setTimeout(() => b.blur(), 0);
}, true);

function isField(el) {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true;
  return el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'range'].includes(el.type);
}

window.addEventListener('keydown', e => {
  if (e.key === 'F1') { e.preventDefault(); if (!e.repeat) bridge.openManual(); return; }
  if (modalOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); closeModal(modalCancel); }
    return;
  }
  if (startOpen()) { startKeydown(e); return; }   // start screen: F1, Ctrl+O, Esc
  if (kostKeydown(e)) return;                 // mikostume-link.js: its window
  if (utilMenuOpen()) {
    setUtilMenu(false);                       // any key closes the menu
    if (e.key === 'Escape') { e.preventDefault(); return; }
  }
  const ctrl = e.ctrlKey || e.metaKey;
  if (importOpen()) { if (e.key === 'Escape') { e.preventDefault(); closeImport(); } return; }
  if (printOpen())  { if (e.key === 'Escape') { e.preventDefault(); closePrint(); } return; }
  if (groupsOpen()) { if (e.key === 'Escape') { e.preventDefault(); closeGroups(); } return; }
  if (conflictsKeydown(e)) return;            // conflicts.js: its two windows
  if (micsKeydown(e, ctrl)) return;           // mics.js: keys in the Mics view
  if (callsKeydown(e, ctrl)) return;          // calls.js: its windows, and keys in the Calls view

  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); addPerson(); return; }
  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); saveProd(e.shiftKey); return; }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openProdCmd(); return; }
  if (ctrl && e.key.toLowerCase() === 'n') { e.preventDefault(); newProdCmd(); return; }
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); searchEl.focus({ preventScroll: true }); searchEl.select(); return; }
  if (e.key === 'Escape' && e.target === searchEl && searchEl.value) { e.preventDefault(); searchEl.value = ''; renderList(); return; }
  if (isField(e.target)) return;

  // ↑ / ↓ step through the list
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && view === 'list' && mode === 'people') {
    const people = visiblePeople();
    if (!people.length) return;
    e.preventDefault();
    let i = people.findIndex(p => p.id === selectedId);
    i = i < 0 ? (e.key === 'ArrowDown' ? 0 : people.length - 1) : Math.max(0, Math.min(people.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    select(people[i].id, true);
  }
});

bridge.onCloseRequest(() => { if (!modalOpen() && !kostOpen()) exitCmd(); });

// ── Keep the layout pinned ────────────────────────────────────────────
// (see MiKue: a focused box inside an overflow-hidden frame can scroll it)
for (let el = document.getElementById('body'); el && el !== document.documentElement; el = el.parentElement) {
  el.addEventListener('scroll', () => { if (el.scrollLeft || el.scrollTop) { el.scrollLeft = 0; el.scrollTop = 0; } });
}
window.addEventListener('scroll', () => { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); });

// ── Start ─────────────────────────────────────────────────────────────
setView(view);
renderAll();
document.getElementById('btnSaveBar').addEventListener('click', () => saveProd(false));

// ── Start screen (2026.01 step 2: the same as MiStage and MiKostume) ──────
// Shown when MiKast opens, and for New. When MiKast opens it can't be
// closed: start a new production, open one, or pick a recent file.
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
  production: '<circle cx="15" cy="17" r="4.5"/><circle cx="33" cy="17" r="4.5"/><circle cx="24" cy="22" r="5" class="f"/><path d="M7 37 Q7 27 15 27 M41 37 Q41 27 33 27"/><path d="M14 42 Q14 31 24 31 Q34 31 34 42"/>',
  open: '<path d="M6 14 H19 L22 18 H42 V38 H6 Z" /><path d="M6 22 H42" />'
};
const START_KINDS = { production: 'Production' };
function startIcon(k) { return `<svg class="st-icon" viewBox="0 0 48 48" fill="none">${START_ICONS[k]}</svg>`; }
async function renderStart() {
  const tile = (k, title, text) => `<button class="st-tile" data-start="${k}">${startIcon(k)}<span class="st-t">${esc(title)}</span><span class="st-d">${esc(text)}</span></button>`;
  startBody.innerHTML = `
    ${startCanClose ? '<button class="st-close" data-start="close" title="Back (Esc)">✕</button>' : ''}
    <div class="st-brand">M<span class="mi-brand-i">i</span>KAST</div>
    <div class="st-q">Start a production, or open one</div>
    <div class="st-tiles two">
      ${tile('production', 'New Production', 'Cast and company: the roster, rehearsal calls, conflicts and sign-in')}
      ${tile('open', 'Open File…', 'A production saved before (Ctrl+O)')}
    </div>
    <div class="st-recent" id="stRecent"></div>
    <div class="st-foot"><button class="mi-btn help-btn" data-start="manual" title="User Manual (F1)">?</button><div class="tb-fill"></div><button class="mi-btn mi-btn-exit" data-start="exit">Exit</button></div>`;
  let list = [];
  try { list = (await bridge.recents()) || []; } catch (_) {}
  const box = document.getElementById('stRecent');
  if (!box || !startOpen()) return;
  box.innerHTML = list.length ? `<div class="mi-label">Recent</div>` + list.map(r => `
      <button class="st-rec" data-recent="${esc(r.path)}" title="${esc(r.path)}">
        <span class="st-rec-name">${esc(r.name)}</span><span class="st-rec-kind">${esc(START_KINDS[r.kind] || '')}</span><span class="st-rec-path">${esc(r.folder || '')}</span></button>`).join('') : '';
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
  if (k === 'open') { openProdCmd(); return; }
  startNewProd();
});
// Keys while it is open: F1, Ctrl+O, and Esc (back, from New)
function startKeydown(e) {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'F1') { e.preventDefault(); if (!e.repeat) bridge.openManual(); return; }
  if (e.key === 'Escape') { e.preventDefault(); if (startCanClose) hideStart(); return; }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openProdCmd(); }
}
showStart(false);

