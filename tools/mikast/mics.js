'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKast: Mics (scope §4.6, Mike 2026-10-20)
   - A mic plot: each mic number with the person who wears it and a note.
   - Main is the production's plot. More plots (Act 2, Set B…) start as a
     copy of the one shown and record swaps: a mic worn by someone else
     there is marked against Main.
   - MiKallbook reads Main (link.mics in the saved file) and shows the
     names with its MIC cues. The other plots are for MiKast and print.
   - The person card shows each person's mics; Print & PDF has a Mic plot.

   prod.mics = { count, plots: [{ id, name, rows: { '<n>': { p: personId, note } } }] }
   plots[0] is Main.
   Loaded after signin.js; uses app.js / calls.js state (prod, mode,
   markDirty, ask, toast, setMode…).
   ════════════════════════════════════════════════════════════════════ */

const MIC_MAX = 200;
const MIC_DEFAULT = 16;
let micPlotSel = null;          // plot shown (id)
let micGroupSel = '';           // "Not on a mic" filter: '' = everyone, else a group id

// ── Model ─────────────────────────────────────────────────────────────
function newMics() { return { count: MIC_DEFAULT, plots: [{ id: uid(), name: 'Main', rows: {} }] }; }

function normalizeMics(raw, people) {
  const pids = new Set(people.map(p => p.id));
  const out = { count: MIC_DEFAULT, plots: [] };
  if (raw && typeof raw === 'object') {
    const n = Math.floor(Number(raw.count));
    if (n >= 1 && n <= MIC_MAX) out.count = n;
    (Array.isArray(raw.plots) ? raw.plots : []).forEach(pl => {
      if (!pl || typeof pl !== 'object') return;
      const rows = {};
      const src = pl.rows && typeof pl.rows === 'object' ? pl.rows : {};
      for (const k of Object.keys(src)) {
        const num = Number(k);
        if (!/^\d{1,3}$/.test(k) || num < 1 || num > out.count) continue;
        const r = src[k] || {};
        const p = pids.has(str(r.p)) ? str(r.p) : '';
        const note = str(r.note);
        if (p || note.trim()) rows[String(num)] = { p, note };
      }
      out.plots.push({ id: str(pl.id) || uid(), name: str(pl.name).trim() || 'Plot', rows });
    });
  }
  if (!out.plots.length) out.plots.push({ id: uid(), name: 'Main', rows: {} });
  return out;
}

function mics() { if (!prod.mics) prod.mics = newMics(); return prod.mics; }
function mainPlot() { return mics().plots[0]; }
function plotById(id) { return mics().plots.find(p => p.id === id) || null; }
function curPlot() { return plotById(micPlotSel) || mainPlot(); }
function rowOf(pl, n) { return pl.rows[String(n)] || null; }
function wearer(pl, n) { const r = rowOf(pl, n); return r && r.p ? personById(r.p) : null; }

function setRow(pl, n, patch) {
  const k = String(n);
  const r = Object.assign({ p: '', note: '' }, pl.rows[k] || {}, patch);
  if (r.p || r.note.trim()) pl.rows[k] = r; else delete pl.rows[k];
}

// Mic numbers a person wears in a plot
function micsOfPerson(pl, pid) {
  return Object.keys(pl.rows).filter(k => pl.rows[k].p === pid).map(Number).sort((a, b) => a - b);
}

// What MiKallbook reads: Main's mics, { '<n>': personId }
function mainMicMap() {
  const out = {};
  const pl = mainPlot();
  for (const k of Object.keys(pl.rows)) if (pl.rows[k].p && Number(k) <= mics().count) out[k] = pl.rows[k].p;
  return out;
}

// A deleted person comes off every plot (their notes stay with the mic)
function micsForgetPerson(pid) {
  if (!prod.mics) return;
  for (const pl of prod.mics.plots) for (const k of Object.keys(pl.rows)) if (pl.rows[k].p === pid) setRow(pl, k, { p: '' });
}

function micsReset() { micPlotSel = null; micGroupSel = ''; }

// ── Person card (app.js) ──────────────────────────────────────────────
function micCardHtml(p) {
  const parts = [];
  mics().plots.forEach((pl, i) => {
    const ns = micsOfPerson(pl, p.id);
    if (!ns.length) return;
    parts.push(i === 0 ? `<b>${esc(ns.join(', '))}</b>` : `${esc(pl.name)}: ${esc(ns.join(', '))}`);
  });
  return `<div class="f-row"><span class="mi-label">Mic</span>
    <div class="card-mic">${parts.length ? parts.join(' · ') : '<span class="card-mic-none">None</span>'}
      <button class="mi-btn card-mic-btn" data-act="mics" title="Open the mic plot">Mics…</button></div></div>`;
}

// ── View ──────────────────────────────────────────────────────────────
const micListEl = document.getElementById('micList');
const micCardEl = document.getElementById('micCard');

function personOptions(selPid) {
  const people = prod.people.filter(p => p.active || p.id === selPid).sort((a, b) => sortName(a).localeCompare(sortName(b)));
  return '<option value="">—</option>' + people.map(p =>
    `<option value="${esc(p.id)}"${p.id === selPid ? ' selected' : ''}>${esc(fullName(p) || displayName(p) || '(no name)')}${p.role ? ' · ' + esc(p.role) : ''}${p.active ? '' : ' (inactive)'}</option>`).join('');
}

function renderMics() {
  if (mode !== 'mics') return;
  const M = mics();
  const pl = curPlot();
  micPlotSel = pl.id;
  const isMain = pl === M.plots[0];

  // Toolbar
  document.getElementById('micPlots').innerHTML = M.plots.map((x, i) =>
    `<button class="mi-btn seg-btn${x === pl ? ' on' : ''}${i > 0 ? ' has-x' : ''}" data-plot="${esc(x.id)}" title="${i === 0 ? 'The production’s mic plot: MiKallbook shows these names' : 'Swaps against Main'}">${esc(x.name)}${i > 0
      ? `<span class="plot-x" data-plot-del="${esc(x.id)}" role="button" aria-label="Delete the plot ${esc(x.name)}" title="Delete this plot">×</span>` : ''}</button>`).join('');
  const cnt = document.getElementById('micCount');
  if (document.activeElement !== cnt) cnt.value = M.count;
  const used = Object.keys(pl.rows).filter(k => pl.rows[k].p && Number(k) <= M.count).length;
  document.getElementById('micUsed').textContent = `${used} of ${M.count} mics worn`;

  // Mic list
  const scroll = micListEl.scrollTop;
  const main = M.plots[0];
  const dupes = new Map();
  for (let n = 1; n <= M.count; n++) { const r = rowOf(pl, n); if (r && r.p) dupes.set(r.p, (dupes.get(r.p) || []).concat(n)); }
  let html = '';
  for (let n = 1; n <= M.count; n++) {
    const r = rowOf(pl, n) || { p: '', note: '' };
    const p = r.p ? personById(r.p) : null;
    const flags = [];
    if (!isMain) {
      const mp = (rowOf(main, n) || {}).p || '';
      if (mp !== r.p) {
        const was = mp ? personById(mp) : null;
        flags.push(`<span class="m-swap" title="In Main: ${esc(was ? fullName(was) : 'no one')}">SWAP</span>`);
      }
    }
    const also = p ? (dupes.get(p.id) || []).filter(x => x !== n) : [];
    if (also.length) flags.push(`<span class="m-dup" title="${esc(fullName(p))} also wears ${also.join(', ')}">also ${also.join(', ')}</span>`);
    if (p && !p.active) flags.push('<span class="m-dup">inactive</span>');
    html += `<div class="m-row${p ? '' : ' empty'}" data-n="${n}">
      <span class="m-num">${n}</span>
      <select class="mi-select m-who" data-n="${n}" title="Who wears mic ${n}">${personOptions(r.p)}</select>
      <input class="mi-input m-note" data-n="${n}" value="${esc(r.note)}" placeholder="Note (placement, wig, spare…)" spellcheck="false">
      <span class="m-flags">${flags.join('')}</span>
    </div>`;
  }
  micListEl.innerHTML = html || '<div class="p-empty">Set how many mics there are.</div>';
  micListEl.scrollTop = scroll;
  renderMicCard();
}

function renderMicCard() {
  const M = mics();
  const pl = curPlot();
  const i = M.plots.indexOf(pl);
  const main = M.plots[0];
  const onMic = new Set();
  for (let n = 1; n <= M.count; n++) { const r = rowOf(pl, n); if (r && r.p) onMic.add(r.p); }
  const off = prod.people.filter(p => p.active && !onMic.has(p.id) && (!micGroupSel || p.groups.includes(micGroupSel)))
    .sort((a, b) => sortName(a).localeCompare(sortName(b)));
  let swaps = '';
  if (i > 0) {
    const rows = [];
    for (let n = 1; n <= M.count; n++) {
      const a = (rowOf(main, n) || {}).p || '', b = (rowOf(pl, n) || {}).p || '';
      if (a === b) continue;
      const pa = a ? personById(a) : null, pb = b ? personById(b) : null;
      rows.push(`<div class="m-swaprow"><span class="m-num sm">${n}</span><span>${esc(pa ? displayName(pa) : '—')}</span><span class="m-arrow">→</span><span><b>${esc(pb ? displayName(pb) : '—')}</b></span></div>`);
    }
    swaps = `<div class="f-sep"></div><div class="mi-label">Swaps against Main · ${rows.length}</div>
      <div class="m-swaps">${rows.length ? rows.join('') : '<div class="cc-none">Same as Main.</div>'}</div>`;
  }
  micCardEl.innerHTML = `
    <div class="f-row"><span class="mi-label">Plot name</span><input class="mi-input" id="micPlotName" value="${esc(pl.name)}" spellcheck="false"></div>
    <div class="im-note" style="margin-top:2px">${i === 0
      ? 'Main is the production’s mic plot. MiKallbook shows these names with its MIC cues (once saved).'
      : 'A plot for swaps (another act or set). It started as a copy; mics worn by someone else than in Main are marked SWAP. MiKallbook uses Main.'}</div>
    ${swaps}
    <div class="f-sep"></div>
    <div class="m-offhead"><span class="mi-label">Not on a mic · ${off.length}</span>
      <select class="mi-select" id="micGroup" title="Show one group"><option value="">Everyone</option>${prod.groups.map(g =>
        `<option value="${esc(g.id)}"${micGroupSel === g.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>
    <div class="m-off">${off.length ? off.map(p => `<div class="m-offrow"><span>${esc(fullName(p) || displayName(p))}</span><span class="cp-sub">${esc([p.role, p.section].filter(Boolean).join(' · '))}</span></div>`).join('')
      : '<div class="cc-none">Everyone shown has a mic.</div>'}</div>
    <div class="card-foot">
      <button class="mi-btn" data-act="plot-add" title="A new plot, copied from this one">+ Plot</button>
      ${i > 0 ? '<button class="mi-btn mi-btn-stop" data-act="plot-del">Delete Plot</button>' : ''}
    </div>`;
}

// ── Changes ───────────────────────────────────────────────────────────
function micChanged() { markDirty(); renderMics(); }

function addPlot() {
  const M = mics();
  const from = curPlot();
  let k = M.plots.length + 1, name = `Plot ${k}`;
  while (M.plots.some(p => p.name === name)) name = `Plot ${++k}`;
  const pl = { id: uid(), name, rows: JSON.parse(JSON.stringify(from.rows)) };
  M.plots.push(pl);
  micPlotSel = pl.id;
  micChanged();
  const inp = document.getElementById('micPlotName');
  if (inp) { inp.focus({ preventScroll: true }); inp.select(); }
}

// id: the plot to delete (its × on the toolbar); none = the plot shown (Delete Plot on the card)
async function deletePlot(id) {
  const M = mics();
  const pl = id ? plotById(id) : curPlot();
  if (!pl) return;
  if (pl === M.plots[0]) return;
  const ok = await ask(`Delete the plot “${pl.name}”?`, 'Main and the other plots stay as they are.', [
    { label: 'Cancel', value: false }, { label: 'Delete', value: true, cls: 'mi-btn-red' }], false);
  if (!ok) return;
  const shown = curPlot();
  M.plots = M.plots.filter(x => x !== pl);
  micPlotSel = shown === pl ? M.plots[0].id : shown.id;     // deleting another plot keeps the one shown
  micChanged();
}

async function setMicCount(v) {
  const M = mics();
  const n = Math.floor(Number(v));
  if (!(n >= 1 && n <= MIC_MAX)) { toast(`The number of mics is 1 to ${MIC_MAX}.`, 'err'); renderMics(); return; }
  if (n === M.count) return;
  if (n < M.count) {
    const lost = [];
    for (const pl of M.plots) for (const k of Object.keys(pl.rows)) if (Number(k) > n) {
      const p = pl.rows[k].p ? personById(pl.rows[k].p) : null;
      lost.push(`${pl.name} · mic ${k}: ${p ? fullName(p) : pl.rows[k].note}`);
    }
    if (lost.length) {
      const ok = await ask(`Use only ${n} mics?`, 'These come off the plot:\n\n' + lost.slice(0, 12).join('\n') + (lost.length > 12 ? `\n…and ${lost.length - 12} more` : ''), [
        { label: 'Cancel', value: false }, { label: `Use ${n} Mics`, value: true, cls: 'mi-btn-red' }], false);
      if (!ok) { renderMics(); return; }
      for (const pl of M.plots) for (const k of Object.keys(pl.rows)) if (Number(k) > n) delete pl.rows[k];
    }
  }
  M.count = n;
  micChanged();
}

document.getElementById('micPlots').addEventListener('click', e => {
  const x = e.target.closest('[data-plot-del]');
  if (x) { e.stopPropagation(); deletePlot(x.dataset.plotDel); return; }
  const b = e.target.closest('[data-plot]');
  if (b) { micPlotSel = b.dataset.plot; renderMics(); }
});
document.getElementById('micCount').addEventListener('change', e => setMicCount(e.target.value));
document.getElementById('btnMicAddPlot').addEventListener('click', addPlot);

micListEl.addEventListener('change', e => {
  const t = e.target;
  const n = t.dataset.n;
  if (!n) return;
  const pl = curPlot();
  if (t.classList.contains('m-who')) {
    setRow(pl, n, { p: t.value });
    micChanged();
  } else if (t.classList.contains('m-note')) {
    setRow(pl, n, { note: t.value });
    markDirty();
  }
});
micListEl.addEventListener('keydown', e => {
  // Enter in a note goes to the next mic's note
  if (e.key === 'Enter' && e.target.classList.contains('m-note')) {
    e.preventDefault();
    const next = micListEl.querySelector(`.m-note[data-n="${Number(e.target.dataset.n) + 1}"]`);
    e.target.blur();
    if (next) next.focus();
  }
});

micCardEl.addEventListener('change', e => {
  if (e.target.id === 'micPlotName') {
    const pl = curPlot();
    pl.name = e.target.value.trim() || (pl === mainPlot() ? 'Main' : 'Plot');
    micChanged();
  } else if (e.target.id === 'micGroup') {
    micGroupSel = e.target.value;
    renderMicCard();
  }
});
micCardEl.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'micPlotName') e.target.blur(); });
micCardEl.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  if (b.dataset.act === 'plot-add') addPlot();
  else if (b.dataset.act === 'plot-del') deletePlot();
});

// ── Keys (from app.js's keydown handler; true = handled) ──────────────
function micsKeydown(e, ctrl) {
  if (mode !== 'mics') return false;
  const k = e.key.toLowerCase();
  if (ctrl && (k === 'f' || (e.shiftKey && k === 'n'))) { e.preventDefault(); return true; }   // nothing to search or add a person to here
  return false;
}

// ── Printing: the mic plot ────────────────────────────────────────────
const MIC_PRINT_KEY = 'mikast.printMics';
let mpr = { used: false };
try { const s = JSON.parse(localStorage.getItem(MIC_PRINT_KEY) || '{}'); mpr.used = !!s.used; } catch (_) {}

function isMicsPrintKind(k) { return k === 'micplot'; }
function micPrintNums() {
  const M = mics();
  const out = [];
  for (let n = 1; n <= M.count; n++) {
    if (mpr.used && !M.plots.some(pl => { const r = rowOf(pl, n); return r && (r.p || r.note.trim()); })) continue;
    out.push(n);
  }
  return out;
}
function micsPrintCount() { return micPrintNums().length; }
function micsPrintUnit(n) { return `${n} ${n === 1 ? 'mic' : 'mics'} · ${mics().plots.length} ${mics().plots.length === 1 ? 'plot' : 'plots'}`; }
function micsPrintOptionsHtml() {
  return `<div class="pr-row"><span></span><label class="f-check"><input type="checkbox" id="mprUsed"${mpr.used ? ' checked' : ''}> Only mics in use</label></div>`;
}
function micsPrintChange(e) {
  if (e.target.id !== 'mprUsed') return false;
  mpr.used = e.target.checked;
  try { localStorage.setItem(MIC_PRINT_KEY, JSON.stringify(mpr)); } catch (_) {}
  return true;
}
function micsPrintFileName(ext) { return `Mic Plot.${ext}`; }

function micsPrintDoc() {
  const M = mics();
  const pname = prod.name || 'Untitled Production';
  const printed = new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const main = M.plots[0];
  const many = M.plots.length > 3;
  const cell = (pl, n, i) => {
    const r = rowOf(pl, n) || { p: '', note: '' };
    const p = r.p ? personById(r.p) : null;
    const swap = i > 0 && ((rowOf(main, n) || {}).p || '') !== r.p;
    return `<td class="${swap ? 'swap' : ''}">${p ? `<div class="name">${esc(fullName(p) || displayName(p))}</div>${!many && p.role ? `<div class="small">${esc(p.role)}</div>` : ''}` : '<span class="small">—</span>'}${r.note ? `<div class="small">${esc(r.note)}</div>` : ''}</td>`;
  };
  const rows = micPrintNums().map(n => `<tr><td class="mic">${n}</td>${M.plots.map((pl, i) => cell(pl, n, i)).join('')}</tr>`).join('');
  return printPage(`${pname} · Mic Plot`, `${M.count} mics${M.plots.length > 1 ? ' · ' + M.plots.map(p => p.name).join(', ') : ''}`,
    `<style>
      td.mic { width: 0.5in; font-family: Consolas, 'Courier New', monospace; font-size: 14pt; font-weight: 700; text-align: right; padding-right: 12px; }
      td.swap { background: #fff3c4; }
      td { vertical-align: top; ${many ? 'font-size: 9pt;' : ''} }
      .name { font-size: ${many ? '9.5pt' : '11pt'}; }
      .key { margin-top: 8px; font-size: 9pt; color: #555; }
      .key span { background: #fff3c4; padding: 0 6px; }
    </style>
    <table><thead><tr><th style="text-align:right">Mic</th>${M.plots.map(p => `<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>
    ${M.plots.length > 1 ? '<div class="key"><span>Shaded</span> = worn by someone else than in Main (a swap).</div>' : ''}`, printed);
}

// ── Start ─────────────────────────────────────────────────────────────
markLinkSaved();                // app.js: the link block as it stands now counts as saved
if (mode === 'mics') renderMics();
