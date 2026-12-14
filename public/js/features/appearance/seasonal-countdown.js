// New Year theme: countdown shown in the sidebar (Appearance page > Extras > Seasonal ambience)
export function initSeasonalCountdown() {
  var els = document.querySelectorAll('.fs-cd');
  if (!els.length) return;
  function p(n) { return (n < 10 ? '0' : '') + n; }
  function tick() {
    var d = Math.max(0, new Date(new Date().getFullYear() + 1, 0, 1) - new Date());
    var s = Math.floor(d / 864e5) + 'd ' + p(Math.floor(d / 36e5) % 24) + ':' + p(Math.floor(d / 6e4) % 60) + ':' + p(Math.floor(d / 1e3) % 60);
    els.forEach(function (e) { e.textContent = s; });
  }
  tick();
  setInterval(tick, 1000);
}
