import { actor } from '../app/session.js';
import { members } from './members.js';
import { db, fetchPath } from '../fs.js';
import { clean_text, days_left, fmt_date, int, isObj, time, valid_date, valid_member_id } from '../util.js';

/* =====================================================================
 * Member notifications: the inbox the app shows (notifications/{uid}/items).
 * There is no server any more, so nothing is pushed by this website; the app shows new inbox items itself.
 * ===================================================================== */
export const NOTIF_KINDS = ['account', 'schedule', 'closure', 'general', 'equipment', 'crowd', 'promotion', 'workout'];
export const NOTIF_TARGETS = ['home', 'schedule', 'gym', 'equipment', 'none'];
export const NOTIF_PREF_OF = { equipment: 'equipmentAlerts', crowd: 'crowdAlerts', promotion: 'promotions', workout: 'workoutReminders' };
export const NOTIF_ANNOUNCE_KINDS = { closure: 'Temporary closure', schedule: 'Gym schedule change', reminder: 'Membership reminder',
  promotion: 'Promotion', crowd: 'Crowd alert', workout: 'Workout reminder', general: 'General announcement' };
export const NOTIF_ANNOUNCE_TARGET = { schedule: 'gym', closure: 'gym', reminder: 'home', promotion: 'home', crowd: 'home', workout: 'schedule', general: 'none' };
export const NOTIF_ANNOUNCE_SOFT = ['promotion', 'crowd', 'workout'];
export function notif_kind_of(cat) { return cat === 'reminder' ? 'account' : cat; }
export function notif_valid_uid(uid) { return /^[A-Za-z0-9_\-]{1,128}$/.test(uid); }
export function notif_allowed(user, kind) {
  const pref = NOTIF_PREF_OF[kind];
  if (!pref) return true;
  const prefs = isObj(user.notifPrefs) ? user.notifPrefs : {};
  return !(pref in prefs) || prefs[pref] !== false;
}

/** Puts one notification in a member's inbox. Returns 'stored' | 'duplicate' | 'skipped' | 'error'. */
export async function notify_user(uid, kind, title, body, opt = {}) {
  if (!notif_valid_uid(uid)) return 'skipped';
  kind = NOTIF_KINDS.includes(kind) ? kind : 'general';
  const target = NOTIF_TARGETS.includes(opt.target || 'none') ? String(opt.target || 'none') : 'none';
  title = clean_text(title, 80); body = clean_text(body, 400);
  if (title === '' || body === '') return 'skipped';
  try {
    const user = opt.user || await db().getReference('users/' + uid).getValue();
    if (!isObj(user) || (user.role || 'member') !== 'member') return 'skipped';
    if (!notif_allowed(user, kind)) return 'skipped';
    const item = { title, body, kind, target, ref: clean_text(opt.ref || '', 80), createdAt: Date.now(), read: false, push: 'inbox' };
    if (opt.id) {
      const nid = String(opt.id).replace(/[^A-Za-z0-9_\-]/g, '_');
      if (!(await db().createDoc('notifications/' + uid + '/items/' + nid, item))) return 'duplicate';
    } else {
      await db().getReference('notifications/' + uid).push(item);
    }
    return 'stored';
  } catch (er) {
    console.warn('[FitSync] notify_user ' + uid + ' failed:', er.message);
    return 'error';
  }
}

export async function notif_uid_of_member(mid) {
  if (!valid_member_id(mid)) return '';
  const hit = await db().queryEqual('users', 'memberId', mid);
  const k = Object.keys(hit)[0];
  if (k) return k;
  const m = (await members())[mid];
  return m ? m.doc : '';
}

/** notify_member(): never throws, a failed notice must not undo the payment that caused it. */
export async function notify_member(mid, type, body, kind = 'account', target = 'home', ref = '') {
  if (!valid_member_id(mid)) return;
  try {
    const uid = await notif_uid_of_member(mid);
    if (uid !== '') await notify_user(uid, kind, type, body, { target, ref });
  } catch (er) { console.warn('[FitSync] notify_member ' + mid + ' failed:', er.message); }
}

/** Membership reminders (7 days, 3 days, expired) and "payment request received". Fixed IDs: never sent twice. */
export async function notif_run_schedule() {
  const stats = { membership: 0, requests: 0, skipped: 0, errors: 0 };
  const count = (res, key) => { if (res === 'stored') stats[key]++; else if (res === 'error') stats.errors++; else if (res === 'skipped') stats.skipped++; };
  const users = await fetchPath('users');
  for (const uid of Object.keys(users)) {
    const u = users[uid];
    if (!isObj(u) || (u.role || 'member') !== 'member') continue;
    if ((u.source || 'app') === 'admin') continue;
    if ((u.accountStatus || 'active') !== 'active') continue;
    const exp = String(u.membershipExp || '');
    if (!valid_date(exp)) continue;
    const d = days_left(exp);
    const plan = String(u.membershipType || '').trim() || 'membership';
    const when = fmt_date(exp, 'M j, Y');
    let msg = null;
    if (d >= 4 && d <= 7) msg = ['exp7', 'Membership expires in ' + d + ' days', 'Your ' + plan + ' ends on ' + when + '. Renew in the app or at the front desk to keep training without a break.'];
    else if (d >= 0 && d <= 3) msg = ['exp3', d === 0 ? 'Membership ends today' : 'Membership expires in ' + d + ' day' + (d === 1 ? '' : 's'), 'Your ' + plan + ' ends on ' + when + '. Renew now so your QR keeps working at the entrance.'];
    else if (d < 0 && d >= -3) msg = ['expired', 'Membership expired', 'Your ' + plan + ' expired on ' + when + '. Your QR will not open the gym until you renew.'];
    if (!msg) continue;
    count(await notify_user(uid, 'account', msg[1], msg[2], { target: 'home', ref: exp, id: 'm-' + msg[0] + '-' + exp, user: u }), 'membership');
  }
  const now = time();
  const pend = await db().queryEqual('requests', 'status', 'pending');
  for (const code of Object.keys(pend)) {
    const r = pend[code];
    const uid = String(r.uid || '');
    if (uid === '' || !isObj(users[uid])) continue;
    let made = int(r.createdAt || 0);
    made = made > 99999999999 ? Math.floor(made / 1000) : made;
    if (made <= 0 || now - made > 2 * 86400) continue;
    const plan = String(r.plan || '').trim() || 'membership';
    count(await notify_user(uid, 'account', 'Membership request received',
      'We received your request for ' + plan + ' (' + code + '). The front desk will verify the payment; we will tell you here when it is confirmed.',
      { target: 'home', ref: code, id: 'r-recv-' + code, user: users[uid] }), 'requests');
  }
  try { await db().getReference('settings/notifCron').set({ lastRun: time(), stats, by: actor() }); } catch (er) { /* status only */ }
  return stats;
}

export function notif_audience(users, audience) {
  const out = {};
  Object.keys(users).forEach((uid) => {
    const u = users[uid];
    if (!isObj(u) || (u.role || 'member') !== 'member') return;
    if ((u.source || 'app') === 'admin') return;
    if ((u.accountStatus || 'active') !== 'active') return;
    const exp = String(u.membershipExp || '');
    const d = valid_date(exp) ? days_left(exp) : null;
    if (audience === 'active' && (d === null || d < 0)) return;
    if (audience === 'expiring' && (d === null || d < 0 || d > 7)) return;
    out[uid] = u;
  });
  return out;
}

export async function notif_publish_announcement(kind, title, body, audience, by) {
  if (!NOTIF_ANNOUNCE_KINDS[kind]) return [false, 'Choose a category.'];
  if (!['all', 'active', 'expiring'].includes(audience)) return [false, 'Choose who should receive it.'];
  title = clean_text(title, 80); body = clean_text(body, 400);
  if (title === '' || body === '') return [false, 'Write a title and a message.'];
  const users = await fetchPath('users');
  const targets = notif_audience(users, audience);
  const ref = await db().getReference('announcements').push({ title, body, kind, audience, createdAt: time() * 1000, by,
    recipients: Object.keys(targets).length, pushed: 0, status: 'sending' });
  const aid = ref.getKey();
  let stored = 0, optOut = 0;
  for (const uid of Object.keys(targets)) {
    const res = await notify_user(uid, notif_kind_of(kind), title, body, { target: NOTIF_ANNOUNCE_TARGET[kind] || 'none', ref: aid, id: 'a-' + aid, user: targets[uid] });
    if (res === 'stored') stored++;
    if (res === 'skipped') optOut++;
  }
  await db().getReference('announcements/' + aid).update({ delivered: stored, optedOut: optOut, status: 'sent' });
  return [true, 'Announcement published to ' + stored + ' member' + (stored === 1 ? '' : 's') + (optOut > 0 ? ' (' + optOut + ' turned this type off)' : '') + '.'];
}
