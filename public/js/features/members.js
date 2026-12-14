import { clearLastRef, track } from './reports/audit.js';
import { db, fetchPath } from '../fs.js';
import { date, days_left, e, int, isObj, mb_substr, randChars } from '../util.js';

export function member_from_user(docId, u) {
  let id = String(u.memberId || '');
  if (id === '') id = 'FS-' + docId.slice(0, 8).toUpperCase();
  const m = {
    doc: docId, id, fn: String(u.firstName || ''), ln: String(u.lastName || ''), email: String(u.email || ''), phone: String(u.phone || ''),
    bd: String(u.birthdate || ''), gender: String(u.gender || ''), region: String(u.region || ''), province: String(u.province || ''),
    city: String(u.city || ''), brgy: String(u.barangay || ''), status: String(u.accountStatus || 'active'), source: String(u.source || 'app'),
    inside: !!u.inside, created: u.createdAt ? date('c', Math.floor(int(u.createdAt) / 1000)) : '',
  };
  if (u.membershipType) m.type = String(u.membershipType);
  if (u.membershipExp) m.exp = String(u.membershipExp);
  return m;
}

/** Members = the documents in "users" with role member, keyed by member ID. */
// Only what the member lists need: profile photos (large) and other app fields are not downloaded here.
const MEMBER_FIELDS = ['memberId', 'firstName', 'lastName', 'email', 'phone', 'birthdate', 'gender', 'region', 'province', 'city', 'barangay',
  'accountStatus', 'source', 'inside', 'createdAt', 'membershipType', 'membershipExp', 'role'];
export async function members() {
  const out = {};
  let users;
  try { users = await db().listMasked('users', MEMBER_FIELDS); } catch (er) { users = await fetchPath('users'); }
  Object.keys(users).forEach((docId) => {
    const u = users[docId];
    if (!isObj(u) || (u.role || 'member') !== 'member') return;
    const m = member_from_user(docId, u);
    out[m.id] = m;
  });
  return out;
}
export async function member_doc(id) { return (await members())[id] || null; }

/** One member by ID without downloading every profile (fast path for camera scans). */
export async function member_by_id(id) {
  try {
    const rows = await db().queryEqual('users', 'memberId', id);
    for (const docId of Object.keys(rows)) {
      const u = rows[docId];
      if (isObj(u) && (u.role || 'member') === 'member') return member_from_user(docId, u);
    }
  } catch (er) { /* fall back to the full list */ }
  return (await members())[id] || null;            // older profiles without a memberId field
}

export function full_name(m) { return m ? e((m.fn || '') + ' ' + (m.ln || '')) : 'Unknown member'; }

export function member_status_pill(m) {
  if ((m.status || 'active') !== 'active') return '<span class="pill bad">Inactive</span>';
  if (!m.exp) return '<span class="pill">No plan yet</span>';
  const d = days_left(m.exp);
  if (d < 0) return '<span class="pill bad">Expired</span>';
  if (d <= 7) return '<span class="pill">Expires in ' + d + 'd</span>';
  return '<span class="pill ok">Active</span>';
}

export function new_member_id(all) {
  let id;
  do { id = 'FS-' + randChars('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 8); } while (all[id]);
  return id;
}

export function initials(m) { return (mb_substr(m.fn || '?', 0, 1) + mb_substr(m.ln || '', 0, 1)).toUpperCase(); }

/** Write the plan + expiry the app reads (users/{uid}: membershipType, membershipExp). */
export async function member_plan_set(mid, type, exp) {
  const m = await member_doc(mid);
  if (!m) return false;
  await track('users/' + m.doc, 'Member ' + mid, () => db().getReference('users/' + m.doc).update({ membershipType: type, membershipExp: exp }));
  clearLastRef();
  return true;
}
