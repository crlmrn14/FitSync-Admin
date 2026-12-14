import { actor } from '../../app/session.js';
import { scan_duration_text } from '../attendance/checkins.js';
import { occupancy_sync } from '../attendance/occupancy.js';
import { new_pass_code } from '../attendance/pass-codes.js';
import { with_scan_lock } from '../attendance/scan-lock.js';
import { payment_record } from '../billing/payments.js';
import { wrate } from '../billing/rates.js';
import { gym_is_open, settings } from '../gym.js';
import { members } from '../members.js';
import { walkin_live_count, walkin_next_id, walkin_session_seconds, walkins_all } from './sessions.js';
import { db } from '../../fs.js';
import { date, int, pick, str_pad, time } from '../../util.js';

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
