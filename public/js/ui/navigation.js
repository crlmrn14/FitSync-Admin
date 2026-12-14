// Notification bell: pop-over on a computer, full-width sheet on a phone
export function initNotificationBell() {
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
}

// Phone menu (hamburger)
export function initPhoneMenu() {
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
}
