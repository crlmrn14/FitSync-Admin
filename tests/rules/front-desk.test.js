// What the front desk (role "staff") can do.
import { test } from 'node:test';
import { assertFails as no, assertSucceeds as yes } from '@firebase/rules-unit-testing';
import { addDoc, collection, deleteDoc, deleteField, doc, getDoc, getDocs, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { DESK, MEMBER_UID, OWNER, desk, now, owner, payment, profile, put, setup } from './helpers.js';

setup('desk');
const user = 'users/' + MEMBER_UID;

/* ---------- daily work: must keep working ---------- */
test('the desk reads the daily records', async () => {
  for (const c of ['users', 'payments', 'checkins', 'walkins', 'requests', 'rates', 'equipment', 'notices', 'faces']) await yes(getDocs(collection(desk(), c)));
  await yes(getDoc(doc(desk(), 'settings/gym')));
});

test('the desk adds a member', async () => {
  await yes(setDoc(doc(desk(), 'users/FS-NEW22222'), profile({ memberId: 'FS-NEW22222', source: 'admin', created_by: DESK })));
  await yes(setDoc(doc(desk(), 'notifications/FS-NEW22222/items/welcome'), { title: 'Welcome' }));
});

test('the desk edits and extends a member', async () => {
  await yes(updateDoc(doc(desk(), user), { firstName: 'Anna', lastName: 'Cruz', phone: '09171234567', birthdate: '2000-01-01', region: 'NCR', province: '',
    city: 'Manila', barangay: '1', membershipType: 'Annual Pass', membershipExp: '2031-01-01', updatedAt: 5 }));
  await yes(updateDoc(doc(desk(), user), { membershipRequestStatus: deleteField(), membershipRequestPlan: deleteField() }));
});

test('the desk checks a member in and out (profile and visit in one write)', async () => {
  const db = desk();
  const a = writeBatch(db);
  a.update(doc(db, user), { inside: true, lastScan: now(), qrLastStep: 7 });
  a.set(doc(db, 'checkins/c2'), { mid: 'FS-AAAA2222', in: now(), out: 0, by: DESK });
  await yes(a.commit());
  const b = writeBatch(db);
  b.update(doc(db, user), { inside: false, lastScan: now() });
  b.update(doc(db, 'checkins/c2'), { out: now() });
  await yes(b.commit());
  await yes(setDoc(doc(db, 'settings/occupancy'), { inside: 1, cap: 40 }));
});

test('the desk sells a walk-in pass, starts it and ends it', async () => {
  const db = desk(), w = doc(db, 'walkins/WALK-0002');
  await yes(addDoc(collection(db, 'payments'), payment({ cat: 'Walk-in', wid: 'WALK-0002' })));
  await yes(setDoc(w, { name: 'Cy', status: 'ready', rem: 3600, t0: 0, price: 100 }));
  await yes(updateDoc(w, { status: 'running', t0: now() }));
  await yes(updateDoc(w, { status: 'done', ended: now(), reason: 'stopped' }));
});

test('the desk takes a payment and corrects its name and note', async () => {
  await yes(addDoc(collection(desk(), 'payments'), payment({ prev_exp: '2030-01-01', new_exp: '2030-01-31' })));
  await yes(updateDoc(doc(desk(), 'payments/p1'), { payer: 'Ana C. Cruz', note: 'Paid by her brother' }));
});

test('the desk confirms an app payment request', async () => {
  await yes(updateDoc(doc(desk(), 'requests/FSR-1'), { status: 'paid', paidAt: 1, amount: 1000 }));
});

test('the desk adds to the activity log and history, but does not read them', async () => {
  await yes(addDoc(collection(desk(), 'audit'), { action: 'checkin' }));
  await yes(addDoc(collection(desk(), 'history'), { ref: 'payments/p1' }));
  for (const p of ['audit/a1', 'history/h1', 'backups/b1']) await no(getDoc(doc(desk(), p)));
});

test('owner-only records stay closed to the desk', async () => {
  await no(deleteDoc(doc(desk(), 'payments/p1')));
  await no(deleteDoc(doc(desk(), user)));
  await no(updateDoc(doc(desk(), 'rates/r001'), { price: 1 }));
  await no(updateDoc(doc(desk(), 'faces/FS-AAAA2222'), { consent: false }));
  await no(setDoc(doc(desk(), 'settings/gymInfo'), { name: 'x' }));
});

/* ---------- only the owner does these ---------- */
test('the desk cannot void a payment', async () => {
  const p = doc(desk(), 'payments/p1');
  await no(updateDoc(p, { status: 'void', void_at: now(), void_by: DESK, void_reason: 'x' }));
  await no(updateDoc(p, { status: 'void' }));
  await no(updateDoc(p, { status: deleteField() }));
  await no(updateDoc(p, { void_at: now() }));
});
test('the desk cannot get around voiding: amount, void mark, new or replaced records', async () => {
  const p = doc(desk(), 'payments/p1');
  for (const c of [{ amount: 0 }, { ref: 'MOCK-GC-1' }, { mock: 1 }, { at: 5 }, { payer: 'x', amount: 1 }]) await no(updateDoc(p, c));
  await no(addDoc(collection(desk(), 'payments'), payment({ status: 'void' })));
  await no(addDoc(collection(desk(), 'payments'), payment({ void_at: now() })));
  await no(setDoc(p, payment({ amount: 1 })));
  await no(updateDoc(doc(desk(), 'payments/voided'), { status: 'paid' }));
});
test('the desk cannot open or close the gym, or change its capacity or hours', async () => {
  for (const c of [{ open: false }, { cap: 500 }, { hours: '1:00 AM' }]) await no(updateDoc(doc(desk(), 'settings/gym'), c));
  await no(deleteDoc(doc(desk(), 'settings/gym')));
});
test('the desk cannot delete a check-in', async () => { await no(deleteDoc(doc(desk(), 'checkins/c1'))); });
test('the desk cannot delete a walk-in', async () => { await no(deleteDoc(doc(desk(), 'walkins/WALK-0001'))); });
for (const [k, v] of Object.entries({ accountStatus: 'inactive', email: 'x@example.com', memberId: 'FS-CCCC4444', role: 'admin' })) {
  test('the desk cannot change ' + k, async () => {
    await no(updateDoc(doc(desk(), user), { [k]: v }));
    await no(updateDoc(doc(desk(), user), { [k]: deleteField() }));
    await no(updateDoc(doc(desk(), user), { firstName: 'Anna', [k]: v }));
  });
}
test('the desk cannot add a member with another role or status', async () => {
  await no(setDoc(doc(desk(), 'users/FS-NEW22222'), profile({ role: 'admin' })));
  await no(setDoc(doc(desk(), 'users/FS-NEW22222'), profile({ accountStatus: 'inactive' })));
});

/* ---------- ask the owner to void ---------- */
const ask = (more = {}) => ({ void_req_by: DESK, void_req_at: now(), void_req_reason: 'Charged twice', ...more });
test('the desk asks the owner to void, once, and can still correct the note', async () => {
  const p = doc(desk(), 'payments/p1');
  await yes(updateDoc(p, ask()));
  await no(updateDoc(p, ask({ void_req_reason: 'Another reason' })));
  await yes(updateDoc(p, { note: 'Waiting for the owner' }));
});
test('a void request needs a reason, the desk\'s own email and the real time', async () => {
  const p = doc(desk(), 'payments/p1');
  for (const c of [{ void_req_reason: '' }, { void_req_reason: 'x'.repeat(201) }, { void_req_reason: 5 }, { void_req_by: OWNER }, { void_req_at: 5 },
    { void_req_at: 'now' }, { void_req_at: now() + 86400 }, { status: 'void' }]) await no(updateDoc(p, ask(c)));
  const part = ask(); delete part.void_req_reason;
  await no(updateDoc(p, part));
});
test('a voided payment takes no request', async () => { await no(updateDoc(doc(desk(), 'payments/voided'), ask())); });
test('the owner dismisses a request, then the desk can ask again', async () => {
  await put('payments/p1', payment(ask()));
  const clear = { void_req_by: '', void_req_at: 0, void_req_reason: '' };
  await no(updateDoc(doc(desk(), 'payments/p1'), clear));
  await yes(updateDoc(doc(owner(), 'payments/p1'), clear));
  await yes(updateDoc(doc(desk(), 'payments/p1'), ask()));
});
test('the owner voids a requested payment and the request stays on record', async () => {
  await put('payments/p1', payment(ask()));
  await yes(updateDoc(doc(owner(), 'payments/p1'), { status: 'void', void_at: now(), void_by: OWNER, void_reason: 'Charged twice' }));
});
