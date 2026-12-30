'use strict';

/*
 * MiKast: preload for the Sign-in Screen, the kiosk page in a window on this
 * computer (signin-main.js, 2026-12-23). It can ask for the same three things
 * a kiosk on the network can, and close itself. Nothing else.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('miSignin', {
  call:     (path, body) => ipcRenderer.invoke('kiosk:call', String(path || ''), body ? { number: String(body.number || ''), pick: String(body.pick || '') } : null),
  needsPin: ()           => ipcRenderer.invoke('kiosk:needs-pin'),
  close:    (pin)        => ipcRenderer.invoke('kiosk:close', String(pin || '')),
  onAskClose: (cb) => { if (typeof cb === 'function') ipcRenderer.on('kiosk:ask-close', () => cb()); }
});
