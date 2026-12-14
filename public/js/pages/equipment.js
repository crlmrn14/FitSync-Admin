// Equipment status shown in the member app (was equipment.php)
import { db, fetchPath } from '../fs.js';
import { e, date, today, clean_text, valid_date, int, qs, randHex } from '../util.js';
import { redirect } from '../app/page-response.js';
import { flash, is_admin, require_admin, actor } from '../app/session.js';
import {
  equipment_all, eq_normalize, valid_eq_id, EQ_CATS, EQ_STATUS, EQ_TONE, eq_back_text, eq_audience,
  eq_notify,
} from '../features/equipment.js';
import { record_change, audit } from '../features/reports/audit.js';

const ICO = {
  available: '<path d="M20 6L9 17l-5-5"/>',
  maintenance: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
  repairing: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>',
  unavailable: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
};
const CAT_ICO = {
  cardio: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
  machine: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h6M9 11h6M9 15h6"/>',
  free: '<path d="M6 7v10M18 7v10M3 9v6M21 9v6M6 12h12"/>',
};
const stPill = (s) => '<span class="st ' + EQ_TONE[s] + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + ICO[s] + '</svg>' + EQ_STATUS[s] + '</span>';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export async function handle(ctx) {
  const admin = is_admin();
  const all = await equipment_all();

  if (ctx.method === 'POST') {
    const P = ctx.POST;
    const action = String(P.action || '');
    let id = String(P.id || '');
    if (action === 'delete') {
      require_admin();
      if (!valid_eq_id(id) || !all[id]) { flash('Equipment not found.', 'err'); redirect('equipment.html'); }
      await db().getReference('equipment/' + id).remove();
      await record_change('equipment', id, all[id], null, clean_text(P.reason || '', 200), 'Equipment: ' + all[id].name);
      await audit('equipment.delete', all[id].name);
      flash(all[id].name + ' was removed. It can be brought back from its record history in Reports.');
      redirect('equipment.html');
    }
    if (action === 'save') {
      const isNew = id === '';
      if (isNew) require_admin();
      if (!isNew && (!valid_eq_id(id) || !all[id])) { flash('Equipment not found.', 'err'); redirect('equipment.html'); }
      const old = isNew ? null : all[id];
      const item = old ? JSON.parse(JSON.stringify(old)) : eq_normalize({ ord: Object.keys(all).length + 1 });
      if (admin) {
        const name = clean_text(P.name || '', 60);
        if (name === '') { flash('Give the equipment a name.', 'err'); redirect('equipment.html?' + (isNew ? 'new=1' : 'id=' + encodeURIComponent(id))); }
        item.name = name;
        const cat = String(P.cat || '');
        if (EQ_CATS[cat]) item.cat = cat;
        item.units = Math.max(1, Math.min(99, int(P.units || 1)));
        item.about = clean_text(P.about || '', 200);
        item.muscles = String(P.muscles || '').split(',').map((x) => clean_text(x, 24)).filter((x) => x !== '').slice(0, 6);
      }
      let st = String(P.status || item.status);
      if (!EQ_STATUS[st]) st = item.status;
      item.status = st;
      const bd = String(P.back_date || ''), bt = String(P.back_time || '');
      item.backAt = (st === 'maintenance' || st === 'repairing') && valid_date(bd) ? bd + (/^([01]\d|2[0-3]):[0-5]\d$/.test(bt) ? ' ' + bt : '') : '';
      item.notice = clean_text(P.notice || '', 200);
      const statusChanged = old === null || old.status !== st;
      const changed = old === null || old.status !== item.status || old.backAt !== item.backAt || old.notice !== item.notice || old.name !== item.name
        || old.cat !== item.cat || old.units !== item.units || old.about !== item.about || !same(old.muscles, item.muscles);
      if (!changed) { flash('Nothing changed.'); redirect('equipment.html?id=' + encodeURIComponent(id)); }
      item.updatedAt = Date.now();
      item.updatedBy = actor();
      const doc = Object.assign({}, item);
      delete doc.followers;                                  // the app owns this list: never overwrite it
      if (isNew) {
        id = 'eq' + randHex(6).slice(0, 10);
        await db().getReference('equipment/' + id).set(doc);
      } else {
        await db().getReference('equipment/' + id).update(doc);
      }
      await record_change('equipment', id, old, item, '', 'Equipment: ' + item.name);
      await audit(isNew ? 'equipment.add' : (statusChanged ? 'equipment.status' : 'equipment.edit'), item.name, statusChanged ? EQ_STATUS[st] : '');
      let msg = item.name + (isNew ? ' added.' : ' saved.');
      if (!isNew && statusChanged && P.notify) {
        const n = await eq_notify(id, item);
        msg += ' ' + n + ' member' + (n === 1 ? '' : 's') + ' notified.';
      }
      flash(msg);
      redirect('equipment.html?id=' + encodeURIComponent(id));
    }
    redirect('equipment.html');
  }

  const filter = EQ_STATUS[ctx.GET.st || ''] ? String(ctx.GET.st) : '';
  const isNewView = admin && ctx.GET.new !== undefined;
  let sel = String(ctx.GET.id || '');
  if (!isNewView && !all[sel]) {
    sel = '';
    for (const k of Object.keys(all)) if (all[k].status !== 'available') { sel = k; break; }
    if (sel === '' && Object.keys(all).length) sel = Object.keys(all)[0];
  }
  const cur = isNewView ? eq_normalize({ ord: Object.keys(all).length + 1 }) : (all[sel] || null);
  const counts = {};
  Object.keys(EQ_STATUS).forEach((k) => { counts[k] = 0; });
  Object.values(all).forEach((x) => { counts[x.status]++; });
  const users = cur ? await fetchPath('users') : {};
  const reach = cur && !isNewView ? Object.keys(eq_audience(cur, users)).length : 0;
  const q = (extra) => 'equipment.html?' + qs(Object.assign({ st: filter, id: sel }, extra));

  let h = '<div class="top"><div><h1>Equip<em>ment</em></h1><p class="sub">What members see in the app. Change a status and the members following it are told.</p></div>'
    + (admin ? '<a class="btn ic" href="equipment.html?new=1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Add equipment</a>' : '') + '</div>'
    + '<div class="eq-tiles" role="group" aria-label="Filter by status">';
  Object.keys(EQ_STATUS).forEach((k) => {
    const on = filter === k;
    h += '<a class="eq-tile' + (on ? ' on' : '') + '" href="' + e(on ? 'equipment.html' : 'equipment.html?st=' + k) + '" aria-pressed="' + (on ? 'true' : 'false') + '">'
      + '<span class="eq-tl ' + EQ_TONE[k] + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + ICO[k] + '</svg>' + EQ_STATUS[k] + '</span><b>' + counts[k] + '</b></a>';
  });
  h += '</div><div class="split"><section class="w3 card c3 eq-list" aria-label="All equipment">'
    + (filter !== '' ? '<div class="ch" style="margin-bottom:4px"><span class="m">Showing <b style="color:var(--txt)">' + EQ_STATUS[filter] + '</b> only</span><a class="btn gh sm" href="equipment.html">Show all</a></div>' : '')
    + '<div class="tw" style="padding:0"><table><thead><tr><th scope="col">Equipment</th><th scope="col">Status</th><th scope="col">Back</th><th scope="col" style="text-align:right">Following</th></tr></thead><tbody>';
  let lastCat = null, shown = 0;
  Object.keys(all).forEach((k) => {
    const x = all[k];
    if (filter !== '' && x.status !== filter) return;
    shown++;
    if (x.cat !== lastCat) {
      lastCat = x.cat;
      const inCat = Object.values(all).filter((y) => y.cat === x.cat).length;
      h += '<tr class="eq-cat"><td colspan="4"><svg viewBox="0 0 24 24" aria-hidden="true">' + CAT_ICO[x.cat] + '</svg>' + EQ_CATS[x.cat] + ' · ' + inCat + '</td></tr>';
    }
    h += '<tr data-href="' + e(q({ id: k })) + '#edit"' + (k === sel && !isNewView ? ' class="sel"' : '') + '>'
      + '<td><a href="' + e(q({ id: k })) + '#edit" class="eq-nm">' + e(x.name) + '</a>' + (x.units > 1 ? ' <span class="m">×' + x.units + '</span>' : '') + '</td>'
      + '<td>' + (x.status === 'available' ? '<span class="dotok">Available</span>' : stPill(x.status)) + '</td>'
      + '<td class="m">' + (x.status === 'available' ? '—' : (x.backAt !== '' ? e(eq_back_text(x.backAt, false)) : 'No date')) + '</td>'
      + '<td style="text-align:right" class="' + (x.followers.length ? '' : 'm') + '">' + x.followers.length + '</td></tr>';
  });
  if (!shown) h += '<tr><td colspan="4" class="m">Nothing here.</td></tr>';
  h += '</tbody></table></div></section>';

  if (cur) {
    h += '<div class="w2 stack"><form id="edit" class="card c3 hl stack eq-edit" method="post" aria-label="' + (isNewView ? 'Add equipment' : 'Edit ' + e(cur.name)) + '" style="gap:18px">'
      + '<input type="hidden" name="action" value="save"><input type="hidden" name="id" value="' + (isNewView ? '' : e(sel)) + '">'
      + '<div><div class="eb">' + (isNewView ? 'New equipment' : EQ_CATS[cur.cat]) + '</div><h2 class="h2" style="font-size:30px;margin-top:4px">' + (isNewView ? 'Add equipment' : e(cur.name)) + '</h2></div>';
    if (admin) {
      h += '<details class="eq-more"' + (isNewView ? ' open' : '') + '><summary>' + (isNewView ? 'Details' : 'Name, category and description') + '</summary><div class="stack" style="margin-top:12px;gap:12px">'
        + '<div class="fld"><label for="e_name">Name</label><input id="e_name" name="name" maxlength="60" required value="' + e(cur.name) + '"></div>'
        + '<div class="f2" style="gap:12px"><div class="fld"><label for="e_cat">Category</label><select id="e_cat" name="cat">';
      Object.keys(EQ_CATS).forEach((ck) => { h += '<option value="' + ck + '"' + (cur.cat === ck ? ' selected' : '') + '>' + EQ_CATS[ck] + '</option>'; });
      h += '</select></div><div class="fld"><label for="e_units">Units</label><input id="e_units" name="units" type="number" min="1" max="99" value="' + cur.units + '"></div></div>'
        + '<div class="fld"><label for="e_about">Description <span>shown in the app</span></label><textarea id="e_about" name="about" rows="2" maxlength="200">' + e(cur.about) + '</textarea></div>'
        + '<div class="fld"><label for="e_mus">Muscles <span>comma separated</span></label><input id="e_mus" name="muscles" maxlength="120" value="' + e(cur.muscles.join(', ')) + '"></div></div></details>';
    }
    h += '<fieldset class="fstep"><legend class="eb" style="color:var(--txt);letter-spacing:0;text-transform:none;font-size:13px">Status</legend><div class="eq-st">';
    Object.keys(EQ_STATUS).forEach((k) => {
      h += '<label class="eq-opt ' + EQ_TONE[k] + '"><input type="radio" name="status" value="' + k + '"' + (cur.status === k ? ' checked' : '') + '><svg viewBox="0 0 24 24" aria-hidden="true">' + ICO[k] + '</svg>' + EQ_STATUS[k] + '</label>';
    });
    const bd = cur.backAt !== '' ? cur.backAt.slice(0, 10) : '', bt = cur.backAt.length > 10 ? cur.backAt.slice(11, 16) : '';
    h += '</div></fieldset><div class="f2 eq-back" style="gap:12px"' + (['maintenance', 'repairing'].includes(cur.status) ? '' : ' hidden') + '>'
      + '<div class="fld"><label for="e_bd">Back on</label><input id="e_bd" name="back_date" type="date" min="' + today() + '" value="' + e(bd) + '" style="color-scheme:dark"></div>'
      + '<div class="fld"><label for="e_bt">About <span>optional</span></label><input id="e_bt" name="back_time" type="time" value="' + e(bt) + '" style="color-scheme:dark"></div></div>'
      + '<div class="fld"><label for="e_note">Notice for members <span><b id="ncount">' + Array.from(cur.notice).length + '</b> / 200</span></label>'
      + '<textarea id="e_note" name="notice" rows="3" maxlength="200" placeholder="e.g. Replacing the seat cushion. Use the leg extension and leg curl meanwhile.">' + e(cur.notice) + '</textarea></div>';
    if (!isNewView) {
      h += '<label class="eq-ntf" id="ntfrow" hidden><input type="checkbox" name="notify" value="1" checked><span><b>Notify ' + reach + ' member' + (reach === 1 ? '' : 's') + '</b><small>' + cur.followers.length + ' following this · plus members who turned on every equipment change</small></span></label>';
    }
    h += '<div class="hacts" style="padding-top:16px;border-top:1px solid var(--line)"><button class="btn xl" type="submit" id="savebtn" style="flex:1">' + (isNewView ? 'Add equipment' : 'Save') + '</button>'
      + '<a class="btn gh xl" href="' + e(isNewView ? 'equipment.html' : q({})) + '">Cancel</a></div>';
    if (!isNewView) {
      h += '<div class="m">' + (cur.updatedAt ? 'Last changed ' + e(date('M j, g:i A', Math.floor(cur.updatedAt / 1000))) + (cur.updatedBy !== '' ? ' by ' + e(cur.updatedBy.split('@')[0]) : '') : '') + '</div>';
    }
    h += '</form>';
    if (admin && !isNewView) {
      h += '<form method="post" class="eq-del" id="eqdel" data-name="' + e(cur.name) + '"><input type="hidden" name="action" value="delete"><input type="hidden" name="id" value="' + e(sel) + '">'
        + '<button class="btn gh sm" type="submit">Remove ' + e(cur.name) + ' from the list</button></form>';
    }
    h += '</div>';
  }
  h += '</div>';
  return { title: 'Equipment', active: 'equipment', html: h, orig: cur ? cur.status : '' };
}

export async function after() {
  const f = document.querySelector('.eq-edit');
  if (!f) return;
  const chk = f.querySelector('input[name=status]:checked');
  const orig = chk ? chk.value : '';
  const st = () => { const x = f.querySelector('input[name=status]:checked'); return x ? x.value : orig; };
  function update() {
    const s = st();
    const back = f.querySelector('.eq-back'); if (back) back.hidden = !(s === 'maintenance' || s === 'repairing');
    const n = document.getElementById('ntfrow'); if (n) n.hidden = s === orig;
    const b = document.getElementById('savebtn');
    if (n && !n.hidden && n.querySelector('input').checked) b.textContent = 'Save and notify'; else if (b.textContent !== 'Add equipment') b.textContent = 'Save';
    document.getElementById('ncount').textContent = document.getElementById('e_note').value.length;
  }
  f.addEventListener('change', update); f.addEventListener('input', update); update();
  const d = document.getElementById('eqdel');
  if (d) d.addEventListener('submit', (ev) => { if (!confirm('Remove ' + d.dataset.name + ' from the list? Members will no longer see it.')) ev.preventDefault(); });
}
