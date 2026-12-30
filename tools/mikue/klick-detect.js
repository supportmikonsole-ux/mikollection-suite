'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKue: Klick tempo detection (MiKlick Phase 5)
   No DOM, no audio context. Suggests tempo, time signature and where
   measure 1 starts in a linked track:

   1. DAW timestamp. A WAV exported from a DAW often carries a BWF 'bext'
      time reference: where the file sat on the DAW timeline. If a tempo
      puts that point exactly on a bar line, the tempo (and the bar grid)
      is almost certainly right.
   2. Grid fit. Finds the steady tempo whose beat grid the file's sound
      onsets line up with best. Works on sparse SFX tracks, where ordinary
      beat tracking fails, because silence doesn't count against a grid.
   3. Meter and downbeat from accents (when there's no timestamp).

   It assumes a steady tempo; rubato or live recordings need a hand-set
   tempo (and tempo changes).
   ════════════════════════════════════════════════════════════════════ */

(() => {

// ── WAV 'bext' time reference ─────────────────────────────────────────
// bytes: Uint8Array of the file. Returns { sampleRate, timeRef } (timeRef
// in samples) or null for non-WAV files or WAVs without one.
function parseBext(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let sampleRate = 0, timeRef = null;
  let o = 12;
  while (o + 8 <= bytes.length) {
    const id = tag(o), size = dv.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ' && body + 8 <= bytes.length) sampleRate = dv.getUint32(body + 4, true);
    if (id === 'bext' && body + 346 <= bytes.length) {
      const lo = dv.getUint32(body + 338, true), hi = dv.getUint32(body + 342, true);
      timeRef = hi * 4294967296 + lo;
    }
    if (id === 'data' && sampleRate && timeRef != null) break;
    o = body + size + (size & 1);
  }
  return sampleRate && timeRef != null ? { sampleRate, timeRef } : null;
}

// ── Onsets ────────────────────────────────────────────────────────────
// channels: Float32Array[] at sampleRate. Returns onset times (s) and
// strengths. Energy of the high-passed signal per ~10 ms, rise in log
// energy, peaks above a local adaptive threshold.
function findOnsets(channels, sampleRate) {
  const hop = Math.max(256, Math.round(sampleRate / 100));
  const n = channels[0].length;
  const frames = Math.floor(n / hop);
  const env = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    const a = f * hop, z = a + hop;
    for (const ch of channels) {
      let prev = a > 0 ? ch[a - 1] : 0;
      for (let i = a; i < z; i += 2) { const d = ch[i] - prev; prev = ch[i]; e += d * d; }
    }
    env[f] = Math.log10(1e-10 + e);
  }
  // Rise in energy
  const flux = new Float64Array(frames);
  for (let f = 2; f < frames; f++) flux[f] = Math.max(0, env[f] - Math.max(env[f - 1], env[f - 2]));
  // Adaptive threshold: local mean + 1.5 sd over ±0.6 s, plus a floor
  const win = Math.round(0.6 * sampleRate / hop);
  let gmax = 0; for (let f = 0; f < frames; f++) if (flux[f] > gmax) gmax = flux[f];
  const floor = gmax * 0.08;
  const times = [], weights = [];
  let lastT = -1;
  for (let f = 1; f < frames - 1; f++) {
    const v = flux[f];
    if (v <= floor || v < flux[f - 1] || v < flux[f + 1]) continue;
    let s = 0, s2 = 0, c = 0;
    for (let k = Math.max(0, f - win); k <= Math.min(frames - 1, f + win); k++) { s += flux[k]; s2 += flux[k] * flux[k]; c++; }
    const mean = s / c, sd = Math.sqrt(Math.max(0, s2 / c - mean * mean));
    if (v < mean + 1.5 * sd) continue;
    const t = (f * hop) / sampleRate;
    if (lastT >= 0 && t - lastT < 0.06) {           // keep the stronger of two close peaks
      if (v > weights[weights.length - 1]) { times[times.length - 1] = t; weights[weights.length - 1] = v; lastT = t; }
      continue;
    }
    times.push(t); weights.push(v); lastT = t;
  }
  // Strength = loudness of the hit (amplitude), so accents show; the
  // rise above only decides where hits are
  for (let i = 0; i < times.length; i++) {
    const f = Math.round(times[i] * sampleRate / hop);
    let pk = -10;
    for (let k = f; k < Math.min(frames, f + 4); k++) if (env[k] > pk) pk = env[k];
    weights[i] = Math.sqrt(Math.pow(10, pk));
  }
  // Where the music starts: first frame within 40 dB of the loudest
  let emax = -10; for (let f = 0; f < frames; f++) if (env[f] > emax) emax = env[f];
  let start = 0;
  for (let f = 0; f < frames; f++) if (env[f] > emax - 4) { start = f * hop / sampleRate; break; }
  return { times, weights, duration: n / sampleRate, start };
}

// How well onsets sit on a grid of this period: 0..1, and the grid phase (s)
function gridFit(times, weights, period) {
  let re = 0, im = 0, w = 0;
  const k = 2 * Math.PI / period;
  for (let i = 0; i < times.length; i++) {
    const a = k * times[i];
    re += weights[i] * Math.cos(a); im += weights[i] * Math.sin(a); w += weights[i];
  }
  if (!w) return { r: 0, phase: 0 };
  const ang = Math.atan2(im, re);
  let phase = (ang / k) % period;
  if (phase < 0) phase += period;
  return { r: Math.hypot(re, im) / w, phase };
}

function scanTempo(times, weights, lo, hi, step) {
  const out = [];
  for (let bpm = lo; bpm <= hi + 1e-9; bpm += step) out.push({ bpm, ...gridFit(times, weights, 60 / bpm) });
  return out;
}
function refine(times, weights, bpm, span, step) {
  let best = null;
  for (let b = bpm - span; b <= bpm + span + 1e-9; b += step) {
    const g = gridFit(times, weights, 60 / b);
    if (!best || g.r > best.r) best = { bpm: b, ...g };
  }
  return best;
}

// ── Meter + downbeat from accents ─────────────────────────────────────
function accents(times, weights, period, phase, duration) {
  const nb = Math.ceil((duration - phase) / period) + 1;
  const acc = new Float64Array(Math.max(1, nb));
  const tol = period / 8;
  for (let i = 0; i < times.length; i++) {
    const k = Math.round((times[i] - phase) / period);
    if (k < 0 || k >= nb) continue;
    if (Math.abs(times[i] - (phase + k * period)) <= tol) acc[k] += weights[i];
  }
  return acc;
}
function meterFromAccents(acc) {
  let best = null;
  for (const bpb of [4, 3]) {
    const sums = new Float64Array(bpb), counts = new Float64Array(bpb);
    for (let k = 0; k < acc.length; k++) { sums[k % bpb] += acc[k]; counts[k % bpb]++; }
    const means = Array.from(sums, (s, i) => (counts[i] ? s / counts[i] : 0));
    const avg = means.reduce((a, b) => a + b, 0) / bpb || 1e-9;
    const top = Math.max(...means);
    const contrast = (top / avg) * (bpb === 4 ? 1.1 : 1);       // 4/4 is the safer guess
    if (!best || contrast > best.contrast) best = { bpb, offset: means.indexOf(top), contrast };
  }
  return best;
}

// ── Detect ────────────────────────────────────────────────────────────
// channels: Float32Array[]; bext: parseBext() result or null
function detect(channels, sampleRate, bext) {
  const on = findOnsets(channels, sampleRate);
  const { times, weights, duration, start } = on;
  const notes = [];
  if (times.length < 8) {
    return { ok: false, reason: 'Too few clear sounds in the track to find a beat.', onsets: times.length };
  }

  // Coarse scan, then the strongest few, refined
  const scan = scanTempo(times, weights, 60, 200, 0.1);
  const peaks = [];
  for (let i = 1; i < scan.length - 1; i++) {
    if (scan[i].r >= scan[i - 1].r && scan[i].r >= scan[i + 1].r) peaks.push(scan[i]);
  }
  peaks.sort((a, b) => b.r - a.r);
  let cands = peaks.slice(0, 8).map(p => refine(times, weights, p.bpm, 0.15, 0.005));
  cands.sort((a, b) => b.r - a.r);
  const bestR = cands[0].r;
  // A grid at twice the tempo fits the same onsets about as well: among
  // near-equal fits, take the slower one that's still 70 BPM or more
  let pick = cands.filter(c => c.r >= bestR * 0.9 && c.bpm >= 70).sort((a, b) => a.bpm - b.bpm)[0] || cands[0];

  // DAW timestamp: a tempo that lands it on a bar line wins
  let stamp = null;
  if (bext) {
    const startSec = bext.timeRef / bext.sampleRate;
    const tryOne = (bpm) => {
      const beats = startSec * bpm / 60;
      for (const bpb of [4, 3]) {
        const frac = beats / bpb - Math.round(beats / bpb);
        if (Math.abs(frac * bpb) < 0.03) return { bpm, bpb, beats, offBeats: frac * bpb };
      }
      return null;
    };
    const tests = [];
    for (const c of cands.filter(c => c.r >= bestR * 0.75)) {
      tests.push(Math.round(c.bpm), Math.round(c.bpm * 2) / 2, c.bpm);
    }
    for (const b of tests) {
      const hit = tryOne(b);
      if (hit && Math.abs(hit.bpm - pick.bpm) / pick.bpm < 0.01) { stamp = hit; break; }
    }
    if (!stamp) for (const b of tests) { const hit = tryOne(b); if (hit) { stamp = hit; break; } }
    if (stamp) {
      const g = gridFit(times, weights, 60 / stamp.bpm);
      if (g.r >= bestR * 0.6) pick = { bpm: stamp.bpm, ...g };
      else stamp = null;
    }
  }

  // Round to a whole (or half) BPM when that fits just as well
  if (!stamp) {
    for (const snap of [Math.round(pick.bpm), Math.round(pick.bpm * 2) / 2]) {
      if (Math.abs(snap - pick.bpm) < 0.08) {
        const g = gridFit(times, weights, 60 / snap);
        if (g.r >= pick.r * 0.98) { pick = { bpm: snap, ...g }; break; }
      }
    }
  }

  const period = 60 / pick.bpm;
  let num, trackAt, confidence;
  const firstOnset = Math.min(times[0], start);
  if (stamp) {
    // The file's start sits `beats` beats into the DAW timeline; bar lines
    // fall where (beats + t/period) is a multiple of bpb
    num = stamp.bpb;
    const toNextBar = ((num - (stamp.beats % num)) % num) * period;   // seconds from file start to the first bar line
    // Measure 1 = the last bar line at or before the music starts (a pickup
    // before the first bar line stays a pickup)
    const bar = num * period;
    trackAt = toNextBar < period * 0.02 ? 0 : toNextBar;
    while (trackAt + bar <= firstOnset + period / 4) trackAt += bar;
    confidence = 'high';
    notes.push(`The file’s DAW timestamp lands exactly on a bar line at ${+pick.bpm.toFixed(2)} BPM.`);
  } else {
    const acc = accents(times, weights, period, pick.phase, duration);
    const m = meterFromAccents(acc);
    num = m.bpb;
    // First downbeat at or just before the music starts. With no clear
    // accent pattern, measure 1 is taken to start with the music.
    let t;
    if (m.contrast < 1.35) {
      t = pick.phase + Math.round((firstOnset - pick.phase) / period) * period;
      notes.push('No clear strong beat, so measure 1 is set where the music starts.');
    } else {
      t = pick.phase + m.offset * period;
      while (t - num * period >= firstOnset - period / 4) t -= num * period;
      while (t < firstOnset - period / 4) t += num * period;
    }
    trackAt = Math.max(0, t);
    confidence = pick.r > 0.45 ? 'medium' : 'low';
    notes.push(`Sounds line up with a ${+pick.bpm.toFixed(2)} BPM grid (fit ${Math.round(pick.r * 100)}%).`);
    notes.push(`${num}/4 and where measure 1 starts are guesses from which beats are strongest; check them with Audition.`);
  }
  // Snap a start within 2 ms of the file start to exactly 0
  if (trackAt < 0.002) trackAt = 0;
  // The other common answer: measure 1 starts with the music
  let musicAt = pick.phase + Math.round((firstOnset - pick.phase) / period) * period;
  musicAt = Math.max(0, musicAt < 0.002 ? 0 : musicAt);
  const altTrackAt = Math.abs(musicAt - trackAt) > 0.01 ? +musicAt.toFixed(3) : null;

  return {
    ok: true,
    bpm: +pick.bpm.toFixed(3), num, den: 4, trackAt: +trackAt.toFixed(3),
    confidence, fit: +pick.r.toFixed(3), onsets: times.length, notes, altTrackAt,
    stamp: !!stamp
  };
}

// ── Tap tempo ─────────────────────────────────────────────────────────
// Keeps the last taps; a pause over 2 s starts again.
class TapTempo {
  constructor() { this.taps = []; }
  tap(nowMs) {
    if (this.taps.length && nowMs - this.taps[this.taps.length - 1] > 2000) this.taps = [];
    this.taps.push(nowMs);
    if (this.taps.length > 16) this.taps.shift();
    return this.bpm();
  }
  bpm() {
    const t = this.taps;
    if (t.length < 2) return null;
    // Least-squares slope through the taps: steadier than the mean interval
    const n = t.length;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) { sx += i; sy += t[i]; sxx += i * i; sxy += i * t[i]; }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    return slope > 0 ? 60000 / slope : null;
  }
  count() { return this.taps.length; }
  reset() { this.taps = []; }
}

const api = { parseBext, findOnsets, gridFit, detect, TapTempo };
if (typeof window !== 'undefined') window.MiKlickDetect = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;

})();
