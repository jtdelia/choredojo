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

  it('atomically moves money between active Goals for the same Kid with paired Ledger entries, idempotency, and guard checks', async () => {
    const store = createFamilyStore(getTestFirestore());
    const { parent, riley, sam } = await seedFamily(store);
    await grantSpendable(riley.id, 1000, 'seed-riley-move');

    const lego = await store.createGoal({ kidId: riley.id, name: 'Lego', targetCents: 1000 });
    const bike = await store.createGoal({ kidId: riley.id, name: 'Bike', targetCents: 500 });
    const samGoal = await store.createGoal({ kidId: sam.id, name: 'Comics', targetCents: 500 });

    await store.depositToGoal({
      goalId: lego.id,
      kidId: riley.id,
      amountCents: 700,
      at: '2026-06-15T14:00:00.000Z',
      depositId: 'dep-lego'
    });

    const revBefore = await store.getRevision();
    const moved = await store.moveGoalMoneyToGoal({
      sourceGoalId: lego.id,
      targetGoalId: bike.id,
      amountCents: 600,
      by: parent.id,
      at: '2026-06-15T14:10:00.000Z',
      transferId: 'tr-lego-bike'
    });

    expect(moved.sourceGoal.balanceCents).toBe(100);
    expect(moved.targetGoal.balanceCents).toBe(600);
    expect(moved.sourceLedgerEntry).toEqual({
      id: 'goal_transfer_tr-lego-bike_out',
      kidId: riley.id,
      place: 'goal',
      goalId: lego.id,
      amountCents: -600,
      kind: 'goal_transfer_out',
      refId: 'tr-lego-bike',
      note: 'Moved to Bike',
      by: parent.id,
      at: '2026-06-15T14:10:00.000Z'
    });
    expect(moved.targetLedgerEntry).toEqual({
      id: 'goal_transfer_tr-lego-bike_in',
      kidId: riley.id,
      place: 'goal',
      goalId: bike.id,
      amountCents: 600,
      kind: 'goal_transfer_in',
      refId: 'tr-lego-bike',
      note: 'Moved from Lego',
      by: parent.id,
      at: '2026-06-15T14:10:00.000Z'
    });
    expect(await store.getRevision()).toBe((revBefore ?? 0) + 1);

    // Duplicate transferId fails idempotently without mutating balances or rev
    const revBeforeDup = await store.getRevision();
    await expect(
      store.moveGoalMoneyToGoal({
        sourceGoalId: lego.id,
        targetGoalId: bike.id,
        amountCents: 50,
        by: parent.id,
        at: '2026-06-15T14:11:00.000Z',
        transferId: 'tr-lego-bike'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'ledger_entry_already_exists' });
    expect(await store.getRevision()).toBe(revBeforeDup);

    // Same source and target rejected
    await expect(
      store.moveGoalMoneyToGoal({
        sourceGoalId: lego.id,
        targetGoalId: lego.id,
        amountCents: 50,
        by: parent.id,
        at: '2026-06-15T14:12:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'goal_same_target' });

    // Different kid rejected
    await expect(
      store.moveGoalMoneyToGoal({
        sourceGoalId: lego.id,
        targetGoalId: samGoal.id,
        amountCents: 50,
        by: parent.id,
        at: '2026-06-15T14:13:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'goal_different_kid' });

    // Amount exceeding source balance rejected
    await expect(
      store.moveGoalMoneyToGoal({
        sourceGoalId: lego.id,
        targetGoalId: bike.id,
        amountCents: 101,
        by: parent.id,
        at: '2026-06-15T14:14:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'insufficient_goal_balance' });

    // Reconcile cleanly
    const [members, goals, entries] = await Promise.all([
      store.listMembers({ includeArchived: true }),
      store.listGoals({ includeArchived: true }),
      store.listLedgerEntries()
    ]);
    expect(reconcileFamilyLedgers({ members, goals, entries }).ok).toBe(true);
  });

  it('atomically moves money from an active Goal to the Kid Vault with paired Ledger entries and idempotency', async () => {
    const store = createFamilyStore(getTestFirestore());
    const { parent, riley } = await seedFamily(store);
    await grantSpendable(riley.id, 1000, 'seed-riley-vault-move');

    const skate = await store.createGoal({
      kidId: riley.id,
      name: 'Skateboard',
      targetCents: 1000
    });
    await store.depositToGoal({
      goalId: skate.id,
      kidId: riley.id,
      amountCents: 500,
      at: '2026-06-15T14:00:00.000Z',
      depositId: 'dep-skate'
    });

    const revBefore = await store.getRevision();
    const moved = await store.moveGoalMoneyToVault({
      goalId: skate.id,
      amountCents: 325,
      by: parent.id,
      at: '2026-06-15T14:20:00.000Z',
      transferId: 'tr-skate-vault'
    });

    expect(moved.goal.balanceCents).toBe(175);
    expect(moved.member.vaultCents).toBe(325);
    expect(moved.goalLedgerEntry).toEqual({
      id: 'goal_to_vault_tr-skate-vault_out',
      kidId: riley.id,
      place: 'goal',
      goalId: skate.id,
      amountCents: -325,
      kind: 'goal_transfer_out',
      refId: 'tr-skate-vault',
      note: 'Moved from Skateboard to Vault',
      by: parent.id,
      at: '2026-06-15T14:20:00.000Z'
    });
    expect(moved.vaultLedgerEntry).toEqual({
      id: 'goal_to_vault_tr-skate-vault_vault',
      kidId: riley.id,
      place: 'vault',
      amountCents: 325,
      kind: 'vault_deposit',
      refId: 'tr-skate-vault',
      note: 'Moved from Skateboard to Vault',
      by: parent.id,
      at: '2026-06-15T14:20:00.000Z'
    });
    expect(await store.getRevision()).toBe((revBefore ?? 0) + 1);

    // Exceeding remaining balance (176 > 175) rejected
    await expect(
      store.moveGoalMoneyToVault({
        goalId: skate.id,
        amountCents: 176,
        by: parent.id,
        at: '2026-06-15T14:21:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'insufficient_goal_balance' });

    // Duplicate transferId rejected idempotently
    await expect(
      store.moveGoalMoneyToVault({
        goalId: skate.id,
        amountCents: 50,
        by: parent.id,
        at: '2026-06-15T14:22:00.000Z',
        transferId: 'tr-skate-vault'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'ledger_entry_already_exists' });

    const [members, goals, entries] = await Promise.all([
      store.listMembers({ includeArchived: true }),
      store.listGoals({ includeArchived: true }),
      store.listLedgerEntries()
    ]);
    expect(reconcileFamilyLedgers({ members, goals, entries }).ok).toBe(true);
  });

  it('atomically pays out a Goal with or without archiving, archives Goals while preserving Ledger history, and rejects operations on archived Goals', async () => {
    const store = createFamilyStore(getTestFirestore());
    const { parent, riley } = await seedFamily(store);
    await grantSpendable(riley.id, 2000, 'seed-riley-payout');

    const g1 = await store.createGoal({ kidId: riley.id, name: 'Headphones', targetCents: 1000 });
    const g2 = await store.createGoal({ kidId: riley.id, name: 'Book', targetCents: 500 });
    const g3 = await store.createGoal({ kidId: riley.id, name: 'Poster', targetCents: 400 });

    await store.depositToGoal({
      goalId: g1.id,
      kidId: riley.id,
      amountCents: 800,
      at: '2026-06-15T14:00:00.000Z',
      depositId: 'dep-g1'
    });
    await store.depositToGoal({
      goalId: g2.id,
      kidId: riley.id,
      amountCents: 500,
      at: '2026-06-15T14:01:00.000Z',
      depositId: 'dep-g2'
    });

    // Pay out g1 WITHOUT archiving
    const revBefore1 = await store.getRevision();
    const payout1 = await store.payoutGoal({
      goalId: g1.id,
      archiveAfter: false,
      by: parent.id,
      at: '2026-06-15T14:30:00.000Z',
      payoutId: 'po-g1'
    });
    expect(payout1.paidOutCents).toBe(800);
    expect(payout1.goal.balanceCents).toBe(0);
    expect(payout1.goal.archivedAt).toBeUndefined();
    expect(payout1.ledgerEntry).toEqual({
      id: 'goal_payout_po-g1',
      kidId: riley.id,
      place: 'goal',
      goalId: g1.id,
      amountCents: -800,
      kind: 'goal_payout',
      refId: 'po-g1',
      note: 'Paid out Headphones',
      by: parent.id,
      at: '2026-06-15T14:30:00.000Z'
    });
    expect(await store.getRevision()).toBe((revBefore1 ?? 0) + 1);

    // Paying out an empty goal fails with goal_empty
    await expect(
      store.payoutGoal({
        goalId: g1.id,
        archiveAfter: false,
        by: parent.id,
        at: '2026-06-15T14:31:00.000Z',
        payoutId: 'po-g1-again'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'goal_empty' });

    // Duplicate payoutId fails with ledger_entry_already_exists
    await expect(
      store.payoutGoal({
        goalId: g2.id,
        archiveAfter: false,
        by: parent.id,
        at: '2026-06-15T14:32:00.000Z',
        payoutId: 'po-g1'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'ledger_entry_already_exists' });

    // Pay out g2 WITH archiveAfter: true in one atomic transaction
    const revBefore2 = await store.getRevision();
    const payout2 = await store.payoutGoal({
      goalId: g2.id,
      archiveAfter: true,
      by: parent.id,
      at: '2026-06-15T14:35:00.000Z',
      payoutId: 'po-g2'
    });
    expect(payout2.paidOutCents).toBe(500);
    expect(payout2.goal.balanceCents).toBe(0);
    expect(payout2.goal.archivedAt).toBe('2026-06-15T14:35:00.000Z');
    expect(await store.getRevision()).toBe((revBefore2 ?? 0) + 1);

    // Archive g3 directly
    const revBefore3 = await store.getRevision();
    const archived3 = await store.archiveGoal({
      goalId: g3.id,
      by: parent.id,
      archivedAt: '2026-06-15T14:40:00.000Z'
    });
    expect(archived3.archivedAt).toBe('2026-06-15T14:40:00.000Z');
    expect(await store.getRevision()).toBe((revBefore3 ?? 0) + 1);

    // Already archived goal rejected on archive, payout, deposit, and moves
    await expect(
      store.archiveGoal({
        goalId: g3.id,
        by: parent.id,
        archivedAt: '2026-06-15T14:41:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'goal_archived' });

    await expect(
      store.payoutGoal({
        goalId: g2.id,
        archiveAfter: false,
        by: parent.id,
        at: '2026-06-15T14:42:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'goal_archived' });

    await expect(
      store.depositToGoal({
        goalId: g2.id,
        kidId: riley.id,
        amountCents: 100,
        at: '2026-06-15T14:43:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'goal_archived' });

    await store.depositToGoal({
      goalId: g1.id,
      kidId: riley.id,
      amountCents: 100,
      at: '2026-06-15T14:44:00.000Z',
      depositId: 'dep-g1-after'
    });
    await expect(
      store.moveGoalMoneyToGoal({
        sourceGoalId: g1.id,
        targetGoalId: g2.id,
        amountCents: 50,
        by: parent.id,
        at: '2026-06-15T14:45:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'goal_archived' });
    await expect(
      store.moveGoalMoneyToVault({
        goalId: g2.id,
        amountCents: 50,
        by: parent.id,
        at: '2026-06-15T14:46:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'goal_archived' });

    // Ledger entries for archived g2 remain intact and entire family reconciles cleanly
    const g2Entries = await store.listLedgerEntries({ kidId: riley.id, goalId: g2.id });
    expect(g2Entries).toHaveLength(2);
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
