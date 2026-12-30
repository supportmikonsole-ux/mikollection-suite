'use strict';
/**
 * MiKollection packages: copy the apps in.
 *
 * The app folders beside this one (mikast-app, mistage-app…) stay the source.
 * This copies what each app's own installer would hold (package.json
 * build.files) into tools/<app>/, and the shared theme into shared/. It only
 * READS the app folders. Runs by itself before `npm start`.
 *
 * Only changed files are copied; files an app no longer has are removed from
 * tools/. Stops with a message if an app or one of its files is missing.
 */
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const SUITE = path.resolve(HERE, '..');
const TOOLS = path.join(HERE, 'tools');
const SHARED = path.join(HERE, 'shared');
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

function stop(msg) { console.error('\nCould not copy the apps in: ' + msg + '\n'); process.exit(1); }

function walk(dir, base) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), rel));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

// build.files as the apps use it: plain names, and whole folders ("vendor/**", "vendor/**/*").
// "!node_modules/…" entries say what to leave out of the modules an app needs: see modulesOf.
function filesOf(src, patterns, name) {
  const out = new Set();
  for (const pat of patterns) {
    if (typeof pat !== 'string') stop(`${name}: package.json build.files has an entry this can't read.`);
    if (/^!node_modules\//.test(pat)) continue;
    const m = /^([^*!{}?[\]]+)\/\*\*(?:\/\*)?$/.exec(pat);
    if (m) {
      const dir = path.join(src, m[1]);
      if (!fs.existsSync(dir)) stop(`${name}: the folder "${m[1]}" is missing.`);
      walk(dir, m[1]).forEach(f => out.add(f));
    } else if (/[*!{}?[\]]/.test(pat)) {
      stop(`${name}: package.json build.files has "${pat}", which this can't read.`);
    } else {
      const p = path.join(src, pat);
      if (!fs.existsSync(p)) stop(`${name}: "${pat}" is missing.`);
      if (fs.statSync(p).isDirectory()) walk(p, pat).forEach(f => out.add(f));
      else out.add(pat);
    }
  }
  return out;
}

// The modules an app needs while it runs (package.json "dependencies", and theirs), as its own
// installer would carry them: MiKostume's iPhone photo reader is the only one so far.
function leftOut(patterns) {
  const rx = patterns.filter(p => /^!node_modules\//.test(p)).map(p => new RegExp('^' + p.slice(1)
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\/|\*\*|\*/g, m => (m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : '[^/]*')) + '$'));
  return f => rx.some(x => x.test(f));
}
function modulesOf(src, pkg, patterns, name) {
  const out = new Set(), skip = leftOut(patterns);
  const todo = Object.keys(pkg.dependencies || {}), seen = new Set();
  while (todo.length) {
    const m = todo.pop();
    if (seen.has(m)) continue;
    seen.add(m);
    const dir = path.join(src, 'node_modules', m), own = path.join(dir, 'package.json');
    if (!fs.existsSync(own)) stop(`${name}: its module "${m}" isn't installed. Run npm install in ${path.basename(src)} once, then try again.`);
    walk(dir, 'node_modules/' + m).forEach(f => { if (!skip(f)) out.add(f); });
    todo.push(...Object.keys(readJson(own).dependencies || {}));
  }
  return out;
}

function same(a, b) {
  try {
    if (fs.statSync(a).size !== fs.statSync(b).size) return false;
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch (_) { return false; }
}
function copyIfChanged(from, to) {
  if (same(from, to)) return 0;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  return 1;
}

// Every script and stylesheet the page names must have come along
function checkPage(dir, name) {
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  for (const m of html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g)) {
    if (/^(?:[a-z]+:|#|\/\/)/i.test(m[1])) continue;
    if (!fs.existsSync(path.join(dir, m[1].split(/[?#]/)[0]))) stop(`${name}: index.html uses "${m[1]}", but it isn't in package.json build.files.`);
  }
}

const reg = readJson(path.join(HERE, 'packages', 'apps.json'));
const wanted = new Set();
for (const f of ['choirs.json', 'theatre.json']) {
  for (const id of readJson(path.join(HERE, 'packages', f)).apps) {
    if (!reg[id]) stop(`packages/${f} names "${id}", which isn't in packages/apps.json.`);
    wanted.add(id);
  }
}

for (const id of wanted) {
  const { name, folder } = reg[id];
  const src = path.join(SUITE, folder);
  const pkgPath = path.join(src, 'package.json');
  if (!fs.existsSync(pkgPath)) stop(`${name}'s folder isn't at ${src}. mikollection-suite must sit beside the app folders.`);
  const pkg = readJson(pkgPath);
  const patterns = (pkg.build && pkg.build.files) || [];
  const list = filesOf(src, patterns, name);
  modulesOf(src, pkg, patterns, name).forEach(f => list.add(f));
  for (const need of ['main.js', 'preload.js', 'index.html', 'icon.png']) if (!list.has(need)) stop(`${name}: "${need}" isn't in package.json build.files.`);

  const dest = path.join(TOOLS, id);
  let n = 0;
  for (const f of list) n += copyIfChanged(path.join(src, f), path.join(dest, f));
  // What the separate app calls its file type in Windows (builder.config.js: who else can open it)
  const type = [].concat((pkg.build && pkg.build.fileAssociations) || []).find(a => a && reg[id].exts.includes([].concat(a.ext)[0]));
  const info = JSON.stringify({ name, version: String(pkg.version || ''), fileClass: (type && type.name) || '' }, null, 2);
  fs.writeFileSync(path.join(dest, 'app-info.json'), info);
  let gone = 0;
  for (const f of walk(dest, '')) if (f !== 'app-info.json' && !list.has(f)) { fs.unlinkSync(path.join(dest, f)); gone++; }
  checkPage(dest, name);
  // Its icons, for its files (the installers): .ico on Windows, .icns on a Mac
  for (const kind of ['.ico', '.icns']) {
    const icon = path.join(src, 'build', 'icon' + kind);
    if (!fs.existsSync(icon)) stop(`${name}: build/icon${kind} is missing.`);
    copyIfChanged(icon, path.join(TOOLS, 'file-icons', reg[id].exts[0] + kind));
  }
  console.log(`${name} ${pkg.version}: ${list.size} files, ${n} copied${gone ? `, ${gone} removed` : ''}`);
}

// The shared look, for Home. MiKue holds the master copy.
const master = path.join(SUITE, 'mikue-app');
for (const f of ['mi-theme.css', 'mi-fonts.css']) {
  if (!fs.existsSync(path.join(master, f))) stop(`mikue-app/${f} is missing (the shared theme's master copy).`);
  copyIfChanged(path.join(master, f), path.join(SHARED, f));
}
