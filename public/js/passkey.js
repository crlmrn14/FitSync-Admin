// FitSync Admin - passkeys (free: WebAuthn in the browser, no server).
//   Create: after a finished sign-in, this device can save a passkey (Windows Hello PIN / fingerprint / face,
//           or the phone's own screen lock). Security keys are not offered.
//           Its PUBLIC key is kept in Firestore at passkeys/{credential id}.
//   Use:    "Use your passkey" on the sign-in pop-up. The browser asks for the fingerprint / face / PIN,
//           and the signature is checked here against the saved public key (WebCrypto).
// Passkeys belong to this website address (fitsync-0067.web.app); one made on localhost only works there.
import { CONFIG } from './config.js';

export function passkeySupported() {
  return !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
}

/* ---------- small helpers ---------- */
const enc = new TextEncoder();
export function b64u(buf) {
  const b = new Uint8Array(buf); let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(str) {
  const s = atob(String(str).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(str).length + 3) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function concat(a, b) { const o = new Uint8Array(a.length + b.length); o.set(a, 0); o.set(b, a.length); return o; }
async function sha256(buf) { return new Uint8Array(await crypto.subtle.digest('SHA-256', buf)); }
function same(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }

/** ECDSA signatures from authenticators are DER; WebCrypto wants raw r|s (32 + 32 bytes). */
function derToRaw(der) {
  let i = 2; if (der[1] & 0x80) i += der[1] & 0x7f;
  const part = () => { i++; const len = der[i++]; let v = der.slice(i, i + len); i += len; while (v.length > 32 && v[0] === 0) v = v.slice(1); const o = new Uint8Array(32); o.set(v, 32 - v.length); return o; };
  const r = part(), s = part();
  return concat(r, s);
}

/* ---------- Firestore (REST, with the waiting sign-in's own token) ---------- */
function root() {
  const ep = (CONFIG.firestoreEndpoint || 'https://firestore.googleapis.com').replace(/\/+$/, '');
  return ep + '/v1/projects/' + encodeURIComponent(CONFIG.projectId) + '/databases/' + (CONFIG.firestoreDatabase || '(default)') + '/documents';
}
function fields(o) {
  const f = {}; for (const [k, v] of Object.entries(o)) f[k] = typeof v === 'number' ? { integerValue: String(v) } : { stringValue: String(v) };
  return { fields: f };
}
function plain(doc) {
  const o = {}; for (const [k, v] of Object.entries((doc && doc.fields) || {})) o[k] = 'integerValue' in v ? Number(v.integerValue) : v.stringValue;
  return o;
}
/** This account's saved passkeys: [{ id, pub, alg, name, uid, ... }] */
export async function listPasskeys(uid, idToken) {
  const res = await fetch(root() + ':runQuery', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'passkeys' }], where: { fieldFilter: { field: { fieldPath: 'uid' }, op: 'EQUAL', value: { stringValue: uid } } } } }),
  });
  if (!res.ok) throw new Error('PASSKEY_LIST');
  const rows = await res.json();
  return (Array.isArray(rows) ? rows : []).filter((r) => r && r.document).map((r) => Object.assign({ id: r.document.name.split('/').pop() }, plain(r.document)));
}
async function savePasskey(id, data, idToken) {
  const res = await fetch(root() + '/passkeys/' + encodeURIComponent(id) + '?currentDocument.exists=false', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken }, body: JSON.stringify(fields(data)),
  });
  if (!res.ok) throw new Error('PASSKEY_SAVE');
}
async function touchPasskey(id, data, idToken) {
  const mask = Object.keys(data).map((k) => 'updateMask.fieldPaths=' + k).join('&');
  await fetch(root() + '/passkeys/' + encodeURIComponent(id) + '?' + mask, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken }, body: JSON.stringify(fields(data)),
  }).catch(() => null);
}

/* ---------- create a passkey on this device ---------- */
function deviceLabel() {
  const u = navigator.userAgent;
  const b = /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'Browser';
  const o = /Windows/.test(u) ? 'Windows' : /Android/.test(u) ? 'Android' : /iPhone|iPad/.test(u) ? 'iPhone/iPad' : /Mac OS/.test(u) ? 'Mac' : /Linux/.test(u) ? 'Linux' : '';
  return b + (o ? ' on ' + o : '');
}
export async function createPasskey({ uid, email, idToken }) {
  const existing = await listPasskeys(uid, idToken).catch(() => []);
  const cred = await navigator.credentials.create({ publicKey: {
    rp: { name: 'FitSync Admin · ' + (CONFIG.gym_name || ''), id: location.hostname },
    user: { id: enc.encode(uid), name: email, displayName: email },
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    // Only THIS device (Windows Hello PIN / fingerprint / face, or the phone's own screen lock). No security keys.
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
    hints: ['client-device'],
    excludeCredentials: existing.map((k) => ({ type: 'public-key', id: unb64u(k.id), transports: ['internal'] })),
    timeout: 120000, attestation: 'none',
  } });
  const r = cred.response;
  const pub = r.getPublicKey ? r.getPublicKey() : null;
  const alg = r.getPublicKeyAlgorithm ? r.getPublicKeyAlgorithm() : 0;
  if (!pub || (alg !== -7 && alg !== -257)) throw new Error('This browser cannot save a passkey for this site. Try Chrome, Edge or Safari.');
  await savePasskey(b64u(cred.rawId), { uid, email, pub: b64u(pub), alg, name: deviceLabel(), rp: location.hostname, createdAt: Date.now(), lastUsed: 0 }, idToken);
  try { localStorage.setItem('fs_pk_' + email, '1'); } catch (er) { /* ignore */ }
}

/* ---------- use a passkey (step 2 of sign-in) ---------- */
export async function usePasskey({ uid, email, idToken }) {
  const keys = (await listPasskeys(uid, idToken)).filter((k) => !k.rp || k.rp === location.hostname);
  if (!keys.length) { const er = new Error('NO_PASSKEY'); er.code = 'NO_PASSKEY'; throw er; }
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const cred = await navigator.credentials.get({ publicKey: {
    challenge, rpId: location.hostname, userVerification: 'required', timeout: 120000, hints: ['client-device'],
    // transports 'internal': ask this device only (Windows Hello / phone screen lock), never a security key
    allowCredentials: keys.map((k) => ({ type: 'public-key', id: unb64u(k.id), transports: ['internal'] })),
  } });
  const key = keys.find((k) => k.id === b64u(cred.rawId));
  if (!key) throw new Error('BAD_PASSKEY');
  const r = cred.response;
  const clientData = new Uint8Array(r.clientDataJSON), auth = new Uint8Array(r.authenticatorData), sig = new Uint8Array(r.signature);
  const cd = JSON.parse(new TextDecoder().decode(clientData));
  if (cd.type !== 'webauthn.get' || cd.challenge !== b64u(challenge) || cd.origin !== location.origin) throw new Error('BAD_PASSKEY');
  if (!same(auth.slice(0, 32), await sha256(enc.encode(location.hostname)))) throw new Error('BAD_PASSKEY');
  if ((auth[32] & 0x05) !== 0x05) throw new Error('BAD_PASSKEY');               // user present + verified (fingerprint / face / PIN)
  const signed = concat(auth, await sha256(clientData));
  let ok;
  if (Number(key.alg) === -7) {
    const k = await crypto.subtle.importKey('spki', unb64u(key.pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, derToRaw(sig), signed);
  } else {
    const k = await crypto.subtle.importKey('spki', unb64u(key.pub), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, sig, signed);
  }
  if (!ok) throw new Error('BAD_PASSKEY');
  await touchPasskey(key.id, { lastUsed: Date.now() }, idToken);
  try { localStorage.setItem('fs_pk_' + email, '1'); } catch (er) { /* ignore */ }
  return key;
}
