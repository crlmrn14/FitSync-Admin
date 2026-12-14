import { cfg } from '../../config.js';
import { db } from '../../fs.js';
import { hex2bytes, hmacSha256Hex, int, isObj, time } from '../../util.js';

/* =====================================================================
 * Live member QR (FSQ1.{memberId}.{step}.{signature}) - same as util/MemberQrCode.java in the app
 * ===================================================================== */
export const MEMBER_QR_STEP = 30, MEMBER_QR_GRACE = 10;
export function member_qr_parse(raw) {
  const m = String(raw).trim().match(/^FSQ1\.(FS-(?:[A-Z0-9]{8}|\d{4}-\d{3,6}))\.(\d{1,10})\.([0-9a-f]{20})$/);
  return m ? { id: m[1], step: int(m[2]), sig: m[3] } : null;
}
export async function member_qr_signature(memberId, step, secretHex) {
  return (await hmacSha256Hex(hex2bytes(secretHex), memberId + '.' + step)).slice(0, 20);
}
export function member_qr_required(m) { return cfg('qr_require_live') !== false && (m.source || 'app') === 'app'; }
export async function member_qr_verify(m, qr, now = time(), preloaded = null) {
  const doc = preloaded || await db().getReference('users/' + m.doc).getValue();
  const secret = isObj(doc) ? String(doc.qrSecret || '') : '';
  if (!/^[0-9a-f]{64}$/.test(secret)) return [false, 'This member has no secure QR set up yet. Ask them to open the QR in the FitSync app once while online.'];
  if ((await member_qr_signature(m.id, qr.step, secret)) !== qr.sig) return [false, 'This QR code is not valid for ' + m.id + '. Ask the member to open the live QR in the app.'];
  const start = qr.step * MEMBER_QR_STEP;
  if (now < start - MEMBER_QR_GRACE || now >= start + MEMBER_QR_STEP + MEMBER_QR_GRACE) {
    return [false, 'This QR code has expired (it is a screenshot or an old code). Ask the member to show the live QR in the app.'];
  }
  // used once only: claim this 30-second window in a transaction, so two desks cannot accept the same code
  const ok = await db().transact(async (read) => {
    const cur = await read('users/' + m.doc);
    const last = isObj(cur) ? int(cur.qrLastStep || 0) : 0;
    if (qr.step <= last) return { result: false, writes: [] };
    return { result: true, writes: [{ path: 'users/' + m.doc, fields: { qrLastStep: qr.step }, mask: ['qrLastStep'] }] };
  });
  if (!ok) return [false, 'This QR code was already used. Ask the member to wait for the next code (it changes every 30 seconds).'];
  return [true, ''];
}
