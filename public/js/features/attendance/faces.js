import { cfg } from '../../config.js';
import { member_by_id, members } from '../members.js';
import { audit } from '../reports/audit.js';
import { db, fetchPath } from '../../fs.js';
import { isObj, sha256hex, valid_member_id } from '../../util.js';

/* =====================================================================
 * Face recognition check-in (templates in faces/{memberId}; matching now happens in this browser)
 * ===================================================================== */
export function face_threshold() { const v = cfg('face_threshold'); return typeof v === 'number' ? Math.max(0.2, Math.min(0.7, v)) : 0.45; }
export function face_margin() { const v = cfg('face_margin'); return typeof v === 'number' ? Math.max(0, Math.min(0.3, v)) : 0.06; }
export function face_enabled() { return cfg('face_enabled') !== false; }
export function face_auto() { return cfg('face_auto') !== false; }
export function face_need_consent() { return cfg('face_require_consent') !== false; }
export function face_photo_fields() {
  const f = cfg('face_photo_fields');
  if (Array.isArray(f) && f.length) return f.map(String);
  return ['photoUrl', 'photoURL', 'profilePhotoUrl', 'profilePictureUrl', 'profilePicture', 'profilePic', 'profileImage', 'profileImageUrl', 'avatarUrl', 'avatar', 'imageUrl', 'image', 'photo'];
}
export function face_photo_from_user(u) {
  for (const k of face_photo_fields()) if (u && u[k] && typeof u[k] === 'string') return u[k].trim();
  return '';
}
/** A picture value the browser can show: data URL / https link as is, plain base64 turned into a JPEG data URL. */
export function face_photo_src(value) {
  if (!value) return '';
  if (/^data:image\//i.test(value) || /^https:\/\//i.test(value)) return value;
  if (/^[A-Za-z0-9+/=\s]{200,}$/.test(value)) return 'data:image/jpeg;base64,' + value.replace(/\s+/g, '');
  return '';
}
export async function face_photo_value(mid) {
  const m = (await members())[mid];
  if (!m) return '';
  const u = await db().getReference('users/' + m.doc).getValue();
  return isObj(u) ? face_photo_from_user(u) : '';
}
export async function face_photo_hash(value) {
  return value === '' ? '' : (await sha256hex(value.replace(/[?&]token=[^&]*/g, ''))).slice(0, 16);
}
export async function faces_all() {
  const out = {};
  const rows = await fetchPath('faces');
  Object.keys(rows).forEach((id) => { if (isObj(rows[id]) && valid_member_id(id)) out[id] = rows[id]; });
  return out;
}
export function face_vector_ok(d) {
  if (!Array.isArray(d) || d.length !== 128) return false;
  let sum = 0;
  for (const x of d) { if (typeof x !== 'number' || !isFinite(x) || Math.abs(x) > 2) return false; sum += x * x; }
  return sum > 0.01;
}
export function face_app_consent(u) {
  if (!isObj(u) || !('faceConsent' in u) || u.faceConsent === null) return null;
  return !!u.faceConsent;
}
export function face_has_consent(faceDoc, userDoc) {
  const app = face_app_consent(userDoc);
  if (app !== null) return app;
  return isObj(faceDoc) && !!faceDoc.consent;
}
let TPL = null;
/** Valid templates only, memberId => [128 numbers]. Kept for 2 minutes so each camera frame does not hit the database. */
export async function face_templates(fresh = false) {
  if (TPL && !fresh && Date.now() - TPL.t < 600000) return TPL.v;           // 10 minutes: faces rarely change during a shift
  const out = {};
  const users = await fetchPath('users');
  const docOf = {};
  Object.values(await members()).forEach((m) => { docOf[m.id] = m.doc; });
  const faces = await faces_all();
  Object.keys(faces).forEach((id) => {
    const f = faces[id], d = f.d;
    const u = docOf[id] && isObj(users[docOf[id]]) ? users[docOf[id]] : {};
    if (face_vector_ok(d) && (!face_need_consent() || face_has_consent(f, u))) out[id] = d.map(Number);
  });
  TPL = { t: Date.now(), v: out };
  return out;
}
export function faces_cache_clear() { TPL = null; }
export async function face_enforce_consent(mid, pre = null) {
  if (!face_need_consent()) return true;
  let faceDoc, userDoc;
  if (pre) { faceDoc = pre.faceDoc; userDoc = pre.userDoc; } else {
    faceDoc = await db().getReference('faces/' + mid).getValue();
    const m = await member_by_id(mid);
    userDoc = m ? await db().getReference('users/' + m.doc).getValue() : null;
  }
  faceDoc = isObj(faceDoc) ? faceDoc : {};
  userDoc = isObj(userDoc) ? userDoc : {};
  if (face_has_consent(faceDoc, userDoc)) return true;
  if (face_app_consent(userDoc) === false && faceDoc.d) {
    await db().getReference('faces/' + mid).getChild('d').remove();
    faces_cache_clear();
    await audit('face.consent.app_off', mid, 'member turned face check-in off in the app; template deleted');
  }
  return false;
}
export function face_best_match(probe, templates) {
  let best = { id: '', d: 9 }, second = 9;
  Object.keys(templates).forEach((id) => {
    const t = templates[id];
    let s = 0;
    for (let i = 0; i < 128; i++) { const x = probe[i] - t[i]; s += x * x; }
    const dist = Math.sqrt(s);
    if (dist < best.d) { second = best.d; best = { id, d: dist }; } else if (dist < second) second = dist;
  });
  return [best.id, best.d, second];
}
export async function face_identify(probe) {
  const t = await face_templates();
  if (!Object.keys(t).length) return ['', 0, 'No faces are enrolled yet.'];
  const [id, d, second] = face_best_match(probe, t);
  if (id === '' || d > face_threshold()) return ['', d, 'Face not recognised.'];
  if (Object.keys(t).length > 1 && second - d < face_margin()) return ['', d, 'Not sure which member this is. Please scan the QR code.'];
  return [id, d, ''];
}
export async function face_state(faceDoc, photoValue) {
  if (photoValue === '') return 'nophoto';
  if (!isObj(faceDoc) || !face_vector_ok(faceDoc.d)) return 'none';
  return String(faceDoc.src || '') === await face_photo_hash(photoValue) ? 'ok' : 'stale';
}
