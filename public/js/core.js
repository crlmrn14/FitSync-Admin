// FitSync Admin - the rules of the front desk (members, check-ins, walk-ins, payments, notices, equipment ...).
// A line-by-line port of the old PHP includes (bootstrap, records, walkin, payments, flows, occupancy, memberqr,
// notify, equipment, faces). Same data in the same Firestore collections, so the Android app keeps working.

import { CONFIG, cfg } from './config.js';
import { db, fetchPath } from './fs.js';
import { session, role_for_email } from './auth.js';
import {
  time, date, strtotime, dayAt, today, addDays, days_left, valid_date, fmt_date, e, peso, clean_text, mb_substr,
  str_pad, int, valid_member_id, randChars, randHex, sha256hex, hmacSha256Hex, hex2bytes, isObj,
} from './util.js';

export { role_for_email };

/* =====================================================================
 * Session, roles, flash
 * ===================================================================== */
export function me() { return session() || {}; }
export function actor() { return me().email || 'guest'; }
export function is_admin() { return me().role === 'admin'; }

export class Redirect { constructor(to) { this.to = to; } }
export class JsonOut { constructor(data, code = 200) { this.data = data; this.code = code; } }
export function redirect(to) { throw new Redirect(to); }
export function json_out(data, code = 200) { throw new JsonOut(data, code); }

function ss() { try { return window.sessionStorage; } catch (er) { return null; } }
export function flash(msg = null, type = 'ok') {
  if (msg !== null) { try { ss().setItem('fs_flash', JSON.stringify([msg, type])); } catch (er) { /* ignore */ } return null; }
  let f = null;
  try { f = JSON.parse(ss().getItem('fs_flash') || 'null'); ss().removeItem('fs_flash'); } catch (er) { f = null; }
  return f;
}
/** Small per-tab cache (the PHP site kept these in $_SESSION). */
export function sget(k) { try { return JSON.parse(ss().getItem('fs_c_' + k) || 'null'); } catch (er) { return null; } }
export function sset(k, v) { try { if (v === null) ss().removeItem('fs_c_' + k); else ss().setItem('fs_c_' + k, JSON.stringify(v)); } catch (er) { /* ignore */ } }

export function require_admin() {
  if (!is_admin()) { flash('Only an administrator can do that.', 'err'); redirect('index.html'); }
}

export async function fetch_(path) { return fetchPath(path); }
export { fetchPath as fetchColl };

/* =====================================================================
 * Audit log + record history (Reports)
 * ===================================================================== */
let LAST_REF = '';
export async function audit(action, target = '', detail = '', ref = '') {
  if (ref === '') ref = LAST_REF;
  LAST_REF = '';
  try {
    await db().getReference('audit').push({
      at: time(), who: actor(), role: me().role || '', action: mb_substr(action, 0, 40), target: mb_substr(String(target), 0, 120),
      detail: mb_substr(String(detail), 0, 300), ref, ip: '',
    });
  } catch (er) { console.warn('[FitSync] audit failed:', er.message); }
}

export function record_flat(r) {
  const o = {};
  Object.keys(r || {}).forEach((k) => {
    const v = r[k];
    if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) o[k] = v;
    else if (Array.isArray(v) && v.every((x) => ['string', 'number', 'boolean'].includes(typeof x))) o[k] = v.join(', ');
  });
  return o;
}

export async function record_change(coll, rid, before, after, reason = '', label = '', action = '') {
  const b = before === null ? null : record_flat(before);
  const a = after === null ? null : record_flat(after);
  if (action === '') action = b === null ? 'create' : (a === null ? 'delete' : 'update');
  const changed = [];
  new Set([...Object.keys(b || {}), ...Object.keys(a || {})]).forEach((k) => {
    const x = b && k in b ? b[k] : null, y = a && k in a ? a[k] : null;
    if (x !== y) changed.push(k);
  });
  if (action === 'update' && !changed.length) return;
  LAST_REF = coll + '/' + rid;
  try {
    await db().getReference('history').push({
      ref: coll + '/' + rid, coll, rid, label: label !== '' ? label : coll + ' ' + rid, action,
      before: b || {}, after: a || {}, changed, reason: mb_substr(reason, 0, 200), at: time(), who: actor(), ip: '',
    });
  } catch (er) { console.warn('[FitSync] history failed:', er.message); }
}

export function clearLastRef() { LAST_REF = ''; }

/** Runs a write on one document and saves its before/after copy. */
export async function track(path, label, write, reason = '', action = '') {
  const [coll, rid] = path.split('/');
  const ref = db().getReference(coll + '/' + rid);
  let before = null;
  try { before = await ref.getValue(); } catch (er) { /* still write */ }
  await write();
  let after = null;
  try { after = await ref.getValue(); } catch (er) { /* unknown */ }
  await record_change(coll, rid, isObj(before) ? before : null, isObj(after) ? after : null, reason, label, action);
}

export const FLAG_ACTIONS = ['payment.delete', 'payment.void', 'payment.edit', 'member.delete', 'equipment.delete', 'rate.remove',
  'login.locked', 'backup.restore', 'record.restore'];

export async function audit_between(from, to) {
  let rows = {};
  try { rows = await db().queryRange('audit', 'at', from, to); } catch (er) { console.warn('[FitSync] audit read failed:', er.message); rows = {}; }
  return Object.entries(rows).filter(([, r]) => isObj(r)).sort((x, y) => (int(y[1].at) - int(x[1].at)));
}
export function audit_flagged(row) { return FLAG_ACTIONS.includes(String(row.action || '')); }

/** Flagged events of the last 7 days nobody marked as reviewed yet: [[id,row],...] (cached 60 s for the menu badge). */
export async function reports_review_items(fresh = false) {
  const c = sget('rvw');
  if (!fresh && c && time() - (c.t || 0) < 60) return c.rows;
  const done = await fetchPath('reviews');
  const rows = (await audit_between(time() - 7 * 86400, time())).filter(([id, r]) => audit_flagged(r) && !(id in done));
  sset('rvw', { t: time(), rows });
  return rows;
}
export async function reports_review_count() { try { return (await reports_review_items()).length; } catch (er) { return 0; } }

/* =====================================================================
 * Members, settings
 * ===================================================================== */
export function member_from_user(docId, u) {
  let id = String(u.memberId || '');
  if (id === '') id = 'FS-' + docId.slice(0, 8).toUpperCase();
  const m = {
    doc: docId, id, fn: String(u.firstName || ''), ln: String(u.lastName || ''), email: String(u.email || ''), phone: String(u.phone || ''),
    bd: String(u.birthdate || ''), gender: String(u.gender || ''), region: String(u.region || ''), province: String(u.province || ''),
    city: String(u.city || ''), brgy: String(u.barangay || ''), status: String(u.accountStatus || 'active'), source: String(u.source || 'app'),
    inside: !!u.inside, created: u.createdAt ? date('c', Math.floor(int(u.createdAt) / 1000)) : '',
  };
  if (u.membershipType) m.type = String(u.membershipType);
  if (u.membershipExp) m.exp = String(u.membershipExp);
  return m;
}

/** Members = the documents in "users" with role member, keyed by member ID. */
// Only what the member lists need: profile photos (large) and other app fields are not downloaded here.
const MEMBER_FIELDS = ['memberId', 'firstName', 'lastName', 'email', 'phone', 'birthdate', 'gender', 'region', 'province', 'city', 'barangay',
  'accountStatus', 'source', 'inside', 'createdAt', 'membershipType', 'membershipExp', 'role'];
export async function members() {
  const out = {};
  let users;
  try { users = await db().listMasked('users', MEMBER_FIELDS); } catch (er) { users = await fetchPath('users'); }
  Object.keys(users).forEach((docId) => {
    const u = users[docId];
    if (!isObj(u) || (u.role || 'member') !== 'member') return;
    const m = member_from_user(docId, u);
    out[m.id] = m;
  });
  return out;
}
export async function member_doc(id) { return (await members())[id] || null; }

/** One member by ID without downloading every profile (fast path for camera scans). */
export async function member_by_id(id) {
  try {
    const rows = await db().queryEqual('users', 'memberId', id);
    for (const docId of Object.keys(rows)) {
      const u = rows[docId];
      if (isObj(u) && (u.role || 'member') === 'member') return member_from_user(docId, u);
    }
  } catch (er) { /* fall back to the full list */ }
  return (await members())[id] || null;            // older profiles without a memberId field
}
/** People inside now (members + walk-ins) for the capacity check, from small reads only. */
async function inside_count_fast() {
  const rows = await db().queryEqual('users', 'inside', true);
  let n = Object.values(rows).filter((u) => isObj(u) && (u.role || 'member') === 'member').length;
  const occ = await db().getReference('settings/occupancy').getValue();
  if (isObj(occ)) {
    const ends = Array.isArray(occ.walkinEnds) ? occ.walkinEnds : Object.values(occ.walkinEnds || {});
    n += int(occ.walkinPaused || 0) + ends.filter((t) => int(t) > time()).length;
  }
  return n;
}

export async function settings() {
  const s = await db().getReference('settings/gym').getValue();
  return Object.assign({ open: true, cap: 40, hours: '10:00 PM' }, isObj(s) ? s : {});
}

export function full_name(m) { return m ? e((m.fn || '') + ' ' + (m.ln || '')) : 'Unknown member'; }

export function member_status_pill(m) {
  if ((m.status || 'active') !== 'active') return '<span class="pill bad">Inactive</span>';
  if (!m.exp) return '<span class="pill">No plan yet</span>';
  const d = days_left(m.exp);
  if (d < 0) return '<span class="pill bad">Expired</span>';
  if (d <= 7) return '<span class="pill">Expires in ' + d + 'd</span>';
  return '<span class="pill ok">Active</span>';
}

export function new_member_id(all) {
  let id;
  do { id = 'FS-' + randChars('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 8); } while (all[id]);
  return id;
}

export function initials(m) { return (mb_substr(m.fn || '?', 0, 1) + mb_substr(m.ln || '', 0, 1)).toUpperCase(); }

/* =====================================================================
 * Rates + walk-ins (data layer)
 * ===================================================================== */
export function pick(a, k, d) { return a && a[k] !== undefined && a[k] !== null ? a[k] : d; }

export function wdur(m) {
  if (m % 60 === 0) { const h = m / 60; return m === 60 ? '1 hour' : h + ' hours'; }
  return m + ' min';
}
export function fmt_cd(s) {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h > 0 ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(sec).padStart(2, '0');
}

export function rate_default_desc(r) {
  const cat = String(r.cat), days = int(r.days);
  if (cat === 'Walk-in') return 'Per session · unlimited gym access';
  if (cat === 'Locker') return 'Locker rental for a month';
  let span;
  if (days === 1) span = 'a day';
  else if (days === 30) span = 'a month';
  else if (days % 30 === 0) span = (days / 30) + ' months';
  else span = days + ' days';
  if (cat === 'Coach') return 'Personal trainer for ' + span;
  return 'Unlimited gym access for ' + span;
}
export function rate_dur(r) {
  if (String(r.cat) === 'Walk-in') {
    const mins = int(r.mins);
    if (mins % 60 === 0) { const h = mins / 60; return [h, mins === 60 ? 'HOUR' : 'HOURS']; }
    return [mins, 'MIN'];
  }
  const days = int(r.days);
  if (days % 30 === 0) { const mo = days / 30; return [mo, days === 30 ? 'MONTH' : 'MONTHS']; }
  return [days, days === 1 ? 'DAY' : 'DAYS'];
}
export function rate_auto_name(r) {
  if (String(r.cat) === 'Walk-in') return 'Per session';
  const d = rate_dur(r);
  return d[0] + ' ' + d[1].charAt(0) + d[1].slice(1).toLowerCase();
}

let RATES = null;
/** All rates, keyed by id, in board order. Seeds the standard rate board the first time. */
export async function rates_all(fresh = 0) {
  if (RATES && !fresh) return RATES;
  let rows = await fetchPath('rates');
  if (!Object.keys(rows).length) {
    const defs = [[1, 'Gym', '1 Month', 30, 1000], [2, 'Gym', '15 Days', 15, 500], [3, 'Gym', '7 Days', 7, 300],
      [4, 'Walk-in', 'Per session', 180, 100], [5, 'Coach', '1 Day', 1, 300], [6, 'Coach', '15 Days', 15, 1000],
      [7, 'Coach', '30 Days', 30, 2000], [8, 'Locker', '1 Month', 30, 80]];
    for (const d of defs) {
      const row = { cat: d[1], name: d[2], days: d[1] === 'Walk-in' ? 30 : d[3], mins: d[1] === 'Walk-in' ? d[3] : 180, price: d[4], ord: d[0] };
      row.desc = rate_default_desc(row);
      await db().getReference('rates/r00' + d[0]).set(row);
    }
    rows = await fetchPath('rates');
  }
  const list = Object.keys(rows).filter((id) => isObj(rows[id])).map((id) => {
    const r = rows[id];
    return Object.assign({}, r, { id, cat: String(pick(r, 'cat', 'Gym')), name: String(pick(r, 'name', '')), days: int(pick(r, 'days', 30)),
      mins: int(pick(r, 'mins', 180)), price: int(pick(r, 'price', 0)), desc: String(pick(r, 'desc', '')), ord: int(pick(r, 'ord', 0)) });
  });
  list.sort((a, b) => (a.ord === b.ord ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.ord - b.ord));
  const out = {};
  list.forEach((r) => { out[r.id] = r; });
  RATES = out;
  return out;
}
export async function gym_rates() {
  const out = {};
  Object.values(await rates_all()).forEach((r) => { if (r.cat === 'Gym') out[r.id] = r; });
  return out;
}
export async function plan_names() {
  const names = Object.values(await gym_rates()).map((r) => r.name);
  return names.length ? names : (cfg('plans') || []).slice();
}
export async function plan_days(name) { const r = Object.values(await gym_rates()).find((x) => x.name === name); return r ? r.days : 30; }
export async function plan_price(name) { const r = Object.values(await gym_rates()).find((x) => x.name === name); return r ? r.price : 0; }
export async function wrate() {
  const r = Object.values(await rates_all()).find((x) => x.cat === 'Walk-in');
  return r || { cat: 'Walk-in', name: 'Per session', price: 100, mins: 180, days: 30, desc: '' };
}

export async function gym_is_open() { const s = await settings(); return s.open === true || s.open == 1 ? 1 : 0; }

export function walkin_remaining(w, now) {
  const rem = int(pick(w, 'rem', 0));
  if (String(pick(w, 'status', '')) === 'running') return Math.max(0, rem - (now - int(pick(w, 't0', 0))));
  return Math.max(0, rem);
}

export async function walkin_finish(id, w, reason, now) {
  const left = (reason === 'stopped' || reason === 'closing') ? walkin_remaining(w, now) : 0;
  await db().getReference('walkins/' + id).update({ status: 'done', rem: left, t0: 0, ended: now, reason });
  const ck = String(pick(w, 'ck', ''));
  if (ck !== '') await db().getReference('checkins/' + ck + '/out').set(now);
  if (reason === 'timeup') {
    await audit('walkin.timeup', id, String(pick(w, 'name', '')));   // the red alert (top right) tells the desk
  } else {
    await audit('walkin.stop', id, String(pick(w, 'name', '')));
  }
}

let WALK = null;
/** Forget the data kept in memory (switching pages refreshes it). */
export function core_reset() { RATES = null; WALK = null; HOURS = null; EQ = null; }
/** All walk-ins keyed by id (WALK-0001). Running sessions whose time is up are closed here. */
let WALK_P = null;
/** One load at a time: two parts of the site asking together share it (so a finished session is closed once). */
export async function walkins_all(fresh = 0) {
  if (WALK && !fresh) return WALK;
  if (WALK_P && !fresh) return WALK_P;
  if (WALK_P) await WALK_P.catch(() => null);
  WALK_P = walkins_load();
  try { return await WALK_P; } finally { WALK_P = null; }
}
async function walkins_load() {
  const now = time();
  const rows = await fetchPath('walkins');
  const out = {};
  const stopAt = walkin_stop_at_closing();
  const closeTs = stopAt ? await gym_close_ts(date('Y-m-d', now)) : 0;
  for (const id of Object.keys(rows).sort()) {
    const w = rows[id];
    if (!isObj(w)) continue;
    w.id = id;
    w.name = String(pick(w, 'name', ''));
    w.status = String(pick(w, 'status', 'waiting'));
    const made = int(pick(w, 'created', 0));
    if ((w.status === 'running' || w.status === 'paused') && (date('Y-m-d', made) < today() || (closeTs > 0 && now >= closeTs))) {
      await walkin_finish(id, w, 'closing', now);
      Object.assign(w, { status: 'done', t0: 0, ended: now, reason: 'closing' });
    } else if (w.status === 'ready' && date('Y-m-d', made) < today()) {
      await db().getReference('walkins/' + id).update({ status: 'done', reason: 'unused', ended: now });
      Object.assign(w, { status: 'done', reason: 'unused', ended: now });
    } else if (w.status === 'waiting' && made > 0 && now - made > 1800) {
      await db().getReference('walkins/' + id).update({ status: 'done', reason: 'cancelled', ended: now });
      Object.assign(w, { status: 'done', reason: 'cancelled', ended: now });
    }
    if (w.status === 'running' && walkin_remaining(w, now) <= 0) {
      await walkin_finish(id, w, 'timeup', now);
      Object.assign(w, { status: 'done', rem: 0, t0: 0, ended: now, reason: 'timeup' });
    }
    out[id] = w;
  }
  WALK = out;
  return out;
}
/** A walk-in whose time ran out and the desk has not confirmed they left yet. */
export function walkin_needs_checkout(w, now) {
  return String(pick(w, 'status', '')) === 'done' && String(pick(w, 'reason', '')) === 'timeup' && !int(pick(w, 'ack', 0))
    && int(pick(w, 'ended', 0)) > now - 43200 && date('Y-m-d', int(pick(w, 'ended', 0))) === today() ? 1 : 0;
}
export function walkin_live_count(walk) { return Object.values(walk).filter((w) => w.status === 'running' || w.status === 'paused').length; }
export function walkin_next_id(walk) {
  let max = 0;
  Object.keys(walk).forEach((id) => { const x = id.match(/^WALK-(\d+)$/); if (x && int(x[1]) > max) max = int(x[1]); });
  return 'WALK-' + str_pad(max + 1, 4);
}
export function walkin_pill(w) {
  const s = w.status;
  if (s === 'waiting') return '<span class="pill">Awaiting payment</span>';
  if (s === 'ready') return int(pick(w, 'noapp', 0)) === 1 ? '<span class="pill">Paid · not checked in</span>' : '<span class="pill">Paid · not scanned</span>';
  if (s === 'running') return '<span class="pill ok">Running</span>';
  if (s === 'paused') return '<span class="pill">Paused</span>';
  return '<span class="pill gr">Done</span>';
}
export function valid_walkin_id(id) { return /^WALK-\d{4,8}$/.test(id) ? 1 : 0; }
export function valid_walkin_qr(code) { return /^FS-WALKIN(-B[0-9]{1,3})?$/.test(code) ? 1 : 0; }

export async function walkqr_all() {
  let rows = await fetchPath('walkqr');
  if (!Object.keys(rows).length) {
    await db().getReference('walkqr/FS-WALKIN').set({ label: 'Main QR', ord: 1 });
    rows = await fetchPath('walkqr');
  }
  const list = Object.keys(rows).filter((c) => isObj(rows[c])).map((c) => ({ code: c, label: String(pick(rows[c], 'label', c)), ord: int(pick(rows[c], 'ord', 0)) }));
  list.sort((a, b) => (a.ord === b.ord ? (a.code < b.code ? -1 : 1) : a.ord - b.ord));
  const out = {};
  list.forEach((q) => { out[q.code] = q; });
  return out;
}
export async function walkqr_is_active(code) {
  if (!valid_walkin_qr(code)) return 0;
  return (await walkqr_all())[code] ? 1 : 0;
}

/* =====================================================================
 * Payments
 * ===================================================================== */
export async function payments_all() {
  const rows = await fetchPath('payments');
  const ids = Object.keys(rows).filter((id) => isObj(rows[id])).sort().reverse();
  const out = {};
  ids.forEach((id) => {
    const p = rows[id];
    out[id] = Object.assign({}, p, {
      id, no: String(pick(p, 'no', '')), item: String(pick(p, 'item', '')), cat: String(pick(p, 'cat', '')),
      amount: int(pick(p, 'amount', 0)), tendered: int(pick(p, 'tendered', 0)), change: int(pick(p, 'change', 0)),
      mid: String(pick(p, 'mid', '')), wid: String(pick(p, 'wid', '')), method: String(pick(p, 'method', 'Cash')),
      channel: String(pick(p, 'channel', '')), ref: String(pick(p, 'ref', '')), payer: String(pick(p, 'payer', '')),
      status: String(pick(p, 'status', 'paid')), note: String(pick(p, 'note', '')), at: int(pick(p, 'at', 0)),
      by: String(pick(p, 'by', '')), mock: p.mock ? 1 : 0, req: String(pick(p, 'req', '')),
    });
  });
  return out;
}
export function valid_payment_id(id) { return /^[A-Za-z0-9_\-]{1,40}$/.test(id) ? 1 : 0; }
export function payment_next_no(all) {
  let max = 0;
  Object.values(all).forEach((p) => { const x = String(p.no).match(/^PAY-(\d+)$/); if (x && int(x[1]) > max) max = int(x[1]); });
  return 'PAY-' + str_pad(max + 1, 6);
}
export function actor_label() { return me().email || 'app-auto'; }

export async function payment_record(d) {
  const no = payment_next_no(await payments_all());
  const amount = int(d.amount);
  const online = String(pick(d, 'method', 'Cash')) === 'Online';
  const tendered = online ? amount : int(d.tendered);
  const ref = await db().getReference('payments').push({
    no, item: String(d.item), cat: String(d.cat), rate_id: String(pick(d, 'rate_id', '')), amount, tendered, change: tendered - amount,
    method: online ? 'Online' : 'Cash', channel: online ? String(pick(d, 'channel', '')) : '', ref: online ? String(pick(d, 'ref', '')) : '',
    mid: String(pick(d, 'mid', '')), wid: String(pick(d, 'wid', '')), wids: String(pick(d, 'wids', '')), grp: String(pick(d, 'grp', '')),
    payer: String(pick(d, 'payer', '')), status: 'paid', note: '', at: time(), by: actor_label(),
    prev_exp: String(pick(d, 'prev_exp', '')), new_exp: String(pick(d, 'new_exp', '')), prev_type: String(pick(d, 'prev_type', '')),
    void_at: 0, void_by: '', void_reason: '', mock: d.mock ? 1 : 0, req: String(pick(d, 'req', '')),
  });
  let doc = null;
  try { doc = await ref.getValue(); } catch (er) { doc = null; }
  await record_change('payments', ref.getKey(), null, isObj(doc) ? doc : { no, amount }, '', 'Payment ' + no);
  await audit('payment.create', no, String(d.item) + ' · ' + peso(amount));
  return ref.getKey();
}

export function payment_receipt_html(p) {
  let h = '<div class="rcpt">';
  h += '<div class="rc-t">' + e(cfg('gym_name')) + '</div><div class="rc-s">Payment receipt</div>';
  if (p.status === 'void') h += '<div class="rc-void">VOID</div>';
  h += '<div class="rc-r"><span>Receipt no.</span><b>' + e(p.no) + '</b></div>';
  h += '<div class="rc-r"><span>Date</span><b>' + e(date('M j, Y g:i A', p.at)) + '</b></div>';
  h += '<div class="rc-r"><span>Received from</span><b>' + e(p.payer) + '</b></div>';
  if (p.mid !== '') h += '<div class="rc-r"><span>Member ID</span><b>' + e(p.mid) + '</b></div>';
  if (p.wid !== '') h += '<div class="rc-r"><span>' + (p.wid.indexOf('GRP-') === 0 ? 'Group' : 'Walk-in ID') + '</span><b>' + e(p.wid) + '</b></div>';
  h += '<hr><div class="rc-r"><span>' + e(p.cat) + ' · ' + e(p.item) + '</span><b>' + peso(p.amount) + '</b></div><hr>';
  if (p.method === 'Online') {
    h += '<div class="rc-r"><span>Paid online' + (p.channel !== '' ? ' (' + e(p.channel) + ')' : '') + '</span><b>' + peso(p.amount) + '</b></div>';
    h += '<div class="rc-r"><span>Reference no.</span><b>' + e(p.ref) + '</b></div>';
    if (p.mock === 1) h += '<div class="rc-n">Test payment: no real money</div>';
  } else {
    h += '<div class="rc-r"><span>Cash received</span><b>' + peso(p.tendered) + '</b></div>';
    h += '<div class="rc-r"><span>Change</span><b>' + peso(p.change) + '</b></div>';
  }
  h += '<div class="rc-r"><span>Received by</span><b>' + e(p.by) + '</b></div>';
  if (p.note !== '') h += '<div class="rc-n">' + e(p.note) + '</div>';
  return h + '<div class="rc-n">Thank you!</div></div>';
}

export function pay_channels() { return ['GCash', 'Maya', 'Bank transfer', 'Card']; }

export function payment_fields_html(amount) {
  let h = '<div class="pf" id="pf" data-amount="' + int(amount) + '">';
  h += '<label>Payment</label><div class="chips" style="margin:6px 0 4px">';
  h += '<label class="chip on" id="pf-c1"><input type="radio" name="method" value="Cash" checked hidden>Cash</label>';
  h += '<label class="chip" id="pf-c2"><input type="radio" name="method" value="Online" hidden>Online</label></div>';
  h += '<div id="pf-cash"><label for="pf_tend">Cash received (₱)</label><input id="pf_tend" name="tendered" type="number" min="0" step="1" inputmode="numeric">'
    + '<div class="m" id="pf-change" style="margin-top:4px"></div></div>';
  h += '<div id="pf-online" hidden><label for="pf_ch">Paid through</label><select id="pf_ch" name="channel">';
  pay_channels().forEach((c) => { h += '<option>' + e(c) + '</option>'; });
  h += '</select><label for="pf_ref">Reference number</label><input id="pf_ref" name="ref" maxlength="40" autocomplete="off" placeholder="From the payment confirmation">'
    + '<div class="m" style="margin-top:4px">Check the payment arrived before you continue.</div></div>';
  return h + '</div>';
}

/** The Cash / Online switch (was payment_fields_js()). Call after the HTML is on the page. */
export function payment_fields_js() {
  const pf = document.getElementById('pf');
  if (!pf) return;
  let amount = parseInt(pf.getAttribute('data-amount') || '0', 10);
  const cash = document.getElementById('pf-cash'), online = document.getElementById('pf-online');
  const tend = document.getElementById('pf_tend'), ref = document.getElementById('pf_ref'), chg = document.getElementById('pf-change');
  const radios = pf.querySelectorAll('input[name=method]');
  const method = () => { for (const r of radios) if (r.checked) return r.value; return 'Cash'; };
  const paint = () => {
    const m = method();
    document.getElementById('pf-c1').className = 'chip' + (m === 'Cash' ? ' on' : '');
    document.getElementById('pf-c2').className = 'chip' + (m === 'Online' ? ' on' : '');
    cash.hidden = m !== 'Cash'; online.hidden = m !== 'Online';
    tend.required = m === 'Cash'; ref.required = m === 'Online';
    const t = parseInt(tend.value || '0', 10);
    chg.textContent = (m === 'Cash' && tend.value !== '') ? (t >= amount ? 'Change: ' + peso(t - amount) : 'Short by ' + peso(amount - t)) : '';
  };
  radios.forEach((r) => r.addEventListener('change', paint));
  tend.addEventListener('input', paint);
  window.pfSetAmount = (n) => { amount = n; pf.setAttribute('data-amount', String(n)); paint(); };
  paint();
}

/** Validate the Cash / Online fields. Returns [payment fields | null, error message]. */
export async function payment_from_post(P, amount) {
  const method = String(P.method || 'Cash');
  if (method === 'Online') {
    const ref = clean_text(P.ref || '', 40);
    let ch = String(P.channel || 'GCash');
    if (!pay_channels().includes(ch)) ch = 'GCash';
    if (ref.length < 4) return [null, 'Enter the reference number from the online payment.'];
    for (const p of Object.values(await payments_all())) {
      if (p.status === 'paid' && String(pick(p, 'ref', '')).toLowerCase() === ref.toLowerCase()) return [null, 'That reference number was already used for ' + p.no + '.'];
    }
    return [{ method: 'Online', channel: ch, ref, tendered: amount }, ''];
  }
  const tendered = Math.round(parseFloat(P.tendered || 0) || 0);
  if (tendered < amount) return [null, 'Cash received is less than the amount due (' + peso(amount) + ').'];
  return [{ method: 'Cash', channel: '', ref: '', tendered }, ''];
}

/* =====================================================================
 * Flows: closing time, walk-in passes, plan changes, app requests
 * ===================================================================== */
let HOURS = null;
export async function gym_close_ts(ymd = null) {
  if (HOURS === null) HOURS = String((await settings()).hours || '').trim();
  if (HOURS === '') return 0;
  return dayAt(ymd || today(), HOURS);
}
export function walkin_stop_at_closing() { return !!cfg('walkin_stop_at_closing'); }
export async function walkin_session_seconds(full, now) {
  full = Math.max(60, full);
  if (!walkin_stop_at_closing()) return full;
  const close = await gym_close_ts(date('Y-m-d', now));
  if (close > 0 && close - now < full) return Math.max(0, close - now);
  return full;
}

/** Members who forgot to check out are checked out at closing time (at most once a minute per tab). */
export async function sweep_closing() {
  const t = sget('sweep_t');
  if (t && time() - t < 60) return;
  sset('sweep_t', time());
  try {
    const now = time();
    const rows = (await db().getReference('checkins').orderByKey().limitToLast(300).getValue()) || {};
    const closed = {};
    for (const key of Object.keys(rows)) {
      const c = rows[key];
      if (!isObj(c) || c.out || c.walk) continue;
      const inn = int(c.in);
      if (inn <= 0) continue;
      const close = await gym_close_ts(date('Y-m-d', inn));
      if (close > inn && now >= close) {
        await db().getReference('checkins/' + key + '/out').set(close);
        await db().getReference('checkins/' + key + '/auto').set(true);
        rows[key].out = close;
        closed[String(c.mid || '')] = 1;
      }
    }
    for (const mid of Object.keys(closed)) {
      const still = Object.values(rows).some((c) => isObj(c) && String(c.mid || '') === mid && !c.out);
      const m = mid !== '' ? await member_doc(mid) : null;
      if (!still && m) await db().getReference('users/' + m.doc + '/inside').set(false);
    }
    if (Object.keys(closed).length) await occupancy_sync();
  } catch (er) { console.warn('[FitSync] closing sweep failed:', er.message); }
}

export function new_pass_code(prefix, taken) {
  let c;
  do { c = prefix + '-' + randChars('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 8); } while (taken[c]);
  return c;
}
export function valid_pass_code(c, prefix) { return new RegExp('^' + prefix + '-[A-Z0-9]{8}$').test(c); }
export function scan_extract(raw) {
  raw = String(raw).trim();
  let m = raw.match(/(?:^|[?&])c=(FSW-[A-Za-z0-9]{8})(?:$|[&#])/i);
  if (m) return m[1].toUpperCase();
  if (/^(FSW|FSR)-[A-Za-z0-9]{8}$/i.test(raw)) return raw.toUpperCase();
  return raw;
}

export function valid_group_id(id) { return /^GRP-\d{4,8}$/.test(id) ? 1 : 0; }
export function walkin_next_group(walk) {
  let max = 0;
  Object.values(walk).forEach((w) => { const x = String(pick(w, 'grp', '')).match(/^GRP-(\d+)$/); if (x && int(x[1]) > max) max = int(x[1]); });
  return 'GRP-' + str_pad(max + 1, 4);
}
export function walkins_of(walk, ref) {
  const out = {};
  Object.keys(walk).forEach((id) => { if (id === ref || String(pick(walk[id], 'grp', '')) === ref) out[id] = walk[id]; });
  return out;
}
export async function walkin_by_code(code) {
  return Object.values(await walkins_all(1)).find((w) => String(pick(w, 'code', '')) === code) || null;
}

/* one scan / payment at a time in this tab (two desks are kept apart by the transactions below) */
let LOCK = Promise.resolve();
export function with_scan_lock(fn) {
  const run = LOCK.then(fn, fn);
  LOCK = run.catch(() => {});
  return run;
}

export async function walkin_issue(lead, phone, size, guestNames, pay, noApp = 0) {
  return with_scan_lock(async () => {
    const now = time();
    const r = await wrate();
    const price = int(r.price), secs = Math.max(60, int(r.mins) * 60);
    const walk = await walkins_all(1);
    const taken = {};
    Object.values(walk).forEach((w) => { if (String(pick(w, 'code', '')) !== '') taken[w.code] = 1; });
    const grp = size > 1 ? walkin_next_group(walk) : '';
    const sim = Object.assign({}, walk), ids = [], docs = {};
    for (let i = 0; i < size; i++) {
      const id = walkin_next_id(sim);
      sim[id] = {};
      let name = lead;
      if (i > 0) { const g = String(guestNames[i - 1] || '').trim(); name = g !== '' ? g : lead + ' · guest ' + (i + 1); }
      let code = '';
      if (noApp === 0) { code = new_pass_code('FSW', taken); taken[code] = 1; }
      ids.push(id);
      docs[id] = { name, lead, phone, grp, code, status: 'ready', rem: secs, t0: 0, price, created: now, by: actor(), ck: '', ended: 0, reason: '',
        method: String(pay.method), channel: String(pay.channel || ''), noapp: noApp };
    }
    const ref = grp !== '' ? grp : ids[0];
    const payId = await payment_record(Object.assign({}, pay, { item: String(r.name) + (size > 1 ? ' × ' + size : ''), cat: 'Walk-in',
      rate_id: String(r.id || ''), amount: price * size, payer: lead, wid: ref, wids: ids.join(','), grp }));
    for (const id of Object.keys(docs)) { docs[id].pay = payId; await db().getReference('walkins/' + id).set(docs[id]); }
    await walkins_all(1);
    return [ref, payId];
  });
}

export async function walkin_checkin(wid, by) {
  return with_scan_lock(async () => {
    const now = time();
    const walk = await walkins_all(1);
    const w = walk[wid];
    if (!w) return [false, 'Walk-in pass not found.'];
    const name = String(w.name), st = String(w.status);
    if (st === 'running' || st === 'paused') return [false, name + ' is already checked in.'];
    if (st === 'done') return [false, 'This pass was already used or cancelled.'];
    if (st !== 'ready') return [false, 'This pass is not paid yet. Please pay at the front desk first.'];
    if (!(await gym_is_open())) return [false, 'The gym is closed right now.'];
    const secs = await walkin_session_seconds(int(pick(w, 'rem', 0)), now);
    if (secs <= 0) return [false, 'The gym has closed for today.'];
    let inside = Object.values(await members()).filter((x) => x.inside).length;
    inside += walkin_live_count(walk);
    const s = await settings();
    if (inside >= int(s.cap)) return [false, 'The gym is at capacity (' + s.cap + '). Please wait a moment.'];
    const ref = await db().getReference('checkins').push({ mid: wid, in: now, out: 0, by, walk: 1 });
    await db().getReference('walkins/' + wid).update({ status: 'running', t0: now, rem: secs, ck: ref.getKey(), inAt: now });
    await walkins_all(1);
    await occupancy_sync();
    return [true, name + ' checked in at ' + date('g:i A', now) + ' — timer started (' + scan_duration_text(secs) + ').'];
  });
}

export async function walkin_void_passes(payId) {
  let n = 0;
  const walk = await walkins_all(1);
  for (const id of Object.keys(walk)) {
    const w = walk[id];
    if (String(pick(w, 'pay', '')) === payId && String(w.status) === 'ready') {
      await db().getReference('walkins/' + id).update({ status: 'done', reason: 'cancelled', ended: time() });
      n++;
    }
  }
  return n;
}

/** Write the plan + expiry the app reads (users/{uid}: membershipType, membershipExp). */
export async function member_plan_set(mid, type, exp) {
  const m = await member_doc(mid);
  if (!m) return false;
  await track('users/' + m.doc, 'Member ' + mid, () => db().getReference('users/' + m.doc).update({ membershipType: type, membershipExp: exp }));
  clearLastRef();
  return true;
}

export async function member_try_checkin(mid) {
  const m = await member_doc(mid);
  if (!m) return [false, 'Member not found.'];
  if (m.inside) return [true, ((m.fn || '') + ' ' + (m.ln || '')).trim() + ' is already inside.'];
  return process_scan(mid);
}

export async function request_load(code) {
  if (!valid_pass_code(code, 'FSR')) return null;
  const r = await db().getReference('requests/' + code).getValue();
  if (!isObj(r) || !Object.keys(r).length) return null;
  let made = int(pick(r, 'createdAt', 0));
  if (made > 99999999999) made = Math.floor(made / 1000);
  return { code, uid: String(pick(r, 'uid', '')), plan: String(pick(r, 'plan', '')), rateId: String(pick(r, 'rateId', '')),
    status: String(pick(r, 'status', 'pending')), created: made };
}
export async function request_rate(q) {
  const g = await gym_rates();
  if (q.rateId !== '' && g[q.rateId]) return g[q.rateId];
  return Object.values(g).find((r) => q.plan !== '' && r.name.toLowerCase() === q.plan.toLowerCase()) || null;
}
export async function request_member(q) { return Object.values(await members()).find((m) => m.doc === q.uid) || null; }

export function app_request_parse(code, r) {
  const s = (k) => { const v = r[k]; return v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim(); };
  let made = int(s('createdAt'));
  if (made > 99999999999) made = Math.floor(made / 1000);
  const mock = r.mock;
  return { code, uid: s('uid'), plan: s('plan'), rateId: s('rateId'), status: s('status') !== '' ? s('status') : 'pending', created: made,
    source: s('source'), method: s('method'), channel: s('channel'), ref: s('ref'),
    mock: (mock === true || mock === 1 || mock === '1' || mock === 'true') ? 1 : 0, amountShown: int(s('amountShown')),
    newExp: s('newExp'), cancelReason: s('cancelReason'), paymentId: s('paymentId') };
}
export async function app_request_load(code) {
  if (!valid_pass_code(code, 'FSR')) return null;
  const r = await db().getReference('requests/' + code).getValue();
  if (!isObj(r) || !Object.keys(r).length) return null;
  return app_request_parse(code, r);
}
export function app_is_payment(q) { return q.source === 'app' && q.method === 'Online'; }
export function app_pay_rate(q, gym) {
  if (q.rateId !== '' && gym[q.rateId]) return gym[q.rateId];
  return Object.values(gym).find((r) => q.plan !== '' && String(r.name).toLowerCase() === q.plan.toLowerCase()) || null;
}
export async function app_user_clear_pending(m) {
  for (const f of ['membershipRequestStatus', 'membershipRequestPlan']) {
    try { await db().getReference('users/' + m.doc + '/' + f).remove(); } catch (er) { console.warn('[FitSync] could not clear ' + f, er.message); }
  }
}
function app_pay_result(ok, message, http, extra = {}) { return Object.assign({ ok, message, http, newExp: '', payId: '', partial: false }, extra); }

/** Confirm an app payment: records the payment, extends the membership, closes the request. Safe to press twice. */
export async function app_payment_confirm(code) {
  if (!valid_pass_code(code, 'FSR')) return app_pay_result(false, 'That is not a valid payment code.', 400);
  return with_scan_lock(async () => {
    const q = await app_request_load(code);
    if (!q) return app_pay_result(false, 'Payment request not found.', 404);
    if (!app_is_payment(q)) return app_pay_result(false, 'This is not an app payment.', 409);
    if (q.status !== 'pending') return app_pay_result(false, q.status === 'paid' ? 'This payment was already confirmed.' : 'This payment request was cancelled.', 409);
    const m = Object.values(await members()).find((x) => x.doc === q.uid) || null;
    if (!m) return app_pay_result(false, 'No member account matches this payment.', 422);
    if ((m.status || 'active') !== 'active') return app_pay_result(false, 'This member account is inactive.', 422);
    const rate = app_pay_rate(q, await gym_rates());
    if (!rate) return app_pay_result(false, 'The plan on this payment (' + (q.plan !== '' ? q.plan : 'none') + ') is not a Gym rate.', 422);
    const channel = q.channel, ref = clean_text(q.ref, 40);
    if (!pay_channels().includes(channel) || ref === '') return app_pay_result(false, 'The payment channel or reference number is missing.', 422);
    const amount = int(rate.price);
    const prevExp = m.exp ? String(m.exp) : today();
    const base = prevExp > today() ? prevExp : today();
    const newExp = addDays(base, int(rate.days));
    for (const p of Object.values(await payments_all())) {
      if (p.status === 'paid' && p.ref !== '' && p.ref.toLowerCase() === ref.toLowerCase()) return app_pay_result(false, 'That reference number was already used for another payment.', 409);
    }
    // close the request first (in a transaction), so two desks can never both record it
    const won = await db().transact(async (read) => {
      const cur = await read('requests/' + code);
      if (!isObj(cur) || String(cur.status || 'pending') !== 'pending') return { result: false, writes: [] };
      return { result: true, writes: [{ path: 'requests/' + code, fields: { status: 'paid', paidAt: time() * 1000, amount, newExp, checkedIn: false }, mask: ['status', 'paidAt', 'amount', 'newExp', 'checkedIn'] }] };
    });
    if (!won) return app_pay_result(false, 'This payment was already confirmed.', 409);
    const payId = await payment_record({ item: String(rate.name), cat: 'Gym', rate_id: String(rate.id), amount, mid: m.id,
      payer: ((m.fn || '') + ' ' + (m.ln || '')).trim(), method: 'Online', channel, ref, prev_exp: prevExp, new_exp: newExp,
      prev_type: String(pick(m, 'type', '')), mock: q.mock, req: code });
    await db().getReference('requests/' + code).update({ paymentId: payId });
    try {
      await member_plan_set(m.id, String(rate.name), newExp);
      await app_user_clear_pending(m);
      await notify_member(m.id, 'Payment confirmed', 'We received ' + peso(amount) + ' for ' + rate.name + '. Your membership is active until ' + fmt_date(newExp) + '.', 'account', 'home', code);
      await audit('apppay.confirm', code, payId + ' · ' + m.id + ' · ' + rate.name + ' · ' + peso(amount) + ' · by ' + actor_label());
    } catch (er) {
      return app_pay_result(false, 'The payment was saved, but activating the membership failed. Please tell the front desk.', 500, { payId, newExp, partial: true });
    }
    return app_pay_result(true, 'Payment received. Membership active until ' + fmt_date(newExp) + '.', 200, { payId, newExp });
  });
}

export async function app_payment_reject(code, reason) {
  reason = clean_text(reason, 120);
  if (!valid_pass_code(code, 'FSR')) return app_pay_result(false, 'That is not a valid payment code.', 400);
  if (reason === '') return app_pay_result(false, 'Give a reason for rejecting.', 400);
  return with_scan_lock(async () => {
    const q = await app_request_load(code);
    if (!q || !app_is_payment(q)) return app_pay_result(false, 'Payment request not found.', 404);
    if (q.status !== 'pending') return app_pay_result(false, 'Only a pending payment can be rejected.', 409);
    await db().getReference('requests/' + code).update({ status: 'cancelled', cancelledAt: time() * 1000, cancelReason: reason });
    const m = Object.values(await members()).find((x) => x.doc === q.uid) || null;
    try {
      if (m) {
        await app_user_clear_pending(m);
        await notify_member(m.id, 'Payment rejected', 'Your membership payment (' + (q.plan !== '' ? q.plan : 'plan') + ') was not accepted: ' + reason + '. Please try again or ask the front desk.', 'account', 'home', code);
      }
      await audit('apppay.reject', code, reason + ' · by ' + actor_label());
    } catch (er) { console.warn(er); }
    return app_pay_result(true, 'Payment rejected.', 200);
  });
}

/* =====================================================================
 * Occupancy published for the Android app (settings/occupancy)
 * ===================================================================== */
export async function occupancy_compute() {
  const now = time();
  const todayStart = strtotime(today() + ' 00:00:00');
  const cap = Math.max(1, int((await settings()).cap || 40));
  const rows = (await db().getReference('checkins').orderByKey().limitToLast(300).getValue()) || {};
  const openToday = {};
  for (const c of Object.values(rows)) {
    if (!isObj(c) || c.walk || c.out) continue;
    const inn = int(c.in);
    if (inn < todayStart) continue;
    const close = await gym_close_ts(date('Y-m-d', inn));
    if (close > inn && now >= close) continue;
    openToday[String(c.mid || '')] = 1;
  }
  let mem = 0;
  Object.values(await members()).forEach((m) => { if (m.inside && openToday[m.id]) mem++; });
  let paused = 0;
  const ends = [];
  Object.values(await walkins_all(1)).forEach((w) => {
    if (w.status === 'paused') paused++;
    else if (w.status === 'running') { const end = int(pick(w, 't0', 0)) + int(pick(w, 'rem', 0)); if (end > now) ends.push(end); }
  });
  ends.sort((a, b) => a - b);
  return { members: mem, memberCloseTs: await gym_close_ts(today()), walkinPaused: paused, walkinEnds: ends, inside: mem + paused + ends.length, cap, day: today() };
}
let OCC_BUSY = false;
export async function occupancy_sync() {
  if (OCC_BUSY) return;
  OCC_BUSY = true;
  try {
    const nw = await occupancy_compute();
    const old = await db().getReference('settings/occupancy').getValue();
    let same = isObj(old);
    if (same) {
      for (const k of ['members', 'memberCloseTs', 'walkinPaused', 'cap', 'day']) if ((old[k] ?? null) !== nw[k]) same = false;
      const oe = Array.isArray(old.walkinEnds) ? old.walkinEnds : Object.values(old.walkinEnds || {});
      if (JSON.stringify(oe) !== JSON.stringify(nw.walkinEnds)) same = false;
    }
    if (!same) { nw.updatedAt = time(); await db().getReference('settings/occupancy').set(nw); }
  } catch (er) { console.warn('[FitSync] occupancy sync failed:', er.message); } finally { OCC_BUSY = false; }
}
export async function occupancy_heal() {
  const t = sget('occ_t');
  if (t && time() - t < 60) return;
  sset('occ_t', time());
  await occupancy_sync();
}

/* =====================================================================
 * Live member QR (FSQ1.{memberId}.{step}.{signature}) - same as util/MemberQrCode.java in the app
 * ===================================================================== */
const MEMBER_QR_STEP = 30, MEMBER_QR_GRACE = 10;
export function member_qr_parse(raw) {
  const m = String(raw).trim().match(/^FSQ1\.(FS-(?:[A-Z0-9]{8}|\d{4}-\d{3,6}))\.(\d{1,10})\.([0-9a-f]{20})$/);
  return m ? { id: m[1], step: int(m[2]), sig: m[3] } : null;
}
async function member_qr_signature(memberId, step, secretHex) {
  return (await hmacSha256Hex(hex2bytes(secretHex), memberId + '.' + step)).slice(0, 20);
}
export function member_qr_required(m) { return cfg('qr_require_live') !== false && (m.source || 'app') === 'app'; }
export async function member_qr_verify(m, qr, now = time(), preloaded = null) {
  const doc = preloaded || await db().getReference('users/' + m.doc).getValue();
  const secret = isObj(doc) ? String(doc.qrSecret || '') : '';
  if (!/^[0-9a-f]{64}$/.test(secret)) return [false, 'This member has no secure QR set up yet. Ask them to open the QR in the FitSync app once while online.'];
  if ((await member_qr_signature(m.id, qr.step, secret)) !== qr.sig) return [false, 'This QR code is not valid for ' + m.id + '. Ask the member to open the live QR in the app.'];
  const start = qr.step * MEMBER_QR_STEP;
  if (now < start - MEMBER_QR_GRACE || now >= start + MEMBER_QR_STEP + MEMBER_QR_GRACE) {
    return [false, 'This QR code has expired (it is a screenshot or an old code). Ask the member to show the live QR in the app.'];
  }
  // used once only: claim this 30-second window in a transaction, so two desks cannot accept the same code
  const ok = await db().transact(async (read) => {
    const cur = await read('users/' + m.doc);
    const last = isObj(cur) ? int(cur.qrLastStep || 0) : 0;
    if (qr.step <= last) return { result: false, writes: [] };
    return { result: true, writes: [{ path: 'users/' + m.doc, fields: { qrLastStep: qr.step }, mask: ['qrLastStep'] }] };
  });
  if (!ok) return [false, 'This QR code was already used. Ask the member to wait for the next code (it changes every 30 seconds).'];
  return [true, ''];
}

/* =====================================================================
 * Front-desk scan: toggles check-in / check-out
 * ===================================================================== */
export function scan_cooldown_seconds() { const v = cfg('scan_cooldown_seconds'); return typeof v === 'number' ? Math.max(0, v) : 15; }
export function scan_duration_text(seconds) {
  const m = Math.floor(Math.max(0, seconds) / 60);
  if (m < 1) return 'under a minute';
  return m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + 'm';
}

export async function process_scan(rawId, checkInOnly = false, via = '', source = '') {
  return with_scan_lock(async () => {
    const r = await process_scan_locked(rawId, checkInOnly, via, source);
    occupancy_sync().catch(() => {});              // the app's live count: updated in the background, the desk does not wait
    return r;
  });
}

async function process_scan_locked(rawId, checkInOnly, via, source, attempt = 0) {
  const liveQr = member_qr_parse(rawId);
  const id = liveQr ? liveQr.id : String(rawId).trim().toUpperCase();
  if (id === '') return [false, 'Enter or scan a member ID.'];
  if (!valid_member_id(id)) return [false, 'That is not a valid FitSync member ID (example: FS-A1B2C3D4).'];
  const now = time();

  // one round trip: the member's profile, their open visits, the gym settings and who is inside, all at the same time
  const pUser = db().runWhereMeta('users', { fieldFilter: { field: { fieldPath: 'memberId' }, op: 'EQUAL', value: { stringValue: id } } }).catch(() => ({}));
  const pOpen = db().runWhere('checkins', { compositeFilter: { op: 'AND', filters: [
    { fieldFilter: { field: { fieldPath: 'mid' }, op: 'EQUAL', value: { stringValue: id } } },
    { fieldFilter: { field: { fieldPath: 'out' }, op: 'EQUAL', value: { integerValue: '0' } } },
  ] } });
  const pSet = settings(), pInside = inside_count_fast();
  pSet.catch(() => {}); pInside.catch(() => {});
  const [urows, openRows] = await Promise.all([pUser, pOpen]);

  let docId = '', udoc = null, ut = null;
  for (const k of Object.keys(urows)) {
    const u = urows[k].f;
    if (isObj(u) && (u.role || 'member') === 'member') { docId = k; udoc = u; ut = urows[k].ut; break; }
  }
  if (!docId) {                                    // older profiles without a memberId field
    const old = (await members())[id];
    if (!old) return [false, 'No member found with ID "' + id + '". Check the ID and scan again.'];
    docId = old.doc; udoc = await db().getReference('users/' + docId).getValue(); ut = null;
  }
  const m = member_from_user(docId, isObj(udoc) ? udoc : {});
  const ref = db().getReference('users/' + docId);
  const name = ((m.fn || '') + ' ' + (m.ln || '')).trim();

  // the live QR is checked here in the browser (signature + 30-second window); "used once" is enforced by the final write
  let claim = 0;
  if (liveQr) {
    const secret = isObj(udoc) ? String(udoc.qrSecret || '') : '';
    if (!/^[0-9a-f]{64}$/.test(secret)) return [false, 'This member has no secure QR set up yet. Ask them to open the QR in the FitSync app once while online.'];
    if ((await member_qr_signature(m.id, liveQr.step, secret)) !== liveQr.sig) return [false, 'This QR code is not valid for ' + m.id + '. Ask the member to open the live QR in the app.'];
    const start = liveQr.step * MEMBER_QR_STEP;
    if (now < start - MEMBER_QR_GRACE || now >= start + MEMBER_QR_STEP + MEMBER_QR_GRACE) {
      return [false, 'This QR code has expired (it is a screenshot or an old code). Ask the member to show the live QR in the app.'];
    }
    if (liveQr.step <= int(udoc.qrLastStep || 0)) return [false, 'This QR code was already used. Ask the member to wait for the next code (it changes every 30 seconds).'];
    claim = liveQr.step;
  } else if (source === 'camera' && member_qr_required(m)) {
    return [false, name + ' must show the live QR in the FitSync app (it changes every 30 seconds). '
      + 'A printed or screenshot member ID is not accepted by the camera. Type the ID only after checking who they are.'];
  }

  const open = {};
  let lastEvent = isObj(udoc) ? int(udoc.lastScan || 0) : 0;
  Object.keys(openRows).forEach((key) => {
    const c = openRows[key];
    if (!isObj(c)) return;
    lastEvent = Math.max(lastEvent, int(c.in));
    open[key] = int(c.in);
  });

  const todayStart = strtotime(today() + ' 00:00:00');
  for (const key of Object.keys(open)) {
    const inn = open[key];
    if (inn < todayStart) {
      await db().getReference('checkins/' + key).update({ out: strtotime(date('Y-m-d', inn) + ' 23:59:59'), auto: true });
      delete open[key];
      audit('checkout.auto', id, 'left open from ' + date('Y-m-d', inn)).catch(() => {});
      if (m.inside && !Object.keys(open).length) { await ref.getChild('inside').set(false); m.inside = false; ut = null; }
    }
  }

  const insideNow = Object.keys(open).length > 0 || !!m.inside;
  const cool = scan_cooldown_seconds();
  if (cool > 0 && lastEvent > 0 && now - lastEvent < cool) {
    audit('scan.duplicate', id, (now - lastEvent) + 's').catch(() => {});
    return [false, name + ' was just ' + (insideNow ? 'checked in' : 'checked out') + ' (' + (now - lastEvent) + 's ago). Scan ignored. If this is not a double scan, try again in a few seconds.'];
  }
  if (checkInOnly && insideNow) return [false, name + ' is already inside. Face check-in only checks in; scan the QR to check out.'];

  // the profile update and the visit are written together in one request; it is refused if the profile changed since
  // it was read (another desk used the same QR a moment ago): then everything is read again
  const write = async (profile, visits) => {
    const fields = Object.assign({}, profile);
    if (claim) fields.qrLastStep = claim;
    const list = [{ path: 'users/' + docId, fields, mask: Object.keys(fields), updateTime: ut || undefined }].concat(visits);
    try { await db().commit(list); return true; } catch (er) {
      if (er && (er.fsStatus === 'FAILED_PRECONDITION' || er.status === 400 || er.status === 409) && attempt < 2) return false;
      throw er;
    }
  };

  if (insideNow) {
    const since = Object.keys(open).length ? Math.min(...Object.values(open)) : 0;
    const visits = Object.keys(open).map((key) => ({ path: 'checkins/' + key, fields: { out: now }, mask: ['out'] }));
    if (!(await write({ inside: false, lastScan: now }, visits))) return process_scan_locked(rawId, checkInOnly, via, source, attempt + 1);
    audit('checkout', id).catch(() => {});
    return [true, name + ' checked out at ' + date('g:i A', now) + (since ? ' (' + scan_duration_text(now - since) + ' inside).' : '.')];
  }

  if ((m.status || 'active') !== 'active') { audit('checkin.denied', id, 'inactive').catch(() => {}); return [false, name + '\'s account is inactive. Ask a manager to reactivate it.']; }
  if (!m.exp) { audit('checkin.denied', id, 'no plan').catch(() => {}); return [false, name + ' has no membership plan yet. Assign a plan under Members first.']; }
  if (days_left(m.exp) < 0) { audit('checkin.denied', id, 'expired').catch(() => {}); return [false, name + '\'s membership expired on ' + fmt_date(m.exp) + '. Ask them to renew first.']; }

  const s = await pSet;
  if (!s.open) return [false, 'The gym is closed. Open it from Overview to check members in.'];
  const inside = await pInside;
  if (inside >= int(s.cap)) return [false, 'The gym is at capacity (' + s.cap + ').'];

  const row = { mid: id, in: now, out: 0, by: actor() };
  if (via !== '') row.via = via;
  if (!(await write({ inside: true, lastScan: now }, [{ path: 'checkins/' + db().newId(), fields: row, mustExist: false }]))) {
    return process_scan_locked(rawId, checkInOnly, via, source, attempt + 1);
  }
  audit(via === 'face' ? 'checkin.face' : 'checkin', id).catch(() => {});
  return [true, name + ' checked in at ' + date('g:i A', now) + '. Membership valid until ' + fmt_date(m.exp) + '.'];
}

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

/* =====================================================================
 * Equipment (shared with the member app)
 * ===================================================================== */
export const EQ_CATS = { cardio: 'Cardio', machine: 'Strength machines', free: 'Free weights' };
export const EQ_STATUS = { available: 'Available', maintenance: 'Under maintenance', repairing: 'Repairing', unavailable: 'Not available' };
export const EQ_TONE = { available: 'ok', maintenance: 'amb', repairing: 'info', unavailable: 'bad' };
function eq_defaults() {
  return [
    ['cardio', 'Elliptical', 1, 'Low-impact full-body cardio.', ['Legs', 'Cardio']],
    ['cardio', 'Stationary bike', 1, 'Seated cycling for warm-ups and endurance.', ['Legs', 'Cardio']],
    ['cardio', 'Twister', 1, 'Standing waist twister for core and mobility.', ['Core']],
    ['machine', 'Leg press', 1, 'Sit back and push the weighted sled away with your feet. Keep your lower back on the pad.', ['Quads', 'Glutes', 'Hamstrings']],
    ['machine', 'Leg extension', 1, 'Straighten your knees against the pad.', ['Quads']],
    ['machine', 'Leg curl', 1, 'Bend your knees against the pad.', ['Hamstrings']],
    ['machine', 'Lat pulldown', 1, 'Pull the bar down to your upper chest.', ['Back', 'Biceps']],
    ['machine', 'Seated row', 1, 'Pull the handle to your waist, squeeze the shoulder blades.', ['Back']],
    ['machine', 'T-bar row', 1, 'Bent-over row on the T-bar.', ['Back']],
    ['machine', 'Seated chest press', 1, 'Push the handles forward from chest height.', ['Chest', 'Triceps']],
    ['machine', 'Shoulder press', 1, 'Seated overhead press machine.', ['Shoulders']],
    ['machine', 'Cable station', 1, 'Triceps push-down and triceps extension.', ['Triceps']],
    ['free', 'Dumbbell rack', 1, 'Side and front raises, shrugs, upright rows, triceps kickbacks.', ['Shoulders', 'Arms']],
    ['free', 'Flat bench', 1, 'Dumbbell bench press.', ['Chest']],
    ['free', 'Incline bench', 1, 'Incline dumbbell press.', ['Upper chest']],
    ['free', 'Decline bench', 1, 'Decline dumbbell press.', ['Lower chest']],
  ];
}
export function eq_normalize(x) {
  const st = String(x.status || 'available');
  return {
    name: String(x.name || ''), cat: EQ_CATS[x.cat || ''] ? String(x.cat) : 'machine', units: Math.max(1, int(x.units || 1)),
    about: String(x.about || ''), muscles: (Array.isArray(x.muscles) ? x.muscles : Object.values(x.muscles || {})).map(String).filter(Boolean),
    ord: int(x.ord ?? 99), status: EQ_STATUS[st] ? st : 'available', backAt: String(x.backAt || ''), notice: String(x.notice || ''),
    updatedAt: int(x.updatedAt || 0), updatedBy: String(x.updatedBy || ''),
    followers: (Array.isArray(x.followers) ? x.followers : Object.values(x.followers || {})).map(String).filter(notif_valid_uid),
  };
}
let EQ = null;
export async function equipment_all(fresh = false) {
  if (EQ && !fresh) return EQ;
  const rows = await fetchPath('equipment');
  if (!Object.keys(rows).length) {
    const defs = eq_defaults();
    for (let i = 0; i < defs.length; i++) {
      const [cat, name, units, about, mus] = defs[i];
      const id = 'eq' + str_pad(i + 1, 3);
      const doc = { name, cat, units, about, muscles: mus, ord: i + 1, status: 'available', backAt: '', notice: '', updatedAt: Date.now(), updatedBy: 'setup' };
      await db().getReference('equipment/' + id).set(doc);
      rows[id] = doc;
    }
  }
  const catOrd = Object.keys(EQ_CATS);
  const list = Object.keys(rows).filter((id) => isObj(rows[id])).map((id) => [id, eq_normalize(rows[id])]);
  const ci = (c) => { const i = catOrd.indexOf(c); return i < 0 ? 9 : i; };
  list.sort((a, b) => (ci(a[1].cat) - ci(b[1].cat)) || (a[1].ord - b[1].ord) || (a[1].name < b[1].name ? -1 : a[1].name > b[1].name ? 1 : 0));
  const out = {};
  list.forEach(([id, v]) => { out[id] = v; });
  EQ = out;
  return out;
}
export function valid_eq_id(id) { return /^[A-Za-z0-9_\-]{1,40}$/.test(id); }
export function eq_back_text(backAt, long = true) {
  if (!backAt) return '';
  const t = strtotime(backAt);
  if (isNaN(t)) return '';
  const hasTime = backAt.length > 10;
  return long ? date('D, M j', t) + (hasTime ? ' · about ' + date('g:i A', t) : '') : date('M j', t) + (hasTime ? ', ' + date('g A', t) : '');
}
export function eq_audience(item, users) {
  const out = {};
  item.followers.forEach((uid) => { if (isObj(users[uid])) out[uid] = users[uid]; });
  Object.keys(users).forEach((uid) => {
    const u = users[uid];
    if (!isObj(u) || (u.role || 'member') !== 'member') return;
    if (isObj(u.notifPrefs) && u.notifPrefs.equipmentAll) out[uid] = u;
  });
  return out;
}
export async function eq_notify(id, item) {
  const users = await fetchPath('users');
  const targets = eq_audience(item, users);
  const name = item.name;
  let title, body;
  if (item.status === 'available') {
    title = name + ' is back';
    body = 'It\'s ready to use again.' + (item.notice !== '' ? ' ' + item.notice : '');
  } else {
    title = name + ': ' + EQ_STATUS[item.status].toLowerCase();
    const when = eq_back_text(item.backAt);
    body = (when !== '' ? 'Expected back ' + when + '. ' : (item.status === 'unavailable' ? 'No return date yet. ' : '')) + item.notice;
  }
  let n = 0;
  for (const uid of Object.keys(targets)) {
    const res = await notify_user(uid, 'equipment', title, body.trim() !== '' ? body.trim() : EQ_STATUS[item.status],
      { target: 'equipment', ref: id, id: 'e-' + id + '-' + item.updatedAt, user: targets[uid] });
    if (res === 'stored') n++;
  }
  if (item.status === 'available' && item.followers.length) await db().getReference('equipment/' + id + '/followers').remove();
  return n;
}

/* =====================================================================
 * Face recognition check-in (templates in faces/{memberId}; matching now happens in this browser)
 * ===================================================================== */
export function face_threshold() { const v = cfg('face_threshold'); return typeof v === 'number' ? Math.max(0.2, Math.min(0.7, v)) : 0.45; }
export function face_margin() { const v = cfg('face_margin'); return typeof v === 'number' ? Math.max(0, Math.min(0.3, v)) : 0.06; }
export function face_enabled() { return cfg('face_enabled') !== false; }
export function face_auto() { return cfg('face_auto') !== false; }
export function face_need_consent() { return cfg('face_require_consent') !== false; }
export function face_photo_fields() {
  const f = cfg('face_photo_fields');
  if (Array.isArray(f) && f.length) return f.map(String);
  return ['photoUrl', 'photoURL', 'profilePhotoUrl', 'profilePictureUrl', 'profilePicture', 'profilePic', 'profileImage', 'profileImageUrl', 'avatarUrl', 'avatar', 'imageUrl', 'image', 'photo'];
}
export function face_photo_from_user(u) {
  for (const k of face_photo_fields()) if (u && u[k] && typeof u[k] === 'string') return u[k].trim();
  return '';
}
/** A picture value the browser can show: data URL / https link as is, plain base64 turned into a JPEG data URL. */
export function face_photo_src(value) {
  if (!value) return '';
  if (/^data:image\//i.test(value) || /^https:\/\//i.test(value)) return value;
  if (/^[A-Za-z0-9+/=\s]{200,}$/.test(value)) return 'data:image/jpeg;base64,' + value.replace(/\s+/g, '');
  return '';
}
export async function face_photo_value(mid) {
  const m = (await members())[mid];
  if (!m) return '';
  const u = await db().getReference('users/' + m.doc).getValue();
  return isObj(u) ? face_photo_from_user(u) : '';
}
export async function face_photo_hash(value) {
  return value === '' ? '' : (await sha256hex(value.replace(/[?&]token=[^&]*/g, ''))).slice(0, 16);
}
export async function faces_all() {
  const out = {};
  const rows = await fetchPath('faces');
  Object.keys(rows).forEach((id) => { if (isObj(rows[id]) && valid_member_id(id)) out[id] = rows[id]; });
  return out;
}
export function face_vector_ok(d) {
  if (!Array.isArray(d) || d.length !== 128) return false;
  let sum = 0;
  for (const x of d) { if (typeof x !== 'number' || !isFinite(x) || Math.abs(x) > 2) return false; sum += x * x; }
  return sum > 0.01;
}
export function face_app_consent(u) {
  if (!isObj(u) || !('faceConsent' in u) || u.faceConsent === null) return null;
  return !!u.faceConsent;
}
export function face_has_consent(faceDoc, userDoc) {
  const app = face_app_consent(userDoc);
  if (app !== null) return app;
  return isObj(faceDoc) && !!faceDoc.consent;
}
let TPL = null;
/** Valid templates only, memberId => [128 numbers]. Kept for 2 minutes so each camera frame does not hit the database. */
export async function face_templates(fresh = false) {
  if (TPL && !fresh && Date.now() - TPL.t < 600000) return TPL.v;           // 10 minutes: faces rarely change during a shift
  const out = {};
  const users = await fetchPath('users');
  const docOf = {};
  Object.values(await members()).forEach((m) => { docOf[m.id] = m.doc; });
  const faces = await faces_all();
  Object.keys(faces).forEach((id) => {
    const f = faces[id], d = f.d;
    const u = docOf[id] && isObj(users[docOf[id]]) ? users[docOf[id]] : {};
    if (face_vector_ok(d) && (!face_need_consent() || face_has_consent(f, u))) out[id] = d.map(Number);
  });
  TPL = { t: Date.now(), v: out };
  return out;
}
export function faces_cache_clear() { TPL = null; }
export async function face_enforce_consent(mid, pre = null) {
  if (!face_need_consent()) return true;
  let faceDoc, userDoc;
  if (pre) { faceDoc = pre.faceDoc; userDoc = pre.userDoc; } else {
    faceDoc = await db().getReference('faces/' + mid).getValue();
    const m = await member_by_id(mid);
    userDoc = m ? await db().getReference('users/' + m.doc).getValue() : null;
  }
  faceDoc = isObj(faceDoc) ? faceDoc : {};
  userDoc = isObj(userDoc) ? userDoc : {};
  if (face_has_consent(faceDoc, userDoc)) return true;
  if (face_app_consent(userDoc) === false && faceDoc.d) {
    await db().getReference('faces/' + mid).getChild('d').remove();
    faces_cache_clear();
    await audit('face.consent.app_off', mid, 'member turned face check-in off in the app; template deleted');
  }
  return false;
}
export function face_best_match(probe, templates) {
  let best = { id: '', d: 9 }, second = 9;
  Object.keys(templates).forEach((id) => {
    const t = templates[id];
    let s = 0;
    for (let i = 0; i < 128; i++) { const x = probe[i] - t[i]; s += x * x; }
    const dist = Math.sqrt(s);
    if (dist < best.d) { second = best.d; best = { id, d: dist }; } else if (dist < second) second = dist;
  });
  return [best.id, best.d, second];
}
export async function face_identify(probe) {
  const t = await face_templates();
  if (!Object.keys(t).length) return ['', 0, 'No faces are enrolled yet.'];
  const [id, d, second] = face_best_match(probe, t);
  if (id === '' || d > face_threshold()) return ['', d, 'Face not recognised.'];
  if (Object.keys(t).length > 1 && second - d < face_margin()) return ['', d, 'Not sure which member this is. Please scan the QR code.'];
  return [id, d, ''];
}
export async function face_state(faceDoc, photoValue) {
  if (photoValue === '') return 'nophoto';
  if (!isObj(faceDoc) || !face_vector_ok(faceDoc.d)) return 'none';
  return String(faceDoc.src || '') === await face_photo_hash(photoValue) ? 'ok' : 'stale';
}

export { CONFIG, cfg, randHex };
