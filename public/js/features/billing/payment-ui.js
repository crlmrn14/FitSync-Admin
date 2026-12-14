import { cfg } from '../../config.js';
import { pay_channels } from './payments.js';
import { date, e, int, peso } from '../../util.js';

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
