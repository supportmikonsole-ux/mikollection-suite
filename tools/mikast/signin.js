'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKast: Sign-in (Phase 3, MiKast_Phase3_Plan.md)
   - The Sign-in view: the people called on a call, with In / Late /
     Absent / Excused and a note each; counts; missing people float to the
     top once the call time has passed
   - Sharing sign-in on the network (signin-main.js): phones scan the QR
     code on the call board, the stage-door kiosk opens /kiosk. Both type a
     personal sign-in number: MiKast's random 5 digits, or the school's own
     4 to 10 (2026-12-01); or, signing in by name (2026-12-05), their first
     name and last initial. Every request comes here to be answered.
   - The Absent rule: at the call's Absent time (showtime − 30 min, else
     start − 15 min) anyone still expected is marked Absent, with a warning
   - attendance.json in the production folder, written at once (no Save)
   - The Sign-in Screen (2026-12-23): the kiosk page in a full-screen window
     on this computer, for places where Windows won't allow sharing. It needs
     no network. Its PIN is optional and off until one is set (Mike)
   - Help with sharing (2026-12-23): a note before Windows asks for permission
     and what to check while nothing has connected, until the first phone or
     tablet connects on this computer; and a sheet for the IT department
   - Printing: the sign-in poster, attendance, and the attendance grid
     (2026-12-01: a roll book, laid out by attend-grid.js, shared with MiStage)
   Loaded after calls.js; uses app.js and calls.js globals.
   ════════════════════════════════════════════════════════════════════ */

const OPEN_BEFORE_MIN = 60;        // sign-in opens 60 minutes before the call time (Mike, 2026-10-19)
const OPEN_AFTER_MIN  = 4 * 60;    // a call with no end time stays open this long after its start
const SI_STATES = ['in', 'late', 'absent', 'excused'];
const SI_LABEL  = { in: 'In', late: 'Late', absent: 'Absent', excused: 'Excused', extra: 'Signed in', expected: 'Not in yet' };
const BY_LABEL  = { phone: 'phone', kiosk: 'kiosk', sm: 'SM', auto: 'Absent rule', conflict: 'conflict' };

let attend = blankAttend();
let share = { sharing: false, port: 0, addresses: [], reached: false, screen: false, program: '', ports: '8100-8104' };
let siDate = '';            // the date shown in the Sign-in view
let siCallId = null;        // the call shown
let siNoteFor = '';         // pid whose note is being typed (no re-render under the cursor)
let attendSaveErr = false;

function blankAttend() { return { format: 'mikast-attendance', version: 1, prodId: '', calls: {} }; }

// ── Attendance data ───────────────────────────────────────────────────
// attend.calls[callId] = { absentDone, att: { [pid]: { s, at, by, note } } }
// s: in | late | absent | excused | extra (signed in, not called) | '' (expected, with a note)
function normalizeAttend(raw) {
  const out = blankAttend();
  if (!raw || typeof raw !== 'object' || !raw.calls || typeof raw.calls !== 'object') return out;
  out.prodId = str(raw.prodId);
  for (const [cid, ac] of Object.entries(raw.calls)) {
    if (!ac || typeof ac !== 'object') continue;
    const a = { absentDone: !!ac.absentDone, att: {} };
    for (const [pid, r] of Object.entries(ac.att || {})) {
      if (!r || typeof r !== 'object') continue;
      const s = [...SI_STATES, 'extra', ''].includes(r.s) ? r.s : '';
      const rec = { s, at: str(r.at), by: BY_LABEL[r.by] ? r.by : 'sm', note: str(r.note) };
      if (rec.s || rec.note) a.att[pid] = rec;
    }
    out.calls[cid] = a;
  }
  return out;
}

function callAtt(cid, make) {
  let a = attend.calls[cid];
  if (!a && make) a = attend.calls[cid] = { absentDone: false, att: {} };
  return a || null;
}
function recOf(cid, pid) { const a = callAtt(cid); return a ? a.att[pid] || null : null; }
function stateOf(cid, pid) { const r = recOf(cid, pid); return r && r.s ? r.s : 'expected'; }

// Writes attendance.json at once (no Save needed)
let persistChain = Promise.resolve();
function persistAttend() {
  if (!prodPath) return;
  attend.prodId = prod.id;
  const path = prodPath, data = JSON.parse(JSON.stringify(attend));
  persistChain = persistChain.then(async () => {
    let r;
    try { r = await bridge.signin.saveAttendance(path, data); } catch (err) { r = { error: cleanErr(err) }; }
    if (r && r.error) { if (!attendSaveErr) toast(r.error, 'err'); attendSaveErr = true; }
    else attendSaveErr = false;
  });
}

function setRec(cid, pid, patch) {
  const a = callAtt(cid, true);
  const rec = Object.assign({ s: '', at: '', by: 'sm', note: '' }, a.att[pid] || {}, patch);
  if (!rec.s && !rec.note) delete a.att[pid]; else a.att[pid] = rec;
  persistAttend();
}

// Called from app.js when a production opens (r.attendance) or New
function signinLoad(raw) {
  pushNumRule();                        // app.js: the sign-in server checks numbers by this production's rule
  attend = normalizeAttend(raw);
  siCallId = null; siDate = ''; siNoteFor = '';
  if (raw && raw.unreadable) {
    toast(`attendance.json in the production folder was damaged. It was kept as “${raw.unreadable}”, and sign-ins start again from here.`, 'err');
  }
  runAbsentRule();
}
// Called from app.js after a save: a first save or Save As gives the sign-ins a (new) folder
function signinAfterSave(oldPath) { if (prodPath && prodPath !== oldPath && Object.keys(attend.calls).length) persistAttend(); }

// ── Times ─────────────────────────────────────────────────────────────
function nowMin() { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); }
function nowIso() { return new Date().toISOString(); }
function hmOfIso(iso) { const d = new Date(iso); return isNaN(d) ? '' : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
function callWindow(c) {
  if (!TIME_RE.test(c.start)) return null;
  const s = toMin(c.start);
  const end = TIME_RE.test(c.end) && toMin(c.end) > s ? toMin(c.end) : Math.min(s + OPEN_AFTER_MIN, 24 * 60 - 1);
  return { open: Math.max(0, s - OPEN_BEFORE_MIN), close: end };
}
function todaysCalls() { const t = todayStr(); return sortedCalls().filter(c => c.date === t); }
function openCallsNow() {
  const n = nowMin();
  return todaysCalls().filter(c => { const w = callWindow(c); return w && n >= w.open && n <= w.close; });
}
// The call shown first: the one open now, else the next one today, else the last one today
function currentCall() {
  const open = openCallsNow();
  if (open.length) return open[0];
  const n = nowMin(), list = todaysCalls();
  return list.find(c => { const w = callWindow(c); return w && w.open > n; }) || list[list.length - 1] || null;
}

// ── Requests from phones and the kiosk ────────────────────────────────
function personByNumber(n) { return prod.people.find(p => p.active && p.number === n) || null; }
// Who a phone or the kiosk means (2026-12-05). req.number is the number typed,
// or, signing in by name, the name typed; req.pick is the person's id once
// they have chosen from a list (or the phone remembered them).
//   { p }               one person
//   { many: [people] }  by name, several match and none is picked yet
//   { none: msg }       no one
function siWho(req) {
  const typed = String(req && req.number || '');
  if (curSignBy() !== 'name') {
    const p = personByNumber(typed);
    return p ? { p } : { none: 'Number not found. Check it with the stage manager.' };
  }
  const list = nameMatches(typed, prod.people);
  const pick = String(req && req.pick || '');
  if (pick) {
    const p = list.find(o => o.id === pick);
    return p ? { p } : { none: 'Name not found. Type your first name and the first letter of your last name.' };
  }
  if (list.length === 1) return { p: list[0] };
  if (list.length > 1) return { many: list };
  return { none: 'Name not found. Type your first name and the first letter of your last name, or ask the stage manager.' };
}
// The names a phone lists when several people match: the sign-in name; the full name when two
// would look the same; and the section too when even the full names are the same
function siPickList(list) {
  const shown = p => displayName(p) || fullName(p);
  const full = p => fullName(p) || shown(p);
  return list.map(p => {
    let name = list.some(o => o !== p && shown(o) === shown(p)) ? full(p) : shown(p);
    if (p.section && list.some(o => o !== p && full(o) === full(p))) name += ` (${p.section})`;
    return { pick: p.id, name };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
function callLine(c) { return `${c.kind} · ${fmtTime(c.start)}${c.show ? ` · curtain ${fmtTime(c.show)}` : ''}`; }

function siInfo() {
  // numLen: how many digits the page lets people type (School numbers: 4 to 10)
  const r = numRule(curNumMode());
  const numLen = curSignBy() === 'name' ? { min: NAME_SIGNIN.min, max: NAME_SIGNIN.max, name: true } : { min: r.min, max: r.max, school: r.mode === 'school' };
  if (!prodPath) return { ok: true, prod: '', line: 'MiKast isn’t ready. Ask the stage manager.', numLen };
  const open = openCallsNow();
  const list = todaysCalls();
  let line;
  if (open.length) line = 'Now: ' + open.map(callLine).join(' / ');
  else if (!list.length) line = 'No calls today.';
  else {
    const n = nowMin();
    const next = list.find(c => { const w = callWindow(c); return w && w.open > n; });
    line = next ? `Sign-in opens at ${fmtTime(fromMin(callWindow(next).open))} for ${callLine(next)}` : 'Today’s calls have ended.';
  }
  return { ok: true, prod: prod.name || '', line, numLen };
}

// Which call a sign-in counts for: the first open call this person is called on, else the first open call
function siTarget(p) {
  const open = openCallsNow();
  if (!open.length) return null;
  const called = open.find(c => calledSet(c).has(p.id));
  return { call: called || open[0], called: !!called };
}

// Nothing open now: "Sign-in opens at 6:00 PM for…", "No calls today.", "Today's calls have ended."
function closedMsg() {
  const line = siInfo().line;
  return { ok: false, err: 'closed', msg: line.startsWith('Now:') ? 'Sign-in isn’t open right now.' : line };
}

function siCheck(req) {
  if (!prodPath) return { ok: false, err: 'notready', msg: 'MiKast isn’t ready. Ask the stage manager.' };
  const w = siWho(req);
  if (w.none) return { ok: false, err: 'unknown', msg: w.none };
  if (w.many) return { ok: true, many: siPickList(w.many) };
  const p = w.p;
  const t = siTarget(p);
  if (!t) return closedMsg();
  const r = recOf(t.call.id, p.id);
  let warn = '';
  if (r && ['in', 'late', 'extra'].includes(r.s)) warn = `Already signed in at ${fmtTime(hmOfIso(r.at))}`;
  else if (!t.called) warn = 'You’re not called right now. Signing in tells the stage manager you’re here.';
  return { ok: true, name: displayName(p) || fullName(p), warn, pick: curSignBy() === 'name' ? p.id : '' };
}

function siSignIn(req) {
  const chk = siCheck(req);
  if (!chk.ok) return chk;
  if (chk.many) return { ok: false, err: 'many', msg: 'More than one person has that name. Tap Next and choose yours.' };
  const p = siWho(req).p;
  const via = req.via;
  const { call: c, called } = siTarget(p);
  const name = displayName(p) || fullName(p);
  const r = recOf(c.id, p.id);
  if (r && ['in', 'late', 'extra'].includes(r.s)) return { ok: true, status: 'already', name, msg: `Already signed in at ${fmtTime(hmOfIso(r.at))}` };
  const at = nowIso(), hm = hmOfIso(at);
  // Late = signed in after the call time, no grace period (scope §9.10).
  // Someone with an Arriving late conflict is In up to the time they gave (conflicts.js).
  const limit = typeof signinLateAfter === 'function' ? signinLateAfter(c, p.id) : c.start;
  const s = !called ? 'extra' : hm > limit ? 'late' : 'in';
  setRec(c.id, p.id, { s, at, by: via === 'kiosk' ? 'kiosk' : 'phone' });
  const shown = mode === 'signin' && siCallId === c.id;
  toast(`${fullName(p) || name} signed in${s === 'late' ? ' late' : ''} · ${fmtTime(hm)}${s === 'extra' ? ' (not called)' : ''}`, s === 'in' ? 'ok' : '');
  if (shown) renderSignin(); else if (mode === 'calls') renderCallCard();
  return {
    ok: true, status: s, name,
    msg: s === 'late' ? `Signed in late at ${fmtTime(hm)}` : s === 'extra' ? `Signed in at ${fmtTime(hm)}. You’re not called right now; the stage manager can see you’re here.` : `Signed in at ${fmtTime(hm)}`
  };
}

bridge.signin.onRequest(req => {
  let r;
  try {
    if (!req || typeof req !== 'object') return;
    if (req.kind === 'info') r = siInfo();
    else if (req.kind === 'check') r = siCheck(req);
    else if (req.kind === 'signin') r = siSignIn(req);
    else if (req.kind === 'conflicts') r = conflictsPhone(req);          // conflicts.js: My Conflicts on a phone
    else r = { ok: false, err: 'bad', msg: 'Unknown request.' };
  } catch (err) {
    console.error('[signin]', err);
    r = { ok: false, err: 'notready', msg: 'Something went wrong in MiKast. Sign in with the stage manager.' };
  }
  bridge.signin.reply(req.id, r);
});

// ── A call's date or times changed (calls.js touchCall) ───────────────
// Mike, 2026-10-20: a call moved from 10:00 to 10:30 after the Absent rule
// had run. Sign-ins follow the new times:
// - People the rule marked Absent go back to "not in yet" when the new Absent
//   time is still to come; the rule then runs again at the new time.
// - Phone and kiosk sign-ins are In or Late again against the new call time.
// What the SM set by hand is never changed.
function signinCallChanged(c) {
  const a = callAtt(c.id);
  if (!a) return;
  let changed = false;
  const rule = absentRule(c);
  const now = new Date();
  const nowKey = `${todayStr()} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  const ruleStillToCome = rule.at && `${c.date} ${rule.at}` > nowKey;
  if (a.absentDone && (ruleStillToCome || !rule.at)) {
    for (const [pid, r] of Object.entries(a.att)) {
      // The rule's Absent, and the Excused it gave for a conflict, go back to "not in yet"
      const conflictMark = r.s === 'excused' && r.by === 'conflict';
      if ((r.s === 'absent' && r.by === 'auto') || conflictMark) {
        const note = conflictMark && typeof stripConfNote === 'function' ? stripConfNote(r.note) : r.note;
        if (note) a.att[pid] = Object.assign({}, r, { s: '', at: '', note }); else delete a.att[pid];
        changed = true;
      }
    }
    a.absentDone = false;
    changed = true;
  }
  if (TIME_RE.test(c.start)) {
    for (const [pid, r] of Object.entries(a.att)) {
      if ((r.by === 'phone' || r.by === 'kiosk') && (r.s === 'in' || r.s === 'late') && r.at) {
        const limit = typeof signinLateAfter === 'function' ? signinLateAfter(c, pid) : c.start;
        const s = hmOfIso(r.at) > limit ? 'late' : 'in';
        if (s !== r.s) { r.s = s; changed = true; }
      }
    }
  }
  if (!changed) return;
  persistAttend();
  if (mode === 'signin') renderSignin();
  toast('Sign-ins checked against the new call time', 'ok');
}

// ── The Absent rule ───────────────────────────────────────────────────
// Today's calls only, from the Absent time until the call ends. Runs once per
// call (absentDone), also when MiKast is opened after the Absent time while the
// call is still on. A call that has already ended (MiKast wasn't running
// during it) and past days are never marked.
let absentQueue = [];     // [{ call, people[] }] waiting to be shown
function runAbsentRule() {
  if (!prodPath) return;
  const now = `${pad2(new Date().getHours())}:${pad2(new Date().getMinutes())}`;
  for (const c of todaysCalls()) {
    const rule = absentRule(c);
    const a = callAtt(c.id);
    const w = callWindow(c);
    if (!rule.at || now < rule.at || (a && a.absentDone) || (w && toMin(now) > w.close)) continue;
    const at = nowIso();
    const expected = calledPeople(c).filter(p => stateOf(c.id, p.id) === 'expected');
    const ac = callAtt(c.id, true);
    // A Can't attend or Arriving late conflict: Excused with the conflict as the note,
    // not Absent (conflicts.js; MiKallbook shows it as "Excused: Jane Q. (Conflict: doctor)")
    const cmap = typeof callConflictMap === 'function' ? callConflictMap(c) : new Map();
    const marked = [], excused = [];
    expected.forEach(p => {
      const k = cmap.get(p.id);
      if (k && (k.type === 'out' || k.type === 'late')) {
        excused.push({ p, k });
        const prev = ac.att[p.id] || {};
        ac.att[p.id] = Object.assign({ note: '' }, prev, { s: 'excused', at, by: 'conflict', note: joinNote(prev.note, confNote(k)) });
      } else {
        ac.att[p.id] = Object.assign({ note: '' }, ac.att[p.id] || {}, { s: 'absent', at, by: 'auto' });
        marked.push(p);
      }
    });
    ac.absentDone = true;
    persistAttend();
    if (marked.length) absentQueue.push({ call: c, people: marked, excused, why: rule.why });
  }
  if (absentQueue.length) showAbsentWarning();
}

const absentOverlay = document.getElementById('absentOverlay');
const absentBody = document.getElementById('absentBody');
function absentOpen() { return absentOverlay.classList.contains('open'); }
function showAbsentWarning() {
  const items = absentQueue;
  if (!items.length) return;
  absentBody.innerHTML = `
    <div class="modal-msg">Not signed in: marked Absent</div>
    ${items.map(x => `<div class="ab-call">${esc(fmtDateMed(x.call.date))} · ${esc(x.call.kind)} · ${esc(timeRange(x.call))} <span>(${esc(x.why)})</span></div>
      <div class="ab-names">${x.people.map(p => esc(fullName(p) || '(no name)')).join('<br>')}</div>
      ${x.excused && x.excused.length ? `<div class="ab-exc">Excused for a conflict: ${x.excused.map(({ p, k }) => `${esc(fullName(p) || '(no name)')} <span>(${esc(confWhat(k))}${k.reason ? ' · ' + esc(k.reason) : ''})</span>`).join(', ')}</div>` : ''}`).join('')}
    <div class="modal-detail">Signing in now marks them Late. You can change anyone on the Sign-in screen and add a note.</div>
    <div class="modal-btns"><button class="mi-btn" data-ab="ok">OK</button><button class="mi-btn mi-btn-go" data-ab="go" style="padding:9px 18px">Open Sign-in</button></div>`;
  absentOverlay.classList.add('open');
  document.getElementById('btnModeSignin').classList.add('alert');
  chime();
}
function closeAbsent(go) {
  const first = absentQueue[0];
  absentQueue = [];
  absentOverlay.classList.remove('open');
  if (go && first) { siDate = first.call.date; siCallId = first.call.id; setMode('signin'); }
  else if (mode === 'signin') renderSignin();
}
absentBody.addEventListener('click', e => { const b = e.target.closest('[data-ab]'); if (b) closeAbsent(b.dataset.ab === 'go'); });

// Two short tones (no sound file needed)
function chime() {
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    [[880, 0], [660, 0.22]].forEach(([f, t]) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ac.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t + 0.2);
      o.connect(g); g.connect(ac.destination);
      o.start(ac.currentTime + t); o.stop(ac.currentTime + t + 0.22);
    });
    setTimeout(() => { try { ac.close(); } catch (_) {} }, 1000);
  } catch (_) {}
}

// ── Sign-in view ──────────────────────────────────────────────────────
const siBody = document.getElementById('siBody');
const siDateEl = document.getElementById('siDate');
const siCallEl = document.getElementById('siCall');

function callsOn(date) { return sortedCalls().filter(c => c.date === date); }

function pickSiCall() {
  if (!validDate(siDate)) siDate = todayStr();
  let list = callsOn(siDate);
  if (!list.some(c => c.id === siCallId)) {
    const cur = siDate === todayStr() ? currentCall() : null;
    siCallId = cur ? cur.id : (list[0] ? list[0].id : null);
  }
  return callById(siCallId);
}

function siCounts(c, people) {
  const n = { in: 0, late: 0, excused: 0, absent: 0, expected: 0 };
  people.forEach(p => { n[stateOf(c.id, p.id)]++; });
  return n;
}

function renderShareStatus() {
  const b = document.getElementById('btnShare');
  const st = document.getElementById('shareStatus');
  b.textContent = share.sharing ? 'Stop Sharing' : 'Start Sharing';
  b.classList.toggle('mi-btn-go', !share.sharing);
  b.classList.toggle('mi-btn-stop', share.sharing);
  document.getElementById('btnQr').disabled = !share.sharing;
  document.getElementById('btnScreen').textContent = share.screen ? 'Close Sign-in Screen' : 'Sign-in Screen…';
  const a = share.addresses && share.addresses[0];
  st.innerHTML = share.sharing
    ? (a ? `<span class="mi-dot"></span>Sharing · ${esc(a.address)}:${share.port}` : '<span class="mi-dot"></span>Sharing · no network')
    : '<span class="mi-dot"></span>Not sharing';
  st.className = 'mi-status ' + (share.sharing ? (a ? 'ok' : 'warn') : '');
}

function renderSignin() {
  if (siNoteFor) return;                       // a note is being typed: don't rebuild under the cursor
  renderShareStatus();
  document.getElementById('btnModeSignin').classList.toggle('alert', absentOpen());
  const c = pickSiCall();
  siDateEl.value = siDate;
  const list = callsOn(siDate);
  siCallEl.innerHTML = list.length ? list.map(x => `<option value="${esc(x.id)}"${x.id === siCallId ? ' selected' : ''}>${esc(x.kind)} · ${esc(timeRange(x))}</option>`).join('')
    : '<option value="">No calls this day</option>';
  siCallEl.disabled = !list.length;
  const countsEl = document.getElementById('siCounts');

  if (!prodPath) {
    countsEl.textContent = '';
    siBody.innerHTML = `<div class="p-empty">Save the production first: sign-ins are kept in its folder.<div><button class="mi-btn mi-btn-go" data-si="save">Save…</button></div></div>`;
    return;
  }
  if (!c) {
    countsEl.textContent = '';
    siBody.innerHTML = `<div class="p-empty">No calls on ${esc(fmtDateLong(siDate))}.<br>Add calls in the <b>Calls</b> view, or pick another date.</div>`;
    return;
  }
  const people = calledPeople(c);
  const called = new Set(people.map(p => p.id));
  const n = siCounts(c, people);
  const extras = Object.keys((callAtt(c.id) || { att: {} }).att)
    .filter(pid => !called.has(pid) && ['in', 'late', 'extra'].includes(stateOf(c.id, pid)))
    .map(personById).filter(Boolean);
  countsEl.innerHTML = `<b>${n.in}</b> of ${people.length} in · <b>${n.late}</b> late · ${n.excused} excused · ${n.absent} absent · ${n.expected} not in yet${extras.length ? ` · +${extras.length} not called` : ''}`;

  // Once the call time has passed, the people still missing float to the top
  const t = todayStr();
  const started = c.date < t || (c.date === t && nowMin() >= toMin(c.start || '00:00'));
  const rank = { expected: 0, absent: 1, late: 2, in: 3, excused: 4 };
  const byName = (a, b) => sortName(a).localeCompare(sortName(b));
  const ordered = started ? [...people].sort((a, b) => (rank[stateOf(c.id, a.id)] - rank[stateOf(c.id, b.id)]) || byName(a, b)) : people;

  const rule = absentRule(c), w = callWindow(c), ac = callAtt(c.id);
  siBody.innerHTML = `
    <div class="si-head">
      <div class="si-title">${esc(fmtDateLong(c.date))}${c.date === t ? '<span class="c-today">Today</span>' : ''}</div>
      <div class="si-sub">${esc(c.kind)} · ${esc(timeRange(c))}${c.show ? ` · Showtime ${esc(fmtTime(c.show))}` : ''}${c.place ? ` · ${esc(c.place)}` : ''}${c.work ? ` · ${esc(c.work)}` : ''}</div>
      <div class="si-rule">${w ? `Phones and kiosk: ${esc(fmtTime(fromMin(w.open)))} to ${esc(fmtTime(fromMin(w.close)))}` : 'No start time: phones and kiosk can’t sign in to this call'}${rule.at
        ? ` · Absent at <b>${esc(fmtTime(rule.at))}</b>${ac && ac.absentDone ? ' (done)' : ''}` : ''}</div>
    </div>
    ${people.length ? `<div class="si-grid">${ordered.map(p => siTile(c, p, true)).join('')}</div>` : '<div class="p-empty">No one is called. Choose who in the <b>Calls</b> view.</div>'}
    ${extras.length ? `<div class="si-extra-h mi-label">Signed in, not called</div><div class="si-grid">${extras.map(p => siTile(c, p, false)).join('')}</div>` : ''}`;
}

// One row per person (Mike, 2026-10-19: rows in 2–3 columns, so a cast of 30+ fits):
// headshot | name, section · role, phone (to call anyone late), status and note | In Late Absent Excused Note
function siTile(c, p, called) {
  const r = recOf(c.id, p.id);
  const k = called && typeof callConflictMap === 'function' ? callConflictMap(c).get(p.id) : null;
  const s = r && r.s ? r.s : 'expected';
  const when = r && r.s ? [SI_LABEL[s], fmtTime(hmOfIso(r.at)), BY_LABEL[r.by] || ''].filter(Boolean).join(' · ') : SI_LABEL[s];
  return `<div class="si-tile st-${s}" data-pid="${esc(p.id)}">
    <div class="si-shot">${thumbHtml(p)}</div>
    <div class="si-info">
      <div class="si-name">${esc(fullName(p) || '(no name)')}</div>
      ${p.section || p.role ? `<div class="si-sub2">${esc([p.section, p.role].filter(Boolean).join(' · '))}</div>` : ''}
      ${p.phone ? `<div class="si-phone" title="Phone">${esc(p.phone)}</div>` : ''}
      <div class="si-state">${esc(when)}</div>
      ${k && !(r && r.note && r.note.includes('Conflict')) ? `<div class="si-conf${isStrictCall(c) ? ' strict' : ''}" title="${esc(confDates(k))}">⚠ ${esc(confText(k))}</div>` : ''}
      ${r && r.note ? `<div class="si-note">${esc(r.note)}</div>` : ''}
    </div>
    <div class="si-btns">
      ${called ? SI_STATES.map(k => `<button class="si-b b-${k}${s === k ? ' on' : ''}" data-st="${k}" title="${s === k ? 'Click again to clear' : SI_LABEL[k]}">${SI_LABEL[k]}</button>`).join('')
               : `<button class="si-b" data-st="clear" title="Take this sign-in off">Clear</button>`}
      <button class="si-b b-note" data-st="note" title="A note about this person for this call">Note</button>
    </div>
  </div>`;
}

siBody.addEventListener('click', async e => {
  if (e.target.closest('[data-si="save"]')) { await saveProd(false); renderSignin(); return; }
  const b = e.target.closest('[data-st]');
  const tile = e.target.closest('.si-tile');
  const c = callById(siCallId);
  if (!b || !tile || !c) return;
  const pid = tile.dataset.pid, st = b.dataset.st;
  if (st === 'note') { openNote(pid); return; }
  if (st === 'clear') { setRec(c.id, pid, { s: '', at: '' }); renderSignin(); return; }
  const cur = stateOf(c.id, pid);
  if (cur === st) setRec(c.id, pid, { s: '', at: '', by: 'sm' });          // click again: back to expected
  else setRec(c.id, pid, { s: st, at: nowIso(), by: 'sm' });
  renderSignin();
  if (mode === 'calls') renderCallCard();
});

// The note box opens in the tile; the view isn't rebuilt while it is open
function openNote(pid) {
  siNoteFor = '';
  renderSignin();
  const tile = siBody.querySelector(`.si-tile[data-pid="${CSS.escape(pid)}"]`);
  if (!tile) return;
  siNoteFor = pid;
  const info = tile.querySelector('.si-info');
  const old = info.querySelector('.si-note');
  if (old) old.remove();
  const r = recOf(siCallId, pid);
  const inp = document.createElement('input');
  inp.className = 'mi-input si-note-in';
  inp.maxLength = 200;
  inp.placeholder = 'e.g. texted 6:45, on the way';
  inp.value = r ? r.note : '';
  info.appendChild(inp);
  inp.focus({ preventScroll: true });
  let done = false;
  const finish = apply => {
    if (done) return;
    done = true;
    if (apply && siCallId) setRec(siCallId, pid, { note: inp.value.trim() });
    siNoteFor = '';
    renderSignin();
  };
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  inp.addEventListener('blur', () => finish(true));
}

siDateEl.addEventListener('change', () => { if (validDate(siDateEl.value)) { siDate = siDateEl.value; siCallId = null; renderSignin(); } });
siCallEl.addEventListener('change', () => { siCallId = siCallEl.value || null; renderSignin(); });
document.getElementById('btnSiToday').addEventListener('click', () => { siDate = todayStr(); siCallId = null; renderSignin(); });
siBody.addEventListener('error', thumbFallback, true);

// ── Sharing ───────────────────────────────────────────────────────────
async function savedForSignin(then) {
  if (prodPath && !dirty) return true;
  const ok = await ask(prodPath ? 'Save the changes first?' : 'Save the production first?',
    `Sign-ins are kept in the production folder, and phones see the calls as saved. Save now, then ${then}.`, [
    { label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
  return !!ok && !!(await saveProd(false));
}

// Has a phone or tablet ever connected on this computer? Then its permission is in place, and the help stays away
const REACHED_KEY = 'mikast.signin.reached';
function everReached() { try { return localStorage.getItem(REACHED_KEY) === '1'; } catch (_) { return false; } }
function noteReached() { if (share.reached && !everReached()) { try { localStorage.setItem(REACHED_KEY, '1'); } catch (_) {} } }
function programName() { return String(share.program || '').split(/[\\/]/).pop().replace(/\.exe$/i, '') || 'MiKast'; }

// Before the computer asks for permission: 'go' | 'screen' | '' (Cancel)
async function sharingNote() {
  if (everReached()) return 'go';
  const os = bridge.platform === 'darwin' ? 'Your Mac' : 'Windows';
  return ask(`${os} may ask for permission`,
    `Phones and tablets reach MiKast through this computer, so ${os} may ask whether to allow “${programName()}” on the network. Choose Allow.\n\nThe question can open behind this window. If it is closed or refused, ${os} won’t ask again.\n\nOn a school computer that wants an administrator, use the Sign-in Screen instead: it needs no permission.`, [
    { label: 'Cancel', value: '' }, { label: 'Use Sign-in Screen', value: 'screen' }, { label: 'Start Sharing', value: 'go', cls: 'mi-btn-go' }], '');
}

async function startSharing() {
  if (!(await savedForSignin('sharing starts'))) return false;
  const go = await sharingNote();
  if (go === 'screen') { openScreenDialog(); return false; }
  if (!go) return false;
  let r;
  try { r = await bridge.signin.start(); } catch (err) { r = { ok: false, error: cleanErr(err) }; }
  if (!r || !r.ok) { toast((r && r.error) || 'Could not start sharing.', 'err'); return false; }
  share = r;
  if (mode === 'signin') renderSignin();
  if (!(r.addresses || []).length) toast('This computer has no network address. Connect it to the venue network.', 'err');
  return true;
}
async function stopSharing() {
  try { share = await bridge.signin.stop(); } catch (_) { share = Object.assign({}, share, { sharing: false, port: 0, addresses: [], reached: false }); }
  if (qrOpen()) closeQr();
  if (mode === 'signin') renderSignin();
}
document.getElementById('btnShare').addEventListener('click', async () => {
  if (share.sharing) {
    const ok = await ask('Stop sharing sign-in?', 'Phones and the kiosk can’t sign in until you start sharing again. You can still mark people here.', [
      { label: 'Cancel', value: false }, { label: 'Stop Sharing', value: true, cls: 'mi-btn-red' }], false);
    if (ok) stopSharing();
  } else if (await startSharing()) openQr();
});

function siUrls() {
  return share.sharing ? (share.addresses || []).map(a => `http://${a.address}:${share.port}`) : [];
}
function qrSvg(text, cell) {
  try {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    return q.createSvgTag({ cellSize: cell || 4, margin: 2, scalable: true });
  } catch (err) { console.error('[signin] QR failed:', err); return ''; }
}

const qrOverlay = document.getElementById('qrOverlay');
const qrBody = document.getElementById('qrBody');
function qrOpen() { return qrOverlay.classList.contains('open'); }
// The computer's address can change while sharing (the Wi-Fi hands out a new one, or a
// hotspot connects): ask again before the QR window opens, and every 30 s while sharing,
// so the QR codes, the status line and the poster show the address in use (2026-12-14)
async function refreshShare(always) {
  if (!share.sharing && !share.screen && always !== true) return;
  let r;
  try { r = await bridge.signin.info(); } catch (_) { return; }
  if (!r || typeof r !== 'object') return;
  const key = s => (s.sharing ? s.port : 0) + '|' + (s.addresses || []).map(a => a.address).join(',') + '|' + !!s.reached + '|' + !!s.screen;
  const changed = key(r) !== key(share);
  share = r;
  noteReached();
  if (!changed) return;
  if (mode === 'signin') renderSignin();
  if (qrOpen()) drawQr();
}
setInterval(refreshShare, 30000);
setInterval(() => { if (qrOpen() && share.sharing && !share.reached) refreshShare(); }, 3000);      // the QR window says when one connects
bridge.signin.onChanged(() => refreshShare(true));                                            // the Sign-in Screen closed

async function openQr() {
  await refreshShare();
  drawQr();
}
function drawQr() {
  const urls = siUrls();
  qrBody.innerHTML = !urls.length
    ? `<div class="modal-msg">Sign-in QR Code</div><div class="modal-detail">${share.sharing ? 'This computer has no network address. Connect it to the venue network (Wi-Fi or cable), then open this again.' : 'Start sharing first.'}</div>
       <div class="modal-btns"><button class="mi-btn mi-btn-go" data-qr="close">Close</button></div>`
    : `<div class="modal-msg">Sign-in QR Code</div>
    <div class="qr-main">
      <div class="qr-big">${qrSvg(urls[0] + '/signin', 6)}</div>
      <div class="qr-side">
        <div class="qr-step">Phones: scan with the camera, or open</div>
        <div class="qr-url">${urls.map(u => esc(u + '/signin')).join('<br>')}</div>
        <div class="qr-step" style="margin-top:14px">Stage-door kiosk (tablet or laptop): open</div>
        <div class="qr-url">${urls.map(u => esc(u + '/kiosk')).join('<br>')}</div>
        <div class="qr-small">${qrSvg(urls[0] + '/kiosk', 3)}</div>
        <div class="qr-help">Same Wi-Fi / network as this computer. Everyone types ${curSignBy() === 'name' ? 'their first name and the first letter of their last name' : curNumMode() === 'school' ? 'their own sign-in number (their school number)' : 'their own 5-digit sign-in number'}. Print the poster for the call board in Utilities ▸ Print &amp; PDF.</div>
        ${qrLiveHtml()}
      </div>
    </div>
    <div class="modal-btns"><button class="mi-btn mi-btn-go" data-qr="close" style="padding:9px 18px">Close</button></div>`;
  qrOverlay.classList.add('open');
}
// Has anything connected? On a computer where nothing ever has, what to check
function qrLiveHtml() {
  if (share.reached) return '<div class="qr-live ok">✓ A phone or tablet has connected.</div>';
  if (everReached()) return '<div class="qr-live">Waiting for the first phone or tablet.</div>';
  const os = bridge.platform === 'darwin' ? 'The Mac' : 'Windows';
  return `<div class="qr-live"><b>No phone or tablet has connected yet.</b> If one can’t open the page:
    <ul><li>It must be on the same Wi-Fi as this computer.</li>
      <li>${os} must allow “${esc(programName())}” on the network. An administrator can change this.</li>
      <li>Some school Wi-Fi keeps devices apart. The IT department can say.</li></ul>
    <div class="qr-live-btns"><button class="mi-btn" data-qr="screen">Use Sign-in Screen…</button><button class="mi-btn" data-qr="it">Sheet for IT…</button></div></div>`;
}
function closeQr() { qrOverlay.classList.remove('open'); qrBody.innerHTML = ''; }
qrBody.addEventListener('click', e => {
  const b = e.target.closest('[data-qr]');
  if (!b) return;
  closeQr();
  if (b.dataset.qr === 'screen') openScreenDialog();
  else if (b.dataset.qr === 'it') { openPrint(); pr.kind = 'itsheet'; renderPrint(); }
});
document.getElementById('btnQr').addEventListener('click', openQr);

// ── The Sign-in Screen: the kiosk page on this computer (2026-12-23) ───
// signin-main.js opens the window. It needs no network, and works with sharing on or off.
const SCREEN_KEY = 'mikast.signin.screen';           // { display, pinOn, pin }, kept on this computer
const scrOverlay = document.getElementById('scrOverlay');
const scrBody = document.getElementById('scrBody');
let scr = null;                                      // { displays, display, pinOn, pin }
function scrOpen() { return scrOverlay.classList.contains('open'); }
function closeScr() { scrOverlay.classList.remove('open'); scrBody.innerHTML = ''; scr = null; }
async function openScreenDialog() {
  if (!(await savedForSignin('the sign-in screen opens'))) return;
  let displays = [];
  try { displays = (await bridge.signin.displays()) || []; } catch (_) {}
  let kept = {};
  try { kept = JSON.parse(localStorage.getItem(SCREEN_KEY) || '{}') || {}; } catch (_) {}
  const pin = /^\d{4,8}$/.test(kept.pin) ? kept.pin : '';
  const has = id => displays.some(d => d.id === id);
  // The screen used last, else one MiKast isn't on, else this one
  const other = displays.find(d => !d.main), here = displays.find(d => d.main) || displays[0];
  scr = { displays, display: has(kept.display) ? kept.display : (other || here || { id: '' }).id, pinOn: !!kept.pinOn && !!pin, pin };
  renderScr();
  scrOverlay.classList.add('open');
}
function renderScr() {
  const onMain = (scr.displays.find(d => d.id === scr.display) || { main: true }).main;
  scrBody.innerHTML = `
    <div class="modal-msg">Sign-in Screen</div>
    <div class="modal-detail">Fills a screen with the sign-in page, for people to use at this computer. It needs no network and no permission.</div>
    ${scr.displays.length > 1 ? `<div class="scr-row"><span class="mi-label">Show on</span><select class="mi-select" id="scrDisplay">${scr.displays.map((d, i) =>
      `<option value="${esc(d.id)}"${d.id === scr.display ? ' selected' : ''}>${d.main ? 'This screen' : 'Other screen' + (scr.displays.length > 2 ? ' ' + (i + 1) : '')} (${d.width} × ${d.height})</option>`).join('')}</select></div>` : ''}
    <div class="scr-row"><span class="mi-label">Closing</span><label class="f-check"><input type="checkbox" id="scrPinOn"${scr.pinOn ? ' checked' : ''}> Ask for a PIN</label></div>
    ${scr.pinOn ? `<div class="scr-row"><span class="mi-label">PIN</span><input class="mi-input scr-pin" id="scrPin" inputmode="numeric" maxlength="8" autocomplete="off" value="${esc(scr.pin)}" placeholder="4 to 8 digits"></div>` : ''}
    <div class="im-note">${onMain ? 'It covers MiKast until it is closed: <b>✕ Close</b>, at its lower right.' : 'You can go on working here. Before someone types or scans on the other screen, click on it: typing goes to the window in front.'} A USB scanner works if people’s cards hold their sign-in number.</div>
    <div class="modal-btns"><button class="mi-btn" id="scrCancel">Cancel</button><button class="mi-btn mi-btn-go" id="scrGo" style="padding:9px 18px">Open</button></div>`;
}
scrBody.addEventListener('change', e => {
  if (!scr) return;
  if (e.target.id === 'scrDisplay') { scr.display = e.target.value; renderScr(); }
  else if (e.target.id === 'scrPinOn') {
    scr.pinOn = e.target.checked;
    renderScr();
    if (scr.pinOn) document.getElementById('scrPin').focus();
  }
});
scrBody.addEventListener('input', e => { if (scr && e.target.id === 'scrPin') { scr.pin = e.target.value = e.target.value.replace(/\D/g, ''); } });
scrBody.addEventListener('click', e => {
  if (e.target.id === 'scrCancel') closeScr();
  else if (e.target.id === 'scrGo') goScreen();
});
async function goScreen() {
  if (!scr) return;
  if (scr.pinOn && !/^\d{4,8}$/.test(scr.pin)) { toast('The PIN is 4 to 8 digits.', 'err'); document.getElementById('scrPin').focus(); return; }
  try { localStorage.setItem(SCREEN_KEY, JSON.stringify({ display: scr.display, pinOn: scr.pinOn, pin: scr.pin })); } catch (_) {}
  const o = { display: scr.display, pin: scr.pinOn ? scr.pin : '' };
  closeScr();
  let r;
  try { r = await bridge.signin.openScreen(o); } catch (err) { r = { ok: false, error: cleanErr(err) }; }
  if (!r || !r.ok) { toast((r && r.error) || 'The sign-in screen could not be opened.', 'err'); return; }
  refreshShare(true);
}
document.getElementById('btnScreen').addEventListener('click', async () => {
  if (!share.screen) { openScreenDialog(); return; }
  try { share = await bridge.signin.closeScreen(); } catch (_) {}
  if (mode === 'signin') renderSignin();
});

// Exit says so while people can sign in (app.js exitCmd). In a MiKollection package, Exit in any
// app closes MiKast too: __miExitAsk tells the package to come here and ask first.
function signinLiveText() {
  const on = [share.sharing && 'phones and tablets', share.screen && 'the sign-in screen'].filter(Boolean);
  return on.length ? `Sign-in is on for ${on.join(' and ')}. Exiting stops it.` : '';
}
window.__miExitAsk = () => !!signinLiveText();

// ── Keys (called through callsKeydown; true = handled) ────────────────
function signinKeydown(e, ctrl) {
  if (scrOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); closeScr(); }
    else if (e.key === 'Enter' && e.target.id !== 'scrCancel') { e.preventDefault(); goScreen(); }
    return true;
  }
  if (absentOpen()) { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); closeAbsent(false); } return true; }
  if (qrOpen()) { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); closeQr(); } return true; }
  if (mode !== 'signin') return false;
  const k = e.key.toLowerCase();
  if (ctrl && (k === 'f' || (e.shiftKey && k === 'n'))) { e.preventDefault(); return true; }   // nothing to add or search here
  return false;
}

// ── On the call card (calls.js) ───────────────────────────────────────
function attSummary(c) {
  const a = callAtt(c.id);
  if (!a || !Object.keys(a.att).length) return '';
  const people = calledPeople(c);
  const n = siCounts(c, people);
  return `<div class="cc-att">Sign-in: <b>${n.in}</b> in · ${n.late} late · ${n.excused} excused · ${n.absent} absent${n.expected ? ` · ${n.expected} not in yet` : ''}</div>`;
}

// ── Printing: the sign-in poster and attendance ───────────────────────
const SIGNIN_PRINT_KEY = 'mikast.printSignin';
// order and paper: the attendance grid (by name or by section; Letter or Legal)
let apr = { mode: 'day', day: '', from: '', to: '', order: 'name', paper: 'Letter' };
try {
  const s = JSON.parse(localStorage.getItem(SIGNIN_PRINT_KEY) || '{}');
  if (['day', 'last2w', 'month', 'todate', 'custom'].includes(s.mode)) apr.mode = s.mode;
  if (s.order === 'section') apr.order = 'section';
  if (s.paper === 'Legal') apr.paper = 'Legal';
} catch (_) {}
function saveApr() { try { localStorage.setItem(SIGNIN_PRINT_KEY, JSON.stringify({ mode: apr.mode, order: apr.order, paper: apr.paper })); } catch (_) {} }
function isSigninPrintKind(k) { return k === 'poster' || k === 'attendance' || k === 'attgrid' || k === 'itsheet'; }

function signinPrintPrepare() {
  const t = todayStr();
  const dates = callDates().filter(d => d <= t);
  if (mode === 'signin' && callById(siCallId)) apr.day = callById(siCallId).date;
  else if (!dates.includes(apr.day)) apr.day = dates[dates.length - 1] || t;
  if (!validDate(apr.from)) apr.from = addDays(t, -13);
  if (!validDate(apr.to)) apr.to = t;
}

function attendSpan() {
  const t = todayStr(), d = new Date();
  if (apr.mode === 'day') return { from: apr.day, to: apr.day, label: validDate(apr.day) ? fmtDateLong(apr.day) : '', file: apr.day };
  if (apr.mode === 'last2w') return { from: addDays(t, -13), to: t, label: `${fmtDateMed(addDays(t, -13))} to ${fmtDateMed(t)}`, file: `${addDays(t, -13)} to ${t}` };
  if (apr.mode === 'month') {
    const from = isoDate(new Date(d.getFullYear(), d.getMonth(), 1));
    return { from, to: t, label: fmtMonth(monthOf(t)), file: monthOf(t) };
  }
  if (apr.mode === 'custom' && validDate(apr.from) && validDate(apr.to)) return { from: apr.from, to: apr.to, label: `${fmtDateMed(apr.from)} to ${fmtDateMed(apr.to)}`, file: `${apr.from} to ${apr.to}` };
  if (apr.mode === 'custom') return { from: '9999', to: '0000', label: '', file: 'Attendance' };
  return { from: '0000-01-01', to: t, label: `Everything to ${fmtDateMed(t)}`, file: 'To date' };
}
function attendCalls() { const s = attendSpan(); return sortedCalls().filter(c => c.date >= s.from && c.date <= s.to); }

function signinPrintCount(kind) { return kind === 'itsheet' ? 1 : kind === 'poster' ? (siUrls().length ? 1 : 0) : kind === 'attgrid' ? gridCalls().length : attendCalls().length; }
function signinPrintUnit(kind, n) { return kind === 'itsheet' ? 'One page' : kind === 'poster' ? (n ? 'Poster ready' : 'Start sharing in the Sign-in view first, so the poster has the address') : `${n} ${n === 1 ? 'call' : 'calls'}`; }

function signinPrintOptionsHtml(kind) {
  if (kind === 'itsheet') return '<div class="im-note">What to allow so phones and tablets can sign in, written for the school’s IT department. Print it on the computer that shares sign-in: it names the program on this one.</div>';
  if (kind === 'poster') {
    const urls = siUrls();
    return urls.length ? `<div class="pr-row"><span class="mi-label">Address</span><span class="pr-addr">${esc(urls[0])}/signin</span></div>
      <div class="im-note">If this computer gets a different address another day (the Wi-Fi gives it a new one), print the poster again. Asking the venue to keep the same address for this computer avoids that.</div>`
      : '<div class="pr-warn">Start sharing in the Sign-in view first, so the poster has this computer’s address.</div>';
  }
  const dates = callDates().filter(d => d <= todayStr());
  const opts = [['day', 'One day'], ['last2w', 'Last 2 weeks'], ['month', 'This month'], ['todate', 'Everything to date'], ['custom', 'From… to…']];
  // The grid also chooses who, their order and the paper (always landscape)
  const grid = kind !== 'attgrid' ? '' : `<div class="pr-row"><span class="mi-label">Who</span>
      <select class="mi-select" id="prGroup"><option value="">Everyone</option>${prod.groups.map(g =>
        `<option value="${esc(g.id)}"${pr.group === g.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>
    <div class="pr-row"><span></span><label class="f-check"><input type="checkbox" id="prInactive"${pr.inactive ? ' checked' : ''}> Include inactive people</label></div>
    <div class="pr-row"><span class="mi-label">Order</span>
      <div class="pr-lay"><label class="f-check"><input type="radio" name="aprOrder" value="name"${apr.order !== 'section' ? ' checked' : ''}> By last name</label>
      <label class="f-check"><input type="radio" name="aprOrder" value="section"${apr.order === 'section' ? ' checked' : ''}> By section</label></div></div>
    <div class="pr-row"><span class="mi-label">Paper</span>
      <div class="pr-lay"><label class="f-check"><input type="radio" name="aprPaper" value="Letter"${apr.paper !== 'Legal' ? ' checked' : ''}> Letter</label>
      <label class="f-check"><input type="radio" name="aprPaper" value="Legal"${apr.paper === 'Legal' ? ' checked' : ''}> Legal</label>
      <span class="pr-hint">Landscape · about ${apr.paper === 'Legal' ? 30 : 22} calls across a page</span></div></div>`;
  return grid + `<div class="pr-row"><span class="mi-label">Dates</span>
      <select class="mi-select" id="aprMode">${opts.map(([v, l]) => `<option value="${v}"${apr.mode === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    ${apr.mode === 'day' ? `<div class="pr-row"><span class="mi-label">Day</span>
      <select class="mi-select" id="aprDay"${dates.length ? '' : ' disabled'}>${dates.length ? dates.slice().reverse().map(d =>
        `<option value="${d}"${d === apr.day ? ' selected' : ''}>${esc(fmtDateMed(d))}${d === todayStr() ? ' (today)' : ''}</option>`).join('') : '<option>No calls yet</option>'}</select></div>` : ''}
    ${apr.mode === 'custom' ? `<div class="pr-row"><span></span><div class="cc-times">
      <input class="mi-input" type="date" id="aprFrom" value="${esc(apr.from)}"><span>to</span>
      <input class="mi-input" type="date" id="aprTo" value="${esc(apr.to)}"></div></div>` : ''}`;
}

function signinPrintChange(e) {
  const id = e.target.id;
  if (id === 'aprMode') { apr.mode = e.target.value; saveApr(); return true; }
  if (e.target.name === 'aprOrder') { apr.order = e.target.value === 'section' ? 'section' : 'name'; saveApr(); return true; }
  if (e.target.name === 'aprPaper') { apr.paper = e.target.value === 'Legal' ? 'Legal' : 'Letter'; saveApr(); return true; }
  if (id === 'aprDay') { apr.day = e.target.value; return true; }
  if (id === 'aprFrom') { apr.from = e.target.value; return true; }
  if (id === 'aprTo') { apr.to = e.target.value; return true; }
  return false;
}

function signinPrintFileName(kind, ext) {
  if (kind === 'itsheet') return `Sign-in for IT.${ext}`;
  if (kind === 'attgrid') { const g = groupById(pr.group); return `Attendance Grid ${attendSpan().file}${g ? ' - ' + g.name : ''}.${ext}`; }
  return kind === 'poster' ? `Sign-in Poster.${ext}` : `Attendance ${attendSpan().file}.${ext}`;
}

function signinPrintDoc(kind) {
  if (kind === 'itsheet') return itSheetDoc();
  if (kind === 'attgrid') return attendGridDoc();
  const pname = prod.name || 'Untitled Production';
  const printed = new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  if (kind === 'poster') {
    const u = siUrls()[0] + '/signin';
    return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Sign In</title><style>
      @page { size: Letter; margin: 0.6in; } * { box-sizing: border-box; }
      body { font-family: 'Segoe UI', Arial, sans-serif; color: #111; margin: 0; text-align: center; }
      .p { font-size: 20pt; color: #444; margin-top: 0.1in; } h1 { font-size: 64pt; margin: 0.15in 0 0.1in; letter-spacing: 4px; }
      .qr { width: 5.2in; height: 5.2in; margin: 0.2in auto; } .qr svg { width: 100%; height: 100%; }
      .s { font-size: 22pt; margin-top: 0.1in; } .u { font-family: Consolas, monospace; font-size: 15pt; margin-top: 0.15in; color: #333; }
      .f { font-size: 11pt; color: #666; margin-top: 0.3in; }
    </style></head><body>
      <div class="p">${esc(pname)}</div><h1>SIGN IN</h1>
      <div class="qr">${qrSvg(u, 8)}</div>
      <div class="s">Scan with your phone camera and type your <b>${curSignBy() === 'name' ? 'first name and last initial' : curNumMode() === 'school' ? 'school ID number' : '5-digit sign-in number'}</b>.</div>
      <div class="u">${esc(u)}</div>
      <div class="f">Use the venue Wi-Fi. ${curSignBy() === 'name' ? 'Name not found?' : 'No number?'} Ask the stage manager. · MiKast · ${esc(printed)}</div>
    </body></html>`;
  }
  const list = attendCalls();
  const body = list.map(c => {
    const people = calledPeople(c);
    const called = new Set(people.map(p => p.id));
    const n = siCounts(c, people);
    const a = callAtt(c.id) || { att: {} };
    const extras = Object.keys(a.att).filter(pid => !called.has(pid) && ['in', 'late', 'extra'].includes(stateOf(c.id, pid))).map(personById).filter(Boolean);
    const rank = { absent: 0, expected: 1, late: 2, excused: 3, in: 4 };
    const rows = [...people].sort((x, y) => (rank[stateOf(c.id, x.id)] - rank[stateOf(c.id, y.id)]) || sortName(x).localeCompare(sortName(y)))
      .concat(extras).map(p => {
        const r = recOf(c.id, p.id);
        const s = called.has(p.id) ? stateOf(c.id, p.id) : 'extra';
        const label = s === 'extra' ? 'Not called (signed in)' : s === 'expected' ? '—' : SI_LABEL[s];
        return `<tr class="a-${s}"><td class="name" style="font-size:10pt">${esc(fullName(p))}</td><td>${esc(p.section || '')}</td>
          <td><b>${esc(label)}</b></td><td>${r && r.at && r.s ? esc(fmtTime(hmOfIso(r.at))) : ''}</td><td>${esc(r ? r.note : '')}</td></tr>`;
      }).join('');
    return `<div class="call">
      <div class="call-h"><span class="call-t">${esc(fmtDateMed(c.date))} · ${esc(timeRange(c))}</span><span class="call-k">${esc(c.kind)}</span></div>
      <div class="call-n">${people.length} called · ${n.in} in · ${n.late} late · ${n.excused} excused · ${n.absent} absent${n.expected ? ` · ${n.expected} no record` : ''}${extras.length ? ` · ${extras.length} not called` : ''}</div>
      ${rows ? `<table class="who"><thead><tr><th>Name</th><th>Section</th><th>Status</th><th>Time</th><th>Note</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
    </div>`;
  }).join('');
  return printPage(`${pname} · Attendance`, `${attendSpan().label} · ${list.length} ${list.length === 1 ? 'call' : 'calls'}`,
    CALL_PRINT_CSS + `<style>.a-absent td { color: #a00; } .a-late td { color: #7a5a00; } .a-expected td { color: #777; }</style>` + body, printed);
}

// One page for the school's IT department (2026-12-23)
function itSheetDoc() {
  const printed = new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const mac = bridge.platform === 'darwin', prog = String(share.program || ''), ports = share.ports || '8100-8104';
  const row = (a, b) => `<tr><td class="k">${a}</td><td>${b}</td></tr>`;
  return printPage('MiKast sign-in on the school network', 'For the IT department', `
    <p>MiKast takes attendance for rehearsals and performances. Students sign in from a tablet or their phones, which open a small web page served by the teacher’s computer. For that, the computer has to accept connections from devices on the same network.</p>
    <h2>What to allow</h2>
    <table>${row('Program', `<span class="mono">${esc(prog)}</span>`)}
      ${row('Direction', 'Inbound (devices connect to the teacher’s computer)')}
      ${row('Protocol and ports', `TCP ${esc(ports.replace('-', ' to '))}. MiKast uses the first one free.`)}
      ${row('From', 'The local network only')}
      ${mac ? '' : row('Network profile', 'The one Windows gives the classroom Wi-Fi (Domain or Private; Public if it is set that way)')}
      ${row('Internet', 'Not needed. Sign-in stays on the local network and nothing is uploaded.')}</table>
    ${mac ? '<h2>On a Mac</h2><p>In System Settings ▸ Network ▸ Firewall ▸ Options, allow incoming connections for the program above.</p>' : `
    <h2>Windows Firewall</h2>
    <p>If someone without administrator rights has already started sharing, Windows has probably made <b>Block</b> rules for this program. Delete those first: a Block rule wins over an Allow rule. Then add one, for example in PowerShell as an administrator:</p>
    <pre>New-NetFirewallRule -DisplayName "MiKast sign-in" -Direction Inbound -Action Allow -Program "${esc(prog)}" -Protocol TCP -LocalPort ${esc(ports)} -RemoteAddress LocalSubnet -Profile Domain,Private</pre>`}
    <h2>Wi-Fi</h2>
    <p>The tablet or phones and the teacher’s computer must be able to reach each other. Client isolation (AP isolation) on the Wi-Fi blocks this, and so does putting them on separate networks${mac ? '' : ' (the rule above allows the computer’s own subnet only)'}.</p>
    <h2>If this can’t be allowed</h2>
    <p>MiKast’s Sign-in Screen works on the teacher’s computer itself with none of the above.</p>`, printed,
    `p { font-size: 11pt; line-height: 1.45; margin: 6px 0; } h2 { font-size: 12.5pt; margin: 16px 0 4px; } td { vertical-align: top; } .k { width: 1.6in; font-weight: 700; }
     .mono, pre { font-family: Consolas, 'Courier New', monospace; font-size: 10pt; overflow-wrap: anywhere; } pre { white-space: pre-wrap; border: 1px solid #bbb; padding: 8px 10px; background: #f5f5f5; }`);
}

// ── The attendance grid (Mike, 2026-12-01) ────────────────────────────
// A roll book for the Who chosen in Print & PDF: names down the side, the calls
// in the dates across. ✓ in, T late, X excused, blank absent, shaded not called.
// Laid out by attend-grid.js (the same file as MiStage's).
function callOver(c) {
  const t = todayStr();
  if (c.date !== t) return c.date < t;
  const w = callWindow(c);
  return !!w && nowMin() > w.close;
}
// The ranges that end today leave out today's calls that aren't over yet;
// One day and From… to… keep them, marked "to come"
function gridCalls() {
  const list = attendCalls();
  return apr.mode === 'day' || apr.mode === 'custom' ? list : list.filter(callOver);
}
function gridName(p) {
  const f = str(p.first).trim(), l = str(p.last).trim();
  return l && f ? `${l}, ${f}` : (l || f || '(no name)');
}
function gridCode(c, p, called, over) {
  const s = stateOf(c.id, p.id);
  if (!called.has(p.id)) return ['in', 'late', 'extra'].includes(s) ? 'offin' : 'off';
  if (s === 'in' || s === 'extra') return 'in';
  if (s === 'late') return 'late';
  if (s === 'excused') return 'exc';
  return over ? 'abs' : 'todo';
}
function attendGridDoc() {
  const list = gridCalls();
  const calledBy = new Map(list.map(c => [c.id, calledSet(c)]));
  const over = new Map(list.map(c => [c.id, callOver(c)]));
  // Everyone in Who who is called on (or signed in for) at least one of these calls
  const people = printPeople().filter(p => list.some(c => calledBy.get(c.id).has(p.id) || gridCode(c, p, calledBy.get(c.id), true) === 'offin'));
  const row = p => {
    const cells = {};
    list.forEach(c => { cells[c.id] = gridCode(c, p, calledBy.get(c.id), over.get(c.id)); });
    return { name: gridName(p) + (p.active ? '' : ' (inactive)'), cells };
  };
  const byName = (a, b) => gridName(a).localeCompare(gridName(b));
  let sections;
  if (apr.order === 'section') {
    const rank = sec => { const i = SECTION_SUGGEST.indexOf(sec); return i < 0 ? 999 : i; };
    const names = [...new Set(people.map(p => str(p.section).trim()))]
      .sort((a, b) => (!a) - (!b) || rank(a) - rank(b) || a.localeCompare(b));
    sections = names.map(n => ({ name: n || 'No section', rows: people.filter(p => str(p.section).trim() === n).sort(byName).map(row) }));
  } else {
    sections = [{ name: '', rows: people.slice().sort(byName).map(row) }];
  }
  const g = groupById(pr.group);
  const span = attendSpan();
  return attendGridHtml({
    title: `${prod.name || 'Untitled Production'} · Attendance`,
    sub: `${g ? g.name : 'Everyone'}${span.label ? ' · ' + span.label : ''}`,
    printed: new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }),
    paper: apr.paper,
    cols: list.map(c => ({ key: c.id, date: c.date, time: c.start, future: !over.get(c.id), title: `${c.kind} · ${timeRange(c)}` })),
    sections
  });
}

// ── Ticking: the Absent rule and the view's clock ─────────────────────
setInterval(() => {
  runAbsentRule();
  const busy = document.querySelector('.modal-overlay.open') || [siDateEl, siCallEl].includes(document.activeElement);
  if (mode === 'signin' && !busy) renderSignin();
}, 15000);

// Sharing state (it survives a reload of the page)
bridge.signin.info().then(r => { if (r) share = r; noteReached(); if (mode === 'signin') renderSignin(); }).catch(() => {});

// ── Start ─────────────────────────────────────────────────────────────
setMode(mode);
