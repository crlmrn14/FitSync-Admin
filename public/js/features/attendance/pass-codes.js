import { randChars } from '../../util.js';

export function new_pass_code(prefix, taken) {
  let c;
  do { c = prefix + '-' + randChars('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 8); } while (taken[c]);
  return c;
}
export function valid_pass_code(c, prefix) { return new RegExp('^' + prefix + '-[A-Z0-9]{8}$').test(c); }
export function scan_extract(raw) {
  raw = String(raw).trim();
  let m = raw.match(/(?:^|[?&])c=(FSW-[A-Za-z0-9]{8})(?:$|[&#])/i);
  if (m) return m[1].toUpperCase();
  if (/^(FSW|FSR)-[A-Za-z0-9]{8}$/i.test(raw)) return raw.toUpperCase();
  return raw;
}
