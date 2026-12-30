'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKostume: Print & PDF (Phase 2: garments)
   The same window as MiStage's: choices on the left, a live preview on
   the right, Print… or Save PDF into the file's reports/ folder.
   - Sign-out sheets: one page per singer, with a signature line
     (singer only, Mike 2026-11-01)
   - Issued items: by ensemble (Choir) and voice part
   - Still out: everything not checked in
   - Return list: every assignment, with boxes to tick
   - Inventory: every item
   Phase 4 (Show Choir, Play / Musical):
   - Costume plot: the grid, landscape, an act (or 12 scenes) a page
   - Costume list: each track or singer's looks in show order, with
     where they're worn and their pieces
   - Pieces: by status; Shopping = Needed + Sourcing
   Phase 5:
   - Vision boards: one a page (landscape), numbered captions with Source
     links and prices underneath; for a track or singer, their timeline
     page first, then each of their boards in show order
   - Timeline: a page per track or singer, the looks in show order
   - Photos in the Pieces / Shopping list and (by choice) the Inventory
   Phase 6 (all kinds; fittings.js holds the data):
   - Fitting sheet: a page per person (measurements, looks or garments,
     open to-dos, the last fitting's notes, lines to write on)
   - To-do list: grouped as the To-do tab is, boxes to tick
   - Fitting notes: each fitting with its lines and photos
   - The Shopping list gets each piece's open to-dos
   Loaded after wear.js.
   ════════════════════════════════════════════════════════════════════ */

const prOverlay = document.getElementById('prOverlay');
const prBody = document.getElementById('prBody');
let pr = null;
function prOpen() { return prOverlay.classList.contains('open'); }
function prClose() { prOverlay.classList.remove('open'); prBody.innerHTML = ''; pr = null; }

const PR_KINDS = [
  { id: 'sheets', label: 'Sign-out sheets', hint: 'one page per singer, to sign' },
  { id: 'issued', label: 'Issued items', hint: 'who has what' },
  { id: 'out', label: 'Still out', hint: 'not checked in' },
  { id: 'return', label: 'Return list', hint: 'boxes to tick' },
  { id: 'inventory', label: 'Inventory', hint: 'every item' }
];
const PR_PLOT_KINDS = [
  { id: 'plot', label: 'Costume plot', hint: 'the grid, landscape' },
  { id: 'costumes', label: 'Costume list', hint: 'looks and pieces for each' },
  { id: 'pieces', label: 'Pieces', hint: 'by status, or the shopping list' },
  { id: 'boards', label: 'Vision boards', hint: 'a board a page' },
  { id: 'timeline', label: 'Timeline', hint: 'looks in show order' }
];
function prKinds() { return (isChoir() ? PR_KINDS : PR_KINDS.concat(PR_PLOT_KINDS)).concat(PR_FIT_KINDS); }      // PR_FIT_KINDS: Phase 6, below
function prPlotKind() { return PR_PLOT_KINDS.some(k => k.id === pr.kind); }
function prLandscape() { return pr && ['plot', 'boards', 'timeline'].includes(pr.kind); }
const PR_KEY = 'mikostume.print';

// o: { kind?, personId?, scope? } — from the person card, sign-out sheets for one person; from a board, that board
function openPrint(o) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(PR_KEY) || '{}') || {}; } catch (_) {}
  pr = { kind: (o && o.kind) || (prKinds().some(k => k.id === saved.kind) ? saved.kind : 'sheets'),
    scope: o && o.personId ? 'p:' + o.personId : (o && o.scope) || '*', inactive: false, photos: saved.photos !== false, done: false };
  if (!prScopes().some(x => x.v === pr.scope)) pr.scope = '*';
  prOverlay.classList.add('open');
  prRender();
}
function prScopes() {
  if (prFitKind()) return prFitScopes();
  if (pr.kind === 'plot') return [{ v: '*', label: 'The whole show' }].concat(isProd() ? [...new Set(doc.scenes.map(x => x.act))].map(a => ({ v: 'a:' + a, label: a || '(no act)' })) : []);
  if (pr.kind === 'costumes') return [{ v: '*', label: isProd() ? 'Every track' : 'Every singer' }].concat(ownerRows().map(o => ({ v: 'o:' + o, label: ownerName(o) })));
  if (pr.kind === 'pieces') return [{ v: '*', label: 'Every piece' }, { v: 'shop', label: 'Shopping list (Needed + Sourcing)' }];
  if (pr.kind === 'boards') {
    const withBoard = doc.looks.filter(l => boardItems(l).length);
    return [{ v: '*', label: `Every board (${withBoard.length})` }]
      .concat(ownerRows().map(o => ({ v: 'o:' + o, label: `${ownerName(o)}: timeline and boards` })))
      .concat(withBoard.map(l => ({ v: 'l:' + l.id, label: `Look: ${l.name}${l.ownerIds.length ? ' · ' + l.ownerIds.map(ownerName).slice(0, 2).join(', ') + (l.ownerIds.length > 2 ? '…' : '') : ''}` })))
      .concat(pr.scope.startsWith('l:') && lookById(pr.scope.slice(2)) && !boardItems(lookById(pr.scope.slice(2))).length ? [{ v: pr.scope, label: 'Look: ' + lookById(pr.scope.slice(2)).name }] : []);
  }
  if (pr.kind === 'timeline') return [{ v: '*', label: isProd() ? 'Every track' : 'Every singer' }].concat(ownerRows().map(o => ({ v: 'o:' + o, label: ownerName(o) })));
  const out = [{ v: '*', label: isChoir() ? 'Every ensemble' : 'Everyone' }];
  if (isChoir()) doc.ensembles.forEach(e => out.push({ v: 'e:' + e.id, label: e.name }));
  if (pr.scope.startsWith('p:')) { const p = personById(pr.scope.slice(2)); if (p) out.push({ v: pr.scope, label: fullName(p) || '(no name)' }); }
  return out;
}
function prInScope(p) {
  if (!p) return false;
  if (pr.scope.startsWith('p:')) return p.id === pr.scope.slice(2);
  if (!pr.inactive && !p.active) return false;
  if (pr.scope.startsWith('e:')) return personEnsembleIds(p).includes(pr.scope.slice(2));
  return true;
}
function prRender() {
  const radio = k => `<label class="pr-kind"><input type="radio" name="prKind" value="${k.id}"${pr.kind === k.id ? ' checked' : ''}> ${esc(k.label)} <span>${esc(k.hint)}</span></label>`;
  prBody.innerHTML = `
    <div class="prt-side">
      <div class="modal-title">Print &amp; PDF</div>
      <div class="modal-sub">${esc(doc.name)}</div>
      <div class="prt-sec"><div class="mi-label">What</div>${isChoir() ? '' : '<div class="prt-grp">Garments</div>'}${PR_KINDS.map(radio).join('')}
        ${isChoir() ? '' : `<div class="prt-grp">Looks</div>${PR_PLOT_KINDS.map(radio).join('')}`}
        <div class="prt-grp">Fittings</div>${PR_FIT_KINDS.map(radio).join('')}</div>
      <div class="prt-sec"><div class="mi-label">${pr.kind === 'inventory' ? 'Items' : prPlotKind() || pr.kind === 'todos' ? 'Which' : 'Who'}</div>
        <select class="mi-select" id="prScope"${pr.kind === 'inventory' ? ' hidden' : ''}>${prScopes().map(s => `<option value="${esc(s.v)}"${s.v === pr.scope ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}</select>
        ${prPlotKind() || pr.kind === 'todos' || pr.kind === 'fitnotes' ? '' : `<label class="f-check"><input type="checkbox" id="prInactive"${pr.inactive ? ' checked' : ''}> ${pr.kind === 'inventory' ? 'Include retired items' : 'Include inactive people'}</label>`}
        ${pr.kind === 'todos' ? `<label class="f-check"><input type="checkbox" id="prDone"${pr.done ? ' checked' : ''}> Include done</label><div class="f-hint">Grouped as the To-do list is now.</div>` : ''}
        ${pr.kind === 'inventory' || pr.kind === 'pieces' || pr.kind === 'fitnotes' ? `<label class="f-check"><input type="checkbox" id="prPhotos"${pr.photos ? ' checked' : ''}> With photos</label>` : ''}</div>
      ${pr.kind === 'sheets' ? `<div class="prt-sec"><div class="mi-label">Care &amp; return note</div>
        <textarea class="mi-input pr-note" id="prNote" rows="5" placeholder="Printed on every sign-out sheet: how to care for it, when it comes back, what happens if it's lost…">${esc(doc.wearNote)}</textarea>
        <div class="f-hint">Kept with this ${esc(fileNoun())}.</div></div>` : ''}
      <div class="tb-fill"></div>
      <div class="prt-count" id="prCount"></div>
      <div class="modal-btns">
        <button class="mi-btn" id="prCancel">Cancel</button>
        <button class="mi-btn" id="prPrint">Print…</button>
        <button class="mi-btn mi-btn-go" id="prPdf" style="padding:9px 18px">Save PDF</button>
      </div>
    </div>
    <div class="prt-preview"><iframe id="prFrame" title="Preview"></iframe></div>`;
  prRefresh();
}
let prTimer = null;
function prRefresh() {
  const frame = document.getElementById('prFrame');
  if (!frame) return;
  const html = prDocument();
  const pages = (html.match(/class="pp-page"/g) || []).length;
  document.getElementById('prCount').textContent = pages ? `${pages} page${pages === 1 ? '' : 's'}` : 'Nothing to print.';
  document.getElementById('prPrint').disabled = !pages;
  document.getElementById('prPdf').disabled = !pages;
  frame.onload = () => {
    try {
      const d = frame.contentDocument;
      const st = d.createElement('style');
      st.textContent = `@media screen { html { zoom: ${Math.min(1, (frame.clientWidth - 24) / ((prLandscape() ? 11 : 8.5) * 96 + 40)).toFixed(3)}; } }`;
      d.head.appendChild(st);
    } catch (_) {}
  };
  frame.srcdoc = html;
}
prBody.addEventListener('change', e => {
  if (!pr) return;
  const t = e.target;
  if (t.name === 'prKind') { pr.kind = t.value; if (!prScopes().some(s => s.v === pr.scope)) pr.scope = '*'; try { localStorage.setItem(PR_KEY, JSON.stringify({ kind: pr.kind, photos: pr.photos })); } catch (_) {} prRender(); return; }
  if (t.id === 'prScope') pr.scope = t.value;
  else if (t.id === 'prInactive') pr.inactive = t.checked;
  else if (t.id === 'prDone') pr.done = t.checked;
  else if (t.id === 'prPhotos') { pr.photos = t.checked; try { localStorage.setItem(PR_KEY, JSON.stringify({ kind: pr.kind, photos: pr.photos })); } catch (_) {} }
  prRefresh();
});
prBody.addEventListener('input', e => {
  if (!pr || e.target.id !== 'prNote') return;
  doc.wearNote = e.target.value;
  markDirty();
  clearTimeout(prTimer);
  prTimer = setTimeout(prRefresh, 400);
});
prBody.addEventListener('click', e => {
  if (!pr) return;
  if (e.target.id === 'prCancel') prClose();
  else if (e.target.id === 'prPrint') prPrintNow();
  else if (e.target.id === 'prPdf') prSavePdf();
});
function prPrintNow() {
  const frame = document.getElementById('prFrame');
  if (!frame || !frame.contentWindow) return;
  try { frame.contentWindow.focus(); frame.contentWindow.print(); }
  catch (err) { toast('Could not print: ' + cleanErr(err), 'err'); }
}
function prFileName() {
  if (pr.kind === 'boards' && pr.scope.startsWith('l:')) { const l = lookById(pr.scope.slice(2)); return `Vision board - ${l ? l.name : 'Look'}.pdf`; }
  if ((pr.kind === 'boards' || pr.kind === 'timeline') && pr.scope.startsWith('o:')) return `${pr.kind === 'boards' ? 'Vision boards' : 'Timeline'} - ${ownerName(pr.scope.slice(2))}.pdf`;
  const k = prKinds().find(x => x.id === pr.kind);
  const s = prScopes().find(x => x.v === pr.scope);
  return `${k.label}${pr.kind !== 'inventory' && pr.scope !== '*' && s ? ' - ' + s.label : ''}.pdf`;
}
async function prSavePdf() {
  if (!docPath) {
    const ok = await ask(`Save the ${fileNoun()} first?`, `The PDF goes into the reports folder, so the ${fileNoun()} needs saving first.`,
      [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
    if (!ok || !(await saveDoc(false))) return;
  }
  const btn = document.getElementById('prPdf');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  let r;
  try { r = await bridge.reports.savePdf(prDocument(), docPath, prFileName()); }
  catch (err) { r = { error: cleanErr(err) }; }
  if (btn) { btn.disabled = false; btn.textContent = 'Save PDF'; }
  if (!r || r.error) { toast((r && r.error) || 'Could not save the PDF.', 'err'); return; }
  prClose();
  const ans = await ask(`Saved ${r.path.split(/[\\/]/).pop()}`, r.path, [
    { label: 'Close', value: '' }, { label: 'Show in Folder', value: 'reveal' }, { label: 'Open', value: 'open', cls: 'mi-btn-go' }], '');
  if (ans === 'open') bridge.reports.open(r.path);
  else if (ans === 'reveal') bridge.reports.reveal(r.path);
}
function printKeydown(e, ctrl) {
  if (!prOpen()) return false;
  if (e.key === 'Escape') { e.preventDefault(); prClose(); }
  else if (ctrl && e.key.toLowerCase() === 'p') { e.preventDefault(); prPrintNow(); }
  return true;
}

// ── The document ──────────────────────────────────────────────────────
const PR_CSS = `
@page { size: letter portrait; margin: 0.5in; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #fff; color: #111; font-family: 'Barlow Condensed', 'Arial Narrow', sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.pp-page { width: 7.5in; min-height: 10in; display: flex; flex-direction: column; page-break-after: always; break-after: page; }
.pp-page:last-child { page-break-after: auto; break-after: auto; }
.pp-head { display: flex; align-items: flex-end; gap: 12px; border-bottom: 1.5px solid #222; padding-bottom: 5px; }
.pp-title { font-size: 24px; font-weight: 700; line-height: 1.05; }
.pp-sub { font-size: 13px; color: #444; margin-top: 2px; }
.pp-fill { flex: 1; }
.pp-right { text-align: right; font-size: 13px; color: #444; }
.pp-body { flex: 1; margin-top: 10px; font-size: 13px; }
.pp-foot { display: flex; justify-content: space-between; font-size: 9.5px; color: #777; padding-top: 6px; border-top: 1px solid #ccc; margin-top: 10px; }
table.pt { width: 100%; border-collapse: collapse; table-layout: fixed; }
.pt th { font-size: 11px; text-transform: uppercase; letter-spacing: 1px; text-align: left; color: #444; border-bottom: 1.5px solid #222; padding: 0 6px 3px; }
.pt td { padding: 3px 6px; line-height: 1.35; border-bottom: 1px solid #e2e2e2; vertical-align: top; overflow: hidden; text-overflow: ellipsis; }
.pt tr { break-inside: avoid; }
.pt .grp td { font-weight: 700; font-size: 14px; border-bottom: 1px solid #999; padding-top: 10px; }
.pt .box { width: 14px; height: 14px; border: 1.5px solid #222; display: inline-block; }
.pt .dim { color: #777; }
.sh-name { font-size: 30px; font-weight: 700; margin-top: 18px; }
.sh-meta { font-size: 15px; color: #444; margin-bottom: 14px; }
.sh-note { margin-top: 18px; padding: 10px 12px; border: 1px solid #bbb; border-radius: 4px; font-size: 13px; line-height: 1.45; white-space: pre-wrap; }
.sh-sign { display: flex; gap: 28px; margin-top: 40px; font-size: 13px; }
.sh-sign div { flex: 1; border-top: 1px solid #222; padding-top: 4px; }
.sh-sign .d { flex: 0 0 1.8in; }
.pp-empty { color: #777; font-style: italic; margin-top: 20px; }
@media screen {
  html { background: #5c5c5c; }
  body { padding: 14px; background: #5c5c5c; }
  .pp-page { background: #fff; padding: 0.5in; width: 8.5in; min-height: 11in; margin: 0 auto 14px; box-shadow: 0 3px 14px rgba(0,0,0,0.45); }
}`;

function prDocument() {
  const printed = new Date().toLocaleDateString();
  const pages = { sheets: prSheets, issued: prIssued, out: prOut, return: prReturn, inventory: prInventory,
    plot: prPlot, costumes: prCostumes, pieces: prPieces, boards: prBoards, timeline: prTimeline,
    fitsheet: prFitSheet, todos: prTodos, fitnotes: prFitNotes }[pr.kind](printed);
  const css = prLandscape() ? PR_CSS.replace('size: letter portrait', 'size: letter landscape').replace('.pp-page { width: 7.5in; min-height: 10in;', '.pp-page { width: 10in; min-height: 7.5in;')
    .replace('.pp-page { background: #fff; padding: 0.5in; width: 8.5in; min-height: 11in;', '.pp-page { background: #fff; padding: 0.5in; width: 11in; min-height: 8.5in;') : PR_CSS;
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="mi-fonts.css"><style>${css}${PR_PLOT_CSS}${PR_BOARD_CSS}${PR_FIT_CSS}</style></head><body>${pages}</body></html>`;
}
function prPage(title, sub, right, body, printed, footNote) {
  return `<div class="pp-page"><div class="pp-head"><div><div class="pp-title">${esc(title)}</div><div class="pp-sub">${esc(sub)}</div></div><div class="pp-fill"></div><div class="pp-right">${esc(right || '')}</div></div>
    <div class="pp-body">${body}</div><div class="pp-foot"><span>MiKostume · ${esc(doc.name)}${footNote ? ' · ' + esc(footNote) : ''}</span><span>printed ${esc(printed)}</span></div></div>`;
}
function prScopeLabel() { const s = prScopes().find(x => x.v === pr.scope); return s ? s.label : ''; }
// The people in scope who are assigned something, or have something out
function prHolders() {
  return doc.people.filter(p => prInScope(p) && personItems(p).length).sort((a, b) => sortName(a).localeCompare(sortName(b)));
}
// Groups for the lists: by ensemble (Choir) then part; otherwise by part / role
function prGroups(people) {
  const byPart = list => list.slice().sort((a, b) => partRank(a.part) - partRank(b.part) || a.part.localeCompare(b.part) || sortName(a).localeCompare(sortName(b)));
  if (isChoir()) {
    const ens = pr.scope.startsWith('e:') ? [ensembleById(pr.scope.slice(2))].filter(Boolean) : doc.ensembles;
    const groups = ens.map(e => ({ name: e.name, people: byPart(people.filter(p => personEnsembleIds(p).includes(e.id))) })).filter(g => g.people.length);
    const none = people.filter(p => !personEnsembleIds(p).length);
    if (none.length && !pr.scope.startsWith('e:')) groups.push({ name: 'In no ensemble', people: byPart(none) });
    return groups;
  }
  return [{ name: '', people: isProd() ? people.slice().sort((a, b) => sortName(a).localeCompare(sortName(b))) : byPart(people) }];
}
function whoMeta(p) { return [p.part || p.role, isChoir() ? ensembleNames(p).join(', ') : ''].filter(Boolean).join(' · '); }

function prSheets(printed) {
  const people = prHolders();
  if (!people.length) return prPage('Sign-out Sheets', prScopeLabel(), '', '<div class="pp-empty">No one in this choice has anything assigned.</div>', printed);
  return people.map(p => {
    const items = personItems(p).sort(byTypeNumber);
    const rows = items.map(i => `<tr><td><b>${esc(itemLabel(i))}</b></td><td>${esc(i.size)}</td><td>${esc(i.length)}</td><td>${esc(i.desc)}</td><td>${esc(i.out ? (i.out.cond || i.condition) : i.condition)}</td>
      <td>${esc(fmtDate(i.assign && i.assign.personId === p.id ? i.assign.date : ''))}</td><td>${esc(i.out ? fmtDate(i.out.date) : '')}</td></tr>`).join('');
    const body = `<div class="sh-name">${esc(fullName(p) || '(no name)')}</div><div class="sh-meta">${esc(whoMeta(p))}</div>
      <table class="pt"><colgroup><col style="width:22%"><col style="width:9%"><col style="width:14%"><col><col style="width:12%"><col style="width:12%"><col style="width:12%"></colgroup>
      <thead><tr><th>Item</th><th>Size</th><th>Length</th><th>Description</th><th>Condition</th><th>Assigned</th><th>Handed out</th></tr></thead><tbody>${rows}</tbody></table>
      ${doc.wearNote.trim() ? `<div class="sh-note">${esc(doc.wearNote.trim())}</div>` : ''}
      <div class="sh-sign"><div>Singer signature</div><div class="d">Date</div></div>`;
    return prPage('Garment Sign-out', doc.name + (doc.year && !doc.name.includes(doc.year) ? ' · ' + doc.year : ''), '', body, printed);
  }).join('');
}
function prIssued(printed) {
  const groups = prGroups(prHolders());
  const rows = groups.map(g => (g.name ? `<tr class="grp"><td colspan="4">${esc(g.name)}</td></tr>` : '') + g.people.map(p => {
    const items = personItems(p).sort(byTypeNumber);
    return `<tr><td><b>${esc(fullName(p) || '(no name)')}</b></td><td>${esc(p.part || p.role || '')}</td><td>${esc(items.map(itemLabel).join(', '))}</td><td>${esc(items.map(i => i.size).filter(Boolean).join(', '))}</td></tr>`;
  }).join('')).join('');
  const body = rows ? `<table class="pt"><colgroup><col style="width:28%"><col style="width:12%"><col><col style="width:16%"></colgroup><thead><tr><th>Name</th><th>${isProd() ? 'Role' : 'Part'}</th><th>Items</th><th>Sizes</th></tr></thead><tbody>${rows}</tbody></table>`
    : '<div class="pp-empty">Nothing assigned.</div>';
  return prPage('Issued Items', prScopeLabel(), `${prHolders().length} people`, body, printed);
}
function prOut(printed) {
  const items = doc.wear.filter(i => i.out && prInScope(personById(i.out.personId)));
  const people = [...new Set(items.map(i => i.out.personId))].map(personById).filter(Boolean);
  const groups = prGroups(people);
  const rows = groups.map(g => (g.name ? `<tr class="grp"><td colspan="4">${esc(g.name)}</td></tr>` : '') + g.people.map(p => {
    const mine = items.filter(i => i.out.personId === p.id).sort(byTypeNumber);
    return `<tr><td><b>${esc(fullName(p) || '(no name)')}</b></td><td>${esc(mine.map(itemLabel).join(', '))}</td><td>${esc([...new Set(mine.map(i => fmtDate(i.out.date)))].join(', '))}</td><td class="dim">${esc(p.active ? '' : 'inactive')}</td></tr>`;
  }).join('')).join('');
  const body = rows ? `<table class="pt"><colgroup><col style="width:30%"><col><col style="width:16%"><col style="width:10%"></colgroup><thead><tr><th>Name</th><th>Items out</th><th>Since</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
    : '<div class="pp-empty">Everything is checked in.</div>';
  return prPage('Still Out', prScopeLabel(), `${items.length} item${items.length === 1 ? '' : 's'}`, body, printed);
}
function prReturn(printed) {
  const people = doc.people.filter(p => prInScope(p) && personItems(p).some(i => i.assign && i.assign.personId === p.id));
  const groups = prGroups(people);
  const rows = groups.map(g => (g.name ? `<tr class="grp"><td colspan="5">${esc(g.name)}</td></tr>` : '') + g.people.flatMap(p =>
    personItems(p).filter(i => i.assign && i.assign.personId === p.id).sort(byTypeNumber).map((i, n) => `<tr><td><span class="box"></span></td><td>${n ? '' : `<b>${esc(fullName(p) || '(no name)')}</b>`}</td><td>${esc(itemLabel(i))}</td><td>${esc(i.out ? 'out' : 'in storage')}</td><td></td></tr>`)).join('')).join('');
  const body = rows ? `<table class="pt"><colgroup><col style="width:5%"><col style="width:30%"><col style="width:22%"><col style="width:13%"><col></colgroup><thead><tr><th></th><th>Name</th><th>Item</th><th>Now</th><th>Condition / notes</th></tr></thead><tbody>${rows}</tbody></table>`
    : '<div class="pp-empty">Nothing assigned.</div>';
  return prPage('Return List', prScopeLabel(), '', body, printed);
}
function prInventory(printed) {
  const items = doc.wear.slice().sort(byTypeNumber).filter(i => pr.inactive || !isRetired(i));
  const ph = pr.photos && items.some(i => i.photo);
  let lastType = '';
  const rows = items.map(i => {
    const head = i.type !== lastType ? `<tr class="grp"><td colspan="${ph ? 7 : 6}">${esc(i.type)}</td></tr>` : '';
    lastType = i.type;
    return head + `<tr>${ph ? `<td class="ph">${i.photo ? `<img src="${esc(photoUrl(i.photo.thumb))}" alt="">` : ''}</td>` : ''}<td><b>${esc(i.number)}</b></td><td>${esc(i.size)}</td><td>${esc(i.length)}</td><td>${esc(i.condition)}</td><td>${esc(i.assign ? personName(i.assign.personId) : '')}</td><td>${esc(statusText(i))}</td></tr>`;
  }).join('');
  const body = rows ? `<table class="pt"><colgroup>${ph ? '<col style="width:0.8in">' : ''}<col style="width:10%"><col style="width:10%"><col style="width:18%"><col style="width:16%"><col><col style="width:18%"></colgroup><thead><tr>${ph ? '<th></th>' : ''}<th>No.</th><th>Size</th><th>Length</th><th>Condition</th><th>Assigned to</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>`
    : '<div class="pp-empty">No items.</div>';
  return prPage('Inventory', 'Garments' + (pr.inactive ? ', retired included' : ''), `${items.length} items`, body, printed);
}

// ── Phase 4: the costume plot, costume list, pieces ───────────────────
const PR_PLOT_CSS = `
table.pg { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 11.5px; }
.pg th, .pg td { border: 1px solid #bbb; padding: 3px 4px; vertical-align: top; overflow: hidden; }
.pg thead th { background: #eee; font-size: 11px; text-align: left; line-height: 1.2; }
.pg .own { width: 1.55in; font-weight: 700; }
.pg .own div { font-weight: 400; font-size: 10px; color: #555; }
.pg .lk { display: block; padding-left: 4px; border-left: 4px solid var(--c); line-height: 1.25; }
.pg .chg { font-weight: 700; }
.pg .need { color: #a05000; font-style: italic; }
.pg tr { break-inside: avoid; }
.cl-blk { break-inside: avoid; margin-bottom: 14px; }
.cl-name { font-size: 19px; font-weight: 700; border-bottom: 1px solid #222; padding-bottom: 2px; }
.cl-name span { font-size: 13px; font-weight: 400; color: #444; margin-left: 8px; }
.cl-look { display: grid; grid-template-columns: 1.6in 1fr; gap: 10px; padding: 5px 0; border-bottom: 1px solid #e2e2e2; }
.cl-lk { font-weight: 700; padding-left: 6px; border-left: 4px solid var(--c); }
.cl-when { font-size: 12px; color: #444; }
.cl-pcs { margin-top: 2px; font-size: 12.5px; }
.cl-pcs .st { font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; color: #555; }`;

function prPlot(printed) {
  if (!doc.scenes.length) return prPage('Costume Plot', '', '', `<div class="pp-empty">No ${sceneWord(2)} yet.</div>`, printed);
  const rows = ownerRows();
  const scenes = pr.scope.startsWith('a:') ? doc.scenes.filter(x => x.act === pr.scope.slice(2)) : doc.scenes;
  // A page per act, and no more than 12 columns a page
  const pages = [];
  actGroups(scenes).forEach(g => { for (let i = 0; i < g.scenes.length; i += 12) pages.push({ act: g.act, scenes: g.scenes.slice(i, i + 12), part: g.scenes.length > 12 ? Math.floor(i / 12) + 1 : 0 }); });
  const chgOf = o => { const out = new Set(); let last = ''; doc.scenes.forEach(x => { const l = cellLookId(o, x.id); if (l) { if (l !== last) out.add(x.id); last = l; } }); return out; };
  const chg = new Map(rows.map(o => [o, chgOf(o)]));
  return pages.map(pg => {
    const head = `<tr><th class="own">${esc(isProd() ? 'Track' : 'Singer')}</th>${pg.scenes.map(x => `<th>${esc(x.name)}</th>`).join('')}</tr>`;
    const body = rows.map(o => `<tr><td class="own">${esc(ownerName(o))}<div>${esc(ownerSub(o))}</div></td>${pg.scenes.map(x => {
      const l = lookById(cellLookId(o, x.id)), inn = x.inIds.includes(o);
      if (l) return `<td><span class="lk${chg.get(o).has(x.id) ? ' chg' : ''}" style="--c:${l.color}">${chg.get(o).has(x.id) ? '▸ ' : ''}${esc(l.name)}</span></td>`;
      return `<td>${inn ? '<span class="need">needs look</span>' : ''}</td>`;
    }).join('')}</tr>`).join('');
    const title = isProd() && pg.act ? `Costume Plot · ${pg.act}${pg.part ? ` (${pg.part})` : ''}` : `Costume Plot${pg.part ? ` (${pg.part})` : ''}`;
    return prPage(title, doc.name, `${rows.length} ${ownerWord(rows.length)} · ▸ = change of look`, `<table class="pg"><thead>${head}</thead><tbody>${body}</tbody></table>`, printed);
  }).join('');
}
function prCostumes(printed) {
  const owners = pr.scope.startsWith('o:') ? [pr.scope.slice(2)].filter(isOwner) : ownerRows();
  const blocks = owners.map(o => {
    const looks = looksOf(o).map(l => ({ l, sc: lookScenes(l, o) })).sort((a, b) => (a.sc.length ? doc.scenes.indexOf(a.sc[0]) : 1e6) - (b.sc.length ? doc.scenes.indexOf(b.sc[0]) : 1e6));
    const rows = looks.map(({ l, sc }) => `<div class="cl-look"><div><div class="cl-lk" style="--c:${l.color}">${esc(l.name)}</div><div class="cl-when">${esc(sc.length ? spanText(sc) : 'not placed yet')}</div></div>
      <div>${l.pieceIds.map(pieceById).filter(Boolean).map(p => `<div class="cl-pcs">${esc(p.desc || '(no description)')}${p.size ? ' · size ' + esc(p.size) : ''}${p.tag ? ' · ' + esc(p.tag) : ''} <span class="st">${esc(statusLabel(p.status))}</span></div>`).join('') || '<div class="cl-pcs dim">No pieces yet</div>'}
      ${l.notes.trim() ? `<div class="cl-when">${esc(l.notes.trim())}</div>` : ''}</div></div>`).join('');
    const need = doc.scenes.filter(x => x.inIds.includes(o) && !cellLookId(o, x.id));
    return `<div class="cl-blk"><div class="cl-name">${esc(ownerName(o))}<span>${esc(ownerSub(o))}</span></div>${rows || '<div class="pp-empty">No looks yet.</div>'}
      ${need.length ? `<div class="cl-when" style="margin-top:4px">Needs a look: ${esc(spanText(need))}</div>` : ''}</div>`;
  }).join('');
  return prPage('Costume List', doc.name, prScopeLabel(), blocks || '<div class="pp-empty">No one yet.</div>', printed);
}
function prPieces(printed) {
  const list = doc.pieces.filter(p => pr.scope !== 'shop' || ['needed', 'sourcing'].includes(p.status));
  const ph = pr.photos && list.some(p => pieceThumbRel(p));
  const srcLinks = p => pieceSourcePictures(p.id).filter(x => x.it.url || x.it.price)
    .map(x => `<div class="src">${x.it.price ? esc(x.it.price) + ' · ' : ''}${esc(x.it.url)}</div>`).join('') +
    (pr.scope === 'shop' ? doc.todos.filter(t => t.pieceId === p.id && !t.done).map(t => `<div class="src">☐ ${esc(t.text)}${t.who ? ' · ' + esc(t.who) : ''}${t.due ? ' · due ' + esc(fmtDate(t.due)) : ''}</div>`).join('') : '');      // Phase 6
  const rank = new Map(PIECE_STATUSES.map((s, i) => [s.id, i]));
  list.sort((a, b) => rank.get(a.status) - rank.get(b.status) || a.type.localeCompare(b.type) || a.desc.localeCompare(b.desc));
  let last = '';
  const rows = list.map(p => {
    const head = p.status !== last ? `<tr class="grp"><td colspan="${ph ? 8 : 7}">${esc(statusLabel(p.status))}</td></tr>` : '';
    last = p.status;
    const looks = doc.looks.filter(l => l.pieceIds.includes(p.id));
    const th = pieceThumbRel(p);
    return head + `<tr>${ph ? `<td class="ph">${th ? `<img src="${esc(photoUrl(th))}" alt="">` : ''}</td>` : ''}<td>${pr.scope === 'shop' ? '<span class="box"></span> ' : ''}${esc(p.tag)}</td><td><b>${esc(p.desc || '(no description)')}</b>${p.color ? ' · ' + esc(p.color) : ''}${p.size ? ' · ' + esc(p.size) : ''}${srcLinks(p)}</td><td>${esc(p.type)}</td>
      <td>${esc(looks.map(l => l.name + (l.ownerIds.length ? ' (' + l.ownerIds.map(ownerName).join(', ') + ')' : '')).join('; '))}</td><td>${esc(p.source)}</td><td>${esc(p.location)}</td><td>${esc(p.cost)}</td></tr>`;
  }).join('');
  const body = rows ? `<table class="pt"><colgroup>${ph ? '<col style="width:0.8in">' : ''}<col style="width:9%"><col style="width:24%"><col style="width:11%"><col><col style="width:10%"><col style="width:11%"><col style="width:8%"></colgroup>
    <thead><tr>${ph ? '<th></th>' : ''}<th>Tag</th><th>Piece</th><th>Type</th><th>Look · worn by</th><th>Source</th><th>Location</th><th>Cost</th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="pp-empty">No pieces.</div>';
  return prPage(pr.scope === 'shop' ? 'Shopping List' : 'Pieces', doc.name, `${list.length} piece${list.length === 1 ? '' : 's'}`, body, printed);
}

// ── Phase 5: vision boards and the timeline ───────────────────────────
const PR_BOARD_CSS = `
.pt td.ph { padding: 3px; } .pt td.ph img { width: 0.7in; height: 0.7in; object-fit: cover; border: 1px solid #ccc; display: block; }
.pt .src { font-size: 10.5px; color: #555; word-break: break-all; }
.bm { position: relative; overflow: hidden; }
.bm-w { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.bd-item { position: absolute; overflow: hidden; }
.bd-img { overflow: visible; }
.bd-img img { width: 100%; height: 100%; display: block; object-fit: fill; }
.bd-cap { position: absolute; left: 0; top: 100%; width: 100%; margin-top: 4px; font-size: 14px; line-height: 18px; color: #222; text-align: center;
  white-space: pre-wrap; word-break: break-word; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.bd-note { background: #fbf3c8; border: 1px solid #d8c880; border-radius: 3px; padding: 8px 10px; }
.bd-note-t { white-space: pre-wrap; line-height: 1.25; color: #222; overflow: hidden; height: 100%; font-family: 'Barlow Condensed', 'Arial Narrow', sans-serif; }
.bd-sw { display: flex; flex-direction: column; background: #fff; border: 1px solid #ccc; }
.bd-sw-c { flex: 1; }
.bd-sw-n { font-size: 13px; padding: 3px 5px; color: #222; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bd-num { position: absolute; left: 4px; top: 4px; min-width: 22px; height: 22px; padding: 0 5px; border-radius: 11px; background: #111; color: #fff; font: 700 14px/22px 'Barlow Condensed', sans-serif; text-align: center; }
.pb-board { border: 1px solid #ccc; margin: 0 auto; }
.pb-caps { columns: 2; column-gap: 0.35in; margin-top: 10px; font-size: 12px; line-height: 1.35; }
.pb-cap { break-inside: avoid; margin-bottom: 5px; }
.pb-cap b { display: inline-block; min-width: 20px; }
.pb-cap .k { font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; color: #666; }
.pb-cap .u { color: #335; word-break: break-all; }
.pb-pal { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; font-size: 11px; color: #444; }
.pb-pal span { display: inline-flex; align-items: center; gap: 4px; }
.pb-pal i { width: 14px; height: 14px; border: 1px solid #999; display: inline-block; }
.pb-notes { font-size: 12px; color: #333; margin-top: 6px; white-space: pre-wrap; }
.pt-row { display: flex; flex-wrap: wrap; gap: 0.16in; align-items: flex-start; }
.pt-card { width: 2.3in; border: 1px solid #bbb; border-top: 5px solid var(--c); break-inside: avoid; }
.pt-card .bm, .pt-card .pt-none { width: 100%; height: 1.45in; background: #f6f6f6; }
.pt-none { display: flex; align-items: center; justify-content: center; color: #999; font-size: 12px; font-style: italic; }
.pt-name { font-size: 15px; font-weight: 700; padding: 4px 6px 0; }
.pt-span { font-size: 11.5px; color: #444; padding: 0 6px; }
.pt-sw { display: flex; gap: 3px; padding: 4px 6px 6px; } .pt-sw i { width: 14px; height: 14px; border: 1px solid #999; }
.pt-loose { font-size: 12px; text-transform: uppercase; letter-spacing: 1px; color: #666; margin: 12px 0 6px; }`;

// Landscape letter: 10 in × 7.5 in inside the margins; the board takes what the captions leave
function prBoardPage(l, owner, printed) {
  const b = l.board;
  const imgs = boardImagesInOrder(b);
  const numbers = new Map(imgs.map((it, i) => [it.id, i + 1]));
  // captions print under their pictures; the list underneath is for where to get things
  const caps = imgs.filter(it => it.role === 'source' || it.url || it.price);
  const sw = boardSwatches(b);
  const H = caps.length > 8 ? 380 : caps.length ? 450 : 560;
  const mini = boardMiniHtml(b, 960, H, { thumbs: false, numbers, pad: 4, maxScale: 2, caps: true });
  const capHtml = caps.map(it => `<div class="pb-cap"><b>${numbers.get(it.id)}.</b> ${it.role === 'source' ? '<span class="k">Source</span> ' : ''}${esc(it.caption || '')}
      ${it.price ? ` · <b>${esc(it.price)}</b>` : ''}${it.pieceId && pieceById(it.pieceId) && pieceById(it.pieceId).desc !== it.caption ? ` · for ${esc(pieceById(it.pieceId).desc || 'a piece')}` : ''}${it.url ? `<div class="u">${esc(it.url)}</div>` : ''}</div>`).join('');
  const spans = l.ownerIds.map(o => { const sc = lookScenes(l, o); return `${ownerName(o)}: ${sc.length ? spanText(sc) : 'not placed yet'}`; }).join(' · ');
  const body = (mini ? `<div class="pb-board" style="width:960px">${mini}</div>` : '<div class="pp-empty">Nothing on this board yet.</div>') +
    (sw.length ? `<div class="pb-pal">${sw.map(x => `<span><i style="background:${esc(x.color)}"></i>${esc(x.name || x.color.toUpperCase())}</span>`).join('')}</div>` : '') +
    (caps.length ? `<div class="pb-caps">${capHtml}</div>` : '') +
    (l.notes.trim() ? `<div class="pb-notes">${esc(l.notes.trim())}</div>` : '');
  return prPage(l.name, spans || 'Worn by no one yet', owner ? ownerName(owner) : 'Vision board', body, printed, 'For private design reference');
}
function prTimelinePage(o, printed) {
  const list = ownerLooksInOrder(o);
  const card = ({ l, sc }) => {
    const mini = boardMiniHtml(l.board, 221, 139, { thumbs: true, pad: 3 });
    return `<div class="pt-card" style="--c:${l.color}">${mini || '<div class="pt-none">no board</div>'}
      <div class="pt-name">${esc(l.name)}</div><div class="pt-span">${esc(sc.length ? spanText(sc) : 'not placed yet')}</div>
      <div class="pt-sw">${boardSwatches(l.board).slice(0, 8).map(x => `<i style="background:${esc(x.color)}"></i>`).join('')}</div></div>`;
  };
  const placed = list.filter(x => x.sc.length), loose = list.filter(x => !x.sc.length);
  const body = list.length ? `<div class="pt-row">${placed.map(card).join('')}</div>${loose.length ? `<div class="pt-loose">Not placed yet</div><div class="pt-row">${loose.map(card).join('')}</div>` : ''}`
    : '<div class="pp-empty">No looks yet.</div>';
  return prPage(`Timeline · ${ownerName(o)}`, ownerSub(o), `${list.length} look${list.length === 1 ? '' : 's'}`, body, printed, 'For private design reference');
}
function prBoards(printed) {
  if (pr.scope.startsWith('l:')) { const l = lookById(pr.scope.slice(2)); return l ? prBoardPage(l, '', printed) : ''; }
  if (pr.scope.startsWith('o:')) {
    const o = pr.scope.slice(2); if (!isOwner(o)) return '';
    return prTimelinePage(o, printed) + ownerLooksInOrder(o).filter(x => boardItems(x.l).length).map(x => prBoardPage(x.l, o, printed)).join('');
  }
  // every board: in the order of the plot's rows, each look once
  const seen = new Set(), out = [];
  ownerRows().forEach(o => ownerLooksInOrder(o).forEach(({ l }) => { if (!seen.has(l.id) && boardItems(l).length) { seen.add(l.id); out.push(prBoardPage(l, '', printed)); } }));
  doc.looks.forEach(l => { if (!seen.has(l.id) && boardItems(l).length) { seen.add(l.id); out.push(prBoardPage(l, '', printed)); } });
  return out.join('') || prPage('Vision Boards', doc.name, '', '<div class="pp-empty">No boards yet: open a look’s board and add pictures.</div>', printed);
}
function prTimeline(printed) {
  const owners = pr.scope.startsWith('o:') ? [pr.scope.slice(2)].filter(isOwner) : ownerRows();
  return owners.map(o => prTimelinePage(o, printed)).join('') || prPage('Timeline', doc.name, '', '<div class="pp-empty">No one yet.</div>', printed);
}

// ── Phase 6: fittings and the to-do list ──────────────────────────────
const PR_FIT_CSS = `
.fs-top { display: grid; grid-template-columns: 1.15in 1fr; gap: 14px; align-items: center; margin-top: 4px; }
.fs-shot { width: 1.15in; height: 1.15in; border: 1px solid #bbb; border-radius: 4px; overflow: hidden; display: flex; align-items: center; justify-content: center; font-size: 30px; font-weight: 700; color: #888; background: #f3f3f3; }
.fs-shot { position: relative; }
.fs-shot-img { position: absolute; inset: 0; background-size: cover; background-position: center; }
.fs-name { font-size: 28px; font-weight: 700; line-height: 1.05; }
.fs-meta { font-size: 14px; color: #444; margin-top: 3px; }
.fs-h { font-size: 12px; text-transform: uppercase; letter-spacing: 1px; color: #444; border-bottom: 1.5px solid #222; padding-bottom: 2px; margin: 12px 0 5px; }
.fs-meas { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0 10px; }
.fs-m { display: flex; justify-content: space-between; gap: 6px; border-bottom: 1px solid #ccc; padding: 3px 0 1px; font-size: 12.5px; break-inside: avoid; }
.fs-m span { color: #555; font-size: 11px; }
.fs-m b { min-width: 0.55in; text-align: right; }
.fs-note { border: 1px solid #bbb; border-radius: 4px; padding: 6px 8px; font-size: 12.5px; white-space: pre-wrap; margin-top: 6px; }
.fs-look { display: grid; grid-template-columns: 1.7in 1fr; gap: 10px; padding: 3px 0; border-bottom: 1px solid #e2e2e2; break-inside: avoid; }
.fs-look .cl-pcs { margin-top: 0; }
.fs-td { display: flex; gap: 8px; align-items: baseline; padding: 2px 0; font-size: 13px; break-inside: avoid; }
.fs-td .bx { flex: 0 0 auto; width: 12px; height: 12px; border: 1.5px solid #222; display: inline-block; position: relative; top: 1px; text-align: center; font-size: 10px; line-height: 10px; }
.fs-td .m { color: #555; font-size: 11.5px; }
.fs-lines div { height: 0.32in; border-bottom: 1px solid #aaa; }
.fn-blk { break-inside: avoid; margin-bottom: 12px; }
.fn-head { display: flex; gap: 10px; align-items: baseline; border-bottom: 1px solid #222; padding-bottom: 2px; }
.fn-head b { font-size: 17px; }
.fn-head span { font-size: 12.5px; color: #444; }
.fn-ph { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.fn-ph img { width: 0.9in; height: 0.9in; object-fit: cover; border: 1px solid #ccc; }
.pt td.tk { text-align: center; }`;
const PR_FIT_KINDS = [
  { id: 'fitsheet', label: 'Fitting sheet', hint: 'a page per person' },
  { id: 'todos', label: 'To-do list', hint: 'boxes to tick' },
  { id: 'fitnotes', label: 'Fitting notes', hint: 'each fitting, its lines' }
];
function prFitKind() { return PR_FIT_KINDS.some(k => k.id === pr.kind); }
function prFitScopes() {
  const people = doc.people.filter(p => !p.crew).sort((a, b) => sortName(a).localeCompare(sortName(b)));
  if (pr.kind === 'fitsheet') return [{ v: '*', label: 'Everyone' }].concat(people.map(p => ({ v: 'p:' + p.id, label: fullName(p) || '(no name)' })));
  if (pr.kind === 'fitnotes') return [{ v: '*', label: `Everyone (${doc.fittings.length} fitting${doc.fittings.length === 1 ? '' : 's'})` }]
    .concat(people.filter(p => doc.fittings.some(f => f.personId === p.id) || pr.scope === 'p:' + p.id).map(p => ({ v: 'p:' + p.id, label: fullName(p) || '(no name)' })));
  const whos = [...new Map(doc.todos.filter(t => t.who).map(t => [t.who.toLowerCase(), t.who])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  return [{ v: '*', label: 'Every to-do' }]
    .concat(whos.map(([k, w]) => ({ v: 'w:' + k, label: 'Who: ' + w })))
    .concat(people.filter(p => doc.todos.some(t => t.personId === p.id)).map(p => ({ v: 'p:' + p.id, label: 'For: ' + (fullName(p) || '(no name)') })))
    .concat(hasPlot() ? doc.pieces.filter(pc => doc.todos.some(t => t.pieceId === pc.id)).map(pc => ({ v: 'c:' + pc.id, label: 'Piece: ' + (pc.desc || '(no description)') })) : []);
}
function prShotHtml(p) {
  // The headshot is a background over the initials: if MiKast's picture isn't there any more (a moved folder), the initials show, never a broken picture
  return `<div class="fs-shot"><span>${esc(initials(p))}</span>${p.mikastShot ? `<div class="fs-shot-img" style="background-image:url(&quot;${esc(fileUrl(p.mikastShot))}&quot;)"></div>` : ''}</div>`;
}
function prTdRow(t, withFor) {
  const meta = [withFor && t.personId ? fitPersonName(t.personId) : '', tdLookText(t), tdPieceText(t), t.who, t.due ? 'due ' + fmtDate(t.due) : ''].filter(Boolean).join(' · ');
  return `<div class="fs-td"><span class="bx">${t.done ? '✓' : ''}</span><span>${esc(t.text || '(no text)')}${meta ? ` <span class="m">${esc(meta)}</span>` : ''}</span></div>`;
}
function prFitSheet(printed) {
  const people = doc.people.filter(p => !p.crew && prInScope(p)).sort((a, b) => sortName(a).localeCompare(sortName(b)));
  if (!people.length) return prPage('Fitting Sheet', doc.name, '', '<div class="pp-empty">No one to print.</div>', printed);
  const unit = measUnitLabel(doc.units);
  return people.map(p => {
    const meta = [isProd() ? p.role : p.part, isProd() ? billingLabel(p.billing) : '', isChoir() ? ensembleNames(p).join(', ') : '', p.pronouns].filter(Boolean).join(' · ');
    const meas = MEAS_FIELDS.filter(f => f.kind !== 'long').map(f => `<div class="fs-m"><span>${esc(f.label)}${f.kind === 'len' ? ' (' + unit + ')' : ''}</span><b>${esc(p.meas[f.key] || '')}</b></div>`).join('');
    const looks = personLooks(p);
    const owners = personLookOwners(p);
    const lookHtml = looks.map(l => {
      const sc = owners.filter(o => l.ownerIds.includes(o)).flatMap(o => lookScenes(l, o));
      return `<div class="fs-look"><div><div class="cl-lk" style="--c:${l.color}">${esc(l.name)}</div><div class="cl-when">${esc(sc.length ? spanText([...new Set(sc)].sort((a, b) => doc.scenes.indexOf(a) - doc.scenes.indexOf(b))) : 'not placed yet')}</div></div>
        <div>${l.pieceIds.map(pieceById).filter(Boolean).map(pc => `<div class="cl-pcs">${esc(pc.desc || '(no description)')}${pc.size ? ' · size ' + esc(pc.size) : ''}${pc.tag ? ' · ' + esc(pc.tag) : ''} <span class="st">${esc(statusLabel(pc.status))}</span></div>`).join('') || '<div class="cl-pcs dim">No pieces yet</div>'}</div></div>`;
    }).join('');
    const items = personItems(p).sort(byTypeNumber);
    const wearHtml = items.map(i => `<div class="fs-look"><div><b>${esc(itemLabel(i))}</b></div><div class="cl-pcs">${esc([i.size && 'size ' + i.size, i.length, i.desc, i.condition].filter(Boolean).join(' · '))}</div></div>`).join('');
    const open = personTodos(p).filter(t => !t.done);
    const last = personFittings(p)[0];
    const lastNotes = last ? last.lines.filter(ln => ln.noteOnly && ln.text.trim()) : [];
    const body = `<div class="fs-top">${prShotHtml(p)}<div><div class="fs-name">${esc(fullName(p) || '(no name)')}</div><div class="fs-meta">${esc(meta)}</div>
        <div class="fs-meta">${p.meas.measDate || p.meas.measBy ? esc(['Measured', p.meas.measDate ? p.meas.measDate : '', p.meas.measBy ? 'by ' + p.meas.measBy : ''].filter(Boolean).join(' ')) : 'Not measured yet'}</div></div></div>
      <div class="fs-h">Measurements</div><div class="fs-meas">${meas}</div>
      ${p.meas.costumeNotes ? `<div class="fs-note"><b>Costume notes:</b> ${esc(p.meas.costumeNotes)}</div>` : ''}
      ${hasPlot() ? `<div class="fs-h">Looks</div>${lookHtml || '<div class="pp-empty" style="margin-top:4px">No looks yet.</div>'}` : ''}
      ${items.length || !hasPlot() ? `<div class="fs-h">Garments</div>${wearHtml || '<div class="pp-empty" style="margin-top:4px">Nothing assigned.</div>'}` : ''}
      ${open.length ? `<div class="fs-h">Open to-dos</div>${open.map(t => prTdRow(t, false)).join('')}` : ''}
      ${lastNotes.length ? `<div class="fs-h">Notes from the last fitting (${esc(fmtDate(last.date))})</div>${lastNotes.map(ln => `<div class="fs-td"><span>✎</span><span>${esc(ln.text)}</span></div>`).join('')}` : ''}
      <div class="fs-h">This fitting</div><div class="fs-lines">${'<div></div>'.repeat(7)}</div>`;
    return prPage('Fitting Sheet', doc.name, 'Date: ____________', body, printed);
  }).join('');
}
function prTodoList() {
  return doc.todos.filter(t => {
    if (!pr.done && t.done) return false;
    if (pr.scope.startsWith('w:')) return t.who.toLowerCase() === pr.scope.slice(2);
    if (pr.scope.startsWith('p:')) return t.personId === pr.scope.slice(2);
    if (pr.scope.startsWith('c:')) return t.pieceId === pr.scope.slice(2);
    return true;
  });
}
function prTodos(printed) {
  const list = prTodoList().sort(tdCompare);
  const groups = new Map();
  list.forEach(t => { const k = tdGroup === 'none' ? '' : tdGroupKey(t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); });
  const gs = [...groups.entries()].map(([k, l]) => Object.assign({ key: k, list: l }, k ? tdGroupInfo(k, l) : { label: '', rank: '' }))
    .sort((a, b) => String(a.rank).localeCompare(String(b.rank), undefined, { numeric: true }));
  const pc = hasPlot();
  const cols = 7 + (pc ? 1 : 0);
  const rows = gs.map(g => (g.label ? `<tr class="grp"><td colspan="${cols}">${esc(g.label)}</td></tr>` : '') + g.list.map(t => `<tr><td class="tk"><span class="box">${t.done ? '✓' : ''}</span></td><td><b>${esc(t.text || '(no text)')}</b></td>
      <td>${esc(t.personId ? fitPersonName(t.personId) : '')}</td>${pc ? `<td>${esc(tdPieceText(t))}</td>` : ''}<td>${esc(tdLookText(t))}</td><td>${esc(t.who)}</td><td>${esc(t.due ? fmtDate(t.due) : '')}${isOverdue(t) ? ' <b>!</b>' : ''}</td><td class="dim">${esc(fromText(t))}</td></tr>`).join('')).join('');
  const body = rows ? `<table class="pt"><colgroup><col style="width:5%"><col><col style="width:13%">${pc ? '<col style="width:13%">' : ''}<col style="width:12%"><col style="width:10%"><col style="width:10%"><col style="width:13%"></colgroup>
    <thead><tr><th></th><th>To-do</th><th>For</th>${pc ? '<th>Piece</th>' : ''}<th>${lookWord()}</th><th>Who</th><th>Due</th><th>From</th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="pp-empty">Nothing to do.</div>';
  const open = list.filter(t => !t.done).length;
  return prPage('To-do List', doc.name + (pr.scope !== '*' ? ' · ' + prScopeLabel() : ''), `${open} open${pr.done ? ` · ${list.length - open} done` : ''}`, body, printed);
}
function prFitNotes(printed) {
  const fits = doc.fittings.filter(f => pr.scope === '*' || f.personId === pr.scope.slice(2))
    .sort((a, b) => { const x = personById(a.personId), y = personById(b.personId); return (x ? sortName(x) : '￿').localeCompare(y ? sortName(y) : '￿') || b.date.localeCompare(a.date); });
  const blocks = fits.map(f => {
    const lines = f.lines.filter(ln => lineText(ln).trim()).map(ln => {
      const t = lineTodo(ln);
      const several = hasPlot() ? f.lookIds.length > 1 : f.wearIds.length > 1;
      const meta = t ? [several ? tdLookText(t) : '', tdPieceText(t), t.who, t.due ? 'due ' + fmtDate(t.due) : ''].filter(Boolean).join(' · ') : (pieceById(ln.pieceId) ? pieceById(ln.pieceId).desc : '');
      return `<div class="fs-td">${ln.noteOnly ? '<span>✎</span>' : `<span class="bx">${t && t.done ? '✓' : ''}</span>`}<span>${esc(lineText(ln))}${meta ? ` <span class="m">${esc(meta)}</span>` : ''}</span></div>`;
    }).join('');
    const tried = triedText(f);
    return `<div class="fn-blk"><div class="fn-head"><b>${esc(fitPersonName(f.personId))}</b><span>${esc(fmtDate(f.date))}</span>${tried ? `<span>Tried on: ${esc(tried)}</span>` : ''}</div>
      ${lines || '<div class="pp-empty" style="margin-top:4px">No notes.</div>'}
      ${pr.photos && f.photos.length ? `<div class="fn-ph">${f.photos.map(ph => `<img src="${esc(photoUrl(ph.thumb || ph.file))}" alt="">`).join('')}</div>` : ''}</div>`;
  }).join('');
  return prPage('Fitting Notes', doc.name + (pr.scope !== '*' ? ' · ' + prScopeLabel() : ''), `${fits.length} fitting${fits.length === 1 ? '' : 's'}`, blocks || '<div class="pp-empty">No fittings yet.</div>', printed);
}
