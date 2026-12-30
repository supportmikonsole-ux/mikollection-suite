'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: sharing the Performers' View with performers' phones
   (MiStage_Sharing_Plan.md; Mike, 2026-10-24)
   Google Drive no longer shows web pages, so the shared copy is a PDF,
   which Drive shows on any phone:
     1. Save Share PDF: every setup in the performance in Performers' View,
        names under the circles, then who is where by row. Inactive
        members are left off. <Ensemble>/share/<Performance> - Performers View.pdf
     2. Mike uploads it to Google Drive and pastes the share link here
        (kept with the performance).
     3. MiStage makes the QR code: Print Poster…, Save QR Image.
   MiStage itself uploads nothing.
   Loaded after print.js (it builds the pages) and vendor/qrcode/qrcode.js.
   ════════════════════════════════════════════════════════════════════ */

const shOverlay = document.getElementById('shOverlay');
const shBody = document.getElementById('shBody');
let sh = null;   // { perfId, urlDraft }

function shOpen() { return shOverlay.classList.contains('open'); }
function shClose() { shOverlay.classList.remove('open'); shBody.innerHTML = ''; sh = null; }

function shPerf() { return sh && (sh.blk ? bshTarget(sh.key) : perfById(sh.perfId)); }   // bprint.js: blocking (Phase 13)
// What the shared PDF holds: always the whole performance, Performers' View, names, the who-is-where pages
function shOptions(p, printed) {
  return { perf: p, view: 'singers', labels: 'names', legend: true, list: true, orient: 'landscape', riserNames: true, printed };
}
function shDocument(p, printed) { return p.blk ? bshDocument(p, printed) : prDocument(p.setups, shOptions(p, printed)); }
function shFileName(p) { return `${p.name} - Performers View.pdf`; }
// A fingerprint of the pages, to tell when the saved PDF is out of date
function shHash(p) {
  const t = shDocument(p, '-');
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return h.toString(36) + '.' + t.length.toString(36);
}
function shGood(url) { return /^https:\/\/[^\s<>"]+$/i.test(String(url || '').trim()); }

// ── Open ──────────────────────────────────────────────────────────────
function openShare() {
  if (isBlocking() && !currentPerf()) { bshOpen(); return; }          // bprint.js: beats and positions (Phase 13); a seating chart shares below
  if (mode !== 'setups') setMode('setups');
  const p = currentPerf();
  if (!p) { toast('Add a performance and its stage plots first, then share them.', 'err'); return; }
  if (!p.setups.length) { toast(`${p.name} has no stage plots to share yet.`, 'err'); return; }
  sh = { perfId: p.id, urlDraft: (p.share && p.share.url) || '' };
  shRender();
  shOverlay.classList.add('open');
}

function shQrSvg(url) {
  const q = qrcode(0, 'M');
  q.addData(url);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 16, scalable: true, title: 'QR code' });
}

function shRender() {
  const p = shPerf();
  const S = p.share || {};
  const saved = !!S.savedAt;
  const stale = saved && S.hash !== shHash(p);
  const when = saved ? new Date(S.savedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const url = S.url || '';
  const n = p.blk ? p.list().length : p.setups.length;
  const what = p.blk ? bpWord(n) : `${n} stage plot${n === 1 ? '' : 's'}`;
  shBody.innerHTML = `
    <div class="modal-title">Share ${esc(p.name)}</div>
    <div class="modal-sub">A phone copy of the Performers' View for your performers: ${what}, names under the circles, then ${p.blk ? 'where everyone stands' : 'who is where by row'}. Inactive members are left off.</div>
    ${p.blk ? bshChooserHtml() : ''}

    <div class="sh-step"><div class="sh-num">1</div><div class="sh-main">
      <div class="sh-head">Save the Share PDF</div>
      <div class="sh-row"><button class="mi-btn mi-btn-go" id="shSave">${saved ? 'Save It Again' : 'Save Share PDF'}</button>
        ${saved ? `<button class="mi-btn" id="shOpenPdf">Open</button><button class="mi-btn" id="shReveal">Show in Folder</button>` : ''}</div>
      <div class="sh-status${stale ? ' warn' : ''}">${!saved ? 'Not saved yet. It goes into the Ensemble’s share folder.'
        : stale ? `Saved ${esc(when)}, but the ${p.blk ? bpWord() + 's have' : 'stage plots have'} changed since. Save it again, then replace it on Drive (step 4).`
        : `Saved ${esc(when)} · ${esc(S.file || shFileName(p))} · up to date`}</div>
    </div></div>

    <div class="sh-step"><div class="sh-num">2</div><div class="sh-main">
      <div class="sh-head">Put it on Google Drive and copy its link</div>
      <div class="sh-text">Upload the PDF to Google Drive. Then <b>Share</b> ▸ General access: your school, or <i>Anyone with the link</i> ▸ <b>Copy link</b>, and paste it here:</div>
      <div class="sh-row"><input class="mi-input sh-url" id="shUrl" value="${esc(sh.urlDraft)}" placeholder="https://drive.google.com/file/d/…" spellcheck="false">
        <button class="mi-btn" id="shUseUrl"${sh.urlDraft.trim() === url ? ' disabled' : ''}>Use Link</button></div>
      <div class="sh-status" id="shUrlNote">${url ? `This link is kept with ${p.blk ? 'this choice' : 'the performance'}.` : ''}</div>
    </div></div>

    <div class="sh-step"><div class="sh-num">3</div><div class="sh-main">
      <div class="sh-head">QR code for performers to scan</div>
      ${url ? `<div class="sh-qr-row"><div class="sh-qr">${shQrSvg(url)}</div>
        <div class="sh-qr-side"><div class="sh-link">${esc(url)}</div>
          <div class="sh-row"><button class="mi-btn mi-btn-go" id="shPoster">Print Poster…</button><button class="mi-btn" id="shPng">Save QR Image</button></div>
          <div class="sh-status">Scan it with your own phone first to check it opens.</div></div></div>`
        : '<div class="sh-status">Paste the Drive link in step 2 and the QR code appears here.</div>'}
    </div></div>

    <div class="sh-step"><div class="sh-num">4</div><div class="sh-main">
      <div class="sh-head">After changes</div>
      <div class="sh-text">Save the Share PDF again. In Google Drive, right-click the old file ▸ <b>File information</b> ▸ <b>Manage versions</b> ▸ <b>Upload new version</b>. The link and the printed QR code keep working. (Uploading it as a new file gives it a new link.)</div>
    </div></div>

    <div class="modal-btns"><button class="mi-btn" id="shClose" style="padding:9px 18px">Close</button></div>
    <iframe id="shFrame" class="sh-frame" title="Poster"></iframe>`;
}

// ── Actions ───────────────────────────────────────────────────────────
shBody.addEventListener('input', e => {
  if (!sh || e.target.id !== 'shUrl') return;
  sh.urlDraft = e.target.value;
  const p = shPerf();
  const b = document.getElementById('shUseUrl');
  if (b) b.disabled = sh.urlDraft.trim() === ((p.share && p.share.url) || '');
});
shBody.addEventListener('keydown', e => {
  if (e.target.id === 'shUrl' && e.key === 'Enter') { e.preventDefault(); shUseUrl(); }
});
shBody.addEventListener('click', e => {
  if (!sh) return;
  const id = e.target.id;
  if (id === 'shClose') shClose();
  else if (id === 'shSave') shSavePdf();
  else if (id === 'shOpenPdf' || id === 'shReveal') { const S = shPerf().share || {}; if (S.path) (id === 'shOpenPdf' ? bridge.reports.open : bridge.reports.reveal)(S.path); }
  else if (id === 'shUseUrl') shUseUrl();
  else if (id === 'shPoster') shPrintPoster();
  else if (id === 'shPng') shSavePng();
});

function shSetShare(p, patch) {
  p.share = Object.assign({ url: '', savedAt: '', hash: '', file: '', path: '' }, p.share, patch);
  markDirty();
}

async function shNeedSaved() {
  if (ensPath) return true;
  const N = fileNoun();
  const ok = await ask(`Save the ${N} first?`, `The Share PDF and QR code go into the ${N}’s share folder, so the ${N} needs saving first.`,
    [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
  return !!(ok && (await saveEns(false)));
}

async function shSavePdf() {
  const p = shPerf();
  if (!p || !(await shNeedSaved())) return;
  if (!sh) return;
  const b = document.getElementById('shSave');
  if (b) { b.disabled = true; b.textContent = 'Saving…'; }
  let r;
  try { r = await bridge.share.savePdf(shDocument(p), ensPath, shFileName(p)); }
  catch (err) { r = { error: cleanErr(err) }; }
  if (!sh) return;
  if (!r || r.error) { toast((r && r.error) || 'Could not save the Share PDF.', 'err'); shRender(); return; }
  shSetShare(p, { savedAt: new Date().toISOString(), hash: shHash(p), file: r.path.split(/[\\/]/).pop(), path: r.path });
  toast(`Saved ${r.path.split(/[\\/]/).pop()}`, 'ok');
  shRender();
}

function shUseUrl() {
  const p = shPerf();
  const v = (sh.urlDraft || '').trim();
  if (v && !shGood(v)) {
    const note = document.getElementById('shUrlNote');
    if (note) { note.textContent = 'That doesn’t look like a share link. It should start with https://'; note.classList.add('warn'); }
    return;
  }
  shSetShare(p, { url: v });
  sh.urlDraft = v;
  shRender();
}

// The poster: one portrait page, printed from a frame (or to "Microsoft Print to PDF")
function shPosterDoc(p) {
  const url = p.share.url;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(p.name)}</title>
<link rel="stylesheet" href="mi-fonts.css"><style>
@page { size: letter portrait; margin: 0.6in; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: 'Barlow Condensed', 'Arial Narrow', sans-serif; color: #111; text-align: center; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
/* The Ensemble large on top, the performance in small spaced capitals below it (Mike, 2026-10-24) */
.ens { font-size: 54px; font-weight: 700; line-height: 1.05; margin-top: 0.2in; }
.perf { font-size: 22px; letter-spacing: 3px; text-transform: uppercase; color: #555; margin-top: 8px; }
.date { font-size: 22px; color: #444; margin-top: 4px; }
.ask { font-size: 40px; font-weight: 700; margin-top: 0.35in; }
.qr { width: 5in; height: 5in; margin: 0.15in auto 0; }
.qr svg { width: 100%; height: 100%; display: block; }
.how { font-size: 21px; margin-top: 0.1in; }
.url { font-family: 'Share Tech Mono', monospace; font-size: 11px; color: #555; margin-top: 0.2in; word-break: break-all; }
</style></head><body>
<div class="ens">${esc(ens.name || '')}</div>
<div class="perf">${esc(p.name)}</div>${p.date ? `<div class="date">${esc(fmtDate(p.date))}</div>` : ''}
<div class="ask">Where do I stand?</div>
<div class="qr">${shQrSvg(url)}</div>
<div class="how">Scan with your phone's camera to see the Performers' View of every song and scene.</div>
<div class="url">${esc(url)}</div>
</body></html>`;
}
function shPrintPoster() {
  const p = shPerf();
  if (!p || !p.share || !p.share.url) return;
  const f = document.getElementById('shFrame');
  f.onload = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (err) { toast('Could not print: ' + cleanErr(err), 'err'); } };
  f.srcdoc = shPosterDoc(p);
}

// The QR code as a PNG (for a slide, an email or a class page)
function shQrPng(url) {
  const q = qrcode(0, 'M');
  q.addData(url);
  q.make();
  const n = q.getModuleCount(), cell = 16, margin = cell * 4;
  const c = document.createElement('canvas');
  c.width = c.height = n * cell + margin * 2;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect(margin + k * cell, margin + r * cell, cell, cell);
  return c.toDataURL('image/png');
}
async function shSavePng() {
  const p = shPerf();
  if (!p || !p.share || !p.share.url || !(await shNeedSaved())) return;
  let r;
  try { r = await bridge.share.savePng(shQrPng(p.share.url), ensPath, `${p.name} - QR code.png`); }
  catch (err) { r = { error: cleanErr(err) }; }
  if (!r || r.error) { toast((r && r.error) || 'Could not save the QR code.', 'err'); return; }
  const ans = await ask(`Saved ${r.path.split(/[\\/]/).pop()}`, r.path, [
    { label: 'Close', value: '' }, { label: 'Show in Folder', value: 'reveal' }, { label: 'Open', value: 'open', cls: 'mi-btn-go' }], '');
  if (ans === 'open') bridge.reports.open(r.path);
  else if (ans === 'reveal') bridge.reports.reveal(r.path);
}

// Keys while the window is open (called from app.js, after print.js)
function shareKeydown(e) {
  if (!shOpen()) return false;
  if (e.key === 'Escape') { e.preventDefault(); shClose(); }
  return true;
}

document.getElementById('miShare').addEventListener('click', openShare);
