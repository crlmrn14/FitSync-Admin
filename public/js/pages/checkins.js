// Check-ins: camera / typed scan of member QR, walk-in pass or app receipt (was checkins.php)
import { db } from '../fs.js';
import { e, date, int, mb_substr } from '../util.js';
import { redirect } from '../app/page-response.js';
import { flash, actor } from '../app/session.js';
import { scan_extract, valid_pass_code } from '../features/attendance/pass-codes.js';
import { walkin_by_code, walkin_checkin } from '../features/walkins/passes.js';
import { walkqr_is_active, walkins_all } from '../features/walkins/sessions.js';
import { process_scan } from '../features/attendance/checkins.js';
import { members, full_name } from '../features/members.js';
import { face_enabled } from '../features/attendance/faces.js';
import { loadScript } from '../app/script-loader.js';

export async function handle(ctx) {
  if (ctx.method === 'POST') {
    const P = ctx.POST;
    const code = scan_extract(String(P.sid || '')).toUpperCase();
    if (valid_pass_code(code, 'FSW')) {
      const wpass = await walkin_by_code(code);
      if (!wpass) flash('That walk-in pass was not found.', 'err');
      else { const [wok, wmsg] = await walkin_checkin(String(wpass.id), actor()); flash(wmsg, wok ? 'ok' : 'err'); }
      redirect('checkins.html');
    }
    if (valid_pass_code(code, 'FSR')) redirect('requests.html?code=' + encodeURIComponent(code));
    if (await walkqr_is_active(code)) redirect('walkins.html?desk=1');
    if (code.indexOf('FS-WALKIN') === 0) { flash('That walk-in QR is disabled — use an active one', 'err'); redirect('checkins.html'); }
    const src = P.src === 'camera' ? 'camera' : 'typed';
    const [ok, msg] = await process_scan(String(P.sid || ''), false, '', src);
    flash(msg, ok ? 'ok' : 'err');
    redirect('checkins.html');
  }

  const mem = await members();
  const raw = (await db().getReference('checkins').orderByKey().limitToLast(100).getValue()) || {};
  const log = Object.keys(raw).reverse().map((k) => raw[k]);
  const walkNames = {};
  Object.values(await walkins_all()).forEach((w) => { walkNames[w.id] = w.name; });

  let h = '<div class="top"><div><h1>Check-<em>ins</em></h1><p class="sub">Open the camera and scan a member QR, a walk-in ticket or an app receipt, or type the code.</p></div>'
    + (face_enabled() ? '<a class="btn gh" href="facecheckin.html">Face check-in</a>' : '') + '</div>'
    + '<div class="g g2"><div class="card"><div class="scanbox" id="sb"><div id="reader" hidden></div><i></i><i></i><i></i><i></i><u></u><span>Camera is off</span></div>'
    + '<div class="acts" style="justify-content:center;margin-top:16px"><button class="btn" type="button" id="cam">Open camera</button></div>'
    + '<form method="post" class="idin" id="scanform"><input type="hidden" name="src" id="src" value="">'
    + '<input id="sid" name="sid" placeholder="Member ID, walk-in pass or app receipt" aria-label="Member ID or pass code" list="ids" autocomplete="off" maxlength="300" autofocus required>'
    + '<datalist id="ids">';
  Object.values(mem).forEach((m) => { h += '<option value="' + e(m.id) + '">' + full_name(m) + '</option>'; });
  h += '</datalist><button class="btn gh">Enter</button></form>'
    + '<p class="m" style="margin-top:8px">Member QR toggles check-in / check-out. App members show a live QR that changes every 30 seconds; screenshots are refused. A walk-in ticket (FSW-…) checks that person in and starts their timer. An app receipt (FSR-…) opens the payment window. QR not scanning? Type its code above.</p></div>'
    + '<div class="card" data-live="recent"><div class="t">Recent check-ins</div>';
  if (!log.length) h += '<p class="m" style="margin-top:8px">No check-ins yet. Scan a QR to start.</p>';
  log.slice(0, 10).forEach((c) => {
    const mid = String(c.mid || '');
    const isWalk = mid in walkNames;
    const mm = mem[mid] || null;
    let ini, nameHtml;
    if (isWalk) { ini = mb_substr(walkNames[mid], 0, 1).toUpperCase(); nameHtml = e(walkNames[mid]) + ' <span class="m">(walk-in)</span>'; }
    else { ini = mm ? (mb_substr(mm.fn || '?', 0, 1) + mb_substr(mm.ln || '', 0, 1)).toUpperCase() : '?'; nameHtml = full_name(mm); }
    const inPill = isWalk ? '<span class="pill ok">Walk-in started</span>' : '<span class="pill ok">Inside</span>';
    h += '<div class="row"><div class="av">' + e(ini) + '</div><div class="grow"><b>' + nameHtml + '</b><div class="m">' + date('D, M j · g:i A', int(c.in)) + '</div></div>'
      + (c.out ? '<span class="pill gr">Out ' + date('g:i A', int(c.out)) + '</span>' : inPill) + '</div>';
  });
  h += '</div></div><div class="card tw" data-live="log"><table><thead><tr><th>Member</th><th>Date</th><th>In</th><th>Out</th></tr></thead><tbody>';
  if (!log.length) h += '<tr><td colspan="4" class="m">No check-ins yet.</td></tr>';
  log.forEach((c) => {
    const mid = String(c.mid || '');
    h += '<tr><td><b>' + (mid in walkNames ? e(walkNames[mid]) + ' <span class="m">(walk-in)</span>' : full_name(mem[mid] || null)) + '</b></td>'
      + '<td>' + date('D, M j', int(c.in)) + '</td><td>' + date('g:i A', int(c.in)) + '</td>'
      + '<td>' + (c.out ? date('g:i A', int(c.out)) : '<span class="pill ok">Inside</span>') + '</td></tr>';
  });
  h += '</tbody></table></div>';
  return { title: 'Check-ins', active: 'checkins', html: h };
}

/* Camera scanning, made for members scanning themselves (kiosk):
   - the camera stays on between scans (no page reload) and turns itself back on when the page opens again;
   - member QR codes and walk-in tickets are handled right here in a moment; the result shows as a toast with a beep;
   - only app receipts (FSR-...) and the walk-in desk QR still open their own page. */
const CAM_KEY = 'fs_qr_cam';
function beep(ok) {
  try {
    const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain();
    o.frequency.value = ok ? 880 : 220; g.gain.value = 0.08; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + (ok ? 0.12 : 0.3));
  } catch (er) { /* sound is optional */ }
}
async function refreshLists() {
  try {
    const r = await handle({ method: 'GET', GET: {}, POST: {}, url: location.href });
    const doc = new DOMParser().parseFromString('<div>' + r.html + '</div>', 'text/html');
    doc.querySelectorAll('[data-live]').forEach((fresh) => {
      const cur = document.querySelector('[data-live="' + fresh.getAttribute('data-live') + '"]');
      if (cur) cur.innerHTML = fresh.innerHTML;
    });
  } catch (er) { /* the lists update on the next page load */ }
}

export async function after() {
  const btn = document.getElementById('cam'), box = document.getElementById('reader'), sb = document.getElementById('sb');
  let scanner = null, busy = false, last = '', lastAt = 0, refreshT = null;
  const say = (msg, ok) => { if (window.fsSay) window.fsSay(msg, ok ? 0 : 1); beep(ok); };
  const remember = (on) => { try { if (on) localStorage.setItem(CAM_KEY, '1'); else localStorage.removeItem(CAM_KEY); } catch (er) { /* ignore */ } };
  const off = () => { box.hidden = true; sb.classList.remove('on'); scanner = null; btn.textContent = 'Open camera'; };

  async function onCode(text) {
    text = String(text || '').trim();
    const now = Date.now();
    if (busy || !text || (text === last && now - lastAt < 4000)) return;   // the same code still in front of the camera
    busy = true; last = text; lastAt = now;
    sb.classList.add('hit'); setTimeout(() => sb.classList.remove('hit'), 600);   // the code was read: show it at once
    if (window.fsSay) window.fsSay('QR read · checking…', 0);
    try {
      const code = scan_extract(text).toUpperCase();
      if (valid_pass_code(code, 'FSR') || (await walkqr_is_active(code))) {   // these open their own page
        stop(false);
        document.getElementById('sid').value = text; document.getElementById('src').value = 'camera';
        document.getElementById('scanform').requestSubmit();
        return;
      }
      let ok, msg;
      if (valid_pass_code(code, 'FSW')) {
        const wpass = await walkin_by_code(code);
        if (!wpass) [ok, msg] = [false, 'That walk-in pass was not found.'];
        else [ok, msg] = await walkin_checkin(String(wpass.id), actor());
      } else if (code.indexOf('FS-WALKIN') === 0) {
        [ok, msg] = [false, 'That walk-in QR is disabled — use an active one'];
      } else {
        [ok, msg] = await process_scan(text, false, '', 'camera');
      }
      say(msg, ok);
      clearTimeout(refreshT); refreshT = setTimeout(refreshLists, 1500);
    } catch (er) {
      say('Could not check that code: ' + (er && er.message ? er.message : er), false);
    } finally {
      lastAt = Date.now(); busy = false;
    }
  }

  async function start() {
    if (scanner) return;
    if (typeof window.Html5Qrcode === 'undefined') {
      try { await loadScript('https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js'); } catch (er) { /* checked below */ }
    }
    if (typeof window.Html5Qrcode === 'undefined') { say('Camera scanner could not load. Type the ID instead.', false); return; }
    box.hidden = false; sb.classList.add('on'); btn.textContent = 'Close camera';
    const F = window.Html5QrcodeSupportedFormats;
    scanner = new window.Html5Qrcode('reader', {
      verbose: false,
      useBarCodeDetectorIfSupported: true,
      formatsToSupport: F ? [F.QR_CODE] : undefined,                       // QR only: less work per frame
      experimentalFeatures: { useBarCodeDetectorIfSupported: true },       // the browser's own fast decoder when there is one
    });
    try {
      // 640×480 is plenty for a phone screen held up to the camera, and the decoder reads it about 4× faster than 1280×720.
      // Mirrored images are not tried again (a phone screen is never mirrored), which halves the work on a miss.
      await scanner.start({ facingMode: 'environment' }, {
        fps: 30,
        aspectRatio: 1,
        disableFlip: true,
        qrbox: (w, h) => { const n = Math.floor(Math.min(w, h) * 0.8); return { width: n, height: n }; },
        videoConstraints: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
      }, onCode, () => {});
      remember(true);
    } catch (er) {
      off(); remember(false);
      say('Could not open the camera. Camera access needs HTTPS or localhost, and permission to use it.', false);
    }
  }
  function stop(forget = true) {
    const s = scanner;
    if (forget) remember(false);
    if (s) s.stop().then(off, off); else off();
  }

  btn.addEventListener('click', () => { if (scanner) stop(); else start(); });
  window.addEventListener('pagehide', () => { if (scanner) scanner.stop().catch(() => {}); });
  // load the scanner now, and turn the camera back on if it was on last time (kiosk)
  loadScript('https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js').then(() => {
    let was = false; try { was = localStorage.getItem(CAM_KEY) === '1'; } catch (er) { /* ignore */ }
    if (was) start();
  }).catch(() => {});
}
