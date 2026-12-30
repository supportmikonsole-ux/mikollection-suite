/**
 * MiKollection packages: added to MiKue's page by tool-host.js. The standalone
 * MiKue doesn't have this.
 *
 * Exit closes the whole package, and another app can still say Cancel after
 * MiKue has answered. So MiKue's sound goes on until everything really closes
 * (standalone MiKue stops it as it answers). While something is playing, Exit
 * from any app comes to MiKue first and says so.
 */
(() => {
  const ownExit = window.exitCmd, ownReset = window.resetRuntime, ownAsk = window.ask;
  if (typeof ownExit !== 'function' || typeof ownReset !== 'function' || typeof ownAsk !== 'function' || typeof engine === 'undefined') {
    console.error('[package] MiKue: its Exit has changed; sound stops when it answers');
    return;
  }
  const playing = () => engine.instances.size > 0 || pending.size > 0;
  let exiting = false;

  window.exitCmd = async function () {
    exiting = true;
    try { return await ownExit.apply(this, arguments); } finally { exiting = false; }
  };
  window.resetRuntime = function () { if (!exiting) return ownReset.apply(this, arguments); };
  window.ask = function (message, detail, ...rest) {
    if (exiting && playing()) detail = 'Sound is still playing, or about to. It stops when you exit.\n' + String(detail || '');
    return ownAsk.call(this, message, detail, ...rest);
  };

  window.__miExitAsk = playing;
  window.__miClosing = () => ownReset();
})();
