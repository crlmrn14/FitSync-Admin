export function initPageControls() {
  // Auto-submit: <select data-autosubmit>  (CSP blocks inline onchange handlers)
  document.querySelectorAll('[data-autosubmit]').forEach(function (el) {
    el.addEventListener('change', function () { el.form.requestSubmit(); });
  });

  // Clickable table rows: <tr data-href="member.php?id=...">
  document.querySelectorAll('tr[data-href]').forEach(function (r) {
    var go = function () { location.href = r.dataset.href; };
    r.addEventListener('click', function (e) { if (!e.target.closest('a,button,form')) go(); });
    r.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
  });
}
