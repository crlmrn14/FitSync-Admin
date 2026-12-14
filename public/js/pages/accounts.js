// App accounts (was accounts.php). Everyone who registered in the app, read from their profiles (users/{uid}).
// Login changes (email, password, disable, delete) need the Firebase server key, so they are done in the Firebase console now.
import { fetchPath } from '../fs.js';
import { e, date, int, mb_substr } from '../util.js';
import { require_admin } from '../app/session.js';
import { role_for_email } from '../auth.js';

export async function handle(ctx) {
  require_admin();
  const q = String(ctx.GET.q || '').trim();
  let flt = String(ctx.GET.f || 'all');
  if (!['all', 'active', 'disabled'].includes(flt)) flt = 'all';
  const profiles = await fetchPath('users');
  const rows = Object.keys(profiles).filter((uid) => profiles[uid] && typeof profiles[uid] === 'object').map((uid) => {
    const p = profiles[uid];
    const full = ((p.firstName || '') + ' ' + (p.lastName || '')).trim();
    return { uid, full, email: String(p.email || ''), created: Math.floor(int(p.createdAt || 0) / 1000), last: Math.floor(int(p.lastLoginAt || p.lastSignIn || 0) / 1000),
      disabled: String(p.accountStatus || 'active') !== 'active', staff: role_for_email(p.email || '') !== null, mid: String(p.memberId || ''), member: (p.role || 'member') === 'member' };
  });
  const counts = { all: rows.length, active: rows.filter((r) => !r.disabled).length, disabled: rows.filter((r) => r.disabled).length };
  const list = rows.filter((r) => {
    if (q !== '' && (r.full + ' ' + r.email + ' ' + r.uid + ' ' + r.mid).toLowerCase().indexOf(q.toLowerCase()) < 0) return false;
    if (flt === 'active') return !r.disabled;
    if (flt === 'disabled') return r.disabled;
    return true;
  });
  list.sort((a, b) => b.created - a.created);
  const chip = (val, lab) => '<a class="chip' + (flt === val ? ' on' : '') + '" href="accounts.html?f=' + encodeURIComponent(val) + (q !== '' ? '&q=' + encodeURIComponent(q) : '') + '">' + e(lab) + ' · ' + counts[val] + '</a>';
  const ini = (s) => mb_substr(s !== '' ? s : '?', 0, 1).toUpperCase();
  const when = (t) => (t > 0 ? date('M j, Y', t) : '—');

  let h = '<div class="top"><div><h1>App <em>accounts</em></h1><p class="sub">Everyone who registered in the FitSync app. View and edit their profile.</p></div></div>'
    + '<form method="get" action="accounts.html" class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><input type="hidden" name="f" value="' + e(flt) + '">'
    + '<input name="q" type="search" placeholder="Search name, email or ID…" maxlength="80" value="' + e(q) + '" style="flex:1;min-width:200px"><button class="btn sm">Search</button>'
    + (q !== '' ? '<a class="btn gh sm" href="accounts.html?f=' + encodeURIComponent(flt) + '">Clear</a>' : '') + '</form>'
    + '<div class="chips">' + chip('all', 'All') + chip('active', 'Active') + chip('disabled', 'Disabled') + '</div>'
    + '<div class="card tw"><table><thead><tr><th>Account</th><th>Created</th><th>Last sign-in</th><th>Status</th></tr></thead><tbody>';
  if (!list.length) h += '<tr><td colspan="4" class="m">No accounts match. Clear the search or change the filter.</td></tr>';
  list.forEach((r) => {
    h += '<tr tabindex="0" data-href="account.html?uid=' + encodeURIComponent(r.uid) + '"><td><div class="row nb"><div class="av">' + e(ini(r.full !== '' ? r.full : r.email)) + '</div>'
      + '<div><b>' + e(r.full !== '' ? r.full : '(no name)') + '</b><div class="m">' + e(r.email !== '' ? r.email : '—') + '</div></div></div></td>'
      + '<td>' + e(when(r.created)) + '</td><td>' + e(when(r.last)) + '</td><td>'
      + (r.disabled ? '<span class="pill bad">Disabled</span>' : '<span class="pill ok">Active</span>') + (r.staff ? ' <span class="pill gr">Staff login</span>' : '') + '</td></tr>';
  });
  h += '</tbody></table></div>';
  return { title: 'Accounts', active: 'accounts', html: h };
}
