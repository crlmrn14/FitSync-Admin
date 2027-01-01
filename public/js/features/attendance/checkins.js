import { actor, sget, sset } from '../../app/session.js';
import { cfg } from '../../config.js';
import {
  MEMBER_QR_GRACE, MEMBER_QR_STEP, member_qr_parse, member_qr_required, member_qr_signature,
} from './member-qr.js';
import { inside_count_fast, occupancy_sync } from './occupancy.js';
import { with_scan_lock } from './scan-lock.js';
import { gym_close_ts, settings } from '../gym.js';
import { member_doc, member_from_user, members } from '../members.js';
import { audit } from '../reports/audit.js';
import { db } from '../../fs.js';
import { date, days_left, fmt_date, int, isObj, strtotime, time, today, valid_member_id } from '../../util.js';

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

export async function member_try_checkin(mid) {
  const m = await member_doc(mid);
  if (!m) return [false, 'Member not found.'];
  if (m.inside) return [true, ((m.fn || '') + ' ' + (m.ln || '')).trim() + ' is already inside.'];
  return process_scan(mid);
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

  if ((m.status || 'active') !== 'active') { audit('checkin.denied', id, 'inactive').catch(() => {}); return [false, name + '\'s account is inactive. Ask the owner to reactivate it.']; }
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
