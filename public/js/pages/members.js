// Members list (was members.php)
import { e, days_left, mb_substr, fmt_date } from '../util.js';
import { members, full_name, member_status_pill } from '../features/members.js';
import { plan_names } from '../features/billing/rates.js';

export async function handle(ctx) {
  const q = String(ctx.GET.q || '').trim();
  const flt = String(ctx.GET.plan || 'all');
  const plans = await plan_names();
  const list = Object.values(await members()).filter((m) => {
    if (q !== '') {
      const hay = ((m.fn || '') + ' ' + (m.ln || '') + ' ' + (m.email || '') + ' ' + m.id).toLowerCase();
      if (hay.indexOf(q.toLowerCase()) < 0) return false;
    }
    if (flt === 'exp') return !!m.exp && days_left(m.exp) <= 7;
    if (flt === 'new') return !m.exp;
    if (flt !== 'all') return (m.type || '') === flt;
    return true;
  });
  list.sort((a, b) => ((b.created || '') < (a.created || '') ? -1 : (b.created || '') > (a.created || '') ? 1 : 0));
  const ini = (m) => (mb_substr(m.fn || '?', 0, 1) + mb_substr(m.ln || '', 0, 1)).toUpperCase();
  const chip = (val, label) => '<a class="chip' + (flt === val ? ' on' : '') + '" href="members.html?plan=' + encodeURIComponent(val) + (q !== '' ? '&q=' + encodeURIComponent(q) : '') + '">' + e(label) + '</a>';

  let h = '<div class="top"><div><h1>Members</h1><p class="sub">Profiles, plans and expiry dates.' + (q !== '' ? ' Showing results for “' + e(q) + '”.' : '') + '</p></div>'
    + '<a class="btn" href="member.html">+ Add member</a></div><div class="chips">' + chip('all', 'All');
  plans.forEach((p) => { h += chip(p, p); });
  h += chip('exp', 'Expiring') + chip('new', 'No plan yet') + '</div>'
    + '<div class="card tw"><table><thead><tr><th>Member</th><th>Plan</th><th>Expires</th><th>Status</th><th>Gym</th></tr></thead><tbody>';
  if (!list.length) h += '<tr><td colspan="5" class="m">No members match. Clear the search or change the plan filter.</td></tr>';
  list.forEach((m) => {
    const d = m.exp ? days_left(m.exp) : null;
    h += '<tr tabindex="0" data-href="member.html?id=' + encodeURIComponent(m.id) + '">'
      + '<td><div class="row nb"><div class="av">' + e(ini(m)) + '</div><div><b>' + full_name(m) + '</b><div class="m mono">' + e(m.id) + '</div></div></div></td>'
      + '<td>' + e(m.type || '—') + '</td>'
      + '<td>' + fmt_date(m.exp || null, 'M j, Y') + (d !== null ? '<div class="mini' + (d <= 7 ? ' low' : '') + '"><i style="width:' + Math.max(4, Math.min(100, Math.trunc(d * 3.3))) + '%"></i></div>' : '') + '</td>'
      + '<td>' + member_status_pill(m) + '</td>'
      + '<td>' + (m.inside ? '<span class="pill ok">Inside</span>' : '<span class="m">—</span>') + '</td></tr>';
  });
  h += '</tbody></table></div>';
  return { title: 'Members', active: 'members', html: h };
}
