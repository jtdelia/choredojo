import { deleteApp as deleteClientApp, initializeApp as initializeClientApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth as getClientAuth,
  signInWithCustomToken
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getDoc,
  getFirestore as getClientFirestore,
  setDoc,
  terminate
} from 'firebase/firestore';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearAuthEmulator,
  clearEmulators,
  clearFirestoreEmulator,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from './emulators';

describe('Firestore emulator harness', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await disposeTestAdminApp();
  });

  it('writes and reads documents through the Admin SDK', async () => {
    const db = getTestFirestore();
    const familyRef = db.doc('family/main');

    await familyRef.set({
      name: 'The Smiths',
      timezone: 'America/Los_Angeles',
      rev: 1
    });

    const snap = await familyRef.get();
    expect(snap.exists).toBe(true);
    expect(snap.data()).toEqual({
      name: 'The Smiths',
      timezone: 'America/Los_Angeles',
      rev: 1
    });
  });

  it('clears Firestore state cleanly between tests', async () => {
    const db = getTestFirestore();
    const familyRef = db.doc('family/main');

    expect((await familyRef.get()).exists).toBe(false);

    await familyRef.set({ name: 'Temporary Family', rev: 1 });
    expect((await familyRef.get()).exists).toBe(true);

    await clearFirestoreEmulator();
    expect((await familyRef.get()).exists).toBe(false);
  });
});

describe('Auth emulator harness', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await disposeTestAdminApp();
  });

  it('creates and reads Parent accounts through the Auth emulator', async () => {
    const auth = getTestAuth();

    const created = await auth.createUser({
      email: 'parent@example.com',
      displayName: 'Alex'
    });

    const fetched = await auth.getUserByEmail('parent@example.com');
    expect(fetched.uid).toBe(created.uid);
    expect(fetched.displayName).toBe('Alex');
  });

  it('clears Auth emulator accounts cleanly between tests', async () => {
    const auth = getTestAuth();

    expect((await auth.listUsers()).users).toEqual([]);

    await auth.createUser({
      email: 'temporary-parent@example.com',
      displayName: 'Temp'
    });
    expect((await auth.listUsers()).users).toHaveLength(1);

    await clearAuthEmulator();
    expect((await auth.listUsers()).users).toEqual([]);
  });
});

describe('Deny-all Firestore client rules (ADR 0002)', () => {
  let clientCounter = 0;
  let cleanupClient: (() => Promise<void>) | undefined;

  function createClientSdk() {
    const config = getEmulatorConfig();
    const app = initializeClientApp(
      {
        projectId: config.projectId,
        apiKey: 'demo-choredojo-emulator'
      },
      `client-rules-test-${++clientCounter}`
    );
    const db = getClientFirestore(app);
    connectFirestoreEmulator(db, config.firestoreHostname, config.firestorePort);
    const auth = getClientAuth(app);
    connectAuthEmulator(auth, `http://${config.authHost}`, { disableWarnings: true });

    cleanupClient = async () => {
      await terminate(db);
      await deleteClientApp(app);
    };

    return { db, auth };
  }

  beforeEach(async () => {
    await clearEmulators();
    await getTestFirestore().doc('family/main').set({
      name: 'The Smiths',
      timezone: 'America/Los_Angeles',
      rev: 1
    });
  });

  afterEach(async () => {
    if (cleanupClient) {
      await cleanupClient();
      cleanupClient = undefined;
    }
  });

  afterAll(async () => {
    await disposeTestAdminApp();
  });

  it('denies unauthenticated client reads and writes with permission-denied', async () => {
    const { db } = createClientSdk();
    const familyDoc = doc(db, 'family', 'main');

    await expect(getDoc(familyDoc)).rejects.toMatchObject({
      code: 'permission-denied'
    });

    await expect(setDoc(familyDoc, { name: 'Tampered', rev: 99 })).rejects.toMatchObject({
      code: 'permission-denied'
    });

    const serverSnap = await getTestFirestore().doc('family/main').get();
    expect(serverSnap.data()).toMatchObject({ name: 'The Smiths', rev: 1 });
  });

  it('denies authenticated client reads and writes with permission-denied', async () => {
    const adminAuth = getTestAuth();
    const parent = await adminAuth.createUser({
      email: 'parent@example.com',
      displayName: 'Alex'
    });
    const customToken = await adminAuth.createCustomToken(parent.uid);

    const { db, auth } = createClientSdk();
    await signInWithCustomToken(auth, customToken);

    const familyDoc = doc(db, 'family', 'main');

    await expect(getDoc(familyDoc)).rejects.toMatchObject({
      code: 'permission-denied'
    });

    await expect(setDoc(familyDoc, { name: 'Tampered', rev: 99 })).rejects.toMatchObject({
      code: 'permission-denied'
    });
  });
});
