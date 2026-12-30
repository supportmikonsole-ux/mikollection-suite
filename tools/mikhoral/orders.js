'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: orders (Phase 5, MiKhoral_Phase5_Plan.md; Scope §9)
   - The Orders mode: the wish list (Wish / Ordered / Received) and the
     orders (PO #, vendor, date, shipping and other charges)
   - A wish-list line: a new title, or more copies of one owned; who it
     is for (a MiKast group, a program choir, a festival entry) and the
     suggested quantity (size + the spare %); the "you own" warning;
     fill from the PML (4b); Buy from a vendor, its item #, and a search
     on its site (the Vendors list: Pepper, earthsongs, Endeavor, Sheet
     Music Plus, others added by name and address)
   - An order: Mark Ordered, Receive… (partial or full): received lines
     go into the library (a new title, or copies added) with the PO,
     vendor, date and price on the title's Purchases; a new title's
     Purchase date field (role purchased) is filled (Mike, 2026-12-17)
   - Prints and CSV (print.js window): an order, the wish list
   - Order More… on a title card; Add to Wish List from a program's
     copies flag and a festival's typed selection
   No budget (Mike, 2026-12-17). Loaded after pml.js.
   ════════════════════════════════════════════════════════════════════ */

//  doc.wish = [{ id, titleId|'', title, composer, arranger, voicing, publisher, catalog, pepper, pml, price, qty,
//               vendor (a Vendors name; '' = J.W. Pepper), vno (its item #; Pepper's is pepper),
//               forKey:'mk:linkId:groupId'|'pc:programId:choirId'|'fe:festivalId:entryId'|'', note, added,
//               status:'wish'|'ordered'|'received', orderId, received:[{ d, qty }] }]
//  doc.orders = [{ id, po, vendor, date, status:'draft'|'ordered'|'partial'|'received', shipping, other, notes, lines:[lineId] }]
//  doc.orderSettings = { spare: 10, vendors: [{ name, item:'…{n}…', search:'…{q}…', words:'title'|'credit'|'voicing' }] }
//  title.purchases = [{ d, qty, price, vendor, po, orderId }]

const DEFAULT_VENDOR = 'J.W. Pepper';
const LINE_FIELDS = ['title', 'composer', 'arranger', 'voicing', 'publisher', 'catalog', 'pepper', 'pml'];
const LINE_ROLE = { title: 'title', composer: 'composer', arranger: 'arranger', voicing: 'voicing', publisher: 'publisher', catalog: 'catalog', pepper: 'pepper', pml: 'prescribed' };

// ── Reading a file ────────────────────────────────────────────────────
function moneyOrNull(v) { return v == null || v === '' ? null : parseMoney(v); }
function normalizeWish(raw, titleIds) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).filter(x => x && typeof x === 'object').map(x => {
    const id = typeof x.id === 'string' && x.id && !seen.has(x.id) ? x.id : uid();
    seen.add(id);
    const l = { id, titleId: titleIds.has(x.titleId) ? x.titleId : '', price: moneyOrNull(x.price), qty: Math.max(0, Math.floor(Number(x.qty)) || 0),
      forKey: str(x.forKey), note: str(x.note), added: str(x.added) || isoToday(),
      status: ['wish', 'ordered', 'received'].includes(x.status) ? x.status : 'wish', orderId: str(x.orderId),
      received: (Array.isArray(x.received) ? x.received : []).filter(r => r && Number(r.qty) > 0).map(r => ({ d: /^\d{4}-\d{2}-\d{2}$/.test(str(r.d)) ? r.d : isoToday(), qty: Math.floor(Number(r.qty)) })) };
    LINE_FIELDS.forEach(k => { l[k] = str(x[k]).trim(); });
    l.vendor = str(x.vendor).trim(); l.vno = str(x.vno).trim();
    return l;
  });
}
function normalizeOrders(raw, wish) {
  const seen = new Set();
  const lineIds = new Set(wish.map(l => l.id));
  const out = (Array.isArray(raw) ? raw : []).filter(o => o && typeof o === 'object').map(o => {
    const id = typeof o.id === 'string' && o.id && !seen.has(o.id) ? o.id : uid();
    seen.add(id);
    return { id, po: str(o.po).trim(), vendor: str(o.vendor).trim() || DEFAULT_VENDOR, date: /^\d{4}-\d{2}-\d{2}$/.test(str(o.date)) ? o.date : '',
      status: ['draft', 'ordered', 'partial', 'received'].includes(o.status) ? o.status : 'draft',
      shipping: moneyOrNull(o.shipping), other: moneyOrNull(o.other), notes: str(o.notes),
      lines: [...new Set((Array.isArray(o.lines) ? o.lines : []).map(str).filter(x => lineIds.has(x)))] };
  });
  // A line belongs to one order at most, and its order must hold it
  const owner = new Map();
  out.forEach(o => { o.lines = o.lines.filter(id => !owner.has(id) && owner.set(id, o.id)); });
  wish.forEach(l => { l.orderId = owner.get(l.id) || ''; if (!l.orderId && l.status !== 'received') l.status = 'wish'; });
  return out;
}
function normalizePurchases(raw) {
  return (Array.isArray(raw) ? raw : []).filter(p => p && Number(p.qty) > 0).map(p => ({
    d: /^\d{4}-\d{2}-\d{2}$/.test(str(p.d)) ? p.d : '', qty: Math.floor(Number(p.qty)), price: moneyOrNull(p.price),
    vendor: str(p.vendor), po: str(p.po), orderId: str(p.orderId), line: str(p.line) }));
}

// ── Lines and orders ──────────────────────────────────────────────────
function lineById(id) { return doc.wish.find(l => l.id === id) || null; }
function orderById(id) { return doc.orders.find(o => o.id === id) || null; }
function lineTitle(l) { return l.titleId ? titleById(l.titleId) : null; }
// A line's value: from its title when it is linked (more copies), else as typed
function lineVal(l, k) {
  const t = lineTitle(l);
  if (t && LINE_ROLE[k]) { const v = roleText(t, LINE_ROLE[k]); if (v) return k === 'title' ? (titleName(t) || v) : v; }
  return l[k];
}
function lineName(l) { return lineVal(l, 'title') || '(no title)'; }
function lineReceived(l) { return l.received.reduce((s, r) => s + r.qty, 0); }
function lineTotal(l) { return l.price == null ? null : Math.round(l.price * l.qty * 100) / 100; }
function sumMoney(list) { let s = 0, any = false; list.forEach(v => { if (v != null) { s += v; any = true; } }); return any ? Math.round(s * 100) / 100 : null; }
function orderLines(o) { return o.lines.map(lineById).filter(Boolean); }
function orderTotal(o) { return sumMoney(orderLines(o).map(lineTotal).concat([o.shipping, o.other])); }
// The library title a new line duplicates (title + arranger + voicing), if any
function lineOwned(l) {
  if (l.titleId || !l.title) return null;
  const k = ownKey(l.title, l.arranger, l.voicing);
  const k2 = ownKey(l.title, l.arranger, '');
  return doc.titles.find(t => ownKey(titleName(t), roleText(t, 'arranger'), roleText(t, 'voicing')) === k)
    || (l.voicing ? null : doc.titles.find(t => ownKey(titleName(t), roleText(t, 'arranger'), '') === k2)) || null;
}
function ownedText(t) {
  const s = titleStats(t);
  const loc = roleText(t, 'location');
  return `You own ${plural(s.owned, 'copy', 'copies')}${loc ? ` (${loc})` : ''}: ${s.avail} available`;
}
// Who a line is for: [{ key, label, size }]
function forOptions() {
  const out = [];
  mkGroups().forEach(g => out.push({ key: 'mk:' + g.key, label: g.name + (doc.mikastLinks.length > 1 ? ' · ' + g.linkName : ''), size: groupPeople(g.key).length }));
  doc.programs.slice().sort((a, b) => progYear(b).localeCompare(progYear(a))).forEach(p => p.choirs.forEach(c => out.push({ key: `pc:${p.id}:${c.id}`, label: `${c.name} · ${p.name}`, size: choirSize(c) })));
  doc.festivals.forEach(f => f.entries.forEach(e => { const t = festTypeOf(f, e); if (t && festHasStudents(t.kind)) out.push({ key: `fe:${f.id}:${e.id}`, label: `${festEntryLabel(f, e)} · ${f.name}`, size: e.students.length }); }));
  return out;
}
function forOf(l) { return l.forKey ? forOptions().find(x => x.key === l.forKey) || null : null; }
function spare() { return doc.orderSettings ? doc.orderSettings.spare : 10; }
function newLine(o) {
  const l = { id: uid(), titleId: '', title: '', composer: '', arranger: '', voicing: '', publisher: '', catalog: '', pepper: '', pml: '', price: null, qty: 0,
    vendor: '', vno: '', forKey: '', note: '', added: isoToday(), status: 'wish', orderId: '', received: [] };
  Object.assign(l, o || {});
  doc.wish.push(l);
  return l;
}
// More copies of an owned title
function lineForTitle(t, qty, forKey) {
  return newLine({ titleId: t.id, qty: qty || 0, forKey: forKey || '', pepper: roleText(t, 'pepper') });
}

// ── Vendors ───────────────────────────────────────────────────────────
function vendors() { return doc.orderSettings && Array.isArray(doc.orderSettings.vendors) ? doc.orderSettings.vendors : []; }
function vendorByName(name) { const k = fold(name); return vendors().find(v => fold(v.name) === k) || null; }
function lineVendor(l) { return l.vendor || DEFAULT_VENDOR; }
// The line's item # at its vendor (Pepper's is the Pepper # field)
function lineNo(l) { return isPepperName(lineVendor(l)) ? l.pepper : l.vno; }
// Its item # at an order's vendor ('' when it is not bought there)
function lineNoAt(l, vendor) { return isPepperName(vendor) ? l.pepper : fold(vendor) === fold(lineVendor(l)) ? l.vno : ''; }
function noLabel(vendor) { return isPepperName(vendor) ? 'Pepper #' : 'Item #'; }
function lineSearchParts(l) {
  return { title: lineVal(l, 'title'), credit: firstLast(lineVal(l, 'arranger') || lineVal(l, 'composer')), voicing: lineVal(l, 'voicing') };
}
// Open the vendor's page for the line: its item # there, else a search
function openVendor(v, l, useNo) {
  const url = vendorUrl(v, useNo ? lineNoAt(l, v.name) : '', lineSearchParts(l));
  if (!url) { toast(`No address for ${v.name}: Vendors… in the toolbar.`, 'err'); return; }
  ordOpen(url);
}
function ordOpen(url) { bridge.openLink(url); }

// ── The Orders view ───────────────────────────────────────────────────
const ordListEl = document.getElementById('ordList');
const ordCardEl = document.getElementById('ordCard');
const od = { view: 'wish', sel: null, show: 'open', q: {} };      // sel: { kind:'line'|'order', id }
function ordReset() { od.view = 'wish'; od.sel = null; od.show = 'open'; od.q = {}; }
function renderOrders() {
  if (od.sel && !(od.sel.kind === 'line' ? lineById(od.sel.id) : orderById(od.sel.id))) od.sel = null;
  renderOrdToolbar();
  renderOrdList();
  renderOrdCard();
  updateOrdPrintItem();
}
function updateOrdPrintItem() {
  const el = document.getElementById('miOrdPrint');
  if (el) el.hidden = mode !== 'orders';
}
function renderOrdToolbar() {
  const open = doc.wish.filter(l => l.status === 'wish');
  document.getElementById('ordCount').textContent = `${plural(open.length, 'wish-list line')}${sumMoney(open.map(lineTotal)) != null ? ' · ' + fmtMoney(sumMoney(open.map(lineTotal))) : ''} · ${plural(doc.orders.filter(o => o.status !== 'received').length, 'open order')}`;
  const sp = document.getElementById('ordSpare');
  if (sp && document.activeElement !== sp) sp.value = spare();
}
function lineRowHtml(l) {
  const sel = od.sel && od.sel.kind === 'line' && od.sel.id === l.id;
  const o = l.orderId && orderById(l.orderId);
  const rec = lineReceived(l);
  const meta = [l.qty ? `${l.qty}${rec ? ' (' + rec + ' in)' : ''}` : 'qty?', lineTotal(l) != null ? fmtMoney(lineTotal(l)) : '', l.titleId ? 'more copies' : 'new', o ? (o.po || 'order') : ''].filter(Boolean).join(' · ');
  return `<div class="t-row od-row${sel ? ' sel' : ''}" data-odsel="line:${esc(l.id)}"><span class="od-dot s-${l.status}"></span>
    <span class="t-name">${esc(lineName(l))}</span><span class="t-meta">${esc(meta)}</span></div>`;
}
function renderOrdList() {
  let html = '';
  if (od.view === 'wish') {
    const groups = [['wish', 'Wish list'], ['ordered', 'Ordered'], ['received', 'Received']];
    groups.forEach(([st, label]) => {
      if (st === 'received' && od.show === 'open') return;
      const list = doc.wish.filter(l => l.status === st).sort((a, b) => fold(lineName(a)).localeCompare(fold(lineName(b))));
      if (!list.length) return;
      const tot = sumMoney(list.map(lineTotal));
      html += `<div class="pg-year">${label} · ${list.length}${tot != null ? ' · ' + fmtMoney(tot) : ''}</div>` + list.map(lineRowHtml).join('');
    });
    const nRec = doc.wish.filter(l => l.status === 'received').length;
    if (nRec) html += `<div class="od-more"><button class="t-link" data-od-show="${od.show === 'open' ? 'all' : 'open'}">${od.show === 'open' ? `Show received (${nRec})` : 'Hide received'}</button></div>`;
    ordListEl.innerHTML = html || '<div class="f-hint" style="padding:14px">Nothing on the wish list: <b>+ Item</b>, or <b>Order More…</b> on a title card.</div>';
  } else {
    const st = { draft: 'Draft', ordered: 'Ordered', partial: 'Partly received', received: 'Received' };
    const list = doc.orders.slice().sort((a, b) => (a.status === 'received') - (b.status === 'received') || (b.date || '9').localeCompare(a.date || '9'));
    html = list.map(o => {
      const sel = od.sel && od.sel.kind === 'order' && od.sel.id === o.id;
      return `<div class="t-row od-row${sel ? ' sel' : ''}" data-odsel="order:${esc(o.id)}"><span class="od-dot s-${o.status === 'draft' ? 'wish' : o.status === 'received' ? 'received' : 'ordered'}"></span>
        <span class="t-name">${esc(o.po ? 'PO ' + o.po : o.vendor)}</span><span class="t-meta">${esc([o.po ? o.vendor : '', o.date ? fmtDate(o.date) : '', st[o.status], plural(o.lines.length, 'line'), orderTotal(o) != null ? fmtMoney(orderTotal(o)) : ''].filter(Boolean).join(' · '))}</span></div>`;
    }).join('');
    ordListEl.innerHTML = html || '<div class="f-hint" style="padding:14px">No orders yet: <b>+ Order</b>, then add wish-list lines to it.</div>';
  }
  document.querySelectorAll('#ordViewSeg [data-odview]').forEach(b => b.classList.toggle('on', b.dataset.odview === od.view));
}
ordListEl.addEventListener('click', e => {
  const sh = e.target.closest('[data-od-show]');
  if (sh) { od.show = sh.dataset.odShow; renderOrdList(); return; }
  const row = e.target.closest('[data-odsel]');
  if (!row) return;
  const [kind, id] = row.dataset.odsel.split(':');
  od.sel = { kind, id };
  renderOrders();
});
document.getElementById('ordViewSeg').addEventListener('click', e => {
  const b = e.target.closest('[data-odview]');
  if (!b) return;
  od.view = b.dataset.odview;
  if (od.sel && (od.sel.kind === 'order') !== (od.view === 'orders')) od.sel = null;
  renderOrders();
});
document.getElementById('btnAddItem').addEventListener('click', () => addItemCmd());
document.getElementById('btnAddOrder').addEventListener('click', () => addOrderCmd());
document.getElementById('ordSpare').addEventListener('change', e => {
  const n = Math.max(0, Math.min(100, Math.floor(Number(e.target.value)) || 0));
  doc.orderSettings.spare = n;
  e.target.value = n;
  markDirty();
  renderOrdCard();
});
function addItemCmd(o) {
  if (mode !== 'orders') setMode('orders');
  const l = newLine(o);
  od.view = 'wish'; od.sel = { kind: 'line', id: l.id };
  markDirty();
  renderOrders();
  const n = ordCardEl.querySelector('[data-ol="title"]');
  if (n && !l.titleId) n.focus({ preventScroll: true });
  return l;
}
function addOrderCmd() {
  if (mode !== 'orders') setMode('orders');
  const o = { id: uid(), po: '', vendor: DEFAULT_VENDOR, date: '', status: 'draft', shipping: null, other: null, notes: '', lines: [] };
  doc.orders.push(o);
  od.view = 'orders'; od.sel = { kind: 'order', id: o.id };
  markDirty();
  renderOrders();
  return o;
}

// ── The card ──────────────────────────────────────────────────────────
function renderOrdCard() {
  const s = od.sel;
  if (!s) {
    ordCardEl.innerHTML = `<div class="card-empty"><div>${od.view === 'wish' ? 'The wish list: music to buy, new titles or more copies.<br><br><b>+ Item</b> adds a line; on a title card, <b>Order More…</b>.' : 'An order: wish-list lines sent to a vendor with a PO number.<br><br><b>+ Order</b> starts one.'}</div></div>`;
    ordCardEl.dataset.k = '';
    return;
  }
  ordCardEl.dataset.k = s.kind + ':' + s.id;
  if (s.kind === 'line') ordCardEl.innerHTML = lineCardHtml(lineById(s.id));
  else ordCardEl.innerHTML = orderCardHtml(orderById(s.id));
}
function lineCardHtml(l) {
  const t = lineTitle(l);
  const o = l.orderId && orderById(l.orderId);
  const locked = l.status !== 'wish';
  const dis = locked ? ' disabled' : '';
  const dup = lineOwned(l);
  const fr = forOf(l);
  const sug = fr ? suggestedQty(fr.size, spare()) : 0;
  const drafts = doc.orders.filter(x => x.status === 'draft');
  const inp = (k, label, ph) => `<div class="f-row"><span class="mi-label">${label}</span><input class="mi-input" data-ol="${k}" value="${esc(l[k])}" placeholder="${esc(ph || '')}" spellcheck="false"${dis}></div>`;
  const rec = lineReceived(l);
  const qPml = od.q.pml || '';
  return `
    <div class="card-head"><div class="card-head-text">
      <div class="card-name">${esc(lineName(l))}</div>
      <div class="card-role">${l.status === 'wish' ? 'Wish list' : l.status === 'ordered' ? `Ordered${rec ? `: ${rec} of ${l.qty} in` : ''}` : 'Received'}${o ? ` · ${esc(o.po ? 'PO ' + o.po : o.vendor)}` : ''} · ${t ? 'more copies of a title you own' : 'a new title'}</div></div></div>
    ${t ? `<div class="f-row"><span class="mi-label">Title</span><div class="f-val"><span class="f-static">${esc(titleName(t) || '(untitled)')}</span> <button class="t-link" data-oa="showtitle">show in the Library</button></div></div>
      <div class="f-row"><span class="mi-label">Owned</span><div class="f-static od-own">${esc(ownedText(t))}</div></div>
      <div class="f-row"><span class="mi-label">Credits</span><div class="f-static">${esc([cardSub(t), roleText(t, 'voicing'), roleText(t, 'publisher')].filter(Boolean).join(' · ') || '—')}</div></div>`
    : `${inp('title', 'Title', 'Title')}
      ${dup ? `<div class="od-dup"><b>${esc(ownedText(dup))}.</b> <button class="t-link" data-oa="linkdup">Make this a line for more copies of it</button></div>` : ''}
      ${inp('composer', 'Composer')}${inp('arranger', 'Arranger')}${inp('voicing', 'Voicing', 'SATB, SSA…')}${inp('publisher', 'Publisher')}${inp('catalog', 'Catalog #')}${inp('pml', 'Prescribed list', 'PML #')}
      ${!locked && typeof pmlIdx === 'function' && pmlIdx() ? `<div class="f-row top"><span class="mi-label">From the PML</span><div><input class="mi-input" data-oq="pml" value="${esc(qPml)}" placeholder="Fill from the PML list: type a title or composer" spellcheck="false" autocomplete="off"><div class="pi-results" id="odPmlRes">${odPmlResultsHtml()}</div></div></div>` : ''}`}
    ${buyRowHtml(l, dis)}
    <div class="f-row"><span class="mi-label">For</span><div class="f-val"><select class="mi-select" data-ol="forKey"${dis}><option value="">—</option>${forOptions().map(x => `<option value="${esc(x.key)}"${x.key === l.forKey ? ' selected' : ''}>${esc(x.label)}${x.size ? ' (' + x.size + ')' : ''}</option>`).join('')}${l.forKey && !fr ? `<option value="${esc(l.forKey)}" selected>(not found)</option>` : ''}</select>
      ${sug ? `<span class="f-hint inline">suggested ${sug} (${fr.size} + ${spare()}%) ${locked || l.qty === sug ? '' : `<button class="t-link" data-oa="usesug">Use ${sug}</button>`}</span>` : ''}</div></div>
    <div class="f-row"><span class="mi-label">Quantity</span><input class="mi-input num-in" data-ol="qty" value="${l.qty || ''}" placeholder="0"${dis}></div>
    <div class="f-row"><span class="mi-label">Price each</span><div class="f-val"><input class="mi-input num-in" data-ol="price" value="${l.price == null ? '' : l.price.toFixed(2)}" placeholder="$0.00"${dis}><span class="f-hint inline">${lineTotal(l) != null ? 'line total ' + fmtMoney(lineTotal(l)) : ''}</span></div></div>
    <div class="f-row top"><span class="mi-label">Note</span><textarea class="mi-input" data-ol="note" rows="2">${esc(l.note)}</textarea></div>
    ${l.received.length ? `<div class="f-row top"><span class="mi-label">Received</span><div class="f-static">${l.received.map(r => `${fmtDate(r.d)}: ${r.qty}`).join('<br>')}</div></div>` : ''}
    <div class="sec">
      <div class="sec-head"><span class="sec-title">Order</span><span class="sec-count">${o ? esc((o.po ? 'PO ' + o.po + ' · ' : '') + o.vendor) : 'not on an order'}</span></div>
      <div class="sec-btns">${o ? `<button class="mi-btn sm-btn" data-oa="goorder">Open the Order</button>${o.status === 'draft' ? '<button class="mi-btn sm-btn" data-oa="unorder">Take Off the Order</button>' : ''}`
        : `<select class="mi-select" data-oa-to="1"><option value="">Add to an order…</option>${drafts.map(x => `<option value="${esc(x.id)}">${esc(x.po ? 'PO ' + x.po : x.vendor)} · ${plural(x.lines.length, 'line')}</option>`).join('')}<option value="new">New order…</option></select>`}</div>
    </div>
    <div class="card-foot"><button class="mi-btn" data-oa="dupline">Duplicate</button><button class="mi-btn mi-btn-stop" data-oa="delline"${l.status === 'wish' ? '' : ' disabled title="On an order: take it off the order first"'}>Delete Line</button></div>`;
}
function buyRowHtml(l, dis) {
  const vn = lineVendor(l), v = vendorByName(vn), pep = isPepperName(vn);
  const no = lineNo(l);
  const others = vendors().filter(x => x !== v);
  const names = vendors().map(x => x.name);
  const tip = !v ? 'Not on the Vendors list: Vendors… in the toolbar adds it' : no && v.item ? `The page for item ${no} on ${v.name}’s site` : `A search on ${v.name}’s site for ${v.words === 'title' ? 'the title' : v.words === 'voicing' ? 'the title, the arranger (or composer) and the voicing' : 'the title and the arranger (or composer)'}`;
  return `<div class="f-row"><span class="mi-label">Buy from</span><div class="f-val od-buy">
      <select class="mi-select" data-ol="vendor"${dis}>${names.map(n => `<option value="${esc(n)}"${fold(n) === fold(vn) ? ' selected' : ''}>${esc(n)}</option>`).join('')}${names.some(n => fold(n) === fold(vn)) ? '' : `<option value="${esc(vn)}" selected>${esc(vn)}</option>`}</select>
      <input class="mi-input num-in" data-ol="${pep ? 'pepper' : 'vno'}" value="${esc(no)}" placeholder="${pep ? 'Pepper #' : 'Item #'}" title="${esc(vn)} item #" spellcheck="false"${dis}></div></div>
    <div class="f-row"><span class="mi-label">Search</span><div class="f-val od-buy">
      <button class="mi-btn sm-btn" data-oa="vsearch"${v ? '' : ' disabled'} title="${esc(tip)}">Search ${esc(v ? v.name : vn)}</button>
      ${others.length ? `<select class="mi-select od-site" data-oa-site="1"><option value="">Search another site…</option>${others.map(x => `<option value="${esc(x.name)}">${esc(x.name)}${lineNoAt(l, x.name) && x.item ? ' (item ' + esc(lineNoAt(l, x.name)) + ')' : ''}</option>`).join('')}</select>` : ''}</div></div>`;
}
function odPmlResultsHtml() {
  const q = od.q.pml || '';
  if (!q.trim()) return '';
  const list = pmlSearch(q, '', 8);
  if (!list.length) return `<div class="f-hint">Nothing on the PML (that isn’t in the library) matches “${esc(q)}”.</div>`;
  return list.map(p => `<button class="co-res" data-od-pml="${esc(p.no)}"><span class="co-name">${esc(p.title)}</span>
    <span class="co-meta">${esc([firstLast(p.composer), p.arranger ? 'arr. ' + firstLast(p.arranger) : '', '#' + p.no, p.events.join(', ')].filter(Boolean).join(' · '))}${p.oop ? ' · <span class="warn">Out of Print</span>' : ''}</span></button>`).join('');
}
function orderCardHtml(o) {
  const draft = o.status === 'draft';
  const dis = draft ? '' : ' disabled';
  const lines = orderLines(o);
  const free = doc.wish.filter(l => l.status === 'wish' && !l.orderId);
  const total = orderTotal(o);
  const st = { draft: 'Draft', ordered: 'Ordered', partial: 'Partly received', received: 'Received' }[o.status];
  return `
    <div class="card-head pg-head"><div class="card-head-text">
      <div class="card-name">${esc(o.po ? 'PO ' + o.po : 'Order')} · ${esc(o.vendor)}</div>
      <div class="card-role">${st}${o.date ? ' · ordered ' + fmtDate(o.date) : ''} · ${plural(lines.length, 'line')}${total != null ? ' · ' + fmtMoney(total) : ''}</div></div>
      <div class="pg-status">${draft ? `<button class="mi-btn mi-btn-go sm-btn" data-oa="ordered"${lines.length ? '' : ' disabled'}>Mark Ordered</button>`
        : `${o.status !== 'received' ? '<button class="mi-btn mi-btn-go sm-btn" data-oa="receive">Receive…</button>' : ''}${o.status === 'ordered' ? '<button class="mi-btn sm-btn" data-oa="draft" title="Back to a draft: lines can be changed again">Back to Draft</button>' : ''}`}</div></div>
    <div class="f-row"><span class="mi-label">PO #</span><input class="mi-input" data-oo="po" value="${esc(o.po)}" spellcheck="false"></div>
    <div class="f-row"><span class="mi-label">Vendor</span><input class="mi-input" data-oo="vendor" value="${esc(o.vendor)}" list="odVendorList" spellcheck="false"><datalist id="odVendorList">${vendors().map(v => `<option value="${esc(v.name)}">`).join('')}</datalist></div>
    <div class="f-row"><span class="mi-label">Ordered</span><input class="mi-input date-in" type="date" data-oo="date" value="${esc(o.date)}"></div>
    <div class="sec">
      <div class="sec-head"><span class="sec-title">Lines</span><span class="sec-count">${plural(lines.length, 'line')}</span></div>
      <div class="od-lines">
        <div class="od-l od-lh"><span>Title</span><span>${noLabel(o.vendor)}</span><span>Qty</span><span>Each</span><span>Total</span><span>In</span><span></span></div>
        ${lines.map(l => `<div class="od-l"><button class="t-link od-ln" data-od-goline="${esc(l.id)}">${esc(lineName(l))}</button><span>${esc(lineNoAt(l, o.vendor))}</span><span>${l.qty || '—'}</span><span>${l.price == null ? '—' : fmtMoney(l.price)}</span><span>${lineTotal(l) == null ? '—' : fmtMoney(lineTotal(l))}</span><span>${lineReceived(l) || ''}</span>
          ${draft ? `<button class="mi-btn sm-btn x-btn" data-oa="rmline" data-l="${esc(l.id)}" title="Take it off this order (it stays on the wish list)">✕</button>` : '<span></span>'}</div>`).join('') || '<div class="f-hint">No lines yet.</div>'}
      </div>
      ${draft ? `<div class="sec-btns"><select class="mi-select" data-oa-add="1"><option value="">+ A wish-list line…</option>${free.length > 1 ? `<option value="*">Every wish-list line (${free.length})</option>` : ''}${free.map(l => `<option value="${esc(l.id)}">${esc(lineName(l))}${l.qty ? ' · ' + l.qty : ''}</option>`).join('')}</select></div>` : ''}
      ${lines.some(l => !l.qty) ? '<div class="f-hint warn">A line has no quantity.</div>' : ''}
    </div>
    <div class="f-row"><span class="mi-label">Shipping</span><input class="mi-input num-in" data-oo="shipping" value="${o.shipping == null ? '' : o.shipping.toFixed(2)}" placeholder="$0.00"></div>
    <div class="f-row"><span class="mi-label">Other</span><div class="f-val"><input class="mi-input num-in" data-oo="other" value="${o.other == null ? '' : o.other.toFixed(2)}" placeholder="$0.00"><span class="f-hint inline">tax, fees, a discount is typed in the line prices</span></div></div>
    <div class="f-row"><span class="mi-label">Total</span><div class="f-static od-total">${total == null ? '—' : fmtMoney(total)}</div></div>
    <div class="f-row top"><span class="mi-label">Notes</span><textarea class="mi-input" data-oo="notes" rows="2">${esc(o.notes)}</textarea></div>
    <div class="f-hint">The order as a page or a CSV (${noLabel(o.vendor)} and Qty first, for the vendor’s cart): File ▸ Print Order… (Ctrl+P).${lines.some(l => fold(lineVendor(l)) !== fold(o.vendor)) ? ` <span class="warn">A line is marked to buy from another vendor.</span>` : ''}</div>
    <div class="card-foot"><span></span><button class="mi-btn mi-btn-stop" data-oa="delorder"${o.status === 'draft' || o.status === 'ordered' ? '' : ' disabled title="Music was received on it"'}>Delete Order</button></div>`;
}

// ── Changes ───────────────────────────────────────────────────────────
function curLine() { const k = ordCardEl.dataset.k || ''; return k.startsWith('line:') ? lineById(k.slice(5)) : null; }
function curOrder() { const k = ordCardEl.dataset.k || ''; return k.startsWith('order:') ? orderById(k.slice(6)) : null; }
function ordChanged(redraw) {
  markDirty();
  renderOrdToolbar();
  renderOrdList();
  if (redraw) {
    // Redraw after the click or Tab that caused it has moved the focus, then put it back
    setTimeout(() => {
      const a = document.activeElement;
      const attrs = ['data-ol', 'data-oo', 'data-oq'];
      const key = a && ordCardEl.contains(a) ? attrs.map(k => a.getAttribute(k)) : null;
      const top = ordCardEl.scrollTop;
      renderOrdCard();
      ordCardEl.scrollTop = top;
      if (!key || !key.some(Boolean)) return;
      const el = [...ordCardEl.querySelectorAll('input, textarea, select')].find(x => attrs.every((k, i) => x.getAttribute(k) === key[i]));
      if (el) el.focus({ preventScroll: true });
    }, 0);
  }
}
ordCardEl.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.oq === 'pml') { od.q.pml = el.value; const r = document.getElementById('odPmlRes'); if (r) r.innerHTML = odPmlResultsHtml(); return; }
  const l = curLine(), o = curOrder();
  if (l && el.dataset.ol && (LINE_FIELDS.includes(el.dataset.ol) || el.dataset.ol === 'note' || el.dataset.ol === 'vno')) { l[el.dataset.ol] = el.value; markDirty(); return; }
  if (o && el.dataset.oo && ['po', 'vendor', 'notes'].includes(el.dataset.oo)) { o[el.dataset.oo] = el.value; markDirty(); }
});
ordCardEl.addEventListener('change', async e => {
  const el = e.target;
  const l = curLine(), o = curOrder();
  if (l && el.dataset.ol) {
    const k = el.dataset.ol;
    if (k === 'qty') { const n = Math.floor(Number(el.value)); if (el.value.trim() && !(n >= 0)) { toast('Type a number of copies.', 'err'); el.value = l.qty || ''; return; } l.qty = n || 0; }
    else if (k === 'price') { const m = parseMoney(el.value); if (el.value.trim() && m == null) { toast('Type a price: 2.95', 'err'); el.value = l.price == null ? '' : l.price.toFixed(2); return; } l.price = m; }
    else if (k === 'forKey') { l.forKey = el.value; const fr = forOf(l); if (fr && !l.qty) l.qty = suggestedQty(fr.size, spare()); }
    else if (k === 'note') l.note = el.value;
    else if (k === 'vendor') l.vendor = fold(el.value) === fold(DEFAULT_VENDOR) ? '' : el.value;
    else l[k] = el.value.trim();
    ordChanged(true);
    return;
  }
  if (l && el.dataset.oaSite) {
    const v = vendorByName(el.value); el.value = '';
    if (v) openVendor(v, l, true);
    return;
  }
  if (l && el.dataset.oaTo) {
    const v = el.value; el.value = '';
    if (!v) return;
    const ord = v === 'new' ? addOrderSilently(lineVendor(l)) : orderById(v);
    if (!ord) return;
    ord.lines.push(l.id); l.orderId = ord.id;
    ordChanged(true);
    toast(`Added to ${ord.po ? 'PO ' + ord.po : 'the ' + ord.vendor + ' order'}.`, 'ok');
    return;
  }
  if (o && el.dataset.oo) {
    const k = el.dataset.oo;
    if (k === 'shipping' || k === 'other') { const m = parseMoney(el.value); if (el.value.trim() && m == null) { toast('Type an amount: 12.50', 'err'); el.value = o[k] == null ? '' : o[k].toFixed(2); return; } o[k] = m; }
    else if (k === 'date') o.date = /^\d{4}-\d{2}-\d{2}$/.test(el.value) ? el.value : '';
    else if (k === 'notes') o.notes = el.value;
    else o[k] = el.value.trim() || (k === 'vendor' ? DEFAULT_VENDOR : '');
    o.lines.forEach(id => { const x = lineById(id); if (x && x.status === 'received') syncPurchases(x); });
    ordChanged(true);
    return;
  }
  if (o && el.dataset.oaAdd) {
    const v = el.value; el.value = '';
    const ids = v === '*' ? doc.wish.filter(x => x.status === 'wish' && !x.orderId).map(x => x.id) : v ? [v] : [];
    ids.forEach(id => { const x = lineById(id); if (x && !x.orderId) { o.lines.push(id); x.orderId = o.id; } });
    if (ids.length) ordChanged(true);
  }
});
function addOrderSilently(vendor) {
  const o = { id: uid(), po: '', vendor: vendor || DEFAULT_VENDOR, date: '', status: 'draft', shipping: null, other: null, notes: '', lines: [] };
  doc.orders.push(o);
  return o;
}
ordCardEl.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') {
    e.preventDefault();
    if (e.target.dataset.oq === 'pml') { const b = ordCardEl.querySelector('[data-od-pml]'); if (b) b.click(); return; }
    e.target.blur();
  }
});
ordCardEl.addEventListener('click', async e => {
  const gl = e.target.closest('[data-od-goline]');
  if (gl) { od.view = 'wish'; od.sel = { kind: 'line', id: gl.dataset.odGoline }; od.show = 'all'; renderOrders(); return; }
  const pm = e.target.closest('[data-od-pml]');
  if (pm) {
    const l = curLine(), p = pmlIdx() && pmlIdx().byNo.get(pm.dataset.odPml);
    if (!l || !p) return;
    Object.assign(l, { title: p.title, composer: firstLast(p.composer), arranger: firstLast(p.arranger), voicing: p.voicing || l.voicing, pml: p.no });
    od.q.pml = '';
    ordChanged(true);
    return;
  }
  const b = e.target.closest('button[data-oa]');
  if (!b || b.disabled) return;
  const a = b.dataset.oa;
  const l = curLine(), o = curOrder();
  if (a === 'showtitle' && l) { const t = lineTitle(l); if (t) showTitle(t); }
  else if (a === 'linkdup' && l) {
    const t = lineOwned(l);
    if (!t) return;
    l.titleId = t.id;
    if (!l.pepper) l.pepper = roleText(t, 'pepper');
    ordChanged(true);
  } else if (a === 'vsearch' && l) { const v = vendorByName(lineVendor(l)); if (v) openVendor(v, l, true); }
  else if (a === 'usesug' && l) { const fr = forOf(l); if (fr) { l.qty = suggestedQty(fr.size, spare()); ordChanged(true); } }
  else if (a === 'goorder' && l && l.orderId) { od.view = 'orders'; od.sel = { kind: 'order', id: l.orderId }; renderOrders(); }
  else if (a === 'unorder' && l) { const ord = orderById(l.orderId); if (ord && ord.status === 'draft') { ord.lines = ord.lines.filter(x => x !== l.id); l.orderId = ''; ordChanged(true); } }
  else if (a === 'dupline' && l) {
    const c = newLine(Object.assign(JSON.parse(JSON.stringify(l)), { id: uid(), status: 'wish', orderId: '', received: [], added: isoToday() }));
    od.view = 'wish'; od.sel = { kind: 'line', id: c.id };
    markDirty(); renderOrders();
  } else if (a === 'delline' && l && l.status === 'wish') {
    const ok = await ask(`Delete “${lineName(l)}” from the wish list?`, l.orderId ? 'It comes off its draft order too.' : '', [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
    if (!ok) return;
    doc.orders.forEach(x => { x.lines = x.lines.filter(id => id !== l.id); });     // off a draft order too
    doc.wish = doc.wish.filter(x => x !== l);
    od.sel = null; markDirty(); renderOrders();
  } else if (a === 'rmline' && o) {
    const x = lineById(b.dataset.l);
    o.lines = o.lines.filter(id => id !== b.dataset.l);
    if (x) x.orderId = '';
    ordChanged(true);
  } else if (a === 'ordered' && o) {
    const lines = orderLines(o);
    const noQty = lines.filter(x => !x.qty).length;
    const ok = await ask(`Mark ${o.po ? 'PO ' + o.po : 'this order'} ordered?`, `${plural(lines.length, 'line')} move to Ordered${o.date ? '' : ', dated today'}.${noQty ? ` ${plural(noQty, 'line has', 'lines have')} no quantity.` : ''}`,
      [{ label: 'Cancel', value: false }, { label: 'Mark Ordered', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
    if (!o.date) o.date = isoToday();
    o.status = 'ordered';
    lines.forEach(x => { x.status = 'ordered'; });
    ordChanged(true);
  } else if (a === 'draft' && o) {
    o.status = 'draft';
    orderLines(o).forEach(x => { x.status = 'wish'; });
    ordChanged(true);
  } else if (a === 'receive' && o) openReceive(o);
  else if (a === 'delorder' && o) {
    const ok = await ask(`Delete ${o.po ? 'PO ' + o.po : 'this order'}?`, `Its ${plural(o.lines.length, 'line')} go back on the wish list.`,
      [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
    if (!ok) return;
    orderLines(o).forEach(x => { x.orderId = ''; x.status = 'wish'; });
    doc.orders = doc.orders.filter(x => x !== o);
    od.sel = null; markDirty(); renderOrders();
  }
});

// ── Receiving ─────────────────────────────────────────────────────────
function openReceive(o) {
  const open = orderLines(o).filter(l => l.status !== 'received');
  cpd = { kind: 'orec', orderId: o.id, date: isoToday(), n: Object.fromEntries(open.map(l => [l.id, Math.max(0, l.qty - lineReceived(l))])) };
  showCp();
}
function receiveHtml() {
  const o = orderById(cpd.orderId);
  if (!o) return '';
  const open = orderLines(o).filter(l => l.status !== 'received');
  const total = Object.values(cpd.n).reduce((s, v) => s + (Number(v) || 0), 0);
  return `
    <div class="modal-title">Receive: ${esc(o.po ? 'PO ' + o.po : 'the ' + o.vendor + ' order')}</div>
    <div class="modal-sub">How many copies arrived of each line. They go into the library: a new title is made, or the copies are added to the title owned (numbered copies continue the numbers).</div>
    <div class="ho-top"><label class="tb-field"><span class="mi-label">Received</span><input class="mi-input date-in" type="date" id="recDate" value="${esc(cpd.date)}"></label></div>
    <div class="ci-list mi-scroll">${open.map(l => {
      const t = lineTitle(l);
      const left = Math.max(0, l.qty - lineReceived(l));
      return `<div class="ci-row od-rec"><span class="ci-who">${esc(lineName(l))}</span><span class="ci-due">${t ? 'add to the title owned' : 'a new title'} · ${lineReceived(l) ? lineReceived(l) + ' in, ' : ''}${left} to come</span>
        <input class="mi-input num-in" data-rec="${esc(l.id)}" value="${esc(String(cpd.n[l.id] == null ? '' : cpd.n[l.id]))}"></div>`;
    }).join('') || '<div class="f-hint">Everything on this order is in.</div>'}</div>
    <div class="im-note">${plural(total, 'copy', 'copies')} to receive.</div>
    <div class="modal-btns"><button class="mi-btn" data-reco="cancel">Cancel</button><button class="mi-btn mi-btn-go" data-reco="go" style="padding:9px 18px"${total ? '' : ' disabled'}>Receive ${total || ''}</button></div>`;
}
cpBody.addEventListener('input', e => {
  if (!cpd || cpd.kind !== 'orec') return;
  if (e.target.dataset.rec) { cpd.n[e.target.dataset.rec] = Math.max(0, Math.floor(Number(e.target.value)) || 0); const btn = cpBody.querySelector('[data-reco="go"]'); const total = Object.values(cpd.n).reduce((s, v) => s + v, 0); if (btn) { btn.disabled = !total; btn.textContent = 'Receive ' + (total || ''); } const nt = cpBody.querySelector('.im-note'); if (nt) nt.textContent = plural(total, 'copy', 'copies') + ' to receive.'; }
  else if (e.target.id === 'recDate') cpd.date = /^\d{4}-\d{2}-\d{2}$/.test(e.target.value) ? e.target.value : isoToday();
});
cpBody.addEventListener('click', async e => {
  if (!cpd || cpd.kind !== 'orec') return;
  const b = e.target.closest('[data-reco]');
  if (!b || b.disabled) return;
  if (b.dataset.reco === 'cancel') { closeCp(); return; }
  const o = orderById(cpd.orderId);
  if (!o) { closeCp(); return; }
  const date = cpd.date, amounts = Object.assign({}, cpd.n);
  closeCp();
  let made = 0, added = 0, n = 0;
  for (const l of orderLines(o)) {
    const q = amounts[l.id] || 0;
    if (!q || l.status === 'received') continue;
    const r = await receiveLine(l, o, q, date);
    if (r === 'new') made++; else added++;
    n += q;
  }
  const lines = orderLines(o);
  o.status = lines.every(l => l.status === 'received') ? 'received' : lines.some(l => lineReceived(l)) ? 'partial' : 'ordered';
  loansChanged();
  if (typeof searchCache !== 'undefined') searchCache.clear();
  markDirty();
  resortList();
  renderLibrary();
  renderOrders();
  toast(`Received ${plural(n, 'copy', 'copies')}${made ? `: ${plural(made, 'new title')}` : ''}${added ? `${made ? ',' : ':'} copies added to ${plural(added, 'title')}` : ''}.`, 'ok');
});
// ── The Vendors window: names, item-page and search addresses ────────
const VENDOR_WORDS_LABEL = { title: 'the title alone', credit: 'title + arranger (or composer)', voicing: 'title + arranger + voicing' };
function openVendors() {
  cpd = { kind: 'vend', list: vendors().map(v => Object.assign({ orig: v.name }, v)), err: '' };
  showCp();
}
document.getElementById('btnVendors').addEventListener('click', openVendors);
// A starter is on the list when a vendor has its name or its site (a renamed one)
function starterMissing(list) {
  const site = v => vendorHome(v.search || v.item);
  return vendorStarters().filter(st => !list.some(v => fold(v.name) === fold(st.name) || (site(v) && site(v) === site(st))));
}
function vendorsHtml() {
  const list = cpd.list;
  const missing = starterMissing(list);
  return `
    <div class="modal-title">Vendors</div>
    <div class="modal-sub">Where music is bought, and how to search each site. In an address, <b>{n}</b> is the line’s item # (the item’s page) and <b>{q}</b> is the search words. Search opens the item’s page when the line has an item # for that vendor, else a search.</div>
    <div class="vd-list mi-scroll">${list.map((v, i) => `<div class="vd-row">
      <div class="vd-top"><input class="mi-input vd-name" data-vf="name" data-i="${i}" value="${esc(v.name)}" placeholder="Vendor name" spellcheck="false">
        <select class="mi-select" data-vf="words" data-i="${i}" title="What a search looks for">${VENDOR_WORDS.map(w => `<option value="${w}"${v.words === w ? ' selected' : ''}>Search ${VENDOR_WORDS_LABEL[w]}</option>`).join('')}</select>
        <button class="mi-btn sm-btn" data-vo="try" data-i="${i}" title="Open a search for “Ave Maria” on this site">Try</button>
        <button class="mi-btn sm-btn" data-vo="up" data-i="${i}" title="Move up"${i ? '' : ' disabled'}>↑</button>
        <button class="mi-btn sm-btn x-btn" data-vo="rm" data-i="${i}" title="Remove it from the list">✕</button></div>
      <div class="vd-addr"><span class="mi-label">Item page</span><input class="mi-input" data-vf="item" data-i="${i}" value="${esc(v.item)}" placeholder="https://…{n}…  (optional)" spellcheck="false"></div>
      <div class="vd-addr"><span class="mi-label">Search</span><input class="mi-input" data-vf="search" data-i="${i}" value="${esc(v.search)}" placeholder="https://…{q}…" spellcheck="false"></div>
    </div>`).join('') || '<div class="f-hint">No vendors.</div>'}</div>
    <div class="sec-btns"><button class="mi-btn sm-btn" data-vo="add">+ Vendor</button>${missing.length ? `<button class="mi-btn sm-btn" data-vo="starters" title="${esc(missing.map(v => v.name).join(', '))}">Add Back the Starters (${missing.length})</button>` : ''}</div>
    <div class="im-note${cpd.err ? ' warn' : ''}" id="vdErr">${esc(cpd.err || 'A new vendor’s search address: search its site for anything, then copy the address from the browser and put {q} where your words are.')}</div>
    <div class="modal-btns"><button class="mi-btn" data-vo="cancel">Cancel</button><button class="mi-btn mi-btn-go" data-vo="save" style="padding:9px 18px">Save</button></div>`;
}
function vendorsProblem(list) {
  const seen = new Set();
  for (const v of list) {
    const n = v.name.trim();
    if (!n) return 'A vendor has no name.';
    if (seen.has(fold(n))) return `Two vendors are named ${n}.`;
    seen.add(fold(n));
    if (v.item.trim() && (!vendorAddrOk(v.item) || !v.item.includes('{n}'))) return `${n}: the item page address starts with https:// and has {n} in it.`;
    if (v.search.trim() && (!vendorAddrOk(v.search) || !v.search.includes('{q}'))) return `${n}: the search address starts with https:// and has {q} in it.`;
    if (!v.search.trim() && !v.item.trim()) return `${n}: type a search address.`;
  }
  return '';
}
cpBody.addEventListener('input', e => {
  if (!cpd || cpd.kind !== 'vend' || e.target.dataset.vf == null) return;
  const v = cpd.list[Number(e.target.dataset.i)];
  if (v) v[e.target.dataset.vf] = e.target.value;
});
cpBody.addEventListener('click', e => {
  if (!cpd || cpd.kind !== 'vend') return;
  const b = e.target.closest('[data-vo]');
  if (!b || b.disabled) return;
  const a = b.dataset.vo, i = Number(b.dataset.i), list = cpd.list;
  if (a === 'cancel') { closeCp(); return; }
  if (a === 'try') {
    const v = list[i];
    const url = v && vendorAddrOk(v.search) && v.search.includes('{q}') ? vendorUrl({ search: v.search.trim(), words: 'title' }, '', { title: 'Ave Maria' }) : '';
    if (url) ordOpen(url); else { cpd.err = `${(v && v.name) || 'That vendor'}: the search address starts with https:// and has {q} in it.`; renderCp(); }
    return;
  }
  if (a === 'up' && i > 0) list.splice(i - 1, 0, list.splice(i, 1)[0]);
  else if (a === 'rm') list.splice(i, 1);
  else if (a === 'add') list.push({ orig: '', name: '', item: '', search: '', words: 'credit' });
  else if (a === 'starters') starterMissing(list).forEach(st => list.push(Object.assign({ orig: '' }, st)));
  else if (a === 'save') {
    list.forEach(v => { ['name', 'item', 'search'].forEach(k => { v[k] = str(v[k]).trim(); }); });
    const bad = vendorsProblem(list);
    if (bad) { cpd.err = bad; renderCp(); return; }
    // A renamed vendor: the wish-list lines and draft orders there follow it
    list.forEach(v => {
      if (!v.orig || fold(v.orig) === fold(v.name)) return;
      doc.wish.forEach(l => { if (l.status === 'wish' && fold(lineVendor(l)) === fold(v.orig)) l.vendor = fold(v.name) === fold(DEFAULT_VENDOR) ? '' : v.name; });
      doc.orders.forEach(o => { if (o.status === 'draft' && fold(o.vendor) === fold(v.orig)) o.vendor = v.name; });
    });
    doc.orderSettings.vendors = normalizeVendors(list.map(v => ({ name: v.name, item: v.item, search: v.search, words: v.words })));
    closeCp();
    markDirty();
    renderOrdCard();
    toast(`${plural(doc.orderSettings.vendors.length, 'vendor')}.`, 'ok');
    return;
  } else return;
  cpd.err = '';
  renderCp();
  if (a === 'add') { const n = cpBody.querySelectorAll('.vd-name'); if (n.length) n[n.length - 1].focus(); }
});
cpBody.addEventListener('change', e => {
  if (!cpd || cpd.kind !== 'vend' || e.target.dataset.vf !== 'words') return;
  const v = cpd.list[Number(e.target.dataset.i)];
  if (v) v.words = e.target.value;
});

// Copies into the library; returns 'new' (a title made) or 'added'
async function receiveLine(l, o, q, date) {
  let t = lineTitle(l), kind = 'added';
  const set = (role, v) => { const f = fieldByRole(role); if (f && str(v).trim()) { const x = coerceValue(f.type, v); if (!isBlank(x)) t.v[f.id] = x; } };
  if (!t) {
    t = { id: uid(), added: new Date().toISOString(), v: {}, files: [], links: [], tid: '', tidPrinted: false, copies: [], purchases: [] };
    LINE_FIELDS.forEach(k => set(LINE_ROLE[k], l[k]));
    set('copyMode', 'Numbered');
    set('copies', String(q));
    set('purchased', date);                          // Purchase Year / date (Mike, 2026-12-17)
    doc.titles.push(t);
    await copiesNewTitle(t);
    l.titleId = t.id;
    kind = 'new';
  } else {
    setOwned(t, (ownedOf(t) || 0) + q);
    await syncCopies(t, false);
    if (l.pepper && !roleText(t, 'pepper')) set('pepper', l.pepper);
    const pf = fieldByRole('purchased');
    if (pf && isBlank(t.v[pf.id])) set('purchased', date);
  }
  l.received.push({ d: date, qty: q });
  if (lineReceived(l) >= l.qty) l.status = 'received';
  syncPurchases(l, o);
  if (typeof forgetSearch === 'function') forgetSearch(t);
  return kind;
}
// The title's Purchases follow the line's receipts (and the order's PO and vendor)
function syncPurchases(l, o) {
  const t = lineTitle(l);
  o = o || orderById(l.orderId);
  if (!t || !o) return;
  t.purchases = (t.purchases || []).filter(p => !(p.orderId === o.id && p.line === l.id));
  l.received.forEach(r => t.purchases.push({ d: r.d, qty: r.qty, price: l.price, vendor: o.vendor, po: o.po, orderId: o.id, line: l.id }));
}

// ── The title card: Purchases, Order More… ────────────────────────────
function purchasesHtml(t) {
  const list = (t.purchases || []).slice().sort((a, b) => (b.d || '').localeCompare(a.d || ''));
  const onList = doc.wish.filter(l => l.titleId === t.id && l.status !== 'received');
  return `<div class="sec od-tsec">
    <div class="sec-head"><span class="sec-title">Purchases</span><span class="sec-count">${list.length ? plural(list.reduce((s, p) => s + p.qty, 0), 'copy', 'copies') + ' bought' : 'none recorded'}</span></div>
    ${list.length ? `<div class="pf-list">${list.map(p => `<div class="pf-row"><span class="pf-date">${esc(p.d ? fmtDate(p.d) : '')}</span><span class="pf-what">${esc([plural(p.qty, 'copy', 'copies'), p.price != null ? fmtMoney(p.price) + ' each' : '', p.vendor, p.po ? 'PO ' + p.po : ''].filter(Boolean).join(' · '))}</span></div>`).join('')}</div>` : ''}
    ${onList.length ? `<div class="pf-using"><span class="mi-label">On order</span>${onList.map(l => `<button class="t-link" data-od-line="${esc(l.id)}">${l.status === 'ordered' ? 'ordered' : 'wish list'}${l.qty ? ': ' + l.qty : ''}</button>`).join('')}</div>` : ''}
    <div class="sec-btns"><button class="mi-btn sm-btn" data-od-more="1" title="A wish-list line for more copies of this title">Order More…</button></div>
  </div>`;
}
cardEl.addEventListener('click', e => {
  const t = cardTitle();
  if (!t) return;
  if (e.target.closest('[data-od-more]')) { addItemCmd({ titleId: t.id, pepper: roleText(t, 'pepper') }); return; }
  const go = e.target.closest('[data-od-line]');
  if (go) { od.view = 'wish'; od.sel = { kind: 'line', id: go.dataset.odLine }; od.show = 'all'; setMode('orders'); }
});

// ── Prints and CSV (print.js window) ──────────────────────────────────
const OQ_KINDS = [
  { id: 'order', label: 'This order', hint: 'its lines, totals and PO' },
  { id: 'wish', label: 'The wish list', hint: 'every line not yet ordered' }
];
function openOrdPrint() {
  const o = od.view === 'orders' && od.sel && od.sel.kind === 'order' ? orderById(od.sel.id) : null;
  oq = { kind: o ? 'order' : 'wish', orderId: o ? o.id : '' };
  lb = null; rp = null; pq = null; fq = null;
  prtOverlay.classList.add('open');
  oqRender();
}
document.getElementById('miOrdPrint').addEventListener('click', openOrdPrint);
function oqLines() {
  if (oq.kind === 'order') { const o = orderById(oq.orderId); return o ? orderLines(o) : []; }
  return doc.wish.filter(l => l.status === 'wish');
}
function oqDocument() {
  const o = oq.kind === 'order' ? orderById(oq.orderId) : null;
  const lines = oqLines();
  const tot = o ? orderTotal(o) : sumMoney(lines.map(lineTotal));
  const head = o ? `Order${o.po ? ': PO ' + o.po : ''}` : 'Wish list';
  const sub = o ? [o.vendor, o.date ? 'ordered ' + fmtDate(o.date) : 'not yet ordered'].join(' · ') : `${plural(lines.length, 'line')} not yet ordered`;
  const rows = lines.map(l => {
    const fr = forOf(l);
    return `<tr><td>${esc(o ? lineNoAt(l, o.vendor) : lineNo(l))}${o ? '' : `<div class="dim">${esc(lineVendor(l))}</div>`}</td><td>${l.qty || ''}</td><td>${esc(lineName(l))}${l.titleId ? ' <span class="dim">(more copies)</span>' : ''}</td><td>${esc([firstLast(lineVal(l, 'composer')), lineVal(l, 'arranger') ? 'arr. ' + firstLast(lineVal(l, 'arranger')) : ''].filter(Boolean).join(', '))}</td>
      <td>${esc(lineVal(l, 'voicing'))}</td><td>${esc([lineVal(l, 'publisher'), lineVal(l, 'catalog')].filter(Boolean).join(' '))}</td><td>${esc(fr ? fr.label : '')}</td><td class="n">${l.price == null ? '' : fmtMoney(l.price)}</td><td class="n">${lineTotal(l) == null ? '' : fmtMoney(lineTotal(l))}</td></tr>`;
  }).join('');
  const extra = o ? [o.shipping != null ? `<tr><td colspan="8" class="n">Shipping</td><td class="n">${fmtMoney(o.shipping)}</td></tr>` : '', o.other != null ? `<tr><td colspan="8" class="n">Other</td><td class="n">${fmtMoney(o.other)}</td></tr>` : ''].join('') : '';
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="mi-fonts.css"><style>${RP_CSS}</style></head><body>
    <div class="pp-page"><div class="pp-head"><div><div class="pp-title">${esc(head)}</div><div class="pp-sub">${esc(sub)}</div></div><div class="pp-fill"></div><div class="pp-right">${esc(doc.org.trim() || doc.name)}</div></div>
    ${lines.length ? `<table class="pt"><colgroup><col style="width:10%"><col style="width:5%"><col style="width:24%"><col style="width:17%"><col style="width:7%"><col style="width:11%"><col style="width:12%"><col style="width:7%"><col style="width:7%"></colgroup>
      <thead><tr><th>${o ? noLabel(o.vendor) : 'Item # · from'}</th><th>Qty</th><th>Title</th><th>Credits</th><th>Voicing</th><th>Publisher</th><th>For</th><th class="n">Each</th><th class="n">Total</th></tr></thead>
      <tbody>${rows}${extra}<tr class="total"><td colspan="8" class="n">Total</td><td class="n">${tot == null ? '' : fmtMoney(tot)}</td></tr></tbody></table>` : '<div class="pp-empty">No lines.</div>'}
    ${o && o.notes ? `<div class="sg"><div class="sg-head">Notes</div><div style="font-size:12.5px;white-space:pre-wrap">${esc(o.notes)}</div></div>` : ''}
    <div class="pp-foot"><span>MiKhoral · ${esc(doc.name)}</span><span>printed ${esc(new Date().toLocaleDateString())}</span></div></div></body></html>`;
}
// The item # and quantity first, for the vendor's cart (Pepper's quick order); the wish list adds Buy from
function oqCsv() {
  const o = oq.kind === 'order' ? orderById(oq.orderId) : null;
  const head = o ? [noLabel(o.vendor), 'Qty'] : ['Item #', 'Qty', 'Buy from'];
  const lines = [head.concat(['Title', 'Composer', 'Arranger', 'Voicing', 'Publisher', 'Catalog #', 'PML #', 'Pepper #', 'For', 'Price each', 'Line total']).map(csvCell).join(',')];
  oqLines().forEach(l => {
    const fr = forOf(l);
    const first = o ? [lineNoAt(l, o.vendor), l.qty] : [lineNo(l), l.qty, lineVendor(l)];
    lines.push(first.concat([lineName(l), firstLast(lineVal(l, 'composer')), firstLast(lineVal(l, 'arranger')), lineVal(l, 'voicing'), lineVal(l, 'publisher'), lineVal(l, 'catalog'), lineVal(l, 'pml'), l.pepper, fr ? fr.label : '', l.price == null ? '' : l.price.toFixed(2), lineTotal(l) == null ? '' : lineTotal(l).toFixed(2)]).map(csvCell).join(','));
  });
  return lines.join('\r\n') + '\r\n';
}
function oqRender() {
  const o = orderById(oq.orderId);
  const kinds = OQ_KINDS.filter(k => k.id !== 'order' || o);
  const radio = k => `<label class="pr-kind"><input type="radio" name="oqKind" value="${k.id}"${oq.kind === k.id ? ' checked' : ''}> ${esc(k.label)} <span>${esc(k.hint)}</span></label>`;
  prtBody.innerHTML = `
    <div class="prt-side">
      <div class="modal-title">Print: ${oq.kind === 'order' && o ? esc(o.po ? 'PO ' + o.po : 'Order') : 'Wish list'}</div>
      <div class="modal-sub">PDF and CSV in reports\\</div>
      <div class="prt-sec"><div class="mi-label">What</div>${kinds.map(radio).join('')}</div>
      <div class="f-hint">The CSV puts the item # and Qty first, for the vendor’s cart (Pepper’s quick order).</div>
      <div class="tb-fill"></div>
      <div class="prt-count" id="prtCount"></div>
      <div class="modal-btns">
        <button class="mi-btn" data-prt="cancel">Cancel</button>
        <button class="mi-btn" data-oq="csv" id="oqCsvBtn">CSV</button>
        <button class="mi-btn" data-oq="print" id="prtPrintBtn">Print…</button>
        <button class="mi-btn mi-btn-go" data-oq="pdf" id="prtPdfBtn">Save PDF</button>
      </div>
    </div>
    <div class="prt-preview"><iframe id="prtFrame" title="Preview"></iframe></div>`;
  oqRefresh();
}
function oqRefresh() {
  const n = oqLines().length;
  const c = document.getElementById('prtCount');
  if (c) c.textContent = n ? plural(n, 'line') : 'Nothing to print.';
  ['prtPrintBtn', 'prtPdfBtn', 'oqCsvBtn'].forEach(id => { const b = document.getElementById(id); if (b) b.disabled = !n; });
  return prtFrame(oqDocument(), 8.5);
}
function oqChange(el) { if (el.name === 'oqKind') { oq.kind = el.value; oqRender(); } }
async function oqPrint() { if (!oq) return; await oqRefresh(); prtPrintDoc(oqDocument(), false); }
async function oqClick(b) {
  const a = b.dataset.oq;
  if (a === 'print') { oqPrint(); return; }
  if (a !== 'pdf' && a !== 'csv') return;
  if (!(await needSaved(a === 'pdf' ? 'PDF' : 'CSV')) || !oq) return;
  const o = orderById(oq.orderId);
  const base = oq.kind === 'order' && o ? `Order ${fileSafe(o.po || o.vendor)}` : `Wish list ${dateStamp()}`;
  let r;
  try { r = a === 'pdf' ? await bridge.reports.savePdf(oqDocument(), docPath, base + '.pdf', false) : await bridge.reports.saveText(oqCsv(), docPath, base + '.csv'); }
  catch (err) { r = { error: cleanErr(err) }; }
  if (!r || r.error) { toast((r && r.error) || 'Could not save it.', 'err'); return; }
  closePrt();
  savedAsk(r, '');
}

// A title deleted from the library (library.js deleteTitle): its lines keep its details as a new title
function ordersForgetTitle(t) {
  doc.wish.forEach(l => {
    if (l.titleId !== t.id) return;
    LINE_FIELDS.forEach(k => { if (!l[k]) l[k] = k === 'title' ? titleName(t) : roleText(t, LINE_ROLE[k]); });
    l.titleId = '';
  });
}
function ordKeydown(e, ctrl) {
  if (mode !== 'orders') return false;
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); addItemCmd(); return true; }
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); openOrdPrint(); return true; }
  return false;
}
