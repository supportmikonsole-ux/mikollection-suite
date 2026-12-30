'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKostume: MiKast link (Phase 1: read and re-sync)
   - Show Choir and Play / Musical files link to one or more MiKast groups.
   - Choir files link each ensemble to its own MiKast group(s)
     (Decision 11); a singer in two linked groups is one person here.
   - Re-sync, always shown as a preview first:
       · people in a linked group are added (or matched by name to people
         typed in before the link)
       · names, pronouns and headshots follow MiKast
       · MiKast's Section sets the voice part (Choir, Show Choir), its
         Role / track and Billing set them (Play / Musical), unless set by
         hand here
       · measurements: MiKast's come in, unless they were changed here
         ("not yet in MiKast"): those are kept until write-back (Phase 3,
         Decision 10)
       · people made inactive, taken out of every linked group, or deleted
         in MiKast are flagged, never deleted
   On opening a file, any linked MiKast file saved since the last sync is
   read and the preview shown (as MiStage). MiKostume only READS the .mikast
   file in Phase 1.
   Loaded after app.js and setup.js.
   ════════════════════════════════════════════════════════════════════ */

const MK_FLAGS = {
  inactive:   'Inactive in MiKast',
  notInGroup: 'No longer in a linked MiKast group',
  removed:    'Deleted from MiKast'
};
function mikastFlagText(f) { return MK_FLAGS[f] || ''; }

function normalizeLinks(raw, ensIds, kind) {
  const s = v => (v == null ? '' : String(v));
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).filter(l => l && typeof l === 'object' && l.path && l.groupId)
    .map(l => ({ id: s(l.id) || uid(), path: s(l.path), prodId: s(l.prodId), prodName: s(l.prodName) || 'MiKast production',
      groupId: s(l.groupId), groupName: s(l.groupName) || 'Group',
      ensembleId: kind === 'choir' && ensIds.has(s(l.ensembleId)) ? s(l.ensembleId) : '',
      savedAt: s(l.savedAt), lastSync: s(l.lastSync) }))
    .filter(l => kind !== 'choir' || l.ensembleId)                       // a Choir link belongs to an ensemble
    .filter(l => { const k = l.prodId + '|' + l.groupId; if (seen.has(k)) return false; seen.add(k); return true; });
}
function linkById(id) { return doc.mikastLinks.find(l => l.id === id) || null; }
function mkKey(prodId, personId) { return prodId + ':' + personId; }
function fmtWhen(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}
function mkName(p) { return [p.first, p.last].filter(Boolean).join(' ') || '(no name)'; }
function measLabels(keys) { return keys.map(k => { const f = measField(k); return f ? f.short : k; }).join(', '); }

// ── Reading the linked files ──────────────────────────────────────────
// One read per file, even when two groups come from the same production.
// result: { link, status: 'ok' | 'missing' | 'error' | 'otherProd' | 'noGroup', prod?, msg? }
async function mkReadLinks(links) {
  const byPath = new Map();
  for (const l of links) {
    if (byPath.has(l.path)) continue;
    let r;
    try { r = await bridge.mikast.read(l.path); } catch (err) { r = { error: cleanErr(err) }; }
    byPath.set(l.path, r || { error: 'No answer' });
  }
  return links.map(link => {
    const r = byPath.get(link.path);
    if (r.missing) return { link, status: 'missing', msg: 'File not found' };
    if (r.error)   return { link, status: 'error', msg: r.error };
    if (link.prodId && r.prod.id !== link.prodId) return { link, status: 'otherProd', msg: 'The file there is now a different production', prod: r.prod };
    if (!r.prod.groups.some(g => g.id === link.groupId)) return { link, status: 'noGroup', msg: `The group “${link.groupName}” is no longer in MiKast`, prod: r.prod };
    return { link, status: 'ok', prod: r.prod };
  });
}

// ── Working out the changes ───────────────────────────────────────────
function sameIds(a, b) { return a.length === b.length && a.every(x => b.includes(x)); }

function mkPlan(results) {
  const plan = { results, add: [], match: [], rename: [], repart: [], rerole: [], rebill: [], remeas: [], both: [], flag: [], unflag: [], silent: [], measSilent: [] };
  const prod = isProd();
  const ok = results.filter(r => r.status === 'ok');
  // Everyone in a linked group, once per person (a person can be in two linked groups)
  const want = new Map();             // key -> { p, prodId, unit, linkIds[] }
  const prodPeople = new Map();       // prodId -> Map(personId -> person), for files read OK
  ok.forEach(r => {
    if (!prodPeople.has(r.prod.id)) prodPeople.set(r.prod.id, new Map(r.prod.people.map(p => [p.id, p])));
    r.prod.people.forEach(p => {
      if (!p.groups.includes(r.link.groupId)) return;
      const k = mkKey(r.prod.id, p.id);
      if (!want.has(k)) want.set(k, { p, prodId: r.prod.id, unit: r.prod.measUnit, linkIds: [] });
      want.get(k).linkIds.push(r.link.id);
    });
  });

  const byKey = new Map(doc.people.filter(m => m.source === 'mikast').map(m => [mkKey(m.mikastProd, m.mikastId), m]));
  const leftOut = new Set(doc.mikastLeftOut);
  // People typed in who could be the same person: matched by name
  const typedByName = new Map();
  doc.people.filter(m => m.source !== 'mikast').forEach(m => {
    const k = nameKey(m.first, m.last);
    if (!typedByName.has(k)) typedByName.set(k, []);
    typedByName.get(k).push(m);
  });
  const wantByName = new Map();
  for (const [k, w] of want) if (!byKey.has(k) && w.p.active) { const n = nameKey(w.p.first, w.p.last); wantByName.set(n, (wantByName.get(n) || 0) + 1); }

  for (const [k, w] of want) {
    const p = w.p, m = byKey.get(k);
    if (m) {
      // Kept up to date without a line in the preview: links, what MiKast said, headshot, unit
      plan.silent.push({ m, linkIds: w.linkIds, p, unit: w.unit });
      if (!p.active) { if (m.mikastFlag !== 'inactive') plan.flag.push({ m, flag: 'inactive' }); continue; }
      if (m.mikastFlag) plan.unflag.push({ m });
      if (m.first !== p.first || m.last !== p.last || m.pronouns !== p.pronouns) plan.rename.push({ m, first: p.first, last: p.last, pronouns: p.pronouns });
      if (usesParts() && !m.partManual && p.section !== m.part) plan.repart.push({ m, part: p.section });
      if (prod && !m.roleManual && p.role !== m.role) plan.rerole.push({ m, role: p.role });
      if (prod && !m.billingManual && p.billing !== m.billing) plan.rebill.push({ m, billing: p.billing });
      // Measurements, box by box (Phase 3): what MiKast changed since the last sync
      const mc = mkMeasCompare(m, p.meas);
      if (Object.keys(mc.take).length) plan.remeas.push({ m, take: mc.take, keys: Object.keys(mc.take) });
      if (Object.keys(mc.agree).length || mc.resolved.length) plan.measSilent.push({ m, agree: mc.agree, resolved: mc.resolved });
      mc.both.forEach(b => plan.both.push(Object.assign({ m, pick: 'mine' }, b)));
      continue;
    }
    if (!p.active || leftOut.has(k)) continue;
    const n = nameKey(p.first, p.last);
    const typed = typedByName.get(n) || [];
    if (typed.length === 1 && wantByName.get(n) === 1) {
      plan.match.push({ m: typed[0], p, prodId: w.prodId, unit: w.unit, linkIds: w.linkIds });
      typedByName.delete(n);
    } else {
      plan.add.push({ p, prodId: w.prodId, unit: w.unit, linkIds: w.linkIds });
    }
  }
  // Linked people no longer wanted
  doc.people.filter(m => m.source === 'mikast' && prodPeople.has(m.mikastProd) && !want.has(mkKey(m.mikastProd, m.mikastId))).forEach(m => {
    const p = prodPeople.get(m.mikastProd).get(m.mikastId);
    const flag = !p ? 'removed' : !p.active ? 'inactive' : 'notInGroup';
    if (m.mikastFlag !== flag) plan.flag.push({ m, flag });
    if (m.mikastLinks.length) plan.silent.push({ m, linkIds: [] });
  });
  plan.count = plan.add.length + plan.match.length + plan.rename.length + plan.repart.length + plan.rerole.length +
    plan.rebill.length + plan.remeas.length + plan.flag.length + plan.unflag.length + plan.both.length;
  return plan;
}

// One box at a time (Phase 3): mk = MiKast now, b = MiKast at the last sync, mine = here,
// pend = sent while MiKast was open and still waiting for it
//   take:     MiKast changed it, not changed here           → take MiKast's
//   agree:    both now say the same                         → nothing to do (base follows)
//   resolved: MiKast has picked up what was waiting         → base follows, no longer waiting
//   both:     changed in both apps, differently             → the user picks (re-sync preview)
function mkMeasCompare(m, mkMeas) {
  const out = { take: {}, agree: {}, resolved: [], both: [] };
  const keys = new Set([...Object.keys(mkMeas), ...Object.keys(m.measBase), ...Object.keys(m.meas), ...Object.keys(m.measPending)]);
  keys.forEach(k => {
    const mk = mkMeas[k] || '', b = m.measBase[k] || '', mine = m.meas[k] || '';
    if (Object.prototype.hasOwnProperty.call(m.measPending, k)) {
      if (mk === m.measPending[k] || mk === mine) { out.resolved.push(k); out.agree[k] = mk; return; }
      if (mk === b) return;                                 // still waiting for MiKast
      out.both.push({ k, mk, mine }); return;
    }
    if (mk === b) return;
    if (mine === b) { out.take[k] = mk; return; }
    if (mine === mk) { out.agree[k] = mk; return; }
    out.both.push({ k, mk, mine });
  });
  return out;
}
function setBox(obj, k, v) { if (v) obj[k] = v; else delete obj[k]; }

function mkApply(plan, opts) {
  opts = opts || {};
  const ensIds = () => new Set(doc.ensembles.map(e => e.id));
  // The first link fills an empty file: take MiKast's length unit
  const firstUnit = (plan.add[0] || plan.match[0] || {}).unit;
  if (firstUnit && !doc.people.some(p => p.source === 'mikast') && !doc.people.some(p => measCount(p.meas))) doc.units = firstUnit;
  plan.add.forEach(x => {
    const p = x.p;
    doc.people.push(normalizePerson({ id: uid(), first: p.first, last: p.last, pronouns: p.pronouns,
      part: usesParts() ? p.section : '', role: isProd() ? p.role : '', billing: isProd() ? p.billing : '',
      meas: p.meas, measBase: p.meas,
      source: 'mikast', mikastId: p.id, mikastProd: x.prodId, mikastLinks: x.linkIds, mikastPart: p.section, mikastRole: p.role,
      mikastBilling: p.billing, mikastShot: p.shot, mikastUnit: x.unit }, ensIds()));
  });
  plan.match.forEach(x => {
    const m = x.m, p = x.p;
    Object.assign(m, { source: 'mikast', mikastId: p.id, mikastProd: x.prodId, mikastLinks: x.linkIds, mikastFlag: '',
      mikastPart: p.section, mikastRole: p.role, mikastBilling: p.billing, mikastShot: p.shot, mikastUnit: x.unit });
    m.first = p.first; m.last = p.last; m.pronouns = p.pronouns;
    // What was already set here stays (and counts as set by hand); nothing yet: MiKast's
    if (usesParts()) { if (!m.part) { m.part = p.section; m.partManual = false; } else m.partManual = m.part !== p.section; }
    if (isProd()) {
      if (!m.role) { m.role = p.role; m.roleManual = false; } else m.roleManual = m.role !== p.role;
      if (!m.billing) { m.billing = p.billing; m.billingManual = false; } else m.billingManual = m.billing !== p.billing;
    }
    // Measurements typed here stay (and will go to MiKast in Phase 3); the boxes left empty here take MiKast's
    m.measBase = Object.assign({}, p.meas);
    m.meas = Object.assign({}, p.meas, m.meas);
  });
  plan.rename.forEach(x => { x.m.first = x.first; x.m.last = x.last; x.m.pronouns = x.pronouns; });
  plan.repart.forEach(x => { x.m.part = x.part; });
  plan.rerole.forEach(x => { x.m.role = x.role; });
  plan.rebill.forEach(x => { x.m.billing = x.billing; });
  plan.remeas.forEach(x => Object.entries(x.take).forEach(([k, v]) => { setBox(x.m.meas, k, v); setBox(x.m.measBase, k, v); mkMarkFrom(x.m, k); }));
  plan.measSilent.forEach(x => { Object.entries(x.agree).forEach(([k, v]) => setBox(x.m.measBase, k, v)); x.resolved.forEach(k => delete x.m.measPending[k]); });
  // Changed in both: MiKast's is taken, or what's here stays and goes to MiKast at the next save
  plan.both.forEach(x => {
    if (x.pick === 'mikast') { setBox(x.m.meas, x.k, x.mk); mkMarkFrom(x.m, x.k); }
    setBox(x.m.measBase, x.k, x.mk);
    delete x.m.measPending[x.k];
  });
  plan.flag.forEach(x => { x.m.mikastFlag = x.flag; });
  plan.unflag.forEach(x => { x.m.mikastFlag = ''; });
  plan.silent.forEach(x => {
    x.m.mikastLinks = x.linkIds;
    if (x.p) Object.assign(x.m, { mikastPart: x.p.section, mikastRole: x.p.role, mikastBilling: x.p.billing, mikastShot: x.p.shot, mikastUnit: x.unit });
  });
  doc.people.forEach(refreshUnsent);
  const now = new Date().toISOString();
  plan.results.filter(r => r.status === 'ok').forEach(r => {
    const g = r.prod.groups.find(x => x.id === r.link.groupId);
    Object.assign(r.link, { prodId: r.prod.id, prodName: r.prod.name, groupName: g ? g.name : r.link.groupName, savedAt: r.prod.savedAt, lastSync: now });
  });
  markDirty();
  if (!opts.noSort) resortList();                         // app.js: MiKast changes sort the list once (not live measurement updates)
  if (typeof plotSyncTracks === 'function') plotSyncTracks();   // plot.js: roles may have changed
  renderAll();
}
// C (Phase 4): the person's card shows "Updated from MiKast (date): boxes"
function mkMarkFrom(m, k) {
  const prev = m.measFromMk ? m.measFromMk.boxes : [];
  m.measFromMk = { date: isoDay(), boxes: [...new Set([...prev, k])] };
}

// ── Live from MiKast (Phase 4, A) ─────────────────────────────────────
// main.js watches the linked .mikast files. When MiKast saves one, measurement changes come in
// by themselves (a short notice); anything else (people, names, roles, boxes changed in both apps)
// shows the preview. MiKostume's own writes into the .mikast leave its savedAt alone, so they are
// not taken for a MiKast save. Waits while a window is open or a box is being typed in.
let mkWatchSig = null, mkLiveTimer = null;
function mkWatchSync() {
  const paths = [...new Set(doc.mikastLinks.map(l => l.path))].sort();
  const sig = paths.join('\n');
  if (sig === mkWatchSig) return;
  mkWatchSig = sig;
  bridge.mikast.watch(paths);
}
function mkLiveBusy() {
  const a = document.activeElement;
  return mikastOpen() || modalOpen() || startOpen() || mkSending || isField(a) ||
    document.querySelector('.modal-overlay.open, .fast-overlay.open') !== null;
}
function mkLiveQueue(delay) {
  clearTimeout(mkLiveTimer);
  mkLiveTimer = setTimeout(mkLive, delay);
}
bridge.mikast.onChanged(p => { if (doc.mikastLinks.some(l => l.path === p)) mkLiveQueue(900); });
async function mkLive() {
  if (!doc.mikastLinks.length) return;
  if (mkLiveBusy()) { mkLiveQueue(2500); return; }
  const docAtStart = doc;
  const results = await mkReadLinks(doc.mikastLinks);
  if (doc !== docAtStart) return;                                 // another file was opened meanwhile
  if (!results.some(r => r.status === 'ok' && r.prod.savedAt !== r.link.savedAt)) return;
  if (mkLiveBusy()) { mkLiveQueue(2500); return; }
  const plan = mkPlan(results);
  if (plan.count === plan.remeas.length && !plan.both.length) {
    const n = plan.remeas.reduce((t, x) => t + x.keys.length, 0);
    const wasDirty = dirty;
    mkApply(plan, { noSort: true });
    if (n) toast(`${n} measurement${n === 1 ? '' : 's'} from MiKast (${plan.remeas.length} ${plan.remeas.length === 1 ? 'person' : 'people'})`, 'ok');
    else if (!wasDirty) { dirty = false; renderHeader(); }        // only the save times moved on
    return;
  }
  mkShowPreview(plan, 'MiKast Has Changed', 'MiKast was just saved. Review the changes:');
}

// ── Preview / group windows ───────────────────────────────────────────
const mkOverlay = document.getElementById('mkOverlay');
const mkBody = document.getElementById('mkBody');
let mk = null;          // { kind:'groups', path, prod, chosen, ensembleId } | { kind:'preview', plan, title, sub, onCancel }
function mikastOpen() { return mkOverlay.classList.contains('open'); }
function mkClose(applied) {
  if (mk && mk.kind === 'send') { const done = mk.done; mkOverlay.classList.remove('open'); mk = null; done(false); return; }
  const cancel = mk && mk.kind === 'preview' && !applied ? mk.onCancel : null;
  mkOverlay.classList.remove('open');
  mk = null;
  if (cancel) cancel();
}

function mkSection(title, rows) {
  if (!rows.length) return '';
  return `<div class="mk-sec"><div class="mk-sec-title">${esc(title)} <span>${rows.length}</span></div>
    <div class="mk-rows">${rows.join('')}</div></div>`;
}
function mkWhat(p) {
  if (isProd()) return [p.role, billingLabel(p.billing)].filter(Boolean).map(esc).join(' · ') || '<span class="p-none">no role</span>';
  return p.section ? esc(p.section) : '<span class="p-none">no part</span>';
}

// A box changed in both apps: MiKast's value or the one here
function mkPickRow(x, i, attr) {
  const f = measField(x.k), unit = f && f.kind === 'len' ? measUnitLabel(doc.units) : '';
  const v = s => s ? esc(s) + (unit ? ' ' + unit : '') : '<span class="p-none">(empty)</span>';
  return `<div class="mk-row mk-pick"><span>${esc(fullName(x.m) || '(no name)')} · <b>${esc(f ? f.label : x.k)}</b></span>
    <span><label class="f-check"><input type="radio" name="${attr}${i}" data-${attr}="${i}" value="mikast"${x.pick === 'mikast' ? ' checked' : ''}> MiKast: ${v(x.mk)}</label>
    <label class="f-check"><input type="radio" name="${attr}${i}" data-${attr}="${i}" value="mine"${x.pick === 'mine' ? ' checked' : ''}> Here: ${v(x.mine)}</label></span></div>`;
}

function renderMk() {
  if (mk.kind === 'send') {
    mkBody.innerHTML = `
      <div class="modal-title">Changed in Both Apps</div>
      <div class="modal-sub">These boxes were changed in MiKast too since the last sync. Choose which value to keep; the rest are sent to MiKast now.</div>
      <div class="mk-list mi-scroll">${mk.rows.map((x, i) => mkPickRow(x, i, 'mkb')).join('')}</div>
      <div class="mk-actions"><button class="mi-btn" data-mkall="mikast">MiKast’s for All</button><button class="mi-btn" data-mkall="mine">Here’s for All</button></div>
      <div class="modal-btns"><button class="mi-btn" id="mkCancel">Not Now</button><button class="mi-btn mi-btn-go" id="mkSendGo" style="padding:9px 18px">Continue</button></div>`;
    return;
  }
  if (mk.kind === 'groups') {
    const counts = g => mk.prod.people.filter(p => p.active && p.groups.includes(g.id)).length;
    const linkedTo = g => doc.mikastLinks.find(l => l.prodId === mk.prod.id && l.groupId === g.id);
    const ens = ensembleById(mk.ensembleId);
    mkBody.innerHTML = `
      <div class="modal-title">Link to MiKast</div>
      <div class="modal-sub">${esc(mk.prod.name)} · choose the group whose people are in ${ens ? esc(ens.name) : 'this ' + esc(fileNoun())}</div>
      <div class="mk-groups mi-scroll">${mk.prod.groups.length ? mk.prod.groups.map(g => {
        const l = linkedTo(g), le = l && ensembleById(l.ensembleId);
        return `<label class="pr-kind mk-group${l ? ' off' : ''}"><input type="radio" name="mkGroup" value="${esc(g.id)}"${l ? ' disabled' : ''}${mk.chosen === g.id ? ' checked' : ''}>
          ${esc(g.name)} <span>${counts(g)} active${l ? ` · already linked${le ? ' to ' + esc(le.name) : ''}` : ''}</span></label>`;
      }).join('') : '<div class="f-hint">This production has no groups.</div>'}</div>
      <div class="modal-btns"><button class="mi-btn" id="mkCancel">Cancel</button><button class="mi-btn mi-btn-go" id="mkLinkGo" style="padding:9px 18px"${mk.chosen ? '' : ' disabled'}>Link</button></div>`;
    return;
  }
  const P = mk.plan;
  const name = m => esc(fullName(m) || '(no name)');
  const problems = P.results.filter(r => r.status !== 'ok');
  const ensOf = linkIds => isChoir() ? [...new Set(linkIds.map(id => { const l = linkById(id); const e = l && ensembleById(l.ensembleId); return e ? e.name : ''; }).filter(Boolean))].join(', ') : '';
  const nMeas = meas => { const n = measCount(meas); return n ? `${n} measurement${n === 1 ? '' : 's'}` : 'no measurements'; };
  mkBody.innerHTML = `
    <div class="modal-title">${esc(mk.title)}</div>
    <div class="modal-sub">${esc(mk.sub)}</div>
    ${problems.length ? `<div class="mk-problems">${problems.map(r => `<div class="f-warn">⚠ ${esc(r.link.prodName)} › ${esc(r.link.groupName)}: ${esc(r.msg)}. Nothing from it changes.</div>`).join('')}</div>` : ''}
    <div class="mk-list mi-scroll">
      ${mkSection('Added', P.add.map(x => `<div class="mk-row"><span>${esc(mkName(x.p))}${isChoir() ? ` <span class="p-none">→ ${esc(ensOf(x.linkIds))}</span>` : ''}</span><span>${mkWhat(x.p)} · ${nMeas(x.p.meas)}</span></div>`))}
      ${mkSection('Matched to people already here', P.match.map(x => {
        const extra = measDiff(Object.assign({}, x.p.meas, x.m.meas), x.p.meas).length;
        return `<div class="mk-row"><span>${name(x.m)}</span><span>${extra ? `<span class="warn">keeps ${extra} measurement${extra === 1 ? '' : 's'} typed here</span>` : nMeas(x.p.meas)}</span></div>`;
      }))}
      ${mkSection('Name and pronoun changes', P.rename.map(x => `<div class="mk-row"><span>${name(x.m)}${x.m.pronouns ? ` (${esc(x.m.pronouns)})` : ''}</span><span>→ ${esc([x.first, x.last].filter(Boolean).join(' '))}${x.pronouns ? ` (${esc(x.pronouns)})` : ''}</span></div>`))}
      ${mkSection('Voice part changes', P.repart.map(x => `<div class="mk-row"><span>${name(x.m)}</span><span>${esc(x.m.part || 'no part')} → ${esc(x.part || 'no part')}</span></div>`))}
      ${mkSection('Role changes', P.rerole.map(x => `<div class="mk-row"><span>${name(x.m)}</span><span>${esc(x.m.role || 'no role')} → ${esc(x.role || 'no role')}</span></div>`))}
      ${mkSection('Billing changes', P.rebill.map(x => `<div class="mk-row"><span>${name(x.m)}</span><span>${esc(billingLabel(x.m.billing) || 'none')} → ${esc(billingLabel(x.billing) || 'none')}</span></div>`))}
      ${mkSection('Measurements from MiKast', P.remeas.map(x => `<div class="mk-row"><span>${name(x.m)}</span><span>${esc(measLabels(x.keys))}</span></div>`))}
      ${P.both.length ? mkSection('Changed in both apps: choose', P.both.map((x, i) => mkPickRow(x, i, 'mkb'))) : ''}
      ${mkSection('Flagged (kept here)', P.flag.map(x => `<div class="mk-row"><span>${name(x.m)}</span><span class="warn">${esc(mikastFlagText(x.flag))}</span></div>`))}
      ${mkSection('Back in MiKast (flag cleared)', P.unflag.map(x => `<div class="mk-row"><span>${name(x.m)}</span><span></span></div>`))}
      ${P.count ? '' : '<div class="f-hint" style="padding:12px 4px">No changes.</div>'}
    </div>
    <div class="im-note">${isProd() ? 'Roles and billings set by hand here are never changed by a re-sync.' : 'Voice parts set by hand here are never changed by a re-sync.'}
      Measurements changed only here (●) are kept, and go to MiKast when you save.</div>
    <div class="modal-btns"><button class="mi-btn" id="mkCancel">${esc(mk.cancelLabel || 'Not Now')}</button><button class="mi-btn mi-btn-go" id="mkApply" style="padding:9px 18px"${P.count ? '' : ' disabled'}>Apply ${P.count || ''} Change${P.count === 1 ? '' : 's'}</button></div>`;
}

mkBody.addEventListener('change', e => {
  const pk = e.target.dataset && e.target.dataset.mkb;
  if (mk && pk != null && e.target.checked) {
    const list = mk.kind === 'preview' ? mk.plan.both : mk.kind === 'send' ? mk.rows : [];
    if (list[+pk]) list[+pk].pick = e.target.value;
    return;
  }
  if (mk && mk.kind === 'groups' && e.target.name === 'mkGroup') {
    mk.chosen = e.target.value;
    document.getElementById('mkLinkGo').disabled = false;
  }
});
mkBody.addEventListener('click', e => {
  if (!mk) return;
  if (e.target.id === 'mkCancel') { mkClose(false); return; }
  if (mk.kind === 'send') {
    const all = e.target.closest('[data-mkall]');
    if (all) { mk.rows.forEach(r => { r.pick = all.dataset.mkall; }); renderMk(); return; }
    if (e.target.id === 'mkSendGo') { const done = mk.done; mkOverlay.classList.remove('open'); mk = null; done(true); }
    return;
  }
  if (e.target.id === 'mkLinkGo' && mk.kind === 'groups' && mk.chosen) { mkFinishLink(); return; }
  if (e.target.id === 'mkApply' && mk.kind === 'preview') {
    const P = mk.plan;
    mkClose(true);
    mkApply(P);
    toast(`${P.count} change${P.count === 1 ? '' : 's'} from MiKast`, 'ok');
  }
});
function mikastKeydown(e) {
  if (!mikastOpen()) return false;
  if (e.key === 'Escape') { e.preventDefault(); mkClose(false); }
  return true;
}

function mkShowPreview(plan, title, sub, opts) {
  mk = Object.assign({ kind: 'preview', plan, title, sub }, opts || {});
  renderMk();
  mkOverlay.classList.add('open');
}

// ── Commands ──────────────────────────────────────────────────────────
async function mkLinkStart(ensembleId) {
  if (isChoir() && !ensembleById(ensembleId)) { toast('Choose an ensemble first: each one links to its own MiKast group.', 'err'); return; }
  let r;
  try { r = await bridge.mikast.pick('Link to MiKast: choose the production'); } catch (err) { r = { error: cleanErr(err) }; }
  if (!r || r.canceled) return;
  if (r.error) { toast(r.error, 'err'); return; }
  const free = r.prod.groups.filter(g => !doc.mikastLinks.some(l => l.prodId === r.prod.id && l.groupId === g.id));
  mk = { kind: 'groups', path: r.path, prod: r.prod, chosen: free.length === 1 ? free[0].id : '', ensembleId: isChoir() ? ensembleId : '' };
  renderMk();
  mkOverlay.classList.add('open');
}

async function mkFinishLink() {
  const g = mk.prod.groups.find(x => x.id === mk.chosen);
  if (!g) return;
  const link = { id: uid(), path: mk.path, prodId: mk.prod.id, prodName: mk.prod.name, groupId: g.id, groupName: g.name,
    ensembleId: mk.ensembleId, savedAt: '', lastSync: '' };
  // Another link to the same production at an older path follows the new one
  doc.mikastLinks.forEach(l => { if (l.prodId === link.prodId) l.path = link.path; });
  doc.mikastLinks.push(link);
  mkClose(true);
  const results = await mkReadLinks(doc.mikastLinks);
  const plan = mkPlan(results);
  if (!plan.count) {
    // Nothing to change (an empty group, or everyone already here): keep the link
    mkApply(plan);
    toast(`Linked to ${g.name}. No changes needed.`, 'ok');
    return;
  }
  const ens = ensembleById(link.ensembleId);
  mkShowPreview(plan, `Link ${g.name}`, `${link.prodName} › ${g.name}${ens ? ' → ' + ens.name : ''}: what changes in this ${fileNoun()}`, {
    cancelLabel: 'Cancel',
    onCancel: () => { doc.mikastLinks = doc.mikastLinks.filter(l => l.id !== link.id); renderSetup(); }
  });
}

async function mkResync(why) {
  if (!doc.mikastLinks.length) return;
  const results = await mkReadLinks(doc.mikastLinks);
  const plan = mkPlan(results);
  const problems = results.filter(r => r.status !== 'ok');
  if (why === 'open') {
    // Only files saved since the last sync are worth a question
    const changed = results.some(r => r.status === 'ok' && r.prod.savedAt !== r.link.savedAt);
    if (problems.length) toast(`MiKast: ${problems.map(r => `${r.link.groupName} (${r.msg.toLowerCase()})`).join(', ')}. See ${kindInfo().setup}.`, 'err');
    if (!changed) return;
    if (!plan.count && !plan.both.length) { mkApply(plan); dirty = false; renderHeader(); return; }     // only the save times moved on
    mkShowPreview(plan, 'MiKast Has Changed', `Since this ${fileNoun()} was last synced. Review the changes:`);
    return;
  }
  if (!plan.count && !problems.length && !plan.both.length) { mkApply(plan); toast('Already up to date with MiKast', 'ok'); return; }
  mkShowPreview(plan, 'Re-sync with MiKast', doc.mikastLinks.map(l => `${l.prodName} › ${l.groupName}`).join(' · '));
}
function mikastCheckOnOpen() { mkResync('open'); }

async function mkFindFile(linkId) {
  const link = linkById(linkId);
  if (!link) return;
  let r;
  try { r = await bridge.mikast.pick(`Find ${link.prodName}.mikast`); } catch (err) { r = { error: cleanErr(err) }; }
  if (!r || r.canceled) return;
  if (r.error) { toast(r.error, 'err'); return; }
  if (link.prodId && r.prod.id !== link.prodId) {
    toast(`That is “${r.prod.name}”, a different MiKast production. To use it, Unlink and link to it instead.`, 'err');
    return;
  }
  doc.mikastLinks.forEach(l => { if (l.prodId === link.prodId) l.path = r.path; });
  markDirty();
  renderSetup();
  mkResync('find');
}

async function mkUnlink(linkId) {
  const link = linkById(linkId);
  if (!link) return;
  const others = doc.mikastLinks.filter(l => l.id !== linkId);
  const prodStays = others.some(l => l.prodId === link.prodId);
  // People who came only through this link (or through no group any more, with no other link to their production)
  const theirs = doc.people.filter(m => m.source === 'mikast' && m.mikastProd === link.prodId &&
    m.mikastLinks.every(id => id === linkId) && (m.mikastLinks.length || !prodStays));
  const ans = await ask(`Unlink ${link.prodName} › ${link.groupName}?`,
    theirs.length ? `${theirs.length} ${theirs.length === 1 ? 'person came' : 'people came'} from it. Keep them as typed-in people (with their measurements${isChoir() ? ' and in the same ensemble' : ''}), or remove them from this ${fileNoun()}?` : 'No one came only from this group.',
    theirs.length ? [{ label: 'Cancel', value: '' }, { label: 'Remove Them', value: 'remove', cls: 'mi-btn-red' }, { label: 'Keep Them', value: 'keep', cls: 'mi-btn-go' }]
                  : [{ label: 'Cancel', value: '' }, { label: 'Unlink', value: 'keep', cls: 'mi-btn-go' }], '');
  if (!ans) return;
  if (ans === 'remove') {
    const ids = new Set(theirs.map(m => m.id));
    doc.people = doc.people.filter(m => !ids.has(m.id));
    if (ids.has(selectedId)) selectedId = null;
  } else {
    theirs.forEach(mkMakeTyped);                 // before the link goes, so their ensemble is kept
  }
  doc.mikastLinks = others;
  doc.people.forEach(m => { m.mikastLinks = m.mikastLinks.filter(id => id !== linkId); });
  if (!doc.mikastLinks.some(l => l.prodId === link.prodId)) {
    doc.mikastLeftOut = doc.mikastLeftOut.filter(k => !k.startsWith(link.prodId + ':'));
  }
  markDirty();
  renderAll();
}

// A MiKast person becomes an ordinary typed-in person (keeps part, role, ensembles, measurements)
function mkMakeTyped(m) {
  m.ensembleIds = [...new Set([...m.ensembleIds, ...linkedEnsembleIds(m)])];
  Object.assign(m, { source: 'manual', mikastId: null, mikastProd: '', mikastLinks: [], mikastFlag: '', mikastPart: '', mikastRole: '', mikastBilling: '',
    partManual: false, roleManual: false, billingManual: false, mikastShot: '', measBase: {}, measPending: {}, measUnsent: false, measWaiting: false, measUnsentKeys: [] });
}

// ── Settings / ensemble card: the links ───────────────────────────────
// ensembleId: the ensemble whose links these are (Choir), '' for the file (Show Choir, Play / Musical)
function mikastLinksHtml(ensembleId) {
  const links = doc.mikastLinks.filter(l => l.ensembleId === ensembleId);
  const left = doc.mikastLeftOut.length;
  const rows = links.map(l => `
    <div class="mk-link">
      <div class="mk-link-name">${esc(l.prodName)} › <b>${esc(l.groupName)}</b></div>
      <div class="mk-link-meta" title="${esc(l.path)}">${l.lastSync ? 'synced ' + esc(fmtWhen(l.lastSync)) : 'not synced yet'} · ${esc(baseName(l.path))}</div>
      <div class="mk-link-btns"><button class="mi-btn" data-act="mk-find" data-link="${esc(l.id)}" title="The MiKast file moved or was renamed, or there is a new one for next year">Find File…</button>
        <button class="mi-btn mi-btn-stop" data-act="mk-unlink" data-link="${esc(l.id)}">Unlink</button></div>
    </div>`).join('');
  const who = isChoir() ? 'Singers' : 'People';
  return `<div class="f-row top"><span class="mi-label" style="padding-top:6px">MiKast</span>
    <div>${rows || `<div class="f-static dim">Not linked. ${who} can come from a MiKast group, with names, headshots and measurements, kept up to date with Re-sync.</div>`}
      <div class="mk-actions"><button class="mi-btn mi-btn-go" data-act="mk-link">+ Link to MiKast…</button>
        ${doc.mikastLinks.length ? `<button class="mi-btn" data-act="mk-resync" title="Read MiKast again and show what changed">Re-sync${isChoir() && doc.mikastLinks.length > links.length ? ' All' : ''}</button>` : ''}</div>
      ${left && !isChoir() ? `<div class="f-hint">${left} ${left === 1 ? 'person' : 'people'} deleted here ${left === 1 ? 'is' : 'are'} left out of re-syncs. <button class="t-link" data-act="mk-bringback">Bring Back</button></div>` : ''}
      <div class="f-hint">MiKostume reads MiKast. Measurements changed here go back to MiKast once write-back is built (Phase 3).</div>
    </div></div>`;
}
function mikastSetupAct(act, linkId, ensembleId) {
  if (act === 'mk-link') mkLinkStart(ensembleId);
  else if (act === 'mk-resync') mkResync('button');
  else if (act === 'mk-find') mkFindFile(linkId);
  else if (act === 'mk-unlink') mkUnlink(linkId);
  else if (act === 'mk-send') { mikastSend(false).then(r => { if (r && (r.sent || r.queued)) markDirty(); renderAll(); }); }
  else if (act === 'mk-bringback') { doc.mikastLeftOut = []; markDirty(); renderSetup(); mkResync('button'); }
}

// ── Person card: MiKast bits ──────────────────────────────────────────
function mikastCardHtml(m) {
  if (m.source !== 'mikast') return '';
  const link = doc.mikastLinks.find(l => m.mikastLinks.includes(l.id)) || doc.mikastLinks.find(l => l.prodId === m.mikastProd);
  return `<div class="mk-card${m.mikastFlag ? ' flagged' : ''}">
    <div>${m.mikastFlag ? `⚠ <b>${esc(mikastFlagText(m.mikastFlag))}.</b> Kept here.` : `From MiKast${link ? `: ${esc(link.prodName)} › ${esc(link.groupName)}` : ''}. Names and pronouns change in MiKast, then Re-sync.`}</div>
    ${m.mikastFlag ? `<div class="mk-card-btns"><button class="mi-btn" data-act="mk-typed" title="Keep them, no longer linked to MiKast">Keep as Typed-in</button><button class="mi-btn mi-btn-stop" data-act="delete">Delete Person</button></div>` : ''}
  </div>`;
}
function mikastPartNote(m) {
  if (m.source !== 'mikast') return '';
  const said = m.mikastPart || 'none';
  if (!m.partManual || m.part === m.mikastPart) return `<div class="f-hint">MiKast section: ${esc(said)}${m.partManual ? '' : ' · follows MiKast'}</div>`;
  return `<div class="f-hint">Set by hand here (MiKast says ${esc(said)}). <button class="t-link" data-act="mk-usepart">Use MiKast’s</button></div>`;
}
function mikastRoleNote(m) {
  if (m.source !== 'mikast') return '';
  const said = m.mikastRole || 'none';
  if (!m.roleManual || m.role === m.mikastRole) return `<div class="f-hint">MiKast role: ${esc(said)}${m.roleManual ? '' : ' · follows MiKast'}</div>`;
  return `<div class="f-hint">Typed here (MiKast says ${esc(said)}). <button class="t-link" data-act="mk-userole">Use MiKast’s</button></div>`;
}
function mikastBillingNote(m) {
  if (m.source !== 'mikast') return '';
  const said = billingLabel(m.mikastBilling) || 'none';
  if (!m.billingManual || m.billing === m.mikastBilling) return `<div class="f-hint">MiKast billing: ${esc(said)}${m.billingManual ? '' : ' · follows MiKast'}</div>`;
  return `<div class="f-hint">Set by hand here (MiKast says ${esc(said)}). <button class="t-link" data-act="mk-usebilling">Use MiKast’s</button></div>`;
}
function mikastCardAct(act, m) {
  if (act === 'mk-typed') { mkMakeTyped(m); markDirty(); renderPeople(); renderSetup(); toast(`${fullName(m)} is now typed in`, 'ok'); }
  else if (act === 'mk-usepart')    { m.part = m.mikastPart; m.partManual = false; markDirty(); renderPeople(); }
  else if (act === 'mk-userole')    { m.role = m.mikastRole; m.roleManual = false; markDirty(); renderPeople(); }
  else if (act === 'mk-usebilling') { m.billing = m.mikastBilling; m.billingManual = false; markDirty(); renderPeople(); }
}

// ── Write-back to MiKast (Phase 3, MiKostume_Phase3_Plan.md) ──────────
// Runs before every Save (Mike, 2026-11-01: automatically). For each MiKast production with
// changes: read it again, ask about boxes MiKast changed too, then main.js either writes the
// boxes into the .mikast (MiKast closed; a backup first) or leaves them in
// measurements-in.json for MiKast to pick up (MiKast open: "◐ waiting for MiKast").
// MiKast marks the person "updated by MiKostume (date)".
let mkSending = false;
function mkAskPick(rows) {
  return new Promise(resolve => {
    mk = { kind: 'send', rows, done: resolve };
    renderMk();
    mkOverlay.classList.add('open');
  });
}
async function mikastSend(quiet) {
  if (mkSending) return null;
  const people = doc.people.filter(p => p.source === 'mikast' && p.measUnsent);
  if (!people.length) return { sent: 0, queued: 0, left: 0 };
  mkSending = true;
  const res = { sent: 0, queued: 0, left: 0, errors: [], host: '' };
  try {
    const byProd = new Map();
    people.forEach(p => { if (!byProd.has(p.mikastProd)) byProd.set(p.mikastProd, []); byProd.get(p.mikastProd).push(p); });
    for (const [prodId, list] of byProd) {
      const link = doc.mikastLinks.find(l => l.prodId === prodId);
      if (!link) { res.left += list.length; continue; }
      let r;
      try { r = await bridge.mikast.read(link.path); } catch (err) { r = { error: cleanErr(err) }; }
      if (!r || r.missing || r.error || r.prod.id !== prodId) {
        res.left += list.length;
        res.errors.push(`${link.prodName}: ${r && r.missing ? 'file not found (use Find File…)' : r && r.error ? r.error : 'a different production is at that path'}`);
        continue;
      }
      const mkPeople = new Map(r.prod.people.map(x => [x.id, x]));
      // The boxes to send, and those MiKast changed too
      const rows = [], changes = [];
      list.forEach(p => {
        const mp = mkPeople.get(p.mikastId);
        if (!mp) { res.left++; return; }
        p.measUnsentKeys.forEach(k => {
          const was = p.measBase[k] || '', now = p.meas[k] || '', cur = mp.meas[k] || '';
          if (cur === now) { setBox(p.measBase, k, now); delete p.measPending[k]; return; }   // MiKast already has it
          if (cur !== was) rows.push({ m: p, k, mk: cur, mine: now, pick: 'mine' });
          else changes.push({ p, k, was, now });
        });
      });
      if (rows.length) {
        const go = await mkAskPick(rows);
        rows.forEach(x => {
          if (!go) return;                                                    // Not Now: they stay "not yet in MiKast"
          if (x.pick === 'mikast') { setBox(x.m.meas, x.k, x.mk); setBox(x.m.measBase, x.k, x.mk); delete x.m.measPending[x.k]; }
          else changes.push({ p: x.m, k: x.k, was: x.mk, now: x.mine });
        });
      }
      if (!changes.length) continue;
      const byPerson = new Map();
      changes.forEach(c => { if (!byPerson.has(c.p.mikastId)) byPerson.set(c.p.mikastId, { personId: c.p.mikastId, boxes: {} }); byPerson.get(c.p.mikastId).boxes[c.k] = { was: c.was, now: c.now }; });
      let w;
      try { w = await bridge.mikast.sendMeas(link.path, [...byPerson.values()], doc.name); } catch (err) { w = { error: cleanErr(err) }; }
      if (!w || w.error) { res.errors.push(`${link.prodName}: ${(w && w.error) || 'not sent'}`); continue; }
      const refused = new Set((w.conflicts || []).map(c => c.personId + '|' + c.k));
      changes.forEach(c => {
        if (refused.has(c.p.mikastId + '|' + c.k)) return;                   // MiKast changed it in the meantime: next time
        if (w.queued) { c.p.measPending[c.k] = c.now; res.queued++; res.host = w.host || ''; }
        else { setBox(c.p.measBase, c.k, c.now); delete c.p.measPending[c.k]; res.sent++; }
      });
    }
  } finally {
    mkSending = false;
    doc.people.forEach(refreshUnsent);
  }
  res.left = doc.people.filter(p => p.measUnsent).length;
  if (!quiet || res.errors.length) {
    const bits = [];
    if (res.sent) bits.push(`${res.sent} measurement${res.sent === 1 ? '' : 's'} saved in MiKast`);
    if (res.queued) bits.push(`${res.queued} waiting for MiKast${res.host ? ' (open on ' + res.host + ')' : ''}`);
    if (res.errors.length) bits.push('not sent: ' + res.errors.join('; '));
    if (bits.length) toast(bits.join(' · '), res.errors.length ? 'err' : 'ok');
  } else if (res.sent || res.queued) {
    toast(`${res.sent + res.queued} measurement${res.sent + res.queued === 1 ? '' : 's'} sent to MiKast${res.queued ? ' (waiting for MiKast to pick up)' : ''}`, 'ok');
  }
  return res;
}

// ── Start (after app.js, setup.js and this file have all loaded) ──────
setMode(mode);
renderAll();
showStart(false);                // app.js: Choir, Show Choir, Play / Musical or Open File
