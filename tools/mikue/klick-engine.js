'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKue: Klick engine (MiKlick)
   Adds Klick playback to MiCueEngine without changing cue-engine.js.

   A running Klick cue is an ordinary engine instance: a silent
   ConstantSource carries its lifetime (start, scheduled stop, onended).
   So Stop All, Stop cues, the Playing panel, Follow and the remote all
   handle it as they do an audio cue. On top of that a small scheduler
   plays the click sounds ~150 ms ahead of time, through a per-cue level
   gain into the click bus.

   Click routing (Phase 2), set per engine with setKlickRouting():
     mix     click bus -> master (with the show)
     clickL  click (mono) on the left, show (summed to mono) on the right
     clickR  the same, sides swapped
     device  click on its own audio context on another device; click
             times are mapped across through both outputs' timestamps,
             plus an offset (ms) to line the devices up by ear

   Click sounds are made here, not loaded: two plain clicks (sine, beep)
   and five modelled percussion sounds (woodblock, cowbell, rimshot,
   clave, hi-hat), each built at the pitch of the voice that uses it.
   ════════════════════════════════════════════════════════════════════ */

(() => {

const T = window.MiKlickTime;
const LOOKAHEAD = 0.15;     // seconds of clicks scheduled ahead
const TICK_MS   = 25;
const START_LEAD = 0.06;    // GO → first click
// Click on its own device (2026-12-18): at GO, wait this long at most for
// that device's audio to be running before the first click; a timestamp
// older than this many ms is not trusted for mapping click times across.
const DEV_WAIT_MAX = 0.5;
const STAMP_MAX_AGE_MS = 200;
// Song to song (2026-12-18): a GO while a click is running lets that click
// finish its beat; the new cue's first click lands where its next click
// would have been, if that is within this many seconds.
const HANDOFF_MAX = 1.5;

// ── Sound making ─────────────────────────────────────────────────────
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 * 2 - 1; };
}

// RBJ biquad, run in place
function biquad(x, type, f, Q, sr) {
  const w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, cs = Math.cos(w), al = Math.sin(w) / (2 * Q);
  let b0, b1, b2;
  if (type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; }
  else { b0 = al; b1 = 0; b2 = -al; }                     // band-pass, 0 dB peak
  const a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}

const sq = (ph) => (Math.sin(ph) >= 0 ? 1 : -1);

// Each maker returns samples for one hit at pitch f (Hz)
const MAKERS = {
  sine(sr, f) {
    const n = Math.round(sr * 0.035), d = new Float32Array(n);
    for (let i = 0; i < n; i++) { const t = i / sr; d[i] = Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 0.008); }
    return d;
  },
  beep(sr, f) {
    const n = Math.round(sr * 0.06), d = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const env = Math.min(1, t / 0.001) * Math.exp(-t / 0.022);
      d[i] = (0.55 * sq(2 * Math.PI * f * t) + 0.45 * Math.sin(2 * Math.PI * f * t)) * env;
    }
    return d;
  },
  woodblock(sr, f) {
    const n = Math.round(sr * 0.12), d = new Float32Array(n), r = rng(11);
    const noise = new Float32Array(n);
    for (let i = 0; i < n; i++) noise[i] = r() * Math.exp(-(i / sr) / 0.0015);
    biquad(noise, 'bp', f * 2.2, 1.2, sr);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      d[i] = Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 0.028)
           + 0.45 * Math.sin(2 * Math.PI * f * 2.76 * t) * Math.exp(-t / 0.011)
           + 2.2 * noise[i];
    }
    return d;
  },
  cowbell(sr, f) {
    const n = Math.round(sr * 0.32), d = new Float32Array(n);
    const lo = f * 0.675;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      d[i] = 0.5 * sq(2 * Math.PI * lo * t) + 0.5 * sq(2 * Math.PI * f * t);
    }
    biquad(d, 'bp', f * 1.05, 1.6, sr);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      d[i] *= Math.min(1, t / 0.0008) * (0.75 * Math.exp(-t / 0.045) + 0.25 * Math.exp(-t / 0.18));
    }
    return d;
  },
  rimshot(sr, f) {
    const n = Math.round(sr * 0.08), d = new Float32Array(n), r = rng(23);
    const noise = new Float32Array(n);
    for (let i = 0; i < n; i++) noise[i] = r() * Math.exp(-(i / sr) / 0.007);
    biquad(noise, 'bp', f * 1.9, 0.9, sr);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      d[i] = 0.8 * Math.sin(2 * Math.PI * f * 0.52 * t) * Math.exp(-t / 0.012)
           + 0.6 * Math.sin(2 * Math.PI * f * 1.71 * t) * Math.exp(-t / 0.006)
           + 2.5 * noise[i];
    }
    return d;
  },
  clave(sr, f) {
    const n = Math.round(sr * 0.08), d = new Float32Array(n);
    const fc = Math.min(f * 2.5, sr * 0.4);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      d[i] = Math.min(1, t / 0.0004) * Math.sin(2 * Math.PI * fc * t) * Math.exp(-t / 0.017);
    }
    return d;
  },
  hihat(sr, f) {
    const n = Math.round(sr * 0.09), d = new Float32Array(n), r = rng(37);
    const ratios = [2.0, 3.0, 4.16, 5.43, 6.79, 8.21];
    const base = f * 0.32;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let m = 0;
      for (const k of ratios) m += sq(2 * Math.PI * base * k * t);
      d[i] = 0.5 * r() + 0.08 * m;
    }
    biquad(d, 'hp', Math.min(f * 7, sr * 0.42), 0.7, sr);
    for (let i = 0; i < n; i++) { const t = i / sr; d[i] *= Math.exp(-t / 0.022); }
    return d;
  }
};

function normalizePeak(d, peak) {
  let m = 0;
  for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > m) m = v; }
  if (m > 0) for (let i = 0; i < d.length; i++) d[i] *= peak / m;
  // 2 ms fade at the end so a cut tail never clicks
  const fade = Math.min(d.length, 96);
  for (let i = 0; i < fade; i++) d[d.length - 1 - i] *= i / fade;
  return d;
}

// One cache per audio context
const soundCaches = new WeakMap();
function clickBuffer(ctx, sound, note) {
  let cache = soundCaches.get(ctx);
  if (!cache) { cache = new Map(); soundCaches.set(ctx, cache); }
  const key = sound + '|' + note;
  let buf = cache.get(key);
  if (!buf) {
    const f = T.noteHz(note) || 988;
    const make = MAKERS[sound] || MAKERS.sine;
    const data = normalizePeak(make(ctx.sampleRate, f), 0.9);
    buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
    buf.copyToChannel(data, 0);
    cache.set(key, buf);
  }
  return buf;
}

const dbToGain = db => (!Number.isFinite(db) || db <= -60 ? 0 : Math.pow(10, db / 20));

// ── Engine additions ─────────────────────────────────────────────────
const P = window.MiCueEngine.prototype;

// opts: { cueId, klick (cue settings; copied), startAt (seconds into the timeline, default 0),
//         track: { buffer, levelDb } for a linked track (plays on the show side, like an audio cue) }
P.playKlick = function (opts) {
  const ctx = this.ctx;
  const k = T.normalize(JSON.parse(JSON.stringify(opts.klick || {})));
  const tl = new T.Timeline(k);
  const total = tl.total();
  const startAt = Math.max(0, opts.startAt || 0);
  if (tl.finite && startAt >= total) throw new Error('Nothing left to play.');

  const kr = this._klickRoute();
  // Click on its own device (2026-12-18): if that device's audio isn't
  // running yet, the cue stands at its start until it is (DEV_WAIT_MAX at
  // most; see _klickSchedule). Clicks placed against a stopped clock all
  // play at once when it starts: the quick double first beat.
  const devWait = kr.mode === 'device' && !!kr.dev && kr.dev.ctx.state !== 'running' && kr.dev.ctx.state !== 'closed';
  if (devWait) kr.dev.ctx.resume().catch(() => {});
  let t0 = ctx.currentTime + (devWait ? START_LEAD : this._klickStartLead());
  // Started by the GO that is handing off from a running click (beginKlickHandoff)
  const ho = this._handoff;
  if (ho && !devWait && ho.at > t0) t0 = ho.at;
  const src = ctx.createConstantSource();     // silent: carries the cue's lifetime
  src.offset.value = 0;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, ctx.currentTime);
  src.connect(env);
  env.connect(this.master);

  // For the shared timing model: one "pass" = the whole cue (or one
  // measure, repeating, for Until stopped, so the Playing bar moves).
  const segLen = tl.finite ? total : tl.bar(0).len;
  const inst = {
    id: this._nextId++,
    cueId: opts.cueId,
    path: null,
    src, env, buf: null,
    t0: t0 - startAt,          // = timeline position 0, so elapsed/progress read as position
    anchor: t0 - startAt, passBase: 0,
    start: 0, end: segLen, segLen,
    playCount: tl.finite ? 1 : 0, infinite: !tl.finite,
    levelGain: dbToGain(k.level),
    fadeIn: 0, fadeOut: 0, eachPass: false,
    ramps: [{ from: 0, to: 0, t0: ctx.currentTime, dur: 0 }],
    sched: new Map(),
    manualUntil: 0,
    stopping: false,
    klick: { k, tl, cursor: tl.cursorAt(startAt), sources: [], visualOnly: k.visualOnly, timer: null, track: null,
             waitDev: devWait ? { startAt, until: ctx.currentTime + DEV_WAIT_MAX } : null }
  };

  // Hold points (click-only cues): the click stops after the held beat
  inst.klick.holds = (k.source === 'track' && opts.track) ? [] : tl.holdTimes();
  inst.klick.holdIdx = inst.klick.holds.findIndex(h => h.t >= startAt - 1e-6);
  if (inst.klick.holdIdx < 0) inst.klick.holdIdx = inst.klick.holds.length;
  inst.klick.held = null;

  if (opts.track && opts.track.buffer && k.source === 'track') {
    const place = tl.trackPlacement();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(this.master);
    inst.klick.track = {
      buf: opts.track.buffer, gain, src: null,
      level: dbToGain(opts.track.levelDb ?? 0),
      zero: place.zero, startPos: place.startPos,
      mutes: tl.muteRanges()
    };
  }

  src.start(t0);
  this._rampEnvelope(inst, inst.levelGain, 0, t0, 0);

  src.onended = () => {
    clearInterval(inst._tick);
    clearInterval(inst.klick.timer);
    const tr = inst.klick.track;
    if (tr) { try { if (tr.src) tr.src.stop(); } catch (_) {} setTimeout(() => { try { tr.gain.disconnect(); } catch (_) {} }, 100); }
    if (!this.instances.has(inst.id)) return;
    this.instances.delete(inst.id);
    try { inst.env.disconnect(); } catch (_) {}
    if (typeof this.onInstanceEnd === 'function') this.onInstanceEnd(inst, !inst.stopping);
  };

  this.instances.set(inst.id, inst);
  this._scheduleStopAtEnd(inst);
  this._tickInstance(inst);
  inst._tick = setInterval(() => this._tickInstance(inst), 100);
  if (!devWait) this._klickTrackStart(inst, startAt);   // waiting: the track starts with the first click
  this._klickSchedule(inst);
  inst.klick.timer = setInterval(() => this._klickSchedule(inst), TICK_MS);
  return inst;
};

// Lead from now to the first click (2026-12-18). With the click on its own
// device, long enough that the first click still lies ahead on that
// device's clock (its output can run later than the show's), so it is
// neither dropped nor played late and bunched with the second.
P._klickStartLead = function () {
  const out = this._klickOut();
  if (out.ctx === this.ctx || out.ctx.state !== 'running') return START_LEAD;
  const first = out.map(this.ctx.currentTime + START_LEAD);
  const short = (out.ctx.currentTime + 0.02) - first;
  return START_LEAD + Math.max(0, Math.min(DEV_WAIT_MAX, short));
};

// until (optional, 2026-12-18): place clicks up to this time now, past the usual lookahead
P._klickSchedule = function (inst, until) {
  const kl = inst.klick;
  if (!kl || inst.stopping || !this.instances.has(inst.id)) { if (kl) clearInterval(kl.timer); return; }
  const ctx = this.ctx;
  const now = ctx.currentTime;
  const horizon = until != null ? Math.max(now + LOOKAHEAD, until - 1e-4) : now + LOOKAHEAD;
  kl.sources = kl.sources.filter(s => s.at > s.ctx.currentTime - 0.5);
  // Waiting at GO for the click device (2026-12-18): stand at the start,
  // then start from it with a fresh lead once that device is running
  if (kl.waitDev) {
    const w = kl.waitDev;
    const kr = this._klickRoute();
    const d = kr.mode === 'device' && kr.dev ? kr.dev.ctx : null;
    const up = !d || d.state === 'running' || d.state === 'closed';
    if (!up && now < w.until) {
      inst.anchor = now + START_LEAD - w.startAt;
      inst.t0 = inst.anchor;
      inst.sched.clear();
      this._scheduleStopAtEnd(inst);
      return;
    }
    kl.waitDev = null;
    inst.anchor = now + this._klickStartLead() - w.startAt;
    inst.t0 = inst.anchor;
    inst.passBase = 0;
    inst.sched.clear();
    kl.cursor = kl.tl.cursorAt(w.startAt);
    this._scheduleStopAtEnd(inst);
    this._klickTrackStart(inst, w.startAt);
    if (typeof this.onKlickRetime === 'function') this.onKlickRetime(inst);
  }
  // Held: the timeline stands still (its end keeps moving away)
  if (kl.held) {
    inst.anchor = now - kl.held.pos;
    inst.t0 = inst.anchor;
    inst.sched.clear();
    this._scheduleStopAtEnd(inst);
    return;
  }
  const hold = kl.holds[kl.holdIdx];
  if (hold && now >= inst.anchor + hold.t + 0.02) {
    kl.held = { pos: hold.t, bar: hold.bar, beat: hold.beat };
    if (typeof this.onKlickHold === 'function') this.onKlickHold(inst, true);
    return;
  }
  const out = this._klickOut();                 // { ctx, map(when) } for where clicks go now
  // Click device not running (2026-12-18): place nothing against its stopped
  // clock (those clicks would all play at once when it starts). Ask it to
  // start; clicks that pass meanwhile are skipped below, as after a seek.
  if (out.ctx !== ctx && out.ctx.state !== 'running') {
    const kr = this._klickRoute();
    const pn = performance.now();
    if (out.ctx.state !== 'closed' && !(kr.devResumeAt > pn - 250)) { kr.devResumeAt = pn; out.ctx.resume().catch(() => {}); }
    return;
  }
  const lvl = this._klickLevelNode(inst, out.ctx);

  for (let guard = 0; guard < 256; guard++) {
    const bar = kl.tl.bar(kl.cursor.bar);
    if (!bar) return;                                       // past the end
    const click = bar.shape.clicks[kl.cursor.click];
    if (!click) { kl.cursor = { bar: kl.cursor.bar + 1, click: 0 }; continue; }
    const when = inst.anchor + bar.t + click.t;
    if (when > horizon) return;
    if (hold && bar.t + click.t > hold.t + 1e-6) return;      // nothing past a hold until it's released
    kl.cursor = { bar: kl.cursor.bar, click: kl.cursor.click + 1 };
    if (when < now - 0.005) continue;                       // already gone (after a seek)
    if (kl.visualOnly) continue;
    const v = kl.k.voices[click.kind];
    if (!v || !v.on) continue;
    const octx = out.ctx;
    const at = out.map(when);
    if (at < octx.currentTime - 0.005) continue;
    const s = octx.createBufferSource();
    s.buffer = clickBuffer(octx, kl.k.sound, v.note);
    const g = octx.createGain();
    g.gain.value = dbToGain(v.level);
    s.connect(g);
    g.connect(lvl);
    s.start(Math.max(at, octx.currentTime));
    s.onended = () => { try { g.disconnect(); } catch (_) {} };
    kl.sources.push({ node: s, when, at, ctx: octx });
  }
};

// ── Click routing ─────────────────────────────────────────────────────
function monoNode(ctx) {
  const n = ctx.createGain();
  n.channelCount = 1; n.channelCountMode = 'explicit'; n.channelInterpretation = 'speakers';
  return n;
}

// Output timestamp: maps context time to the moment it is heard
// (2026-12-18) Only a fresh stamp from a running context is used; an old one
// (the output paused or restarting) would put click times in the wrong place.
function stampOk(ctx, ts) {
  return !!ts && ts.contextTime > 0 && ts.performanceTime > 0 && ctx.state === 'running' &&
         Math.abs(performance.now() - ts.performanceTime) < STAMP_MAX_AGE_MS;
}
function outStamp(ctx) {
  try {
    const ts = ctx.getOutputTimestamp();
    if (stampOk(ctx, ts)) return ts;
  } catch (_) {}
  return { contextTime: ctx.currentTime, performanceTime: performance.now() + (ctx.outputLatency || ctx.baseLatency || 0) * 1000 };
}

P._klickRoute = function () {
  if (!this._kr) {
    const bus = this.ctx.createGain();
    bus.connect(this.master);
    this._kr = { mode: 'mix', bus, split: null, dev: null, offsetMs: 0 };
  }
  return this._kr;
};

// Where clicks go right now, and how to turn a main-context time into a time there
P._klickOut = function () {
  const kr = this._klickRoute();
  if (kr.mode === 'device' && kr.dev && kr.dev.ctx.state !== 'closed') {
    const a = this.ctx, b = kr.dev.ctx;
    return {
      ctx: b, bus: kr.dev.bus,
      map: (when) => {
        const sa = outStamp(a), sb = outStamp(b);
        const heardMs = sa.performanceTime + (when - sa.contextTime) * 1000 + kr.offsetMs;
        return sb.contextTime + (heardMs - sb.performanceTime) / 1000;
      }
    };
  }
  return { ctx: this.ctx, bus: kr.bus, map: (when) => when };
};

// Per-cue level node in a given context (made on first use there)
P._klickLevelNode = function (inst, ctx) {
  const kl = inst.klick;
  if (!kl.levels) kl.levels = new Map();
  let g = kl.levels.get(ctx);
  if (!g) {
    g = ctx.createGain();
    g.gain.value = inst.levelGain;
    const kr = this._klickRoute();
    g.connect(ctx === this.ctx ? kr.bus : kr.dev.bus);
    kl.levels.set(ctx, g);
  }
  return g;
};

function teardownSplit(eng, kr) {
  if (!kr.split) return;
  const sp = kr.split;
  for (const n of [sp.showMono, sp.clickMono, sp.merger]) { try { n.disconnect(); } catch (_) {} }
  try { eng.master.disconnect(sp.showMono); } catch (_) {}
  try { kr.bus.disconnect(); } catch (_) {}
  // Back to the normal path, meters on the master again
  eng.master.connect(eng.ctx.destination);
  try { eng.master.connect(eng.splitter); } catch (_) {}
  kr.split = null;
}

// mode: 'mix' | 'clickL' | 'clickR' | 'device'; deviceId for 'device' ('' = system default)
P.setKlickRouting = async function (mode, deviceId, offsetMs) {
  const kr = this._klickRoute();
  const ctx = this.ctx;
  kr.offsetMs = Number.isFinite(+offsetMs) ? Math.max(-500, Math.min(500, +offsetMs)) : kr.offsetMs;
  if (!['mix', 'clickL', 'clickR', 'device'].includes(mode)) mode = 'mix';

  // The device context is made (and its output chosen) before any rewiring,
  // so a refused device leaves the routing as it was.
  if (mode === 'device') {
    if (!kr.dev || kr.dev.ctx.state === 'closed') {
      const dctx = new AudioContext({ latencyHint: 'interactive' });
      const dbus = dctx.createGain();
      dbus.connect(dctx.destination);
      kr.dev = { ctx: dctx, bus: dbus };
    }
    if (typeof kr.dev.ctx.setSinkId !== 'function') throw new Error('Output selection not supported');
    if (kr.dev.ctx.sinkId !== (deviceId || '')) await kr.dev.ctx.setSinkId(deviceId || '');
    if (kr.dev.ctx.state !== 'running') kr.dev.ctx.resume().catch(() => {});
  }

  teardownSplit(this, kr);
  try { kr.bus.disconnect(); } catch (_) {}

  if (mode === 'clickL' || mode === 'clickR') {
    const sp = { showMono: monoNode(ctx), clickMono: monoNode(ctx), merger: ctx.createChannelMerger(2) };
    const clickSide = mode === 'clickL' ? 0 : 1;
    try { this.master.disconnect(ctx.destination); } catch (_) {}
    try { this.master.disconnect(this.splitter); } catch (_) {}
    this.master.connect(sp.showMono);
    sp.showMono.connect(sp.merger, 0, 1 - clickSide);
    kr.bus.connect(sp.clickMono);
    sp.clickMono.connect(sp.merger, 0, clickSide);
    sp.merger.connect(ctx.destination);
    sp.merger.connect(this.splitter);          // meters show the two sides as they leave
    kr.split = sp;
  } else {
    kr.bus.connect(this.master);               // mix; in device mode the bus just goes unused
  }
  kr.mode = mode;

  // Running cues keep going: their next clicks follow the new route
  for (const inst of this.instances.values()) {
    if (!inst.klick) continue;
    const now = this.ctx.currentTime;
    for (const s of inst.klick.sources) if (s.at > s.ctx.currentTime) { try { s.node.stop(); } catch (_) {} }
    inst.klick.sources = [];
    inst.klick.cursor = inst.klick.tl.cursorAt(now - inst.anchor);
    this._klickSchedule(inst);
  }
  return mode;
};

P.klickRouting = function () {
  const kr = this._klickRoute();
  return { mode: kr.mode, offsetMs: kr.offsetMs, sinkId: kr.dev ? kr.dev.ctx.sinkId : null };
};

// A click on both outputs at once, every half second, for lining up a
// separate click device by ear (Click offset). Returns a stop function.
P.klickAlignTest = function (seconds) {
  const kr = this._klickRoute();
  const out = this._klickOut();
  const start = this.ctx.currentTime + 0.15;
  const nodes = [];
  for (let t = 0; t < (seconds || 4); t += 0.5) {
    const when = start + t;
    // Show side: a low click through the master; click side: a high click
    const a = this.ctx.createBufferSource();
    a.buffer = clickBuffer(this.ctx, 'sine', 'E5');
    a.connect(this.master); a.start(when); nodes.push(a);
    const b = out.ctx.createBufferSource();
    b.buffer = clickBuffer(out.ctx, 'sine', 'B6');
    b.connect(out.bus); b.start(Math.max(out.map(when), out.ctx.currentTime)); nodes.push(b);
  }
  if (kr.mode === 'device' && kr.dev.ctx.state !== 'running') kr.dev.ctx.resume().catch(() => {});
  return () => nodes.forEach(n => { try { n.stop(); } catch (_) {} });
};

// Stopping a Klick cue: its level nodes fade with the stop, and clicks
// planned past the fade are cancelled (all of them on a hard stop).
const baseStopInstance = P._stopInstance;
P._stopInstance = function (inst, fadeSec) {
  // During a hand-off GO, a running click stops at the hand-off instead of now
  // (a hard stop, e.g. Stop All pressed twice, still stops it at once)
  const ho = this._handoff;
  if (ho && inst.klick && !inst.stopping && ho.ids.has(inst.id) && (fadeSec || 0) > 0.005) { this._klickStopAt(inst, ho.at); return; }
  const already = inst.stopping;
  baseStopInstance.call(this, inst, fadeSec);
  if (!inst.klick || (already && (fadeSec || 0) > 0)) return;
  const dur = Math.max(0, fadeSec || 0);
  for (const [c, g] of (inst.klick.levels || new Map())) {
    try {
      const t = c.currentTime;
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(g.gain.value, t);
      g.gain.linearRampToValueAtTime(0, t + Math.max(0.01, dur));
    } catch (_) {}
  }
  for (const s of inst.klick.sources) {
    if (s.at > s.ctx.currentTime + Math.max(0, dur)) { try { s.node.stop(); } catch (_) {} }
  }
  const tr = inst.klick.track;
  if (tr) {
    const t = this.ctx.currentTime, d = Math.max(0.01, dur);
    try {
      tr.gain.gain.cancelScheduledValues(t);
      tr.gain.gain.setValueAtTime(tr.gain.gain.value, t);
      tr.gain.gain.linearRampToValueAtTime(0, t + d);
      if (tr.src) tr.src.stop(t + d + 0.02);
    } catch (_) {}
  }
};

// ── Song to song: finish the beat (2026-12-18) ─────────────────────────
// Called at the start of a GO (and Next Song, Show-mode double-click),
// before anything is stopped. Finds where the running click's next audible
// click falls, at least a start lead from now. Until this GO is over, a stop
// of that click ends it there (_klickStopAt) and a Klick cue started by the
// GO puts its first click there, so beat follows beat with no double.
// Returns null (stop and start at once, as before) when no click is running,
// it's held or still waiting, a hold or its end comes first, or the next
// click is more than HANDOFF_MAX away.
P.beginKlickHandoff = function () {
  const pn = performance.now();
  if (this._handoff && pn - this._handoff.madeAt < 50) return this._handoff;   // same GO (Next Song → GO)
  this._handoff = null;
  const now = this.ctx.currentTime;
  const earliest = now + this._klickStartLead();
  const live = this.klickInstances().filter(i => !i.stopping);
  if (!live.length || live.some(i => i.klick.held || i.klick.waitDev)) return null;
  let at = null;
  for (const inst of live) {
    const t = this._klickNextClickAt(inst, earliest, now + HANDOFF_MAX);
    if (t == null) return null;
    if (at == null || t > at) at = t;
  }
  for (const inst of live) this._klickSchedule(inst, at);   // everything before the hand-off is placed now
  const ho = { at, madeAt: pn, ids: new Set(live.map(i => i.id)) };
  this._handoff = ho;
  setTimeout(() => { if (this._handoff === ho) this._handoff = null; }, 0);
  return ho;
};

// The first click of inst (main-context time) at or after `from` that has a
// voice on, or null if a hold or the end comes first or it's past `limit`
P._klickNextClickAt = function (inst, from, limit) {
  const kl = inst.klick;
  const hold = kl.holds && kl.holds[kl.holdIdx];
  let cur = kl.tl.cursorAt(from - inst.anchor);
  for (let guard = 0; guard < 512; guard++) {
    const bar = kl.tl.bar(cur.bar);
    if (!bar) return null;
    const click = bar.shape.clicks[cur.click];
    if (!click) { cur = { bar: cur.bar + 1, click: 0 }; continue; }
    const pos = bar.t + click.t;
    const when = inst.anchor + pos;
    if (when > limit) return null;
    if (hold && pos > hold.t + 1e-6) return null;
    if (kl.tl.finite && pos >= kl.tl.total() - 1e-6) return null;
    const v = kl.k.voices[click.kind];
    if (when >= from - 1e-6 && v && v.on) return when;
    cur = { bar: cur.bar, click: cur.click + 1 };
  }
  return null;
};

// Stop a Klick cue at `at` (main-context time): clicks before it play and
// ring out, clicks from it on are cancelled, a linked track fades in the
// last 30 ms before it
P._klickStopAt = function (inst, at) {
  const now = this.ctx.currentTime;
  const dur = Math.max(0.01, at - now);
  baseStopInstance.call(this, inst, dur);      // stopping now; its (silent) lifetime ends at the hand-off
  const kl = inst.klick;
  for (const s of kl.sources) if (s.when >= at - 1e-3) { try { s.node.stop(); } catch (_) {} }
  kl.sources = kl.sources.filter(s => s.when < at - 1e-3);
  for (const [c, g] of (kl.levels || new Map())) {
    try {
      const t = c.currentTime, end = t + dur + 0.35;      // the last click's tail rings, then silence
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(g.gain.value, t);
      g.gain.setValueAtTime(g.gain.value, end - 0.02);
      g.gain.linearRampToValueAtTime(0, end);
    } catch (_) {}
  }
  const tr = kl.track;
  if (tr) {
    try {
      const from = Math.max(now, at - 0.03);
      tr.gain.gain.cancelScheduledValues(from);
      tr.gain.gain.setTargetAtTime(0, from, 0.008);
      if (tr.src) tr.src.stop(at + 0.05);
    } catch (_) {}
  }
};

// Running Klick instances (newest last)
P.klickInstances = function () {
  return [...this.instances.values()].filter(i => i.klick);
};

// Where a Klick instance is: seconds into its timeline, measure, beat
P.klickPosition = function (instId) {
  const inst = this.instances.get(instId);
  if (!inst || !inst.klick) return null;
  const pos = this.ctx.currentTime - inst.anchor;
  const loc = inst.klick.tl.locate(pos);
  return { pos, loc, total: inst.klick.tl.total() };
};

// Jump a running Klick cue to a timeline position (seconds)
P.seekKlick = function (instId, pos) {
  const inst = this.instances.get(instId);
  if (!inst || !inst.klick || inst.stopping) return false;
  const kl = inst.klick;
  const total = kl.tl.total();
  pos = Math.max(0, kl.tl.finite ? Math.min(pos, total - 0.01) : pos);
  const now = this.ctx.currentTime;
  for (const s of kl.sources) if (s.at > s.ctx.currentTime) { try { s.node.stop(); } catch (_) {} }
  kl.sources = [];
  kl.waitDev = null;                 // a seek while waiting at GO plays from there
  inst.anchor = now + 0.03 - pos;
  inst.t0 = inst.anchor;
  inst.passBase = 0;
  if (kl.holds) {
    const wasHeld = !!kl.held;
    kl.held = null;
    kl.holdIdx = kl.holds.findIndex(h => h.t >= pos - 1e-6);
    if (kl.holdIdx < 0) kl.holdIdx = kl.holds.length;
    if (wasHeld && typeof this.onKlickHold === 'function') this.onKlickHold(inst, false);
  }
  inst.sched.clear();
  kl.cursor = kl.tl.cursorAt(pos);
  this._rampEnvelope(inst, inst.levelGain, 0.01, now);     // cancels a planned end fade
  this._scheduleStopAtEnd(inst);
  this._klickTrackStart(inst, pos);
  this._klickSchedule(inst);
  return true;
};

// ── Linked track ──────────────────────────────────────────────────────
// (Re)start the track so it is at the right place for timeline position
// `pos`, which plays at ctx time inst.anchor + pos.
P._klickTrackStart = function (inst, pos) {
  const tr = inst.klick && inst.klick.track;
  if (!tr) return;
  const ctx = this.ctx;
  const now = ctx.currentTime;
  if (tr.src) { const old = tr.src; tr.src = null; try { old.stop(now + 0.012); } catch (_) {} }
  const fromP = Math.max(pos, tr.startPos);
  const fileT = fromP - tr.zero;
  if (fileT < tr.buf.duration) {
    const s = ctx.createBufferSource();
    s.buffer = tr.buf;
    s.connect(tr.gain);
    const when = inst.anchor + fromP;
    const late = Math.max(0, now - when);
    s.start(Math.max(when, now), Math.max(0, fileT) + late);
    if (inst.klick.tl.finite) { try { s.stop(inst.anchor + inst.klick.tl.total()); } catch (_) {} }
    tr.src = s;
  }
  this._klickTrackGains(inst);
};

// Track level over time: the level, with mute ranges silenced (5 ms edges)
P._klickTrackGains = function (inst) {
  const tr = inst.klick.track;
  const p = tr.gain.gain;
  const now = this.ctx.currentTime;
  const posNow = now - inst.anchor;
  const mutedAt = x => tr.mutes.some(([a, b]) => x >= a && x < b);
  try {
    p.cancelScheduledValues(now);
    p.setValueAtTime(p.value, now);
    p.linearRampToValueAtTime(mutedAt(posNow) ? 0 : tr.level, now + 0.01);
    const edges = [];
    for (const [a, b] of tr.mutes) { edges.push(a, b); }
    edges.sort((x, y) => x - y);
    for (const e of edges) {
      if (e <= posNow + 0.01) continue;
      const t = inst.anchor + e;
      const v = mutedAt(e) ? 0 : tr.level;
      p.setValueAtTime(mutedAt(e - 0.001) ? 0 : tr.level, Math.max(now + 0.011, t - 0.005));
      p.linearRampToValueAtTime(v, Math.max(now + 0.012, t));
    }
  } catch (_) {}
};

// Move by whole measures from where it is now (+1 / -1). Going back
// within the first half second of a measure goes to the one before.
P.stepKlickBar = function (instId, dir) {
  const p = this.klickPosition(instId);
  if (!p || !p.loc || !p.loc.bar) return false;
  const tl = this.instances.get(instId).klick.tl;
  const b = p.loc.bar;
  let target;
  if (dir < 0) target = (p.pos - b.t > 0.5) ? b.i : b.i - 1;
  else target = b.i + 1;
  const bar = tl.bar(Math.max(0, target));
  if (!bar) return false;
  return this.seekKlick(instId, bar.t);
};

// Release a hold: time starts again from the held beat, so the rest of
// that beat lasts its full length at the tempo before the next click
// (a fermata on beat 1 at 56 BPM: GO, then beat 2 about 1.07 s later).
P.releaseKlickHold = function (instId) {
  const inst = this.instances.get(instId);
  if (!inst || !inst.klick || !inst.klick.held || inst.stopping) return false;
  const kl = inst.klick;
  const pos = kl.held.pos;
  const cur = kl.tl.cursorAt(pos + 1e-4);                   // first click after the held beat
  const now = this.ctx.currentTime;
  inst.anchor = now - pos;
  inst.t0 = inst.anchor;
  inst.sched.clear();
  kl.held = null;
  kl.holdIdx++;
  kl.cursor = cur;
  this._scheduleStopAtEnd(inst);
  this._klickSchedule(inst);
  if (typeof this.onKlickHold === 'function') this.onKlickHold(inst, false);
  return true;
};

P.klickHeld = function () {
  return this.klickInstances().find(i => i.klick.held && !i.stopping) || null;
};

P.setKlickVisualOnly = function (instId, on) {
  const inst = this.instances.get(instId);
  if (!inst || !inst.klick) return false;
  inst.klick.visualOnly = !!on;
  if (on) {
    const now = this.ctx.currentTime;
    for (const s of inst.klick.sources) if (s.at > s.ctx.currentTime) { try { s.node.stop(); } catch (_) {} }
  }
  return true;
};

// Audio-clock ↔ wall-clock for the Klick View: the epoch time (ms) at
// which timeline position 0 is heard, using the output timestamp when
// the browser gives one (it includes output latency).
P.klickZeroEpoch = function (instId) {
  // An instance object works too (2026-12-12: used just after a song ends)
  const inst = (instId && typeof instId === 'object') ? instId : this.instances.get(instId);
  if (!inst) return null;
  const ctx = this.ctx;
  let ctxT, perfT;
  try {
    const ts = ctx.getOutputTimestamp();
    if (stampOk(ctx, ts)) { ctxT = ts.contextTime; perfT = ts.performanceTime; }
  } catch (_) {}
  if (ctxT == null) {
    ctxT = ctx.currentTime;
    perfT = performance.now() + ((ctx.outputLatency || ctx.baseLatency || 0) * 1000);
  }
  let z = performance.timeOrigin + perfT + (inst.anchor - ctxT) * 1000;
  // Separate click device: its clicks are heard Click offset later (_klickOut)
  const kr = this._kr;
  if (kr && kr.mode === 'device' && kr.dev && kr.dev.ctx.state !== 'closed') z += kr.offsetMs || 0;
  return z;
};

window.MiKlickSounds = { clickBuffer, MAKERS };

})();
