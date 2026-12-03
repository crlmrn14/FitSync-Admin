// Sign out (was logout.php)
import { audit, me, redirect } from '../core.js';
import { clearSession } from '../auth.js';

export async function handle(ctx) {
  if (ctx.method === 'POST') {
    try { await audit('logout', me().email || ''); } catch (er) { /* still sign out */ }
  }
  clearSession();
  try { sessionStorage.clear(); } catch (er) { /* ignore */ }
  redirect('login.html');
}
