// What a gym member (the mobile app) and a visitor can do.
import { test } from 'node:test';
import { assertFails as no, assertSucceeds as yes } from '@firebase/rules-unit-testing';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { MEMBER_UID, member, as, payment, setup, visitor } from './helpers.js';

setup('member');
const me = 'users/' + MEMBER_UID;

test('a visitor who is not signed in reads only the app theme', async () => {
  const v = visitor();
  await yes(getDoc(doc(v, 'settings/appTheme')));
  for (const p of ['settings/gym', 'settings/gymInfo', me, 'payments/p1', 'rates/r001', 'checkins/c1']) await no(getDoc(doc(v, p)));
});

test('a member reads their own profile, not another one', async () => {
  await yes(getDoc(doc(member(), me)));
  await no(getDoc(doc(member(), 'users/otherUid')));
  await no(getDocs(collection(member(), 'users')));
  await no(getDoc(doc(member({ email_verified: false }), me)));
});

test('a member edits their name, but not their status, role, ID, email or plan', async () => {
  await yes(updateDoc(doc(member(), me), { firstName: 'Anna' }));
  for (const c of [{ accountStatus: 'inactive' }, { role: 'admin' }, { memberId: 'FS-CCCC4444' }, { email: 'x@example.com' }, { membershipExp: '2099-01-01' }]) {
    await no(updateDoc(doc(member(), me), c));
  }
  await no(deleteDoc(doc(member(), me)));
});

test('a new member registers only as an active member', async () => {
  const db = as('newUid', 'new@example.com', { email_verified: false });
  const d = { memberId: 'FS-DDDD5555', firstName: 'New', lastName: 'One', email: 'new@example.com', role: 'member', accountStatus: 'active', createdAt: 1 };
  await no(setDoc(doc(db, 'users/newUid'), { ...d, role: 'admin' }));
  await no(setDoc(doc(db, 'users/someoneElse'), d));
  await yes(setDoc(doc(db, 'users/newUid'), d));
});

test('a member sends a pending payment request, and cannot approve it', async () => {
  const db = member();
  await yes(setDoc(doc(db, 'requests/FSR-2'), { uid: MEMBER_UID, status: 'pending', mock: false }));
  await no(setDoc(doc(db, 'requests/FSR-3'), { uid: MEMBER_UID, status: 'paid' }));
  await no(setDoc(doc(db, 'requests/FSR-4'), { uid: 'otherUid', status: 'pending' }));
  await no(updateDoc(doc(db, 'requests/FSR-1'), { status: 'paid' }));
});

test('a member has no access to the desk records', async () => {
  const db = member();
  for (const p of ['payments/p1', 'checkins/c1', 'walkins/WALK-0001', 'settings/gym', 'faces/FS-AAAA2222', 'audit/a1', 'history/h1', 'backups/b1']) {
    await no(getDoc(doc(db, p)));
    await no(updateDoc(doc(db, p), { x: 1 }));
    await no(deleteDoc(doc(db, p)));
  }
  await no(addDoc(collection(db, 'payments'), payment()));
});

test('a member reads rates and live occupancy, and changes neither', async () => {
  for (const p of ['rates/r001', 'settings/occupancy', 'equipment/e1']) await yes(getDoc(doc(member(), p)));
  await no(updateDoc(doc(member(), 'rates/r001'), { price: 1 }));
  await no(updateDoc(doc(member(), 'settings/occupancy'), { inside: 9 }));
  await no(updateDoc(doc(member(), 'equipment/e1'), { status: 'repair' }));
});
