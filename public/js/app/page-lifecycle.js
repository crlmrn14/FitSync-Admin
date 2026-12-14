export const pageScope = { on: false, iv: new Set(), to: new Set(), ls: [] };
const _si = window.setInterval.bind(window);
export const scheduleOutsidePage = window.setTimeout.bind(window);
const _ci = window.clearInterval.bind(window), _ct = window.clearTimeout.bind(window);
window.__fsRaw = { st: scheduleOutsidePage, ct: _ct, si: _si, ci: _ci };   // timers that live across pages (the face camera)

/* timers and document listeners a page adds are removed when another page opens */
export function installTracking() {
  if (window.__fsTrack) return;
  window.__fsTrack = true;
  window.setInterval = (f, ms, ...a) => { const id = _si(f, ms, ...a); if (pageScope.on) pageScope.iv.add(id); return id; };
  // short timeouts are left alone: libraries (the face models) use them internally and must finish
  window.setTimeout = (f, ms, ...a) => { const id = scheduleOutsidePage(f, ms, ...a); if (pageScope.on && ms >= 500) pageScope.to.add(id); return id; };
  window.clearInterval = (id) => { pageScope.iv.delete(id); _ci(id); };
  window.clearTimeout = (id) => { pageScope.to.delete(id); _ct(id); };
  [document, window].forEach((tg) => {
    const add = tg.addEventListener.bind(tg);
    tg.addEventListener = (type, fn, opt) => { if (pageScope.on) pageScope.ls.push([tg, type, fn, opt]); return add(type, fn, opt); };
  });
}
export function cleanupPage() {
  pageScope.iv.forEach((id) => _ci(id)); pageScope.to.forEach((id) => _ct(id));
  pageScope.iv.clear(); pageScope.to.clear();
  pageScope.ls.forEach(([tg, type, fn, opt]) => tg.removeEventListener(type, fn, opt));
  pageScope.ls = [];
  document.querySelectorAll('body video').forEach((v) => { try { (v.srcObject && v.srcObject.getTracks ? v.srcObject.getTracks() : []).forEach((t) => t.stop()); } catch (er) { /* ignore */ } });
  document.querySelectorAll('.rd-alerts,.rd-dim,.toast.js').forEach((el) => el.remove());
}
