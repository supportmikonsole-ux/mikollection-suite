'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKue: waveform view with trim handles
   Draws one audio target ({ audio:{ path, start, end, fadeIn, fadeOut } })
   on a canvas: waveform, dimmed area outside the trim, fade ramps, Start
   and End handles, a preview cursor, playheads and a time ruler.

   Mouse: drag a handle to trim · click to place the preview cursor ·
   drag elsewhere to scroll · wheel to zoom (Shift+wheel scrolls).

   Written against a generic target so the hot-key pads can reuse it.
   ════════════════════════════════════════════════════════════════════ */

(() => {

const PEAK_BUCKETS = 8000;        // overview resolution, cached per AudioBuffer
const RULER_H      = 18;
const HANDLE_HIT   = 7;           // px either side of a handle that grabs it
const MIN_VIEW     = 0.05;        // seconds: deepest zoom
const DRAG_SLOP    = 3;           // px before a click becomes a drag
const MIN_TRIM     = 0.05;        // seconds between Start and End
const FADE_Y       = 30;          // px from the top: fade handles sit here
const FADE_HIT     = 9;           // px radius that grabs a fade handle
const FADE_SNAP    = 5;           // px: within this of S/E a fade snaps to 0

const COLORS = {
  wave:      '#4cc4c4',
  waveDim:   'rgba(76,196,196,0.28)',
  outside:   'rgba(0,0,0,0.45)',
  center:    'rgba(240,232,208,0.12)',
  handle:    '#d4a84b',
  handleHot: '#ffe08a',
  fade:      '#f0e8d0',
  cursor:    'rgba(240,232,208,0.85)',
  playhead:  '#f0e8d0',
  preview:   '#60c890',
  ruler:     '#c0b090',
  rulerLine: 'rgba(192,176,144,0.35)',
  bg:        '#141210'
};

const peakCache = new WeakMap();  // AudioBuffer -> Float32Array [min0,max0,min1,max1,...]

function overviewPeaks(buf) {
  let p = peakCache.get(buf);
  if (p) return p;
  const n = Math.min(PEAK_BUCKETS, buf.length);
  p = new Float32Array(n * 2);
  const chans = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
  const per = buf.length / n;
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * per), b = Math.max(a + 1, Math.floor((i + 1) * per));
    let lo = 0, hi = 0;
    for (const d of chans) {
      for (let j = a; j < b; j++) {
        const v = d[j];
        if (v < lo) lo = v; else if (v > hi) hi = v;
      }
    }
    p[i * 2] = lo; p[i * 2 + 1] = hi;
  }
  peakCache.set(buf, p);
  return p;
}

// Min/max for one pixel column covering [t0, t1) seconds
function columnPeak(buf, peaks, t0, t1, out) {
  const dur = buf.duration;
  const nBuckets = peaks.length / 2;
  const bucketDur = dur / nBuckets;
  let lo = 0, hi = 0;
  if (t1 - t0 >= bucketDur) {
    // Zoomed out: read the overview
    const a = Math.max(0, Math.floor(t0 / bucketDur));
    const b = Math.min(nBuckets, Math.ceil(t1 / bucketDur));
    for (let i = a; i < b; i++) {
      if (peaks[i * 2] < lo) lo = peaks[i * 2];
      if (peaks[i * 2 + 1] > hi) hi = peaks[i * 2 + 1];
    }
  } else {
    // Zoomed in past the overview: read samples directly
    const sr = buf.sampleRate;
    const a = Math.max(0, Math.floor(t0 * sr));
    const b = Math.min(buf.length, Math.max(a + 1, Math.ceil(t1 * sr)));
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let j = a; j < b; j++) {
        const v = d[j];
        if (v < lo) lo = v; else if (v > hi) hi = v;
      }
    }
  }
  out[0] = lo; out[1] = hi;
}

function niceStep(secPerPx) {
  const target = secPerPx * 90;   // a label about every 90 px
  const steps = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  for (const s of steps) if (s >= target) return s;
  return 1200;
}

function fmtRuler(t, step) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  const dec = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  const ss = s.toFixed(dec);
  return `${m}:${s < 10 ? '0' : ''}${ss}`;
}

class WaveView {
  /**
   * opts.canvas      the <canvas>
   * opts.getBuffer   (path) => AudioBuffer | null
   * opts.onTrim      (target, changes) => void   while dragging; changes has any
   *                  of start, end, fadeIn, fadeOut (seconds; end null = file end)
   * opts.onCursor    (seconds | null) => void           cursor placed or cleared
   * opts.fadeShape   (from, to, t) => gain               same curve as the engine
   */
  constructor(opts) {
    this.canvas = opts.canvas;
    this.ctx = this.canvas.getContext('2d');
    this.getBuffer = opts.getBuffer;
    this.onTrim = opts.onTrim || (() => {});
    this.onCursor = opts.onCursor || (() => {});
    this.fadeShape = opts.fadeShape;

    this.target = null;
    this.viewStart = 0;
    this.viewEnd = 1;
    this.cursor = null;          // preview-from position (s)
    this.playheads = [];         // [{ t, kind:'main'|'preview' }]
    this.hot = null;             // 'start' | 'end' | null (hover)
    this._drag = null;
    this._col = new Float32Array(2);

    this._bind();
  }

  // ── Target / view ──────────────────────────────────────────────────
  setTarget(target) {
    const same = this.target && target && this.target.id === target.id && this.target.audio.path === target.audio.path;
    this.target = target;
    if (!same) { this.cursor = null; this.fit(); }
    this.draw();
  }

  buffer() {
    return this.target && this.target.audio && this.target.audio.path ? this.getBuffer(this.target.audio.path) : null;
  }

  fit() {
    const buf = this.buffer();
    this.viewStart = 0;
    this.viewEnd = buf ? buf.duration : 1;
    this.draw();
  }

  trim() {
    const buf = this.buffer();
    const a = this.target.audio;
    const dur = buf ? buf.duration : 0;
    const start = Math.min(Math.max(0, a.start || 0), dur);
    let end = Number.isFinite(a.end) && a.end > 0 ? Math.min(a.end, dur) : dur;
    if (end <= start + 0.01) end = dur;
    return { start, end, dur };
  }

  // ── Coordinates ────────────────────────────────────────────────────
  _size() {
    const r = this.canvas.getBoundingClientRect();
    return { w: Math.max(1, r.width), h: Math.max(1, r.height) };
  }
  tToX(t, w) { return (t - this.viewStart) / (this.viewEnd - this.viewStart) * w; }
  xToT(x, w) { return this.viewStart + x / w * (this.viewEnd - this.viewStart); }

  _clampView() {
    const buf = this.buffer();
    const dur = buf ? buf.duration : 1;
    let len = Math.min(dur, Math.max(MIN_VIEW, this.viewEnd - this.viewStart));
    let s = Math.max(0, Math.min(dur - len, this.viewStart));
    this.viewStart = s;
    this.viewEnd = s + len;
  }

  // ── Drawing ────────────────────────────────────────────────────────
  draw() {
    const { w, h } = this._size();
    const dpr = window.devicePixelRatio || 1;
    const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw; this.canvas.height = ch;
    }
    const g = this.ctx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.fillStyle = COLORS.bg;
    g.fillRect(0, 0, w, h);

    const buf = this.buffer();
    if (!buf) return;

    const waveH = h - RULER_H;
    const mid = waveH / 2;
    const amp = waveH / 2 - 4;
    const { start, end } = this.trim();
    const xs = this.tToX(start, w), xe = this.tToX(end, w);
    const peaks = overviewPeaks(buf);
    const secPerPx = (this.viewEnd - this.viewStart) / w;

    // Center line
    g.fillStyle = COLORS.center;
    g.fillRect(0, Math.round(mid), w, 1);

    // Waveform, one column per pixel
    for (let x = 0; x < w; x++) {
      const t0 = this.viewStart + x * secPerPx;
      if (t0 >= buf.duration) break;
      columnPeak(buf, peaks, t0, t0 + secPerPx, this._col);
      const y1 = mid - this._col[1] * amp;
      const y2 = mid - this._col[0] * amp;
      g.fillStyle = (x >= xs && x <= xe) ? COLORS.wave : COLORS.waveDim;
      g.fillRect(x, y1, 1, Math.max(1, y2 - y1));
    }

    // Dim outside the trim
    g.fillStyle = COLORS.outside;
    if (xs > 0) g.fillRect(0, 0, Math.min(w, xs), waveH);
    if (xe < w) g.fillRect(Math.max(0, xe), 0, w - Math.max(0, xe), waveH);

    // Fade ramps. The area the fade takes away is shaded, then the curve is
    // drawn with a dark edge so it stays visible over a dense waveform.
    const a = this.target.audio;
    const fi = Math.min(Math.max(0, a.fadeIn || 0), end - start);
    const fo = Math.min(Math.max(0, a.fadeOut || 0), end - start);
    const envY = gain => waveH - 3 - gain * (waveH - 6);
    const fadePath = (t0, len, from, to) => {
      const pts = [];
      for (let i = 0; i <= 48; i++) {
        pts.push([this.tToX(t0 + len * i / 48, w), envY(this.fadeShape(from, to, i / 48))]);
      }
      return pts;
    };
    const drawFade = pts => {
      // Shade above the curve (the part of the sound the fade removes)
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.beginPath();
      g.moveTo(pts[0][0], 0);
      for (const [x, y] of pts) g.lineTo(x, y);
      g.lineTo(pts[pts.length - 1][0], 0);
      g.closePath();
      g.fill();
      // Curve: dark under-stroke, then cream
      for (const [width, color] of [[4, 'rgba(0,0,0,0.75)'], [2, COLORS.fade]]) {
        g.strokeStyle = color;
        g.lineWidth = width;
        g.beginPath();
        pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.stroke();
      }
    };
    if (fi > 0) drawFade(fadePath(start, fi, 0, 1));
    if (fo > 0) drawFade(fadePath(end - fo, fo, 1, 0));

    // Handles
    this._drawHandle(g, xs, waveH, 'start');
    this._drawHandle(g, xe, waveH, 'end');
    this._drawFadeHandle(g, this.tToX(start + fi, w), 'fadeIn');
    this._drawFadeHandle(g, this.tToX(end - fo, w), 'fadeOut');

    // Preview cursor
    if (this.cursor !== null) {
      const x = Math.round(this.tToX(this.cursor, w)) + 0.5;
      if (x >= 0 && x <= w) {
        g.strokeStyle = COLORS.cursor;
        g.setLineDash([4, 3]);
        g.lineWidth = 1;
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x, waveH); g.stroke();
        g.setLineDash([]);
      }
    }

    // Playheads
    for (const p of this.playheads) {
      const x = Math.round(this.tToX(p.t, w)) + 0.5;
      if (x < 0 || x > w) continue;
      g.strokeStyle = p.kind === 'preview' ? COLORS.preview : COLORS.playhead;
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, waveH); g.stroke();
    }

    // Ruler
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, waveH, w, RULER_H);
    const step = niceStep(secPerPx);
    const first = Math.ceil(this.viewStart / step) * step;
    g.font = '10px "Share Tech Mono", monospace';
    g.textBaseline = 'middle';
    for (let t = first; t <= this.viewEnd + 1e-9; t += step) {
      const x = Math.round(this.tToX(t, w)) + 0.5;
      g.fillStyle = COLORS.rulerLine;
      g.fillRect(x, waveH, 1, 5);
      g.fillStyle = COLORS.ruler;
      const label = fmtRuler(t, step);
      const tw = g.measureText(label).width;
      if (x + 3 + tw < w) g.fillText(label, x + 3, waveH + RULER_H / 2 + 1);
    }
  }

  _drawHandle(g, x, waveH, which) {
    const { w } = this._size();
    if (x < -8 || x > w + 8) return;
    const hot = this.hot === which || (this._drag && this._drag.kind === which);
    const color = hot ? COLORS.handleHot : COLORS.handle;
    const xx = Math.round(x) + 0.5;
    g.strokeStyle = color;
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(xx, 0); g.lineTo(xx, waveH); g.stroke();
    // Grab tab, pointing into the kept region
    g.fillStyle = color;
    g.beginPath();
    if (which === 'start') { g.moveTo(xx, 0); g.lineTo(xx + 11, 0); g.lineTo(xx + 11, 12); g.lineTo(xx, 18); }
    else                   { g.moveTo(xx, 0); g.lineTo(xx - 11, 0); g.lineTo(xx - 11, 12); g.lineTo(xx, 18); }
    g.closePath(); g.fill();
    g.fillStyle = '#1a1408';
    g.font = 'bold 9px "Barlow Condensed", sans-serif';
    g.textBaseline = 'middle';
    g.fillText(which === 'start' ? 'S' : 'E', which === 'start' ? xx + 3 : xx - 9, 7);
  }

  // Small diamond: drag sideways to set the fade length
  _drawFadeHandle(g, x, which) {
    const { w } = this._size();
    if (x < -8 || x > w + 8) return;
    const hot = this.hot === which || (this._drag && this._drag.kind === which);
    const r = hot ? 7 : 6;
    g.beginPath();
    g.moveTo(x, FADE_Y - r); g.lineTo(x + r, FADE_Y); g.lineTo(x, FADE_Y + r); g.lineTo(x - r, FADE_Y);
    g.closePath();
    g.fillStyle = hot ? COLORS.handleHot : COLORS.fade;
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.8)';
    g.lineWidth = 1.5;
    g.stroke();
  }

  // ── Mouse ──────────────────────────────────────────────────────────
  fadeLens() {
    const a = this.target.audio;
    const { start, end } = this.trim();
    const len = end - start;
    return {
      fi: Math.min(Math.max(0, a.fadeIn || 0), len),
      fo: Math.min(Math.max(0, a.fadeOut || 0), len)
    };
  }

  _hitHandle(x, w, y) {
    if (!this.buffer()) return null;
    const { start, end } = this.trim();
    // Fade diamonds first: they sit on top of the S/E lines when a fade is 0
    if (Number.isFinite(y) && Math.abs(y - FADE_Y) <= FADE_HIT) {
      const { fi, fo } = this.fadeLens();
      const dfi = Math.abs(x - this.tToX(start + fi, w));
      const dfo = Math.abs(x - this.tToX(end - fo, w));
      if (dfi <= FADE_HIT && dfi <= dfo) return 'fadeIn';
      if (dfo <= FADE_HIT) return 'fadeOut';
    }
    const ds = Math.abs(x - this.tToX(start, w));
    const de = Math.abs(x - this.tToX(end, w));
    if (ds <= HANDLE_HIT && ds <= de) return 'start';
    if (de <= HANDLE_HIT) return 'end';
    return null;
  }

  _bind() {
    const cv = this.canvas;
    const localX = e => e.clientX - cv.getBoundingClientRect().left;
    const localY = e => e.clientY - cv.getBoundingClientRect().top;

    cv.addEventListener('pointermove', e => {
      if (this._drag) return;
      const { w } = this._size();
      const hit = this._hitHandle(localX(e), w, localY(e));
      if (hit !== this.hot) { this.hot = hit; this.draw(); }
      cv.style.cursor = hit ? 'ew-resize' : 'default';
    });
    cv.addEventListener('pointerleave', () => {
      if (!this._drag && this.hot) { this.hot = null; this.draw(); }
    });

    cv.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !this.buffer()) return;
      const { w } = this._size();
      const x = localX(e);
      const hit = this._hitHandle(x, w, localY(e));
      cv.setPointerCapture(e.pointerId);
      this._drag = { kind: hit || 'pan', x0: x, moved: false, viewStart0: this.viewStart, viewEnd0: this.viewEnd };
      e.preventDefault();
    });

    cv.addEventListener('pointermove', e => {
      const d = this._drag;
      if (!d) return;
      const { w } = this._size();
      const x = localX(e);
      if (!d.moved && Math.abs(x - d.x0) < DRAG_SLOP) return;
      d.moved = true;
      if (d.kind === 'pan') {
        const dt = (x - d.x0) / w * (d.viewEnd0 - d.viewStart0);
        this.viewStart = d.viewStart0 - dt;
        this.viewEnd = d.viewEnd0 - dt;
        this._clampView();
        cv.style.cursor = 'grabbing';
        this.draw();
        return;
      }
      // Handle drag
      const { start, end, dur } = this.trim();
      const t = Math.min(dur, Math.max(0, this.xToT(x, w)));
      const snap = FADE_SNAP / w * (this.viewEnd - this.viewStart);   // seconds
      if (d.kind === 'start') {
        const ns = Math.min(t, end - MIN_TRIM);
        this.onTrim(this.target, { start: round3(Math.max(0, ns)) });
      } else if (d.kind === 'end') {
        const ne = Math.max(t, start + MIN_TRIM);
        // Dragged to the very end of the file means "play to the end"
        this.onTrim(this.target, { end: ne >= dur - 0.005 ? null : round3(ne) });
      } else if (d.kind === 'fadeIn') {
        const { fo } = this.fadeLens();
        let v = Math.min(Math.max(0, t - start), end - start - fo);
        if (v < snap) v = 0;
        this.onTrim(this.target, { fadeIn: round2(v) });
      } else if (d.kind === 'fadeOut') {
        const { fi } = this.fadeLens();
        let v = Math.min(Math.max(0, end - t), end - start - fi);
        if (v < snap) v = 0;
        this.onTrim(this.target, { fadeOut: round2(v) });
      }
      this.draw();
    });

    const finish = e => {
      const d = this._drag;
      if (!d) return;
      this._drag = null;
      try { cv.releasePointerCapture(e.pointerId); } catch (_) {}
      cv.style.cursor = 'default';
      if (d.kind === 'pan' && !d.moved) {
        // A click: place the preview cursor (click on it again to clear)
        const { w } = this._size();
        const t = Math.max(0, Math.min(this.trim().dur, this.xToT(d.x0, w)));
        const near = this.cursor !== null && Math.abs(this.tToX(this.cursor, w) - d.x0) <= 4;
        this.cursor = near ? null : round3(t);
        this.onCursor(this.cursor);
      }
      this.draw();
    };
    cv.addEventListener('pointerup', finish);
    cv.addEventListener('pointercancel', finish);

    cv.addEventListener('wheel', e => {
      if (!this.buffer()) return;
      e.preventDefault();
      const { w } = this._size();
      const len = this.viewEnd - this.viewStart;
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const d = (e.shiftKey ? e.deltaY : e.deltaX) / w * len;
        this.viewStart += d; this.viewEnd += d;
      } else {
        const x = localX(e);
        const tAt = this.xToT(x, w);
        const factor = Math.exp(e.deltaY * 0.0015);
        const nl = len * factor;
        this.viewStart = tAt - (x / w) * nl;
        this.viewEnd = this.viewStart + nl;
      }
      this._clampView();
      this.draw();
    }, { passive: false });

    new ResizeObserver(() => this.draw()).observe(cv);
  }
}

function round3(v) { return Math.round(v * 1000) / 1000; }
function round2(v) { return Math.round(v * 100) / 100; }

window.MiWaveView = WaveView;

})();
