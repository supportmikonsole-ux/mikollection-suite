'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: Video (Phase 12, MiStage_Blocking_Scope.md §9)
   - Video… on the play bar and in Utilities (Show Choir and Dramatic).
   - What: this scene / act / whole show (Show Choir: song / whole show),
     from its first beat. Director View, Performers' View, or both (two files).
     Hold and Move from the play bar, 1920×1080 or 1280×720 at 30 frames a
     second, an optional 2 s title card and beat captions.
   - Mike, 2026-10-25: the first beat holds for the full Hold time, so does the
     last; the frame is the drawing without the grid.
   - Made frame by frame, not recorded: the stage, platforms, set pieces and
     number line are drawn once per scene from the same SVG as the screen
     (with the app's fonts, through main.js), and the circles are painted on
     top each frame. Encoded with WebCodecs: MP4 (H.264, the computer's own
     encoder) through mp4-muxer, or WebM (VP9) through webm-muxer when this
     computer can't make H.264. Saved to <folder>/videos/.
   Loaded after play.js.
   ════════════════════════════════════════════════════════════════════ */

const VD_FPS = 30;
const VD_SIZES = { '1080': [1920, 1080], '720': [1280, 720] };
const VD_AVC = { '1080': ['avc1.640028', 'avc1.4d0028', 'avc1.42e028'], '720': ['avc1.64001f', 'avc1.4d001f', 'avc1.42001f'] };
const VD_VP = ['vp09.00.40.08', 'vp8'];
const vdOverlay = document.getElementById('vdOverlay');
const vdBody = document.getElementById('vdBody');
let vd = null;            // the window: { x, range, view, size, title, captions, probe, busy, cancel, done }
function vdIsOpen() { return vdOverlay.classList.contains('open'); }

// What this computer can encode, per size: { '1080': { mp4: codec|'', webm: codec|'' }, … }
let vdProbeCache = null;
async function vdProbe() {
  if (vdProbeCache) return vdProbeCache;
  const out = {};
  for (const size of Object.keys(VD_SIZES)) {
    const [w, h] = VD_SIZES[size];
    const ok = async c => {
      if (typeof VideoEncoder === 'undefined') return false;
      try { const r = await VideoEncoder.isConfigSupported(vdConfig(c, w, h)); return !!(r && r.supported); } catch (_) { return false; }
    };
    let mp4 = '', webm = '';
    for (const c of VD_AVC[size]) if (await ok(c)) { mp4 = c; break; }
    for (const c of VD_VP) if (await ok(c)) { webm = c; break; }
    out[size] = { mp4, webm };
  }
  vdProbeCache = out;
  return out;
}
function vdConfig(codec, w, h) {
  const c = { codec, width: w, height: h, bitrate: w >= 1920 ? 8000000 : 4000000, framerate: VD_FPS, latencyMode: 'quality' };
  if (codec.startsWith('avc1')) c.avc = { format: 'avc' };
  return c;
}

// ── The window ────────────────────────────────────────────────────────
async function vdOpen() {
  if (!isBlocking()) return;
  pbStop();
  const x = pbHere() || (allBeats()[0] || null);
  if (!x) { toast(`Add ${twoLv() ? 'a song and its positions' : 'an act, a scene and its beats'} first.`, 'err'); return; }
  const P = pbSet();
  vd = { x, range: P.range, view: x.beat.view === 'singers' ? 'singers' : 'director', size: '1080', title: true, captions: true, probe: null, busy: false, cancel: false, done: null };
  vdRender();
  vdOverlay.classList.add('open');
  vd.probe = await vdProbe();
  if (vd && !vd.busy) vdRender();
}
function vdClose() { if (vd && vd.busy) { vd.cancel = true; return; } vdOverlay.classList.remove('open'); vd = null; }
function vdRangeName(range, x) {
  if (range === 'show') return ens.name || untitledName(ens.kind);
  if (range === 'act' || range === 'song') return x.act.name;
  return `${x.act.name} › ${x.scene.name}`;
}
function vdRender() {
  const P = pbSet(), two = twoLv(), w = two ? 'position' : 'beat';
  const seq = pbSeq(vd.range, vd.x);
  const ranges = two ? [['song', `This song (${vd.x.act.name})`], ['show', 'The whole show']]
    : [['scene', `This ${lvLower(1)} (${vd.x.scene.name})`], ['act', `This ${lvLower(0)} (${vd.x.act.name})`], ['show', 'The whole show']];
  const secs = (vd.title ? 2.5 : 0) + P.hold + Math.max(0, seq.length - 1) * (P.move + P.hold);
  const fmt = s => s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`;
  const pr = vd.probe && vd.probe[vd.size];
  const kind = pr ? (pr.mp4 ? 'MP4' : pr.webm ? 'WebM' : '') : null;
  const fmtLine = pr == null ? 'Checking what this computer can make…'
    : pr.mp4 ? `This computer can make MP4 (H.264, ${pr.mp4}). It plays on Windows, Mac, iPhone and Android.`
    : pr.webm ? 'This computer can’t make MP4 here, so the video will be WebM (VP9). It plays in Chrome, Edge, Firefox, VLC and Windows Media Player, but not in QuickTime or on iPhones.'
    : 'This computer can’t make video here (no H.264 or VP9 encoder found).';
  const radio = (name, val, cur, label, extra) => `<label class="pr-kind"><input type="radio" name="${name}" value="${val}"${cur === val ? ' checked' : ''}${vd.busy ? ' disabled' : ''}> ${esc(label)}${extra ? ` <span>${esc(extra)}</span>` : ''}</label>`;
  const sel = (key, list, v) => `<select class="mi-select" data-vd="${key}"${vd.busy ? ' disabled' : ''}>${list.map(o => `<option value="${o}"${o === v ? ' selected' : ''}>${o} s</option>`).join('')}</select>`;
  vdBody.innerHTML = `
    <div class="modal-title">Video</div>
    <div class="modal-sub">${esc(seq.length)} ${w}${seq.length === 1 ? '' : 's'} from the first, each held ${P.hold} s with ${P.move} s moves · about ${fmt(secs)} · 30 frames a second</div>
    <div class="vd-grid">
      <div class="vd-sec"><div class="mi-label">What</div>${ranges.map(([v, l]) => radio('vdRange', v, vd.range, l, `${pbSeq(v, vd.x).length} ${w}${pbSeq(v, vd.x).length === 1 ? '' : 's'}`)).join('')}</div>
      <div class="vd-sec"><div class="mi-label">View</div>${radio('vdView', 'director', vd.view, 'Director View')}${radio('vdView', 'singers', vd.view, 'Performers’ View')}${radio('vdView', 'both', vd.view, 'Both', 'two files')}</div>
      <div class="vd-sec"><div class="mi-label">Timing</div>
        <label class="vd-row">Hold ${sel('hold', PB_HOLDS, P.hold)}</label><label class="vd-row">Move ${sel('move', PB_MOVES, P.move)}</label>
        <div class="f-hint">The same times as the play bar.</div></div>
      <div class="vd-sec"><div class="mi-label">Size</div>${radio('vdSize', '1080', vd.size, '1920 × 1080')}${radio('vdSize', '720', vd.size, '1280 × 720')}
        <label class="f-check"><input type="checkbox" id="vdTitle"${vd.title ? ' checked' : ''}${vd.busy ? ' disabled' : ''}> Title card (2 s)</label>
        <label class="f-check"><input type="checkbox" id="vdCaps"${vd.captions ? ' checked' : ''}${vd.busy ? ' disabled' : ''}> ${two ? 'Position' : 'Beat'} names in the corner</label></div>
    </div>
    <div class="vd-fmt${pr && !pr.mp4 ? ' warn' : ''}">${esc(fmtLine)}</div>
    ${vd.busy ? `<div class="vd-prog"><div class="vd-bar"><div id="vdBar" style="width:0%"></div></div><div class="f-hint" id="vdProg">Starting…</div></div>` : ''}
    ${vd.done ? `<div class="vd-done">Saved ${esc(vd.done.map(d => d.name).join(' and '))} in the videos folder.</div>` : ''}
    <div class="modal-btns">
      ${vd.done && !vd.busy ? `<button class="mi-btn" id="vdReveal">Show in Folder</button><button class="mi-btn" id="vdPlayFile">Open</button>` : ''}
      <button class="mi-btn" id="vdCancel">${vd.busy ? 'Cancel' : 'Close'}</button>
      ${vd.busy ? '' : `<button class="mi-btn mi-btn-go" id="vdGo" style="padding:9px 18px"${kind ? '' : ' disabled'}>Make ${kind || ''} Video${vd.view === 'both' ? 's' : ''}</button>`}
    </div>`;
}
vdBody.addEventListener('change', e => {
  if (!vd || vd.busy) return;
  const t = e.target, P = pbSet();
  if (t.name === 'vdRange') vd.range = t.value;
  else if (t.name === 'vdView') vd.view = t.value;
  else if (t.name === 'vdSize') vd.size = VD_SIZES[t.value] ? t.value : '1080';
  else if (t.id === 'vdTitle') vd.title = t.checked;
  else if (t.id === 'vdCaps') vd.captions = t.checked;
  else if (t.dataset.vd === 'hold') { P.hold = PB_HOLDS.includes(+t.value) ? +t.value : 6; markDirty(); }
  else if (t.dataset.vd === 'move') { P.move = PB_MOVES.includes(+t.value) ? +t.value : 2; markDirty(); }
  else return;
  if (t.name === 'vdRange' && ['scene', 'act', 'song', 'show'].includes(t.value)) { P.range = t.value; markDirty(); }
  vd.done = null;
  vdRender();
});
vdBody.addEventListener('click', e => {
  if (!vd) return;
  if (e.target.id === 'vdCancel') { vdClose(); return; }
  if (e.target.id === 'vdGo') { vdMake(); return; }
  if (e.target.id === 'vdReveal' && vd.done) { bridge.reports.reveal(vd.done[vd.done.length - 1].path); return; }
  if (e.target.id === 'vdPlayFile' && vd.done) { bridge.reports.open(vd.done[0].path); }
});
function vdKeydown(e) {
  if (!vdIsOpen()) return false;
  if (e.key === 'Escape') { e.preventDefault(); vdClose(); }
  return true;
}

// ── Making it ─────────────────────────────────────────────────────────
let vdCss = null;         // the app's fonts and drawing styles, for the stage picture
async function vdMake() {
  const pr = vd.probe && vd.probe[vd.size];
  if (!pr || (!pr.mp4 && !pr.webm)) return;
  if (!ensPath) {
    const N = fileNoun();
    const ok = await ask(`Save the ${N} first?`, `The video goes into the ${N}’s videos folder, so the ${N} needs saving first.`,
      [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
    if (!ok || !(await saveEns(false))) return;
  }
  if (!vdCss) {
    try { const r = await bridge.video.assets(); vdCss = r && r.css ? r.css : ''; } catch (_) { vdCss = ''; }
  }
  const views = vd.view === 'both' ? ['director', 'singers'] : [vd.view];
  vd.busy = true; vd.cancel = false; vd.done = null;
  vdRender();
  const made = [];
  try {
    for (let k = 0; k < views.length; k++) {
      const res = await vdOne(views[k], pr, (i, n) => {
        const bar = document.getElementById('vdBar'), t = document.getElementById('vdProg');
        const all = (k + i / n) / views.length;
        if (bar) bar.style.width = (all * 100).toFixed(1) + '%';
        if (t) t.textContent = `${views.length > 1 ? `${k + 1} of 2 · ` : ''}frame ${i} of ${n}`;
      });
      if (!res) break;                                                  // cancelled
      if (res.error) { toast(res.error, 'err'); break; }
      made.push(res);
    }
  } catch (err) {
    toast('Could not make the video: ' + cleanErr(err), 'err');
  }
  if (!vd) return;
  vd.busy = false;
  vd.done = made.length ? made : null;
  if (vd.cancel) { vd.cancel = false; toast('Video cancelled'); }
  vdRender();
}

// One file: every frame drawn and encoded, then saved
async function vdOne(view, pr, progress) {
  const [W, H] = VD_SIZES[vd.size];
  const P = pbSet(), seq = pbSeq(vd.range, vd.x);
  const flip = view === 'singers';
  const g = flGeom(), st = g.st;
  // Where everyone is in each beat, as drawn
  const beats = seq.map(o => {
    flEnsure(o.beat);
    refreshLabels(ens.kind === 'dramatic' ? o.scene.roleOverrides : null);
    const people = o.beat.placements.map(pl => ({ pl, m: memberById(pl.memberId) })).filter(x => x.m && x.m.active && flValid(x.pl))
      .map(({ pl, m }) => ({ id: m.id, pt: flPoint(g, pl), off: !!pl.wing, color: partColor(memberColorId(o.beat, m)), label: labelOf(m), r: ageOf(m).inches / 24, first: m.first || '', last: m.last || '' }));
    return { o, people };
  });
  refreshLabels();
  // One frame box for the whole video (the union of every beat's), widened to the video's shape
  let box = null;
  seq.forEach(o => {
    const b = cvFitBox(o.beat, g, view);
    box = !box ? b : { x: Math.min(box.x, b.x), y: Math.min(box.y, b.y), w: Math.max(box.x + box.w, b.x + b.w) - Math.min(box.x, b.x), h: Math.max(box.y + box.h, b.y + b.h) - Math.min(box.y, b.y) };
  });
  const capRoom = vd.captions ? box.h * 0.06 : 0;
  box = { x: box.x, y: box.y - capRoom, w: box.w, h: box.h + capRoom };
  if (box.w / box.h < W / H) { const nw = box.h * W / H; box.x -= (nw - box.w) / 2; box.w = nw; }
  else { const nh = box.w * H / W; box.y -= (nh - box.h) / 2; box.h = nh; }
  const sc = W / box.w;
  const toPx = p => { const x = flip ? -p.x : p.x, y = flip ? -p.y : p.y; return { x: (x - box.x) * sc, y: (y - box.y) * sc }; };
  // The stage picture for each scene (its set pieces), drawn once
  const statics = new Map();
  for (const b of beats) {
    const key = b.o.scene.id;
    if (statics.has(key)) continue;
    statics.set(key, await vdStatic(b.o.beat, g, flip, box, W, H));
    if (vd.cancel) return null;
  }
  // The timeline: title, hold, then move + hold for each beat after the first
  const F = s => Math.max(1, Math.round(s * VD_FPS));
  const parts = [];
  if (vd.title) { parts.push({ kind: 'title', n: F(2) }); parts.push({ kind: 'fade', i: 0, n: F(0.5) }); }   // a ½ s crossfade into the first beat (Mike, 2026-10-25)
  parts.push({ kind: 'hold', i: 0, n: F(P.hold) });
  for (let i = 1; i < beats.length; i++) { parts.push({ kind: 'move', i, n: F(P.move) }); parts.push({ kind: 'hold', i, n: F(P.hold) }); }
  const total = parts.reduce((a, p) => a + p.n, 0);

  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  await document.fonts.load(`700 20px 'Barlow Condensed'`).catch(() => {});
  await document.fonts.load(`600 20px 'Barlow Condensed'`).catch(() => {});
  const title = vdRangeName(vd.range, vd.x);
  const caption = o => twoLv() ? `${o.act.name} · ${o.scene.name}${o.scene.measure ? ` · m. ${o.scene.measure}` : ''}` : `${o.act.name} › ${o.scene.name} · ${o.beat.name}`;
  const ease = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  // The title card, over whatever is drawn already (alpha < 1: the crossfade into the first beat)
  const titleCard = alpha => {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#222'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.round(H * 0.075)}px 'Barlow Condensed', sans-serif`;
    ctx.fillText(title, W / 2, H * 0.44);
    ctx.fillStyle = '#666';
    ctx.font = `600 ${Math.round(H * 0.035)}px 'Barlow Condensed', sans-serif`;
    ctx.fillText(`${ens.name || untitledName(ens.kind)} · ${flip ? 'Performers’ View' : 'Director View'}`, W / 2, H * 0.54);
    ctx.globalAlpha = 1;
  };
  const draw = (part, f) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    if (part.kind === 'title') { titleCard(1); return; }
    const B = beats[part.i], A = part.kind === 'move' ? beats[part.i - 1] : null;
    ctx.drawImage(statics.get(B.o.scene.id), 0, 0);
    const e = A ? ease(Math.min(1, (f + 1) / part.n)) : 1;
    const from = A ? new Map(A.people.map(p => [p.id, p.pt])) : null;
    B.people.forEach(p => {
      const a = from && from.get(p.id) || p.pt;
      const w = { x: a.x + (p.pt.x - a.x) * e, y: a.y + (p.pt.y - a.y) * e };
      const c = toPx(w), r = p.r * sc;
      ctx.globalAlpha = p.off ? 0.6 : 1;
      ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.fillStyle = p.color; ctx.fill();
      ctx.lineWidth = 0.045 * sc; ctx.strokeStyle = '#1a1a1a'; ctx.stroke();
      ctx.fillStyle = labelInk(p.color); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `700 ${(2 * p.r * (p.label.length > 2 ? 0.34 : 0.42) * sc).toFixed(2)}px 'Barlow Condensed', sans-serif`;
      ctx.fillText(p.label, c.x, c.y + r * 0.04);
      if (st.names) {
        ctx.font = `600 ${(0.4 * sc).toFixed(2)}px 'Barlow Condensed', sans-serif`;
        ctx.lineWidth = 0.08 * sc; ctx.strokeStyle = '#ffffff'; ctx.lineJoin = 'round'; ctx.fillStyle = '#222';
        [[p.first, r + 0.3 * sc], [p.last, r + 0.7 * sc]].forEach(([t, dy]) => { if (t) { ctx.strokeText(t, c.x, c.y + dy); ctx.fillText(t, c.x, c.y + dy); } });
      }
    });
    ctx.globalAlpha = 1;
    if (vd.captions) {
      ctx.fillStyle = '#333'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.font = `600 ${Math.round(H * 0.032)}px 'Barlow Condensed', sans-serif`;
      ctx.fillText(caption(B.o), Math.round(H * 0.03), Math.round(H * 0.025));
    }
    if (part.kind === 'fade') titleCard(1 - ease((f + 1) / (part.n + 1)));
  };

  // Encode
  const mp4 = !!pr.mp4, codec = mp4 ? pr.mp4 : pr.webm;
  const muxer = mp4
    ? new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H, frameRate: VD_FPS }, fastStart: 'in-memory' })
    : new WebMMuxer.Muxer({ target: new WebMMuxer.ArrayBufferTarget(), video: { codec: codec === 'vp8' ? 'V_VP8' : 'V_VP9', width: W, height: H, frameRate: VD_FPS } });
  let encErr = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { encErr = e; } });
  enc.configure(vdConfig(codec, W, H));
  let n = 0;
  for (const part of parts) {
    for (let f = 0; f < part.n; f++) {
      if (vd.cancel || encErr) break;
      draw(part, f);
      const frame = new VideoFrame(cv, { timestamp: Math.round(n * 1e6 / VD_FPS), duration: Math.round(1e6 / VD_FPS) });
      enc.encode(frame, { keyFrame: n % (VD_FPS * 2) === 0 });
      frame.close();
      n++;
      if (enc.encodeQueueSize > 6 || n % 10 === 0) {
        while (enc.encodeQueueSize > 6) await new Promise(r => setTimeout(r, 2));
        progress(n, total);
        await new Promise(r => setTimeout(r, 0));
      }
    }
  }
  if (vd.cancel) { try { enc.close(); } catch (_) {} return null; }
  await enc.flush();
  enc.close();
  if (encErr) return { error: 'The encoder stopped: ' + (encErr.message || encErr) };
  muxer.finalize();
  progress(total, total);
  const bytes = new Uint8Array(muxer.target.buffer);
  const name = `${title.replace(/\s*›\s*/g, ' - ')} - ${flip ? 'Performers View' : 'Director View'}.${mp4 ? 'mp4' : 'webm'}`;
  let r;
  try { r = await bridge.video.save(bytes, ensPath, name); } catch (err) { r = { error: cleanErr(err) }; }
  if (r.error) return { error: r.error };
  return { path: r.path, name };
}

// The stage, wings, number line, platforms, set pieces and AUDIENCE for one scene, as a picture
// (the drawing without the grid; Mike, 2026-10-25)
async function vdStatic(beat, g, flip, box, W, H) {
  const keep = cvSel;
  cvSel = null;                                                         // no selection outline
  let markers = '';
  try { markers = beat.layout.markers.map(mk => cvMarkerSvg(mk, flip)).join(''); } finally { cvSel = keep; }
  const base = flDrawBase(beat, g, flip);
  let audY = g.bbox.maxY + 2;
  beat.layout.markers.forEach(mk => { audY = Math.max(audY, mk.y + 3); });
  const aud = `<text class="aud" transform="translate(0 ${f2(audY)})${flip ? ' rotate(180)' : ''}">AUDIENCE</text>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${f2(box.x)} ${f2(box.y)} ${f2(box.w)} ${f2(box.h)}" preserveAspectRatio="none">
    <style><![CDATA[${(vdCss || '').replace(/\]\]>/g, '')}]]></style>
    <rect x="${f2(box.x - 1)}" y="${f2(box.y - 1)}" width="${f2(box.w + 2)}" height="${f2(box.h + 2)}" fill="#ffffff"/>
    <g transform="${flip ? 'rotate(180)' : ''}"><g class="cv-risers">${base}</g>${aud}<g class="cv-markers">${markers}</g></g></svg>`;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    c.getContext('2d').drawImage(img, 0, 0, W, H);
    return c;
  } finally { URL.revokeObjectURL(url); }
}

// ── Buttons ───────────────────────────────────────────────────────────
setupCardEl.addEventListener('click', e => { if (e.target.closest('[data-pb="video"]')) vdOpen(); });
document.getElementById('miVideo').addEventListener('click', vdOpen);

if (typeof module !== 'undefined' && module.exports) module.exports = { VD_SIZES };
