// Toast (flash message): bottom centre, gone in 4 s (an error stays until closed or 8 s)
(function () {
  var t = document.getElementById('toast');
  if (!t) return;
  var x = t.querySelector('.tx-x');
  var hide = function () { t.classList.add('hide'); };
  if (x) x.addEventListener('click', hide);
  setTimeout(hide, t.classList.contains('err') ? 8000 : 4000);
})();

// Notification bell: pop-over on a computer, full-width sheet on a phone
(function () {
  var b = document.getElementById('bell'), p = document.getElementById('np');
  if (!b || !p) return;
  var set = function (on) { p.classList.toggle('on', on); b.setAttribute('aria-expanded', on ? 'true' : 'false'); };
  b.addEventListener('click', function () { set(!p.classList.contains('on')); });
  var x = document.getElementById('np-x');
  if (x) x.addEventListener('click', function () { set(false); b.focus(); });
  document.addEventListener('click', function (e) {
    if (!e.target.closest('#np') && !e.target.closest('#bell')) set(false);
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && p.classList.contains('on')) { set(false); b.focus(); } });
  p.querySelectorAll('.rd-seg [data-f]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var f = btn.getAttribute('data-f');
      p.querySelectorAll('.rd-seg [data-f]').forEach(function (o) { o.setAttribute('aria-pressed', o === btn ? 'true' : 'false'); });
      p.querySelectorAll('[data-cat]').forEach(function (g) { g.hidden = f !== 'all' && g.getAttribute('data-cat') !== f; });
    });
  });
})();

// Phone menu (hamburger)
(function () {
  var ham = document.getElementById('rd-ham'), menu = document.getElementById('rd-menu');
  if (!ham || !menu) return;
  var set = function (on) {
    document.body.classList.toggle('menu-on', on);
    ham.setAttribute('aria-expanded', on ? 'true' : 'false');
    if (on) { menu.setAttribute('tabindex', '-1'); menu.focus(); } else ham.focus();
  };
  ham.addEventListener('click', function () { set(true); });
  var x = document.getElementById('rd-menu-x'), sc = document.getElementById('rd-scrim');
  if (x) x.addEventListener('click', function () { set(false); });
  if (sc) sc.addEventListener('click', function () { set(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && document.body.classList.contains('menu-on')) set(false); });
  window.addEventListener('resize', function () { if (window.innerWidth > 760 && document.body.classList.contains('menu-on')) set(false); });
})();

// Confirm dialogs: <form data-confirm="Are you sure?">  (checked by js/layout.js before the form is sent)

// Auto-submit: <select data-autosubmit>  (CSP blocks inline onchange handlers)
document.querySelectorAll('[data-autosubmit]').forEach(function (el) {
  el.addEventListener('change', function () { el.form.requestSubmit(); });
});

// Clickable table rows: <tr data-href="member.php?id=...">
document.querySelectorAll('tr[data-href]').forEach(function (r) {
  var go = function () { location.href = r.dataset.href; };
  r.addEventListener('click', function (e) { if (!e.target.closest('a,button,form')) go(); });
  r.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
});

// 2-step verification pop-up
(function () {
  var code = document.getElementById('otp');
  if (!code) return;
  var verify = document.getElementById('otp-verify');
  var sync = function () {
    code.value = code.value.replace(/\D/g, '').slice(0, 6);
    verify.disabled = code.value.length !== 6;
  };
  code.addEventListener('input', sync);
  code.addEventListener('paste', function () { setTimeout(sync, 0); });
  sync();
  code.focus();

  // "Resend Code" cool-down
  var rs = document.getElementById('otp-resend');
  if (rs) {
    var left = parseInt(rs.getAttribute('data-wait') || '0', 10), label = rs.getAttribute('data-label') || 'Resend Code';
    var tick = function () {
      if (left > 0) { rs.disabled = true; rs.textContent = label + ' (' + left + 's)'; left--; setTimeout(tick, 1000); }
      else { rs.disabled = false; rs.textContent = label; }
    };
    tick();
  }
  // Esc closes the pop-up (same as the X button)
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { var x = document.getElementById('otp-close'); if (x) x.click(); }
  });
})();

// ---- Toasts, alarm, styled confirm, live walk-in alerts and timers (every page) ----
var RD_TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
var RD_BANG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16v.5"/></svg>';
var RD_X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';
function rdEl(tag, cls, html) { var el = document.createElement(tag); if (cls) el.className = cls; if (html !== undefined) el.innerHTML = html; return el; }
function rdTxt(s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; }

window.fsSay = function (text, isErr) {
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
};

window.fsBeep = function () {
  try {
    var a = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.3, 0.6].forEach(function (d) {
      var o = a.createOscillator(), g = a.createGain();
      o.connect(g); g.connect(a.destination);
      o.frequency.value = 880; g.gain.value = 0.15;
      o.start(a.currentTime + d); o.stop(a.currentTime + d + 0.18);
    });
  } catch (err) { /* sound is optional */ }
};

/**
 * Styled confirm (replaces the browser's confirm box).
 * fsConfirm({ kick, title (HTML), text, rows: [[label, value]], msg: { t, b }, yes, no, danger, icon }, onYes)
 */
window.fsConfirm = function (o, onYes) {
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
};

// Styled confirm for forms. <form data-ask="Remove this?" data-yes="Yes, remove">  (neutral = a yellow Yes)
window.fsAsk = function (text, yesLabel, onYes, neutral) {
  window.fsConfirm({ kick: 'Please confirm', title: rdTxt(text), yes: yesLabel || 'Yes', danger: !neutral }, onYes);
};

// <form data-ask="..."> is handled by js/layout.js (it asks with fsAsk, then sends the form)

// Live countdowns, progress bars and walk-in alerts. <b data-cd="WALK-0001">, <i data-bar="WALK-0001" data-full="10800">
(function () {
  var feedEl = document.getElementById('wk-feed');
  if (feedEl === null) { return; }
  var back = feedEl.getAttribute('data-back') || 'walkins.html';
  var ends = {};
  // Each running walk-in gets its OWN end time (now + ITS remaining seconds), so a person who checks in later
  // starts from the full time and never shares an earlier person's clock.
  var load = function () {
    var feed = [];
    try { feed = JSON.parse(feedEl.getAttribute('data-feed') || '[]'); } catch (err) { feed = []; }
    var now = Date.now();
    feed.forEach(function (w) {
      if (ends[w.id] === undefined) { ends[w.id] = { end: now + w.rem * 1000, name: w.name, done: 0 }; }
    });
  };
  load();
  var fmt = function (s) {
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h > 0 ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(sec).padStart(2, '0');
  };
  var left = function (id) { return Math.max(0, Math.ceil((ends[id].end - Date.now()) / 1000)); };
  var ss = function (k, v) { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (err) { return null; } return null; };

  // the alert stack (top right). Each alert stays until someone handles or dismisses it.
  var stack = null;
  var box = function () { if (!stack) { stack = rdEl('div', 'rd-alerts'); stack.setAttribute('aria-live', 'assertive'); document.body.appendChild(stack); } return stack; };
  var shown = {};
  var hidden = function (key) { return ss('rdal:' + key) === '1'; };
  var drop = function (key) { if (shown[key]) { shown[key].remove(); delete shown[key]; } };
  var dismiss = function (key) { ss('rdal:' + key, '1'); drop(key); };
  var hid = function (s) { return '<input type="hidden" name="' + s[0] + '" value="' + rdTxt(s[1]) + '">'; };
  var soon = function (id, name) {
    var key = id + ':5';
    if (shown[key] || hidden(key)) return;
    var a = rdEl('div', 'rd-al', '<span class="rd-ic amb"><svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/></svg></span>'
      + '<div class="bd"><div class="hd"><b>5 minutes left</b><span>Walk-in</span></div><p>' + rdTxt(name) + ' <span class="mono">' + rdTxt(id) + '</span> has <span class="t" data-cd="' + rdTxt(id) + '">' + fmt(left(id)) + '</span> left.</p>'
      + '<div class="ac"><a class="rd-b" href="walkins.html?w=' + encodeURIComponent(id) + '">Open walk-in</a><button type="button" class="lt">Dismiss</button></div></div>');
    a.setAttribute('role', 'status');
    a.querySelector('.lt').addEventListener('click', function () { dismiss(key); });
    box().appendChild(a); shown[key] = a;
  };
  var up = function (id, name, fresh) {
    var key = id + ':up';
    drop(id + ':5');
    if (shown[key] || hidden(key)) return;
    var a = rdEl('div', 'rd-al bad', '<span class="rd-ic solid"><svg viewBox="0 0 24 24"><path d="M11 5L6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg></span>'
      + '<div class="bd"><div class="hd"><b>Time is up</b><span>' + (fresh ? 'now · with a beep' : 'waiting for check-out') + '</span></div><p>' + rdTxt(name) + ' <span class="mono">' + rdTxt(id) + '</span> has finished their session.</p>'
      + '<div class="ac"><form method="post" action="walkins.html" class="rd-inl">' + [['action', 'ack'], ['id', id], ['back', back]].map(hid).join('')
      + '<button class="rd-b r">Check out now</button></form><button type="button" class="lt">Later</button></div></div>');
    a.setAttribute('role', 'alert');
    a.querySelector('.lt').addEventListener('click', function () { dismiss(key); });
    box().appendChild(a); shown[key] = a;
    if (ss('rdbeep:' + id) !== '1') { ss('rdbeep:' + id, '1'); window.fsBeep(); }
  };
  // time-ups the server already closed (shown again after a reload until someone checks them out)
  try { JSON.parse(feedEl.getAttribute('data-ups') || '[]').forEach(function (w) { up(w.id, w.name, false); }); } catch (err) { /* ignore */ }

  var onWalkins = /(^|\/)walkins\.html$/.test(location.pathname);
  var tick = function () {
    load();
    document.querySelectorAll('[data-cd]').forEach(function (el) {
      var id = el.getAttribute('data-cd');
      if (ends[id] !== undefined) { el.textContent = fmt(left(id)); }
    });
    document.querySelectorAll('[data-bar]').forEach(function (el) {
      var id = el.getAttribute('data-bar'), full = parseInt(el.getAttribute('data-full') || '0', 10);
      if (ends[id] !== undefined && full > 0) { el.style.width = Math.max(0, Math.min(100, left(id) / full * 100)) + '%'; }
    });
    Object.keys(ends).forEach(function (id) {
      var w = ends[id], r = left(id);
      if (r <= 0 && w.done === 0) {
        w.done = 1;
        up(id, w.name, true);
        // close the session in Firestore: the walk-ins page reloads, other pages do it quietly (nothing typed is lost)
        if (onWalkins) setTimeout(function () { location.reload(); }, 2200);
        else import('../js/core.js').then(function (m) { return m.walkins_all(1); }).catch(function () { /* next page load does it */ });
      } else if (r > 0 && r <= 300) {
        soon(id, w.name);
      }
    });
  };
  setInterval(tick, 1000);
  tick();
})();

// New Year theme: countdown shown in the sidebar (Appearance page > Extras > Seasonal ambience)
(function () {
  var els = document.querySelectorAll('.fs-cd');
  if (!els.length) return;
  function p(n) { return (n < 10 ? '0' : '') + n; }
  function tick() {
    var d = Math.max(0, new Date(new Date().getFullYear() + 1, 0, 1) - new Date());
    var s = Math.floor(d / 864e5) + 'd ' + p(Math.floor(d / 36e5) % 24) + ':' + p(Math.floor(d / 6e4) % 60) + ':' + p(Math.floor(d / 1e3) % 60);
    els.forEach(function (e) { e.textContent = s; });
  }
  tick();
  setInterval(tick, 1000);
})();
