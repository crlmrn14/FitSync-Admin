import { me } from '../../app/session.js';
import { audit, record_change } from '../reports/audit.js';
import { db, fetchPath } from '../../fs.js';
import { clean_text, int, isObj, peso, pick, str_pad, time } from '../../util.js';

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
/** App test payments: the mark, or a MOCK- reference (the app sends those without the mark). They are not income. */
export function is_test_payment(p) { return !!p.mock || /^MOCK-/i.test(String(p.ref || '')); }
/** The front desk asked the owner to void this payment, and the owner has not answered yet. */
export function void_requested(p) { return p.status === 'paid' && int(p.void_req_at) > 0; }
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

export function pay_channels() { return ['GCash', 'Maya', 'Bank transfer', 'Card']; }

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
