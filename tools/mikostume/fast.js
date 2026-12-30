'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKostume: Fast Check-In and Fast Check-Out (Phase 2, plan §6)
   A full-window mode for concert night and the end of the year: type or
   scan an item number, see who it belongs to, Enter, next.
   - Check-Out: the item goes to the singer it is assigned to. Not
     assigned: type a name, and it is assigned and handed out together.
   - Check-In: shows who had it; ← / → pick the condition; Enter. "End
     assignments too" for the end of the year.
   - Whole kits (on by default): Robe 14 brings Stole 14 with it.
   - A number that fits more than one item (Robe 14, Stole 14 not in a
     kit): ↑ / ↓ choose, Enter.
   - Undo takes back the last one.
   A USB barcode scanner types the number and Enter, so it works too.
   Loaded after wear.js.
   ════════════════════════════════════════════════════════════════════ */

const fastOverlay = document.getElementById('fastOverlay');
const fastBody = document.getElementById('fastBody');
let fast = null;
const FAST_CONDS = CONDITIONS.filter(c => c !== 'Retired');
function fastOpenNow() { return fastOverlay.classList.contains('open'); }

function openFast(m) {
  if (mode !== 'wear') setMode('wear');
  fast = { mode: m === 'out' ? 'out' : 'in', q: '', pick: 0, cond: '', whole: true, end: false, personQ: '', personPick: 0, assignToo: true,
    date: todayIso(), by: lastBy(), done: [] };
  fastOverlay.classList.add('open');
  renderFast();
}
function closeFast() {
  fastOverlay.classList.remove('open');
  fast = null;
  fastBody.innerHTML = '';
  wearResort();
  renderWear();
  if (mode === 'people') renderCard();
}

// Items the box could mean, for this mode: [{ items:[…], label }]
function fastCandidates() {
  const q = fast.q.trim().toLowerCase();
  if (!q) return [];
  let typeQ = '', numQ = q;
  const m = /^(.*\D)\s*#?\s*([0-9][\w-]*)$/.exec(q);        // "robe 14", "r14", "stole #3"
  if (m && m[1].trim()) { typeQ = m[1].trim(); numQ = m[2]; }
  const ok = it => fast.mode === 'in' ? !!it.out : (!it.out && !isRetired(it));
  const hits = doc.wear.filter(it => ok(it) && it.number.toLowerCase() === numQ && (!typeQ || it.type.toLowerCase().startsWith(typeQ) ||
    it.type.toLowerCase().split(/\s+/).map(w => w[0]).join('') === typeQ));
  const groups = [], used = new Set();
  hits.sort(byTypeNumber).forEach(it => {
    if (used.has(it.id)) return;
    let items = [it];
    if (fast.whole && it.kitId) items = kitItems(it).filter(ok);
    items.forEach(x => used.add(x.id));
    groups.push({ items, label: items.map(itemLabel).join(' + ') });
  });
  return groups;
}
function fastCurrent() { const c = fastCandidates(); return c.length ? c[Math.min(fast.pick, c.length - 1)] : null; }
function fastPeople() {
  const q = fast.personQ.trim().toLowerCase();
  if (!q) return [];
  return doc.people.filter(p => p.active && !p.crew && q.split(/\s+/).every(w => [p.first, p.last].join(' ').toLowerCase().includes(w)))
    .sort((a, b) => sortName(a).localeCompare(sortName(b))).slice(0, 8);
}

function renderFast() {
  const isIn = fast.mode === 'in';
  const stillOut = doc.wear.filter(w => w.out).length;
  const toHand = doc.wear.filter(w => !w.out && w.assign && !isRetired(w)).length;
  fastBody.innerHTML = `
    <div class="fa-top">
      <div class="seg" role="group">
        <button class="mi-btn seg-btn${isIn ? '' : ' on'}" data-fa="out">Check-Out</button>
        <button class="mi-btn seg-btn${isIn ? ' on' : ''}" data-fa="in">Check-In</button>
      </div>
      <div class="fa-title">Fast ${isIn ? 'Check-In' : 'Check-Out'}</div>
      <div class="tb-fill"></div>
      <span class="mi-label">${isIn ? `${stillOut} still out` : `${toHand} assigned, in storage`}</span>
      <button class="mi-btn" data-fa="close">Done (Esc)</button>
    </div>
    <div class="fa-main">
      <div class="fa-left">
        <input class="mi-input fa-box" id="faBox" value="${esc(fast.q)}" placeholder="Type or scan the number" spellcheck="false" autocomplete="off">
        <div class="fa-hint">Number, or type and number (Robe 14, R14). Enter ${isIn ? 'checks it in' : 'hands it out'}.${isIn ? ' ← / → condition.' : ''} ↑ / ↓ choose when a number fits more than one.</div>
        <div id="faMatch" class="fa-match"></div>
        <div class="fa-opts">
          <label class="f-check"><input type="checkbox" id="faWhole"${fast.whole ? ' checked' : ''}> Whole kits</label>
          ${isIn ? `<label class="f-check"><input type="checkbox" id="faEnd"${fast.end ? ' checked' : ''}> End assignments too (end of the year)</label>` : ''}
          <label class="f-check fa-date">Date <input class="mi-input f-date" type="date" id="faDate" value="${esc(fast.date)}"></label>
          <label class="f-check">By <input class="mi-input fa-by" id="faBy" value="${esc(fast.by)}" spellcheck="false"></label>
        </div>
      </div>
      <div class="fa-right">
        <div class="fa-done-head"><span class="mi-label">Done this time</span><button class="mi-btn" data-fa="undo"${fast.done.length ? '' : ' disabled'}>Undo Last</button></div>
        <div class="fa-done mi-scroll">${fast.done.length ? fast.done.slice().reverse().map(d => `<div class="fa-drow"><b>${esc(d.label)}</b> <span class="p-none">${esc(d.text)}</span></div>`).join('') : '<div class="f-static dim">Nothing yet.</div>'}</div>
      </div>
    </div>`;
  renderFastMatch();
  const box = document.getElementById('faBox');
  if (box) { box.focus({ preventScroll: true }); box.setSelectionRange(box.value.length, box.value.length); }
}

function renderFastMatch() {
  const el = document.getElementById('faMatch');
  if (!el) return;
  const cands = fastCandidates();
  if (!fast.q.trim()) { el.innerHTML = ''; return; }
  if (!cands.length) {
    const any = doc.wear.some(w => w.number.toLowerCase() === fast.q.trim().toLowerCase());
    el.innerHTML = `<div class="fa-none">${any ? (fast.mode === 'in' ? 'That item isn’t out.' : 'That item is already out, or retired.') : 'No item with that number.'}</div>`;
    return;
  }
  if (fast.pick >= cands.length) fast.pick = cands.length - 1;
  const g = cands[fast.pick];
  const choices = cands.length > 1 ? `<div class="fa-choices">${cands.map((c, i) => `<button class="fa-choice${i === fast.pick ? ' on' : ''}" data-fapick="${i}">${esc(c.label)}</button>`).join('')}</div>` : '';
  const first = g.items[0];
  if (fast.mode === 'in') {
    const p = personById(first.out.personId);
    const cond = fast.cond || first.condition;
    el.innerHTML = `${choices}<div class="fa-card">
      ${p ? photoHtml(p, 'lg') : ''}
      <div><div class="fa-item">${esc(g.label)}</div>
        <div class="fa-who">${p ? esc(fullName(p)) : '(deleted)'}</div>
        <div class="fa-sub">Out since ${esc(fmtDate(first.out.date))}${first.assign && first.assign.personId !== first.out.personId ? ` · assigned to ${esc(personName(first.assign.personId))}` : ''}</div>
        <div class="fa-conds">${FAST_CONDS.map(c => `<button class="chip${c === cond ? ' on' : ''}${ATTENTION.has(c) ? ' attn' : ''}" data-facond="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      </div></div>
      <div class="fa-enter">Enter: check in${fast.end ? ' and end the assignment' : ''}</div>`;
    return;
  }
  const assignee = first.assign && personById(first.assign.personId);
  if (assignee) {
    el.innerHTML = `${choices}<div class="fa-card">${photoHtml(assignee, 'lg')}
      <div><div class="fa-item">${esc(g.label)}</div><div class="fa-who">${esc(fullName(assignee))}</div>
      <div class="fa-sub">${esc([assignee.part || assignee.role, isChoir() ? ensembleNames(assignee).join(', ') : ''].filter(Boolean).join(' · '))}</div></div></div>
      <div class="fa-enter">Enter: hand out to ${esc(assignee.first || fullName(assignee))}</div>`;
    return;
  }
  const people = fastPeople();
  if (fast.personPick >= people.length) fast.personPick = Math.max(0, people.length - 1);
  el.innerHTML = `${choices}<div class="fa-card"><div style="flex:1"><div class="fa-item">${esc(g.label)}</div>
      <div class="fa-sub warn">Not assigned to anyone. Who is it going to?</div>
      <input class="mi-input fa-person" id="faPerson" value="${esc(fast.personQ)}" placeholder="Type a name, then Enter" spellcheck="false" autocomplete="off">
      <div class="fa-people">${people.map((p, i) => `<button class="as-row${i === fast.personPick ? ' on' : ''}" data-faperson="${i}">${photoHtml(p, 'xs')}<span class="t-name">${esc(fullName(p))}</span><span class="t-meta">${esc(p.part || p.role || '')}</span></button>`).join('')}</div>
      <label class="f-check"><input type="checkbox" id="faAssign"${fast.assignToo ? ' checked' : ''}> Assign it to them too</label></div></div>`;
}

function fastCommit(personOverride) {
  const g = fastCurrent();
  if (!g) return;
  const snap = g.items.map(it => JSON.parse(JSON.stringify(it)));
  const o = { date: fast.date, by: fast.by.trim(), note: '' };
  rememberBy(fast.by);
  let text = '';
  if (fast.mode === 'in') {
    const who = personName(g.items[0].out.personId);
    wearCheckIn(g.items, Object.assign({}, o, { cond: fast.cond || '', end: fast.end }));
    text = `from ${who} · ${g.items.map(i => i.condition).filter((c, i, a) => a.indexOf(c) === i).join(', ')}${fast.end ? ' · assignment ended' : ''}`;
  } else {
    const assignee = g.items[0].assign && g.items[0].assign.personId;
    const to = assignee || personOverride;
    if (!to) return;
    if (!assignee && fast.assignToo) wearAssign(g.items, to, o);
    wearHandOut(g.items, to, o);
    text = `to ${personName(to)}${!assignee && fast.assignToo ? ' (assigned)' : !assignee ? ' (borrowed)' : ''}`;
  }
  markDirty();
  fast.done.push({ label: g.label, text, snap });
  fast.q = ''; fast.pick = 0; fast.cond = ''; fast.personQ = ''; fast.personPick = 0;
  renderFast();
}
function fastUndo() {
  const d = fast.done.pop();
  if (!d) return;
  d.snap.forEach(s => { const i = doc.wear.findIndex(w => w.id === s.id); if (i >= 0) doc.wear[i] = s; });
  markDirty();
  toast(`Undone: ${d.label}`, '');
  renderFast();
}

fastBody.addEventListener('input', e => {
  if (!fast) return;
  const t = e.target;
  if (t.id === 'faBox') { fast.q = t.value; fast.pick = 0; fast.cond = ''; fast.personQ = ''; fast.personPick = 0; renderFastMatch(); }
  else if (t.id === 'faPerson') { fast.personQ = t.value; fast.personPick = 0; const keep = t.selectionStart; renderFastMatch(); const p = document.getElementById('faPerson'); if (p) { p.focus(); p.setSelectionRange(keep, keep); } }
  else if (t.id === 'faBy') fast.by = t.value;
  else if (t.id === 'faDate') fast.date = okDate(t.value) || todayIso();
});
fastBody.addEventListener('change', e => {
  if (!fast) return;
  const t = e.target;
  if (t.id === 'faWhole') { fast.whole = t.checked; renderFastMatch(); refocusFast(); }
  else if (t.id === 'faEnd') { fast.end = t.checked; renderFastMatch(); refocusFast(); }
  else if (t.id === 'faAssign') fast.assignToo = t.checked;
});
fastBody.addEventListener('click', e => {
  if (!fast) return;
  const b = e.target.closest('[data-fa]');
  if (b) {
    const a = b.dataset.fa;
    if (a === 'close') closeFast();
    else if (a === 'undo') fastUndo();
    else if (a === 'in' || a === 'out') { fast.mode = a; fast.q = ''; fast.pick = 0; renderFast(); }
    return;
  }
  const pk = e.target.closest('[data-fapick]'); if (pk) { fast.pick = +pk.dataset.fapick; renderFastMatch(); refocusFast(); return; }
  const c = e.target.closest('[data-facond]'); if (c) { fast.cond = c.dataset.facond; renderFastMatch(); refocusFast(); return; }
  const pp = e.target.closest('[data-faperson]'); if (pp) { const p = fastPeople()[+pp.dataset.faperson]; if (p) fastCommit(p.id); return; }
});
function refocusFast() { const p = document.getElementById('faPerson'); const b = p || document.getElementById('faBox'); if (b) b.focus({ preventScroll: true }); }

// Keys while the mode is open (called first from app.js)
function fastKeydown(e) {
  if (!fastOpenNow() || !fast) return false;
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape') { e.preventDefault(); if (fast.q) { fast.q = ''; renderFast(); } else closeFast(); return true; }
  if (ctrl && e.key.toLowerCase() === 'z' && e.target.id !== 'faBy') { e.preventDefault(); fastUndo(); return true; }
  const onBox = e.target.id === 'faBox', onPerson = e.target.id === 'faPerson';
  if (!onBox && !onPerson) return true;
  const g = fastCurrent();
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const d = e.key === 'ArrowDown' ? 1 : -1;
    if (onPerson) { const n = fastPeople().length; if (n) fast.personPick = (fast.personPick + d + n) % n; }
    else { const n = fastCandidates().length; if (n > 1) fast.pick = (fast.pick + d + n) % n; }
    renderFastMatch(); refocusFast();
    return true;
  }
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && onBox && g && fast.mode === 'in') {
    e.preventDefault();
    const cur = FAST_CONDS.indexOf(fast.cond || g.items[0].condition);
    fast.cond = FAST_CONDS[Math.max(0, Math.min(FAST_CONDS.length - 1, cur + (e.key === 'ArrowRight' ? 1 : -1)))];
    renderFastMatch();
    return true;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    if (!g) return true;
    if (fast.mode === 'out' && !(g.items[0].assign)) {
      if (onBox) { refocusFast(); return true; }                 // go to the name box
      const p = fastPeople()[fast.personPick];
      if (p) fastCommit(p.id);
      return true;
    }
    fastCommit();
    return true;
  }
  return true;
}
