'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKue: link to MiKonsole through its phone-remote relay
   (mikonsole_server_node.js, started by MiKonsole on port 8080).

   Listening: MiKue long-polls GET /poll/remote?since=N like the phone
   does, so it receives MiKonsole's cue list and current cue whenever
   MiKonsole pushes state. That only happens while MiKonsole's Phone
   Remote is set to Connect.

   Sending: POST /push/remote with { cmd: 'goToCue', idx } or
   { cmd: 'cueGo' }, the same commands the phone sends.

   Safety: the relay queues commands when MiKonsole is not listening and
   delivers them all once it connects. To avoid a burst of stale GOs,
   MiKue only sends while it has received MiKonsole state ("linked").
   ════════════════════════════════════════════════════════════════════ */

(() => {

class MiKonsoleLink {
  constructor(baseUrl) {
    this.baseUrl = (baseUrl || 'http://localhost:8080').replace(/\/+$/, '');
    this.status = 'off';        // 'off' = relay unreachable (MiKonsole not running)
                                // 'relay' = relay up, no state from MiKonsole yet
                                // 'linked' = MiKonsole state received
    this.state = null;          // last state: { cues:[{label,...}], cueIndex, ... }
    this.seq = -1;
    this.onChange = null;
    this._running = false;
    this._abort = null;
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._loop();
  }

  stop() {
    this._running = false;
    if (this._abort) { try { this._abort.abort(); } catch (_) {} }
  }

  _set(status) {
    const changed = status !== this.status;
    this.status = status;
    if (changed && typeof this.onChange === 'function') this.onChange(this);
  }

  async _loop() {
    while (this._running) {
      const ctrl = new AbortController();
      this._abort = ctrl;
      // The long-poll below can take 10 s to answer when MiKonsole has no
      // state, so a quick probe shows "running" right away. Any HTTP answer
      // (even 404) means the relay is up.
      if (this.status === 'off') {
        const up = await this._probe();
        if (!this._running) return;
        if (!up) { await sleep(3000); continue; }   // one failed request per 3 s while MiKonsole is closed
        this._set('relay');
      }
      const timer = setTimeout(() => ctrl.abort(), 15000);   // relay answers within 10 s
      try {
        const r = await fetch(`${this.baseUrl}/poll/remote?since=${this.seq}`, { signal: ctrl.signal, cache: 'no-store' });
        clearTimeout(timer);
        const msg = await r.json();
        if (msg && Array.isArray(msg.cues)) {
          this.state = msg;
          if (Number.isFinite(msg.seq)) this.seq = msg.seq;
          const was = this.status;
          this.status = 'linked';
          if (typeof this.onChange === 'function') this.onChange(this, was);
        } else {
          // Heartbeat. seq 0 means MiKonsole has never pushed state.
          if (this.status !== 'linked') this._set('relay');
        }
      } catch (_) {
        clearTimeout(timer);
        if (!this._running) return;
        this.state = null;
        this.seq = -1;
        this._set('off');
        await sleep(3000);
      }
    }
  }

  async _probe() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    try {
      // GET /remote just serves the phone page: harmless, unlike /poll/console
      // (which would take a command meant for MiKonsole)
      await fetch(`${this.baseUrl}/remote`, { signal: ctrl.signal, cache: 'no-store' });
      return true;
    } catch (_) {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  // MiKonsole cue list for pickers: [{ idx, label }]
  cueList() {
    if (!this.state || !Array.isArray(this.state.cues)) return [];
    return this.state.cues
      .map((c, i) => ({ idx: i, label: (c && c.label) || `Cue ${i + 1}`, divider: c && c.divider }))
      .filter(c => !c.divider);
  }

  currentCueLabel() {
    if (!this.state || !Array.isArray(this.state.cues)) return '';
    const i = this.state.cueIndex;
    if (!Number.isInteger(i) || i < 0 || i >= this.state.cues.length) return '';
    return (this.state.cues[i] && this.state.cues[i].label) || `Cue ${i + 1}`;
  }

  // Returns { ok:true } or { ok:false, reason }
  async send(command) {
    if (this.status !== 'linked') {
      return {
        ok: false,
        reason: this.status === 'off'
          ? 'MiKonsole is not running (no relay on port 8080).'
          : 'MiKonsole is running but its Phone Remote is not connected. In MiKonsole, open Phone Remote and click Connect.'
      };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1500);
    try {
      const r = await fetch(`${this.baseUrl}/push/remote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(command),
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!r.ok) return { ok: false, reason: `Relay answered ${r.status}.` };
      return { ok: true };
    } catch (err) {
      clearTimeout(timer);
      return { ok: false, reason: 'Could not reach the MiKonsole relay.' };
    }
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

window.MiKonsoleLink = MiKonsoleLink;

})();
