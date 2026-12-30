'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKostume: Fittings and the master to-do list (Phase 6,
   MiKostume_Phase6_Plan.md; Scope §4.4, §4.5, Decisions 7 and 13)
   All three kinds of file (Mike, 2026-11-07: Choir too, with the singer's
   garments as what was tried on).
   - Fittings: a person, the date it happened (Mike: recorded as it
     happens, not booked ahead), what was tried on, photos, note lines.
   - Every note line is a to-do unless it's marked note only (Ctrl+/,
     Mike 2026-11-07). A to-do line's text lives only on its to-do, so the
     fitting and the list always agree.
   - The To-do tab: every to-do, grouped by person, piece, who, due or
     where it came from; click-to-sort headings; rows never jump while
     being worked on (Mike, 2026-11-02).
   - To-dos are also added on a piece card, a look card and from a board
     picture (Make To-do).
   - No automatic piece status changes (Mike, 2026-11-07).
   Loaded after pieces.js and board.js; print.js draws its prints.
   ════════════════════════════════════════════════════════════════════ */

const TODO_FROM = ['fitting', 'piece', 'look', 'board', 'typed'];

// ── Model ─────────────────────────────────────────────────────────────
function normalizeFitDoc(raw, out) {
  const s = str;
  const objs = v => (Array.isArray(v) ? v : []).filter(x => x && typeof x === 'object');
  const uniq = (list, key) => { const seen = new Set(); return list.filter(x => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true; }); };
  const plotKind = out.kind !== 'choir';
  const people = new Set(out.people.map(p => p.id));
  const pieces = new Set(plotKind ? out.pieces.map(p => p.id) : []);
  const looks = new Map(plotKind ? out.looks.map(l => [l.id, l]) : []);
  const wear = new Set((out.wear || []).map(w => w.id));
  const idOr = (v, set) => { v = s(v); return v && set.has(v) ? v : null; };

  out.todos = uniq(objs(raw.todos).map(t => {
    const fr = t.from && typeof t.from === 'object' ? t.from : {};
    const pieceId = idOr(t.pieceId, pieces), lookId = idOr(t.lookId, looks);
    let gone = s(t.gone);
    if (!gone && s(t.pieceId) && !pieceId && plotKind) gone = 'piece';
    if (!gone && s(t.lookId) && !lookId && plotKind) gone = 'look';
    return {
      id: s(t.id) || uid(), text: s(t.text), done: !!t.done, doneAt: t.done ? okDate(t.doneAt) : '',
      who: s(t.who).trim(), due: okDate(t.due),
      personId: idOr(t.personId, people), pieceId, lookId, wearId: idOr(t.wearId, wear),
      from: { kind: TODO_FROM.includes(fr.kind) ? fr.kind : 'typed', fittingId: s(fr.fittingId) || null, lineId: s(fr.lineId) || null, boardItemId: s(fr.boardItemId) || null },
      gone, carried: s(t.carried), added: s(t.added) || new Date().toISOString()
    };
  }), t => t.id);
  const byId = new Map(out.todos.map(t => [t.id, t]));

  out.fittings = uniq(objs(raw.fittings).map(f => ({
    id: s(f.id) || uid(), personId: idOr(f.personId, people) || '', date: okDate(f.date) || todayIso(),
    lookIds: [...new Set((Array.isArray(f.lookIds) ? f.lookIds : []).map(String))].filter(id => looks.has(id)),
    pieceIds: [...new Set((Array.isArray(f.pieceIds) ? f.pieceIds : []).map(String))].filter(id => pieces.has(id)),
    wearIds: [...new Set((Array.isArray(f.wearIds) ? f.wearIds : []).map(String))].filter(id => wear.has(id)),
    photos: uniq(objs(f.photos).map(ph => ({ id: s(ph.id) || uid(), file: okPhotoRel(ph.file), thumb: okPhotoRel(ph.thumb), caption: s(ph.caption) }))
      .filter(ph => ph.file).map(ph => Object.assign(ph, { thumb: ph.thumb || ph.file })), ph => ph.id),
    lines: uniq(objs(f.lines).map(ln => ({ id: s(ln.id) || uid(), text: s(ln.text), noteOnly: !!ln.noteOnly, todoId: s(ln.todoId) || null, pieceId: idOr(ln.pieceId, pieces) })), ln => ln.id),
    added: s(f.added) || new Date().toISOString()
  })), f => f.id);

  // Lines ↔ to-dos: each to-do line has exactly one to-do that points back at it
  const claimed = new Set();
  out.fittings.forEach(f => {
    f.lines = f.lines.filter(ln => {
      let t = ln.todoId ? byId.get(ln.todoId) : null;
      if (t && (claimed.has(t.id) || t.from.kind !== 'fitting' || t.from.fittingId !== f.id || t.from.lineId !== ln.id)) t = null;
      if (ln.noteOnly) { ln.todoId = null; return !!ln.text.trim(); }
      if (t) { claimed.add(t.id); ln.todoId = t.id; ln.text = ''; ln.pieceId = null; t.personId = f.personId || null; return true; }
      if (!ln.text.trim()) return false;
      const nt = { id: uid(), text: ln.text, done: false, doneAt: '', who: '', due: '', personId: f.personId || null, pieceId: ln.pieceId, lookId: null, wearId: null,
        from: { kind: 'fitting', fittingId: f.id, lineId: ln.id, boardItemId: null }, gone: '', carried: '', added: new Date().toISOString() };
      out.todos.push(nt); byId.set(nt.id, nt); claimed.add(nt.id);
      ln.todoId = nt.id; ln.text = ''; ln.pieceId = null;
      return true;
    });
  });
  out.todos.forEach(t => {
    if (t.from.kind === 'fitting' && !claimed.has(t.id)) t.from = { kind: 'typed', fittingId: null, lineId: null, boardItemId: null };   // its fitting line is gone: kept, as typed in
    if (t.from.kind !== 'fitting') { t.from.fittingId = null; t.from.lineId = null; }
    if (t.from.kind === 'board') {
      const l = t.lookId ? looks.get(t.lookId) : null;
      if (!l || !(l.board && l.board.items.some(it => it.id === t.from.boardItemId))) t.from.boardItemId = null;
    } else t.from.boardItemId = null;
  });
}

function fittingById(id) { return doc.fittings.find(f => f.id === id) || null; }
function todoById(id) { return id ? doc.todos.find(t => t.id === id) || null : null; }
function lineTodo(ln) { return ln && ln.todoId ? todoById(ln.todoId) : null; }
function lineText(ln) { const t = lineTodo(ln); return t ? t.text : ln.text; }
function lineOf(t) { const f = t && t.from.kind === 'fitting' ? fittingById(t.from.fittingId) : null; return f ? { f, ln: f.lines.find(x => x.id === t.from.lineId) || null } : null; }
function fitPersonName(id) { const p = personById(id); return p ? fullName(p) || '(no name)' : '(no one)'; }
function fitDayShort(iso) {
  if (!okDate(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === new Date().getFullYear() ? dt.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' }) : dt.toLocaleDateString();
}
function fitTodos(f) { return f.lines.map(lineTodo).filter(Boolean); }
function openCount(list) { return list.filter(t => !t.done).length; }
function newTodo(o) {
  const t = Object.assign({ id: uid(), text: '', done: false, doneAt: '', who: '', due: '', personId: null, pieceId: null, lookId: null, wearId: null,
    from: { kind: 'typed', fittingId: null, lineId: null, boardItemId: null }, gone: '', carried: '', added: new Date().toISOString() }, o || {});
  t.from = Object.assign({ kind: 'typed', fittingId: null, lineId: null, boardItemId: null }, o && o.from);
  doc.todos.push(t);
  return t;
}
// The look a to-do is about (Mike, 2026-11-07): its own look; else, for a fitting line, the tried-on look its
// piece is in, else the fitting's only tried-on look; else the only look its piece is in. Worked out when shown,
// so ticking a look on the fitting carries to its lines.
function effLook(t) {
  if (!hasPlot()) return null;
  const own = lookById(t.lookId); if (own) return own;
  const x = t.from.kind === 'fitting' ? lineOf(t) : null;
  if (x) {
    const tried = x.f.lookIds.map(lookById).filter(Boolean);
    if (t.pieceId) { const m = tried.filter(l => l.pieceIds.includes(t.pieceId)); if (m.length) return m[0]; }
    if (tried.length === 1) return tried[0];
  }
  if (t.pieceId) { const m = doc.looks.filter(l => l.pieceIds.includes(t.pieceId)); if (m.length === 1) return m[0]; }
  return null;
}
// Choir files: the garment, the same way (its own, else the fitting's only tried-on garment)
function effWear(t) {
  const own = itemById(t.wearId); if (own) return own;
  const x = t.from.kind === 'fitting' ? lineOf(t) : null;
  if (x) { const tried = x.f.wearIds.map(itemById).filter(Boolean); if (tried.length === 1) return tried[0]; }
  return null;
}
function tdLookText(t) { if (hasPlot()) { const l = effLook(t); return l ? l.name : ''; } const w = effWear(t); return w ? itemLabel(w) : ''; }
function lookWord() { return hasPlot() ? 'Look' : 'Garment'; }
function setDone(t, v) { t.done = !!v; t.doneAt = t.done ? todayIso() : ''; }

// What the person wears: their tracks' looks (Play / Musical) or their own (Show Choir), in show order
function personTracks(p) { return isProd() && p ? doc.tracks.filter(t => trackActors(t).includes(p)) : []; }
function personLookOwners(p) { return !p || !hasPlot() ? [] : isProd() ? personTracks(p).map(t => t.id) : [p.id]; }
function personLooks(p) {
  const owners = personLookOwners(p);
  if (!owners.length) return [];
  const first = l => Math.min(...owners.filter(o => l.ownerIds.includes(o)).map(o => { const sc = lookScenes(l, o); return sc.length ? doc.scenes.indexOf(sc[0]) : 1e6; }));
  return doc.looks.filter(l => l.ownerIds.some(o => owners.includes(o))).sort((a, b) => first(a) - first(b));
}
function personFittings(p) { return doc.fittings.filter(f => f.personId === p.id).sort((a, b) => b.date.localeCompare(a.date) || b.added.localeCompare(a.added)); }
function personTodos(p) { return doc.todos.filter(t => t.personId === p.id); }
function triedText(f) {
  const out = f.lookIds.map(lookById).filter(Boolean).map(l => l.name);
  f.pieceIds.map(pieceById).filter(Boolean).forEach(pc => { if (!doc.looks.some(l => f.lookIds.includes(l.id) && l.pieceIds.includes(pc.id))) out.push(pc.desc || '(piece)'); });
  f.wearIds.map(itemById).filter(Boolean).forEach(w => out.push(itemLabel(w)));
  return out.join(', ');
}

// Who: crew names and every name used before
function whoChoices() {
  const crew = doc.people.filter(p => p.crew && p.active).map(p => fullName(p)).filter(Boolean);
  return [...new Set(crew.concat(doc.todos.map(t => t.who).filter(Boolean)))].sort((a, b) => a.localeCompare(b));
}
function whoDatalist(id) { return `<datalist id="${id}">${whoChoices().map(w => `<option value="${esc(w)}">`).join('')}</datalist>`; }

// Where a to-do came from, in words
function fromText(t) {
  let s = '';
  if (t.from.kind === 'fitting') { const x = lineOf(t); s = x ? `Fitting ${fitDayShort(x.f.date)}` : 'Fitting'; }
  else if (t.from.kind === 'piece') { const p = pieceById(t.pieceId); s = p ? `Piece · ${p.desc || '(no description)'}` : 'Piece'; }
  else if (t.from.kind === 'look') { const l = lookById(t.lookId); s = l ? `Look · ${l.name}` : 'Look'; }
  else if (t.from.kind === 'board') { const l = lookById(t.lookId); s = l ? `Board · ${l.name}` : 'Board'; }
  const lost = t.gone && ((t.from.kind === 'piece' && !pieceById(t.pieceId)) || ((t.from.kind === 'look' || t.from.kind === 'board') && !lookById(t.lookId)));
  if (lost) s = `${t.from.kind === 'board' ? 'Board of ' : ''}${t.from.kind === 'board' ? t.gone : t.gone[0].toUpperCase() + t.gone.slice(1)} (deleted)`;
  if (t.carried) s = `From ${t.carried}${s ? ': ' + s : ''}`;
  return s;
}
function fromGroup(t) { return { fitting: 'Fittings', piece: 'Pieces', look: 'Looks', board: 'Boards', typed: 'Typed in' }[t.from.kind]; }
function isOverdue(t) { return !t.done && t.due && t.due < todayIso(); }

// When things go: called from app.js, pieces.js and plot.js
function fitForgetPerson(p) {
  const fits = doc.fittings.filter(f => f.personId === p.id);
  const ids = new Set(fits.flatMap(f => f.lines.map(ln => ln.todoId).filter(Boolean)));
  doc.todos = doc.todos.filter(t => !ids.has(t.id));
  doc.fittings = doc.fittings.filter(f => f.personId !== p.id);
  doc.todos.forEach(t => { if (t.personId === p.id) t.personId = null; });
  if (fitSel && !fittingById(fitSel)) fitSel = null;
  if (tdSel && !todoById(tdSel)) tdSel = null;
  tdPicked = new Set([...tdPicked].filter(todoById));
}
function fitDeleteCounts(p) {
  const fits = doc.fittings.filter(f => f.personId === p.id);
  return { fits: fits.length, open: fits.reduce((n, f) => n + openCount(fitTodos(f)), 0) };
}
function todoForgetPiece(id) {
  const p = pieceById(id);
  doc.todos.forEach(t => { if (t.pieceId === id) { t.pieceId = null; if (!t.gone && t.from.kind === 'piece') t.gone = `piece “${p ? p.desc || 'no description' : ''}”`; } });
  doc.fittings.forEach(f => { f.pieceIds = f.pieceIds.filter(x => x !== id); f.lines.forEach(ln => { if (ln.pieceId === id) ln.pieceId = null; }); });
}
function todoForgetLook(l) {
  doc.todos.forEach(t => { if (t.lookId === l.id) { t.lookId = null; if (!t.gone && (t.from.kind === 'look' || t.from.kind === 'board')) t.gone = `look “${l.name}”`; t.from.boardItemId = null; } });
  doc.fittings.forEach(f => { f.lookIds = f.lookIds.filter(x => x !== l.id); });
}

// New Year (Mike, 2026-11-07): fittings and done to-dos stay; open to-dos come along, marked with the year
function fitForNextYear(d, src) {
  const year = String(src.year || src.name || 'last year').trim();
  const fits = new Map((src.fittings || []).map(f => [f.id, f]));
  d.todos = (d.todos || []).filter(t => !t.done).map(t => {
    const f = t.from.kind === 'fitting' ? fits.get(t.from.fittingId) : null;
    return Object.assign({}, t, { carried: t.carried || (f ? `${year} fitting ${fitDayShort(f.date)}` : year), from: { kind: 'typed', fittingId: null, lineId: null, boardItemId: null } });
  });
  d.fittings = [];
}

// ── View state ────────────────────────────────────────────────────────
const FIT_TAB_KEY = 'mikostume.fitTab', TD_GROUP_KEY = 'mikostume.todoGroup', TD_SORT_KEY = 'mikostume.todoSort', FIT_SORT_KEY = 'mikostume.fitSort';
let fitTab = 'fittings';                // 'fittings' | 'todo'
let fitSel = null;
let fitSort = { key: 'date', dir: -1 };
let fitOrder = [];
let fitSticky = null;
let fitPersonF = '*';                   // both tabs: '*' | a person id
let fitQ = '', tdQ = '';
let tdSel = null, tdPicked = new Set(), tdAnchor = null;
let tdGroup = 'person';                 // person | piece | who | due | from | none
let tdSort = { key: 'due', dir: 1 };
let tdOrder = [];
let tdGroupSnap = new Map();            // id → group key, as it was at the last sort (rows don't jump while being worked on)
let tdKeep = new Set();                 // ticked done while this tab is up: they stay shown until it's left
let tdShowDone = false;
let tdWho = '*';
try { const v = localStorage.getItem(FIT_TAB_KEY); if (v === 'todo' || v === 'fittings') fitTab = v; } catch (_) {}
try { const v = localStorage.getItem(TD_GROUP_KEY); if (['person', 'look', 'piece', 'who', 'due', 'from', 'none'].includes(v)) tdGroup = v; } catch (_) {}
try { const v = JSON.parse(localStorage.getItem(TD_SORT_KEY) || 'null'); if (v && v.key) tdSort = { key: String(v.key), dir: v.dir === -1 ? -1 : 1 }; } catch (_) {}
try { const v = JSON.parse(localStorage.getItem(FIT_SORT_KEY) || 'null'); if (v && v.key) fitSort = { key: String(v.key), dir: v.dir === -1 ? -1 : 1 }; } catch (_) {}

const fitListEl = document.getElementById('fitList');
const fitCardEl = document.getElementById('fitCard');
const fitSearchEl = document.getElementById('fitSearch');

function fitsReset() {
  fitSel = null; fitSticky = null; fitPersonF = '*'; fitQ = ''; tdQ = ''; fitSearchEl.value = '';
  tdSel = null; tdPicked = new Set(); tdAnchor = null; tdKeep = new Set(); tdShowDone = false; tdWho = '*';
  fitResort(); tdResort();
}

// ── Sorting ───────────────────────────────────────────────────────────
const FIT_COLS = [{ key: 'date', label: 'Date' }, { key: 'person', label: 'Person' }, { key: 'tried', label: 'Tried on' }, { key: 'lines', label: 'Lines' }, { key: 'open', label: 'Open' }];
function fitValue(f, k) {
  if (k === 'date') return f.date;
  if (k === 'person') { const p = personById(f.personId); return p ? sortName(p) : '￿'; }
  if (k === 'tried') return triedText(f).toLowerCase() || '￿';
  if (k === 'lines') return f.lines.filter(ln => lineText(ln).trim()).length;
  if (k === 'open') return openCount(fitTodos(f));
  return '';
}
function fitCompare(a, b) {
  const x = fitValue(a, fitSort.key), y = fitValue(b, fitSort.key);
  const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
  return (c * fitSort.dir) || b.date.localeCompare(a.date) || b.added.localeCompare(a.added);
}
function fitResort() { fitOrder = doc.fittings.slice().sort(fitCompare).map(f => f.id); }
function fitSortBy(k) {
  fitSort = fitSort.key === k ? { key: k, dir: -fitSort.dir } : { key: k, dir: k === 'date' || k === 'open' || k === 'lines' ? -1 : 1 };
  try { localStorage.setItem(FIT_SORT_KEY, JSON.stringify(fitSort)); } catch (_) {}
  fitSticky = null; fitResort(); renderFitList();
}

function tdCols() {
  return [{ key: 'done', label: '✓' }, { key: 'text', label: 'To-do' }, { key: 'person', label: 'For' }]
    .concat(hasPlot() ? [{ key: 'piece', label: 'Piece' }] : []).concat([{ key: 'look', label: lookWord() }])
    .concat([{ key: 'who', label: 'Who' }, { key: 'due', label: 'Due' }, { key: 'from', label: 'From' }]);
}
function tdPieceText(t) { const p = pieceById(t.pieceId); return p ? p.desc || '(no description)' : ''; }
function tdValue(t, k) {
  if (k === 'done') return t.done ? 1 : 0;
  if (k === 'text') return t.text.toLowerCase() || '￿';
  if (k === 'person') { const p = personById(t.personId); return p ? sortName(p) : '￿'; }
  if (k === 'piece') return tdPieceText(t).toLowerCase() || '￿';
  if (k === 'look') return tdLookText(t).toLowerCase() || '￿';
  if (k === 'who') return t.who.toLowerCase() || '￿';
  if (k === 'due') return t.due || '9999';
  if (k === 'from') return fromText(t).toLowerCase() || '￿';
  return '';
}
function tdCompare(a, b) {
  const x = tdValue(a, tdSort.key), y = tdValue(b, tdSort.key);
  const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
  return (c * tdSort.dir) || (a.due || '9999').localeCompare(b.due || '9999') || a.added.localeCompare(b.added);
}
// Groups: key → { label, rank }
function tdGroupKey(t) {
  if (tdGroup === 'person') return t.personId && personById(t.personId) ? 'p:' + t.personId : 'p:';
  if (tdGroup === 'piece') return t.pieceId && pieceById(t.pieceId) ? 'c:' + t.pieceId : 'c:';
  if (tdGroup === 'look') { if (hasPlot()) { const l = effLook(t); return 'l:' + (l ? l.id : ''); } const w = effWear(t); return 'g:' + (w ? w.id : ''); }
  if (tdGroup === 'who') return 'w:' + t.who.toLowerCase();
  if (tdGroup === 'due') {
    if (!t.due) return 'd:4';
    const today = todayIso(), wk = isoPlus(today, 7);
    return t.due < today ? 'd:0' : t.due === today ? 'd:1' : t.due <= wk ? 'd:2' : 'd:3';
  }
  if (tdGroup === 'from') return 'f:' + TODO_FROM.indexOf(t.from.kind);
  return '';
}
function isoPlus(iso, n) { const [y, m, d] = iso.split('-').map(Number); return isoDay(new Date(y, m - 1, d + n)); }
function tdGroupInfo(key, list) {
  const k = key.slice(2);
  if (key.startsWith('p:')) { const p = personById(k); return { label: p ? fullName(p) || '(no name)' : 'Not for anyone', rank: p ? sortName(p) : '￿' }; }
  if (key.startsWith('l:')) { const l = lookById(k); return { label: l ? l.name : 'No look', rank: l ? String(doc.looks.indexOf(l)).padStart(5, '0') : '￿' }; }
  if (key.startsWith('g:')) { const w = itemById(k); return { label: w ? itemLabel(w) : 'No garment', rank: w ? itemLabel(w).toLowerCase() : '￿' }; }
  if (key.startsWith('c:')) { const p = pieceById(k); return { label: p ? p.desc || '(no description)' : 'No piece', rank: p ? (p.desc || '').toLowerCase() : '￿' }; }
  if (key.startsWith('w:')) { const w = list[0] && list[0].who; return { label: k ? w : 'Not assigned', rank: k || '￿' }; }
  if (key.startsWith('d:')) return { label: ['Overdue', 'Due today', 'This week', 'Later', 'No due date'][+k], rank: k };
  if (key.startsWith('f:')) return { label: ['Fittings', 'Pieces', 'Looks', 'Boards', 'Typed in'][+k], rank: k };
  return { label: '', rank: '' };
}
function tdResort() {
  tdOrder = doc.todos.slice().sort(tdCompare).map(t => t.id);
  tdGroupSnap = new Map(doc.todos.map(t => [t.id, tdGroupKey(t)]));
}
function tdSortBy(k) {
  tdSort = tdSort.key === k ? { key: k, dir: -tdSort.dir } : { key: k, dir: 1 };
  try { localStorage.setItem(TD_SORT_KEY, JSON.stringify(tdSort)); } catch (_) {}
  tdKeep = new Set(); tdResort(); renderTodoList();
}

// ── Filtering ─────────────────────────────────────────────────────────
function fitMatches(f) {
  if (fitPersonF !== '*' && f.personId !== fitPersonF) return false;
  const q = fitQ.trim().toLowerCase();
  if (!q) return true;
  const hay = [fitPersonName(f.personId), fmtDate(f.date), triedText(f), ...f.lines.map(lineText), ...f.photos.map(p => p.caption)].join(' ').toLowerCase();
  return q.split(/\s+/).every(w => hay.includes(w));
}
function visibleFittings() {
  const known = new Set(fitOrder);
  const all = fitOrder.map(fittingById).filter(Boolean).concat(doc.fittings.filter(f => !known.has(f.id)));
  return all.filter(f => f.id === fitSticky || fitMatches(f));
}
function tdMatches(t) {
  if (fitPersonF !== '*' && t.personId !== fitPersonF) return false;
  if (tdWho !== '*' && (tdWho === '' ? !!t.who : t.who.toLowerCase() !== tdWho)) return false;
  if (t.done && !tdShowDone && !tdKeep.has(t.id) && t.id !== tdSel) return false;
  const q = tdQ.trim().toLowerCase();
  if (!q) return true;
  const hay = [t.text, fitPersonName(t.personId), tdPieceText(t), t.who, fromText(t), tdLookText(t)].join(' ').toLowerCase();
  return q.split(/\s+/).every(w => hay.includes(w));
}
function visibleTodos() {
  const known = new Set(tdOrder);
  return tdOrder.map(todoById).filter(Boolean).concat(doc.todos.filter(t => !known.has(t.id))).filter(tdMatches);
}
// [{ key, label, list }] in group order; within a group, the sorted order
function todoGroups() {
  const list = visibleTodos();
  if (tdGroup === 'none') return [{ key: '', label: '', list }];
  const m = new Map();
  list.forEach(t => { const k = tdGroupSnap.has(t.id) ? tdGroupSnap.get(t.id) : tdGroupKey(t); if (!m.has(k)) m.set(k, []); m.get(k).push(t); });
  return [...m.entries()].map(([key, l]) => Object.assign({ key, list: l }, tdGroupInfo(key, l)))
    .sort((a, b) => String(a.rank).localeCompare(String(b.rank), undefined, { numeric: true }));
}

// ── Render ────────────────────────────────────────────────────────────
function renderFits() {
  if (!doc.fittings || !doc.todos) return;
  renderFitToolbar();
  if (mode !== 'fits') return;
  if (fitTab === 'todo') { renderTodoList(); renderTodoCard(); }
  else { renderFitList(); renderFitCard(); }
}
function todoTabLabel() {
  const open = openCount(doc.todos), over = doc.todos.filter(isOverdue).length;
  return `To-do${open ? ` (${open})` : ''}${over ? ` · <span class="td-over">${over} overdue</span>` : ''}`;
}
function renderFitTabs() {
  const el = document.getElementById('fitTabs');
  el.innerHTML = `<button class="mi-btn seg-btn${fitTab === 'fittings' ? ' on' : ''}" data-ftab="fittings">Fittings</button><button class="mi-btn seg-btn${fitTab === 'todo' ? ' on' : ''}" data-ftab="todo">${todoTabLabel()}</button>`;
  const open = openCount(doc.todos);
  const mb = document.getElementById('btnModeFits');
  mb.title = `Fittings and the to-do list${open ? ` (${open} open)` : ''}`;
}
function renderFitToolbar() {
  renderFitTabs();
  const td = fitTab === 'todo';
  const add = document.getElementById('btnFitAdd');
  add.textContent = td ? '+ To-do' : '+ Fitting';
  add.title = td ? 'Add a to-do typed straight in (Ctrl+Shift+N)' : 'Write up a fitting (Ctrl+Shift+N)';
  fitSearchEl.placeholder = td ? 'Search to-dos…  (Ctrl+F)' : 'Search fittings, notes…  (Ctrl+F)';
  if (fitSearchEl.value !== (td ? tdQ : fitQ)) fitSearchEl.value = td ? tdQ : fitQ;
  const people = doc.people.filter(p => !p.crew && (p.active || doc.fittings.some(f => f.personId === p.id) || doc.todos.some(t => t.personId === p.id) || p.id === fitPersonF))
    .sort((a, b) => sortName(a).localeCompare(sortName(b)));
  if (fitPersonF !== '*' && !personById(fitPersonF)) fitPersonF = '*';
  document.getElementById('fitPerson').innerHTML = `<option value="*">Everyone</option>` + people.map(p => `<option value="${esc(p.id)}"${fitPersonF === p.id ? ' selected' : ''}>${esc(fullName(p) || '(no name)')}</option>`).join('');
  document.getElementById('tdGroupWrap').hidden = !td;
  document.getElementById('tdWhoWrap').hidden = !td;
  document.getElementById('tdDoneWrap').hidden = !td;
  const groups = [['person', 'Group by person'], ['look', 'Group by ' + lookWord().toLowerCase()]].concat(hasPlot() ? [['piece', 'Group by piece']] : []).concat([['who', 'Group by who'], ['due', 'Group by due date'], ['from', 'Group by where from'], ['none', 'No groups']]);
  if (!hasPlot() && tdGroup === 'piece') tdGroup = 'person';
  document.getElementById('tdGroup').innerHTML = groups.map(([v, t]) => `<option value="${v}"${tdGroup === v ? ' selected' : ''}>${t}</option>`).join('');
  const whos = [...new Map(doc.todos.filter(t => t.who).map(t => [t.who.toLowerCase(), t.who])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  if (tdWho !== '*' && tdWho !== '' && !whos.some(([k]) => k === tdWho)) tdWho = '*';
  document.getElementById('tdWho').innerHTML = `<option value="*">Anyone</option><option value=""${tdWho === '' ? ' selected' : ''}>Not assigned</option>` + whos.map(([k, w]) => `<option value="${esc(k)}"${tdWho === k ? ' selected' : ''}>${esc(w)}</option>`).join('');
  document.getElementById('tdShowDone').checked = tdShowDone;
}
function renderFitCount(n, of, word) { document.getElementById('fitCount').textContent = `${n} of ${of} ${word}${of === 1 ? '' : 's'}`; }

function renderFitList() {
  const head = document.getElementById('fitHead');
  head.className = 'wear-head fit-head';
  head.innerHTML = FIT_COLS.map(c => `<span><button class="sort-h${fitSort.key === c.key ? ' on' : ''}" data-fitsort="${c.key}">${esc(c.label)}${fitSort.key === c.key ? `<span class="sort-arrow">${fitSort.dir > 0 ? '▲' : '▼'}</span>` : ''}</button></span>`).join('');
  const list = visibleFittings();
  renderFitCount(list.length, doc.fittings.length, 'fitting');
  if (!doc.fittings.length) {
    fitListEl.innerHTML = `<div class="p-empty">No fittings yet.<br>Write one up with <b>+ Fitting</b>, or from a person’s card in People.<br><button class="mi-btn mi-btn-go" data-fit-act="new">+ Fitting</button></div>`;
    return;
  }
  if (!list.length) { fitListEl.innerHTML = '<div class="p-empty">No fittings match.</div>'; return; }
  fitListEl.innerHTML = list.map(f => {
    const n = f.lines.filter(ln => lineText(ln).trim()).length, open = openCount(fitTodos(f)), tried = triedText(f);
    return `<div class="w-row fit-row${f.id === fitSel ? ' sel' : ''}" data-fit="${esc(f.id)}">
      <span class="p-cell mono">${esc(fmtDate(f.date))}</span>
      <span class="p-cell"><b>${esc(fitPersonName(f.personId))}</b></span>
      <span class="p-cell${tried ? '' : ' dim'}">${esc(tried || '—')}</span>
      <span class="p-cell mono">${n || '<span class="p-none">0</span>'}${f.photos.length ? ` <span class="p-none" title="${f.photos.length} photo${f.photos.length === 1 ? '' : 's'}">· ${f.photos.length} ph</span>` : ''}</span>
      <span class="p-cell mono">${open ? `<span class="td-open">${open}</span>` : '<span class="p-none">—</span>'}</span></div>`;
  }).join('');
}

function renderTodoList() {
  const cols = tdCols();
  const head = document.getElementById('fitHead');
  head.className = 'wear-head td-head' + (hasPlot() ? '' : ' nopiece');
  head.innerHTML = cols.map(c => `<span><button class="sort-h${tdSort.key === c.key ? ' on' : ''}" data-tdsort="${c.key}" title="Sort by ${esc(c.key === 'done' ? 'done' : c.label.toLowerCase())}">${esc(c.label)}${tdSort.key === c.key ? `<span class="sort-arrow">${tdSort.dir > 0 ? '▲' : '▼'}</span>` : ''}</button></span>`).join('');
  const groups = todoGroups();
  const n = groups.reduce((s, g) => s + g.list.length, 0);
  const open = openCount(doc.todos);
  document.getElementById('fitCount').textContent = `${n} shown · ${open} open of ${doc.todos.length}`;
  if (!doc.todos.length) {
    fitListEl.innerHTML = `<div class="p-empty">No to-dos yet.<br>Every line written in a fitting’s notes lands here, unless it’s marked note only.${hasPlot() ? '<br>Pieces, looks and board pictures can have to-dos too.' : ''}<br><button class="mi-btn mi-btn-go" data-fit-act="newtodo">+ To-do</button></div>`;
    return;
  }
  if (!n) { fitListEl.innerHTML = `<div class="p-empty">${tdShowDone || !doc.todos.some(t => t.done) ? 'No to-dos match.' : 'Nothing open here.'}${!tdShowDone && doc.todos.some(t => t.done) ? '<br><button class="mi-btn" data-fit-act="showdone">Show Done</button>' : ''}</div>`; return; }
  const today = todayIso();
  const row = t => {
    const p = personById(t.personId);
    return `<div class="w-row td-row${hasPlot() ? '' : ' nopiece'}${t.id === tdSel ? ' sel' : ''}${tdPicked.has(t.id) ? ' picked' : ''}${t.done ? ' done' : ''}" data-td="${esc(t.id)}">
      <span class="p-cell"><button class="td-box${t.done ? ' on' : ''}" data-td-tick="${esc(t.id)}" title="${t.done ? 'Done' + (t.doneAt ? ' ' + esc(fmtDate(t.doneAt)) : '') + ': click to undo' : 'Mark done'}">${t.done ? '✓' : ''}</button></span>
      <span class="p-cell td-text">${esc(t.text.trim() || '(no text)')}</span>
      <span class="p-cell${p ? '' : ' dim'}">${esc(p ? fullName(p) || '(no name)' : '—')}</span>
      ${hasPlot() ? `<span class="p-cell${t.pieceId ? '' : ' dim'}">${esc(tdPieceText(t) || '—')}</span>` : ''}
      ${(() => { const lt = tdLookText(t); return `<span class="p-cell${lt ? '' : ' dim'}">${esc(lt || '—')}</span>`; })()}
      <span class="p-cell${t.who ? '' : ' dim'}">${esc(t.who || '—')}</span>
      <span class="p-cell mono${isOverdue(t) ? ' td-late' : t.due === today && !t.done ? ' warn' : ''}">${esc(t.due ? fitDayShort(t.due) : '—')}</span>
      <span class="p-cell dim">${esc(fromText(t))}</span></div>`;
  };
  fitListEl.innerHTML = groups.map(g => (g.label ? `<div class="td-grp">${esc(g.label)}<span>${openCount(g.list)} open${g.list.some(t => t.done) ? ` · ${g.list.filter(t => t.done).length} done` : ''}</span></div>` : '') + g.list.map(row).join('')).join('');
}

// ── The fitting card ──────────────────────────────────────────────────
function fitPeopleOptions(cur) {
  const people = doc.people.filter(p => !p.crew && (p.active || p.id === cur)).sort((a, b) => sortName(a).localeCompare(sortName(b)));
  return (cur ? '' : '<option value="" selected disabled>Pick a person…</option>') + people.map(p => `<option value="${esc(p.id)}"${p.id === cur ? ' selected' : ''}>${esc(fullName(p) || '(no name)')}${p.part ? ' · ' + esc(p.part) : p.role ? ' · ' + esc(p.role) : ''}</option>`).join('');
}
function triedHtml(f) {
  const p = personById(f.personId);
  const looks = personLooks(p);
  f.lookIds.map(lookById).filter(Boolean).forEach(l => { if (!looks.includes(l)) looks.push(l); });   // tried before a recast: still shown
  const items = p ? personItems(p).slice().sort(byTypeNumber) : [];
  f.wearIds.map(itemById).filter(Boolean).forEach(w => { if (!items.includes(w)) items.push(w); });
  const lookRows = looks.map(l => {
    const on = f.lookIds.includes(l.id);
    const pcs = l.pieceIds.map(pieceById).filter(Boolean);
    return `<div class="ft-look"><label class="f-check"><input type="checkbox" data-fit-look="${esc(l.id)}"${on ? ' checked' : ''}><span class="lk-dot" style="background:${l.color}"></span><b>${esc(l.name)}</b></label>
      ${pcs.length ? `<div class="ft-pcs">${pcs.map(pc => `<label class="f-check"><input type="checkbox" data-fit-piece="${esc(pc.id)}"${f.pieceIds.includes(pc.id) ? ' checked' : ''}> ${esc(pc.desc || '(no description)')} <span class="pc-st st-${pc.status}">${esc(statusLabel(pc.status))}</span></label>`).join('')}</div>` : ''}</div>`;
  }).join('');
  const wearRows = items.map(w => `<label class="f-check ft-wear"><input type="checkbox" data-fit-wear="${esc(w.id)}"${f.wearIds.includes(w.id) ? ' checked' : ''}> ${esc(itemLabel(w))}${w.size || w.length ? ` <span class="p-none">${esc([w.size, w.length].filter(Boolean).join(' · '))}</span>` : ''}</label>`).join('');
  if (!lookRows && !wearRows) return `<div class="f-static dim">${!p ? 'Pick the person first.' : hasPlot() ? `No looks${isChoir() ? '' : ' or garments'} for ${esc(fullName(p) || 'them')} yet.` : `No garments assigned to ${esc(fullName(p) || 'them')}.`}</div>`;
  return `${lookRows}${lookRows && wearRows ? '<div class="ft-sub">Garments</div>' : ''}${wearRows}`;
}
function lineChipsHtml(ln) {
  const t = lineTodo(ln);
  const pc = pieceById(t ? t.pieceId : ln.pieceId);
  const chips = [];
  const f = t ? (lineOf(t) || {}).f : null;
  if (t && f && (hasPlot() ? f.lookIds.length > 1 : f.wearIds.length > 1)) { const lt = tdLookText(t); if (lt) chips.push(`<span class="fl-chip" title="${lookWord()}">${esc(lt)}</span>`); }
  if (pc) chips.push(`<span class="fl-chip" title="Piece">${esc(pc.desc || '(no description)')}</span>`);
  if (t && t.who) chips.push(`<span class="fl-chip" title="Who">${esc(t.who)}</span>`);
  if (t && t.due) chips.push(`<span class="fl-chip${isOverdue(t) ? ' late' : ''}" title="Due">${esc(fitDayShort(t.due))}</span>`);
  return chips.join('');
}
function lineRowHtml(ln) {
  const t = lineTodo(ln);
  const mark = ln.noteOnly ? '✎' : t && t.done ? '✓' : '';
  const tip = ln.noteOnly ? 'Note only. Click (or Ctrl+/) to make it a to-do' : t && t.done ? `Done${t.doneAt ? ' ' + fmtDate(t.doneAt) : ''}: click to undo. Right-click (or Ctrl+/): note only` : 'To-do: click when done. Right-click (or Ctrl+/): note only';
  return `<div class="fl-row${ln.noteOnly ? ' note' : ''}${t && t.done ? ' done' : ''}" data-line="${esc(ln.id)}">
    <button class="fl-mark" data-fl-mark tabindex="-1" title="${esc(tip)}">${mark}</button>
    <input class="mi-input fl-text" data-fl-text value="${esc(lineText(ln))}" placeholder="${ln.noteOnly ? 'A note' : 'What needs doing, e.g. Take the waist in 1"'}" spellcheck="true">
    <span class="fl-chips">${lineChipsHtml(ln)}</span>
    <button class="fl-more" data-fl-more tabindex="-1" title="${ln.noteOnly ? 'Piece' : 'Piece, who and due date'}">⋯</button></div>`;
}
function renderFitCard() {
  const f = fittingById(fitSel);
  if (!f) {
    fitCardEl.innerHTML = `<div class="card-empty"><div>${doc.fittings.length ? 'Click a fitting to see it.' : 'A fitting is written up as it happens: who, what they tried on, photos, and notes.'}<br><br>Every note line goes on the <b>To-do</b> list unless it’s marked note only (✎).</div></div>`;
    return;
  }
  if (!f.lines.length) f.lines.push({ id: uid(), text: '', noteOnly: false, todoId: null, pieceId: null });
  const p = personById(f.personId);
  const others = doc.people.filter(x => !x.crew && x.active && x.id !== f.personId).sort((a, b) => sortName(a).localeCompare(sortName(b)));
  const open = openCount(fitTodos(f));
  fitCardEl.innerHTML = `<div class="card-top ft-top">
      <div class="card-photo">${p ? photoHtml(p, 'lg') : ''}</div>
      <div class="card-id"><div class="cc-sub">Fitting</div><div class="card-name" id="fitTitle">${esc(p ? fullName(p) || '(no name)' : 'Who was fitted?')}</div>
        <div class="card-role">${esc(fmtDate(f.date))}${p ? ' · ' + esc(cardSubText(p)) : ''}</div>
        ${p ? `<div class="card-meta"><button class="t-link" data-fit-act="person">Open in People</button> · measurements ${esc(measCountText(p))}${p.meas.measDate ? ' · taken ' + esc(p.meas.measDate) : ''}</div>` : ''}</div></div>
    <div class="f-row"><span class="mi-label">Person</span><select class="mi-select" data-fit="person">${fitPeopleOptions(f.personId)}</select></div>
    <div class="f-row"><span class="mi-label">Date</span><input class="mi-input ft-date" type="date" data-fit="date" value="${esc(f.date)}"></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:4px">Tried on</span><div class="ft-tried">${triedHtml(f)}</div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:8px">Photos</span><div>${photoStripHtml(f.photos, '+ Add Photo…')}
      <div class="f-hint">Drag or paste pictures onto this card too.</div></div></div>
    <div class="f-sep"></div>
    <div class="ft-nhead"><span class="mi-label">Notes</span><span class="f-hint inline">${open ? `${open} open to-do${open === 1 ? '' : 's'}` : ''}</span></div>
    <div class="fl-list" id="flList">${f.lines.map(lineRowHtml).join('')}</div>
    <div class="f-hint">Each line is a to-do (☐) unless it’s a note only (✎). <b>Enter</b>: next line · <b>Ctrl+/</b>: note only or to-do · <b>⋯</b>: piece, who, due.</div>
    <div class="cc-actions"><button class="mi-btn" data-fit-act="sheet" title="Print or save ${esc(p ? fullName(p) : 'their')} fitting sheet"${p ? '' : ' disabled'}>Fitting Sheet…</button>
      ${others.length ? `<select class="mi-select lk-add-sel" data-fit="dup" title="The same date and what was tried on, for someone else (no notes)"><option value="">Duplicate for…</option>${others.map(x => `<option value="${esc(x.id)}">${esc(fullName(x) || '(no name)')}</option>`).join('')}</select>` : ''}
      <div class="tb-fill"></div><button class="mi-btn mi-btn-stop" data-fit-act="delete">Delete Fitting</button></div>`;
}
function rerenderLines(f, focusId, caret) {
  const box = document.getElementById('flList');
  if (!box || fitSel !== f.id) return;
  box.innerHTML = f.lines.map(lineRowHtml).join('');
  const nh = fitCardEl.querySelector('.ft-nhead .f-hint');
  if (nh) { const o = openCount(fitTodos(f)); nh.textContent = o ? `${o} open to-do${o === 1 ? '' : 's'}` : ''; }
  if (focusId) {
    const inp = box.querySelector(`[data-line="${CSS.escape(focusId)}"] [data-fl-text]`);
    if (inp) { inp.focus({ preventScroll: false }); const c = caret == null ? inp.value.length : Math.min(caret, inp.value.length); inp.setSelectionRange(c, c); }
  }
}
function fitChanged() { markDirty(); renderFitTabs(); queueFitList(); }
let fitListQueued = false;
function queueFitList() {
  if (fitListQueued) return; fitListQueued = true;
  requestAnimationFrame(() => { fitListQueued = false; if (mode === 'fits') { if (fitTab === 'fittings') renderFitList(); else renderTodoList(); } });
}

// Line edits
function lineById(f, id) { return f.lines.find(ln => ln.id === id) || null; }
function setLineText(f, ln, v) {
  if (ln.noteOnly) { ln.text = v; return; }
  let t = lineTodo(ln);
  if (!t && v.trim()) { t = newTodo({ text: v, personId: f.personId || null, pieceId: ln.pieceId, from: { kind: 'fitting', fittingId: f.id, lineId: ln.id } }); ln.todoId = t.id; ln.text = ''; ln.pieceId = null; }
  else if (t) t.text = v;
  else ln.text = v;
}
function insertLineAfter(f, ln, text) {
  const n = { id: uid(), text: '', noteOnly: false, todoId: null, pieceId: null };
  f.lines.splice(f.lines.indexOf(ln) + 1, 0, n);
  if (text) setLineText(f, n, text);
  return n;
}
function removeLine(f, ln) {
  const t = lineTodo(ln);
  if (t) doc.todos = doc.todos.filter(x => x !== t);
  f.lines = f.lines.filter(x => x !== ln);
  tdKeep.delete(t && t.id);
}
async function toggleNote(f, ln) {
  if (!ln.noteOnly) {
    const t = lineTodo(ln);
    if (t && (t.who || t.due || t.done)) {
      const ok = await ask('Make this line a note only?', `Its to-do comes off the list, with its ${[t.done ? 'tick' : '', t.who ? 'who' : '', t.due ? 'due date' : ''].filter(Boolean).join(', ')}.`,
        [{ label: 'Cancel', value: false }, { label: 'Note Only', value: true, cls: 'mi-btn-go' }], false);
      if (!ok || !fittingById(f.id) || !f.lines.includes(ln)) return;
    }
    ln.text = t ? t.text : ln.text; ln.pieceId = t ? t.pieceId : ln.pieceId;
    if (t) doc.todos = doc.todos.filter(x => x !== t);
    ln.todoId = null; ln.noteOnly = true;
  } else {
    ln.noteOnly = false;
    const text = ln.text, pid = ln.pieceId;
    ln.text = ''; ln.pieceId = pid;
    if (text.trim()) setLineText(f, ln, text); else ln.text = text;
  }
  fitChanged();
  const inp = document.activeElement && document.activeElement.closest && document.activeElement.closest(`[data-line="${CSS.escape(ln.id)}"]`) ? document.activeElement : null;
  rerenderLines(f, ln.id, inp ? inp.selectionStart : null);
}
async function lineDetails(f, ln) {
  const t = lineTodo(ln);
  if (!ln.noteOnly && !t) { toast('Type the to-do first.', ''); return; }
  const cur = t ? t.pieceId : ln.pieceId;
  const tried = [...new Set(f.pieceIds.concat(f.lookIds.map(lookById).filter(Boolean).flatMap(l => l.pieceIds)))].map(pieceById).filter(Boolean);
  const rest = doc.pieces.filter(p => !tried.includes(p));
  const opt = p => `<option value="${esc(p.id)}"${cur === p.id ? ' selected' : ''}>${esc(p.desc || '(no description)')}${p.tag ? ' · ' + esc(p.tag) : ''}</option>`;
  const pieceRow = hasPlot() ? `<label class="pl-ask"><span class="mi-label">Piece</span><select class="mi-select" id="flPiece"><option value="">— none —</option>
      ${tried.length ? `<optgroup label="Tried on">${tried.map(opt).join('')}</optgroup>` : ''}${rest.length ? `<optgroup label="Other pieces">${rest.map(opt).join('')}</optgroup>` : ''}</select></label>` : '';
  if (ln.noteOnly && !hasPlot()) { toast('Notes only have text. Make it a to-do (Ctrl+/) to give it who and a due date.', ''); return; }
  // Several looks (or garments) tried on: which one the line is about
  const triedL = f.lookIds.map(lookById).filter(Boolean), triedW = f.wearIds.map(itemById).filter(Boolean);
  const curL = t ? (hasPlot() ? lookById(t.lookId) : itemById(t.wearId)) : null;
  const lookRow = t && (hasPlot() ? triedL.length > 1 : triedW.length > 1)
    ? `<label class="pl-ask"><span class="mi-label">${lookWord()}</span><select class="mi-select" id="flLook"><option value="">${hasPlot() ? '— from its piece —' : '— not one in particular —'}</option>
      ${(hasPlot() ? triedL.map(l => [l.id, l.name]) : triedW.map(w => [w.id, itemLabel(w)])).map(([id, n]) => `<option value="${esc(id)}"${curL && curL.id === id ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : '';
  const v = await plDialog({ title: ln.noteOnly ? 'Note' : 'To-do', sub: lineText(ln).slice(0, 90), ok: 'Set',
    html: lookRow + pieceRow + (t ? `<label class="pl-ask"><span class="mi-label">Who</span><input class="mi-input" id="flWho" value="${esc(t.who)}" list="dlFlWho" placeholder="Who is doing it" spellcheck="false">${whoDatalist('dlFlWho')}</label>
      <label class="pl-ask"><span class="mi-label">Due</span><input class="mi-input" type="date" id="flDue" value="${esc(t.due)}"></label>` : ''),
    value: () => ({ look: lookRow ? document.getElementById('flLook').value : null, piece: hasPlot() ? document.getElementById('flPiece').value : null, who: t ? document.getElementById('flWho').value.trim() : '', due: t ? okDate(document.getElementById('flDue').value) : '' }) });
  if (!v || !fittingById(f.id)) return;
  const tt = lineTodo(ln);
  if (tt) {
    if (v.piece != null) tt.pieceId = v.piece || null;
    if (v.look != null) { if (hasPlot()) tt.lookId = v.look || null; else tt.wearId = v.look || null; }
    tt.who = v.who; tt.due = v.due;
  }
  else if (v.piece != null) ln.pieceId = v.piece || null;
  fitChanged();
  rerenderLines(f);
}

fitCardEl.addEventListener('keydown', e => {
  const inp = e.target;
  if (fitTab !== 'fittings') return;
  if (!inp.matches || !inp.matches('[data-fl-text]')) return;
  const f = fittingById(fitSel), row = inp.closest('[data-line]'), ln = f && row && lineById(f, row.dataset.line);
  if (!ln) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const i = f.lines.indexOf(ln);
  if (ctrl && (e.key === '/' || e.code === 'Slash')) { e.preventDefault(); toggleNote(f, ln); return; }
  if (e.key === 'Enter' && !ctrl) {
    e.preventDefault();
    const a = inp.selectionStart, b = inp.selectionEnd, v = inp.value;
    const before = v.slice(0, a), after = v.slice(b);
    setLineText(f, ln, before);
    const n = insertLineAfter(f, ln, after);
    fitChanged(); rerenderLines(f, n.id, 0);
    return;
  }
  if (e.key === 'Backspace' && inp.value === '' && f.lines.length > 1) {
    e.preventDefault();
    const prev = f.lines[i - 1] || f.lines[i + 1];
    removeLine(f, ln); fitChanged(); rerenderLines(f, prev.id, i > 0 ? null : 0);
    return;
  }
  if ((e.key === 'ArrowUp' && i > 0) || (e.key === 'ArrowDown' && i < f.lines.length - 1)) {
    e.preventDefault();
    const to = fitCardEl.querySelector(`[data-line="${CSS.escape(f.lines[i + (e.key === 'ArrowUp' ? -1 : 1)].id)}"] [data-fl-text]`);
    if (to) { const c = Math.min(inp.selectionStart, to.value.length); to.focus(); to.setSelectionRange(c, c); }
    return;
  }
  if (e.key === 'Escape') { e.preventDefault(); inp.blur(); }
});
fitCardEl.addEventListener('paste', e => {
  const inp = e.target;
  if (fitTab !== 'fittings') return;
  if (!inp.matches || !inp.matches('[data-fl-text]')) return;
  const text = e.clipboardData && e.clipboardData.getData('text/plain');
  if (!text || !/\r?\n/.test(text.replace(/\s+$/, ''))) return;
  const f = fittingById(fitSel), row = inp.closest('[data-line]'), ln = f && row && lineById(f, row.dataset.line);
  if (!ln) return;
  e.preventDefault();
  const v = inp.value, a = inp.selectionStart, b = inp.selectionEnd;
  const parts = (v.slice(0, a) + text.replace(/\s+$/, '') + v.slice(b)).split(/\r?\n/).map(x => x.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, '').replace(/\s+$/, ''));
  setLineText(f, ln, parts[0]);
  let last = ln;
  parts.slice(1).filter(x => x.trim()).forEach(x => { last = insertLineAfter(f, last, x); });
  fitChanged(); rerenderLines(f, last.id);
});

fitCardEl.addEventListener('input', e => {
  const el = e.target, f = fitTab === 'fittings' ? fittingById(fitSel) : null;
  if (!f) return;
  if (el.matches('[data-fl-text]')) {
    const ln = lineById(f, el.closest('[data-line]').dataset.line);
    if (!ln) return;
    const had = !!lineTodo(ln);
    setLineText(f, ln, el.value);
    fitSticky = f.id;
    fitChanged();
    if (!had && lineTodo(ln)) { const m = el.closest('[data-line]').querySelector('[data-fl-mark]'); if (m) m.title = 'To-do: click when done. Right-click (or Ctrl+/): note only'; }
  }
});
fitCardEl.addEventListener('change', async e => {
  const el = e.target, f = fitTab === 'fittings' ? fittingById(fitSel) : null;
  if (!f) return;
  if (el.matches('[data-fl-text]')) {
    const ln = lineById(f, el.closest('[data-line]').dataset.line);
    if (ln && !el.value.trim() && f.lines.length > 1 && document.activeElement !== el) { removeLine(f, ln); fitChanged(); rerenderLines(f); }
    else if (ln) { const v = el.value.replace(/\s+$/, ''); if (v !== el.value) { setLineText(f, ln, v); el.value = v; } }
    return;
  }
  const k = el.dataset.fit;
  if (k === 'person') {
    f.personId = el.value;
    fitTodos(f).forEach(t => { t.personId = f.personId || null; });
    // what they tried on was the other person's: keep only what this person wears or has
    const p = personById(f.personId), mine = new Set(personLooks(p).map(l => l.id)), items = new Set(p ? personItems(p).map(w => w.id) : []);
    f.lookIds = f.lookIds.filter(id => mine.has(id));
    f.pieceIds = f.pieceIds.filter(id => doc.looks.some(l => mine.has(l.id) && l.pieceIds.includes(id)));
    f.wearIds = f.wearIds.filter(id => items.has(id));
    fitSticky = f.id; fitChanged(); renderFitToolbar(); renderFitCard(); return;
  }
  if (k === 'date') { const v = okDate(el.value); if (v) { f.date = v; fitSticky = f.id; fitChanged(); const r = fitCardEl.querySelector('.card-role'); if (r) { const p = personById(f.personId); r.textContent = fmtDate(f.date) + (p ? ' · ' + cardSubText(p) : ''); } } else el.value = f.date; return; }
  if (k === 'dup' && el.value) {
    const p = personById(el.value), items = new Set(personItems(p).map(w => w.id));
    const c = { id: uid(), personId: p.id, date: f.date, lookIds: f.lookIds.slice(), pieceIds: f.pieceIds.slice(), wearIds: f.wearIds.filter(id => items.has(id)), photos: [], lines: [], added: new Date().toISOString() };
    doc.fittings.push(c);
    fitChanged(); fitSelect(c.id, true);
    toast(`A fitting for ${fullName(p) || 'them'} on ${fmtDate(c.date)}, with the same things tried on.`, 'ok');
    return;
  }
  const lk = el.dataset.fitLook, pc = el.dataset.fitPiece, w = el.dataset.fitWear;
  const tog = (arr, id, on) => on ? (arr.includes(id) ? arr : arr.concat([id])) : arr.filter(x => x !== id);
  if (lk) { f.lookIds = tog(f.lookIds, lk, el.checked); fitSticky = f.id; fitChanged(); return; }
  if (pc) { f.pieceIds = tog(f.pieceIds, pc, el.checked); fitSticky = f.id; fitChanged(); return; }
  if (w) { f.wearIds = tog(f.wearIds, w, el.checked); fitSticky = f.id; fitChanged(); }
});
fitCardEl.addEventListener('contextmenu', e => {
  const m = e.target.closest('[data-fl-mark]'); if (!m) return;
  e.preventDefault();
  const f = fittingById(fitSel), ln = f && lineById(f, m.closest('[data-line]').dataset.line);
  if (ln) toggleNote(f, ln);
});
fitCardEl.addEventListener('mousedown', e => { if (e.target.closest('[data-fl-mark], [data-fl-more]')) e.preventDefault(); });   // the line keeps its focus
fitCardEl.addEventListener('click', async e => {
  const t = e.target, f = fitTab === 'fittings' ? fittingById(fitSel) : null;
  if (!f) return;
  const row = t.closest('[data-line]'), ln = row && lineById(f, row.dataset.line);
  if (ln && t.closest('[data-fl-mark]')) {
    if (ln.noteOnly) { toggleNote(f, ln); return; }
    const td = lineTodo(ln);
    if (!td) return;
    setDone(td, !td.done); tdKeep.add(td.id);
    fitChanged(); rerenderLines(f);
    return;
  }
  if (ln && (t.closest('[data-fl-more]') || t.closest('.fl-chip'))) { lineDetails(f, ln); return; }
  const phi = t.closest('[data-ph-i]');
  if (phi) { openFitPhotos(f, +phi.dataset.phI); return; }
  if (t.closest('[data-ph-add]')) { const srcs = await picturesFromChoose('Add Photos of the Fitting'); if (srcs.length) addFitPhotos(f, srcs); return; }
  const a = t.closest('[data-fit-act]'); if (!a) return;
  const act = a.dataset.fitAct;
  if (act === 'person') { const p = personById(f.personId); if (p) showPerson(p); }
  else if (act === 'sheet') openPrint({ kind: 'fitsheet', personId: f.personId });
  else if (act === 'delete') deleteFitting(f);
});

// Photos (JPEG, photos/fittings/)
function fitForPhotos() { return mode === 'fits' && fitTab === 'fittings' ? fittingById(fitSel) : null; }
async function addFitPhotos(f, srcs) {
  const got = await importPictures(srcs, 'fitting');
  if (!got.length || !fittingById(f.id)) return;
  got.forEach(g => f.photos.push({ id: g.id, file: g.file, thumb: g.thumb, caption: '' }));
  markDirty();
  if (fitSel === f.id && mode === 'fits') renderFitCard();
  queueFitList();
}
function openFitPhotos(f, i) {
  openPhotoViewer({ title: `${fitPersonName(f.personId)} · ${fmtDate(f.date)}`, list: f.photos, i,
    onCaption: (j, t) => { if (f.photos[j]) { f.photos[j].caption = t; markDirty(); } },
    onMove: (j, k) => { const [x] = f.photos.splice(j, 1); f.photos.splice(k, 0, x); markDirty(); },
    onDelete: j => { f.photos.splice(j, 1); markDirty(); },
    onClose: () => { if (fitSel === f.id && mode === 'fits') renderFitCard(); queueFitList(); } });
}
photoDropZone(fitCardEl, () => !!fitForPhotos(), srcs => addFitPhotos(fitForPhotos(), srcs));

async function deleteFitting(f) {
  const ts = fitTodos(f), open = openCount(ts);
  const ok = await ask(`Delete the fitting for ${fitPersonName(f.personId)} on ${fmtDate(f.date)}?`,
    (ts.length ? `Its ${ts.length} to-do${ts.length === 1 ? '' : 's'} come${ts.length === 1 ? 's' : ''} off the list too${open ? ` (${open} still open)` : ''}. ` : '') + (f.photos.length ? `Its ${f.photos.length} photo${f.photos.length === 1 ? '' : 's'} go${f.photos.length === 1 ? 'es' : ''} too.` : ''),
    [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const vis = visibleFittings(), i = vis.indexOf(f);
  const ids = new Set(ts.map(t => t.id));
  doc.todos = doc.todos.filter(t => !ids.has(t.id));
  doc.fittings = doc.fittings.filter(x => x !== f);
  const next = vis[i + 1] || vis[i - 1] || null;
  fitSel = next ? next.id : null;
  markDirty(); renderFits();
}

// New fittings
async function newFittingCmd(personId) {
  let pid = personId || (fitPersonF !== '*' ? fitPersonF : '');
  if (!pid) {
    const people = doc.people.filter(p => !p.crew && p.active);
    if (!people.length) { toast('Add people first (People ▸ + Person, or link to MiKast).', ''); return; }
    const v = await plDialog({ title: 'New Fitting', sub: 'Who is being fitted?', ok: 'Start',
      html: `<label class="pl-ask"><span class="mi-label">Person</span><select class="mi-select" id="fitNewWho">${fitPeopleOptions('')}</select></label>`,
      value: () => document.getElementById('fitNewWho').value });
    if (!v) return;
    pid = v;
  }
  const f = { id: uid(), personId: pid, date: todayIso(), lookIds: [], pieceIds: [], wearIds: [], photos: [], lines: [{ id: uid(), text: '', noteOnly: false, todoId: null, pieceId: null }], added: new Date().toISOString() };
  doc.fittings.push(f);
  markDirty();
  if (mode !== 'fits') setMode('fits');
  if (fitTab !== 'fittings') fitSetTab('fittings');
  if (fitQ) { fitQ = ''; fitSearchEl.value = ''; }
  fitSelect(f.id, true);
  const inp = fitCardEl.querySelector('[data-fl-text]'); if (inp) inp.focus();
}
function fitSelect(id, scroll) {
  fitSel = id; fitSticky = id;
  renderFitList(); renderFitCard();
  if (scroll) { const r = fitListEl.querySelector(`[data-fit="${CSS.escape(id)}"]`); if (r) r.scrollIntoView({ block: 'nearest' }); }
}
function fitSetTab(t) {
  if (t === fitTab) return;
  fitTab = t; try { localStorage.setItem(FIT_TAB_KEY, t); } catch (_) {}
  tdKeep = new Set(); tdResort(); fitResort();
  renderFits();
}
// From elsewhere
function openFitting(id) {
  if (!fittingById(id)) return;
  setMode('fits'); fitSetTab('fittings');
  if (!fitMatches(fittingById(id))) { fitPersonF = '*'; fitQ = ''; renderFitToolbar(); }
  fitSelect(id, true);
}
function openTodo(id) {
  const t = todoById(id); if (!t) return;
  if (bdOpen()) closeBoard();
  setMode('fits'); fitSetTab('todo');
  tdPicked = new Set();
  if (!tdMatches(Object.assign({}, t, { done: false }))) { fitPersonF = '*'; tdQ = ''; tdWho = '*'; renderFitToolbar(); }
  tdSelect(id, true);
}
function openPersonTodos(p) {
  setMode('fits'); fitSetTab('todo');
  fitPersonF = p.id; tdQ = ''; tdWho = '*'; tdPicked = new Set(); tdSel = null;
  renderFits();
}

// ── The to-do card ────────────────────────────────────────────────────
function renderTodoCard() {
  if (tdPicked.size > 1) {
    const ts = [...tdPicked].map(todoById).filter(Boolean);
    const whos = [...new Set(ts.map(t => t.who))], dues = [...new Set(ts.map(t => t.due))];
    fitCardEl.innerHTML = `<div class="cc-head"><div class="cc-title">${ts.length} to-dos</div><div class="cc-sub">Ctrl-click to add or remove one, Shift-click for a range</div></div>
      <div class="f-row"><span class="mi-label">Who</span><div><input class="mi-input" data-tdm="who" value="${whos.length === 1 ? esc(whos[0]) : ''}" placeholder="${whos.length > 1 ? '(mixed) ' : ''}Set for all ${ts.length}" list="dlTdWhoM" spellcheck="false">${whoDatalist('dlTdWhoM')}</div></div>
      <div class="f-row"><span class="mi-label">Due</span><input class="mi-input ft-date" type="date" data-tdm="due" value="${dues.length === 1 ? esc(dues[0]) : ''}"></div>
      <div class="cc-actions"><button class="mi-btn mi-btn-go" data-tdm-act="done">Mark Done</button><button class="mi-btn" data-tdm-act="undone">Mark Not Done</button></div>
      <div class="cc-list">${ts.map(t => `<div class="cc-item" data-td-one="${esc(t.id)}"><span class="td-box sm${t.done ? ' on' : ''}">${t.done ? '✓' : ''}</span><span class="t-name">${esc(t.text || '(no text)')}</span><span class="t-meta">${esc(fitPersonName(t.personId))}</span></div>`).join('')}</div>
      <div class="cc-actions"><div class="tb-fill"></div><button class="mi-btn mi-btn-stop" data-tdm-act="delete">Delete ${ts.length} To-dos</button></div>`;
    return;
  }
  const t = todoById(tdSel);
  if (!t) {
    fitCardEl.innerHTML = `<div class="card-empty"><div>${doc.todos.length ? 'Click a to-do to see it, or click its box to tick it done. Ctrl-click or Shift-click to pick several.' : 'To-dos come from the lines written in each fitting’s notes. You can also type them here with <b>+ To-do</b>' + (hasPlot() ? ', or add them on a piece, a look or a board picture.' : '.')}</div></div>`;
    return;
  }
  const x = lineOf(t), fit = t.from.kind === 'fitting';
  const people = doc.people.filter(p => !p.crew && (p.active || p.id === t.personId)).sort((a, b) => sortName(a).localeCompare(sortName(b)));
  const look = lookById(t.lookId);
  const src = (() => {
    if (fit && x) return `<button class="t-link" data-td-act="src">${esc(fromText(t))}</button>`;
    if (t.from.kind === 'piece' && pieceById(t.pieceId)) return `<button class="t-link" data-td-act="src">${esc(fromText(t))}</button>`;
    if ((t.from.kind === 'look' || t.from.kind === 'board') && look) return `<button class="t-link" data-td-act="src">${esc(fromText(t))}</button>${t.from.kind === 'board' && !t.from.boardItemId ? ' <span class="p-none">(picture removed)</span>' : ''}`;
    return esc(fromText(t) || 'Typed in');
  })();
  fitCardEl.innerHTML = `<div class="cc-head"><div class="cc-sub">To-do${t.added ? ' · added ' + esc(new Date(t.added).toLocaleDateString()) : ''}</div><div class="cc-title" id="tdTitle">${esc(t.text.trim() || '(no text)')}</div></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">To-do</span><textarea class="mi-input" data-tdf="text" rows="2" spellcheck="true">${esc(t.text)}</textarea></div>
    <div class="f-row"><span class="mi-label">Done</span><label class="f-check"><input type="checkbox" data-tdf="done"${t.done ? ' checked' : ''}> ${t.done ? `Done${t.doneAt ? ' ' + esc(fmtDate(t.doneAt)) : ''}` : 'Not done yet'}</label></div>
    <div class="f-row"><span class="mi-label">Who</span><div><input class="mi-input" data-tdf="who" value="${esc(t.who)}" list="dlTdWho" placeholder="Who is doing it" spellcheck="false">${whoDatalist('dlTdWho')}</div></div>
    <div class="f-row"><span class="mi-label">Due</span><div class="td-due"><input class="mi-input ft-date" type="date" data-tdf="due" value="${esc(t.due)}">${isOverdue(t) ? '<span class="td-late">overdue</span>' : ''}</div></div>
    <div class="f-row"><span class="mi-label">For</span>${fit && x ? `<div class="f-static">${esc(fitPersonName(t.personId))} <span class="p-none">(the person fitted)</span></div>`
      : `<select class="mi-select" data-tdf="person"><option value="">— no one —</option>${people.map(p => `<option value="${esc(p.id)}"${p.id === t.personId ? ' selected' : ''}>${esc(fullName(p) || '(no name)')}</option>`).join('')}</select>`}</div>
    ${hasPlot() ? `<div class="f-row"><span class="mi-label">Piece</span><div><select class="mi-select" data-tdf="piece"><option value="">— none —</option>${doc.pieces.map(p => `<option value="${esc(p.id)}"${p.id === t.pieceId ? ' selected' : ''}>${esc(p.desc || '(no description)')}${p.tag ? ' · ' + esc(p.tag) : ''}</option>`).join('')}</select>
        ${pieceById(t.pieceId) ? ` <button class="t-link" data-td-act="piece">Open</button>` : ''}</div></div>
      <div class="f-row"><span class="mi-label">Look</span><div><select class="mi-select" data-tdf="look"><option value="">${!look && effLook(t) ? `— ${esc(effLook(t).name)} (worked out) —` : '— none —'}</option>${doc.looks.map(l => `<option value="${esc(l.id)}"${l.id === t.lookId ? ' selected' : ''}>${esc(l.name)}${l.ownerIds.length ? ' · ' + esc(l.ownerIds.map(ownerName).slice(0, 2).join(', ')) : ''}</option>`).join('')}</select>
        ${look || effLook(t) ? ` <button class="t-link" data-td-act="look">Open</button>` : ''}
        ${!look && effLook(t) ? `<div class="f-hint">${t.from.kind === 'fitting' ? 'From what was tried on at the fitting' : 'The look its piece is in'}. Choose one to set it.</div>` : ''}</div></div>`
      : `<div class="f-row"><span class="mi-label">Garment</span><div><select class="mi-select" data-tdf="wear"><option value="">${!itemById(t.wearId) && effWear(t) ? `— ${esc(itemLabel(effWear(t)))} (tried on) —` : '— none —'}</option>${doc.wear.slice().sort(byTypeNumber).map(w => `<option value="${esc(w.id)}"${w.id === t.wearId ? ' selected' : ''}>${esc(itemLabel(w))}${w.size ? ' · ' + esc(w.size) : ''}</option>`).join('')}</select></div></div>`}
    <div class="f-row"><span class="mi-label">From</span><div class="f-static">${src}</div></div>
    ${fit && x ? '<div class="f-hint">This is a line in the fitting’s notes: changing the text here changes it there.</div>' : ''}
    <div class="cc-actions"><div class="tb-fill"></div><button class="mi-btn mi-btn-stop" data-td-act="delete">Delete To-do</button></div>`;
}
function tdSelect(id, scroll) {
  tdSel = id;
  renderTodoList(); renderTodoCard();
  if (scroll) { const r = fitListEl.querySelector(`[data-td="${CSS.escape(id)}"]`); if (r) r.scrollIntoView({ block: 'nearest' }); }
}
function tickTodo(t, v) {
  setDone(t, v); tdKeep.add(t.id);
  fitChanged();
}
async function deleteTodos(list) {
  const lines = list.filter(t => lineOf(t)).length;
  const ok = await ask(list.length === 1 ? `Delete the to-do “${(list[0].text || '').slice(0, 60) || '(no text)'}”?` : `Delete ${list.length} to-dos?`,
    lines ? (list.length === 1 ? 'It’s a line in a fitting’s notes: the line goes too.' : `${lines} of them are lines in fitting notes: those lines go too.`) : '',
    [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const vis = visibleTodos(), ids = new Set(list.map(t => t.id));
  const i = vis.findIndex(t => ids.has(t.id));
  list.forEach(t => { const x = lineOf(t); if (x && x.ln) x.f.lines = x.f.lines.filter(ln => ln !== x.ln); });
  doc.todos = doc.todos.filter(t => !ids.has(t.id));
  const next = vis.slice(i).find(t => !ids.has(t.id)) || vis.slice(0, i).reverse().find(t => !ids.has(t.id));
  tdSel = next ? next.id : null; tdPicked = new Set();
  markDirty(); renderFits();
  refreshTodoMinis();
}
async function addTodoCmd() {
  const t = newTodo({ personId: fitPersonF !== '*' ? fitPersonF : null, who: tdWho !== '*' && tdWho ? (doc.todos.find(x => x.who.toLowerCase() === tdWho) || {}).who || '' : '' });
  markDirty();
  if (mode !== 'fits') setMode('fits');
  if (fitTab !== 'todo') fitSetTab('todo');
  if (tdQ) { tdQ = ''; fitSearchEl.value = ''; }
  tdPicked = new Set();
  tdSelect(t.id, true); renderFitTabs();
  const ta = fitCardEl.querySelector('[data-tdf="text"]'); if (ta) ta.focus();
}

fitCardEl.addEventListener('input', e => {
  if (fitTab !== 'todo') return;
  const el = e.target;
  if (tdPicked.size > 1) {
    if (el.dataset.tdm === 'who') { [...tdPicked].map(todoById).filter(Boolean).forEach(t => { t.who = el.value.trim(); }); markDirty(); queueFitList(); }
    return;
  }
  const t = todoById(tdSel); if (!t) return;
  if (el.dataset.tdf === 'text') {
    t.text = el.value; markDirty();
    document.getElementById('tdTitle').textContent = t.text.trim() || '(no text)';
    queueFitList();
  } else if (el.dataset.tdf === 'who') { t.who = el.value; markDirty(); queueFitList(); }
});
fitCardEl.addEventListener('change', e => {
  if (fitTab !== 'todo') return;
  const el = e.target;
  if (tdPicked.size > 1) {
    const ts = [...tdPicked].map(todoById).filter(Boolean);
    if (el.dataset.tdm === 'who') { ts.forEach(t => { t.who = el.value.trim(); }); renderFitToolbar(); }
    if (el.dataset.tdm === 'due') { const v = okDate(el.value); ts.forEach(t => { t.due = v; }); markDirty(); renderTodoList(); }
    return;
  }
  const t = todoById(tdSel); if (!t) return;
  const k = el.dataset.tdf;
  // (no list redraw on leaving a box: the input events already drew it, and a redraw here would swallow the click that left the box)
  if (k === 'text') { const v = el.value.replace(/\s+$/, ''); if (v !== t.text) { t.text = v; queueFitList(); } if (el.value !== v) el.value = v; return; }
  if (k === 'who') { const v = el.value.trim(); if (v !== t.who) { t.who = v; markDirty(); queueFitList(); } el.value = t.who; renderFitToolbar(); return; }
  if (k === 'due') { t.due = okDate(el.value); markDirty(); renderTodoList(); renderTodoCard(); renderFitTabs(); return; }
  if (k === 'done') { tickTodo(t, el.checked); renderTodoList(); renderTodoCard(); return; }
  if (k === 'person') { t.personId = el.value || null; markDirty(); renderFitToolbar(); renderTodoList(); return; }
  if (k === 'piece') { t.pieceId = el.value || null; if (t.pieceId && t.gone.startsWith('piece')) t.gone = ''; markDirty(); renderTodoList(); renderTodoCard(); return; }
  if (k === 'wear') { t.wearId = el.value || null; markDirty(); renderTodoList(); renderTodoCard(); return; }
  if (k === 'look') { t.lookId = el.value || null; if (t.lookId && t.gone.startsWith('look')) t.gone = ''; if (t.from.kind === 'board') t.from.boardItemId = null; markDirty(); renderTodoList(); renderTodoCard(); }
});
fitCardEl.addEventListener('click', e => {
  if (fitTab !== 'todo') return;
  const one = e.target.closest('[data-td-one]');
  if (one) { tdPicked = new Set(); tdSelect(one.dataset.tdOne, true); return; }
  const m = e.target.closest('[data-tdm-act]');
  if (m && tdPicked.size > 1) {
    const ts = [...tdPicked].map(todoById).filter(Boolean);
    if (m.dataset.tdmAct === 'done' || m.dataset.tdmAct === 'undone') { ts.forEach(t => { if (t.done !== (m.dataset.tdmAct === 'done')) tickTodo(t, m.dataset.tdmAct === 'done'); }); renderTodoList(); renderTodoCard(); }
    else if (m.dataset.tdmAct === 'delete') deleteTodos(ts);
    return;
  }
  const a = e.target.closest('[data-td-act]'); if (!a) return;
  const t = todoById(tdSel); if (!t) return;
  const act = a.dataset.tdAct;
  if (act === 'delete') deleteTodos([t]);
  else if (act === 'piece') piecesOpen(t.pieceId);
  else if (act === 'look') { const l = effLook(t); if (l) { setMode('plot'); plotSelect({ kind: 'look', id: l.id }); } }
  else if (act === 'src') openTodoSource(t);
});
function openTodoSource(t) {
  if (t.from.kind === 'fitting') { const x = lineOf(t); if (x) { openFitting(x.f.id); setTimeout(() => { const inp = fitCardEl.querySelector(`[data-line="${CSS.escape(x.ln.id)}"] [data-fl-text]`); if (inp) inp.focus(); }, 0); } return; }
  if (t.from.kind === 'piece' && pieceById(t.pieceId)) { piecesOpen(t.pieceId); return; }
  if (t.lookId && lookById(t.lookId)) {
    setMode('plot'); plotSelect({ kind: 'look', id: t.lookId });
    if (t.from.kind === 'board') { openBoard(t.lookId); if (t.from.boardItemId && bd && bdItem(t.from.boardItemId)) { bd.sel = new Set([t.from.boardItemId]); bdRenderUi(); bdRenderSide(); } }
  }
}

// ── The list's events ─────────────────────────────────────────────────
fitListEl.addEventListener('click', e => {
  const b = e.target.closest('[data-fit-act]');
  if (b) { if (b.dataset.fitAct === 'new') newFittingCmd(); else if (b.dataset.fitAct === 'newtodo') addTodoCmd(); else if (b.dataset.fitAct === 'showdone') { tdShowDone = true; renderFits(); } return; }
  if (fitTab === 'fittings') { const r = e.target.closest('[data-fit]'); if (r) fitSelect(r.dataset.fit); return; }
  const tick = e.target.closest('[data-td-tick]');
  if (tick) { const t = todoById(tick.dataset.tdTick); if (t) { tickTodo(t, !t.done); renderTodoList(); if (tdSel === t.id || tdPicked.has(t.id)) renderTodoCard(); } return; }
  const r = e.target.closest('[data-td]'); if (!r) return;
  const id = r.dataset.td;
  if (e.ctrlKey || e.metaKey) {
    if (!tdPicked.size && tdSel) tdPicked.add(tdSel);
    tdPicked.has(id) ? tdPicked.delete(id) : tdPicked.add(id);
    tdAnchor = id;
    if (tdPicked.size === 1) { tdSel = [...tdPicked][0]; tdPicked = new Set(); }
    renderTodoList(); renderTodoCard(); return;
  }
  if (e.shiftKey && (tdAnchor || tdSel)) {
    const list = todoGroups().flatMap(g => g.list).map(t => t.id);
    const a = list.indexOf(tdAnchor || tdSel), z = list.indexOf(id);
    if (a >= 0 && z >= 0) { tdPicked = new Set(list.slice(Math.min(a, z), Math.max(a, z) + 1)); renderTodoList(); renderTodoCard(); return; }
  }
  tdPicked = new Set(); tdAnchor = id;
  tdSelect(id);
});
document.getElementById('fitHead').addEventListener('click', e => {
  const a = e.target.closest('[data-fitsort]'); if (a) { fitSortBy(a.dataset.fitsort); return; }
  const b = e.target.closest('[data-tdsort]'); if (b) tdSortBy(b.dataset.tdsort);
});
document.getElementById('fitTabs').addEventListener('click', e => { const b = e.target.closest('[data-ftab]'); if (b) fitSetTab(b.dataset.ftab); });
document.getElementById('btnModeFits').addEventListener('click', () => setMode('fits'));
document.getElementById('btnFitAdd').addEventListener('click', () => { if (fitTab === 'todo') addTodoCmd(); else newFittingCmd(); });
fitSearchEl.addEventListener('input', () => {
  if (fitTab === 'todo') { tdQ = fitSearchEl.value; renderTodoList(); }
  else { fitQ = fitSearchEl.value; fitSticky = null; renderFitList(); }
});
document.getElementById('fitPerson').addEventListener('change', e => { fitPersonF = e.target.value; fitSticky = null; renderFits(); });
document.getElementById('tdGroup').addEventListener('change', e => { tdGroup = e.target.value; try { localStorage.setItem(TD_GROUP_KEY, tdGroup); } catch (_) {} tdKeep = new Set(); tdResort(); renderTodoList(); });
document.getElementById('tdWho').addEventListener('change', e => { tdWho = e.target.value; renderTodoList(); });
document.getElementById('tdShowDone').addEventListener('change', e => { tdShowDone = e.target.checked; tdKeep = new Set(); renderTodoList(); });

function fitsKeydown(e, ctrl) {
  if (mode !== 'fits') return false;
  if (anyWindowOpen()) return false;
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); if (fitTab === 'todo') addTodoCmd(); else newFittingCmd(); return true; }
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); fitSearchEl.focus({ preventScroll: true }); fitSearchEl.select(); return true; }
  if (e.key === 'Escape' && e.target === fitSearchEl && fitSearchEl.value) { e.preventDefault(); fitSearchEl.value = ''; fitSearchEl.dispatchEvent(new Event('input')); return true; }
  if (isField(e.target)) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const down = e.key === 'ArrowDown';
    if (fitTab === 'fittings') {
      const list = visibleFittings(); if (!list.length) return true;
      let i = list.findIndex(f => f.id === fitSel);
      i = i < 0 ? (down ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, i + (down ? 1 : -1)));
      fitSelect(list[i].id, true);
    } else {
      const list = todoGroups().flatMap(g => g.list); if (!list.length) return true;
      let i = list.findIndex(t => t.id === tdSel);
      i = i < 0 ? (down ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, i + (down ? 1 : -1)));
      tdPicked = new Set(); tdSelect(list[i].id, true);
    }
    return true;
  }
  if (e.key === ' ' && fitTab === 'todo') {
    e.preventDefault();
    const ts = tdPicked.size > 1 ? [...tdPicked].map(todoById).filter(Boolean) : [todoById(tdSel)].filter(Boolean);
    if (!ts.length) return true;
    const v = !ts.every(t => t.done);
    ts.forEach(t => tickTodo(t, v)); renderTodoList(); renderTodoCard();
    return true;
  }
  if ((e.key === 'Delete') && fitTab === 'todo') {
    const ts = tdPicked.size > 1 ? [...tdPicked].map(todoById).filter(Boolean) : [todoById(tdSel)].filter(Boolean);
    if (ts.length) { e.preventDefault(); deleteTodos(ts); }
    return true;
  }
  return false;
}

// ── To-dos on other cards: the person, a piece, a look, a board picture ──
// The person card's Fittings section (above Measurements)
function fitPersonHtml(p) {
  if (p.crew) return '';
  const fits = personFittings(p), ts = personTodos(p), open = openCount(ts), over = ts.filter(isOverdue).length;
  return `<div class="wp">
    <div class="wp-head">Fittings</div>
    ${fits.length ? `<div class="cc-list">${fits.slice(0, 8).map(f => { const o = openCount(fitTodos(f)); return `<div class="cc-item" data-fp-open="${esc(f.id)}" title="Open the fitting"><span class="t-name mono">${esc(fmtDate(f.date))}</span><span class="t-meta">${esc(triedText(f) || '')}${o ? ` · <span class="td-open">${o} open</span>` : ''}</span></div>`; }).join('')}
      ${fits.length > 8 ? `<div class="f-hint">and ${fits.length - 8} earlier</div>` : ''}</div>` : '<div class="f-static dim">No fittings yet.</div>'}
    <div class="cc-actions"><button class="mi-btn mi-btn-go" data-fp-act="new">+ New Fitting</button>
      ${ts.length ? `<button class="t-link" data-fp-act="todos">${open ? `${open} open to-do${open === 1 ? '' : 's'}` : 'All to-dos done'}${over ? ` (<span class="td-late">${over} overdue</span>)` : ''} ›</button>` : ''}</div></div>`;
}
cardEl.addEventListener('click', e => {
  const o = e.target.closest('[data-fp-open]');
  if (o) { openFitting(o.dataset.fpOpen); return; }
  const a = e.target.closest('[data-fp-act]'); if (!a) return;
  const p = personById(cardEl.dataset.id); if (!p) return;
  if (a.dataset.fpAct === 'new') newFittingCmd(p.id);
  else if (a.dataset.fpAct === 'todos') openPersonTodos(p);
});

// Piece and look cards: a To-dos row. ctx: { pieceId } | { lookId }
function todosFor(ctx) {
  if (ctx.pieceId) return doc.todos.filter(t => t.pieceId === ctx.pieceId);
  const l = lookById(ctx.lookId); if (!l) return [];
  return doc.todos.filter(t => t.lookId === l.id || (t.pieceId && l.pieceIds.includes(t.pieceId)) || effLook(t) === l);
}
function todoMiniHtml(ctx) {
  const all = todosFor(ctx);
  const open = all.filter(t => !t.done), done = all.length - open.length;
  const key = ctx.pieceId ? 'piece:' + ctx.pieceId : 'look:' + ctx.lookId;
  const row = t => {
    const pc = ctx.lookId && t.pieceId && t.lookId !== ctx.lookId ? pieceById(t.pieceId) : null;
    const meta = [pc ? pc.desc || '(piece)' : '', t.who, t.due ? fitDayShort(t.due) : ''].filter(Boolean).join(' · ');
    return `<div class="tdm-row${t.done ? ' done' : ''}"><button class="td-box sm${t.done ? ' on' : ''}" data-tdm-tick="${esc(t.id)}" title="${t.done ? 'Done: click to undo' : 'Mark done'}">${t.done ? '✓' : ''}</button>
      <button class="t-link tdm-t" data-tdm-open="${esc(t.id)}" title="Open in the To-do list">${esc(t.text || '(no text)')}</button>${meta ? `<span class="t-meta${isOverdue(t) ? ' td-late' : ''}">${esc(meta)}</span>` : ''}</div>`;
  };
  return `<div class="f-row top"><span class="mi-label" style="padding-top:6px">To-dos</span><div class="tdm" data-tdm-ctx="${esc(key)}">
    ${open.length ? `<div class="tdm-list">${open.map(row).join('')}</div>` : ''}
    ${done ? `<div class="f-hint">${done} done</div>` : ''}
    <div class="lk-addp"><input class="mi-input" data-tdm-new placeholder="Add a to-do, e.g. Hem 2&quot;" spellcheck="true"><button class="mi-btn" data-tdm-add>Add</button></div></div></div>`;
}
function tdmCtx(el) {
  const box = el.closest('[data-tdm-ctx]'); if (!box) return null;
  const [k, id] = box.dataset.tdmCtx.split(':');
  return k === 'piece' ? (pieceById(id) ? { pieceId: id } : null) : (lookById(id) ? { lookId: id } : null);
}
function refreshTodoMinis() {
  if (mode === 'pieces' && typeof renderPiecesCard === 'function') renderPiecesCard();
  if (mode === 'plot' && typeof renderPlotCard === 'function') renderPlotCard();
}
function tdmAdd(inp) {
  const ctx = tdmCtx(inp); if (!ctx) return;
  const text = inp.value.trim();
  if (!text) { inp.focus(); return; }
  newTodo(Object.assign({ text, from: { kind: ctx.pieceId ? 'piece' : 'look' } }, ctx));
  fitChanged(); renderFitTabs();
  const key = inp.closest('[data-tdm-ctx]').dataset.tdmCtx;
  refreshTodoMinis();
  const again = document.querySelector(`[data-tdm-ctx="${CSS.escape(key)}"] [data-tdm-new]`);
  if (again) again.focus();
}
function tdmClick(e) {
  const tk = e.target.closest('[data-tdm-tick]');
  if (tk) { const t = todoById(tk.dataset.tdmTick); if (t) { setDone(t, !t.done); fitChanged(); refreshTodoMinis(); } return true; }
  const op = e.target.closest('[data-tdm-open]');
  if (op) { openTodo(op.dataset.tdmOpen); return true; }
  const ad = e.target.closest('[data-tdm-add]');
  if (ad) { tdmAdd(ad.parentElement.querySelector('[data-tdm-new]')); return true; }
  return false;
}
function tdmKey(e) { if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-tdm-new]')) { e.preventDefault(); tdmAdd(e.target); } }
['pcCard', 'plotCard'].forEach(id => {
  const el = document.getElementById(id);
  el.addEventListener('click', tdmClick);
  el.addEventListener('keydown', tdmKey);
});

// Board pictures: Make To-do (Phase 5 left the button waiting)
function boardItemTodos(lookId, itemId) { return doc.todos.filter(t => t.from.kind === 'board' && t.lookId === lookId && t.from.boardItemId === itemId); }
async function boardMakeTodo(l, it) {
  const first = String(it.caption || '').split(/\r?\n/)[0].trim().slice(0, 80);
  const text = await plAskText({ title: 'Make To-do', sub: `From a picture on “${l.name}”`, label: 'To-do', value: it.role === 'source' ? `Order: ${first || (it.pieceId && pieceById(it.pieceId) ? pieceById(it.pieceId).desc : 'this')}` : first, ok: 'Add To-do' });
  if (text == null || !text.trim() || !lookById(l.id)) return;
  newTodo({ text: text.trim(), lookId: l.id, pieceId: it.pieceId && l.pieceIds.includes(it.pieceId) ? it.pieceId : null, from: { kind: 'board', boardItemId: it.id } });
  fitChanged(); renderFitTabs();
  if (bd && bd.lookId === l.id) bdRenderSide();
  toast(`On the To-do list: ${text.trim()}`, 'ok');
}
function boardTodoHtml(l, it) {
  const ts = boardItemTodos(l.id, it.id);
  return `${ts.map(t => `<div class="tdm-row${t.done ? ' done' : ''}"><button class="td-box sm${t.done ? ' on' : ''}" data-bd-tdtick="${esc(t.id)}" title="${t.done ? 'Done: click to undo' : 'Mark done'}">${t.done ? '✓' : ''}</button><button class="t-link tdm-t" data-bd-tdopen="${esc(t.id)}" title="Open in the To-do list">${esc(t.text || '(no text)')}</button></div>`).join('')}
    <div class="cc-actions"><button class="mi-btn" data-bd="maketodo" title="Put this on the To-do list (e.g. Order this jacket)">Make To-do</button></div>`;
}
bdBox.addEventListener('click', e => {
  if (!bd) return;
  const tk = e.target.closest('[data-bd-tdtick]');
  if (tk) { const t = todoById(tk.dataset.bdTdtick); if (t) { setDone(t, !t.done); fitChanged(); bdRenderSide(); } return; }
  const op = e.target.closest('[data-bd-tdopen]');
  if (op) { openTodo(op.dataset.bdTdopen); return; }
  const mk = e.target.closest('[data-bd="maketodo"]');
  if (mk) { const it = bdSelOne(), l = bdLook(); if (it && l && it.kind === 'image') boardMakeTodo(l, it); }
});
function fitTodoCount(p) { return doc.fittings.filter(f => f.personId === p.id).reduce((n, f) => n + fitTodos(f).length, 0); }
