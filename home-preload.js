'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('miHome', {
  state:    ()   => ipcRenderer.invoke('mi-home:state'),              // { name, noun, apps: [...], recents: [...], production, productions: [...], notice }
  open:     (id) => ipcRenderer.send('mi-nav:go', String(id || '')),
  openFile: (p)  => ipcRenderer.invoke('mi-home:open-file', String(p || '')),
  browse:   ()   => ipcRenderer.invoke('mi-home:browse'),             // Open File…
  newProduction:   ()  => ipcRenderer.invoke('mi-home:new-production'),
  openProduction:  (p) => ipcRenderer.invoke('mi-home:open-production', String(p || '')),   // from the list of recent ones
  closeProduction: ()  => ipcRenderer.invoke('mi-home:close-production'),
  gather:   (what, ...a) => ipcRenderer.invoke('mi-home:gather', String(what || ''), ...a),   // home-gather.js
  copies:   (what, ...a) => ipcRenderer.invoke('mi-home:copies', String(what || ''), ...a),   // home-copies.js
  onGather: (cb) => { if (typeof cb === 'function') ipcRenderer.on('mi-home:gathering', (_e, x) => cb(x)); },
  library:  ()   => ipcRenderer.invoke('mi-home:library'),            // choose or find the school year's MiKhoral library
  saveAll:  ()   => ipcRenderer.invoke('mi-home:save-all'),
  exit:     ()   => ipcRenderer.send('mi-home:exit'),
  onChange: (cb) => { if (typeof cb === 'function') ipcRenderer.on('mi-home:changed', () => cb()); }
});
