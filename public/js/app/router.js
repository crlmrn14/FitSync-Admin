import { checkSession, clearSession } from '../auth.js';
import { cfg } from '../config.js';
import { e } from '../util.js';
import { sweep_closing } from '../features/attendance/checkins.js';
import { occupancy_heal } from '../features/attendance/occupancy.js';
import { theme_css, theme_live } from '../features/appearance/theme.js';
import { audit } from '../features/reports/audit.js';
import { initAdminUi } from '../ui/admin-ui.js';
import { toast_html } from '../ui/toasts.js';
import { resetData } from './data-cache.js';
import { deskJobs } from './desk-jobs.js';
import { installForms } from './forms.js';
import { cleanupPage, installTracking, pageScope, scheduleOutsidePage } from './page-lifecycle.js';
import { handle, installFetchShim, isPageKey, loadPage, pageOf, toObj } from './page-requests.js';
import { Redirect } from './page-response.js';
import { flash } from './session.js';
import { page_start } from './shell.js';

/* ---------------------------------------------------------------------
 * Instant page switching
 *  - The site is loaded once. Menu links swap the page in place (no reload, no new downloads).
 *  - A page seen before is shown at once from memory, then refreshed in the background.
 *  - Pages in the menu are prepared in the background (on hover / touch, and once when the desk is idle).
 *  - Camera pages and the Appearance editor still open normally.
 * --------------------------------------------------------------------- */
const PG5 = ['index', 'members', 'payments'];
const FULL = new Set(['checkins', 'faces', 'face_enroll', 'face_match', 'appearance', 'report_print', 'logout', 'audit']);
const CACHE = new Map();                    // href -> { html, title, active, r, css, t }
const CACHE_KEY = 'fs_pc', CACHE_MAX = 12, CACHE_AGE = 10 * 60000;
let NAV = 0;
const BUILDING = new Map();

function spaOk(u) {
  if (u.origin !== location.origin) return false;
  const { key } = pageOf(u.href);
  if (!isPageKey(key) || FULL.has(key)) return false;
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

/** Open another page. After a change (fresh) the cached copies are dropped so the page shows the new data. */
function go(to, fresh = true) {
  const t = new URL(to, location.href);
  if (fresh) dropCache();
  if (!spaOk(t)) { if (t.href === location.href) location.reload(); else location.href = t.href; return; }
  if (t.href !== location.href) history.pushState(null, '', t.href);
  show(t.href, { fresh });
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
  pageScope.on = false;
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
  pageScope.on = true;
  initAdminUi(PG5.includes(entry.active));
  const mod = await loadPage(key);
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
      scheduleOutsidePage(async () => {                              // refresh in the background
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
    scheduleOutsidePage(deskJobs, 1500);
    scheduleOutsidePage(() => prefetchIdle(my), 2500);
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
    await new Promise((ok) => (window.requestIdleCallback || ((f) => scheduleOutsidePage(f, 200)))(ok));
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
  installForms({ go, show, spaOk });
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
        const mod = await loadPage(key);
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
      pageScope.on = true;
      initAdminUi(PG5.includes(r.active));
      if (r.mod.after) await r.mod.after(r.ctx, r);
      scheduleOutsidePage(deskJobs, 1500);
      import('../features/attendance/facecam.js').then((m) => m.faceCamBoot(key)).catch(() => {});
    } catch (er) {
      console.error(er);
      if (er && er.code === 'SIGNED_OUT') { clearSession(); location.replace('login.html'); return; }
      document.body.innerHTML = '<div style="font-family:sans-serif;padding:40px;color:#fff;background:#121212;min-height:100vh"><h1>Something went wrong</h1>'
        + '<p>' + e(er && er.message ? er.message : String(er)) + '</p><p><a href="index.html" style="color:#FFE600">Back to Overview</a> · <a href="login.html" style="color:#FFE600">Sign in again</a></p></div>';
    }
    return;
  }
  await show(location.href, { first: true });
  import('../features/attendance/facecam.js').then((m) => m.faceCamBoot(key)).catch(() => {});
}
