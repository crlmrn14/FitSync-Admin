// What the owner (role "admin") can do, and who does not count as the owner.
import { test } from 'node:test';
import { assertFails as no, assertSucceeds as yes } from '@firebase/rules-unit-testing';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { OWNER, MEMBER_UID, as, now, owner, payment, profile, setup } from './helpers.js';

setup('owner');

test('the owner reads every collection', async () => {
  for (const c of ['users', 'payments', 'checkins', 'walkins', 'requests', 'rates', 'equipment', 'faces', 'audit', 'history', 'backups', 'reviews', 'settings']) {
    await yes(getDocs(collection(owner(), c)));
  }
});

test('the owner voids a payment, then deletes it', async () => {
  const p = doc(owner(), 'payments/p1');
  await yes(updateDoc(p, { status: 'void', void_at: now(), void_by: OWNER, void_reason: 'Wrong plan' }));
  await yes(deleteDoc(p));
});

test('the owner opens and closes the gym and sets the capacity', async () => {
  await yes(updateDoc(doc(owner(), 'settings/gym'), { open: false }));
  await yes(updateDoc(doc(owner(), 'settings/gym'), { cap: 60 }));
});

test('the owner deletes check-ins and walk-ins', async () => {
  await yes(deleteDoc(doc(owner(), 'checkins/c1')));
  await yes(deleteDoc(doc(owner(), 'walkins/WALK-0001')));
});

test('the owner changes the protected member fields and removes a member', async () => {
  const u = doc(owner(), 'users/' + MEMBER_UID);
  for (const c of [{ accountStatus: 'inactive' }, { email: 'new@example.com' }, { memberId: 'FS-CCCC4444' }, { role: 'other' }]) await yes(updateDoc(u, c));
  await yes(deleteDoc(u));
});

test('the owner does everything the front desk does', async () => {
  await yes(addDoc(collection(owner(), 'payments'), payment()));
  await yes(setDoc(doc(owner(), 'users/FS-NEW22222'), profile({ memberId: 'FS-NEW22222' })));
  await yes(addDoc(collection(owner(), 'checkins'), { mid: 'FS-AAAA2222', in: now(), out: 0 }));
});

test('a backup can be restored: whole records written back by the owner', async () => {
  await yes(setDoc(doc(owner(), 'payments/old'), payment({ status: 'void' })));
  await yes(setDoc(doc(owner(), 'users/old'), profile({ accountStatus: 'inactive' })));
  await yes(setDoc(doc(owner(), 'settings/gym'), { open: true, cap: 40 }));
});

test('nobody edits the activity log or the record history, not even the owner', async () => {
  for (const p of ['audit/a1', 'history/h1']) {
    await no(updateDoc(doc(owner(), p), { x: 1 }));
    await no(deleteDoc(doc(owner(), p)));
  }
});

test('the owner email counts only when verified and signed in less than 8 hours ago', async () => {
  await no(getDoc(doc(owner({ email_verified: false }), 'payments/p1')));
  await no(getDoc(doc(owner({ auth_time: now() - 9 * 3600 }), 'payments/p1')));
});

test('the old test login has no access', async () => {
  const t = as('testUid', 'brightfitness69+test@gmail.com');
  for (const p of ['payments/p1', 'users/' + MEMBER_UID, 'settings/gym', 'checkins/c1']) await no(getDoc(doc(t, p)));
});
