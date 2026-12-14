import { db } from '../fs.js';
import { resetGymHours } from '../features/gym.js';
import { resetRates } from '../features/billing/rates.js';
import { resetWalkins } from '../features/walkins/sessions.js';
import { resetEquipment } from '../features/equipment.js';

export function resetData() {
  db().memo.clear();
  resetRates();
  resetWalkins();
  resetGymHours();
  resetEquipment();
}
