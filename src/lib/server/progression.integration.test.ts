import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import {
  addLocalDays,
  cloneDefaultBeltLadder,
  makeBeltCelebrationId,
  parseLocalDay,
  type LocalDay
} from '$lib/server/domain';
import { createFamilyService, type FamilyService } from '$lib/server/family-service';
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

const FAST_PIN_PARAMS = { t: 1, m: 64, p: 1, dkLen: 32 };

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

function noonPdtIso(day: LocalDay): string {
  // America/Los_Angeles in June/July is PDT (UTC-7), so 12:00 PDT = 19:00 UTC
  return `${day}T19:00:00.000Z`;
}

async function seedFamily(options: { initialIso: string; timezone?: string }) {
  const timezone = options.timezone ?? 'America/Los_Angeles';
  const clock: FakeClock = createFakeClock(options.initialIso);
  const db = getTestFirestore();
  const baseStore = createFamilyStore(db);
  let readCallCount = 0;
  const store = new Proxy(baseStore, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value === 'function' && typeof prop === 'string' && /^(get|list)/.test(prop)) {
        return (...args: unknown[]) => {
          readCallCount += 1;
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return value;
    }
  }) as FamilyStore;

  const googleVerifier = createGoogleIdTokenVerifier({
    auth: getTestAuth(),
    allowlist: ['mom@family.org']
  });

  const service: FamilyService = createFamilyService({
    store,
    clock,
    defaultTimezone: timezone,
    googleVerifier,
    allowlistedParentEmails: ['mom@family.org'],
    pinHashParams: FAST_PIN_PARAMS
  });

  const momToken = await issueEmulatorGoogleIdToken('mom@family.org', 'Alex');
  const signedIn = await service.signInWithGoogle(momToken);
  const setup = await service.completeSetup(signedIn.session, {
    familyName: 'Dojo Family',
    timezone,
    parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
    kids: [
      { name: 'Riley', age: 9, color: 'ocean', avatar: '🦖', pin: '4321' },
      { name: 'Sam', age: 7, color: 'forest', avatar: '🦊', pin: '5678' }
    ]
  });

  const [riley, sam] = setup.kids;
  const rileyLink = await service.createDeviceLinkCode(setup.session, { lockedKidId: riley.id });
  const rileyDevice = await service.redeemDeviceLinkCode(rileyLink.code);
  const samLink = await service.createDeviceLinkCode(setup.session, { lockedKidId: sam.id });
  const samDevice = await service.redeemDeviceLinkCode(samLink.code);

  return {
    db,
    store,
    clock,
    service,
    parentSession: setup.session,
    riley,
    sam,
    rileySession: rileyDevice.session,
    samSession: samDevice.session,
    getReadCount: () => readCallCount,
    resetReadCount: () => {
      readCallCount = 0;
    }
  };
}

describe('Phase 5 progression (emulator integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('reproduces a hand-checked 30-day seeded history fixture with exact perfectDays, streaks, belt, belt celebrations, weekly earnings, and missedCents', async () => {
    // Monday 2026-06-01 12:00 PDT
    const startDay = parseLocalDay('2026-06-01');
    const { store, clock, service, parentSession, riley, rileySession } = await seedFamily({
      initialIso: noonPdtIso(startDay)
    });

    // Weekly Allowance: $5.00 on Mondays (weekday 1)
    await service.updateKidAllowance(parentSession, riley.id, { cents: 500, payday: 1 });

    // Weekday-only chores so weekends (Sat/Sun) are neutral nothing-due days
    const makeBed = await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 100,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'weekdays'
    });
    const dishes = await service.createChore(parentSession, {
      name: 'Dishes',
      icon: 'dishes',
      rewardCents: 75,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'weekdays'
    });

    // Hand-checked 30-day plan (2026-06-01 through 2026-06-30):
    // - Weekends (Jun 6-7, 13-14, 20-21, 27-28): 8 neutral nothing-due days (due=0)
    // - Jun 1..5 (5), Jun 8..12 (5), Jun 15..16 (2): 12 consecutive perfect weekdays
    //     -> Yellow belt earned at perfect day 7 (Jun 9), best streak = 12
    // - Wed Jun 17: missed both chores -> streak resets to 0
    // - Thu Jun 18..Fri Jun 19 (2), Mon Jun 22..Fri Jun 26 (5): 7 consecutive perfect weekdays
    //     -> perfectDays = 19, streak = 7
    // - Mon Jun 29 (in current Mon-Sun week!):
    //     -> Monday allowance $5.00 paid on rollover into Jun 29
    //     -> Riley does Make bed ($1.00 approved) and MISSES Dishes ($0.75 missed)
    //     -> streak resets to 0, perfectDays stays 19, Mon missedCents = 75, Mon earned = 600
    // - Tue Jun 30 (in current Mon-Sun week!):
    //     -> Riley does BOTH Make bed ($1.00) and Dishes ($0.75), both approved
    //     -> perfectDays = 20 -> Orange belt earned! streak = 1, best = 12, Tue earned = 175
    const missedAllDay = parseLocalDay('2026-06-17');
    const missedDishesDay = parseLocalDay('2026-06-29');

    for (let offset = 0; offset < 30; offset += 1) {
      const day = addLocalDays(startDay, offset);
      clock.set(noonPdtIso(day));
      if (offset > 0) {
        await service.rolloverToNow();
      }

      const weekday = new Date(`${day}T00:00:00.000Z`).getUTCDay();
      const isWeekend = weekday === 0 || weekday === 6;
      if (isWeekend) {
        continue;
      }

      if (day === missedAllDay) {
        continue;
      }

      const bedComp = await service.checkChore(rileySession, makeBed.id);
      await service.approveCompletion(parentSession, bedComp.id);

      if (day !== missedDishesDay) {
        const dishesComp = await service.checkChore(rileySession, dishes.id);
        await service.approveCompletion(parentSession, dishesComp.id);
      }
    }

    // Advance to Wednesday 2026-07-01 12:00 PDT and roll over Day 30 (Tue Jun 30)
    const today = parseLocalDay('2026-07-01');
    clock.set(noonPdtIso(today));
    await service.rolloverToNow();

    // Idempotency: running rollover again does not change progression or duplicate celebrations
    await service.rolloverToNow();

    // On Wednesday 2026-07-01 (today): Riley completes Make bed ($1.00) + approved did-request ($2.50)
    const wedBed = await service.checkChore(rileySession, makeBed.id);
    await service.approveCompletion(parentSession, wedBed.id);
    const didReq = await service.createRequest(rileySession, {
      kind: 'did',
      name: 'Washed the car',
      icon: 'sparkles',
      amountCents: 250
    });
    await service.approveDidRequest(parentSession, didReq.id);

    // Check Kid Progress view against hand-checked expected values
    const progress = await service.getKidProgressView(rileySession);
    expect(progress.today).toBe('2026-07-01');
    expect(progress.perfectDays).toBe(20);
    expect(progress.streak).toEqual({ current: 1, best: 12 });
    expect(progress.beltProgress).toEqual({
      belt: 'orange',
      beltName: 'Orange',
      beltIndex: 2,
      perfectDays: 20,
      currentBeltMinDays: 20,
      nextBelt: 'green',
      nextBeltName: 'Green',
      nextBeltMinDays: 40,
      daysToNextBelt: 20,
      progressRatio: 0,
      progressPct: 0
    });

    // Weekly Mon 2026-06-29 .. Sun 2026-07-05
    expect(progress.weekly.weekStart).toBe('2026-06-29');
    expect(progress.weekly.weekEnd).toBe('2026-07-05');
    expect(progress.weekly.totalEarnedCents).toBe(1125); // 600 (Mon) + 175 (Tue) + 350 (Wed)
    expect(progress.weekly.missedCents).toBe(75); // Dishes missed on Mon Jun 29
    expect(
      progress.weekly.days.map((d) => ({
        date: d.date,
        earnedCents: d.earnedCents,
        missedCents: d.missedCents,
        perfect: d.perfect
      }))
    ).toEqual([
      { date: '2026-06-29', earnedCents: 600, missedCents: 75, perfect: false },
      { date: '2026-06-30', earnedCents: 175, missedCents: 0, perfect: true },
      { date: '2026-07-01', earnedCents: 350, missedCents: 0, perfect: null },
      { date: '2026-07-02', earnedCents: 0, missedCents: 0, perfect: null },
      { date: '2026-07-03', earnedCents: 0, missedCents: 0, perfect: null },
      { date: '2026-07-04', earnedCents: 0, missedCents: 0, perfect: null },
      { date: '2026-07-05', earnedCents: 0, missedCents: 0, perfect: null }
    ]);

    // Belt ladder marks White, Yellow, Orange earned; Orange current; Green next
    expect(progress.beltLadder.filter((s) => s.earned).map((s) => s.id)).toEqual([
      'white',
      'yellow',
      'orange'
    ]);
    expect(progress.beltLadder.find((s) => s.isCurrent)?.id).toBe('orange');
    expect(progress.beltLadder.find((s) => s.isNext)?.id).toBe('green');

    // Badges in the 30-day weekday-only noon fixture: first_dollar, streak_5, streak_7 earned;
    // super_saver, early_bird, and all_week (weekends had due=0) remain upcoming.
    expect(progress.badges).toHaveLength(6);
    expect(progress.badges.filter((b) => b.earned).map((b) => b.key)).toEqual([
      'first_dollar',
      'streak_5',
      'streak_7'
    ]);
    expect(progress.badges.filter((b) => !b.earned).map((b) => b.key)).toEqual([
      'super_saver',
      'early_bird',
      'all_week'
    ]);

    // Kid Home live Today and Belt tiles reflect real progression and unseen Belt Celebrations
    const home = await service.getKidHomeView(rileySession);
    expect(home.todayTile.streak).toBe(1);
    expect(home.todayTile.bestStreak).toBe(12);
    expect(home.beltTile).toEqual({
      belt: 'orange',
      beltName: 'Orange',
      perfectDays: 20,
      currentBeltMinDays: 20,
      nextBelt: 'green',
      nextBeltName: 'Green',
      nextBeltDays: 40,
      daysToNextBelt: 20
    });

    const beltCelebrations = home.unseenCelebrations.filter((c) => c.kind === 'belt');
    expect(beltCelebrations.map((c) => c.id)).toEqual([
      makeBeltCelebrationId(riley.id, 'yellow'),
      makeBeltCelebrationId(riley.id, 'orange')
    ]);

    // Celebrations off hides unseen celebrations on Home
    await service.setCelebrationsEnabled(rileySession, riley.id, false);
    const homeMuted = await service.getKidHomeView(rileySession);
    expect(homeMuted.celebrationsOn).toBe(false);
    expect(homeMuted.unseenCelebrations).toEqual([]);

    // Ledger remains 100% reconciled across the 30-day simulation
    const reconciliation = await service.reconcileFamilyLedgers();
    expect(reconciliation.ok).toBe(true);

    // Confirm day record count matches 30 ended days
    const allDays = await store.listDayRecordsForKid(riley.id);
    expect(allDays).toHaveLength(30);
  });

  it('treats neutral nothing-due weekend days as neither counting nor breaking the Streak', async () => {
    // Thursday 2026-06-18 12:00 PDT
    const { clock, service, parentSession, riley, rileySession } = await seedFamily({
      initialIso: noonPdtIso(parseLocalDay('2026-06-18'))
    });

    const chore = await service.createChore(parentSession, {
      name: 'Pack backpack',
      icon: 'book',
      rewardCents: 50,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'weekdays'
    });

    // Complete Thu Jun 18 and Fri Jun 19
    await service.checkChore(rileySession, chore.id);
    clock.set(noonPdtIso(parseLocalDay('2026-06-19')));
    await service.rolloverToNow();
    await service.checkChore(rileySession, chore.id);

    // Roll over Fri Jun 19, Sat Jun 20 (due=0), Sun Jun 21 (due=0) -> land on Mon Jun 22
    clock.set(noonPdtIso(parseLocalDay('2026-06-22')));
    await service.rolloverToNow();

    const mondayMorning = await service.getKidProgressView(rileySession);
    expect(mondayMorning.perfectDays).toBe(2);
    expect(mondayMorning.streak).toEqual({ current: 2, best: 2 });

    // Complete Mon Jun 22 and roll over to Tue Jun 23
    await service.checkChore(rileySession, chore.id);
    clock.set(noonPdtIso(parseLocalDay('2026-06-23')));
    await service.rolloverToNow();

    const tuesdayProgress = await service.getKidProgressView(rileySession);
    expect(tuesdayProgress.perfectDays).toBe(3);
    expect(tuesdayProgress.streak).toEqual({ current: 3, best: 3 });
  });

  it('recalculates frozen DayRecord, perfectDays, streak, and belt when a Parent edits a past Habit day without ever demoting an earned Belt', async () => {
    // Start Monday 2026-06-08 12:00 PDT
    const startDay = parseLocalDay('2026-06-08');
    const { store, clock, service, parentSession, riley, rileySession } = await seedFamily({
      initialIso: noonPdtIso(startDay)
    });

    const habit = await service.createHabit(parentSession, {
      name: 'Brush teeth',
      icon: 'sparkles'
    });
    await service.setKidHabits(parentSession, riley.id, [habit.id]);

    // Complete 6 consecutive days: Mon Jun 8 .. Sat Jun 13 (6 perfect days, White belt)
    for (let offset = 0; offset < 6; offset += 1) {
      const day = addLocalDays(startDay, offset);
      clock.set(noonPdtIso(day));
      if (offset > 0) {
        await service.rolloverToNow();
      }
      await service.toggleKidHabitCheck(rileySession, habit.id, true);
    }

    // Sun Jun 14: roll over Sat Jun 13, then SKIP Sun Jun 14
    clock.set(noonPdtIso(parseLocalDay('2026-06-14')));
    await service.rolloverToNow();

    // Mon Jun 15 (new week!): roll over Sun Jun 14 (missed), SKIP Mon Jun 15 habit
    clock.set(noonPdtIso(parseLocalDay('2026-06-15')));
    await service.rolloverToNow();

    // Tue Jun 16: roll over Mon Jun 15 (missed), complete Tue Jun 16 habit
    clock.set(noonPdtIso(parseLocalDay('2026-06-16')));
    await service.rolloverToNow();
    await service.toggleKidHabitCheck(rileySession, habit.id, true);

    // Wed Jun 17: roll over Tue Jun 16 (perfect) -> currently perfectDays=7? Wait:
    // Let's check: Jun 8..13 = 6 perfect, Sun 14 missed, Mon 15 missed, Tue 16 = 7th!
    // Actually let's NOT check Tue Jun 16 so perfectDays is 6 before the parent edits Mon Jun 15!
    await service.toggleKidHabitCheck(rileySession, habit.id, false);
    clock.set(noonPdtIso(parseLocalDay('2026-06-17')));
    await service.rolloverToNow();

    const beforeEdit = await service.getKidProgressView(rileySession);
    expect(beforeEdit.perfectDays).toBe(6);
    expect(beforeEdit.streak).toEqual({ current: 0, best: 6 });
    expect(beforeEdit.beltProgress.belt).toBe('white');

    const monBefore = await store.getDayRecord(riley.id, parseLocalDay('2026-06-15'));
    expect(monBefore).toMatchObject({ due: 1, done: 0, perfect: false });

    // Parent checks past Monday 2026-06-15 in the current week grid!
    await service.toggleParentHabitCheck(
      parentSession,
      riley.id,
      habit.id,
      parseLocalDay('2026-06-15'),
      true
    );

    // Frozen Monday DayRecord updated, perfectDays -> 7, Yellow belt earned + celebration queued!
    const monAfter = await store.getDayRecord(riley.id, parseLocalDay('2026-06-15'));
    expect(monAfter).toMatchObject({ due: 1, done: 1, perfect: true });
    expect(monAfter?.items[0].outcome).toBe('done');

    const afterCheck = await service.getKidProgressView(rileySession);
    expect(afterCheck.perfectDays).toBe(7);
    expect(afterCheck.streak).toEqual({ current: 0, best: 6 }); // Tue Jun 16 was missed
    expect(afterCheck.beltProgress.belt).toBe('yellow');

    // Now Parent also checks past Tuesday 2026-06-16 -> current streak becomes 2, perfectDays = 8!
    await service.toggleParentHabitCheck(
      parentSession,
      riley.id,
      habit.id,
      parseLocalDay('2026-06-16'),
      true
    );
    const afterTueCheck = await service.getKidProgressView(rileySession);
    expect(afterTueCheck.perfectDays).toBe(8);
    expect(afterTueCheck.streak).toEqual({ current: 2, best: 6 });
    expect(afterTueCheck.beltProgress.belt).toBe('yellow');

    const yellowCelId = makeBeltCelebrationId(riley.id, 'yellow');
    const unseen = await store.listUnseenCelebrationsForKid(riley.id);
    expect(unseen.filter((c) => c.id === yellowCelId)).toHaveLength(1);

    // Mark celebration seen, then Parent UNCHECKS both Mon & Tue:
    // perfectDays drops back to 6, streak resets to 0, but Yellow belt is NEVER demoted!
    await service.markCelebrationsSeen(rileySession, [yellowCelId]);
    await service.toggleParentHabitCheck(
      parentSession,
      riley.id,
      habit.id,
      parseLocalDay('2026-06-15'),
      false
    );
    await service.toggleParentHabitCheck(
      parentSession,
      riley.id,
      habit.id,
      parseLocalDay('2026-06-16'),
      false
    );

    const afterUncheck = await service.getKidProgressView(rileySession);
    expect(afterUncheck.perfectDays).toBe(6);
    expect(afterUncheck.streak).toEqual({ current: 0, best: 6 });
    expect(afterUncheck.beltProgress.belt).toBe('yellow');

    // Re-checking Mon again brings perfectDays back to 7 without re-queuing the seen Yellow celebration
    await service.toggleParentHabitCheck(
      parentSession,
      riley.id,
      habit.id,
      parseLocalDay('2026-06-15'),
      true
    );
    const unseenAfterReCheck = await store.listUnseenCelebrationsForKid(riley.id);
    expect(unseenAfterReCheck.filter((c) => c.id === yellowCelId)).toHaveLength(0);
  });

  it('prevents a newly assigned Habit on Wednesday from manufacturing a historical Perfect day on rolled-over Monday', async () => {
    // Monday 2026-06-15 12:00 PDT: Riley has NO chores and NO habits assigned
    const monday = parseLocalDay('2026-06-15');
    const wednesday = parseLocalDay('2026-06-17');
    const { store, clock, service, parentSession, riley, rileySession } = await seedFamily({
      initialIso: noonPdtIso(monday)
    });

    // Advance to Wednesday 2026-06-17 and roll over Mon + Tue (both frozen with due=0, items=[])
    clock.set(noonPdtIso(wednesday));
    await service.rolloverToNow();

    const monBefore = await store.getDayRecord(riley.id, monday);
    expect(monBefore).toMatchObject({ due: 0, done: 0, perfect: false, items: [] });

    // On Wednesday, parent creates and assigns a brand-new Habit to Riley
    const newHabit = await service.createHabit(parentSession, {
      name: 'Stretch',
      icon: 'sparkles'
    });
    await service.setKidHabits(parentSession, riley.id, [newHabit.id]);

    // Week grid marks Monday & Tuesday as non-editable for this newly assigned habit, while Wednesday (today) IS editable
    const weekGrid = await service.getParentHabitWeekGrid(parentSession, riley.id);
    const stretchRow = weekGrid.rows.find((row) => row.habitId === newHabit.id)!;
    expect(stretchRow.cells.find((c) => c.date === monday)?.editable).toBe(false);
    expect(stretchRow.cells.find((c) => c.date === parseLocalDay('2026-06-16'))?.editable).toBe(
      false
    );
    expect(stretchRow.cells.find((c) => c.date === wednesday)?.editable).toBe(true);

    // Attempting to check Monday directly is rejected and does NOT manufacture a Perfect day
    await expect(
      service.toggleParentHabitCheck(parentSession, riley.id, newHabit.id, monday, true)
    ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'conflict' });

    const monAfter = await store.getDayRecord(riley.id, monday);
    expect(monAfter).toMatchObject({ due: 0, done: 0, perfect: false, items: [] });

    const progress = await service.getKidProgressView(rileySession);
    expect(progress.perfectDays).toBe(0);
    expect(progress.streak).toEqual({ current: 0, best: 0 });
  });

  it('promotes eligible Kids immediately when beltLadder thresholds are lowered without ever demoting when raised', async () => {
    const { db, store, service, parentSession, riley, rileySession } = await seedFamily({
      initialIso: '2026-06-15T19:00:00.000Z'
    });

    // Seed Riley with 10 perfect days and Yellow belt
    await db
      .collection(COLLECTIONS.members)
      .doc(riley.id)
      .update({
        perfectDays: 10,
        streak: { current: 4, best: 6 },
        belt: 'yellow'
      });

    // Raising thresholds (Yellow 15, Orange 30) NEVER demotes Riley below Yellow
    const harder = cloneDefaultBeltLadder();
    harder[1].minPerfectDays = 15;
    harder[2].minPerfectDays = 30;
    await service.updateBeltLadder(parentSession, harder);

    const afterRaise = await service.getKidProgressView(rileySession);
    expect(afterRaise.beltProgress.belt).toBe('yellow');
    expect(await store.listUnseenCelebrationsForKid(riley.id)).toEqual([]);

    // Lowering thresholds (Yellow 3, Orange 6, Green 10) promotes Riley immediately to Green & queues Green celebration
    const easier = cloneDefaultBeltLadder();
    easier[1].minPerfectDays = 3;
    easier[2].minPerfectDays = 6;
    easier[3].minPerfectDays = 10;
    await service.updateBeltLadder(parentSession, easier);

    const afterLower = await service.getKidProgressView(rileySession);
    expect(afterLower.beltProgress.belt).toBe('green');

    const unseen = await store.listUnseenCelebrationsForKid(riley.id);
    expect(unseen.map((c) => c.id)).toEqual([makeBeltCelebrationId(riley.id, 'green')]);

    // Updating the ladder again with Green still at 9 does not duplicate the Green celebration
    const easierStill = cloneDefaultBeltLadder();
    easierStill[1].minPerfectDays = 3;
    easierStill[2].minPerfectDays = 6;
    easierStill[3].minPerfectDays = 9;
    await service.updateBeltLadder(parentSession, easierStill);

    const unseenAfterRepeat = await store.listUnseenCelebrationsForKid(riley.id);
    expect(unseenAfterRepeat.map((c) => c.id)).toEqual([makeBeltCelebrationId(riley.id, 'green')]);
  });

  it('enforces Kid-scoped access control and bounded O(1) reads on getKidProgressView', async () => {
    const { service, parentSession, riley, sam, rileySession, getReadCount, resetReadCount } =
      await seedFamily({
        initialIso: '2026-06-15T19:00:00.000Z'
      });

    // Unauthenticated rejected
    await expect(service.getKidProgressView(null)).rejects.toMatchObject({
      name: 'FamilyServiceError',
      code: 'unauthenticated'
    });

    // Kid cannot read sibling's progress
    await expect(service.getKidProgressView(rileySession, sam.id)).rejects.toMatchObject({
      name: 'FamilyServiceError',
      code: 'forbidden'
    });

    // Parent without kidId rejected (must switch to kid profile or specify kidId)
    await expect(service.getKidProgressView(parentSession)).rejects.toMatchObject({
      name: 'FamilyServiceError',
      code: 'forbidden'
    });

    // Parent with explicit kidId succeeds
    const parentForSam = await service.getKidProgressView(parentSession, sam.id);
    expect(parentForSam.kid.id).toBe(sam.id);

    // Bounded read budget for getKidProgressView
    resetReadCount();
    const rileyProgress = await service.getKidProgressView(rileySession);
    expect(rileyProgress.kid.id).toBe(riley.id);
    expect(getReadCount()).toBeLessThanOrEqual(6);
  });
});
