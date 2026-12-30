'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKue: Klick timing (shared by the main window and the Klick View)
   No DOM, no audio. Turns a Klick cue's settings into a timeline of
   measures, beats and clicks, in seconds from the start of the count-in.

   Note values are measured in quarter notes (NOTE_Q). The tempo counts
   one "tempo note" (e.g. ♩. = 88 in 6/8); the "click on" value is what
   actually sounds, and can differ from the tempo note.
   ════════════════════════════════════════════════════════════════════ */

(() => {

const NOTE_Q = { w: 4, dh: 3, h: 2, dq: 1.5, q: 1, de: 0.75, e: 0.5, te: 1 / 3, s: 0.25 };
const NOTE_LABEL = {
  w: 'Whole', dh: 'Dotted half', h: 'Half', dq: 'Dotted quarter', q: 'Quarter',
  de: 'Dotted eighth', e: 'Eighth', te: 'Triplet eighth', s: 'Sixteenth'
};
const TEMPO_NOTES = ['h', 'dh', 'q', 'dq', 'e'];
const CLICK_NOTES = ['w', 'dh', 'h', 'dq', 'q', 'e', 'te', 's'];
const DENOMS = [1, 2, 4, 8, 16];
const SOUNDS = {
  sine: 'Sine click', beep: 'Beep',
  woodblock: 'Woodblock', cowbell: 'Cowbell', rimshot: 'Rimshot', clave: 'Clave', hihat: 'Hi-hat'
};
const VOICES = ['accent', 'beat', 'sub'];

const DEFAULTS = {
  level: 0,                 // cue level, dB
  num: 4, den: 4,
  bpm: 120, tempoNote: 'q',
  division: 'q',
  grouping: '',             // '' = automatic; e.g. "2+2+3" (in denominator notes)
  countIn: 2,
  firstBar: 1,
  length: 32,               // measures after the count-in
  untilStopped: false,
  sound: 'sine',
  voices: {
    accent: { on: true, note: 'B6', level: 0 },
    beat:   { on: true, note: 'B5', level: -3 },
    sub:    { on: true, note: 'F#5', level: -10 }
  },
  visualOnly: false,
  openView: true,
  changes: [],              // later phase: [{ bar, bpm?, tempoNote?, num?, den?, division?, grouping? }]
  // Linked track (Phase 4). The file itself is the cue's `audio` (copied into media/ on save).
  source: 'click',          // 'click' | 'track'
  trackAt: 0,               // seconds into the file where measure firstBar begins
  trackFit: true,           // length = enough measures to cover the track
  mutes: [],                // [{ from, to }] measure numbers, inclusive: track silent, click keeps going
  rehearseFrom: null,       // measure number to start at (count-in first); null = from the top
  holds: [],                // [{ bar, beat }] click-only: the click stops after that beat until GO / pedal
  // MIDI patch changes (2026-11-21; midi-out.js). Rows are { device, patch } ids from the show's keyboards.
  // start: sent on GO; events: sent on a measure / beat, or the "and" (half-way through the beat)
  midi: { start: [], events: [] }
};

function clampNum(v, lo, hi, fallback) {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
}
function clampInt(v, lo, hi, fallback) {
  return Math.round(clampNum(v, lo, hi, fallback));
}

function normalizeSends(list) {
  return (Array.isArray(list) ? list : []).filter(x => x && typeof x === 'object')
    .map(x => ({ device: x.device ? String(x.device) : null, patch: x.patch ? String(x.patch) : null }));
}
// Kept in the order typed (the inspector sorts them when it redraws)
function normalizeMidi(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    start: normalizeSends(r.start),
    // A new change has no measure or beat until they're typed in (null)
    events: (Array.isArray(r.events) ? r.events : []).filter(e => e && typeof e === 'object')
      .map(e => ({
        bar: e.bar == null || e.bar === '' || !Number.isFinite(parseFloat(e.bar)) ? null : Math.round(+e.bar),
        beat: e.beat == null || e.beat === '' || !Number.isFinite(parseFloat(e.beat)) ? null : Math.max(1, Math.round(+e.beat)),
        and: !!e.and, sends: normalizeSends(e.sends)
      }))
  };
}

function normalizeVoice(raw, d) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    on: r.on == null ? d.on : !!r.on,
    note: noteHz(r.note) ? String(r.note) : d.note,
    level: clampNum(r.level, -60, 12, d.level)
  };
}

// Fill in anything missing or out of range (older or hand-edited show files)
function normalize(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULTS;
  const k = {
    level: clampNum(r.level, -60, 12, d.level),
    num: clampInt(r.num, 1, 32, d.num),
    den: DENOMS.includes(+r.den) ? +r.den : d.den,
    bpm: clampNum(r.bpm, 20, 400, d.bpm),
    tempoNote: NOTE_Q[r.tempoNote] ? r.tempoNote : d.tempoNote,
    division: NOTE_Q[r.division] ? r.division : d.division,
    grouping: typeof r.grouping === 'string' ? r.grouping.trim() : '',
    countIn: clampInt(r.countIn, 0, 8, d.countIn),
    firstBar: clampInt(r.firstBar, -99, 9999, d.firstBar),
    length: clampInt(r.length, 1, 9999, d.length),
    untilStopped: !!r.untilStopped,
    sound: SOUNDS[r.sound] ? r.sound : d.sound,
    voices: {},
    visualOnly: !!r.visualOnly,
    openView: r.openView == null ? d.openView : !!r.openView,
    changes: Array.isArray(r.changes) ? r.changes.filter(c => c && Number.isFinite(+c.bar)).map(c => Object.assign({}, c, { bar: Math.round(+c.bar) })) : [],
    source: r.source === 'track' ? 'track' : 'click',
    trackAt: clampNum(r.trackAt, 0, 36000, 0),
    trackFit: r.trackFit == null ? d.trackFit : !!r.trackFit,
    mutes: Array.isArray(r.mutes) ? r.mutes.filter(m => m && Number.isFinite(parseFloat(m.from)) && Number.isFinite(parseFloat(m.to)))
      .map(m => { const a = Math.round(+m.from), b = Math.round(+m.to); return { from: Math.min(a, b), to: Math.max(a, b) }; }) : [],
    holds: Array.isArray(r.holds) ? r.holds.filter(h => h && Number.isFinite(parseFloat(h.bar)))
      .map(h => ({ bar: Math.round(+h.bar), beat: Math.max(1, Math.round(+h.beat || 1)) }))
      .sort((a, b) => a.bar - b.bar || a.beat - b.beat) : [],
    rehearseFrom: r.rehearseFrom == null || r.rehearseFrom === '' || !Number.isFinite(parseFloat(r.rehearseFrom)) ? null : Math.round(+r.rehearseFrom),
    midi: normalizeMidi(r.midi)
  };
  for (const v of VOICES) k.voices[v] = normalizeVoice(r.voices && r.voices[v], d.voices[v]);
  k.changes.sort((a, b) => a.bar - b.bar);
  return k;
}

// ── Beat grouping ────────────────────────────────────────────────────
// Groups are counted in denominator notes. Simple meters (x/4, x/2) beat
// on every denominator note; x/8 and x/16 group in 3s when they divide
// evenly (6/8 = 3+3), otherwise 2s with a 3 at the end (7/8 = 2+2+3).
function autoGroups(num, den) {
  if (den < 8) return Array(num).fill(1);
  if (num <= 3) return [num];
  if (num % 3 === 0) return Array(num / 3).fill(3);
  if (num % 2 === 0) return Array(num / 2).fill(2);
  return [...Array((num - 3) / 2).fill(2), 3];
}
function parseGrouping(str, num) {
  if (!str) return null;
  const parts = String(str).split(/[+\s,]+/).filter(Boolean).map(x => parseInt(x, 10));
  if (!parts.length || parts.some(x => !Number.isInteger(x) || x < 1)) return null;
  return parts.reduce((a, b) => a + b, 0) === num ? parts : null;
}
function groupsFor(s) {
  return parseGrouping(s.grouping, s.num) || autoGroups(s.num, s.den);
}

// ── One measure's shape ──────────────────────────────────────────────
function barShape(s) {
  const unitQ = 4 / s.den;
  const lenQ = s.num * unitQ;
  const secPerQ = 60 / (s.bpm * NOTE_Q[s.tempoNote]);
  const groups = groupsFor(s);
  const beatsQ = [];
  let acc = 0;
  for (const g of groups) { beatsQ.push(acc * unitQ); acc += g; }

  const divQ = NOTE_Q[s.division];
  const clicks = [];
  for (let k = 0; ; k++) {
    // Triplets: build from whole triplets so positions land exactly on beats
    const q = s.division === 'te' ? (k / 3) : k * divQ;
    if (q > lenQ - 1e-6) break;
    let beat = 0;
    for (let b = 0; b < beatsQ.length; b++) if (beatsQ[b] <= q + 1e-6) beat = b;
    const onBeat = beatsQ.some(b => Math.abs(b - q) < 1e-6);
    clicks.push({ t: q * secPerQ, kind: q < 1e-6 ? 'accent' : onBeat ? 'beat' : 'sub', beat });
  }
  return {
    num: s.num, den: s.den, bpm: s.bpm, tempoNote: s.tempoNote, division: s.division,
    len: lenQ * secPerQ,
    beats: beatsQ.map(q => q * secPerQ),
    groups,
    clicks
  };
}

// Settings in force at a given measure number (tempo/meter changes)
function settingsAt(k, barNumber) {
  const s = { num: k.num, den: k.den, bpm: k.bpm, tempoNote: k.tempoNote, division: k.division, grouping: k.grouping };
  for (const c of k.changes) {
    if (c.bar > barNumber) break;
    for (const f of ['num', 'den', 'bpm', 'tempoNote', 'division', 'grouping']) if (c[f] != null) s[f] = c[f];
  }
  return normalize(Object.assign({}, k, s, { changes: [] }));
}

// ── Timeline ─────────────────────────────────────────────────────────
// Bar index 0 is the first count-in measure. Measure numbers start at
// firstBar after the count-in. Bars are built on demand (Until stopped
// has no end).
const MAX_BARS = 100000;

class Timeline {
  constructor(klick) {
    this.k = normalize(klick);
    this.bars = [];
    this.finite = !this.k.untilStopped;
    // Rehearse from a measure: the count-in, then that measure onward
    this.lastBar = this.finite ? this.k.firstBar + this.k.length - 1 : Infinity;
    const rf = this.k.rehearseFrom;
    this.startBar = rf != null && rf > this.k.firstBar ? Math.min(rf, this.lastBar) : this.k.firstBar;
    this.barCount = this.finite ? this.k.countIn + (this.lastBar - this.startBar + 1) : Infinity;
    this._shapeCache = new Map();
  }

  _shapeFor(barNumber) {
    // Count-in measures use the first measure's settings
    const s = settingsAt(this.k, barNumber);
    const key = [s.num, s.den, s.bpm, s.tempoNote, s.division, s.grouping].join('|');
    let sh = this._shapeCache.get(key);
    if (!sh) { sh = barShape(s); this._shapeCache.set(key, sh); }
    return sh;
  }

  bar(i) {
    if (i < 0 || i >= this.barCount || i >= MAX_BARS) return null;
    while (this.bars.length <= i) {
      const j = this.bars.length;
      const prev = this.bars[j - 1];
      const countIn = j < this.k.countIn;
      const number = countIn ? null : this.startBar + (j - this.k.countIn);
      const shape = this._shapeFor(countIn ? this.startBar : number);
      this.bars.push({
        i: j,
        t: prev ? prev.t + prev.len : 0,
        len: shape.len,
        countIn,
        countNo: countIn ? j + 1 : null,      // 1..countIn
        number,
        label: countIn ? String(j + 1) : String(number),
        shape
      });
    }
    return this.bars[i];
  }

  total() {
    if (!this.finite) return Infinity;
    const last = this.bar(this.barCount - 1);
    return last ? last.t + last.len : 0;
  }

  // Which measure and beat a position (seconds) falls in
  locate(pos) {
    if (pos < 0) return { bar: this.bar(0), beat: -1, click: -1, before: true };
    // Extend, then binary search
    let hi = this.bars.length - 1;
    while ((hi < 0 || this.bars[hi].t + this.bars[hi].len <= pos) && this.bar(hi + 1)) hi++;
    let lo = 0;
    hi = this.bars.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.bars[mid].t <= pos) lo = mid; else hi = mid - 1;
    }
    const b = this.bars[lo];
    if (!b) return null;
    const off = pos - b.t;
    let beat = 0;
    for (let x = 0; x < b.shape.beats.length; x++) if (b.shape.beats[x] <= off + 1e-6) beat = x;
    let click = -1;
    for (let x = 0; x < b.shape.clicks.length; x++) if (b.shape.clicks[x].t <= off + 1e-6) click = x;
    const after = this.finite && pos >= this.total();
    return { bar: b, beat, click, after };
  }

  // Count-in length (seconds): where the first counted measure starts
  countInLength() {
    const b = this.bar(this.k.countIn);
    if (b) return b.t;
    return this.k.countIn ? this.bar(this.k.countIn - 1).t + this.bar(this.k.countIn - 1).len : 0;
  }

  // Start time of a measure number in this timeline (null if not in it)
  timeOfMeasure(n) {
    if (n < this.startBar || n > this.lastBar + 1) return null;
    if (n === this.lastBar + 1 && this.finite) return this.total();
    const b = this.bar(this.k.countIn + (n - this.startBar));
    return b ? b.t : null;
  }

  // Linked track: the timeline position where the file's time 0 sits,
  // and where the track starts playing. From the top, music before
  // measure firstBar (a pickup) plays under the count-in; when
  // rehearsing, the track comes in with the rehearsal measure.
  trackPlacement() {
    const cin = this.countInLength();
    let before = 0;                       // seconds from firstBar to startBar
    if (this.startBar > this.k.firstBar) {
      const plain = new Timeline(Object.assign({}, this.k, { countIn: 0, rehearseFrom: null, untilStopped: true }));
      before = plain.bar(this.startBar - this.k.firstBar).t;
    }
    const zero = cin - this.k.trackAt - before;
    const rehearsing = this.startBar > this.k.firstBar;
    return { zero, startPos: rehearsing ? cin : Math.max(0, zero) };
  }

  // Hold points as timeline times: where the held beat's click sounds
  holdTimes() {
    const out = [];
    for (const h of this.k.holds) {
      const t = this.timeOfMeasure(h.bar);
      if (t == null || h.bar > this.lastBar) continue;
      const b = this.bar(this.k.countIn + (h.bar - this.startBar));
      if (!b) continue;
      const beatT = b.shape.beats[Math.min(h.beat, b.shape.beats.length) - 1];
      out.push({ t: t + beatT, bar: h.bar, beat: Math.min(h.beat, b.shape.beats.length) });
    }
    return out;
  }

  // Time of measure n, beat (1-based), or its "and" (half-way through the
  // beat); null when the measure isn't in this timeline. A beat past the
  // end of a measure counts as its last beat.
  timeOfBeat(n, beat, and) {
    if (n < this.startBar || n > this.lastBar) return null;
    const b = this.bar(this.k.countIn + (n - this.startBar));
    if (!b) return null;
    const beats = b.shape.beats;
    const i = Math.max(0, Math.min(beats.length - 1, Math.round(beat || 1) - 1));
    let t = b.t + beats[i];
    if (and) t += ((i + 1 < beats.length ? beats[i + 1] : b.len) - beats[i]) / 2;
    return t;
  }

  // Track mutes as timeline ranges [a, b)
  muteRanges() {
    const out = [];
    for (const m of this.k.mutes) {
      const from = Math.max(m.from, this.startBar);
      const to = Math.min(m.to, this.lastBar);
      if (to < from) continue;
      const a = this.timeOfMeasure(from);
      const b = this.timeOfMeasure(to + 1);
      if (a != null && b != null && b > a) out.push([a, b]);
    }
    return out;
  }

  // First click at or after a position: { bar index, click index }
  cursorAt(pos) {
    const loc = this.locate(Math.max(0, pos));
    if (!loc || !loc.bar) return { bar: 0, click: 0 };
    const b = loc.bar;
    const off = Math.max(0, pos) - b.t;
    let c = b.shape.clicks.findIndex(k => k.t >= off - 1e-6);
    if (c < 0) return { bar: b.i + 1, click: 0 };
    return { bar: b.i, click: c };
  }
}

// ── Note names (C4…C8) ───────────────────────────────────────────────
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function noteHz(name) {
  const m = /^([A-G])(#?)(\d)$/.exec(String(name || ''));
  if (!m) return 0;
  const midi = (+m[3] + 1) * 12 + NAMES.indexOf(m[1] + m[2]);
  if (midi < 60 || midi > 108) return 0;        // C4..C8
  return 440 * Math.pow(2, (midi - 69) / 12);
}
const NOTE_NAMES = [];
for (let o = 4; o <= 8; o++) for (const n of NAMES) { if (o === 8 && n !== 'C') break; NOTE_NAMES.push(n + o); }

function tempoText(k) {
  const sym = { w: '𝅝', dh: '𝅗𝅥.', h: '𝅗𝅥', dq: '♩.', q: '♩', de: '♪.', e: '♪', te: '♪3', s: '𝅘𝅥𝅯' };
  return `${sym[k.tempoNote] || '♩'} = ${+k.bpm.toFixed(2)}`;
}

// Measures needed (from firstBar) to cover `seconds` of music
function measuresToCover(klick, seconds) {
  const tl = new Timeline(Object.assign({}, normalize(klick), { countIn: 0, rehearseFrom: null, untilStopped: true }));
  if (!(seconds > 0)) return 1;
  for (let i = 0; i < MAX_BARS; i++) {
    const b = tl.bar(i);
    if (b.t + b.len >= seconds - 0.02) return i + 1;   // 20 ms of slack for a ring-out
  }
  return MAX_BARS;
}

const api = {
  NOTE_Q, NOTE_LABEL, TEMPO_NOTES, CLICK_NOTES, DENOMS, SOUNDS, VOICES, NOTE_NAMES, DEFAULTS,
  normalize, autoGroups, parseGrouping, groupsFor, barShape, noteHz, tempoText, Timeline, measuresToCover
};
if (typeof window !== 'undefined') window.MiKlickTime = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;

})();
