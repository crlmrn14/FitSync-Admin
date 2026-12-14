// App receipt (FSR-...) paid at the desk (was requests.php)
import { db } from '../fs.js';
import { e, time, today, addDays, peso, fmt_date, pick } from '../util.js';
import { redirect } from '../app/page-response.js';
import { flash } from '../app/session.js';
import { request_load, request_member, request_rate } from '../features/billing/requests.js';
import { payment_from_post, payment_record } from '../features/billing/payments.js';
import { with_scan_lock } from '../features/attendance/scan-lock.js';
import { member_plan_set } from '../features/members.js';
import { notify_member } from '../features/notices.js';
import { member_try_checkin } from '../features/attendance/checkins.js';
import { payment_fields_html, payment_fields_js } from '../features/billing/payment-ui.js';

export async function handle(ctx) {
  const code = String(ctx.GET.code || ctx.POST.code || '').trim().toUpperCase();
  const q = await request_load(code);
  if (!q) { flash('That app receipt was not found. Ask the member to open it again in the app.', 'err'); redirect('checkins.html'); }
  const m = await request_member(q);
  const rate = await request_rate(q);
  const now = time();
  let problem = '';
  if (q.status === 'paid') problem = 'This receipt was already paid.';
  else if (q.status === 'cancelled') problem = 'This receipt was cancelled.';
  else if (q.created > 0 && now - q.created > 86400) problem = 'This receipt is more than a day old. Ask the member to create a new one in the app.';
  else if (!m) problem = 'No member account matches this receipt.';
  else if ((m.status || 'active') !== 'active') problem = 'This member\'s account is inactive. Reactivate it under Members first.';
  else if (!rate) problem = 'The plan on this receipt (' + (q.plan !== '' ? q.plan : 'none') + ') is not on the Rates page.';

  const amount = rate ? rate.price : 0;
  const prevExp = m && m.exp ? String(m.exp) : today();
  let newExp = '';
  if (rate) newExp = addDays(prevExp > today() ? prevExp : today(), rate.days);

  if (ctx.method === 'POST') {
    const act = String(ctx.POST.action || 'pay');
    if (act === 'cancel') {
      if (q.status === 'pending') {
        await db().getReference('requests/' + code).update({ status: 'cancelled', cancelledAt: now * 1000 });
        flash('Receipt cancelled.');
      }
      redirect('checkins.html');
    }
    if (problem !== '') { flash(problem, 'err'); redirect('requests.html?code=' + encodeURIComponent(code)); }
    const [pay, err] = await payment_from_post(ctx.POST, amount);
    if (pay === null) { flash(err, 'err'); redirect('requests.html?code=' + encodeURIComponent(code)); }

    const [payId, lockErr] = await with_scan_lock(async () => {
      const won = await db().transact(async (read) => {
        const cur = await read('requests/' + code);
        if (!cur || String(cur.status || 'pending') !== 'pending') return { result: false, writes: [] };
        return { result: true, writes: [{ path: 'requests/' + code, fields: { status: 'paid', paidAt: now * 1000, amount, newExp, checkedIn: false }, mask: ['status', 'paidAt', 'amount', 'newExp', 'checkedIn'] }] };
      });
      if (!won) return ['', 'This receipt was already paid or cancelled.'];
      const id = await payment_record(Object.assign({}, pay, { item: rate.name, cat: 'Gym', rate_id: String(rate.id), amount, mid: m.id,
        payer: ((m.fn || '') + ' ' + (m.ln || '')).trim(), prev_exp: prevExp, new_exp: newExp, prev_type: String(pick(m, 'type', '')) }));
      await db().getReference('requests/' + code).update({ paymentId: id });
      return [id, ''];
    });
    if (payId === '') { flash(lockErr, 'err'); redirect('checkins.html'); }

    let extra = '', failed = false;
    try {
      await member_plan_set(m.id, rate.name, newExp);
      await notify_member(m.id, 'Payment confirmed', 'We received ' + peso(amount) + ' for ' + rate.name + '. Your membership is active until ' + fmt_date(newExp) + '.', 'account', 'home', code);
      const [cok, cmsg] = await member_try_checkin(m.id);
      if (cok) {
        await db().getReference('requests/' + code + '/checkedIn').set(true);
        extra = cmsg.indexOf('already inside') >= 0 ? ' Already inside.' : ' Checked in.';
      } else { failed = true; extra = ' Not checked in: ' + cmsg; }
    } catch (er) {
      failed = true; extra = ' The payment is saved, but updating the member failed: ' + er.message;
    }
    flash('Paid ' + peso(amount) + ' · membership active until ' + fmt_date(newExp) + '.' + extra, failed ? 'err' : 'ok');
    redirect('payments.html?rc=' + encodeURIComponent(payId) + '&f=all');
  }

  const name = m ? ((m.fn || '') + ' ' + (m.ln || '')).trim() : 'Unknown member';
  let h = '<div class="top"><div><h1>App <em>receipt</em></h1><p class="sub">A member asked to pay in the app. Collect the payment here and they are checked in.</p></div>'
    + '<a class="btn gh" href="checkins.html">Back to check-ins</a></div>'
    + '<div class="dim" id="dim"><div class="modal v4" style="width:min(460px,100%);text-align:left"><div class="lab">Unpaid receipt · ' + e(code) + '</div>'
    + '<div class="t" style="font-size:30px">' + e(name) + '</div><p class="m mono">' + e(m ? m.id : '') + '</p>';
  if (problem !== '') {
    h += '<p class="msg bad">' + e(problem) + '</p><a class="btn w" href="checkins.html">Back to check-ins</a>';
  } else {
    h += '<div class="kv"><div class="m">Plan</div><b>' + e(rate.name) + '</b> · ' + e(rate.desc) + '</div>'
      + '<div class="kv"><div class="m">Amount due</div><b style="font-size:22px">' + peso(amount) + '</b></div>'
      + '<div class="kv"><div class="m">Membership until</div>' + (m.exp ? e(fmt_date(m.exp)) + ' → ' : 'No plan yet → ') + '<b>' + e(fmt_date(newExp)) + '</b></div>'
      + '<form method="post" autocomplete="off"><input type="hidden" name="action" value="pay"><input type="hidden" name="code" value="' + e(code) + '">'
      + payment_fields_html(amount) + '<button class="btn w" style="margin-top:14px">Collect ' + peso(amount) + ' &amp; check in</button></form>'
      + '<form method="post" class="inline" data-ask="Cancel this receipt? The member will need to create a new one."><input type="hidden" name="action" value="cancel"><input type="hidden" name="code" value="' + e(code) + '">'
      + '<button class="btn gh w" style="margin-top:8px;color:var(--bad)">Cancel receipt</button></form>'
      + '<a class="btn gh w" href="checkins.html" style="margin-top:8px">Close</a>';
  }
  h += '</div></div>';
  return { title: 'App receipt', active: 'checkins', html: h };
}

export function after() { payment_fields_js(); }
