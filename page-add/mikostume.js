/**
 * MiKollection packages: added to MiKostume's page by tool-host.js. The
 * standalone MiKostume doesn't have this.
 *
 * People follow MiKast, and scenes and songs follow MiStage, by themselves:
 * when either saves, and when a file is opened, what changed comes in with a
 * short notice instead of the preview. It uses MiKostume's own mkPlan / mkApply
 * (mikast.js) and msPlan / msApply (plot.js), so the rules are the same as
 * Re-sync: nothing set by hand here is changed, and people and scenes that are
 * gone are flagged, never deleted. A measurement changed in both apps still asks.
 *
 * If there was nothing unsaved before, the file is saved again quietly. If there
 * was, it is left for the next Save. Waits while a window is open or a box is
 * being typed in. Linking and the Re-sync buttons still show the preview.
 */
(() => {
  // Choirs has no Play / Musical on the start screen, and Theatre only that (packages/*.json): the wording fits
  const ownStart = window.renderStart;
  const hidden = window.__miHidden || [];
  const [openWords, newWords] = hidden.includes('production') ? ['A School Year or Ensemble', 'Choir or Show Choir']
    : hidden.includes('choir') && hidden.includes('showchoir') ? ['A Production', 'Play / Musical'] : [];
  if (openWords && typeof ownStart === 'function') {
    const words = () => {
      const d = document.querySelector('.st-tile[data-start="open"] .st-d');
      if (d) d.textContent = openWords + ' saved before (Ctrl+O)';
    };
    window.renderStart = function () { const p = ownStart.apply(this, arguments); words(); return p; };
    words();
    const b = document.getElementById('btnNew');
    if (b) b.title = `New: ${newWords} (Ctrl+N)`;
  }

  if (![window.mkResync, window.mkLive, window.mkLiveBusy, window.mkPlan, window.mkApply, window.msResync, window.msPlan, window.msApply].every(f => typeof f === 'function')) {
    console.error('[package] MiKostume: automatic sync is off (mikast.js or plot.js has changed)');
    return;
  }
  const ownResync = window.mkResync, ownMs = window.msResync;
  let timer = null, running = false, again = false;
  let asked = '';                                           // the MiKast saves already asked about ("changed in both")

  function busy() {
    const a = document.activeElement;
    if (isField(a) && !document.hasFocus()) a.blur();       // in another app now: keep what was typed, then go on
    return mkLiveBusy() || plOpen() || !!document.querySelector('.start-overlay.open');
  }
  function queue(ms) { clearTimeout(timer); timer = setTimeout(sync, ms); }

  async function sync() {
    if (running) { again = true; return; }
    if (!doc.mikastLinks.length && !doc.mistageLink) return;
    if (busy()) { queue(1500); return; }
    running = true;
    try {
      const file = doc, wasDirty = dirty;
      const people = await fromMikast(file);
      if (!people) return;
      const scenes = await fromMistage(file);
      if (!scenes) return;
      const bits = [];
      if (people.n) bits.push(`${people.n} change${people.n === 1 ? '' : 's'} from MiKast`);
      if (scenes.n) bits.push(`${scenes.n} change${scenes.n === 1 ? '' : 's'} from MiStage`);
      if (bits.length) toast(bits.join(' · '), 'ok');
      if ((people.touched || scenes.touched) && !wasDirty) await saveQuietly(file);
      if (people.both) askBoth(people.both);
    } catch (err) {
      console.error('[package] sync:', err);
    } finally {
      running = false;
      if (again) { again = false; queue(200); }
    }
  }

  // Both return null when they have to stop: another file was opened, or something is going on (it tries again)
  async function fromMikast(file) {
    if (!file.mikastLinks.length) return { n: 0 };
    const results = await mkReadLinks(file.mikastLinks);
    if (doc !== file) return null;
    const fresh = results.filter(r => r.status === 'ok' && r.prod.savedAt !== r.link.savedAt);
    if (!fresh.length) return { n: 0 };
    if (busy()) { queue(1500); return null; }
    const plan = mkPlan(results);
    const both = plan.both, n = plan.count - both.length;
    const was = file.mikastLinks.map(l => [l, l.savedAt]);
    plan.both = [];
    const onlyBoxes = n === plan.remeas.length;
    mkApply(plan, { noSort: onlyBoxes });
    if (!both.length) return { n, touched: true };
    // Until it is answered the links keep their old time, so opening the file asks again
    was.forEach(([l, at]) => { l.savedAt = at; });
    const sig = fresh.map(r => r.link.path + '|' + r.prod.savedAt).sort().join('\n');
    if (sig === asked) return { n, touched: n > 0 };
    asked = sig;
    return { n, touched: n > 0, both: results };
  }
  function askBoth(results) {
    if (busy()) { asked = ''; queue(1500); return; }
    const plan = mkPlan(results);
    if (plan.both.length) mkShowPreview(plan, 'Changed in Both Apps', 'MiKast was saved with different measurements. Choose which to keep:');
  }

  async function fromMistage(file) {
    const ml = file.mistageLink;
    if (!ml || !hasPlot()) return { n: 0 };
    const r = await bridge.mistage.read(ml.path);
    if (doc !== file) return null;
    if (!r || r.missing || r.error || file.mistageLink !== ml || (ml.stageId && r.stage.id !== ml.stageId)) return { n: 0 };
    if (r.stage.savedAt === ml.savedAt) return { n: 0 };
    if (busy()) { queue(1500); return null; }
    const plan = msPlan(r.stage);
    msApply(plan, ml.path);
    return { n: plan.count, touched: true };
  }

  async function saveQuietly(file) {
    const at = docPath;
    if (!at) return;
    const data = serializeDoc(), text = JSON.stringify(data);
    if (await window.miPackage.fileChanged()) return;               // Save asks about that; this doesn't
    const r = await bridge.saveFile(data, at, { from: photoHome, keep: typeof boardKeepFiles === 'function' ? boardKeepFiles() : [] });
    if (!r || r.error || r.canceled) return;                      // it stays unsaved, and MiKostume says so
    if (doc !== file || docPath !== at || JSON.stringify(serializeDoc()) !== text) return;   // edited while saving
    dirty = false;
    renderHeader();
  }

  // MiKostume's own watch on the linked files comes here too
  window.mkLive = () => sync();
  // On opening a file: its own checks, without the previews. They still say when a file can't be found.
  window.mkResync = async function (why) {
    if (why !== 'open') return ownResync.apply(this, arguments);
    asked = '';
    if (!doc.mikastLinks.length) return;
    const file = doc;
    const bad = (await mkReadLinks(file.mikastLinks)).filter(r => r.status !== 'ok');
    if (doc !== file) return;
    if (bad.length) toast(`MiKast: ${bad.map(r => `${r.link.groupName} (${r.msg.toLowerCase()})`).join(', ')}. See ${kindInfo().setup}.`, 'err');
    queue(300);
  };
  window.msResync = async function (quiet) {
    if (!quiet) return ownMs.apply(this, arguments);
    const ml = doc.mistageLink;
    if (!ml) return;
    const r = await bridge.mistage.read(ml.path);
    if (doc.mistageLink !== ml) return;
    if (r && r.stage && !(ml.stageId && r.stage.id !== ml.stageId)) { queue(300); return; }
    return ownMs.apply(this, arguments);                         // not there, or a different file: it says so
  };

  // Another app in the package saved a file (main.js)
  window.__miSaved = () => queue(150);
})();

// A new Production or Show Choir file offers the production's MiKast (page-add/all.js). A school year links each ensemble itself.
window.miOfferMikast('startNew', () => !docPath && !isChoir() && !doc.mikastLinks.length, () => mkLinkStart());
