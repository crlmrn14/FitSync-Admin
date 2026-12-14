// Printable A4 report (was report_print.php, admin only). Opens in its own tab.
import { cfg } from '../config.js';
import { e, date, int, ucfirst, TZ_NAME } from '../util.js';
import { require_admin, me } from '../app/session.js';
import { reports_review_items, audit } from '../features/reports/audit.js';
import {
  report_period, report_data, report_fingerprint, report_checks, backups_all, change_text,
} from '../features/reports/reports.js';

const CSS = `@page{size:A4;margin:14mm 14mm 16mm}*{box-sizing:border-box;margin:0}
body{background:#e9ecea;color:#161a18;font:12pt/1.45 Barlow,system-ui,sans-serif}
.bar{position:sticky;top:0;display:flex;gap:10px;justify-content:center;padding:12px;background:#161a18}
.bar button,.bar a{font:600 14px Barlow,system-ui,sans-serif;padding:10px 18px;border-radius:10px;border:0;cursor:pointer;text-decoration:none}
.bar button{background:#A8DDB5;color:#0e1a13}.bar a{background:none;color:#f2f5f3;border:1.5px solid #3a423e}
.page{width:210mm;min-height:297mm;margin:16px auto;background:#fff;padding:14mm;display:flex;flex-direction:column;gap:18px;box-shadow:0 6px 30px rgba(0,0,0,.15)}
header{display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:12px;border-bottom:2px solid #161a18}
.lg{display:flex;align-items:center;gap:10px}.lg img{width:42px;height:42px;object-fit:contain}
.lg b{display:block;font:800 22px/1 'Barlow Condensed',sans-serif}.lg small,.meta{font-size:10.5pt;color:#4a524e}
.meta{text-align:right;line-height:1.5}.meta b{color:#161a18}
h1{font:800 30px/1 'Barlow Condensed',sans-serif;text-transform:uppercase}
h2{font:700 14pt 'Barlow Condensed',sans-serif;text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px}
.sub{font-size:11pt;color:#4a524e;margin-top:4px}
table{width:100%;border-collapse:collapse;font-size:10.5pt}
th{text-align:left;background:#eef1ef;padding:5px 7px;font-weight:600}
td{padding:5px 7px;border-bottom:1px solid #c9cfcc;vertical-align:top}
.sum td:first-child{width:28%;font-weight:600}.flag{font-weight:600}
.sign{margin-top:auto;display:grid;grid-template-columns:1fr 1fr;gap:36px;font-size:10.5pt;padding-top:18px}
.sign div div{height:34px;border-bottom:1px solid #161a18}
footer{display:flex;justify-content:space-between;padding-top:10px;border-top:1px solid #c9cfcc;font-size:9.5pt;color:#4a524e}
.empty{color:#4a524e;font-size:10.5pt}section{break-inside:avoid-page}tr{break-inside:avoid}
@media print{body{background:#fff}.bar{display:none}.page{margin:0;box-shadow:none;width:auto;min-height:auto;padding:0}}`;

export async function handle(ctx) {
  require_admin();
  const per = report_period(ctx.GET);
  const data = await report_data(per);
  const fp = await report_fingerprint(data);
  const no = 'R-' + per.a + (per.a !== per.b ? '-' + per.b : '') + '-' + per.p[0].toUpperCase();
  const checks = await report_checks();
  const backs = await backups_all();
  const lastB = backs.length ? backs[0][1] : null;
  const review = await reports_review_items(true);
  const kinds = { day: 'Daily report', week: 'Weekly report', month: 'Monthly report', custom: 'Report' };
  await audit('report.print', per.label, no);

  document.title = kinds[per.p] + ' · ' + per.label + ' · ' + cfg('gym_name');
  document.head.querySelectorAll('link[rel=stylesheet]:not([href*="fonts.googleapis"])').forEach((l) => l.remove());
  const th = document.getElementById('fs-theme'); if (th) th.remove();
  document.body.className = ''; document.body.removeAttribute('style');
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  let h = '<div class="bar"><button type="button" id="pr">Print / Save as PDF</button><a href="reports.html">Back to Reports</a></div><main class="page">'
    + '<header><div class="lg"><img src="assets/logo.png" alt=""><div><b>' + e(cfg('gym_name')) + '</b><small>' + e(cfg('gym_area') || '') + ' · FitSync system record</small></div></div>'
    + '<div class="meta">Report no. <b>' + e(no) + '</b><br>Generated ' + e(date('M j, Y, g:i A')) + '<br>by ' + e(me().email || '') + '</div></header>'
    + '<div><h1>' + e(kinds[per.p]) + '</h1><div class="sub">' + e(per.label) + ' · ' + e(date('g:i A', per.from)) + ' – ' + e(date('g:i A', per.to)) + ' (' + e(TZ_NAME) + ')</div></div>'
    + '<section><h2>1 · Summary</h2><table class="sum"><tbody>';
  Object.values(data.sections).forEach(([t, n, d]) => { h += '<tr><td>' + e(t) + '</td><td><b>' + e(n) + '</b> · ' + e(d) + '</td></tr>'; });
  h += '</tbody></table></section><section><h2>2 · Changes and deletions</h2>';
  if (!data.changes.length) h += '<p class="empty">No records were changed in this period.</p>';
  else {
    h += '<table><thead><tr><th>Time</th><th>By</th><th>Action</th><th>Record</th><th>Before → after</th></tr></thead><tbody>';
    data.changes.slice(0, 60).forEach(([, x]) => {
      const act = String(x.action || '');
      h += '<tr><td style="white-space:nowrap">' + e(date(per.p === 'day' ? 'g:i A' : 'M j, g:i A', int(x.at))) + '</td><td>' + e(String(x.who || '').split('@')[0]) + '</td>'
        + '<td class="' + (['delete', 'restore'].includes(act) ? 'flag' : '') + '">' + e(ucfirst(act === 'delete' ? 'deleted' : (act === 'create' ? 'created' : (act === 'restore' ? 'restored' : 'edited')))) + '</td>'
        + '<td style="white-space:nowrap">' + e(String(x.label || '')) + '</td><td>' + e(change_text(x, 3)) + ((x.reason || '') !== '' ? ' · reason: ' + e(x.reason) : '') + '</td></tr>';
    });
    h += '</tbody></table>' + (data.changes.length > 60 ? '<p class="empty">and ' + (data.changes.length - 60) + ' more (see the CSV export)</p>' : '');
  }
  h += '</section><section><h2>3 · Data check</h2><p style="font-size:10.5pt">' + (lastB ? 'Last backup ' + e(date('M j, g:i A', int(lastB.at))) + ' (' + int(lastB.records) + ' records). ' : 'No backup on record. ');
  checks.forEach(([, title, detail]) => { h += e(title) + (detail !== '' ? ' (' + e(detail) + ')' : '') + '. '; });
  if (review.length) h += '<b>' + review.length + ' event' + (review.length === 1 ? '' : 's') + ' of the last 7 days flagged for review.</b>';
  h += '</p></section><div class="sign"><div><div></div><p style="margin-top:6px"><b>Prepared by</b> · name, signature, date</p></div><div><div></div><p style="margin-top:6px"><b>Checked by</b> · name, signature, date</p></div></div>'
    + '<footer><span>Fingerprint ' + e(fp) + ' · printing the same data again gives the same code</span><span>' + data.audit.length + ' logged events</span></footer></main>';
  document.body.innerHTML = h;
  document.getElementById('pr').addEventListener('click', () => window.print());
  return { raw: true };
}
