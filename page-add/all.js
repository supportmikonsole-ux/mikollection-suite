/**
 * MiKollection packages: added to every app's page, before its own page-add
 * file.
 *
 * miOfferMikast: with a production's folder open that has a MiKast file, a new
 * file offers to link to it. Yes goes straight to the app's own link steps (the
 * groups, then the preview), without the window for finding the file.
 *   start: the name of the app's own function for New
 *   can():  true when the new file can be linked and isn't yet
 *   link(): the app's own link command
 */
window.miOfferMikast = (start, can, link) => {
  const own = window[start];
  if (typeof own !== 'function' || typeof window.ask !== 'function' || !window.miPackage) return;
  window[start] = async function () {
    const r = await own.apply(this, arguments);
    if (r === false) return r;
    setTimeout(async () => {
      try {
        const p = await window.miPackage.production();
        if (!p || !p.mikast || !can() || modalOpen()) return;
        const yes = await window.ask('Link to MiKast?', `“${p.mikast.name}” is the MiKast file in ${p.name}. Its people come in here and stay up to date.`, [
          { label: 'Not Now', value: false },
          { label: 'Link', value: true, cls: 'mi-btn-go' }
        ], false);
        if (!yes || !can() || !(await window.miPackage.linkNext('mikast'))) return;
        try { await link(); } finally { window.miPackage.linkNext(''); }      // not left waiting for some later window
      } catch (err) { console.error('[package] link to MiKast:', err); }
    }, 0);
    return r;
  };
};
