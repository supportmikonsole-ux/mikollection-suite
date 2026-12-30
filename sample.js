'use strict';
/**
 * MiKollection packages: the sample show (Utilities > Open the Sample Show…).
 *
 * samples/<name>/ comes with the program and is only read. The user gets a copy
 * in Documents, in "MiKollection Samples", where anything in it can be changed.
 * The name is "sample" in packages/<package>.json; without one there is no menu item.
 *
 * "sampleLibrary": a school year's MiKhoral library, in a folder of its own beside
 * the year's, as a real one is. It is copied along. Each copy of it gets a new id,
 * put into the year's files too, so one copy never opens another copy's library.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const FOLDER = 'MiKollection Samples';

module.exports = function createSample({ from, name, library, documents, productions, tools }) {
  const home = () => path.join(documents(), FOLDER);
  const markerIn = dir => { const m = productions.markerOf(dir); return m && !productions.read(m).error ? m : null; };

  function filesIn(dir, rel = '', out = []) {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name);
      if (e.isDirectory()) filesIn(dir, r, out); else if (e.isFile()) out.push(r);
    }
    return out;
  }

  return {
    place: home,
    // The user's copy that was changed last, or null
    mine() {
      let list;
      try { list = fs.readdirSync(home(), { withFileTypes: true }); } catch (_) { return null; }
      const found = list.filter(e => e.isDirectory() && (e.name === name || (e.name.startsWith(name + ' (') && /^\(\d+\)$/.test(e.name.slice(name.length + 1)))))
        .map(e => path.join(home(), e.name)).map(dir => ({ dir, file: markerIn(dir) })).filter(x => x.file)
        .map(x => ({ ...x, at: Math.max(0, ...productions.scan(x.dir).map(f => f.at)) }));
      return found.sort((a, b) => b.at - a.at || b.dir.localeCompare(a.dir))[0] || null;
    },
    // A new copy, beside any earlier one: { file } or { error }
    async copy() {
      const src = path.join(from, name);
      let to = path.join(home(), name), lib = library ? path.join(home(), library) : '';
      for (let i = 2; fs.existsSync(to) || (lib && fs.existsSync(lib)); i++) { to = path.join(home(), `${name} (${i})`); if (lib) lib = path.join(home(), `${library} (${i})`); }
      try {
        let libId = '', libFile = '';
        if (lib) {
          libFile = filesIn(path.join(from, library)).find(f => /\.mikhoral$/i.test(f)) || '';
          libId = libFile ? productions.idOf(path.join(from, library, libFile)) : '';
          if (!libId) throw new Error('its library is missing from the program');
        }
        const newId = crypto.randomUUID();
        const put = async (a, b) => {
          await tools.copy(a, b);
          await fsp.chmod(b, 0o644).catch(() => {});       // the program's own files can be read-only
          if (!libId || !/\.mi[a-z]+$/i.test(b)) return;
          const text = await fsp.readFile(b, 'utf8');
          if (!text.includes(libId)) return;
          const st = await fsp.stat(b);
          await fsp.writeFile(b, text.split(libId).join(newId), 'utf8');
          await fsp.utimes(b, st.atime, st.mtime).catch(() => {});        // an app opens on the file saved last
        };
        if (lib) for (const f of filesIn(path.join(from, library))) await put(path.join(from, library, f), path.join(lib, f));
        const files = filesIn(src), marker = path.basename(productions.markerOf(src) || '');
        if (!marker) throw new Error('the sample is missing from the program');
        for (const f of files) {
          if (f === marker) continue;
          await put(path.join(src, f), path.join(to, f));
        }
        // The marker last, with an id of its own: each copy is a production by itself
        const d = JSON.parse(await fsp.readFile(path.join(src, marker), 'utf8'));
        d.id = crypto.randomUUID();
        if (lib) d.library = { id: newId, name: path.basename(libFile, path.extname(libFile)), path: path.join(lib, libFile), rel: path.relative(to, path.join(lib, libFile)).split(path.sep).join('/') };
        const file = path.join(to, marker);
        await fsp.writeFile(file, JSON.stringify(d, null, 2), 'utf8');
        return { file };
      } catch (err) {
        for (const d of [to, lib]) if (d) await fsp.rm(d, { recursive: true, force: true }).catch(() => {});             // the folders made just now
        return { error: `The sample show couldn’t be copied to ${home()}: ${tools.why(err)}.` };
      }
    }
  };
};
