import { actor, me, sget, sset } from '../../app/session.js';
import { db, fetchPath } from '../../fs.js';
import { int, isObj, mb_substr, time } from '../../util.js';

/* =====================================================================
 * Audit log + record history (Reports)
 * ===================================================================== */
let LAST_REF = '';
export async function audit(action, target = '', detail = '', ref = '') {
  if (ref === '') ref = LAST_REF;
  LAST_REF = '';
  try {
    await db().getReference('audit').push({
      at: time(), who: actor(), role: me().role || '', action: mb_substr(action, 0, 40), target: mb_substr(String(target), 0, 120),
      detail: mb_substr(String(detail), 0, 300), ref, ip: '',
    });
  } catch (er) { console.warn('[FitSync] audit failed:', er.message); }
}

export function record_flat(r) {
  const o = {};
  Object.keys(r || {}).forEach((k) => {
    const v = r[k];
    if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) o[k] = v;
    else if (Array.isArray(v) && v.every((x) => ['string', 'number', 'boolean'].includes(typeof x))) o[k] = v.join(', ');
  });
  return o;
}

export async function record_change(coll, rid, before, after, reason = '', label = '', action = '') {
  const b = before === null ? null : record_flat(before);
  const a = after === null ? null : record_flat(after);
  if (action === '') action = b === null ? 'create' : (a === null ? 'delete' : 'update');
  const changed = [];
  new Set([...Object.keys(b || {}), ...Object.keys(a || {})]).forEach((k) => {
    const x = b && k in b ? b[k] : null, y = a && k in a ? a[k] : null;
    if (x !== y) changed.push(k);
  });
  if (action === 'update' && !changed.length) return;
  LAST_REF = coll + '/' + rid;
  try {
    await db().getReference('history').push({
      ref: coll + '/' + rid, coll, rid, label: label !== '' ? label : coll + ' ' + rid, action,
      before: b || {}, after: a || {}, changed, reason: mb_substr(reason, 0, 200), at: time(), who: actor(), ip: '',
    });
  } catch (er) { console.warn('[FitSync] history failed:', er.message); }
}

export function clearLastRef() { LAST_REF = ''; }

/** Runs a write on one document and saves its before/after copy. */
export async function track(path, label, write, reason = '', action = '') {
  const [coll, rid] = path.split('/');
  const ref = db().getReference(coll + '/' + rid);
  let before = null;
  try { before = await ref.getValue(); } catch (er) { /* still write */ }
  await write();
  let after = null;
  try { after = await ref.getValue(); } catch (er) { /* unknown */ }
  await record_change(coll, rid, isObj(before) ? before : null, isObj(after) ? after : null, reason, label, action);
}

export const FLAG_ACTIONS = ['payment.delete', 'payment.void', 'payment.edit', 'member.delete', 'equipment.delete', 'rate.remove',
  'login.locked', 'backup.restore', 'record.restore'];

export async function audit_between(from, to) {
  let rows = {};
  try { rows = await db().queryRange('audit', 'at', from, to); } catch (er) { console.warn('[FitSync] audit read failed:', er.message); rows = {}; }
  return Object.entries(rows).filter(([, r]) => isObj(r)).sort((x, y) => (int(y[1].at) - int(x[1].at)));
}
export function audit_flagged(row) { return FLAG_ACTIONS.includes(String(row.action || '')); }

/** Flagged events of the last 7 days nobody marked as reviewed yet: [[id,row],...] (cached 60 s for the menu badge). */
export async function reports_review_items(fresh = false) {
  const c = sget('rvw');
  if (!fresh && c && time() - (c.t || 0) < 60) return c.rows;
  const done = await fetchPath('reviews');
  const rows = (await audit_between(time() - 7 * 86400, time())).filter(([id, r]) => audit_flagged(r) && !(id in done));
  sset('rvw', { t: time(), rows });
  return rows;
}
export async function reports_review_count() { try { return (await reports_review_items()).length; } catch (er) { return 0; } }
