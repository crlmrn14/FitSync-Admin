import { initSeasonalCountdown } from '../features/appearance/seasonal-countdown.js';
import { initOtpDialog } from '../features/auth/otp-dialog.js';
import { initWalkinAlerts } from '../features/walkins/live-alerts.js';
import { initFeedback } from './feedback.js';
import { initNotificationBell, initPhoneMenu } from './navigation.js';
import { initPageControls } from './page-controls.js';
import { initTablePagination } from './table-pagination.js';
import { initTableSearch } from './table-search.js';

export function initAdminUi(compactPage) {
  initNotificationBell();
  initPhoneMenu();
  initPageControls();
  initOtpDialog();
  initFeedback();
  initWalkinAlerts();
  initSeasonalCountdown();
  if (compactPage) initTablePagination();
  initTableSearch();
}
