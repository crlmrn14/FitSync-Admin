import { rdEl, rdTxt } from './dom.js';

/**
 * Styled confirm (replaces the browser's confirm box).
 * fsConfirm({ kick, title (HTML), text, rows: [[label, value]], msg: { t, b }, yes, no, danger, icon }, onYes)
 */
export function showConfirm(o, onYes) {
  var prev = document.activeElement;
  var dim = rdEl('div', 'rd-dim');
  var box = rdEl('div', 'rd-cf');
  box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'rd-cf-t');
  var h = '<div>' + (o.kick ? '<span class="rd-lab">' + rdTxt(o.kick) + '</span>' : '') + '<h2 id="rd-cf-t">' + o.title + '</h2>' + (o.text ? '<p>' + rdTxt(o.text) + '</p>' : '') + '</div>';
  if ((o.rows && o.rows.length) || o.msg) {
    h += '<div class="rd-sum">';
    (o.rows || []).forEach(function (r) { h += '<div><span>' + rdTxt(r[0]) + '</span><b>' + rdTxt(r[1]) + '</b></div>'; });
    if (o.msg) h += '<div class="msg"><b>' + rdTxt(o.msg.t) + '</b><span class="rd-mut">' + rdTxt(o.msg.b) + '</span></div>';
    h += '</div>';
  }
  h += '<div class="ft"><button type="button" class="rd-btn o md" data-no>' + rdTxt(o.no || 'Cancel') + '</button>'
    + '<button type="button" class="rd-btn md' + (o.danger ? ' red' : '') + '" data-yes>' + (o.icon || '') + rdTxt(o.yes || 'Yes') + '</button></div>';
  box.innerHTML = h;
  dim.appendChild(box);
  document.body.appendChild(dim);
  var close = function () { dim.remove(); document.removeEventListener('keydown', key, true); if (prev && prev.focus) prev.focus(); };
  var key = function (e) {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'Tab') {   // keep the focus inside the box
      var f = box.querySelectorAll('button'); var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener('keydown', key, true);
  box.querySelector('[data-no]').addEventListener('click', close);
  box.querySelector('[data-yes]').addEventListener('click', function () { close(); onYes(); });
  dim.addEventListener('click', function (e) { if (e.target === dim) close(); });
  box.querySelector('[data-yes]').focus();
}

// Styled confirm for forms. <form data-ask="Remove this?" data-yes="Yes, remove">  (neutral = a yellow Yes)
export function askForConfirmation(text, yesLabel, onYes, neutral) {
  showConfirm({ kick: 'Please confirm', title: rdTxt(text), yes: yesLabel || 'Yes', danger: !neutral }, onYes);
}
