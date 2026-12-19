import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import {
  createFamilyService,
  FamilyServiceError,
  type FamilyService,
  type SessionContext
} from '$lib/server/family-service';
import {
  COLLECTIONS,
  createFamilyStore,
  disposeRuntimeAdminApp,
  type FamilyStore
} from '$lib/server/store';
import { createFakeClock, type FakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from '$lib/server/testing/emulators';

const FAST_TEST_PIN_PARAMS = { t: 1, m: 64, p: 1, dkLen: 32 };

async function issueEmulatorGoogleIdToken(options: {
  email: string;
  displayName?: string;
}): Promise<string> {
  const { authHost } = getEmulatorConfig();
  const postBody = new URLSearchParams({
    id_token: JSON.stringify({
      sub: `google-${options.email}`,
      email: options.email,
      email_verified: true,
      name: options.displayName ?? 'Alex'
    }),
    providerId: 'google.com'
  }).toString();

  const response = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        postBody,
        requestUri: 'http://localhost',
        returnIdpCredential: true,
        returnSecureToken: true
      })
    }
  );
  if (!response.ok) {
    throw new Error(`Emulator signInWithIdp failed: ${await response.text()}`);
  }
  const data = (await response.json()) as { idToken: string };
  return data.idToken;
}

function createHarness(
  initialIso = '2026-06-15T18:00:00.000Z',
  storeOverride?: FamilyStore
): {
  clock: FakeClock;
  store: FamilyStore;
  service: FamilyService;
} {
  const clock = createFakeClock(initialIso);
  const store = storeOverride ?? createFamilyStore(getTestFirestore());
  const service = createFamilyService({
    store,
    clock,
    defaultTimezone: 'America/Los_Angeles',
    googleVerifier: createGoogleIdTokenVerifier({
      auth: getTestAuth(),
      allowlist: ['mom@example.com']
    }),
    allowlistedParentEmails: ['mom@example.com'],
    pinHashParams: FAST_TEST_PIN_PARAMS
  });
  return { clock, store, service };
}

async function seedFamilyWithTwoKids(service: FamilyService) {
  const idToken = await issueEmulatorGoogleIdToken({
    email: 'mom@example.com',
    displayName: 'Alex'
  });
  const signIn = await service.signInWithGoogle(idToken);
  const setup = await service.completeSetup(signIn.session, {
    familyName: 'The Dojos',
    timezone: 'America/Los_Angeles',
    parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
    kids: [
      { name: 'Riley', age: 9, color: 'ocean', avatar: '🦖', pin: '2468' },
      { name: 'Sam', age: 7, color: 'forest', avatar: '🦊', pin: '1357' }
    ]
  });

  const [riley, sam] = setup.kids;

  const unlockedLink = await service.createDeviceLinkCode(setup.session);
  const unlockedKidDevice = await service.redeemDeviceLinkCode(unlockedLink.code);

  const rileyLink = await service.createDeviceLinkCode(setup.session, {
    lockedKidId: riley.id
  });
  const rileyDevice = await service.redeemDeviceLinkCode(rileyLink.code);

  const samLink = await service.createDeviceLinkCode(setup.session, {
    lockedKidId: sam.id
  });
  const samDevice = await service.redeemDeviceLinkCode(samLink.code);

  return {
    parent: setup.parent,
    parentSession: setup.session,
    riley,
    sam,
    unlockedKidSession: unlockedKidDevice.session,
    rileySession: rileyDevice.session,
    samSession: samDevice.session
  };
}

describe('Wallet service — queries, Available calculation, access control & read budget (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('returns real Balance, Available (spendable minus pending Cash-outs), Vault, Goals, and chronological Ledger entries', async () => {
    const { service } = createHarness('2026-06-15T18:00:00.000Z');
    const { parent, parentSession, riley, sam, rileySession, samSession } =
      await seedFamilyWithTwoKids(service);
    const db = getTestFirestore();

    // Seed the reference wallet state from docs/PLAN.md for Riley:
    // spendable = $4.25 (425c), goals = $4.00 (400c), Vault = $1.00 (100c) -> Balance = $9.25 (925c)
    // pending cash-out = $4.00 (400c) -> Available = $0.25 (25c)
    // Plus non-pending cashouts (approved, denied, cancelled) that MUST NOT reduce Available.
    await db.collection(COLLECTIONS.members).doc(riley.id).update({
      spendableCents: 425,
      vaultCents: 100,
      vaultPct: 20,
      minCashoutCents: 100
    });

    await Promise.all([
      db.collection(COLLECTIONS.goals).doc('goal-lego').set({
        kidId: riley.id,
        name: 'Lego Starfighter',
        targetCents: 1000,
        balanceCents: 400
      }),
      db.collection(COLLECTIONS.goals).doc('goal-archived').set({
        kidId: riley.id,
        name: 'Old Comic Book',
        targetCents: 300,
        balanceCents: 0,
        archivedAt: '2026-06-10T10:00:00.000Z'
      }),
      // Sam's goal (must never leak into Riley's wallet)
      db.collection(COLLECTIONS.goals).doc('goal-sam').set({
        kidId: sam.id,
        name: 'Sam Scooter',
        targetCents: 2000,
        balanceCents: 500
      }),
      // Pending cashout reduces Available by $4.00
      db.collection(COLLECTIONS.cashouts).doc('co-pending-1').set({
        kidId: riley.id,
        amountCents: 400,
        vaultShareCents: 80,
        status: 'pending',
        createdAt: '2026-06-15T17:30:00.000Z'
      }),
      // Approved, denied, and cancelled cashouts must NOT reduce Available
      db.collection(COLLECTIONS.cashouts).doc('co-approved').set({
        kidId: riley.id,
        amountCents: 500,
        vaultShareCents: 100,
        status: 'approved',
        createdAt: '2026-06-14T15:00:00.000Z',
        decidedAt: '2026-06-14T15:05:00.000Z',
        decidedBy: parent.id
      }),
      db.collection(COLLECTIONS.cashouts).doc('co-denied').set({
        kidId: riley.id,
        amountCents: 200,
        vaultShareCents: 40,
        status: 'denied',
        createdAt: '2026-06-14T16:00:00.000Z',
        decidedAt: '2026-06-14T16:05:00.000Z',
        decidedBy: parent.id
      }),
      db.collection(COLLECTIONS.cashouts).doc('co-cancelled').set({
        kidId: riley.id,
        amountCents: 150,
        vaultShareCents: 30,
        status: 'cancelled',
        createdAt: '2026-06-14T17:00:00.000Z',
        decidedAt: '2026-06-14T17:01:00.000Z',
        decidedBy: riley.id
      }),
      // Sam's pending cashout must NOT affect Riley's Available
      db.collection(COLLECTIONS.cashouts).doc('co-sam-pending').set({
        kidId: sam.id,
        amountCents: 300,
        vaultShareCents: 60,
        status: 'pending',
        createdAt: '2026-06-15T17:35:00.000Z'
      }),
      // Balanced ledger entries for Riley matching spendable=425, vault=100, goal-lego=400, goal-archived=0
      db.collection(COLLECTIONS.ledger).doc('l-1-earn').set({
        kidId: riley.id,
        place: 'spendable',
        amountCents: 1325,
        kind: 'allowance',
        note: 'Weekly allowance',
        at: '2026-06-13T15:00:00.000Z'
      }),
      db.collection(COLLECTIONS.ledger).doc('l-2-goal-spend').set({
        kidId: riley.id,
        place: 'spendable',
        amountCents: -400,
        kind: 'goal_deposit',
        note: 'Saved for Lego Starfighter',
        at: '2026-06-14T10:00:00.000Z'
      }),
      db.collection(COLLECTIONS.ledger).doc('l-2-goal-in').set({
        kidId: riley.id,
        place: 'goal',
        goalId: 'goal-lego',
        amountCents: 400,
        kind: 'goal_deposit',
        note: 'Saved for Lego Starfighter',
        at: '2026-06-14T10:00:01.000Z'
      }),
      db.collection(COLLECTIONS.ledger).doc('l-3-cashout-spend').set({
        kidId: riley.id,
        place: 'spendable',
        amountCents: -500,
        kind: 'cashout',
        refId: 'co-approved',
        note: 'Cash-out approved',
        by: parent.id,
        at: '2026-06-14T15:05:00.000Z'
      }),
      db.collection(COLLECTIONS.ledger).doc('l-3-cashout-vault').set({
        kidId: riley.id,
        place: 'vault',
        amountCents: 100,
        kind: 'vault_deposit',
        refId: 'co-approved',
        note: 'Vault share (20%)',
        by: parent.id,
        at: '2026-06-14T15:05:01.000Z'
      }),
      // Historical archived goal entries netting to 0 so archived goal name resolution is tested
      db.collection(COLLECTIONS.ledger).doc('l-0-archived-in').set({
        kidId: riley.id,
        place: 'goal',
        goalId: 'goal-archived',
        amountCents: 300,
        kind: 'goal_deposit',
        at: '2026-06-09T10:00:00.000Z'
      }),
      db.collection(COLLECTIONS.ledger).doc('l-0-archived-out').set({
        kidId: riley.id,
        place: 'goal',
        goalId: 'goal-archived',
        amountCents: -300,
        kind: 'goal_payout',
        note: 'Bought comic book',
        by: parent.id,
        at: '2026-06-10T09:59:00.000Z'
      }),
      // Sam's ledger entry (must never leak into Riley's wallet)
      db.collection(COLLECTIONS.ledger).doc('l-sam-only').set({
        kidId: sam.id,
        place: 'goal',
        goalId: 'goal-sam',
        amountCents: 500,
        kind: 'goal_deposit',
        note: 'Sam secret savings',
        at: '2026-06-15T16:00:00.000Z'
      })
    ]);

    // Sanity-check ledger reconciliation passes cleanly
    const reconciliation = await service.reconcileFamilyLedgers();
    expect(reconciliation.ok).toBe(true);

    const rileyWallet = await service.getKidWallet(rileySession);
    expect(rileyWallet.today).toBe('2026-06-15');
    expect(rileyWallet.timezone).toBe('America/Los_Angeles');
    expect(rileyWallet.kid).toEqual({
      id: riley.id,
      name: 'Riley',
      color: 'ocean',
      avatar: '🦖'
    });

    // Reference wallet numbers verified
    expect(rileyWallet.summary).toEqual({
      balanceCents: 925,
      spendableCents: 425,
      pendingCashoutsCents: 400,
      availableCents: 25,
      vaultCents: 100,
      goalsCents: 400,
      vaultPct: 20,
      minCashoutCents: 100,
      allowNegative: false
    });

    // Active goals only (archived goal excluded from active list)
    expect(rileyWallet.goals).toEqual([
      {
        id: 'goal-lego',
        name: 'Lego Starfighter',
        targetCents: 1000,
        balanceCents: 400,
        remainingCents: 600,
        progressPct: 40,
        reached: false
      }
    ]);

    // Only Riley's pending cashout appears
    expect(rileyWallet.pendingCashouts).toEqual([
      {
        id: 'co-pending-1',
        amountCents: 400,
        vaultShareCents: 80,
        kidCashCents: 320,
        createdAt: '2026-06-15T17:30:00.000Z'
      }
    ]);

    // Chronological newest-first ledger entries scoped strictly to Riley
    expect(rileyWallet.ledger.map((entry) => entry.id)).toEqual([
      'l-3-cashout-vault',
      'l-3-cashout-spend',
      'l-2-goal-in',
      'l-2-goal-spend',
      'l-1-earn',
      'l-0-archived-out',
      'l-0-archived-in'
    ]);
    // Goal name resolved for both active and archived goals
    expect(rileyWallet.ledger.find((e) => e.id === 'l-2-goal-in')).toMatchObject({
      place: 'goal',
      goalId: 'goal-lego',
      goalName: 'Lego Starfighter',
      amountCents: 400,
      kind: 'goal_deposit'
    });
    expect(rileyWallet.ledger.find((e) => e.id === 'l-0-archived-out')).toMatchObject({
      place: 'goal',
      goalId: 'goal-archived',
      goalName: 'Old Comic Book',
      amountCents: -300,
      kind: 'goal_payout',
      note: 'Bought comic book'
    });
    expect(rileyWallet.ledger.find((e) => e.id === 'l-3-cashout-vault')).toMatchObject({
      place: 'vault',
      amountCents: 100,
      kind: 'vault_deposit',
      note: 'Vault share (20%)'
    });

    // Sam's wallet only sees Sam's own data
    const samWallet = await service.getKidWallet(samSession);
    expect(samWallet.kid.id).toBe(sam.id);
    expect(samWallet.summary).toMatchObject({
      balanceCents: 500,
      spendableCents: 0,
      pendingCashoutsCents: 300,
      availableCents: -300,
      vaultCents: 0,
      goalsCents: 500
    });
    expect(samWallet.goals.map((g) => g.id)).toEqual(['goal-sam']);
    expect(samWallet.ledger.map((e) => e.id)).toEqual(['l-sam-only']);

    // Approved chore & request earnings appear in Wallet immediately
    const chore = await service.createChore(parentSession, {
      name: 'Wash dishes',
      icon: 'dishes',
      rewardCents: 75,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });
    const comp = await service.checkChore(rileySession, chore.id);
    await service.approveCompletion(parentSession, comp.id);

    const updatedRileyWallet = await service.getKidWallet(rileySession);
    expect(updatedRileyWallet.summary.balanceCents).toBe(1000);
    expect(updatedRileyWallet.summary.spendableCents).toBe(500);
    expect(updatedRileyWallet.summary.availableCents).toBe(100);
    expect(updatedRileyWallet.ledger[0]).toMatchObject({
      place: 'spendable',
      amountCents: 75,
      kind: 'chore_reward',
      note: 'Wash dishes'
    });
  });

  it('enforces strict server-side access control so a Kid can never view another Kid wallet or ledger', async () => {
    const { service } = createHarness();
    const { parent, parentSession, riley, sam, unlockedKidSession, rileySession, samSession } =
      await seedFamilyWithTwoKids(service);

    // Unauthenticated rejected with 401
    await expect(service.getKidWallet(null)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'unauthenticated'
    );
    await expect(service.getKidWallet(null, riley.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'unauthenticated'
    );

    // Unlocked kid device without active profile rejected with forbidden
    await expect(service.getKidWallet(unlockedKidSession)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );
    await expect(service.getKidWallet(unlockedKidSession, riley.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );

    // Riley can explicitly pass their own kidId
    const ownWallet = await service.getKidWallet(rileySession, riley.id);
    expect(ownWallet.kid.id).toBe(riley.id);

    // Riley CANNOT view Sam's wallet
    await expect(service.getKidWallet(rileySession, sam.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );

    // Sam CANNOT view Riley's wallet
    await expect(service.getKidWallet(samSession, riley.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );

    // Parent without switching to a kid profile cannot load default Kid Wallet without specifying kidId
    await expect(service.getKidWallet(parentSession)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );

    // Parent CAN view a specific Kid's wallet by kidId
    const parentViewingRiley = await service.getKidWallet(parentSession, riley.id);
    expect(parentViewingRiley.kid.id).toBe(riley.id);

    // Parent passing a parent ID or unknown ID fails cleanly
    await expect(service.getKidWallet(parentSession, parent.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );
    await expect(service.getKidWallet(parentSession, 'nonexistent-kid')).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'not_found'
    );

    // Parent switched into Riley's kid profile is strictly scoped to Riley (cannot view Sam)
    const parentAsRiley: SessionContext = await service.switchProfile(parentSession, riley.id);
    const asRileyWallet = await service.getKidWallet(parentAsRiley);
    expect(asRileyWallet.kid.id).toBe(riley.id);

    await expect(service.getKidWallet(parentAsRiley, sam.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );
  });

  it('keeps Firestore store reads strictly bounded and O(1) as goals, cashouts, and ledger entries grow', async () => {
    const db = getTestFirestore();
    const rawStore = createFamilyStore(db);

    const readMethods = new Set([
      'getFamily',
      'getRevision',
      'getMember',
      'getMemberByEmail',
      'listMembers',
      'getChore',
      'listChores',
      'listHabits',
      'getCompletion',
      'listCompletionsForDate',
      'listPendingCompletions',
      'listCompletionsForKidOnDate',
      'getRequest',
      'listPendingRequests',
      'listRequestsForKid',
      'listUnseenCelebrationsForKid',
      'listLedgerEntries',
      'listGoals',
      'listCashouts',
      'getSession',
      'getSessionById',
      'listSessions'
    ]);

    let readCallCount = 0;
    const countingStore = new Proxy(rawStore, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (typeof prop === 'string' && readMethods.has(prop) && typeof value === 'function') {
          return (...args: unknown[]) => {
            readCallCount += 1;
            return value.apply(target, args);
          };
        }
        return value;
      }
    });

    const { service } = createHarness('2026-06-15T18:00:00.000Z', countingStore);
    const { riley, sam, rileySession } = await seedFamilyWithTwoKids(service);

    // Seed small dataset: 1 goal, 1 pending cashout, 1 ledger entry
    await Promise.all([
      db.collection(COLLECTIONS.goals).doc('g-1').set({
        kidId: riley.id,
        name: 'Goal 1',
        targetCents: 1000,
        balanceCents: 100
      }),
      db.collection(COLLECTIONS.cashouts).doc('c-1').set({
        kidId: riley.id,
        amountCents: 50,
        vaultShareCents: 10,
        status: 'pending',
        createdAt: '2026-06-15T12:00:00.000Z'
      }),
      db.collection(COLLECTIONS.ledger).doc('l-1').set({
        kidId: riley.id,
        place: 'spendable',
        amountCents: 200,
        kind: 'chore_reward',
        note: 'Chore 1',
        at: '2026-06-15T11:00:00.000Z'
      })
    ]);

    readCallCount = 0;
    await service.getKidWallet(rileySession);
    const walletReadsSmall = readCallCount;

    // Scale up dramatically: 8 goals, 6 cashouts, 15 ledger entries + sibling records
    const writes: Promise<unknown>[] = [];
    for (let i = 2; i <= 8; i++) {
      writes.push(
        db
          .collection(COLLECTIONS.goals)
          .doc(`g-${i}`)
          .set({
            kidId: riley.id,
            name: `Goal ${i}`,
            targetCents: 1000,
            balanceCents: 50
          })
      );
    }
    for (let i = 2; i <= 6; i++) {
      writes.push(
        db
          .collection(COLLECTIONS.cashouts)
          .doc(`c-${i}`)
          .set({
            kidId: riley.id,
            amountCents: 50,
            vaultShareCents: 10,
            status: i % 2 === 0 ? 'pending' : 'approved',
            createdAt: `2026-06-15T12:0${i}:00.000Z`
          })
      );
    }
    for (let i = 2; i <= 15; i++) {
      const padded = String(i).padStart(2, '0');
      writes.push(
        db
          .collection(COLLECTIONS.ledger)
          .doc(`l-${padded}`)
          .set({
            kidId: riley.id,
            place: 'spendable',
            amountCents: 25,
            kind: 'chore_reward',
            note: `Chore ${i}`,
            at: `2026-06-15T11:${padded}:00.000Z`
          })
      );
    }
    writes.push(
      db.collection(COLLECTIONS.ledger).doc('l-sam-noise').set({
        kidId: sam.id,
        place: 'spendable',
        amountCents: 500,
        kind: 'chore_reward',
        note: 'Sam chore',
        at: '2026-06-15T11:30:00.000Z'
      })
    );
    await Promise.all(writes);

    readCallCount = 0;
    const largeWallet = await service.getKidWallet(rileySession);
    const walletReadsLarge = readCallCount;

    expect(largeWallet.goals).toHaveLength(8);
    expect(largeWallet.ledger).toHaveLength(15);
    expect(walletReadsSmall).toBeLessThanOrEqual(6);
    expect(walletReadsLarge).toBe(walletReadsSmall);
  });
});
