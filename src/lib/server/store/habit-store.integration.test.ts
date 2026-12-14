import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_HABITS_PER_KID, STARTER_HABIT_PRESETS } from '$lib/server/domain';
import {
  clearEmulators,
  disposeTestAdminApp,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { createFamilyStore } from './family-store';
import { COLLECTIONS } from './types';

async function seedFamily(options: { includeTwoStarters?: boolean } = {}) {
  const db = getTestFirestore();
  const store = createFamilyStore(db);
  const setup = await store.createFamilySetup({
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
    ],
    starterHabits: options.includeTwoStarters
      ? [STARTER_HABIT_PRESETS[0], STARTER_HABIT_PRESETS[2]]
      : []
  });

  return {
    db,
    store,
    parent: setup.parent,
    riley: setup.kids[0],
    sam: setup.kids[1],
    setupHabits: setup.habits
  };
}

describe('habit-store (emulator integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await disposeTestAdminApp();
  });

  it('seeds missing starter habits idempotently without duplicating existing or resurrecting archived starters', async () => {
    const { store } = await seedFamily({ includeTwoStarters: true });
    expect(await store.getRevision()).toBe(1);
    expect(await store.listHabits()).toHaveLength(2);

    // Seed remaining 6 starters -> total 8, rev bumps once
    const seeded = await store.ensureStarterHabits(STARTER_HABIT_PRESETS);
    expect(seeded).toHaveLength(8);
    expect(seeded.filter((h) => h.starter)).toHaveLength(8);
    expect(new Set(seeded.map((h) => h.name))).toEqual(
      new Set(STARTER_HABIT_PRESETS.map((p) => p.name))
    );
    expect(await store.getRevision()).toBe(2);

    // Second call is a no-op and does NOT bump rev
    const again = await store.ensureStarterHabits(STARTER_HABIT_PRESETS);
    expect(again).toHaveLength(8);
    expect(await store.getRevision()).toBe(2);

    // Archive one starter; calling ensureStarterHabits again must NOT resurrect or duplicate it
    const makeBed = seeded.find((h) => h.name === 'Make bed')!;
    await store.archiveHabit(makeBed.id, '2026-06-15T14:00:00.000Z');
    expect(await store.getRevision()).toBe(3);

    const afterArchiveSeed = await store.ensureStarterHabits(STARTER_HABIT_PRESETS);
    expect(afterArchiveSeed).toHaveLength(8);
    expect(await store.getRevision()).toBe(3);

    const activeHabits = await store.listHabits({ includeArchived: false });
    expect(activeHabits).toHaveLength(7);
    expect(activeHabits.some((h) => h.id === makeBed.id)).toBe(false);

    const allHabits = await store.listHabits({ includeArchived: true });
    expect(allHabits).toHaveLength(8);
    expect(allHabits.find((h) => h.id === makeBed.id)?.archivedAt).toBe('2026-06-15T14:00:00.000Z');
  });

  it('supports custom habit CRUD, archiving without deleting or rewriting past day records, and rev bumps', async () => {
    const { db, store, riley } = await seedFamily();
    expect(await store.getRevision()).toBe(1);

    const custom = await store.createHabit({
      name: 'Practice piano',
      icon: '🎹',
      starter: false
    });
    expect(await store.getRevision()).toBe(2);
    expect(await store.getHabit(custom.id)).toEqual(custom);
    expect(await store.getHabit('missing-habit')).toBeNull();

    // Assign custom habit to Riley
    const updatedRiley = await store.setKidHabits(riley.id, [custom.id]);
    expect(updatedRiley.habitIds).toEqual([custom.id]);
    expect(await store.getRevision()).toBe(3);

    // Seed a historical day record and habitCheck doc referencing this habit
    const pastDayRef = db.collection(COLLECTIONS.days).doc(`${riley.id}_2026-06-14`);
    const pastDayPayload = {
      items: [{ source: 'habit', id: custom.id, name: 'Practice piano', outcome: 'done' }],
      due: 1,
      done: 1,
      perfect: true,
      missedCents: 0
    };
    await pastDayRef.set(pastDayPayload);

    const pastCheckRef = db
      .collection(COLLECTIONS.habitChecks)
      .doc(`${riley.id}_${custom.id}_2026-06-14`);
    const pastCheckPayload = {
      checkedAt: '2026-06-14T19:00:00.000Z',
      checkedBy: riley.id
    };
    await pastCheckRef.set(pastCheckPayload);

    // Archive the habit
    const archived = await store.archiveHabit(custom.id, '2026-06-15T15:00:00.000Z');
    expect(archived.archivedAt).toBe('2026-06-15T15:00:00.000Z');
    expect(await store.getRevision()).toBe(4);

    // Document still exists in Firestore (archived, not deleted)
    const storedAfter = await store.getHabit(custom.id);
    expect(storedAfter?.archivedAt).toBe('2026-06-15T15:00:00.000Z');

    // Removed from active list and freed from Riley's active habitIds
    expect(await store.listHabits({ includeArchived: false })).toEqual([]);
    expect((await store.getMember(riley.id))?.habitIds).toEqual([]);

    // Past day record and habit check are completely untouched
    expect((await pastDayRef.get()).data()).toEqual(pastDayPayload);
    expect((await pastCheckRef.get()).data()).toEqual(pastCheckPayload);

    // Archiving a non-existent habit fails with habit_not_found
    await expect(
      store.archiveHabit('does-not-exist', '2026-06-15T15:05:00.000Z')
    ).rejects.toMatchObject({ name: 'StoreError', code: 'habit_not_found' });
  });

  it('enforces the 6-habit cap, active-habit validation, and member checks on setKidHabits without creating ledger entries', async () => {
    const { store, parent, riley, sam } = await seedFamily();
    const starters = await store.ensureStarterHabits(STARTER_HABIT_PRESETS);
    expect(starters).toHaveLength(8);
    const revBefore = (await store.getRevision())!;

    // Assigning exactly 6 habits succeeds
    const sixIds = starters.slice(0, MAX_HABITS_PER_KID).map((h) => h.id);
    const assignedSix = await store.setKidHabits(riley.id, sixIds);
    expect(assignedSix.habitIds).toEqual(sixIds);
    expect(await store.getRevision()).toBe(revBefore + 1);

    // Assigning 7 habits fails with habit_limit_exceeded and leaves state & rev unchanged
    const sevenIds = starters.slice(0, MAX_HABITS_PER_KID + 1).map((h) => h.id);
    await expect(store.setKidHabits(riley.id, sevenIds)).rejects.toMatchObject({
      name: 'StoreError',
      code: 'habit_limit_exceeded'
    });
    expect((await store.getMember(riley.id))?.habitIds).toEqual(sixIds);
    expect(await store.getRevision()).toBe(revBefore + 1);

    // Assigning a missing habit fails with habit_not_found
    await expect(store.setKidHabits(riley.id, ['missing-id'])).rejects.toMatchObject({
      name: 'StoreError',
      code: 'habit_not_found'
    });

    // Assigning an archived habit fails with habit_archived
    const archivedHabit = await store.archiveHabit(starters[7].id, '2026-06-15T16:00:00.000Z');
    await expect(store.setKidHabits(riley.id, [archivedHabit.id])).rejects.toMatchObject({
      name: 'StoreError',
      code: 'habit_archived'
    });

    // Assigning to a parent, missing member, or archived kid fails
    await expect(store.setKidHabits(parent.id, [starters[0].id])).rejects.toMatchObject({
      name: 'StoreError',
      code: 'member_not_kid'
    });
    await expect(store.setKidHabits('no-such-kid', [starters[0].id])).rejects.toMatchObject({
      name: 'StoreError',
      code: 'member_not_found'
    });
    await store.archiveKid(sam.id, '2026-06-15T16:05:00.000Z');
    await expect(store.setKidHabits(sam.id, [starters[0].id])).rejects.toMatchObject({
      name: 'StoreError',
      code: 'member_archived'
    });

    // Zero ledger entries created across all habit operations
    expect(await store.listLedgerEntries()).toEqual([]);
  });
});
