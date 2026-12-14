import { JsonOut, Redirect } from './page-response.js';

/* =====================================================================
 * Requests: GET/POST of the old .php pages, answered by the page modules
 * ===================================================================== */
const PAGES = ['index', 'members', 'member', 'equipment', 'checkins', 'facecheckin', 'faces', 'face_match', 'face_enroll', 'walkins', 'payments',
  'apppayments', 'requests', 'rates', 'notices', 'reports', 'report_print', 'accounts', 'account', 'appearance', 'logout', 'audit'];

export function isPageKey(key) {
  return PAGES.includes(key);
}

export function pageOf(url) {
  const u = new URL(url, location.href);
  let k = u.pathname.split('/').pop().replace(/\.(html|php)$/, '');
  if (k === '') k = 'index';
  return { key: k, url: u };
}

export function toObj(params) {
  const o = {};
  for (const [k, v] of params) {
    if (k.endsWith('[]')) { const kk = k.slice(0, -2); (o[kk] = o[kk] || []).push(v); } else o[k] = v;
  }
  return o;
}

export function loadPage(key) {
  return import('../pages/' + key + '.js');
}

export async function handle(key, url, method, post) {
  if (!isPageKey(key)) return { redirect: 'index.html' };
  const mod = await loadPage(key);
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
export function installFetchShim() {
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
