'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: Import Titles and Export Titles CSV (Scope §4b)
   - A CSV file or pasted cells; each column goes into a field, makes a
     new field, or is skipped
   - Duplicates (same Title + Arranger + Voicing, as far as the CSV has
     them): skip, merge or add, for all or row by row
   - The mapping is remembered by the CSV's headings, so the next file
     with the same columns needs one click
   - Export: all titles or the ones shown, every field, into reports/
   - Phase 2: a column can be the title's ID (a barcode the library already
     uses). Lettered IDs are kept as they are; numbers-only IDs are offered
     letters in front (MiKhoral_Phase2_Plan.md §5)
   ════════════════════════════════════════════════════════════════════ */

const importOverlay = document.getElementById('importOverlay');
const importBody = document.getElementById('importBody');
let im = null;
//  im = { source, pasted, rows, header, fromSheet,
//         cols:[{ name, key, samples[], target: fieldId | 'new' | 'skip', newType, role }],
//         dupMode: 'skip' | 'merge' | 'add', rowModes: Map(row -> mode),
//         usedMap: name of the saved mapping applied, or '', remember, rememberName }
const PREVIEW_MAX = 300;
const DUP_MODES = [{ v: 'skip', label: 'Skip' }, { v: 'merge', label: 'Merge' }, { v: 'add', label: 'Add anyway' }];
// New fields made from these headings show as columns in the list
const LIST_ROLES = ['composer', 'arranger', 'voicing', 'length', 'grade'];

function importOpen() { return importOverlay.classList.contains('open'); }
function openImport(fromSheet) {
  if (mode !== 'lib') setMode('lib');
  im = { source: '', pasted: '', rows: [], header: true, fromSheet: !!fromSheet, cols: [], dupMode: 'skip', rowModes: new Map(),
    usedMap: '', remember: true, rememberName: '',
    idAdd: doc.idLetters || 'K', idKeepNumbers: false, newLetters: '' };
  renderImport();
  importOverlay.classList.add('open');
  setTimeout(() => { const ta = document.getElementById('imPaste'); if (ta) ta.focus({ preventScroll: true }); }, 0);
}
function closeImport() { importOverlay.classList.remove('open'); im = null; }

function setImportText(text, source) {
  im.rows = parseDelimited(text);
  im.source = source;
  im.header = looksLikeHeader(im.rows);
  im.rowModes = new Map();
  im.rememberName = source && source !== 'Pasted text' ? stripExt(source) : 'Pasted list';
  buildCols();
}
function colCount() { return im.rows.reduce((n, r) => Math.max(n, r.length), 0); }
function dataRows() { return im.header ? im.rows.slice(1) : im.rows; }
function mapSig() { return im.header ? im.cols.map(c => c.key).join('|') : 'cols:' + im.cols.length; }

// Each column: its heading, a few values, and where it goes
function buildCols() {
  const n = colCount();
  const head = im.header ? im.rows[0] : [];
  const data = dataRows();
  im.cols = Array.from({ length: n }, (_, c) => {
    const name = im.header && str(head[c]).trim() ? str(head[c]).trim() : `Column ${c + 1}`;
    const values = data.map(r => str(r[c]).trim());
    const role = im.header ? guessRole(name) : '';
    return { name, key: im.header ? fold(name) : 'col' + c, samples: values.filter(Boolean).slice(0, 3), values,
      target: 'skip', newType: guessType(values.slice(0, 400), role), role };
  });
  im.usedMap = '';
  const saved = doc.importMaps.find(m => m.sig === mapSig());
  const used = new Set();
  im.cols.forEach((c, i) => {
    let t = '';
    if (saved && Object.prototype.hasOwnProperty.call(saved.map, c.key)) {
      const m = saved.map[c.key];
      t = m === 'skip' || m === '@tid' ? m : fieldById(m) ? m : '';
    }
    if (!t) {
      if (im.header) {
        const byName = doc.fields.find(f => fold(f.name) === c.key);
        const byRole = c.role && fieldByRole(c.role);
        t = c.role === 'barcode' && !byName ? '@tid' : byName ? byName.id : byRole ? byRole.id : c.name.trim() ? 'new' : 'skip';
      } else {
        t = i === 0 ? titleField().id : 'skip';                   // no headings: the first column is the title
      }
    }
    if (t !== 'new' && t !== 'skip') {
      if (used.has(t)) t = im.header ? 'new' : 'skip';            // a field takes one column
      else used.add(t);
    }
    c.target = t;
  });
  if (saved) { im.usedMap = saved.name; im.rememberName = saved.name; }
  idDefaults();
}

// ── Title IDs from the CSV (Phase 2) ──────────────────────────────────
function tidCol() { return im.cols.find(c => c.target === '@tid') || null; }
function idStats() {
  const c = tidCol();
  const out = { lettered: 0, number: 0, bad: 0, letters: new Map() };
  if (!c) return out;
  c.values.forEach(v => {
    const k = classifyId(v);
    if (!k) return;
    out[k]++;
    if (k === 'lettered') { const L = idLettersOf(v); out.letters.set(L, (out.letters.get(L) || 0) + 1); }
  });
  return out;
}
// Letters for new IDs: a fresh library takes the CSV's (the most used); one with IDs keeps its own
function idDefaults() {
  const st = idStats();
  const top = [...st.letters.entries()].sort((a, b) => b[1] - a[1])[0];
  const fresh = !doc.titles.some(t => t.tid);
  im.newLetters = top && fresh && ID_LETTERS_RX.test(top[0]) ? top[0] : doc.idLetters || 'K';
  im.idAdd = ID_LETTERS_RX.test(im.newLetters) ? im.newLetters : 'K';
}
// The ID a row's cell becomes ('' = refused or empty: a new one is made)
function tidFrom(raw) {
  const v = normId(raw);
  const k = classifyId(v);
  if (k === 'lettered') return v;
  if (k === 'number') return im.idKeepNumbers ? v : (ID_LETTERS_RX.test(im.idAdd) ? im.idAdd : 'K') + v;
  return '';
}
// Each row's ID: { id, note } ('' = a new one will be made). A row can't take an ID another title has,
// or one already taken earlier in the list; a merged row keeps its title's ID when that's been printed.
function planIds(plan) {
  const out = new Map();
  const c = tidCol();
  if (!c) return out;
  const ci = im.cols.indexOf(c);
  const owner = new Map(doc.titles.filter(t => t.tid).map(t => [t.tid, t]));
  const taken = new Set();
  plan.forEach(x => {
    if (x.why || x.mode === 'skip') return;
    const raw = str(x.r[ci]).trim();
    if (!raw) return;
    const id = tidFrom(raw);
    if (!id) { out.set(x.i, { id: '', note: 'refused' }); return; }
    const own = owner.get(id);
    const target = x.dupOf && x.mode === 'merge' ? x.dupOf : null;
    if ((own && own !== target) || taken.has(id) || boxById(id)) { out.set(x.i, { id: '', note: `${id} taken` }); return; }
    if (target && target.tid && target.tid !== id && (target.tidPrinted || target.copies.some(k => k.printed))) { out.set(x.i, { id: target.tid, note: 'kept (labels printed)' }); return; }
    taken.add(id);
    out.set(x.i, { id, note: '' });
  });
  return out;
}
function idBoxHtml() {
  const c = tidCol();
  if (!c) return '';
  const st = idStats();
  const ex = c.values.find(v => classifyId(v) === 'number');
  const letterList = [...st.letters.keys()];
  const choices = [...new Set([...letterList.filter(L => ID_LETTERS_RX.test(L)), doc.idLetters || 'K'])];
  return `<div class="im-ids">
    <div><b>Title IDs</b> from “${esc(c.name)}”: ${[st.lettered ? `${st.lettered} with letters${letterList.length ? ' (' + esc(letterList.slice(0, 4).join(', ')) + ')' : ''}` : '', st.number ? `${st.number} numbers only` : '', st.bad ? `<span class="warn">${st.bad} refused (a dash or other marks: they get new IDs)</span>` : ''].filter(Boolean).join(' · ') || 'none'}. Copies are the ID and their number (…-01, -02).</div>
    ${st.number ? `<div class="im-ids-row">
      <span>Numbers only: put letters in front</span>
      <input class="mi-input im-idadd" id="imIdAdd" value="${esc(im.idAdd)}" maxlength="4" spellcheck="false"${im.idKeepNumbers ? ' disabled' : ''}>
      <span class="im-dim">${ex ? esc(normId(ex)) + ' → ' + esc(im.idKeepNumbers ? normId(ex) : (im.idAdd || 'K') + normId(ex)) : ''}</span>
      <label class="f-check"><input type="checkbox" id="imIdKeep"${im.idKeepNumbers ? ' checked' : ''}> Keep them as numbers</label></div>
      <div class="im-dim">${im.idKeepNumbers ? 'Numbers-only IDs can’t be told apart from student ID numbers in Fast Scan’s borrower box.' : 'Letters keep library IDs apart from student ID numbers when scanning.'}</div>` : ''}
    ${choices.length > 1 ? `<div class="im-ids-row"><span>Letters for new IDs</span><select class="mi-select" id="imNewLetters">${choices.map(L => `<option value="${esc(L)}"${im.newLetters === L ? ' selected' : ''}>${esc(L)}</option>`).join('')}</select></div>` : ''}
  </div>`;
}

// ── The plan: what each row becomes ───────────────────────────────────
function targetField(c) { return c.target !== 'new' && c.target !== 'skip' && c.target !== '@tid' ? fieldById(c.target) : null; }
// The role a column fills: its field's, or the role a new field made from it will take
function colRole(c) {
  const f = targetField(c);
  if (f) return f.role;
  return c.target === 'new' && c.role && !fieldByRole(c.role) ? c.role : '';
}
function dupKeyRoles() {
  return ['title', 'arranger', 'voicing'].filter(role => im.cols.some(c => colRole(c) === role));
}
function existingKey(t, roles) { return roles.map(r => fold(showValue('text', valOf(t, r)))).join('|'); }
function importPlan() {
  const roles = dupKeyRoles();
  const have = new Map();
  if (roles.includes('title')) doc.titles.forEach(t => { const k = existingKey(t, roles); if (!have.has(k)) have.set(k, t); });
  const seen = new Set();
  const tf = titleField();
  const titleCol = im.cols.find(c => c.target === tf.id);
  return dataRows().map((r, i) => {
    const title = titleCol ? str(r[im.cols.indexOf(titleCol)]).trim() : '';
    if (!title) return { i, r, why: 'no title' };
    const key = roles.map(role => {
      const c = im.cols.find(x => colRole(x) === role);
      return fold(str(r[im.cols.indexOf(c)]));
    }).join('|');
    const dupOf = have.get(key) || null;
    const twice = seen.has(key);
    seen.add(key);
    return { i, r, why: '', dupOf, twice, mode: dupOf ? (im.rowModes.get(i) || im.dupMode) : 'add' };
  });
}

// ── The window ────────────────────────────────────────────────────────
function targetOptions(c) {
  const usedBy = new Map(im.cols.filter(x => x !== c && targetField(x)).map(x => [x.target, x.name]));
  return `<option value="skip"${c.target === 'skip' ? ' selected' : ''}>— Skip this column —</option>
    <option value="new"${c.target === 'new' ? ' selected' : ''}>+ New field “${esc(c.name)}”</option>
    <option value="@tid"${c.target === '@tid' ? ' selected' : ''}>Title ID (barcode)${im.cols.some(x => x !== c && x.target === '@tid') ? ' (from ' + esc(im.cols.find(x => x !== c && x.target === '@tid').name) + ')' : ''}</option>
    <optgroup label="Into a field">${doc.fields.map(f => `<option value="${esc(f.id)}"${c.target === f.id ? ' selected' : ''}>${esc(f.name)}${usedBy.has(f.id) ? ' (from ' + esc(usedBy.get(f.id)) + ')' : ''}</option>`).join('')}</optgroup>`;
}
function renderImport() {
  const cols = im.cols;
  const plan = cols.length ? importPlan() : [];
  const tf = titleField();
  const hasTitle = cols.some(c => c.target === tf.id);
  const adds = plan.filter(x => !x.why && x.mode === 'add').length;
  const merges = plan.filter(x => !x.why && x.mode === 'merge').length;
  const dupSkipped = plan.filter(x => x.dupOf && x.mode === 'skip').length;
  const noTitle = plan.filter(x => x.why).length;
  const twice = plan.filter(x => x.twice && !x.dupOf).length;
  const newCols = cols.filter(c => c.target === 'new');
  const shownCols = cols.filter(c => c.target !== 'skip');
  const roles = dupKeyRoles();
  const total = adds + merges;
  const ids = planIds(plan);

  importBody.innerHTML = `
    <div class="modal-title">Import Titles</div>
    <div class="modal-sub">Choose a CSV file, or copy the cells in Excel or Google Sheets and paste them below. Each column goes into a field, becomes a new field, or is skipped.</div>
    <div class="im-top">
      <button class="mi-btn" id="imFile">Choose CSV File…</button>
      <span class="im-note" style="margin:0">${im.source ? esc(im.source) + ` · ${plural(dataRows().length, 'row')}` : 'or paste:'}</span>
      <div class="tb-fill"></div>
      ${cols.length ? `<label class="f-check"><input type="checkbox" id="imHeader" ${im.header ? 'checked' : ''}> First row is column names</label>` : ''}
    </div>
    ${im.source && im.source !== 'Pasted text' ? '' : `<textarea class="mi-input im-paste mi-scroll" id="imPaste" spellcheck="false" placeholder="Paste the list here: one title per line, columns separated by tabs (from a spreadsheet) or commas. A first row of column names helps.">${esc(im.pasted || '')}</textarea>`}
    ${cols.length ? `
    <div class="im-main">
      <div class="im-cols-wrap">
        <div class="im-sec">Columns${im.usedMap ? ` <span class="im-used" title="This CSV has the same columns as one imported before">matched as “${esc(im.usedMap)}”</span>` : ''}</div>
        <div class="im-cols mi-scroll">${cols.map((c, i) => `
          <div class="im-col${c.target === 'skip' ? ' off' : ''}">
            <div class="im-col-name" title="${esc(c.name)}">${esc(c.name)}</div>
            <div class="im-col-sample" title="${esc(c.samples.join(' · '))}">${c.samples.length ? esc(c.samples.join(' · ')) : '<i>empty</i>'}</div>
            <select class="mi-select" data-col="${i}">${targetOptions(c)}</select>
            ${c.target === 'new' ? `<select class="mi-select im-type" data-coltype="${i}" title="The new field's type">${FIELD_TYPES.map(t => `<option value="${t.id}"${t.id === c.newType ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</select>` : ''}
          </div>`).join('')}</div>
      </div>
      <div class="im-prev-wrap mi-scroll"><table class="im-prev"><thead><tr><th></th>${shownCols.map(c => `<th title="${esc(c.target === 'new' ? 'New field' : '')}">${esc(c.target === 'new' ? c.name : c.target === '@tid' ? 'Title ID' : (targetField(c) || {}).name || '')}${c.target === 'new' ? ' <span class="im-new">new</span>' : ''}</th>`).join('')}</tr></thead><tbody>
        ${plan.slice(0, PREVIEW_MAX).map(x => `<tr class="${x.why || x.mode === 'skip' ? 'skip' : ''}">
          <td class="im-why">${x.why ? esc(x.why)
            : x.dupOf ? `<select class="mi-select im-rowmode" data-row="${x.i}" title="Already in the library: “${esc(titleName(x.dupOf))}”">${DUP_MODES.map(m => `<option value="${m.v}"${x.mode === m.v ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}</select>`
            : x.twice ? 'twice in the list' : ''}</td>
          ${shownCols.map(c => {
            if (c.target !== '@tid') return `<td>${esc(str(x.r[cols.indexOf(c)]))}</td>`;
            const pid = ids.get(x.i);
            return `<td class="im-tid">${pid ? (pid.id ? esc(pid.id) : '<span class="im-dim">new ID</span>') + (pid.note ? ` <span class="warn">${esc(pid.note)}</span>` : '') : '<span class="im-dim">new ID</span>'}</td>`;
          }).join('')}</tr>`).join('')}
      </tbody></table>${plan.length > PREVIEW_MAX ? `<div class="im-note" style="padding:6px 8px">… and ${plan.length - PREVIEW_MAX} more rows.</div>` : ''}</div>
    </div>
    ${idBoxHtml()}
    <div class="im-note">${!hasTitle ? `<span class="warn">Choose which column is the ${esc(tf.name)}: rows without one can’t be imported.</span>`
      : `${plural(adds, 'new title')}${merges ? ` · ${merges} merged into titles already here` : ''}${dupSkipped ? ` · ${plural(dupSkipped, 'duplicate')} skipped` : ''}${noTitle ? ` · ${noTitle} without a title (skipped)` : ''}${twice ? ` · ${twice} twice in the list (both added)` : ''}${newCols.length ? ` · new field${newCols.length === 1 ? '' : 's'}: ${esc(newCols.map(c => c.name).join(', '))}` : ''}.`}
      ${roles.length > 1 ? `<span class="im-dim"> Duplicates: same ${esc(roles.map(r => { const f = fieldByRole(r); if (f) return f.name; const c = im.cols.find(x => colRole(x) === r); return c ? c.name : r; }).join(' + '))}.</span>` : hasTitle ? '<span class="im-dim"> Duplicates: same title (map Arranger and Voicing to tell versions apart).</span>' : ''}</div>`
    : '<div class="im-note">Nothing read yet.</div>'}
    <div class="im-foot">
      ${cols.length ? `<label class="tb-field" title="What happens to a row that is already in the library (it can be changed row by row in the preview)"><span class="mi-label">Duplicates</span>
        <select class="mi-select" id="imDupMode">${DUP_MODES.map(m => `<option value="${m.v}"${im.dupMode === m.v ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}</select></label>
        ${im.header ? `<label class="f-check" title="A CSV with the same columns is matched this way next time"><input type="checkbox" id="imRemember"${im.remember ? ' checked' : ''}> Remember this mapping as</label>
        <input class="mi-input im-mapname" id="imMapName" value="${esc(im.rememberName)}" spellcheck="false"${im.remember ? '' : ' disabled'}>` : ''}` : ''}
      <div class="tb-fill"></div>
      <button class="mi-btn" id="imCancel">Cancel</button>
      <button class="mi-btn mi-btn-go" id="imGo" style="padding:9px 18px"${hasTitle && total ? '' : ' disabled'}>Import ${total || ''}</button>
    </div>`;
}

importBody.addEventListener('input', e => {
  if (e.target.id === 'imMapName') { im.rememberName = e.target.value; return; }
  if (e.target.id !== 'imPaste') return;
  im.pasted = e.target.value;
  const keep = e.target.selectionStart;
  setImportText(im.pasted, 'Pasted text');
  renderImport();
  const ta = document.getElementById('imPaste');
  if (ta) { ta.focus({ preventScroll: true }); try { ta.setSelectionRange(keep, keep); } catch (_) {} }
});
importBody.addEventListener('change', e => {
  const el = e.target;
  if (el.id === 'imHeader') { im.header = el.checked; im.rowModes = new Map(); buildCols(); renderImport(); return; }
  if (el.id === 'imDupMode') { im.dupMode = el.value; im.rowModes = new Map(); renderImport(); return; }
  if (el.id === 'imRemember') { im.remember = el.checked; renderImport(); return; }
  if (el.id === 'imIdAdd') {
    const v = normId(el.value);
    if (!ID_LETTERS_RX.test(v)) { toast('Use 1 to 4 letters, A to Z.', 'err'); el.value = im.idAdd; return; }
    im.idAdd = v; renderImport(); return;
  }
  if (el.id === 'imIdKeep') { im.idKeepNumbers = el.checked; renderImport(); return; }
  if (el.id === 'imNewLetters') { im.newLetters = el.value; renderImport(); return; }
  if (el.dataset.row != null) { im.rowModes.set(Number(el.dataset.row), el.value); renderImport(); return; }
  if (el.dataset.coltype != null) { im.cols[Number(el.dataset.coltype)].newType = okType(el.value); return; }
  if (el.dataset.col != null) {
    const c = im.cols[Number(el.dataset.col)];
    const v = el.value;
    if (v !== 'new' && v !== 'skip') im.cols.forEach(x => { if (x !== c && x.target === v) x.target = 'skip'; });   // a field takes one column
    c.target = v;
    im.usedMap = '';
    if (v === '@tid') idDefaults();
    renderImport();
  }
});
importBody.addEventListener('click', async e => {
  if (e.target.id === 'imCancel') { closeImport(); return; }
  if (e.target.id === 'imFile') {
    let r;
    try { r = await bridge.importPick(); } catch (err) { r = { error: cleanErr(err) }; }
    if (!r || r.canceled || !im) return;
    if (r.error) { toast(r.error, 'err'); return; }
    setImportText(r.text, r.name);
    renderImport();
    return;
  }
  if (e.target.id === 'imGo') doImport();
});
function importKeydown(e) {
  if (!importOpen()) return false;
  if (e.key === 'Escape') { e.preventDefault(); closeImport(); }
  return true;                            // keys stay in the window
}

// ── Import ────────────────────────────────────────────────────────────
function uniqueFieldName(name) {
  let n = name.trim() || 'Field', i = 2;
  const base = n;
  while (doc.fields.some(f => fold(f.name) === fold(n))) n = `${base} (${i++})`;
  return n;
}
function doImport() {
  const plan = importPlan().filter(x => !x.why && x.mode !== 'skip');
  if (!plan.length) return;
  // New fields first
  let shown = 0;
  const roleTaken = new Set(doc.fields.map(f => f.role).filter(Boolean));
  im.cols.filter(c => c.target === 'new').forEach(c => {
    const role = c.role && !roleTaken.has(c.role) && ROLE_DEFAULTS[c.role] ? c.role : '';
    if (role) roleTaken.add(role);
    const type = okType(c.newType);
    const list = LIST_ROLES.includes(role) || (im.fromSheet && shown < 5 && type !== 'long');
    if (list) shown++;
    // A new choice list offers the values the column has (up to 40 of them)
    const options = type === 'choice' || type === 'tags' ? splitTags(c.values.flatMap(v => type === 'tags' ? splitTags(v) : [v]).filter(Boolean)) : [];
    if (options.length > 40) options.length = 0;                  // a long list: the values in use are offered anyway
    if (options.length) options.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const f = { id: uid(), name: uniqueFieldName(c.name), type, role, options, list, hidden: false };
    doc.fields.push(f);
    c.target = f.id;
  });
  // From a Spreadsheet: the fields follow the CSV's column order; built-in fields it didn't have go last
  if (im.fromSheet) {
    const inCsv = im.cols.map(c => targetField(c)).filter(Boolean);
    doc.fields = [...inCsv, ...doc.fields.filter(f => !inCsv.includes(f))];
  }
  const cm = fieldByRole('copyMode');
  let added = 0, merged = 0;
  // Title IDs (Phase 2): the CSV's, or new ones in the library's letters
  const ids = planIds(plan);
  if (tidCol() && ID_LETTERS_RX.test(im.newLetters)) doc.idLetters = im.newLetters;
  ids.forEach(v => { if (v.id) doc.nextId = Math.max(doc.nextId, idNumberOf(v.id) + 1); });
  const used = new Set([...doc.titles.map(t => t.tid).filter(Boolean), ...[...ids.values()].map(v => v.id).filter(Boolean)]);
  const copiesBefore = doc.titles.reduce((n, t) => n + t.copies.length, 0);
  const touched = [];
  for (const x of plan) {
    const pid = ids.get(x.i);
    const vals = {};
    im.cols.forEach((c, ci) => {
      const f = targetField(c);
      if (!f) return;
      const v = tidyValue(f.type, str(x.r[ci]).trim());
      if (!isBlank(v)) vals[f.id] = v;
    });
    if (x.dupOf && x.mode === 'merge') {
      const t = x.dupOf;
      for (const [fid, v] of Object.entries(vals)) {
        const f = fieldById(fid);
        if (f.type === 'tags') t.v[fid] = splitTags([...(Array.isArray(t.v[fid]) ? t.v[fid] : []), ...v]);
        else t.v[fid] = v;
      }
      if (pid && pid.id && pid.id !== t.tid) { used.delete(t.tid); t.tid = pid.id; }
      if (!t.tid) t.tid = newTid(used);
      searchCache.delete(t.id);
      touched.push(t);
      merged++;
    } else {
      const t = { id: uid(), added: new Date().toISOString(), v: vals, files: [], links: [], tid: pid && pid.id ? pid.id : '', tidPrinted: false, copies: [] };
      if (cm && isBlank(t.v[cm.id])) t.v[cm.id] = 'Numbered';
      else if (cm && !COPY_MODES.includes(t.v[cm.id])) t.v[cm.id] = /count/i.test(t.v[cm.id]) ? 'Count only' : 'Numbered';
      if (!t.tid) t.tid = newTid(used);
      doc.titles.push(t);
      touched.push(t);
      added++;
    }
  }
  bumpNextId();
  // Their copies (copies.js): made from Copies owned; a merge that lowers it retires copies that are in
  let short = 0;
  touched.forEach(t => { syncCopies(t, false).then(r => { short += r.short; }); });
  const copiesMade = doc.titles.reduce((n, t) => n + t.copies.length, 0) - copiesBefore;
  // Remember the mapping, by the headings
  if (im.remember && im.header) {
    const sig = mapSig();
    const map = {};
    im.cols.forEach(c => { map[c.key] = c.target === 'skip' || c.target === 'new' ? 'skip' : c.target; });
    const name = (im.rememberName || '').trim() || stripExt(im.source || 'Import');
    const old = doc.importMaps.find(m => m.sig === sig);
    if (old) { old.map = map; old.name = name; } else doc.importMaps.push({ id: uid(), name, sig, map });
  }
  markDirty();
  closeImport();
  resortList();
  stickyId = null;
  renderLibrary();
  if (mode === 'fields') renderFields();
  toast(`Imported: ${plural(added, 'new title')}${merged ? `, ${merged} merged` : ''}${copiesMade > 0 ? `; ${plural(copiesMade, 'copy', 'copies')} made` : ''}.`, 'ok');
  setTimeout(() => { if (short) toast(`${plural(short, 'copy', 'copies')} couldn’t be retired: they’re checked out or missing.`, 'err'); }, 0);
}

// ── Export CSV ────────────────────────────────────────────────────────
async function exportCsv() {
  if (!docPath) {
    const ok = await ask('Save the library first?', 'The CSV goes into the library’s reports folder, so the library needs saving first.',
      [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
    if (!ok || !(await saveDoc(false))) return;
  }
  const all = doc.titles.slice().sort(titleCompare);
  let list = all, which = 'all';
  const terms = searchTerms(searchEl.value);
  const shown = visibleTitles().filter(t => titleMatches(t, terms));
  if (searching() && shown.length < all.length) {
    which = await ask('Export which titles?', `The search shows ${shown.length} of ${all.length}. The ID and every field go into the CSV, hidden ones too.`, [
      { label: 'Cancel', value: '' }, { label: `All ${all.length}`, value: 'all' }, { label: `The ${shown.length} Shown`, value: 'shown', cls: 'mi-btn-go' }], '');
    if (!which) return;
    if (which === 'shown') list = shown;
  }
  const fileName = `${doc.name || 'Library'} ${which === 'shown' ? 'search' : 'titles'}.csv`;
  let r;
  const cols = [{ name: 'ID', type: 'text', get: t => t.tid }, ...doc.fields];      // the ID comes back as the title's ID on import
  try { r = await bridge.reports.saveText(titlesCsv(cols, list), docPath, fileName); }
  catch (err) { r = { error: cleanErr(err) }; }
  if (r.error) { toast(r.error, 'err'); return; }
  const ans = await ask(`Saved ${baseName(r.path)}`, `${plural(list.length, 'title')}.\n${r.path}`, [
    { label: 'Close', value: '' }, { label: 'Show in Folder', value: 'reveal' }, { label: 'Open', value: 'open', cls: 'mi-btn-go' }], '');
  if (ans === 'open') bridge.reports.open(r.path);
  else if (ans === 'reveal') bridge.reports.reveal(r.path);
}
