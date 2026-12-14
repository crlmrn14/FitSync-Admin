// FitSync Admin - Appearance / site theme (port of includes/theme.php).
//   settings/theme   applied (live theme), appApplied, lib (custom themes), hidden (removed built-ins)
//   themeImages/{id} data: the uploaded background picture as a JPEG data URL (there is no file server any more)
// A picture is still referenced as "u:<16 hex>.jpg"; a built-in picture as one of the GALLERY keys.

import { db, fetchPath } from '../../fs.js';
import { clean_text, date, sha256hex, isObj } from '../../util.js';

export const THEME_BUILTIN_KEYS = ['fitsync', 'halloween', 'christmas', 'newyear'];
/** Built-in background pictures (files in assets/bg/). */
export const THEME_GALLERY_NAMES = {
  grain: ['Concrete grain', 'concrete-grain.png'],
  iron: ['Iron edge', 'iron-edge.png'],
  ropes: ['Battle ropes', 'battle-ropes.png'],
  ember: ['Ember glow', 'ember-glow.png'],
  contour: ['Contour lines', 'contour-lines.png'],
};
export const THEME_GALLERY = {};
Object.keys(THEME_GALLERY_NAMES).forEach((k) => { THEME_GALLERY[k] = 'assets/bg/' + THEME_GALLERY_NAMES[k][1]; });
/** Themes saved with the old built-in backgrounds get the closest new picture. */
const GALLERY_OLD = { mat: 'grain', plate: 'iron', dusk: 'ember', steel: 'contour', chalk: 'ropes' };

export function theme_base() {
  return { name: 'FitSync', d: 'The current brand look', page: '#121212', card: '#1C1C1C', side: '#0A0A0A', btn: '#FFE600', btnt: '#0A0A0A',
    sec: '#D8141B', acc: '#FFE600', txt: '#FFFFFF', bg: 'color', img: '', fx: 50, fy: 50, dim: 50, blur: 0, shape: 10, fill: 'filled', deco: 'none', anim: 'off' };
}
const SIG = ['page', 'card', 'side', 'btn', 'btnt', 'sec', 'acc', 'txt', 'bg', 'img', 'fx', 'fy', 'dim', 'blur', 'shape', 'fill', 'deco', 'anim'];
export function theme_sig(t) { return SIG.map((k) => String(t[k] ?? '').toLowerCase()).join('|') + '|'; }
export function theme_is_default(t) { return theme_sig(t) === theme_sig(theme_base()); }

export function theme_sanitize(t, allowData = false) {
  const b = theme_base();
  if (!isObj(t)) return b;
  const o = Object.assign({}, b);
  ['page', 'card', 'side', 'btn', 'btnt', 'sec', 'acc', 'txt'].forEach((k) => { const v = String(t[k] ?? ''); if (/^#[0-9a-fA-F]{6}$/.test(v)) o[k] = v.toUpperCase(); });
  const en = (k, ok) => { const v = String(t[k] ?? ''); if (ok.includes(v)) o[k] = v; };
  en('bg', ['color', 'gradient', 'stripes', 'image']); en('fill', ['filled', 'outline']); en('deco', ['none', 'halloween', 'christmas', 'newyear']); en('anim', ['on', 'off']);
  const shape = parseInt(t.shape ?? 10, 10);
  o.shape = [4, 10, 99].includes(shape) ? shape : 10;
  const cl = (k, lo, hi, d) => { const v = parseInt(t[k] ?? d, 10); return Math.max(lo, Math.min(hi, isNaN(v) ? d : v)); };
  o.fx = cl('fx', 0, 100, 50); o.fy = cl('fy', 0, 100, 50); o.dim = cl('dim', 0, 85, 50); o.blur = cl('blur', 0, 12, 0);
  o.name = clean_text(t.name ?? b.name, 24) || 'Untitled';
  o.d = clean_text(t.d ?? '', 40);
  let img = String(t.img ?? '');
  if (GALLERY_OLD[img]) img = GALLERY_OLD[img];
  if (img === '' || THEME_GALLERY[img] || /^u:[a-f0-9]{16}\.jpg$/.test(img)) o.img = img;
  else if (allowData && img.indexOf('data:image/jpeg;base64,') === 0) o.img = img;
  else o.img = '';
  if (o.bg === 'image' && o.img === '') o.bg = 'color';
  if (t.c) o.c = 1;
  return o;
}

/* ---------- background pictures (Firestore themeImages) ---------- */
function loadImage(src) {
  return new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = src; });
}
/** Re-encode a picture as a JPEG data URL no bigger than maxChars (a Firestore document holds at most 1 MiB). */
export async function jpegFit(src, maxSide, maxChars) {
  const im = await loadImage(src);
  let k = Math.min(1, maxSide / Math.max(im.naturalWidth, im.naturalHeight));
  for (let pass = 0; pass < 6; pass++) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
    const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
    for (const q of [0.86, 0.78, 0.7, 0.6, 0.5, 0.4]) {
      const out = c.toDataURL('image/jpeg', q);
      if (out.length <= maxChars) return out;
    }
    k *= 0.8;
  }
  return null;
}
const IMG_CACHE = {};
export async function theme_store_image(dataUrl) {
  const fit = await jpegFit(dataUrl, 1920, 900000);
  if (!fit) return null;
  const name = (await sha256hex(fit)).slice(0, 16) + '.jpg';
  const id = name.slice(0, 16);
  const have = await db().getReference('themeImages/' + id).getValue();
  if (!isObj(have)) await db().getReference('themeImages/' + id).set({ data: fit, at: Math.floor(Date.now() / 1000) });
  IMG_CACHE[name] = fit;
  return 'u:' + name;
}
export async function theme_persist_image(t) {
  if (String(t.img).indexOf('data:') === 0) {
    const u = await theme_store_image(t.img);
    if (u === null) return false;
    t.img = u;
  }
  return true;
}
export async function theme_cleanup_files(keep) {
  const rows = await fetchPath('themeImages');
  for (const id of Object.keys(rows)) if (!keep.includes('u:' + id + '.jpg')) await db().getReference('themeImages/' + id).remove();
}
/** The data URL behind "u:<name>" (cached in this browser). */
export async function theme_image_data(ref) {
  const m = String(ref).match(/^u:([a-f0-9]{16})\.jpg$/);
  if (!m) return null;
  const name = m[1] + '.jpg';
  if (IMG_CACHE[name]) return IMG_CACHE[name];
  try { const c = localStorage.getItem('fs_ti_' + m[1]); if (c) { IMG_CACHE[name] = c; return c; } } catch (er) { /* none */ }
  let doc = null;
  try { doc = await db().getReference('themeImages/' + m[1]).getValue(); } catch (er) { doc = null; }
  if (!isObj(doc) || !doc.data) return null;
  IMG_CACHE[name] = doc.data;
  try {
    Object.keys(localStorage).forEach((k) => { if (k.indexOf('fs_ti_') === 0) localStorage.removeItem(k); });
    localStorage.setItem('fs_ti_' + m[1], doc.data);
  } catch (er) { /* too big for this browser's storage: fine */ }
  return doc.data;
}
export function theme_image_cached(ref) {
  const m = String(ref).match(/^u:([a-f0-9]{16})\.jpg$/);
  return m ? (IMG_CACHE[m[1] + '.jpg'] || null) : null;
}

/* ---------- saved themes ---------- */
export async function theme_store() {
  let d = await db().getReference('settings/theme').getValue();
  d = isObj(d) ? d : {};
  const lib = {};
  Object.keys(isObj(d.lib) ? d.lib : {}).forEach((k) => { if (/^c\d{6,16}$/.test(k)) { const c = theme_sanitize(d.lib[k]); c.c = 1; lib[k] = c; } });
  const hidden = String(d.hidden || '').split(',').filter((k) => THEME_BUILTIN_KEYS.includes(k));
  return { applied: d.applied ? theme_sanitize(d.applied) : theme_base(), app: d.appApplied ? theme_sanitize(d.appApplied) : theme_base(), lib, hidden };
}

/** The live theme (cached for 60 s in this browser; also used by the sign-in page before anyone is signed in). */
export async function theme_live(fresh = false) {
  let c = null;
  try { c = JSON.parse(localStorage.getItem('fs_theme') || 'null'); } catch (er) { c = null; }
  if (!fresh && c && Date.now() - (c.t || 0) < 60000) { await preloadImg(c.v); return c.v; }
  let v;
  try { v = theme_sanitize(await db().getReference('settings/theme/applied').getValue()); } catch (er) { v = c ? c.v : theme_base(); }
  try { localStorage.setItem('fs_theme', JSON.stringify({ t: Date.now(), v })); } catch (er) { /* ignore */ }
  await preloadImg(v);
  return v;
}
export function theme_cached() {
  try { const c = JSON.parse(localStorage.getItem('fs_theme') || 'null'); return c ? theme_sanitize(c.v) : theme_base(); } catch (er) { return theme_base(); }
}
export function theme_forget() { try { localStorage.removeItem('fs_theme'); } catch (er) { /* ignore */ } }
async function preloadImg(t) { if (t && t.bg === 'image' && String(t.img).indexOf('u:') === 0) await theme_image_data(t.img); }
export async function theme_cached_with_image() {
  const t = theme_cached();
  if (t.bg === 'image' && t.img.indexOf('u:') === 0) {
    const m = t.img.match(/^u:([a-f0-9]{16})\.jpg$/);
    try { const d = m && localStorage.getItem('fs_ti_' + m[1]); if (d) IMG_CACHE[m[1] + '.jpg'] = d; } catch (er) { /* none */ }
  }
  return t;
}

/* ---------- colours ---------- */
export function theme_lum(h) {
  const c = [1, 3, 5].map((i) => { const v = parseInt(h.substr(i, 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function theme_readable(h) { return theme_lum(h) > 0.4 ? '#0A0A0A' : '#FFFFFF'; }
export function theme_bg_css(t) {
  if (t.bg === 'gradient') return 'linear-gradient(160deg,' + t.page + ' 0%,color-mix(in srgb,' + t.sec + ' 30%,' + t.page + ') 100%)';
  if (t.bg === 'stripes') return 'repeating-linear-gradient(-24deg,' + t.page + ' 0 26px,color-mix(in srgb,' + t.acc + ' 9%,' + t.page + ') 26px 32px)';
  return t.page;
}
export function theme_img_css(t) {
  if (String(t.img).indexOf('u:') === 0) {
    const d = theme_image_cached(t.img);
    return d ? "url('" + d + "') " + t.fx + '% ' + t.fy + '%/cover no-repeat' : '#000';
  }
  if (String(t.img).indexOf('data:') === 0) return "url('" + t.img + "') " + t.fx + '% ' + t.fy + '%/cover no-repeat';
  return THEME_GALLERY[t.img] ? "url('" + THEME_GALLERY[t.img] + "') " + t.fx + '% ' + t.fy + '%/cover no-repeat,#111' : '#000';
}

/** CSS for the whole admin site. Empty for the default look, so the stylesheet alone draws it exactly as before. */
export function theme_css(t) {
  if (theme_is_default(t)) return '';
  const T = (k) => t[k];
  const mix = (p, w) => 'color-mix(in srgb,var(--fs-txt) ' + p + '%,' + w + ')';
  const img = t.bg === 'image';
  const accT = theme_readable(t.acc), secT = theme_readable(t.sec);
  let o = ':root{--fs-pg:' + T('page') + ';--fs-card:' + T('card') + ';--fs-side:' + T('side') + ';--fs-btn:' + T('btn')
    + ';--fs-btnt:' + T('btnt') + ';--fs-sec:' + T('sec') + ';--fs-sect:' + secT + ';--fs-acc:' + T('acc')
    + ';--fs-txt:' + T('txt') + ';--fs-dim:' + t.dim + '%;--fs-blur:' + t.blur + 'px;--fs-r:' + t.shape + 'px;'
    + '--ink:var(--fs-pg);--bg:var(--fs-side);--card:var(--fs-card);--txt:var(--fs-txt);--yel:var(--fs-acc);--red:var(--fs-sec);'
    + '--c2:' + mix(10, 'var(--fs-card)') + ';--line:' + mix(14, 'transparent') + ';--mut:' + mix(62, 'transparent') + '}';
  o += 'body{background:' + (img ? T('page') : theme_bg_css(t)) + ';background-attachment:fixed}';
  o += '.app{position:relative;z-index:1}';
  if (img) {
    o += '.fs-i{position:fixed;inset:-14px;z-index:0;pointer-events:none;background:' + theme_img_css(t) + ';filter:blur(var(--fs-blur))}';
    o += '.fs-x{position:fixed;inset:0;z-index:0;pointer-events:none;background:color-mix(in srgb,var(--fs-pg) var(--fs-dim),transparent)}';
  }
  o += 'aside:before{background:var(--fs-btn)}aside:after{background:var(--fs-acc)}';
  o += 'aside .logo{position:relative;z-index:1}';
  o += 'nav a{color:' + mix(62, 'transparent') + ';text-shadow:0 1px 3px var(--fs-side)}';
  o += 'nav a:hover{color:var(--fs-txt);background:' + mix(8, 'transparent') + '}';
  o += 'nav a[aria-current="page"]{color:var(--fs-txt);background:' + mix(13, 'transparent') + '}';
  const r = 'border-radius:var(--fs-r)';
  if (t.fill === 'outline') {
    o += '.btn{background:transparent;color:var(--fs-btn);border:2px solid var(--fs-btn);' + r + '}';
    o += '.btn.red{background:transparent;color:var(--fs-sec);border:2px solid var(--fs-sec)}';
  } else {
    o += '.btn{background:var(--fs-btn);color:var(--fs-btnt);' + r + '}';
    o += '.btn.red{background:var(--fs-sec);color:var(--fs-sect)}';
  }
  o += '.btn.gh,.btn.ghost{background:none;color:var(--fs-txt);border:1.5px solid var(--line);' + r + '}';
  o += '.chip.on,.me i,.toast{background:var(--fs-acc);color:' + accT + '}.chip.on{border-color:var(--fs-acc)}';
  o += '.toast.err{background:var(--fs-sec);color:var(--fs-sect)}';
  o += 'input,select,textarea{background:color-mix(in srgb,var(--fs-pg) 60%,#000)}';
  o += '.login{position:relative;z-index:1}';
  o += '.hero{color:var(--fs-sect);background:' + (t.deco !== 'none' ? 'var(--fs-side)' : 'var(--fs-sec)') + '}';
  o += '.hero small{color:color-mix(in srgb,var(--fs-sect) 75%,transparent)}';
  o += '.hero:before{background:var(--fs-btn)}.hero:after{background:var(--fs-pg)}';
  o += '.hero .lg{background:var(--fs-pg)}.hero h2 span{color:var(--fs-pg)}';
  if (t.deco !== 'none') o += '.hero{color:var(--fs-txt)}.hero small{color:color-mix(in srgb,var(--fs-txt) 62%,transparent)}.hero h2 span{color:var(--fs-acc)}';
  o += '.livecard{background:linear-gradient(135deg,var(--fs-card) 0 60%,color-mix(in srgb,var(--fs-sec) 22%,var(--fs-card)))}';
  return o;
}

/* ---------- seasonal ambience ---------- */
export function theme_bits(n, cls, x0, xr, col) {
  let h = '';
  for (let i = 0; i < n; i++) {
    const x = x0 + ((i * 37) % xr), y = 5 + ((i * 53) % 80), s = 2 + (i % 3), d = 7 + ((i * 5) % 6), dl = -((i * 3) % d);
    h += '<i class="fs-' + cls + '" style="--x:' + x + '%;--y:' + y + '%;--s:' + s + 'px;--d:' + d + 's;--dl:' + dl + 's;--c:' + col + '"></i>';
  }
  return h;
}
export function theme_burst(cls, style = '') {
  return '<svg class="fs-fw' + (cls !== '' ? ' ' + cls : '') + '"' + (style !== '' ? ' style="' + style + '"' : '') + ' viewBox="-20 -20 40 40"><g stroke="currentColor" stroke-width="1" stroke-linecap="round"><path d="M0 -6V-16M0 6V16M-6 0H-16M6 0H16M-4.2 -4.2L-11 -11M4.2 -4.2L11 -11M-4.2 4.2L-11 11M4.2 4.2L11 11"/></g><circle r="1.2" fill="currentColor"/></svg>';
}
export function theme_side_deco(t) {
  const d = t.deco;
  if (d === 'none') return '';
  let h = '<div class="fs-a" aria-hidden="true">';
  if (d === 'halloween') h += '<div class="fs-fog a"></div><div class="fs-fog b"></div>' + theme_bits(9, 'em', 6, 86, 'var(--fs-btn)');
  else if (d === 'christmas') h += '<div class="fs-sweep"></div><div class="fs-fog a" style="--fs-sec:var(--fs-acc);opacity:.5"></div>' + theme_bits(12, 'sn', 4, 88, '#fff');
  else if (d === 'newyear') h += '<div class="fs-sweep"></div>' + theme_burst('', 'left:8px;top:32%') + theme_burst('', 'right:6px;top:50%;width:42px') + theme_bits(8, 'em', 6, 86, 'var(--fs-acc)') + '<div class="fs-cdw"><small>Midnight in</small><b class="fs-cd"></b></div>';
  return h + '</div>';
}
export function theme_main_deco(t) {
  const d = t.deco;
  if (d === 'none') return '';
  if (d === 'halloween') return '<div class="fs-d" aria-hidden="true"><div class="fs-moon"></div><div class="fs-glow"></div>' + theme_bits(8, 'em', 52, 44, 'var(--fs-btn)') + '</div>';
  if (d === 'christmas') {
    const c = ['#F2D9A0', '#D9B86C', '#E8A2A2', '#F6F2EA'];
    let h = '<div class="fs-d" aria-hidden="true"><div class="fs-wire"></div>';
    for (let i = 0; i < 12; i++) h += '<i class="fs-bl" style="left:' + Math.round((4 + i * 8.6) * 10) / 10 + '%;--c:' + c[i % 4] + '"></i>';
    return h + theme_bits(10, 'sn', 52, 44, '#fff') + '<div class="fs-glow"></div></div>';
  }
  return '<div class="fs-d" aria-hidden="true">' + theme_bits(12, 'em', 52, 44, 'var(--fs-acc)') + theme_burst('fs-f1') + theme_burst('fs-f2') + '<div class="fs-yr">' + (parseInt(date('Y'), 10) + 1) + '</div></div>';
}
export function theme_layers(t) {
  if (theme_is_default(t)) return '';
  let h = '';
  if (t.bg === 'image') h += '<div class="fs-i" aria-hidden="true"></div><div class="fs-x" aria-hidden="true"></div>';
  return h + theme_main_deco(t);
}
export function theme_aside_class(t) {
  if (theme_is_default(t)) return '';
  return (t.deco !== 'none' ? ' fs-dc' : '') + (t.anim === 'on' ? ' fs-an' : '');
}

/* ---------- member app theme (settings/appTheme, read live by the Android app) ---------- */
const ASIG = ['page', 'card', 'btn', 'btnt', 'sec', 'acc', 'txt', 'bg', 'img', 'dim', 'shape', 'fill'];
export function theme_app_is_default(t) {
  const s = (x) => ASIG.map((k) => String(x[k] ?? '').toLowerCase()).join('|');
  return s(t) === s(theme_base());
}
export async function theme_app_doc(t) {
  const v = Math.floor(Date.now() / 1000);
  if (theme_app_is_default(t)) return { on: false, v, name: t.name };
  const doc = { on: true, v, name: t.name, page: t.page, card: t.card, btn: t.btn, btnt: t.btnt, sec: t.sec, acc: t.acc, txt: t.txt,
    bg: t.bg, gal: '', img: '', dim: t.dim, shape: t.shape, fill: t.fill };
  if (t.bg === 'image') {
    // built-in pictures go to the app as a picture too (the app only knows its own older built-ins by name)
    const src = THEME_GALLERY[t.img] ? new URL(THEME_GALLERY[t.img], location.href).href : await theme_image_data(t.img);
    const small = src ? await jpegFit(src, 1280, 520000) : null;
    if (!small) return null;
    doc.img = small;
  }
  return doc;
}
export async function theme_app_publish(t) {
  const doc = await theme_app_doc(t);
  if (doc === null) return 'The background picture is too large for the app. Try a simpler picture.';
  await db().getReference('settings/appTheme').set(doc);
  return null;
}
