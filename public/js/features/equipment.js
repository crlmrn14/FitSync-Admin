import { notif_valid_uid, notify_user } from './notices.js';
import { db, fetchPath } from '../fs.js';
import { date, int, isObj, str_pad, strtotime } from '../util.js';

/* =====================================================================
 * Equipment (shared with the member app)
 * ===================================================================== */
export const EQ_CATS = { cardio: 'Cardio', machine: 'Strength machines', free: 'Free weights' };
export const EQ_STATUS = { available: 'Available', maintenance: 'Under maintenance', repairing: 'Repairing', unavailable: 'Not available' };
export const EQ_TONE = { available: 'ok', maintenance: 'amb', repairing: 'info', unavailable: 'bad' };
function eq_defaults() {
  return [
    ['cardio', 'Elliptical', 1, 'Low-impact full-body cardio.', ['Legs', 'Cardio']],
    ['cardio', 'Stationary bike', 1, 'Seated cycling for warm-ups and endurance.', ['Legs', 'Cardio']],
    ['cardio', 'Twister', 1, 'Standing waist twister for core and mobility.', ['Core']],
    ['machine', 'Leg press', 1, 'Sit back and push the weighted sled away with your feet. Keep your lower back on the pad.', ['Quads', 'Glutes', 'Hamstrings']],
    ['machine', 'Leg extension', 1, 'Straighten your knees against the pad.', ['Quads']],
    ['machine', 'Leg curl', 1, 'Bend your knees against the pad.', ['Hamstrings']],
    ['machine', 'Lat pulldown', 1, 'Pull the bar down to your upper chest.', ['Back', 'Biceps']],
    ['machine', 'Seated row', 1, 'Pull the handle to your waist, squeeze the shoulder blades.', ['Back']],
    ['machine', 'T-bar row', 1, 'Bent-over row on the T-bar.', ['Back']],
    ['machine', 'Seated chest press', 1, 'Push the handles forward from chest height.', ['Chest', 'Triceps']],
    ['machine', 'Shoulder press', 1, 'Seated overhead press machine.', ['Shoulders']],
    ['machine', 'Cable station', 1, 'Triceps push-down and triceps extension.', ['Triceps']],
    ['free', 'Dumbbell rack', 1, 'Side and front raises, shrugs, upright rows, triceps kickbacks.', ['Shoulders', 'Arms']],
    ['free', 'Flat bench', 1, 'Dumbbell bench press.', ['Chest']],
    ['free', 'Incline bench', 1, 'Incline dumbbell press.', ['Upper chest']],
    ['free', 'Decline bench', 1, 'Decline dumbbell press.', ['Lower chest']],
  ];
}
export function eq_normalize(x) {
  const st = String(x.status || 'available');
  return {
    name: String(x.name || ''), cat: EQ_CATS[x.cat || ''] ? String(x.cat) : 'machine', units: Math.max(1, int(x.units || 1)),
    about: String(x.about || ''), muscles: (Array.isArray(x.muscles) ? x.muscles : Object.values(x.muscles || {})).map(String).filter(Boolean),
    ord: int(x.ord ?? 99), status: EQ_STATUS[st] ? st : 'available', backAt: String(x.backAt || ''), notice: String(x.notice || ''),
    updatedAt: int(x.updatedAt || 0), updatedBy: String(x.updatedBy || ''),
    followers: (Array.isArray(x.followers) ? x.followers : Object.values(x.followers || {})).map(String).filter(notif_valid_uid),
  };
}
let EQ = null;
export async function equipment_all(fresh = false) {
  if (EQ && !fresh) return EQ;
  const rows = await fetchPath('equipment');
  if (!Object.keys(rows).length) {
    const defs = eq_defaults();
    for (let i = 0; i < defs.length; i++) {
      const [cat, name, units, about, mus] = defs[i];
      const id = 'eq' + str_pad(i + 1, 3);
      const doc = { name, cat, units, about, muscles: mus, ord: i + 1, status: 'available', backAt: '', notice: '', updatedAt: Date.now(), updatedBy: 'setup' };
      await db().getReference('equipment/' + id).set(doc);
      rows[id] = doc;
    }
  }
  const catOrd = Object.keys(EQ_CATS);
  const list = Object.keys(rows).filter((id) => isObj(rows[id])).map((id) => [id, eq_normalize(rows[id])]);
  const ci = (c) => { const i = catOrd.indexOf(c); return i < 0 ? 9 : i; };
  list.sort((a, b) => (ci(a[1].cat) - ci(b[1].cat)) || (a[1].ord - b[1].ord) || (a[1].name < b[1].name ? -1 : a[1].name > b[1].name ? 1 : 0));
  const out = {};
  list.forEach(([id, v]) => { out[id] = v; });
  EQ = out;
  return out;
}
export function valid_eq_id(id) { return /^[A-Za-z0-9_\-]{1,40}$/.test(id); }
export function eq_back_text(backAt, long = true) {
  if (!backAt) return '';
  const t = strtotime(backAt);
  if (isNaN(t)) return '';
  const hasTime = backAt.length > 10;
  return long ? date('D, M j', t) + (hasTime ? ' · about ' + date('g:i A', t) : '') : date('M j', t) + (hasTime ? ', ' + date('g A', t) : '');
}
export function eq_audience(item, users) {
  const out = {};
  item.followers.forEach((uid) => { if (isObj(users[uid])) out[uid] = users[uid]; });
  Object.keys(users).forEach((uid) => {
    const u = users[uid];
    if (!isObj(u) || (u.role || 'member') !== 'member') return;
    if (isObj(u.notifPrefs) && u.notifPrefs.equipmentAll) out[uid] = u;
  });
  return out;
}
export async function eq_notify(id, item) {
  const users = await fetchPath('users');
  const targets = eq_audience(item, users);
  const name = item.name;
  let title, body;
  if (item.status === 'available') {
    title = name + ' is back';
    body = 'It\'s ready to use again.' + (item.notice !== '' ? ' ' + item.notice : '');
  } else {
    title = name + ': ' + EQ_STATUS[item.status].toLowerCase();
    const when = eq_back_text(item.backAt);
    body = (when !== '' ? 'Expected back ' + when + '. ' : (item.status === 'unavailable' ? 'No return date yet. ' : '')) + item.notice;
  }
  let n = 0;
  for (const uid of Object.keys(targets)) {
    const res = await notify_user(uid, 'equipment', title, body.trim() !== '' ? body.trim() : EQ_STATUS[item.status],
      { target: 'equipment', ref: id, id: 'e-' + id + '-' + item.updatedAt, user: targets[uid] });
    if (res === 'stored') n++;
  }
  if (item.status === 'available' && item.followers.length) await db().getReference('equipment/' + id + '/followers').remove();
  return n;
}

export function resetEquipment() { EQ = null; }
