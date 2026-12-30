'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: performances and setups (Phase 1)
   Ensemble › Performances › Setups (Fall Concert › Song 1, Song 2…).
   Each setup has a Song/Scene name, a layout type
   (risers or a seating chart) and, from Phase 3, its
   drawing and who stands where.
   Loaded after app.js; uses its state (ens, markDirty, ask, toast…).
   Show Choir and Dramatic files (Phase 7) use blocking.js instead: the
   tree, card, toolbar and key handlers here hand over to it when
   isBlocking() (app.js).
   ════════════════════════════════════════════════════════════════════ */

const LAYOUTS = [
  { id: 'risers',  label: 'Risers',        hint: 'Choral risers in curved rows' },
  { id: 'seating', label: 'Seating chart', hint: 'Chairs in rows, straight or curved' }
];
function layoutLabel(id) { const l = LAYOUTS.find(x => x.id === id); return l ? l.label : 'Risers'; }

// ── Model ─────────────────────────────────────────────────────────────
function normalizeSetup(raw, memberIds, partIds) {
  const seating = raw && raw.layoutType === 'seating';
  const list = (Array.isArray(raw && raw.placements) ? raw.placements : []).filter(p => p && memberIds.has(String(p.memberId)));
  const placements = seating
    // A chair: row (0 = front) and seat (0 = left end in Director View) (Phase 4)
    ? list.filter(p => Number.isInteger(p.row) && p.row >= 0 && p.row < 12 && Number.isInteger(p.seat) && p.seat >= 0 && p.seat < 40)
        .map(p => ({ memberId: String(p.memberId), row: p.row, seat: p.seat }))
    // A place on the risers: which unit, which step (-1 / -2 = floor row 1 / 2), and how far along it (0–1)
    : list.filter(p => Number.isInteger(p.unit) && p.unit >= 0 && Number.isInteger(p.step) && p.step >= -2 && p.step <= 3 && isFinite(p.u))
        .map(p => ({ memberId: String(p.memberId), unit: p.unit, step: p.step, u: Math.max(0, Math.min(1, Number(p.u))) }));
  // One place per member
  const seen = new Set();
  const uniq = placements.filter(p => { if (seen.has(p.memberId)) return false; seen.add(p.memberId); return true; });
  const overrides = {};
  const ro = raw && raw.partOverrides && typeof raw.partOverrides === 'object' ? raw.partOverrides : {};
  Object.keys(ro).forEach(mid => { if (memberIds.has(mid) && partIds.has(String(ro[mid]))) overrides[mid] = String(ro[mid]); });
  return {
    id: str(raw && raw.id) || uid(),
    name: str(raw && raw.name).trim() || 'Stage Plot',
    tag: str(raw && raw.tag).trim(),
    layoutType: raw && raw.layoutType === 'seating' ? 'seating' : 'risers',
    view: raw && raw.view === 'singers' ? 'singers' : 'director',      // Director/Audience view, or the performers' (mirror)
    layout: raw && raw.layout && typeof raw.layout === 'object' && !Array.isArray(raw.layout) ? raw.layout : {},
    placements: uniq,
    partOverrides: overrides,
    notes: str(raw && raw.notes),
    ...(raw && raw.kh && typeof khNormSetup === 'function' && khNormSetup(raw.kh) ? { kh: khNormSetup(raw.kh) } : {})   // khoral.js: made from a MiKhoral program
  };
}

function normalizePerformances(raw, e) {
  const memberIds = new Set(e.members.map(m => m.id));
  const partIds = new Set(e.parts.map(p => p.id));
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).filter(p => p && typeof p === 'object').map(p => {
    const perf = {
      id: str(p.id) || uid(),
      name: str(p.name).trim() || 'Performance',
      date: /^\d{4}-\d{2}-\d{2}$/.test(str(p.date)) ? str(p.date) : '',
      notes: str(p.notes),
      // Sharing: the Share PDF last saved, and the Drive link pasted back (share.js)
      share: p.share && typeof p.share === 'object' ? { url: /^https:\/\//i.test(str(p.share.url)) ? str(p.share.url).trim() : '', savedAt: str(p.share.savedAt), hash: str(p.share.hash), file: str(p.share.file), path: str(p.share.path) } : null,
      seating: !!p.seating,                                        // Show Choir: the seating charts list (blocking.js)
      mikhoral: typeof khNormPerf === 'function' ? khNormPerf(p.mikhoral) : null,   // khoral.js: the MiKhoral program it was made from
      setups: (Array.isArray(p.setups) ? p.setups : []).filter(s => s && typeof s === 'object').map(s => normalizeSetup(s, memberIds, partIds))
    };
    if (seen.has(perf.id)) perf.id = uid();
    seen.add(perf.id);
    perf.setups.forEach(s => { if (seen.has(s.id)) s.id = uid(); seen.add(s.id); });
    return perf;
  });
}

function perfById(id) { return ens.performances.find(p => p.id === id) || null; }
function setupById(id) {
  for (const p of ens.performances) { const s = p.setups.find(x => x.id === id); if (s) return { perf: p, setup: s }; }
  return null;
}
// Every stage plot, and in Show Choir and Dramatic files every beat too (they have the same
// placements and partOverrides), so members and parts are counted and forgotten everywhere
function allSetups() {
  const out = ens.performances.flatMap(p => p.setups.map(s => ({ perf: p, setup: s })));
  if (isBlocking() && typeof allBeats === 'function') allBeats().forEach(x => out.push({ perf: null, setup: x.beat }));   // blocking.js
  return out;
}

// Used by app.js
function setupsUsingMember(mid) { return allSetups().filter(x => x.setup.placements.some(p => p.memberId === mid) || x.setup.partOverrides[mid]); }
function setupsForgetMember(mid) {
  allSetups().forEach(({ setup }) => {
    setup.placements = setup.placements.filter(p => p.memberId !== mid);
    delete setup.partOverrides[mid];
  });
  if (isBlocking()) acts().forEach(a => a.scenes.forEach(s => { delete s.roleOverrides[mid]; }));   // blocking.js: roles by scene
}
function setupsUsingPart(pid) {
  return allSetups().reduce((n, { setup }) => n + Object.values(setup.partOverrides).filter(v => v === pid).length, 0);
}
function setupsForgetPart(pid) {
  allSetups().forEach(({ setup }) => {
    Object.keys(setup.partOverrides).forEach(mid => { if (setup.partOverrides[mid] === pid) delete setup.partOverrides[mid]; });
  });
}

// A full copy with a new id (Duplicate, + Setup "copy of", Copy To)
function cloneSetup(s, name) {
  const c = JSON.parse(JSON.stringify(s));
  c.id = uid();
  delete c.kh;                                                      // a copy isn't the MiKhoral song (khoral.js)
  if (name != null) c.name = name;
  return c;
}
function freshSetup(name, tag, layoutType) {
  return normalizeSetup({ id: uid(), name, tag, layoutType }, new Set(), new Set());
}

// The next song/scene name: "Song 3" → "Song 4", "Scene 2" → "Scene 3"; otherwise "Song <n>".
function nextSetupName(perf) {
  const last = perf.setups[perf.setups.length - 1];
  const m = last && /^(.*?)(\d+)\s*$/.exec(last.name);
  if (m) {
    const cand = m[1] + (Number(m[2]) + 1);
    if (!perf.setups.some(s => s.name.toLowerCase() === cand.toLowerCase())) return cand;
  }
  let n = perf.setups.length + 1;
  while (perf.setups.some(s => s.name.toLowerCase() === `song ${n}`)) n++;
  return `Song ${n}`;
}
function copyName(list, name) {
  let cand = `${name} (copy)`, n = 2;
  while (list.some(x => x.name.toLowerCase() === cand.toLowerCase())) cand = `${name} (copy ${n++})`;
  return cand;
}

// ── Selection ─────────────────────────────────────────────────────────
// sel.kind: 'ens' (Ensemble settings) | 'perf' | 'setup'
let sel = { kind: 'ens', id: null };
const collapsed = new Set();           // performance ids folded in the tree (this session only)

function setupsReset() { sel = { kind: 'ens', id: null }; collapsed.clear(); }

function selValid() {
  if (isBlocking()) { blkSelValid(); return; }                         // blocking.js
  if (sel.kind === 'perf' && !perfById(sel.id)) sel = { kind: 'ens', id: null };
  if (sel.kind === 'setup' && !setupById(sel.id)) sel = { kind: 'ens', id: null };
}
// The performance new setups go into: the selected one, or the selected setup's
function currentPerf() {
  if (isBlocking()) { const x = sel.kind === 'setup' ? setupById(sel.id) : null; return x ? x.perf : null; }   // only a Show Choir seating chart
  if (sel.kind === 'perf') return perfById(sel.id);
  if (sel.kind === 'setup') { const x = setupById(sel.id); return x ? x.perf : null; }
  return ens.performances[ens.performances.length - 1] || null;
}

function selectNode(kind, id, scroll) {
  sel = { kind, id: id || null };
  if (kind === 'setup') { const x = setupById(id); if (x) collapsed.delete(x.perf.id); }
  if (isBlocking()) blkUnfoldTo(kind, id);                             // blocking.js
  renderTree();
  renderSetupCard();
  if (scroll) {
    const row = treeEl.querySelector(`[data-kind="${kind}"]${id ? `[data-id="${CSS.escape(id)}"]` : ''}`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }
}

// ── Tree ──────────────────────────────────────────────────────────────
const treeEl = document.getElementById('setupTree');
const setupCardEl = document.getElementById('setupCard');

function placedText(s) {
  const active = new Set(ens.members.filter(m => m.active).map(m => m.id));
  const n = s.placements.filter(p => active.has(p.memberId)).length;
  return `${n}/${active.size}`;
}

function renderTree() {
  document.getElementById('setupsBody').classList.toggle('blk', isBlocking());   // a narrower list for songs and positions
  flRenderTreeFoot();                                                   // floor.js: Transition
  if (isBlocking()) { blkRenderTree(); return; }                       // blocking.js
  const nS = allSetups().length;
  document.getElementById('setupCount').textContent =
    `${ens.performances.length} performance${ens.performances.length === 1 ? '' : 's'} · ${nS} stage plot${nS === 1 ? '' : 's'}`;
  const ensRow = `<div class="t-row t-ens${sel.kind === 'ens' ? ' sel' : ''}" data-kind="ens">
      <span class="t-icon">⚙</span><span class="t-name">${esc(ens.name || 'Untitled Ensemble')}</span><span class="t-meta">Ensemble settings</span></div>`;
  if (!ens.performances.length) {
    treeEl.innerHTML = ensRow + `<div class="p-empty">No performances yet.<br>Add one (Fall Concert, Competition Show 2026…), then add its stage plots.
      <div><button class="mi-btn mi-btn-go" data-act="add-perf">+ Performance</button></div>
      <div><button class="mi-btn" data-act="kh-new" title="A performance with a stage plot for each song of a MiKhoral concert program">From a MiKhoral Program…</button></div></div>`;
    return;
  }
  treeEl.innerHTML = ensRow + ens.performances.map(p => {
    const open = !collapsed.has(p.id);
    return `<div class="t-row t-perf${sel.kind === 'perf' && sel.id === p.id ? ' sel' : ''}" data-kind="perf" data-id="${esc(p.id)}">
        <button class="t-fold" data-act="fold" title="${open ? 'Fold' : 'Unfold'}">${open ? '▾' : '▸'}</button>
        <span class="t-name">${esc(p.name)}${p.mikhoral ? ' <span class="kh-link" title="Made from a MiKhoral program">♫</span>' : ''}</span>
        <span class="t-meta">${p.date ? esc(fmtDate(p.date)) + ' · ' : ''}${p.setups.length} stage plot${p.setups.length === 1 ? '' : 's'}</span><button class="t-del" data-act="del-row" title="Delete this performance">✕</button></div>` +
      (open ? p.setups.map(s => `<div class="t-row t-setup${sel.kind === 'setup' && sel.id === s.id ? ' sel' : ''}" data-kind="setup" data-id="${esc(s.id)}">
          <span class="t-name">${esc(s.name)}${khTreeMark(s)}</span>
          <span class="t-meta" title="Members placed / active members">${esc(layoutLabel(s.layoutType))} · ${placedText(s)}</span><button class="t-del" data-act="del-row" title="Delete this stage plot">✕</button></div>`).join('') +
        (p.setups.length ? '' : `<div class="t-empty">No stage plots yet · <button class="t-link" data-act="add-setup" data-perf="${esc(p.id)}">+ Stage Plot</button></div>`) : '');
  }).join('');
}

function fmtDate(d) {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

// ── Drag a setup up or down within its performance (Mike, 2026-10-23) ──
let treeDrag = null;     // { id, perfId, row, startY, moved, target, after }
let treeDragJustEnded = false;
treeEl.addEventListener('pointerdown', e => {
  if (isBlocking()) { blkTreeDown(e); return; }                        // blocking.js
  const row = e.target.closest('.t-setup');
  if (!row || e.button !== 0 || e.target.closest('button')) return;
  const x = setupById(row.dataset.id);
  if (!x) return;
  treeDrag = { id: x.setup.id, perfId: x.perf.id, row, startY: e.clientY, pointerId: e.pointerId, moved: false, target: null, after: false };
});
treeEl.addEventListener('pointermove', e => {
  if (isBlocking()) { blkTreeMove(e); return; }
  if (!treeDrag || e.pointerId !== treeDrag.pointerId) return;
  if (!treeDrag.moved && Math.abs(e.clientY - treeDrag.startY) < 6) return;
  if (!treeDrag.moved) { treeDrag.moved = true; treeDrag.row.classList.add('dragging'); treeEl.setPointerCapture(e.pointerId); }
  treeEl.querySelectorAll('.drop-before, .drop-after').forEach(r => r.classList.remove('drop-before', 'drop-after'));
  const over = document.elementFromPoint(e.clientX, e.clientY);
  const row = over && over.closest('.t-setup');
  const x = row && setupById(row.dataset.id);
  if (!x || x.perf.id !== treeDrag.perfId || row === treeDrag.row) { treeDrag.target = null; return; }
  const r = row.getBoundingClientRect();
  treeDrag.target = x.setup.id;
  treeDrag.after = e.clientY > r.top + r.height / 2;
  row.classList.add(treeDrag.after ? 'drop-after' : 'drop-before');
});
function endTreeDrag(e, cancel) {
  if (!treeDrag || (e && e.pointerId !== treeDrag.pointerId)) return;
  const d = treeDrag;
  treeDrag = null;
  if (!d.moved) return;
  treeDragJustEnded = true;
  setTimeout(() => { treeDragJustEnded = false; }, 0);
  if (cancel || !d.target) { renderTree(); return; }
  const p = perfById(d.perfId);
  const from = p.setups.findIndex(s => s.id === d.id);
  const moving = p.setups.splice(from, 1)[0];
  let to = p.setups.findIndex(s => s.id === d.target);
  if (d.after) to++;
  p.setups.splice(to, 0, moving);
  markDirty();
  renderTree();
  renderSetupCard();
}
treeEl.addEventListener('pointerup', e => { if (isBlocking()) blkTreeEnd(e, false); else endTreeDrag(e, false); });
treeEl.addEventListener('pointercancel', e => { if (isBlocking()) blkTreeEnd(e, true); else endTreeDrag(e, true); });

treeEl.addEventListener('click', e => {
  if (isBlocking()) { blkTreeClick(e); return; }                       // blocking.js
  if (treeDragJustEnded) return;
  const b = e.target.closest('[data-act]');
  if (b && b.dataset.act === 'add-perf') { addPerformance(); return; }
  if (b && b.dataset.act === 'kh-new') { khNewFromProgram(); return; }                // khoral.js
  if (b && b.dataset.act === 'add-setup') { selectNode('perf', b.dataset.perf); openNewSetup(); return; }
  const row = e.target.closest('.t-row');
  if (!row) return;
  // The ✕ at the right of a row (Mike, 2026-10-24: in place of the Delete buttons on the cards)
  if (b && b.dataset.act === 'del-row') { if (row.dataset.kind === 'perf') deletePerf(perfById(row.dataset.id)); else deleteSetup(row.dataset.id); return; }
  if (b && b.dataset.act === 'fold') {
    const id = row.dataset.id;
    if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
    renderTree();
    return;
  }
  selectNode(row.dataset.kind, row.dataset.id);
});

// ── Card ──────────────────────────────────────────────────────────────
function renderSetupCard() {
  selValid();
  if (sel.kind !== 'setup') setupCardEl.classList.remove('riser-mode');
  // The list can be hidden only while a drawing (risers or a seating chart) is shown
  const xs = sel.kind === 'setup' ? setupById(sel.id) : null;
  if (!xs) document.getElementById('setupsBody').classList.remove('list-hidden', 'can-hide');
  if (isBlocking()) return blkRenderCard();                            // blocking.js (a Show Choir seating chart comes back here)
  if (sel.kind === 'perf') return renderPerfCard(perfById(sel.id));
  if (sel.kind === 'setup') { const x = setupById(sel.id); return renderSetupDetail(x.perf, x.setup); }
  renderEnsCard();
}

function renderEnsCard() {
  const active = ens.members.filter(m => m.active).length;
  setupCardEl.dataset.kind = 'ens';
  setupCardEl.dataset.id = '';
  setupCardEl.innerHTML = `
    <div class="cc-head"><div class="cc-title">${esc(ens.name || 'Untitled Ensemble')}</div>
      <div class="cc-sub">Ensemble · ${active} active member${active === 1 ? '' : 's'} · ${ens.parts.length} voice part${ens.parts.length === 1 ? '' : 's'}</div></div>
    <div class="f-row"><span class="mi-label">Name</span><div class="f-static">${esc(ens.name || 'Untitled Ensemble')}<span class="f-hint inline">${ensPath ? 'the file name: use Save As to rename' : 'set when you first save'}</span></div></div>
    <div class="f-sep"></div>
    ${mikastEnsHtml()}
    <div class="f-row"><span class="mi-label">Voice parts</span><div class="chips">${ens.parts.map(p => `<span class="chip static"><span class="swatch" style="background:${p.color}"></span>${esc(p.name)}</span>`).join('')}
      <button class="chip manage" data-act="parts">Voice Parts…</button></div></div>
    <div class="f-sep"></div>
    <div class="card-foot"><span class="card-meta">${ens.performances.length} performance${ens.performances.length === 1 ? '' : 's'}</span>
      <button class="mi-btn" data-act="kh-new" title="A performance with a stage plot for each song of a MiKhoral concert program">From a MiKhoral Program…</button>
      <button class="mi-btn mi-btn-go" data-act="add-perf">+ Performance</button></div>`;
}

function renderPerfCard(p) {
  const i = ens.performances.indexOf(p);
  setupCardEl.dataset.kind = 'perf';
  setupCardEl.dataset.id = p.id;
  setupCardEl.innerHTML = `
    <div class="cc-head"><div class="cc-title" id="ccTitle">${esc(p.name)}</div>
      <div class="cc-sub">Performance · ${p.setups.length} stage plot${p.setups.length === 1 ? '' : 's'}</div></div>
    <div class="f-row"><span class="mi-label">Name</span><input class="mi-input" data-p="name" value="${esc(p.name)}" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Date</span><input class="mi-input f-date" type="date" data-p="date" value="${esc(p.date)}"></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-p="notes" rows="3" placeholder="Venue, call time, anything for this performance">${esc(p.notes)}</textarea></div>
    ${khPerfHtml(p)}
    <div class="f-sep"></div>
    <div class="cc-list">${p.setups.length ? p.setups.map((s, k) => `<div class="cc-item" data-goto="${esc(s.id)}"><span class="cc-num">${k + 1}</span>
        <span class="t-name">${esc(s.name)}</span><span class="t-meta">${esc(layoutLabel(s.layoutType))}</span></div>`).join('')
      : '<div class="f-hint">No stage plots yet.</div>'}</div>
    <div class="cc-actions">
      <button class="mi-btn mi-btn-go" data-act="add-setup">+ Stage Plot</button>
      <button class="mi-btn" data-act="print" title="Print or save a PDF of its stage plots (Ctrl+P)"${p.setups.length ? '' : ' disabled'}>Print…</button>
      <button class="mi-btn" data-act="share" title="A PDF of the Performers' View for phones, and a QR code to it"${p.setups.length ? '' : ' disabled'}>Share…</button>
      <button class="mi-btn" data-act="dup-perf" title="A copy of this performance with all its stage plots (Ctrl+D)">Duplicate Performance</button>
      <button class="mi-btn" data-act="up" title="Move up"${i === 0 ? ' disabled' : ''}>▲</button>
      <button class="mi-btn" data-act="down" title="Move down"${i === ens.performances.length - 1 ? ' disabled' : ''}>▼</button>
    </div>`;
}

function renderSetupDetail(p, s) {
  setupCardEl.classList.toggle('riser-mode', s.layoutType === 'risers' || s.layoutType === 'seating');
  if (s.layoutType === 'risers' || s.layoutType === 'seating') { renderRiserSetup(p, s); return; }       // canvas.js (+ seating.js)
  const i = p.setups.indexOf(s);
  const active = ens.members.filter(m => m.active);
  const placed = new Set(s.placements.map(x => x.memberId));
  const unplaced = active.filter(m => !placed.has(m.id)).sort(byPartThenName);
  setupCardEl.dataset.kind = 'setup';
  setupCardEl.dataset.id = s.id;
  setupCardEl.innerHTML = `
    <div class="cc-head"><div class="cc-title" id="ccTitle">${esc(s.name)}</div>
      <div class="cc-sub">${esc(p.name)} · stage plot ${i + 1} of ${p.setups.length}</div></div>
    <div class="setup-grid">
      <div>
        <div class="f-row"><span class="mi-label">Song/Scene Name</span><input class="mi-input" data-s="name" value="${esc(s.name)}" spellcheck="false"></div>
        <div class="f-row"><span class="mi-label">Layout</span>
          <div class="seg" role="group">${LAYOUTS.map(l => `<button class="mi-btn seg-btn${s.layoutType === l.id ? ' on' : ''}" data-layout="${l.id}" title="${esc(l.hint)}">${esc(l.label)}</button>`).join('')}</div></div>
        <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-s="notes" rows="2" placeholder="Anything about this stage plot">${esc(s.notes)}</textarea></div>
      </div>
      <div class="tray-box">
        <div class="mi-label">Not placed · ${unplaced.length} of ${active.length}</div>
        <div class="tray mi-scroll">${unplaced.length ? unplaced.map(m => circleHtml(m, agePx(m, 48), s.partOverrides[m.id])).join('') : '<div class="f-hint">Everyone is placed.</div>'}</div>
      </div>
    </div>
    <div class="canvas-wait">
      <div class="cw-title">${esc(layoutLabel(s.layoutType))}</div>
      <div class="cw-text">${s.layoutType === 'seating'
        ? 'The seating chart is drawn here from Phase 4: chairs in straight rows on a gray grid, members dragged from the list above onto the chairs.'
        : 'The risers are drawn here from Phase 3: Wenger sections in an arc on a gray grid, members dragged from the list above onto the steps.'}</div>
    </div>
    <div class="cc-actions">
      <button class="mi-btn" data-act="dup-setup" title="A copy of this stage plot, right after it (Ctrl+D)">Duplicate</button>
      <button class="mi-btn" data-act="copy-to" title="Copy this stage plot into another performance">Copy To…</button>
      <button class="mi-btn" data-act="up" title="Move up"${i === 0 ? ' disabled' : ''}>▲</button>
      <button class="mi-btn" data-act="down" title="Move down"${i === p.setups.length - 1 ? ' disabled' : ''}>▼</button>
    </div>`;
}

setupCardEl.addEventListener('input', e => {
  if (isBlocking() && sel.kind !== 'setup') { blkCardInput(e); return; }   // blocking.js (a seating chart is handled here)
  const el = e.target, d = el.dataset || {};
  if (d.p) {
    const p = perfById(setupCardEl.dataset.id);
    if (!p) return;
    if (d.p === 'date') p.date = /^\d{4}-\d{2}-\d{2}$/.test(el.value) ? el.value : '';
    else p[d.p] = el.value;
    markDirty();
    if (d.p === 'name') document.getElementById('ccTitle').textContent = p.name;
    queueTreeRender();
  } else if (d.s) {
    const x = setupById(setupCardEl.dataset.id);
    if (!x) return;
    x.setup[d.s] = el.value;
    markDirty();
    if (d.s === 'name') { const t = document.getElementById('ccTitle'); if (t) t.textContent = x.setup.name; }
    queueTreeRender();
  }
});
setupCardEl.addEventListener('change', e => {
  if (isBlocking() && sel.kind !== 'setup') { blkCardChange(e); return; }
  const el = e.target, d = el.dataset || {};
  if (d.p === 'name') {
    const p = perfById(setupCardEl.dataset.id);
    if (p) { p.name = el.value.trim() || 'Performance'; el.value = p.name; document.getElementById('ccTitle').textContent = p.name; renderTree(); }
  } else if (d.s) {
    const x = setupById(setupCardEl.dataset.id);
    if (!x) return;
    if (d.s === 'name') { x.setup.name = el.value.trim() || 'Stage Plot'; el.value = x.setup.name; const t = document.getElementById('ccTitle'); if (t) t.textContent = x.setup.name; }
    renderTree();
  }
});

let treeQueued = false;
function queueTreeRender() {
  if (treeQueued) return;
  treeQueued = true;
  requestAnimationFrame(() => { treeQueued = false; renderTree(); });
}

setupCardEl.addEventListener('click', async e => {
  if (isBlocking() && sel.kind !== 'setup') { blkCardClick(e); return; }
  const go = e.target.closest('[data-goto]');
  if (go) { selectNode('setup', go.dataset.goto, true); return; }
  const lay = e.target.closest('[data-layout]');
  if (lay) {
    const x = setupById(setupCardEl.dataset.id);
    if (!x || x.setup.layoutType === lay.dataset.layout) return;
    if (x.setup.placements.length) {
      const ok = await ask(`Change “${x.setup.name}” to ${layoutLabel(lay.dataset.layout).toLowerCase()}?`,
        'The members placed on it go back to the Not placed list.', [{ label: 'Cancel', value: false }, { label: 'Change', value: true, cls: 'mi-btn-go' }], false);
      if (!ok) return;
      x.setup.placements = [];
    }
    x.setup.layoutType = lay.dataset.layout;
    x.setup.layout = {};
    cvForget(x.setup.id);                                                // canvas.js: its undo history
    if (cvView && cvView.setupId === x.setup.id) cvView.vb = null;        // fit the new drawing
    markDirty();
    renderTree();
    renderSetupDetail(x.perf, x.setup);
    return;
  }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'parts') { openParts(); return; }
  if (act.startsWith('mk-')) { mikastEnsAct(act, b.dataset.link); return; }      // mikast.js
  if (act === 'add-perf') { addPerformance(); return; }
  if (act === 'kh-new') { khNewFromProgram(); return; }                         // khoral.js
  if (act === 'kh-sync') { khResync(perfById(setupCardEl.dataset.id)); return; }
  if (act === 'kh-unlink') { khUnlink(perfById(setupCardEl.dataset.id)); return; }
  if (act === 'add-setup') { openNewSetup(); return; }
  if (act === 'dup-perf') { duplicatePerf(perfById(setupCardEl.dataset.id)); return; }
  if (act === 'del-perf') { deletePerf(perfById(setupCardEl.dataset.id)); return; }
  if (act === 'dup-setup') { duplicateSetup(setupCardEl.dataset.id); return; }
  if (act === 'copy-to') { openCopyTo(setupCardEl.dataset.id); return; }
  if (act === 'print') { openPrint(); return; }                                 // print.js
  if (act === 'share') { openShare(); return; }                                 // share.js
  if (act === 'del-setup') { deleteSetup(setupCardEl.dataset.id); return; }
  if (act === 'up' || act === 'down') moveSel(act === 'up' ? -1 : 1);
});

// ── Commands ──────────────────────────────────────────────────────────
function addPerformance() {
  if (mode !== 'setups') setMode('setups');
  let n = ens.performances.length + 1, name = 'New Performance';
  while (ens.performances.some(p => p.name.toLowerCase() === name.toLowerCase())) name = `New Performance ${n++}`;
  const p = { id: uid(), name, date: '', notes: '', setups: [] };
  ens.performances.push(p);
  markDirty();
  selectNode('perf', p.id, true);
  const inp = setupCardEl.querySelector('[data-p="name"]');
  if (inp) { inp.focus({ preventScroll: true }); inp.select(); }
}

function duplicatePerf(p) {
  if (!p) return;
  const c = JSON.parse(JSON.stringify(p));
  c.id = uid();
  c.name = copyName(ens.performances, p.name);
  c.share = null;                                                   // a copy gets its own Share PDF and link
  c.mikhoral = null;                                                // and isn't linked to the MiKhoral program (khoral.js)
  c.setups.forEach(s => { s.id = uid(); delete s.kh; });
  ens.performances.splice(ens.performances.indexOf(p) + 1, 0, c);
  markDirty();
  selectNode('perf', c.id, true);
  toast(`Duplicated as “${c.name}” with ${c.setups.length} stage plot${c.setups.length === 1 ? '' : 's'}`, 'ok');
}

async function deletePerf(p) {
  if (!p) return;
  const ok = await ask(`Delete “${p.name}”?`,
    p.setups.length ? `Its ${p.setups.length} stage plot${p.setups.length === 1 ? ' goes' : 's go'} with it.` : '', [
    { label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const i = ens.performances.indexOf(p);
  ens.performances.splice(i, 1);
  markDirty();
  const next = ens.performances[i] || ens.performances[i - 1];
  selectNode(next ? 'perf' : 'ens', next ? next.id : null);
}

function duplicateSetup(id) {
  const x = setupById(id);
  if (!x) return;
  const c = cloneSetup(x.setup, copyName(x.perf.setups, x.setup.name));
  x.perf.setups.splice(x.perf.setups.indexOf(x.setup) + 1, 0, c);
  markDirty();
  selectNode('setup', c.id, true);
}

async function deleteSetup(id) {
  const x = setupById(id);
  if (!x) return;
  const n = x.setup.placements.length;
  const ok = await ask(`Delete “${x.setup.name}” from ${x.perf.name}?`,
    n ? `${n} member${n === 1 ? ' is' : 's are'} placed on it.` : '', [
    { label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const i = x.perf.setups.indexOf(x.setup);
  x.perf.setups.splice(i, 1);
  markDirty();
  const next = x.perf.setups[i] || x.perf.setups[i - 1];
  selectNode(next ? 'setup' : 'perf', next ? next.id : x.perf.id);
}

function moveSel(dir) {
  if (sel.kind === 'perf') {
    const i = ens.performances.findIndex(p => p.id === sel.id), j = i + dir;
    if (i < 0 || j < 0 || j >= ens.performances.length) return;
    [ens.performances[i], ens.performances[j]] = [ens.performances[j], ens.performances[i]];
  } else if (sel.kind === 'setup') {
    const x = setupById(sel.id);
    if (!x) return;
    const list = x.perf.setups, i = list.indexOf(x.setup), j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
  } else return;
  markDirty();
  renderTree();
  renderSetupCard();
}

// Tree order for ↑ / ↓: Ensemble, then each performance and its (unfolded) setups
function treeOrder() {
  const out = [{ kind: 'ens', id: null }];
  ens.performances.forEach(p => {
    out.push({ kind: 'perf', id: p.id });
    if (!collapsed.has(p.id)) p.setups.forEach(s => out.push({ kind: 'setup', id: s.id }));
  });
  return out;
}

// ── New Setup / Copy To window ────────────────────────────────────────
const setupDlgOverlay = document.getElementById('setupDlgOverlay');
const setupDlgBody = document.getElementById('setupDlgBody');
let sdlg = null;      // { kind:'new', perfId, name, layoutType, start:'fresh'|'copy', copyId } | { kind:'copy', setupId, target }
function setupDlgOpen() { return setupDlgOverlay.classList.contains('open'); }
function closeSetupDlg() { setupDlgOverlay.classList.remove('open'); sdlg = null; }

function openNewSetup() {
  if (mode !== 'setups') setMode('setups');
  let p = currentPerf();
  if (!p) {
    toast('Add a performance first, then its stage plots.', 'err');
    return;
  }
  const selSetup = sel.kind === 'setup' ? setupById(sel.id) : null;
  const from = selSetup && selSetup.perf === p ? selSetup.setup : p.setups[p.setups.length - 1];
  sdlg = {
    kind: 'new', perfId: p.id,
    name: nextSetupName(p),
    layoutType: from ? from.layoutType : 'risers',
    start: from ? 'copy' : 'fresh',
    copyId: from ? from.id : ''
  };
  renderSetupDlg();
  setupDlgOverlay.classList.add('open');
  setTimeout(() => { const n = document.getElementById('sdName'); if (n) { n.focus({ preventScroll: true }); n.select(); } }, 0);
}

function openCopyTo(id) {
  const x = setupById(id);
  if (!x) return;
  const others = ens.performances.filter(p => p !== x.perf);
  sdlg = { kind: 'copy', setupId: id, target: (others[0] || x.perf).id };
  renderSetupDlg();
  setupDlgOverlay.classList.add('open');
}

function renderSetupDlg() {
  if (sdlg.kind === 'copy') {
    const x = setupById(sdlg.setupId);
    setupDlgBody.innerHTML = `
      <div class="modal-title">Copy “${esc(x.setup.name)}” To</div>
      <div class="modal-sub">A copy goes at the end of the performance you choose, with its layout and who stands where.</div>
      <div class="pr-row" style="margin-top:12px"><span class="mi-label">Performance</span>
        <select class="mi-select" id="sdTarget">${ens.performances.map(p => `<option value="${esc(p.id)}"${p.id === sdlg.target ? ' selected' : ''}>${esc(p.name)}${p === x.perf ? ' (this one)' : ''}</option>`).join('')}</select></div>
      <div class="modal-btns"><button class="mi-btn" id="sdCancel">Cancel</button><button class="mi-btn mi-btn-go" id="sdOk" style="padding:9px 18px">Copy</button></div>`;
    return;
  }
  const p = perfById(sdlg.perfId);
  setupDlgBody.innerHTML = `
    <div class="modal-title">New Stage Plot</div>
    <div class="modal-sub">In ${esc(p.name)}</div>
    <div class="pr-row" style="margin-top:12px"><span class="mi-label">Song/Scene Name</span><input class="mi-input" id="sdName" value="${esc(sdlg.name)}" spellcheck="false"></div>
    <div class="pr-row"><span class="mi-label">Start</span>
      <div class="pr-kinds">
        ${p.setups.length ? `<label class="pr-kind"><input type="radio" name="sdStart" value="copy"${sdlg.start === 'copy' ? ' checked' : ''}> As a copy of
          <select class="mi-select sd-copy" id="sdCopy">${p.setups.map(s => `<option value="${esc(s.id)}"${s.id === sdlg.copyId ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : ''}
        <label class="pr-kind"><input type="radio" name="sdStart" value="fresh"${sdlg.start === 'fresh' ? ' checked' : ''}> Fresh <span>empty, nobody placed</span></label>
      </div></div>
    <div class="pr-row" id="sdLayoutRow"${sdlg.start === 'copy' ? ' style="display:none"' : ''}><span class="mi-label">Layout</span>
      <div class="seg" role="group">${LAYOUTS.map(l => `<button class="mi-btn seg-btn${sdlg.layoutType === l.id ? ' on' : ''}" data-sdlayout="${l.id}" title="${esc(l.hint)}">${esc(l.label)}</button>`).join('')}</div></div>
    <div class="modal-btns"><button class="mi-btn" id="sdCancel">Cancel</button><button class="mi-btn mi-btn-go" id="sdOk" style="padding:9px 18px">Add Stage Plot</button></div>`;
}

setupDlgBody.addEventListener('input', e => {
  if (!sdlg) return;
  if (e.target.id === 'sdName') sdlg.name = e.target.value;
});
setupDlgBody.addEventListener('change', e => {
  if (!sdlg) return;
  if (e.target.name === 'sdStart') {
    sdlg.start = e.target.value;
    document.getElementById('sdLayoutRow').style.display = sdlg.start === 'copy' ? 'none' : '';
  }
  if (e.target.id === 'sdCopy') { sdlg.copyId = e.target.value; sdlg.start = 'copy'; const r = setupDlgBody.querySelector('input[name="sdStart"][value="copy"]'); if (r) r.checked = true; document.getElementById('sdLayoutRow').style.display = 'none'; }
  if (e.target.id === 'sdTarget') sdlg.target = e.target.value;
});
setupDlgBody.addEventListener('click', e => {
  if (!sdlg) return;
  const lay = e.target.closest('[data-sdlayout]');
  if (lay) {
    sdlg.layoutType = lay.dataset.sdlayout;
    setupDlgBody.querySelectorAll('[data-sdlayout]').forEach(b => b.classList.toggle('on', b.dataset.sdlayout === sdlg.layoutType));
    return;
  }
  if (e.target.id === 'sdCancel') { closeSetupDlg(); return; }
  if (e.target.id === 'sdOk') finishSetupDlg();
});

function finishSetupDlg() {
  if (sdlg.kind === 'copy') {
    const x = setupById(sdlg.setupId), target = perfById(sdlg.target);
    if (!x || !target) { closeSetupDlg(); return; }
    const name = target.setups.some(s => s.name.toLowerCase() === x.setup.name.toLowerCase()) ? copyName(target.setups, x.setup.name) : x.setup.name;
    const c = cloneSetup(x.setup, name);
    target.setups.push(c);
    markDirty();
    closeSetupDlg();
    renderTree();
    toast(`Copied to ${target.name} as “${c.name}”`, 'ok');
    return;
  }
  const p = perfById(sdlg.perfId);
  if (!p) { closeSetupDlg(); return; }
  const name = sdlg.name.trim() || nextSetupName(p);
  const from = sdlg.start === 'copy' ? p.setups.find(s => s.id === sdlg.copyId) : null;
  const s = from ? cloneSetup(from, name) : freshSetup(name, '', sdlg.layoutType);
  const after = sel.kind === 'setup' ? p.setups.findIndex(x => x.id === sel.id) : -1;
  p.setups.splice(after >= 0 ? after + 1 : p.setups.length, 0, s);
  markDirty();
  closeSetupDlg();
  selectNode('setup', s.id, true);
}

// ── Keys ──────────────────────────────────────────────────────────────
// Returns true when the key was handled here
function setupsKeydown(e, ctrl) {
  if (setupDlgOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); closeSetupDlg(); }
    else if (e.key === 'Enter' && e.target.tagName !== 'SELECT' && e.target.tagName !== 'BUTTON') { e.preventDefault(); finishSetupDlg(); }
    return true;
  }
  if (mode !== 'setups') return false;
  if (isBlocking()) return blkKeydown(e, ctrl);                         // blocking.js
  if (canvasKeydown(e, ctrl)) return true;                                // canvas.js
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); addPerformance(); return true; }
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); openNewSetup(); return true; }
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    if (sel.kind === 'setup') duplicateSetup(sel.id);
    else if (sel.kind === 'perf') duplicatePerf(perfById(sel.id));
    return true;
  }
  if (isField(e.target) || ctrl) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const order = treeOrder();
    let i = order.findIndex(n => n.kind === sel.kind && (n.id || null) === (sel.id || null));
    i = Math.max(0, Math.min(order.length - 1, (i < 0 ? 0 : i) + (e.key === 'ArrowDown' ? 1 : -1)));
    selectNode(order[i].kind, order[i].id, true);
    return true;
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    // Fold / unfold the selected performance
    const pid = sel.kind === 'perf' ? sel.id : null;
    if (!pid) return false;
    e.preventDefault();
    if (e.key === 'ArrowLeft') collapsed.add(pid); else collapsed.delete(pid);
    renderTree();
    return true;
  }
  return false;
}

// ── Render ────────────────────────────────────────────────────────────
function renderSetups() {
  refreshLabels();
  renderTree();
  renderSetupCard();
}

document.getElementById('btnAddPerf').addEventListener('click', () => { if (isBlocking()) blkAdd(0); else addPerformance(); });
document.getElementById('btnAddSetup').addEventListener('click', () => { if (isBlocking()) blkAdd(2); else openNewSetup(); });

// The toolbar and the list heading follow the kind of file (called from app.js renderKindUi)
function setupsKindUi() {
  const K = kindInfo();
  const set = (id, text, title) => { const el = document.getElementById(id); if (!el) return; if (el.textContent !== text) el.textContent = text; if (title != null) el.title = title; };
  const mid = document.getElementById('btnAddMid');
  if (!isBlocking()) {
    document.getElementById('btnAddSetup').hidden = false;
    set('btnAddPerf', '+ Performance', 'Add a performance (Ctrl+Shift+P)');
    set('btnAddSetup', '+ Stage Plot', 'Add a stage plot to the selected performance (Ctrl+Shift+N)');
    set('treeHeadText', 'Performances and stage plots');
    if (mid) mid.hidden = true;
    return;
  }
  const [L0, L1, L2] = K.levels;
  const two = ens.kind === 'showchoir';                                // Song › Measure only (blocking.js twoLv)
  set('btnAddPerf', '+ ' + L0, `Add ${L0 === 'Act' ? 'an' : 'a'} ${L0.toLowerCase()} (Ctrl+Shift+P)`);
  set('btnAddMid', '+ ' + L1, two ? `Add a position after the selected one: a copy of where everyone is (Ctrl+Shift+N)` : `Add a ${L1.toLowerCase()} to the selected ${L0.toLowerCase()} (Ctrl+Shift+M)`);
  set('btnAddSetup', '+ ' + L2, `Add a ${L2.toLowerCase()} after the selected one: a copy of where everyone is (Ctrl+Shift+N)`);
  set('treeHeadText', two ? `${L0}s and ${L1.toLowerCase()}s` : `${L0}s, ${L1.toLowerCase()}s and beats`);
  if (mid) mid.hidden = false;
  document.getElementById('btnAddSetup').hidden = two;
}

