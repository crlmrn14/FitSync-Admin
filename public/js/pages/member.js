// One member: add / edit / extend / deactivate / remove (was member.php)
import { db } from '../fs.js';
import {
  e, time, today, addDays, valid_date, clean_text, fmt_date, peso, valid_member_id, valid_email, date,
} from '../util.js';
import { redirect } from '../app/page-response.js';
import { flash, is_admin, require_admin, actor, sget, sset } from '../app/session.js';
import { member_doc, members, new_member_id, member_status_pill } from '../features/members.js';
import { plan_names, plan_days, plan_price } from '../features/billing/rates.js';
import { track, audit } from '../features/reports/audit.js';
import { occupancy_sync } from '../features/attendance/occupancy.js';
import { notify_member } from '../features/notices.js';
import { member_qr_required } from '../features/attendance/member-qr.js';
import { loadScript } from '../app/script-loader.js';

export async function handle(ctx) {
  const id = String(ctx.GET.id || '').trim().toUpperCase();
  const isNew = id === '';
  let m = null;
  if (!isNew) {
    if (!valid_member_id(id)) { flash('Member not found.', 'err'); redirect('members.html'); }
    m = await member_doc(id);
    if (!m) { flash('Member not found.', 'err'); redirect('members.html'); }
  }
  const planNames = await plan_names();
  const curType = m && m.type ? String(m.type) : '';
  if (curType !== '' && !planNames.includes(curType)) planNames.push(curType);

  if (ctx.method === 'POST') {
    const P = ctx.POST;
    const act = P.action || 'save';

    if (act === 'delete' && !isNew) {
      require_admin();
      if ((m.source || 'app') !== 'admin') {
        flash('App members cannot be deleted here. Use Deactivate, or delete the login under Accounts.', 'err');
        redirect('member.html?id=' + encodeURIComponent(id));
      }
      await track('users/' + m.doc, 'Member ' + id, () => db().getReference('users/' + m.doc).remove());
      await db().getReference('notifications/' + m.doc).remove();
      await occupancy_sync();
      await audit('member.delete', id, (m.fn || '') + ' ' + (m.ln || ''));
      flash('Member removed');
      redirect('members.html');
    }

    if (act === 'status' && !isNew) {
      require_admin();
      const nw = (m.status || 'active') === 'active' ? 'inactive' : 'active';
      await track('users/' + m.doc, 'Member ' + id, () => db().getReference('users/' + m.doc + '/accountStatus').set(nw));
      await notify_member(id, nw === 'active' ? 'Account reactivated' : 'Account deactivated', nw === 'active'
        ? 'Your FitSync account is active again.'
        : 'Your FitSync account was deactivated by the gym. Please contact the front desk if you think this is a mistake.');
      await audit('member.' + (nw === 'active' ? 'activate' : 'deactivate'), id);
      flash(nw === 'active' ? 'Member reactivated' : 'Member deactivated');
      redirect('member.html?id=' + encodeURIComponent(id));
    }

    if (act === 'extend' && !isNew) {
      if (!m.exp) { flash('Choose a membership type and expiration date first, then save.', 'err'); redirect('member.html?id=' + encodeURIComponent(id)); }
      const base = m.exp > today() ? m.exp : today();
      const nw = addDays(base, await plan_days(curType));
      await track('users/' + m.doc, 'Member ' + id, () => db().getReference('users/' + m.doc + '/membershipExp').set(nw));
      await notify_member(id, 'Membership extended', 'Your ' + (curType !== '' ? curType : 'membership') + ' is now active until ' + fmt_date(nw) + '.');
      await audit('member.extend', id, nw);
      sset('attn', null);
      flash('Extended to ' + fmt_date(nw));
      redirect('member.html?id=' + encodeURIComponent(id));
    }

    const limits = { fn: 60, ln: 60, email: 160, phone: 30, bd: 10, type: 40, exp: 10, region: 60, province: 80, city: 80, brgy: 80 };
    const v = {};
    Object.keys(limits).forEach((k) => { v[k] = clean_text(P[k] || '', limits[k]); });
    if (!isNew) v.email = String(m.email || '');

    let err = '';
    if (v.fn === '' || v.ln === '' || v.email === '' || v.exp === '') err = 'Enter a first name, last name, email and expiration date.';
    else if (!valid_email(v.email)) err = 'That email address does not look right.';
    else if (v.phone !== '' && !/^[0-9+\-\s().]{7,30}$/.test(v.phone)) err = 'Phone number can only contain digits, spaces, + - ( ).';
    else if (!planNames.includes(v.type)) err = 'Choose a membership type from the list.';
    else if (!valid_date(v.exp)) err = 'Enter a valid expiration date.';
    else if (v.bd !== '' && !valid_date(v.bd)) err = 'Enter a valid birthdate.';

    if (err !== '') {
      flash(err, 'err');
      sset('mdraft', { id, v });                     // the form shows what was typed (the page reloads)
      redirect(isNew ? 'member.html' : 'member.html?id=' + encodeURIComponent(id));
    } else if (isNew) {
      const newId = new_member_id(await members());
      await track('users/' + newId, 'Member ' + newId, () => db().getReference('users/' + newId).set({
        memberId: newId, firstName: v.fn, lastName: v.ln, email: v.email, phone: v.phone, birthdate: v.bd, region: v.region,
        province: v.province, city: v.city, barangay: v.brgy, membershipType: v.type, membershipExp: v.exp,
        role: 'member', accountStatus: 'active', source: 'admin', createdAt: time() * 1000, created_by: actor(),
      }));
      await notify_member(newId, 'Welcome to FitSync', 'Your account has been successfully created.');
      await db().getReference('notices').push({ type: 'Welcome to FitSync', body: 'Your account has been successfully created.',
        to: v.fn + ' ' + v.ln, count: 1, at: time(), by: actor() });
      await audit('member.create', newId, v.fn + ' ' + v.ln, 'users/' + newId);
      flash('Member added · ' + newId);
      redirect('member.html?id=' + encodeURIComponent(newId));
    } else {
      await track('users/' + m.doc, 'Member ' + id, () => db().getReference('users/' + m.doc).update({
        firstName: v.fn, lastName: v.ln, phone: v.phone, birthdate: v.bd, region: v.region, province: v.province, city: v.city,
        barangay: v.brgy, membershipType: v.type, membershipExp: v.exp, updatedAt: time() * 1000,
      }));
      if (v.exp !== String(m.exp || '') || v.type !== String(m.type || '')) {
        await notify_member(id, 'Membership updated', 'Your plan is now ' + v.type + ', valid until ' + fmt_date(v.exp) + '.');
      }
      await audit('member.update', id);
      sset('attn', null);
      flash('Member saved');
      redirect('member.html?id=' + encodeURIComponent(id));
    }
  }

  const draft = sget('mdraft');
  sset('mdraft', null);
  if (draft && draft.id === id) m = Object.assign({}, m || { id: '' }, draft.v);

  const firstDays = planNames.length ? await plan_days(planNames[0]) : 30;
  const f = Object.assign({ id: '', fn: '', ln: '', email: '', phone: '', bd: '', type: planNames[0] || '', exp: addDays(today(), firstDays),
    region: 'NCR', province: '', city: '', brgy: '' }, m || {});
  const field = (k, label, type = 'text', ro = false) => {
    const max = ['bd', 'exp'].includes(k) ? '' : ' maxlength="160"';
    return '<div><label for="f_' + k + '">' + label + '</label><input id="f_' + k + '" name="' + k + '" type="' + type + '"' + max + (ro ? ' readonly' : '') + ' value="' + e(f[k] || '') + '"></div>';
  };
  const hasPlan = !isNew && !!(m && m.exp);
  const active = ((m && m.status) || 'active') === 'active';
  const address = [f.brgy || '', f.city || '', f.province || '', f.region || ''].filter((x) => x !== '').join(', ');

  let h = '<div class="top"><div><h1>' + (isNew ? 'Add <em>member</em>' : e(String(f.fn || '').trim()) + ' <em>' + e(String(f.ln || '').trim()) + '</em>') + '</h1>'
    + '<p class="sub">' + (isNew ? 'The ID and QR code are created when you save.' : e(id) + (m.created ? ' · Joined ' + fmt_date(m.created) : '')) + '</p></div>'
    + '<div class="topr">' + (!isNew ? member_status_pill(f) : '') + '<a class="btn" href="members.html">← Back to members</a></div></div>';
  if (!isNew && !hasPlan) {
    h += '<div class="card"><strong>New sign-up.</strong> This member registered in the app and has no membership yet. Choose a membership plan and expiration date below, then save.</div>';
  }
  h += '<div class="g mf"><form class="card" method="post" autocomplete="off"><input type="hidden" name="action" value="save">'
    + '<div class="t">' + (isNew ? 'Member details' : 'Edit details') + '</div><div class="fg">'
    + field('fn', 'First name') + field('ln', 'Last name')
    + field('email', 'Email' + (isNew ? '' : ' (from the member\'s login)'), 'email', !isNew) + field('phone', 'Phone number')
    + field('bd', 'Birthdate', 'date')
    + '<div><label for="f_type">Membership plan</label><select id="f_type" name="type">';
  for (const p of planNames) {
    const pr = await plan_price(p);
    h += '<option value="' + e(p) + '" data-days="' + (await plan_days(p)) + '"' + (p === (f.type || '') ? ' selected' : '') + '>' + e(p) + (pr > 0 ? ' · ' + peso(pr) : '') + '</option>';
  }
  h += '</select></div>' + field('exp', 'Membership expires', 'date') + field('region', 'Region')
    + field('province', 'Province') + field('city', 'City') + field('brgy', 'Barangay') + '</div>'
    + '<div class="acts"><a class="btn gh" href="members.html">Cancel</a><button class="btn">' + (isNew ? 'Save member' : 'Save changes') + '</button></div></form>';
  if (isNew) {
    h += '<div class="card" style="text-align:center"><p class="m">Save the member to get their QR code for check-in.</p></div>';
  } else {
    h += '<div class="card qrc"><div class="t">Member QR</div><div class="qr"><div id="qr" data-qr="' + e(id) + '"></div></div><p class="m mono">' + e(id) + '</p>'
      + (member_qr_required(m) ? '<p class="m">This printed code is for typing or lookup only. This member uses the app: the camera accepts only the live QR from the app (it changes every 30 seconds).</p>'
        : '<p class="m">Scan at the Check-ins page.</p>') + '</div>'
      + '<div class="card mshp"><div class="t">Membership</div><p class="m">' + (hasPlan ? e(m.type || '') + ' · valid until ' + fmt_date(m.exp) : 'No plan yet') + '</p><div class="macts">';
    if (hasPlan) h += '<form method="post" class="inline"><input type="hidden" name="action" value="extend"><button class="btn">Extend ' + (await plan_days(curType)) + ' days</button></form>';
    if (is_admin()) {
      h += '<form method="post" class="inline" data-confirm="' + (active ? 'Deactivate' : 'Reactivate') + ' ' + e(f.fn + ' ' + f.ln) + '?"><input type="hidden" name="action" value="status"><button class="btn gh">' + (active ? 'Deactivate' : 'Reactivate') + '</button></form>';
      if ((m.source || 'app') === 'admin') {
        h += '<form method="post" class="inline" data-confirm="Remove ' + e(f.fn + ' ' + f.ln) + '? This cannot be undone."><input type="hidden" name="action" value="delete"><button class="btn red">Remove</button></form>';
      }
    }
    h += '</div><div class="kvs">'
      + '<div class="kv"><div class="m">Email</div>' + e(f.email || '') + '</div>'
      + '<div class="kv"><div class="m">Gender</div>' + e((f.gender || '') !== '' ? f.gender : '—') + '</div>'
      + '<div class="kv"><div class="m">Address</div>' + e(address !== '' ? address : '—') + '</div>'
      + '<div class="kv"><div class="m">Joined</div>' + fmt_date(m.created || null) + ' · ' + ((m.source || 'app') === 'admin' ? 'added at the desk' : 'registered in the app') + '</div>'
      + '</div></div>';
  }
  h += '</div>';
  return { title: isNew ? 'Add member' : 'Member', active: 'members', html: h };
}

export async function after() {
  const plan = document.getElementById('f_type'), exp = document.getElementById('f_exp');
  if (plan && exp) {
    plan.addEventListener('change', () => {
      const days = parseInt(plan.options[plan.selectedIndex].getAttribute('data-days'), 10);
      if (!days) return;
      exp.value = addDays(today(), days);
    });
  }
  const q = document.getElementById('qr');
  if (q) {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js');
    if (window.QRCode) new window.QRCode(q, { text: q.getAttribute('data-qr'), width: 180, height: 180 });
  }
}
