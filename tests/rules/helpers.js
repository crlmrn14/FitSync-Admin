// Shared set-up for the rules tests. Everything runs on the local Firestore emulator, never on the live project.
import { readFileSync } from 'node:fs';
import { after, before, beforeEach } from 'node:test';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, setLogLevel } from 'firebase/firestore';

export const OWNER = 'brightfitness69@gmail.com';
export const DESK = 'montag302@gmail.com';
export const MEMBER_UID = 'memberUid';
export const now = () => Math.floor(Date.now() / 1000);

setLogLevel('silent');               // refused writes are expected here, so they are not printed

const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
let env;

/** Call once per test file. Each file uses its own demo- project, so the files can run at the same time. */
export function setup(name) {
  before(async () => {
    env = await initializeTestEnvironment({
      projectId: 'demo-fitsync-' + name,
      firestore: { host, port: Number(port), rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8') },
    });
  });
  beforeEach(async () => { await env.clearFirestore(); await seed(); });
  after(async () => { await env.cleanup(); });
}

const login = (uid, email, more = {}) => env.authenticatedContext(uid, { email, email_verified: true, auth_time: now(), ...more }).firestore();
export const owner = (more) => login('ownerUid', OWNER, more);
export const desk = (more) => login('deskUid', DESK, more);
export const member = (more) => login(MEMBER_UID, 'member@example.com', more);
export const visitor = () => env.unauthenticatedContext().firestore();
export const as = login;

/** Writes test data without the rules. */
export const put = (path, data) => env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), path), data));

export const payment = (more = {}) => ({
  no: 'PAY-000001', item: 'Monthly Pass', cat: 'Gym', rate_id: 'r001', amount: 1000, tendered: 1000, change: 0, method: 'Cash', channel: '', ref: '',
  mid: 'FS-AAAA2222', wid: '', wids: '', grp: '', payer: 'Ana Cruz', status: 'paid', note: '', at: now(), by: DESK,
  prev_exp: '', new_exp: '', prev_type: '', void_at: 0, void_by: '', void_reason: '', mock: 0, req: '', ...more,
});
export const profile = (more = {}) => ({
  memberId: 'FS-AAAA2222', firstName: 'Ana', lastName: 'Cruz', email: 'member@example.com', phone: '', role: 'member', accountStatus: 'active',
  createdAt: 1, membershipType: 'Monthly Pass', membershipExp: '2030-01-01', inside: false, ...more,
});

async function seed() {
  await Promise.all([
    put('users/' + MEMBER_UID, profile()),
    put('users/otherUid', profile({ memberId: 'FS-BBBB3333', email: 'other@example.com' })),
    put('payments/p1', payment()),
    put('payments/voided', payment({ no: 'PAY-000002', status: 'void', void_at: 5, void_by: OWNER, void_reason: 'Wrong plan' })),
    put('settings/gym', { open: true, cap: 40, hours: '10:00 PM' }),
    put('settings/occupancy', { inside: 0 }),
    put('checkins/c1', { mid: 'FS-AAAA2222', in: 100, out: 0, by: DESK }),
    put('walkins/WALK-0001', { name: 'Ben', status: 'ready', rem: 3600, t0: 0, price: 100, pay: 'p1' }),
    put('requests/FSR-1', { uid: MEMBER_UID, status: 'pending', plan: 'Monthly Pass' }),
    put('rates/r001', { name: 'Monthly Pass', price: 1000, days: 30, cat: 'Gym' }),
    put('equipment/e1', { name: 'Treadmill', status: 'available' }),
    put('faces/FS-AAAA2222', { consent: true }),
    put('audit/a1', { action: 'login' }),
    put('history/h1', { ref: 'payments/p1' }),
    put('backups/b1', { at: 1 }),
  ]);
}
