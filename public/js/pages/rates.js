// Rates board (was rates.php)
import { db } from '../fs.js';
import { cfg } from '../config.js';
import { e, clean_text, peso, num, pick } from '../util.js';
import { redirect, json_out } from '../app/page-response.js';
import { flash, is_admin, require_admin } from '../app/session.js';
import { rates_all, gym_rates, rate_auto_name, rate_default_desc, rate_dur } from '../features/billing/rates.js';
import { members } from '../features/members.js';
import { track, audit, record_change } from '../features/reports/audit.js';

export async function handle(ctx) {
  if (ctx.method === 'POST') {
    const P = ctx.POST;
    const act = String(P.action || ''), id = String(P.id || '').trim();
    const rates = await rates_all(1);
    const inline = ['ud', 'up', 'ux'].includes(act);
    if (!is_admin()) {
      if (inline) json_out({ ok: 0, msg: 'Only an administrator can change rates.' }, 403);
      require_admin();
    }
    const okId = /^[A-Za-z0-9_\-]{1,40}$/.test(id) && rates[id];

    if (act === 'ud') {
      if (!okId) json_out({ ok: 0, msg: 'Rate not found.' }, 404);
      const r = Object.assign({}, rates[id]);
      let n = num(pick(P, 'n', 1));
      if (n < 0.5) n = 1;
      const u = String(P.u || '');
      const oldName = r.name;
      if (r.cat === 'Walk-in') {
        if (u !== 'Hours' && u !== 'Minutes') json_out({ ok: 0, msg: 'Choose Hours or Minutes.' }, 400);
        let mins = Math.round(u === 'Hours' ? n * 60 : n);
        if (mins < 1) mins = 1;
        if (mins > 1440) json_out({ ok: 0, msg: 'A walk-in session can be at most 24 hours.' }, 400);
        await db().getReference('rates/' + id).update({ mins });
      } else {
        if (u !== 'Days' && u !== 'Months') json_out({ ok: 0, msg: 'Choose Days or Months.' }, 400);
        let days = Math.round(u === 'Months' ? n * 30 : n);
        if (days < 1) days = 1;
        if (days > 3650) json_out({ ok: 0, msg: 'The longest rate is 3650 days.' }, 400);
        r.days = days;
        const newName = rate_auto_name(r);
        if (r.cat === 'Gym') {
          for (const o of Object.values(rates)) if (o.id !== id && o.cat === 'Gym' && o.name === newName) json_out({ ok: 0, msg: 'A gym rate of ' + newName + ' already exists.' }, 400);
        }
        await track('rates/' + id, 'Rate ' + oldName, () => db().getReference('rates/' + id).update({ days, name: newName }));
        if (r.cat === 'Gym' && newName !== oldName) {
          for (const m of Object.values(await members())) {
            if (String(pick(m, 'type', '')) === oldName) await db().getReference('users/' + m.doc).update({ membershipType: newName });
          }
        }
      }
      await audit('rate.duration', oldName, '', 'rates/' + id);
      json_out({ ok: 1, msg: 'Rate updated' });
    }

    if (act === 'up') {
      if (!okId) json_out({ ok: 0, msg: 'Rate not found.' }, 404);
      let price = Math.round(num(P.v));
      if (price < 0) price = 0;
      if (price > 1000000) json_out({ ok: 0, msg: 'That price is too high.' }, 400);
      await track('rates/' + id, 'Rate ' + rates[id].name, () => db().getReference('rates/' + id).update({ price }));
      await audit('rate.price', rates[id].name, peso(price));
      json_out({ ok: 1, msg: 'Price updated' });
    }

    if (act === 'ux') {
      if (!okId) json_out({ ok: 0, msg: 'Rate not found.' }, 404);
      await track('rates/' + id, 'Rate ' + rates[id].name, () => db().getReference('rates/' + id).update({ desc: clean_text(P.v || '', 60) }));
      await audit('rate.desc', rates[id].name);
      json_out({ ok: 1, msg: 'Description updated' });
    }

    if (act === 'add') {
      const cat = String(P.cat || '');
      if (!['Gym', 'Coach', 'Locker'].includes(cat)) { flash('Choose where to add the rate.', 'err'); redirect('rates.html?edit=1'); }
      const r = { cat, days: 30, mins: 180 };
      if (cat === 'Gym') {
        const taken = {};
        Object.values(await gym_rates()).forEach((g) => { taken[g.name] = 1; });
        while (taken[rate_auto_name(r)] && r.days < 3650) r.days++;
      }
      r.name = rate_auto_name(r);
      r.desc = rate_default_desc(r);
      r.price = 0;
      r.ord = Math.floor(Date.now() / 1000);
      const nr = await db().getReference('rates').push(r);
      await record_change('rates', nr.getKey(), null, r, '', 'Rate ' + r.name);
      await audit('rate.add', r.name, cat);
      flash('Rate added — set its duration and price');
      redirect('rates.html?edit=1');
    }

    if (act === 'del') {
      if (!okId) { flash('Rate not found.', 'err'); redirect('rates.html?edit=1'); }
      const r = rates[id];
      if (r.cat === 'Walk-in' && Object.values(rates).filter((x) => x.cat === 'Walk-in').length < 2) {
        flash('Keep at least one walk-in rate', 'err'); redirect('rates.html?edit=1');
      }
      await track('rates/' + id, 'Rate ' + r.name, () => db().getReference('rates/' + id).remove());
      await audit('rate.remove', r.name, r.cat);
      flash('Removed the ' + r.name + ' rate');
      redirect('rates.html?edit=1');
    }
    redirect('rates.html');
  }

  const edit = String(ctx.GET.edit || '') === '1' && is_admin();
  const rates = await rates_all();
  const sections = [['GYM RATES', ['Gym', 'Walk-in'], 'Gym'], ['PERSONAL COACH', ['Coach'], 'Coach'], ['LOCKERS', ['Locker'], 'Locker']];
  const rateRow = (r, c) => {
    const d = rate_dur(r), id = e(r.id);
    let h = '<div class="rate ' + c + '"><div class="rl">';
    if (edit) {
      const units = r.cat === 'Walk-in' ? ['Hours', 'Minutes'] : ['Days', 'Months'];
      h += '<input id="n_' + id + '" data-rate="' + id + '" data-f="d" type="number" min="0.5" step="0.5" value="' + e(String(d[0])) + '" aria-label="Duration">'
        + '<select id="u_' + id + '" data-rate="' + id + '" data-f="d" aria-label="Unit">';
      units.forEach((u) => { h += '<option' + (u.toUpperCase().indexOf(d[1].slice(0, 3)) === 0 ? ' selected' : '') + '>' + u + '</option>'; });
      h += '</select>';
    } else {
      h += '<b>' + e(String(d[0])) + '</b><small>' + e(d[1]) + '</small>';
    }
    h += '</div><div class="rr">';
    if (edit) {
      h += '<div class="rp"><span>₱</span><input type="number" min="0" max="1000000" data-rate="' + id + '" data-f="p" value="' + r.price + '" aria-label="Price"></div>'
        + '<input class="rdi" maxlength="60" data-rate="' + id + '" data-f="x" value="' + e(r.desc) + '" aria-label="Description">'
        + '<form method="post" class="inline" data-ask="Remove the ' + e(r.name) + ' rate?"><input type="hidden" name="action" value="del"><input type="hidden" name="id" value="' + id + '">'
        + '<button class="x" aria-label="Remove">✕</button></form>';
    } else {
      h += '<div class="rp">' + peso(r.price) + '</div><div class="rd">• ' + e(r.desc) + '</div>';
    }
    return h + '</div></div>';
  };

  let h = '<div class="top"><div><h1>Rates</h1><p class="sub">Same layout as your gym\'s rate board.' + (is_admin() ? ' Press Edit to change prices and durations.' : ' Only an administrator can change rates.') + '</p></div>';
  if (is_admin()) h += edit ? '<a class="btn" href="rates.html">✓ Done editing</a>' : '<a class="btn gh" href="rates.html?edit=1">✎ Edit rates</a>';
  h += '</div><div class="board" id="board"><div class="bh"><h2>Greatness<br>Revolution<br>Rates</h2>'
    + '<div class="bl"><img class="lg" src="assets/logo.png" alt="" style="width:74px;height:74px"><b>' + e(String(cfg('gym_name')).toUpperCase()) + '</b></div></div>';
  sections.forEach((sc, si) => {
    const rows = Object.values(rates).filter((r) => sc[1].includes(r.cat));
    h += '<h3 class="bs">' + e(sc[0]) + '</h3><div class="rb">';
    if (!rows.length) h += '<div class="rate k"><div class="rd" style="padding:16px">No rates yet.</div></div>';
    rows.forEach((r, i) => { const odd = i % 2 === 1; const red = si === 0 ? odd : !odd; h += rateRow(r, red ? 'r' : 'k'); });
    h += '</div>';
    if (edit) h += '<div style="text-align:center;margin-top:10px"><form method="post" class="inline"><input type="hidden" name="action" value="add"><input type="hidden" name="cat" value="' + e(sc[2]) + '"><button class="btn sm">+ Add ' + e(sc[2].toLowerCase()) + ' rate</button></form></div>';
  });
  h += '</div><p class="m" style="margin-top:14px;text-align:center">Changes apply to new members and walk-ins right away.</p>';
  return { title: 'Rates', active: 'rates', html: h, edit };
}

export function after(ctx) {
  const board = document.getElementById('board');
  if (!board || !document.querySelector('[data-rate]')) return;
  const send = (fields) => {
    const fd = new FormData();
    Object.keys(fields).forEach((k) => fd.append(k, fields[k]));
    fetch('rates.php', { method: 'POST', body: fd, credentials: 'same-origin' })
      .then((res) => res.json())
      .then((j) => {
        if (j.ok === 1) { window.fsSay(j.msg, 0); return; }
        window.fsSay(j.msg, 1);
        setTimeout(() => location.reload(), 1600);
      })
      .catch(() => window.fsSay('Could not save. Check your connection and try again.', 1));
  };
  board.addEventListener('change', (ev) => {
    const el = ev.target, id = el.getAttribute('data-rate'), f = el.getAttribute('data-f');
    if (id === null) return;
    if (f === 'd') send({ action: 'ud', id, n: document.getElementById('n_' + id).value, u: document.getElementById('u_' + id).value });
    else if (f === 'p') send({ action: 'up', id, v: el.value });
    else if (f === 'x') send({ action: 'ux', id, v: el.value });
  });
}
