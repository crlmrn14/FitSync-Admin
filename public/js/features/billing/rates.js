import { cfg } from '../../config.js';
import { db, fetchPath } from '../../fs.js';
import { int, isObj, pick } from '../../util.js';

export function wdur(m) {
  if (m % 60 === 0) { const h = m / 60; return m === 60 ? '1 hour' : h + ' hours'; }
  return m + ' min';
}

export function rate_default_desc(r) {
  const cat = String(r.cat), days = int(r.days);
  if (cat === 'Walk-in') return 'Per session · unlimited gym access';
  if (cat === 'Locker') return 'Locker rental for a month';
  let span;
  if (days === 1) span = 'a day';
  else if (days === 30) span = 'a month';
  else if (days % 30 === 0) span = (days / 30) + ' months';
  else span = days + ' days';
  if (cat === 'Coach') return 'Personal trainer for ' + span;
  return 'Unlimited gym access for ' + span;
}
export function rate_dur(r) {
  if (String(r.cat) === 'Walk-in') {
    const mins = int(r.mins);
    if (mins % 60 === 0) { const h = mins / 60; return [h, mins === 60 ? 'HOUR' : 'HOURS']; }
    return [mins, 'MIN'];
  }
  const days = int(r.days);
  if (days % 30 === 0) { const mo = days / 30; return [mo, days === 30 ? 'MONTH' : 'MONTHS']; }
  return [days, days === 1 ? 'DAY' : 'DAYS'];
}
export function rate_auto_name(r) {
  if (String(r.cat) === 'Walk-in') return 'Per session';
  const d = rate_dur(r);
  return d[0] + ' ' + d[1].charAt(0) + d[1].slice(1).toLowerCase();
}

let RATES = null;
/** All rates, keyed by id, in board order. Seeds the standard rate board the first time. */
export async function rates_all(fresh = 0) {
  if (RATES && !fresh) return RATES;
  let rows = await fetchPath('rates');
  if (!Object.keys(rows).length) {
    const defs = [[1, 'Gym', '1 Month', 30, 1000], [2, 'Gym', '15 Days', 15, 500], [3, 'Gym', '7 Days', 7, 300],
      [4, 'Walk-in', 'Per session', 180, 100], [5, 'Coach', '1 Day', 1, 300], [6, 'Coach', '15 Days', 15, 1000],
      [7, 'Coach', '30 Days', 30, 2000], [8, 'Locker', '1 Month', 30, 80]];
    for (const d of defs) {
      const row = { cat: d[1], name: d[2], days: d[1] === 'Walk-in' ? 30 : d[3], mins: d[1] === 'Walk-in' ? d[3] : 180, price: d[4], ord: d[0] };
      row.desc = rate_default_desc(row);
      await db().getReference('rates/r00' + d[0]).set(row);
    }
    rows = await fetchPath('rates');
  }
  const list = Object.keys(rows).filter((id) => isObj(rows[id])).map((id) => {
    const r = rows[id];
    return Object.assign({}, r, { id, cat: String(pick(r, 'cat', 'Gym')), name: String(pick(r, 'name', '')), days: int(pick(r, 'days', 30)),
      mins: int(pick(r, 'mins', 180)), price: int(pick(r, 'price', 0)), desc: String(pick(r, 'desc', '')), ord: int(pick(r, 'ord', 0)) });
  });
  list.sort((a, b) => (a.ord === b.ord ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.ord - b.ord));
  const out = {};
  list.forEach((r) => { out[r.id] = r; });
  RATES = out;
  return out;
}
export async function gym_rates() {
  const out = {};
  Object.values(await rates_all()).forEach((r) => { if (r.cat === 'Gym') out[r.id] = r; });
  return out;
}
export async function plan_names() {
  const names = Object.values(await gym_rates()).map((r) => r.name);
  return names.length ? names : (cfg('plans') || []).slice();
}
export async function plan_days(name) { const r = Object.values(await gym_rates()).find((x) => x.name === name); return r ? r.days : 30; }
export async function plan_price(name) { const r = Object.values(await gym_rates()).find((x) => x.name === name); return r ? r.price : 0; }
export async function wrate() {
  const r = Object.values(await rates_all()).find((x) => x.cat === 'Walk-in');
  return r || { cat: 'Walk-in', name: 'Per session', price: 100, mins: 180, days: 30, desc: '' };
}

export function resetRates() { RATES = null; }
