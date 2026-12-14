import { sget, sset } from '../../app/session.js';
import { gym_close_ts, settings } from '../gym.js';
import { members } from '../members.js';
import { walkins_all } from '../walkins/sessions.js';
import { db } from '../../fs.js';
import { date, int, isObj, pick, strtotime, time, today } from '../../util.js';

/** People inside now (members + walk-ins) for the capacity check, from small reads only. */
export async function inside_count_fast() {
  const rows = await db().queryEqual('users', 'inside', true);
  let n = Object.values(rows).filter((u) => isObj(u) && (u.role || 'member') === 'member').length;
  const occ = await db().getReference('settings/occupancy').getValue();
  if (isObj(occ)) {
    const ends = Array.isArray(occ.walkinEnds) ? occ.walkinEnds : Object.values(occ.walkinEnds || {});
    n += int(occ.walkinPaused || 0) + ends.filter((t) => int(t) > time()).length;
  }
  return n;
}

/* =====================================================================
 * Occupancy published for the Android app (settings/occupancy)
 * ===================================================================== */
export async function occupancy_compute() {
  const now = time();
  const todayStart = strtotime(today() + ' 00:00:00');
  const cap = Math.max(1, int((await settings()).cap || 40));
  const rows = (await db().getReference('checkins').orderByKey().limitToLast(300).getValue()) || {};
  const openToday = {};
  for (const c of Object.values(rows)) {
    if (!isObj(c) || c.walk || c.out) continue;
    const inn = int(c.in);
    if (inn < todayStart) continue;
    const close = await gym_close_ts(date('Y-m-d', inn));
    if (close > inn && now >= close) continue;
    openToday[String(c.mid || '')] = 1;
  }
  let mem = 0;
  Object.values(await members()).forEach((m) => { if (m.inside && openToday[m.id]) mem++; });
  let paused = 0;
  const ends = [];
  Object.values(await walkins_all(1)).forEach((w) => {
    if (w.status === 'paused') paused++;
    else if (w.status === 'running') { const end = int(pick(w, 't0', 0)) + int(pick(w, 'rem', 0)); if (end > now) ends.push(end); }
  });
  ends.sort((a, b) => a - b);
  return { members: mem, memberCloseTs: await gym_close_ts(today()), walkinPaused: paused, walkinEnds: ends, inside: mem + paused + ends.length, cap, day: today() };
}
let OCC_BUSY = false;
export async function occupancy_sync() {
  if (OCC_BUSY) return;
  OCC_BUSY = true;
  try {
    const nw = await occupancy_compute();
    const old = await db().getReference('settings/occupancy').getValue();
    let same = isObj(old);
    if (same) {
      for (const k of ['members', 'memberCloseTs', 'walkinPaused', 'cap', 'day']) if ((old[k] ?? null) !== nw[k]) same = false;
      const oe = Array.isArray(old.walkinEnds) ? old.walkinEnds : Object.values(old.walkinEnds || {});
      if (JSON.stringify(oe) !== JSON.stringify(nw.walkinEnds)) same = false;
    }
    if (!same) { nw.updatedAt = time(); await db().getReference('settings/occupancy').set(nw); }
  } catch (er) { console.warn('[FitSync] occupancy sync failed:', er.message); } finally { OCC_BUSY = false; }
}
export async function occupancy_heal() {
  const t = sget('occ_t');
  if (t && time() - t < 60) return;
  sset('occ_t', time());
  await occupancy_sync();
}
