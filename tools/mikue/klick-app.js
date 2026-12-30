'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKue: MiKlick, main-window side
   The Klick cue's inspector, list text, Playing panel text, and the link
   to the Klick View window. Loaded after app.js and uses its globals
   (show, engine, previewEngine, bridge, cueById, toast, fmtTime, esc…).
   Playback itself is in klick-engine.js; timing maths in klick-time.js.
   ════════════════════════════════════════════════════════════════════ */

const KT = window.MiKlickTime;

// ── Linked track ──────────────────────────────────────────────────────
function klickHasTrack(c) { return c.klick.source === 'track'; }
function klickTrackBuf(c) { return klickHasTrack(c) && c.audio && c.audio.path ? engine.getBuffer(c.audio.path) : null; }

// The settings a GO uses: with Fit to track, the length covers the track
function klickEffective(c) {
  const k = KT.normalize(c.klick);
  const buf = klickTrackBuf(c);
  if (buf && k.trackFit) {
    k.untilStopped = false;
    k.length = KT.measuresToCover(k, buf.duration - k.trackAt);
  }
  return k;
}

function klickPlayOpts(c) {
  const opts = { cueId: c.id, klick: klickEffective(c) };
  if (klickHasTrack(c)) {
    if (!c.audio.path) throw new Error('No track chosen. Choose a file, or set Source to Click only.');
    const buf = engine.getBuffer(c.audio.path);
    if (!buf) {
      const st = loadState.get(c.audio.path);
      throw new Error(st === 'loading' ? 'The track is still loading.' : 'The track isn’t loaded.');
    }
    opts.track = { buffer: buf, levelDb: normLevel(c) };   // normalize.js
  }
  return opts;
}

// Waveform overview for the Klick View: peak per 10 ms, 0..1, cached per file
const KLICK_PEAK_RATE = 100;
const klickPeakCache = new Map();
function klickPeaks(path) {
  const buf = engine.getBuffer(path);
  if (!buf) return null;
  let p = klickPeakCache.get(path);
  if (p && p.buf === buf) return p.peaks;
  const n = Math.ceil(buf.duration * KLICK_PEAK_RATE);
  const hop = buf.sampleRate / KLICK_PEAK_RATE;
  const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const peaks = new Array(n);
  let max = 0;
  for (let i = 0; i < n; i++) {
    let m = 0;
    const a = Math.floor(i * hop), z = Math.min(Math.floor((i + 1) * hop), chans[0].length);
    for (const d of chans) for (let j = a; j < z; j += 4) { const v = d[j] < 0 ? -d[j] : d[j]; if (v > m) m = v; }
    peaks[i] = m;
    if (m > max) max = m;
  }
  for (let i = 0; i < n; i++) peaks[i] = max > 0 ? Math.round(peaks[i] / max * 1000) / 1000 : 0;
  klickPeakCache.set(path, { buf, peaks });
  return peaks;
}

// ── List, standby and Playing text ────────────────────────────────────
function klickLength(c) {
  return new KT.Timeline(klickEffective(c)).total();
}

function klickTarget(c) {
  const k = c.klick;
  let text = klickSummary(k);
  let warn = false;
  if (klickHasTrack(c)) {
    if (!c.audio.path) { text = '(choose a track) · ' + text; warn = true; }
    else { text = baseName(c.audio.path) + ' · ' + text; warn = loadState.get(c.audio.path) === 'error'; }
  }
  if (k.rehearseFrom != null && k.rehearseFrom > k.firstBar) { text = `▶ FROM m ${k.rehearseFrom} · ` + text; warn = true; }
  // Patch changes (midi-out.js)
  const pc = typeof midiOutKlickNote === 'function' ? midiOutKlickNote(c) : null;
  if (pc) { text += ' · ' + pc.text; warn = warn || pc.warn; }
  return { text, warn };
}

function klickSummary(k) {
  const parts = [`${k.num}/${k.den}`, KT.tempoText(k)];
  if (k.division !== k.tempoNote) parts.push(`click ${KT.NOTE_LABEL[k.division].toLowerCase()}s`);
  parts.push(k.countIn ? `${k.countIn}-bar count-in` : 'no count-in');
  if (k.visualOnly) parts.push('visual only');
  return parts.join(' · ');
}

function klickWhere(bar) {
  return bar.countIn ? `count ${bar.countNo}` : `m ${bar.number}`;
}

function klickPlayingText(r) {
  const inst = engine.instances.get(r.id);
  if (!inst || !inst.klick) return '';
  const p = engine.klickPosition(r.id);
  if (!p || !p.loc || !p.loc.bar) return '';
  const where = klickWhere(p.loc.bar);
  return r.infinite ? where : `${where} · -${fmtTime(r.remaining)}`;
}

// ── Klick View link ───────────────────────────────────────────────────
let klickViewInst = null;     // engine instance shown in the Klick View
let klickLastSync = 0;
const KLICK_RESYNC_MS = 1000; // keeps the view's clock on the audio clock
let klickViewRef = null;      // the instance object shown (kept after it ends)
let klickPlayout = null;      // { id, endEpoch } a song that ended, until its last click is heard
let klickMidiSong = null;     // cue id of a MIDI song after its GO, until another song, Stop or Stop All

// Show mode: double-click a Klick cue to get it ready in Klick View
let klickReadyId = null;
// A cue picked with ◀ Cue / Cue ▶ (or ↑ ↓) in Klick View (2026-12-18): it's
// on standby and shows as Next / Ready until it plays or standby moves away
let klickPickedId = null;
listEl.addEventListener('dblclick', e => {
  if (mode !== 'show') return;
  const row = e.target.closest('.cue-row');
  const c = row ? cueById(row.dataset.id) : null;
  if (!c || c.type !== 'klick') return;   // audio cues (songs too) play on double-click: app.js playNow
  klickReadyId = c.id;
  setStandby(c.id, false);
  klickSendState();
  bridge.klick.open({});          // in front, so Space / a pedal there plays it
});

function klickStarted(c, inst) {
  if (klickReadyId === c.id) klickReadyId = null;
  if (klickPickedId === c.id) klickPickedId = null;
  klickLast = null;
  klickMidiSong = null;
  klickViewInst = inst.id;
  klickLastSync = performance.now();
  klickSendState();
  if (c.klick.openView) bridge.klick.open({ background: true });
}

// A MIDI cue marked Song GO'd (app.js executeCue): a song played live, no
// click. Klick View shows it and the patches it sent until another song
// starts, Stop or Stop All; Next is the song after it. One click at a time:
// a running Klick cue stops, as when a Klick cue starts. (2026-12-12)
function klickMidiSongStarted(c) {
  if (!c || c.type !== 'midi' || !klickIsSong(c)) return;
  if (klickReadyId === c.id) klickReadyId = null;
  if (klickPickedId === c.id) klickPickedId = null;
  klickStopRunning();
  klickViewInst = null; klickViewRef = null; klickPlayout = null; klickWhereNow = null;
  klickLast = null;
  const si = klickSongInst();
  klickSongShown = si ? si.id : null;   // a song already playing doesn't count as a new one
  klickMidiSong = c.id;
  klickLastSync = performance.now();
  klickSendState();
}
function klickMidiSongClear() {
  if (klickMidiSong == null) return;
  klickMidiSong = null;
  klickSendState();
}

function klickSendState() {
  const inst = klickViewInst != null ? engine.instances.get(klickViewInst) : null;
  const nx = klickNextCue();
  const next = nx ? { number: nx.number, name: nx.name || TYPE_LABEL[nx.type] || 'Klick' } : null;
  klickNextKey = klickNextKeyOf(nx);
  const cueNav = klickCueNav();
  if (!inst || !inst.klick || inst.stopping) {
    // A MIDI song (live, no click): its name and the patches it sent
    const mc = klickMidiSong != null ? cueById(klickMidiSong) : null;
    if (mc && mc.type === 'midi') {
      const text = typeof midiOutCueText === 'function' ? midiOutCueText(mc) : '';
      bridge.klick.state({ running: false, show: show.name || 'Untitled Show', next, cueNav,
                           midi: { cue: { number: mc.number, name: mc.name || 'MIDI' }, text } });
      return;
    }
    klickMidiSong = null;               // its cue was deleted or changed type
    const si = klickSongInst();
    if (si) {
      const sc = cueById(si.cueId);
      const r = engine.getRunning().find(x => x.id === si.id);
      const song = {
        key: si.id, cue: { number: sc.number, name: sc.name || 'Audio' },
        elapsed: r ? r.elapsed : 0, remaining: r && Number.isFinite(r.remaining) ? r.remaining : null,
        position: r ? r.position : 0, sentEpoch: performance.timeOrigin + performance.now(),
        duration: si.buf ? si.buf.duration : 0, rate: KLICK_PEAK_RATE
      };
      if (klickPeaksSentFor !== 'song' + si.id) { song.peaks = klickPeaks(si.path); klickPeaksSentFor = 'song' + si.id; }
      bridge.klick.state({ running: false, show: show.name || 'Untitled Show', next, cueNav, song });
      return;
    }
    const lc = klickLast ? cueById(klickLast.cueId) : null;
    const stopped = lc ? { cue: { number: lc.number, name: lc.name || 'Klick' }, stoppedAt: klickLast.stoppedAt, cursor: klickLast.cursor } : null;
    // Patches the next GO / Restart sends (midi-out.js): the stopped song's, else the next song's
    // A cue picked in Klick View is what GO plays now, so its patches show (2026-12-18)
    const picked = !!(klickPickedId && nx && nx.id === klickPickedId);
    const rc = lc && lc.type === 'klick' && !picked ? lc : (nx && klickIsSong(nx) ? nx : null);
    const ready = rc && typeof midiOutReadyText === 'function' ? midiOutReadyText(rc, rc === lc ? klickLast.cursor : null) : null;
    bridge.klick.state({ running: false, show: show.name || 'Untitled Show', next, cueNav, stopped, ready });
    return;
  }
  const c = cueById(inst.cueId);
  const zeroEpoch = engine.klickZeroEpoch(inst.id);
  // Waiting at GO for the click device (klick-engine.js): the view stands at the start
  const wd = inst.klick.waitDev;
  bridge.klick.state({
    running: true,
    next,
    cueNav,
    waiting: wd ? (wd.startAt > 0 ? wd.startAt : -0.001) : null,
    show: show.name || 'Untitled Show',
    instId: inst.id,
    cue: { number: c ? c.number : '', name: c ? (c.name || 'Klick') : 'Klick' },
    klick: inst.klick.k,
    zeroEpoch,
    // The two windows' wall clocks can disagree (each fixes its own
    // performance.timeOrigin), so the view gets "position 0 is heard this
    // many ms from now" and reads it on its own clock.
    zeroInMs: zeroEpoch == null ? null : zeroEpoch - (performance.timeOrigin + performance.now()),
    visualOnly: inst.klick.visualOnly,
    held: inst.klick.held ? Object.assign({}, inst.klick.held) : null,
    track: klickTrackState(inst, c),
    patches: typeof midiOutViewList === 'function' ? midiOutViewList(inst) : null   // midi-out.js
  });
}

// Track info for the view; the waveform goes once per running cue
let klickPeaksSentFor = null;
function klickTrackState(inst, c) {
  const tr = inst.klick.track;
  if (!tr || !c) return null;
  const out = {
    key: inst.id, zero: tr.zero, startPos: tr.startPos, duration: tr.buf.duration,
    mutes: tr.mutes, rate: KLICK_PEAK_RATE, name: baseName(c.audio.path)
  };
  if (klickPeaksSentFor !== inst.id) { out.peaks = klickPeaks(c.audio.path); klickPeaksSentFor = inst.id; }
  return out;
}

// Called from app.js's frame loop
// After a song stops or ends, Klick View keeps it for rehearsal:
// Restart plays it again, ◀ / ▶ pick a measure to play it from.
let klickLast = null;
let klickSongShown = null;  // engine instance of the marked song shown, if any       // { cueId, stoppedAt, cursor: measure | null, firstBar, lastBar }
let klickWhereNow = null;   // { cueId, measure } of the song in the view, updated each frame

function klickFrame() {
  klickPadsTick();
  klickCheckNext();
  const inst = klickViewInst != null ? engine.instances.get(klickViewInst) : null;
  if (inst && !inst.stopping) {
    klickViewRef = inst;
    const p = engine.klickPosition(inst.id);
    if (p && p.loc && p.loc.bar) {
      const tl = inst.klick.tl;
      klickWhereNow = { cueId: inst.cueId, measure: p.loc.bar.countIn ? tl.startBar : p.loc.bar.number,
                        firstBar: tl.k.firstBar, lastBar: tl.lastBar };
    }
  }
  if (!inst || inst.stopping) {
    // A song that reached its end: its last clicks are still on the way to
    // the ears (output latency, Click offset). The view keeps running until
    // the last one is heard, unless another Klick cue has started.
    if (!inst && klickViewInst !== null && klickViewRef && klickViewRef.id === klickViewInst && !klickViewRef.stopping) {
      const nowEp = performance.timeOrigin + performance.now();
      if (!klickPlayout || klickPlayout.id !== klickViewInst) {
        const z = engine.klickZeroEpoch(klickViewRef);
        const end = z != null && klickViewRef.klick.tl.finite ? z + klickViewRef.klick.tl.total() * 1000 : nowEp;
        klickPlayout = { id: klickViewInst, endEpoch: Math.min(end, nowEp + 1500) };
      }
      const another = engine.klickInstances().some(i => !i.stopping);
      if (!another && nowEp < klickPlayout.endEpoch) return;
    }
    klickPlayout = null;
    klickViewRef = null;
    if (klickViewInst !== null && klickWhereNow) {
      const w = klickWhereNow;
      klickLast = { cueId: w.cueId, stoppedAt: w.measure, cursor: null, firstBar: w.firstBar, lastBar: w.lastBar };
      klickWhereNow = null;
    }
    // The shown cue ended or is fading out: show the newest other running one
    const others = engine.klickInstances().filter(i => !i.stopping);
    const next = others[others.length - 1];
    if (next) {
      klickViewInst = next.id;
      klickLastSync = performance.now();
      klickSendState();
    } else if (klickViewInst !== null) {
      klickViewInst = null;
      klickSendState();
    }
    // A marked song (Audio cue) playing: keep the view's time current
    const si = klickSongInst();
    const key = si ? si.id : null;
    if (si && key !== klickSongShown) klickMidiSong = null;   // a marked song started: it's the song now
    if (key !== klickSongShown || (si && performance.now() - klickLastSync > 500)) {
      klickSongShown = key;
      klickLastSync = performance.now();
      klickSendState();
    }
    return;
  }
  if (performance.now() - klickLastSync > KLICK_RESYNC_MS) {
    klickLastSync = performance.now();
    klickSendState();
  }
}

// ── Next Song ─────────────────────────────────────────────────────────
// The next Klick cue in the list after the song in Klick View; with no
// song running, the first Klick cue from standby on. Other cue types in
// between are skipped.
let klickNextKey = '';
// Songs: Klick cues, and Audio cues marked "Song" (no click)
// MIDI cues are songs unless unticked (a song played live, no click; 2026-12-12)
function klickIsSong(c) { return !!c && (c.type === 'klick' || (c.type === 'audio' && !!c.song) || (c.type === 'midi' && c.song !== false)); }

// The newest playing marked-song Audio cue (engine instance), if any
function klickSongInst() {
  let found = null;
  for (const i of engine.instances.values()) {
    if (i.klick || i.stopping) continue;
    const c = cueById(i.cueId);
    if (c && c.type === 'audio' && c.song) found = i;
  }
  return found;
}

function klickNextCue() {
  const inst = klickViewInst != null ? engine.instances.get(klickViewInst) : null;
  const running = inst && !inst.stopping ? inst : null;
  const mc = !running && klickMidiSong != null ? cueById(klickMidiSong) : null;   // a MIDI song is shown
  const playing = running || (mc ? null : klickSongInst());
  const curId = playing ? playing.cueId : mc ? mc.id : null;
  // A cue picked in Klick View wins while it's still on standby (2026-12-18)
  if (klickPickedId && (standbyId !== klickPickedId || !cueById(klickPickedId))) klickPickedId = null;
  if (klickPickedId) return cueById(klickPickedId);
  // A song readied by double-click in Show mode wins until it's played
  const ready = klickReadyId ? cueById(klickReadyId) : null;
  if (klickIsSong(ready) && ready.id !== curId) return ready;
  let from;
  if (curId != null) from = indexOfId(curId) + 1;
  else { from = standbyIndex(); if (from < 0) return null; }
  for (let i = from; i < show.cues.length; i++) if (klickIsSong(show.cues[i])) return show.cues[i];
  return null;
}

// ── Pick a cue from Klick View (2026-12-18) ───────────────────────────
// ◀ Cue / Cue ▶ (↑ ↓) move standby one cue up or down the list, any type,
// without playing anything; GO, a pedal or Start / Next Song plays it.
// A running song keeps going.
function klickCueNav() {
  const n = show.cues.length;
  const i = standbyIndex();
  // titles: every cue as the Next line writes it, so the view can size that
  // line to the longest and ◀ Cue stays put (2026-12-18)
  const titles = show.cues.map(c => `${c.number ? c.number + '  ' : ''}${c.name || TYPE_LABEL[c.type] || 'Klick'}`);
  return { prev: n > 0 && i !== 0, next: i >= 0 && i < n - 1, titles };
}
function klickCueStep(dir) {
  const n = show.cues.length;
  if (!n) return;
  let i = standbyIndex();
  if (i < 0) { if (dir > 0) return; i = n; }      // end of list: ◀ goes to the last cue
  const j = Math.max(0, Math.min(n - 1, i + (dir < 0 ? -1 : 1)));
  if (j === i) return;
  klickPickedId = show.cues[j].id;
  setStandby(klickPickedId);
  klickSendState();
}
// Next / Ready and the ◀ ▶ buttons change with standby too
function klickNextKeyOf(nx) { return (nx ? nx.id : '') + '|' + (standbyId || ''); }

// ── Holds (Phase 6) ───────────────────────────────────────────────────
engine.onKlickHold = () => { klickLastSync = performance.now(); klickSendState(); };
// The first click moved after waiting for the click device (klick-engine.js, 2026-12-18)
engine.onKlickRetime = () => { klickLastSync = performance.now(); klickSendState(); };

// GO, a pedal or the view's Release button: release a waiting hold
function klickReleaseHold() {
  const inst = engine.klickHeld();
  if (!inst) return false;
  engine.releaseKlickHold(inst.id);
  return true;
}

// Any running Klick cue stops (quick fade, no Follow from it). Used when
// another Klick cue starts: GO, Next Song, Restart.
function klickStopRunning() {
  for (const inst of engine.klickInstances()) {
    if (inst.stopping) continue;
    inst.followCueId = null;
    engine.stopInstance(inst.id, 0.05);
  }
}

// Stop the running song (no Follow from it) and start the next Klick cue,
// as GO from that cue: its pre-wait, Continue/Follow and standby move apply.
function klickNextSong() {
  const nx = klickNextCue();
  if (!nx) { toast('No more songs in the list.', 'note'); return false; }
  engine.beginKlickHandoff();   // the running click finishes its beat first (2026-12-18)
  for (const inst of [...engine.instances.values()]) {
    if (inst.stopping) continue;
    const c = cueById(inst.cueId);
    if (!inst.klick && !(c && c.type === 'audio' && c.song)) continue;   // sound effects keep playing
    inst.followCueId = null;
    engine.stopInstance(inst.id, 0.05);
  }
  setStandby(nx.id);
  lastGoAt = 0;                 // a deliberate jump, not a double press
  go();
  return true;
}

// Watch for a changed "Next" (standby moved, cues edited) while idle or running
let klickNextCheckAt = 0;
function klickCheckNext() {
  const now = performance.now();
  if (now - klickNextCheckAt < 250) return;
  klickNextCheckAt = now;
  const nx = klickNextCue();
  if (klickNextKeyOf(nx) !== klickNextKey) klickSendState();
}

// Buttons and keys in the Klick View arrive here
// Restart / ◀ / ▶ with the song stopped (rehearsal)
function klickStoppedDo(cmd, dir) {
  const L = klickLast;
  const c = L ? cueById(L.cueId) : null;
  if (!c || c.type !== 'klick') return;
  if (cmd === 'bar') {
    let m = (L.cursor ?? L.stoppedAt) + (dir < 0 ? -1 : 1);
    m = Math.max(L.firstBar, Math.min(Number.isFinite(L.lastBar) ? L.lastBar : m, m));
    L.cursor = m;
    klickSendState();
  } else if (cmd === 'restart') {
    // From the chosen measure (count-in first), or from the top as the cue is set
    try {
      const opts = klickPlayOpts(c);
      if (L.cursor != null) opts.klick = Object.assign({}, opts.klick, { rehearseFrom: L.cursor });
      klickStopRunning();
      engine.resume().catch(() => {});
      const inst = engine.playKlick(opts);
      klickStarted(c, inst);
      updateRunningRows();
    } catch (err) {
      toast(`${cueLabel(c)}: ${err.message}`, 'err');
    }
  } else if (cmd === 'stop') {
    klickLast = null;                // Stop again: let go of the stopped song
    klickSendState();
  }
}

// Klick View keys that aren't Key Triggers
const KLICK_VIEW_KEYS = { Space: ['go'], Escape: ['stopAll'], ArrowLeft: ['bar', -1], ArrowRight: ['bar', 1], Home: ['restart'],
                         ArrowUp: ['cue', -1], ArrowDown: ['cue', 1] };   // ↑ ↓ pick a cue (2026-12-18)

bridge.klick.onCommand(m => {
  const cmd = m && m.cmd;
  // Sound pads (2026-12-07): open/close and fire. Not held back by a dialog in
  // this window, which the conductor can't see from Klick View.
  if (cmd === 'pads') { klickPadsOpen = !!m.open; klickPadsLast = ''; if (klickPadsOpen) klickPadsSync(); return; }
  if (cmd === 'pad')  { klickFirePad(m.id); return; }
  if (cmd === 'hello') { klickPadsOpen = false; klickPadsLast = ''; }   // a fresh view starts with its Pads panel closed
  if (cmd === 'hello') { klickPeaksSentFor = null; klickSendState(); return; }
  if (cmd === 'key') {
    // A key pressed in Klick View: Key Triggers (and Learn) first, then the view's own keys
    if (typeof keyTriggerKey === 'function' && keyTriggerKey(m, null)) return;
    if (modalOpen() || m.repeat || m.ctrlKey || m.metaKey || m.altKey) return;
    const d = KLICK_VIEW_KEYS[m.code] || (m.key === 'Escape' ? KLICK_VIEW_KEYS.Escape : null);
    if (d) klickDo(d[0], d[1]);
    return;
  }
  if (modalOpen()) return;
  klickDo(cmd, cmd === 'seek' ? m.pos : m && m.dir);
});

function klickDo(cmd, dir) {
  if (cmd === 'go') { go(); return; }
  if (cmd === 'resendPatches') { if (typeof midiOutResend === 'function') midiOutResend(); return; }   // midi-out.js
  if (cmd === 'stopAll') { stopAllPressed(); return; }
  if (cmd === 'nextSong') { klickNextSong(); return; }
  if (cmd === 'release') { klickReleaseHold(); return; }
  if (cmd === 'cue') { klickCueStep(dir); return; }
  const id = klickViewInst;
  if (id == null || !engine.instances.get(id)) {
    // A MIDI song shown: Stop lets go of it and puts it back on standby
    if (klickMidiSong != null) {
      if (cmd === 'stop') { const back = klickMidiSong; klickMidiSongClear(); standbyStoppedTrack(back); }
      return;
    }
    const si = klickSongInst();
    if (si) { if (cmd === 'stop') { const back = stoppedTrackCueId(si.id); engine.stopInstance(si.id, 0.05); standbyStoppedTrack(back); } return; }
    klickStoppedDo(cmd, dir);
    return;
  }
  switch (cmd) {
    case 'stop':    { const back = stoppedTrackCueId(id); engine.stopInstance(id, 0.05); standbyStoppedTrack(back); break; }
    case 'bar':     engine.stepKlickBar(id, dir < 0 ? -1 : 1); break;
    case 'restart': engine.seekKlick(id, 0); break;
    case 'seek':    engine.seekKlick(id, +dir || 0); break;      // dir carries the position (s)
    case 'visual': {
      const inst = engine.instances.get(id);
      engine.setKlickVisualOnly(id, !inst.klick.visualOnly);
      break;
    }
    default: return;
  }
  klickLastSync = performance.now();
  klickSendState();
}

// ── Sound pads in Klick View (2026-12-07) ─────────────────────────────
// While the view's Pads panel is open, send it the pads (as app.js's Pads
// panel shows them) and which are playing, about 20 times a second but only
// when something changed. A click there fires the pad here with firePad.
let klickPadsOpen = false;
let klickPadsLast = '';
let klickPadsCount = 0;

function klickPadsTick() {
  if (!klickPadsOpen || klickPadsCount++ % 3 !== 0) return;
  klickPadsSync();
}

function klickPadsSync() {
  if (!show || !Array.isArray(show.pads)) return;
  const pads = show.pads.map((p, i) => {
    const has = !!(p.audio && p.audio.path);
    const st = has ? loadState.get(p.audio.path) : null;
    const len = has ? audioLength(p) : null;
    const lenTxt = st === 'loading' ? 'loading…' : st === 'error' ? 'can’t load' : len === null ? '' : len === Infinity ? 'loop' : fmtTime(len);
    return {
      id: p.id, key: PAD_KEYS[i] || String(i + 1),
      name: p.name || (has ? stripExt(baseName(p.audio.path)) : ''),
      meta: has ? `${p.mode === 'toggle' ? 'Toggle' : 'Play'}${lenTxt ? ' · ' + lenTxt : ''}` : 'Empty',
      title: has ? baseName(p.audio.path) : 'Empty pad',
      has, error: st === 'error'
    };
  });
  const run = {};
  for (const r of engine.getRunning()) {
    if (!isPad({ id: r.cueId }) || r.stopping) continue;
    run[r.cueId] = Math.max(run[r.cueId] || 0, +(r.progress || 0).toFixed(3));
  }
  const msg = { kind: 'pads', pads, run };
  const s = JSON.stringify(msg);
  if (s === klickPadsLast) return;
  klickPadsLast = s;
  bridge.klick.state(msg);
}

function klickFirePad(id) {
  const p = typeof id === 'string' ? padById(id) : null;
  if (!p || !p.audio || !p.audio.path) return;   // an empty pad does nothing here (app.js would select it in Edit mode)
  firePad(id);
  klickPadsSync();
}

// ── Inspector ─────────────────────────────────────────────────────────
function klickNoteOpts(list) {
  return list.map(n => ({ value: n, label: KT.NOTE_LABEL[n] }));
}

function klickGroupingNote(k) {
  const groups = KT.autoGroups(k.num, k.den);
  const auto = groups.every(g => g === 1) ? `every 1/${k.den} note is a beat` : groups.join('+');
  if (!k.grouping) return `Automatic: ${auto}.`;
  const ok = KT.parseGrouping(k.grouping, k.num);
  return ok ? `Beats: ${ok.join('+')}.`
            : `Doesn’t add up to ${k.num}, so automatic (${auto}) is used.`;
}

function klickLengthNote(c) {
  const k = klickEffective(c);
  const tl = new KT.Timeline(Object.assign({}, k, { rehearseFrom: null }));
  const bar = tl.bar(0);
  const per = bar ? `One measure = ${bar.len.toFixed(2)} s.` : '';
  if (k.untilStopped) return `${per} Plays until stopped (Stop, Stop All or a Stop cue).`;
  const last = k.firstBar + k.length - 1;
  const fit = klickHasTrack(c) && c.klick.trackFit ? (klickTrackBuf(c) ? ' Fitted to the track.' : ' Fits the track once it loads.') : '';
  return `${per} ${k.countIn ? `${k.countIn} count-in + ` : ''}m ${k.firstBar}–${last} = ${fmtTime(tl.total())}.${fit}`;
}

function klickVoiceRow(k, v, label) {
  const vc = k.voices[v];
  return `<div class="f-row"><span class="mi-label">${label}</span>
    <div class="f-inline kl-voice">
      <label class="f-check" title="On / off"><input type="checkbox" data-f="klick.voices.${v}.on" ${vc.on ? 'checked' : ''}></label>
      <select class="mi-select" data-f="klick.voices.${v}.note" title="Pitch">${optionList(KT.NOTE_NAMES.map(n => ({ value: n, label: n })), vc.note)}</select>
      <input class="mi-input" type="number" step="1" min="-60" max="12" data-f="klick.voices.${v}.level" value="${vc.level}" title="Level">
      <span class="mi-label">dB</span>
    </div></div>`;
}

function klickTrackHtml(c) {
  const k = c.klick;
  const srcRow = `<div class="f-row"><span class="mi-label">Source</span>
      <select class="mi-select" data-f="klick.source">${optionList([{ value: 'click', label: 'Click only' }, { value: 'track', label: 'Linked to a track' }], k.source)}</select></div>`;
  if (!klickHasTrack(c)) return srcRow;
  const buf = engine.getBuffer(c.audio.path);
  const st = loadState.get(c.audio.path);
  const len = buf ? fmtTime(buf.duration) : st === 'loading' ? 'loading…' : st === 'error' ? 'can’t load' : '-';
  const mutes = k.mutes.map((m, i) => `<div class="f-row kl-mute"><span class="mi-label">${i ? '' : 'Mute track'}</span>
      <div class="f-inline">
        <span class="mi-label">m</span><input class="mi-input" type="number" step="1" data-f="klick.mutes.${i}.from" value="${m.from}">
        <span class="mi-label">to m</span><input class="mi-input" type="number" step="1" data-f="klick.mutes.${i}.to" value="${m.to}">
        <button class="mi-btn kl-x" data-action="klick-mute-del" data-i="${i}" title="Remove this mute">✕</button>
      </div></div>`).join('');
  return `${srcRow}
      <div class="f-row"><span class="mi-label">Track</span><div class="f-file">${esc(c.audio.path || '(none)')}</div></div>
      <div class="f-note">Length ${len}.</div>
      <div class="f-note kl-help">Saving copies it into the show folder. The track plays with the show (the show side when the click is split).</div>
      <div class="insp-btn-row" style="margin:0 0 12px 120px">
        <button class="mi-btn" data-action="choose-file">Choose File…</button>
        <button class="mi-btn" data-action="klick-detect" ${buf ? '' : 'disabled'} title="Suggest tempo, time signature and where measure ${k.firstBar} starts">Detect tempo</button>
      </div>
      ${klickDetectHtml(c)}
      <div class="f-row"><span class="mi-label">m ${k.firstBar} starts at</span>
        <div class="f-inline"><input class="mi-input" type="number" step="0.001" min="0" data-f="klick.trackAt" value="${k.trackAt}"><span class="mi-label">sec into the file</span></div></div>
      <div class="insp-btn-row kl-nudge" style="margin:-2px 0 10px 120px" title="Nudge where measure ${k.firstBar} starts">
        <button class="mi-btn" data-action="klick-nudge" data-ms="-10">−10 ms</button><button class="mi-btn" data-action="klick-nudge" data-ms="-1">−1</button>
        <button class="mi-btn" data-action="klick-nudge" data-ms="1">+1</button><button class="mi-btn" data-action="klick-nudge" data-ms="10">+10 ms</button>
      </div>
      <div class="f-note kl-help">0 when the file starts right on measure ${k.firstBar}. Music before it (a pickup) plays under the count-in.</div>
      <div class="f-row"><span class="mi-label">Track level</span>
        <div class="f-inline">
          <input class="mi-input" type="number" step="0.5" min="-60" max="12" data-f="audio.level" value="${c.audio.level}">
          <input type="range" min="-60" max="12" step="0.5" data-f="audio.level" value="${c.audio.level}">
        </div></div>
      ${normRowHtml(c)}
      ${mutes}
      <div class="insp-btn-row" style="margin:0 0 6px 120px"><button class="mi-btn" data-action="klick-mute-add">+ Mute range</button></div>
      <div class="f-note kl-help">The track is silent from the start of the first measure to the end of the last; the click keeps going.</div>`;
}

function klickRehearseHtml(c) {
  const k = c.klick;
  return `<div class="f-row"><span class="mi-label">Rehearse from</span>
      <div class="f-inline">
        <span class="mi-label">m</span>
        <input class="mi-input" type="number" step="1" data-f="klick.rehearseFrom" value="${k.rehearseFrom ?? ''}" placeholder="top">
        <button class="mi-btn" data-action="klick-rehearse-clear" ${k.rehearseFrom == null ? 'disabled' : ''}>From the top</button>
      </div></div>
      <div class="f-note kl-help">The count-in plays, then this measure. Shown as ▶ FROM in the cue list so it isn’t left on for the show.</div>`;
}

// ── Tempo / meter changes and holds (Phase 6) ─────────────────────────
function klickChangesHtml(c) {
  const k = c.klick;
  const noteSel = (f, val, list) => `<select class="mi-select" data-f="${f}">${optionList(klickNoteOpts(list), val)}</select>`;
  const rows = k.changes.map((ch, i) => {
    const e = Object.assign({ num: k.num, den: k.den, bpm: k.bpm, tempoNote: k.tempoNote, division: k.division }, ch);
    return `<div class="kl-change">
      <div class="f-row"><span class="mi-label">From m</span>
        <div class="f-inline">
          <input class="mi-input" type="number" step="1" data-f="klick.changes.${i}.bar" value="${ch.bar}">
          <div class="tb-fill"></div>
          <button class="mi-btn kl-x" data-action="klick-change-del" data-i="${i}" title="Remove this change">✕</button>
        </div></div>
      <div class="f-row"><span class="mi-label">Time sig.</span>
        <div class="f-inline kl-meter">
          <input class="mi-input" type="number" step="1" min="1" max="32" data-f="klick.changes.${i}.num" value="${e.num}">
          <span class="kl-slash">/</span>
          <select class="mi-select" data-f="klick.changes.${i}.den">${optionList(KT.DENOMS.map(d => ({ value: d, label: String(d) })), e.den)}</select>
        </div></div>
      <div class="f-row"><span class="mi-label">Tempo</span>
        <div class="f-inline kl-tempo">
          ${noteSel(`klick.changes.${i}.tempoNote`, e.tempoNote, KT.TEMPO_NOTES)}
          <span class="kl-slash">=</span>
          <input class="mi-input" type="number" step="0.5" min="20" max="400" data-f="klick.changes.${i}.bpm" value="${e.bpm}">
          <span class="mi-label">BPM</span>
        </div></div>
      <div class="f-row"><span class="mi-label">Click on</span>${noteSel(`klick.changes.${i}.division`, e.division, KT.CLICK_NOTES)}</div>
    </div>`;
  }).join('');
  const holds = klickHasTrack(c) ? '' : `
      <div class="kl-sub">Holds</div>
      ${k.holds.map((h, i) => `<div class="f-row kl-mute"><span class="mi-label">${i ? '' : 'Hold at'}</span>
        <div class="f-inline">
          <span class="mi-label">m</span><input class="mi-input" type="number" step="1" data-f="klick.holds.${i}.bar" value="${h.bar}">
          <span class="mi-label">beat</span><input class="mi-input" type="number" step="1" min="1" data-f="klick.holds.${i}.beat" value="${h.beat}">
          <button class="mi-btn kl-x" data-action="klick-hold-del" data-i="${i}" title="Remove this hold">✕</button>
        </div></div>`).join('')}
      <div class="insp-btn-row" style="margin:0 0 6px 120px"><button class="mi-btn" data-action="klick-hold-add">+ Hold (fermata)</button></div>
      <div class="f-note kl-help">The click plays that beat, then waits. GO, Space, a pedal or Release in Klick View starts the beat’s time again, so the next click comes one full beat later, in tempo.</div>`;
  return `<div class="insp-section"><div class="insp-section-title">Changes${klickHasTrack(c) ? '' : ' &amp; holds'}</div>
      ${rows || ''}
      <div class="insp-btn-row" style="margin:0 0 6px 120px"><button class="mi-btn" data-action="klick-change-add">+ Tempo / meter change</button></div>
      <div class="f-note kl-help">Each change starts on its measure and stays until the next one. Count-in measures use the first measure’s settings.</div>
      ${holds}
    </div>`;
}

function klickInspectorHtml(c) {
  const k = c.klick;
  const fitted = klickHasTrack(c) && k.trackFit && !!klickTrackBuf(c);
  return `
    <div class="insp-section"><div class="insp-section-title">Klick</div>
      ${klickTrackHtml(c)}
      <div class="f-row"><span class="mi-label">Time sig.</span>
        <div class="f-inline kl-meter">
          <input class="mi-input" type="number" step="1" min="1" max="32" data-f="klick.num" value="${k.num}">
          <span class="kl-slash">/</span>
          <select class="mi-select" data-f="klick.den">${optionList(KT.DENOMS.map(d => ({ value: d, label: String(d) })), k.den)}</select>
        </div></div>
      <div class="f-row"><span class="mi-label">Tempo</span>
        <div class="f-inline kl-tempo">
          <select class="mi-select" data-f="klick.tempoNote" title="The note the tempo counts">${optionList(klickNoteOpts(KT.TEMPO_NOTES), k.tempoNote)}</select>
          <span class="kl-slash">=</span>
          <input class="mi-input" type="number" step="0.5" min="20" max="400" data-f="klick.bpm" value="${k.bpm}">
          <span class="mi-label">BPM</span>
        </div></div>
      <div class="insp-btn-row kl-tap" style="margin:-2px 0 10px 120px">
        <button class="mi-btn" data-action="klick-tap" title="Tap along on the beat (8 or more taps); a 2 s pause starts again">Tap</button>
        <span class="kl-tap-out" data-kl="tap">${klickTapText()}</span>
        <button class="mi-btn" data-action="klick-tap-use" data-kl="tapuse" ${klickTap.bpm() && klickTap.count() >= 4 ? '' : 'disabled'}>Use</button>
      </div>
      <div class="f-row"><span class="mi-label">Click on</span>
        <select class="mi-select" data-f="klick.division">${optionList(klickNoteOpts(KT.CLICK_NOTES), k.division)}</select></div>
      <div class="f-note kl-help">What actually clicks. It can differ from the tempo note: ♩. = 88 in 6/8 can still click eighths.</div>
      <div class="f-row"><span class="mi-label">Grouping</span>
        <input class="mi-input" data-f="klick.grouping" value="${esc(k.grouping)}" placeholder="automatic" spellcheck="false"></div>
      <div class="f-note" data-kl="grouping">${esc(klickGroupingNote(k))}</div>
      <div class="f-note kl-help">Only needed for odd meters, such as 2+2+3 for 7/8. Counted in the time signature’s note; blank = automatic.</div>
      <div class="f-row"><span class="mi-label">Count-in</span>
        <div class="f-inline"><input class="mi-input" type="number" step="1" min="0" max="8" data-f="klick.countIn" value="${k.countIn}"><span class="mi-label">measures</span></div></div>
      <div class="f-row"><span class="mi-label">First measure</span>
        <div class="f-inline"><input class="mi-input" type="number" step="1" min="-99" max="9999" data-f="klick.firstBar" value="${k.firstBar}"><span class="mi-label">number after the count-in</span></div></div>
      ${klickRehearseHtml(c)}
      <div class="f-row"><span class="mi-label">Length</span>
        <div class="f-inline">
          <input class="mi-input" type="number" step="1" min="1" max="9999" data-f="klick.length" value="${fitted ? klickEffective(c).length : k.length}" ${k.untilStopped || fitted ? 'disabled' : ''}>
          <span class="mi-label">measures</span>
          ${klickHasTrack(c)
            ? `<label class="f-check"><input type="checkbox" data-f="klick.trackFit" ${k.trackFit ? 'checked' : ''}> Fit to track</label>`
            : `<label class="f-check"><input type="checkbox" data-f="klick.untilStopped" ${k.untilStopped ? 'checked' : ''}> Until stopped</label>`}
        </div></div>
      <div class="f-note" data-kl="length">${esc(klickLengthNote(c))}</div>
      <div class="f-row"><span class="mi-label">Level</span>
        <div class="f-inline">
          <input class="mi-input" type="number" step="0.5" min="-60" max="12" data-f="klick.level" value="${k.level}">
          <input type="range" min="-60" max="12" step="0.5" data-f="klick.level" value="${k.level}">
        </div></div>
    </div>

    ${klickChangesHtml(c)}

    ${typeof midiOutKlickHtml === 'function' ? midiOutKlickHtml(c) : ''}

    <div class="insp-section"><div class="insp-section-title">Click sound</div>
      <div class="f-row"><span class="mi-label">Sound</span>
        <select class="mi-select" data-f="klick.sound">${optionList(Object.entries(KT.SOUNDS).map(([value, label]) => ({ value, label })), k.sound)}</select></div>
      ${klickVoiceRow(k, 'accent', 'Beat 1')}
      ${klickVoiceRow(k, 'beat', 'Other beats')}
      ${klickVoiceRow(k, 'sub', 'In between')}
      <div class="f-note kl-help">Beat 1 = first beat of each measure. In between = clicks between beats (eighths in 4/4 with Click on = Eighth).</div>
      <div class="f-row"><span class="mi-label">Visual only</span>
        <label class="f-check"><input type="checkbox" data-f="klick.visualOnly" ${k.visualOnly ? 'checked' : ''}> Mute the click; Klick View still shows every beat</label></div>
      <div class="insp-btn-row" style="margin-left:120px">
        <button class="mi-btn" data-action="klick-audition">▶ Audition</button>
        <button class="mi-btn" data-action="klick-view">Klick View</button>
      </div>
      <div class="f-note kl-help">Audition plays through Preview out: two measures of click, or with a track, a count-in and four measures with the track.</div>
    </div>

    <div class="insp-section"><div class="insp-section-title">Klick View</div>
      <div class="f-row"><span class="mi-label">On GO</span>
        <label class="f-check"><input type="checkbox" data-f="klick.openView" ${k.openView ? 'checked' : ''}> Open Klick View when this cue fires</label></div>
      <div class="f-note kl-help">Changes take effect the next time the cue fires. Visual only also changes a running cue at once.</div>
    </div>`;
}

function klickRefreshNotes(c) {
  const g = inspBody.querySelector('[data-kl="grouping"]');
  if (g) g.textContent = klickGroupingNote(c.klick);
  const l = inspBody.querySelector('[data-kl="length"]');
  if (l) l.textContent = klickLengthNote(c);
}

// Returns 'rebuild' when the inspector must be redrawn
function applyKlickField(c, f, v) {
  const k = c.klick;
  const parts = f.split('.');          // klick.<field> or klick.voices.<voice>.<prop>
  let rebuild = null;
  if (parts[1] === 'voices') {
    const vc = k.voices[parts[2]];
    if (!vc) return null;
    vc[parts[3]] = parts[3] === 'on' ? !!v : v;
  } else if (parts[1] === 'changes' || parts[1] === 'holds') {
    const item = k[parts[1]][+parts[2]];
    if (!item) return null;
    if (v === '' || (parts[3] !== 'tempoNote' && parts[3] !== 'division' && !Number.isFinite(parseFloat(v)))) return null;
    item[parts[3]] = ['tempoNote', 'division'].includes(parts[3]) ? v : +v;
    // Stored as typed; the timeline sorts them by measure when it reads them
    klickRefreshNotes(c);
    return null;
  } else if (parts[1] === 'mutes') {
    const m = k.mutes[+parts[2]];
    if (!m) return null;
    m[parts[3]] = v;
    // Keep what's typed until the field is left; order and validity on normalize
    if (v === '' || !Number.isFinite(parseFloat(v))) return null;
  } else {
    const field = parts[1];
    if (['untilStopped', 'visualOnly', 'openView', 'trackFit'].includes(field)) k[field] = !!v;
    else k[field] = v;
    if (['untilStopped', 'source', 'trackFit'].includes(field)) rebuild = 'rebuild';
    if (field === 'source') {
      if (k.source === 'track' && c.audio && c.audio.path) loadAudio(c.audio.path);
      pruneUnusedAudio();
    }
    if (field === 'visualOnly') {
      for (const inst of engine.klickInstances()) if (inst.cueId === c.id) engine.setKlickVisualOnly(inst.id, k.visualOnly);
      klickSendState();
    }
  }
  // Keep the stored settings valid; the box keeps what was typed. If that
  // re-sorts the changes or holds, redraw so each row edits the right one.
  const order = () => k.changes.map(x => x.bar).join() + '|' + k.holds.map(x => x.bar + '.' + x.beat).join();
  const before = order();
  Object.assign(k, KT.normalize(k));
  if (order() !== before) rebuild = 'rebuild';
  klickRefreshNotes(c);
  return rebuild;
}

// Inspector buttons (data-action="klick-…")
function klickInspectorAction(c, action, btn) {
  const k = c.klick;
  if (action === 'klick-audition') { klickAudition(c); return; }
  if (action === 'klick-view') { bridge.klick.open({}); return; }
  if (action === 'klick-mute-add') {
    const last = k.mutes.length ? k.mutes[k.mutes.length - 1].to + 1 : k.firstBar;
    k.mutes.push({ from: last, to: last + 3 });
  } else if (action === 'klick-mute-del') {
    k.mutes.splice(+btn.dataset.i, 1);
  } else if (action === 'klick-rehearse-clear') {
    k.rehearseFrom = null;
  } else if (action === 'klick-change-add') {
    const last = k.changes.length ? k.changes[k.changes.length - 1] : null;
    const bar = (last ? last.bar : k.firstBar) + 8;
    const tl = new KT.Timeline(Object.assign({}, k, { rehearseFrom: null, untilStopped: true, countIn: 0 }));
    const b = tl.bar(Math.max(0, bar - k.firstBar));
    const sh = b ? b.shape : k;
    k.changes.push({ bar, num: sh.num, den: sh.den, bpm: sh.bpm, tempoNote: sh.tempoNote, division: sh.division, grouping: '' });
  } else if (action === 'klick-change-del') {
    k.changes.splice(+btn.dataset.i, 1);
  } else if (action === 'klick-hold-add') {
    const last = k.holds.length ? k.holds[k.holds.length - 1].bar : k.firstBar + 3;
    k.holds.push({ bar: last + (k.holds.length ? 4 : 0), beat: 1 });
  } else if (action === 'klick-hold-del') {
    k.holds.splice(+btn.dataset.i, 1);
  } else if (action === 'klick-detect') {
    klickRunDetect(c); return;
  } else if (action === 'klick-detect-use' || action === 'klick-detect-use-alt') {
    const r = klickDetect && klickDetect.cueId === c.id ? klickDetect.result : null;
    if (!r || !r.ok) return;
    k.bpm = r.bpm; k.tempoNote = 'q'; k.num = r.num; k.den = r.den;
    if (k.division !== 'q' && k.division !== 'e') k.division = 'q';
    k.trackAt = action === 'klick-detect-use-alt' && r.altTrackAt != null ? r.altTrackAt : r.trackAt;
    k.grouping = '';
    klickDetect = null;
    toast('Tempo set. Check it with Audition.', 'ok');
  } else if (action === 'klick-detect-close') {
    klickDetect = null;
  } else if (action === 'klick-nudge') {
    k.trackAt = Math.max(0, Math.round((k.trackAt + (+btn.dataset.ms) / 1000) * 1000) / 1000);
  } else if (action === 'klick-tap') {
    klickTap.tap(performance.now());
    const out = inspBody.querySelector('[data-kl="tap"]');
    if (out) out.textContent = klickTapText();
    const use = inspBody.querySelector('[data-kl="tapuse"]');
    if (use) use.disabled = !(klickTap.bpm() && klickTap.count() >= 4);
    return;
  } else if (action === 'klick-tap-use') {
    const b = klickTap.bpm();
    if (!b) return;
    k.bpm = Math.round(b * 2) / 2;
    klickTap.reset();
  } else return;
  Object.assign(k, KT.normalize(k));
  markDirty();
  renderCueList(); renderStandby(); buildInspector();
}

// ── Tempo detection + tap (Phase 5) ───────────────────────────────────
let klickDetect = null;      // { cueId, busy, result }
const klickTap = new MiKlickDetect.TapTempo();

function klickTapText() {
  const b = klickTap.bpm(), n = klickTap.count();
  if (!n) return 'Tap along with the track';
  if (!b) return '1 tap…';
  return `${b.toFixed(1)} BPM · ${n} taps${n < 8 ? ' (8+ is steadier)' : ''}`;
}

function klickDetectHtml(c) {
  const d = klickDetect && klickDetect.cueId === c.id ? klickDetect : null;
  if (!d) return '';
  if (d.busy) return `<div class="kl-detect"><div class="kl-detect-head">Detecting…</div><div class="f-note" style="margin:0">Reading the track.</div></div>`;
  const r = d.result;
  if (!r.ok) return `<div class="kl-detect"><div class="kl-detect-head">Couldn’t find a steady beat</div>
      <div class="kl-detect-note">${esc(r.reason || '')}</div>
      <div class="kl-detect-btns"><button class="mi-btn" data-action="klick-detect-close">OK</button></div></div>`;
  const conf = { high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence' }[r.confidence];
  return `<div class="kl-detect ${r.confidence}">
      <div class="kl-detect-head">♩ = ${+r.bpm.toFixed(2)} · ${r.num}/${r.den} · m 1 at ${r.trackAt.toFixed(3)} s <span class="kl-conf">${conf}</span></div>
      <div class="kl-detect-note">${r.notes.map(esc).join('<br>')}</div>
      <div class="kl-detect-btns">
        <button class="mi-btn mi-btn-go" data-action="klick-detect-use">Use this</button>
        ${r.altTrackAt != null ? `<button class="mi-btn" data-action="klick-detect-use-alt" title="Same tempo, measure 1 where the music starts">Use, m 1 at ${r.altTrackAt.toFixed(3)} s</button>` : ''}
        <button class="mi-btn" data-action="klick-detect-close">Dismiss</button>
      </div></div>`;
}

async function klickRunDetect(c) {
  const buf = klickTrackBuf(c);
  if (!buf) { toast('The track isn’t loaded yet.', 'err'); return; }
  klickDetect = { cueId: c.id, busy: true };
  buildInspector();
  await new Promise(r => setTimeout(r, 30));          // let "Detecting…" show
  let bext = null;
  if (/\.wave?$/i.test(c.audio.path)) {
    try {
      const bytes = await bridge.readMedia(c.audio.path);
      bext = MiKlickDetect.parseBext(bytes);
    } catch (_) {}
  }
  let result;
  try {
    const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
    result = MiKlickDetect.detect(chans, buf.sampleRate, bext);
  } catch (err) {
    result = { ok: false, reason: cleanErr(err) };
  }
  if (!klickDetect || klickDetect.cueId !== c.id) return;     // dismissed meanwhile
  klickDetect = { cueId: c.id, busy: false, result };
  if (cueById(standbyId) === c && inspectorOpen) buildInspector();
}

// ── Audition (two measures, through Preview out) ──────────────────────
function klickAudition(c) {
  const was = [...previewEngine.instances.values()].some(i => i.cueId === '__klick' && !i.stopping);
  stopPreview(0);
  if (was) return;
  previewEngine.resume().catch(() => {});
  try {
    const buf = klickTrackBuf(c);
    if (buf) {
      // With a track: one count-in measure, then four measures with the track,
      // from the rehearsal measure if one is set (checks tempo and m 1 together)
      const k = klickEffective(c);
      const from = k.rehearseFrom != null && k.rehearseFrom > k.firstBar ? k.rehearseFrom : k.firstBar;
      const last = Math.min(k.firstBar + k.length - 1, from + 3);
      previewEngine.playKlick({
        cueId: '__klick',
        klick: Object.assign({}, k, { countIn: 1, rehearseFrom: from, length: last - k.firstBar + 1, untilStopped: false, trackFit: false, visualOnly: false }),
        track: { buffer: buf, levelDb: normLevel(c) }
      });
    } else {
      previewEngine.playKlick({
        cueId: '__klick',
        klick: Object.assign({}, c.klick, { countIn: 0, length: 2, untilStopped: false, visualOnly: false })
      });
    }
  } catch (err) {
    toast('Audition failed: ' + cleanErr(err), 'err');
  }
  updatePreviewBtn();
}

// ── Header button ─────────────────────────────────────────────────────
document.getElementById('btnKlickView').addEventListener('click', () => { klickClosePop(); bridge.klick.open({}); });

// ── Click routing (Phase 2) ───────────────────────────────────────────
// Saved like Out: in the show (settings.klickRoute) with a per-computer
// fallback, and the device matched by name since IDs differ per computer.
//   { mode: 'mix' | 'clickL' | 'clickR' | 'device', deviceLabel, offsetMs }
const klickRouteSel = document.getElementById('klickRouteSelect');
const klickOffsetBtn = document.getElementById('btnKlickRoute');   // header button: opens the Click output pop-up
const klickPop = document.getElementById('klickOffsetPop');
const KLICK_ROUTE_PREF = 'micue.klickRoute';
const KLICK_ROUTE_LABEL = { mix: 'With show', clickL: 'Click in left · show in right', clickR: 'Click in right · show in left' };

function klickRouteDefault() { return { mode: 'mix', deviceLabel: '', offsetMs: 0 }; }
function klickReadPref() {
  try { return Object.assign(klickRouteDefault(), JSON.parse(localStorage.getItem(KLICK_ROUTE_PREF) || '{}')); }
  catch (_) { return klickRouteDefault(); }
}
function klickWritePref(r) {
  try { localStorage.setItem(KLICK_ROUTE_PREF, JSON.stringify(r)); } catch (_) {}
}
function klickWantedRoute() {
  const r = show.settings && show.settings.klickRoute;
  return r && typeof r === 'object' ? Object.assign(klickRouteDefault(), r) : klickReadPref();
}

let klickRouteNow = klickRouteDefault();   // what's actually in effect

function klickFillRoute() {
  const devOpts = outputs.map((d, i) => {
    const label = d.label || (d.deviceId === 'default' ? 'System default' : `Output ${i + 1}`);
    return `<option value="dev:${esc(d.deviceId)}">Device: ${esc(label)}</option>`;
  }).join('');
  klickRouteSel.innerHTML =
    Object.entries(KLICK_ROUTE_LABEL).map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('') +
    (devOpts ? `<optgroup label="Click on its own device">${devOpts}</optgroup>` : '');
  klickShowRoute();
}

function klickShowRoute() {
  const r = klickRouteNow;
  let val = r.mode;
  if (r.mode === 'device') {
    const d = outputs.find(o => o.label === r.deviceLabel);
    val = d ? 'dev:' + d.deviceId : 'mix';
  }
  if ([...klickRouteSel.options].some(o => o.value === val)) klickRouteSel.value = val;
  const desc = r.mode === 'device' ? `Click on “${r.deviceLabel || 'another device'}”, offset ${r.offsetMs > 0 ? '+' : ''}${r.offsetMs} ms. The show stays in stereo on Out.`
    : r.mode === 'mix' ? 'The click plays with the show on Out.'
    : `Click in the ${r.mode === 'clickL' ? 'left' : 'right'} of Out; everything else MiKue plays is mono in the ${r.mode === 'clickL' ? 'right' : 'left'}.`;
  document.getElementById('klickRouteNote').textContent = desc;
  klickOffsetBtn.title = 'MiKlick: Klick View and click output. ' + desc;
  klickOffsetBtn.textContent = 'Klick · ' + ({ mix: 'Mix', clickL: 'L', clickR: 'R', device: 'Device' }[r.mode] || 'Mix');
  klickOffsetBtn.classList.toggle('active', r.mode !== 'mix');
  klickPop.classList.toggle('device', r.mode === 'device');
  // Meters: in split mode they show the two feeds, not left/right of a stereo mix
  const labels = document.querySelectorAll('.meter-row .mi-label');
  const split = r.mode === 'clickL' || r.mode === 'clickR';
  const names = !split ? ['L', 'R'] : r.mode === 'clickL' ? ['Click', 'Show'] : ['Show', 'Click'];
  labels.forEach((el, i) => { el.textContent = names[i]; });
  document.querySelector('.meters').classList.toggle('split', split);
}

async function klickSetRoute(r, quiet) {
  let deviceId = '';
  if (r.mode === 'device') {
    const d = outputs.find(o => o.label === r.deviceLabel);
    if (!d) {
      if (!quiet || (show.settings && show.settings.klickRoute)) toast(`Click device “${r.deviceLabel}” isn’t connected. The click plays with the show.`, 'err');
      r = Object.assign({}, r, { mode: 'mix' });
    } else {
      deviceId = d.deviceId === 'default' ? '' : d.deviceId;
    }
  }
  try {
    await engine.setKlickRouting(r.mode, deviceId, r.offsetMs);
    klickRouteNow = r;
  } catch (err) {
    toast('Couldn’t route the click: ' + cleanErr(err), 'err');
    await engine.setKlickRouting('mix', '', r.offsetMs).catch(() => {});
    klickRouteNow = Object.assign({}, r, { mode: 'mix' });
  }
  klickShowRoute();
  return klickRouteNow;
}

// On start, New and Open (from applySavedOutput)
async function klickApplyRoute() {
  await klickSetRoute(klickWantedRoute(), true);
}

function klickSaveRoute(r) {
  const keep = { mode: r.mode, deviceLabel: r.deviceLabel || '', offsetMs: r.offsetMs || 0 };
  show.settings.klickRoute = keep;
  klickWritePref(keep);
  markDirty();
}

klickRouteSel.addEventListener('change', async () => {
  const v = klickRouteSel.value;
  const r = Object.assign({}, klickRouteNow);
  if (v.startsWith('dev:')) {
    const d = outputs.find(o => o.deviceId === v.slice(4));
    r.mode = 'device';
    r.deviceLabel = d ? d.label : '';
  } else {
    r.mode = v;
  }
  const got = await klickSetRoute(r, false);
  klickSaveRoute(got);
});

// ── Click offset pop-up ───────────────────────────────────────────────
const offNum = document.getElementById('klickOffsetNum');
const offRange = document.getElementById('klickOffsetRange');
let klickTestStop = null;

function klickOpenPop() {
  offNum.value = klickRouteNow.offsetMs;
  offRange.value = klickRouteNow.offsetMs;
  const b = klickOffsetBtn.getBoundingClientRect();
  klickPop.style.top = Math.round(b.bottom + 8) + 'px';
  klickPop.style.left = Math.round(Math.max(12, Math.min(window.innerWidth - 372, b.left))) + 'px';
  klickPop.classList.add('open');
}
function klickClosePop() {
  klickPop.classList.remove('open');
  if (klickTestStop) { klickTestStop(); klickTestStop = null; }
}
function klickSetOffset(v) {
  const ms = Math.round(Math.max(-500, Math.min(500, parseFloat(v) || 0)));
  const r = Object.assign({}, klickRouteNow, { offsetMs: ms });
  klickRouteNow = r;
  engine._klickRoute().offsetMs = ms;       // clicks after this use it; no rewiring needed
  klickSaveRoute(r);
  klickShowRoute();
  return ms;
}

klickOffsetBtn.addEventListener('click', () => klickPop.classList.contains('open') ? klickClosePop() : klickOpenPop());
document.getElementById('btnKlickPopClose').addEventListener('click', klickClosePop);
offNum.addEventListener('input', () => { if (offNum.value !== '' && offNum.value !== '-') offRange.value = klickSetOffset(offNum.value); });
offRange.addEventListener('input', () => { offNum.value = klickSetOffset(offRange.value); });
document.getElementById('btnKlickTest').addEventListener('click', () => {
  if (klickTestStop) klickTestStop();
  engine.resume().catch(() => {});
  klickTestStop = engine.klickAlignTest(4);
});
// Outside click closes it
document.addEventListener('pointerdown', e => {
  if (klickPop.classList.contains('open') && !klickPop.contains(e.target) && e.target !== klickOffsetBtn) klickClosePop();
}, true);

// app.js may have listed the outputs before this file loaded
klickFillRoute();
klickApplyRoute();

// ── Help text toggle (inspector header) ───────────────────────────────
// Explanations under the Klick settings show only while Help is on.
// Notes that report a value (length, grouping, detect result) always show.
// On by default; the choice is saved with the show (settings.klickHelp) and
// remembered on this computer for new shows.
const klickHelpBtn = document.getElementById('btnKlickHelp');
function klickHelpOn() {
  if (show.settings && typeof show.settings.klickHelp === 'boolean') return show.settings.klickHelp;
  try { const v = localStorage.getItem('micue.klickHelp'); if (v === '0' || v === '1') return v === '1'; } catch (_) {}
  return true;
}
function klickShowHelpState() {
  const on = klickHelpOn();
  document.getElementById('inspector').classList.toggle('kl-help-on', on);
  klickHelpBtn.classList.toggle('on', on);
  klickHelpBtn.title = on ? 'Hide the help text' : 'Show help text under the Klick settings';
}
klickHelpBtn.addEventListener('click', () => {
  const on = !klickHelpOn();
  show.settings.klickHelp = on;
  try { localStorage.setItem('micue.klickHelp', on ? '1' : '0'); } catch (_) {}
  markDirty();
  klickShowHelpState();
});
klickShowHelpState();
// Only Klick cues have the switch
setInterval(() => {
  const c = inspectorOpen ? cueById(inspBody.dataset.cue) : null;
  klickHelpBtn.classList.toggle('hidden', !(c && c.type === 'klick'));
  if (klickHelpBtn.classList.contains('on') !== klickHelpOn()) klickShowHelpState();   // a show was opened
}, 250);
