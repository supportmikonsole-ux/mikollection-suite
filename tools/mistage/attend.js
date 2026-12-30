'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: Attendance from MiKast (Mike, 2026-12-01)
   claude/MiStage_Attendance_and_SchoolIDs_Plan.md, Part A.

   A director takes roll in MiKast (students sign in with the QR code on
   their phones, or at the kiosk). Here, on a riser stage plot, a seating
   chart, or a beat / position of a Show Choir or Dramatic file (2026-12-02),
   the Attendance button (in the row with the plot's or beat's name) grays
   out everyone who is in, so the ones still in color are the ones missing.
   On the floor, the members list marks who is missing with a red bar.

     In (and signed in, not called)   gray
     Late                             gray, with an amber L
     Not in yet, Absent               their part color (unchanged)
     Excused                          their color, a dashed ring and an E
     Not called for this call         faint outline
     Typed in here (not from MiKast)  their color, a dotted ring: no way to know

   Read only, the same as the MiKast link: main.js reads the .mikast's link
   block (the calls, who is called) and attendance.json beside it, and
   watches them every 2 s while the view is on. Nothing is saved in the
   MiStage file, and nothing goes back to MiKast. MiKast must be open and
   sharing for phones to sign in; MiStage only reads what it wrote.

   Never in Print & PDF of the charts or beats, Share, or Video: cvCircleSvg
   only gets the classes from cvRender while the view is on (Play, which
   steps through cvRender on screen, shows it; Video draws its own).

   Also here: the Attendance grid (Utilities ▸ Attendance Grid…), the roll
   book laid out by attend-grid.js, the same file as MiKast's.
   Loaded after print.js and mikast.js.
   ════════════════════════════════════════════════════════════════════ */

const ATT_OPEN_BEFORE = 60;          // MiKast: phones can sign in from 60 min before the call…
const ATT_OPEN_AFTER  = 240;         // …until it ends (4 h after the start when there is no end time)
const ATT_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ATT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// on: the view is showing. data: what main.js read, one entry per linked .mikast.
// key: 'prodId|callId' of the call shown. auto: the call follows the clock until one is picked.
let att = { on: false, data: [], key: '', date: '', auto: true, tick: 0, paths: '' };

const attPad = n => String(n).padStart(2, '0');
const attIso = d => `${d.getFullYear()}-${attPad(d.getMonth() + 1)}-${attPad(d.getDate())}`;
const attToday = () => attIso(new Date());
const attNowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const attMin = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
function attTime(hm) {
  if (!ATT_TIME_RE.test(hm || '')) return '';
  const h = Number(hm.slice(0, 2));
  return `${h % 12 || 12}:${hm.slice(3)} ${h < 12 ? 'AM' : 'PM'}`;
}
function attTimeOfIso(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : attTime(`${attPad(d.getHours())}:${attPad(d.getMinutes())}`);
}
function attDateText(iso, long) {
  if (!ATT_DATE_RE.test(iso || '')) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], long ? { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric' });
}
function attAddDays(iso, n) { const [y, m, d] = iso.split('-').map(Number); return attIso(new Date(y, m - 1, d + n)); }
// When phones can sign in (MiKast's rule): null when the call has no start time
function attWindow(c) {
  if (!ATT_TIME_RE.test(c.start)) return null;
  const s = attMin(c.start);
  const end = ATT_TIME_RE.test(c.end) && attMin(c.end) > s ? attMin(c.end) : Math.min(s + ATT_OPEN_AFTER, 24 * 60 - 1);
  return { open: Math.max(0, s - ATT_OPEN_BEFORE), close: end };
}
function attCallOver(c) {
  const t = attToday();
  if (c.date !== t) return c.date < t;
  const w = attWindow(c);
  return !!w && attNowMin() > w.close;
}

// ── What this file can show ───────────────────────────────────────────
function attLinked() { return !!(ens && Array.isArray(ens.mikastLinks) && ens.mikastLinks.length); }
function attPathsOf() { return [...new Set(ens.mikastLinks.map(l => l.path).filter(Boolean))]; }
// Members that came from MiKast (production id + person id), by production
function attPeopleByProd() {
  const by = new Map();
  ens.members.forEach(m => {
    if (m.source !== 'mikast' || !m.mikastId || !m.mikastProd) return;
    if (!by.has(m.mikastProd)) by.set(m.mikastProd, new Set());
    by.get(m.mikastProd).add(m.mikastId);
  });
  return by;
}
// The view is offered on riser stage plots, seating charts, and beats / positions on the open floor, with a MiKast link
function attAvailable(s) { return !!s && attLinked(); }

// Every call (from every linked production) that calls at least one member of this file
function attAllCalls() {
  const people = attPeopleByProd();
  const out = [];
  att.data.forEach(d => {
    if (!d || !d.calls || !people.has(d.prodId)) return;
    const mine = people.get(d.prodId);
    d.calls.forEach(c => {
      if (!ATT_DATE_RE.test(c.date) || !c.called.some(pid => mine.has(pid))) return;
      out.push({ key: `${d.prodId}|${c.id}`, d, c, called: new Set(c.called) });
    });
  });
  // Several productions: their calls are told apart by name
  const multi = new Set(out.map(x => x.d.prodId)).size > 1;
  out.forEach(x => { x.multi = multi; });
  return out.sort((a, b) => a.c.date.localeCompare(b.c.date) || (a.c.start || '99').localeCompare(b.c.start || '99') || a.d.name.localeCompare(b.d.name));
}
function attCallLabel(x) {
  const t = attTime(x.c.start);
  return `${x.multi ? x.d.name + ' · ' : ''}${x.c.kind || 'Call'}${t ? ' ' + t : ''}`;
}
function attCur() { return att.key ? attAllCalls().find(x => x.key === att.key) || null : null; }

// The call shown first (MiKast's rule): the one open now, else the next one today, else the last one today
function attPickDefault() {
  const t = attToday(), n = attNowMin();
  const today = attAllCalls().filter(x => x.c.date === t);
  const open = today.find(x => { const w = attWindow(x.c); return w && n >= w.open && n <= w.close; });
  const next = today.find(x => { const w = attWindow(x.c); return w && n < w.open; });
  const pick = open || next || today[today.length - 1] || null;
  att.date = t;
  att.key = pick ? pick.key : '';
}

// ── Each member's status for the call shown ───────────────────────────
// 'in' | 'late' | 'exc' | 'miss' (not in yet or absent) | 'off' (not called) | 'typed' (not from MiKast)
function attStatus(m, cur) {
  if (m.source !== 'mikast' || !m.mikastId) return { st: 'typed', tip: 'Typed in here, not from MiKast: no sign-in to show' };
  if (m.mikastProd !== cur.d.prodId || !cur.called.has(m.mikastId)) {
    const r = m.mikastProd === cur.d.prodId ? ((cur.d.att || {})[cur.c.id] || {})[m.mikastId] : null;
    if (r && (r.s === 'in' || r.s === 'late' || r.s === 'extra')) return { st: 'in', tip: `Not called, but signed in ${attTimeOfIso(r.at)}`.trim() };
    return { st: 'off', tip: 'Not called for this call' };
  }
  const r = ((cur.d.att || {})[cur.c.id] || {})[m.mikastId];
  const s = r ? r.s : '';
  if (s === 'in' || s === 'extra') return { st: 'in', tip: `In ${attTimeOfIso(r.at)}`.trim() };
  if (s === 'late') return { st: 'late', tip: `Late ${attTimeOfIso(r.at)}`.trim() };
  if (s === 'excused') return { st: 'exc', tip: 'Excused' };
  if (s === 'absent') return { st: 'miss', tip: 'Absent' };
  return { st: 'miss', tip: 'Not in yet' };
}

// For cvRender (canvas.js): the extra class, hover words and badge of a circle, or null when the view is off
function attCircle(s, m, r, flip) {
  if (!att.on || !attAvailable(s)) return null;
  const cur = attCur();
  if (!cur) return null;
  const a = attStatus(m, cur);
  const k = r * 0.72, bx = flip ? -k : k, by = flip ? k : -k;              // the top right, as seen in either view
  const badge = t => `<g class="att-badge" transform="translate(${f2(bx)} ${f2(by)})"><circle r="${f2(r * 0.42)}"/><text font-size="${f2(r * 0.55)}"${flip ? ' transform="rotate(180)"' : ''}>${t}</text></g>`;
  const ring = cls => `<circle class="${cls}" r="${f2(r + 0.1)}"/>`;
  const extra = a.st === 'late' ? badge('L') : a.st === 'exc' ? ring('att-ring') + badge('E') : a.st === 'typed' ? ring('att-dots') : '';
  return { cls: 'att-' + a.st, tip: a.tip, extra };
}
// For the tray: a red dot on a member called and missing who isn't on this chart.
// For the floor's members list (floor.js): a red bar on everyone called and missing
function attTrayCls(s, m) {
  if (!att.on || !attAvailable(s)) return '';
  const cur = attCur();
  return cur && attStatus(m, cur).st === 'miss' ? ' att-miss' : '';
}

// ── The button (in the plot's or beat's top row), and while on, the box on the
// chart (bottom left on risers and seating; top left on the floor, clear of the
// play bar and the selection box) with the day, the call and the counts ──
function attButtonHtml(s) {
  if (!attAvailable(s)) return '';
  return `<button class="mi-btn att-tog${att.on ? ' on' : ''}" data-att="toggle" title="${att.on ? 'Stop showing sign-ins' : 'Gray out everyone signed in for a MiKast call: whoever is still in color is missing'}">Attendance</button>`;
}
function attBoxHtml(s) {
  if (!att.on || !attAvailable(s)) return '';
  const all = attAllCalls();
  const day = att.date || attToday();
  const list = all.filter(x => x.c.date === day);
  const dates = [...new Set(all.map(x => x.c.date))];
  if (!dates.includes(day)) dates.push(day);
  dates.sort().reverse();
  const cur = attCur();
  const probs = att.data.filter(d => d && (d.missing || d.error || d.attError || (d.calls && !d.hasLink)));
  const prob = probs.map(d => d.missing ? `${baseName(d.path)} can’t be found (MiKast Link: Find File…).`
    : d.error ? `${baseName(d.path)}: ${d.error}` : d.attError ? `${d.name}: ${d.attError}`
    : `${d.name}: open it in MiKast and save once, so its calls can be read here.`).join(' ');
  // A sign-in for a call MiKast hasn't saved yet (the calls come from the saved file)
  const unsaved = att.data.some(d => d && d.att && d.calls && Object.keys(d.att).some(id => Object.keys(d.att[id]).length && !d.calls.some(c => c.id === id)));
  let counts = '';
  if (cur) {
    const n = { in: 0, late: 0, exc: 0, miss: 0 };
    ens.members.forEach(m => { if (!m.active) return; const a = attStatus(m, cur); if (n[a.st] !== undefined && (a.st !== 'in' || cur.called.has(m.mikastId))) n[a.st]++; });
    const missWord = attCallOver(cur.c) ? 'absent' : 'missing';
    counts = `<div class="att-count"><b>${n.in}</b> in · <b>${n.late}</b> late · <b class="att-c-miss">${n.miss}</b> ${missWord}${n.exc ? ` · <b>${n.exc}</b> excused` : ''}</div>`;
  }
  return `<div class="att-row">
      <input class="mi-input att-date" type="date" data-att="date" value="${esc(day)}" title="The day">
      <select class="mi-select" data-att="call" title="The MiKast call"${list.length ? '' : ' disabled'}>${list.length
        ? list.map(x => `<option value="${esc(x.key)}"${cur && cur.key === x.key ? ' selected' : ''}>${esc(attCallLabel(x))}</option>`).join('')
        : `<option>No calls ${day === attToday() ? 'today' : 'that day'}</option>`}</select>
      ${dates.length > 1 ? `<select class="mi-select att-days" data-att="days" title="Days with calls"><option value="">Days…</option>${dates.slice(0, 60).map(d => `<option value="${d}">${esc(attDateText(d))}${d === attToday() ? ' (today)' : ''}</option>`).join('')}</select>` : ''}
    </div>
    ${counts}
    ${cur && !attCallOver(cur.c) && (() => { const w = attWindow(cur.c); return w && cur.c.date === attToday() && attNowMin() < w.open; })() ? `<div class="att-note">Sign-in opens at ${esc(attTime(`${attPad(Math.floor(attWindow(cur.c).open / 60))}:${attPad(attWindow(cur.c).open % 60)}`))}.</div>` : ''}
    ${unsaved ? '<div class="att-note">MiKast has a call that isn’t saved yet: save in MiKast to see it here.</div>' : ''}
    ${prob ? `<div class="att-note att-warn">${esc(prob)}</div>` : ''}`;
}
function attRenderFloat(s) {
  const btn = setupCardEl.querySelector('[data-att="toggle"]');
  if (btn) btn.classList.toggle('on', att.on);
  const box = document.getElementById('attBox');
  if (box) { box.innerHTML = attBoxHtml(s); box.hidden = !box.innerHTML.trim(); }
}
// Redraw the chart on screen (after new sign-ins, or the call or day chosen)
function attRefresh() {
  const s = typeof curCanvasSetup === 'function' ? curCanvasSetup() : null;
  if (!s || !attAvailable(s)) return;
  attRenderFloat(s);
  cvRender(s);
}

async function attStart() {
  if (!attLinked()) return;
  att.on = true;
  att.auto = true;
  att.paths = attPathsOf().join('\n');
  let data;
  try { data = await bridge.attend.watch(attPathsOf()); } catch (err) { data = []; toast('Could not read MiKast’s sign-ins: ' + cleanErr(err), 'err'); }
  if (!att.on) return;                                            // turned off while reading
  att.data = Array.isArray(data) ? data : [];
  attPickDefault();
  clearInterval(att.tick);
  att.tick = setInterval(attClock, 30000);
  attRefresh();
}
function attStop() {
  att.on = false;
  clearInterval(att.tick);
  att.tick = 0;
  try { bridge.attend.unwatch(); } catch (_) {}
  const s = typeof curCanvasSetup === 'function' ? curCanvasSetup() : null;
  if (s) { attRenderFloat(s); cvRender(s); }
}
// Every 30 s: the call shown follows the clock (until one is picked), and the
// counts' "missing" / "absent" and the opening time stay right
function attClock() {
  if (!att.on) return;
  if (att.auto) attPickDefault();
  attRefresh();
}
// A new or opened file: the view goes off (app.js resetView)
function attReset() { if (att.on) attStop(); att.data = []; att.key = ''; att.date = ''; }

bridge.attend.onData(d => {
  if (!att.on || !Array.isArray(d)) return;
  att.data = d;
  if (att.auto && !attCur()) attPickDefault();
  attRefresh();
});

setupCardEl.addEventListener('click', e => {
  const b = e.target.closest('[data-att="toggle"]');
  if (!b) return;
  if (att.on) attStop(); else attStart();
});
setupCardEl.addEventListener('change', e => {
  const el = e.target.closest('[data-att]');
  if (!el || !att.on) return;
  const a = el.dataset.att;
  if (a === 'call') { att.key = el.value; att.auto = false; }
  else if (a === 'date' || a === 'days') {
    const d = el.value;
    if (!ATT_DATE_RE.test(d)) return;
    att.date = d;
    att.auto = d === attToday();
    const list = attAllCalls().filter(x => x.c.date === d);
    att.key = list.length ? list[0].key : '';
    if (att.auto) attPickDefault();
  }
  attRefresh();
});

/* ── The Attendance grid (Utilities ▸ Attendance Grid…) ────────────────
   The roll book, laid out by attend-grid.js (the same file as MiKast's):
   names down the side, the calls in the dates across; ✓ in, T late,
   X excused, blank absent, shaded not called. Uses the Print & PDF window
   (print.js leaves it alone while pr.grid is set). */
const AG_KEY = 'mistage.attGrid';
let ag = { part: '', order: 'name', paper: 'Letter', mode: 'todate', day: '', from: '', to: '' };
try {
  const s = JSON.parse(localStorage.getItem(AG_KEY) || '{}');
  if (s.order === 'part') ag.order = 'part';
  if (s.paper === 'Legal') ag.paper = 'Legal';
  if (['day', 'last2w', 'month', 'todate', 'custom'].includes(s.mode)) ag.mode = s.mode;
} catch (_) {}
function agSave() { try { localStorage.setItem(AG_KEY, JSON.stringify({ order: ag.order, paper: ag.paper, mode: ag.mode })); } catch (_) {} }

function agSpan() {
  const t = attToday(), d = new Date();
  if (ag.mode === 'day') return { from: ag.day, to: ag.day, label: attDateText(ag.day, true), file: ag.day };
  if (ag.mode === 'last2w') { const f = attAddDays(t, -13); return { from: f, to: t, label: `${attDateText(f)} to ${attDateText(t)}`, file: `${f} to ${t}` }; }
  if (ag.mode === 'month') {
    const f = attIso(new Date(d.getFullYear(), d.getMonth(), 1));
    return { from: f, to: t, label: d.toLocaleDateString([], { month: 'long', year: 'numeric' }), file: t.slice(0, 7) };
  }
  if (ag.mode === 'custom') {
    return ATT_DATE_RE.test(ag.from) && ATT_DATE_RE.test(ag.to)
      ? { from: ag.from, to: ag.to, label: `${attDateText(ag.from)} to ${attDateText(ag.to)}`, file: `${ag.from} to ${ag.to}` }
      : { from: '9999', to: '0000', label: '', file: 'Attendance' };
  }
  return { from: '0000-01-01', to: t, label: `Everything to ${attDateText(t)}`, file: 'To date' };
}
// The calls in the dates. The ranges that end today leave out today's calls that aren't
// over yet; One day and From… to… keep them, marked "to come" (as in MiKast)
function agCalls() {
  const sp = agSpan();
  const list = attAllCalls().filter(x => x.c.date >= sp.from && x.c.date <= sp.to);
  return ag.mode === 'day' || ag.mode === 'custom' ? list : list.filter(x => attCallOver(x.c));
}
function agRowName(m) {
  const f = String(m.first || '').trim(), l = String(m.last || '').trim();
  return l && f ? `${l}, ${f}` : (l || f || '(no name)');
}
function agCode(m, x, over) {
  const a = attStatus(m, x);
  if (a.st === 'off') return 'off';
  if (m.mikastProd === x.d.prodId && !x.called.has(m.mikastId)) return a.st === 'in' ? 'offin' : 'off';   // signed in, not called
  if (a.st === 'in') return 'in';
  if (a.st === 'late') return 'late';
  if (a.st === 'exc') return 'exc';
  return over ? 'abs' : 'todo';
}
function agDocument() {
  const calls = agCalls();
  const over = new Map(calls.map(x => [x.key, attCallOver(x.c)]));
  const from = ens.members.filter(m => m.active && m.source === 'mikast' && m.mikastId && (!ag.part || m.part === ag.part));
  const typed = ens.members.filter(m => m.active && !(m.source === 'mikast' && m.mikastId) && (!ag.part || m.part === ag.part)).length;
  // Everyone called on (or signed in for) at least one of these calls
  const people = from.filter(m => calls.some(x => agCode(m, x, true) !== 'off'));
  const row = m => {
    const cells = {};
    calls.forEach(x => { cells[x.key] = agCode(m, x, over.get(x.key)); });
    return { name: agRowName(m), cells };
  };
  const byName = (a, b) => agRowName(a).localeCompare(agRowName(b));
  let sections;
  if (ag.order === 'part') {
    const ids = [...new Set(people.map(m => m.part || ''))].sort((a, b) => partOrder(a) - partOrder(b));
    sections = ids.map(id => ({ name: partName(id) || `No ${partsNoun().toLowerCase().replace(/s$/, '')}`, rows: people.filter(m => (m.part || '') === id).sort(byName).map(row) }));
  } else sections = [{ name: '', rows: people.slice().sort(byName).map(row) }];
  const sp = agSpan();
  const prods = [...new Set(calls.map(x => x.d.name))];
  return attendGridHtml({
    title: `${ens.name || 'Ensemble'} · Attendance`,
    sub: [ag.part ? partName(ag.part) : '', prods.length ? 'MiKast: ' + prods.join(', ') : '', sp.label].filter(Boolean).join(' · '),
    printed: new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }),
    paper: ag.paper,
    cols: calls.map(x => ({ key: x.key, date: x.c.date, time: x.c.start, future: !over.get(x.key), title: attCallLabel(x) })),
    sections,
    footnote: typed ? `${typed} member${typed === 1 ? '' : 's'} typed in here (not from MiKast) ${typed === 1 ? 'is' : 'are'} left out.` : ''
  });
}

async function attOpenGrid() {
  if (!attLinked()) { toast('Link this file to MiKast first (Members: the Ensemble settings card ▸ MiKast), so there are calls and sign-ins to print.', 'err'); return; }
  if (typeof prOpen === 'function' && prOpen()) prClose();
  let data;
  try { data = await bridge.attend.read(attPathsOf()); } catch (err) { toast('Could not read MiKast’s sign-ins: ' + cleanErr(err), 'err'); return; }
  if (!att.on) att.data = Array.isArray(data) ? data : [];
  else if (Array.isArray(data)) att.data = data;
  if (ag.part && !partById(ag.part)) ag.part = '';
  if (!ag.day) { const past = [...new Set(attAllCalls().map(x => x.c.date))].filter(d => d <= attToday()); ag.day = past.length ? past[past.length - 1] : attToday(); }
  pr = { grid: true };
  agRenderDialog();
  prOverlay.classList.add('open');
}

function agRenderDialog() {
  const radio = (name, val, cur, label, hint) => `<label class="pr-kind"><input type="radio" name="${name}" value="${val}"${cur === val ? ' checked' : ''}> ${label}${hint ? ` <span>${hint}</span>` : ''}</label>`;
  const dates = [...new Set(attAllCalls().map(x => x.c.date))].filter(d => d <= attToday()).reverse();
  const probs = att.data.filter(d => d && (d.missing || d.error || d.attError || (d.calls && !d.hasLink)));
  const modes = [['day', 'One day'], ['last2w', 'Last 2 weeks'], ['month', 'This month'], ['todate', 'Everything to date'], ['custom', 'From… to…']];
  prBody.innerHTML = `
    <div class="prt-side">
      <div class="modal-title">Attendance Grid</div>
      <div class="modal-sub">${esc(ens.name || 'Ensemble')} · from MiKast</div>
      <div class="prt-sec"><div class="mi-label">Who</div>
        <select class="mi-select" id="agPart"><option value="">Everyone</option>${ens.parts.map(p => `<option value="${esc(p.id)}"${ag.part === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      </div>
      <div class="prt-sec"><div class="mi-label">Order</div>
        ${radio('agOrder', 'name', ag.order, 'By last name')}
        ${radio('agOrder', 'part', ag.order, `By ${esc(partsNoun().toLowerCase().replace(/s$/, ''))}`)}
      </div>
      <div class="prt-sec"><div class="mi-label">Dates</div>
        <select class="mi-select" id="agMode">${modes.map(([v, l]) => `<option value="${v}"${ag.mode === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
        ${ag.mode === 'day' ? `<select class="mi-select" id="agDay"${dates.length ? '' : ' disabled'}>${dates.length ? dates.map(d => `<option value="${d}"${d === ag.day ? ' selected' : ''}>${esc(attDateText(d))}${d === attToday() ? ' (today)' : ''}</option>`).join('') : '<option>No calls yet</option>'}</select>` : ''}
        ${ag.mode === 'custom' ? `<div class="ag-range"><input class="mi-input" type="date" id="agFrom" value="${esc(ag.from)}"><span>to</span><input class="mi-input" type="date" id="agTo" value="${esc(ag.to)}"></div>` : ''}
      </div>
      <div class="prt-sec"><div class="mi-label">Paper</div>
        <div class="seg" role="group">${['Letter', 'Legal'].map(o => `<button class="mi-btn seg-btn${ag.paper === o ? ' on' : ''}" data-agpaper="${o}">${o}</button>`).join('')}</div>
        <div class="f-hint">Landscape · about ${ag.paper === 'Legal' ? 30 : 22} calls across a page. ✓ in, T late, X excused, blank absent, shaded not called.</div>
      </div>
      ${probs.length ? `<div class="f-hint att-warn">${esc(probs.map(d => d.missing ? `${baseName(d.path)} can’t be found.` : d.error ? `${baseName(d.path)}: ${d.error}` : d.attError ? `${d.name}: ${d.attError}` : `${d.name}: save it once in MiKast, so its calls can be read.`).join(' '))}</div>` : ''}
      <div class="tb-fill"></div>
      <div class="prt-count" id="agCount"></div>
      <div class="modal-btns">
        <button class="mi-btn" id="agCancel">Cancel</button>
        <button class="mi-btn" id="agPrint">Print…</button>
        <button class="mi-btn mi-btn-go" id="agPdf" style="padding:9px 18px">Save PDF</button>
      </div>
    </div>
    <div class="prt-preview"><iframe id="prFrame" title="Preview"></iframe></div>`;
  agRefreshPreview();
}
function agRefreshPreview() {
  const frame = document.getElementById('prFrame');
  if (!frame) return;
  const n = agCalls().length;
  document.getElementById('agCount').textContent = `${n} call${n === 1 ? '' : 's'}`;
  document.getElementById('agPrint').disabled = !n;
  document.getElementById('agPdf').disabled = !n;
  frame.onload = () => {
    try {
      const d = frame.contentDocument;
      const pageW = (ag.paper === 'Legal' ? 13.2 : 10.2) * 96 + 40;
      const st = d.createElement('style');
      st.textContent = `@media screen { html { zoom: ${Math.min(1, (frame.clientWidth - 24) / pageW).toFixed(3)}; } body { background: #fff; padding: 12px; } }`;
      d.head.appendChild(st);
    } catch (_) {}
  };
  frame.srcdoc = agDocument();
}
async function agSavePdf() {
  if (!agCalls().length) return;
  if (!ensPath) {
    const ok = await ask('Save the Ensemble first?', 'The PDF goes into the Ensemble’s reports folder, so the Ensemble needs saving first.',
      [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
    if (!ok || !(await saveEns(false))) return;
  }
  const btn = document.getElementById('agPdf');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  const sp = agSpan();
  const name = `Attendance ${sp.file}${ag.part ? ' - ' + partName(ag.part) : ''}.pdf`;
  let r;
  try { r = await bridge.reports.savePdf(agDocument(), ensPath, name); } catch (err) { r = { error: cleanErr(err) }; }
  if (btn) { btn.disabled = false; btn.textContent = 'Save PDF'; }
  if (!r || r.error) { toast((r && r.error) || 'Could not save the PDF.', 'err'); return; }
  prClose();
  const ans = await ask(`Saved ${r.path.split(/[\\/]/).pop()}`, r.path, [
    { label: 'Close', value: '' }, { label: 'Show in Folder', value: 'reveal' }, { label: 'Open', value: 'open', cls: 'mi-btn-go' }], '');
  if (ans === 'open') bridge.reports.open(r.path);
  else if (ans === 'reveal') bridge.reports.reveal(r.path);
}
prBody.addEventListener('change', e => {
  if (!pr || !pr.grid) return;
  const t = e.target;
  if (t.id === 'agPart') ag.part = t.value;
  else if (t.name === 'agOrder') ag.order = t.value === 'part' ? 'part' : 'name';
  else if (t.id === 'agMode') { ag.mode = t.value; agSave(); agRenderDialog(); return; }
  else if (t.id === 'agDay') ag.day = t.value;
  else if (t.id === 'agFrom') ag.from = t.value;
  else if (t.id === 'agTo') ag.to = t.value;
  else return;
  agSave();
  agRefreshPreview();
});
prBody.addEventListener('click', e => {
  if (!pr || !pr.grid) return;
  const pb = e.target.closest('[data-agpaper]');
  if (pb) { ag.paper = pb.dataset.agpaper === 'Legal' ? 'Legal' : 'Letter'; agSave(); agRenderDialog(); return; }
  if (e.target.id === 'agCancel') prClose();
  else if (e.target.id === 'agPrint') prPrintNow();
  else if (e.target.id === 'agPdf') agSavePdf();
});

document.getElementById('miAttend').addEventListener('click', attOpenGrid);
// The Utilities item shows only in a file linked to MiKast (app.js renderKindUi calls this)
// It also keeps the view's watch in step when links are added, found or removed
function attMenuUi() {
  const el = document.getElementById('miAttend');
  if (el) el.hidden = !attLinked();
  if (!att.on) return;
  if (!attLinked()) { attStop(); return; }
  const now = attPathsOf().join('\n');
  if (now !== att.paths) attStart();
}
