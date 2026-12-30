'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKostume: vision boards (Phase 5, MiKostume_Phase5_Plan.md §5, §7)
   One board per look (Decision 22): pictures, text notes and color
   swatches on a free canvas. A large window over the Plot (Mike,
   2026-11-03), opened from the look card, a plot cell's right-click menu
   or a Timeline card. ‹ › step through the same wearer's looks in show
   order.
   - Pan: drag empty space, Space-drag or the middle button; the wheel
     scrolls. Zoom: Ctrl+wheel, − / + or Fit.
   - Items: drag to move, corner handles to resize (pictures keep their
     shape; Shift frees it), Ctrl / Shift-click or Shift-drag on empty
     space to pick several. Ctrl+] / Ctrl+[ forward / back.
   - Undo / Redo (Ctrl+Z / Ctrl+Y), 100 steps, cleared when it closes.
   - Picture card: caption, Inspiration / Source, and for a Source its
     link, price and piece (this look's pieces, or a new one).
   - Swatches: a color, or the eyedropper (samples anywhere on screen).
   look.board = { items:[{ id, kind:'image'|'note'|'swatch', x, y, w, h, z, … }], view:{ x, y, zoom } }
   Also here: boardMiniHtml() (the small board drawn on the look card, the
   Timeline and in print) and normalizeBoard() (used by plot.js on open).
   Loaded after plot.js and photos.js.
   ════════════════════════════════════════════════════════════════════ */

const BD_KINDS = ['image', 'note', 'swatch'];
const BD_NOTE_SIZES = [{ v: 14, t: 'S' }, { v: 18, t: 'M' }, { v: 26, t: 'L' }, { v: 38, t: 'XL' }];
const BD_UNDO_MAX = 100;
const BD_IMG_LONG = 360;               // a new picture's long side on the board (board units)

// ── Model ─────────────────────────────────────────────────────────────
function normalizeBoard(raw, lookPieceIds) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return null;
  const num = (v, d) => (Number.isFinite(+v) ? +v : d);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const seen = new Set();
  const items = raw.items.filter(o => o && typeof o === 'object' && BD_KINDS.includes(o.kind)).map(o => {
    const it = { id: str(o.id) || uid(), kind: o.kind, x: num(o.x, 0), y: num(o.y, 0), w: clamp(num(o.w, 200), 8, 20000), h: clamp(num(o.h, 150), 8, 20000), z: num(o.z, 0) };
    if (it.kind === 'image') {
      it.file = okPhotoRel(o.file);
      if (!it.file) return null;
      it.thumb = okPhotoRel(o.thumb) || it.file;
      ['pxW', 'pxH', 'origW', 'origH'].forEach(k => { it[k] = Math.max(0, Math.round(num(o[k], 0))); });
      it.caption = str(o.caption);
      it.role = o.role === 'source' ? 'source' : 'inspiration';
      it.url = str(o.url); it.price = str(o.price);
      it.pieceId = lookPieceIds && lookPieceIds.has(str(o.pieceId)) ? str(o.pieceId) : '';
    } else if (it.kind === 'note') {
      it.text = str(o.text);
      it.size = BD_NOTE_SIZES.some(s => s.v === +o.size) ? +o.size : 18;
    } else {
      it.color = /^#[0-9a-f]{6}$/i.test(str(o.color)) ? str(o.color).toLowerCase() : '#888888';
      it.name = str(o.name);
    }
    return it;
  }).filter(it => it && !seen.has(it.id) && seen.add(it.id));
  items.sort((a, b) => a.z - b.z).forEach((it, i) => { it.z = i; });
  if (!items.length) return null;
  const v = raw.view;
  const view = v && typeof v === 'object' && [v.x, v.y, v.zoom].every(n => Number.isFinite(+n)) ? { x: +v.x, y: +v.y, zoom: clamp(+v.zoom, 0.05, 8) } : null;
  return { items, view };
}
function boardItems(l) { return l && l.board ? l.board.items : []; }
// Split and Duplicate (Mike, 2026-11-03): the new look gets a copy of the board; the picture files are shared
function copyBoard(b) {
  if (!b || !b.items.length) return null;
  return { items: b.items.map(it => Object.assign({}, it, { id: uid() })), view: b.view ? Object.assign({}, b.view) : null };
}
// A piece that leaves a look (or is deleted) leaves that look's pictures too
function boardForgetPiece(pieceId, lookId) {
  doc.looks.forEach(l => { if (lookId && l.id !== lookId) return; boardItems(l).forEach(it => { if (it.pieceId === pieceId) it.pieceId = ''; }); });
}
// Source pictures linked to a piece, over every look's board
function pieceSourcePictures(pieceId) {
  const out = [];
  doc.looks.forEach(l => boardItems(l).forEach(it => { if (it.kind === 'image' && it.pieceId === pieceId) out.push({ l, it }); }));
  return out;
}
function boardSwatches(b) { return b ? b.items.filter(it => it.kind === 'swatch').sort((a, c) => a.y - c.y || a.x - c.x) : []; }
// A picture's caption hangs under it (up to 3 lines): its height, estimated, so Fit and print leave room for it
const BD_CAP_LINE = 18, BD_CAP_LINES = 3;
function boardCapHeight(it) {
  const t = it.kind === 'image' ? String(it.caption || '').trim() : '';
  if (!t) return 0;
  const perLine = Math.max(4, Math.floor((it.w - 4) / 6.6));
  const lines = t.split(/\r?\n/).reduce((n, p) => n + Math.max(1, Math.ceil(p.length / perLine)), 0);
  return 4 + Math.min(BD_CAP_LINES, lines) * BD_CAP_LINE;
}
function boardBounds(items, withCaps) {
  if (!items.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  items.forEach(it => { x0 = Math.min(x0, it.x); y0 = Math.min(y0, it.y); x1 = Math.max(x1, it.x + it.w); y1 = Math.max(y1, it.y + it.h + (withCaps ? boardCapHeight(it) : 0)); });
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}
// Pictures numbered in reading order (for print captions)
function boardImagesInOrder(b) { return b ? b.items.filter(it => it.kind === 'image').sort((a, c) => (a.y + a.h / 2) - (c.y + c.h / 2) || a.x - c.x) : []; }

// One item's HTML, in board units (inside a scaled container)
function boardItemHtml(it, o) {
  const pos = `left:${it.x}px;top:${it.y}px;width:${it.w}px;height:${it.h}px;z-index:${it.z + 1}`;
  if (it.kind === 'image') {
    const src = photoUrl(o.thumbs ? it.thumb : it.file);
    return `<div class="bd-item bd-img" data-bi="${esc(it.id)}" style="${pos}"><img src="${esc(src)}" alt="" draggable="false">
      ${o.tags && it.role === 'source' ? '<span class="bd-tag">Source</span>' : ''}
      ${o.tags && isSmallPicture(it) ? `<span class="bd-small" title="The original was only ${it.origW} × ${it.origH}: it may print blurry">small picture</span>` : ''}
      ${o.caps && String(it.caption || '').trim() ? `<div class="bd-cap">${esc(it.caption.trim())}</div>` : ''}</div>`;
  }
  if (it.kind === 'note') return `<div class="bd-item bd-note" data-bi="${esc(it.id)}" style="${pos}"><div class="bd-note-t" style="font-size:${it.size}px">${it.text ? esc(it.text) : (o.tags ? '<span class="bd-dim">Note</span>' : '')}</div></div>`;
  return `<div class="bd-item bd-sw" data-bi="${esc(it.id)}" style="${pos}"><div class="bd-sw-c" style="background:${esc(it.color)}"></div><div class="bd-sw-n">${esc(it.name || it.color.toUpperCase())}</div></div>`;
}
// The whole board fitted into W × H (look card, Timeline, print)
function boardMiniHtml(b, W, H, o) {
  o = o || {};
  const items = b ? b.items.slice().sort((a, c) => a.z - c.z) : [];
  const bb = boardBounds(items, o.caps);
  if (!bb) return '';
  const pad = o.pad == null ? 6 : o.pad;
  const sc = Math.min((W - pad * 2) / bb.w, (H - pad * 2) / bb.h, o.maxScale || 1);
  const ox = (W - bb.w * sc) / 2 - bb.x * sc, oy = (H - bb.h * sc) / 2 - bb.y * sc;
  // Print numbers sit above everything, at a size that doesn't shrink with the board
  const nums = o.numbers ? items.filter(it => o.numbers.has(it.id)).map(it =>
    `<span class="bd-num" style="left:${it.x}px;top:${it.y}px;transform:scale(${(1 / sc).toFixed(4)});transform-origin:0 0;z-index:${items.length + 5}">${o.numbers.get(it.id)}</span>`).join('') : '';
  return `<div class="bm" style="width:${W}px;height:${H}px"><div class="bm-w" style="transform:translate(${ox.toFixed(1)}px,${oy.toFixed(1)}px) scale(${sc.toFixed(5)})">${items.map(it => boardItemHtml(it, { thumbs: o.thumbs !== false, caps: o.caps })).join('')}${nums}</div></div>`;
}

// ── The window ────────────────────────────────────────────────────────
const bdOverlay = document.getElementById('bdOverlay');
const bdBox = document.getElementById('bdBox');
let bd = null;            // { lookId, owner, sel:Set, undo:[], redo:[], view, mode, drag, textBefore }
const bdViews = new Map();                 // lookId → view, for this session (looking around isn't a change)
function bdOpen() { return bdOverlay.classList.contains('open'); }
function bdLook() { return bd ? lookById(bd.lookId) : null; }
function bdItemsNow() { return boardItems(bdLook()); }
function bdItem(id) { return bdItemsNow().find(it => it.id === id) || null; }
const $bd = id => document.getElementById(id);

function openBoard(lookId, ownerId) {
  const l = lookById(lookId);
  if (!l) return;
  if (bdOpen()) boardCommitText();
  const owner = ownerId && l.ownerIds.includes(ownerId) ? ownerId : (bd && bd.owner && l.ownerIds.includes(bd.owner) ? bd.owner : l.ownerIds[0] || '');
  const keepStacks = bd && bd.lookId === lookId;
  bd = { lookId, owner, sel: new Set(), undo: keepStacks ? bd.undo : [], redo: keepStacks ? bd.redo : [], view: null, drag: null, space: false, textBefore: null, cascade: 0 };
  if (!bdOpen()) {
    bdBox.innerHTML = bdSkeletonHtml();
    bdOverlay.classList.add('open');
    bdWire();
  }
  bd.view = bdViews.get(lookId) || (l.board && l.board.view ? Object.assign({}, l.board.view) : null);
  bdRenderHead();
  bdRenderWorld();
  if (!bd.view) bdFit(); else bdApplyView();
  bdRenderSide();
  setTimeout(() => { const c = $bd('bdCanvas'); if (c) c.focus({ preventScroll: true }); }, 0);
}
function closeBoard() {
  if (!bd) return;
  boardCommitText();
  bdViews.set(bd.lookId, Object.assign({}, bd.view));
  bd = null;
  bdOverlay.classList.remove('open');
  bdBox.innerHTML = '';
  // the look card and Timeline show the board small
  if (mode === 'plot') { renderPlotMain(); renderPlotCard(); }
  else if (mode === 'pieces') renderPieces();
}
// Pictures to keep on Save though the file doesn't use them now: Undo / Redo can bring them back
function boardKeepFiles() {
  if (!bd) return [];
  const out = new Set();
  [...bd.undo, ...bd.redo].forEach(s => { try { JSON.parse(s).forEach(it => { if (it.file) { out.add(it.file); out.add(it.thumb); } }); } catch (_) {} });
  return [...out].filter(Boolean);
}

function bdSkeletonHtml() {
  return `<div class="bd-head" id="bdHead"></div>
    <div class="bd-tools">
      <button class="mi-btn" data-bd="note" title="A text note (N)">+ Note</button>
      <button class="mi-btn" data-bd="swatch" title="A color swatch (S)">+ Swatch</button>
      <button class="mi-btn" data-bd="choose" title="Pictures from this computer. You can also paste (Ctrl+V) or drag them in.">Choose Image…</button>
      <div class="hdr-sep"></div>
      <button class="mi-btn bd-zbtn" data-bd="zoomout" title="Zoom out (Ctrl+−)">−</button>
      <span class="bd-zoom" id="bdZoom">100%</span>
      <button class="mi-btn bd-zbtn" data-bd="zoomin" title="Zoom in (Ctrl+=)">+</button>
      <button class="mi-btn" data-bd="fit" title="Frame everything (F)">Fit</button>
      <div class="hdr-sep"></div>
      <button class="mi-btn" data-bd="undo" id="bdUndo" title="Undo (Ctrl+Z)">Undo</button>
      <button class="mi-btn" data-bd="redo" id="bdRedo" title="Redo (Ctrl+Y)">Redo</button>
      <div class="tb-fill"></div>
      <button class="mi-btn" data-bd="print" title="Print or save this board as a PDF">Print…</button>
    </div>
    <div class="bd-body">
      <div class="bd-canvas" id="bdCanvas" tabindex="0">
        <div class="bd-world" id="bdWorld"></div>
        <div class="bd-ui" id="bdUi"></div>
        <div class="bd-hint" id="bdHint"></div>
      </div>
      <div class="bd-side mi-scroll" id="bdSide"></div>
    </div>`;
}

function bdRenderHead() {
  const l = bdLook(); if (!l) return;
  const seq = bd.owner ? ownerLooksInOrder(bd.owner).map(x => x.l.id) : [];
  const i = seq.indexOf(l.id);
  const spans = l.ownerIds.map(o => { const sc = lookScenes(l, o); return `<b>${esc(ownerName(o))}</b> ${sc.length ? esc(spanText(sc)) : '<span class="bd-dim">not placed yet</span>'}`; }).join(' · ');
  $bd('bdHead').innerHTML = `<span class="lk-dot bd-dot" style="background:${l.color}"></span>
    <div class="bd-titles"><div class="bd-title">${esc(l.name)} <span class="bd-kind">Vision board</span></div><div class="bd-sub">${spans || '<span class="bd-dim">Worn by no one yet</span>'}</div></div>
    <div class="tb-fill"></div>
    ${bd.owner ? `<div class="bd-nav">
      <button class="mi-btn" data-bd="prev" title="${esc(ownerName(bd.owner))}’s look before this one (Ctrl+←)"${i > 0 ? '' : ' disabled'}>‹</button>
      ${l.ownerIds.length > 1 ? `<select class="mi-select" id="bdOwner" title="Whose looks ‹ › step through">${l.ownerIds.map(o => `<option value="${esc(o)}"${o === bd.owner ? ' selected' : ''}>${esc(ownerName(o))}</option>`).join('')}</select>`
        : `<span class="bd-navname">${esc(ownerName(bd.owner))}</span>`}
      <span class="bd-navn">${i >= 0 ? `${i + 1} of ${seq.length}` : ''}</span>
      <button class="mi-btn" data-bd="next" title="${esc(ownerName(bd.owner))}’s next look (Ctrl+→)"${i >= 0 && i < seq.length - 1 ? '' : ' disabled'}>›</button></div>` : ''}
    <button class="mi-btn" data-bd="close" title="Close the board (Esc)">Close</button>`;
}
function bdStep(dir) {
  if (!bd || !bd.owner) return;
  const seq = ownerLooksInOrder(bd.owner).map(x => x.l.id);
  const i = seq.indexOf(bd.lookId) + dir;
  if (i >= 0 && i < seq.length) openBoard(seq[i], bd.owner);
}

// ── View ──────────────────────────────────────────────────────────────
function bdApplyView() {
  const w = $bd('bdWorld'); if (!w || !bd.view) return;
  w.style.transform = `translate(${bd.view.x}px, ${bd.view.y}px) scale(${bd.view.zoom})`;
  $bd('bdZoom').textContent = Math.round(bd.view.zoom * 100) + '%';
  bdRenderUi();
}
function bdCanvasSize() { const c = $bd('bdCanvas'); return c ? { w: c.clientWidth, h: c.clientHeight } : { w: 800, h: 600 }; }
function bdFit() {
  const { w, h } = bdCanvasSize();
  const bb = boardBounds(bdItemsNow(), true);
  if (!bb) { bd.view = { x: Math.round(w / 2), y: Math.round(h / 2), zoom: 1 }; bdApplyView(); return; }
  const zoom = Math.max(0.05, Math.min(2, (w - 80) / bb.w, (h - 80) / bb.h));
  bd.view = { x: Math.round(w / 2 - (bb.x + bb.w / 2) * zoom), y: Math.round(h / 2 - (bb.y + bb.h / 2) * zoom), zoom };
  bdApplyView();
}
function bdZoomAt(f, sx, sy) {
  const v = bd.view, z = Math.max(0.05, Math.min(8, v.zoom * f));
  if (sx == null) { const s = bdCanvasSize(); sx = s.w / 2; sy = s.h / 2; }
  const wx = (sx - v.x) / v.zoom, wy = (sy - v.y) / v.zoom;
  bd.view = { x: sx - wx * z, y: sy - wy * z, zoom: z };
  bdApplyView();
}
function bdToWorld(sx, sy) { return { x: (sx - bd.view.x) / bd.view.zoom, y: (sy - bd.view.y) / bd.view.zoom }; }
function bdViewCenter() { const s = bdCanvasSize(); return bdToWorld(s.w / 2, s.h / 2); }

// ── Drawing ───────────────────────────────────────────────────────────
function bdRenderWorld() {
  const items = bdItemsNow().slice().sort((a, b) => a.z - b.z);
  $bd('bdWorld').innerHTML = items.map(it => boardItemHtml(it, { thumbs: false, tags: true, caps: true })).join('');
  $bd('bdHint').hidden = !!items.length;
  $bd('bdHint').innerHTML = `<div><b>Paste</b> a picture (Ctrl+V), <b>drag</b> pictures in from a folder or a web page, or <b>Choose Image…</b><br>
    + Note and + Swatch add text and colors.</div>`;
  bdRenderUi();
  $bd('bdUndo').disabled = !bd.undo.length;
  $bd('bdRedo').disabled = !bd.redo.length;
}
function bdRenderUi() {
  const ui = $bd('bdUi'); if (!ui || !bd) return;
  const v = bd.view;
  const sel = [...bd.sel].map(bdItem).filter(Boolean);
  let h = sel.map(it => `<div class="bd-selbox" style="left:${it.x * v.zoom + v.x}px;top:${it.y * v.zoom + v.y}px;width:${it.w * v.zoom}px;height:${it.h * v.zoom}px"></div>`).join('');
  if (sel.length === 1) {
    const it = sel[0], x0 = it.x * v.zoom + v.x, y0 = it.y * v.zoom + v.y, x1 = x0 + it.w * v.zoom, y1 = y0 + it.h * v.zoom;
    h += [['nw', x0, y0], ['ne', x1, y0], ['sw', x0, y1], ['se', x1, y1]].map(([k, x, y]) => `<div class="bd-h bd-h-${k}" data-h="${k}" style="left:${x}px;top:${y}px"></div>`).join('');
  }
  if (bd.drag && bd.drag.kind === 'marquee') {
    const d = bd.drag, x = Math.min(d.sx, d.cx), y = Math.min(d.sy, d.cy);
    h += `<div class="bd-marq" style="left:${x}px;top:${y}px;width:${Math.abs(d.cx - d.sx)}px;height:${Math.abs(d.cy - d.sy)}px"></div>`;
  }
  ui.innerHTML = h;
}
function bdRefresh() { bdRenderWorld(); bdRenderSide(); }

// ── Changes and Undo ──────────────────────────────────────────────────
function bdSnap() { return JSON.stringify(bdItemsNow()); }
function bdPush(before) {
  if (before === bdSnap()) return false;
  bd.undo.push(before);
  if (bd.undo.length > BD_UNDO_MAX) bd.undo.shift();
  bd.redo = [];
  const l = bdLook();
  if (l.board) l.board.view = Object.assign({}, bd.view);
  markDirty();
  return true;
}
// Make a change; it's one Undo step
function bdChange(fn) {
  const l = bdLook(); if (!l) return;
  if (!l.board) l.board = { items: [], view: null };
  const before = bdSnap();
  fn(l.board.items);
  bdPush(before);
  bdRefresh();
}
function bdRestore(snap) {
  const l = bdLook();
  if (!l.board) l.board = { items: [], view: null };
  l.board.items = JSON.parse(snap);
  bd.sel = new Set([...bd.sel].filter(id => l.board.items.some(it => it.id === id)));
  markDirty();
  bdRefresh();
}
function bdUndo() { if (!bd.undo.length) return; boardCommitText(); const now = bdSnap(); bdRestore(bd.undo.pop()); bd.redo.push(now); bdRenderWorld(); }
function bdRedo() { if (!bd.redo.length) return; boardCommitText(); const now = bdSnap(); bdRestore(bd.redo.pop()); bd.undo.push(now); bdRenderWorld(); }
function bdTopZ() { return bdItemsNow().reduce((m, it) => Math.max(m, it.z), -1) + 1; }
function bdRenumber(items) { items.sort((a, b) => a.z - b.z).forEach((it, i) => { it.z = i; }); }

// ── Adding ────────────────────────────────────────────────────────────
// Where new things go: the drop point, else the middle of the view (stepping so they don't stack exactly)
function bdPlace(at, w, h) {
  const c = at || bdViewCenter();
  const off = at ? 0 : (bd.cascade++ % 8) * 24;
  return { x: Math.round(c.x - w / 2 + off), y: Math.round(c.y - h / 2 + off) };
}
async function boardAddPictures(srcs, at) {
  if (!bd) return;
  const lookId = bd.lookId;
  const got = await importPictures(srcs, 'board');
  if (!got.length || !bd || bd.lookId !== lookId) return;
  // One picture goes where it was dropped (or the middle); several are laid out in rows around that point
  const sizes = got.map(g => { const r = Math.min(1, BD_IMG_LONG / Math.max(g.pxW, g.pxH)); return { w: Math.max(24, Math.round(g.pxW * r)), h: Math.max(24, Math.round(g.pxH * r)) }; });
  const GAP = 24, cols = Math.min(got.length, Math.ceil(Math.sqrt(got.length)), 5);
  const rows = [];
  sizes.forEach((sz, i) => { if (i % cols === 0) rows.push([]); rows[rows.length - 1].push(i); });
  const rowW = rows.map(r => r.reduce((t, i) => t + sizes[i].w, 0) + GAP * (r.length - 1));
  const rowH = rows.map(r => Math.max(...r.map(i => sizes[i].h)));
  const blockW = Math.max(...rowW), blockH = rowH.reduce((t, h) => t + h, 0) + GAP * (rows.length - 1);
  const c = at || bdPlace(null, 0, 0);
  const pos = [];
  let y = c.y - blockH / 2;
  rows.forEach((r, ri) => {
    let x = c.x - blockW / 2;
    r.forEach(i => { pos[i] = { x: Math.round(x), y: Math.round(y + (rowH[ri] - sizes[i].h) / 2) }; x += sizes[i].w + GAP; });
    y += rowH[ri] + GAP;
  });
  bdChange(items => {
    let z = bdTopZ();
    got.forEach((g, i) => {
      items.push({ id: g.id, kind: 'image', x: pos[i].x, y: pos[i].y, w: sizes[i].w, h: sizes[i].h, z: z++, file: g.file, thumb: g.thumb, pxW: g.pxW, pxH: g.pxH,
        origW: g.origW, origH: g.origH, caption: '', role: 'inspiration', url: g.url, price: '', pieceId: '' });
    });
    bd.sel = new Set(got.map(g => g.id));
  });
  // keep them in view
  const bb = boardBounds(bdItemsNow().filter(it => bd.sel.has(it.id))), v = bd.view, cs = bdCanvasSize();
  if (bb && (bb.x * v.zoom + v.x < 0 || bb.y * v.zoom + v.y < 0 || (bb.x + bb.w) * v.zoom + v.x > cs.w || (bb.y + bb.h) * v.zoom + v.y > cs.h)) bdFit();
  const small = got.filter(isSmallPicture).length;
  if (small) toast(`${small === 1 ? 'That picture is' : small + ' of them are'} small (under ${PH_SMALL} px): ${small === 1 ? 'it' : 'they'} may print blurry. Try saving a bigger copy.`, '');
}
async function bdChoose() {
  const srcs = await picturesFromChoose('Choose Pictures for the Board');
  if (srcs.length) boardAddPictures(srcs, null);
}
function bdAddNote() {
  const p = bdPlace(null, 240, 140);
  let id;
  bdChange(items => { id = uid(); items.push({ id, kind: 'note', x: p.x, y: p.y, w: 240, h: 140, z: bdTopZ(), text: '', size: 18 }); bd.sel = new Set([id]); });
  const t = document.getElementById('bdText'); if (t) t.focus();
}
function bdAddSwatch(color) {
  const p = bdPlace(null, 120, 140);
  bdChange(items => { const id = uid(); items.push({ id, kind: 'swatch', x: p.x, y: p.y, w: 120, h: 140, z: bdTopZ(), color: color || '#8a5aa0', name: '' }); bd.sel = new Set([id]); });
}
function bdDeleteSel() {
  if (!bd.sel.size) return;
  bdChange(items => { const l = bdLook(); l.board.items = items.filter(it => !bd.sel.has(it.id)); bdRenumber(l.board.items); bd.sel = new Set(); });
}
function bdLayer(dir) {           // +1 forward, -1 back
  if (!bd.sel.size) return;
  bdChange(items => {
    const order = items.slice().sort((a, b) => a.z - b.z);
    const idx = dir > 0 ? order.map((_, i) => order.length - 1 - i) : order.map((_, i) => i);
    idx.forEach(i => {
      const j = i + dir;
      if (j < 0 || j >= order.length || !bd.sel.has(order[i].id) || bd.sel.has(order[j].id)) return;
      [order[i], order[j]] = [order[j], order[i]];
    });
    order.forEach((it, i) => { it.z = i; });
  });
}
function bdNudge(dx, dy) {
  if (!bd.sel.size) return;
  bdChange(items => items.forEach(it => { if (bd.sel.has(it.id)) { it.x += dx; it.y += dy; } }));
}

// ── Mouse on the canvas ───────────────────────────────────────────────
function bdWire() {
  const cv = $bd('bdCanvas');
  cv.addEventListener('pointerdown', bdDown);
  cv.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });      // middle button pans, not Windows autoscroll
  cv.addEventListener('pointermove', bdMove);
  cv.addEventListener('pointerup', bdUp);
  cv.addEventListener('pointercancel', bdUp);
  cv.addEventListener('wheel', e => {
    if (!bd) return;
    e.preventDefault();
    const r = cv.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) bdZoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    else {
      const k = e.deltaMode ? 30 : 1;
      bd.view.x -= (e.shiftKey ? e.deltaY : e.deltaX) * k;
      bd.view.y -= (e.shiftKey ? 0 : e.deltaY) * k;
      bdApplyView();
    }
  }, { passive: false });
  cv.addEventListener('dblclick', e => {
    const el = e.target.closest('[data-bi]'); if (!el) return;
    const it = bdItem(el.dataset.bi); if (!it) return;
    bd.sel = new Set([it.id]); bdRenderUi(); bdRenderSide();
    const f = document.getElementById(it.kind === 'note' ? 'bdText' : it.kind === 'image' ? 'bdCaption' : 'bdSwName');
    if (f) { f.focus(); if (f.select) f.select(); }
  });
  photoDropZone(cv, () => !!bd, (srcs, e) => { const r = cv.getBoundingClientRect(); boardAddPictures(srcs, bdToWorld(e.clientX - r.left, e.clientY - r.top)); });
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (bd) bdRenderUi(); }).observe(cv);
}
function bdDown(e) {
  if (!bd) return;
  const cv = $bd('bdCanvas');
  if (isField(document.activeElement)) document.activeElement.blur();
  cv.focus({ preventScroll: true });
  const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
  const pan = () => { bd.drag = { kind: 'pan', sx, sy, vx: bd.view.x, vy: bd.view.y }; cv.classList.add('panning'); };
  if (e.button === 1 || (e.button === 0 && bd.space)) { e.preventDefault(); pan(); cv.setPointerCapture(e.pointerId); return; }
  if (e.button !== 0) return;
  const h = e.target.closest('[data-h]');
  if (h && bd.sel.size === 1) {
    const it = bdItem([...bd.sel][0]);
    bd.drag = { kind: 'resize', h: h.dataset.h, id: it.id, sx, sy, r0: { x: it.x, y: it.y, w: it.w, h: it.h }, before: bdSnap() };
    cv.setPointerCapture(e.pointerId); return;
  }
  const el = e.target.closest('[data-bi]');
  if (el) {
    const id = el.dataset.bi;
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      if (bd.sel.has(id)) bd.sel.delete(id); else bd.sel.add(id);
      bdRenderUi(); bdRenderSide();
      if (!bd.sel.has(id)) return;
    } else if (!bd.sel.has(id)) { bd.sel = new Set([id]); bdRenderUi(); bdRenderSide(); }
    const starts = new Map([...bd.sel].map(x => { const it = bdItem(x); return [x, { x: it.x, y: it.y }]; }));
    bd.drag = { kind: 'move', id, sx, sy, starts, moved: false, before: bdSnap(), mods: e.ctrlKey || e.metaKey || e.shiftKey };
    cv.setPointerCapture(e.pointerId); return;
  }
  if (e.shiftKey || e.ctrlKey || e.metaKey) {
    bd.drag = { kind: 'marquee', sx, sy, cx: sx, cy: sy, add: new Set(bd.sel) };
    cv.setPointerCapture(e.pointerId); return;
  }
  if (bd.sel.size) { bd.sel = new Set(); bdRenderUi(); bdRenderSide(); }
  pan(); cv.setPointerCapture(e.pointerId);
}
function bdMove(e) {
  if (!bd || !bd.drag) return;
  const r = $bd('bdCanvas').getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
  const d = bd.drag, z = bd.view.zoom;
  if (d.kind === 'pan') { bd.view.x = d.vx + sx - d.sx; bd.view.y = d.vy + sy - d.sy; bdApplyView(); return; }
  if (d.kind === 'move') {
    const dx = (sx - d.sx) / z, dy = (sy - d.sy) / z;
    if (!d.moved && Math.abs(sx - d.sx) + Math.abs(sy - d.sy) < 3) return;
    d.moved = true;
    d.starts.forEach((p, id) => {
      const it = bdItem(id); if (!it) return;
      it.x = Math.round(p.x + dx); it.y = Math.round(p.y + dy);
      const el = $bd('bdWorld').querySelector(`[data-bi="${CSS.escape(id)}"]`);
      if (el) { el.style.left = it.x + 'px'; el.style.top = it.y + 'px'; }
    });
    bdRenderUi(); return;
  }
  if (d.kind === 'resize') {
    const it = bdItem(d.id); if (!it) return;
    const r0 = d.r0, dx = (sx - d.sx) / z, dy = (sy - d.sy) / z;
    const west = d.h.includes('w'), north = d.h.includes('n');
    let w = Math.max(16, r0.w + (west ? -dx : dx)), h = Math.max(16, r0.h + (north ? -dy : dy));
    if (it.kind === 'image' && !e.shiftKey) {
      const a = r0.w / r0.h;
      if (w / h > a) h = w / a; else w = h * a;
    }
    it.w = Math.round(w); it.h = Math.round(h);
    it.x = Math.round(west ? r0.x + r0.w - it.w : r0.x);
    it.y = Math.round(north ? r0.y + r0.h - it.h : r0.y);
    const el = $bd('bdWorld').querySelector(`[data-bi="${CSS.escape(it.id)}"]`);
    if (el) Object.assign(el.style, { left: it.x + 'px', top: it.y + 'px', width: it.w + 'px', height: it.h + 'px' });
    bdRenderUi(); return;
  }
  if (d.kind === 'marquee') {
    d.cx = sx; d.cy = sy;
    const a = bdToWorld(Math.min(d.sx, sx), Math.min(d.sy, sy)), b = bdToWorld(Math.max(d.sx, sx), Math.max(d.sy, sy));
    bd.sel = new Set(d.add);
    bdItemsNow().forEach(it => { if (it.x < b.x && it.x + it.w > a.x && it.y < b.y && it.y + it.h > a.y) bd.sel.add(it.id); });
    bdRenderUi();
  }
}
function bdUp(e) {
  if (!bd || !bd.drag) return;
  const d = bd.drag; bd.drag = null;
  const cv = $bd('bdCanvas');
  cv.classList.remove('panning');
  try { cv.releasePointerCapture(e.pointerId); } catch (_) {}
  if (d.kind === 'move') {
    if (!d.moved) { if (!d.mods && bd.sel.size > 1) { bd.sel = new Set([d.id]); bdRenderUi(); bdRenderSide(); } return; }
    if (bdPush(d.before)) bdRenderWorld();
    bdRenderSide();
  } else if (d.kind === 'resize') { if (bdPush(d.before)) bdRenderWorld(); }
  else if (d.kind === 'marquee') { bdRenderUi(); bdRenderSide(); }
  else if (d.kind === 'pan') bdViews.set(bd.lookId, Object.assign({}, bd.view));
}

// ── The card on the right ─────────────────────────────────────────────
// The card belongs to one item (data-item): a box being typed in when the card is redrawn finishes on
// that item, never on whatever is picked next
function bdRenderSide() {
  const side = $bd('bdSide'); if (!side || !bd) return;
  if (side.contains(document.activeElement)) document.activeElement.blur();
  const l = bdLook();
  const sel = [...bd.sel].map(bdItem).filter(Boolean);
  side.dataset.item = sel.length === 1 ? sel[0].id : '';
  const layer = `<button class="mi-btn" data-bd="back" title="Send back (Ctrl+[)">Send Back</button><button class="mi-btn" data-bd="fwd" title="Bring forward (Ctrl+])">Bring Forward</button>`;
  if (!sel.length) {
    const items = bdItemsNow(), n = k => items.filter(it => it.kind === k).length;
    const sw = boardSwatches(l.board);
    side.innerHTML = `<div class="cc-sub">Board</div>
      <div class="bd-counts">${n('image')} picture${n('image') === 1 ? '' : 's'} · ${n('note')} note${n('note') === 1 ? '' : 's'} · ${n('swatch')} swatch${n('swatch') === 1 ? '' : 'es'}</div>
      ${sw.length ? `<div class="mi-label">Palette</div><div class="bd-pal">${sw.map(s => `<span class="bd-palsw" style="background:${esc(s.color)}" title="${esc(s.name || s.color)}"></span>`).join('')}</div>` : ''}
      <div class="f-hint bd-help">
        <p><b>Add:</b> paste (Ctrl+V), drag pictures in from a folder or a web page, or Choose Image….</p>
        <p><b>Move around:</b> drag empty space; the wheel scrolls; Ctrl+wheel zooms.</p>
        <p><b>Pick several:</b> Ctrl- or Shift-click, or Shift-drag a box. Arrows nudge them.</p>
        <p><b>Resize:</b> the corner handles. Pictures keep their shape unless you hold Shift.</p>
        <p>Click a picture to caption it or mark it a <b>Source</b> with a link, price and piece.</p></div>`;
    return;
  }
  if (sel.length > 1) {
    side.innerHTML = `<div class="cc-sub">${sel.length} items</div>
      <div class="f-hint">Drag any of them to move them all. Arrows nudge (Shift: 10).</div>
      <div class="cc-actions">${layer}</div>
      <div class="cc-actions"><div class="tb-fill"></div><button class="mi-btn mi-btn-stop" data-bd="delete">Delete ${sel.length}</button></div>`;
    return;
  }
  const it = sel[0];
  if (it.kind === 'image') {
    const pieces = l.pieceIds.map(pieceById).filter(Boolean);
    const src = it.role === 'source';
    side.innerHTML = `<div class="cc-sub">Picture</div>
      <div class="bd-prev"><img src="${esc(photoUrl(it.file))}" alt="" draggable="false"></div>
      <div class="bd-px">${it.pxW} × ${it.pxH}${it.origW && (it.origW !== it.pxW || it.origH !== it.pxH) ? ` · from ${it.origW} × ${it.origH}` : ''}
        ${isSmallPicture(it) ? '<div class="f-warn">Small picture: it may print blurry.</div>' : ''}</div>
      <div class="bd-f"><span class="mi-label">Caption</span><textarea class="mi-input" id="bdCaption" data-bf="caption" rows="2" placeholder="What it shows, why it’s here" spellcheck="true">${esc(it.caption)}</textarea></div>
      <div class="bd-f"><span class="mi-label">Kind</span><div class="seg bd-seg"><button class="mi-btn seg-btn${src ? '' : ' on'}" data-bd-role="inspiration">Inspiration</button><button class="mi-btn seg-btn${src ? ' on' : ''}" data-bd-role="source">Source</button></div></div>
      ${src ? `<div class="bd-f"><span class="mi-label">Link</span><div class="bd-link"><input class="mi-input" data-bf="url" value="${esc(it.url)}" placeholder="Where to get it (web address)" spellcheck="false"><button class="mi-btn" data-bd="openurl" title="Open in the browser"${/^https?:\/\//i.test(it.url) ? '' : ' disabled'}>Open</button></div></div>
        <div class="bd-f"><span class="mi-label">Price</span><input class="mi-input" data-bf="price" value="${esc(it.price)}" placeholder="e.g. $39.99, rental $15/wk" spellcheck="false"></div>
        <div class="bd-f"><span class="mi-label">Piece</span><select class="mi-select" data-bf="piece">
          <option value=""${it.pieceId ? '' : ' selected'}>— none —</option>
          ${pieces.map(p => `<option value="${esc(p.id)}"${it.pieceId === p.id ? ' selected' : ''}>${esc(p.desc || '(no description)')}${p.tag ? ' · ' + esc(p.tag) : ''}</option>`).join('')}
          <option value="+new">New piece from this picture…</option></select>
          ${it.pieceId ? `<button class="t-link" data-bd="openpiece">Open the piece in Pieces</button>` : ''}</div>`
        : (it.url ? `<div class="bd-f"><span class="mi-label">From</span><div class="bd-link"><span class="f-static bd-url" title="${esc(it.url)}">${esc(it.url)}</span><button class="mi-btn" data-bd="openurl">Open</button></div></div>` : '')}
      ${typeof boardTodoHtml === 'function' ? boardTodoHtml(l, it) : ''}
      <div class="cc-actions">${layer}</div>
      <div class="cc-actions"><div class="tb-fill"></div><button class="mi-btn mi-btn-stop" data-bd="delete">Delete Picture</button></div>`;
    return;
  }
  if (it.kind === 'note') {
    side.innerHTML = `<div class="cc-sub">Note</div>
      <div class="bd-f"><span class="mi-label">Text</span><textarea class="mi-input bd-notetext" id="bdText" data-bf="text" rows="6" placeholder="Type the note" spellcheck="true">${esc(it.text)}</textarea></div>
      <div class="bd-f"><span class="mi-label">Size</span><div class="seg bd-seg">${BD_NOTE_SIZES.map(s => `<button class="mi-btn seg-btn${it.size === s.v ? ' on' : ''}" data-bd-size="${s.v}">${s.t}</button>`).join('')}</div></div>
      <div class="cc-actions">${layer}</div>
      <div class="cc-actions"><div class="tb-fill"></div><button class="mi-btn mi-btn-stop" data-bd="delete">Delete Note</button></div>`;
    return;
  }
  side.innerHTML = `<div class="cc-sub">Swatch</div>
    <div class="bd-f"><span class="mi-label">Color</span><div class="bd-link"><input type="color" class="bd-color" data-bf="color" value="${esc(it.color)}">
      ${'EyeDropper' in window ? '<button class="mi-btn" data-bd="eyedrop" title="Pick a color from anywhere on the screen: a picture on the board, a web page…">Eyedropper</button>' : ''}
      <span class="f-static bd-hex">${esc(it.color.toUpperCase())}</span></div></div>
    <div class="bd-f"><span class="mi-label">Name</span><input class="mi-input" id="bdSwName" data-bf="name" value="${esc(it.name)}" placeholder="e.g. Bodice red" spellcheck="true"></div>
    <div class="cc-actions">${layer}</div>
    <div class="cc-actions"><div class="tb-fill"></div><button class="mi-btn mi-btn-stop" data-bd="delete">Delete Swatch</button></div>`;
}
function bdSelOne() { return bd && bd.sel.size === 1 ? bdItem([...bd.sel][0]) : null; }
// The item a box on the card belongs to, and only the fields that kind of item has
const BD_FIELDS = { image: ['caption', 'url', 'price', 'piece'], note: ['text'], swatch: ['color', 'name'] };
function bdCardItem(el) {
  const side = el && el.closest ? el.closest('#bdSide') : null;
  const it = side && side.dataset.item ? bdItem(side.dataset.item) : null;
  return it && BD_FIELDS[it.kind].includes(el.dataset.bf) ? it : null;
}

// Typing: the item follows live; one Undo step per box visit
bdBox.addEventListener('focusin', e => { if (bd && e.target.dataset && ['caption', 'url', 'price', 'text', 'name'].includes(e.target.dataset.bf)) bd.textBefore = bdSnap(); });
bdBox.addEventListener('input', e => {
  const el = e.target, it = bdCardItem(el), f = el.dataset && el.dataset.bf;
  if (!it || !f) return;
  if (['caption', 'url', 'price', 'text', 'name'].includes(f)) {
    it[f] = el.value;
    markDirty();
    if (f === 'text' || f === 'name' || f === 'caption') bdRenderItem(it);
    if (f === 'url') { const b = bdBox.querySelector('[data-bd="openurl"]'); if (b) b.disabled = !/^https?:\/\//i.test(el.value.trim()); }
  } else if (f === 'color') {
    if (bd.textBefore == null) bd.textBefore = bdSnap();
    it.color = el.value.toLowerCase(); markDirty(); bdRenderItem(it);
    const hx = bdBox.querySelector('.bd-hex'); if (hx) hx.textContent = it.color.toUpperCase();
  }
});
bdBox.addEventListener('change', async e => {
  const el = e.target, it = bdCardItem(el), f = el.dataset && el.dataset.bf;
  if (el.id === 'bdOwner') { bd.owner = el.value; bdRenderHead(); return; }
  if (!it || !f) return;
  if (f === 'piece') {
    if (el.value === '+new') { el.value = it.pieceId; await bdNewPieceFrom(it); return; }
    bdChange(() => { it.pieceId = el.value; });
    return;
  }
  if (['caption', 'url', 'price', 'text', 'name', 'color'].includes(f)) {
    if (f !== 'color' && f !== 'text') { const v = el.value.trim(); it[f] = v; if (el.value !== v) el.value = v; }
    boardCommitText();
    if (f === 'name' || f === 'text' || f === 'caption') bdRenderItem(it);
  }
});
function boardCommitText() {
  if (!bd || bd.textBefore == null) return;
  const before = bd.textBefore; bd.textBefore = null;
  if (bdPush(before)) { $bd('bdUndo').disabled = false; $bd('bdRedo').disabled = true; }
}
function bdRenderItem(it) {
  const el = $bd('bdWorld').querySelector(`[data-bi="${CSS.escape(it.id)}"]`);
  if (el) el.outerHTML = boardItemHtml(it, { thumbs: false, tags: true, caps: true });
}
async function bdNewPieceFrom(it) {
  const l = bdLook();
  const name = await plAskText({ title: 'New Piece', sub: `For “${l.name}”, from this picture`, label: 'Description', value: it.caption.split(/\r?\n/)[0].slice(0, 80), ok: 'Add Piece' });
  if (name == null || !bd || bdLook() !== l) return;
  bdChange(() => {
    const p = newPiece({ desc: name.trim(), status: 'sourcing', notes: it.url ? 'Source: ' + it.url : '', cost: it.price });
    l.pieceIds.push(p.id);
    it.pieceId = p.id;
  });
  if (typeof renderPiecesFilters === 'function') renderPiecesFilters();
  toast(`Piece added to “${l.name}”: ${name.trim() || '(no description)'}`, 'ok');
}
async function bdEyedrop() {
  const it = bdSelOne(); if (!it || it.kind !== 'swatch' || !('EyeDropper' in window)) return;
  try {
    const r = await new EyeDropper().open();
    if (!r || !r.sRGBHex || !bd) return;
    const hex = /^#[0-9a-f]{6}$/i.test(r.sRGBHex) ? r.sRGBHex.toLowerCase() : (() => { const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(r.sRGBHex); return m ? '#' + [m[1], m[2], m[3]].map(n => (+n).toString(16).padStart(2, '0')).join('') : ''; })();
    if (!hex) return;
    bdChange(() => { it.color = hex; });
  } catch (_) { /* Esc */ }
}

bdBox.addEventListener('click', e => {
  if (!bd) return;
  const role = e.target.closest('[data-bd-role]');
  if (role) { const it = bdSelOne(); if (it && it.kind === 'image' && it.role !== role.dataset.bdRole) bdChange(() => { it.role = role.dataset.bdRole; }); return; }
  const sz = e.target.closest('[data-bd-size]');
  if (sz) { const it = bdSelOne(); if (it && it.kind === 'note') bdChange(() => { it.size = +sz.dataset.bdSize; }); return; }
  const b = e.target.closest('[data-bd]'); if (!b) return;
  const a = b.dataset.bd;
  if (a === 'close') closeBoard();
  else if (a === 'prev') bdStep(-1);
  else if (a === 'next') bdStep(1);
  else if (a === 'note') bdAddNote();
  else if (a === 'swatch') bdAddSwatch();
  else if (a === 'choose') bdChoose();
  else if (a === 'zoomin') bdZoomAt(1.25);
  else if (a === 'zoomout') bdZoomAt(0.8);
  else if (a === 'fit') bdFit();
  else if (a === 'undo') bdUndo();
  else if (a === 'redo') bdRedo();
  else if (a === 'delete') bdDeleteSel();
  else if (a === 'fwd') bdLayer(1);
  else if (a === 'back') bdLayer(-1);
  else if (a === 'eyedrop') bdEyedrop();
  else if (a === 'openurl') { const it = bdSelOne(); if (it && it.url) bridge.openLink(it.url.trim()); }
  else if (a === 'openpiece') { const it = bdSelOne(); const pid = it && it.pieceId; closeBoard(); if (pid) piecesOpen(pid); }
  else if (a === 'print') { boardCommitText(); openPrint({ kind: 'boards', scope: 'l:' + bd.lookId }); }
});

// ── Keys ──────────────────────────────────────────────────────────────
function boardKeydown(e, ctrl) {
  if (!bdOpen() || !bd) return false;
  if (modalOpen() || plOpen() || prOpen() || phOpen()) return false;     // their own keys
  const k = e.key.toLowerCase();
  if (ctrl && k === 's') return false;                                    // Save works from here
  if (e.key === 'Escape') {
    e.preventDefault();
    if (isField(e.target)) { e.target.blur(); $bd('bdCanvas').focus({ preventScroll: true }); return true; }
    if (bd.sel.size) { bd.sel = new Set(); bdRenderUi(); bdRenderSide(); return true; }
    closeBoard(); return true;
  }
  if (isField(e.target)) {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); e.target.blur(); $bd('bdCanvas').focus({ preventScroll: true }); }
    return true;
  }
  if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); bdUndo(); return true; }
  if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); bdRedo(); return true; }
  if (ctrl && k === 'a') { e.preventDefault(); bd.sel = new Set(bdItemsNow().map(it => it.id)); bdRenderUi(); bdRenderSide(); return true; }
  if (ctrl && e.key === ']') { e.preventDefault(); bdLayer(1); return true; }
  if (ctrl && e.key === '[') { e.preventDefault(); bdLayer(-1); return true; }
  if (ctrl && (e.key === '=' || e.key === '+')) { e.preventDefault(); bdZoomAt(1.25); return true; }
  if (ctrl && e.key === '-') { e.preventDefault(); bdZoomAt(0.8); return true; }
  if (ctrl && e.key === '0') { e.preventDefault(); bdFit(); return true; }
  if (ctrl && e.key === 'ArrowLeft') { e.preventDefault(); bdStep(-1); return true; }
  if (ctrl && e.key === 'ArrowRight') { e.preventDefault(); bdStep(1); return true; }
  if (ctrl && k === 'p') { e.preventDefault(); openPrint({ kind: 'boards', scope: 'l:' + bd.lookId }); return true; }
  if (ctrl && k === 'v') return true;                                     // the paste event does it
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); bdDeleteSel(); return true; }
  if (e.key.startsWith('Arrow')) {
    e.preventDefault();
    const s = e.shiftKey ? 10 : 1;
    bdNudge(e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0, e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0);
    return true;
  }
  if (e.key === ' ') { e.preventDefault(); if (!bd.space) { bd.space = true; $bd('bdCanvas').classList.add('can-pan'); } return true; }
  if (!ctrl && !e.altKey) {
    if (k === 'n') { e.preventDefault(); bdAddNote(); return true; }
    if (k === 's') { e.preventDefault(); bdAddSwatch(); return true; }
    if (k === 'f') { e.preventDefault(); bdFit(); return true; }
  }
  return true;                                                            // nothing reaches the plot behind
}
window.addEventListener('keyup', e => { if (e.key === ' ' && bd && bd.space) { bd.space = false; const c = $bd('bdCanvas'); if (c) c.classList.remove('can-pan'); } });
window.addEventListener('blur', () => { if (bd) { bd.space = false; const c = $bd('bdCanvas'); if (c) c.classList.remove('can-pan'); } });
