'use strict';

/**
 * MiKast: sign-in from phones and the stage-door kiosk (main process)
 *
 * While the SM shares sign-in (Sign-in view › Start Sharing), MiKast runs a
 * small web server on the local network: port 8100, or the next free one up
 * to 8104 (MiKallbook uses 8095–8099). Same approach as MiKallbook's Notes
 * from Phones (mikallbook/link-main.js).
 *
 *   GET  /, /signin                -> the sign-in page, phone layout (signin-page.html)
 *   GET  /kiosk                    -> the same page, kiosk layout
 *   GET  /mikast/ping              -> { app:'mikast', v:1 }
 *   GET  /mikast/signin/info       -> production name and today's calls (no names)
 *   POST /mikast/signin/check {number, pick?}       -> the one name that matches, to confirm
 *                                   (by name: or the names to choose from, many:[{pick, name}])
 *   POST /mikast/signin       {number, pick?, via}  -> sign that person in
 *   POST /mikast/conflicts    {number, pick?, act:'list'|'add'|'delete', data?, id?} -> My Conflicts (phone only; conflicts.js;
 *                                   the conflict's id goes to the page as cid)
 *
 * No code: each person's own number is the protection (Mike, 2026-10-19).
 * Guessing is slowed down: 15 unknown numbers from one device in 10 minutes
 * (8 with School numbers, which are easier to guess), and that device waits
 * 2 minutes.
 *
 * Sign-in numbers (2026-12-01): MiKast's random 5 digits, or the school's own
 * 4 to 10. The page sends the open production's rule (signin:rule) and
 * numbers are checked against it here first.
 *
 * Sign-in by name (2026-12-05): with the rule mode 'name', "number" carries
 * the name typed (first name + last initial) and pick the person's id once
 * they chose from a list. Only the shape is checked here; signin.js matches it.
 *
 * The page (signin.js) holds the roster, the calls and the attendance, so
 * every request is passed to it and its answer sent back. The time of a
 * sign-in is taken from this computer's clock, never the phone's.
 *
 * attendance.json (in the production folder) is written here, at once,
 * whenever the page records a sign-in or the SM changes one (Mike,
 * 2026-10-19: no Save needed, nothing lost in a crash). conflicts.json the
 * same way (2026-10-20: phones add conflicts while no one is at the computer).
 *
 * The Sign-in Screen (2026-12-23): the kiosk page in a full-screen window on
 * this computer (openScreen below, preload-signin.js). It asks MiKast directly
 * through answer(), the same checks the server uses, so it needs no network
 * and Windows has nothing to allow or block. It works with sharing on or off.
 *
 * info().reached: a phone or tablet has opened the page since sharing began.
 *
 * Plain Node http; nothing leaves the local network.
 */

const http = require('http');
const os   = require('os');
const fs   = require('fs');
const path = require('path');

const PORT_FIRST   = 8100;
const PORT_LAST    = 8104;
const BODY_MAX     = 2048;          // a conflict with a 200-character reason fits
const PAGE_WAIT_MS = 5000;          // the page must answer within this
const MISS_LIMIT   = 15;            // unknown numbers per device (Random numbers; the rule can lower it)…
const MISS_WINDOW  = 10 * 60 * 1000; // …in this long…
const LOCK_MS      = 2 * 60 * 1000;  // …then it waits this long
const ATTEND_FILE  = 'attendance.json';
const CONF_FILE    = 'conflicts.json';
const PROD_EXT     = '.mikast';
const NAME_MIN     = 2;             // sign-in by name: letters or digits at least…
const NAME_MAX     = 60;            // …and characters at most (roster-io.js NAME_SIGNIN)

const PIN_TRIES    = 5;             // wrong PINs on the Sign-in Screen…
const PIN_WAIT_MS  = 30 * 1000;     // …then it waits this long

module.exports = function setupSignin({ ipcMain, getMainWindow, isQuitting, electron }) {
  // ── Asking the page ───────────────────────────────────────────────────
  let seq = 0;
  const pending = new Map();          // id -> resolve
  function askPage(kind, data) {
    const w = getMainWindow();
    if (!w || w.isDestroyed()) return Promise.resolve({ ok: false, err: 'notready', msg: 'MiKast isn’t ready. Ask the stage manager.' });
    const id = ++seq;
    return new Promise(resolve => {
      const t = setTimeout(() => { pending.delete(id); resolve({ ok: false, err: 'notready', msg: 'MiKast didn’t answer. Try again.' }); }, PAGE_WAIT_MS);
      pending.set(id, r => { clearTimeout(t); pending.delete(id); resolve(r && typeof r === 'object' ? r : { ok: false, err: 'notready', msg: 'MiKast didn’t answer. Try again.' }); });
      // id and kind last: nothing in data may replace the request's id (2026-12-01: a
      // conflict's id used to, so My Conflicts never got its answer back)
      w.webContents.send('signin:request', Object.assign({}, data || {}, { id, kind }));
    });
  }
  ipcMain.on('signin:reply', (_e, id, result) => { const f = pending.get(id); if (f) f(result); });

  // ── The production's number rule (sent by the page: app.js pushNumRule) ──
  let rule = { name: false, min: 5, max: 5, missLimit: MISS_LIMIT };
  const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
  ipcMain.on('signin:rule', (_e, r) => {
    if (!r || typeof r !== 'object') return;
    if (r.mode === 'name') { rule = { name: true, min: NAME_MIN, max: NAME_MAX, missLimit: clampInt(r.missLimit, 3, MISS_LIMIT, MISS_LIMIT) }; return; }
    const min = clampInt(r.min, 4, 10, 5), max = clampInt(r.max, min, 10, Math.max(min, 5));
    rule = { name: false, min, max, missLimit: clampInt(r.missLimit, 3, MISS_LIMIT, MISS_LIMIT) };
  });
  // By name: at least 2 letters or digits, no more than 60 characters, no control characters
  function numberOk(n) {
    if (rule.name) { const t = String(n || ''); return t.length <= NAME_MAX && !/[\u0000-\u001f\u007f]/.test(t) && (t.match(/[\p{L}\p{N}]/gu) || []).length >= NAME_MIN; }
    return new RegExp(`^\\d{${rule.min},${rule.max}}$`).test(n || '');
  }
  function formatMsg() {
    if (rule.name) return 'Type your first name and the first letter of your last name.';
    return rule.min === rule.max ? `Your sign-in number is ${rule.min} digits.` : `Your sign-in number is ${rule.min} to ${rule.max} digits.`;
  }
  // The person's id once they chose from the list (by name only)
  function pickOf(body) { const v = String(body && body.pick || ''); return rule.name && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : ''; }
  function lockMsg(wait) { return `Too many ${rule.name ? 'names' : 'numbers'} not found. Wait ${wait > 60 ? Math.ceil(wait / 60) + ' minutes' : wait + ' seconds'} and try again.`; }

  // ── Guessing protection ───────────────────────────────────────────────
  const misses = new Map();           // address -> { times:[ms], until:ms }
  function lockedFor(addr) {
    const m = misses.get(addr);
    return m && m.until > Date.now() ? Math.ceil((m.until - Date.now()) / 1000) : 0;
  }
  function addMiss(addr) {
    const now = Date.now();
    const m = misses.get(addr) || { times: [], until: 0 };
    m.times = m.times.filter(t => now - t < MISS_WINDOW);
    m.times.push(now);
    if (m.times.length >= rule.missLimit) { m.until = now + LOCK_MS; m.times = []; }
    misses.set(addr, m);
  }

  // ── The page ──────────────────────────────────────────────────────────
  let pageHtml = null;
  function page() {
    if (pageHtml === null) {
      try { pageHtml = fs.readFileSync(path.join(__dirname, 'signin-page.html'), 'utf8'); }
      catch (err) { console.error('[signin] page missing:', err); pageHtml = ''; }
    }
    return pageHtml;
  }

  // The first address is the one in the QR codes, the status line and the poster, so
  // the venue network must come first (2026-12-14: the SM's computer listed an iPhone
  // hotspot connection, 172.20.10.x, ahead of its Wi-Fi, and the iPad kiosk hung).
  // Wi-Fi, then Ethernet, then anything else, then phone tethering and Bluetooth, then
  // VPN and virtual adapters. Windows' own order is kept within each group.
  const VIRTUAL_IF = /vethernet|virtualbox|vmware|vmnet|hyper-v|\bwsl|docker|vbox|loopback|npcap|vpn|\btap\b|\btun|wireguard|tailscale|zerotier|hamachi|openvpn|nordlynx|anyconnect|globalprotect|forticlient|utun|bridge100|awdl|llw/i;
  function ifaceRank(name, address) {
    const n = String(name || '');
    if (VIRTUAL_IF.test(n) || /^192\.168\.56\./.test(address)) return 4;   // 192.168.56.x: VirtualBox host-only
    if (/wi-?fi|wlan|wireless|^wl/i.test(n)) return 0;
    if (/bluetooth|^bnep|^pan/i.test(n) || /^172\.20\.10\./.test(address)) return 3;   // 172.20.10.x: iPhone hotspot or USB tethering
    if (/ethernet|^eth|^en\d|^enp|^eno/i.test(n)) return 1;
    return 2;
  }
  function lanAddresses() {
    const out = [];
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const a of nets[name] || []) {
        const v4 = a.family === 'IPv4' || a.family === 4;
        if (!v4 || a.internal || /^169\.254\./.test(a.address)) continue;
        out.push({ address: a.address, iface: name, rank: ifaceRank(name, a.address), i: out.length });
      }
    }
    out.sort((x, y) => x.rank - y.rank || x.i - y.i);
    return out.map(({ address, iface }) => ({ address, iface }));
  }

  function readBody(req, cb) {
    let size = 0, body = '', over = false;
    req.setEncoding('utf8');
    req.on('data', chunk => { size += Buffer.byteLength(chunk); if (size > BODY_MAX) { over = true; return; } body += chunk; });
    req.on('end', () => {
      if (over) { cb(null); return; }
      try { cb(JSON.parse(body || '{}')); } catch (_) { cb(null); }
    });
  }

  // A number or name to check, or to sign in: from the network (addr = the device), or the
  // Sign-in Screen (addr 'screen'). Resolves { status, body }.
  function answer(p, body, addr) {
    const wait = lockedFor(addr);
    if (wait) return Promise.resolve({ status: 429, body: { ok: false, err: 'locked', msg: lockMsg(wait) } });
    const number = body && String(body.number || '').trim();
    if (!numberOk(number)) return Promise.resolve({ status: 400, body: { ok: false, err: 'format', msg: formatMsg() } });
    const via = body.via === 'kiosk' ? 'kiosk' : 'phone';
    return askPage(p === '/mikast/signin' ? 'signin' : 'check', { number, pick: pickOf(body), via }).then(r => {
      if (r && r.err === 'unknown') addMiss(addr);
      return { status: 200, body: r };
    });
  }

  function handle(req, res) {
    let url;
    try { url = new URL(req.url, 'http://x'); } catch (_) { res.writeHead(400); res.end(); return; }
    const addr = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    const json = (status, obj) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(obj));
    };
    const p = url.pathname.replace(/\/+$/, '') || '/';

    if (p === '/' || p === '/signin' || p === '/kiosk') {
      if (req.method !== 'GET') { json(405, { error: 'method' }); return; }
      const html = page();
      if (html && !isThisComputer(addr)) reached = true;
      res.writeHead(html ? 200 : 404, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:",
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'
      });
      res.end(html || 'Sign-in page missing');
      return;
    }
    if (p === '/mikast/ping') { json(200, { app: 'mikast', v: 1 }); return; }
    if (p === '/mikast/signin/info') {
      if (req.method !== 'GET') { json(405, { error: 'method' }); return; }
      askPage('info').then(r => json(200, r));
      return;
    }
    if (p === '/mikast/signin/check' || p === '/mikast/signin') {
      if (req.method !== 'POST') { json(405, { ok: false, error: 'method' }); req.resume(); return; }
      readBody(req, body => answer(p, body, addr).then(r => json(r.status, r.body)));
      return;
    }
    if (p === '/mikast/conflicts') {
      if (req.method !== 'POST') { json(405, { ok: false, error: 'method' }); req.resume(); return; }
      const wait = lockedFor(addr);
      if (wait) { json(429, { ok: false, err: 'locked', msg: lockMsg(wait) }); req.resume(); return; }
      readBody(req, body => {
        if (!body) { json(400, { ok: false, err: 'format', msg: 'That was too long. Shorten the reason.' }); return; }
        const number = String(body.number || '').trim();
        if (!numberOk(number)) { json(400, { ok: false, err: 'format', msg: formatMsg() }); return; }
        const act = ['list', 'add', 'delete'].includes(body.act) ? body.act : 'list';
        const d = body.data && typeof body.data === 'object' ? body.data : {};
        const data = {};
        ['from', 'to', 'type', 'start', 'end', 'at', 'reason'].forEach(k => { if (d[k] != null) data[k] = String(d[k]).slice(0, 300); });
        askPage('conflicts', { number, pick: pickOf(body), act, data, cid: String(body.id || '').slice(0, 40) }).then(r => {
          if (r && r.err === 'unknown') addMiss(addr);
          json(200, r);
        });
      });
      return;
    }
    json(404, { error: 'not found' });
  }

  // ── Server ────────────────────────────────────────────────────────────
  let server = null;
  let port = 0;
  let reached = false;                // a phone or tablet has opened the page since sharing began
  function isThisComputer(addr) { return addr === '::1' || /^127\./.test(addr) || lanAddresses().some(a => a.address === addr); }

  function info() {
    return { sharing: !!server, port, addresses: lanAddresses(), name: os.hostname(), reached: !!server && reached,
      screen: !!(screenWin && !screenWin.isDestroyed()), program: process.execPath, ports: `${PORT_FIRST}-${PORT_LAST}` };
  }

  function listenOn(p) {
    return new Promise(resolve => {
      const s = http.createServer(handle);
      s.keepAliveTimeout = 5000;
      s.once('error', err => resolve({ err }));
      s.listen(p, '0.0.0.0', () => resolve({ server: s }));
    });
  }

  async function start() {
    if (server) return { ok: true, ...info() };
    let lastErr = null;
    for (let p = PORT_FIRST; p <= PORT_LAST; p++) {
      const r = await listenOn(p);
      if (r.server) { server = r.server; port = p; break; }
      lastErr = r.err;
      if (!r.err || r.err.code !== 'EADDRINUSE') break;
    }
    if (!server) {
      return { ok: false, error: lastErr && lastErr.code === 'EADDRINUSE'
        ? `Ports ${PORT_FIRST}–${PORT_LAST} are all in use on this computer.`
        : 'Could not start sharing: ' + (lastErr ? lastErr.message : 'unknown error') };
    }
    reached = false;
    server.on('error', err => console.error('[signin] server error:', err));
    return { ok: true, ...info() };
  }

  function stop() {
    if (server) { try { server.close(); if (server.closeAllConnections) server.closeAllConnections(); } catch (_) {} }
    server = null; port = 0;
    return { ok: true, ...info() };
  }

  ipcMain.handle('signin:start', () => start());
  ipcMain.handle('signin:stop', () => stop());
  ipcMain.handle('signin:info', () => info());

  // ── The Sign-in Screen ────────────────────────────────────────────────
  let screenWin = null;
  let screenPin = '';                 // '' = closes without one
  let pinMisses = 0, pinUntil = 0;
  let screenOnTop = false;

  function mainDisplayId() {
    const w = getMainWindow();
    try { return electron.screen.getDisplayMatching(w.getBounds()).id; } catch (_) { return null; }
  }
  // The screens to choose from: [{ id, main, width, height }], main = the one MiKast is on
  ipcMain.handle('signin:displays', () => {
    const here = mainDisplayId();
    return electron.screen.getAllDisplays().map(d => ({ id: String(d.id), main: d.id === here, width: d.size.width, height: d.size.height }));
  });

  function tellPage() {
    const w = getMainWindow();
    if (w && !w.isDestroyed()) w.webContents.send('signin:changed');
  }
  function closeScreen() { if (screenWin && !screenWin.isDestroyed()) screenWin.destroy(); }

  // opts: { display: id, pin: '' | 4 to 8 digits }
  ipcMain.handle('signin:screen-open', (e, opts) => {
    const owner = getMainWindow();
    if (!owner || owner.isDestroyed() || e.sender !== owner.webContents) return { ok: false };
    if (screenWin && !screenWin.isDestroyed()) { screenWin.show(); screenWin.focus(); return { ok: true }; }
    const o = opts && typeof opts === 'object' ? opts : {};
    const pin = String(o.pin || '');
    if (pin && !/^\d{4,8}$/.test(pin)) return { ok: false, error: 'The PIN is 4 to 8 digits.' };
    const all = electron.screen.getAllDisplays();
    const here = mainDisplayId();
    const d = all.find(x => String(x.id) === String(o.display)) || all.find(x => x.id === here) || all[0];
    const mac = process.platform === 'darwin';
    const win = new electron.BrowserWindow({
      x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
      title: 'MiKast Sign In', backgroundColor: '#161616', show: false,
      webPreferences: { preload: path.join(__dirname, 'preload-signin.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    screenWin = win;
    screenPin = pin; pinMisses = 0; pinUntil = 0;
    misses.delete('screen');          // the stage manager is here: a wait from last time is over
    // With a PIN on the same screen as MiKast, it stays in front, so the roster can't be reached by switching windows
    screenOnTop = !!pin && d.id === here;
    if (!mac) win.removeMenu();
    win.on('page-title-updated', ev => ev.preventDefault());
    win.webContents.on('will-navigate', ev => ev.preventDefault());
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      win.show();
      if (mac) win.setSimpleFullScreen(true); else win.setFullScreen(true);
      if (screenOnTop) win.setAlwaysOnTop(true, 'screen-saver');
      win.focus();
    });
    // Alt+F4 or the taskbar's Close: the page asks (and takes the PIN), unless MiKast itself is exiting
    win.on('close', ev => {
      if (isQuitting() || win.webContents.isCrashed() || win.webContents.isLoading()) return;
      ev.preventDefault();
      win.webContents.send('kiosk:ask-close');
    });
    const ownerGone = () => closeScreen();
    owner.once('closed', ownerGone);
    win.on('closed', () => {
      if (screenWin === win) { screenWin = null; screenPin = ''; }
      if (!owner.isDestroyed()) owner.removeListener('closed', ownerGone);
      tellPage();
    });
    win.loadFile(path.join(__dirname, 'signin-page.html'));
    return { ok: true };
  });
  ipcMain.handle('signin:screen-close', e => {
    const owner = getMainWindow();
    if (owner && !owner.isDestroyed() && e.sender === owner.webContents) closeScreen();
    return info();
  });

  // From the Sign-in Screen itself (preload-signin.js), and from nowhere else
  const fromScreen = e => !!screenWin && !screenWin.isDestroyed() && e.sender === screenWin.webContents;
  ipcMain.handle('kiosk:call', (e, p, body) => {
    if (!fromScreen(e)) return { ok: false, err: 'notready', msg: 'MiKast isn’t ready.' };
    if (p === '/mikast/signin/info') return askPage('info');
    if (p === '/mikast/signin/check' || p === '/mikast/signin') {
      const b = body && typeof body === 'object' ? body : {};
      return answer(p, { number: b.number, pick: b.pick, via: 'kiosk' }, 'screen').then(r => r.body);
    }
    return { ok: false, err: 'format', msg: 'Not available here.' };
  });
  ipcMain.handle('kiosk:needs-pin', e => fromScreen(e) && !!screenPin);
  ipcMain.handle('kiosk:close', (e, pin) => {
    if (!fromScreen(e)) return { ok: false };
    if (screenPin) {
      const wait = Math.ceil((pinUntil - Date.now()) / 1000);
      if (wait > 0) return { ok: false, msg: `Wait ${wait} second${wait === 1 ? '' : 's'} and try again.` };
      if (String(pin || '') !== screenPin) {
        if (++pinMisses >= PIN_TRIES) { pinMisses = 0; pinUntil = Date.now() + PIN_WAIT_MS; return { ok: false, msg: `Wrong PIN. Wait ${PIN_WAIT_MS / 1000} seconds and try again.` }; }
        return { ok: false, msg: 'Wrong PIN.' };
      }
    }
    setImmediate(closeScreen);
    return { ok: true };
  });

  // ── attendance.json and conflicts.json, next to the .mikast file ──────
  function sidePath(prodPath, name) {
    if (typeof prodPath !== 'string' || path.extname(prodPath).toLowerCase() !== PROD_EXT) return null;
    return path.join(path.dirname(prodPath), name);
  }
  function writeSide(prodPath, name, data, what) {
    const file = sidePath(prodPath, name);
    if (!file) return { error: 'The production has not been saved.' };
    try {
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data, null, 1), 'utf8');
      fs.renameSync(tmp, file);
      return { ok: true };
    } catch (err) {
      return { error: `Could not save ${what}: ` + ((err && err.message) || err) };
    }
  }
  ipcMain.handle('attendance:save', (_e, prodPath, data) => writeSide(prodPath, ATTEND_FILE, data, 'sign-ins'));
  ipcMain.handle('conflicts:save', (_e, prodPath, data) => writeSide(prodPath, CONF_FILE, data, 'conflicts'));

  // Read by prod:open in main.js
  function readSide(prodPath, name) {
    const file = sidePath(prodPath, name);
    if (!file || !fs.existsSync(file)) return null;
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (err) {
      // Keep the damaged file aside, so a new one never overwrites it
      console.error(`[signin] ${name} unreadable:`, err);
      const keep = path.join(path.dirname(file), `${path.basename(name, '.json')} (unreadable ${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}).json`);
      try { fs.renameSync(file, keep); } catch (_) {}
      return { unreadable: path.basename(keep) };
    }
  }
  function readAttendance(prodPath) { return readSide(prodPath, ATTEND_FILE); }
  function readConflicts(prodPath) { return readSide(prodPath, CONF_FILE); }

  function shutdown() { closeScreen(); return stop(); }

  return { shutdown, readAttendance, readConflicts, _handle: handle, _start: start, _ifaceRank: ifaceRank };
};
