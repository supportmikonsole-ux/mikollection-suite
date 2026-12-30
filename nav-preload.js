'use strict';
/**
 * MiKollection packages: the tabs.
 *
 * Added by the package to each app's main window (never to the standalone
 * apps, their manuals or their printouts). Closed, it is a brass handle on the
 * frame at the lower left; a click opens Home and one tab per app. It lives in
 * its own shadow root, so neither it nor the app can restyle the other.
 *
 * Hidden in Show and Operator modes (Mike, 2026-12-22): Go To in the menu bar
 * and Ctrl+0…9 still work there.
 */
const { contextBridge, ipcRenderer } = require('electron');

const arg = process.argv.find(a => a.startsWith('--mi-nav='));
if (arg && process.isMainFrame !== false) {
  const me = arg.slice('--mi-nav='.length);
  contextBridge.exposeInMainWorld('miPackage', {
    exitInfo: () => ipcRenderer.invoke('mi-nav:exit-info'),            // for the Exit question (tool-host.js)
    production: () => ipcRenderer.invoke('mi-nav:production'),          // the open production: { name, mikast: { name, id }, library }, or null (page-add/)
    linkNext: (id) => ipcRenderer.invoke('mi-nav:link-next', String(id || '')),   // the next window for choosing that app's file answers with the production's; '' = no more
    fileChanged: () => ipcRenderer.invoke('mi-nav:file-changed')       // changed by something else since it was read: no quiet saving (page-add)
  });
  window.addEventListener('DOMContentLoaded', () => build(me), { once: true });
}

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.wrap { font-family: 'Libre Franklin', 'Segoe UI', sans-serif; user-select: none; -webkit-user-select: none; }
button { font: inherit; cursor: pointer; padding: 0; margin: 0; }
.handle { display: block; width: 18px; height: 76px; border: 1px solid #1a1206; border-left: 0; border-radius: 0 7px 7px 0;
  background: linear-gradient(90deg, #ecd08a, #c9a24a 45%, #8c6a26); color: #2a1b07; font-size: 22px; font-weight: 700; line-height: 1;
  box-shadow: 1px 2px 5px rgba(0,0,0,0.65); }
.handle:hover { background: linear-gradient(90deg, #fbe6ae, #dab560 45%, #a07c30); }
.tabs { display: none; flex-direction: column; align-items: flex-start; gap: 4px; }
.open .tabs { display: flex; }
.open .handle { display: none; }
.tab { display: flex; align-items: center; gap: 11px; width: 190px; height: 48px; padding: 0 13px 0 11px; text-align: left;
  border: 1px solid rgba(0,0,0,0.75); border-left: 0; border-radius: 0 9px 9px 0; color: #f0e8d0; font-size: 17px; font-weight: 600;
  background: linear-gradient(180deg, var(--a), var(--b)); box-shadow: inset 0 1px 0 rgba(255,255,255,0.22), 2px 3px 9px rgba(0,0,0,0.7); }
.tab:hover { filter: brightness(1.22); }
.tab.cur { width: 214px; outline: 2px solid #ecd08a; outline-offset: -1px; }
.tab img { width: 30px; height: 30px; flex-shrink: 0; }
.tab.home { height: 38px; color: #2a1b07; --a: #ecd08a; --b: #a5803a; }
.tab.home svg { width: 20px; height: 20px; margin: 0 5px; flex-shrink: 0; }
.dot { margin-left: auto; width: 10px; height: 10px; border-radius: 50%; background: rgba(0,0,0,0.42); border: 1px solid rgba(0,0,0,0.5); flex-shrink: 0; }
.dot.open { background: #90d090; }
.dot.unsaved { background: #ffb340; }
@media print { .wrap { display: none; } }
`;

function build(me) {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const hostEl = el('div');
  hostEl.id = 'miNavHost';
  // Over the start screen (900), under every question and dialog (1000 and up)
  hostEl.style.cssText = 'position:fixed;left:0;bottom:22px;z-index:901;';
  const root = hostEl.attachShadow({ mode: 'closed' });
  const style = el('style');
  style.textContent = CSS;
  const wrap = el('div', 'wrap');
  const tabs = el('div', 'tabs');
  const handle = el('button', 'handle', '›');
  handle.title = 'Go to another app';
  handle.setAttribute('aria-label', 'Go to another app');
  handle.tabIndex = -1;                                   // Tab and Space stay the app's own
  wrap.append(tabs, handle);
  root.append(style, wrap);

  // A press here must not take the cursor out of a text box in the app
  root.addEventListener('mousedown', e => e.preventDefault());

  let isOpen = false;
  function close() { if (!isOpen) return; isOpen = false; wrap.classList.remove('open'); }
  function draw(list) {
    tabs.textContent = '';
    const home = el('button', 'tab home');
    home.tabIndex = -1;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', 'M2.5 10 10 3l7.5 7M5 8.5V17h3.6v-4.6h2.8V17H15V8.5');
    p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '1.8'); p.setAttribute('stroke-linejoin', 'round'); p.setAttribute('stroke-linecap', 'round');
    svg.append(p);
    home.append(svg, el('span', '', 'Home'));
    home.addEventListener('click', () => { close(); ipcRenderer.send('mi-nav:go', 'home'); });
    tabs.append(home);
    for (const x of list) {
      const b = el('button', 'tab' + (x.id === me ? ' cur' : ''));
      b.tabIndex = -1;
      b.style.setProperty('--a', x.tint[0]);
      b.style.setProperty('--b', x.tint[1]);
      const img = el('img');
      img.src = x.icon; img.alt = ''; img.draggable = false;
      const dot = el('span', 'dot' + (x.unsaved ? ' unsaved' : x.open ? ' open' : ''));
      const state = x.unsaved ? 'open, unsaved changes' : x.open ? 'open' : 'not open';
      b.title = `${x.name}: ${state}`;
      b.append(img, el('span', '', x.name), dot);
      b.addEventListener('click', () => { close(); if (x.id !== me) ipcRenderer.send('mi-nav:go', x.id); });
      tabs.append(b);
    }
  }
  async function open() {
    let list;
    try { list = await ipcRenderer.invoke('mi-nav:list'); } catch (_) { return; }
    if (!Array.isArray(list) || hostEl.style.display === 'none') return;
    draw(list);
    isOpen = true;
    wrap.classList.add('open');
  }
  handle.addEventListener('click', open);

  // Closes on a click anywhere else, Esc, or leaving the window
  window.addEventListener('pointerdown', e => { if (isOpen && !e.composedPath().includes(hostEl)) close(); }, true);
  window.addEventListener('keydown', e => {
    if (!isOpen) return;
    close();
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); }      // MiKue: Esc is Stop All
  }, true);
  window.addEventListener('blur', close);

  // Show and Operator modes: no handle near GO
  const byMode = () => {
    const c = document.body.classList;
    const hide = c.contains('show-mode') || c.contains('operator-mode');
    hostEl.style.display = hide ? 'none' : '';
    if (hide) close();
  };
  new MutationObserver(byMode).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  byMode();
  document.body.append(hostEl);
}
