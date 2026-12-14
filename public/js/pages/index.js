// Overview (was index.php)
import { db, fetchPath } from '../fs.js';
import { cfg } from '../config.js';
import { e, date, time, today, strtotime, days_left, int, mb_substr, fmt_cd } from '../util.js';
import { redirect } from '../app/page-response.js';
import { flash, is_admin, require_admin } from '../app/session.js';
import { settings } from '../features/gym.js';
import { members, full_name, member_status_pill } from '../features/members.js';
import { walkins_all, walkin_live_count, walkin_remaining, walkin_pill } from '../features/walkins/sessions.js';
import { track, audit } from '../features/reports/audit.js';
import { occupancy_sync } from '../features/attendance/occupancy.js';

export async function handle(ctx) {
  if (ctx.method === 'POST') {
    require_admin();
    const act = ctx.POST.action || '';
    if (act === 'toggle') {
      const s = await settings();
      await track('settings/gym', 'Gym settings', () => db().getReference('settings/gym/open').set(!s.open));
      await audit('gym.toggle', 'gym', s.open ? 'closed' : 'opened');
      flash(s.open ? 'Gym closed' : 'Gym opened');
    } else if (act === 'cap') {
      const v = int(ctx.POST.cap);
      if (v > 0 && v <= 500) {
        await track('settings/gym', 'Gym settings', () => db().getReference('settings/gym/cap').set(v));
        await occupancy_sync();
        await audit('gym.capacity', 'gym', String(v));
        flash('Capacity updated');
      } else {
        flash('Capacity must be between 1 and 500.', 'err');
      }
    }
    redirect('index.html');
  }

  const s = await settings();
  const mem = await members();
  const ml = Object.values(mem);
  const checkins = Object.values(await fetchPath('checkins'));
  const walk = await walkins_all();
  const wl = Object.values(walk);
  const walkLive = wl.filter((w) => w.status !== 'done');
  const walkRunning = wl.filter((w) => w.status === 'running').length;
  const walkToday = wl.filter((w) => date('Y-m-d', int(w.created)) === today()).length;
  const inside = ml.filter((m) => m.inside).length + walkin_live_count(walk);
  const cap = Math.max(1, int(s.cap));
  const pct = Math.min(100, Math.round(inside / cap * 100));
  const expiring = ml.filter((m) => { const d = days_left(m.exp || '1970-01-01'); return d >= 0 && d <= 7; }).length;
  const todayStart = strtotime(today() + ' 00:00:00');
  const checkedToday = checkins.filter((c) => c && int(c.in) >= todayStart).length;

  const bins = [0, 0, 0, 0, 0, 0, 0, 0];
  checkins.forEach((c) => { const h = int(date('G', int(c.in))); if (h >= 6 && h < 22) bins[Math.floor((h - 6) / 2)]++; });
  const maxBin = Math.max(...bins);
  const peak = maxBin > 0 ? bins.indexOf(maxBin) : null;
  const hh = (h) => { const x = h % 24; return ((x % 12) || 12) + ':00 ' + (x < 12 ? 'AM' : 'PM'); };
  const peakLabel = peak === null ? 'No data yet' : hh(6 + peak * 2) + ' – ' + hh(8 + peak * 2);

  let attn = ml.filter((m) => m.exp && days_left(m.exp) <= 7);
  attn.sort((a, b) => ((a.exp || '') < (b.exp || '') ? -1 : (a.exp || '') > (b.exp || '') ? 1 : 0));
  attn = attn.slice(0, 5);
  const insideNow = ml.filter((m) => m.inside).slice(0, 5);
  const R = 80, C = 2 * Math.PI * R;
  const ini = (m) => (mb_substr(m.fn || '?', 0, 1) + mb_substr(m.ln || '', 0, 1)).toUpperCase();
  const r2 = (x) => Math.round(x * 100) / 100;

  let h = '<div class="top"><div><h1>Floor <em>live</em></h1>'
    + '<p class="sub">' + date('l, M j') + ' · ' + e(cfg('gym_name')) + ', ' + e(cfg('gym_area')) + '</p></div></div>'
    + '<div class="g ov-a"><div class="card livecard"><div class="ring">'
    + '<svg width="190" height="190" viewBox="0 0 190 190" aria-hidden="true"><circle cx="95" cy="95" r="' + R + '" fill="none" stroke="#333" stroke-width="16"/>'
    + '<circle cx="95" cy="95" r="' + R + '" fill="none" stroke="' + (pct >= 100 ? 'var(--red)' : 'var(--yel)') + '" stroke-width="16" stroke-linecap="round" stroke-dasharray="' + r2(C) + '" stroke-dashoffset="' + r2(C * (1 - pct / 100)) + '"/></svg>'
    + '<div class="c"><b>' + inside + '</b><span class="m">of ' + cap + ' inside</span></div></div><div>'
    + '<div class="open"><span class="dot' + (s.open ? '' : ' x') + '"></span>' + (s.open ? 'Gym open' : 'Gym closed') + '</div>'
    + '<div class="m" style="margin-top:4px">' + (s.open ? 'Open today until ' + e(s.hours) : 'Members will see the gym as closed') + ' · ' + pct + '% full</div>'
    + '<form method="post" class="capf"><input type="hidden" name="action" value="cap"><label for="cap" style="margin:0">Capacity</label>'
    + '<input id="cap" name="cap" type="number" min="1" max="500" value="' + cap + '" data-autosubmit' + (is_admin() ? '' : ' disabled') + '></form>';
  if (is_admin()) {
    h += '<form method="post" class="inline"><input type="hidden" name="action" value="toggle"><button class="btn ' + (s.open ? 'red' : '') + '">' + (s.open ? 'Close gym' : 'Open gym') + '</button></form>';
  } else {
    h += '<p class="m">Only an administrator can open or close the gym.</p>';
  }
  h += '</div></div><div class="card"><div class="t">Busiest time <span class="m" style="text-transform:none;font-family:Barlow">(all check-ins)</span></div>'
    + '<div class="t" style="font-size:30px;color:var(--yel);margin-top:6px">' + e(peakLabel) + '</div><div class="bars">';
  bins.forEach((n, i) => {
    h += '<i' + (i === peak ? ' class="pk"' : '') + ' style="height:' + (maxBin ? Math.max(6, Math.round(n / maxBin * 100)) : 6) + '%" title="' + n + ' check-ins"></i>';
  });
  h += '</div><div class="lbl"><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>10 PM</span></div></div></div>'
    + '<div class="g g6">'
    + '<div class="card stat"><div class="lab">Members</div><div class="big">' + ml.length + '</div></div>'
    + '<div class="card stat hot"><div class="lab">Check-ins today</div><div class="big">' + checkedToday + '</div></div>'
    + '<div class="card stat warn"><div class="lab">Expiring in 7 days</div><div class="big">' + expiring + '</div></div>'
    + '<div class="card stat hot"><div class="lab">Walk-ins running</div><div class="big">' + walkRunning + '</div></div>'
    + '<div class="card stat"><div class="lab">Walk-ins today</div><div class="big">' + walkToday + '</div></div>'
    + '<div class="card stat"><div class="lab">Check-ins logged</div><div class="big">' + checkins.length + '</div></div></div>'
    + '<div class="g ov-c"><div class="card"><div class="t">Needs attention</div>';
  if (!attn.length) h += '<p class="m" style="margin-top:8px">All memberships are healthy.</p>';
  attn.forEach((m) => {
    const d = days_left(m.exp || '1970-01-01');
    h += '<div class="row"><div class="av r">' + e(ini(m)) + '</div><div class="grow"><a href="member.html?id=' + encodeURIComponent(m.id) + '"><b>' + full_name(m) + '</b></a>'
      + '<div class="m">' + (d < 0 ? 'Expired ' + (-d) + ' day(s) ago' : (d === 0 ? 'Ends today' : 'Ends in ' + d + ' day(s)')) + '</div></div>'
      + '<form method="post" action="member.html?id=' + encodeURIComponent(m.id) + '" class="inline"><input type="hidden" name="action" value="extend"><button class="btn sm">Extend</button></form></div>';
  });
  h += '</div><div class="card"><div class="t">Inside now</div>';
  if (!insideNow.length) h += '<p class="m" style="margin-top:8px">Nobody is checked in right now.</p>';
  insideNow.forEach((m) => {
    h += '<div class="row"><div class="av">' + e(ini(m)) + '</div><div class="grow"><a href="member.html?id=' + encodeURIComponent(m.id) + '"><b>' + full_name(m) + '</b></a><div class="m mono">' + e(m.id) + '</div></div>'
      + member_status_pill(m) + '<span class="pill ok">Inside</span></div>';
  });
  h += '</div><div class="card"><div class="t">Walk-ins live</div>';
  if (!walkLive.length) h += '<p class="m" style="margin-top:8px">No active walk-in sessions.</p>';
  walkLive.slice().reverse().forEach((w) => {
    h += '<div class="row"><div class="av">' + e(mb_substr(w.name, 0, 1).toUpperCase()) + '</div><div class="grow"><b>' + e(w.name) + '</b><div class="m">' + e(w.id) + '</div></div>'
      + '<b class="mono" data-cd="' + e(w.id) + '">' + fmt_cd(walkin_remaining(w, time())) + '</b>' + walkin_pill(w)
      + '<a class="btn sm gh" href="walkins.html?w=' + encodeURIComponent(w.id) + '">Open</a></div>';
  });
  h += '</div></div>';
  return { title: 'Overview', active: 'index', html: h };
}
