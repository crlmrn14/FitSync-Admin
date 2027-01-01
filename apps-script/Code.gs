/**
 * FitSync Admin - verification code mailer (Google Apps Script, free).
 * Sends the 6-digit sign-in code, the "Tap Yes" approval email (Yes / No page with a number to match)
 * (to the login email for "Tap Yes on your phone or tablet", to the recovery email for option 4),
 * from the gym's Gmail with the same design as the PHP version.
 *
 * Set up once (signed in to Google as brightfitness69@gmail.com): see README.txt in this folder.
 *
 * Safety:
 *  - The website sends its Firebase sign-in (ID token). This script asks Firebase whose sign-in it is
 *    and only mails that person (or their RECOVERY address below), and only if they are on the STAFF list.
 *    So nobody can use this script to email anyone else.
 *  - At most 6 emails per address every 10 minutes.
 *  - Approval requests last 5 minutes and can be answered once. Only the email holds the secret link.
 */

// Keep these the same as public/js/config.js
var API_KEY = 'AIzaSyDOM58tTODawzKJ5iesgfAN8l5eOJfSpkU';
var STAFF = ['brightfitness69@gmail.com', 'montag302@gmail.com'];
var GYM = 'Bright Fitness';
var FROM_NAME = 'FitSync Admin';
// The approval email opens the Yes / No page on the admin website itself (login.html?approve=...).
// Recovery email for each staff login ("Tap Yes on the device your recovery email is signed into").
// The approval request goes to this address instead of the login email. Empty ('') = this option is off for that login.
// Never put the front desk's email on the owner's line: the front desk could then approve the owner's sign-in.
var RECOVERY = {
  'brightfitness69@gmail.com': '',                         // TODO: the owner's private email (only the owner can open it)
  'montag302@gmail.com': 'brightfitness69@gmail.com',
};
var SITE_HOSTS = ['fitsync-0067.web.app', 'fitsync-0067.firebaseapp.com', 'localhost', '127.0.0.1'];

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var kind = String(body.kind || 'code');
    var email = staffEmail(String(body.idToken || ''));
    if (!email) return out({ ok: false, error: 'sign-in expired or not a staff account, log in again' });

    // At most 6 emails per address every 10 minutes
    var cache = CacheService.getScriptCache();
    var key = 'n_' + email;
    var n = parseInt(cache.get(key) || '0', 10);
    if (n >= 6) return out({ ok: false, error: 'too many emails, wait 10 minutes' });
    cache.put(key, String(n + 1), 600);

    if (kind === 'approve') return sendApproval(email, String(body.id || ''), String(body.site || ''), String(body.to || 'account'));

    var code = String(body.code || '');
    if (!/^\d{6}$/.test(code)) return out({ ok: false, error: 'bad request' });
    var text = 'Your ' + GYM + ' FitSync Admin verification code is ' + code + '.\n\n'
      + 'It expires in 10 minutes. Never share this code with anyone - staff will never ask for it.\n\n'
      + 'If you did not try to sign in, change your password.';
    var html = card('2-Step Verification', 'Enter this code to finish signing in',
      '<div style="font-size:38px;font-weight:800;letter-spacing:10px;color:#0A0A0A;background:#FFE600;border-radius:12px;padding:14px 0">' + code + '</div>',
      'Expires in 10 minutes. Never share this code with anyone.');
    GmailApp.sendEmail(email, code + ' is your ' + GYM + ' verification code', text, { htmlBody: html, name: FROM_NAME });
    return out({ ok: true });
  } catch (err) {
    return out({ ok: false, error: 'mailer error' });
  }
}

/** The staff email of this Firebase sign-in, or '' (Firebase checks the token for us). */
function staffEmail(idToken) {
  if (idToken.length < 100) return '';
  var r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: idToken }), muteHttpExceptions: true,
  });
  if (r.getResponseCode() !== 200) return '';
  var users = JSON.parse(r.getContentText()).users || [];
  var email = String((users[0] && users[0].email) || '').toLowerCase();
  return STAFF.indexOf(email) < 0 ? '' : email;
}

/* ---------- Tap Yes by email ---------- */
function sendApproval(email, id, site, to) {
  if (!/^[0-9a-f]{32}$/.test(id)) return out({ ok: false, error: 'bad request' });
  var m = site.match(/^https?:\/\/([^\/:?#]+)(:\d+)?(\/[^?#]*)?$/);
  if (!m || SITE_HOSTS.indexOf(m[1]) < 0) return out({ ok: false, error: 'website address not allowed' });
  var dest = email;
  if (to === 'recovery') {
    dest = String(RECOVERY[email] || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(dest)) return out({ ok: false, error: 'no recovery email is set for this account' });
  }
  var num = 10 + Math.floor(Math.random() * 90);
  var tok = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  var req = { email: email, num: num, th: sha(tok), st: 'pending', at: Date.now() };
  CacheService.getScriptCache().put('ap_' + id, JSON.stringify(req), 21600);
  var link = site + '?approve=' + id + '&t=' + tok;
  var text = 'Someone is signing in to ' + GYM + ' FitSync Admin with your account.\n\nThe number on the sign-in screen is ' + num
    + '.\nOpen this link and tap Yes only if that number matches:\n' + link
    + "\n\nIt expires in 5 minutes. If this wasn't you, tap No or ignore this email and change your password.";
  var html = card('Approve this sign-in?', 'Tap Yes only if the number matches your sign-in screen',
    '<div style="font-size:42px;font-weight:800;letter-spacing:6px;color:#FFE600;margin-bottom:18px">' + num + '</div>'
    + '<a href="' + link + '" style="display:block;background:#FFE600;color:#0A0A0A;font-weight:700;text-decoration:none;border-radius:10px;padding:14px 0">Review sign-in</a>',
    "Expires in 5 minutes. If this wasn't you, tap No on the next page and change your password.");
  GmailApp.sendEmail(dest, 'Approve your ' + GYM + ' sign-in', text, { htmlBody: html, name: FROM_NAME });
  return out({ ok: true, num: num, to: mask(dest) });
}

function mask(addr) {
  var p = addr.split('@'), u = p[0] || '';
  return u.charAt(0) + new Array(Math.max(3, u.length - 1) + 1).join('*') + '@' + (p[1] || '');
}

function getReq(id) {
  if (!/^[0-9a-f]{32}$/.test(id)) return null;
  var raw = CacheService.getScriptCache().get('ap_' + id);
  if (!raw) return null;
  var r = JSON.parse(raw);
  if (r.st === 'pending' && Date.now() - r.at > 5 * 60000) r.st = 'expired';
  return r;
}
function setReq(id, r) { CacheService.getScriptCache().put('ap_' + id, JSON.stringify(r), 21600); }

function doGet(e) {
  var q = (e && e.parameter) || {};
  var a = String(q.a || ''), id = String(q.id || ''), t = String(q.t || '');
  if (a === 'check') {                                    // the waiting sign-in screen asks this every few seconds
    var c = getReq(id);
    return out({ ok: true, st: c ? c.st : 'expired' });
  }
  if (a === 'review' || a === 'yes' || a === 'no') {      // the Yes / No page on the website (opened from the email)
    var r = getReq(id);
    if (!r || !t || sha(t) !== r.th) return out({ ok: true, st: 'bad' });
    if (r.st !== 'pending') return out({ ok: true, st: 'done' });
    if (a === 'review') return out({ ok: true, st: 'ask', num: r.num, at: r.at });
    r.st = a === 'yes' ? 'approved' : 'declined';
    setReq(id, r);
    return out({ ok: true, st: a === 'yes' ? 'yes' : 'no' });
  }
  return out({ ok: true, service: 'FitSync code mailer', version: 'v6-owner-recovery', recovery: Object.keys(RECOVERY).filter(function (k) { return !!RECOVERY[k]; }).length }); // opening the URL just shows that it is running
}

/* ---------- pages and email (same look as the admin site) ---------- */
function card(title, sub, middle, foot) {
  return '<div style="font-family:Arial,sans-serif;background:#0A0A0A;padding:28px"><div style="max-width:420px;margin:auto;background:#171717;border-radius:16px;padding:28px;color:#fff;text-align:center">'
    + '<div style="font-size:13px;letter-spacing:2px;color:#9b9b9b;text-transform:uppercase">' + GYM + ' · FitSync Admin</div>'
    + '<h2 style="margin:10px 0 4px">' + title + '</h2><p style="color:#9b9b9b;margin:0 0 18px">' + sub + '</p>'
    + middle + '<p style="color:#9b9b9b;font-size:13px;margin-top:18px">' + foot + '</p></div></div>';
}
function sha(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

// Run this once from the editor (Run > testSend) to allow Gmail access and send yourself a test.
function testSend() {
  GmailApp.sendEmail(STAFF[0], 'FitSync code mailer works', 'The verification code mailer is set up.', { name: FROM_NAME });
}

function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
