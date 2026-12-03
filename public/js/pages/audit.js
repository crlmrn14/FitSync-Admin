// The old activity log page now lives in Reports (was audit.php)
import { redirect } from '../core.js';

export async function handle() { redirect('reports.html?tab=log'); }
