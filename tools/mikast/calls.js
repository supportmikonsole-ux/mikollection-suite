'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKast: Calls (Phase 2 of MiKast_Scope.md / MiKast_Phase2_Plan.md)
   - The People | Calls switch in the header
   - The Calls view: calls listed by date (Today highlighted, the next
     call selected), the selected call's card, Upcoming / Past / All and
     a month picker
   - Who is called: whole groups (live), plus people added one by one,
     minus people taken off the call. The same picker is used by
     + Call, + Repeating… and the call card.
   - Repeating calls (one call per date, sharing a series id)
   - Call sheet for one day and a schedule, through Print & PDF
   Loaded after app.js and uses its state (prod, markDirty, ask, toast…).
   ════════════════════════════════════════════════════════════════════ */

const CALL_KINDS = ['Rehearsal', 'Tech', 'Dress', 'Preview', 'Performance'];
const SHOW_KINDS = new Set(['Dress', 'Preview', 'Performance']);   // these can have a showtime
const WEEKDAYS   = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MODE_KEY   = 'mikast.mode';
const CALLS_PRINT_KEY = 'mikast.printCalls';
const REPEAT_MAX = 400;

let mode       = 'people';   // 'people' | 'calls' | 'signin' | 'mics'
let callSel    = null;       // selected call id
let callFilter = 'upcoming'; // 'upcoming' | 'past' | 'all'
let callMonth  = '';         // '' = every month, else 'YYYY-MM'
try { const m = localStorage.getItem(MODE_KEY); if (m === 'calls' || m === 'signin' || m === 'mics') mode = m; } catch (_) {}

// ── Dates and times ───────────────────────────────────────────────────
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function pad2(n) { return String(n).padStart(2, '0'); }
function isoDate(d) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function todayStr() { return isoDate(new Date()); }
function nowHM() { const d = new Date(); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
function dateOf(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function validDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  return isoDate(dateOf(s)) === s;            // rejects 2026-02-31
}
function addDays(s, n) { const d = dateOf(s); d.setDate(d.getDate() + n); return isoDate(d); }
function weekdayOf(s) { return dateOf(s).getDay(); }
function monthOf(s) { return s.slice(0, 7); }

function fmtDateLong(s)  { return dateOf(s).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); }
function fmtDateMed(s)   { return dateOf(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); }
function fmtMonth(ym)    { return dateOf(ym + '-01').toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); }
function fmtTime(hm) {
  if (!TIME_RE.test(hm || '')) return '';
  let [h, m] = hm.split(':').map(Number);
  const ap = h < 12 ? 'AM' : 'PM';
  h = h % 12 || 12;
  return `${h}:${pad2(m)} ${ap}`;
}
function toMin(hm) { const [h, m] = hm.split(':').map(Number); return h * 60 + m; }
function fromMin(n) { n = Math.max(0, Math.min(23 * 60 + 59, n)); return `${pad2(Math.floor(n / 60))}:${pad2(n % 60)}`; }
function timeRange(c) {
  const a = fmtTime(c.start), b = fmtTime(c.end);
  return a && b ? `${a} – ${b}` : a || (b ? `until ${b}` : 'No time set');
}

// ── Model ─────────────────────────────────────────────────────────────
// {id, date, kind, start, end, show, place, work, groups:[gid], people:[pid],
//  notCalled:[pid], notes, series?, absentAt}
// absentAt: when Phase 3 sign-in marks people Absent: 30 minutes before the
// showtime when the call has one, otherwise 15 minutes before the start.
function hasShowtime(kind) { return SHOW_KINDS.has(kind); }

function absentRule(c) {
  if (hasShowtime(c.kind) && TIME_RE.test(c.show)) return { at: fromMin(toMin(c.show) - 30), why: '30 min before showtime' };
  if (TIME_RE.test(c.start)) return { at: fromMin(toMin(c.start) - 15), why: '15 min before the start' };
  return { at: '', why: '' };
}

function idList(v, ok) { return [...new Set((Array.isArray(v) ? v : []).map(String))].filter(id => ok.has(id)); }

function normalizeCall(raw, pids, gids) {
  if (!raw || typeof raw !== 'object' || !validDate(raw.date)) return null;
  const t = v => (TIME_RE.test(str(v)) ? str(v) : '');
  const c = {
    id: str(raw.id) || uid(),
    date: raw.date,
    kind: CALL_KINDS.includes(raw.kind) ? raw.kind : 'Rehearsal',
    start: t(raw.start), end: t(raw.end), show: '',
    place: str(raw.place), work: str(raw.work),
    groups: idList(raw.groups, gids),
    people: idList(raw.people, pids),
    notCalled: idList(raw.notCalled, pids),
    notes: str(raw.notes)
  };
  if (hasShowtime(c.kind)) c.show = t(raw.show);
  if (raw.series) c.series = str(raw.series);
  c.people = c.people.filter(id => !c.notCalled.includes(id));
  c.absentAt = absentRule(c).at;
  return c;
}

// Called from app.js normalizeProd()
function normalizeCalls(list, people, groups) {
  const pids = new Set(people.map(p => p.id));
  const gids = new Set(groups.map(g => g.id));
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map(c => normalizeCall(c, pids, gids)).filter(c => {
    if (!c) return false;
    if (seen.has(c.id)) c.id = uid();
    seen.add(c.id);
    return true;
  });
}

function calls() { if (!Array.isArray(prod.calls)) prod.calls = []; return prod.calls; }
function callById(id) { return calls().find(c => c.id === id) || null; }
function callKey(c) { return c.date + ' ' + (c.start || '24:00') + ' ' + c.id; }
function sortedCalls() { return [...calls()].sort((a, b) => callKey(a).localeCompare(callKey(b))); }
function touchCall(c) {
  c.absentAt = absentRule(c).at;
  markDirty();
  if (typeof signinCallChanged === 'function') signinCallChanged(c);   // signin.js: sign-ins follow the new times
}

// Who is called: active people in a live group or added one by one, minus those taken off
function coveredByGroup(p, who) { return p.groups.some(g => who.groups.includes(g)); }
function calledSet(who) {
  const out = new Set();
  for (const p of prod.people) {
    if (!p.active || who.notCalled.includes(p.id)) continue;
    if (who.people.includes(p.id) || coveredByGroup(p, who)) out.add(p.id);
  }
  return out;
}
function calledPeople(who) {
  const s = calledSet(who);
  return prod.people.filter(p => s.has(p.id)).sort((a, b) => sortName(a).localeCompare(sortName(b)));
}
function takenOff(who) {
  return prod.people.filter(p => p.active && who.notCalled.includes(p.id) && (coveredByGroup(p, who) || who.people.includes(p.id)))
    .sort((a, b) => sortName(a).localeCompare(sortName(b)));
}

function callPerson(who, pid) {
  const p = personById(pid);
  if (!p) return;
  who.notCalled = who.notCalled.filter(x => x !== pid);
  if (!coveredByGroup(p, who) && !who.people.includes(pid)) who.people.push(pid);
}
function uncallPerson(who, pid) {
  const p = personById(pid);
  who.people = who.people.filter(x => x !== pid);
  if (p && coveredByGroup(p, who) && !who.notCalled.includes(pid)) who.notCalled.push(pid);
}
// Ticking a group calls it live (people added to it later are called too);
// unticking it calls none of its members (unless another ticked group calls them).
function toggleGroupCall(who, gid) {
  const members = new Set(membersOf(gid).map(p => p.id));
  if (who.groups.includes(gid)) {
    who.groups = who.groups.filter(x => x !== gid);
    who.people = who.people.filter(id => !members.has(id));
    who.notCalled = who.notCalled.filter(id => { const p = personById(id); return p && coveredByGroup(p, who); });
  } else {
    who.groups.push(gid);
    who.people = who.people.filter(id => !members.has(id));
    who.notCalled = who.notCalled.filter(id => !members.has(id));
  }
}
// 'all' (ticked, live) | 'some' | 'none', with counts of active members
function groupState(who, gid, called) {
  const members = membersOf(gid).filter(p => p.active);
  const n = members.filter(p => called.has(p.id)).length;
  if (who.groups.includes(gid)) return { state: 'all', n, m: members.length, off: members.length - n };
  return { state: n ? 'some' : 'none', n, m: members.length };
}
// Groups only partly picked (one by one): people added to them later are not called
function partialGroups(who) {
  return prod.groups.filter(g => !who.groups.includes(g.id) && membersOf(g.id).some(p => p.active && who.people.includes(p.id)));
}
// "Cast, Crew + 2 people" (list tooltip), or with names = true
// "Cast, Crew + Di Dunn, Gus Gray · not Cy Cole" (the printed schedule)
function whoSummary(c, names) {
  const groups = c.groups.map(groupName).filter(Boolean);
  const extra = c.people.map(personById)
    .filter(p => p && p.active && !c.notCalled.includes(p.id) && !coveredByGroup(p, c))
    .sort((a, b) => sortName(a).localeCompare(sortName(b)));
  let s = groups.join(', ');
  if (extra.length) s += (s ? ' + ' : '') + (names ? extra.map(p => fullName(p) || '(no name)').join(', ')
                                                   : `${extra.length} ${extra.length === 1 ? 'person' : 'people'}`);
  // Printed schedule: people taken off this call, e.g. "Cast · not Cy Cole"
  const off = names ? takenOff(c) : [];
  if (off.length) s += ` · not ${off.map(p => fullName(p) || '(no name)').join(', ')}`;
  return s || 'No one';
}

function blankWho() { return { groups: [], people: [], notCalled: [] }; }
function copyWho(w) { return { groups: [...w.groups], people: [...w.people], notCalled: [...w.notCalled] }; }

// Clean-up when a person or a group goes (called from app.js)
function callsForgetPerson(pid) {
  calls().forEach(c => { c.people = c.people.filter(x => x !== pid); c.notCalled = c.notCalled.filter(x => x !== pid); });
}
function callsUsingGroup(gid) { return calls().filter(c => c.groups.includes(gid)); }
// A deleted group stops being live: the people it called stay called, one by one
function callsForgetGroup(gid) {
  const members = membersOf(gid).filter(p => p.active).map(p => p.id);
  calls().forEach(c => {
    if (c.groups.includes(gid)) {
      c.groups = c.groups.filter(x => x !== gid);
      members.forEach(id => {
        const p = personById(id);
        if (c.notCalled.includes(id) || c.people.includes(id) || (p && coveredByGroup(p, c))) return;
        c.people.push(id);
      });
    }
    c.notCalled = c.notCalled.filter(id => { const p = personById(id); return p && (coveredByGroup(p, c) || c.people.includes(id)); });
  });
}

// ── Mode switch ───────────────────────────────────────────────────────
function setMode(m) {
  mode = m === 'calls' || m === 'signin' || m === 'mics' ? m : 'people';
  try { localStorage.setItem(MODE_KEY, mode); } catch (_) {}
  const ci = document.getElementById('consoleInner');
  ci.classList.toggle('mode-calls', mode === 'calls');
  ci.classList.toggle('mode-signin', mode === 'signin');
  ci.classList.toggle('mode-mics', mode === 'mics');
  document.getElementById('btnModePeople').classList.toggle('on', mode === 'people');
  document.getElementById('btnModeCalls').classList.toggle('on', mode === 'calls');
  document.getElementById('btnModeSignin').classList.toggle('on', mode === 'signin');
  document.getElementById('btnModeMics').classList.toggle('on', mode === 'mics');
  if (mode === 'calls') renderCalls();
  else if (mode === 'mics') { if (typeof renderMics === 'function') renderMics(); }                  // mics.js loads after this file
  else if (mode === 'signin') { if (typeof renderSignin === 'function') renderSignin(); }   // signin.js loads after this file
  else renderAll();
}
document.getElementById('btnModePeople').addEventListener('click', () => setMode('people'));
document.getElementById('btnModeCalls').addEventListener('click', () => setMode('calls'));
document.getElementById('btnModeSignin').addEventListener('click', () => setMode('signin'));
document.getElementById('btnModeMics').addEventListener('click', () => setMode('mics'));

function callsReset() { callSel = null; callMonth = ''; callFilter = 'upcoming'; }

// ── Calls list ────────────────────────────────────────────────────────
const callListEl = document.getElementById('callList');
const callCardEl = document.getElementById('callCard');

function visibleCalls() {
  const t = todayStr();
  let list = sortedCalls().filter(c =>
    (!callMonth || monthOf(c.date) === callMonth) &&
    (callFilter === 'all' || (callFilter === 'upcoming' ? c.date >= t : c.date < t)));
  if (callFilter === 'past') list = list.reverse();     // most recent first
  return list;
}

// The next call: the first that hasn't ended yet (today's calls count until they end)
function nextCallIn(list) {
  const t = todayStr(), now = nowHM();
  const up = [...list].sort((a, b) => callKey(a).localeCompare(callKey(b)))
    .find(c => c.date > t || (c.date === t && (c.end || c.start || '23:59') >= now));
  return up || (callFilter === 'past' ? list[0] : list[list.length - 1]) || null;
}

function renderMonthPicker() {
  const sel = document.getElementById('callMonth');
  const months = new Set(calls().map(c => monthOf(c.date)));
  months.add(monthOf(todayStr()));
  if (callMonth) months.add(callMonth);
  sel.innerHTML = '<option value="">All months</option>' +
    [...months].sort().map(m => `<option value="${m}">${esc(fmtMonth(m))}</option>`).join('');
  sel.value = callMonth;
}

function renderFilterButtons() {
  document.querySelectorAll('[data-cfilter]').forEach(b => b.classList.toggle('on', b.dataset.cfilter === callFilter));
}

function renderCalls() {
  renderFilterButtons();
  renderMonthPicker();
  renderCallList();
  renderCallCard();
}

function renderCallList() {
  const list = visibleCalls();
  if (!callById(callSel) || !list.some(c => c.id === callSel)) {
    const nx = nextCallIn(list);
    callSel = nx ? nx.id : null;
  }
  const all = calls().length;
  document.getElementById('callCount').textContent = list.length === all ? `${all} ${all === 1 ? 'call' : 'calls'}` : `${list.length} of ${all} calls`;
  if (!all) {
    callListEl.innerHTML = `<div class="p-empty">No calls yet.<br>Add a rehearsal or performance, or a whole run of them.
      <div><button class="mi-btn mi-btn-go" data-cact="add">+ Call</button> <button class="mi-btn" data-cact="repeat">+ Repeating…</button></div></div>`;
    return;
  }
  if (!list.length) {
    callListEl.innerHTML = `<div class="p-empty">No ${callFilter === 'all' ? '' : callFilter + ' '}calls${callMonth ? ' in ' + esc(fmtMonth(callMonth)) : ''}.</div>`;
    return;
  }
  const t = todayStr();
  let html = '', last = '';
  for (const c of list) {
    if (c.date !== last) {
      last = c.date;
      html += `<div class="c-day${c.date === t ? ' today' : ''}${c.date < t ? ' past' : ''}">${esc(fmtDateMed(c.date))}${c.date === t ? '<span class="c-today">Today</span>' : ''}</div>`;
    }
    const n = calledSet(c).size;
    html += `<div class="c-row${c.id === callSel ? ' sel' : ''}${c.date < t ? ' past' : ''}" data-cid="${esc(c.id)}">
      <div class="c-time">${esc(timeRange(c))}${c.show ? `<span class="c-show">Show ${esc(fmtTime(c.show))}</span>` : ''}</div>
      <div class="c-kind k-${c.kind.toLowerCase()}">${esc(c.kind)}</div>
      <div class="c-what">${typeof callConflictBadge === 'function' ? callConflictBadge(c) : ''}${esc(c.work || c.place || '')}${c.work && c.place ? `<span class="c-place"> · ${esc(c.place)}</span>` : ''}</div>
      <div class="c-who" title="${esc(whoSummary(c))}">${n}</div>
    </div>`;
  }
  callListEl.innerHTML = html;
}

function selectCall(id, scroll) {
  callSel = id;
  callListEl.querySelectorAll('.c-row').forEach(r => r.classList.toggle('sel', r.dataset.cid === id));
  renderCallCard();
  if (scroll) {
    const row = callListEl.querySelector(`.c-row[data-cid="${CSS.escape(id || '')}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }
}

callListEl.addEventListener('click', e => {
  const b = e.target.closest('[data-cact]');
  if (b) { if (b.dataset.cact === 'add') openCallDialog('one'); else openCallDialog('repeat'); return; }
  const row = e.target.closest('.c-row');
  if (row) selectCall(row.dataset.cid);
});
callListEl.addEventListener('error', thumbFallback, true);

// Make sure a call is in the list (after adding one or changing its date)
function revealCall(c) {
  const vis = visibleCalls();
  if (vis.some(x => x.id === c.id)) return;
  const t = todayStr();
  if (callMonth && monthOf(c.date) !== callMonth) callMonth = '';
  if (callFilter === 'upcoming' && c.date < t) callFilter = 'all';
  if (callFilter === 'past' && c.date >= t) callFilter = 'all';
}

// ── Call card ─────────────────────────────────────────────────────────
function placeOptions() {
  const all = new Set();
  calls().forEach(c => { if (c.place.trim()) all.add(c.place.trim()); });
  return [...all].sort().map(s => `<option value="${esc(s)}">`).join('');
}

function laterInSeries(c) {
  return c.series ? calls().filter(x => x.series === c.series && x.id !== c.id && x.date > c.date) : [];
}
function seriesInfo(c) {
  if (!c.series) return null;
  const all = calls().filter(x => x.series === c.series).sort((a, b) => callKey(a).localeCompare(callKey(b)));
  const days = [...new Set(all.map(x => weekdayOf(x.date)))].sort().map(d => WEEKDAYS[d]);
  return { all, days, i: all.findIndex(x => x.id === c.id) + 1 };
}

// mark: a conflict marker (conflicts.js confMark) shown in place of section · role
function personMini(p, act, mark) {
  const sub = [p.section, p.role].filter(Boolean).join(' · ');
  return `<div class="cp-row" data-pid="${esc(p.id)}">
    <div class="cp-thumb">${thumbHtml(p)}</div>
    <div class="cp-name">${esc(fullName(p) || '(no name)')}${p.pronouns ? `<span class="cp-pron">${esc(p.pronouns)}</span>` : ''}</div>
    <div class="cp-sub"${mark ? ` title="${esc(sub)}"` : ''}>${mark || esc(sub)}</div>
    ${act}
  </div>`;
}

function absentLine(c) {
  const r = absentRule(c);
  return r.at ? `Sign-in: not signed in by <b>${esc(fmtTime(r.at))}</b> → Absent (${esc(r.why)})`
              : 'Sign-in: give the call a start time so MiKast knows when to mark people Absent';
}

function renderCallCard() {
  const c = callById(callSel);
  if (!c) {
    callCardEl.dataset.cid = '';
    callCardEl.innerHTML = `<div class="card-empty">${calls().length
      ? 'Click a call to see and change it.'
      : 'Add the first call with <b>+ Call</b>, or a run of rehearsals with <b>+ Repeating…</b>'}</div>`;
    return;
  }
  callCardEl.dataset.cid = c.id;
  const people = calledPeople(c);
  const off = takenOff(c);
  const partial = partialGroups(c);
  const si = seriesInfo(c);
  const later = laterInSeries(c);
  const warn = [];
  if (c.start && c.end && c.end <= c.start) warn.push('The end time is not after the start time.');
  const cmap = typeof callConflictMap === 'function' ? callConflictMap(c) : new Map();
  const cmark = p => cmap.has(p.id) ? confMark(cmap.get(p.id), isStrictCall(c)) : '';
  callCardEl.innerHTML = `
    <div class="cc-head">
      <div class="cc-headtext">
        <div class="cc-date" id="ccDate">${esc(fmtDateLong(c.date))}${c.date === todayStr() ? '<span class="c-today">Today</span>' : ''}</div>
        <div class="cc-sub" id="ccSub">${esc(c.kind)} · ${esc(timeRange(c))}${c.show ? ` · Showtime ${esc(fmtTime(c.show))}` : ''}</div>
      </div>
      <button class="mi-btn cc-email" data-cact="email"${people.length ? '' : ' disabled'} title="${people.length ? `Copy the email addresses of the ${people.length} ${people.length === 1 ? 'person' : 'people'} called, to paste into your own email` : 'No one is called yet'}">Email</button>
    </div>
    <div class="f-row"><span class="mi-label">Date</span><input class="mi-input" type="date" data-c="date" value="${esc(c.date)}"></div>
    <div class="f-row"><span class="mi-label">Kind</span><select class="mi-select" data-c="kind">${CALL_KINDS.map(k => `<option${k === c.kind ? ' selected' : ''}>${k}</option>`).join('')}</select></div>
    <div class="f-row"><span class="mi-label">Call</span><div class="cc-times">
      <input class="mi-input" type="time" data-c="start" value="${esc(c.start)}" title="Start (call time)"><span>to</span>
      <input class="mi-input" type="time" data-c="end" value="${esc(c.end)}" title="End"></div></div>
    ${hasShowtime(c.kind) ? `<div class="f-row"><span class="mi-label">Showtime</span><div class="cc-times"><input class="mi-input" type="time" data-c="show" value="${esc(c.show)}" title="Curtain"><span class="cc-hint">curtain</span></div></div>` : ''}
    <div class="f-row"><span class="mi-label">Place</span><input class="mi-input" data-c="place" value="${esc(c.place)}" list="dlPlaces" placeholder="e.g. Main stage, Choir room"><datalist id="dlPlaces">${placeOptions()}</datalist></div>
    <div class="f-row"><span class="mi-label">Being worked</span><input class="mi-input" data-c="work" value="${esc(c.work)}" placeholder="e.g. Act 1 sc 3–5, Full run, Notes"></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-c="notes" rows="2" placeholder="Bring scripts, costume fitting after…">${esc(c.notes)}</textarea></div>
    <div class="cc-absent" id="ccAbsent">${absentLine(c)}</div>
    ${typeof attSummary === 'function' ? attSummary(c) : ''}
    ${warn.map(w => `<div class="cc-warn">⚠ ${esc(w)}</div>`).join('')}
    ${si ? `<div class="cc-series">Repeating: ${esc(si.days.join(' / '))} · call ${si.i} of ${si.all.length}
       ${later.length ? `<button class="mi-btn" data-cact="series" title="Copy this call's kind, times, place and who is called to the later calls in the series">Change All Later Calls…</button>` : ''}</div>` : ''}
    <div class="f-sep"></div>
    <div class="cc-whohead">
      <span class="mi-label">Who is called</span>
      <span class="cc-count">${people.length} called</span>
      <div class="tb-fill"></div>
      <button class="mi-btn" data-cact="who">Change…</button>
    </div>
    <div class="cc-groups">${c.groups.length ? c.groups.map(g => `<span class="chip on" title="Live: people added to this group later are called too">${esc(groupName(g))}</span>`).join('') : ''}
      ${partial.map(g => { const s = groupState(c, g.id, calledSet(c)); return `<span class="chip part">${esc(g.name)}: ${s.n} of ${s.m}</span>`; }).join('')}
      ${!c.groups.length && !partial.length && !people.length ? '<span class="cc-none">No one is called yet. Click <b>Change…</b> to pick groups or people.</span>' : ''}</div>
    ${partial.length ? `<div class="cc-note">Only some of ${esc(partial.map(g => g.name).join(', '))} ${partial.length === 1 ? 'is' : 'are'} called: people added to ${partial.length === 1 ? 'that group' : 'those groups'} later are not called.</div>` : ''}
    ${typeof callConflictsHtml === 'function' ? callConflictsHtml(c) : ''}
    <div class="cp-list">${people.map(p => personMini(p, `<button class="icon-btn del" data-cact="off" data-pid="${esc(p.id)}" title="Take ${esc(fullName(p))} off this call">✕</button>`, cmark(p))).join('')}</div>
    ${off.length ? `<div class="cc-offhead mi-label">Taken off this call</div>
      <div class="cp-list off">${off.map(p => personMini(p, `<button class="mi-btn cp-back" data-cact="back" data-pid="${esc(p.id)}">Put Back</button>`)).join('')}</div>` : ''}
    <div class="card-foot">
      <button class="mi-btn" data-cact="dup" title="A copy of this call on the same date">Duplicate</button>
      <button class="mi-btn mi-btn-stop" data-cact="delete">Delete Call</button>
    </div>`;
}

// Header line and list follow typing without rebuilding the card under the cursor
function refreshCardHead(c) {
  const sub = document.getElementById('ccSub');
  if (sub) sub.textContent = `${c.kind} · ${timeRange(c)}${c.show ? ` · Showtime ${fmtTime(c.show)}` : ''}`;
  const ab = document.getElementById('ccAbsent');
  if (ab) ab.innerHTML = absentLine(c);
}

callCardEl.addEventListener('input', e => {
  const f = e.target.dataset && e.target.dataset.c;
  const c = callById(callCardEl.dataset.cid);
  if (!f || !c || !['place', 'work', 'notes'].includes(f)) return;
  c[f] = e.target.value;
  markDirty();
  if (f !== 'notes') queueCallListRender();
});

callCardEl.addEventListener('change', e => {
  const el = e.target;
  const f = el.dataset && el.dataset.c;
  const c = callById(callCardEl.dataset.cid);
  if (!f || !c) return;
  if (f === 'date') {
    if (!validDate(el.value)) { el.value = c.date; toast('Choose a date for the call.', 'err'); return; }
    if (el.value === c.date) return;
    c.date = el.value;
    touchCall(c);
    const vis = visibleCalls().some(x => x.id === c.id);
    revealCall(c);
    if (!vis) toast('Showing all calls, so this one stays in the list.');
    renderCalls();
    selectCall(c.id, true);
    return;
  }
  if (f === 'kind') {
    c.kind = CALL_KINDS.includes(el.value) ? el.value : 'Rehearsal';
    if (!hasShowtime(c.kind)) c.show = '';
    touchCall(c);
    renderCallList(); renderCallCard();
    return;
  }
  if (f === 'start' || f === 'end' || f === 'show') {
    c[f] = TIME_RE.test(el.value) ? el.value : '';
    touchCall(c);
    renderCallList(); renderCallCard();
    return;
  }
  if (typeof c[f] === 'string') {
    c[f] = el.value.trim();
    if (el.value !== c[f]) el.value = c[f];
    markDirty();
    renderCallList();
  }
});

let callListQueued = false;
function queueCallListRender() {
  if (callListQueued) return;
  callListQueued = true;
  requestAnimationFrame(() => { callListQueued = false; renderCallList(); });
}

callCardEl.addEventListener('error', thumbFallback, true);

callCardEl.addEventListener('click', async e => {
  const b = e.target.closest('[data-cact]');
  const c = callById(callCardEl.dataset.cid);
  if (!b || !c) return;
  const act = b.dataset.cact;
  if (act === 'who') openWhoPicker(c);
  else if (act === 'off') { uncallPerson(c, b.dataset.pid); markDirty(); renderCallList(); renderCallCard(); }
  else if (act === 'back') { callPerson(c, b.dataset.pid); markDirty(); renderCallList(); renderCallCard(); }
  else if (act === 'dup') duplicateCall(c);
  else if (act === 'delete') deleteCall(c);
  else if (act === 'series') changeLaterInSeries(c);
  else if (act === 'conf') openConflictEditor(b.dataset.kid);       // conflicts.js
  else if (act === 'email') {
    // Everyone called, people with a conflict that day included (Mike, 2026-11-30)
    const who = calledPeople(c);
    const cmap = typeof callConflictMap === 'function' ? callConflictMap(c) : new Map();
    const nc = who.filter(p => cmap.has(p.id)).length;
    copyEmails(who, nc ? `includes ${nc} with a conflict` : '');
  }
});

function duplicateCall(c) {
  const d = JSON.parse(JSON.stringify(c));
  d.id = uid();
  delete d.series;
  calls().push(d);
  touchCall(d);
  renderCalls();
  selectCall(d.id, true);
  toast('Duplicated. Change its date on the card.', 'ok');
  const inp = callCardEl.querySelector('[data-c="date"]');
  if (inp) inp.focus({ preventScroll: true });
}

async function deleteCall(c) {
  const later = laterInSeries(c);
  const buttons = [{ label: 'Cancel', value: false }];
  if (later.length) buttons.push({ label: `This and ${later.length} Later`, value: 'later', cls: 'mi-btn-red' });
  buttons.push({ label: later.length ? 'This Call Only' : 'Delete', value: 'one', cls: 'mi-btn-red' });
  const ans = await ask(`Delete the ${c.kind.toLowerCase()} call on ${fmtDateMed(c.date)}?`,
    later.length ? `It is part of a repeating series with ${later.length} later ${later.length === 1 ? 'call' : 'calls'}. Delete just this call, or this call and the later ones?`
                 : 'The call is removed from the schedule.', buttons, false);
  if (!ans) return;
  const gone = new Set([c.id, ...(ans === 'later' ? later.map(x => x.id) : [])]);
  const vis = visibleCalls();
  const i = vis.findIndex(x => x.id === c.id);
  prod.calls = calls().filter(x => !gone.has(x.id));
  markDirty();
  const next = vis.slice(i + 1).find(x => !gone.has(x.id)) || vis.slice(0, i).reverse().find(x => !gone.has(x.id)) || null;
  callSel = next ? next.id : null;
  renderCalls();
  if (gone.size > 1) toast(`Deleted ${gone.size} calls`, 'ok');
}

async function changeLaterInSeries(c) {
  const later = laterInSeries(c);
  if (!later.length) return;
  const ok = await ask(`Change the ${later.length} later ${later.length === 1 ? 'call' : 'calls'} in this series?`,
    `They get this call's kind, times, showtime, place and who is called.\nTheir dates, "being worked" and notes stay as they are.`, [
    { label: 'Cancel', value: false }, { label: `Change ${later.length}`, value: true, cls: 'mi-btn-go' }], false);
  if (!ok) return;
  later.forEach(x => {
    x.kind = c.kind; x.start = c.start; x.end = c.end; x.show = c.show; x.place = c.place;
    Object.assign(x, copyWho(c));
    x.absentAt = absentRule(x).at;
    if (typeof signinCallChanged === 'function') signinCallChanged(x);
  });
  markDirty();
  renderCalls();
  toast(`Changed ${later.length} ${later.length === 1 ? 'call' : 'calls'}`, 'ok');
}

// ── Who is called: the picker ─────────────────────────────────────────
// Used inside the New Call / Repeating dialog and the Who Is Called window.
// who = {groups, people, notCalled}, changed in place; onChange after each change.
// ctx (optional): () => the call being picked for ({ date, start, end, kind }) or null,
// so people with a conflict then are marked
function makePicker(root, who, onChange, ctx) {
  const ui = { open: new Set(), q: '' };
  let cmap = new Map(), cstrict = false;
  function readConflicts() {
    const c = ctx && typeof callConflictMap === 'function' ? ctx() : null;
    cmap = c && validDate(c.date || '') ? callConflictMap(c) : new Map();
    cstrict = !!c && isStrictCall(c);
  }
  const subOf = p => { const sub = esc([p.section, p.role].filter(Boolean).join(' · ')); return cmap.has(p.id) ? confMark(cmap.get(p.id), cstrict) : sub; };
  root.innerHTML = `
    <div class="pk-search">
      <input class="mi-input" data-pk="q" type="search" placeholder="Add anyone: type a name, role or section…" spellcheck="false">
      <div class="pk-results mi-scroll" data-pk="results"></div>
    </div>
    <div class="pk-groups mi-scroll" data-pk="groups"></div>
    <div class="pk-foot" data-pk="foot"></div>`;
  const $ = k => root.querySelector(`[data-pk="${k}"]`);

  function renderResults() {
    const el = $('results');
    const q = ui.q.trim().toLowerCase();
    if (!q) { el.innerHTML = ''; el.classList.remove('open'); return; }
    const called = calledSet(who);
    const hits = prod.people.filter(p => p.active && matchesSearch(p, q))
      .sort((a, b) => sortName(a).localeCompare(sortName(b))).slice(0, 12);
    el.innerHTML = hits.length ? hits.map(p => `
      <button class="pk-hit${called.has(p.id) ? ' on' : ''}" data-pk-add="${esc(p.id)}">
        <span class="cp-thumb">${thumbHtml(p)}</span>
        <span class="pk-hit-name">${esc(fullName(p) || '(no name)')}</span>
        <span class="pk-hit-sub">${subOf(p)}</span>
        <span class="pk-hit-state">${called.has(p.id) ? 'called' : '+ Add'}</span>
      </button>`).join('') : '<div class="pk-none">No one matches.</div>';
    el.classList.add('open');
  }

  function memberRow(p, called) {
    return `<label class="pk-mem"><input type="checkbox" data-pk-mem="${esc(p.id)}"${called.has(p.id) ? ' checked' : ''}>
      <span class="cp-thumb">${thumbHtml(p)}</span>
      <span class="pk-mem-name">${esc(fullName(p) || '(no name)')}</span>
      <span class="pk-mem-sub">${subOf(p)}</span></label>`;
  }

  function renderBody() {
    readConflicts();
    const called = calledSet(who);
    const byName = (a, b) => sortName(a).localeCompare(sortName(b));
    let html = prod.groups.map(g => {
      const s = groupState(who, g.id, called);
      const label = s.state === 'all' ? (s.off ? `All · ${s.off} taken off` : 'All') : s.state === 'some' ? `Some (${s.n} of ${s.m})` : 'None';
      const open = ui.open.has(g.id);
      const members = membersOf(g.id).filter(p => p.active).sort(byName);
      return `<div class="pk-group${open ? ' open' : ''}">
        <div class="pk-ghead">
          <button class="pk-exp" data-pk-exp="${esc(g.id)}" title="${open ? 'Hide' : 'Show'} the people in this group">${open ? '▾' : '▸'}</button>
          <label class="pk-gcheck"><input type="checkbox" data-pk-group="${esc(g.id)}"${s.state === 'all' ? ' checked' : ''}${s.state === 'some' ? ' data-ind="1"' : ''}>
            <span class="pk-gname">${esc(g.name)}</span></label>
          <span class="pk-gm">${s.m} ${s.m === 1 ? 'person' : 'people'}</span>
          <span class="pk-state ${s.state}">${esc(label)}</span>
        </div>
        ${open ? `<div class="pk-members">${members.length ? members.map(p => memberRow(p, called)).join('') : '<div class="pk-none">No one in this group yet. Ticking the group calls whoever is added to it later.</div>'}</div>` : ''}
      </div>`;
    }).join('');
    // People in no group can only be reached by search: list the called ones here
    const loose = prod.people.filter(p => p.active && !p.groups.length && (called.has(p.id) || who.people.includes(p.id))).sort(byName);
    if (loose.length) html += `<div class="pk-group open"><div class="pk-ghead"><span class="pk-exp"></span><span class="pk-gname" style="padding-left:24px">Not in a group</span></div>
      <div class="pk-members">${loose.map(p => memberRow(p, called)).join('')}</div></div>`;
    if (!prod.groups.length && !loose.length) html = '<div class="pk-none">No groups yet. Use the search above, or make groups in Utilities ▸ Groups.</div>';
    $('groups').innerHTML = html;
    $('groups').querySelectorAll('[data-ind]').forEach(el => { el.indeterminate = true; });
    const partial = partialGroups(who);
    $('foot').innerHTML = `<b>${called.size}</b> called` + (partial.length
      ? `<span class="pk-warn"> · Only some of ${esc(partial.map(g => g.name).join(', '))}: people added to ${partial.length === 1 ? 'it' : 'them'} later are not called. Tick the group to call it whole.</span>` : '');
  }

  function changed() { renderBody(); renderResults(); onChange(); }

  root.oninput = e => { if (e.target.dataset.pk === 'q') { ui.q = e.target.value; renderResults(); } };
  root.onchange = e => {
    const g = e.target.dataset.pkGroup, m = e.target.dataset.pkMem;
    if (g) { toggleGroupCall(who, g); changed(); }
    else if (m) { if (e.target.checked) callPerson(who, m); else uncallPerson(who, m); changed(); }
  };
  root.onclick = e => {
    const x = e.target.closest('[data-pk-exp]');
    if (x) { const id = x.dataset.pkExp; ui.open.has(id) ? ui.open.delete(id) : ui.open.add(id); renderBody(); return; }
    const a = e.target.closest('[data-pk-add]');
    if (a) {
      callPerson(who, a.dataset.pkAdd);
      const q = $('q'); q.value = ''; ui.q = '';
      changed();
      q.focus({ preventScroll: true });
    }
  };
  root.onkeydown = e => {
    if (e.target.dataset.pk === 'q' && e.key === 'Escape' && ui.q) { e.preventDefault(); e.stopPropagation(); e.target.value = ''; ui.q = ''; renderResults(); }
    else if (e.target.dataset.pk === 'q' && e.key === 'Enter') {
      e.preventDefault();
      const first = $('results').querySelector('.pk-hit:not(.on)');
      if (first) first.click();
    }
  };
  root.addEventListener('error', thumbFallback, true);
  renderBody();
  return { render: renderBody };
}

// The Who Is Called window, for a call on the card. Changes apply as they are made.
const whoOverlay = document.getElementById('whoOverlay');
const whoBody = document.getElementById('whoBody');
function whoOpen() { return whoOverlay.classList.contains('open'); }

function openWhoPicker(c) {
  whoBody.innerHTML = `
    <div class="modal-title">Who Is Called</div>
    <div class="modal-sub">${esc(fmtDateMed(c.date))} · ${esc(c.kind)} · ${esc(timeRange(c))}</div>
    <div class="pk" id="whoPicker"></div>
    <div class="modal-btns"><button class="mi-btn mi-btn-go" id="whoDone" style="padding:9px 18px">Done</button></div>`;
  makePicker(document.getElementById('whoPicker'), c, () => { markDirty(); renderCallList(); }, () => c);
  whoOverlay.classList.add('open');
  setTimeout(() => { const q = whoBody.querySelector('[data-pk="q"]'); if (q) q.focus({ preventScroll: true }); }, 0);
}
function closeWho() { whoOverlay.classList.remove('open'); whoBody.innerHTML = ''; renderCallList(); renderCallCard(); }
whoBody.addEventListener('click', e => { if (e.target.id === 'whoDone') closeWho(); });

// ── New Call / Repeating dialog ───────────────────────────────────────
const callDlgOverlay = document.getElementById('callDlgOverlay');
const callDlgBody = document.getElementById('callDlgBody');
let cd = null;   // { mode, date, days:Set, from, to, kind, start, end, show, place, work, who }
function callDlgOpen() { return callDlgOverlay.classList.contains('open'); }

// New calls start from the times and place of the call added last
function lastAdded() { const l = calls(); return l[l.length - 1] || null; }

function openCallDialog(m) {
  const last = lastAdded();
  const t = todayStr();
  const base = callById(callSel);
  cd = {
    mode: m === 'repeat' ? 'repeat' : 'one',
    date: callMonth && callMonth > monthOf(t) ? callMonth + '-01' : t,
    days: new Set(), from: t, to: addDays(t, 27),
    kind: last ? last.kind : 'Rehearsal',
    start: last ? last.start : '19:00', end: last ? last.end : '21:30', show: last ? last.show : '',
    place: last ? last.place : '', work: '',
    who: base ? copyWho(base) : (last ? copyWho(last) : blankWho())
  };
  cd.who.notCalled = [];          // someone taken off one call is not taken off the new ones
  if (!hasShowtime(cd.kind)) cd.show = '';
  renderCallDialog();
  callDlgOverlay.classList.add('open');
}
function closeCallDialog() { callDlgOverlay.classList.remove('open'); callDlgBody.innerHTML = ''; cd = null; }

function repeatDates() {
  if (!validDate(cd.from) || !validDate(cd.to) || cd.to < cd.from || !cd.days.size) return [];
  const out = [];
  for (let d = cd.from; d <= cd.to && out.length <= REPEAT_MAX; d = addDays(d, 1)) if (cd.days.has(weekdayOf(d))) out.push(d);
  return out;
}

function callDlgProblem() {
  if (cd.mode === 'one' && !validDate(cd.date)) return 'Choose a date.';
  if (cd.mode === 'repeat') {
    if (!cd.days.size) return 'Pick the days of the week.';
    if (!validDate(cd.from) || !validDate(cd.to)) return 'Choose the first and last dates.';
    if (cd.to < cd.from) return 'The last date is before the first date.';
    const n = repeatDates().length;
    if (!n) return 'None of those days fall between the first and last dates.';
    if (n > REPEAT_MAX) return `That makes more than ${REPEAT_MAX} calls. Choose a shorter span.`;
  }
  if (!cd.start) return 'Give the call a start time.';
  if (cd.end && cd.end <= cd.start) return 'The end time must be after the start time.';
  return '';
}

function renderCallDialog() {
  const rep = cd.mode === 'repeat';
  callDlgBody.innerHTML = `
    <div class="modal-title">${rep ? 'Repeating Calls' : 'New Call'}</div>
    <div class="modal-sub">${rep ? 'One call on each chosen day between the first and last dates. Each can be changed on its own afterwards.' : 'A rehearsal, tech, dress, preview or performance.'}</div>
    <div class="cd-grid">
      <div class="cd-fields">
        ${rep ? `
        <div class="f-row top"><span class="mi-label" style="padding-top:6px">Days</span><div class="chips">${WEEKDAYS.map((d, i) =>
          `<button class="chip${cd.days.has(i) ? ' on' : ''}" data-day="${i}">${d}</button>`).join('')}</div></div>
        <div class="f-row"><span class="mi-label">First date</span><input class="mi-input" type="date" data-cd="from" value="${esc(cd.from)}"></div>
        <div class="f-row"><span class="mi-label">Last date</span><input class="mi-input" type="date" data-cd="to" value="${esc(cd.to)}"></div>`
        : `<div class="f-row"><span class="mi-label">Date</span><input class="mi-input" type="date" data-cd="date" value="${esc(cd.date)}"></div>`}
        <div class="f-row"><span class="mi-label">Kind</span><select class="mi-select" data-cd="kind">${CALL_KINDS.map(k => `<option${k === cd.kind ? ' selected' : ''}>${k}</option>`).join('')}</select></div>
        <div class="f-row"><span class="mi-label">Call</span><div class="cc-times">
          <input class="mi-input" type="time" data-cd="start" value="${esc(cd.start)}"><span>to</span>
          <input class="mi-input" type="time" data-cd="end" value="${esc(cd.end)}"></div></div>
        <div class="f-row" id="cdShowRow"${hasShowtime(cd.kind) ? '' : ' hidden'}><span class="mi-label">Showtime</span><div class="cc-times"><input class="mi-input" type="time" data-cd="show" value="${esc(cd.show)}"><span class="cc-hint">curtain</span></div></div>
        <div class="f-row"><span class="mi-label">Place</span><input class="mi-input" data-cd="place" value="${esc(cd.place)}" list="dlPlacesCd" placeholder="e.g. Main stage"><datalist id="dlPlacesCd">${placeOptions()}</datalist></div>
        <div class="f-row"><span class="mi-label">Being worked</span><input class="mi-input" data-cd="work" value="${esc(cd.work)}" placeholder="e.g. Act 1 sc 3–5"></div>
        <div class="cd-summary" id="cdSummary"></div>
      </div>
      <div class="cd-who">
        <div class="mi-label" style="margin-bottom:6px">Who is called</div>
        <div class="pk" id="cdPicker"></div>
      </div>
    </div>
    <div class="im-foot">
      <div class="cd-problem" id="cdProblem"></div>
      <div class="tb-fill"></div>
      <button class="mi-btn" id="cdCancel">Cancel</button>
      <button class="mi-btn mi-btn-go" id="cdGo" style="padding:9px 18px">Add</button>
    </div>`;
  cd.picker = makePicker(document.getElementById('cdPicker'), cd.who, () => {},
    () => cd && cd.mode === 'one' ? { date: cd.date, start: cd.start, end: cd.end, kind: cd.kind } : null);
  updateCallDialog();
}

// The summary line and the Add button follow the fields
function updateCallDialog() {
  const prob = callDlgProblem();
  const go = document.getElementById('cdGo');
  document.getElementById('cdProblem').textContent = prob;
  go.disabled = !!prob;
  const sum = document.getElementById('cdSummary');
  if (cd.mode === 'repeat') {
    const ds = repeatDates();
    const busy = ds.filter(d => calls().some(c => c.date === d)).length;
    go.textContent = ds.length && ds.length <= REPEAT_MAX ? `Add ${ds.length} ${ds.length === 1 ? 'Call' : 'Calls'}` : 'Add';
    sum.innerHTML = ds.length && ds.length <= REPEAT_MAX
      ? `${ds.length} ${ds.length === 1 ? 'call' : 'calls'}: ${esc(fmtDateMed(ds[0]))}${ds.length > 1 ? ' to ' + esc(fmtDateMed(ds[ds.length - 1])) : ''}` +
        (busy ? `<br><span class="pk-warn">${busy} of these dates already ${busy === 1 ? 'has a call' : 'have calls'}. The new calls are added beside them.</span>` : '')
      : '';
  } else {
    go.textContent = 'Add Call';
    const r = absentRule(cd);
    sum.innerHTML = r.at ? `Sign-in: Absent at ${esc(fmtTime(r.at))} (${esc(r.why)})` : '';
  }
}

callDlgBody.addEventListener('input', e => {
  const f = e.target.dataset && e.target.dataset.cd;
  if (!f) return;
  if (f === 'place' || f === 'work') cd[f] = e.target.value;
  else if (f === 'start' || f === 'end' || f === 'show') cd[f] = TIME_RE.test(e.target.value) ? e.target.value : '';
  else if (f === 'date' || f === 'from' || f === 'to') cd[f] = e.target.value;
  updateCallDialog();
  if (cd.picker && (f === 'date' || f === 'start' || f === 'end')) cd.picker.render();   // conflict markers follow the date
});
callDlgBody.addEventListener('change', e => {
  const f = e.target.dataset && e.target.dataset.cd;
  if (f !== 'kind') return;
  cd.kind = CALL_KINDS.includes(e.target.value) ? e.target.value : 'Rehearsal';
  if (!hasShowtime(cd.kind)) cd.show = '';
  const row = document.getElementById('cdShowRow');
  row.hidden = !hasShowtime(cd.kind);
  if (row.hidden) row.querySelector('input').value = '';
  updateCallDialog();
  if (cd.picker) cd.picker.render();
});
callDlgBody.addEventListener('click', e => {
  const d = e.target.closest('[data-day]');
  if (d) {
    const i = Number(d.dataset.day);
    cd.days.has(i) ? cd.days.delete(i) : cd.days.add(i);
    d.classList.toggle('on', cd.days.has(i));
    updateCallDialog();
    return;
  }
  if (e.target.id === 'cdCancel') closeCallDialog();
  else if (e.target.id === 'cdGo') addCallsFromDialog();
});

function addCallsFromDialog() {
  if (callDlgProblem()) return;
  const dates = cd.mode === 'repeat' ? repeatDates() : [cd.date];
  const series = cd.mode === 'repeat' && dates.length > 1 ? uid() : '';
  const pids = new Set(prod.people.map(p => p.id)), gids = new Set(prod.groups.map(g => g.id));
  const made = dates.map(date => normalizeCall({
    id: uid(), date, kind: cd.kind, start: cd.start, end: cd.end, show: cd.show,
    place: cd.place.trim(), work: cd.work.trim(), notes: '', series: series || undefined,
    ...copyWho(cd.who)
  }, pids, gids)).filter(Boolean);
  if (!made.length) return;
  calls().push(...made);
  markDirty();
  closeCallDialog();
  revealCall(made[0]);
  callSel = made[0].id;
  renderCalls();
  selectCall(made[0].id, true);
  toast(made.length === 1 ? 'Call added' : `${made.length} calls added`, 'ok');
}

// ── Toolbar ───────────────────────────────────────────────────────────
document.getElementById('btnAddCall').addEventListener('click', () => openCallDialog('one'));
document.getElementById('btnAddRepeat').addEventListener('click', () => openCallDialog('repeat'));
document.querySelectorAll('[data-cfilter]').forEach(b => b.addEventListener('click', () => {
  callFilter = b.dataset.cfilter;
  callSel = null;                 // the next call in the new list
  renderCalls();
  selectCall(callSel, true);
}));
document.getElementById('callMonth').addEventListener('change', e => {
  callMonth = e.target.value;
  callSel = null;
  renderCalls();
  selectCall(callSel, true);
});

// ── Keys (called from app.js's keydown handler; true = handled) ────────
function callsKeydown(e, ctrl) {
  if (signinKeydown(e, ctrl)) return true;    // signin.js: its windows, and keys in the Sign-in view
  if (whoOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); closeWho(); }
    return true;
  }
  if (callDlgOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); closeCallDialog(); }
    else if (e.key === 'Enter' && ctrl) { e.preventDefault(); addCallsFromDialog(); }
    return true;
  }
  if (mode !== 'calls') return false;
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); openCallDialog('one'); return true; }
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); return true; }   // no search in Calls
  if (isField(e.target)) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const list = visibleCalls();
    if (!list.length) return true;
    e.preventDefault();
    let i = list.findIndex(c => c.id === callSel);
    i = i < 0 ? (e.key === 'ArrowDown' ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    selectCall(list[i].id, true);
    return true;
  }
  return false;
}

// ── Printing: call sheet for one day, and the schedule ────────────────
let cpr = { day: '', range: '2w', from: '', to: '' };
try { const s = JSON.parse(localStorage.getItem(CALLS_PRINT_KEY) || '{}'); if (['2w', 'month', 'upcoming', 'all', 'custom'].includes(s.range)) cpr.range = s.range; } catch (_) {}
// Calls kinds, plus the Sign-in kinds (poster, attendance) handled by signin.js
function isCallsPrintKind(k) { return k === 'callsheet' || k === 'schedule' || k === 'conflicts' || isSigninPrintKind(k); }
function callsPrintUnit(kind, n) {
  if (kind === 'conflicts') return `${n} ${n === 1 ? 'conflict' : 'conflicts'}`;
  return isSigninPrintKind(kind) ? signinPrintUnit(kind, n) : `${n} ${n === 1 ? 'call' : 'calls'}`;
}

function callDates() { return [...new Set(sortedCalls().map(c => c.date))]; }

// When Print & PDF opens: the day of the selected call, else today, else the next day with calls
function callsPrintPrepare() {
  signinPrintPrepare();
  const dates = callDates();
  const sel = mode === 'calls' ? callById(callSel) : null;
  const t = todayStr();
  if (sel) cpr.day = sel.date;
  else if (!dates.includes(cpr.day)) cpr.day = dates.find(d => d >= t) || dates[dates.length - 1] || '';
  if (!validDate(cpr.from)) cpr.from = t;
  if (!validDate(cpr.to)) cpr.to = addDays(t, 13);
}
function callsPrintSave() { try { localStorage.setItem(CALLS_PRINT_KEY, JSON.stringify({ range: cpr.range })); } catch (_) {} }

function scheduleSpan() {
  const t = todayStr();
  const d = new Date();
  if (cpr.range === '2w') return { from: t, to: addDays(t, 13), label: `${fmtDateMed(t)} to ${fmtDateMed(addDays(t, 13))}`, file: `${t} to ${addDays(t, 13)}` };
  if (cpr.range === 'month') {
    const from = isoDate(new Date(d.getFullYear(), d.getMonth(), 1)), to = isoDate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
    return { from, to, label: fmtMonth(monthOf(t)), file: monthOf(t) };
  }
  if (cpr.range === 'upcoming') return { from: t, to: '9999-12-31', label: `From ${fmtDateMed(t)}`, file: 'Upcoming' };
  if (cpr.range === 'custom' && validDate(cpr.from) && validDate(cpr.to)) {
    return { from: cpr.from, to: cpr.to, label: `${fmtDateMed(cpr.from)} to ${fmtDateMed(cpr.to)}`, file: `${cpr.from} to ${cpr.to}` };
  }
  if (cpr.range === 'custom') return { from: '9999-12-31', to: '0000-01-01', label: '', file: 'Schedule' };
  return { from: '0000-01-01', to: '9999-12-31', label: 'All calls', file: 'Everything' };
}

function callsForPrint(kind) {
  if (kind === 'callsheet') return sortedCalls().filter(c => c.date === cpr.day);
  const s = scheduleSpan();
  return sortedCalls().filter(c => c.date >= s.from && c.date <= s.to);
}
function callsPrintCount(kind) {
  if (kind === 'conflicts') return confPrintList().length;          // conflicts.js
  return isSigninPrintKind(kind) ? signinPrintCount(kind) : callsForPrint(kind).length;
}

function callsPrintOptionsHtml(kind) {
  if (isSigninPrintKind(kind)) return signinPrintOptionsHtml(kind);
  if (kind === 'conflicts') return confPrintOptionsHtml();
  if (kind === 'callsheet') {
    const dates = callDates();
    return `<div class="pr-row"><span class="mi-label">Day</span>
      <select class="mi-select" id="cprDay"${dates.length ? '' : ' disabled'}>${dates.length ? dates.map(d => {
        const n = calls().filter(c => c.date === d).length;
        return `<option value="${d}"${d === cpr.day ? ' selected' : ''}>${esc(fmtDateMed(d))}${d === todayStr() ? ' (today)' : ''}${n > 1 ? ` · ${n} calls` : ''}</option>`;
      }).join('') : '<option>No calls yet</option>'}</select></div>`;
  }
  const opts = [['2w', 'Next 2 weeks'], ['month', 'This month'], ['upcoming', 'Everything from today'], ['all', 'Everything'], ['custom', 'From… to…']];
  return `<div class="pr-row"><span class="mi-label">Dates</span>
      <select class="mi-select" id="cprRange">${opts.map(([v, l]) => `<option value="${v}"${cpr.range === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    ${cpr.range === 'custom' ? `<div class="pr-row"><span></span><div class="cc-times">
      <input class="mi-input" type="date" id="cprFrom" value="${esc(cpr.from)}"><span>to</span>
      <input class="mi-input" type="date" id="cprTo" value="${esc(cpr.to)}"></div></div>` : ''}`;
}

// A change in the Print window that belongs to calls: true = handled
function callsPrintChange(e) {
  if (signinPrintChange(e)) return true;
  if (typeof confPrintChange === 'function' && confPrintChange(e)) return true;
  const id = e.target.id;
  if (id === 'cprDay') { cpr.day = e.target.value; return true; }
  if (id === 'cprRange') { cpr.range = e.target.value; callsPrintSave(); return true; }
  if (id === 'cprFrom') { cpr.from = e.target.value; return true; }
  if (id === 'cprTo') { cpr.to = e.target.value; return true; }
  return false;
}

function callsPrintFileName(kind, ext) {
  if (isSigninPrintKind(kind)) return signinPrintFileName(kind, ext);
  if (kind === 'conflicts') return confPrintFileName(ext);
  return kind === 'callsheet' ? `Call Sheet ${cpr.day}.${ext}` : `Schedule ${scheduleSpan().file}.${ext}`;
}

function callsPrintDoc(kind) {
  if (isSigninPrintKind(kind)) return signinPrintDoc(kind);
  if (kind === 'conflicts') return confPrintDoc();
  const list = callsForPrint(kind);
  const pname = prod.name || 'Untitled Production';
  const printed = new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return kind === 'callsheet' ? callSheetHtml(pname, cpr.day, list, printed) : scheduleHtml(pname, scheduleSpan().label, list, printed);
}

const CALL_PRINT_CSS = `<style>
  .call { margin: 0 0 16px; page-break-inside: auto; }
  .call-h { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #333; padding-bottom: 3px; margin-bottom: 4px; }
  .call-t { font-size: 14pt; font-weight: 700; }
  .call-k { font-size: 10pt; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #444; }
  .call-meta { font-size: 10.5pt; margin: 2px 0; }
  .call-meta b { display: inline-block; min-width: 0.95in; color: #555; font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.5px; }
  .call-n { font-size: 9pt; color: #555; margin: 6px 0 2px; }
  .cols { display: flex; gap: 0.3in; align-items: flex-start; }
  .cols table { flex: 1; }
  .who td { padding: 3px 6px; font-size: 10pt; }
  .who tr { break-inside: avoid; }
  .sched td { font-size: 10pt; vertical-align: top; }
  .sched td.d { font-weight: 700; white-space: nowrap; }
  .sched tr.first td { border-top: 1.5px solid #888; }
  .k { font-size: 8.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; }
</style>`;

function callSheetHtml(pname, day, list, printed) {
  const body = list.map(c => {
    const people = calledPeople(c);
    const rule = absentRule(c);
    return `<div class="call">
      <div class="call-h"><span class="call-t">${esc(timeRange(c))}</span><span class="call-k">${esc(c.kind)}</span></div>
      ${c.show ? `<div class="call-meta"><b>Showtime</b>${esc(fmtTime(c.show))}</div>` : ''}
      ${c.place ? `<div class="call-meta"><b>Place</b>${esc(c.place)}</div>` : ''}
      ${c.work ? `<div class="call-meta"><b>Working</b>${esc(c.work)}</div>` : ''}
      ${c.notes ? `<div class="call-meta"><b>Notes</b>${esc(c.notes)}</div>` : ''}
      ${rule.at ? `<div class="call-meta"><b>Sign in by</b>${esc(fmtTime(rule.at))}</div>` : ''}
      ${typeof callSheetConflictsHtml === 'function' ? callSheetConflictsHtml(c) : ''}
      <div class="call-n">${people.length} called${c.groups.length ? ' · ' + esc(c.groups.map(groupName).filter(Boolean).join(', ')) : ''}</div>
      ${people.length ? `<div class="cols">${(people.length > 12 ? [people.slice(0, Math.ceil(people.length / 2)), people.slice(Math.ceil(people.length / 2))] : [people]).map(half =>
        `<table class="who"><thead><tr><th>Name</th><th>Section</th><th>Role</th></tr></thead><tbody>${half.map(p =>
          `<tr><td class="name" style="font-size:10pt">${esc(fullName(p))}</td><td>${esc(p.section || '')}</td><td>${esc(p.role || '')}</td></tr>`).join('')}</tbody></table>`).join('')}</div>` : ''}
    </div>`;
  }).join('');
  return printPage(`${pname} · Call Sheet`, `${fmtDateLong(day)} · ${list.length} ${list.length === 1 ? 'call' : 'calls'}`, CALL_PRINT_CSS + body, printed);
}

function scheduleHtml(pname, label, list, printed) {
  let last = '';
  const rows = list.map(c => {
    const first = c.date !== last;
    last = c.date;
    return `<tr${first ? ' class="first"' : ''}><td class="d">${first ? esc(fmtDateMed(c.date)) : ''}</td>
      <td style="white-space:nowrap">${esc(timeRange(c))}${c.show ? `<div class="small">Show ${esc(fmtTime(c.show))}</div>` : ''}</td>
      <td class="k">${esc(c.kind)}</td><td>${esc(c.place)}</td><td>${esc(c.work)}</td>
      <td>${esc(whoSummary(c, true))}<div class="small">${calledSet(c).size} called</div></td></tr>`;
  }).join('');
  return printPage(`${pname} · Schedule`, `${label} · ${list.length} ${list.length === 1 ? 'call' : 'calls'}`,
    CALL_PRINT_CSS + `<table class="sched"><thead><tr><th>Date</th><th>Time</th><th>Kind</th><th>Place</th><th>Being worked</th><th>Called</th></tr></thead><tbody>${rows}</tbody></table>`, printed);
}

// ── Keep the layout pinned (same as #body in app.js) ──────────────────
{
  const cb = document.getElementById('callsBody');
  cb.addEventListener('scroll', () => { if (cb.scrollLeft || cb.scrollTop) { cb.scrollLeft = 0; cb.scrollTop = 0; } });
}

// ── Start ─────────────────────────────────────────────────────────────
setMode(mode);
