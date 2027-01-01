// One app account: edit the profile, disable / enable (was account.php)
import { db } from '../fs.js';
import { e, date, int, clean_text, fmt_date, isObj } from '../util.js';
import { redirect } from '../app/page-response.js';
import { flash, require_admin } from '../app/session.js';
import { role_for_email } from '../auth.js';
import { audit } from '../features/reports/audit.js';

export async function handle(ctx) {
  require_admin();
  const uid = String(ctx.GET.uid || '').trim();
  if (uid === '' || !/^[A-Za-z0-9_\-]{1,128}$/.test(uid)) { flash('Account not found.', 'err'); redirect('accounts.html'); }
  const p = await db().getReference('users/' + uid).getValue();
  if (!isObj(p)) { flash('Account not found. It may have been deleted.', 'err'); redirect('accounts.html'); }
  const email = String(p.email || '');
  const isStaff = role_for_email(email) !== null;
  const here = 'account.html?uid=' + encodeURIComponent(uid);

  if (ctx.method === 'POST') {
    const act = String(ctx.POST.action || 'save');
    try {
      if (act === 'toggle') {
        if (isStaff) { flash('Owner and front desk logins cannot be disabled here.', 'err'); redirect(here); }
        const disable = String(p.accountStatus || 'active') === 'active';
        await db().getReference('users/' + uid).update({ accountStatus: disable ? 'inactive' : 'active' });
        await audit(disable ? 'member.deactivate' : 'member.activate', String(p.memberId || uid));
        flash(disable ? 'Account disabled. The app shows them as inactive.' : 'Account enabled.');
        redirect(here);
      }
      const fn = clean_text(ctx.POST.fn || '', 60), ln = clean_text(ctx.POST.ln || '', 60), phone = clean_text(ctx.POST.phone || '', 30);
      if (phone !== '' && !/^[0-9+\-\s().]{7,30}$/.test(phone)) { flash('Phone number can only contain digits, spaces, + - ( ).', 'err'); redirect(here); }
      await db().getReference('users/' + uid).update({ firstName: fn, lastName: ln, phone });
      await audit('member.update', String(p.memberId || uid));
      flash('Account updated.');
      redirect(here);
    } catch (er) {
      if (er && er.to) throw er;
      flash(er.message, 'err');
      redirect(here);
    }
  }

  const fnVal = String(p.firstName || ''), lnVal = String(p.lastName || ''), phoneVal = String(p.phone || '');
  const full = (fnVal + ' ' + lnVal).trim();
  const created = Math.floor(int(p.createdAt || 0) / 1000);
  const mid = String(p.memberId || '');
  const disabled = String(p.accountStatus || 'active') !== 'active';

  let h = '<a class="back" href="accounts.html">← Back to accounts</a><div class="top"><div><h1>' + e(full !== '' ? full : (email !== '' ? email : 'Account')) + '</h1>'
    + '<p class="sub">' + e(email) + '</p></div><div>' + (disabled ? '<span class="pill bad">Disabled</span>' : '<span class="pill ok">Active</span>')
    + (isStaff ? ' <span class="pill gr">Gym login</span>' : '') + '</div></div>'
    + '<div class="g g2"><form class="card" method="post" autocomplete="off"><input type="hidden" name="action" value="save"><div class="t">Edit account</div><div class="fg">'
    + '<div><label for="f_fn">First name</label><input id="f_fn" name="fn" maxlength="60" value="' + e(fnVal) + '"></div>'
    + '<div><label for="f_ln">Last name</label><input id="f_ln" name="ln" maxlength="60" value="' + e(lnVal) + '"></div>'
    + '<div><label for="f_email">Email (login)</label><input id="f_email" name="email" type="email" maxlength="160" value="' + e(email) + '" readonly></div>'
    + '<div><label for="f_phone">Phone number</label><input id="f_phone" name="phone" maxlength="30" value="' + e(phoneVal) + '"></div>'
    + '</div><p class="m" style="margin-top:12px">The login email and password are changed in the Firebase console (Authentication), or by the member in the app.</p>'
    + '<div class="acts"><a class="btn gh" href="accounts.html">Cancel</a><button class="btn">Save changes</button></div></form>'
    + '<div class="card"><div class="t">Account info</div>'
    + '<div class="kv"><div class="m">Member ID</div>' + (mid !== '' ? '<span class="mono">' + e(mid) + '</span>' : '—') + '</div>'
    + '<div class="kv"><div class="m">Account ID (UID)</div><span class="mono" style="word-break:break-all">' + e(uid) + '</span></div>'
    + '<div class="kv"><div class="m">Created</div>' + e(created > 0 ? date('M j, Y · g:i A', created) : '—') + '</div>'
    + '<div class="kv"><div class="m">Membership</div>' + (p.membershipExp ? e(String(p.membershipType || '')) + ' · expires ' + e(fmt_date(String(p.membershipExp))) : 'No plan yet') + '</div>'
    + '<div class="acts" style="justify-content:flex-start">'
    + (mid !== '' ? '<a class="btn gh sm" href="member.html?id=' + encodeURIComponent(mid) + '">Open member page</a>' : '')
    + (!isStaff ? '<form method="post" class="inline" data-confirm="' + (disabled ? 'Enable' : 'Disable') + ' this account?"><input type="hidden" name="action" value="toggle"><button class="btn gh sm">' + (disabled ? 'Enable account' : 'Disable account') + '</button></form>'
      : '<span class="m">Owner and front desk logins can’t be disabled here.</span>')
    + '</div></div></div>';
  return { title: 'Account', active: 'accounts', html: h };
}
