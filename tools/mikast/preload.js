'use strict';

/*
 * MiKast: Electron preload. The page's only way to the computer:
 *   window.mikast.openProd()                    -> { canceled } | { error } | { prod, prodPath, missing[] }
 *   window.mikast.openProd()   also returns mtime (the file's modified time)
 *   window.mikast.saveProd(prod, prodPath?, {expectMtime, force}?) -> { canceled } | { error } | { changedOnDisk } | { prodPath, pathMap, missing[], mtime }
 *   window.mikast.headshot.pick()               -> { canceled } | { error } | { path, size }  (type + 2 MB checked)
 *   window.mikast.headshot.check(path)          -> { error } | { path, size }  (a dropped file)
 *   window.mikast.pathForFile(File)             -> absolute path (drag and drop)
 *   window.mikast.importPick()                  -> { canceled } | { error } | { name, text }
 *   window.mikast.reports.savePdf(html, prodPath, fileName, {landscape, paper:'Letter'|'Legal'}?) -> { path } | { error }  (<Production>/reports/)
 *   window.mikast.reports.saveText(text, prodPath, fileName) -> { path } | { error }  (.csv, <Production>/reports/)
 *   window.mikast.reports.print(html, {landscape, paper}?) -> { ok, reason }  (printer dialog)
 *   window.mikast.reports.open(path) / reveal(path)
 *   window.mikast.openManual()                  -> the User Manual in its own window
 *   window.mikast.setTitle(text)
 *   window.mikast.copyText(text)                -> clipboard
 *   window.mikast.quit()                        -> quit without asking
 *   window.mikast.onCloseRequest(cb)            -> Alt+F4 / taskbar Close
 *   window.mikast.signin.start() / stop() / info() -> { ok?, error?, sharing, port, addresses[] }
 *                                   also reached (a phone or tablet has opened the page), screen (the Sign-in Screen is open), program, ports
 *   window.mikast.signin.displays() -> [{ id, main, width, height }]
 *   window.mikast.signin.openScreen({display, pin}) -> { ok, error? }; closeScreen(); onChanged(cb) when it closes
 *   window.mikast.signin.onRequest(cb)          -> cb({id, kind:'info'|'check'|'signin', number?, via?}) from a phone or the kiosk
 *   window.mikast.signin.reply(id, result)      -> the answer sent back to the phone / kiosk
 *   window.mikast.signin.setRule({mode, min, max, missLimit}) -> the production's sign-in rule, for the server's checks
 *                                   (mode 'name': sign-in by name, 2026-12-05)
 *   window.mikast.signin.saveAttendance(prodPath, data) -> { ok } | { error }  (<Production>/attendance.json)
 *   window.mikast.conflicts.save(prodPath, data) -> { ok } | { error }  (<Production>/conflicts.json)
 *   window.mikast.kostume.open(prodPath|null) / done(prodPath, ids) / recheck() / onIncoming(cb)  (mikostume-main.js)
 *   (signin.onRequest also brings kind:'conflicts' {number, act, data?, cid?} from a phone's My Conflicts; cid = the conflict's id)
 */

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('mikast', {
  openProd:   ()               => ipcRenderer.invoke('prod:open'),
  recents:    ()               => ipcRenderer.invoke('prod:recents'),     // start screen: [{ path, name, kind, folder }]
  openPath:   (p)              => ipcRenderer.invoke('prod:openPath', p),  // one of them
  saveProd:   (prod, prodPath, opts) => ipcRenderer.invoke('prod:save', prod, prodPath || null, {
    expectMtime: Number(opts && opts.expectMtime) || 0, force: !!(opts && opts.force) }),
  headshot: {
    pick:  ()  => ipcRenderer.invoke('headshot:pick'),
    check: (p) => ipcRenderer.invoke('headshot:check', String(p || ''))
  },
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch (_) { return ''; } },
  importPick: ()               => ipcRenderer.invoke('import:pick'),
  reports: {
    savePdf:  (html, prodPath, fileName, opts) => ipcRenderer.invoke('report:pdf', String(html || ''), prodPath || null, String(fileName || ''), { landscape: !!(opts && opts.landscape), paper: opts && opts.paper === 'Legal' ? 'Legal' : 'Letter' }),
    saveText: (text, prodPath, fileName) => ipcRenderer.invoke('report:text', String(text || ''), prodPath || null, String(fileName || '')),
    print:    (html, opts) => ipcRenderer.invoke('report:print', String(html || ''), { landscape: !!(opts && opts.landscape), paper: opts && opts.paper === 'Legal' ? 'Legal' : 'Letter' }),
    open:     (p) => ipcRenderer.invoke('report:open', String(p || '')),
    reveal:   (p) => ipcRenderer.invoke('report:reveal', String(p || ''))
  },
  openManual: ()               => ipcRenderer.send('app:manual'),
  version:    ()               => ipcRenderer.invoke('app:version'),   // About: app.getVersion()
  setTitle:   (t)              => ipcRenderer.send('app:title', String(t || 'MiKast')),
  copyText:   (t)              => ipcRenderer.send('app:copy', String(t || '')),
  quit:       ()               => ipcRenderer.send('app:quit'),
  onCloseRequest: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('app:close-request', () => cb());
  },
  signin: {
    start:  () => ipcRenderer.invoke('signin:start'),
    stop:   () => ipcRenderer.invoke('signin:stop'),
    info:   () => ipcRenderer.invoke('signin:info'),
    onRequest: (cb) => {
      if (typeof cb !== 'function') return;
      ipcRenderer.on('signin:request', (_e, req) => cb(req));
    },
    reply:  (id, result) => ipcRenderer.send('signin:reply', id, result),
    setRule: (r) => ipcRenderer.send('signin:rule', r && typeof r === 'object' ? { mode: r.mode === 'name' ? 'name' : 'number', min: Number(r.min), max: Number(r.max), missLimit: Number(r.missLimit) } : null),
    saveAttendance: (prodPath, data) => ipcRenderer.invoke('attendance:save', prodPath || null, data),
    displays:    ()     => ipcRenderer.invoke('signin:displays'),
    openScreen:  (opts) => ipcRenderer.invoke('signin:screen-open', { display: String(opts && opts.display || ''), pin: String(opts && opts.pin || '') }),
    closeScreen: ()     => ipcRenderer.invoke('signin:screen-close'),
    onChanged: (cb) => {
      if (typeof cb !== 'function') return;
      ipcRenderer.on('signin:changed', () => cb());
    }
  },
  conflicts: {
    save: (prodPath, data) => ipcRenderer.invoke('conflicts:save', prodPath || null, data)
  },
  kostume: {
    open:    (prodPath)      => ipcRenderer.invoke('kost:open', prodPath ? String(prodPath) : null),
    done:    (prodPath, ids) => ipcRenderer.invoke('kost:done', String(prodPath || ''), Array.isArray(ids) ? ids.map(String) : []),
    recheck: ()              => ipcRenderer.invoke('kost:recheck'),
    onIncoming: (cb) => {
      if (typeof cb !== 'function') return;
      ipcRenderer.on('kost:incoming', (_e, msg) => cb(msg));
    }
  },
  platform: process.platform
});

// Menu bar (2026-11-20): the Utilities dropdown copied into the window's menu
// bar, and a file double-clicked to start the app. See mi-menubar.js.
contextBridge.exposeInMainWorld('miMenuBar', {
  setUtil:     (items) => ipcRenderer.send('menubar:util', Array.isArray(items) ? items : []),
  takePending: ()      => ipcRenderer.invoke('menubar:take-pending')
});
