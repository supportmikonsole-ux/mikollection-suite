'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKue: UI and show logic
   Owns the cue list, standby, GO chain (pre-wait / continue / follow),
   inspector, show files and the Playing panel. Audio goes through
   MiCueEngine (cue-engine.js); MiKonsole cues go through MiKonsoleLink.
   ════════════════════════════════════════════════════════════════════ */

const bridge = window.micue;
const engine = new MiCueEngine();
const link   = new MiKonsoleLink('http://localhost:8080');
const { SILENCE_DB } = window.MiCueAudio;

const GO_GUARD_MS    = 300;    // ignore a second GO this soon (double-press protection)
const PANIC_FADE_SEC = 1.0;    // first Stop All / Esc
const PANIC_ARM_MS   = 1500;   // second press within this = instant stop
const ITEM_STOP_FADE = 0.3;    // Stop button on a Playing item

const TYPE_LABEL = { audio: 'Audio', fade: 'Fade', stop: 'Stop', memo: 'Memo', mikonsole: 'MiKonsole', klick: 'Klick', midi: 'MIDI' };
const THEN_LABEL = { none: '', continue: 'Continue', follow: 'Follow' };
const PAD_COUNT = 12;   // 3 rows of 4 → shown 3 across (2026-11-16; was 10). Older shows load with the extra pads empty.
const PAD_KEYS  = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];   // labels now; key firing later

// ── State ─────────────────────────────────────────────────────────────
let show      = newShow();
let showPath  = null;
let dirty     = false;
let mode      = 'edit';
let standbyId = null;
let inspectorOpen = false;
let lastGoAt  = 0;
let panicArmedUntil = 0;

const loadState = new Map();   // audio path -> 'loading' | 'ready' | 'error'
const pending   = new Map();   // token -> { cueId, kind:'wait'|'follow', t0, dur, timer }
let pendingSeq  = 1;

// ── Model ─────────────────────────────────────────────────────────────
function newShow() {
  return { format: 'micue', version: 1, name: 'Untitled Show', settings: { outputLabel: '' }, cues: [], pads: makePads() };
}

function makePad(i) {
  return { id: 'pad' + (i + 1), name: '', mode: 'play', audio: defaultsFor('audio').audio };
}
function makePads() {
  return Array.from({ length: PAD_COUNT }, (_, i) => makePad(i));
}
// Fill in anything missing from an older or hand-edited show file
function normalizePads(raw) {
  const pads = makePads();
  const list = (Array.isArray(raw) ? raw : []).slice(0, PAD_COUNT);
  // Pads keep their saved id, so a pad moved to another slot stays the target
  // of its Stop / Fade cues (2026-12-07). A slot with no (or a repeated) id gets
  // its own number if free, else the first free padN.
  const saved = list.map(r => r && typeof r.id === 'string' && /^pad\d+$/.test(r.id) ? r.id : null);
  const used = new Set();
  saved.forEach((id, i) => { if (id && used.has(id)) saved[i] = null; else if (id) used.add(id); });
  let nextFree = 1;
  pads.forEach((p, i) => {
    if (saved[i]) { p.id = saved[i]; return; }
    if (used.has(p.id)) { while (used.has('pad' + nextFree)) nextFree++; p.id = 'pad' + nextFree; }
    used.add(p.id);
  });
  list.forEach((r, i) => {
    if (!r) return;
    const p = pads[i];
    p.name = r.name == null ? '' : String(r.name);
    p.mode = r.mode === 'toggle' ? 'toggle' : 'play';
    p.audio = Object.assign({}, p.audio, r.audio || {});
    p.audio.normalize = r.audio && 'normalize' in r.audio ? !!r.audio.normalize : true;   // normalize.js, as for cues
    if (r.credit && typeof r.credit === 'object') p.credit = r.credit;
  });
  return pads;
}
function isPad(o) { return !!o && typeof o.id === 'string' && /^pad\d+$/.test(o.id); }
function padById(id) { return (show.pads || []).find(p => p.id === id) || null; }
function padIndex(p) { return show.pads.indexOf(p); }
function padLabel(p) { return `Pad ${PAD_KEYS[padIndex(p)]}${p.name ? ' · ' + p.name : ''}`; }
function targetLabel(o) { return isPad(o) ? padLabel(o) : cueLabel(o); }
// Everything that owns an audio file: audio cues and loaded pads
function audioOwners() {
  return [...show.cues.filter(c => c.type === 'audio' || (c.type === 'klick' && c.klick.source === 'track')), ...(show.pads || [])].filter(o => o.audio && o.audio.path);
}

function uid() {
  return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function defaultsFor(type) {
  switch (type) {
    case 'audio':     return { name: '', audio: { path: '', level: 0, fadeIn: 0, fadeOut: 0, start: 0, end: null, playCount: 1, fadeEachPass: false, normalize: true } };   // normalize.js: new tracks on
    case 'fade':      return { name: 'Fade', fade: { target: null, level: SILENCE_DB, duration: 3, stopAtEnd: true } };
    case 'stop':      return { name: 'Stop', stop: { target: 'all', fade: 0 } };
    case 'mikonsole': return { name: 'MiKonsole GO', mk: { action: 'goto', idx: null, label: '' } };
    case 'klick':     return { name: 'Klick', klick: MiKlickTime.normalize({}), audio: defaultsFor('audio').audio };
    case 'midi':      return { name: 'Patch Change', midi: { sends: [] } };   // midi-out.js
    default:          return { name: 'Memo' };
  }
}

function makeCue(type) {
  const d = defaultsFor(type);
  return Object.assign({ id: uid(), number: '', type, preWait: 0, then: 'none', notes: '' }, d);
}

// Fill in anything missing from an older or hand-edited show file
function normalizeCue(raw) {
  const type = TYPE_LABEL[raw && raw.type] ? raw.type : 'memo';
  const base = makeCue(type);
  const c = Object.assign(base, raw || {}, { type });
  if (!c.id) c.id = uid();
  c.number  = c.number == null ? '' : String(c.number);
  c.name    = c.name == null ? '' : String(c.name);
  c.preWait = num(c.preWait, 0, 0);
  c.then    = THEN_LABEL[c.then] !== undefined ? c.then : 'none';
  c.notes   = c.notes == null ? '' : String(c.notes);
  const d = defaultsFor(type);
  if (type === 'audio')     c.audio = Object.assign({}, d.audio, c.audio || {});
  if (type === 'fade')      c.fade  = Object.assign({}, d.fade,  c.fade  || {});
  if (type === 'stop')      c.stop  = Object.assign({}, d.stop,  c.stop  || {});
  if (type === 'mikonsole') c.mk    = Object.assign({}, d.mk,    c.mk    || {});
  if (type === 'klick')   { c.klick = MiKlickTime.normalize(c.klick); c.audio = Object.assign({}, d.audio, c.audio || {}); }
  if (type === 'midi')      c.midi  = midiOutNormalizeCue(raw && raw.midi);   // midi-out.js
  // normalize.js: a saved cue keeps its setting; one from before Normalize gets it on, like a new track (Mike, 2026-12-05)
  if (c.audio) c.audio.normalize = raw && raw.audio && 'normalize' in raw.audio ? !!raw.audio.normalize : true;
  return c;
}

function num(v, fallback, min) {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return fallback;
  return min != null ? Math.max(min, n) : n;
}

function cueById(id)    { return show.cues.find(c => c.id === id) || null; }
function indexOfId(id)  { return show.cues.findIndex(c => c.id === id); }
function standbyIndex() { return indexOfId(standbyId); }

function nextNumber() {
  let max = 0;
  for (const c of show.cues) {
    const n = parseFloat(c.number);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return String(Math.floor(max) + 1);
}

function baseName(p) {
  if (!p) return '';
  const s = String(p).split(/[\\/]/).pop();
  return s;
}
function stripExt(s) { return s.replace(/\.[^.]+$/, ''); }

function cueLabel(c) {
  if (!c) return '';
  return `${c.number ? c.number + ' ' : ''}${c.name || TYPE_LABEL[c.type]}`;
}

// ── Formatting ────────────────────────────────────────────────────────
function fmtTime(sec) {
  if (!Number.isFinite(sec)) return '∞';
  sec = Math.max(0, sec);
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}
function fmtDb(db) {
  if (db <= SILENCE_DB) return 'silence';
  return `${db > 0 ? '+' : ''}${(+db).toFixed(1)} dB`;
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function audioLength(c) {
  const buf = c.audio && c.audio.path ? engine.getBuffer(c.audio.path) : null;
  if (!buf) return null;
  const start = Math.min(Math.max(0, c.audio.start || 0), buf.duration);
  let end = Number.isFinite(c.audio.end) && c.audio.end > 0 ? Math.min(c.audio.end, buf.duration) : buf.duration;
  if (end <= start + 0.01) end = buf.duration;
  const count = Math.max(0, Math.floor(c.audio.playCount ?? 1));
  return count === 0 ? Infinity : (end - start) * count;
}

// How long a cue "runs" (for Follow on non-audio cues)
function cueRunTime(c) {
  if (c.type === 'audio') return audioLength(c) ?? 0;
  if (c.type === 'fade')  return Math.max(0, c.fade.duration || 0);
  if (c.type === 'stop')  return Math.max(0, c.stop.fade || 0);
  if (c.type === 'klick') { const t = klickLength(c); return Number.isFinite(t) ? t : 0; }
  return 0;
}

function targetText(c) {
  switch (c.type) {
    case 'audio': {
      if (!c.audio.path) return { text: '(no file)', warn: true };
      return { text: baseName(c.audio.path), warn: loadState.get(c.audio.path) === 'error' };
    }
    case 'fade': {
      const t = cueById(c.fade.target);
      if (!t) return { text: '(choose a target cue)', warn: true };
      return { text: `${cueLabel(t)} → ${fmtDb(c.fade.level)}${c.fade.stopAtEnd ? ', stop' : ''}`, warn: false };
    }
    case 'stop': {
      if (c.stop.target === 'all') return { text: 'All cues', warn: false };
      const t = cueById(c.stop.target);
      return t ? { text: cueLabel(t), warn: false } : { text: '(target missing)', warn: true };
    }
    case 'klick': return klickTarget(c);
    case 'midi':  return midiOutTarget(c);   // midi-out.js
    case 'mikonsole': {
      if (c.mk.action === 'go') return { text: 'GO (next MiKonsole cue)', warn: false };
      if (!Number.isInteger(c.mk.idx)) return { text: '(choose a MiKonsole cue)', warn: true };
      return { text: `Go to: ${c.mk.label || 'cue #' + (c.mk.idx + 1)}`, warn: false };
    }
    default: return { text: '', warn: false };
  }
}

function lengthText(c) {
  if (c.type === 'audio') {
    const st = loadState.get(c.audio.path);
    if (st === 'loading') return '…';
    const len = audioLength(c);
    if (len === null) return '';
    return len === Infinity ? 'loop' : fmtTime(len);
  }
  if (c.type === 'fade') return fmtTime(c.fade.duration || 0);
  if (c.type === 'stop') return c.stop.fade > 0 ? fmtTime(c.stop.fade) : '';
  if (c.type === 'klick') { const t = klickLength(c); return Number.isFinite(t) ? fmtTime(t) : 'until stop'; }
  return '';
}

// ── Dirty / title ─────────────────────────────────────────────────────
function markDirty() {
  if (!dirty) { dirty = true; renderHeader(); }
}
function renderHeader() {
  const el = document.getElementById('showName');
  el.textContent = show.name || 'Untitled Show';
  el.title = showPath || 'Not saved yet';
  // File status, as in MiKonsole's file bar
  const st = document.getElementById('fileStatus');
  st.textContent = !showPath ? 'unsaved' : dirty ? 'unsaved changes' : 'saved';
  st.className = 'mi-file-status' + (showPath && !dirty ? ' ok' : dirty ? ' warn' : '');
  st.title = showPath || '';
  document.getElementById('btnExit').classList.toggle('dirty', dirty);
  bridge.setTitle(`MiKue · ${show.name || 'Untitled Show'}${dirty ? ' *' : ''}`);
}

// ── Cue list ──────────────────────────────────────────────────────────
const listEl = document.getElementById('cueList');

function renderCueList() {
  const scrollTop = listEl.scrollTop;
  if (!show.cues.length) {
    listEl.innerHTML = `<div class="cue-empty">No cues yet.<br>Click + Audio, or drag audio files here.</div>`;
  } else {
    const editable = mode === 'edit';
    listEl.innerHTML = show.cues.map(c => {
      const t = targetText(c);
      const st = c.type === 'audio' || (c.type === 'klick' && c.klick.source === 'track') ? loadState.get(c.audio.path) : null;
      const stHtml = st === 'loading' ? '<span class="load-state loading">loading</span>'
                   : st === 'error'   ? '<span class="load-state error">can’t load</span>' : '';
      return `<div class="cue-row${c.id === standbyId ? ' standby' : ''}${c.type === 'memo' ? ' memo-row' : ''}"
                   data-id="${esc(c.id)}" draggable="${editable}">
        <div class="c-num">${esc(c.number)}</div>
        <div><span class="chip t-${c.type}">${TYPE_LABEL[c.type]}</span></div>
        <div class="c-name">${esc(c.name || TYPE_LABEL[c.type])}</div>
        <div class="c-target${t.warn ? ' warn' : ''}">${esc(t.text)}${stHtml}</div>
        <div class="r">${c.preWait > 0 ? fmtTime(c.preWait) : ''}</div>
        <div class="r">${esc(lengthText(c))}</div>
        <div class="c-then">${THEN_LABEL[c.then]}</div>
        <div class="c-del"><button class="row-x" data-del="${esc(c.id)}" draggable="false" title="Delete this cue">✕</button></div>
      </div>`;
    }).join('');
  }
  listEl.scrollTop = scrollTop;
  updateRunningRows(true);
}

function scrollStandbyIntoView() {
  const row = listEl.querySelector('.cue-row.standby');
  if (row) row.scrollIntoView({ block: 'nearest' });
}

function renderStandby() {
  const c = cueById(standbyId);
  const numEl = document.getElementById('standbyNum');
  const nameEl = document.getElementById('standbyName');
  const metaEl = document.getElementById('standbyMeta');
  const notesEl = document.getElementById('standbyNotes');
  const goBtn = document.getElementById('btnGo');
  if (!c) {
    numEl.textContent = '-';
    nameEl.textContent = show.cues.length ? 'End of cue list' : 'No cues';
    metaEl.textContent = '';
    notesEl.textContent = '';
    goBtn.disabled = true;
    return;
  }
  numEl.textContent = c.number || '-';
  nameEl.textContent = c.name || TYPE_LABEL[c.type];
  const t = targetText(c);
  metaEl.textContent = [TYPE_LABEL[c.type].toUpperCase(), t.text, c.preWait > 0 ? `wait ${fmtTime(c.preWait)}` : '', THEN_LABEL[c.then]]
    .filter(Boolean).join('  ·  ');
  notesEl.textContent = c.notes || '';
  goBtn.disabled = false;
}

function setStandby(id, scroll = true) {
  standbyId = id;
  listEl.querySelectorAll('.cue-row.standby').forEach(r => r.classList.remove('standby'));
  const row = id ? listEl.querySelector(`.cue-row[data-id="${CSS.escape(id)}"]`) : null;
  if (row) row.classList.add('standby');
  if (scroll) scrollStandbyIntoView();
  renderStandby();
  if (inspectorOpen) buildInspector();
  updateWaveDock();
}

function renderAll() {
  renderHeader();
  renderCueList();
  renderStandby();
  if (inspectorOpen) buildInspector();
  renderPads();
  updateWaveDock();
  if (typeof normRenderMaster === 'function') normRenderMaster();   // normalize.js: this show's Normalize setting
  const ov = document.getElementById('chkOverlap');
  if (ov) ov.checked = overlapCues();
}

// ── Running state on rows (cheap, called from the frame loop) ─────────
let lastRunningKey = '';
function updateRunningRows(force) {
  const ids = new Set(engine.getRunning().map(r => r.cueId));
  for (const p of pending.values()) ids.add(p.cueId);
  const key = [...ids].sort().join('|');
  if (!force && key === lastRunningKey) return;
  lastRunningKey = key;
  listEl.querySelectorAll('.cue-row').forEach(r => r.classList.toggle('running', ids.has(r.dataset.id)));
}

function flashRowError(cueId) {
  const row = listEl.querySelector(`.cue-row[data-id="${CSS.escape(cueId)}"]`);
  if (!row) return;
  row.classList.remove('error');
  void row.offsetWidth;
  row.classList.add('error');
}

// ── Audio loading ─────────────────────────────────────────────────────
async function loadAudio(path) {
  if (!path || engine.hasBuffer(path) || loadState.get(path) === 'loading') return;
  loadState.set(path, 'loading');
  renderCueList();
  try {
    const bytes = await bridge.readMedia(path);
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    await engine.loadBuffer(path, ab);
    try { await normPrime(path); } catch (_) {}   // normalize.js: measured before it can play
    loadState.set(path, 'ready');
  } catch (err) {
    loadState.set(path, 'error');
    toast(`Couldn’t load “${baseName(path)}”: ${cleanErr(err)}`, 'err');
  }
  renderCueList();
  renderStandby();
  if (inspectorOpen) buildInspector();
  if (padsOpen) renderPadGrid();
  updateWaveDock();
}

function cleanErr(err) {
  const m = (err && err.message) || String(err);
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

function loadAllAudio() {
  // Files already known to be missing were reported once on open; don't toast them again
  const paths = new Set(audioOwners().filter(o => loadState.get(o.audio.path) !== 'error').map(o => o.audio.path));
  paths.forEach(p => loadAudio(p));
}

function pruneUnusedAudio() {
  const used = new Set(audioOwners().map(o => o.audio.path));
  engine.pruneBuffers(used);
  for (const p of [...loadState.keys()]) if (!used.has(p)) loadState.delete(p);
}

// ── Adding / deleting / moving cues ───────────────────────────────────
// Numbers for `count` new cues going in between two existing cues (by
// list position), so the list still reads in order and no existing cue's
// number changes (MiKallbook calls cues by number). Whole numbers when
// there's room (1 and 5 give 2, 3, 4), then tenths (1 and 2 give 1.5),
// then hundredths; at the end of the list, or with no room, the next whole
// numbers above the highest, as before.
function numbersBetween(prevNum, nextNum, count) {
  const taken = new Set(show.cues.map(c => String(c.number).trim()));
  const fmt = v => String(+v.toFixed(3));
  const a = parseFloat(prevNum), b = parseFloat(nextNum);
  const ok = list => list.length === count && list.every((v, i) => v > a && v < b && (i === 0 || v > list[i - 1]) && !taken.has(fmt(v)));
  if (Number.isFinite(b) && b > (Number.isFinite(a) ? a : 0)) {
    const lo = Number.isFinite(a) ? a : 0;
    // Whole numbers that fit
    const whole = [];
    for (let v = Math.floor(lo) + 1; v < b && whole.length < count; v++) whole.push(v);
    if (Number.isFinite(a) && ok(whole)) return whole.map(fmt);
    // Evenly spaced, rounded to tenths, then hundredths
    for (const d of [1, 2]) {
      const f = Math.pow(10, d);
      const list = Array.from({ length: count }, (_, i) => Math.round((lo + (b - lo) * (i + 1) / (count + 1)) * f) / f);
      if (Number.isFinite(a) ? ok(list) : list.every((v, i) => v > lo && v < b && (i === 0 || v > list[i - 1]) && !taken.has(fmt(v)))) return list.map(fmt);
    }
  }
  // End of the list, or no room: next whole numbers above the highest
  let n = parseFloat(nextNumber());
  return Array.from({ length: count }, () => String(n++));
}

function insertCues(cues) {
  if (!cues.length) return;
  let at = standbyIndex();
  at = at < 0 ? show.cues.length : at + 1;
  // Number them for where they go
  // Nearest numbered cues above and below (memos are often unnumbered)
  const isNum = c => Number.isFinite(parseFloat(c.number));
  let p = at - 1; while (p >= 0 && !isNum(show.cues[p])) p--;
  let q = at;     while (q < show.cues.length && !isNum(show.cues[q])) q++;
  const prevNum = p >= 0 ? show.cues[p].number : '';
  const nextNum = q < show.cues.length ? show.cues[q].number : '';
  const nums = nextNum !== '' ? numbersBetween(prevNum, nextNum, cues.length) : numbersBetween('', '', cues.length);
  cues.forEach((c, i) => { c.number = nums[i]; });
  show.cues.splice(at, 0, ...cues);
  markDirty();
  renderCueList();
  setStandby(cues[cues.length - 1].id);
}

async function addCue(type) {
  if (mode !== 'edit') return;
  if (type === 'audio') {
    const paths = await bridge.pickAudio();
    if (paths && paths.length) addAudioPaths(paths);
    return;
  }
  const c = makeCue(type);
  c.number = nextNumber();
  if (type === 'fade' || type === 'stop') {
    // Default the target to the nearest audio cue above the insert point
    const i = standbyIndex();
    for (let j = (i < 0 ? show.cues.length - 1 : i); j >= 0; j--) {
      if (show.cues[j].type === 'audio') {
        if (type === 'fade') c.fade.target = show.cues[j].id;
        else c.stop.target = show.cues[j].id;
        break;
      }
    }
  }
  if (type === 'midi') c.midi.sends = midiOutDefaultSends();   // one row per keyboard (midi-out.js)
  insertCues([c]);
  openInspector();
}

function addAudioPaths(paths) {
  const cues = [];
  for (const p of paths) {
    const c = makeCue('audio');
    c.audio.path = p;
    c.name = stripExt(baseName(p));
    cues.push(c);
  }
  // Number them in order, above the highest existing number
  let n = parseFloat(nextNumber());
  for (const c of cues) c.number = String(n++);
  insertCues(cues);
  cues.forEach(c => loadAudio(c.audio.path));
}

// Renumber the whole list 1, 2, 3… in its current order (Edit mode, asks
// first). Cues with no number stay unnumbered.
async function renumberCues() {
  if (mode !== 'edit' || !show.cues.length) return;
  const ans = await ask('Renumber every cue 1, 2, 3… in list order?',
    'Use this while building the show. Once MiKallbook or a calling script uses these cue numbers, renumbering changes what each number fires. Cues with no number stay unnumbered.',
    [{ label: 'Cancel', value: 'cancel' }, { label: 'Renumber', value: 'go', cls: 'mi-btn-go' }], 'cancel');
  if (ans !== 'go') return;
  let n = 1;
  for (const c of show.cues) if (String(c.number).trim() !== '') c.number = String(n++);
  markDirty();
  renderAll();
  toast(`Renumbered ${n - 1} cue${n === 2 ? '' : 's'}`, 'ok');
}

function deleteStandbyCue() { return deleteCue(standbyId); }   // the Delete key
// Delete one cue, after asking (the ✕ at the end of its row, or Delete for the Standby cue)
async function deleteCue(id) {
  if (mode !== 'edit') return;
  const c = cueById(id);
  if (!c) return;
  const refs = show.cues.filter(o =>
    (o.type === 'fade' && o.fade.target === c.id) || (o.type === 'stop' && o.stop.target === c.id));
  const detail = refs.length
    ? `${refs.length} other cue${refs.length === 1 ? '' : 's'} target${refs.length === 1 ? 's' : ''} it: ${refs.map(cueLabel).join(', ')}. They will show “target missing”.`
    : '';
  const ans = await ask(`Delete cue ${cueLabel(c)}?`, detail, [
    { label: 'Cancel', value: 'cancel' },
    { label: 'Delete', value: 'delete', cls: 'mi-btn-red' }
  ], 'cancel');
  if (ans !== 'delete') return;
  const i = indexOfId(c.id);
  engine.stopCue(c.id, 0);
  show.cues.splice(i, 1);
  pruneUnusedAudio();
  markDirty();
  const wasStandby = c.id === standbyId;
  const next = show.cues[i] || show.cues[i - 1] || null;
  renderCueList();
  if (wasStandby) { setStandby(next ? next.id : null); if (!next) closeInspector(); }
  else setStandby(standbyId, false);
}

function moveCue(id, toIndex) {
  const from = indexOfId(id);
  if (from < 0) return;
  const [c] = show.cues.splice(from, 1);
  if (toIndex > from) toIndex--;
  show.cues.splice(Math.max(0, Math.min(show.cues.length, toIndex)), 0, c);
  markDirty();
  renderCueList();
  setStandby(id, false);
}

// ── GO chain ──────────────────────────────────────────────────────────
async function go() {
  const now = performance.now();
  if (now - lastGoAt < GO_GUARD_MS) return;
  lastGoAt = now;
  // A Klick cue waiting at a hold point: GO releases it instead of firing
  if (typeof klickReleaseHold === 'function' && klickReleaseHold()) return;

  const i = standbyIndex();
  if (i < 0) return;
  engine.resume().catch(() => {});

  const btn = document.getElementById('btnGo');
  btn.classList.add('flash');
  setTimeout(() => btn.classList.remove('flash'), 180);

  // Standby moves past the whole continue/follow chain
  let j = i;
  while (j < show.cues.length - 1 && show.cues[j].then !== 'none') j++;
  const nextStandby = show.cues[j + 1] ? show.cues[j + 1].id : null;

  // A running click finishes its beat before this GO stops it (klick-engine.js, 2026-12-18)
  if (typeof engine.beginKlickHandoff === 'function') engine.beginKlickHandoff();
  goGiveWay(i, j);   // one cue at a time unless Allow Overlap is ticked (2026-12-07)
  fireCue(show.cues[i].id);
  setStandby(nextStandby);
}

// One cue at a time (Mike, 2026-12-07): unless the show's Allow Overlap box is
// ticked, a GO that plays an audio or Klick cue (anywhere in its Continue /
// Follow chain, cues i..j) first fades out the audio and Klick cues already
// playing, with no Follow from them, and drops their waiting pre-waits and
// follows. An audio cue fades with its own Fade out, else GO_GIVEWAY_FADE; a
// Klick cue stops at once as before, so two clicks never overlap in the in-ears.
// Fade, Stop, MIDI, MiKonsole and memo GOs leave what's playing alone. Pads and
// Preview are never touched. Double-click in Show mode (playNow) and Next Song
// already stop what's playing.
const GO_GIVEWAY_FADE = 1.0;
function goCanPlay(c) {
  if (c.type === 'audio') return !!(c.audio.path && engine.hasBuffer(c.audio.path));
  if (c.type === 'klick') return typeof klickHasTrack !== 'function' || !klickHasTrack(c) || !!klickTrackBuf(c);
  return false;
}
function overlapCues() { return !!(show.settings && show.settings.overlap); }
function goGiveWay(i, j) {
  if (overlapCues()) return;
  const plays = show.cues.slice(i, j + 1).some(goCanPlay);
  if (!plays) return;   // e.g. its file isn't loaded: the GO only shows the error, and what's playing keeps going
  for (const [token, p] of [...pending.entries()]) {
    const pc = cueById(p.cueId);
    if (pc && (pc.type === 'audio' || pc.type === 'klick')) { clearTimeout(p.timer); pending.delete(token); }
  }
  for (const inst of [...engine.instances.values()]) {
    if (inst.stopping) continue;
    const c = cueById(inst.cueId);
    if (!c || (c.type !== 'audio' && c.type !== 'klick')) continue;
    inst.followCueId = null;                 // no Follow from a cue that gave way
    const fade = c.type === 'klick' ? 0.05 : (c.audio && c.audio.fadeOut > 0 ? c.audio.fadeOut : GO_GIVEWAY_FADE);
    engine.stopInstance(inst.id, fade);
  }
}

function fireCue(id) {
  const c = cueById(id);
  if (!c) return;
  if (c.preWait > 0) {
    const token = pendingSeq++;
    const timer = setTimeout(() => {
      pending.delete(token);
      executeCue(id);
    }, c.preWait * 1000);
    pending.set(token, { cueId: id, kind: 'wait', t0: performance.now(), dur: c.preWait, timer });
    return;
  }
  executeCue(id);
}

function nextCueId(id) {
  const i = indexOfId(id);
  return i >= 0 && show.cues[i + 1] ? show.cues[i + 1].id : null;
}

function scheduleFollow(cueId, afterSec) {
  const target = nextCueId(cueId);
  if (!target) return;
  if (afterSec <= 0) { fireCue(target); return; }
  const token = pendingSeq++;
  const timer = setTimeout(() => { pending.delete(token); fireCue(target); }, afterSec * 1000);
  pending.set(token, { cueId: target, kind: 'follow', t0: performance.now(), dur: afterSec, timer });
}

function executeCue(id) {
  const c = cueById(id);
  if (!c) return;
  let audioInst = null;

  try {
    switch (c.type) {
      case 'audio': {
        if (!c.audio.path) throw new Error('No audio file chosen.');
        if (!engine.hasBuffer(c.audio.path)) {
          const st = loadState.get(c.audio.path);
          throw new Error(st === 'loading' ? 'Audio is still loading.' : 'Audio file isn’t loaded.');
        }
        audioInst = engine.play({
          cueId: c.id, path: c.audio.path, levelDb: normLevel(c),
          fadeIn: c.audio.fadeIn, fadeOut: c.audio.fadeOut,
          start: c.audio.start, end: c.audio.end, playCount: c.audio.playCount,
          fadeEachPass: !!c.audio.fadeEachPass
        });
        break;
      }
      case 'fade': {
        if (!cueById(c.fade.target)) throw new Error('Fade has no target cue.');
        engine.fadeCue(c.fade.target, normFadeLevel(cueById(c.fade.target), c.fade.level), c.fade.duration, c.fade.stopAtEnd);
        break;
      }
      case 'stop': {
        if (c.stop.target === 'all') engine.stopAll(c.stop.fade);
        else engine.stopCue(c.stop.target, c.stop.fade);
        break;
      }
      case 'klick': {
        const opts = klickPlayOpts(c);           // checks the track first, so a failed GO stops nothing
        klickStopRunning();                      // one click at a time: a new Klick cue stops the running one
        audioInst = engine.playKlick(opts);
        klickStarted(c, audioInst);
        break;
      }
      case 'midi':
        if (typeof klickMidiSongStarted === 'function') klickMidiSongStarted(c);   // klick-app.js: a MIDI song shows in Klick View
        midiOutFire(c); break;   // midi-out.js: Bank Select + Program Change per row
      case 'mikonsole': {
        let cmd;
        if (c.mk.action === 'go') cmd = { cmd: 'cueGo' };
        else if (Number.isInteger(c.mk.idx)) cmd = { cmd: 'goToCue', idx: c.mk.idx };
        else throw new Error('No MiKonsole cue chosen.');
        link.send(cmd).then(r => {
          if (!r.ok) { flashRowError(c.id); toast(`${cueLabel(c)}: ${r.reason}`, 'err'); }
        });
        break;
      }
      default: break;   // memo
    }
  } catch (err) {
    flashRowError(c.id);
    toast(`${cueLabel(c)}: ${err.message}`, 'err');
  }

  // Then: continue fires the next cue now; follow fires it when this one finishes
  if (c.then === 'continue') {
    const n = nextCueId(c.id);
    if (n) fireCue(n);
  } else if (c.then === 'follow') {
    if (audioInst) audioInst.followCueId = nextCueId(c.id);   // fired on natural end
    else scheduleFollow(c.id, (c.type === 'audio' || c.type === 'klick') ? 0 : cueRunTime(c));
  }
  updateRunningRows();
}

engine.onInstanceEnd = (inst, naturalEnd) => {
  if (naturalEnd && inst.followCueId) fireCue(inst.followCueId);
  updateRunningRows();
};

function cancelPending() {
  for (const p of pending.values()) clearTimeout(p.timer);
  pending.clear();
}

// Stop keeps your place (Mike, 2026-12-05): a track stopped before its end
// goes back on standby, so the next GO plays it again instead of moving on.
// A song wins over a sound effect playing with it; otherwise the latest started.
// instId: only that instance (a Playing item's Stop). Pads and Preview never count.
function stoppedTrackCueId(instId) {
  let best = null, bestSong = null;
  for (const inst of engine.instances.values()) {
    if (inst.stopping || (instId != null && inst.id !== instId)) continue;
    const c = cueById(inst.cueId);
    if (!c || (c.type !== 'audio' && c.type !== 'klick')) continue;
    if (!best || inst.id > best.id) best = inst;
    const song = typeof klickIsSong === 'function' ? klickIsSong(c) : (c.type === 'klick' || !!c.song);
    if (song && (!bestSong || inst.id > bestSong.id)) bestSong = inst;
  }
  const pick = bestSong || best;
  return pick ? pick.cueId : null;
}
function standbyStoppedTrack(cueId) {
  if (cueId && cueById(cueId)) setStandby(cueId);
}

function stopAllPressed() {
  const now = performance.now();
  const btn = document.getElementById('btnStopAll');
  const back = stoppedTrackCueId();   // before anything stops (a second, instant press finds none: already stopping)
  if (typeof klickMidiSongClear === 'function') klickMidiSongClear();   // klick-app.js
  cancelPending();
  stopPreview(0);
  if (now < panicArmedUntil) {
    engine.stopAll(0);
    panicArmedUntil = 0;
    btn.classList.remove('armed');
    standbyStoppedTrack(back);
    return;
  }
  engine.stopAll(PANIC_FADE_SEC);
  standbyStoppedTrack(back);
  panicArmedUntil = now + PANIC_ARM_MS;
  btn.classList.add('armed');
  setTimeout(() => { if (performance.now() >= panicArmedUntil) btn.classList.remove('armed'); }, PANIC_ARM_MS + 20);
}

// ── Playing panel + meters (frame loop) ───────────────────────────────
const playingEl = document.getElementById('playingList');
const playingItems = new Map();   // key -> element

function typeColor(type) {
  return getComputedStyle(document.documentElement).getPropertyValue(
    { audio: '--t-audio', fade: '--t-fade', stop: '--t-stop', memo: '--t-memo', mikonsole: '--t-mk', klick: '--t-klick', midi: '--t-midi' }[type] || '--t-memo').trim();
}

// Now Playing (above GO): the most recently started sound, in the column's
// biggest text; Standby sits under it (Mike, 2026-11-14). Written only when
// something shown changes, since this runs every frame.
const npBox = document.getElementById('npBox');
const npNumEl = document.getElementById('npNum');
const npNameEl = document.getElementById('npName');
const npMetaEl = document.getElementById('npMeta');
let npShown = null;
function renderNowPlaying(items) {
  const inst = items.filter(it => it.kind === 'inst');
  const it = inst[inst.length - 1];               // instances come in start order
  const more = inst.length - 1;
  const num = it ? String(it.num || '') : '';
  const name = it ? it.name : 'Nothing playing';
  const meta = it ? [it.time, more > 0 ? `+${more} more` : ''].filter(Boolean).join('  ·  ') : '';
  const key = [num, name, meta, it && it.stopping ? 's' : ''].join('\u0000');
  if (key === npShown) return;
  npShown = key;
  npNumEl.textContent = num;
  npNameEl.textContent = name;
  npMetaEl.textContent = meta;
  npBox.classList.toggle('np-idle', !it);
  npBox.classList.toggle('np-stopping', !!(it && it.stopping));
}

function updatePlaying() {
  const items = [];
  for (const r of engine.getRunning()) {
    const c = cueById(r.cueId);
    const pad = c ? null : padById(r.cueId);
    items.push({
      key: 'i' + r.id, kind: 'inst', instId: r.id,
      num: c ? c.number : pad ? PAD_KEYS[padIndex(pad)] : '',
      name: c ? (c.name || TYPE_LABEL[c.type]) : pad ? (pad.name || 'Pad') : '(deleted cue)',
      type: c ? c.type : 'audio',
      time: klickPlayingText(r) || (r.infinite ? `${fmtTime(r.elapsed)}  loop` : `-${fmtTime(r.remaining)}`),
      progress: r.progress, stopping: r.stopping, waiting: false
    });
  }
  const now = performance.now();
  for (const [token, p] of pending) {
    const c = cueById(p.cueId);
    const left = Math.max(0, p.dur - (now - p.t0) / 1000);
    items.push({
      key: 'w' + token, kind: 'wait', token,
      num: c ? c.number : '', name: c ? (c.name || TYPE_LABEL[c.type]) : '',
      type: c ? c.type : 'memo',
      time: `${p.kind === 'wait' ? 'wait' : 'next'} ${fmtTime(left)}`,
      progress: p.dur > 0 ? 1 - left / p.dur : 1, stopping: false, waiting: true
    });
  }

  const seen = new Set();
  for (const it of items) {
    seen.add(it.key);
    let el = playingItems.get(it.key);
    if (!el) {
      el = document.createElement('div');
      el.className = 'play-item';
      el.innerHTML = `<div class="stripe"></div>
        <div class="pi-top"><span class="pi-num"></span><span class="pi-name"></span><span class="pi-time"></span></div>
        <button class="pi-stop">Stop</button>
        <div class="pi-bar"><div class="pi-fill"></div></div>`;
      const color = typeColor(it.type);
      el.querySelector('.stripe').style.background = color;
      el.querySelector('.pi-fill').style.background = color;
      el.querySelector('.pi-stop').addEventListener('click', () => {
        if (it.kind === 'inst') { const back = stoppedTrackCueId(it.instId); engine.stopInstance(it.instId, ITEM_STOP_FADE); standbyStoppedTrack(back); }
        else { const p = pending.get(it.token); if (p) { clearTimeout(p.timer); pending.delete(it.token); } }
      });
      playingItems.set(it.key, el);
      playingEl.appendChild(el);
    }
    el.querySelector('.pi-num').textContent = it.num;
    el.querySelector('.pi-name').textContent = it.name;
    el.querySelector('.pi-time').textContent = it.time;
    el.querySelector('.pi-fill').style.width = (Math.max(0, Math.min(1, it.progress)) * 100).toFixed(1) + '%';
    el.classList.toggle('stopping', it.stopping);
    el.classList.toggle('waiting', it.waiting);
  }
  for (const [key, el] of playingItems) {
    if (!seen.has(key)) { el.remove(); playingItems.delete(key); }
  }

  let empty = playingEl.querySelector('.playing-empty');
  if (!items.length && !empty) {
    empty = document.createElement('div');
    empty.className = 'playing-empty';
    empty.textContent = 'Nothing playing';
    playingEl.appendChild(empty);
  } else if (items.length && empty) {
    empty.remove();
  }
  document.getElementById('playingCount').textContent = items.length ? String(items.length) : '';
  renderNowPlaying(items);
}

const meterFill = [document.getElementById('meterL'), document.getElementById('meterR')];
const meterPeak = [document.getElementById('peakL'), document.getElementById('peakR')];
const peakHold = [{ v: 0, t: 0 }, { v: 0, t: 0 }];

function meterPct(lin) {
  if (lin <= 0) return 0;
  const db = 20 * Math.log10(lin);
  return Math.max(0, Math.min(1, (db + 60) / 60));
}

function updateMeters() {
  const peaks = engine.getMeters();
  const now = performance.now();
  peaks.forEach((p, i) => {
    const pct = meterPct(p);
    meterFill[i].style.width = (pct * 100).toFixed(1) + '%';
    const h = peakHold[i];
    if (pct >= h.v || now - h.t > 1500) { h.v = pct; h.t = now; }
    meterPeak[i].style.left = `calc(${(h.v * 100).toFixed(1)}% - 2px)`;
    meterPeak[i].style.opacity = h.v > 0.01 ? '0.9' : '0';
  });
}

let frameCount = 0;
function frame() {
  updateMeters();
  if (frameCount++ % 3 === 0) {   // ~20 Hz is plenty for text and bars
    updatePlaying();
    updateRunningRows();
    updatePadStates();
  }
  updateWavePlayheads();
  if (typeof klickFrame === 'function') klickFrame();   // klick-app.js
  requestAnimationFrame(frame);
}

// ── Inspector ─────────────────────────────────────────────────────────
const inspEl  = document.getElementById('inspector');
const inspBody = document.getElementById('inspBody');

function openInspector() {
  if (mode !== 'edit' || !cueById(standbyId)) return;
  closePads();
  closeFs();
  inspectorOpen = true;
  inspEl.classList.add('open');
  buildInspector();
}
function closeInspector() {
  inspectorOpen = false;
  inspEl.classList.remove('open');
}

function optionList(options, selected) {
  return options.map(o => `<option value="${esc(o.value)}"${String(o.value) === String(selected) ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
}

function audioCueOptions(exceptId) {
  return show.cues.filter(c => c.type === 'audio' && c.id !== exceptId).map(c => ({ value: c.id, label: cueLabel(c) }));
}

function buildInspector() {
  const c = cueById(standbyId);
  if (!c) { closeInspector(); return; }
  // Don't rebuild under the user's cursor while they type
  const active = document.activeElement;
  if (active && inspBody.contains(active) && isField(active) && inspBody.dataset.cue === c.id) return;
  inspBody.dataset.cue = c.id;
  document.getElementById('inspNum').textContent = c.number || '';

  let typeHtml = '';
  if (c.type === 'audio') {
    const buf = engine.getBuffer(c.audio.path);
    const fileLen = buf ? fmtTime(buf.duration) : (loadState.get(c.audio.path) === 'loading' ? 'loading…' : '-');
    typeHtml = `
      <div class="insp-section"><div class="insp-section-title">Audio</div>
        <div class="f-row"><span class="mi-label">File</span><div class="f-file">${esc(c.audio.path || '(none)')}</div></div>
        <div class="f-note">File length ${fileLen}. Saving copies it into the show folder.</div>
        ${creditNote(c)}
        <div class="insp-btn-row" style="margin:0 0 12px 120px"><button class="mi-btn" data-action="choose-file">Choose File…</button></div>
        <div class="f-row"><span class="mi-label">Level</span>
          <div class="f-inline">
            <input class="mi-input" type="number" step="0.5" min="-60" max="12" data-f="audio.level" value="${c.audio.level}">
            <input type="range" min="-60" max="12" step="0.5" data-f="audio.level" value="${c.audio.level}">
          </div></div>
        <div class="f-note">${c.audio.normalize ? 'dB, added to Normalize. 0 = matched loudness' : 'dB. 0 = file as recorded'}, -60 = silent.</div>
        ${normRowHtml(c)}
        <div class="f-row"><span class="mi-label">Fade in</span><div class="f-inline"><input class="mi-input" type="number" step="0.1" min="0" data-f="audio.fadeIn" value="${c.audio.fadeIn}"><span class="mi-label">sec</span></div></div>
        <div class="f-row"><span class="mi-label">Fade out</span><div class="f-inline"><input class="mi-input" type="number" step="0.1" min="0" data-f="audio.fadeOut" value="${c.audio.fadeOut}"><span class="mi-label">sec, before the end</span></div></div>
        <div class="f-row"><span class="mi-label">Start at</span><div class="f-inline"><input class="mi-input" type="number" step="0.1" min="0" data-f="audio.start" value="${c.audio.start}"><span class="mi-label">sec into the file</span></div></div>
        <div class="f-row"><span class="mi-label">End at</span><div class="f-inline"><input class="mi-input" type="number" step="0.1" min="0" data-f="audio.end" value="${c.audio.end ?? ''}" placeholder="end"><span class="mi-label">sec (blank = end)</span></div></div>
        <div class="f-row"><span class="mi-label">Play count</span><div class="f-inline"><input class="mi-input" type="number" step="1" min="0" data-f="audio.playCount" value="${c.audio.playCount}"><label class="f-check"><input type="checkbox" data-f="audio.fadeEachPass" ${c.audio.fadeEachPass ? 'checked' : ''}> Include Fade In/Out</label></div></div>
        <div class="f-note">0 = loop until stopped. Include Fade In/Out fades out and back in at every repeat.</div>
        <div class="f-row"><span class="mi-label">Song</span>
          <label class="f-check"><input type="checkbox" data-f="song" ${c.song ? 'checked' : ''}> A song in the set list</label></div>
        <div class="f-note">Klick View shows a song as Next and while it plays (no click), and Next Song stops on it. Leave sound effects unticked.</div>
      </div>`;
  } else if (c.type === 'fade') {
    const silent = c.fade.level <= SILENCE_DB;
    typeHtml = `
      <div class="insp-section"><div class="insp-section-title">Fade</div>
        <div class="f-row"><span class="mi-label">Target cue</span>
          <select class="mi-select" data-f="fade.target"><option value="">(choose)</option>${optionList(audioCueOptions(c.id), c.fade.target)}</select></div>
        <div class="f-row"><span class="mi-label">Fade to</span>
          <label class="f-check"><input type="checkbox" data-f="fade.silent" ${silent ? 'checked' : ''}> Silence</label></div>
        <div class="f-row"${silent ? ' style="display:none"' : ''}><span class="mi-label">Level</span>
          <div class="f-inline">
            <input class="mi-input" type="number" step="0.5" min="-59.5" max="12" data-f="fade.level" value="${silent ? -20 : c.fade.level}">
            <input type="range" min="-59.5" max="12" step="0.5" data-f="fade.level" value="${silent ? -20 : c.fade.level}">
          </div></div>
        ${!silent && normOwnerIsOn(cueById(c.fade.target)) ? '<div class="f-note">The target is normalized: this level is relative to its matched loudness, like its own Level.</div>' : ''}
        <div class="f-row"><span class="mi-label">Duration</span><div class="f-inline"><input class="mi-input" type="number" step="0.1" min="0" data-f="fade.duration" value="${c.fade.duration}"><span class="mi-label">sec</span></div></div>
        <div class="f-row"><span class="mi-label">When done</span>
          <label class="f-check"><input type="checkbox" data-f="fade.stopAtEnd" ${c.fade.stopAtEnd ? 'checked' : ''}> Stop the target cue</label></div>
      </div>`;
  } else if (c.type === 'stop') {
    typeHtml = `
      <div class="insp-section"><div class="insp-section-title">Stop</div>
        <div class="f-row"><span class="mi-label">Stop</span>
          <select class="mi-select" data-f="stop.target">${optionList([{ value: 'all', label: 'All cues' }, ...audioCueOptions(c.id)], c.stop.target)}</select></div>
        <div class="f-row"><span class="mi-label">Fade out</span><div class="f-inline"><input class="mi-input" type="number" step="0.1" min="0" data-f="stop.fade" value="${c.stop.fade}"><span class="mi-label">sec (0 = cut)</span></div></div>
      </div>`;
  } else if (c.type === 'mikonsole') {
    const list = link.cueList();
    let cueField;
    if (list.length) {
      const opts = list.map(x => ({ value: x.idx, label: `#${x.idx + 1}  ${x.label}` }));
      const known = opts.some(o => o.value === c.mk.idx);
      if (!known && Number.isInteger(c.mk.idx)) opts.unshift({ value: c.mk.idx, label: `#${c.mk.idx + 1}  ${c.mk.label} (not in MiKonsole’s list now)` });
      cueField = `<select class="mi-select" data-f="mk.idx"><option value="">(choose)</option>${optionList(opts, c.mk.idx)}</select>`;
    } else {
      cueField = `<div class="f-file">${Number.isInteger(c.mk.idx) ? esc(`#${c.mk.idx + 1}  ${c.mk.label}`) : '(none chosen)'}</div>`;
    }
    const linkNote = link.status === 'linked'
      ? 'Cue list is live from MiKonsole.'
      : link.status === 'relay'
        ? 'MiKonsole is running. To load its cue list, open Phone Remote in MiKonsole and click Connect.'
        : 'MiKonsole isn’t running. Start it and connect its Phone Remote to load the cue list.';
    typeHtml = `
      <div class="insp-section"><div class="insp-section-title">MiKonsole</div>
        <div class="f-row"><span class="mi-label">Action</span>
          <select class="mi-select" data-f="mk.action">${optionList([{ value: 'goto', label: 'Go to a specific cue' }, { value: 'go', label: 'GO (next cue in MiKonsole)' }], c.mk.action)}</select></div>
        ${c.mk.action === 'goto' ? `<div class="f-row"><span class="mi-label">Cue</span>${cueField}</div>` : ''}
        <div class="f-note">${esc(linkNote)}</div>
        ${c.mk.action === 'go' ? '<div class="f-note">“Go to” is safer: it always lands on the right lighting cue, even if MiKonsole’s place in its list has drifted.</div>' : ''}
        <div class="insp-btn-row" style="margin-left:120px"><button class="mi-btn" data-action="refresh-mk">Refresh</button></div>
      </div>`;
  }

  else if (c.type === 'klick') typeHtml = klickInspectorHtml(c);
  else if (c.type === 'midi') typeHtml = midiOutInspectorHtml(c);   // midi-out.js

  const thenOpts = [{ value: 'none', label: 'Wait for GO' }, { value: 'continue', label: 'Continue: start next cue now' }, { value: 'follow', label: 'Follow: start next cue when this ends' }];
  inspBody.innerHTML = `
    <div class="insp-section"><div class="insp-section-title"><span class="chip t-${c.type}" style="margin-right:8px">${TYPE_LABEL[c.type]}</span>Cue</div>
      <div class="f-row"><span class="mi-label">Number</span><input class="mi-input" data-f="number" value="${esc(c.number)}"></div>
      <div class="f-row"><span class="mi-label">Name</span><input class="mi-input" data-f="name" value="${esc(c.name)}"></div>
      <div class="f-row"><span class="mi-label">Pre-wait</span><div class="f-inline"><input class="mi-input" type="number" step="0.1" min="0" data-f="preWait" value="${c.preWait}"><span class="mi-label">sec after GO</span></div></div>
      <div class="f-row"><span class="mi-label">Then</span><select class="mi-select" data-f="then">${optionList(thenOpts, c.then)}</select></div>
      <div class="f-row"><span class="mi-label">Notes</span><textarea class="mi-input" data-f="notes" placeholder="Shown under Standby">${esc(c.notes)}</textarea></div>
    </div>
    ${typeHtml}`;
}

function applyField(c, f, el) {
  const v = el.type === 'checkbox' ? el.checked : el.value;
  switch (f) {
    case 'number':  c.number = String(v).trim(); break;
    case 'name':    c.name = String(v); break;
    case 'notes':   c.notes = String(v); break;
    case 'preWait': c.preWait = num(v, 0, 0); break;
    case 'then':    c.then = v; break;
    case 'song':    c.song = !!v; break;

    case 'audio.level':     c.audio.level = Math.min(12, num(v, 0, SILENCE_DB)); break;
    case 'audio.fadeIn':    c.audio.fadeIn = num(v, 0, 0); break;
    case 'audio.fadeOut':   c.audio.fadeOut = num(v, 0, 0); break;
    case 'audio.start':     c.audio.start = num(v, 0, 0); break;
    case 'audio.end':       c.audio.end = v === '' ? null : num(v, null, 0); break;
    case 'audio.playCount': c.audio.playCount = Math.floor(num(v, 1, 0)); break;
    case 'audio.fadeEachPass': c.audio.fadeEachPass = !!v; break;
    case 'audio.normalize': c.audio.normalize = !!v; return 'rebuild';   // normalize.js

    case 'fade.target':    c.fade.target = v || null; break;
    case 'fade.silent':    c.fade.level = v ? SILENCE_DB : -20; return 'rebuild';
    case 'fade.level':     c.fade.level = Math.min(12, num(v, -20, -59.5)); break;
    case 'fade.duration':  c.fade.duration = num(v, 0, 0); break;
    case 'fade.stopAtEnd': c.fade.stopAtEnd = !!v; break;

    case 'stop.target': c.stop.target = v || 'all'; break;
    case 'stop.fade':   c.stop.fade = num(v, 0, 0); break;

    case 'mk.action': c.mk.action = v === 'go' ? 'go' : 'goto'; return 'rebuild';
    case 'pad.mode':  c.mode = v === 'toggle' ? 'toggle' : 'play'; break;
    case 'mk.idx': {
      const idx = parseInt(v, 10);
      if (Number.isInteger(idx)) {
        c.mk.idx = idx;
        const hit = link.cueList().find(x => x.idx === idx);
        if (hit) c.mk.label = hit.label;
      } else { c.mk.idx = null; c.mk.label = ''; }
      break;
    }
    default:
      if (f.startsWith('klick.')) return applyKlickField(c, f, v);
      if (f.startsWith('midi.')) return applyMidiField(c, f, v);    // midi-out.js
      break;
  }
  return null;
}

function onInspectorInput(e) {
  const el = e.target;
  const f = el.dataset && el.dataset.f;
  if (!f) return;
  const c = cueById(inspBody.dataset.cue);
  if (!c || mode !== 'edit') return;
  const r = applyField(c, f, el);
  // Keep a number box and its slider in step
  inspBody.querySelectorAll(`[data-f="${f}"]`).forEach(o => { if (o !== el && o.type !== 'checkbox') o.value = el.value; });
  if (f === 'number') document.getElementById('inspNum').textContent = c.number;
  markDirty();
  renderCueList();
  renderStandby();
  if (f.startsWith('audio.')) { updateWaveDock(); liveUpdate(c); }
  if (r === 'rebuild') { document.activeElement && document.activeElement.blur(); buildInspector(); }
}

async function onInspectorClick(e) {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const c = cueById(inspBody.dataset.cue);
  if (!c) return;
  if (btn.dataset.action === 'choose-file') {
    const paths = await bridge.pickAudio();
    if (!paths || !paths.length) return;
    const oldName = stripExt(baseName(c.audio.path));
    c.audio.path = paths[0];
    delete c.credit;
    if (!c.name || c.name === oldName) c.name = stripExt(baseName(paths[0]));
    pruneUnusedAudio();
    markDirty();
    stopPreview(0);
    renderCueList(); renderStandby(); buildInspector(); updateWaveDock();
    loadAudio(c.audio.path);
  } else if (btn.dataset.action.startsWith('klick-')) {
    klickInspectorAction(c, btn.dataset.action, btn);
  } else if (btn.dataset.action.startsWith('midi-')) {
    midiOutInspectorAction(c, btn.dataset.action);   // midi-out.js
  } else if (btn.dataset.action === 'refresh-mk') {
    buildInspector();
    if (link.status !== 'linked') toast(link.status === 'off' ? 'MiKonsole isn’t running.' : 'Connect MiKonsole’s Phone Remote to get its cue list.', 'err');
  }
}

// ── Show files ────────────────────────────────────────────────────────
function serializeShow() {
  return JSON.parse(JSON.stringify(show));
}

async function askToSave() {
  if (!dirty) return 'discard';
  const ans = await ask(`Save changes to “${show.name || 'Untitled Show'}”?`, 'Your changes will be lost if you don’t save them.', [
    { label: 'Cancel', value: 'cancel' },
    { label: 'Don’t Save', value: 'discard' },
    { label: 'Save', value: 'save', cls: 'mi-btn-go' }
  ], 'cancel');
  if (ans === 'save') return (await saveShow(false)) ? 'saved' : 'cancel';
  return ans;
}

async function saveShow(saveAs) {
  let r;
  try {
    r = await bridge.saveShow(serializeShow(), saveAs ? null : showPath);
  } catch (err) {
    toast('Save failed: ' + cleanErr(err), 'err');
    return false;
  }
  if (!r || r.canceled) return false;
  if (r.error) { toast(r.error, 'err'); return false; }

  // Point cues (and loaded audio) at the copies in the show folder
  const map = r.pathMap || {};
  for (const c of show.cues) {
    if ((c.type === 'audio' || c.type === 'klick') && c.audio && c.audio.path && map[c.audio.path] && map[c.audio.path] !== c.audio.path) {
      const oldP = c.audio.path, newP = map[oldP];
      const buf = engine.getBuffer(oldP);
      if (buf && !engine.hasBuffer(newP)) engine.buffers.set(newP, buf);
      if (loadState.has(oldP)) loadState.set(newP, loadState.get(oldP));
      for (const inst of engine.instances.values()) if (inst.path === oldP) inst.path = newP;
      c.audio.path = newP;
    }
  }
  pruneUnusedAudio();

  showPath = r.showPath;
  show.name = stripExt(baseName(showPath));
  dirty = false;
  renderAll();
  if (r.missing && r.missing.length) {
    ask('Saved, but some audio files were missing', 'These were not copied into the show folder:\n\n' + r.missing.map(baseName).join('\n'),
      [{ label: 'OK', value: 'ok' }], 'ok');
  } else {
    toast('Saved', 'ok');
  }
  const sb = document.getElementById('btnSave');
  sb.classList.add('flash');
  setTimeout(() => sb.classList.remove('flash'), 400);
  return true;
}

function resetRuntime() {
  cancelPending();
  engine.stopAll(0);
  stopPreview(0);
}

// New asks first, on the start screen (2026.01 step 2)
function newShowCmd() { showStart(true); }

// The start screen's New
async function startNewShow() {
  if ((await askToSave()) === 'cancel') return false;
  hideStart();
  resetRuntime();
  show = newShow();
  showPath = null;
  dirty = false;
  closeInspector();
  pruneUnusedAudio();
  selectedPadId = null;
  standbyId = null;
  renderAll();
  applySavedOutput();
}

async function openShowCmd() {
  if ((await askToSave()) === 'cancel') return;
  let r;
  try { r = await bridge.openShow(); } catch (err) { toast('Open failed: ' + cleanErr(err), 'err'); return; }
  await loadOpenedShow(r);
}
// A file from the start screen's Recent list
async function openRecent(p) {
  if ((await askToSave()) === 'cancel') return;
  let r;
  try { r = await bridge.openPath(p); } catch (err) { toast('Open failed: ' + cleanErr(err), 'err'); return; }
  if (r && r.error) renderStart();                    // it may have gone: list again
  await loadOpenedShow(r);
}
async function loadOpenedShow(r) {
  if (!r || r.canceled) return;
  if (r.error) { toast(r.error, 'err'); return; }
  hideStart();

  resetRuntime();
  const s = r.show;
  show = {
    format: 'micue', version: 1,
    name: stripExt(baseName(r.showPath)),
    settings: Object.assign({ outputLabel: '' }, s.settings || {}),
    cues: s.cues.map(normalizeCue),
    pads: normalizePads(s.pads)
  };
  showPath = r.showPath;
  dirty = false;
  closeInspector();
  pruneUnusedAudio();
  for (const o of audioOwners()) if (r.missing && r.missing.includes(o.audio.path)) loadState.set(o.audio.path, 'error');
  selectedPadId = null;
  standbyId = show.cues[0] ? show.cues[0].id : null;
  if (r.converted) {
    markDirty();   // nothing is written until Save: then <Name>.mikue goes beside the old file
    toast(`Older show (.micue) opened. Save writes it as ${baseName(showPath)}; the old .micue file is kept.`, 'note');
  }
  renderAll();
  scrollStandbyIntoView();
  loadAllAudio();
  applySavedOutput();
  if (r.missing && r.missing.length) {
    ask('Some audio files are missing', 'These files could not be found:\n\n' + r.missing.join('\n') +
      '\n\nSelect each cue (or pad) and use Choose File… to point it at the file again.', [{ label: 'OK', value: 'ok' }], 'ok');
  }
}

async function exitCmd() {
  if (dirty) {
    if ((await askToSave()) === 'cancel') return;
  } else {
    // Nothing to save: still confirm, so a stray click can't end the show (same as MiKonsole)
    const ok = await ask('Exit MiKue?', 'Are you sure you want to exit?', [
      { label: 'Cancel', value: false },
      { label: 'Exit', value: true, cls: 'mi-btn-exit' }
    ], false);
    if (!ok) return;
  }
  resetRuntime();
  bridge.quit();
}

// ── Output device ─────────────────────────────────────────────────────
const outSel = document.getElementById('outputSelect');
let outputs = [];

function readPrefLabel() {
  try { return localStorage.getItem('micue.outputLabel') || ''; } catch (_) { return ''; }
}
function writePrefLabel(label) {
  try { localStorage.setItem('micue.outputLabel', label); } catch (_) {}
}

async function refreshOutputs() {
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    outputs = devs.filter(d => d.kind === 'audiooutput' && d.deviceId !== 'communications');
  } catch (_) {
    outputs = [];
  }
  const current = outSel.value;
  outSel.innerHTML = outputs.length
    ? outputs.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || (d.deviceId === 'default' ? 'System default' : `Output ${i + 1}`))}</option>`).join('')
    : '<option value="default">System default</option>';
  if ([...outSel.options].some(o => o.value === current)) outSel.value = current;
  fillPreviewSelect();
  if (typeof klickFillRoute === 'function') klickFillRoute();   // klick-app.js
}

async function setOutput(deviceId, quiet) {
  try {
    await engine.setOutputDevice(deviceId === 'default' ? '' : deviceId);
    outSel.value = deviceId;
    return true;
  } catch (err) {
    if (!quiet) toast('Couldn’t switch output: ' + cleanErr(err), 'err');
    return false;
  }
}

// Match by device name: device IDs aren't stable between machines
async function applySavedOutput() {
  await refreshOutputs();
  const want = (show.settings && show.settings.outputLabel) || readPrefLabel();
  if (!want) { await setOutput('default', true); if (typeof klickApplyRoute === 'function') await klickApplyRoute(); return; }
  const hit = outputs.find(d => d.label === want);
  if (hit) {
    await setOutput(hit.deviceId, true);
  } else {
    await setOutput('default', true);
    if (show.settings && show.settings.outputLabel) toast(`Output “${want}” isn’t connected. Using the system default.`, 'err');
  }
  if (typeof klickApplyRoute === 'function') await klickApplyRoute();   // klick-app.js
}

outSel.addEventListener('change', async () => {
  const id = outSel.value;
  if (await setOutput(id)) {
    const d = outputs.find(o => o.deviceId === id);
    const label = d ? d.label : '';
    show.settings.outputLabel = label;
    writePrefLabel(label);
    markDirty();
    if (previewSel.value === SAME_AS_OUT) applyPreviewOutput(true);
  }
});
if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
  navigator.mediaDevices.addEventListener('devicechange', () => refreshOutputs());
}

// ── MiKonsole status ──────────────────────────────────────────────────
function renderLinkStatus() {
  const el = document.getElementById('mkStatus');
  const txt = document.getElementById('mkStatusText');
  el.classList.remove('ok', 'warn', 'err');
  if (link.status === 'linked') {
    el.classList.add('ok');
    const cur = link.currentCueLabel();
    txt.textContent = `MiKonsole: linked${cur ? ' · ' + cur : ''}`;
  } else if (link.status === 'relay') {
    el.classList.add('warn');
    txt.textContent = 'MiKonsole: remote not connected';
  } else {
    txt.textContent = 'MiKonsole: off';
  }
}
link.onChange = (_l, was) => {
  renderLinkStatus();
  const c = cueById(standbyId);
  // Refresh a MiKonsole cue's picker when the link first comes up
  if (inspectorOpen && c && c.type === 'mikonsole' && was !== 'linked') buildInspector();
};

// ── Mode ──────────────────────────────────────────────────────────────
function setMode(m) {
  const was = mode;
  mode = m;
  if (was === 'show' && m === 'edit') stopRepeatingPads();   // 2026-12-07
  document.body.classList.toggle('show-mode', m === 'show');
  document.getElementById('btnEditMode').classList.toggle('on', m === 'edit');
  document.getElementById('btnShowMode').classList.toggle('on', m === 'show');
  if (m === 'show') { closeInspector(); closeFs(); stopPreview(0); }
  renderCueList();
  renderPads();
  updateWaveDock();
}

// ── Modal + toasts ────────────────────────────────────────────────────
let modalResolve = null;
let modalCancel = null;

function ask(message, detail, buttons, cancelValue) {
  return new Promise(resolve => {
    document.getElementById('modalMsg').textContent = message;
    document.getElementById('modalDetail').textContent = detail || '';
    const box = document.getElementById('modalBtns');
    box.innerHTML = '';
    buttons.forEach((b, i) => {
      const el = document.createElement('button');
      el.className = 'mi-btn ' + (b.cls || '');
      if (b.cls === 'mi-btn-go') el.style.padding = '9px 18px';
      el.textContent = b.label;
      el.addEventListener('click', () => closeModal(b.value));
      box.appendChild(el);
      if (i === buttons.length - 1) setTimeout(() => el.focus({ preventScroll: true }), 0);
    });
    modalResolve = resolve;
    modalCancel = cancelValue;
    document.getElementById('modalOverlay').classList.add('open');
  });
}
function closeModal(value) {
  document.getElementById('modalOverlay').classList.remove('open');
  const r = modalResolve;
  modalResolve = null;
  if (r) r(value);
}
function modalOpen() { return !!modalResolve; }

function toast(msg, kind) {
  const el = document.createElement('div');
  el.className = 'toast' + (kind ? ' ' + kind : '');
  el.textContent = msg;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'err' || kind === 'note' ? 6000 : 2500);   // note: plain look, stays longer
}

// ── Drag and drop: reorder rows, drop audio files ─────────────────────
let dragId = null;

listEl.addEventListener('dragstart', e => {
  const row = e.target.closest('.cue-row');
  if (!row || mode !== 'edit') { e.preventDefault(); return; }
  dragId = row.dataset.id;
  row.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragId);
});
listEl.addEventListener('dragend', () => {
  dragId = null;
  listEl.querySelectorAll('.dragging, .drop-above, .drop-below').forEach(r => r.classList.remove('dragging', 'drop-above', 'drop-below'));
  listEl.classList.remove('drop-target');
});
listEl.addEventListener('dragover', e => {
  const files = e.dataTransfer.types.includes('Files');
  if (mode !== 'edit' || (!dragId && !files)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = files ? 'copy' : 'move';
  listEl.querySelectorAll('.drop-above, .drop-below').forEach(r => r.classList.remove('drop-above', 'drop-below'));
  if (files) { listEl.classList.add('drop-target'); return; }
  const row = e.target.closest('.cue-row');
  if (row && row.dataset.id !== dragId) {
    const rect = row.getBoundingClientRect();
    row.classList.add(e.clientY < rect.top + rect.height / 2 ? 'drop-above' : 'drop-below');
  }
});
listEl.addEventListener('dragleave', e => {
  if (!listEl.contains(e.relatedTarget)) listEl.classList.remove('drop-target');
});
listEl.addEventListener('drop', e => {
  if (mode !== 'edit') return;
  e.preventDefault();
  listEl.classList.remove('drop-target');
  if (e.dataTransfer.files && e.dataTransfer.files.length && !dragId) {
    const ok = /\.(wav|mp3|ogg|flac|m4a|aac|opus|webm)$/i;
    const paths = [...e.dataTransfer.files].map(f => bridge.pathForFile(f)).filter(p => p && ok.test(p));
    if (paths.length) addAudioPaths(paths);
    else toast('Only audio files can be dropped here (WAV, MP3, OGG, FLAC, M4A).', 'err');
    return;
  }
  if (!dragId) return;
  const row = e.target.closest('.cue-row');
  let to = show.cues.length;
  if (row) {
    const i = indexOfId(row.dataset.id);
    const rect = row.getBoundingClientRect();
    to = e.clientY < rect.top + rect.height / 2 ? i : i + 1;
  }
  const id = dragId;
  dragId = null;
  moveCue(id, to);
});

// ── Wiring ────────────────────────────────────────────────────────────
// The ✕ at the end of a row deletes that cue (Edit mode). It doesn't put the cue on Standby first.
listEl.addEventListener('click', e => {
  const x = e.target.closest('[data-del]');
  if (!x) return;
  e.stopPropagation();
  deleteCue(x.dataset.del);
}, true);
listEl.addEventListener('dblclick', e => { if (e.target.closest('[data-del]')) e.stopPropagation(); }, true);
listEl.addEventListener('click', e => {
  const row = e.target.closest('.cue-row');
  if (row) setStandby(row.dataset.id, false);
});
listEl.addEventListener('dblclick', e => {
  const row = e.target.closest('.cue-row');
  if (!row) return;
  const c = cueById(row.dataset.id);
  if (mode === 'show' && c && c.type === 'audio') { playNow(c.id); return; }   // Show mode: play it now (Klick cues: klick-app.js)
  setStandby(row.dataset.id, false);
  openInspector();
});

// Show mode double-click on an audio cue (Mike, 2026-12-05): stop what's
// playing and fire this cue at once, as GO from it would (pre-wait,
// Continue / Follow, standby moves past its chain). Pads keep playing.
function playNow(id) {
  const i = indexOfId(id);
  if (i < 0) return;
  cancelPending();
  if (typeof engine.beginKlickHandoff === 'function') engine.beginKlickHandoff();   // finish the beat (2026-12-18)
  for (const inst of [...engine.instances.values()]) {
    if (inst.stopping) continue;
    const r = cueById(inst.cueId);
    if (!r || (r.type !== 'audio' && r.type !== 'klick')) continue;
    inst.followCueId = null;                 // no Follow from a track cut off
    engine.stopInstance(inst.id, ITEM_STOP_FADE);
  }
  engine.resume().catch(() => {});
  let j = i;
  while (j < show.cues.length - 1 && show.cues[j].then !== 'none') j++;
  const nextStandby = show.cues[j + 1] ? show.cues[j + 1].id : null;
  const btn = document.getElementById('btnGo');
  btn.classList.add('flash');
  setTimeout(() => btn.classList.remove('flash'), 180);
  lastGoAt = performance.now();              // a GO right after doesn't fire the next cue too
  fireCue(id);
  setStandby(nextStandby);
}

document.getElementById('btnGo').addEventListener('click', go);
document.getElementById('btnStopAll').addEventListener('click', stopAllPressed);
document.getElementById('btnEditMode').addEventListener('click', () => setMode('edit'));
document.getElementById('btnShowMode').addEventListener('click', () => setMode('show'));
document.getElementById('btnNew').addEventListener('click', newShowCmd);
document.getElementById('btnOpen').addEventListener('click', openShowCmd);
document.getElementById('btnSave').addEventListener('click', () => saveShow(false));
document.getElementById('btnSaveAs').addEventListener('click', () => saveShow(true));
document.getElementById('btnExit').addEventListener('click', exitCmd);
// ── Utilities menu (2026.01 step 2: same as the other apps) ─────────────
function utilMenuOpen() { return document.getElementById('utilWrap').classList.contains('open'); }
function setUtilMenu(open) {
  document.getElementById('utilWrap').classList.toggle('open', open);
  document.getElementById('btnUtil').setAttribute('aria-expanded', open ? 'true' : 'false');
}
document.getElementById('btnUtil').addEventListener('click', e => { e.stopPropagation(); setUtilMenu(!utilMenuOpen()); });
document.getElementById('utilMenu').addEventListener('click', e => { if (e.target.closest('.menu-item')) setUtilMenu(false); });
document.addEventListener('pointerdown', e => { if (utilMenuOpen() && !document.getElementById('utilWrap').contains(e.target)) setUtilMenu(false); }, true);
document.getElementById('miManual').addEventListener('click', () => bridge.openManual());
document.getElementById('miAbout').addEventListener('click', showAbout);
// ── About (2026.01 step 2, row 8): name, version from package.json, who made it ──
const ABOUT = { name: 'MiKue', what: 'Sound cue player', line: 'Every sound on cue, and a click track for the podium.' };
function fmtVersion(v) {      // package.json 2026.1.0 -> 2026.01 (a patch shows: 2026.01.2)
  const m = /^(\d{4})\.(\d+)\.(\d+)/.exec(String(v || ''));
  return m ? `${m[1]}.${m[2].padStart(2, '0')}${m[3] !== '0' ? '.' + m[3] : ''}` : String(v || '');
}
async function showAbout() {
  let v = '';
  try { v = await bridge.version(); } catch (_) {}
  await ask(ABOUT.name, `${ABOUT.what}: ${ABOUT.line}\nVersion ${fmtVersion(v) || '?'}\n\nPart of MiKollection. Free to use.\n© 2026 Michael A. Pierson. All rights reserved.`,
    [{ label: 'OK', value: true, cls: 'mi-btn-go' }], true);
}
document.getElementById('btnInspect').addEventListener('click', openInspector);
document.getElementById('btnRenumber').addEventListener('click', renumberCues);
// Allow Overlap (2026-12-07): off = one cue at a time (goGiveWay). Saved in the show.
document.getElementById('chkOverlap').addEventListener('change', e => {
  if (mode !== 'edit') { e.target.checked = overlapCues(); return; }
  show.settings = show.settings || {};
  show.settings.overlap = !!e.target.checked;
  markDirty();
  e.target.blur();   // Space stays GO
});
document.getElementById('btnInspClose').addEventListener('click', closeInspector);
document.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => addCue(b.dataset.add)));
inspBody.addEventListener('input', onInspectorInput);
inspBody.addEventListener('change', onInspectorInput);
inspBody.addEventListener('click', onInspectorClick);

// Buttons give focus back after a click so Space always means GO
document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b && !document.getElementById('modalOverlay').contains(b)) setTimeout(() => b.blur(), 0);
}, true);

// Audio may start suspended until the first user gesture
['pointerdown', 'keydown'].forEach(t => window.addEventListener(t, () => engine.resume().catch(() => {}), { once: true, capture: true }));

// Only text entry counts as "typing". Sliders, checkboxes and dropdowns
// give up focus after use (below), so Space still means GO.
const NON_TEXT_INPUTS = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'color', 'file']);
function isField(el) {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA' || el.isContentEditable) return true;
  return el.tagName === 'INPUT' && !NON_TEXT_INPUTS.has(el.type);
}
document.addEventListener('change', e => {
  const el = e.target;
  if (el.tagName === 'SELECT' || (el.tagName === 'INPUT' && NON_TEXT_INPUTS.has(el.type))) setTimeout(() => el.blur(), 0);
}, true);
document.addEventListener('pointerup', e => {
  const el = e.target;
  if (el.tagName === 'INPUT' && NON_TEXT_INPUTS.has(el.type)) setTimeout(() => el.blur(), 0);
}, true);

window.addEventListener('keydown', e => {
  if (modalOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); closeModal(modalCancel); }
    return;
  }
  if (startOpen()) { startKeydown(e); return; }   // start screen: F1, Ctrl+O, Esc
  if (utilMenuOpen()) setUtilMenu(false);        // any key closes the menu; Space and Esc still GO / Stop All
  const inField = isField(e.target);
  const ctrl = e.ctrlKey || e.metaKey;

  if (e.key === 'Escape') {
    e.preventDefault();
    if (e.repeat) return;
    if (inField) e.target.blur();
    stopAllPressed();
    return;
  }
  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); saveShow(e.shiftKey); return; }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openShowCmd(); return; }
  if (ctrl && e.key.toLowerCase() === 'n') { e.preventDefault(); newShowCmd(); return; }
  if (e.key === 'F1') { e.preventDefault(); bridge.openManual(); return; }
  if (inField) return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) go();
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!show.cues.length) return;
    let i = standbyIndex();
    if (i < 0) i = e.key === 'ArrowDown' ? -1 : show.cues.length;
    i = Math.max(0, Math.min(show.cues.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    setStandby(show.cues[i].id);
    return;
  }
  if (mode === 'edit' && e.key === 'Delete') { e.preventDefault(); deleteStandbyCue(); return; }
  if (mode === 'edit' && e.key === 'Enter')  { e.preventDefault(); openInspector(); return; }
});

bridge.onCloseRequest(() => { if (!modalOpen()) exitCmd(); });

// ── Remote control (MiKallbook) ───────────────────────────────────────
// Requests arrive from main.js's local listener. Cues are found by cue
// number, so inserting cues never changes what "cue 12" means.
function cueByNumber(n) {
  const want = String(n ?? '').trim();
  if (!want) return null;
  return show.cues.find(c => String(c.number).trim() === want) || null;
}

function remoteStatus() {
  const sb = cueById(standbyId);
  return {
    ok: true,
    app: 'micue',
    show: show.name || 'Untitled Show',
    mode,
    standby: sb ? { number: sb.number, name: sb.name || TYPE_LABEL[sb.type], type: sb.type } : null,
    // then: continue / follow chain; mk: the MiKonsole cue a MiKonsole GO cue fires
    // (MiKallbook uses both to show combo cues like "LX 1.5 / SQ 2")
    cues: show.cues.map(c => Object.assign(
      { number: c.number, name: c.name || TYPE_LABEL[c.type], type: c.type, then: c.then || 'none' },
      c.type === 'mikonsole' && c.mk ? { mk: { action: c.mk.action, idx: Number.isInteger(c.mk.idx) ? c.mk.idx : null, label: c.mk.label || '' } } : {})),
    running: engine.getRunning().map(r => {
      const c = cueById(r.cueId), p = c ? null : padById(r.cueId);
      const kp = c && c.type === 'klick' ? engine.klickPosition(r.id) : null;
      return Object.assign({ number: c ? c.number : null, pad: p ? PAD_KEYS[padIndex(p)] : null, name: c ? (c.name || TYPE_LABEL[c.type]) : p ? p.name : '', remaining: Number.isFinite(r.remaining) ? +r.remaining.toFixed(1) : null },
        kp && kp.loc && kp.loc.bar ? { klick: { countIn: kp.loc.bar.countIn, measure: kp.loc.bar.countIn ? null : kp.loc.bar.number, beat: kp.loc.beat + 1 } } : {});
    })
  };
}

function remoteCommand(cmd, number) {
  if (modalOpen()) return { ok: false, error: 'MiKue has a dialog open.' };
  switch (cmd) {
    case 'go': {
      if (!cueById(standbyId)) return { ok: false, error: 'Nothing on standby.' };
      const fired = cueById(standbyId).number;
      lastGoAt = 0;                       // remote GOs aren't double-press guarded
      go();
      return { ok: true, fired };
    }
    case 'goto': {
      const c = cueByNumber(number);
      if (!c) return { ok: false, error: `No cue numbered ${number}.` };
      setStandby(c.id);
      lastGoAt = 0;
      go();
      return { ok: true, fired: c.number };
    }
    case 'standby': {
      const c = cueByNumber(number);
      if (!c) return { ok: false, error: `No cue numbered ${number}.` };
      setStandby(c.id);
      return { ok: true, standby: c.number };
    }
    case 'stopAll': {
      const back = stoppedTrackCueId();
      cancelPending();
      stopPreview(0);
      engine.stopAll(PANIC_FADE_SEC);
      standbyStoppedTrack(back);
      return { ok: true };
    }
    case 'stop': {
      // Stop one cue and what it set off: the cues after it in its
      // Continue / Follow chain. Their waits and follows are cancelled too.
      // Everything else keeps playing. (MiKallbook's Back, while driving.)
      const c = cueByNumber(number);
      if (!c) return { ok: false, error: `No cue numbered ${number}.` };
      const ids = [];
      for (let k = indexOfId(c.id); k >= 0 && k < show.cues.length; k++) {
        ids.push(show.cues[k].id);
        if (show.cues[k].then === 'none') break;
      }
      for (const [token, p] of pending) {
        if (ids.includes(p.cueId)) { clearTimeout(p.timer); pending.delete(token); }
      }
      for (const id of ids) {
        for (const inst of engine.instances.values()) if (inst.cueId === id) inst.followCueId = null;
        engine.stopCue(id, PANIC_FADE_SEC);
      }
      updateRunningRows();
      return { ok: true, stopped: ids.map(id => cueById(id).number) };
    }
    default:
      return { ok: false, error: `Unknown command “${cmd}”.` };
  }
}

bridge.remote.onRequest(m => {
  let result;
  try {
    result = m.kind === 'status' ? remoteStatus() : remoteCommand(m.cmd, m.number);
  } catch (err) {
    result = { ok: false, error: cleanErr(err) };
  }
  bridge.remote.respond(m.id, result);
});
bridge.remote.onState(s => {
  if (!s.on && s.error) toast(`Remote control is off: ${s.error}.`, 'err');
});
// A listener failure can happen before this page loaded; ask once at start
setTimeout(() => bridge.remote.info().then(i => { if (i && !i.on && i.error) toast(`Remote control is off: ${i.error}.`, 'err'); }).catch(() => {}), 1500);

// ── Waveform dock + preview ───────────────────────────────────────────
const SAME_AS_OUT = '__same';
const waveDock    = document.getElementById('waveDock');
const waveEmpty   = document.getElementById('waveEmpty');
const previewSel  = document.getElementById('previewSelect');
const previewBtn  = document.getElementById('btnPreview');

// Preview has its own audio engine so it can play on a different output
// (headphones). It shares the main engine's decoded audio.
const previewEngine = new MiCueEngine();
previewEngine.buffers = engine.buffers;
previewEngine.onInstanceEnd = () => { updatePreviewBtn(); updateFsListenButtons(); };

let waveCursor = null;      // where Preview starts, if the user clicked one
let listRenderQueued = false;
let hadPlayheads = false;

const waveView = new MiWaveView({
  canvas: document.getElementById('waveCanvas'),
  getBuffer: p => engine.getBuffer(p),
  fadeShape: window.MiCueAudio.fadeShape,
  onTrim: (target, changes) => {
    for (const k of ['start', 'end', 'fadeIn', 'fadeOut']) {
      if (k in changes) target.audio[k] = changes[k];
    }
    markDirty();
    syncTrimFields(target);
    queueListRender();
    updateWaveInfo(target);
    liveUpdate(target);
  },
  onCursor: t => {
    waveCursor = t;
    // Clicking while previewing jumps the preview there
    if (t !== null && previewEngine.instances.size) startPreview();
  }
});

// Edits apply to the sound while it plays: the running cue or pad, and a
// Preview of it (which keeps its own start point and no fade in).
function liveUpdate(target) {
  if (!target || !target.audio || target.type === 'klick') return;   // a Klick cue's track level applies on its next GO
  const a = target.audio;
  const params = {
    levelDb: normLevel(target), fadeIn: a.fadeIn, fadeOut: a.fadeOut,
    start: a.start, end: a.end, playCount: a.playCount, fadeEachPass: !!a.fadeEachPass
  };
  engine.updateParams(target.id, params);
  if (waveView.target && waveView.target.id === target.id) {
    previewEngine.updateParams('__preview', Object.assign({}, params, { fadeIn: 0, playCount: 1, fadeEachPass: false }), true);
  }
}

function waveTarget() {
  if (mode !== 'edit') return null;
  if (padsOpen && selectedPadId) {
    const p = padById(selectedPadId);
    return p && p.audio.path ? p : null;
  }
  const c = cueById(standbyId);
  return c && c.type === 'audio' && c.audio.path ? c : null;
}

function updateWaveDock() {
  const c = waveTarget();
  document.getElementById('cuelistWrap').classList.toggle('has-dock', mode === 'edit');
  if (!c) {
    if (previewEngine.instances.size) stopPreview(0);
    waveView.setTarget(null);
    waveCursor = null;
    waveEmpty.textContent = mode !== 'edit' ? '' : padsOpen
      ? 'Click a pad’s ✎ to edit it and see its waveform.' : 'Select an audio cue to see its waveform.';
    waveEmpty.classList.remove('hidden');
    document.getElementById('waveTitle').textContent = '';
    document.getElementById('waveInfo').textContent = '';
    updatePreviewBtn();
    return;
  }
  if (waveView.target && waveView.target.id !== c.id) { stopPreview(0); waveCursor = null; }
  const ready = engine.hasBuffer(c.audio.path);
  const st = loadState.get(c.audio.path);
  waveEmpty.textContent = ready ? '' : st === 'error' ? 'This file couldn’t be loaded.' : 'Loading…';
  waveEmpty.classList.toggle('hidden', ready);
  document.getElementById('waveTitle').textContent = targetLabel(c);
  updateWaveInfo(c);
  waveView.setTarget(ready ? c : null);
  if (ready) { waveView.cursor = waveCursor; waveView.draw(); }
  updatePreviewBtn();
}

function updateWaveInfo(c) {
  const buf = engine.getBuffer(c.audio.path);
  const el = document.getElementById('waveInfo');
  if (!buf) { el.textContent = ''; return; }
  const len = audioLength(c);
  el.textContent = `file ${fmtTime(buf.duration)} · plays ${len === Infinity ? 'loop' : fmtTime(len)}`;
}

// Keep the inspector's boxes in step while a handle is dragged
function syncTrimFields(c) {
  let box = null;
  if (inspectorOpen && inspBody.dataset.cue === c.id) box = inspBody;
  else if (padsOpen && padEditor.dataset.pad === c.id) box = padEditor;
  if (!box) return;
  for (const k of ['start', 'end', 'fadeIn', 'fadeOut']) {
    const el = box.querySelector(`[data-f="audio.${k}"]`);
    if (el && document.activeElement !== el) el.value = c.audio[k] ?? '';
  }
}

// Dragging fires many times a second; rebuild the list at most once a frame
function queueListRender() {
  if (listRenderQueued) return;
  listRenderQueued = true;
  requestAnimationFrame(() => { listRenderQueued = false; renderCueList(); renderStandby(); renderPads(); });
}

function startPreview() {
  const c = waveView.target;
  if (!c || !engine.hasBuffer(c.audio.path)) return;
  previewEngine.stopAll(0);
  previewEngine.resume().catch(() => {});
  const from = waveCursor !== null ? waveCursor : (c.audio.start || 0);
  try {
    previewEngine.play({
      cueId: '__preview', path: c.audio.path, levelDb: normLevel(c),
      fadeIn: 0, fadeOut: c.audio.fadeOut, start: from, end: c.audio.end, playCount: 1
    });
  } catch (err) {
    toast('Preview failed: ' + cleanErr(err), 'err');
  }
  updatePreviewBtn();
}

function stopPreview(fade) {
  if (previewEngine.instances.size) previewEngine.stopAll(fade ?? 0.05);
  updatePreviewBtn();
}

function updatePreviewBtn() {
  const playing = [...previewEngine.instances.values()].some(i => !i.stopping);
  previewBtn.classList.toggle('is-playing', playing);
  previewBtn.textContent = playing ? '■ Stop Preview' : '▶ Preview';
  previewBtn.disabled = !waveView.target;
}

function updateWavePlayheads() {
  const c = waveView.target;
  if (!c) { hadPlayheads = false; return; }
  const heads = [];
  for (const r of engine.getRunning()) if (r.cueId === c.id && r.path === c.audio.path) heads.push({ t: r.position, kind: 'main' });
  for (const r of previewEngine.getRunning()) if (r.path === c.audio.path) heads.push({ t: r.position, kind: 'preview' });
  if (!heads.length && !hadPlayheads) return;
  hadPlayheads = heads.length > 0;
  waveView.playheads = heads;
  waveView.draw();
  if (!heads.length) updatePreviewBtn();
}

// Preview output: "Same as Out" or a specific device, remembered per computer
function readPreviewPref() {
  try { return localStorage.getItem('micue.previewLabel') || ''; } catch (_) { return ''; }
}
function writePreviewPref(label) {
  try { localStorage.setItem('micue.previewLabel', label); } catch (_) {}
}

function fillPreviewSelect() {
  const current = previewSel.value;
  const want = readPreviewPref();
  previewSel.innerHTML = `<option value="${SAME_AS_OUT}">Same as Out</option>` +
    outputs.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || (d.deviceId === 'default' ? 'System default' : `Output ${i + 1}`))}</option>`).join('');
  const byLabel = want ? outputs.find(d => d.label === want) : null;
  if (current && [...previewSel.options].some(o => o.value === current)) previewSel.value = current;
  else previewSel.value = byLabel ? byLabel.deviceId : SAME_AS_OUT;
  applyPreviewOutput(true);
}

async function applyPreviewOutput(quiet) {
  const v = previewSel.value;
  const id = v === SAME_AS_OUT ? outSel.value : v;
  try {
    await previewEngine.setOutputDevice(!id || id === 'default' ? '' : id);
  } catch (err) {
    if (!quiet) toast('Couldn’t switch preview output: ' + cleanErr(err), 'err');
  }
}

previewSel.addEventListener('change', () => {
  const v = previewSel.value;
  const d = outputs.find(o => o.deviceId === v);
  writePreviewPref(v === SAME_AS_OUT ? '' : (d ? d.label : ''));
  applyPreviewOutput(false);
});
previewBtn.addEventListener('click', () => {
  if ([...previewEngine.instances.values()].some(i => !i.stopping)) stopPreview();
  else startPreview();
});
document.getElementById('btnWaveFit').addEventListener('click', () => waveView.fit());

// Collapse the dock to a single row (remembered on this computer)
const waveCollapseBtn = document.getElementById('btnWaveCollapse');
let waveCollapsed = false;
try { waveCollapsed = localStorage.getItem('micue.waveCollapsed') === '1'; } catch (_) {}

function setWaveCollapsed(v) {
  waveCollapsed = v;
  waveDock.classList.toggle('collapsed', v);
  document.getElementById('cuelistWrap').classList.toggle('dock-collapsed', v);
  waveCollapseBtn.textContent = v ? '▴' : '▾';
  waveCollapseBtn.title = v ? 'Show the waveform' : 'Hide the waveform';
  if (v) stopPreview(0);
  else requestAnimationFrame(() => waveView.draw());
  try { localStorage.setItem('micue.waveCollapsed', v ? '1' : '0'); } catch (_) {}
}
waveCollapseBtn.addEventListener('click', e => { e.stopPropagation(); setWaveCollapsed(!waveCollapsed); });
waveDock.addEventListener('click', () => { if (waveCollapsed) setWaveCollapsed(false); });
setWaveCollapsed(waveCollapsed);

// ── Sound pads ────────────────────────────────────────────────────────
// Ten one-shot / toggle sounds, fired by clicking. They don't touch
// Standby or the GO chain. Stop All stops them too.
const padsEl    = document.getElementById('padsPanel');
const padGrid   = document.getElementById('padGrid');
const padEditor = document.getElementById('padEditor');
const PAD_TOGGLE_FADE = 0.5;   // toggle-off fade when the pad has no Fade out set
let padsOpen = false;
let selectedPadId = null;

function openPads() {
  closeInspector();
  closeFs();
  padsOpen = true;
  padsEl.classList.add('open');
  document.getElementById('btnPads').classList.add('on');
  renderPads();
  updateWaveDock();
}
function closePads() {
  if (!padsOpen) return;
  padsOpen = false;
  padsEl.classList.remove('open');
  document.getElementById('btnPads').classList.remove('on');
  updateWaveDock();
}

function renderPads() {
  renderPadGrid();
  renderPadEditor();
}

function renderPadGrid() {
  if (!show.pads) return;
  const edit = mode === 'edit';
  padGrid.innerHTML = show.pads.map((p, i) => {
    const has = !!p.audio.path;
    const st = has ? loadState.get(p.audio.path) : null;
    const len = has ? audioLength(p) : null;
    const lenTxt = st === 'loading' ? 'loading…' : st === 'error' ? 'can’t load' : len === null ? '' : len === Infinity ? 'loop' : fmtTime(len);
    const meta = has ? `${p.mode === 'toggle' ? 'Toggle' : 'Play'}${lenTxt ? ' · ' + lenTxt : ''}` : 'Empty';
    const name = p.name || (has ? stripExt(baseName(p.audio.path)) : '');
    const cls = ['pad', has ? '' : 'empty', st === 'error' ? 'error' : '', edit && p.id === selectedPadId ? 'selected' : ''].filter(Boolean).join(' ');
    return `<div class="${cls}" data-pad="${p.id}" draggable="${edit && has ? 'true' : 'false'}" title="${esc(has ? baseName(p.audio.path) + (edit ? ' · drag to move' : '') : 'Empty pad')}">
      <div class="pad-key">${PAD_KEYS[i]}</div>
      <button class="pad-edit" data-pad-edit="${p.id}" draggable="false" title="Set up this pad">✎</button>
      <div class="pad-name">${esc(name)}</div>
      <div class="pad-meta">${esc(meta)}</div>
      <div class="pad-bar"><div class="pad-fill"></div></div>
    </div>`;
  }).join('');
  updatePadStates();
}

function updatePadStates() {
  if (!padsOpen) return;
  const prog = new Map();
  for (const r of engine.getRunning()) {
    if (!isPad({ id: r.cueId }) || r.stopping) continue;
    prog.set(r.cueId, Math.max(prog.get(r.cueId) || 0, r.progress));
  }
  padGrid.querySelectorAll('.pad').forEach(el => {
    const on = prog.has(el.dataset.pad);
    el.classList.toggle('running', on);
    el.querySelector('.pad-fill').style.width = on ? (prog.get(el.dataset.pad) * 100).toFixed(1) + '%' : '0%';
  });
}

function renderPadEditor() {
  const p = mode === 'edit' && selectedPadId ? padById(selectedPadId) : null;
  if (!p) { padEditor.innerHTML = ''; padEditor.dataset.pad = ''; return; }
  // Don't rebuild under the user's cursor while they type
  const active = document.activeElement;
  if (active && padEditor.contains(active) && isField(active) && padEditor.dataset.pad === p.id) return;
  padEditor.dataset.pad = p.id;
  const a = p.audio;
  const buf = a.path ? engine.getBuffer(a.path) : null;
  const fileLen = buf ? fmtTime(buf.duration) : (a.path && loadState.get(a.path) === 'loading' ? 'loading…' : '-');
  const modeOpts = [{ value: 'play', label: 'Play: pressing again restarts it' }, { value: 'toggle', label: 'Toggle: pressing again fades it out' }];
  padEditor.innerHTML = `
    <div class="insp-section"><div class="insp-section-title">Pad ${PAD_KEYS[padIndex(p)]}</div>
      <div class="f-row"><span class="mi-label">Name</span><input class="mi-input" data-f="name" value="${esc(p.name)}"></div>
      <div class="f-row"><span class="mi-label">Mode</span><select class="mi-select" data-f="pad.mode">${optionList(modeOpts, p.mode)}</select></div>
      <div class="f-row"><span class="mi-label">File</span><div class="f-file">${esc(a.path || '(none)')}</div></div>
      ${a.path ? `<div class="f-note">File length ${fileLen}. Saving copies it into the show folder.</div>${creditNote(p)}` : '<div class="f-note">Or drag an audio file onto the pad.</div>'}
      <div class="insp-btn-row" style="margin:0 0 12px 120px">
        <button class="mi-btn" data-pad-action="choose-file">Choose File…</button>
        ${a.path ? '<button class="mi-btn mi-btn-stop" data-pad-action="clear">Clear Pad</button>' : ''}
      </div>
      ${a.path ? `
      <div class="f-row"><span class="mi-label">Level</span>
        <div class="f-inline">
          <input class="mi-input" type="number" step="0.5" min="-60" max="12" data-f="audio.level" value="${a.level}">
          <input type="range" min="-60" max="12" step="0.5" data-f="audio.level" value="${a.level}">
        </div></div>
      ${normRowHtml(p)}
      <div class="f-row"><span class="mi-label">Fade in</span><div class="f-inline"><input class="mi-input" type="number" step="0.1" min="0" data-f="audio.fadeIn" value="${a.fadeIn}"><span class="mi-label">sec</span></div></div>
      <div class="f-row"><span class="mi-label">Fade out</span><div class="f-inline"><input class="mi-input" type="number" step="0.1" min="0" data-f="audio.fadeOut" value="${a.fadeOut}"><span class="mi-label">sec (also the Toggle-off fade)</span></div></div>
      <div class="f-row"><span class="mi-label">Start at</span><div class="f-inline"><input class="mi-input" type="number" step="0.1" min="0" data-f="audio.start" value="${a.start}"><span class="mi-label">sec into the file</span></div></div>
      <div class="f-row"><span class="mi-label">End at</span><div class="f-inline"><input class="mi-input" type="number" step="0.1" min="0" data-f="audio.end" value="${a.end ?? ''}" placeholder="end"><span class="mi-label">sec (blank = end)</span></div></div>
      <div class="f-row"><span class="mi-label">Play count</span><div class="f-inline"><input class="mi-input" type="number" step="1" min="0" data-f="audio.playCount" value="${a.playCount}"><label class="f-check"><input type="checkbox" data-f="audio.fadeEachPass" ${a.fadeEachPass ? 'checked' : ''}> Include Fade In/Out</label></div></div>
      <div class="f-note">0 = loop until stopped. Include Fade In/Out fades out and back in at every repeat.</div>` : ''}
    </div>`;
}

function selectPad(id) {
  if (mode !== 'edit') return;
  selectedPadId = id;
  renderPads();
  updateWaveDock();
}

function setPadFile(p, path, fromFreesound) {
  const oldName = stripExt(baseName(p.audio.path));
  engine.stopCue(p.id, 0);
  p.audio.path = path;
  if (fromFreesound) {
    p.name = fromFreesound.name;
    p.credit = fromFreesound.credit;
  } else {
    if (!p.name || p.name === oldName) p.name = stripExt(baseName(path));
    delete p.credit;
  }
  markDirty();
  pruneUnusedAudio();
  selectedPadId = p.id;
  renderPads();
  updateWaveDock();
  loadAudio(path);
}

function clearPad(p) {
  engine.stopCue(p.id, 0);
  const i = padIndex(p);
  show.pads[i] = Object.assign(makePad(i), { id: p.id });   // keeps its id: pads can be reordered (2026-12-07)
  markDirty();
  pruneUnusedAudio();
  renderPads();
  updateWaveDock();
}

function firePad(id) {
  const p = padById(id);
  if (!p) return;
  if (!p.audio.path) { selectPad(id); return; }
  if (!engine.hasBuffer(p.audio.path)) {
    const st = loadState.get(p.audio.path);
    toast(`${padLabel(p)}: ${st === 'loading' ? 'audio is still loading.' : 'audio file isn’t loaded.'}`, 'err');
    return;
  }
  const live = [...engine.instances.values()].some(i => i.cueId === id && !i.stopping);
  if (live && mode === 'edit' && padRepeats(p)) {   // Edit mode: a click stops a pad that repeats (2026-12-07)
    engine.stopCue(id, padStopFade(p));
    updatePadStates();
    return;
  }
  if (live && p.mode === 'toggle') {
    engine.stopCue(id, p.audio.fadeOut > 0 ? p.audio.fadeOut : PAD_TOGGLE_FADE);
    updatePadStates();
    return;
  }
  if (live) engine.stopCue(id, 0.03);   // Play mode: restart
  engine.resume().catch(() => {});
  try {
    engine.play({
      cueId: id, path: p.audio.path, levelDb: normLevel(p),
      fadeIn: p.audio.fadeIn, fadeOut: p.audio.fadeOut,
      start: p.audio.start, end: p.audio.end, playCount: p.audio.playCount,
      fadeEachPass: !!p.audio.fadeEachPass
    });
  } catch (err) {
    toast(`${padLabel(p)}: ${cleanErr(err)}`, 'err');
  }
  const tile = padGrid.querySelector(`.pad[data-pad="${id}"]`);
  if (tile) { tile.classList.remove('hit'); void tile.offsetWidth; tile.classList.add('hit'); }
  updatePadStates();
}

// Pads that repeat (Play count 0 = loop, or more than 1) can be stopped
// (Mike, 2026-12-07): going from Show to Edit mode stops them all; in Edit
// mode, clicking the playing pad or its ✎ stops it. Fades with the pad's Fade
// out, else the Toggle-off fade. A pad that plays once is left alone.
function padRepeats(p) { return !!(p && p.audio && Math.floor(p.audio.playCount ?? 1) !== 1); }
function padStopFade(p) { return p.audio.fadeOut > 0 ? p.audio.fadeOut : PAD_TOGGLE_FADE; }
function stopRepeatingPads(onlyId) {
  const done = new Set();
  for (const inst of [...engine.instances.values()]) {
    if (inst.stopping || done.has(inst.cueId) || (onlyId && inst.cueId !== onlyId)) continue;
    const p = padById(inst.cueId);
    if (!padRepeats(p)) continue;
    done.add(p.id);
    engine.stopCue(p.id, padStopFade(p));
  }
  if (done.size) updatePadStates();
}

padGrid.addEventListener('click', e => {
  const editBtn = e.target.closest('[data-pad-edit]');
  if (editBtn) { e.stopPropagation(); stopRepeatingPads(editBtn.dataset.padEdit); selectPad(editBtn.dataset.padEdit); return; }
  const tile = e.target.closest('.pad');
  if (tile) firePad(tile.dataset.pad);
});

// Drop an audio file onto a pad (Edit mode)
padGrid.addEventListener('dragover', e => {
  if (mode !== 'edit' || !e.dataTransfer.types.includes('Files')) return;
  const tile = e.target.closest('.pad');
  padGrid.querySelectorAll('.pad.drop').forEach(t => { if (t !== tile) t.classList.remove('drop'); });
  if (!tile) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  tile.classList.add('drop');
});
padGrid.addEventListener('dragleave', e => {
  if (!padGrid.contains(e.relatedTarget)) padGrid.querySelectorAll('.pad.drop').forEach(t => t.classList.remove('drop'));
});
padGrid.addEventListener('drop', e => {
  const tile = e.target.closest('.pad');
  padGrid.querySelectorAll('.pad.drop').forEach(t => t.classList.remove('drop'));
  if (mode !== 'edit' || !tile || !e.dataTransfer.files.length) return;
  e.preventDefault();
  const path = bridge.pathForFile(e.dataTransfer.files[0]);
  if (path && /\.(wav|mp3|ogg|flac|m4a|aac|opus|webm)$/i.test(path)) setPadFile(padById(tile.dataset.pad), path);
  else toast('Only audio files can be dropped on a pad (WAV, MP3, OGG, FLAC, M4A).', 'err');
});

// ── Reorder pads (Mike, 2026-12-07) ──────────────────────────────────
// Edit mode: drag a loaded pad; a gold line shows where it goes (between
// pads, never onto one), and the pads after it move along a slot. Numbers
// 1–12 belong to the slot; the sound, settings and id move with the pad, so
// Stop / Fade cues aimed at it still are, and a playing pad keeps playing.
const PAD_DRAG_TYPE = 'application/x-mikue-pad';
const padsBody = padGrid.parentElement;
const padInsertLine = document.createElement('div');
padInsertLine.className = 'pad-insert';
padsBody.appendChild(padInsertLine);
let padDragId = null;

function padInsertSpot(x, y) {
  const tiles = [...padGrid.querySelectorAll('.pad')];
  let best = null, bestD = Infinity;
  tiles.forEach((t, i) => {
    const r = t.getBoundingClientRect();
    const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = { tile: t, i, after: x > r.left + r.width / 2 }; }
  });
  if (!best) return null;
  best.index = best.i + (best.after ? 1 : 0);
  return best;
}
function padInsertHide() { padInsertLine.classList.remove('show'); }
function padDragDone() {
  padDragId = null;
  padInsertHide();
  padGrid.querySelectorAll('.pad.dragging').forEach(t => t.classList.remove('dragging'));
}
function movePad(id, to) {
  const from = show.pads.findIndex(p => p.id === id);
  if (from < 0 || to < 0 || to > show.pads.length || to === from || to === from + 1) return;
  const [p] = show.pads.splice(from, 1);
  show.pads.splice(to > from ? to - 1 : to, 0, p);
  markDirty();
  renderPads();
  queueListRender();   // Stop / Fade cue targets show the pad's new number
  updateWaveDock();
}

padGrid.addEventListener('dragstart', e => {
  const tile = e.target.closest('.pad');
  if (!tile || mode !== 'edit' || tile.classList.contains('empty')) return;
  padDragId = tile.dataset.pad;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData(PAD_DRAG_TYPE, padDragId);
  tile.classList.add('dragging');
});
padGrid.addEventListener('dragend', padDragDone);
padsBody.addEventListener('dragover', e => {
  if (mode !== 'edit' || !padDragId || !e.dataTransfer.types.includes(PAD_DRAG_TYPE)) return;
  e.preventDefault();
  const spot = padInsertSpot(e.clientX, e.clientY);
  const from = show.pads.findIndex(p => p.id === padDragId);
  if (!spot || spot.index === from || spot.index === from + 1) {   // where it already is
    e.dataTransfer.dropEffect = 'none';
    padInsertHide();
    return;
  }
  e.dataTransfer.dropEffect = 'move';
  const t = spot.tile;
  padInsertLine.style.left = (spot.after ? t.offsetLeft + t.offsetWidth + 3 : t.offsetLeft - 7) + 'px';
  padInsertLine.style.top = t.offsetTop + 'px';
  padInsertLine.style.height = t.offsetHeight + 'px';
  padInsertLine.classList.add('show');
});
padsBody.addEventListener('dragleave', e => {
  if (!padsBody.contains(e.relatedTarget)) padInsertHide();
});
padsBody.addEventListener('drop', e => {
  if (!e.dataTransfer.types.includes(PAD_DRAG_TYPE)) return;
  e.preventDefault();
  const id = padDragId || e.dataTransfer.getData(PAD_DRAG_TYPE);
  const spot = padInsertSpot(e.clientX, e.clientY);
  padDragDone();
  if (mode === 'edit' && id && spot) movePad(id, spot.index);
});

function onPadInput(e) {
  const el = e.target;
  const f = el.dataset && el.dataset.f;
  if (!f || mode !== 'edit') return;
  const p = padById(padEditor.dataset.pad);
  if (!p) return;
  applyField(p, f, el);
  padEditor.querySelectorAll(`[data-f="${f}"]`).forEach(o => { if (o !== el && o.type !== 'checkbox') o.value = el.value; });
  markDirty();
  renderPadGrid();
  if (f.startsWith('audio.') || f === 'name') updateWaveDock();
  if (f.startsWith('audio.')) liveUpdate(p);
  if (f === 'audio.normalize') renderPadEditor();   // normalize.js: show its note
}
padEditor.addEventListener('input', onPadInput);
padEditor.addEventListener('change', onPadInput);
padEditor.addEventListener('click', async e => {
  const btn = e.target.closest('[data-pad-action]');
  if (!btn) return;
  const p = padById(padEditor.dataset.pad);
  if (!p) return;
  if (btn.dataset.padAction === 'choose-file') {
    const paths = await bridge.pickAudio();
    if (paths && paths.length) { stopPreview(0); setPadFile(p, paths[0]); }
  } else if (btn.dataset.padAction === 'clear') {
    const ok = await ask(`Clear ${padLabel(p)}?`, 'Its sound and settings are removed from the show.', [
      { label: 'Cancel', value: false }, { label: 'Clear', value: true, cls: 'mi-btn-red' }], false);
    if (ok) { stopPreview(0); clearPad(p); }
  }
});

document.getElementById('btnPads').addEventListener('click', () => (padsOpen ? closePads() : openPads()));
document.getElementById('btnPadsClose').addEventListener('click', closePads);

// ── Freesound ─────────────────────────────────────────────────────────
// Search freesound.org, listen through the Preview output, and drop a
// sound in as a cue or onto a pad. Downloads are the site's MP3 previews;
// saving copies them into the show's media folder like any other file.
const fsPanel    = document.getElementById('fsPanel');
const fsResultsEl = document.getElementById('fsResults');
const fsStatusEl = document.getElementById('fsStatus');
const fsKeyBox   = document.getElementById('fsKeyBox');
const fsQueryEl  = document.getElementById('fsQuery');
const LICENSE_LABEL = { 'CC0': 'CC0 (public domain)', 'BY': 'CC BY', 'BY-NC': 'CC BY-NC', 'Sampling+': 'Sampling+', 'Other': 'see page' };
let fsOpen = false;
let fsResults = [];
let fsPage = 1;
let fsHasMore = false;
let fsLastQuery = null;
let fsBusy = false;
let fsListeningId = null;
let fsStatus = { hasKey: false, ownKey: false, builtIn: false };

function openFs() {
  if (mode !== 'edit') return;
  closeInspector();
  closePads();
  fsOpen = true;
  fsPanel.classList.add('open');
  document.getElementById('btnFs').classList.add('on');
  refreshFsStatus().then(() => { if (fsStatus.hasKey) setTimeout(() => fsQueryEl.focus({ preventScroll: true }), 50); });
  renderFsResults();
}
function closeFs() {
  if (!fsOpen) return;
  fsOpen = false;
  fsPanel.classList.remove('open');
  document.getElementById('btnFs').classList.remove('on');
  stopFsListen();
}

async function refreshFsStatus() {
  try { fsStatus = await bridge.freesound.status(); } catch (_) {}
  renderFsKeyBox(!fsStatus.hasKey);
  document.getElementById('fsKeyInfo').textContent =
    fsStatus.ownKey ? 'Using your API key' : fsStatus.hasKey ? 'Using MiKue’s API key' : 'No API key';
}

function renderFsKeyBox(show) {
  if (!show) { fsKeyBox.innerHTML = ''; fsKeyBox.classList.add('hidden'); return; }
  fsKeyBox.classList.remove('hidden');
  fsKeyBox.innerHTML = `
    <div class="fs-key-title">${fsStatus.hasKey ? 'Freesound API key' : 'MiKue needs a Freesound API key to search'}</div>
    <div class="fs-key-text">It’s free. Sign in at freesound.org, request a key, and paste the “Client secret/Api key” value here.
      <a href="https://freesound.org/apiv2/apply" target="_blank">Get a key</a></div>
    <div class="fs-key-row">
      <input class="mi-input" id="fsKeyInput" placeholder="Paste API key" spellcheck="false">
      <button class="mi-btn" data-fs="save-key">Save Key</button>
      ${fsStatus.hasKey ? '<button class="mi-btn" data-fs="cancel-key">Cancel</button>' : ''}
    </div>
    ${fsStatus.ownKey && fsStatus.builtIn ? '<button class="fs-link" data-fs="clear-key">Stop using my key (use MiKue’s)</button>' : ''}
    ${fsStatus.ownKey && !fsStatus.builtIn ? '<button class="fs-link" data-fs="clear-key">Remove my key</button>' : ''}`;
}

function fsSetStatus(text, kind) {
  fsStatusEl.textContent = text || '';
  fsStatusEl.className = 'fs-status' + (kind ? ' ' + kind : '');
}

async function fsSearch(more) {
  if (fsBusy) return;
  const query = fsQueryEl.value.trim();
  if (!query) { fsQueryEl.focus({ preventScroll: true }); return; }
  const q = {
    query,
    maxDuration: Number(document.getElementById('fsDur').value) || 0,
    license: document.getElementById('fsLic').value,
    sort: document.getElementById('fsSort').value
  };
  if (!more) { fsPage = 1; fsLastQuery = q; } else { fsPage++; Object.assign(q, fsLastQuery); }
  q.page = fsPage;
  fsBusy = true;
  fsSetStatus(more ? 'Loading more…' : 'Searching…');
  let r;
  try { r = await bridge.freesound.search(q); } catch (err) { r = { error: cleanErr(err) }; }
  fsBusy = false;
  if (r.error) {
    if (more) fsPage--;
    fsSetStatus(r.error, 'err');
    if (r.noKey || r.badKey) { await refreshFsStatus(); renderFsKeyBox(true); }
    return;
  }
  fsResults = more ? fsResults.concat(r.results) : r.results;
  fsHasMore = r.next;
  fsSetStatus(r.count ? `${r.count.toLocaleString()} sound${r.count === 1 ? '' : 's'}${r.count > fsResults.length ? `, showing ${fsResults.length}` : ''}` : 'No sounds found. Try other words or loosen the filters.');
  renderFsResults();
  if (!more) fsResultsEl.scrollTop = 0;
}

function padOptionsHtml() {
  return (show.pads || []).map((p, i) =>
    `<option value="${p.id}">Pad ${PAD_KEYS[i]}${p.audio.path ? ' · ' + esc(p.name || stripExt(baseName(p.audio.path))) : ' (empty)'}</option>`).join('');
}

function renderFsResults() {
  if (!fsResults.length) { fsResultsEl.innerHTML = ''; return; }
  const pads = padOptionsHtml();
  fsResultsEl.innerHTML = fsResults.map((x, i) => `
    <div class="fs-item" data-i="${i}">
      <div class="fs-wave">${x.waveformUrl ? `<img src="${esc(x.waveformUrl)}" alt="" loading="lazy">` : ''}</div>
      <div class="fs-info">
        <div class="fs-name" title="${esc(x.name)}">${esc(x.name)}</div>
        <div class="fs-meta">by ${esc(x.username)} · ${fmtTime(x.duration)} · <span class="lic lic-${x.licenseShort.toLowerCase().replace(/[^a-z0-9]/g, '')}">${esc(x.licenseShort)}</span>
          · <a href="${esc(x.url)}" target="_blank">page</a></div>
      </div>
      <div class="fs-actions">
        <button class="mi-btn fs-listen" data-fs="listen" title="Listen (Preview out)">${fsListeningId === x.id ? '■' : '▶'}</button>
        <button class="mi-btn" data-fs="cue" title="Add as an audio cue after Standby">+ Cue</button>
        <select class="mi-select fs-pad" data-fs="pad" title="Put on a pad"><option value="">→ Pad…</option>${pads}</select>
      </div>
    </div>`).join('') + (fsHasMore ? '<button class="mi-btn fs-more" data-fs="more">More results</button>' : '');
  // A waveform picture that won't load just leaves the dark strip
  fsResultsEl.querySelectorAll('.fs-wave img').forEach(img => img.addEventListener('error', () => img.remove(), { once: true }));
}

function updateFsListenButtons() {
  const live = [...previewEngine.instances.values()].some(i => i.cueId === '__fs' && !i.stopping);
  if (!live) fsListeningId = null;
  fsResultsEl.querySelectorAll('.fs-item').forEach(el => {
    const x = fsResults[Number(el.dataset.i)];
    const b = el.querySelector('.fs-listen');
    if (x && b) { b.textContent = fsListeningId === x.id ? '■' : '▶'; b.classList.toggle('on', fsListeningId === x.id); }
  });
}

function stopFsListen() {
  for (const i of previewEngine.instances.values()) if (i.cueId === '__fs') previewEngine.stopInstance(i.id, 0.05);
  fsListeningId = null;
  updateFsListenButtons();
}

// Download (cached) and decode; returns the local path
async function fsFetch(x, btn) {
  const old = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  try {
    const p = await bridge.freesound.fetch({ id: x.id, name: x.name, previewUrl: x.previewUrl });
    if (!engine.hasBuffer(p)) {
      const bytes = await bridge.readMedia(p);
      await engine.loadBuffer(p, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    }
    loadState.set(p, 'ready');
    return p;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = old; }
  }
}

function creditOf(x) {
  return { source: 'freesound', id: x.id, name: x.name, author: x.username, license: x.licenseShort, licenseUrl: x.license, url: x.url };
}
function soundName(x) { return String(x.name).replace(/\.(wav|aiff?|flac|mp3|ogg|m4a)$/i, '').replace(/_/g, ' ').trim() || `Sound ${x.id}`; }

function creditNote(o) {
  const c = o && o.credit;
  if (!c || c.source !== 'freesound') return '';
  return `<div class="f-note fs-credit">Freesound: “${esc(c.name)}” by ${esc(c.author)} · ${esc(LICENSE_LABEL[c.license] || c.license)}${c.license === 'CC0' ? '' : ' (credit required)'} · <a href="${esc(c.url)}" target="_blank">page</a></div>`;
}

async function fsAction(act, x, el) {
  if (mode !== 'edit') return;
  try {
    if (act === 'listen') {
      if (fsListeningId === x.id) { stopFsListen(); return; }
      stopPreview(0);
      const p = await fsFetch(x, el);
      previewEngine.stopAll(0);
      previewEngine.resume().catch(() => {});
      previewEngine.play({ cueId: '__fs', path: p, levelDb: 0, fadeIn: 0, fadeOut: 0, start: 0, end: null, playCount: 1 });
      fsListeningId = x.id;
      updateFsListenButtons();
      updatePreviewBtn();
    } else if (act === 'cue') {
      const p = await fsFetch(x, el);
      const c = makeCue('audio');
      c.audio.path = p;
      c.name = soundName(x);
      c.number = nextNumber();
      c.credit = creditOf(x);
      insertCues([c]);
      loadAudio(p);
      toast(`Added cue ${c.number}: ${c.name}`, 'ok');
    } else if (act === 'pad') {
      const pad = padById(el.value);
      el.value = '';
      if (!pad) return;
      if (pad.audio.path) {
        const ok = await ask(`Replace ${padLabel(pad)}?`, `It will play “${soundName(x)}” instead.`, [
          { label: 'Cancel', value: false }, { label: 'Replace', value: true, cls: 'mi-btn-go' }], false);
        if (!ok) return;
      }
      const p = await fsFetch(x, null);
      setPadFile(pad, p, { name: soundName(x), credit: creditOf(x) });
      renderFsResults();
      toast(`${padLabel(pad)} is set`, 'ok');
    }
  } catch (err) {
    toast('Freesound: ' + cleanErr(err), 'err');
  }
}

fsResultsEl.addEventListener('click', e => {
  const b = e.target.closest('[data-fs]');
  if (!b || b.tagName === 'SELECT') return;
  if (b.dataset.fs === 'more') { fsSearch(true); return; }
  const item = b.closest('.fs-item');
  if (item) fsAction(b.dataset.fs, fsResults[Number(item.dataset.i)], b);
});
fsResultsEl.addEventListener('change', e => {
  const s = e.target.closest('select[data-fs="pad"]');
  if (!s || !s.value) return;
  const item = s.closest('.fs-item');
  if (item) fsAction('pad', fsResults[Number(item.dataset.i)], s);
});
fsKeyBox.addEventListener('click', async e => {
  const b = e.target.closest('[data-fs]');
  if (!b) return;
  if (b.dataset.fs === 'save-key') {
    const k = document.getElementById('fsKeyInput').value.trim();
    if (!k) { document.getElementById('fsKeyInput').focus({ preventScroll: true }); return; }
    fsStatus = await bridge.freesound.setKey(k);
    await refreshFsStatus();
    fsSetStatus('Key saved. Try a search.', 'ok');
    fsQueryEl.focus({ preventScroll: true });
  } else if (b.dataset.fs === 'cancel-key') {
    renderFsKeyBox(false);
  } else if (b.dataset.fs === 'clear-key') {
    fsStatus = await bridge.freesound.setKey('');
    await refreshFsStatus();
  }
});
fsQueryEl.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); fsSearch(false); } });
document.getElementById('btnFsSearch').addEventListener('click', () => fsSearch(false));
['fsDur', 'fsLic', 'fsSort'].forEach(id => document.getElementById(id).addEventListener('change', () => { if (fsQueryEl.value.trim()) fsSearch(false); }));
document.getElementById('btnFsKey').addEventListener('click', () => renderFsKeyBox(true));
document.getElementById('btnFs').addEventListener('click', () => (fsOpen ? closeFs() : openFs()));
document.getElementById('btnFsClose').addEventListener('click', closeFs);

// Sound Credits: every Freesound sound in the show, ready to paste into a program
function soundCreditsText() {
  const seen = new Map();
  for (const o of audioOwners()) {
    const c = o.credit;
    if (c && c.source === 'freesound' && !seen.has(c.id)) seen.set(c.id, c);
  }
  const all = [...seen.values()];
  if (!all.length) return '';
  const line = c => `“${c.name}” by ${c.author} (${c.url}), ${LICENSE_LABEL[c.license] || c.license}${c.licenseUrl ? ' ' + c.licenseUrl : ''}`;
  const credit = all.filter(c => c.license !== 'CC0');
  const free = all.filter(c => c.license === 'CC0');
  let t = 'Sound effects from Freesound (freesound.org):\n';
  if (credit.length) t += credit.map(line).join('\n') + '\n';
  if (free.length) t += (credit.length ? '\n' : '') + 'Public domain (CC0, credit optional):\n' + free.map(line).join('\n') + '\n';
  return t;
}
document.getElementById('btnFsCredits').addEventListener('click', async () => {
  const text = soundCreditsText();
  if (!text) { toast('No Freesound sounds in this show yet.'); return; }
  const ans = await ask('Sound Credits', text, [{ label: 'Close', value: 'close' }, { label: 'Copy', value: 'copy', cls: 'mi-btn-go' }], 'close');
  if (ans === 'copy') { bridge.copyText(text); toast('Credits copied', 'ok'); }
});

// ── Keep the layout pinned ────────────────────────────────────────────
// Focusing a box inside a side panel while it slides in from off-screen
// made the browser scroll the whole frame sideways to reveal it (boxes
// with overflow: hidden can still be scrolled that way), pushing the
// console off the left edge. Nothing from the cue-list area up to the page
// is meant to scroll, so any such scroll is undone at once.
for (let el = document.getElementById('cuelistWrap'); el && el !== document.documentElement; el = el.parentElement) {
  el.addEventListener('scroll', () => { if (el.scrollLeft || el.scrollTop) { el.scrollLeft = 0; el.scrollTop = 0; } });
}
window.addEventListener('scroll', () => { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); });

// ── Start ─────────────────────────────────────────────────────────────
setMode('edit');
renderAll();
renderLinkStatus();
link.start();
applySavedOutput();
requestAnimationFrame(frame);

// ── Start screen (2026.01 step 2: the same as MiStage and MiKostume) ──────
// Shown when MiKue opens, and for New. When MiKue opens it can't be
// closed: start a new show, open one, or pick a recent file.
const startOverlay = document.getElementById('startOverlay');
const startBody = document.getElementById('startBody');
let startCanClose = false;
function startOpen() { return startOverlay.classList.contains('open'); }
function hideStart() { startOverlay.classList.remove('open'); }
function showStart(canClose) {
  startCanClose = !!canClose;
  startOverlay.classList.add('open');
  renderStart();
}
const START_ICONS = {
  show: '<path d="M8 19 H15 L25 11 V37 L15 29 H8 Z"/><path d="M30 18 Q34 24 30 30"/><path d="M34 13 Q41 24 34 35" class="dim"/>',
  open: '<path d="M6 14 H19 L22 18 H42 V38 H6 Z" /><path d="M6 22 H42" />'
};
const START_KINDS = { show: 'Show' };
function startIcon(k) { return `<svg class="st-icon" viewBox="0 0 48 48" fill="none">${START_ICONS[k]}</svg>`; }
async function renderStart() {
  const tile = (k, title, text) => `<button class="st-tile" data-start="${k}">${startIcon(k)}<span class="st-t">${esc(title)}</span><span class="st-d">${esc(text)}</span></button>`;
  startBody.innerHTML = `
    ${startCanClose ? '<button class="st-close" data-start="close" title="Back (Esc)">✕</button>' : ''}
    <div class="st-brand">M<span class="mi-brand-i">i</span>KUE</div>
    <div class="st-q">Start a show, or open one</div>
    <div class="st-tiles two">
      ${tile('show', 'New Show', 'A cue list: sounds, fades, clicks and MiKonsole cues')}
      ${tile('open', 'Open File…', 'A show saved before (Ctrl+O)')}
    </div>
    <div class="st-recent" id="stRecent"></div>
    <div class="st-foot"><button class="mi-btn help-btn" data-start="manual" title="User Manual (F1)">?</button><div class="tb-fill"></div><button class="mi-btn mi-btn-exit" data-start="exit">Exit</button></div>`;
  let list = [];
  try { list = (await bridge.recents()) || []; } catch (_) {}
  const box = document.getElementById('stRecent');
  if (!box || !startOpen()) return;
  box.innerHTML = list.length ? `<div class="mi-label">Recent</div>` + list.map(r => `
      <button class="st-rec" data-recent="${esc(r.path)}" title="${esc(r.path)}">
        <span class="st-rec-name">${esc(r.name)}</span><span class="st-rec-kind">${esc(START_KINDS[r.kind] || '')}</span><span class="st-rec-path">${esc(r.folder || '')}</span></button>`).join('') : '';
}
startBody.addEventListener('click', async e => {
  const rec = e.target.closest('[data-recent]');
  if (rec) { openRecent(rec.dataset.recent); return; }
  const b = e.target.closest('[data-start]');
  if (!b) return;
  const k = b.dataset.start;
  if (k === 'close') { if (startCanClose) hideStart(); return; }
  if (k === 'exit') { exitCmd(); return; }
  if (k === 'manual') { bridge.openManual(); return; }
  if (k === 'open') { openShowCmd(); return; }
  startNewShow();
});
// Keys while it is open: F1, Ctrl+O, and Esc (back, from New).
// MiKue: Esc is still Stop All here, as everywhere else.
function startKeydown(e) {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'F1') { e.preventDefault(); if (!e.repeat) bridge.openManual(); return; }
  if (e.key === 'Escape') { stopAllPressed(); e.preventDefault(); if (startCanClose) hideStart(); return; }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openShowCmd(); }
}
showStart(false);

