'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKostume: pictures (Phase 5, MiKostume_Phase5_Plan.md §4, §6)
   - Import: paste, drag (from a folder or a browser), Choose Image…
     Every picture is decoded here (Chromium reads JPEG, PNG, WebP, GIF,
     BMP and AVIF, turning phone photos the right way up); iPhone HEIC is
     decoded by main.js (heic-worker.js) and comes back as raw pixels.
     A picture dropped from a browser as a link only is downloaded by
     main.js (Mike, 2026-11-03).
   - Resized to 1600 px on the long side (never up). Board pictures are
     saved as WebP (see-through backgrounds kept); piece and garment
     photos as JPEG on white (Mike, 2026-11-03). Every picture also gets a
     400 px WebP thumbnail.
   - Kept in <Name>/photos/{boards,pieces,wear,fittings,thumbs}/<id>.<ext>, so the
     file must be saved first (Mike, 2026-11-03).
   - The photo viewer (pieces, garments), drop zones, and Ctrl+V routing:
     the open board, else the look / piece / garment on the card.
   Loaded after app.js and kost-io.js; board.js, pieces.js and wear.js use it.
   ════════════════════════════════════════════════════════════════════ */

const PH_LONG = 1600;              // Decision 20
const PH_THUMB = 400;
const PH_Q = 0.85, PH_THUMB_Q = 0.8;
const PH_SMALL = 600;              // an original under this on its long side shows "small picture"
const PH_REL_RX = /^photos\/(boards|pieces|wear|fittings|thumbs)\/[A-Za-z0-9_-]{1,64}\.(jpg|webp)$/;

function okPhotoRel(v) { v = str(v); return PH_REL_RX.test(v) ? v : ''; }
function photoBaseDir() { return photoHome ? String(photoHome).replace(/[\\/][^\\/]*$/, '') : ''; }
function photoUrl(rel) { const b = photoBaseDir(); return b && rel ? fileUrl(b + '/' + rel) : ''; }
function isSmallPicture(o) { return Math.max(+o.origW || 0, +o.origH || 0) > 0 && Math.max(+o.origW || 0, +o.origH || 0) < PH_SMALL; }

// Q1 (Mike, 2026-11-03): the first picture asks to save the file first
async function ensurePhotoFolder() {
  if (docPath) return true;
  const ok = await ask(`Save the ${fileNoun()} first?`, `Pictures are kept in the ${fileNoun().toLowerCase()}’s own folder, so it needs saving first.`,
    [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
  return ok ? await saveDoc(false) : false;
}

// ── Where pictures come from ──────────────────────────────────────────
// A source is { blob, name } | { bytes, name } | { heic } | { url }; url / page ride along
function isHeicBytes(u8) {
  if (!u8 || u8.length < 16) return false;
  const t = (a, b) => String.fromCharCode(...u8.slice(a, b));
  if (t(4, 8) !== 'ftyp') return false;
  const brands = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs'];
  const major = t(8, 12);
  if (brands.includes(major)) return true;
  if (major !== 'mif1' && major !== 'msf1') return false;
  const size = Math.min(((u8[0] << 24) | (u8[1] << 16) | (u8[2] << 8) | u8[3]) >>> 0, u8.length, 256);
  for (let i = 16; i + 4 <= size; i += 4) if (brands.includes(t(i, i + 4))) return true;
  return false;
}
const PH_FILE_RX = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;
function dataUrlBlob(u) {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(u);
  if (!m) return null;
  try {
    const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
    const a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return new Blob([a], { type: m[1] || '' });
  } catch (_) { return null; }
}
function htmlImgSrc(html) {
  try {
    const d = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const img = d.querySelector('img[src]');
    return img ? img.getAttribute('src') : '';
  } catch (_) { return ''; }
}
// What a drop or a paste carries: the picture files themselves if there are any, else a picture link
function picturesFromData(dt) {
  if (!dt) return [];
  const html = (() => { try { return dt.getData('text/html') || ''; } catch (_) { return ''; } })();
  const src = htmlImgSrc(html);
  const webUrl = /^https?:\/\//i.test(src) ? src : '';
  const files = [...(dt.files || [])].filter(f => /^image\//.test(f.type) || PH_FILE_RX.test(f.name || ''));
  if (files.length) return files.map(f => ({ blob: f, name: f.name || '', url: files.length === 1 ? webUrl : '' }));
  if (src && /^data:image\//i.test(src)) { const b = dataUrlBlob(src); if (b) return [{ blob: b, name: '' }]; }
  if (webUrl) return [{ url: webUrl }];
  let uri = '';
  try { uri = (dt.getData('text/uri-list') || '').split(/\r?\n/).find(x => x && !x.startsWith('#')) || ''; } catch (_) {}
  if (/^https?:\/\//i.test(uri)) return [{ url: uri.trim() }];
  return [];
}
function dataHasPictures(dt) {
  if (!dt) return false;
  const types = [...(dt.types || [])];
  return types.includes('Files') || types.includes('text/uri-list') || types.includes('text/html');
}

// ── Decode, resize, encode, save ──────────────────────────────────────
async function phDecode(src) {
  let url = src.url || '', name = src.name || '';
  let heic = src.heic || null, blob = src.blob || (src.bytes ? new Blob([src.bytes]) : null);
  if (!heic && !blob && url) {
    const r = await bridge.images.download(url);
    if (!r || r.error) throw new Error((r && r.error) || 'Couldn’t download the picture.');
    url = r.url || url;
    if (r.heic) heic = r.heic; else blob = new Blob([r.bytes]);
  }
  if (!heic && blob) {
    const head = new Uint8Array(await blob.slice(0, 256).arrayBuffer());
    if (isHeicBytes(head)) {
      const r = await bridge.images.heic(new Uint8Array(await blob.arrayBuffer()));
      if (!r || r.error) throw new Error((r && r.error) || 'MiKostume couldn’t read this iPhone photo.');
      heic = r.heic;
    }
  }
  let bitmap;
  try {
    if (heic) bitmap = await createImageBitmap(new ImageData(heic.data instanceof Uint8ClampedArray ? heic.data : new Uint8ClampedArray(heic.data), heic.width, heic.height));
    else bitmap = await createImageBitmap(blob);                     // EXIF orientation applied
  } catch (_) {
    throw new Error(`MiKostume can’t read ${name ? `“${name}”` : 'that picture'}: it isn’t a kind of picture it knows, or it’s damaged. Save it as JPEG or PNG and try again.`);
  }
  return { bitmap, url };
}
async function phEncode(bitmap, mime, long, q, onWhite) {
  const sc = Math.min(1, long / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * sc)), h = Math.max(1, Math.round(bitmap.height * sc));
  const src = sc < 1 ? await createImageBitmap(bitmap, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }) : bitmap;
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d');
  if (onWhite) { g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); }
  g.drawImage(src, 0, 0, w, h);
  if (src !== bitmap) src.close();
  const blob = await c.convertToBlob({ type: mime, quality: q });
  if (blob.type !== mime) throw new Error(`This computer can’t write ${mime === 'image/webp' ? 'WebP' : 'JPEG'} pictures.`);
  return { bytes: new Uint8Array(await blob.arrayBuffer()), w, h };
}
const PH_KINDS = {
  board: { sub: 'boards', ext: 'webp', mime: 'image/webp', white: false },    // transparency kept
  piece: { sub: 'pieces', ext: 'jpg', mime: 'image/jpeg', white: true },
  wear:  { sub: 'wear',   ext: 'jpg', mime: 'image/jpeg', white: true },
  fitting: { sub: 'fittings', ext: 'jpg', mime: 'image/jpeg', white: true }     // Phase 6
};
// One source → { id, file, thumb, pxW, pxH, origW, origH, url } (throws with a message to show)
async function importPicture(src, kind) {
  const K = PH_KINDS[kind];
  const { bitmap, url } = await phDecode(src);
  try {
    const id = uid();
    const main = await phEncode(bitmap, K.mime, PH_LONG, PH_Q, K.white);
    const th = await phEncode(bitmap, 'image/webp', PH_THUMB, PH_THUMB_Q, K.white);
    const file = `photos/${K.sub}/${id}.${K.ext}`, thumb = `photos/thumbs/${id}.webp`;
    for (const [rel, bytes] of [[file, main.bytes], [thumb, th.bytes]]) {
      const r = await bridge.images.save(docPath, rel, bytes);
      if (!r || r.error) throw new Error((r && r.error) || 'Could not save the picture.');
    }
    return { id, file, thumb, pxW: main.w, pxH: main.h, origW: bitmap.width, origH: bitmap.height, url: /^https?:\/\//i.test(url) ? url : '' };
  } finally {
    bitmap.close();
  }
}
// Several: one at a time (phone photos are big), errors shown and skipped. Returns the ones that worked.
let phBusy = 0;
async function importPictures(srcs, kind) {
  if (!srcs.length) return [];
  if (!(await ensurePhotoFolder())) return [];
  const docAtStart = doc;
  const out = [];
  phBusy++;
  const slow = setTimeout(() => toast(srcs.length === 1 ? 'Reading the picture…' : `Reading ${srcs.length} pictures…`, ''), 600);
  try {
    for (const s of srcs) {
      if (s.error) { toast(s.error, 'err'); continue; }
      try { out.push(await importPicture(s, kind)); }
      catch (err) { toast(cleanErr(err), 'err'); }
      if (doc !== docAtStart) return [];                       // another file was opened meanwhile
    }
  } finally {
    clearTimeout(slow);
    phBusy--;
  }
  return out;
}
// Choose Image… / Add Photo…: sources from the Open dialog
async function picturesFromChoose(title) {
  let r;
  try { r = await bridge.images.choose(title); } catch (err) { toast('Could not open pictures: ' + cleanErr(err), 'err'); return []; }
  if (!r || r.canceled) return [];
  if (r.error) { toast(r.error, 'err'); return []; }
  return (r.files || []).map(f => f.error ? { error: f.error } : f.heic ? { heic: f.heic, name: f.name } : { bytes: f.bytes, name: f.name });
}

// ── Drop zones ────────────────────────────────────────────────────────
// el takes pictures dropped on it while accept() says so; handler(srcs, event)
function photoDropZone(el, accept, handler) {
  let depth = 0;
  const ok = e => dataHasPictures(e.dataTransfer) && accept(e);
  el.addEventListener('dragenter', e => { if (!ok(e)) return; e.preventDefault(); depth++; el.classList.add('ph-drop'); });
  el.addEventListener('dragover', e => { if (!ok(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  el.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) el.classList.remove('ph-drop'); });
  el.addEventListener('drop', e => {
    depth = 0; el.classList.remove('ph-drop');
    if (!ok(e)) return;
    e.preventDefault();
    const srcs = picturesFromData(e.dataTransfer);
    if (!srcs.length) { toast('Nothing there is a picture. Save it, then drag the file in.', 'err'); return; }
    handler(srcs, e);
  });
}

// ── Ctrl+V: the open board, else what's on the card ──────────────────
document.addEventListener('paste', e => {
  const cd = e.clipboardData;
  if (!cd) return;
  const types = [...(cd.types || [])];
  const hasFile = [...(cd.files || [])].some(f => /^image\//.test(f.type) || PH_FILE_RX.test(f.name || ''));   // a picture, or a picture file copied in Explorer / Finder
  const htmlOnly = !hasFile && types.includes('text/html') && !types.includes('text/plain') && !!htmlImgSrc(cd.getData('text/html'));
  if (!hasFile && !htmlOnly) return;                                     // text: the box being typed in gets it
  if (isField(e.target) && types.includes('text/plain')) return;         // cells copied from Excel come with a picture of them too: a box gets the text
  if (modalOpen() || startOpen() || phOpen() || (anyWindowOpen() && !bdOpen())) return;
  if (bdOpen() && document.querySelector('#plOverlay.open, #prOverlay.open')) return;
  const srcs = picturesFromData(cd);
  if (!srcs.length) return;
  e.preventDefault();
  if (bdOpen()) { boardAddPictures(srcs, null); return; }
  if (mode === 'plot' && typeof plotCardLookId === 'function') {
    const lid = plotCardLookId();
    if (lid) { openBoard(lid, plotCardOwnerId()); boardAddPictures(srcs, null); return; }
  }
  if (mode === 'pieces' && typeof pieceForPhotos === 'function' && pieceForPhotos()) { addPiecePhotos(pieceForPhotos(), srcs); return; }
  if (mode === 'wear' && typeof wearForPhoto === 'function' && wearForPhoto()) { setWearPhoto(wearForPhoto(), srcs); return; }
  if (mode === 'fits' && typeof fitForPhotos === 'function' && fitForPhotos()) { addFitPhotos(fitForPhotos(), srcs); return; }
  toast(`To paste a picture, open ${isChoir() ? 'a garment or a fitting' : 'a look’s board, a piece, a garment or a fitting'} first.`, '');
});

// ── The photo viewer (piece and garment photos) ───────────────────────
// o: { title, list: [{ file, caption }], i, onCaption(i, text)?, onDelete(i)?, onMove(i, dir)? }
const phOverlay = document.getElementById('phOverlay');
const phBody = document.getElementById('phBody');
let ph = null;
function phOpen() { return phOverlay.classList.contains('open'); }
function openPhotoViewer(o) {
  ph = Object.assign({ i: 0 }, o);
  phOverlay.classList.add('open');
  phRender();
}
function closePhotoViewer() {
  if (!ph) return;
  phCommitCaption();
  phOverlay.classList.remove('open'); phBody.innerHTML = '';
  const done = ph.onClose; ph = null;
  if (done) done();
}
function phRender() {
  const n = ph.list.length;
  if (!n) { closePhotoViewer(); return; }
  ph.i = Math.max(0, Math.min(n - 1, ph.i));
  const it = ph.list[ph.i];
  phBody.innerHTML = `<div class="ph-head"><div><div class="modal-title">${esc(ph.title || 'Photo')}</div><div class="modal-sub">${n > 1 ? `${ph.i + 1} of ${n}` : ''}</div></div>
      <div class="tb-fill"></div>
      ${n > 1 ? `<button class="mi-btn" data-ph="prev" title="Previous (←)"${ph.i ? '' : ' disabled'}>‹</button><button class="mi-btn" data-ph="next" title="Next (→)"${ph.i < n - 1 ? '' : ' disabled'}>›</button>` : ''}
      <button class="mi-btn" data-ph="close">Close</button></div>
    <div class="ph-pic"><img src="${esc(photoUrl(it.file))}" alt="" draggable="false"></div>
    <div class="ph-foot">
      ${ph.onCaption ? `<input class="mi-input ph-cap" id="phCap" value="${esc(it.caption || '')}" placeholder="Caption (optional)" spellcheck="true">` : `<div class="tb-fill"></div>`}
      ${ph.onMove && n > 1 ? `<button class="mi-btn" data-ph="left" title="Move earlier"${ph.i ? '' : ' disabled'}>◀ Move</button><button class="mi-btn" data-ph="right" title="Move later"${ph.i < n - 1 ? '' : ' disabled'}>Move ▶</button>` : ''}
      ${ph.onDelete ? `<button class="mi-btn mi-btn-stop" data-ph="delete">${esc(ph.deleteLabel || 'Remove Photo')}</button>` : ''}</div>`;
}
let phCapDirty = false;
function phCommitCaption() {
  const c = document.getElementById('phCap');
  if (!ph || !c || !phCapDirty) return;
  phCapDirty = false;
  ph.onCaption(ph.i, c.value.trim());
}
phBody.addEventListener('input', e => { if (e.target.id === 'phCap') phCapDirty = true; });
phBody.addEventListener('change', e => { if (e.target.id === 'phCap') phCommitCaption(); });
phBody.addEventListener('click', async e => {
  const b = e.target.closest('[data-ph]'); if (!b || !ph) return;
  const a = b.dataset.ph;
  phCommitCaption();
  if (a === 'close') closePhotoViewer();
  else if (a === 'prev') { ph.i--; phRender(); }
  else if (a === 'next') { ph.i++; phRender(); }
  else if (a === 'left' || a === 'right') { const to = ph.i + (a === 'left' ? -1 : 1); ph.onMove(ph.i, to); ph.i = to; phRender(); }
  else if (a === 'delete') {
    const ok = await ask(ph.deleteAsk || 'Remove this photo?', 'The picture file is moved out of the photos folder the next time the file is saved.',
      [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, cls: 'mi-btn-red' }], false);
    if (!ok || !ph) return;
    ph.onDelete(ph.i);
    phRender();
  }
});
function photosKeydown(e) {
  if (!phOpen()) return false;
  if (modalOpen()) return false;
  if (e.key === 'Escape') { e.preventDefault(); closePhotoViewer(); return true; }
  if (isField(e.target)) { if (e.key === 'Enter') { e.preventDefault(); phCommitCaption(); e.target.blur(); } return true; }
  if (e.key === 'ArrowLeft' && ph.i > 0) { e.preventDefault(); ph.i--; phRender(); }
  else if (e.key === 'ArrowRight' && ph.i < ph.list.length - 1) { e.preventDefault(); ph.i++; phRender(); }
  return true;
}

// A row of thumbnails: data-ph-i on each; an Add tile at the end when addLabel is given
function photoStripHtml(list, addLabel, attr) {
  return `<div class="ph-strip">${list.map((x, i) => `<button class="ph-tile" data-${attr || 'ph-i'}="${i}" title="${esc(x.caption || 'Open the photo')}"><img src="${esc(photoUrl(x.thumb || x.file))}" alt="" draggable="false"></button>`).join('')}
    ${addLabel ? `<button class="ph-tile ph-add" data-ph-add="1" title="Choose pictures, or drag or paste them onto this card">${esc(addLabel)}</button>` : ''}</div>`;
}
