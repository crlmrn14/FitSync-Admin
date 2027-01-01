// Notices: one composer for every message to the members' app inbox (was notices.php)
import { db, fetchPath } from '../fs.js';
import { e, date, time, int, clean_text, valid_member_id } from '../util.js';
import { redirect } from '../app/page-response.js';
import { flash, is_admin, require_admin, actor, sget, sset } from '../app/session.js';
import { members } from '../features/members.js';
import {
  NOTIF_ANNOUNCE_KINDS, NOTIF_ANNOUNCE_TARGET, NOTIF_ANNOUNCE_SOFT, notif_kind_of, notify_member,
  notif_run_schedule, notif_publish_announcement, notif_audience,
} from '../features/notices.js';
import { audit } from '../features/reports/audit.js';

const STAFF_CATS = ['reminder', 'general'];
const DEFAULTS = { reminder: ['Membership reminder', 'Your membership is expiring soon. Please renew at the front desk.'], closure: ['', ''], schedule: ['', ''], general: ['', ''] };
const AUD = { all: 'All app members', active: 'Active plan', expiring: 'Expiring in 7 days' };
const CAT_ICON = {
  closure: '<path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6"/>',
  schedule: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  reminder: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
  promotion: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  crowd: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6M16 4a4 4 0 0 1 0 8M22 21c0-3-2-5-4-6"/>',
  workout: '<path d="M6 7v10M18 7v10M3 9v6M21 9v6M6 12h12"/>',
  general: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4"/>',
};
const label = (c) => (c === 'general' ? 'General' : (c === 'schedule' ? 'Schedule change' : NOTIF_ANNOUNCE_KINDS[c]));

export async function handle(ctx) {
  const mem = await members();
  const admin = is_admin();
  const cats = NOTIF_ANNOUNCE_KINDS;

  if (ctx.method === 'POST') {
    const P = ctx.POST;
    const action = String(P.action || 'send');
    if (action === 'run') {
      require_admin();
      try {
        const st = await notif_run_schedule();
        flash('Reminders checked: ' + st.membership + ' membership, ' + st.requests + ' request notice(s) sent' + (st.errors ? ', ' + st.errors + ' error(s)' : '') + '.', st.errors ? 'err' : 'ok');
      } catch (er) { flash('Could not run the reminders: ' + er.message, 'err'); }
      redirect('notices.html#reminders');
    }
    const to = String(P.to || ''), cat = String(P.cat || '');
    let title = clean_text(P.title || '', 80);
    const body = clean_text(P.body || '', 400);
    const keep = { to, cat, title, body, mid: String(P.mid || '') };
    const fail = (msg) => { sset('ntdraft', keep); flash(msg, 'err'); redirect('notices.html'); };
    if (!cats[cat]) fail('Choose a category.');
    if (!admin && !STAFF_CATS.includes(cat)) fail('The front desk can send membership reminders and general notices.');
    if (title === '') title = cats[cat];
    if (body === '') fail('Write a message before sending.');
    if (to === 'one') {
      const mid = (String(P.mid || '').trim().split(' ')[0] || '').trim().toUpperCase();
      if (!valid_member_id(mid) || !mem[mid]) fail('Choose the member from the list (name or member ID).');
      const m = mem[mid];
      await notify_member(mid, title, body, notif_kind_of(cat), NOTIF_ANNOUNCE_TARGET[cat] || 'home');
      const name = (m.fn + ' ' + m.ln).trim();
      await db().getReference('notices').push({ type: cats[cat], cat, title, body, to: name, mid, count: 1, at: time(), by: actor() });
      await audit('notice.send', mid, title + ' · to ' + name);
      flash('Sent to ' + name + '.');
      redirect('notices.html');
    }
    if (!AUD[to]) fail('Choose who should receive this.');
    require_admin();
    const [ok, msg] = await notif_publish_announcement(cat, title, body, to, actor());
    if (ok) await audit('announce.publish', cat, title + ' · ' + AUD[to]);
    if (!ok) fail(msg);
    flash(msg);
    redirect('notices.html');
  }

  const draft = sget('ntdraft');
  sset('ntdraft', null);
  const users = await fetchPath('users');
  const audCount = {};
  Object.keys(AUD).forEach((a) => { audCount[a] = Object.keys(notif_audience(users, a)).length; });
  const cron = (await db().getReference('settings/notifCron').getValue()) || {};
  const lastRun = int(cron.lastRun || 0);
  const stalled = lastRun === 0 || time() - lastRun > 900;

  const filter = ['ann', 'one'].includes(ctx.GET.f) ? ctx.GET.f : 'all';
  let sent = [];
  const notices = (await db().getReference('notices').orderByKey().limitToLast(60).getValue()) || {};
  Object.keys(notices).reverse().forEach((k) => {
    const n = notices[k];
    if (!n || typeof n !== 'object') return;
    sent.push({ one: !!n.mid || (int(n.count || 0) === 1 && !['All members', 'Members expiring within 7 days', ...Object.values(AUD)].includes(String(n.to || ''))),
      cat: String(n.cat || (n.type === 'Membership reminder' ? 'reminder' : 'general')), title: String(n.title || n.type || ''), body: String(n.body || ''),
      to: String(n.to || ''), n: int(n.count || 0), at: int(n.at || 0), by: String(n.by || '') });
  });
  const ann = (await db().getReference('announcements').orderByKey().limitToLast(40).getValue()) || {};
  Object.values(ann).forEach((a) => {
    if (!a || typeof a !== 'object') return;
    sent.push({ one: false, cat: String(a.kind || 'general'), title: String(a.title || ''), body: String(a.body || ''), to: AUD[a.audience || ''] || 'Members',
      n: int(a.delivered ?? a.recipients ?? 0), at: Math.floor(int(a.createdAt || 0) / 1000), by: String(a.by || '') });
  });
  sent.sort((a, b) => b.at - a.at);
  const counts = { all: sent.length, ann: sent.filter((x) => !x.one).length, one: sent.filter((x) => x.one).length };
  if (filter !== 'all') sent = sent.filter((x) => (filter === 'one' ? x.one : !x.one));
  sent = sent.slice(0, 25);

  let selCat = (draft && draft.cat) || 'reminder';
  if (!admin && !STAFF_CATS.includes(selCat)) selCat = 'reminder';
  const selTo = admin ? ((draft && draft.to) || 'all') : 'one';
  const dTitle = draft ? draft.title : ((DEFAULTS[selCat] || [''])[0]);
  const dBody = draft ? draft.body : ((DEFAULTS[selCat] || ['', ''])[1]);

  const TONE = { closure: 'bad', reminder: 'amb', schedule: 'info', promotion: '', crowd: 'amb', workout: 'ok', general: '' };
  const ICON2 = Object.assign({}, CAT_ICON, { reminder: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>' });
  const step = (n, t) => '<span class="rd-n">' + n + '</span><span class="rd-lab">' + t + '</span>';
  const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  const SEND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/></svg>';
  const push = (pfx) => '<div class="rd-push"><span class="ap"><img src="assets/logo.png" alt=""></span><div><div class="tp"><span>FitSync</span><span>now</span></div><b id="' + pfx + 't">Title</b><p id="' + pfx + 'b">Message</p></div></div>';

  let h = '<div class="rd-page"><header class="rd-head"><div><h1 class="rd-h1">Noti<em>ces</em></h1><p class="rd-sub">' + (admin ? 'Send a message to members\' app inbox, one person or a whole group.' : 'Send a reminder to one member\'s app.') + '</p></div>'
    + (admin ? '<a class="rd-status ' + (stalled ? 'amb' : 'ok') + '" href="#reminders"><i></i>' + (stalled ? 'Auto reminders waiting' : 'Auto reminders running · ' + date('g:i A', lastRun)) + '</a>' : '') + '</header>'
    + '<div class="rd-row"><form class="rd-card" style="flex:3 1 560px;gap:24px" method="post" id="ntf" aria-label="New notice"><input type="hidden" name="action" value="send"><h2 class="rd-h2">New notice</h2>';
  if (admin) {
    h += '<fieldset class="rd-fs"><legend>' + step(1, 'Send to') + '</legend><div class="rd-choices">';
    Object.keys(AUD).forEach((k) => {
      h += '<label class="rd-choice"><input type="radio" name="to" value="' + k + '" data-n="' + audCount[k] + '" data-label="' + e(AUD[k]) + '"' + (selTo === k ? ' checked' : '') + '><b>' + AUD[k] + '</b><small>' + audCount[k] + ' ' + (audCount[k] === 1 ? 'person' : 'people') + '</small></label>';
    });
    h += '<label class="rd-choice"><input type="radio" name="to" value="one" data-n="1"' + (selTo === 'one' ? ' checked' : '') + '><b>One member</b><small>Search name or ID</small></label></div>'
      + '<div class="rd-f" id="onebox"' + (selTo === 'one' ? '' : ' hidden') + '><label for="mid">Member</label><input id="mid" name="mid" list="mlist" autocomplete="off" placeholder="Type a name or member ID" value="' + e((draft && draft.mid) || '') + '"></div></fieldset>';
  } else {
    h += '<input type="hidden" name="to" value="one"><div class="rd-fs"><label class="rd-step" for="mid" style="margin:0 0 10px">' + step(1, 'Member') + '</label>'
      + '<div class="rd-f"><input id="mid" name="mid" list="mlist" autocomplete="off" required placeholder="Type a name or member ID" value="' + e((draft && draft.mid) || '') + '"></div>'
      + '<div class="rd-lock">' + LOCK + 'The front desk sends to one member. Only the owner sends group announcements.</div></div>';
  }
  h += '<datalist id="mlist">';
  Object.values(mem).forEach((m) => { h += '<option value="' + e(m.id) + ' · ' + e((m.fn + ' ' + m.ln).trim()) + '"></option>'; });
  h += '</datalist><fieldset class="rd-fs"><legend>' + step(2, 'Category') + '</legend><div class="rd-cats">' + (admin ? '<span class="lb">Always delivered</span>' : '');
  Object.keys(cats).forEach((k) => {
    if (!admin && !STAFF_CATS.includes(k)) return;
    if (NOTIF_ANNOUNCE_SOFT.includes(k)) return;
    h += '<label class="rd-cat"><input type="radio" name="cat" value="' + k + '" data-soft="0"' + (selCat === k ? ' checked' : '') + '>' + (k === 'schedule' ? 'Gym schedule change' : (k === 'general' ? 'General announcement' : label(k))) + '</label>';
  });
  if (admin) {
    h += '<span class="lb">Members can mute these</span>';
    NOTIF_ANNOUNCE_SOFT.forEach((k) => { h += '<label class="rd-cat soft"><input type="radio" name="cat" value="' + k + '" data-soft="1"' + (selCat === k ? ' checked' : '') + '>' + cats[k] + '</label>'; });
  }
  h += '</div></fieldset>'
    + '<div class="rd-fs"><div class="rd-step" style="padding-bottom:10px">' + step(3, 'Message') + '</div>'
    + '<div class="rd-f"><label for="nt">Title <span><b id="tc">0</b> / 80</span></label><input id="nt" name="title" maxlength="80" placeholder="e.g. Gym closed on Nov 1" value="' + e(dTitle) + '"></div>'
    + '<div class="rd-f" style="margin-top:6px"><label for="nb">Message <span><b id="bc">0</b> / 400</span></label><textarea id="nb" name="body" rows="3" maxlength="400" required>' + e(dBody) + '</textarea></div>'
    + '<div class="rd-inprev" aria-hidden="true" style="margin-top:6px"><span class="rd-lab" id="pw">What members see</span>' + push('q') + '</div></div>'
    + '<div class="rd-foot"><span class="rd-sm rd-mut" id="opens"></span><button class="rd-btn" type="submit" id="sendb">' + SEND + '<span id="sendt">Send</span></button></div></form>'
    + '<section class="rd-card rd-nprev" style="flex:2 1 340px" aria-label="Preview"><div class="rd-ch"><span class="rd-lab">What members see</span><span class="rd-sm rd-mut">Live preview</span></div>'
    + '<div class="rd-phone" aria-hidden="true"><b id="pclk">' + date('g:i') + '</b><span>' + date('l, F j') + '</span>' + push('p') + '</div>'
    + '<p class="rd-sm rd-mut" style="margin:0;text-align:center">It also stays in the app\'s inbox.</p></section></div><div class="rd-row top">';
  if (admin) {
    const cs = cron.stats && typeof cron.stats === 'object' ? cron.stats : null;
    h += '<section class="rd-card" style="flex:2 1 340px" id="reminders" aria-label="Automatic reminders"><h2 class="rd-h2">Automatic reminders</h2>'
      + '<div class="rd-note ' + (stalled ? '' : 'ok') + '" style="align-items:flex-start">'
      + (stalled ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>')
      + '<div><b>' + (stalled ? 'Waiting' : 'Running') + '</b><span class="rd-sm rd-mut" style="display:block">' + (lastRun ? 'Last run ' + e(date('M j, g:i A', lastRun)) : 'Never run')
      + (cs ? ' · ' + int(cs.membership) + ' membership, ' + int(cs.requests) + ' request' + (cs.errors ? ', ' + int(cs.errors) + ' error(s)' : '') : '') + '</span></div></div>'
      + '<div class="rd-rlist"><div><b>Membership</b><span class="rd-tags"><span class="rd-tag">7 days before</span><span class="rd-tag">3 days</span><span class="rd-tag">On expiry</span></span></div>'
      + '<div><b>Payment requests</b><span class="rd-tag">When received</span></div>'
      + '<div style="border-bottom:1px solid var(--line)"><b>Equipment</b><span class="rd-tag">On status change</span></div></div>'
      + '<p class="rd-sm rd-mut" style="margin:0">They run every 5 minutes while this website is open on a desk computer.</p>'
      + '<form method="post" class="rd-inl"><input type="hidden" name="action" value="run"><button class="rd-btn o md">Run now</button></form></section>';
  }
  h += '<section class="rd-card" style="flex:3 1 560px;gap:12px" aria-label="Sent"><div class="rd-ch"><h2 class="rd-h2">Sent</h2>'
    + '<div class="rd-seg inl" role="group" aria-label="Filter sent notices"><a href="notices.html"' + (filter === 'all' ? ' aria-current="true"' : '') + '>All</a>'
    + '<a href="notices.html?f=ann"' + (filter === 'ann' ? ' aria-current="true"' : '') + '><span class="only-wide">To groups</span><span class="only-phone">Groups</span></a><a href="notices.html?f=one"' + (filter === 'one' ? ' aria-current="true"' : '') + '><span class="only-wide">To one member</span><span class="only-phone">One member</span></a></div></div><div>';
  if (!sent.length) h += '<p class="rd-empty" style="border-top:1px solid var(--line)">Nothing sent yet.</p>';
  sent.forEach((n) => {
    const ic = ICON2[n.cat] || ICON2.general;
    const when = n.at ? (date('Y-m-d', n.at) === date('Y-m-d') ? date('g:i A', n.at) : date('M j, g:i A', n.at)) : '';
    h += '<div class="rd-sent"><span class="rd-ic ' + (TONE[n.cat] || '') + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + ic + '</svg></span><div class="bd">'
      + '<div class="hd"><b>' + e(n.title) + '</b><span>' + e(when) + '</span></div><div class="ms">' + e(n.body) + '</div>'
      + '<div class="to">' + (n.one ? 'To ' : '') + e(n.to) + (!n.one ? ' · ' + n.n + ' inbox' + (n.n === 1 ? '' : 'es') : '') + (n.by !== '' ? ' · by ' + e(n.by.split('@')[0]) : '') + '</div>'
      + '<div class="mt"><span class="rd-tag">' + e(n.cat === 'general' ? 'General announcement' : (n.cat === 'schedule' ? 'Gym schedule change' : (cats[n.cat] || label(n.cat) || 'Notice'))) + '</span><span>' + e(n.to) + '</span>'
      + (!n.one ? '<span><b>' + n.n + '</b> inbox' + (n.n === 1 ? '' : 'es') + '</span>' : '') + (n.by !== '' ? '<span>by ' + e(n.by.split('@')[0]) + '</span>' : '') + '</div></div></div>';
  });
  h += '</div></section></div></div>';
  return { title: 'Notices', active: 'notices', html: h };
}

export function after() {
  const f = document.getElementById('ntf'), $ = (i) => document.getElementById(i);
  const labels = {};
  Object.keys(NOTIF_ANNOUNCE_KINDS).forEach((c) => { labels[c] = label(c); });
  const opens = { home: 'Home', gym: 'Gym', schedule: 'Schedule', none: '' };
  let lastCat = null;
  const val = (n) => f.querySelector('input[name="' + n + '"]:checked') || f.querySelector('input[name="' + n + '"]');
  function update() {
    const to = val('to'), cat = val('cat'), t = $('nt'), b = $('nb');
    if (cat && cat.value !== lastCat) {
      const d = DEFAULTS[cat.value];
      if (lastCat !== null && d) {
        if (!t.value || t.dataset.auto === '1') { t.value = d[0]; t.dataset.auto = '1'; }
        if (!b.value || b.dataset.auto === '1') { b.value = d[1]; b.dataset.auto = '1'; }
      }
      lastCat = cat.value;
    }
    if ($('onebox')) $('onebox').hidden = !(to && to.value === 'one');
    $('tc').textContent = t.value.length; $('bc').textContent = b.value.length;
    ['p', 'q'].forEach((x) => {
      $(x + 't').textContent = t.value || (cat ? labels[cat.value] : 'Title');
      $(x + 'b').textContent = b.value || 'Your message appears here.';
    });
    const first = to && to.value === 'one' ? (($('mid').value.split('·')[1] || '').trim().split(' ')[0]) : '';
    $('pw').textContent = first ? 'What ' + first + ' sees' : 'What members see';
    const n = to ? (to.value === 'one' ? 1 : parseInt(to.dataset.n || '0', 10)) : 1;
    const who = to && to.value === 'one' ? ((($('mid').value.split('·')[1] || '').trim().split(' ')[0]) || 'this member') : n + ' member' + (n === 1 ? '' : 's');
    $('sendt').textContent = 'Send to ' + who;
    const o = cat ? opens[NOTIF_ANNOUNCE_TARGET[cat.value] || 'none'] : '';
    $('opens').innerHTML = o ? 'Tapping it opens the <b>' + o + '</b> screen in the app' : '';
  }
  f.addEventListener('input', (ev) => { if (ev.target.id === 'nt' || ev.target.id === 'nb') ev.target.dataset.auto = '0'; update(); });
  f.addEventListener('change', update);
  f.addEventListener('submit', (ev) => {
    const to = val('to'), cat = val('cat');
    if (!$('nb').value.trim()) { ev.preventDefault(); window.fsSay('Write a title and a message before sending.', 1); $('nb').focus(); return; }
    if (to && to.value !== 'one' && !f.__ok) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      const n = to.dataset.n || '0';
      window.fsConfirm({ kick: 'Check before sending', title: 'Send to <em>' + n + '</em> member' + (n === '1' ? '' : 's') + '?',
        text: 'It goes to ' + ({ all: 'every app member\'s inbox', active: 'the inbox of every member with an active plan', expiring: 'the inbox of every member whose plan ends within 7 days' }[to.value] || 'their inboxes') + ' now and can\'t be taken back.',
        rows: [['To', (to.dataset.label || '') + ' · ' + n], ['Category', cat ? (cat.parentNode.textContent || '').trim() : '']],
        msg: { t: $('nt').value || (cat ? labels[cat.value] : ''), b: $('nb').value }, no: 'Keep editing', yes: 'Send now',
        icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/></svg>' }, () => { f.__ok = true; f.requestSubmit(); });
      return;
    }
    f.__ok = false;
  }, true);
  update();
}
