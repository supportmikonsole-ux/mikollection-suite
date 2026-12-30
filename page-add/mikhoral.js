/**
 * MiKollection packages: added to MiKhoral's page by tool-host.js. The
 * standalone MiKhoral doesn't have this.
 *
 * Borrowers follow MiKast by themselves: when MiKast saves, the linked files
 * are read again (mikast.js only reads them), so new singers, groups and
 * student IDs are there for Check Out, Fast Scan and programs. Nothing in the
 * library changes. The screen is redrawn once nothing is open or being typed in.
 */
(() => {
  if (typeof mkRead !== 'function' || typeof mkData === 'undefined' || typeof anyWindowOpen !== 'function') {
    console.error('[package] MiKhoral: automatic MiKast sync is off (mikast.js has changed)');
    return;
  }
  let timer = null, drawTimer = null, running = false, again = false;

  async function read() {
    if (running) { again = true; return; }
    running = true;
    try {
      const file = doc;
      let changed = false;
      for (const link of file.mikastLinks.slice()) {
        const was = mkData.get(link.id);
        await mkRead(link);
        if (doc !== file) return;                          // another file was opened: it reads its own
        const now = mkData.get(link.id);
        if (!file.mikastLinks.includes(link)) { mkData.delete(link.id); continue; }
        // MiKast is just writing it, or it can't be reached for a moment: keep what was read before
        if (was && was.prod && !now.prod) { mkData.set(link.id, was); continue; }
        if (now.prod && !(was && was.prod && JSON.stringify(was.prod) === JSON.stringify(now.prod))) changed = true;
      }
      if (changed) { toast('Borrowers updated from MiKast', 'ok'); draw(); }
    } catch (err) {
      console.error('[package] MiKast sync:', err);
    } finally {
      running = false;
      if (again) { again = false; queue(200); }
    }
  }
  function queue(ms) { clearTimeout(timer); timer = setTimeout(read, ms); }

  function draw() {
    clearTimeout(drawTimer);
    if (anyWindowOpen() || modalOpen() || (isField(document.activeElement) && document.hasFocus())) { drawTimer = setTimeout(draw, 1500); return; }
    if (isField(document.activeElement)) document.activeElement.blur();     // in another app now: keep what was typed
    renderAll();
  }

  window.__miSaved = () => { if (doc.mikastLinks.length) queue(150); };
})();

/* The school year's library offers to take borrowers from the year's MiKast, once per
   computer for each MiKast file. Earlier years' links stay, so old loans keep their names. */
(() => {
  const own = window.loadOpened;
  if (typeof own !== 'function' || typeof mikastCardAct !== 'function' || !window.miPackage) return;
  window.loadOpened = function () {
    const r = own.apply(this, arguments);
    setTimeout(offer, 1200);
    return r;
  };
  async function offer() {
    await offerLink();
    await offerOld();
  }

  // ── Earlier rosters (Mike, 2026-12-28) ──
  // Once this year's roster is linked: unlink the ones linked before it? Their singers would
  // go on being listed as borrowers. It says what still uses them. Kept while something does,
  // it is asked once more when nothing does any more. Only ones linked before this year's, so
  // opening an earlier year never offers to unlink a later one.
  const KEPT = 'mipackage.oldroster.';                    // + the link's id: 'kept' or 'final'
  const n = (x, one, many) => `${x} ${x === 1 ? one : many || one + 's'}`;
  function usesOf(link) {
    const mine = w => !!w && w.kind === 'mikast' && w.link === link.id;
    const loans = doc.loans.filter(l => mine(l.who) && loanOpenCount(l) > 0);
    const group = g => String((g && typeof g === 'object' ? g.key || g.mk : g) || '').startsWith(link.id + ':');
    return {
      loans: loans.length, singers: new Set(loans.map(l => whoKey(l.who))).size,
      programs: doc.programs.filter(p => p.status !== 'performed' && (p.choirs || []).some(c => group(c && c.mk))).map(p => p.name),
      festivals: doc.festivals.filter(f => f.status !== 'performed' && ((f.groups || []).some(group) || (f.entries || []).some(e => (e.students || []).some(s => mine(s.who))))).map(f => f.name)
    };
  }
  let asking = false;
  async function offerOld() {
    if (asking || typeof loanOpenCount !== 'function' || typeof whoKey !== 'function') return;
    asking = true;
    try {
      const file = doc, p = await window.miPackage.production();
      if (!p || !docPath || p.library !== docPath || !(p.rosters || []).length) return;
      const now = file.mikastLinks.findIndex(l => p.rosters.includes(l.prodId));
      if (now < 1) return;
      for (const link of file.mikastLinks.slice(0, now).filter(l => !p.rosters.includes(l.prodId))) {
        while (doc === file && (modalOpen() || anyWindowOpen())) await new Promise(r => setTimeout(r, 800));
        if (doc !== file || !file.mikastLinks.includes(link)) return;
        const u = usesOf(link), used = u.loans + u.programs.length + u.festivals.length > 0;
        const was = localStorage.getItem(KEPT + link.id);
        if (was === 'final' || (was === 'kept' && used)) continue;
        const lines = [];
        if (u.loans) lines.push(`${n(u.loans, 'check-out')} still open, to ${n(u.singers, 'singer')} from it. Unlinked, they stay open and keep the names, but aren’t matched to a student ID, even if it is linked again.`);
        if (u.programs.length) lines.push(`Planned programs using its groups: ${u.programs.join(', ')}. They keep the choirs’ names, but not the singers behind them.`);
        if (u.festivals.length) lines.push(`Planned festivals using it: ${u.festivals.join(', ')}. The students’ names stay.`);
        const unlink = await ask(`Unlink “${link.name}”?`, `It is an earlier roster. While it is linked, its singers are listed as borrowers beside this year’s.\n\n` +
          (used ? lines.join('\n\n') + '\n\nKeep It is best until that is finished. This is asked again when nothing uses it.' : 'Nothing is checked out to anyone from it, and no planned program or festival uses it.') +
          '\n\nThe roster itself and the library’s history aren’t changed.',
          // Enter takes the last one: the safe one while something uses the roster
          used ? [{ label: 'Unlink', value: true, cls: 'mi-btn-red' }, { label: 'Keep It', value: false, cls: 'mi-btn-go' }]
            : [{ label: 'Keep It', value: false }, { label: 'Unlink', value: true, cls: 'mi-btn-go' }], false);
        if (doc !== file || !file.mikastLinks.includes(link)) return;
        if (!unlink) { localStorage.setItem(KEPT + link.id, used ? 'kept' : 'final'); continue; }
        file.mikastLinks = file.mikastLinks.filter(l => l !== link);
        mkData.delete(link.id);
        markDirty();
        renderAll();
        toast(`“${link.name}” is unlinked. Save to keep this.`, 'ok');
      }
    } catch (err) { console.error('[package] earlier rosters:', err); } finally { asking = false; }
  }
  // Linked by hand on the library card, too
  const ownAct = window.mikastCardAct;
  window.mikastCardAct = async function (act) {
    const r = await ownAct.apply(this, arguments);
    if (act === 'link') setTimeout(offerOld, 300);
    return r;
  };

  async function offerLink() {
    try {
      const file = doc, p = await window.miPackage.production();
      if (!p || !p.mikast || !p.mikast.id || !docPath || p.library !== docPath) return;
      const key = 'mipackage.borrowers.' + p.mikast.id;
      const fits = () => doc === file && !doc.mikastLinks.some(l => l.prodId === p.mikast.id) && !localStorage.getItem(key);
      while (fits() && (modalOpen() || anyWindowOpen())) await new Promise(r => setTimeout(r, 800));
      if (!fits()) return;
      localStorage.setItem(key, '1');
      const yes = await ask('Borrowers from MiKast?', `“${p.mikast.name}” is the MiKast file in ${p.name}. Linked, its singers can be checked out to. Links from other years stay.`, [
        { label: 'Not Now', value: false },
        { label: 'Link', value: true, cls: 'mi-btn-go' }
      ], false);
      if (!yes || doc !== file || !(await window.miPackage.linkNext('mikast'))) return;
      try { await mikastCardAct('link'); } finally { window.miPackage.linkNext(''); }
    } catch (err) { console.error('[package] borrowers from MiKast:', err); }
  }
})();
