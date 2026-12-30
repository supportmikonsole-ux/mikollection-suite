'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: helpers with no page access
   - Voice parts: the preset list and colors, label text color
   - Circle labels: initials, with the shared-initials rule (Mike, 2026-10-23)
   - Reading a member list (CSV / pasted cells), guessing columns
   - Writing the member list as CSV
   app.js and setups.js call these. Loaded as a plain script; also
   require()-able in Node for tests.
   ════════════════════════════════════════════════════════════════════ */

// ── Small helpers ─────────────────────────────────────────────────────
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}
function fullName(m) { return [m.first, m.last].map(s => String(s || '').trim()).filter(Boolean).join(' '); }
function sortName(m) { return `${String(m.last || '').trim()} ${String(m.first || '').trim()}`.trim().toLowerCase(); }

// ── Voice parts ───────────────────────────────────────────────────────
// Preset S1–B2 (Mike, 2026-10-23: B1 is Baritone, no extra part needed).
// Editable per Ensemble in the Voice Parts window.
const PART_PRESET = [
  { name: 'S1', color: '#d93a3f' },
  { name: 'S2', color: '#f2959a' },
  { name: 'A1', color: '#e39a1a' },
  { name: 'A2', color: '#f6d46b' },
  { name: 'T1', color: '#2f9e5b' },
  { name: 'T2', color: '#93d3a2' },
  { name: 'B1', color: '#2f6fd0' },
  { name: 'B2', color: '#8db6f2' }
];
// Colors offered for a new part (cycled)
const PART_EXTRA_COLORS = ['#8a4fc8', '#c48ae8', '#1f9fb0', '#8adbe3', '#b0603a', '#e0a882', '#5c6470', '#a8b0bc'];
const NO_PART_COLOR = '#c9c9c9';

function normHex(c) {
  const s = String(c || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return ('#' + s.slice(1).split('').map(x => x + x).join('')).toLowerCase();
  return '';
}

// Black or white text, whichever reads better on the color (WCAG contrast)
function relLum(hex) {
  const h = normHex(hex) || NO_PART_COLOR;
  const ch = i => {
    const v = parseInt(h.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(0) + 0.7152 * ch(1) + 0.0722 * ch(2);
}
function labelInk(hex) {
  const L = relLum(hex);
  const onWhite = 1.05 / (L + 0.05);          // contrast of white text
  const onBlack = (L + 0.05) / 0.05;          // contrast of black text
  return onBlack >= onWhite ? '#111111' : '#ffffff';
}

// "Soprano 1" / "Sop. 2" / "1st Tenor" / "Baritone" / "Alto" → a preset name, or '' when it isn't one
function partAlias(text) {
  const t = String(text || '').trim().toLowerCase().replace(/[.\-_]/g, ' ').replace(/\s+/g, ' ');
  if (!t) return '';
  if (/^(s|a|t|b)\s?[12]$/.test(t)) return t.replace(' ', '').toUpperCase();
  // No number: the first of that part (Mike, 2026-10-23: Soprano = S1, Alto = A1…)
  const num = /\b(2|ii|2nd|second)\b/.test(t) ? '2' : '1';
  if (/\bbari(tone)?\b/.test(t)) return 'B1';
  if (/\bsop(rano)?\b/.test(t)) return 'S' + num;
  if (/\balt(o)?\b/.test(t)) return 'A' + num;
  if (/\bten(or)?\b/.test(t)) return 'T' + num;
  if (/\bbass\b/.test(t)) return 'B' + num;
  return '';
}

// ── Circle labels (Mike, 2026-10-23) ──────────────────────────────────
// - Normally first initial + last initial: "JQ".
// - People who share those initials ALL get 3 letters (none keeps "JQ"):
//   first initial + 2nd letter of the first name + last initial: "JaQ", "JoQ".
// - Where that still can't separate them (same first-name start, e.g. two
//   "Jo…" Quinns, or identical first names), last-name letters are used:
//   first initial + last initial + 2nd letter of the last name: "JQu", "JQi".
// - Still no difference ("John Quinn" / "Joe Quinn", or the same name twice):
//   both are flagged and the director types a label (Mike, 2026-10-23:
//   no labels longer than three letters made automatically).
// - Never numbers.
// A member's typed label (m.label) is always used as typed.
function letters(s) { return Array.from(String(s || '')).filter(ch => /\p{L}/u.test(ch)); }
function up1(ch) { return ch ? ch.toLocaleUpperCase() : ''; }
function lo1(ch) { return ch ? ch.toLocaleLowerCase() : ''; }

function baseInitials(m) {
  const f = letters(m.first), l = letters(m.last);
  return (up1(f[0]) + up1(l[0])) || '?';
}

// members: [{id, first, last, label}] → { labels: {id: text}, needsLabel: Set(id), clash: Set(id) }
// needsLabel: same name as someone else, no automatic label can tell them apart.
// clash: a typed label that is the same as another member's label.
function computeLabels(members) {
  const labels = {}, needsLabel = new Set(), clash = new Set();
  members.forEach(m => { if (String(m.label || '').trim()) labels[m.id] = String(m.label).trim(); });

  // Grouped by initials over everyone, so a typed label on one of two
  // Ann Lees still leaves the other with three letters ("AnL"), not "AL"
  const byBase = new Map();
  members.forEach(m => {
    const b = baseInitials(m);
    if (!byBase.has(b)) byBase.set(b, []);
    byBase.get(b).push(m);
  });
  for (const [base, all] of byBase) {
    const group = all.filter(m => !String(m.label || '').trim());
    if (!group.length) continue;
    if (all.length === 1) { labels[group[0].id] = base; continue; }
    // Everyone in the group gets three letters
    const optA = m => { const f = letters(m.first), l = letters(m.last); return f.length > 1 ? up1(f[0]) + lo1(f[1]) + up1(l[0]) : ''; };
    const optB = m => { const f = letters(m.first), l = letters(m.last); return l.length > 1 ? up1(f[0]) + up1(l[0]) + lo1(l[1]) : ''; };
    const count = (list, fn) => { const c = new Map(); list.forEach(m => { const v = fn(m); if (v) c.set(v, (c.get(v) || 0) + 1); }); return c; };
    const taken = new Set(all.filter(m => String(m.label || '').trim()).map(m => String(m.label).trim()));
    // Pass 1: JaQ
    const cA = count(group, optA);
    let pending = [];
    group.forEach(m => {
      const a = optA(m);
      if (a && cA.get(a) === 1 && !taken.has(a)) { labels[m.id] = a; taken.add(a); } else pending.push(m);
    });
    // Pass 2: JQu
    const cB = count(pending, optB);
    let rest = [];
    pending.forEach(m => {
      const b = optB(m);
      if (b && cB.get(b) === 1 && !taken.has(b)) { labels[m.id] = b; taken.add(b); } else rest.push(m);
    });
    // Three letters can't separate them: the director types a label
    rest.forEach(m => { labels[m.id] = optA(m) || optB(m) || base; needsLabel.add(m.id); });
  }
  // Typed labels that match another label
  const seen = new Map();
  members.forEach(m => {
    const k = String(labels[m.id] || '').toLowerCase();
    if (!seen.has(k)) seen.set(k, []);
    seen.get(k).push(m.id);
  });
  for (const ids of seen.values()) {
    if (ids.length < 2) continue;
    ids.forEach(id => { if (!needsLabel.has(id)) clash.add(id); });
  }
  return { labels, needsLabel, clash };
}

// ── Reading a member list ─────────────────────────────────────────────
// Comma, semicolon or tab separated; quoted fields may hold the separator,
// line breaks and doubled quotes. (Same reader as MiKast's roster-io.js.)
function parseDelimited(text) {
  text = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const firstLine = (text.split('\n').find(l => l.trim()) || '');
  const count = ch => firstLine.split(ch).length - 1;
  const sep = count('\t') > 0 ? '\t' : (count(';') > count(',') ? ';' : ',');

  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += ch;
    } else if (ch === '"' && field === '') {
      inQ = true;
    } else if (ch === sep) {
      row.push(field); field = '';
    } else if (ch === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.map(r => r.map(c => c.trim())).filter(r => r.some(c => c !== ''));
}

const IMPORT_FIELDS = [
  { key: 'first', label: 'First name' },
  { key: 'last',  label: 'Last name' },
  { key: 'full',  label: 'Full name', hint: 'split into first and last' },
  { key: 'role',  label: 'Role / track', hint: 'Harold Hill, Beverley / Annette… (Dramatic files)' },
  { key: 'part',  label: 'Voice part', hint: 'S1, Soprano 1, Tenor 2…' },
  { key: 'notes', label: 'Notes' }
];

function guessField(heading) {
  const h = String(heading || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!h) return '';
  if (/^(first|first name|given|given name|firstname|fname)$/.test(h)) return 'first';
  if (/^(last|last name|surname|family name|lastname|lname)$/.test(h)) return 'last';
  if (/^(name|full name|student|student name|singer|member|performer|cast member)$/.test(h)) return 'full';
  if (/(role|character|track)/.test(h)) return 'role';
  if (/(voice|part|section|billing)/.test(h)) return 'part';
  if (/(note|comment)/.test(h)) return 'notes';
  return '';
}
// ── Role labels (Dramatic files, Phase 10; Mike, 2026-10-25) ───────────
// - A label typed by hand wins; a member with no role gets their own initials (the rules above).
// - Two or more names in one track, split by "/": each name's first letter with the slash:
//   "Beverley / Annette" → "B/A", "Kevin T. / Garth" → "K/G".
// - One name of several words: their first letters, small words skipped, at most 3: "Harold Hill" → "HH".
// - One word: two letters, "Oz", "Cl". Roles that would share a label all get one letter more
//   ("Bonnie" / "Bob" → "Bon" / "Bob"; several words: "HaH" / "HeH").
// - The same role on several people ("Standby", "Townsperson"): the role's letter and a number,
//   in last-name order: S1, S2, S3 (Mike, 2026-10-25: numbers here, unlike Choir).
// - Still the same after that: flagged, the director types a label.
const ROLE_SMALL = new Set(['of', 'the', 'a', 'an', 'and', 'to', 'in', 'on', 'at', 'for', 'de', 'la', 'le', 'von', 'van', 'du']);
function roleText(m) { return String((m && m.role) || '').trim().replace(/\s+/g, ' '); }
function roleParts(role) { return String(role || '').split('/').map(x => x.trim()).filter(x => letters(x).length); }
function roleKey(role) { return roleParts(role).map(p => p.toLowerCase()).join(' / '); }
function roleWords(part) {
  const all = String(part || '').split(/\s+/).map(letters).filter(l => l.length);
  const sig = all.filter(l => !ROLE_SMALL.has(l.join('').toLowerCase()));
  return sig.length ? sig : all;
}
// level 1: the shortest (for numbering), 2: the usual label, 3: one letter more
function roleLabel(role, level) {
  const parts = roleParts(role);
  if (!parts.length) return '';
  if (parts.length > 1) return parts.map(p => up1((roleWords(p)[0] || [])[0])).join('/');
  const w = roleWords(parts[0]);
  if (w.length > 1) {
    const ini = w.slice(0, 3).map(l => up1(l[0]));
    if (level >= 3 && w[0].length > 1) return up1(w[0][0]) + lo1(w[0][1]) + ini.slice(1, 3).join('');
    return ini.join('');
  }
  const l = w[0];
  if (level <= 1) return up1(l[0]);
  return up1(l[0]) + l.slice(1, level >= 3 ? 3 : 2).map(lo1).join('');
}
// members → the same shape as computeLabels
function computeRoleLabels(members) {
  const typed = m => String(m.label || '').trim();
  const noRole = members.filter(m => !roleText(m));
  const base = computeLabels(noRole);                       // their own initials (typed labels included)
  const labels = Object.assign({}, base.labels), needsLabel = new Set(base.needsLabel), clash = new Set();
  const withRole = members.filter(m => roleText(m));
  withRole.forEach(m => { if (typed(m)) labels[m.id] = typed(m); });
  const auto = withRole.filter(m => !typed(m));
  const byRole = new Map();
  auto.forEach(m => { const k = roleKey(roleText(m)); if (!byRole.has(k)) byRole.set(k, []); byRole.get(k).push(m); });
  const single = [];
  for (const list of byRole.values()) {
    if (list.length === 1) { single.push(list[0]); continue; }
    list.slice().sort((a, b) => sortName(a).localeCompare(sortName(b)) || String(a.added || '').localeCompare(String(b.added || '')))
      .forEach((m, i) => { labels[m.id] = roleLabel(roleText(m), 1) + (i + 1); });
  }
  // Labels already given (own initials, typed, numbered) that a role label mustn't repeat
  const taken = () => { const t = new Map(); Object.entries(labels).forEach(([id, v]) => { if (!single.some(m => m.id === id)) t.set(v.toLowerCase(), id); }); return t; };
  const tk = taken();
  const pick = level => {
    const c = new Map();
    single.forEach(m => { const v = roleLabel(roleText(m), level).toLowerCase(); c.set(v, (c.get(v) || 0) + 1); });
    return m => { const v = roleLabel(roleText(m), level); return c.get(v.toLowerCase()) === 1 && !tk.has(v.toLowerCase()) ? v : ''; };
  };
  const at2 = pick(2), at3 = pick(3);
  const c2 = new Map();
  single.forEach(m => { const v = roleLabel(roleText(m), 2).toLowerCase(); c2.set(v, (c2.get(v) || 0) + 1); });
  single.forEach(m => {
    const shared = c2.get(roleLabel(roleText(m), 2).toLowerCase()) > 1;
    const v = !shared && at2(m) ? at2(m) : at3(m);
    if (v) labels[m.id] = v;
    else { labels[m.id] = roleLabel(roleText(m), 3) || roleLabel(roleText(m), 2) || '?'; needsLabel.add(m.id); }
  });
  // Any label that is the same as another's
  const seen = new Map();
  members.forEach(m => { const k = String(labels[m.id] || '').toLowerCase(); if (!seen.has(k)) seen.set(k, []); seen.get(k).push(m.id); });
  for (const ids of seen.values()) if (ids.length > 1) ids.forEach(id => { if (!needsLabel.has(id)) clash.add(id); });
  return { labels, needsLabel, clash };
}
// Choir and Show Choir: initials; Dramatic: roles
function computeAllLabels(members, kind) { return kind === 'dramatic' ? computeRoleLabels(members) : computeLabels(members); }

function looksLikeHeader(row) {
  if (!row || !row.length) return false;
  if (row.some(c => /@/.test(c) || /\d{3}.?\d{3}.?\d{4}/.test(c))) return false;
  return row.some(c => guessField(c));
}
// "Jane Quinn" → Jane / Quinn; "Quinn, Jane" → Jane / Quinn; "Mary Ann Smith" → Mary Ann / Smith
function splitFullName(s) {
  s = String(s || '').trim().replace(/\s+/g, ' ');
  if (!s) return { first: '', last: '' };
  const comma = s.indexOf(',');
  if (comma > 0) return { first: s.slice(comma + 1).trim(), last: s.slice(0, comma).trim() };
  const i = s.lastIndexOf(' ');
  return i < 0 ? { first: s, last: '' } : { first: s.slice(0, i), last: s.slice(i + 1) };
}

// ── Writing the member list as CSV ────────────────────────────────────
function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
// dramatic: a Role / track column, and the part column is Billing (Phase 10)
function membersCsv(members, partName, labelOf, ageName, dramatic) {
  const lines = [['First name', 'Last name', ...(dramatic ? ['Role / track', 'Billing'] : ['Voice part']), 'Icon size', 'Label', 'Notes', 'Active', 'From'].map(csvCell).join(',')];
  members.forEach(m => lines.push([m.first, m.last, ...(dramatic ? [m.role || ''] : []), partName(m.part), ageName(m), labelOf(m), m.notes, m.active ? 'yes' : 'no',
    m.source === 'mikast' ? 'MiKast' : 'Typed'].map(csvCell).join(',')));
  return lines.join('\r\n') + '\r\n';
}

// ── Height (Phase 14: Height Order) ───────────────────────────────────
// A height typed on the member card, or MiKast's free-text Height box, in inches (null when it
// can't be read). Reads 5′6″, 5'6", 5' 6, 5 ft 6 in, 5ft6, 66, 66", 66 in, 64 1/2, 64½, 167 cm,
// 1.67 m. A plain number is inches (cm when MiKast's unit is cm); 3 to 7.99 is feet (5.5 = 5′6″).
// Anything outside 2′ to 8′ isn't a height.
function parseHeight(text, unit) {
  let t = String(text == null ? '' : text).trim().toLowerCase();
  if (!t) return null;
  t = t.replace(/½/g, '.5').replace(/¼/g, '.25').replace(/¾/g, '.75')
    .replace(/[′’‘`´]/g, "'").replace(/[″“”]/g, '"').replace(/''/g, '"')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d+)\s+(\d)\s*\/\s*(\d)/g, (_, a, n, d) => String(+a + (+d ? +n / +d : 0)))
    .replace(/\s+/g, ' ');
  const ok = v => isFinite(v) && v >= 24 && v <= 96 ? Math.round(v * 4) / 4 : null;
  let m;
  if ((m = t.match(/^(\d+(?:\.\d+)?) ?(?:cm|centimet(?:er|re)s?)$/))) return ok(+m[1] / 2.54);
  if ((m = t.match(/^(\d(?:\.\d+)?) ?(?:m|met(?:er|re)s?)$/))) return ok(+m[1] * 100 / 2.54);
  if ((m = t.match(/^(\d) ?(?:'|ft\.?|feet|foot) ?-? ?(?:(\d{1,2}(?:\.\d+)?) ?(?:"|in\.?|inch(?:es)?)?)?$/))) {
    const inch = m[2] ? +m[2] : 0;
    return inch < 12 ? ok(+m[1] * 12 + inch) : null;
  }
  if ((m = t.match(/^(\d+(?:\.\d+)?) ?(?:"|in\.?|inch(?:es)?)$/))) return ok(+m[1]);
  if ((m = t.match(/^(\d+(?:\.\d+)?)$/))) {
    const v = +m[1];
    if (unit === 'cm') return v >= 60 && v <= 250 ? ok(v / 2.54) : null;
    if (v >= 3 && v < 8) return ok(v * 12);
    return ok(v);
  }
  return null;
}
// 66 → 5′ 6″, 64.5 → 5′ 4½″
function fmtHeight(inches) {
  if (!isFinite(inches) || inches <= 0) return '';
  const t = Math.round(inches * 2) / 2, ft = Math.floor(t / 12), i = t - ft * 12;
  return `${ft}′ ${Math.floor(i)}${i % 1 ? '½' : ''}″`;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { esc, fullName, sortName, PART_PRESET, PART_EXTRA_COLORS, NO_PART_COLOR, normHex, relLum, labelInk, partAlias,
    letters, baseInitials, computeLabels, computeRoleLabels, computeAllLabels, roleLabel, parseDelimited, IMPORT_FIELDS, guessField, looksLikeHeader, splitFullName, csvCell, membersCsv,
    parseHeight, fmtHeight };
}
