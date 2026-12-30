'use strict';

/*
 * MiStage: Electron preload. The page's only way to the computer:
 *   window.mistage.openEns()                  -> { canceled } | { error } | { ens, ensPath }
 *   window.mistage.openPath(path)             -> { error } | { ens, ensPath }   (a path on the recent list only)
 *   window.mistage.recents()                  -> [{ path, name, kind, folder }]  (the start screen, Phase 7)
 *   window.mistage.saveEns(ens, ensPath?)     -> { canceled } | { error } | { ensPath }
 *   window.mistage.importPick()               -> { canceled } | { error } | { name, text }
 *   window.mistage.mikast.pick(title)         -> { canceled } | { error } | { path, prod }  (read only)
 *   window.mistage.mikast.read(path)          -> { missing } | { error } | { prod }
 *   window.mistage.mikhoral.pick(ensPath)     -> { canceled } | { path, rel }  (a .mikhoral library, read only)
 *   window.mistage.mikhoral.read(ensPath, { path, rel }) -> { ok, library, programs } | { ok:false, message }
 *     prod: { id, name, savedAt, measUnit, groups:[{id,name}], people:[{id, first, last, section, role, billing, height (MiKast's text), groups[], active}] }
 *   window.mistage.attend.read(paths) / watch(paths) -> [{ path, prodId, name, savedAt, hasLink, calls:[{id, date, kind, start, end, show, called[]}],
 *                                          att:{ callId:{ personId:{ s, at } } }, attError } | { path, missing } | { path, error }]
 *   window.mistage.attend.unwatch(); onData(cb)  (MiKast sign-ins for the Attendance view and grid, read only, 2026-12-01)
 *   window.mistage.reports.saveText(text, ensPath, fileName) -> { path } | { error }  (<Ensemble>/reports/)
 *   window.mistage.reports.savePdf(html, ensPath, fileName) -> { path } | { error }  (<Ensemble>/reports/, Phase 5)
 *   window.mistage.share.savePdf(html, ensPath, fileName) -> { path } | { error }  (<Ensemble>/share/, sharing)
 *   window.mistage.share.savePng(dataUrl, ensPath, fileName) -> { path } | { error }  (the QR code picture)
 *   window.mistage.reports.open(path) / reveal(path)   (reports/, share/ and videos/)
 *   window.mistage.video.assets() -> { css }  (fonts and drawing styles for the video's stage picture)
 *   window.mistage.video.save(bytes, ensPath, fileName) -> { path } | { error }  (<folder>/videos/, Phase 12)
 *   window.mistage.setTitle(text)
 *   window.mistage.quit()                     -> quit without asking
 *   window.mistage.openManual()               -> the user manual in its own window (F1)
 *   window.mistage.onCloseRequest(cb)         -> Alt+F4 / taskbar Close
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mistage', {
  openEns:    ()             => ipcRenderer.invoke('ens:open'),
  openPath:   (p)            => ipcRenderer.invoke('ens:openPath', String(p || '')),
  recents:    ()             => ipcRenderer.invoke('ens:recents'),
  saveEns:    (ens, ensPath) => ipcRenderer.invoke('ens:save', ens, ensPath || null),
  importPick: ()             => ipcRenderer.invoke('import:pick'),
  mikast: {
    pick: (title) => ipcRenderer.invoke('mikast:pick', String(title || '')),
    read: (p)     => ipcRenderer.invoke('mikast:read', String(p || ''))
  },
  mikhoral: {                                                         // 2026-12-16: a concert program (khoral.js)
    pick: (ensPath)      => ipcRenderer.invoke('mikhoral:pick', String(ensPath || '')),
    rel:  (ensPath, abs) => ipcRenderer.invoke('mikhoral:rel', String(ensPath || ''), String(abs || '')),
    read: (ensPath, ref) => ipcRenderer.invoke('mikhoral:read', String(ensPath || ''), ref && typeof ref === 'object' ? { path: String(ref.path || ''), rel: String(ref.rel || '') } : null)
  },
  attend: {                                                           // 2026-12-01
    read:    (paths) => ipcRenderer.invoke('attend:read', Array.isArray(paths) ? paths.map(String) : []),
    watch:   (paths) => ipcRenderer.invoke('attend:watch', Array.isArray(paths) ? paths.map(String) : []),
    unwatch: ()      => ipcRenderer.invoke('attend:unwatch'),
    onData:  (cb)    => { if (typeof cb === 'function') ipcRenderer.on('attend:data', (_e, d) => cb(d)); }
  },
  reports: {
    saveText: (text, ensPath, fileName) => ipcRenderer.invoke('report:text', String(text || ''), ensPath || null, String(fileName || '')),
    savePdf:  (html, ensPath, fileName) => ipcRenderer.invoke('report:pdf', String(html || ''), ensPath || null, String(fileName || '')),
    open:     (p) => ipcRenderer.invoke('report:open', String(p || '')),
    reveal:   (p) => ipcRenderer.invoke('report:reveal', String(p || ''))
  },
  video: {                                                            // Phase 12
    assets: ()                         => ipcRenderer.invoke('video:assets'),
    save:   (bytes, ensPath, fileName) => ipcRenderer.invoke('video:save', bytes, ensPath || null, String(fileName || ''))
  },
  share: {
    savePdf: (html, ensPath, fileName) => ipcRenderer.invoke('share:pdf', String(html || ''), ensPath || null, String(fileName || '')),
    savePng: (dataUrl, ensPath, fileName) => ipcRenderer.invoke('share:png', String(dataUrl || ''), ensPath || null, String(fileName || ''))
  },
  setTitle:   (t)            => ipcRenderer.send('app:title', String(t || 'MiStage')),
  quit:       ()             => ipcRenderer.send('app:quit'),
  openManual: ()             => ipcRenderer.send('app:manual'),
  version:    ()               => ipcRenderer.invoke('app:version'),   // About: app.getVersion()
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
