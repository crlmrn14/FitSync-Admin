// Payments (was payments.php)
import { db } from '../fs.js';
import { e, date, time, today, addDays, clean_text, peso, fmt_date, pick } from '../util.js';
import { redirect } from '../app/page-response.js';
import { flash, is_admin, require_admin, actor, sset } from '../app/session.js';
import { rates_all } from '../features/billing/rates.js';
import { members, member_doc, member_plan_set } from '../features/members.js';
import { payments_all, valid_payment_id, payment_record, payment_from_post, void_requested } from '../features/billing/payments.js';
import { notify_member } from '../features/notices.js';
import { member_try_checkin } from '../features/attendance/checkins.js';
import { track, audit } from '../features/reports/audit.js';
import { walkin_void_passes } from '../features/walkins/passes.js';
import { payment_receipt_html, payment_fields_html, payment_fields_js } from '../features/billing/payment-ui.js';

/** What the front desk asked the owner to void, oldest first. Shown to the owner above everything else. */
function void_requests_html(all, f) {
  const list = Object.values(all).filter(void_requested).sort((a, b) => a.void_req_at - b.void_req_at);
  if (!list.length) return '';
  let h = '<section class="card c3 warnb vreq" aria-label="Void requests"><h2 class="h2">Void requests · ' + list.length + '</h2><div class="vreq-l">';
  list.forEach((p) => {
    h += '<div class="rp-rv-item"><div class="hd"><b>' + e(p.no) + ' · ' + peso(p.amount) + ' · ' + e(p.payer) + '</b><span>' + e(date('M j, g:i A', p.void_req_at)) + '</span></div>'
      + '<div>“' + e(String(p.void_req_reason || '')) + '”</div><div class="m">' + e(p.cat) + ' · ' + e(p.item) + ' · asked by ' + e(String(p.void_req_by || '')) + '</div>'
      + '<div class="hacts"><a class="btn red sm" href="payments.html?v=' + encodeURIComponent(p.id) + '&f=' + e(f) + '">Void</a>'
      + '<form method="post" class="inline" data-ask="Dismiss this request? ' + e(p.no) + ' stays paid." data-yes="Yes, dismiss"><input type="hidden" name="action" value="dismiss_void"><input type="hidden" name="id" value="' + e(p.id) + '"><button class="btn gh sm">Dismiss</button></form></div></div>';
  });
  return h + '</div></section>';
}

export async function handle(ctx) {
  if (ctx.method === 'POST') {
    const P = ctx.POST;
    const act = String(P.action || '');
    const pid = String(P.id || '').trim();

    if (act === 'collect') {
      const rates = await rates_all();
      const rid = String(P.rate || '').trim();
      const mid = String(P.mid || '').trim().toUpperCase();
      const back = 'payments.html?new=1&rate=' + encodeURIComponent(rid) + '&mid=' + encodeURIComponent(mid);
      if (!rates[rid] || rates[rid].cat === 'Walk-in') { flash('Choose what the customer is paying for.', 'err'); redirect(back); }
      const rate = rates[rid];
      const amount = rate.price;
      const [pay, payErr] = await payment_from_post(P, amount);
      if (pay === null) { flash(payErr, 'err'); redirect(back); }
      let member = null;
      if (mid !== '') {
        const all = await members();
        if (!all[mid]) { flash('Member not found.', 'err'); redirect(back); }
        member = all[mid];
      }
      let payer = clean_text(P.payer || '', 60);
      if (member) payer = (String(pick(member, 'fn', '')) + ' ' + String(pick(member, 'ln', ''))).trim();
      if (payer === '') payer = 'Walk-up customer';
      const d = Object.assign({ item: rate.name, cat: rate.cat, rate_id: rid, amount, mid, payer }, pay);
      let renew = 0, newExp = '';
      if (member && rate.cat === 'Gym') {
        renew = 1;
        const prevExp = String(pick(member, 'exp', today()));
        const base = prevExp > today() ? prevExp : today();
        newExp = addDays(base, rate.days);
        d.prev_exp = prevExp; d.new_exp = newExp; d.prev_type = String(pick(member, 'type', ''));
      }
      const newId = await payment_record(d);
      if (renew === 1) {
        await member_plan_set(mid, rate.name, newExp);
        await notify_member(mid, 'Payment received', 'We received ' + peso(amount) + ' for ' + rate.name + '. Your membership is active until ' + fmt_date(newExp) + '.');
        let inMsg = '';
        if (P.checkin) {
          const [cok, cmsg] = await member_try_checkin(mid);
          inMsg = cok ? ' ' + cmsg : ' Not checked in: ' + cmsg;
        }
        sset('attn', null);
        flash('Payment recorded — membership renewed to ' + fmt_date(newExp) + '.' + inMsg);
      } else {
        flash('Payment recorded');
      }
      redirect('payments.html?rc=' + encodeURIComponent(newId) + '&f=all');
    }

    if (act === 'edit') {
      const cur = valid_payment_id(pid) ? await db().getReference('payments/' + pid).getValue() : null;
      if (cur === null) { flash('Payment not found.', 'err'); redirect('payments.html?f=all'); }
      const pno = String(cur.no || pid);
      await track('payments/' + pid, 'Payment ' + pno, () => db().getReference('payments/' + pid).update({
        payer: clean_text(P.payer || '', 60), note: clean_text(P.note || '', 120),
      }));
      await audit('payment.edit', pno);
      flash('Payment updated');
      redirect('payments.html?f=all');
    }

    if (act === 'void') {
      require_admin();
      const all = await payments_all();
      const reason = clean_text(P.reason || '', 120);
      if (!valid_payment_id(pid) || !all[pid] || all[pid].status !== 'paid') { flash('That payment cannot be voided.', 'err'); redirect('payments.html?f=all'); }
      if (reason === '') { flash('Give a reason for voiding.', 'err'); redirect('payments.html?v=' + encodeURIComponent(pid) + '&f=all'); }
      const p = all[pid];
      await track('payments/' + pid, 'Payment ' + p.no, () => db().getReference('payments/' + pid).update({
        status: 'void', void_at: time(), void_by: actor(), void_reason: reason,
      }), reason);
      const voidRef = 'payments/' + pid;
      let undone = 0;
      if (p.mid !== '' && String(pick(p, 'new_exp', '')) !== '') {
        const m = await member_doc(p.mid);
        if (m && String(pick(m, 'exp', '')) === String(p.new_exp)) {
          await member_plan_set(p.mid, String(p.prev_type || ''), String(p.prev_exp || ''));
          undone = 1;
        }
      }
      const cancelled = await walkin_void_passes(pid);
      await audit('payment.void', p.no, reason, voidRef);
      if (undone === 1) flash(p.no + ' voided — membership put back to ' + fmt_date(String(p.prev_exp)));
      else flash(p.no + ' voided' + (cancelled > 0 ? ' — ' + cancelled + ' unused walk-in pass(es) cancelled' : ''));
      redirect('payments.html?f=all');
    }

    if (act === 'ask_void') {
      const all = await payments_all();
      const reason = clean_text(P.reason || '', 120);
      if (!valid_payment_id(pid) || !all[pid] || all[pid].status !== 'paid') { flash('That payment cannot be voided.', 'err'); redirect('payments.html?f=all'); }
      if (void_requested(all[pid])) { flash('The owner was already asked to void ' + all[pid].no + '.', 'err'); redirect('payments.html?f=all'); }
      if (reason === '') { flash('Give a reason for voiding.', 'err'); redirect('payments.html?q=' + encodeURIComponent(pid) + '&f=all'); }
      await track('payments/' + pid, 'Payment ' + all[pid].no, () => db().getReference('payments/' + pid).update({
        void_req_by: actor(), void_req_at: time(), void_req_reason: reason,
      }), reason);
      await audit('payment.void_request', all[pid].no, reason);
      flash('The owner was asked to void ' + all[pid].no + '. It counts as paid until the owner voids it.');
      redirect('payments.html?f=all');
    }

    if (act === 'dismiss_void') {
      require_admin();
      const all = await payments_all();
      if (!valid_payment_id(pid) || !all[pid] || !void_requested(all[pid])) { flash('That request was already answered.', 'err'); redirect('payments.html'); }
      await track('payments/' + pid, 'Payment ' + all[pid].no, () => db().getReference('payments/' + pid).update({
        void_req_by: '', void_req_at: 0, void_req_reason: '',
      }), 'Void request dismissed');
      await audit('payment.void_dismiss', all[pid].no, String(all[pid].void_req_reason || ''));
      flash('Request dismissed. ' + all[pid].no + ' stays paid.');
      redirect('payments.html');
    }

    if (act === 'delete') {
      require_admin();
      const all = await payments_all();
      if (!valid_payment_id(pid) || !all[pid] || all[pid].status !== 'void') { flash('Only voided payments can be deleted.', 'err'); redirect('payments.html?f=all'); }
      await track('payments/' + pid, 'Payment ' + all[pid].no, () => db().getReference('payments/' + pid).remove());
      await audit('payment.delete', all[pid].no);
      flash(all[pid].no + ' deleted');
      redirect('payments.html?f=void');
    }
    redirect('payments.html');
  }

  const all = await payments_all();
  let f = String(ctx.GET.f || 'today');
  if (!['today', 'month', 'all', 'void'].includes(f)) f = 'today';
  const todayStr = today(), monthStr = date('Y-m');
  let sumToday = 0, cntToday = 0, sumMonth = 0, cntVoid = 0;
  const list = [];
  Object.values(all).forEach((p) => {
    const day = date('Y-m-d', p.at);
    if (p.status === 'paid') {
      if (day === todayStr) { sumToday += p.amount; cntToday++; }
      if (day.slice(0, 7) === monthStr) sumMonth += p.amount;
    } else cntVoid++;
    if (f === 'all' || (f === 'today' && day === todayStr) || (f === 'month' && day.slice(0, 7) === monthStr) || (f === 'void' && p.status === 'void')) list.push(p);
  });
  const pickId = (key) => { const v = String(ctx.GET[key] || '').trim(); return valid_payment_id(v) && all[v] ? v : ''; };
  const rc = pickId('rc'), ed = pickId('e'), vd = pickId('v'), aq = pickId('q');
  const showNew = String(ctx.GET.new || '') === '1' && rc === '' && ed === '' && vd === '' && aq === '';
  const rates = await rates_all();
  const mem = await members();
  const preRate = String(ctx.GET.rate || ''), preMid = String(ctx.GET.mid || '').trim().toUpperCase();
  const chip = (key, label) => '<a class="' + (f === key ? 'chip on' : 'chip') + '" href="payments.html?f=' + key + '">' + label + '</a>';

  let h = '<div class="top"><div><h1>Pay<em>ments</em></h1><p class="sub">Cash and online payments received at the front desk. Amounts come from the Rates page.</p></div>'
    + '<a class="btn" href="payments.html?new=1">+ New payment</a></div>' + (is_admin() ? void_requests_html(all, f) : '')
    + '<div class="g g4"><div class="card stat hot"><div class="lab">Collected today</div><div class="big">' + peso(sumToday) + '</div></div>'
    + '<div class="card stat"><div class="lab">Payments today</div><div class="big">' + cntToday + '</div></div>'
    + '<div class="card stat"><div class="lab">Collected this month</div><div class="big">' + peso(sumMonth) + '</div></div>'
    + '<div class="card stat warn"><div class="lab">Voided</div><div class="big">' + cntVoid + '</div></div></div>'
    + '<div class="chips">' + chip('today', 'Today') + chip('month', 'This month') + chip('all', 'All') + chip('void', 'Voided') + '</div>'
    + '<div class="card tw"><table><thead><tr><th>Receipt</th><th>Paid by</th><th>For</th><th>Amount</th><th>Status</th><th></th></tr></thead><tbody>';
  if (!list.length) h += '<tr><td colspan="6" class="m">No payments here yet.</td></tr>';
  list.forEach((p) => {
    h += '<tr><td><b class="mono">' + e(p.no) + '</b><div class="m">' + e(date('M j · g:i A', p.at)) + '</div></td>'
      + '<td><b>' + e(p.payer) + '</b><div class="m mono">' + e(p.mid !== '' ? p.mid : p.wid) + '</div></td>'
      + '<td>' + e(p.cat) + ' · ' + e(p.item) + '</td>'
      + '<td><b>' + peso(p.amount) + '</b><div class="m">' + (p.method === 'Online' ? 'Online' + (p.channel !== '' ? ' · ' + e(p.channel) : '') : 'Cash') + (p.mock === 1 ? ' <span class="pill gr">TEST</span>' : '') + '</div></td>'
      + '<td>' + (p.status === 'void' ? '<span class="pill gr">Void</span>' : '<span class="pill ok">Paid</span>') + (void_requested(p) ? ' <span class="pill" title="' + e(String(p.void_req_reason || '')) + '">Void requested</span>' : '') + '</td>'
      + '<td style="text-align:right;white-space:nowrap">'
      + '<a class="btn gh sm" href="payments.html?rc=' + encodeURIComponent(p.id) + '&f=' + e(f) + '">Receipt</a> '
      + '<a class="btn gh sm" href="payments.html?e=' + encodeURIComponent(p.id) + '&f=' + e(f) + '">Edit</a>'
      + (is_admin() && p.status === 'paid' ? ' <a class="btn gh sm" href="payments.html?v=' + encodeURIComponent(p.id) + '&f=' + e(f) + '">Void</a>' : '')
      + (!is_admin() && p.status === 'paid' && !void_requested(p) ? ' <a class="btn gh sm" href="payments.html?q=' + encodeURIComponent(p.id) + '&f=' + e(f) + '">Ask the owner to void</a>' : '')
      + (is_admin() && p.status === 'void' ? ' <form method="post" class="inline" data-ask="Delete ' + e(p.no) + ' for good?"><input type="hidden" name="action" value="delete"><input type="hidden" name="id" value="' + e(p.id) + '"><button class="btn gh sm">Delete</button></form>' : '')
      + '</td></tr>';
  });
  h += '</tbody></table></div>';

  if (showNew) {
    h += '<div class="dim" id="dim"><div class="modal v4" style="text-align:left"><div class="lab">Payment</div><div class="t" style="font-size:30px">New payment</div>'
      + '<form method="post" id="payform"><input type="hidden" name="action" value="collect"><label for="p_rate">Paying for</label><select id="p_rate" name="rate" required>';
    ['Gym', 'Coach', 'Locker'].forEach((cat) => {
      h += '<optgroup label="' + e(cat) + '">';
      Object.values(rates).forEach((r) => { if (r.cat === cat) h += '<option value="' + e(r.id) + '" data-price="' + r.price + '"' + (r.id === preRate ? ' selected' : '') + '>' + e(r.name) + ' · ' + peso(r.price) + '</option>'; });
      h += '</optgroup>';
    });
    h += '</select><label for="p_mid">Member (optional — a paid gym rate renews their membership)</label><select id="p_mid" name="mid"><option value="">— Not a member / none —</option>';
    Object.values(mem).forEach((m) => {
      h += '<option value="' + e(m.id) + '"' + (m.id === preMid ? ' selected' : '') + '>' + e((String(pick(m, 'fn', '')) + ' ' + String(pick(m, 'ln', ''))).trim()) + ' · ' + e(m.id) + '</option>';
    });
    h += '</select><label for="p_payer">Name on receipt (if not a member)</label><input id="p_payer" name="payer" maxlength="60" autocomplete="off">'
      + '<div style="text-align:center"><div class="m" style="margin-top:14px">Amount due</div><div class="cd" id="due" style="font-size:54px">₱0</div></div>'
      + payment_fields_html(0)
      + '<label style="display:flex;gap:8px;align-items:center;margin-top:14px"><input type="checkbox" name="checkin" value="1" checked style="width:auto"> Check the member in after paying (gym plans only)</label>'
      + '<div class="two" style="margin-top:14px"><a class="btn gh" href="payments.html">Cancel</a><button class="btn" style="margin:0">Record payment</button></div></form></div></div>';
  }
  if (rc !== '') {
    h += '<div class="dim" id="dim"><div class="modal v4" style="text-align:left">' + payment_receipt_html(all[rc])
      + '<div class="two" style="margin-top:14px"><button type="button" class="btn gh" data-print>Print</button><a class="btn" href="payments.html?f=' + e(f) + '" style="margin:0">Done</a></div></div></div>';
  }
  if (ed !== '') {
    const p = all[ed];
    h += '<div class="dim" id="dim"><div class="modal v4" style="text-align:left"><div class="lab">' + e(p.no) + '</div><div class="t" style="font-size:26px">Edit payment</div>'
      + '<p class="m">' + e(p.cat) + ' · ' + e(p.item) + ' · ' + peso(p.amount) + ' (the amount cannot be changed — ' + (is_admin() ? 'void it' : 'ask the owner to void it') + ' and record a new one)</p>'
      + '<form method="post"><input type="hidden" name="action" value="edit"><input type="hidden" name="id" value="' + e(p.id) + '">'
      + '<label for="e_payer">Name on receipt</label><input id="e_payer" name="payer" maxlength="60" value="' + e(p.payer) + '">'
      + '<label for="e_note">Note</label><input id="e_note" name="note" maxlength="120" value="' + e(p.note) + '">'
      + '<div class="two" style="margin-top:14px"><a class="btn gh" href="payments.html?f=' + e(f) + '">Cancel</a><button class="btn" style="margin:0">Save</button></div></form></div></div>';
  }
  if (vd !== '' && is_admin()) {
    const p = all[vd];
    h += '<div class="dim" id="dim"><div class="modal v4" style="text-align:left"><div class="lab">' + e(p.no) + '</div><div class="t" style="font-size:26px">Void payment</div>'
      + '<p class="m">' + e(p.payer) + ' · ' + e(p.cat) + ' · ' + e(p.item) + ' · ' + peso(p.amount) + '. The record stays, but it no longer counts in the totals. A renewed membership goes back to its old date if nothing else changed it.</p>'
      + '<form method="post"><input type="hidden" name="action" value="void"><input type="hidden" name="id" value="' + e(p.id) + '">'
      + '<label for="v_reason">Reason</label><input id="v_reason" name="reason" maxlength="120" required autofocus value="' + e(void_requested(p) ? String(p.void_req_reason || '') : '') + '">'
      + '<div class="two" style="margin-top:14px"><a class="btn gh" href="payments.html?f=' + e(f) + '">Cancel</a><button class="btn red" style="margin:0">Void it</button></div></form></div></div>';
  }
  if (aq !== '' && !is_admin() && all[aq].status === 'paid' && !void_requested(all[aq])) {
    const p = all[aq];
    h += '<div class="dim" id="dim"><div class="modal v4" style="text-align:left"><div class="lab">' + e(p.no) + '</div><div class="t" style="font-size:26px">Ask the owner to void</div>'
      + '<p class="m">' + e(p.payer) + ' · ' + e(p.cat) + ' · ' + e(p.item) + ' · ' + peso(p.amount) + '. The payment stays paid until the owner voids it.</p>'
      + '<form method="post"><input type="hidden" name="action" value="ask_void"><input type="hidden" name="id" value="' + e(p.id) + '">'
      + '<label for="q_reason">Reason</label><input id="q_reason" name="reason" maxlength="120" required autofocus>'
      + '<div class="two" style="margin-top:14px"><a class="btn gh" href="payments.html?f=' + e(f) + '">Cancel</a><button class="btn" style="margin:0">Send to the owner</button></div></form></div></div>';
  }
  return { title: 'Payments', active: 'payments', html: h };
}

export function after() {
  payment_fields_js();
  const dim = document.getElementById('dim');
  if (dim) {
    dim.addEventListener('click', (ev) => { if (ev.target === dim) location.href = 'payments.html'; });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') location.href = 'payments.html'; });
  }
  document.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', () => window.print()));
  const rate = document.getElementById('p_rate');
  if (!rate) return;
  const due = document.getElementById('due'), tend = document.getElementById('pf_tend');
  const calc = () => {
    const price = parseInt(rate.options[rate.selectedIndex].getAttribute('data-price'), 10);
    due.textContent = '₱' + price.toLocaleString('en-US');
    if (window.pfSetAmount) window.pfSetAmount(price);
    return price;
  };
  rate.addEventListener('change', () => { const price = calc(); tend.value = price; tend.dispatchEvent(new Event('input')); });
  const first = calc();
  tend.value = first;
  tend.dispatchEvent(new Event('input'));
}
