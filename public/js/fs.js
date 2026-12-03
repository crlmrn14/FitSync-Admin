// FitSync Admin - Cloud Firestore client for the browser (Firestore REST API, signed in as the staff member).
// Same small API the PHP site used, so the pages read the same way:
//   await db().getReference('users/abc').getValue();   .set(v)  .update({...})  .push(v)  .remove()
//   await db().getReference('checkins').orderByKey().limitToLast(300).getValue()
// Paths map onto Firestore exactly like before:
//   members                 -> collection
//   members/FS-2026-501     -> document
//   members/FS-2026-501/exp -> one field inside that document
//   notifications/{uid}     -> the sub-collection notifications/{uid}/items
// Every request carries the signed-in staff member's Firebase ID token, so firestore.rules decide what is allowed.

import { CONFIG } from './config.js';
import { idToken, forceRefresh } from './auth.js';

const FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export class FsDatabase {
  constructor() {
    const ep = (CONFIG.firestoreEndpoint || 'https://firestore.googleapis.com').replace(/\/+$/, '');
    this.root = ep + '/v1/projects/' + encodeURIComponent(CONFIG.projectId) + '/databases/' + (CONFIG.firestoreDatabase || '(default)') + '/documents';
    this.resName = 'projects/' + CONFIG.projectId + '/databases/' + (CONFIG.firestoreDatabase || '(default)') + '/documents';
    this.memo = new Map();          // collection reads within one page load (cleared when that collection is written)
    this.lastId = 0;
  }

  getReference(path = '') { return new FsRef(this, String(path).replace(/^\/+|\/+$/g, '')); }

  /* ---------- REST call ---------- */
  async call(method, url, body = null, okCodes = [], retried = false) {
    // the same read asked twice at the same moment (two parts of a page) goes over the network once
    const share = !retried && (method === 'GET' || /:runQuery$/.test(url));
    const k = share ? method + ' ' + url + ' ' + (body ? JSON.stringify(body) : '') + ' ' + okCodes.join(',') : '';
    if (share) {
      if (!this.inflight) this.inflight = new Map();
      if (this.inflight.has(k)) return structuredClone(await this.inflight.get(k));
      const p = this.call0(method, url, body, okCodes, retried);
      this.inflight.set(k, p);
      try { return structuredClone(await p); } finally { this.inflight.delete(k); }
    }
    return this.call0(method, url, body, okCodes, retried);
  }

  async call0(method, url, body = null, okCodes = [], retried = false) {
    const tok = await idToken();
    const opt = { method, headers: { 'Authorization': 'Bearer ' + tok, 'Accept': 'application/json' } };
    if (body !== null) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    let res;
    try {
      res = await fetch(url, opt);
    } catch (e) {
      throw new Error('Could not reach Firebase. Check the internet connection.');
    }
    if ((res.status === 401) && !retried) {
      await forceRefresh();
      return this.call(method, url, body, okCodes, true);
    }
    let data = null;
    const text = await res.text();
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (okCodes.includes(res.status)) return null;
    if (res.status < 200 || res.status >= 300) {
      let err = null;
      if (data && data.error) err = data.error;
      else if (Array.isArray(data) && data[0] && data[0].error) err = data[0].error;
      const msg = err && err.message ? err.message : 'HTTP ' + res.status + ': ' + String(text).slice(0, 300);
      const status = err ? String(err.status || '') : '';
      let hint = '';
      if (status === 'PERMISSION_DENIED' || res.status === 403) hint = ' (Firestore refused this. Publish the latest firestore.rules, and check that this login is listed as staff.)';
      else if (status === 'FAILED_PRECONDITION' || /index/i.test(msg)) hint = ' (This query needs an index. Open the link in the message to create it.)';
      const e = new Error('Firestore error: ' + msg + hint);
      e.status = res.status; e.fsStatus = status;
      throw e;
    }
    return data;
  }

  /* ---------- paths ---------- */
  static enc(path) { return path.split('/').map(encodeURIComponent).join('/'); }
  static fieldPath(segs) {
    return segs.map((s) => FIELD_RE.test(s) ? s : '`' + s.replace(/\\/g, '\\\\').replace(/`/g, '\\`') + '`').join('.');
  }

  resolve(path) {
    let s = path === '' ? [] : path.split('/');
    if (!s.length) throw new Error('A Firestore path is required.');
    for (const x of s) {
      if (x === '' || x === '.' || x === '..' || (x.length > 4 && x.startsWith('__') && x.endsWith('__'))) throw new Error('Invalid Firestore path: ' + path);
    }
    if (s[0] === 'notifications' && s.length === 2) s = [...s, 'items'];
    const n = s.length;
    if (s[0] === 'notifications') {
      if (n % 2 === 1) return { kind: 'collection', coll: s.join('/'), doc: '', field: null };
      return { kind: 'doc', coll: s.slice(0, n - 1).join('/'), doc: s.join('/'), field: null };
    }
    if (n === 1) return { kind: 'collection', coll: s[0], doc: '', field: null };
    const doc = s[0] + '/' + s[1];
    if (n === 2) return { kind: 'doc', coll: s[0], doc, field: null };
    return { kind: 'field', coll: s[0], doc, field: s.slice(2) };
  }

  /* ---------- value conversion ---------- */
  static encValue(v) {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: v.length ? { values: v.map(FsDatabase.encValue) } : {} };
    if (typeof v === 'object') return { mapValue: { fields: FsDatabase.encFields(v) } };
    return { stringValue: String(v) };
  }
  static encFields(o) {
    const out = {};
    Object.keys(o || {}).forEach((k) => { if (o[k] !== undefined) out[k] = FsDatabase.encValue(o[k]); });
    return out;
  }
  static decValue(v) {
    if (!v || typeof v !== 'object') return null;
    if ('stringValue' in v) return String(v.stringValue);
    if ('integerValue' in v) return parseInt(v.integerValue, 10);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('booleanValue' in v) return !!v.booleanValue;
    if ('nullValue' in v) return null;
    if ('timestampValue' in v) return String(v.timestampValue);
    if ('mapValue' in v) return FsDatabase.decFields((v.mapValue && v.mapValue.fields) || {});
    if ('arrayValue' in v) { const a = (v.arrayValue && v.arrayValue.values) || []; return (Array.isArray(a) ? a : Object.values(a)).map(FsDatabase.decValue); }
    if ('referenceValue' in v) return String(v.referenceValue);
    if ('geoPointValue' in v) return v.geoPointValue;
    return null;
  }
  static decFields(f) {
    const o = {};
    Object.keys(f || {}).forEach((k) => { o[k] = FsDatabase.decValue(f[k]); });
    return o;
  }
  static lastSegment(name) { const p = name.lastIndexOf('/'); return p < 0 ? name : name.slice(p + 1); }

  /** Time-sortable document ID (fixed width, so the text order = creation order). */
  newId() {
    let t = Math.floor((performance.timeOrigin + performance.now()) * 1000);
    if (t <= this.lastId) t = this.lastId + 1;
    this.lastId = t;
    const r = new Uint8Array(4); crypto.getRandomValues(r);
    return t.toString(16).padStart(16, '0') + Array.from(r, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  forget(coll) {
    for (const k of Array.from(this.memo.keys())) if (k === coll || k.startsWith(coll + '/')) this.memo.delete(k);
  }

  /* ---------- reads ---------- */
  async listCollection(coll) {
    if (this.memo.has(coll)) return structuredClone(this.memo.get(coll));
    const out = {};
    let token = '';
    do {
      const url = this.root + '/' + FsDatabase.enc(coll) + '?pageSize=300' + (token ? '&pageToken=' + encodeURIComponent(token) : '');
      const res = await this.call('GET', url, null, [404]);
      ((res && res.documents) || []).forEach((d) => { out[FsDatabase.lastSegment(d.name)] = FsDatabase.decFields(d.fields || {}); });
      token = (res && res.nextPageToken) || '';
    } while (token);
    this.memo.set(coll, out);
    return structuredClone(out);
  }

  /** Only the newest n documents (keys are time-sortable), instead of downloading the whole collection. */
  async listLatest(coll, n) {
    const key = coll + '/__last' + n;
    if (this.memo.has(key)) return structuredClone(this.memo.get(key));
    let res;
    try {
      res = await this.call('POST', this.root + ':runQuery', { structuredQuery: {
        from: [{ collectionId: coll }], orderBy: [{ field: { fieldPath: '__name__' }, direction: 'DESCENDING' }], limit: n } });
    } catch (e) {
      // Index missing or still building: read the whole collection instead; get() keeps only the newest n.
      if (e && (e.fsStatus === 'FAILED_PRECONDITION' || /index/i.test(e.message || ''))) return this.listCollection(coll);
      throw e;
    }
    const out = {};
    (Array.isArray(res) ? res : []).forEach((row) => {
      if (row && row.document && row.document.name) out[FsDatabase.lastSegment(row.document.name)] = FsDatabase.decFields(row.document.fields || {});
    });
    this.memo.set(key, out);
    return structuredClone(out);
  }

  /** A whole collection, but only the listed fields (for example member profiles without their photos). */
  async listMasked(coll, fieldList) {
    const key = coll + '/__mask:' + fieldList.join(',');
    if (this.memo.has(key)) return structuredClone(this.memo.get(key));
    const mask = fieldList.map((f) => '&mask.fieldPaths=' + encodeURIComponent(FsDatabase.fieldPath([f]))).join('');
    const out = {};
    let token = '';
    do {
      const url = this.root + '/' + FsDatabase.enc(coll) + '?pageSize=300' + mask + (token ? '&pageToken=' + encodeURIComponent(token) : '');
      const res = await this.call('GET', url, null, [404]);
      ((res && res.documents) || []).forEach((d) => { out[FsDatabase.lastSegment(d.name)] = FsDatabase.decFields(d.fields || {}); });
      token = (res && res.nextPageToken) || '';
    } while (token);
    this.memo.set(key, out);
    return structuredClone(out);
  }

  async getDoc(doc) {
    const res = await this.call('GET', this.root + '/' + FsDatabase.enc(doc), null, [404]);
    return res ? FsDatabase.decFields(res.fields || {}) : null;
  }

  async get(path, limitLast = null) {
    const r = this.resolve(path);
    if (r.kind === 'collection') {
      const all = limitLast !== null && r.coll.indexOf('/') < 0 ? await this.listLatest(r.coll, limitLast) : await this.listCollection(r.coll);
      let ks = Object.keys(all).sort();
      if (limitLast !== null) ks = ks.slice(-limitLast);
      if (!ks.length) return null;
      const o = {};
      ks.forEach((k) => { o[k] = all[k]; });
      return o;
    }
    const d = await this.getDoc(r.doc);
    if (d === null || r.kind === 'doc') return d;
    let cur = d;
    for (const seg of r.field) {
      if (cur === null || typeof cur !== 'object' || !(seg in cur)) return null;
      cur = cur[seg];
    }
    return cur;
  }

  /* ---------- writes ---------- */
  async patch(doc, fields, maskPaths) {
    let url = this.root + '/' + FsDatabase.enc(doc);
    if (maskPaths) {
      const q = maskPaths.map((p) => 'updateMask.fieldPaths=' + encodeURIComponent(p));
      if (q.length) url += '?' + q.join('&');
    }
    await this.call('PATCH', url, { fields });
    this.forget(doc.split('/').slice(0, -1).join('/'));
  }

  async set(path, value) {
    const r = this.resolve(path);
    if (value === null || value === undefined) return this.remove(path);
    if (r.kind === 'collection') throw new Error('Cannot overwrite a whole collection: ' + path);
    if (r.kind === 'doc') {
      if (typeof value !== 'object' || Array.isArray(value)) throw new Error('A document must be set to an object: ' + path);
      return this.patch(r.doc, FsDatabase.encFields(value), null);
    }
    const segs = r.field;
    let node = FsDatabase.encValue(value);
    for (let i = segs.length - 1; i >= 1; i--) node = { mapValue: { fields: { [segs[i]]: node } } };
    return this.patch(r.doc, { [segs[0]]: node }, [FsDatabase.fieldPath(segs)]);
  }

  async update(path, values) {
    const r = this.resolve(path);
    if (r.kind !== 'doc') throw new Error('update() needs a document path: ' + path);
    const ks = Object.keys(values || {});
    if (!ks.length) return;
    return this.patch(r.doc, FsDatabase.encFields(values), ks.map((k) => FsDatabase.fieldPath([k])));
  }

  async push(path, value) {
    const r = this.resolve(path);
    if (r.kind !== 'collection') throw new Error('push() needs a collection path: ' + path);
    if (value === null || typeof value !== 'object') value = { value };
    const id = this.newId();
    await this.call('POST', this.root + '/' + FsDatabase.enc(r.coll) + '?documentId=' + encodeURIComponent(id), { fields: FsDatabase.encFields(value) });
    this.forget(r.coll);
    return r.coll + '/' + id;
  }

  async remove(path) {
    const r = this.resolve(path);
    if (r.kind === 'doc') {
      await this.call('DELETE', this.root + '/' + FsDatabase.enc(r.doc), null, [404]);
      this.forget(r.coll);
    } else if (r.kind === 'collection') {
      this.forget(r.coll);
      const all = await this.listCollection(r.coll);
      for (const id of Object.keys(all)) await this.call('DELETE', this.root + '/' + FsDatabase.enc(r.coll + '/' + id), null, [404]);
      this.forget(r.coll);
    } else {
      await this.patch(r.doc, {}, [FsDatabase.fieldPath(r.field)]);   // mask without a value = delete that field
    }
  }

  /** Creates a document only if it does not exist yet. False when it already existed. */
  async createDoc(path, value) {
    const r = this.resolve(path);
    if (r.kind !== 'doc') throw new Error('createDoc() needs a document path: ' + path);
    const id = FsDatabase.lastSegment(r.doc);
    const res = await this.call('POST', this.root + '/' + FsDatabase.enc(r.coll) + '?documentId=' + encodeURIComponent(id), { fields: FsDatabase.encFields(value) }, [409]);
    this.forget(r.coll);
    return res !== null;
  }

  /* ---------- queries ---------- */
  async runWhere(coll, where) {
    const res = await this.call('POST', this.root + ':runQuery', { structuredQuery: { from: [{ collectionId: coll }], where } });
    const out = {};
    (Array.isArray(res) ? res : []).forEach((row) => {
      if (row && row.document && row.document.name) out[FsDatabase.lastSegment(row.document.name)] = FsDatabase.decFields(row.document.fields || {});
    });
    return out;
  }
  /** Like runWhere, but each row also carries the document's updateTime (for a write that must not overwrite a newer change). */
  async runWhereMeta(coll, where) {
    const res = await this.call('POST', this.root + ':runQuery', { structuredQuery: { from: [{ collectionId: coll }], where } });
    const out = {};
    (Array.isArray(res) ? res : []).forEach((row) => {
      if (row && row.document && row.document.name) out[FsDatabase.lastSegment(row.document.name)] = { f: FsDatabase.decFields(row.document.fields || {}), ut: row.document.updateTime || null };
    });
    return out;
  }
  /**
   * Several writes in one request, all or nothing. Each: { path, fields, mask?, updateTime?, mustExist? }.
   * With updateTime the write is refused if the document changed since it was read (error.fsStatus FAILED_PRECONDITION).
   */
  async commit(list) {
    const writes = list.map((w) => {
      const r = this.resolve(w.path);
      const one = { update: { name: this.resName + '/' + r.doc, fields: FsDatabase.encFields(w.fields) } };
      if (w.mask) one.updateMask = { fieldPaths: w.mask.map((k) => FsDatabase.fieldPath([String(k)])) };
      if (w.updateTime) one.currentDocument = { updateTime: w.updateTime };
      else if (w.mustExist === false) one.currentDocument = { exists: false };
      this.forget(r.coll);
      return one;
    });
    await this.call('POST', this.root + ':commit', { writes });
  }
  queryEqual(coll, field, value) {
    return this.runWhere(coll, { fieldFilter: { field: { fieldPath: FsDatabase.fieldPath([field]) }, op: 'EQUAL', value: FsDatabase.encValue(value) } });
  }
  queryRange(coll, field, lo, hi) {
    const path = { fieldPath: FsDatabase.fieldPath([field]) };
    return this.runWhere(coll, { compositeFilter: { op: 'AND', filters: [
      { fieldFilter: { field: path, op: 'GREATER_THAN_OR_EQUAL', value: FsDatabase.encValue(lo) } },
      { fieldFilter: { field: path, op: 'LESS_THAN_OR_EQUAL', value: FsDatabase.encValue(hi) } },
    ] } });
  }
  async queryIn(coll, field, values) {
    const v = Array.from(new Set(values));
    const out = {};
    for (let i = 0; i < v.length; i += 30) {
      Object.assign(out, await this.runWhere(coll, { fieldFilter: { field: { fieldPath: FsDatabase.fieldPath([field]) }, op: 'IN',
        value: { arrayValue: { values: v.slice(i, i + 30).map(FsDatabase.encValue) } } } }));
    }
    return out;
  }

  /**
   * Read-then-write in ONE Firestore transaction, retried when someone else (another desk, the Android app) changed the
   * same documents first. fn(read) returns { result, writes: [{ path, fields, mask? }] }.
   */
  async transact(fn, attempts = 5) {
    for (let t = 1; t <= attempts; t++) {
      const begin = await this.call('POST', this.root + ':beginTransaction', { options: { readWrite: {} } });
      const tx = begin && begin.transaction;
      if (!tx) throw new Error('Firestore did not start a transaction.');
      const read = async (path) => {
        const r = this.resolve(path);
        if (r.kind !== 'doc') throw new Error('A transaction read needs a document path: ' + path);
        const res = await this.call('GET', this.root + '/' + FsDatabase.enc(r.doc) + '?transaction=' + encodeURIComponent(tx), null, [404]);
        return res ? FsDatabase.decFields(res.fields || {}) : null;
      };
      const out = (await fn(read)) || {};
      const writes = (out.writes || []).map((w) => {
        const r = this.resolve(w.path);
        if (r.kind !== 'doc') throw new Error('A transaction write needs a document path: ' + w.path);
        const one = { update: { name: this.resName + '/' + r.doc, fields: FsDatabase.encFields(w.fields) } };
        if (w.mask) one.updateMask = { fieldPaths: w.mask.map((k) => FsDatabase.fieldPath([String(k)])) };
        if (w.mustExist === false) one.currentDocument = { exists: false };
        this.forget(r.coll);
        return one;
      });
      if (!writes.length) {
        await this.call('POST', this.root + ':rollback', { transaction: tx });
        return out.result;
      }
      const done = await this.call('POST', this.root + ':commit', { writes, transaction: tx }, [409]);
      if (done !== null) return out.result;
    }
    throw new Error('Someone else changed this at the same moment. Please try again.');
  }
}

export class FsRef {
  constructor(db, path) { this.db = db; this.path = path; this.limit = null; }
  getChild(child) { return new FsRef(this.db, (this.path + '/' + String(child).replace(/^\/+|\/+$/g, '')).replace(/^\/+|\/+$/g, '')); }
  orderByKey() { const c = new FsRef(this.db, this.path); c.limit = this.limit; return c; }
  limitToLast(n) { const c = new FsRef(this.db, this.path); c.limit = Math.max(1, n); return c; }
  getValue() { return this.db.get(this.path, this.limit); }
  async set(v) { await this.db.set(this.path, v); return this; }
  async update(v) { await this.db.update(this.path, v); return this; }
  async push(v = {}) { return new FsRef(this.db, await this.db.push(this.path, v)); }
  async remove() { await this.db.remove(this.path); return this; }
  getKey() { const p = this.path.split('/'); return p[p.length - 1]; }
}

let DB = null;
export function db() { if (!DB) DB = new FsDatabase(); return DB; }

/** fetch(): a collection (or document) as a plain object, {} when missing. */
export async function fetchPath(path) {
  const v = await db().getReference(path).getValue();
  return v && typeof v === 'object' ? v : {};
}
