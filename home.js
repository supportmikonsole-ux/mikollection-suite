'use strict';
/* MiKollection packages: the Home screen */
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

function toast(msg, kind = 'err', ms = 6000) {
  const t = el('div', 'toast ' + kind, msg);
  $('toasts').append(t);
  setTimeout(() => t.remove(), ms);
}

const when = at => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
let last = '';
async function render() {
  const s = await window.miHome.state();
  if (s.notice) { toast(s.notice.text, s.notice.bad ? 'err' : 'ok', Math.min(14000, 3000 + 60 * s.notice.text.length)); delete s.notice; }
  const pr = s.production;
  const key = JSON.stringify(s);
  if (key === last) return;                               // nothing new: keep the focus and scroll where they are
  last = key;
  $('brandFor').textContent = s.name.replace(/^MiKollection\s*/, '');
  const had = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : '';

  // The open production, or the ways to one
  const btn = (text, title, cls, fn) => { const b = el('button', 'mi-btn' + (cls ? ' ' + cls : ''), text); b.title = title; b.dataset.key = 'btn:' + text; b.addEventListener('click', fn); return b; };
  const mac = /Mac/.test(navigator.platform), keys = k => ` (${mac ? '⌘' : 'Ctrl+'}${k})`;
  const newBtn = btn(`New ${s.noun}…`, `One folder for everything in a ${s.noun.toLowerCase()}` + keys('N'), pr ? '' : 'mi-btn-go', () => window.miHome.newProduction());
  const openBtn = btn('Open…', `Open a ${s.noun.toLowerCase()}, or a file from any of the apps` + keys('O'), '', () => window.miHome.browse());
  const gatherBtn = btn('Gather Existing Files…', `Copy files you already have into a ${s.noun.toLowerCase()}’s folder. The originals stay as they are.`, '', () => window.openGather());
  if (pr) {
    const name = el('div', 'h-prod-name');
    name.append(el('b', '', pr.name), el('span', pr.missing ? 'bad' : '', pr.missing ? `The folder can’t be reached: ${pr.folder}` : pr.folder));
    name.title = pr.folder;
    $('prod').replaceChildren(name, newBtn, openBtn, gatherBtn, btn('Close', `Close this ${s.noun.toLowerCase()} and its apps`, '', () => window.miHome.closeProduction()));
  } else $('prod').replaceChildren(newBtn, openBtn, gatherBtn);
  $('prod').classList.toggle('on', !!pr);
  $('btnCopy').hidden = $('btnBack').hidden = !pr || pr.missing;
  $('btnOperator').hidden = !pr || pr.missing || !pr.files.some(f => f.app === 'mikue' || f.app === 'mikallbook');
  $('btnSaveAll').disabled = !s.apps.some(a => a.unsaved);

  $('apps').replaceChildren(...s.apps.map(a => {
    const b = el('button', 'h-app');
    b.dataset.key = 'app:' + a.id;
    b.style.setProperty('--a', a.tint[0]);
    b.style.setProperty('--b', a.tint[1]);
    const img = el('img'); img.src = a.icon; img.alt = ''; img.draggable = false;
    const st = el('span', 'h-state' + (a.unsaved ? ' unsaved' : ''));
    if (a.open) st.append(el('i'), el('span', '', a.unsaved ? 'Open, unsaved changes' : 'Open'));
    // With a production open: the file this app opens on
    let about = a.about;
    if (pr) {
      const mine = pr.files.filter(f => f.app === a.id), f = mine.find(x => x.path === pr.uses[a.id]);
      const lib = pr.library && pr.library.app === a.id ? pr.library : null;
      about = f ? `${f.name}${mine.length > 1 ? ` (1 of ${mine.length})` : ''}` : lib ? (lib.lost ? `${lib.name}: not found` : 'No library chosen') : 'Not started';
      b.title = f ? `${f.name}, saved ${when(f.at)}` : lib ? (lib.lost ? 'Click to say where it is on this computer' : 'Click to choose the library this year uses') : `${a.name} has no file in this ${s.noun.toLowerCase()} yet`;
    }
    b.append(img, el('span', 'h-name', a.name), el('span', 'h-about', about), st);
    b.addEventListener('click', () => window.miHome.open(a.id));
    return b;
  }));

  const fileRow = r => {
    const b = el('button', 'h-rec');
    b.dataset.key = 'file:' + r.path;
    b.title = r.path;
    const img = el('img'); img.src = (s.apps.find(a => a.id === r.app) || {}).icon || ''; img.alt = '';
    b.append(img, el('span', 'h-rec-name', r.name), el('span', 'h-rec-app', r.appName), el('span', 'h-rec-dir', pr ? (r.who ? `Open on ${r.who} · ` : r.dup ? 'A second version, from syncing? · ' : '') + 'Saved ' + when(r.at) : r.folder));
    if (pr && (r.who || r.dup)) b.classList.add('note');
    b.addEventListener('click', async () => {
      const res = await window.miHome.openFile(r.path);
      if (res && res.error) { toast(res.error); render(); }
    });
    return b;
  };
  const prodRow = p => {
    const b = el('button', 'h-rec prod');
    b.dataset.key = 'prod:' + p.path;
    b.title = p.path;
    b.append(el('span', 'h-rec-name', p.name), el('span', 'h-rec-dir', p.folder));
    b.addEventListener('click', async () => {
      const res = await window.miHome.openProduction(p.path);
      if (res && res.error) { toast(res.error); render(); }
    });
    return b;
  };
  const list = [];
  const group = (title, rows, none) => { if (rows.length || none) list.push(el('h2', '', title), ...(rows.length ? rows : [el('div', 'h-none', none)])); };
  if (pr) {
    group(`In this ${s.noun.toLowerCase()}`, pr.files.map(fileRow), pr.missing ? 'Nothing can be listed until the folder can be reached.' : 'Nothing yet. Open an app above: the first Save puts its file here.');
    if (pr.library && !pr.missing) {
      const line = el('div', 'h-lib');
      line.append(el('span', '', pr.library.lost ? `The library “${pr.library.name}” isn’t found on this computer.` : pr.library.name ? 'The MiKhoral library is kept outside this folder.' : 'No MiKhoral library chosen yet.'),
        btn(pr.library.lost ? 'Find Library…' : pr.library.name ? 'Change Library…' : 'Choose Library…', 'The library stays where it is', '', () => window.miHome.library()));
      if (pr.library.name && !pr.library.lost) list.push(line); else list.splice(1, 0, line);      // something to do: at the top
    }
  }
  else {
    group(`Recent ${s.noun.toLowerCase()}s`, s.productions.map(prodRow));
    group('Recent files', s.recents.map(fileRow), 'Nothing yet. Files you open or save in any of the apps are listed here.');
  }
  $('recents').replaceChildren(...list);
  if (had) { const f = [...document.querySelectorAll('[data-key]')].find(x => x.dataset.key === had); if (f) f.focus(); }
}

const refresh = () => render().catch(err => console.error('[home]', err));
$('btnSaveAll').addEventListener('click', () => window.miHome.saveAll());
$('btnExit').addEventListener('click', () => window.miHome.exit());
window.miHome.onChange(refresh);
window.addEventListener('focus', refresh);
refresh();
