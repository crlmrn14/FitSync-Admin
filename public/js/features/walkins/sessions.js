import { cfg } from '../../config.js';
import { gym_close_ts } from '../gym.js';
import { audit } from '../reports/audit.js';
import { db, fetchPath } from '../../fs.js';
import { date, int, isObj, pick, str_pad, time, today } from '../../util.js';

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

export function walkin_stop_at_closing() { return !!cfg('walkin_stop_at_closing'); }
export async function walkin_session_seconds(full, now) {
  full = Math.max(60, full);
  if (!walkin_stop_at_closing()) return full;
  const close = await gym_close_ts(date('Y-m-d', now));
  if (close > 0 && close - now < full) return Math.max(0, close - now);
  return full;
}

export function resetWalkins() { WALK = null; }
