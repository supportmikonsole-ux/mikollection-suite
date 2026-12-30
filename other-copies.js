'use strict';
/**
 * MiKollection packages: is an app also open somewhere else on this computer?
 *
 * On its own (the separate MiKast, say) or in the other package. Two copies with
 * the same file open can overwrite each other's work, so main.js says so.
 *
 * Every copy of an app holds a lock in its settings folder while it runs
 * (Electron's single-instance lock): on Windows a file nobody else can write,
 * on a Mac a link naming the process. A lock left by a crash doesn't count.
 * Which apps a package has open is in its open-apps.json. Only reads other
 * folders; when it can't tell, it says no.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

function isRunning(dir) {
  if (process.platform === 'win32') {
    let fd;
    try { fd = fs.openSync(path.join(dir, 'lockfile'), 'r+'); }
    catch (err) { return !!err && ['EBUSY', 'EPERM', 'EACCES'].includes(err.code); }
    try { fs.closeSync(fd); } catch (_) {}
    return false;
  }
  let to;
  try { to = fs.readlinkSync(path.join(dir, 'SingletonLock')); } catch (_) { return false; }
  const m = /^(.*)-(\d+)$/.exec(to);
  if (!m || m[1] !== os.hostname()) return false;
  try { process.kill(Number(m[2]), 0); return true; } catch (err) { return !!err && err.code === 'EPERM'; }
}

module.exports = function otherCopies({ appData, userData, packages }) {
  const FILE = 'open-apps.json';
  let last = null;
  return {
    alone: id => isRunning(path.join(appData, id)),
    // { name } of whatever else has this app open, or null
    find(id) {
      if (isRunning(path.join(appData, id))) return { alone: true };
      for (const p of packages) {
        const dir = path.join(appData, p.id);
        if (path.resolve(dir) === path.resolve(userData) || !isRunning(dir)) continue;
        try { if (JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')).apps.includes(id)) return { alone: false, name: p.name }; } catch (_) {}
      }
      return null;
    },
    // This package's own list, for the other package to read
    tell(ids) {
      const text = JSON.stringify({ apps: ids });
      if (text === last) return;
      try { fs.mkdirSync(userData, { recursive: true }); fs.writeFileSync(path.join(userData, FILE), text); last = text; } catch (_) {}
    }
  };
};
