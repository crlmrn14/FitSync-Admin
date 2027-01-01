import { redirect } from './page-response.js';
import { session } from '../auth.js';

export function me() { return session() || {}; }
export function actor() { return me().email || 'guest'; }
export function is_admin() { return me().role === 'admin'; }
/** The name people see for a role. The saved values stay 'admin' and 'staff'. */
export function role_label(role = me().role) { return role === 'admin' ? 'Owner' : role === 'staff' ? 'Front desk' : String(role || ''); }

function ss() { try { return window.sessionStorage; } catch (er) { return null; } }
export function flash(msg = null, type = 'ok') {
  if (msg !== null) { try { ss().setItem('fs_flash', JSON.stringify([msg, type])); } catch (er) { /* ignore */ } return null; }
  let f = null;
  try { f = JSON.parse(ss().getItem('fs_flash') || 'null'); ss().removeItem('fs_flash'); } catch (er) { f = null; }
  return f;
}
/** Small per-tab cache (the PHP site kept these in $_SESSION). */
export function sget(k) { try { return JSON.parse(ss().getItem('fs_c_' + k) || 'null'); } catch (er) { return null; } }
export function sset(k, v) { try { if (v === null) ss().removeItem('fs_c_' + k); else ss().setItem('fs_c_' + k, JSON.stringify(v)); } catch (er) { /* ignore */ } }

export function require_admin() {
  if (!is_admin()) { flash('Only the owner can do that.', 'err'); redirect('index.html'); }
}
