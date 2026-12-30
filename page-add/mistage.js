/**
 * MiKollection packages: added to MiStage's page by tool-host.js. The
 * standalone MiStage doesn't have this.
 *
 * Members follow MiKast by themselves (Mike, 2026-12-22): when MiKast saves,
 * and when a file is opened, what changed in the linked groups comes in with a
 * short notice instead of the preview. It uses MiStage's own mkPlan / mkApply
 * (mikast.js), so the rules are the same as Re-sync: nothing set by hand here
 * is changed, and nobody is ever deleted, only flagged.
 *
 * If there was nothing unsaved before, the file is saved again quietly, so
 * MiStage doesn't ask about changes nobody made here. If there was, it is left
 * for the next Save. Waits while a window is open, something is being dragged
 * or played, or a box is being typed in. Linking a group and the Re-sync button
 * still show the preview.
 *
 * A Performance made from a MiKhoral program follows it the same way (khoral.js's
 * own khDiff / khApply): a new song gets a stage plot copied from the song before
 * it, a stage plot renamed here keeps its name, and a song taken out of the
 * program is flagged, never deleted.
 */
(() => {
  // Choirs has no Dramatic on the start screen, and Theatre only that (packages/*.json): the wording fits
  const hidden = window.__miHidden || [];
  const [openWords, newWords] = hidden.includes('dramatic') ? ['An Ensemble', 'Choir or Show Choir']
    : hidden.includes('choir') && hidden.includes('showchoir') ? ['A Production', 'Dramatic'] : [];
  const ownStart = window.renderStart, ownHeader = window.renderHeader;
  if (openWords && typeof ownStart === 'function' && typeof ownHeader === 'function') {
    const words = () => {
      const d = document.querySelector('.st-tile[data-start="open"] .st-d'), b = document.getElementById('btnNew');
      if (d) d.textContent = openWords + ' saved before (Ctrl+O)';
      if (b) b.title = `New: ${newWords} (Ctrl+N)`;
    };
    window.renderStart = function () { const p = ownStart.apply(this, arguments); words(); return p; };
    window.renderHeader = function () { const r = ownHeader.apply(this, arguments); words(); return r; };   // it sets New's tip each time
    words();
  }

  const ownResync = window.mkResync;
  if (typeof ownResync !== 'function' || typeof mkPlan !== 'function' || typeof mkApply !== 'function') {
    console.error('[package] MiStage: automatic MiKast sync is off (mikast.js has changed)');
    return;
  }
  let timer = null, running = false, again = false;

  function busy() {
    if (document.querySelector('.modal-overlay.open, .start-overlay.open')) return true;
    if (modalOpen() || ctxOpen() || cvDrag || pb || pbScrub) return true;
    const a = document.activeElement;
    if (!isField(a)) return false;
    if (document.hasFocus()) return true;
    a.blur();                              // in another app now: keep what was typed, then go on
    return false;
  }
  function queue(ms) { clearTimeout(timer); timer = setTimeout(sync, ms); }

  async function sync() {
    if (running) { again = true; return; }
    const programs = followsPrograms();
    if (!ens.mikastLinks.length && !programs) return;
    if (busy()) { queue(1500); return; }
    running = true;
    try {
      const file = ens;
      if (programs && !(await syncPrograms(file))) return;
      if (!file.mikastLinks.length) return;
      const results = await mkReadLinks(file.mikastLinks);
      if (ens !== file) return;            // another file was opened meanwhile
      if (!results.some(r => r.status === 'ok' && r.prod.savedAt !== r.link.savedAt)) return;
      if (busy()) { queue(1500); return; }
      const plan = mkPlan(results);
      if (!plan.count) return;
      const wasDirty = dirty;
      mkApply(plan);
      toast(`${plan.count} change${plan.count === 1 ? '' : 's'} from MiKast`, 'ok');
      if (!wasDirty && ensPath) await saveQuietly(file);
    } catch (err) {
      console.error('[package] MiKast sync:', err);
    } finally {
      running = false;
      if (again) { again = false; queue(200); }
    }
  }

  // ── MiKhoral programs ──
  const canPrograms = typeof khDiff === 'function' && typeof khApply === 'function' && typeof khRead === 'function';
  if (!canPrograms) console.error('[package] MiStage: automatic MiKhoral sync is off (khoral.js has changed)');
  function followsPrograms() { return canPrograms && !isBlocking() && ens.performances.some(p => p.mikhoral); }

  // False when it has to stop: another file was opened, or something is going on (it tries again)
  async function syncPrograms(file) {
    const wasDirty = dirty;
    let total = 0;
    for (const perf of file.performances.filter(p => p.mikhoral)) {
      const r = await khRead({ path: perf.mikhoral.path, rel: perf.mikhoral.rel });
      if (ens !== file) return false;
      // Not there, or a different library: nothing by itself. Opening the file and Re-sync say so.
      if (!r.ok || (perf.mikhoral.libraryId && r.library.id && r.library.id !== perf.mikhoral.libraryId)) continue;
      if (busy()) { queue(1500); return false; }
      if (!file.performances.includes(perf) || !perf.mikhoral) continue;
      const prog = r.programs.find(p => p.id === perf.mikhoral.programId);
      if (!prog) continue;
      const d = khDiff(perf, prog);
      if (!d.total) continue;
      kh = { kind: 'sync', perfId: perf.id, r, prog, d };
      const say = window.toast;
      window.toast = () => {};                                    // one notice below, not one for each program
      try { khApply(); } finally { window.toast = say; }
      total += d.total;
    }
    if (total) {
      toast(`${total} change${total === 1 ? '' : 's'} from MiKhoral`, 'ok');
      if (!wasDirty && ensPath) await saveQuietly(file);
    }
    return ens === file;
  }

  async function saveQuietly(file) {
    const at = ensPath, data = serializeEns(), text = JSON.stringify(data);
    if (await window.miPackage.fileChanged()) return;               // Save asks about that; this doesn't
    const r = await bridge.saveEns(data, at);
    if (!r || r.error || r.canceled) return;                      // it stays unsaved, and MiStage says so
    if (ens !== file || ensPath !== at || JSON.stringify(serializeEns()) !== text) return;   // edited while saving
    dirty = false;
    renderHeader();
  }

  // On opening a file: MiStage's own check, without the preview. It still says when a file can't be found.
  window.mkResync = async function (why) {
    if (why !== 'open') return ownResync(why);
    if (!ens.mikastLinks.length) return;
    const bad = (await mkReadLinks(ens.mikastLinks)).filter(r => r.status !== 'ok');
    if (bad.length) toast(`MiKast: ${bad.map(r => `${r.link.groupName} (${r.msg.toLowerCase()})`).join(', ')}. See ${isBlocking() ? 'Blocking' : 'Stage Plots'} › ${fileNoun()} settings.`, 'err');
    queue(300);
  };

  // The same for its programs: what can't be read is still said, what changed comes in by itself
  const ownCheck = window.khCheckOnOpen;
  if (canPrograms && typeof ownCheck === 'function') {
    window.khCheckOnOpen = async function () {
      if (!followsPrograms()) return;
      const file = ens;
      for (const p of file.performances.filter(x => x.mikhoral)) {
        const r = await khRead({ path: p.mikhoral.path, rel: p.mikhoral.rel });
        if (ens !== file) return;
        if (!r.ok) toast(`“${p.name}”: ${r.message || 'the MiKhoral library can’t be read.'}`, 'note');
        else if (!r.programs.some(x => x.id === p.mikhoral.programId)) toast(`“${p.name}”: its program is no longer in ${r.library.name}.`, 'note');
      }
      queue(300);
    };
  }

  // Another app in the package saved a file (main.js)
  window.__miSaved = () => queue(150);
})();

// A new Dramatic, Choir or Show Choir file offers the production's MiKast (page-add/all.js)
window.miOfferMikast('startNew', () => !ensPath && !ens.mikastLinks.length, () => mkLinkStart());
