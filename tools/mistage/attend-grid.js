'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKollection: the attendance grid (Mike, 2026-12-01)
   Shared by MiKast and MiStage: keep the copies identical.

   A printable roll book: names down the left, one column per call across
   the top, landscape, Letter or Legal.
     ✓  present          T  tardy (late)        X  excused absence
     blank  absent       shaded  not called for that call
   A call still to come has its column heading in gray italics, so its
   blank cells aren't read as absences.

   Each app gathers its own people, calls and statuses and calls
   attendGridHtml(opts); this file only lays them out. It returns a whole
   HTML document for the app's Print / Save PDF (landscape, printBackground).

   opts = {
     title:   'Concert Choir · Attendance',
     sub:     'Sopranos · Sep 1 to Dec 1',          (optional)
     printed: 'Dec 1, 2026, 7:40 PM',
     paper:   'Letter' | 'Legal',
     cols:    [{ key, date:'YYYY-MM-DD', time:'15:30'|'' , future:bool, title?:'Rehearsal 3:30 PM' }]
              oldest first; time is shown when the day has more than one call
     sections:[{ name:'' | 'S1', rows:[{ name:'Quinn, Jane', cells:{ [key]: code } }] }]
              code: 'in' | 'late' | 'exc' | 'abs' | 'off' (not called) | 'offin' (signed in, not called) | 'todo' (to come)
              a key with no code counts as 'off'
     footnote:'3 typed-in members are left out.'      (optional)
   }
   Totals at the right (on the last page of columns): ✓, T, X and Abs., over
   the calls each person was called for. The last row counts who was there
   (✓ + T) for each call.
   ════════════════════════════════════════════════════════════════════ */

(function (root) {
  const COLS_PER_PAGE = { Letter: 22, Legal: 30 };
  const MARK = { in: '✓', late: 'T', exc: 'X', abs: '', off: '', offin: '✓', todo: '' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  }
  function dayLabel(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}`;
  }
  function timeLabel(hm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hm || '');
    if (!m) return '';
    const h = Number(m[1]);
    return `${h % 12 || 12}:${m[2]}${h < 12 ? 'a' : 'p'}`;
  }

  function attendGridHtml(opts) {
    const o = opts || {};
    const paper = o.paper === 'Legal' ? 'Legal' : 'Letter';
    const cols = Array.isArray(o.cols) ? o.cols : [];
    const sections = (Array.isArray(o.sections) ? o.sections : []).filter(s => s && Array.isArray(s.rows) && s.rows.length);
    const code = (row, col) => { const c = row.cells && row.cells[col.key]; return MARK[c] !== undefined ? c : 'off'; };

    // Days with more than one call show the start time under the date
    const perDay = {};
    cols.forEach(c => { perDay[c.date] = (perDay[c.date] || 0) + 1; });

    // Totals over every column (shown once, with the last page of columns)
    const totals = row => {
      const t = { in: 0, late: 0, exc: 0, abs: 0 };
      cols.forEach(c => { const k = code(row, c); if (t[k] !== undefined) t[k]++; });
      return t;
    };

    const per = COLS_PER_PAGE[paper];
    const chunks = [];
    for (let i = 0; i < cols.length; i += per) chunks.push(cols.slice(i, i + per));
    if (!chunks.length) chunks.push([]);

    const head = (chunk, last, k) => {
      const range = chunks.length > 1 ? ` · calls ${k * per + 1}–${k * per + chunk.length} of ${cols.length}` : '';
      return `<div class="hd"><div><h1>${esc(o.title || 'Attendance')}</h1>
        <div class="sub">${esc(o.sub || '')}${esc(range)}</div>${o.footnote ? `<div class="fn">${esc(o.footnote)}</div>` : ''}</div>
        <div class="pr">MiKollection · ${esc(o.printed || '')}</div></div>`;
    };

    const table = (chunk, last) => {
      const nTot = last ? 4 : 0;
      const ths = chunk.map(c => {
        const t = perDay[c.date] > 1 ? timeLabel(c.time) : '';
        return `<th class="d${c.future ? ' todo' : ''}"${c.title ? ` title="${esc(c.title)}"` : ''}><div class="v">${esc(dayLabel(c.date))}${t ? ' · ' + esc(t) : ''}${c.future ? ' · to come' : ''}</div></th>`;
      }).join('');
      const totTh = last ? '<th class="t">✓</th><th class="t">T</th><th class="t">X</th><th class="t">Abs.</th>' : '';
      const span = 1 + chunk.length + nTot;
      let body = '';
      sections.forEach(sec => {
        if (sec.name) body += `<tr class="grp"><td colspan="${span}">${esc(sec.name)}</td></tr>`;
        sec.rows.forEach(r => {
          const tds = chunk.map(c => {
            const k = code(r, c);
            return `<td class="c ${k}${c.future ? ' fut' : ''}">${MARK[k]}</td>`;
          }).join('');
          let tot = '';
          if (last) { const t = totals(r); tot = `<td class="t">${t.in}</td><td class="t">${t.late}</td><td class="t">${t.exc}</td><td class="t">${t.abs}</td>`; }
          body += `<tr><td class="n">${esc(r.name)}</td>${tds}${tot}</tr>`;
        });
      });
      // Who was there, per call
      const here = chunk.map(c => {
        if (c.future) return '<td class="c fut"></td>';
        let n = 0;
        sections.forEach(sec => sec.rows.forEach(r => { const k = code(r, c); if (k === 'in' || k === 'late') n++; }));
        return `<td class="c cnt">${n}</td>`;
      }).join('');
      body += `<tr class="foot"><td class="n">Present (✓ + T)</td>${here}${last ? '<td class="t" colspan="4"></td>' : ''}</tr>`;
      const colgroup = `<colgroup><col class="cn">${chunk.map(() => '<col>').join('')}${last ? '<col class="ct"><col class="ct"><col class="ct"><col class="ct">' : ''}</colgroup>`;
      return `<table>${colgroup}<thead><tr><th class="n">Name</th>${ths}${totTh}</tr></thead><tbody>${body}</tbody></table>`;
    };

    const pages = !cols.length
      ? head([], true, 0) + '<div class="none">No calls in these dates.</div>'
      : chunks.map((ch, k) => `<section class="chunk${k ? ' brk' : ''}">${head(ch, k === chunks.length - 1, k)}${table(ch, k === chunks.length - 1)}</section>`).join('');
    const none = !sections.length && cols.length ? '<div class="none">No one to list.</div>' : '';

    return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${esc(o.title || 'Attendance')}</title>
<style>
  @page {
    size: ${paper} landscape; margin: 0.4in 0.4in 0.5in;
    @bottom-left { content: "✓ present  ·  T tardy  ·  X excused  ·  blank = absent  ·  shaded = not called"; font: 8pt 'Segoe UI', Arial, sans-serif; color: #555; white-space: pre; }
    @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8pt 'Segoe UI', Arial, sans-serif; color: #555; }
  }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #111; font-size: 9pt; margin: 0; }
  .hd { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; margin-bottom: 6px; }
  h1 { font-size: 15pt; margin: 0; }
  .sub { font-size: 10pt; color: #444; margin-top: 1px; }
  .pr { font-size: 8pt; color: #666; white-space: nowrap; }
  .brk { break-before: page; page-break-before: always; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  col.cn { width: 2.1in; } col.ct { width: 0.36in; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  th { font-weight: 600; font-size: 7.5pt; color: #333; border: 1px solid #999; padding: 2px 1px; vertical-align: bottom; }
  th.n { text-align: left; padding: 3px 5px; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.5px; }
  th.d { height: 0.85in; }
  th.d .v { writing-mode: vertical-rl; transform: rotate(180deg); white-space: nowrap; margin: 0 auto; line-height: 1.1; }
  th.todo { color: #999; font-style: italic; font-weight: 400; }
  th.t { font-size: 8pt; background: #eee; }
  td { border: 1px solid #bbb; height: 0.2in; padding: 0 2px; }
  td.n { padding: 0 5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 9pt; }
  td.c { text-align: center; font-size: 10pt; font-weight: 700; }
  td.c.late { color: #7a5000; }
  td.c.exc { color: #1d4f91; }
  td.c.off, td.c.offin { background: #d6d6d6; }
  td.c.offin { color: #666; font-weight: 400; }
  td.c.fut { background: repeating-linear-gradient(135deg, transparent 0 3px, #f1f1f1 3px 5px); }
  td.c.off.fut { background: #d6d6d6; }
  td.t { text-align: center; font-size: 8.5pt; background: #f4f4f4; }
  tbody tr:nth-child(even) td.n { background: #f7f7f7; }
  tr.grp { break-after: avoid; page-break-after: avoid; }
  tr.foot { break-before: avoid; page-break-before: avoid; }
  tr.grp td { border-left: none; border-right: none; border-top: 1.5px solid #333; font-weight: 700; font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.6px; padding: 5px 5px 2px; height: auto; background: #fff; }
  tr.foot td { border-top: 1.5px solid #333; font-size: 8pt; color: #333; }
  tr.foot td.cnt { font-weight: 600; font-size: 8pt; }
  .none { font-size: 11pt; color: #555; margin-top: 0.3in; }
  .fn { font-size: 8pt; color: #555; margin-top: 1px; }
</style></head><body>${pages}${none}</body></html>`;
  }

  root.attendGridHtml = attendGridHtml;
  if (typeof module !== 'undefined' && module.exports) module.exports = { attendGridHtml, COLS_PER_PAGE };
})(typeof window !== 'undefined' ? window : globalThis);
