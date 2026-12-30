'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKue: MIDI out (patch changes), Phase 1
   - Keyboards: each has a MIDI output port (matched by name), a receive
     channel, a kind (Generic, or a Nord Electro 6 / 7 with its Bank / Page / No.
     locations) and a list of named patches. Saved with the show:
     settings.midiOut = { devices: [{ id, name, kind, port, channel, bank,
     base, patches: [{ id, name, msb, lsb, pc }] }] }. msb/lsb/pc are the
     raw 0–127 values sent; base is only how a Generic keyboard's program
     numbers are shown (1 = 1–128, 0 = 0–127).
   - Learn: choose a sound on the keyboard and MiKue keeps the Bank Select
     (CC0 / CC32) and Program Change it sends on the keyboard's channel.
   - MIDI cue: c.midi = { sends: [{ device, patch }] }. GO sends each row:
     Bank Select (if the keyboard uses it), then Program Change.
   The keyboards live in the MIDI window's second tab. MIDI access is
   shared with midi-triggers.js (its midiAccess and midiEnable), and a show
   with keyboards turns MIDI on by itself as it opens. Loaded after
   midi-triggers.js.
   ════════════════════════════════════════════════════════════════════ */

const MO_KINDS = [
  { value: 'generic', label: 'Generic keyboard' },
  { value: 'nord6', label: 'Nord Electro 6' },
  { value: 'nord', label: 'Nord Electro 7' }          // 'nord' = Electro 7 (the first one added; saved shows use it)
];
// Nord program layouts (from each model's manual, MIDI chapter). Programs are Bank MSB 0; each
// Bank LSB holds perLsb programs in bank order (banks of pages × perPage); Live programs are
// Bank MSB liveMsb, PC 0–(live−1). Display: E7 "A 2·3" (bank, page, no.), E6 "A 12" (bank, 11–44).
const MO_NORD = {
  nord:  { banks: 20, pages: 5, perPage: 5, perLsb: 125, liveMsb: 1, live: 5, fmt: (b, pg, n) => `${b} ${pg}·${n}` },
  nord6: { banks: 26, pages: 4, perPage: 4, perLsb: 128, liveMsb: 6, live: 8, fmt: (b, pg, n) => `${b} ${pg}${n}` }
};
function moIsNord(kind) { return !!MO_NORD[kind]; }
const MO_BANK_MODES = [
  { value: 'msblsb', label: 'MSB + LSB (CC0 + CC32)' },
  { value: 'msb', label: 'MSB only (CC0)' },
  { value: 'none', label: 'None (program change only)' }
];
const MO_NORD_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

const moNormed = new WeakSet();   // device arrays already filled in
let moLearn = null;               // { dev, patch, msb, lsb } while waiting for the keyboard
let moAttached = null;            // the midiAccess our listeners are on
const moInputs = new WeakSet();
let moShowSeen = null;            // show whose ports were checked as it opened
const moPortUp = new Map();       // device id -> last known connected (for the toasts)
let moEnabling = false;
let moIndTimer = null;

function clamp7(v) { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(0, Math.min(127, n)) : 0; }

// ── Model ─────────────────────────────────────────────────────────────
function moNormPatch(p) {
  if (!p.id) p.id = uid();
  p.name = p.name == null ? '' : String(p.name);
  p.msb = clamp7(p.msb); p.lsb = clamp7(p.lsb); p.pc = clamp7(p.pc);
  return p;
}
function moNormDevice(d) {
  if (!d.id) d.id = uid();
  d.name = d.name == null || d.name === '' ? 'Keys' : String(d.name);
  d.kind = MO_KINDS.some(k => k.value === d.kind) ? d.kind : 'generic';
  d.port = d.port == null ? '' : String(d.port);
  const ch = parseInt(d.channel, 10);
  d.channel = Number.isFinite(ch) ? Math.max(1, Math.min(16, ch)) : 1;
  d.bank = MO_BANK_MODES.some(b => b.value === d.bank) ? d.bank : 'msblsb';
  d.base = d.base === 0 || d.base === '0' ? 0 : 1;
  const lead = parseInt(d.lead, 10);
  d.lead = Number.isFinite(lead) ? Math.max(0, Math.min(500, lead)) : 0;   // ms: Klick beat changes go this early
  d.patches = (Array.isArray(d.patches) ? d.patches : []).filter(p => p && typeof p === 'object').map(moNormPatch);
  return d;
}
function midiOutDevices() {
  const s = show.settings;
  if (!s.midiOut || typeof s.midiOut !== 'object') s.midiOut = { devices: [] };
  if (!Array.isArray(s.midiOut.devices)) s.midiOut.devices = [];
  if (!moNormed.has(s.midiOut.devices)) {
    s.midiOut.devices = s.midiOut.devices.filter(d => d && typeof d === 'object').map(moNormDevice);
    moNormed.add(s.midiOut.devices);
  }
  return s.midiOut.devices;
}
function midiOutDevice(id) { return id ? midiOutDevices().find(d => d.id === id) || null : null; }
function moPatch(dev, id) { return dev && id ? dev.patches.find(p => p.id === id) || null : null; }

// A MIDI cue's data (app.js normalizeCue / defaultsFor)
function midiOutNormalizeCue(m) {
  const sends = (m && Array.isArray(m.sends) ? m.sends : []).filter(s => s && typeof s === 'object')
    .map(s => ({ device: s.device ? String(s.device) : null, patch: s.patch ? String(s.patch) : null }));
  return { sends };
}
function midiOutDefaultSends() {
  return midiOutDevices().map(d => ({ device: d.id, patch: null }));
}

// ── Nord locations (Electro 6 and 7) ─────────────────────────────────
function moNordFromRaw(p, kind) {
  const n = MO_NORD[kind] || MO_NORD.nord;
  if (p.msb === n.liveMsb) return { type: 'live', live: Math.min(n.live, p.pc + 1) };
  const per = n.pages * n.perPage;                     // programs in a bank
  const pc = Math.min(n.perLsb - 1, p.pc);
  const bank = Math.min(n.banks - 1, p.lsb * (n.perLsb / per) + Math.floor(pc / per));
  return { type: 'prog', bank, page: Math.floor((pc % per) / n.perPage) + 1, num: (pc % n.perPage) + 1 };
}
function moNordToRaw(p, loc, kind) {
  const n = MO_NORD[kind] || MO_NORD.nord;
  if (loc.type === 'live') { p.msb = n.liveMsb; p.lsb = 0; p.pc = Math.max(0, Math.min(n.live - 1, loc.live - 1)); return; }
  const per = n.pages * n.perPage, banksPerLsb = n.perLsb / per;
  const bank = Math.max(0, Math.min(n.banks - 1, loc.bank));
  const page = Math.max(1, Math.min(n.pages, loc.page)), num = Math.max(1, Math.min(n.perPage, loc.num));
  p.msb = 0;
  p.lsb = Math.floor(bank / banksPerLsb);
  p.pc = (bank % banksPerLsb) * per + (page - 1) * n.perPage + (num - 1);
}

function moBankMode(dev) { return moIsNord(dev.kind) ? 'msblsb' : dev.bank; }

// Short location text: "A 2·3", "Live 2", "Bank 0/2 · PC 46"
function moLoc(dev, p) {
  if (moIsNord(dev.kind)) {
    const l = moNordFromRaw(p, dev.kind);
    return l.type === 'live' ? `Live ${l.live}` : MO_NORD[dev.kind].fmt(MO_NORD_LETTERS[l.bank], l.page, l.num);
  }
  const b = moBankMode(dev);
  const bank = b === 'msblsb' ? `Bank ${p.msb}/${p.lsb} · ` : b === 'msb' ? `Bank ${p.msb} · ` : '';
  return `${bank}PC ${p.pc + dev.base}`;
}
function moPatchLabel(dev, p) { return `${p.name || '(unnamed)'} · ${moLoc(dev, p)}`; }

// The bytes for one patch, in order
function midiOutMessages(dev, p) {
  const ch = dev.channel - 1;
  const b = moBankMode(dev);
  const out = [];
  if (b !== 'none') out.push([0xB0 | ch, 0, p.msb]);
  if (b === 'msblsb') out.push([0xB0 | ch, 32, p.lsb]);
  out.push([0xC0 | ch, p.pc]);
  return out;
}

// ── Ports + sending ───────────────────────────────────────────────────
function moOutputs() {
  return midiAccess ? [...midiAccess.outputs.values()].filter(o => o.state !== 'disconnected') : [];
}
// Port keys: a port's name, or "Name (1)", "Name (2)"… when two or more connected ports share
// that name (e.g. two USB-MIDI adapters of the same model). dev.port saves the key. The numbers
// follow the order the system lists the ports, which can change if the adapters are plugged
// into different USB sockets. A saved plain name that is now shared still uses the first port
// (what MiKue did before), and the keyboard row asks to choose (1) or (2).
function moPortKeys() {
  const outs = moOutputs().filter(o => o.name);
  const count = {};
  outs.forEach(o => { count[o.name] = (count[o.name] || 0) + 1; });
  const seen = {};
  return outs.map(o => {
    const n = seen[o.name] = (seen[o.name] || 0) + 1;
    return { port: o, key: count[o.name] > 1 ? `${o.name} (${n})` : o.name };
  });
}
function moPortShared(name) { return !!name && moOutputs().filter(o => o.name === name).length > 1; }
function moPortFor(dev) {
  if (!dev || !dev.port) return null;
  const keys = moPortKeys();
  const hit = keys.find(k => k.key === dev.port);
  if (hit) return hit.port;
  const first = keys.find(k => k.port.name === dev.port);   // saved plain name, now shared
  return first ? first.port : null;
}

const moLastSent = new Map();     // device id -> patch id MiKue last sent it (for Resend patches)
function moSendPatch(dev, p, timestamp) {
  const port = moPortFor(dev);
  if (!port) throw new Error(dev.port ? `${dev.name}: MIDI port “${dev.port}” isn’t connected.` : `${dev.name}: no MIDI port chosen.`);
  for (const m of midiOutMessages(dev, p)) {
    if (timestamp == null) port.send(m); else port.send(m, timestamp);
  }
  moLastSent.set(dev.id, p.id);
}

// What one cue row would send, or why it can't
function moResolve(s) {
  const dev = midiOutDevice(s.device);
  if (!dev) return { err: s.device ? '(keyboard deleted)' : '(choose a keyboard)' };
  const p = moPatch(dev, s.patch);
  if (!p) return { dev, err: `${dev.name}: ${s.patch ? '(patch deleted)' : '(choose a patch)'}` };
  return { dev, p };
}

// GO on a MIDI cue (app.js executeCue). Sends every row it can, then
// throws once with whatever went wrong (app.js flashes the row and toasts).
function midiOutFire(c, fromTest) {
  const sends = c.midi.sends;
  if (!sends.length) throw new Error('No patch changes set.');
  const rows = sends.map(moResolve);
  const bad = rows.filter(r => r.err).map(r => r.err.replace(/[()]/g, ''));
  const good = rows.filter(r => !r.err);
  const doSend = () => {
    const fails = [];
    for (const r of good) { try { moSendPatch(r.dev, r.p); } catch (err) { fails.push(err.message); } }
    if (good.length && good.length > fails.length) {
      moIndicate(`▶ ${good.filter(r => moPortFor(r.dev)).map(r => `${r.dev.name}: ${r.p.name || moLoc(r.dev, r.p)}`).join(' · ')}`, 'fired', 2500);
    }
    return fails;
  };
  if (!midiAccess) {
    // Not on yet (it turns on as a show with keyboards opens): turn it on, then send
    midiEnable(true).then(ok => {
      const fails = ok ? doSend() : ['MIDI couldn’t be turned on. Open MIDI… and click Enable MIDI.'];
      if (fails.length) { flashRowError(c.id); toast(`${cueLabel(c)}: ${fails.join(' ')}`, 'err'); }
      else if (fromTest) toast('Patch change sent', 'ok');
    });
    if (bad.length) throw new Error(bad.join(' '));
    return;
  }
  const fails = doSend();
  const all = [...bad, ...fails];
  if (all.length) throw new Error(all.join(' '));
  if (fromTest) toast('Patch change sent', 'ok');
}

// Cue list / Standby text (app.js targetText)
function midiOutTarget(c) {
  const sends = c.midi.sends;
  if (!sends.length) return { text: '(no patch changes)', warn: true };
  let warn = false;
  const parts = sends.map(s => {
    const r = moResolve(s);
    if (r.err) { warn = true; return r.err; }
    const off = midiAccess && !moPortFor(r.dev);
    if (off) warn = true;
    return `${r.dev.name}: ${r.p.name || moLoc(r.dev, r.p)}${off ? ' (not connected)' : ''}`;
  });
  return { text: parts.join('  ·  '), warn };
}

// ── MIDI cue inspector (app.js buildInspector / applyField / onInspectorClick)
// Keyboard + patch rows, shared by MIDI cues and Klick cues.
// fBase: data-f prefix ("midi", "midi.k.start", "midi.k.ev.3"); aBase: data-action prefix.
function moRowsHtml(sends, fBase, aBase) {
  const devs = midiOutDevices();
  return sends.map((s, i) => {
    const dev = midiOutDevice(s.device);
    const devOpts = [{ value: '', label: '(keyboard)' }, ...devs.map(d => ({ value: d.id, label: d.name }))];
    if (s.device && !dev) devOpts.push({ value: s.device, label: '(deleted keyboard)' });
    let pOpts = [{ value: '', label: dev ? (dev.patches.length ? '(patch)' : '(no patches yet)') : '-' }];
    if (dev) {
      pOpts = pOpts.concat(dev.patches.map(p => ({ value: p.id, label: moPatchLabel(dev, p) })));
      if (s.patch && !moPatch(dev, s.patch)) pOpts.push({ value: s.patch, label: '(deleted patch)' });
    }
    const off = dev && midiAccess && !moPortFor(dev)
      ? `<div class="f-note mo-insp-warn">${esc(dev.port ? `“${dev.port}” isn’t connected.` : `${dev.name} has no MIDI port chosen.`)}</div>` : '';
    return `<div class="mo-send">
        <select class="mi-select" data-f="${fBase}.dev.${i}">${optionList(devOpts, s.device || '')}</select>
        <select class="mi-select" data-f="${fBase}.patch.${i}"${dev ? '' : ' disabled'}>${optionList(pOpts, dev ? (s.patch || '') : '')}</select>
        <button class="mi-btn kl-x" data-action="${aBase}-del-${i}" title="Remove this row">✕</button>
      </div>${off}`;
  }).join('');
}
function moStatusText() {
  return !navigator.requestMIDIAccess ? 'MIDI isn’t available here.'
    : !midiAccess ? 'MIDI is off. It turns on when you send, or from MIDI… › Enable MIDI.'
    : `MIDI on · ${moOutputs().length} output port${moOutputs().length === 1 ? '' : 's'}`;
}
// A new row: the first keyboard the list doesn't have yet
function moNewRow(sends) {
  const used = new Set(sends.map(s => s.device));
  const next = midiOutDevices().find(d => !used.has(d.id));
  return { device: next ? next.id : null, patch: null };
}

function midiOutInspectorHtml(c) {
  const devs = midiOutDevices();
  const rows = moRowsHtml(c.midi.sends, 'midi', 'midi');
  return `
    <div class="insp-section"><div class="insp-section-title">MIDI patch change</div>
      ${devs.length ? '' : '<div class="f-note mo-insp-first">No keyboards set up yet. Click Keyboards… to add them, with their patches.</div>'}
      <div class="mo-sends">${rows || (devs.length ? '<div class="f-note mo-insp-first">No rows. Click + Row.</div>' : '')}</div>
      <div class="insp-btn-row mo-insp-btns">
        <button class="mi-btn" data-action="midi-add"${devs.length ? '' : ' disabled'}>+ Row</button>
        <button class="mi-btn" data-action="midi-test"${c.midi.sends.length ? '' : ' disabled'}>Send Now</button>
        <div class="tb-fill"></div>
        <button class="mi-btn" data-action="midi-setup">Keyboards…</button>
      </div>
      <div class="f-note mo-insp-first">On GO, each row sends Bank Select (if that keyboard uses it), then Program Change. One row per keyboard changes them all at once. ${esc(moStatusText())}</div>
      <div class="f-row"><span class="mi-label">Song</span>
        <label class="f-check"><input type="checkbox" data-f="song" ${c.song !== false ? 'checked' : ''}> A song in the set list</label></div>
      <div class="f-note">Klick View shows a song as Next, and after GO as the song playing (live, no click) with the patches sent, until the next song starts. Next Song stops on it. Untick for a patch change that isn't a song.</div>
    </div>`;
}

// ── Klick cue: patch changes on beats (Phase 2) ───────────────────────
function moEvSort(list) {
  // Changes still missing a measure or beat stay at the bottom, in the order added
  const done = e => e.bar != null && e.beat != null;
  const order = new Map(list.map((e, i) => [e, i]));
  list.sort((a, b) => (done(a) ? 0 : 1) - (done(b) ? 0 : 1) ||
    (done(a) ? (a.bar - b.bar || a.beat - b.beat || (a.and ? 1 : 0) - (b.and ? 1 : 0)) : order.get(a) - order.get(b)));
}
function moBeatText(e) { return `m ${e.bar} · ${e.beat}${e.and ? '&' : ''}`; }

// Why a Klick event can't happen as set (measure not in the cue, beat past the end)
function moEvTimeline(c) {
  return new KT.Timeline(Object.assign({}, klickEffective(c), { rehearseFrom: null }));
}
function moEvProblem(c, e, tl) {
  tl = tl || moEvTimeline(c);
  const k = tl.k;
  if (e.bar == null || e.beat == null) return 'Enter the measure and beat.';
  if (e.bar < tl.startBar || e.bar > tl.lastBar) {
    return `Measure ${e.bar} isn’t in this cue (m ${tl.startBar}–${Number.isFinite(tl.lastBar) ? tl.lastBar : '…'}).`;
  }
  const b = tl.bar(k.countIn + (e.bar - tl.startBar));
  const n = b ? b.shape.beats.length : 0;
  if (n && e.beat > n) return `Measure ${e.bar} has ${n} beat${n === 1 ? '' : 's'}; this goes on beat ${n}.`;
  return '';
}

// The patch change box that's open in the inspector (the others show their top row only)
let moEvOpen = null;
// What a closed box shows after its & box: "Audra → Glockenspiel", red when a row isn't set
function moEvSummaryHtml(e) {
  if (!e.sends.length) return '<span class="warn">(no rows)</span>';
  return e.sends.map(s => {
    const r = moResolve(s);
    return r.err ? `<span class="warn">${esc(r.err)}</span>` : esc(`${r.dev.name} → ${r.p.name || moLoc(r.dev, r.p)}`);
  }).join(' · ');
}

function midiOutKlickHtml(c) {
  const m = c.klick.midi;
  const devs = midiOutDevices();
  moEvSort(m.events);
  const start = moRowsHtml(m.start, 'midi.k.start', 'midi-k-start');
  const tl = moEvTimeline(c);
  const events = m.events.map((e, n) => {
    const prob = moEvProblem(c, e, tl);
    const open = e === moEvOpen;
    // Closed: the top row only, with what it sends; click anywhere in it to open (one open at a time)
    return `<div class="kl-change mo-ev${open ? '' : ' closed'}" data-ev="${n}">
      <div class="mo-ev-head">
        <span class="mo-ev-tog" title="${open ? 'Close' : 'Open'}">${open ? '▾' : '▸'}</span>
        <span class="mi-label">Measure</span>
        <input class="mi-input" type="number" step="1" data-f="midi.k.ev.${n}.bar" value="${e.bar ?? ''}" placeholder="m">
        <span class="mi-label">Beat</span>
        <input class="mi-input" type="number" step="1" min="1" data-f="midi.k.ev.${n}.beat" value="${e.beat ?? ''}" placeholder="b">
        <label class="f-check" title="The “and”: half-way through the beat"><input type="checkbox" data-f="midi.k.ev.${n}.and" ${e.and ? 'checked' : ''}> &amp;</label>
        <button class="mi-btn kl-x" data-action="midi-k-ev-${n}-delete" title="Remove this patch change">✕</button>
      </div>
      <div class="mo-ev-sum">${moEvSummaryHtml(e)}</div>
      ${prob ? `<div class="f-note mo-insp-warn">${esc(prob)}</div>` : ''}
      <div class="mo-ev-body">
        ${moRowsHtml(e.sends, `midi.k.ev.${n}`, `midi-k-ev-${n}`)}
        <div class="insp-btn-row mo-insp-btns"><button class="mi-btn" data-action="midi-k-ev-${n}-add"${devs.length ? '' : ' disabled'}>+ Row</button></div>
      </div>
    </div>`;
  }).join('');
  return `<div class="insp-section"><div class="insp-section-title">Patch changes</div>
      ${devs.length ? '' : '<div class="f-note mo-insp-first">No keyboards set up yet. Click Keyboards… to add them, with their patches.</div>'}
      <div class="kl-sub">At GO</div>
      ${start}
      <div class="insp-btn-row mo-insp-btns">
        <button class="mi-btn" data-action="midi-k-start-add"${devs.length ? '' : ' disabled'}>+ Row</button>
        <div class="tb-fill"></div>
        <button class="mi-btn" data-action="midi-setup">Keyboards…</button>
      </div>
      <div class="f-note kl-help mo-insp-first">Sent when the cue fires, during the count-in.</div>
      <div class="kl-sub">On a beat</div>
      ${events}
      <div class="insp-btn-row mo-insp-btns"><button class="mi-btn" data-action="midi-k-ev-add"${devs.length ? '' : ' disabled'}>+ Patch change</button></div>
      <div class="f-note kl-help mo-insp-first">&amp; = the “and”, half-way through the beat. Each change is sent as its beat is heard (less a keyboard’s Early by). After a jump (Measure ◀ ▶, dragging the strip, Restart, Rehearse from) each keyboard gets the patch it should have at that point. A change after a hold waits for the hold. Klick View shows the next change. ${esc(moStatusText())}</div>
    </div>`;
}

// Cue list text added to a Klick cue's target (klick-app.js klickTarget)
function midiOutKlickNote(c) {
  const m = c.klick && c.klick.midi;
  if (!m || (!m.start.length && !m.events.length)) return null;
  const n = m.events.length;
  let warn = [...m.start, ...m.events.flatMap(e => e.sends)].some(s => {
    const r = moResolve(s);
    return !!r.err || (midiAccess && !moPortFor(r.dev));
  });
  if (!warn && m.events.length) { const tl = moEvTimeline(c); warn = m.events.some(e => { const p = moEvProblem(c, e, tl); return p && !/goes on beat/.test(p); }); }
  const text = n ? `${n} patch change${n === 1 ? '' : 's'}` : 'patches at GO';
  return { text, warn };
}

// Which list a data-f / data-action base points at
function moListFor(c, base) {
  if (base === 'midi') return c.type === 'midi' ? c.midi.sends : null;
  if (c.type !== 'klick') return null;
  if (base === 'midi.k.start' || base === 'midi-k-start') return c.klick.midi.start;
  const m = /^midi[.-]k[.-]ev[.-](\d+)$/.exec(base);
  const e = m ? c.klick.midi.events[+m[1]] : null;
  return e ? e.sends : null;
}

function applyMidiField(c, f, v) {
  // Klick event's measure / beat / and
  const ev = /^midi\.k\.ev\.(\d+)\.(bar|beat|and)$/.exec(f);
  if (ev) {
    const e = c.type === 'klick' ? c.klick.midi.events[+ev[1]] : null;
    if (!e) return null;
    if (ev[2] === 'and') { e.and = !!v; renderCueList(); return null; }
    if (v === '') { e[ev[2]] = null; return null; }    // cleared
    const n = parseInt(v, 10);
    if (!Number.isFinite(n)) return null;              // half-typed: keep what's stored
    e[ev[2]] = ev[2] === 'beat' ? Math.max(1, n) : n;
    return null;                                       // sorted when the inspector next redraws
  }
  const m = /^(midi(?:\.k\.(?:start|ev\.\d+))?)\.(dev|patch)\.(\d+)$/.exec(f);
  if (!m) return null;
  const list = moListFor(c, m[1]);
  const s = list && list[+m[3]];
  if (!s) return null;
  if (m[2] === 'dev') {
    const id = v || null;
    if (s.device !== id) { s.device = id; s.patch = null; }
    return 'rebuild';
  }
  s.patch = v || null;
  return null;
}

function midiOutInspectorAction(c, action) {
  const refresh = () => { markDirty(); renderCueList(); renderStandby(); buildInspector(); };
  let m;
  if (action === 'midi-test') {
    try { midiOutFire(c, true); }
    catch (err) { flashRowError(c.id); toast(`${cueLabel(c)}: ${err.message}`, 'err'); }
    return;
  }
  if (action === 'midi-setup') { midiOutOpen(); return; }
  if (c.type === 'klick' && action === 'midi-k-ev-add') {
    // At the bottom, with no measure or beat assumed, and one row (first keyboard)
    const first = midiOutDevices()[0];
    const ne = { bar: null, beat: null, and: false, sends: [{ device: first ? first.id : null, patch: null }] };
    c.klick.midi.events.push(ne);
    moEvOpen = ne;
    refresh();
    const inp = inspBody.querySelector(`[data-f="midi.k.ev.${c.klick.midi.events.length - 1}.bar"]`);
    if (inp) { inp.focus(); inp.scrollIntoView({ block: 'nearest' }); }
    return;
  }
  if (c.type === 'klick' && (m = /^midi-k-ev-(\d+)-delete$/.exec(action))) {
    c.klick.midi.events.splice(+m[1], 1);
    refresh();
    return;
  }
  if ((m = /^(midi(?:-k-(?:start|ev-\d+))?)-add$/.exec(action))) {
    const list = moListFor(c, m[1]);
    if (list) { list.push(moNewRow(list)); refresh(); }
    return;
  }
  if ((m = /^(midi(?:-k-(?:start|ev-\d+))?)-del-(\d+)$/.exec(action))) {
    const list = moListFor(c, m[1]);
    if (list && list[+m[2]]) { list.splice(+m[2], 1); refresh(); }
  }
}

// Two changes on the same measure and beat (and "and") become one: when
// focus leaves a change's box, if another change is on the same spot, its
// rows are added to that one (a keyboard in both: the change just edited
// wins) and this one goes.
function moMergeEvent(c, e) {
  const ev = c.klick.midi.events;
  const n = ev.indexOf(e);
  if (n < 0) return false;
  if (!e || e.bar == null || e.beat == null) return false;
  const o = ev.find((x, i) => i !== n && x.bar === e.bar && x.beat === e.beat && !!x.and === !!e.and);
  if (!o) return false;
  for (const s of e.sends) {
    if (!s.device) continue;
    const same = o.sends.find(x => x.device === s.device);
    if (same) { if (s.patch) same.patch = s.patch; }
    else o.sends.push({ device: s.device, patch: s.patch });
  }
  ev.splice(n, 1);
  if (moEvOpen === e) moEvOpen = o;
  markDirty();
  renderCueList(); renderStandby();
  if (document.activeElement && inspBody.contains(document.activeElement)) document.activeElement.blur();
  buildInspector();
  toast(`Combined with the other patch change at ${moBeatText(e)}`, 'note');
  return true;
}
// Open a closed box on any click in it (without redrawing, so a clicked field keeps the
// cursor); ▾ closes the open one. Only one is open at a time.
function moEvSetOpen(box, open) {
  const c = cueById(inspBody.dataset.cue);
  const e = c && c.type === 'klick' ? c.klick.midi.events[+box.dataset.ev] : null;
  inspBody.querySelectorAll('.mo-ev').forEach(b => {
    const on = open && b === box;
    if (!on && !b.classList.contains('closed')) {
      // closing: bring its summary up to date (rows may have changed while open)
      const be = c && c.klick.midi.events[+b.dataset.ev];
      const sum = b.querySelector('.mo-ev-sum');
      if (be && sum) sum.innerHTML = moEvSummaryHtml(be);
    }
    b.classList.toggle('closed', !on);
    const t = b.querySelector('.mo-ev-tog');
    if (t) { t.textContent = on ? '▾' : '▸'; t.title = on ? 'Close' : 'Open'; }
  });
  moEvOpen = open ? e : null;
}
inspBody.addEventListener('click', e => {
  const box = e.target.closest && e.target.closest('.mo-ev');
  if (!box || !inspBody.contains(box)) return;
  if (e.target.closest('[data-action$="-delete"]')) return;           // ✕ removes it, no opening
  if (e.target.closest('.mo-ev-tog') && !box.classList.contains('closed')) { moEvSetOpen(box, false); return; }
  if (box.classList.contains('closed')) moEvSetOpen(box, true);
}, true);
inspBody.addEventListener('focusin', e => {
  const box = e.target.closest && e.target.closest('.mo-ev');
  if (box && box.classList.contains('closed')) moEvSetOpen(box, true); // tabbed into it
});

inspBody.addEventListener('focusout', e => {
  // A field from a box already redrawn says nothing reliable about which change it was
  if (!inspBody.contains(e.target)) return;
  const box = e.target.closest && e.target.closest('.mo-ev');
  if (!box || (e.relatedTarget && box.contains(e.relatedTarget))) return;
  const f = box.querySelector('[data-f$=".bar"]');
  const m = f && /^midi\.k\.ev\.(\d+)\.bar$/.exec(f.dataset.f);
  const c = cueById(inspBody.dataset.cue);
  if (!m || !c || c.type !== 'klick' || mode !== 'edit') return;
  const ev = c.klick.midi.events[+m[1]];
  // After the field's own change has been applied
  setTimeout(() => { if (ev && cueById(inspBody.dataset.cue) === c) moMergeEvent(c, ev); }, 0);
});

// ── Klick cues: sending the changes as the click plays ────────────────
// A 15 ms tick looks at every running Klick cue with patch changes. Each
// change goes out with a Web MIDI timestamp for the moment its beat is
// heard (the same output timestamp the click is placed by, plus the click
// device's offset when the click has its own device), less that
// keyboard's Early by. A jump in the cue's timeline (seek, measure step,
// Restart) "chases": every keyboard is sent the patch it should have at
// the new place. Nothing past a waiting hold is sent until it's released.
const MO_LOOK = 0.1;            // seconds of changes sent ahead
const moRuns = new Map();       // engine instance id -> run | null (no patch changes)

function moEventsFor(inst) {
  const m = inst.klick.k.midi;
  const tl = inst.klick.tl;
  const list = [];
  for (const e of (m && m.events) || []) {
    let t;
    if (e.bar == null || e.beat == null) continue;    // not placed yet
    if (e.bar < tl.startBar) t = -Infinity;           // before a Rehearse-from measure: part of the chase
    else { t = tl.timeOfBeat(e.bar, e.beat, e.and); if (t == null) continue; }
    list.push({ t, e });
  }
  list.sort((a, b) => a.t - b.t);
  return list;
}

// Heard time of timeline position t, as performance.now() milliseconds
function moHeardMs(inst, t) {
  const ctx = engine.ctx;
  let ctxT, perfT;
  try {
    const ts = ctx.getOutputTimestamp();
    if (ts && ts.contextTime > 0 && ts.performanceTime > 0) { ctxT = ts.contextTime; perfT = ts.performanceTime; }
  } catch (_) {}
  if (ctxT == null) { ctxT = ctx.currentTime; perfT = performance.now() + (ctx.outputLatency || ctx.baseLatency || 0) * 1000; }
  let ms = perfT + (inst.anchor + t - ctxT) * 1000;
  const r = typeof engine.klickRouting === 'function' ? engine.klickRouting() : null;
  if (r && r.mode === 'device') ms += r.offsetMs || 0;     // the click is heard on its own device
  return ms;
}

function moRunSend(run, rows, atMs) {
  for (const s of rows) {
    const r = moResolve(s);
    if (r.err) continue;                             // shown in the cue list and inspector
    try {
      moSendPatch(r.dev, r.p, atMs == null ? null : Math.max(0, atMs - r.dev.lead));
    } catch (err) {
      if (!run.warned.has(r.dev.id)) { run.warned.add(r.dev.id); toast(err.message, 'err'); }
    }
  }
}

// The patch each keyboard should have at timeline position pos, and the
// index of the first change after it
function moStateAt(run, pos) {
  const now = {};                                    // device id -> row
  for (const s of run.start) if (s.device) now[s.device] = s;
  let i = 0;
  for (; i < run.events.length && run.events[i].t <= pos + 1e-6; i++) {
    for (const s of run.events[i].e.sends) if (s.device) now[s.device] = s;
  }
  return { now, next: i };
}
// Send every keyboard the patch it should have at timeline position pos
function moChase(inst, run, pos) {
  const st = moStateAt(run, pos);
  run.next = st.next;
  if (midiAccess) moRunSend(run, Object.values(st.now), null);
}

// Resend patches (Key Trigger / MIDI trigger, Klick View, Keyboards tab):
// after a sound was changed by hand, every keyboard gets its patch again,
// at once. With a Klick cue running, the patches it should have at this
// point; for any other keyboard, the last patch MiKue sent it.
function midiOutResend() {
  const rows = {};                                   // device id -> { device, patch }
  for (const [devId, patchId] of moLastSent) rows[devId] = { device: devId, patch: patchId };
  for (const inst of engine.klickInstances()) {
    const run = moRuns.get(inst.id);
    if (!run || inst.stopping) continue;
    const pos = inst.klick.held ? inst.klick.held.pos : engine.ctx.currentTime - inst.anchor;
    Object.assign(rows, moStateAt(run, pos).now);
  }
  const list = Object.values(rows).filter(s => !moResolve(s).err);
  if (!list.length) { toast('No patches to resend yet.', 'note'); return false; }
  const send = () => {
    const done = [], fails = [];
    for (const s of list) {
      const r = moResolve(s);
      try { moSendPatch(r.dev, r.p); done.push(`${r.dev.name} → ${r.p.name || moLoc(r.dev, r.p)}`); }
      catch (err) { fails.push(err.message); }
    }
    if (done.length) { toast(`Resent: ${done.join('  ·  ')}`, 'ok'); moIndicate(`Resent: ${done.join(' · ')}`, 'fired', 3000); }
    if (fails.length) toast(fails.join(' '), 'err');
  };
  if (midiAccess) send();
  else midiEnable(true).then(ok => ok ? send() : toast('MIDI couldn’t be turned on.', 'err'));
  return true;
}
// A Key Trigger / MIDI trigger action (same list as the other actions)
if (typeof KEY_TRIGGER_ACTIONS !== 'undefined') {
  KEY_TRIGGER_ACTIONS.push({ id: 'midiResend', group: 'MIDI', label: 'Resend patches',
    desc: 'Send every keyboard its current patch again (after a sound was changed by hand)', fn: () => midiOutResend() });
}
document.getElementById('btnMoResend').addEventListener('click', () => midiOutResend());

function moKlickTick() {
  if (typeof engine === 'undefined' || !engine.klickInstances) return;
  const live = new Set();
  for (const inst of engine.klickInstances()) {
    live.add(inst.id);
    if (inst.stopping) continue;
    const kl = inst.klick;
    if (!moRuns.has(inst.id)) {
      const m = kl.k.midi;
      if (!m || (!m.start.length && !m.events.length)) { moRuns.set(inst.id, null); continue; }
      if (!midiAccess) {                             // turn MIDI on, then pick this cue up
        if (!moEnabling && navigator.requestMIDIAccess) { moEnabling = true; midiEnable(true).finally(() => { moEnabling = false; }); }
        continue;
      }
      moAttachIfNeeded();
      const run = { start: m.start, events: moEventsFor(inst), next: 0, anchor: inst.anchor, held: false, heldPos: 0, warned: new Set() };
      moRuns.set(inst.id, run);
      moChase(inst, run, engine.ctx.currentTime - inst.anchor);
      continue;
    }
    const run = moRuns.get(inst.id);
    if (!run) continue;
    const pos = kl.held ? kl.held.pos : engine.ctx.currentTime - inst.anchor;
    if (kl.held) {
      // Holding: the engine moves the anchor every tick; just remember where
      run.held = true; run.heldPos = kl.held.pos; run.anchor = inst.anchor;
    } else if (run.held) {
      // Released (anchor moved, position carries on), or jumped while holding
      run.held = false;
      if (Math.abs(pos - run.heldPos) > 0.05) moChase(inst, run, pos);
      run.anchor = inst.anchor;
    } else if (Math.abs(inst.anchor - run.anchor) > 0.005) {
      run.anchor = inst.anchor;                       // seek, measure step, Restart
      moChase(inst, run, pos);
    }
    // Due changes, up to the next waiting hold
    const hold = kl.holds && kl.holds[kl.holdIdx];
    const limit = Math.min(pos + MO_LOOK, hold ? hold.t + 1e-6 : Infinity);
    while (run.next < run.events.length && run.events[run.next].t <= limit) {
      const ev = run.events[run.next++];
      moRunSend(run, ev.e.sends, ev.t < pos - 0.02 ? null : moHeardMs(inst, ev.t));
    }
  }
  for (const id of [...moRuns.keys()]) if (!live.has(id)) moRuns.delete(id);
}
setInterval(moKlickTick, 15);

// A MIDI cue's patches as text (Klick View: Next, and while it's the song)
function midiOutCueText(c) { return c && c.midi ? moRowsText(c.midi.sends) : ''; }

function moRowsText(rows) {
  return rows.map(s => { const r = moResolve(s); return r.err ? null : `${r.dev.name} → ${r.p.name || moLoc(r.dev, r.p)}`; }).filter(Boolean).join('  ·  ');
}

// What a Klick cue's GO will send (Klick View while stopped or ready):
// its At GO rows, or from a measure, the patches in force there.
function midiOutReadyText(c, fromBar) {
  if (c && c.type === 'midi') { const t = midiOutCueText(c); return t ? { label: 'At GO', text: t } : null; }
  if (!c || c.type !== 'klick' || !c.klick.midi) return null;
  const m = c.klick.midi;
  const from = fromBar != null && fromBar > c.klick.firstBar ? fromBar : null;
  const now = {};
  for (const s of m.start) if (s.device) now[s.device] = s;
  if (from != null) {
    const ev = m.events.slice();
    moEvSort(ev);
    for (const e of ev) { if (e.bar == null || e.beat == null || e.bar >= from) break; for (const s of e.sends) if (s.device) now[s.device] = s; }
  }
  const text = moRowsText(Object.values(now));
  return text ? { label: from != null ? `From m ${from}` : 'At GO', text } : null;
}

// What Klick View shows: the cue's changes as timeline times, with text.
// The At GO rows come first (time 0), so they show as GO sends them.
function midiOutViewList(inst) {
  if (!inst || !inst.klick || !inst.klick.k.midi) return null;
  const out = [];
  const st = moRowsText(inst.klick.k.midi.start);
  if (st) out.push({ t: 0, bar: null, label: 'At GO', text: st });
  for (const { t, e } of moEventsFor(inst)) {
    if (!Number.isFinite(t)) continue;
    const text = moRowsText(e.sends);
    if (text) out.push({ t, bar: e.bar, beat: e.beat, and: e.and, text });
  }
  return out;
}

// ── MIDI window: tabs ─────────────────────────────────────────────────
const moInPane = document.getElementById('midiInPane');
const moOutPane = document.getElementById('midiOutPane');
const moModal = midiOverlay.querySelector('.kt-modal');
const moDevsEl = document.getElementById('moDevs');
const moInd = document.getElementById('moIndicator');
const moIndLabel = document.getElementById('moIndicatorLabel');

function moShowTab(tab) {
  const out = tab === 'out';
  moInPane.classList.toggle('hidden', out);
  moOutPane.classList.toggle('hidden', !out);
  moModal.classList.toggle('mo-wide', out);
  midiOverlay.querySelectorAll('[data-mo-tab]').forEach(b => b.classList.toggle('on', b.dataset.moTab === tab));
  if (out) {
    if (typeof midiLearning !== 'undefined' && midiLearning) { midiLearning = null; midiRender(); }
    moRender();
    moIndicate(moLearn ? moLearnText() : 'waiting…', moLearn ? 'armed' : '');
  } else if (moLearn) { moLearn = null; }
}
// Straight to the Keyboards tab (the MIDI cue's Keyboards… button)
function midiOutOpen() {
  midiOpen();
  moShowTab('out');
}
midiOverlay.querySelectorAll('[data-mo-tab]').forEach(b => b.addEventListener('click', () => moShowTab(b.dataset.moTab)));
// The Klick pop-up's MIDI… opens on the Triggers tab, as before
document.getElementById('btnMidiTriggers').addEventListener('click', () => moShowTab('in'));
// Closing the window (Close or Esc) ends a Learn
// The inspector of a MIDI or Klick cue lists keyboards and patches: redraw it after changes
function moRefreshInspector() {
  if (!inspectorOpen) return;
  const c = cueById(standbyId);
  if (c && (c.type === 'midi' || c.type === 'klick')) buildInspector();
}
new MutationObserver(() => {
  if (midiIsOpen()) return;
  if (moLearn) moLearn = null;
  moRefreshInspector();            // closing the window: + Row etc. reflect the keyboards now set up
})
  .observe(midiOverlay, { attributes: true, attributeFilter: ['class'] });

function moIndicate(text, kind, hold) {
  clearTimeout(moIndTimer);
  moInd.className = 'kt-indicator' + (kind ? ' ' + kind : '');
  moIndLabel.textContent = text;
  if (hold) moIndTimer = setTimeout(() => {
    moInd.className = 'kt-indicator' + (moLearn ? ' armed' : '');
    moIndLabel.textContent = moLearn ? moLearnText() : 'waiting…';
  }, hold);
}
function moLearnText() {
  const dev = moLearn && midiOutDevice(moLearn.dev);
  return dev ? `Choose the sound on ${dev.name} (listening on channel ${dev.channel})…` : 'waiting…';
}

// ── MIDI window: Keyboards tab ────────────────────────────────────────
function moRenderStatus() {
  const dot = document.getElementById('moStatusDot');
  const txt = document.getElementById('moStatusText');
  const btn = document.getElementById('btnMoEnable');
  if (!navigator.requestMIDIAccess) { dot.className = 'midi-dot err'; txt.textContent = 'MIDI isn’t available here.'; btn.style.display = 'none'; return; }
  if (!midiAccess) { dot.className = 'midi-dot'; txt.textContent = 'MIDI is off. Click Enable MIDI.'; btn.style.display = ''; return; }
  const names = moPortKeys().map(k => k.key);
  dot.className = 'midi-dot ' + (names.length ? 'ok' : 'warn');
  txt.textContent = names.length ? `MIDI on · outputs: ${names.join(', ')}` : 'MIDI on · no output ports connected';
  btn.style.display = 'none';
}

function moPortOptions(dev) {
  const names = moPortKeys().map(k => k.key);
  const opts = [{ value: '', label: midiAccess ? '(choose a port)' : '(MIDI is off)' }, ...names.map(n => ({ value: n, label: n }))];
  if (dev.port && !names.includes(dev.port)) {
    opts.push({ value: dev.port, label: moPortShared(dev.port) ? `${dev.port} (using the first one)` : `${dev.port} (not connected)` });
  }
  return opts;
}

function moNumOpts(from, to) { const o = []; for (let i = from; i <= to; i++) o.push({ value: i, label: String(i) }); return o; }

function moLocHtml(dev, p, dis) {
  if (moIsNord(dev.kind)) {
    const n = MO_NORD[dev.kind];
    const l = moNordFromRaw(p, dev.kind);
    const type = `<select class="mi-select" data-mo-p="nType" title="Program or Live program"${dis}>${optionList([{ value: 'prog', label: 'Program' }, { value: 'live', label: 'Live' }], l.type)}</select>`;
    if (l.type === 'live') return `${type}<select class="mi-select" data-mo-p="nLive" title="Live program"${dis}>${optionList(moNumOpts(1, n.live), l.live)}</select>`;
    return `${type}<select class="mi-select" data-mo-p="nBank" title="Bank"${dis}>${optionList(MO_NORD_LETTERS.slice(0, n.banks).map((b, i) => ({ value: i, label: b })), l.bank)}</select>` +
      `<select class="mi-select" data-mo-p="nPage" title="Page"${dis}>${optionList(moNumOpts(1, n.pages), l.page)}</select>` +
      `<select class="mi-select" data-mo-p="nNum" title="Number on the page"${dis}>${optionList(moNumOpts(1, n.perPage), l.num)}</select>`;
  }
  const b = moBankMode(dev);
  const num = (k, v, min, max, title, ph) => `<input class="mi-input" type="number" step="1" min="${min}" max="${max}" data-mo-p="${k}" value="${v}" title="${title}" placeholder="${ph}"${dis}>`;
  return (b !== 'none' ? num('msb', p.msb, 0, 127, 'Bank Select MSB (CC0)', 'MSB') : '') +
    (b === 'msblsb' ? num('lsb', p.lsb, 0, 127, 'Bank Select LSB (CC32)', 'LSB') : '') +
    num('pc', p.pc + dev.base, dev.base, 127 + dev.base, `Program number (${dev.base}–${127 + dev.base})`, 'PC');
}

function moLocHead(dev) {
  if (moIsNord(dev.kind)) return 'Type · Bank · Page · No.';
  const b = moBankMode(dev);
  return (b === 'msblsb' ? 'MSB · LSB · ' : b === 'msb' ? 'MSB · ' : '') + 'Program';
}

function moRender() {
  if (!moDevsEl) return;
  const devs = midiOutDevices();
  const edit = mode === 'edit';
  const dis = edit ? '' : ' disabled';
  document.getElementById('btnMoAddDev').disabled = !edit;
  moRenderStatus();
  if (!devs.length) {
    moDevsEl.innerHTML = `<div class="mo-empty">No keyboards yet. ${edit ? 'Click + Keyboard to add one.' : 'Switch to Edit mode to add one.'}</div>`;
    return;
  }
  moDevsEl.innerHTML = devs.map(dev => {
    const generic = dev.kind === 'generic';
    const port = moPortFor(dev);
    const warn = !midiAccess ? '' : !dev.port ? 'Choose the MIDI port this keyboard is connected to.'
      : !port ? `“${dev.port}” isn’t connected. Plug it in, or choose another port.`
      : moPortShared(dev.port) ? `More than one port is named “${dev.port}”. Choose (1) or (2), then use Send to check it reaches this keyboard.` : '';
    const opts = generic
      ? `<label class="mo-lbl"><span class="mi-label">Bank select</span><select class="mi-select mo-bank" data-mo="bank"${dis}>${optionList(MO_BANK_MODES, dev.bank)}</select></label>
         <label class="mo-lbl"><span class="mi-label">Numbers from</span><select class="mi-select mo-ch" data-mo="base"${dis}>${optionList([{ value: 1, label: '1' }, { value: 0, label: '0' }], dev.base)}</select></label>`
      : '<span class="mo-note">Sends Bank Select MSB + LSB, then Program Change. On the Nord, MIDI › Program Change must include Receive.</span>';
    const patches = dev.patches.map(p => {
      const learning = moLearn && moLearn.dev === dev.id && moLearn.patch === p.id;
      return `<div class="mo-patch${learning ? ' learning' : ''}" data-patch="${esc(p.id)}">
          <input class="mi-input" data-mo-p="name" value="${esc(p.name)}" placeholder="Patch name" spellcheck="false"${dis}>
          <div class="mo-loc">${moLocHtml(dev, p, dis)}</div>
          ${edit ? `<button class="mi-btn${learning ? ' armed' : ''}" data-mo-act="learn" title="Choose the sound on the keyboard to fill this in">${learning ? 'Cancel' : 'Learn'}</button>` : '<span></span>'}
          <button class="mi-btn" data-mo-act="send" title="Send this patch change now">Send</button>
          ${edit ? '<button class="mi-btn kl-x" data-mo-act="del-patch" title="Delete this patch">✕</button>' : '<span></span>'}
        </div>`;
    }).join('');
    return `<div class="mo-dev" data-dev="${esc(dev.id)}">
        <div class="mo-dev-head">
          <input class="mi-input mo-dev-name" data-mo="name" value="${esc(dev.name)}" placeholder="Keyboard name" spellcheck="false"${dis}>
          <select class="mi-select" data-mo="kind" title="Kind of keyboard"${dis}>${optionList(MO_KINDS, dev.kind)}</select>
          ${edit ? '<button class="mi-btn kl-x" data-mo-act="del-dev" title="Delete this keyboard">✕</button>' : '<span></span>'}
        </div>
        <div class="mo-dev-row">
          <label class="mo-lbl"><span class="mi-label">Port</span><select class="mi-select mo-port" data-mo="port"${dis}>${optionList(moPortOptions(dev), dev.port)}</select></label>
          <label class="mo-lbl"><span class="mi-label">Channel</span><select class="mi-select mo-ch" data-mo="channel"${dis}>${optionList(moNumOpts(1, 16), dev.channel)}</select></label>
          <label class="mo-lbl" title="Klick cues send this keyboard’s beat changes this much early, for a keyboard that’s slow to switch sounds"><span class="mi-label">Early by</span><input class="mi-input mo-lead" type="number" step="5" min="0" max="500" data-mo="lead" value="${dev.lead}"${dis}><span class="mi-label">ms</span></label>
          ${opts}
        </div>
        ${warn ? `<div class="mo-warn">${esc(warn)}</div>` : ''}
        <div class="mo-patches">
          ${dev.patches.length
            ? `<div class="mo-patch mo-patch-head"><span>Patch</span><span>${moLocHead(dev)}</span><span></span><span></span><span></span></div>${patches}`
            : '<div class="mo-none">No patches yet.</div>'}
        </div>
        ${edit ? '<div class="mo-dev-btns"><button class="mi-btn" data-mo-act="add-patch">+ Patch</button></div>' : ''}
      </div>`;
  }).join('');
}

// After any change: the cue list and an open MIDI cue inspector show patch names
function moChanged(rerender) {
  markDirty();
  if (rerender) moRender();
  renderCueList();
  renderStandby();
  moRefreshInspector();
}

function moDefaultPort() {
  const names = moPortKeys().map(k => k.key).filter(n => !/wavetable|gs synth/i.test(n));
  return names.length === 1 ? names[0] : '';
}

function moAddDevice() {
  if (mode !== 'edit') return;
  const devs = midiOutDevices();
  const dev = moNormDevice({ name: `Keys ${devs.length + 1}`, kind: 'generic', port: moDefaultPort(), channel: Math.min(16, devs.length + 1), bank: 'msblsb', base: 1, patches: [] });
  devs.push(dev);
  moPortUp.set(dev.id, !!moPortFor(dev));
  moChanged(true);
  const inp = moDevsEl.querySelector('.mo-dev:last-child .mo-dev-name');
  if (inp) { inp.focus(); inp.select(); inp.scrollIntoView({ block: 'nearest' }); }
}

function moCuesUsing(devId, patchId) {
  return show.cues.filter(c => c.type === 'midi' && c.midi.sends.some(s => s.device === devId && (patchId == null || s.patch === patchId)));
}

// Field edits. Typing (names, numbers) updates without redrawing, so the
// cursor stays put; dropdowns and a finished number redraw.
function moApply(el, finished) {
  const card = el.closest('.mo-dev');
  const dev = card && midiOutDevice(card.dataset.dev);
  if (!dev || mode !== 'edit') return;
  const v = el.value;
  if (el.dataset.mo) {
    switch (el.dataset.mo) {
      case 'name':    dev.name = v; moChanged(false); return;
      case 'lead': {
        const n = parseInt(v, 10);
        if (Number.isFinite(n)) { dev.lead = Math.max(0, Math.min(500, n)); markDirty(); }
        if (finished) el.value = String(dev.lead);
        return;
      }
      case 'kind':
      {
        const was = dev.kind;
        dev.kind = MO_KINDS.some(x => x.value === v) ? v : 'generic';
        if (moIsNord(dev.kind)) dev.patches.forEach(p => {
          // Nord to Nord: keep each patch's Bank / Page / No. (or Live number) as shown;
          // from Generic: snap the numbers to a real location on this Nord
          const loc = moIsNord(was) ? moNordFromRaw(p, was) : moNordFromRaw(p, dev.kind);
          moNordToRaw(p, loc, dev.kind);
        });
        break;
      }
      case 'port':    dev.port = v; break;
      case 'channel': dev.channel = Math.max(1, Math.min(16, parseInt(v, 10) || 1)); break;
      case 'bank':    dev.bank = MO_BANK_MODES.some(b => b.value === v) ? v : 'msblsb'; break;
      case 'base':    dev.base = v === '0' ? 0 : 1; break;
      default: return;
    }
    moPortUp.set(dev.id, !!moPortFor(dev));   // the disconnect toast starts from here
    moChanged(true);
    return;
  }
  const row = el.closest('.mo-patch');
  const p = row && moPatch(dev, row.dataset.patch);
  if (!p || !el.dataset.moP) return;
  const k = el.dataset.moP;
  if (k === 'name') { p.name = v; moChanged(false); return; }
  if (k === 'msb' || k === 'lsb' || k === 'pc') {
    const n = parseInt(v, 10);
    const shown = () => String(k === 'pc' ? p.pc + dev.base : p[k]);
    if (!Number.isFinite(n)) { if (finished) el.value = shown(); return; }   // half-typed: wait; left blank: put it back
    p[k] = clamp7(k === 'pc' ? n - dev.base : n);
    if (finished && el.value !== shown()) el.value = shown();               // out of range: show what was kept
    moChanged(false);
    return;
  }
  // Nord location dropdowns (moNordToRaw keeps them in range for the model)
  const l = moNordFromRaw(p, dev.kind);
  if (k === 'nType') {
    moNordToRaw(p, v === 'live' ? { type: 'live', live: 1 } : { type: 'prog', bank: 0, page: 1, num: 1 }, dev.kind);
  } else if (l.type === 'live') {
    if (k === 'nLive') moNordToRaw(p, { type: 'live', live: parseInt(v, 10) || 1 }, dev.kind);
  } else {
    if (k === 'nBank') l.bank = parseInt(v, 10) || 0;
    if (k === 'nPage') l.page = parseInt(v, 10) || 1;
    if (k === 'nNum')  l.num = parseInt(v, 10) || 1;
    moNordToRaw(p, l, dev.kind);
  }
  moChanged(true);
}

moDevsEl.addEventListener('input', e => {
  const el = e.target;
  if (el.tagName === 'INPUT' && (el.dataset.mo || el.dataset.moP)) moApply(el, false);
});
moDevsEl.addEventListener('change', e => {
  const el = e.target;
  if (el.tagName === 'SELECT' || (el.tagName === 'INPUT' && el.type === 'number')) moApply(el, true);
});

moDevsEl.addEventListener('click', async e => {
  const btn = e.target.closest('[data-mo-act]');
  if (!btn) return;
  const card = btn.closest('.mo-dev');
  const dev = card && midiOutDevice(card.dataset.dev);
  if (!dev) return;
  const row = btn.closest('.mo-patch');
  const p = row ? moPatch(dev, row.dataset.patch) : null;
  const act = btn.dataset.moAct;

  if (act === 'send' && p) {
    const send = () => {
      try {
        moSendPatch(dev, p);
        moIndicate(`Sent ${dev.name} · ${p.name || '(unnamed)'}: ${midiOutMessages(dev, p).map(moMsgText).join(', ')} on channel ${dev.channel}`, 'fired', 3000);
      } catch (err) { moIndicate(err.message, 'warn', 4000); }
    };
    if (midiAccess) send();
    else if (await midiEnable(false)) { moAttachIfNeeded(); moRender(); send(); }
    else moIndicate('MIDI couldn’t be turned on.', 'warn', 4000);
    return;
  }
  if (mode !== 'edit') return;

  if (act === 'add-patch') {
    dev.patches.push(moNormPatch({ name: '', msb: 0, lsb: 0, pc: 0 }));
    moChanged(true);
    const inp = moDevsEl.querySelector(`.mo-dev[data-dev="${CSS.escape(dev.id)}"] .mo-patch:last-child input[data-mo-p="name"]`);
    if (inp) { inp.focus(); inp.scrollIntoView({ block: 'nearest' }); }
  } else if (act === 'del-patch' && p) {
    const used = moCuesUsing(dev.id, p.id);
    if (used.length) {
      const ans = await ask(`Delete patch “${p.name || moLoc(dev, p)}”?`,
        `${used.length} MIDI cue${used.length === 1 ? ' uses' : 's use'} it: ${used.map(cueLabel).join(', ')}. ${used.length === 1 ? 'It' : 'They'} will show “patch deleted”.`,
        [{ label: 'Cancel', value: 'cancel' }, { label: 'Delete', value: 'delete', cls: 'mi-btn-red' }], 'cancel');
      if (ans !== 'delete') return;
    }
    if (moLearn && moLearn.patch === p.id) moLearn = null;
    dev.patches.splice(dev.patches.indexOf(p), 1);
    moChanged(true);
  } else if (act === 'del-dev') {
    const used = moCuesUsing(dev.id, null);
    const ans = await ask(`Delete keyboard “${dev.name}” and its ${dev.patches.length} patch${dev.patches.length === 1 ? '' : 'es'}?`,
      used.length ? `${used.length} MIDI cue${used.length === 1 ? ' uses' : 's use'} it: ${used.map(cueLabel).join(', ')}. ${used.length === 1 ? 'It' : 'They'} will show “keyboard deleted”.` : '',
      [{ label: 'Cancel', value: 'cancel' }, { label: 'Delete', value: 'delete', cls: 'mi-btn-red' }], 'cancel');
    if (ans !== 'delete') return;
    if (moLearn && moLearn.dev === dev.id) moLearn = null;
    const devs = midiOutDevices();
    devs.splice(devs.indexOf(dev), 1);
    moPortUp.delete(dev.id);
    moChanged(true);
  } else if (act === 'learn' && p) {
    if (moLearn && moLearn.patch === p.id) { moLearn = null; moRender(); moIndicate('waiting…', ''); return; }
    if (!midiAccess && !(await midiEnable(false))) { moIndicate('MIDI couldn’t be turned on.', 'warn', 4000); return; }
    moAttachIfNeeded();
    if (![...midiAccess.inputs.values()].length) {
      moIndicate('No MIDI inputs: Learn needs the keyboard’s MIDI Out (or its USB) connected to this computer.', 'warn', 6000);
      return;
    }
    moLearn = { dev: dev.id, patch: p.id, msb: null, lsb: null };
    moRender();
    moIndicate(moLearnText(), 'armed');
  }
});

function moMsgText(m) {
  return (m[0] & 0xF0) === 0xB0 ? `CC${m[1]} ${m[2]}` : `PC ${m[1]}`;
}

document.getElementById('btnMoAddDev').addEventListener('click', moAddDevice);
document.getElementById('btnMoEnable').addEventListener('click', async () => {
  if (await midiEnable(false)) { moAttachIfNeeded(); moRender(); renderCueList(); }
  else moRenderStatus();
});

// ── Learn: what the keyboard sends ────────────────────────────────────
function moOnMessage(ev) {
  if (!moLearn) return;
  if (!midiIsOpen()) { moLearn = null; return; }
  const [st, d1 = 0, d2 = 0] = ev.data || [];
  const type = st & 0xF0;
  if (type !== 0xB0 && type !== 0xC0) return;
  const ch = (st & 0x0F) + 1;
  const dev = midiOutDevice(moLearn.dev);
  const p = moPatch(dev, moLearn.patch);
  if (!dev || !p) { moLearn = null; moRender(); return; }
  if (ch !== dev.channel) {
    if (type === 0xC0) moIndicate(`Heard a program change on channel ${ch}, but ${dev.name} is set to channel ${dev.channel}.`, 'warn', 5000);
    return;
  }
  if (type === 0xB0) {
    if (d1 === 0) moLearn.msb = d2;
    else if (d1 === 32) moLearn.lsb = d2;
    return;
  }
  // Program Change: keep it, with any Bank Select that came just before it
  p.pc = clamp7(d1);
  if (moLearn.msb != null) p.msb = clamp7(moLearn.msb);
  if (moLearn.lsb != null) p.lsb = clamp7(moLearn.lsb);
  let note = '';
  if (dev.kind === 'generic') {
    if (moLearn.lsb != null && dev.bank !== 'msblsb') { dev.bank = 'msblsb'; note = ' Bank select set to MSB + LSB (the keyboard sent both).'; }
    else if (moLearn.msb != null && dev.bank === 'none') { dev.bank = 'msb'; note = ' Bank select set to MSB (the keyboard sent it).'; }
  }
  if (moLearn.msb == null && moLearn.lsb == null && moBankMode(dev) !== 'none') note += ' No Bank Select came with it, so the bank was left as it was.';
  moLearn = null;
  moChanged(true);
  moIndicate(`Learned ${p.name || 'patch'}: ${moLoc(dev, p)}.${note}`, 'fired', note ? 7000 : 3000);
}

// ── Ports coming and going ────────────────────────────────────────────
function moAttachInputs() {
  if (!midiAccess) return;
  midiAccess.inputs.forEach(i => {
    if (moInputs.has(i)) return;
    moInputs.add(i);
    i.addEventListener('midimessage', moOnMessage);
    try { const r = i.open(); if (r && r.catch) r.catch(() => {}); } catch (_) {}
  });
}
function moAttachIfNeeded() {
  if (!midiAccess || moAttached === midiAccess) return;
  moAttached = midiAccess;
  midiAccess.addEventListener('statechange', moOnState);
  moAttachInputs();
}

// Toast when a keyboard's port goes away or comes back (once per change),
// and once per opened show for ports that aren't there.
function moCheckPorts(opening) {
  if (!midiAccess) return;
  for (const dev of midiOutDevices()) {
    if (!dev.port) continue;
    const up = !!moPortFor(dev);
    const was = moPortUp.get(dev.id);
    moPortUp.set(dev.id, up);
    if (opening) { if (!up) toast(`${dev.name}: MIDI port “${dev.port}” isn’t connected.`, 'err'); continue; }
    if (was === true && !up) toast(`${dev.name}: MIDI port “${dev.port}” disconnected.`, 'err');
    else if (was === false && up) toast(`${dev.name}: MIDI port “${dev.port}” connected.`, 'ok');
  }
}

let moStateTimer = null;
function moOnState() {
  moAttachInputs();
  clearTimeout(moStateTimer);
  moStateTimer = setTimeout(() => {      // a plug-in sends several events: act once
    moCheckPorts(false);
    if (midiIsOpen() && !moOutPane.classList.contains('hidden')) moRender();
    renderCueList();
    renderStandby();
  }, 150);
}

// A show with keyboards turns MIDI on by itself; checks ports as each show opens
let moEnableTriedFor = null;   // once per show, so a refused permission isn't asked every second
setInterval(() => {
  const devs = midiOutDevices();
  if (!midiAccess && devs.length && !moEnabling && navigator.requestMIDIAccess && moEnableTriedFor !== show) {
    moEnableTriedFor = show;
    moEnabling = true;
    midiEnable(true).finally(() => { moEnabling = false; });
  }
  if (!midiAccess) return;
  moAttachIfNeeded();
  if (moShowSeen !== show) {
    moShowSeen = show;
    moPortUp.clear();
    moCheckPorts(true);
    renderCueList();
    renderStandby();
  }
}, 1000);

// With the MIDI window open, keys don't reach the cue list (Space = GO,
// Delete = delete cue…), except while typing in a field. Esc still closes it.
window.addEventListener('keydown', e => {
  if (!midiIsOpen() || modalOpen()) return;
  if (e.key === 'Escape' || e.key === 'F1' || e.ctrlKey || e.metaKey) return;
  if (isField(e.target)) return;
  if (e.code === 'Space' || e.key === 'Enter' || e.key === 'Delete' || e.key === 'Backspace' || e.key.startsWith('Arrow')) {
    // Let Space/Enter press a focused button in the window, as usual
    if ((e.code === 'Space' || e.key === 'Enter') && e.target.tagName === 'BUTTON' && midiOverlay.contains(e.target)) { e.stopImmediatePropagation(); return; }
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}, true);
