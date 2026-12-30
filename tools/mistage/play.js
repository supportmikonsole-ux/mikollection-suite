'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: Play (Phase 11, MiStage_Blocking_Scope.md §8)
   - A play bar on every beat (Dramatic) or position (Show Choir):
     ⏮ ▶/❚❚ ⏭, a slider across the beats, how far it plays (Scene / Act /
     Show, or Song / Show), and the Hold and Move times.
   - Play starts at the beat showing (Mike, 2026-10-25) and runs to the end
     of the chosen range: a move to the next beat, a hold, the next move…
   - Everyone moves in a straight line at the same time over the Move time
     (floor.js flAnimate), wings included. Set pieces switch at the start of
     a move into a new scene. Hold defaults to 6 s (Mike, 2026-10-25), Move to
     2 s; both are the file's (`ens.playback`), separate from the Transition
     chooser (Mike: different).
   - It plays by stepping the selection, so the tree follows along. Any
     click on the drawing, a key, or going somewhere else stops it.
   Loaded after floor.js.
   ════════════════════════════════════════════════════════════════════ */

const PB_HOLDS = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20];
const PB_MOVES = [0.5, 1, 1.5, 2, 3, 4, 5];
function normalizePlayback(raw, kind) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const ranges = kind === 'showchoir' ? ['song', 'show'] : ['scene', 'act', 'show'];
  return {
    hold: PB_HOLDS.includes(+r.hold) ? +r.hold : 6,
    move: PB_MOVES.includes(+r.move) ? +r.move : 2,
    range: ranges.includes(r.range) ? r.range : ranges[0]
  };
}
function pbSet() {
  if (!ens.playback || !PB_HOLDS.includes(ens.playback.hold)) ens.playback = normalizePlayback(ens.playback, ens.kind);
  return ens.playback;
}

// The beats it plays through, in order: [{ act, scene, beat }]; Show Choir: one per position
function pbSeq(range, x) {
  const two = twoLv();
  const fromScenes = (a, list) => list.map(sc => ({ act: a, scene: sc, beat: two ? measureBeat(sc) : null }))
    .flatMap(o => two ? (o.beat ? [o] : []) : o.scene.beats.map(b => ({ act: o.act, scene: o.scene, beat: b })));
  if (range === 'show') return acts().flatMap(a => fromScenes(a, a.scenes));
  if (range === 'act' || range === 'song') return fromScenes(x.act, x.act.scenes);
  return fromScenes(x.act, [x.scene]);
}
function pbHere() {
  const s = flCur();
  return s ? beatById(s.id) : null;
}

// One move's length, taken by the next drawing of a beat (floor.js flRenderBeat)
let pbMoveOnce = null;
function pbTakeMove() { const v = pbMoveOnce; pbMoveOnce = null; return v; }

let pb = null;            // while playing: { timer, at: beat id }
function pbPlaying() { return !!pb; }
function pbStop() {
  if (!pb) return;
  clearTimeout(pb.timer);
  pb = null;
  pbRefreshBar();
}
// Show beat k of the sequence, moving there over `secs` (0 = at once)
function pbGo(o, secs) {
  pbMoveOnce = secs;
  if (twoLv()) selectNode('scene', o.scene.id, true); else selectNode('beat', o.beat.id, true);
  pbMoveOnce = null;
}
function pbStep(dir) {
  const x = pbHere();
  if (!x) return;
  const seq = pbSeq(pbSet().range, x), i = seq.findIndex(o => o.beat.id === x.beat.id);
  const k = i + dir;
  if (k < 0 || k >= seq.length) return;
  pbGo(seq[k], pbSet().move);
}
function pbPlay() {
  const x = pbHere();
  if (!x) return;
  const P = pbSet();
  let seq = pbSeq(P.range, x), i = seq.findIndex(o => o.beat.id === x.beat.id);
  if (seq.length < 2) { toast(`Only one ${twoLv() ? 'position' : 'beat'} to play. Choose a longer range, or add another.`); return; }
  if (i >= seq.length - 1) { pbGo(seq[0], 0); i = 0; }              // at the end: from the start of the range
  pb = { timer: 0, at: seq[i].beat.id };
  const next = () => {
    if (!pb) return;
    const here = pbHere();
    if (!here || here.beat.id !== pb.at) { pbStop(); return; }      // went somewhere else
    const cur = pbSeq(P.range, here), j = cur.findIndex(o => o.beat.id === here.beat.id);
    if (j < 0 || j >= cur.length - 1) { pbStop(); return; }
    pb.at = cur[j + 1].beat.id;
    pbGo(cur[j + 1], P.move);
    const last = j + 1 >= cur.length - 1;
    pb.timer = setTimeout(last ? pbStop : next, (P.move + (last ? 0 : P.hold)) * 1000);
  };
  pbRefreshBar();
  next();                                                             // the first move starts at once
}
function pbToggle() { if (pb) pbStop(); else pbPlay(); }

// ── The bar (in the beat's drawing, bottom right) ─────────────────────
function pbBarHtml(x) {
  const P = pbSet();
  const seq = pbSeq(P.range, x), i = Math.max(0, seq.findIndex(o => o.beat.id === x.beat.id));
  const two = twoLv(), w = two ? 'position' : 'beat';
  const ranges = two ? [['song', 'Song'], ['show', 'Whole show']] : [['scene', lvName(1)], ['act', lvName(0)], ['show', 'Whole show']];
  const sel = (key, list, v, fmt) => `<select class="mi-select" data-pb="${key}">${list.map(o => { const [val, lab] = Array.isArray(o) ? o : [o, fmt(o)]; return `<option value="${val}"${String(val) === String(v) ? ' selected' : ''}>${esc(lab)}</option>`; }).join('')}</select>`;
  return `<div class="cv-float cv-br fl-play" id="flPlay">
    <button class="mi-btn" data-pb="prev" title="Back one ${w}"${i === 0 ? ' disabled' : ''}>⏮</button>
    <button class="mi-btn pb-play${pb ? ' on' : ''}" data-pb="play" title="${pb ? 'Pause' : `Play from this ${w}`} (tap Space)">${pb ? '❚❚' : '▶'}</button>
    <button class="mi-btn" data-pb="next" title="On one ${w}"${i >= seq.length - 1 ? ' disabled' : ''}>⏭</button>
    <input type="range" class="pb-seek" data-pb="seek" min="0" max="${Math.max(0, seq.length - 1)}" step="1" value="${i}" title="Go to a ${w}"${seq.length < 2 ? ' disabled' : ''}>
    <span class="pb-at">${i + 1} / ${seq.length}</span>
    ${sel('range', ranges, P.range)}
    <label class="pb-l" title="How long each ${w} stays still">Hold ${sel('hold', PB_HOLDS, P.hold, v => v + ' s')}</label>
    <label class="pb-l" title="How long each move takes">Move ${sel('move', PB_MOVES, P.move, v => v + ' s')}</label>
    <button class="mi-btn" data-pb="video" title="Make a video of this (MP4)">Video…</button>
  </div>`;
}
function pbRefreshBar() {
  const bar = document.getElementById('flPlay'), x = pbHere();
  if (!bar || !x) return;
  bar.outerHTML = pbBarHtml(x);
}
setupCardEl.addEventListener('click', e => {
  const b = e.target.closest('button[data-pb]');
  if (!b || b.disabled) return;
  const k = b.dataset.pb;
  if (k === 'play') { pbToggle(); return; }
  pbStop();
  if (k === 'prev') pbStep(-1);
  else if (k === 'next') pbStep(1);
});
// Scrubbing: while the slider is dragged only the drawing, the list beside it and the tree change,
// so the slider itself stays under the mouse (Mike, 2026-10-25: rebuilding the card dropped the
// drag). Letting go draws the whole card for the beat reached.
let pbScrub = null;       // { seq } while the slider is being moved
setupCardEl.addEventListener('input', e => {
  if (!e.target.dataset || e.target.dataset.pb !== 'seek') return;
  pbStop();
  if (!pbScrub) { const x = pbHere(); if (!x) return; pbScrub = { seq: pbSeq(pbSet().range, x) }; }
  const seq = pbScrub.seq, k = +e.target.value, o = seq[k];
  if (!o || setupCardEl.dataset.id === o.beat.id) return;
  if (cvView && cvView.floor && (cvView.view === 'singers' || cvView.view === 'director')) o.beat.view = cvView.view;   // the view sticks
  sel = twoLv() ? { kind: 'scene', id: o.scene.id } : { kind: 'beat', id: o.beat.id };
  setupCardEl.dataset.id = o.beat.id;
  cvView.setupId = o.beat.id;                                         // same zoom, no transition
  cvSel = null;
  cvRender(o.beat);
  renderTree();
  const at = document.querySelector('#flPlay .pb-at');
  if (at) at.textContent = `${k + 1} / ${seq.length}`;
  const pv = document.querySelector('#flPlay [data-pb="prev"]'), nx = document.querySelector('#flPlay [data-pb="next"]');
  if (pv) pv.disabled = k === 0;
  if (nx) nx.disabled = k >= seq.length - 1;
});
function pbScrubEnd() {
  if (!pbScrub) return;
  const seq = pbScrub.seq, s = document.querySelector('#flPlay .pb-seek');
  pbScrub = null;
  const o = s && seq[+s.value];
  if (o) pbGo(o, 0);                                                  // the whole card: name, notes, tools
  const s2 = document.querySelector('#flPlay .pb-seek');
  if (s2) s2.focus({ preventScroll: true });
}
setupCardEl.addEventListener('change', e => {
  const k = e.target.dataset && e.target.dataset.pb;
  if (k === 'seek') { pbScrubEnd(); return; }
  if (!k) return;
  const P = pbSet();
  if (k === 'hold') P.hold = PB_HOLDS.includes(+e.target.value) ? +e.target.value : 6;
  else if (k === 'move') P.move = PB_MOVES.includes(+e.target.value) ? +e.target.value : 2;
  else if (k === 'range') P.range = normalizePlayback({ range: e.target.value }, ens.kind).range;
  markDirty();
  if (k === 'range') { pbStop(); pbRefreshBar(); }
  e.target.blur();
});
// A press on the drawing or the list stops it (so a circle can be moved)
setupCardEl.addEventListener('pointerdown', e => { if (pb && !e.target.closest('#flPlay') && e.target.closest('#cv, .cv-tray-box')) pbStop(); }, true);
// Any key but Space stops it (canvas.js taps Space to play / pause)
window.addEventListener('keydown', e => { if (pb && e.code !== 'Space') pbStop(); }, true);

if (typeof module !== 'undefined' && module.exports) module.exports = { normalizePlayback, PB_HOLDS, PB_MOVES };
