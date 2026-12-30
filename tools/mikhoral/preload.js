'use strict';

/*
 * MiKhoral: Electron preload. The page's only way to the computer:
 *   window.mikhoral.openFile()                 -> { canceled } | { error } | { file, filePath }
 *   window.mikhoral.openPath(path)             -> { error } | { file, filePath }   (a path on the recent list only)
 *   window.mikhoral.recents()                  -> [{ path, name, folder }]        (the start screen)
 *   window.mikhoral.saveFile(file, filePath?, { from }?) -> { canceled } | { error } | { filePath, missingFiles }
 *       from: the .mikhoral the attached files are with now (Save As copies them to the new folder)
 *   window.mikhoral.importPick()               -> { canceled } | { error } | { name, text }
 *   window.mikhoral.att.choose(libFile, kind, titleName)  -> { canceled } | { error } | { files:[{ name, rel, size } | { name, error }] }
 *   window.mikhoral.att.addPaths(libFile, kind, paths[], titleName) -> the same (files dropped on the card)
 *   window.mikhoral.att.pathOf(file)           -> a dropped File's full path ('' if none)
 *   window.mikhoral.att.check(libFile, rels[]) -> { missing:[rel] }
 *   window.mikhoral.att.open(libFile, rel) / reveal(libFile, rel) -> { ok } | { error }
 *       kind: 'score' (PDF, into scores/) | 'recording' (recordings/) | 'parttrack' (part tracks/)
 *   window.mikhoral.mikast.pick() / read(path) -> { canceled } | { missing } | { error } | { path?, prod }   (Phase 2, read only)
 *       prod: { id, name, savedAt, numbers:'school'|'random', groups:[{id,name}],
 *               people:[{ id, first, last, section, groups[], active, number }] }   (number: never saved by the page)
 *   window.mikhoral.att.bytes(libFile, rel)   -> { bytes } | { error }   (a score PDF, for its cover thumbnail)
 *   window.mikhoral.thumb.get(libFile, rel) / save(libFile, rel, jpegDataUrl) -> { url } | { none } | { error }
 *   window.mikhoral.revealLibrary(libFile)     -> the library's folder in Explorer / Finder
 *   window.mikhoral.reports.saveText(text, libFile, fileName) -> { path } | { error }  (<Name>/reports/)
 *   window.mikhoral.reports.savePdf(html, libFile, fileName, labels, programYear, exact) -> { path } | { error }
 *       (reports/; reports/labels/ when labels; programs/<school year>/ when programYear; exact: no margins)
 *   window.mikhoral.reports.print(html, labels | { exact, pageW, pageH, duplex:'short'|'long'|'' }) -> { ok, reason }
 *   window.mikhoral.reports.saveDocx(libFile, schoolYear, fileName, parts) -> { path, missing } | { error }  (programs/<year>/)
 *   window.mikhoral.art.choose(libFile, label) / urls(libFile, rels)   (printed programs' pictures, program art/)
 *   window.mikhoral.reports.open(path) / reveal(path)
 *   window.mikhoral.openLink(url)              -> a web link in the browser (http/https only)
 *   window.mikhoral.version()                  -> app version (About)
 *   window.mikhoral.setTitle(text)
 *   window.mikhoral.quit()                     -> quit without asking
 *   window.mikhoral.onCloseRequest(cb)         -> Alt+F4 / taskbar Close
 */

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const s = v => String(v == null ? '' : v);

contextBridge.exposeInMainWorld('mikhoral', {
  openFile:   ()               => ipcRenderer.invoke('file:open'),
  openPath:   (p)              => ipcRenderer.invoke('file:openPath', s(p)),
  recents:    ()               => ipcRenderer.invoke('file:recents'),
  saveFile:   (file, filePath, opts) => ipcRenderer.invoke('file:save', file, filePath || null,
    { from: opts && opts.from ? s(opts.from) : null }),
  importPick: ()               => ipcRenderer.invoke('import:pick'),
  // Phase 4b: the PML list: { canceled } | { error } | { name, xlsx:{ 'xl/…': xml text } } | { name, text }
  pmlPick:    ()               => ipcRenderer.invoke('pml:pick'),
  att: {
    choose:   (lib, kind, title)        => ipcRenderer.invoke('att:choose', s(lib), s(kind), s(title)),
    addPaths: (lib, kind, paths, title) => ipcRenderer.invoke('att:addPaths', s(lib), s(kind), Array.isArray(paths) ? paths.map(s) : [], s(title)),
    pathOf:   (file) => { try { return webUtils.getPathForFile(file) || ''; } catch (_) { return ''; } },
    check:    (lib, rels)  => ipcRenderer.invoke('att:check', s(lib), Array.isArray(rels) ? rels.map(s) : []),
    open:     (lib, rel)   => ipcRenderer.invoke('att:open', s(lib), s(rel)),
    reveal:   (lib, rel)   => ipcRenderer.invoke('att:reveal', s(lib), s(rel)),
    bytes:    (lib, rel)   => ipcRenderer.invoke('att:bytes', s(lib), s(rel))
  },
  // Cover thumbnails of score PDFs: { url } | { none } ; save(lib, rel, jpegDataUrl) -> { url } | { error }
  thumb: {
    get:  (lib, rel)       => ipcRenderer.invoke('thumb:get', s(lib), s(rel)),
    save: (lib, rel, data) => ipcRenderer.invoke('thumb:save', s(lib), s(rel), s(data))
  },
  revealLibrary: (lib) => ipcRenderer.invoke('lib:reveal', s(lib)),
  mikast: {
    pick: ()  => ipcRenderer.invoke('mikast:pick'),
    read: (p) => ipcRenderer.invoke('mikast:read', s(p))
  },
  reports: {
    saveText: (text, filePath, fileName) => ipcRenderer.invoke('report:text', s(text), filePath || null, s(fileName)),
    savePdf:  (html, filePath, fileName, labels, program, exact) => ipcRenderer.invoke('report:pdf', s(html), filePath || null, s(fileName),
      { labels: !!labels, program: program ? s(program) : undefined, exact: !!exact }),
    // labels: true, or (printed programs) { exact, pageW, pageH (inches), duplex: 'short' | 'long' | '' }
    print:    (html, labels) => ipcRenderer.invoke('report:print', s(html), labels && typeof labels === 'object'
      ? { exact: !!labels.exact, pageW: Number(labels.pageW) || 0, pageH: Number(labels.pageH) || 0, duplex: labels.duplex === 'long' ? 'long' : labels.duplex ? 'short' : '' } : { labels: !!labels }),
    // A printed program as Word (3c): parts = { document, styles, footer, images:[{ rel, w, h }] } -> { path, missing } | { error }
    saveDocx: (filePath, year, fileName, parts) => ipcRenderer.invoke('report:docx', filePath || null, s(year), s(fileName), parts && typeof parts === 'object' ? {
      document: s(parts.document), styles: s(parts.styles), footer: s(parts.footer),
      images: Array.isArray(parts.images) ? parts.images.map(i => ({ rel: s(i && i.rel), w: Number(i && i.w) || 0, h: Number(i && i.h) || 0 })) : [] } : null),
    open:     (p) => ipcRenderer.invoke('report:open', s(p)),
    reveal:   (p) => ipcRenderer.invoke('report:reveal', s(p))
  },
  // Pictures for printed programs (Phase 3c): choose -> { rel, url, w, h } | { canceled } | { error }; urls -> { rel: url | '' }
  art: {
    choose: (lib, label) => ipcRenderer.invoke('art:choose', s(lib), s(label)),
    urls:   (lib, rels)  => ipcRenderer.invoke('art:urls', s(lib), Array.isArray(rels) ? rels.map(s) : [])
  },
  openLink:   (url)            => ipcRenderer.invoke('link:open', s(url)),
  version:    ()               => ipcRenderer.invoke('app:version'),
  openManual: ()               => ipcRenderer.send('app:manual'),   // the user manual in its own window (F1)
  setTitle:   (t)              => ipcRenderer.send('app:title', s(t) || 'MiKhoral'),
  quit:       ()               => ipcRenderer.send('app:quit'),
  onCloseRequest: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('app:close-request', () => cb());
  },
  platform: process.platform
});

// Menu bar: the Utilities dropdown copied into the window's menu bar, and a
// file double-clicked to start the app. See mi-menubar.js.
contextBridge.exposeInMainWorld('miMenuBar', {
  setUtil:     (items) => ipcRenderer.send('menubar:util', Array.isArray(items) ? items : []),
  takePending: ()      => ipcRenderer.invoke('menubar:take-pending')
});
