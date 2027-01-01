// FitSync Admin - staff sign-in with Firebase Authentication (REST, no SDK download needed).
//   step 1  email + password                 (accounts:signInWithPassword)
//   step 2  a sign-in link sent to that email (accounts:sendOobCode EMAIL_SIGNIN -> accounts:signInWithEmailLink)
// The signed-in session is kept in this browser (localStorage) and ends after the idle limit or the hard limit,
// exactly like the old PHP session. firestore.rules check the same staff list and the same hard limit.

import { CONFIG } from './config.js';

const IDTK = () => (CONFIG.authEndpoint || 'https://identitytoolkit.googleapis.com/v1').replace(/\/+$/, '');
const STK = () => CONFIG.tokenEndpoint || 'https://securetoken.googleapis.com/v1/token';
const KEY = 'fsa_session';

export function role_for_email(email) {
  const want = String(email || '').toLowerCase();
  for (const [mail, role] of Object.entries(CONFIG.admin_emails || {})) {
    if (mail.toLowerCase() === want) return role === 'staff' ? 'staff' : 'admin';
  }
  return null;
}

function store() { try { return window.localStorage; } catch (e) { return null; } }
function readJSON(k) { try { return JSON.parse(store().getItem(k) || 'null'); } catch (e) { return null; } }
function writeJSON(k, v) { try { if (v === null) store().removeItem(k); else store().setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }

export function session() { return readJSON(KEY); }
export function saveSession(s) { writeJSON(KEY, s); }
export function clearSession() { writeJSON(KEY, null); }

/** Claims inside a Firebase ID token (no verification needed here: Firestore verifies every token it receives). */
export function claims(tok) {
  try { return JSON.parse(atob(tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { return {}; }
}

async function post(url, body, form = false) {
  let res;
  try {
    res = await fetch(url, form
      ? { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (e) {
    const err = new Error('NETWORK'); err.code = 'NETWORK'; throw err;
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = String((j.error && j.error.message) || 'HTTP_' + res.status).split(' ')[0].split(':')[0];
    const err = new Error(code); err.code = code; throw err;
  }
  return j;
}

export function signInWithPassword(email, password) {
  return post(IDTK() + '/accounts:signInWithPassword?key=' + encodeURIComponent(CONFIG.apiKey), { email, password, returnSecureToken: true });
}
export function sendSignInLink(email, continueUrl) {
  return post(IDTK() + '/accounts:sendOobCode?key=' + encodeURIComponent(CONFIG.apiKey), { requestType: 'EMAIL_SIGNIN', email, continueUrl, canHandleCodeInApp: true });
}
export function signInWithEmailLink(email, oobCode) {
  return post(IDTK() + '/accounts:signInWithEmailLink?key=' + encodeURIComponent(CONFIG.apiKey), { email, oobCode });
}
export function sendPasswordReset(email) {
  return post(IDTK() + '/accounts:sendOobCode?key=' + encodeURIComponent(CONFIG.apiKey), { requestType: 'PASSWORD_RESET', email });
}
/** Firebase's own "verify your email" message, for the login this ID token belongs to. */
export function sendVerifyEmail(idToken) {
  return post(IDTK() + '/accounts:sendOobCode?key=' + encodeURIComponent(CONFIG.apiKey), { requestType: 'VERIFY_EMAIL', idToken });
}
export function resetPassword(oobCode, newPassword) {
  return post(IDTK() + '/accounts:resetPassword?key=' + encodeURIComponent(CONFIG.apiKey), newPassword === undefined ? { oobCode } : { oobCode, newPassword });
}

let refreshing = null;
async function refresh(s) {
  if (!refreshing) {
    refreshing = post(STK() + '?key=' + encodeURIComponent(CONFIG.apiKey), { grant_type: 'refresh_token', refresh_token: s.refreshToken }, true)
      .then((j) => {
        const cur = session();
        if (!cur) throw new Error('SIGNED_OUT');
        cur.idToken = j.id_token; cur.refreshToken = j.refresh_token; cur.exp = Date.now() + (parseInt(j.expires_in, 10) || 3600) * 1000;
        saveSession(cur);
        return cur.idToken;
      })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

/** A valid ID token for the signed-in staff member (refreshed when it is about to run out). */
export async function idToken() {
  const s = session();
  if (!s || !s.idToken) { const e = new Error('Your session ended. Please sign in again.'); e.code = 'SIGNED_OUT'; throw e; }
  if (Date.now() < (s.exp || 0) - 60000) return s.idToken;
  return refresh(s);
}
export async function forceRefresh() {
  const s = session();
  if (!s) throw new Error('Your session ended. Please sign in again.');
  return refresh(s);
}

/** A finished sign-in (both steps done): keep the session in this browser. */
export function startSession(tok, role) {
  const c = claims(tok.idToken);
  const now = Date.now();
  saveSession({
    email: String(c.email || tok.email || '').toLowerCase(), uid: c.user_id || tok.localId, role,
    idToken: tok.idToken, refreshToken: tok.refreshToken, exp: now + (parseInt(tok.expiresIn, 10) || 3600) * 1000,
    born: now, last: now, authTime: (c.auth_time || 0) * 1000,
  });
}

/** null when the session is fine, else why it ended. Touches "last" (unless polling). */
export function checkSession(touch = true) {
  const s = session();
  if (!s || !s.email) return 'none';
  const idle = (CONFIG.session_idle_minutes || 30) * 60000, max = (CONFIG.session_max_hours || 8) * 3600000;
  const now = Date.now();
  if (now - (s.last || 0) > idle || now - (s.born || 0) > max || role_for_email(s.email) === null) {
    clearSession();
    return 'expired';
  }
  if (touch) { s.last = now; saveSession(s); }
  return null;
}

/* ---------- "Trust this device" (no email link on this browser for N days) ---------- */
const TKEY = 'fsa_trust';
export function isTrustedDevice(email) {
  const t = readJSON(TKEY) || {};
  const r = t[String(email).toLowerCase()];
  return !!r && r > Date.now();
}
export function trustThisDevice(email) {
  const t = readJSON(TKEY) || {};
  t[String(email).toLowerCase()] = Date.now() + (CONFIG.twofa_trust_days || 30) * 86400000;
  writeJSON(TKEY, t);
}

/* ---------- the half-finished sign-in (password done, waiting for the email link) ---------- */
const PKEY = 'fsa_pending';
export function pending() {
  const p = readJSON(PKEY);
  if (p && Date.now() - (p.born || 0) > 60 * 60000) { writeJSON(PKEY, null); return null; }   // a link is valid for one hour
  return p;
}
export function setPending(p) { writeJSON(PKEY, p); }

/* ---------- approving a sign-in from another device (the emailed link) ----------
   The computer that typed the password waits. The link (opened on any phone or computer) signs that
   device in with the link, saves loginApprovals/{nonce} = { uid, email, at }, and stops there.
   The waiting computer sees the approval, refreshes its own token and finishes the sign-in. */
export async function refreshTok(refreshToken) {
  const j = await post(STK() + '?key=' + encodeURIComponent(CONFIG.apiKey), { grant_type: 'refresh_token', refresh_token: refreshToken }, true);
  return { idToken: j.id_token, refreshToken: j.refresh_token, expiresIn: j.expires_in };
}
function approvalUrl(nonce) {
  const ep = (CONFIG.firestoreEndpoint || 'https://firestore.googleapis.com').replace(/\/+$/, '');
  return ep + '/v1/projects/' + encodeURIComponent(CONFIG.projectId) + '/databases/' + (CONFIG.firestoreDatabase || '(default)')
    + '/documents/loginApprovals/' + encodeURIComponent(nonce);
}
export async function saveApproval(nonce, tok) {
  const c = claims(tok.idToken);
  const res = await fetch(approvalUrl(nonce) + '?currentDocument.exists=false', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok.idToken },
    body: JSON.stringify({ fields: { uid: { stringValue: String(c.user_id || tok.localId || '') },
      email: { stringValue: String(c.email || '').toLowerCase() }, at: { integerValue: String(Date.now()) } } }),
  }).catch(() => null);
  if (!res || !res.ok) { const err = new Error('APPROVAL_SAVE'); err.code = 'APPROVAL_SAVE'; throw err; }
}
/** The approval for this nonce, or null while it is not there yet. */
export async function readApproval(nonce, idTokenStr) {
  const res = await fetch(approvalUrl(nonce), { headers: { Authorization: 'Bearer ' + idTokenStr } }).catch(() => null);
  if (!res || !res.ok) return null;
  const j = await res.json().catch(() => null);
  const f = (j && j.fields) || {};
  return { uid: f.uid ? f.uid.stringValue : '', email: f.email ? f.email.stringValue : '', at: f.at ? parseInt(f.at.integerValue, 10) : 0 };
}
export async function deleteApproval(nonce, idTokenStr) {
  await fetch(approvalUrl(nonce), { method: 'DELETE', headers: { Authorization: 'Bearer ' + idTokenStr } }).catch(() => null);
}
