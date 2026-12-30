'use strict';
/* MiKollection packages: other computers, on Home (copies.js does the work).
   Copy for Another Computer, Copy for an Operator, and Bring Back Changes. */
(() => {
  const over = $('copies'), box = $('cBox');
  const call = (what, ...a) => window.miHome.copies(what, ...a);
  const size = n => (n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n >= 1048576 ? Math.round(n / 1048576) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  let busy = false, step = null;

  const button = (text, cls, fn) => { const b = el('button', 'mi-btn' + (cls ? ' ' + cls : ''), text); b.addEventListener('click', fn); return b; };
  const show = (...parts) => box.replaceChildren(...parts.filter(Boolean));
  const open = () => over.classList.add('open');
  function close() { if (busy) return; over.classList.remove('open'); box.replaceChildren(); }
  async function work(fn) {
    if (busy) return;
    busy = true;
    box.classList.add('busy');
    try { await fn(); } catch (err) { console.error('[home] copies:', err); toast('Something went wrong: ' + ((err && err.message) || err)); }
    finally { busy = false; step = null; box.classList.remove('busy'); }
  }
  function progress(title, note) {
    const what = el('div', 'g-sub', 'Starting…'), bar = el('div', 'g-prog'), fill = el('i');
    bar.append(fill);
    show(el('div', 'modal-msg', title), what, bar, el('div', 'g-dim', note));
    step = x => { fill.style.width = Math.round(x.part * 100) + '%'; what.textContent = x.name; };
  }
  function listOf(body, title, items, cls) { if (items && items.length) { body.append(el('h3', cls || '', title)); items.forEach(x => body.append(el('div', 'g-item', x))); } }

  // ── Copy for Another Computer ──
  $('btnCopy').addEventListener('click', () => work(async () => { const s = await call('start'); if (s) { open(); copyForm(s, false); } }));
  // "Copy to: … [Choose…]", for s.place
  function placeLine(s, chosen) {
    const at = el('span', 'g-place', s.place || 'Not chosen yet'), line = el('div', 'g-bar');
    at.title = s.place;
    at.style.flex = '1'; at.style.alignSelf = 'center';
    line.append(el('span', 'mi-label', 'Copy to'), at, button('Choose…', '', () => work(async () => { const p = await call('place'); if (p) { s.place = p; at.textContent = p; at.title = p; chosen(); } })));
    line.firstChild.style.alignSelf = 'center';
    return line;
  }
  function copyForm(s, priv) {
    const choice = (value, title, n, text) => {
      const l = el('label', 'c-pick'), r = el('input');
      r.type = 'radio'; r.name = 'cKind'; r.checked = value === priv;
      r.addEventListener('change', () => { priv = value; });
      l.append(r, el('b', '', title), el('i', '', size(n)), el('span', '', text));
      return l;
    };
    const go = button('Copy', 'mi-btn-go', () => work(() => copy(s, priv))), line = placeLine(s, () => { go.disabled = false; });
    go.disabled = !s.place;
    const foot = el('div', 'modal-btns');
    foot.append(button('Cancel', '', close), go);
    show(el('div', 'modal-msg', 'Copy for Another Computer'),
      el('div', 'g-sub', `The whole folder of “${s.name}” is copied. On the other computer, open the .mikollection file in it. When the copy comes back, use Bring Back Changes.`),
      choice(false, 'Everything', s.sizes.all, s.privateCopy ? 'This is itself a copy without private details, so there are none in it.' : 'Contact details, headshots, attendance and reports go along. Whoever has the copy can see them.'),
      s.privateCopy ? null : choice(true, 'Without private details', s.sizes.private, 'Left out: phone, email and notes from MiKast, sign-in and school ID numbers, headshots, attendance, conflicts, and every app’s reports. Names, roles, measurements, and MiKostume’s notes and photos stay. Changes to MiKast itself can’t be brought back from this copy.'),
      line,
      s.library ? el('div', 'g-note', `The MiKhoral library “${s.library}” isn’t in this folder, so it isn’t copied. The other computer asks where it has it.`) : null, foot);
  }
  async function copy(s, priv) {
    progress('Copying', 'Each copy is checked against its original.');
    const r = await call('copy', { place: s.place, private: priv });
    if (!r || r.canceled || r.error) { copyForm(s, priv); if (r && r.error) toast(r.error); return; }
    const body = el('div', 'g-list');
    if (r.found.length) body.append(el('div', 'g-note g-warn', `A phone number, email or sign-in number from MiKast is also typed in: ${r.found.join(', ')}. It is still in the copy. Take it out there if the copy shouldn’t have it.`));
    listOf(body, 'Not in the copy', r.left);
    const foot = el('div', 'modal-btns');
    foot.append(button('Show the Folder', '', () => call('showCopy')), button('Done', 'mi-btn-go', close));
    show(el('div', 'modal-msg', 'The Copy Is Ready'), el('div', 'g-sub', `${r.count} files, ${size(r.size)}, in ${r.to}${priv ? '. Without private details.' : ''}`), body.childNodes.length ? body : null, foot);
    foot.lastChild.focus();
  }

  // ── Copy for an Operator ──
  const GETS = { mikue: 'With its sounds.', mikallbook: 'With its script, for Operator mode. Without its reports.' };
  $('btnOperator').addEventListener('click', () => work(async () => {
    const s = await call('operator');
    if (!s) return;
    if (!s.files.length) { toast('There is no MiKue or MiKallbook file here yet.'); return; }
    open(); operatorForm(s, 0, null);
  }));
  const usual = (s, d) => new Set(s.files.filter(f => f.inUse && (f.app === 'mikallbook' || d.sound)).map(f => f.key));
  function operatorForm(s, i, keys) {
    keys = keys || usual(s, s.depts[i]);
    const go = button('Copy', 'mi-btn-go', () => work(() => operatorCopy(s, i, keys))), note = el('div', 'g-note');
    const line = placeLine(s, () => tell()), list = el('div');
    const sel = el('select', 'mi-select');
    s.depts.forEach((d, n) => { const o = el('option', '', d.code && d.code !== d.name ? `${d.name} (${d.code})` : d.name); o.value = n; sel.append(o); });
    sel.value = String(i);
    sel.setAttribute('aria-label', 'Operator');
    const tell = () => {
      go.disabled = !s.place || !keys.size;
      note.hidden = !s.depts[i].lights;
      note.textContent = 'MiKonsole’s show file isn’t kept in this folder. If this computer runs the lights, copy that file to it from MiKonsole.';
    };
    const draw = () => {
      list.replaceChildren(...s.files.map(f => {
        const l = el('label', 'c-pick'), c = el('input');
        c.type = 'checkbox'; c.checked = keys.has(f.key);
        c.addEventListener('change', () => { if (c.checked) keys.add(f.key); else keys.delete(f.key); tell(); });
        l.append(c, el('b', '', `${f.appName}: ${f.name}`), el('i', '', size(f.size)), el('span', '', GETS[f.app]));
        return l;
      }));
      tell();
    };
    sel.addEventListener('change', () => { i = Number(sel.value); keys = usual(s, s.depts[i]); draw(); });
    const who = el('div', 'g-bar'), label = el('span', 'mi-label', 'Operator'), foot = el('div', 'modal-btns');
    label.style.alignSelf = 'center';
    who.append(label, sel);
    foot.append(button('Cancel', '', close), go);
    show(el('div', 'modal-msg', 'Copy for an Operator'),
      el('div', 'g-sub', 'For a computer with only the operator’s own app. The rest of the folder stays here, contact details included. Make changes here and copy again: changes made in an operator’s copy can’t be brought back.'),
      who, list, line, note, foot);
    draw();
    sel.focus();
  }
  async function operatorCopy(s, i, keys) {
    const d = s.depts[i];
    progress('Copying', 'Each copy is checked against its original.');
    const r = await call('copyOperator', { place: s.place, keys: [...keys], dept: d.name, mics: d.mics });
    if (!r || r.canceled || r.error) { operatorForm(s, i, keys); if (r && r.error) toast(r.error); return; }
    const body = el('div', 'g-list');
    if (r.found.length) body.append(el('div', 'g-note g-warn', `A phone number, email or sign-in number from MiKast is typed in: ${r.found.join(', ')}. It is in the copy, too.`));
    listOf(body, 'Not found, so not in the copy', r.missing, 'g-warn');
    listOf(body, 'On the operator’s computer', r.files.map(f => `In ${f.appName}, open ${f.rel}`));
    if (r.files.some(f => f.app === 'mikallbook')) body.append(el('div', 'g-item', `In MiKallbook, click Operator and choose ${d.name}. To follow the stage manager: Utilities, Link Computers, Join.`));
    if (d.mics && r.files.some(f => f.app === 'mikallbook')) body.append(el('div', 'g-item', r.mics ? 'The names of the mic wearers go along.' : 'Mic cues show numbers only: no mic plot was found in the linked MiKast file.'));
    const foot = el('div', 'modal-btns');
    foot.append(button('Show the Folder', '', () => call('showCopy')), button('Done', 'mi-btn-go', close));
    show(el('div', 'modal-msg', r.missing.length ? 'Copied, but Something Is Missing' : 'The Copy Is Ready'), el('div', 'g-sub', `${r.count} ${r.count === 1 ? 'file' : 'files'}, ${size(r.size)}, in ${r.to}`), body, foot);
    foot.lastChild.focus();
  }

  // ── Bring Back Changes ──
  const SAYS = {
    there: 'Changed in the copy', here: 'Changed here, not in the copy', both: 'Changed in both', new: 'Only in the copy',
    unknown: 'Different. It isn’t known which was changed.', private: 'Not brought back: that copy has no private details', bad: 'Can’t be read in the copy'
  };
  $('btnBack').addEventListener('click', () => work(async () => {
    open();
    progress('Comparing', 'Sounds and pictures are compared too, so this can take a moment.');
    const c = await call('pick');
    if (!c || c.canceled || c.error) { over.classList.remove('open'); if (c && c.error) toast(c.error); return; }
    backForm(c);
  }));
  function backForm(c) {
    const body = el('div', 'g-list'), rows = c.rows.filter(r => r.state !== 'same'), same = c.rows.length - rows.length;
    const pick = new Map();                  // unit -> 'here' | 'there' | '' (not chosen yet)
    const go = button('', 'mi-btn-go', () => work(() => bring([...pick].filter(([, v]) => v === 'there').map(([k]) => k), c)));
    const count = el('span', 'g-count');
    const tell = () => {
      const open_ = [...pick.values()].filter(v => !v).length, n = [...pick.values()].filter(v => v === 'there').length;
      go.textContent = n ? `Bring Back ${n}` : 'Bring Back';
      go.disabled = !n || open_ > 0;
      count.textContent = open_ ? `Choose for ${open_} more` : '';
    };
    for (const r of rows) {
      const line = el('div', 'c-row'), name = el('div');
      name.append(el('b', '', `${r.appName}: ${r.name}`), el('div', ['both', 'unknown', 'bad'].includes(r.state) ? 'g-warn' : 'g-dim', SAYS[r.state]));
      line.append(name);
      if (r.state === 'private' || r.state === 'bad') { body.append(line); continue; }
      pick.set(r.key, { there: 'there', new: 'there', here: 'here' }[r.state] || '');
      const side = (v, text, at) => {
        const l = el('label'), i = el('input'), t = el('span', '', text);
        i.type = 'radio'; i.name = 'c:' + r.key; i.checked = pick.get(r.key) === v;
        i.addEventListener('change', () => { pick.set(r.key, v); tell(); });
        if (at) t.append(el('small', '', 'saved ' + when(at)));
        l.append(i, t);
        return l;
      };
      line.append(side('here', r.state === 'new' ? 'Leave it out' : 'Keep this one', r.here), side('there', 'Take the copy’s', r.there));
      body.append(line);
    }
    if (!rows.length) body.append(el('div', 'h-none', 'Nothing is different.'));
    if (same) body.append(el('div', 'g-item g-dim', `${same} ${same === 1 ? 'file is' : 'files are'} the same in both.`));
    if (c.gone.length) body.append(el('div', 'g-item g-dim', `Not in the copy, and kept here: ${c.gone.join(', ')}.`));
    const foot = el('div', 'modal-btns');
    foot.append(count, button('Cancel', '', close), go);
    show(el('div', 'modal-msg', 'Bring Back Changes'),
      el('div', 'g-sub', `From ${c.folder}. Each app’s file is taken whole, with its pictures and sounds: two versions aren’t mixed. What is replaced here is kept in this folder, under Replaced.`), body, foot);
    tell();
  }
  async function bring(keys, c) {
    progress('Bringing Back Changes', 'Everything is copied and checked before anything here is replaced.');
    const r = await call('bring', keys);
    if (!r || r.canceled || r.error) { if (r && r.error) { over.classList.remove('open'); toast(r.error); } else backForm(c); return; }
    const body = el('div', 'g-list');
    listOf(body, 'Brought back', r.done);
    listOf(body, 'Not brought back', r.failed, 'g-warn');
    const foot = el('div', 'modal-btns');
    if (r.kept) foot.append(button('Show What Was Replaced', '', () => call('showKept')));
    foot.append(button('Done', 'mi-btn-go', close));
    show(el('div', 'modal-msg', r.failed.length ? 'Brought Back, but Not Everything' : 'Brought Back'),
      el('div', 'g-sub', r.kept ? `What was here before is in ${r.kept}` : 'Nothing here had to be replaced.'), body, foot);
    foot.lastChild.focus();
  }
  window.miHome.onGather(x => { if (step) step(x); });
  over.addEventListener('keydown', e => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); close(); } });
})();
