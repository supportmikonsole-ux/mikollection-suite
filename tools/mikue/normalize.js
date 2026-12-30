'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKue: loudness normalization (2026-12-05)
   Tracks recorded from different sources play at the same loudness.
   Nothing is written to the audio files: each cue, pad or Klick track
   gets a gain that brings it to the show's target, added to its Level.

   Loudness is measured as ITU-R BS.1770-4 / EBU R128 integrated loudness
   (LUFS: K-weighted, 400 ms blocks, -70 LUFS absolute gate, -10 LU
   relative gate), over the part that plays (Start at → End at; a Klick
   track's whole file). A mono file counts as the same sound on both
   speakers (MiKue plays mono on both sides). The gain is held back so
   sample peaks stay under -1 dBFS; lowering is never held back.

   Show file: settings.normalize = { enabled, target } (missing = on, -20);
   audio.normalize per cue / pad (missing = on, so older shows load normalized too).
   Loaded after app.js, before klick-app.js; uses app.js's globals at
   run time only.
   ════════════════════════════════════════════════════════════════════ */

const NORM_DEFAULT_TARGET = -20;      // LUFS (was -18: at -20 every Merry Ol Missouri track reaches it without peak hold-back)
const NORM_PEAK_CEILING   = -1;       // dBFS, sample peak
const NORM_MAX_BOOST      = 24;       // dB
const NORM_TARGETS        = [-14, -16, -18, -20, -23];
const NORM_DEBOUNCE_MS    = 300;      // after a trim edit / drag, before measuring again

// ── Measurement (no DOM, no app state) ────────────────────────────────
const MiLoudness = (() => {
  const CHUNK = 1 << 18;              // samples between yields, so the window stays responsive
  const ABS_GATE = Math.pow(10, (-70 + 0.691) / 10);

  // K-weighting for any sample rate (pre-filter shelf + RLB high-pass),
  // the same derivation libebur128 uses; matches the 48 kHz table in BS.1770.
  function kFilters(fs) {
    let f0 = 1681.974450955533, Q = 0.7071752369554196;
    const G = 3.999843853973347;
    let K = Math.tan(Math.PI * f0 / fs);
    const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    let a0 = 1 + K / Q + K * K;
    const shelf = {
      b0: (Vh + Vb * K / Q + K * K) / a0, b1: 2 * (K * K - Vh) / a0, b2: (Vh - Vb * K / Q + K * K) / a0,
      a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0
    };
    f0 = 38.13547087602444; Q = 0.5003270373238773;
    K = Math.tan(Math.PI * f0 / fs);
    a0 = 1 + K / Q + K * K;
    const hp = { a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0 };   // b = 1, -2, 1
    return { shelf, hp };
  }

  function channelWeights(n) {
    if (n === 1) return [2];                                   // dual mono: same sound both sides
    if (n >= 6) return Array.from({ length: n }, (_, i) => [1, 1, 1, 0, 1.41, 1.41][i] ?? 1);   // 5.1 order
    return Array.from({ length: n }, () => 1);
  }

  const pause = () => new Promise(r => setTimeout(r, 0));

  // buf: AudioBuffer (or { sampleRate, length, numberOfChannels, getChannelData }).
  // Returns { lufs, peakDb }; lufs = -Infinity when nothing passes the gates.
  async function measure(buf, startSec, endSec) {
    const fs = buf.sampleRate;
    const i0 = Math.max(0, Math.floor(startSec * fs));
    const i1 = Math.min(buf.length, Math.ceil(endSec * fs));
    const len = i1 - i0;
    if (len <= 0) return { lufs: -Infinity, peakDb: -Infinity };

    const step = Math.max(1, Math.round(fs * 0.1));            // 100 ms sub-blocks (75 % block overlap)
    const nSub = Math.ceil(len / step);
    const subs = new Float64Array(nSub);
    const w = channelWeights(buf.numberOfChannels);
    const { shelf, hp } = kFilters(fs);
    const b0 = shelf.b0, b1 = shelf.b1, b2 = shelf.b2, a1 = shelf.a1, a2 = shelf.a2, h1 = hp.a1, h2 = hp.a2;
    let peak = 0, sinceYield = 0;

    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch);
      const wt = w[ch];
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0;      // shelf in/out, high-pass out (its in = shelf out)
      for (let j = 0; j < nSub; j++) {
        const a = i0 + j * step, z = Math.min(i1, a + step);
        let acc = 0, pk = 0;
        if (wt) {
          for (let i = a; i < z; i++) {
            const x = d[i];
            const ax = x < 0 ? -x : x;
            if (ax > pk) pk = ax;
            const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            const o = y - 2 * y1 + y2 - h1 * z1 - h2 * z2;
            x2 = x1; x1 = x; y2 = y1; y1 = y; z2 = z1; z1 = o;
            acc += o * o;
          }
        } else {
          for (let i = a; i < z; i++) { const x = d[i]; const ax = x < 0 ? -x : x; if (ax > pk) pk = ax; }   // LFE: peak only
        }
        if (pk > peak) peak = pk;
        subs[j] += wt * acc;
        sinceYield += z - a;
        if (sinceYield >= CHUNK) { sinceYield = 0; await pause(); }
      }
    }

    // 400 ms blocks; a region shorter than one block is measured as one block
    const blocks = [];
    if (len < 4 * step) {
      let tot = 0;
      for (let j = 0; j < nSub; j++) tot += subs[j];
      blocks.push(tot / len);
    } else {
      for (let j = 0; (j + 4) * step <= len; j++) blocks.push((subs[j] + subs[j + 1] + subs[j + 2] + subs[j + 3]) / (4 * step));
    }
    const pass1 = blocks.filter(e => e > ABS_GATE);
    let lufs = -Infinity;
    if (pass1.length) {
      const rel = pass1.reduce((t, e) => t + e, 0) / pass1.length / 10;   // -10 LU
      const pass2 = pass1.filter(e => e > rel);
      if (pass2.length) lufs = -0.691 + 10 * Math.log10(pass2.reduce((t, e) => t + e, 0) / pass2.length);
    }
    return { lufs, peakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity };
  }

  // Gain (dB) that brings a measurement to the target. Raising is held back
  // so sample peaks stay under the ceiling; lowering never is.
  function gainFor(m, target) {
    if (!m || !Number.isFinite(m.lufs)) return { gain: 0, silent: true, limited: false, short: 0 };
    const want = target - m.lufs;
    let gain = want, limited = false;
    if (gain > 0) {
      const room = Number.isFinite(m.peakDb) ? NORM_PEAK_CEILING - m.peakDb : NORM_MAX_BOOST;
      const cap = Math.max(0, Math.min(room, NORM_MAX_BOOST));
      if (gain > cap) { gain = cap; limited = true; }
    }
    return { gain, silent: false, limited, short: want - gain };
  }

  return { measure, gainFor, kFilters, channelWeights };
})();
if (typeof window !== 'undefined') window.MiLoudness = MiLoudness;

// ── Results cache and measuring queue ─────────────────────────────────
const normCache    = new WeakMap();   // AudioBuffer -> Map(regionKey -> { lufs, peakDb })
const normInflight = new WeakMap();   // AudioBuffer -> Map(regionKey -> Promise)
const normTimers   = new WeakMap();   // cue / pad -> debounce timer
let normQueue = Promise.resolve();    // one measurement at a time

function normSettings() {
  const n = (show.settings && show.settings.normalize) || {};
  return {
    enabled: n.enabled !== false,
    target: Number.isFinite(n.target) ? n.target : NORM_DEFAULT_TARGET
  };
}
function normSetSettings(changes) {
  show.settings.normalize = Object.assign(normSettings(), changes);
  markDirty();
}

// The part of the file an owner plays, in seconds (same clamping as the engine's trimOf)
function normRegion(owner, buf) {
  if (owner.type === 'klick') return [0, buf.duration];
  const a = owner.audio;
  const s = Math.min(buf.duration, Math.max(0, a.start || 0));
  let e = Number.isFinite(a.end) && a.end > 0 ? Math.min(a.end, buf.duration) : buf.duration;
  if (e <= s + 0.01) e = buf.duration;
  if (e <= s + 0.01) return [0, buf.duration];
  return [s, e];
}
const normKey = (s, e) => `${s.toFixed(3)}|${e.toFixed(3)}`;

function normCached(buf, key) {
  const m = normCache.get(buf);
  return m ? m.get(key) || null : null;
}

function normMeasure(buf, s, e) {
  const key = normKey(s, e);
  const hit = normCached(buf, key);
  if (hit) return Promise.resolve(hit);
  let fl = normInflight.get(buf);
  if (!fl) { fl = new Map(); normInflight.set(buf, fl); }
  if (fl.has(key)) return fl.get(key);
  const p = normQueue.then(() => MiLoudness.measure(buf, s, e)).then(r => {
    let m = normCache.get(buf);
    if (!m) { m = new Map(); normCache.set(buf, m); }
    m.set(key, r);
    fl.delete(key);
    return r;
  }, err => { fl.delete(key); throw err; });
  normQueue = p.catch(() => {});
  fl.set(key, p);
  return p;
}

// Measurements are also kept with the cue (audio.loudness), so a saved show
// opens without measuring again. Matched by region and the file's sample
// count / rate / channels; anything else is measured fresh.
function normFileSig(buf) { return `${buf.length}/${buf.sampleRate}/${buf.numberOfChannels}`; }
function normSeed(owner, buf, key) {
  const L = owner.audio.loudness;
  if (!L || L.key !== key || L.sig !== normFileSig(buf) || normCached(buf, key)) return;
  let m = normCache.get(buf);
  if (!m) { m = new Map(); normCache.set(buf, m); }
  m.set(key, { lufs: Number.isFinite(L.lufs) ? L.lufs : -Infinity, peakDb: Number.isFinite(L.peakDb) ? L.peakDb : -Infinity });
}
function normRecord(owner, buf, key, r) {
  // Not markDirty: a measurement alone isn't an unsaved change; it goes with the next save
  owner.audio.loudness = { key, sig: normFileSig(buf), lufs: Number.isFinite(r.lufs) ? +r.lufs.toFixed(2) : null, peakDb: Number.isFinite(r.peakDb) ? +r.peakDb.toFixed(2) : null };
}

function normOwnerIsOn(owner) {
  if (!owner || !owner.audio || !owner.audio.normalize || !owner.audio.path) return false;
  if (owner.type === 'klick' && !(owner.klick && owner.klick.source === 'track')) return false;
  return true;
}

// Measure an owner's region (debounced), then apply it if it's playing
function normRequest(owner, now) {
  clearTimeout(normTimers.get(owner));
  const run = () => {
    normTimers.delete(owner);
    const buf = normOwnerIsOn(owner) ? engine.getBuffer(owner.audio.path) : null;
    if (!buf) return;
    const [s, e] = normRegion(owner, buf);
    const key = normKey(s, e);
    normSeed(owner, buf, key);
    normMeasure(buf, s, e).then(r => { normRecord(owner, buf, key, r); normApplied(owner); }, err => {
      toast(`Couldn’t measure loudness of “${baseName(owner.audio.path)}”: ${cleanErr(err)}`, 'err');
    });
  };
  if (now) run();
  else normTimers.set(owner, setTimeout(run, NORM_DEBOUNCE_MS));
}

// A measurement landed: running sound and the shown numbers catch up
function normApplied(owner) {
  if (owner.type !== 'klick') liveUpdate(owner);   // a Klick track's level applies on its next GO
  normRefreshInfo(owner);
}

// ── What playback uses ────────────────────────────────────────────────
// Gain in dB for an owner right now. Until its exact region is measured
// (a trim was just changed) it uses the whole-file result, or 0.
function normOffsetDb(owner) {
  const st = normSettings();
  if (!st.enabled || !normOwnerIsOn(owner)) return 0;
  const buf = engine.getBuffer(owner.audio.path);
  if (!buf) return 0;
  const [s, e] = normRegion(owner, buf);
  normSeed(owner, buf, normKey(s, e));
  let m = normCached(buf, normKey(s, e));
  if (!m) {
    normRequest(owner);
    m = normCached(buf, normKey(0, buf.duration));
  }
  return m ? MiLoudness.gainFor(m, st.target).gain : 0;
}

// An owner's Level with normalization added. Silence stays silence; a
// level that isn't silence never becomes silence.
function normLevel(owner) {
  const lv = owner.audio.level;
  if (!(lv > SILENCE_DB)) return lv;
  const off = normOffsetDb(owner);
  return off ? Math.max(SILENCE_DB + 0.5, lv + off) : lv;
}

// A Fade cue's level, relative to its target's normalized level (like the target's own Level)
function normFadeLevel(target, level) {
  if (!(level > SILENCE_DB) || !target) return level;
  const off = normOffsetDb(target);
  return off ? Math.max(SILENCE_DB + 0.5, level + off) : level;
}

// After a file loads: measure every owner of it that's normalized, so
// nothing plays un-normalized. app.js waits for this before "ready".
async function normPrime(path) {
  const buf = engine.getBuffer(path);
  if (!buf) return;
  const owners = audioOwners().filter(o => o.audio.path === path && normOwnerIsOn(o));
  for (const o of owners) {
    const [s, e] = normRegion(o, buf);
    const key = normKey(s, e);
    normSeed(o, buf, key);
    normRecord(o, buf, key, await normMeasure(buf, s, e));
  }
}

// ── Inspector / pad editor ────────────────────────────────────────────
const normFmt = v => `${v > 0.05 ? '+' : v < -0.05 ? '−' : ''}${Math.abs(v).toFixed(1)}`;

function normInfoText(owner) {
  const st = normSettings();
  if (!owner.audio.normalize) return 'Off: plays at the file’s own level.';
  if (!owner.audio.path) return `Matches loudness to ${normFmt(st.target)} LUFS once a file is chosen.`;
  const buf = engine.getBuffer(owner.audio.path);
  if (!buf) return 'Measures when the file has loaded.';
  const [s, e] = normRegion(owner, buf);
  normSeed(owner, buf, normKey(s, e));
  const m = normCached(buf, normKey(s, e));
  if (!m) { normRequest(owner); return 'Measuring loudness…'; }
  const g = MiLoudness.gainFor(m, st.target);
  if (g.silent) return 'Too quiet to measure: plays at the file’s own level.';
  let t = `Measured ${normFmt(m.lufs)} LUFS · ${normFmt(g.gain)} dB to reach ${normFmt(st.target)} LUFS.`;
  if (g.limited) t += ` Held back ${g.short.toFixed(1)} dB so peaks stay under ${NORM_PEAK_CEILING} dBFS.`;
  if (!st.enabled) t += ' Normalize is off for the show (meters box), so this isn’t applied now.';
  return t;
}

// The checkbox row and its note; app.js and klick-app.js put it under Level
function normRowHtml(owner) {
  const id = esc(owner.id);
  return `<div class="f-row"><span class="mi-label">Normalize</span>
      <label class="f-check"><input type="checkbox" data-f="audio.normalize" ${owner.audio.normalize ? 'checked' : ''}> Match loudness (${normFmt(normSettings().target)} LUFS)</label></div>
    <div class="f-note" data-norm-info="${id}">${esc(normInfoText(owner))}</div>`;
}

function normRefreshInfo(owner) {
  document.querySelectorAll(`[data-norm-info="${CSS.escape(owner.id)}"]`).forEach(el => { el.textContent = normInfoText(owner); });
}

// Everything normalized catches up after a show-wide change
function normRefreshAll() {
  for (const o of audioOwners()) {
    if (!o.audio.normalize) continue;
    if (o.type !== 'klick') liveUpdate(o);
    normRefreshInfo(o);
  }
  if (inspectorOpen) buildInspector();
  if (padsOpen) renderPadEditor();
  normRenderMaster();
}

// ── Meters box: show-wide Normalize ───────────────────────────────────
const normMasterEl   = document.getElementById('normMaster');
const normMasterTEl  = document.getElementById('normMasterTarget');

function normRenderMaster() {
  const st = normSettings();
  normMasterEl.checked = st.enabled;
  normMasterTEl.textContent = `${normFmt(st.target)} LUFS`;
}

// Edit mode only, so a stray click mid-show can't change every level
normMasterEl.addEventListener('click', e => {
  if (mode !== 'edit') {
    e.preventDefault();
    normMasterEl.blur();                    // Space must stay GO
    toast('Switch to Edit to turn Normalize on or off.', 'err');
  }
});
normMasterEl.addEventListener('change', () => {
  normSetSettings({ enabled: normMasterEl.checked });
  normRefreshAll();
  normMasterEl.blur();                      // Space means GO
  toast(normMasterEl.checked ? 'Normalize on: tracks play at matched loudness.' : 'Normalize off: everything plays at file level.', 'note');
});

// ── Utilities › Normalize… ────────────────────────────────────────────
function normSongOwners() {
  return show.cues.filter(c => (c.type === 'audio' && c.song) || (c.type === 'klick' && c.klick.source === 'track'));
}
function normTrackOwners() {
  return audioOwners().filter(o => o.type !== 'klick' || o.klick.source === 'track');
}

function normTurnOn(owners, what) {
  let n = 0;
  for (const o of owners) if (!o.audio.normalize) { o.audio.normalize = true; n++; }
  if (!n) { toast(`Normalize is already on for all ${what}.`, 'note'); return; }
  markDirty();
  for (const o of owners) normRequest(o, true);
  normRefreshAll();
  toast(`Normalize turned on for ${n} ${what}.`, 'ok');
}

async function normMenu() {
  if (mode !== 'edit') { toast('Switch to Edit to change Normalize.', 'err'); return; }
  const st = normSettings();
  const songs = normSongOwners(), tracks = normTrackOwners();
  const onS = songs.filter(o => o.audio.normalize).length, onT = tracks.filter(o => o.audio.normalize).length;
  const a = await ask('Normalize',
    `Matches each track’s loudness to ${normFmt(st.target)} LUFS so tracks from different sources play at the same level. Your audio files aren’t changed. Level then adds to the matched loudness.\n\n` +
    `Songs (audio cues ticked Song, Klick cues with a track): ${onS} of ${songs.length} on.\nAll tracks (cues and pads): ${onT} of ${tracks.length} on.\n\n` +
    `Normalize for the whole show: ${st.enabled ? 'on' : 'off'} (checkbox under the meters).`,
    [{ label: 'Cancel', value: null },
     { label: 'Change Target…', value: 'target' },
     { label: 'All Songs', value: 'songs' },
     { label: 'All Tracks', value: 'all', cls: 'mi-btn-go' }], null);
  if (a === 'target') return normPickTarget();
  if (a === 'songs') normTurnOn(songs, 'songs');
  if (a === 'all') normTurnOn(tracks, 'tracks');
}

async function normPickTarget() {
  const cur = normSettings().target;
  const t = await ask('Loudness target',
    `Now ${normFmt(cur)} LUFS. Higher is louder overall; lower leaves more room, so fewer quiet tracks are held back by their peaks. Raise or lower the mixer to suit; the tracks stay matched to each other.`,
    [{ label: 'Cancel', value: null }, ...NORM_TARGETS.map(v => ({ label: `${normFmt(v)}${v === cur ? ' ✓' : ''}`, value: v }))], null);
  if (t == null || t === cur) return;
  normSetSettings({ target: t });
  normRefreshAll();
  toast(`Loudness target ${normFmt(t)} LUFS.`, 'ok');
}

document.getElementById('miNormalize').addEventListener('click', normMenu);
normRenderMaster();
