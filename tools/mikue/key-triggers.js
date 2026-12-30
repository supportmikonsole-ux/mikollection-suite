'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKue: Key Triggers (MiKlick Phase 3)
   Same as MiKonsole's Key Triggers: bind any key, Bluetooth pedal, foot
   switch or presentation clicker (anything that types a key) to an
   action. Click Learn, press the key. Bindings use the physical key code
   and are saved with the show (settings.keyTriggers), as MiKonsole saves
   keyBindings.

   A bound key fires only its trigger: this listener runs first (capture)
   and stops MiKue's own key for it. Keys pressed in the Klick View are
   sent here too (klick-app.js → keyTriggerKey), so a pedal works with
   either window in front. Triggers never fire while typing in a field.
   Loaded after app.js and klick-app.js.
   ════════════════════════════════════════════════════════════════════ */

const KEY_TRIGGER_ACTIONS = [
  // ── Show ───────────────────────────────────────────────────────────
  { id: 'go',          group: 'Show',  label: 'GO',            desc: 'Fire the standby cue',                                           fn: () => go() },
  { id: 'stopAll',     group: 'Show',  label: 'Stop All',      desc: 'Fade everything out (twice quickly = instant)',                  fn: () => stopAllPressed() },
  { id: 'standbyUp',   group: 'Show',  label: 'Standby ↑',     desc: 'Move standby up one cue',                                        fn: () => keyTriggerStandby(-1) },
  { id: 'standbyDown', group: 'Show',  label: 'Standby ↓',     desc: 'Move standby down one cue',                                      fn: () => keyTriggerStandby(1) },
  // ── Klick ──────────────────────────────────────────────────────────
  { id: 'nextSong',    group: 'Klick', label: 'Next Song',     desc: 'Stop the running Klick cue and start the next Klick cue in the list', fn: () => klickDo('nextSong') },
  { id: 'klickRelease',group: 'Klick', label: 'Release hold',  desc: 'Go on after a hold point (GO does this too)',                  fn: () => klickDo('release') },
  { id: 'klickStop',   group: 'Klick', label: 'Stop Klick',    desc: 'Stop the Klick cue shown in Klick View',                         fn: () => klickDo('stop') },
  { id: 'klickBack',   group: 'Klick', label: '◀ Measure',     desc: 'Back one measure',                                               fn: () => klickDo('bar', -1) },
  { id: 'klickFwd',    group: 'Klick', label: 'Measure ▶',     desc: 'Forward one measure',                                            fn: () => klickDo('bar', 1) },
  { id: 'klickRestart',group: 'Klick', label: 'Restart',       desc: 'Back to the start of the count-in',                              fn: () => klickDo('restart') },
  { id: 'klickVisual', group: 'Klick', label: 'Visual only',   desc: 'Mute / unmute the click; Klick View keeps showing the beat',     fn: () => klickDo('visual') }
];

// Keys MiKue keeps for itself (same idea as MiKonsole's RESERVED_KEYS)
const KT_RESERVED = new Set([
  'Escape',                                  // cancels Learn; Stop All
  'F1',                                      // User Manual
  'Delete', 'Backspace',                     // delete cue
  'ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'
]);
function ktReserved(k) {
  if (KT_RESERVED.has(k.code) || k.key === 'Escape') return true;
  if ((k.ctrlKey || k.metaKey) && ['KeyS', 'KeyO', 'KeyN', 'KeyZ', 'KeyC', 'KeyV', 'KeyA'].includes(k.code)) return true;
  return false;
}

// Readable names, as MiKonsole shows them
function ktLabel(k) {
  const specials = {
    ' ': 'Space', 'Enter': 'Enter', 'ArrowUp': '↑ Up', 'ArrowDown': '↓ Down', 'ArrowLeft': '← Left', 'ArrowRight': '→ Right',
    'PageUp': 'Page Up', 'PageDown': 'Page Down', 'Home': 'Home', 'End': 'End', 'Tab': 'Tab', 'Insert': 'Insert'
  };
  const numpad = {
    Numpad0: 'Num 0', Numpad1: 'Num 1', Numpad2: 'Num 2', Numpad3: 'Num 3', Numpad4: 'Num 4',
    Numpad5: 'Num 5', Numpad6: 'Num 6', Numpad7: 'Num 7', Numpad8: 'Num 8', Numpad9: 'Num 9',
    NumpadAdd: 'Num +', NumpadSubtract: 'Num −', NumpadMultiply: 'Num *', NumpadDivide: 'Num /',
    NumpadDecimal: 'Num .', NumpadEnter: 'Num Enter'
  };
  if (numpad[k.code]) return numpad[k.code];
  if (specials[k.key]) return specials[k.key];
  if (/^F\d+$/.test(k.key)) return k.key;
  return k.key && k.key.length === 1 ? `“${k.key.toUpperCase()}”` : (k.key || k.code);
}

function ktBindings() {
  if (!show.settings.keyTriggers || typeof show.settings.keyTriggers !== 'object') show.settings.keyTriggers = {};
  return show.settings.keyTriggers;
}

function keyTriggerStandby(dir) {
  if (!show.cues.length) return;
  let i = standbyIndex();
  if (i < 0) i = dir > 0 ? -1 : show.cues.length;
  i = Math.max(0, Math.min(show.cues.length - 1, i + dir));
  setStandby(show.cues[i].id);
}

// ── The window ────────────────────────────────────────────────────────
const ktOverlay = document.getElementById('ktOverlay');
const ktRows = document.getElementById('ktRows');
const ktInd = document.getElementById('ktIndicator');
const ktIndLabel = document.getElementById('ktIndicatorLabel');
let ktLearning = null;          // action id waiting for a key
let ktIndTimer = null;

function ktOpen() {
  if (typeof klickClosePop === 'function') klickClosePop();
  ktRender();
  ktIndicate('waiting for input…', '');
  ktOverlay.classList.add('open');
}
function ktClose() {
  ktLearning = null;
  ktOverlay.classList.remove('open');
}
function ktIsOpen() { return ktOverlay.classList.contains('open'); }

function ktRender() {
  const b = ktBindings();
  let group = '';
  ktRows.innerHTML = KEY_TRIGGER_ACTIONS.map(a => {
    const head = a.group !== group ? `<div class="kt-group">${esc((group = a.group))}</div>` : '';
    const bind = b[a.id];
    const learning = ktLearning === a.id;
    return `${head}<div class="kt-row${learning ? ' learning' : ''}">
      <div class="kt-name">${esc(a.label)}<span class="kt-desc">${esc(a.desc)}</span></div>
      <div class="kt-key${bind ? '' : ' none'}">${learning ? 'press a key…' : bind ? esc(bind.label) : '—'}</div>
      <button class="mi-btn kt-learn${learning ? ' armed' : ''}" data-kt-learn="${a.id}">${learning ? 'Cancel' : 'Learn'}</button>
      <button class="mi-btn kt-clear" data-kt-clear="${a.id}" ${bind ? '' : 'disabled'}>Clear</button>
    </div>`;
  }).join('');
}

function ktIndicate(text, kind, hold) {
  clearTimeout(ktIndTimer);
  ktInd.className = 'kt-indicator' + (kind ? ' ' + kind : '');
  ktIndLabel.textContent = text;
  if (hold) {
    ktIndTimer = setTimeout(() => {
      ktInd.className = 'kt-indicator' + (ktLearning ? ' armed' : '');
      ktIndLabel.textContent = ktLearning ? `Listening for “${ktActionLabel(ktLearning)}”…` : 'waiting for input…';
    }, hold);
  }
}
function ktActionLabel(id) { const a = KEY_TRIGGER_ACTIONS.find(x => x.id === id); return a ? a.label : id; }

function ktStartLearn(id) {
  ktLearning = ktLearning === id ? null : id;
  ktRender();
  ktIndicate(ktLearning ? `Listening for “${ktActionLabel(id)}”… (Esc cancels)` : 'waiting for input…', ktLearning ? 'armed' : '');
}

ktRows.addEventListener('click', e => {
  const l = e.target.closest('[data-kt-learn]');
  const c = e.target.closest('[data-kt-clear]');
  if (l) ktStartLearn(l.dataset.ktLearn);
  else if (c) {
    delete ktBindings()[c.dataset.ktClear];
    markDirty();
    ktRender();
  }
});
document.getElementById('btnKtClose').addEventListener('click', ktClose);
document.getElementById('btnKtClearAll').addEventListener('click', async () => {
  if (!Object.keys(ktBindings()).length) return;
  show.settings.keyTriggers = {};
  ktLearning = null;
  markDirty();
  ktRender();
  ktIndicate('All triggers cleared', 'fired', 1500);
});
document.getElementById('btnKeyTriggers').addEventListener('click', ktOpen);

// ── Keys ──────────────────────────────────────────────────────────────
// k: { code, key, ctrlKey, metaKey, altKey, shiftKey, repeat } from a
// keydown here or in the Klick View. Returns true when it was used.
function keyTriggerKey(k, target) {
  if (ktLearning) {
    if (k.key === 'Escape' || k.code === 'Escape') { ktStartLearn(ktLearning); return true; }
    if (k.repeat) return true;
    if (ktReserved(k)) { ktIndicate('Key reserved by MiKue', 'fired', 1500); return true; }
    const id = ktLearning;
    const b = ktBindings();
    const conflict = Object.keys(b).find(aid => aid !== id && b[aid].code === k.code);
    if (conflict) delete b[conflict];
    b[id] = { key: k.key, code: k.code, label: ktLabel(k) };
    ktLearning = null;
    markDirty();
    ktRender();
    ktIndicate(`Bound ${b[id].label}${conflict ? ` (moved from “${ktActionLabel(conflict)}”)` : ''}`, 'fired', 2000);
    return true;
  }
  if (modalOpen()) return false;
  if (target && isField(target)) return false;
  if (k.ctrlKey || k.metaKey || k.altKey) return false;
  const b = ktBindings();
  const id = Object.keys(b).find(aid => b[aid].code === k.code);
  if (!id) return false;
  if (k.repeat) return true;              // held pedal: swallow, don't repeat
  const a = KEY_TRIGGER_ACTIONS.find(x => x.id === id);
  if (!a) return false;
  a.fn();
  if (ktIsOpen()) ktIndicate(`▶ ${a.label}`, 'fired', 600);
  return true;
}

window.addEventListener('keydown', e => {
  const k = { code: e.code, key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, repeat: e.repeat };
  if (keyTriggerKey(k, e.target)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
  // With the window open (and not learning), only Esc does anything: it closes it
  if (ktIsOpen()) {
    if (e.key === 'Escape') ktClose();
    if (!(e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }
}, true);
