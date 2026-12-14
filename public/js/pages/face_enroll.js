// Face ID management answers (was face_enroll.php, admin only). Called by the Face ID page through fetch('face_enroll.php').
import { db } from '../fs.js';
import { time, valid_member_id } from '../util.js';
import { json_out } from '../app/page-response.js';
import { is_admin, actor } from '../app/session.js';
import {
  face_enabled, face_app_consent, faces_cache_clear, face_need_consent, face_has_consent, face_vector_ok,
  face_photo_value, face_photo_hash,
} from '../features/attendance/faces.js';
import { members } from '../features/members.js';
import { audit } from '../features/reports/audit.js';

const out = (ok, msg, extra = {}, code = 200) => json_out(Object.assign({ ok, msg }, extra), code);

export async function handle(ctx) {
  if (!is_admin()) out(false, 'Only an administrator can manage Face ID.', {}, 403);
  if (!face_enabled()) out(false, 'Face check-in is turned off.', {}, 403);
  if (ctx.method !== 'POST') out(false, 'Use POST.', {}, 405);
  const P = ctx.POST;
  const act = String(P.act || ''), id = String(P.id || '').trim().toUpperCase();
  const mem = await members();
  if (!valid_member_id(id) || !mem[id]) out(false, 'Member not found.', {}, 404);
  const name = ((mem[id].fn || '') + ' ' + (mem[id].ln || '')).trim();
  const ref = db().getReference('faces/' + id);
  let doc = await ref.getValue();
  doc = doc && typeof doc === 'object' ? doc : {};

  if (act === 'consent') {
    const on = P.on === '1';
    if (on) {
      const u = await db().getReference('users/' + mem[id].doc).getValue();
      if (face_app_consent(u) === false) out(false, 'This member turned face check-in off in the app. They must switch it on there.', {}, 409);
      await ref.update({ consent: true, consent_at: time(), consent_by: actor() });
    } else {
      await ref.update({ consent: false, consent_at: time(), consent_by: actor() });
      if (doc.d) await ref.getChild('d').remove();
    }
    faces_cache_clear();
    await audit(on ? 'face.consent' : 'face.consent.withdraw', id, name);
    out(true, on ? 'Consent recorded' : 'Consent withdrawn and face data deleted');
  }
  if (act === 'remove') {
    await ref.remove();
    faces_cache_clear();
    await audit('face.remove', id, name);
    out(true, 'Face data deleted');
  }
  if (act === 'enroll') {
    const u = await db().getReference('users/' + mem[id].doc).getValue();
    if (face_need_consent() && !face_has_consent(doc, u)) out(false, 'Record the member\'s consent first.', {}, 400);
    let d = null;
    try { d = JSON.parse(String(P.d || '')); } catch (er) { d = null; }
    if (!face_vector_ok(d)) out(false, 'The face template is not valid.', {}, 400);
    const photo = await face_photo_value(id);
    if (photo === '') out(false, 'This member has no profile picture.', {}, 400);
    const hash = await face_photo_hash(photo);
    if (hash !== String(P.h || '')) out(false, 'The profile picture changed while enrolling. Reload and try again.', {}, 409);
    const row = { d: d.map(Number), src: hash, at: time(), by: actor(), ver: 1 };
    if (!('consent' in doc) && !face_need_consent()) row.consent = true;
    await ref.update(row);
    faces_cache_clear();
    await audit('face.enroll', id, name);
    out(true, name + ' enrolled');
  }
  out(false, 'Unknown action.', {}, 400);
}
