'use strict';
/**
 * MiKollection packages: who has a production's file open (Phase 5d).
 *
 * A production's folder can sit on a shared or synced drive (OneDrive, a school
 * drive). Each app that has one of its files open leaves a small note in the
 * folder's `.open` folder, renewed every two minutes and taken away when the app
 * closes. Another computer reads them before it opens the same file.
 *
 * A note nobody has renewed for six minutes doesn't count: that computer was
 * switched off, or lost the drive. A synced drive passes notes on late, so this
 * is a help and not a lock; the question before a changed file is replaced
 * (tool-host.js) is the second check.
 */
const fs = require('fs');
const path = require('path');

const DIR = '.open';
const FRESH = 6 * 60 * 1000;
const same = (a, b) => String(a).normalize('NFC').toLowerCase() === String(b).normalize('NFC').toLowerCase();

module.exports = function openNotes({ id, name }) {
  const mine = new Map();                    // app -> { dir, rel }
  const fileOf = (dir, app) => path.join(dir, DIR, `${app}-${id.slice(0, 8)}.json`);

  function write(app) {
    const n = mine.get(app);
    if (!n) return;
    try {
      if (!fs.existsSync(n.dir)) return;     // the drive has gone: don't make the folder again
      fs.mkdirSync(path.join(n.dir, DIR), { recursive: true });
      fs.writeFileSync(fileOf(n.dir, app), JSON.stringify({ app, file: n.rel, computer: id, name, at: new Date().toISOString() }));
    } catch (_) {}                           // a folder that can only be read: no note, nothing else changes
  }
  function clear(app) {
    const n = mine.get(app);
    if (!n) return;
    mine.delete(app);
    try { fs.unlinkSync(fileOf(n.dir, app)); } catch (_) {}
    try { fs.rmdirSync(path.join(n.dir, DIR)); } catch (_) {}      // only when it is empty
  }
  return {
    // This computer's app has this file open (rel: from the production's folder)
    set(app, dir, rel) {
      const n = mine.get(app);
      if (n && n.dir === dir && n.rel === rel) return;
      clear(app);
      mine.set(app, { dir, rel: rel.split(path.sep).join('/') });
      write(app);
    },
    clear,
    apps: () => [...mine.keys()],
    renew: () => [...mine.keys()].forEach(write),
    clearAll: () => [...mine.keys()].forEach(clear),
    // Another computer that has it open: its name, or null
    elsewhere(app, dir, rel) {
      let list;
      try { list = fs.readdirSync(path.join(dir, DIR)); } catch (_) { return null; }
      for (const f of list) {
        if (!f.startsWith(app + '-') || !f.endsWith('.json')) continue;
        try {
          const n = JSON.parse(fs.readFileSync(path.join(dir, DIR, f), 'utf8'));
          if (n.app === app && n.computer !== id && same(n.file, rel.split(path.sep).join('/')) && Math.abs(Date.now() - Date.parse(n.at)) < FRESH) return String(n.name || 'another computer');
        } catch (_) {}
      }
      return null;
    }
  };
};
