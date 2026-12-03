// FitSync Admin - "Are you signing in?" prompt (was assets/signin-prompt.js + signin_prompt.php).
// Runs on every admin page of a signed-in device: when someone enters this account's password on another
// screen and chooses "Tap Yes on your phone or tablet", this pop-up appears here with the same number.
// Yes lets that sign-in continue; No blocks it.
import { db } from './fs.js';
import { session } from './auth.js';

const LIFETIME = 5 * 60000;
let open = false, timer = null;
const answered = new Set();

function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; }

function show(id, it) {
  open = true;
  const dim = el('div', 'dim'), box = el('div', 'modal v4');
  dim.setAttribute('role', 'alertdialog'); dim.setAttribute('aria-modal', 'true');
  box.appendChild(el('div', 't', 'Are you signing in?'));
  const p = el('p', 'm', 'Someone entered your password on another screen. Tap Yes only if this number matches the one shown there.');
  p.style.margin = '10px 0 4px'; box.appendChild(p);
  const n = el('div', 't', String(it.num));
  n.style.cssText = 'font-size:56px;color:var(--yel);letter-spacing:4px;margin:6px 0 2px'; box.appendChild(n);
  const when = new Date(Number(it.at)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  box.appendChild(el('p', 'm', when + (it.ua ? ' · ' + it.ua : '')));
  const yes = el('button', 'btn', 'Yes, it’s me'), no = el('button', 'btn gh', 'No, it’s not me');
  yes.type = 'button'; no.type = 'button'; yes.style.width = '100%'; no.style.width = '100%';
  const done = async (ans) => {
    yes.disabled = no.disabled = true;
    answered.add(id);
    try {
      await db().getReference('signinRequests/' + id).update({ st: ans ? 'approved' : 'declined', answeredAt: Date.now() });
      if (window.fsSay) window.fsSay(ans ? 'Sign-in approved' : 'Sign-in blocked', ans ? 0 : 1);
    } catch (er) {
      if (window.fsSay) window.fsSay('Could not answer: the request expired or this device signed in too recently.', 1);
    }
    dim.remove(); open = false;
  };
  yes.addEventListener('click', () => done(true));
  no.addEventListener('click', () => done(false));
  box.appendChild(yes); box.appendChild(no);
  dim.appendChild(box);
  document.body.appendChild(dim);
  yes.focus();
}

async function poll() {
  const s = session();
  if (!s || !s.uid) { clearInterval(timer); return; }
  if (open || document.hidden) return;
  try {
    const rows = await db().queryEqual('signinRequests', 'uid', s.uid);
    const now = Date.now();
    const list = Object.entries(rows || {})
      .filter(([id, r]) => r && r.st === 'pending' && !answered.has(id) && now - Number(r.at || 0) < LIFETIME && Number(r.at || 0) > Number(s.authTime || s.born || 0))
      .sort((a, b) => Number(b[1].at) - Number(a[1].at));
    if (list.length) show(list[0][0], list[0][1]);
  } catch (er) { /* try again next time */ }
}

export function startPrompt() {
  if (timer) return;
  timer = setInterval(poll, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  poll();
}
