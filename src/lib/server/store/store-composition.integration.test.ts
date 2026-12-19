import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { parseLocalDay } from '$lib/server/domain';
import {
  clearEmulators,
  disposeTestAdminApp,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { createAuthStore } from './auth-store';
import { createCashoutStore } from './cashout-store';
import { createCelebrationStore } from './celebration-store';
import { createChoreStore } from './chore-store';
import { createCompletionStore } from './completion-store';
import {
  bumpFamilyRevision,
  createStoreContext,
  readRequiredFamily,
  runFamilyTransaction
} from './context';
import { createExportStore } from './export-store';
import { createFamilyCoreStore } from './family-core-store';
import { createFamilyStore } from './family-store';
import { createGoalStore } from './goal-store';
import { createHabitStore } from './habit-store';
import { createLedgerStore } from './ledger-store';
import { createMemberStore } from './member-store';
import { createMoneyAdminStore } from './money-admin-store';
import { createProgressionStore } from './progression-store';
import { createRequestStore } from './request-store';
import { createRolloverStore } from './rollover-store';
import { COLLECTIONS, type FamilyStore, type GoalRecord } from './types';

describe('modular Firestore store composition (emulator integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await disposeTestAdminApp();
  });

  it('allows an independent feature slice to reuse StoreContext, runFamilyTransaction, and bumpFamilyRevision', async () => {
    const db = getTestFirestore();
    const ctx = createStoreContext(db);
    const store = createFamilyStore(db);

    // Independent slice simulating an upcoming Wallet/Goals feature module
    function createGoalWriteSlice() {
      return {
        async createGoal(goal: GoalRecord): Promise<GoalRecord> {
          return runFamilyTransaction(ctx, async ({ firestore, tx, famRef }) => {
            const family = await readRequiredFamily(tx, famRef);
            const goalRef = firestore.collection(COLLECTIONS.goals).doc(goal.id);
            tx.set(goalRef, {
              kidId: goal.kidId,
              name: goal.name,
              targetCents: goal.targetCents,
              balanceCents: goal.balanceCents
            });
            bumpFamilyRevision(tx, famRef, family);
            return goal;
          });
        }
      };
    }

    const goalSlice = createGoalWriteSlice();

    // Fails cleanly when family/main does not exist yet
    await expect(
      goalSlice.createGoal({
        id: 'goal-before-setup',
        kidId: 'kid-1',
        name: 'Bike',
        targetCents: 10000,
        balanceCents: 0
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'family_not_found' });

    const setup = await store.createFamilySetup({
      family: {
        name: 'The Builders',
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
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pinHash: 'hash-riley' }]
    });
    expect(await store.getRevision()).toBe(1);

    const created = await goalSlice.createGoal({
      id: 'goal-bike',
      kidId: setup.kids[0].id,
      name: 'Bike',
      targetCents: 10000,
      balanceCents: 500
    });

    expect(await store.getRevision()).toBe(2);
    expect(await store.listGoals({ kidId: setup.kids[0].id })).toEqual([created]);
  });

  it('composes all domain sub-stores into a complete FamilyStore and bumps rev on every mutating slice', async () => {
    const ctx = createStoreContext(getTestFirestore());
    const composed: FamilyStore = {
      ...createFamilyCoreStore(ctx),
      ...createMemberStore(ctx),
      ...createChoreStore(ctx),
      ...createHabitStore(ctx),
      ...createCompletionStore(ctx),
      ...createRequestStore(ctx),
      ...createCelebrationStore(ctx),
      ...createGoalStore(ctx),
      ...createLedgerStore(ctx),
      ...createCashoutStore(ctx),
      ...createMoneyAdminStore(ctx),
      ...createRolloverStore(ctx),
      ...createProgressionStore(ctx),
      ...createAuthStore(ctx),
      ...createExportStore(ctx)
    };

    // rev 1: setup
    const setup = await composed.createFamilySetup({
      family: {
        name: 'The Smiths',
        timezone: 'UTC',
        createdAt: '2026-06-15T12:00:00.000Z'
      },
      parent: {
        name: 'Alex',
        email: 'alex@example.com',
        color: 'ember',
        avatar: 'A',
        pinHash: 'hash-parent'
      },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pinHash: 'hash-riley' }]
    });
    const kid = setup.kids[0];
    expect(await composed.getRevision()).toBe(1);

    // rev 2: family settings
    await composed.updateFamilySettings({ name: 'Smith Dojo' });
    expect(await composed.getRevision()).toBe(2);

    // rev 3: member update
    await composed.updateMember(kid.id, { name: 'Riley S' });
    expect(await composed.getRevision()).toBe(3);

    // rev 4: chore create
    const chore = await composed.createChore({
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 50,
      enabled: true,
      mode: 'each',
      kidIds: [kid.id],
      repeat: 'daily',
      days: []
    });
    expect(await composed.getRevision()).toBe(4);

    // rev 5: habit create
    await composed.createHabit({ name: 'Read', icon: 'book', starter: false });
    expect(await composed.getRevision()).toBe(5);

    // rev 6: completion submit
    const completion = await composed.submitCompletion({
      choreId: chore.id,
      kidId: kid.id,
      date: parseLocalDay('2026-06-15'),
      submittedAt: '2026-06-15T13:00:00.000Z'
    });
    expect(await composed.getRevision()).toBe(6);

    // rev 7: completion approve
    const approved = await composed.approveCompletion({
      completionId: completion.id,
      decidedBy: setup.parent.id,
      decidedAt: '2026-06-15T13:05:00.000Z'
    });
    expect(await composed.getRevision()).toBe(7);

    // rev 8: request create
    const req = await composed.createRequest({
      kidId: kid.id,
      kind: 'did',
      name: 'Watered plants',
      icon: 'plant',
      amountCents: 100,
      createdAt: '2026-06-15T14:00:00.000Z'
    });
    expect(await composed.getRevision()).toBe(8);

    // rev 9: request approve
    const approvedReq = await composed.approveDidRequest({
      requestId: req.id,
      decidedBy: setup.parent.id,
      decidedAt: '2026-06-15T14:05:00.000Z'
    });
    expect(await composed.getRevision()).toBe(9);

    // rev 10: mark celebrations seen
    const markedCount = await composed.markCelebrationsSeen(
      kid.id,
      [approved.celebration.id, approvedReq.celebration.id],
      '2026-06-15T14:10:00.000Z'
    );
    expect(markedCount).toBe(2);
    expect(await composed.getRevision()).toBe(10);

    // rev 11: archive kid
    await composed.archiveKid(kid.id, '2026-06-15T15:00:00.000Z');
    expect(await composed.getRevision()).toBe(11);

    // rev 12: permanently delete archived kid
    await composed.permanentlyDeleteArchivedKid(kid.id);
    expect(await composed.getRevision()).toBe(12);

    const exported = await composed.exportAllFamilyData();
    expect(exported.family?.rev).toBe(12);
    expect(exported.members).toHaveLength(1);
    expect(exported.habits).toHaveLength(1);
  });
});
