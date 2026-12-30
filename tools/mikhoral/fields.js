'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: the Fields view (Scope §4a)
   - The library's card: organization, notes, folder, saved import mappings
   - The fields (columns): add, rename, change type, choice options,
     show as a column, hide, reorder, delete. The built-in fields (Title,
     Location, Copies owned, Copy mode) can be renamed but not deleted.
   ════════════════════════════════════════════════════════════════════ */

const fieldsListEl = document.getElementById('fieldsList');
const fieldCardEl  = document.getElementById('fieldCard');
let selField = 'lib';            // 'lib' (the library's card) or a field id

function fieldsReset() { selField = 'lib'; }

// The Library view draws again next time it shows; values for searching are worked out again
function fieldsChanged() {
  if (typeof searchCache !== 'undefined') searchCache.clear();
  if (typeof filters !== 'undefined') filters = filters.filter(x => anyField(x.fieldId));
  markDirty();
}

function filledCount(f) { return doc.titles.reduce((n, t) => n + (isBlank(t.v[f.id]) ? 0 : 1), 0); }
function badCount(f) { return doc.titles.reduce((n, t) => n + (badValue(f.type, t.v[f.id]) ? 1 : 0), 0); }

// ── The list ──────────────────────────────────────────────────────────
function renderFieldsList() {
  document.getElementById('fieldsCount').textContent = plural(doc.fields.length, 'field');
  const nFiles = doc.titles.reduce((n, t) => n + t.files.length, 0);
  fieldsListEl.innerHTML = `
    <div class="t-row t-file${selField === 'lib' ? ' sel' : ''}" data-fsel="lib">
      <span class="t-icon">▣</span><span class="t-name">${esc(doc.name || DEFAULT_NAME)}</span>
      <span class="t-meta">${esc(plural(doc.titles.length, 'title'))}${nFiles ? ' · ' + esc(plural(nFiles, 'file')) : ''}</span></div>
    ${doc.fields.map((f, i) => `
    <div class="t-row t-field${selField === f.id ? ' sel' : ''}${f.hidden ? ' hidden-f' : ''}" data-fsel="${esc(f.id)}">
      <span class="t-num">${i + 1}</span>
      <span class="t-name">${esc(f.name)}</span>
      ${isBuiltinRole(f.role) ? '<span class="f-badge" title="Built in: can be renamed, not deleted">built in</span>' : ''}
      ${f.hidden ? '<span class="f-badge dim" title="Kept in the file; not shown on cards or in the list">hidden</span>' : (f.list || f.role === 'title') ? '<span class="f-badge" title="Shown as a column in the Library list">column</span>' : ''}
      <span class="t-meta">${esc(typeLabel(f.type))}</span>
    </div>`).join('')}`;
}
fieldsListEl.addEventListener('click', e => {
  const row = e.target.closest('[data-fsel]');
  if (!row) return;
  selField = row.dataset.fsel;
  renderFields();
});

function renderFields() {
  if (selField !== 'lib' && !fieldById(selField)) selField = 'lib';
  renderFieldsList();
  renderFieldCard();
}

// ── The library's card ────────────────────────────────────────────────
function libCardHtml() {
  const nFiles = doc.titles.reduce((n, t) => n + t.files.length, 0);
  return `
    <div class="cc-head"><div class="cc-title">${esc(doc.name || DEFAULT_NAME)}</div><div class="cc-sub">Library</div></div>
    <div class="f-row"><span class="mi-label">File name</span><div class="f-static">${esc(doc.name || DEFAULT_NAME)}<span class="f-hint inline">${docPath ? 'File ▸ Save As… gives it a new name' : 'Not saved yet'}</span></div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Organization</span>
      <div><input class="mi-input" data-lf="org" value="${esc(doc.org)}" placeholder="e.g. Central High School Choirs" spellcheck="false">
      <div class="f-hint">Shown under the MiKhoral name, and printed on labels.</div></div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-lf="notes" rows="3" placeholder="Anything about this library">${esc(doc.notes)}</textarea></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Folder</span>
      <div>${docPath ? `<div class="f-static mono-path" title="${esc(docPath)}">${esc(docPath.replace(/[\\/][^\\/]+$/, ''))}</div>
        <div class="cc-actions"><button class="mi-btn" data-lact="folder">Open Library Folder</button></div>
        <div class="f-hint">Next to the library file: <b>scores</b> (octavo PDFs), <b>recordings</b>, <b>part tracks</b>, <b>programs</b> and <b>reports</b>.</div>`
      : '<div class="f-hint">Made when the library is first saved: a folder named after it, holding the library file, scores, recordings, part tracks, programs and reports.</div>'}</div></div>
    <div class="f-sep"></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">ID letters</span>
      <div><input class="mi-input id-letters" data-lf="idLetters" value="${esc(doc.idLetters)}" maxlength="4" spellcheck="false">
        <span class="f-hint inline">next ID: ${esc(makeTid(doc.idLetters, doc.nextId))} · copies: ${esc(fmtCopyId(makeTid(doc.idLetters, doc.nextId), 1))}…</span>
        <div class="f-hint">Every title’s ID starts with these (its folder label); a copy is the title’s ID and its number. Letters keep library IDs apart from student ID numbers. Changing them gives new titles the new letters; IDs already made keep theirs.</div>
        ${unprintedOtherLetters() ? `<div class="cc-actions"><button class="mi-btn" data-lact="reletter" title="Titles whose labels haven’t been printed get the new letters (same numbers)">Re-letter Unprinted IDs (${unprintedOtherLetters()})</button></div>` : ''}</div></div>
    ${mikastCardHtml()}
    <div class="f-row top"><span class="mi-label" style="padding-top:2px">Worked out</span>
      <div><div class="calc-cols">${CALC_DEFS.filter(d => !d.filterOnly).map(d => `<label class="f-check" title="${esc(d.hint)}"><input type="checkbox" data-calc="${d.id}"${doc.calcCols.includes(d.id) ? ' checked' : ''}> ${esc(d.name)}</label>`).join('')}</div>
        <div class="f-hint">Columns MiKhoral works out from the copies, loans and performance history, shown in the Library list. They can be sorted and filtered, not typed.</div></div></div>
    <div class="f-row"><span class="mi-label">Performed recently</span><div class="f-val"><input class="mi-input num-in recent-in" data-lf="recentYears" value="${esc(doc.recentYears)}" inputmode="numeric" spellcheck="false"><span class="f-hint inline">years: a program flags a title performed within this many</span></div></div>
    <div class="f-sep"></div>
    <div class="f-row"><span class="mi-label">In this library</span><div class="f-static">${esc(plural(doc.titles.length, 'title'))} · ${esc(plural(doc.fields.length, 'field'))} · ${esc(plural(nFiles, 'attached file'))} · ${esc(plural(doc.searches.length, 'saved search', 'saved searches'))}</div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Import mappings</span>
      <div>${doc.importMaps.length ? `<div class="cc-list">${doc.importMaps.map(m => `<div class="cc-item"><span class="t-name">${esc(m.name)}</span><span class="t-meta">${esc(plural(Object.keys(m.map).length, 'column'))}</span><button class="mi-btn sm-btn x-btn" data-lmap-del="${esc(m.id)}" title="Forget this mapping">✕</button></div>`).join('')}</div>
        <div class="f-hint">A CSV with the same columns is matched the same way next time.</div>`
      : '<div class="f-hint">None yet. Import Titles remembers how a CSV’s columns were matched, so the next one with the same columns needs one click.</div>'}</div></div>`;
}

// ── A field's card ────────────────────────────────────────────────────
function fieldCardHtml(f) {
  const i = doc.fields.indexOf(f);
  const builtin = isBuiltinRole(f.role);
  const fixedType = f.role === 'title' || f.role === 'copyMode' || f.role === 'copies';
  const filled = filledCount(f), bad = badCount(f);
  const usesOptions = f.type === 'choice' || f.type === 'tags';
  return `
    <div class="cc-head"><div class="cc-title" id="fcName">${esc(f.name)}</div><div class="cc-sub">${esc(typeLabel(f.type))}${builtin ? ' · built in' : ''}</div></div>
    <div class="f-row"><span class="mi-label">Name</span><input class="mi-input" data-ff="name" value="${esc(f.name)}" spellcheck="false"></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Type</span>
      <div><select class="mi-select" data-ff="type"${fixedType ? ' disabled title="This field’s type is fixed"' : ''}>${FIELD_TYPES.map(t => `<option value="${t.id}"${t.id === f.type ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</select>
      <div class="f-hint">${esc((FIELD_TYPES.find(t => t.id === f.type) || {}).hint || '')}</div></div></div>
    ${usesOptions ? `<div class="f-row top"><span class="mi-label" style="padding-top:6px">${f.type === 'tags' ? 'Suggested tags' : 'Choices'}</span>
      <div>${f.role === 'copyMode' ? `<div class="f-static">${COPY_MODES.map(esc).join(' · ')}</div><div class="f-hint">Fixed: check-out works one of these two ways.</div>`
        : `<textarea class="mi-input" data-ff="options" rows="5" placeholder="One per line" spellcheck="false">${esc(f.options.join('\n'))}</textarea>
           <div class="f-hint">Offered as you type. Any other value can still be typed.</div>
           <div class="cc-actions"><button class="mi-btn" data-fact="used" title="Add every value the titles already have">Add the Values in Use</button></div>`}</div></div>` : ''}
    <div class="f-row"><span class="mi-label">In the list</span>
      <label class="f-check${f.role === 'title' || f.hidden ? ' static' : ''}"><input type="checkbox" data-ff="list"${f.list || f.role === 'title' ? ' checked' : ''}${f.role === 'title' || f.hidden ? ' disabled' : ''}> Show as a column in the Library list</label></div>
    <div class="f-row"><span class="mi-label">Hidden</span>
      <label class="f-check${f.role === 'title' ? ' static' : ''}" title="Kept in the file and in CSV exports; not shown on cards, in the list or in searches"><input type="checkbox" data-ff="hidden"${f.hidden ? ' checked' : ''}${f.role === 'title' ? ' disabled' : ''}> Hide this field (its values are kept)</label></div>
    ${!f.role || f.role === 'lastPerformed' ? `<div class="f-row top"><span class="mi-label" style="padding-top:2px">Performances</span><div>
      <label class="f-check${lastPerfTaken(f) ? ' static' : ''}"><input type="checkbox" data-ff="lastPerformed"${f.role === 'lastPerformed' ? ' checked' : ''}${lastPerfTaken(f) ? ' disabled' : ''}> This field is the last time a title was performed (a year or a date)</label>
      ${lastPerfTaken(f) ? `<div class="f-hint">“${esc(lastPerfTaken(f).name)}” is that field now.</div>` : ''}</div></div>` : ''}
    ${ROLE_INFO[f.role] ? `<div class="f-row top"><span class="mi-label" style="padding-top:2px">Used for</span><div class="f-hint" style="margin:0">${esc(ROLE_INFO[f.role])}</div></div>` : ''}
    <div class="f-row"><span class="mi-label">Filled in</span><div class="f-static">${filled} of ${doc.titles.length} titles${bad ? ` <span class="warn">· ${bad} can’t be read as ${esc(typeLabel(f.type).toLowerCase())}</span>` : ''}</div></div>
    <div class="cc-actions card-foot-actions">
      <button class="mi-btn" data-fact="up"${i <= 0 ? ' disabled' : ''} title="Earlier on the card and in the list">▲ Move Up</button>
      <button class="mi-btn" data-fact="down"${i >= doc.fields.length - 1 ? ' disabled' : ''} title="Later on the card and in the list">▼ Move Down</button>
      <div class="tb-fill"></div>
      ${builtin ? '' : '<button class="mi-btn mi-btn-stop" data-fact="delete">Delete Field</button>'}
    </div>`;
}

function renderFieldCard() {
  const f = selField === 'lib' ? null : fieldById(selField);
  fieldCardEl.innerHTML = f ? fieldCardHtml(f) : libCardHtml();
  fieldCardEl.dataset.fid = f ? f.id : '';
}

// ── Editing ───────────────────────────────────────────────────────────
fieldCardEl.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.lf === 'idLetters' || el.dataset.lf === 'recentYears') return;      // checked when the box is left
  if (el.dataset.lf) {
    doc[el.dataset.lf] = el.value;
    markDirty();
    if (el.dataset.lf === 'org') renderHeader();
    return;
  }
  const f = fieldById(fieldCardEl.dataset.fid);
  if (!f || !el.dataset.ff) return;
  if (el.dataset.ff === 'name') {
    f.name = el.value;
    document.getElementById('fcName').textContent = f.name || 'Field';
    const row = fieldsListEl.querySelector(`[data-fsel="${CSS.escape(f.id)}"] .t-name`);
    if (row) row.textContent = f.name;
    fieldsChanged();
  } else if (el.dataset.ff === 'options') {
    f.options = splitTags(el.value.split('\n'));
    markDirty();
  }
});
// Another field already holds the Last performed role
function lastPerfTaken(f) { const o = fieldByRole('lastPerformed'); return o && o !== f ? o : null; }
// Titles whose ID has other letters and whose labels were never printed
function unprintedOtherLetters() {
  return doc.titles.filter(t => t.tid && idLettersOf(t.tid) !== doc.idLetters && classifyId(t.tid) === 'lettered' && !t.tidPrinted && !t.copies.some(c => c.printed)).length;
}
fieldCardEl.addEventListener('change', async e => {
  const el = e.target;
  if (el.dataset.calc) {
    const id = el.dataset.calc;
    doc.calcCols = doc.calcCols.filter(x => x !== id);
    if (el.checked) doc.calcCols.push(id);
    markDirty();
    return;
  }
  if (el.dataset.lf === 'idLetters') {
    const v = normId(el.value);
    if (!ID_LETTERS_RX.test(v)) { toast('Use 1 to 4 letters, A to Z.', 'err'); el.value = doc.idLetters; return; }
    if (v !== doc.idLetters) { doc.idLetters = v; markDirty(); }
    renderFieldCard();
    return;
  }
  if (el.dataset.lf === 'recentYears') {
    const n = Math.floor(Number(el.value));
    if (!(n >= 1 && n <= 20)) { toast('Type a number of years from 1 to 20.', 'err'); el.value = doc.recentYears; return; }
    doc.recentYears = n;
    markDirty();
    return;
  }
  if (el.dataset.lf) {
    const v = el.dataset.lf === 'notes' ? el.value.replace(/\s+$/, '') : el.value.trim();
    if (v !== el.value) el.value = v;
    doc[el.dataset.lf] = v;
    renderHeader();
    return;
  }
  const f = fieldById(fieldCardEl.dataset.fid);
  if (!f || !el.dataset.ff) return;
  const k = el.dataset.ff;
  if (k === 'name') {
    let v = el.value.trim().replace(/\s+/g, ' ');
    if (!v) v = 'Field';
    if (doc.fields.some(x => x !== f && fold(x.name) === fold(v))) {
      toast(`There is already a field named “${v}”. Two fields with one name are hard to tell apart in imports and exports.`, 'note');
    }
    f.name = v;
    el.value = v;
    fieldsChanged();
    renderFields();
  } else if (k === 'options') {
    el.value = f.options.join('\n');
  } else if (k === 'list') {
    f.list = !!el.checked;
    fieldsChanged();
    renderFieldsList();
  } else if (k === 'hidden') {
    f.hidden = !!el.checked;
    fieldsChanged();
    renderFields();
  } else if (k === 'lastPerformed') {
    if (el.checked && lastPerfTaken(f)) { el.checked = false; return; }
    f.role = el.checked ? 'lastPerformed' : '';
    markDirty();
    if (typeof searchCache !== 'undefined') searchCache.clear();
    renderFields();
  } else if (k === 'type') {
    const ok = await changeType(f, el.value);
    if (!ok) el.value = f.type;
    renderFields();
  }
});

// Changing a field's type keeps every value: Tags are split / joined, Yes / No read from the words;
// values the new type can't read are kept as typed and marked
async function changeType(f, type) {
  type = okType(type);
  if (type === f.type) return true;
  const filled = doc.titles.filter(t => !isBlank(t.v[f.id]));
  const after = filled.map(t => tidyValue(type, coerceValue(type, t.v[f.id])));
  const unread = after.filter(v => badValue(type, v)).length;
  const lost = type === 'yesno' ? filled.filter((t, i) => after[i] === false).length : 0;
  if (filled.length) {
    const lines = [`${plural(filled.length, 'title')} ${filled.length === 1 ? 'has' : 'have'} a value here.`];
    if (f.type === 'tags' && type !== 'tags') lines.push('Several tags become one value, joined with “;”.');
    if (type === 'tags' && f.type !== 'tags') lines.push('Values with commas or semicolons are split into separate tags.');
    if (type === 'yesno') lines.push(`Words like yes, y, x, true or 1 become a tick${lost ? `; the other ${lost} (“${str(filled[after.indexOf(false)].v[f.id]).slice(0, 30)}”…) are cleared` : ''}.`);
    if (unread) lines.push(`${unread} can’t be read as ${typeLabel(type).toLowerCase()}: they are kept as typed and marked ⚠.`);
    const ok = await ask(`Change “${f.name}” to ${typeLabel(type)}?`, lines.join('\n'),
      [{ label: 'Cancel', value: false }, { label: 'Change', value: true, cls: lost ? 'mi-btn-red' : 'mi-btn-go' }], false);
    if (!ok) return false;
  }
  filled.forEach((t, i) => { if (isBlank(after[i])) delete t.v[f.id]; else t.v[f.id] = after[i]; });
  // Choices carry over as suggested tags and back
  if ((type === 'choice' || type === 'tags') && !(f.type === 'choice' || f.type === 'tags')) f.options = [];
  f.type = type;
  if (typeof filters !== 'undefined') filters = filters.filter(x => x.fieldId !== f.id);       // its filter's kind may have changed
  doc.searches.forEach(s => { s.filters = s.filters.filter(x => x.fieldId !== f.id || filterKindOf(x) === filterKind(type) || (filterKindOf(x) === 'text' && filterKind(type) === 'values')); });
  fieldsChanged();
  return true;
}
function filterKindOf(x) { return x.values ? 'values' : x.text != null ? 'text' : x.yes != null ? 'yesno' : 'range'; }

fieldCardEl.addEventListener('click', async e => {
  const lm = e.target.closest('[data-lmap-del]');
  if (lm) {
    doc.importMaps = doc.importMaps.filter(m => m.id !== lm.dataset.lmapDel);
    markDirty();
    renderFieldCard();
    return;
  }
  const la = e.target.closest('[data-lact]');
  if (la && la.dataset.lact === 'folder') { document.getElementById('miFolder').click(); return; }
  if (la && la.dataset.lact === 'reletter') { reletter(); return; }
  const b = e.target.closest('[data-fact]');
  const f = fieldById(fieldCardEl.dataset.fid);
  if (!b || !f) return;
  const act = b.dataset.fact;
  if (act === 'up' || act === 'down') {
    const i = doc.fields.indexOf(f), j = i + (act === 'up' ? -1 : 1);
    if (j < 0 || j >= doc.fields.length) return;
    doc.fields.splice(i, 1);
    doc.fields.splice(j, 0, f);
    fieldsChanged();
    renderFields();
  } else if (act === 'used') {
    const have = new Set(f.options.map(fold));
    let n = 0;
    for (const t of doc.titles) {
      const v = t.v[f.id];
      (Array.isArray(v) ? v : [v]).forEach(x => { const s = str(x).trim(); if (s && !have.has(fold(s))) { have.add(fold(s)); f.options.push(s); n++; } });
    }
    f.options.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (n) markDirty();
    toast(n ? `${plural(n, 'value')} added.` : 'Every value in use is already on the list.', n ? 'ok' : 'note');
    renderFieldCard();
  } else if (act === 'delete') {
    deleteField(f);
  }
});

async function deleteField(f) {
  if (isBuiltinRole(f.role)) return;
  const n = filledCount(f);
  const inSaved = doc.searches.filter(s => s.filters.some(x => x.fieldId === f.id)).length;
  const ok = await ask(`Delete the field “${f.name}”?`,
    (n ? `Its values on ${plural(n, 'title')} are deleted too. To keep them out of sight instead, tick Hidden. ` : 'No title has a value in it. ') +
    (inSaved ? `${plural(inSaved, 'saved search', 'saved searches')} filter${inSaved === 1 ? 's' : ''} by it; that filter goes. ` : '') +
    (ROLE_INFO[f.role] ? `\n\nMiKhoral uses this field: ${ROLE_INFO[f.role]}` : ''),
    [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const i = doc.fields.indexOf(f);
  doc.fields = doc.fields.filter(x => x !== f);
  doc.titles.forEach(t => { delete t.v[f.id]; });
  doc.searches.forEach(s => { s.filters = s.filters.filter(x => x.fieldId !== f.id); });
  doc.importMaps.forEach(m => { Object.keys(m.map).forEach(h => { if (m.map[h] === f.id) delete m.map[h]; }); });
  if (typeof sortBy !== 'undefined' && sortBy.fid === f.id) { loadSort(); resortList(); }
  fieldsChanged();
  const next = doc.fields[i] || doc.fields[i - 1];
  selField = next ? next.id : 'lib';
  renderFields();
}

async function reletter() {
  const list = doc.titles.filter(t => t.tid && idLettersOf(t.tid) !== doc.idLetters && classifyId(t.tid) === 'lettered' && !t.tidPrinted && !t.copies.some(c => c.printed));
  if (!list.length) return;
  const ex = list[0];
  const ok = await ask(`Give ${plural(list.length, 'title')} the letters ${doc.idLetters}?`,
    `Same numbers, new letters: ${ex.tid} becomes ${doc.idLetters + ex.tid.slice(idLettersOf(ex.tid).length)}. Only titles whose labels haven’t been printed. An ID already taken is left as it is.`,
    [{ label: 'Cancel', value: false }, { label: 'Re-letter', value: true, cls: 'mi-btn-go' }], false);
  if (!ok) return;
  const used = new Set([...doc.titles.map(t => t.tid), ...(doc.boxes || []).map(b => b.id)]);
  let n = 0;
  list.forEach(t => {
    const id = doc.idLetters + t.tid.slice(idLettersOf(t.tid).length);
    if (used.has(id)) return;
    used.delete(t.tid); used.add(id);
    t.tid = id; n++;
  });
  if (typeof searchCache !== 'undefined') searchCache.clear();
  markDirty();
  renderFieldCard();
  toast(`${plural(n, 'title')} re-lettered.`, 'ok');
}

function addField() {
  if (mode !== 'fields') setMode('fields');
  let name = 'New field', n = 2;
  while (doc.fields.some(x => fold(x.name) === fold(name))) name = `New field ${n++}`;
  const f = { id: uid(), name, type: 'text', role: '', options: [], list: false, hidden: false };
  const cur = fieldById(selField);
  const at = cur ? doc.fields.indexOf(cur) + 1 : doc.fields.length;
  doc.fields.splice(at, 0, f);
  selField = f.id;
  fieldsChanged();
  renderFields();
  const box = fieldCardEl.querySelector('[data-ff="name"]');
  if (box) { box.focus({ preventScroll: true }); box.select(); }
  const row = fieldsListEl.querySelector(`[data-fsel="${CSS.escape(f.id)}"]`);
  if (row) row.scrollIntoView({ block: 'nearest' });
}
document.getElementById('btnAddField').addEventListener('click', addField);

function fieldsKeydown(e, ctrl) {
  if (mode !== 'fields') return false;
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); addField(); return true; }
  if (isField(e.target)) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const ids = ['lib', ...doc.fields.map(f => f.id)];
    let i = ids.indexOf(selField);
    i = Math.max(0, Math.min(ids.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    selField = ids[i];
    renderFields();
    const row = fieldsListEl.querySelector(`[data-fsel="${CSS.escape(selField)}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
    return true;
  }
  return false;
}
