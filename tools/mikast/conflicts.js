'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKast: conflicts (Mike, 2026-10-20; MiKast_Conflicts_Plan.md)
   - A conflict is one person's date or run of dates they can't make:
     Can't attend (whole day or a time span), Arriving late or Leaving early
   - Entered by the SM (person card, Conflicts window) and by cast and crew
     from their phones (sign-in page, by their sign-in number), counted at once
   - Kept in conflicts.json in the production folder, written the moment
     anything changes (like attendance.json: phones add conflicts while no
     one is at the computer, so they never wait for Save)
   - At the Absent time, a called person with a Can't attend or Arriving late
     conflict is marked Excused ("Conflict: …") instead of Absent, so
     MiKallbook's Absent / late line shows it with no change there
   - Optional deadline per production: conflicts added after it are flagged
     "late-reported" (they still count)
   Loaded after signin.js and mics.js; uses calls.js and signin.js helpers.
   ════════════════════════════════════════════════════════════════════ */

const CONF_TYPES = { out: 'Can’t attend', late: 'Arriving late', early: 'Leaving early' };
const CONF_RANK = { out: 0, late: 1, early: 2 };          // which one a call shows when a person has several
const CONF_STRICT = new Set(['Tech', 'Dress', 'Preview', 'Performance']);   // shown in red
const CONF_REASON_MAX = 200;
const CONF_PER_PERSON_MAX = 60;    // from phones
const CONF_SPAN_MAX_DAYS = 366;
const CONF_NO_END_MIN = 4 * 60;    // a call with no end time runs this long (same as sign-in)
const CONF_PHONE_CALL_DAYS = 120;  // the phone page lists the person's calls this far ahead

let conf = blankConf();
let confSaveErr = false;

function blankConf() { return { format: 'mikast-conflicts', version: 1, prodId: '', deadline: '', list: [] }; }

// ── Model ─────────────────────────────────────────────────────────────
function normalizeConflict(raw) {
  if (!raw || typeof raw !== 'object' || !validDate(str(raw.from))) return null;
  const t = v => (TIME_RE.test(str(v)) ? str(v) : '');
  const k = {
    id: str(raw.id) || uid(),
    pid: str(raw.pid),
    from: raw.from,
    to: validDate(str(raw.to)) && raw.to >= raw.from ? raw.to : raw.from,
    type: CONF_TYPES[raw.type] ? raw.type : 'out',
    start: '', end: '', at: '',
    reason: str(raw.reason).replace(/\s+/g, ' ').trim().slice(0, CONF_REASON_MAX),
    added: str(raw.added) || new Date().toISOString(),
    via: raw.via === 'phone' ? 'phone' : 'sm'
  };
  if (!k.pid) return null;
  if (k.type === 'out') {
    // A span: from a time to a time, or from a time to the end of the day. No start = the whole day.
    k.start = t(raw.start);
    k.end = k.start ? t(raw.end) : '';
    if (k.end && k.end <= k.start) k.end = '';
  } else {
    k.at = t(raw.at);
    if (!k.at) k.type = 'out';          // arriving / leaving with no time: can't attend
  }
  return k;
}

// people: the production's people. A conflict whose person isn't in the
// saved roster is dropped (the person was deleted and saved).
function normalizeConf(raw, people) {
  const out = blankConf();
  if (!raw || typeof raw !== 'object') return out;
  out.prodId = str(raw.prodId);
  out.deadline = validDate(str(raw.deadline)) ? raw.deadline : '';
  const pids = new Set((people || []).map(p => p.id));
  const seen = new Set();
  for (const r of Array.isArray(raw.list) ? raw.list : []) {
    const k = normalizeConflict(r);
    if (!k || !pids.has(k.pid)) continue;
    if (seen.has(k.id)) k.id = uid();
    seen.add(k.id);
    out.list.push(k);
  }
  return out;
}

function confById(id) { return conf.list.find(k => k.id === id) || null; }
function confKey(k) { return `${k.from} ${k.type === 'out' ? (k.start || '00:00') : k.at} ${k.id}`; }
function confSorted(list) { return [...list].sort((a, b) => confKey(a).localeCompare(confKey(b))); }
// Only conflicts of people still in the roster (a deleted, not yet saved person's stay on file)
function liveConflicts() { return conf.list.filter(k => personById(k.pid)); }
function conflictsOf(pid) { return confSorted(conf.list.filter(k => k.pid === pid)); }

// ── Does a conflict touch a call? ─────────────────────────────────────
function callSpanMin(c) {
  if (!TIME_RE.test(c.start || '')) return { a: 0, b: 24 * 60 };
  const a = toMin(c.start);
  const b = TIME_RE.test(c.end || '') && c.end > c.start ? toMin(c.end) : Math.min(24 * 60, a + CONF_NO_END_MIN);
  return { a, b };
}
// c: a call, or anything with { date, start, end }
function conflictHits(k, c) {
  if (!c || !c.date || c.date < k.from || c.date > k.to) return false;
  const s = callSpanMin(c);
  if (k.type === 'out') {
    if (!k.start) return true;
    const a = toMin(k.start), b = k.end ? toMin(k.end) : 24 * 60;
    return a < s.b && b > s.a;
  }
  const at = toMin(k.at);
  if (k.type === 'late') return at > s.a;     // misses the start (or the whole call)
  return at < s.b;                            // early: gone before the end
}

// pid -> the conflict shown for this call (Can't attend first), active people only
function callConflictMap(c) {
  const m = new Map();
  for (const k of conf.list) {
    if (!conflictHits(k, c)) continue;
    const p = personById(k.pid);
    if (!p || !p.active) continue;
    const cur = m.get(k.pid);
    if (!cur || CONF_RANK[k.type] < CONF_RANK[cur.type]) m.set(k.pid, k);
  }
  return m;
}
// The called people with a conflict, sorted by name: [{ p, k }]
function calledConflicts(c) {
  const called = calledSet(c);
  return [...callConflictMap(c)].filter(([pid]) => called.has(pid))
    .map(([pid, k]) => ({ p: personById(pid), k }))
    .sort((a, b) => sortName(a.p).localeCompare(sortName(b.p)));
}
// The calls a conflict touches (for the editor and the Conflicts window)
function callsHitBy(k) { return sortedCalls().filter(c => conflictHits(k, c) && calledSet(c).has(k.pid)); }
function isStrictCall(c) { return CONF_STRICT.has(c.kind); }

// Sign-in: someone arriving late who signs in by their stated time is In, not Late
function signinLateAfter(c, pid) {
  const k = callConflictMap(c).get(pid);
  if (k && k.type === 'late' && k.at > (c.start || '')) return k.at;
  return c.start;
}

// ── Words ─────────────────────────────────────────────────────────────
function confWhat(k) {
  if (k.type === 'late') return `Arriving ${fmtTime(k.at)}`;
  if (k.type === 'early') return `Leaving ${fmtTime(k.at)}`;
  if (!k.start) return 'Can’t attend';
  return k.end ? `Can’t attend ${fmtTime(k.start)}–${fmtTime(k.end)}` : `Can’t attend from ${fmtTime(k.start)}`;
}
function confText(k) { return confWhat(k) + (k.reason ? ` · ${k.reason}` : ''); }
function confDates(k) { return k.from === k.to ? fmtDateMed(k.from) : `${fmtDateMed(k.from)} – ${fmtDateMed(k.to)}`; }
function confAddedDay(k) { const d = new Date(k.added); return isNaN(d) ? '' : isoDate(d); }
function confLate(k) { return !!conf.deadline && confAddedDay(k) > conf.deadline; }
// The note written into attendance: "Conflict: doctor", "Conflict: arriving 7:30 PM · work"
function confNote(k) {
  const what = k.type === 'out' && !k.start ? '' : confWhat(k).replace(/^./, ch => ch.toLowerCase());
  const bits = [what, k.reason].filter(Boolean);
  return 'Conflict' + (bits.length ? ': ' + bits.join(' · ') : '');
}
function joinNote(note, add) { note = str(note).trim(); return note ? `${note} · ${add}` : add; }
// Takes the conflict note back off (it is always last)
function stripConfNote(note) {
  note = str(note);
  const i = note.lastIndexOf('Conflict');
  if (i === 0) return '';
  if (i > 0 && note.slice(i - 3, i) === ' · ') return note.slice(0, i - 3);
  return note;
}

// ── Saving (conflicts.json, no Save needed) ───────────────────────────
let confChain = Promise.resolve();
function persistConf() {
  if (!prodPath) { markDirty(); return; }      // first Save writes them (conflictsAfterSave)
  conf.prodId = prod.id;
  const path = prodPath, data = JSON.parse(JSON.stringify(conf));
  confChain = confChain.then(async () => {
    let r;
    try { r = await bridge.conflicts.save(path, data); } catch (err) { r = { error: cleanErr(err) }; }
    if (r && r.error) { if (!confSaveErr) toast(r.error, 'err'); confSaveErr = true; }
    else confSaveErr = false;
  });
}

// Called from app.js when a production opens (r.conflicts) or New, before signinLoad
function conflictsLoad(raw) {
  conf = normalizeConf(raw, prod.people);
  if (raw && raw.unreadable) {
    toast(`conflicts.json in the production folder was damaged. It was kept as “${raw.unreadable}”, and conflicts start again from here.`, 'err');
  }
}
// Called from app.js after a save: a first save or Save As gives the conflicts a (new) folder
function conflictsAfterSave(oldPath) { if (prodPath && prodPath !== oldPath && (conf.list.length || conf.deadline)) persistConf(); }

// After any change: save, bring today's sign-ins up to date, redraw what shows conflicts
// (A phone can add one while the SM is typing: a card being typed in only has its conflicts part redrawn)
function typingIn(el) { const a = document.activeElement; return !!(el && a && el.contains(a) && isField(a)); }
function conflictsChanged() {
  persistConf();
  conflictsApplyToday();
  if (mode === 'people') {
    const box = document.getElementById('cardConf'), p = personById(cardEl.dataset.id);
    if (typingIn(cardEl)) { if (box && p) box.outerHTML = conflictCardHtml(p); }
    else renderCard();
  }
  if (mode === 'calls') {
    renderCallList();
    const box = document.getElementById('ccConf'), c = callById(callSel);
    if (typingIn(callCardEl)) { if (box && c) box.outerHTML = callConflictsHtml(c) || '<div id="ccConf"></div>'; }
    else renderCallCard();
  }
  if (mode === 'signin' && !siNoteFor) renderSignin();
  if (confOpen()) renderConfWindow();
}

// Today's calls whose Absent rule has already run: a new conflict turns the
// rule's Absent into Excused, a removed one turns it back. The SM's own
// choices are never touched.
function conflictsApplyToday() {
  let changed = false;
  for (const c of todaysCalls()) {
    const a = callAtt(c.id);
    if (!a || !a.absentDone) continue;
    const m = callConflictMap(c);
    for (const pid of calledSet(c)) {
      const r = a.att[pid];
      if (!r) continue;
      const k = m.get(pid);
      const excuse = k && (k.type === 'out' || k.type === 'late');
      if (excuse && r.s === 'absent' && r.by === 'auto') {
        a.att[pid] = Object.assign({}, r, { s: 'excused', by: 'conflict', note: joinNote(r.note, confNote(k)) });
        changed = true;
      } else if (!excuse && r.s === 'excused' && r.by === 'conflict') {
        a.att[pid] = Object.assign({}, r, { s: 'absent', by: 'auto', note: stripConfNote(r.note) });
        changed = true;
      }
    }
  }
  if (changed) persistAttend();
}

function addConflict(k) { conf.list.push(k); conflictsChanged(); }
function removeConflict(id) { conf.list = conf.list.filter(k => k.id !== id); conflictsChanged(); }

// ── On the person card (app.js renderCard) ────────────────────────────
function conflictCardHtml(p) {
  const t = todayStr();
  const all = conflictsOf(p.id);
  const now = all.filter(k => k.to >= t);
  const past = all.length - now.length;
  const line = k => {
    const hits = callsHitBy(k);
    const strict = hits.some(isStrictCall);
    return `<button class="cf-line${strict ? ' strict' : ''}" data-act="conf-edit" data-kid="${esc(k.id)}" title="Click to change or delete">
      <span class="cf-d">${esc(confDates(k))}</span>
      <span class="cf-w">${esc(confText(k))}</span>
      <span class="cf-m">${hits.length ? `${hits.length} ${hits.length === 1 ? 'call' : 'calls'}` : 'no calls'}${confLate(k) ? ' · late' : ''}${k.via === 'phone' ? ' · phone' : ''}</span></button>`;
  };
  return `<div class="f-row top" id="cardConf"><span class="mi-label" style="padding-top:6px">Conflicts</span>
    <div class="cf-box">${now.map(line).join('')}
      ${!now.length ? `<span class="cf-none">${past ? `None coming up (${past} past)` : 'None'}</span>` : past ? `<span class="cf-none">+ ${past} past</span>` : ''}
      <button class="mi-btn cf-add" data-act="conf-add" title="A date or dates this person can't make">+ Conflict…</button></div></div>`;
}

// ── On the call card and calls list (calls.js) ────────────────────────
function callConflictsHtml(c) {
  const list = calledConflicts(c);
  if (!list.length) return '<div id="ccConf"></div>';
  const strict = isStrictCall(c);
  return `<div class="cc-conf${strict ? ' strict' : ''}" id="ccConf">
    <div class="cc-conf-h"><span class="mi-label">Conflicts</span><span class="cc-conf-n">${list.length}</span>${strict ? `<span class="cc-conf-warn">⚠ ${esc(c.kind)}</span>` : ''}</div>
    ${list.map(({ p, k }) => `<button class="cc-conf-row" data-cact="conf" data-kid="${esc(k.id)}" title="Click to change this conflict">
      <span class="cc-conf-name">${esc(fullName(p) || '(no name)')}</span><span class="cc-conf-what">${esc(confText(k))}</span>${confLate(k) ? '<span class="cf-late">late</span>' : ''}</button>`).join('')}
  </div>`;
}
function callConflictBadge(c) {
  const n = calledConflicts(c).length;
  return n ? `<span class="c-conf${isStrictCall(c) ? ' strict' : ''}" title="${n} called ${n === 1 ? 'person has a conflict' : 'people have conflicts'}">${n} conflict${n === 1 ? '' : 's'}</span>` : '';
}
// A short marker beside a name (call card rows, the Who Is Called picker)
function confMark(k, strict) {
  return k ? `<span class="cf-mark${strict ? ' strict' : ''}" title="${esc(confDates(k) + ': ' + confText(k))}">⚠ ${esc(confWhat(k))}</span>` : '';
}

// ── Conflict editor (one conflict) ────────────────────────────────────
const confEdOverlay = document.getElementById('confEdOverlay');
const confEdBody = document.getElementById('confEdBody');
let ce = null;   // { id|null, pid, from, to, type, start, end, at, reason, added, via }
function confEdOpen() { return confEdOverlay.classList.contains('open'); }

function openConflictEditor(id, pid) {
  const k = id ? confById(id) : null;
  if (id && !k) return;
  const t = todayStr();
  ce = k ? Object.assign({}, k) : { id: null, pid: pid || '', from: t, to: t, type: 'out', start: '', end: '', at: '', reason: '', added: '', via: 'sm' };
  if (!k && pid) {
    // Start on the person's next call
    const next = sortedCalls().find(c => c.date >= t && calledSet(c).has(pid));
    if (next) { ce.from = ce.to = next.date; }
  }
  renderConfEditor();
  confEdOverlay.classList.add('open');
  setTimeout(() => { const el = confEdBody.querySelector(ce.pid ? '[data-ce="from"]' : '[data-ce="pid"]'); if (el) el.focus({ preventScroll: true }); }, 0);
}
function closeConfEditor() { confEdOverlay.classList.remove('open'); confEdBody.innerHTML = ''; ce = null; }

function ceProblem() {
  if (!ce.pid || !personById(ce.pid)) return 'Choose the person.';
  if (!validDate(ce.from)) return 'Choose the date.';
  if (ce.to && !validDate(ce.to)) return 'The “through” date isn’t a date.';
  if (ce.to && ce.to < ce.from) return 'The “through” date is before the first date.';
  if (ce.to && (dateOf(ce.to) - dateOf(ce.from)) / 86400000 > CONF_SPAN_MAX_DAYS) return 'A conflict can cover a year at most.';
  if (ce.type !== 'out' && !TIME_RE.test(ce.at)) return ce.type === 'late' ? 'Give the time they will arrive.' : 'Give the time they have to leave.';
  if (ce.type === 'out' && ce.end && !ce.start) return 'Give the time the conflict starts, or clear both times for the whole day.';
  if (ce.type === 'out' && ce.start && ce.end && ce.end <= ce.start) return 'The end time is not after the start time.';
  return '';
}
function ceDraft() { return normalizeConflict(Object.assign({}, ce, { id: ce.id || 'draft', to: ce.to || ce.from })); }

// The parts that follow the fields: what's wrong, the calls it touches, Save
function ceStatusHtml() {
  const prob = ceProblem();
  const hits = prob ? [] : callsHitBy(ceDraft());
  return prob ? `<span class="cc-warn">${esc(prob)}</span>` : hits.length
    ? `<div class="mi-label">Calls it touches</div>${hits.map(c => `<div class="ce-hit${isStrictCall(c) ? ' strict' : ''}">${esc(fmtDateMed(c.date))} · ${esc(timeRange(c))} · <b>${esc(c.kind)}</b>${c.work ? ' · ' + esc(c.work) : ''}</div>`).join('')}`
    : '<span class="cf-none">No calls for this person at that time (yet). It will count for any call added later.</span>';
}
function renderCeStatus() {
  const h = document.getElementById('ceHits');
  if (h) h.innerHTML = ceStatusHtml();
  const b = confEdBody.querySelector('[data-ce-act="save"]');
  if (b) b.disabled = !!ceProblem();
}

function renderConfEditor() {
  const people = prod.people.filter(p => p.active || p.id === ce.pid).sort((a, b) => sortName(a).localeCompare(sortName(b)));
  const prob = ceProblem();
  const late = !ce.id && conf.deadline && todayStr() > conf.deadline;
  confEdBody.innerHTML = `
    <div class="modal-title">${ce.id ? 'Conflict' : 'New Conflict'}</div>
    <div class="ce-grid">
      <span class="mi-label">Person</span>
      ${ce.id ? `<div class="ce-who">${esc(fullName(personById(ce.pid)) || '(no name)')}</div>`
        : `<select class="mi-select" data-ce="pid"><option value="">Choose…</option>${people.map(p =>
            `<option value="${esc(p.id)}"${p.id === ce.pid ? ' selected' : ''}>${esc(fullName(p) || '(no name)')}${p.role ? ' · ' + esc(p.role) : ''}</option>`).join('')}</select>`}
      <span class="mi-label">Date</span>
      <div class="cc-times"><input class="mi-input" type="date" data-ce="from" value="${esc(ce.from)}"><span>through</span>
        <input class="mi-input" type="date" data-ce="to" value="${esc(ce.to && ce.to !== ce.from ? ce.to : '')}" title="For several days in a row. Leave empty for one day."></div>
      <span class="mi-label">Kind</span>
      <div class="seg ce-types">${Object.entries(CONF_TYPES).map(([v, l]) => `<button class="mi-btn seg-btn${ce.type === v ? ' on' : ''}" data-ce-type="${v}">${esc(l)}</button>`).join('')}</div>
      <span class="mi-label">Time</span>
      ${ce.type === 'out'
        ? `<div class="cc-times"><input class="mi-input" type="time" data-ce="start" value="${esc(ce.start)}" title="Leave both empty for the whole day"><span>to</span>
            <input class="mi-input" type="time" data-ce="end" value="${esc(ce.end)}" title="Empty: to the end of the day"><span class="cc-hint">empty = whole day</span></div>`
        : `<div class="cc-times"><input class="mi-input" type="time" data-ce="at" value="${esc(ce.at)}"><span class="cc-hint">${ce.type === 'late' ? 'arrives at' : 'leaves at'}</span></div>`}
      <span class="mi-label">Reason</span>
      <input class="mi-input" data-ce="reason" value="${esc(ce.reason)}" maxlength="${CONF_REASON_MAX}" placeholder="e.g. doctor, work, family trip" spellcheck="true">
    </div>
    ${ce.id ? `<div class="ce-meta">Added ${esc(new Date(ce.added).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))} ${ce.via === 'phone' ? 'from their phone' : 'by the SM'}${confLate(ce) ? ' · <b class="cf-late">late-reported</b>' : ''}</div>`
      : late ? `<div class="ce-meta"><b class="cf-late">Late-reported:</b> the conflict deadline was ${esc(fmtDateMed(conf.deadline))}.</div>` : ''}
    <div class="ce-hits mi-scroll" id="ceHits">${ceStatusHtml()}</div>
    <div class="modal-btns">
      ${ce.id ? '<button class="mi-btn mi-btn-stop" data-ce-act="delete" style="margin-right:auto">Delete</button>' : ''}
      <button class="mi-btn" data-ce-act="cancel">Cancel</button>
      <button class="mi-btn mi-btn-go" data-ce-act="save" style="padding:9px 18px"${prob ? ' disabled' : ''}>${ce.id ? 'Save' : 'Add'}</button>
    </div>`;
}

// Fields are never rebuilt while typing: only the status part follows
confEdBody.addEventListener('input', e => {
  const f = e.target.dataset && e.target.dataset.ce;
  if (!f || !ce) return;
  ce[f] = e.target.value;
  renderCeStatus();
});
confEdBody.addEventListener('click', async e => {
  if (!ce) return;
  const ty = e.target.closest('[data-ce-type]');
  if (ty) { ce.type = ty.dataset.ceType; renderConfEditor(); return; }
  const b = e.target.closest('[data-ce-act]');
  if (!b) return;
  const act = b.dataset.ceAct;
  if (act === 'cancel') { closeConfEditor(); return; }
  if (act === 'delete') {
    const k = confById(ce.id);
    const ok = await ask('Delete this conflict?', k ? `${fullName(personById(k.pid))}: ${confDates(k)} · ${confText(k)}` : '', [
      { label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
    if (!ok) return;
    const id = ce.id;
    closeConfEditor();
    removeConflict(id);
    return;
  }
  if (act === 'save') {
    const rv = confEdBody.querySelector('[data-ce="reason"]');
    if (rv) ce.reason = rv.value;
    if (ceProblem()) { renderConfEditor(); return; }
    const k = normalizeConflict(Object.assign({}, ce, { id: ce.id || uid(), to: ce.to || ce.from, added: ce.added || new Date().toISOString(), via: ce.via || 'sm' }));
    if (!k) return;
    const i = conf.list.findIndex(x => x.id === k.id);
    if (i >= 0) conf.list[i] = k; else conf.list.push(k);
    closeConfEditor();
    conflictsChanged();
    const hits = callsHitBy(k);
    toast(`Conflict ${i >= 0 ? 'saved' : 'added'}${hits.length ? ` · touches ${hits.length} ${hits.length === 1 ? 'call' : 'calls'}` : ''}${hits.some(isStrictCall) ? ' (incl. tech / show)' : ''}`, hits.some(isStrictCall) ? 'err' : 'ok');
  }
});

// ── Conflicts window (Utilities ▸ Conflicts…) ─────────────────────────
const confOverlay = document.getElementById('confOverlay');
const confBody = document.getElementById('confBody');
let cw = { who: '', past: false };      // who: '' everyone | 'g:<id>' | 'p:<id>'
function confOpen() { return confOverlay.classList.contains('open'); }
function openConfWindow(who) {
  if (who !== undefined) cw.who = who;
  if (cw.who.startsWith('g:') && !groupById(cw.who.slice(2))) cw.who = '';
  if (cw.who.startsWith('p:') && !personById(cw.who.slice(2))) cw.who = '';
  renderConfWindow();
  confOverlay.classList.add('open');
}
function closeConfWindow() { confOverlay.classList.remove('open'); confBody.innerHTML = ''; }

function confWindowList() {
  const t = todayStr();
  return confSorted(liveConflicts()).filter(k => {
    if (!cw.past && k.to < t) return false;
    if (cw.who.startsWith('p:')) return k.pid === cw.who.slice(2);
    if (cw.who.startsWith('g:')) { const p = personById(k.pid); return !!p && p.groups.includes(cw.who.slice(2)); }
    return true;
  });
}

function renderConfWindow() {
  const list = confWindowList();
  const people = prod.people.filter(p => conf.list.some(k => k.pid === p.id) || p.active).sort((a, b) => sortName(a).localeCompare(sortName(b)));
  const lateN = list.filter(confLate).length;
  confBody.innerHTML = `
    <div class="modal-title">Conflicts</div>
    <div class="modal-sub">Dates people can't make. Cast and crew can add their own from the sign-in page on their phones while sharing is on. Changes are kept at once (no Save needed).</div>
    <div class="cw-bar">
      <select class="mi-select" id="cwWho" title="Whose conflicts">
        <option value="">Everyone</option>
        ${prod.groups.length ? `<optgroup label="Group">${prod.groups.map(g => `<option value="g:${esc(g.id)}"${cw.who === 'g:' + g.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</optgroup>` : ''}
        <optgroup label="Person">${people.map(p => `<option value="p:${esc(p.id)}"${cw.who === 'p:' + p.id ? ' selected' : ''}>${esc(fullName(p) || '(no name)')}</option>`).join('')}</optgroup>
      </select>
      <label class="f-check"><input type="checkbox" id="cwPast"${cw.past ? ' checked' : ''}> Show past</label>
      <div class="tb-fill"></div>
      <label class="tb-field" title="Conflicts added after this date are marked late-reported. They still count."><span class="mi-label">Deadline</span>
        <input class="mi-input" type="date" id="cwDeadline" value="${esc(conf.deadline)}"></label>
      ${conf.deadline ? '<button class="mi-btn cw-small" id="cwNoDeadline" title="No deadline">Clear</button>' : ''}
    </div>
    <div class="cw-table mi-scroll">${list.length ? `<table class="cw-t"><thead><tr><th>Dates</th><th>Person</th><th>Conflict</th><th>Calls</th><th>Added</th></tr></thead><tbody>
      ${list.map(k => {
        const p = personById(k.pid);
        const hits = callsHitBy(k);
        const strict = hits.filter(isStrictCall);
        return `<tr data-kid="${esc(k.id)}" class="${p && !p.active ? 'inactive' : ''}">
          <td class="cw-d">${esc(confDates(k))}</td>
          <td>${esc(fullName(p) || '(no name)')}${p && !p.active ? ' <span class="p-left">inactive</span>' : ''}</td>
          <td>${esc(confWhat(k))}${k.reason ? `<div class="cw-r">${esc(k.reason)}</div>` : ''}</td>
          <td class="${strict.length ? 'cw-strict' : ''}">${hits.length}${strict.length ? ` <span title="${esc(strict.map(c => c.kind + ' ' + fmtDateMed(c.date)).join(', '))}">⚠ ${esc([...new Set(strict.map(c => c.kind))].join(', '))}</span>` : ''}</td>
          <td class="cw-a">${esc(fmtDateMed(confAddedDay(k) || todayStr()))}${k.via === 'phone' ? ' · phone' : ''}${confLate(k) ? ' <span class="cf-late">late</span>' : ''}</td>
        </tr>`;
      }).join('')}</tbody></table>` : `<div class="p-empty">No ${cw.past ? '' : 'upcoming '}conflicts${cw.who ? ' here' : ''}.</div>`}</div>
    <div class="im-note">${list.length} ${list.length === 1 ? 'conflict' : 'conflicts'}${lateN ? ` · ${lateN} late-reported` : ''}. Click one to change it. Print a list with Utilities ▸ Print &amp; PDF ▸ Conflicts.</div>
    <div class="modal-btns">
      <button class="mi-btn" id="cwCsv" title="Conflicts.csv in the production's reports folder"${conf.list.length ? '' : ' disabled'}>Export CSV</button>
      <div class="tb-fill"></div>
      <button class="mi-btn mi-btn-go" id="cwAdd">+ Conflict</button>
      <button class="mi-btn" id="cwClose">Close</button>
    </div>`;
}

confBody.addEventListener('change', e => {
  const id = e.target.id;
  if (id === 'cwWho') { cw.who = e.target.value; renderConfWindow(); }
  else if (id === 'cwPast') { cw.past = e.target.checked; renderConfWindow(); }
  else if (id === 'cwDeadline') {
    conf.deadline = validDate(e.target.value) ? e.target.value : '';
    persistConf();
    renderConfWindow();
  }
});
confBody.addEventListener('click', e => {
  const id = e.target.id;
  if (id === 'cwClose') { closeConfWindow(); return; }
  if (id === 'cwAdd') { openConflictEditor(null, cw.who.startsWith('p:') ? cw.who.slice(2) : ''); return; }
  if (id === 'cwNoDeadline') { conf.deadline = ''; persistConf(); renderConfWindow(); return; }
  if (id === 'cwCsv') { exportConflictsCsv(); return; }
  const row = e.target.closest('tr[data-kid]');
  if (row) openConflictEditor(row.dataset.kid);
});

// Keys while a conflicts window is open (app.js keydown): true = handled
function conflictsKeydown(e) {
  if (confEdOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); closeConfEditor(); }
    else if (e.key === 'Enter' && e.target.tagName === 'INPUT' && !ceProblem()) { e.preventDefault(); const b = confEdBody.querySelector('[data-ce-act="save"]'); if (b) b.click(); }
    return true;
  }
  if (confOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); closeConfWindow(); }
    return true;
  }
  return false;
}

// ── Conflicts.csv ─────────────────────────────────────────────────────
function conflictsCsv(list) {
  const head = ['Last name', 'First name', 'From', 'Through', 'Conflict', 'Starts', 'Ends', 'Reason', 'Calls touched', 'Added', 'Added by', 'Late-reported'];
  const lines = [head.map(csvCell).join(',')];
  for (const k of list) {
    const p = personById(k.pid) || {};
    lines.push([p.last, p.first, k.from, k.to, CONF_TYPES[k.type],
      k.type === 'out' ? k.start : k.type === 'late' ? k.at : '', k.type === 'out' ? k.end : k.type === 'early' ? k.at : '',
      k.reason, callsHitBy(k).length, confAddedDay(k), k.via === 'phone' ? 'phone' : 'SM', confLate(k) ? 'yes' : ''].map(csvCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
async function exportConflictsCsv() {
  const list = confSorted(liveConflicts());
  if (!list.length) { toast('No conflicts to export yet.'); return; }
  if (!(await needSaved('The CSV file'))) return;
  let r;
  try { r = await bridge.reports.saveText(conflictsCsv(list), prodPath, 'Conflicts.csv'); } catch (err) { r = { error: cleanErr(err) }; }
  if (r.error) { toast(r.error, 'err'); return; }
  afterSaved(r.path);
}

// ── Printouts (Print & PDF, from the Calls view) ──────────────────────
// Dates come from the same choice as the schedule (cpr.range); cpr.confBy = 'date' | 'person'
function confPrintList() {
  const s = scheduleSpan();
  return confSorted(liveConflicts()).filter(k => k.to >= s.from && k.from <= s.to);
}
function confPrintOptionsHtml() {
  return callsPrintOptionsHtml('schedule') + `<div class="pr-row"><span class="mi-label">Arrange</span>
    <div class="pr-lay"><label class="f-check"><input type="radio" name="cprConfBy" value="date"${cpr.confBy !== 'person' ? ' checked' : ''}> By date</label>
    <label class="f-check"><input type="radio" name="cprConfBy" value="person"${cpr.confBy === 'person' ? ' checked' : ''}> By person</label></div></div>`;
}
function confPrintChange(e) {
  if (e.target.name === 'cprConfBy') { cpr.confBy = e.target.value === 'person' ? 'person' : 'date'; return true; }
  return false;
}
function confPrintDoc() {
  const list = confPrintList();
  const s = scheduleSpan();
  const pname = prod.name || 'Untitled Production';
  const printed = new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const callsCell = k => {
    const hits = callsHitBy(k);
    return hits.length ? hits.map(c => `${esc(fmtDateMed(c.date))} ${esc(c.kind)}`).join('<br>') : '<span class="small">none</span>';
  };
  const row = (k, first, label) => `<tr${first ? ' class="first"' : ''}><td class="d">${label}</td>
    <td>${esc(confWhat(k))}${confLate(k) ? ' <span class="small">(late-reported)</span>' : ''}</td><td>${esc(k.reason)}</td><td class="small">${callsCell(k)}</td></tr>`;
  let rows = '';
  if (cpr.confBy === 'person') {
    const byP = new Map();
    list.forEach(k => { if (!byP.has(k.pid)) byP.set(k.pid, []); byP.get(k.pid).push(k); });
    const pids = [...byP.keys()].sort((a, b) => sortName(personById(a)).localeCompare(sortName(personById(b))));
    rows = pids.map(pid => {
      const p = personById(pid);
      return `<tr class="first"><td colspan="4" class="name" style="padding-top:8px">${esc(fullName(p))}${p.role ? ` <span class="small">${esc(p.role)}</span>` : ''}</td></tr>` +
        byP.get(pid).map(k => row(k, false, esc(confDates(k)))).join('');
    }).join('');
    rows = `<table class="sched"><thead><tr><th>Dates</th><th>Conflict</th><th>Reason</th><th>Calls touched</th></tr></thead><tbody>${rows}</tbody></table>`;
  } else {
    let last = '';
    rows = list.map(k => {
      const first = k.from !== last; last = k.from;
      return `<tr${first ? ' class="first"' : ''}><td class="d">${first ? esc(fmtDateMed(k.from)) : ''}${k.to !== k.from ? `<div class="small">through ${esc(fmtDateMed(k.to))}</div>` : ''}</td>
        <td class="name" style="font-size:10pt">${esc(fullName(personById(k.pid)))}</td>
        <td>${esc(confWhat(k))}${confLate(k) ? ' <span class="small">(late-reported)</span>' : ''}</td><td>${esc(k.reason)}</td><td class="small">${callsCell(k)}</td></tr>`;
    }).join('');
    rows = `<table class="sched"><thead><tr><th>Date</th><th>Name</th><th>Conflict</th><th>Reason</th><th>Calls touched</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  return printPage(`${pname} · Conflicts`, `${s.label || 'Conflicts'} · ${list.length} ${list.length === 1 ? 'conflict' : 'conflicts'}${conf.deadline ? ` · deadline ${fmtDateMed(conf.deadline)}` : ''}`,
    CALL_PRINT_CSS + rows, printed);
}
function confPrintFileName(ext) { return `Conflicts ${scheduleSpan().file}${cpr.confBy === 'person' ? ' by person' : ''}.${ext}`; }

// On the call sheet: one line per call
function callSheetConflictsHtml(c) {
  const list = calledConflicts(c);
  return list.length ? `<div class="call-meta"><b>Conflicts</b>${list.map(({ p, k }) => `${esc(fullName(p))} (${esc(confText(k))})`).join('; ')}</div>` : '';
}

// ── Phones: My Conflicts (signin-main.js passes these requests here) ──
function confPhoneList(p) {
  const t = todayStr();
  const last = addDays(t, CONF_PHONE_CALL_DAYS);
  const calls = sortedCalls().filter(c => c.date >= t && c.date <= last && calledSet(c).has(p.id)).slice(0, 60);
  const m = new Map(calls.map(c => [c.id, callConflictMap(c).get(p.id)]));
  return {
    ok: true, name: displayName(p) || fullName(p),
    deadline: conf.deadline ? fmtDateMed(conf.deadline) : '',
    late: !!conf.deadline && t > conf.deadline,
    items: conflictsOf(p.id).filter(k => k.to >= t).map(k => ({
      id: k.id, dates: confDates(k), what: confWhat(k), reason: k.reason,
      canDelete: k.via === 'phone' && k.from >= t
    })),
    calls: calls.map(c => {
      const k = m.get(c.id);
      return { date: c.date, start: c.start, end: c.end, label: `${fmtDateMed(c.date)} · ${timeRange(c)}`, kind: c.kind, work: c.work, conf: k ? confWhat(k) : '' };
    })
  };
}

function conflictsPhone(req) {
  if (!prodPath) return { ok: false, err: 'notready', msg: 'MiKast isn’t ready. Ask the stage manager.' };
  const w = siWho(req);                       // signin.js: by number, or by name (2026-12-05)
  if (w.none) return { ok: false, err: 'unknown', msg: w.none };
  if (w.many) return { ok: false, err: 'many', msg: 'More than one person has that name. Tap Next and choose yours.' };
  const p = w.p;
  const t = todayStr();
  const act = req.act;
  if (act === 'add') {
    const d = req.data && typeof req.data === 'object' ? req.data : {};
    if (conf.list.filter(k => k.pid === p.id && k.via === 'phone').length >= CONF_PER_PERSON_MAX) {
      return { ok: false, err: 'full', msg: 'That’s a lot of conflicts. Talk to the stage manager about the rest.' };
    }
    const k = normalizeConflict({ id: uid(), pid: p.id, from: d.from, to: d.to || d.from, type: d.type, start: d.start, end: d.end, at: d.at,
      reason: d.reason, added: new Date().toISOString(), via: 'phone' });
    if (!k) return { ok: false, err: 'bad', msg: 'Choose the date.' };
    if (k.from < t) return { ok: false, err: 'bad', msg: 'That date has already passed.' };
    if ((dateOf(k.to) - dateOf(k.from)) / 86400000 > CONF_SPAN_MAX_DAYS) return { ok: false, err: 'bad', msg: 'A conflict can cover a year at most.' };
    if (d.type !== 'out' && k.type === 'out' && (d.type === 'late' || d.type === 'early')) return { ok: false, err: 'bad', msg: d.type === 'late' ? 'Give the time you will arrive.' : 'Give the time you have to leave.' };
    if (k.type === 'out' && str(d.end) && !k.end && k.start) return { ok: false, err: 'bad', msg: 'The end time is not after the start time.' };
    addConflict(k);
    const hits = callsHitBy(k);
    toast(`${fullName(p) || displayName(p)} added a conflict: ${confDates(k)} · ${confText(k)}${hits.length ? ` (${hits.length} ${hits.length === 1 ? 'call' : 'calls'})` : ''}`, hits.some(isStrictCall) ? 'err' : '');
    return Object.assign(confPhoneList(p), { msg: 'Conflict added. The stage manager can see it.' });
  }
  if (act === 'delete') {
    const k = confById(str(req.cid));               // the conflict's id (req.id is the request's: signin-main.js)
    if (!k || k.pid !== p.id) return Object.assign(confPhoneList(p), { msg: 'That conflict is already gone.' });
    if (k.via !== 'phone' || k.from < t) return Object.assign(confPhoneList(p), { ok: false, err: 'bad', msg: 'Ask the stage manager to change this one.' });
    removeConflict(k.id);
    toast(`${fullName(p) || displayName(p)} took back a conflict: ${confDates(k)}`);
    return Object.assign(confPhoneList(p), { msg: 'Conflict taken off.' });
  }
  return confPhoneList(p);
}

