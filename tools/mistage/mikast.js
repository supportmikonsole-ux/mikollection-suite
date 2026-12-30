'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiStage: MiKast link (Phase 2)
   An Ensemble can link to one or more MiKast groups (Mike, 2026-10-23:
   a second group is fine). MiStage only READS the .mikast file.
   Re-sync, always shown as a preview first:
     - people in a linked group are added (or matched by name to members
       typed in before the link)
     - name changes follow MiKast
     - MiKast's Section sets the voice part, unless the part was set by
       hand in MiStage. In Dramatic files (Phase 10) MiKast's Billing sets the
       billing instead (none = Chorus) and its Role / track sets the role,
       unless either was set by hand here. Sections that aren't voices (Band, Dancer) become
       new parts too (they matter once blocking arrives)
     - people made inactive, taken out of every linked group, or deleted
       in MiKast are flagged, never deleted
   On opening an Ensemble, any linked file that changed since the last
   sync is read and the preview shown (Mike: option b).
   Loaded after app.js and setups.js.
   ════════════════════════════════════════════════════════════════════ */

const MK_FLAGS = {
  inactive:   'Inactive in MiKast',
  notInGroup: 'No longer in a linked MiKast group',
  removed:    'Deleted from MiKast'
};
function mikastFlagText(f) { return MK_FLAGS[f] || ''; }

function normalizeLinks(raw) {
  const s = v => (v == null ? '' : String(v));
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).filter(l => l && typeof l === 'object' && l.path && l.groupId)
    .map(l => ({ id: s(l.id) || uid(), path: s(l.path), prodId: s(l.prodId), prodName: s(l.prodName) || 'MiKast production',
      groupId: s(l.groupId), groupName: s(l.groupName) || 'Group', savedAt: s(l.savedAt), lastSync: s(l.lastSync) }))
    .filter(l => { const k = l.prodId + '|' + l.groupId; if (seen.has(k)) return false; seen.add(k); return true; });
}
function linkById(id) { return ens.mikastLinks.find(l => l.id === id) || null; }
function mkKey(prodId, personId) { return prodId + ':' + personId; }
function fmtWhen(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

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
function nameKey2(first, last) { return `${String(first || '').trim().toLowerCase()}|${String(last || '').trim().toLowerCase()}`; }
function sameIds(a, b) { return a.length === b.length && a.every(x => b.includes(x)); }

function mkPlan(results) {
  const plan = { results, add: [], match: [], rename: [], repart: [], rerole: [], reheight: [], flag: [], unflag: [], silent: [] };
  const drama = ens.kind === 'dramatic';
  const ok = results.filter(r => r.status === 'ok');
  // Everyone in a linked group, once per person (a person can be in two linked groups)
  const want = new Map();             // key -> { p, prodId, linkIds[] }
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
  // A link that couldn't be read leaves its production alone (nothing flagged because of a missing file)
  const unreadable = new Set(results.filter(r => r.status !== 'ok').map(r => r.link.prodId));
  ok.forEach(r => unreadable.delete(r.prod.id));

  const byKey = new Map(ens.members.filter(m => m.source === 'mikast').map(m => [mkKey(m.mikastProd, m.mikastId), m]));
  const leftOut = new Set(ens.mikastLeftOut);
  // Typed members who could be the same person (Mike: match them by name)
  const typedByName = new Map();
  ens.members.filter(m => m.source !== 'mikast').forEach(m => {
    const k = nameKey2(m.first, m.last);
    if (!typedByName.has(k)) typedByName.set(k, []);
    typedByName.get(k).push(m);
  });
  const wantByName = new Map();
  for (const [k, w] of want) if (!byKey.has(k) && w.p.active) { const n = nameKey2(w.p.first, w.p.last); wantByName.set(n, (wantByName.get(n) || 0) + 1); }

  for (const [k, w] of want) {
    const p = w.p, m = byKey.get(k);
    const part = mkPersonPart(p);                        // by name, by alias, or a new part (Dramatic: the billing)
    // Height (Phase 14, Height Order): MiKast's free text, read as inches (null when it can't be)
    const hRaw = p.height || '', h = hRaw ? parseHeight(hRaw, w.unit) : null;
    if (m) {
      if (!sameIds(m.mikastLinks, w.linkIds) || m.mikastSection !== p.section || m.mikastRole !== (p.role || '') || m.mikastBilling !== (p.billing || ''))
        plan.silent.push({ m, linkIds: w.linkIds, section: p.section, role: p.role || '', billing: p.billing || '' });
      if (!p.active) { if (m.mikastFlag !== 'inactive') plan.flag.push({ m, flag: 'inactive' }); continue; }
      if (m.mikastFlag) plan.unflag.push({ m });
      if (m.first !== p.first || m.last !== p.last) plan.rename.push({ m, first: p.first, last: p.last });
      if (!m.partManual && (part.isNew || part.id !== m.part)) plan.repart.push({ m, part });
      if (drama && !m.roleManual && (p.role || '') !== m.role) plan.rerole.push({ m, role: p.role || '' });
      if (!drama && hRaw !== m.mikastHeightRaw) plan.reheight.push({ m, raw: hRaw, inches: h });
      continue;
    }
    if (!p.active || leftOut.has(k)) continue;
    const n = nameKey2(p.first, p.last);
    const typed = typedByName.get(n) || [];
    if (typed.length === 1 && wantByName.get(n) === 1) {
      plan.match.push({ m: typed[0], p, prodId: w.prodId, linkIds: w.linkIds, part, hRaw, h });
      typedByName.delete(n);
    } else {
      plan.add.push({ p, prodId: w.prodId, linkIds: w.linkIds, part, hRaw, h });
    }
  }
  // Linked members no longer wanted
  ens.members.filter(m => m.source === 'mikast' && prodPeople.has(m.mikastProd) && !want.has(mkKey(m.mikastProd, m.mikastId))).forEach(m => {
    const p = prodPeople.get(m.mikastProd).get(m.mikastId);
    const flag = !p ? 'removed' : !p.active ? 'inactive' : 'notInGroup';
    if (m.mikastFlag !== flag) plan.flag.push({ m, flag });
    if (m.mikastLinks.length) plan.silent.push({ m, linkIds: [], section: p ? p.section : m.mikastSection, role: p ? p.role || '' : m.mikastRole, billing: p ? p.billing || '' : m.mikastBilling });
  });
  plan.count = plan.add.length + plan.match.length + plan.rename.length + plan.repart.length + plan.rerole.length + plan.reheight.length + plan.flag.length + plan.unflag.length;
  // Heights MiKast has that can't be read, for people added or matched (a changed one shows under Height changes)
  plan.badHeight = ens.kind === 'dramatic' ? [] : [...plan.add.map(x => ({ who: [x.p.first, x.p.last].filter(Boolean).join(' '), raw: x.hRaw, h: x.h })),
    ...plan.match.map(x => ({ who: fullName(x.m), raw: x.hRaw, h: x.h }))]
    .filter(x => x.raw && x.h == null);
  plan.newParts = [...new Set([...plan.add, ...plan.match, ...plan.repart].filter(x => x.part.isNew).map(x => x.part.name))];
  return plan;
}

function mkApply(plan) {
  const partIds = () => new Set(ens.parts.map(p => p.id));
  const partFor = part => part.isNew ? ((addPart(part.name) || {}).id || '') : part.id;
  const age = commonAge();                                // app.js
  plan.add.forEach(x => {
    const drama = ens.kind === 'dramatic';
    ens.members.push(normalizeMember({ id: uid(), first: x.p.first, last: x.p.last, part: partFor(x.part), age, role: drama ? x.p.role || '' : '',
      source: 'mikast', mikastId: x.p.id, mikastProd: x.prodId, mikastLinks: x.linkIds, mikastSection: x.p.section,
      mikastRole: x.p.role || '', mikastBilling: x.p.billing || '', mikastHeight: x.h, mikastHeightRaw: x.hRaw }, partIds()));
  });
  plan.match.forEach(x => {
    const m = x.m, mkPart = partFor(x.part);
    Object.assign(m, { source: 'mikast', mikastId: x.p.id, mikastProd: x.prodId, mikastLinks: x.linkIds, mikastSection: x.p.section, mikastFlag: '',
      mikastRole: x.p.role || '', mikastBilling: x.p.billing || '', mikastHeight: x.h, mikastHeightRaw: x.hRaw });
    m.first = x.p.first; m.last = x.p.last;
    // Dramatic: a role already typed here stays (and counts as set by hand); none yet: MiKast's
    if (ens.kind === 'dramatic') {
      if (!m.role) { m.role = x.p.role || ''; m.roleManual = false; }
      else m.roleManual = m.role !== (x.p.role || '');
    }
    // A part already chosen here stays (and counts as set by hand); none yet: MiKast's
    if (!m.part) { m.part = mkPart; m.partManual = false; }
    else m.partManual = m.part !== mkPart;
  });
  plan.rename.forEach(x => { x.m.first = x.first; x.m.last = x.last; });
  plan.repart.forEach(x => { x.m.part = partFor(x.part); });
  plan.rerole.forEach(x => { x.m.role = x.role; });
  plan.reheight.forEach(x => { x.m.mikastHeight = x.inches; x.m.mikastHeightRaw = x.raw; });
  plan.flag.forEach(x => { x.m.mikastFlag = x.flag; });
  plan.unflag.forEach(x => { x.m.mikastFlag = ''; });
  plan.silent.forEach(x => { x.m.mikastLinks = x.linkIds; x.m.mikastSection = x.section; x.m.mikastRole = x.role; x.m.mikastBilling = x.billing; });
  const now = new Date().toISOString();
  plan.results.filter(r => r.status === 'ok').forEach(r => {
    const g = r.prod.groups.find(x => x.id === r.link.groupId);
    Object.assign(r.link, { prodId: r.prod.id, prodName: r.prod.name, groupName: g ? g.name : r.link.groupName, savedAt: r.prod.savedAt, lastSync: now });
  });
  markDirty();
  resortList();                                           // app.js: MiKast changes sort the list once
  renderAll();
}

// ── Preview / group windows ───────────────────────────────────────────
const mkOverlay = document.getElementById('mkOverlay');
const mkBody = document.getElementById('mkBody');
let mk = null;          // { kind:'groups', path, prod, chosen } | { kind:'preview', plan, title, sub, onCancel }
function mikastOpen() { return mkOverlay.classList.contains('open'); }
function mkClose(applied) {
  const cancel = mk && mk.kind === 'preview' && !applied ? mk.onCancel : null;
  mkOverlay.classList.remove('open');
  mk = null;
  if (cancel) cancel();
}

function mkPartChip(part) {
  const w = ens.kind === 'dramatic' ? 'billing' : 'part';
  if (!part.name) return `<span class="p-none">no ${w}</span>`;
  if (part.isNew) return `${esc(part.name)} <span class="im-new">new ${w}</span>`;
  return `<span class="swatch" style="background:${partColor(part.id)}"></span>${esc(part.name)}`;
}
function mkSection(title, rows) {
  if (!rows.length) return '';
  return `<div class="mk-sec"><div class="mk-sec-title">${esc(title)} <span>${rows.length}</span></div>
    <div class="mk-rows">${rows.join('')}</div></div>`;
}

function renderMk() {
  if (mk.kind === 'groups') {
    const counts = g => mk.prod.people.filter(p => p.active && p.groups.includes(g.id)).length;
    const linked = g => ens.mikastLinks.some(l => l.prodId === mk.prod.id && l.groupId === g.id);
    mkBody.innerHTML = `
      <div class="modal-title">Link to MiKast</div>
      <div class="modal-sub">${esc(mk.prod.name)} · choose the group whose people are in this ${esc(fileNoun())}</div>
      <div class="mk-groups mi-scroll">${mk.prod.groups.length ? mk.prod.groups.map(g => `
        <label class="pr-kind mk-group${linked(g) ? ' off' : ''}"><input type="radio" name="mkGroup" value="${esc(g.id)}"${linked(g) ? ' disabled' : ''}${mk.chosen === g.id ? ' checked' : ''}>
          ${esc(g.name)} <span>${counts(g)} active${linked(g) ? ' · already linked' : ''}</span></label>`).join('')
        : '<div class="f-hint">This production has no groups.</div>'}</div>
      <div class="modal-btns"><button class="mi-btn" id="mkCancel">Cancel</button><button class="mi-btn mi-btn-go" id="mkLinkGo" style="padding:9px 18px"${mk.chosen ? '' : ' disabled'}>Link</button></div>`;
    return;
  }
  const P = mk.plan;
  const name = m => esc(fullName(m) || '(no name)');
  const pname = p => esc([p.first, p.last].filter(Boolean).join(' ') || '(no name)');
  const problems = P.results.filter(r => r.status !== 'ok');
  const drama = ens.kind === 'dramatic';
  const role = r => drama ? `${r ? esc(r) : '<span class="p-none">no role</span>'} · ` : '';
  mkBody.innerHTML = `
    <div class="modal-title">${esc(mk.title)}</div>
    <div class="modal-sub">${esc(mk.sub)}</div>
    ${problems.length ? `<div class="mk-problems">${problems.map(r => `<div class="f-warn">⚠ ${esc(r.link.prodName)} › ${esc(r.link.groupName)}: ${esc(r.msg)}. Nothing from it changes.</div>`).join('')}</div>` : ''}
    <div class="mk-list mi-scroll">
      ${mkSection('Added', P.add.map(x => `<div class="mk-row"><span>${pname(x.p)}</span><span>${role(x.p.role)}${mkPartChip(x.part)}</span></div>`))}
      ${mkSection('Matched to members already here', P.match.map(x => `<div class="mk-row"><span>${name(x.m)}</span><span>${drama ? (x.m.role ? '<span class="p-none">keeps their role</span> · ' : role(x.p.role)) : ''}${x.m.part ? `<span class="p-none">keeps their ${drama ? 'billing' : 'part'}</span>` : mkPartChip(x.part)}</span></div>`))}
      ${mkSection('Name changes', P.rename.map(x => `<div class="mk-row"><span>${name(x.m)}</span><span>→ ${esc([x.first, x.last].filter(Boolean).join(' '))}</span></div>`))}
      ${mkSection(drama ? 'Role changes' : '', P.rerole.map(x => `<div class="mk-row"><span>${name(x.m)}</span><span>${x.m.role ? esc(x.m.role) : 'no role'} → ${x.role ? esc(x.role) : 'no role'}</span></div>`))}
      ${mkSection(drama ? 'Billing changes' : 'Voice part changes', P.repart.map(x => `<div class="mk-row"><span>${name(x.m)}</span><span>${x.m.part ? esc(partName(x.m.part)) : `no ${drama ? 'billing' : 'part'}`} → ${mkPartChip(x.part)}</span></div>`))}
      ${mkSection('Height changes (for Height Order)', P.reheight.map(x => `<div class="mk-row"><span>${name(x.m)}</span><span>${x.m.mikastHeight ? esc(fmtHeight(x.m.mikastHeight)) : 'none'} → ${x.inches ? esc(fmtHeight(x.inches)) : x.raw ? `<span class="warn">“${esc(x.raw)}” can't be read</span>` : 'none'}${x.m.height ? ' <span class="p-none">(typed here, kept)</span>' : ''}</span></div>`))}
      ${P.badHeight.length ? mkSection('Heights MiStage can’t read (left blank)', P.badHeight.map(x => `<div class="mk-row"><span>${esc(x.who || '(no name)')}</span><span class="warn">“${esc(x.raw)}”</span></div>`)) : ''}
      ${mkSection('Flagged (kept, and kept where they are placed)', P.flag.map(x => `<div class="mk-row"><span>${name(x.m)}</span><span class="warn">${esc(mikastFlagText(x.flag))}</span></div>`))}
      ${mkSection('Back in MiKast (flag cleared)', P.unflag.map(x => `<div class="mk-row"><span>${name(x.m)}</span><span></span></div>`))}
      ${P.count ? '' : '<div class="f-hint" style="padding:12px 4px">No changes.</div>'}
    </div>
    ${P.newParts.length ? `<div class="im-note">New ${drama ? 'billing' : 'voice part'}${P.newParts.length === 1 ? '' : 's'}: ${esc(P.newParts.join(', '))}</div>` : ''}
    <div class="im-note">${drama ? 'Roles and billings set by hand in MiStage are never changed by a re-sync. No billing in MiKast comes in as Chorus.' : 'Voice parts set by hand in MiStage are never changed by a re-sync.'}</div>
    <div class="modal-btns"><button class="mi-btn" id="mkCancel">${mk.cancelLabel || 'Not Now'}</button><button class="mi-btn mi-btn-go" id="mkApply" style="padding:9px 18px"${P.count ? '' : ' disabled'}>Apply ${P.count || ''} Change${P.count === 1 ? '' : 's'}</button></div>`;
}

mkBody.addEventListener('change', e => {
  if (mk && mk.kind === 'groups' && e.target.name === 'mkGroup') {
    mk.chosen = e.target.value;
    document.getElementById('mkLinkGo').disabled = false;
  }
});
mkBody.addEventListener('click', e => {
  if (!mk) return;
  if (e.target.id === 'mkCancel') { mkClose(false); return; }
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
async function mkLinkStart() {
  let r;
  try { r = await bridge.mikast.pick('Link to MiKast: choose the production'); } catch (err) { r = { error: cleanErr(err) }; }
  if (!r || r.canceled) return;
  if (r.error) { toast(r.error, 'err'); return; }
  const free = r.prod.groups.filter(g => !ens.mikastLinks.some(l => l.prodId === r.prod.id && l.groupId === g.id));
  mk = { kind: 'groups', path: r.path, prod: r.prod, chosen: free.length === 1 ? free[0].id : '' };
  renderMk();
  mkOverlay.classList.add('open');
}

async function mkFinishLink() {
  const g = mk.prod.groups.find(x => x.id === mk.chosen);
  const link = { id: uid(), path: mk.path, prodId: mk.prod.id, prodName: mk.prod.name, groupId: g.id, groupName: g.name, savedAt: '', lastSync: '' };
  // Another link to the same production at an older path follows the new one
  ens.mikastLinks.forEach(l => { if (l.prodId === link.prodId) l.path = link.path; });
  ens.mikastLinks.push(link);
  mkClose(true);
  const results = await mkReadLinks(ens.mikastLinks);
  const plan = mkPlan(results);
  if (!plan.count) {
    // Nothing to change (an empty group, or everyone already here): keep the link
    mkApply(plan);
    toast(`Linked to ${g.name}. No changes needed.`, 'ok');
    return;
  }
  mkShowPreview(plan, `Link ${g.name}`, `${link.prodName} › ${g.name}: what changes in this ${fileNoun()}`, {
    cancelLabel: 'Cancel',
    onCancel: () => { ens.mikastLinks = ens.mikastLinks.filter(l => l.id !== link.id); renderSetups(); }
  });
}

async function mkResync(why) {
  if (!ens.mikastLinks.length) return;
  const results = await mkReadLinks(ens.mikastLinks);
  const plan = mkPlan(results);
  const problems = results.filter(r => r.status !== 'ok');
  if (why === 'open') {
    // Only files saved since the last sync are worth a question
    const changed = results.some(r => r.status === 'ok' && r.prod.savedAt !== r.link.savedAt);
    if (problems.length) toast(`MiKast: ${problems.map(r => `${r.link.groupName} (${r.msg.toLowerCase()})`).join(', ')}. See ${isBlocking() ? 'Blocking' : 'Stage Plots'} › ${fileNoun()} settings.`, 'err');
    if (!changed || !plan.count) return;
    mkShowPreview(plan, 'MiKast Has Changed', `Since this ${fileNoun()} was last synced. Review the changes:`);
    return;
  }
  if (!plan.count && !problems.length) { mkApply(plan); toast('Already up to date with MiKast', 'ok'); return; }
  mkShowPreview(plan, 'Re-sync with MiKast', ens.mikastLinks.map(l => `${l.prodName} › ${l.groupName}`).join(' · '));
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
  ens.mikastLinks.forEach(l => { if (l.prodId === link.prodId) l.path = r.path; });
  markDirty();
  renderSetups();
  mkResync('find');
}

async function mkUnlink(linkId) {
  const link = linkById(linkId);
  if (!link) return;
  const others = ens.mikastLinks.filter(l => l.id !== linkId);
  const prodStays = others.some(l => l.prodId === link.prodId);
  // Members who came only through this link (or through no group any more, with no other link to their production)
  const theirs = ens.members.filter(m => m.source === 'mikast' && m.mikastProd === link.prodId &&
    m.mikastLinks.every(id => id === linkId) && (m.mikastLinks.length || !prodStays));
  const ans = await ask(`Unlink ${link.prodName} › ${link.groupName}?`,
    theirs.length ? `${theirs.length} member${theirs.length === 1 ? ' came' : 's came'} from it. Keep them as typed-in members (their places and labels stay), or remove them from the ${fileNoun()}?` : 'No members came only from this group.',
    theirs.length ? [{ label: 'Cancel', value: '' }, { label: 'Remove Them', value: 'remove', cls: 'mi-btn-red' }, { label: 'Keep Them', value: 'keep', cls: 'mi-btn-go' }]
                  : [{ label: 'Cancel', value: '' }, { label: 'Unlink', value: 'keep', cls: 'mi-btn-go' }], '');
  if (!ans) return;
  ens.mikastLinks = others;
  if (ans === 'remove') {
    const ids = new Set(theirs.map(m => m.id));
    ens.members = ens.members.filter(m => !ids.has(m.id));
    ids.forEach(id => setupsForgetMember(id));
    if (ids.has(selectedId)) selectedId = null;
  } else {
    theirs.forEach(mkMakeTyped);
  }
  if (!ens.mikastLinks.some(l => l.prodId === link.prodId)) {
    ens.mikastLeftOut = ens.mikastLeftOut.filter(k => !k.startsWith(link.prodId + ':'));
  }
  markDirty();
  renderAll();
}

// A MiKast member becomes an ordinary typed-in member (keeps part, label, age, places)
function mkMakeTyped(m) {
  Object.assign(m, { source: 'manual', mikastId: null, mikastProd: '', mikastLinks: [], mikastSection: '', mikastFlag: '', mikastRole: '', mikastBilling: '', roleManual: false,
    mikastHeight: null, mikastHeightRaw: '' });                                     // a height typed here stays
}

// ── Ensemble card: the links ──────────────────────────────────────────
function mikastEnsHtml() {
  const left = ens.mikastLeftOut.length;
  const links = ens.mikastLinks.map(l => `
    <div class="mk-link">
      <div class="mk-link-name">${esc(l.prodName)} › <b>${esc(l.groupName)}</b></div>
      <div class="mk-link-meta" title="${esc(l.path)}">${l.lastSync ? 'synced ' + esc(fmtWhen(l.lastSync)) : 'not synced yet'} · ${esc(baseName(l.path))}</div>
      <div class="mk-link-btns"><button class="mi-btn" data-act="mk-find" data-link="${esc(l.id)}" title="The MiKast file moved or was renamed">Find File…</button>
        <button class="mi-btn mi-btn-stop" data-act="mk-unlink" data-link="${esc(l.id)}">Unlink</button></div>
    </div>`).join('');
  return `<div class="f-row top"><span class="mi-label" style="padding-top:6px">MiKast</span>
    <div>${links || '<div class="f-static dim">Not linked. Members can come from a MiKast group, kept up to date with Re-sync.</div>'}
      <div class="mk-actions"><button class="mi-btn mi-btn-go" data-act="mk-link">+ Link to MiKast…</button>
        ${ens.mikastLinks.length ? '<button class="mi-btn" data-act="mk-resync" title="Read MiKast again and show what changed">Re-sync</button>' : ''}</div>
      ${left ? `<div class="f-hint">${left} member${left === 1 ? '' : 's'} deleted here ${left === 1 ? 'is' : 'are'} left out of re-syncs. <button class="t-link" data-act="mk-bringback">Bring Back</button></div>` : ''}
    </div></div>`;
}
function mikastEnsAct(act, linkId) {
  if (act === 'mk-link') mkLinkStart();
  else if (act === 'mk-resync') mkResync('button');
  else if (act === 'mk-find') mkFindFile(linkId);
  else if (act === 'mk-unlink') mkUnlink(linkId);
  else if (act === 'mk-bringback') { ens.mikastLeftOut = []; markDirty(); renderSetups(); mkResync('button'); }
}

// ── Member card: MiKast bits ──────────────────────────────────────────
function mikastCardHtml(m) {
  if (m.source !== 'mikast') return '';
  const link = ens.mikastLinks.find(l => m.mikastLinks.includes(l.id)) || ens.mikastLinks.find(l => l.prodId === m.mikastProd);
  return `<div class="mk-card${m.mikastFlag ? ' flagged' : ''}">
    <div>${m.mikastFlag ? `⚠ <b>${esc(mikastFlagText(m.mikastFlag))}.</b> Kept here, and kept where placed.` : `From MiKast${link ? `: ${esc(link.prodName)}` : ''}. Names change in MiKast, then Re-sync.`}</div>
    ${m.mikastFlag ? `<div class="mk-card-btns"><button class="mi-btn" data-act="mk-typed" title="Keep them, no longer linked to MiKast">Keep as Typed-in</button><button class="mi-btn mi-btn-stop" data-act="delete">Delete Member</button></div>` : ''}
  </div>`;
}
// MiKast's Section is a voice part. Dramatic files color by billing instead (Phase 10): MiKast's
// Billing field, none = Chorus (Blocking Scope §10). app.js billingWord / resolvePart.
function mkBillingPart(billing) { return resolvePart(billingWord(billing) || 'Chorus'); }
function mkPersonPart(p) { return ens.kind === 'dramatic' ? mkBillingPart(p.billing) : resolvePart(p.section); }
function mikastPartNote(m) {
  if (m.source !== 'mikast') return '';
  if (ens.kind === 'dramatic') {
    const mkPart = mkBillingPart(m.mikastBilling);
    const said = billingWord(m.mikastBilling) || 'none (Chorus)';
    if (!m.partManual || (!mkPart.isNew && mkPart.id === m.part)) return `<div class="f-hint">MiKast billing: ${esc(said)}${m.partManual ? '' : ' · follows MiKast'}</div>`;
    return `<div class="f-hint">Set by hand here (MiKast says ${esc(said)}). <button class="t-link" data-act="mk-usepart">Use MiKast’s</button></div>`;
  }
  const mkPart = resolvePart(m.mikastSection);
  const same = !mkPart.isNew && mkPart.id === m.part;
  if (!m.partManual || same) return `<div class="f-hint">MiKast section: ${esc(m.mikastSection || 'none')}${m.partManual ? '' : ' · follows MiKast'}</div>`;
  return `<div class="f-hint">Set by hand here (MiKast says ${esc(m.mikastSection || 'none')}). <button class="t-link" data-act="mk-usepart">Use MiKast’s</button></div>`;
}
// Under the Role box of a member from MiKast (Dramatic)
function mikastRoleNote(m) {
  if (m.source !== 'mikast') return '';
  const said = m.mikastRole || 'none';
  if (!m.roleManual || m.role === m.mikastRole) return `<div class="f-hint">MiKast role: ${esc(said)}${m.roleManual ? '' : ' · follows MiKast'}</div>`;
  return `<div class="f-hint">Typed here (MiKast says ${esc(said)}). <button class="t-link" data-act="mk-userole">Use MiKast’s</button></div>`;
}
function mikastCardAct(act, m) {
  if (act === 'mk-typed') { mkMakeTyped(m); markDirty(); renderMembers(); toast(`${fullName(m)} is now a typed-in member`, 'ok'); }
  else if (act === 'mk-userole') {
    m.role = m.mikastRole;
    m.roleManual = false;
    markDirty();
    renderMembers();
  }
  else if (act === 'mk-usepart') {
    const part = ens.kind === 'dramatic' ? mkBillingPart(m.mikastBilling) : resolvePart(m.mikastSection);
    m.part = part.isNew ? ((addPart(part.name) || {}).id || '') : part.id;
    m.partManual = false;
    markDirty();
    renderMembers();
  }
}

// ── Start (after app.js, setups.js and this file have all loaded) ─────
setMode(mode);
renderAll();
showStart(false);                // app.js: Choir, Show Choir, Dramatic or Open File (Phase 7)
