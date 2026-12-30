'use strict';
/* MiKollection packages: Gather Existing Files, on Home (gather.js does the work).
   Three steps: choose the files, check what will happen, and what was done. */
(() => {
  const over = $('gather'), box = $('gBox');
  const call = (what, ...a) => window.miHome.gather(what, ...a);
  const size = n => (n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n >= 1048576 ? Math.round(n / 1048576) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  let g = null;                            // what the window knows while it is open
  let busy = false;

  const button = (text, cls, fn) => { const b = el('button', 'mi-btn' + (cls ? ' ' + cls : ''), text); b.addEventListener('click', fn); return b; };
  function show(...parts) { box.replaceChildren(...parts.filter(Boolean)); }
  function close() { if (busy) return; over.classList.remove('open'); g = null; box.replaceChildren(); }
  async function work(fn) {                // one thing at a time
    if (busy) return;
    busy = true;
    box.classList.add('busy');
    try { await fn(); } catch (err) { console.error('[home] gather:', err); toast('Something went wrong: ' + ((err && err.message) || err)); }
    finally { busy = false; box.classList.remove('busy'); }
  }

  window.openGather = () => work(async () => {
    const s = await call('start');
    if (!s) return;
    g = { ...s, ticked: new Set(), into: s.current ? 'current' : 'new', name: '', named: false, filter: '' };
    over.classList.add('open');
    choose();
  });

  // ── 1. Choose ──
  const noun = () => g.noun.toLowerCase();
  // Which files go with the ticked ones: linked to one, or one is linked to it
  function linked(it) {
    if (g.ticked.has(it.path) || !g.ticked.size) return false;
    const same = (l, x) => l.app === x.app && (l.id ? l.id === x.id : l.path.toLowerCase() === x.path.toLowerCase());
    return g.items.some(x => g.ticked.has(x.path) && (x.links.some(l => same(l, it)) || it.links.some(l => same(l, x))));
  }
  function choose() {
    const list = el('div', 'g-list');
    const go = button('Next…', 'mi-btn-go', () => work(check));
    const count = el('span', 'g-count');
    const nameIn = el('input', 'mi-input');
    nameIn.placeholder = `Name of the ${noun()}`;
    nameIn.maxLength = 80;
    nameIn.value = g.name;
    const ready = () => {
      count.textContent = g.ticked.size ? `${plural(g.ticked.size, 'file')} chosen` : 'Tick the files that belong together. “Linked” ones use, or are used by, what you ticked.';
      go.disabled = !g.ticked.size || (g.into === 'new' && !g.name.trim());
    };
    function rows() {
      const top = list.scrollTop, had = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.path : '';
      const q = g.filter.trim().toLowerCase(), out = [];
      let app = '';
      for (const it of g.items) {
        if (q && !g.ticked.has(it.path) && !(it.name + ' ' + it.folder).toLowerCase().includes(q)) continue;
        if (it.app !== app) { app = it.app; out.push(el('h3', '', it.appName)); }
        const r = el('label', 'g-row' + (it.bad ? ' bad' : ''));
        r.title = it.path;
        const c = el('input');
        c.type = 'checkbox'; c.checked = g.ticked.has(it.path); c.disabled = it.bad; c.dataset.path = it.path;
        c.addEventListener('change', () => {
          if (c.checked) g.ticked.add(it.path); else g.ticked.delete(it.path);
          if (!g.named) { const f = g.items.find(x => g.ticked.has(x.path)); g.name = f ? f.name : ''; nameIn.value = g.name; }
          rows(); ready();
        });
        const tag = it.bad ? 'Can’t be read' : [it.kind, linked(it) ? 'linked' : ''].filter(Boolean).join(' · ');
        r.append(c, el('b', '', it.name), el('span', 'g-tag' + (!it.bad && linked(it) ? ' on' : ''), tag), el('span', 'g-when', when(it.at)), el('span', 'g-dir', it.folder));
        out.push(r);
      }
      list.replaceChildren(...(out.length ? out : [el('div', 'h-none', q ? 'No file matches that.' : 'No files found yet. Use Look in a Folder…')]));
      list.scrollTop = top;
      if (had) { const f = [...list.querySelectorAll('input')].find(x => x.dataset.path === had); if (f) f.focus(); }
    }

    const find = el('input', 'mi-input');
    find.placeholder = 'Filter by name or folder';
    find.value = g.filter;
    find.addEventListener('input', () => { g.filter = find.value; rows(); });
    const bar = el('div', 'g-bar');
    bar.append(find, button('Look in a Folder…', '', () => work(async () => {
      const r = await call('addFolder');
      if (!r) return;
      g.items = r.items;
      rows();
      toast(r.added > 0 ? `${plural(r.added, 'more file')} found` : 'No other files there', 'ok');
    })));

    // Where they go
    const dest = el('div', 'g-dest');
    const radio = (value, text) => {
      const l = el('label'), r = el('input');
      r.type = 'radio'; r.name = 'gInto'; r.checked = g.into === value;
      r.addEventListener('change', () => { g.into = value; choose(); });
      l.append(r, el('span', '', text));
      return l;
    };
    if (g.current) { const two = el('div', 'g-into'); two.append(radio('current', `Into “${g.current}”`), radio('new', `Into a new ${noun()}`)); dest.append(two); }
    if (g.into === 'new') {
      nameIn.addEventListener('input', () => { g.name = nameIn.value; g.named = !!g.name.trim(); ready(); });
      const at = el('span', 'g-place', g.place);
      at.title = g.place;
      const line = el('div', 'g-new');
      line.append(el('span', 'mi-label', 'Name'), nameIn, el('span', 'mi-label', 'In'), at, button('Change…', '', () => work(async () => { const p = await call('place'); if (p) { g.place = p; at.textContent = p; at.title = p; } })));
      dest.append(line);
    }
    const foot = el('div', 'modal-btns');
    foot.append(count, button('Cancel', '', close), go);
    show(el('div', 'modal-msg', 'Gather Existing Files'),
      el('div', 'g-sub', `The files you tick are copied into one ${noun()}’s folder, each with its pictures, sounds and reports. The originals stay as they are.${g.library ? ' Your MiKhoral library isn’t copied: it goes on from year to year.' : ''}`),
      bar, list, dest, foot);
    rows();
    ready();
  }

  // ── 2. Check ──
  async function check() {
    const paths = g.items.filter(it => g.ticked.has(it.path)).map(it => it.path);
    const p = await call('plan', paths, g.into);
    if (!p) return;
    const good = p.files.filter(f => !f.error);
    const body = el('div', 'g-list');
    const pick = {};                       // MiKostume file -> { stage, map }
    const go = button(`Copy ${plural(good.length, 'File')}`, 'mi-btn-go', () => work(() => copy(good.map(f => f.path), pick)));

    body.append(el('h3', '', 'What is copied'));
    for (const f of p.files) {
      const r = el('div', 'g-item');
      const app = g.items.find(it => it.path === f.path);
      r.append(el('b', '', `${app ? app.appName : ''}: ${f.name}`), el('span', '', f.error || `${f.count ? `with ${plural(f.count, 'other file')}, ` : ''}${size(f.size)}`));
      if (f.missing && f.missing.length) r.append(el('div', 'g-warn', `Missing already, so not copied: ${f.missing.slice(0, 6).join(', ')}${f.missing.length > 6 ? ` and ${f.missing.length - 6} more` : ''}`));
      if (f.left && f.left.length) r.append(el('div', 'g-dim', `In its folder but not used by it, so not copied: ${f.left.slice(0, 6).join(', ')}${f.left.length > 6 ? ` and ${f.left.length - 6} more` : ''}`));
      if (f.error) r.classList.add('bad');
      body.append(r);
    }
    p.notes.forEach(n => body.append(el('div', 'g-note', n)));
    p.scenes.forEach(s => body.append(scenesCard(s, pick, () => { go.disabled = !good.length || Object.values(pick).some(x => x.twice); })));

    const foot = el('div', 'modal-btns');
    foot.append(el('span', 'g-count', `${size(p.total)} in all`), button('Back', '', () => { if (!busy) choose(); }), go);
    show(el('div', 'modal-msg', 'Check Before Copying'),
      el('div', 'g-sub', g.into === 'current' ? `Into “${g.current}”.` : `Into a new folder: ${g.name.trim()}, in ${g.place}`), body, foot);
    go.disabled = !good.length || Object.values(pick).some(x => x.twice);
  }

  // MiKostume was linked to another version of the MiStage file: which scene is which
  function scenesCard(s, pick, changed) {
    const card = el('div', 'g-card');
    const word = n => plural(n, s.word);
    const which = el('select', 'mi-select');
    s.stages.forEach((st, i) => { const o = el('option', '', `${st.name} (saved ${when(st.at)})`); o.value = String(i); which.append(o); });
    const none = el('option', '', 'Don’t link to MiStage'); none.value = ''; which.append(none);
    const table = el('div', 'g-scenes'), said = el('div', 'g-dim');
    function draw() {
      const st = which.value === '' ? null : s.stages[+which.value];
      const me = pick[s.file] = { stage: st ? st.path : '', map: {}, twice: false };
      table.replaceChildren();
      if (!st) { said.textContent = `Its ${word(s.scenes.length)} stay as if typed in MiKostume, with their looks.`; changed(); return; }
      const sels = [];
      const tell = () => {
        const n = {};
        sels.forEach(x => { if (x.sel.value) n[x.sel.value] = (n[x.sel.value] || 0) + 1; });
        me.twice = Object.values(n).some(v => v > 1);
        sels.forEach(x => {
          me.map[x.id] = x.sel.value;
          const twice = n[x.sel.value] > 1;
          x.note.textContent = twice ? 'Chosen twice' : !x.sel.value ? 'Stays as if typed' : x.guess && x.sel.value === x.guess ? 'Please check' : '';
          x.note.className = 'g-mark' + (twice ? ' bad' : '');
        });
        const fresh = st.items.filter(it => !n[it.mid]).length;
        said.textContent = me.twice ? `The same MiStage ${s.word} is chosen twice. Each can be used once.`
          : `Every look stays on its ${s.word}. Names and order follow MiStage${fresh ? `, and ${word(fresh)} not matched here ${fresh === 1 ? 'is' : 'are'} added` : ''}.`;
        said.classList.toggle('g-warn', me.twice);
        changed();
      };
      table.append(el('span', 'g-th', `In MiKostume`), el('span', 'g-th', `In ${st.name}`), el('span'));
      // The ones to look at come first
      const order = s.scenes.slice().sort((a, b) => rank(st.match[a.id]) - rank(st.match[b.id]));
      for (const sc of order) {
        const m = st.match[sc.id], sel = el('select', 'mi-select'), note = el('span');
        const o0 = el('option', '', '(none)'); o0.value = ''; sel.append(o0);
        st.items.forEach(it => { const o = el('option', '', it.act && new Set(st.items.map(x => x.act)).size > 1 ? `${it.act} › ${it.name}` : it.name); o.value = it.mid; sel.append(o); });
        sel.value = m ? m.mid : '';
        sel.setAttribute('aria-label', `MiStage ${s.word} for ${sc.name}`);
        sel.addEventListener('change', tell);
        sels.push({ id: sc.id, sel, note, guess: m && !m.sure ? m.mid : '' });
        const nm = el('span', 'g-sc', sc.name);
        if (sc.looks) nm.append(el('i', '', ` · ${plural(sc.looks, 'look')}`));
        nm.title = [sc.act, sc.name].filter(Boolean).join(' › ');
        table.append(nm, sel, note);
      }
      tell();
    }
    const rank = m => (!m ? 0 : m.sure ? 2 : 1);
    which.addEventListener('change', draw);
    const top = el('div', 'g-which');
    top.append(el('span', 'mi-label', 'Link to'), which);
    card.append(el('b', '', `MiKostume “${s.name}”: match its ${s.word}s`),
      el('div', 'g-dim', `It is linked to another MiStage file, “${s.from}”. The one you chose has its own ${s.word}s, so each has to be matched once.`), top, table, said);
    draw();
    return card;
  }

  // ── 3. Copy, and what was done ──
  async function copy(paths, scenes) {
    const bar = el('div', 'g-prog'), fill = el('i'), what = el('div', 'g-sub', 'Starting…');
    bar.append(fill);
    const back = [...box.childNodes];
    show(el('div', 'modal-msg', 'Copying'), what, bar, el('div', 'g-dim', 'Each copy is checked against its original.'));
    g.step = x => { fill.style.width = Math.round(x.part * 100) + '%'; what.textContent = x.name; };
    const r = await call('run', { paths, scenes, into: g.into, current: g.current, name: g.name.trim(), place: g.place });
    g.step = null;
    if (!r || r.canceled || r.error) { show(...back); if (r && r.error) toast(r.error); return; }
    const body = el('div', 'g-list');
    const group = (title, list, cls) => { if (list.length) { body.append(el('h3', cls || '', title)); list.forEach(x => body.append(el('div', 'g-item', x))); } };
    const nameOf = id => (g.items.find(it => it.app === id) || {}).appName || id;
    group('Copied', r.done.map(d => `${nameOf(d.app)}: ${d.name}${d.count ? `, with ${plural(d.count, 'other file')}` : ''}`));
    group('Not copied', r.failed, 'g-warn');
    group('Missing before the copying', r.missing);
    group('Left where they are', r.left);
    const foot = el('div', 'modal-btns');
    foot.append(button('Done', 'mi-btn-go', close));
    show(el('div', 'modal-msg', r.failed.length ? 'Copied, but not everything' : 'Everything Is Copied'),
      el('div', 'g-sub', `“${r.name}” is open, in ${r.folder}. From now on open it here: changes made in the originals don’t come along.`), body, foot);
    foot.querySelector('.mi-btn-go').focus();
  }
  window.miHome.onGather(x => { if (g && g.step) g.step(x); });

  over.addEventListener('keydown', e => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); close(); } });
})();
