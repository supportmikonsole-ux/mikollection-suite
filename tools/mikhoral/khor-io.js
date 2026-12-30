'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKhoral: helpers with no page access
   - Escaping, ids, accent-free matching
   - Field types, the starter fields and the built-in fields
   - Values: reading, checking and showing each type (Length as m:ss)
   - Search words, filters, sorting
   - Reading a CSV / pasted cells, guessing columns, writing CSV
   - Phase 4: festival event types, rules, reading a Voicing, the festival checks (festCheck)
   - Phase 4b: the PML list (pmlFromRows, pmlIndex, pmlMatch, pmlSelInfo)
   - Phase 5: orders (suggestedQty, money, the Pepper address)
   app.js, library.js, fields.js and import.js call these. Loaded as a
   plain script; also require()-able in Node for tests.
   ════════════════════════════════════════════════════════════════════ */

// ── Small helpers ─────────────────────────────────────────────────────
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}
function uid() { return 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function str(v) { return v == null ? '' : String(v); }
// Lower case, accents off, runs of space as one: "Ave María" -> "ave maria"
function fold(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}
function isoToday(d) { d = d || new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
// A person's name as "First Last" for printed programs (Mike, 2026-12-16), however the
// library lists it: "Rutter, John" -> "John Rutter"; "Vaughan Williams, Ralph" -> "Ralph
// Vaughan Williams"; "King, Martin Luther, Jr." -> "Martin Luther King Jr.". Several people
// (" & ", " and ", "/", ";") are each turned. Two full names with a comma between them
// ("John Rutter, Bob Chilcott") are left as they are.
const NAME_SUFFIX_RX = /^(jr\.?|sr\.?|ii|iii|iv|v)$/i;
function firstLast(s) {
  return String(s == null ? '' : s).split(/(\s*(?:&|\/|;|\band\b)\s*)/).map((part, i) => {
    if (i % 2) return part;
    const bits = part.split(',').map(x => x.trim()).filter(Boolean);
    if (bits.length === 2 && !NAME_SUFFIX_RX.test(bits[1]) && !(/\s/.test(bits[0]) && /\s/.test(bits[1]))) return bits[1] + ' ' + bits[0];
    if (bits.length === 3 && NAME_SUFFIX_RX.test(bits[2])) return `${bits[1]} ${bits[0]} ${bits[2]}`;
    return part;
  }).join('');
}
function plural(n, one, many) { return `${n} ${n === 1 ? one : (many || one + 's')}`; }

// ── Field types (Scope §4a) ───────────────────────────────────────────
const FIELD_TYPES = [
  { id: 'text',     label: 'Text',          hint: 'One line' },
  { id: 'long',     label: 'Long text',     hint: 'Several lines: notes, program notes' },
  { id: 'number',   label: 'Number',        hint: 'Copies, prices, years' },
  { id: 'duration', label: 'Length (m:ss)', hint: 'A performance time, e.g. 3:45' },
  { id: 'choice',   label: 'Choice list',   hint: 'One value, picked from a list (new values can be typed)' },
  { id: 'tags',     label: 'Tags',          hint: 'Several values: Fall, Holiday, Festival…' },
  { id: 'yesno',    label: 'Yes / No',      hint: 'A tick box' },
  { id: 'date',     label: 'Date',          hint: 'A day: purchased, last checked…' },
  { id: 'link',     label: 'Web link',      hint: 'An address to open in the browser' }
];
const TYPE_IDS = FIELD_TYPES.map(t => t.id);
function okType(t) { return TYPE_IDS.includes(t) ? t : 'text'; }
function typeLabel(t) { const x = FIELD_TYPES.find(f => f.id === t); return x ? x.label : 'Text'; }

// ── Roles: what a field means to MiKhoral, whatever it is called ───────
// Built-in roles can be renamed but not deleted (Scope §4a). The others
// are the starter template's; later phases use them (credits, festival
// checks, Pepper links) when the field is there.
const BUILTIN_ROLES = ['title', 'copies', 'copyMode', 'location'];
const ROLE_INFO = {
  title:       'Built in: every title has one. Used everywhere a piece is named.',
  copies:      'Built in: how many copies the library owns. Numbered copies are made from it, and check-out counts against it.',
  copyMode:    'Built in: Numbered copies (#1, #2…) or Count only. Check-out works this way.',
  location:    'Built in: where the music is kept. Folder and box labels print it.',
  composer:    'Programs, printed programs and MiKallbook use it as the composer credit.',
  arranger:    'Programs, printed programs and MiKallbook use it as the arranger credit. Also used to spot duplicates on import and wish-list lines you already own.',
  lyricist:    'Programs print it as the text credit.',
  voicing:     'Folder labels print it. Also used to spot duplicates on import, by the festival voicing rules and by the PML match.',
  length:      'Programs add it up for the running time; festival entries for their length.',
  pepper:      'Orders use it for the J.W. Pepper item page (Search J.W. Pepper on a wish-list line).',
  prescribed:  'Festival entries check it for the PML rule. Utilities ▸ PML List… writes the PML numbers here.',
  grade:       '',
  accompaniment: '',
  language:    '',
  publisher:   '',
  catalog:     '',
  season:      '',
  condition:   '',
  licensing:   '',
  notes:       '',
  lastPerformed: 'Counts with the performance history: a year (2023) or a date. The Last performed column, the Performed-recently flag and the history filters use whichever is later.',
  purchased:   'Orders fill it with the date a new title is received.'
};
function isBuiltinRole(r) { return BUILTIN_ROLES.includes(r); }

const COPY_MODES = ['Numbered', 'Count only'];

// The starter template (Scope §4a). list: shown as a column in the Library list.
function starterFields(builtinOnly) {
  const f = (name, type, role, list, options) => ({ id: uid(), name, type, role: role || '', options: options || [], list: !!list, hidden: false });
  const builtin = {
    title:    f('Title', 'text', 'title', true),
    location: f('Location', 'choice', 'location', true),
    copies:   f('Copies owned', 'number', 'copies', true),
    copyMode: f('Copy mode', 'choice', 'copyMode', false, COPY_MODES.slice())
  };
  if (builtinOnly) return [builtin.title, builtin.location, builtin.copies, builtin.copyMode];
  return [
    builtin.title,
    f('Composer', 'text', 'composer', true),
    f('Arranger', 'text', 'arranger', true),
    f('Lyricist / Text source', 'text', 'lyricist', false),
    f('Voicing', 'choice', 'voicing', true, ['SATB', 'SAB', 'SSA', 'SSAA', 'SA', 'TTB', 'TTBB', 'TB', '2-part', '3-part', 'Unison']),
    f('Accompaniment', 'choice', 'accompaniment', false, ['A cappella', 'Piano', 'Piano 4-hands', 'Organ', 'Guitar', 'Instruments', 'Track']),
    f('Language', 'choice', 'language', false, ['English', 'Latin', 'Spanish', 'German', 'French', 'Italian', 'Hebrew']),
    f('Grade', 'text', 'grade', true),
    f('Length', 'duration', 'length', true),
    f('Publisher', 'choice', 'publisher', false),
    f('Catalog #', 'text', 'catalog', false),
    f('Pepper #', 'text', 'pepper', false),
    f('Prescribed list', 'text', 'prescribed', false),
    f('Season / occasion', 'tags', 'season', false, ['Fall', 'Winter', 'Holiday', 'Spring', 'Festival', 'Contest', 'Graduation', 'Sacred', 'Patriotic']),
    builtin.location,
    builtin.copies,
    builtin.copyMode,
    f('Condition', 'choice', 'condition', false, ['Good', 'Worn', 'Damaged']),
    f('Licensing', 'choice', 'licensing', false, ['Owned print', 'ePrint', 'Photocopy permission on file']),
    f('Notes', 'long', 'notes', false)
  ];
}
// What a new field made from a CSV heading becomes when the heading names a role
const ROLE_DEFAULTS = {
  composer: { name: 'Composer', type: 'text' }, arranger: { name: 'Arranger', type: 'text' },
  lyricist: { name: 'Lyricist / Text source', type: 'text' }, voicing: { name: 'Voicing', type: 'choice' },
  accompaniment: { name: 'Accompaniment', type: 'choice' }, language: { name: 'Language', type: 'choice' },
  grade: { name: 'Grade', type: 'text' }, length: { name: 'Length', type: 'duration' },
  publisher: { name: 'Publisher', type: 'choice' }, catalog: { name: 'Catalog #', type: 'text' },
  pepper: { name: 'Pepper #', type: 'text' }, prescribed: { name: 'Prescribed list', type: 'text' },
  season: { name: 'Season / occasion', type: 'tags' }, condition: { name: 'Condition', type: 'choice' },
  licensing: { name: 'Licensing', type: 'choice' }, notes: { name: 'Notes', type: 'long' },
  lastPerformed: { name: 'Last performed', type: 'text' },
  purchased: { name: 'Purchase date', type: 'date' }
};

// A CSV heading -> the role it most likely is ('' = none)
function guessRole(heading) {
  const h = fold(heading).replace(/[^a-z0-9#]+/g, ' ').trim();
  if (!h) return '';
  // A library's own barcode / ID number (Phase 2: becomes the title's ID) before anything else
  if (/^(barcode|bar code|barcode #|barcode id|barcode number|id|id #|item id|item #id|library id|library #|title id|accession|accession #|accession no|accession number)$/.test(h)) return 'barcode';
  if (/^(title|song|song title|piece|work|selection|name|octavo|octavo title)$/.test(h)) return 'title';
  if (/^(composer|comp|composed by|music by|music)$/.test(h)) return 'composer';
  if (/^(arranger|arr|arranged by|arrangement|editor|ed)$/.test(h)) return 'arranger';
  if (/^(lyricist|lyrics|lyrics by|words|words by|text|text by|text source|poet|author)$/.test(h)) return 'lyricist';
  if (/^(voicing|voices|voice|parts|scoring|choir type)$/.test(h)) return 'voicing';
  if (/(accomp|instrumentation)/.test(h)) return 'accompaniment';
  if (/^(language|lang)$/.test(h)) return 'language';
  if (/^(grade|level|difficulty|diff)$/.test(h)) return 'grade';
  if (/^(length|duration|time|run time|running time|timing|dur)$/.test(h)) return 'length';
  if (/^(publisher|pub|publishing|published by)$/.test(h)) return 'publisher';
  if (/pepper/.test(h)) return 'pepper';
  if (/(catalog|catalogue|cat #|cat no|cat|item #|item number|product #|publisher #|pub #|edition #|octavo #|octavo number)/.test(h)) return 'catalog';
  if (/(prescribed|state list|contest list|required list|pml)/.test(h)) return 'prescribed';
  if (/^(season|occasion|seasons|occasions|season occasion|theme|themes|tags|category|categories)$/.test(h)) return 'season';
  if (/^(location|loc|cabinet|drawer|box|shelf|file|filed|storage|where)$/.test(h)) return 'location';
  if (/^(copies|copies owned|qty|quantity|count|# copies|number of copies|no of copies|on hand|copies on hand|inventory)$/.test(h)) return 'copies';
  if (/^(condition|cond)$/.test(h)) return 'condition';
  if (/(license|licence|licensing|eprint|copyright)/.test(h)) return 'licensing';
  if (/^(notes|note|comments|comment|remarks|memo)$/.test(h)) return 'notes';
  if (/^(last performed|last perf|last sung|last used|last done|last performance|performed|year performed|date performed|last programmed)$/.test(h)) return 'lastPerformed';
  if (/^(purchase|purchased|purchase date|purchase year|purchased on|date purchased|year purchased|bought|date bought|acquired|date acquired)$/.test(h)) return 'purchased';
  return '';
}

// ── IDs (Phase 2, MiKhoral_Phase2_Plan.md §5) ─────────────────────────
// A title's ID is the library's letters + a number (K000031); a copy's ID is
// the title's ID + "-" + its copy number, two digits at least (K000031-14).
// An imported ID may be numbers only, if the director chose to keep them so.
const ID_LETTERS_RX = /^[A-Z]{1,4}$/;
function normId(s) { return String(s == null ? '' : s).trim().toUpperCase().replace(/\s+/g, ''); }
function fmtCopyId(tid, n) { return `${tid}-${String(n).padStart(2, '0')}`; }
// "K000031-14" -> { base:'K000031', n:14 } (null if it isn't shaped like a copy ID)
function parseCopyId(s) {
  const m = /^([A-Z0-9]+)-(\d{1,4})$/.exec(normId(s));
  return m ? { base: m[1], n: Number(m[2]) } : null;
}
// What an ID from a CSV is: 'lettered' (CH00412, ABC12X), 'number' (00412), or 'bad' (anything with - or other marks)
function classifyId(s) {
  const v = normId(s);
  if (!v) return '';
  if (/^\d{1,16}$/.test(v)) return 'number';
  if (/^[A-Z][A-Z0-9]{0,15}$/.test(v)) return 'lettered';
  return 'bad';
}
function idLettersOf(s) { const m = /^([A-Z]+)/.exec(normId(s)); return m ? m[1] : ''; }
function idNumberOf(s) { const m = /(\d+)$/.exec(normId(s)); return m ? Number(m[1]) : 0; }
function makeTid(letters, n) { return letters + String(n).padStart(6, '0'); }

// ── Values by type ────────────────────────────────────────────────────
// Stored as text, except Tags (an array of text) and Yes / No (true/false).
// Length is kept as "m:ss" (or "h:mm:ss"); Date as "YYYY-MM-DD".

// "3:45", "3'45\"", "3m45s", "3.5" (minutes), "4" (minutes), "225" (seconds) -> seconds, or null
function parseDuration(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return null;
  let m = /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(s);
  if (m) return (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]);
  m = /^(\d+):(\d{1,2})$/.exec(s);
  if (m) return (+m[1]) * 60 + (+m[2]);
  m = /^(\d+)\s*(?:'|’|m|min|mins|minutes?)\s*(?:(\d{1,2})\s*(?:"|”|''|s|sec|secs|seconds?)?)?$/.exec(s);
  if (m) return (+m[1]) * 60 + (m[2] ? +m[2] : 0);
  m = /^(\d{1,2})\s*(?:"|”|s|sec|secs|seconds?)$/.exec(s);
  if (m) return +m[1];
  m = /^(\d+)\.(\d+)$/.exec(s);
  if (m) return Math.round(parseFloat(s) * 60);
  m = /^(\d+)$/.exec(s);
  if (m) { const n = +m[1]; return n <= 20 ? n * 60 : n; }     // 4 = 4 minutes; 225 = seconds
  return null;
}
function fmtDuration(sec) {
  if (sec == null || !isFinite(sec)) return '';
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
// A number with $ , and spaces allowed: "$4.50" -> 4.5, "1,200" -> 1200
function parseNumber(v) {
  const s = String(v == null ? '' : v).trim().replace(/[$,\s]/g, '');
  if (!s || !/^-?\d*\.?\d+$/.test(s)) return null;
  return parseFloat(s);
}
// "2026-03-04", "3/4/2026", "3/4/26", "March 4, 2026" -> "2026-03-04", or null
function parseDate(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  let y, mo, d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})$/.exec(s))) {
    mo = +m[1]; d = +m[2]; y = +m[3]; if (y < 100) y += y < 70 ? 2000 : 1900;     // US order: month first
  } else {
    const t = Date.parse(s);
    if (isNaN(t)) return null;
    const dt = new Date(t);
    y = dt.getFullYear(); mo = dt.getMonth() + 1; d = dt.getDate();
  }
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
// A performance date as typed: a date (5/12/2025) -> 'YYYY-MM-DD', or the latest year in it ("2019, 2023") -> 'YYYY'; '' if none
function perfKey(v) {
  const s = Array.isArray(v) ? v.join(' ') : String(v == null ? '' : v).trim();
  if (!s) return '';
  // A full date only (5/12/2025, 2025-05-12, May 12, 2025): "2023" or "Spring 2022" are years
  const full = /^\d{4}-\d{1,2}-\d{1,2}$|^\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4}$|^[A-Za-z]{3,}\.? \d{1,2},? \d{4}$/.test(s);
  const d = full ? parseDate(s) : null;
  if (d) return d;
  const years = (s.match(/\b(19|20)\d{2}\b/g) || []).map(Number);
  return years.length ? String(Math.max(...years)) : '';
}
// Later of two keys ('2023' counts as the end of 2023 against a date in 2023)
function perfLater(a, b) { if (!a) return b || ''; if (!b) return a; const x = a.length === 4 ? a + '-12-31' : a, y = b.length === 4 ? b + '-12-31' : b; return x >= y ? a : b; }
function perfShow(k) { return !k ? '' : k.length === 4 ? k : fmtDate(k); }
function fmtDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString() : String(iso || '');
}
const YES_RX = /^(y|yes|true|t|1|x|✓|✔|on|owned|have)$/i;
const NO_RX  = /^(n|no|false|f|0|off|-|—|)$/i;
function parseYes(v) {
  if (typeof v === 'boolean') return v;
  const s = String(v == null ? '' : v).trim();
  return YES_RX.test(s);
}
// "Fall; Holiday, Spring | Sacred" -> ['Fall', 'Holiday', 'Spring', 'Sacred'] (no repeats, case kept from the first)
function splitTags(v) {
  if (Array.isArray(v)) v = v.join(';');
  const seen = new Set();
  const out = [];
  String(v == null ? '' : v).split(/[;,|\n]/).map(x => x.trim()).filter(Boolean).forEach(x => {
    const k = fold(x);
    if (!seen.has(k)) { seen.add(k); out.push(x); }
  });
  return out;
}

// A raw value (typed, imported, or from another type) as this type stores it
function coerceValue(type, v) {
  switch (type) {
    case 'tags':  return splitTags(v);
    case 'yesno': return parseYes(v);
    default:
      if (Array.isArray(v)) return v.join('; ');
      if (typeof v === 'boolean') return v ? 'yes' : '';
      return str(v);
  }
}
// Tidy a value after it is typed or imported (a box is left): trimmed; Length as m:ss and
// Dates as YYYY-MM-DD when they can be read (anything else is kept as typed and flagged)
function tidyValue(type, v) {
  v = coerceValue(type, v);
  if (type === 'tags' || type === 'yesno') return v;
  if (type === 'long') return v.replace(/\s+$/, '');
  v = v.trim();
  if (type === 'duration') { const s = parseDuration(v); return s == null ? v : fmtDuration(s); }
  if (type === 'date') { const d = parseDate(v); return d || v; }
  if (type === 'number') { const n = parseNumber(v); return n == null ? v : String(n); }
  return v;
}
// Is a stored value one this type can't read? (shown with a warning)
function badValue(type, v) {
  if (isBlank(v)) return false;
  if (type === 'number') return parseNumber(v) == null;
  if (type === 'duration') return parseDuration(v) == null;
  if (type === 'date') return !/^\d{4}-\d{2}-\d{2}$/.test(String(v));
  if (type === 'link') return !/^https?:\/\/\S+$/i.test(String(v).trim());
  return false;
}
function isBlank(v) {
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'boolean') return v === false;
  return str(v).trim() === '';
}
// A value as shown in the list and in CSV
function showValue(type, v) {
  if (Array.isArray(v)) return v.join('; ');
  if (type === 'yesno') return v ? 'Yes' : '';
  if (type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(str(v))) return fmtDate(v);
  return str(v);
}
function csvValue(type, v) {
  if (Array.isArray(v)) return v.join('; ');
  if (type === 'yesno') return v ? 'yes' : '';
  return str(v);
}

// ── Sorting values: [blank?, comparable] ──────────────────────────────
function sortKey(type, v) {
  if (isBlank(v)) return [1, 0];
  switch (type) {
    case 'number':   { const n = parseNumber(v); return n == null ? [0, 'z' + fold(v)] : [0, n]; }
    case 'duration': { const s = parseDuration(v); return s == null ? [0, 99999999] : [0, s]; }
    case 'yesno':    return [0, v ? 0 : 1];
    case 'date':     return [0, str(v)];
    default:         return [0, fold(Array.isArray(v) ? v.join(' ') : v)];
  }
}
function compareKeys(a, b) {
  if (a[0] !== b[0]) return a[0] - b[0];
  const x = a[1], y = b[1];
  if (typeof x === 'number' && typeof y === 'number') return x - y;
  if (typeof x === 'number') return -1;
  if (typeof y === 'number') return 1;
  return String(x).localeCompare(String(y), undefined, { numeric: true });
}

// ── Search (Scope §7) ─────────────────────────────────────────────────
// Every word must be found somewhere in the title's text (any field, file
// names, link names); "quoted words" are found together. Case and accents
// don't matter; part of a word is enough ("rutt" finds Rutter).
function searchTerms(q) {
  const out = [];
  const s = String(q || '');
  const rx = /"([^"]*)"|(\S+)/g;
  let m;
  while ((m = rx.exec(s))) { const t = fold(m[1] != null ? m[1] : m[2]); if (t) out.push(t); }
  return out;
}
function matchesTerms(text, terms) {
  for (const t of terms) if (!text.includes(t)) return false;
  return true;
}

// ── Filters (Scope §7) ────────────────────────────────────────────────
// { fieldId, values:[folded text, '' = blank] } for text-like fields with a short list of values,
// { fieldId, text } (contains) for the rest, { fieldId, min, max } for Number / Length / Date,
// { fieldId, yes: true|false } for Yes / No.
function filterKind(type) {
  if (type === 'number' || type === 'duration' || type === 'date') return 'range';
  if (type === 'yesno') return 'yesno';
  if (type === 'long' || type === 'link') return 'text';
  return 'values';           // text, choice, tags (a text field with many values falls back to 'text')
}
function rangeNum(type, v) {
  if (type === 'number') return parseNumber(v);
  if (type === 'duration') return parseDuration(v);
  if (type === 'date') { const d = parseDate(v); return d ? Number(d.replace(/-/g, '')) : null; }
  return null;
}
function filterTest(flt, type, v) {
  if (flt.values) {
    if (!flt.values.length) return true;
    const want = new Set(flt.values);
    if (Array.isArray(v)) return v.length ? v.some(x => want.has(fold(x))) : want.has('');
    return want.has(fold(v));
  }
  if (flt.text != null) {
    const t = fold(flt.text);
    if (!t) return true;
    return fold(Array.isArray(v) ? v.join(' ') : v).includes(t);
  }
  if (flt.yes != null) return parseYes(v) === !!flt.yes;
  if (flt.min != null || flt.max != null) {
    const n = rangeNum(type, v);
    if (n == null) return false;
    const lo = flt.min !== '' && flt.min != null ? rangeNum(type, flt.min) : null;
    const hi = flt.max !== '' && flt.max != null ? rangeNum(type, flt.max) : null;
    if (lo != null && n < lo) return false;
    if (hi != null && n > hi) return false;
    return true;
  }
  return true;
}
// A filter in words, for its chip: "Voicing: SSA, SATB", "Length: 2:00–4:00"
function filterText(flt, field, showLabel) {
  const name = field ? field.name : '?';
  let what = '';
  if (flt.values) what = flt.values.length ? flt.values.map(x => x === '' ? '(blank)' : (showLabel ? showLabel(x) : x)).join(', ') : 'any';
  else if (flt.text != null) what = flt.text ? `contains “${flt.text}”` : 'any';
  else if (flt.yes != null) what = flt.yes ? 'Yes' : 'No';
  else {
    const lo = str(flt.min).trim(), hi = str(flt.max).trim();
    what = lo && hi ? `${lo} – ${hi}` : lo ? `${lo} or more` : hi ? `up to ${hi}` : 'any';
  }
  return `${name}: ${what}`;
}

// ── Reading a CSV / pasted cells ──────────────────────────────────────
// Comma, semicolon or tab separated; quoted fields may hold the separator,
// line breaks and doubled quotes. (The suite's reader, from MiKast.)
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
// Is the first row headings? Yes if any cell names a role, or none of its cells look like data
function looksLikeHeader(rows) {
  if (!rows || !rows.length) return false;
  const r = rows[0];
  if (r.some(c => guessRole(c))) return true;
  if (rows.length < 2) return false;
  const dataLike = c => parseNumber(c) != null || parseDuration(c) != null && /:/.test(c) || parseDate(c) != null;
  return !r.some(dataLike) && rows[1].some(dataLike);
}
// The type a new field should be, from a column's values
function guessType(values, role) {
  if (role && ROLE_DEFAULTS[role]) return ROLE_DEFAULTS[role].type;
  const vals = values.map(v => str(v).trim()).filter(Boolean);
  if (!vals.length) return 'text';
  if (vals.every(v => parseNumber(v) != null)) return 'number';
  if (vals.every(v => /:/.test(v) && parseDuration(v) != null)) return 'duration';
  if (vals.every(v => YES_RX.test(v) || NO_RX.test(v)) && vals.some(v => YES_RX.test(v))) return 'yesno';
  if (vals.every(v => parseDate(v) != null) && vals.some(v => /[\/\-]/.test(v))) return 'date';
  if (vals.every(v => /^https?:\/\//i.test(v))) return 'link';
  if (vals.reduce((n, v) => n + v.length, 0) / vals.length > 60) return 'long';
  const distinct = new Set(vals.map(fold));
  if (vals.length >= 6 && distinct.size <= Math.max(3, Math.min(30, vals.length / 3))) return 'choice';
  return 'text';
}

// ── Writing CSV ───────────────────────────────────────────────────────
function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
// fields: the columns, in order; titles: the rows
function titlesCsv(fields, titles) {
  const lines = [fields.map(f => csvCell(f.name)).join(',')];
  for (const t of titles) lines.push(fields.map(f => csvCell(csvValue(f.type, f.get ? f.get(t) : t.v[f.id]))).join(','));
  return lines.join('\r\n') + '\r\n';
}

// ── Festivals (Phase 4, MiKhoral_Phase4_Plan.md §4–§5): no page access ──
// Event type kinds: vocal solo, piano solo, small vocal ensemble, misc. vocal ensemble, large ensemble
const FEST_KINDS = [
  { id: 'vsolo', label: 'Vocal solo' },
  { id: 'psolo', label: 'Piano solo' },
  { id: 'small', label: 'Small ensemble' },
  { id: 'misc',  label: 'Misc. ensemble' },
  { id: 'large', label: 'Large ensemble' }
];
function festKindLabel(k) { const x = FEST_KINDS.find(y => y.id === k); return x ? x.label : 'Small ensemble'; }
function festHasStudents(kind) { return kind !== 'large'; }
function festIsEnsemble(kind) { return kind === 'small' || kind === 'misc'; }
// The Missouri (MSHSAA) starter list (Mike, 2026-12-17). Numbers marked in the plan §13 wait on
// the festival manager; every value is editable per festival and saved as the library default.
function festStarterTypes() {
  const t = (name, kind, min, max, sel, pml, voicing) => ({ id: 'ft-' + fold(name).replace(/[^a-z0-9]+/g, '-'), name, kind, min, max, sel, pml, voicing, code: '', pmlEvent: festDefaultPmlEvent(name) });
  return [
    t('Vocal Solo', 'vsolo', 1, 1, 1, 1, []),
    t('Piano Solo', 'psolo', 1, 1, 1, 1, []),
    t('SSA Trio', 'small', 3, 3, 2, 1, ['SSA']),
    t('SSA Sextet', 'small', 6, 6, 2, 1, ['SSA']),
    t('SSAA Quartet', 'small', 4, 4, 2, 1, ['SSAA']),
    t('SSAA Double Quartet', 'small', 8, 8, 2, 1, ['SSAA']),
    t('TTB / TBB Trio', 'small', 3, 3, 2, 1, ['TTB', 'TBB']),
    t('TTB / TBB Sextet', 'small', 6, 6, 2, 1, ['TTB', 'TBB']),
    t('TTBB Quartet', 'small', 4, 4, 2, 1, ['TTBB']),
    t('TTBB Double Quartet', 'small', 8, 8, 2, 1, ['TTBB']),
    t('SAB Trio', 'small', 3, 3, 2, 1, ['SAB']),
    t('SAB Sextet', 'small', 6, 6, 2, 1, ['SAB']),
    t('SATB Quartet', 'small', 4, 4, 2, 1, ['SATB']),
    t('SATB Double Quartet', 'small', 8, 8, 2, 1, ['SATB']),
    t('Madrigal', 'small', 4, 8, 2, 1, ['SATB']),
    t('Misc. Vocal Duet', 'misc', 2, 2, 2, 1, ['2-part']),
    t('Misc. Vocal Ensemble', 'misc', 3, 8, 2, 1, ['2-part']),
    t('Treble Choir', 'large', 0, 0, 3, 0, ['SSA', 'SSAA']),
    t('Treble Chamber Choir', 'large', 0, 0, 3, 0, ['SSA', 'SSAA']),
    t('Tenor-Bass Choir', 'large', 0, 0, 3, 0, ['TTB', 'TBB', 'TTBB']),
    t('Tenor-Bass Chamber Choir', 'large', 0, 0, 3, 0, ['TTB', 'TBB', 'TTBB']),
    t('Mixed Choir', 'large', 0, 0, 3, 0, ['SAB', 'SATB']),
    t('Mixed Chamber Choir', 'large', 0, 0, 3, 0, ['SAB', 'SATB'])
  ];
}
// Rule switches and settings (plan §5; Mike 2026-12-17: rule 2 and rule P off, 2b on)
const FEST_RULES = [
  { id: 'r1',  label: 'Entries per student', hint: 'vocal solos, piano solos and small ensembles (misc. counts as small)' },
  { id: 'r2',  label: 'Two ensembles must be different event types', hint: 'a student in two entries of the same type' },
  { id: 'r2b', label: 'Identical ensembles: not the same selection', hint: 'a student in two entries of one type singing a selection in both (rule 6 covers this when it is on)' },
  { id: 'r3',  label: 'Size fits the event', hint: 'the event type’s singers; inactive students' },
  { id: 'r4',  label: 'Selections', hint: 'the event type’s number of selections' },
  { id: 'r5',  label: 'Prescribed Graded Music List', hint: 'selections on the PML (the title’s Prescribed list field)' },
  { id: 'r6',  label: 'Same voicing, same selection, same school year', hint: 'small ensembles of one voicing, across every festival in the school year' },
  { id: 'r7',  label: 'Not a large ensemble’s selection', hint: 'large-ensemble entries in the school year' },
  { id: 'r8',  label: 'Not a past festival selection with the same students', hint: 'festival performances in earlier school years' },
  { id: 'r9',  label: 'Voicing of the literature', hint: 'the title’s Voicing against the event type’s minimum' },
  { id: 'r10', label: 'Misc. ensemble not identical to a listed one', hint: 'size and voicing equal to a small-ensemble event type' },
  { id: 'r11', label: 'Entries per school per event type', hint: 'a limit for every type, or for one type' },
  { id: 'rP',  label: 'Same voice part in two ensembles', hint: 'the part sung in each entry' }
];
function festStarterRules() {
  return {
    r1: { on: true, vsolo: 1, psolo: 1, small: 2 }, r2: { on: false }, r2b: { on: true }, r3: { on: true }, r4: { on: true },
    r5: { on: true, code: '' }, r6: { on: true }, r7: { on: true }, r8: { on: true }, r9: { on: true }, r10: { on: true },
    r11: { on: false, max: 0, perType: {} }, rP: { on: false }
  };
}
// A name for matching across years: case, accents and punctuation off
function nameKey(s) { return fold(s).replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim(); }
// Is a Prescribed list value on the list? Any letter or digit counts ("." or "-" is a blank);
// with a list code, the value must contain it (spaces and case ignored)
function onPml(v, code) {
  const s = Array.isArray(v) ? v.join(' ') : str(v);
  const c = fold(code).replace(/\s+/g, '');
  if (c) return fold(s).replace(/\s+/g, '').includes(c);
  return /[A-Za-z0-9]/.test(s);
}

// Reading a Voicing: [{ letters:'SSA'|'', parts:n, family:'treble'|'tb'|'mixed'|'any', text }]
// "SSA or TTB" and "SSA, SAB" give two; "SA(T)B" gives SATB and SAB; "3-Part Mixed" gives
// 3 parts, mixed; "Unison" 1 part; "Mixed Voices" a family only (parts 0). [] when nothing is read.
const VOICE_NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
function voiceFamily(letters) {
  const hasSA = /[SA]/.test(letters), hasTB = /[TB]/.test(letters);
  return hasSA && hasTB ? 'mixed' : hasSA ? 'treble' : 'tb';
}
function voicingAlt(s) {
  const text = String(s || '').trim();
  if (!text) return null;
  const m = /(?:^|[^A-Za-z])([SATB]{2,10})(?![A-Za-z])/i.exec(text);
  if (m) { const letters = m[1].toUpperCase(); return { letters, parts: letters.length, family: voiceFamily(letters), text }; }
  const low = text.toLowerCase();
  const fam = /\b(treble|women|woman|womens|ladies|girls|upper|ssa|sa)\b|women's|woman's/.test(low) ? 'treble'
    : /\b(men|mens|tenor[\s-]*bass|tb|ttbb|lower|boys)\b|men's/.test(low) ? 'tb'
    : /\bmixed\b/.test(low) ? 'mixed' : 'any';
  const n = /\b(\d|one|two|three|four|five|six|seven|eight)[\s-]*part\b/.exec(low);
  if (n) return { letters: '', parts: Number(n[1]) || VOICE_NUM[n[1]] || 0, family: fam, text };
  if (/\bunison\b/.test(low)) return { letters: '', parts: 1, family: fam, text };
  if (fam !== 'any') return { letters: '', parts: 0, family: fam, text };
  return null;
}
function parseVoicing(v) {
  const s = Array.isArray(v) ? v.join(', ') : str(v);
  const out = [];
  s.split(/\s+or\s+|[\/;,]|\s+and\s+/i).forEach(part => {
    const p = part.trim();
    if (!p) return;
    const opt = /\(([SATB])\)/i.exec(p);
    const forms = opt ? [p.replace(/[()]/g, ''), p.replace(/\([SATB]\)/i, '')] : [p];
    forms.forEach(f => { const a = voicingAlt(f); if (a && !out.some(x => x.letters === a.letters && x.parts === a.parts && x.family === a.family)) out.push(a); });
  });
  return out;
}
function voiceCounts(letters) { const c = { S: 0, A: 0, T: 0, B: 0 }; for (const ch of letters) c[ch]++; return c; }
const FAMILY_LETTERS = { treble: 'SA', tb: 'TB', mixed: 'SATB' };
// Does literature (one reading) meet a minimum (one reading)? 'ok' | 'no' | 'check'
function voicingMeets(lit, req) {
  if (req.letters) {
    if (lit.letters) {
      const famL = FAMILY_LETTERS[req.family];
      for (const ch of lit.letters) if (!famL.includes(ch)) return 'no';
      const a = voiceCounts(lit.letters), b = voiceCounts(req.letters);
      for (const ch of 'SATB') if (a[ch] < b[ch]) return 'no';
      return 'ok';
    }
    if (lit.parts && lit.parts < req.parts) return 'no';
    if (lit.family !== 'any' && lit.family !== req.family) return 'no';
    return 'check';
  }
  const lp = lit.letters ? lit.letters.length : lit.parts;
  if (!lp) return 'check';
  return lp >= (req.parts || 1) ? 'ok' : 'no';
}
// A title's Voicing against an event type's minimums (any one passes): 'ok' | 'no' | 'check' | 'unread'
function voicingFits(litValue, reqList) {
  const reqs = (reqList || []).map(r => voicingAlt(r)).filter(Boolean);
  if (!reqs.length) return 'ok';
  const lits = parseVoicing(litValue);
  if (!lits.length) return 'unread';
  let best = 'no';
  for (const l of lits) for (const r of reqs) {
    const x = voicingMeets(l, r);
    if (x === 'ok') return 'ok';
    if (x === 'check') best = 'check';
  }
  return best;
}
// The key two small ensembles share when they are "the same voicing" (rule 6)
function voicingKeyOf(type, litValue) {
  if (type.kind === 'small' && type.voicing && type.voicing.length) return type.voicing.map(v => v.toUpperCase()).sort().join('/');
  const l = parseVoicing(litValue)[0];
  return l ? (l.letters || `${l.parts}-part ${l.family}`) : '';
}
// The school year a performance key falls in: a date by August start; a year alone is that spring
function schoolYearOfKey(k) {
  const s = str(k);
  const m = /^(\d{4})(?:-(\d{2}))?/.exec(s);
  if (!m) return '';
  const y = +m[1], mo = m[2] ? +m[2] : 3;
  const start = mo >= 8 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/* The festival checks (plan §5). Plain data in, flags out:
   fest   = { id, name, schoolYear, types[], rules{}, entries[] }  (as kept in the file)
   env    = { title(id) -> { name, voicing, pml } | null,           pml: the Prescribed list value
              pml: pmlIndex(…) | null,                                the imported PML list (4b)
              student(s) -> { name, active:true|false|null },       s: an entry's student
              yearEntries: [{ fest:{ id, name }, entry, type }],    every festival in the school year, this one included
              history: [{ titleId, date, festival, festivalId, students:[name], studentKeys:[key], choirs:[name], event }] }
   returns { entries: Map(entryId -> [{ r, text, soft }]), students: Map(studentKey -> [{ r, text }]), hard, soft } */
function studentKeyOf(s) { return s.who && s.who.kind === 'mikast' ? `${s.who.link}:${s.who.pid}` : 'typed:' + nameKey(s.who && s.who.name); }
function festCheck(fest, env) {
  const R = fest.rules || {};
  const on = id => !!(R[id] && R[id].on);
  const typeOf = new Map(fest.types.map(t => [t.id, t]));
  const ent = new Map(fest.entries.map(e => [e.id, []]));
  const stu = new Map();
  const add = (e, r, text, soft) => { const l = ent.get(e.id); if (l && !l.some(x => x.text === text)) l.push({ r, text, soft: !!soft }); };
  const addS = (k, r, text) => { if (!stu.has(k)) stu.set(k, []); const l = stu.get(k); if (!l.some(x => x.text === text)) l.push({ r, text }); };
  const sName = s => (env.student(s) || {}).name || (s.who && s.who.name) || 'A student';
  const selTitles = e => (e.sel || []).filter(x => x && x.titleId && env.title(x.titleId));
  const selName = x => x.titleId ? ((env.title(x.titleId) || {}).name || 'A title') : str(x.text).trim() || 'A selection';
  const selKey = x => x.titleId ? 't:' + x.titleId : 'x:' + nameKey(x.text);
  const entryLabel = e => { const t = typeOf.get(e.typeId); return e.name || (t ? t.name : 'Entry'); };

  // Students and their entries in this festival
  const byStudent = new Map();       // key -> { s, list:[{ e, type, part }] }
  fest.entries.forEach(e => {
    const type = typeOf.get(e.typeId);
    if (!type || !festHasStudents(type.kind)) return;
    (e.students || []).forEach(s => {
      const k = studentKeyOf(s);
      if (!byStudent.has(k)) byStudent.set(k, { s, list: [] });
      byStudent.get(k).list.push({ e, type, part: str(s.part).trim() });
    });
  });

  // r1: entries per student, by kind
  if (on('r1')) {
    const lim = { vsolo: R.r1.vsolo, psolo: R.r1.psolo, small: R.r1.small };
    const word = { vsolo: ['vocal solo', 'vocal solos'], psolo: ['piano solo', 'piano solos'], small: ['small ensemble', 'small ensembles'] };
    for (const [k, x] of byStudent) {
      for (const kind of ['vsolo', 'psolo', 'small']) {
        const list = x.list.filter(y => (kind === 'small' ? festIsEnsemble(y.type.kind) : y.type.kind === kind));
        const max = Number(lim[kind]);
        if (Number.isFinite(max) && list.length > max) {
          const text = `${sName(x.s)}: ${list.length} ${word[kind][1]} (limit ${max})`;
          addS(k, 'r1', text); list.forEach(y => add(y.e, 'r1', text));
        }
      }
    }
  }
  // r2: two ensembles of one type; r2b: identical ensembles sharing a selection; rP: the same part
  for (const [k, x] of byStudent) {
    const ens = x.list.filter(y => festIsEnsemble(y.type.kind));
    const byType = new Map();
    ens.forEach(y => { if (!byType.has(y.type.id)) byType.set(y.type.id, []); byType.get(y.type.id).push(y); });
    for (const list of byType.values()) {
      if (list.length < 2) continue;
      if (on('r2')) {
        const text = `${sName(x.s)}: ${list.length} ${list[0].type.name} entries (${list.map(y => entryLabel(y.e)).join(', ')})`;
        addS(k, 'r2', text); list.forEach(y => add(y.e, 'r2', text));
      }
      if (on('r2b') && !on('r6')) {
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          const a = list[i].e, b = list[j].e;
          const bKeys = new Set((b.sel || []).filter(Boolean).map(selKey));
          (a.sel || []).filter(Boolean).filter(s => bKeys.has(selKey(s))).forEach(s => {
            const text = `${sName(x.s)} sings “${selName(s)}” in ${entryLabel(a)} and ${entryLabel(b)}`;
            addS(k, 'r2b', text); add(a, 'r2b', text); add(b, 'r2b', text);
          });
        }
      }
    }
    if (on('rP')) {
      const byPart = new Map();
      ens.filter(y => y.part).forEach(y => { const p = fold(y.part); if (!byPart.has(p)) byPart.set(p, []); byPart.get(p).push(y); });
      for (const list of byPart.values()) {
        if (list.length < 2) continue;
        const text = `${sName(x.s)} sings ${list[0].part} in ${list.map(y => entryLabel(y.e)).join(' and ')}`;
        addS(k, 'rP', text); list.forEach(y => add(y.e, 'rP', text));
      }
    }
  }

  // Per entry
  const yearOthers = (env.yearEntries || []);
  const countByType = new Map();
  fest.entries.forEach(e => countByType.set(e.typeId, (countByType.get(e.typeId) || 0) + 1));
  fest.entries.forEach(e => {
    const type = typeOf.get(e.typeId);
    if (!type) { add(e, 'r3', 'No event type'); return; }
    const sels = (e.sel || []).filter(Boolean);
    const libSels = selTitles(e);
    // r3: size, inactive students
    if (on('r3') && festHasStudents(type.kind)) {
      const n = (e.students || []).length;
      const min = Number(type.min) || 0, max = Number(type.max) || 0;
      if ((min && n < min) || (max && n > max)) {
        const want = min === max ? String(min) : `${min || 1}–${max || '…'}`;
        add(e, 'r3', `${type.name}: ${plural(n, 'singer')} (${want})${type.kind === 'misc' && n === 2 && e.accomp ? '; an accompanied duet isn’t a misc. ensemble' : ''}`);
      }
      (e.students || []).forEach(s => { const st = env.student(s); if (st && st.active === false) add(e, 'r3', `${st.name} is inactive in MiKast`); });
    }
    // r4: selections
    if (on('r4')) {
      const want = Number(type.sel) || 0;
      if (want && sels.length !== want) add(e, 'r4', sels.length < want ? `${sels.length} of ${want} selections` : `${sels.length} selections (the event has ${want})`);
    }
    // r5: the PML
    if (on('r5')) {
      const code = R.r5.code;
      // With the PML list imported (4b): the numbers are looked up; without it, any letter or digit counts
      const infos = sels.map(x => ({ x, i: pmlSelInfo(x, x.titleId ? env.title(x.titleId) : null, env.pml || null, code) }));
      const n = infos.filter(y => y.i.on).length;
      const want = Number(type.pml) || 0;
      if (want && n < want) add(e, 'r5', want === 1 ? 'No selection on the PML' : `${n} of ${want} selections on the PML`);
      infos.forEach(({ x, i }) => {
        if (i.unknown.length && !i.known.length) add(e, 'r5', `“${selName(x)}”: PML #${i.unknown.join(', #')} isn’t on the list`);
        if (i.known.length && type.pmlEvent && type.kind !== 'large' && !i.known.some(p => p.events.some(ev => fold(ev) === fold(type.pmlEvent)))) {
          add(e, 'r5', `“${selName(x)}”: PML #${i.known.map(p => p.no).join('/')} isn’t listed for ${type.name} (it is for ${[...new Set(i.known.flatMap(p => p.events))].join(', ') || 'no event'})`);
        }
        if (i.known.some(p => p.oop)) add(e, 'r5', `“${selName(x)}”: Out of Print on the PML (#${i.known.filter(p => p.oop).map(p => p.no).join(', #')})`);
        if (want && !i.on && !i.unknown.length) add(e, 'r5', `“${selName(x)}” isn’t on the PML: published, festival-quality literature`, true);
      });
    }
    // r9: voicing
    if (on('r9') && type.voicing && type.voicing.length) {
      libSels.forEach(x => {
        const t = env.title(x.titleId);
        const fit = voicingFits(t.voicing, type.voicing);
        if (fit === 'no') add(e, 'r9', `“${t.name}”: ${str(t.voicing).trim() || 'its voicing'} for ${type.name} (needs ${type.voicing.join(' or ')})`);
        else if (fit === 'unread') add(e, 'r9', `“${t.name}”: voicing ${str(t.voicing).trim() ? '“' + str(t.voicing).trim() + '” ' : ''}not read: check`, true);
        else if (fit === 'check') add(e, 'r9', `“${t.name}”: ${str(t.voicing).trim()}: check it fits ${type.voicing.join(' or ')}`, true);
      });
    }
    // r6, r7: the school year's other entries
    if (festIsEnsemble(type.kind)) {
      libSels.forEach(x => {
        const t = env.title(x.titleId);
        if (on('r6')) {
          const key = voicingKeyOf(type, t.voicing);
          yearOthers.forEach(o => {
            if (o.entry.id === e.id || !festIsEnsemble(o.type.kind)) return;
            if (!(o.entry.sel || []).some(y => y && y.titleId === x.titleId)) return;
            const oKey = voicingKeyOf(o.type, t.voicing);
            if (!key || key !== oKey) return;
            add(e, 'r6', `“${t.name}”: also ${o.entry.name || o.type.name}${o.fest.id === fest.id ? '' : ' (' + o.fest.name + ')'}, the same voicing`);
          });
        }
        if (on('r7')) {
          yearOthers.forEach(o => {
            if (o.type.kind !== 'large' || !(o.entry.sel || []).some(y => y && y.titleId === x.titleId)) return;
            add(e, 'r7', `“${t.name}”: ${o.entry.choir || o.entry.name || o.type.name} sings it${o.fest.id === fest.id ? '' : ' (' + o.fest.name + ')'}`);
          });
        }
      });
    }
    // r8: a past festival's selection with any of the same students (ensembles; large: by choir)
    if (on('r8') && (festIsEnsemble(type.kind) || type.kind === 'large')) {
      const names = new Map((e.students || []).map(s => [nameKey(sName(s)), sName(s)]));
      libSels.forEach(x => {
        const t = env.title(x.titleId);
        (env.history || []).forEach(h => {
          if (!h.festival || h.titleId !== x.titleId) return;
          const hy = schoolYearOfKey(h.date);
          if (!hy || !fest.schoolYear || hy >= fest.schoolYear) return;
          const when = `${h.event || 'Festival'} ${hy}`;
          if (type.kind === 'large') {
            const choir = nameKey(e.choir || '');
            if (!h.choirs.length || !choir || h.choirs.some(c => nameKey(c) === choir)) add(e, 'r8', `“${t.name}”: ${when}${h.choirs.length ? ' by ' + h.choirs.join(', ') : ''}: check the singers`);
            return;
          }
          const hk = new Set(h.studentKeys || []);
          const same = [...new Set([...(e.students || []).filter(s => hk.has(studentKeyOf(s))).map(sName),
            ...(h.students || []).map(n => names.get(nameKey(n))).filter(Boolean)])];
          if (same.length) add(e, 'r8', `“${t.name}”: ${when}: ${same.join(', ')} sang it${h.choirs.length ? ' (' + h.choirs.join(', ') + ')' : ''}`);
          else if (!(h.students || []).length && !(h.studentKeys || []).length) add(e, 'r8', `“${t.name}”: ${when}: check the singers`, true);
        });
      });
    }
    // r10: a misc. ensemble equal to a listed one
    if (on('r10') && type.kind === 'misc' && !e.notTraditional) {
      const n = (e.students || []).length;
      libSels.forEach(x => {
        const t = env.title(x.titleId);
        const lit = parseVoicing(t.voicing).filter(l => l.letters);
        fest.types.filter(y => y.kind === 'small' && n >= (Number(y.min) || 0) && n <= (Number(y.max) || 99) && (y.voicing || []).length).forEach(y => {
          if (lit.some(l => y.voicing.some(v => v.toUpperCase() === l.letters))) add(e, 'r10', `May be a ${y.name} (${plural(n, 'singer')}, ${lit[0].letters}): use that event, or tick “Not the traditional voicing”`);
        });
      });
    }
    // r11: entries per school per event type
    if (on('r11')) {
      const per = R.r11.perType || {};
      const max = Number(per[type.id] != null && per[type.id] !== '' ? per[type.id] : R.r11.max) || 0;
      const n = countByType.get(type.id) || 0;
      if (max && n > max) add(e, 'r11', `${type.name}: ${n} entries (limit ${max})`);
    }
  });
  let hard = 0, soft = 0;
  for (const l of ent.values()) l.forEach(f => (f.soft ? soft++ : hard++));
  return { entries: ent, students: stu, hard, soft };
}

// ── The MSHSAA Prescribed Graded Music List (Phase 4b, MiKhoral_Phase4b_PML_Plan.md) ──
// The PML's event names against the starter event types (shown and editable per type: "PML event")
const PML_EVENT_DEFAULTS = {
  'vocal solo': 'Vocal Solo', 'piano solo': 'Piano Solo',
  'ssa trio': 'SSA Trio', 'ssa sextet': 'SSA Sextet', 'ssaa quartet': 'SSAA Quartet', 'ssaa double quartet': 'SSAA Double Quartet',
  'ttb / tbb trio': 'T-B Trio', 'ttb / tbb sextet': 'T-B Sextet', 'ttbb quartet': 'T-B Quartet', 'ttbb double quartet': 'T-B Double Quartet',
  'sab trio': 'SAB Trio', 'sab sextet': 'SAB Sextet', 'satb quartet': 'SATB Quartet', 'satb double quartet': 'SATB Double Quartet',
  'madrigal': 'Madrigal', 'misc. vocal duet': 'Miscellaneous Vocal Ensemble', 'misc. vocal ensemble': 'Miscellaneous Vocal Ensemble'
};
function festDefaultPmlEvent(name) { return PML_EVENT_DEFAULTS[fold(name)] || ''; }
// The columns of a PML sheet, by heading
const PML_HEADS = [
  ['no', /^(pml\s*(#|no\.?|num(ber)?)?|#|number|no\.?)$/], ['title', /^title$/], ['composer', /^composer/], ['arranger', /^arrang/],
  ['event', /event/], ['family', /family/], ['grade', /^(grade|level)/], ['voicing', /^voic/], ['avail', /avail|print|status/]
];
// rows: arrays of cell text (the sheet, or CSV) -> { items:[{ no, title, composer, arranger, event, family, grade, voicing, oop }] } | { error }
function pmlFromRows(rows) {
  let h = -1, map = null;
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const m = {};
    (rows[i] || []).forEach((c, j) => { const k = fold(c); for (const [key, rx] of PML_HEADS) if (m[key] == null && rx.test(k)) { m[key] = j; break; } });
    if (m.title != null && m.no != null) { h = i; map = m; break; }
  }
  if (h < 0) return { error: 'No “PML#” and “Title” columns were found in the first rows.' };
  const items = [];
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const g = k => (map[k] == null ? '' : str(r[map[k]]).trim());
    const no = g('no').replace(/\.0+$/, '').replace(/^#\s*/, '');
    const title = g('title');
    if (!no || !title) continue;
    items.push({ no, title, composer: g('composer'), arranger: g('arranger').replace(/^(arr\.?|ed\.?)\s*/i, ''), event: g('event'), family: g('family'),
      grade: g('grade'), voicing: g('voicing'), oop: /out\s*of\s*print/i.test(g('avail')) });
  }
  if (!items.length) return { error: 'The sheet has the columns but no pieces under them.' };
  return { items, columns: Object.keys(map) };
}
// A title for matching: case, accents, punctuation, (parentheses) and a leading The / A / An off
function pmlTitleKey(s) {
  return fold(s).replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(the|a|an) /, '');
}
// Surnames in a credit: "Mozart, W. A." / "W. A. Mozart" -> mozart; "Vaughan Williams, Ralph" -> vaughan, williams
function pmlSurnames(s) {
  const out = new Set();
  fold(s).replace(/\b(arr|ed|arranged by|edited by)\b\.?/g, ' ').split(/&|\/|;|\band\b|\bwith\b/).forEach(part => {
    part = part.trim();
    if (!part) return;
    const words = part.includes(',') ? part.split(',')[0].split(/\s+/) : [part.split(/\s+/).filter(Boolean).pop() || ''];
    words.forEach(w => { w = w.replace(/[^a-z]/g, ''); if (w.length > 2) out.add(w); });
  });
  return out;
}
// The pieces (one per PML#, with every event it is listed for), by number and by title
function pmlIndex(items) {
  const byNo = new Map(), byTitle = new Map();
  for (const it of items || []) {
    let p = byNo.get(it.no);
    if (!p) {
      p = { no: it.no, title: it.title, composer: it.composer, arranger: it.arranger, grade: it.grade, voicing: it.voicing, family: it.family, oop: false, events: [] };
      byNo.set(it.no, p);
      const k = pmlTitleKey(it.title);
      if (!byTitle.has(k)) byTitle.set(k, []);
      byTitle.get(k).push(p);
    }
    if (it.event && !p.events.includes(it.event)) p.events.push(it.event);
    if (it.oop) p.oop = true;
  }
  return { byNo, byTitle, events: [...new Set((items || []).map(i => i.event).filter(Boolean))] };
}
// PML numbers typed in a Prescribed list field: "3056 TB Qu/DoQu", "#722 SSAA", "18284"
function pmlNumsIn(v) {
  const s = Array.isArray(v) ? v.join(' ') : str(v);
  return [...new Set((s.match(/\b\d{2,6}\b/g) || []))];
}
// A library title against the list: { status:'agree'|'sure'|'review'|'none', pieces, reason }
//   agree: the field already holds a number of a piece with this title
//   sure: one piece with the title and a composer or arranger surname, and no number in the field
//   review: a number that differs, two pieces, the title alone, or a voicing that fits none of the piece's events
function pmlMatch(idx, t) {
  const nums = pmlNumsIn(t.field);
  const cands = idx.byTitle.get(pmlTitleKey(t.title)) || [];
  if (!cands.length) return { status: 'none', pieces: [], reason: '' };
  const agree = cands.filter(p => nums.includes(p.no));
  if (agree.length) return { status: 'agree', pieces: agree, reason: '' };
  const names = new Set([...pmlSurnames(t.composer), ...pmlSurnames(t.arranger)]);
  const good = cands.filter(p => [...pmlSurnames(p.composer), ...pmlSurnames(p.arranger)].some(n => names.has(n)));
  // A title whose voicing fits none of the piece's events (a choral arrangement against a solo listing) is reviewed, not written
  if (good.length === 1 && !nums.length) return pmlVoicingFitsPiece(t.voicing, good[0]) ? { status: 'sure', pieces: good, reason: '' } : { status: 'review', pieces: good, reason: 'voicing' };
  return { status: 'review', pieces: good.length ? good : cands, reason: nums.length ? 'differs' : good.length > 1 ? 'two' : 'title' };
}
// Could the library's voicing be sung in any event the piece is listed for? Unread voicings pass.
function pmlVoicingFitsPiece(libVoicing, p) {
  const lit = parseVoicing(libVoicing);
  if (!lit.length || !p.events.length) return true;
  const types = festStarterTypes();
  // Misc. ensemble takes nearly any voicing: it decides only when it is the piece's only event
  const specific = p.events.filter(ev => !/misc/i.test(ev));
  return (specific.length ? specific : p.events).some(ev => {
    if (/solo/i.test(ev)) return lit.some(l => (l.letters ? l.letters.length : l.parts) <= 1);
    const reqs = [...new Set(types.filter(x => fold(x.pmlEvent) === fold(ev)).flatMap(x => x.voicing))];
    if (!reqs.length) return true;
    // Matching asks for the same voicing (an SATB copy against an SAB listing is another arrangement);
    // a voicing read only as "3-part" or a family is checked as a minimum
    const sorted = v => v.split('').sort().join('');
    if (lit.some(l => l.letters)) return lit.some(l => l.letters && reqs.some(r => /^[SATB]+$/i.test(r) && sorted(r.toUpperCase()) === sorted(l.letters))) || (reqs.some(r => !/^[SATB]+$/i.test(r)) && voicingFits(libVoicing, reqs) !== 'no');
    return voicingFits(libVoicing, reqs) !== 'no';
  });
}
// A festival selection against the list: { on, known:[pieces], unknown:[numbers] }
function pmlSelInfo(sel, titleInfo, idx, code) {
  if (sel.titleId) {
    if (!titleInfo) return { on: false, known: [], unknown: [] };
    if (idx) {
      const nums = pmlNumsIn(titleInfo.pml);
      if (nums.length) {
        const known = nums.map(n => idx.byNo.get(n)).filter(Boolean);
        return { on: known.length > 0 && (!fold(code) || onPml(titleInfo.pml, code)), known, unknown: nums.filter(n => !idx.byNo.has(n)) };
      }
    }
    return { on: onPml(titleInfo.pml, code), known: [], unknown: [] };
  }
  if (idx && sel.pmlNo && idx.byNo.has(sel.pmlNo)) return { on: true, known: [idx.byNo.get(sel.pmlNo)], unknown: [] };
  return { on: !!sel.pml, known: [], unknown: [] };
}

// ── Orders (Phase 5, MiKhoral_Phase5_Plan.md) ─────────────────────────
// The suggested quantity: the choir's size and a spare percentage, rounded up
function suggestedQty(size, sparePct) {
  const n = Math.max(0, Math.floor(Number(size) || 0));
  return n ? Math.ceil(n * (1 + Math.max(0, Number(sparePct) || 0) / 100)) : 0;
}
// Money as typed: "$3.25", "3.25", "1,250" -> 3.25 / 1250 (null if it can't be read)
function parseMoney(v) {
  const s = str(v).replace(/[$,\s]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}
function fmtMoney(n) { return n == null ? '' : '$' + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
// The Pepper page: a Pepper # goes to its item page (jwpepper.com/<n>.item); otherwise the site's search (jwpepper.com/s?q=…)
function pepperUrl(pepperNo, words) {
  const n = (str(pepperNo).match(/\d{4,9}/) || [])[0];
  if (n) return `https://www.jwpepper.com/${n}.item`;
  const q = str(words).replace(/\s+/g, ' ').trim();
  return q ? `https://www.jwpepper.com/s?q=${encodeURIComponent(q).replace(/%20/g, '+')}` : 'https://www.jwpepper.com/';     // the site's search (checked 2026-12-17)
}
// ── Vendors (Phase 5, 2026-12-17): where to buy, and each one's search ─
// item: the page for the vendor's item number, {n}; search: a search, {q}
// words: what goes with the title in a search: 'title' alone, 'credit' (+ arranger or composer), 'voicing' (+ credit + voicing)
const VENDOR_WORDS = ['title', 'credit', 'voicing'];
// Checked on the sites, 2026-12-17
function vendorStarters() {
  return [
    { name: 'J.W. Pepper', item: 'https://www.jwpepper.com/{n}.item', search: 'https://www.jwpepper.com/s?q={q}', words: 'credit' },
    { name: 'earthsongs', item: 'https://earthsongschoralmusic.com/product/{n}/', search: 'https://earthsongschoralmusic.com/?s={q}&post_type=product', words: 'credit' },
    { name: 'Endeavor Music Publishing', item: 'https://endeavormusicpublishing.com/shop?search={n}', search: 'https://endeavormusicpublishing.com/shop?search={q}', words: 'title' },
    { name: 'Sheet Music Plus', item: 'https://www.sheetmusicplus.com/en/product/item-{n}.html', search: 'https://www.sheetmusicplus.com/en/explore?q={q}', words: 'voicing' }
  ];
}
function vendorAddrOk(a) { return /^https?:\/\/[^\s/]+\.[^\s]*$/i.test(str(a).trim()); }
// A file's list (none: the starters); names unique, addresses http(s) or blank
function normalizeVendors(raw) {
  if (!Array.isArray(raw)) return vendorStarters();
  const seen = new Set();
  return raw.filter(v => v && typeof v === 'object').map(v => ({
    name: str(v.name).trim(),
    item: vendorAddrOk(v.item) ? str(v.item).trim() : '',
    search: vendorAddrOk(v.search) ? str(v.search).trim() : '',
    words: VENDOR_WORDS.includes(v.words) ? v.words : 'credit'
  })).filter(v => v.name && !seen.has(fold(v.name)) && seen.add(fold(v.name)));
}
function isPepperName(name) { return /pepper/i.test(str(name)); }
// The search words for a vendor: p = { title, credit, voicing }
function vendorQuery(v, p) {
  const w = [p && p.title];
  if (v.words !== 'title') w.push(p && p.credit);
  if (v.words === 'voicing') w.push(p && p.voicing);
  return w.map(str).filter(Boolean).join(' ').replace(/[,;:()"“”/\\]+/g, ' ').replace(/(^|\s)['‘’`]+/g, '$1').replace(/[‘’`]/g, "'").replace(/\s+/g, ' ').trim();   // ’twas → twas
}
function vendorHome(addr) { try { const u = new URL(str(addr).replace(/\{[nq]\}/g, 'x')); return u.origin + '/'; } catch (_) { return ''; } }
// The address to open: the item page for a number, else a search, else the vendor's home page
function vendorUrl(v, no, p) {
  if (!v) return '';
  const enc = s => encodeURIComponent(s).replace(/%20/g, '+');
  const n = str(no).replace(/\([^)]*\)/g, ' ').trim().replace(/^#\s*/, '').replace(/\s+/g, '');      // "#1307933 (SATB)" → 1307933
  if (n && v.item && v.item.includes('{n}')) return v.item.split('{n}').join(enc(n));
  const q = vendorQuery(v, p);
  if (q && v.search && v.search.includes('{q}')) return v.search.split('{q}').join(enc(q));
  return vendorHome(v.search || v.item);
}

// A line's key for "you own this": title + arranger + voicing, as Import's duplicate check
function ownKey(title, arranger, voicing) { return [title, arranger, voicing].map(x => fold(x)).join('|'); }

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { esc, uid, str, fold, plural, FIELD_TYPES, TYPE_IDS, okType, typeLabel, BUILTIN_ROLES, ROLE_INFO, isBuiltinRole,
    COPY_MODES, starterFields, ROLE_DEFAULTS, guessRole, parseDuration, fmtDuration, parseNumber, parseDate, fmtDate, parseYes,
    splitTags, coerceValue, tidyValue, badValue, isBlank, showValue, csvValue, sortKey, compareKeys, searchTerms, matchesTerms,
    filterKind, rangeNum, filterTest, filterText, parseDelimited, looksLikeHeader, guessType, csvCell, titlesCsv,
    ID_LETTERS_RX, normId, fmtCopyId, parseCopyId, classifyId, idLettersOf, idNumberOf, makeTid, isoToday, perfKey, perfLater, perfShow,
    FEST_KINDS, festKindLabel, festHasStudents, festIsEnsemble, festStarterTypes, FEST_RULES, festStarterRules, nameKey, onPml,
    parseVoicing, voicingMeets, voicingFits, voicingKeyOf, schoolYearOfKey, studentKeyOf, festCheck,
    PML_EVENT_DEFAULTS, festDefaultPmlEvent, pmlFromRows, pmlTitleKey, pmlSurnames, pmlIndex, pmlNumsIn, pmlMatch, pmlVoicingFitsPiece, pmlSelInfo,
    suggestedQty, parseMoney, fmtMoney, pepperUrl, ownKey,
    VENDOR_WORDS, vendorStarters, vendorAddrOk, normalizeVendors, isPepperName, vendorQuery, vendorHome, vendorUrl };
}
