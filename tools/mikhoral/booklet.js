'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: the printed concert program (Phase 3c, 2026-12-16;
   MiKhoral_Phase3c_Plan.md)
   - Printed Program… (the program card, File menu): a window with the
     settings on the left and the pages on the right
   - Formats: a booklet folded from letter, legal or 11 × 17 (imposed for
     double-sided printing, flipped on the short edge, padded to a multiple
     of 4 pages), or a single letter sheet (one or two sides); Save PDF for
     a print shop gives the booklet's pages in reading order
   - Sections, each on or off: cover, program (dot leaders, choir
     headings; featured performers centered under each song; the title's
     translation in parentheses and the text's source under it), texts and
     translations (side by side, line by line, or the translation only;
     kept per program, Mike 2026-12-16), the choirs (singers by section from MiKast; sections as
     in MiKast or merged into SATB, chosen per choir), director's note,
     staff, bios (anyone, with a picture), thanks, sponsors (names by
     level), picture ads (full, half, quarter page, business card), back
     cover
   - Styles: Classic and Formal (EB Garamond, vendor/eb-garamond), Modern
     (Libre Franklin)
   - The settings are kept with the program (program.booklet); the library
     defaults (doc.bookletDefaults) start each new one: organization logo,
     format, style, staff, thanks, sponsors, ads, the back-cover line, and
     each MiKast group's section choice
   - Pages are laid out here (a hidden frame measures each block); the
     PDF / print window gets finished pages with no script
   Loaded after programs.js.
   ════════════════════════════════════════════════════════════════════ */

//  booklet = { format, style, on:{ cover, program, choirs, note, staff, bios, thanks, sponsors, ads, back },
//              cover:{ subtitle, art, logo }, note:{ title, text, signed }, staff, thanks, sponsors,
//              bios:[{ id, name, role, text, photo }], ads:[{ id, size, art, name }], back:{ events, line },
//              choirs:{ <choirId>:{ director, accomp, sections:'mikast'|'satb', names } },
//              itemNotes:{ <itemId>: text }, hide:[itemId],
//              texts:{ <itemId>:{ lang, source, titleTr, original, translation } }, textLayout:'side'|'lines'|'trans',
//              showTitleTr, showSource, breakSections, fitLines (song lines made smaller to fit one line),
//              cover:{ …, artPos:'above'|'below'|'top', artSize:15–100 (% of the largest that fits: the page's
//                      width by ¾ of its height), gap:0–1.5 (inches) } }
//                                              (pictures: 'program art/<file>')
//  bookletDefaults = { format, style, logo, staff, thanks, sponsors, ads:[…], backLine, noteTitle, sections:{ <mkKey>: 'mikast'|'satb' } }
const BK_FORMATS = [
  { id: 'letter', label: 'Booklet · letter folded', hint: '5½ × 8½″ pages, printed 2 to a letter sheet', page: [5.5, 8.5], sheet: [11, 8.5], paper: 'letter', margin: 0.5, base: 10.5, cols: 2, booklet: true },
  { id: 'legal', label: 'Booklet · legal folded', hint: '7 × 8½″ pages, 2 to a legal sheet', page: [7, 8.5], sheet: [14, 8.5], paper: 'legal', margin: 0.55, base: 11, cols: 3, booklet: true },
  { id: 'tabloid', label: 'Booklet · 11 × 17 folded', hint: '8½ × 11″ pages, 2 to an 11 × 17 sheet', page: [8.5, 11], sheet: [17, 11], paper: '11 × 17', margin: 0.6, base: 11.5, cols: 3, booklet: true },
  { id: 'pages', label: 'Full pages · letter', hint: '8½ × 11″ pages, as many as it needs: the cover on its own page', page: [8.5, 11], sheet: [8.5, 11], paper: 'letter', margin: 0.75, base: 11.5, cols: 4, booklet: false },
  { id: 'single', label: 'Single sheet · letter', hint: 'one or two sides of a letter sheet', page: [8.5, 11], sheet: [8.5, 11], paper: 'letter', margin: 0.5, base: 10.5, cols: 4, booklet: false, max: 2 }
];
const BK_STYLES = [
  { id: 'classic', label: 'Classic', hint: 'EB Garamond, small-capital headings' },
  { id: 'modern', label: 'Modern', hint: 'Libre Franklin, ruled headings' },
  { id: 'formal', label: 'Formal', hint: 'EB Garamond, centered, double rules' }
];
const BK_SECTIONS = [
  ['cover', 'Cover'], ['program', 'Program'], ['texts', 'Texts and translations'], ['choirs', 'The choirs'], ['note', 'Director’s note'], ['staff', 'Staff'],
  ['bios', 'Bios'], ['thanks', 'Thanks'], ['sponsors', 'Sponsors'], ['ads', 'Ads'], ['back', 'Back cover']
];
// Ads on a page of 2 columns × 4 rows
const BK_AD_SIZES = [
  { id: 'full', label: 'Full page', w: 2, h: 4 },
  { id: 'half', label: 'Half page', w: 2, h: 2 },
  { id: 'quarter', label: 'Quarter page', w: 1, h: 2 },
  { id: 'card', label: 'Business card', w: 1, h: 1 }
];
const BK_TEXT_LAYOUTS = [
  { id: 'side', label: 'Side by side', hint: 'the original on the left, the translation on the right' },
  { id: 'lines', label: 'Line by line', hint: 'each line, then its translation in italics' },
  { id: 'trans', label: 'Translation only', hint: 'the original-language text left out' }
];
const BK_TEXT_KEYS = ['lang', 'source', 'titleTr', 'original', 'translation'];
const BK_KEY = 'mikhoral.booklet';             // the window's open sections, on this computer
const bkS = v => (v == null ? '' : String(v));
const bkNum = (v, lo, hi, def) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def; };
const bkArt = v => (typeof v === 'string' && /^program art\/[^\\/:*?"<>|]{1,200}$/.test(v) ? v : '');

// ── Reading a file (programs.js / app.js call these) ──────────────────
function normalizeBooklet(raw, choirIds, itemIds) {
  if (!raw || typeof raw !== 'object') return null;
  const on = {};
  BK_SECTIONS.forEach(([k]) => { on[k] = raw.on && typeof raw.on === 'object' && k in raw.on ? !!raw.on[k] : true; });
  const choirs = {};
  if (raw.choirs && typeof raw.choirs === 'object') {
    Object.keys(raw.choirs).forEach(id => {
      const c = raw.choirs[id];
      if (!choirIds.has(id) || !c || typeof c !== 'object') return;
      choirs[id] = { director: bkS(c.director), accomp: bkS(c.accomp), sections: c.sections === 'satb' ? 'satb' : 'mikast', names: bkS(c.names) };
    });
  }
  const itemNotes = {};
  if (raw.itemNotes && typeof raw.itemNotes === 'object') Object.keys(raw.itemNotes).forEach(id => { if (itemIds.has(id) && bkS(raw.itemNotes[id]).trim()) itemNotes[id] = bkS(raw.itemNotes[id]); });
  const texts = {};
  if (raw.texts && typeof raw.texts === 'object') {
    Object.keys(raw.texts).forEach(id => {
      const x = raw.texts[id];
      if (!itemIds.has(id) || !x || typeof x !== 'object') return;
      const t = {};
      BK_TEXT_KEYS.forEach(k => { t[k] = bkS(x[k]); });
      if (BK_TEXT_KEYS.some(k => t[k].trim())) texts[id] = t;
    });
  }
  const ids = new Set();
  const oneId = v => { const id = typeof v === 'string' && v && !ids.has(v) ? v : uid(); ids.add(id); return id; };
  return {
    format: BK_FORMATS.some(f => f.id === raw.format) ? raw.format : 'letter',
    style: BK_STYLES.some(s => s.id === raw.style) ? raw.style : 'classic',
    on,
    cover: { subtitle: bkS(raw.cover && raw.cover.subtitle), art: bkArt(raw.cover && raw.cover.art), logo: bkArt(raw.cover && raw.cover.logo),
      artPos: raw.cover && ['above', 'below', 'top'].includes(raw.cover.artPos) ? raw.cover.artPos : 'above',
      artSize: bkNum(raw.cover && raw.cover.artSize, 15, 100, 70), gap: bkNum(raw.cover && raw.cover.gap, 0, 1.5, 0.25) },
    note: { title: bkS(raw.note && raw.note.title) || 'From the Director', text: bkS(raw.note && raw.note.text), signed: bkS(raw.note && raw.note.signed) },
    staff: bkS(raw.staff), thanks: bkS(raw.thanks), sponsors: bkS(raw.sponsors),
    bios: (Array.isArray(raw.bios) ? raw.bios : []).filter(b => b && typeof b === 'object').map(b => ({ id: oneId(b.id), name: bkS(b.name), role: bkS(b.role), text: bkS(b.text), photo: bkArt(b.photo) })),
    ads: (Array.isArray(raw.ads) ? raw.ads : []).filter(a => a && typeof a === 'object').map(a => ({ id: oneId(a.id), size: BK_AD_SIZES.some(s => s.id === a.size) ? a.size : 'quarter', art: bkArt(a.art), name: bkS(a.name) })),
    back: { events: bkS(raw.back && raw.back.events), line: bkS(raw.back && raw.back.line) },
    choirs, itemNotes,
    hide: (Array.isArray(raw.hide) ? raw.hide : []).filter(id => itemIds.has(id)),
    texts, textLayout: BK_TEXT_LAYOUTS.some(l => l.id === raw.textLayout) ? raw.textLayout : 'side',
    showTitleTr: raw.showTitleTr !== false, showSource: raw.showSource !== false, fitLines: raw.fitLines !== false,
    breakSections: !!raw.breakSections
  };
}
function normalizeBookletDefaults(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const sections = {};
  if (r.sections && typeof r.sections === 'object') Object.keys(r.sections).forEach(k => { if (r.sections[k] === 'satb' || r.sections[k] === 'mikast') sections[k] = r.sections[k]; });
  return {
    format: BK_FORMATS.some(f => f.id === r.format) ? r.format : 'letter',
    style: BK_STYLES.some(s => s.id === r.style) ? r.style : 'classic',
    logo: bkArt(r.logo), staff: bkS(r.staff), thanks: bkS(r.thanks), sponsors: bkS(r.sponsors),
    ads: (Array.isArray(r.ads) ? r.ads : []).filter(a => a && typeof a === 'object' && bkArt(a.art)).map(a => ({ size: BK_AD_SIZES.some(s => s.id === a.size) ? a.size : 'quarter', art: bkArt(a.art), name: bkS(a.name) })),
    backLine: bkS(r.backLine), noteTitle: bkS(r.noteTitle), sections
  };
}
function bkDefs() {
  if (!doc.bookletDefaults || !('sections' in doc.bookletDefaults)) doc.bookletDefaults = normalizeBookletDefaults(doc.bookletDefaults);
  return doc.bookletDefaults;
}
// A program's printed program, made from the library defaults the first time
function bkOf(p) {
  if (!p.booklet) {
    const d = bkDefs();
    p.booklet = normalizeBooklet({
      format: d.format, style: d.style, cover: { logo: d.logo }, note: { title: d.noteTitle },
      staff: d.staff, thanks: d.thanks, sponsors: d.sponsors, back: { line: d.backLine },
      ads: d.ads.map(a => Object.assign({}, a))
    }, new Set(), new Set());
  }
  p.choirs.forEach(c => {
    if (!p.booklet.choirs[c.id]) p.booklet.choirs[c.id] = { director: '', accomp: '', sections: (c.mk && bkDefs().sections[c.mk]) || 'mikast', names: '' };
  });
  return p.booklet;
}
// Duplicate (programs.js): the copy's choirs and items have new ids
function bkAfterDuplicate(c, choirMap, itemMap) {
  if (!c.booklet) return;
  const b = c.booklet;
  const ch = {};
  Object.keys(b.choirs || {}).forEach(id => { if (choirMap.has(id)) ch[choirMap.get(id)] = b.choirs[id]; });
  b.choirs = ch;
  const nt = {};
  Object.keys(b.itemNotes || {}).forEach(id => { if (itemMap.has(id)) nt[itemMap.get(id)] = b.itemNotes[id]; });
  b.itemNotes = nt;
  b.hide = (b.hide || []).map(id => itemMap.get(id)).filter(Boolean);
  const tx = {};
  Object.keys(b.texts || {}).forEach(id => { if (itemMap.has(id)) tx[itemMap.get(id)] = b.texts[id]; });
  b.texts = tx;
}
// A title item's text and translation (blank values when none)
function bkTextOf(b, id) {
  const t = b.texts[id];
  return t || { lang: '', source: '', titleTr: '', original: '', translation: '' };
}

// ── Text into HTML ────────────────────────────────────────────────────
// Paragraphs at blank lines; **bold** and *italic*; single line breaks kept
function bkInline(s) {
  return esc(s).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/\*([^*\n]+)\*/g, '<i>$1</i>');
}
function bkParas(text, cls) {
  return bkS(text).split(/\n\s*\n/).map(x => x.trim()).filter(Boolean).map(x => `<p class="${cls || 'bk-p'}">${x.split('\n').map(bkInline).join('<br>')}</p>`).join('');
}
// "Role: Name" lines; a line with no colon stands alone
function bkPairs(text) {
  return bkS(text).split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const i = l.indexOf(':');
    return i > 0 && i < l.length - 1 ? { a: l.slice(0, i).trim(), b: l.slice(i + 1).trim() } : { a: '', b: l.replace(/:$/, '') };
  });
}
// Lines with "Level:" headings: [{ head, names:[] }]
function bkLevels(text) {
  const out = [];
  let cur = null;
  bkS(text).split('\n').map(l => l.trim()).filter(Boolean).forEach(l => {
    if (/:$/.test(l)) { cur = { head: l.slice(0, -1).trim(), names: [] }; out.push(cur); return; }
    if (!cur) { cur = { head: '', names: [] }; out.push(cur); }
    cur.names.push(l);
  });
  return out.filter(x => x.names.length || x.head);
}
function bkLongDate(d) {
  const [y, m, dd] = d.d.split('-').map(Number);
  const s = new Date(y, m - 1, dd).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  return s + (d.t ? ' · ' + fmtTime(d.t) : '');
}
function bkPlural(s) { return /[,&]| and /.test(s); }

// ── The choirs' singers ───────────────────────────────────────────────
const BK_SATB = [['Soprano', /^(s|sop|soprano)\b|^s\d|^sop/], ['Alto', /^(a|alto)\b|^a\d|^alto/], ['Tenor', /^(t|ten|tenor)\b|^t\d|^ten/], ['Bass', /^(b|bar|bari|baritone|bass)\b|^b\d|^bar|^bass/]];
function bkSatbOf(sec) {
  const f = fold(sec).replace(/\s+/g, ' ').trim();
  const hit = BK_SATB.find(([, rx]) => rx.test(f));
  return hit ? hit[0] : sec;
}
// [{ head, names:[] }] for a choir
function bkRoster(p, c, set) {
  if (!choirMk(c)) {
    return bkLevels(set.names).map(x => ({ head: x.head, names: x.names }));
  }
  const people = groupPeople(c.mk).slice().sort((a, b) => fold(a.last + ' ' + a.first).localeCompare(fold(b.last + ' ' + b.first)));
  const rank = s => { const i = PART_ORDER.indexOf(fold(s)); return i < 0 ? 99 : i; };
  const satbRank = s => { const i = BK_SATB.findIndex(x => x[0] === s); return i < 0 ? 99 : i; };
  const by = new Map();
  people.forEach(x => {
    const raw = bkS(x.section).trim();
    const key = set.sections === 'satb' && raw ? bkSatbOf(raw) : raw;
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(x.name);
  });
  const keys = [...by.keys()].sort((a, b) => (a === '') - (b === '') || (set.sections === 'satb' ? satbRank(a) - satbRank(b) : rank(a) - rank(b)) || a.localeCompare(b));
  if (keys.length === 1 && keys[0] === '') return [{ head: '', names: by.get('') }];
  return keys.map(k => ({ head: k || 'Other', names: by.get(k) }));
}
// Classic: a roster with two or more named sections prints as a table, the sections side by
// side as columns, one rule under the headings (Mike, 2026-12-18). More sections than fit go
// into even bands (8 → S1–A2 over T1–B2): at most 4 columns on pages under 6″ wide, else 6.
// Every band has the same number of columns, so they line up.
function bkRosterIsTable(style, roster) { return style === 'classic' && roster.length > 1 && roster.every(r => r.head); }
function bkRosterBands(roster, fmt) {
  const max = fmt.page[0] < 6 ? 4 : 6;
  const per = Math.ceil(roster.length / Math.ceil(roster.length / max));
  const bands = [];
  for (let i = 0; i < roster.length; i += per) bands.push(roster.slice(i, i + per));
  return { per, bands };
}

// ── The blocks of the flowing pages ───────────────────────────────────
// block = { sec, cls, head, html } | { sec, cls, head, kids:[block] }; a block that doesn't
// fit an empty page is split into its kids (the head goes with the first)
const bkH = t => `<div class="bk-h">${esc(t)}</div>`;
// A song's line: the title (and its translation), the leader, the credits
function bkSongLine(b, it, t) {
  const tx = bkTextOf(b, it.id), cred = creditLine(t);
  return `<span class="bk-pt">${esc(titleName(t) || '(untitled)')}${b.showTitleTr && tx.titleTr.trim() ? ` <span class="bk-ptr">(${esc(tx.titleTr.trim())})</span>` : ''}</span>${cred ? `<span class="bk-pd"></span><span class="bk-pc">${esc(cred)}</span>` : ''}`;
}
// Song lines a little smaller, all alike, so each title and its credits fit on one line
// (Mike, 2026-12-16): the widest line at the shortest leader against the page's width, but
// never under BK_FIT_MIN for all of them; a line that needs more gets its own smaller size,
// down to BK_FIT_ONE. One still too long keeps the common size and puts its credits on the
// next line. { all, each:Map(itemId -> size), wrap:Set(itemId) }.
const BK_FIT_MIN = 0.78, BK_FIT_ONE = 0.62;
function bkSongFit(p, b, box) {
  const none = { all: 1, each: new Map(), wrap: new Set() };
  if (!b.fitLines || !b.on.program) return none;
  const items = p.items.filter(it => it.kind === 'title' && itemTitle(it));
  if (!items.length) return none;
  box.innerHTML = items.map(it => `<div class="bk-w bk-sec bk-prog"><div class="bk-w bk-grp"><div class="bk-w bk-pi"><div class="bk-pl bk-nw">${bkSongLine(b, it, itemTitle(it))}</div></div></div></div>`).join('');
  const avail = box.getBoundingClientRect().width * 0.96;            // room for the PDF's own spacing of the type
  // Each line's size: a first guess from its width, then smaller until it really fits
  // (the leader's shortest length doesn't shrink with the type)
  const need = [...box.querySelectorAll('.bk-nw')].map(e => {
    const w = e.getBoundingClientRect().width;
    if (w <= avail) return 1;
    let k = Math.floor(avail / w * 100) / 100;
    e.style.fontSize = k + 'em';
    while (k > BK_FIT_ONE - 0.1 && e.getBoundingClientRect().width > avail) { k = Math.round((k - 0.01) * 100) / 100; e.style.fontSize = k + 'em'; }
    return k;
  });
  box.innerHTML = '';
  const all = Math.min(1, ...need.filter(n => n >= BK_FIT_MIN));      // one long title doesn't shrink the rest
  const each = new Map(), wrap = new Set();
  items.forEach((it, i) => {
    if (need[i] >= all) return;
    if (need[i] >= BK_FIT_ONE) each.set(it.id, need[i]); else wrap.add(it.id);
  });
  return { all, each, wrap };
}
function bkProgramBlock(p, b, fit) {
  fit = fit || { all: 1, each: new Map(), wrap: new Set() };
  const kids = [];
  let grp = null, grpKey = null;
  const flush = () => { if (grp) kids.push(grp); grp = null; grpKey = null; };
  p.items.forEach(it => {
    if (it.kind === 'transition' || it.kind === 'risers') return;
    const pn = bkS(b.itemNotes[it.id]).trim();
    if (it.kind !== 'title') {
      if (b.hide.includes(it.id)) return;
      flush();
      const text = it.text || kindLabel(it.kind);
      kids.push({ sec: 'program', cls: 'bk-pe' + (it.kind === 'intermission' ? ' bk-int' : ''), html: `${esc(text)}${pn ? ` <span class="bk-pe-n">· ${esc(pn)}</span>` : ''}` });
      return;
    }
    const t = itemTitle(it);
    if (!t) return;
    const chs = itemChoirs(p, it);
    const key = chs.map(c => c.id).join('|');
    if (key !== grpKey || !grp) {
      flush();
      grpKey = key;
      let sub = '';
      if (chs.length === 1) {
        const s = b.choirs[chs[0].id] || {};
        sub = [s.director ? s.director + ', director' : '', s.accomp ? (s.accomp.includes(',') ? s.accomp : s.accomp + ', accompanist') : ''].filter(Boolean).join(' · ');
      }
      grp = { sec: 'program', cls: 'bk-grp', head: chs.length ? `<div class="bk-gh">${esc(chs.map(c => c.name).join(' and '))}</div>${sub ? `<div class="bk-gs">${esc(sub)}</div>` : ''}` : '', kids: [] };
    }
    const choirAcc = chs.length === 1 ? bkS((b.choirs[chs[0].id] || {}).accomp).trim() : '';
    // Featured performers, then an accompanist other than the choir's: centered, smaller, one a line
    const who = featuredList(it.soloists);
    if (it.accomp.trim() && fold(it.accomp) !== fold(choirAcc)) who.push(it.accomp.includes(',') ? it.accomp.trim() : it.accomp.trim() + ', accompanist');
    const tx = bkTextOf(b, it.id);
    const fs = fit.each.get(it.id) || fit.all;
    grp.kids.push({ sec: 'program', cls: 'bk-pi', html: `<div class="bk-pl${fit.wrap.has(it.id) ? ' bk-wrap' : ''}"${fs < 1 ? ` style="font-size:${fs}em"` : ''}>${bkSongLine(b, it, t)}</div>`
      + `${b.showSource && tx.source.trim() ? `<div class="bk-psrc">${esc(bkSourceText(tx.source))}</div>` : ''}${who.map(w => `<div class="bk-ps">${esc(w)}</div>`).join('')}${pn ? `<div class="bk-pn">${esc(pn)}</div>` : ''}` });
  });
  flush();
  return kids.length ? { sec: 'program', cls: 'bk-sec bk-prog', head: bkH('Program'), kids } : null;
}
// "Psalm 112" -> "Text from Psalm 112"; "Text by …" / "Poem by …" as typed
function bkSourceText(s) {
  s = bkS(s).trim();
  return /^(text|texts|words|poem|lyrics|from|after|adapted|translated|trans\.)\b/i.test(s) ? s : 'Text from ' + s;
}
// Stanzas at blank lines, lines within them
function bkStanzas(s) { return bkS(s).split(/\n\s*\n/).map(x => x.split('\n').map(l => l.trim()).filter(Boolean)).filter(x => x.length); }
function bkTextsBlock(p, b) {
  const kids = [];
  p.items.forEach(it => {
    if (it.kind !== 'title') return;
    const t = itemTitle(it);
    const tx = b.texts[it.id];
    if (!t || !tx || !(tx.original.trim() || tx.translation.trim())) return;
    const cred = creditLine(t);
    const head = `<div class="bk-th"><span class="bk-tt">${esc(titleName(t) || '(untitled)')}</span>${cred ? ` <span class="bk-tc">| ${esc(cred)}</span>` : ''}</div>`
      + `${tx.lang.trim() || tx.source.trim() ? `<div class="bk-tl">${esc([tx.lang.trim() ? 'Sung in ' + tx.lang.trim() : '', tx.source.trim() ? bkSourceText(tx.source) : ''].filter(Boolean).join(' · '))}</div>` : ''}`;
    const orig = bkStanzas(tx.original), tr = bkStanzas(tx.translation);
    const lines = a => a.map(l => bkInline(l)).join('<br>');
    let stanzas = [];
    if (!tr.length) stanzas = orig.map(s => `<div class="bk-tx1">${lines(s)}</div>`);                    // sung in English
    else if (b.textLayout === 'trans' || !orig.length) stanzas = tr.map(s => `<div class="bk-tx1">${lines(s)}</div>`);
    else if (b.textLayout === 'lines') {
      const n = Math.max(orig.length, tr.length);
      for (let i = 0; i < n; i++) {
        const o = orig[i] || [], r = tr[i] || [];
        const m = Math.max(o.length, r.length);
        let h = '';
        for (let j = 0; j < m; j++) h += `${o[j] ? `<div class="bk-lo">${bkInline(o[j])}</div>` : ''}${r[j] ? `<div class="bk-lt">${bkInline(r[j])}</div>` : ''}`;
        stanzas.push(`<div class="bk-tx1">${h}</div>`);
      }
    } else {
      const n = Math.max(orig.length, tr.length);
      for (let i = 0; i < n; i++) stanzas.push(`<div class="bk-tx2"><div class="bk-to">${lines(orig[i] || [])}</div><div class="bk-tr">${lines(tr[i] || [])}</div></div>`);
    }
    kids.push({ sec: 'texts', cls: 'bk-txt', head, kids: stanzas.map(h => ({ sec: 'texts', cls: 'bk-st', html: h })) });
  });
  return kids.length ? { sec: 'texts', cls: 'bk-sec', head: bkH('Texts and Translations'), kids } : null;
}
// A roster table's HTML with each column's names from..to. Each column's names are stacked in
// one cell, so a long name that wraps moves only its own column down. Each piece of a split
// table repeats the headings.
function bkRtHtml(rt, from, to) {
  return `<table class="bk-rt"><thead>${rt.head}</thead><tbody><tr>${rt.cols.map(c => `<td>${c.slice(from, to).map(n => `<div>${esc(n)}</div>`).join('')}</td>`).join('')}</tr></tbody></table>`;
}
// A band of sections -> a leaf the page flow can split by name: { rt:{ head, cols:[[names]], n } }
function bkRtLeaf(band, per) {
  const cells = Array.from({ length: per }, (_, i) => band[i] || null);
  const head = `<tr>${cells.map(r => `<th>${r ? esc(r.head) : ''}</th>`).join('')}</tr>`;
  const cols = cells.map(r => (r ? r.names : []));
  const rt = { head, cols, n: Math.max(1, ...cols.map(c => c.length)) };
  return { sec: 'choirs', cls: 'bk-rs', rt, html: bkRtHtml(rt, 0, rt.n) };
}
function bkChoirsBlock(p, b, fmt) {
  const kids = [];
  p.choirs.forEach(c => {
    const set = b.choirs[c.id] || { sections: 'mikast', names: '' };
    const roster = bkRoster(p, c, set);
    const sub = [set.director ? set.director + ', director' : '', set.accomp ? (set.accomp.includes(',') ? set.accomp : set.accomp + ', accompanist') : ''].filter(Boolean).join(' · ');
    if (!roster.length && !sub) return;
    let leaves;
    if (bkRosterIsTable(b.style, roster)) {
      const { per, bands } = bkRosterBands(roster, fmt);
      leaves = bands.map(band => bkRtLeaf(band, per));
    } else {
      leaves = roster.map(r => ({ sec: 'choirs', cls: 'bk-rs', html: `${r.head ? `<div class="bk-rsh">${esc(r.head)}</div>` : ''}<div class="bk-rn">${r.names.map(n => `<div>${esc(n)}</div>`).join('')}</div>` }));
    }
    kids.push({ sec: 'choirs', cls: 'bk-ch', head: `<div class="bk-gh">${esc(c.name)}</div>${sub ? `<div class="bk-gs">${esc(sub)}</div>` : ''}`, kids: leaves });
  });
  return kids.length ? { sec: 'choirs', cls: 'bk-sec', head: bkH(p.choirs.length > 1 ? 'The Choirs' : 'The Choir'), kids } : null;
}
function bkFlowBlocks(p, b, fmt, fit) {
  const on = b.on, out = [];
  if (fmt.id === 'single' && on.cover) out.push({ sec: 'cover', cls: 'bk-head1', html: bkCoverInner(p, b, true) });
  if (on.program) { const x = bkProgramBlock(p, b, fit); if (x) out.push(x); }
  if (on.texts) { const x = bkTextsBlock(p, b); if (x) out.push(x); }
  if (on.choirs) { const x = bkChoirsBlock(p, b, fmt); if (x) out.push(x); }
  if (on.note && b.note.text.trim()) {
    out.push({ sec: 'note', cls: 'bk-sec', head: bkH(b.note.title || 'From the Director'), kids: [
      ...b.note.text.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean).map(x => ({ sec: 'note', cls: 'bk-np', html: bkParas(x) })),
      ...(b.note.signed.trim() ? [{ sec: 'note', cls: 'bk-sig', html: esc(b.note.signed.trim()) }] : [])] });
  }
  if (on.staff) {
    const rows = bkPairs(b.staff);
    if (rows.length) out.push({ sec: 'staff', cls: 'bk-sec', head: bkH('Staff'), kids: rows.map(r => ({ sec: 'staff', cls: 'bk-sr', html: r.a ? `<div class="bk-pl"><span class="bk-sa">${esc(r.a)}</span><span class="bk-pd"></span><span class="bk-sb">${esc(r.b)}</span></div>` : `<div class="bk-s1">${esc(r.b)}</div>` })) });
  }
  if (on.bios) {
    const bios = b.bios.filter(x => x.name.trim() || x.text.trim());
    if (bios.length) out.push({ sec: 'bios', cls: 'bk-sec', head: bkH(bios.length > 1 ? 'About the Performers' : 'About the Performer'), kids: bios.map(x => {
      const u = x.photo ? bkUrl(x.photo) : '';
      return { sec: 'bios', cls: 'bk-bio', html: `${x.photo ? (u ? `<img class="bk-bimg" src="${esc(u)}" alt="">` : '<div class="bk-bimg bk-miss">picture missing</div>') : ''}<div class="bk-bn">${esc(x.name)}${x.role.trim() ? ` <span class="bk-br">${esc(x.role)}</span>` : ''}</div>${bkParas(x.text)}` };
    }) });
  }
  if (on.thanks && b.thanks.trim()) out.push({ sec: 'thanks', cls: 'bk-sec', head: bkH('Thank You'), kids: b.thanks.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean).map(x => ({ sec: 'thanks', cls: 'bk-tp', html: bkParas(x) })) });
  if (on.sponsors) {
    const lv = bkLevels(b.sponsors);
    if (lv.length) out.push({ sec: 'sponsors', cls: 'bk-sec', head: bkH('Our Sponsors'), kids: lv.map(x => ({ sec: 'sponsors', cls: 'bk-lv', html: `${x.head ? `<div class="bk-rsh">${esc(x.head)}</div>` : ''}<div class="bk-ln">${x.names.map(n => `<div>${esc(n)}</div>`).join('')}</div>` })) });
  }
  if (fmt.id === 'single' && on.back && (b.back.events.trim() || b.back.line.trim())) out.push({ sec: 'back', cls: 'bk-sec', html: bkBackInner(p, b, true) });
  // Each section on a new page (the single sheet's heading stays with the first)
  if (b.breakSections) out.forEach((bl, i) => { if (i && bl.sec !== 'cover' && !(i === 1 && out[0].sec === 'cover')) bl.newPage = true; });
  return out;
}

// ── Fixed pages: cover, ads, back cover ───────────────────────────────
function bkCoverInner(p, b, compact) {
  const art = b.cover.art ? bkUrl(b.cover.art) : '', logo = b.cover.logo ? bkUrl(b.cover.logo) : '';
  const pic = (u, rel, cls) => rel ? (u ? `<img class="${cls}" src="${esc(u)}" alt="">` : `<div class="${cls} bk-miss">picture missing</div>`) : '';
  const dates = p.dates.slice().sort((a, x) => (a.d + a.t).localeCompare(x.d + x.t));
  const org = doc.org.trim();
  if (compact) {
    return `<div class="bk-c1">${b.cover.logo ? pic(logo, b.cover.logo, 'bk-c1-logo') : ''}<div class="bk-c1-t">${org ? `<div class="bk-co-org">${esc(org)}</div>` : ''}<div class="bk-c1-name">${esc(p.name)}</div>
      ${b.cover.subtitle.trim() ? `<div class="bk-co-sub">${esc(b.cover.subtitle)}</div>` : ''}
      <div class="bk-c1-when">${esc([dates.map(bkLongDate).join('; '), p.venue.trim()].filter(Boolean).join(' · '))}</div></div></div>`;
  }
  // The picture: its size (a share of the page's height), where it goes, and the space to the title
  const big = b.cover.art ? pic(art, b.cover.art, 'bk-co-art') : b.cover.logo ? pic(logo, b.cover.logo, 'bk-co-art bk-co-only') : '';
  const titles = `<div class="bk-co-titles"><div class="bk-co-name">${esc(p.name)}</div>${b.cover.subtitle.trim() ? `<div class="bk-co-sub">${esc(b.cover.subtitle)}</div>` : ''}</div>`;
  const pos = big ? b.cover.artPos : 'above';
  const gap = `<div class="bk-co-gap" style="height:${b.cover.gap}in"></div>`;
  const fmt = BK_FORMATS.find(f => f.id === b.format) || BK_FORMATS[0];
  // The size scales the width and the height together, so a wide picture changes too (Mike, 2026-12-16)
  const k = b.cover.artSize / 100;
  const artW = ((fmt.page[0] - 2 * fmt.margin) * k).toFixed(2), artH = ((fmt.page[1] - 2 * fmt.margin) * 0.75 * k).toFixed(2);
  return `<div class="bk-cover" style="--bk-art-w:${artW}in;--bk-art-h:${artH}in">
    <div class="bk-co-top">${org ? `<div class="bk-co-org">${esc(org)}</div>` : ''}${b.cover.art && b.cover.logo ? pic(logo, b.cover.logo, 'bk-co-logo') : ''}${pos === 'top' ? `<div class="bk-co-gap" style="height:0.2in"></div>${big}` : ''}</div>
    <div class="bk-co-mid">${pos === 'above' ? big + (big ? gap : '') + titles : pos === 'below' ? titles + gap + big : titles}</div>
    <div class="bk-co-bot">${dates.map(d => `<div class="bk-co-when">${esc(bkLongDate(d))}</div>`).join('')}${p.venue.trim() ? `<div class="bk-co-venue">${esc(p.venue)}</div>` : ''}</div></div>`;
}
function bkBackInner(p, b, compact) {
  const logo = b.cover.logo ? bkUrl(b.cover.logo) : '';
  const ev = bkS(b.back.events).split('\n').map(l => l.trim()).filter(Boolean);
  const evHtml = ev.length ? `<div class="bk-bk-ev">${bkH('Coming Up')}${ev.map(l => `<div class="bk-bk-e">${bkInline(l)}</div>`).join('')}</div>` : '';
  const line = b.back.line.trim() ? `<div class="bk-bk-line">${bkInline(b.back.line.trim())}</div>` : '';
  if (compact) return `${evHtml}${line}`;
  return `<div class="bk-back">${evHtml}<div class="bk-fill"></div>${line}
    ${b.cover.logo ? (logo ? `<img class="bk-bk-logo" src="${esc(logo)}" alt="">` : '<div class="bk-bk-logo bk-miss">picture missing</div>') : ''}
    ${doc.org.trim() ? `<div class="bk-co-org">${esc(doc.org.trim())}</div>` : ''}</div>`;
}
// Ads packed onto pages of 2 × 4 cells, biggest first: [[{ ad, x, y, w, h }]]
function bkPackAds(ads) {
  const list = ads.filter(a => a.art).map((a, i) => ({ a, i, s: BK_AD_SIZES.find(z => z.id === a.size) }))
    .sort((x, y) => (y.s.w * y.s.h) - (x.s.w * x.s.h) || x.i - y.i);
  const pages = [];
  for (const it of list) {
    let placed = false;
    for (const pg of pages) {
      const spot = bkFreeSpot(pg, it.s);
      if (spot) { pg.cells.push({ ad: it.a, x: spot.x, y: spot.y, w: it.s.w, h: it.s.h }); placed = true; break; }
    }
    if (!placed) pages.push({ cells: [{ ad: it.a, x: 0, y: 0, w: it.s.w, h: it.s.h }] });
  }
  return pages.map(p => p.cells);
}
function bkFreeSpot(pg, s) {
  const used = (x, y) => pg.cells.some(c => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h);
  for (let y = 0; y + s.h <= 4; y++) {
    for (let x = 0; x + s.w <= 2; x++) {
      let ok = true;
      for (let yy = y; yy < y + s.h && ok; yy++) for (let xx = x; xx < x + s.w && ok; xx++) if (used(xx, yy)) ok = false;
      if (ok) return { x, y };
    }
  }
  return null;
}
function bkAdPageInner(cells) {
  return `<div class="bk-ads">${cells.map(c => {
    const u = bkUrl(c.ad.art);
    return `<div class="bk-ad" style="grid-column:${c.x + 1} / span ${c.w};grid-row:${c.y + 1} / span ${c.h}">${u ? `<img src="${esc(u)}" alt="">` : '<div class="bk-miss">picture missing</div>'}</div>`;
  }).join('')}</div>`;
}

// ── Pictures: file addresses, read once per open ──────────────────────
const bkUrls = new Map();
function bkUrl(rel) { return bkUrls.get(rel) || ''; }
function bkRels(b) {
  const out = new Set();
  [b.cover.art, b.cover.logo].forEach(r => r && out.add(r));
  b.bios.forEach(x => x.photo && out.add(x.photo));
  b.ads.forEach(x => x.art && out.add(x.art));
  return [...out];
}
async function bkLoadUrls(b) {
  const need = bkRels(b).filter(r => !bkUrls.has(r));
  if (!need.length || !docPath) return;
  let m = {};
  try { m = await bridge.art.urls(docPath, need); } catch (_) {}
  need.forEach(r => bkUrls.set(r, m[r] || ''));
}

// ── Styles ────────────────────────────────────────────────────────────
function bkCss(fmt, style, mode) {
  const serif = `'EB Garamond', Georgia, 'Times New Roman', serif`;
  const font = style === 'modern' ? `'Libre Franklin', Arial, sans-serif` : serif;
  const [pw, ph] = fmt.page, m = fmt.margin;
  const contentH = ph - 2 * m;
  const base = style === 'modern' ? fmt.base - 0.75 : fmt.base;
  let css = `
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #fff; color: #111; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: ${font}; font-size: ${base}pt; line-height: 1.32; font-kerning: normal; }
.bk-page { position: relative; width: ${pw}in; height: ${ph}in; padding: ${m}in; overflow: hidden; background: #fff; }
.bk-flow { width: 100%; display: flow-root; }
.bk-num { position: absolute; left: 0; right: 0; bottom: ${(m * 0.5).toFixed(2)}in; text-align: center; font-size: 0.82em; color: #555; }
.bk-miss { display: flex; align-items: center; justify-content: center; border: 1px dashed #999; color: #888; font-size: 0.8em; font-style: italic; min-height: 0.6in; }
.bk-fill { flex: 1; }
.bk-w { display: flow-root; }
.bk-flow > .bk-w + .bk-w > .bk-sec, .bk-flow > .bk-w + .bk-w.bk-sec { margin-top: 1.5em; }
.bk-h { font-size: 1.32em; font-weight: 600; text-align: center; font-variant: small-caps; letter-spacing: 0.12em; margin-bottom: 0.55em; }
.bk-h::after { content: ''; display: block; width: 1.4in; margin: 0.22em auto 0; border-bottom: 0.75pt solid #333; }
.bk-p { margin-top: 0.5em; text-align: justify; hyphens: auto; }
.bk-np:first-child .bk-p:first-child, .bk-tp:first-child .bk-p:first-child { margin-top: 0; }
.bk-sig { text-align: right; font-style: italic; margin-top: 0.6em; }
.bk-tp .bk-p { text-align: center; }
/* the program */
.bk-grp { margin-top: 1em; }
.bk-prog > .bk-grp:first-of-type, .bk-w > .bk-grp:first-child { margin-top: 0.2em; }
.bk-gh { text-align: center; font-weight: 600; font-variant: small-caps; letter-spacing: 0.1em; font-size: 1.14em; }
.bk-gs { text-align: center; font-style: italic; font-size: 0.92em; color: #222; }
.bk-grp > .bk-gs, .bk-grp > .bk-gh { margin-bottom: 0.25em; }
.bk-pi { margin-top: 0.42em; break-inside: avoid; }
.bk-pl { display: flex; align-items: baseline; }
.bk-pt { font-weight: 600; flex: 0 1 auto; }
.bk-nw { width: max-content; white-space: nowrap; }
.bk-pl.bk-wrap { flex-wrap: wrap; }
.bk-wrap .bk-pt { flex: 0 0 100%; }
.bk-wrap .bk-pd { margin-left: 1.4em; }
/* The leader: real periods on the text's baseline (a dotted border printed as dashes above
   it, Mike 2026-12-16); written right to left so the dots end against the credits */
.bk-pd { flex: 1 1 0.4in; min-width: var(--bk-pd-min, 0.3in); margin: 0 0.35em; overflow: hidden; white-space: nowrap; direction: rtl; color: #444; font-style: normal; font-weight: 400; }
.bk-pd::before { content: '${'.\u2009'.repeat(260)}'; letter-spacing: 0.12em; }
.bk-nw .bk-pd { flex: 0 0 var(--bk-pd-min, 0.3in); }
.bk-pc { font-style: italic; text-align: right; flex: 0 1 auto; }
.bk-ps { text-align: center; font-size: 0.84em; line-height: 1.25; }
.bk-ps:first-of-type { margin-top: 0.05em; }
.bk-ptr { font-weight: 400; font-style: italic; }
.bk-psrc { padding-left: 1.4em; font-size: 0.84em; font-style: italic; color: #333; }
/* texts and translations */
.bk-txt { margin-top: 1em; }
.bk-sec > .bk-h + .bk-txt, .bk-w > .bk-txt:first-child { margin-top: 0.2em; }
.bk-th { font-size: 1.05em; }
.bk-tt { font-weight: 600; }
.bk-tc { font-style: italic; }
.bk-tl { font-size: 0.86em; font-style: italic; color: #333; margin-bottom: 0.25em; }
.bk-st { margin-top: 0.5em; break-inside: avoid; }
.bk-tx1 { font-size: 0.95em; line-height: 1.3; }
.bk-tx2 { display: grid; grid-template-columns: 1fr 1fr; gap: 1.2em; font-size: 0.93em; line-height: 1.3; }
.bk-tr { font-style: italic; }
.bk-lt { font-style: italic; padding-left: 1em; color: #222; }
.bk-pn { padding-left: 1.4em; font-size: 0.9em; font-style: italic; color: #333; }
.bk-pe { text-align: center; margin-top: 0.9em; font-variant: small-caps; letter-spacing: 0.1em; font-size: 1.05em; }
.bk-pe-n { font-variant: normal; letter-spacing: 0; font-style: italic; font-size: 0.92em; }
.bk-int { margin: 1.1em 0 0.4em; letter-spacing: 0.3em; }
/* the choirs, sponsors */
.bk-ch { margin-top: 1.1em; }
.bk-w > .bk-ch:first-child, .bk-sec > .bk-h + .bk-ch { margin-top: 0.2em; }
.bk-rs, .bk-lv { margin-top: 0.45em; break-inside: avoid; }
.bk-rsh { font-weight: 600; font-variant: small-caps; letter-spacing: 0.08em; border-bottom: 0.5pt solid #999; margin-bottom: 0.2em; }
.bk-rn { column-count: ${fmt.cols}; column-gap: 1.2em; font-size: 0.93em; line-height: 1.28; }
.bk-rn > div, .bk-ln > div { break-inside: avoid; }
/* Classic's roster table: headings and names left-aligned (Mike, 2026-12-18 13:21), headings in
   small capitals with one rule under them, a hanging indent when a long name wraps */
.bk-rt { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 0.93em; line-height: 1.28; }
.bk-rt th { font-weight: 600; font-variant: small-caps; letter-spacing: 0.08em; text-align: left; vertical-align: bottom; padding: 0 0.35em 0.12em; border-bottom: 0.5pt solid #999; font-size: 1.075em; }
.bk-rt th:empty { border-bottom: 0; }
.bk-rt td { text-align: left; vertical-align: top; padding: 0.2em 0.35em 0; }
.bk-rt td > div { padding-left: 0.8em; text-indent: -0.8em; break-inside: avoid; }
.bk-lv { text-align: center; }
.bk-lv .bk-rsh { border: 0; }
.bk-ln { font-size: 0.95em; line-height: 1.3; }
/* staff */
.bk-sr { margin-top: 0.22em; }
.bk-sa { font-style: italic; }
.bk-s1 { text-align: center; }
/* bios */
.bk-bio { margin-top: 0.85em; display: flow-root; break-inside: avoid; }
.bk-bimg { float: left; width: ${fmt.page[0] > 6 ? 1.15 : 0.95}in; height: ${fmt.page[0] > 6 ? 1.4 : 1.18}in; object-fit: cover; margin: 0.25em 0.8em 0.25em 0; }
.bk-bn { font-weight: 600; font-size: 1.06em; }
.bk-br { font-weight: 400; font-style: italic; font-size: 0.92em; }
.bk-bio .bk-p { margin-top: 0.25em; }
/* cover */
.bk-cover { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: space-between; text-align: center; }
.bk-co-top, .bk-co-bot { display: flex; flex-direction: column; align-items: center; gap: 0.15em; }
.bk-co-mid { display: flex; flex-direction: column; align-items: center; flex: 1; justify-content: center; min-height: 0; }
.bk-co-org { font-variant: small-caps; letter-spacing: 0.16em; font-size: 1.05em; }
.bk-co-logo { max-height: 0.75in; max-width: 60%; object-fit: contain; margin-top: 0.15in; }
.bk-co-art { max-width: min(100%, var(--bk-art-w)); max-height: var(--bk-art-h); object-fit: contain; display: block; flex-shrink: 1; min-height: 0; }
.bk-co-gap { flex: 0 0 auto; }
.bk-co-titles { display: flex; flex-direction: column; align-items: center; gap: 0.35em; }
.bk-co-name { font-size: 2.7em; line-height: 1.05; font-weight: 600; }
.bk-co-sub { font-size: 1.25em; font-style: italic; }
.bk-co-when { font-size: 1.05em; }
.bk-co-venue { font-size: 1.05em; font-variant: small-caps; letter-spacing: 0.08em; margin-top: 0.1em; }
/* the single sheet's heading */
.bk-c1 { display: flex; align-items: center; justify-content: center; gap: 0.25in; text-align: center; padding-bottom: 0.12in; border-bottom: 0.75pt solid #333; margin-bottom: 0.15in; }
.bk-c1-logo { max-height: 0.95in; max-width: 1.4in; object-fit: contain; }
.bk-c1-name { font-size: 2.2em; font-weight: 600; line-height: 1.05; }
.bk-c1-when { font-size: 1em; margin-top: 0.15em; }
/* back cover */
.bk-back { height: 100%; display: flex; flex-direction: column; align-items: center; text-align: center; }
.bk-bk-ev { width: 100%; }
.bk-bk-e { margin-top: 0.3em; }
.bk-bk-line { font-style: italic; margin: 0.6em 0 0.3in; }
.bk-bk-logo { max-height: 1.1in; max-width: 55%; object-fit: contain; margin-bottom: 0.12in; }
/* ads */
.bk-ads { width: 100%; height: 100%; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: repeat(4, 1fr); gap: 0.12in; }
.bk-ad { min-width: 0; min-height: 0; display: flex; align-items: center; justify-content: center; overflow: hidden; }
.bk-ad img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; }
.bk-ad .bk-miss { width: 100%; height: 100%; }`;
  if (style === 'modern') css += `
.bk-h { text-align: left; font-variant: normal; text-transform: uppercase; letter-spacing: 0.1em; font-size: 1.05em; font-weight: 700; border-bottom: 1.5pt solid #111; padding-bottom: 0.15em; }
.bk-h::after { display: none; }
.bk-gh { text-align: left; font-variant: normal; text-transform: uppercase; letter-spacing: 0.06em; font-size: 0.98em; font-weight: 700; }
.bk-gs { text-align: left; }
.bk-pt { font-weight: 600; }
.bk-pc { font-style: normal; color: #333; }
.bk-pe { font-variant: normal; text-transform: uppercase; font-size: 0.88em; letter-spacing: 0.14em; }
.bk-pe-n { text-transform: none; letter-spacing: 0; font-size: 1.05em; }
.bk-rsh { font-variant: normal; text-transform: uppercase; font-size: 0.82em; letter-spacing: 0.1em; font-weight: 700; }
.bk-co-org, .bk-co-venue { font-variant: normal; text-transform: uppercase; letter-spacing: 0.14em; font-size: 0.88em; }
.bk-co-name { font-weight: 700; letter-spacing: -0.01em; }
.bk-co-sub { font-style: normal; font-weight: 300; }
.bk-p { text-align: left; }`;
  if (style === 'formal') css += `
.bk-h { font-size: 1.4em; letter-spacing: 0.18em; border-top: 2.2pt double #222; border-bottom: 2.2pt double #222; padding: 0.12em 0; }
.bk-h::after { display: none; }
.bk-pl { justify-content: center; }
.bk-pn, .bk-psrc { text-align: center; padding-left: 0; }
.bk-th, .bk-tl { text-align: center; }
.bk-pd { flex: 0 0 1.2em; --bk-pd-min: 1.2em; direction: ltr; text-align: center; }
.bk-pd::before { content: '·'; letter-spacing: 0; }
.bk-pc { text-align: left; }
.bk-p { text-align: center; }
.bk-cover { border: 2.2pt double #222; padding: 0.25in; }
.bk-co-name { font-weight: 500; letter-spacing: 0.04em; }`;
  if (mode === 'preview') css += `
html, body { background: #5c5c5c; }
body { padding: 18px 10px; }
.bk-spread { display: flex; justify-content: center; gap: 0; margin: 0 auto 10px; }
.bk-spread .bk-page { box-shadow: 0 3px 14px rgba(0,0,0,0.45); }
.bk-spread .bk-page + .bk-page { border-left: 1px solid #ddd; }
.bk-slot { width: ${pw}in; }
.bk-lab { text-align: center; font: 12px/1.2 'Barlow Condensed', Arial, sans-serif; color: #e6e6e6; margin: 0 auto 18px; }
.bk-blank { display: flex; align-items: center; justify-content: center; color: #bbb; font: italic 13px Arial, sans-serif; }
.bk-over { outline: 3px solid #c0392b; outline-offset: -3px; }`;
  else if (mode === 'measure') css += `
html, body { background: #fff; }
.bk-flow { width: ${(pw - 2 * m).toFixed(3)}in; }`;
  return css;
}
const BK_FONTS = '<link rel="stylesheet" href="mi-fonts.css"><link rel="stylesheet" href="vendor/eb-garamond/eb-garamond.css">';

// ── Laying out the pages ──────────────────────────────────────────────
// A hidden frame with the same fonts and styles measures the blocks
let bkMeas = null;               // { frame, key, box }
async function bkMeasurer(fmt, style) {
  const key = fmt.id + '|' + style;
  if (bkMeas && bkMeas.key === key && bkMeas.frame.isConnected) return bkMeas;
  if (!bkMeas || !bkMeas.frame.isConnected) {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;left:-20000px;top:0;width:1800px;height:1400px;border:0;visibility:hidden;';
    document.body.appendChild(frame);
    bkMeas = { frame, key: '', box: null };
  }
  await new Promise(resolve => {
    bkMeas.frame.onload = () => resolve();
    bkMeas.frame.srcdoc = `<!DOCTYPE html><html><head><meta charset="UTF-8">${BK_FONTS}<style>${bkCss(fmt, style, 'measure')}</style></head><body><div class="bk-flow" id="m"></div></body></html>`;
  });
  const d = bkMeas.frame.contentDocument;
  try { await d.fonts.ready; await Promise.all([...d.fonts].map(f => f.load().catch(() => null))); } catch (_) {}
  bkMeas.key = key;
  bkMeas.box = d.getElementById('m');
  return bkMeas;
}
function bkWrapOpen(wraps) { return wraps.map(w => `<div class="bk-w ${w.cls || ''}">${w.head || ''}`).join(''); }
function bkWrapClose(wraps) { return '</div>'.repeat(wraps.length); }
function bkLeafHtml(bl) {
  if (bl.kids) return `<div class="bk-w ${bl.cls || ''}">${bl.head || ''}${bl.kids.map(bkLeafHtml).join('')}</div>`;
  return `<div class="bk-w ${bl.cls || ''}">${bl.head || ''}${bl.html}</div>`;
}
// Blocks -> pages of HTML pieces; { pages:[{ html, secs:Set, over }], over:n }
function bkFlow(box, blocks, maxH) {
  const pages = [];
  let cur = [], curSecs = new Set(), curOver = false;
  const height = pieces => { box.innerHTML = pieces.join(''); return box.getBoundingClientRect().height; };
  const push = () => { if (cur.length) pages.push({ html: cur.join(''), secs: curSecs, over: curOver }); cur = []; curSecs = new Set(); curOver = false; };
  let over = 0;
  // A roster table taller than a page: as many names as fit, then on to the next page with the
  // headings repeated. At least 3 lines (or all that are left) start it on a page already in
  // use; otherwise it starts on the next page, with its choir's name.
  const placeRows = (bl, wraps) => {
    const n = bl.rt.n, bare = wraps.map(w => ({ cls: w.cls, head: '' }));
    let from = 0, first = true;
    while (from < n) {
      const w = first ? wraps : bare;
      const piece = to => bkWrapOpen(w) + bkLeafHtml(Object.assign({}, bl, { html: bkRtHtml(bl.rt, from, to) })) + bkWrapClose(w);
      let to = from;
      while (to < n && height([...cur, piece(to + 1)]) <= maxH) to++;
      if (cur.length && to - from < Math.min(3, n - from)) { push(); continue; }
      if (to === from) { to = from + 1; curOver = true; over++; }     // one line taller than a page
      cur.push(piece(to)); curSecs.add(bl.sec);
      from = to; first = false;
      if (from < n) push();
    }
  };
  const place = (bl, wraps) => {
    if (bl.newPage && !wraps.length) push();
    const html = bkWrapOpen(wraps) + bkLeafHtml(bl) + bkWrapClose(wraps);
    if (height([...cur, html]) <= maxH) { cur.push(html); curSecs.add(bl.sec); return; }
    if (cur.length && height([html]) <= maxH) { push(); cur.push(html); curSecs.add(bl.sec); return; }
    if (bl.rt) { placeRows(bl, wraps); return; }
    if (bl.kids && bl.kids.length) {
      bl.kids.forEach((k, i) => place(k, [...wraps, { cls: bl.cls, head: i === 0 ? bl.head : '' }]));
      return;
    }
    // One piece taller than a page: on a page of its own, cut off at the bottom
    push(); cur.push(html); curSecs.add(bl.sec); curOver = true; push(); over++;
  };
  blocks.forEach(bl => place(bl, []));
  push();
  box.innerHTML = '';
  return { pages, over };
}
// Every page in reading order: [{ kind:'cover'|'flow'|'ads'|'back'|'blank', inner, num, over, secs }]
async function bkLayout(p) {
  const b = bkOf(p);
  const fmt = BK_FORMATS.find(f => f.id === b.format);
  await bkLoadUrls(b);
  const m = await bkMeasurer(fmt, b.style);
  const maxH = (fmt.page[1] - 2 * fmt.margin - 0.28) * 96;      // room for the page number
  const fit = bkSongFit(p, b, m.box);
  const flow = bkFlow(m.box, bkFlowBlocks(p, b, fmt, fit), maxH);
  const pages = [];
  if (fmt.id !== 'single' && b.on.cover) pages.push({ kind: 'cover', inner: bkCoverInner(p, b, false), secs: new Set(['cover']) });
  flow.pages.forEach(x => pages.push({ kind: 'flow', inner: `<div class="bk-flow">${x.html}</div>`, over: x.over, secs: x.secs }));
  if (fmt.id !== 'single' && b.on.ads) bkPackAds(b.ads).forEach(cells => pages.push({ kind: 'ads', inner: bkAdPageInner(cells), secs: new Set(['ads']) }));
  let blanks = 0;
  if (fmt.id === 'pages' && b.on.back) pages.push({ kind: 'back', inner: bkBackInner(p, b, false), secs: new Set(['back']) });
  if (fmt.booklet) {
    const hasBack = b.on.back;
    const n = pages.length + (hasBack ? 1 : 0);
    blanks = (4 - (n % 4)) % 4;
    if (n === 0) blanks = 0;
    for (let i = 0; i < blanks; i++) pages.push({ kind: 'blank', inner: '', secs: new Set() });
    if (hasBack) pages.push({ kind: 'back', inner: bkBackInner(p, b, false), secs: new Set(['back']) });
  }
  // Page numbers on the inside pages (the cover is page 1)
  pages.forEach((pg, i) => { pg.num = (pg.kind === 'flow' || pg.kind === 'ads') ? i + 1 : 0; });
  // A single sheet holds two pages: what doesn't fit is named
  let dropped = [];
  if (fmt.max && pages.length > fmt.max) {
    const kept = new Set(); pages.slice(0, fmt.max).forEach(pg => pg.secs.forEach(s => kept.add(s)));
    const lost = new Set(); pages.slice(fmt.max).forEach(pg => pg.secs.forEach(s => lost.add(s)));
    dropped = [...lost].map(s => ({ name: (BK_SECTIONS.find(x => x[0] === s) || [s, s])[1], part: kept.has(s) }));
    pages.length = fmt.max;
  }
  const adsLeftOut = fmt.id === 'single' && b.on.ads && b.ads.some(a => a.art);
  return { fmt, b, pages, blanks, over: flow.over, dropped, adsLeftOut, fit };
}
function bkPageHtml(pg, cls) {
  return `<div class="bk-page ${cls || ''}${pg.over ? ' bk-over-p' : ''}">${pg.kind === 'blank' ? '' : pg.inner}${pg.num ? `<div class="bk-num">${pg.num}</div>` : ''}</div>`;
}
// Booklet sheets: side by side, sheet s (0-based) front = [N-2s, 2s+1], back = [2s+2, N-2s-1] (1-based)
function bkImpose(n) {
  const sides = [];
  for (let s = 0; s < n / 4; s++) {
    sides.push([n - 2 * s, 2 * s + 1]);
    sides.push([2 * s + 2, n - 2 * s - 1]);
  }
  return sides;
}
function bkDocHtml(L, kind) {
  const { fmt, b, pages } = L;
  let body = '', pageCss = '';
  if (kind === 'preview') {
    if (fmt.booklet) {
      const spreads = [[0]];
      for (let i = 1; i < pages.length - 1; i += 2) spreads.push([i, i + 1]);
      if (pages.length > 1) spreads.push([pages.length - 1]);
      body = spreads.map(sp => {
        const one = sp.length === 1;
        const html = sp.map(i => bkPageHtml(pages[i], (pages[i].kind === 'blank' ? 'bk-blank' : '') + (pages[i].over ? ' bk-over' : ''))).join('');
        const lab = sp.map(i => pages[i].kind === 'cover' ? 'cover' : pages[i].kind === 'back' ? 'back cover' : pages[i].kind === 'blank' ? 'blank (to make a multiple of 4)' : 'page ' + (i + 1)).join('  ·  ');
        return `<div class="bk-spread">${one && sp[0] !== 0 ? html + `<div class="bk-slot"></div>` : one ? `<div class="bk-slot"></div>` + html : html}</div><div class="bk-lab">${esc(lab)}</div>`;
      }).join('');
    } else {
      body = pages.map((pg, i) => `<div class="bk-spread">${bkPageHtml(pg, pg.over ? 'bk-over' : '')}</div><div class="bk-lab">${L.fmt.id === 'single' ? (i ? 'back' : 'front') : pg.kind === 'cover' ? 'cover' : pg.kind === 'back' ? 'back page' : 'page ' + (i + 1)}</div>`).join('');
    }
  } else if (kind === 'reading' || !fmt.booklet) {
    pageCss = `@page { size: ${fmt.page[0]}in ${fmt.page[1]}in; margin: 0; } .bk-page { break-after: page; } .bk-page:last-child { break-after: auto; }`;
    body = pages.map(pg => bkPageHtml(pg)).join('');
  } else {
    const sides = bkImpose(pages.length);
    const use = kind === 'test' ? sides.slice(0, 2) : sides;
    pageCss = `@page { size: ${fmt.sheet[0]}in ${fmt.sheet[1]}in; margin: 0; } .bk-sheet { display: flex; width: ${fmt.sheet[0]}in; height: ${fmt.sheet[1]}in; break-after: page; overflow: hidden; } .bk-sheet:last-child { break-after: auto; }`;
    body = use.map(([l, r]) => `<div class="bk-sheet">${bkPageHtml(pages[l - 1])}${bkPageHtml(pages[r - 1])}</div>`).join('');
  }
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">${BK_FONTS}<style>${bkCss(fmt, b.style, kind === 'preview' ? 'preview' : 'print')}${pageCss}</style></head><body>${body}</body></html>`;
}

// ── The window ────────────────────────────────────────────────────────
const bkOverlay = document.getElementById('bkOverlay');
const bkBody = document.getElementById('bkBody');
let bk = null;                    // { progId, open:Set, L, busy, timer }
function bkIsOpen() { return bkOverlay.classList.contains('open'); }
function bkProg() { return bk && programById(bk.progId); }
function openBooklet(p) {
  if (!p) { p = mode === 'programs' && programById(pg.selId); }
  if (!p) { toast('Open a program in the Programs view first.', 'note'); return; }
  const had = !!p.booklet;
  bkOf(p);
  if (!had) markDirty();
  let open = ['layout', 'sections'];
  try { const o = JSON.parse(localStorage.getItem(BK_KEY) || 'null'); if (Array.isArray(o)) open = o; } catch (_) {}
  bk = { progId: p.id, open: new Set(open), openTx: new Set(), L: null, seq: 0, timer: 0 };
  bkUrls.clear();
  bkOverlay.classList.add('open');
  bkRender();
}
function closeBooklet() {
  clearTimeout(bk && bk.timer);
  bkOverlay.classList.remove('open');
  bkBody.innerHTML = '';
  bk = null;
  if (mode === 'programs') renderProgCard();       // its Printed program line (Mike, 2026-12-16: it said "not started")
}
function bkKeydown(e, ctrl) {
  if (!bkIsOpen()) return false;
  if (e.key === 'Escape' && !e.target.closest('textarea')) { e.preventDefault(); closeBooklet(); }
  else if (ctrl && e.key.toLowerCase() === 'p') { e.preventDefault(); bkPrint('print'); }
  return true;
}
function bkSec(id, title, inner, count) {
  return `<details class="bk-det" data-bk-det="${id}"${bk.open.has(id) ? ' open' : ''}><summary>${esc(title)}${count ? `<span class="bk-det-n">${esc(count)}</span>` : ''}</summary><div class="bk-det-b">${inner}</div></details>`;
}
function bkPicHtml(rel, what, label) {
  const u = rel ? bkUrl(rel) : '';
  return `<div class="bk-pic">${rel ? (u ? `<img src="${esc(u)}" alt="">` : '<span class="bk-pic-miss">missing</span>') : '<span class="bk-pic-none">none</span>'}
    <button class="mi-btn sm-btn" data-bk-pick="${esc(what)}" title="A PNG or JPEG, copied into the library’s program art folder">${rel ? 'Change…' : esc(label || 'Choose…')}</button>${rel ? `<button class="mi-btn sm-btn x-btn" data-bk-unpick="${esc(what)}" title="Take the picture off">✕</button>` : ''}</div>`;
}
function bkSideHtml(p, b) {
  const fmt = BK_FORMATS.find(f => f.id === b.format);
  const t = (k, v, ph, rows) => rows ? `<textarea class="mi-input" data-bk="${k}" rows="${rows}" placeholder="${esc(ph || '')}" spellcheck="true">${esc(v)}</textarea>` : `<input class="mi-input" data-bk="${k}" value="${esc(v)}" placeholder="${esc(ph || '')}" spellcheck="true">`;
  const layout = `
    <div class="bk-f"><span class="mi-label">Format</span><select class="mi-select" data-bk="format">${BK_FORMATS.map(f => `<option value="${f.id}"${f.id === b.format ? ' selected' : ''}>${esc(f.label)}</option>`).join('')}</select><div class="f-hint">${esc(fmt.hint)}</div></div>
    <div class="bk-f"><span class="mi-label">Style</span><select class="mi-select" data-bk="style">${BK_STYLES.map(s => `<option value="${s.id}"${s.id === b.style ? ' selected' : ''}>${esc(s.label)} · ${esc(s.hint)}</option>`).join('')}</select></div>`;
  const sections = `<div class="bk-checks">${BK_SECTIONS.map(([k, l]) => `<label class="f-check"><input type="checkbox" data-bk-on="${k}"${b.on[k] ? ' checked' : ''}> ${esc(l)}</label>`).join('')}</div>
    <label class="f-check bk-brk"><input type="checkbox" data-bk-flag="breakSections"${b.breakSections ? ' checked' : ''}> Start each section on a new page</label>
    <div class="f-hint">An empty section is left out.${fmt.id === 'single' ? ' A single sheet has no cover page (a heading instead) and no picture ads.' : ''}</div>`;
  const cover = `
    <div class="bk-f"><span class="mi-label">Subtitle</span>${t('cover.subtitle', b.cover.subtitle, 'A Holiday Celebration')}</div>
    <div class="bk-f"><span class="mi-label">Cover picture</span>${bkPicHtml(b.cover.art, 'art', 'Choose…')}</div>
    ${b.cover.art || b.cover.logo ? `<div class="bk-f"><span class="mi-label">Picture placement</span><select class="mi-select" data-bk="cover.artPos">${[['above', 'Above the title'], ['below', 'Below the title'], ['top', 'At the top of the page, the title lower']].map(([v, l]) => `<option value="${v}"${b.cover.artPos === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="bk-f"><span class="mi-label">Picture size <span class="bk-val" id="bkArtSizeV">${b.cover.artSize}%</span></span><input type="range" class="bk-range" data-bk-num="cover.artSize" min="15" max="100" step="1" value="${b.cover.artSize}"><div class="f-hint">100% is as big as fits: the page’s width, or ¾ of its height.</div></div>
    <div class="bk-f"><span class="mi-label">Space between the picture and the title <span class="bk-val" id="bkGapV">${bkGapText(b.cover.gap)}</span></span><input type="range" class="bk-range" data-bk-num="cover.gap" min="0" max="1.5" step="0.05" value="${b.cover.gap}"></div>` : ''}
    <div class="bk-f"><span class="mi-label">Logo</span>${bkPicHtml(b.cover.logo, 'logo', 'Choose…')}<div class="f-hint">On the cover (alone, or small above the picture) and the back cover. The organization’s name is the library’s (Fields ▸ library card).</div></div>`;
  const items = p.items.filter(it => it.kind !== 'transition' && it.kind !== 'risers');
  const fitBox = `<label class="f-check"><input type="checkbox" data-bk-flag="fitLines"${b.fitLines ? ' checked' : ''}> Make the song lines smaller, all alike, so each title and its composer fit on one line</label>`;
  const prog = fitBox + (items.length ? items.map(it => {
    const title = it.kind === 'title';
    return `<div class="bk-it"><div class="bk-it-h">${title ? '' : `<input type="checkbox" data-bk-show="${esc(it.id)}"${b.hide.includes(it.id) ? '' : ' checked'} title="Print this line">`}<span class="bk-it-n">${esc(itemName(it))}</span><span class="bk-it-k">${esc(title ? itemChoirs(p, it).map(c => c.name).join(' + ') : kindLabel(it.kind))}</span></div>
      <input class="mi-input" data-bk-note="${esc(it.id)}" value="${esc(b.itemNotes[it.id] || '')}" placeholder="${title ? 'Program note: a translation, a dedication…' : 'After it: Principal Jones'}" spellcheck="true"></div>`;
  }).join('') + '<div class="f-hint">Transitions and riser moves never print. A title’s credits, soloists and accompanist come from the program and the library; names print first name first.</div>'
    : '<div class="f-hint">The program has no items yet.</div>');
  const choirs = p.choirs.length ? p.choirs.map(c => {
    const s = b.choirs[c.id];
    const mk = choirMk(c);
    return `<div class="bk-choir"><div class="bk-choir-n">${esc(c.name)}<span>${mk ? plural(groupPeople(c.mk).length, 'singer') + ' from MiKast' : c.mk ? 'MiKast file not found' : 'typed in'}</span></div>
      <div class="bk-2"><input class="mi-input" data-bk-ch="${esc(c.id)}" data-k="director" value="${esc(s.director)}" placeholder="Director" spellcheck="false"><input class="mi-input" data-bk-ch="${esc(c.id)}" data-k="accomp" value="${esc(s.accomp)}" placeholder="Accompanist" spellcheck="false"></div>
      ${mk ? `<label class="bk-inl"><span class="mi-label">Sections</span><select class="mi-select" data-bk-ch="${esc(c.id)}" data-k="sections"><option value="mikast"${s.sections === 'mikast' ? ' selected' : ''}>As in MiKast (${esc(bkSecSample(c, 'mikast'))})</option><option value="satb"${s.sections === 'satb' ? ' selected' : ''}>Soprano / Alto / Tenor / Bass</option></select></label>`
        : `<textarea class="mi-input" data-bk-ch="${esc(c.id)}" data-k="names" rows="4" placeholder="Soprano:&#10;Ava Adams&#10;Alto:&#10;…" spellcheck="false">${esc(s.names)}</textarea><div class="f-hint">One name a line; a line ending in a colon starts a section.</div>`}</div>`;
  }).join('') + '<div class="f-hint">The section choice is remembered for each MiKast group.</div>' : '<div class="f-hint">The program has no choirs yet.</div>';
  const note = `<div class="bk-f"><span class="mi-label">Heading</span>${t('note.title', b.note.title, 'From the Director')}</div>
    ${t('note.text', b.note.text, 'Paragraphs at blank lines. **bold**, *italic*', 7)}
    <div class="bk-f"><span class="mi-label">Signed</span>${t('note.signed', b.note.signed, '— Jane Smith, Director of Choirs')}</div>`;
  const staff = `${t('staff', b.staff, 'Director of Choirs: Jane Smith\nAccompanist: Ann Lee\nPrincipal: Dr. Rob Jones', 6)}<div class="f-hint">One a line, “Role: Name”.</div>`;
  const bios = b.bios.map((x, i) => `<div class="bk-bio-e"><div class="bk-2"><input class="mi-input" data-bk-bio="${i}" data-k="name" value="${esc(x.name)}" placeholder="Name" spellcheck="false"><input class="mi-input" data-bk-bio="${i}" data-k="role" value="${esc(x.role)}" placeholder="Role: soprano soloist, guest pianist…" spellcheck="true"></div>
      <textarea class="mi-input" data-bk-bio="${i}" data-k="text" rows="4" placeholder="Their bio" spellcheck="true">${esc(x.text)}</textarea>
      <div class="bk-row">${bkPicHtml(x.photo, 'bio:' + i, 'Picture…')}<div class="tb-fill"></div><button class="mi-btn sm-btn" data-bk-bio-up="${i}" title="Earlier"${i ? '' : ' disabled'}>▲</button><button class="mi-btn sm-btn mi-btn-stop" data-bk-bio-del="${i}">Remove</button></div></div>`).join('')
    + '<button class="t-link" data-bk-add="bio">+ Bio</button>';
  const thanks = t('thanks', b.thanks, 'Paragraphs at blank lines', 5);
  const sponsors = `${t('sponsors', b.sponsors, 'Gold:\nSmith Hardware\nPatrons:\nThe Lee Family', 6)}<div class="f-hint">One name a line; a line ending in a colon is a level.</div>`;
  const ads = b.ads.map((a, i) => `<div class="bk-ad-e"><div class="bk-2"><select class="mi-select" data-bk-ad="${i}" data-k="size">${BK_AD_SIZES.map(s => `<option value="${s.id}"${s.id === a.size ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}</select>
      <input class="mi-input" data-bk-ad="${i}" data-k="name" value="${esc(a.name)}" placeholder="Whose ad (not printed)" spellcheck="false"></div>
      <div class="bk-row">${bkPicHtml(a.art, 'ad:' + i, 'Picture…')}<div class="tb-fill"></div><button class="mi-btn sm-btn mi-btn-stop" data-bk-ad-del="${i}" title="Remove this ad">Remove</button></div></div>`).join('')
    + `<button class="t-link" data-bk-add="ad">+ Ad</button><div class="f-hint">${fmt.booklet ? 'Packed onto pages after the sponsors, biggest first (a page holds 1 full, 2 half, 4 quarter or 8 business cards).' : 'Picture ads print only in the booklets.'}</div>`;
  const back = `<div class="bk-f"><span class="mi-label">Coming up</span>${t('back.events', b.back.events, 'Spring Concert · May 8, 7:00 PM\nPops Night · April 17', 4)}</div>
    <div class="bk-f"><span class="mi-label">A line</span>${t('back.line', b.back.line, 'Please silence your phones. No flash photography.')}</div>`;
  return `
    <div class="modal-title">Printed Program: ${esc(p.name)}</div>
    <div class="modal-sub">Saved in programs\\${esc(progYear(p) || 'No school year')}\\</div>
    <div class="bk-secs">
      ${bkSec('layout', 'Format and style', layout)}
      ${bkSec('sections', 'Sections', sections)}
      ${bkSec('cover', 'Cover', cover)}
      ${bkSec('program', 'Program lines', prog, plural(items.length, 'item'))}
      ${bkSec('texts', 'Texts and translations', bkTextsSide(p, b), bkTextCount(p, b))}
      ${bkSec('choirs', 'The choirs', choirs, p.choirs.length ? plural(p.choirs.length, 'choir') : '')}
      ${bkSec('note', 'Director’s note', note)}
      ${bkSec('staff', 'Staff', staff)}
      ${bkSec('bios', 'Bios', bios, b.bios.length ? String(b.bios.length) : '')}
      ${bkSec('thanks', 'Thanks', thanks)}
      ${bkSec('sponsors', 'Sponsors', sponsors)}
      ${bkSec('ads', 'Ads', ads, b.ads.length ? String(b.ads.length) : '')}
      ${bkSec('back', 'Back cover', back)}
      <button class="t-link bk-defs" data-bk-act="defaults" title="New printed programs start from these">Save as Library Defaults…</button>
    </div>
    <div class="prt-count" id="bkCount">Laying out…</div>
    <div class="modal-btns bk-btns">
      <button class="mi-btn" data-bk-act="close">Close</button>
      ${fmt.booklet ? '<button class="mi-btn" data-bk-act="test" title="The first sheet only, both sides: check the flip before printing them all">Test Sheet…</button>' : ''}
      <button class="mi-btn" data-bk-act="print">Print…</button>
      <button class="mi-btn mi-btn-go" data-bk-act="pdf">Save PDF</button>
    </div>
    <div class="bk-links">${fmt.booklet ? '<button class="t-link" data-bk-act="shop" title="The pages one by one in reading order, at the booklet’s page size">Save PDF for a print shop</button>' : ''}
      <button class="t-link" data-bk-act="word" title="A Word file (.docx) to edit further in Word, Pages, Google Docs or LibreOffice">Save as Word…</button></div>`;
}
function bkTextCount(p, b) {
  const n = p.items.filter(it => it.kind === 'title' && b.texts[it.id] && (b.texts[it.id].original.trim() || b.texts[it.id].translation.trim())).length;
  return n ? plural(n, 'text') : '';
}
function bkTextsSide(p, b) {
  const titles = p.items.filter(it => it.kind === 'title' && itemTitle(it));
  if (!titles.length) return '<div class="f-hint">The program has no titles yet.</div>';
  const f = (id, k, v, ph, rows) => rows
    ? `<textarea class="mi-input" data-bk-tx="${esc(id)}" data-k="${k}" rows="${rows}" placeholder="${esc(ph)}" spellcheck="${k === 'translation' ? 'true' : 'false'}">${esc(v)}</textarea>`
    : `<input class="mi-input" data-bk-tx="${esc(id)}" data-k="${k}" value="${esc(v)}" placeholder="${esc(ph)}" spellcheck="false">`;
  return `<div class="bk-f"><span class="mi-label">Layout</span><select class="mi-select" data-bk="textLayout">${BK_TEXT_LAYOUTS.map(l => `<option value="${l.id}"${l.id === b.textLayout ? ' selected' : ''}>${esc(l.label)} · ${esc(l.hint)}</option>`).join('')}</select></div>
    <label class="f-check"><input type="checkbox" data-bk-flag="showTitleTr"${b.showTitleTr ? ' checked' : ''}> In the program: the title’s translation in parentheses</label>
    <label class="f-check"><input type="checkbox" data-bk-flag="showSource"${b.showSource ? ' checked' : ''}> In the program: the text’s source under the title</label>
    ${titles.map(it => {
      const tx = bkTextOf(b, it.id);
      const has = BK_TEXT_KEYS.some(k => tx[k].trim());
      return `<details class="bk-tx-e" data-bk-txd="${esc(it.id)}"${bk.openTx && bk.openTx.has(it.id) ? ' open' : ''}><summary>${esc(itemName(it))}${has ? ' <span class="bk-det-n">✓</span>' : ''}</summary>
        <div class="bk-2">${f(it.id, 'lang', tx.lang, 'Language: Latin')}${f(it.id, 'titleTr', tx.titleTr, 'Title in English: Hail Mary')}</div>
        ${f(it.id, 'source', tx.source, 'Source: Psalm 112, or Text by Christina Rossetti')}
        ${f(it.id, 'original', tx.original, 'The text as sung. Stanzas at blank lines.', 5)}
        ${f(it.id, 'translation', tx.translation, 'The translation, stanza for stanza, line for line', 5)}</details>`;
    }).join('')}
    <div class="f-hint">A song with no translation prints its text as it is (sung in English).</div>`;
}
function bkGapText(v) { return v ? `${(+v).toFixed(2).replace(/0$/, '')}″` : 'none'; }
function bkSecSample(c, how) {
  const secs = [...new Set(groupPeople(c.mk).map(x => bkS(x.section).trim()).filter(Boolean))];
  const rank = s => { const i = PART_ORDER.indexOf(fold(s)); return i < 0 ? 99 : i; };
  secs.sort((a, x) => rank(a) - rank(x) || a.localeCompare(x));
  return secs.length ? secs.slice(0, 6).join(', ') + (secs.length > 6 ? '…' : '') : 'no sections';
}
async function bkRender() {
  const p = bkProg();
  if (!p) { closeBooklet(); return; }
  const b = bkOf(p);
  await bkLoadUrls(b);
  if (!bk) return;
  const secs = bkBody.querySelector('.bk-secs');
  const scroll = secs ? secs.scrollTop : 0;
  bkBody.innerHTML = `<div class="prt-side bk-side">${bkSideHtml(p, b)}</div><div class="prt-preview"><iframe id="bkFrame" title="Preview"></iframe></div>`;
  bkBody.querySelector('.bk-secs').scrollTop = scroll;
  bkRefresh();
}
// The preview, a moment after typing stops
function bkSoon() { clearTimeout(bk.timer); bk.timer = setTimeout(() => { if (bk) bkRefresh(); }, 350); }
async function bkRefresh() {
  if (!bk) return null;
  const p = bkProg();
  if (!p) return null;
  const seq = ++bk.seq;
  const L = await bkLayout(p);
  if (!bk || seq !== bk.seq) return null;
  bk.L = L;
  const c = document.getElementById('bkCount');
  if (c) {
    const n = L.pages.length;
    const lines = [];
    if (L.fmt.id === 'pages') lines.push(`${plural(n, 'page')} of letter, one page a side`);
    else if (L.fmt.booklet) lines.push(`${plural(n, 'page')} · ${plural(n / 4, 'sheet')} of ${L.fmt.paper}, both sides${L.blanks ? ` · ${plural(L.blanks, 'blank page')} to make a multiple of 4` : ''}`);
    else lines.push(n > 1 ? 'Both sides of one letter sheet' : 'One side of a letter sheet');
    if (L.fit.all < 1 || L.fit.each.size) lines.push(`Song lines at ${Math.round(L.fit.all * 100)}% to fit on one line${L.fit.each.size ? `; ${plural(L.fit.each.size, 'long one')} smaller still` : ''}`);
    if (L.fit.wrap.size) lines.push(`${plural(L.fit.wrap.size, 'song title')} too long for one line: the credits go on the next line`);
    if (L.over) lines.push(`<span class="f-warn">${plural(L.over, 'piece')} too long for a page: cut off (red outline). Shorten it.</span>`);
    if (L.dropped.length) lines.push(`<span class="f-warn">Doesn’t fit on the sheet: ${esc(L.dropped.map(d => d.name + (d.part ? ' (part)' : '')).join(', '))}. Turn sections off or use a booklet.</span>`);
    if (L.adsLeftOut) lines.push('<span class="f-warn">Picture ads print only in the booklets.</span>');
    c.innerHTML = lines.join('<br>');
  }
  const frame = document.getElementById('bkFrame');
  if (frame) {
    const spreadW = L.fmt.booklet ? 2 * L.fmt.page[0] : L.fmt.page[0];
    const y = frame.contentWindow ? frame.contentWindow.scrollY : 0;
    await new Promise(resolve => {
      frame.onload = () => {
        try {
          const d = frame.contentDocument;
          const st = d.createElement('style');
          st.textContent = `html { zoom: ${Math.min(1, (frame.clientWidth - 30) / (spreadW * 96 + 30)).toFixed(3)}; }`;
          d.head.appendChild(st);
          frame.contentWindow.scrollTo(0, y);
        } catch (_) {}
        resolve();
      };
      frame.srcdoc = bkDocHtml(L, 'preview');
    });
  }
  return L;
}

// ── Changes ───────────────────────────────────────────────────────────
function bkSet(path, v) {
  const b = bkOf(bkProg());
  const [a, k] = path.split('.');
  if (k) b[a][k] = v; else b[a] = v;
  markDirty();
}
bkBody.addEventListener('toggle', e => {
  const d = e.target;
  if (!bk || !d.dataset || (d.dataset.bkDet == null && d.dataset.bkTxd == null)) return;
  if (d.dataset.bkTxd != null) { if (d.open) bk.openTx.add(d.dataset.bkTxd); else bk.openTx.delete(d.dataset.bkTxd); return; }
  if (d.open) bk.open.add(d.dataset.bkDet); else bk.open.delete(d.dataset.bkDet);
  try { localStorage.setItem(BK_KEY, JSON.stringify([...bk.open])); } catch (_) {}
}, true);
bkBody.addEventListener('input', e => {
  if (!bk) return;
  const el = e.target, p = bkProg();
  if (!p) return;
  const b = bkOf(p);
  if (el.dataset.bkNum) {
    bkSet(el.dataset.bkNum, Number(el.value));
    const sz = document.getElementById('bkArtSizeV'), gp = document.getElementById('bkGapV');
    if (sz) sz.textContent = b.cover.artSize + '%';
    if (gp) gp.textContent = bkGapText(b.cover.gap);
    bkSoon(); return;
  }
  if (el.dataset.bk && el.tagName !== 'SELECT') { bkSet(el.dataset.bk, el.value); bkSoon(); return; }
  if (el.dataset.bkNote != null) { if (el.value.trim()) b.itemNotes[el.dataset.bkNote] = el.value; else delete b.itemNotes[el.dataset.bkNote]; markDirty(); bkSoon(); return; }
  if (el.dataset.bkCh != null && el.tagName !== 'SELECT') { b.choirs[el.dataset.bkCh][el.dataset.k] = el.value; markDirty(); bkSoon(); return; }
  if (el.dataset.bkBio != null) { const x = b.bios[Number(el.dataset.bkBio)]; if (x) { x[el.dataset.k] = el.value; markDirty(); bkSoon(); } return; }
  if (el.dataset.bkAd != null && el.tagName !== 'SELECT') { const x = b.ads[Number(el.dataset.bkAd)]; if (x) { x[el.dataset.k] = el.value; markDirty(); } return; }
  if (el.dataset.bkTx != null) {
    const id = el.dataset.bkTx;
    if (!b.texts[id]) b.texts[id] = { lang: '', source: '', titleTr: '', original: '', translation: '' };
    b.texts[id][el.dataset.k] = el.value;
    if (!BK_TEXT_KEYS.some(k => b.texts[id][k].trim())) delete b.texts[id];
    markDirty(); bkSoon();
  }
});
bkBody.addEventListener('change', e => {
  if (!bk) return;
  const el = e.target, p = bkProg();
  if (!p) return;
  const b = bkOf(p);
  if (el.dataset.bk && el.tagName === 'SELECT') { bkSet(el.dataset.bk, el.value); bkRender(); return; }
  if (el.dataset.bkOn) { b.on[el.dataset.bkOn] = el.checked; markDirty(); bkRefresh(); return; }
  if (el.dataset.bkFlag) { b[el.dataset.bkFlag] = el.checked; markDirty(); bkRefresh(); return; }
  if (el.dataset.bkShow) {
    const id = el.dataset.bkShow;
    b.hide = b.hide.filter(x => x !== id);
    if (!el.checked) b.hide.push(id);
    markDirty(); bkRefresh(); return;
  }
  if (el.dataset.bkCh != null && el.tagName === 'SELECT') {
    const c = p.choirs.find(x => x.id === el.dataset.bkCh);
    b.choirs[el.dataset.bkCh].sections = el.value;
    if (c && c.mk) bkDefs().sections[c.mk] = el.value;            // remembered for this MiKast group
    markDirty(); bkRefresh(); return;
  }
  if (el.dataset.bkAd != null && el.tagName === 'SELECT') { const x = b.ads[Number(el.dataset.bkAd)]; if (x) { x.size = el.value; markDirty(); bkRefresh(); } }
});
bkBody.addEventListener('click', async e => {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled || !bk) return;
  const p = bkProg();
  if (!p) return;
  const b = bkOf(p);
  if (btn.dataset.bkPick) { await bkPick(b, btn.dataset.bkPick); return; }
  if (btn.dataset.bkUnpick) { bkSetPic(b, btn.dataset.bkUnpick, ''); markDirty(); bkRender(); return; }
  if (btn.dataset.bkAdd === 'bio') { b.bios.push({ id: uid(), name: '', role: '', text: '', photo: '' }); bk.open.add('bios'); markDirty(); await bkRender(); const n = bkBody.querySelectorAll('[data-bk-bio][data-k="name"]'); if (n.length) n[n.length - 1].focus(); return; }
  if (btn.dataset.bkAdd === 'ad') { b.ads.push({ id: uid(), size: 'quarter', art: '', name: '' }); bk.open.add('ads'); markDirty(); bkRender(); return; }
  if (btn.dataset.bkBioDel != null) {
    const i = Number(btn.dataset.bkBioDel), x = b.bios[i];
    if (x && (x.text.trim() || x.name.trim())) {
      const ok = await ask(`Remove the bio of ${x.name.trim() || 'this person'}?`, '', [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, cls: 'mi-btn-red' }], false);
      if (!ok || !bk) return;
    }
    b.bios.splice(i, 1); markDirty(); bkRender(); return;
  }
  if (btn.dataset.bkBioUp != null) { const i = Number(btn.dataset.bkBioUp); if (i > 0) { [b.bios[i - 1], b.bios[i]] = [b.bios[i], b.bios[i - 1]]; markDirty(); bkRender(); } return; }
  if (btn.dataset.bkAdDel != null) { b.ads.splice(Number(btn.dataset.bkAdDel), 1); markDirty(); bkRender(); return; }
  const a = btn.dataset.bkAct;
  if (a === 'close') closeBooklet();
  else if (a === 'defaults') bkSaveDefaults(p, b);
  else if (a === 'print' || a === 'test') bkPrint(a);
  else if (a === 'pdf' || a === 'shop') bkPdf(a);
  else if (a === 'word') bkWord();                              // booklet-docx.js
});
function bkSetPic(b, what, rel) {
  if (what === 'art') b.cover.art = rel;
  else if (what === 'logo') b.cover.logo = rel;
  else if (what.startsWith('bio:')) { const x = b.bios[Number(what.slice(4))]; if (x) x.photo = rel; }
  else if (what.startsWith('ad:')) { const x = b.ads[Number(what.slice(3))]; if (x) x.art = rel; }
}
async function bkPick(b, what) {
  if (!docPath) {
    const ok = await ask('Save the library first?', 'Pictures are copied into the library’s folder (program art), so the library needs saving first.',
      [{ label: 'Cancel', value: false }, { label: 'Save', value: true, cls: 'mi-btn-go' }], false);
    if (!ok || !(await saveDoc(false)) || !bk) return;
  }
  const label = what === 'art' ? 'The cover picture' : what === 'logo' ? 'The logo' : what.startsWith('bio:') ? 'A picture for the bio' : 'The ad';
  let r;
  try { r = await bridge.art.choose(docPath, label); } catch (err) { r = { error: cleanErr(err) }; }
  if (!r || r.canceled || !bk) return;
  if (r.error) { toast(r.error, 'err'); return; }
  bkUrls.set(r.rel, r.url);
  bkSetPic(b, what, r.rel);
  markDirty();
  bkRender();
}
async function bkSaveDefaults(p, b) {
  const d = bkDefs();
  const ok = await ask('Save as the library’s defaults?',
    'New printed programs will start with this format, style, logo, staff, thanks, sponsors, ads, back-cover line and note heading. Printed programs already made don’t change.',
    [{ label: 'Cancel', value: false }, { label: 'Save as Defaults', value: true, cls: 'mi-btn-go' }], false);
  if (!ok) return;
  Object.assign(d, { format: b.format, style: b.style, logo: b.cover.logo, staff: b.staff, thanks: b.thanks, sponsors: b.sponsors,
    ads: b.ads.filter(a => a.art).map(a => ({ size: a.size, art: a.art, name: a.name })), backLine: b.back.line, noteTitle: b.note.title });
  markDirty();
  toast('Saved as the library’s defaults (Save the library to keep them).', 'ok');
}

// ── Print and PDF ─────────────────────────────────────────────────────
async function bkReady() {
  const L = await bkRefresh();
  if (!L) return null;
  if (!L.pages.length) { toast('Nothing to print: turn a section on, or add items to the program.', 'note'); return null; }
  if (L.over || L.dropped.length) {
    const ok = await ask('Some of it doesn’t fit', L.over ? `${plural(L.over, 'piece')} is longer than a page and is cut off.` : `Left off the sheet: ${L.dropped.map(d => d.name).join(', ')}.`,
      [{ label: 'Cancel', value: false }, { label: 'Print Anyway', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return null;
  }
  return L;
}
async function bkPrint(kind) {
  if (!bk) return;
  const L = await bkReady();
  if (!L || !bk) return;
  const booklet = L.fmt.booklet;
  if (!booklet && L.fmt.id === 'pages' && L.pages.length > 1) {
    const ok = await ask(`Print ${plural(L.pages.length, 'page')} of letter`, 'In the print dialog: actual size (100%). For both sides, flip on the LONG edge.',
      [{ label: 'Cancel', value: false }, { label: 'Print…', value: true, cls: 'mi-btn-go' }], false);
    if (!ok || !bk) return;
  }
  if (booklet) {
    const ok = await ask(kind === 'test' ? 'Print a test sheet' : `Print ${plural(L.pages.length / 4, 'sheet')} of ${L.fmt.paper}`,
      `In the print dialog: paper ${L.fmt.paper}, landscape, actual size (100%), print on both sides, flip on the SHORT edge.${kind === 'test' ? '\nThe test is the first sheet (cover, back cover, pages 2 and ' + (L.pages.length - 1) + '). Fold it: page 2 should be inside the cover, upright.' : '\nThen fold the stack in half and staple on the fold.'}`,
      [{ label: 'Cancel', value: false }, { label: 'Print…', value: true, cls: 'mi-btn-go' }], false);
    if (!ok || !bk) return;
  }
  const html = bkDocHtml(L, booklet ? (kind === 'test' ? 'test' : 'sheets') : 'reading');
  const sz = booklet ? L.fmt.sheet : L.fmt.page;
  await prtPrintDoc(html, { exact: true, pageW: sz[0], pageH: sz[1], duplex: booklet ? 'short' : L.fmt.id === 'single' && L.pages.length > 1 ? 'long' : '' });
}
async function bkPdf(kind) {
  if (!bk) return;
  if (!(await needSaved('PDF')) || !bk) return;
  const L = await bkReady();
  if (!L || !bk) return;
  const p = bkProg();
  const shop = kind === 'shop';
  const name = `${fileSafe(p.name)} - printed program${L.fmt.booklet ? (shop ? ' (pages, print shop)' : ' (booklet ' + L.fmt.id + ')') : L.fmt.id === 'pages' ? ' (full pages)' : ''}.pdf`;
  let r;
  try { r = await bridge.reports.savePdf(bkDocHtml(L, shop ? 'reading' : 'sheets'), docPath, name, false, progYear(p) || 'No school year', true); }
  catch (err) { r = { error: cleanErr(err) }; }
  if (!r || r.error) { toast((r && r.error) || 'Could not save the PDF.', 'err'); return; }
  savedAsk(r, L.fmt.booklet && !shop ? `Print it at actual size on ${L.fmt.paper}, landscape, both sides, flipped on the short edge.` : '');
}

document.getElementById('miBooklet').addEventListener('click', () => openBooklet(null));
