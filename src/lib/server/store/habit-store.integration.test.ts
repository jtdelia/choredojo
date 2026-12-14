import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  makeHabitCheckId,
  MAX_HABITS_PER_KID,
  parseLocalDay,
  STARTER_HABIT_PRESETS
} from '$lib/server/domain';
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

  it('persists and deletes deterministic habitChecks/{kidId}_{habitId}_{date} docs with range queries, validation, rev bumps, and zero ledger writes', async () => {
    const { db, store, parent, riley, sam } = await seedFamily();
    const starters = await store.ensureStarterHabits(STARTER_HABIT_PRESETS);
    const makeBed = starters[0];
    const feedPet = starters[2];
    const unassignedHabit = starters[1];

    await store.setKidHabits(riley.id, [makeBed.id, feedPet.id]);
    await store.setKidHabits(sam.id, [makeBed.id]);

    const mon = parseLocalDay('2026-06-15');
    const tue = parseLocalDay('2026-06-16');
    const wed = parseLocalDay('2026-06-17');
    const sunPrev = parseLocalDay('2026-06-14');
    const revBefore = (await store.getRevision())!;

    // Check Make bed for Riley on Monday
    const checkedMon = await store.setHabitCheck({
      kidId: riley.id,
      habitId: makeBed.id,
      date: mon,
      checked: true,
      checkedBy: riley.id,
      checkedAt: '2026-06-15T15:00:00.000Z'
    });
    const expectedId = makeHabitCheckId(riley.id, makeBed.id, mon);
    expect(checkedMon).toEqual({
      id: expectedId,
      kidId: riley.id,
      habitId: makeBed.id,
      date: mon,
      checked: true,
      changed: true,
      record: {
        id: expectedId,
        kidId: riley.id,
        habitId: makeBed.id,
        date: mon,
        checkedAt: '2026-06-15T15:00:00.000Z',
        checkedBy: riley.id
      }
    });
    expect(await store.getRevision()).toBe(revBefore + 1);
    expect((await db.collection(COLLECTIONS.habitChecks).doc(expectedId).get()).exists).toBe(true);

    // Re-checking is idempotent and does not bump rev
    const rechecked = await store.setHabitCheck({
      kidId: riley.id,
      habitId: makeBed.id,
      date: mon,
      checked: true,
      checkedBy: riley.id,
      checkedAt: '2026-06-15T15:05:00.000Z'
    });
    expect(rechecked.changed).toBe(false);
    expect(rechecked.checked).toBe(true);
    expect(await store.getRevision()).toBe(revBefore + 1);

    // Check additional days & sibling for range queries
    await store.setHabitCheck({
      kidId: riley.id,
      habitId: feedPet.id,
      date: tue,
      checked: true,
      checkedBy: parent.id,
      checkedAt: '2026-06-16T18:00:00.000Z'
    });
    await store.setHabitCheck({
      kidId: riley.id,
      habitId: makeBed.id,
      date: sunPrev,
      checked: true,
      checkedBy: riley.id,
      checkedAt: '2026-06-14T18:00:00.000Z'
    });
    await store.setHabitCheck({
      kidId: sam.id,
      habitId: makeBed.id,
      date: mon,
      checked: true,
      checkedBy: sam.id,
      checkedAt: '2026-06-15T16:00:00.000Z'
    });

    // Kid-scoped range query excludes previous Sunday and Sam's checks
    const rileyRange = await store.listHabitChecksForKidInRange(riley.id, mon, wed);
    expect(rileyRange.map((c) => c.id)).toEqual([
      makeHabitCheckId(riley.id, makeBed.id, mon),
      makeHabitCheckId(riley.id, feedPet.id, tue)
    ]);

    // Family-wide range query includes both Riley and Sam in Mon..Wed
    const familyRange = await store.listHabitChecksInRange(mon, wed);
    expect(familyRange.map((c) => c.id).sort()).toEqual(
      [
        makeHabitCheckId(riley.id, makeBed.id, mon),
        makeHabitCheckId(riley.id, feedPet.id, tue),
        makeHabitCheckId(sam.id, makeBed.id, mon)
      ].sort()
    );

    // Unchecking deletes deterministic doc and bumps rev
    const revBeforeUncheck = (await store.getRevision())!;
    const unchecked = await store.setHabitCheck({
      kidId: riley.id,
      habitId: makeBed.id,
      date: mon,
      checked: false,
      checkedBy: riley.id,
      checkedAt: '2026-06-15T16:30:00.000Z'
    });
    expect(unchecked).toEqual({
      id: expectedId,
      kidId: riley.id,
      habitId: makeBed.id,
      date: mon,
      checked: false,
      changed: true,
      record: null
    });
    expect(await store.getRevision()).toBe(revBeforeUncheck + 1);
    expect((await db.collection(COLLECTIONS.habitChecks).doc(expectedId).get()).exists).toBe(false);

    // Unchecking already-unchecked doc is idempotent
    const uncheckAgain = await store.setHabitCheck({
      kidId: riley.id,
      habitId: makeBed.id,
      date: mon,
      checked: false,
      checkedBy: riley.id,
      checkedAt: '2026-06-15T16:35:00.000Z'
    });
    expect(uncheckAgain.changed).toBe(false);
    expect(await store.getRevision()).toBe(revBeforeUncheck + 1);

    // Validation: unassigned habit, archived habit, unknown habit, non-kid, archived kid
    await expect(
      store.setHabitCheck({
        kidId: riley.id,
        habitId: unassignedHabit.id,
        date: mon,
        checked: true,
        checkedBy: riley.id,
        checkedAt: '2026-06-15T17:00:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'habit_not_assigned' });

    await expect(
      store.setHabitCheck({
        kidId: riley.id,
        habitId: 'missing-habit',
        date: mon,
        checked: true,
        checkedBy: riley.id,
        checkedAt: '2026-06-15T17:00:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'habit_not_found' });

    await expect(
      store.setHabitCheck({
        kidId: parent.id,
        habitId: makeBed.id,
        date: mon,
        checked: true,
        checkedBy: parent.id,
        checkedAt: '2026-06-15T17:00:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'member_not_kid' });

    await store.archiveHabit(feedPet.id, '2026-06-16T20:00:00.000Z');
    await expect(
      store.setHabitCheck({
        kidId: riley.id,
        habitId: feedPet.id,
        date: tue,
        checked: true,
        checkedBy: riley.id,
        checkedAt: '2026-06-16T20:05:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'habit_archived' });

    await store.archiveKid(sam.id, '2026-06-16T20:10:00.000Z');
    await expect(
      store.setHabitCheck({
        kidId: sam.id,
        habitId: makeBed.id,
        date: mon,
        checked: false,
        checkedBy: parent.id,
        checkedAt: '2026-06-16T20:15:00.000Z'
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'member_archived' });

    // Zero ledger entries
    expect(await store.listLedgerEntries()).toEqual([]);
  });
});
