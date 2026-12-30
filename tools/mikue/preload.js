'use strict';

/**
 * MiKue: Electron preload
 * Narrow bridge from the page to the main process (contextIsolation on).
 *
 *   window.micue.openShow()                 -> { canceled } | { show, showPath, missing[] }
 *   window.micue.saveShow(show, showPath?)  -> { canceled } | { showPath, pathMap }
 *   window.micue.pickAudio()                -> [absolute paths]
 *   window.micue.readMedia(path)            -> ArrayBuffer
 *   window.micue.pathForFile(File)          -> absolute path (drag and drop)
 *   window.micue.setTitle(text)
 *   window.micue.copyText(text)             -> clipboard
 *   window.micue.freesound.status/setKey/search/fetch
 *   window.micue.remote.*                   -> MiKallbook remote control (port 8090)
 *   window.micue.openManual()               -> the User Manual in its own window
 *   window.micue.klick.open({background})   -> the Klick View window (MiKlick)
 *   window.micue.klick.state(s)             -> what the Klick View shows
 *   window.micue.klick.onCommand(cb)        -> buttons/keys pressed in the Klick View
 *   window.micue.quit()                     -> quit without asking
 *   window.micue.onCloseRequest(cb)         -> window close button / Alt+F4
 */

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('micue', {
  openShow:   ()                 => ipcRenderer.invoke('show:open'),
  recents:    ()               => ipcRenderer.invoke('show:recents'),     // start screen: [{ path, name, kind, folder }]
  openPath:   (p)              => ipcRenderer.invoke('show:openPath', p),  // one of them
  saveShow:   (show, showPath)   => ipcRenderer.invoke('show:save', show, showPath || null),
  pickAudio:  ()                 => ipcRenderer.invoke('media:pick'),
  readMedia:  (p)                => ipcRenderer.invoke('media:read', p),
  pathForFile:(file)             => { try { return webUtils.getPathForFile(file); } catch (_) { return ''; } },
  setTitle:   (t)                => ipcRenderer.send('app:title', String(t || 'MiKue')),
  copyText:   (t)                => ipcRenderer.send('app:copy', String(t || '')),
  freesound: {
    status:  ()      => ipcRenderer.invoke('fs:status'),
    setKey:  (k)     => ipcRenderer.invoke('fs:setKey', k),
    search:  (q)     => ipcRenderer.invoke('fs:search', q),
    fetch:   (item)  => ipcRenderer.invoke('fs:fetch', item)
  },
  remote: {
    info:      ()   => ipcRenderer.invoke('remote:info'),
    onRequest: (cb) => { if (typeof cb === 'function') ipcRenderer.on('remote:request', (_e, m) => cb(m)); },
    respond:   (id, result) => ipcRenderer.send('remote:result', { id, result }),
    onState:   (cb) => { if (typeof cb === 'function') ipcRenderer.on('remote:state', (_e, m) => cb(m)); }
  },
  openManual: ()                 => ipcRenderer.send('app:manual'),
  version:    ()               => ipcRenderer.invoke('app:version'),   // About: app.getVersion()
  permLog:    ()                 => ipcRenderer.invoke('app:permLog'),
  klick: {
    open:      (o)  => ipcRenderer.send('klick:open', o || {}),
    state:     (s)  => ipcRenderer.send('klick:state', s),
    onCommand: (cb) => { if (typeof cb === 'function') ipcRenderer.on('klick:command', (_e, m) => cb(m)); }
  },
  quit:       ()                 => ipcRenderer.send('app:quit'),
  onCloseRequest: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('app:close-request', () => cb());
  },
  platform: process.platform
});

// Menu bar (2026-11-20): the Utilities dropdown copied into the window's menu
// bar, and a file double-clicked to start the app. See mi-menubar.js.
contextBridge.exposeInMainWorld('miMenuBar', {
  setUtil:     (items) => ipcRenderer.send('menubar:util', Array.isArray(items) ? items : []),
  takePending: ()      => ipcRenderer.invoke('menubar:take-pending')
});
