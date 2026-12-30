'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: programs and performance history (Phase 3a,
   MiKhoral_Phase3_Plan.md §2–§6)
   - The Programs mode: a list of programs by school year (August start),
     and the program: dates, venue, choirs (MiKast groups or typed),
     items (titles from the library and other items), running time,
     changeovers, flags (twice, performed recently, copies, no length)
   - Mark Performed logs each title in the history; a performed program
     is locked until Edit Again (its history follows the edits); Back to
     Planning takes its history out
   - The title card's Performances section: the history, past
     performances typed in, the programs using it, Add to Program
   - The history columns and filters (Last performed, Times performed,
     Not performed since, Never performed, Performed by); the "Last
     performed" field (role lastPerformed) counts with the history
   - Hand Out / Collect Program Folders (copies.js windows), and the
     Concert Order and Folder List prints (print.js window)
   Loaded after print.js.
   ════════════════════════════════════════════════════════════════════ */

//  program = { id, name, schoolYear, venue, notes, status:'planning'|'performed', performedAt,
//              dates:[{ d:'YYYY-MM-DD', t:'HH:MM' }], changeover:'m:ss',
//              choirs:[{ id, name, mk:'linkId:groupId' | '', size }],
//              items:[{ id, kind, titleId, text, choirIds:[], soloists, accomp, notes, length }] }
//  history = { id, titleId, date:'YYYY-MM-DD' | 'YYYY', choirs:[name], event, programId }
//            Phase 4, a festival performance: + festival:true, festivalId, entryId, students:[name], studentKeys:['link:pid']
const ITEM_KINDS = [
  { id: 'title', label: 'Title' },
  { id: 'speech', label: 'Welcome / Speech' },
  { id: 'intermission', label: 'Intermission' },
  { id: 'awards', label: 'Awards' },
  { id: 'transition', label: 'Transition' },
  { id: 'risers', label: 'Riser move' },
  { id: 'other', label: 'Other' }
];
const OTHER_KINDS = ITEM_KINDS.filter(k => k.id !== 'title');
function kindLabel(k) { const x = ITEM_KINDS.find(y => y.id === k); return x ? x.label : 'Other'; }
const HISTORY_CALC = new Set(['@lastPerf', '@timesPerf', '@never', '@perfBy', '@notSince']);

// ── Reading a file ────────────────────────────────────────────────────
function normalizePrograms(raw, titleIds) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).filter(p => p && typeof p === 'object').map(p => {
    const choirSeen = new Set();
    const choirs = (Array.isArray(p.choirs) ? p.choirs : []).filter(c => c && str(c.name).trim()).map(c => {
      const id = typeof c.id === 'string' && c.id && !choirSeen.has(c.id) ? c.id : uid();
      choirSeen.add(id);
      return { id, name: str(c.name).trim(), mk: str(c.mk), size: Math.max(0, Math.floor(Number(c.size)) || 0) };
    });
    const itemSeen = new Set();
    const items = (Array.isArray(p.items) ? p.items : []).filter(Boolean).map(it => {
      let kind = ITEM_KINDS.some(k => k.id === it.kind) ? it.kind : 'other';
      let text = str(it.text);
      if (kind === 'title' && !titleIds.has(it.titleId)) { kind = 'other'; text = (text || 'A title') + ' (deleted from the library)'; }
      const id = typeof it.id === 'string' && it.id && !itemSeen.has(it.id) ? it.id : uid();
      itemSeen.add(id);
      return { id, kind, titleId: kind === 'title' ? it.titleId : '', text,
        choirIds: (Array.isArray(it.choirIds) ? it.choirIds : []).filter(x => choirSeen.has(x)),
        soloists: str(it.soloists), accomp: str(it.accomp), notes: str(it.notes), length: str(it.length) };
    });
    const id = typeof p.id === 'string' && p.id && !seen.has(p.id) ? p.id : uid();
    seen.add(id);
    return {
      id, name: str(p.name).trim() || 'Program', schoolYear: str(p.schoolYear).trim(), venue: str(p.venue), notes: str(p.notes),
      status: p.status === 'performed' ? 'performed' : 'planning', performedAt: str(p.performedAt),
      dates: (Array.isArray(p.dates) ? p.dates : []).filter(x => x && /^\d{4}-\d{2}-\d{2}$/.test(str(x.d))).map(x => ({ d: x.d, t: /^\d{2}:\d{2}$/.test(str(x.t)) ? x.t : '' })),
      changeover: parseDuration(p.changeover) != null ? fmtDuration(parseDuration(p.changeover)) : '0:30',
      choirs, items,
      // Phase 3c: the printed program (booklet.js); null until it is first opened
      booklet: typeof normalizeBooklet === 'function' ? normalizeBooklet(p.booklet, choirSeen, itemSeen) : null
    };
  });
}
function normalizeHistory(raw, titleIds, progIds, festIds) {
  return (Array.isArray(raw) ? raw : []).filter(h => h && titleIds.has(h.titleId) && perfKey(h.date)).map(h => {
    const out = {
      id: typeof h.id === 'string' && h.id ? h.id : uid(), titleId: h.titleId, date: perfKey(h.date),
      choirs: (Array.isArray(h.choirs) ? h.choirs : []).map(x => str(x).trim()).filter(Boolean),
      event: str(h.event), programId: progIds.has(h.programId) ? h.programId : ''
    };
    // Phase 4: a festival performance keeps its students (rule 8 checks later years against them)
    if (h.festival) {
      out.festival = true;
      out.festivalId = festIds && festIds.has(h.festivalId) ? h.festivalId : '';
      out.entryId = out.festivalId ? str(h.entryId) : '';
      out.students = (Array.isArray(h.students) ? h.students : []).map(x => str(x).trim()).filter(Boolean);
      out.studentKeys = (Array.isArray(h.studentKeys) ? h.studentKeys : []).map(str).filter(Boolean);
    }
    return out;
  });
}

// ── History ───────────────────────────────────────────────────────────
let histIdx = null, histIdxDoc = null;
function historyChanged() { histIdx = null; }
function historyOf(t) {
  if (!histIdx || histIdxDoc !== doc) {
    histIdx = new Map();
    histIdxDoc = doc;
    doc.history.forEach(h => { if (!histIdx.has(h.titleId)) histIdx.set(h.titleId, []); histIdx.get(h.titleId).push(h); });
    for (const list of histIdx.values()) list.sort((a, b) => keyEnd(b.date).localeCompare(keyEnd(a.date)));
  }
  return histIdx.get(t.id) || [];
}
function keyEnd(k) { return k && k.length === 4 ? k + '-12-31' : k || ''; }
function keyStart(k) { return k && k.length === 4 ? k + '-01-01' : k || ''; }
function lastPerfField(t) { const f = fieldByRole('lastPerformed'); return f ? perfKey(t.v[f.id]) : ''; }
// The latest performance: the history or the Last performed field, whichever is later
function lastPerfKey(t) {
  const h = historyOf(t);
  return perfLater(h.length ? h[0].date : '', lastPerfField(t));
}
function historyValue(t, id) {
  switch (id) {
    case '@lastPerf':  return lastPerfKey(t);
    case '@timesPerf': { const n = historyOf(t).length; return n ? String(n) : ''; }
    case '@never':     return !lastPerfKey(t);
    case '@perfBy':    return [...new Set(historyOf(t).flatMap(h => h.choirs))];
    case '@notSince':  return '';
  }
  return '';
}
// Filter: last performed before the year or date typed (never performed counts)
function notPerformedSince(t, text) {
  const cut = keyStart(perfKey(text));
  if (!cut) return true;
  const last = lastPerfKey(t);
  return !last || keyEnd(last) < cut;
}
function recentCutoff() {
  const d = new Date();
  d.setFullYear(d.getFullYear() - (doc.recentYears || 4));
  return isoToday(d);
}
function perfText(h) {
  return `${perfShow(h.date)}${h.choirs.length ? ' · ' + h.choirs.join(', ') : ''}${h.event ? ' · ' + h.event : ''}${h.festival ? ' (festival)' : ''}`;
}

// ── Programs ──────────────────────────────────────────────────────────
function programById(id) { return doc.programs.find(p => p.id === id) || null; }
function programsUsing(t) { return doc.programs.filter(p => p.items.some(it => it.kind === 'title' && it.titleId === t.id)); }
function schoolYearOf(iso) {
  const m = /^(\d{4})-(\d{2})/.exec(iso || '');
  if (!m) return '';
  const y = +m[1], start = +m[2] >= 8 ? y : y - 1;             // August start (decision 5)
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}
function progYear(p) { return p.schoolYear || schoolYearOf(p.dates[0] && p.dates[0].d) || ''; }
function firstDate(p) { return p.dates.length ? p.dates.map(x => x.d).sort()[0] : ''; }
function progDateText(p) {
  return p.dates.slice().sort((a, b) => (a.d + a.t).localeCompare(b.d + b.t)).map(x => fmtDate(x.d) + (x.t ? ' ' + fmtTime(x.t) : '')).join(' · ');
}
function fmtTime(t) {
  const m = /^(\d{2}):(\d{2})$/.exec(t || '');
  if (!m) return '';
  const h = +m[1];
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}
// The choirs an item is sung by: its own, or the program's only choir
function itemChoirs(p, it) {
  if (it.kind !== 'title') return [];
  const ids = it.choirIds.length ? it.choirIds : p.choirs.length === 1 ? [p.choirs[0].id] : [];
  return ids.map(id => p.choirs.find(c => c.id === id)).filter(Boolean);
}
function choirMk(c) { return c.mk && mkGroups().some(g => g.key === c.mk) ? c.mk : ''; }
function choirSize(c) {
  if (choirMk(c)) return groupPeople(c.mk).length;            // copies.js: active members of the group
  return c.size || 0;
}
function itemTitle(it) { return it.kind === 'title' ? titleById(it.titleId) : null; }
// Featured performers (the item's soloists field, 3c): one a line or split by ";".
// "Name, part" as typed; a name alone is a soloist.
function featuredList(s) {
  return str(s).split(/[\n;]+/).map(x => x.trim()).filter(Boolean).map(x => x.includes(',') ? x : x + ', soloist');
}
function featuredText(s) {
  const list = str(s).split(/[\n;]+/).map(x => x.trim()).filter(Boolean);
  if (!list.length) return '';
  const parts = list.some(x => x.includes(','));
  return (parts ? 'Featured: ' : list.length > 1 ? 'Soloists: ' : 'Soloist: ') + list.join('; ');
}
function itemName(it) { const t = itemTitle(it); return t ? (titleName(t) || '(untitled)') : it.text || kindLabel(it.kind); }
// An item's length in seconds (its own, else the title's), or null
function itemSecs(it) {
  if (str(it.length).trim()) return parseDuration(it.length);
  const t = itemTitle(it);
  return t ? parseDuration(valOf(t, 'length')) : null;
}
// Start times (seconds from the first item) and the total, with changeovers between items
function runTimes(p) {
  const co = parseDuration(p.changeover) || 0;
  const starts = [];
  let at = 0, unknown = 0;
  p.items.forEach((it, i) => {
    starts.push(at);
    const s = itemSecs(it);
    if (s == null) unknown++;
    at += (s || 0) + (i < p.items.length - 1 ? co : 0);
  });
  return { starts, total: at, unknown };
}
function clockAt(p, secs) {
  const d = p.dates.slice().sort((a, b) => (a.d + a.t).localeCompare(b.d + b.t))[0];
  if (!d || !d.t) return '';
  const [h, m] = d.t.split(':').map(Number);
  const mins = h * 60 + m + Math.floor(secs / 60);
  const hh = Math.floor(mins / 60) % 24, mm = mins % 60;
  return fmtTime(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`).replace(/ [AP]M$/, '');
}
// Flags on an item: [{ k, text }]
function itemFlags(p, it, i) {
  const out = [];
  const t = itemTitle(it);
  if (!t) return out;
  if (p.items.slice(0, i).some(x => x.kind === 'title' && x.titleId === it.titleId)) out.push({ k: 'twice', text: 'Twice in this program' });
  // Performed recently: the history (not this program's own entries) and the Last performed field
  const cut = recentCutoff();
  const mine = itemChoirs(p, it).map(c => fold(c.name));
  const hist = historyOf(t).filter(h => h.programId !== p.id && keyEnd(h.date) >= cut);
  const field = lastPerfField(t);
  if (hist.length) {
    const byMine = hist.find(h => h.choirs.some(c => mine.includes(fold(c))));
    const h = byMine || hist[0];
    out.push({ k: 'recent', text: `Performed ${perfShow(h.date)}${h.choirs.length ? ' by ' + h.choirs.join(', ') : ''}${h.event ? ' (' + h.event + ')' : ''}` });
  } else if (field && keyEnd(field) >= cut) out.push({ k: 'recent', text: `Last performed ${perfShow(field)}` });
  // Copies: the choirs' size against the copies that can go out (owned less missing)
  const need = itemChoirs(p, it).reduce((s, c) => s + choirSize(c), 0);
  if (need) {
    const st = titleStats(t);
    const usable = st.owned - st.missing;
    if (need > usable) out.push({ k: 'copies', text: `Needs ${need} copies; ${usable} on hand` });
  }
  if (itemSecs(it) == null) out.push({ k: 'length', text: 'No length' });
  return out;
}

// Copies short for an item: the choirs' size and the spare % (Orders), less the copies that can go out
function progShort(p, it) {
  const t = itemTitle(it);
  if (!t) return 0;
  const need = itemChoirs(p, it).reduce((s, c) => s + choirSize(c), 0);
  if (!need) return 0;
  const st = titleStats(t);
  const usable = st.owned - st.missing;
  return need > usable ? Math.max(0, suggestedQty(need, doc.orderSettings ? doc.orderSettings.spare : 10) - usable) : 0;
}
// History from a performed program: one entry per title (first date, or the day it was marked)
function syncProgramHistory(p) {
  doc.history = doc.history.filter(h => h.programId !== p.id);
  if (p.status === 'performed') {
    const date = firstDate(p) || p.performedAt || isoToday();
    const done = new Set();
    p.items.forEach(it => {
      if (it.kind !== 'title' || !titleById(it.titleId) || done.has(it.titleId)) return;
      done.add(it.titleId);
      const names = new Set();
      p.items.filter(x => x.kind === 'title' && x.titleId === it.titleId).forEach(x => itemChoirs(p, x).forEach(c => names.add(c.name)));
      doc.history.push({ id: uid(), titleId: it.titleId, date, choirs: [...names], event: p.name, programId: p.id });
    });
  }
  historyChanged();
}
function progLocked(p) { return p.status === 'performed' && !pg.unlocked.has(p.id); }

// A title deleted from the library (library.js deleteTitle)
function programsForgetTitle(t) {
  const name = titleName(t) || 'A title';
  doc.programs.forEach(p => p.items.forEach(it => {
    if (it.kind === 'title' && it.titleId === t.id) { it.kind = 'other'; it.titleId = ''; it.text = name + ' (deleted from the library)'; it.choirIds = []; }
  }));
  doc.history = doc.history.filter(h => h.titleId !== t.id);
  historyChanged();
}

// ── The Programs view ─────────────────────────────────────────────────
const progListEl = document.getElementById('progList');
const progCardEl = document.getElementById('progCard');
const pg = { selId: null, openItem: null, q: '', unlocked: new Set(), drag: null };
function progReset() { pg.selId = null; pg.openItem = null; pg.q = ''; pg.unlocked = new Set(); pg.drag = null; }
function sortedPrograms() {
  return doc.programs.slice().sort((a, b) => progYear(b).localeCompare(progYear(a)) || (firstDate(b) || '9').localeCompare(firstDate(a) || '9') || a.name.localeCompare(b.name));
}
function renderPrograms() {
  if (pg.selId && !programById(pg.selId)) pg.selId = null;
  if (!pg.selId && doc.programs.length) pg.selId = sortedPrograms()[0].id;
  renderProgList();
  renderProgCard();
  updateProgPrintItem();
}
// File ▸ Print Program… is there in the Programs view with a program open (mi-menubar.js copies it to the menu)
function updateProgPrintItem() {
  const on = mode === 'programs' && !!programById(pg.selId);
  ['miProgPrint', 'miBooklet'].forEach(id => { const el = document.getElementById(id); if (el) el.hidden = !on; });
}
function printCurrentProgram() {
  const p = mode === 'programs' && programById(pg.selId);
  if (!p) { toast('Open a program in the Programs view first.', 'note'); return; }
  openProgPrint(p, 'order');
}
document.getElementById('miProgPrint').addEventListener('click', printCurrentProgram);
function renderProgList() {
  document.getElementById('progCount').textContent = plural(doc.programs.length, 'program');
  let year = null, html = '';
  sortedPrograms().forEach(p => {
    const y = progYear(p) || 'No school year';
    if (y !== year) { html += `<div class="pg-year">${esc(y)}</div>`; year = y; }
    const titles = p.items.filter(it => it.kind === 'title').length;
    html += `<div class="t-row pg-row${p.id === pg.selId ? ' sel' : ''}" data-pgsel="${esc(p.id)}">
      <span class="pg-mark${p.status === 'performed' ? ' done' : ''}" title="${p.status === 'performed' ? 'Performed' : 'Planning'}">${p.status === 'performed' ? '✓' : '○'}</span>
      <span class="t-name">${esc(p.name)}</span>
      <span class="t-meta">${esc(firstDate(p) ? fmtDate(firstDate(p)) : 'no date')} · ${plural(titles, 'title')}</span></div>`;
  });
  progListEl.innerHTML = html || '<div class="f-hint" style="padding:14px">No programs yet: <b>+ Program</b> starts one.</div>';
}
progListEl.addEventListener('click', e => {
  const row = e.target.closest('[data-pgsel]');
  if (!row) return;
  pg.selId = row.dataset.pgsel;
  pg.openItem = null; pg.q = '';
  renderPrograms();
});

function choirLabel(c) {
  const n = choirSize(c);
  return `${c.name}${n ? ' · ' + n : ''}`;
}
function renderProgCard() {
  const p = programById(pg.selId);
  if (!p) {
    progCardEl.innerHTML = `<div class="card-empty"><div>${doc.programs.length ? 'Click a program to see and change it.' : 'A program is a concert: its titles in order, the choirs, the running time.<br><br><b>+ Program</b> starts one.'}</div></div>`;
    progCardEl.dataset.id = '';
    return;
  }
  progCardEl.dataset.id = p.id;
  const lock = progLocked(p);
  const dis = lock ? ' disabled' : '';
  const rt = runTimes(p);
  const titles = p.items.filter(it => it.kind === 'title').length;
  const usedMk = new Set(p.choirs.map(c => c.mk).filter(Boolean));
  const groups = mkGroups().filter(g => !usedMk.has(g.key));
  const flagsAll = p.items.map((it, i) => itemFlags(p, it, i));
  const nFlags = flagsAll.reduce((s, f) => s + f.length, 0);
  progCardEl.innerHTML = `
    <div class="card-head pg-head">
      <div class="card-head-text">
        <input class="mi-input pg-name" data-pf="name" value="${esc(p.name)}" spellcheck="true" placeholder="Program name">
        <div class="card-role">${p.status === 'performed' ? `<span class="pg-done">Performed</span>${lock ? ' · locked' : ' · editing'}` : 'Planning'} · ${esc(progYear(p) || 'no school year')} · ${plural(titles, 'title')} · ${fmtDuration(rt.total)}${rt.unknown ? ' +' : ''}</div>
      </div>
      <div class="pg-status">${p.status === 'performed'
        ? `${lock ? '<button class="mi-btn sm-btn" data-pa="edit" title="Change a performed program: its history follows">Edit Again</button>' : '<button class="mi-btn sm-btn" data-pa="lock">Done Editing</button>'}<button class="mi-btn sm-btn" data-pa="planning" title="Take its performances out of the history">Back to Planning</button>`
        : `<button class="mi-btn mi-btn-go sm-btn" data-pa="performed" title="Log each title in the performance history, and lock the program"${titles ? '' : ' disabled'}>Mark Performed</button>`}</div>
    </div>
    <div class="f-row top"><span class="mi-label">Dates</span><div class="pg-dates">
      ${p.dates.map((x, i) => `<div class="pg-date"><input class="mi-input date-in" type="date" data-pd="${i}" value="${esc(x.d)}"${dis}><input class="mi-input pg-time" type="time" data-pt="${i}" value="${esc(x.t)}"${dis}><button class="mi-btn sm-btn x-btn" data-pa="deldate" data-i="${i}" title="Take this date off"${dis}>✕</button></div>`).join('')}
      <button class="t-link" data-pa="adddate"${dis}>+ Date</button></div></div>
    <div class="f-row"><span class="mi-label">Venue</span><input class="mi-input" data-pf="venue" value="${esc(p.venue)}" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">School year</span><div class="f-val"><input class="mi-input pg-year-in" data-pf="schoolYear" value="${esc(p.schoolYear)}" placeholder="${esc(schoolYearOf(firstDate(p)) || '2026-27')}" spellcheck="false"><span class="f-hint inline">${p.schoolYear ? '' : 'from the first date (August start)'}</span></div></div>
    <div class="f-row top"><span class="mi-label">Choirs</span><div>
      <div class="pg-choirs">${p.choirs.map(c => `<span class="pg-choir${choirMk(c) ? ' mk' : ''}" title="${choirMk(c) ? 'From MiKast: active singers in the group' : c.mk ? 'MiKast file not found: the size last seen' : 'Typed in: click to change the size'}">
          <button class="pg-choir-t" data-pa="choirsize" data-c="${esc(c.id)}"${choirMk(c) || dis ? ' disabled' : ''}>${esc(choirLabel(c))}</button><button class="pg-choir-x" data-pa="delchoir" data-c="${esc(c.id)}" title="Take this choir out of the program"${dis}>✕</button></span>`).join('')}
        <select class="mi-select pg-add-choir" data-pa="addchoir"${dis}><option value="">+ Choir…</option>${groups.map(g => `<option value="${esc(g.key)}">${esc(g.name)}${doc.mikastLinks.length > 1 ? ' · ' + esc(g.linkName) : ''}</option>`).join('')}<option value="typed">Type a choir…</option></select></div>
      <div class="f-hint">${doc.mikastLinks.length ? 'MiKast groups give the size (active singers) for the copies check and the folder hand-out.' : 'Link a MiKast file (Fields ▸ library card) to pick choirs from its groups; or type a choir and its size.'}</div></div></div>
    <div class="f-row"><span class="mi-label">Changeover</span><div class="f-val"><input class="mi-input num-in pg-co" data-pf="changeover" value="${esc(p.changeover)}" placeholder="0:30" spellcheck="false"${dis}><span class="f-hint inline">between items, in the running time</span></div></div>
    <div class="f-row top"><span class="mi-label">Notes</span><textarea class="mi-input" data-pf="notes" rows="2">${esc(p.notes)}</textarea></div>

    <div class="sec pg-items-sec">
      <div class="sec-head"><span class="sec-title">Program</span><span class="sec-count">${plural(p.items.length, 'item')} · ${fmtDuration(rt.total)}${rt.unknown ? ` + ${rt.unknown} without a length` : ''}${nFlags ? ` · <span class="warn">${plural(nFlags, 'flag')}</span>` : ''}</span></div>
      ${lock ? '<div class="f-hint">Performed: the program is locked. <b>Edit Again</b> to change it (its history follows).</div>' : ''}
      <div class="pi-list" id="piList">${p.items.map((it, i) => itemRowHtml(p, it, i, rt, flagsAll[i], lock)).join('') || '<div class="f-hint">No items yet: add titles below.</div>'}</div>
      ${lock ? '' : `<div class="pi-add">
        <input class="mi-input" id="piSearch" placeholder="Add a title: type part of its name, then Enter or click" value="${esc(pg.q)}" spellcheck="false" autocomplete="off">
        <select class="mi-select" data-pa="addother"><option value="">+ Other item…</option>${OTHER_KINDS.map(k => `<option value="${k.id}">${esc(k.label)}</option>`).join('')}</select></div>
        <div class="pi-results" id="piResults">${piResultsHtml(p)}</div>`}
    </div>

    <div class="sec">
      <div class="sec-head"><span class="sec-title">Program folders</span></div>
      <div class="sec-btns">
        <button class="mi-btn mi-btn-go sm-btn" data-pa="handout" title="Every title in the program to every singer of a choir, numbers in order"${titles ? '' : ' disabled'}>Hand Out Program Folders…</button>
        <button class="mi-btn mi-btn-go sm-btn" data-pa="collect" title="Check in the program’s titles from a choir"${titles ? '' : ' disabled'}>Collect Program Folders…</button>
      </div>
      <div class="f-hint">The concert order and the folder list: File ▸ Print Program… (Ctrl+P).</div>
    </div>
    <div class="sec">
      <div class="sec-head"><span class="sec-title">Printed program</span><span class="sec-count">${p.booklet ? esc((BK_FORMATS.find(f => f.id === p.booklet.format) || BK_FORMATS[0]).label) : 'not started'}</span></div>
      <div class="sec-btns"><button class="mi-btn mi-btn-go sm-btn" data-pa="booklet" title="The audience program: cover, the program with credits, texts and translations, the choirs, notes, bios, sponsors">Printed Program…</button></div>
    </div>
    <div class="card-foot">
      <button class="mi-btn" data-pa="dup" title="A copy of this program (items, choirs, venue) for another concert">Duplicate</button>
      <button class="mi-btn mi-btn-stop" data-pa="delete">Delete Program</button>
    </div>`;
}
function itemRowHtml(p, it, i, rt, flags, lock) {
  const t = itemTitle(it);
  const open = pg.openItem === it.id;
  const choirs = itemChoirs(p, it);
  const secs = itemSecs(it);
  const sub = t
    ? [cardSub(t), choirs.map(c => c.name).join(' + '), featuredText(it.soloists), it.accomp ? 'Accomp.: ' + it.accomp : ''].filter(Boolean).join(' · ')
    : [kindLabel(it.kind) !== it.text ? kindLabel(it.kind) : '', it.notes].filter(Boolean).join(' · ');
  const at = clockAt(p, rt.starts[i]);
  return `<div class="pi-row${open ? ' open' : ''}${t ? '' : ' other'}" data-pi="${esc(it.id)}"${lock ? '' : ' draggable="true"'}>
      <span class="pi-num">${i + 1}</span>
      <span class="pi-start" title="Starts">${esc(at || '+' + fmtDuration(rt.starts[i]))}</span>
      <div class="pi-main" data-pi-open="${esc(it.id)}" title="Click to ${open ? 'close' : 'change'} its details">
        <div class="pi-title">${esc(itemName(it))}${t && t.tid ? `<span class="pi-tid">${esc(t.tid)}</span>` : ''}</div>
        ${sub ? `<div class="pi-sub">${esc(sub)}</div>` : ''}
        ${flags.length ? `<div class="pi-flags">${flags.map(f => `<span class="pi-flag k-${f.k}">${esc(f.text)}</span>`).join('')}</div>` : ''}
      </div>
      <span class="pi-len${secs == null ? ' warn' : ''}">${secs == null ? '–:––' : fmtDuration(secs)}</span>
      ${lock ? '' : `<span class="pi-btns"><button class="mi-btn sm-btn" data-pa="up" data-it="${esc(it.id)}" title="Earlier"${i ? '' : ' disabled'}>▲</button><button class="mi-btn sm-btn" data-pa="down" data-it="${esc(it.id)}" title="Later"${i < p.items.length - 1 ? '' : ' disabled'}>▼</button><button class="mi-btn sm-btn x-btn" data-pa="delitem" data-it="${esc(it.id)}" title="Take it out of the program">✕</button></span>`}
    </div>
    ${open ? itemDetailHtml(p, it, lock) : ''}`;
}
function itemDetailHtml(p, it, lock) {
  const dis = lock ? ' disabled' : '';
  const t = itemTitle(it);
  const id = esc(it.id);
  const lenPh = t ? (str(valOf(t, 'length')).trim() || 'm:ss') : 'm:ss';
  return `<div class="pi-detail">
    ${t ? `<div class="f-row top"><span class="mi-label">Sung by</span><div class="pi-choirs">${p.choirs.length ? p.choirs.map(c => `<label class="f-check"><input type="checkbox" data-pic="${esc(c.id)}" data-it="${id}"${it.choirIds.includes(c.id) || (!it.choirIds.length && p.choirs.length === 1) ? ' checked' : ''}${dis}> ${esc(c.name)}</label>`).join('') : '<span class="f-hint">Add the program’s choirs above.</span>'}</div></div>
      <div class="f-row top"><span class="mi-label">Featured</span><div><textarea class="mi-input pi-feat" data-pif="soloists" data-it="${id}" rows="2" placeholder="Ava Adams&#10;Sam Lee, violin" spellcheck="false"${dis}>${esc(it.soloists)}</textarea><div class="f-hint">Soloists and instrumentalists, one a line: “Name, part”. A name alone prints as “Name, soloist”.</div></div></div>
      <div class="f-row"><span class="mi-label">Accompanist</span><input class="mi-input" data-pif="accomp" data-it="${id}" value="${esc(it.accomp)}" placeholder="piano, instruments…" spellcheck="false"${dis}></div>`
    : `<div class="f-row"><span class="mi-label">Kind</span><select class="mi-select" data-pif="kind" data-it="${id}"${dis}>${OTHER_KINDS.map(k => `<option value="${k.id}"${it.kind === k.id ? ' selected' : ''}>${esc(k.label)}</option>`).join('')}</select></div>
      <div class="f-row"><span class="mi-label">Text</span><input class="mi-input" data-pif="text" data-it="${id}" value="${esc(it.text)}" spellcheck="true"${dis}></div>`}
    <div class="f-row"><span class="mi-label">Length</span><div class="f-val"><input class="mi-input num-in" data-pif="length" data-it="${id}" value="${esc(it.length)}" placeholder="${esc(lenPh)}" spellcheck="false"${dis}><span class="f-hint inline">${t ? 'blank: the title’s Length' : ''}</span></div></div>
    <div class="f-row top"><span class="mi-label">Notes</span><textarea class="mi-input" data-pif="notes" data-it="${id}" rows="2"${dis}>${esc(it.notes)}</textarea></div>
    ${t ? `<div class="cc-actions"><button class="t-link" data-pa="showtitle" data-it="${id}">Show the title in the Library</button>${progShort(p, it) > 0 ? `<button class="t-link" data-pa="wish" data-it="${id}" title="A wish-list line for the copies short (Orders)">Add ${progShort(p, it)} to the Wish List</button>` : ''}</div>` : ''}
  </div>`;
}
// Titles matching what is typed in the Add box (up to 8)
function piMatches() {
  const terms = libTerms(pg.q);
  if (!terms.length) return [];
  return doc.titles.filter(t => matchesTerms(searchText(t), terms)).sort((a, b) => fold(titleName(a)).localeCompare(fold(titleName(b)))).slice(0, 8);
}
function piResultsHtml(p) {
  const list = piMatches();
  if (!pg.q.trim()) return '';
  if (!list.length) return `<div class="f-hint">No title matches “${esc(pg.q)}”.</div>`;
  return list.map(t => {
    const s = titleStats(t);
    const inIt = p.items.some(it => it.kind === 'title' && it.titleId === t.id);
    return `<button class="co-res" data-pi-add="${esc(t.id)}"><span class="co-name">${esc(titleName(t) || '(untitled)')}</span>
      <span class="co-meta">${esc([cardSub(t), roleText(t, 'voicing'), str(valOf(t, 'length')), s.owned ? s.owned + ' copies' : ''].filter(Boolean).join(' · '))}${inIt ? ' · <b>already in</b>' : ''}</span></button>`;
  }).join('');
}

// ── Changing a program ────────────────────────────────────────────────
function curProgram() { return programById(progCardEl.dataset.id); }
function progChanged(p, redraw) {
  if (p.status === 'performed') syncProgramHistory(p);
  markDirty();
  if (redraw) { const top = progCardEl.scrollTop; renderProgCard(); progCardEl.scrollTop = top; }
  renderProgList();
}
// A field's change redraws the card after the click or Tab that caused it has moved the
// focus, and puts the focus (and caret) back in the field it went to (3c, 2026-12-16:
// clicking from Featured into Accompanist lost the click)
function progChangedKeepFocus(p) {
  if (p.status === 'performed') syncProgramHistory(p);
  markDirty();
  renderProgList();
  setTimeout(() => {
    if (curProgram() !== p) return;
    const a = document.activeElement;
    const attrs = ['data-pif', 'data-it', 'data-pf', 'data-pd', 'data-pt', 'id'];
    const key = a && progCardEl.contains(a) && a !== progCardEl ? attrs.map(k => a.getAttribute(k)) : null;
    let s0 = null, s1 = null;
    try { if (key) { s0 = a.selectionStart; s1 = a.selectionEnd; } } catch (_) {}
    const top = progCardEl.scrollTop;
    renderProgCard();
    progCardEl.scrollTop = top;
    if (!key || !key.some(Boolean)) return;
    const el = [...progCardEl.querySelectorAll('input, textarea, select, button')].find(x => attrs.every((k, i) => x.getAttribute(k) === key[i]));
    if (!el) return;
    el.focus({ preventScroll: true });
    try { if (s0 != null) el.setSelectionRange(s0, s1); } catch (_) {}
  }, 0);
}
function addProgram() {
  if (mode !== 'programs') setMode('programs');
  const p = { id: uid(), name: 'New Program', schoolYear: '', venue: '', notes: '', status: 'planning', performedAt: '', dates: [], changeover: '0:30', choirs: [], items: [] };
  doc.programs.push(p);
  pg.selId = p.id; pg.openItem = null; pg.q = '';
  markDirty();
  renderPrograms();
  const n = progCardEl.querySelector('[data-pf="name"]');
  if (n) { n.focus({ preventScroll: true }); n.select(); }
}
function addItem(p, it) {
  const item = Object.assign({ id: uid(), kind: 'title', titleId: '', text: '', choirIds: [], soloists: '', accomp: '', notes: '', length: '' }, it);
  p.items.push(item);
  return item;
}
document.getElementById('btnAddProg').addEventListener('click', addProgram);

progCardEl.addEventListener('input', e => {
  const p = curProgram();
  if (!p) return;
  const el = e.target;
  if (el.id === 'piSearch') {
    pg.q = el.value;
    const r = document.getElementById('piResults');
    if (r) r.innerHTML = piResultsHtml(p);
    return;
  }
  if (el.dataset.pf && ['name', 'venue', 'notes', 'schoolYear'].includes(el.dataset.pf)) {
    p[el.dataset.pf] = el.value;
    if (el.dataset.pf === 'name' && p.status === 'performed') syncProgramHistory(p);
    markDirty();
    return;
  }
  const it = el.dataset.it && p.items.find(x => x.id === el.dataset.it);
  if (it && el.dataset.pif && ['soloists', 'accomp', 'notes', 'text'].includes(el.dataset.pif)) { it[el.dataset.pif] = el.value; markDirty(); }   // soloists: Featured performers (3c)
});
progCardEl.addEventListener('change', async e => {
  const p = curProgram();
  if (!p) return;
  const el = e.target;
  if (el.dataset.pf) {
    const k = el.dataset.pf;
    if (k === 'changeover') {
      const s = parseDuration(el.value);
      if (s == null && el.value.trim()) { toast('Type the changeover as m:ss (0:30).', 'err'); el.value = p.changeover; return; }
      p.changeover = fmtDuration(s || 0);
    } else if (k === 'schoolYear') p.schoolYear = el.value.trim().replace(/^(\d{4})\s*[-–\/]\s*(\d{2,4})$/, (m, a, b) => `${a}-${b.slice(-2)}`);
    else p[k] = k === 'notes' ? el.value : el.value.trim();
    if (!p.name) p.name = 'Program';
    progChanged(p, true);
    return;
  }
  if (el.dataset.pd != null || el.dataset.pt != null) {
    const x = p.dates[Number(el.dataset.pd != null ? el.dataset.pd : el.dataset.pt)];
    if (!x) return;
    if (el.dataset.pd != null) { if (/^\d{4}-\d{2}-\d{2}$/.test(el.value)) x.d = el.value; else { el.value = x.d; return; } }
    else x.t = /^\d{2}:\d{2}$/.test(el.value) ? el.value : '';
    progChanged(p, true);
    return;
  }
  if (el.dataset.pa === 'addchoir') {
    const v = el.value;
    el.value = '';
    if (!v) return;
    if (v === 'typed') {
      const name = await promptText('A choir’s name', 'A choir that isn’t a group in a linked MiKast file.', '', 'Next');
      if (!name) return;
      const size = await promptText(`How many singers in ${name}?`, 'For the copies check (it can be changed later).', '', 'Add Choir');
      if (size == null) return;
      p.choirs.push({ id: uid(), name: name.trim(), mk: '', size: Math.max(0, Math.floor(Number(size)) || 0) });
    } else {
      const g = mkGroups().find(x => x.key === v);
      if (!g) return;
      p.choirs.push({ id: uid(), name: g.name, mk: g.key, size: groupPeople(g.key).length });
    }
    progChanged(p, true);
    return;
  }
  if (el.dataset.pa === 'addother') {
    const k = el.value;
    el.value = '';
    if (!k) return;
    const it = addItem(p, { kind: k, text: kindLabel(k), length: k === 'intermission' ? '15:00' : k === 'risers' || k === 'transition' ? '1:00' : '' });
    pg.openItem = it.id;
    progChanged(p, true);
    const tx = progCardEl.querySelector(`[data-pif="text"][data-it="${CSS.escape(it.id)}"]`);
    if (tx) { tx.focus({ preventScroll: true }); tx.select(); }
    return;
  }
  const it = el.dataset.it && p.items.find(x => x.id === el.dataset.it);
  if (!it) return;
  if (el.dataset.pic != null) {
    const ids = it.choirIds.length ? it.choirIds.slice() : itemChoirs(p, it).map(c => c.id);
    const set = new Set(ids);
    if (el.checked) set.add(el.dataset.pic); else set.delete(el.dataset.pic);
    it.choirIds = p.choirs.map(c => c.id).filter(id => set.has(id));
    progChanged(p, true);
    return;
  }
  const k = el.dataset.pif;
  if (k === 'length') {
    const v = el.value.trim();
    if (v && parseDuration(v) == null) { toast('Type the length as m:ss (3:45).', 'err'); el.value = it.length; return; }
    it.length = v ? fmtDuration(parseDuration(v)) : '';
  } else if (k === 'kind') { if (it.text === kindLabel(it.kind)) it.text = kindLabel(el.value); it.kind = el.value; }
  else if (k) it[k] = k === 'notes' || k === 'soloists' ? el.value : el.value.trim();
  progChangedKeepFocus(p);
});
progCardEl.addEventListener('keydown', e => {
  const p = curProgram();
  if (!p) return;
  if (e.target.id === 'piSearch') {
    if (e.key === 'Enter') {
      e.preventDefault();
      const t = piMatches()[0];
      if (t) addTitleToProgram(p, t);
    } else if (e.key === 'Escape' && pg.q) { e.preventDefault(); e.stopPropagation(); pg.q = ''; e.target.value = ''; const r = document.getElementById('piResults'); if (r) r.innerHTML = ''; }
    return;
  }
  if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') { e.preventDefault(); e.target.blur(); }
});
function addTitleToProgram(p, t, quiet) {
  const it = addItem(p, { kind: 'title', titleId: t.id });
  pg.q = '';
  progChanged(p, mode === 'programs' && pg.selId === p.id);
  if (mode === 'programs' && pg.selId === p.id) {
    const s = document.getElementById('piSearch');
    if (s) s.focus({ preventScroll: true });
    const row = progCardEl.querySelector(`[data-pi="${CSS.escape(it.id)}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }
  if (!quiet && p.items.filter(x => x.kind === 'title' && x.titleId === t.id).length > 1) toast(`“${titleName(t)}” is in this program twice.`, 'note');
  return it;
}
progCardEl.addEventListener('click', async e => {
  const p = curProgram();
  if (!p) return;
  const add = e.target.closest('[data-pi-add]');
  if (add) { const t = titleById(add.dataset.piAdd); if (t) addTitleToProgram(p, t); return; }
  const opener = e.target.closest('[data-pi-open]');
  if (opener) { pg.openItem = pg.openItem === opener.dataset.piOpen ? null : opener.dataset.piOpen; renderProgCard(); return; }
  const b = e.target.closest('button[data-pa]');
  if (!b || b.disabled) return;
  const a = b.dataset.pa;
  const it = b.dataset.it && p.items.find(x => x.id === b.dataset.it);
  if (a === 'adddate') {
    const last = p.dates[p.dates.length - 1];
    p.dates.push({ d: last ? last.d : isoToday(), t: last ? last.t : '19:00' });
    progChanged(p, true);
  } else if (a === 'deldate') { p.dates.splice(Number(b.dataset.i), 1); progChanged(p, true); }
  else if (a === 'delchoir') {
    const c = p.choirs.find(x => x.id === b.dataset.c);
    if (!c) return;
    const used = p.items.filter(x => x.choirIds.includes(c.id)).length;
    if (used) {
      const ok = await ask(`Take ${c.name} out of the program?`, `${plural(used, 'item')} ${used === 1 ? 'is' : 'are'} sung by it.`,
        [{ label: 'Cancel', value: false }, { label: 'Take Out', value: true, cls: 'mi-btn-go' }], false);
      if (!ok) return;
    }
    p.choirs = p.choirs.filter(x => x !== c);
    p.items.forEach(x => { x.choirIds = x.choirIds.filter(id => id !== c.id); });
    progChanged(p, true);
  } else if (a === 'choirsize') {
    const c = p.choirs.find(x => x.id === b.dataset.c);
    if (!c) return;
    const v = await promptText(`How many singers in ${c.name}?`, '', String(c.size || ''), 'OK');
    if (v == null) return;
    c.size = Math.max(0, Math.floor(Number(v)) || 0);
    progChanged(p, true);
  } else if (a === 'up' || a === 'down') {
    const i = p.items.indexOf(it), j = i + (a === 'up' ? -1 : 1);
    if (i < 0 || j < 0 || j >= p.items.length) return;
    [p.items[i], p.items[j]] = [p.items[j], p.items[i]];
    progChanged(p, true);
  } else if (a === 'delitem') {
    if (!it) return;
    p.items = p.items.filter(x => x !== it);
    if (pg.openItem === it.id) pg.openItem = null;
    progChanged(p, true);
  } else if (a === 'showtitle') { const t = itemTitle(it); if (t) showTitle(t); }
  else if (a === 'wish') {                                       // Phase 5: orders.js
    const t = itemTitle(it), n = progShort(p, it), c = itemChoirs(p, it)[0];
    if (t && n > 0) { addItemCmd({ titleId: t.id, qty: n, forKey: c ? `pc:${p.id}:${c.id}` : '', pepper: roleText(t, 'pepper') }); toast(`On the wish list: ${n} more of “${titleName(t)}”.`, 'ok'); }
  }
  else if (a === 'performed') await markPerformed(p);
  else if (a === 'edit') {
    const ok = await ask(`Edit “${p.name}”?`, 'It was performed. Changes to its titles and choirs change its performance history to match.',
      [{ label: 'Cancel', value: false }, { label: 'Edit', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
    pg.unlocked.add(p.id);
    renderProgCard();
  } else if (a === 'lock') { pg.unlocked.delete(p.id); renderProgCard(); }
  else if (a === 'planning') {
    const n = doc.history.filter(h => h.programId === p.id).length;
    const ok = await ask(`Back to Planning: “${p.name}”?`, `Its ${plural(n, 'performance')} come${n === 1 ? 's' : ''} out of the history.`,
      [{ label: 'Cancel', value: false }, { label: 'Back to Planning', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
    p.status = 'planning'; p.performedAt = '';
    pg.unlocked.delete(p.id);
    syncProgramHistory(p);
    progChanged(p, true);
    afterHistoryChange();
  } else if (a === 'booklet') {
    openBooklet(p);                                          // booklet.js
  } else if (a === 'dup') {
    const c = JSON.parse(JSON.stringify(p));
    const map = new Map();
    c.id = uid(); c.name = p.name + ' (copy)'; c.status = 'planning'; c.performedAt = ''; c.dates = []; c.schoolYear = '';
    const itemMap = new Map();
    c.choirs.forEach(ch => { const n = uid(); map.set(ch.id, n); ch.id = n; });
    c.items.forEach(x => { const n = uid(); itemMap.set(x.id, n); x.id = n; x.choirIds = x.choirIds.map(id => map.get(id)).filter(Boolean); });
    bkAfterDuplicate(c, map, itemMap);                       // booklet.js: the printed program follows
    doc.programs.push(c);
    pg.selId = c.id; pg.openItem = null;
    markDirty();
    renderPrograms();
    toast('Duplicated: give it its dates.', 'note');
  } else if (a === 'delete') {
    const n = doc.history.filter(h => h.programId === p.id).length;
    const ans = await ask(`Delete the program “${p.name}”?`, n ? `It was performed: its ${plural(n, 'performance')} can stay in the history (without the program) or go with it.` : 'Its titles stay in the library.',
      n ? [{ label: 'Cancel', value: '' }, { label: 'Delete Both', value: 'both', cls: 'mi-btn-red' }, { label: 'Keep the History', value: 'keep', cls: 'mi-btn-go' }]
        : [{ label: 'Cancel', value: '' }, { label: 'Delete', value: 'both', cls: 'mi-btn-red' }], '');
    if (!ans) return;
    if (ans === 'keep') doc.history.forEach(h => { if (h.programId === p.id) h.programId = ''; });
    else doc.history = doc.history.filter(h => h.programId !== p.id);
    historyChanged();
    doc.programs = doc.programs.filter(x => x !== p);
    pg.selId = null;
    markDirty();
    renderPrograms();
    afterHistoryChange();
  } else if (a === 'handout' || a === 'collect') openProgFolders(p, a === 'handout' ? 'pho' : 'pco');
});
async function markPerformed(p) {
  if (!p.dates.length) {
    const ok = await ask(`“${p.name}” has no date.`, 'The history needs the date it was performed. Use today?',
      [{ label: 'Cancel', value: false }, { label: 'Use Today', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
    p.dates.push({ d: isoToday(), t: '' });
  }
  const titles = new Set(p.items.filter(it => it.kind === 'title' && titleById(it.titleId)).map(it => it.titleId)).size;
  const noChoir = p.items.filter(it => it.kind === 'title' && !itemChoirs(p, it).length).length;
  const ok = await ask(`Mark “${p.name}” performed?`,
    `${plural(titles, 'title')} go${titles === 1 ? 'es' : ''} into the performance history (${fmtDate(firstDate(p))}).${noChoir ? ` ${plural(noChoir, 'title has', 'titles have')} no choir.` : ''} The program is locked; Edit Again changes it.`,
    [{ label: 'Cancel', value: false }, { label: 'Mark Performed', value: true, cls: 'mi-btn-go' }], false);
  if (!ok) return;
  p.status = 'performed';
  p.performedAt = isoToday();
  pg.unlocked.delete(p.id);
  syncProgramHistory(p);
  progChanged(p, true);
  afterHistoryChange();
  toast(`Logged ${plural(titles, 'performance')}.`, 'ok');
}
// The Library list and card show the history: draw them again
function afterHistoryChange() {
  if (typeof searchCache !== 'undefined') searchCache.clear();
  renderLibrary();
}

// Drag an item to a new place
progCardEl.addEventListener('dragstart', e => {
  const row = e.target.closest && e.target.closest('.pi-row[draggable]');
  if (!row) return;
  pg.drag = row.dataset.pi;
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', pg.drag); } catch (_) {}
  row.classList.add('dragging');
});
progCardEl.addEventListener('dragover', e => {
  if (!pg.drag) return;
  const row = e.target.closest('.pi-row');
  if (!row) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  progCardEl.querySelectorAll('.pi-row.drop-above, .pi-row.drop-below').forEach(r => r.classList.remove('drop-above', 'drop-below'));
  const r = row.getBoundingClientRect();
  row.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-above' : 'drop-below');
});
progCardEl.addEventListener('drop', e => {
  const p = curProgram();
  const row = e.target.closest('.pi-row');
  const from = pg.drag;
  pg.drag = null;
  if (!p || !row || !from) return;
  e.preventDefault();
  const r = row.getBoundingClientRect();
  const below = e.clientY >= r.top + r.height / 2;
  const it = p.items.find(x => x.id === from);
  const target = p.items.find(x => x.id === row.dataset.pi);
  if (!it || !target || it === target) { renderProgCard(); return; }
  p.items = p.items.filter(x => x !== it);
  p.items.splice(p.items.indexOf(target) + (below ? 1 : 0), 0, it);
  progChanged(p, true);
});
progCardEl.addEventListener('dragend', () => { pg.drag = null; progCardEl.querySelectorAll('.dragging, .drop-above, .drop-below').forEach(r => r.classList.remove('dragging', 'drop-above', 'drop-below')); });

function progKeydown(e, ctrl) {
  if (mode !== 'programs') return false;
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); addProgram(); return true; }
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); printCurrentProgram(); return true; }
  if (isField(e.target)) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const list = sortedPrograms();
    if (!list.length) return true;
    e.preventDefault();
    let i = list.findIndex(p => p.id === pg.selId);
    i = Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    pg.selId = list[i].id; pg.openItem = null; pg.q = '';
    renderPrograms();
    const row = progListEl.querySelector('.t-row.sel');
    if (row) row.scrollIntoView({ block: 'nearest' });
    return true;
  }
  return false;
}

// ── The title card: Performances ──────────────────────────────────────
let perfAdd = null;            // { titleId, date, choir, event } while + Past Performance is open
function progSecHtml(t) {
  const hist = historyOf(t);
  const field = lastPerfField(t);
  const fieldF = fieldByRole('lastPerformed');
  const using = programsUsing(t);
  const planning = doc.programs.filter(p => p.status === 'planning');
  const choirNames = [...new Set(doc.history.flatMap(h => h.choirs).concat(doc.programs.flatMap(p => p.choirs.map(c => c.name))).concat(mkGroups().map(g => g.name)))].sort();
  const adding = perfAdd && perfAdd.titleId === t.id;
  return `<div class="sec pg-sec">
    <div class="sec-head"><span class="sec-title">Performances</span><span class="sec-count">${hist.length ? plural(hist.length, 'performance') : 'none logged'}</span></div>
    ${hist.length ? `<div class="pf-list">${hist.map(h => `<div class="pf-row"><span class="pf-date">${esc(perfShow(h.date))}</span>
        <span class="pf-what"${h.festival && h.students && h.students.length ? ` title="${esc(h.students.join(', '))}"` : ''}>${h.festival ? '<span class="pf-fest" title="A festival performance">★</span> ' : ''}${esc([h.choirs.join(', '), h.event, h.festival && h.students && h.students.length ? h.students.join(', ') : ''].filter(Boolean).join(' · ') || '—')}</span>
        ${h.programId ? `<button class="t-link" data-pg-go="${esc(h.programId)}" title="Open the program">program</button>` : h.festivalId ? `<button class="t-link" data-fs-go="${esc(h.festivalId)}" data-fs-entry="${esc(h.entryId || '')}" title="Open the festival">festival</button>` : `<button class="mi-btn sm-btn x-btn" data-pg-delh="${esc(h.id)}" title="Take this performance out of the history">✕</button>`}</div>`).join('')}</div>` : ''}
    ${field ? `<div class="f-hint">${esc(fieldF.name)} (field): ${esc(perfShow(field))}${lastPerfKey(t) === field && hist.length ? ' · the latest' : ''}</div>` : ''}
    ${adding ? `<div class="pf-add">
        <input class="mi-input" data-pfa="date" value="${esc(perfAdd.date)}" placeholder="A year (2022) or date" spellcheck="false">
        <input class="mi-input" data-pfa="choir" value="${esc(perfAdd.choir)}" placeholder="Choir" list="pfChoirs" spellcheck="false">
        <datalist id="pfChoirs">${choirNames.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
        <input class="mi-input" data-pfa="event" value="${esc(perfAdd.event)}" placeholder="Event (Spring Concert)" spellcheck="false">
        <button class="mi-btn sm-btn" data-pg="addcancel">Cancel</button><button class="mi-btn mi-btn-go sm-btn" data-pg="addok">Add</button>
        <label class="f-check pf-festchk"><input type="checkbox" data-pfa="festival"${perfAdd.festival ? ' checked' : ''}> A festival performance</label>
        ${perfAdd.festival ? `<input class="mi-input pf-names" data-pfa="names" value="${esc(perfAdd.names)}" placeholder="The singers, for the festival check (Ava Adams, Ben Brown…): optional" spellcheck="false">` : ''}</div>` : ''}
    ${using.length ? `<div class="pf-using"><span class="mi-label">In programs</span>${using.map(p => `<button class="t-link" data-pg-go="${esc(p.id)}">${esc(p.name)}${progYear(p) ? ' ' + esc(progYear(p)) : ''}${p.status === 'performed' ? ' ✓' : ''}</button>`).join('')}</div>` : ''}
    <div class="sec-btns">
      ${adding ? '' : '<button class="mi-btn sm-btn" data-pg="add" title="A performance from before MiKhoral">+ Past Performance…</button>'}
      <select class="mi-select pg-to" data-pg-to="1"><option value="">Add to Program…</option>${planning.map(p => `<option value="${esc(p.id)}">${esc(p.name)}${progYear(p) ? ' · ' + esc(progYear(p)) : ''}</option>`).join('')}<option value="new">New Program…</option></select>
    </div>
  </div>`;
}
function redrawPerfSec(t) {
  const el = cardEl.querySelector('.pg-sec');
  if (!el || cardEl.dataset.id !== t.id) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = progSecHtml(t);
  el.replaceWith(tmp.firstElementChild);
}
cardEl.addEventListener('click', async e => {
  const t = cardTitle();
  if (!t) return;
  const go = e.target.closest('[data-pg-go]');
  if (go) { pg.selId = go.dataset.pgGo; pg.openItem = null; setMode('programs'); return; }
  const delh = e.target.closest('[data-pg-delh]');
  if (delh) {
    const h = doc.history.find(x => x.id === delh.dataset.pgDelh);
    if (!h) return;
    const ok = await ask('Take this performance out of the history?', perfText(h), [{ label: 'Cancel', value: false }, { label: 'Take Out', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
    doc.history = doc.history.filter(x => x !== h);
    historyChanged(); markDirty(); redrawPerfSec(t); renderRow(t);
    return;
  }
  const b = e.target.closest('[data-pg]');
  if (!b) return;
  if (b.dataset.pg === 'add') {
    perfAdd = { titleId: t.id, date: '', choir: '', event: '', festival: false, names: '' };
    redrawPerfSec(t);
    const d = cardEl.querySelector('[data-pfa="date"]');
    if (d) d.focus({ preventScroll: true });
  } else if (b.dataset.pg === 'addcancel') { perfAdd = null; redrawPerfSec(t); }
  else if (b.dataset.pg === 'addok') addPastPerformance(t);
});
function addPastPerformance(t) {
  if (!perfAdd) return;
  const k = perfKey(perfAdd.date);
  if (!k) { toast('Type a year (2022) or a date (5/12/2022).', 'err'); return; }
  const h = { id: uid(), titleId: t.id, date: k, choirs: perfAdd.choir.trim() ? [perfAdd.choir.trim()] : [], event: perfAdd.event.trim(), programId: '' };
  if (perfAdd.festival) Object.assign(h, { festival: true, festivalId: '', entryId: '', students: str(perfAdd.names).split(/[,;\n]+/).map(x => x.trim()).filter(Boolean), studentKeys: [] });
  doc.history.push(h);
  perfAdd = null;
  historyChanged(); markDirty(); redrawPerfSec(t); renderRow(t);
  toast('Performance added.', 'ok');
}
cardEl.addEventListener('input', e => {
  const k = e.target.dataset.pfa;
  if (k && perfAdd && k !== 'festival') perfAdd[k] = e.target.value;
});
// Phase 4: "A festival performance" shows the singers box
cardEl.addEventListener('change', e => {
  if (e.target.dataset.pfa !== 'festival' || !perfAdd) return;
  const t = cardTitle();
  perfAdd.festival = e.target.checked;
  if (t) { redrawPerfSec(t); const n = cardEl.querySelector('[data-pfa="names"]'); if (n) n.focus({ preventScroll: true }); }
});
cardEl.addEventListener('keydown', e => {
  if (!e.target.dataset.pfa || !perfAdd) return;
  const t = cardTitle();
  if (e.key === 'Enter' && t) { e.preventDefault(); addPastPerformance(t); }
  else if (e.key === 'Escape' && t) { e.preventDefault(); e.stopPropagation(); perfAdd = null; redrawPerfSec(t); }
});
cardEl.addEventListener('change', async e => {
  if (!e.target.dataset.pgTo) return;
  const t = cardTitle();
  const v = e.target.value;
  e.target.value = '';
  if (!t || !v) return;
  let p = programById(v);
  if (v === 'new') {
    const name = await promptText('A new program', `“${titleName(t) || 'This title'}” is its first title.`, '', 'Make Program');
    if (!name) return;
    p = { id: uid(), name: name.trim(), schoolYear: '', venue: '', notes: '', status: 'planning', performedAt: '', dates: [], changeover: '0:30', choirs: [], items: [] };
    doc.programs.push(p);
  }
  if (!p) return;
  addTitleToProgram(p, t, true);
  redrawPerfSec(t);
  toast(`Added to “${p.name}”.`, 'ok');
});

/* ══ Hand Out / Collect Program Folders (copies.js window) ══════════════ */

function openProgFolders(p, kind) {
  if (!hasBorrowers()) { toast('Link a MiKast file first: Fields view ▸ library card ▸ Borrowers.', 'note'); return; }
  const mkChoirs = p.choirs.filter(choirMk);
  if (!mkChoirs.length) { toast('Add a choir from a MiKast group to the program first: its singers get the folders.', 'note'); return; }
  let order = 'section';
  try { order = localStorage.getItem(HO_KEY) === 'last' ? 'last' : 'section'; } catch (_) {}
  cpd = { kind, progId: p.id, titleId: '', choir: mkChoirs[0].id, section: '', order, skip: true, due: lastDue(), note: '' };
  showCp();
}
function pfChoir(p) { return p.choirs.find(c => c.id === cpd.choir) || null; }
function pfPeople(p) {
  const c = pfChoir(p);
  if (!c || !choirMk(c)) return [];
  const byLast = (a, b) => fold(a.last + ' ' + a.first).localeCompare(fold(b.last + ' ' + b.first));
  const secRank = s => { const i = PART_ORDER.indexOf(fold(s)); return i < 0 ? 99 : i; };
  return groupPeople(c.mk).filter(x => !cpd.section || x.section === cpd.section)
    .sort(cpd.order === 'last' ? byLast : (a, b) => (secRank(a.section) - secRank(b.section)) || fold(a.section).localeCompare(fold(b.section)) || byLast(a, b));
}
// The program's titles this choir sings (each once, in program order)
function pfTitles(p) {
  const seen = new Set();
  return p.items.filter(it => it.kind === 'title' && itemChoirs(p, it).some(c => c.id === cpd.choir) && titleById(it.titleId) && !seen.has(it.titleId) && seen.add(it.titleId)).map(it => titleById(it.titleId));
}
// Hand out: per title, who gets which copy; Collect: per title, the loans to these singers
function pfPlan(p) {
  const people = pfPeople(p);
  const keys = new Set(people.map(x => x.key));
  return pfTitles(p).map(t => {
    if (cpd.kind === 'pco') {
      const loans = openLoansOf(t).filter(l => l.who.kind === 'mikast' && keys.has(whoKey(l.who)));
      return { t, loans, n: loans.reduce((s, l) => s + loanOpenCount(l), 0) };
    }
    const holders = new Set(openLoansOf(t).map(l => whoKey(l.who)));
    const list = cpd.skip ? people.filter(x => !holders.has(x.key)) : people;
    if (!isNumbered(t)) {
      const avail = titleStats(t).avail;
      return { t, count: true, plan: list.map((x, i) => ({ p: x, n: i < avail ? 1 : null })) };
    }
    const nums = availNums(t);
    return { t, plan: list.map((x, i) => ({ p: x, n: nums[i] != null ? nums[i] : null })) };
  });
}
function progFoldersHtml() {
  const p = programById(cpd.progId);
  if (!p) return '';
  const c = pfChoir(p);
  const collect = cpd.kind === 'pco';
  const sections = c && choirMk(c) ? [...new Set(groupPeople(c.mk).map(x => x.section).filter(Boolean))].sort((a, b) => {
    const r = s => { const i = PART_ORDER.indexOf(fold(s)); return i < 0 ? 99 : i; };
    return r(a) - r(b) || a.localeCompare(b);
  }) : [];
  const plan = pfPlan(p);
  const people = pfPeople(p);
  let total = 0, short = 0;
  const rows = plan.map(x => {
    if (collect) { total += x.n; return `<div class="ci-row"><span class="ci-what">${esc(x.t.tid)}</span><span class="ci-who">${esc(titleName(x.t) || '(untitled)')}</span><span class="ci-due">${x.n ? plural(x.n, 'copy', 'copies') + ' out' : 'none out'}</span></div>`; }
    const go = x.plan.filter(y => y.n != null).length, miss = x.plan.length - go;
    total += go; short += miss;
    const nums = x.count ? '' : x.plan.filter(y => y.n != null).map(y => y.n);
    const range = nums && nums.length ? `#${String(Math.min(...nums)).padStart(2, '0')}–#${String(Math.max(...nums)).padStart(2, '0')}` : '';
    return `<div class="ci-row"><span class="ci-what">${esc(x.t.tid)}</span><span class="ci-who">${esc(titleName(x.t) || '(untitled)')}</span>
      <span class="ci-due">${go ? plural(go, 'copy', 'copies') : 'none'}${range ? ' · ' + range : x.count && go ? ' (count)' : ''}${miss ? ` · <span class="warn">${miss} short</span>` : ''}</span></div>`;
  }).join('');
  return `
    <div class="modal-title">${collect ? 'Collect' : 'Hand Out'} Program Folders: ${esc(p.name)}</div>
    <div class="modal-sub">${collect ? 'Check in every title of the program from the choir’s singers.' : 'Every title the choir sings in this program, a copy each for every active singer, numbers in order.'}</div>
    <div class="ho-top">
      <label class="tb-field"><span class="mi-label">Choir</span><select class="mi-select" id="pfChoirSel">${p.choirs.filter(choirMk).map(x => `<option value="${esc(x.id)}"${cpd.choir === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <label class="tb-field"><span class="mi-label">Section</span><select class="mi-select" id="pfSec"><option value="">All</option>${sections.map(s => `<option value="${esc(s)}"${cpd.section === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      ${collect ? '' : `<div class="seg"><button class="mi-btn seg-btn${cpd.order === 'section' ? ' on' : ''}" data-pf-order="section">By section, then name</button><button class="mi-btn seg-btn${cpd.order === 'last' ? ' on' : ''}" data-pf-order="last">By last name</button></div>
      <label class="f-check"><input type="checkbox" id="pfSkip"${cpd.skip ? ' checked' : ''}> Skip anyone who has one</label>`}
    </div>
    <div class="ci-list mi-scroll">${rows || '<div class="f-hint">This choir sings no titles in the program (tick it under an item’s Sung by).</div>'}</div>
    <div class="im-note">${plural(people.length, 'singer')} · ${collect ? `${plural(total, 'copy', 'copies')} to check in` : `${plural(total, 'copy', 'copies')} to hand out${short ? ` · <span class="warn">${short} short: not enough available</span>` : ''}`}.</div>
    ${collect ? '' : dueNoteHtml(cpd)}
    <div class="modal-btns"><button class="mi-btn" data-pfo="cancel">Cancel</button><button class="mi-btn mi-btn-go" data-pfo="go" style="padding:9px 18px"${total ? '' : ' disabled'}>${collect ? 'Collect' : 'Hand Out'} ${total || ''}</button></div>`;
}
cpBody.addEventListener('change', e => {
  if (!cpd || (cpd.kind !== 'pho' && cpd.kind !== 'pco')) return;
  const el = e.target;
  if (el.id === 'pfChoirSel') { cpd.choir = el.value; cpd.section = ''; renderCp(); }
  else if (el.id === 'pfSec') { cpd.section = el.value; renderCp(); }
  else if (el.id === 'pfSkip') { cpd.skip = el.checked; renderCp(); }
});
cpBody.addEventListener('click', e => {
  if (!cpd || (cpd.kind !== 'pho' && cpd.kind !== 'pco')) return;
  const ord = e.target.closest('[data-pf-order]');
  if (ord) { cpd.order = ord.dataset.pfOrder; try { localStorage.setItem(HO_KEY, cpd.order); } catch (_) {} renderCp(); return; }
  const b = e.target.closest('[data-pfo]');
  if (!b || b.disabled) return;
  if (b.dataset.pfo === 'cancel') { closeCp(); return; }
  const p = programById(cpd.progId);
  if (!p) { closeCp(); return; }
  const plan = pfPlan(p);
  let n = 0;
  if (cpd.kind === 'pco') {
    plan.forEach(x => {
      const items = [];
      x.loans.forEach(l => { if (l.copies) loanOpenCopies(l).forEach(c => items.push({ loan: l, n: c, cond: '' })); else items.push({ loan: l, count: loanOpenCount(l), cond: '' }); });
      if (items.length) { checkIn(x.t, items); n += items.reduce((s, it) => s + (it.n != null ? 1 : it.count), 0); }
    });
  } else {
    rememberDue(cpd.due);
    plan.forEach(x => x.plan.filter(y => y.n != null).forEach(y => {
      if (x.count) checkOut(x.t, whoFromPerson(y.p), null, 1, cpd.due, cpd.note);
      else checkOut(x.t, whoFromPerson(y.p), [y.n], 0, cpd.due, cpd.note);
      n++;
    }));
  }
  const kind = cpd.kind;
  closeCp();
  loansChanged();
  markDirty();
  renderLibrary();
  if (mode === 'programs') renderProgCard();
  toast(`${kind === 'pco' ? 'Checked in' : 'Handed out'} ${plural(n, 'copy', 'copies')}.`, 'ok');
});
