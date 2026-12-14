import { askForConfirmation, showConfirm } from './dialogs.js';
import { initFlashToast, showToast } from './toasts.js';

export function playAlertSound() {
  try {
    var a = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.3, 0.6].forEach(function (d) {
      var o = a.createOscillator(), g = a.createGain();
      o.connect(g); g.connect(a.destination);
      o.frequency.value = 880; g.gain.value = 0.15;
      o.start(a.currentTime + d); o.stop(a.currentTime + d + 0.18);
    });
  } catch (err) { /* sound is optional */ }
}

// Existing feature scripts call these while the active page is mounted.
export function initFeedback() {
  initFlashToast();
  window.fsSay = showToast;
  window.fsBeep = playAlertSound;
  window.fsConfirm = showConfirm;
  window.fsAsk = askForConfirmation;
}
