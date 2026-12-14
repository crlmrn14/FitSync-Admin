// FitSync Admin - small helpers shared by every page (the PHP built-ins the old site used: date(), htmlspecialchars() ...).
// All dates and times are Philippine time (Asia/Manila, UTC+8, no daylight saving), whatever the computer's own clock zone.

export const TZ_OFFSET = 8 * 3600;          // seconds east of UTC
export const TZ_NAME = 'Asia/Manila';

/** Unix seconds now. */
export function time() { return Math.floor(Date.now() / 1000); }

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const p2 = (n) => String(n).padStart(2, '0');

/** The wall-clock parts of a unix time in Manila. */
function parts(ts) {
  const d = new Date((ts + TZ_OFFSET) * 1000);
  return { Y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), H: d.getUTCHours(), i: d.getUTCMinutes(), s: d.getUTCSeconds(), w: d.getUTCDay() };
}

/** PHP date() with the format letters this site uses. */
export function date(fmt, ts) {
  if (ts === undefined || ts === null) ts = time();
  ts = Math.floor(Number(ts) || 0);
  const t = parts(ts);
  let out = '';
  for (let k = 0; k < fmt.length; k++) {
    const c = fmt[k];
    if (c === '\\') { k++; out += fmt[k] || ''; continue; }
    switch (c) {
      case 'd': out += p2(t.d); break;
      case 'j': out += t.d; break;
      case 'D': out += DAYS[t.w].slice(0, 3); break;
      case 'l': out += DAYS[t.w]; break;
      case 'N': out += t.w === 0 ? 7 : t.w; break;
      case 'w': out += t.w; break;
      case 'S': out += (t.d % 10 === 1 && t.d !== 11) ? 'st' : (t.d % 10 === 2 && t.d !== 12) ? 'nd' : (t.d % 10 === 3 && t.d !== 13) ? 'rd' : 'th'; break;
      case 'F': out += MONTHS[t.m - 1]; break;
      case 'M': out += MONTHS[t.m - 1].slice(0, 3); break;
      case 'm': out += p2(t.m); break;
      case 'n': out += t.m; break;
      case 't': out += new Date(Date.UTC(t.Y, t.m, 0)).getUTCDate(); break;
      case 'Y': out += t.Y; break;
      case 'y': out += String(t.Y).slice(-2); break;
      case 'a': out += t.H < 12 ? 'am' : 'pm'; break;
      case 'A': out += t.H < 12 ? 'AM' : 'PM'; break;
      case 'g': out += (t.H % 12) || 12; break;
      case 'G': out += t.H; break;
      case 'h': out += p2((t.H % 12) || 12); break;
      case 'H': out += p2(t.H); break;
      case 'i': out += p2(t.i); break;
      case 's': out += p2(t.s); break;
      case 'c': out += `${t.Y}-${p2(t.m)}-${p2(t.d)}T${p2(t.H)}:${p2(t.i)}:${p2(t.s)}+08:00`; break;
      case 'U': out += ts; break;
      case 'e': out += TZ_NAME; break;
      default: out += c;
    }
  }
  return out;
}

/** "Y-m-d" or "Y-m-d H:i[:s]" (Manila wall clock) or an ISO date with a zone -> unix seconds. NaN when unreadable. */
export function strtotime(s) {
  s = String(s || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    return Math.floor(ms / 1000) - TZ_OFFSET;
  }
  m = s.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/);
  if (m) return Math.floor(Date.parse(s) / 1000);
  // "10:00 PM" style closing time (today's date is added by the caller)
  return NaN;
}

/** "Y-m-d" + a clock text such as "10:00 PM" or "22:00" -> unix seconds, or 0. */
export function dayAt(ymd, clock) {
  const m = String(clock || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*([AaPp][Mm])?$/);
  if (!m) return 0;
  let h = +m[1];
  const mi = +(m[2] || 0);
  if (m[3]) { const pm = m[3].toLowerCase() === 'pm'; if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
  if (h > 23 || mi > 59) return 0;
  const t = strtotime(ymd + ' ' + p2(h) + ':' + p2(mi) + ':00');
  return isNaN(t) ? 0 : t;
}

export function today() { return date('Y-m-d'); }

/** "Y-m-d" plus n days -> "Y-m-d". */
export function addDays(ymd, n) {
  const m = String(ymd).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return ymd;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n));
  return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate());
}

/** "Y-m-d" plus n months (PHP "+1 month" on the first of a month) -> "Y-m-d". */
export function addMonths(ymd, n) {
  const m = String(ymd).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1 + n, +m[3]));
  return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate());
}

/** Whole days from today to a "Y-m-d" date (negative = past). */
export function days_left(exp) {
  const a = Date.parse(today() + 'T00:00:00Z'), b = Date.parse(String(exp).slice(0, 10) + 'T00:00:00Z');
  if (isNaN(b)) return -99999;
  return Math.round((b - a) / 86400000);
}

export function valid_date(d) {
  d = String(d ?? '');
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const x = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return x.getUTCFullYear() === +m[1] && x.getUTCMonth() + 1 === +m[2] && x.getUTCDate() === +m[3] && +m[1] >= 1900 && +m[1] <= 2100;
}

export function fmt_date(d, f = 'F j, Y') {
  if (!d) return '—';
  const t = strtotime(d);
  return isNaN(t) ? '—' : date(f, t);
}

/** htmlspecialchars(..., ENT_QUOTES) */
export function e(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

export function peso(n) { return '₱' + Math.round(Number(n) || 0).toLocaleString('en-US'); }

/** clean_text(): strip control characters, trim, cut to $max characters. */
export function clean_text(s, max) {
  s = String(s ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
  return Array.from(s).slice(0, max).join('');
}

export function mb_substr(s, a, n) { return Array.from(String(s ?? '')).slice(a, n === undefined ? undefined : a + n).join(''); }
export function ucfirst(s) { s = String(s ?? ''); return s.charAt(0).toUpperCase() + s.slice(1); }
export function str_pad(n, len) { return String(n).padStart(len, '0'); }
export function intdiv(a, b) { return Math.trunc(a / b); }
export function int(v) { const n = parseInt(v, 10); return isNaN(n) ? 0 : n; }
export function num(v) { const n = parseFloat(v); return isNaN(n) ? 0 : n; }

export function valid_email(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s)); }

export function valid_member_id(id) { return /^FS-([A-Z0-9]{8}|\d{4}-\d{3,6})$/.test(String(id)); }

/** Random characters from an alphabet (crypto-strong). */
export function randChars(alpha, n) {
  const a = new Uint32Array(n);
  crypto.getRandomValues(a);
  let s = '';
  for (let i = 0; i < n; i++) s += alpha[a[i] % alpha.length];
  return s;
}
export function randHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256hex(text) {
  const buf = typeof text === 'string' ? new TextEncoder().encode(text) : text;
  const h = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hmacSha256Hex(keyBytes, text) {
  const k = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const s = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(text));
  return Array.from(new Uint8Array(s), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hex2bytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

/** "a=1&b=2" from an object, leaving out empty values (PHP http_build_query after array_filter). */
export function qs(o) {
  const u = new URLSearchParams();
  Object.keys(o).forEach((k) => { if (o[k] !== null && o[k] !== undefined && o[k] !== '') u.append(k, o[k]); });
  return u.toString();
}

/** Plain-object helpers that keep PHP's "associative array" habits readable. */
export const vals = (o) => Object.values(o || {});
export const keys = (o) => Object.keys(o || {});
export const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function pick(a, k, d) { return a && a[k] !== undefined && a[k] !== null ? a[k] : d; }

export function fmt_cd(s) {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h > 0 ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(sec).padStart(2, '0');
}
