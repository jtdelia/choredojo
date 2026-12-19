import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cloneDefaultBeltLadder,
  DEFAULT_BELT_LADDER,
  parseLocalDay,
  STARTER_CHORE_PRESETS,
  STARTER_HABIT_PRESETS
} from '$lib/server/domain';
import {
  clearEmulators,
  disposeTestAdminApp,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { createFamilyStore, FAMILY_DOC_PATH, StoreError } from './family-store';

describe('Firestore FamilyStore (emulator integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await disposeTestAdminApp();
  });

  describe('family setup, settings, and atomic rev increments', () => {
    it('creates family/main, Parent, Kids, starter chores, starter habits, and binds Parent session in one transaction', async () => {
      const store = createFamilyStore(getTestFirestore());

      const preSetupSession = await store.createSession({
        id: 'sess-1',
        tokenHash: 'tok-hash-1',
        kind: 'parent',
        memberId: null,
        lockedKidId: null,
        activeMemberId: null,
        parentUnlockedAt: null,
        expiresAt: '2026-09-13T12:00:00.000Z',
        lastSeenAt: '2026-06-15T12:00:00.000Z',
        createdAt: '2026-06-15T12:00:00.000Z',
        label: 'Alex Phone'
      });
      expect(preSetupSession.memberId).toBeNull();

      const setupResult = await store.createFamilySetup({
        family: {
          name: 'The Smiths',
          timezone: 'America/Los_Angeles',
          createdAt: '2026-06-15T12:00:00.000Z'
        },
        parent: {
          name: 'Alex',
          email: 'Alex@Example.com',
          color: 'ember',
          avatar: 'A',
          pinHash: '$argon2id$v=19$m=19456,t=2,p=1$salt$parent'
        },
        kids: [
          {
            name: 'Riley',
            age: 9,
            color: 'ocean',
            avatar: '🦖',
            pinHash: '$argon2id$v=19$m=19456,t=2,p=1$salt$riley'
          },
          {
            name: 'Sam',
            color: 'forest',
            avatar: 'S',
            pinHash: '$argon2id$v=19$m=19456,t=2,p=1$salt$sam'
          }
        ],
        starterChores: [STARTER_CHORE_PRESETS[0], STARTER_CHORE_PRESETS[1]],
        starterHabits: [STARTER_HABIT_PRESETS[0], STARTER_HABIT_PRESETS[1]],
        parentSessionTokenHash: 'tok-hash-1'
      });

      expect(setupResult.family).toEqual({
        name: 'The Smiths',
        timezone: 'America/Los_Angeles',
        rev: 1,
        beltLadder: DEFAULT_BELT_LADDER,
        createdAt: '2026-06-15T12:00:00.000Z'
      });
      expect(setupResult.parent.role).toBe('parent');
      expect(setupResult.parent.email).toBe('alex@example.com');
      expect(setupResult.kids).toHaveLength(2);
      expect(setupResult.kids[0].age).toBe(9);
      expect(setupResult.kids[1].age).toBeUndefined();
      expect(setupResult.chores).toHaveLength(2);
      expect(setupResult.chores[0].kidIds).toEqual(setupResult.kids.map((k) => k.id));
      expect(setupResult.habits).toHaveLength(2);
      expect(setupResult.habits[0].starter).toBe(true);

      // Session was bound atomically to the new parent member
      const updatedSession = await store.getSession('tok-hash-1');
      expect(updatedSession?.memberId).toBe(setupResult.parent.id);
      expect(updatedSession?.activeMemberId).toBe(setupResult.parent.id);

      // Revision is readable in a single doc read
      expect(await store.getRevision()).toBe(1);

      // Second setup attempt is rejected atomically
      await expect(
        store.createFamilySetup({
          family: {
            name: 'Duplicate',
            timezone: 'UTC',
            createdAt: '2026-06-15T12:05:00.000Z'
          },
          parent: {
            name: 'Other',
            email: 'other@example.com',
            color: 'ember',
            avatar: 'O',
            pinHash: '$argon2id$v=19$m=19456,t=2,p=1$salt$other'
          },
          kids: []
        })
      ).rejects.toMatchObject({
        name: 'StoreError',
        code: 'family_already_exists'
      });
    });

    it('increments family/main.rev atomically on settings, member, chore, and habit writes', async () => {
      const store = createFamilyStore(getTestFirestore());
      const setup = await store.createFamilySetup({
        family: {
          name: 'The Smiths',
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
        kids: []
      });
      expect(setup.family.rev).toBe(1);

      const customLadder = cloneDefaultBeltLadder().map((step, i) => ({
        ...step,
        minPerfectDays: i * 10
      }));
      const afterSettings = await store.updateFamilySettings({
        timezone: 'America/New_York',
        beltLadder: customLadder,
        lastRolledOverDate: parseLocalDay('2026-06-14')
      });
      expect(afterSettings.rev).toBe(2);
      expect(afterSettings.timezone).toBe('America/New_York');
      expect(afterSettings.beltLadder).toEqual(customLadder);
      expect(afterSettings.lastRolledOverDate).toBe('2026-06-14');

      const kid = await store.createMember({
        role: 'kid',
        name: 'Riley',
        age: 8,
        color: 'ocean',
        avatar: 'R',
        pinHash: 'hash-riley',
        createdAt: '2026-06-15T12:01:00.000Z'
      });
      expect(await store.getRevision()).toBe(3);

      const updatedKid = await store.updateMember(kid.id, {
        name: 'Riley K',
        age: null,
        color: 'teal'
      });
      expect(updatedKid.name).toBe('Riley K');
      expect(updatedKid.age).toBeUndefined();
      expect(updatedKid.color).toBe('teal');
      expect(await store.getRevision()).toBe(4);

      const lockedKid = await store.updateMemberPinLockout(kid.id, {
        pinFails: 5,
        pinLockedUntil: '2026-06-15T12:06:00.000Z',
        pinLockedPermanent: false
      });
      expect(lockedKid.pinFails).toBe(5);
      expect(lockedKid.pinLockedUntil).toBe('2026-06-15T12:06:00.000Z');
      expect(await store.getRevision()).toBe(5);

      await store.createChore({
        name: 'Sweep floor',
        icon: '🧹',
        rewardCents: 75,
        enabled: true,
        mode: 'each',
        kidIds: [kid.id],
        repeat: 'daily',
        days: []
      });
      expect(await store.getRevision()).toBe(6);

      await store.createHabit({
        name: 'Read 20 minutes',
        icon: '📚',
        starter: false
      });
      expect(await store.getRevision()).toBe(7);
    });

    it('reads minimal legacy Phase-0 family/main documents with default beltLadder', async () => {
      await getTestFirestore().doc(FAMILY_DOC_PATH).set({
        name: 'Legacy Family',
        timezone: 'UTC',
        rev: 3
      });

      const store = createFamilyStore(getTestFirestore());
      const family = await store.getFamily();
      expect(family).toEqual({
        name: 'Legacy Family',
        timezone: 'UTC',
        rev: 3,
        beltLadder: DEFAULT_BELT_LADDER
      });
    });
  });

  describe('members, archiving, and permanent archived-kid deletion', () => {
    it('looks up Parents by normalized email and filters archived members', async () => {
      const store = createFamilyStore(getTestFirestore());
      const setup = await store.createFamilySetup({
        family: {
          name: 'The Smiths',
          timezone: 'UTC',
          createdAt: '2026-06-15T12:00:00.000Z'
        },
        parent: {
          name: 'Alex',
          email: 'Alex@Example.com',
          color: 'ember',
          avatar: 'A',
          pinHash: 'hash-a'
        },
        kids: [
          {
            name: 'Riley',
            color: 'ocean',
            avatar: 'R',
            pinHash: 'hash-r'
          }
        ]
      });

      const found = await store.getMemberByEmail('ALEX@example.com');
      expect(found?.id).toBe(setup.parent.id);
      expect(await store.getMemberByEmail('unknown@example.com')).toBeNull();

      const kidId = setup.kids[0].id;
      await store.archiveKid(kidId, '2026-06-16T00:00:00.000Z');

      const activeOnly = await store.listMembers({ includeArchived: false });
      expect(activeOnly.map((m) => m.id)).toEqual([setup.parent.id]);

      const all = await store.listMembers({ includeArchived: true });
      expect(all).toHaveLength(2);
    });

    it('archives a Kid, revokes locked Kid sessions, clears activeMemberId on shared sessions, and refuses to delete non-archived Kids or Parents', async () => {
      const store = createFamilyStore(getTestFirestore());
      const setup = await store.createFamilySetup({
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
          pinHash: 'hash-a'
        },
        kids: [
          { name: 'Riley', color: 'ocean', avatar: 'R', pinHash: 'hash-r' },
          { name: 'Sam', color: 'forest', avatar: 'S', pinHash: 'hash-s' }
        ]
      });

      const rileyId = setup.kids[0].id;

      // Locked kid session for Riley
      await store.createSession({
        id: 'sess-locked-riley',
        tokenHash: 'tok-locked-riley',
        kind: 'kid',
        memberId: null,
        lockedKidId: rileyId,
        activeMemberId: rileyId,
        parentUnlockedAt: null,
        expiresAt: '2026-09-13T12:00:00.000Z',
        lastSeenAt: '2026-06-15T12:00:00.000Z',
        createdAt: '2026-06-15T12:00:00.000Z'
      });

      // Parent phone currently viewing Riley
      await store.createSession({
        id: 'sess-parent-phone',
        tokenHash: 'tok-parent-phone',
        kind: 'parent',
        memberId: setup.parent.id,
        lockedKidId: null,
        activeMemberId: rileyId,
        parentUnlockedAt: null,
        expiresAt: '2026-09-13T12:00:00.000Z',
        lastSeenAt: '2026-06-15T12:00:00.000Z',
        createdAt: '2026-06-15T12:00:00.000Z'
      });

      // Cannot delete before archiving
      await expect(store.permanentlyDeleteArchivedKid(rileyId)).rejects.toMatchObject({
        name: 'StoreError',
        code: 'member_not_archived'
      });

      // Cannot archive or delete a parent
      await expect(
        store.archiveKid(setup.parent.id, '2026-06-16T00:00:00.000Z')
      ).rejects.toMatchObject({
        name: 'StoreError',
        code: 'member_not_kid'
      });

      const archived = await store.archiveKid(rileyId, '2026-06-16T00:00:00.000Z');
      expect(archived.archivedAt).toBe('2026-06-16T00:00:00.000Z');

      // Locked session was revoked; parent phone switched back to parent
      expect(await store.getSession('tok-locked-riley')).toBeNull();
      expect((await store.getSession('tok-parent-phone'))?.activeMemberId).toBe(setup.parent.id);
    });

    it('permanently deletes an archived Kid across every kid-owned collection while preserving siblings', async () => {
      const db = getTestFirestore();
      const store = createFamilyStore(db);

      const setup = await store.createFamilySetup({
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
          pinHash: 'hash-a'
        },
        kids: [
          { name: 'Riley', color: 'ocean', avatar: 'R', pinHash: 'hash-r' },
          { name: 'Sam', color: 'forest', avatar: 'S', pinHash: 'hash-s' }
        ]
      });

      const rileyId = setup.kids[0].id;
      const samId = setup.kids[1].id;

      // Seed records across every kid-owned collection for both Riley and Sam
      const soloChore = await store.createChore({
        name: 'Riley solo chore',
        icon: '🧹',
        rewardCents: 50,
        enabled: true,
        mode: 'each',
        kidIds: [rileyId],
        repeat: 'daily',
        days: []
      });
      const sharedChore = await store.createChore({
        name: 'Shared race chore',
        icon: '🧽',
        rewardCents: 100,
        enabled: true,
        mode: 'race',
        kidIds: [rileyId, samId],
        repeat: 'daily',
        days: []
      });

      await Promise.all([
        db.doc(`completions/${soloChore.id}_${rileyId}_2026-06-15`).set({
          choreId: soloChore.id,
          kidId: rileyId,
          date: '2026-06-15',
          status: 'approved'
        }),
        db.doc(`completions/${sharedChore.id}_${samId}_2026-06-15`).set({
          choreId: sharedChore.id,
          kidId: samId,
          date: '2026-06-15',
          status: 'approved'
        }),
        db.doc('requests/req-riley').set({ kidId: rileyId, name: 'Wash car' }),
        db.doc('requests/req-sam').set({ kidId: samId, name: 'Mow lawn' }),
        db.doc('cashouts/co-riley').set({ kidId: rileyId, amountCents: 500 }),
        db.doc('cashouts/co-sam').set({ kidId: samId, amountCents: 300 }),
        db.doc('goals/goal-riley').set({ kidId: rileyId, name: 'Bike' }),
        db.doc('goals/goal-sam').set({ kidId: samId, name: 'Lego' }),
        // habitChecks & days using composite ID prefix without kidId field (Spec 5.1) AND with kidId field
        db.doc(`habitChecks/${rileyId}_h1_2026-06-15`).set({
          checkedAt: '2026-06-15T12:00:00.000Z',
          checkedBy: rileyId
        }),
        db.doc(`habitChecks/${samId}_h1_2026-06-15`).set({
          checkedAt: '2026-06-15T12:00:00.000Z',
          checkedBy: samId
        }),
        db.doc('ledger/completion_riley_1').set({ kidId: rileyId, amountCents: 50 }),
        db.doc('ledger/completion_sam_1').set({ kidId: samId, amountCents: 100 }),
        db.doc(`days/${rileyId}_2026-06-15`).set({ due: 1, done: 1, perfect: true }),
        db.doc(`days/${samId}_2026-06-15`).set({ due: 1, done: 1, perfect: true }),
        db.doc('celebrations/cel-riley').set({ kidId: rileyId, kind: 'approval' }),
        db.doc('celebrations/cel-sam').set({ kidId: samId, kind: 'approval' }),
        store.createDeviceLink({
          codeHash: 'link-riley',
          lockedKidId: rileyId,
          expiresAt: '2026-06-15T12:10:00.000Z',
          createdAt: '2026-06-15T12:00:00.000Z',
          createdBy: setup.parent.id
        }),
        store.createDeviceLink({
          codeHash: 'link-sam',
          lockedKidId: samId,
          expiresAt: '2026-06-15T12:10:00.000Z',
          createdAt: '2026-06-15T12:00:00.000Z',
          createdBy: setup.parent.id
        })
      ]);

      await store.archiveKid(rileyId, '2026-06-16T00:00:00.000Z');
      // Also create a stale session referencing rileyId to verify deletion cleanup
      await store.createSession({
        id: 'sess-riley-stale',
        tokenHash: 'tok-riley-stale',
        kind: 'kid',
        memberId: null,
        lockedKidId: rileyId,
        activeMemberId: rileyId,
        parentUnlockedAt: null,
        expiresAt: '2026-09-13T12:00:00.000Z',
        lastSeenAt: '2026-06-15T12:00:00.000Z',
        createdAt: '2026-06-15T12:00:00.000Z'
      });

      const revBeforeDelete = await store.getRevision();
      await store.permanentlyDeleteArchivedKid(rileyId);

      // Rev incremented
      expect(await store.getRevision()).toBe((revBeforeDelete ?? 0) + 1);

      // Riley's member doc and all kid-owned docs are gone
      expect(await store.getMember(rileyId)).toBeNull();
      expect((await db.doc(`chores/${soloChore.id}`).get()).exists).toBe(false);
      expect((await db.doc(`completions/${soloChore.id}_${rileyId}_2026-06-15`).get()).exists).toBe(
        false
      );
      expect((await db.doc('requests/req-riley').get()).exists).toBe(false);
      expect((await db.doc('cashouts/co-riley').get()).exists).toBe(false);
      expect((await db.doc('goals/goal-riley').get()).exists).toBe(false);
      expect((await db.doc(`habitChecks/${rileyId}_h1_2026-06-15`).get()).exists).toBe(false);
      expect((await db.doc('ledger/completion_riley_1').get()).exists).toBe(false);
      expect((await db.doc(`days/${rileyId}_2026-06-15`).get()).exists).toBe(false);
      expect((await db.doc('celebrations/cel-riley').get()).exists).toBe(false);
      expect(await store.getSession('tok-riley-stale')).toBeNull();
      expect(await store.getDeviceLink('link-riley')).toBeNull();

      // Shared chore stays for Sam and drops 'race' mode to 'each' with 1 kid left
      const remainingChores = await store.listChores();
      expect(remainingChores).toHaveLength(1);
      expect(remainingChores[0].id).toBe(sharedChore.id);
      expect(remainingChores[0].kidIds).toEqual([samId]);
      expect(remainingChores[0].mode).toBe('each');

      // Sam's records are completely intact
      expect(await store.getMember(samId)).not.toBeNull();
      expect((await db.doc(`completions/${sharedChore.id}_${samId}_2026-06-15`).get()).exists).toBe(
        true
      );
      expect((await db.doc('requests/req-sam').get()).exists).toBe(true);
      expect((await db.doc('cashouts/co-sam').get()).exists).toBe(true);
      expect((await db.doc('goals/goal-sam').get()).exists).toBe(true);
      expect((await db.doc(`habitChecks/${samId}_h1_2026-06-15`).get()).exists).toBe(true);
      expect((await db.doc('ledger/completion_sam_1').get()).exists).toBe(true);
      expect((await db.doc(`days/${samId}_2026-06-15`).get()).exists).toBe(true);
      expect((await db.doc('celebrations/cel-sam').get()).exists).toBe(true);
      expect(await store.getDeviceLink('link-sam')).not.toBeNull();
    });
  });

  describe('sessions and single-use device links', () => {
    it('creates, updates, lists, replaces, and deletes sessions by tokenHash or public id', async () => {
      const store = createFamilyStore(getTestFirestore());
      const familyRef = getTestFirestore().doc(FAMILY_DOC_PATH);
      await familyRef.set({ rev: 1 });

      const created = await store.createSession({
        id: 'dev-1',
        tokenHash: 'hash-1',
        kind: 'parent',
        memberId: 'parent-1',
        lockedKidId: null,
        activeMemberId: 'parent-1',
        parentUnlockedAt: null,
        expiresAt: '2026-09-13T12:00:00.000Z',
        lastSeenAt: '2026-06-15T12:00:00.000Z',
        createdAt: '2026-06-15T12:00:00.000Z',
        label: 'Parent iPhone'
      });

      expect((await familyRef.get()).data()?.rev).toBe(2);
      await store.updateSession('hash-1', {
        lastSeenAt: '2026-06-15T12:01:00.000Z',
        expiresAt: '2026-09-13T12:01:00.000Z'
      });
      expect((await familyRef.get()).data()?.rev).toBe(2);
      expect(await store.getSession('hash-1')).toEqual({
        ...created,
        lastSeenAt: '2026-06-15T12:01:00.000Z',
        expiresAt: '2026-09-13T12:01:00.000Z'
      });
      expect(await store.getSessionById('dev-1')).toEqual(await store.getSession('hash-1'));
      expect(await store.listSessions()).toHaveLength(1);

      const updated = await store.updateSession('hash-1', {
        activeMemberId: 'kid-1',
        lastSeenAt: '2026-06-15T12:30:00.000Z',
        expiresAt: '2026-09-13T12:30:00.000Z'
      });
      expect((await familyRef.get()).data()?.rev).toBe(3);
      expect(updated?.activeMemberId).toBe('kid-1');
      expect(updated?.lastSeenAt).toBe('2026-06-15T12:30:00.000Z');

      // Replace parent session with board session atomically
      const board = await store.replaceSession('hash-1', {
        id: 'dev-board',
        tokenHash: 'hash-board',
        kind: 'board',
        memberId: null,
        lockedKidId: null,
        activeMemberId: null,
        parentUnlockedAt: null,
        expiresAt: '2026-09-13T12:35:00.000Z',
        lastSeenAt: '2026-06-15T12:35:00.000Z',
        createdAt: '2026-06-15T12:35:00.000Z',
        label: 'Fridge Tablet'
      });
      expect((await familyRef.get()).data()?.rev).toBe(4);
      expect(board.kind).toBe('board');
      expect(await store.getSession('hash-1')).toBeNull();
      expect(await store.getSession('hash-board')).toEqual(board);

      // Delete by public session ID
      expect(await store.deleteSessionById('dev-board')).toBe(true);
      expect((await familyRef.get()).data()?.rev).toBe(5);
      expect(await store.deleteSessionById('dev-board')).toBe(false);
      expect(await store.listSessions()).toEqual([]);
    });

    it('redeems a device link code atomically once, revokes prior session, and rejects reused or expired codes', async () => {
      const store = createFamilyStore(getTestFirestore());
      const familyRef = getTestFirestore().doc(FAMILY_DOC_PATH);
      await familyRef.set({ rev: 1 });

      await store.createSession({
        id: 'old-parent',
        tokenHash: 'old-parent-hash',
        kind: 'parent',
        memberId: 'parent-1',
        lockedKidId: null,
        activeMemberId: 'parent-1',
        parentUnlockedAt: null,
        expiresAt: '2026-09-13T12:00:00.000Z',
        lastSeenAt: '2026-06-15T12:00:00.000Z',
        createdAt: '2026-06-15T12:00:00.000Z'
      });

      await store.createDeviceLink({
        codeHash: 'code-hash-valid',
        lockedKidId: 'kid-1',
        expiresAt: '2026-06-15T12:10:00.000Z',
        createdAt: '2026-06-15T12:00:00.000Z',
        createdBy: 'parent-1'
      });

      expect((await familyRef.get()).data()?.rev).toBe(3);

      const redeemed = await store.redeemDeviceLink({
        codeHash: 'code-hash-valid',
        nowIso: '2026-06-15T12:05:00.000Z',
        revokeSessionTokenHash: 'old-parent-hash',
        newSession: {
          id: 'kid-dev-1',
          tokenHash: 'kid-tok-hash-1',
          kind: 'kid',
          memberId: null,
          lockedKidId: 'kid-1',
          activeMemberId: 'kid-1',
          parentUnlockedAt: null,
          expiresAt: '2026-09-13T12:05:00.000Z',
          lastSeenAt: '2026-06-15T12:05:00.000Z',
          createdAt: '2026-06-15T12:05:00.000Z'
        }
      });

      expect((await familyRef.get()).data()?.rev).toBe(4);
      expect(redeemed.link.usedAt).toBe('2026-06-15T12:05:00.000Z');
      expect(redeemed.session.kind).toBe('kid');
      expect(await store.getSession('old-parent-hash')).toBeNull();
      expect(await store.getSession('kid-tok-hash-1')).toEqual(redeemed.session);

      // Reusing the same code fails with device_link_used
      await expect(
        store.redeemDeviceLink({
          codeHash: 'code-hash-valid',
          nowIso: '2026-06-15T12:06:00.000Z',
          newSession: {
            id: 'kid-dev-2',
            tokenHash: 'kid-tok-hash-2',
            kind: 'kid',
            memberId: null,
            lockedKidId: 'kid-1',
            activeMemberId: 'kid-1',
            parentUnlockedAt: null,
            expiresAt: '2026-09-13T12:06:00.000Z',
            lastSeenAt: '2026-06-15T12:06:00.000Z',
            createdAt: '2026-06-15T12:06:00.000Z'
          }
        })
      ).rejects.toMatchObject({
        name: 'StoreError',
        code: 'device_link_used'
      });

      // Expired code fails with device_link_expired
      await store.createDeviceLink({
        codeHash: 'code-hash-expired',
        lockedKidId: null,
        expiresAt: '2026-06-15T12:10:00.000Z',
        createdAt: '2026-06-15T12:00:00.000Z',
        createdBy: 'parent-1'
      });

      await expect(
        store.redeemDeviceLink({
          codeHash: 'code-hash-expired',
          nowIso: '2026-06-15T12:10:00.000Z',
          newSession: {
            id: 'kid-dev-3',
            tokenHash: 'kid-tok-hash-3',
            kind: 'kid',
            memberId: null,
            lockedKidId: null,
            activeMemberId: null,
            parentUnlockedAt: null,
            expiresAt: '2026-09-13T12:10:00.000Z',
            lastSeenAt: '2026-06-15T12:10:00.000Z',
            createdAt: '2026-06-15T12:10:00.000Z'
          }
        })
      ).rejects.toBeInstanceOf(StoreError);
    });
  });

  describe('JSON export read-all-family-data', () => {
    it('reads family/main and all collections into a structured snapshot', async () => {
      const db = getTestFirestore();
      const store = createFamilyStore(db);

      const setup = await store.createFamilySetup({
        family: {
          name: 'The Smiths',
          timezone: 'America/Los_Angeles',
          createdAt: '2026-06-15T12:00:00.000Z'
        },
        parent: {
          name: 'Alex',
          email: 'alex@example.com',
          color: 'ember',
          avatar: 'A',
          pinHash: 'hash-a'
        },
        kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pinHash: 'hash-r' }],
        starterChores: [STARTER_CHORE_PRESETS[0]],
        starterHabits: [STARTER_HABIT_PRESETS[0]]
      });

      await db.doc('ledger/entry-1').set({ kidId: setup.kids[0].id, amountCents: 100 });
      await db.doc('jobRuns/rollover_2026-06-14').set({ ranAt: '2026-06-15T00:05:00.000Z' });

      const exported = await store.exportAllFamilyData();
      expect(exported.family?.name).toBe('The Smiths');
      expect(exported.members).toHaveLength(2);
      expect(exported.chores).toHaveLength(1);
      expect(exported.habits).toHaveLength(1);
      expect(exported.ledger).toEqual([
        { id: 'entry-1', kidId: setup.kids[0].id, amountCents: 100 }
      ]);
      expect(exported.jobRuns).toEqual([
        { id: 'rollover_2026-06-14', ranAt: '2026-06-15T00:05:00.000Z' }
      ]);
      expect(exported.completions).toEqual([]);
      expect(exported.requests).toEqual([]);
      expect(exported.cashouts).toEqual([]);
      expect(exported.goals).toEqual([]);
      expect(exported.habitChecks).toEqual([]);
      expect(exported.days).toEqual([]);
      expect(exported.celebrations).toEqual([]);
      expect(exported.sessions).toEqual([]);
      expect(exported.deviceLinks).toEqual([]);
    });

    it('reads all collections inside a single Firestore read-only transaction', async () => {
      const db = getTestFirestore();
      const store = createFamilyStore(db);

      await store.createFamilySetup({
        family: {
          name: 'The Smiths',
          timezone: 'America/Los_Angeles',
          createdAt: '2026-06-15T12:00:00.000Z'
        },
        parent: {
          name: 'Alex',
          email: 'alex@example.com',
          color: 'ember',
          avatar: 'A',
          pinHash: 'hash-a'
        },
        kids: []
      });

      const txSpy = vi.spyOn(db, 'runTransaction');
      try {
        const exported = await store.exportAllFamilyData();
        expect(exported.family?.name).toBe('The Smiths');
        expect(txSpy).toHaveBeenCalledTimes(1);
        expect(txSpy.mock.calls[0]?.[1]).toEqual({ readOnly: true });
      } finally {
        txSpy.mockRestore();
      }
    });
  });

  describe('code review hardening invariants (batch ordering, uniqueness, error hygiene)', () => {
    it('deletes dependent kid records before deleting members/{kidId} in the final batch', async () => {
      const db = getTestFirestore();
      const store = createFamilyStore(db);

      const setup = await store.createFamilySetup({
        family: {
          name: 'The Smiths',
          timezone: 'America/Los_Angeles',
          createdAt: '2026-06-15T12:00:00.000Z'
        },
        parent: {
          name: 'Alex',
          email: 'alex@example.com',
          color: 'ember',
          avatar: 'A',
          pinHash: 'hash-a'
        },
        kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pinHash: 'hash-r' }]
      });
      const kidId = setup.kids[0].id;
      await store.archiveKid(kidId, '2026-06-15T13:00:00.000Z');

      // Seed 460 dependent ledger docs (> MAX_BATCH_OPERATIONS=450) to span multiple batches
      for (let batchIdx = 0; batchIdx < 2; batchIdx++) {
        const seedBatch = db.batch();
        const count = batchIdx === 0 ? 250 : 210;
        for (let i = 0; i < count; i++) {
          seedBatch.set(db.collection('ledger').doc(`entry-${batchIdx}-${i}`), {
            kidId,
            amountCents: 10
          });
        }
        await seedBatch.commit();
      }

      // Spy on batch() to verify members/{kidId} is NOT deleted in batch 0, only in the final batch
      const originalBatch = db.batch.bind(db);
      const deletedPathsPerBatch: string[][] = [];
      const batchSpy = vi.spyOn(db, 'batch').mockImplementation(() => {
        const realBatch = originalBatch();
        const deletedPaths: string[] = [];
        deletedPathsPerBatch.push(deletedPaths);
        const origDelete = realBatch.delete.bind(realBatch);
        realBatch.delete = ((ref: Parameters<typeof realBatch.delete>[0], ...rest: unknown[]) => {
          deletedPaths.push(ref.path);
          return (origDelete as (...args: unknown[]) => typeof realBatch)(ref, ...rest);
        }) as typeof realBatch.delete;
        return realBatch;
      });

      try {
        await store.permanentlyDeleteArchivedKid(kidId);
      } finally {
        batchSpy.mockRestore();
      }

      expect(deletedPathsPerBatch.length).toBeGreaterThanOrEqual(2);
      const memberDocPath = `members/${kidId}`;
      for (let i = 0; i < deletedPathsPerBatch.length - 1; i++) {
        expect(deletedPathsPerBatch[i]).not.toContain(memberDocPath);
      }
      expect(deletedPathsPerBatch[deletedPathsPerBatch.length - 1]).toContain(memberDocPath);

      expect(await store.getMember(kidId)).toBeNull();
      expect((await db.collection('ledger').where('kidId', '==', kidId).get()).empty).toBe(true);
    });

    it('enforces atomic createDeviceLink uniqueness via create() and throws device_link_already_exists on collision', async () => {
      const store = createFamilyStore(getTestFirestore());
      const input = {
        codeHash: 'unique-code-hash-1',
        lockedKidId: null,
        expiresAt: '2026-06-15T12:10:00.000Z',
        createdAt: '2026-06-15T12:00:00.000Z',
        createdBy: 'parent-1'
      };

      const results = await Promise.allSettled([
        store.createDeviceLink(input),
        store.createDeviceLink(input)
      ]);
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      if (rejected[0]?.status === 'rejected') {
        expect(rejected[0].reason).toMatchObject({
          name: 'StoreError',
          code: 'device_link_already_exists'
        });
      }
    });

    it('never leaks tokenHash in invalid session document error messages', async () => {
      const db = getTestFirestore();
      const store = createFamilyStore(db);
      const secretTokenHash = 'super-sensitive-session-token-hash-value';

      await db.collection('sessions').doc(secretTokenHash).set({
        id: 'sess-corrupt',
        kind: 'corrupt-kind'
      });

      await expect(store.getSession(secretTokenHash)).rejects.toThrow(StoreError);
      try {
        await store.getSession(secretTokenHash);
      } catch (err) {
        expect(err instanceof Error ? err.message : '').not.toContain(secretTokenHash);
      }
    });

    it('persists per-Kid allowance settings, clears payday cleanly when Off, bumps rev, and round-trips via exportAllFamilyData', async () => {
      const db = getTestFirestore();
      const store = createFamilyStore(db);

      const setup = await store.createFamilySetup({
        family: {
          name: 'The Smiths',
          timezone: 'America/Los_Angeles',
          createdAt: '2026-06-15T12:00:00.000Z'
        },
        parent: {
          name: 'Alex',
          email: 'alex@example.com',
          color: 'ember',
          avatar: 'A',
          pinHash: '$argon2id$v=19$m=19456,t=2,p=1$salt$parent'
        },
        kids: [
          {
            name: 'Riley',
            color: 'ocean',
            avatar: 'R',
            pinHash: '$argon2id$v=19$m=19456,t=2,p=1$salt$riley'
          }
        ],
        starterChores: [],
        starterHabits: []
      });

      const kidId = setup.kids[0].id;
      expect(setup.kids[0].allowance).toEqual({ cents: 0 });
      expect('payday' in setup.kids[0].allowance).toBe(false);
      expect(await store.getRevision()).toBe(1);

      // Enable allowance: $5.00 every Friday (weekday 5)
      const enabled = await store.updateMember(kidId, {
        allowance: { cents: 500, payday: 5 }
      });
      expect(enabled.allowance).toEqual({ cents: 500, payday: 5 });
      expect(await store.getRevision()).toBe(2);

      const fetchedEnabled = await store.getMember(kidId);
      expect(fetchedEnabled?.allowance).toEqual({ cents: 500, payday: 5 });

      const exportedEnabled = JSON.parse(JSON.stringify(await store.exportAllFamilyData())) as {
        members: Array<{ id: string; allowance: { cents: number; payday?: number } }>;
      };
      expect(exportedEnabled.members.find((m) => m.id === kidId)?.allowance).toEqual({
        cents: 500,
        payday: 5
      });

      // Turn allowance Off with explicit payday: undefined
      const disabled = await store.updateMember(kidId, {
        allowance: { cents: 0, payday: undefined }
      });
      expect(disabled.allowance).toEqual({ cents: 0 });
      expect('payday' in disabled.allowance).toBe(false);
      expect(await store.getRevision()).toBe(3);

      // Raw Firestore document has no allowance.payday field
      const rawSnap = await db.collection('members').doc(kidId).get();
      expect(rawSnap.data()?.allowance).toEqual({ cents: 0 });
      expect('payday' in ((rawSnap.data()?.allowance ?? {}) as Record<string, unknown>)).toBe(
        false
      );

      const exportedDisabled = JSON.parse(JSON.stringify(await store.exportAllFamilyData())) as {
        members: Array<{ id: string; allowance: { cents: number; payday?: number } }>;
      };
      const exportedKid = exportedDisabled.members.find((m) => m.id === kidId);
      expect(exportedKid?.allowance).toEqual({ cents: 0 });
      expect('payday' in (exportedKid?.allowance ?? {})).toBe(false);

      // Defensive codec normalization: zero/negative cents with stray payday reads cleanly as Off
      await db
        .collection('members')
        .doc(kidId)
        .update({
          allowance: { cents: 0, payday: 5 }
        });
      const normalizedOff = await store.getMember(kidId);
      expect(normalizedOff?.allowance).toEqual({ cents: 0 });
      expect('payday' in (normalizedOff?.allowance ?? {})).toBe(false);
    });
  });
});
