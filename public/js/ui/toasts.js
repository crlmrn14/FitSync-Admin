import { e } from '../util.js';
import { rdEl, rdTxt } from './dom.js';

var RD_TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
var RD_BANG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16v.5"/></svg>';
var RD_X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';

/** The flash message as a toast (bottom centre). */
export function toast_html(text, err) {
  return '<div class="toast rd-t' + (err ? ' err' : '') + '" id="toast" role="' + (err ? 'alert' : 'status') + '">' + (err ? RD_BANG : RD_TICK) + '<span class="tx">' + e(text) + '</span>'
    + (err ? '<button class="tx-x" type="button" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12"/></svg></button>' : '') + '</div>';
}

// Dismiss the flash rendered with the new page.
export function initFlashToast() {
  var t = document.getElementById('toast');
  if (!t) return;
  var x = t.querySelector('.tx-x');
  var hide = function () { t.classList.add('hide'); };
  if (x) x.addEventListener('click', hide);
  setTimeout(hide, t.classList.contains('err') ? 8000 : 4000);
}

export function showToast(text, isErr) {
  var old = document.querySelector('.toast.js');
  if (old !== null) { old.remove(); }
  var err = isErr === 1 || isErr === true;
  var t = rdEl('div', 'toast js rd-t' + (err ? ' err' : ''), (err ? RD_BANG : RD_TICK) + '<span class="tx">' + rdTxt(text) + '</span>'
    + (err ? '<button class="tx-x" type="button" aria-label="Close">' + RD_X + '</button>' : ''));
  t.setAttribute('role', err ? 'alert' : 'status');
  document.body.appendChild(t);
  var gone = function () { t.classList.add('hide'); setTimeout(function () { t.remove(); }, 500); };
  var x = t.querySelector('.tx-x'); if (x) x.addEventListener('click', gone);
  setTimeout(gone, err ? 8000 : 4000);
}
