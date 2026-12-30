'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: festivals (Phase 4, MiKhoral_Phase4_Plan.md)
   - The Festivals mode: festivals by school year (August start); a
     festival's dates, site, deadline, the MiKast groups students come
     from, its event types (the MSHSAA starter list) and its rules
   - Entries: vocal solos, piano solos, small and misc. ensembles (with
     students and the part each sings in the entry), and large
     ensembles (a choir); selections from the library or typed;
     accompanist, entry number, length, notes
   - The rule checks are festCheck() in khor-io.js; flags never block
   - Students view: every student with their entries and parts
   - Mark Performed logs each selection in the performance history
     with the students (so later years can be checked); Edit Again,
     Back to Planning, as with programs
   - Hand Out / Collect Festival Music (copies.js window)
   - Prints and CSV (print.js window): entry list, per student,
     accompanists
   - The title card's Festivals section, Add to Festival
   Loaded after programs.js.
   ════════════════════════════════════════════════════════════════════ */

//  festival = { id, name, schoolYear, site, notes, deadline:'YYYY-MM-DD'|'', dates:['YYYY-MM-DD'], groups:['linkId:groupId'],
//               status:'planning'|'performed', performedAt,
//               types:[{ id, name, kind:'vsolo'|'psolo'|'small'|'misc'|'large', min, max, sel, pml, voicing:[], code, limit }],
//               rules:{ r1:{ on, vsolo, psolo, small }, r2:{ on }, …, r5:{ on, code }, r11:{ on, max, perType:{ typeId: n } }, rP:{ on } },
//               entries:[{ id, typeId, name, entryNo, length, notes, notTraditional, choir, accomp,
//                          sel:[{ titleId } | { text, composer, publisher, pml }],
//                          students:[{ who:{ kind:'mikast', link, pid, name } | { kind:'typed', name }, part }] }] }
//  doc.festivalDefaults = { types, rules } | null
//  history from a festival: { …, festival:true, festivalId, entryId, students:[name], studentKeys:['link:pid'] }

// ── Reading a file ────────────────────────────────────────────────────
function intIn(v, lo, hi, def) { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def; }
function normalizeFestType(t, seen) {
  const id = typeof t.id === 'string' && t.id && !seen.has(t.id) ? t.id : uid();
  seen.add(id);
  const kind = FEST_KINDS.some(k => k.id === t.kind) ? t.kind : 'small';
  const min = intIn(t.min, 0, 99, 0), max = intIn(t.max, 0, 99, 0);
  return {
    id, name: str(t.name).trim() || 'Event', kind,
    min: festHasStudents(kind) ? min : 0, max: festHasStudents(kind) ? Math.max(max, min) : 0,
    sel: intIn(t.sel, 0, 9, 1), pml: intIn(t.pml, 0, 9, 0),
    voicing: (Array.isArray(t.voicing) ? t.voicing : splitTags(str(t.voicing))).map(v => str(v).trim()).filter(Boolean),
    code: str(t.code).trim(),
    pmlEvent: t.pmlEvent != null ? str(t.pmlEvent).trim() : festDefaultPmlEvent(t.name)     // 4b: the PML's event for this type
  };
}
function normalizeFestRules(raw) {
  const r = festStarterRules();
  const x = raw && typeof raw === 'object' ? raw : {};
  for (const k of Object.keys(r)) {
    const v = x[k];
    if (!v || typeof v !== 'object') continue;
    r[k].on = !!v.on;
    if (k === 'r1') ['vsolo', 'psolo', 'small'].forEach(n => { r.r1[n] = intIn(v[n], 0, 9, r.r1[n]); });
    if (k === 'r5') r.r5.code = str(v.code).trim();
    if (k === 'r11') {
      r.r11.max = intIn(v.max, 0, 99, 0);
      r.r11.perType = {};
      if (v.perType && typeof v.perType === 'object') for (const [id, n] of Object.entries(v.perType)) { const m = intIn(n, 0, 99, -1); if (m >= 0 && str(n) !== '') r.r11.perType[id] = m; }
    }
  }
  return r;
}
function normalizeFestSel(x, titleIds) {
  if (!x || typeof x !== 'object') return null;
  if (typeof x.titleId === 'string' && x.titleId) return titleIds.has(x.titleId) ? { titleId: x.titleId } : { text: 'A title (deleted from the library)', composer: '', publisher: '', pml: false };
  const text = str(x.text).trim();
  if (!text && !str(x.composer).trim()) return { text: '', composer: '', publisher: '', pml: false };
  const out = { text, composer: str(x.composer).trim(), publisher: str(x.publisher).trim(), pml: !!x.pml };
  if (str(x.arranger).trim()) out.arranger = str(x.arranger).trim();       // 4b: a piece picked from the PML
  if (str(x.pmlNo).trim()) out.pmlNo = str(x.pmlNo).trim();
  return out;
}
function normalizeFestWho(w) {
  if (!w || typeof w !== 'object') return null;
  if (w.kind === 'mikast' && str(w.link) && str(w.pid)) return { kind: 'mikast', link: str(w.link), pid: str(w.pid), name: str(w.name).trim() || '(no name)' };
  const name = str(w.name).trim();
  return name ? { kind: 'typed', name } : null;
}
function normalizeFestivals(raw, titleIds) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).filter(f => f && typeof f === 'object').map(f => {
    const tSeen = new Set();
    let types = (Array.isArray(f.types) ? f.types : []).filter(t => t && typeof t === 'object').map(t => normalizeFestType(t, tSeen));
    if (!types.length) types = festStarterTypes();
    const typeIds = new Set(types.map(t => t.id));
    const eSeen = new Set();
    const entries = (Array.isArray(f.entries) ? f.entries : []).filter(e => e && typeof e === 'object').map(e => {
      const id = typeof e.id === 'string' && e.id && !eSeen.has(e.id) ? e.id : uid();
      eSeen.add(id);
      const sKeys = new Set();
      return {
        id, typeId: typeIds.has(e.typeId) ? e.typeId : types[0].id,
        name: str(e.name).trim(), entryNo: str(e.entryNo).trim(), notes: str(e.notes),
        length: parseDuration(e.length) != null ? fmtDuration(parseDuration(e.length)) : '',
        notTraditional: !!e.notTraditional, choir: str(e.choir).trim(), accomp: str(e.accomp).trim(),
        sel: (Array.isArray(e.sel) ? e.sel : []).map(x => normalizeFestSel(x, titleIds)).filter(Boolean),
        students: (Array.isArray(e.students) ? e.students : []).map(s => {
          const who = normalizeFestWho(s && s.who);
          if (!who) return null;
          const k = studentKeyOf({ who });
          if (sKeys.has(k)) return null;
          sKeys.add(k);
          return { who, part: str(s.part).trim() };
        }).filter(Boolean)
      };
    });
    const id = typeof f.id === 'string' && f.id && !seen.has(f.id) ? f.id : uid();
    seen.add(id);
    return {
      id, name: str(f.name).trim() || 'Festival', schoolYear: str(f.schoolYear).trim(), site: str(f.site), notes: str(f.notes),
      deadline: /^\d{4}-\d{2}-\d{2}$/.test(str(f.deadline)) ? f.deadline : '',
      dates: (Array.isArray(f.dates) ? f.dates : []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(str(d))),
      groups: (Array.isArray(f.groups) ? f.groups : []).map(str).filter(Boolean),
      status: f.status === 'performed' ? 'performed' : 'planning', performedAt: str(f.performedAt),
      types, rules: normalizeFestRules(f.rules), entries
    };
  });
}
function normalizeFestivalDefaults(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.types) || !raw.types.length) return null;
  const seen = new Set();
  return { types: raw.types.filter(t => t && typeof t === 'object').map(t => normalizeFestType(t, seen)), rules: normalizeFestRules(raw.rules) };
}

// ── Festivals ─────────────────────────────────────────────────────────
function festivalById(id) { return doc.festivals.find(f => f.id === id) || null; }
function festFirstDate(f) { return f.dates.slice().sort()[0] || ''; }
function festYear(f) { return f.schoolYear || schoolYearOf(festFirstDate(f)) || ''; }
function festTypeOf(f, e) { return f.types.find(t => t.id === e.typeId) || null; }
function festLocked(f) { return f.status === 'performed' && !fst.unlocked.has(f.id); }
function sortedFestivals() {
  return doc.festivals.slice().sort((a, b) => festYear(b).localeCompare(festYear(a)) || (festFirstDate(b) || '9').localeCompare(festFirstDate(a) || '9') || a.name.localeCompare(b.name));
}
function festDatesText(f) { return f.dates.slice().sort().map(fmtDate).join(' · '); }
// MiKast people by key, for one render (mkPersonByKey builds the whole list each call)
let festPeople = null;
function festPeopleMap() { if (!festPeople) festPeople = new Map(mkPeople().map(p => [p.key, p])); return festPeople; }
function festPerson(s) { return s.who.kind === 'mikast' ? festPeopleMap().get(`${s.who.link}:${s.who.pid}`) || null : null; }
// A student's name now (MiKast's current name, kept in the entry too)
function festStudentName(s) {
  const p = festPerson(s);
  if (p && p.name !== s.who.name) s.who.name = p.name;
  return s.who.name;
}
function festEntryLabel(f, e) {
  const t = festTypeOf(f, e);
  if (e.name) return e.name;
  if (t && t.kind === 'large') return e.choir || t.name;
  if (t && (t.kind === 'vsolo' || t.kind === 'psolo') && e.students.length) return `${t.name}: ${festStudentName(e.students[0])}`;
  return t ? t.name : 'Entry';
}
function festSelName(x) { const t = x.titleId ? titleById(x.titleId) : null; return t ? (titleName(t) || '(untitled)') : x.text || '(no title)'; }
function festSelCredits(x) { const t = x.titleId ? titleById(x.titleId) : null; return t ? creditLine(t) : [firstLast(x.composer || ''), x.arranger ? 'arr. ' + firstLast(x.arranger) : ''].filter(Boolean).join(', '); }
// On the PML: the imported list when there is one (4b), else any letter or digit in the field
function festSelPml(f, x) {
  const t = x.titleId ? titleById(x.titleId) : null;
  return pmlSelInfo(x, t ? { pml: valOf(t, 'prescribed') } : null, pmlIdx(), f.rules.r5.code);
}
function festSelOnPml(f, x) { return festSelPml(f, x).on; }
// The PML number(s) of a selection, for the CSV and the prints
function festSelPmlNo(f, x) {
  const i = festSelPml(f, x);
  if (i.known.length) return i.known.map(p => p.no).join(', ');
  if (x.titleId) { const n = pmlNumsIn(valOf(titleById(x.titleId), 'prescribed')); if (n.length) return n.join(', '); }
  return x.pmlNo || '';
}
function festEntrySecs(e) {
  if (e.length) return parseDuration(e.length);
  let sum = 0, any = false;
  e.sel.forEach(x => { const t = x.titleId ? titleById(x.titleId) : null; const s = t ? parseDuration(valOf(t, 'length')) : null; if (s != null) { sum += s; any = true; } });
  return any ? sum : null;
}
// The checks (khor-io.js festCheck) with this library's titles, MiKast and history
function festChecks(f) {
  const tinfo = new Map();
  const title = id => {
    if (!tinfo.has(id)) {
      const t = titleById(id);
      tinfo.set(id, t ? { name: titleName(t) || '(untitled)', voicing: roleText(t, 'voicing'), pml: valOf(t, 'prescribed') } : null);
    }
    return tinfo.get(id);
  };
  const year = festYear(f);
  const yearEntries = [];
  doc.festivals.filter(x => festYear(x) === year).forEach(x => x.entries.forEach(e => { const type = festTypeOf(x, e); if (type) yearEntries.push({ fest: { id: x.id, name: x.name }, entry: Object.assign({}, e, { name: festEntryLabel(x, e) }), type }); }));
  const env = {
    title, yearEntries, history: doc.history, pml: pmlIdx(),
    student: s => { const p = festPerson(s); return { name: festStudentName(s), active: p ? p.active : null }; }
  };
  return festCheck(Object.assign({}, f, { schoolYear: year, entries: f.entries.map(e => Object.assign({}, e, { name: festEntryLabel(f, e) })) }), env);
}

// History from a performed festival: one entry per library selection of each entry, with the students
function syncFestivalHistory(f) {
  doc.history = doc.history.filter(h => h.festivalId !== f.id);
  if (f.status === 'performed') {
    const date = festFirstDate(f) || f.performedAt || isoToday();
    f.entries.forEach(e => {
      const type = festTypeOf(f, e);
      const students = e.students.map(festStudentName);
      const keys = e.students.filter(s => s.who.kind === 'mikast').map(s => `${s.who.link}:${s.who.pid}`);
      const choir = type && type.kind === 'large' ? (e.choir || type.name) : festEntryLabel(f, e);
      const done = new Set();
      e.sel.forEach(x => {
        if (!x.titleId || !titleById(x.titleId) || done.has(x.titleId)) return;
        done.add(x.titleId);
        doc.history.push({ id: uid(), titleId: x.titleId, date, choirs: [choir], event: f.name, programId: '', festival: true, festivalId: f.id, entryId: e.id, students, studentKeys: keys });
      });
    });
  }
  historyChanged();
}
// A title deleted from the library (library.js deleteTitle): its selections keep the name as typed text
function festivalsForgetTitle(t) {
  const name = titleName(t) || 'A title';
  const comp = roleText(t, 'composer'), pub = roleText(t, 'publisher');
  doc.festivals.forEach(f => f.entries.forEach(e => {
    e.sel = e.sel.map(x => x.titleId === t.id ? { text: name + ' (deleted from the library)', composer: comp, publisher: pub, pml: false } : x);
  }));
}
function festivalsUsing(t) {
  const out = [];
  doc.festivals.forEach(f => f.entries.forEach(e => { if (e.sel.some(x => x.titleId === t.id)) out.push({ f, e }); }));
  return out;
}
function newFestival(name) {
  const d = doc.festivalDefaults;
  return {
    id: uid(), name: name || 'New Festival', schoolYear: '', site: '', notes: '', deadline: '', dates: [], groups: [],
    status: 'planning', performedAt: '',
    types: JSON.parse(JSON.stringify(d ? d.types : festStarterTypes())),
    rules: JSON.parse(JSON.stringify(d ? d.rules : festStarterRules())),
    entries: []
  };
}
// The next entry name of a type: "SSA Trio A", "SSA Trio B"… (solos and large ensembles go by the student or choir)
function nextEntryName(f, type) {
  if (type.kind !== 'small' && type.kind !== 'misc') return '';
  const used = new Set(f.entries.filter(e => e.typeId === type.id).map(e => fold(e.name)));
  for (let i = 0; i < 26; i++) { const n = `${type.name} ${String.fromCharCode(65 + i)}`; if (!used.has(fold(n))) return n; }
  return type.name;
}

// ── The Festivals view ────────────────────────────────────────────────
const festListEl = document.getElementById('festList');
const festCardEl = document.getElementById('festCard');
const fst = { selId: null, openEntry: null, view: 'entries', open: { types: false, rules: false }, q: {}, unlocked: new Set(), flagged: false };
function festReset() { fst.selId = null; fst.openEntry = null; fst.view = 'entries'; fst.open = { types: false, rules: false }; fst.q = {}; fst.unlocked = new Set(); fst.flagged = false; }
function renderFestivals() {
  festPeople = null;
  if (fst.selId && !festivalById(fst.selId)) fst.selId = null;
  if (!fst.selId && doc.festivals.length) fst.selId = sortedFestivals()[0].id;
  renderFestList();
  renderFestCard();
  updateFestPrintItem();
}
function updateFestPrintItem() {
  const el = document.getElementById('miFestPrint');
  if (el) el.hidden = !(mode === 'festivals' && !!festivalById(fst.selId));
}
function printCurrentFestival() {
  const f = mode === 'festivals' && festivalById(fst.selId);
  if (!f) { toast('Open a festival in the Festivals view first.', 'note'); return; }
  openFestPrint(f);
}
document.getElementById('miFestPrint').addEventListener('click', printCurrentFestival);
function renderFestList() {
  document.getElementById('festCount').textContent = plural(doc.festivals.length, 'festival');
  let year = null, html = '';
  sortedFestivals().forEach(f => {
    const y = festYear(f) || 'No school year';
    if (y !== year) { html += `<div class="pg-year">${esc(y)}</div>`; year = y; }
    html += `<div class="t-row pg-row${f.id === fst.selId ? ' sel' : ''}" data-fssel="${esc(f.id)}">
      <span class="pg-mark${f.status === 'performed' ? ' done' : ''}" title="${f.status === 'performed' ? 'Performed' : 'Planning'}">${f.status === 'performed' ? '✓' : '○'}</span>
      <span class="t-name">${esc(f.name)}</span>
      <span class="t-meta">${esc(festFirstDate(f) ? fmtDate(festFirstDate(f)) : 'no date')} · ${plural(f.entries.length, 'entry', 'entries')}${(() => { const n = f.entries.length ? festChecks(f).hard : 0; return n ? ` · <span class="fe-flagn">${plural(n, 'flag')}</span>` : ''; })()}</span></div>`;
  });
  festListEl.innerHTML = html || '<div class="f-hint" style="padding:14px">No festivals yet: <b>+ Festival</b> starts one.</div>';
}
festListEl.addEventListener('click', e => {
  const row = e.target.closest('[data-fssel]');
  if (!row) return;
  fst.selId = row.dataset.fssel;
  fst.openEntry = null; fst.q = {};
  renderFestivals();
});

function renderFestCard() {
  festPeople = null;
  const f = festivalById(fst.selId);
  if (!f) {
    festCardEl.innerHTML = `<div class="card-empty"><div>${doc.festivals.length ? 'Click a festival to see and change it.' : 'A festival: its solo and ensemble entries, the students and their parts, the selections, and the rules each entry is checked against.<br><br><b>+ Festival</b> starts one.'}</div></div>`;
    festCardEl.dataset.id = '';
    return;
  }
  festCardEl.dataset.id = f.id;
  const lock = festLocked(f);
  const dis = lock ? ' disabled' : '';
  const chk = festChecks(f);
  const year = festYear(f);
  const late = f.deadline && f.status === 'planning' && f.deadline < isoToday();
  const groups = mkGroups();
  const used = new Set(f.groups);
  const rulesOn = FEST_RULES.filter(r => f.rules[r.id] && f.rules[r.id].on).length;
  const libSels = new Set(f.entries.flatMap(e => e.sel.filter(x => x.titleId).map(x => x.titleId))).size;
  festCardEl.innerHTML = `
    <div class="card-head pg-head">
      <div class="card-head-text">
        <input class="mi-input pg-name" data-ff="name" value="${esc(f.name)}" spellcheck="true" placeholder="Festival name">
        <div class="card-role">${f.status === 'performed' ? `<span class="pg-done">Performed</span>${lock ? ' · locked' : ' · editing'}` : 'Planning'} · ${esc(year || 'no school year')} · ${plural(f.entries.length, 'entry', 'entries')}${chk.hard ? ` · <span class="fe-flagn">${plural(chk.hard, 'flag')}</span>` : ''}${chk.soft ? ` · ${chk.soft} to check` : ''}</div>
      </div>
      <div class="pg-status">${f.status === 'performed'
        ? `${lock ? '<button class="mi-btn sm-btn" data-fa="edit" title="Change a performed festival: its history follows">Edit Again</button>' : '<button class="mi-btn sm-btn" data-fa="lock">Done Editing</button>'}<button class="mi-btn sm-btn" data-fa="planning" title="Take its performances out of the history">Back to Planning</button>`
        : `<button class="mi-btn mi-btn-go sm-btn" data-fa="performed" title="Log each selection in the performance history with its students, and lock the festival"${libSels ? '' : ' disabled'}>Mark Performed</button>`}</div>
    </div>
    <div class="f-row top"><span class="mi-label">Dates</span><div class="pg-dates">
      ${f.dates.map((d, i) => `<div class="pg-date"><input class="mi-input date-in" type="date" data-fd="${i}" value="${esc(d)}"${dis}><button class="mi-btn sm-btn x-btn" data-fa="deldate" data-i="${i}" title="Take this date off"${dis}>✕</button></div>`).join('')}
      <button class="t-link" data-fa="adddate"${dis}>+ Date</button></div></div>
    <div class="f-row"><span class="mi-label">Site</span><input class="mi-input" data-ff="site" value="${esc(f.site)}" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">School year</span><div class="f-val"><input class="mi-input pg-year-in" data-ff="schoolYear" value="${esc(f.schoolYear)}" placeholder="${esc(schoolYearOf(festFirstDate(f)) || '2026-27')}" spellcheck="false"><span class="f-hint inline">${f.schoolYear ? '' : 'from the first date (August start)'}</span></div></div>
    <div class="f-row"><span class="mi-label">Entry deadline</span><div class="f-val"><input class="mi-input date-in fe-deadline${late ? ' late' : ''}" type="date" data-ff="deadline" value="${esc(f.deadline)}">${late ? '<span class="f-hint inline warn">passed</span>' : ''}</div></div>
    <div class="f-row top"><span class="mi-label">Students from</span><div>
      <div class="pg-choirs">${f.groups.map(k => { const g = groups.find(x => x.key === k); return `<span class="pg-choir${g ? ' mk' : ''}"><span class="pg-choir-t">${esc(g ? g.name : 'a MiKast group not found')}</span><button class="pg-choir-x" data-fa="delgroup" data-g="${esc(k)}" title="Take this group off"${dis}>✕</button></span>`; }).join('')}
        <select class="mi-select pg-add-choir" data-fa="addgroup"${dis}><option value="">+ Group…</option>${groups.filter(g => !used.has(g.key)).map(g => `<option value="${esc(g.key)}">${esc(g.name)}${doc.mikastLinks.length > 1 ? ' · ' + esc(g.linkName) : ''}</option>`).join('')}</select></div>
      <div class="f-hint">${doc.mikastLinks.length ? 'Students in these MiKast groups come first when adding students to an entry.' : 'Link a MiKast file (Fields ▸ library card) to pick students from it; names can also be typed.'}</div></div></div>
    <div class="f-row top"><span class="mi-label">Notes</span><textarea class="mi-input" data-ff="notes" rows="2">${esc(f.notes)}</textarea></div>

    <div class="sec fe-fold">
      <button class="sec-head fe-fold-head" data-fa="fold" data-k="types"><span class="fe-caret">${fst.open.types ? '▾' : '▸'}</span><span class="sec-title">Event types</span><span class="sec-count">${plural(f.types.length, 'type')}</span></button>
      ${fst.open.types ? festTypesHtml(f, lock) : ''}
    </div>
    <div class="sec fe-fold">
      <button class="sec-head fe-fold-head" data-fa="fold" data-k="rules"><span class="fe-caret">${fst.open.rules ? '▾' : '▸'}</span><span class="sec-title">Rules</span><span class="sec-count">${rulesOn} of ${FEST_RULES.length} on</span></button>
      ${fst.open.rules ? festRulesHtml(f, lock) : ''}
    </div>

    <div class="sec">
      <div class="sec-head"><span class="sec-title">Entries</span><span class="sec-count">${plural(f.entries.length, 'entry', 'entries')}${chk.hard ? ` · <span class="fe-flagn">${plural(chk.hard, 'flag')}</span>` : ''}</span>
        <div class="tb-fill"></div>
        <div class="seg"><button class="mi-btn seg-btn${fst.view === 'entries' ? ' on' : ''}" data-fa="view" data-v="entries">Entries</button><button class="mi-btn seg-btn${fst.view === 'students' ? ' on' : ''}" data-fa="view" data-v="students">Students</button></div></div>
      ${lock ? '<div class="f-hint">Performed: the festival is locked. <b>Edit Again</b> to change it (its history follows).</div>' : ''}
      ${fst.view === 'students' ? festStudentsHtml(f, chk) : festEntriesHtml(f, chk, lock)}
    </div>

    <div class="sec">
      <div class="sec-head"><span class="sec-title">Music</span></div>
      <div class="sec-btns">
        <button class="mi-btn mi-btn-go sm-btn" data-fa="handout" title="Each entry’s selections to each of its students, a copy each"${libSels ? '' : ' disabled'}>Hand Out Festival Music…</button>
        <button class="mi-btn mi-btn-go sm-btn" data-fa="collect" title="Check in the entries’ selections from their students"${libSels ? '' : ' disabled'}>Collect Festival Music…</button>
      </div>
      <div class="f-hint">The entry list, the per-student list, the accompanist list and the CSV: File ▸ Print Festival… (Ctrl+P).</div>
    </div>
    <div class="card-foot">
      <div class="fe-foot-l"><button class="mi-btn" data-fa="dup" title="A copy of this festival’s event types, rules and groups (no entries), for next year">Duplicate</button>
        <button class="mi-btn" data-fa="defaults" title="New festivals start from this festival’s event types and rules">Save Rules as Library Default</button></div>
      <button class="mi-btn mi-btn-stop" data-fa="delete">Delete Festival</button>
    </div>`;
}

// ── Event types and rules ─────────────────────────────────────────────
function festTypesHtml(f, lock) {
  const dis = lock ? ' disabled' : '';
  const r11 = f.rules.r11;
  const rows = f.types.map(t => {
    const n = f.entries.filter(e => e.typeId === t.id).length;
    const id = esc(t.id);
    const stu = festHasStudents(t.kind);
    return `<div class="ft-row">
      <input class="mi-input" data-ft="name" data-t="${id}" value="${esc(t.name)}" spellcheck="false"${dis}>
      <select class="mi-select" data-ft="kind" data-t="${id}"${dis}>${FEST_KINDS.map(k => `<option value="${k.id}"${t.kind === k.id ? ' selected' : ''}>${esc(k.label)}</option>`).join('')}</select>
      <span class="ft-size">${stu ? `<input class="mi-input ft-num" data-ft="min" data-t="${id}" value="${t.min || ''}" title="Fewest singers"${dis}>–<input class="mi-input ft-num" data-ft="max" data-t="${id}" value="${t.max || ''}" title="Most singers"${dis}>` : '<span class="f-hint">a choir</span>'}</span>
      <input class="mi-input ft-num" data-ft="sel" data-t="${id}" value="${t.sel}" title="Selections performed"${dis}>
      <input class="mi-input ft-num" data-ft="pml" data-t="${id}" value="${t.pml}" title="How many must be on the PML"${dis}>
      <input class="mi-input" data-ft="voicing" data-t="${id}" value="${esc(t.voicing.join(', '))}" placeholder="any" title="The literature’s minimum voicing: SSA, SSAA… (more divisions pass); 2-part for misc. types" spellcheck="false"${dis}>
      ${festPmlEventHtml(t, dis)}
      <input class="mi-input" data-ft="code" data-t="${id}" value="${esc(t.code)}" placeholder="code" title="The festival’s event code, for the CSV" spellcheck="false"${dis}>
      <input class="mi-input ft-num" data-ft="limit" data-t="${id}" value="${r11.perType[t.id] != null ? r11.perType[t.id] : ''}" placeholder="${r11.max || '–'}" title="Entries per school for this type (rule 11; blank: the rule’s limit)"${dis}>
      <span class="ft-used" title="Entries of this type">${n || ''}</span>
      <button class="mi-btn sm-btn x-btn" data-fa="deltype" data-t="${id}" title="${n ? 'Used by entries: move them to another type first' : 'Delete this event type'}"${n || lock ? ' disabled' : ''}>✕</button></div>`;
  }).join('');
  return `<div class="ft-list">
    <div class="ft-row ft-head"><span>Event type</span><span>Kind</span><span>Singers</span><span>Sel.</span><span>PML</span><span>Literature at least</span><span>PML event</span><span>Code</span><span>Limit</span><span></span><span></span></div>
    ${rows}</div>
    <div class="cc-actions"><button class="t-link" data-fa="addtype"${dis}>+ Event type</button>
      <span class="f-hint inline">Sel. = selections performed; PML = how many must be on the Prescribed Graded Music List; Limit = entries per school (rule 11); PML event = the event this type is on the PML list (rule 5 checks a selection is listed for it).</span></div>`;
}
// The PML event of a type: a list of the imported list's events (all of them, always), or typed with no list
function festPmlEventHtml(t, dis) {
  const idx = pmlIdx();
  const id = esc(t.id);
  if (!idx) return `<input class="mi-input" data-ft="pmlEvent" data-t="${id}" value="${esc(t.pmlEvent)}" placeholder="—" title="The event’s name on the PML (used once the list is imported: Utilities ▸ PML List…)" spellcheck="false"${dis}>`;
  const evs = idx.events.slice().sort();
  const list = t.pmlEvent && !evs.some(x => fold(x) === fold(t.pmlEvent)) ? [t.pmlEvent].concat(evs) : evs;
  return `<select class="mi-select" data-ft="pmlEvent" data-t="${id}" title="The event this type is on the PML list"${dis}><option value=""${t.pmlEvent ? '' : ' selected'}>— none</option>${list.map(x => `<option value="${esc(x)}"${fold(x) === fold(t.pmlEvent) && t.pmlEvent ? ' selected' : ''}>${esc(x)}${evs.includes(x) ? '' : ' (not on the list)'}</option>`).join('')}</select>`;
}
function festRulesHtml(f, lock) {
  const dis = lock ? ' disabled' : '';
  const r = f.rules;
  const num = (k, v, title) => `<input class="mi-input ft-num" data-fr="${k}" value="${v}" title="${esc(title)}"${dis}>`;
  return `<div class="fr-list">${FEST_RULES.map(x => {
    let set = '';
    if (x.id === 'r1') set = `<span class="fr-set">${num('r1.vsolo', r.r1.vsolo, 'Vocal solos per student')} vocal solo · ${num('r1.psolo', r.r1.psolo, 'Piano solos per student')} piano solo · ${num('r1.small', r.r1.small, 'Small ensembles per student')} small ensembles</span>`;
    if (x.id === 'r5') set = `<span class="fr-set">List code <input class="mi-input fr-code" data-fr="r5.code" value="${esc(r.r5.code)}" placeholder="any" title="Blank: any letter or number in the Prescribed list field counts (a “.” doesn’t)" spellcheck="false"${dis}></span>`;
    if (x.id === 'r11') set = `<span class="fr-set">${num('r11.max', r.r11.max || '', 'Entries per school for every event type (a type’s own limit is in the Event types list)')} per event type</span>`;
    return `<div class="fr-row"><label class="f-check"><input type="checkbox" data-fr-on="${x.id}"${r[x.id].on ? ' checked' : ''}${dis}> ${esc(x.label)}</label>${set}<div class="f-hint">${esc(x.hint)}</div></div>`;
  }).join('')}</div>`;
}

// ── Entries ───────────────────────────────────────────────────────────
function festEntriesHtml(f, chk, lock) {
  let html = '';
  f.types.forEach(t => {
    let list = f.entries.filter(e => e.typeId === t.id);
    if (fst.flagged) list = list.filter(e => (chk.entries.get(e.id) || []).some(x => !x.soft));
    if (!list.length) return;
    html += `<div class="fe-type">${esc(t.name)}<span>${esc(festKindLabel(t.kind))}${t.code ? ' · ' + esc(t.code) : ''}</span></div>`;
    list.forEach((e, i) => { html += festEntryRowHtml(f, e, i, chk.entries.get(e.id) || [], lock); });
  });
  const nFlagged = f.entries.filter(e => (chk.entries.get(e.id) || []).some(x => !x.soft)).length;
  return `<div class="cc-actions fe-tools"><label class="f-check"><input type="checkbox" data-fa-flagged="1"${fst.flagged ? ' checked' : ''}> Show only flagged (${nFlagged})</label></div>
    <div class="pi-list">${html || `<div class="f-hint">${fst.flagged ? 'No entries with flags.' : 'No entries yet: add one below.'}</div>`}</div>
    ${lock ? '' : `<div class="pi-add fe-add"><select class="mi-select" data-fa="addentry"><option value="">+ Entry…</option>${f.types.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select></div>`}`;
}
function festEntryRowHtml(f, e, i, flags, lock) {
  const t = festTypeOf(f, e);
  const open = fst.openEntry === e.id;
  const who = t && t.kind === 'large' ? (e.choir || 'no choir yet') : e.students.map(s => `${festStudentName(s)}${s.part ? ' (' + s.part + ')' : ''}`).join(', ') || 'no students yet';
  const sels = e.sel.map(x => festSelName(x)).join(' · ');
  const secs = festEntrySecs(e);
  const hard = flags.filter(x => !x.soft), soft = flags.filter(x => x.soft);
  return `<div class="pi-row fe-row${open ? ' open' : ''}${hard.length ? ' flagged' : ''}" data-fe-row="${esc(e.id)}">
      <span class="pi-num">${esc(e.entryNo || String(i + 1))}</span>
      <div class="pi-main" data-fe-open="${esc(e.id)}" title="Click to ${open ? 'close' : 'change'} it">
        <div class="pi-title">${esc(festEntryLabel(f, e))}</div>
        <div class="pi-sub">${esc(who)}${e.accomp ? ' · Accomp.: ' + esc(e.accomp) : ''}</div>
        <div class="pi-sub fe-sels">${sels ? esc(sels) : '<i>no selections yet</i>'}</div>
        ${hard.length || soft.length ? `<div class="pi-flags">${hard.map(x => `<span class="pi-flag fe-flag" title="${esc(festRuleLabel(x.r))}">${esc(x.text)}</span>`).join('')}${soft.map(x => `<span class="pi-flag k-length" title="${esc(festRuleLabel(x.r))}">${esc(x.text)}</span>`).join('')}</div>` : ''}
      </div>
      <span class="pi-len${secs == null ? ' warn' : ''}">${secs == null ? '–:––' : fmtDuration(secs)}</span>
      ${lock ? '<span></span>' : `<span class="pi-btns"><button class="mi-btn sm-btn" data-fa="dupentry" data-e="${esc(e.id)}" title="Another entry like this one (selections and accompanist, no students)">⧉</button><button class="mi-btn sm-btn x-btn" data-fa="delentry" data-e="${esc(e.id)}" title="Delete this entry">✕</button></span>`}
    </div>
    ${open ? festEntryDetailHtml(f, e, lock) : ''}`;
}
function festRuleLabel(r) { const x = FEST_RULES.find(y => y.id === r); return x ? `Rule ${r.replace('r', '')}: ${x.label}` : ''; }
function festEntryDetailHtml(f, e, lock) {
  const dis = lock ? ' disabled' : '';
  const t = festTypeOf(f, e);
  const id = esc(e.id);
  const want = t ? Math.max(t.sel, 1) : 1;
  const stu = !t || festHasStudents(t.kind);
  const choirNames = [...new Set(mkGroups().map(g => g.name).concat(doc.programs.flatMap(p => p.choirs.map(c => c.name))))].sort();
  const accNames = [...new Set(doc.festivals.flatMap(x => x.entries.map(y => y.accomp)).filter(Boolean).concat(mkPeople().filter(p => p.active).map(p => p.name)))].sort();
  const parts = ['S1', 'S2', 'A1', 'A2', 'T1', 'T2', 'B1', 'B2', 'Soprano', 'Alto', 'Tenor', 'Baritone', 'Bass', 'Piano'];
  const selRows = e.sel.map((x, i) => {
    const tt = x.titleId ? titleById(x.titleId) : null;
    const pmlOn = festSelOnPml(f, x);
    if (tt) {
      const fit = t && t.voicing.length ? voicingFits(roleText(tt, 'voicing'), t.voicing) : 'ok';
      return `<div class="fe-sel"><span class="pi-num">${i + 1}</span><div class="fe-sel-main"><div class="fe-sel-t">${esc(titleName(tt) || '(untitled)')}<span class="pi-tid">${esc(tt.tid)}</span></div>
        <div class="pi-sub">${esc([creditLine(tt), roleText(tt, 'voicing'), str(valOf(tt, 'length'))].filter(Boolean).join(' · '))} · ${pmlOn ? `<span class="fe-pml on">PML ${esc(festSelPmlNo(f, x) || roleText(tt, 'prescribed'))}</span>` : '<span class="fe-pml">not on the PML</span>'}${fit === 'no' ? ' · <span class="warn">voicing</span>' : ''}</div></div>
        <span class="pi-btns"><button class="t-link" data-fa="showtitle" data-tid="${esc(tt.id)}">show</button>${i ? `<button class="mi-btn sm-btn" data-fa="selup" data-e="${id}" data-i="${i}" title="Earlier"${dis}>▲</button>` : ''}<button class="mi-btn sm-btn x-btn" data-fa="delsel" data-e="${id}" data-i="${i}" title="Take this selection off"${dis}>✕</button></span></div>`;
    }
    return `<div class="fe-sel typed"><span class="pi-num">${i + 1}</span><div class="fe-sel-typed">
        <input class="mi-input" data-fx="text" data-e="${id}" data-i="${i}" value="${esc(x.text)}" placeholder="Title" spellcheck="true"${dis}>
        <input class="mi-input" data-fx="composer" data-e="${id}" data-i="${i}" value="${esc(x.composer)}" placeholder="Composer" spellcheck="false"${dis}>
        <input class="mi-input" data-fx="publisher" data-e="${id}" data-i="${i}" value="${esc(x.publisher)}" placeholder="Publisher" spellcheck="false"${dis}>
        <label class="f-check"><input type="checkbox" data-fx="pml" data-e="${id}" data-i="${i}"${x.pml ? ' checked' : ''}${dis}> On the PML${x.pmlNo ? ` <span class="fe-pml on">#${esc(x.pmlNo)}</span>` : ''}</label></div>
      <span class="pi-btns"><button class="t-link" data-fa="wishsel" data-e="${id}" data-i="${i}" title="A wish-list line to buy it (Orders)">buy</button>${i ? `<button class="mi-btn sm-btn" data-fa="selup" data-e="${id}" data-i="${i}" title="Earlier"${dis}>▲</button>` : ''}<button class="mi-btn sm-btn x-btn" data-fa="delsel" data-e="${id}" data-i="${i}" title="Take this selection off"${dis}>✕</button></span></div>`;
  }).join('');
  const qSel = fst.q['sel:' + e.id] || '', qStu = fst.q['stu:' + e.id] || '';
  return `<div class="pi-detail fe-detail">
    <div class="f-row"><span class="mi-label">Event type</span><select class="mi-select" data-fe="typeId" data-e="${id}"${dis}>${f.types.map(x => `<option value="${esc(x.id)}"${x.id === e.typeId ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
    <div class="f-row"><span class="mi-label">Name</span><input class="mi-input" data-fe="name" data-e="${id}" value="${esc(e.name)}" placeholder="${esc(festEntryLabel(f, Object.assign({}, e, { name: '' })))}" spellcheck="false"${dis}></div>
    ${t && t.kind === 'large' ? `<div class="f-row"><span class="mi-label">Choir</span><input class="mi-input" data-fe="choir" data-e="${id}" value="${esc(e.choir)}" list="feChoirs" placeholder="Concert Choir" spellcheck="false"${dis}><datalist id="feChoirs">${choirNames.map(n => `<option value="${esc(n)}">`).join('')}</datalist></div>` : ''}
    <div class="f-row top"><span class="mi-label">Selections</span><div>
      <div class="fe-sel-list">${selRows || '<div class="f-hint">None yet.</div>'}</div>
      ${lock ? '' : `<div class="fe-search"><input class="mi-input" data-fq="sel" data-e="${id}" value="${esc(qSel)}" placeholder="${e.sel.length < want ? 'Add a selection: type part of its name, then Enter or click' : 'Another selection (the event has ' + want + ')'}" spellcheck="false" autocomplete="off">
        <button class="mi-btn sm-btn" data-fa="addtyped" data-e="${id}" title="A selection that isn’t in the library (a piano solo, music borrowed)">Type One…</button></div>
        <div class="pi-results" data-fqr="sel:${id}">${festSelResultsHtml(f, e)}</div>`}</div></div>
    ${stu ? `<div class="f-row top"><span class="mi-label">Students</span><div>
      <div class="fe-stu-list">${e.students.map((s, i) => { const p = festPerson(s); return `<div class="fe-stu"><span class="fe-stu-n">${esc(festStudentName(s))}${s.who.kind === 'typed' ? ' <span class="f-hint inline">typed</span>' : p && !p.active ? ' <span class="f-hint inline warn">inactive</span>' : !p && doc.mikastLinks.length ? ' <span class="f-hint inline">not found in MiKast</span>' : ''}</span>
          <select class="mi-select fe-part" data-fp="${i}" data-e="${id}" title="The part sung in this entry"${dis}>${partOptions(parts, s.part)}</select>
          <button class="mi-btn sm-btn x-btn" data-fa="delstu" data-e="${id}" data-i="${i}" title="Take this student off"${dis}>✕</button></div>`; }).join('') || '<div class="f-hint">None yet.</div>'}</div>
      ${lock ? '' : `<div class="fe-search"><input class="mi-input" data-fq="stu" data-e="${id}" value="${esc(qStu)}" placeholder="Add a student: a name or a student ID, then Enter or click" spellcheck="false" autocomplete="off"></div>
        <div class="pi-results" data-fqr="stu:${id}">${festStuResultsHtml(f, e)}</div>`}
      <div class="f-hint">The part starts from the MiKast section; change it for this entry.</div></div></div>` : ''}
    ${t && t.kind !== 'psolo' ? `<div class="f-row"><span class="mi-label">Accompanist</span><input class="mi-input" data-fe="accomp" data-e="${id}" value="${esc(e.accomp)}" list="feAccomp" placeholder="none (a cappella)" spellcheck="false"${dis}><datalist id="feAccomp">${accNames.map(n => `<option value="${esc(n)}">`).join('')}</datalist></div>` : ''}
    <div class="f-row"><span class="mi-label">Entry number</span><div class="f-val"><input class="mi-input num-in" data-fe="entryNo" data-e="${id}" value="${esc(e.entryNo)}" placeholder="—" spellcheck="false"><span class="f-hint inline">the festival’s number, once assigned</span></div></div>
    <div class="f-row"><span class="mi-label">Length</span><div class="f-val"><input class="mi-input num-in" data-fe="length" data-e="${id}" value="${esc(e.length)}" placeholder="${esc(festEntrySecs(Object.assign({}, e, { length: '' })) != null ? fmtDuration(festEntrySecs(Object.assign({}, e, { length: '' }))) : 'm:ss')}" spellcheck="false"${dis}><span class="f-hint inline">blank: the selections’ Lengths added up</span></div></div>
    ${t && t.kind === 'misc' ? `<div class="f-row"><span class="mi-label">Voicing</span><label class="f-check"><input type="checkbox" data-fe="notTraditional" data-e="${id}"${e.notTraditional ? ' checked' : ''}${dis}> Not the traditional voicing of a listed ensemble (clears rule 10)</label></div>` : ''}
    <div class="f-row top"><span class="mi-label">Notes</span><textarea class="mi-input" data-fe="notes" data-e="${id}" rows="2">${esc(e.notes)}</textarea></div>
  </div>`;
}
// The part list: every usual part, always (a typed box only listed what matched, Mike 2026-12-17),
// the current part when it isn't one of them, and Other… to type one
function partOptions(parts, cur) {
  const list = cur && !parts.some(p => fold(p) === fold(cur)) ? [cur].concat(parts) : parts;
  return `<option value=""${cur ? '' : ' selected'}>—</option>` + list.map(p => `<option value="${esc(p)}"${fold(p) === fold(cur) && cur ? ' selected' : ''}>${esc(p)}</option>`).join('') + '<option value="__other">Other…</option>';
}
// Titles matching the selection search (up to 8), with how each fits the event
function festSelMatches(e) {
  const terms = libTerms(fst.q['sel:' + e.id] || '');
  if (!terms.length) return [];
  return doc.titles.filter(t => matchesTerms(searchText(t), terms)).sort((a, b) => fold(titleName(a)).localeCompare(fold(titleName(b)))).slice(0, 8);
}
function festSelResultsHtml(f, e) {
  const q = fst.q['sel:' + e.id] || '';
  if (!q.trim()) return '';
  const list = festSelMatches(e);
  const t0 = festTypeOf(f, e);
  const pmls = t0 && t0.kind !== 'large' ? pmlSearch(q, t0.pmlEvent, 6) : [];
  const pmlHtml = pmls.length ? `<div class="fe-pml-h">On the PML${t0.pmlEvent ? ' for ' + esc(t0.pmlEvent) : ''}, not in the library</div>` + pmls.map(p => `<button class="co-res" data-fe-addpml="${esc(p.no)}" data-e="${esc(e.id)}"><span class="co-name">${esc(p.title)}</span>
      <span class="co-meta">${esc([firstLast(p.composer), p.arranger ? 'arr. ' + firstLast(p.arranger) : '', '#' + p.no, p.grade ? 'Grade ' + p.grade : ''].filter(Boolean).join(' · '))}${p.oop ? ' · <span class="warn">Out of Print</span>' : ''}</span></button>`).join('') : '';
  if (!list.length) return (pmlHtml ? '' : `<div class="f-hint">No title matches “${esc(q)}”. <b>Type One…</b> adds a selection that isn’t in the library.</div>`) + pmlHtml;
  return list.map(t => {
    const fit = t0 && t0.voicing.length ? voicingFits(roleText(t, 'voicing'), t0.voicing) : 'ok';
    const pml = festSelOnPml(f, { titleId: t.id });
    const inIt = e.sel.some(x => x.titleId === t.id);
    return `<button class="co-res" data-fe-addsel="${esc(t.id)}" data-e="${esc(e.id)}"><span class="co-name">${esc(titleName(t) || '(untitled)')}</span>
      <span class="co-meta">${esc([cardSub(t), roleText(t, 'voicing')].filter(Boolean).join(' · '))}${pml ? ' · PML' : ''}${fit === 'no' ? ' · <span class="warn">voicing doesn’t fit</span>' : ''}${inIt ? ' · <b>already in</b>' : ''}</span></button>`;
  }).join('') + pmlHtml;
}
// Students matching (up to 8): a student ID (4+ digits) or name words; the festival's groups first
function festStuMatches(f, e) {
  const q = (fst.q['stu:' + e.id] || '').trim();
  if (!q) return [];
  const inIt = new Set(e.students.map(studentKeyOf));
  const groups = new Set(f.groups);
  const list = (/^\d{4,10}$/.test(q) ? mkByNumber(q) : mkSearch(q)).filter(p => !inIt.has(p.key));
  const inG = p => p.groupIds.some(g => groups.has(p.link + ':' + g));
  return list.sort((a, b) => (inG(b) - inG(a)) || (b.active - a.active) || fold(a.last + ' ' + a.first).localeCompare(fold(b.last + ' ' + b.first))).slice(0, 8);
}
function festStuResultsHtml(f, e) {
  const q = (fst.q['stu:' + e.id] || '').trim();
  if (!q) return '';
  const list = festStuMatches(f, e);
  const typed = /^\d+$/.test(q) ? '' : `<button class="co-res" data-fe-addtyped="${esc(e.id)}"><span class="co-name">Add “${esc(q)}”</span><span class="co-meta">a name typed in (not in MiKast; gets no music loan)</span></button>`;
  return list.map(p => `<button class="co-res" data-fe-addstu="${esc(p.key)}" data-e="${esc(e.id)}"><span class="co-name">${esc(p.name)}</span>
      <span class="co-meta">${esc([p.section, p.groups.join(', '), p.active ? '' : 'inactive'].filter(Boolean).join(' · '))}</span></button>`).join('') + typed;
}

// ── Students view ─────────────────────────────────────────────────────
function festStudentsHtml(f, chk) {
  const map = new Map();
  f.entries.forEach(e => {
    const t = festTypeOf(f, e);
    if (!t || !festHasStudents(t.kind)) return;
    e.students.forEach(s => {
      const k = studentKeyOf(s);
      if (!map.has(k)) map.set(k, { s, name: festStudentName(s), list: [] });
      map.get(k).list.push({ e, t, part: s.part });
    });
  });
  const lastOf = x => { const p = festPerson(x.s); return p ? fold(p.last + ' ' + p.first) : fold(x.name.split(' ').slice(-1)[0] + ' ' + x.name); };
  let rows = [...map.entries()].sort((a, b) => lastOf(a[1]).localeCompare(lastOf(b[1])));
  if (fst.flagged) rows = rows.filter(([k]) => (chk.students.get(k) || []).length);
  return `<div class="cc-actions fe-tools"><label class="f-check"><input type="checkbox" data-fa-flagged="1"${fst.flagged ? ' checked' : ''}> Show only flagged</label><span class="f-hint inline">${plural(map.size, 'student')}</span></div>
    <div class="fe-students">${rows.map(([k, x]) => {
      const flags = chk.students.get(k) || [];
      return `<div class="fe-srow"><div class="fe-sname">${esc(x.name)}</div>
        <div class="fe-sent">${x.list.map(y => `<button class="t-link" data-fe-goentry="${esc(y.e.id)}">${esc(festEntryLabel(f, y.e))}</button>${y.part ? ` <span class="fe-part-t">${esc(y.part)}</span>` : ''}<span class="f-hint inline">${esc(y.e.sel.map(festSelName).join(' · '))}</span>`).join('<br>')}</div>
        ${flags.length ? `<div class="pi-flags">${flags.map(z => `<span class="pi-flag fe-flag" title="${esc(festRuleLabel(z.r))}">${esc(z.text)}</span>`).join('')}</div>` : ''}</div>`;
    }).join('') || `<div class="f-hint">${fst.flagged ? 'No students with flags.' : 'No students in the entries yet.'}</div>`}</div>`;
}

// ── Changing a festival ───────────────────────────────────────────────
function curFestival() { return festivalById(festCardEl.dataset.id); }
function festChanged(f, redraw) {
  if (f.status === 'performed') syncFestivalHistory(f);
  markDirty();
  if (redraw) { const top = festCardEl.scrollTop; renderFestCard(); festCardEl.scrollTop = top; }
  renderFestList();
}
// Redraw after the click or Tab that caused the change has moved the focus, and put it back (as programs.js)
function festChangedKeepFocus(f) {
  if (f.status === 'performed') syncFestivalHistory(f);
  markDirty();
  renderFestList();
  setTimeout(() => {
    if (curFestival() !== f) return;
    const a = document.activeElement;
    const attrs = ['data-ff', 'data-fe', 'data-e', 'data-fd', 'data-ft', 'data-t', 'data-fr', 'data-fx', 'data-i', 'data-fp', 'data-fq'];
    const key = a && festCardEl.contains(a) && a !== festCardEl ? attrs.map(k => a.getAttribute(k)) : null;
    let s0 = null, s1 = null;
    try { if (key) { s0 = a.selectionStart; s1 = a.selectionEnd; } } catch (_) {}
    const top = festCardEl.scrollTop;
    renderFestCard();
    festCardEl.scrollTop = top;
    if (!key || !key.some(Boolean)) return;
    const el = [...festCardEl.querySelectorAll('input, textarea, select, button')].find(x => attrs.every((k, i) => x.getAttribute(k) === key[i]));
    if (!el) return;
    el.focus({ preventScroll: true });
    try { if (s0 != null) el.setSelectionRange(s0, s1); } catch (_) {}
  }, 0);
}
function addFestival() {
  if (mode !== 'festivals') setMode('festivals');
  const f = newFestival();
  doc.festivals.push(f);
  fst.selId = f.id; fst.openEntry = null; fst.q = {};
  markDirty();
  renderFestivals();
  const n = festCardEl.querySelector('[data-ff="name"]');
  if (n) { n.focus({ preventScroll: true }); n.select(); }
}
document.getElementById('btnAddFest').addEventListener('click', addFestival);
function festEntryById(f, id) { return f.entries.find(e => e.id === id) || null; }
function addEntry(f, typeId) {
  const t = f.types.find(x => x.id === typeId);
  if (!t) return null;
  const e = { id: uid(), typeId: t.id, name: nextEntryName(f, t), entryNo: '', length: '', notes: '', notTraditional: false, choir: '', accomp: '', sel: [], students: [] };
  f.entries.push(e);
  return e;
}
function addStudentToEntry(f, e, p) {
  const t = festTypeOf(f, e);
  if (e.students.some(s => s.who.kind === 'mikast' && `${s.who.link}:${s.who.pid}` === p.key)) return;
  e.students.push({ who: { kind: 'mikast', link: p.link, pid: p.pid, name: p.name }, part: t && t.kind === 'psolo' ? 'Piano' : p.section });
}
function setTypeField(f, t, k, v, el) {
  if (k === 'name') { t.name = v.trim() || t.name; return true; }
  if (k === 'kind') {
    t.kind = FEST_KINDS.some(x => x.id === v) ? v : t.kind;
    if (!festHasStudents(t.kind)) { t.min = 0; t.max = 0; } else if (!t.min) { t.min = 1; t.max = Math.max(t.max, 1); }
    return true;
  }
  if (k === 'voicing') { t.voicing = splitTags(v).map(x => x.trim()).filter(Boolean); return true; }
  if (k === 'code') { t.code = v.trim(); return true; }
  if (k === 'pmlEvent') { t.pmlEvent = v.trim(); return true; }
  if (k === 'limit') {
    if (v.trim() === '') delete f.rules.r11.perType[t.id];
    else { const n = intIn(v, 0, 99, NaN); if (!Number.isFinite(n)) { toast('Type a number.', 'err'); el.value = f.rules.r11.perType[t.id] != null ? f.rules.r11.perType[t.id] : ''; return false; } f.rules.r11.perType[t.id] = n; }
    return true;
  }
  const n = intIn(v, 0, k === 'sel' || k === 'pml' ? 9 : 99, NaN);
  if (!Number.isFinite(n) && v.trim() !== '') { toast('Type a number.', 'err'); el.value = t[k] || ''; return false; }
  t[k] = Number.isFinite(n) ? n : 0;
  if (k === 'min' && t.max < t.min) t.max = t.min;
  if (k === 'max' && t.max && t.min > t.max) t.min = t.max;
  return true;
}

festCardEl.addEventListener('input', e => {
  const f = curFestival();
  if (!f) return;
  const el = e.target;
  if (el.dataset.fq) {
    const k = `${el.dataset.fq}:${el.dataset.e}`;
    fst.q[k] = el.value;
    const en = festEntryById(f, el.dataset.e);
    const box = festCardEl.querySelector(`[data-fqr="${CSS.escape(k)}"]`);
    if (box && en) box.innerHTML = el.dataset.fq === 'sel' ? festSelResultsHtml(f, en) : festStuResultsHtml(f, en);
    return;
  }
  if (el.dataset.ff && ['name', 'site', 'notes', 'schoolYear'].includes(el.dataset.ff)) {
    f[el.dataset.ff] = el.value;
    if (el.dataset.ff === 'name' && f.status === 'performed') syncFestivalHistory(f);
    markDirty();
    return;
  }
  const en = el.dataset.e && festEntryById(f, el.dataset.e);
  if (!en) return;
  if (el.dataset.fe && ['name', 'notes', 'accomp', 'choir', 'entryNo'].includes(el.dataset.fe)) { en[el.dataset.fe] = el.value; markDirty(); return; }
  if (el.dataset.fx && el.dataset.fx !== 'pml') { const x = en.sel[Number(el.dataset.i)]; if (x && !x.titleId) { x[el.dataset.fx] = el.value; markDirty(); } return; }
  if (el.dataset.fp != null && el.tagName !== 'SELECT') { const s = en.students[Number(el.dataset.fp)]; if (s) { s.part = el.value; markDirty(); } }
});
festCardEl.addEventListener('change', async e => {
  const f = curFestival();
  if (!f) return;
  const el = e.target;
  if (el.dataset.faFlagged) { fst.flagged = el.checked; renderFestCard(); return; }
  if (el.dataset.ff) {
    const k = el.dataset.ff;
    if (k === 'deadline') f.deadline = /^\d{4}-\d{2}-\d{2}$/.test(el.value) ? el.value : '';
    else if (k === 'schoolYear') f.schoolYear = el.value.trim().replace(/^(\d{4})\s*[-–\/]\s*(\d{2,4})$/, (m, a, b) => `${a}-${b.slice(-2)}`);
    else f[k] = k === 'notes' ? el.value : el.value.trim();
    if (!f.name) f.name = 'Festival';
    festChangedKeepFocus(f);
    return;
  }
  if (el.dataset.fd != null) {
    const i = Number(el.dataset.fd);
    if (/^\d{4}-\d{2}-\d{2}$/.test(el.value)) f.dates[i] = el.value; else { el.value = f.dates[i] || ''; return; }
    festChanged(f, true);
    return;
  }
  if (el.dataset.fa === 'addgroup') {
    const v = el.value; el.value = '';
    if (v && !f.groups.includes(v)) { f.groups.push(v); festChanged(f, true); }
    return;
  }
  if (el.dataset.fa === 'addentry') {
    const v = el.value; el.value = '';
    const en = v && addEntry(f, v);
    if (!en) return;
    fst.openEntry = en.id;
    festChanged(f, true);
    const box = festCardEl.querySelector(`[data-fq="${festTypeOf(f, en).kind === 'large' ? 'sel' : 'stu'}"][data-e="${CSS.escape(en.id)}"]`);
    const row = festCardEl.querySelector(`[data-fe-row="${CSS.escape(en.id)}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
    if (box) box.focus({ preventScroll: true });
    return;
  }
  if (el.dataset.ft) {
    const t = f.types.find(x => x.id === el.dataset.t);
    if (t && setTypeField(f, t, el.dataset.ft, el.value, el)) festChangedKeepFocus(f);
    return;
  }
  if (el.dataset.frOn) { f.rules[el.dataset.frOn].on = el.checked; festChanged(f, true); return; }
  if (el.dataset.fr) {
    const [r, k] = el.dataset.fr.split('.');
    if (k === 'code') f.rules[r].code = el.value.trim();
    else { const n = intIn(el.value, 0, 99, NaN); if (!Number.isFinite(n) && el.value.trim() !== '') { toast('Type a number.', 'err'); el.value = f.rules[r][k] || ''; return; } f.rules[r][k] = Number.isFinite(n) ? n : 0; }
    festChangedKeepFocus(f);
    return;
  }
  const en = el.dataset.e && festEntryById(f, el.dataset.e);
  if (!en) return;
  if (el.dataset.fe) {
    const k = el.dataset.fe;
    if (k === 'typeId') {
      const t = f.types.find(x => x.id === el.value);
      if (!t) return;
      const old = festTypeOf(f, en);
      // A name MiKhoral gave ("SSA Trio B") follows the new type; a name typed in stays
      const auto = !en.name || (old && en.name.length === old.name.length + 2 && en.name.startsWith(old.name + ' ') && /^[A-Z]$/.test(en.name.slice(-1)));
      en.typeId = t.id;
      if (auto) { en.name = ''; en.name = nextEntryName(f, t); }
      if (!festHasStudents(t.kind) && en.students.length) toast('A large ensemble has no student list: its students stay in the file, hidden.', 'note');
    } else if (k === 'length') {
      const v = el.value.trim();
      if (v && parseDuration(v) == null) { toast('Type the length as m:ss (6:30).', 'err'); el.value = en.length; return; }
      en.length = v ? fmtDuration(parseDuration(v)) : '';
    } else if (k === 'notTraditional') en.notTraditional = el.checked;
    else en[k] = k === 'notes' ? el.value : el.value.trim();
    festChangedKeepFocus(f);
    return;
  }
  if (el.dataset.fx) {
    const x = en.sel[Number(el.dataset.i)];
    if (!x || x.titleId) return;
    if (el.dataset.fx === 'pml') x.pml = el.checked; else x[el.dataset.fx] = el.value.trim();
    festChangedKeepFocus(f);
    return;
  }
  if (el.dataset.fp != null) {
    const s = en.students[Number(el.dataset.fp)];
    if (!s) return;
    if (el.value === '__other') {
      el.value = s.part;                                  // until a part is typed
      const v = await promptText(`${festStudentName(s)}: the part in this entry`, 'Any part: S3, Descant, Solo…', s.part, 'OK');
      if (v == null) return;
      s.part = v.trim();
    } else s.part = el.value;
    festChangedKeepFocus(f);
  }
});
festCardEl.addEventListener('keydown', e => {
  const f = curFestival();
  if (!f) return;
  const el = e.target;
  if (el.dataset.fq) {
    const en = festEntryById(f, el.dataset.e);
    const k = `${el.dataset.fq}:${el.dataset.e}`;
    if (e.key === 'Enter' && en) {
      e.preventDefault();
      if (el.dataset.fq === 'sel') { const t = festSelMatches(en)[0]; if (t) addSelection(f, en, t); }
      else {
        const p = festStuMatches(f, en)[0];
        if (p) { addStudentToEntry(f, en, p); fst.q[k] = ''; festChanged(f, true); refocusSearch('stu', en.id); }
        else if ((fst.q[k] || '').trim() && !/^\d+$/.test(fst.q[k].trim())) addTypedStudent(f, en);
      }
    } else if (e.key === 'Escape' && fst.q[k]) { e.preventDefault(); e.stopPropagation(); fst.q[k] = ''; el.value = ''; const box = festCardEl.querySelector(`[data-fqr="${CSS.escape(k)}"]`); if (box) box.innerHTML = ''; }
    return;
  }
  if (e.key === 'Enter' && el.tagName === 'INPUT' && el.type !== 'checkbox') { e.preventDefault(); el.blur(); }
});
function refocusSearch(kind, entryId) {
  const box = festCardEl.querySelector(`[data-fq="${kind}"][data-e="${CSS.escape(entryId)}"]`);
  if (box) box.focus({ preventScroll: true });
}
function addSelection(f, en, t) {
  if (en.sel.some(x => x.titleId === t.id)) { toast(`“${titleName(t)}” is already a selection of this entry.`, 'note'); return; }
  en.sel.push({ titleId: t.id });
  fst.q['sel:' + en.id] = '';
  festChanged(f, true);
  refocusSearch('sel', en.id);
}
function addTypedStudent(f, en) {
  const k = 'stu:' + en.id;
  const name = (fst.q[k] || '').trim();
  if (!name) return;
  if (en.students.some(s => s.who.kind === 'typed' && nameKey(s.who.name) === nameKey(name))) { toast(`${name} is already in this entry.`, 'note'); return; }
  const t = festTypeOf(f, en);
  en.students.push({ who: { kind: 'typed', name }, part: t && t.kind === 'psolo' ? 'Piano' : '' });
  fst.q[k] = '';
  festChanged(f, true);
  refocusSearch('stu', en.id);
}
festCardEl.addEventListener('click', async e => {
  const f = curFestival();
  if (!f) return;
  const ap = e.target.closest('[data-fe-addpml]');
  if (ap) {
    const en = festEntryById(f, ap.dataset.e), idx = pmlIdx(), p = idx && idx.byNo.get(ap.dataset.feAddpml);
    if (!en || !p) return;
    if (en.sel.some(x => x.pmlNo === p.no)) { toast(`“${p.title}” is already a selection of this entry.`, 'note'); return; }
    const sel = { text: p.title, composer: p.composer, publisher: '', pml: true, pmlNo: p.no };
    if (p.arranger) sel.arranger = p.arranger;
    en.sel.push(sel);
    fst.q['sel:' + en.id] = '';
    festChanged(f, true);
    refocusSearch('sel', en.id);
    return;
  }
  const as = e.target.closest('[data-fe-addsel]');
  if (as) { const en = festEntryById(f, as.dataset.e), t = titleById(as.dataset.feAddsel); if (en && t) addSelection(f, en, t); return; }
  const au = e.target.closest('[data-fe-addstu]');
  if (au) {
    const en = festEntryById(f, au.dataset.e), p = festPeopleMap().get(au.dataset.feAddstu) || mkPersonByKey(au.dataset.feAddstu);
    if (en && p) { addStudentToEntry(f, en, p); fst.q['stu:' + en.id] = ''; festChanged(f, true); refocusSearch('stu', en.id); }
    return;
  }
  const at = e.target.closest('[data-fe-addtyped]');
  if (at) { const en = festEntryById(f, at.dataset.feAddtyped); if (en) addTypedStudent(f, en); return; }
  const go = e.target.closest('[data-fe-goentry]');
  if (go) { fst.view = 'entries'; fst.openEntry = go.dataset.feGoentry; fst.flagged = false; renderFestCard(); const row = festCardEl.querySelector(`[data-fe-row="${CSS.escape(fst.openEntry)}"]`); if (row) row.scrollIntoView({ block: 'nearest' }); return; }
  const op = e.target.closest('[data-fe-open]');
  if (op) { fst.openEntry = fst.openEntry === op.dataset.feOpen ? null : op.dataset.feOpen; const top = festCardEl.scrollTop; renderFestCard(); festCardEl.scrollTop = top; return; }
  const b = e.target.closest('button[data-fa]');
  if (!b || b.disabled) return;
  const a = b.dataset.fa;
  const en = b.dataset.e && festEntryById(f, b.dataset.e);
  if (a === 'fold') { fst.open[b.dataset.k] = !fst.open[b.dataset.k]; const top = festCardEl.scrollTop; renderFestCard(); festCardEl.scrollTop = top; }
  else if (a === 'view') { fst.view = b.dataset.v; renderFestCard(); }
  else if (a === 'adddate') { const last = f.dates[f.dates.length - 1]; f.dates.push(last || isoToday()); festChanged(f, true); }
  else if (a === 'deldate') { f.dates.splice(Number(b.dataset.i), 1); festChanged(f, true); }
  else if (a === 'delgroup') { f.groups = f.groups.filter(k => k !== b.dataset.g); festChanged(f, true); }
  else if (a === 'addtype') {
    const t = { id: uid(), name: 'New event type', kind: 'small', min: 3, max: 3, sel: 2, pml: 1, voicing: [], code: '', pmlEvent: '' };
    f.types.push(t);
    festChanged(f, true);
    const n = festCardEl.querySelector(`[data-ft="name"][data-t="${CSS.escape(t.id)}"]`);
    if (n) { n.focus({ preventScroll: true }); n.select(); }
  } else if (a === 'deltype') {
    const t = f.types.find(x => x.id === b.dataset.t);
    if (!t || f.entries.some(x => x.typeId === t.id)) return;
    if (f.types.length === 1) { toast('A festival needs at least one event type.', 'note'); return; }
    f.types = f.types.filter(x => x !== t);
    delete f.rules.r11.perType[t.id];
    festChanged(f, true);
  } else if (a === 'delentry') {
    if (!en) return;
    if (en.students.length || en.sel.length) {
      const ok = await ask(`Delete “${festEntryLabel(f, en)}”?`, [en.students.length ? plural(en.students.length, 'student') : '', en.sel.length ? plural(en.sel.length, 'selection') : ''].filter(Boolean).join(' and ') + '. Music checked out stays checked out.',
        [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
      if (!ok) return;
    }
    f.entries = f.entries.filter(x => x !== en);
    if (fst.openEntry === en.id) fst.openEntry = null;
    festChanged(f, true);
  } else if (a === 'dupentry') {
    if (!en) return;
    const t = festTypeOf(f, en);
    const c = { id: uid(), typeId: en.typeId, name: t ? nextEntryName(f, t) : '', entryNo: '', length: en.length, notes: '', notTraditional: en.notTraditional, choir: '', accomp: en.accomp, sel: JSON.parse(JSON.stringify(en.sel)), students: [] };
    f.entries.splice(f.entries.indexOf(en) + 1, 0, c);
    fst.openEntry = c.id;
    festChanged(f, true);
  } else if (a === 'delsel') { if (en) { en.sel.splice(Number(b.dataset.i), 1); festChanged(f, true); } }
  else if (a === 'wishsel') {                                    // Phase 5: orders.js
    const x = en && en.sel[Number(b.dataset.i)];
    if (!x || x.titleId) return;
    const t0 = festTypeOf(f, en);
    addItemCmd({ title: x.text, composer: x.composer, arranger: x.arranger || '', publisher: x.publisher, pml: x.pmlNo || '', qty: en.students.length || 1, forKey: t0 && festHasStudents(t0.kind) ? `fe:${f.id}:${en.id}` : '' });
    toast(`On the wish list: “${x.text || 'the selection'}”.`, 'ok');
  }
  else if (a === 'selup') { if (en) { const i = Number(b.dataset.i); if (i > 0) { [en.sel[i - 1], en.sel[i]] = [en.sel[i], en.sel[i - 1]]; festChanged(f, true); } } }
  else if (a === 'addtyped') {
    if (!en) return;
    const q = (fst.q['sel:' + en.id] || '').trim();
    en.sel.push({ text: q, composer: '', publisher: '', pml: false });
    fst.q['sel:' + en.id] = '';
    festChanged(f, true);
    const box = festCardEl.querySelector(`[data-fx="${q ? 'composer' : 'text'}"][data-e="${CSS.escape(en.id)}"][data-i="${en.sel.length - 1}"]`);
    if (box) box.focus({ preventScroll: true });
  } else if (a === 'delstu') { if (en) { en.students.splice(Number(b.dataset.i), 1); festChanged(f, true); } }
  else if (a === 'showtitle') { const t = titleById(b.dataset.tid); if (t) showTitle(t); }
  else if (a === 'performed') await markFestPerformed(f);
  else if (a === 'edit') {
    const ok = await ask(`Edit “${f.name}”?`, 'It was performed. Changes to its entries change its performance history to match.',
      [{ label: 'Cancel', value: false }, { label: 'Edit', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
    fst.unlocked.add(f.id);
    renderFestCard();
  } else if (a === 'lock') { fst.unlocked.delete(f.id); renderFestCard(); }
  else if (a === 'planning') {
    const n = doc.history.filter(h => h.festivalId === f.id).length;
    const ok = await ask(`Back to Planning: “${f.name}”?`, `Its ${plural(n, 'performance')} come${n === 1 ? 's' : ''} out of the history.`,
      [{ label: 'Cancel', value: false }, { label: 'Back to Planning', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
    f.status = 'planning'; f.performedAt = '';
    fst.unlocked.delete(f.id);
    syncFestivalHistory(f);
    festChanged(f, true);
    afterHistoryChange();
  } else if (a === 'dup') {
    const c = newFestival(f.name + ' (copy)');
    c.types = JSON.parse(JSON.stringify(f.types));
    c.rules = JSON.parse(JSON.stringify(f.rules));
    c.groups = f.groups.slice();
    c.site = f.site;
    doc.festivals.push(c);
    fst.selId = c.id; fst.openEntry = null; fst.q = {};
    markDirty();
    renderFestivals();
    toast('Duplicated (event types, rules and groups): give it its dates.', 'note');
  } else if (a === 'defaults') {
    const ok = await ask('Save as the library default?', `New festivals will start from these ${plural(f.types.length, 'event type')} and rules. Festivals already made don’t change.`,
      [{ label: 'Cancel', value: false }, { label: 'Save Default', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
    doc.festivalDefaults = { types: JSON.parse(JSON.stringify(f.types)), rules: JSON.parse(JSON.stringify(f.rules)) };
    markDirty();
    toast('Saved as the library default.', 'ok');
  } else if (a === 'delete') {
    const n = doc.history.filter(h => h.festivalId === f.id).length;
    const ans = await ask(`Delete the festival “${f.name}”?`, n ? `It was performed: its ${plural(n, 'performance')} can stay in the history (without the festival) or go with it. Keeping them keeps the past-year check (rule 8) working.` : 'Its titles stay in the library.',
      n ? [{ label: 'Cancel', value: '' }, { label: 'Delete Both', value: 'both', cls: 'mi-btn-red' }, { label: 'Keep the History', value: 'keep', cls: 'mi-btn-go' }]
        : [{ label: 'Cancel', value: '' }, { label: 'Delete', value: 'both', cls: 'mi-btn-red' }], '');
    if (!ans) return;
    if (ans === 'keep') doc.history.forEach(h => { if (h.festivalId === f.id) { h.festivalId = ''; h.entryId = ''; } });
    else doc.history = doc.history.filter(h => h.festivalId !== f.id);
    historyChanged();
    doc.festivals = doc.festivals.filter(x => x !== f);
    fst.selId = null;
    markDirty();
    renderFestivals();
    afterHistoryChange();
  } else if (a === 'handout' || a === 'collect') openFestMusic(f, a === 'handout' ? 'fho' : 'fco');
});
async function markFestPerformed(f) {
  if (!f.dates.length) {
    const ok = await ask(`“${f.name}” has no date.`, 'The history needs the date it was performed. Use today?',
      [{ label: 'Cancel', value: false }, { label: 'Use Today', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
    f.dates.push(isoToday());
  }
  const n = f.entries.reduce((s, e) => s + new Set(e.sel.filter(x => x.titleId && titleById(x.titleId)).map(x => x.titleId)).size, 0);
  const typed = f.entries.reduce((s, e) => s + e.sel.filter(x => !x.titleId).length, 0);
  const ok = await ask(`Mark “${f.name}” performed?`,
    `${plural(n, 'selection')} go${n === 1 ? 'es' : ''} into the performance history (${fmtDate(festFirstDate(f))}), each with its students, so later festivals can be checked against them.${typed ? ` ${plural(typed, 'typed selection')} (not in the library) ${typed === 1 ? 'isn’t' : 'aren’t'} logged.` : ''} The festival is locked; Edit Again changes it.`,
    [{ label: 'Cancel', value: false }, { label: 'Mark Performed', value: true, cls: 'mi-btn-go' }], false);
  if (!ok) return;
  f.status = 'performed';
  f.performedAt = isoToday();
  fst.unlocked.delete(f.id);
  syncFestivalHistory(f);
  festChanged(f, true);
  afterHistoryChange();
  toast(`Logged ${plural(n, 'performance')}.`, 'ok');
}

function festKeydown(e, ctrl) {
  if (mode !== 'festivals') return false;
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); addFestival(); return true; }
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); printCurrentFestival(); return true; }
  if (isField(e.target)) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const list = sortedFestivals();
    if (!list.length) return true;
    e.preventDefault();
    let i = list.findIndex(f => f.id === fst.selId);
    i = Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    fst.selId = list[i].id; fst.openEntry = null; fst.q = {};
    renderFestivals();
    const row = festListEl.querySelector('.t-row.sel');
    if (row) row.scrollIntoView({ block: 'nearest' });
    return true;
  }
  return false;
}

// ── The title card: Festivals ─────────────────────────────────────────
function festSecHtml(t) {
  const using = festivalsUsing(t);
  const targets = [];
  doc.festivals.filter(f => !festLocked(f)).forEach(f => f.entries.forEach(e => { if (!e.sel.some(x => x.titleId === t.id)) targets.push({ f, e }); }));
  if (!using.length && !targets.length && !doc.festivals.length) return '';
  return `<div class="sec fe-tsec">
    <div class="sec-head"><span class="sec-title">Festivals</span><span class="sec-count">${using.length ? plural(using.length, 'entry', 'entries') : 'none'}</span></div>
    ${using.length ? `<div class="pf-using">${using.map(x => `<button class="t-link" data-fs-go="${esc(x.f.id)}" data-fs-entry="${esc(x.e.id)}">${esc(x.f.name)}${festYear(x.f) ? ' ' + esc(festYear(x.f)) : ''} · ${esc(festEntryLabel(x.f, x.e))}${x.f.status === 'performed' ? ' ✓' : ''}</button>`).join('')}</div>` : ''}
    ${targets.length ? `<div class="sec-btns"><select class="mi-select pg-to" data-fs-to="1"><option value="">Add to Festival…</option>${targets.map(x => `<option value="${esc(x.f.id + '|' + x.e.id)}">${esc(x.f.name)} · ${esc(festEntryLabel(x.f, x.e))}</option>`).join('')}</select></div>` : ''}
  </div>`;
}
cardEl.addEventListener('click', e => {
  const go = e.target.closest('[data-fs-go]');
  if (!go) return;
  fst.selId = go.dataset.fsGo; fst.openEntry = go.dataset.fsEntry || null; fst.view = 'entries'; fst.flagged = false; fst.q = {};
  setMode('festivals');
  const row = festCardEl.querySelector(`[data-fe-row="${CSS.escape(fst.openEntry || '')}"]`);
  if (row) row.scrollIntoView({ block: 'nearest' });
});
cardEl.addEventListener('change', e => {
  if (!e.target.dataset.fsTo) return;
  const t = cardTitle();
  const v = e.target.value;
  e.target.value = '';
  if (!t || !v) return;
  const [fid, eid] = v.split('|');
  const f = festivalById(fid), en = f && festEntryById(f, eid);
  if (!en) return;
  en.sel.push({ titleId: t.id });
  if (f.status === 'performed') syncFestivalHistory(f);
  markDirty();
  const el = cardEl.querySelector('.fe-tsec');
  if (el) { const tmp = document.createElement('div'); tmp.innerHTML = festSecHtml(t); if (tmp.firstElementChild) el.replaceWith(tmp.firstElementChild); }
  toast(`Added to ${festEntryLabel(f, en)} (${f.name}).`, 'ok');
});

/* ══ Hand Out / Collect Festival Music (copies.js window) ═══════════════ */

function openFestMusic(f, kind) {
  if (!hasBorrowers()) { toast('Link a MiKast file first: Fields view ▸ library card ▸ Borrowers.', 'note'); return; }
  cpd = { kind, festId: f.id, entry: '*', skip: true, due: lastDue(), note: '' };
  showCp();
}
// Per library title: the MiKast students who sing it (once each) and those typed in
function fmTargets(f) {
  const map = new Map();
  festPeople = null;
  f.entries.filter(e => cpd.entry === '*' || e.id === cpd.entry).forEach(e => {
    const t0 = festTypeOf(f, e);
    if (!t0 || !festHasStudents(t0.kind)) return;
    e.sel.forEach(x => {
      const t = x.titleId && titleById(x.titleId);
      if (!t) return;
      if (!map.has(t.id)) map.set(t.id, { t, people: new Map(), typed: new Set() });
      const m = map.get(t.id);
      e.students.forEach(s => {
        const p = festPerson(s);
        if (p) { if (!m.people.has(p.key)) m.people.set(p.key, p); }
        else m.typed.add(festStudentName(s));
      });
    });
  });
  const byLast = (a, b) => fold(a.last + ' ' + a.first).localeCompare(fold(b.last + ' ' + b.first));
  return [...map.values()].map(m => ({ t: m.t, people: [...m.people.values()].sort(byLast), typed: [...m.typed] }));
}
function fmPlan(f) {
  return fmTargets(f).map(x => {
    const keys = new Set(x.people.map(p => p.key));
    if (cpd.kind === 'fco') {
      const loans = openLoansOf(x.t).filter(l => l.who.kind === 'mikast' && keys.has(whoKey(l.who)));
      return Object.assign(x, { loans, n: loans.reduce((s, l) => s + loanOpenCount(l), 0) });
    }
    const holders = new Set(openLoansOf(x.t).map(l => whoKey(l.who)));
    const list = cpd.skip ? x.people.filter(p => !holders.has(p.key)) : x.people;
    if (!isNumbered(x.t)) {
      const avail = titleStats(x.t).avail;
      return Object.assign(x, { count: true, plan: list.map((p, i) => ({ p, n: i < avail ? 1 : null })) });
    }
    const nums = availNums(x.t);
    return Object.assign(x, { plan: list.map((p, i) => ({ p, n: nums[i] != null ? nums[i] : null })) });
  });
}
function festMusicHtml() {
  const f = festivalById(cpd.festId);
  if (!f) return '';
  const collect = cpd.kind === 'fco';
  const plan = fmPlan(f);
  let total = 0, short = 0;
  const typed = new Set();
  const rows = plan.map(x => {
    x.typed.forEach(n => typed.add(n));
    if (collect) { total += x.n; return `<div class="ci-row"><span class="ci-what">${esc(x.t.tid)}</span><span class="ci-who">${esc(titleName(x.t) || '(untitled)')}</span><span class="ci-due">${x.n ? plural(x.n, 'copy', 'copies') + ' out' : 'none out'}</span></div>`; }
    const go = x.plan.filter(y => y.n != null).length, miss = x.plan.length - go;
    total += go; short += miss;
    const nums = x.count ? [] : x.plan.filter(y => y.n != null).map(y => y.n);
    const range = nums.length ? `#${String(Math.min(...nums)).padStart(2, '0')}–#${String(Math.max(...nums)).padStart(2, '0')}` : '';
    return `<div class="ci-row"><span class="ci-what">${esc(x.t.tid)}</span><span class="ci-who">${esc(titleName(x.t) || '(untitled)')}</span>
      <span class="ci-due">${go ? plural(go, 'copy', 'copies') : 'none'}${range ? ' · ' + range : x.count && go ? ' (count)' : ''}${miss ? ` · <span class="warn">${miss} short</span>` : ''}${x.people.length > x.plan.length ? ` · ${x.people.length - x.plan.length} already ha${x.people.length - x.plan.length === 1 ? 's' : 've'} one` : ''}</span></div>`;
  }).join('');
  const withStudents = f.entries.filter(e => { const t = festTypeOf(f, e); return t && festHasStudents(t.kind); });
  return `
    <div class="modal-title">${collect ? 'Collect' : 'Hand Out'} Festival Music: ${esc(f.name)}</div>
    <div class="modal-sub">${collect ? 'Check in the entries’ selections from their students.' : 'Each entry’s selections from the library, a copy each for every student in it (once, if a student sings a title in two entries).'}</div>
    <div class="ho-top">
      <label class="tb-field"><span class="mi-label">Entries</span><select class="mi-select" id="fmEntry"><option value="*">Every entry</option>${withStudents.map(e => `<option value="${esc(e.id)}"${cpd.entry === e.id ? ' selected' : ''}>${esc(festEntryLabel(f, e))}</option>`).join('')}</select></label>
      ${collect ? '' : `<label class="f-check"><input type="checkbox" id="fmSkip"${cpd.skip ? ' checked' : ''}> Skip anyone who has one</label>`}
    </div>
    <div class="ci-list mi-scroll">${rows || '<div class="f-hint">No selections from the library with students from MiKast.</div>'}</div>
    <div class="im-note">${collect ? `${plural(total, 'copy', 'copies')} to check in` : `${plural(total, 'copy', 'copies')} to hand out${short ? ` · <span class="warn">${short} short: not enough available</span>` : ''}`}.${typed.size ? ` Typed-in students get no loan: ${esc([...typed].join(', '))}.` : ''}</div>
    ${collect ? '' : dueNoteHtml(cpd)}
    <div class="modal-btns"><button class="mi-btn" data-fmo="cancel">Cancel</button><button class="mi-btn mi-btn-go" data-fmo="go" style="padding:9px 18px"${total ? '' : ' disabled'}>${collect ? 'Collect' : 'Hand Out'} ${total || ''}</button></div>`;
}
cpBody.addEventListener('change', e => {
  if (!cpd || (cpd.kind !== 'fho' && cpd.kind !== 'fco')) return;
  const el = e.target;
  if (el.id === 'fmEntry') { cpd.entry = el.value; renderCp(); }
  else if (el.id === 'fmSkip') { cpd.skip = el.checked; renderCp(); }
});
cpBody.addEventListener('click', e => {
  if (!cpd || (cpd.kind !== 'fho' && cpd.kind !== 'fco')) return;
  const b = e.target.closest('[data-fmo]');
  if (!b || b.disabled) return;
  if (b.dataset.fmo === 'cancel') { closeCp(); return; }
  const f = festivalById(cpd.festId);
  if (!f) { closeCp(); return; }
  const plan = fmPlan(f);
  let n = 0;
  if (cpd.kind === 'fco') {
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
  if (mode === 'festivals') renderFestCard();
  toast(`${kind === 'fco' ? 'Checked in' : 'Handed out'} ${plural(n, 'copy', 'copies')}.`, 'ok');
});

/* ══ Prints and CSV (print.js window) ══════════════════════════════════ */

const FQ_KEY = 'mikhoral.festPrint';
const FQ_KINDS = [
  { id: 'entries', label: 'Entry list', hint: 'by event type, with students, parts and selections' },
  { id: 'students', label: 'Per student', hint: 'each student’s entries, parts and selections' },
  { id: 'accomp', label: 'Accompanists', hint: 'each accompanist’s entries' }
];
function openFestPrint(f) {
  const saved = lsGet(FQ_KEY, {});
  fq = { festId: f.id, kind: FQ_KINDS.some(k => k.id === saved.kind) ? saved.kind : 'entries', flags: saved.flags !== false, csv: saved.csv === 'students' ? 'students' : 'entries' };
  lb = null; rp = null; pq = null; oq = null;
  festPeople = null;
  prtOverlay.classList.add('open');
  fqRender();
}
function fqFest() { return fq && festivalById(fq.festId); }
function fqRemember() { lsSet(FQ_KEY, { kind: fq.kind, flags: fq.flags, csv: fq.csv }); }
const FQ_CSS = `
.fe-group { margin-top: 12px; }
.pt .fe-pml { font-size: 10.5px; letter-spacing: 0.5px; color: #555; }
.pt .fe-cr { color: #444; font-style: italic; }
.fe-flags { margin-top: 16px; border: 1.5px solid #9a1c1c; border-radius: 4px; padding: 6px 10px; break-inside: avoid; }
.fe-flags h3 { font-size: 13px; letter-spacing: 1px; text-transform: uppercase; color: #9a1c1c; margin-bottom: 3px; }
.fe-flags div { font-size: 12px; line-height: 1.35; }
.fe-flags .soft { color: #666; }
.pt tr.first td { border-top: 1.5px solid #999; }`;
function fqSelText(f, x) {
  const c = festSelCredits(x);
  return `${festSelName(x)}${c ? ' — ' + c : ''}${festSelOnPml(f, x) ? ' (PML)' : ''}`;
}
function fqStudentsText(e) { return e.students.map(s => `${festStudentName(s)}${s.part ? ' (' + s.part + ')' : ''}`).join(', '); }
function fqHead(f, what) {
  return `<div class="pp-head"><div><div class="pp-title">${esc(what)}: ${esc(f.name)}</div><div class="pp-sub">${esc([festDatesText(f), f.site, f.deadline ? 'entries due ' + fmtDate(f.deadline) : ''].filter(Boolean).join(' · '))}</div></div><div class="pp-fill"></div>
    <div class="pp-right">${esc(doc.org.trim() || doc.name)}</div></div>`;
}
function fqEntriesHtml(f) {
  const chk = festChecks(f);
  let body = '';
  f.types.forEach(t => {
    const list = f.entries.filter(e => e.typeId === t.id);
    if (!list.length) return;
    body += `<div class="sg flow fe-group"><div class="sg-head">${esc(t.name)}<span class="sg-note">${plural(list.length, 'entry', 'entries')}${t.code ? ' · event ' + esc(t.code) : ''}</span></div>
      <table class="pt"><colgroup><col style="width:6%"><col style="width:17%"><col style="width:${t.kind === 'large' ? 15 : 27}%"><col style="width:${t.kind === 'large' ? 47 : 37}%"><col style="width:13%"></colgroup>
      <thead><tr><th>#</th><th>Entry</th><th>${t.kind === 'large' ? 'Choir' : 'Students (part)'}</th><th>Selections</th><th>Accompanist</th></tr></thead>
      <tbody>${list.map(e => {
        const secs = festEntrySecs(e);
        return `<tr><td>${esc(e.entryNo)}</td><td>${esc(festEntryLabel(f, e))}${secs != null ? `<br><span class="fe-pml">${esc(fmtDuration(secs))}</span>` : ''}</td>
          <td>${esc(t.kind === 'large' ? e.choir : fqStudentsText(e))}</td>
          <td>${e.sel.map(x => `${esc(festSelName(x))}${festSelCredits(x) ? ` <span class="fe-cr">${esc(festSelCredits(x))}</span>` : ''}${festSelOnPml(f, x) ? ` <span class="fe-pml">PML${festSelPmlNo(f, x) ? ' ' + esc(festSelPmlNo(f, x)) : ''}</span>` : ''}`).join('<br>')}</td>
          <td>${esc(e.accomp)}</td></tr>`;
      }).join('')}</tbody></table></div>`;
  });
  let flags = '';
  if (fq.flags) {
    const lines = [];
    f.types.forEach(t => f.entries.filter(e => e.typeId === t.id).forEach(e => (chk.entries.get(e.id) || []).forEach(x => lines.push(`<div class="${x.soft ? 'soft' : ''}"><b>${esc(festEntryLabel(f, e))}</b>: ${esc(x.text)}</div>`))));
    if (lines.length) flags = `<div class="fe-flags"><h3>Flags (${chk.hard})${chk.soft ? ` and ${chk.soft} to check` : ''}</h3>${lines.join('')}</div>`;
  }
  return `<div class="pp-page">${fqHead(f, 'Entries')}${body || '<div class="pp-empty">No entries yet.</div>'}${flags}
    <div class="pp-foot"><span>MiKhoral · ${esc(doc.name)} · ${plural(f.entries.length, 'entry', 'entries')}</span><span>printed ${esc(new Date().toLocaleDateString())}</span></div></div>`;
}
// [{ name, rows:[{ e, t, part }] }] sorted by last name
function fqStudentRows(f) {
  const map = new Map();
  f.entries.forEach(e => {
    const t = festTypeOf(f, e);
    if (!t || !festHasStudents(t.kind)) return;
    e.students.forEach(s => {
      const k = studentKeyOf(s);
      if (!map.has(k)) { const p = festPerson(s); map.set(k, { name: festStudentName(s), sort: p ? fold(p.last + ' ' + p.first) : fold(festStudentName(s).split(' ').slice(-1)[0] + ' ' + festStudentName(s)), rows: [] }); }
      map.get(k).rows.push({ e, t, part: s.part });
    });
  });
  return [...map.values()].sort((a, b) => a.sort.localeCompare(b.sort));
}
function fqStudentsHtml(f) {
  const list = fqStudentRows(f);
  const body = list.length ? `<table class="pt"><colgroup><col style="width:20%"><col style="width:22%"><col style="width:8%"><col style="width:36%"><col style="width:14%"></colgroup>
    <thead><tr><th>Student</th><th>Entry</th><th>Part</th><th>Selections</th><th>Accompanist</th></tr></thead>
    <tbody>${list.map(x => x.rows.map((r, i) => `<tr class="${i ? '' : 'first'}"><td>${i ? '' : `<b>${esc(x.name)}</b>`}</td><td>${esc(festEntryLabel(f, r.e))}${r.e.entryNo ? ' #' + esc(r.e.entryNo) : ''}</td><td>${esc(r.part)}</td>
      <td>${r.e.sel.map(y => esc(festSelName(y))).join('<br>')}</td><td>${esc(r.e.accomp)}</td></tr>`).join('')).join('')}</tbody></table>` : '<div class="pp-empty">No students in the entries yet.</div>';
  return `<div class="pp-page">${fqHead(f, 'Students')}${body}
    <div class="pp-foot"><span>MiKhoral · ${esc(doc.name)} · ${plural(list.length, 'student')}</span><span>printed ${esc(new Date().toLocaleDateString())}</span></div></div>`;
}
function fqAccompGroups(f) {
  const map = new Map();
  f.entries.filter(e => e.accomp).forEach(e => { const k = nameKey(e.accomp); if (!map.has(k)) map.set(k, { name: e.accomp, list: [] }); map.get(k).list.push(e); });
  return [...map.values()].sort((a, b) => fold(a.name).localeCompare(fold(b.name)));
}
function fqAccompHtml(f) {
  const groups = fqAccompGroups(f);
  const body = groups.map(g => `<div class="sg"><div class="sg-head">${esc(g.name)}<span class="sg-note">${plural(g.list.length, 'entry', 'entries')}</span></div>
    <table class="pt"><colgroup><col style="width:6%"><col style="width:24%"><col style="width:35%"><col style="width:35%"></colgroup>
    <thead><tr><th>#</th><th>Entry</th><th>Students / choir</th><th>Selections</th></tr></thead>
    <tbody>${g.list.map(e => { const t = festTypeOf(f, e); return `<tr><td>${esc(e.entryNo)}</td><td>${esc(festEntryLabel(f, e))}</td><td>${esc(t && t.kind === 'large' ? e.choir : fqStudentsText(e))}</td><td>${e.sel.map(x => esc(festSelName(x))).join('<br>')}</td></tr>`; }).join('')}</tbody></table></div>`).join('');
  return `<div class="pp-page">${fqHead(f, 'Accompanists')}${body || '<div class="pp-empty">No entry has an accompanist yet.</div>'}
    <div class="pp-foot"><span>MiKhoral · ${esc(doc.name)} · no times: the festival schedules them</span><span>printed ${esc(new Date().toLocaleDateString())}</span></div></div>`;
}
function fqDocument() {
  const f = fqFest();
  if (!f) return '<!DOCTYPE html><html><body></body></html>';
  festPeople = null;
  const body = fq.kind === 'students' ? fqStudentsHtml(f) : fq.kind === 'accomp' ? fqAccompHtml(f) : fqEntriesHtml(f);
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="mi-fonts.css"><style>${RP_CSS}${FQ_CSS}</style></head><body>${body}</body></html>`;
}
// The entries as CSV, for copying into the festival's entry form: a row per entry, or a row per student
function festCsv(f, per) {
  festPeople = null;
  const lines = [];
  const row = cells => lines.push(cells.map(csvCell).join(','));
  const ordered = [];
  f.types.forEach(t => f.entries.filter(e => e.typeId === t.id).forEach(e => ordered.push({ e, t })));
  const selCells = (x) => {
    const t = x && x.titleId ? titleById(x.titleId) : null;
    if (!x) return ['', '', '', '', '', ''];
    const pml = festSelOnPml(f, x) ? (festSelPmlNo(f, x) || 'yes') : 'no';         // the PML# when known (4b)
    if (!t) return [x.text, firstLast(x.composer), firstLast(x.arranger || ''), '', x.publisher, pml];
    return [titleName(t), firstLast(roleText(t, 'composer')), firstLast(roleText(t, 'arranger')), roleText(t, 'voicing'), roleText(t, 'publisher'), pml];
  };
  if (per === 'students') {
    row(['Student', 'Part', 'Event code', 'Event type', 'Entry', 'Entry #', 'Selections', 'Accompanist']);
    fqStudentRows(f).forEach(x => x.rows.forEach(r => row([x.name, r.part, r.t.code, r.t.name, festEntryLabel(f, r.e), r.e.entryNo, r.e.sel.map(festSelName).join(' / '), r.e.accomp])));
  } else {
    const nSel = Math.max(1, ...ordered.map(x => Math.max(x.e.sel.length, x.t.sel)));
    const head = ['Event code', 'Event type', 'Entry', 'Entry #'];
    for (let i = 1; i <= nSel; i++) head.push(`Selection ${i}`, `Composer ${i}`, `Arranger ${i}`, `Voicing ${i}`, `Publisher ${i}`, `PML ${i}`);
    head.push('Accompanist', 'Choir', 'Students', 'Students (part)');
    row(head);
    ordered.forEach(({ e, t }) => {
      const cells = [t.code, t.name, festEntryLabel(f, e), e.entryNo];
      for (let i = 0; i < nSel; i++) cells.push(...selCells(e.sel[i]));
      cells.push(e.accomp, t.kind === 'large' ? e.choir : '', festHasStudents(t.kind) ? e.students.length : '', festHasStudents(t.kind) ? e.students.map(s => `${festStudentName(s)}${s.part ? ' (' + s.part + ')' : ''}`).join('; ') : '');
      row(cells);
    });
  }
  return lines.join('\r\n') + '\r\n';
}
function fqRender() {
  const f = fqFest();
  if (!f) { closePrt(); return; }
  const radio = k => `<label class="pr-kind"><input type="radio" name="fqKind" value="${k.id}"${fq.kind === k.id ? ' checked' : ''}> ${esc(k.label)} <span>${esc(k.hint)}</span></label>`;
  prtBody.innerHTML = `
    <div class="prt-side">
      <div class="modal-title">Print: ${esc(f.name)}</div>
      <div class="modal-sub">PDFs in programs\\${esc(festYear(f) || 'No school year')}\\ · CSV in reports\\</div>
      <div class="prt-sec"><div class="mi-label">What</div>${FQ_KINDS.map(radio).join('')}</div>
      ${fq.kind === 'entries' ? `<div class="prt-sec"><label class="f-check"><input type="checkbox" id="fqFlags"${fq.flags ? ' checked' : ''}> The flags at the end (a director’s copy)</label></div>` : ''}
      <div class="prt-sec"><div class="mi-label">CSV for the entry form</div>
        <label class="f-check"><input type="radio" name="fqCsv" value="entries"${fq.csv === 'entries' ? ' checked' : ''}> A row per entry</label>
        <label class="f-check"><input type="radio" name="fqCsv" value="students"${fq.csv === 'students' ? ' checked' : ''}> A row per student</label></div>
      <div class="tb-fill"></div>
      <div class="prt-count" id="prtCount"></div>
      <div class="modal-btns">
        <button class="mi-btn" data-prt="cancel">Cancel</button>
        <button class="mi-btn" data-fq="csv" id="fqCsvBtn" title="The entries as a spreadsheet, into the reports folder">CSV</button>
        <button class="mi-btn" data-fq="print" id="prtPrintBtn">Print…</button>
        <button class="mi-btn mi-btn-go" data-fq="pdf" id="prtPdfBtn">Save PDF</button>
      </div>
    </div>
    <div class="prt-preview"><iframe id="prtFrame" title="Preview"></iframe></div>`;
  fqRefresh();
}
function fqRefresh() {
  const f = fqFest();
  const n = fq.kind === 'students' ? fqStudentRows(f).length : fq.kind === 'accomp' ? fqAccompGroups(f).length : f.entries.length;
  const c = document.getElementById('prtCount');
  if (c) c.textContent = n ? plural(n, fq.kind === 'students' ? 'student' : fq.kind === 'accomp' ? 'accompanist' : 'entry', fq.kind === 'entries' ? 'entries' : null) : 'Nothing to print.';
  ['prtPrintBtn', 'prtPdfBtn'].forEach(id => { const b = document.getElementById(id); if (b) b.disabled = !n; });
  const cb = document.getElementById('fqCsvBtn');
  if (cb) cb.disabled = !f.entries.length;
  return prtFrame(fqDocument(), 8.5);
}
function fqChange(el) {
  if (el.name === 'fqKind') { fq.kind = el.value; fqRemember(); fqRender(); return; }
  if (el.id === 'fqFlags') { fq.flags = el.checked; fqRemember(); fqRefresh(); return; }
  if (el.name === 'fqCsv') { fq.csv = el.value; fqRemember(); }
}
async function fqPrint() { if (!fq) return; await fqRefresh(); prtPrintDoc(fqDocument(), false); }
async function fqClick(b) {
  const a = b.dataset.fq;
  if (a === 'print') { fqPrint(); return; }
  if (a !== 'pdf' && a !== 'csv') return;
  if (!(await needSaved(a === 'pdf' ? 'PDF' : 'CSV')) || !fq) return;
  const f = fqFest();
  if (!f) return;
  let r;
  try {
    if (a === 'pdf') {
      const what = fq.kind === 'students' ? 'students' : fq.kind === 'accomp' ? 'accompanists' : fq.flags ? 'entries (director)' : 'entries';
      r = await bridge.reports.savePdf(fqDocument(), docPath, `${fileSafe(f.name)} - ${what}.pdf`, false, festYear(f) || 'No school year');
    } else r = await bridge.reports.saveText(festCsv(f, fq.csv), docPath, `${fileSafe(f.name)} - ${fq.csv === 'students' ? 'students' : 'entries'} ${dateStamp()}.csv`);
  } catch (err) { r = { error: cleanErr(err) }; }
  if (!r || r.error) { toast((r && r.error) || 'Could not save it.', 'err'); return; }
  closePrt();
  savedAsk(r, '');
}
