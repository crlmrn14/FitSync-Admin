// Face ID management (was faces.php, admin only)
import { e, date, int, mb_substr } from '../util.js';
import { require_admin } from '../app/session.js';
import { members, full_name } from '../features/members.js';
import {
  faces_all, face_need_consent, face_photo_from_user, face_photo_src, face_app_consent, face_has_consent,
  face_state, face_photo_hash, face_photo_fields,
} from '../features/attendance/faces.js';
import { fetchPath as fetchColl } from '../fs.js';
import { loadScript } from '../app/script-loader.js';

const PILL = { ok: '<span class="pill ok">Enrolled</span>', stale: '<span class="pill">Picture changed</span>', none: '<span class="pill gr">Not enrolled</span>' };
const pill = (s) => PILL[s] || '<span class="pill bad">No profile picture</span>';

export async function handle() {
  require_admin();
  const mem = await members();
  const users = await fetchColl('users');
  const faces = await faces_all();
  const need = face_need_consent();
  const rows = [];
  const cnt = { ok: 0, stale: 0, none: 0, nophoto: 0, noconsent: 0 };
  for (const m of Object.values(mem)) {
    const u = users[m.doc] || {};
    const photo = face_photo_from_user(u);
    const fd = faces[m.id] || null;
    const app = face_app_consent(u);
    const consent = face_has_consent(fd, u);
    const state = await face_state(fd, photo);
    const ready = (state === 'none' || state === 'stale') && (!need || consent);
    if (state === 'ok') cnt.ok++; else if (state === 'stale') cnt.stale++; else if (state === 'nophoto') cnt.nophoto++; else cnt.none++;
    if (need && !consent && state !== 'nophoto') cnt.noconsent++;
    rows.push({ m, state, consent, app, hash: await face_photo_hash(photo), src: face_photo_src(photo), ready, at: int(fd && fd.at) });
  }
  rows.sort((a, b) => { const x = (a.m.fn + a.m.ln).toLowerCase(), y = (b.m.fn + b.m.ln).toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; });
  const readyCount = rows.filter((r) => r.ready).length;

  let h = '<a class="back" href="facecheckin.html">← Face check-in</a><div class="top"><div><h1>Face <em>ID</em></h1>'
    + '<p class="sub">Members with an app profile picture can be checked in by face. Enrol their picture here once.</p></div>'
    + '<div><button class="btn" type="button" id="all"' + (readyCount ? '' : ' disabled') + '>Enrol all ready (' + readyCount + ')</button></div></div>'
    + '<div class="g g4"><div class="card stat hot"><div class="lab">Enrolled</div><div class="big">' + cnt.ok + '</div></div>'
    + '<div class="card stat' + (cnt.stale ? ' warn' : '') + '"><div class="lab">Picture changed</div><div class="big">' + cnt.stale + '</div><div class="m">Enrol again</div></div>'
    + '<div class="card stat"><div class="lab">Not enrolled</div><div class="big">' + cnt.none + '</div></div>'
    + '<div class="card stat"><div class="lab">No profile picture</div><div class="big">' + cnt.nophoto + '</div><div class="m">They can still use the QR</div></div></div>'
    + '<div class="card" style="margin-top:16px"><div class="t">Privacy</div><p class="m" style="margin-top:6px">A face template is biometric data, which the Data Privacy Act (RA 10173) treats as sensitive personal information. '
    + (need ? 'Face ID is only enrolled for members who agreed: tick <b>Consent</b> for each member after they say yes (or let the app save <span class="mono">faceConsent: true</span> on their profile). Removing consent deletes their face data.'
      : 'Consent is not required by your settings (face_require_consent is false).')
    + ' Only 128 numbers are stored per member, never a copy of the picture, and only signed-in staff can read them.</p>'
    + '<div class="prog" id="prog" hidden><i></i></div><p class="m" id="state" style="margin-top:8px"></p></div>'
    + '<div class="card tw"><table><thead><tr><th>Member</th><th>Picture</th><th>Consent</th><th>Face ID</th><th></th></tr></thead><tbody>';
  if (!rows.length) h += '<tr><td colspan="5" class="m">No members yet.</td></tr>';
  rows.forEach((r) => {
    const m = r.m, ini = (mb_substr(m.fn || '?', 0, 1) + mb_substr(m.ln, 0, 1)).toUpperCase();
    h += '<tr data-id="' + e(m.id) + '" data-hash="' + e(r.hash) + '" data-name="' + e((m.fn + ' ' + m.ln).trim()) + '" data-ready="' + (r.ready ? '1' : '0') + '">'
      + '<td><b>' + full_name(m) + '</b><div class="m mono">' + e(m.id) + '</div></td><td>'
      + (r.state === 'nophoto' || !r.src ? '<div class="th">' + e(ini) + '</div>' : '<img class="th" data-ini="' + e(ini) + '" src="' + e(r.src) + '" alt="" loading="lazy">') + '</td><td>';
    if (r.app === true) h += '<span class="pill ok">From app</span>';
    else if (r.app === false) h += '<span class="pill bad">Off in app</span>';
    else if (r.consent) h += '<span class="pill ok">Agreed</span> <button class="btn gh sm" data-act="withdraw" type="button">Withdraw</button>';
    else if (need) h += '<button class="btn gh sm" data-act="consent" type="button">Record consent</button>';
    else h += '<span class="m">Not required</span>';
    h += '</td><td><span data-pill>' + pill(r.state) + '</span><div class="m" data-msg>'
      + (r.app === false && r.state !== 'none' && r.state !== 'nophoto' ? 'Not used: member turned it off in the app' : (r.at ? 'Enrolled ' + e(date('M j, Y', r.at)) : '')) + '</div></td>'
      + '<td style="text-align:right;white-space:nowrap">'
      + (r.state !== 'nophoto' ? '<button class="btn sm" data-act="enroll" type="button"' + (need && !r.consent ? ' disabled title="Record consent first"' : '') + '>' + (r.state === 'ok' ? 'Re-enrol' : 'Enrol') + '</button> ' : '')
      + (r.state === 'ok' || r.state === 'stale' ? '<button class="btn gh sm" data-act="remove" type="button" style="color:var(--bad)">Delete</button>' : '')
      + '</td></tr>';
  });
  h += '</tbody></table></div><p class="m" style="margin-top:12px">No picture showing for someone who has one? The site looks for the picture in these fields of the member\'s app profile: <span class="mono">'
    + e(face_photo_fields().join(', ')) + '</span>. If your app uses another name, set <span class="mono">face_photo_fields</span> in js/config.js.</p>';
  return { title: 'Face ID', active: 'face', html: h };
}

export async function after() {
  await loadScript('assets/face-api.min.js');
  await loadScript('js/features/attendance/face-models.js');
  const FitFace = window.FitFace;
  const state = document.getElementById('state'), prog = document.getElementById('prog');
  let busy = false;
  document.querySelectorAll('img.th').forEach((im) => {
    im.addEventListener('error', () => {
      const d = document.createElement('div'); d.className = 'th'; d.textContent = im.getAttribute('data-ini') || '?';
      im.title = 'The picture could not be loaded'; im.replaceWith(d);
    });
  });
  const setRow = (tr, p, msg) => { tr.querySelector('[data-pill]').innerHTML = p; tr.querySelector('[data-msg]').textContent = msg || ''; };
  const P = { ok: '<span class="pill ok">Enrolled</span>', bad: '<span class="pill bad">Failed</span>', work: '<span class="pill">Working…</span>' };

  async function enroll(tr) {
    const id = tr.getAttribute('data-id');
    setRow(tr, P.work, 'Loading picture…');
    await FitFace.load();
    const src = tr.querySelector('img.th');
    if (!src) { setRow(tr, P.bad, 'The picture could not be loaded.'); return false; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = src.getAttribute('src');
    try { await img.decode(); } catch (er) { setRow(tr, P.bad, 'The picture could not be loaded.'); return false; }
    const found = await FitFace.detect(img, 512, 0.4);
    if (!found.length) { setRow(tr, P.bad, 'No face found in the picture.'); return false; }
    found.sort((a, b) => b.detection.box.width - a.detection.box.width);
    if (found.length > 1 && found[1].detection.box.width > found[0].detection.box.width * 0.6) { setRow(tr, P.bad, 'More than one face in the picture.'); return false; }
    if (found[0].detection.box.width < 70) { setRow(tr, P.bad, 'The face is too small in the picture.'); return false; }
    if (found[0].detection.score < 0.6) { setRow(tr, P.bad, 'The face is not clear enough.'); return false; }
    const r = await FitFace.post('face_enroll.php', { act: 'enroll', id, h: tr.getAttribute('data-hash'), d: JSON.stringify(Array.from(found[0].descriptor)) });
    if (!r.ok) { setRow(tr, P.bad, r.msg); return false; }
    setRow(tr, P.ok, 'Enrolled just now');
    tr.setAttribute('data-ready', '0');
    return true;
  }
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button[data-act]');
    if (!b || busy) return;
    const tr = b.closest('tr'), act = b.getAttribute('data-act'), id = tr.getAttribute('data-id'), name = tr.getAttribute('data-name');
    if (act === 'enroll') {
      busy = true; b.disabled = true;
      try { await enroll(tr); } catch (er) { setRow(tr, P.bad, 'Face models could not load: ' + er.message); }
      busy = false; b.disabled = false;
      return;
    }
    const text = { consent: 'Confirm that ' + name + ' agreed to be checked in by face recognition.', withdraw: 'Withdraw consent for ' + name + '? Their face data is deleted.',
      remove: 'Delete the face data of ' + name + '?' }[act];
    if (!confirm(text)) return;
    busy = true;
    const body = { id, act: act === 'remove' ? 'remove' : 'consent' };
    if (act !== 'remove') body.on = act === 'consent' ? '1' : '0';
    const r = await FitFace.post('face_enroll.php', body);
    busy = false;
    if (r.ok) location.reload(); else alert(r.msg);
  });
  document.getElementById('all').addEventListener('click', async function () {
    if (busy) return;
    const list = Array.from(document.querySelectorAll('tr[data-ready="1"]'));
    if (!list.length) return;
    busy = true; this.disabled = true; prog.hidden = false;
    let done = 0, okc = 0;
    const bar = prog.firstElementChild;
    try {
      state.textContent = 'Loading face models (first time takes a few seconds)…';
      await FitFace.load();
      for (let i = 0; i < list.length; i++) {
        state.textContent = 'Enrolling ' + (i + 1) + ' of ' + list.length + ': ' + list[i].getAttribute('data-name');
        if (await enroll(list[i])) okc++;
        done++; bar.style.width = Math.round(done / list.length * 100) + '%';
      }
      state.textContent = 'Done: ' + okc + ' enrolled, ' + (list.length - okc) + ' need attention (see the rows).';
    } catch (er) { state.textContent = 'Stopped: ' + er.message; }
    busy = false;
  });
}
