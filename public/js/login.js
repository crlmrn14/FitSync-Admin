// FitSync Admin - sign-in page (was login.php + includes/mfa_modal.php).
//   1. email + password (Firebase Authentication)
//      (an email that is not verified yet must be verified first: firestore.rules only accept verified staff emails)
//   2. a 6-digit verification code emailed by the gym's Google Apps Script (or "Tap Yes": an approval link, opened on any device)
//      ("Trust this device" skips step 2 on this browser for 30 days)
//   Forgot password: Firebase emails a reset link.

import { initOtpDialog } from './features/auth/otp-dialog.js';
import { initFeedback } from './ui/feedback.js';
import { CONFIG, cfg } from './config.js';
import {
  role_for_email, signInWithPassword, signInWithEmailLink, sendPasswordReset, sendVerifyEmail, resetPassword, startSession,
  checkSession, isTrustedDevice, trustThisDevice, pending, setPending, claims, saveApproval, refreshTok,
} from './auth.js';
import { e, valid_email, clean_text, randHex, sha256hex } from './util.js';
import { passkeySupported, createPasskey, usePasskey } from './passkey.js';
import {
  theme_css, theme_layers, theme_aside_class, theme_side_deco, theme_cached_with_image,
} from './features/appearance/theme.js';

const GENERIC = 'Wrong email or password, or this account is not allowed. Check them and try again.';
const SKEY = 'fs_login';

function state() { try { return JSON.parse(sessionStorage.getItem(SKEY) || '{}'); } catch (er) { return {}; } }
function setState(s) { try { sessionStorage.setItem(SKEY, JSON.stringify(s)); } catch (er) { /* ignore */ } }
function takeState() { const s = state(); try { sessionStorage.removeItem(SKEY); } catch (er) { /* ignore */ } return s; }
function takeFlash() { try { const f = JSON.parse(sessionStorage.getItem('fs_flash') || 'null'); sessionStorage.removeItem('fs_flash'); return f; } catch (er) { return null; } }

function mask_email(email) {
  const [u, d] = String(email).split('@');
  return (u ? u[0] : '') + '*'.repeat(Math.max(3, (u || '').length - 1)) + '@' + (d || '');
}
function nextUrl() {
  const n = new URLSearchParams(location.search).get('next') || '';
  return /^[a-z_]+\.html(\?[A-Za-z0-9=&%_.\-]*)?$/.test(n) ? n : 'index.html';
}
/** Where the emailed link opens. It carries the waiting sign-in's number and the email,
    so the link also works on a phone: there it only approves the sign-in. */
function linkUrl(p) {
  const u = new URL('login.html', location.href);
  if (p && p.nonce) { u.searchParams.set('ap', p.nonce); u.searchParams.set('em', p.email); }
  return u.href;
}
/** ap / em from the opened link (also when Firebase nests them inside continueUrl). */
function linkParams(params) {
  let ap = params.get('ap') || '', em = params.get('em') || '';
  const cu = params.get('continueUrl');
  if ((!ap || !em) && cu) { try { const q = new URL(cu).searchParams; ap = ap || q.get('ap') || ''; em = em || q.get('em') || ''; } catch (er) { /* ignore */ } }
  return { ap: /^[0-9a-f]{32}$/.test(ap) ? ap : '', em: String(em).toLowerCase() };
}
function errText(code) {
  if (code === 'NETWORK') return 'Could not reach Firebase. Check the internet connection and try again.';
  if (/TOO_MANY_ATTEMPTS/.test(code)) return 'Too many failed attempts. Try again in a few minutes.';
  if (/USER_DISABLED/.test(code)) return 'This account is disabled.';
  if (/OPERATION_NOT_ALLOWED/.test(code)) return 'Email-link sign-in is not turned on for this Firebase project yet (Authentication > Sign-in method > Email/Password > Email link).';
  if (/UNAUTHORIZED_DOMAIN|INVALID_CONTINUE_URI/.test(code)) return 'This website address is not on the authorized domains list in Firebase Authentication.';
  if (/INVALID_OOB_CODE|EXPIRED_OOB_CODE/.test(code)) return 'That link is not valid any more. Sign in again to get a new one.';
  return '';
}

async function audit(action, target, detail = '') {
  try { const { audit: a } = await import('./features/reports/audit.js'); await a(action, target, detail); } catch (er) { /* best effort */ }
}

let wantPk = false;                                      // "Set up a passkey" was chosen: always show the offer after this sign-in
let offering = false;                                    // set while this tab finishes (audit, passkey offer): the waiting checks must not leave

/** Both steps done: keep the session and open the site. */
async function finish(tok, role, trust, twofa) {
  offering = true;                                       // this tab finishes the sign-in itself: the waiting checks must not jump ahead
  try { const pp = pending(); if (pp && pp.wantPk) wantPk = true; } catch (er) { /* ignore */ }
  const email = String(claims(tok.idToken).email || tok.email || '').toLowerCase();
  startSession(tok, role);
  if (trust) trustThisDevice(email);
  setPending(null);
  // The activity log is written in the background: the sign-in never waits more than ~1.5 s for it
  // (a slow first connection used to leave the page "loading" although the sign-in had already worked).
  const logged = (async () => { await audit('login', email, role); if (twofa !== undefined) await audit('login.2fa_ok', email, twofa); })();
  await Promise.race([logged, new Promise((ok) => setTimeout(ok, 1500))]);
  if (twofa !== undefined && !/passkey/.test(twofa) && passkeySupported() && (wantPk || !pkKnown(email))) { await passkeyOffer(tok, email); return; }
  location.replace(nextUrl());
}

/* ---------- passkeys ---------- */
function pkKnown(email) { try { return !!localStorage.getItem('fs_pk_' + email); } catch (er) { return true; } }

/** After a sign-in by code or email: offer to save a passkey on this device (one time; "Not now" is remembered). */
function passkeyOffer(tok, email) {
  offering = true;
  return new Promise(() => {
    const uid = claims(tok.idToken).user_id || tok.localId;
    document.body.innerHTML = '<div class="dim" style="position:static;min-height:100vh"><div class="modal mfa"><div class="mh"><h2>Use a passkey next time?</h2></div><div class="mb mfa-c">'
      + '<div class="pk-ring"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="7.5" cy="16.5" r="4.5"/><circle cx="6.2" cy="17.8" r="1" fill="currentColor" stroke="none"/><path d="M10.8 13.2 20.5 3.5M16.5 7.5l3 3M13.8 10.2l2.2 2.2"/></svg></div>'
      + '<p class="lead">Sign in faster on this device</p><p class="sub2">Save a passkey and next time use your fingerprint, face or PIN instead of waiting for an email.</p>'
      + '<p class="msg bad" role="alert" id="pk-msg" style="margin:8px 0 0" hidden></p>'
      + '<button class="btn" type="button" id="pk-make">Create a passkey</button><button class="btn gh" type="button" id="pk-skip">Not now</button></div></div></div>';
    const go = () => location.replace(nextUrl());
    document.getElementById('pk-skip').onclick = go;
    document.getElementById('pk-make').onclick = async () => {
      const b = document.getElementById('pk-make'), msg = document.getElementById('pk-msg');
      b.disabled = true; msg.hidden = true;
      try {
        await createPasskey({ uid, email, idToken: tok.idToken });
        await audit('passkey.create', email);
        go();
      } catch (er) {
        b.disabled = false;
        msg.textContent = er && er.name === 'NotSupportedError' ? 'This device has no screen lock for passkeys. On Windows: Settings > Accounts > Sign-in options > PIN (Windows Hello) > Set up. On a phone: turn on a screen lock. Then try again.'
          : er && er.name === 'NotAllowedError' ? 'The passkey was not saved (cancelled or timed out). If Windows did not ask for a PIN, set up Windows Hello first: Settings > Accounts > Sign-in options > PIN.'
          : er && er.name === 'InvalidStateError' ? 'This device already has a passkey for this account.' : (er && er.message && !/^PASSKEY_/.test(er.message) ? er.message : 'Could not save the passkey. Try again, or choose Not now.');
        msg.hidden = false;
      }
    };
  });
}

/** "Use your passkey": check the fingerprint / face / PIN against a passkey saved for this account. */
async function passkeySignIn() {
  const p = pending();
  const btn = document.getElementById('pk-go'), msg = document.getElementById('pk-msg'), wait = document.getElementById('pk-wait');
  if (!p || !btn) return;
  const say = (t) => { msg.textContent = t; msg.hidden = false; wait.hidden = true; btn.disabled = false; };
  if (!passkeySupported()) { say('This browser cannot use passkeys here. Choose another way to sign in.'); return; }
  btn.disabled = true; msg.hidden = true; wait.hidden = false;
  try {
    const t = await freshTok(p);
    await usePasskey({ uid: t.localId, email: p.email, idToken: t.idToken });
    const fresh = Object.assign(await refreshTok(t.refreshToken), { localId: t.localId, email: p.email });
    await finish(fresh, p.role, !!p.trust, (p.trust ? 'trusted device · ' : '') + 'passkey');
  } catch (er) {
    if (er && er.code === 'NO_PASSKEY') {
      say('No passkey is saved for this account on this device yet. Set one up: verify with a code once, then confirm with your fingerprint, face or PIN.');
      const su = document.getElementById('pk-setup'); if (su) su.hidden = false;
      try { const q = pending(); if (q) { q.wantPk = true; setPending(q); } } catch (e2) { /* ignore */ }
    }
    else if (er && er.name === 'NotAllowedError') {
      say('No passkey was used (cancelled, timed out, or this device has no passkey for this account). Try again, or set one up.');
      const su = document.getElementById('pk-setup'); if (su) su.hidden = false;
      try { const q = pending(); if (q) { q.wantPk = true; setPending(q); } } catch (e2) { /* ignore */ }
    }
    else say('That passkey did not work. Try again, or choose another way.');
  }
}

/* ---------- the opened email link (mode=signIn) / reset link (mode=resetPassword) ---------- */
async function landing(params) {
  const mode = params.get('mode'), oob = params.get('oobCode');
  if (mode === 'resetPassword' && oob) {
    try { await resetPassword(oob); setState({ fpShow: 'fp3', fpCode: oob }); }
    catch (er) { setState({ fpShow: 'fp1', error: errText(er.code) || 'That reset link is not valid or has expired. Request a new one.' }); }
    location.replace('login.html');
    return true;
  }
  if (mode !== 'signIn' || !oob) return false;
  const { ap, em: linkEmail } = linkParams(params);
  const p = pending();

  // Same browser that typed the password: finish the sign-in here.
  if (p && (!ap || !p.nonce || p.nonce === ap)) {
    try {
      const tok = await signInWithEmailLink(p.email, oob);
      const em = String(claims(tok.idToken).email || '').toLowerCase();
      if (em !== p.email || role_for_email(em) === null) throw Object.assign(new Error('x'), { code: 'NOT_ALLOWED' });
      if (p.nonce) { try { await saveApproval(p.nonce, tok); } catch (er) { /* other tabs follow the session anyway */ } }
      await finish(tok, p.role, !!p.trust, p.trust ? 'trusted device' : '');
    } catch (er) {
      setState({ show: 'chooser', error: errText(er.code) || 'That sign-in link did not work. Please try again.' });
      location.replace('login.html');
    }
    return true;
  }

  // Another device (for example the phone with the email): only approve. No sign-in here.
  history.replaceState(null, '', 'login.html');
  if (!ap || !valid_email(linkEmail) || role_for_email(linkEmail) === null) {
    document.body.innerHTML = approveCard('Open the link on the sign-in computer', 'This link finishes a sign-in that was started in another browser. Open the email on the computer where you typed your password, or sign in here again.', false);
    return true;
  }
  try {
    const tok = await signInWithEmailLink(linkEmail, oob);
    const em = String(claims(tok.idToken).email || '').toLowerCase();
    if (em !== linkEmail) throw Object.assign(new Error('x'), { code: 'NOT_ALLOWED' });
    await saveApproval(ap, tok);
    document.body.innerHTML = approveCard('Sign-in approved', 'Go back to your computer. It continues by itself in a few seconds. You can close this page.', true, 'Approved for ' + mask_email(em));
  } catch (er) {
    const why = /INVALID_OOB_CODE|EXPIRED_OOB_CODE/.test(er.code || '') ? 'This link was already used or has expired. Sign in again on your computer to get a new one.'
      : 'We could not approve this sign-in. Check the internet connection, or sign in again on your computer to get a new link.';
    document.body.innerHTML = approveCard('Link not approved', why, false);
  }
  return true;
}

function approveCard(title, text, ok, lead) {
  const icon = ok ? '<div class="done-ic"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></div>'
    : '<div class="shield" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/></svg></div>';
  return '<div class="dim" style="position:static;min-height:100vh"><div class="modal mfa"><div class="mh"><h2>' + e(title) + '</h2></div><div class="mb mfa-c">'
    + icon + '<p class="lead">' + e(lead || title) + '</p><p class="sub2">' + e(text) + '</p>' + (ok ? '' : '<a class="btn" href="login.html">Go to sign in</a>') + '</div></div></div>';
}

/** The staff email is not verified yet. It takes the chooser's place in the pop-up, so no step 2 option shows until it is. */
function verifyScreen(p, m, error, info) {
  const wait = Math.max(0, Math.ceil((30000 - (Date.now() - (p.verifyAt || 0))) / 1000));
  const label = p.verifyAt ? 'Resend verification email' : 'Send verification email';
  return '<div class="mfa-screen mfa-c" data-screen="chooser" data-title="Verify your email"><div class="shield" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg></div>'
    + '<p class="lead">This staff email is not verified yet</p><div class="mailto">' + e(m) + '</div>'
    + '<p class="sub2">Send the verification email, open the link in it on any device, then come back here to finish signing in. Check your spam folder if you don\'t see it.</p>'
    + (error ? '<p class="msg bad" role="alert" style="margin:0 0 10px">' + e(error) + '</p>' : '')
    + (info ? '<p class="msg ok" role="status" style="margin:0 0 10px">' + e(info) + '</p>' : '')
    + '<form method="post" id="verify-send"><button class="btn' + (p.verifyAt ? ' gh' : '') + '" type="submit" id="otp-resend" data-wait="' + wait + '" data-label="' + label + '">' + label + '</button></form>'
    + '<form method="post" id="verify-check"><button class="btn' + (p.verifyAt ? '' : ' gh') + '" type="submit">I opened the link</button></form>'
    + '<button class="link" type="submit" form="otp-cancel">Back to sign in</button></div>';
}

/* ---------- page ---------- */
function render(st, theme) {
  const p = pending();
  const gym = e(cfg('gym_name'));
  const f = takeFlash();
  let error = st.error || '', info = st.info || '';
  if (f) { if (f[1] === 'ok') info = info || f[0]; else error = error || f[0]; }
  const show = st.show || 'chooser';
  const fpStart = st.fpShow || '';
  const fpEmail = st.fpEmail || '';
  const m = p ? mask_email(p.email) : '';
  const trustDays = int(cfg('twofa_trust_days') || 30);

  const ended = /session ended/i.test(error);
  const ICO = (d) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';
  let h = theme_layers(theme) + '<section class="rd-login"><div class="hero2' + theme_aside_class(theme) + '">' + theme_side_deco(theme)
    + '<div class="s1" aria-hidden="true"></div><div class="s2" aria-hidden="true"></div>'
    + '<div class="brand"><span class="ap"><img src="assets/logo.png" alt=""></span><div><b>' + gym + '</b><span>Front-desk console</span></div></div>'
    + '<h2><span>Check in.</span> <span class="y">Train.</span> <span>Repeat.</span></h2></div>'
    + '<div class="side"><form method="post" id="login-main" autocomplete="on" aria-labelledby="login-h">'
    + '<div><div class="kick"><span class="rd-lab">Staff access</span><i></i><span class="rd-lab">Step 1 of 2</span></div>'
    + '<h1 id="login-h">Sign <em>in</em></h1><p class="rd-sub" style="margin-top:8px">Use your ' + gym + ' staff email and password.</p></div>'
    + (error && !p ? (ended
      ? '<div class="rd-note" role="status">' + ICO('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>') + '<div><b>Your session ended</b><span class="s">For safety you were signed out. Please sign in again.</span></div></div>'
      : '<div class="rd-note bad" role="alert">' + ICO('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16v.5"/>') + '<div><b>Could not sign in</b><span class="s" style="color:#ffc9c2">' + e(error) + '</span></div></div>') : '')
    + (info && !p ? '<div class="rd-note ok" role="status">' + ICO('<path d="M20 6L9 17l-5-5"/>') + '<div>' + e(info) + '</div></div>' : '')
    + '<div class="rd-f"><label for="email">Email</label><div class="rd-icin">' + ICO('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>')
    + '<input id="email" name="email" type="email" required maxlength="160" autocomplete="username" placeholder="name@gmail.com" value="' + e(p ? p.email : (st.email || '')) + '"></div></div>'
    + '<div class="rd-f"><div class="rd-fl"><label for="password" style="margin:0">Password</label><a href="#" data-open="fp1">Forgot password?</a></div><div class="rd-icin">'
    + ICO('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>')
    + '<input id="password" name="password" type="password" required maxlength="200" autocomplete="current-password" style="padding-right:52px">'
    + '<button class="eye" type="button" id="pw-eye" aria-label="Show password" aria-pressed="false">' + ICO('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>') + '</button></div></div>'
    + '<button class="rd-btn w" style="font-size:16px">Log in' + ICO('<path d="M5 12h14M13 6l6 6-6 6"/>') + '</button>'
    + (CONFIG.twofa_enabled ? '<div class="next"><span class="ic">' + ICO('<path d="M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5z"/><path d="M9 12l2 2 4-4"/>') + '</span><div><b>Next: prove it\'s you</b>A 6-digit code by email, your passkey, or a Yes prompt on your phone.</div></div>' : '')
    + '</form><p class="legal">' + ICO('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>') + 'Authorized staff only. Activity on this system is logged.</p></div></section>';

  // the pop-up (same screens as before)
  h += '<div class="dim" id="mfa" role="dialog" aria-modal="true" aria-labelledby="mfa-title" data-live="1"'
    + (p ? ' data-pending="1" data-start="' + e(show) + '"' : ' hidden') + (fpStart ? ' data-open-now="' + e(fpStart) + '"' : '') + '><div class="modal mfa">'
    + '<div class="mh"><button class="mx" id="mfa-back" type="button" aria-label="Back"><svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19"/></svg></button><h2 id="mfa-title">Choose how to sign in</h2></div><div class="mb">';
  if (p && p.unverified) h += verifyScreen(p, m, error, info);
  else if (p) {
    h += '<div class="mfa-screen" data-screen="chooser" data-title="Choose how to sign in"><div class="mfa-who"><i>' + e(p.email.slice(0, 2).toUpperCase()) + '</i>' + e(m) + '</div>'
      + (error && show === 'chooser' ? '<p class="msg bad" role="alert" style="margin:2px 0 10px;text-align:left">' + e(error) + '</p>' : '')
      + '<p class="lead">Choose how you want to sign in:</p>'
      + '<button class="mfa-opt" type="button" data-go="passkey"><span class="ic"><svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 10.5-6"/><circle cx="18" cy="15" r="2.5"/><path d="M18 17.5V22l1.6-1.3L18 19.4"/></svg></span><span class="tx"><b>Use your passkey</b></span><svg class="go" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>'
      + '<button class="mfa-opt" type="submit" form="tap-device-form"><span class="ic"><svg viewBox="0 0 24 24"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M9.7 11.5l1.8 1.8 2.9-3.1"/></svg></span><span class="tx"><b>Tap <u style="text-decoration:none;color:var(--yel)">Yes</u> on your phone or tablet</b><small>We\'ll email a Yes / No prompt to ' + e(m) + '</small></span><svg class="go" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>'
      + '<button class="mfa-opt" type="submit" form="email-code-form"><span class="ic"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg></span><span class="tx"><b>Get a verification code at ' + e(m) + '</b><small>Sent to your email · Expires in 10 minutes</small></span><svg class="go" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>'
      + '<button class="mfa-opt" type="submit" form="tap-email-form"><span class="ic"><svg viewBox="0 0 24 24"><rect x="2.5" y="5" width="13" height="10" rx="2"/><path d="m2.8 6.5 6.2 4.5 6.2-4.5"/><rect x="15" y="10" width="6.5" height="11" rx="1.5"/><path d="M17 17.5h2.5"/></svg></span><span class="tx"><b>Tap <u style="text-decoration:none;color:var(--yel)">Yes</u> on the device your recovery email is signed into</b><small>We\'ll email an approval request to your recovery email</small></span><svg class="go" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>'
      + '<button class="mfa-opt another" type="button" data-go="another"><span class="ic"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.5M12 16.6v.01"/></svg></span><span class="tx"><b>Try another way</b><small>Can\'t use any of these? Get back into your account</small></span><svg class="go" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button></div>'
      + '<div class="mfa-screen mfa-c" data-screen="passkey" data-title="Use your passkey" hidden><div class="pk-ring"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="7.5" cy="16.5" r="4.5"/><circle cx="6.2" cy="17.8" r="1" fill="currentColor" stroke="none"/><path d="M10.8 13.2 20.5 3.5M16.5 7.5l3 3M13.8 10.2l2.2 2.2"/></svg></div>'
      + '<p class="lead">Use your passkey to continue</p><p class="sub2" id="pk-sub">Use the fingerprint, face or PIN you set up on this device.</p>'
      + '<p class="msg bad" role="alert" id="pk-msg" style="margin:8px 0 0" hidden></p>'
      + '<div class="wait" id="pk-wait" hidden><i></i><i></i><i></i><span>Waiting for your device…</span></div><button class="btn" type="button" id="pk-go">Continue with passkey</button><button class="btn gh" type="submit" form="email-code-form" id="pk-setup" hidden>Set up a passkey (verify with a code first)</button><button class="link" type="button" data-go="another">Try another way</button></div>'
      // the verification code screen (same as the PHP version)
      + '<div class="mfa-screen mfa-c" data-screen="emailcode" data-title="Verification code" hidden><div class="shield" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg></div>'
      + '<p class="lead">We want to make sure it\'s you. Enter the code we sent to your email:</p><div class="mailto">' + e(m) + '</div>'
      + (p.devCode ? '<p class="msg bad" role="status" style="margin:-6px 0 12px">DEV (localhost only): email is not set up, your code is <b>' + e(p.devCode) + '</b></p>' : '')
      + (error && show === 'emailcode' ? '<p class="msg bad" role="alert" style="margin:-6px 0 12px">' + e(error) + '</p>' : '')
      + (info && show === 'emailcode' ? '<p class="msg ok" role="status" style="margin:-6px 0 12px">' + e(info) + '</p>' : '')
      + '<form method="post" id="otp-form" autocomplete="off">'
      + '<input class="code" id="otp" name="code" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="Enter 6-digit Code" autocomplete="one-time-code" aria-label="6-digit code" required>'
      + '<label class="trust"><input type="checkbox" name="trust" value="1" id="trust" ' + (p.trust === false ? '' : 'checked') + '><span><b>Trust this device for ' + trustDays + ' days</b><small>You won\'t be asked for a code again when you log in from this browser.</small></span></label>'
      + ((p.sends || 0) < 6 ? '<button class="link" id="otp-resend" form="email-code-form" data-wait="' + Math.max(0, Math.ceil((30000 - (Date.now() - (p.code && p.code.at || 0))) / 1000)) + '" data-label="Resend Code">Resend Code</button>' : '')
      + '<button class="btn" id="otp-verify" type="submit" disabled>Verify</button>'
      + '<button class="btn gh" type="button" data-go="another">Try another way</button>'
      + '<button class="btn gh" form="otp-cancel">Back to sign in</button></form></div>'
      // 2. Tap Yes on your phone or tablet: a Yes / No email to the account email
      + '<div class="mfa-screen mfa-c" data-screen="tapyes" data-title="Check your phone" hidden><div class="phone"><div class="q">Are you<br>signing in?</div><span class="y">Yes</span><span class="n">No, it\'s not me</span></div>'
      + '<p class="lead">Tap <b style="color:var(--yel)">Yes</b> on your phone or tablet</p><div class="mailto">' + e(m) + '</div>'
      + '<p class="sub2">We emailed a Yes / No prompt to this account. Open it on your phone or tablet, tap Review sign-in, then tap Yes if it shows this number:</p>'
      + '<div class="num-match">' + e(String((p.kind === 'tapyes' && p.ask && p.ask.num) || '--')) + '</div>'
      + (p.kind === 'tapyes' && p.ask && p.ask.dev ? '<p class="msg bad" role="status" style="margin:8px 0 0">DEV (localhost only): the mailer is not set up. <a href="' + e(p.ask.dev) + '" target="_blank" rel="noopener" style="color:inherit">Open the approval page</a></p>' : '')
      + (error && show === 'tapyes' ? '<p class="msg bad" role="alert" style="margin:8px 0 0">' + e(error) + '</p>' : '')
      + '<div class="wait"><i></i><i></i><i></i><span>Waiting for approval…</span></div>'
      + '<button class="btn gh" type="submit" form="tap-device-form">Resend prompt</button><button class="link" type="button" data-go="another">Try another way</button></div>'
      // 4. Tap Yes on the device your recovery email is signed into: the same Yes / No email, sent to the recovery email
      + '<div class="mfa-screen mfa-c" data-screen="recemail" data-title="Check your email" hidden><div class="phone mail"><div class="q">Approve<br>sign-in?</div><span class="y">Yes</span><span class="n">No, it\'s not me</span></div>'
      + '<p class="lead">Tap <b style="color:var(--yel)">Yes</b> on the device your recovery email is signed into</p><div class="mailto">' + e((p.kind === 'recemail' && p.ask && p.ask.to) || 'your recovery email') + '</div>'
      + '<p class="sub2">We emailed an approval request. Open it on that device, tap Yes, and check it shows this number:</p>'
      + '<div class="num-match">' + e(String((p.kind === 'recemail' && p.ask && p.ask.num) || '--')) + '</div>'
      + (p.kind === 'recemail' && p.ask && p.ask.dev ? '<p class="msg bad" role="status" style="margin:8px 0 0">DEV (localhost only): the mailer is not set up. <a href="' + e(p.ask.dev) + '" target="_blank" rel="noopener" style="color:inherit">Open the approval page</a></p>' : '')
      + (error && show === 'recemail' ? '<p class="msg bad" role="alert" style="margin:8px 0 0">' + e(error) + '</p>' : '')
      + '<div class="wait"><i></i><i></i><i></i><span>Waiting for approval…</span></div>'
      + '<button class="btn gh" type="submit" form="tap-email-form">Resend email</button><button class="link" type="button" data-go="another">Try another way</button></div>';
  }
  h += '<div class="mfa-screen" data-screen="another" data-title="Try another way" hidden><p class="lead" style="margin-bottom:4px">Can\'t use any of those? Let\'s get you back into your account.</p>'
    + '<button class="mfa-opt" type="button" data-go="findacct"><span class="ic"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg></span><span class="tx"><b>I forgot which account I used</b><small>Find your account with a recovery email or phone</small></span><svg class="go" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>'
    + '<button class="mfa-opt" type="button" data-go="fp1"><span class="ic"><svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 15v2"/></svg></span><span class="tx"><b>I forgot my password</b><small>Reset it with a link sent to your email</small></span><svg class="go" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>'
    + '<button class="link" type="button" ' + (p ? 'data-go="chooser"' : 'data-close') + '>Back to sign-in options</button></div>'
    + '<div class="mfa-screen mfa-c" data-screen="findacct" data-title="Find your account" hidden><div class="shield" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg></div>'
    + '<p class="lead">Enter the recovery email or phone number linked to your account</p><div style="text-align:left"><label for="fa">Recovery email or phone</label><input id="fa" type="text" placeholder="name@email.com or 09•• ••• ••34" autocomplete="off"></div>'
    + '<button class="btn" type="button" data-go="found">Find my account</button><button class="link" type="button" data-go="another">Back</button></div>'
    + '<div class="mfa-screen mfa-c" data-screen="found" data-title="Account found" hidden><div class="done-ic"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></div><p class="lead">We found an account</p>'
    + '<div class="mfa-who" style="margin:10px auto 0"><i>AD</i>ad•••@fitsync.ph</div><p class="sub2">Is this your account? Continue to sign in, or reset the password if you don\'t remember it.</p>'
    + '<button class="btn" type="button" data-close>Continue to sign in</button><button class="btn gh" type="button" data-go="fp1">Forgot password</button></div>'
    + '<div class="mfa-screen mfa-c" data-screen="fp1" data-title="Forgot password" hidden><div class="shield" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 15v2"/></svg></div>'
    + '<p class="lead">Forgot your password?</p><p class="sub2">Enter your account email and we\'ll send you a link to reset it.</p>'
    + (fpStart === 'fp1' && error ? '<p class="msg bad" role="alert" style="margin:0 0 10px">' + e(error) + '</p>' : '')
    + '<form method="post" id="fp-send" autocomplete="off"><div style="text-align:left"><label for="fpe">Email</label><input id="fpe" name="fp_email" type="email" required maxlength="160" placeholder="you@example.com" autocomplete="off" value="' + e(fpEmail) + '"></div><button class="btn" type="submit">Send reset link</button></form>'
    + '<button class="link" type="button" data-back-login>Back to sign in</button></div>'
    + '<div class="mfa-screen mfa-c" data-screen="fp2" data-title="Check your email" hidden><div class="shield" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg></div>'
    + '<p class="lead">If this is a registered login, a reset link is on its way to</p><div class="mailto">' + e(mask_email(fpEmail)) + '</div>'
    + (fpStart === 'fp2' && error ? '<p class="msg bad" role="alert" style="margin:0 0 10px">' + e(error) + '</p>' : '')
    + '<p class="sub2">Open the email and tap the link. Check your spam folder if you don\'t see it.</p>'
    + '<form method="post" id="fp-resend"><button class="link" type="submit">Resend email</button></form>'
    + '<button class="link" type="button" data-go="fp1" style="margin-top:6px">Use a different email</button><button class="link" type="button" data-back-login style="margin-top:6px">Back to sign in</button></div>'
    + '<div class="mfa-screen" data-screen="fp3" data-title="Create new password" hidden><form method="post" id="fp-reset" autocomplete="off">'
    + '<p class="lead" style="margin-bottom:2px">Choose a strong password you don\'t use anywhere else.</p>'
    + (fpStart === 'fp3' && error ? '<p class="msg bad" role="alert" style="margin:6px 0">' + e(error) + '</p>' : '')
    + '<label for="np1">New password</label><div class="pw"><input id="np1" name="np1" type="password" required minlength="8" maxlength="128" autocomplete="new-password" data-pw><button class="eye" type="button" aria-label="Show password" data-eye><svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></button></div>'
    + '<div class="meter" id="meter"><i></i><i></i><i></i><i></i></div><div class="meter-l" id="meter-l">Use at least 8 characters</div>'
    + '<ul class="req" id="req"><li data-r="len">At least 8 characters</li><li data-r="mix">Upper and lower case letters</li><li data-r="num">A number or symbol</li></ul>'
    + '<label for="np2">Confirm password</label><div class="pw"><input id="np2" name="np2" type="password" required maxlength="128" autocomplete="new-password"></div>'
    + '<button class="btn" type="submit">Update password</button></form></div>'
    + '<div class="mfa-screen mfa-c" data-screen="fp4" data-title="Password updated" hidden><div class="done-ic"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></div>'
    + '<p class="lead">Your password was updated</p><p class="sub2">You can now sign in with your new password.</p><button class="btn" type="button" data-back-login>Back to sign in</button></div>'
    + '</div></div></div>';
  if (p) {
    h += '<form method="post" id="otp-cancel" hidden></form><form method="post" id="email-code-form" hidden></form><form method="post" id="tap-email-form" hidden></form><form method="post" id="tap-device-form" hidden></form>';
  }
  return h;
}
function int(v) { const n = parseInt(v, 10); return isNaN(n) ? 0 : n; }

function busy(form, on) { (form ? form.querySelectorAll('button') : []).forEach((b) => { b.disabled = on; }); }

async function onSubmit(ev) {
  const f = ev.target;
  if (!(f instanceof HTMLFormElement) || ev.defaultPrevented) return;
  ev.preventDefault();
  const st = state();
  const id = f.id;

  if (id === 'login-main') {
    const email = clean_text(f.email.value, 160).toLowerCase(), pass = f.password.value;
    if (!valid_email(email) || pass === '' || pass.length > 200) { setState({ error: GENERIC, email }); location.reload(); return; }
    busy(f, true);
    let tok;
    try { tok = await signInWithPassword(email, pass); } catch (er) {
      setState({ error: errText(er.code) || GENERIC, email }); location.reload(); return;
    }
    const role = role_for_email(email);
    if (role === null) { setState({ error: GENERIC, email }); location.reload(); return; }
    const verified = claims(tok.idToken).email_verified === true;
    if (verified && (!CONFIG.twofa_enabled || isTrustedDevice(email))) { await finish(tok, role, false); return; }
    // Keep this browser's password sign-in until the emailed link approves it (here or on a phone).
    setPending({ email, role, unverified: !verified, born: Date.now(), nonce: randHex(16),         // trust: only when "Trust this device" is ticked on the code screen
      tok: { idToken: tok.idToken, refreshToken: tok.refreshToken, expiresIn: tok.expiresIn, localId: tok.localId, email } });
    setState({ show: 'chooser' });
    location.reload();
    return;
  }
  if (id === 'otp-cancel') { setPending(null); setState({}); location.replace('login.html'); return; }
  if (id === 'verify-send') {
    const p = pending();
    if (!p) { location.reload(); return; }
    if (p.verifyAt && Date.now() - p.verifyAt < 30000) { setState({ error: 'Please wait a few seconds before asking for another email.' }); location.reload(); return; }
    busy(f, true);
    try {
      const t = await freshTok(p);
      await sendVerifyEmail(t.idToken);
      p.verifyAt = Date.now();
      setPending(p);
      setState({ info: 'The verification email was sent.' });
    } catch (er) {
      setState({ error: /TOO_MANY_ATTEMPTS/.test(er.code) ? 'Too many emails were requested. Try again in a few minutes.'
        : errText(er.code) || 'We could not send the verification email. Try again in a moment, or go back and sign in again.' });
    }
    location.reload();
    return;
  }
  if (id === 'verify-check') {
    const p = pending();
    if (!p) { location.reload(); return; }
    busy(f, true);
    try {
      // The token from the password step still says "not verified": only a refreshed one carries the new claim.
      const fresh = Object.assign(await refreshTok(p.tok.refreshToken), { localId: p.tok.localId, email: p.email });
      if (claims(fresh.idToken).email_verified !== true) setState({ error: 'This email is still not verified. Open the link in the newest verification email, then try again.' });
      else if (!CONFIG.twofa_enabled || isTrustedDevice(p.email)) { await finish(fresh, p.role, false); return; }
      else {
        p.unverified = false; p.tok = Object.assign(fresh, { at: Date.now() });
        setPending(p);
        setState({ show: 'chooser' });
      }
    } catch (er) {
      setState({ error: errText(er.code) || 'We could not check your email. Try again in a moment, or go back and sign in again.' });
    }
    location.reload();
    return;
  }
  if (id === 'email-code-form') {
    const p = pending();
    if (!p) { location.reload(); return; }
    if ((p.sends || 0) >= 6) { setState({ show: 'chooser', error: 'Too many requests. Close this window and sign in again.' }); location.reload(); return; }
    if (p.code && Date.now() - (p.code.at || 0) < 30000) { setState({ show: 'emailcode', error: 'Please wait a few seconds before asking for another code.' }); location.reload(); return; }
    const t = document.getElementById('trust');
    if (t) p.trust = t.checked;
    busy(f, true);
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
    try {
      const sent = await sendCodeEmail(p, code);
      p.devCode = sent ? '' : code;                        // localhost without the mailer: show it (testing only)
      p.code = { h: await sha256hex(p.nonce + ':' + code), at: Date.now(), exp: Date.now() + 10 * 60000, tries: 0 };
      p.sends = (p.sends || 0) + 1;
      setPending(p);
      setState({ show: 'emailcode', info: sent ? 'A new code was sent to your email.' : '' });
    } catch (er) {
      setState({ show: 'chooser', error: er.message || 'We could not email the code. Please try again in a moment.' });
    }
    location.reload();
    return;
  }
  if (id === 'otp-form') {
    const p = pending();
    if (!p || !p.code) { location.reload(); return; }
    const typed = String(f.code.value || '').replace(/\D/g, '');
    p.trust = !!(f.trust && f.trust.checked);
    if (Date.now() > p.code.exp) { delete p.code; setPending(p); setState({ show: 'chooser', error: 'That code has expired. Get a new one.' }); location.reload(); return; }
    if ((p.code.tries || 0) >= 5) { delete p.code; setPending(p); setState({ show: 'chooser', error: 'Too many wrong codes. Get a new one.' }); location.reload(); return; }
    busy(f, true);
    if (typed.length !== 6 || await sha256hex(p.nonce + ':' + typed) !== p.code.h) {
      p.code.tries = (p.code.tries || 0) + 1; setPending(p);
      setState({ show: 'emailcode', error: 'That code is not right. ' + (5 - p.code.tries) + ' tries left.' });
      location.reload();
      return;
    }
    try {
      const fresh = Object.assign(await refreshTok(p.tok.refreshToken), { localId: p.tok.localId, email: p.email });
      await finish(fresh, p.role, p.trust, (p.trust ? 'trusted device · ' : '') + 'email code');
    } catch (er) {
      setState({ show: 'emailcode', error: errText(er.code) || 'Could not finish signing in. Check the internet connection and try again.' });
      location.reload();
    }
    return;
  }
  if (id === 'tap-device-form' || id === 'tap-email-form') {
    const p = pending();
    if (!p) { location.reload(); return; }
    const kind = id === 'tap-device-form' ? 'tapyes' : 'recemail';
    if ((p.sends || 0) >= 6) { setState({ show: 'chooser', error: 'Too many requests. Close this window and sign in again.' }); location.reload(); return; }
    if (p.ask && p.kind === kind && Date.now() - (p.ask.at || 0) < 30000) { setState({ show: kind, error: 'Please wait a few seconds before asking for another email.' }); location.reload(); return; }
    busy(f, true);
    try {
      p.ask = await sendApprovalEmail(p, kind === 'tapyes' ? 'account' : 'recovery');   // { id, num, at, to?, dev? }
      p.sends = (p.sends || 0) + 1; p.kind = kind;
      setPending(p);
      setState({ show: kind });
    } catch (er) {
      setState({ show: 'chooser', error: er.message || 'We could not email the approval request. Please try again in a moment.' });
    }
    location.reload();
    return;
  }
  if (id === 'fp-send' || id === 'fp-resend') {
    const typed = id === 'fp-resend' ? String(st.fpEmail || '') : clean_text(f.fp_email.value, 160).toLowerCase();
    if (!valid_email(typed)) { setState({ fpShow: 'fp1', error: 'Enter a valid email address.' }); location.reload(); return; }
    const sends = int(st.fpSends) + 1;
    if (sends > 6) { setState({ fpShow: 'fp1', error: 'Too many reset requests. Please try again later.' }); location.reload(); return; }
    busy(f, true);
    // Only staff logins get an email (so this page cannot be used to spam other people); the screen is the same either way.
    if (role_for_email(typed) !== null) { try { await sendPasswordReset(typed); } catch (er) { /* same answer either way */ } }
    setState({ fpShow: 'fp2', fpEmail: typed, fpSends: sends });
    location.reload();
    return;
  }
  if (id === 'fp-reset') {
    const pw = f.np1.value;
    let why = '';
    if (pw.length < 8) why = 'Use at least 8 characters.';
    else if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw)) why = 'Use upper and lower case letters.';
    else if (!/[\d\W_]/.test(pw)) why = 'Add a number or a symbol.';
    else if (pw !== f.np2.value) why = 'The two passwords do not match.';
    if (why) { setState({ fpShow: 'fp3', fpCode: st.fpCode, error: why }); location.reload(); return; }
    busy(f, true);
    try {
      await resetPassword(st.fpCode, pw);
      setState({ fpShow: 'fp4' });
    } catch (er) {
      setState({ fpShow: 'fp1', error: errText(er.code) || 'We could not save the new password. Request a new reset link.' });
    }
    location.reload();
  }
}

/** A fresh Firebase ID token for the waiting password sign-in (they last one hour). */
async function freshTok(p) {
  let t = p.tok;
  if (!t.at || Date.now() - t.at > 50 * 60000) { t = Object.assign({}, t, await refreshTok(t.refreshToken), { at: Date.now() }); p.tok = t; setPending(p); }
  return t;
}
function mailerUrl() { return String(CONFIG.mailer_url || '').trim(); }
function isLocal() { return /^(localhost|127\.0\.0\.1)$/.test(location.hostname); }
async function mailerPost(body, what) {
  let res, j = null;
  try {
    // text/plain body: Apps Script accepts it without a CORS pre-check
    res = await fetch(mailerUrl(), { method: 'POST', body: JSON.stringify(body) });
    j = await res.json().catch(() => null);
  } catch (er) { throw new Error('Could not reach the email sender. Check the internet connection and try again.'); }
  if (!res.ok || !j || !j.ok) throw new Error('We could not email the ' + what + (j && j.error ? ' (' + j.error + ')' : '') + '. Please try again in a moment.');
  return j;
}

/** "Tap Yes" by email: the gym's mailer emails a Yes / No page with a number to match. */
async function sendApprovalEmail(p, to) {
  const id = randHex(16);
  if (!mailerUrl()) {
    if (!isLocal()) throw new Error('Email approval is not set up yet. Fill in mailer_url in js/config.js.');
    return { id, num: 10 + Math.floor(Math.random() * 90), at: Date.now(), to: to === 'recovery' ? 'your recovery email' : '', dev: 'login.html?devapprove=' + id };
  }
  const t = await freshTok(p);
  const j = await mailerPost({ kind: 'approve', to, idToken: t.idToken, id, site: new URL('login.html', location.href).href }, 'approval request');
  // An old copy of the Apps Script ignores "recovery" and mails the login email instead: say so.
  if (to === 'recovery' && !j.to) throw new Error('The email sender (Apps Script) is an old version without recovery emails. Paste the new Code.gs there and deploy a New version.');
  return { id, num: j.num, at: Date.now(), to: j.to || '' };
}
/** pending | approved | declined | expired */
async function approvalState(ask) {
  if (ask.dev) { try { return localStorage.getItem('fs_devapprove_' + ask.id) || 'pending'; } catch (er) { return 'pending'; } }
  const res = await fetch(mailerUrl() + '?a=check&id=' + encodeURIComponent(ask.id), { cache: 'no-store' });
  const j = await res.json().catch(() => null);
  return (j && j.st) || 'pending';
}

/** Email the 6-digit code through the gym's Google Apps Script mailer (apps-script/Code.gs).
    The script checks this browser's Firebase sign-in, so it only ever mails a staff address.
    Returns false (code shown on screen) only on localhost while the mailer is not set up. */
async function sendCodeEmail(p, code) {
  if (!mailerUrl()) {
    if (isLocal()) return false;
    throw new Error('Email codes are not set up yet. Fill in mailer_url in js/config.js, or use "Tap Yes on your phone or tablet".');
  }
  const t = await freshTok(p);
  await mailerPost({ kind: 'code', idToken: t.idToken, code }, 'code');
  return true;
}

/* The page opened from the approval email (same look as approve.php). No sign-in needed:
   the secret in the link is the proof; the gym's mailer keeps the request. */
async function approvePage(id, t) {
  history.replaceState(null, '', 'login.html');
  const gym = cfg('gym_name');
  const msgs = {
    bad: ['Link not valid', 'This approval link is not valid. Go back to the sign-in screen and ask for a new one.'],
    done: ['Already answered', 'This request was already answered or has expired. You can close this page.'],
    yes: ['Sign-in approved', 'Go back to the screen you are signing in on. It will continue by itself in a few seconds.'],
    no: ['Sign-in declined', 'The sign-in was blocked. If this wasn\'t you, change your password right away.'],
    net: ['Could not load', 'Check the internet connection, then open the link in the email again.'],
  };
  const shell = (title, inner) => '<div class="dim" style="position:static;min-height:100vh"><div class="modal mfa"><div class="mh"><h2>' + e(title) + '</h2></div><div class="mb mfa-c">' + inner + '</div></div></div>';
  const result = (st) => {
    const m = msgs[st] || msgs.bad;
    document.body.innerHTML = shell(m[0], '<div class="' + (st === 'yes' ? 'done-ic' : 'shield') + '" aria-hidden="true"><svg viewBox="0 0 24 24">'
      + (st === 'yes' ? '<path d="m5 12.5 4.5 4.5L19 7.5"/>' : '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>') + '</svg></div>'
      + '<p class="lead">' + e(m[0]) + '</p><p class="sub2">' + e(m[1]) + '</p>');
  };
  const call = async (a) => {
    const res = await fetch(mailerUrl() + '?a=' + a + '&id=' + encodeURIComponent(id) + '&t=' + encodeURIComponent(t), { cache: 'no-store' });
    return res.json();
  };
  if (!/^[0-9a-f]{32}$/.test(id) || !/^[0-9a-f]{64}$/.test(t) || !mailerUrl()) { result('bad'); return; }
  let r;
  try { r = await call('review'); } catch (er) { result('net'); return; }
  if (!r || r.st !== 'ask') { result(r && r.st === 'done' ? 'done' : 'bad'); return; }
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  document.body.innerHTML = shell('Approve sign-in?',
    '<div class="phone"><div class="q">Are you<br>signing in?</div><span class="y">Yes</span><span class="n">No, it\'s not me</span></div>'
    + '<p class="lead">Someone is signing in to <b>' + e(gym) + '</b> FitSync Admin</p>'
    + '<p class="sub2">Tap <b style="color:var(--yel)">Yes</b> only if this number matches the one on your sign-in screen:</p>'
    + '<div style="text-align:center"><div class="num-match">' + e(String(r.num)) + '</div></div>'
    + '<p class="small">Started ' + e(fmt.format(new Date(r.at || Date.now()))) + '</p>'
    + '<button class="btn" type="button" id="ap-yes">Yes, it\'s me</button><button class="btn gh" type="button" id="ap-no">No, it\'s not me</button>');
  const answer = async (a) => {
    document.querySelectorAll('#ap-yes,#ap-no').forEach((b) => { b.disabled = true; });
    try { const j = await call(a); result(j && (j.st === 'yes' || j.st === 'no' || j.st === 'done') ? j.st : 'bad'); } catch (er) { result('net'); }
  };
  document.getElementById('ap-yes').onclick = () => answer('yes');
  document.getElementById('ap-no').onclick = () => answer('no');
}

/* Tap Yes by email: ask the mailer every few seconds whether the person answered. */
function watchApproval() {
  let busyNow = false;
  const tick = async () => {
    const p = pending();
    if (busyNow || !p || !p.tok || !p.ask || (p.kind !== 'recemail' && p.kind !== 'tapyes')) return;
    busyNow = true;
    try {
      const st = await approvalState(p.ask);
      if (st === 'approved') {
        const fresh = Object.assign(await refreshTok(p.tok.refreshToken), { localId: p.tok.localId, email: p.email });
        if (!checkSession(false)) return;                    // another tab already finished
        await finish(fresh, p.role, !!p.trust, (p.trust ? 'trusted device · ' : '') + (p.kind === 'tapyes' ? 'approved by email' : 'approved by recovery email'));
        return;
      }
      if (st === 'declined' || st === 'expired') {
        delete p.ask;
        setPending(p);
        if (st === 'declined') await audit('login.2fa_declined', p.email);
        setState({ show: 'chooser', error: st === 'declined' ? 'The sign-in was declined on your other device.' : 'The approval request expired. Choose a way to sign in again.' });
        location.reload();
        return;
      }
    } catch (er) { /* try again on the next tick */ }
    busyNow = false;
  };
  setInterval(tick, 2500);
}

(async function main() {
  const params = new URLSearchParams(location.search);
  // The Yes / No page opened from the approval email (was approve.php)
  if (params.get('approve')) { await approvePage(params.get('approve'), params.get('t') || ''); return; }
  const dv = params.get('devapprove');
  if (dv && isLocal() && /^[0-9a-f]{32}$/.test(dv)) {
    document.body.innerHTML = approveCard('Approve sign-in?', 'DEV (localhost only): this page stands in for the emailed approval page.', false, 'Are you signing in?')
      .replace('<a class="btn" href="login.html">Go to sign in</a>', '<button class="btn" id="dy">Yes, it\'s me</button><button class="btn gh" id="dn">No, it\'s not me</button>');
    const ans = (v) => { try { localStorage.setItem('fs_devapprove_' + dv, v); } catch (er) { /* ignore */ } document.body.innerHTML = approveCard(v === 'approved' ? 'Sign-in approved' : 'Sign-in declined', 'You can close this page.', v === 'approved'); };
    document.getElementById('dy').onclick = () => ans('approved'); document.getElementById('dn').onclick = () => ans('declined');
    return;
  }
  if (await landing(params)) return;
  if (!checkSession(false) && !params.get('mode')) { location.replace(nextUrl()); return; }
  const theme = await theme_cached_with_image();
  const css = theme_css(theme);
  if (css) { const s = document.createElement('style'); s.id = 'fs-theme'; s.textContent = css; document.head.appendChild(s); }
  const st = takeState();
  if (st.fpCode) setState({ fpCode: st.fpCode, fpEmail: st.fpEmail, fpSends: st.fpSends });
  else if (st.fpEmail || st.fpSends) setState({ fpEmail: st.fpEmail, fpSends: st.fpSends });
  try { sessionStorage.removeItem('fs_pc'); } catch (er) { /* ignore */ }
  document.body.innerHTML = render(st, theme);
  const eye = document.getElementById('pw-eye');
  if (eye) eye.addEventListener('click', () => {
    const pw = document.getElementById('password'), on = pw.type === 'password';
    pw.type = on ? 'text' : 'password';
    eye.setAttribute('aria-pressed', on ? 'true' : 'false');
    eye.setAttribute('aria-label', on ? 'Hide password' : 'Show password');
  });
  document.addEventListener('submit', onSubmit);
  const pkb = document.getElementById('pk-go');
  if (pkb) pkb.addEventListener('click', passkeySignIn);
  const tr = document.getElementById('trust');
  if (tr) tr.addEventListener('change', () => { const p = pending(); if (p) { p.trust = tr.checked; setPending(p); } });
  initOtpDialog();
  initFeedback();
  await new Promise((ok) => { const s = document.createElement('script'); s.src = 'js/features/auth/mfa.js'; s.onload = ok; s.onerror = ok; document.body.appendChild(s); });
  // waiting for the link: the tab that opens it finishes the sign-in, this one follows
  if (pending()) {
    setInterval(() => { if (!offering && !checkSession(false)) location.replace(nextUrl()); }, 1500);
    window.addEventListener('storage', () => { if (!offering && !checkSession(false)) location.replace(nextUrl()); });
    watchApproval();
  }
})();
