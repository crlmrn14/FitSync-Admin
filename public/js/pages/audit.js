// The old activity log page now lives in Reports (was audit.php)
import { redirect } from '../app/page-response.js';

export async function handle() { redirect('reports.html?tab=log'); }
