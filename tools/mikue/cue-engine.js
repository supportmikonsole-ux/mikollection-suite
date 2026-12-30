'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKue: audio engine
   No DOM access. Plays decoded AudioBuffers through Web Audio with
   level, fade in/out, trim, loop count, fades on running cues, stop
   and stop-all. The UI (app.js) owns the cue list and GO logic.

   Signal path per running cue:
     AudioBufferSource -> envelope GainNode -> master GainNode -> output
   Master also feeds a stereo analyser pair for the output meters.
   ════════════════════════════════════════════════════════════════════ */

(() => {

const SILENCE_DB = -60;          // anything at or below this is treated as silence
const CURVE_POINTS = 256;

function dbToGain(db) {
  if (!Number.isFinite(db) || db <= SILENCE_DB) return 0;
  return Math.pow(10, db / 20);
}
function gainToDb(g) {
  return g <= 0 ? -Infinity : 20 * Math.log10(g);
}

// Fade shape. Level changes interpolate in dB (sounds even to the ear);
// fades up from silence use a quarter-sine (equal-power) rise, since a
// dB ramp from -60 sits near silence for most of its length.
function fadeShape(fromGain, toGain, t /* 0..1 */) {
  if (t <= 0) return fromGain;
  if (t >= 1) return toGain;
  if (fromGain <= 0 && toGain > 0) {
    return toGain * Math.sin(t * Math.PI / 2);
  }
  const fromDb = fromGain > 0 ? gainToDb(fromGain) : SILENCE_DB;
  const toDb   = toGain   > 0 ? gainToDb(toGain)   : SILENCE_DB;
  const db = fromDb + (toDb - fromDb) * t;
  // Fading to silence: land on true zero at the end
  if (toGain <= 0 && db <= SILENCE_DB + 0.01) return 0;
  return Math.pow(10, db / 20);
}

function buildCurve(fromGain, toGain) {
  const c = new Float32Array(CURVE_POINTS);
  for (let i = 0; i < CURVE_POINTS; i++) c[i] = fadeShape(fromGain, toGain, i / (CURVE_POINTS - 1));
  return c;
}

class MiCueEngine {
  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);

    // Meters
    this.splitter = this.ctx.createChannelSplitter(2);
    this.master.connect(this.splitter);
    this.analysers = [this.ctx.createAnalyser(), this.ctx.createAnalyser()];
    this.analysers.forEach((a, i) => { a.fftSize = 1024; this.splitter.connect(a, i); });
    this._meterBuf = new Float32Array(1024);

    this.buffers = new Map();     // path -> AudioBuffer
    this.instances = new Map();   // instance id -> instance record
    this._nextId = 1;

    this.onInstanceEnd = null;    // (instance, naturalEnd:boolean) => void
  }

  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  // ── Output device ──────────────────────────────────────────────────
  async setOutputDevice(deviceId) {
    if (typeof this.ctx.setSinkId !== 'function') throw new Error('Output selection not supported');
    const id = deviceId || '';
    if (this.ctx.sinkId === id) return;
    await this.ctx.setSinkId(id);
  }

  // ── Buffers ────────────────────────────────────────────────────────
  hasBuffer(path) { return this.buffers.has(path); }
  getBuffer(path) { return this.buffers.get(path) || null; }

  async loadBuffer(path, arrayBuffer) {
    const buf = await this.ctx.decodeAudioData(arrayBuffer);
    this.buffers.set(path, buf);
    return buf;
  }

  // Drop buffers no longer used by any cue
  pruneBuffers(pathsInUse) {
    for (const p of [...this.buffers.keys()]) {
      if (!pathsInUse.has(p)) {
        const inUse = [...this.instances.values()].some(i => i.path === p);
        if (!inUse) this.buffers.delete(p);
      }
    }
  }

  // ── Envelope model ─────────────────────────────────────────────────
  // Each instance keeps a list of the ramps scheduled on its envelope gain,
  // so the engine always knows the gain at any time (Web Audio can't be
  // asked). Ramps are kept sorted by start time.
  _envGainAt(inst, t) {
    let g = 0;
    for (const r of inst.ramps) {
      if (r.t0 > t) break;
      g = (r.dur <= 0 || t >= r.t0 + r.dur) ? r.to : fadeShape(r.from, r.to, (t - r.t0) / r.dur);
    }
    return g;
  }

  // The ramp running at time t, if any
  _rampAt(inst, t) {
    let cur = null;
    for (const r of inst.ramps) {
      if (r.t0 > t) break;
      cur = r;
    }
    return cur && cur.dur > 0 && t < cur.t0 + cur.dur ? cur : null;
  }

  _rampEnvelope(inst, toGain, dur, atTime, fromGain) {
    let t = Math.max(atTime ?? this.ctx.currentTime, this.ctx.currentTime);
    // Two ramps can't start at the same instant (Chromium rejects it, e.g.
    // two quick edits within one audio block): start this one just after.
    const clash = inst.ramps.find(r => Math.abs(r.t0 - t) < 0.0005);
    if (clash) t = clash.t0 + 0.003;
    const from = fromGain ?? this._envGainAt(inst, t);
    const d = dur <= 0.005 ? 0 : dur;

    // Model first: drop later ramps, freeze one that spans t, add the new one
    const v = this._envGainAt(inst, t);
    inst.ramps = inst.ramps.filter(r => r.t0 < t);
    const last = inst.ramps[inst.ramps.length - 1];
    if (last && last.dur > 0 && t < last.t0 + last.dur) { last.dur = t - last.t0; last.to = v; }
    inst.ramps.push(d ? { from, to: toGain, t0: t, dur: d } : { from: toGain, to: toGain, t0: t, dur: 0 });
    const now = this.ctx.currentTime;
    while (inst.ramps.length > 2 && inst.ramps[1].t0 + inst.ramps[1].dur < now - 1) inst.ramps.shift();

    // Then the real AudioParam. Rapid edits can still trip Chromium's
    // automation checks; if so, rebuild the envelope from the model.
    try {
      const p = inst.env.gain;
      p.cancelAndHoldAtTime(t);
      if (d) p.setValueCurveAtTime(buildCurve(from, toGain), t, d);
      else p.setValueAtTime(toGain, t);
    } catch (_) {
      this._rebuildEnvelope(inst);
    }
  }

  // Swap in a fresh gain node that carries the model's timeline from now
  // on. The gain value is continuous across the swap, so it doesn't click.
  _rebuildEnvelope(inst) {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const env2 = ctx.createGain();
    const g = env2.gain;
    const v = this._envGainAt(inst, now);
    try {
      let started = false;
      for (const r of inst.ramps) {
        if (r.t0 + r.dur <= now) continue;
        if (r.t0 < now) {                       // in progress: finish it from the current value
          g.setValueCurveAtTime(buildCurve(v, r.to), now, r.t0 + r.dur - now);
          started = true;
          continue;
        }
        if (!started) { g.setValueAtTime(v, now); started = true; }
        if (r.dur > 0) g.setValueCurveAtTime(buildCurve(r.from, r.to), r.t0, r.dur);
        else g.setValueAtTime(r.to, r.t0);
      }
      if (!started) g.setValueAtTime(v, now);
    } catch (_) {
      try { g.cancelScheduledValues(0); g.setValueAtTime(inst.stopping ? 0 : v, now); } catch (__) {}
    }
    env2.connect(this.master);
    try { inst.src.connect(env2); } catch (_) {}
    try { inst.src.disconnect(inst.env); } catch (_) {}
    try { inst.env.disconnect(); } catch (_) {}
    inst.env = env2;
  }

  // ── Timing model ───────────────────────────────────────────────────
  // anchor  = time the current pass began (at file offset `start`)
  // passBase = passes completed before the current one
  // Moving the trim while playing just re-anchors; nothing restarts.
  _endTime(inst) {
    return inst.infinite ? Infinity : inst.anchor + (inst.playCount - inst.passBase) * inst.segLen;
  }

  _position(inst, now) {
    if (now < inst.anchor) return inst.start - (inst.anchor - now);   // before a moved Start
    return inst.start + ((now - inst.anchor) % inst.segLen);
  }

  _passesDone(inst, now) {
    if (now < inst.anchor) return inst.passBase;
    return inst.passBase + Math.floor((now - inst.anchor) / inst.segLen);
  }

  // ── Play ───────────────────────────────────────────────────────────
  // opts: { cueId, path, levelDb, fadeIn, fadeOut, start, end, playCount (0 = loop forever),
  //         fadeEachPass (fade out and back in at every repeat) }
  play(opts) {
    const buf = this.buffers.get(opts.path);
    if (!buf) throw new Error('Audio not loaded: ' + opts.path);
    const tr = trimOf(buf, opts.start, opts.end);
    const playCount = Math.max(0, Math.floor(opts.playCount ?? 1));

    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.01;   // tiny lead so the first sample isn't clipped

    // Always a looping source: loop points and the stop time can then be
    // changed while it plays (a one-shot is a loop that stops after a pass).
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = tr.start;
    src.loopEnd = tr.end;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, ctx.currentTime);
    src.connect(env);
    env.connect(this.master);

    const inst = {
      id: this._nextId++,
      cueId: opts.cueId,
      path: opts.path,
      src, env, buf,
      t0,
      anchor: t0, passBase: 0,
      start: tr.start, end: tr.end, segLen: tr.end - tr.start,
      playCount, infinite: playCount === 0,
      levelGain: dbToGain(opts.levelDb ?? 0),
      fadeIn: Math.max(0, opts.fadeIn || 0),
      fadeOut: Math.max(0, opts.fadeOut || 0),
      eachPass: !!opts.fadeEachPass,
      ramps: [{ from: 0, to: 0, t0: ctx.currentTime, dur: 0 }],
      sched: new Map(),        // planned envelope events: key -> time
      manualUntil: 0,          // a fade cue / level change owns the envelope until then
      stopping: false
    };

    src.start(t0, tr.start);
    this._rampEnvelope(inst, inst.levelGain, inst.fadeIn, t0, 0);

    src.onended = () => {
      clearInterval(inst._tick);
      if (!this.instances.has(inst.id)) return;
      this.instances.delete(inst.id);
      try { inst.env.disconnect(); } catch (_) {}
      if (typeof this.onInstanceEnd === 'function') this.onInstanceEnd(inst, !inst.stopping);
    };

    this.instances.set(inst.id, inst);
    this._scheduleStopAtEnd(inst);
    this._tickInstance(inst);
    inst._tick = setInterval(() => this._tickInstance(inst), 100);
    return inst;
  }

  _scheduleStopAtEnd(inst) {
    if (inst.infinite || inst.stopping) return;
    const end = this._endTime(inst);
    try { inst.src.stop(Math.max(this.ctx.currentTime, end)); } catch (_) {}
  }

  // Plans envelope events a little ahead of time: the fade out before the
  // last pass ends, and (with Include Fade In/Out) the out/in at every loop
  // point. Runs every 100 ms per playing instance.
  _tickInstance(inst) {
    if (inst.stopping || !this.instances.has(inst.id)) return;
    const LOOK = 0.4;
    const now = this.ctx.currentTime;
    const seg = inst.segLen;
    const due = (key, time) => !inst.sched.has(key) && time - now <= LOOK;
    const take = (key, time) => { inst.sched.set(key, time); return time >= inst.manualUntil; };

    // Final fade out (or a 5 ms tail so the stop never clicks)
    if (!inst.infinite) {
      const end = this._endTime(inst);
      const fo = Math.min(inst.fadeOut, inst.eachPass ? seg / 2 : end - inst.t0);
      const at = end - Math.max(fo, 0.005);
      if (end > now && due('final', at) && take('final', at)) {
        const t = Math.max(at, now);
        this._rampEnvelope(inst, 0, end - t, t);
      }
    }

    // Every loop point: fade out, then back in
    if (inst.eachPass && (inst.fadeIn > 0 || inst.fadeOut > 0)) {
      const pfo = inst.fadeOut > 0 ? Math.min(inst.fadeOut, seg / 2) : 0.006;
      const pfi = Math.min(inst.fadeIn, seg / 2);
      const jNow = now < inst.anchor ? 0 : Math.floor((now - inst.anchor) / seg);
      for (let j = Math.max(1, jNow); j <= jNow + 2; j++) {
        if (!inst.infinite && inst.passBase + j >= inst.playCount) break;   // that's the final end
        const b = inst.anchor + j * seg;
        if (b <= now) continue;
        const outAt = b - pfo;
        const keyO = `o${inst.passBase + j}`, keyI = `i${inst.passBase + j}`;
        if (due(keyO, outAt) && take(keyO, outAt)) {
          const t = Math.max(outAt, now);
          this._rampEnvelope(inst, 0, b - t, t);
        }
        if (inst.sched.has(keyO) && due(keyI, b) && take(keyI, b)) {
          this._rampEnvelope(inst, inst.levelGain, pfi, b, 0);
        }
      }
    }
  }

  // ── Live edits ─────────────────────────────────────────────────────
  // Applies changed settings to running instances of a cue without
  // restarting them. p: { levelDb, fadeIn, fadeOut, start, end, playCount, fadeEachPass }
  // keepStart: leave the start alone (Preview starts from its own point).
  updateParams(cueId, p, keepStart) {
    for (const inst of this.instances.values()) {
      if (inst.cueId !== cueId || inst.stopping) continue;
      const now = Math.max(this.ctx.currentTime, inst.t0);
      const pos = this._position(inst, now);
      const done = this._passesDone(inst, now);
      const tr = trimOf(inst.buf, keepStart ? inst.start : p.start, p.end);

      // Re-anchor so the current pass ends when it reaches the new End
      if (pos >= tr.end - 0.002) {
        inst.anchor = now;                    // past the new End: wraps to Start now
        inst.passBase = done + 1;
      } else {
        inst.anchor = now - (pos - tr.start);
        inst.passBase = done;
      }
      inst.start = tr.start;
      inst.end = tr.end;
      inst.segLen = tr.end - tr.start;
      try {
        // Order matters: loopStart must stay below loopEnd at every step
        if (tr.start >= inst.src.loopEnd) { inst.src.loopEnd = tr.end; inst.src.loopStart = tr.start; }
        else { inst.src.loopStart = tr.start; inst.src.loopEnd = tr.end; }
      } catch (_) {}

      if (p.playCount != null) {
        inst.playCount = Math.max(0, Math.floor(p.playCount));
        inst.infinite = inst.playCount === 0;
        if (!inst.infinite && inst.passBase >= inst.playCount) inst.passBase = inst.playCount - 1;
      }
      if (p.fadeIn != null) inst.fadeIn = Math.max(0, p.fadeIn);
      if (p.fadeOut != null) inst.fadeOut = Math.max(0, p.fadeOut);
      if (p.fadeEachPass != null) inst.eachPass = !!p.fadeEachPass;
      const oldLevel = inst.levelGain;
      if (p.levelDb != null) inst.levelGain = dbToGain(p.levelDb);

      // Re-plan the envelope from now
      const t = this.ctx.currentTime;
      const r = this._rampAt(inst, t);
      if (r && r.to > 0 && t < inst.manualUntil) {
        // A fade cue is running: let it finish
      } else if (r && r.to > 0) {
        // Fading in: keep going, to the new level, over what's left
        this._rampEnvelope(inst, r.to === oldLevel ? inst.levelGain : r.to, r.t0 + r.dur - t, t);
      } else {
        // Steady (or a planned fade out that may no longer apply): settle on the level
        this._rampEnvelope(inst, inst.levelGain, 0.03, t);
      }
      inst.sched.clear();
      if (!inst.infinite) {
        if (this._endTime(inst) <= t) { this._stopInstance(inst, 0.02); continue; }
        this._scheduleStopAtEnd(inst);
      } else {
        try { inst.src.stop(t + 1e9); } catch (_) {}   // was finite: cancel the old stop time
      }
      this._tickInstance(inst);
    }
  }

  // ── Fade running instances of a cue ────────────────────────────────
  // toDb <= SILENCE_DB fades to silence. stopAtEnd stops the cue when done.
  fadeCue(cueId, toDb, dur, stopAtEnd) {
    let hit = 0;
    for (const inst of this.instances.values()) {
      if (inst.cueId !== cueId || inst.stopping) continue;
      hit++;
      const d = Math.max(0, dur || 0);
      const toGain = dbToGain(toDb);
      inst.levelGain = toGain;
      this._rampEnvelope(inst, toGain, d);
      // The fade owns the envelope until it's done; later loop-point fades re-plan
      const now = this.ctx.currentTime;
      inst.manualUntil = now + d;
      for (const [k, time] of inst.sched) if (time >= now) inst.sched.delete(k);
      if (stopAtEnd) this._scheduleStop(inst, d);
    }
    return hit;
  }

  // ── Stop ───────────────────────────────────────────────────────────
  stopCue(cueId, fadeSec) {
    let hit = 0;
    for (const inst of this.instances.values()) {
      if (inst.cueId === cueId) { this._stopInstance(inst, fadeSec); hit++; }
    }
    return hit;
  }

  stopInstance(instanceId, fadeSec) {
    const inst = this.instances.get(instanceId);
    if (inst) this._stopInstance(inst, fadeSec);
  }

  stopAll(fadeSec) {
    for (const inst of this.instances.values()) this._stopInstance(inst, fadeSec);
  }

  _stopInstance(inst, fadeSec) {
    const dur = Math.max(0, fadeSec || 0);
    if (inst.stopping && dur > 0) return;     // already fading out; a hard stop still goes through
    clearInterval(inst._tick);
    if (dur <= 0.005) {
      inst.stopping = true;
      this._rampEnvelope(inst, 0, 0.01);
      try { inst.src.stop(this.ctx.currentTime + 0.02); } catch (_) {}
      return;
    }
    this._rampEnvelope(inst, 0, dur);
    this._scheduleStop(inst, dur);
  }

  _scheduleStop(inst, dur) {
    inst.stopping = true;
    clearInterval(inst._tick);
    try { inst.src.stop(this.ctx.currentTime + dur + 0.02); } catch (_) {}
  }

  // ── Status for the UI ──────────────────────────────────────────────
  getRunning() {
    const now = this.ctx.currentTime;
    const out = [];
    for (const inst of this.instances.values()) {
      const elapsed = Math.max(0, now - inst.t0);
      const end = this._endTime(inst);
      const total = end - inst.t0;
      const n = Math.max(now, inst.t0);
      out.push({
        id: inst.id,
        cueId: inst.cueId,
        elapsed,
        total,
        remaining: inst.infinite ? Infinity : Math.max(0, end - now),
        progress: inst.infinite
          ? Math.max(0, Math.min(1, (this._position(inst, n) - inst.start) / inst.segLen))
          : Math.max(0, Math.min(1, elapsed / total)),
        position: this._position(inst, n),      // seconds into the file
        path: inst.path,
        levelDb: gainToDb(this._envGainAt(inst, now)),
        stopping: inst.stopping,
        infinite: inst.infinite
      });
    }
    return out;
  }

  // Peak levels per channel, 0..1
  getMeters() {
    return this.analysers.map(a => {
      a.getFloatTimeDomainData(this._meterBuf);
      let peak = 0;
      for (let i = 0; i < this._meterBuf.length; i++) {
        const v = Math.abs(this._meterBuf[i]);
        if (v > peak) peak = v;
      }
      return peak;
    });
  }
}

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

// Start/End in seconds, clamped to the file. End null/0 = end of file.
function trimOf(buf, start, end) {
  const s = clamp(start || 0, 0, buf.duration);
  let e = Number.isFinite(end) && end > 0 ? Math.min(end, buf.duration) : buf.duration;
  if (e <= s + 0.01) e = buf.duration;
  if (e <= s + 0.01) return { start: 0, end: buf.duration };
  return { start: s, end: e };
}

window.MiCueEngine = MiCueEngine;
window.MiCueAudio = { dbToGain, gainToDb, fadeShape, SILENCE_DB };

})();
