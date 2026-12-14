// FitSync face check-in camera engine.
// One camera for the whole visit: it keeps scanning while staff use other pages. Off the Face check-in page it shows
// a small "camera on" panel (with Turn off) and pops a "Check-in status" card for every face it reads.
import { db } from '../../fs.js';
import {
  face_enabled, face_auto, face_templates, face_identify, face_enforce_consent, face_photo_from_user,
  face_photo_src,
} from './faces.js';
import { members, member_by_id } from '../members.js';
import { process_scan } from './checkins.js';
import { audit } from '../reports/audit.js';
import { fmt_date } from '../../util.js';
import { loadScript } from '../../app/script-loader.js';

const CAM_KEY = 'fs_face_cam';
const NEEDED = 2;                     // good frames averaged into one reading
const RAW = window.__fsRaw || { st: window.setTimeout.bind(window), ct: window.clearTimeout.bind(window) };
const on = (tg, type, fn) => EventTarget.prototype.addEventListener.call(tg, type, fn);   // not removed when the page changes
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = (n) => (n || '?').trim().split(/\s+/).map((w) => w.charAt(0)).join('').slice(0, 2).toUpperCase() || '?';
const clock = (t) => new Date(t || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const ICO = {
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>',
  tick: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>',
  warn: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/></svg>',
  face: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><circle cx="12" cy="11" r="3.2"/><path d="M6.5 18c1-2.6 3-3.6 5.5-3.6s4.5 1 5.5 3.6"/></svg>',
};
export const shortWhy = (m) => {
  m = m || '';
  if (/expired/i.test(m)) return 'Plan expired';
  if (/already inside/i.test(m)) return 'Already inside';
  if (/inactive/i.test(m)) return 'Account inactive';
  if (/no membership plan/i.test(m)) return 'No plan';
  if (/capacity/i.test(m)) return 'Gym full';
  if (/closed/i.test(m)) return 'Gym closed';
  if (/turned off for this member/i.test(m)) return 'Face check-in off';
  return 'Not checked in';
};

class Engine {
  constructor() {
    this.root = document.createElement('div');
    this.root.id = 'fc-root';
    this.root.innerHTML = '<div class="fc-notes" id="fc-notes" aria-live="polite"></div>'
      + '<section class="fc-w" id="fc-w" hidden aria-label="Face check-in camera"><div class="fc-pv" id="fc-pv"></div>'
      + '<div class="fc-bd"><div class="fc-t"><i></i>Face check-in camera on</div><div class="fc-s" id="fc-s">Scanning</div>'
      + '<button type="button" class="fc-lk" id="fc-tg" aria-expanded="false">Check-in status · <span id="fc-n">0 in · 0 turned away</span></button></div>'
      + '<div class="fc-ac"><a class="rd-b" href="facecheckin.html">Open</a><button type="button" class="rd-b r" id="fc-off">Turn off</button></div>'
      + '<div class="fc-list" id="fc-list" hidden></div></section>';
    this.vid = document.createElement('video');
    this.vid.setAttribute('data-keep', '1'); this.vid.autoplay = true; this.vid.muted = true; this.vid.playsInline = true; this.vid.id = 'vid';
    this.ov = document.createElement('canvas'); this.ov.id = 'ov';
    this.root.querySelector('#fc-pv').append(this.vid, this.ov);
    document.documentElement.appendChild(this.root);
    this.$ = (i) => this.root.querySelector('#' + i);
    on(this.$('fc-off'), 'click', () => this.stop(true));
    on(this.$('fc-tg'), 'click', () => { const l = this.$('fc-list'); l.hidden = !l.hidden; this.$('fc-tg').setAttribute('aria-expanded', l.hidden ? 'false' : 'true'); });
    on(window, 'pagehide', () => this.stop(false));
    this.stream = null; this.running = false; this.phase = 'off';
    this.buf = []; this.busy = false; this.needLeave = false; this.lastSeen = 0; this.holdUntil = 0; this.pending = null; this.lastProbe = null;
    this.recent = {}; this.nextDesc = 0;
    this.session = { since: 0, nIn: 0, nOut: 0, log: [], last: null };
    this.lookState = { cls: '', text: '' }; this.framesN = 0; this.stage = null;
    this.subs = new Set();
    this.names = {}; this.tplAt = 0;
    this.acc = (getComputedStyle(document.documentElement).getPropertyValue('--yel') || '#FFE600').trim();
  }

  /* ---------- events for the Face check-in page ---------- */
  subscribe(fn) { this.subs.add(fn); fn({ type: 'all', e: this }); return () => this.subs.delete(fn); }
  emit(ev) { this.subs.forEach((fn) => { try { fn(ev); } catch (er) { console.warn(er); } }); this.widget(); }
  look(cls, text) { this.lookState = { cls, text: text || '' }; if (cls !== 'wait') this.framesN = 0; this.emit({ type: 'look' }); }
  frames(n) { this.framesN = n; this.emit({ type: 'frames' }); }
  setPhase(p, text) { this.phase = p; this.phaseText = text; this.emit({ type: 'phase' }); }

  /* ---------- where the picture is shown ---------- */
  attach(stage) {                               // the Face check-in page: the big view
    this.stage = stage;
    stage.prepend(this.vid, this.ov);
    if (this.running) this.vid.play().catch(() => {});
    this.widget();
  }
  detach() {                                    // any other page: the small panel
    this.subs.clear();
    if (this.stage) { this.$('fc-pv').append(this.vid, this.ov); this.stage = null; if (this.running) this.vid.play().catch(() => {}); }
    this.widget();
  }
  widget() {
    const w = this.$('fc-w');
    const show = this.running && !this.stage;
    w.hidden = !show;
    if (!show) return;
    const L = this.lookState;
    this.$('fc-s').textContent = this.phase === 'checking' ? 'Checking…' : (L.cls === 'ok' || L.cls === 'bad' ? L.text : 'Scanning · look at the camera');
    this.$('fc-n').textContent = this.session.nIn + ' in · ' + this.session.nOut + ' turned away';
    const l = this.$('fc-list');
    l.innerHTML = this.session.log.length ? this.session.log.slice(0, 8).map((r) => '<div class="fc-row"><span>' + esc(clock(r.t)) + '</span><b>' + esc(r.name) + '</b><span class="rd-st sm ' + (r.ok ? 'ok' : 'bad') + '">' + esc(r.msg) + '</span></div>').join('')
      : '<p class="rd-sm rd-mut" style="margin:0">Every face it reads is listed here.</p>';
  }

  /* ---------- "Check-in status" cards (off the Face check-in page) ---------- */
  note(kind, r, msg, ask) {
    if (this.stage) return;                       // the page shows its own result card
    const box = this.$('fc-notes');
    const n = document.createElement('div');
    n.className = 'fc-note ' + kind;
    n.setAttribute('role', kind === 'bad' || ask ? 'alert' : 'status');
    const ph = r && r.photo ? '<img src="' + esc(r.photo) + '" alt="">' : esc(r && r.id ? initials(r.name) : '?');
    const pill = kind === 'ok' ? '<span class="rd-st ok">Checked in</span>' : (ask ? '<span class="rd-st amb">Confirm</span>' : (kind === 'wait' ? '<span class="rd-st amb">Checking…</span>' : '<span class="rd-st bad">' + esc(r && r.id ? shortWhy(msg) : 'Not recognised') + '</span>'));
    n.innerHTML = '<div class="hd"><span class="rd-lab">Check-in status</span><span class="rd-sm rd-mut">' + esc(clock()) + '</span><button type="button" class="x" aria-label="Close">' + ICO.x + '</button></div>'
      + '<div class="who"><span class="ph">' + ph + '</span><div><b>' + esc(r && r.name ? r.name : 'Unknown face') + '</b>' + pill
      + (msg && kind !== 'ok' ? '<p>' + esc(ask ? 'Is this them? Compare with the person at the camera.' : msg) + '</p>' : (r && r.plan ? '<p>' + esc(r.plan + (r.exp ? ' · until ' + r.exp : '')) + '</p>' : '')) + '</div></div>'
      + (ask ? '<div class="ac"><button type="button" class="rd-b y" data-yes>Check in</button><button type="button" class="rd-b" data-no>Not them</button></div>' : '');
    const gone = () => { n.classList.add('out'); RAW.st(() => n.remove(), 250); };
    on(n.querySelector('.x'), 'click', () => { if (ask) this.dismiss(); gone(); });
    if (ask) {
      on(n.querySelector('[data-yes]'), 'click', () => { gone(); this.confirm(); });
      on(n.querySelector('[data-no]'), 'click', () => { gone(); this.dismiss(); });
    } else RAW.st(gone, kind === 'wait' ? 4000 : 7000);
    box.querySelectorAll('.fc-note.wait').forEach((x) => x.remove());   // "checking" is replaced by the answer
    box.prepend(n);
    while (box.children.length > 3) box.lastChild.remove();
    return n;
  }

  beep(ok) {
    try {
      const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain();
      o.frequency.value = ok ? 880 : 220; g.gain.value = 0.08; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + (ok ? 0.12 : 0.3));
    } catch (er) { /* sound is optional */ }
  }
  result(cls, r, msg, ask) {
    this.session.last = { cls, r, msg, ask, t: Date.now() };
    this.emit({ type: 'result' });
    this.note(cls, r, msg, ask);
  }
  log(name, msg, ok) {
    if (ok) this.session.nIn++; else this.session.nOut++;
    this.session.log.unshift({ t: Date.now(), name, msg, ok });
    this.session.log = this.session.log.slice(0, 30);
    this.emit({ type: 'log' });
  }

  /* ---------- who is it (all in this browser: no waiting on the database for the match itself) ---------- */
  async warmData(fresh = false) {
    if (!fresh && Date.now() - this.tplAt < 600000) return;
    this.tplAt = Date.now();
    try {
      const [, mem] = await Promise.all([face_templates(fresh), members()]);
      const names = {};
      Object.values(mem).forEach((m) => { names[m.id] = { id: m.id, doc: m.doc, name: ((m.fn || '') + ' ' + (m.ln || '')).trim(), plan: String(m.type || ''), exp: m.exp ? fmt_date(String(m.exp), 'M j, Y') : '' }; });
      this.names = names;
    } catch (er) { this.tplAt = 0; }
  }
  async card(id) {
    let c = this.names[id];
    if (!c) {
      const m = await member_by_id(id);
      if (!m) return null;
      c = { id, doc: m.doc, name: ((m.fn || '') + ' ' + (m.ln || '')).trim(), plan: String(m.type || ''), exp: m.exp ? fmt_date(String(m.exp), 'M j, Y') : '' };
      this.names[id] = c;
    }
    return Object.assign({}, c);
  }
  /** Face doc + profile in one go: the consent check and the photo both come from them. */
  async extras(c) {
    const [faceDoc, userDoc] = await Promise.all([
      db().getReference('faces/' + c.id).getValue().catch(() => null),
      c.doc ? db().getReference('users/' + c.doc).getValue().catch(() => null) : null,
    ]);
    c.photo = face_photo_src(face_photo_from_user(userDoc || {})) || '';
    return { faceDoc, userDoc };
  }
  async checkIn(c, pre, dist) {
    if (!(await face_enforce_consent(c.id, pre))) return [false, 'Face check-in is turned off for this member. Please scan the QR code.'];
    const [ok, msg] = await process_scan(c.id, true, 'face');
    audit('face.match', c.id, 'distance ' + Math.round((dist || 0) * 1000) / 1000 + (ok ? ' · checked in' : ' · ' + String(msg).slice(0, 80))).catch(() => {});
    return [ok, msg];
  }

  async ask(desc) {
    this.busy = true; this.look('wait', 'Checking…'); this.setPhase('checking', 'Checking');
    try {
      const [id, dist, why] = await face_identify(desc);
      const c = id ? await this.card(id) : null;
      this.holdUntil = Date.now() + 2500; this.needLeave = true; this.lastProbe = desc;
      if (!c) {
        this.look('bad', 'Not recognised · use the QR');
        this.result('bad', null, (why || 'Face not recognised.') + ' Use the QR code instead.');
        this.log('Unknown face', 'Not recognised', false); this.beep(false);
        return;
      }
      if (!face_auto()) {
        await this.extras(c).catch(() => {});
        this.pending = { c, dist };
        this.look('wait', 'Is this ' + c.name + '?');
        this.result('wait', c, 'Compare with the person at the camera.', true);
        return;
      }
      // recognised: say who it is straight away, then finish the check-in
      this.look('wait', c.name.split(' ')[0] + ' · checking in…');
      if (!this.stage) this.note('wait', c, 'Checking in…');
      const pre = await this.extras(c);
      const [ok, msg] = await this.checkIn(c, pre, dist);
      const prev = this.recent[c.id];
      this.recent[c.id] = Date.now();
      this.holdUntil = Date.now() + 2500;
      if (!ok && prev && Date.now() - prev < 60000) { this.look('', ''); this.$('fc-notes').querySelectorAll('.fc-note.wait').forEach((x) => x.remove()); return; }
      this.look(ok ? 'ok' : 'bad', ok ? '✓ Welcome, ' + c.name.split(' ')[0] : c.name + ' · ' + shortWhy(msg));
      this.result(ok ? 'ok' : 'bad', c, ok ? '' : msg, false);
      this.log(c.name, ok ? 'Checked in' : shortWhy(msg), ok);
      this.beep(ok);
    } catch (er) {
      this.look('bad', 'Problem');
      this.result('bad', null, 'Could not check in: ' + (er && er.message ? er.message : er));
      this.beep(false);
    } finally {
      this.busy = false;
      if (this.running) this.setPhase('on', 'Scanning');
    }
  }
  async confirm() {
    if (!this.pending) return;
    const { c, dist } = this.pending; this.pending = null;
    this.look('wait', 'Checking in…');
    let ok = false, msg = '';
    try { [ok, msg] = await this.checkIn(c, null, dist); } catch (er) { msg = er.message || String(er); }
    this.recent[c.id] = Date.now();
    this.look(ok ? 'ok' : 'bad', ok ? '✓ Welcome, ' + c.name.split(' ')[0] : c.name);
    this.result(ok ? 'ok' : 'bad', c, ok ? '' : msg, false);
    this.log(c.name, ok ? 'Checked in' : shortWhy(msg), ok);
    this.beep(ok); this.holdUntil = Date.now() + 2500; this.needLeave = true;
  }
  dismiss() {
    this.pending = null; this.holdUntil = Date.now() + 3000; this.needLeave = true;
    if (this.session.last) { this.session.last = Object.assign({}, this.session.last, { ask: false, msg: 'Dismissed by the desk.' }); this.emit({ type: 'result' }); }
    this.look('', '');
  }

  /* ---------- camera loop: find faces on every frame (fast), read a face only when one is close and steady ---------- */
  async loop() {
    if (!this.running) return;
    const t0 = Date.now(), vid = this.vid, ov = this.ov, FitFace = window.FitFace;
    try {
      if (vid.readyState >= 2 && vid.videoWidth) {
        const faces = await FitFace.boxes(vid, 224, 0.45);
        if (ov.width !== vid.videoWidth) { ov.width = vid.videoWidth; ov.height = vid.videoHeight; }
        const cx = ov.getContext('2d'); cx.clearRect(0, 0, ov.width, ov.height);
        faces.sort((a, b) => b.box.width - a.box.width);
        const f = faces[0], now = Date.now();
        if (!f) {
          this.buf = []; if (this.framesN) this.frames(0);
          if (!this.lastSeen) this.lastSeen = now;
          if (now - this.lastSeen > 1000) { this.needLeave = false; if (!this.pending && !this.busy && now > this.holdUntil && this.lookState.text !== 'Look at the camera') this.look('', 'Look at the camera'); }
        } else {
          this.lastSeen = 0;
          const b = f.box;
          cx.strokeStyle = this.acc; cx.lineWidth = 4; cx.strokeRect(b.x, b.y, b.width, b.height);
          const frac = b.width / vid.videoWidth;
          if (this.pending || this.busy || now < this.holdUntil) { /* showing a result */ }
          else if (faces.length > 1 && faces[1].box.width > b.width * 0.7) { this.buf = []; this.look('wait', 'One person at a time'); }
          else if (frac < 0.12) { this.buf = []; this.look('wait', 'Come a little closer'); }
          else if (now >= this.nextDesc) {
            this.nextDesc = now + 80;
            const d = await FitFace.describe(vid, 320, 0.45);
            if (d && d.detection.score >= 0.5) {
              const v = Array.from(d.descriptor);
              if (this.needLeave) {
                // the same person still standing there: wait; a different face: go on at once
                if (this.lastProbe && FitFace.dist(this.lastProbe, v) < 0.45 && now - this.holdUntil < 8000) { if (this.lookState.text !== 'Thank you. Next person, please.') this.look('', 'Thank you. Next person, please.'); this.buf = []; }
                else this.needLeave = false;
              }
              if (!this.needLeave) {
                if (this.buf.length && FitFace.dist(this.buf[0], v) > 0.4) this.buf = [];
                this.buf.push(v);
                this.look('wait', 'Hold still…'); this.frames(this.buf.length);
                if (this.buf.length >= NEEDED) { const probe = FitFace.mean(this.buf); this.buf = []; this.frames(0); this.ask(probe); }
              }
            }
          }
        }
      }
    } catch (er) { this.emit({ type: 'error', msg: 'Face detection error: ' + er.message }); }
    RAW.st(() => this.loop(), Math.max(15, 66 - (Date.now() - t0)));
  }

  async loadModels() {
    await loadScript('assets/face-api.min.js');
    await loadScript('js/features/attendance/face-models.js');
    await window.FitFace.load();
  }
  async start() {
    if (this.running || this.phase === 'loading') return;
    if (!face_enabled()) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { this.emit({ type: 'error', msg: 'This browser cannot open the camera. Use HTTPS or localhost.' }); return; }
    this.setPhase('loading', 'Loading face models…');
    try {
      const [, stream] = await Promise.all([
        this.loadModels(),
        navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }),
        this.warmData(true),
      ]);
      this.stream = stream;
    } catch (er) {
      this.setPhase('off', 'Camera off');
      this.emit({ type: 'error', msg: er && er.name === 'NotAllowedError' ? 'Camera permission was denied.' : 'Could not start: ' + (er && er.message ? er.message : er) });
      return;
    }
    this.vid.srcObject = this.stream;
    await this.vid.play().catch(() => {});
    this.running = true; this.buf = []; this.lastSeen = 0; this.holdUntil = 0; this.needLeave = false;
    this.session = { since: Date.now(), nIn: 0, nOut: 0, log: [], last: null };
    try { localStorage.setItem(CAM_KEY, '1'); } catch (er) { /* ignore */ }
    this.setPhase('on', 'Scanning');
    this.look('', 'Look at the camera');
    this.loop();
    // faces enrolled later are picked up every 10 minutes
    const again = () => { if (!this.running) return; this.warmData(true).finally(() => RAW.st(again, 600000)); };
    RAW.st(again, 600000);
  }
  stop(byUser) {
    if (byUser) { try { localStorage.removeItem(CAM_KEY); } catch (er) { /* ignore */ } }   // pressed Turn off: stay off next time
    this.running = false;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null; this.vid.srcObject = null; this.pending = null;
    try { this.ov.getContext('2d').clearRect(0, 0, this.ov.width, this.ov.height); } catch (er) { /* ignore */ }
    this.lookState = { cls: '', text: '' }; this.framesN = 0;
    this.setPhase('off', 'Camera off');
    this.$('fc-notes').innerHTML = '';
  }
  wasOn() { try { return localStorage.getItem(CAM_KEY) === '1'; } catch (er) { return false; } }
}

let E = null;
export function faceCam() {
  if (!E) { E = new Engine(); window.FaceCam = E; }
  return E;
}
/** After a full page load: turn the camera back on (kiosk) if it was on, except on pages that use the camera themselves. */
export function faceCamBoot(pageKey) {
  if (['checkins', 'faces', 'face_enroll', 'facecheckin'].includes(pageKey)) return;
  let was = false; try { was = localStorage.getItem(CAM_KEY) === '1'; } catch (er) { /* ignore */ }
  if (was && face_enabled()) faceCam().start();
}
