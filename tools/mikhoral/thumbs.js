'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: a small picture of a score's cover on the title card
   (Mike, 2026-12-14). The first score PDF on a title is drawn, page 1
   only, by pdf.js (vendor/pdfjs, Apache 2.0) and kept as a JPEG in the
   library's thumbs folder, so it is drawn once. Clicking it opens the PDF.
   ════════════════════════════════════════════════════════════════════ */

let pdfjsLoad = null;
function pdfjsLib() {
  if (!pdfjsLoad) {
    pdfjsLoad = import('./vendor/pdfjs/pdf.min.mjs').then(m => {
      m.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', location.href).href;
      return m;
    });
    pdfjsLoad.catch(() => { pdfjsLoad = null; });
  }
  return pdfjsLoad;
}

const THUMB_H = 300;                 // drawn this tall, shown about 110 px tall (sharp on high-DPI screens)
const thumbUrls = new Map();         // "<library>|<rel>" -> file URL, or '' when it couldn't be drawn
const thumbBusy = new Map();
const thumbKey = rel => (docPath || '') + '|' + rel;

// The score PDF whose cover is shown: the first one on the title that is in the folder
function coverRel(t) {
  const f = t.files.find(x => x.kind === 'score' && /\.pdf$/i.test(x.rel) && !missingRels.has(x.rel));
  return f ? f.rel : '';
}
function coverHtml(t) {
  const rel = coverRel(t);
  if (!rel || !docPath) return '';
  const u = thumbUrls.get(thumbKey(rel));
  if (u === '') return '';
  return `<button class="card-cover" data-cover="${esc(rel)}" title="Open ${esc(baseName(rel))}">${u ? `<img src="${esc(u)}" alt="">` : '<span class="cover-wait"></span>'}</button>`;
}

async function drawThumb(rel) {
  const res = await bridge.att.bytes(docPath, rel);
  if (!res || !res.bytes) throw new Error((res && res.error) || 'no file');
  const lib = await pdfjsLib();
  const pdf = await lib.getDocument({ data: res.bytes, isEvalSupported: false, useSystemFonts: true }).promise;
  try {
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: THUMB_H / base.height });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    pdf.destroy();
  }
}

// After the card is drawn: find or make the thumbnail, then put it in
async function loadCover(t) {
  const rel = coverRel(t);
  if (!rel || !docPath) return;
  const key = thumbKey(rel);
  if (!thumbUrls.has(key)) {
    if (!thumbBusy.has(key)) {
      thumbBusy.set(key, (async () => {
        try {
          const got = await bridge.thumb.get(docPath, rel);
          if (got && got.url) return got.url;
          const data = await drawThumb(rel);
          const saved = await bridge.thumb.save(docPath, rel, data);
          return saved && saved.url ? saved.url : data;        // not saved: shown this time anyway
        } catch (err) {
          console.warn('[thumbs] cover not drawn:', rel, err && err.message);
          return '';
        }
      })().then(u => { thumbUrls.set(key, u); thumbBusy.delete(key); }));
    }
    await thumbBusy.get(key);
  }
  // Still showing this title and this score?
  if (cardEl.dataset.id !== t.id || coverRel(t) !== rel) return;
  const btn = cardEl.querySelector('.card-cover');
  const u = thumbUrls.get(key);
  if (!btn) return;
  if (!u) { btn.remove(); return; }
  if (!btn.querySelector('img')) btn.innerHTML = `<img src="${esc(u)}" alt="">`;
}

cardEl.addEventListener('click', async e => {
  const b = e.target.closest('[data-cover]');
  if (!b || !docPath) return;
  let r;
  try { r = await bridge.att.open(docPath, b.dataset.cover); } catch (err) { r = { error: cleanErr(err) }; }
  if (r && r.error) toast(r.error, 'err');
});
