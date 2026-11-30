import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  makeCompletionId,
  makeCompletionLedgerId,
  makeRequestLedgerId,
  parseLocalDay,
  reconcileFamilyLedgers
} from '$lib/server/domain';
import {
  clearEmulators,
  disposeTestAdminApp,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { createFamilyStore, StoreError, type FamilyStore } from './family-store';

async function seedFamily(store: FamilyStore) {
  return store.createFamilySetup({
    family: {
      name: 'The Dojos',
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
      { name: 'Riley', color: 'ocean', avatar: 'R', pinHash: 'hash-riley' },
      { name: 'Sam', color: 'forest', avatar: 'S', pinHash: 'hash-sam' }
    ]
  });
}

describe('Phase 2 Firestore store — chores, completions, and approvals (emulator integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await disposeTestAdminApp();
  });

  describe('chore CRUD, pendingAssignment, and archived kid cleanup', () => {
    it('supports getChore, updateChore with pendingAssignment, setChoreEnabled, archiveChore, and increments rev', async () => {
      const store = createFamilyStore(getTestFirestore());
      const setup = await seedFamily(store);
      const [riley, sam] = setup.kids;

      const created = await store.createChore({
        name: 'Sweep kitchen',
        icon: 'broom',
        rewardCents: 75,
        enabled: true,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily',
        days: [],
        startsOn: parseLocalDay('2026-06-01')
      });
      expect(await store.getChore(created.id)).toEqual(created);
      const revAfterCreate = (await store.getRevision()) ?? 0;

      const updated = await store.updateChore(created.id, {
        name: 'Sweep kitchen floor',
        rewardCents: 100,
        endsOn: parseLocalDay('2026-06-30'),
        pendingAssignment: {
          effectiveFrom: parseLocalDay('2026-06-16'),
          mode: 'race',
          kidIds: [riley.id, sam.id]
        }
      });
      expect(updated.name).toBe('Sweep kitchen floor');
      expect(updated.rewardCents).toBe(100);
      expect(updated.startsOn).toBe('2026-06-01');
      expect(updated.endsOn).toBe('2026-06-30');
      expect(updated.pendingAssignment).toEqual({
        effectiveFrom: '2026-06-16',
        mode: 'race',
        kidIds: [riley.id, sam.id]
      });
      expect(await store.getChore(created.id)).toEqual(updated);
      expect(await store.getRevision()).toBe(revAfterCreate + 1);

      // Clear optional fields with null
      const cleared = await store.updateChore(created.id, {
        endsOn: null,
        pendingAssignment: null
      });
      expect(cleared.endsOn).toBeUndefined();
      expect(cleared.pendingAssignment).toBeUndefined();
      expect(await store.getRevision()).toBe(revAfterCreate + 2);

      // Toggle enabled
      const disabled = await store.setChoreEnabled(created.id, false);
      expect(disabled.enabled).toBe(false);
      expect(await store.getRevision()).toBe(revAfterCreate + 3);

      // Archive and filter via listChores({ includeArchived: false })
      const archived = await store.archiveChore(created.id, '2026-06-15T18:00:00.000Z');
      expect(archived.archivedAt).toBe('2026-06-15T18:00:00.000Z');
      expect(await store.listChores({ includeArchived: false })).toEqual([]);
      expect(await store.listChores({ includeArchived: true })).toHaveLength(1);
      expect(await store.getRevision()).toBe(revAfterCreate + 4);
    });

    it('cleans up pendingAssignment.kidIds when permanently deleting an archived kid', async () => {
      const store = createFamilyStore(getTestFirestore());
      const setup = await seedFamily(store);
      const [riley, sam] = setup.kids;

      const chore = await store.createChore({
        name: 'Take out trash',
        icon: 'trash',
        rewardCents: 50,
        enabled: true,
        mode: 'each',
        kidIds: [sam.id],
        repeat: 'daily',
        days: []
      });
      await store.updateChore(chore.id, {
        pendingAssignment: {
          effectiveFrom: parseLocalDay('2026-06-16'),
          mode: 'race',
          kidIds: [riley.id, sam.id]
        }
      });

      await store.archiveKid(riley.id, '2026-06-15T15:00:00.000Z');
      await store.permanentlyDeleteArchivedKid(riley.id);

      const remaining = await store.getChore(chore.id);
      expect(remaining).not.toBeNull();
      expect(remaining?.pendingAssignment).toEqual({
        effectiveFrom: '2026-06-16',
        mode: 'each',
        kidIds: [sam.id]
      });
    });
  });

  describe('completions lifecycle (each & race modes, undo, send back, re-check)', () => {
    it('submits with deterministic IDs, snapshots rewardCents, handles undo, sendBack, and re-submit', async () => {
      const store = createFamilyStore(getTestFirestore());
      const setup = await seedFamily(store);
      const [riley, sam] = setup.kids;
      const day = parseLocalDay('2026-06-15');

      const chore = await store.createChore({
        name: 'Make bed',
        icon: 'bed',
        rewardCents: 50,
        enabled: true,
        mode: 'each',
        kidIds: [riley.id, sam.id],
        repeat: 'daily',
        days: []
      });

      const submitted = await store.submitCompletion({
        choreId: chore.id,
        kidId: riley.id,
        date: day,
        submittedAt: '2026-06-15T15:00:00.000Z'
      });
      expect(submitted.id).toBe(
        makeCompletionId({ choreId: chore.id, mode: 'each', kidId: riley.id, date: day })
      );
      expect(submitted.status).toBe('pending');
      expect(submitted.rewardCents).toBe(50);

      // Editing chore reward afterwards does NOT alter the already-submitted completion
      await store.updateChore(chore.id, { rewardCents: 125 });
      expect((await store.getCompletion(submitted.id))?.rewardCents).toBe(50);

      // Duplicate submission while pending is rejected
      await expect(
        store.submitCompletion({
          choreId: chore.id,
          kidId: riley.id,
          date: day,
          submittedAt: '2026-06-15T15:01:00.000Z'
        })
      ).rejects.toMatchObject({ name: 'StoreError', code: 'completion_already_exists' });

      // Query helpers
      expect(await store.listCompletionsForDate(day)).toEqual([submitted]);
      expect(await store.listPendingCompletions()).toEqual([submitted]);
      expect(await store.listPendingCompletions({ kidId: riley.id })).toEqual([submitted]);
      expect(await store.listPendingCompletions({ kidId: sam.id })).toEqual([]);
      expect(await store.listCompletionsForKidOnDate(riley.id, day)).toEqual([submitted]);

      // Another kid cannot undo Riley's pending completion
      await expect(
        store.undoPendingCompletion({ completionId: submitted.id, kidId: sam.id })
      ).rejects.toMatchObject({ name: 'StoreError', code: 'completion_not_owner' });

      // Parent sends back with reason -> Riley can re-submit (picking up current chore reward 125)
      const sentBack = await store.sendBackCompletion({
        completionId: submitted.id,
        decidedBy: setup.parent.id,
        decidedAt: '2026-06-15T15:10:00.000Z',
        reason: 'Pillows still on floor'
      });
      expect(sentBack.status).toBe('sent_back');
      expect(sentBack.reason).toBe('Pillows still on floor');

      // Cannot undo a sent-back completion
      await expect(
        store.undoPendingCompletion({ completionId: submitted.id, kidId: riley.id })
      ).rejects.toMatchObject({ name: 'StoreError', code: 'completion_not_pending' });

      const resubmitted = await store.submitCompletion({
        choreId: chore.id,
        kidId: riley.id,
        date: day,
        submittedAt: '2026-06-15T15:20:00.000Z'
      });
      expect(resubmitted.status).toBe('pending');
      expect(resubmitted.rewardCents).toBe(125);
      expect(resubmitted.reason).toBeUndefined();

      // Riley can undo while pending
      await store.undoPendingCompletion({ completionId: resubmitted.id, kidId: riley.id });
      expect(await store.getCompletion(resubmitted.id)).toBeNull();
    });

    it('enforces First-to-finish (race) atomically across concurrent kids and reopens on undo or sendBack', async () => {
      const store = createFamilyStore(getTestFirestore());
      const setup = await seedFamily(store);
      const [riley, sam] = setup.kids;
      const day = parseLocalDay('2026-06-15');

      const raceChore = await store.createChore({
        name: 'Feed dog',
        icon: 'pet',
        rewardCents: 100,
        enabled: true,
        mode: 'race',
        kidIds: [riley.id, sam.id],
        repeat: 'daily',
        days: []
      });

      const [r1, r2] = await Promise.allSettled([
        store.submitCompletion({
          choreId: raceChore.id,
          kidId: riley.id,
          date: day,
          submittedAt: '2026-06-15T15:00:00.000Z'
        }),
        store.submitCompletion({
          choreId: raceChore.id,
          kidId: sam.id,
          date: day,
          submittedAt: '2026-06-15T15:00:00.000Z'
        })
      ]);

      const winners = [r1, r2].filter((r) => r.status === 'fulfilled');
      const losers = [r1, r2].filter((r) => r.status === 'rejected');
      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(1);
      if (losers[0]?.status === 'rejected') {
        expect(losers[0].reason).toMatchObject({
          name: 'StoreError',
          code: 'completion_already_claimed'
        });
      }

      const winnerCompletion =
        winners[0]?.status === 'fulfilled' ? winners[0].value : (undefined as never);
      expect(winnerCompletion.id).toBe(`${raceChore.id}_race_2026-06-15`);

      const otherKidId = winnerCompletion.kidId === riley.id ? sam.id : riley.id;

      // Send back reopens for sibling to claim!
      await store.sendBackCompletion({
        completionId: winnerCompletion.id,
        decidedBy: setup.parent.id,
        decidedAt: '2026-06-15T15:05:00.000Z',
        reason: 'Bowl still empty'
      });

      const siblingClaim = await store.submitCompletion({
        choreId: raceChore.id,
        kidId: otherKidId,
        date: day,
        submittedAt: '2026-06-15T15:10:00.000Z'
      });
      expect(siblingClaim.id).toBe(`${raceChore.id}_race_2026-06-15`);
      expect(siblingClaim.kidId).toBe(otherKidId);
      expect(siblingClaim.status).toBe('pending');
    });

    it('honors pendingAssignment effectiveFrom and schedule due bounds during submitCompletion', async () => {
      const store = createFamilyStore(getTestFirestore());
      const setup = await seedFamily(store);
      const [riley, sam] = setup.kids;
      const mon = parseLocalDay('2026-06-15');
      const tue = parseLocalDay('2026-06-16');
      const sun = parseLocalDay('2026-06-14');

      const chore = await store.createChore({
        name: 'Pack lunch',
        icon: 'star',
        rewardCents: 50,
        enabled: true,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'weekdays',
        days: [],
        pendingAssignment: {
          effectiveFrom: tue,
          mode: 'race',
          kidIds: [riley.id, sam.id]
        }
      });

      // Sunday is not a weekday -> chore_not_due
      await expect(
        store.submitCompletion({
          choreId: chore.id,
          kidId: riley.id,
          date: sun,
          submittedAt: '2026-06-14T15:00:00.000Z'
        })
      ).rejects.toMatchObject({ name: 'StoreError', code: 'chore_not_due' });

      // Monday: Sam is not yet assigned; Riley submits in each mode
      await expect(
        store.submitCompletion({
          choreId: chore.id,
          kidId: sam.id,
          date: mon,
          submittedAt: '2026-06-15T15:00:00.000Z'
        })
      ).rejects.toMatchObject({ name: 'StoreError', code: 'chore_not_assigned' });

      const monSub = await store.submitCompletion({
        choreId: chore.id,
        kidId: riley.id,
        date: mon,
        submittedAt: '2026-06-15T15:01:00.000Z'
      });
      expect(monSub.id).toBe(`${chore.id}_${riley.id}_${mon}`);
      expect(monSub.mode).toBe('each');

      // Tuesday: pendingAssignment takes effect -> Sam can submit in race mode
      const tueSub = await store.submitCompletion({
        choreId: chore.id,
        kidId: sam.id,
        date: tue,
        submittedAt: '2026-06-16T15:00:00.000Z'
      });
      expect(tueSub.id).toBe(`${chore.id}_race_${tue}`);
      expect(tueSub.mode).toBe('race');
    });
  });

  describe('approveCompletion transactional invariants & idempotency', () => {
    it('atomically approves completion, creates ledger/completion_{id}, updates spendableCents, queues celebration with full Balance, increments rev, and reconciles', async () => {
      const db = getTestFirestore();
      const store = createFamilyStore(db);
      const setup = await seedFamily(store);
      const [riley] = setup.kids;
      const day = parseLocalDay('2026-06-15');

      // Seed an existing vault + goal + matching ledger entries to verify full Balance celebration math
      await db.doc(`members/${riley.id}`).update({ vaultCents: 200 });
      await db.doc('goals/goal-bike').set({
        kidId: riley.id,
        name: 'Bike',
        targetCents: 1000,
        balanceCents: 300
      });
      await db.doc('ledger/seed_vault').set({
        kidId: riley.id,
        place: 'vault',
        amountCents: 200,
        kind: 'vault_deposit',
        at: '2026-06-14T12:00:00.000Z'
      });
      await db.doc('ledger/seed_goal').set({
        kidId: riley.id,
        place: 'goal',
        goalId: 'goal-bike',
        amountCents: 300,
        kind: 'goal_deposit',
        at: '2026-06-14T12:00:00.000Z'
      });

      const chore = await store.createChore({
        name: 'Dishes',
        icon: 'dishes',
        rewardCents: 75,
        enabled: true,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily',
        days: []
      });

      const submitted = await store.submitCompletion({
        choreId: chore.id,
        kidId: riley.id,
        date: day,
        submittedAt: '2026-06-15T15:00:00.000Z'
      });
      const revBefore = (await store.getRevision()) ?? 0;

      const approved = await store.approveCompletion({
        completionId: submitted.id,
        decidedBy: setup.parent.id,
        decidedAt: '2026-06-15T16:00:00.000Z'
      });

      expect(approved.completion.status).toBe('approved');
      expect(approved.completion.decidedBy).toBe(setup.parent.id);
      expect(approved.ledgerEntry).toEqual({
        id: makeCompletionLedgerId(submitted.id),
        kidId: riley.id,
        place: 'spendable',
        amountCents: 75,
        kind: 'chore_reward',
        refId: submitted.id,
        note: 'Dishes',
        by: setup.parent.id,
        at: '2026-06-15T16:00:00.000Z'
      });
      expect(approved.member.spendableCents).toBe(75);
      expect(approved.celebration).toMatchObject({
        kidId: riley.id,
        kind: 'approval',
        payload: {
          source: 'completion',
          refId: submitted.id,
          title: 'Dishes',
          amountCents: 75,
          oldBalanceCents: 500, // 0 spendable + 200 vault + 300 goal
          newBalanceCents: 575
        },
        createdAt: '2026-06-15T16:00:00.000Z'
      });
      expect(await store.getRevision()).toBe(revBefore + 1);

      // Concurrent or repeated approval NEVER pays twice
      await expect(
        store.approveCompletion({
          completionId: submitted.id,
          decidedBy: setup.parent.id,
          decidedAt: '2026-06-15T16:01:00.000Z'
        })
      ).rejects.toMatchObject({ name: 'StoreError', code: 'completion_not_pending' });

      // Full ledger reconciliation passes with zero discrepancies
      const [entries, members, goals] = await Promise.all([
        store.listLedgerEntries(),
        store.listMembers({ includeArchived: true }),
        store.listGoals()
      ]);
      expect(reconcileFamilyLedgers({ entries, members, goals }).ok).toBe(true);
    });

    it('rejects via tx.create idempotency if ledger/completion_{id} already exists even when completion is pending', async () => {
      const db = getTestFirestore();
      const store = createFamilyStore(db);
      const setup = await seedFamily(store);
      const [riley] = setup.kids;
      const day = parseLocalDay('2026-06-15');

      const chore = await store.createChore({
        name: 'Vacuum',
        icon: 'broom',
        rewardCents: 100,
        enabled: true,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily',
        days: []
      });
      const submitted = await store.submitCompletion({
        choreId: chore.id,
        kidId: riley.id,
        date: day,
        submittedAt: '2026-06-15T15:00:00.000Z'
      });

      // Pre-seed the deterministic ledger doc to prove tx.create() aborts cleanly
      await db.doc(`ledger/${makeCompletionLedgerId(submitted.id)}`).set({
        kidId: riley.id,
        place: 'spendable',
        amountCents: 100,
        kind: 'chore_reward',
        at: '2026-06-15T15:30:00.000Z'
      });

      await expect(
        store.approveCompletion({
          completionId: submitted.id,
          decidedBy: setup.parent.id,
          decidedAt: '2026-06-15T16:00:00.000Z'
        })
      ).rejects.toBeInstanceOf(StoreError);

      // Member spendableCents and completion status remained untouched
      expect((await store.getMember(riley.id))?.spendableCents).toBe(0);
      expect((await store.getCompletion(submitted.id))?.status).toBe('pending');
    });

    it('pays exactly once under concurrent approveCompletion and concurrent approveDidRequest calls', async () => {
      const store = createFamilyStore(getTestFirestore());
      const setup = await seedFamily(store);
      const [riley] = setup.kids;
      const day = parseLocalDay('2026-06-15');

      const chore = await store.createChore({
        name: 'Take out trash',
        icon: 'trash',
        rewardCents: 100,
        enabled: true,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily',
        days: []
      });
      const sub = await store.submitCompletion({
        choreId: chore.id,
        kidId: riley.id,
        date: day,
        submittedAt: '2026-06-15T15:00:00.000Z'
      });

      const compResults = await Promise.allSettled([
        store.approveCompletion({
          completionId: sub.id,
          decidedBy: setup.parent.id,
          decidedAt: '2026-06-15T16:00:00.000Z'
        }),
        store.approveCompletion({
          completionId: sub.id,
          decidedBy: setup.parent.id,
          decidedAt: '2026-06-15T16:00:00.000Z'
        })
      ]);
      expect(compResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(compResults.filter((r) => r.status === 'rejected')).toHaveLength(1);

      const didReq = await store.createRequest({
        kidId: riley.id,
        kind: 'did',
        name: 'Cleaned patio',
        icon: 'broom',
        amountCents: 200,
        createdAt: '2026-06-15T16:05:00.000Z'
      });
      const reqResults = await Promise.allSettled([
        store.approveDidRequest({
          requestId: didReq.id,
          decidedBy: setup.parent.id,
          decidedAt: '2026-06-15T16:10:00.000Z'
        }),
        store.approveDidRequest({
          requestId: didReq.id,
          decidedBy: setup.parent.id,
          decidedAt: '2026-06-15T16:10:00.000Z'
        })
      ]);
      expect(reqResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(reqResults.filter((r) => r.status === 'rejected')).toHaveLength(1);

      expect((await store.getMember(riley.id))?.spendableCents).toBe(300);
      expect(await store.listUnseenCelebrationsForKid(riley.id)).toHaveLength(2);
      const [entries, members, goals] = await Promise.all([
        store.listLedgerEntries(),
        store.listMembers({ includeArchived: true }),
        store.listGoals()
      ]);
      expect(reconcileFamilyLedgers({ entries, members, goals }).ok).toBe(true);
    });
  });

  describe('requests lifecycle (create, cancel, reject, approveDidRequest, convertWantRequestToChore)', () => {
    it('creates, lists, cancels (kid-owned only), and rejects requests with rev increments', async () => {
      const store = createFamilyStore(getTestFirestore());
      const setup = await seedFamily(store);
      const [riley, sam] = setup.kids;

      const r1 = await store.createRequest({
        kidId: riley.id,
        kind: 'want',
        name: 'Wash the car',
        icon: 'sparkles',
        amountCents: 300,
        createdAt: '2026-06-15T14:00:00.000Z'
      });
      const r2 = await store.createRequest({
        kidId: sam.id,
        kind: 'did',
        name: 'Pulled weeds',
        icon: 'plant',
        amountCents: 150,
        createdAt: '2026-06-15T14:05:00.000Z'
      });

      expect(await store.getRequest(r1.id)).toEqual(r1);
      expect(await store.listPendingRequests()).toEqual([r1, r2]);
      expect(await store.listPendingRequests({ kidId: riley.id })).toEqual([r1]);
      expect(await store.listRequestsForKid(sam.id)).toEqual([r2]);

      // Sam cannot cancel Riley's request
      await expect(
        store.cancelRequest({
          requestId: r1.id,
          kidId: sam.id,
          decidedAt: '2026-06-15T14:10:00.000Z'
        })
      ).rejects.toMatchObject({ name: 'StoreError', code: 'request_not_owner' });

      // Riley cancels r1
      const revBeforeCancel = (await store.getRevision()) ?? 0;
      const cancelled = await store.cancelRequest({
        requestId: r1.id,
        kidId: riley.id,
        decidedAt: '2026-06-15T14:10:00.000Z'
      });
      expect(cancelled.status).toBe('cancelled');
      expect(await store.getRevision()).toBe(revBeforeCancel + 1);

      // Parent cannot reject an already-cancelled request
      await expect(
        store.rejectRequest({
          requestId: r1.id,
          decidedBy: setup.parent.id,
          decidedAt: '2026-06-15T14:11:00.000Z'
        })
      ).rejects.toMatchObject({ name: 'StoreError', code: 'request_not_pending' });

      // Parent rejects r2
      const rejected = await store.rejectRequest({
        requestId: r2.id,
        decidedBy: setup.parent.id,
        decidedAt: '2026-06-15T14:15:00.000Z'
      });
      expect(rejected.status).toBe('rejected');
      expect(rejected.decidedBy).toBe(setup.parent.id);
      expect(await store.listPendingRequests()).toEqual([]);
      expect(await store.listRequestsForKid(sam.id, { status: 'rejected' })).toEqual([rejected]);
    });

    it('approves a did request atomically with editable approvedAmountCents, tx.create ledger, spendable update, celebration, and idempotency', async () => {
      const db = getTestFirestore();
      const store = createFamilyStore(db);
      const setup = await seedFamily(store);
      const [riley] = setup.kids;

      const didReq = await store.createRequest({
        kidId: riley.id,
        kind: 'did',
        name: 'Organized bookshelf',
        icon: 'book',
        amountCents: 100,
        createdAt: '2026-06-15T14:00:00.000Z'
      });
      const revBefore = (await store.getRevision()) ?? 0;

      // Parent approves with edited amount ($1.50 instead of $1.00)
      const approved = await store.approveDidRequest({
        requestId: didReq.id,
        decidedBy: setup.parent.id,
        decidedAt: '2026-06-15T14:30:00.000Z',
        approvedAmountCents: 150
      });

      expect(approved.request.status).toBe('approved');
      expect(approved.request.approvedAmountCents).toBe(150);
      expect(approved.ledgerEntry).toEqual({
        id: makeRequestLedgerId(didReq.id),
        kidId: riley.id,
        place: 'spendable',
        amountCents: 150,
        kind: 'request_reward',
        refId: didReq.id,
        note: 'Organized bookshelf',
        by: setup.parent.id,
        at: '2026-06-15T14:30:00.000Z'
      });
      expect(approved.member.spendableCents).toBe(150);
      expect(approved.celebration).toMatchObject({
        kidId: riley.id,
        kind: 'approval',
        payload: {
          source: 'request',
          refId: didReq.id,
          title: 'Organized bookshelf',
          amountCents: 150,
          oldBalanceCents: 0,
          newBalanceCents: 150
        }
      });
      expect(await store.getRevision()).toBe(revBefore + 1);

      // Re-approving fails cleanly
      await expect(
        store.approveDidRequest({
          requestId: didReq.id,
          decidedBy: setup.parent.id,
          decidedAt: '2026-06-15T14:31:00.000Z'
        })
      ).rejects.toMatchObject({ name: 'StoreError', code: 'request_not_pending' });

      // Pre-existing ledger/request_{id} aborts transaction via tx.create
      const didReq2 = await store.createRequest({
        kidId: riley.id,
        kind: 'did',
        name: 'Swept porch',
        icon: 'broom',
        amountCents: 75,
        createdAt: '2026-06-15T14:35:00.000Z'
      });
      await db.doc(`ledger/${makeRequestLedgerId(didReq2.id)}`).set({
        kidId: riley.id,
        place: 'spendable',
        amountCents: 75,
        kind: 'request_reward',
        at: '2026-06-15T14:36:00.000Z'
      });
      await expect(
        store.approveDidRequest({
          requestId: didReq2.id,
          decidedBy: setup.parent.id,
          decidedAt: '2026-06-15T14:37:00.000Z'
        })
      ).rejects.toMatchObject({ name: 'StoreError', code: 'ledger_entry_already_exists' });
      expect((await store.getMember(riley.id))?.spendableCents).toBe(150);
      expect((await store.getRequest(didReq2.id))?.status).toBe('pending');
    });

    it('converts a want request into a chore atomically and rejects wrong request kinds', async () => {
      const store = createFamilyStore(getTestFirestore());
      const setup = await seedFamily(store);
      const [riley] = setup.kids;

      const wantReq = await store.createRequest({
        kidId: riley.id,
        kind: 'want',
        name: 'Wash windows',
        icon: 'sparkles',
        amountCents: 200,
        createdAt: '2026-06-15T14:00:00.000Z'
      });

      // Cannot approveDidRequest on a 'want' request
      await expect(
        store.approveDidRequest({
          requestId: wantReq.id,
          decidedBy: setup.parent.id,
          decidedAt: '2026-06-15T14:05:00.000Z'
        })
      ).rejects.toMatchObject({ name: 'StoreError', code: 'request_wrong_kind' });

      const revBefore = (await store.getRevision()) ?? 0;
      const converted = await store.convertWantRequestToChore({
        requestId: wantReq.id,
        decidedBy: setup.parent.id,
        decidedAt: '2026-06-15T14:10:00.000Z',
        chore: {
          name: 'Wash windows',
          icon: 'sparkles',
          rewardCents: 200,
          enabled: true,
          mode: 'each',
          kidIds: [riley.id],
          repeat: 'once',
          days: [],
          onceOn: parseLocalDay('2026-06-16')
        }
      });

      expect(converted.request.status).toBe('approved');
      expect(converted.request.createdChoreId).toBe(converted.chore.id);
      expect(converted.chore.onceOn).toBe('2026-06-16');
      expect(await store.getChore(converted.chore.id)).toEqual(converted.chore);
      expect(await store.getRevision()).toBe(revBefore + 1);
    });
  });

  describe('celebrations, ledger/goals queries, and exportAllFamilyData', () => {
    it('lists unseen celebrations per kid, marks seen atomically without touching other kids, filters ledger/goals, and exports Phase 2 records cleanly', async () => {
      const db = getTestFirestore();
      const store = createFamilyStore(db);
      const setup = await seedFamily(store);
      const [riley, sam] = setup.kids;
      const day = parseLocalDay('2026-06-15');

      const chore = await store.createChore({
        name: 'Fold laundry',
        icon: 'laundry',
        rewardCents: 50,
        enabled: true,
        mode: 'each',
        kidIds: [riley.id, sam.id],
        repeat: 'daily',
        days: [],
        pendingAssignment: {
          effectiveFrom: parseLocalDay('2026-06-16'),
          mode: 'race',
          kidIds: [riley.id, sam.id]
        }
      });

      const rileySub = await store.submitCompletion({
        choreId: chore.id,
        kidId: riley.id,
        date: day,
        submittedAt: '2026-06-15T15:00:00.000Z'
      });
      const samSub = await store.submitCompletion({
        choreId: chore.id,
        kidId: sam.id,
        date: day,
        submittedAt: '2026-06-15T15:01:00.000Z'
      });

      const rileyApproved = await store.approveCompletion({
        completionId: rileySub.id,
        decidedBy: setup.parent.id,
        decidedAt: '2026-06-15T16:00:00.000Z'
      });
      const samApproved = await store.approveCompletion({
        completionId: samSub.id,
        decidedBy: setup.parent.id,
        decidedAt: '2026-06-15T16:01:00.000Z'
      });

      const rileyDid = await store.createRequest({
        kidId: riley.id,
        kind: 'did',
        name: 'Helped cook dinner',
        icon: 'star',
        amountCents: 100,
        createdAt: '2026-06-15T17:00:00.000Z'
      });
      const rileyDidApproved = await store.approveDidRequest({
        requestId: rileyDid.id,
        decidedBy: setup.parent.id,
        decidedAt: '2026-06-15T17:10:00.000Z'
      });

      // Riley has 2 unseen celebrations ordered by createdAt; Sam has 1
      const rileyUnseen = await store.listUnseenCelebrationsForKid(riley.id);
      expect(rileyUnseen.map((c) => c.id)).toEqual([
        rileyApproved.celebration.id,
        rileyDidApproved.celebration.id
      ]);

      // Attempt to mark both Riley's first celebration and Sam's celebration as Riley -> only Riley's is updated
      const revBeforeSeen = (await store.getRevision()) ?? 0;
      const marked = await store.markCelebrationsSeen(
        riley.id,
        [rileyApproved.celebration.id, samApproved.celebration.id],
        '2026-06-15T18:00:00.000Z'
      );
      expect(marked).toBe(1);
      expect(await store.getRevision()).toBe(revBeforeSeen + 1);

      expect((await store.listUnseenCelebrationsForKid(riley.id)).map((c) => c.id)).toEqual([
        rileyDidApproved.celebration.id
      ]);
      expect((await store.listUnseenCelebrationsForKid(sam.id)).map((c) => c.id)).toEqual([
        samApproved.celebration.id
      ]);

      // Ledger query filters and limit
      const rileyLedger = await store.listLedgerEntries({ kidId: riley.id });
      expect(rileyLedger).toHaveLength(2);
      expect(rileyLedger[0].id).toBe(rileyDidApproved.ledgerEntry.id); // newest first
      expect(await store.listLedgerEntries({ kidId: riley.id, limit: 1 })).toHaveLength(1);

      // Goals query with includeArchived filter
      await db.doc('goals/g-active').set({
        kidId: riley.id,
        name: 'Lego',
        targetCents: 2000,
        balanceCents: 0
      });
      await db.doc('goals/g-archived').set({
        kidId: riley.id,
        name: 'Old Toy',
        targetCents: 500,
        balanceCents: 0,
        archivedAt: '2026-06-10T00:00:00.000Z'
      });
      expect(await store.listGoals({ kidId: riley.id, includeArchived: true })).toHaveLength(2);
      expect(await store.listGoals({ kidId: riley.id, includeArchived: false })).toHaveLength(1);

      // Reconciliation checks out across the whole family
      const [allLedger, allMembers, allGoals] = await Promise.all([
        store.listLedgerEntries(),
        store.listMembers({ includeArchived: true }),
        store.listGoals()
      ]);
      expect(
        reconcileFamilyLedgers({ entries: allLedger, members: allMembers, goals: allGoals }).ok
      ).toBe(true);

      // exportAllFamilyData includes pendingAssignment and all Phase 2 collections
      const exported = await store.exportAllFamilyData();
      expect(exported.chores[0]?.pendingAssignment).toEqual({
        effectiveFrom: '2026-06-16',
        mode: 'race',
        kidIds: [riley.id, sam.id]
      });
      expect(exported.completions).toHaveLength(2);
      expect(exported.requests).toHaveLength(1);
      expect(exported.ledger).toHaveLength(3);
      expect(exported.celebrations).toHaveLength(3);
      expect(exported.goals).toHaveLength(2);
    });

    it('orders same-timestamp unseen approval celebrations by balance progression rather than document ID', async () => {
      const db = getTestFirestore();
      const store = createFamilyStore(db);
      const setup = await seedFamily(store);
      const [riley] = setup.kids;
      const day = parseLocalDay('2026-06-15');

      const trash = await store.createChore({
        name: 'Take out trash',
        icon: 'trash',
        rewardCents: 75,
        enabled: true,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily',
        days: []
      });
      const sweep = await store.createChore({
        name: 'Sweep porch',
        icon: 'broom',
        rewardCents: 50,
        enabled: true,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily',
        days: []
      });

      const comp1 = await store.submitCompletion({
        choreId: trash.id,
        kidId: riley.id,
        date: day,
        submittedAt: '2026-06-15T10:00:00.000Z'
      });
      const comp2 = await store.submitCompletion({
        choreId: sweep.id,
        kidId: riley.id,
        date: day,
        submittedAt: '2026-06-15T10:01:00.000Z'
      });

      const batchDecidedAt = '2026-06-15T12:00:00.000Z';
      await store.approveCompletion({
        completionId: comp1.id,
        decidedBy: setup.parent.id,
        decidedAt: batchDecidedAt,
        celebrationId: 'cel-z-first'
      });
      await store.approveCompletion({
        completionId: comp2.id,
        decidedBy: setup.parent.id,
        decidedAt: batchDecidedAt,
        celebrationId: 'cel-a-second'
      });

      const unseen = await store.listUnseenCelebrationsForKid(riley.id);
      expect(unseen.map((c) => c.id)).toEqual(['cel-z-first', 'cel-a-second']);
      expect(unseen[0]?.kind === 'approval' ? unseen[0].payload.oldBalanceCents : -1).toBe(0);
      expect(unseen[1]?.kind === 'approval' ? unseen[1].payload.newBalanceCents : -1).toBe(125);
    });

    it('rejects approveCompletion and sendBackCompletion with completion_stale when submission version or race owner changed', async () => {
      const db = getTestFirestore();
      const store = createFamilyStore(db);
      const setup = await seedFamily(store);
      const [riley, sam] = setup.kids;
      const day = parseLocalDay('2026-06-15');

      const raceChore = await store.createChore({
        name: 'Empty dishwasher',
        icon: 'dishes',
        rewardCents: 100,
        enabled: true,
        mode: 'race',
        kidIds: [riley.id, sam.id],
        repeat: 'daily',
        days: []
      });

      // Riley submits, then undoes, then Sam claims the same deterministic race completion ID
      const rileyComp = await store.submitCompletion({
        choreId: raceChore.id,
        kidId: riley.id,
        date: day,
        submittedAt: '2026-06-15T10:00:00.000Z'
      });
      await store.undoPendingCompletion({ completionId: rileyComp.id, kidId: riley.id });
      const samComp = await store.submitCompletion({
        choreId: raceChore.id,
        kidId: sam.id,
        date: day,
        submittedAt: '2026-06-15T10:02:00.000Z'
      });
      expect(samComp.id).toBe(rileyComp.id);

      // Delayed approve bound to Riley's reviewed snapshot must fail with completion_stale
      await expect(
        store.approveCompletion({
          completionId: rileyComp.id,
          decidedBy: setup.parent.id,
          decidedAt: '2026-06-15T10:03:00.000Z',
          expectedSubmittedAt: rileyComp.submittedAt,
          expectedKidId: riley.id
        })
      ).rejects.toMatchObject({
        name: 'StoreError',
        code: 'completion_stale'
      });

      // Delayed sendBack bound to Riley's reviewed snapshot must also fail with completion_stale
      await expect(
        store.sendBackCompletion({
          completionId: rileyComp.id,
          decidedBy: setup.parent.id,
          decidedAt: '2026-06-15T10:03:00.000Z',
          reason: 'Missed glasses',
          expectedSubmittedAt: rileyComp.submittedAt,
          expectedKidId: riley.id
        })
      ).rejects.toMatchObject({
        name: 'StoreError',
        code: 'completion_stale'
      });

      // Sam's completion remains pending and neither kid was paid
      const current = await store.getCompletion(samComp.id);
      expect(current).toMatchObject({
        id: samComp.id,
        kidId: sam.id,
        status: 'pending',
        submittedAt: '2026-06-15T10:02:00.000Z'
      });
      expect((await store.getMember(riley.id))?.spendableCents).toBe(0);
      expect((await store.getMember(sam.id))?.spendableCents).toBe(0);
      expect(await store.listLedgerEntries()).toEqual([]);

      // Approving with Sam's matching version succeeds and pays Sam
      const approved = await store.approveCompletion({
        completionId: samComp.id,
        decidedBy: setup.parent.id,
        decidedAt: '2026-06-15T10:04:00.000Z',
        expectedSubmittedAt: samComp.submittedAt,
        expectedKidId: sam.id
      });
      expect(approved.member.id).toBe(sam.id);
      expect(approved.member.spendableCents).toBe(100);
    });
  });
});
