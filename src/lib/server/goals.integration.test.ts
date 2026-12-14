import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import {
  createFamilyService,
  FamilyServiceError,
  type FamilyService,
  type SessionContext
} from '$lib/server/family-service';
import { COLLECTIONS, createFamilyStore, disposeRuntimeAdminApp } from '$lib/server/store';
import { createFakeClock, type FakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from '$lib/server/testing/emulators';

const FAST_TEST_PIN_PARAMS = { t: 1, m: 64, p: 1, dkLen: 32 };

async function issueEmulatorGoogleIdToken(email: string, displayName = 'Alex'): Promise<string> {
  const { authHost } = getEmulatorConfig();
  const postBody = new URLSearchParams({
    id_token: JSON.stringify({
      sub: `google-${email}`,
      email,
      email_verified: true,
      name: displayName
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

function createHarness(initialIso = '2026-06-15T18:00:00.000Z'): {
  clock: FakeClock;
  service: FamilyService;
} {
  const clock = createFakeClock(initialIso);
  const service = createFamilyService({
    store: createFamilyStore(getTestFirestore()),
    clock,
    defaultTimezone: 'America/Los_Angeles',
    googleVerifier: createGoogleIdTokenVerifier({
      auth: getTestAuth(),
      allowlist: ['mom@example.com']
    }),
    allowlistedParentEmails: ['mom@example.com'],
    pinHashParams: FAST_TEST_PIN_PARAMS
  });
  return { clock, service };
}

async function seedFamilyWithTwoKids(service: FamilyService) {
  const idToken = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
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

  const unlockedLink = await service.createDeviceLinkCode(setup.session);
  const unlockedKidDevice = await service.redeemDeviceLinkCode(unlockedLink.code);

  const rileyLink = await service.createDeviceLinkCode(setup.session, {
    lockedKidId: setup.kids[0].id
  });
  const rileyDevice = await service.redeemDeviceLinkCode(rileyLink.code);

  const samLink = await service.createDeviceLinkCode(setup.session, {
    lockedKidId: setup.kids[1].id
  });
  const samDevice = await service.redeemDeviceLinkCode(samLink.code);

  return {
    parent: setup.parent,
    parentSession: setup.session,
    riley: setup.kids[0],
    sam: setup.kids[1],
    unlockedKidSession: unlockedKidDevice.session,
    rileySession: rileyDevice.session,
    samSession: samDevice.session
  };
}

async function earnViaApprovedChore(
  service: FamilyService,
  parentSession: SessionContext,
  kidSession: SessionContext,
  kidId: string,
  name: string,
  rewardCents: number
) {
  const chore = await service.createChore(parentSession, {
    name,
    icon: 'broom',
    rewardCents,
    mode: 'each',
    kidIds: [kidId],
    repeat: 'daily'
  });
  const completion = await service.checkChore(kidSession, chore.id);
  await service.approveCompletion(parentSession, completion.id);
}

describe('Goals service — Kid creation, rename, target bounds, capped deposits, Home tile & reconciliation (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('lets a Kid create, rename, and adjust target down to saved balance while blocking targets below saved', async () => {
    const { service } = createHarness();
    const { parentSession, riley, rileySession } = await seedFamilyWithTwoKids(service);

    // Validation errors on creation
    await expect(
      service.createKidGoal(rileySession, { name: '   ', targetCents: 1000 })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );
    await expect(
      service.createKidGoal(rileySession, { name: 'Bike', targetCents: 0 })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );
    await expect(
      service.createKidGoal(rileySession, { name: 'Bike', targetCents: -500 })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );

    const created = await service.createKidGoal(rileySession, {
      name: 'Lego Set',
      targetCents: 1000
    });
    expect(created).toEqual({
      id: expect.any(String),
      kidId: riley.id,
      name: 'Lego Set',
      targetCents: 1000,
      balanceCents: 0
    });

    await earnViaApprovedChore(service, parentSession, rileySession, riley.id, 'Sweep porch', 500);
    await service.depositToKidGoal(rileySession, {
      goalId: created.id,
      amountCents: 400,
      depositId: 'dep-setup'
    });

    // Rename and raise target
    const raised = await service.updateKidGoal(rileySession, {
      goalId: created.id,
      name: 'Lego Starfighter',
      targetCents: 1500
    });
    expect(raised.name).toBe('Lego Starfighter');
    expect(raised.targetCents).toBe(1500);
    expect(raised.balanceCents).toBe(400);

    // Lower target to exact saved amount (400c) is allowed
    const atSaved = await service.updateKidGoal(rileySession, {
      goalId: created.id,
      targetCents: 400
    });
    expect(atSaved.targetCents).toBe(400);

    // Lower target below saved amount (399c < 400c) is rejected
    await expect(
      service.updateKidGoal(rileySession, {
        goalId: created.id,
        targetCents: 399
      })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );

    // Empty patch is rejected
    await expect(service.updateKidGoal(rileySession, { goalId: created.id })).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );

    const reconciliation = await service.reconcileFamilyLedgers();
    expect(reconciliation.ok).toBe(true);
    expect(reconciliation.discrepancies).toEqual([]);
  });

  it('caps deposits at both Available (with pending cash-outs) and remaining to target regardless of allowNegative, enforces idempotency, and reconciles to zero', async () => {
    const { service } = createHarness();
    const { parentSession, riley, rileySession } = await seedFamilyWithTwoKids(service);
    const db = getTestFirestore();

    // Turn on allowNegative for Riley — deposits MUST STILL be capped at Available!
    await db.collection(COLLECTIONS.members).doc(riley.id).update({ allowNegative: true });

    // Earn $4.25 via approved chore
    await earnViaApprovedChore(service, parentSession, rileySession, riley.id, 'Wash car', 425);

    // Add a $4.00 pending cash-out -> Available = $0.25 (25c)
    await db.collection(COLLECTIONS.cashouts).doc('co-pending').set({
      kidId: riley.id,
      amountCents: 400,
      vaultShareCents: 80,
      status: 'pending',
      createdAt: '2026-06-15T17:45:00.000Z'
    });

    const goal = await service.createKidGoal(rileySession, {
      name: 'Skateboard',
      targetCents: 600
    });

    // Attempt to deposit $5.00 -> capped at Available ($0.25)
    const dep1 = await service.depositToKidGoal(rileySession, {
      goalId: goal.id,
      amountCents: 500,
      depositId: 'dep-avail-cap'
    });
    expect(dep1.depositedCents).toBe(25);
    expect(dep1.goal.balanceCents).toBe(25);
    expect(dep1.spendableCents).toBe(400);
    expect(dep1.availableAfterCents).toBe(0);

    // Wallet reflects the exact capped deposit and preserves total Balance ($4.25)
    const walletAfter1 = await service.getKidWallet(rileySession);
    expect(walletAfter1.summary).toMatchObject({
      balanceCents: 425,
      spendableCents: 400,
      pendingCashoutsCents: 400,
      availableCents: 0,
      goalsCents: 25,
      allowNegative: true
    });

    // Further deposit when Available is $0 fails with conflict even though allowNegative is true
    await expect(
      service.depositToKidGoal(rileySession, {
        goalId: goal.id,
        amountCents: 100,
        depositId: 'dep-empty-avail'
      })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
    );

    // Earn $10.00 more -> Available = $10.00; Goal remaining = $5.75
    await earnViaApprovedChore(service, parentSession, rileySession, riley.id, 'Mow lawn', 1000);

    // Retry with duplicate depositId fails cleanly with conflict without double-applying
    await expect(
      service.depositToKidGoal(rileySession, {
        goalId: goal.id,
        amountCents: 50,
        depositId: 'dep-avail-cap'
      })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
    );

    // Deposit $9.00 -> capped at remaining to target ($5.75 = 575c)
    const dep2 = await service.depositToKidGoal(rileySession, {
      goalId: goal.id,
      amountCents: 900,
      depositId: 'dep-target-cap'
    });
    expect(dep2.depositedCents).toBe(575);
    expect(dep2.goal.balanceCents).toBe(600);
    expect(dep2.spendableCents).toBe(825);
    expect(dep2.availableAfterCents).toBe(425);

    // Goal is now reached -> another deposit fails with conflict
    await expect(
      service.depositToKidGoal(rileySession, {
        goalId: goal.id,
        amountCents: 100,
        depositId: 'dep-over-target'
      })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
    );

    const reconciliation = await service.reconcileFamilyLedgers();
    expect(reconciliation.ok).toBe(true);
    expect(reconciliation.discrepancies).toEqual([]);
  });

  it('enforces active Kid profile scoping and blocks Kids from withdrawing, moving out of, or archiving a Goal', async () => {
    const { service } = createHarness();
    const { parentSession, riley, unlockedKidSession, rileySession, samSession } =
      await seedFamilyWithTwoKids(service);

    await earnViaApprovedChore(service, parentSession, rileySession, riley.id, 'Clean room', 500);
    const goal = await service.createKidGoal(rileySession, {
      name: 'Headphones',
      targetCents: 1000
    });
    await service.depositToKidGoal(rileySession, {
      goalId: goal.id,
      amountCents: 200,
      depositId: 'dep-initial'
    });

    // Unauthenticated rejected
    await expect(service.createKidGoal(null, { name: 'Anon', targetCents: 100 })).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'unauthenticated'
    );

    // Unlocked kid device without active kid profile rejected
    await expect(
      service.createKidGoal(unlockedKidSession, { name: 'Unlocked', targetCents: 100 })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );

    // Parent session (not switched to kid profile) rejected on Kid-scoped goal endpoints
    await expect(
      service.createKidGoal(parentSession, { name: 'ParentGoal', targetCents: 100 })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );

    // Cross-kid isolation: Sam cannot edit or deposit into Riley's goal
    await expect(
      service.updateKidGoal(samSession, { goalId: goal.id, name: 'Hacked' })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );
    await expect(
      service.depositToKidGoal(samSession, { goalId: goal.id, amountCents: 50 })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );

    // Parent-only restrictions: Kid cannot withdraw (negative deposit), move out, payout, or archive
    await expect(
      service.depositToKidGoal(rileySession, { goalId: goal.id, amountCents: -100 })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );
    await expect(
      service.updateKidGoal(rileySession, {
        goalId: goal.id,
        name: 'Headphones',
        archivedAt: '2026-06-15T18:00:00.000Z'
      } as unknown as Parameters<FamilyService['updateKidGoal']>[1])
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );
    await expect(service.rejectKidParentOnlyGoalAction(rileySession, 'withdraw')).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );
    await expect(service.rejectKidParentOnlyGoalAction(rileySession, 'move_out')).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );
    await expect(service.rejectKidParentOnlyGoalAction(rileySession, 'archive')).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );

    // Goal balance remains untouched at 200c
    const wallet = await service.getKidWallet(rileySession);
    expect(wallet.goals[0].balanceCents).toBe(200);
    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });

  it('updates Kid Home Goal tile to reflect the active non-archived Goal closest to its target', async () => {
    const { service } = createHarness();
    const { parentSession, riley, rileySession } = await seedFamilyWithTwoKids(service);
    const db = getTestFirestore();

    await earnViaApprovedChore(service, parentSession, rileySession, riley.id, 'Big chore', 1000);

    // Seed an archived goal at 95% progress — must NEVER be chosen for GoalTile
    await db.collection(COLLECTIONS.goals).doc('goal-archived-high').set({
      kidId: riley.id,
      name: 'Archived Almost Done',
      targetCents: 1000,
      balanceCents: 0,
      archivedAt: '2026-06-14T10:00:00.000Z'
    });

    const homeEmpty = await service.getKidHomeView(rileySession);
    expect(homeEmpty.goalTile.nearestGoal).toBeNull();

    // Create two active goals: Bike ($20) and Comic ($5)
    const bike = await service.createKidGoal(rileySession, {
      name: 'Bike',
      targetCents: 2000
    });
    const comic = await service.createKidGoal(rileySession, {
      name: 'Comic Book',
      targetCents: 500
    });

    // Both at 0% -> tie-broken by smallest remaining ($5 Comic Book)
    const homeZero = await service.getKidHomeView(rileySession);
    expect(homeZero.goalTile.nearestGoal).toMatchObject({
      id: comic.id,
      name: 'Comic Book',
      targetCents: 500,
      balanceCents: 0,
      remainingCents: 500,
      progressPct: 0
    });

    // Deposit $6.00 into Bike -> 30% (beats Comic's 0%)
    await service.depositToKidGoal(rileySession, {
      goalId: bike.id,
      amountCents: 600,
      depositId: 'dep-bike-1'
    });
    const homeBikeLeads = await service.getKidHomeView(rileySession);
    expect(homeBikeLeads.goalTile.nearestGoal).toMatchObject({
      id: bike.id,
      name: 'Bike',
      targetCents: 2000,
      balanceCents: 600,
      remainingCents: 1400,
      progressPct: 30
    });

    // Deposit $4.00 into Comic -> 80% (beats Bike's 30%)
    await service.depositToKidGoal(rileySession, {
      goalId: comic.id,
      amountCents: 400,
      depositId: 'dep-comic-1'
    });
    const homeComicLeads = await service.getKidHomeView(rileySession);
    expect(homeComicLeads.goalTile.nearestGoal).toMatchObject({
      id: comic.id,
      name: 'Comic Book',
      targetCents: 500,
      balanceCents: 400,
      remainingCents: 100,
      progressPct: 80
    });

    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });
});
