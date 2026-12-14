// Sign out (was logout.php)
import { audit } from '../features/reports/audit.js';
import { me } from '../app/session.js';
import { redirect } from '../app/page-response.js';
import { clearSession } from '../auth.js';

export async function handle(ctx) {
  if (ctx.method === 'POST') {
    try { await audit('logout', me().email || ''); } catch (er) { /* still sign out */ }
  }
  clearSession();
  try { sessionStorage.clear(); } catch (er) { /* ignore */ }
  redirect('login.html');
}
