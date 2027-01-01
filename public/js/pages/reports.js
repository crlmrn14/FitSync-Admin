// Reports: the official record of the system (was reports.php, admin only)
import { db } from '../fs.js';
import { cfg } from '../config.js';
import { e, date, time, today, strtotime, int, qs, TZ_NAME, ucfirst } from '../util.js';
import { redirect } from '../app/page-response.js';
import { flash, require_admin, role_label, actor, sset } from '../app/session.js';
import { reports_review_items, audit } from '../features/reports/audit.js';
import {
  report_period, report_shift, report_data, report_fingerprint, change_text, fmt_val, history_of,
  backups_all, backup_load, backup_diff, backup_create, backup_restore, restore_version, report_checks,
  backup_keep_days, BACKUP_COLLS, BACKUP_LABELS, RESTORABLE, backup_rec_name, csv_rows, csv_text, download,
  zip,
} from '../features/reports/reports.js';

import { charts_html, draw_charts } from '../features/reports/charts.js';

export const ACT = {
  'payment.create': 'Payment recorded', 'payment.edit': 'Payment edited', 'payment.void': 'Payment voided', 'payment.delete': 'Payment deleted',
  'payment.void_request': 'Void requested', 'payment.void_dismiss': 'Void request dismissed',
  'member.create': 'Member added', 'member.update': 'Member edited', 'member.extend': 'Membership extended', 'member.delete': 'Member deleted',
  'member.activate': 'Member reactivated', 'member.deactivate': 'Member deactivated',
  checkin: 'Check-in', 'checkin.face': 'Face check-in', checkout: 'Check-out', 'checkout.auto': 'Auto check-out', 'checkin.denied': 'Check-in refused',
  'scan.duplicate': 'Double scan ignored', 'face.match': 'Face recognised',
  login: 'Signed in', 'login.failed': 'Sign-in failed', 'login.locked': 'Sign-in locked', 'login.2fa_ok': '2-step link accepted', 'login.2fa_failed': 'Wrong 2-step link',
  'equipment.status': 'Equipment status', 'equipment.add': 'Equipment added', 'equipment.edit': 'Equipment edited', 'equipment.delete': 'Equipment removed',
  'rate.add': 'Rate added', 'rate.remove': 'Rate removed', 'rate.price': 'Price changed', 'rate.duration': 'Rate duration changed', 'rate.desc': 'Rate description',
  'gym.toggle': 'Gym opened / closed', 'gym.capacity': 'Capacity changed', 'notice.send': 'Notice sent', 'announce.publish': 'Announcement',
  'backup.create': 'Backup saved', 'backup.restore': 'Restored from backup', 'backup.download': 'Backup downloaded', 'record.restore': 'Record restored',
  'report.export': 'Report exported', 'report.print': 'Report printed', 'walkin.timeup': 'Walk-in time up', 'walkin.stop': 'Walk-in stopped',
  'apppay.confirm': 'App payment confirmed', 'apppay.reject': 'App payment rejected',
};
export const tone = (a) => (/(\.delete|\.remove|\.locked)$/.test(a) ? 'bad' : /(\.void|\.failed|\.denied|\.edit|restore|\.reject)$/.test(a) ? 'amb' : 'gr');
export const who = (w) => (w === '' ? '—' : String(w).split('@')[0]);
const isDeletion = (a) => /(\.delete|\.remove|\.void)$/.test(a);
const isSign = (a) => a.indexOf('login') === 0 || a === 'logout';
const isChange = (a) => /(create|edit|update|extend|void|delete|remove|add|price|duration|desc|status|toggle|capacity|restore|activate)/.test(a);

export function render_audit_rows(rows, withDate) {
  if (!rows.length) return '<p class="empty">Nothing recorded in this period.</p>';
  let h = '<div class="tw" style="padding:0;margin-top:8px"><table class="rp-log"><thead><tr><th scope="col">Time</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Record</th><th scope="col"><span class="sr">History</span></th></tr></thead><tbody>';
  rows.forEach(([, r]) => {
    const a = String(r.action || ''), ref = String(r.ref || ''), t = int(r.at);
    h += '<tr><td class="m" style="white-space:nowrap">' + e(date(withDate ? 'M j, g:i A' : 'g:i:s A', t)) + '</td><td>' + e(who(String(r.who || ''))) + '</td>'
      + '<td><span class="pill ' + tone(a) + '">' + e(ACT[a] || a) + '</span></td>'
      + '<td><span class="rp-tg">' + e(String(r.target || '')) + '</span>' + ((r.detail || '') !== '' ? '<span class="m"> · ' + e(a === 'login' ? role_label(r.detail) : String(r.detail)) + '</span>' : '') + '</td>'
      + '<td style="text-align:right">' + (ref !== '' && ref.indexOf('backups/') !== 0 ? '<a class="rp-hl" href="reports.html?rec=' + e(ref) + '">History</a>' : '') + '</td></tr>';
  });
  return h + '</tbody></table></div>';
}

export async function handle(ctx) {
  require_admin();
  const G = ctx.GET;
  const tab = ['log', 'backups'].includes(G.tab) ? G.tab : 'overview';
  const per = report_period(G);
  const pq = (over = {}) => {
    let q = { tab: tab === 'overview' ? null : tab, p: per.p === 'day' ? null : per.p, d: per.d === today() ? null : per.d };
    if (per.p === 'custom') { q.from = per.a; q.to = per.b; }
    q = Object.assign(q, over);
    const s = qs(q);
    return 'reports.html' + (s ? '?' + s : '');
  };

  /* ---------- downloads (made in the browser, the page stays) ---------- */
  let dl = null;
  if (G.csv !== undefined) {
    const data = await report_data(per);
    const lines = [[cfg('gym_name') + ' - FitSync report', per.label, 'Fingerprint ' + (await report_fingerprint(data))], [], ['Section', 'Total', 'Details']];
    Object.values(data.sections).forEach(([t, n, d]) => lines.push([t, n, d]));
    lines.push([], ['Changes and deletions'], ['Time', 'By', 'Action', 'Record', 'Before -> after', 'Reason']);
    data.changes.forEach(([, h]) => lines.push([date('Y-m-d H:i:s', int(h.at)), h.who || '', h.action || '', h.label || '', change_text(h, 9), h.reason || '']));
    lines.push([], ['Activity log'], ['Time', 'By', 'Role', 'Action', 'Target', 'Detail', 'IP']);
    data.audit.forEach(([, r]) => lines.push([date('Y-m-d H:i:s', int(r.at)), r.who || '', role_label(r.role), r.action || '', r.target || '', r.detail || '', r.ip || '']));
    dl = { name: 'fitsync-report-' + per.a + (per.a !== per.b ? '_' + per.b : '') + '.csv', data: csv_text(lines), type: 'text/csv;charset=utf-8' };
    await audit('report.export', per.label, 'CSV');
  }
  if (G.dl !== undefined) {
    try {
      const b = await backup_load(String(G.dl));
      const base = String(b.meta.file).replace(/\.json$/, '');
      if (G.fmt === 'csv') {
        dl = { name: base + '-csv.zip', data: zip(Object.keys(b.data.collections).map((c) => ({ name: c + '.csv', text: csv_text(csv_rows(b.data.collections[c] || {})) }))) };
      } else {
        dl = { name: String(b.meta.file), data: b.json, type: 'application/json' };
      }
      await audit('backup.download', String(b.meta.file), G.fmt || 'json');
    } catch (er) {
      flash(er.message, 'err');
      redirect('reports.html?tab=backups');
    }
  }

  /* ---------- actions ---------- */
  if (ctx.method === 'POST') {
    const P = ctx.POST;
    const act = String(P.action || '');
    let back = String(P.back || 'reports.html');
    if (!/^reports\.html(\?[A-Za-z0-9_=&%.\-/+]*)?(#[a-z]+)?$/.test(back)) back = 'reports.html';
    try {
      if (act === 'review') {
        const aid = String(P.aid || '');
        if (!/^[A-Za-z0-9_\-]{1,60}$/.test(aid)) throw new Error('Event not found.');
        await db().getReference('reviews/' + aid).set({ by: actor(), at: time() });
        sset('rvw', null);
        flash('Marked as reviewed.');
      } else if (act === 'backup') {
        await backup_create('manual', String(P.note || ''));
        flash('Backup saved.');
        back = 'reports.html?tab=backups';
      } else if (act === 'restore_backup') {
        if (String(P.confirm || '').trim() !== 'RESTORE') throw new Error('Type RESTORE to confirm.');
        const mode = P.mode === 'replace' ? 'replace' : 'missing';
        const [n, rm] = await backup_restore(String(P.bid || ''), Array.isArray(P.colls) ? P.colls : [], mode);
        flash('Restored ' + n + ' record' + (n === 1 ? '' : 's') + (rm ? ' and removed ' + rm : '') + '. A backup of the data before the restore was saved first.');
        back = 'reports.html?tab=backups';
      } else if (act === 'restore_version') {
        const label = await restore_version(String(P.hid || ''));
        flash(label + ' restored. The restore was added to its history.');
      }
    } catch (er) {
      if (er && er.to) throw er;
      flash(er.message, 'err');
    }
    redirect(back);
  }

  let rec = String(G.rec || '');
  if (rec !== '' && !/^[a-z]{2,20}\/[A-Za-z0-9_\-]{1,128}$/.test(rec)) rec = '';

  let h = '<div class="top"><div><h1>Re<em>ports</em></h1><p class="sub" style="max-width:640px">The official record of everything in FitSync. Use it to settle a dispute, or to bring back data that was lost or changed by mistake.</p></div>';
  if (rec === '' && tab !== 'backups') {
    h += '<div class="hacts"><a class="btn gh ic" href="' + e(pq({ csv: 1 })) + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg>Export CSV</a>'
      + '<a class="btn ic" href="report_print.html' + e(pq({ tab: null }).slice('reports.html'.length)) + '" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 9V3h10v6M7 17H4a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-3"/><rect x="7" y="14" width="10" height="7" rx="1"/></svg>Print report</a></div>';
  }
  h += '</div><div class="rp-tabs" role="tablist" aria-label="Reports sections">'
    + '<a role="tab" href="' + e(pq({ tab: null })) + '" aria-selected="' + (tab === 'overview' && rec === '' ? 'true' : 'false') + '">Overview</a>'
    + '<a role="tab" href="' + e(pq({ tab: 'log' })) + '" aria-selected="' + (tab === 'log' && rec === '' ? 'true' : 'false') + '">Activity log</a>'
    + '<a role="tab" href="reports.html?tab=backups" aria-selected="' + (tab === 'backups' && rec === '' ? 'true' : 'false') + '">Backups &amp; restore</a>'
    + (rec !== '' ? '<a role="tab" href="#" aria-selected="true">Record history</a>' : '') + '</div>';

  if (rec !== '') {
    /* ---------- Record history ---------- */
    const hist = await history_of(rec);
    const [rcoll] = rec.split('/');
    const ids = hist.map(([k]) => k);
    const byId = Object.fromEntries(hist);
    const last = hist.length ? hist[hist.length - 1][1] : null;
    const nowDoc = RESTORABLE.includes(rcoll) ? await db().getReference(rec).getValue() : null;
    const deleted = last !== null && last.action === 'delete';
    const label = last ? (last.label || rec) : rec;
    const snap = (x) => (x.action === 'delete' ? (x.before || {}) : (x.after || {}));
    let va = String(G.a || ''), vb = String(G.b || '');
    if (!byId[va]) { va = ''; for (const [k, x] of hist) if (x.action !== 'delete') { va = k; break; } }
    if (!byId[vb]) { vb = ''; for (const [k, x] of hist.slice().reverse()) if (k !== va && Object.keys(snap(x)).length) { vb = k; break; } }
    const vname = (k) => 'v' + (ids.indexOf(k) + 1) + ' · ' + ucfirst(String((byId[k] || {}).action || ''));
    const can = RESTORABLE.includes(rcoll);
    h += '<a class="back" href="' + e(pq({ tab: 'log' })) + '" style="margin-top:20px">‹ Activity log</a><div class="top" style="margin-top:4px"><div>'
      + '<div class="eb">Record history · ' + e(BACKUP_LABELS[rcoll] || ucfirst(rcoll)) + '</div>'
      + '<h2 class="rp-rech">' + e(label) + ' ' + (deleted || (can && nowDoc === null) ? '<span class="st bad">Deleted</span>' : '') + '</h2>'
      + '<p class="sub">' + hist.length + ' version' + (hist.length === 1 ? '' : 's') + ' on record</p></div></div>';
    if (!hist.length) {
      h += '<div class="card c3" style="margin-top:20px"><p class="empty">No saved versions for this record yet. Changes are saved from now on; older ones can only come back from a backup.</p></div>';
    } else {
      h += '<div class="split"><section class="w2 card c3" aria-label="Timeline"><h2 class="h2" style="margin-bottom:16px">Timeline</h2>';
      hist.slice().reverse().forEach(([k, x]) => {
        const act = String(x.action || '');
        h += '<div class="rp-tl' + (k === va || k === vb ? ' on' : '') + '"><span class="rp-dot ' + (act === 'delete' ? 'bad' : (act === 'create' ? 'mut' : (act === 'restore' ? 'ok' : 'acc'))) + '"></span>'
          + '<div class="bd"><div class="hd"><b>' + e(vname(k)) + '</b><span>' + e(date('M j, g:i A', int(x.at))) + '</span></div>'
          + '<div class="m">' + e(who(String(x.who || ''))) + ((x.ip || '') !== '' ? ' · ' + e(x.ip) : '') + '</div><div class="rp-chg">' + e(change_text(x, 4)) + '</div>'
          + ((x.reason || '') !== '' ? '<div class="m">Reason: <span style="color:var(--amb)">“' + e(x.reason) + '”</span></div>'
            : (['update', 'delete'].includes(act) ? '<div class="m">Reason: <span style="color:var(--amb)">none given</span></div>' : ''))
          + '</div></div>';
      });
      h += '</section><section class="w3 card c3 hl stack" aria-label="Compare versions"><form class="ch" method="get" action="reports.html"><input type="hidden" name="rec" value="' + e(rec) + '">'
        + '<h2 class="h2">Compare</h2><div class="hacts"><label for="ca" class="sr">First version</label><select id="ca" name="a" style="width:auto">';
      hist.forEach(([k, x]) => { if (Object.keys(snap(x)).length) h += '<option value="' + e(k) + '"' + (k === va ? ' selected' : '') + '>' + e(vname(k)) + '</option>'; });
      h += '</select><span class="m">vs</span><label for="cb" class="sr">Second version</label><select id="cb" name="b" style="width:auto">';
      hist.forEach(([k, x]) => { if (Object.keys(snap(x)).length) h += '<option value="' + e(k) + '"' + (k === vb ? ' selected' : '') + '>' + e(vname(k)) + '</option>'; });
      h += '</select><button class="btn gh sm">Compare</button></div></form>';
      const A = va !== '' ? snap(byId[va]) : {}, B = vb !== '' ? snap(byId[vb]) : {};
      const keys = Array.from(new Set([...Object.keys(A), ...Object.keys(B)])).filter((k) => !['qrSecret', 'updatedAt'].includes(k));
      h += '<div class="tw" style="padding:0"><table class="rp-cmp"><thead><tr><th scope="col">Field</th><th scope="col">' + (va !== '' ? e(vname(va)) : '—') + '</th><th scope="col">' + (vb !== '' ? e(vname(vb)) : '—') + '</th></tr></thead><tbody>';
      keys.forEach((k) => {
        const diff = (A[k] ?? null) !== (B[k] ?? null);
        h += '<tr' + (diff ? ' class="df"' : '') + '><td>' + e(k) + '</td><td>' + e(fmt_val(A[k])) + '</td><td>' + e(fmt_val(B[k])) + '</td></tr>';
      });
      h += '</tbody></table></div>';
      if (can) {
        h += '<div class="hacts" style="padding-top:16px;border-top:1px solid var(--line)">';
        Array.from(new Set([va, vb].filter(Boolean))).forEach((k, i) => {
          h += '<form method="post" class="inline rp-rv"><input type="hidden" name="action" value="restore_version"><input type="hidden" name="hid" value="' + e(k) + '">'
            + '<input type="hidden" name="back" value="reports.html?rec=' + e(rec) + '"><button class="btn ' + (i === 0 ? '' : 'gh') + ' xl" type="submit">Restore ' + e(vname(k).split(' · ')[0]) + '</button></form>';
        });
        h += '</div><div class="m">Restoring adds a new version to the timeline. Nothing is overwritten, so the history stays complete.</div>';
      }
      h += '</section></div>';
    }
  } else if (tab === 'backups') {
    /* ---------- Backups & restore ---------- */
    const backs = await backups_all();
    const byId = Object.fromEntries(backs);
    const selB = String(G.b || (backs[0] ? backs[0][0] : ''));
    const cur = byId[selB] || null;
    let diff = null, err = '';
    if (cur) { try { diff = await backup_diff((await backup_load(selB)).data); } catch (er) { err = er.message; } }
    const kindL = { auto: 'Automatic', manual: 'Manual', 'before-restore': 'Saved before a restore' };
    const lastAt = backs.length ? int(backs[0][1].at) : 0;
    const todayT = strtotime(today());
    h += '<div class="top" style="margin-top:20px"><div><h2 class="rp-rech">Backups <em>&amp; restore</em></h2>'
      + '<p class="sub">A full copy is saved every night and kept for ' + backup_keep_days() + ' days. Last one: <b style="color:var(--txt)">' + (lastAt ? e(date('M j, g:i A', lastAt)) : 'never') + '</b></p></div>'
      + '<form method="post" class="hacts"><input type="hidden" name="action" value="backup"><label for="bnote" class="sr">Note</label><input id="bnote" name="note" maxlength="80" placeholder="Note (optional)" style="width:220px">'
      + '<button class="btn xl" type="submit">Back up now</button></form></div>';
    if (lastAt && time() - lastAt > 26 * 3600) {
      h += '<div class="hbox amb" style="margin-top:16px"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/></svg><div><b>No backup in the last day</b><small>The nightly backup runs when an admin has the website open after 2:00 AM. Press Back up now.</small></div></div>';
    }
    h += '<div class="split"><section class="w2 card c3 stack" aria-label="Saved backups" style="gap:10px"><h2 class="h2">Saved backups</h2>';
    if (!backs.length) h += '<p class="empty">No backups yet. Press <b>Back up now</b>.</p>';
    backs.slice(0, 12).forEach(([k, b]) => {
      const on = k === selB, size = int(b.size);
      h += '<a class="rp-bk' + (on ? ' on' : '') + '" href="reports.html?tab=backups&amp;b=' + e(k) + '" aria-current="' + (on ? 'true' : 'false') + '">'
        + '<span><b>' + e(date(int(b.at) >= todayT ? '\\T\\o\\d\\a\\y, g:i A' : 'M j, g:i A', int(b.at))) + '</b>'
        + '<small>' + e(kindL[b.kind] || ucfirst(String(b.kind || ''))) + ' · ' + int(b.records) + ' records · ' + (size >= 1048576 ? (size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(size / 1024)) + ' KB')
        + ((b.note || '') !== '' ? ' · “' + e(b.note) + '”' : '') + '</small></span>' + (on ? '<i>Selected</i>' : '') + '</a>';
    });
    if (cur) {
      h += '<div class="hacts" style="margin-top:6px"><a class="btn gh sm" href="reports.html?tab=backups&amp;b=' + e(selB) + '&amp;dl=' + e(selB) + '">Download JSON</a>'
        + '<a class="btn gh sm" href="reports.html?tab=backups&amp;b=' + e(selB) + '&amp;dl=' + e(selB) + '&amp;fmt=csv">Download CSV (zip)</a></div>'
        + '<p class="m">JSON restores the system. CSV opens in Excel. Keep one copy off this computer.</p>';
    }
    h += '</section>';
    if (cur) {
      h += '<form class="w3 card c3 hl stack rp-restore" method="post" aria-label="Restore" style="gap:18px"><input type="hidden" name="action" value="restore_backup"><input type="hidden" name="bid" value="' + e(selB) + '">'
        + '<div><h2 class="h2">Restore from ' + e(date('M j, g:i A', int(cur.at))) + '</h2><div class="m" style="margin-top:4px">What this backup has that the system doesn\'t have now</div></div>';
      if (err !== '') {
        h += '<div class="hbox bad"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/></svg><div><b>Cannot use this backup</b><small>' + e(err) + '</small></div></div>';
      } else {
        let any = false;
        h += '<div>';
        BACKUP_COLLS.forEach((c) => {
          const d = diff[c], miss = d.missing.length, chg = d.changed.length, ext = d.extra.length, has = miss + chg > 0;
          any = any || has;
          const names = d.missing.slice(0, 3).map((k) => backup_rec_name(c, k, d.old[k] || {}));
          h += '<label class="rp-coll' + (has ? '' : ' none') + '"><input type="checkbox" name="colls[]" value="' + c + '"' + (miss > 0 ? ' checked' : '') + (has ? '' : ' disabled') + '>'
            + '<span><b>' + e(BACKUP_LABELS[c]) + '</b> <span class="m">· ' + (miss ? miss + ' missing now' : 'nothing missing') + (chg ? ' · ' + chg + ' changed since' : '') + (ext ? ' · ' + ext + ' added since' : '') + '</span>'
            + (names.length ? '<small>' + e(names.join(', ')) + (miss > 3 ? ' and ' + (miss - 3) + ' more' : '') + '</small>' : '') + '</span></label>';
        });
        h += '</div><fieldset class="fstep"><legend style="font-size:13px;font-weight:600;padding-bottom:8px">How to restore</legend>'
          + '<label class="rp-mode"><input type="radio" name="mode" value="missing" checked><span><b>Bring back only what\'s missing</b> <small class="acc">Recommended</small><small>Records changed or added since stay as they are.</small></span></label>'
          + '<label class="rp-mode bad"><input type="radio" name="mode" value="replace"><span><b>Make the ticked parts exactly like the backup</b><small>Undoes every change made to them after ' + e(date('M j, g:i A', int(cur.at))) + ', and removes records added since.</small></span></label></fieldset>'
          + '<div class="fld" style="max-width:300px"><label for="cf">Type RESTORE to confirm</label><input id="cf" name="confirm" autocomplete="off" placeholder="RESTORE"></div>'
          + '<div class="hacts" style="padding-top:16px;border-top:1px solid var(--line)"><button class="btn xl" type="submit" id="rbtn" disabled>Restore</button><span class="m">A backup of right now is saved first, so a restore can be undone.</span></div>'
          + (!any ? '<p class="m">This backup has nothing the system is missing.</p>' : '');
      }
      h += '</form>';
    }
    h += '</div>';
  } else {
    /* ---------- Overview + Activity log ---------- */
    const data = await report_data(per);
    const auditRows = data.audit;
    const isToday = per.p === 'day' && per.d === today();
    h += '<section class="card c3 rp-per" aria-label="Period"><div class="seg acc" role="group" aria-label="Report period">';
    [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly'], ['custom', 'Custom range']].forEach(([k, lab]) => {
      h += '<a href="' + e(pq({ p: k === 'day' ? null : k, from: null, to: null })) + '" aria-pressed="' + (per.p === k ? 'true' : 'false') + '">' + lab + '</a>';
    });
    h += '</div>';
    if (per.p === 'custom') {
      h += '<form method="get" class="hacts" action="reports.html">' + (tab === 'log' ? '<input type="hidden" name="tab" value="log">' : '') + '<input type="hidden" name="p" value="custom">'
        + '<label for="pf" class="sr">From</label><input id="pf" type="date" name="from" value="' + e(per.a) + '" style="width:auto;color-scheme:dark"><span class="m">to</span>'
        + '<label for="pt" class="sr">To</label><input id="pt" type="date" name="to" value="' + e(per.b) + '" style="width:auto;color-scheme:dark"><button class="btn gh sm">Show</button></form>';
    } else {
      h += '<div class="hacts"><a class="btn gh rp-arw" href="' + e(pq({ d: report_shift(per, -1) })) + '" aria-label="Previous"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg></a>'
        + '<span class="rp-cur">' + e(per.label) + (isToday ? ' <i>Today</i>' : '') + '</span>'
        + '<a class="btn gh rp-arw" href="' + e(pq({ d: report_shift(per, 1) })) + '" aria-label="Next"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></a>'
        + (!isToday ? '<a class="btn gh sm" href="' + e(pq({ d: null })) + '">Today</a>' : '') + '</div>';
    }
    h += '<span class="m rp-tz">' + e(date('g:i A', per.from)) + ' – ' + e(date('g:i A', per.to)) + ' · ' + e(TZ_NAME) + '</span></section>';

    if (tab === 'overview') {
      const backs = await backups_all();
      const lastB = backs.length ? backs[0][1] : null;
      const checks = await report_checks();
      let worst = 'ok';
      checks.forEach((c) => { if (c[0] === 'bad') worst = 'bad'; else if (c[0] === 'amb' && worst !== 'bad') worst = 'amb'; });
      const review = await reports_review_items(true);
      const bOk = lastB && time() - int(lastB.at) < 26 * 3600;
      const todayT = strtotime(today());
      h += '<div class="health" style="margin-top:20px"><a class="hbox ' + (bOk ? 'ok' : 'amb') + '" href="reports.html?tab=backups">'
        + '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg>'
        + '<div><b>' + (lastB ? 'Backed up ' + e(date(int(lastB.at) >= todayT ? '\\t\\o\\d\\a\\y, g:i A' : 'M j, g:i A', int(lastB.at))) : 'No backup yet') + '</b>'
        + '<small>' + (lastB ? e(ucfirst(String(lastB.kind))) + ' · ' + int(lastB.records) + ' records' : 'Open Backups to make the first one') + '</small></div></a>'
        + '<a class="hbox ' + worst + '" href="#checks"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>'
        + '<div><b>' + (worst === 'ok' ? 'Data checks pass' : 'A data check needs a look') + '</b><small>' + checks.filter((c) => c[0] === 'ok').length + ' of ' + checks.length + ' checks agree</small></div></a>'
        + '<a class="hbox ' + (review.length ? 'amb' : 'ok') + '" href="#review"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/></svg>'
        + '<div><b>' + (review.length ? review.length + (review.length === 1 ? ' event needs' : ' events need') + ' a look' : 'Nothing to review') + '</b>'
        + '<small>' + (review.length ? e(Array.from(new Set(review.map(([, r]) => ACT[r.action] || r.action))).slice(0, 3).join(' · ')) : 'Deletions, voids and lockouts of the last 7 days') + '</small></div></a></div>'
        + '<section aria-label="Sections" style="margin-top:24px"><h2 class="h2" style="margin-bottom:12px">What happened' + (isToday ? ' today' : '') + '</h2><div class="ktiles">';
      Object.values(data.sections).forEach(([t, n, d, href]) => { h += '<a class="ktile" href="' + e(href) + '"><span class="eb">' + e(t) + '</span><b>' + e(n) + '</b><span>' + e(d) + '</span></a>'; });
      h += '</div></section>' + charts_html(data.charts) + '<div class="split eq"><section class="w3 card c3" aria-label="Recent activity"><div class="ch"><div><h2 class="h2">Activity log</h2><div class="m" style="margin-top:4px">Every change, who made it. Cannot be edited.</div></div>'
        + '<a class="btn gh sm" href="' + e(pq({ tab: 'log' })) + '">Open full log · ' + auditRows.length + '</a></div>' + render_audit_rows(auditRows.slice(0, 8), per.p !== 'day') + '</section>'
        + '<section class="w2 card c3 stack warnb" id="review" aria-label="Needs review" style="gap:12px"><h2 class="h2">Needs review</h2>';
      if (!review.length) h += '<p class="empty">Nothing flagged in the last 7 days.</p>';
      review.slice(0, 5).forEach(([aid, r]) => {
        const ref = String(r.ref || '');
        h += '<div class="rp-rv-item"><div class="hd"><b>' + e((ACT[r.action] || r.action) + ': ' + (r.target || '')) + '</b><span>' + e(date(int(r.at) >= todayT ? 'g:i A' : 'M j, g:i A', int(r.at))) + '</span></div>'
          + '<div class="m">by ' + e(who(String(r.who || ''))) + ((r.detail || '') !== '' ? ' · ' + e(r.detail) : '') + ((r.ip || '') !== '' ? ' · ' + e(r.ip) : '') + '</div><div class="hacts">'
          + (ref !== '' && ref.indexOf('backups/') !== 0 ? '<a class="btn sm" href="reports.html?rec=' + e(ref) + '">See what changed</a>'
            : (['member.delete', 'payment.delete'].includes(r.action) ? '<a class="btn gh sm" href="reports.html?tab=backups">Restore from backup</a>' : ''))
          + '<form method="post" class="inline"><input type="hidden" name="action" value="review"><input type="hidden" name="aid" value="' + e(aid) + '"><input type="hidden" name="back" value="' + e(pq()) + '#review"><button class="btn gh sm">Mark as reviewed</button></form></div></div>';
      });
      if (review.length > 5) h += '<p class="m">and ' + (review.length - 5) + ' more in the activity log</p>';
      h += '</section></div><section class="card c3" id="checks" aria-label="Data checks" style="margin-top:24px"><h2 class="h2" style="margin-bottom:8px">Data checks</h2>';
      checks.forEach(([t, title, detail]) => {
        h += '<div class="lrow"><span class="ic2 ' + t + '" style="width:32px;height:32px"><svg viewBox="0 0 24 24" aria-hidden="true">' + (t === 'ok' ? '<path d="M20 6L9 17l-5-5"/>' : '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>') + '</svg></span>'
          + '<b style="white-space:normal">' + e(title) + '</b><span class="rs">' + e(detail) + '</span></div>';
      });
      h += '</section>';
    } else {
      const f = ['chg', 'del', 'sign'].includes(G.f) ? G.f : 'all';
      const a = (r) => String(r.action || '');
      const rows = auditRows.filter(([, r]) => f === 'all' || (f === 'chg' && isChange(a(r))) || (f === 'del' && isDeletion(a(r))) || (f === 'sign' && isSign(a(r))));
      const cnt = { all: auditRows.length, chg: auditRows.filter(([, r]) => isChange(a(r))).length, del: auditRows.filter(([, r]) => isDeletion(a(r))).length, sign: auditRows.filter(([, r]) => isSign(a(r))).length };
      h += '<section class="card c3" aria-label="Activity log" style="margin-top:24px"><div class="ch"><div><h2 class="h2">Activity log</h2><div class="m" style="margin-top:4px">Every change, who made it. Cannot be edited.</div></div>'
        + '<div class="seg" role="navigation" aria-label="Filter">';
      [['all', 'All'], ['chg', 'Changes'], ['del', 'Deletions'], ['sign', 'Sign-ins']].forEach(([k, lab]) => {
        h += '<a href="' + e(pq({ tab: 'log', f: k === 'all' ? null : k })) + '" class="' + (f === k ? 'on' : '') + '">' + lab + ' ' + cnt[k] + '</a>';
      });
      h += '</div></div>' + render_audit_rows(rows.slice(0, 400), per.p !== 'day') + (rows.length > 400 ? '<p class="m">Showing the newest 400. Export CSV for the full list.</p>' : '') + '</section>';
    }
  }
  return { title: 'Reports', active: 'reports', html: h, dl };
}

export async function after(ctx, r) {
  draw_charts();
  await afterDownload(r);
  const f = document.querySelector('.rp-restore');
  if (f) {
    const b = document.getElementById('rbtn'), c = document.getElementById('cf');
    if (b && c) {
      const upd = () => {
        const n = f.querySelectorAll('input[name="colls[]"]:checked').length;
        b.disabled = !(n > 0 && c.value.trim() === 'RESTORE');
        b.textContent = n ? 'Restore ' + n + ' part' + (n === 1 ? '' : 's') : 'Restore';
      };
      f.addEventListener('input', upd); f.addEventListener('change', upd); upd();
    }
  }
  document.querySelectorAll('.rp-rv').forEach((x) => x.addEventListener('submit', (ev) => { if (!confirm('Put this record back the way it was in that version?')) ev.preventDefault(); }));
}

/** Downloads are made after the page is drawn, then the address goes back to the plain page. */
export async function afterDownload(r) {
  if (!r || !r.dl) return;
  download(r.dl.name, r.dl.data, r.dl.type);
  const u = new URL(location.href);
  ['csv', 'dl', 'fmt'].forEach((k) => u.searchParams.delete(k));
  history.replaceState(null, '', u.pathname.split('/').pop() + (u.search || ''));
}
