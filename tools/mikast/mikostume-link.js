'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKast: measurements from MiKostume (MiKostume_Phase3_Plan.md, 2026-11-01)
   While a production is open, MiKostume's changes arrive through
   mikostume-main.js (measurements-in.json). Each box is applied when
   MiKast still has the value MiKostume started from; a box changed here
   since then is shown with both values and the user picks. Then the
   production is saved at once (Mike, 2026-11-01), and the person's
   Measurements show "Updated by MiKostume (date)".
   Editing a box here takes it off that note.
   Loaded after app.js.
   ════════════════════════════════════════════════════════════════════ */

const kostApplied = new Set();     // entry ids applied this session, until MiKast has removed them
let kostBusy = false, kostAgain = false;
let kostFinish = null;             // closes the pick window (Save / Enter)

function kostDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString();
}
function kostToday() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function kostLabel(k) { const f = measField(k); return f ? f.label : k; }

// The note on the person's Measurements (app.js measCardHtml)
function measFromHtml(p) {
  if (!p.measFrom) return '';
  return `<div class="meas-from" id="measFrom">Updated by MiKostume ${esc(kostDate(p.measFrom.date))}${p.measFrom.boxes.length ? ': ' + esc(p.measFrom.boxes.map(kostLabel).join(', ')) : ''}</div>`;
}
// A box edited here is no longer "from MiKostume"
function measFromEdited(p, k) {
  if (!p.measFrom) return;
  p.measFrom.boxes = p.measFrom.boxes.filter(x => x !== k);
  if (!p.measFrom.boxes.length) delete p.measFrom;
  const n = document.getElementById('measFrom');
  if (n) { if (p.measFrom) n.outerHTML = measFromHtml(p); else n.remove(); }
}

bridge.kostume.onIncoming(async msg => {
  if (!msg || !prodPath || msg.prodPath !== prodPath) return;
  const fresh = (msg.entries || []).filter(e => !kostApplied.has(e.id));
  if (!fresh.length) return;
  if (kostBusy) { kostAgain = true; return; }
  kostBusy = true;
  try { await kostApply(fresh); }
  catch (err) { toast('Measurements from MiKostume: ' + cleanErr(err), 'err'); }
  finally {
    kostBusy = false;
    if (kostAgain) { kostAgain = false; bridge.kostume.recheck(); }
  }
});

async function kostApply(entries) {
  const ids = entries.map(e => e.id);
  const forPath = prodPath;
  const applied = [], conflicts = [];
  const set = (p, k, v) => { if (v) p.meas[k] = v; else delete p.meas[k]; };
  const mark = (p, k, date) => {
    const d = date || kostToday();
    // Every box MiKostume wrote (until typed over here), with the latest date
    const prev = p.measFrom ? p.measFrom.boxes : [];
    const latest = p.measFrom && p.measFrom.date > d ? p.measFrom.date : d;
    p.measFrom = { app: 'MiKostume', date: latest, boxes: [...new Set([...prev, k])] };
  };
  entries.forEach(e => {
    const p = personById(e.personId);
    if (!p) return;                                         // deleted here: nothing to do
    Object.entries(e.boxes || {}).forEach(([k, b]) => {
      if (!b || typeof b !== 'object') return;
      const cur = String(p.meas[k] || '').trim(), was = String(b.was || '').trim(), now = String(b.now || '').trim();
      if (cur === now) return;
      if (cur === was) { set(p, k, now); mark(p, k, e.date); applied.push({ p, k }); }
      else conflicts.push({ p, k, cur, now, date: e.date, pick: 'kost' });
    });
  });
  if (conflicts.length) {
    const go = await kostAsk(conflicts);
    conflicts.forEach(c => { if (go && c.pick === 'kost') { set(c.p, c.k, c.now); mark(c.p, c.k, c.date); applied.push(c); } });
  }
  if (prodPath !== forPath) return;                         // another production was opened meanwhile: they wait for this one
  ids.forEach(id => kostApplied.add(id));
  if (applied.length) {
    markDirty();
    renderList();
    if (applied.some(a => a.p.id === selectedId)) renderCard();
    const ok = await saveProd(false);                       // saved at once (Mike, 2026-11-01)
    if (!ok) {
      ids.forEach(id => kostApplied.delete(id));            // left in measurements-in.json for the next try
      toast('Measurements from MiKostume are applied but not saved yet. Save to keep them.', 'err');
      return;
    }
    const n = applied.length, who = new Set(applied.map(a => a.p.id)).size;
    toast(`${n} measurement${n === 1 ? '' : 's'} from MiKostume saved (${who} ${who === 1 ? 'person' : 'people'})`, 'ok');
  }
  await bridge.kostume.done(prodPath, ids);
}

// Boxes changed here since MiKostume read them: keep MiKast's, or take MiKostume's
function kostAsk(rows) {
  return new Promise(resolve => {
    const ov = document.getElementById('kostOverlay'), body = document.getElementById('kostBody');
    const unit = measUnitLabel(prod.measUnit);
    const val = (k, v) => { const f = measField(k); return v ? esc(v) + (f && f.kind === 'len' ? ' ' + unit : '') : '<span class="dim">(empty)</span>'; };
    const draw = () => {
      body.innerHTML = `<div class="modal-title">Measurements from MiKostume</div>
        <div class="modal-sub">These boxes were changed here too since MiKostume read them. Choose which value to keep.</div>
        <div class="kost-list">${rows.map((r, i) => `<div class="kost-row"><span>${esc(fullName(r.p) || '(no name)')} · <b>${esc(kostLabel(r.k))}</b></span>
          <span><label class="f-check"><input type="radio" name="kr${i}" data-kr="${i}" value="mikast"${r.pick === 'mikast' ? ' checked' : ''}> MiKast: ${val(r.k, r.cur)}</label>
          <label class="f-check"><input type="radio" name="kr${i}" data-kr="${i}" value="kost"${r.pick === 'kost' ? ' checked' : ''}> MiKostume: ${val(r.k, r.now)}</label></span></div>`).join('')}</div>
        <div class="modal-btns"><button class="mi-btn" data-kall="mikast">MiKast’s for All</button><button class="mi-btn" data-kall="kost">MiKostume’s for All</button>
          <button class="mi-btn mi-btn-go" id="kostGo" style="padding:9px 18px">Save</button></div>`;
    };
    const done = () => { kostFinish = null; ov.classList.remove('open'); body.removeEventListener('change', onChange); body.removeEventListener('click', onClick); resolve(true); };
    const onChange = e => { const i = e.target.dataset && e.target.dataset.kr; if (i != null) rows[+i].pick = e.target.value; };
    const onClick = e => {
      const a = e.target.closest('[data-kall]');
      if (a) { rows.forEach(r => { r.pick = a.dataset.kall; }); draw(); return; }
      if (e.target.id === 'kostGo') done();
    };
    body.addEventListener('change', onChange);
    body.addEventListener('click', onClick);
    kostFinish = done;
    draw();
    ov.classList.add('open');
  });
}
function kostOpen() { const ov = document.getElementById('kostOverlay'); return !!ov && ov.classList.contains('open'); }
// Keys while the window is open: Enter saves the picks; nothing else gets through (there is no Cancel:
// MiKostume's changes have to land one way or the other)
function kostKeydown(e) {
  if (!kostOpen()) return false;
  if (e.key === 'Enter' && kostFinish) { e.preventDefault(); kostFinish(); }
  else if (e.key === 'Escape') e.preventDefault();
  return true;
}
