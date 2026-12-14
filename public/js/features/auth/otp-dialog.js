// 2-step verification pop-up
export function initOtpDialog() {
  var code = document.getElementById('otp');
  if (!code) return;
  var verify = document.getElementById('otp-verify');
  var sync = function () {
    code.value = code.value.replace(/\D/g, '').slice(0, 6);
    verify.disabled = code.value.length !== 6;
  };
  code.addEventListener('input', sync);
  code.addEventListener('paste', function () { setTimeout(sync, 0); });
  sync();
  code.focus();

  // "Resend Code" cool-down
  var rs = document.getElementById('otp-resend');
  if (rs) {
    var left = parseInt(rs.getAttribute('data-wait') || '0', 10), label = rs.getAttribute('data-label') || 'Resend Code';
    var tick = function () {
      if (left > 0) { rs.disabled = true; rs.textContent = label + ' (' + left + 's)'; left--; setTimeout(tick, 1000); }
      else { rs.disabled = false; rs.textContent = label; }
    };
    tick();
  }
  // Esc closes the pop-up (same as the X button)
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { var x = document.getElementById('otp-close'); if (x) x.click(); }
  });
}
