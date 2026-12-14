import { flash } from './session.js';
import { handle, pageOf, toObj } from './page-requests.js';

/** Forms with method="post" are answered by the page module (data-confirm / data-ask are asked first). */
export function installForms({ go, show, spaOk }) {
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
