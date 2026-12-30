'use strict';

/*
 * MiKostume: Electron preload. The page's only way to the computer:
 *   window.mikostume.openFile()                 -> { canceled } | { error } | { file, filePath }
 *   window.mikostume.openPath(path)             -> { error } | { file, filePath }   (a path on the recent list only)
 *   window.mikostume.recents()                  -> [{ path, name, kind, folder }]  (the start screen)
 *   window.mikostume.saveFile(file, filePath?, { from, keep }?) -> { canceled } | { error } | { filePath, missingPhotos }
 *       from: the .mikostume whose photos/ the file's pictures are in now (Save As, New Year)
 *       keep: pictures to keep though the file doesn't use them yet (a board's Undo)
 *   window.mikostume.importPick()               -> { canceled } | { error } | { name, text }
 *   window.mikostume.mikast.pick(title)         -> { canceled } | { error } | { path, prod }  (read only in Phase 1)
 *   window.mikostume.mikast.read(path)          -> { missing } | { error } | { prod }
 *   window.mikostume.mikast.sendMeas(path, [{personId, boxes:{key:{was,now}}}], fromName)
 *       -> { written:true, conflicts:[{personId,k,cur}] } (MiKast closed) | { queued:true, host } (MiKast open) | { error }   (Phase 3)
 *     prod: { id, name, savedAt, measUnit, groups:[{id,name}],
 *             people:[{id, first, last, pronouns, section, role, billing, groups[], active, meas{}, shot}] }
 *   window.mikostume.mikast.watch(paths[]) / onChanged(cb(path))  (Phase 4: a linked .mikast was saved)
 *   window.mikostume.mistage.pick() / read(path) -> { canceled } | { missing } | { error } | { path?, stage:{ id, name, kind, savedAt, acts:[{id, name, scenes:[{id, name}]}] } }
 *   window.mikostume.reports.saveText(text, filePath, fileName) -> { path } | { error }  (<Name>/reports/)
 *   window.mikostume.reports.savePdf(html, filePath, fileName) -> { path } | { error }  (<Name>/reports/, Phase 2)
 *   window.mikostume.reports.open(path) / reveal(path)
 *   window.mikostume.images.choose(title)       -> { canceled } | { files:[{ name, bytes } | { name, heic:{width,height,data RGBA} } | { name, error }] }  (Phase 5)
 *   window.mikostume.images.heic(bytes)         -> { heic } | { error }     (a dropped or pasted HEIC)
 *   window.mikostume.images.download(url)       -> { bytes, url } | { heic, url } | { error }   (a picture dropped as a link)
 *   window.mikostume.images.save(filePath, 'photos/<sub>/<id>.<jpg|webp>', bytes) -> { rel } | { error }
 *   window.mikostume.openLink(url)              -> a Source picture's link in the browser (http/https only)
 *   window.mikostume.openManual()               -> the User Manual in its own window
 *   window.mikostume.setTitle(text)
 *   window.mikostume.quit()                     -> quit without asking
 *   window.mikostume.onCloseRequest(cb)         -> Alt+F4 / taskbar Close
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mikostume', {
  openFile:   ()               => ipcRenderer.invoke('file:open'),
  openPath:   (p)              => ipcRenderer.invoke('file:openPath', String(p || '')),
  recents:    ()               => ipcRenderer.invoke('file:recents'),
  saveFile:   (file, filePath, opts) => ipcRenderer.invoke('file:save', file, filePath || null,
    { from: opts && opts.from ? String(opts.from) : null, keep: opts && Array.isArray(opts.keep) ? opts.keep.map(String) : [] }),
  importPick: ()               => ipcRenderer.invoke('import:pick'),
  mikast: {
    pick: (title) => ipcRenderer.invoke('mikast:pick', String(title || '')),
    read: (p)     => ipcRenderer.invoke('mikast:read', String(p || '')),
    sendMeas: (p, changes, from) => ipcRenderer.invoke('mikast:sendMeas', String(p || ''), changes, String(from || '')),
    watch: (paths) => ipcRenderer.invoke('mikast:watch', Array.isArray(paths) ? paths.map(String) : []),
    onChanged: (cb) => {
      if (typeof cb !== 'function') return;
      ipcRenderer.on('mikast:changed', (_e, p) => cb(String(p || '')));
    }
  },
  mistage: {
    pick: ()  => ipcRenderer.invoke('mistage:pick'),
    read: (p) => ipcRenderer.invoke('mistage:read', String(p || ''))
  },
  reports: {
    saveText: (text, filePath, fileName) => ipcRenderer.invoke('report:text', String(text || ''), filePath || null, String(fileName || '')),
    savePdf:  (html, filePath, fileName) => ipcRenderer.invoke('report:pdf', String(html || ''), filePath || null, String(fileName || '')),
    open:     (p) => ipcRenderer.invoke('report:open', String(p || '')),
    reveal:   (p) => ipcRenderer.invoke('report:reveal', String(p || ''))
  },
  images: {
    choose:   (title) => ipcRenderer.invoke('image:choose', String(title || '')),
    heic:     (bytes) => ipcRenderer.invoke('image:heic', bytes instanceof Uint8Array ? bytes : new Uint8Array(0)),
    download: (url)   => ipcRenderer.invoke('image:download', String(url || '')),
    save:     (filePath, rel, bytes) => ipcRenderer.invoke('image:save', String(filePath || ''), String(rel || ''), bytes instanceof Uint8Array ? bytes : new Uint8Array(0))
  },
  openLink:   (url)            => ipcRenderer.invoke('link:open', String(url || '')),
  openManual: ()               => ipcRenderer.send('app:manual'),
  version:    ()               => ipcRenderer.invoke('app:version'),   // About: app.getVersion()
  setTitle:   (t)              => ipcRenderer.send('app:title', String(t || 'MiKostume')),
  quit:       ()               => ipcRenderer.send('app:quit'),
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
