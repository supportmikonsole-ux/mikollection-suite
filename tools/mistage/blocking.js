'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: Show Choir and Dramatic files (Phase 7, MiStage_Blocking_Scope.md)
   Three levels: Song › Measure › Beat (Show Choir) or Act › Scene › Beat
   (Dramatic). A beat is one moment: where everyone stands. The open
   floor it is drawn on comes in Phase 8; here are the file model, the
   tree, the cards, + / Duplicate / Copy To / Delete / move, and keys.
   setups.js hands its tree, card, toolbar and keys to this file when
   isBlocking() (app.js). Loaded after setups.js.

   File: ens.acts = [{ id, name, notes,
     scenes: [{ id, name, notes, setPieces: [] (Phase 8), roleOverrides: {} (Phase 10),
       beats: [{ id, name, notes, layoutType: 'floor', view, layout: {},
         placements: [{ memberId, x, y, wing: 'L'|'R'|null }], partOverrides }] }] }]
   ("act" and "scene" are the code names for Song and Measure too.)
   ════════════════════════════════════════════════════════════════════ */

// ── Level names ───────────────────────────────────────────────────────
// 0 = Act / Song, 1 = Scene / Measure, 2 = Beat
function lvName(i) { const L = kindInfo().levels; return L ? L[i] : ['Act', 'Scene', 'Beat'][i]; }
function lvLower(i) { return lvName(i).toLowerCase(); }
function lvPlural(i, n) { return `${n} ${lvLower(i)}${n === 1 ? '' : 's'}`; }
function lvA(i) { return /^[AEIOU]/.test(lvName(i)) ? 'an' : 'a'; }
const BLK_KINDS = ['act', 'scene', 'beat'];
// Show Choir has two levels, Song › Measure (Mike, 2026-10-24 22:49): a measure is one chart of
// where everyone is. In the file each measure still holds one beat (its placements), so the open
// floor, undo and the animation to come work the same for both kinds.
function twoLv() { return ens.kind === 'showchoir'; }
function beatsTxt(n) { return twoLv() ? '' : ` · ${n} beat${n === 1 ? '' : 's'}`; }
// A measure's one beat (made if it has none)
function measureBeat(sc) {
  if (!sc.beats.length) sc.beats.push(newBeatFrom(beatBefore(sc, 0), 'Beat 1'));
  return sc.beats[0];
}

// ── Model ─────────────────────────────────────────────────────────────
function normalizeBeat(raw, memberIds, partIds) {
  const seen = new Set();
  // Places on the open floor (Phase 8): feet from centre stage, or in a wing
  const placements = (Array.isArray(raw && raw.placements) ? raw.placements : [])
    .filter(p => p && memberIds.has(String(p.memberId)) && isFinite(p.x) && isFinite(p.y))
    .map(p => ({ memberId: String(p.memberId), x: Number(p.x), y: Number(p.y), wing: p.wing === 'L' || p.wing === 'R' ? p.wing : null }))
    .filter(p => { if (seen.has(p.memberId)) return false; seen.add(p.memberId); return true; });
  const overrides = {};
  const ro = raw && raw.partOverrides && typeof raw.partOverrides === 'object' ? raw.partOverrides : {};
  Object.keys(ro).forEach(mid => { if (memberIds.has(mid) && partIds.has(String(ro[mid]))) overrides[mid] = String(ro[mid]); });
  return {
    id: str(raw && raw.id) || uid(),
    name: str(raw && raw.name).trim() || 'Beat',
    layoutType: 'floor',
    view: raw && raw.view === 'singers' ? 'singers' : 'director',
    layout: raw && raw.layout && typeof raw.layout === 'object' && !Array.isArray(raw.layout) ? raw.layout : {},
    placements,
    partOverrides: overrides,
    notes: str(raw && raw.notes)
  };
}

function normalizeActs(raw, e) {
  const memberIds = new Set(e.members.map(m => m.id));
  const partIds = new Set(e.parts.map(p => p.id));
  const seen = new Set();
  const fresh = id => { let v = str(id) || uid(); if (seen.has(v)) v = uid(); seen.add(v); return v; };
  const objs = a => (Array.isArray(a) ? a : []).filter(x => x && typeof x === 'object');
  const L = KINDS[okKind(e.kind)].levels || ['Act', 'Scene', 'Beat'];
  const out = objs(raw).map(a => ({
    id: fresh(a.id),
    name: str(a.name).trim() || L[0],
    notes: str(a.notes),
    scenes: objs(a.scenes).map(sc => {
      const roles = {};
      const rr = sc.roleOverrides && typeof sc.roleOverrides === 'object' ? sc.roleOverrides : {};
      Object.keys(rr).forEach(mid => { if (memberIds.has(mid) && str(rr[mid]).trim()) roles[mid] = str(rr[mid]).trim(); });
      return {
        id: fresh(sc.id),
        name: str(sc.name).trim() || L[1],
        notes: str(sc.notes),
        setPieces: normalizeSetPieces(sc.setPieces),                       // floor.js (Phase 8)
        roleOverrides: roles,                                                // Phase 10
        measure: str(sc.measure).trim().slice(0, 12),                        // Show Choir: the measure number(s) of a position
        beats: objs(sc.beats).map(b => { const nb = normalizeBeat(b, memberIds, partIds); nb.id = fresh(nb.id); return nb; })
      };
    })
  }));
  // Show Choir files from before the two levels: a measure with several beats becomes a measure for each
  if (okKind(e.kind) === 'showchoir') out.forEach(a => {
    a.scenes = a.scenes.flatMap(sc => sc.beats.length <= 1 ? [sc] : sc.beats.map((b, k) => Object.assign({}, sc, {
      id: k ? uid() : sc.id, name: k ? `${sc.name} · ${b.name}` : sc.name, notes: k ? b.notes : sc.notes,
      setPieces: JSON.parse(JSON.stringify(sc.setPieces)), roleOverrides: Object.assign({}, sc.roleOverrides), beats: [b] })));
  });
  return out;
}

function acts() { return ens.acts || (ens.acts = []); }
function actById(id) { return acts().find(a => a.id === id) || null; }
function sceneById(id) {
  for (const a of acts()) { const s = a.scenes.find(x => x.id === id); if (s) return { act: a, scene: s }; }
  return null;
}
function beatById(id) {
  for (const a of acts()) for (const s of a.scenes) { const b = s.beats.find(x => x.id === id); if (b) return { act: a, scene: s, beat: b }; }
  return null;
}
function allBeats() { return acts().flatMap(a => a.scenes.flatMap(s => s.beats.map(b => ({ act: a, scene: s, beat: b })))); }
function sceneCount() { return acts().reduce((n, a) => n + a.scenes.length, 0); }

// The node for a tree kind and id, and the list it sits in
function blkNode(kind, id) {
  if (kind === 'act') { const a = actById(id); return a ? { obj: a, list: acts(), parent: null } : null; }
  if (kind === 'scene') { const x = sceneById(id); return x ? { obj: x.scene, list: x.act.scenes, parent: x.act } : null; }
  if (kind === 'beat') { const x = beatById(id); return x ? { obj: x.beat, list: x.scene.beats, parent: x.scene } : null; }
  return null;
}
function blkLevel(kind) { return BLK_KINDS.indexOf(kind); }

// Full copies with new ids all the way down
function cloneBeat(b, name) { const c = JSON.parse(JSON.stringify(b)); c.id = uid(); if (name != null) c.name = name; return c; }
function cloneScene(s, name) {
  const c = JSON.parse(JSON.stringify(s));
  c.id = uid();
  if (name != null) c.name = name;
  c.beats.forEach(b => { b.id = uid(); });
  return c;
}
function cloneAct(a, name) {
  const c = JSON.parse(JSON.stringify(a));
  c.id = uid();
  if (name != null) c.name = name;
  c.scenes.forEach(s => { s.id = uid(); s.beats.forEach(b => { b.id = uid(); }); });
  return c;
}

// "Scene 3" → "Scene 4"; otherwise "<Level> <n>", never a name already in the list
function nextLvName(list, level, after) {
  const base = after || list[list.length - 1];
  const m = base && /^(.*?)(\d+)\s*$/.exec(base.name);
  if (m) {
    const cand = m[1] + (Number(m[2]) + 1);
    if (!list.some(x => x.name.toLowerCase() === cand.toLowerCase())) return cand;
  }
  let n = list.length + 1;
  while (list.some(x => x.name.toLowerCase() === `${lvLower(level)} ${n}`)) n++;
  return `${lvName(level)} ${n}`;
}

// The beat just before a place in the show (for a new beat to start from): the one before
// index i in this scene, or the last beat of an earlier scene or act. null if there is none.
function beatBefore(scene, i) {
  if (i > 0 && scene.beats[i - 1]) return scene.beats[i - 1];
  const order = allBeats();
  const k = order.findIndex(x => x.scene === scene);
  if (k > 0) return order[k - 1].beat;
  if (k < 0) {
    // An empty scene: the last beat of any scene before it
    let last = null;
    for (const a of acts()) for (const s of a.scenes) { if (s === scene) return last; if (s.beats.length) last = s.beats[s.beats.length - 1]; }
    return last;
  }
  return null;
}
// A new beat: a copy of where everyone was (Blocking Scope §4), or an empty one
function newBeatFrom(prev, name) {
  if (prev) { const b = cloneBeat(prev, name); b.notes = ''; return b; }
  return normalizeBeat({ id: uid(), name }, new Set(), new Set());
}

// ── Selection ─────────────────────────────────────────────────────────
function blkSelValid() {
  if (sel.kind === 'ens') return;
  if (sel.kind === 'beat' && twoLv()) { const x = beatById(sel.id); sel = x ? { kind: 'scene', id: x.scene.id } : { kind: 'ens', id: null }; return; }
  if (sel.kind === 'setup' && ens.kind === 'showchoir' && setupById(sel.id)) return;       // a seating chart
  if (!BLK_KINDS.includes(sel.kind) || !blkNode(sel.kind, sel.id)) sel = { kind: 'ens', id: null };
}

// ── Seating charts in Show Choir files (Mike, 2026-10-24) ─────────────
// The choir room seating charts, for taking roll: Choir's seating charts (seating.js), kept in one
// performance marked seating:true, shown as a "Seating Charts" list under the songs.
function seatPerf(create) {
  let p = ens.performances.find(x => x.seating);
  if (!p && create) {
    p = { id: uid(), name: 'Seating Charts', date: '', notes: '', share: null, seating: true, setups: [] };
    ens.performances.push(p);
  }
  return p || null;
}
function blkAddSeating() {
  if (mode !== 'setups') setMode('setups');
  const p = seatPerf(true);
  let n = p.setups.length + 1;
  while (p.setups.some(s => s.name.toLowerCase() === `seating chart ${n}`)) n++;
  const s = freshSetup(`Seating Chart ${n}`, '', 'seating');                              // setups.js
  p.setups.push(s);
  markDirty();
  selectNode('setup', s.id, true);
}
function blkSeatingTreeHtml() {
  if (ens.kind !== 'showchoir') return '';
  const p = seatPerf(false);
  const list = p ? p.setups : [];
  const open = !p || !collapsed.has(p.id);
  return `<div class="t-row t-perf t-seatgrp" data-kind="seatgrp" data-id="${esc(p ? p.id : '')}">
      ${p ? `<button class="t-fold" data-act="fold" title="${open ? 'Fold' : 'Unfold'}">${open ? '▾' : '▸'}</button>` : '<span class="t-fold"></span>'}
      <span class="t-name">Seating Charts</span><span class="t-meta">for the choir room</span>
      <button class="t-add" data-act="seat-add" title="Add a seating chart">+</button></div>` +
    (!open ? '' : list.map(s => `<div class="t-row t-setup${sel.kind === 'setup' && sel.id === s.id ? ' sel' : ''}" data-kind="setup" data-id="${esc(s.id)}">
        <span class="t-name">${esc(s.name)}</span><span class="t-meta" title="Members seated / active members">${placedText(s)}</span><button class="t-del" data-act="seat-del" title="Delete this seating chart">✕</button></div>`).join('')) +
    (list.length ? '' : `<div class="t-empty">No seating charts yet · <button class="t-link" data-act="seat-add">+ Seating Chart</button></div>`);
}
// Unfold the act and scene a selected node is in
function blkUnfoldTo(kind, id) {
  if (kind === 'scene') { const x = sceneById(id); if (x) collapsed.delete(x.act.id); }
  if (kind === 'beat') { const x = beatById(id); if (x) { collapsed.delete(x.act.id); collapsed.delete(x.scene.id); } }
}
// Where new things go: the selected act / scene / beat, or the last ones
function curAct() {
  if (sel.kind === 'act') return actById(sel.id);
  if (sel.kind === 'scene') { const x = sceneById(sel.id); return x && x.act; }
  if (sel.kind === 'beat') { const x = beatById(sel.id); return x && x.act; }
  return acts()[acts().length - 1] || null;
}
function curScene() {
  if (sel.kind === 'scene') { const x = sceneById(sel.id); return x && x.scene; }
  if (sel.kind === 'beat') { const x = beatById(sel.id); return x && x.scene; }
  const a = curAct();
  return a ? a.scenes[a.scenes.length - 1] || null : null;
}

// ── Tree ──────────────────────────────────────────────────────────────
// The small ✕ at the right of each act, scene and beat in the tree deletes it (Mike, 2026-10-24: in place of
// the Delete buttons on the cards). It asks first.
function delX(level) { return `<button class="t-del" data-act="blk-delrow" title="Delete this ${lvLower(level)}">✕</button>`; }

function blkRenderTree() {
  const nB = allBeats().length;
  document.getElementById('setupCount').textContent =
    `${lvPlural(0, acts().length)} · ${lvPlural(1, sceneCount())}${beatsTxt(nB)}`;
  const isSel = (k, id) => sel.kind === k && sel.id === id ? ' sel' : '';
  const ensRow = `<div class="t-row t-ens${sel.kind === 'ens' ? ' sel' : ''}" data-kind="ens">
      <span class="t-icon">⚙</span><span class="t-name">${esc(ens.name || untitledName(ens.kind))}</span><span class="t-meta">${esc(fileNoun())} settings</span></div>`;
  if (!acts().length) {
    treeEl.innerHTML = ensRow + `<div class="p-empty">No ${lvLower(0)}s yet.<br>Add the first ${lvLower(0)}: it starts with ${lvA(1)} ${lvLower(1)} and a beat.
      <div><button class="mi-btn mi-btn-go" data-act="blk-add0">+ ${esc(lvName(0))}</button></div></div>` + blkSeatingTreeHtml();
    return;
  }
  treeEl.innerHTML = ensRow + acts().map(a => {
    const openA = !collapsed.has(a.id);
    const nb = a.scenes.reduce((n, s) => n + s.beats.length, 0);
    return `<div class="t-row t-act${isSel('act', a.id)}" data-kind="act" data-id="${esc(a.id)}">
        <button class="t-fold" data-act="fold" title="${openA ? 'Fold' : 'Unfold'}">${openA ? '▾' : '▸'}</button>
        <span class="t-name">${esc(a.name)}</span>
        <span class="t-meta">${lvPlural(1, a.scenes.length)}${beatsTxt(nb)}</span>${delX(0)}</div>` +
      (!openA ? '' : a.scenes.map(s => {
        if (twoLv()) return `<div class="t-row t-scene t-measure${isSel('scene', s.id)}" data-kind="scene" data-id="${esc(s.id)}" data-parent="${esc(a.id)}">
            <span class="t-name">${esc(s.name)}</span><span class="t-meta" title="Measure · members on stage in this position (the rest are in the wings)">${s.measure ? `m. ${esc(s.measure)} · ` : ''}${onStageCount(measureBeat(s))} on stage</span>${delX(1)}</div>`;
        const openS = !collapsed.has(s.id);
        return `<div class="t-row t-scene${isSel('scene', s.id)}" data-kind="scene" data-id="${esc(s.id)}" data-parent="${esc(a.id)}">
            <button class="t-fold" data-act="fold" title="${openS ? 'Fold' : 'Unfold'}">${openS ? '▾' : '▸'}</button>
            <span class="t-name">${esc(s.name)}</span>
            <span class="t-meta">${s.beats.length} beat${s.beats.length === 1 ? '' : 's'}</span>${delX(1)}</div>` +
          (!openS ? '' : s.beats.map(b => `<div class="t-row t-beat${isSel('beat', b.id)}" data-kind="beat" data-id="${esc(b.id)}" data-parent="${esc(s.id)}">
              <span class="t-name">${esc(b.name)}</span><span class="t-meta" title="Members on stage in this beat (the rest are in the wings)">${onStageCount(b)} on stage</span>${delX(2)}</div>`).join('') +
            (s.beats.length ? '' : `<div class="t-empty t-empty-beat">No beats yet · <button class="t-link" data-act="blk-add2" data-scene="${esc(s.id)}">+ Beat</button></div>`));
      }).join('') +
        (a.scenes.length ? '' : `<div class="t-empty">No ${lvLower(1)}s yet · <button class="t-link" data-act="blk-add1" data-actid="${esc(a.id)}">+ ${esc(lvName(1))}</button></div>`));
  }).join('') + blkSeatingTreeHtml();
}

function blkTreeClick(e) {
  if (blkDragJustEnded) return;
  const b = e.target.closest('[data-act]');
  if (b && b.dataset.act === 'blk-add0') { blkAdd(0); return; }
  if (b && b.dataset.act === 'blk-add1') { selectNode('act', b.dataset.actid); blkAdd(1); return; }
  if (b && b.dataset.act === 'blk-add2') { selectNode('scene', b.dataset.scene); blkAdd(2); return; }
  if (b && b.dataset.act === 'seat-add') { blkAddSeating(); return; }
  const row = e.target.closest('.t-row');
  if (!row) return;
  if (b && b.dataset.act === 'seat-del') { deleteSetup(row.dataset.id); return; }                // setups.js
  if (row.dataset.kind === 'seatgrp' && !(b && b.dataset.act === 'fold')) {
    // The group row: unfold it, or open its first chart
    const p = seatPerf(false);
    if (p && p.setups.length) selectNode('setup', p.setups[0].id); else blkAddSeating();
    return;
  }
  if (b && b.dataset.act === 'blk-delrow') { blkDelete(row.dataset.kind, row.dataset.id); return; }
  if (b && b.dataset.act === 'fold') {
    const id = row.dataset.id;
    if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
    renderTree();
    return;
  }
  selectNode(row.dataset.kind, row.dataset.id);
}

// ── Drag an act, scene or beat up or down among its own (same parent) ─
let blkDrag = null;            // { kind, id, parent, row, startY, pointerId, moved, target, after }
let blkDragJustEnded = false;
function blkTreeDown(e) {
  const row = e.target.closest('.t-act, .t-scene, .t-beat');
  if (!row || e.button !== 0 || e.target.closest('button')) return;
  blkDrag = { kind: row.dataset.kind, id: row.dataset.id, parent: row.dataset.parent || '', row, startY: e.clientY, pointerId: e.pointerId, moved: false, target: null, after: false };
}
function blkTreeMove(e) {
  if (!blkDrag || e.pointerId !== blkDrag.pointerId) return;
  if (!blkDrag.moved && Math.abs(e.clientY - blkDrag.startY) < 6) return;
  if (!blkDrag.moved) { blkDrag.moved = true; blkDrag.row.classList.add('dragging'); treeEl.setPointerCapture(e.pointerId); }
  treeEl.querySelectorAll('.drop-before, .drop-after').forEach(r => r.classList.remove('drop-before', 'drop-after'));
  const over = document.elementFromPoint(e.clientX, e.clientY);
  const row = over && over.closest('.t-row');
  if (!row || row === blkDrag.row || row.dataset.kind !== blkDrag.kind || (row.dataset.parent || '') !== blkDrag.parent) { blkDrag.target = null; return; }
  const r = row.getBoundingClientRect();
  blkDrag.target = row.dataset.id;
  blkDrag.after = e.clientY > r.top + r.height / 2;
  row.classList.add(blkDrag.after ? 'drop-after' : 'drop-before');
}
function blkTreeEnd(e, cancel) {
  if (!blkDrag || (e && e.pointerId !== blkDrag.pointerId)) return;
  const d = blkDrag;
  blkDrag = null;
  if (!d.moved) return;
  blkDragJustEnded = true;
  setTimeout(() => { blkDragJustEnded = false; }, 0);
  const n = blkNode(d.kind, d.id);
  if (cancel || !d.target || !n) { renderTree(); return; }
  const list = n.list;
  list.splice(list.indexOf(n.obj), 1);
  let to = list.findIndex(x => x.id === d.target);
  if (to < 0) { list.push(n.obj); renderTree(); return; }
  if (d.after) to++;
  list.splice(to, 0, n.obj);
  markDirty();
  renderTree();
  renderSetupCard();
}

// ── Cards ─────────────────────────────────────────────────────────────
// Active members on stage (not in a wing) in a beat
function onStageCount(b) {
  const act = new Set(ens.members.filter(m => m.active).map(m => m.id));
  return b.placements.filter(p => act.has(p.memberId) && !p.wing).length;
}

function blkRenderCard() {
  setupCardEl.classList.remove('riser-mode');
  if (sel.kind === 'setup') { const x = setupById(sel.id); if (x) return renderSetupDetail(x.perf, x.setup); }   // a seating chart
  if (sel.kind === 'act') return blkActCard(actById(sel.id));
  if (sel.kind === 'scene') {
    const x = sceneById(sel.id);
    if (twoLv()) return flRenderBeat(x.act, x.scene, measureBeat(x.scene));                  // a measure is its chart
    return blkSceneCard(x.act, x.scene);
  }
  if (sel.kind === 'beat') { const x = beatById(sel.id); return flRenderBeat(x.act, x.scene, x.beat); }     // floor.js: the open floor
  blkEnsCard();
}

function blkEnsCard() {
  const active = ens.members.filter(m => m.active).length;
  const bill = ens.kind === 'dramatic';
  setupCardEl.dataset.kind = 'ens';
  setupCardEl.dataset.id = '';
  setupCardEl.innerHTML = `
    <div class="cc-head"><div class="cc-title">${esc(ens.name || untitledName(ens.kind))}</div>
      <div class="cc-sub">${esc(kindInfo().label)} ${esc(fileNoun().toLowerCase())} · ${active} active member${active === 1 ? '' : 's'} · ${ens.parts.length} ${bill ? 'billing' + (ens.parts.length === 1 ? '' : 's') : 'voice part' + (ens.parts.length === 1 ? '' : 's')}</div></div>
    <div class="f-row"><span class="mi-label">Name</span><div class="f-static">${esc(ens.name || untitledName(ens.kind))}<span class="f-hint inline">${ensPath ? 'the file name: use Save As to rename' : 'set when you first save'}</span></div></div>
    <div class="f-sep"></div>
    ${mikastEnsHtml()}
    <div class="f-row"><span class="mi-label">${esc(partNoun())}</span><div class="chips">${ens.parts.map(p => `<span class="chip static"><span class="swatch" style="background:${p.color}"></span>${esc(p.name)}</span>`).join('')}
      <button class="chip manage" data-act="parts">${esc(partsNoun())}…</button></div></div>
    ${ens.kind === 'showchoir' ? platEnsRowHtml() : ''}
    <div class="f-sep"></div>
    <div class="card-foot"><span class="card-meta">${lvPlural(0, acts().length)} · ${lvPlural(1, sceneCount())}${beatsTxt(allBeats().length)}</span>
      <button class="mi-btn mi-btn-go" data-act="blk-add0">+ ${esc(lvName(0))}</button></div>`;
}

// Name and Notes rows, shared by the three cards
function blkFields(o, level, notesHint) {
  return `<div class="f-row"><span class="mi-label">${esc(lvName(level))} Name</span><input class="mi-input" data-b="name" value="${esc(o.name)}" spellcheck="false"></div>
    <div class="f-row top"><span class="mi-label" style="padding-top:6px">Notes</span><textarea class="mi-input" data-b="notes" rows="3" placeholder="${esc(notesHint)}">${esc(o.notes)}</textarea></div>`;
}
function blkMoveBtns(list, o) {
  const i = list.indexOf(o);
  return `<button class="mi-btn" data-act="up" title="Move up"${i === 0 ? ' disabled' : ''}>▲</button>
      <button class="mi-btn" data-act="down" title="Move down"${i === list.length - 1 ? ' disabled' : ''}>▼</button>`;
}

function blkActCard(a) {
  const i = acts().indexOf(a);
  const nb = a.scenes.reduce((n, s) => n + s.beats.length, 0);
  setupCardEl.dataset.kind = 'act';
  setupCardEl.dataset.id = a.id;
  setupCardEl.innerHTML = `
    <div class="cc-head"><div class="cc-title" id="ccTitle">${esc(a.name)}</div>
      <div class="cc-sub">${esc(lvName(0))} ${i + 1} of ${acts().length} · ${lvPlural(1, a.scenes.length)}${beatsTxt(nb)}</div></div>
    ${blkFields(a, 0, ens.kind === 'dramatic' ? 'Anything about this act' : 'Key, tempo, the arranger, anything about this song')}
    <div class="f-sep"></div>
    <div class="cc-list">${a.scenes.length ? a.scenes.map((s, k) => `<div class="cc-item" data-goto="scene:${esc(s.id)}"><span class="cc-num">${k + 1}</span>
        <span class="t-name">${esc(s.name)}</span><span class="t-meta">${twoLv() ? `${s.measure ? `m. ${esc(s.measure)} · ` : ''}${onStageCount(measureBeat(s))} on stage` : `${s.beats.length} beat${s.beats.length === 1 ? '' : 's'}`}</span></div>`).join('')
      : `<div class="f-hint">No ${lvLower(1)}s yet.</div>`}</div>
    <div class="cc-actions">
      <button class="mi-btn mi-btn-go" data-act="blk-add1">+ ${esc(lvName(1))}</button>
      <button class="mi-btn" data-act="blk-dup" title="A copy of this ${lvLower(0)} with all its ${lvLower(1)}s${twoLv() ? '' : ' and beats'}, right after it (Ctrl+D)">Duplicate ${esc(lvName(0))}</button>
      ${blkMoveBtns(acts(), a)}
    </div>`;
}

function blkSceneCard(a, s) {
  const i = a.scenes.indexOf(s);
  setupCardEl.dataset.kind = 'scene';
  setupCardEl.dataset.id = s.id;
  setupCardEl.innerHTML = `
    <div class="cc-head"><div class="cc-title" id="ccTitle">${esc(s.name)}</div>
      <div class="cc-sub">${esc(a.name)} · ${esc(lvLower(1))} ${i + 1} of ${a.scenes.length} · ${s.beats.length} beat${s.beats.length === 1 ? '' : 's'}</div></div>
    ${blkFields(s, 1, ens.kind === 'dramatic' ? 'Where and when, who is in it, anything about this scene' : 'Counts, lyrics, anything about these measures')}
    <div class="f-sep"></div>
    <div class="cc-list">${s.beats.length ? s.beats.map((b, k) => `<div class="cc-item" data-goto="beat:${esc(b.id)}"><span class="cc-num">${k + 1}</span>
        <span class="t-name">${esc(b.name)}</span></div>`).join('')
      : '<div class="f-hint">No beats yet.</div>'}</div>
    ${ens.kind === 'dramatic' ? blkSceneRolesHtml(s) : ''}
    <div class="cc-actions">
      <button class="mi-btn mi-btn-go" data-act="blk-add2">+ Beat</button>
      <button class="mi-btn" data-act="blk-dup" title="A copy of this ${lvLower(1)} with all its beats, right after it (Ctrl+D)">Duplicate ${esc(lvName(1))}</button>
      <button class="mi-btn" data-act="blk-copy" title="Copy this ${lvLower(1)} into another ${lvLower(0)}">Copy To…</button>
      <button class="mi-btn" data-act="blk-set" title="Put this ${lvLower(1)}'s set pieces into other ${lvLower(1)}s: all of them, this ${lvLower(0)}'s, or the ones you pick">Use This Set In…</button>
      ${blkMoveBtns(a.scenes, s)}
    </div>`;
}

// Role in this scene (Dramatic, Phase 10 step 5): everyone active, their usual role as the hint;
// a role typed here is theirs in every beat of the scene (the circles show it)
function blkSceneRolesHtml(s) {
  const ov = s.roleOverrides || {};
  refreshLabels(ov);
  const list = ens.members.filter(m => m.active).sort(byPartThenName);
  const n = list.filter(m => ov[m.id]).length;
  const html = list.length ? list.map(m => `<div class="sr-row${ov[m.id] ? ' over' : ''}">${circleHtml(m, 26)}<span class="sr-nm">${esc(fullName(m) || '(no name)')}</span>
      <input class="mi-input sr-in" data-srole="${esc(m.id)}" value="${esc(ov[m.id] || '')}" placeholder="${esc(roleText(m) || 'no role')}" maxlength="60" spellcheck="false" title="Their role in every beat of this scene. Empty: their usual role"></div>`).join('')
    : '<div class="f-hint">No active members yet.</div>';
  refreshLabels();
  return `<div class="f-sep"></div>
    <div class="sr-head"><span class="mi-label">Roles in this scene</span><span class="f-hint inline">${n ? `${n} changed · ` : ''}type a role to change it for this scene only; empty = their usual role</span></div>
    <div class="sr-list">${html}</div>`;
}

// What the card's boxes and buttons act on: in Show Choir the drawing is a measure's, so its
// name, notes, Duplicate and Copy To are the measure's
function blkCardTarget() {
  const k = setupCardEl.dataset.kind, id = setupCardEl.dataset.id;
  if (k === 'beat' && twoLv()) { const x = beatById(id); if (x) return { kind: 'scene', id: x.scene.id }; }
  return { kind: k, id };
}
function blkCardNode() { const t = blkCardTarget(); return blkNode(t.kind, t.id); }

function blkCardInput(e) {
  if (e.target.dataset && e.target.dataset.srole) return;                  // Role in this scene: kept on change
  const f = e.target.dataset && e.target.dataset.b;
  if (f === 'measure') {                                                  // Show Choir: the position's measure number(s)
    const n = blkCardNode();
    if (!n) return;
    n.obj.measure = e.target.value.trim().slice(0, 12);
    markDirty();
    queueTreeRender();
    return;
  }
  const n = f && blkCardNode();
  if (!n) return;
  n.obj[f] = e.target.value;
  markDirty();
  if (f === 'name') { const t = document.getElementById('ccTitle'); if (t) t.textContent = n.obj.name; queueTreeRender(); }
}
function blkCardChange(e) {
  const mid = e.target.dataset && e.target.dataset.srole;
  if (mid) {
    const x = sceneById(setupCardEl.dataset.id), m = memberById(mid);
    if (!x || !m) return;
    const ov = x.scene.roleOverrides || (x.scene.roleOverrides = {});
    const t = e.target.value.trim().replace(/\s+/g, ' ');
    const v = t && t !== roleText(m) ? t : '';
    if (v) ov[mid] = v; else delete ov[mid];
    e.target.value = v;
    markDirty();
    // The circles show the new labels (others can change too: Be / Bev), updated in place so Tab
    // still goes on to the next box
    refreshLabels(ov);
    setupCardEl.querySelectorAll('.sr-row').forEach(row => {
      const inp = row.querySelector('[data-srole]'), mm = inp && memberById(inp.dataset.srole);
      if (!mm) return;
      row.classList.toggle('over', !!ov[mm.id]);
      const c = row.firstElementChild;
      if (c) c.outerHTML = circleHtml(mm, 26);
    });
    refreshLabels();
    const n = Object.keys(ov).filter(k => memberById(k) && memberById(k).active).length;
    const hint = setupCardEl.querySelector('.sr-head .f-hint');
    if (hint) hint.textContent = `${n ? `${n} changed · ` : ''}type a role to change it for this scene only; empty = their usual role`;
    return;
  }
  if (!e.target.dataset || e.target.dataset.b !== 'name') return;
  const n = blkCardNode();
  if (!n) return;
  n.obj.name = e.target.value.trim() || lvName(blkLevel(blkCardTarget().kind));
  e.target.value = n.obj.name;
  const t = document.getElementById('ccTitle');
  if (t) t.textContent = n.obj.name;
  renderTree();
}
function blkCardClick(e) {
  const go = e.target.closest('[data-goto]');
  if (go) { const [k, id] = go.dataset.goto.split(':'); selectNode(k, id, true); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'parts') { openParts(); return; }
  if (act.startsWith('mk-')) { mikastEnsAct(act, b.dataset.link); return; }    // mikast.js
  if (act === 'blk-add0') { blkAdd(0); return; }
  if (act === 'blk-add1') { blkAdd(1); return; }
  if (act === 'blk-add2') { blkAdd(2); return; }
  if (act === 'blk-dup') { const t = blkCardTarget(); blkDuplicate(t.kind, t.id); return; }
  if (act === 'blk-copy') { const t = blkCardTarget(); blkOpenCopy(t.kind, t.id); return; }
  if (act === 'blk-set') { blkOpenSet(); return; }
  if (act === 'blk-print') { openPrint(); return; }                     // bprint.js (Phase 13)
  if (act === 'blk-del') { blkDelete(setupCardEl.dataset.kind, setupCardEl.dataset.id); return; }
  if (act === 'up' || act === 'down') blkMove(act === 'up' ? -1 : 1);
}

function blkFocusName() {
  const inp = setupCardEl.querySelector('[data-b="name"]');
  if (inp) { inp.focus({ preventScroll: true }); inp.select(); }
}

// ── Commands ──────────────────────────────────────────────────────────
// + Act / + Scene / + Beat (level 0 / 1 / 2). A new act starts with one scene and a
// beat, a new scene with a beat; each new beat is a copy of the beat before it, so
// everyone starts where they were (Blocking Scope §4).
function blkAdd(level) {
  if (mode !== 'setups') setMode('setups');
  if (level === 2 && twoLv()) level = 1;                                  // Show Choir: + Position
  if (level === 0) {
    const cur = curAct();
    const at = cur && sel.kind !== 'ens' ? acts().indexOf(cur) + 1 : acts().length;
    const a = { id: uid(), name: nextLvName(acts(), 0, at > 0 ? acts()[at - 1] : null), notes: '', scenes: [] };
    acts().splice(at, 0, a);
    const s = { id: uid(), name: `${lvName(1)} 1`, notes: '', setPieces: [], roleOverrides: {}, measure: '', beats: [] };
    a.scenes.push(s);
    s.beats.push(newBeatFrom(beatBefore(s, 0), 'Beat 1'));
    markDirty();
    selectNode('act', a.id, true);
    blkFocusName();
    return;
  }
  if (level === 1) {
    const a = curAct();
    if (!a) { toast(`Add ${lvA(0)} ${lvLower(0)} first.`, 'err'); return; }
    const selScene = curScene();
    const at = selScene && a.scenes.includes(selScene) && sel.kind !== 'act' ? a.scenes.indexOf(selScene) + 1 : a.scenes.length;
    const prevScene = a.scenes[at - 1] || null;
    const s = { id: uid(), name: nextLvName(a.scenes, 1, prevScene), notes: '',
      setPieces: prevScene ? JSON.parse(JSON.stringify(prevScene.setPieces)) : [],     // set pieces carry on (Phase 8)
      roleOverrides: {}, measure: '', beats: [] };
    a.scenes.splice(at, 0, s);
    s.beats.push(newBeatFrom(beatBefore(s, 0), 'Beat 1'));
    markDirty();
    selectNode('scene', s.id, true);
    blkFocusName();
    return;
  }
  const s = curScene();
  if (!s) { toast(acts().length ? `Add ${lvA(1)} ${lvLower(1)} first.` : `Add ${lvA(0)} ${lvLower(0)} first.`, 'err'); return; }
  const selBeat = sel.kind === 'beat' ? beatById(sel.id) : null;
  const at = selBeat && selBeat.scene === s ? s.beats.indexOf(selBeat.beat) + 1 : s.beats.length;
  const b = newBeatFrom(beatBefore(s, at), nextLvName(s.beats, 2, s.beats[at - 1]));
  s.beats.splice(at, 0, b);
  markDirty();
  selectNode('beat', b.id, true);
}

function blkDuplicate(kind, id) {
  const n = blkNode(kind, id);
  if (!n) return;
  const name = copyName(n.list, n.obj.name);                                    // setups.js
  const c = kind === 'act' ? cloneAct(n.obj, name) : kind === 'scene' ? cloneScene(n.obj, name) : cloneBeat(n.obj, name);
  n.list.splice(n.list.indexOf(n.obj) + 1, 0, c);
  markDirty();
  selectNode(kind, c.id, true);
  if (kind !== 'beat') {
    const nb = kind === 'act' ? c.scenes.reduce((k, s) => k + s.beats.length, 0) : c.beats.length;
    if (twoLv()) { if (kind === 'act') toast(`Duplicated as “${c.name}” with ${lvPlural(1, c.scenes.length)}`, 'ok'); }
    else toast(`Duplicated as “${c.name}” with ${kind === 'act' ? lvPlural(1, c.scenes.length) + ' and ' : ''}${nb} beat${nb === 1 ? '' : 's'}`, 'ok');
  }
}

async function blkDelete(kind, id) {
  const n = blkNode(kind, id);
  if (!n) return;
  const lv = blkLevel(kind);
  let detail = '';
  if (kind === 'act') {
    const nb = n.obj.scenes.reduce((k, s) => k + s.beats.length, 0);
    if (n.obj.scenes.length) detail = `Its ${lvPlural(1, n.obj.scenes.length)}${twoLv() ? '' : ` and ${nb} beat${nb === 1 ? '' : 's'}`} go with it.`;
  } else if (kind === 'scene') {
    if (n.obj.beats.length && !twoLv()) detail = `Its ${n.obj.beats.length} beat${n.obj.beats.length === 1 ? ' goes' : 's go'} with it.`;
  }
  const where = n.parent ? ` from ${n.parent.name}` : '';
  const ok = await ask(`Delete ${lvLower(lv)} “${n.obj.name}”${where}?`, detail, [
    { label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const i = n.list.indexOf(n.obj);
  if (i < 0) return;
  n.list.splice(i, 1);
  markDirty();
  const next = n.list[i] || n.list[i - 1];
  if (next) selectNode(kind, next.id);
  else if (n.parent) selectNode(BLK_KINDS[lv - 1], n.parent.id);
  else selectNode('ens', null);
}

function blkMove(dir) {
  const n = blkNode(sel.kind, sel.id);
  if (!n) return;
  const i = n.list.indexOf(n.obj), j = i + dir;
  if (j < 0 || j >= n.list.length) return;
  [n.list[i], n.list[j]] = [n.list[j], n.list[i]];
  markDirty();
  renderTree();
  renderSetupCard();
}

// Tree order for ↑ / ↓: settings, then each act, its scenes and their beats (unfolded only)
function blkTreeOrder() {
  const out = [{ kind: 'ens', id: null }];
  acts().forEach(a => {
    out.push({ kind: 'act', id: a.id });
    if (collapsed.has(a.id)) return;
    a.scenes.forEach(s => {
      out.push({ kind: 'scene', id: s.id });
      if (!collapsed.has(s.id) && !twoLv()) s.beats.forEach(b => out.push({ kind: 'beat', id: b.id }));
    });
  });
  const sp = ens.kind === 'showchoir' ? seatPerf(false) : null;
  if (sp && !collapsed.has(sp.id)) sp.setups.forEach(s => out.push({ kind: 'setup', id: s.id }));
  return out;
}

// ── Copy To: a scene into another act, a beat into another scene ──────
const blkDlgOverlay = document.getElementById('blkDlgOverlay');
const blkDlgBody = document.getElementById('blkDlgBody');
let bdlg = null;          // { kind: 'scene'|'beat', id, target }
function blkDlgOpen() { return blkDlgOverlay.classList.contains('open'); }
function blkCloseDlg() { blkDlgOverlay.classList.remove('open'); bdlg = null; }

function blkOpenCopy(kind, id) {
  const n = blkNode(kind, id);
  if (!n || (kind !== 'scene' && kind !== 'beat')) return;
  let opts;
  if (kind === 'scene') opts = acts().map(a => ({ id: a.id, text: a.name + (a === n.parent ? ' (this one)' : '') }));
  else opts = acts().flatMap(a => a.scenes.map(s => ({ id: s.id, text: `${a.name} › ${s.name}${s === n.parent ? ' (this one)' : ''}` })));
  const first = opts.find(o => o.id !== n.parent.id) || opts[0];
  bdlg = { kind, id, target: first.id, opts };
  const into = kind === 'scene' ? lvName(0) : lvName(1);
  blkDlgBody.innerHTML = `
    <div class="modal-title">Copy “${esc(n.obj.name)}” To</div>
    <div class="modal-sub">A copy goes at the end of the ${esc(into.toLowerCase())} you choose${kind === 'scene' && !twoLv() ? ', with all its beats' : ''}, with where everyone stands.</div>
    <div class="pr-row" style="margin-top:12px"><span class="mi-label">${esc(into)}</span>
      <select class="mi-select" id="bdTarget">${opts.map(o => `<option value="${esc(o.id)}"${o.id === bdlg.target ? ' selected' : ''}>${esc(o.text)}</option>`).join('')}</select></div>
    <div class="modal-btns"><button class="mi-btn" id="bdCancel">Cancel</button><button class="mi-btn mi-btn-go" id="bdOk" style="padding:9px 18px">Copy</button></div>`;
  blkDlgOverlay.classList.add('open');
}
blkDlgBody.addEventListener('change', e => { if (bdlg && e.target.id === 'bdTarget') bdlg.target = e.target.value; });
blkDlgBody.addEventListener('click', e => {
  if (!bdlg) return;
  if (e.target.id === 'bdCancel') { blkCloseDlg(); return; }
  if (e.target.id === 'bdOk') blkFinishCopy();
});
function blkFinishCopy() {
  if (bdlg && bdlg.kind === 'set') { blkFinishSet(); return; }
  const n = blkNode(bdlg.kind, bdlg.id);
  if (!n) { blkCloseDlg(); return; }
  let c, where;
  if (bdlg.kind === 'scene') {
    const a = actById(bdlg.target);
    if (!a) { blkCloseDlg(); return; }
    c = cloneScene(n.obj, a.scenes.some(s => s.name.toLowerCase() === n.obj.name.toLowerCase()) ? copyName(a.scenes, n.obj.name) : n.obj.name);
    a.scenes.push(c);
    where = a.name;
  } else {
    const x = sceneById(bdlg.target);
    if (!x) { blkCloseDlg(); return; }
    c = cloneBeat(n.obj, x.scene.beats.some(b => b.name.toLowerCase() === n.obj.name.toLowerCase()) ? copyName(x.scene.beats, n.obj.name) : n.obj.name);
    x.scene.beats.push(c);
    where = `${x.act.name} › ${x.scene.name}`;
  }
  markDirty();
  blkCloseDlg();
  renderTree();
  toast(`Copied to ${where} as “${c.name}”`, 'ok');
}

// ── Use This Set In… (Mike, 2026-11-02) ───────────────────────────────
// A scene's set pieces (scene.setPieces, shared by its beats) copied into other scenes: every
// one, the rest of this act, the scenes after this one, or the ones ticked. Replace their set, or
// add these pieces to it. (Copy To copies a beat or scene, not the set.)
function blkSetSource() {
  const k = setupCardEl.dataset.kind, id = setupCardEl.dataset.id;
  if (k === 'scene') return sceneById(id);
  if (k === 'beat') { const x = beatById(id); return x ? { act: x.act, scene: x.scene } : null; }
  return null;
}
function blkOpenSet() {
  const src = blkSetSource();
  if (!src) return;
  const all = acts().flatMap(a => a.scenes.map(s => ({ a, s }))).filter(o => o.s !== src.scene);
  if (!all.length) { toast(`There is no other ${lvLower(1)} yet.`, 'err'); return; }
  bdlg = { kind: 'set', src, mode: 'replace', picked: new Set(all.map(o => o.s.id)) };
  blkRenderSet();
  blkDlgOverlay.classList.add('open');
}
function blkRenderSet() {
  const { src } = bdlg;
  const n = src.scene.setPieces.length, L1 = lvLower(1);
  const list = acts().map(a => {
    const rows = a.scenes.filter(s => s !== src.scene).map(s => `<label class="f-check bd-set-row"><input type="checkbox" data-bdset="${esc(s.id)}"${bdlg.picked.has(s.id) ? ' checked' : ''}>
      ${esc(s.name)} <span class="f-hint inline">${s.setPieces.length ? `${s.setPieces.length} piece${s.setPieces.length === 1 ? '' : 's'} now` : 'no set yet'}</span></label>`).join('');
    return rows ? `<div class="bd-set-act">${esc(a.name)}</div>${rows}` : '';
  }).join('');
  const picked = [...bdlg.picked].map(sceneById).filter(Boolean);
  const own = picked.filter(x => x.scene.setPieces.length).length;
  blkDlgBody.innerHTML = `
    <div class="modal-title">Use This Set In…</div>
    <div class="modal-sub">${esc(src.act.name)} › ${esc(src.scene.name)}: ${n ? `${n} set piece${n === 1 ? '' : 's'}` : 'no set pieces (Replace clears the others)'}</div>
    <div class="bd-set-quick"><span class="mi-label">Pick</span>
      <button class="mi-btn" data-bdq="all">All</button><button class="mi-btn" data-bdq="act">This ${esc(lvName(0))}</button>
      <button class="mi-btn" data-bdq="after">After This One</button><button class="mi-btn" data-bdq="none">None</button></div>
    <div class="bd-set-list mi-scroll">${list}</div>
    <div class="bd-set-mode">
      <label class="f-check"><input type="radio" name="bdMode" value="replace"${bdlg.mode === 'replace' ? ' checked' : ''}> Replace their set with this one</label>
      <label class="f-check"><input type="radio" name="bdMode" value="add"${bdlg.mode === 'add' ? ' checked' : ''}> Add these pieces to their set</label></div>
    <div class="f-hint">${picked.length} ${L1}${picked.length === 1 ? '' : 's'} picked${bdlg.mode === 'replace' && own ? ` · <span class="warn">${own} of them ${own === 1 ? 'has' : 'have'} set pieces now, which are replaced</span>` : ''}. Undo (Ctrl+Z) doesn't reach other ${L1}s.</div>
    <div class="modal-btns"><button class="mi-btn" id="bdCancel">Cancel</button><button class="mi-btn mi-btn-go" id="bdOk" style="padding:9px 18px"${picked.length ? '' : ' disabled'}>Use This Set</button></div>`;
}
blkDlgBody.addEventListener('change', e => {
  if (!bdlg || bdlg.kind !== 'set') return;
  const id = e.target.dataset && e.target.dataset.bdset;
  if (id) { e.target.checked ? bdlg.picked.add(id) : bdlg.picked.delete(id); blkRenderSet(); return; }
  if (e.target.name === 'bdMode') { bdlg.mode = e.target.value; blkRenderSet(); }
});
blkDlgBody.addEventListener('click', e => {
  if (!bdlg || bdlg.kind !== 'set') return;
  const q = e.target.closest('[data-bdq]');
  if (!q) return;
  const { src } = bdlg, k = q.dataset.bdq;
  const flat = acts().flatMap(a => a.scenes.map(s => ({ a, s })));
  const at = flat.findIndex(o => o.s === src.scene);
  const pick = flat.filter((o, i) => o.s !== src.scene && (k === 'all' || (k === 'act' && o.a === src.act) || (k === 'after' && i > at)));
  bdlg.picked = new Set(pick.map(o => o.s.id));
  blkRenderSet();
});
function blkFinishSet() {
  const { src, mode } = bdlg;
  const targets = [...bdlg.picked].map(sceneById).filter(Boolean).map(x => x.scene).filter(s => s !== src.scene);
  if (!targets.length) return;
  const copy = () => normalizeSetPieces(JSON.parse(JSON.stringify(src.scene.setPieces))).map(m => Object.assign(m, { id: uid() }));
  targets.forEach(s => { s.setPieces = mode === 'add' ? s.setPieces.concat(copy()) : copy(); });
  markDirty();
  blkCloseDlg();
  renderTree();
  if (typeof cvRedraw === 'function') cvRedraw();
  toast(`${mode === 'add' ? 'Added to' : 'Set used in'} ${targets.length} ${lvLower(1)}${targets.length === 1 ? '' : 's'}`, 'ok');
}

// ── Keys (from setupsKeydown, when isBlocking()) ──────────────────────
function blkKeydown(e, ctrl) {
  if (platKeydown(e)) return true;                                     // platforms.js: the Platforms window
  if (nlKeydown(e)) return true;                                       // floor.js: the Number Line window
  if (blkDlgOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); blkCloseDlg(); }
    else if (e.key === 'Enter' && e.target.tagName !== 'SELECT' && e.target.tagName !== 'BUTTON') { e.preventDefault(); blkFinishCopy(); }
    return true;
  }
  if (canvasKeydown(e, ctrl)) return true;                             // canvas.js: undo, and the selected circle or set piece
  const k = e.key.toLowerCase();
  if (ctrl && e.shiftKey && k === 'p') { e.preventDefault(); blkAdd(0); return true; }
  if (ctrl && e.shiftKey && k === 'm') { e.preventDefault(); blkAdd(1); return true; }
  if (ctrl && e.shiftKey && k === 'n') { e.preventDefault(); blkAdd(2); return true; }
  if (ctrl && !e.shiftKey && k === 'd') {
    e.preventDefault();
    if (BLK_KINDS.includes(sel.kind)) blkDuplicate(sel.kind, sel.id);
    else if (sel.kind === 'setup') duplicateSetup(sel.id);                                      // a seating chart
    return true;
  }
  if (isField(e.target) || ctrl) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const order = blkTreeOrder();
    let i = order.findIndex(n => n.kind === sel.kind && (n.id || null) === (sel.id || null));
    i = Math.max(0, Math.min(order.length - 1, (i < 0 ? 0 : i) + (e.key === 'ArrowDown' ? 1 : -1)));
    selectNode(order[i].kind, order[i].id, true);
    return true;
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    // Fold / unfold the selected act or scene
    if (sel.kind !== 'act' && (sel.kind !== 'scene' || twoLv())) return false;
    e.preventDefault();
    if (e.key === 'ArrowLeft') collapsed.add(sel.id); else collapsed.delete(sel.id);
    renderTree();
    return true;
  }
  return false;
}

document.getElementById('btnAddMid').addEventListener('click', () => blkAdd(1));
