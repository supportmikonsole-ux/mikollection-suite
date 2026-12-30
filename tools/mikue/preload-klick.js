'use strict';

/**
 * MiKue: preload for the Klick View window (MiKlick)
 *   window.miklick.onState(cb)   -> what to show, sent by the main window
 *   window.miklick.command(m)    -> a button or key pressed here, e.g. { cmd: 'bar', dir: -1 }
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('miklick', {
  onState: (cb) => { if (typeof cb === 'function') ipcRenderer.on('klick:state', (_e, s) => cb(s)); },
  command: (m)  => ipcRenderer.send('klick:command', m && typeof m === 'object' ? m : { cmd: String(m) })
});
