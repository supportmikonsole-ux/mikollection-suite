'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: the printed program as a Word file (.docx), for more editing
   in Word, Pages, Google Docs or LibreOffice (Mike, 2026-12-16).
   - The same content and order as the printed pages, at the format's page
     size, in reading order (a booklet is printed from Word with its own
     "Book fold"); styles named for each part (Program Title, Choir, Song…)
     so a change to one changes them all
   - The cover is a section of its own, centered on the page, without the
     page number; the rest has the page number at the foot
   - Program lines: a right tab with a dotted leader to the credits; texts
     side by side and the singers' names in tables without borders
   - Pictures go in as they are in program art; main.js sizes and packs
     them ({{IMG:n}} marks where each one goes)
   - Fonts are named, not embedded: EB Garamond (free) or Libre Franklin
     need to be installed on the computer that opens it, or Word uses
     another font
   Loaded after booklet.js.
   ════════════════════════════════════════════════════════════════════ */

const DX_TW = 1440;                       // twips an inch
const dxEsc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
// A run: { b, i, sz (points), sc (small caps), caps }
function dxRun(text, o) {
  o = o || {};
  const pr = `${o.b ? '<w:b/>' : ''}${o.i ? '<w:i/>' : ''}${o.caps ? '<w:caps/>' : ''}${o.sc ? '<w:smallCaps/>' : ''}${o.sp ? `<w:spacing w:val="${o.sp}"/>` : ''}${o.sz ? `<w:sz w:val="${Math.round(o.sz * 2)}"/><w:szCs w:val="${Math.round(o.sz * 2)}"/>` : ''}`;
  const parts = String(text == null ? '' : text).split('\n');
  return parts.map((t, k) => `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${k ? '<w:br/>' : ''}<w:t xml:space="preserve">${dxEsc(t)}</w:t></w:r>`).join('');
}
const dxTab = () => '<w:r><w:tab/></w:r>';
// **bold** and *italic* as runs
function dxMd(text, o) {
  const out = [];
  const rx = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
  let at = 0, m;
  const s = String(text || '');
  while ((m = rx.exec(s))) {
    if (m.index > at) out.push(dxRun(s.slice(at, m.index), o));
    out.push(dxRun(m[1] || m[2], Object.assign({}, o, m[1] ? { b: true } : { i: true })));
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push(dxRun(s.slice(at), o));
  return out.join('');
}
// A paragraph: { style, jc, before, after (points), ind (inches), tabs:[{ pos (inches), leader }], keep, brk (page break before), border }
function dxP(runs, o) {
  o = o || {};
  const pr = [
    o.style ? `<w:pStyle w:val="${o.style}"/>` : '',
    o.keep ? '<w:keepNext/>' : '',
    o.brk ? '<w:pageBreakBefore/>' : '',
    o.border ? '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="999999"/></w:pBdr>' : '',
    o.tabs ? `<w:tabs>${o.tabs.map(t => `<w:tab w:val="right" w:leader="${t.leader || 'none'}" w:pos="${Math.round(t.pos * DX_TW)}"/>`).join('')}</w:tabs>` : '',
    o.before != null || o.after != null ? `<w:spacing${o.before != null ? ` w:before="${Math.round(o.before * 20)}"` : ''}${o.after != null ? ` w:after="${Math.round(o.after * 20)}"` : ''}/>` : '',
    o.ind ? `<w:ind w:left="${Math.round(o.ind * DX_TW)}"/>` : '',
    o.jc ? `<w:jc w:val="${o.jc}"/>` : ''
  ].join('');
  return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ''}${runs || ''}</w:p>`;
}
// A table without borders: rows of cells, each cell some paragraphs; widths in inches
function dxTable(rows, widths) {
  const grid = widths.map(w => `<w:gridCol w:w="${Math.round(w * DX_TW)}"/>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${Math.round(widths.reduce((a, b) => a + b, 0) * DX_TW)}" w:type="dxa"/><w:tblLayout w:type="fixed"/>
    <w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>
    <w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>
    ${rows.map(r => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${r.map((c, i) => `<w:tc><w:tcPr><w:tcW w:w="${Math.round(widths[i] * DX_TW)}" w:type="dxa"/></w:tcPr>${c || dxP('')}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>${dxP('', { after: 0, before: 0 })}`;
}

// The document's body, sections and the pictures it needs
function dxBuild(p, fit) {
  fit = fit || { all: 1, each: new Map(), wrap: new Set() };
  const b = bkOf(p);
  const fmt = BK_FORMATS.find(f => f.id === b.format) || BK_FORMATS[0];
  const W = fmt.page[0] - 2 * fmt.margin, H = fmt.page[1] - 2 * fmt.margin;
  const base = b.style === 'modern' ? fmt.base - 0.75 : fmt.base;
  const imgs = [];
  const img = (rel, w, h, jc) => { if (!rel) return ''; imgs.push({ rel, w, h }); return dxP(`{{IMG:${imgs.length - 1}}}`, { jc: jc || 'center', after: 0 }); };
  const on = b.on;
  const single = fmt.id === 'single';
  const body = [];
  let firstSec = true;
  const H1 = (t) => { const brk = b.breakSections && !firstSec; firstSec = false; return dxP(dxRun(t), { style: 'MkHeading', brk }); };
  const dates = p.dates.slice().sort((a, x) => (a.d + a.t).localeCompare(x.d + x.t));
  const org = doc.org.trim();
  let cover = '';
  // Cover
  if (on.cover && !single) {
    const big = b.cover.art || b.cover.logo;
    const k = b.cover.artSize / 100;
    const pic = big ? img(big, W * k, H * 0.75 * k) : '';
    const gap = dxP('', { before: 0, after: Math.round(b.cover.gap * 72) });
    const titles = dxP(dxRun(p.name), { style: 'MkTitle' }) + (b.cover.subtitle.trim() ? dxP(dxRun(b.cover.subtitle), { style: 'MkSubtitle' }) : '');
    const pos = big ? b.cover.artPos : 'above';
    cover = [
      org ? dxP(dxRun(org, { sc: true, sp: 30 }), { jc: 'center', after: 6 }) : '',
      b.cover.art && b.cover.logo ? img(b.cover.logo, W * 0.6, 0.75) : '',
      pos === 'top' ? pic + dxP('', { after: 18 }) : '',
      pos === 'above' ? pic + (big ? gap : '') + titles : pos === 'below' ? titles + gap + pic : titles,
      dxP('', { after: 18 }),
      ...dates.map(d => dxP(dxRun(bkLongDate(d)), { jc: 'center', after: 0 })),
      p.venue.trim() ? dxP(dxRun(p.venue, { sc: true }), { jc: 'center', before: 2 }) : ''
    ].join('');
  }
  if (single && on.cover) {
    if (b.cover.logo) body.push(img(b.cover.logo, 1.4, 0.95));
    if (org) body.push(dxP(dxRun(org, { sc: true, sp: 30 }), { jc: 'center', after: 0 }));
    body.push(dxP(dxRun(p.name), { style: 'MkTitle' }));
    if (b.cover.subtitle.trim()) body.push(dxP(dxRun(b.cover.subtitle), { style: 'MkSubtitle' }));
    body.push(dxP(dxRun([dates.map(bkLongDate).join('; '), p.venue.trim()].filter(Boolean).join(' · ')), { jc: 'center', border: true, after: 10 }));
  }
  const leader = [{ pos: W, leader: 'dot' }];
  const sub = s => [s.director ? s.director + ', director' : '', s.accomp ? (s.accomp.includes(',') ? s.accomp : s.accomp + ', accompanist') : ''].filter(Boolean).join(' · ');
  // Program
  if (on.program) {
    const out = [];
    let grpKey = null;
    p.items.forEach(it => {
      if (it.kind === 'transition' || it.kind === 'risers') return;
      const pn = bkS(b.itemNotes[it.id]).trim();
      if (it.kind !== 'title') {
        if (b.hide.includes(it.id)) return;
        grpKey = null;
        out.push(dxP(dxRun(it.text || kindLabel(it.kind), { sc: true, sp: it.kind === 'intermission' ? 60 : 20 }) + (pn ? dxRun(' · ' + pn, { i: true }) : ''), { jc: 'center', before: 10, after: 4 }));
        return;
      }
      const t = itemTitle(it);
      if (!t) return;
      const chs = itemChoirs(p, it);
      const key = chs.map(c => c.id).join('|');
      if (key !== grpKey) {
        grpKey = key;
        if (chs.length) {
          out.push(dxP(dxRun(chs.map(c => c.name).join(' and ')), { style: 'MkChoir' }));
          const s = chs.length === 1 ? sub(b.choirs[chs[0].id] || {}) : '';
          if (s) out.push(dxP(dxRun(s, { i: true, sz: base * 0.92 }), { jc: 'center', after: 4, keep: true }));
        }
      }
      const tx = bkTextOf(b, it.id);
      const cred = creditLine(t);
      const k = fit.each.get(it.id) || fit.all, fs = k < 1 ? base * k : null;     // the same smaller size as the printed pages
      out.push(dxP(dxRun(titleName(t) || '(untitled)', { b: true, sz: fs }) + (b.showTitleTr && tx.titleTr.trim() ? dxRun(` (${tx.titleTr.trim()})`, { i: true, sz: fs }) : '') + (cred ? dxTab() + dxRun(cred, { i: true, sz: fs }) : ''),
        { style: 'MkSong', tabs: cred ? leader : null }));
      if (b.showSource && tx.source.trim()) out.push(dxP(dxRun(bkSourceText(tx.source), { i: true, sz: base * 0.85 }), { ind: 0.2, after: 0 }));
      const who = featuredList(it.soloists);
      const choirAcc = chs.length === 1 ? bkS((b.choirs[chs[0].id] || {}).accomp).trim() : '';
      if (it.accomp.trim() && fold(it.accomp) !== fold(choirAcc)) who.push(it.accomp.includes(',') ? it.accomp.trim() : it.accomp.trim() + ', accompanist');
      who.forEach(w => out.push(dxP(dxRun(w), { style: 'MkFeatured' })));
      if (pn) out.push(dxP(dxRun(pn, { i: true, sz: base * 0.9 }), { ind: 0.2, after: 0 }));
    });
    if (out.length) body.push(H1('Program'), ...out);
  }
  // Texts and translations
  if (on.texts) {
    const out = [];
    p.items.forEach(it => {
      const t = itemTitle(it), tx = b.texts[it.id];
      if (it.kind !== 'title' || !t || !tx || !(tx.original.trim() || tx.translation.trim())) return;
      const cred = creditLine(t);
      out.push(dxP(dxRun(titleName(t) || '(untitled)', { b: true }) + (cred ? dxRun(' | ' + cred, { i: true }) : ''), { before: 10, after: 0, keep: true }));
      const note = [tx.lang.trim() ? 'Sung in ' + tx.lang.trim() : '', tx.source.trim() ? bkSourceText(tx.source) : ''].filter(Boolean).join(' · ');
      if (note) out.push(dxP(dxRun(note, { i: true, sz: base * 0.86 }), { after: 4, keep: true }));
      const orig = bkStanzas(tx.original), tr = bkStanzas(tx.translation);
      const stanza = (lines, o) => dxP(dxRun(lines.join('\n'), o), { after: 6 });
      if (!tr.length) orig.forEach(s => out.push(stanza(s)));
      else if (b.textLayout === 'trans' || !orig.length) tr.forEach(s => out.push(stanza(s)));
      else if (b.textLayout === 'lines') {
        const n = Math.max(orig.length, tr.length);
        for (let i = 0; i < n; i++) {
          const o = orig[i] || [], r = tr[i] || [];
          const m = Math.max(o.length, r.length);
          for (let j = 0; j < m; j++) {
            if (o[j]) out.push(dxP(dxRun(o[j]), { after: 0 }));
            if (r[j]) out.push(dxP(dxRun(r[j], { i: true }), { after: j === m - 1 ? 6 : 0, ind: 0.2 }));
          }
        }
      } else {
        const n = Math.max(orig.length, tr.length);
        const rows = [];
        for (let i = 0; i < n; i++) rows.push([stanza(orig[i] || []), stanza(tr[i] || [], { i: true })]);
        out.push(dxTable(rows, [W / 2, W / 2]));
      }
    });
    if (out.length) body.push(H1('Texts and Translations'), ...out);
  }
  // The choirs
  if (on.choirs) {
    const out = [];
    p.choirs.forEach(c => {
      const set = b.choirs[c.id] || { sections: 'mikast', names: '' };
      const roster = bkRoster(p, c, set);
      const s = sub(set);
      if (!roster.length && !s) return;
      out.push(dxP(dxRun(c.name), { style: 'MkChoir' }));
      if (s) out.push(dxP(dxRun(s, { i: true, sz: base * 0.92 }), { jc: 'center', after: 4, keep: true }));
      if (bkRosterIsTable(b.style, roster)) {
        const { per, bands } = bkRosterBands(roster, fmt);
        bands.forEach((band, i) => out.push(dxRosterTable(band, per, W, base, i ? 8 : 4)));
        return;
      }
      roster.forEach(r => {
        if (r.head) out.push(dxP(dxRun(r.head, { b: true, sc: true }), { border: true, before: 6, after: 2, keep: true }));
        const cols = fmt.cols, per = Math.ceil(r.names.length / cols);
        const colsList = Array.from({ length: cols }, (_, k) => r.names.slice(k * per, (k + 1) * per));
        out.push(dxTable([colsList.map(list => list.length ? dxP(dxRun(list.join('\n'), { sz: base * 0.93 }), { after: 0 }) : '')], Array(cols).fill(W / cols)));
      });
    });
    if (out.length) body.push(H1(p.choirs.length > 1 ? 'The Choirs' : 'The Choir'), ...out);
  }
  // Director's note
  if (on.note && b.note.text.trim()) {
    body.push(H1(b.note.title || 'From the Director'));
    b.note.text.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean).forEach(x => body.push(dxP(x.split('\n').map((l, k) => (k ? '<w:r><w:br/></w:r>' : '') + dxMd(l)).join(''), { jc: b.style === 'formal' ? 'center' : 'both', after: 6 })));
    if (b.note.signed.trim()) body.push(dxP(dxRun(b.note.signed.trim(), { i: true }), { jc: 'right' }));
  }
  // Staff
  if (on.staff) {
    const rows = bkPairs(b.staff);
    if (rows.length) {
      body.push(H1('Staff'));
      rows.forEach(r => body.push(r.a ? dxP(dxRun(r.a, { i: true }) + dxTab() + dxRun(r.b), { tabs: leader, after: 2 }) : dxP(dxRun(r.b), { jc: 'center', after: 2 })));
    }
  }
  // Bios
  if (on.bios) {
    const bios = b.bios.filter(x => x.name.trim() || x.text.trim());
    if (bios.length) {
      body.push(H1(bios.length > 1 ? 'About the Performers' : 'About the Performer'));
      const pw = fmt.page[0] > 6 ? 1.15 : 0.95;
      bios.forEach(x => {
        const text = dxP(dxRun(x.name, { b: true }) + (x.role.trim() ? dxRun(' ' + x.role, { i: true, sz: base * 0.92 }) : ''), { after: 2 })
          + bkS(x.text).split(/\n\s*\n/).map(t => t.trim()).filter(Boolean).map(t => dxP(dxMd(t), { after: 4 })).join('');
        body.push(x.photo ? dxTable([[img(x.photo, pw, pw * 1.22, 'left'), text]], [pw + 0.15, W - pw - 0.15]) : text);
      });
    }
  }
  // Thanks, sponsors
  if (on.thanks && b.thanks.trim()) {
    body.push(H1('Thank You'));
    b.thanks.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean).forEach(x => body.push(dxP(dxMd(x), { jc: 'center', after: 6 })));
  }
  if (on.sponsors) {
    const lv = bkLevels(b.sponsors);
    if (lv.length) {
      body.push(H1('Our Sponsors'));
      lv.forEach(x => {
        if (x.head) body.push(dxP(dxRun(x.head, { b: true, sc: true }), { jc: 'center', before: 6, after: 2, keep: true }));
        body.push(dxP(dxRun(x.names.join('\n')), { jc: 'center', after: 4 }));
      });
    }
  }
  // Ads: each on its own line, at its size (move them about in Word)
  if (on.ads && !single) {
    const ads = b.ads.filter(a => a.art);
    if (ads.length) {
      const sz = { full: [W, H], half: [W, H / 2 - 0.1], quarter: [W / 2 - 0.06, H / 2 - 0.1], card: [W / 2 - 0.06, H / 4 - 0.1] };
      ads.forEach((a, i) => { const [w, h] = sz[a.size] || sz.quarter; const x = img(a.art, w, h); body.push(i === 0 || a.size === 'full' ? x.replace('<w:pPr>', '<w:pPr><w:pageBreakBefore/>') : x); });
    }
  }
  // Back cover (not on a single sheet: there it is a section at the end)
  if (on.back && (b.back.events.trim() || b.back.line.trim() || b.cover.logo)) {
    const ev = bkS(b.back.events).split('\n').map(l => l.trim()).filter(Boolean);
    const parts = [];
    if (ev.length) { parts.push(dxP(dxRun('Coming Up'), { style: 'MkHeading', brk: !single })); ev.forEach(l => parts.push(dxP(dxMd(l), { jc: 'center', after: 2 }))); }
    if (b.back.line.trim()) parts.push(dxP(dxMd(b.back.line.trim(), { i: true }), { jc: 'center', before: 18, after: 12, brk: !single && !ev.length }));
    if (!single && b.cover.logo) parts.push(img(b.cover.logo, W * 0.55, 1.1));
    if (!single && org) parts.push(dxP(dxRun(org, { sc: true, sp: 30 }), { jc: 'center' }));
    if (parts.length && (ev.length || b.back.line.trim())) body.push(...parts);
  }
  return { fmt, style: b.style, base, cover, body: body.join(''), imgs };
}
// Classic's roster table (Mike, 2026-12-18): the sections side by side, headings left-aligned
// in bold small capitals with one rule under them (empty filler columns get none), names left
// with a hanging indent. The heading row repeats on each page Word carries the table onto.
function dxRosterTable(band, per, W, base, before) {
  const tw = Math.round(W / per * DX_TW);
  const cells = Array.from({ length: per }, (_, i) => band[i] || null);
  const ind = Math.round(0.11 * DX_TW);
  const tc = (inner, rule) => `<w:tc><w:tcPr><w:tcW w:w="${tw}" w:type="dxa"/>${rule ? '<w:tcBorders><w:bottom w:val="single" w:sz="4" w:space="0" w:color="999999"/></w:tcBorders>' : ''}</w:tcPr>${inner}</w:tc>`;
  const hp = t => `<w:p><w:pPr><w:keepNext/><w:spacing w:before="${Math.round(before * 20)}" w:after="20"/></w:pPr>${t ? dxRun(t, { b: true, sc: true, sp: 16 }) : ''}</w:p>`;
  const np = (t, top) => `<w:p><w:pPr><w:keepLines/><w:spacing w:before="${top ? 40 : 0}" w:after="0"/><w:ind w:left="${ind}" w:hanging="${ind}"/></w:pPr>${t ? dxRun(t, { sz: base * 0.93 }) : ''}</w:p>`;
  // One row of names, each column's names stacked in its cell (a long name that wraps moves
  // only its own column); the row may break across pages
  const rows = [`<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${cells.map(r => tc(hp(r ? r.head : ''), !!r)).join('')}</w:tr>`,
    `<w:tr>${cells.map(r => tc(r && r.names.length ? r.names.map((x, k) => np(x, k === 0)).join('') : np('', true))).join('')}</w:tr>`];
  return `<w:tbl><w:tblPr><w:tblW w:w="${tw * per}" w:type="dxa"/>
    <w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>
    <w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${cells.map(() => `<w:gridCol w:w="${tw}"/>`).join('')}</w:tblGrid>
    ${rows.join('')}</w:tbl>${dxP('', { after: 0, before: 0 })}`;
}

function dxStyles(fmt, style, base) {
  const font = style === 'modern' ? 'Libre Franklin' : 'EB Garamond';
  const sz = v => Math.round(v * 2);
  const head = style === 'modern'
    ? `<w:pPr><w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="1" w:color="111111"/></w:pBdr><w:spacing w:before="320" w:after="120"/></w:pPr><w:rPr><w:b/><w:caps/><w:spacing w:val="20"/><w:sz w:val="${sz(base * 1.05)}"/></w:rPr>`
    : `<w:pPr><w:keepNext/><w:jc w:val="center"/>${style === 'formal' ? '<w:pBdr><w:top w:val="double" w:sz="6" w:space="1" w:color="222222"/><w:bottom w:val="double" w:sz="6" w:space="1" w:color="222222"/></w:pBdr>' : ''}<w:spacing w:before="320" w:after="140"/></w:pPr><w:rPr><w:b/><w:smallCaps/><w:spacing w:val="30"/><w:sz w:val="${sz(base * 1.32)}"/></w:rPr>`;
  const st = (id, name, ppr, rpr) => `<w:style w:type="paragraph" w:customStyle="1" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:qFormat/>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}</w:style>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}" w:eastAsia="${font}"/><w:sz w:val="${sz(base)}"/><w:szCs w:val="${sz(base)}"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:customStyle="1" w:styleId="MkHeading"><w:name w:val="Program Heading"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>${head}</w:style>
${st('MkTitle', 'Program Title', '<w:jc w:val="center"/><w:spacing w:before="0" w:after="60" w:line="240" w:lineRule="auto"/>', `<w:b/><w:sz w:val="${sz(base * (fmt.id === 'single' ? 2.2 : 2.7))}"/>`)}
${st('MkSubtitle', 'Program Subtitle', '<w:jc w:val="center"/><w:spacing w:after="60"/>', `<w:i/><w:sz w:val="${sz(base * 1.25)}"/>`)}
${st('MkChoir', 'Choir', '<w:keepNext/><w:jc w:val="center"/><w:spacing w:before="200" w:after="20"/>', `<w:b/>${style === 'modern' ? '<w:caps/>' : '<w:smallCaps/>'}<w:spacing w:val="20"/><w:sz w:val="${sz(base * 1.12)}"/>`)}
${st('MkSong', 'Song', '<w:keepNext/><w:spacing w:before="100" w:after="0"/>', '')}
${st('MkFeatured', 'Featured Performer', '<w:jc w:val="center"/><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>', `<w:sz w:val="${sz(base * 0.84)}"/>`)}
<w:style w:type="paragraph" w:customStyle="1" w:styleId="MkFooter"><w:name w:val="Program Page Number"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:color w:val="555555"/><w:sz w:val="${sz(base * 0.82)}"/></w:rPr></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;
}
function dxDocument(x) {
  const f = x.fmt;
  const pg = `<w:pgSz w:w="${Math.round(f.page[0] * DX_TW)}" w:h="${Math.round(f.page[1] * DX_TW)}"/><w:pgMar w:top="${Math.round(f.margin * DX_TW)}" w:right="${Math.round(f.margin * DX_TW)}" w:bottom="${Math.round(f.margin * DX_TW)}" w:left="${Math.round(f.margin * DX_TW)}" w:header="360" w:footer="${Math.round(f.margin * DX_TW / 2)}" w:gutter="0"/>`;
  const coverSect = x.cover ? `<w:p><w:pPr><w:sectPr>${pg}<w:vAlign w:val="center"/></w:sectPr></w:pPr></w:p>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
<w:body>${x.cover}${coverSect}${x.body || dxP('')}
<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter1"/>${pg}${x.cover ? '<w:pgNumType w:start="2"/>' : ''}</w:sectPr></w:body></w:document>`;
}
const DX_FOOTER = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:pStyle w:val="MkFooter"/></w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>2</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`;

async function bkWord() {
  if (!bk) return;
  if (!(await needSaved('Word file')) || !bk) return;
  const p = bkProg();
  if (!p) return;
  const x = dxBuild(p, bk.L && bk.L.fmt.id === bkOf(p).format ? bk.L.fit : null);
  const name = `${fileSafe(p.name)} - printed program.docx`;
  let r;
  try {
    r = await bridge.reports.saveDocx(docPath, progYear(p) || 'No school year', name, {
      document: dxDocument(x), styles: dxStyles(x.fmt, x.style, x.base), footer: DX_FOOTER,
      images: x.imgs.map(i => ({ rel: i.rel, w: i.w, h: i.h }))
    });
  } catch (err) { r = { error: cleanErr(err) }; }
  if (!r || r.error) { toast((r && r.error) || 'Could not save the Word file.', 'err'); return; }
  savedAsk(r, `A Word file to edit further${r.missing ? ` (${plural(r.missing, 'picture')} missing, left out)` : ''}. The fonts (${x.style === 'modern' ? 'Libre Franklin' : 'EB Garamond'}) are named, not included: install them, or Word uses another. ${x.fmt.booklet ? 'To print it as a booklet from Word: Layout ▸ Margins ▸ Custom ▸ Multiple pages: Book fold.' : ''}`);
}
