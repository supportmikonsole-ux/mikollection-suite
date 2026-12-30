'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: borrowers from MiKast (Phase 2, MiKhoral_Phase2_Plan.md §3)
   - Link one or more .mikast files (the library card in the Fields view)
   - Read only: names, section, groups, active, and the sign-in number
   - The sign-in numbers (student IDs with School numbers) are kept in
     memory for Fast Scan and never saved in the .mikhoral file
   ════════════════════════════════════════════════════════════════════ */

// link id -> { prod } | { missing:true } | { error }
const mkData = new Map();

async function mkRead(link) {
  let r;
  try { r = await bridge.mikast.read(link.path); } catch (err) { r = { error: cleanErr(err) }; }
  if (r && r.prod) {
    link.prodId = r.prod.id;
    link.name = r.prod.name;
    mkData.set(link.id, { prod: r.prod });
  } else {
    mkData.set(link.id, r && r.missing ? { missing: true } : { error: (r && r.error) || 'Could not read it.' });
  }
}
// After a file is opened: read every linked MiKast file
async function mkLoadAll() {
  mkData.clear();
  const forDoc = doc;
  const links = doc.mikastLinks.slice();
  await Promise.all(links.map(mkRead));
  if (doc !== forDoc) return;                                 // another file was opened meanwhile
  const bad = links.filter(l => !(mkData.get(l.id) || {}).prod);
  if (bad.length) toast(`MiKast ${bad.length === 1 ? 'file' : 'files'} not found: ${bad.map(l => l.name).join(', ')}. Borrowers from ${bad.length === 1 ? 'it' : 'them'} can’t be picked until ${bad.length === 1 ? 'it is' : 'they are'} found (Fields ▸ library card).`, 'err');
  if (mode === 'fields') renderFieldCard();
}

// Everyone, across the linked files
function mkPeople() {
  const out = [];
  for (const link of doc.mikastLinks) {
    const d = mkData.get(link.id);
    if (!d || !d.prod) continue;
    const gname = new Map(d.prod.groups.map(g => [g.id, g.name]));
    d.prod.people.forEach(p => out.push({
      key: link.id + ':' + p.id, link: link.id, linkName: link.name, pid: p.id,
      first: p.first, last: p.last, name: [p.first, p.last].filter(Boolean).join(' ') || '(no name)',
      section: p.section, groups: p.groups.map(g => gname.get(g)).filter(Boolean), groupIds: p.groups, active: p.active, number: p.number
    }));
  }
  return out;
}
function mkGroups() {
  const out = [];
  for (const link of doc.mikastLinks) {
    const d = mkData.get(link.id);
    if (!d || !d.prod) continue;
    d.prod.groups.forEach(g => out.push({ key: link.id + ':' + g.id, link: link.id, gid: g.id, name: g.name, linkName: link.name }));
  }
  return out;
}
function mkPersonByKey(key) { return mkPeople().find(p => p.key === key) || null; }
// A scanned or typed sign-in number (student ID)
function mkByNumber(num) {
  num = String(num || '').trim();
  return num ? mkPeople().filter(p => p.number === num) : [];
}
// Names that match what is typed (all words, any order)
function mkSearch(q, limit) {
  const terms = searchTerms(q);
  const list = mkPeople().filter(p => !terms.length || matchesTerms(fold(`${p.first} ${p.last} ${p.section} ${p.groups.join(' ')}`), terms));
  list.sort((a, b) => (b.active - a.active) || fold(a.last + ' ' + a.first).localeCompare(fold(b.last + ' ' + b.first)));
  return limit ? list.slice(0, limit) : list;
}
// The borrower as kept on a loan
function whoFromPerson(p) { return { kind: 'mikast', link: p.link, pid: p.pid, name: p.name, section: p.section }; }
function whoOutside(name, note) { return { kind: 'outside', name: String(name || '').trim() || 'Outside borrower', note: String(note || '').trim(), section: '' }; }
function whoKey(w) { return w.kind === 'mikast' ? `${w.link}:${w.pid}` : 'out:' + fold(w.name); }
function whoText(w) { return w.kind === 'outside' ? `${w.name}${w.note ? ' (' + w.note + ')' : ''}` : `${w.name}${w.section ? ' · ' + w.section : ''}`; }

// ── The library card (Fields view): Borrowers from MiKast ─────────────
function mikastCardHtml() {
  const rows = doc.mikastLinks.map(l => {
    const d = mkData.get(l.id) || {};
    const st = d.prod ? `${plural(d.prod.people.filter(p => p.active).length, 'person', 'people')} · ${plural(d.prod.groups.length, 'group')}${d.prod.numbers === 'school' ? ' · school ID numbers' : ''}`
      : d.missing ? '<span class="warn">not found</span>' : d.error ? `<span class="warn">${esc(d.error)}</span>` : 'reading…';
    return `<div class="cc-item"><span class="t-name" title="${esc(l.path)}">${esc(l.name)}</span><span class="t-meta">${st}</span>
      ${d.prod ? '' : `<button class="mi-btn sm-btn" data-mk-act="find" data-mk="${esc(l.id)}" title="Point to where the file is now">Find…</button>`}
      <button class="mi-btn sm-btn x-btn" data-mk-act="unlink" data-mk="${esc(l.id)}" title="Unlink this MiKast file">✕</button></div>`;
  }).join('');
  return `<div class="f-row top"><span class="mi-label" style="padding-top:6px">Borrowers</span>
    <div>${rows ? `<div class="cc-list">${rows}</div>` : ''}
      <div class="cc-actions"><button class="mi-btn" data-mk-act="link">Link a MiKast File…</button>${doc.mikastLinks.length ? '<button class="mi-btn" data-mk-act="reread" title="Read the MiKast files again">Read Again</button>' : ''}</div>
      <div class="f-hint">Singers to check music out to come from MiKast (read only; nothing is changed there). Sign-in numbers are used to find someone by a scanned student ID and are never saved in this library.</div></div></div>`;
}
async function mikastCardAct(act, linkId) {
  if (act === 'link' || act === 'find') {
    let r;
    try { r = await bridge.mikast.pick(); } catch (err) { r = { error: cleanErr(err) }; }
    if (!r || r.canceled) return;
    if (r.error || r.missing) { toast(r.error || 'That file is not there.', 'err'); return; }
    const old = act === 'find' ? doc.mikastLinks.find(l => l.id === linkId) : null;
    const dup = doc.mikastLinks.find(l => l !== old && (l.prodId === r.prod.id || l.path.toLowerCase() === r.path.toLowerCase()));
    if (dup) { toast(`“${r.prod.name}” is already linked.`, 'note'); return; }
    if (old && old.prodId && old.prodId !== r.prod.id) {
      const ok = await ask(`“${r.prod.name}” is a different MiKast production.`, `It was linked to “${old.name}”. Loans to people from that file keep their names; they won’t be matched to people in this one.`,
        [{ label: 'Cancel', value: false }, { label: 'Use It', value: true, cls: 'mi-btn-go' }], false);
      if (!ok) return;
    }
    const link = old || { id: uid(), path: '', prodId: '', name: '' };
    link.path = r.path; link.prodId = r.prod.id; link.name = r.prod.name;
    if (!old) doc.mikastLinks.push(link);
    mkData.set(link.id, { prod: r.prod });
    markDirty();
    renderFieldCard();
    toast(`Linked “${r.prod.name}”: ${plural(r.prod.people.filter(p => p.active).length, 'person', 'people')}.`, 'ok');
    return;
  }
  if (act === 'reread') { await mkLoadAll(); renderFieldCard(); toast('MiKast read again.', 'ok'); return; }
  if (act === 'unlink') {
    const l = doc.mikastLinks.find(x => x.id === linkId);
    if (!l) return;
    const open = doc.loans.filter(x => x.who.kind === 'mikast' && x.who.link === l.id && loanOpenCount(x) > 0).length;
    const ok = await ask(`Unlink “${l.name}”?`, (open ? `${plural(open, 'loan')} to people from it ${open === 1 ? 'is' : 'are'} still open: they keep the names. ` : '') + 'Nothing is changed in MiKast.',
      [{ label: 'Cancel', value: false }, { label: 'Unlink', value: true, cls: 'mi-btn-red' }], false);
    if (!ok) return;
    doc.mikastLinks = doc.mikastLinks.filter(x => x !== l);
    mkData.delete(l.id);
    markDirty();
    renderFieldCard();
  }
}
document.getElementById('fieldCard').addEventListener('click', e => {
  const b = e.target.closest('[data-mk-act]');
  if (b) mikastCardAct(b.dataset.mkAct, b.dataset.mk);
});
