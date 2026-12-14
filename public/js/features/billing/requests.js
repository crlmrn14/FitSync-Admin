import { valid_pass_code } from '../attendance/pass-codes.js';
import { with_scan_lock } from '../attendance/scan-lock.js';
import { actor_label, pay_channels, payment_record, payments_all } from './payments.js';
import { gym_rates } from './rates.js';
import { member_plan_set, members } from '../members.js';
import { notify_member } from '../notices.js';
import { audit } from '../reports/audit.js';
import { db } from '../../fs.js';
import { addDays, clean_text, fmt_date, int, isObj, peso, pick, time, today } from '../../util.js';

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
