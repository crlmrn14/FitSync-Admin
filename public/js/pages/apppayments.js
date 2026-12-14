// App payments: confirm / reject membership payments made in the app (was apppayments.php)
import { e, date, clean_text, peso } from '../util.js';
import { fetchPath } from '../fs.js';
import { redirect } from '../app/page-response.js';
import { flash } from '../app/session.js';
import { valid_pass_code } from '../features/attendance/pass-codes.js';
import {
  app_payment_confirm, app_payment_reject, app_request_parse, app_is_payment, app_pay_rate,
} from '../features/billing/requests.js';
import { gym_rates } from '../features/billing/rates.js';
import { members } from '../features/members.js';

const FILTERS = ['pending', 'paid', 'rejected', 'all'];
const back = (f) => 'apppayments.html?f=' + encodeURIComponent(f);

export async function handle(ctx) {
  if (ctx.method === 'POST') {
    const P = ctx.POST;
    const act = String(P.action || ''), code = String(P.code || '').trim().toUpperCase();
    let pf = String(P.f || 'pending');
    if (!FILTERS.includes(pf)) pf = 'pending';
    if (!valid_pass_code(code, 'FSR')) { flash('That payment code is not valid.', 'err'); redirect(back(pf)); }
    if (act === 'confirm') {
      const res = await app_payment_confirm(code);
      flash(res.message, res.ok ? 'ok' : 'err');
      redirect(back(pf));
    }
    if (act === 'reject') {
      const reason = clean_text(P.reason || '', 120);
      if (reason === '') { flash('Give a reason for rejecting.', 'err'); redirect('apppayments.html?rj=' + encodeURIComponent(code) + '&f=' + encodeURIComponent(pf)); }
      const res = await app_payment_reject(code, reason);
      flash(res.message, res.ok ? 'ok' : 'err');
      redirect(back(pf));
    }
    redirect(back(pf));
  }

  let f = String(ctx.GET.f || 'pending');
  if (!FILTERS.includes(f)) f = 'pending';
  const gym = await gym_rates();
  const byDoc = {};
  Object.values(await members()).forEach((mm) => { byDoc[mm.doc] = mm; });
  const raw = await fetchPath('requests');
  let all = [];
  Object.keys(raw).forEach((rcode) => {
    if (!raw[rcode] || typeof raw[rcode] !== 'object' || !valid_pass_code(rcode, 'FSR')) return;
    const q = app_request_parse(rcode, raw[rcode]);
    if (app_is_payment(q)) all.push(q);
  });
  all.sort((a, b) => (b.created - a.created) || (b.code < a.code ? -1 : b.code > a.code ? 1 : 0));
  const count = { pending: 0, paid: 0, rejected: 0, all: all.length };
  const list = [];
  all.forEach((q) => {
    const key = q.status === 'paid' ? 'paid' : (q.status === 'cancelled' ? 'rejected' : 'pending');
    count[key]++;
    if (f === 'all' || f === key) list.push(q);
  });
  const byCode = {};
  all.forEach((q) => { byCode[q.code] = q; });
  let rj = String(ctx.GET.rj || '').trim().toUpperCase();
  if (rj !== '' && !(byCode[rj] && byCode[rj].status === 'pending')) rj = '';
  const chip = (key, label) => '<a class="' + (f === key ? 'chip on' : 'chip') + '" href="apppayments.html?f=' + key + '">' + e(label) + ' (' + count[key] + ')</a>';

  let h = '<div class="top"><div><h1>App <em>payments</em></h1><p class="sub">Membership payments made in the app (GCash / Maya). Confirm or reject each one here. The amount always comes from the Rates page.</p></div></div>'
    + '<div class="chips">' + chip('pending', 'Pending') + chip('paid', 'Paid') + chip('rejected', 'Rejected') + chip('all', 'All') + '</div>'
    + '<div class="card tw"><table><thead><tr><th>Request</th><th>Member</th><th>Plan</th><th>Amount</th><th>Paid through</th><th>Status</th><th></th></tr></thead><tbody>';
  if (!list.length) h += '<tr><td colspan="7" class="m">No app payments here.</td></tr>';
  list.forEach((q) => {
    const m = byDoc[q.uid] || null;
    const rate = app_pay_rate(q, gym);
    const price = rate ? rate.price : null;
    const name = m ? ((m.fn || '') + ' ' + (m.ln || '')).trim() : '';
    const warn = [];
    if (q.status === 'pending') {
      if (!m) warn.push('Member account not found.');
      else if ((m.status || 'active') !== 'active') warn.push('Member account is inactive.');
      if (!rate) warn.push('Plan "' + (q.plan !== '' ? q.plan : 'none') + '" is not a Gym rate.');
      else if (q.amountShown > 0 && q.amountShown !== price) warn.push('The app showed ' + peso(q.amountShown) + ', the Rates price is now ' + peso(price) + '.');
    }
    h += '<tr><td><b class="mono">' + e(q.code) + '</b><div class="m">' + (q.created > 0 ? e(date('M j · g:i A', q.created)) : '—') + '</div></td>'
      + '<td>' + (m ? '<b>' + e(name !== '' ? name : 'Member') + '</b><div class="m mono">' + e(m.id) + '</div>' : '<b>Unknown member</b><div class="m mono">' + e(q.uid) + '</div>') + '</td>'
      + '<td>' + e(rate ? rate.name : q.plan) + '</td><td><b>' + (price !== null ? peso(price) : '—') + '</b></td>'
      + '<td>' + e(q.channel !== '' ? q.channel : '—') + (q.mock === 1 ? ' <span class="pill gr">TEST</span>' : '') + '<div class="m mono">' + e(q.ref) + '</div></td><td>';
    if (q.status === 'paid') h += '<span class="pill ok">Paid</span>';
    else if (q.status === 'cancelled') h += '<span class="pill bad">Rejected</span>' + (q.cancelReason !== '' ? '<div class="m">' + e(q.cancelReason) + '</div>' : '');
    else h += '<span class="pill">Pending</span>';
    warn.forEach((w) => { h += '<div class="msg bad" style="font-size:12.5px">' + e(w) + '</div>'; });
    h += '</td><td style="text-align:right;white-space:nowrap">';
    if (q.status === 'pending') {
      h += '<form method="post" class="inline" data-ask="Confirm ' + e(price !== null ? peso(price) : 'this payment') + ' from ' + e(name !== '' ? name : 'this member') + '? The membership starts now."><input type="hidden" name="action" value="confirm"><input type="hidden" name="code" value="' + e(q.code) + '"><input type="hidden" name="f" value="' + e(f) + '"><button class="btn sm">Confirm</button></form> '
        + '<a class="btn gh sm" href="apppayments.html?rj=' + encodeURIComponent(q.code) + '&f=' + e(f) + '">Reject</a>';
    } else if (q.status === 'paid' && q.paymentId !== '') {
      h += '<a class="btn gh sm" href="payments.html?rc=' + encodeURIComponent(q.paymentId) + '&f=all">Receipt</a>';
    }
    h += '</td></tr>';
  });
  h += '</tbody></table></div>';
  if (rj !== '') {
    const q = byCode[rj], m = byDoc[q.uid] || null;
    h += '<div class="dim" id="dim"><div class="modal v4" style="text-align:left"><div class="lab">' + e(q.code) + '</div><div class="t" style="font-size:26px">Reject payment</div>'
      + '<p class="m">' + e(m ? ((m.fn || '') + ' ' + (m.ln || '')).trim() : 'Unknown member') + ' · ' + e(q.plan) + ' · ' + e(q.channel) + ' ' + e(q.ref) + '. No payment is recorded and the member is told why. They can try again in the app.</p>'
      + '<form method="post"><input type="hidden" name="action" value="reject"><input type="hidden" name="code" value="' + e(q.code) + '"><input type="hidden" name="f" value="' + e(f) + '">'
      + '<label for="rj_reason">Reason</label><input id="rj_reason" name="reason" maxlength="120" required autofocus>'
      + '<div class="two" style="margin-top:14px"><a class="btn gh" href="' + e(back(f)) + '">Cancel</a><button class="btn red" style="margin:0">Reject it</button></div></form></div></div>';
  }
  return { title: 'App payments', active: 'apppay', html: h, home: back(f) };
}

export function after(ctx) {
  const dim = document.getElementById('dim');
  if (!dim) return;
  const home = back(String(ctx.GET.f || 'pending'));
  dim.addEventListener('click', (ev) => { if (ev.target === dim) location.href = home; });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') location.href = home; });
}
