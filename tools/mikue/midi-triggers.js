'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKue: MIDI triggers (MiKlick Phase 7)
   Like MiKonsole's MIDI window: Enable MIDI, then Learn a note (or a
   controller) for each action. The actions are the Key Triggers' ones
   (KEY_TRIGGER_ACTIONS in key-triggers.js), so a MIDI pedal can do
   anything a keyboard pedal can.

   - Note On (velocity > 0) fires; Note Off does nothing.
   - Control Change fires when the value crosses up through 64 (a pedal
     pressed), so a sustain-style pedal fires once per press.
   - Receive channel: all, or 1–16.
   Saved with the show: settings.midiTriggers { actionId: { type, num, ch, label } }
   and settings.midiChannel. A show with MIDI triggers turns MIDI on by
   itself when it opens. Loaded after key-triggers.js.
   ════════════════════════════════════════════════════════════════════ */

const MIDI_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function midiNoteName(n) { return MIDI_NOTE_NAMES[n % 12] + (Math.floor(n / 12) - 1); }

let midiAccess = null;
let midiLearning = null;            // action id waiting for a message
const midiCcLast = new Map();       // "ch:cc" -> last value (for the press edge)

function midiBindings() {
  if (!show.settings.midiTriggers || typeof show.settings.midiTriggers !== 'object') show.settings.midiTriggers = {};
  return show.settings.midiTriggers;
}
function midiChannel() { return Math.max(0, Math.min(16, parseInt(show.settings.midiChannel, 10) || 0)); }

// ── The window ────────────────────────────────────────────────────────
const midiOverlay = document.getElementById('midiOverlay');
const midiRows = document.getElementById('midiRows');
const midiInd = document.getElementById('midiIndicator');
const midiIndLabel = document.getElementById('midiIndicatorLabel');
let midiIndTimer = null;

function midiOpen() {
  if (typeof klickClosePop === 'function') klickClosePop();
  midiRender();
  midiRenderStatus();
  midiIndicate(midiLearning ? 'Listening…' : 'waiting for input…', '');
  midiOverlay.classList.add('open');
}
function midiClose() { midiLearning = null; midiOverlay.classList.remove('open'); }
function midiIsOpen() { return midiOverlay.classList.contains('open'); }

function midiRender() {
  const b = midiBindings();
  let group = '';
  midiRows.innerHTML = KEY_TRIGGER_ACTIONS.map(a => {
    const head = a.group !== group ? `<div class="kt-group">${esc((group = a.group))}</div>` : '';
    const bind = b[a.id];
    const learning = midiLearning === a.id;
    return `${head}<div class="kt-row${learning ? ' learning' : ''}">
      <div class="kt-name">${esc(a.label)}<span class="kt-desc">${esc(a.desc)}</span></div>
      <div class="kt-key${bind ? '' : ' none'}">${learning ? 'press / play…' : bind ? esc(bind.label) : '—'}</div>
      <button class="mi-btn kt-learn${learning ? ' armed' : ''}" data-midi-learn="${a.id}" ${midiAccess ? '' : 'disabled'}>${learning ? 'Cancel' : 'Learn'}</button>
      <button class="mi-btn kt-clear" data-midi-clear="${a.id}" ${bind ? '' : 'disabled'}>Clear</button>
    </div>`;
  }).join('');
  document.getElementById('midiChannelSel').value = String(midiChannel());
}

function midiRenderStatus(kind, text) {
  const dot = document.getElementById('midiStatusDot');
  const txt = document.getElementById('midiStatusText');
  const btn = document.getElementById('btnMidiEnable');
  if (!navigator.requestMIDIAccess) {
    dot.className = 'midi-dot err'; txt.textContent = 'MIDI isn’t available here.'; btn.style.display = 'none'; return;
  }
  if (kind) { dot.className = 'midi-dot ' + kind; txt.textContent = text; return; }
  if (!midiAccess) { dot.className = 'midi-dot'; txt.textContent = 'MIDI is off. Click Enable MIDI.'; btn.style.display = ''; return; }
  const names = [...midiAccess.inputs.values()].map(i => i.name).filter(Boolean);
  dot.className = 'midi-dot ' + (names.length ? 'ok' : 'warn');
  txt.textContent = names.length ? `MIDI on · ${names.join(', ')}` : 'MIDI on · no devices connected';
  btn.style.display = 'none';
}

function midiIndicate(text, kind, hold) {
  clearTimeout(midiIndTimer);
  midiInd.className = 'kt-indicator' + (kind ? ' ' + kind : '');
  midiIndLabel.textContent = text;
  if (hold) midiIndTimer = setTimeout(() => {
    midiInd.className = 'kt-indicator' + (midiLearning ? ' armed' : '');
    midiIndLabel.textContent = midiLearning ? `Listening for “${ktActionLabel(midiLearning)}”…` : 'waiting for input…';
  }, hold);
}

// ── Access ────────────────────────────────────────────────────────────
async function midiEnable(quiet) {
  if (midiAccess) return true;
  if (!navigator.requestMIDIAccess) { if (!quiet) midiRenderStatus(); return false; }
  if (!quiet) midiRenderStatus('warn', 'Turning MIDI on…');
  try {
    midiAccess = await navigator.requestMIDIAccess({ sysex: false });
  } catch (err) {
    midiAccess = null;
    if (!quiet) {
      // Show what the browser asked MiKue's main process for, to help sort it out
      let asked = '';
      try { const log = await bridge.permLog(); asked = log.filter(l => /midi/i.test(l)).slice(-4).join('; '); } catch (_) {}
      midiRenderStatus('err', 'MIDI couldn’t be turned on: ' + cleanErr(err) + (asked ? ` [${asked}]` : ' [no MIDI permission request reached MiKue]'));
    }
    return false;
  }
  const attach = () => midiAccess.inputs.forEach(i => { i.onmidimessage = midiMessage; });
  attach();
  midiAccess.onstatechange = () => { attach(); if (midiIsOpen()) midiRenderStatus(); };
  if (midiIsOpen()) { midiRender(); midiRenderStatus(); }
  return true;
}

// ── Messages ──────────────────────────────────────────────────────────
function midiMessage(ev) {
  const [status, d1, d2 = 0] = ev.data || [];
  const type = status & 0xF0;
  const ch = (status & 0x0F) + 1;
  const want = midiChannel();
  if (want && ch !== want) return;

  let msg = null;
  if (type === 0x90 && d2 > 0) msg = { type: 'note', num: d1, ch };
  else if (type === 0xB0) {
    const key = ch + ':' + d1;
    const was = midiCcLast.has(key) ? midiCcLast.get(key) : 0;
    midiCcLast.set(key, d2);
    if (was < 64 && d2 >= 64) msg = { type: 'cc', num: d1, ch };      // pressed
  }
  if (!msg) return;

  if (midiLearning) {
    const id = midiLearning;
    const b = midiBindings();
    const conflict = Object.keys(b).find(aid => aid !== id && b[aid].type === msg.type && b[aid].num === msg.num);
    if (conflict) delete b[conflict];
    const label = msg.type === 'note' ? `${midiNoteName(msg.num)} ch${msg.ch}` : `CC ${msg.num} ch${msg.ch}`;
    b[id] = { type: msg.type, num: msg.num, ch: msg.ch, label };
    midiLearning = null;
    markDirty();
    midiRender();
    midiIndicate(`Bound ${label}${conflict ? ` (moved from “${ktActionLabel(conflict)}”)` : ''}`, 'fired', 2000);
    return;
  }
  if (modalOpen()) return;
  const b = midiBindings();
  const id = Object.keys(b).find(aid => b[aid].type === msg.type && b[aid].num === msg.num);
  if (!id) return;
  const a = KEY_TRIGGER_ACTIONS.find(x => x.id === id);
  if (!a) return;
  a.fn();
  if (midiIsOpen()) midiIndicate(`▶ ${a.label}`, 'fired', 600);
}

// ── Wiring ────────────────────────────────────────────────────────────
midiRows.addEventListener('click', e => {
  const l = e.target.closest('[data-midi-learn]');
  const c = e.target.closest('[data-midi-clear]');
  if (l) {
    const id = l.dataset.midiLearn;
    midiLearning = midiLearning === id ? null : id;
    midiRender();
    midiIndicate(midiLearning ? `Listening for “${ktActionLabel(id)}”… press the pedal or play a note` : 'waiting for input…', midiLearning ? 'armed' : '');
  } else if (c) {
    delete midiBindings()[c.dataset.midiClear];
    markDirty();
    midiRender();
  }
});
document.getElementById('btnMidiEnable').addEventListener('click', () => midiEnable(false));
document.getElementById('btnMidiClose').addEventListener('click', midiClose);
document.getElementById('btnMidiClearAll').addEventListener('click', () => {
  if (!Object.keys(midiBindings()).length) return;
  show.settings.midiTriggers = {};
  midiLearning = null;
  markDirty();
  midiRender();
  midiIndicate('All MIDI triggers cleared', 'fired', 1500);
});
document.getElementById('midiChannelSel').addEventListener('change', e => {
  show.settings.midiChannel = parseInt(e.target.value, 10) || 0;
  markDirty();
});
document.getElementById('btnMidiTriggers').addEventListener('click', midiOpen);
// Esc closes the window (and cancels a Learn) instead of Stop All
window.addEventListener('keydown', e => {
  if (!midiIsOpen() || modalOpen()) return;   // a question over the window gets Esc first (midi-out.js asks before deleting)
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (midiLearning) { midiLearning = null; midiRender(); midiIndicate('waiting for input…', ''); } else midiClose(); }
}, true);

// A show with MIDI triggers turns MIDI on by itself (checked as shows open)
let midiAutoKey = '';
setInterval(() => {
  const key = show.name + '|' + Object.keys(midiBindings()).length;
  if (key === midiAutoKey) return;
  midiAutoKey = key;
  if (!midiAccess && Object.keys(midiBindings()).length) midiEnable(true);
}, 1000);
