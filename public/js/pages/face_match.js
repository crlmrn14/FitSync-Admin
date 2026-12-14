// Face check-in answers (was face_match.php). Called by the camera page through fetch('face_match.php').
//   act=auto      d   identify, and if it is a confident match check them IN right away (when face_auto is on)
//   act=identify  d   identify only (the desk then confirms)
//   act=confirm   id  check in a member the desk confirmed after "identify"
import { fmt_date, valid_member_id } from '../util.js';
import { db } from '../fs.js';
import { json_out } from '../app/page-response.js';
import { member_by_id } from '../features/members.js';
import {
  face_enabled, face_auto, face_enforce_consent, face_vector_ok, face_identify, face_photo_from_user,
  face_photo_src,
} from '../features/attendance/faces.js';
import { process_scan } from '../features/attendance/checkins.js';
import { audit } from '../features/reports/audit.js';

export async function handle(ctx) {
  if (!face_enabled()) json_out({ ok: false, match: false, msg: 'Face check-in is turned off.' }, 403);
  if (ctx.method !== 'POST') json_out({ ok: false, match: false, msg: 'Use POST.' }, 405);
  let act = String(ctx.POST.act || '');
  const card = async (id, m) => {
    m = m || (await member_by_id(id)) || {};
    const u = m.doc ? await db().getReference('users/' + m.doc).getValue() : null;   // just this member, not every profile
    const photo = face_photo_src(face_photo_from_user(u || {}));
    return { id, name: ((m.fn || '') + ' ' + (m.ln || '')).trim(), photo, plan: String(m.type || ''), exp: m.exp ? fmt_date(String(m.exp), 'M j, Y') : '' };
  };

  if (act === 'confirm') {
    const id = String(ctx.POST.id || '').trim().toUpperCase();
    const cm = valid_member_id(id) ? await member_by_id(id) : null;
    if (!cm) json_out({ ok: false, match: false, msg: 'Member not found.' }, 404);
    if (!(await face_enforce_consent(id))) json_out({ ok: true, match: false, msg: 'Face check-in is turned off for this member. Please scan the QR code.' });
    const [ok, msg] = await process_scan(id, true, 'face');
    json_out(Object.assign({ ok: true, match: true, checkedIn: ok, msg }, await card(id, cm)));
  }
  if (act !== 'auto' && act !== 'identify') json_out({ ok: false, match: false, msg: 'Unknown action.' }, 400);
  if (act === 'auto' && !face_auto()) act = 'identify';
  let d = null;
  try { d = JSON.parse(String(ctx.POST.d || '')); } catch (er) { d = null; }
  if (!face_vector_ok(d)) json_out({ ok: false, match: false, msg: 'Bad face data.' }, 400);

  const [id, dist, why] = await face_identify(d.map(Number));
  const fm = id !== '' ? await member_by_id(id) : null;
  if (id === '' || !fm) json_out({ ok: true, match: false, msg: why !== '' ? why : 'Face not recognised.', dist: Math.round(dist * 1000) / 1000 });
  if (!(await face_enforce_consent(id))) json_out({ ok: true, match: false, msg: 'Face check-in is turned off for this member. Please scan the QR code.' });
  if (act === 'identify') json_out(Object.assign({ ok: true, match: true, checkedIn: false, pending: true, dist: Math.round(dist * 1000) / 1000, msg: 'Recognised.' }, await card(id, fm)));

  const [ok, msg] = await process_scan(id, true, 'face');
  audit('face.match', id, 'distance ' + Math.round(dist * 1000) / 1000 + (ok ? ' · checked in' : ' · ' + msg.slice(0, 80))).catch(() => {});
  json_out(Object.assign({ ok: true, match: true, checkedIn: ok, dist: Math.round(dist * 1000) / 1000, msg }, await card(id, fm)));
}
