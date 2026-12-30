'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: Fast Scan and scanning anywhere (Phase 2a, Plan §4)
   - Fast Scan (full window): Check Out (the borrower, by student ID or
     name, then their copies) and Check In (copies, one after another),
     with Undo, a beep on each good scan and a low tone on a problem
   - Anywhere else, a scan (fast typing + Enter, outside a text box)
     jumps to the copy or title it is
   A USB scanner is a keyboard: it types the ID and presses Enter.
   ════════════════════════════════════════════════════════════════════ */

// ── Sounds (made in the page, no files) ───────────────────────────────
let audioCtx = null;
function beep(kind) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    const spec = kind === 'bad' ? [196, 0.32, 'square'] : kind === 'info' ? [660, 0.09, 'sine'] : [1046, 0.09, 'sine'];
    o.type = spec[2];
    o.frequency.value = spec[0];
    const t0 = audioCtx.currentTime;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(kind === 'bad' ? 0.12 : 0.18, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + spec[1]);
    o.connect(g).connect(audioCtx.destination);
    o.start(t0);
    o.stop(t0 + spec[1] + 0.02);
  } catch (_) {}
}

// ── What a scan or typed text is ──────────────────────────────────────
// { kind:'copy', t, c } | { kind:'title', t } | { kind:'number', people[] } | { kind:'name', people[] } | { kind:'unknown' }
function resolveScan(text) {
  const raw = String(text || '').trim();
  if (!raw) return { kind: 'empty' };
  const up = normId(raw);
  const idx = tidIndex();
  const pc = parseCopyId(up);
  if (pc && idx.has(pc.base)) {
    const t = idx.get(pc.base);
    const c = copyByN(t, pc.n);
    return c ? { kind: 'copy', t, c } : { kind: 'nocopy', t, n: pc.n };
  }
  if (idx.has(up)) return { kind: 'title', t: idx.get(up) };
  if (boxById(up)) return { kind: 'box', box: boxById(up) };        // a box label (2b)
  if (/^\d{4,10}$/.test(raw)) return { kind: 'number', people: mkByNumber(raw), text: raw };
  if (/[A-Za-z]/.test(raw) && !/^[A-Z]{1,4}\d+(-\d+)?$/.test(up)) return { kind: 'name', people: mkSearch(raw, 12), text: raw };
  return { kind: 'unknown', text: raw };
}

// ── Fast Scan window ──────────────────────────────────────────────────
const fastOverlay = document.getElementById('fastOverlay');
const fastBody = document.getElementById('fastBody');
let fs = null;
function fastOpen() { return fastOverlay.classList.contains('open'); }
function openFast(m) {
  // The title shown on the card is the one a plain copy number (14) belongs to, until another is scanned
  const cur = titleById(cardEl.dataset.id || '');
  fs = { mode: m === 'in' ? 'in' : 'out', who: null, due: lastDue(), note: '', entries: [], matches: [], msg: null, titleId: cur ? cur.id : '' };
  renderFast();
  fastOverlay.classList.add('open');
  focusFast();
}
function closeFast() {
  if (!fastOpen()) return;
  fastOverlay.classList.remove('open');
  fs = null;
  renderLibList();
  renderCard();
}
function focusFast() { setTimeout(() => { const i = document.getElementById('fsIn'); if (i) i.focus({ preventScroll: true }); }, 0); }
function fastMsg(kind, text) {
  fs.msg = { kind, text };
  beep(kind);
}
function fastEntry(ok, text, undo, extra) {
  fs.entries.unshift(Object.assign({ id: uid(), ok, text, undo: undo || null, time: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) }, extra || {}));
  fs.entries.slice(1).forEach(e => { e.undo = null; });          // only the last can be undone
  if (fs.entries.length > 200) fs.entries.length = 200;
}
// Before a change: what Undo puts back
function snapshot(t) { return { loans: JSON.stringify(doc.loans), titleId: t.id, copies: JSON.stringify(t.copies), v: JSON.stringify(t.v) }; }
function restore(s) {
  const t = titleById(s.titleId);
  doc.loans = JSON.parse(s.loans);
  if (t) { t.copies = JSON.parse(s.copies); t.v = JSON.parse(s.v); }
  loansChanged();
  markDirty();
  if (t) { renderRow(t); if (cardEl.dataset.id === t.id) renderCopiesSec(t); }
}

function renderFast() {
  if (!fs) return;
  const out = fs.mode === 'out';
  // The hint names the title a copy number on its own goes to (Mike 2026-12-14: copy number vs title ID)
  const cur = titleById(fs.titleId);
  const curText = cur ? `copy # of “${(titleName(cur) || '(untitled)').slice(0, 40)}”` : '';
  const ph = out
    ? (fs.who ? `Scan a copy label${cur ? ', or type a ' + curText : ''} (or the next singer’s ID)…` : 'Scan a student ID, or type a name…')
    : `Scan a copy label${cur ? ', or type a ' + curText : ''}…`;
  fastBody.innerHTML = `
    <div class="fs-head">
      <div class="fs-title">Fast Scan</div>
      <div class="seg"><button class="mi-btn seg-btn${out ? ' on' : ''}" data-fs="mode-out">Check Out</button><button class="mi-btn seg-btn${out ? '' : ' on'}" data-fs="mode-in">Check In</button></div>
      <div class="tb-fill"></div>
      <button class="mi-btn" data-fs="close" title="Close (Esc)">Done</button>
    </div>
    ${out ? `<div class="fs-who${fs.who ? ' on' : ''}">${fs.who
      ? `<span class="mi-label">Borrower</span><span class="fs-who-name">${esc(fs.who.name)}</span><span class="fs-who-meta">${esc([fs.who.section, (fs.who.groups || []).join(', ')].filter(Boolean).join(' · '))}</span><button class="t-link" data-fs="clearwho">Change</button>`
      : `<span class="fs-who-none">${doc.mikastLinks.length ? 'Scan a student ID card, or type part of a name and press Enter.' : 'No MiKast file is linked: link one on the library card (Fields view) to check out to singers.'}</span>`}</div>` : ''}
    <div class="fs-title-row">${titleById(fs.titleId) ? `<span class="mi-label">Title</span><span class="fs-cur">${esc(titleName(titleById(fs.titleId)) || '(untitled)')}</span><span class="fs-cur-id">${esc(titleById(fs.titleId).tid)}</span><span class="im-dim">a copy number on its own (14) is this title’s; a copy or title ID changes it</span>`
      : '<span class="im-dim">Scan or type a copy ID (or a title ID); after that a copy number on its own is enough.</span>'}</div>
    <input class="mi-input fs-in" id="fsIn" placeholder="${esc(ph)}" spellcheck="false" autocomplete="off">
    ${fs.matches.length ? `<div class="fs-matches">${fs.matches.map(p => `<button class="co-res${p.active ? '' : ' inactive'}" data-fs-who="${esc(p.key)}"><span class="co-name">${esc(p.name)}</span><span class="co-meta">${esc([p.section, p.groups.join(', ')].filter(Boolean).join(' · '))}</span></button>`).join('')}</div>` : ''}
    <div class="fs-msg ${fs.msg ? 'k-' + fs.msg.kind : ''}">${fs.msg ? esc(fs.msg.text) : (out ? 'Each copy scanned is checked out to the borrower shown.' : 'Each copy scanned is checked in.')}</div>
    ${out ? `<div class="cp-row2 fs-due"><label><span class="mi-label">Due</span><input class="mi-input cp-due" type="date" id="fsDue" value="${esc(fs.due)}"></label>
      <label class="cp-grow"><span class="mi-label">Note</span><input class="mi-input" id="fsNote" value="${esc(fs.note)}" placeholder="optional, for each loan" spellcheck="false"></label></div>` : ''}
    <div class="fs-list mi-scroll">${fs.entries.map((x, i) => `
      <div class="fs-row ${x.ok ? 'ok' : 'bad'}"><span class="fs-time">${esc(x.time)}</span><span class="fs-text">${esc(x.text)}</span>
        ${x.cond != null && x.ok && i === 0 ? COPY_CONDS.slice(1).map(k => `<button class="mi-btn sm-btn${x.cond === k ? ' on' : ''}" data-fs-cond="${k}" title="Came back ${k.toLowerCase()}">${k}</button>`).join('') : ''}
        ${x.undo ? '<button class="mi-btn sm-btn" data-fs="undo">Undo</button>' : ''}</div>`).join('') || '<div class="f-hint">Scans show here.</div>'}</div>`;
}

// In Fast Scan, 1 to 3 digits are a copy number of the current title (4 or more are a student ID)
function fastResolve(text) {
  const raw = String(text || '').trim();
  const t = titleById(fs.titleId);
  if (/^\d{1,3}$/.test(raw)) {
    if (!t) return { kind: 'needtitle', text: raw };
    const c = copyByN(t, Number(raw));
    return c ? { kind: 'copy', t, c } : { kind: 'nocopy', t, n: Number(raw) };
  }
  return resolveScan(raw);
}
async function fastProcess(text) {
  const r = fastResolve(text);
  if (r.t) fs.titleId = r.t.id;                    // a copy or title scanned becomes the current title
  const out = fs.mode === 'out';
  fs.matches = [];
  if (r.kind === 'empty') return;
  // A borrower
  if (r.kind === 'number' || r.kind === 'name') {
    if (!out) { fastMsg('bad', 'Check In takes copy labels only.'); return; }
    if (r.kind === 'number' && !doc.mikastLinks.length) { fastMsg('bad', 'No MiKast file is linked, so student IDs can’t be looked up.'); return; }
    const people = r.people;
    if (people.length === 1) { setFastWho(people[0]); return; }
    if (!people.length) { fastMsg('bad', r.kind === 'number' ? `No one in MiKast has the number ${r.text}.` : `No one matches “${r.text}”.`); return; }
    if (r.kind === 'number') { fastMsg('bad', `${people.length} people share the number ${r.text} in MiKast. Pick one below.`); fs.matches = people; return; }
    fs.matches = people;
    fs.msg = { kind: 'info', text: `${people.length} match “${r.text}”: pick one.` };
    return;
  }
  if (r.kind === 'needtitle') { fastMsg('bad', `A copy number on its own needs a title: scan or type a copy ID (${doc.idLetters || 'K'}000031-${r.text.padStart(2, '0')}) or a title ID first.`); return; }
  if (r.kind === 'nocopy') { fastMsg('bad', `${r.t.tid} has no copy #${r.n}.`); fastEntry(false, `${normId(text)}: no such copy`); return; }
  if (r.kind === 'unknown') { fastMsg('bad', `“${r.text}” isn’t a MiKhoral ID or a name.`); fastEntry(false, `${r.text}: not recognized`); return; }
  if (r.kind === 'box') { fastMsg('info', `That’s the box label for “${r.box.location}”. Scan a copy label or a folder label.`); return; }
  // A title ID (folder label)
  if (r.kind === 'title') {
    const t = r.t;
    if (isNumbered(t)) { fastMsg('info', `Title: “${titleName(t)}”. Now type a copy number (14) or scan a copy label.`); return; }
    if (!out) { fastMsg('bad', `“${titleName(t)}” is count only: check it in from the title card.`); return; }
    if (!fs.who) { fastMsg('bad', 'Scan or pick the borrower first.'); return; }
    const avail = titleStats(t).avail;
    if (!avail) { fastMsg('bad', `No copies of “${titleName(t)}” are available.`); return; }
    const v = await promptText(`How many copies of “${titleName(t)}”?`, `For ${fs.who.name}. ${avail} available.`, '1', 'Check Out');
    focusFast();
    if (v == null) return;
    const n = Math.floor(Number(v));
    if (!(n >= 1) || n > avail) { fastMsg('bad', `Type a number from 1 to ${avail}.`); renderFast(); return; }
    const snap = snapshot(t);
    checkOut(t, whoFromPerson(fs.who), null, n, fs.due, fs.note);
    afterFastChange(t);
    fastMsg('good', `${n} × ${titleName(t)} → ${fs.who.name}`);
    fastEntry(true, `${t.tid} × ${n}  ${titleName(t)} → ${fs.who.name}`, snap);
    renderFast();
    return;
  }
  // A copy
  const { t, c } = r;
  const cid = copyId(t, c.n);
  const label = `${cid}  ${titleName(t)}`;
  if (out) {
    if (!fs.who) { fastMsg('bad', 'Scan or pick the borrower first.'); return; }
    if (!isNumbered(t)) { fastMsg('bad', `“${titleName(t)}” is count only: scan its title ID.`); return; }
    const who = whoFromPerson(fs.who);
    if (c.status === 'retired') { fastMsg('bad', `${cid} is retired.`); fastEntry(false, `${label}: retired`); return; }
    if (c.status === 'out') {
      const l = doc.loans.find(x => x.id === c.loan);
      if (l && whoKey(l.who) === whoKey(who)) { fastMsg('info', `${cid} is already out to ${who.name}.`); return; }
      const ok = await ask(`${cid} is out to ${l ? l.who.name : 'someone'}.`, `Check it in from them and out to ${who.name}?`,
        [{ label: 'Cancel', value: false }, { label: 'Move It', value: true, cls: 'mi-btn-go' }], false);
      focusFast();
      if (!ok) return;
      const snap = snapshot(t);
      if (l) checkIn(t, [{ loan: l, n: c.n, cond: '' }]);
      checkOut(t, who, [c.n], 0, fs.due, fs.note);
      afterFastChange(t);
      fastMsg('good', `${cid} → ${who.name} (from ${l ? l.who.name : '?'})`);
      fastEntry(true, `${label} → ${who.name} (was ${l ? l.who.name : '?'})`, snap);
      renderFast();
      return;
    }
    const snap = snapshot(t);
    if (c.status === 'missing') {
      const ok = await ask(`${cid} was marked missing.`, `Found it? It’s marked found and checked out to ${who.name}.`,
        [{ label: 'Cancel', value: false }, { label: 'Found: Check Out', value: true, cls: 'mi-btn-go' }], false);
      focusFast();
      if (!ok) return;
      c.status = 'in';
      logCopy(c, 'found');
    }
    checkOut(t, who, [c.n], 0, fs.due, fs.note);
    afterFastChange(t);
    fastMsg('good', `${cid} → ${who.name}`);
    fastEntry(true, `${label} → ${who.name}`, snap);
    renderFast();
    return;
  }
  // Check In
  if (c.status === 'in') { fastMsg('info', `${cid} is already in.`); return; }
  if (c.status === 'retired') { fastMsg('bad', `${cid} is retired.`); fastEntry(false, `${label}: retired`); return; }
  const snap = snapshot(t);
  let from = '';
  if (c.status === 'missing') { c.status = 'in'; logCopy(c, 'found'); from = 'found (was missing)'; }
  else {
    const l = doc.loans.find(x => x.id === c.loan);
    if (l) { checkIn(t, [{ loan: l, n: c.n, cond: '' }]); from = 'from ' + l.who.name + (loanOverdue(l) ? '' : ''); }
    else { c.status = 'in'; c.loan = null; logCopy(c, 'in'); }
  }
  afterFastChange(t);
  fastMsg('good', `${cid} in${from ? ' · ' + from : ''}`);
  fastEntry(true, `${label} in${from ? ', ' + from : ''}`, snap, { cond: '', titleId: t.id, n: c.n });
  renderFast();
}
function setFastWho(p) {
  fs.who = p;
  fs.matches = [];
  const holding = doc.loans.filter(l => l.who.kind === 'mikast' && whoKey(l.who) === p.key && loanOpenCount(l) > 0).length;
  fastMsg('good', `Borrower: ${p.name}${holding ? ` (has ${plural(holding, 'title')} out now)` : ''}`);
}
function afterFastChange(t) {
  loansChanged();
  markDirty();
  renderRow(t);
  if (cardEl.dataset.id === t.id) renderCopiesSec(t);   // the card behind shows it straight away
}

fastBody.addEventListener('keydown', e => {
  if (e.target.id !== 'fsIn' || e.key !== 'Enter') return;
  e.preventDefault();
  const v = e.target.value;
  e.target.value = '';
  fastProcess(v).then(() => { if (fs) { renderFast(); focusFast(); } });
});
fastBody.addEventListener('input', e => {
  if (e.target.id === 'fsDue') { fs.due = e.target.value; rememberDue(fs.due); }
  else if (e.target.id === 'fsNote') fs.note = e.target.value;
});
fastBody.addEventListener('click', e => {
  if (!fs) return;
  const w = e.target.closest('[data-fs-who]');
  if (w) { const p = mkPersonByKey(w.dataset.fsWho); if (p) setFastWho(p); renderFast(); focusFast(); return; }
  const cnd = e.target.closest('[data-fs-cond]');
  if (cnd) {
    const x = fs.entries[0];
    const t = x && titleById(x.titleId);
    const c = t && copyByN(t, x.n);
    if (c) {
      const k = x.cond === cnd.dataset.fsCond ? 'Good' : cnd.dataset.fsCond;
      c.cond = k;
      logCopy(c, 'cond', '', k);
      x.cond = k === 'Good' ? '' : k;
      markDirty();
      renderRow(t);
    }
    renderFast(); focusFast();
    return;
  }
  const b = e.target.closest('[data-fs]');
  if (!b) { if (!e.target.closest('input, select, textarea')) focusFast(); return; }
  const a = b.dataset.fs;
  if (a === 'close') { closeFast(); return; }
  if (a === 'mode-out' || a === 'mode-in') { fs.mode = a === 'mode-out' ? 'out' : 'in'; fs.matches = []; fs.msg = null; renderFast(); focusFast(); return; }
  if (a === 'clearwho') { fs.who = null; fs.msg = null; renderFast(); focusFast(); return; }
  if (a === 'undo') {
    const x = fs.entries[0];
    if (x && x.undo) { restore(x.undo); x.undo = null; x.ok = false; x.text += ' (undone)'; fastMsg('info', 'Undone.'); }
    renderFast(); focusFast();
  }
});
function fastKeydown(e) {
  if (!fastOpen()) return false;
  if (e.key === 'Escape') {
    e.preventDefault();
    if (fs && fs.matches.length) { fs.matches = []; renderFast(); focusFast(); }
    else closeFast();
  }
  return true;                     // keys stay in the window
}
document.getElementById('btnFast').addEventListener('click', () => openFast('out'));
document.getElementById('miFast').addEventListener('click', () => openFast('out'));

// ── A scan anywhere ───────────────────────────────────────────────────
// Outside a text box, characters typed fast and ended with Enter are a scan.
let scanBuf = '', scanFirst = 0, scanLast = 0;
function scanKeydown(e, ctrl) {
  if (ctrl || e.altKey || anyWindowOpen() || isField(e.target)) { scanBuf = ''; return false; }
  const now = performance.now();
  if (e.key === 'Enter') {
    const buf = scanBuf, fast = buf.length >= 4 && (now - scanFirst) / buf.length < 45;
    scanBuf = '';
    if (!fast) return false;
    e.preventDefault();
    scanJump(buf);
    return true;
  }
  if (e.key.length !== 1) return false;
  if (now - scanLast > 120) { scanBuf = ''; scanFirst = now; }
  scanLast = now;
  scanBuf += e.key;
  return false;
}
function scanJump(text) {
  const r = resolveScan(text);
  if (r.kind === 'copy') { beep('good'); showTitle(r.t); openCopy(r.t, r.c.n); return; }
  if (r.kind === 'title') { beep('good'); showTitle(r.t); return; }
  if (r.kind === 'nocopy') { beep('bad'); showTitle(r.t); toast(`${r.t.tid} has no copy #${r.n}.`, 'err'); return; }
  if (r.kind === 'box') { beep('good'); showBoxTitles(r.box); return; }
  if (r.kind === 'number') { beep('info'); toast('That looks like a student ID: use Fast Scan to check music out.', 'note'); return; }
  beep('bad');
  toast(`“${String(text).trim()}” isn’t a MiKhoral ID.`, 'err');
}
