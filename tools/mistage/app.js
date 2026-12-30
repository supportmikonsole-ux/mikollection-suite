'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: the page. Ensemble model, Ensemble files, members list,
   member card, voice parts, member import, Utilities, modal, keys.
   Phase 1 of the scope (MiStage_Scope.md). Performances and setups are
   in setups.js, loaded after this file.
   Phase 7 (MiStage_Blocking_Scope.md): three kinds of file, chosen on the
   start screen: Choir (an Ensemble), Show Choir (a Show) and Dramatic (a
   Production). The blocking tree for the last two is in blocking.js.
   ════════════════════════════════════════════════════════════════════ */

const bridge = window.mistage;

// ── Kinds of file (Phase 7, Mike 2026-10-24) ──────────────────────────
// Chosen on the start screen and fixed for the life of the file (Choir and Show Choir files are
// both called Ensembles; Dramatic files are Productions). A file
// with no kind (everything saved before Phase 7) is a Choir file.
const KINDS = {
  choir:     { label: 'Choir',      file: 'Ensemble',   sub: 'Risers & Seating', levels: null },
  showchoir: { label: 'Show Choir', file: 'Ensemble',   sub: 'Show Choir',       levels: ['Song', 'Position', 'Beat'] },  // Mike, 2026-10-24: Ensemble, not Show; Position, not Measure
  dramatic:  { label: 'Dramatic',   file: 'Production', sub: 'Blocking',         levels: ['Act', 'Scene', 'Beat'] }
};
function okKind(k) { return Object.prototype.hasOwnProperty.call(KINDS, k) ? k : 'choir'; }
function kindInfo() { return KINDS[okKind(ens && ens.kind)]; }
function isBlocking() { return okKind(ens && ens.kind) !== 'choir'; }
function fileNoun() { return kindInfo().file; }                          // Ensemble / Show / Production
function untitledName(kind) { return 'Untitled ' + KINDS[okKind(kind)].file; }
// Dramatic files color their circles by billing instead of voice part (Blocking Scope, answer 14)
function partNoun()  { return ens && ens.kind === 'dramatic' ? 'Billing' : 'Voice part'; }
function partsNoun() { return ens && ens.kind === 'dramatic' ? 'Billing' : 'Voice Parts'; }
const BILLING_PRESET = [
  { name: 'Principal',  color: '#d93a3f' },
  { name: 'Supporting', color: '#2f6fd0' },
  { name: 'Chorus',     color: '#2f9e5b' }
];
function partPreset(kind) { return okKind(kind) === 'dramatic' ? BILLING_PRESET : PART_PRESET; }

// ── State ─────────────────────────────────────────────────────────────
let ens        = newEns();
let ensPath    = null;
let dirty      = false;
let selectedId = null;          // member card
let partSel    = '*';           // '*' = all parts, '' = no part, else a part id
let showInactive = false;
let mode       = 'members';     // 'members' | 'setups'
let labelInfo  = { labels: {}, needsLabel: new Set(), clash: new Set() };

const MODE_KEY = 'mistage.mode';
try { if (localStorage.getItem(MODE_KEY) === 'setups') mode = 'setups'; } catch (_) {}

// Icon size per member, on the member card (Mike, 2026-10-23; renamed from
// Age group 2026-10-24). It sets the circle's size, drawn to scale on the
// risers: Small 12" / Medium 18" / Large 21". The ids stay child/teen/adult
// so files saved before the rename open unchanged.
const AGE_GROUPS = [
  { id: 'child', label: 'Small',  inches: 12 },
  { id: 'teen',  label: 'Medium', inches: 18 },
  { id: 'adult', label: 'Large',  inches: 21 }
];
const DEFAULT_AGE = 'teen';                 // Medium (Mike, 2026-10-24)
const AGE_MAX_IN = 21;
function okAge(a) { return AGE_GROUPS.some(g => g.id === a); }
function ageOf(m) { return AGE_GROUPS.find(g => g.id === m.age) || AGE_GROUPS[1]; }
// On-screen size for lists and the tray: in proportion to the real circle (Large = largePx)
function agePx(m, largePx) { return Math.round(largePx * ageOf(m).inches / AGE_MAX_IN); }

// ── Model ─────────────────────────────────────────────────────────────
function uid() { return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

function presetParts(kind) { return partPreset(kind).map(p => ({ id: uid(), name: p.name, color: p.color })); }

function newEns(kind) {
  kind = okKind(kind);
  const e = {
    format: 'mistage', version: 1, id: uid(), kind, name: untitledName(kind),
    parts: presetParts(kind),
    mikastLinks: [],                       // mikast.js: [{id, path, prodId, prodName, groupId, groupName, savedAt, lastSync}]
    mikastLeftOut: [],                     // 'prodId:personId' of MiKast people deleted here
    members: [],
    performances: [],
    tags: []                                  // old Group/Ensemble suggestions; kept in the file, no longer shown
  };
  if (kind !== 'choir') {
    e.acts = [];                               // blocking.js: Songs or Acts › Measures or Scenes › Beats
    if (kind === 'showchoir') e.platforms = normalizePlatforms(null);   // platforms.js: the 4 × 4 set (Phase 9)
    e.stage = normalizeStage(null, kind, e.platforms);      // floor.js: the stage, wings and number line
    e.playback = normalizePlayback(null, kind);             // play.js (Phase 11)
  }
  return e;
}

function str(v) { return v == null ? '' : String(v); }

function normalizeMember(raw, partIds) {
  const part = str(raw && raw.part);
  return {
    id: str(raw && raw.id) || uid(),
    first: str(raw && raw.first), last: str(raw && raw.last),
    label: str(raw && raw.label).trim(),
    role: str(raw && raw.role).trim(),                 // Dramatic: the role or track (Phase 10); '' = none
    part: partIds.has(part) ? part : '',
    age: okAge(raw && raw.age) ? raw.age : DEFAULT_AGE,
    notes: str(raw && raw.notes),
    active: !(raw && raw.active === false),
    source: raw && raw.source === 'mikast' && raw.mikastId ? 'mikast' : 'manual',
    // MiKast link (mikast.js). mikastFlag: '' | 'inactive' | 'notInGroup' | 'removed'
    mikastId: raw && raw.source === 'mikast' && raw.mikastId ? str(raw.mikastId) : null,
    mikastProd: raw && raw.source === 'mikast' && raw.mikastId ? str(raw.mikastProd) : '',
    mikastLinks: raw && raw.source === 'mikast' && Array.isArray(raw.mikastLinks) ? raw.mikastLinks.map(String) : [],
    mikastSection: raw && raw.source === 'mikast' ? str(raw.mikastSection) : '',
    mikastRole: raw && raw.source === 'mikast' ? str(raw.mikastRole) : '',            // Dramatic (Phase 10): MiKast's role / track
    mikastBilling: raw && raw.source === 'mikast' ? str(raw.mikastBilling) : '',      // and billing, as last read
    roleManual: !!(raw && raw.roleManual),           // role typed here over MiKast's: a re-sync never changes it
    mikastFlag: raw && raw.source === 'mikast' && ['inactive', 'notInGroup', 'removed'].includes(raw.mikastFlag) ? raw.mikastFlag : '',
    partManual: !!(raw && raw.partManual),           // part set by hand in MiStage: a re-sync never changes it
    // Height in inches for Height Order (Phase 14, arrange.js): typed here, or read from MiKast's Height box
    height: raw && isFinite(raw.height) && +raw.height >= 24 && +raw.height <= 96 ? +raw.height : null,
    mikastHeight: raw && raw.source === 'mikast' && isFinite(raw.mikastHeight) && +raw.mikastHeight >= 24 && +raw.mikastHeight <= 96 ? +raw.mikastHeight : null,
    mikastHeightRaw: raw && raw.source === 'mikast' ? str(raw.mikastHeightRaw) : '',    // MiKast's text, as last read
    added: str(raw && raw.added) || new Date().toISOString()
  };
}

function normalizeEns(raw) {
  const seenPart = new Set();
  let parts = (Array.isArray(raw.parts) ? raw.parts : [])
    .filter(p => p && typeof p === 'object')
    .map(p => ({ id: str(p.id) || uid(), name: str(p.name).trim() || 'Part', color: normHex(p.color) || NO_PART_COLOR }))
    .filter(p => { if (seenPart.has(p.id)) return false; seenPart.add(p.id); return true; });
  const kind = okKind(raw.kind);
  if (!Array.isArray(raw.parts)) parts = presetParts(kind);
  const partIds = new Set(parts.map(p => p.id));
  const seenMem = new Set();
  const members = (Array.isArray(raw.members) ? raw.members : [])
    .filter(m => m && typeof m === 'object')
    .map(m => normalizeMember(m, partIds))
    .filter(m => { if (seenMem.has(m.id)) m.id = uid(); seenMem.add(m.id); return true; });
  const tags = [...new Set((Array.isArray(raw.tags) ? raw.tags : ['Song', 'Scene', 'Seating']).map(t => str(t).trim()).filter(Boolean))];
  const out = {
    format: 'mistage', version: 1, id: str(raw.id) || uid(), kind,
    name: str(raw.name) || untitledName(kind),
    parts,
    mikastLinks: normalizeLinks(raw.mikastLinks),                                      // mikast.js
    mikastLeftOut: [...new Set((Array.isArray(raw.mikastLeftOut) ? raw.mikastLeftOut : []).map(String))],
    members,
    performances: [],
    tags
  };
  out.performances = normalizePerformances(raw.performances, out);     // setups.js
  const aa = typeof arNormalize === 'function' ? arNormalize(raw.autoArrange) : undefined;   // arrange.js: Auto-Arrange's last settings
  if (aa) out.autoArrange = aa;
  if (kind !== 'choir') {
    out.acts = normalizeActs(raw.acts, out);                         // blocking.js
    if (kind === 'showchoir') out.platforms = normalizePlatforms(raw.platforms);   // platforms.js (Phase 9)
    out.stage = normalizeStage(raw.stage, kind, out.platforms);      // floor.js: size, wings, number line
    out.playback = normalizePlayback(raw.playback, kind);            // play.js: Hold / Move / range (Phase 11)
    out.blockShare = normalizeBlockShare(raw.blockShare);            // bprint.js: share PDFs and links (Phase 13)
  }
  return out;
}

function memberById(id) { return ens.members.find(m => m.id === id) || null; }
function partById(id)   { return ens.parts.find(p => p.id === id) || null; }
function partName(id)   { const p = partById(id); return p ? p.name : ''; }
function partColor(id)  { const p = partById(id); return p ? p.color : NO_PART_COLOR; }
function membersInPart(pid) { return ens.members.filter(m => m.part === pid); }

// roles: a scene's Role in this scene overrides (Dramatic, Phase 10 step 5), while a beat of that scene
// is drawn; otherwise everyone's usual role. stage-io.js works the labels out.
let labelRoles = null;
function refreshLabels(roles) {
  labelRoles = ens.kind === 'dramatic' && roles && Object.keys(roles).length ? roles : null;
  const list = labelRoles ? ens.members.map(m => labelRoles[m.id] ? Object.assign({}, m, { role: labelRoles[m.id] }) : m) : ens.members;
  labelInfo = computeAllLabels(list, ens.kind);
}
// A member's role as drawn now: this scene's when it has one, otherwise their usual role
function roleOf(m) { return labelRoles && labelRoles[m.id] ? labelRoles[m.id] : roleText(m); }
// The label a member would get with nothing typed (the card's placeholder)
function autoLabel(m) { return computeAllLabels(ens.members.map(x => x.id === m.id ? Object.assign({}, x, { label: '' }) : x), ens.kind).labels[m.id] || ''; }
// Hover words: "Bonnie: Petrina Bromley" in Dramatic files
function hoverName(m) { const r = ens.kind === 'dramatic' ? roleOf(m) : ''; return r ? `${r}: ${fullName(m) || '(no name)'}` : (fullName(m) || '(no name)'); }
function labelOf(m) { return labelInfo.labels[m.id] || baseInitials(m); }

// A performer circle as HTML: part color, thin dark outline, black or white initials
function circleHtml(m, px, partOverride) {
  const color = partColor(partOverride != null ? partOverride : m.part);
  const lab = labelOf(m);
  const fs = Math.round(px * (lab.length > 2 ? 0.36 : 0.42));
  return `<span class="circ" style="width:${px}px;height:${px}px;background:${color};color:${labelInk(color)};font-size:${fs}px" title="${esc(hoverName(m))}">${esc(lab)}</span>`;
}

// ── Dirty / header ────────────────────────────────────────────────────
function markDirty() {
  if (!dirty) { dirty = true; renderHeader(); }
}

function renderHeader() {
  const nameEl = document.getElementById('ensName');
  nameEl.textContent = ens.name || untitledName(ens.kind);
  nameEl.title = ensPath || 'Not saved yet';
  const st = document.getElementById('fileStatus');
  st.textContent = !ensPath ? 'unsaved' : dirty ? 'unsaved changes' : 'saved';
  st.className = 'mi-file-status' + (ensPath && !dirty ? ' ok' : dirty ? ' warn' : '');
  document.getElementById('btnExit').classList.toggle('dirty', dirty);
  bridge.setTitle(`MiStage · ${ens.name || untitledName(ens.kind)}${dirty ? ' *' : ''}`);
  renderKindUi();
}

// Labels that follow the kind of file (Phase 7)
function renderKindUi() {
  const K = kindInfo(), blk = isBlocking();
  const setText = (id, t) => { const el = document.getElementById(id); if (el && el.textContent !== t) el.textContent = t; };
  setText('fileLabel', K.file);
  setText('brandSub', K.sub);
  setText('btnModeSetups', blk ? 'Blocking' : 'Stage Plots');
  document.getElementById('btnModeSetups').title = blk ? `${K.levels[0]}s, ${K.levels[1].toLowerCase()}s and beats` : 'Performances and their stage plots';
  document.getElementById('btnNew').title = 'New: Choir, Show Choir or Dramatic (Ctrl+N)';
  document.getElementById('btnOpen').title = 'Open a MiStage file (Ctrl+O)';
  setText('miPartsText', partsNoun() + '…');
  const mv = document.getElementById('miVideo'); if (mv) mv.hidden = !isBlocking();     // video.js (Phase 12)
  // Printing and sharing blocking come in Phase 13
  ['miPrint', 'miShare'].forEach(id => { const el = document.getElementById(id); if (el) el.disabled = false; });   // blocking prints and shares too (bprint.js, Phase 13)
  if (typeof setupsKindUi === 'function') setupsKindUi();                // setups.js: the toolbar and the list heading
  if (typeof attMenuUi === 'function') attMenuUi();                      // attend.js: Attendance Grid… with a MiKast link
  if (typeof khMenuUi === 'function') khMenuUi();                        // khoral.js: Choir files only
}

// ── Mode: Members | Setups ────────────────────────────────────────────
function setMode(m) {
  mode = m === 'setups' ? 'setups' : 'members';
  try { localStorage.setItem(MODE_KEY, mode); } catch (_) {}
  document.getElementById('consoleInner').classList.toggle('mode-setups', mode === 'setups');
  document.getElementById('btnModeMembers').classList.toggle('on', mode === 'members');
  document.getElementById('btnModeSetups').classList.toggle('on', mode === 'setups');
  if (mode === 'setups') renderSetups(); else renderMembers();
}

// ── Members list ──────────────────────────────────────────────────────
const listEl   = document.getElementById('memberList');
const cardEl   = document.getElementById('memberCard');
const searchEl = document.getElementById('search');

function matchesSearch(m, q) {
  if (!q) return true;
  const hay = [m.first, m.last, labelOf(m), partName(m.part), m.role, m.notes].join(' ').toLowerCase();
  return q.split(/\s+/).every(w => hay.includes(w));
}

// Members sorted by part (in the parts order), then last name
function partOrder(pid) { const i = ens.parts.findIndex(p => p.id === pid); return i < 0 ? 9999 : i; }
function byPartThenName(a, b) {
  return partOrder(a.part) - partOrder(b.part) || sortName(a).localeCompare(sortName(b)) || a.added.localeCompare(b.added);
}

// ── Sorting: only when a column heading is clicked (Mike, 2026-11-02; as MiKostume) ──
// The list never sorts itself while members are edited. Clicking a heading sorts by that column
// (again: the other way round). Opening a file, importing and MiKast changes sort by the current
// column once; members added since show at the bottom until the next sort. The member being edited
// stays in the list even if a filter or search would hide them. Remembered per kind of file.
const SORT_KEY = 'mistage.sort.';
let sortBy = { key: 'part', dir: 1 };
let listOrder = [];                     // member ids in sorted order
let stickyId = null;
function sortCols() {
  const dram = ens.kind === 'dramatic';
  return [{ label: 'Name', key: 'name' }, { label: dram ? 'Billing' : 'Part', key: 'part' }, { label: 'Label', key: 'label' },
    { label: dram ? 'Role' : 'Notes', key: 'notes' }, { label: 'From', key: 'from' }];
}
function loadSort() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(SORT_KEY + (ens.kind || 'choir')) || 'null'); } catch (_) {}
  sortBy = s && sortCols().some(c => c.key === s.key) ? { key: s.key, dir: s.dir === -1 ? -1 : 1 } : { key: 'part', dir: 1 };
}
function saveSort() { try { localStorage.setItem(SORT_KEY + (ens.kind || 'choir'), JSON.stringify(sortBy)); } catch (_) {} }
// [blank?, value]: blanks always go last, either way round
function sortValue(m, key) {
  switch (key) {
    case 'part':  return m.part && partById(m.part) ? [0, String(partOrder(m.part)).padStart(5, '0')] : [1, ''];
    case 'label': { const l = labelOf(m); return l ? [0, l.toLowerCase()] : [1, '']; }
    case 'notes': { const t = String(ens.kind === 'dramatic' ? m.role : m.notes || '').trim().toLowerCase(); return t ? [0, t] : [1, '']; }
    case 'from':  return [0, m.source === 'mikast' ? '0' : '1'];
    default:      return [(m.first || m.last) ? 0 : 1, sortName(m)];
  }
}
function sortCompare(a, b) {
  const va = sortValue(a, sortBy.key), vb = sortValue(b, sortBy.key);
  if (va[0] !== vb[0]) return va[0] - vb[0];
  const c = va[1].localeCompare(vb[1], undefined, { numeric: true }) * sortBy.dir;
  return c || byPartThenName(a, b);
}
function resortList() { listOrder = ens.members.slice().sort(sortCompare).map(m => m.id); }
function sortByColumn(key) {
  if (!key) return;
  sortBy = sortBy.key === key ? { key, dir: -sortBy.dir } : { key, dir: 1 };
  saveSort();
  stickyId = null;
  resortList();
  renderMemberList();
  const row = listEl.querySelector(`.p-row[data-id="${CSS.escape(selectedId || '')}"]`);
  if (row) row.scrollIntoView({ block: 'nearest' });
}
function renderMembersHead() {
  document.getElementById('membersHead').innerHTML = '<span></span>' + sortCols().map(c =>
    `<button class="sort-h${sortBy.key === c.key ? ' on' : ''}" data-sort="${c.key}" title="Sort by ${esc(c.label.toLowerCase())}${sortBy.key === c.key ? ' (click again to reverse)' : ''}">${esc(c.label)}<span class="sort-arrow">${sortBy.key === c.key ? (sortBy.dir === 1 ? '▲' : '▼') : ''}</span></button>`).join('');
}

function visibleMembers() {
  const q = searchEl.value.trim().toLowerCase();
  const at = new Map(listOrder.map((id, i) => [id, i]));
  const pos = m => at.has(m.id) ? at.get(m.id) : Infinity;
  return ens.members
    .filter(m => m.id === stickyId || ((showInactive || m.active) && (partSel === '*' || m.part === partSel) && matchesSearch(m, q)))
    .sort((a, b) => (pos(a) - pos(b)) || a.added.localeCompare(b.added));
}

function renderMemberList() {
  renderMembersHead();
  const list = visibleMembers();
  const total = ens.members.filter(m => m.active).length;
  document.getElementById('memberCount').textContent =
    list.length === total || (partSel === '*' && !searchEl.value.trim() && !showInactive)
      ? `${total} ${total === 1 ? 'member' : 'members'}`
      : `${list.length} of ${total} shown`;

  if (!ens.members.length) {
    listEl.innerHTML = `<div class="p-empty">No members in this ${fileNoun()} yet.<br>Add them one at a time, or import a list from a spreadsheet.
      <div><button class="mi-btn mi-btn-go" data-act="add">+ Member</button> <button class="mi-btn" data-act="import">Import Members…</button></div></div>`;
    return;
  }
  if (!list.length) { listEl.innerHTML = `<div class="p-empty">No one matches.</div>`; return; }
  listEl.innerHTML = list.map(m => {
    const warn = labelInfo.needsLabel.has(m.id) || labelInfo.clash.has(m.id);
    return `
    <div class="p-row${m.id === selectedId ? ' sel' : ''}${m.active ? '' : ' inactive'}" data-id="${esc(m.id)}">
      <div class="p-circ">${circleHtml(m, 32)}</div>
      <div class="p-name">${esc(fullName(m) || '(no name)')}${m.active ? '' : '<span class="p-left">inactive</span>'}</div>
      <div class="p-cell">${m.part ? `<span class="swatch" style="background:${partColor(m.part)}"></span>${esc(partName(m.part))}` : '<span class="p-none">—</span>'}</div>
      <div class="p-cell mono${warn ? ' warn' : ''}" title="${warn ? 'Another member has this label. Type a label on the card.' : ''}">${esc(labelOf(m))}${warn ? ' ⚠' : ''}</div>
      ${ens.kind === 'dramatic' ? `<div class="p-cell" title="${esc(m.role)}">${esc(m.role)}</div>` : `<div class="p-cell" title="${esc(m.notes)}">${esc(m.notes)}</div>`}
      <div class="p-cell dim${m.mikastFlag ? ' warn' : ''}" title="${esc(m.mikastFlag ? mikastFlagText(m.mikastFlag) : '')}">${m.source === 'mikast' ? 'MiKast' + (m.mikastFlag ? ' ⚠' : '') : 'Typed'}</div>
    </div>`;
  }).join('');
}

function renderPartFilter() {
  const sel = document.getElementById('partFilter');
  if (partSel !== '*' && partSel !== '' && !partById(partSel)) partSel = '*';
  const n = pid => ens.members.filter(m => m.active && m.part === pid).length;
  const bill = ens.kind === 'dramatic';
  sel.innerHTML = `<option value="*">${bill ? 'All billing' : 'All parts'}</option>` +
    ens.parts.map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${n(p.id)})</option>`).join('') +
    `<option value="">${bill ? 'No billing' : 'No part'} (${n('')})</option>`;
  sel.title = bill ? 'Show one billing' : 'Show one voice part';
  const lab = document.getElementById('partFilterLabel');
  if (lab) lab.textContent = bill ? 'Billing' : 'Part';
  sel.value = partSel;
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

function renderMembers() {
  refreshLabels();
  renderPartFilter();
  renderMemberList();
  renderCard();
}

function renderAll() {
  refreshLabels();
  renderHeader();
  renderPartFilter();
  renderMemberList();
  renderCard();
  if (typeof renderSetups === 'function') renderSetups();       // setups.js
}

// ── Member card ───────────────────────────────────────────────────────
function partChips(m) {
  return ens.parts.map(p => `<button class="chip part-chip${m.part === p.id ? ' on' : ''}" data-part="${esc(p.id)}">
      <span class="swatch" style="background:${p.color}"></span>${esc(p.name)}</button>`).join('') +
    `<button class="chip part-chip${m.part ? '' : ' on'}" data-part=""><span class="swatch" style="background:${NO_PART_COLOR}"></span>None</button>` +
    `<button class="chip manage" data-act="parts">${partsNoun()}…</button>`;
}

function labelNote(m) {
  const role = ens.kind === 'dramatic' && roleText(m);
  if (role && labelInfo.needsLabel.has(m.id)) return `<div class="f-warn">No automatic label can tell this role from another member's. Type a label for one of them (up to 5 letters).</div>`;
  if (labelInfo.needsLabel.has(m.id)) return `<div class="f-warn">Three letters can't tell this member apart from another one with a similar or the same name. Type a label for one of them (up to 5 letters, e.g. JohQ or a nickname).</div>`;
  if (labelInfo.clash.has(m.id)) return `<div class="f-warn">Another member has this label too. Change one of them.</div>`;
  if (m.label) return `<div class="f-hint">Typed label. Clear the box to go back to the automatic one.</div>`;
  if (role) return `<div class="f-hint">Automatic, from the role: two letters for one word (Oz), initials for several (HH), B/A for a track of two roles, a number when several share a role (S1, S2).</div>`;
  return ens.kind === 'dramatic' ? `<div class="f-hint">Automatic: their own initials until they have a role.</div>`
    : `<div class="f-hint">Automatic. Members who share initials each get three letters (JaQ, JoQ).</div>`;
}

function renderCard() {
  const m = memberById(selectedId);
  if (!m) {
    // The text is wrapped so the card's flex centring doesn't split it into columns
    cardEl.innerHTML = `<div class="card-empty"><div>${ens.members.length
      ? 'Click a name to see and change their details.'
      : 'Add the first member with <b>+ Member</b>, or use <b>Utilities ▸ Import Members…</b>'}</div></div>`;
    cardEl.dataset.id = '';
    return;
  }
  cardEl.dataset.id = m.id;
  const auto = autoLabel(m);
  const drama = ens.kind === 'dramatic';
  cardEl.innerHTML = `
    <div class="card-top">
      <div class="card-circ" id="cardCirc">${circleHtml(m, agePx(m, 84))}</div>
      <div class="card-id">
        <div class="card-name" id="cardName">${esc(fullName(m) || '(no name)')}</div>
        <div class="card-role" id="cardPart">${esc(cardPartText(m))}</div>
        <div class="card-meta">${m.source === 'mikast' ? 'From MiKast' : 'Typed in'} · added ${esc(new Date(m.added).toLocaleDateString())}</div>
      </div>
    </div>
    ${typeof mikastCardHtml === 'function' ? mikastCardHtml(m) : ''}

    <div class="f-row"><span class="mi-label">First name</span><input class="mi-input" data-f="first" value="${esc(m.first)}" spellcheck="false"${m.source === 'mikast' ? ' readonly title="Names come from MiKast: change them there, then re-sync"' : ''}></div>
    <div class="f-row"><span class="mi-label">Last name</span><input class="mi-input" data-f="last" value="${esc(m.last)}" spellcheck="false"${m.source === 'mikast' ? ' readonly title="Names come from MiKast: change them there, then re-sync"' : ''}></div>
    ${drama ? `<div class="f-row"><span class="mi-label">Role / track</span><input class="mi-input" data-f="role" value="${esc(m.role)}" placeholder="e.g. Harold Hill, Beverley / Annette" spellcheck="false" title="The circle shows the role's initials. Two roles in one track: separate them with /"></div>
    ${typeof mikastRoleNote === 'function' && m.source === 'mikast' ? `<div class="f-row"><span></span><div id="roleNote">${mikastRoleNote(m)}</div></div>` : ''}` : ''}
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">${partNoun()}</span>
      <div><div class="chips" id="cardParts">${partChips(m)}</div>
      <div id="partNote">${typeof mikastPartNote === 'function' ? mikastPartNote(m) : ''}</div></div></div>
    <div class="f-row"><span class="mi-label">Icon size</span>
      <div class="seg" role="group" aria-label="Icon size">${AGE_GROUPS.map(g => `<button class="mi-btn seg-btn age-btn${m.age === g.id ? ' on' : ''}" data-age="${g.id}" title="Sets the size of ${esc(m.first || 'their')}${m.first ? '’s' : ''} circle on the risers">${esc(g.label)}</button>`).join('')}</div></div>
    ${typeof arHeightRowHtml === 'function' ? arHeightRowHtml(m) : ''}
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Circle label</span>
      <div><input class="mi-input label-in" data-f="label" value="${esc(m.label)}" placeholder="${esc(auto || '')}" maxlength="5" spellcheck="false">
      <div id="labelNote">${labelNote(m)}</div></div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-f="notes" rows="3" placeholder="Hearing, needs an aisle seat, anything that matters for placement">${esc(m.notes)}</textarea></div>
    <div class="f-row"><span class="mi-label">Status</span>
      <label class="f-check"><input type="checkbox" data-f="active" ${m.active ? 'checked' : ''}> Active in this ${fileNoun()}</label></div>

    <div class="card-foot">
      <span class="card-meta">${placementCountText(m)}</span>
      <button class="mi-btn mi-btn-stop" data-act="delete">Delete Member</button>
    </div>`;
}

// Under the name on the card: the part, or in Dramatic files role · billing
function cardPartText(m) {
  const p = partName(m.part) || 'No ' + partNoun().toLowerCase();
  return ens.kind === 'dramatic' && roleText(m) ? `${roleText(m)} · ${p}` : p;
}

function placementCountText(m) {
  const n = typeof setupsUsingMember === 'function' ? setupsUsingMember(m.id).length : 0;   // setups.js
  const w = ens.kind === 'showchoir' ? 'position or chart' : isBlocking() ? 'beat' : 'stage plot';
  return n ? `Placed in ${n} ${w}${n === 1 ? '' : 's'}` : `Not placed in any ${w}`;
}

// After a name, label or part change: labels can change for others too
function afterMemberChange(m) {
  refreshLabels();
  const circ = document.getElementById('cardCirc');
  if (circ) circ.innerHTML = circleHtml(m, agePx(m, 84));
  const note = document.getElementById('labelNote');
  if (note) note.innerHTML = labelNote(m);
  queueListRender();
}

cardEl.addEventListener('input', e => {
  const el = e.target;
  const f = el.dataset && el.dataset.f;
  const m = memberById(cardEl.dataset.id);
  if (!f || !m) return;
  stickyId = m.id;                                     // stays in the list while edited
  if (f === 'active') { m.active = !!el.checked; markDirty(); renderPartFilter(); renderMemberList(); return; }
  m[f] = f === 'label' ? el.value.trim() : el.value;
  markDirty();
  if (f === 'role' && m.source === 'mikast') {        // typed over MiKast's role: a re-sync leaves it (mikast.js)
    m.roleManual = m.role.trim() !== m.mikastRole;
    const rn = document.getElementById('roleNote');
    if (rn && typeof mikastRoleNote === 'function') rn.innerHTML = mikastRoleNote(m);
  }
  if (f === 'first' || f === 'last' || f === 'role') {
    document.getElementById('cardName').textContent = fullName(m) || '(no name)';
    document.getElementById('cardPart').textContent = cardPartText(m);
    const lab = cardEl.querySelector('[data-f="label"]');
    if (lab) lab.placeholder = autoLabel(m);
  }
  if (f === 'first' || f === 'last' || f === 'label' || f === 'role') afterMemberChange(m);
  else queueListRender();
});
cardEl.addEventListener('change', e => {
  const el = e.target;
  if (!el.dataset || !el.dataset.f || el.type === 'checkbox') return;
  const m = memberById(cardEl.dataset.id);
  if (!m || typeof m[el.dataset.f] !== 'string') return;
  stickyId = m.id;
  m[el.dataset.f] = el.value.trim();
  if (el.value !== m[el.dataset.f]) el.value = m[el.dataset.f];
  afterMemberChange(m);
});

let listQueued = false;
function queueListRender() {
  if (listQueued) return;
  listQueued = true;
  requestAnimationFrame(() => { listQueued = false; renderMemberList(); });
}

cardEl.addEventListener('click', async e => {
  const m = memberById(cardEl.dataset.id);
  if (!m) return;
  if (e.target.closest('[data-group], [data-part]')) stickyId = m.id;   // a chip changed: they stay in the list
  const chip = e.target.closest('[data-part]');
  if (chip) {
    m.part = chip.dataset.part;
    m.partManual = true;                       // a re-sync from MiKast won't change it now
    const pn = document.getElementById('partNote');
    if (pn && typeof mikastPartNote === 'function') pn.innerHTML = mikastPartNote(m);
    cardEl.querySelectorAll('[data-part]').forEach(c => c.classList.toggle('on', c.dataset.part === m.part));
    document.getElementById('cardPart').textContent = cardPartText(m);
    markDirty();
    afterMemberChange(m);
    renderPartFilter();
    return;
  }
  const ageBtn = e.target.closest('[data-age]');
  if (ageBtn) {
    if (m.age === ageBtn.dataset.age) return;
    m.age = ageBtn.dataset.age;
    cardEl.querySelectorAll('[data-age]').forEach(x => x.classList.toggle('on', x.dataset.age === m.age));
    markDirty();
    afterMemberChange(m);
    return;
  }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  if (b.dataset.act === 'parts') openParts();
  else if (b.dataset.act === 'delete') deleteMember(m);
  else if (b.dataset.act.startsWith('mk-')) mikastCardAct(b.dataset.act, m);     // mikast.js
});

// A new member starts at Medium (Mike, 2026-10-24)
function commonAge() { return DEFAULT_AGE; }

function addMember() {
  if (mode !== 'members') setMode('members');
  // Dramatic: a new member starts as Chorus (as from MiKast and Import with no billing)
  const chorus = ens.kind === 'dramatic' ? ens.parts.find(p => p.name.toLowerCase() === 'chorus') : null;
  const m = normalizeMember({ id: uid(), part: partSel !== '*' ? partSel : chorus ? chorus.id : '', age: commonAge() }, new Set(ens.parts.map(p => p.id)));
  ens.members.push(m);
  markDirty();
  if (searchEl.value) searchEl.value = '';
  refreshLabels();
  renderPartFilter();
  renderMemberList();
  select(m.id, true);
  const first = cardEl.querySelector('[data-f="first"]');
  if (first) first.focus({ preventScroll: true });
}

async function deleteMember(m) {
  const n = setupsUsingMember(m.id).length;
  const ok = await ask(`Delete ${fullName(m) || 'this member'}?`,
    (n ? `They are taken off ${n} ${isBlocking() ? 'beat' : 'stage plot'}${n === 1 ? '' : 's'} as well. ` : '') +
    (m.source === 'mikast' ? 'They come from MiKast, so re-syncs will leave them out from now on (Ensemble settings can bring them back). ' : '') +
    `To keep them on record, untick "Active in this ${fileNoun()}" instead.`, [
    { label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const vis = visibleMembers();
  const i = vis.findIndex(x => x.id === m.id);
  ens.members = ens.members.filter(x => x.id !== m.id);
  setupsForgetMember(m.id);                  // setups.js
  if (m.source === 'mikast') { const k = m.mikastProd + ':' + m.mikastId; if (!ens.mikastLeftOut.includes(k)) ens.mikastLeftOut.push(k); }
  markDirty();
  const next = vis[i + 1] || vis[i - 1] || null;
  selectedId = next ? next.id : null;
  renderMembers();
}

// ── List interaction ──────────────────────────────────────────────────
listEl.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b) { if (b.dataset.act === 'add') addMember(); else if (b.dataset.act === 'import') openImport(); return; }
  const row = e.target.closest('.p-row');
  if (row) select(row.dataset.id);
});

// ── Voice Parts window ────────────────────────────────────────────────
const partsOverlay = document.getElementById('partsOverlay');
const partsBody = document.getElementById('partsBody');
function partsOpen() { return partsOverlay.classList.contains('open'); }

function openParts() {
  renderParts();
  partsOverlay.classList.add('open');
}
function closeParts() {
  partsOverlay.classList.remove('open');
  renderAll();
}

function nextPartColor() {
  const used = new Set(ens.parts.map(p => p.color));
  return PART_EXTRA_COLORS.find(c => !used.has(c)) || PART_EXTRA_COLORS[ens.parts.length % PART_EXTRA_COLORS.length];
}

function renderParts(focusId) {
  const missing = partPreset(ens.kind).filter(pp => !ens.parts.some(p => p.name.toLowerCase() === pp.name.toLowerCase()));
  const bill = ens.kind === 'dramatic';
  partsBody.innerHTML = `
    <div class="modal-title">${partsNoun()}</div>
    <div class="modal-sub">${bill ? 'The billings (Principal, Supporting, Chorus…) and their circle colors' : 'The parts and their circle colors'}, for this ${fileNoun()}. Circles use black or white ${bill ? 'labels' : 'initials'}, whichever reads better on the color.</div>
    <div class="g-list mi-scroll">${ens.parts.length ? ens.parts.map((p, i) => `
      <div class="g-row part-row" data-pid="${esc(p.id)}">
        <input type="color" class="color-in" data-g="color" value="${esc(p.color)}" title="Circle color">
        <input class="mi-input" data-g="name" value="${esc(p.name)}" spellcheck="false" maxlength="24">
        <span class="g-count">${membersInPart(p.id).length} ${membersInPart(p.id).length === 1 ? 'member' : 'members'}</span>
        <button class="icon-btn" data-g="up" title="Move up"${i === 0 ? ' disabled' : ''}>▲</button>
        <button class="icon-btn del" data-g="del" title="Delete this ${bill ? 'billing' : 'part'}">✕</button>
      </div>`).join('') : '<div class="im-note">No parts yet.</div>'}</div>
    <div class="g-add"><input class="mi-input" id="pNew" placeholder="${bill ? 'New billing' : 'New part name'}" spellcheck="false" maxlength="24"><button class="mi-btn" id="pAdd">+ Add</button></div>
    ${missing.length ? `<div class="g-suggest"><span class="mi-label">Add:</span>${missing.map(s => `<button class="chip" data-sugg="${esc(s.name)}">${esc(s.name)}</button>`).join('')}</div>` : ''}
    <div class="modal-btns"><button class="mi-btn mi-btn-go" id="pClose">Close</button></div>`;
  if (focusId) {
    const inp = partsBody.querySelector(`.g-row[data-pid="${CSS.escape(focusId)}"] [data-g="name"]`);
    if (inp) { inp.focus({ preventScroll: true }); inp.select(); }
  }
}

// Returns the part with that name (case ignored), adding it if it's new
function addPart(name, color) {
  name = String(name || '').trim();
  if (!name) return null;
  const same = ens.parts.find(p => p.name.toLowerCase() === name.toLowerCase());
  if (same) return same;
  const preset = partPreset(ens.kind).find(p => p.name.toLowerCase() === name.toLowerCase());
  const p = { id: uid(), name, color: normHex(color) || (preset && !ens.parts.some(x => x.color === preset.color) ? preset.color : nextPartColor()) };
  ens.parts.push(p);
  markDirty();
  return p;
}

partsBody.addEventListener('input', e => {
  const row = e.target.closest('.g-row');
  if (!row) return;
  const p = partById(row.dataset.pid);
  if (!p) return;
  if (e.target.dataset.g === 'name') { p.name = e.target.value; markDirty(); }
  else if (e.target.dataset.g === 'color') { p.color = normHex(e.target.value) || p.color; markDirty(); }
});
partsBody.addEventListener('change', e => {
  const row = e.target.closest('.g-row');
  if (!row || e.target.dataset.g !== 'name') return;
  const p = partById(row.dataset.pid);
  if (p) { p.name = e.target.value.trim() || 'Part'; e.target.value = p.name; }
});
partsBody.addEventListener('click', async e => {
  if (e.target.id === 'pClose') { closeParts(); return; }
  if (e.target.id === 'pAdd') {
    const inp = document.getElementById('pNew');
    if (!inp.value.trim()) { inp.focus({ preventScroll: true }); return; }
    addPart(inp.value); renderParts();
    document.getElementById('pNew').focus({ preventScroll: true });
    return;
  }
  const s = e.target.closest('[data-sugg]');
  if (s) { addPart(s.dataset.sugg); renderParts(); return; }
  const b = e.target.closest('button[data-g]');
  if (!b) return;
  const pid = b.closest('.g-row').dataset.pid;
  const i = ens.parts.findIndex(p => p.id === pid);
  if (i < 0) return;
  if (b.dataset.g === 'up' && i > 0) {
    [ens.parts[i - 1], ens.parts[i]] = [ens.parts[i], ens.parts[i - 1]];
    markDirty(); renderParts();
  } else if (b.dataset.g === 'del') {
    const n = membersInPart(pid).length;
    const no = setupsUsingPart(pid);         // setups.js: setups where it is a one-setup color
    if (n || no) {
      const ok = await ask(`Delete the ${ens.kind === 'dramatic' ? 'billing' : 'part'} “${ens.parts[i].name}”?`,
        (n ? `${n} ${n === 1 ? 'member has' : 'members have'} it. They stay in the ${fileNoun()} with no ${ens.kind === 'dramatic' ? 'billing' : 'part'}. ` : '') +
        (no ? `${no} stage-plot-only color change${no === 1 ? '' : 's'} to this part ${no === 1 ? 'goes' : 'go'} too.` : ''), [
        { label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
      if (!ok) return;
    }
    ens.parts.splice(i, 1);
    ens.members.forEach(m => { if (m.part === pid) m.part = ''; });
    setupsForgetPart(pid);
    if (partSel === pid) partSel = '*';
    markDirty(); renderParts();
  }
});
partsBody.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.id === 'pNew') { e.preventDefault(); document.getElementById('pAdd').click(); }
  else if (e.key === 'Enter' && e.target.dataset && e.target.dataset.g === 'name') { e.preventDefault(); e.target.blur(); }
});

// ── Import Members window ─────────────────────────────────────────────
const importOverlay = document.getElementById('importOverlay');
const importBody = document.getElementById('importBody');
let imp = null;   // { source, rows, header, map: {field: colIndex|-1}, pasted }
function importOpen() { return importOverlay.classList.contains('open'); }

function openImport() {
  imp = { source: '', rows: [], header: false, map: {}, pasted: '', age: DEFAULT_AGE };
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
  IMPORT_FIELDS.forEach(f => { imp.map[f.key] = -1; });
  const cols = colCount();
  if (imp.header) {
    for (let c = 0; c < cols; c++) {
      const f = guessField(imp.rows[0][c]);
      if (f && imp.map[f] < 0) imp.map[f] = c;
    }
    if (imp.map.first >= 0 && imp.map.full >= 0) imp.map.full = -1;
  } else if (cols) {
    imp.map.full = 0;                       // no headings: the first column is the name
  }
}
function colCount() { return imp.rows.reduce((n, r) => Math.max(n, r.length), 0); }
function dataRows() { return imp.header ? imp.rows.slice(1) : imp.rows; }

// Dramatic: Lead → Principal, Featured → Supporting, Ensemble → Chorus (as MiKast reads them)
function billingWord(t) {
  const s = String(t || '').trim().toLowerCase();
  if (!s) return '';
  if (/^(principal|lead|leading|star)/.test(s)) return 'Principal';
  if (/^(supporting|support|featured|feature)/.test(s)) return 'Supporting';
  if (/^(chorus|ensemble|ens)/.test(s)) return 'Chorus';
  return String(t).trim();
}
// Which part a cell means: an existing part by name, a preset by alias ("Soprano 1" → S1), or a new part
function resolvePart(text) {
  const t = String(text || '').trim();
  if (!t) return { id: '', name: '', isNew: false };
  const byName = ens.parts.find(p => p.name.toLowerCase() === t.toLowerCase());
  if (byName) return { id: byName.id, name: byName.name, isNew: false };
  const alias = partAlias(t);
  const byAlias = alias && ens.parts.find(p => p.name.toLowerCase() === alias.toLowerCase());
  if (byAlias) return { id: byAlias.id, name: byAlias.name, isNew: false };
  return { id: '', name: alias || t, isNew: true };
}

function rowMember(r) {
  const get = k => (imp.map[k] >= 0 ? (r[imp.map[k]] || '').trim() : '');
  let first = get('first'), last = get('last');
  if (!first && !last && get('full')) ({ first, last } = splitFullName(get('full')));
  if (!first && !last) return null;
  const drama = ens.kind === 'dramatic';
  // Dramatic: a billing column reads Lead / Featured / Ensemble too, and no billing comes in as Chorus
  // (Blocking Scope §10, the same as from MiKast)
  return { first, last, role: drama ? get('role').replace(/\s+/g, ' ') : '', part: resolvePart(drama ? billingWord(get('part')) || 'Chorus' : get('part')), notes: get('notes') };
}
function nameKey(first, last) { return `${first.trim().toLowerCase()}|${last.trim().toLowerCase()}`; }

// Names already in the Ensemble are skipped. The same name twice in the
// list is kept (a choir can have two of the same name) and flagged.
function importPlan() {
  const have = new Set(ens.members.map(m => nameKey(m.first, m.last)));
  const seen = new Map();
  const plan = dataRows().map(r => {
    const m = rowMember(r);
    if (!m) return { m: null, why: 'no name', twice: false };
    const k = nameKey(m.first, m.last);
    if (have.has(k)) return { m, why: 'already a member', twice: false };
    seen.set(k, (seen.get(k) || 0) + 1);
    return { m, why: '', k };
  });
  plan.forEach(x => { x.twice = !!(x.k && seen.get(x.k) > 1); });
  return plan;
}

function renderImport() {
  const cols = colCount();
  const head = imp.header ? imp.rows[0] : [];
  const colName = c => (head[c] && head[c].trim()) ? head[c].trim() : `Column ${c + 1}`;
  const plan = cols ? importPlan() : [];
  const add = plan.filter(x => !x.why);
  const skip = plan.filter(x => x.why);
  const newParts = [...new Set(add.filter(x => x.m.part.isNew).map(x => x.m.part.name))];
  const twice = add.filter(x => x.twice).length;
  const mapSel = f => `<label title="${esc(f.hint || '')}"><span class="mi-label">${esc(f.label)}</span>
        <select class="mi-select" data-map="${f.key}"><option value="-1">—</option>${Array.from({ length: cols }, (_, c) =>
          `<option value="${c}"${imp.map[f.key] === c ? ' selected' : ''}>${esc(colName(c))}</option>`).join('')}</select></label>`;
  const drama = ens.kind === 'dramatic';
  const partCell = p => !p.name ? '' : p.isNew ? `${esc(p.name)} <span class="im-new">new ${drama ? 'billing' : 'part'}</span>`
    : `<span class="swatch" style="background:${partColor(p.id)}"></span>${esc(p.name)}`;
  importBody.innerHTML = `
    <div class="modal-title">Import Members</div>
    <div class="modal-sub">Choose a CSV file, or copy the cells in Excel or Google Sheets and paste them below. Names already in the Ensemble are skipped.</div>
    <div class="im-top">
      <button class="mi-btn" id="imFile">Choose CSV File…</button>
      <span class="im-note" style="margin:0">${imp.source ? esc(imp.source) + ` · ${dataRows().length} row${dataRows().length === 1 ? '' : 's'}` : 'or paste:'}</span>
      <div class="tb-fill"></div>
      ${cols ? `<label class="f-check"><input type="checkbox" id="imHeader" ${imp.header ? 'checked' : ''}> First row is column names</label>` : ''}
    </div>
    ${imp.source && imp.source !== 'Pasted text' ? '' : `<textarea class="mi-input im-paste mi-scroll" id="imPaste" spellcheck="false" placeholder="Paste the list here: one member per line, columns separated by tabs (from a spreadsheet) or commas.">${esc(imp.pasted || '')}</textarea>`}
    ${cols ? `
    <div class="im-map">${IMPORT_FIELDS.filter(f => f.key !== 'role' || drama).map(f => drama && f.key === 'part' ? Object.assign({}, f, { label: 'Billing', hint: 'Principal, Supporting, Chorus (or Lead, Featured, Ensemble); none = Chorus' }) : f).map(mapSel).join('')}
      <label title="Sets the size of their circles. It can be changed for anyone on their card afterwards."><span class="mi-label">Icon size</span>
        <select class="mi-select" id="imAge">${AGE_GROUPS.map(g => `<option value="${g.id}"${imp.age === g.id ? ' selected' : ''}>${esc(g.label)}</option>`).join('')}</select></label></div>
    <div class="im-prev-wrap mi-scroll"><table class="im-prev"><thead><tr><th></th><th>First name</th><th>Last name</th>${drama ? '<th>Role / track</th>' : ''}<th>${esc(partNoun())}</th><th>Notes</th></tr></thead><tbody>
      ${plan.slice(0, 300).map(x => `<tr class="${x.why ? 'skip' : ''}" title="${esc(x.why || (x.twice ? 'Same name twice: type a label for one of them afterwards' : ''))}">
        <td class="im-why">${x.why ? esc(x.why) : x.twice ? 'same name twice' : ''}</td>
        <td>${x.m ? esc(x.m.first) : ''}</td><td>${x.m ? esc(x.m.last) : ''}</td>
        ${drama ? `<td>${x.m ? esc(x.m.role) : ''}</td>` : ''}<td>${x.m ? partCell(x.m.part) : ''}</td><td>${x.m ? esc(x.m.notes) : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="im-note">${add.length} ${add.length === 1 ? 'member' : 'members'} will be added${skip.length ? ` · ${skip.length} skipped (crossed out)` : ''}${newParts.length ? ` · new part${newParts.length === 1 ? '' : 's'}: ${esc(newParts.join(', '))}` : ''}${twice ? ` · ${twice} share a name: type a label for them afterwards` : ''}.</div>`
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
  if (e.target.id === 'imAge') { imp.age = okAge(e.target.value) ? e.target.value : DEFAULT_AGE; return; }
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
  const before = ens.parts.length;
  const partIds = () => new Set(ens.parts.map(p => p.id));
  for (const { m } of plan) {
    let pid = m.part.id;
    if (!pid && m.part.isNew) { const p = addPart(m.part.name); pid = p ? p.id : ''; }
    ens.members.push(normalizeMember({ id: uid(), first: m.first, last: m.last, role: m.role, part: pid, age: imp.age, notes: m.notes, source: 'manual' }, partIds()));
  }
  const newParts = ens.parts.length - before;
  markDirty();
  resortList();                                        // an import sorts the list once
  closeImport();
  if (mode !== 'members') setMode('members'); else renderMembers();
  toast(`Imported ${plan.length} ${plan.length === 1 ? 'member' : 'members'}${newParts ? ` · ${newParts} new part${newParts === 1 ? '' : 's'}` : ''}`, 'ok');
}

// ── Export CSV ────────────────────────────────────────────────────────
async function exportCsv() {
  if (!ensPath) {
    const N = fileNoun();
    const ok = await ask(`Save the ${N} first?`, `The CSV goes into the ${N}’s reports folder, so the ${N} needs saving first.`,
      [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
    if (!ok || !(await saveEns(false))) return;
  }
  const list = ens.members.slice().sort(byPartThenName);
  let r;
  try { r = await bridge.reports.saveText(membersCsv(list, partName, labelOf, m => ageOf(m).label, ens.kind === 'dramatic'), ensPath, 'Members.csv'); }
  catch (err) { r = { error: cleanErr(err) }; }
  if (r.error) { toast(r.error, 'err'); return; }
  const ans = await ask('Saved Members.csv', r.path, [
    { label: 'Close', value: '' }, { label: 'Show in Folder', value: 'reveal' }, { label: 'Open', value: 'open', cls: 'mi-btn-go' }], '');
  if (ans === 'open') bridge.reports.open(r.path);
  else if (ans === 'reveal') bridge.reports.reveal(r.path);
}

// ── Ensemble files ────────────────────────────────────────────────────
function serializeEns() { return JSON.parse(JSON.stringify(ens)); }

async function askToSave() {
  if (!dirty) return 'discard';
  const ans = await ask(`Save changes to “${ens.name || untitledName(ens.kind)}”?`, 'Your changes will be lost if you don’t save them.', [
    { label: 'Cancel', value: 'cancel' },
    { label: 'Don’t Save', value: 'discard' },
    { label: 'Save', value: 'save', cls: 'mi-btn-go' }
  ], 'cancel');
  if (ans === 'save') return (await saveEns(false)) ? 'saved' : 'cancel';
  return ans;
}

async function saveEns(saveAs) {
  let r;
  try {
    r = await bridge.saveEns(serializeEns(), saveAs ? null : ensPath);
  } catch (err) {
    toast('Save failed: ' + cleanErr(err), 'err');
    return false;
  }
  if (!r || r.canceled) return false;
  if (r.error) { toast(r.error, 'err'); return false; }
  const moved = ensPath !== r.ensPath;
  ensPath = r.ensPath;
  ens.name = stripExt(baseName(ensPath));
  dirty = false;
  // MiKhoral links made before the first Save (or before Save As) get their relative path now
  if (moved && await khAfterSave()) { try { await bridge.saveEns(serializeEns(), ensPath); } catch (_) {} }   // khoral.js
  renderAll();
  toast('Saved', 'ok');
  const sb = document.getElementById('btnSave');
  sb.classList.add('flash');
  setTimeout(() => sb.classList.remove('flash'), 400);
  return true;
}

function resetView() {
  selectedId = null;
  stickyId = null;
  partSel = '*';
  searchEl.value = '';
  loadSort();
  resortList();
  setupsReset();                               // setups.js
  if (typeof attReset === 'function') attReset();   // attend.js: the Attendance view goes off
}

// New asks what kind of file first, on the start screen (Phase 7)
function newEnsCmd() { showStart(true); }

async function startNew(kind) {
  if ((await askToSave()) === 'cancel') return false;
  ens = newEns(kind);
  ensPath = null;
  dirty = false;
  resetView();
  hideStart();
  renderAll();
  return true;
}

async function openEnsCmd() {
  if ((await askToSave()) === 'cancel') return;
  let r;
  try { r = await bridge.openEns(); } catch (err) { toast('Open failed: ' + cleanErr(err), 'err'); return; }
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
  try {
    ens = normalizeEns(r.ens);
  } catch (err) {
    toast('That MiStage file could not be read: ' + cleanErr(err), 'err');
    return;
  }
  ens.name = stripExt(baseName(r.ensPath));
  ensPath = r.ensPath;
  dirty = false;
  resetView();
  hideStart();
  renderAll();
  if (ens.mikastLinks.length) mikastCheckOnOpen();      // mikast.js: show what changed in MiKast
  if (typeof khCheckOnOpen === 'function') khCheckOnOpen();   // khoral.js: and in linked MiKhoral programs
}

// ── Start screen (Phase 7) ────────────────────────────────────────────
// Shown when MiStage opens, and for New. When MiStage opens it can't be
// closed: the director picks what they are staging, or opens a file.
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
  choir: '<path d="M6 34 Q24 20 42 34" /><path d="M10 41 Q24 30 38 41" /><circle cx="14" cy="25" r="2.6" class="f"/><circle cx="24" cy="21.5" r="2.6" class="f"/><circle cx="34" cy="25" r="2.6" class="f"/><circle cx="18" cy="31.5" r="2.4" class="f"/><circle cx="30" cy="31.5" r="2.4" class="f"/>',
  showchoir: '<rect x="6" y="20" width="12" height="6"/><rect x="18" y="20" width="12" height="6"/><rect x="30" y="20" width="12" height="6"/><rect x="6" y="26" width="12" height="6"/><rect x="18" y="26" width="12" height="6"/><rect x="30" y="26" width="12" height="6"/><circle cx="12" cy="38" r="2.4" class="f"/><circle cx="24" cy="38" r="2.4" class="f"/><circle cx="36" cy="38" r="2.4" class="f"/><path d="M12 15 L18 10 M24 15 L24 9 M36 15 L30 10" stroke-dasharray="2 2"/>',
  dramatic: '<path d="M6 8 H42" /><path d="M6 8 V40 M42 8 V40" /><path d="M6 8 Q11 22 9 40 M42 8 Q37 22 39 40" /><path d="M14 40 H34" /><circle cx="19" cy="31" r="2.6" class="f"/><circle cx="29" cy="27" r="2.6" class="f"/><rect x="22" y="33" width="8" height="4"/>',
  open: '<path d="M6 14 H19 L22 18 H42 V38 H6 Z" /><path d="M6 22 H42" />'
};
function startIcon(k) { return `<svg class="st-icon" viewBox="0 0 48 48" fill="none">${START_ICONS[k]}</svg>`; }
async function renderStart() {
  const tile = (k, title, text) => `<button class="st-tile" data-start="${k}">${startIcon(k)}<span class="st-t">${esc(title)}</span><span class="st-d">${esc(text)}</span></button>`;
  startBody.innerHTML = `
    ${startCanClose ? '<button class="st-close" data-start="close" title="Back (Esc)">✕</button>' : ''}
    <div class="st-brand">M<span class="mi-brand-i">i</span>STAGE</div>
    <div class="st-q">What are you staging?</div>
    <div class="st-tiles">
      ${tile('choir', 'Choir', 'Riser charts and seating charts, a stage plot for each song')}
      ${tile('showchoir', 'Show Choir', 'Songs position by position, with measure numbers, on a 4×4 platform set')}
      ${tile('dramatic', 'Dramatic', 'Plays and musicals: blocking by act, scene and beat')}
      ${tile('open', 'Open File…', 'An Ensemble or Production saved before (Ctrl+O)')}
    </div>
    <div class="st-recent" id="stRecent"></div>
    <div class="st-foot"><button class="mi-btn help-btn" data-start="manual" title="User Manual (F1)">?</button><div class="st-fill"></div><button class="mi-btn mi-btn-exit" data-start="exit">Exit</button></div>`;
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
  if (k === 'open') { openEnsCmd(); return; }
  startNew(k);
});
function startKeydown(e) {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape' && startCanClose) { e.preventDefault(); hideStart(); return; }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openEnsCmd(); }
}

async function exitCmd() {
  if (dirty) {
    if ((await askToSave()) === 'cancel') return;
  } else {
    // Nothing to save: still confirm, so a stray click can't close it (same as the other Mi apps)
    const ok = await ask('Exit MiStage?', 'Are you sure you want to exit?', [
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
document.getElementById('miParts').addEventListener('click', openParts);
document.getElementById('miCsv').addEventListener('click', exportCsv);
document.getElementById('miManual').addEventListener('click', () => bridge.openManual());
document.getElementById('miAbout').addEventListener('click', showAbout);

// ── About (2026.01 step 2, row 8): name, version from package.json, who made it ──
const ABOUT = { name: 'MiStage', what: 'Placement & blocking', line: 'Who stands where, from the risers to the final bow.' };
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
document.getElementById('btnAddMember').addEventListener('click', addMember);
searchEl.addEventListener('input', () => { stickyId = null; renderMemberList(); });
document.getElementById('partFilter').addEventListener('change', e => { partSel = e.target.value; stickyId = null; renderMemberList(); });
document.getElementById('showInactive').addEventListener('change', e => { showInactive = e.target.checked; stickyId = null; renderMemberList(); });
document.getElementById('membersHead').addEventListener('click', e => { const b = e.target.closest('[data-sort]'); if (b) sortByColumn(b.dataset.sort); });
// A circle selected on the risers (or in their Not placed list) becomes the
// selected member when going to Members (Mike, 2026-10-24)
document.getElementById('btnModeMembers').addEventListener('click', () => {
  const s = mode === 'setups' && typeof curRiserSetup === 'function' ? curRiserSetup() : null;
  const m = s && cvSel && cvSel.kind === 'member' ? memberById(cvSel.id) : null;
  setMode('members');
  if (m) showMember(m);
});
// Select a member in the list, clearing a search or filter that would hide them
function showMember(m) {
  if (!visibleMembers().includes(m)) {
    searchEl.value = '';
    partSel = '*';
    if (!m.active) { showInactive = true; const cb = document.getElementById('showInactive'); if (cb) cb.checked = true; }
    renderPartFilter();
    renderMemberList();
  }
  select(m.id, true);
}
document.getElementById('btnModeSetups').addEventListener('click', () => setMode('setups'));

document.getElementById('btnNew').addEventListener('click', newEnsCmd);
document.getElementById('btnOpen').addEventListener('click', openEnsCmd);
document.getElementById('btnSave').addEventListener('click', () => saveEns(false));
document.getElementById('btnSaveAs').addEventListener('click', () => saveEns(true));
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
  if (e.key === 'F1') { e.preventDefault(); if (!e.repeat) bridge.openManual(); return; }   // the user manual, from anywhere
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
  if (importOpen()) { if (e.key === 'Escape') { e.preventDefault(); closeImport(); } return; }
  if (partsOpen())  { if (e.key === 'Escape') { e.preventDefault(); closeParts(); } return; }
  if (mikastKeydown(e)) return;               // mikast.js: its windows
  if (khKeydown(e)) return;                   // khoral.js: the MiKhoral program window
  if (printKeydown(e, ctrl)) return;          // print.js: the Print & PDF window
  if (vdKeydown(e)) return;                   // video.js: the Video window
  if (shareKeydown(e)) return;                // share.js: the Share window
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); openPrint(); return; }
  if (setupsKeydown(e, ctrl)) return;         // setups.js: its window, and keys in the Setups view

  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); addMember(); return; }
  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); saveEns(e.shiftKey); return; }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openEnsCmd(); return; }
  if (ctrl && e.key.toLowerCase() === 'n') { e.preventDefault(); newEnsCmd(); return; }
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); if (mode !== 'members') setMode('members'); searchEl.focus({ preventScroll: true }); searchEl.select(); return; }
  if (e.key === 'Escape' && e.target === searchEl && searchEl.value) { e.preventDefault(); searchEl.value = ''; renderMemberList(); return; }
  if (isField(e.target)) return;

  // ↑ / ↓ step through the list
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && mode === 'members') {
    const list = visibleMembers();
    if (!list.length) return;
    e.preventDefault();
    let i = list.findIndex(m => m.id === selectedId);
    i = i < 0 ? (e.key === 'ArrowDown' ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    select(list[i].id, true);
  }
});

bridge.onCloseRequest(() => { if (!modalOpen()) exitCmd(); });

// ── Keep the layout pinned ────────────────────────────────────────────
// (see MiKue: a focused box inside an overflow-hidden frame can scroll it)
for (let el = document.getElementById('membersBody'); el && el !== document.documentElement; el = el.parentElement) {
  el.addEventListener('scroll', () => { if (el.scrollLeft || el.scrollTop) { el.scrollLeft = 0; el.scrollTop = 0; } });
}
window.addEventListener('scroll', () => { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); });
