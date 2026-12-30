'use strict';

/**
 * MiKast: the MiKostume link (main process; MiKostume_Phase3_Plan.md, 2026-11-01)
 *
 * MiKostume (the costume app) reads MiKast's production file, and sends
 * measurement changes back:
 *   - MiKast closed: MiKostume writes the boxes straight into the .mikast
 *     (a backup first, in <Production>/backups/).
 *   - MiKast open: MiKostume never touches the .mikast. It adds them to
 *     measurements-in.json; MiKast picks them up, applies them and saves at
 *     once (Mike, 2026-11-01), then removes them from that file.
 *
 * open.json tells MiKostume that MiKast has this production open: written
 * when a production is opened or saved, refreshed every minute, removed when
 * another one is opened or MiKast quits. A crash leaves it behind; MiKostume
 * treats one older than 3 minutes as closed.
 *
 *   kost:open(prodPath|null)   -> this production is now open (null: none)
 *   kost:done(prodPath, ids[]) -> these entries are applied and saved: remove them
 *   kost:recheck()             -> send what's waiting again
 *   page gets 'kost:incoming' { prodPath, entries:[{ id, file, date, personId, boxes:{ key:{ was, now } } }] }
 *
 * Nothing leaves the production folder.
 */

const fs   = require('fs');
const path = require('path');
const os   = require('os');

const OPEN_FILE = 'open.json';
const IN_FILE   = 'measurements-in.json';
const BEAT_MS   = 60 * 1000;
const POLL_MS   = 2000;

module.exports = function setupKostume({ ipcMain, getMainWindow }) {
  let cur = null;               // the open production's path
  let beat = null, poller = null;
  let lastSig = '';

  function writeAtomic(file, text) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
  }
  function openFile(p) { return path.join(path.dirname(p), OPEN_FILE); }
  function inFile() { return cur ? path.join(path.dirname(cur), IN_FILE) : null; }

  function writeOpen() {
    if (!cur) return;
    try {
      writeAtomic(openFile(cur), JSON.stringify({ app: 'mikast', file: path.basename(cur), host: os.hostname(), pid: process.pid, at: new Date().toISOString() }, null, 2));
    } catch (_) {}
  }
  // Only our own open.json is removed (another computer may have it open now)
  function removeOpen(p) {
    try {
      const f = openFile(p);
      const o = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (o && o.pid === process.pid && o.host === os.hostname()) fs.unlinkSync(f);
    } catch (_) {}
  }
  function readIn() {
    const f = inFile();
    if (!f) return [];
    try {
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      return d && d.format === 'mikostume-meas' && Array.isArray(d.entries) ? d.entries.filter(e => e && e.id && e.personId && e.boxes) : [];
    } catch (_) { return []; }
  }
  function poll(force) {
    const list = readIn();
    const sig = list.map(e => e.id).join(',');
    if (!force && sig === lastSig) return;
    lastSig = sig;
    if (!list.length) return;
    const w = getMainWindow();
    if (w && !w.isDestroyed()) w.webContents.send('kost:incoming', { prodPath: cur, entries: list });
  }
  function stop() {
    clearInterval(beat); clearInterval(poller);
    beat = poller = null;
  }

  ipcMain.handle('kost:open', (_e, p) => {
    const next = typeof p === 'string' && path.extname(p).toLowerCase() === '.mikast' ? p : null;
    if (cur && cur !== next) removeOpen(cur);
    stop();
    cur = next;
    lastSig = '';
    if (cur) {
      writeOpen();
      beat = setInterval(writeOpen, BEAT_MS);
      poller = setInterval(() => poll(false), POLL_MS);
      setTimeout(() => poll(true), 400);
    }
    return { ok: true };
  });

  ipcMain.handle('kost:done', (_e, p, ids) => {
    if (!cur || p !== cur) return { ok: false };
    const f = inFile();
    const done = new Set((Array.isArray(ids) ? ids : []).map(String));
    const left = readIn().filter(e => !done.has(String(e.id)));
    try {
      if (!left.length) { if (fs.existsSync(f)) fs.unlinkSync(f); }
      else writeAtomic(f, JSON.stringify({ format: 'mikostume-meas', version: 1, entries: left }, null, 2));
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
    lastSig = left.map(e => e.id).join(',');
    return { ok: true };
  });

  ipcMain.handle('kost:recheck', () => { poll(true); return { ok: true }; });

  return {
    shutdown() { stop(); if (cur) removeOpen(cur); cur = null; }
  };
};
