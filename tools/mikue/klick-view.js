'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKue: Klick View (MiKlick)
   Draws the running Klick cue sent by the main window. Its clock is the
   main window's audio clock: `zeroEpoch` is the wall-clock time (ms) at
   which the timeline's position 0 is heard, re-sent every second, so the
   view stays on the click even over a long song.
   ════════════════════════════════════════════════════════════════════ */

(() => {

const T = window.MiKlickTime;
const bridge = window.miklick;
const $ = id => document.getElementById(id);

let st = { running: false };
let tl = null;
let tlKey = '';
let track = null;
let songPeaks = null;           // { key, peaks } for a marked song (Audio cue) playing               // { zero, startPos, duration, mutes, rate, peaks, name }
let drag = null;                // { x0, p0, p } while dragging the strip
let lastBar = null;              // shown after a stop

// The screen shows a frame a little after it's drawn; drawing this far
// ahead puts a beat on screen as its click is heard.
const VISUAL_LEAD_MS = 20;
function setState(text, kind) {
  const el = $('kvState');
  el.textContent = text;
  el.className = 'kv-state ' + kind;
}

function epochNow() { return performance.timeOrigin + performance.now() + VISUAL_LEAD_MS; }
function viewNow() { return performance.now() + VISUAL_LEAD_MS; }
function pos() {
  if (drag) return drag.p;
  if (st.running && st.waiting != null) return st.waiting;   // waiting for the click device at GO (2026-12-18)
  if (st.running && st.held) return st.held.pos;          // holding: the timeline stands still
  if (!st.running) return 0;
  // zeroLocal: position 0 on this window's own clock (2026-12-12)
  return (st.zeroLocal != null ? viewNow() - st.zeroLocal : epochNow() - st.zeroEpoch) / 1000;
}

bridge.onState(s => {
  if (s && s.kind === 'pads') { padsState(s); return; }   // the Pads panel's own message (2026-12-07)
  st = s || { running: false };
  const recv = performance.now();
  if (st.running && Number.isFinite(st.zeroInMs)) st.zeroLocal = recv + st.zeroInMs;
  if (st.song) st.song.recvLocal = recv;
  if (st.running && st.track) {
    const keep = track && track.key === st.track.key ? track.peaks : null;
    track = Object.assign({}, st.track, { peaks: st.track.peaks || keep });
  } else if (st.running) track = null;
  if (st.running) {
    const key = JSON.stringify(st.klick);
    if (key !== tlKey) { tlKey = key; tl = new T.Timeline(st.klick); }
    $('kvCue').textContent = `${st.cue.number ? st.cue.number + '  ' : ''}${st.cue.name}`;
    if (st.waiting != null) setState('Starting', 'ready');
    else if (st.held) setState('Holding', 'ready');
    else setState(st.visualOnly ? 'Playing · visual only' : 'Playing', 'playing');
    $('kvMeta').textContent = `${T.tempoText(st.klick)} · ${st.klick.num}/${st.klick.den}`;
  } else if (st.midi) {
    // A MIDI song (2026-12-12): played live, no click
    lastBar = null;
    $('kvCue').textContent = `${st.midi.cue.number ? st.midi.cue.number + '  ' : ''}${st.midi.cue.name}`;
    setState('Playing · no click', 'playing');
    $('kvMeta').textContent = '';
  } else if (st.song) {
    // A marked song (Audio cue) is playing: no click, show its time left
    const keep = songPeaks && songPeaks.key === st.song.key ? songPeaks.peaks : null;
    songPeaks = { key: st.song.key, peaks: st.song.peaks || keep };
    $('kvCue').textContent = `${st.song.cue.number ? st.song.cue.number + '  ' : ''}${st.song.cue.name}`;
    setState('Playing · no click', 'playing');
    $('kvMeta').textContent = '';
  } else {
    const sc = st.stopped && st.stopped.cue;
    const cn = (q) => `${q.number ? q.number + '  ' : ''}${q.name}`;
    $('kvCue').textContent = sc ? cn(sc) : st.next ? cn(st.next) : lastBar ? '' : 'No Klick cue running';
    if (sc) setState('Stopped', 'stopped');
    else if (st.next) setState('Ready', 'ready');
    else setState(lastBar ? 'Stopped' : '', 'stopped');
  }
  const nx = st.next;
  $('kvNextName').textContent = nx ? `${nx.number ? nx.number + '  ' : ''}${nx.name}` : 'No more songs';
  $('kvNextLine').classList.toggle('none', !nx);
  $('kvNextSong').disabled = !nx;
  // ◀ Cue / Cue ▶ (2026-12-18)
  const nav = st.cueNav || {};
  $('kvCuePrev').disabled = !nav.prev;
  $('kvCueNext').disabled = !nav.next;
  fitNextLine(nav.titles);
  const busy = st.running || !!st.song || !!st.midi;
  $('kvNextSong').firstChild.textContent = busy ? 'Next Song ' : 'Start Song ';
  $('kvNextLine').querySelector('.kv-next-k').textContent = busy ? 'Next' : 'Ready';
  $('kvNextSong').title = nx ? `${busy ? 'Stop this song and start' : 'Start'} ${nx.number ? nx.number + ' ' : ''}${nx.name}` : 'No more songs in the list';
  document.body.classList.toggle('song', !st.running && (!!st.song || !!st.midi));
  document.body.classList.toggle('midisong', !st.running && !st.song && !!st.midi);
  document.body.classList.toggle('has-patches', !!(st.running && Array.isArray(st.patches) && st.patches.length));
  document.body.classList.toggle('visual', !!(st.running && st.visualOnly));
  $('kvVisual').classList.toggle('on', !!(st.running && st.visualOnly));
  document.body.classList.toggle('idle', !st.running && !lastBar);
  document.body.classList.toggle('stopped', !st.running && !!lastBar);
  document.body.classList.toggle('rehearse', !st.running && !!st.stopped);
  const rs = $('kvRestart');
  rs.lastChild.textContent = !st.running && st.stopped && st.stopped.cursor != null ? ` Play from m ${st.stopped.cursor}` : ' Restart';
  rs.title = !st.running && st.stopped
    ? (st.stopped.cursor != null ? `Play ${st.stopped.cue.name} from measure ${st.stopped.cursor} (count-in first)` : `Play ${st.stopped.cue.name} again from the top`)
    : 'Back to the start of the count-in (Home)';
  hudKey = '';
});

// ── Next line width (2026-12-18) ──────────────────────────────────────
// Fixed to the show's longest cue title (capped by the CSS max-width), so
// ◀ Cue doesn't move as the titles change
let nextFit = { key: '', titles: [] };
function fitNextLine(titles, force) {
  const list = Array.isArray(titles) ? titles : [];
  const key = JSON.stringify(list);
  if (key === nextFit.key && !force) return;
  nextFit = { key, titles: list };
  const name = $('kvNextName');
  const cx = document.createElement('canvas').getContext('2d');
  const fontOf = el => { const cs = getComputedStyle(el); return `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; };
  cx.font = fontOf(name);
  let w = 0;
  for (const t of list.concat(['No more songs'])) w = Math.max(w, cx.measureText(t).width);
  $('kvNextLine').style.width = Math.ceil(w + 6) + 'px';
}
// Measured again once the UI font has loaded
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitNextLine(nextFit.titles, true));

// ── Measure number + beat boxes ───────────────────────────────────────
let hudKey = '';
function updateHud(loc) {
  const running = st.running;
  const bar = running && loc ? loc.bar : lastBar;
  const beat = running && loc && !loc.before ? loc.beat : -1;
  const sp = !running && st.stopped ? st.stopped : null;
  const held = running && st.held;
  const key = (bar ? `${running}|${bar.i}|${beat}|${bar.shape.beats.length}` : `none|${running}`) + (sp ? `|${sp.cursor}|${sp.stoppedAt}` : '') + (held ? '|held' : '');
  if (key === hudKey) return;
  hudKey = key;

  const numEl = $('kvNum'), lblEl = $('kvLabel'), beatsEl = $('kvBeats');
  if (!bar) {
    numEl.textContent = '–';
    lblEl.textContent = 'Waiting for GO';
    document.body.classList.remove('count');
    beatsEl.innerHTML = '<span>1</span><span>2</span><span>3</span><span>4</span>';
    return;
  }
  numEl.textContent = sp ? String(sp.cursor ?? sp.stoppedAt) : bar.countIn ? String(bar.countNo) : String(bar.number);
  lblEl.textContent = sp ? (sp.cursor != null ? 'Restart plays from here' : 'Stopped · Restart plays from the top')
    : !running ? 'Stopped'
    : held ? 'Hold · GO or pedal to go on'
    : bar.countIn ? `Count-in · ${bar.countNo} of ${tl.k.countIn}` : 'Measure';
  document.body.classList.toggle('count', running && bar.countIn);
  document.body.classList.toggle('held', !!held);
  // Tempo and meter of this measure (they can change partway through)
  if (running) $('kvMeta').textContent = `${T.tempoText(bar.shape)} · ${bar.shape.num}/${bar.shape.den}`;

  const n = bar.shape.beats.length;
  if (beatsEl.children.length !== n) {
    beatsEl.innerHTML = Array.from({ length: n }, (_, i) => `<span>${i + 1}</span>`).join('');
  }
  [...beatsEl.children].forEach((el, i) => {
    el.classList.toggle('on', i === beat);
    el.classList.toggle('one', i === 0);
  });
}

// ── Patch changes (MIDI out) ──────────────────────────────────────────
// st.patches: [{ t, bar, beat, and, text }] in timeline order, from the main
// window (the At GO rows first, at time 0, with label 'At GO'). Shows the
// next one; for 2.5 s after one is sent, that one, lit. Stopped or ready:
// st.ready = { label, text }, what GO / Restart will send.
const PATCH_SHOW_SEC = 2.5;
let patchKey = '';
function updatePatch(p) {
  const el = $('kvPatch');
  const list = (st.running && Array.isArray(st.patches)) ? st.patches : [];
  if (!st.running && st.midi) {
    const t = st.midi.text || '';
    const key = 'midi|' + t;
    if (key === patchKey) return;
    patchKey = key;
    el.className = 'kv-patch ' + (t ? 'next' : 'off');
    $('kvPatchK').textContent = 'Patches sent';
    $('kvPatchAt').textContent = '';
    $('kvPatchV').textContent = t;
    return;
  }
  if (!st.running) {
    const r = st.ready;
    const key = r ? 'ready|' + r.label + '|' + r.text : 'off';
    if (key === patchKey) return;
    patchKey = key;
    el.className = 'kv-patch ' + (r ? 'next' : 'off');
    $('kvPatchK').textContent = 'Patch on GO';
    $('kvPatchAt').textContent = r && r.label !== 'At GO' ? r.label : '';   // 'From m 12' when Restart plays from a measure
    $('kvPatchV').textContent = r ? r.text : '';
    return;
  }
  let cur = null, next = null;
  for (const e of list) { if (e.t <= p + 1e-4) cur = e; else { next = e; break; } }
  let shown = null, kind = 'off';
  if (list.length) {
    if (cur && p - cur.t < PATCH_SHOW_SEC) { shown = cur; kind = 'now'; }
    else if (next) { shown = next; kind = 'next'; }
    else kind = 'done';
  }
  const key = kind + (shown ? '|' + shown.t + '|' + shown.text : '');
  if (key === patchKey) return;
  patchKey = key;
  el.className = 'kv-patch ' + kind;
  $('kvPatchK').textContent = kind === 'now' ? 'Patch change' : 'Next patch';
  $('kvPatchAt').textContent = !shown ? '' : shown.bar == null ? (shown.label || 'At GO') : `m ${shown.bar} · ${shown.beat}${shown.and ? '&' : ''}`;
  $('kvPatchV').textContent = shown ? shown.text : '';
}

// ── Strip ─────────────────────────────────────────────────────────────
const cv = $('kvCanvas'), g = cv.getContext('2d'), strip = $('kvStrip');
let W = 0, H = 0, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = strip.clientWidth; H = strip.clientHeight;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
}
window.addEventListener('resize', resize);

// Read from body: Dim (body.dim) changes these colors there
const css = n => getComputedStyle(document.body).getPropertyValue(n).trim();
const C = {};
function colors() {
  if (C.text) return;
  Object.assign(C, {
    text: css('--mi-text') || '#f0e8d0', dim: css('--mi-text-dim') || '#c0b090',
    muted: css('--mi-text-muted') || '#8a8070', gold: css('--mi-gold-bright') || '#d4a84b',
    ivory: css('--kv-ivory') || '#e6dcc0',
    rule: '#2c2b27'
  });
}

function drawStrip(p) {
  colors();
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  g.clearRect(0, 0, W, H);
  if (!tl || (!st.running && !lastBar)) return;

  const ref = tl.bar(0);
  const pps = Math.max(40, (W * 0.72) / (2.1 * ref.len));   // about two measures ahead
  const head = Math.round(W * 0.28);
  const xOf = t => head + (t - p) * pps;
  const t1 = p - head / pps, t2 = p + (W - head) / pps;
  const top = 34, mid = top + (H - top) / 2, amp = (H - top) / 2 - 8;

  // Linked track: waveform behind the beat lines, mute ranges shaded
  if (track) {
    for (const [a, b] of track.mutes || []) {
      if (b < t1 || a > t2) continue;
      const xa = Math.max(0, xOf(a)), xb = Math.min(W, xOf(b));
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(xa, top, xb - xa, H - top);
      g.fillStyle = C.muted; g.font = '700 13px "Barlow Condensed", sans-serif';
      if (xb - xa > 60) g.fillText('TRACK MUTED', Math.max(xa, 0) + 8, H - 12);
    }
    if (track.peaks) {
      const step = 2, pk = track.peaks, rate = track.rate;
      for (let x = 0; x < W; x += step) {
        const pp = p + (x - head) / pps;
        if (pp < track.startPos) continue;
        const ft = pp - track.zero;
        if (ft < 0 || ft >= track.duration) continue;
        const i0 = Math.floor(ft * rate), i1 = Math.max(i0 + 1, Math.floor((ft + step / pps) * rate));
        let m = 0;
        for (let i = i0; i < i1 && i < pk.length; i++) if (pk[i] > m) m = pk[i];
        const h = Math.sqrt(m) * amp;
        if (h < 0.5) continue;
        const muted = (track.mutes || []).some(([a, b]) => pp >= a && pp < b);
        g.fillStyle = muted ? 'rgba(90,96,92,0.35)' : (pp < p ? 'rgba(70,92,84,0.55)' : 'rgba(96,132,118,0.75)');
        g.fillRect(x, mid - h, step - 0.5, h * 2);
      }
    }
  }

  const first = tl.locate(Math.max(0, t1));
  let i = first && first.bar ? first.bar.i : 0;
  g.textBaseline = 'middle';
  for (let guard = 0; guard < 400; guard++, i++) {
    const bar = tl.bar(i);
    if (!bar || bar.t > t2) break;
    const bx = xOf(bar.t);
    if (bar.countIn) {
      g.fillStyle = 'rgba(212,168,75,0.07)';
      g.fillRect(Math.max(0, bx), top, Math.min(W, xOf(bar.t + bar.len)) - Math.max(0, bx), H - top);
    }
    for (const c of bar.shape.clicks) {
      const t = bar.t + c.t;
      if (t < t1 - 0.05) continue;
      if (t > t2) break;
      const x = Math.round(xOf(t)) + 0.5, past = t < p - 1e-4;
      if (c.kind === 'accent') {
        g.strokeStyle = bar.countIn ? C.gold : C.text; g.lineWidth = 3;
        g.globalAlpha = past ? 0.35 : 1;
        g.beginPath(); g.moveTo(x, top); g.lineTo(x, H); g.stroke();
        g.font = '700 22px "Barlow Condensed", sans-serif';
        g.fillStyle = bar.countIn ? C.gold : C.text;
        g.fillText(bar.countIn ? `C${bar.countNo}` : String(bar.number), x + 6, top / 2 + 1);
      } else {
        const h = c.kind === 'beat' ? amp * 0.5 : amp * 0.22;
        g.strokeStyle = c.kind === 'beat' ? C.dim : C.muted; g.lineWidth = c.kind === 'beat' ? 2 : 1.25;
        g.globalAlpha = past ? 0.25 : 0.8;
        g.beginPath(); g.moveTo(x, mid - h); g.lineTo(x, mid + h); g.stroke();
      }
      g.globalAlpha = 1;
    }
  }
  // Hold points: a fermata over the held beat
  for (const h of tl.holdTimes()) {
    if (h.t < t1 || h.t > t2) continue;
    const x = Math.round(xOf(h.t));
    // Fermata drawn by hand (the UI font has no music symbols)
    g.strokeStyle = C.gold; g.fillStyle = C.gold; g.lineWidth = 2.5;
    g.beginPath(); g.arc(x, top + 26, 11, Math.PI, 0); g.stroke();
    g.beginPath(); g.arc(x, top + 22, 2.6, 0, Math.PI * 2); g.fill();
    g.textAlign = 'center';
    g.font = '700 12px "Barlow Condensed", sans-serif';
    g.fillText('HOLD', x, H - 12);
    g.textAlign = 'left';
  }

  // Patch changes: an ivory line with the new patches under it
  if (st.running && Array.isArray(st.patches)) {
    g.textBaseline = 'middle';
    for (const e of st.patches) {
      if (e.t < t1 - 0.05 || e.t > t2) continue;
      const x = Math.round(xOf(e.t)) + 0.5, past = e.t < p - 1e-4;
      g.globalAlpha = past ? 0.35 : 0.95;
      g.strokeStyle = C.ivory; g.lineWidth = 2;
      g.setLineDash([6, 5]);
      g.beginPath(); g.moveTo(x, top); g.lineTo(x, H); g.stroke();
      g.setLineDash([]);
      g.fillStyle = C.ivory;
      g.font = '700 14px "Barlow Condensed", sans-serif';
      const label = e.text.length > 48 ? e.text.slice(0, 47) + '…' : e.text;
      g.fillText('MIDI  ' + label, x + 6, top + 14);
      g.globalAlpha = 1;
    }
  }

  // End of a finite cue
  if (tl.finite) {
    const end = tl.total();
    if (end < t2) { const x = xOf(end); g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(x, 0, W - x, H); }
  }
  g.fillStyle = C.rule; g.fillRect(0, top - 1, W, 1);

  // Playhead, with a short flash on each click
  g.fillStyle = C.gold;
  g.fillRect(head - 1.5, 0, 3, H);
  if (st.running) {
    const loc = tl.locate(p);
    if (loc && loc.bar && loc.click >= 0 && p >= 0) {
      const since = p - (loc.bar.t + loc.bar.shape.clicks[loc.click].t);
      if (since < 0.1) { g.globalAlpha = 0.35; g.fillRect(head - 10, top, 20, H - top); g.globalAlpha = 1; }   // on/off, no fade
    }
  }
  g.beginPath(); g.moveTo(head - 8, 0); g.lineTo(head + 8, 0); g.lineTo(head, 10); g.closePath(); g.fill();
}

let lastPos = 0;
// ── A marked song (no click) ──────────────────────────────────────────
function songNow() {
  const sg = st.song;
  const dt = (sg.recvLocal != null ? viewNow() - sg.recvLocal : epochNow() - sg.sentEpoch) / 1000;
  return { pos: sg.position + dt, left: sg.remaining != null ? Math.max(0, sg.remaining - dt) : null };
}
function fmtLeft(sec) {
  if (sec == null) return '∞';
  const s0 = Math.ceil(sec);
  return `${Math.floor(s0 / 60)}:${String(s0 % 60).padStart(2, '0')}`;
}
let songHudKey = '';
function songFrame() {
  const { pos, left } = songNow();
  const txt = fmtLeft(left);
  if (txt !== songHudKey) {
    songHudKey = txt;
    $('kvNum').textContent = txt;
    $('kvLabel').textContent = 'No click · time left';
    document.body.classList.remove('count', 'held');
  }
  // Strip: the song's waveform scrolling past the playhead, 10 s across
  colors();
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  g.clearRect(0, 0, W, H);
  const pps = W / 10, head = Math.round(W * 0.28), top = 34, mid = top + (H - top) / 2, amp = (H - top) / 2 - 8;
  const pk = songPeaks && songPeaks.peaks, rate = st.song.rate || 100;
  if (pk) {
    for (let x = 0; x < W; x += 2) {
      const t = pos + (x - head) / pps;
      if (t < 0 || t >= st.song.duration) continue;
      const i0 = Math.floor(t * rate), i1 = Math.max(i0 + 1, Math.floor((t + 2 / pps) * rate));
      let m = 0; for (let i = i0; i < i1 && i < pk.length; i++) if (pk[i] > m) m = pk[i];
      const h = Math.sqrt(m) * amp;
      if (h < 0.5) continue;
      g.fillStyle = t < pos ? 'rgba(70,92,84,0.55)' : 'rgba(96,132,118,0.75)';
      g.fillRect(x, mid - h, 1.5, h * 2);
    }
  }
  // Seconds ticks, every 5 s
  g.fillStyle = C.muted; g.font = '700 13px "Barlow Condensed", sans-serif'; g.textBaseline = 'middle';
  for (let k = Math.floor((pos - head / pps) / 5) * 5; k < pos + (W - head) / pps; k += 5) {
    if (k < 0) continue;
    const x = head + (k - pos) * pps;
    g.fillRect(x, top - 8, 1, 8);
    g.fillText(`${Math.floor(k / 60)}:${String(k % 60).padStart(2, '0')}`, x + 4, top / 2);
  }
  g.fillStyle = C.rule; g.fillRect(0, top - 1, W, 1);
  g.fillStyle = C.gold; g.fillRect(head - 1.5, 0, 3, H);
}

// A MIDI song (2026-12-12): no beats or strip, just LIVE and the patches sent
let midiHudKey = '';
function midiFrame() {
  const key = `${st.midi.cue.number}|${st.midi.cue.name}`;
  if (key !== midiHudKey) {
    midiHudKey = key;
    $('kvNum').textContent = 'LIVE';
    $('kvLabel').textContent = 'No click · patches sent';
    document.body.classList.remove('count', 'held');
  }
  updatePatch(0);
  colors();
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  g.clearRect(0, 0, W, H);
}

function frame() {
  if (!st.running && st.midi) { songHudKey = ''; midiFrame(); requestAnimationFrame(frame); return; }
  midiHudKey = '';
  if (!st.running && st.song) { songFrame(); requestAnimationFrame(frame); return; }
  songHudKey = '';
  let loc = null;
  if (st.running && tl) {
    const p = pos();
    lastPos = p;
    loc = tl.locate(p);
    if (loc && loc.bar) lastBar = loc.bar;
    updateHud(loc);
    updatePatch(p);
    drawStrip(p);
  } else {
    updateHud(null);
    updatePatch(0);
    // Stopped with a measure picked: show the strip there
    const cur = st.stopped && st.stopped.cursor != null && tl ? tl.timeOfMeasure(st.stopped.cursor) : null;
    drawStrip(cur != null ? cur : lastPos);
  }
  requestAnimationFrame(frame);
}

// ── Drag the strip to scrub (sent on release) ─────────────────────────
function stripPps() {
  const ref = tl && tl.bar(0);
  return ref ? Math.max(40, (W * 0.72) / (2.1 * ref.len)) : 100;
}
strip.addEventListener('pointerdown', e => {
  if (!st.running || !tl) return;
  strip.setPointerCapture(e.pointerId);
  strip.classList.add('drag');
  const p0 = pos();
  drag = { x0: e.clientX, p0, p: p0 };
});
strip.addEventListener('pointermove', e => {
  if (!drag) return;
  let p = drag.p0 - (e.clientX - drag.x0) / stripPps();
  p = Math.max(0, tl.finite ? Math.min(p, tl.total() - 0.05) : p);
  drag.p = p;
});
function endDrag(e) {
  if (!drag) return;
  try { strip.releasePointerCapture(e.pointerId); } catch (_) {}
  strip.classList.remove('drag');
  const moved = Math.abs(drag.p - drag.p0) > 0.02;
  const p = drag.p;
  drag = null;
  if (moved) bridge.command({ cmd: 'seek', pos: p });
}
strip.addEventListener('pointerup', endDrag);
strip.addEventListener('pointercancel', endDrag);

// ── Sound pads (2026-12-07) ───────────────────────────────────────────
// The show's pads, slid in from the right like MiKue's Pads panel. While it's
// open the main window sends { kind: 'pads', pads: [{ id, key, name, meta,
// has, error }], run: { id: progress 0–1 } } whenever something changes;
// a click sends { cmd: 'pad', id } and the main window fires it (Play
// restarts, Toggle fades out), exactly as its own Pads panel does.
const padsPanel = $('kvPadsPanel'), padGrid = $('kvPadGrid');
let padsOpen = false;
let padsListKey = '';

function padsPlace() {
  // Between the header and the transport, so Stop, Next Song and Pads stay in reach
  const head = document.querySelector('.kv-head'), foot = document.querySelector('.kv-transport');
  padsPanel.style.top = (head ? head.offsetHeight + 8 : 8) + 'px';
  padsPanel.style.bottom = (foot ? foot.offsetHeight + 4 : 8) + 'px';
}
function padsSetOpen(open) {
  padsOpen = !!open;
  if (padsOpen) padsPlace();
  padsPanel.classList.toggle('open', padsOpen);
  $('kvPads').classList.toggle('on', padsOpen);
  bridge.command({ cmd: 'pads', open: padsOpen });
}
function padEsc(s) {
  return String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function padsState(s) {
  const list = Array.isArray(s.pads) ? s.pads : [];
  const key = JSON.stringify(list);
  if (key !== padsListKey) {
    padsListKey = key;
    padGrid.innerHTML = list.map(p => {
      const cls = ['pad', p.has ? '' : 'empty', p.error ? 'error' : ''].filter(Boolean).join(' ');
      return `<div class="${cls}" data-pad="${padEsc(p.id)}" title="${padEsc(p.title || '')}">
        <div class="pad-key">${padEsc(p.key)}</div>
        <div class="pad-name">${padEsc(p.name)}</div>
        <div class="pad-meta">${padEsc(p.meta)}</div>
        <div class="pad-bar"><div class="pad-fill"></div></div>
      </div>`;
    }).join('');
    $('kvPadHint').textContent = list.some(p => p.has)
      ? 'Click a pad to fire it. Toggle pads fade out on a second click.'
      : 'No pads are set up in this show. Set them up in MiKue’s Pads panel (Edit mode).';
  }
  const run = s.run || {};
  padGrid.querySelectorAll('.pad').forEach(el => {
    const pr = run[el.dataset.pad];
    const on = typeof pr === 'number';
    el.classList.toggle('running', on);
    el.querySelector('.pad-fill').style.width = on ? (Math.max(0, Math.min(1, pr)) * 100).toFixed(1) + '%' : '0%';
  });
}
padGrid.addEventListener('click', e => {
  const tile = e.target.closest('.pad');
  if (!tile || tile.classList.contains('empty')) return;
  bridge.command({ cmd: 'pad', id: tile.dataset.pad });
  tile.classList.remove('hit'); void tile.offsetWidth; tile.classList.add('hit');
});
$('kvPads').addEventListener('click', () => padsSetOpen(!padsOpen));

// ── Dim (2026-12-18) ──────────────────────────────────────────────────
// On by default; the choice is remembered on this computer
const DIM_PREF = 'mikue.klickDim';
function dimSet(on) {
  document.body.classList.toggle('dim', on);
  $('kvDim').classList.toggle('on', on);
  for (const k of Object.keys(C)) delete C[k];      // the strip re-reads its colors
  try { localStorage.setItem(DIM_PREF, on ? '1' : '0'); } catch (_) {}
}
let dimPref = null;
try { dimPref = localStorage.getItem(DIM_PREF); } catch (_) {}
dimSet(dimPref !== '0');
$('kvDim').addEventListener('click', () => dimSet(!document.body.classList.contains('dim')));
$('kvPadsClose').addEventListener('click', () => padsSetOpen(false));
window.addEventListener('resize', () => { if (padsOpen) padsPlace(); });

// ── Buttons and keys → main window ────────────────────────────────────
$('kvRestart').addEventListener('click', () => bridge.command({ cmd: 'restart' }));
$('kvPrev').addEventListener('click', () => bridge.command({ cmd: 'bar', dir: -1 }));
$('kvNext').addEventListener('click', () => bridge.command({ cmd: 'bar', dir: 1 }));
$('kvStop').addEventListener('click', () => bridge.command({ cmd: 'stop' }));
$('kvVisual').addEventListener('click', () => bridge.command({ cmd: 'visual' }));
$('kvNextSong').addEventListener('click', () => bridge.command({ cmd: 'nextSong' }));
$('kvCuePrev').addEventListener('click', () => bridge.command({ cmd: 'cue', dir: -1 }));
$('kvCueNext').addEventListener('click', () => bridge.command({ cmd: 'cue', dir: 1 }));
$('kvRelease').addEventListener('click', () => bridge.command({ cmd: 'release' }));
// Resend patches: shown when the song has patch changes; says Sent for a moment
let resendTimer = null;
$('kvResend').addEventListener('click', () => {
  bridge.command({ cmd: 'resendPatches' });
  const b = $('kvResend');
  b.textContent = 'Sent ✓';
  b.classList.add('on');
  clearTimeout(resendTimer);
  resendTimer = setTimeout(() => { b.textContent = 'Resend patches'; b.classList.remove('on'); }, 1500);
});
// Buttons hand focus back so Space stays GO
document.addEventListener('click', e => { const b = e.target.closest('button'); if (b) setTimeout(() => b.blur(), 0); }, true);

// Every key goes to the main window, which checks Key Triggers (and Learn)
// first, then this window's own keys (Space, Esc, ← →, Home).
window.addEventListener('keydown', e => {
  if (e.altKey || ['Tab', 'F5', 'F11', 'F12'].includes(e.key)) return;   // leave Alt+F4 and friends alone
  e.preventDefault();
  bridge.command({ cmd: 'key', code: e.code, key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, repeat: e.repeat });
});

resize();
requestAnimationFrame(frame);
bridge.command({ cmd: 'hello' });     // ask for the current state

})();
