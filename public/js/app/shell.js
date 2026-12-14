import { cfg } from '../config.js';
import { session } from '../auth.js';
import { db } from '../fs.js';
import { e, date, time, days_left, today, int, fmt_cd, pick } from '../util.js';
import { is_admin, sget, sset } from './session.js';
import { theme_layers, theme_aside_class, theme_side_deco } from '../features/appearance/theme.js';
import { members } from '../features/members.js';
import { walkins_all, walkin_remaining, walkin_needs_checkout } from '../features/walkins/sessions.js';
import { equipment_all } from '../features/equipment.js';
import { reports_review_count } from '../features/reports/audit.js';

const ICONS = {
  index: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  members: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 8M22 21a6 6 0 0 0-4-5.6"/>',
  equipment: '<path d="M6 7v10M18 7v10M3 9v6M21 9v6M6 12h12"/>',
  reports: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
  checkins: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/>',
  walkins: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>',
  rates: '<path d="M20 12l-8 8-9-9V3h8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  notices: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"/>',
  payments: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M7 9v.01M17 15v.01"/>',
  apppay: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2M9.5 9.5l2 2 3.5-3.5"/>',
  face: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><circle cx="12" cy="11" r="3.2"/><path d="M6.5 18c1-2.6 3-3.6 5.5-3.6s4.5 1 5.5 3.6"/>',
  accounts: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  appearance: '<circle cx="12" cy="12" r="9"/><circle cx="8" cy="10" r="1.2"/><circle cx="12" cy="7.5" r="1.2"/><circle cx="16" cy="10" r="1.2"/><path d="M12 21c-1.5 0-2-1.2-1.4-2.3.6-1.1.2-2.2-1-2.7"/>',
};

const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';

/** The bell pop-over: walk-ins that need the desk now, then memberships ending within 7 days. */
function bell_html(wal, attn, now, back, X) {
  const total = wal.length + attn.length;
  let h = '<section class="np rd-pop" id="np" aria-label="Notifications"><div class="ph"><div><h2 class="rd-h2">Notifications</h2>'
    + (total ? '<span class="rd-badge">' + total + '</span>' : '') + '</div><span class="rd-sm rd-mut only-desk">Updated ' + e(date('g:i A', now)) + '</span>'
    + '<button class="rd-x" type="button" id="np-x" aria-label="Close notifications">' + X + '</button></div>';
  if (!total) {
    return h + '<div class="empty"><div class="ok">' + TICK + '</div><h3>All clear</h3><p>Walk-ins with 5 minutes or less left, and memberships that end within 7 days, show up here.</p></div></section>';
  }
  h += '<div class="rd-seg" role="group" aria-label="Show"><button type="button" aria-pressed="true" data-f="all">All ' + total + '</button>'
    + '<button type="button" aria-pressed="false" data-f="w">Walk-ins ' + wal.length + '</button>'
    + '<button type="button" aria-pressed="false" data-f="m"><span class="only-desk">Memberships</span><span class="rd-ponly">Plans</span> ' + attn.length + '</button></div><div class="pl">';
  if (wal.length) {
    h += '<div data-cat="w"><div class="gl rd-lab">Walk-ins · act now</div>';
    wal.forEach((a) => {
      const href = 'walkins.html?w=' + encodeURIComponent(a.id);
      if (a.late === 1) {
        h += '<div class="it"><span class="rd-ic bad"><svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 9v4M12 16.5v.5M9 2h6"/></svg></span>'
          + '<a href="' + href + '"><b>' + e(a.name) + '</b><span class="s bad">Time is up' + (a.since ? '<span class="only-desk"> · walk-in since ' + e(date('g:i A', a.since)) + '</span>' : '') + '</span></a>'
          + '<form method="post" action="walkins.html" class="rd-inl"><input type="hidden" name="action" value="ack"><input type="hidden" name="id" value="' + e(a.id) + '"><input type="hidden" name="back" value="' + e(back) + '"><button class="rd-b r">Check out</button></form></div>';
      } else {
        h += '<div class="it"><span class="rd-ic amb"><svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/></svg></span>'
          + '<a href="' + href + '"><b>' + e(a.name) + ' <span class="rd-mono">' + e(a.id) + '</span></b><span class="s amb">Only <span data-cd="' + e(a.id) + '">' + fmt_cd(a.left) + '</span> left</span></a>'
          + '<a class="rd-b" href="' + href + '">Open</a></div>';
      }
    });
    h += '</div>';
  }
  if (attn.length) {
    h += '<div data-cat="m"><div class="gl rd-lab">Memberships · next 7 days</div>';
    attn.forEach((a, i) => {
      const ini = a.name.split(/\s+/).filter(Boolean).map((x) => x[0]).join('').slice(0, 2).toUpperCase() || '?';
      const txt = a.d < 0 ? 'Expired ' + (-a.d) + ' day' + (a.d === -1 ? '' : 's') + ' ago' : (a.d === 0 ? 'Ends today' : 'Ends in ' + a.d + ' day' + (a.d === 1 ? '' : 's'));
      h += '<div class="it"><span class="rd-ic">' + e(ini) + '</span><a href="member.html?id=' + encodeURIComponent(a.id) + '"><b>' + e(a.name) + '</b>'
        + '<span class="rd-st sm ' + (a.d < 0 ? 'bad' : 'amb') + '">' + txt + '</span></a>'
        + '<a class="rd-b' + (i === 0 && a.d < 0 ? ' y' : '') + '" href="member.html?id=' + encodeURIComponent(a.id) + '#renew">Extend</a></div>';
    });
    h += '</div>';
  }
  return h + '</div><div class="pf"><span class="rd-sm rd-mut">Expired and ending plans also show on Overview.</span><a class="rd-link" href="index.html">Open Overview</a></div></section>';
}

/** Members whose pass is expired or ends within 7 days (cached 60 s). */
async function attention_list() {
  const c = sget('attn');
  if (c && time() - (c.t || 0) < 60) return c.rows;
  let rows = [];
  Object.values(await members()).forEach((m) => {
    if (!m.exp) return;
    const d = days_left(m.exp);
    if (d <= 7) rows.push({ id: m.id, name: ((m.fn || '') + ' ' + (m.ln || '')).trim(), d });
  });
  rows.sort((a, b) => a.d - b.d);
  rows = rows.slice(0, 8);
  sset('attn', { t: time(), rows });
  return rows;
}

/** The sidebar, top bar and notification panel (was page_start()). */
export async function page_start(title, active, theme) {
  const nav = [['index', 'Overview', 'index.html'], ['members', 'Members', 'members.html'], ['equipment', 'Equipment', 'equipment.html'],
    ['checkins', 'Check-ins', 'checkins.html'], ['face', 'Face check-in', 'facecheckin.html'], ['walkins', 'Walk-ins', 'walkins.html'],
    ['payments', 'Payments', 'payments.html'], ['apppay', 'App payments', 'apppayments.html'], ['rates', 'Rates', 'rates.html'],
    ['notices', 'Notices', 'notices.html']];
  const adminNav = is_admin() ? [['reports', 'Reports', 'reports.html'], ['accounts', 'Accounts', 'accounts.html'], ['appearance', 'Appearance', 'appearance.html']] : [];
  const now = time();
  // the four reads the frame needs, at the same time
  const [walk, eqAll, attn, rv] = await Promise.all([walkins_all(), equipment_all().catch(() => ({})), attention_list(), is_admin() ? reports_review_count() : 0]);
  let running = 0;
  const wal = [], feed = [], ups = [];
  const curPage = location.pathname.split('/').pop() || 'index.html';
  const back = /^[a-z_]+\.html$/.test(curPage) ? curPage + location.search : 'index.html';
  Object.values(walk).forEach((w) => {
    if (w.status === 'running') {
      running++;
      const left = walkin_remaining(w, now);
      feed.push({ id: w.id, name: w.name, rem: left });
      if (left <= 300) wal.push({ id: w.id, name: w.name, left, late: 0 });
    }
    if (walkin_needs_checkout(w, now)) {
      wal.push({ id: w.id, name: w.name, since: int(pick(w, 'inAt', 0)) || int(pick(w, 'created', 0)), late: 1 });
      ups.push({ id: w.id, name: w.name });
    }
  });
  wal.sort((a, b) => b.late - a.late || (a.left || 0) - (b.left || 0));
  let eqDown = 0;
  Object.values(eqAll || {}).forEach((q) => { if (q.status !== 'available') eqDown++; });
  const who = session().email || '';
  const init = who.slice(0, 2).toUpperCase();
  const gym = e(cfg('gym_name'));
  const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';

  let h = theme_layers(theme) + '<div class="app"><aside class="' + theme_aside_class(theme).trim() + '" id="rd-menu" aria-label="Menu">' + theme_side_deco(theme)
    + '<div class="logo"><img class="lg" src="assets/logo.png" alt="' + gym + '"><div><b>' + gym + '</b><small>FitSync Admin</small></div>'
    + '<button class="rd-x rd-drawer-x" type="button" id="rd-menu-x" aria-label="Close menu">' + X + '</button></div>'
    + '<nav aria-label="Main"><div class="sec">Front desk</div>';
  nav.forEach(([k, label, href]) => {
    h += '<a href="' + href + '"' + (k === active ? ' aria-current="page"' : '') + '><svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[k] + '</svg>' + label
      + (k === 'walkins' && running + ups.length > 0 ? '<span class="bd">' + (running + ups.length) + '</span>' : '')
      + (k === 'equipment' && eqDown > 0 ? '<span class="bd amb" title="Out of action">' + eqDown + '</span>' : '') + '</a>';
  });
  if (adminNav.length) h += '<div class="sec" style="margin-top:14px">Admin</div>';
  adminNav.forEach(([k, label, href]) => {
    h += '<a href="' + href + '"' + (k === active ? ' aria-current="page"' : '') + '><svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[k] + '</svg>' + label
      + (k === 'reports' && rv > 0 ? '<span class="bd amb" title="Needs review">' + rv + '</span>' : '') + '</a>';
  });
  h += '</nav><div class="rd-dfoot"><i>' + e(init) + '</i><div><span>' + e(who) + '</span><small>' + (is_admin() ? 'Admin' : 'Staff') + '</small></div>'
    + '<form method="post" action="logout.html" class="rd-inl"><button class="rd-b">Sign out</button></form></div></aside><div class="rd-scrim" id="rd-scrim"></div>';
  const q = new URLSearchParams(location.search).get('q') || '';
  const total = attn.length + wal.length;
  h += '<main><div class="bar">'
    + '<button class="rd-ham" type="button" id="rd-ham" aria-label="Open menu" aria-controls="rd-menu" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>'
    + '<a class="rd-mlogo" href="index.html"><img src="assets/logo.png" alt=""><b>' + gym + '</b></a>'
    + '<form class="search" method="get" action="members.html" role="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>'
    + '<input name="q" type="search" placeholder="Search member or ID…" aria-label="Search members" maxlength="80" value="' + e(q) + '"></form>'
    + '<div class="sp"></div>'
    + '<button class="ib" type="button" id="bell" aria-label="Notifications' + (total ? ', ' + total + ' need attention' : '') + '" aria-expanded="false" aria-controls="np"><svg viewBox="0 0 24 24"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"/></svg>'
    + (total > 0 ? '<i>' + total + '</i>' : '') + '</button>'
    + '<div class="me"><span>' + e(who) + '<small>' + (is_admin() ? 'Admin' : 'Staff') + '</small></span><i>' + e(init) + '</i></div>'
    + '<form method="post" action="logout.html" class="inline"><button class="btn gh sm">Sign out</button></form>'
    + bell_html(wal, attn, now, back, X) + '</div>'
    + '<div class="logo m-logo"><img class="lg" src="assets/logo.png" alt=""><div><b>' + gym + '</b></div></div>'
    + '<div id="wk-feed" hidden data-feed="' + e(JSON.stringify(feed)) + '" data-ups="' + e(JSON.stringify(ups)) + '" data-back="' + e(back) + '"></div>';
  return h;
}
