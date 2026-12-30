'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKostume: helpers with no page access
   - Names, escaping
   - Measurements: the same 22 boxes and fitting record as MiKast
     (roster-io.js), so nothing is lost going either way
   - Voice parts and billing words
   - School years ("2026–27") for Choir files
   - Reading a people list (CSV / pasted cells), guessing columns
   - Writing the people list as CSV
   app.js, setup.js and mikast.js call these. Loaded as a plain script;
   also require()-able in Node for tests.
   ════════════════════════════════════════════════════════════════════ */

// ── Small helpers ─────────────────────────────────────────────────────
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}
function fullName(p) { return [p.first, p.last].map(s => String(s || '').trim()).filter(Boolean).join(' '); }
function sortName(p) { return `${String(p.last || '').trim()} ${String(p.first || '').trim()}`.trim().toLowerCase(); }
function initials(p) {
  const f = Array.from(String(p.first || '').trim())[0] || '';
  const l = Array.from(String(p.last || '').trim())[0] || '';
  return (f + l).toLocaleUpperCase() || '?';
}
// A full path as a file:// URL for <img src> (Windows and Mac)
function fileUrl(p) {
  const s = String(p || '').replace(/\\/g, '/');
  if (!s) return '';
  const withRoot = /^[A-Za-z]:\//.test(s) ? '/' + s : s;
  return 'file://' + withRoot.split('/').map(seg => /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)).join('/');
}

// ── Measurements (MiKast's boxes, roster-io.js, 2026-10-20) ────────────
// meas = { key: 'text' } (free text, empty boxes left out). The unit
// (in / cm) is one setting per file and only labels the boxes: nothing
// typed is ever converted. kind: 'len' shows the unit, 'size' and 'text'
// don't, 'long' is a notes box.
const MEAS_GROUPS = ['Body', 'Arms & length', 'Sizes', 'Fitting'];
const MEAS_FIELDS = [
  { key: 'height',      group: 'Body', kind: 'len', label: 'Height',              short: 'Ht',     tip: 'Standing straight, shoes off: floor to the top of the head' },
  { key: 'head',        group: 'Body', kind: 'len', label: 'Head circumference',  short: 'Head',   tip: 'Around the head across the forehead, just above the eyebrows and ears (hats, wigs)' },
  { key: 'neck',        group: 'Body', kind: 'len', label: 'Neck circumference',  short: 'Neck',   tip: 'Around the base of the neck, one finger inside the tape' },
  { key: 'shoulder',    group: 'Body', kind: 'len', label: 'Shoulder width',      short: 'Shldr',  tip: 'Across the back, from one shoulder point to the other' },
  { key: 'chest',       group: 'Body', kind: 'len', label: 'Chest / Bust',        short: 'Chest',  tip: 'Around the fullest part of the chest or bust, under the arms, tape level all the way round' },
  { key: 'underbust',   group: 'Body', kind: 'len', label: 'Underbust',           short: 'U-bust', tip: 'Around the ribcage, just under the bust' },
  { key: 'waist',       group: 'Body', kind: 'len', label: 'Waist',               short: 'Waist',  tip: 'Around the natural waist: the narrowest part, just above the navel' },
  { key: 'hips',        group: 'Body', kind: 'len', label: 'Hips',                short: 'Hips',   tip: 'Around the fullest part of the hips and seat, feet together' },
  { key: 'armBack',     group: 'Arms & length', kind: 'len', label: 'Arm from mid-back', short: 'Arm CB', tip: 'From the centre of the back (the spine), over the shoulder and the slightly bent elbow, to the wrist bone' },
  { key: 'armShoulder', group: 'Arms & length', kind: 'len', label: 'Arm from shoulder', short: 'Arm Sh', tip: 'From the shoulder point, down the slightly bent arm, to the wrist bone' },
  { key: 'bicep',       group: 'Arms & length', kind: 'len', label: 'Bicep',             short: 'Bicep',  tip: 'Around the fullest part of the upper arm, arm relaxed' },
  { key: 'napeWaist',   group: 'Arms & length', kind: 'len', label: 'Nape to waist',     short: 'Nape-W', tip: 'From the bone at the base of the neck, straight down the spine, to the natural waist' },
  { key: 'torso',       group: 'Arms & length', kind: 'len', label: 'Torso over bust',   short: 'Torso',  tip: 'From the shoulder beside the neck, over the fullest point of the bust or chest, down to the natural waist' },
  { key: 'hollowHem',   group: 'Arms & length', kind: 'len', label: 'Hollow to hem',     short: 'H-Hem',  tip: 'From the hollow at the base of the throat, straight down to where the hem should fall (in show shoes)' },
  { key: 'inseam',      group: 'Arms & length', kind: 'len', label: 'Inseam',            short: 'Inseam', tip: 'From the crotch down the inside of the leg to the floor' },
  { key: 'outseam',     group: 'Arms & length', kind: 'len', label: 'Outseam',           short: 'Outsm',  tip: 'From the natural waist down the outside of the leg to the floor' },
  { key: 'shoe',        group: 'Sizes', kind: 'size', label: 'Shoe size',            short: 'Shoe',   tip: 'Say men\'s or women\'s, and width if it matters', ph: 'M 10½' },
  { key: 'dress',       group: 'Sizes', kind: 'size', label: 'Dress size',           short: 'Dress',  tip: 'Number size', ph: '8' },
  { key: 'blazer',      group: 'Sizes', kind: 'size', label: 'Men\'s blazer / coat', short: 'Coat',   tip: 'Chest size and length', ph: '40R' },
  { key: 'shirt',       group: 'Sizes', kind: 'size', label: 'Men\'s shirt',         short: 'Shirt',  tip: 'Neck / sleeve, or S M L', ph: '15½/34' },
  { key: 'pant',        group: 'Sizes', kind: 'size', label: 'Men\'s pant',          short: 'Pant',   tip: 'Waist x inseam', ph: '32 x 30' },
  { key: 'tshirt',      group: 'Sizes', kind: 'size', label: 'Adult T-shirt',        short: 'Tee',    tip: 'XS to 3XL', ph: 'M' },
  { key: 'measDate',    group: 'Fitting', kind: 'text', label: 'Measured on',  short: 'On',  tip: 'When these were taken' },
  { key: 'measBy',      group: 'Fitting', kind: 'text', label: 'Measured by',  short: 'By',  tip: 'Who took them' },
  { key: 'costumeNotes', group: 'Fitting', kind: 'long', label: 'Costume notes', short: 'Notes', tip: 'Fabric or latex allergies, quick changes, tattoos to cover, anything wardrobe should know' }
];
// The measurements proper (not the fitting record), for counts
const MEAS_SIZES = MEAS_FIELDS.filter(f => f.kind === 'len' || f.kind === 'size');
function measField(key) { return MEAS_FIELDS.find(f => f.key === key) || null; }
function measUnitLabel(u) { return u === 'cm' ? 'cm' : 'in'; }
function measHeading(f, unit) { return f.kind === 'len' ? `${f.label} (${measUnitLabel(unit)})` : f.label; }

// Kept as given: strings trimmed, empties dropped, keys MiKostume doesn't
// know left alone (a later MiKast may have added them)
function normalizeMeas(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of Object.keys(raw)) {
    const v = raw[k];
    if (typeof v !== 'string' && typeof v !== 'number') continue;
    const s = String(v).trim();
    if (s) out[k] = s;
  }
  return out;
}
function measCount(meas) { const m = meas || {}; return MEAS_SIZES.filter(f => m[f.key]).length; }
// The keys whose values differ (either side may lack a key)
function measDiff(a, b) {
  a = a || {}; b = b || {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter(k => String(a[k] || '') !== String(b[k] || ''));
}
function measSame(a, b) { return measDiff(a, b).length === 0; }

// ── Voice parts (Choir and Show Choir) ────────────────────────────────
// Kept as typed (MiKast's Section comes in as it is). The preset is for
// suggestions and for sorting: S1, S2, A1, A2, T1, T2, B1, B2 (B1 = Baritone).
const PART_PRESET = ['S1', 'S2', 'A1', 'A2', 'T1', 'T2', 'B1', 'B2'];
// "Soprano 1" / "Sop. 2" / "1st Tenor" / "Baritone" / "Alto" → a preset name, or '' (same as MiStage)
function partAlias(text) {
  const t = String(text || '').trim().toLowerCase().replace(/[.\-_]/g, ' ').replace(/\s+/g, ' ');
  if (!t) return '';
  if (/^(s|a|t|b)\s?[12]$/.test(t)) return t.replace(' ', '').toUpperCase();
  const num = /\b(2|ii|2nd|second)\b/.test(t) ? '2' : '1';
  if (/\bbari(tone)?\b/.test(t)) return 'B1';
  if (/\bsop(rano)?\b/.test(t)) return 'S' + num;
  if (/\balt(o)?\b/.test(t)) return 'A' + num;
  if (/\bten(or)?\b/.test(t)) return 'T' + num;
  if (/\bbass\b/.test(t)) return 'B' + num;
  return '';
}
// Sort position of a part: the preset order first (by alias), then the rest by name, then none
function partRank(text) {
  const t = String(text || '').trim();
  if (!t) return 9999;
  const i = PART_PRESET.indexOf(partAlias(t));
  return i >= 0 ? i : 100;
}

// ── Billing (Play / Musical; MiKast's field, 2026-10-25) ──────────────
const BILLINGS = [{ id: 'principal', label: 'Principal' }, { id: 'supporting', label: 'Supporting' }, { id: 'chorus', label: 'Chorus' }];
function normBilling(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return '';
  if (/^(principal|lead|leading|star)/.test(s)) return 'principal';
  if (/^(supporting|support|featured|feature)/.test(s)) return 'supporting';
  if (/^(chorus|ensemble|ens)/.test(s)) return 'chorus';
  return '';
}
function billingLabel(id) { const b = BILLINGS.find(x => x.id === id); return b ? b.label : ''; }
function billingRank(id) { const i = BILLINGS.findIndex(b => b.id === id); return i < 0 ? 9 : i; }

// ── School years (Choir files, Decision 11) ───────────────────────────
// A school year starts in July: November 2026 is "2026–27".
function schoolYear(d) {
  d = d instanceof Date && !isNaN(d) ? d : new Date();
  const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}–${String((y + 1) % 100).padStart(2, '0')}`;
}
// "2026–27" / "2026-2027" / "2026" → the next one, keeping the style; '' when there's no year in it
const YEAR_RE = /(\d{4})(?:(\s*[–\-\/]\s*)(\d{4}|\d{2})(?!\d))?/;
function nextYearText(text) {
  const s = String(text || '');
  const m = YEAR_RE.exec(s);
  if (!m) return '';
  const y = +m[1] + 1;
  let rep = String(y);
  if (m[3]) rep += m[2] + (m[3].length === 4 ? String(y + 1) : String((y + 1) % 100).padStart(2, '0'));
  return s.slice(0, m.index) + rep + s.slice(m.index + m[0].length);
}

// ── Reading a people list ─────────────────────────────────────────────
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

// The fields a column can be matched to. kinds: which file kinds show it.
const IMPORT_FIELDS = [
  { key: 'first',    label: 'First name' },
  { key: 'last',     label: 'Last name' },
  { key: 'full',     label: 'Full name', hint: 'split into first and last' },
  { key: 'part',     label: 'Voice part', hint: 'S1, Soprano 1, Tenor 2…', kinds: ['choir', 'showchoir'] },
  { key: 'ensemble', label: 'Ensemble', hint: 'Concert Choir, Chamber Singers… (several: separate with commas)', kinds: ['choir'] },
  { key: 'role',     label: 'Role / track', hint: 'Harold Hill, Beverley / Annette…', kinds: ['production'] },
  { key: 'billing',  label: 'Billing', hint: 'Principal, Supporting, Chorus (or Lead, Featured, Ensemble)', kinds: ['production'] },
  { key: 'pronouns', label: 'Pronouns' },
  { key: 'notes',    label: 'Notes' }
];
function importFields(kind) { return IMPORT_FIELDS.filter(f => !f.kinds || f.kinds.includes(kind)); }

function guessField(heading) {
  const h = String(heading || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!h) return '';
  if (/^(first|first name|given|given name|firstname|fname)$/.test(h)) return 'first';
  if (/^(last|last name|surname|family name|lastname|lname)$/.test(h)) return 'last';
  if (/^(name|full name|student|student name|singer|member|performer|cast member|person)$/.test(h)) return 'full';
  if (/pronoun/.test(h)) return 'pronouns';
  if (/(role|character|track)/.test(h)) return 'role';
  if (/billing/.test(h)) return 'billing';
  if (/(ensemble|choir|class|group)/.test(h)) return 'ensemble';
  if (/(voice|part|section)/.test(h)) return 'part';
  if (/(note|comment)/.test(h)) return 'notes';
  return '';
}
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
// "Concert Choir, Chamber Singers; Women's Choir" → ['Concert Choir', 'Chamber Singers', "Women's Choir"]
function splitList(s) { return String(s || '').split(/[,;|]/).map(x => x.trim()).filter(Boolean); }

// ── Writing the people list as CSV ────────────────────────────────────
function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
// cols: [{ head, get(person) }], then every measurement
function peopleCsv(people, cols, unit) {
  const head = [...cols.map(c => c.head), ...MEAS_FIELDS.map(f => measHeading(f, unit))];
  const lines = [head.map(csvCell).join(',')];
  for (const p of people) {
    const m = p.meas || {};
    lines.push([...cols.map(c => c.get(p)), ...MEAS_FIELDS.map(f => m[f.key] || '')].map(csvCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { esc, fullName, sortName, initials, fileUrl,
    MEAS_GROUPS, MEAS_FIELDS, MEAS_SIZES, measField, measUnitLabel, measHeading, normalizeMeas, measCount, measDiff, measSame,
    PART_PRESET, partAlias, partRank, BILLINGS, normBilling, billingLabel, billingRank,
    schoolYear, nextYearText, parseDelimited, IMPORT_FIELDS, importFields, guessField, looksLikeHeader, splitFullName, splitList,
    csvCell, peopleCsv };
}
