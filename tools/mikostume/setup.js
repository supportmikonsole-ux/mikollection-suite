'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKostume: the second view. Choir files call it Ensembles, Show Choir
   files Ensemble, Play / Musical files Production.
   - The file's card: school year (Choir), length unit, notes, MiKast
     link (Show Choir, Play / Musical), New Year from This One (Choir)
   - Choir: the school year's ensembles (Decision 11): add, rename,
     reorder, delete; each with its own MiKast group links and members
   Loaded after app.js, before mikast.js.
   ════════════════════════════════════════════════════════════════════ */

const setupListEl = document.getElementById('setupList');
const setupCardEl = document.getElementById('setupCard');
let setupSel = 'file';             // 'file' | an ensemble id

function setupReset() { setupSel = 'file'; }

function renderSetup() {
  if (setupSel !== 'file' && !ensembleById(setupSel)) setupSel = 'file';
  renderSetupList();
  renderSetupCard();
  const n = doc.ensembles.length;
  document.getElementById('setupCount').textContent = isChoir() ? `${n} ${n === 1 ? 'ensemble' : 'ensembles'}` : '';
}

function renderSetupList() {
  const K = kindInfo();
  const people = doc.people.filter(p => p.active).length;
  const fileRow = `<div class="t-row t-file${setupSel === 'file' ? ' sel' : ''}" data-sel="file">
      <span class="t-icon">◆</span><span class="t-name">${esc(doc.name)}</span>
      <span class="t-meta">${esc(isChoir() ? (doc.year || K.file) : K.label)} · ${people} ${people === 1 ? 'person' : 'people'}</span></div>`;
  if (!isChoir()) { setupListEl.innerHTML = fileRow; return; }
  const rows = doc.ensembles.map(e => {
    const n = ensembleMembers(e.id).filter(p => p.active).length;
    const links = doc.mikastLinks.filter(l => l.ensembleId === e.id).length;
    return `<div class="t-row t-ens-row${setupSel === e.id ? ' sel' : ''}" data-sel="${esc(e.id)}">
      <span class="t-icon">♪</span><span class="t-name">${esc(e.name)}</span>
      <span class="t-meta">${links ? '🔗 ' : ''}${n} ${n === 1 ? 'singer' : 'singers'}</span></div>`;
  }).join('');
  setupListEl.innerHTML = fileRow + (rows || `<div class="t-empty">No ensembles yet. <button class="t-link" data-act="add-ens">+ Ensemble</button></div>`);
}

function setupSelect(id) {
  setupSel = id === 'file' || ensembleById(id) ? id : 'file';
  setupListEl.querySelectorAll('.t-row').forEach(r => r.classList.toggle('sel', r.dataset.sel === setupSel));
  renderSetupCard();
}

function renderSetupCard() {
  if (setupSel === 'file') { setupCardEl.innerHTML = fileCardHtml(); return; }
  const e = ensembleById(setupSel);
  setupCardEl.innerHTML = e ? ensembleCardHtml(e) : '';
}

// ── The file's card ───────────────────────────────────────────────────
function fileCardHtml() {
  const K = kindInfo();
  const act = doc.people.filter(p => p.active);
  const fromMk = act.filter(p => p.source === 'mikast').length;
  const unsent = doc.people.filter(p => p.measUnsent).length;
  const waiting = doc.people.filter(p => p.measWaiting).length;
  const measured = act.filter(p => measCount(p.meas)).length;
  const unit = measUnitLabel(doc.units);
  return `
    <div class="cc-head">
      <div class="cc-title">${esc(doc.name)}</div>
      <div class="cc-sub">${esc(K.label)} · ${esc(K.file)}${docPath ? '' : ' · not saved yet'}</div>
    </div>
    ${isChoir() ? `<div class="f-row"><span class="mi-label">School year</span><input class="mi-input yr-in" data-s="year" value="${esc(doc.year)}" placeholder="${esc(schoolYear())}" spellcheck="false"></div>` : ''}
    <div class="f-row"><span class="mi-label">File name</span><div class="f-static">${esc(doc.name)} <span class="f-hint inline">Save As… gives it another name</span></div></div>
    <div class="f-row"><span class="mi-label">Lengths in</span>
      <div class="seg" role="group" aria-label="Unit">
        <button class="mi-btn seg-btn${unit === 'in' ? ' on' : ''}" data-act="unit" data-u="in" title="Inches. Only changes the label: numbers already typed are not converted">in</button>
        <button class="mi-btn seg-btn${unit === 'cm' ? ' on' : ''}" data-act="unit" data-u="cm" title="Centimetres. Only changes the label: numbers already typed are not converted">cm</button>
      </div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-s="notes" rows="3" placeholder="Anything about this ${esc(K.file.toLowerCase())}">${esc(doc.notes)}</textarea></div>
    <div class="f-row"><span class="mi-label">People</span><div class="f-static">${act.length} active${fromMk ? ` · ${fromMk} from MiKast` : ''} · ${measured} measured${unsent ? ` · <span class="warn">${unsent} with changes not yet in MiKast ●</span> <button class="t-link" data-act="mk-send" title="Send them now (Save does this too)">Send Now</button>` : ''}${waiting ? ` · <span class="warn">${waiting} waiting for MiKast ◐</span>` : ''}
      <button class="t-link" data-act="go-people">Show</button></div></div>
    <div class="f-sep"></div>
    ${isChoir() ? choirLinksOverview() : mikastLinksHtml('')}
    ${isChoir() ? `<div class="f-sep"></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Ensembles</span>
      <div>${doc.ensembles.length ? `<div class="cc-list">${doc.ensembles.map((e, i) => {
        const n = ensembleMembers(e.id).filter(p => p.active).length;
        return `<div class="cc-item" data-sel="${esc(e.id)}"><span class="cc-num">${i + 1}</span><span class="t-name">${esc(e.name)}</span><span class="t-meta">${n} ${n === 1 ? 'singer' : 'singers'}</span></div>`;
      }).join('')}</div>` : '<div class="f-static dim">None yet: Concert Choir, Chamber Singers, Women’s Choir…</div>'}
      <div class="cc-actions"><button class="mi-btn mi-btn-go" data-act="add-ens">+ Ensemble</button></div></div></div>
    <div class="f-sep"></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Next year</span>
      <div><button class="mi-btn" data-act="new-year">New Year from This One…</button>
      <div class="f-hint">Makes next school year’s file with these ensembles, their MiKast links and (if you like) the people. This file stays as it is.</div></div></div>` : ''}`;
}

// Choir: every link, under its ensemble. Links are made on each ensemble's card.
function choirLinksOverview() {
  const links = doc.mikastLinks;
  return `<div class="f-row top"><span class="mi-label" style="padding-top:6px">MiKast</span>
    <div>${links.length ? links.map(l => {
      const e = ensembleById(l.ensembleId);
      return `<div class="mk-link compact" data-sel="${esc(l.ensembleId)}"><div class="mk-link-name">${esc(e ? e.name : '?')} ← ${esc(l.prodName)} › <b>${esc(l.groupName)}</b></div>
        <div class="mk-link-meta" title="${esc(l.path)}">${l.lastSync ? 'synced ' + esc(fmtWhen(l.lastSync)) : 'not synced yet'} · ${esc(baseName(l.path))}</div></div>`;
    }).join('') : '<div class="f-static dim">Not linked. Each ensemble can take its singers from a MiKast group: open the ensemble and use + Link to MiKast….</div>'}
    ${links.length ? `<div class="mk-actions"><button class="mi-btn" data-act="mk-resync" title="Read MiKast again and show what changed">Re-sync All</button></div>` : ''}
    ${doc.mikastLeftOut.length ? `<div class="f-hint">${doc.mikastLeftOut.length} ${doc.mikastLeftOut.length === 1 ? 'person' : 'people'} deleted here ${doc.mikastLeftOut.length === 1 ? 'is' : 'are'} left out of re-syncs. <button class="t-link" data-act="mk-bringback">Bring Back</button></div>` : ''}
    </div></div>`;
}

// ── An ensemble's card (Choir) ────────────────────────────────────────
function ensembleCardHtml(e) {
  const i = doc.ensembles.indexOf(e);
  const members = ensembleMembers(e.id).sort(byKindOrder);
  const act = members.filter(p => p.active);
  return `
    <div class="cc-head">
      <div class="cc-title" id="ensTitle">${esc(e.name)}</div>
      <div class="cc-sub">Ensemble ${i + 1} of ${doc.ensembles.length} · ${act.length} ${act.length === 1 ? 'singer' : 'singers'}${members.length > act.length ? ` (${members.length - act.length} inactive)` : ''}</div>
    </div>
    <div class="f-row"><span class="mi-label">Name</span><input class="mi-input" data-e="name" value="${esc(e.name)}" spellcheck="false" maxlength="60"></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-e="notes" rows="2" placeholder="Concert dress, robes and stoles, colors…">${esc(e.notes)}</textarea></div>
    <div class="f-sep"></div>
    ${mikastLinksHtml(e.id)}
    <div class="f-sep"></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Singers</span>
      <div>${members.length ? `<div class="cc-list ens-members">${members.map(p => `
        <div class="cc-item${p.active ? '' : ' inactive'}" data-person="${esc(p.id)}">${photoHtml(p, 'xs')}<span class="t-name">${esc(fullName(p) || '(no name)')}</span>
          <span class="t-meta">${esc(p.part || '—')}${linkedEnsembleIds(p).includes(e.id) ? ' · 🔗' : ''}</span></div>`).join('')}</div>`
        : '<div class="f-static dim">No one yet. Link a MiKast group above, import a list (Utilities ▸ Import People…), or add people one by one.</div>'}
      <div class="cc-actions"><button class="mi-btn mi-btn-go" data-act="add-person">+ Person in ${esc(e.name)}</button>
        <button class="mi-btn" data-act="show-people">Show in People</button></div></div></div>
    <div class="cc-actions card-foot-actions">
      <button class="mi-btn" data-act="ens-up" title="Move up"${i === 0 ? ' disabled' : ''}>▲</button>
      <button class="mi-btn" data-act="ens-down" title="Move down"${i === doc.ensembles.length - 1 ? ' disabled' : ''}>▼</button>
      <div class="tb-fill"></div>
      <button class="mi-btn mi-btn-stop" data-act="ens-delete">Delete Ensemble</button>
    </div>`;
}

// ── Commands ──────────────────────────────────────────────────────────
function addEnsemble() {
  if (!isChoir()) return;
  if (mode !== 'setup') setMode('setup');
  let n = doc.ensembles.length + 1, name = 'Ensemble ' + n;
  while (doc.ensembles.some(e => e.name.toLowerCase() === name.toLowerCase())) name = 'Ensemble ' + (++n);
  const e = { id: uid(), name, notes: '' };
  doc.ensembles.push(e);
  markDirty();
  setupSel = e.id;
  renderSetup();
  renderFilter();
  const inp = setupCardEl.querySelector('[data-e="name"]');
  if (inp) { inp.focus({ preventScroll: true }); inp.select(); }
}

async function deleteEnsemble(e) {
  if (doc.mikastLinks.some(l => l.ensembleId === e.id)) {
    await ask(`Unlink ${e.name}’s MiKast group first`, 'Its singers come from MiKast. Unlink the group (on this card) to choose whether they stay in the file, then delete the ensemble.', [{ label: 'OK', value: true, cls: 'mi-btn-go' }], true);
    return;
  }
  const n = ensembleMembers(e.id).length;
  const ok = await ask(`Delete the ensemble “${e.name}”?`,
    n ? `${n} ${n === 1 ? 'person is' : 'people are'} in it. They stay in the file (and in any other ensembles).` : 'No one is in it.',
    [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const i = doc.ensembles.indexOf(e);
  doc.ensembles.splice(i, 1);
  doc.people.forEach(p => { p.ensembleIds = p.ensembleIds.filter(id => id !== e.id); });
  if (filterSel === 'e:' + e.id) filterSel = '*';
  markDirty();
  const next = doc.ensembles[i] || doc.ensembles[i - 1];
  setupSel = next ? next.id : 'file';
  renderSetup();
  renderPeople();
}

function moveEnsemble(e, d) {
  const i = doc.ensembles.indexOf(e), j = i + d;
  if (i < 0 || j < 0 || j >= doc.ensembles.length) return;
  [doc.ensembles[i], doc.ensembles[j]] = [doc.ensembles[j], doc.ensembles[i]];
  markDirty();
  renderSetup();
  renderFilter();
}

// The People list's "Link to MiKast…" button lands here
function setupStartLink() {
  if (!isChoir()) { setupSelect('file'); mkLinkStart(''); return; }
  if (!doc.ensembles.length) { addEnsemble(); toast('Name the ensemble, then use + Link to MiKast… on its card.', ''); return; }
  setupSelect(setupSel === 'file' ? doc.ensembles[0].id : setupSel);
  toast('Use + Link to MiKast… on the ensemble whose singers are in a MiKast group.', '');
}

// ── Events ────────────────────────────────────────────────────────────
setupListEl.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b && b.dataset.act === 'add-ens') { addEnsemble(); return; }
  const row = e.target.closest('.t-row');
  if (row) setupSelect(row.dataset.sel);
});

setupCardEl.addEventListener('input', ev => {
  const el = ev.target;
  if (el.dataset.s === 'year') { doc.year = el.value; markDirty(); queueSetupList(); return; }
  if (el.dataset.s === 'notes') { doc.notes = el.value; markDirty(); return; }
  const e = ensembleById(setupSel);
  if (!e || !el.dataset.e) return;
  if (el.dataset.e === 'name') {
    e.name = el.value;
    const t = document.getElementById('ensTitle'); if (t) t.textContent = e.name || 'Ensemble';
    queueSetupList();
  } else e.notes = el.value;
  markDirty();
});
setupCardEl.addEventListener('change', ev => {
  const el = ev.target;
  if (el.dataset.s === 'year') { doc.year = el.value.trim(); el.value = doc.year; renderSetupList(); return; }
  const e = ensembleById(setupSel);
  if (e && el.dataset.e === 'name') {
    e.name = el.value.trim() || 'Ensemble';
    el.value = e.name;
    renderSetup();
    renderFilter();
    renderPeopleList();
  }
});
let setupListQueued = false;
function queueSetupList() {
  if (setupListQueued) return;
  setupListQueued = true;
  requestAnimationFrame(() => { setupListQueued = false; renderSetupList(); });
}

setupCardEl.addEventListener('click', async ev => {
  const pr = ev.target.closest('[data-person]');
  if (pr) { const p = personById(pr.dataset.person); if (p) showPerson(p); return; }
  const b = ev.target.closest('[data-act]');
  if (!b) {
    const item = ev.target.closest('[data-sel]');
    if (item && item.dataset.sel) setupSelect(item.dataset.sel);
    return;
  }
  const act = b.dataset.act;
  const e = ensembleById(setupSel);
  if (act === 'unit') {
    const u = b.dataset.u === 'cm' ? 'cm' : 'in';
    if (u !== doc.units) { doc.units = u; markDirty(); renderSetupCard(); renderCard(); }
  }
  else if (act === 'go-people') setMode('people');
  else if (act === 'add-ens') addEnsemble();
  else if (act === 'new-year') openNewYear();
  else if (act === 'add-person' && e) { filterSel = 'e:' + e.id; showInactive = false; searchEl.value = ''; addPerson(); }
  else if (act === 'show-people' && e) { filterSel = 'e:' + e.id; searchEl.value = ''; setMode('people'); }
  else if (act === 'ens-up' && e) moveEnsemble(e, -1);
  else if (act === 'ens-down' && e) moveEnsemble(e, 1);
  else if (act === 'ens-delete' && e) deleteEnsemble(e);
  else if (act.startsWith('mk-')) mikastSetupAct(act, b.dataset.link || '', e ? e.id : '');     // mikast.js
});

// Keys in this view: ↑ / ↓ through the list, Ctrl+Shift+N = + Ensemble
function setupKeydown(e, ctrl) {
  if (mode !== 'setup') return false;
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n' && isChoir()) { e.preventDefault(); addEnsemble(); return true; }
  if (isField(e.target)) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const ids = ['file', ...doc.ensembles.map(x => x.id)];
    let i = ids.indexOf(setupSel);
    i = Math.max(0, Math.min(ids.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    e.preventDefault();
    setupSelect(ids[i]);
    const row = setupListEl.querySelector(`.t-row[data-sel="${CSS.escape(ids[i])}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
    return true;
  }
  return false;
}

document.getElementById('btnAddEnsemble').addEventListener('click', addEnsemble);
