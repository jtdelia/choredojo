import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { reconcileFamilyLedgers } from '$lib/server/domain';
import {
  clearEmulators,
  disposeTestAdminApp,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { COLLECTIONS, createFamilyStore, StoreError, type FamilyStore } from './family-store';

async function seedFamily(store: FamilyStore) {
  const setup = await store.createFamilySetup({
    family: {
      name: 'The Savers',
      timezone: 'America/Los_Angeles',
      createdAt: '2026-06-15T12:00:00.000Z'
    },
    parent: {
      name: 'Alex',
      email: 'alex@example.com',
      color: 'ember',
      avatar: 'A',
      pinHash: 'hash-parent'
    },
    kids: [
      { name: 'Riley', color: 'ocean', avatar: '🦖', pinHash: 'hash-riley' },
      { name: 'Sam', color: 'forest', avatar: '🦊', pinHash: 'hash-sam' }
    ]
  });

  return {
    parent: setup.parent,
    riley: setup.kids[0],
    sam: setup.kids[1]
  };
}

async function grantSpendable(
  kidId: string,
  amountCents: number,
  ledgerId: string,
  at = '2026-06-15T13:00:00.000Z'
) {
  const db = getTestFirestore();
  const memberRef = db.collection(COLLECTIONS.members).doc(kidId);
  const snap = await memberRef.get();
  const current = Number(snap.data()?.spendableCents ?? 0);
  await Promise.all([
    memberRef.update({ spendableCents: current + amountCents }),
    db.collection(COLLECTIONS.ledger).doc(ledgerId).set({
      kidId,
      place: 'spendable',
      amountCents,
      kind: 'allowance',
      note: 'Weekly allowance',
      at
    })
  ]);
}

describe('goal-store (Firestore emulator integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await disposeTestAdminApp();
  });

  it('creates a Goal with initial balanceCents 0, reads it with getGoal, bumps rev, and rejects invalid owners', async () => {
    const store = createFamilyStore(getTestFirestore());

    await expect(
      store.createGoal({ kidId: 'missing-kid', name: 'Bike', targetCents: 5000 })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'family_not_found' });

    const { parent, riley } = await seedFamily(store);
    const revBefore = await store.getRevision();

    const created = await store.createGoal({
      kidId: riley.id,
      name: '  Lego Starfighter  ',
      targetCents: 1000
    });

    expect(created).toEqual({
      id: expect.any(String),
      kidId: riley.id,
      name: 'Lego Starfighter',
      targetCents: 1000,
      balanceCents: 0
    });
    expect(await store.getGoal(created.id)).toEqual(created);
    expect(await store.getGoal('nonexistent-goal')).toBeNull();
    expect(await store.getRevision()).toBe((revBefore ?? 0) + 1);

    await expect(
      store.createGoal({ kidId: parent.id, name: 'Coffee', targetCents: 500 })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'member_not_kid' });

    await store.archiveKid(riley.id, '2026-06-15T14:00:00.000Z');
    await expect(
      store.createGoal({ kidId: riley.id, name: 'Skateboard', targetCents: 3000 })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'member_archived' });
  });

  it('updates name and target, enforces Kid floor at balanceCents, and allows parent override flag', async () => {
    const store = createFamilyStore(getTestFirestore());
    const { riley, sam } = await seedFamily(store);
    await grantSpendable(riley.id, 1000, 'seed-riley-1');

    const goal = await store.createGoal({
      kidId: riley.id,
      name: 'Lego Set',
      targetCents: 1000
    });

    await store.depositToGoal({
      goalId: goal.id,
      kidId: riley.id,
      amountCents: 400,
      at: '2026-06-15T14:00:00.000Z',
      depositId: 'dep-1'
    });

    const revBefore = await store.getRevision();

    // Rename + raise target
    const renamed = await store.updateGoal({
      goalId: goal.id,
      kidId: riley.id,
      name: 'Lego Starfighter',
      targetCents: 1200
    });
    expect(renamed).toEqual({
      id: goal.id,
      kidId: riley.id,
      name: 'Lego Starfighter',
      targetCents: 1200,
      balanceCents: 400
    });
    expect(await store.getRevision()).toBe((revBefore ?? 0) + 1);

    // Lowering to exact saved balance (400) is allowed for a Kid
    const loweredToSaved = await store.updateGoal({
      goalId: goal.id,
      kidId: riley.id,
      targetCents: 400
    });
    expect(loweredToSaved.targetCents).toBe(400);

    // Lowering below saved balance (399 < 400) is blocked by default
    await expect(
      store.updateGoal({
        goalId: goal.id,
        kidId: riley.id,
        targetCents: 399
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'goal_target_below_balance' });

    // Parent flag allows lowering below saved balance (for sfe.27)
    const parentLowered = await store.updateGoal({
      goalId: goal.id,
      targetCents: 300,
      allowTargetBelowBalance: true
    });
    expect(parentLowered.targetCents).toBe(300);

    // Cross-kid ownership check
    await expect(
      store.updateGoal({
        goalId: goal.id,
        kidId: sam.id,
        name: 'Stolen'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'goal_not_owner' });

    // Archived goal cannot be updated
    await getTestFirestore().collection(COLLECTIONS.goals).doc(goal.id).update({
      archivedAt: '2026-06-15T15:00:00.000Z'
    });
    await expect(
      store.updateGoal({
        goalId: goal.id,
        kidId: riley.id,
        name: 'After archive'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'goal_archived' });
  });

  it('atomically deposits with Available cap (including pending cashouts) and target cap regardless of allowNegative, enforces idempotent tx.create(), and reconciles cleanly', async () => {
    const db = getTestFirestore();
    const store = createFamilyStore(db);
    const { riley, sam } = await seedFamily(store);

    // Enable allowNegative on Riley to prove deposit cap STILL respects Available!
    await store.updateMember(riley.id, { allowNegative: true });
    // Give Riley $4.25 spendable (425c) and a $4.00 pending cash-out -> Available = $0.25 (25c)
    await grantSpendable(riley.id, 425, 'seed-riley-spend');
    await db.collection(COLLECTIONS.cashouts).doc('co-pending-1').set({
      kidId: riley.id,
      amountCents: 400,
      vaultShareCents: 80,
      status: 'pending',
      createdAt: '2026-06-15T13:30:00.000Z'
    });
    // Non-pending cashouts must NOT reduce Available
    await db.collection(COLLECTIONS.cashouts).doc('co-denied-1').set({
      kidId: riley.id,
      amountCents: 200,
      vaultShareCents: 40,
      status: 'denied',
      createdAt: '2026-06-15T13:15:00.000Z'
    });

    const goal = await store.createGoal({
      kidId: riley.id,
      name: 'Lego Starfighter',
      targetCents: 1000
    });

    const revBeforeFirst = await store.getRevision();

    // Request $5.00 deposit -> capped at Available ($0.25 = 25c) even though allowNegative=true
    const dep1 = await store.depositToGoal({
      goalId: goal.id,
      kidId: riley.id,
      amountCents: 500,
      at: '2026-06-15T14:00:00.000Z',
      by: riley.id,
      depositId: 'dep-cap-avail'
    });

    expect(dep1.depositedCents).toBe(25);
    expect(dep1.availableBeforeCents).toBe(25);
    expect(dep1.remainingBeforeCents).toBe(1000);
    expect(dep1.member.spendableCents).toBe(400);
    expect(dep1.goal.balanceCents).toBe(25);
    expect(dep1.spendableLedgerEntry).toEqual({
      id: 'goal_deposit_dep-cap-avail_spendable',
      kidId: riley.id,
      place: 'spendable',
      amountCents: -25,
      kind: 'goal_deposit',
      refId: 'dep-cap-avail',
      note: 'Saved for Lego Starfighter',
      by: riley.id,
      at: '2026-06-15T14:00:00.000Z'
    });
    expect(dep1.goalLedgerEntry).toEqual({
      id: 'goal_deposit_dep-cap-avail_goal',
      kidId: riley.id,
      place: 'goal',
      goalId: goal.id,
      amountCents: 25,
      kind: 'goal_deposit',
      refId: 'dep-cap-avail',
      note: 'Saved for Lego Starfighter',
      by: riley.id,
      at: '2026-06-15T14:00:00.000Z'
    });
    expect(await store.getRevision()).toBe((revBeforeFirst ?? 0) + 1);

    // Available is now $0.00 (400 spendable - 400 pending cashout). Further deposit fails with insufficient_available even with allowNegative=true
    const revAtZeroAvail = await store.getRevision();
    await expect(
      store.depositToGoal({
        goalId: goal.id,
        kidId: riley.id,
        amountCents: 100,
        at: '2026-06-15T14:01:00.000Z',
        depositId: 'dep-zero-avail'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'insufficient_available' });
    expect(await store.getRevision()).toBe(revAtZeroAvail);

    // Retrying with duplicate depositId fails with ledger_entry_already_exists after adding more funds
    await grantSpendable(riley.id, 2000, 'seed-riley-more');
    const revBeforeDup = await store.getRevision();
    await expect(
      store.depositToGoal({
        goalId: goal.id,
        kidId: riley.id,
        amountCents: 50,
        at: '2026-06-15T14:02:00.000Z',
        depositId: 'dep-cap-avail'
      })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof StoreError && err.code === 'ledger_entry_already_exists'
    );
    expect(await store.getRevision()).toBe(revBeforeDup);
    expect((await store.getGoal(goal.id))?.balanceCents).toBe(25);

    // Request $15.00 deposit when Available=$20.00 and remaining=$9.75 -> capped at remaining (975c)
    const dep2 = await store.depositToGoal({
      goalId: goal.id,
      kidId: riley.id,
      amountCents: 1500,
      at: '2026-06-15T14:05:00.000Z',
      depositId: 'dep-cap-target'
    });
    expect(dep2.depositedCents).toBe(975);
    expect(dep2.goal.balanceCents).toBe(1000);
    expect(dep2.member.spendableCents).toBe(1425);

    // Goal is now reached ($10.00 / $10.00). Further deposit fails with goal_already_reached
    await expect(
      store.depositToGoal({
        goalId: goal.id,
        kidId: riley.id,
        amountCents: 100,
        at: '2026-06-15T14:06:00.000Z',
        depositId: 'dep-reached'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'goal_already_reached' });

    // Cross-kid deposit fails with goal_not_owner
    await grantSpendable(sam.id, 500, 'seed-sam');
    await expect(
      store.depositToGoal({
        goalId: goal.id,
        kidId: sam.id,
        amountCents: 100,
        at: '2026-06-15T14:07:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'goal_not_owner' });

    // Reconcile entire family ledger -> zero discrepancies
    const [members, goals, entries] = await Promise.all([
      store.listMembers({ includeArchived: true }),
      store.listGoals({ includeArchived: true }),
      store.listLedgerEntries()
    ]);
    const reconciliation = reconcileFamilyLedgers({ members, goals, entries });
    expect(reconciliation.ok).toBe(true);
    expect(reconciliation.discrepancies).toEqual([]);
  });
});
