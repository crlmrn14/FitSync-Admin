import { db } from '../fs.js';
import { dayAt, isObj, today } from '../util.js';

export async function settings() {
  const s = await db().getReference('settings/gym').getValue();
  return Object.assign({ open: true, cap: 40, hours: '10:00 PM' }, isObj(s) ? s : {});
}

export async function gym_is_open() { const s = await settings(); return s.open === true || s.open == 1 ? 1 : 0; }

let HOURS = null;
export async function gym_close_ts(ymd = null) {
  if (HOURS === null) HOURS = String((await settings()).hours || '').trim();
  if (HOURS === '') return 0;
  return dayAt(ymd || today(), HOURS);
}

export function resetGymHours() { HOURS = null; }
