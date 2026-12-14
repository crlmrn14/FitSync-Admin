import { db } from '../fs.js';
import { int, time } from '../util.js';
import { is_admin } from './session.js';
import { notif_run_schedule } from '../features/notices.js';

/* =====================================================================
 * Work the old server did on a timer: reminders every 5 minutes, a backup every night
 * ===================================================================== */
function lockFor(name, ms) {
  try {
    const k = 'fs_job_' + name, v = parseInt(localStorage.getItem(k) || '0', 10);
    if (Date.now() - v < ms) return false;
    localStorage.setItem(k, String(Date.now()));
    return true;
  } catch (er) { return true; }
}
export async function deskJobs() {
  try {
    if (lockFor('notif', 5 * 60000)) {
      const cron = await db().getReference('settings/notifCron').getValue();
      if (!cron || time() - int(cron.lastRun || 0) >= 300) await notif_run_schedule();
    }
  } catch (er) { console.warn('[FitSync] reminders:', er.message); }
  try {
    if (is_admin() && lockFor('backup', 30 * 60000)) {
      const { backup_due, backup_create, backup_prune } = await import('../features/reports/reports.js');
      if (await backup_due()) { await backup_create('auto'); await backup_prune(); }
    }
  } catch (er) { console.warn('[FitSync] nightly backup:', er.message); }
}
