'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: IDs, copies and loans (Phase 2a, MiKhoral_Phase2_Plan.md §2–§5)
   - Each title has an ID (its folder label): the library's letters + a
     number (K000031). A copy's ID is the title's ID + "-" + its number
     (K000031-14), on copy labels and for checking in and out.
   - Numbered titles: copies #1…, kept in step with Copies owned (new
     copies added, extra ones retired; numbers never reused)
   - Count-only titles: just how many are out, and to whom
   - Loans: Check Out, Check In (and Collect by group), Hand Out to a
     Group, the copy's own window (condition, missing, retire), history
   - The worked-out columns (Out, Available, Missing, Overdue, ID, Status)
   ════════════════════════════════════════════════════════════════════ */

//  copy = { n, cond:'Good'|'Worn'|'Damaged', status:'in'|'out'|'missing'|'retired', note, printed,
//           loan: loanId | null, log:[{ d, act, who, cond, note }] }
//  loan = { id, titleId, who:{ kind:'mikast', link, pid, name, section } | { kind:'outside', name, note },
//           out:'YYYY-MM-DD', due:'YYYY-MM-DD' | '', note,
//           copies:[n] (numbered) | null, count: n (count only),
//           back:[{ d, copies:[n] | null, count, cond }] }
const COPY_CONDS = ['Good', 'Worn', 'Damaged'];
const COPY_STATUS = ['in', 'out', 'missing', 'retired'];
const DUE_KEY = 'mikhoral.due';

function normalizeCopies(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).filter(c => c && Number(c.n) >= 1 && !seen.has(Math.floor(Number(c.n))) && seen.add(Math.floor(Number(c.n)))).map(c => ({
    n: Math.floor(Number(c.n)),
    cond: COPY_CONDS.includes(c.cond) ? c.cond : 'Good',
    status: COPY_STATUS.includes(c.status) ? c.status : 'in',
    note: str(c.note), printed: !!c.printed,
    loan: typeof c.loan === 'string' && c.loan ? c.loan : null,
    log: (Array.isArray(c.log) ? c.log : []).filter(x => x && x.act).map(x => ({ d: str(x.d), act: str(x.act), who: str(x.who), cond: str(x.cond), note: str(x.note) }))
  })).sort((a, b) => a.n - b.n);
}
function normalizeLoan(raw) {
  if (!raw || typeof raw.titleId !== 'string' || !raw.who) return null;
  const w = raw.who;
  const who = w.kind === 'mikast'
    ? { kind: 'mikast', link: str(w.link), pid: str(w.pid), name: str(w.name) || '(no name)', section: str(w.section) }
    : { kind: 'outside', name: str(w.name) || 'Outside borrower', note: str(w.note), section: '' };
  const nums = v => Array.isArray(v) ? v.map(Number).filter(n => n >= 1) : null;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(), titleId: raw.titleId, who,
    out: str(raw.out), due: /^\d{4}-\d{2}-\d{2}$/.test(str(raw.due)) ? raw.due : '', note: str(raw.note),
    copies: nums(raw.copies), count: Math.max(0, Math.floor(Number(raw.count)) || 0),
    back: (Array.isArray(raw.back) ? raw.back : []).filter(Boolean).map(b => ({ d: str(b.d), copies: nums(b.copies), count: Math.max(0, Math.floor(Number(b.count)) || 0), cond: str(b.cond) }))
  };
}

// ── Loans ─────────────────────────────────────────────────────────────
function loanOpenCopies(l) {
  if (!l.copies) return [];
  const back = new Set(l.back.flatMap(b => b.copies || []));
  return l.copies.filter(n => !back.has(n));
}
function loanOpenCount(l) {
  if (l.copies) return loanOpenCopies(l).length;
  return Math.max(0, l.count - l.back.reduce((s, b) => s + (b.copies ? 0 : b.count), 0));
}
function loanOverdue(l) { return !!l.due && l.due < isoToday() && loanOpenCount(l) > 0; }
// Loans by title, worked out again when the loans change
let loanIdx = null, loanIdxDoc = null;
function loansChanged() { loanIdx = null; }
function loansOf(t) {
  if (!loanIdx || loanIdxDoc !== doc) {
    loanIdx = new Map();
    loanIdxDoc = doc;
    doc.loans.forEach(l => { if (!loanIdx.has(l.titleId)) loanIdx.set(l.titleId, []); loanIdx.get(l.titleId).push(l); });
  }
  return loanIdx.get(t.id) || [];
}
function openLoansOf(t) { return loansOf(t).filter(l => loanOpenCount(l) > 0); }

// ── Copies and counts ─────────────────────────────────────────────────
function isNumbered(t) { return str(valOf(t, 'copyMode')) !== 'Count only'; }
function ownedOf(t) { const n = parseNumber(valOf(t, 'copies')); return n == null ? null : Math.max(0, Math.floor(n)); }
function liveCopies(t) { return t.copies.filter(c => c.status !== 'retired'); }
function copyByN(t, n) { return t.copies.find(c => c.n === n) || null; }
function copyId(t, n) { return fmtCopyId(t.tid || '?', n); }
function titleStats(t) {
  const open = openLoansOf(t);
  const out = open.reduce((s, l) => s + loanOpenCount(l), 0);
  const overdue = open.filter(loanOverdue).reduce((s, l) => s + loanOpenCount(l), 0);
  const missing = isNumbered(t) ? t.copies.filter(c => c.status === 'missing').length : 0;
  const ownedNum = ownedOf(t);
  const owned = isNumbered(t) && t.copies.length ? liveCopies(t).length : (ownedNum || 0);
  return { owned, out, overdue, missing, avail: Math.max(0, owned - out - missing), retired: t.copies.filter(c => c.status === 'retired').length };
}
// The worked-out columns
function calcValue(t, id) {
  if (id === '@id') return t.tid || '';
  if (HISTORY_CALC.has(id)) return historyValue(t, id);          // programs.js
  const s = titleStats(t);
  switch (id) {
    case '@out':     return s.out ? String(s.out) : '';
    case '@avail':   return String(s.avail);
    case '@missing': return s.missing ? String(s.missing) : '';
    case '@overdue': return s.overdue ? String(s.overdue) : '';
    case '@status':  return [s.out ? 'out' : '', s.overdue ? 'overdue' : '', s.missing ? 'missing' : ''].filter(Boolean);
  }
  return '';
}
const STATUS_LABELS = new Map([['out', 'Has copies out'], ['overdue', 'Has copies overdue'], ['missing', 'Has missing copies']]);

function logCopy(c, act, who, cond, note) {
  c.log.push({ d: isoToday(), act, who: who || '', cond: cond || '', note: note || '' });
}

// ── IDs ───────────────────────────────────────────────────────────────
function tidIndex() { const m = new Map(); doc.titles.forEach(t => { if (t.tid) m.set(t.tid, t); }); return m; }
function tidExists(id) { return doc.titles.some(t => t.tid === id); }
// Box labels (2b) share the number series: a box ID is never a title's
function boxById(id) { return (doc.boxes || []).find(b => b.id === id) || null; }
function newTid(used) {
  used = used || new Set(doc.titles.map(t => t.tid).filter(Boolean));
  let id;
  do { id = makeTid(doc.idLetters || 'K', doc.nextId++); } while (used.has(id) || boxById(id));
  used.add(id);
  return id;
}
// Keep nextId past every number in use
function bumpNextId() { doc.nextId = Math.max(doc.nextId, ...doc.titles.map(t => idNumberOf(t.tid) + 1), ...(doc.boxes || []).map(b => idNumberOf(b.id) + 1)); }

// Copies owned -> the copy records. ask: asks before retiring; else retires only what is In.
// Returns { added, retired, short } (short: copies that couldn't be retired because they are out or missing)
async function syncCopies(t, ask_) {
  const res = { added: 0, retired: 0, short: 0 };
  if (!isNumbered(t)) return res;
  const owned = ownedOf(t);
  if (owned == null) return res;                     // blank or not a number: nothing changes
  const live = liveCopies(t);
  if (owned > live.length) {
    let next = t.copies.reduce((m, c) => Math.max(m, c.n), 0) + 1;
    for (let i = live.length; i < owned; i++) {
      const c = { n: next++, cond: 'Good', status: 'in', note: '', printed: false, loan: null, log: [] };
      logCopy(c, 'added');
      t.copies.push(c);
      res.added++;
    }
  } else if (owned < live.length) {
    const want = live.length - owned;
    const can = live.filter(c => c.status === 'in').sort((a, b) => b.n - a.n).slice(0, want);
    res.short = want - can.length;
    if (ask_) {
      if (res.short) {
        await ask(`Only ${can.length} of the ${want} copies can be retired.`, `The others are checked out or missing. Check them in (or mark them found) first. Copies owned goes back to ${live.length - can.length}.`,
          [{ label: 'OK', value: true, cls: 'mi-btn-go' }], true);
      }
      if (can.length) {
        const nums = can.map(c => '#' + c.n).sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1)));
        const ok = await ask(`Retire ${plural(can.length, 'copy', 'copies')} of “${titleName(t) || 'this title'}”?`,
          `${nums.join(', ')} ${can.length === 1 ? 'is' : 'are'} taken off the shelf list. ${can.length === 1 ? 'It keeps its' : 'They keep their'} number and history; the numbers aren’t used again. (A particular copy can be retired from its own window instead.)`,
          [{ label: 'Cancel', value: false }, { label: 'Retire', value: true, cls: 'mi-btn-go' }], false);
        if (!ok) { setOwned(t, live.length); return res; }
      }
    }
    can.forEach(c => { c.status = 'retired'; logCopy(c, 'retired'); });
    res.retired = can.length;
    if (res.short) setOwned(t, live.length - can.length);
  }
  return res;
}
// Copies owned shown as the copies there are (after retiring / restoring one)
function setOwned(t, n) {
  const f = fieldByRole('copies');
  if (f) t.v[f.id] = String(n);
}

// A new title (added, duplicated, imported): an ID, and its copies
function copiesNewTitle(t, used) {
  if (!t.tid) t.tid = newTid(used);
  if (!Array.isArray(t.copies)) t.copies = [];
  return syncCopies(t, false);
}
function copiesForgetTitle(t) {
  doc.loans = doc.loans.filter(l => l.titleId !== t.id);
  loansChanged();
}

// Copies owned or Copy mode changed on the card
async function copiesFieldChanged(t, f) {
  if (!f || (f.role !== 'copies' && f.role !== 'copyMode')) return;
  const r = await syncCopies(t, true);
  if (r.added || r.retired) markDirty();
  if (cardEl.dataset.id === t.id) renderCopiesSec(t);
  renderRow(t);
  if (f.role === 'copies') {
    const box = cardEl.querySelector(`[data-fid="${CSS.escape(f.id)}"]`);
    if (box && document.activeElement !== box) box.value = str(t.v[f.id]);
  }
}

// A Phase 1 library (no IDs yet): ask for the letters once, then make every title's ID and copies
async function upgradeIds() {
  const need = doc.titles.filter(t => !t.tid);
  const needCopies = doc.titles.filter(t => isNumbered(t) && !t.copies.length && ownedOf(t));
  if (!need.length && !needCopies.length) { doc.needLetters = false; return; }
  const forDoc = doc;
  if (doc.needLetters && need.length) {
    let letters = null;
    while (letters == null) {
      const v = await promptText('ID letters for this library',
        `Every title gets an ID for its folder label (K000031), and each copy the title’s ID and its number (K000031-14), for copy labels and checking in and out. The letters keep library IDs apart from student ID numbers. 1 to 4 letters; they can be changed later on the library card (Fields).`,
        doc.idLetters || 'K', 'Make IDs');
      if (doc !== forDoc) return;
      if (v == null) { letters = doc.idLetters || 'K'; break; }
      const u = normId(v);
      if (ID_LETTERS_RX.test(u)) letters = u; else toast('Use 1 to 4 letters, A to Z.', 'err');
    }
    doc.idLetters = letters;
  }
  doc.needLetters = false;
  const used = new Set(doc.titles.map(t => t.tid).filter(Boolean));
  let copies = 0;
  for (const t of doc.titles) {
    if (!t.tid) t.tid = newTid(used);
    if (isNumbered(t) && !t.copies.length) copies += (await syncCopies(t, false)).added;
  }
  markDirty();
  searchCache.clear();
  renderLibrary();
  if (mode === 'fields') renderFields();
  toast(`Made ${plural(need.length, 'title ID')} and ${plural(copies, 'numbered copy', 'numbered copies')}. Nothing is printed until you ask. Save to keep them.`, 'ok');
}

// The ID typed on the card (to match a label already on a folder)
async function setTid(t, raw, inputEl) {
  const v = normId(raw);
  const back = () => { if (inputEl) inputEl.value = t.tid; };
  if (v === t.tid) { back(); return; }
  const kind = classifyId(v);
  if (!v || kind === 'bad' || parseCopyId(v)) { toast('An ID is letters and digits, with no dash (a dash and digits make a copy ID).', 'err'); back(); return; }
  if (kind === 'number') { toast('Start the ID with letters, so it can’t be mistaken for a student ID.', 'err'); back(); return; }
  if (doc.titles.some(x => x !== t && x.tid === v)) { toast(`${v} is already another title’s ID.`, 'err'); back(); return; }
  if (boxById(v)) { toast(`${v} is the ID of the box label for “${boxById(v).location}”.`, 'err'); back(); return; }
  const printed = t.tidPrinted || t.copies.some(c => c.printed);
  if (printed) {
    const ok = await ask(`Change the ID to ${v}?`, `Labels already printed for this title (${t.tid}${t.copies.some(c => c.printed) ? ', and its copies' : ''}) won’t scan any more; print new ones.`,
      [{ label: 'Cancel', value: false }, { label: 'Change', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) { back(); return; }
    t.tidPrinted = false;
    t.copies.forEach(c => { c.printed = false; });
  }
  t.tid = v;
  bumpNextId();
  forgetSearch(t);
  markDirty();
  renderCopiesSec(t);
  renderRow(t);
}

// ── The Copies section on the title card ──────────────────────────────
let showRetired = false;
function copiesHtml(t) {
  return `<div class="sec cp-sec" id="cpSec">${copiesInner(t)}</div>`;
}
function renderCopiesSec(t) {
  const el = document.getElementById('cpSec');
  if (el && cardEl.dataset.id === t.id) el.innerHTML = copiesInner(t);
}
function dueText(iso) { return iso ? fmtDate(iso) : ''; }
function copiesInner(t) {
  const s = titleStats(t);
  const num = isNumbered(t);
  const open = openLoansOf(t);
  const overdueN = new Set(open.filter(loanOverdue).flatMap(l => loanOpenCopies(l)));
  const loanOfN = new Map(open.flatMap(l => loanOpenCopies(l).map(n => [n, l])));
  const owned = ownedOf(t);
  const chips = num ? t.copies.filter(c => showRetired || c.status !== 'retired').map(c => {
    const st = c.status === 'out' && overdueN.has(c.n) ? 'overdue' : c.status;
    const l = loanOfN.get(c.n);
    const tip = `${copyId(t, c.n)} · ${st === 'overdue' ? 'overdue' : c.status}${l ? ' · ' + whoText(l.who) + (l.due ? ' · due ' + dueText(l.due) : '') : ''}${c.cond !== 'Good' ? ' · ' + c.cond : ''}`;
    return `<button class="cp-chip st-${st}${c.cond !== 'Good' ? ' worn' : ''}" data-cp-copy="${c.n}" title="${esc(tip)}">${String(c.n).padStart(2, '0')}</button>`;
  }).join('') : '';
  // Who has it, grouped by borrower
  const byWho = new Map();
  open.forEach(l => {
    const k = whoKey(l.who);
    if (!byWho.has(k)) byWho.set(k, { who: l.who, items: [] });
    byWho.get(k).items.push(l);
  });
  const outRows = [...byWho.values()].sort((a, b) => fold(a.who.name).localeCompare(fold(b.who.name))).map(g => {
    const what = g.items.map(l => l.copies ? loanOpenCopies(l).map(n => '#' + String(n).padStart(2, '0')).join(' ') : `${loanOpenCount(l)} cop${loanOpenCount(l) === 1 ? 'y' : 'ies'}`).join(' · ');
    const due = g.items.map(l => l.due).filter(Boolean).sort()[0];
    const late = g.items.some(loanOverdue);
    return `<div class="cp-out-row"><span class="cp-out-who">${esc(whoText(g.who))}</span><span class="cp-out-what">${esc(what)}</span><span class="cp-out-due${late ? ' warn' : ''}">${due ? (late ? 'overdue ' : 'due ') + esc(dueText(due)) : ''}</span></div>`;
  }).join('');
  const notSynced = num && owned != null && t.copies.length && owned !== liveCopies(t).length;
  return `
    <div class="sec-head"><span class="sec-title">Copies</span><span class="sec-count">${num ? 'numbered' : 'count only'}</span></div>
    <div class="cp-idrow"><span class="mi-label">Title ID</span>
      <input class="mi-input cp-tid" data-cp-tid="1" value="${esc(t.tid)}" spellcheck="false" title="The ID on the folder label; change it to match a label already on the folder">
      <span class="f-hint inline">${num && t.copies.length ? `copies: ${esc(copyId(t, t.copies[0].n))} …` : num ? 'copies: ' + esc(copyId(t, 1)) + ' …' : 'scan this ID for a count-only title'}</span></div>
    <div class="cp-stats">
      <span><b>${s.owned}</b> owned</span><span><b>${s.out}</b> out</span>
      ${s.overdue ? `<span class="warn"><b>${s.overdue}</b> overdue</span>` : ''}
      ${s.missing ? `<span class="warn"><b>${s.missing}</b> missing</span>` : ''}
      <span><b>${s.avail}</b> available</span>
    </div>
    ${num && !t.copies.length ? `<div class="f-hint">${owned ? '' : 'Type Copies owned above and the copies are made: #1, #2…'}</div>` : ''}
    ${notSynced ? `<div class="f-warn">Copies owned says ${owned}; there are ${liveCopies(t).length}. Leave the box to bring them in step.</div>` : ''}
    <div class="sec-btns">
      <button class="mi-btn sm-btn" data-cp="out"${s.avail ? '' : ' disabled'} title="Check copies out to singers or another borrower">Check Out…</button>
      <button class="mi-btn sm-btn" data-cp="in"${s.out ? '' : ' disabled'} title="Check copies back in (or collect from a group)">Check In…</button>
      ${num ? `<button class="mi-btn sm-btn" data-cp="handout"${s.avail ? '' : ' disabled'} title="A copy for every singer in a MiKast group or section">Hand Out to a Group…</button>` : ''}
      <button class="mi-btn sm-btn" data-cp="labels" title="Copy and folder labels for this title">Print Labels…</button>
      ${num && t.copies.length ? '<button class="mi-btn sm-btn" data-cp="history" title="Every copy’s check-outs, returns and changes">History…</button>' : ''}
    </div>
    ${num && t.copies.length ? `<div class="cp-grid">${chips}</div>
      <div class="cp-legend"><span class="cp-key st-in"></span>in <span class="cp-key st-out"></span>out <span class="cp-key st-overdue"></span>overdue <span class="cp-key st-missing"></span>missing
      ${s.retired ? `<button class="t-link" data-cp="retired">${showRetired ? 'Hide' : 'Show'} ${s.retired} retired</button>` : ''}</div>` : ''}
    ${outRows ? `<div class="cp-out"><div class="mi-label">Out now</div>${outRows}</div>` : ''}`;
}

cardEl.addEventListener('change', e => {
  if (e.target.dataset.cpTid == null) return;
  const t = cardTitle();
  if (t) setTid(t, e.target.value, e.target);
});
cardEl.addEventListener('keydown', e => {
  if (e.target.dataset.cpTid != null && e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
});
cardEl.addEventListener('click', e => {
  const t = cardTitle();
  if (!t) return;
  const chip = e.target.closest('[data-cp-copy]');
  if (chip) { openCopy(t, Number(chip.dataset.cpCopy)); return; }
  const b = e.target.closest('[data-cp]');
  if (!b || b.disabled) return;
  const a = b.dataset.cp;
  if (a === 'out') openCheckOut(t);
  else if (a === 'in') openCheckIn(t);
  else if (a === 'handout') openHandOut(t);
  else if (a === 'labels') openLabels(t);                  // print.js
  else if (a === 'history') openReports(t, 'history');     // print.js
  else if (a === 'retired') { showRetired = !showRetired; renderCopiesSec(t); }
});

// After a check-out, check-in or copy change
function afterLoanChange(t) {
  loansChanged();
  markDirty();
  if (cardEl.dataset.id === t.id) {             // the whole card: Copies owned may have changed too
    const top = cardEl.scrollTop;
    renderCard();
    cardEl.scrollTop = top;
  }
  renderRow(t);
}

// ── Doing it ──────────────────────────────────────────────────────────
// ns: copy numbers (numbered), or count: how many (count only)
function checkOut(t, who, ns, count, due, note) {
  const l = { id: uid(), titleId: t.id, who, out: isoToday(), due: due || '', note: note || '', copies: ns ? ns.slice() : null, count: ns ? 0 : count, back: [] };
  if (ns) ns.forEach(n => {
    const c = copyByN(t, n);
    if (!c) return;
    c.status = 'out'; c.loan = l.id;
    logCopy(c, 'out', who.name, '', due ? 'due ' + fmtDate(due) : '');
  });
  doc.loans.push(l);
  loansChanged();
  return l;
}
// items: [{ loan, n } | { loan, count }], cond: '' (unchanged) | Good | Worn | Damaged | Missing
function checkIn(t, items) {
  const byLoan = new Map();
  items.forEach(it => { if (!byLoan.has(it.loan)) byLoan.set(it.loan, []); byLoan.get(it.loan).push(it); });
  for (const [l, its] of byLoan) {
    const numbered = its.filter(x => x.n != null);
    const condOf = c => c || '';
    // One back entry per condition, so the history says what came back how
    const groups = new Map();
    numbered.forEach(x => { const k = condOf(x.cond); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x.n); });
    for (const [cond, ns] of groups) {
      l.back.push({ d: isoToday(), copies: ns, count: 0, cond });
      ns.forEach(n => {
        const c = copyByN(t, n);
        if (!c) return;
        c.loan = null;
        if (cond === 'Missing') { c.status = 'missing'; logCopy(c, 'missing', l.who.name, '', 'not returned'); }
        else { c.status = 'in'; if (COPY_CONDS.includes(cond)) c.cond = cond; logCopy(c, 'in', l.who.name, cond); }
      });
    }
    its.filter(x => x.count != null).forEach(x => { if (x.count > 0) l.back.push({ d: isoToday(), copies: null, count: x.count, cond: condOf(x.cond) }); });
  }
  loansChanged();
}
// The copy's own changes
function copyAct(t, c, act) {
  if (act === 'missing') {
    if (c.status === 'out') { const l = doc.loans.find(x => x.id === c.loan); if (l) checkIn(t, [{ loan: l, n: c.n, cond: 'Missing' }]); return; }
    c.status = 'missing'; logCopy(c, 'missing');
  } else if (act === 'found') { c.status = 'in'; logCopy(c, 'found'); }
  else if (act === 'retire') { c.status = 'retired'; logCopy(c, 'retired'); setOwned(t, liveCopies(t).length); }
  else if (act === 'restore') { c.status = 'in'; logCopy(c, 'restored'); setOwned(t, liveCopies(t).length); }
  else if (act === 'checkin') { const l = doc.loans.find(x => x.id === c.loan); if (l) checkIn(t, [{ loan: l, n: c.n, cond: '' }]); }
  loansChanged();
}

// ── Windows ───────────────────────────────────────────────────────────
const cpOverlay = document.getElementById('cpOverlay');
const cpBody = document.getElementById('cpBody');
let cpd = null;                 // the open window's state
function cpOpen() { return cpOverlay.classList.contains('open'); }
function closeCp() { cpOverlay.classList.remove('open'); cpd = null; }
function showCp() { renderCp(); cpOverlay.classList.add('open'); }
function renderCp() {
  if (!cpd) return;
  if (cpd.kind === 'pho' || cpd.kind === 'pco') { cpBody.className = 'modal cp-dlg'; cpBody.innerHTML = progFoldersHtml(); return; }    // programs.js
  if (cpd.kind === 'fho' || cpd.kind === 'fco') { cpBody.className = 'modal cp-dlg'; cpBody.innerHTML = festMusicHtml(); return; }     // festivals.js
  if (cpd.kind === 'orec') { cpBody.className = 'modal cp-dlg'; cpBody.innerHTML = receiveHtml(); return; }                            // orders.js
  if (cpd.kind === 'vend') { cpBody.className = 'modal cp-dlg vd-dlg'; cpBody.innerHTML = vendorsHtml(); return; }                    // orders.js
  const t = titleById(cpd.titleId);
  if (!t) { closeCp(); return; }
  cpBody.className = 'modal cp-dlg' + (cpd.kind === 'copy' ? ' cp-copy-dlg' : '');
  cpBody.innerHTML = cpd.kind === 'out' ? checkOutHtml(t) : cpd.kind === 'in' ? checkInHtml(t) : cpd.kind === 'handout' ? handOutHtml(t) : copyDlgHtml(t);
}
function cpKeydown(e) {
  if (!cpOpen()) return false;
  if (e.key === 'Escape') { e.preventDefault(); closeCp(); }
  return true;
}
function lastDue() { let v = ''; try { v = localStorage.getItem(DUE_KEY) || ''; } catch (_) {} return v && v >= isoToday() ? v : ''; }
function rememberDue(v) { try { localStorage.setItem(DUE_KEY, v || ''); } catch (_) {} }
function dueNoteHtml(state) {
  return `<div class="cp-row2">
    <label><span class="mi-label">Due</span><input class="mi-input cp-due" type="date" data-cpf="due" value="${esc(state.due)}"></label>
    <label class="cp-grow"><span class="mi-label">Note</span><input class="mi-input" data-cpf="note" value="${esc(state.note)}" placeholder="optional" spellcheck="false"></label></div>`;
}
function hasBorrowers() { return doc.mikastLinks.length > 0; }

// Check Out
function openCheckOut(t) {
  cpd = { kind: 'out', titleId: t.id, rows: [], q: '', outName: '', outNote: '', due: lastDue(), note: '', showOutside: !hasBorrowers() };
  showCp();
  setTimeout(() => { const q = document.getElementById('coQ') || document.getElementById('coOutName'); if (q) q.focus(); }, 0);
}
function availNums(t, except) {
  const taken = new Set(except || []);
  return t.copies.filter(c => c.status === 'in' && !taken.has(c.n)).map(c => c.n);
}
function coRowProblem(t, r, i) {
  if (!isNumbered(t)) return r.count >= 1 ? '' : 'How many?';
  const c = copyByN(t, r.n);
  if (!c) return `There’s no copy #${r.n}.`;
  if (c.status !== 'in') return `#${r.n} is ${c.status === 'out' ? 'out' : c.status}.`;
  if (cpd.rows.some((x, j) => j !== i && x.n === r.n)) return `#${r.n} is on another line.`;
  return '';
}
function checkOutHtml(t) {
  const num = isNumbered(t);
  const s = titleStats(t);
  const keys = new Set(cpd.rows.map(r => whoKey(r.who)));
  const results = hasBorrowers() ? mkSearch(cpd.q, 40).filter(p => !keys.has(p.key)) : [];
  const hasNow = new Map(openLoansOf(t).map(l => [whoKey(l.who), l]));
  const total = num ? cpd.rows.length : cpd.rows.reduce((n, r) => n + (r.count || 0), 0);
  const bad = cpd.rows.some((r, i) => coRowProblem(t, r, i)) || (!num && total > s.avail);
  return `
    <div class="modal-title">Check Out: ${esc(titleName(t) || '(untitled)')}</div>
    <div class="modal-sub">${s.avail} of ${s.owned} available. ${num ? 'Each borrower gets the next copy; change the number to give a particular one.' : 'Count only: how many each borrower takes.'}</div>
    <div class="co-grid">
      <div class="co-pick">
        ${hasBorrowers() ? `<input class="mi-input" id="coQ" placeholder="Find a singer: name, section, group…" value="${esc(cpd.q)}" spellcheck="false">
        <div class="co-results mi-scroll">${results.map(p => `<button class="co-res${p.active ? '' : ' inactive'}" data-co-add="${esc(p.key)}"><span class="co-name">${esc(p.name)}</span><span class="co-meta">${esc([p.section, p.groups.join(', ')].filter(Boolean).join(' · '))}${hasNow.has(p.key) ? ' · has one' : ''}</span></button>`).join('') || '<div class="f-hint">No one matches.</div>'}</div>`
        : '<div class="f-hint">No MiKast file is linked, so only outside borrowers can be added. Link one on the library card (Fields view).</div>'}
        <div class="co-outside">${cpd.showOutside ? `
          <input class="mi-input" id="coOutName" placeholder="Outside borrower: name" value="${esc(cpd.outName)}" spellcheck="false">
          <input class="mi-input" id="coOutNote" placeholder="School / note" value="${esc(cpd.outNote)}" spellcheck="false">
          <button class="mi-btn sm-btn" data-co="addout">Add</button>` : '<button class="t-link" data-co="showout">+ Outside borrower…</button>'}</div>
      </div>
      <div class="co-rows">
        <div class="mi-label">Checking out to</div>
        <div class="co-list mi-scroll">${cpd.rows.map((r, i) => {
          const pr = coRowProblem(t, r, i);
          return `<div class="co-row${pr ? ' bad' : ''}"><span class="co-name">${esc(whoText(r.who))}</span>
            ${num ? `<span class="co-copy">#<input class="mi-input co-n" data-co-n="${i}" value="${r.n}" inputmode="numeric"></span>`
                  : `<span class="co-copy"><input class="mi-input co-n" data-co-c="${i}" value="${r.count}" inputmode="numeric"> copies</span>`}
            <button class="mi-btn sm-btn x-btn" data-co-del="${i}" title="Take off">✕</button>
            ${pr ? `<div class="co-prob">${esc(pr)}</div>` : ''}</div>`;
        }).join('') || '<div class="f-hint">Pick borrowers on the left.</div>'}</div>
        ${!num && total > s.avail ? `<div class="f-warn">Only ${s.avail} available.</div>` : ''}
      </div>
    </div>
    ${dueNoteHtml(cpd)}
    <div class="modal-btns"><button class="mi-btn" data-co="cancel">Cancel</button><button class="mi-btn mi-btn-go" data-co="go" style="padding:9px 18px"${cpd.rows.length && !bad ? '' : ' disabled'}>Check Out ${total || ''}</button></div>`;
}
function coAdd(t, who) {
  if (cpd.rows.some(r => whoKey(r.who) === whoKey(who))) return;
  if (isNumbered(t)) {
    const n = availNums(t, cpd.rows.map(r => r.n))[0];
    if (n == null) { toast('No more copies available.', 'err'); return; }
    cpd.rows.push({ who, n });
  } else cpd.rows.push({ who, count: 1 });
}

// Check In (and Collect: show one group)
function openCheckIn(t) {
  cpd = { kind: 'in', titleId: t.id, group: '', ticked: new Set(), cond: {}, counts: {} };
  showCp();
}
function checkInItems(t) {
  const groupMembers = cpd.group ? new Set(mkPeople().filter(p => p.groupIds.some(g => p.link + ':' + g === cpd.group)).map(p => p.key)) : null;
  const items = [];
  openLoansOf(t).forEach(l => {
    if (groupMembers && !(l.who.kind === 'mikast' && groupMembers.has(whoKey(l.who)))) return;
    if (l.copies) loanOpenCopies(l).forEach(n => items.push({ key: l.id + ':' + n, loan: l, n }));
    else items.push({ key: l.id + ':c', loan: l, count: loanOpenCount(l) });
  });
  return items.sort((a, b) => fold(a.loan.who.name).localeCompare(fold(b.loan.who.name)) || (a.n || 0) - (b.n || 0));
}
function checkInHtml(t) {
  const items = checkInItems(t);
  const groups = mkGroups();
  const ticked = items.filter(it => cpd.ticked.has(it.key));
  const n = ticked.reduce((s, it) => s + (it.n != null ? 1 : Math.min(it.count, Math.max(0, Number(cpd.counts[it.key] != null ? cpd.counts[it.key] : it.count)) || 0)), 0);
  const condSel = it => `<select class="mi-select ci-cond" data-ci-cond="${esc(it.key)}">${['', ...COPY_CONDS, 'Missing'].map(c => `<option value="${c}"${(cpd.cond[it.key] || '') === c ? ' selected' : ''}>${c || 'As it was'}</option>`).join('')}</select>`;
  return `
    <div class="modal-title">Check In: ${esc(titleName(t) || '(untitled)')}</div>
    <div class="modal-sub">Tick what came back. “Missing” marks a copy that won’t come back.</div>
    <div class="ci-top">
      ${groups.length ? `<label class="tb-field"><span class="mi-label">Show</span><select class="mi-select" id="ciGroup"><option value="">Everyone</option>${groups.map(g => `<option value="${esc(g.key)}"${cpd.group === g.key ? ' selected' : ''}>${esc(g.name)}${doc.mikastLinks.length > 1 ? ' (' + esc(g.linkName) + ')' : ''}</option>`).join('')}</select></label>` : ''}
      <div class="tb-fill"></div>
      <button class="mi-btn sm-btn" data-ci="all">Tick All Shown</button><button class="mi-btn sm-btn" data-ci="none">None</button>
    </div>
    <div class="ci-list mi-scroll">${items.map(it => `
      <div class="ci-row${loanOverdue(it.loan) ? ' late' : ''}">
        <label class="f-check"><input type="checkbox" data-ci-tick="${esc(it.key)}"${cpd.ticked.has(it.key) ? ' checked' : ''}>
          <span class="ci-what">${it.n != null ? esc(copyId(t, it.n)) : `<input class="mi-input co-n" data-ci-count="${esc(it.key)}" value="${esc(String(cpd.counts[it.key] != null ? cpd.counts[it.key] : it.count))}" inputmode="numeric"> of ${it.count}`}</span></label>
        <span class="ci-who">${esc(whoText(it.loan.who))}</span>
        <span class="ci-due${loanOverdue(it.loan) ? ' warn' : ''}">${it.loan.due ? (loanOverdue(it.loan) ? 'overdue ' : 'due ') + esc(dueText(it.loan.due)) : 'out ' + esc(dueText(it.loan.out))}</span>
        ${condSel(it)}
      </div>`).join('') || `<div class="f-hint">${cpd.group ? 'No one in that group has a copy out.' : 'Nothing is out.'}</div>`}</div>
    <div class="modal-btns"><button class="mi-btn" data-ci="cancel">Cancel</button><button class="mi-btn mi-btn-go" data-ci="go" style="padding:9px 18px"${n ? '' : ' disabled'}>Check In ${n || ''}</button></div>`;
}

// Hand Out to a Group
const HO_KEY = 'mikhoral.handoutOrder';
function openHandOut(t) {
  if (!hasBorrowers()) { toast('Link a MiKast file first: Fields view ▸ library card ▸ Borrowers.', 'note'); return; }
  let order = 'section';
  try { order = localStorage.getItem(HO_KEY) === 'last' ? 'last' : 'section'; } catch (_) {}
  const groups = mkGroups();
  cpd = { kind: 'handout', titleId: t.id, group: groups.length ? groups[0].key : '', section: '', order, skip: true, due: lastDue(), note: '' };
  showCp();
}
function groupPeople(key) {
  return mkPeople().filter(p => p.active && p.groupIds.some(g => p.link + ':' + g === key));
}
function handOutPlan(t) {
  const holders = new Set(openLoansOf(t).map(l => whoKey(l.who)));
  let people = groupPeople(cpd.group).filter(p => !cpd.section || p.section === cpd.section);
  const byLast = (a, b) => fold(a.last + ' ' + a.first).localeCompare(fold(b.last + ' ' + b.first));
  const secRank = s => { const i = PART_ORDER.indexOf(fold(s)); return i < 0 ? 99 : i; };
  people.sort(cpd.order === 'last' ? byLast : (a, b) => (secRank(a.section) - secRank(b.section)) || fold(a.section).localeCompare(fold(b.section)) || byLast(a, b));
  const skipped = cpd.skip ? people.filter(p => holders.has(p.key)) : [];
  if (cpd.skip) people = people.filter(p => !holders.has(p.key));
  const nums = availNums(t);
  const plan = people.map((p, i) => ({ p, n: nums[i] != null ? nums[i] : null }));
  return { plan, skipped, short: plan.filter(x => x.n == null).length };
}
// Section order for "by section": the usual choir order, then anything else A–Z
const PART_ORDER = ['s1', 'soprano 1', 's2', 'soprano 2', 's', 'soprano', 'a1', 'alto 1', 'a2', 'alto 2', 'a', 'alto', 't1', 'tenor 1', 't2', 'tenor 2', 't', 'tenor', 'b1', 'baritone', 'bari', 'b2', 'bass 2', 'b', 'bass'];
function handOutHtml(t) {
  const groups = mkGroups();
  const sections = [...new Set(groupPeople(cpd.group).map(p => p.section).filter(Boolean))].sort((a, b) => {
    const r = s => { const i = PART_ORDER.indexOf(fold(s)); return i < 0 ? 99 : i; };
    return r(a) - r(b) || a.localeCompare(b);
  });
  const { plan, skipped, short } = handOutPlan(t);
  const go = plan.filter(x => x.n != null).length;
  return `
    <div class="modal-title">Hand Out: ${esc(titleName(t) || '(untitled)')}</div>
    <div class="modal-sub">A copy for every active singer in a MiKast group, numbers in order.</div>
    <div class="ho-top">
      <label class="tb-field"><span class="mi-label">Group</span><select class="mi-select" id="hoGroup">${groups.map(g => `<option value="${esc(g.key)}"${cpd.group === g.key ? ' selected' : ''}>${esc(g.name)}${doc.mikastLinks.length > 1 ? ' (' + esc(g.linkName) + ')' : ''}</option>`).join('')}</select></label>
      <label class="tb-field"><span class="mi-label">Section</span><select class="mi-select" id="hoSec"><option value="">All</option>${sections.map(s => `<option value="${esc(s)}"${cpd.section === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      <div class="seg"><button class="mi-btn seg-btn${cpd.order === 'section' ? ' on' : ''}" data-ho-order="section">By section, then name</button><button class="mi-btn seg-btn${cpd.order === 'last' ? ' on' : ''}" data-ho-order="last">By last name</button></div>
      <label class="f-check"><input type="checkbox" id="hoSkip"${cpd.skip ? ' checked' : ''}> Skip anyone who has one</label>
    </div>
    <div class="ci-list mi-scroll">${plan.map(x => `<div class="ci-row"><span class="ci-what">${x.n != null ? esc(copyId(t, x.n)) : '<span class="warn">none left</span>'}</span><span class="ci-who">${esc(x.p.name)}</span><span class="ci-due">${esc(x.p.section)}</span></div>`).join('') || '<div class="f-hint">No one to hand out to.</div>'}</div>
    <div class="im-note">${plural(go, 'copy', 'copies')} to hand out${skipped.length ? ` · ${skipped.length} skipped (already have one)` : ''}${short ? ` · <span class="warn">${short} without a copy: not enough available</span>` : ''}.</div>
    ${dueNoteHtml(cpd)}
    <div class="modal-btns"><button class="mi-btn" data-ho="cancel">Cancel</button><button class="mi-btn mi-btn-go" data-ho="go" style="padding:9px 18px"${go ? '' : ' disabled'}>Hand Out ${go || ''}</button></div>`;
}

// One copy
function openCopy(t, n) {
  if (!copyByN(t, n)) return;
  cpd = { kind: 'copy', titleId: t.id, n };
  showCp();
}
const ACT_WORDS = { added: 'Added', out: 'Checked out', in: 'Checked in', missing: 'Marked missing', found: 'Found', retired: 'Retired', restored: 'Back in use', cond: 'Condition', note: 'Note' };
function copyDlgHtml(t) {
  const c = copyByN(t, cpd.n);
  if (!c) return '';
  const l = c.loan ? doc.loans.find(x => x.id === c.loan) : null;
  const late = l && loanOverdue(l);
  return `
    <div class="modal-title cp-copy-id">${esc(copyId(t, c.n))}</div>
    <div class="modal-sub">${esc(titleName(t) || '(untitled)')} · copy #${c.n}</div>
    <div class="f-row"><span class="mi-label">Status</span><div class="f-static">${c.status === 'out' ? `Out to <b>${esc(l ? whoText(l.who) : '?')}</b>${l ? ' since ' + esc(dueText(l.out)) + (l.due ? ` · <span class="${late ? 'warn' : ''}">${late ? 'overdue' : 'due'} ${esc(dueText(l.due))}</span>` : '') : ''}` : esc({ in: 'In', missing: 'Missing', retired: 'Retired' }[c.status])}</div></div>
    <div class="f-row"><span class="mi-label">Condition</span><div class="seg">${COPY_CONDS.map(k => `<button class="mi-btn seg-btn${c.cond === k ? ' on' : ''}" data-cc="${k}">${k}</button>`).join('')}</div></div>
    <div class="f-row"><span class="mi-label">Note</span><input class="mi-input" id="ccNote" value="${esc(c.note)}" placeholder="Markings, torn page…" spellcheck="false"></div>
    <div class="cc-actions">
      ${c.status === 'out' ? '<button class="mi-btn" data-ca="checkin">Check In</button>' : ''}
      ${c.status === 'in' || c.status === 'out' ? '<button class="mi-btn" data-ca="missing">Mark Missing</button>' : ''}
      ${c.status === 'missing' ? '<button class="mi-btn" data-ca="found">Found</button>' : ''}
      ${c.status === 'in' || c.status === 'missing' ? '<button class="mi-btn" data-ca="retire" title="Take it off the shelf list for good (worn out, lost); its number isn’t used again">Retire</button>' : ''}
      ${c.status === 'retired' ? '<button class="mi-btn" data-ca="restore">Back in Use</button>' : ''}
    </div>
    <div class="mi-label" style="margin-top:14px">History</div>
    <div class="cc-hist mi-scroll">${c.log.slice().reverse().map(x => `<div class="cc-h"><span class="cc-hd">${esc(dueText(x.d))}</span><span>${esc(ACT_WORDS[x.act] || x.act)}${x.who ? ' · ' + esc(x.who) : ''}${x.cond ? ' · ' + esc(x.cond) : ''}${x.note ? ' · ' + esc(x.note) : ''}</span></div>`).join('') || '<div class="f-hint">Nothing yet.</div>'}</div>
    <div class="modal-btns"><button class="mi-btn mi-btn-go" data-ca="close" style="padding:9px 18px">Done</button></div>`;
}

// ── Window events ─────────────────────────────────────────────────────
cpBody.addEventListener('input', e => {
  if (!cpd) return;
  const t = titleById(cpd.titleId);
  const el = e.target;
  if (el.dataset.cpf) { cpd[el.dataset.cpf] = el.value; return; }
  if (el.id === 'coQ') {
    cpd.q = el.value;
    const pos = el.selectionStart;
    renderCp();
    const q = document.getElementById('coQ');
    if (q) { q.focus(); try { q.setSelectionRange(pos, pos); } catch (_) {} }
    return;
  }
  if (el.id === 'coOutName') { cpd.outName = el.value; return; }
  if (el.id === 'coOutNote') { cpd.outNote = el.value; return; }
  if (el.id === 'ccNote') {
    const c = copyByN(t, cpd.n);
    if (c) { c.note = el.value; markDirty(); }
    return;
  }
  if (el.dataset.ciCount != null) { cpd.counts[el.dataset.ciCount] = el.value; return; }
});
cpBody.addEventListener('change', e => {
  if (!cpd) return;
  const t = titleById(cpd.titleId);
  const el = e.target;
  if (el.dataset.coN != null) { const r = cpd.rows[Number(el.dataset.coN)]; if (r) r.n = Math.floor(Number(el.value)) || 0; renderCp(); return; }
  if (el.dataset.coC != null) { const r = cpd.rows[Number(el.dataset.coC)]; if (r) r.count = Math.max(0, Math.floor(Number(el.value)) || 0); renderCp(); return; }
  if (el.id === 'ciGroup') { cpd.group = el.value; renderCp(); return; }
  if (el.dataset.ciTick != null) { if (el.checked) cpd.ticked.add(el.dataset.ciTick); else cpd.ticked.delete(el.dataset.ciTick); renderCp(); return; }
  if (el.dataset.ciCond != null) { cpd.cond[el.dataset.ciCond] = el.value; cpd.ticked.add(el.dataset.ciCond); renderCp(); return; }
  if (el.dataset.ciCount != null) { cpd.counts[el.dataset.ciCount] = el.value; renderCp(); return; }
  if (el.id === 'hoGroup') { cpd.group = el.value; cpd.section = ''; renderCp(); return; }
  if (el.id === 'hoSec') { cpd.section = el.value; renderCp(); return; }
  if (el.id === 'hoSkip') { cpd.skip = el.checked; renderCp(); return; }
  if (el.id === 'ccNote') { const c = copyByN(t, cpd.n); if (c) { c.note = el.value.trim(); el.value = c.note; } return; }
});
cpBody.addEventListener('keydown', e => {
  if (!cpd) return;
  const t = titleById(cpd.titleId);
  if (e.key === 'Enter' && e.target.id === 'coQ') {
    e.preventDefault();
    const first = cpBody.querySelector('[data-co-add]');
    if (first) { coAdd(t, whoFromPerson(mkPersonByKey(first.dataset.coAdd))); cpd.q = ''; renderCp(); const q = document.getElementById('coQ'); if (q) q.focus(); }
  }
  if (e.key === 'Enter' && (e.target.id === 'coOutName' || e.target.id === 'coOutNote')) { e.preventDefault(); cpBody.querySelector('[data-co="addout"]').click(); }
});
cpBody.addEventListener('click', e => {
  if (!cpd) return;
  const t = titleById(cpd.titleId);
  if (!t) return;
  const el = e.target;
  // Check Out
  const add = el.closest('[data-co-add]');
  if (add) { const p = mkPersonByKey(add.dataset.coAdd); if (p) coAdd(t, whoFromPerson(p)); cpd.q = ''; renderCp(); const q = document.getElementById('coQ'); if (q) q.focus(); return; }
  const del = el.closest('[data-co-del]');
  if (del) { cpd.rows.splice(Number(del.dataset.coDel), 1); renderCp(); return; }
  const co = el.closest('[data-co]');
  if (co) {
    const a = co.dataset.co;
    if (a === 'cancel') closeCp();
    else if (a === 'showout') { cpd.showOutside = true; renderCp(); const n = document.getElementById('coOutName'); if (n) n.focus(); }
    else if (a === 'addout') {
      if (!cpd.outName.trim()) { toast('Type the borrower’s name.', 'err'); return; }
      coAdd(t, whoOutside(cpd.outName, cpd.outNote));
      cpd.outName = ''; cpd.outNote = '';
      renderCp();
    } else if (a === 'go' && !co.disabled) {
      rememberDue(cpd.due);
      let n = 0;
      cpd.rows.forEach(r => { if (isNumbered(t)) { checkOut(t, r.who, [r.n], 0, cpd.due, cpd.note); n++; } else if (r.count > 0) { checkOut(t, r.who, null, r.count, cpd.due, cpd.note); n += r.count; } });
      closeCp();
      afterLoanChange(t);
      toast(`Checked out ${plural(n, 'copy', 'copies')}.`, 'ok');
    }
    return;
  }
  // Check In
  const ci = el.closest('[data-ci]');
  if (ci) {
    const a = ci.dataset.ci;
    const items = checkInItems(t);
    if (a === 'cancel') closeCp();
    else if (a === 'all') { items.forEach(it => cpd.ticked.add(it.key)); renderCp(); }
    else if (a === 'none') { cpd.ticked.clear(); renderCp(); }
    else if (a === 'go' && !ci.disabled) {
      const pick = items.filter(it => cpd.ticked.has(it.key)).map(it => it.n != null
        ? { loan: it.loan, n: it.n, cond: cpd.cond[it.key] || '' }
        : { loan: it.loan, count: Math.min(it.count, Math.max(0, Math.floor(Number(cpd.counts[it.key] != null ? cpd.counts[it.key] : it.count)) || 0)), cond: cpd.cond[it.key] || '' });
      const n = pick.reduce((s, x) => s + (x.n != null ? 1 : x.count), 0);
      checkIn(t, pick);
      closeCp();
      afterLoanChange(t);
      toast(`Checked in ${plural(n, 'copy', 'copies')}.`, 'ok');
    }
    return;
  }
  // Hand Out
  const ord = el.closest('[data-ho-order]');
  if (ord) { cpd.order = ord.dataset.hoOrder; try { localStorage.setItem(HO_KEY, cpd.order); } catch (_) {} renderCp(); return; }
  const ho = el.closest('[data-ho]');
  if (ho) {
    if (ho.dataset.ho === 'cancel') { closeCp(); return; }
    if (ho.dataset.ho === 'go' && !ho.disabled) {
      rememberDue(cpd.due);
      const { plan } = handOutPlan(t);
      let n = 0;
      plan.filter(x => x.n != null).forEach(x => { checkOut(t, whoFromPerson(x.p), [x.n], 0, cpd.due, cpd.note); n++; });
      closeCp();
      afterLoanChange(t);
      toast(`Handed out ${plural(n, 'copy', 'copies')}.`, 'ok');
    }
    return;
  }
  // One copy
  const cc = el.closest('[data-cc]');
  if (cc) {
    const c = copyByN(t, cpd.n);
    if (c && c.cond !== cc.dataset.cc) { c.cond = cc.dataset.cc; logCopy(c, 'cond', '', c.cond); afterLoanChange(t); renderCp(); }
    return;
  }
  const ca = el.closest('[data-ca]');
  if (ca) {
    const c = copyByN(t, cpd.n);
    if (ca.dataset.ca === 'close' || !c) { closeCp(); return; }
    copyAct(t, c, ca.dataset.ca);
    afterLoanChange(t);
    renderCp();
  }
});
