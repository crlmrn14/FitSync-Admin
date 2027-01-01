// Face check-in camera (was facecheckin.php)
import { is_admin } from '../app/session.js';
import { face_enabled, face_auto, face_templates } from '../features/attendance/faces.js';
import { faceCam } from '../features/attendance/facecam.js';

const ICO = {
  cam: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>',
  qr: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3M21 14v7h-7"/></svg>',
  user: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>',
  sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/></svg>',
  arm: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/></svg>',
};

export async function handle() {
  const enabled = face_enabled(), auto = face_auto();
  const enrolled = Object.keys(await face_templates()).length;
  let h = '<div class="top"><div><h1>Face <em>check-in</em></h1><p class="sub">Members with a Face ID are checked in when the camera recognises them.</p></div>'
    + '<div class="hacts"><span class="schip" title="' + (auto ? 'A recognised face is checked in straight away' : 'The desk confirms each match before check-in') + '"><i></i>' + (auto ? 'Instant mode' : 'Confirm mode') + '</span>'
    + '<a class="btn gh ic" href="checkins.html">' + ICO.qr + 'QR check-in</a>'
    + (is_admin() ? '<a class="btn gh" href="faces.html">Manage Face ID</a>' : '') + '</div></div>';
  if (!enabled) {
    h += '<div class="card c3" style="margin-top:20px"><div class="h2">Turned off</div><p class="m" style="margin-top:8px">Face check-in is disabled in the settings (<span class="mono">face_enabled</span>).</p></div>';
    return { title: 'Face check-in', active: 'face', html: h };
  }
  h += '<div id="fx" data-auto="' + (auto ? '1' : '0') + '" hidden></div>'
    + '<div class="split"><section class="main card c3 fx-cam" aria-label="Camera"><div class="facebox fx-stage" id="box">'
    + ''
    + '<div class="fx-guide" aria-hidden="true"><i></i><i></i><i></i><i></i></div><span class="fx-live">Live</span>'
    + '<div class="off" id="off"><div class="fx-off"><b>Camera is off</b><p>Start it when the desk opens. Members just walk up and look here.</p>'
    + '<button class="btn xl" type="button" id="cam">' + ICO.cam + 'Start camera</button><small>It keeps scanning while you use other pages. Turn it off here or from the small camera panel.</small></div></div>'
    + '<div class="fx-frames" id="frames" hidden aria-hidden="true"><i></i><i></i><i></i></div><div class="hint" id="hint" role="status" aria-live="polite"></div></div>'
    + '<div class="fx-strip"><span class="cs" id="cs"><i></i><span id="cstx">Camera off</span></span>'
    + '<span><b>' + enrolled + '</b> face' + (enrolled === 1 ? '' : 's') + ' enrolled' + (enrolled === 0 ? ' · ' + (is_admin() ? '<a href="faces.html" style="color:var(--yel)">enrol members</a>' : 'ask the owner to enrol members') : '') + '</span>'
    + '<span>Checks people <b>in</b> only · check out with QR</span><button class="btn gh sm end" type="button" id="stop" hidden>Stop camera</button></div>'
    + '<p class="m" id="st" role="alert" style="padding:0 8px"></p></section>'
    + '<div class="side fx-side"><section class="card c3 fx-res" aria-label="Last result" aria-live="polite"><div class="ch"><span class="eb">Last result</span><span id="rpill"></span></div>'
    + '<div class="fx-who"><img class="fx-ph" id="rph" alt="" hidden><div class="fx-ph empty" id="rin">' + ICO.user + '</div>'
    + '<div style="min-width:0"><div class="fx-nm sm" id="rnm">Waiting for a face</div><div class="fx-sub" id="rsub">Name, photo and plan show here.</div></div></div>'
    + '<div class="fx-msg" id="rms" hidden></div><div class="fx-kv" id="rplan" hidden><span>Plan</span><span id="rplanv"></span></div>'
    + '<div class="hacts" id="rac" hidden><button class="btn xl" type="button" id="yes">Check in</button><button class="btn gh xl" type="button" id="no">Not them</button></div>'
    + '<a href="#" id="rlink" hidden style="font-size:14px;font-weight:600;color:var(--yel)">Open profile</a></section>'
    + '<section class="card c3 stack" aria-label="This session"><div class="ch"><h2 class="h2">This session</h2><span class="m" id="since">Since camera start</span></div>'
    + '<div class="tiles"><div class="tile"><b id="nIn">0</b><span>Checked in</span></div><div class="tile"><b id="nOut">0</b><span>Turned away</span></div></div>'
    + '<div id="log"><p class="m" id="none">Every scan is listed here until the page closes.</p></div></section>'
    + '<section class="fx-tips" id="tips" aria-label="Tips"><span class="eb">For a clean read</span>'
    + '<div>' + ICO.user + 'One person in frame</div><div>' + ICO.sun + 'Face the camera, good light</div><div>' + ICO.arm + 'About an arm\'s length away</div>'
    + '<div class="ft">Not recognised? <a href="checkins.html">Use their QR code</a></div></section></div></div>';
  return { title: 'Face check-in', active: 'face', html: h };
}

export async function after() {
  if (!document.getElementById('fx')) return;
  const E = faceCam();
  const $ = (i) => document.getElementById(i);
  const box = $('box'), hint = $('hint'), st = $('st');
  const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
  const WARN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/></svg>';
  const initials = (n) => (n || '?').trim().split(/\s+/).map((w) => w.charAt(0)).join('').slice(0, 2).toUpperCase() || '?';
  const clock = (t) => new Date(t || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  const camState = () => {
    const p = E.phase, cls = p === 'on' ? 'on' : (p === 'off' ? '' : 'busy');
    $('cs').className = 'cs' + (cls ? ' ' + cls : '');
    $('cstx').textContent = p === 'on' ? 'Scanning' : (p === 'checking' ? 'Checking' : (p === 'loading' ? 'Loading face models…' : 'Camera off'));
    $('cam').disabled = p === 'loading';
    $('stop').hidden = !E.running; $('tips').hidden = E.running;
    $('off').hidden = E.running;
    if (!E.running) { box.className = 'facebox fx-stage'; hint.textContent = ''; }
    $('since').textContent = E.running ? 'Since ' + clock(E.session.since) : 'Since camera start';
  };
  const frames = () => { const f = $('frames'), n = E.framesN; f.hidden = !(E.running && n > 0 && n < 2); Array.prototype.forEach.call(f.children, (el, i) => { el.className = i < n ? 'on' : ''; }); };
  const look = () => { if (!E.running) return; const L = E.lookState; box.className = 'facebox fx-stage on' + (L.cls ? ' ' + L.cls : ''); hint.textContent = L.text || ''; frames(); };
  const result = () => {
    const last = E.session.last;
    if (!last) return;
    const { cls, r, msg, ask } = last;
    const name = (r && r.name) || (cls === 'bad' ? 'Not recognised' : '');
    $('rnm').textContent = name; $('rnm').className = 'fx-nm';
    $('rsub').textContent = clock(last.t) + (r && r.id ? ' · ' + r.id : '');
    $('rpill').innerHTML = cls === 'ok' ? '<span class="st ok">' + TICK + 'Checked in</span>' : (cls === 'wait' ? '<span class="st amb">Confirm</span>'
      : '<span class="st bad">' + WARN + (r && r.id ? 'Not checked in' : 'Not recognised') + '</span>');
    const m = $('rms'); m.hidden = !msg; m.textContent = msg || ''; m.style.color = cls === 'bad' ? 'var(--bad)' : '';
    const im = $('rph'), ini = $('rin');
    if (r && r.photo) {
      im.hidden = false; ini.hidden = true; im.src = r.photo;
      im.onerror = () => { im.hidden = true; ini.hidden = false; ini.className = 'fx-ph'; ini.textContent = initials(name); };
    } else { im.hidden = true; ini.hidden = false; ini.className = 'fx-ph' + (r && r.id ? '' : ' empty'); ini.innerHTML = r && r.id ? initials(name) : '?'; }
    const plan = r && r.plan ? r.plan + (r.exp ? ' · until ' + r.exp : '') : '';
    $('rplan').hidden = !plan; $('rplanv').textContent = plan;
    $('rac').hidden = !ask;
    const l = $('rlink'); l.hidden = !(r && r.id); if (r && r.id) l.href = 'member.html?id=' + encodeURIComponent(r.id);
  };
  const log = () => {
    $('nIn').textContent = E.session.nIn; $('nOut').textContent = E.session.nOut;
    const l = $('log');
    if (!E.session.log.length) { l.innerHTML = '<p class="m" id="none">Every scan is listed here until the camera is turned off.</p>'; return; }
    l.innerHTML = '';
    E.session.log.slice(0, 12).forEach((x) => {
      const d = document.createElement('div'); d.className = 'lrow';
      d.innerHTML = '<span class="tm"></span><span class="dt' + (x.ok ? '' : ' bad') + '"></span><b></b><span class="rs' + (x.ok ? '' : ' bad') + '"></span>';
      d.querySelector('.tm').textContent = clock(x.t).replace(/\s?[AP]M$/i, '');
      d.querySelector('b').textContent = x.name; d.querySelector('.rs').textContent = x.msg;
      l.appendChild(d);
    });
  };

  E.attach(box);
  E.subscribe((ev) => {
    if (ev.type === 'all') { camState(); look(); result(); log(); return; }
    if (ev.type === 'phase') camState();
    else if (ev.type === 'look' || ev.type === 'frames') look();
    else if (ev.type === 'result') result();
    else if (ev.type === 'log') log();
    else if (ev.type === 'error') st.textContent = ev.msg;
  });
  $('cam').addEventListener('click', () => { st.textContent = ''; E.start(); });
  $('stop').addEventListener('click', () => E.stop(true));
  $('yes').addEventListener('click', () => { $('rac').hidden = true; E.confirm(); });
  $('no').addEventListener('click', () => { $('rac').hidden = true; E.dismiss(); });
  // kiosk: the camera comes back on by itself if it was on last time; the face models load in the background either way
  if (!E.running && E.wasOn()) E.start();
  else if (!E.running) E.loadModels().catch(() => {});
}
