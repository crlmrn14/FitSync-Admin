import { rdEl, rdTxt } from '../../ui/dom.js';

// Live countdowns, progress bars and walk-in alerts. <b data-cd="WALK-0001">, <i data-bar="WALK-0001" data-full="10800">
export function initWalkinAlerts() {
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
        else import('./sessions.js').then(function (m) { return m.walkins_all(1); }).catch(function () { /* next page load does it */ });
      } else if (r > 0 && r <= 300) {
        soon(id, w.name);
      }
    });
  };
  setInterval(tick, 1000);
  tick();
}
