// Walk-ins (was walkins.php)
import { db } from '../fs.js';
import { cfg } from '../config.js';
import { e, date, time, int, clean_text, peso, pick, fmt_cd } from '../util.js';
import { redirect, json_out } from '../app/page-response.js';
import { flash, actor } from '../app/session.js';
import { wrate, wdur } from '../features/billing/rates.js';
import {
  walkins_all, valid_walkin_id, walkin_session_seconds, walkin_remaining, walkin_finish,
  walkin_needs_checkout,
} from '../features/walkins/sessions.js';
import { walkins_of, valid_group_id, walkin_issue, walkin_checkin } from '../features/walkins/passes.js';
import { gym_is_open } from '../features/gym.js';
import { payment_from_post, pay_channels } from '../features/billing/payments.js';
import { occupancy_sync } from '../features/attendance/occupancy.js';
import { loadScript } from '../app/script-loader.js';

const ST_LABEL = { ready: 'Paid · not scanned', running: 'Checked in', paused: 'Paused', done: 'Finished', waiting: 'Not paid' };

export async function handle(ctx) {
  const now = time();

  if (ctx.GET.poll !== undefined && ctx.method === 'GET') {
    const pref = String(ctx.GET.poll).trim().toUpperCase();
    const items = [];
    if (valid_walkin_id(pref) || valid_group_id(pref)) {
      Object.entries(walkins_of(await walkins_all(1), pref)).forEach(([pid, pw]) => items.push({ id: pid, st: String(pw.status) }));
    }
    json_out({ items });
  }

  if (ctx.method === 'POST') {
    const P = ctx.POST;
    const act = String(P.action || ''), wid = String(P.id || '').trim().toUpperCase();
    let target = 'walkins.html';
    const back = String(P.back || '');
    if (/^[a-z_]+\.html(\?[A-Za-z0-9=&_\-%.]*)?$/.test(back)) target = back;
    const walk = await walkins_all(1);

    if (act === 'collect') {
      const r = await wrate();
      const lead = clean_text(P.name || '', 60), phone = clean_text(P.phone || '', 20);
      const noApp = 1;
      const checkNow = int(P.checknow) === 1 ? 1 : 0;
      const max = Math.max(1, Math.min(20, int(cfg('walkin_max_group') || 10)));
      const size = Math.max(1, Math.min(max, int(P.size || 1)));
      const guests = (Array.isArray(P.guest) ? P.guest : []).slice(0, size - 1).map((g) => clean_text(g, 60));
      const amount = int(r.price) * size;
      let err = '';
      if (lead === '') err = 'Enter the customer\'s name.';
      else if (phone !== '' && !/^[0-9+\-\s()]{7,20}$/.test(phone)) err = 'That phone number is not valid. Leave it empty if they have none.';
      else if (!(await gym_is_open())) err = 'The gym is closed. Open it from Overview before selling walk-in passes.';
      else if ((await walkin_session_seconds(int(r.mins) * 60, now)) <= 0) err = 'The gym has closed for today.';
      let pay = null;
      if (err === '') [pay, err] = await payment_from_post(P, amount);
      if (err !== '' || pay === null) { flash(err, 'err'); redirect('walkins.html?desk=1'); }
      const [ref] = await walkin_issue(lead, phone, size, guests, pay, noApp);
      const madeIds = Object.keys(walkins_of(await walkins_all(1), ref));
      let inCount = 0, failMsg = '';
      if (checkNow === 1) {
        for (const mid of madeIds) {
          const [cok, cmsg] = await walkin_checkin(mid, actor());
          if (cok) inCount++; else if (failMsg === '') failMsg = cmsg;
        }
      }
      if (failMsg !== '') flash('Paid ' + peso(amount) + '. ' + failMsg + ' The pass is saved: press Check in on the list when ready.', 'err');
      else if (inCount > 0) flash('Paid ' + peso(amount) + ' · ' + inCount + ' checked in, timer started. Press Check out on the list when they leave.');
      else flash('Paid ' + peso(amount) + ' · ' + madeIds.length + ' pass' + (madeIds.length > 1 ? 'es' : '') + ' saved. Press Check in on the list when they arrive.');
      redirect('walkins.html');
    } else if (act === 'ack') {
      // "Check out" on a walk-in whose time is up: the desk confirms the person has left
      const w = walk[wid];
      if (!valid_walkin_id(wid) || !w) flash('Walk-in not found.', 'err');
      else if (w.status === 'running' || w.status === 'paused') {
        await walkin_finish(wid, w, walkin_remaining(w, now) <= 0 ? 'timeup' : 'stopped', now);
        await db().getReference('walkins/' + wid).update({ ack: now, ackBy: actor() });
        flash(w.name + ' (' + wid + ') checked out.');
      } else {
        await db().getReference('walkins/' + wid).update({ ack: now, ackBy: actor() });
        flash(w.name + ' (' + wid + ') checked out.');
      }
    } else if (act === 'checkin') {
      if (!valid_walkin_id(wid) || !walk[wid]) flash('Walk-in not found.', 'err');
      else { const [ok, msg] = await walkin_checkin(wid, actor()); flash(msg, ok ? 'ok' : 'err'); }
    } else if (['start', 'pause', 'stop'].includes(act)) {
      if (!valid_walkin_id(wid) || !walk[wid]) { flash('Walk-in not found.', 'err'); redirect(target); }
      const w = walk[wid], st = w.status;
      if (act === 'start' && st === 'paused') {
        await db().getReference('walkins/' + wid).update({ status: 'running', t0: now });
        flash('Resumed');
      } else if (act === 'pause' && st === 'running') {
        await db().getReference('walkins/' + wid).update({ rem: walkin_remaining(w, now), t0: 0, status: 'paused' });
        flash('Paused');
      } else if (act === 'stop' && (st === 'running' || st === 'paused')) {
        await walkin_finish(wid, w, 'stopped', now);
        flash(int(pick(w, 'noapp', 0)) === 1 ? w.name + ' (' + wid + ') checked out.' : w.name + ' (' + wid + ') session stopped.');
      } else {
        flash('That session has ended or is already in that state.', 'err');
      }
    }
    await occupancy_sync();
    redirect(target);
  }

  const walk = await walkins_all();
  const r = await wrate();
  const price = int(r.price), full = Math.max(60, int(r.mins) * 60);
  const maxGroup = Math.max(1, Math.min(20, int(cfg('walkin_max_group') || 10)));
  const dur = wdur(int(r.mins));
  const day = date('Y-m-d', now);
  const todays = Object.keys(walk).sort().reverse().map((k) => walk[k]).filter((w) => date('Y-m-d', int(pick(w, 'created', 0))) === day
    || ['running', 'paused', 'ready'].includes(w.status) || walkin_needs_checkout(w, now));
  const showDesk = String(ctx.GET.desk || '') === '1';
  let passRef = String(ctx.GET.pass || '').trim().toUpperCase();
  let people = {};
  if (valid_walkin_id(passRef) || valid_group_id(passRef)) people = walkins_of(walk, passRef);
  if (!Object.keys(people).length) passRef = '';
  let ctl = String(ctx.GET.w || '').trim().toUpperCase();
  if (!valid_walkin_id(ctl) || !walk[ctl]) ctl = '';
  if (showDesk) { passRef = ''; ctl = ''; }
  if (passRef !== '') ctl = '';

  // what each row is right now
  const view = (w) => {
    const left = ['running', 'paused'].includes(w.status) ? walkin_remaining(w, now) : 0;
    const v = { left, tone: '', st: '', stc: '', act: 1, group: false };
    if (walkin_needs_checkout(w, now)) Object.assign(v, { tone: 'bad', st: 'Time is up', stc: 'bad', left: 0 });
    else if (w.status === 'running' && left <= 300) Object.assign(v, { tone: 'amb', st: 'Ending soon', stc: 'amb' });
    else if (w.status === 'running') Object.assign(v, { st: 'Running', stc: 'ok' });
    else if (w.status === 'paused') Object.assign(v, { st: 'Paused', stc: 'pause' });
    else if (w.status === 'ready') Object.assign(v, { st: 'Paid · not checked in', stc: 'info' });
    else if (w.status === 'waiting') Object.assign(v, { st: 'Not paid', stc: 'mut' });
    else {
      const why = String(pick(w, 'reason', ''));
      Object.assign(v, { act: 0, st: why === 'timeup' ? 'Time used · checked out' : (why === 'closing' ? 'Closed at closing' : (why === 'unused' ? 'Not used' : (why === 'cancelled' ? 'Cancelled' : 'Checked out'))), stc: 'mut' });
    }
    return v;
  };
  const paidOf = (w) => {
    const m = String(pick(w, 'method', ''));
    return m === 'Online' ? (String(pick(w, 'channel', '')) || 'Online') : m;
  };
  const leadOf = (w) => String(pick(w, 'lead', '') || w.name);
  const isGuest = (w) => pick(w, 'grp', '') !== '' && leadOf(w) !== w.name;
  const groupSize = (w) => (pick(w, 'grp', '') !== '' ? Object.keys(walkins_of(walk, String(w.grp))).length : 1);
  const inAt = (w) => int(pick(w, 'inAt', 0));
  const hid = (n, v) => '<input type="hidden" name="' + n + '" value="' + e(v) + '">';
  const post = (w, action, label, cls, back) => '<form method="post" class="rd-inl">' + hid('action', action) + hid('id', w.id) + hid('back', back) + '<button class="rd-b ' + cls + '">' + label + '</button></form>';
  const qrHref = (w) => 'walkins.html?pass=' + encodeURIComponent(String(pick(w, 'grp', '') !== '' ? w.grp : w.id));
  const hasCode = (w) => String(pick(w, 'code', '')) !== '';
  const actions = (w, v, back, big) => {
    const B = big ? ' big' : '';
    if (v.stc === 'bad') return [post(w, 'ack', 'Check out', 'r' + B, back)];
    if (w.status === 'running') return [post(w, 'pause', 'Pause', B, back), post(w, 'stop', 'Check out', 'r' + B, back)];
    if (w.status === 'paused') return [post(w, 'start', 'Resume', 'y' + B, back), post(w, 'stop', 'Check out', 'r' + B, back)];
    if (w.status === 'ready') return [hasCode(w) || pick(w, 'grp', '') !== '' ? '<a class="rd-b' + B + '" href="' + qrHref(w) + '">Show QR</a>' : '', post(w, 'checkin', 'Check in', 'y' + B, back)].filter(Boolean);
    return [];
  };
  const timeCell = (w, v) => {
    if (w.status === 'ready') return '<b class="rd-tm mut">' + fmt_cd(int(pick(w, 'rem', full))) + '</b><div class="rd-sm rd-mut" style="margin-top:4px">Starts when checked in</div>';
    if (!v.act) return '<span class="rd-mut">' + (int(pick(w, 'ended', 0)) ? 'Ended ' + e(date('g:i A', int(w.ended))) : '—') + '</span>';
    const pct = Math.max(0, Math.min(100, (v.left / full) * 100));
    const tone = v.stc === 'bad' ? 'bad' : (v.stc === 'amb' ? 'amb' : (w.status === 'paused' ? 'mut' : ''));
    return '<b class="rd-tm ' + tone + '"' + (w.status === 'running' ? ' data-cd="' + e(w.id) + '"' : '') + '>' + fmt_cd(v.left) + '</b>'
      + '<div class="rd-bar ' + tone + '"><i style="width:' + pct.toFixed(1) + '%"' + (w.status === 'running' ? ' data-bar="' + e(w.id) + '" data-full="' + full + '"' : '') + '></i></div>';
  };
  const sub = (w) => e(w.id) + ' · ' + (inAt(w) ? 'in at ' + e(date('g:i A', inAt(w))) : (w.status === 'ready' ? 'sold ' : 'at ') + e(date('g:i A', int(pick(w, 'created', 0)))));
  const groupTag = (w) => (pick(w, 'grp', '') !== '' ? ' <span class="rd-tag">Group of ' + groupSize(w) + '</span>' : '');
  const paidCell = (w) => (isGuest(w) ? '<span class="rd-mut">In ' + e(leadOf(w).split(' ')[0]) + '\'s payment</span>'
    : (w.status === 'waiting' ? '—' : peso(int(w.price) * (pick(w, 'grp', '') !== '' ? groupSize(w) : 1)) + '<div class="rd-sm rd-mut">' + e(paidOf(w)) + (groupSize(w) > 1 ? ' · for ' + groupSize(w) : '') + '</div>'));

  // numbers for the cards
  let inside = 0, soonN = 0, upN = 0, readyN = 0, peopleToday = 0, cashN = 0, onlineN = 0, collected = 0;
  todays.forEach((w) => {
    const v = view(w);
    if (['running', 'paused'].includes(w.status)) inside++;
    if (v.stc === 'amb') soonN++;
    if (v.stc === 'bad') upN++;
    if (w.status === 'ready') readyN++;
    if (w.status !== 'waiting' && date('Y-m-d', int(pick(w, 'created', 0))) === day && !['cancelled'].includes(String(pick(w, 'reason', '')))) {
      peopleToday++; collected += int(w.price);
      if (String(pick(w, 'method', '')) === 'Online') onlineN++; else cashN++;
    }
  });
  const need = soonN + upN;
  const active = todays.filter((w) => view(w).act), finished = todays.filter((w) => !view(w).act);
  // what needs the desk first: time up, ending soon, then running, paused, not checked in
  const rank = (w) => { const v = view(w); return v.stc === 'bad' ? 0 : v.stc === 'amb' ? 1 : w.status === 'running' ? 2 : w.status === 'paused' ? 3 : 4; };
  active.sort((a, b) => rank(a) - rank(b) || (view(a).left - view(b).left) || (a.id < b.id ? -1 : 1));
  const rows = active.concat(finished);

  const PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  let h = '<div class="rd-page">'
    + '<header class="rd-head"><div><h1 class="rd-h1">Walk-<em>ins</em></h1><p class="rd-sub"><span class="only-wide">For non-members. Take the name and payment, then check each person in and out.</span></p></div>'
    + '<div class="rd-acts"><span class="rd-chip"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12l-8 8-9-9V3h8z"/><circle cx="7.5" cy="7.5" r="1.5"/></svg>Walk-in · ' + peso(price) + ' per person · ' + e(dur) + '</span>'
    + '<a class="rd-btn" href="walkins.html?desk=1">' + PLUS + 'New walk-in</a></div></header>'
    + '<div class="rd-stats">'
    + '<div class="rd-stat"><span class="rd-lab">Inside now</span><b class="y">' + inside + '</b><span>walk-ins checked in<span class="only-wide"> right now</span></span></div>'
    + '<div class="rd-stat' + (need ? ' amb' : '') + '"><span class="rd-lab">Needs you now</span><b' + (need ? ' class="a"' : '') + '>' + need + '</b><span><span class="only-wide">' + (need ? [upN ? upN + ' time is up' : '', soonN ? soonN + ' under 5 minutes' : ''].filter(Boolean).join(' · ') : 'nothing waiting') + '</span><span class="only-phone">Need you now</span></span></div>'
    + '<div class="rd-stat"><span class="rd-lab">Paid, not checked in</span><b>' + readyN + '</b><span>waiting to start their timer</span></div>'
    + '<div class="rd-stat"><span class="rd-lab">Collected today</span><b>' + peso(collected) + '</b><span>' + peopleToday + ' ' + (peopleToday === 1 ? 'person' : 'people') + ' · ' + cashN + ' cash, ' + onlineN + ' online</span></div></div>'
    + '<ol class="rd-steps" aria-label="How it works">'
    + '<li><span>1</span><span><b>New walk-in.</b> <span class="rd-mut">Name, phone (optional), and how many people are coming together.</span></span></li>'
    + '<li><span>2</span><span><b>Collect one payment.</b> <span class="rd-mut">Cash or online, for the whole group.</span></span></li>'
    + '<li><span>3</span><span><b>Check in, then check out.</b> <span class="rd-mut">The timer runs while they train. Nobody stays past closing.</span></span></li></ol>'
    + '<section class="rd-card tight rd-wlist" aria-label="Walk-in list"><div class="rd-ch"><h2 class="rd-h2">Today</h2>'
    + '<div class="rd-tabs" role="group" aria-label="Filter walk-ins"><button type="button" aria-pressed="true" data-wf="a">Active <span>' + active.length + '</span></button>'
    + '<button type="button" aria-pressed="false" data-wf="f">Finished <span>' + finished.length + '</span></button>'
    + '<button type="button" aria-pressed="false" data-wf="all">All <span>' + rows.length + '</span></button></div></div>'
    + '<div class="rd-tw"><table class="rd-table"><thead><tr><th>Walk-in</th><th style="width:230px">Time left</th><th>Status</th><th style="width:150px">Paid</th><th><span class="sr">Actions</span></th></tr></thead><tbody>';
  if (!rows.length) h += '<tr><td colspan="5" class="rd-empty">No walk-ins today. Press “New walk-in”.</td></tr>';
  rows.forEach((w) => {
    const v = view(w);
    h += '<tr class="' + (v.act ? v.tone : 'done') + '" data-w="' + (v.act ? 'a' : 'f') + '"' + (v.act ? '' : ' hidden') + '><td><b>' + e(w.name) + groupTag(w) + '</b><span class="rd-mono">' + sub(w) + '</span></td>'
      + '<td>' + timeCell(w, v) + '</td><td><span class="rd-st ' + v.stc + '">' + e(v.st) + '</span></td><td class="rd-num">' + paidCell(w) + '</td>'
      + '<td class="acts">' + actions(w, v, 'walkins.html', false).join(' ') + ' <a class="rd-b" href="walkins.html?w=' + encodeURIComponent(w.id) + '">Details</a></td></tr>';
  });
  h += '</tbody></table></div><div class="rd-wcards">';
  if (!rows.length) h += '<p class="rd-empty">No walk-ins today. Press “New walk-in”.</p>';
  rows.forEach((w) => {
    const v = view(w);
    const acts = actions(w, v, 'walkins.html', true);
    const big = w.status === 'ready' ? '<div class="rd-sm rd-mut">' + fmt_cd(int(pick(w, 'rem', full))) + ' starts when checked in</div>'
      : (v.act ? '<div><b class="rd-tm ' + (v.stc === 'bad' ? 'bad' : v.stc === 'amb' ? 'amb' : w.status === 'paused' ? 'mut' : '') + '"' + (w.status === 'running' ? ' data-cd="' + e(w.id) + '"' : '') + '>' + fmt_cd(v.left) + '</b>'
        + (v.stc === 'bad' && int(pick(w, 'ended', 0)) ? ' <span class="rd-sm rd-mut">ended ' + e(date('g:i A', int(w.ended))) + '</span>' : '')
        + (v.stc !== 'bad' ? '<div class="rd-bar ' + (v.stc === 'amb' ? 'amb' : w.status === 'paused' ? 'mut' : '') + '"><i style="width:' + Math.max(0, Math.min(100, v.left / full * 100)).toFixed(1) + '%"' + (w.status === 'running' ? ' data-bar="' + e(w.id) + '" data-full="' + full + '"' : '') + '></i></div>' : '') + '</div>'
        : '<div class="rd-sm rd-mut">' + (int(pick(w, 'ended', 0)) ? 'Ended ' + e(date('g:i A', int(w.ended))) : '') + '</div>');
    h += '<article class="rd-wc ' + (v.act ? v.tone : '') + '" data-w="' + (v.act ? 'a' : 'f') + '"' + (v.act ? '' : ' hidden') + '><div class="hd"><div><b>' + e(w.name) + '</b>' + groupTag(w)
      + '<div class="rd-mono">' + e(w.id) + ' · ' + (isGuest(w) ? 'in ' + e(leadOf(w).split(' ')[0]) + '\'s payment' : peso(int(w.price) * (pick(w, 'grp', '') !== '' ? groupSize(w) : 1)) + ' ' + e(paidOf(w).toLowerCase() === 'cash' ? 'cash' : paidOf(w))) + '</div></div>'
      + '<span class="rd-st ' + v.stc + '">' + e(w.status === 'ready' ? 'Not checked in' : v.st) + '</span></div>' + big
      + (acts.length ? '<div class="' + (acts.length > 1 ? 'two' : 'one') + '">' + acts.join('').replace(/class="rd-b r big"/, 'class="rd-b r big"') + '</div>' : '<a class="rd-b" href="walkins.html?w=' + encodeURIComponent(w.id) + '">Details</a>')
      + '</article>';
  });
  h += '</div></section></div>';

  const X = '<button class="rd-x" type="button" data-close aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button>';

  if (showDesk) {
    let opts = '';
    pay_channels().forEach((c) => { opts += '<option>' + e(c) + '</option>'; });
    h += '<div class="rd-dim" id="dim"><form class="rd-dlg" method="post" id="deskform" autocomplete="off" role="dialog" aria-modal="true" aria-labelledby="wd-t">' + hid('action', 'collect')
      + '<div class="dh"><div><span class="rd-lab">New walk-in</span><h2 id="wd-t">Walk-in desk</h2><span class="rd-sm rd-mut">' + peso(price) + ' per person · ' + e(dur) + ' · non-members</span></div>' + X + '</div>'
      + '<div class="db"><div class="rd-g2"><div class="rd-f"><label for="wn">Name</label><input id="wn" name="name" required maxlength="60" autofocus placeholder="Customer name"></div>'
      + '<div class="rd-f"><label for="wp">Phone <span>optional</span></label><input id="wp" name="phone" maxlength="20" inputmode="tel" pattern="[0-9+\\-\\s()]{7,20}" placeholder="09XX XXX XXXX"></div></div>'
      + '<div class="rd-qty"><div><b id="wc-l">How many people?</b><span class="rd-mut">One payment for everyone</span></div><div class="rd-stepper">'
      + '<button type="button" id="wc-m" aria-label="One fewer">−</button><input id="wc" name="size" type="number" min="1" max="' + maxGroup + '" value="1" required aria-labelledby="wc-l" inputmode="numeric">'
      + '<button type="button" id="wc-p" aria-label="One more">+</button></div></div>'
      + '<div id="guests" class="rd-page" style="gap:12px" hidden></div>'
      + '<div class="rd-total"><span id="sum-l">' + peso(price) + ' × 1</span><b id="sum">' + peso(price) + '</b></div>'
      + '<div class="rd-f" id="pf" data-amount="' + price + '"><span class="rd-fl">Payment</span><div class="rd-seg y" role="radiogroup" aria-label="Payment method">'
      + '<label><input type="radio" name="method" value="Cash" checked><span>Cash</span></label><label><input type="radio" name="method" value="Online"><span>Online</span></label></div></div>'
      + '<div class="rd-g2 keep" id="pf-cash"><div class="rd-f"><label for="pf_tend">Cash received (₱)</label><input id="pf_tend" name="tendered" type="number" min="0" step="1" inputmode="numeric" required></div>'
      + '<div class="rd-change" id="pf-change" aria-live="polite"><span>Change</span><b>—</b></div></div>'
      + '<div id="pf-online" class="rd-page" style="gap:16px" hidden><div class="rd-g2"><div class="rd-f"><label for="pf_ch">Paid through</label><select id="pf_ch" name="channel">' + opts + '</select></div>'
      + '<div class="rd-f"><label for="pf_ref">Reference number</label><input id="pf_ref" name="ref" class="mono" maxlength="40" autocomplete="off" placeholder="e.g. 1029 384 756"></div></div>'
      + '<div class="rd-note"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16v.5"/></svg><span id="pf-chk">Check the ' + peso(price) + ' arrived in GCash before you continue.</span></div></div>'
      + '<label class="rd-toggle" for="checknow"><span><b>Check in right after paying</b><small id="ck-s">Starts the timer now.</small></span><input type="checkbox" name="checknow" id="checknow" value="1" checked></label>'
      + '<button class="rd-btn w" id="paybtn">Collect ' + peso(price) + ' and check in</button></div></form></div>';
  }

  if (passRef !== '') {
    const pl = Object.values(people);
    const first = pl[0];
    const payId = String(pick(first, 'pay', ''));
    const nIn = pl.filter((pw) => pw.status !== 'ready').length;
    const backPass = 'walkins.html?pass=' + encodeURIComponent(passRef);
    const stTag = (pw) => (pw.status === 'ready' ? '<span class="rd-st info" data-st="' + e(pw.id) + '">Not scanned</span>'
      : (pw.status === 'done' ? '<span class="rd-st mut" data-st="' + e(pw.id) + '">Finished</span>' : '<span class="rd-st ok" data-st="' + e(pw.id) + '">Checked in</span>'));
    h += '<div class="rd-dim" id="dim"><div class="rd-dlg wide printarea" role="dialog" aria-modal="true" aria-labelledby="tk-t"><div class="dh flat"><div>'
      + '<span class="rd-lab">' + (pl.length > 1 ? 'Group of ' + pl.length + ' · one payment' : 'Walk-in') + ' · ' + e(cfg('gym_name')) + '</span>'
      + '<h2 id="tk-t">' + e(String(pick(first, 'lead', first.name))) + '</h2><p class="rd-sm rd-mut noprint" style="margin:6px 0 0;max-width:520px">' + (pl.some((pw) => String(pick(pw, 'code', '')) !== '') ? 'Each person scans their own QR with their phone camera. Their timer starts when they scan.' : 'No app needed: press Check in (staff) when each person arrives. Their timer starts then.') + '</p></div>'
      + '<span class="rd-tag noprint" id="tk-n" style="height:28px;line-height:28px;border-radius:999px;padding:0 10px">' + nIn + ' of ' + pl.length + ' checked in</span></div><div class="db"><div class="rd-tks">';
    pl.forEach((pw) => {
      const code = String(pick(pw, 'code', ''));
      h += '<div class="rd-tk' + (pw.status === 'ready' ? ' on' : '') + '" data-tk="' + e(pw.id) + '"><b>' + e(pw.name) + '</b>'
        + (code !== '' ? '<div class="qr"><div data-qr="' + e(new URL('checkin.html?c=' + encodeURIComponent(code), location.href).href) + '" data-size="134"></div></div><div class="code">' + e(code) + '</div>'
          : '<div class="code">' + e(pw.id) + '</div>')
        + '<div class="noprint">' + stTag(pw) + '</div>'
        + (pw.status === 'ready' ? '<form method="post" class="rd-inl noprint" data-sbtn="' + e(pw.id) + '">' + hid('action', 'checkin') + hid('id', pw.id) + hid('back', backPass) + '<button class="rd-b y">Check in (staff)</button></form>' : '')
        + '</div>';
    });
    h += '</div><p class="rd-sm rd-mut" style="text-align:center;margin:0">' + e(dur) + ' · valid today only</p>'
      + '<div class="df noprint">' + (payId !== '' ? '<a class="rd-btn o md" href="payments.html?rc=' + encodeURIComponent(payId) + '&amp;f=all">View receipt</a>' : '')
      + '<button class="rd-btn o md" type="button" id="prn"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6M6 18H4v-7h16v7h-2M8 14h8v7H8z"/></svg>Print tickets</button>'
      + '<a class="rd-btn md" href="walkins.html">Done</a></div></div></div></div>';
  }

  if (ctl !== '') {
    const w = walk[ctl];
    const v = view(w);
    const acts = v.stc === 'bad' ? [post(w, 'ack', 'Check out', '', 'walkins.html')]
      : (w.status === 'running' ? [post(w, 'pause', 'Pause', 'o', 'walkins.html?w=' + encodeURIComponent(w.id)), post(w, 'stop', 'Check out', 'red', 'walkins.html')]
        : (w.status === 'paused' ? [post(w, 'start', 'Resume', '', 'walkins.html?w=' + encodeURIComponent(w.id)), post(w, 'stop', 'Check out', 'red', 'walkins.html')]
          : (w.status === 'ready' ? [post(w, 'checkin', 'Check in now', '', 'walkins.html?w=' + encodeURIComponent(w.id))] : [])));
    const tone = v.stc === 'bad' ? 'bad' : (v.stc === 'amb' ? 'amb' : '');
    const pct = Math.max(0, Math.min(100, v.left / full * 100));
    const ends = w.status === 'running' ? now + v.left : 0;
    h += '<div class="rd-dim" id="dim"><div class="rd-dlg" role="dialog" aria-modal="true" aria-labelledby="wdt"><div class="dh flat"><div><span class="rd-mono">' + e(w.id) + (pick(w, 'grp', '') !== '' ? ' · ' + e(String(w.grp)) : '') + '</span>'
      + '<h2 id="wdt">' + e(w.name) + '</h2><span class="rd-sm rd-mut">' + (pick(w, 'phone', '') !== '' ? e(String(w.phone)) + ' · ' : '') + (isGuest(w) ? 'in ' + e(leadOf(w)) + '\'s payment' : 'paid ' + peso(int(w.price) * (pick(w, 'grp', '') !== '' ? groupSize(w) : 1)) + ' (' + e(paidOf(w)) + ')') + '</span></div>' + X + '</div>'
      + '<div class="db"><div class="rd-cdbox ' + tone + '"><span class="rd-st ' + v.stc + '">' + e(v.st) + '</span>'
      + '<b class="big"' + (w.status === 'running' ? ' data-cd="' + e(w.id) + '"' : '') + '>' + (w.status === 'ready' ? fmt_cd(int(pick(w, 'rem', full))) : (v.act ? fmt_cd(v.left) : '—')) + '</b>'
      + '<span class="of">' + (w.status === 'ready' ? 'starts when checked in' : 'left of ' + e(dur)) + '</span>'
      + (v.act && w.status !== 'ready' ? '<div class="rd-bar ' + tone + '"><i style="width:' + pct.toFixed(1) + '%"' + (w.status === 'running' ? ' data-bar="' + e(w.id) + '" data-full="' + full + '"' : '') + '></i></div>' : '') + '</div>'
      + '<div class="rd-kv3"><div><span>Paid</span><b>' + e(date('g:i A', int(pick(w, 'created', 0)))) + '</b></div><div><span>Checked in</span><b>' + (inAt(w) ? e(date('g:i A', inAt(w))) : '—') + '</b></div>'
      + '<div><span>' + (v.act ? 'Ends' : 'Ended') + '</span><b>' + (ends ? e(date('g:i A', ends)) : (int(pick(w, 'ended', 0)) ? e(date('g:i A', int(w.ended))) : '—')) + '</b></div></div>'
      + (acts.length ? '<div class="rd-act2">' + acts.map((x) => x.replace('class="rd-b ', 'class="rd-btn w ').replace('rd-btn w o"', 'rd-btn w o"')).join('') + '</div>' : '<p class="rd-mut" style="margin:0;text-align:center">This session has ended.</p>')
      + ((w.status === 'ready' && (hasCode(w) || pick(w, 'grp', '') !== '')) ? '<a class="rd-btn o w" href="' + qrHref(w) + '">Show QR</a>' : '')
      + (String(pick(w, 'pay', '')) !== '' ? '<p style="margin:0;text-align:center"><a class="rd-link" href="payments.html?rc=' + encodeURIComponent(String(w.pay)) + '&amp;f=all">View receipt</a></p>' : '')
      + '</div></div></div>';
  }
  return { title: 'Walk-ins', active: 'walkins', html: h, price, maxGroup, passRef };
}

export async function after(ctx) {
  // list filter: Active / Finished / All
  document.querySelectorAll('[data-wf]').forEach((btn) => btn.addEventListener('click', () => {
    const f = btn.getAttribute('data-wf');
    document.querySelectorAll('[data-wf]').forEach((o) => o.setAttribute('aria-pressed', o === btn ? 'true' : 'false'));
    document.querySelectorAll('[data-w]').forEach((r) => { r.hidden = f !== 'all' && r.getAttribute('data-w') !== f; });
  }));
  const desk = document.getElementById('deskform');
  if (desk) {
    const $ = (i) => document.getElementById(i);
    const price = parseInt($('pf').getAttribute('data-amount'), 10) || 0;
    const size = $('wc'), max = parseInt(size.getAttribute('max'), 10) || 10, box = $('guests');
    const tend = $('pf_tend'), ref = $('pf_ref'), chg = $('pf-change');
    const n = () => Math.max(1, Math.min(max, parseInt(size.value || '1', 10) || 1));
    const method = () => (desk.querySelector('input[name=method]:checked') || {}).value || 'Cash';
    const paint = () => {
      const k = n(), amt = price * k, m = method();
      $('sum-l').textContent = peso(price) + ' × ' + k;
      $('sum').textContent = peso(amt);
      $('wc-m').disabled = k <= 1; $('wc-p').disabled = k >= max;
      let have = box.querySelectorAll('.rd-f').length;
      while (have > k - 1) { box.removeChild(box.lastChild); have--; }
      while (have < k - 1) {
        const d = document.createElement('div');
        d.className = 'rd-f';
        const id = 'wg' + (have + 2);
        d.innerHTML = '<label for="' + id + '">Person ' + (have + 2) + ' <span>name, optional</span></label><input id="' + id + '" name="guest[]" maxlength="60">';
        box.appendChild(d); have++;
      }
      box.hidden = k < 2;
      $('pf-cash').hidden = m !== 'Cash'; $('pf-online').hidden = m !== 'Online';
      tend.required = m === 'Cash'; ref.required = m === 'Online';
      const t = parseInt(tend.value || '0', 10);
      chg.className = 'rd-change' + (tend.value === '' ? '' : (t >= amt ? ' ok' : ' bad'));
      chg.innerHTML = tend.value === '' ? '<span>Change</span><b>—</b>' : (t >= amt ? '<span>Change</span><b>' + peso(t - amt) + '</b>' : '<span>Short by</span><b>' + peso(amt - t) + '</b>');
      $('pf-chk').textContent = 'Check the ' + peso(amt) + ' arrived in ' + $('pf_ch').value + ' before you continue.';
      const now = $('checknow').checked;
      $('ck-s').textContent = now ? (k > 1 ? (k === 2 ? 'Starts both timers now.' : 'Starts all ' + k + ' timers now.') : 'Starts the timer now.') : 'Off: the pass is saved; press Check in when they arrive.';
      $('paybtn').textContent = 'Collect ' + peso(amt) + (now ? ' and check in' : '');
    };
    $('wc-m').addEventListener('click', () => { size.value = String(n() - 1); paint(); });
    $('wc-p').addEventListener('click', () => { size.value = String(n() + 1); paint(); });
    desk.addEventListener('input', paint);
    desk.addEventListener('change', paint);
    desk.addEventListener('submit', () => { size.value = String(n()); });
    paint();
  }
  const prn = document.getElementById('prn');
  if (prn) {
    prn.addEventListener('click', () => window.print());
    const passRef = String(ctx.GET.pass || '').trim().toUpperCase();
    setInterval(() => {
      fetch('walkins.php?poll=' + encodeURIComponent(passRef)).then((r) => r.json()).then((d) => {
        let all = true, inN = 0;
        (d.items || []).forEach((it) => {
          const p = document.querySelector('[data-st="' + it.id + '"]');
          if (p) { p.textContent = it.st === 'ready' ? 'Not scanned' : (it.st === 'done' ? 'Finished' : 'Checked in'); p.className = 'rd-st ' + (it.st === 'ready' ? 'info' : (it.st === 'done' ? 'mut' : 'ok')); }
          const tk = document.querySelector('[data-tk="' + it.id + '"]'); if (tk) tk.classList.toggle('on', it.st === 'ready');
          if (it.st !== 'ready') { const f = document.querySelector('[data-sbtn="' + it.id + '"]'); if (f) f.hidden = true; } else all = false;
          if (it.st !== 'ready') inN++;
        });
        const tn = document.getElementById('tk-n'); if (tn) tn.textContent = inN + ' of ' + (d.items || []).length + ' checked in';
      }).catch(() => {});
    }, 4000);
  }
  if (document.querySelector('[data-qr]')) {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js');
    document.querySelectorAll('[data-qr]').forEach((el) => {
      const s = parseInt(el.getAttribute('data-size') || '180', 10);
      if (window.QRCode) new window.QRCode(el, { text: el.getAttribute('data-qr'), width: s, height: s });
    });
  }
  const dim = document.getElementById('dim');
  if (dim) {
    const close = () => { location.href = 'walkins.html'; };
    dim.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    if (!desk) dim.addEventListener('click', (ev) => { if (ev.target === dim) close(); });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !document.querySelector('.rd-cf')) close(); });
  }
}
