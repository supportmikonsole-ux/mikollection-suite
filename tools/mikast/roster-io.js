'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKast: roster in and out
   - Reading a CSV / tab-separated roster (a file, or cells pasted from
     Excel or Google Sheets), guessing which column is which
   - Writing the roster as CSV
   - The printable pages: roster (with headshots), contact sheet and
     sign-in numbers, as complete HTML documents for main.js to print or
     turn into a PDF
   Nothing here touches the page; app.js calls these.
   ════════════════════════════════════════════════════════════════════ */

// ── Small helpers ─────────────────────────────────────────────────────
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

// A local file path as a file:// URL (Windows drive letters kept as they are)
function fileUrl(p) {
  if (!p) return '';
  const fwd = String(p).replace(/\\/g, '/');
  const segs = fwd.split('/').map((s, i) => (i === 0 && /^[A-Za-z]:$/.test(s)) ? s : encodeURIComponent(s));
  return (fwd.startsWith('/') ? 'file://' : 'file:///') + segs.join('/');
}

// "Jane Q." from first "Jane", last "Quinn"
function autoDisplay(p) {
  const first = String(p.first || '').trim();
  const last = String(p.last || '').trim();
  if (first && last) return `${first} ${last.charAt(0).toUpperCase()}.`;
  return first || last;
}
function displayName(p) { return String(p.display || '').trim() || autoDisplay(p); }
function fullName(p) { return [p.first, p.last].map(s => String(s || '').trim()).filter(Boolean).join(' '); }
function sortName(p) { return `${String(p.last || '').trim()} ${String(p.first || '').trim()}`.trim().toLowerCase(); }
function initials(p) {
  const a = String(p.first || '').trim().charAt(0), b = String(p.last || '').trim().charAt(0);
  return (a + b).toUpperCase() || '?';
}

// Where a headshot sits in its frame: { x, y } in percent (object-position), 50/50 = centred.
// Set by dragging the photo on the person's card.
function shotPos(h) {
  const n = v => (typeof v === 'number' && isFinite(v)) ? Math.max(0, Math.min(100, v)) : 50;
  const pos = h && h.pos;
  return `${n(pos && pos.x)}% ${n(pos && pos.y)}%`;
}

// Phone numbers are kept as (xxx)xxx-xxxx however they were typed (Mike, 2026-10-19).
// 10 digits, or 11 starting with 1 (the 1 is dropped). Anything else (an extension,
// an international number, a partial number) is kept as typed, trimmed.
function formatPhone(s) {
  const raw = String(s == null ? '' : s).trim();
  let d = raw.replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  if (d.length !== 10 || /[a-z]/i.test(raw)) return raw;
  return `(${d.slice(0, 3)})${d.slice(3, 6)}-${d.slice(6)}`;
}

// A random 5-digit sign-in number not already in use (10000–99999)
function randomNumber(used) {
  const taken = used instanceof Set ? used : new Set(used || []);
  if (taken.size >= 89000) throw new Error('No sign-in numbers left.');
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const n = String(10000 + (buf[0] % 90000));
    if (!taken.has(n)) return n;
  }
}

// ── Sign-in numbers: Random or School (Mike, 2026-12-01) ─────────────
// Random: MiKast's own random 5-digit numbers (as before). School: numbers
// the school gives (a student ID), 4 to 10 digits, kept as text so leading
// zeros stay. A production with no setting is Random.
const NUM_MODES = {
  random: { min: 5, max: 5, missLimit: 15 },
  school: { min: 4, max: 10, missLimit: 8 }     // school IDs are easier to guess: fewer tries
};
function numMode(m) { return m === 'school' ? 'school' : 'random'; }
function numRule(m) { const k = numMode(m); return Object.assign({ mode: k }, NUM_MODES[k]); }
// Does this number fit the production's rule? (Random: exactly 5 digits, as MiKast has always read them)
function numberFits(n, m) {
  const r = numRule(m);
  return new RegExp(`^\\d{${r.min},${r.max}}$`).test(String(n == null ? '' : n));
}
// "4 to 10 digits" / "5 digits", for messages
function numLenText(m) { const r = numRule(m); return r.min === r.max ? `${r.min} digits` : `${r.min} to ${r.max} digits`; }

// ── Sign-in by name (Mike, 2026-12-05) ────────────────────────────────
// prod.numbers.by = 'name': people type their first name and the first
// letter of their last name (more letters are fine). Capitals, spaces,
// accents and punctuation don't matter: "Sarah J", "sarahj" and "SARAH J."
// are the same. The names are the first and last names on the card.
// Everyone keeps their sign-in number (prod.numbers.mode still applies to
// it), so going back to numbers hands out nothing new. When more than one
// person matches, the phone lists them and the person taps theirs.
const NAME_SIGNIN = { min: 2, max: 60, missLimit: 15 };
function nameCode(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}
// A name with a part in brackets or quotes, like Ariya (Jermon): the whole
// name, the name without that part (Ariya) and the part itself (Jermon) all work.
// The first of these is the name the card and the printout show.
const NAME_ASIDE = /[(\[{"“]([^)\]}"”]*)[)\]}"”]/g;     // not ' (O'Neil, D'Andre)
function nameForms(s) {
  const raw = String(s == null ? '' : s);
  const forms = [nameCode(raw.replace(NAME_ASIDE, ' ')), nameCode(raw)];
  for (const m of raw.matchAll(NAME_ASIDE)) forms.push(nameCode(m[1]));
  return [...new Set(forms.filter(Boolean))];
}
// The people (active ones only) a typed name matches: the whole first name,
// then the start of the last name (at least one letter). No last name: the
// first name alone; no first name: the last name alone.
function nameMatches(typed, people) {
  const t = nameCode(typed);
  if (t.length < NAME_SIGNIN.min) return [];
  return (people || []).filter(p => {
    if (!p || !p.active) return false;
    const fs = nameForms(p.first), ls = nameForms(p.last);
    if (!fs.length && !ls.length) return false;
    if (!fs.length || !ls.length) return (fs.length ? fs : ls).includes(t);
    return fs.some(f => t.length > f.length && t.startsWith(f) && ls.some(l => l.startsWith(t.slice(f.length))));
  });
}
// What a person types: "Sarah J", or "Sarah Jo" when another Sarah J is in the
// production. pick: true when no letters of the last name tell them apart
// (the same first and last name), so they choose from the list on the phone.
// k: how many letters of the last name they type (0: no last name).
function signNameOf(p, people) {
  // Shown without a part in brackets: Ariya (Jermon) Lambert types "Ariya L"
  const plain = v => String(v || '').replace(NAME_ASIDE, ' ').replace(/\s+/g, ' ').trim() || String(v || '').trim();
  const first = plain(p.first), last = plain(p.last);
  const f = nameForms(p.first)[0] || '', l = nameForms(p.last)[0] || '';
  if (!f && !l) return { text: '', pick: false, k: 0 };
  if (!f || !l) return { text: f ? first : last, pick: nameMatches(f || l, people).filter(o => o !== p).length > 0, k: 0 };
  const others = (people || []).filter(o => o !== p && o.active);
  for (let k = 1; k <= l.length; k++) {
    const code = f + l.slice(0, k);
    if (!nameMatches(code, others).length) return { text: `${first} ${l.charAt(0).toUpperCase()}${l.slice(1, k)}`, pick: false, k };
  }
  return { text: `${first} ${l.charAt(0).toUpperCase()}`, pick: true, k: 1 };
}

// ── Measurements (Mike, 2026-10-20) ───────────────────────────────────
// Everyone has them, whatever their role. Kept on the person as
// p.meas = { key: 'text' } (free text, empty boxes left out). The unit
// (in / cm) is one setting per production and only labels the boxes:
// nothing typed is ever converted. kind: 'len' shows the unit, 'size'
// and 'text' don't, 'long' is a notes box.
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
// The measurements proper (not the fitting record), for counts and the table
const MEAS_SIZES = MEAS_FIELDS.filter(f => f.kind === 'len' || f.kind === 'size');
function measField(key) { return MEAS_FIELDS.find(f => f.key === key) || null; }
function measUnitLabel(u) { return u === 'cm' ? 'cm' : 'in'; }
// "Chest / Bust (in)" for length fields, the plain label otherwise
function measHeading(f, unit) { return f.kind === 'len' ? `${f.label} (${measUnitLabel(unit)})` : f.label; }

// Kept as given: strings trimmed, empties dropped, keys MiKast doesn't
// know yet left alone (a later version may have added them)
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
function measCount(p) { const m = (p && p.meas) || {}; return MEAS_SIZES.filter(f => m[f.key]).length; }

// ── Reading a roster ──────────────────────────────────────────────────
// Comma, semicolon or tab separated; quoted fields may hold the separator,
// line breaks and doubled quotes. Returns an array of rows (arrays of strings).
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

// Billing (2026-10-25, for MiStage's blocking colors and the planned costume app): '' | principal | supporting | chorus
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

// MiKast's fields a column can be matched to
const IMPORT_FIELDS = [
  { key: 'first',   label: 'First name' },
  { key: 'last',    label: 'Last name' },
  { key: 'full',    label: 'Full name',   hint: 'split into first and last' },
  { key: 'display', label: 'Sign-in name' },
  { key: 'number',  label: 'Sign-in number', hint: 'School numbers (a student ID): 4 to 10 digits' },
  { key: 'pronouns', label: 'Pronouns' },
  { key: 'role',    label: 'Role / track' },
  { key: 'billing', label: 'Billing',     hint: 'Principal, Supporting or Chorus' },
  { key: 'section', label: 'Section' },
  { key: 'groups',  label: 'Groups',      hint: 'several: separate with , or ;' },
  { key: 'phone',   label: 'Phone' },
  { key: 'email',   label: 'Email' },
  { key: 'notes',   label: 'Notes' }
];
// Measurement columns (shown in their own fold in the Import window): key 'm.<field>'
const IMPORT_MEAS = MEAS_FIELDS.map(f => ({ key: 'm.' + f.key, label: f.label, hint: f.tip }));

// A measurement heading ('' = not one). Runs before the general guesses so
// "Costume notes" isn't Notes, "Dress size" isn't the e-mail "address", and
// "Preferred pronouns" isn't the sign-in name. A trailing unit is ignored.
function guessMeas(h) {
  h = h.replace(/\s*\b(in|ins|inch|inches|cm|cms|centimet(er|re)s?)$/, '').trim();
  if (/costume/.test(h)) return 'costumeNotes';
  if (/measured by|measurer/.test(h)) return 'measBy';
  if (/measured on|date measured|measure(ment)? date|measured$/.test(h)) return 'measDate';
  if (/under ?bust/.test(h)) return 'underbust';
  if (/torso/.test(h)) return 'torso';
  if (/hollow/.test(h)) return 'hollowHem';
  if (/nape|back length|back waist/.test(h)) return 'napeWaist';
  if (/\barm|sleeve/.test(h)) return /back|\bcb\b|cent(er|re)/.test(h) ? 'armBack' : 'armShoulder';
  if (/bicep/.test(h)) return 'bicep';
  if (/shoulder/.test(h)) return 'shoulder';
  if (/inseam|inside leg/.test(h)) return 'inseam';
  if (/outseam|outside leg/.test(h)) return 'outseam';
  if (/t ?shirt|\btee\b/.test(h)) return 'tshirt';
  if (/shirt/.test(h)) return 'shirt';
  if (/blazer|coat|jacket|suit/.test(h)) return 'blazer';
  if (/\b(pant|pants|trouser|trousers|slacks)\b/.test(h)) return 'pant';
  if (/\bdress\b/.test(h)) return 'dress';
  if (/shoe/.test(h)) return 'shoe';
  if (/chest|\bbust/.test(h)) return 'chest';
  if (/\bwaist/.test(h)) return 'waist';
  if (/\bhips?\b/.test(h)) return 'hips';
  if (/\bneck/.test(h)) return 'neck';
  if ((/\bhead\b/.test(h) && !/shot|photo/.test(h)) || /hat size/.test(h)) return 'head';
  if (/height|\btall\b/.test(h)) return 'height';
  return '';
}

// Which field a column heading most likely means ('' = none)
function guessField(heading) {
  const h = String(heading || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!h) return '';
  // Sign-in numbers first, so "Sign-in number" isn't taken for the Sign-in name (2026-12-01)
  if (/^(sign in (number|no|num)|signin (number|no|num)|student (id|number|no|num)( number| no)?|id|id (number|no|num)|school id( number)?)$/.test(h)) return 'number';
  if (/^(first|first name|given|given name|firstname|fname)$/.test(h)) return 'first';
  if (/^(last|last name|surname|family name|lastname|lname)$/.test(h)) return 'last';
  if (/^(name|full name|student|student name|cast member|member|performer)$/.test(h)) return 'full';
  if (/pronoun/.test(h)) return 'pronouns';
  const m = guessMeas(h);
  if (m) return 'm.' + m;
  if (/(sign in|display|nickname|preferred)/.test(h)) return 'display';
  if (/billing/.test(h)) return 'billing';
  if (/(role|character|part|track|position|job)/.test(h) && !/voice/.test(h)) return 'role';
  if (/(section|voice|voice part)/.test(h)) return 'section';
  if (/(group|team|crew|department|dept)/.test(h)) return 'groups';
  if (/(phone|cell|mobile|tel)/.test(h)) return 'phone';
  if (/(e ?mail)/.test(h)) return 'email';
  if (/(note|comment|allerg|medical)/.test(h)) return 'notes';
  return '';
}

// Does the first row look like column headings? (some cell matches a field name,
// and no cell looks like an email address or a phone number)
function looksLikeHeader(row) {
  if (!row || !row.length) return false;
  if (row.some(c => /@/.test(c) || /\d{3}.?\d{3}.?\d{4}/.test(c))) return false;
  return row.some(c => guessField(c));
}

// "Jane Quinn" -> Jane / Quinn; "Quinn, Jane" -> Jane / Quinn; "Mary Ann Smith" -> Mary Ann / Smith
function splitFullName(s) {
  s = String(s || '').trim().replace(/\s+/g, ' ');
  if (!s) return { first: '', last: '' };
  const comma = s.indexOf(',');
  if (comma > 0) return { first: s.slice(comma + 1).trim(), last: s.slice(0, comma).trim() };
  const i = s.lastIndexOf(' ');
  return i < 0 ? { first: s, last: '' } : { first: s.slice(0, i), last: s.slice(i + 1) };
}

// Group names from one cell
function splitGroups(s) {
  return String(s || '').split(/[;,/|]+/).map(x => x.trim()).filter(Boolean);
}

// ── Writing the roster as CSV ─────────────────────────────────────────
function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
// Measurement columns follow Active, headed with the production's unit
function rosterCsv(people, groupName, unit) {
  const head = ['First name', 'Last name', 'Pronouns', 'Sign-in name', 'Sign-in number', 'Role / track', 'Billing', 'Section', 'Groups', 'Phone', 'Email', 'Notes', 'Active',
    ...MEAS_FIELDS.map(f => measHeading(f, unit))];
  const lines = [head.map(csvCell).join(',')];
  for (const p of people) {
    const m = p.meas || {};
    lines.push([p.first, p.last, p.pronouns || '', displayName(p), p.number, p.role, billingLabel(p.billing), p.section,
      (p.groups || []).map(groupName).filter(Boolean).join('; '), p.phone, p.email, p.notes, p.active ? 'yes' : 'no',
      ...MEAS_FIELDS.map(f => m[f.key] || '')].map(csvCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

// ── Printable pages ───────────────────────────────────────────────────
// Letter, black on white, the same look as MiKallbook's reports.
// extraCss / landscape: the Measurements printouts
function printPage(title, sub, body, printed, extraCss, landscape) {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${esc(title)}</title>
<style>
  @page { size: Letter${landscape ? ' landscape' : ''}; margin: ${landscape ? '0.45in 0.45in' : '0.5in 0.6in'}; }
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #111; font-size: 10.5pt; margin: 0; }
  h1 { font-size: 18pt; margin: 0; }
  .sub { font-size: 11pt; color: #444; margin: 2px 0 12px; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.5px; color: #555; border-bottom: 1.5px solid #333; padding: 4px 6px; }
  td { padding: 5px 6px; border-bottom: 1px solid #ccc; vertical-align: middle; }
  tr { page-break-inside: avoid; }
  .shot { width: 0.66in; height: 0.88in; object-fit: cover; border-radius: 3px; display: block; border: 1px solid #bbb; }
  .noshot { width: 0.66in; height: 0.88in; border: 1px solid #ccc; border-radius: 3px; background: #f2f2f2;
            display: flex; align-items: center; justify-content: center; color: #999; font-weight: 700; font-size: 13pt; }
  .name { font-weight: 700; font-size: 11pt; }
  .small { font-size: 9pt; color: #555; }
  .num { font-family: Consolas, 'Courier New', monospace; font-size: 13pt; letter-spacing: 2px; font-weight: 700; }
  .inactive td { color: #888; }
  .private { margin-top: 10px; font-size: 9pt; color: #a00; }
  footer { margin-top: 14px; display: flex; justify-content: space-between; font-size: 8pt; color: #777; }
  .pron { font-weight: 400; font-size: 9pt; color: #555; }
${extraCss || ''}
</style></head><body>
<h1>${esc(title)}</h1><div class="sub">${esc(sub)}</div>
${body}
<footer><span>${esc(title)} · ${esc(sub)}</span><span>MiKast · ${esc(printed)}</span></footer>
</body></html>`;
}

// kind: 'roster' | 'contacts' | 'numbers' | 'measures'
// opts: { prodName, groupLabel, headshots, groupName(id), pronouns, unit, measLayout: 'table' | 'sheets',
//         signName(p): sign-in by name, the numbers printout lists what people type (2026-12-05) }
function reportHtml(kind, people, opts) {
  const printed = new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  if (kind === 'measures') return measuresHtml(people, opts, printed);
  const pronTh = opts.pronouns ? '<th>Pronouns</th>' : '';
  const pronTd = p => opts.pronouns ? `<td>${esc(p.pronouns || '')}</td>` : '';
  const who = opts.groupLabel || 'Everyone';
  const groupsOf = p => (p.groups || []).map(opts.groupName).filter(Boolean).join(', ');
  const rowCls = p => p.active ? '' : ' class="inactive"';
  const leftNote = p => p.active ? '' : ' <span class="small">(inactive)</span>';
  if (kind === 'contacts') {
    const rows = people.map(p => `<tr${rowCls(p)}><td><div class="name">${esc(fullName(p))}${leftNote(p)}</div><div class="small">${esc(p.role || '')}</div></td>
      ${pronTd(p)}<td>${esc(p.section || '')}</td><td>${esc(p.phone || '')}</td><td>${esc(p.email || '')}</td></tr>`).join('');
    return printPage(`${opts.prodName} · Contact Sheet`, `${who} · ${people.length} ${people.length === 1 ? 'person' : 'people'}`,
      `<table><thead><tr><th>Name</th>${pronTh}<th>Section</th><th>Phone</th><th>Email</th></tr></thead><tbody>${rows}</tbody></table>`, printed);
  }
  if (kind === 'numbers' && opts.signName) {
    // Sign-in by name (2026-12-05): what each person types; no numbers
    const rows = people.map(p => { const sn = opts.signName(p);
      return `<tr${rowCls(p)}><td><div class="name">${esc(fullName(p) || '(no name)')}${leftNote(p)}</div></td>
      <td><b style="font-size:13pt">${esc(sn.text || '(needs a name)')}</b>${sn.pick ? ' <span class="small">(picks from a list: same name)</span>' : ''}</td><td>${esc(p.section || '')}</td></tr>`; }).join('');
    return printPage(`${opts.prodName} · Sign-in Names`, `${who} · ${people.length} ${people.length === 1 ? 'person' : 'people'}`,
      `<table><thead><tr><th>Name</th><th>Types to sign in</th><th>Section</th></tr></thead><tbody>${rows}</tbody></table>
       <div class="small" style="margin-top:10px">First name, then the first letter of the last name (more letters where shown). Capitals, spaces and accents don’t matter.</div>`, printed);
  }
  if (kind === 'numbers') {
    const rows = people.map(p => `<tr${rowCls(p)}><td><div class="name">${esc(fullName(p))}${leftNote(p)}</div></td>
      <td>${esc(displayName(p))}</td><td>${esc(p.section || '')}</td><td class="num">${esc(p.number || '')}</td></tr>`).join('');
    return printPage(`${opts.prodName} · Sign-in Numbers`, `${who} · ${people.length} ${people.length === 1 ? 'person' : 'people'}`,
      `<table><thead><tr><th>Name</th><th>Signs in as</th><th>Section</th><th>Number</th></tr></thead><tbody>${rows}</tbody></table>
       <div class="private">Keep this list private: anyone with a number can sign that person in.</div>`, printed);
  }
  // Roster
  const shotCell = p => !opts.headshots ? '' : `<td style="width:0.8in">${p.headshot && p.headshot.path
    ? `<img class="shot" src="${esc(fileUrl(p.headshot.path))}" alt="" style="object-position:${shotPos(p.headshot)}">`
    : `<div class="noshot">${esc(initials(p))}</div>`}</td>`;
  // Billing: a column only when someone printed has one (2026-10-25)
  const bill = people.some(p => p.billing);
  const rows = people.map(p => `<tr${rowCls(p)}>${shotCell(p)}<td><div class="name">${esc(fullName(p))}${leftNote(p)}</div></td>
    ${pronTd(p)}<td>${esc(p.role || '')}</td>${bill ? `<td>${esc(billingLabel(p.billing))}</td>` : ''}<td>${esc(p.section || '')}</td><td>${esc(groupsOf(p))}</td></tr>`).join('');
  return printPage(`${opts.prodName} · Roster`, `${who} · ${people.length} ${people.length === 1 ? 'person' : 'people'}`,
    `<table><thead><tr>${opts.headshots ? '<th></th>' : ''}<th>Name</th>${pronTh}<th>Role / Track</th>${bill ? '<th>Billing</th>' : ''}<th>Section</th><th>Groups</th></tr></thead><tbody>${rows}</tbody></table>`, printed);
}

// Measurements: a landscape table (one row per person, for the costume shop
// wall) or one fitting sheet per person (blank lines left to fill in by hand)
function measuresHtml(people, opts, printed) {
  const unit = measUnitLabel(opts.unit);
  const who = opts.groupLabel || 'Everyone';
  const sub = `${who} · ${people.length} ${people.length === 1 ? 'person' : 'people'} · lengths in ${unit === 'cm' ? 'centimetres' : 'inches'}`;
  const nameOf = p => `${esc(fullName(p) || '(no name)')}${p.pronouns ? ` <span class="pron">(${esc(p.pronouns)})</span>` : ''}${p.active ? '' : ' <span class="small">(inactive)</span>'}`;
  if (opts.measLayout !== 'sheets') {
    const css = `  table.mt th { font-size: 6.5pt; letter-spacing: 0; padding: 3px 2px; text-align: center; vertical-align: bottom; }
  table.mt td { font-size: 8.5pt; padding: 4px 2px; text-align: center; border-left: 1px solid #e4e4e4; }
  table.mt td.n { text-align: left; border-left: 0; font-size: 9pt; }
  table.mt th.n { text-align: left; }
  table.mt td.n .name { font-size: 9.5pt; }
  table.mt tr.inactive td { color: #888; }`;
    const rows = people.map(p => {
      const m = p.meas || {};
      return `<tr${p.active ? '' : ' class="inactive"'}><td class="n"><div class="name">${nameOf(p)}</div><div class="small">${esc(p.role || '')}</div></td>
        ${MEAS_SIZES.map(f => `<td>${esc(m[f.key] || '')}</td>`).join('')}</tr>`;
    }).join('');
    return printPage(`${opts.prodName} · Measurements`, sub,
      `<table class="mt"><thead><tr><th class="n">Name</th>${MEAS_SIZES.map(f => `<th title="${esc(f.label)}">${esc(f.short)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>
       <div class="small" style="margin-top:8px">${MEAS_SIZES.map(f => `<b>${esc(f.short)}</b> ${esc(f.label)}`).join(' · ')}</div>`, printed, css, true);
  }
  const css = `  .sheet { page-break-after: always; }
  .sheet:last-of-type { page-break-after: auto; }
  .sh-top { display: flex; gap: 14px; align-items: flex-start; margin-bottom: 10px; }
  .sh-name { font-size: 16pt; font-weight: 700; }
  .sh-name .pron { font-size: 11pt; }
  .sh-sub { font-size: 10.5pt; color: #444; margin-top: 2px; }
  .sh-grp { font-size: 8pt; text-transform: uppercase; letter-spacing: 0.5px; color: #555; border-bottom: 1.5px solid #333; padding: 8px 0 3px; margin-bottom: 2px; }
  .sh-cols { display: grid; grid-template-columns: 1fr 1fr; column-gap: 0.35in; }
  .sh-f { display: grid; grid-template-columns: 1.6in 1fr; align-items: end; padding: 10px 0 3px; border-bottom: 1px solid #ccc; page-break-inside: avoid; }
  .sh-f .l { font-size: 9.5pt; color: #333; }
  .sh-f .l span { color: #888; font-size: 8pt; }
  .sh-f .v { font-size: 11pt; font-weight: 600; min-height: 15pt; }
  .sh-notes { border: 1px solid #ccc; border-radius: 3px; min-height: 1.1in; padding: 6px 8px; font-size: 10pt; white-space: pre-wrap; }`;
  const field = (p, f) => `<div class="sh-f"><div class="l">${esc(f.label)}${f.kind === 'len' ? ` <span>(${unit})</span>` : ''}</div><div class="v">${esc((p.meas || {})[f.key] || '')}</div></div>`;
  const sheets = people.map(p => {
    const shot = !opts.headshots ? '' : (p.headshot && p.headshot.path
      ? `<img class="shot" src="${esc(fileUrl(p.headshot.path))}" alt="" style="object-position:${shotPos(p.headshot)}">`
      : `<div class="noshot">${esc(initials(p))}</div>`);
    const groups = (p.groups || []).map(opts.groupName).filter(Boolean).join(', ');
    const block = g => `<div class="sh-grp">${esc(g)}</div><div class="sh-cols">${MEAS_FIELDS.filter(f => f.group === g && f.kind !== 'long').map(f => field(p, f)).join('')}</div>`;
    return `<div class="sheet">
      <div class="sh-top">${shot}<div><div class="sh-name">${nameOf(p)}</div>
        <div class="sh-sub">${esc([p.role, p.section].filter(Boolean).join(' · '))}</div>
        <div class="small">${esc(groups)}</div></div></div>
      ${MEAS_GROUPS.map(block).join('')}
      <div class="sh-grp">Costume notes</div><div class="sh-notes">${esc((p.meas || {}).costumeNotes || '')}</div>
      <footer><span>${esc(opts.prodName)} · Measurements</span><span>MiKast · ${esc(printed)}</span></footer>
    </div>`;
  }).join('');
  // One sheet per page: the shared title/footer would repeat, so the sheets carry their own
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${esc(opts.prodName)} · Measurements</title>` +
    printPage('', '', '', '', css).match(/<style>[\s\S]*<\/style>/)[0] +
    `</head><body>${sheets}</body></html>`;
}

// For tests in Node (the page loads this file as a plain script)
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { esc, fileUrl, autoDisplay, displayName, fullName, sortName, initials, randomNumber, formatPhone, shotPos,
    NUM_MODES, numMode, numRule, numberFits, numLenText, NAME_SIGNIN, nameCode, nameForms, nameMatches, signNameOf,
    MEAS_FIELDS, MEAS_SIZES, MEAS_GROUPS, normalizeMeas, measCount, measHeading, IMPORT_MEAS, guessMeas,
    parseDelimited, IMPORT_FIELDS, guessField, looksLikeHeader, splitFullName, splitGroups, rosterCsv, reportHtml };
}
