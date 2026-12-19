import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from './auth';
import {
  BOARD_PARENT_IDLE_TIMEOUT_MS,
  makeHabitCheckId,
  MAX_HABITS_PER_KID,
  parseLocalDay,
  STARTER_HABIT_PRESETS
} from './domain';
import { createFamilyService } from './family-service';
import { COLLECTIONS, createFamilyStore } from './store';
import { createFakeClock } from './testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from './testing/emulators';

const FAST_TEST_PIN_PARAMS = { m: 64, t: 1, p: 1, dkLen: 32 } as const;

async function issueEmulatorGoogleIdToken(params: {
  email: string;
  displayName?: string;
}): Promise<string> {
  const { authHost } = getEmulatorConfig();
  const postBody = new URLSearchParams({
    id_token: JSON.stringify({
      sub: `google-${params.email}`,
      email: params.email,
      email_verified: true,
      name: params.displayName ?? 'Parent User'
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
    throw new Error(`Auth emulator signInWithIdp failed: ${await response.text()}`);
  }
  const data = (await response.json()) as { idToken: string };
  return data.idToken;
}

async function setupHabitsFamily(
  options: {
    now?: string;
    onPastHabitCheckChanged?: Parameters<typeof createFamilyService>[0]['onPastHabitCheckChanged'];
  } = {}
) {
  const clock = createFakeClock(options.now ?? '2026-06-15T16:00:00.000Z');
  const db = getTestFirestore();
  const store = createFamilyStore(db);
  const allowlist = ['mom@family.org'];
  const service = createFamilyService({
    store,
    clock,
    defaultTimezone: 'America/Los_Angeles',
    googleVerifier: createGoogleIdTokenVerifier({
      auth: getTestAuth(),
      allowlist
    }),
    allowlistedParentEmails: allowlist,
    pinHashParams: FAST_TEST_PIN_PARAMS,
    onPastHabitCheckChanged: options.onPastHabitCheckChanged
  });

  const momToken = await issueEmulatorGoogleIdToken({
    email: 'mom@family.org',
    displayName: 'Alex'
  });
  const signedIn = await service.signInWithGoogle(momToken, { label: 'Alex Phone' });
  const setup = await service.completeSetup(signedIn.session, {
    familyName: 'The Dojos',
    timezone: 'America/Los_Angeles',
    parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
    kids: [
      { name: 'Riley', age: 9, color: 'ocean', avatar: '🦖', pin: '4321' },
      { name: 'Sam', age: 7, color: 'forest', avatar: '🦊', pin: '5678' }
    ]
  });

  const linkCode = await service.createDeviceLinkCode(setup.session);
  const kidDevice = await service.redeemDeviceLinkCode(linkCode.code);
  const rileySession = await service.switchProfile(kidDevice.session, setup.kids[0].id, '4321');

  const samLink = await service.createDeviceLinkCode(setup.session, {
    lockedKidId: setup.kids[1].id
  });
  const samDevice = await service.redeemDeviceLinkCode(samLink.code);

  return {
    db,
    store,
    clock,
    service,
    parentSession: setup.session,
    parent: setup.parent,
    riley: setup.kids[0],
    sam: setup.kids[1],
    rileySession,
    samSession: samDevice.session
  };
}

describe('Phase 4 Habits — FamilyService Seam 1 (emulator integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await disposeTestAdminApp();
  });

  it('seeds the 8 starter habits, supports custom habit CRUD, and archives without deleting or rewriting past day records', async () => {
    const { db, store, service, parentSession, riley, rileySession } = await setupHabitsFamily();

    const initialView = await service.getParentHabitsView(parentSession);
    expect(initialView.maxHabitsPerKid).toBe(MAX_HABITS_PER_KID);
    expect(initialView.pool).toHaveLength(8);
    expect(initialView.pool.map((h) => h.name)).toEqual(STARTER_HABIT_PRESETS.map((p) => p.name));
    expect(initialView.selectedKidId).toBe(riley.id);
    expect(initialView.kids.map((k) => k.name)).toEqual(['Riley', 'Sam']);

    const revAfterSeed = (await store.getRevision())!;

    // Add custom habit with curated icon and emoji icon
    const violin = await service.createHabit(parentSession, {
      name: '  Practice violin  ',
      icon: '🎻'
    });
    expect(violin).toMatchObject({
      name: 'Practice violin',
      icon: '🎻',
      starter: false
    });
    expect(await store.getRevision()).toBe(revAfterSeed + 1);

    // Validation failures
    await expect(
      service.createHabit(parentSession, { name: '   ', icon: 'bed' })
    ).rejects.toMatchObject({ code: 'validation_error' });
    await expect(
      service.createHabit(parentSession, { name: 'x'.repeat(61), icon: 'bed' })
    ).rejects.toMatchObject({ code: 'validation_error' });
    await expect(
      service.createHabit(parentSession, { name: 'Stretch', icon: 'not-an-icon' })
    ).rejects.toMatchObject({ code: 'validation_error' });

    // Assign custom habit + Make bed to Riley and confirm Kid Home reflects them
    const makeBed = initialView.pool.find((h) => h.name === 'Make bed')!;
    await service.setKidHabits(parentSession, riley.id, [makeBed.id, violin.id]);

    const kidHome = await service.getKidHomeView(rileySession);
    expect(kidHome.habits.map((h) => h.name)).toEqual(['Make bed', 'Practice violin']);

    // Seed a historical day record referencing the custom habit
    const pastDayRef = db.collection(COLLECTIONS.days).doc(`${riley.id}_2026-06-14`);
    const pastDayData = {
      items: [{ source: 'habit', id: violin.id, name: 'Practice violin', outcome: 'done' }],
      due: 1,
      done: 1,
      perfect: true,
      missedCents: 0
    };
    await pastDayRef.set(pastDayData);

    // Archive both the custom habit and a starter habit
    const archivedViolin = await service.archiveHabit(parentSession, violin.id);
    expect(archivedViolin.archivedAt).toBeDefined();
    await service.archiveHabit(parentSession, makeBed.id);

    // Past day record is untouched and archived habits remain stored in Firestore (not deleted)
    expect((await pastDayRef.get()).data()).toEqual(pastDayData);
    expect((await store.getHabit(violin.id))?.archivedAt).toBeDefined();
    expect((await store.getHabit(makeBed.id))?.archivedAt).toBeDefined();

    // Reloading parent habits view shows 7 active starters and does NOT resurrect archived Make bed
    const afterView = await service.getParentHabitsView(parentSession);
    expect(afterView.pool).toHaveLength(7);
    expect(afterView.pool.some((h) => h.id === makeBed.id || h.id === violin.id)).toBe(false);
    expect(afterView.kidHabits.find((k) => k.kid.id === riley.id)?.habitIds).toEqual([]);

    // Kid Home no longer shows the archived habits
    const kidHomeAfter = await service.getKidHomeView(rileySession);
    expect(kidHomeAfter.habits).toEqual([]);

    // Zero money/ledger movement
    expect(await store.listLedgerEntries()).toEqual([]);
    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });

  it('enforces the 6-habit cap per kid on the server and rejects archived or unknown habits', async () => {
    const { store, service, parentSession, riley } = await setupHabitsFamily();
    const view = await service.getParentHabitsView(parentSession);
    const eightIds = view.pool.map((h) => h.id);
    expect(eightIds).toHaveLength(8);

    // 6 habits succeed (with a duplicate gracefully deduplicated)
    const sixWithDup = [...eightIds.slice(0, 6), eightIds[0]];
    const updated = await service.setKidHabits(parentSession, riley.id, sixWithDup);
    expect(updated.habitIds).toEqual(eightIds.slice(0, 6));

    const refreshed = await service.getParentHabitsView(parentSession, { kidId: riley.id });
    const rileyHabits = refreshed.kidHabits.find((k) => k.kid.id === riley.id)!;
    expect(rileyHabits.count).toBe(6);
    expect(rileyHabits.maxHabits).toBe(6);

    // 7 unique habits rejected with validation_error
    await expect(
      service.setKidHabits(parentSession, riley.id, eightIds.slice(0, 7))
    ).rejects.toMatchObject({ code: 'validation_error' });

    // Existing 6 habits remain unchanged
    expect((await store.getMember(riley.id))?.habitIds).toEqual(eightIds.slice(0, 6));

    // Unknown habit -> not_found; archived habit -> conflict
    await expect(
      service.setKidHabits(parentSession, riley.id, ['missing-habit'])
    ).rejects.toMatchObject({ code: 'not_found' });

    await service.archiveHabit(parentSession, eightIds[7]);
    await expect(
      service.setKidHabits(parentSession, riley.id, [eightIds[7]])
    ).rejects.toMatchObject({ code: 'conflict' });

    // Still zero ledger entries
    expect(await store.listLedgerEntries()).toEqual([]);
  });

  it('supports turn-into-Chore prefill via getHabitForChorePrefill and getParentChoresView', async () => {
    const { store, service, parentSession, riley } = await setupHabitsFamily();
    const habitsView = await service.getParentHabitsView(parentSession);
    const feedPet = habitsView.pool.find((h) => h.name === 'Feed pet')!;

    const prefill = await service.getHabitForChorePrefill(parentSession, feedPet.id, riley.id);
    expect(prefill).toEqual({
      id: feedPet.id,
      name: 'Feed pet',
      icon: feedPet.icon,
      kidId: riley.id,
      kidName: 'Riley'
    });

    const choresView = await service.getParentChoresView(parentSession, {
      kidFilter: riley.id,
      fromHabitId: feedPet.id
    });
    expect(choresView.prefillHabit).toEqual(prefill);

    // Parent creates the paid chore using prefilled values
    const createdChore = await service.createChore(parentSession, {
      name: prefill!.name,
      icon: prefill!.icon,
      rewardCents: 75,
      mode: 'each',
      kidIds: [prefill!.kidId!],
      repeat: 'daily'
    });
    expect(createdChore).toMatchObject({
      name: 'Feed pet',
      icon: feedPet.icon,
      rewardCents: 75,
      kidIds: [riley.id]
    });

    // Habit remains intact in the Family pool and no money moved
    expect((await store.getHabit(feedPet.id))?.archivedAt).toBeUndefined();
    expect(await store.listLedgerEntries()).toEqual([]);

    // Archived habit yields null prefill
    await service.archiveHabit(parentSession, feedPet.id);
    expect(await service.getHabitForChorePrefill(parentSession, feedPet.id, riley.id)).toBeNull();
  });

  it('rejects kid, unauthenticated, and locked/idle board sessions from reading or mutating habits', async () => {
    const { clock, service, parentSession, parent, riley, rileySession, samSession } =
      await setupHabitsFamily();
    const view = await service.getParentHabitsView(parentSession);
    const firstHabit = view.pool[0];

    for (const kidSession of [rileySession, samSession]) {
      await expect(service.getParentHabitsView(kidSession)).rejects.toMatchObject({
        code: 'forbidden'
      });
      await expect(service.listFamilyHabits(kidSession)).rejects.toMatchObject({
        code: 'forbidden'
      });
      await expect(
        service.createHabit(kidSession, { name: 'Hack', icon: 'star' })
      ).rejects.toMatchObject({ code: 'forbidden' });
      await expect(service.archiveHabit(kidSession, firstHabit.id)).rejects.toMatchObject({
        code: 'forbidden'
      });
      await expect(
        service.setKidHabits(kidSession, riley.id, [firstHabit.id])
      ).rejects.toMatchObject({ code: 'forbidden' });
      await expect(
        service.getHabitForChorePrefill(kidSession, firstHabit.id, riley.id)
      ).rejects.toMatchObject({ code: 'forbidden' });
    }

    // Unauthenticated rejected with unauthenticated
    await expect(service.getParentHabitsView(null)).rejects.toMatchObject({
      code: 'unauthenticated'
    });

    // Board session: locked -> forbidden; unlocked with parent PIN -> allowed; after idle -> forbidden
    const board = await service.markDeviceAsFamilyBoard(parentSession);
    await expect(service.getParentHabitsView(board.session)).rejects.toMatchObject({
      code: 'forbidden'
    });

    const unlockedBoard = await service.switchProfile(board.session, parent.id, '1234');
    const boardView = await service.getParentHabitsView(unlockedBoard);
    expect(boardView.pool).toHaveLength(8);

    clock.advanceMs(BOARD_PARENT_IDLE_TIMEOUT_MS + 1000);
    await expect(
      service.createHabit(unlockedBoard, { name: 'Late habit', icon: 'star' })
    ).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('lets kids check and uncheck today habits with Today ring counts, active kid scoping, and zero ledger writes', async () => {
    const { db, store, service, parentSession, riley, sam, rileySession, samSession } =
      await setupHabitsFamily({ now: '2026-06-15T18:00:00.000Z' });

    const view = await service.getParentHabitsView(parentSession);
    const makeBed = view.pool.find((h) => h.name === 'Make bed')!;
    const feedPet = view.pool.find((h) => h.name === 'Feed pet')!;
    const tidyRoom = view.pool.find((h) => h.name === 'Tidy room')!;

    await service.setKidHabits(parentSession, riley.id, [makeBed.id, feedPet.id]);
    await service.setKidHabits(parentSession, sam.id, [makeBed.id]);

    const chore = await service.createChore(parentSession, {
      name: 'Brush teeth',
      icon: 'toothbrush',
      rewardCents: 50,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });

    // Initial Kid Home: 1 chore + 2 habits = 3 due, 0 done
    const initialHome = await service.getKidHomeView(rileySession);
    expect(initialHome.today).toBe('2026-06-15');
    expect(initialHome.todayTile).toMatchObject({ doneCount: 0, dueCount: 3 });
    expect(initialHome.habits.map((h) => ({ id: h.id, checked: h.checked }))).toEqual([
      { id: makeBed.id, checked: false },
      { id: feedPet.id, checked: false }
    ]);

    // Riley checks Make bed
    const checkBed = await service.toggleKidHabitCheck(rileySession, makeBed.id, true);
    expect(checkBed).toMatchObject({
      id: makeHabitCheckId(riley.id, makeBed.id, parseLocalDay('2026-06-15')),
      kidId: riley.id,
      habitId: makeBed.id,
      date: '2026-06-15',
      checked: true,
      changed: true,
      isPastDay: false,
      checkedBy: riley.id
    });
    expect((await db.collection(COLLECTIONS.habitChecks).doc(checkBed.id).get()).exists).toBe(true);

    // Today ring counts 1 of 3 done; Sam remains 0 of 1 done
    const afterBedHome = await service.getKidHomeView(rileySession);
    expect(afterBedHome.todayTile).toMatchObject({ doneCount: 1, dueCount: 3 });
    expect(afterBedHome.habits.find((h) => h.id === makeBed.id)?.checked).toBe(true);
    expect(afterBedHome.balanceTile.balanceCents).toBe(0);

    const samHome = await service.getKidHomeView(samSession);
    expect(samHome.todayTile).toMatchObject({ doneCount: 0, dueCount: 1 });
    expect(samHome.habits[0].checked).toBe(false);

    // Riley checks the chore and second habit -> 3 of 3 done
    await service.checkChore(rileySession, chore.id);
    await service.toggleKidHabitCheck(rileySession, feedPet.id, true);
    const allDoneHome = await service.getKidHomeView(rileySession);
    expect(allDoneHome.todayTile).toMatchObject({ doneCount: 3, dueCount: 3 });

    // Riley unchecks Make bed -> doc deleted, 2 of 3 done
    const uncheckBed = await service.toggleKidHabitCheck(rileySession, makeBed.id, false);
    expect(uncheckBed).toMatchObject({ checked: false, changed: true });
    expect((await db.collection(COLLECTIONS.habitChecks).doc(checkBed.id).get()).exists).toBe(
      false
    );
    const afterUncheckHome = await service.getKidHomeView(rileySession);
    expect(afterUncheckHome.todayTile).toMatchObject({ doneCount: 2, dueCount: 3 });
    expect(afterUncheckHome.habits.find((h) => h.id === makeBed.id)?.checked).toBe(false);

    // Rejects unassigned habit, archived habit, and non-kid parent session
    await expect(
      service.toggleKidHabitCheck(rileySession, tidyRoom.id, true)
    ).rejects.toMatchObject({ code: 'forbidden' });

    await expect(
      service.toggleKidHabitCheck(parentSession, makeBed.id, true)
    ).rejects.toMatchObject({ code: 'forbidden' });

    await service.archiveHabit(parentSession, feedPet.id);
    await expect(service.toggleKidHabitCheck(rileySession, feedPet.id, true)).rejects.toMatchObject(
      { code: 'conflict' }
    );

    // Zero ledger entries across all habit check actions
    expect(await store.listLedgerEntries()).toEqual([]);
    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });

  it('resets Kid Home habit checks cleanly at local midnight while preserving previous day checks', async () => {
    const { db, clock, service, parentSession, riley, rileySession } = await setupHabitsFamily({
      // 2026-06-15 23:30 PDT (America/Los_Angeles is UTC-7 in June)
      now: '2026-06-16T06:30:00.000Z'
    });

    const view = await service.getParentHabitsView(parentSession);
    const makeBed = view.pool.find((h) => h.name === 'Make bed')!;
    const feedPet = view.pool.find((h) => h.name === 'Feed pet')!;
    await service.setKidHabits(parentSession, riley.id, [makeBed.id, feedPet.id]);

    // Check Make bed at 23:30 local time on 2026-06-15
    await service.toggleKidHabitCheck(rileySession, makeBed.id, true);
    const lateNightHome = await service.getKidHomeView(rileySession);
    expect(lateNightHome.today).toBe('2026-06-15');
    expect(lateNightHome.todayTile).toMatchObject({ doneCount: 1, dueCount: 2 });
    expect(lateNightHome.habits.find((h) => h.id === makeBed.id)?.checked).toBe(true);

    // Advance 45 minutes across local midnight -> 2026-06-16 00:15 PDT
    clock.advanceMs(45 * 60 * 1000);
    const nextMorningHome = await service.getKidHomeView(rileySession);
    expect(nextMorningHome.today).toBe('2026-06-16');
    expect(nextMorningHome.todayTile).toMatchObject({ doneCount: 0, dueCount: 2 });
    expect(nextMorningHome.habits.every((h) => h.checked === false)).toBe(true);

    // Previous day's deterministic check doc is preserved in Firestore and visible on parent week grid
    const prevCheckId = makeHabitCheckId(riley.id, makeBed.id, parseLocalDay('2026-06-15'));
    expect((await db.collection(COLLECTIONS.habitChecks).doc(prevCheckId).get()).exists).toBe(true);

    const weekGrid = await service.getParentHabitWeekGrid(parentSession, riley.id);
    const makeBedRow = weekGrid.rows.find((row) => row.habitId === makeBed.id)!;
    expect(makeBedRow.cells.find((c) => c.date === '2026-06-15')?.checked).toBe(true);
    expect(makeBedRow.cells.find((c) => c.date === '2026-06-16')?.checked).toBe(false);
  });

  it('provides Monday–Sunday parent week grid and allows parent-only past/today editing while rejecting future, out-of-week, and kid callers', async () => {
    const pastDayEvents: Array<{ kidId: string; habitId: string; date: string; checked: boolean }> =
      [];
    // Wednesday 2026-06-17 11:00 PDT
    const { store, service, parentSession, parent, riley, rileySession, samSession, clock } =
      await setupHabitsFamily({
        now: '2026-06-17T18:00:00.000Z',
        onPastHabitCheckChanged: async (event) => {
          pastDayEvents.push({
            kidId: event.kidId,
            habitId: event.habitId,
            date: event.date,
            checked: event.checked
          });
        }
      });

    const initial = await service.getParentHabitsView(parentSession);
    expect(initial.today).toBe('2026-06-17');
    expect(initial.weekStart).toBe('2026-06-15');
    expect(initial.weekEnd).toBe('2026-06-21');
    expect(
      initial.weekDays.map((d) => ({ date: d.date, status: d.status, editable: d.editable }))
    ).toEqual([
      { date: '2026-06-15', status: 'past', editable: true },
      { date: '2026-06-16', status: 'past', editable: true },
      { date: '2026-06-17', status: 'today', editable: true },
      { date: '2026-06-18', status: 'future', editable: false },
      { date: '2026-06-19', status: 'future', editable: false },
      { date: '2026-06-20', status: 'future', editable: false },
      { date: '2026-06-21', status: 'future', editable: false }
    ]);

    const makeBed = initial.pool.find((h) => h.name === 'Make bed')!;
    const feedPet = initial.pool.find((h) => h.name === 'Feed pet')!;
    await service.setKidHabits(parentSession, riley.id, [makeBed.id, feedPet.id]);

    // Parent toggles Monday (past) and Wednesday (today)
    const pastToggle = await service.toggleParentHabitCheck(
      parentSession,
      riley.id,
      makeBed.id,
      parseLocalDay('2026-06-15'),
      true
    );
    expect(pastToggle).toMatchObject({
      kidId: riley.id,
      habitId: makeBed.id,
      date: '2026-06-15',
      checked: true,
      changed: true,
      isPastDay: true,
      checkedBy: parent.id
    });

    const todayToggle = await service.toggleParentHabitCheck(
      parentSession,
      riley.id,
      feedPet.id,
      parseLocalDay('2026-06-17'),
      true
    );
    expect(todayToggle).toMatchObject({
      kidId: riley.id,
      habitId: feedPet.id,
      date: '2026-06-17',
      checked: true,
      changed: true,
      isPastDay: false,
      checkedBy: parent.id
    });

    // Parent view week grid shows Monday checked for Make bed and Wednesday checked for Feed pet
    const updatedView = await service.getParentHabitsView(parentSession, { kidId: riley.id });
    const rileyEntry = updatedView.kidHabits.find((k) => k.kid.id === riley.id)!;
    const bedRow = rileyEntry.weekRows.find((r) => r.habitId === makeBed.id)!;
    const petRow = rileyEntry.weekRows.find((r) => r.habitId === feedPet.id)!;
    expect(bedRow.cells.map((c) => c.checked)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      false
    ]);
    expect(petRow.cells.map((c) => c.checked)).toEqual([
      false,
      false,
      true,
      false,
      false,
      false,
      false
    ]);

    // Kid Home on Wednesday sees only Wednesday's check (Feed pet), NOT Monday's Make bed
    const kidHome = await service.getKidHomeView(rileySession);
    expect(kidHome.todayTile).toMatchObject({ doneCount: 1, dueCount: 2 });
    expect(kidHome.habits).toEqual([
      { id: makeBed.id, name: 'Make bed', icon: makeBed.icon, checked: false },
      { id: feedPet.id, name: 'Feed pet', icon: feedPet.icon, checked: true }
    ]);

    // Reject future days in current week & dates outside current Monday–Sunday week
    for (const invalidDate of ['2026-06-18', '2026-06-21', '2026-06-14', '2026-06-22']) {
      await expect(
        service.toggleParentHabitCheck(
          parentSession,
          riley.id,
          makeBed.id,
          parseLocalDay(invalidDate),
          true
        )
      ).rejects.toMatchObject({ code: 'validation_error' });
    }

    // Kid sessions strictly rejected from parent week grid & past-day edits
    for (const kidSession of [rileySession, samSession]) {
      await expect(service.getParentHabitWeekGrid(kidSession, riley.id)).rejects.toMatchObject({
        code: 'forbidden'
      });
      await expect(
        service.toggleParentHabitCheck(
          kidSession,
          riley.id,
          makeBed.id,
          parseLocalDay('2026-06-15'),
          false
        )
      ).rejects.toMatchObject({ code: 'forbidden' });
    }

    // Board session: unlocked parent can uncheck Monday; after idle timeout -> forbidden
    const board = await service.markDeviceAsFamilyBoard(parentSession);
    const unlockedBoard = await service.switchProfile(board.session, parent.id, '1234');
    const uncheckedMonday = await service.toggleParentHabitCheck(
      unlockedBoard,
      riley.id,
      makeBed.id,
      parseLocalDay('2026-06-15'),
      false
    );
    expect(uncheckedMonday).toMatchObject({ checked: false, changed: true, isPastDay: true });

    // No-op repeat of uncheck does NOT fire past-day recalculation hook
    await service.toggleParentHabitCheck(
      unlockedBoard,
      riley.id,
      makeBed.id,
      parseLocalDay('2026-06-15'),
      false
    );
    expect(pastDayEvents).toEqual([
      { kidId: riley.id, habitId: makeBed.id, date: '2026-06-15', checked: true },
      { kidId: riley.id, habitId: makeBed.id, date: '2026-06-15', checked: false }
    ]);

    clock.advanceMs(BOARD_PARENT_IDLE_TIMEOUT_MS + 1000);
    await expect(
      service.toggleParentHabitCheck(
        unlockedBoard,
        riley.id,
        makeBed.id,
        parseLocalDay('2026-06-15'),
        true
      )
    ).rejects.toMatchObject({ code: 'forbidden' });

    // Zero ledger entries
    expect(await store.listLedgerEntries()).toEqual([]);
  });
});
