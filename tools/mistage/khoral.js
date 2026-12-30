'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: a Performance from a MiKhoral program (2026-12-16, MiKhoral
   Phase 3b; MiKhoral_Phase3_Plan.md §7). Choir files only.
   - + Performance from MiKhoral…: pick a .mikhoral library and one of its
     programs. The Performance is named after the program and has one
     stage plot per song in program order, named by the title, Group = the
     song's choirs. Every new stage plot starts as a copy of a stage plot
     chosen in the window (or fresh risers), so the riser layout is drawn
     once.
   - The Performance remembers the program: perf.mikhoral = { path, rel,
     libraryId, programId, programName, syncedAt }; each stage plot made
     from it: setup.kh = { item, name, tag, gone }.
   - Re-sync… (on the Performance card) shows what changed and applies it:
     new songs are added (a copy of the stage plot before them), a song
     renamed in MiKhoral is renamed here unless the stage plot was renamed
     in MiStage, the order follows the program, and a song taken out of the
     program is flagged, never deleted (it may have a riser chart).
   - Opening the file checks every linked program and says when one changed.
   - The .mikhoral file is only read (mikhoral-read-main.js).
   ════════════════════════════════════════════════════════════════════ */

const khOverlay = document.getElementById('khOverlay');
const khBody = document.getElementById('khBody');
let kh = null;                 // the window: { kind:'new'|'sync', ... }
function khOpen() { return khOverlay.classList.contains('open'); }
function khClose() { khOverlay.classList.remove('open'); khBody.innerHTML = ''; kh = null; }
function khKeydown(e) {
  if (!khOpen()) return false;
  if (e.key === 'Escape') { e.preventDefault(); khClose(); }
  return true;
}

// ── The file (setups.js normalize calls these) ────────────────────────
function khNormPerf(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.programId !== 'string' || !raw.programId) return null;
  return { path: str(raw.path), rel: str(raw.rel), libraryId: str(raw.libraryId), programId: raw.programId,
    programName: str(raw.programName), syncedAt: str(raw.syncedAt) };
}
function khNormSetup(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.item !== 'string' || !raw.item) return null;
  return { item: raw.item, name: str(raw.name), tag: str(raw.tag), gone: !!raw.gone };
}

// ── Reading ───────────────────────────────────────────────────────────
function khSongs(prog) { return prog.items.filter(it => it.kind === 'title'); }
function khTag(it) { return it.choirs.length ? it.choirs.join(' + ') : (ens.name || ''); }
function khDateText(prog) { return prog.dates.length ? fmtDate(prog.dates.map(x => x.d).sort()[0]) : 'no date'; }
async function khRead(ref) {
  let r;
  try { r = await bridge.mikhoral.read(ensPath || '', ref); } catch (err) { r = { ok: false, message: cleanErr(err) }; }
  return r || { ok: false, message: 'No answer.' };
}
// Stage plots that can be the start of the new ones
function khSources() {
  return ens.performances.flatMap(p => p.setups.filter(s => s.layoutType === 'risers' || s.layoutType === 'seating').map(s => ({ p, s })));
}

// ── + Performance from MiKhoral… ──────────────────────────────────────
async function khNewFromProgram() {
  if (isBlocking()) return;
  if (mode !== 'setups') setMode('setups');
  let pick;
  try { pick = await bridge.mikhoral.pick(ensPath || ''); } catch (err) { toast(cleanErr(err), 'err'); return; }
  if (!pick || pick.canceled) return;
  const r = await khRead(pick);
  if (!r.ok) { toast(r.message || 'The library can’t be read.', 'err'); return; }
  if (!r.programs.length) { toast(`${r.library.name} has no programs yet. Make one in MiKhoral’s Programs view.`, 'note'); return; }
  const used = new Set(ens.performances.filter(p => p.mikhoral).map(p => p.mikhoral.programId));
  const first = r.programs.find(p => p.status === 'planning' && !used.has(p.id)) || r.programs[0];
  const src = khSources();
  kh = { kind: 'new', r, progId: first.id, from: src.length ? src[src.length - 1].s.id : '' };
  khOverlay.classList.add('open');
  khRender();
}
function khNewHtml() {
  const r = kh.r;
  const prog = r.programs.find(p => p.id === kh.progId) || r.programs[0];
  const songs = khSongs(prog);
  const used = new Set(ens.performances.filter(p => p.mikhoral).map(p => p.mikhoral.programId));
  const src = khSources();
  return `
    <div class="modal-title">A Performance from MiKhoral</div>
    <div class="modal-sub">${esc(r.library.name)}${r.library.org ? ' · ' + esc(r.library.org) : ''}</div>
    <div class="f-row"><span class="mi-label">Program</span><select class="mi-select" id="khProg">${r.programs.map(p => `<option value="${esc(p.id)}"${p.id === prog.id ? ' selected' : ''}>${esc(p.name)} · ${esc(khDateText(p))}${p.status === 'performed' ? ' · performed' : ''}${used.has(p.id) ? ' · already here' : ''}</option>`).join('')}</select></div>
    <div class="kh-list mi-scroll">${songs.length ? songs.map((it, i) => `<div class="kh-row"><span class="kh-n">${i + 1}</span><span class="kh-t">${esc(it.title)}</span><span class="kh-m">${esc(khTag(it))}</span></div>`).join('')
      : '<div class="f-hint">This program has no songs yet.</div>'}</div>
    <div class="f-hint">One stage plot per song, in program order${prog.items.length > songs.length ? '; speeches, the intermission and other items are left out' : ''}.</div>
    <div class="f-row"><span class="mi-label">Each starts as</span><select class="mi-select" id="khFrom">
      <option value=""${kh.from ? '' : ' selected'}>Empty risers</option>
      ${src.map(x => `<option value="${esc(x.s.id)}"${x.s.id === kh.from ? ' selected' : ''}>A copy of ${esc(x.p.name)} › ${esc(x.s.name)}</option>`).join('')}</select></div>
    <div class="f-hint">A copy keeps the risers (or chairs) and where everyone stands, so each song starts there.</div>
    ${used.has(prog.id) ? '<div class="f-warn">A performance here is already made from this program: Re-sync it on its card instead, or make a second one.</div>' : ''}
    <div class="modal-btns"><button class="mi-btn" data-kh="cancel">Cancel</button><button class="mi-btn mi-btn-go" data-kh="make" style="padding:9px 18px"${songs.length ? '' : ' disabled'}>Make Performance</button></div>`;
}
// A new stage plot for a song: a copy of `base` (or empty risers), with the song's name and group
function khSetupFor(it, base) {
  const s = base ? cloneSetup(base, it.title) : freshSetup(it.title, '', 'risers');
  delete s.kh;
  s.tag = khTag(it);
  s.notes = '';
  s.kh = { item: it.id, name: it.title, tag: s.tag, gone: false };
  return s;
}
function khMake() {
  const r = kh.r;
  const prog = r.programs.find(p => p.id === kh.progId);
  if (!prog) return;
  const src = kh.from ? setupById(kh.from) : null;
  const perf = {
    id: uid(), name: prog.name, date: prog.dates.length ? prog.dates.map(x => x.d).sort()[0] : '',
    notes: prog.venue ? `Venue: ${prog.venue}` : '', share: null, seating: false,
    setups: khSongs(prog).map(it => khSetupFor(it, src && src.setup)),
    mikhoral: { path: r.path, rel: r.rel || '', libraryId: r.library.id, programId: prog.id, programName: prog.name, syncedAt: new Date().toISOString() }
  };
  ens.performances.push(perf);
  khClose();
  markDirty();
  selectNode('perf', perf.id, true);
  toast(`“${perf.name}” made with ${perf.setups.length} stage plot${perf.setups.length === 1 ? '' : 's'}.`, 'ok');
}

// ── Re-sync ───────────────────────────────────────────────────────────
// What would change: { added:[item], renamed:[{ s, to, kept }], retag:[{ s, to }], gone:[s], back:[s], order:bool, total }
function khDiff(perf, prog) {
  const songs = khSongs(prog);
  const byItem = new Map(perf.setups.filter(s => s.kh).map(s => [s.kh.item, s]));
  const ids = new Set(songs.map(it => it.id));
  const d = { added: [], renamed: [], retag: [], gone: [], back: [], order: false, total: 0 };
  songs.forEach(it => {
    const s = byItem.get(it.id);
    if (!s) { d.added.push(it); return; }
    if (s.kh.gone) d.back.push(s);
    if (it.title !== s.kh.name) d.renamed.push({ s, to: it.title, kept: s.name !== s.kh.name });
    const tag = khTag(it);
    if (tag !== s.kh.tag && s.tag === s.kh.tag) d.retag.push({ s, to: tag });
  });
  perf.setups.forEach(s => { if (s.kh && !s.kh.gone && !ids.has(s.kh.item)) d.gone.push(s); });
  const now = perf.setups.filter(s => s.kh && ids.has(s.kh.item)).map(s => s.kh.item);
  const want = songs.map(it => it.id).filter(id => byItem.has(id));
  d.order = now.join('|') !== want.join('|');
  d.total = d.added.length + d.renamed.length + d.retag.length + d.gone.length + d.back.length + (d.order ? 1 : 0);
  return d;
}
async function khResync(perf) {
  if (!perf || !perf.mikhoral) return;
  const r = await khRead({ path: perf.mikhoral.path, rel: perf.mikhoral.rel });
  if (!r.ok) {
    const ans = await ask('The MiKhoral library can’t be read', `${r.message || ''}\nFind it to keep the link, or unlink this performance (its stage plots stay).`,
      [{ label: 'Cancel', value: '' }, { label: 'Unlink', value: 'unlink' }, { label: 'Find…', value: 'find', cls: 'mi-btn-go' }], '');
    if (ans === 'find') khFind(perf);
    else if (ans === 'unlink') khUnlink(perf, true);
    return;
  }
  if (perf.mikhoral.libraryId && r.library.id && r.library.id !== perf.mikhoral.libraryId) {
    const ok = await ask('A different MiKhoral library?', `${r.library.name} isn’t the library this performance was made from. Use it anyway?`,
      [{ label: 'Cancel', value: false }, { label: 'Use It', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
  }
  const prog = r.programs.find(p => p.id === perf.mikhoral.programId);
  if (!prog) {
    const ans = await ask(`“${perf.mikhoral.programName}” is no longer in ${r.library.name}`, 'It was deleted in MiKhoral. Unlink this performance? Its stage plots stay.',
      [{ label: 'Cancel', value: false }, { label: 'Unlink', value: true, cls: 'mi-btn-go' }], false);
    if (ans) khUnlink(perf, true);
    return;
  }
  const d = khDiff(perf, prog);
  kh = { kind: 'sync', perfId: perf.id, r, prog, d };
  khOverlay.classList.add('open');
  khRender();
}
function khSyncHtml() {
  const perf = perfById(kh.perfId), d = kh.d, prog = kh.prog;
  const line = (cls, text) => `<div class="kh-ch ${cls}">${text}</div>`;
  const rows = [
    ...d.added.map(it => line('add', `+ <b>${esc(it.title)}</b> <span class="kh-m">${esc(khTag(it))}</span>: a new stage plot`)),
    ...d.back.map(s => line('add', `↩ <b>${esc(s.name)}</b>: back in the program`)),
    ...d.renamed.map(x => line(x.kept ? 'note' : 'ren', x.kept ? `“${esc(x.s.kh.name)}” is now “${esc(x.to)}” in MiKhoral: your name <b>${esc(x.s.name)}</b> is kept` : `<b>${esc(x.s.name)}</b> → <b>${esc(x.to)}</b>`)),
    ...d.retag.map(x => line('ren', `<b>${esc(x.s.name)}</b>: group ${esc(x.s.tag || '(none)')} → ${esc(x.to || '(none)')}`)),
    ...d.gone.map(s => line('gone', `<b>${esc(s.name)}</b>: taken out of the program. Flagged; the stage plot stays.`)),
    ...(d.order ? [line('ren', 'The songs are put in the program’s order.')] : [])
  ];
  return `
    <div class="modal-title">Re-sync from MiKhoral</div>
    <div class="modal-sub">${esc(perf.name)} ← ${esc(prog.name)} · ${esc(kh.r.library.name)}</div>
    <div class="kh-list mi-scroll">${rows.join('') || '<div class="f-hint">Nothing has changed: the performance matches the program.</div>'}</div>
    ${d.added.length ? `<div class="f-hint">A new stage plot starts as a copy of the song before it in the program (when it is first, the song after it).</div>` : ''}
    <div class="modal-btns"><button class="mi-btn" data-kh="cancel">${d.total ? 'Cancel' : 'Close'}</button>${d.total ? '<button class="mi-btn mi-btn-go" data-kh="apply" style="padding:9px 18px">Apply</button>' : ''}</div>`;
}
function khApply() {
  const perf = perfById(kh.perfId), prog = kh.prog, d = kh.d;
  if (!perf) { khClose(); return; }
  const songs = khSongs(prog);
  const ids = new Set(songs.map(it => it.id));
  d.renamed.forEach(x => { if (!x.kept) x.s.name = x.to; x.s.kh.name = x.to; });
  d.retag.forEach(x => { x.s.tag = x.to; x.s.kh.tag = x.to; });
  d.gone.forEach(s => { s.kh.gone = true; });
  d.back.forEach(s => { s.kh.gone = false; });
  // Order: the linked stage plots take the program's order in their own places; the others stay put
  const linked = songs.map(it => perf.setups.find(s => s.kh && s.kh.item === it.id)).filter(Boolean);
  let k = 0;
  perf.setups = perf.setups.map(s => (s.kh && ids.has(s.kh.item)) ? linked[k++] : s);
  // New songs: after the stage plot of the song before them (a copy of it), or first
  songs.forEach((it, i) => {
    if (perf.setups.some(s => s.kh && s.kh.item === it.id)) return;
    let prev = null, next = null;
    for (let j = i - 1; j >= 0 && !prev; j--) prev = perf.setups.find(s => s.kh && s.kh.item === songs[j].id) || null;
    for (let j = i + 1; j < songs.length && !prev && !next; j++) next = perf.setups.find(s => s.kh && s.kh.item === songs[j].id) || null;
    const ns = khSetupFor(it, prev || next || null);                  // a copy of the song before it (first: the one after)
    perf.setups.splice(prev ? perf.setups.indexOf(prev) + 1 : 0, 0, ns);
  });
  perf.mikhoral.programName = prog.name;
  perf.mikhoral.path = kh.r.path;
  perf.mikhoral.rel = kh.r.rel || perf.mikhoral.rel;
  if (kh.r.library.id) perf.mikhoral.libraryId = kh.r.library.id;
  perf.mikhoral.syncedAt = new Date().toISOString();
  const n = d.total;
  khClose();
  markDirty();
  renderTree();
  renderSetupCard();
  toast(`Re-synced: ${n} change${n === 1 ? '' : 's'}.`, 'ok');
}
async function khFind(perf) {
  let pick;
  try { pick = await bridge.mikhoral.pick(ensPath || ''); } catch (err) { toast(cleanErr(err), 'err'); return; }
  if (!pick || pick.canceled) return;
  perf.mikhoral.path = pick.path;
  perf.mikhoral.rel = pick.rel || '';
  markDirty();
  khResync(perf);
}
async function khUnlink(perf, asked) {
  if (!perf || !perf.mikhoral) return;
  if (!asked) {
    const ok = await ask(`Unlink “${perf.name}” from MiKhoral?`, 'Its stage plots stay as they are; Re-sync stops.',
      [{ label: 'Cancel', value: false }, { label: 'Unlink', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
  }
  perf.mikhoral = null;
  perf.setups.forEach(s => { delete s.kh; });
  markDirty();
  renderTree();
  renderSetupCard();
}

// ── On the Performance card, the tree and opening a file ──────────────
function khPerfHtml(p) {
  if (!p.mikhoral || isBlocking()) return '';
  const gone = p.setups.filter(s => s.kh && s.kh.gone).length;
  const when = p.mikhoral.syncedAt ? new Date(p.mikhoral.syncedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  return `<div class="f-row top kh-box"><span class="mi-label" style="padding-top:6px">MiKhoral</span><div>
      <div class="f-static">Program “${esc(p.mikhoral.programName)}” · ${esc(baseName(p.mikhoral.path).replace(/\.mikhoral$/i, ''))}${when ? ` <span class="f-hint inline">synced ${esc(when)}</span>` : ''}</div>
      ${gone ? `<div class="f-warn">${gone} stage plot${gone === 1 ? ' is' : 's are'} no longer in the program (flagged ⚑ in the list).</div>` : ''}
      <div class="cc-actions kh-acts"><button class="mi-btn mi-btn-go" data-act="kh-sync" title="Bring in new songs, names and order from the MiKhoral program">Re-sync…</button>
        <button class="mi-btn" data-act="kh-unlink">Unlink</button></div></div></div>`;
}
function khTreeMark(s) { return s.kh && s.kh.gone ? '<span class="kh-flag" title="No longer in the MiKhoral program">⚑</span>' : ''; }
// After a Save that moved the file: the links' relative paths. True when one changed.
async function khAfterSave() {
  let changed = false;
  for (const p of ens.performances) {
    if (!p.mikhoral || !p.mikhoral.path) continue;
    let rel = '';
    try { rel = await bridge.mikhoral.rel(ensPath, p.mikhoral.path); } catch (_) { continue; }
    if ((rel || '') !== p.mikhoral.rel) { p.mikhoral.rel = rel || ''; changed = true; }
  }
  return changed;
}
async function khCheckOnOpen() {
  const linked = ens.performances.filter(p => p.mikhoral);
  if (!linked.length || isBlocking()) return;
  const forEns = ens;
  for (const p of linked) {
    const r = await khRead({ path: p.mikhoral.path, rel: p.mikhoral.rel });
    if (forEns !== ens) return;                      // another file opened meanwhile
    if (!r.ok) { toast(`“${p.name}”: ${r.message || 'the MiKhoral library can’t be read.'}`, 'note'); continue; }
    const prog = r.programs.find(x => x.id === p.mikhoral.programId);
    if (!prog) { toast(`“${p.name}”: its program is no longer in ${r.library.name}.`, 'note'); continue; }
    const n = khDiff(p, prog).total;
    if (n) toast(`“${p.name}”: the MiKhoral program has ${n} change${n === 1 ? '' : 's'}. Re-sync on its card.`, 'note');
  }
}
function khMenuUi() { const el = document.getElementById('miKhoral'); if (el) el.hidden = isBlocking(); }

khBody.addEventListener('change', e => {
  if (!kh) return;
  if (e.target.id === 'khProg') { kh.progId = e.target.value; khRender(); }
  else if (e.target.id === 'khFrom') kh.from = e.target.value;
});
khBody.addEventListener('click', e => {
  const b = e.target.closest('[data-kh]');
  if (!b || b.disabled || !kh) return;
  if (b.dataset.kh === 'cancel') khClose();
  else if (b.dataset.kh === 'make') khMake();
  else if (b.dataset.kh === 'apply') khApply();
});
function khRender() { khBody.innerHTML = kh.kind === 'new' ? khNewHtml() : khSyncHtml(); }
document.getElementById('miKhoral').addEventListener('click', khNewFromProgram);
