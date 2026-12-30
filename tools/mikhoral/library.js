'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: the Library view (Scope §4, §7)
   - The list: the fields marked "Show as a column", sorted only when a
     heading is clicked (never while editing: Mike, 2026-11-01)
   - Search across every field, attached file names and links
   - Filters by field (values, contains, range, yes / no) as chips
   - Saved searches (the Saved menu)
   - The title card: every field that isn't hidden, attached files
     (scores, recordings, part tracks) and web links
   - Phase 2: the worked-out columns (ID, Out, Available…: calcValue in
     copies.js) are listed, sorted and filtered like fields; the card
     shows the Copies section (copies.js)
   ════════════════════════════════════════════════════════════════════ */

const libListEl = document.getElementById('libList');
const libHeadEl = document.getElementById('libHead');
const cardEl    = document.getElementById('titleCard');
const searchEl  = document.getElementById('search');

let selectedId = null;
let stickyId   = null;          // the title being edited stays shown even if the search or a filter would hide it
let listOrder  = [];            // ids in sorted order
let sortBy     = { fid: '', dir: 1 };
let filters    = [];            // the filters in use (cleanFilter shape)
let activeSaved = null;         // { id, snap } the saved search last applied
const searchCache = new Map();  // title id -> its text for searching (folded)
let missingRels = new Set();    // attached files not in the library folder

const SORT_KEY = 'mikhoral.sort.';

function libReset() {
  selectedId = null;
  stickyId = null;
  filters = [];
  activeSaved = null;
  searchEl.value = '';
  searchCache.clear();
  missingRels = new Set();
  closeFilterPop();
  loadSort();
  resortList();
}

// ── Columns ───────────────────────────────────────────────────────────
// A field's value on a title; a worked-out column's from copies.js
function fv(t, f) { return f.calc ? calcValue(t, f.id) : t.v[f.id]; }
function listFields() {
  const real = doc.fields.filter(f => !f.hidden && (f.list || f.role === 'title'));
  const calc = (doc.calcCols || []).map(calcDef).filter(d => d && !d.filterOnly);
  // ID right after the title; the counts at the end
  const ti = real.findIndex(f => f.role === 'title');
  const idCol = calc.filter(d => d.id === '@id');
  return [...real.slice(0, ti + 1), ...idCol, ...real.slice(ti + 1), ...calc.filter(d => d.id !== '@id')];
}
function colWidth(f) {
  if (f.role === 'title') return 'minmax(140px, 2.4fr)';
  if (f.id === '@id') return 'minmax(70px, 96px)';
  if (f.id === '@lastPerf') return 'minmax(74px, 100px)';
  if (f.calc) return 'minmax(40px, 80px)';
  switch (f.type) {
    case 'number':   return 'minmax(44px, 92px)';
    case 'duration': return 'minmax(44px, 72px)';
    case 'yesno':    return 'minmax(36px, 54px)';
    case 'date':     return 'minmax(70px, 100px)';
    case 'tags':
    case 'long':     return 'minmax(60px, 1.4fr)';
    default:         return 'minmax(48px, 1fr)';
  }
}
function gridTemplate(cols) { return cols.map(colWidth).join(' ') + ' 34px'; }

// ── Sorting: only when a heading is clicked ───────────────────────────
function loadSort() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(SORT_KEY + doc.id) || 'null'); } catch (_) {}
  const tf = titleField();
  sortBy = s && anyField(s.fid) ? { fid: s.fid, dir: s.dir === -1 ? -1 : 1 } : { fid: tf ? tf.id : '', dir: 1 };
}
function saveSort() { try { localStorage.setItem(SORT_KEY + doc.id, JSON.stringify(sortBy)); } catch (_) {} }
function titleCompare(a, b) {
  const f = anyField(sortBy.fid);
  if (f) {
    const ka = sortKey(f.type, fv(a, f)), kb = sortKey(f.type, fv(b, f));
    if (ka[0] !== kb[0]) return ka[0] - kb[0];                    // blanks last, either way round
    const c = compareKeys(ka, kb) * sortBy.dir;
    if (c) return c;
  }
  return fold(titleName(a)).localeCompare(fold(titleName(b)), undefined, { numeric: true }) || a.added.localeCompare(b.added);
}
function resortList() { listOrder = doc.titles.slice().sort(titleCompare).map(t => t.id); }
function sortByColumn(fid) {
  if (!fid || !anyField(fid)) return;
  sortBy = sortBy.fid === fid ? { fid, dir: -sortBy.dir } : { fid, dir: 1 };
  saveSort();
  stickyId = null;
  resortList();
  renderLibList();
  scrollToSelected();
}

// ── Search and filters ────────────────────────────────────────────────
function searchText(t) {
  let s = searchCache.get(t.id);
  if (s != null) return s;
  const parts = [];
  for (const f of doc.fields) {
    const v = t.v[f.id];
    if (isBlank(v)) continue;
    parts.push(Array.isArray(v) ? v.join(' ') : f.type === 'yesno' ? f.name : str(v));
  }
  t.files.forEach(x => parts.push(baseName(x.rel), x.part, x.label));
  if (t.tid) parts.push(t.tid);
  t.links.forEach(x => parts.push(x.url, x.label));
  s = fold(parts.join(' \u0001 '));
  searchCache.set(t.id, s);
  return s;
}
function forgetSearch(t) { searchCache.delete(t.id); }

function filtersPass(t, upTo) {
  const list = upTo == null ? filters : filters.slice(0, upTo);
  for (const flt of list) {
    const f = anyField(flt.fieldId);
    if (!f) continue;
    if (f.id === '@notSince') { if (!notPerformedSince(t, flt.text)) return false; continue; }     // programs.js
    if (!filterTest(flt, f.type, fv(t, f))) return false;
  }
  return true;
}
// Search words; a copy ID (K000031-14) finds its title
function libTerms(q) {
  return searchTerms(q).map(x => { const c = parseCopyId(x); return c && tidExists(c.base) ? fold(c.base) : x; });
}
function titleMatches(t, terms) { return (!terms.length || matchesTerms(searchText(t), terms)) && filtersPass(t); }
// The titles a filter chooses from (2026-12-16, Mike): those that pass the search and the
// filters before it, so a second filter lists only the values left by the first.
// null: nothing comes before it (every title).
function filterPool(i) {
  const terms = libTerms(searchEl.value);
  if (!i && !terms.length) return null;
  return doc.titles.filter(t => (!terms.length || matchesTerms(searchText(t), terms)) && filtersPass(t, i));
}
function visibleTitles() {
  const terms = libTerms(searchEl.value);
  const at = new Map(listOrder.map((id, i) => [id, i]));
  const pos = t => at.has(t.id) ? at.get(t.id) : Infinity;
  return doc.titles
    .filter(t => t.id === stickyId || titleMatches(t, terms))
    .sort((a, b) => (pos(a) - pos(b)) || a.added.localeCompare(b.added));
}
function searching() { return !!searchEl.value.trim() || filters.length > 0; }

// ── The list ──────────────────────────────────────────────────────────
function cellHtml(f, t) {
  const v = fv(t, f);
  if (isBlank(v)) return `<div class="l-cell dim">${f.role === 'title' ? '(untitled)' : ''}</div>`;
  const shown = showValue(f.type, v);
  const bad = !f.calc && badValue(f.type, v);
  const late = f.id === '@overdue';
  const cls = f.role === 'title' ? 'l-title' : 'l-cell' + (['number', 'duration'].includes(f.type) || f.id === '@id' ? ' num' : '') + (bad || late ? ' warn' : '');
  return `<div class="${cls}" title="${esc(shown)}">${esc(shown)}</div>`;
}
function filesCell(t) {
  const n = t.files.length;
  if (!n) return '<div class="l-files"></div>';
  const miss = t.files.some(x => missingRels.has(x.rel));
  return `<div class="l-files${miss ? ' warn' : ''}" title="${esc(plural(n, 'attached file'))}${miss ? ' (missing from the folder)' : ''}">${miss ? '⚠' : '▤'}${n > 1 ? n : ''}</div>`;
}
function rowHtml(t, cols) {
  return `<div class="l-row${t.id === selectedId ? ' sel' : ''}" data-id="${esc(t.id)}">${cols.map(f => cellHtml(f, t)).join('')}${filesCell(t)}</div>`;
}
function renderLibHead(cols) {
  libHeadEl.style.gridTemplateColumns = gridTemplate(cols);
  libHeadEl.innerHTML = cols.map(f => {
    const on = sortBy.fid === f.id;
    return `<button class="sort-h${on ? ' on' : ''}${f.calc ? ' calc' : ''}" data-sort="${esc(f.id)}" title="${f.calc ? esc(f.hint) + '. ' : ''}Sort by ${esc(f.name.toLowerCase())}${on ? ' (click again to reverse)' : ''}">${esc(f.name)}<span class="sort-arrow">${on ? (sortBy.dir === 1 ? '▲' : '▼') : ''}</span></button>`;
  }).join('') + '<span title="Attached files">Files</span>';
}
function renderLibList() {
  const cols = listFields();
  renderLibHead(cols);
  const list = visibleTitles();
  const total = doc.titles.length;
  document.getElementById('libCount').textContent =
    !searching() || list.length === total ? plural(total, 'title') : `${list.length} of ${total} shown`;
  libListEl.style.setProperty('--cols', gridTemplate(cols));
  if (!total) {
    libListEl.innerHTML = `<div class="p-empty">No titles in this library yet.<br>Add them one at a time, or import the list you have from a spreadsheet.
      <div><button class="mi-btn mi-btn-go" data-act="add">+ Title</button> <button class="mi-btn" data-act="import">Import Titles (CSV)…</button></div></div>`;
    return;
  }
  if (!list.length) { libListEl.innerHTML = `<div class="p-empty">Nothing matches.${filters.length ? '<div><button class="mi-btn" data-act="clear-filters">Clear Filters</button></div>' : ''}</div>`; return; }
  libListEl.innerHTML = list.map(t => rowHtml(t, cols)).join('');
}
// One row again (a value changed on the card): no full re-render while typing
function renderRow(t) {
  const row = libListEl.querySelector(`.l-row[data-id="${CSS.escape(t.id)}"]`);
  if (!row) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = rowHtml(t, listFields());
  row.replaceWith(tmp.firstElementChild);
}
function scrollToSelected() {
  const row = libListEl.querySelector(`.l-row[data-id="${CSS.escape(selectedId || '')}"]`);
  if (row) row.scrollIntoView({ block: 'nearest' });
}

let listQueued = false;
function queueListRender() {
  if (listQueued) return;
  listQueued = true;
  requestAnimationFrame(() => { listQueued = false; renderLibList(); });
}

function renderLibrary() {
  renderFilterBar();
  renderSavedBtn();
  renderLibList();
  renderCard();
}

function selectTitle(id, scroll) {
  if (id !== selectedId && stickyId && stickyId !== id) { stickyId = null; selectedId = id; renderLibList(); }
  selectedId = id;
  libListEl.querySelectorAll('.l-row').forEach(r => r.classList.toggle('sel', r.dataset.id === id));
  renderCard();
  if (scroll) scrollToSelected();
}
// Select a title, clearing a search or filter that would hide it
function showTitle(t) {
  if (mode !== 'lib') setMode('lib');
  if (!visibleTitles().includes(t)) { stickyId = t.id; renderLibList(); }
  selectTitle(t.id, true);
}

libListEl.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b) {
    if (b.dataset.act === 'add') addTitle();
    else if (b.dataset.act === 'import') openImport(false);
    else if (b.dataset.act === 'clear-filters') { filters = []; afterFilterChange(); }
    return;
  }
  const row = e.target.closest('.l-row');
  if (row) selectTitle(row.dataset.id);
});
libHeadEl.addEventListener('click', e => { const b = e.target.closest('[data-sort]'); if (b) sortByColumn(b.dataset.sort); });

let searchTimer = 0;
searchEl.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { stickyId = null; renderLibList(); renderSavedBtn(); }, 70);
});

// ── Add, duplicate, delete ────────────────────────────────────────────
function addTitle() {
  if (mode !== 'lib') setMode('lib');
  const t = { id: uid(), added: new Date().toISOString(), v: {}, files: [], links: [] };
  const cm = fieldByRole('copyMode');
  if (cm) t.v[cm.id] = 'Numbered';
  // A filter on one value gives the new title that value (Voicing: SSA -> SSA)
  for (const flt of filters) {
    const f = fieldById(flt.fieldId);
    if (!f || !flt.values || flt.values.length !== 1 || !flt.values[0]) continue;
    const label = valueLabels(f).get(flt.values[0]) || flt.values[0];
    if (f.type === 'tags') t.v[f.id] = [label];
    else if (f.type === 'text' || f.type === 'choice') t.v[f.id] = label;
  }
  doc.titles.push(t);
  copiesNewTitle(t);                // copies.js: its ID (copies come when Copies owned is typed)
  stickyId = t.id;
  markDirty();
  renderLibList();
  selectTitle(t.id, true);
  const tf = titleField();
  const box = tf && cardEl.querySelector(`[data-fid="${CSS.escape(tf.id)}"]`);
  if (box) box.focus({ preventScroll: true });
}
function duplicateTitle(t) {
  const c = { id: uid(), added: new Date().toISOString(), v: JSON.parse(JSON.stringify(t.v)), files: [], links: t.links.map(x => ({ id: uid(), url: x.url, label: x.label })),
    tid: '', tidPrinted: false, copies: [] };
  copiesNewTitle(c);                // its own ID and copies
  const i = doc.titles.indexOf(t);
  doc.titles.splice(i + 1, 0, c);
  const at = listOrder.indexOf(t.id);
  if (at >= 0) listOrder.splice(at + 1, 0, c.id);
  stickyId = c.id;
  markDirty();
  renderLibList();
  selectTitle(c.id, true);
  toast(`Duplicated as ${c.tid}: change what differs (voicing, arranger…). Attached files and loans stay with the original.`, 'note');
}
async function deleteTitle(t) {
  const n = t.files.length;
  const outN = titleStats(t).out;
  const perfN = doc.history.filter(h => h.titleId === t.id).length, progN = programsUsing(t).length, festN = festivalsUsing(t).length;
  const ok = await ask(`Delete “${titleName(t) || 'this title'}”?`,
    'Its details go from the library.' + (outN ? ` ${plural(outN, 'copy is', 'copies are')} still checked out: those loans go too.` : '') +
    (perfN ? ` Its ${plural(perfN, 'performance')} in the history go${perfN === 1 ? 'es' : ''} too.` : '') +
    (progN ? ` ${plural(progN, 'program')} keep${progN === 1 ? 's' : ''} it as a line of text.` : '') +
    (festN ? ` ${plural(festN, 'festival entry', 'festival entries')} keep${festN === 1 ? 's' : ''} it as a typed selection.` : '') +
    (n ? ` Its ${plural(n, 'attached file')} stay${n === 1 ? 's' : ''} in the library folder.` : '') + (t.tid ? ` Its ID ${t.tid} isn’t used again.` : ''),
    [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const vis = visibleTitles();
  const i = vis.findIndex(x => x.id === t.id);
  doc.titles = doc.titles.filter(x => x.id !== t.id);
  copiesForgetTitle(t);             // copies.js: its loans
  programsForgetTitle(t);           // programs.js: its history; program items keep the name
  festivalsForgetTitle(t);          // festivals.js: festival selections keep the name as typed text
  ordersForgetTitle(t);             // orders.js: wish-list lines keep its details
  listOrder = listOrder.filter(id => id !== t.id);
  searchCache.delete(t.id);
  markDirty();
  const next = vis[i + 1] || vis[i - 1] || null;
  selectedId = next ? next.id : null;
  if (stickyId === t.id) stickyId = null;
  renderLibList();
  renderCard();
  if (typeof renderFields === 'function' && mode === 'fields') renderFields();
}

// ── Values a field has (filters, suggestions) ─────────────────────────
// folded value -> label as first written; choice options first
function valueLabels(f) {
  if (f.id === '@status') return new Map(STATUS_LABELS);
  const m = new Map();
  (f.options || []).forEach(o => { const k = fold(o); if (k && !m.has(k)) m.set(k, o); });
  for (const t of doc.titles) {
    const v = fv(t, f);
    (Array.isArray(v) ? v : [v]).forEach(x => { const k = fold(x); if (k && !m.has(k)) m.set(k, str(x).trim()); });
  }
  return m;
}
function valueCounts(f, titles) {
  const c = new Map();
  for (const t of titles || doc.titles) {
    const v = fv(t, f);
    if (isBlank(v)) { c.set('', (c.get('') || 0) + 1); continue; }
    const keys = new Set((Array.isArray(v) ? v : [v]).map(fold));
    keys.forEach(k => c.set(k, (c.get(k) || 0) + 1));
  }
  return c;
}
function suggestionsHtml(f) {
  const labels = [...valueLabels(f).values()].slice(0, 400);
  return `<datalist id="dl-${esc(f.id)}">${labels.map(l => `<option value="${esc(l)}">`).join('')}</datalist>`;
}

// ── The title card ────────────────────────────────────────────────────
function cardSub(t) {
  const c = str(valOf(t, 'composer')).trim(), a = str(valOf(t, 'arranger')).trim();
  return [c, a ? 'arr. ' + a : ''].filter(Boolean).join(' · ');
}
function cardMeta(t) {
  const bits = [];
  for (const r of ['voicing', 'length', 'grade']) {
    const f = fieldByRole(r);
    if (f && !f.hidden && !isBlank(t.v[f.id])) bits.push(showValue(f.type, t.v[f.id]));
  }
  bits.push('added ' + new Date(t.added).toLocaleDateString());
  return bits.join(' · ');
}
function fieldRowHtml(f, t) {
  const v = t.v[f.id];
  const id = esc(f.id);
  const bad = badValue(f.type, v);
  const warn = bad ? `<div class="f-warn">${esc(badText(f.type))}</div>` : '';
  const lab = `<span class="mi-label" title="${esc(f.name)}">${esc(f.name)}</span>`;
  let input;
  switch (f.type) {
    case 'long':
      return `<div class="f-row top">${lab}<textarea class="mi-input" data-fid="${id}" rows="3" spellcheck="true">${esc(str(v))}</textarea></div>`;
    case 'yesno':
      return `<div class="f-row">${lab}<label class="f-check"><input type="checkbox" data-fid="${id}"${v ? ' checked' : ''}> ${esc(f.name)}</label></div>`;
    case 'tags': {
      const tags = Array.isArray(v) ? v : [];
      return `<div class="f-row top">${lab}<div class="tag-box" data-tags="${id}">${tags.map((x, i) =>
        `<span class="tag">${esc(x)}<button class="tag-x" data-tag-del="${i}" title="Remove ${esc(x)}">✕</button></span>`).join('')}<input class="tag-in" data-tag-in="${id}" list="dl-${id}" placeholder="${tags.length ? '' : 'Type, then Enter'}" spellcheck="false">${suggestionsHtml(f)}</div></div>`;
    }
    case 'choice':
      if (f.role === 'copyMode') {
        const cur = str(v) || 'Numbered';
        return `<div class="f-row">${lab}<div class="seg">${COPY_MODES.map(m => `<button class="mi-btn seg-btn cm-btn${cur === m ? ' on' : ''}" data-cm="${esc(m)}" title="${m === 'Numbered' ? 'Each copy has its own number (#1, #2…), checked out one by one' : 'Only how many are out, and to whom'}">${esc(m)}</button>`).join('')}</div></div>`;
      }
      input = `<input class="mi-input" data-fid="${id}" value="${esc(str(v))}" list="dl-${id}" spellcheck="false">${suggestionsHtml(f)}`;
      break;
    case 'date':
      input = bad ? `<input class="mi-input" data-fid="${id}" value="${esc(str(v))}" spellcheck="false">`
                  : `<input class="mi-input date-in" type="date" data-fid="${id}" value="${esc(str(v))}">`;
      break;
    case 'duration':
      input = `<input class="mi-input num-in" data-fid="${id}" value="${esc(str(v))}" placeholder="m:ss" spellcheck="false">`;
      break;
    case 'number':
      input = `<input class="mi-input num-in" data-fid="${id}" value="${esc(str(v))}" inputmode="decimal" spellcheck="false">`;
      break;
    case 'link':
      input = `<div class="link-in"><input class="mi-input" data-fid="${id}" value="${esc(str(v))}" placeholder="https://…" spellcheck="false"><button class="mi-btn sm-btn" data-open-url="${id}" title="Open in the browser">Open</button></div>`;
      break;
    default:
      input = `<input class="mi-input" data-fid="${id}" value="${esc(str(v))}" spellcheck="${f.role === 'title' ? 'true' : 'false'}"${f.role === 'title' ? ' placeholder="Title"' : ''}>`;
  }
  return `<div class="f-row${bad ? ' top' : ''}">${lab}<div class="f-val">${input}${warn}</div></div>`;
}
function badText(type) {
  return type === 'number' ? 'Not a number.' : type === 'duration' ? 'Not a length MiKhoral can read: type it as m:ss (3:45).'
    : type === 'date' ? 'Not a date MiKhoral can read: type it as month/day/year.' : type === 'link' ? 'Not a web address (starts with https://).' : '';
}

const ATT_KINDS = {
  score:     { label: 'Score PDF',  add: '+ Score PDF',  icon: '▤', title: 'Octavo PDFs: copied into the scores folder' },
  recording: { label: 'Recording',  add: '+ Recording',  icon: '♪', title: 'Reference recordings: copied into the recordings folder' },
  parttrack: { label: 'Part track', add: '+ Part Track', icon: '♫', title: 'Rehearsal part tracks: copied into the part tracks folder' }
};
function filesHtml(t) {
  const off = !docPath;
  const rows = t.files.map(x => {
    const k = ATT_KINDS[x.kind] || ATT_KINDS.score;
    const miss = missingRels.has(x.rel);
    return `<div class="att-row${miss ? ' missing' : ''}" data-att="${esc(x.id)}">
      <span class="att-icon" title="${esc(k.label)}">${k.icon}</span>
      <button class="att-name" data-att-act="open" title="${esc(miss ? 'Missing from the library folder: ' + x.rel : 'Open ' + x.rel)}">${miss ? '⚠ ' : ''}${esc(baseName(x.rel))}</button>
      ${x.kind === 'parttrack' ? `<input class="mi-input att-part" data-att-part="${esc(x.id)}" value="${esc(x.part)}" placeholder="Part" title="Which part: S1, Alto, Tenor 2…" spellcheck="false">` : ''}
      <button class="mi-btn sm-btn" data-att-act="reveal" title="Show it in its folder"${miss ? ' disabled' : ''}>Show</button>
      <button class="mi-btn sm-btn x-btn" data-att-act="remove" title="Take it off this title (the file stays in the folder)">✕</button>
    </div>`;
  }).join('');
  return `<div class="sec">
    <div class="sec-head"><span class="sec-title">Files</span><span class="sec-count">${t.files.length || ''}</span></div>
    <div class="sec-btns">${Object.entries(ATT_KINDS).map(([k, x]) => `<button class="mi-btn sm-btn" data-att-add="${k}" title="${esc(x.title)}"${off ? ' disabled' : ''}>${esc(x.add)}</button>`).join('')}</div>
    ${off ? '<div class="f-hint">Save the library first: files are copied into its folder (scores, recordings, part tracks).</div>'
          : `<div class="att-list">${rows || '<div class="f-hint">No files yet. Add them with the buttons, or drop them on this card.</div>'}</div>`}
  </div>`;
}
function linksHtml(t) {
  return `<div class="sec">
    <div class="sec-head"><span class="sec-title">Links</span><span class="sec-count">${t.links.length || ''}</span></div>
    <div class="sec-btns"><button class="mi-btn sm-btn" data-link-add="1" title="A web page: the publisher’s page, a performance video…">+ Link</button></div>
    <div class="att-list">${t.links.map(x => `<div class="att-row" data-link="${esc(x.id)}">
      <span class="att-icon">↗</span>
      <input class="mi-input att-label" data-link-label="${esc(x.id)}" value="${esc(x.label)}" placeholder="Name" spellcheck="false">
      <button class="att-name" data-link-act="open" title="${esc(x.url)}">${esc(x.url.replace(/^https?:\/\//i, ''))}</button>
      <button class="mi-btn sm-btn x-btn" data-link-act="remove" title="Remove the link">✕</button></div>`).join('')}</div>
  </div>`;
}

function renderCard() {
  const t = titleById(selectedId);
  if (!t) {
    cardEl.innerHTML = `<div class="card-empty"><div>${doc.titles.length
      ? 'Click a title to see and change its details.'
      : 'Add the first title with <b>+ Title</b>, or use <b>Utilities ▸ Import Titles (CSV)…</b>'}</div></div>`;
    cardEl.dataset.id = '';
    return;
  }
  cardEl.dataset.id = t.id;
  const shown = doc.fields.filter(f => !f.hidden);
  const nHidden = doc.fields.length - shown.length;
  cardEl.innerHTML = `
    <div class="card-head">
      <div class="card-head-text">
        <div class="card-name" id="cardName">${esc(titleName(t) || '(untitled)')}</div>
        <div class="card-role" id="cardSub">${esc(cardSub(t))}</div>
        <div class="card-meta" id="cardMeta">${esc(cardMeta(t))}</div>
      </div>
      ${coverHtml(t)}
    </div>
    ${shown.map(f => fieldRowHtml(f, t)).join('')}
    ${nHidden ? `<div class="f-hint">${plural(nHidden, 'field')} hidden (Fields view).</div>` : ''}
    ${pmlCardHtml(t)}
    ${copiesHtml(t)}
    ${purchasesHtml(t)}
    ${progSecHtml(t)}
    ${festSecHtml(t)}
    ${filesHtml(t)}
    ${linksHtml(t)}
    <div class="card-foot">
      <button class="mi-btn" data-act="dup" title="A copy of this title's details: for another voicing or arrangement">Duplicate</button>
      <button class="mi-btn mi-btn-stop" data-act="delete">Delete Title</button>
    </div>`;
  loadCover(t);                     // thumbs.js: the score's cover, drawn once and kept
}
function refreshCardHead(t) {
  const n = document.getElementById('cardName'), s = document.getElementById('cardSub'), m = document.getElementById('cardMeta');
  if (n) n.textContent = titleName(t) || '(untitled)';
  if (s) s.textContent = cardSub(t);
  if (m) m.textContent = cardMeta(t);
}
function setVal(t, f, v) {
  if (isBlank(v)) delete t.v[f.id]; else t.v[f.id] = v;
  forgetSearch(t);
  stickyId = t.id;                 // stays shown while being edited
  markDirty();
}
function cardTitle() { return titleById(cardEl.dataset.id); }

cardEl.addEventListener('input', e => {
  const el = e.target;
  const t = cardTitle();
  if (!t) return;
  if (el.dataset.attPart != null) {
    const x = t.files.find(y => y.id === el.dataset.attPart);
    if (x) { x.part = el.value; forgetSearch(t); markDirty(); }
    return;
  }
  if (el.dataset.linkLabel != null) {
    const x = t.links.find(y => y.id === el.dataset.linkLabel);
    if (x) { x.label = el.value; forgetSearch(t); markDirty(); }
    return;
  }
  const f = el.dataset.fid && fieldById(el.dataset.fid);
  if (!f || f.type === 'tags') return;
  if (f.type === 'yesno') setVal(t, f, !!el.checked);
  else setVal(t, f, el.value);
  refreshCardHead(t);
  renderRow(t);
});
// A box is left: tidy what was typed (trim; Length as m:ss; dates)
cardEl.addEventListener('change', e => {
  const el = e.target;
  const t = cardTitle();
  if (!t) return;
  if (el.dataset.attPart != null || el.dataset.linkLabel != null) { el.value = el.value.trim(); el.dispatchEvent(new Event('input', { bubbles: true })); return; }
  const f = el.dataset.fid && fieldById(el.dataset.fid);
  if (!f || f.type === 'tags' || f.type === 'yesno') return;
  const v = tidyValue(f.type, el.value);
  const was = str(t.v[f.id]);
  if (v !== el.value && el.type !== 'date') el.value = v;
  if (v !== was) setVal(t, f, v);
  // A warning appears or goes: draw the row again
  const row = el.closest('.f-row');
  if (row && (badValue(f.type, v) || row.querySelector('.f-warn') || (f.type === 'date' && el.type !== 'date'))) {
    const tmp = document.createElement('div');
    tmp.innerHTML = fieldRowHtml(f, t);
    row.replaceWith(tmp.firstElementChild);
  }
  refreshCardHead(t);
  renderRow(t);
  if (f.role === 'copies') copiesFieldChanged(t, f);     // copies.js: add or retire copies
});

// Tags: Enter, comma or Tab adds what is typed; Backspace in an empty box takes the last one off
function addTag(t, f, text) {
  const add = splitTags(text);
  if (!add.length) return false;
  const cur = Array.isArray(t.v[f.id]) ? t.v[f.id].slice() : [];
  const have = new Set(cur.map(fold));
  add.forEach(x => { if (!have.has(fold(x))) { cur.push(x); have.add(fold(x)); } });
  setVal(t, f, cur);
  return true;
}
function redrawTags(t, f, focus) {
  const box = cardEl.querySelector(`[data-tags="${CSS.escape(f.id)}"]`);
  if (!box) return;
  const row = box.closest('.f-row');
  const tmp = document.createElement('div');
  tmp.innerHTML = fieldRowHtml(f, t);
  row.replaceWith(tmp.firstElementChild);
  if (focus) { const inp = cardEl.querySelector(`[data-tag-in="${CSS.escape(f.id)}"]`); if (inp) inp.focus({ preventScroll: true }); }
  refreshCardHead(t);
  renderRow(t);
}
cardEl.addEventListener('keydown', e => {
  const el = e.target;
  if (el.dataset.tagIn == null) return;
  const t = cardTitle(), f = fieldById(el.dataset.tagIn);
  if (!t || !f) return;
  if (e.key === 'Enter' || e.key === ',' || e.key === ';' || (e.key === 'Tab' && el.value.trim())) {
    if (!el.value.trim()) { if (e.key !== 'Tab') e.preventDefault(); return; }
    e.preventDefault();
    if (addTag(t, f, el.value)) redrawTags(t, f, true);
  } else if (e.key === 'Backspace' && !el.value) {
    const cur = Array.isArray(t.v[f.id]) ? t.v[f.id] : [];
    if (!cur.length) return;
    e.preventDefault();
    setVal(t, f, cur.slice(0, -1));
    redrawTags(t, f, true);
  }
});
// A suggestion picked from the list adds it straight away
cardEl.addEventListener('input', e => {
  const el = e.target;
  // A datalist pick comes as insertReplacementText (or no inputType); typing as insertText
  if (el.dataset.tagIn == null || (e.inputType && e.inputType !== 'insertReplacementText')) return;
  const t = cardTitle(), f = fieldById(el.dataset.tagIn);
  if (t && f && addTag(t, f, el.value)) redrawTags(t, f, true);
});
cardEl.addEventListener('focusout', e => {
  const el = e.target;
  if (el.dataset.tagIn == null || !el.value.trim()) return;
  const t = cardTitle(), f = fieldById(el.dataset.tagIn);
  if (t && f && addTag(t, f, el.value)) setTimeout(() => redrawTags(t, f, false), 0);
});
// Before saving: a tag still being typed is added, and the box being typed in is tidied
function commitCardEdits() {
  const el = document.activeElement;
  if (!el || !cardEl.contains(el)) return;
  if (el.dataset.tagIn != null) {
    const t = cardTitle(), f = fieldById(el.dataset.tagIn);
    if (t && f && el.value.trim() && addTag(t, f, el.value)) redrawTags(t, f, false);
    return;
  }
  if (el.dataset.fid) el.dispatchEvent(new Event('change', { bubbles: true }));
}

cardEl.addEventListener('click', async e => {
  const t = cardTitle();
  if (!t) return;
  const tagDel = e.target.closest('[data-tag-del]');
  if (tagDel) {
    const f = fieldById(tagDel.closest('[data-tags]').dataset.tags);
    const cur = Array.isArray(t.v[f.id]) ? t.v[f.id].slice() : [];
    cur.splice(Number(tagDel.dataset.tagDel), 1);
    setVal(t, f, cur);
    redrawTags(t, f, false);
    return;
  }
  const tagBox = e.target.closest('[data-tags]');
  if (tagBox && !e.target.closest('button')) { const inp = tagBox.querySelector('.tag-in'); if (inp) inp.focus(); return; }
  const cm = e.target.closest('[data-cm]');
  if (cm) {
    const f = fieldByRole('copyMode');
    if (!f) return;
    setVal(t, f, cm.dataset.cm);
    cardEl.querySelectorAll('[data-cm]').forEach(b => b.classList.toggle('on', b === cm));
    renderRow(t);
    copiesFieldChanged(t, f);                            // copies.js: make the copies, or show the count
    renderCopiesSec(t);
    return;
  }
  const ou = e.target.closest('[data-open-url]');
  if (ou) {
    const url = str(t.v[ou.dataset.openUrl]).trim();
    if (!/^https?:\/\//i.test(url)) { toast('Not a web address (it starts with https://).', 'err'); return; }
    bridge.openLink(url);
    return;
  }
  const addK = e.target.closest('[data-att-add]');
  if (addK) { attChoose(t, addK.dataset.attAdd); return; }
  const aa = e.target.closest('[data-att-act]');
  if (aa) { attAct(t, aa.closest('[data-att]').dataset.att, aa.dataset.attAct); return; }
  if (e.target.closest('[data-link-add]')) { linkAdd(t); return; }
  const la = e.target.closest('[data-link-act]');
  if (la) { linkAct(t, la.closest('[data-link]').dataset.link, la.dataset.linkAct); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  if (b.dataset.act === 'delete') deleteTitle(t);
  else if (b.dataset.act === 'dup') duplicateTitle(t);
});

// ── Attached files (Scope §4c) ────────────────────────────────────────
function attAdded(t, kind, res) {
  if (!res || res.canceled) return;
  if (res.error) { toast(res.error, 'err'); return; }
  let n = 0;
  (res.files || []).forEach(x => {
    if (x.error) { toast(x.error, 'err'); return; }
    if (t.files.some(y => y.rel === x.rel)) return;          // already on this title
    t.files.push({ id: uid(), kind, rel: x.rel, label: '', part: '' });
    missingRels.delete(x.rel);
    n++;
  });
  if (!n) return;
  forgetSearch(t);
  markDirty();
  if (cardEl.dataset.id === t.id) renderCard();
  renderRow(t);
  toast(`${plural(n, 'file')} added and copied into the library folder. Save to keep ${n === 1 ? 'it' : 'them'} on this title.`, 'ok');
}
async function attChoose(t, kind) {
  if (!docPath) { toast('Save the library first.', 'note'); return; }
  let r;
  try { r = await bridge.att.choose(docPath, kind, titleName(t)); } catch (err) { r = { error: cleanErr(err) }; }
  attAdded(t, kind, r);
}
async function attAct(t, attId, act) {
  const x = t.files.find(y => y.id === attId);
  if (!x || !docPath) return;
  if (act === 'open' || act === 'reveal') {
    let r;
    try { r = await (act === 'open' ? bridge.att.open(docPath, x.rel) : bridge.att.reveal(docPath, x.rel)); } catch (err) { r = { error: cleanErr(err) }; }
    if (r && r.error) { toast(r.error, 'err'); missingRels.add(x.rel); renderCard(); renderRow(t); }
    return;
  }
  if (act === 'remove') {
    const ok = await ask(`Take “${baseName(x.rel)}” off this title?`, 'The file itself stays in the library folder.',
      [{ label: 'Cancel', value: false }, { label: 'Take Off', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
    t.files = t.files.filter(y => y !== x);
    forgetSearch(t);
    markDirty();
    renderCard();
    renderRow(t);
  }
}
// Files dropped on the card
const AUDIO_RX = /\.(mp3|wav|m4a|aac|flac|ogg|oga|opus|aif|aiff|wma|mp4|m4v|mov|webm|mid|midi)$/i;
cardEl.addEventListener('dragover', e => {
  if (!cardTitle() || !e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = docPath ? 'copy' : 'none';
  cardEl.classList.add('drop-on');
});
cardEl.addEventListener('dragleave', e => { if (!cardEl.contains(e.relatedTarget)) cardEl.classList.remove('drop-on'); });
cardEl.addEventListener('drop', async e => {
  cardEl.classList.remove('drop-on');
  const t = cardTitle();
  if (!t || !e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault();
  if (!docPath) { toast('Save the library first: files are copied into its folder.', 'note'); return; }
  const files = [...e.dataTransfer.files].map(f => ({ name: f.name, path: bridge.att.pathOf(f) })).filter(x => x.path);
  const pdfs = files.filter(x => /\.pdf$/i.test(x.name)).map(x => x.path);
  const audio = files.filter(x => AUDIO_RX.test(x.name)).map(x => x.path);
  const other = files.length - pdfs.length - audio.length;
  if (other) toast(`${plural(other, 'file')} left out: only PDFs and sound or video files can be attached.`, 'err');
  if (pdfs.length) {
    let r; try { r = await bridge.att.addPaths(docPath, 'score', pdfs, titleName(t)); } catch (err) { r = { error: cleanErr(err) }; }
    attAdded(t, 'score', r);
  }
  if (audio.length) {
    const kind = await ask(audio.length === 1 ? 'Is it a reference recording or a part track?' : `Are these ${audio.length} files reference recordings or part tracks?`, '',
      [{ label: 'Cancel', value: '' }, { label: 'Part Track' + (audio.length > 1 ? 's' : ''), value: 'parttrack' }, { label: 'Recording' + (audio.length > 1 ? 's' : ''), value: 'recording', cls: 'mi-btn-go' }], '');
    if (!kind) return;
    let r; try { r = await bridge.att.addPaths(docPath, kind, audio, titleName(t)); } catch (err) { r = { error: cleanErr(err) }; }
    attAdded(t, kind, r);
  }
});
// Which attached files are missing from the library folder (after open and save)
async function checkAttachments() {
  if (!docPath) { missingRels = new Set(); return; }
  const rels = [...new Set(doc.titles.flatMap(t => t.files.map(x => x.rel)))];
  if (!rels.length) { missingRels = new Set(); return; }
  let r;
  try { r = await bridge.att.check(docPath, rels); } catch (_) { return; }
  missingRels = new Set((r && r.missing) || []);
  renderLibList();
  renderCard();
  if (missingRels.size) toast(`${plural(missingRels.size, 'attached file')} ${missingRels.size === 1 ? 'is' : 'are'} missing from the library folder (marked ⚠).`, 'err');
}

// ── Links ─────────────────────────────────────────────────────────────
async function linkAdd(t) {
  let url = await promptText('Add a link', 'A web address: the publisher’s page, a performance video…', 'https://', 'Add');
  if (!url) return;
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url.replace(/^\/+/, '');
  try { new URL(url); } catch (_) { toast('That is not a web address.', 'err'); return; }
  t.links.push({ id: uid(), url, label: '' });
  forgetSearch(t);
  markDirty();
  renderCard();
}
async function linkAct(t, linkId, act) {
  const x = t.links.find(y => y.id === linkId);
  if (!x) return;
  if (act === 'open') { bridge.openLink(x.url); return; }
  if (act === 'remove') {
    t.links = t.links.filter(y => y !== x);
    forgetSearch(t);
    markDirty();
    renderCard();
  }
}

// ── Filters ───────────────────────────────────────────────────────────
const fltWrap = document.getElementById('fltWrap');
const fltMenu = document.getElementById('fltMenu');
const fltBar  = document.getElementById('fltBar');
const fltPop  = document.getElementById('fltPop');
let popIndex = -1;                 // the filter whose settings are open

function setMenuOpen(wrap, btnId, open) {
  wrap.classList.toggle('open', open);
  document.getElementById(btnId).setAttribute('aria-expanded', open ? 'true' : 'false');
}
function fltMenuOpen() { return fltWrap.classList.contains('open'); }
function renderFltMenu() {
  const used = new Set(filters.map(x => x.fieldId));
  const shown = doc.fields.filter(f => !f.hidden);
  const item = (f, hint) => `<button class="menu-item" role="menuitem" data-flt-add="${esc(f.id)}"${used.has(f.id) ? ' disabled' : ''}><span>${esc(f.name)}</span><span class="menu-hint">${esc(hint)}</span></button>`;
  const hint = d => d.id === '@status' ? 'out, overdue, missing' : d.id === '@id' ? 'contains' : d.id === '@notSince' ? 'a year or date' : d.id === '@never' ? 'yes / no' : d.id === '@perfBy' ? 'choirs' : 'from–to';
  fltMenu.innerHTML = `<div class="menu-note">Filter by</div>` + shown.map(f => item(f, typeLabel(f.type))).join('') +
    '<div class="menu-sep"></div><div class="menu-note">Worked out</div>' +
    CALC_DEFS.filter(d => !d.noFilter && !d.history && d.id !== '@timesPerf').map(d => item(calcDef(d.id), hint(d))).join('') +
    '<div class="menu-sep"></div><div class="menu-note">History</div>' +
    CALC_DEFS.filter(d => d.history || d.id === '@timesPerf').map(d => item(calcDef(d.id), hint(d))).join('');
}
document.getElementById('btnFilter').addEventListener('click', e => {
  e.stopPropagation();
  const open = !fltMenuOpen();
  if (open) { renderFltMenu(); setMenuOpen(savedWrap, 'btnSaved', false); closeFilterPop(); }
  setMenuOpen(fltWrap, 'btnFilter', open);
});
fltMenu.addEventListener('click', e => {
  const b = e.target.closest('[data-flt-add]');
  if (!b || b.disabled) return;
  setMenuOpen(fltWrap, 'btnFilter', false);
  addFilter(b.dataset.fltAdd);
});
function newFilter(f) {
  if (f.id === '@status') return { fieldId: f.id, values: [] };
  if (f.id === '@id' || f.id === '@notSince') return { fieldId: f.id, text: '' };
  if (f.id === '@perfBy') return { fieldId: f.id, values: [] };
  const kind = filterKind(f.type);
  if (kind === 'values') return valueLabels(f).size > 150 ? { fieldId: f.id, text: '' } : { fieldId: f.id, values: [] };
  if (kind === 'text') return { fieldId: f.id, text: '' };
  if (kind === 'yesno') return { fieldId: f.id, yes: true };
  return { fieldId: f.id, min: '', max: '' };
}
function addFilter(fid) {
  const f = anyField(fid);
  if (!f) return;
  filters.push(newFilter(f));
  afterFilterChange();
  const chip = fltBar.querySelector(`[data-flt="${filters.length - 1}"]`);
  openFilterPop(filters.length - 1, chip);
}
function afterFilterChange() {
  stickyId = null;
  renderFilterBar();
  renderSavedBtn();
  renderLibList();
}
function filterLabelFn(f) {
  const labels = valueLabels(f);
  return k => labels.get(k) || k;
}
function renderFilterBar() {
  filters = filters.filter(x => anyField(x.fieldId));
  fltBar.classList.toggle('on', filters.length > 0);
  fltBar.innerHTML = filters.map((x, i) => {
    const f = anyField(x.fieldId);
    return `<span class="flt-chip${popIndex === i ? ' open' : ''}" data-flt="${i}"><button class="flt-chip-t" data-flt-edit="${i}" title="Change this filter">${esc(x.fieldId === '@notSince' ? `Not performed since ${str(x.text).trim() || '…'}` : filterText(x, f, filterLabelFn(f)))}</button><button class="flt-chip-x" data-flt-del="${i}" title="Remove this filter">✕</button></span>`;
  }).join('') + (filters.length ? '<button class="t-link" data-flt-clear="1">Clear all</button>' : '');
}
fltBar.addEventListener('click', e => {
  const d = e.target.closest('[data-flt-del]');
  if (d) { const i = Number(d.dataset.fltDel); closeFilterPop(); filters.splice(i, 1); afterFilterChange(); return; }
  const ed = e.target.closest('[data-flt-edit]');
  if (ed) { const i = Number(ed.dataset.fltEdit); if (popIndex === i) closeFilterPop(); else openFilterPop(i, ed.closest('.flt-chip')); return; }
  if (e.target.closest('[data-flt-clear]')) { closeFilterPop(); filters = []; afterFilterChange(); }
});

// The settings of one filter, under its chip
let popQuery = '';
function popOpen() { return fltPop.classList.contains('open'); }
function closeFilterPop() {
  if (!popOpen() && popIndex < 0) return;
  fltPop.classList.remove('open');
  popIndex = -1;
  popQuery = '';
  fltBar.querySelectorAll('.flt-chip').forEach(c => c.classList.remove('open'));
}
function openFilterPop(i, anchor) {
  popIndex = i;
  popQuery = '';
  renderFilterPop();
  fltPop.classList.add('open');
  fltBar.querySelectorAll('.flt-chip').forEach(c => c.classList.toggle('open', Number(c.dataset.flt) === i));
  const r = (anchor || document.getElementById('btnFilter')).getBoundingClientRect();
  const w = fltPop.offsetWidth;
  fltPop.style.left = Math.max(10, Math.min(window.innerWidth - w - 10, r.left)) + 'px';
  fltPop.style.top = (r.bottom + 6) + 'px';
  const first = fltPop.querySelector('input:not([type=checkbox]):not([type=radio])');
  if (first) setTimeout(() => first.focus({ preventScroll: true }), 0);
}
function renderFilterPop() {
  const flt = filters[popIndex];
  const f = flt && anyField(flt.fieldId);
  if (!f) { closeFilterPop(); return; }
  let body = '';
  if (flt.values) {
    const pool = filterPool(popIndex);
    const counts = valueCounts(f, pool);
    const labels = valueLabels(f);
    const want = new Set(flt.values);
    // After another filter or a search: only the values those titles have (and any ticked)
    const keys = [...labels.keys()].filter(k => !pool || counts.get(k) || want.has(k))
      .sort((a, b) => labels.get(a).localeCompare(labels.get(b), undefined, { numeric: true }));
    const q = fold(popQuery);
    const item = (k, label) => `<label class="fp-item"><input type="checkbox" data-fp-val="${esc(k)}"${want.has(k) ? ' checked' : ''}><span class="fp-lab">${esc(label)}</span><span class="fp-n">${counts.get(k) || 0}</span></label>`;
    body = `${keys.length > 12 ? `<input class="mi-input fp-q" id="fpQ" placeholder="Find a value…" value="${esc(popQuery)}" spellcheck="false">` : ''}
      <div class="fp-list mi-scroll">${keys.filter(k => !q || k.includes(q)).map(k => item(k, labels.get(k))).join('')}
      ${(!q || '(blank)'.includes(q)) && (!pool || counts.get('') || want.has('')) ? item('', '(blank)') : ''}</div>
      ${pool ? `<div class="fp-note">Values in the ${plural(pool.length, 'title')} left by ${popIndex ? (popIndex === 1 ? 'the filter' : 'the filters') + ' before this one' : 'the search'}${popIndex && searchEl.value.trim() ? ' and the search' : ''}.</div>` : ''}
      <div class="fp-note" id="fpTicked">${flt.values.length ? `Titles with any of the ${flt.values.length} ticked.` : 'Tick the values to show.'}</div>`;
  } else if (flt.text != null) {
    body = f.id === '@notSince'
      ? `<input class="mi-input" id="fpText" placeholder="A year (2022) or a date" value="${esc(flt.text)}" spellcheck="false">
         <div class="fp-note">Titles last performed before then, and titles never performed. Counts the history and the Last performed field.</div>`
      : `<input class="mi-input" id="fpText" placeholder="Contains…" value="${esc(flt.text)}" spellcheck="false">`;
  } else if (flt.yes != null) {
    body = `<label class="fp-item"><input type="radio" name="fpYes" data-fp-yes="1"${flt.yes ? ' checked' : ''}><span class="fp-lab">Yes (ticked)</span></label>
            <label class="fp-item"><input type="radio" name="fpYes" data-fp-yes="0"${flt.yes ? '' : ' checked'}><span class="fp-lab">No</span></label>`;
  } else {
    const ph = f.type === 'duration' ? 'm:ss' : f.type === 'date' ? 'm/d/yyyy' : 'number';
    body = `<div class="fp-range"><label><span class="mi-label">From</span><input class="mi-input" id="fpMin" value="${esc(flt.min)}" placeholder="${ph}" spellcheck="false"></label>
            <label><span class="mi-label">To</span><input class="mi-input" id="fpMax" value="${esc(flt.max)}" placeholder="${ph}" spellcheck="false"></label></div>
            <div class="fp-note">Either can be left empty. Titles with no ${esc(f.name.toLowerCase())} are left out.</div>`;
  }
  fltPop.innerHTML = `<div class="fp-title">${esc(f.name)}</div>${body}
    <div class="fp-foot"><button class="mi-btn sm-btn" data-fp="remove">Remove Filter</button><div class="tb-fill"></div><button class="mi-btn mi-btn-go sm-btn" data-fp="done">Done</button></div>`;
}
function popFilterChanged() {
  renderFilterBar();
  renderSavedBtn();
  stickyId = null;
  renderLibList();
}
fltPop.addEventListener('input', e => {
  const flt = filters[popIndex];
  if (!flt) return;
  const el = e.target;
  if (el.id === 'fpQ') {
    popQuery = el.value;
    const pos = el.selectionStart;
    renderFilterPop();
    const q = document.getElementById('fpQ');
    if (q) { q.focus({ preventScroll: true }); try { q.setSelectionRange(pos, pos); } catch (_) {} }
    return;
  }
  if (el.id === 'fpText') { flt.text = el.value; popFilterChanged(); return; }
  if (el.id === 'fpMin') { flt.min = el.value; popFilterChanged(); return; }
  if (el.id === 'fpMax') { flt.max = el.value; popFilterChanged(); return; }
});
fltPop.addEventListener('change', e => {
  const flt = filters[popIndex];
  if (!flt) return;
  const el = e.target;
  if (el.dataset.fpVal != null) {
    const k = el.dataset.fpVal;
    const set = new Set(flt.values);
    if (el.checked) set.add(k); else set.delete(k);
    flt.values = [...set];
    const note = document.getElementById('fpTicked');
    if (note) note.textContent = flt.values.length ? `Titles with any of the ${flt.values.length} ticked.` : 'Tick the values to show.';
    popFilterChanged();
    return;
  }
  if (el.dataset.fpYes != null) { flt.yes = el.dataset.fpYes === '1'; popFilterChanged(); }
});
fltPop.addEventListener('click', e => {
  const b = e.target.closest('[data-fp]');
  if (!b) return;
  if (b.dataset.fp === 'done') { closeFilterPop(); renderFilterBar(); return; }
  if (b.dataset.fp === 'remove') { const i = popIndex; closeFilterPop(); filters.splice(i, 1); afterFilterChange(); }
});
fltPop.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') { e.preventDefault(); closeFilterPop(); renderFilterBar(); }
});

// ── Saved searches ────────────────────────────────────────────────────
const savedWrap = document.getElementById('savedWrap');
const savedMenu = document.getElementById('savedMenu');
function snapNow() { return JSON.stringify({ q: searchEl.value.trim(), filters }); }
function savedMenuOpen() { return savedWrap.classList.contains('open'); }
function renderSavedBtn() {
  const s = activeSaved && doc.searches.find(x => x.id === activeSaved.id);
  if (!s) activeSaved = null;
  const changed = s && snapNow() !== activeSaved.snap;
  const b = document.getElementById('btnSaved');
  b.innerHTML = `${s ? esc('Saved: ' + s.name) + (changed ? ' •' : '') : 'Saved'} <span class="menu-caret">▾</span>`;
  b.classList.toggle('active', !!s);
  b.title = s ? (changed ? `“${s.name}”, changed since it was chosen` : `The saved search “${s.name}”`) : 'Saved searches';
}
function renderSavedMenu() {
  const s = activeSaved && doc.searches.find(x => x.id === activeSaved.id);
  const changed = s && snapNow() !== activeSaved.snap;
  const canSave = searching();
  savedMenu.innerHTML =
    (doc.searches.length ? doc.searches.map(x => `<div class="saved-row"><button class="menu-item" role="menuitem" data-saved="${esc(x.id)}"><span>${esc(x.name)}</span><span class="menu-hint">${esc(savedHint(x))}</span></button><button class="saved-x" data-saved-del="${esc(x.id)}" title="Delete this saved search">✕</button></div>`).join('')
      : '<div class="menu-note">No saved searches yet. Search or filter, then save it here.</div>') +
    '<div class="menu-sep"></div>' +
    (changed ? `<button class="menu-item" role="menuitem" data-saved-act="update"><span>Update “${esc(s.name)}”</span><span class="menu-hint">with what’s shown</span></button>` : '') +
    `<button class="menu-item" role="menuitem" data-saved-act="save"${canSave ? '' : ' disabled'}><span>Save This Search…</span><span class="menu-hint">${canSave ? 'the search and filters' : 'search or filter first'}</span></button>` +
    `<button class="menu-item" role="menuitem" data-saved-act="all"${canSave ? '' : ' disabled'}><span>Show All Titles</span><span class="menu-hint">clear the search</span></button>`;
}
function savedHint(x) {
  const bits = [];
  if (x.q) bits.push(`“${x.q}”`);
  if (x.filters.length) bits.push(plural(x.filters.length, 'filter'));
  return bits.join(' + ');
}
document.getElementById('btnSaved').addEventListener('click', e => {
  e.stopPropagation();
  const open = !savedMenuOpen();
  if (open) { renderSavedMenu(); setMenuOpen(fltWrap, 'btnFilter', false); closeFilterPop(); }
  setMenuOpen(savedWrap, 'btnSaved', open);
});
savedMenu.addEventListener('click', async e => {
  const del = e.target.closest('[data-saved-del]');
  if (del) {
    e.stopPropagation();
    const s = doc.searches.find(x => x.id === del.dataset.savedDel);
    setMenuOpen(savedWrap, 'btnSaved', false);
    if (!s) return;
    const ok = await ask(`Delete the saved search “${s.name}”?`, 'Only the saved search goes; no titles change.',
      [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
    if (!ok) return;
    doc.searches = doc.searches.filter(x => x !== s);
    markDirty();
    renderSavedBtn();
    return;
  }
  const pick = e.target.closest('[data-saved]');
  if (pick) { setMenuOpen(savedWrap, 'btnSaved', false); applySaved(pick.dataset.saved); return; }
  const act = e.target.closest('[data-saved-act]');
  if (!act || act.disabled) return;
  setMenuOpen(savedWrap, 'btnSaved', false);
  if (act.dataset.savedAct === 'save') saveSearch();
  else if (act.dataset.savedAct === 'update') updateSaved();
  else if (act.dataset.savedAct === 'all') { searchEl.value = ''; filters = []; activeSaved = null; closeFilterPop(); afterFilterChange(); }
});
function applySaved(id) {
  const s = doc.searches.find(x => x.id === id);
  if (!s) return;
  closeFilterPop();
  searchEl.value = s.q;
  filters = JSON.parse(JSON.stringify(s.filters)).filter(x => anyField(x.fieldId));
  activeSaved = { id: s.id, snap: snapNow() };
  if (mode !== 'lib') setMode('lib');
  afterFilterChange();
}
async function saveSearch() {
  const cur = activeSaved && doc.searches.find(x => x.id === activeSaved.id);
  const name = await promptText('Save This Search', 'A name for it, e.g. “SSA under 4 minutes” or “Holiday, not sung lately”.', cur ? cur.name : '', 'Save');
  if (!name) return;
  let s = doc.searches.find(x => fold(x.name) === fold(name));
  if (s) {
    const ok = await ask(`Replace the saved search “${s.name}”?`, 'It will search and filter as the list does now.',
      [{ label: 'Cancel', value: false }, { label: 'Replace', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
  } else {
    s = { id: uid(), name, q: '', filters: [] };
    doc.searches.push(s);
  }
  s.q = searchEl.value.trim();
  s.filters = JSON.parse(JSON.stringify(filters));
  activeSaved = { id: s.id, snap: snapNow() };
  markDirty();
  renderSavedBtn();
  toast(`Saved search “${s.name}”`, 'ok');
}
function updateSaved() {
  const s = activeSaved && doc.searches.find(x => x.id === activeSaved.id);
  if (!s) return;
  s.q = searchEl.value.trim();
  s.filters = JSON.parse(JSON.stringify(filters));
  activeSaved.snap = snapNow();
  markDirty();
  renderSavedBtn();
  toast(`Updated “${s.name}”`, 'ok');
}

// Menus and the filter settings close on a click elsewhere
document.addEventListener('pointerdown', e => {
  if (fltMenuOpen() && !fltWrap.contains(e.target)) setMenuOpen(fltWrap, 'btnFilter', false);
  if (savedMenuOpen() && !savedWrap.contains(e.target)) setMenuOpen(savedWrap, 'btnSaved', false);
  if (popOpen() && !fltPop.contains(e.target) && !fltBar.contains(e.target)) { closeFilterPop(); renderFilterBar(); }
}, true);

// ── Toolbar and keys ──────────────────────────────────────────────────
document.getElementById('btnAddTitle').addEventListener('click', addTitle);

function libKeydown(e, ctrl) {
  if (fltMenuOpen() || savedMenuOpen()) {
    setMenuOpen(fltWrap, 'btnFilter', false);
    setMenuOpen(savedWrap, 'btnSaved', false);
    if (e.key === 'Escape') { e.preventDefault(); return true; }
  }
  if (popOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); closeFilterPop(); renderFilterBar(); return true; }
    return fltPop.contains(e.target);
  }
  if (mode !== 'lib') return false;
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); addTitle(); return true; }
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); searchEl.focus({ preventScroll: true }); searchEl.select(); return true; }
  if (e.key === 'Escape' && e.target === searchEl && searchEl.value) {
    e.preventDefault(); searchEl.value = ''; stickyId = null; renderLibList(); renderSavedBtn(); return true;
  }
  if (isField(e.target)) return false;
  // ↑ / ↓ step through the list
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const list = visibleTitles();
    if (!list.length) return true;
    e.preventDefault();
    let i = list.findIndex(t => t.id === selectedId);
    i = i < 0 ? (e.key === 'ArrowDown' ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    selectTitle(list[i].id, true);
    return true;
  }
  return false;
}
