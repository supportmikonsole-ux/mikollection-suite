/**
 * MiKollection packages: added to MiKast's page by tool-host.js. The
 * standalone MiKast doesn't have this.
 *
 * In Choirs, MiKast talks about singers instead of a cast (Mike, 2026-12-28):
 * its file is a Roster, not a Production, and a new one starts with the group
 * Choir instead of Cast and Crew. In Theatre nothing changes.
 *
 * Only MiKast's own sentences are changed, each matched as a whole phrase, so
 * a name someone typed ("Spring Production") stays as it is. The sign-in page,
 * its poster and its answers say director, not stage manager (the page itself:
 * fileWords in packages/choirs.json). Other printouts and the manual aren't
 * touched.
 */
(() => {
  if (window.__miPackageKind !== 'choirs') return;

  // ── A new file ──
  const ownNew = window.newProd;
  if (typeof ownNew === 'function') window.newProd = function () {
    const p = ownNew.apply(this, arguments);
    p.name = 'Untitled Roster';
    p.groups = [{ id: uid(), name: 'Choir' }];
    return p;
  };
  if (typeof GROUP_SUGGEST !== 'undefined' && Array.isArray(GROUP_SUGGEST)) {
    GROUP_SUGGEST.splice(0, GROUP_SUGGEST.length, 'Concert Choir', 'Chamber Choir', 'Show Choir', 'Treble Choir', 'Sopranos', 'Altos', 'Tenors', 'Basses', 'Section Leaders', 'Officers', 'Band', 'Crew');
  }

  // ── Signing in: the director, not the stage manager ──
  const director = s => (typeof s === 'string' ? s.split('stage manager').join('director') : s);
  // What a phone, the kiosk or the Sign-in Screen is told
  for (const name of ['siInfo', 'siCheck', 'siSignIn', 'conflictsPhone']) {
    const own = window[name];
    if (typeof own !== 'function') { console.error(`[package] MiKast: ${name} has changed; it may still say stage manager`); continue; }
    window[name] = function () {
      let r;
      try { r = own.apply(this, arguments); } catch (err) {
        console.error('[signin]', err);
        return { ok: false, err: 'notready', msg: 'Something went wrong in MiKast. Sign in with the director.' };
      }
      if (r && typeof r === 'object') ['msg', 'line', 'warn'].forEach(k => { if (k in r) r[k] = director(r[k]); });
      return r;
    };
  }
  // "Performance · 6:00 PM · curtain 7:00 PM" (Mike, 2026-12-28)
  const ownLine = window.callLine;
  if (typeof ownLine === 'function') window.callLine = c => ownLine(c).replace(' · curtain ', ' · concert ');
  else console.error('[package] MiKast: callLine has changed; signing in may still say curtain');
  const ownDoc = window.signinPrintDoc;
  if (typeof ownDoc === 'function') window.signinPrintDoc = function (kind) {
    const d = ownDoc.apply(this, arguments);
    return kind === 'poster' && typeof d === 'string' ? d.split('Ask the stage manager.').join('Ask the director.') : d;
  };
  if (typeof BY_LABEL !== 'undefined' && BY_LABEL.sm) BY_LABEL.sm = 'director';

  // ── The words. The first one that is there is used, then the next. ──
  const WORDS = [
    // The start screen
    ['Start a production, or open one', 'Start a roster, or open one'],
    ['New Production', 'New Roster'],
    ['Cast and company: the roster, rehearsal calls, conflicts and sign-in', 'Singers and groups: rehearsal calls, conflicts and sign-in'],
    ['A production saved before', 'A roster saved before'],
    // The header and menus
    ['Cast & Company', 'Singers & Groups'], ['Cast & company', 'Singers & groups'],
    ['Untitled Production', 'Untitled Roster'],
    ['New production (Ctrl+N)', 'New roster (Ctrl+N)'], ['Open a production (Ctrl+O)', 'Open a roster (Ctrl+O)'],
    ['cast, crew, sections', 'choirs, sections'],
    ['people who have left the production', 'people who have left'],
    ['Everyone in the company, and where they need to be.', 'Every singer, and where they need to be.'],
    // People and groups
    ['e.g. Maria, Ensemble, Stage Left Crew', 'e.g. Soloist, Accompanist, Section Leader'],
    ['e.g. S1, Tenor, Dancer', 'e.g. S1, Alto, Tenor'],
    ['anything the SM should know', 'anything the director should know'],
    ['Full company, Dancers, Act 1, Sopranos…', 'Concert Choir, Sopranos, Section Leaders…'],
    ['Active in this production', 'Active this year'],
    ['They stay in the production; only the group goes.', 'They stay in the roster; only the group goes.'],
    // Calls, conflicts, prints
    ['e.g. Main stage, Choir room', 'e.g. Choir room, Auditorium'], ['e.g. Main stage', 'e.g. Choir room'],
    ['e.g. Act 1 sc 3–5, Full run, Notes', 'e.g. Sectionals, Full program, Notes'], ['e.g. Act 1 sc 3–5', 'e.g. Sectionals'],
    ['Cast and crew can add their own', 'Singers can add their own'],
    ['by the SM', 'by the director'],
    ['For the SM: each person', 'For the director: each person'],
    ['The production’s mic plot', 'The main mic plot'], ['Main is the production’s mic plot.', 'Main is the mic plot in use.'],
    ['How many mics the production has', 'How many mics there are'],
    ['This production was changed outside MiKast', 'This roster was changed outside MiKast']
  ];
  // "the production folder", "Save the production first?": MiKast's own wording around the word
  const PHRASE = /\b(the|this|a|each|whole) production(?=(?:['’]s (?:<b>)?reports|['’]s\s*$| folder| file| first| needs| to keep| yet| in$| isn’t| uses| has not|\. Nothing typed|\. To keep|, from every call|[?.:]|$))/gi;
  const ONLY = /^(\s*)(Production)(\s*)$/;                 // the header's label, a Recent row's kind

  function say(s) {
    if (s === 'Curtain') return 'When the concert starts';   // the Showtime box's tip
    if (!/product|cast|company|act 1|dancer|main stage|\bSM\b|e\.g\. /i.test(s)) return s;
    if (ONLY.test(s)) return s.replace(ONLY, '$1Roster$3');
    // What stands in quotation marks is a name someone typed
    return s.split(/(“[^”]*”)/).map((part, i) => {
      if (i % 2) return part === '“Untitled Production”' ? '“Untitled Roster”' : part;
      for (const [from, to] of WORDS) if (part.includes(from)) part = part.split(from).join(to);
      return part.replace(PHRASE, (_m, w) => w + ' roster');
    }).join('');
  }

  const ATTRS = ['title', 'placeholder', 'aria-label'];
  // Places that hold what someone typed, and nothing else
  const TYPED = '#prodName, .st-rec-name, .st-rec-path, option, textarea, [contenteditable]';
  function text(n) {
    const p = n.parentElement;
    if (!p || p.closest('script, style')) return;
    if (p.closest(TYPED) && n.data !== 'Untitled Production') return;
    const to = say(n.data);
    if (to !== n.data) n.data = to;
  }
  function attrs(e) {
    for (const a of ATTRS) {
      const v = e.getAttribute(a);
      if (!v || /[\\/][^\\/]+\.mikast$/i.test(v)) continue;  // a file's path
      const to = say(v);
      if (to !== v) e.setAttribute(a, to);
    }
  }
  function all(root) {
    if (root.nodeType === 3) { text(root); return; }
    if (root.nodeType !== 1) return;
    attrs(root);
    root.querySelectorAll('[title], [placeholder], [aria-label]').forEach(attrs);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) text(n);
  }
  new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(all);
      else if (m.type === 'attributes') attrs(m.target);
      else text(m.target);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  all(document.body);

  // The empty file behind the start screen
  if (!prodPath && !dirty && !prod.people.length && typeof newProd === 'function') { prod = window.newProd(); renderAll(); }
})();
