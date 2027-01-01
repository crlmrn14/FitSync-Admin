// Reports: period summaries, data checks, backups and restore (port of includes/reports.php).
// Backups are saved in Firestore (there is no server folder any more):
//   backups/{id}          at, kind (auto | manual | before-restore), by, note, file, size, sha, records, counts, parts
//   backupParts/{id}_{n}  b (backup id), i (part number), data (a slice of the JSON)

import { db, fetchPath } from '../../fs.js';
import { cfg } from '../../config.js';
import {
  time, date, strtotime, today, addDays, addMonths, valid_date, clean_text, peso, sha256hex, int, isObj,
  mb_substr,
} from '../../util.js';
import { audit_between, record_flat, track, audit } from './audit.js';
import { members } from '../members.js';
import { payments_all, is_test_payment } from '../billing/payments.js';
import { chart_data } from './charts.js';
import { walkins_all } from '../walkins/sessions.js';
import { equipment_all } from '../equipment.js';
import { occupancy_sync } from '../attendance/occupancy.js';
import { actor, sset } from '../../app/session.js';

export const BACKUP_COLLS = ['users', 'payments', 'checkins', 'rates', 'equipment', 'walkins', 'walkqr', 'notices', 'announcements', 'requests', 'settings'];
export const BACKUP_LABELS = { users: 'Members', payments: 'Payments', checkins: 'Check-ins', rates: 'Rates', equipment: 'Equipment', walkins: 'Walk-ins',
  walkqr: 'Walk-in QR codes', notices: 'Notices', announcements: 'Announcements', requests: 'App payment requests', settings: 'Settings' };
export const RESTORABLE = ['users', 'payments', 'rates', 'equipment', 'settings'];
const PART = 250000;

/* ---------- period ---------- */
export function report_period(q) {
  const p = ['day', 'week', 'month', 'custom'].includes(q.p) ? q.p : 'day';
  let d = valid_date(q.d || '') ? q.d : today();
  let from, to, label;
  const ymd = (t) => date('Y-m-d', t);
  if (p === 'week') {
    const t = strtotime(d), w = int(date('N', t));
    const mon = addDays(d, 1 - w);
    from = strtotime(mon); to = strtotime(addDays(mon, 6) + ' 23:59:59');
    label = 'Week of ' + date('M j', from) + ' – ' + date('M j, Y', to);
  } else if (p === 'month') {
    const first = d.slice(0, 8) + '01';
    from = strtotime(first);
    const last = addDays(addMonths(first, 1), -1);
    to = strtotime(last + ' 23:59:59');
    label = date('F Y', from);
  } else if (p === 'custom') {
    let a = valid_date(q.from || '') ? q.from : d;
    let b = valid_date(q.to || '') ? q.to : a;
    if (b < a) [a, b] = [b, a];
    if (strtotime(b) - strtotime(a) > 366 * 86400) b = addDays(a, 366);
    from = strtotime(a + ' 00:00:00'); to = strtotime(b + ' 23:59:59');
    label = date('M j, Y', from) + ' – ' + date('M j, Y', to);
    d = a;
  } else {
    from = strtotime(d + ' 00:00:00'); to = strtotime(d + ' 23:59:59');
    label = date('l, F j, Y', from);
  }
  return { from, to, label, p, d, a: ymd(from), b: ymd(to) };
}
export function report_shift(per, dir) {
  if (per.p === 'month') return addMonths(date('Y-m-01', per.from), dir > 0 ? 1 : -1);
  const step = { day: 1, week: 7, custom: 1 }[per.p];
  return addDays(per.d, dir > 0 ? step : -step);
}

export async function rows_between(coll, field, from, to) {
  try { return Object.fromEntries(Object.entries(await db().queryRange(coll, field, from, to)).filter(([, r]) => isObj(r))); } catch (er) { console.warn('[FitSync] range read ' + coll, er.message); }
  const all = await fetchPath(coll);
  return Object.fromEntries(Object.entries(all).filter(([, r]) => isObj(r) && int(r[field]) >= from && int(r[field]) <= to));
}

export async function report_data(per) {
  const { from, to } = per;
  const auditRows = await audit_between(from, to);
  const count = (acts) => auditRows.filter(([, r]) => acts.includes(String(r.action || ''))).length;
  const mem = Object.values(await members());
  let newM = 0;
  mem.forEach((m) => { const c = m.created !== '' ? strtotime(m.created) : 0; if (c >= from && c <= to) newM++; });
  const pays = Object.values(await payments_all()).filter((p) => p.at >= from && p.at <= to);
  const paid = pays.filter((p) => p.status === 'paid' && !is_test_payment(p));
  const checkins = Object.values(await rows_between('checkins', 'in', from, to));
  const walk = Object.values(await walkins_all()).filter((w) => int(w.created) >= from && int(w.created) <= to);
  const notices = Object.values(await rows_between('notices', 'at', from, to));
  const ann = Object.values(await rows_between('announcements', 'createdAt', from * 1000, to * 1000 + 999));
  let inbox = 0;
  notices.forEach((n) => { inbox += int(n.count || 0); });
  ann.forEach((a) => { inbox += int(a.delivered || 0); });
  let eqDown = 0;
  Object.values(await equipment_all()).forEach((x) => { if (x.status !== 'available') eqDown++; });
  const sections = {
    members: ['Members', String(mem.length), newM + ' new · ' + count(['member.extend']) + ' extended · ' + count(['member.delete']) + ' deleted', 'members.html'],
    payments: ['Payments', peso(paid.reduce((s, p) => s + p.amount, 0)), paid.length + ' paid · ' + count(['payment.void']) + ' voided · ' + count(['payment.delete']) + ' deleted', 'payments.html'],
    checkins: ['Check-ins', String(checkins.filter((c) => !c.walk).length),
      checkins.filter((c) => int(c.out) > 0).length + ' out · ' + checkins.filter((c) => (c.via || '') === 'face').length + ' by face · ' + count(['checkin.denied']) + ' denied', 'checkins.html'],
    walkins: ['Walk-ins', String(walk.length), 'sessions · ' + count(['walkin.timeup']) + ' time-up', 'walkins.html'],
    equipment: ['Equipment', String(count(['equipment.status'])), 'status changes · ' + eqDown + ' out of action now', 'equipment.html'],
    notices: ['Notices', String(notices.length + ann.length), 'sent · ' + inbox + ' inbox', 'notices.html'],
    staff: ['Owner and front desk sign-ins', String(count(['login'])), count(['login.failed', 'login.2fa_failed']) + ' failed · ' + count(['login.locked']) + ' locked', 'reports.html?tab=log&f=sign'],
  };
  const changes = await history_between(from, to);
  return { per, sections, audit: auditRows, changes, charts: chart_data(per, paid, checkins) };
}

export async function history_between(from, to) {
  return Object.entries(await rows_between('history', 'at', from, to)).sort((a, b) => int(b[1].at) - int(a[1].at));
}
export async function history_of(ref) {
  const rows = Object.entries(await db().queryEqual('history', 'ref', ref)).filter(([, r]) => isObj(r));
  rows.sort((a, b) => (int(a[1].at) - int(b[1].at)) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return rows;
}

export function fmt_val(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  const s = String(v);
  return Array.from(s).length > 40 ? mb_substr(s, 0, 38) + '…' : s;
}
export function change_text(h, max = 3) {
  const act = String(h.action || '');
  const b = isObj(h.before) ? h.before : {}, a = isObj(h.after) ? h.after : {};
  if (act === 'create') return 'created';
  if (act === 'delete') return 'removed';
  const skip = ['updatedAt', 'updatedBy', 'void_at', 'void_by'];
  const parts = [];
  for (const k of (Array.isArray(h.changed) ? h.changed : [])) {
    if (skip.includes(k)) continue;
    parts.push(k + ' ' + fmt_val(b[k]) + ' → ' + fmt_val(a[k]));
    if (parts.length >= max) break;
  }
  return parts.length ? parts.join(' · ') : (act === 'restore' ? 'restored' : 'updated');
}

/* ---------- data checks ---------- */
export async function fetch_recent_audit(n) {
  return Object.values((await db().getReference('audit').orderByKey().limitToLast(n).getValue()) || {}).filter(isObj);
}
export async function report_checks() {
  const out = [];
  const mem = await members();
  const recent = (await db().getReference('checkins').orderByKey().limitToLast(400).getValue()) || {};
  const open = {};
  Object.values(recent).forEach((c) => { if (isObj(c) && int(c.out) === 0 && !c.walk) open[String(c.mid || '')] = true; });
  const bad = Object.keys(mem).filter((id) => !!mem[id].inside !== !!open[id]);
  out.push(bad.length ? ['amb', bad.length + ' member(s) marked inside without an open check-in (or the reverse)', bad.slice(0, 5).join(', ')] : ['ok', 'Who is inside matches the check-in log', '']);
  const nos = {};
  Object.values(await payments_all()).forEach((p) => { const x = p.no.match(/^PAY-(\d+)$/); if (x) nos[int(x[1])] = true; });
  const gaps = [];
  const ks = Object.keys(nos).map(Number);
  if (ks.length) { const mx = Math.max(...ks); for (let i = 1; i <= mx; i++) if (!nos[i]) gaps.push('PAY-' + String(i).padStart(6, '0')); }
  if (gaps.length) {
    const deleted = {};
    (await fetch_recent_audit(2000)).filter((r) => r.action === 'payment.delete').forEach((r) => { deleted[String(r.target || '')] = true; });
    const unexplained = gaps.filter((g) => !deleted[g]);
    out.push(unexplained.length ? ['bad', unexplained.length + ' payment number(s) missing with no deletion on record', unexplained.slice(0, 6).join(', ')]
      : ['ok', 'Payment numbers are complete', gaps.length + ' gap(s), each one a recorded deletion']);
  } else out.push(['ok', 'Payment numbers are complete', '']);
  const orph = {};
  Object.values(recent).forEach((c) => {
    const mid = String(c.mid || '');
    if (isObj(c) && !c.walk && mid.indexOf('WALK') !== 0 && mid !== '' && !mem[mid]) orph[mid] = true;
  });
  const o = Object.keys(orph);
  out.push(o.length ? ['amb', o.length + ' check-in(s) belong to a member who no longer exists', o.slice(0, 5).join(', ')] : ['ok', 'Every check-in belongs to a member', '']);
  return out;
}

/** Short tamper-evident code of a report: the same data always gives the same code. */
export async function report_fingerprint(data) {
  const core = {
    per: [data.per.from, data.per.to], sections: data.sections,
    audit: data.audit.filter(([, r]) => !/^(report\.|backup\.download)/.test(String(r.action || ''))).map(([, r]) => [int(r.at), String(r.who || ''), String(r.action || ''), String(r.target || '')]),
    changes: data.changes.map(([, h]) => [int(h.at), String(h.ref || ''), Array.isArray(h.changed) ? h.changed : []]),
  };
  const h = (await sha256hex(JSON.stringify(core))).slice(0, 12).toUpperCase();
  return h.match(/.{4}/g).join('-');
}

/* ---------- backups ---------- */
export function backup_keep_days() { const v = cfg('backup_keep_days'); return typeof v === 'number' ? Math.max(1, v) : 30; }
export async function backups_all() {
  return Object.entries(await fetchPath('backups')).filter(([, r]) => isObj(r)).sort((a, b) => int(b[1].at) - int(a[1].at));
}
/** A nightly backup is due after 2:00 AM when none was made since then. */
export async function backup_due() {
  const twoAm = strtotime(today() + ' 02:00:00');
  if (time() < twoAm) return false;
  const last = (await backups_all()).find(([, b]) => b.kind === 'auto');
  return !last || int(last[1].at) < twoAm;
}

export async function backup_create(kind, note = '') {
  const data = { format: 'fitsync-backup-1', at: time(), kind, collections: {} };
  const counts = {};
  for (const c of BACKUP_COLLS) {
    db().forget(c);
    const rows = await fetchPath(c);
    data.collections[c] = rows;
    counts[c] = Object.keys(rows).length;
  }
  const json = JSON.stringify(data);
  const sha = await sha256hex(json);
  const file = 'fitsync-' + date('Ymd-His') + '-' + kind + '-' + sha.slice(0, 6) + '.json';
  const id = db().newId();
  const parts = Math.max(1, Math.ceil(json.length / PART));
  for (let i = 0; i < parts; i++) {
    await db().getReference('backupParts/' + id + '_' + String(i).padStart(4, '0')).set({ b: id, i, data: json.slice(i * PART, (i + 1) * PART) });
  }
  const records = Object.values(counts).reduce((s, n) => s + n, 0);
  await db().getReference('backups/' + id).set({ at: time(), kind, by: actor(), note: clean_text(note, 80), file, size: new Blob([json]).size, sha, records, counts, parts });
  await audit('backup.create', kind, records + ' records', 'backups/' + id);
  return id;
}

export async function backup_load(id) {
  if (!/^[A-Za-z0-9_\-]{1,60}$/.test(id)) throw new Error('Backup not found.');
  const meta = await db().getReference('backups/' + id).getValue();
  if (!isObj(meta)) throw new Error('Backup not found.');
  const rows = Object.values(await db().queryEqual('backupParts', 'b', id)).sort((a, b) => int(a.i) - int(b.i));
  if (!rows.length && !meta.parts) throw new Error('This backup was made by the old PHP version, so its file is still on that computer (backups folder), not in Firestore.');
  if (rows.length !== int(meta.parts || 1)) throw new Error('Parts of this backup are missing (' + rows.length + ' of ' + int(meta.parts || 1) + ').');
  const json = rows.map((r) => String(r.data || '')).join('');
  if ((await sha256hex(json)) !== String(meta.sha || '')) throw new Error('The backup was changed after it was made. It will not be used.');
  const data = JSON.parse(json);
  if (!isObj(data) || data.format !== 'fitsync-backup-1') throw new Error('The backup is not readable.');
  return { meta, data, json };
}

export async function backup_delete(id) {
  const parts = await db().queryEqual('backupParts', 'b', id);
  for (const k of Object.keys(parts)) await db().getReference('backupParts/' + k).remove();
  await db().getReference('backups/' + id).remove();
}
export async function backup_prune() {
  const limit = time() - backup_keep_days() * 86400;
  let n = 0;
  for (const [id, b] of await backups_all()) {
    if (int(b.at) >= limit) continue;
    await backup_delete(id);
    n++;
  }
  return n;
}

function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (isObj(v)) { const o = {}; Object.keys(v).sort().forEach((k) => { o[k] = canon(v[k]); }); return o; }
  return v;
}
export async function backup_diff(data) {
  const out = {};
  for (const c of BACKUP_COLLS) {
    const old = isObj(data.collections[c]) ? data.collections[c] : {};
    db().forget(c);
    const now = await fetchPath(c);
    const missing = Object.keys(old).filter((k) => !(k in now));
    const changed = Object.keys(old).filter((k) => k in now && JSON.stringify(canon(old[k])) !== JSON.stringify(canon(now[k])));
    const extra = Object.keys(now).filter((k) => !(k in old));
    out[c] = { missing, changed, extra, old };
  }
  return out;
}
export function backup_rec_name(coll, key, r) {
  if (coll === 'users') return ((r.firstName || '') + ' ' + (r.lastName || '')).trim() + ' (' + (r.memberId || key) + ')';
  if (coll === 'payments') return String(r.no || key) + ' · ' + String(r.item || '');
  if (['rates', 'equipment'].includes(coll)) return String(r.name || key);
  return key;
}
export async function backup_restore(id, colls, mode) {
  const b = await backup_load(id);
  colls = colls.filter((c) => BACKUP_COLLS.includes(c));
  if (!colls.length) throw new Error('Choose what to restore.');
  const safety = await backup_create('before-restore', 'before restoring ' + date('M j, g:i A', int(b.meta.at)));
  const diff = await backup_diff(b.data);
  let restored = 0, removed = 0;
  for (const c of colls) {
    const old = diff[c].old;
    const keys = mode === 'replace' ? [...diff[c].missing, ...diff[c].changed] : diff[c].missing;
    for (const k of keys) {
      if (!isObj(old[k])) continue;
      await db().getReference(c + '/' + k).set(old[k]);
      restored++;
    }
    if (mode === 'replace') for (const k of diff[c].extra) { await db().getReference(c + '/' + k).remove(); removed++; }
  }
  if (colls.includes('users') || colls.includes('checkins')) { try { await occupancy_sync(); } catch (er) { /* app number only */ } }
  sset('attn', null);
  await audit('backup.restore', date('M j, g:i A', int(b.meta.at)), mode + ' · ' + colls.join(', ') + ' · ' + restored + ' restored, ' + removed + ' removed', 'backups/' + id);
  return [restored, removed, safety];
}

export async function restore_version(hid) {
  if (!/^[A-Za-z0-9_\-]{1,60}$/.test(hid)) throw new Error('Version not found.');
  const h = await db().getReference('history/' + hid).getValue();
  if (!isObj(h)) throw new Error('Version not found.');
  const coll = String(h.coll || ''), rid = String(h.rid || '');
  if (!RESTORABLE.includes(coll) || !/^[A-Za-z0-9_\-]{1,128}$/.test(rid)) throw new Error('This kind of record cannot be restored from here.');
  const snap = Object.assign({}, h.action === 'delete' ? (h.before || {}) : (h.after || {}));
  if (!Object.keys(snap).length) throw new Error('That version is empty (the record did not exist then).');
  if (coll === 'equipment' && typeof snap.muscles === 'string') snap.muscles = snap.muscles.split(',').map((x) => x.trim()).filter(Boolean);
  const label = String(h.label || coll + ' ' + rid);
  const ref = db().getReference(coll + '/' + rid);
  const exists = isObj(await ref.getValue());
  await track(coll + '/' + rid, label, () => (exists ? ref.update(snap) : ref.set(snap)), 'Restored the version of ' + date('M j, g:i A', int(h.at)), 'restore');
  if (coll === 'equipment') await equipment_all(true);
  if (coll === 'users') { try { await occupancy_sync(); } catch (er) { /* app number only */ } }
  await audit('record.restore', label, 'version of ' + date('M j, g:i A', int(h.at)));
  return label;
}

/* ---------- CSV / downloads ---------- */
export function csv_rows(rows) {
  const cols = [];
  Object.values(rows).forEach((r) => { if (isObj(r)) Object.keys(record_flat(r)).forEach((k) => { if (!cols.includes(k)) cols.push(k); }); });
  const out = [['id', ...cols]];
  Object.keys(rows).forEach((id) => {
    const r = rows[id];
    if (!isObj(r)) return;
    const f = record_flat(r);
    out.push([id, ...cols.map((c) => (c in f ? (typeof f[c] === 'boolean' ? (f[c] ? 'true' : 'false') : String(f[c] ?? '')) : ''))]);
  });
  return out;
}
export function csv_text(lines) {
  return '﻿' + lines.map((l) => l.map((v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\r\n') + '\r\n';
}
export function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

/** A plain .zip (no compression) of several text files. */
export function zip(files) {
  const enc = new TextEncoder();
  const crcT = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const chunks = [], central = [];
  let off = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  files.forEach(({ name, text }) => {
    const nb = enc.encode(name), data = enc.encode(text), c = crc(data);
    const head = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(data.length), ...u32(data.length), ...u16(nb.length), ...u16(0)]);
    chunks.push(head, nb, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(data.length), ...u32(data.length),
      ...u16(nb.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), nb);
    off += head.length + nb.length + data.length;
  });
  const cSize = central.reduce((s, x) => s + x.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cSize), ...u32(off), ...u16(0)]);
  return new Blob([...chunks, ...central, end], { type: 'application/zip' });
}
