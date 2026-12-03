// FitSync Admin - page frame and runtime.
// Every page file (members.html, payments.html ...) loads this module. It checks the sign-in, draws the same sidebar,
// top bar and notifications as before, runs the page, and sends the page's forms to it (no server needed).

import { CONFIG, cfg } from './config.js';
import { checkSession, session, clearSession } from './auth.js';
import { db } from './fs.js';
import { e, date, time, days_left, today, int } from './util.js';
import {
  Redirect, JsonOut, flash, is_admin, members, walkins_all, walkin_remaining, fmt_cd, pick, equipment_all, reports_review_count,
  sweep_closing, occupancy_heal, sget, sset, audit, notif_run_schedule, actor, walkin_needs_checkout, core_reset,
} from './core.js';
import { theme_live, theme_css, theme_layers, theme_aside_class, theme_side_deco, theme_cached_with_image } from './theme.js';

const ICONS = {
  index: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  members: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 8M22 21a6 6 0 0 0-4-5.6"/>',
  equipment: '<path d="M6 7v10M18 7v10M3 9v6M21 9v6M6 12h12"/>',
  reports: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
  checkins: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/>',
  walkins: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>',
  rates: '<path d="M20 12l-8 8-9-9V3h8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  notices: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"/>',
  payments: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M7 9v.01M17 15v.01"/>',
  apppay: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2M9.5 9.5l2 2 3.5-3.5"/>',
  face: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><circle cx="12" cy="11" r="3.2"/><path d="M6.5 18c1-2.6 3-3.6 5.5-3.6s4.5 1 5.5 3.6"/>',
  accounts: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  appearance: '<circle cx="12" cy="12" r="9"/><circle cx="8" cy="10" r="1.2"/><circle cx="12" cy="7.5" r="1.2"/><circle cx="16" cy="10" r="1.2"/><path d="M12 21c-1.5 0-2-1.2-1.4-2.3.6-1.1.2-2.2-1-2.7"/>',
};

const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
const BANG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16v.5"/></svg>';
/** The flash message as a toast (bottom centre). */
export function toast_html(text, err) {
  return '<div class="toast rd-t' + (err ? ' err' : '') + '" id="toast" role="' + (err ? 'alert' : 'status') + '">' + (err ? BANG : TICK) + '<span class="tx">' + e(text) + '</span>'
    + (err ? '<button class="tx-x" type="button" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12"/></svg></button>' : '') + '</div>';
}

/** The bell pop-over: walk-ins that need the desk now, then memberships ending within 7 days. */
function bell_html(wal, attn, now, back, X) {
  const total = wal.length + attn.length;
  let h = '<section class="np rd-pop" id="np" aria-label="Notifications"><div class="ph"><div><h2 class="rd-h2">Notifications</h2>'
    + (total ? '<span class="rd-badge">' + total + '</span>' : '') + '</div><span class="rd-sm rd-mut only-desk">Updated ' + e(date('g:i A', now)) + '</span>'
    + '<button class="rd-x" type="button" id="np-x" aria-label="Close notifications">' + X + '</button></div>';
  if (!total) {
    return h + '<div class="empty"><div class="ok">' + TICK + '</div><h3>All clear</h3><p>Walk-ins with 5 minutes or less left, and memberships that end within 7 days, show up here.</p></div></section>';
  }
  h += '<div class="rd-seg" role="group" aria-label="Show"><button type="button" aria-pressed="true" data-f="all">All ' + total + '</button>'
    + '<button type="button" aria-pressed="false" data-f="w">Walk-ins ' + wal.length + '</button>'
    + '<button type="button" aria-pressed="false" data-f="m"><span class="only-desk">Memberships</span><span class="rd-ponly">Plans</span> ' + attn.length + '</button></div><div class="pl">';
  if (wal.length) {
    h += '<div data-cat="w"><div class="gl rd-lab">Walk-ins · act now</div>';
    wal.forEach((a) => {
      const href = 'walkins.html?w=' + encodeURIComponent(a.id);
      if (a.late === 1) {
        h += '<div class="it"><span class="rd-ic bad"><svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 9v4M12 16.5v.5M9 2h6"/></svg></span>'
          + '<a href="' + href + '"><b>' + e(a.name) + '</b><span class="s bad">Time is up' + (a.since ? '<span class="only-desk"> · walk-in since ' + e(date('g:i A', a.since)) + '</span>' : '') + '</span></a>'
          + '<form method="post" action="walkins.html" class="rd-inl"><input type="hidden" name="action" value="ack"><input type="hidden" name="id" value="' + e(a.id) + '"><input type="hidden" name="back" value="' + e(back) + '"><button class="rd-b r">Check out</button></form></div>';
      } else {
        h += '<div class="it"><span class="rd-ic amb"><svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/></svg></span>'
          + '<a href="' + href + '"><b>' + e(a.name) + ' <span class="rd-mono">' + e(a.id) + '</span></b><span class="s amb">Only <span data-cd="' + e(a.id) + '">' + fmt_cd(a.left) + '</span> left</span></a>'
          + '<a class="rd-b" href="' + href + '">Open</a></div>';
      }
    });
    h += '</div>';
  }
  if (attn.length) {
    h += '<div data-cat="m"><div class="gl rd-lab">Memberships · next 7 days</div>';
    attn.forEach((a, i) => {
      const ini = a.name.split(/\s+/).filter(Boolean).map((x) => x[0]).join('').slice(0, 2).toUpperCase() || '?';
      const txt = a.d < 0 ? 'Expired ' + (-a.d) + ' day' + (a.d === -1 ? '' : 's') + ' ago' : (a.d === 0 ? 'Ends today' : 'Ends in ' + a.d + ' day' + (a.d === 1 ? '' : 's'));
      h += '<div class="it"><span class="rd-ic">' + e(ini) + '</span><a href="member.html?id=' + encodeURIComponent(a.id) + '"><b>' + e(a.name) + '</b>'
        + '<span class="rd-st sm ' + (a.d < 0 ? 'bad' : 'amb') + '">' + txt + '</span></a>'
        + '<a class="rd-b' + (i === 0 && a.d < 0 ? ' y' : '') + '" href="member.html?id=' + encodeURIComponent(a.id) + '#renew">Extend</a></div>';
    });
    h += '</div>';
  }
  return h + '</div><div class="pf"><span class="rd-sm rd-mut">Expired and ending plans also show on Overview.</span><a class="rd-link" href="index.html">Open Overview</a></div></section>';
}

/** Members whose pass is expired or ends within 7 days (cached 60 s). */
async function attention_list() {
  const c = sget('attn');
  if (c && time() - (c.t || 0) < 60) return c.rows;
  let rows = [];
  Object.values(await members()).forEach((m) => {
    if (!m.exp) return;
    const d = days_left(m.exp);
    if (d <= 7) rows.push({ id: m.id, name: ((m.fn || '') + ' ' + (m.ln || '')).trim(), d });
  });
  rows.sort((a, b) => a.d - b.d);
  rows = rows.slice(0, 8);
  sset('attn', { t: time(), rows });
  return rows;
}

const PG5 = ['index', 'members', 'payments'];

/** The sidebar, top bar and notification panel (was page_start()). */
export async function page_start(title, active, theme) {
  const nav = [['index', 'Overview', 'index.html'], ['members', 'Members', 'members.html'], ['equipment', 'Equipment', 'equipment.html'],
    ['checkins', 'Check-ins', 'checkins.html'], ['face', 'Face check-in', 'facecheckin.html'], ['walkins', 'Walk-ins', 'walkins.html'],
    ['payments', 'Payments', 'payments.html'], ['apppay', 'App payments', 'apppayments.html'], ['rates', 'Rates', 'rates.html'],
    ['notices', 'Notices', 'notices.html']];
  const adminNav = is_admin() ? [['reports', 'Reports', 'reports.html'], ['accounts', 'Accounts', 'accounts.html'], ['appearance', 'Appearance', 'appearance.html']] : [];
  const now = time();
  // the four reads the frame needs, at the same time
  const [walk, eqAll, attn, rv] = await Promise.all([walkins_all(), equipment_all().catch(() => ({})), attention_list(), is_admin() ? reports_review_count() : 0]);
  let running = 0;
  const wal = [], feed = [], ups = [];
  const curPage = location.pathname.split('/').pop() || 'index.html';
  const back = /^[a-z_]+\.html$/.test(curPage) ? curPage + location.search : 'index.html';
  Object.values(walk).forEach((w) => {
    if (w.status === 'running') {
      running++;
      const left = walkin_remaining(w, now);
      feed.push({ id: w.id, name: w.name, rem: left });
      if (left <= 300) wal.push({ id: w.id, name: w.name, left, late: 0 });
    }
    if (walkin_needs_checkout(w, now)) {
      wal.push({ id: w.id, name: w.name, since: int(pick(w, 'inAt', 0)) || int(pick(w, 'created', 0)), late: 1 });
      ups.push({ id: w.id, name: w.name });
    }
  });
  wal.sort((a, b) => b.late - a.late || (a.left || 0) - (b.left || 0));
  let eqDown = 0;
  Object.values(eqAll || {}).forEach((q) => { if (q.status !== 'available') eqDown++; });
  const who = session().email || '';
  const init = who.slice(0, 2).toUpperCase();
  const gym = e(cfg('gym_name'));
  const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';

  let h = theme_layers(theme) + '<div class="app"><aside class="' + theme_aside_class(theme).trim() + '" id="rd-menu" aria-label="Menu">' + theme_side_deco(theme)
    + '<div class="logo"><img class="lg" src="assets/logo.png" alt="' + gym + '"><div><b>' + gym + '</b><small>FitSync Admin</small></div>'
    + '<button class="rd-x rd-drawer-x" type="button" id="rd-menu-x" aria-label="Close menu">' + X + '</button></div>'
    + '<nav aria-label="Main"><div class="sec">Front desk</div>';
  nav.forEach(([k, label, href]) => {
    h += '<a href="' + href + '"' + (k === active ? ' aria-current="page"' : '') + '><svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[k] + '</svg>' + label
      + (k === 'walkins' && running + ups.length > 0 ? '<span class="bd">' + (running + ups.length) + '</span>' : '')
      + (k === 'equipment' && eqDown > 0 ? '<span class="bd amb" title="Out of action">' + eqDown + '</span>' : '') + '</a>';
  });
  if (adminNav.length) h += '<div class="sec" style="margin-top:14px">Admin</div>';
  adminNav.forEach(([k, label, href]) => {
    h += '<a href="' + href + '"' + (k === active ? ' aria-current="page"' : '') + '><svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[k] + '</svg>' + label
      + (k === 'reports' && rv > 0 ? '<span class="bd amb" title="Needs review">' + rv + '</span>' : '') + '</a>';
  });
  h += '</nav><div class="rd-dfoot"><i>' + e(init) + '</i><div><span>' + e(who) + '</span><small>' + (is_admin() ? 'Admin' : 'Staff') + '</small></div>'
    + '<form method="post" action="logout.html" class="rd-inl"><button class="rd-b">Sign out</button></form></div></aside><div class="rd-scrim" id="rd-scrim"></div>';
  const q = new URLSearchParams(location.search).get('q') || '';
  const total = attn.length + wal.length;
  h += '<main><div class="bar">'
    + '<button class="rd-ham" type="button" id="rd-ham" aria-label="Open menu" aria-controls="rd-menu" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>'
    + '<a class="rd-mlogo" href="index.html"><img src="assets/logo.png" alt=""><b>' + gym + '</b></a>'
    + '<form class="search" method="get" action="members.html" role="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>'
    + '<input name="q" type="search" placeholder="Search member or ID…" aria-label="Search members" maxlength="80" value="' + e(q) + '"></form>'
    + '<div class="sp"></div>'
    + '<button class="ib" type="button" id="bell" aria-label="Notifications' + (total ? ', ' + total + ' need attention' : '') + '" aria-expanded="false" aria-controls="np"><svg viewBox="0 0 24 24"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"/></svg>'
    + (total > 0 ? '<i>' + total + '</i>' : '') + '</button>'
    + '<div class="me"><span>' + e(who) + '<small>' + (is_admin() ? 'Admin' : 'Staff') + '</small></span><i>' + e(init) + '</i></div>'
    + '<form method="post" action="logout.html" class="inline"><button class="btn gh sm">Sign out</button></form>'
    + bell_html(wal, attn, now, back, X) + '</div>'
    + '<div class="logo m-logo"><img class="lg" src="assets/logo.png" alt=""><div><b>' + gym + '</b></div></div>'
    + '<div id="wk-feed" hidden data-feed="' + e(JSON.stringify(feed)) + '" data-ups="' + e(JSON.stringify(ups)) + '" data-back="' + e(back) + '"></div>';
  return h;
}

const LOADED = new Map();
/** Loads a library once per visit (switching pages does not download or run it again). */
function loadScript(src) {
  if (LOADED.has(src)) return LOADED.get(src);
  const p = new Promise((ok) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => { LOADED.delete(src); ok(); };
    document.head.appendChild(s);
  });
  LOADED.set(src, p);
  return p;
}
export { loadScript };

/* =====================================================================
 * Requests: GET/POST of the old .php pages, answered by the page modules
 * ===================================================================== */
const PAGES = ['index', 'members', 'member', 'equipment', 'checkins', 'facecheckin', 'faces', 'face_match', 'face_enroll', 'walkins', 'payments',
  'apppayments', 'requests', 'rates', 'notices', 'reports', 'report_print', 'accounts', 'account', 'appearance', 'logout', 'audit'];

export function pageOf(url) {
  const u = new URL(url, location.href);
  let k = u.pathname.split('/').pop().replace(/\.(html|php)$/, '');
  if (k === '') k = 'index';
  return { key: k, url: u };
}

function toObj(params) {
  const o = {};
  for (const [k, v] of params) {
    if (k.endsWith('[]')) { const kk = k.slice(0, -2); (o[kk] = o[kk] || []).push(v); } else o[k] = v;
  }
  return o;
}

async function handle(key, url, method, post) {
  if (!PAGES.includes(key)) return { redirect: 'index.html' };
  const mod = await import('./pages/' + key + '.js');
  const ctx = { key, method, GET: toObj(new URL(url, location.href).searchParams), POST: post || {}, url: new URL(url, location.href) };
  try {
    const r = await mod.handle(ctx);
    return Object.assign({ ctx, mod }, r || {});
  } catch (x) {
    if (x instanceof Redirect) return { redirect: x.to };
    if (x instanceof JsonOut) return { json: x.data, code: x.code };
    throw x;
  }
}

/** fetch('rates.php', ...) from the page scripts goes to the page module instead of a server. */
function installFetchShim() {
  if (window.__fsFetch) return;
  const real = window.fetch.bind(window);
  window.__fsFetch = real;
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const u = new URL(url, location.href);
    if (u.origin !== location.origin || !/\.php$/.test(u.pathname)) return real(input, init);
    const { key } = pageOf(u.href);
    let post = null;
    const method = String(init.method || 'GET').toUpperCase();
    if (method === 'POST') {
      const b = init.body;
      if (b instanceof FormData || b instanceof URLSearchParams) post = toObj(b.entries());
      else if (typeof b === 'string') post = toObj(new URLSearchParams(b).entries());
      else post = {};
    }
    try {
      const r = await handle(key, u.href, method, post);
      if (r.json !== undefined) return new Response(JSON.stringify(r.json), { status: r.code || 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ ok: 0, msg: 'Unexpected reply.', redirect: r.redirect || '' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } catch (er) {
      return new Response(JSON.stringify({ ok: 0, msg: er.message || String(er) }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
  };
}

/** Open another page. After a change (fresh) the cached copies are dropped so the page shows the new data. */
function go(to, fresh = true) {
  const t = new URL(to, location.href);
  if (fresh) dropCache();
  if (!spaOk(t)) { if (t.href === location.href) location.reload(); else location.href = t.href; return; }
  if (t.href !== location.href) history.pushState(null, '', t.href);
  show(t.href, { fresh });
}

/** Forms with method="post" are answered by the page module (data-confirm / data-ask are asked first). */
function installForms() {
  if (window.__fsForms) return;
  window.__fsForms = true;
  document.addEventListener('submit', (ev) => {
    const f = ev.target;
    if (ev.defaultPrevented || !(f instanceof HTMLFormElement)) return;
    const m = f.getAttribute('data-confirm');
    if (m && !f.__asked) {
      ev.preventDefault();
      const sub0 = ev.submitter;
      window.fsAsk(m, f.getAttribute('data-yes') || 'Yes', () => { f.__asked = true; f.requestSubmit(sub0 && sub0.form === f ? sub0 : undefined); }, true);
      return;
    }
    const ask = f.getAttribute('data-ask');
    if (ask !== null && !f.__asked) {
      ev.preventDefault();
      const sub = ev.submitter;
      window.fsAsk(ask, f.getAttribute('data-yes') || 'Yes, remove', () => { f.__asked = true; f.requestSubmit(sub && sub.form === f ? sub : undefined); });
      return;
    }
    f.__asked = false;
    if ((f.getAttribute('method') || 'get').toLowerCase() !== 'post') {
      // a search form (method="get") opens its page without reloading the site
      const u = new URL(f.getAttribute('action') || location.href, location.href);
      if (!spaOk(u)) return;
      ev.preventDefault();
      u.search = new URLSearchParams(new FormData(f)).toString();
      history.pushState(null, '', u.href);
      show(u.href, {});
      return;
    }
    ev.preventDefault();
    const fd = new FormData(f, ev.submitter && ev.submitter.form === f ? ev.submitter : undefined);
    const action = f.getAttribute('action') || location.href;
    const { key, url } = pageOf(action);
    const target = url.href;
    f.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    document.body.classList.add('fs-busy');
    handle(key, target, 'POST', toObj(fd.entries())).then((r) => {
      if (r.redirect) return go(r.redirect);
      if (r.json !== undefined) return go(location.href);
      // the page answered with a page (e.g. a form with a mistake): show it after a reload of the same address
      try { sessionStorage.setItem('fs_post_page', JSON.stringify({ url: target, html: r.html, title: r.title, active: r.active })); } catch (er) { /* ignore */ }
      go(target);
    }).catch((er) => {
      console.error(er);
      flash(er.message || String(er), 'err');
      go(location.href);
    });
  });
}

/* =====================================================================
 * Work the old server did on a timer: reminders every 5 minutes, a backup every night
 * ===================================================================== */
function lockFor(name, ms) {
  try {
    const k = 'fs_job_' + name, v = parseInt(localStorage.getItem(k) || '0', 10);
    if (Date.now() - v < ms) return false;
    localStorage.setItem(k, String(Date.now()));
    return true;
  } catch (er) { return true; }
}
async function deskJobs() {
  try {
    if (lockFor('notif', 5 * 60000)) {
      const cron = await db().getReference('settings/notifCron').getValue();
      if (!cron || time() - int(cron.lastRun || 0) >= 300) await notif_run_schedule();
    }
  } catch (er) { console.warn('[FitSync] reminders:', er.message); }
  try {
    if (is_admin() && lockFor('backup', 30 * 60000)) {
      const { backup_due, backup_create, backup_prune } = await import('./reports.js');
      if (await backup_due()) { await backup_create('auto'); await backup_prune(); }
    }
  } catch (er) { console.warn('[FitSync] nightly backup:', er.message); }
}

/* =====================================================================
 * Start a page
 * ===================================================================== */
/* ---------------------------------------------------------------------
 * Instant page switching
 *  - The site is loaded once. Menu links swap the page in place (no reload, no new downloads).
 *  - A page seen before is shown at once from memory, then refreshed in the background.
 *  - Pages in the menu are prepared in the background (on hover / touch, and once when the desk is idle).
 *  - Camera pages and the Appearance editor still open normally.
 * --------------------------------------------------------------------- */
const FULL = new Set(['checkins', 'faces', 'face_enroll', 'face_match', 'appearance', 'report_print', 'logout', 'audit']);
const CACHE = new Map();                    // href -> { html, title, active, r, css, t }
const CACHE_KEY = 'fs_pc', CACHE_MAX = 12, CACHE_AGE = 10 * 60000;
let NAV = 0, CUR = '', BUILDING = new Map();
const T = { on: false, iv: new Set(), to: new Set(), ls: [] };
const _si = window.setInterval.bind(window), _st = window.setTimeout.bind(window);
const _ci = window.clearInterval.bind(window), _ct = window.clearTimeout.bind(window);
window.__fsRaw = { st: _st, ct: _ct, si: _si, ci: _ci };   // timers that live across pages (the face camera)

function spaOk(u) {
  if (u.origin !== location.origin) return false;
  const { key } = pageOf(u.href);
  if (!PAGES.includes(key) || FULL.has(key)) return false;
  return !FULL.has(pageOf(location.href).key);   // leaving a camera page: reload so the camera is fully released
}
function dropCache() { CACHE.clear(); try { sessionStorage.removeItem(CACHE_KEY); } catch (er) { /* ignore */ } }
function saveCache() {
  try {
    const list = Array.from(CACHE.entries()).sort((a, b) => b[1].t - a[1].t).slice(0, CACHE_MAX);
    sessionStorage.setItem(CACHE_KEY, JSON.stringify(list));
  } catch (er) { /* storage full: memory copy is enough */ }
}
function loadCache() {
  try { (JSON.parse(sessionStorage.getItem(CACHE_KEY) || '[]') || []).forEach(([k, v]) => { if (Date.now() - v.t < CACHE_AGE) CACHE.set(k, v); }); } catch (er) { /* ignore */ }
}
/** Data kept between pages is thrown away before a refresh. */
function resetData() { db().memo.clear(); core_reset(); }

/* timers and document listeners a page adds are removed when another page opens */
function installTracking() {
  if (window.__fsTrack) return;
  window.__fsTrack = true;
  window.setInterval = (f, ms, ...a) => { const id = _si(f, ms, ...a); if (T.on) T.iv.add(id); return id; };
  // short timeouts are left alone: libraries (the face models) use them internally and must finish
  window.setTimeout = (f, ms, ...a) => { const id = _st(f, ms, ...a); if (T.on && ms >= 500) T.to.add(id); return id; };
  window.clearInterval = (id) => { T.iv.delete(id); _ci(id); };
  window.clearTimeout = (id) => { T.to.delete(id); _ct(id); };
  [document, window].forEach((tg) => {
    const add = tg.addEventListener.bind(tg);
    tg.addEventListener = (type, fn, opt) => { if (T.on) T.ls.push([tg, type, fn, opt]); return add(type, fn, opt); };
  });
}
function cleanupPage() {
  T.iv.forEach((id) => _ci(id)); T.to.forEach((id) => _ct(id));
  T.iv.clear(); T.to.clear();
  T.ls.forEach(([tg, type, fn, opt]) => tg.removeEventListener(type, fn, opt));
  T.ls = [];
  document.querySelectorAll('body video').forEach((v) => { try { (v.srcObject && v.srcObject.getTracks ? v.srcObject.getTracks() : []).forEach((t) => t.stop()); } catch (er) { /* ignore */ } });
  document.querySelectorAll('.rd-alerts,.rd-dim,.toast.js').forEach((el) => el.remove());
}

/* the small behaviour scripts (bell, toasts, timers, table search) run again on every page, from memory */
const SCRIPT_TEXT = {};
async function runScript(src) {
  if (SCRIPT_TEXT[src] === undefined) {
    try { const res = await (window.__fsFetch || fetch)(src); SCRIPT_TEXT[src] = res.ok ? await res.text() : ''; } catch (er) { SCRIPT_TEXT[src] = ''; }
  }
  if (!SCRIPT_TEXT[src]) return;
  const s = document.createElement('script');
  s.textContent = SCRIPT_TEXT[src] + '\n//# sourceURL=' + src;
  document.body.appendChild(s);
}

/** Everything a page needs, ready to paint. Throws Redirect / JsonOut through handle(). */
async function build(href) {
  const { key } = pageOf(href);
  if (BUILDING.has(href)) return BUILDING.get(href);
  const job = (async () => {
    const theme = await theme_live();
    sweep_closing().catch(() => {}); occupancy_heal().catch(() => {});
    const r = await handle(key, href, 'GET', null);
    if (r.redirect || r.json !== undefined || r.raw) return { special: r };
    const shell = await page_start(r.title, r.active, theme);
    const plain = {};
    Object.keys(r).forEach((k) => { if (k !== 'mod' && k !== 'ctx' && k !== 'html') plain[k] = r[k]; });
    return { html: shell + r.html + '</main></div>', title: r.title, active: r.active, r: plain, css: theme_css(theme), t: Date.now() };
  })();
  BUILDING.set(href, job);
  try { return await job; } finally { BUILDING.delete(href); }
}

function busyUser() {
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'search') return true;
  return !!document.querySelector('.rd-dim,.rd-cf,.np.on,body.menu-on,.dim:not([hidden])');
}

async function paint(href, entry, keepScroll) {
  const { key } = pageOf(href);
  T.on = false;
  if (window.FaceCam) window.FaceCam.detach();     // the face camera keeps running in its small panel
  cleanupPage();
  const y = window.scrollY;
  let st = document.getElementById('fs-theme');
  if (entry.css !== '') { if (!st) { st = document.createElement('style'); st.id = 'fs-theme'; document.head.appendChild(st); } st.textContent = entry.css; } else if (st) st.textContent = '';
  document.title = entry.title + ' · FitSync Admin · ' + cfg('gym_name');
  document.body.classList.toggle('pg5', PG5.includes(entry.active));
  document.body.classList.add('rdm');
  document.body.classList.remove('menu-on', 'fs-busy');
  document.body.innerHTML = entry.html;
  const f = flash();
  if (f) document.body.insertAdjacentHTML('beforeend', toast_html(f[0], f[1] === 'err'));
  CUR = href;
  T.on = true;
  await runScript('assets/app.js');
  if (PG5.includes(entry.active)) await runScript('assets/pager.js');
  await runScript('assets/tsearch.js');
  const mod = await import('./pages/' + key + '.js');
  const ctx = { key, method: 'GET', GET: toObj(new URL(href).searchParams), POST: {}, url: new URL(href) };
  if (mod.after) await mod.after(ctx, Object.assign({ ctx, mod, html: '' }, entry.r));
  if (keepScroll) window.scrollTo(0, y);
  else if (new URL(href).hash) { const el = document.getElementById(new URL(href).hash.slice(1)); if (el) el.scrollIntoView(); else window.scrollTo(0, 0); } else window.scrollTo(0, 0);
}

function progress(on) {
  let b = document.getElementById('rd-prog');
  if (on && !b) { b = document.createElement('div'); b.id = 'rd-prog'; b.setAttribute('role', 'progressbar'); b.setAttribute('aria-label', 'Loading'); document.documentElement.appendChild(b); }
  if (!on && b) b.remove();
}
function markNav(href) {
  const k = pageOf(href).key;
  document.querySelectorAll('nav a[href]').forEach((a) => {
    if (pageOf(a.href).key === k) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

function special(s) {
  const r = s.special;
  if (r.redirect) { go(r.redirect, false); return true; }
  location.reload();
  return true;
}

/** Show a page: from memory at once when we have it, then the fresh version. */
async function show(href, opt = {}) {
  const why = checkSession(true);
  if (why) {
    dropCache();
    if (why === 'expired') flash('Your session ended. Please sign in again.', 'err');
    location.replace('login.html?next=' + encodeURIComponent(new URL(href).pathname.split('/').pop() + new URL(href).search));
    return;
  }
  const my = ++NAV;
  const key = href.split('#')[0];
  const have = !opt.fresh && CACHE.get(key);
  try {
    if (have) {
      await paint(href, have, false);
      _st(async () => {                              // refresh in the background
        if (my !== NAV) return;
        resetData();
        const fresh = await build(href).catch(() => null);
        if (!fresh || my !== NAV) return;
        if (fresh.special) { special(fresh); return; }
        CACHE.set(key, fresh); saveCache();
        if (fresh.html !== have.html && !busyUser()) await paint(href, fresh, true);
      }, 30);
    } else {
      if (!opt.first) { progress(true); markNav(href); }
      resetData();
      const e2 = await build(href);
      if (my !== NAV) return;
      progress(false);
      if (e2.special) { special(e2); return; }
      CACHE.set(key, e2); saveCache();
      await paint(href, e2, false);
    }
    _st(deskJobs, 1500);
    _st(() => prefetchIdle(my), 2500);
  } catch (er) {
    progress(false);
    if (er instanceof Redirect) { go(er.to, false); return; }
    console.error(er);
    if (er && er.code === 'SIGNED_OUT') { clearSession(); dropCache(); location.replace('login.html'); return; }
    document.body.innerHTML = '<div style="font-family:sans-serif;padding:40px;color:#fff;background:#121212;min-height:100vh"><h1>Something went wrong</h1>'
      + '<p>' + e(er && er.message ? er.message : String(er)) + '</p><p><a href="index.html" style="color:#FFE600">Back to Overview</a> · <a href="login.html" style="color:#FFE600">Sign in again</a></p></div>';
  }
}

/* prepare pages before they are opened */
async function prefetch(href) {
  const key = href.split('#')[0];
  const c = CACHE.get(key);
  if (c && Date.now() - c.t < 30000) return;
  try { const en = await build(href); if (!en.special) { CACHE.set(key, en); saveCache(); } } catch (er) { /* the click loads it normally */ }
}
let IDLE_DONE = false;
async function prefetchIdle(my) {
  if (IDLE_DONE || my !== NAV) return;
  IDLE_DONE = true;
  const links = Array.from(document.querySelectorAll('nav a[href]')).map((a) => a.href).filter((h) => spaOk(new URL(h)) && !CACHE.has(h.split('#')[0]));
  for (const h of links) {
    if (my !== NAV) { IDLE_DONE = false; return; }       // the user moved on: try again later
    await new Promise((ok) => (window.requestIdleCallback || ((f) => _st(f, 200)))(ok));
    await prefetch(h);
  }
}

function installRouter() {
  if (window.__fsRouter) return;
  window.__fsRouter = true;
  const linkOf = (ev) => {
    const a = ev.target.closest && ev.target.closest('a[href]');
    if (!a || a.target || a.hasAttribute('download')) return null;
    const u = new URL(a.href, location.href);
    if (u.pathname === location.pathname && u.search === location.search && u.hash) return null;   // a jump inside this page
    return spaOk(u) ? u : null;
  };
  document.addEventListener('click', (ev) => {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    const u = linkOf(ev);
    if (!u) return;
    ev.preventDefault();
    if (u.href !== location.href) history.pushState(null, '', u.href);
    show(u.href, {});
  });
  const warm = (ev) => { const u = linkOf(ev); if (u) prefetch(u.href); };
  document.addEventListener('mouseover', warm, { passive: true });
  document.addEventListener('touchstart', warm, { passive: true });
  document.addEventListener('focusin', warm);
  window.addEventListener('popstate', () => {
    if (!spaOk(new URL(location.href)) && FULL.has(pageOf(location.href).key)) { location.reload(); return; }
    show(location.href, {});
  });
}

/* =====================================================================
 * Start the site (the first page of a visit)
 * ===================================================================== */
export async function startPage() {
  installFetchShim();
  const { key } = pageOf(location.href);
  if (key === 'logout') { dropCache(); location.replace('login.html'); return; }
  const why = checkSession(true);
  if (why) {
    dropCache();
    if (why === 'expired') flash('Your session ended. Please sign in again.', 'err');
    location.replace('login.html' + (key !== 'index' ? '?next=' + encodeURIComponent(location.pathname.split('/').pop() + location.search) : ''));
    return;
  }
  installForms();
  installRouter();
  installTracking();
  loadCache();
  const saved = (() => { try { const v = JSON.parse(sessionStorage.getItem('fs_post_page') || 'null'); sessionStorage.removeItem('fs_post_page'); return v; } catch (er) { return null; } })();
  if (FULL.has(key) || saved) {
    // camera pages, the Appearance editor and "a form came back with a mistake" use the original one-time start
    try {
      const theme = await theme_live();
      const css = theme_css(theme);
      let st = document.getElementById('fs-theme');
      if (css !== '') { if (!st) { st = document.createElement('style'); st.id = 'fs-theme'; document.head.appendChild(st); } st.textContent = css; }
      await sweep_closing();
      await occupancy_heal();
      let r;
      if (saved && new URL(saved.url, location.href).href === location.href) {
        const mod = await import('./pages/' + key + '.js');
        r = { html: saved.html, title: saved.title, active: saved.active, mod, ctx: { key, method: 'GET', GET: toObj(new URLSearchParams(location.search)), POST: {}, url: new URL(location.href) } };
      } else {
        r = await handle(key, location.href, 'GET', null);
      }
      if (r.redirect) { go(r.redirect, false); return; }
      if (r.json !== undefined) { document.body.textContent = JSON.stringify(r.json); return; }
      if (r.raw) { if (r.mod.after) await r.mod.after(r.ctx, r); return; }
      document.title = r.title + ' · FitSync Admin · ' + cfg('gym_name');
      if (PG5.includes(r.active)) document.body.classList.add('pg5');
      document.body.classList.add('rdm');
      document.body.innerHTML = (await page_start(r.title, r.active, theme)) + r.html + '</main></div>';
      const f = flash();
      if (f) document.body.insertAdjacentHTML('beforeend', toast_html(f[0], f[1] === 'err'));
      T.on = true;
      await runScript('assets/app.js');
      if (PG5.includes(r.active)) await runScript('assets/pager.js');
      await runScript('assets/tsearch.js');
      if (r.mod.after) await r.mod.after(r.ctx, r);
      _st(deskJobs, 1500);
      import('./facecam.js').then((m) => m.faceCamBoot(key)).catch(() => {});
    } catch (er) {
      console.error(er);
      if (er && er.code === 'SIGNED_OUT') { clearSession(); location.replace('login.html'); return; }
      document.body.innerHTML = '<div style="font-family:sans-serif;padding:40px;color:#fff;background:#121212;min-height:100vh"><h1>Something went wrong</h1>'
        + '<p>' + e(er && er.message ? er.message : String(er)) + '</p><p><a href="index.html" style="color:#FFE600">Back to Overview</a> · <a href="login.html" style="color:#FFE600">Sign in again</a></p></div>';
    }
    return;
  }
  await show(location.href, { first: true });
  import('./facecam.js').then((m) => m.faceCamBoot(key)).catch(() => {});
}
