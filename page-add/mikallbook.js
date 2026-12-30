/**
 * MiKollection packages: added to MiKallbook's page by tool-host.js. The
 * standalone MiKallbook doesn't have this.
 *
 * MiKast's calls and sign-ins already come in by themselves (mikast-link.js).
 * Here the show is then saved again quietly if nothing was unsaved, so
 * MiKallbook doesn't ask about changes nobody made in it.
 *
 * A running order made from a MiKhoral program follows it by itself, in Edit
 * mode only (never while a show is being called): when the show is opened, and
 * when MiKallbook comes to the front. It uses khoral.js's own khDiff / khApply:
 * what was changed here is kept and every GO point stays. An item taken out of
 * the program is flagged, never removed. The Re-sync button still shows the preview.
 *
 * Exit from any app comes here first while a session is running, operators are
 * following, or the script's text is being edited.
 */
(() => {
  // ── Exit ──
  window.__miExitAsk = () => !!openSession() || textEditorOpen || (linkRole === 'host' && !!hostInfo && hostInfo.clients.length > 0);

  // ── Saving quietly ──
  let saveTimer = null;
  // The show as text, to tell whether anything was changed here. MiKallbook sets the
  // MiKast link's own path a moment after reading it, so that doesn't count.
  function showKey() {
    const s = serializeShow();
    if (s.mikast) s.mikast.path = s.mikast.rel = '';
    return JSON.stringify(s);
  }
  function quietSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveQuietly, 1200); }
  async function saveQuietly() {
    const file = show, at = showPath;
    if (!dirty || !quiet || quiet.file !== file || !at) return;
    if (modalOpen()) { quietSoon(); return; }
    const data = serializeShow(), text = showKey();
    if (text !== quiet.text) { quiet = null; return; }                    // changed here since: the next Save has it
    let r = null;
    if (await window.miPackage.fileChanged()) return;               // Save asks about that; this doesn't
    try { r = await bridge.saveShow(data, at); } catch (_) {}
    if (!r || r.error || r.canceled) return;                              // it stays unsaved, and MiKallbook says so
    if (show !== file || showPath !== at || showKey() !== text) return;   // edited while saving
    quiet = null;
    dirty = false;
    timingAfterSave();
    renderHeader();
  }
  let quiet = null;                          // { file, text }: the show as it was left by a change nobody made here
  // Run something that may change the show by itself
  function byItself(fn) {
    const mine = dirty && !(quiet && quiet.file === show && showKey() === quiet.text);
    const r = fn();
    if (dirty && !mine && showPath) { quiet = { file: show, text: showKey() }; quietSoon(); }
    return r;
  }

  const ownSync = window.syncFromMikast;
  if (typeof ownSync === 'function') window.syncFromMikast = function () { return byItself(() => ownSync.apply(this, arguments)); };
  else console.error('[package] MiKallbook: quiet saving is off (mikast-link.js has changed)');

  // ── The MiKhoral program ──
  if (![window.khCheckOnOpen, window.khRead, window.khDiff, window.khApply].every(f => typeof f === 'function')) {
    console.error('[package] MiKallbook: automatic MiKhoral sync is off (khoral.js has changed)');
    return;
  }
  let timer = null, running = false, lastRead = 0;
  function busy() { return textEditorOpen || modalOpen() || !!document.querySelector('.modal-overlay.open, .start-overlay.open') || (isField(document.activeElement) && document.hasFocus()); }
  function queue(ms) { clearTimeout(timer); timer = setTimeout(() => sync(false), ms); }
  async function sync(say) {
    if (running || !show.mikhoral || !isRO() || mode !== 'edit') return;
    if (busy()) { queue(1500); return; }
    running = true;
    try {
      const file = show, ref = show.mikhoral;
      lastRead = Date.now();
      const r = await khRead({ path: ref.path, rel: ref.rel });
      if (show !== file || show.mikhoral !== ref || mode !== 'edit') return;
      if (!r.ok) { if (say) toast(`MiKhoral: ${r.message || 'the library can’t be read.'}`, 'note'); return; }
      if (ref.libraryId && r.library.id && r.library.id !== ref.libraryId) { if (say) toast(`MiKhoral: ${r.library.name} isn’t the library this running order came from.`, 'note'); return; }
      const prog = r.programs.find(p => p.id === ref.programId);
      if (!prog) { if (say) toast(`MiKhoral: “${ref.programName}” is no longer in ${r.library.name}.`, 'note'); return; }
      if (busy()) { queue(1500); return; }
      const d = khDiff(prog);
      d.gone.push(...d.drop);
      d.drop = [];
      if (!d.total) return;
      const n = d.total - d.kept.length;
      byItself(() => khApply(prog, d, r));
      if (n) toast(`${n} change${n === 1 ? '' : 's'} from MiKhoral`, 'ok');
      if (d.kept.length) toast(`${d.kept.length} changed in both: yours ${d.kept.length === 1 ? 'is' : 'are'} kept`, 'note');
    } catch (err) {
      console.error('[package] MiKhoral sync:', err);
    } finally { running = false; }
  }
  window.khCheckOnOpen = () => sync(true);
  window.addEventListener('focus', () => { if (Date.now() - lastRead > 60000) queue(400); });
})();

// A new show offers the production's MiKast (page-add/all.js)
window.miOfferMikast('startNewShow', () => !showPath && !show.mikast, () => mikastPickCmd());
