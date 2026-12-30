'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: the MSHSAA Prescribed Graded Music List (Phase 4b,
   MiKhoral_Phase4b_PML_Plan.md)
   - Utilities ▸ PML List…: import the list (.xlsx from MSHSAA, or CSV),
     kept in the library file (doc.pml); a new import replaces it
   - Match to PML: a confident match (title + a composer or arranger
     surname, one piece, no number in the field) writes the PML# into
     the Prescribed list field (Mike, 2026-12-17); title-only matches,
     numbers that differ and titles with two pieces go to a review list
     (Accept writes the number, Skip leaves the field and hides the row)
   - The title card's PML line: the number, its events, grade, Out of Print
   - festivals.js passes the list to festCheck (rule 5: events, Out of
     Print, numbers not on the list) and searches it for selections
   The reading and matching are in khor-io.js (pmlFromRows, pmlIndex,
   pmlMatch). Loaded after festivals.js.
   ════════════════════════════════════════════════════════════════════ */

//  doc.pml = null | { source, importedAt:'YYYY-MM-DD', items:[{ no, title, composer, arranger, event, family, grade, voicing, oop }], skips:[titleId] }

function normalizePml(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items) || !raw.items.length) return null;
  const items = raw.items.filter(x => x && str(x.no).trim() && str(x.title).trim()).map(x => ({
    no: str(x.no).trim(), title: str(x.title).trim(), composer: str(x.composer).trim(), arranger: str(x.arranger).trim(),
    event: str(x.event).trim(), family: str(x.family).trim(), grade: str(x.grade).trim(), voicing: str(x.voicing).trim(), oop: !!x.oop
  }));
  if (!items.length) return null;
  return { source: str(raw.source), importedAt: str(raw.importedAt), items, skips: (Array.isArray(raw.skips) ? raw.skips : []).map(str).filter(Boolean) };
}
// The list's index (khor-io.js pmlIndex), made again when the list changes
let pmlIdxCache = null, pmlIdxOf = null;
function pmlIdx() {
  if (!doc.pml) return null;
  if (pmlIdxOf !== doc.pml) { pmlIdxCache = pmlIndex(doc.pml.items); pmlIdxOf = doc.pml; }
  return pmlIdxCache;
}
function pmlChanged() { pmlIdxOf = null; }

// ── Reading an .xlsx (its XML parts from main.js) ─────────────────────
function pmlRowsFromXlsx(parts) {
  const dp = new DOMParser();
  const xml = name => parts[name] ? dp.parseFromString(parts[name], 'application/xml') : null;
  const all = (d, tag) => d ? [...d.getElementsByTagNameNS('*', tag)] : [];
  // The first sheet in the workbook's order
  let sheetName = '';
  const wb = xml('xl/workbook.xml'), rels = xml('xl/_rels/workbook.xml.rels');
  const first = all(wb, 'sheet')[0];
  if (first && rels) {
    const rid = first.getAttribute('r:id') || [...first.attributes].find(a => /(^|:)id$/.test(a.name) && a.name !== 'sheetId')?.value;
    const rel = all(rels, 'Relationship').find(r => r.getAttribute('Id') === rid);
    if (rel) { const t = rel.getAttribute('Target') || ''; sheetName = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, ''); }
  }
  if (!parts[sheetName]) sheetName = Object.keys(parts).filter(n => /^xl\/worksheets\//i.test(n)).sort()[0] || '';
  const sheet = xml(sheetName);
  if (!sheet) return null;
  const sst = all(xml('xl/sharedStrings.xml'), 'si').map(si => all(si, 't').map(t => t.textContent).join(''));
  const colOf = ref => { const m = /^([A-Z]+)/.exec(ref || ''); if (!m) return -1; let n = 0; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  return all(sheet, 'row').map(row => {
    const out = [];
    let at = 0;
    [...row.children].filter(c => c.localName === 'c').forEach(c => {
      const ci = colOf(c.getAttribute('r'));
      if (ci >= 0) at = ci;
      const t = c.getAttribute('t');
      const v = [...c.children].find(x => x.localName === 'v');
      let val = '';
      if (t === 's') val = sst[Number(v && v.textContent)] || '';
      else if (t === 'inlineStr') val = all(c, 't').map(x => x.textContent).join('');
      else if (t === 'b') val = v && v.textContent === '1' ? 'TRUE' : 'FALSE';
      else val = v ? v.textContent : '';
      out[at++] = val;
    });
    for (let i = 0; i < out.length; i++) if (out[i] == null) out[i] = '';
    return out;
  });
}

// ── The window ────────────────────────────────────────────────────────
const pmlOverlay = document.getElementById('pmlOverlay');
const pmlBody = document.getElementById('pmlBody');
let pw = null;              // { view:'home'|'match', showSkipped, list, done }
function pmlOpen() { return pmlOverlay.classList.contains('open'); }
function closePml() { pmlOverlay.classList.remove('open'); pw = null; pmlBody.innerHTML = ''; }
function openPml() { pw = { view: doc.pml ? 'match' : 'home', showSkipped: false }; pmlOverlay.classList.add('open'); renderPml(); }
function pmlKeydown(e) {
  if (!pmlOpen()) return false;
  if (e.key === 'Escape') { e.preventDefault(); closePml(); }
  return true;
}
document.getElementById('miPml').addEventListener('click', openPml);

function pmlInfoOf(t) {
  return { title: titleName(t), composer: roleText(t, 'composer'), arranger: roleText(t, 'arranger'), field: valOf(t, 'prescribed'), voicing: roleText(t, 'voicing') };
}
// Every title against the list
function pmlMatchAll() {
  const idx = pmlIdx();
  const out = { agree: [], sure: [], review: [], none: 0 };
  if (!idx) return out;
  doc.titles.forEach(t => {
    const m = pmlMatch(idx, pmlInfoOf(t));
    if (m.status === 'none') out.none++;
    else out[m.status].push({ t, m });
  });
  const byName = (a, b) => fold(titleName(a.t)).localeCompare(fold(titleName(b.t)));
  out.sure.sort(byName); out.review.sort(byName);
  return out;
}
function pieceText(p) {
  return [`#${p.no}`, p.title, [firstLast(p.composer), p.arranger ? 'arr. ' + firstLast(p.arranger) : ''].filter(Boolean).join(', '), p.events.join(', '), p.grade ? 'Grade ' + p.grade : ''].filter(Boolean).join(' · ');
}
function pmlStatsText() {
  const idx = pmlIdx();
  if (!idx) return '';
  const fam = {};
  doc.pml.items.forEach(i => { fam[i.family || 'Other'] = (fam[i.family || 'Other'] || 0) + 1; });
  const oop = [...idx.byNo.values()].filter(p => p.oop).length;
  return `${plural(doc.pml.items.length, 'listing')} (${Object.entries(fam).map(([k, n]) => `${k} ${n}`).join(', ')}) · ${plural(idx.byNo.size, 'piece')} · ${plural(idx.events.length, 'event')} · ${oop} Out of Print · from ${doc.pml.source || 'a file'}, imported ${fmtDate(doc.pml.importedAt)}`;
}
function renderPml() {
  if (!pw) return;
  const fld = fieldByRole('prescribed');
  const idx = pmlIdx();
  let body = '';
  if (!idx) {
    body = `<div class="pm-empty">No PML list in this library yet.<br><br><b>Import…</b> reads the list MSHSAA gives as an Excel file (.xlsx), or a CSV, with a <b>PML#</b> and a <b>Title</b> column (Composer, Arranger, Event Type, Grade and Availability are used when they are there).</div>`;
  } else if (!fld) {
    body = `<div class="pm-empty">This library has no field with the role <b>Prescribed list</b>, so there is nowhere to write the PML numbers. Fields view: give a field that role (or add one), then come back.</div>`;
  } else {
    const r = pw.list || (pw.list = pmlMatchAll());
    const skips = new Set(doc.pml.skips);
    const review = r.review.filter(x => pw.showSkipped || !skips.has(x.t.id));
    const nSkipped = r.review.length - r.review.filter(x => !skips.has(x.t.id)).length;
    const reasonText = { differs: 'the number in the field differs', two: 'two pieces with this title and composer', title: 'the title matches; the composer or arranger doesn’t', voicing: 'the library’s voicing fits none of the events it is listed for' };
    body = `
      <div class="pm-stats">
        <div><b>${r.agree.length}</b> already have the right number</div>
        <div><b>${r.sure.length}</b> matched: the number can be written</div>
        <div><b>${r.review.length}</b> to review${nSkipped ? ` (${nSkipped} skipped)` : ''}</div>
        <div><b>${r.none}</b> not on the list (most large-ensemble titles)</div>
      </div>
      ${pw.done ? `<div class="pm-done">${esc(pw.done)}</div>` : ''}
      <div class="pm-cols">
        <div class="pm-col">
          <div class="pm-h">Matched <span>${r.sure.length ? 'title and composer or arranger: one piece, no number in the field yet' : ''}</span></div>
          <div class="pm-list mi-scroll">${r.sure.map(x => `<div class="pm-row"><div class="pm-t">${esc(titleName(x.t) || '(untitled)')} <span class="pm-f">${esc(str(valOf(x.t, 'prescribed')) || 'blank')}</span></div><div class="pm-p">→ ${esc(pieceText(x.m.pieces[0]))}${x.m.pieces[0].oop ? ' · <span class="warn">Out of Print</span>' : ''}</div></div>`).join('') || '<div class="f-hint">Nothing new to write.</div>'}</div>
          <div class="pm-btns"><button class="mi-btn mi-btn-go" data-pm="writeall"${r.sure.length ? '' : ' disabled'}>Write ${r.sure.length || ''} Number${r.sure.length === 1 ? '' : 's'}</button></div>
        </div>
        <div class="pm-col">
          <div class="pm-h">Review <span>Accept writes that number into ${esc(fld.name)}; Skip leaves the field as it is</span>
            ${nSkipped ? `<label class="f-check pm-skipchk"><input type="checkbox" data-pm-skipped="1"${pw.showSkipped ? ' checked' : ''}> Show skipped</label>` : ''}</div>
          <div class="pm-list mi-scroll">${review.map(x => `<div class="pm-rev${skips.has(x.t.id) ? ' skipped' : ''}">
              <div class="pm-t">${esc(titleName(x.t) || '(untitled)')} <span class="pm-cr">${esc(cardSub(x.t))}</span></div>
              <div class="pm-why">${esc(fld.name)}: <span class="pm-f">${esc(str(valOf(x.t, 'prescribed')) || 'blank')}</span> · ${esc(reasonText[x.m.reason] || '')}</div>
              ${x.m.pieces.map(p => `<div class="pm-cand"><span>${esc(pieceText(p))}${p.oop ? ' · <span class="warn">Out of Print</span>' : ''}</span><button class="mi-btn sm-btn" data-pma="${esc(x.t.id)}|${esc(p.no)}">Accept #${esc(p.no)}</button></div>`).join('')}
              ${skips.has(x.t.id) ? '' : `<div class="pm-skip"><button class="t-link" data-pms="${esc(x.t.id)}">Skip</button></div>`}</div>`).join('') || '<div class="f-hint">Nothing to review.</div>'}</div>
        </div>
      </div>`;
  }
  pmlBody.innerHTML = `
    <div class="modal-title">Prescribed Graded Music List</div>
    <div class="modal-sub">${idx ? esc(pmlStatsText()) : 'MSHSAA’s list of approved solo and small-ensemble music'}</div>
    ${body}
    <div class="modal-btns pm-foot">
      ${idx ? '<button class="mi-btn mi-btn-stop" data-pm="remove" title="Take the list out of this library (the numbers in the field stay)">Remove List</button>' : ''}
      <div class="tb-fill"></div>
      <button class="mi-btn" data-pm="import">${idx ? 'Import a New List…' : 'Import…'}</button>
      <button class="mi-btn mi-btn-go" data-pm="close" style="padding:9px 18px">Close</button>
    </div>`;
}
// Writes a number into the Prescribed list field
function pmlWrite(t, no) {
  const f = fieldByRole('prescribed');
  if (!f) return;
  const v = coerceValue(f.type, no);
  if (isBlank(v)) delete t.v[f.id]; else t.v[f.id] = v;
  if (typeof forgetSearch === 'function') forgetSearch(t);
}
function pmlAfterWrite() {
  markDirty();
  if (typeof searchCache !== 'undefined') searchCache.clear();
  renderLibrary();
  if (mode === 'festivals') renderFestCard();
}
pmlBody.addEventListener('change', e => {
  if (e.target.dataset.pmSkipped && pw) { pw.showSkipped = e.target.checked; renderPml(); }
});
pmlBody.addEventListener('click', async e => {
  if (!pw) return;
  const acc = e.target.closest('[data-pma]');
  if (acc) {
    const [tid, no] = acc.dataset.pma.split('|');
    const t = titleById(tid);
    if (!t) return;
    pmlWrite(t, no);
    doc.pml.skips = doc.pml.skips.filter(x => x !== tid);
    pw.list = null; pw.done = `“${titleName(t)}”: ${fieldByRole('prescribed').name} is now ${no}.`;
    pmlAfterWrite();
    renderPml();
    return;
  }
  const sk = e.target.closest('[data-pms]');
  if (sk) {
    if (!doc.pml.skips.includes(sk.dataset.pms)) doc.pml.skips.push(sk.dataset.pms);
    markDirty();
    pw.done = '';
    renderPml();
    return;
  }
  const b = e.target.closest('button[data-pm]');
  if (!b || b.disabled) return;
  const a = b.dataset.pm;
  if (a === 'close') { closePml(); return; }
  if (a === 'writeall') {
    const r = pw.list || pmlMatchAll();
    r.sure.forEach(x => pmlWrite(x.t, x.m.pieces[0].no));
    pw.done = `Wrote ${plural(r.sure.length, 'PML number')} into ${fieldByRole('prescribed').name}.`;
    pw.list = null;
    pmlAfterWrite();
    renderPml();
    return;
  }
  if (a === 'remove') {
    const ok = await ask('Remove the PML list from this library?', 'The numbers already written in the Prescribed list field stay. The festival checks go back to “any letter or number counts”.',
      [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, cls: 'mi-btn-red' }], false);
    if (!ok) return;
    doc.pml = null; pmlChanged(); pw.list = null; pw.done = '';
    pmlAfterWrite();
    renderPml();
    return;
  }
  if (a === 'import') {
    let res;
    try { res = await bridge.pmlPick(); } catch (err) { res = { error: cleanErr(err) }; }
    if (!res || res.canceled) return;
    if (res.error) { toast(res.error, 'err'); return; }
    let rows = null;
    try { rows = res.xlsx ? pmlRowsFromXlsx(res.xlsx) : parseDelimited(res.text); } catch (err) { rows = null; }
    if (!rows || !rows.length) { toast(`“${res.name}” couldn’t be read as a sheet.`, 'err'); return; }
    const parsed = pmlFromRows(rows);
    if (parsed.error) { toast(`${res.name}: ${parsed.error}`, 'err'); return; }
    if (doc.pml) {
      const ok = await ask('Replace the PML list?', `The list from ${doc.pml.source || 'the last import'} (${fmtDate(doc.pml.importedAt)}) is replaced by ${res.name}: ${plural(parsed.items.length, 'listing')}.`,
        [{ label: 'Cancel', value: false }, { label: 'Replace', value: true, cls: 'mi-btn-go' }], false);
      if (!ok) return;
    }
    doc.pml = { source: res.name, importedAt: isoToday(), items: parsed.items, skips: doc.pml ? doc.pml.skips : [] };
    pmlChanged();
    pw.list = null; pw.view = 'match';
    pw.done = `Imported ${res.name}: ${plural(parsed.items.length, 'listing')}.`;
    pmlAfterWrite();
    renderPml();
  }
});

// ── The title card: the PML line ──────────────────────────────────────
function pmlCardHtml(t) {
  const idx = pmlIdx();
  if (!idx || !fieldByRole('prescribed')) return '<div id="cardPml"></div>';
  const nums = pmlNumsIn(valOf(t, 'prescribed'));
  let html = '';
  if (nums.length) {
    html = nums.map(n => {
      const p = idx.byNo.get(n);
      return p ? `<span class="pm-line-on">PML #${esc(n)}</span> ${esc([p.events.join(', '), p.grade ? 'Grade ' + p.grade : ''].filter(Boolean).join(' · '))}${p.oop ? ' · <span class="pm-oop">Out of Print</span>' : ''}${pmlTitleKey(p.title) !== pmlTitleKey(titleName(t)) ? ` · <span class="warn">listed as “${esc(p.title)}”</span>` : ''}`
        : `<span class="pm-oop">#${esc(n)} isn’t on the PML list</span> (${esc(doc.pml.source || 'imported')} ${esc(fmtDate(doc.pml.importedAt))})`;
    }).join('<br>');
  } else {
    const m = pmlMatch(idx, pmlInfoOf(t));
    if (m.status === 'sure') html = `On the PML as <b>#${esc(m.pieces[0].no)}</b> (${esc(m.pieces[0].events.join(', '))}): Utilities ▸ PML List… writes it`;
    else if (m.status === 'review') html = `Maybe on the PML (${m.pieces.map(p => '#' + esc(p.no)).join(', ')}): Utilities ▸ PML List… to check`;
  }
  return `<div id="cardPml" class="pm-cardline">${html ? `<span class="mi-label">PML</span><div>${html}</div>` : ''}</div>`;
}
// The line follows edits to the card's fields
cardEl.addEventListener('change', () => {
  setTimeout(() => {
    const t = cardTitle(), el = document.getElementById('cardPml');
    if (!t || !el) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = pmlCardHtml(t);
    el.replaceWith(tmp.firstElementChild);
  }, 0);
});

// PML pieces for a festival entry's search: matching the words, on the event's list, not already in the library
function pmlOwnedNums() {
  const f = fieldByRole('prescribed');
  const out = new Set();
  if (f) doc.titles.forEach(t => pmlNumsIn(t.v[f.id]).forEach(n => out.add(n)));
  return out;
}
function pmlSearch(q, event, limit) {
  const idx = pmlIdx();
  const terms = searchTerms(q);
  if (!idx || !terms.length) return [];
  const owned = pmlOwnedNums();
  const ev = fold(event);
  const out = [];
  for (const p of idx.byNo.values()) {
    if (owned.has(p.no)) continue;
    if (ev && !p.events.some(x => fold(x) === ev)) continue;
    if (!matchesTerms(fold(`${p.title} ${p.composer} ${p.arranger} ${p.no}`), terms)) continue;
    out.push(p);
    if (out.length >= (limit || 6)) break;
  }
  return out;
}
