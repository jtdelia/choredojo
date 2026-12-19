import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import {
  addLocalDays,
  BADGE_KEYS,
  makeBadgeCelebrationId,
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
  // America/Los_Angeles summer (PDT = UTC-7): 12:00 PDT = 19:00 UTC
  return `${day}T19:00:00.000Z`;
}

async function seedFamily(options: { initialIso: string; timezone?: string }) {
  const timezone = options.timezone ?? 'America/Los_Angeles';
  const clock: FakeClock = createFakeClock(options.initialIso);
  const db = getTestFirestore();
  const store: FamilyStore = createFamilyStore(db);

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
    samSession: samDevice.session
  };
}

describe('Phase 5 Badges and Badge Celebrations (emulator integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('awards first_dollar on chore approval, approve-all, did-request approval, and allowance payout idempotently', async () => {
    // Sunday 2026-06-14 12:00 PDT
    const { store, clock, service, parentSession, riley, sam, rileySession, samSession } =
      await seedFamily({
        initialIso: '2026-06-14T19:00:00.000Z'
      });

    const choreA = await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 60,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });
    const choreB = await service.createChore(parentSession, {
      name: 'Dishes',
      icon: 'dishes',
      rewardCents: 40,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });

    // $0.60 approved -> NOT yet $1.00
    const compA = await service.checkChore(rileySession, choreA.id);
    await service.approveCompletion(parentSession, compA.id);
    let rileyMember = await store.getMember(riley.id);
    expect(rileyMember?.badges.first_dollar).toBeUndefined();

    // $0.40 more approved -> reaches $1.00 -> first_dollar awarded + deterministic celebration queued
    const compB = await service.checkChore(rileySession, choreB.id);
    await service.approveCompletion(parentSession, compB.id);

    rileyMember = await store.getMember(riley.id);
    const earnedAt = rileyMember?.badges.first_dollar;
    expect(earnedAt).toBe('2026-06-14T19:00:00.000Z');

    const celId = makeBadgeCelebrationId(riley.id, 'first_dollar');
    const rileyUnseen = await store.listUnseenCelebrationsForKid(riley.id);
    const badgeCel = rileyUnseen.find((c) => c.id === celId);
    expect(badgeCel).toBeDefined();
    expect(badgeCel?.kind).toBe('badge');
    expect(badgeCel?.payload).toMatchObject({
      badgeKey: 'first_dollar',
      badgeName: 'First dollar',
      description: 'Earn $1.00 or more in total.'
    });

    // Marking seen and earning more money later does NOT re-queue celebration or alter earnedAt
    await service.markCelebrationsSeen(rileySession, [celId]);
    clock.set('2026-06-14T20:00:00.000Z');
    const req = await service.createRequest(rileySession, {
      kind: 'did',
      name: 'Swept porch',
      icon: 'broom',
      amountCents: 150
    });
    await service.approveDidRequest(parentSession, req.id);
    expect((await store.getMember(riley.id))?.badges.first_dollar).toBe(earnedAt);
    expect(
      (await store.listUnseenCelebrationsForKid(riley.id)).filter((c) => c.id === celId)
    ).toHaveLength(0);

    // Sam earns first_dollar via did-request approval
    const samReq = await service.createRequest(samSession, {
      kind: 'did',
      name: 'Washed car',
      icon: 'sparkles',
      amountCents: 100
    });
    await service.approveDidRequest(parentSession, samReq.id);
    expect((await store.getMember(sam.id))?.badges.first_dollar).toBe('2026-06-14T20:00:00.000Z');

    // A third kid earns first_dollar via Allowance payout on Monday rollover
    const jordan = await service.addKid(parentSession, {
      name: 'Jordan',
      color: 'berry',
      avatar: '🐼',
      pin: '9999'
    });
    await service.updateKidAllowance(parentSession, jordan.id, { cents: 200, payday: 1 });

    // Advance to Monday 2026-06-15 12:00 PDT -> rollover pays Monday allowance
    clock.set('2026-06-15T19:00:00.000Z');
    await service.rolloverToNow();

    expect((await store.getMember(jordan.id))?.badges.first_dollar).toBe(
      '2026-06-15T19:00:00.000Z'
    );
    expect(
      (await store.listUnseenCelebrationsForKid(jordan.id)).some(
        (c) => c.id === makeBadgeCelebrationId(jordan.id, 'first_dollar')
      )
    ).toBe(true);

    // A fourth kid earns first_dollar via approveAllCompletions
    const casey = await service.addKid(parentSession, {
      name: 'Casey',
      color: 'amber',
      avatar: '🦁',
      pin: '8888'
    });
    const caseyLink = await service.createDeviceLinkCode(parentSession, { lockedKidId: casey.id });
    const caseySession = (await service.redeemDeviceLinkCode(caseyLink.code)).session;
    const caseyChore = await service.createChore(parentSession, {
      name: 'Vacuum',
      icon: 'sparkles',
      rewardCents: 125,
      mode: 'each',
      kidIds: [casey.id],
      repeat: 'daily'
    });
    await service.checkChore(caseySession, caseyChore.id);
    await service.approveAllCompletions(parentSession, { kidFilter: casey.id });
    expect((await store.getMember(casey.id))?.badges.first_dollar).toBe('2026-06-15T19:00:00.000Z');
  });

  it('awards early_bird strictly before 08:00 local time in the Family timezone (including DST) and never revokes on undo', async () => {
    // Day before DST fall-back (PDT = UTC-7): 2026-10-30 08:00:00 PDT = 15:00:00 UTC -> NOT early bird
    const { store, clock, service, parentSession, riley, sam, rileySession, samSession } =
      await seedFamily({
        initialIso: '2026-10-30T15:00:00.000Z',
        timezone: 'America/Los_Angeles'
      });

    const chore = await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 50,
      mode: 'each',
      kidIds: [riley.id, sam.id],
      repeat: 'daily'
    });

    // Exactly 08:00:00 PDT -> must NOT award early_bird
    await service.checkChore(rileySession, chore.id);
    expect((await store.getMember(riley.id))?.badges.early_bird).toBeUndefined();

    // Next morning 2026-10-31 at 07:59:59 PDT (14:59:59 UTC) -> MUST award early_bird immediately on checkChore!
    clock.set('2026-10-31T14:59:59.000Z');
    const earlyComp = await service.checkChore(rileySession, chore.id);
    const earnedAt = (await store.getMember(riley.id))?.badges.early_bird;
    expect(earnedAt).toBe('2026-10-31T14:59:59.000Z');

    const celId = makeBadgeCelebrationId(riley.id, 'early_bird');
    expect((await store.listUnseenCelebrationsForKid(riley.id)).map((c) => c.id)).toContain(celId);

    // Undoing the pending completion NEVER revokes early_bird
    await service.undoCompletion(rileySession, earlyComp.id);
    expect((await store.getMember(riley.id))?.badges.early_bird).toBe(earnedAt);

    // Re-checking before 08:00 does NOT duplicate celebration or alter earnedAt
    await service.markCelebrationsSeen(rileySession, [celId]);
    clock.set('2026-10-31T14:59:59.500Z');
    await service.checkChore(rileySession, chore.id);
    expect((await store.getMember(riley.id))?.badges.early_bird).toBe(earnedAt);
    expect(
      (await store.listUnseenCelebrationsForKid(riley.id)).filter((c) => c.id === celId)
    ).toHaveLength(0);

    // After DST fall-back (PST = UTC-8): 2026-11-01 08:00 PST = 16:00 UTC -> NOT early bird for Sam
    clock.set('2026-11-01T16:00:00.000Z');
    await service.checkChore(samSession, chore.id);
    expect((await store.getMember(sam.id))?.badges.early_bird).toBeUndefined();

    // Next winter PST day 2026-11-02 07:30 PST = 15:30 UTC (same UTC hour was 08:30 PDT!) -> awards early_bird!
    clock.set('2026-11-02T15:30:00.000Z');
    await service.checkChore(samSession, chore.id);
    expect((await store.getMember(sam.id))?.badges.early_bird).toBe('2026-11-02T15:30:00.000Z');
  });

  it('awards super_saver when $10.00+ is held simultaneously across active Goals and never revokes on payout or move to Vault', async () => {
    const { store, clock, service, parentSession, riley, rileySession } = await seedFamily({
      initialIso: '2026-06-15T19:00:00.000Z'
    });

    // Give Riley $15.00 spendable via approved did-request
    const req = await service.createRequest(rileySession, {
      kind: 'did',
      name: 'Cleaned garage',
      icon: 'broom',
      amountCents: 1500
    });
    await service.approveDidRequest(parentSession, req.id);

    const bikeGoal = await service.createKidGoal(rileySession, {
      name: 'Bike',
      targetCents: 2000
    });
    const legoGoal = await service.createKidGoal(rileySession, {
      name: 'Lego set',
      targetCents: 1000
    });

    // $6.00 + $3.99 = $9.99 across Goals -> NOT yet super_saver
    await service.depositToKidGoal(rileySession, { goalId: bikeGoal.id, amountCents: 600 });
    await service.depositToKidGoal(rileySession, { goalId: legoGoal.id, amountCents: 399 });
    expect((await store.getMember(riley.id))?.badges.super_saver).toBeUndefined();

    // +$0.01 -> $10.00 across active Goals -> awards super_saver immediately!
    clock.set('2026-06-15T19:05:00.000Z');
    await service.depositToKidGoal(rileySession, { goalId: legoGoal.id, amountCents: 1 });

    const earnedAt = (await store.getMember(riley.id))?.badges.super_saver;
    expect(earnedAt).toBe('2026-06-15T19:05:00.000Z');

    const celId = makeBadgeCelebrationId(riley.id, 'super_saver');
    const unseen = await store.listUnseenCelebrationsForKid(riley.id);
    expect(unseen.find((c) => c.id === celId)).toMatchObject({
      kind: 'badge',
      payload: {
        badgeKey: 'super_saver',
        badgeName: 'Super saver'
      }
    });

    // Mark seen, then pay out Bike goal ($6 -> $0) and move Lego goal ($4 -> Vault):
    // Goal total drops to $0.00, yet super_saver is NEVER revoked!
    await service.markCelebrationsSeen(rileySession, [celId]);
    await service.payoutGoal(parentSession, { goalId: bikeGoal.id, archiveAfter: true });
    await service.moveGoalMoneyToVault(parentSession, { goalId: legoGoal.id, amountCents: 400 });
    expect((await store.getMember(riley.id))?.badges.super_saver).toBe(earnedAt);

    // Depositing again later does not duplicate celebration or overwrite earnedAt
    clock.set('2026-06-15T19:15:00.000Z');
    const newGoal = await service.createKidGoal(rileySession, {
      name: 'Skateboard',
      targetCents: 1500
    });
    const bonusReq = await service.createRequest(rileySession, {
      kind: 'did',
      name: 'Yard work',
      icon: 'plant',
      amountCents: 1200
    });
    await service.approveDidRequest(parentSession, bonusReq.id);
    await service.depositToKidGoal(rileySession, { goalId: newGoal.id, amountCents: 1000 });
    expect((await store.getMember(riley.id))?.badges.super_saver).toBe(earnedAt);
    expect(
      (await store.listUnseenCelebrationsForKid(riley.id)).filter((c) => c.id === celId)
    ).toHaveLength(0);
  });

  it('awards streak_5, streak_7, and all_week (strictly Mon–Sun), survives streak resets and past Habit edits without revocation', async () => {
    // Start Wednesday 2026-06-10 12:00 PDT
    const startDay = parseLocalDay('2026-06-10');
    const { store, clock, service, parentSession, riley, rileySession } = await seedFamily({
      initialIso: noonPdtIso(startDay)
    });

    const habit = await service.createHabit(parentSession, {
      name: 'Brush teeth',
      icon: 'toothbrush'
    });
    await service.setKidHabits(parentSession, riley.id, [habit.id]);

    // 7 consecutive Perfect days split across two weeks: Wed Jun 10 .. Tue Jun 16
    for (let offset = 0; offset < 7; offset += 1) {
      const day = addLocalDays(startDay, offset);
      clock.set(noonPdtIso(day));
      if (offset > 0) {
        await service.rolloverToNow();
      }
      await service.toggleKidHabitCheck(rileySession, habit.id, true);
    }

    // Roll over Tue Jun 16 on Wed Jun 17 -> streak = 7, best = 7
    clock.set(noonPdtIso(parseLocalDay('2026-06-17')));
    await service.rolloverToNow();

    let member = await store.getMember(riley.id);
    expect(member?.streak).toEqual({ current: 7, best: 7 });
    // streak_5 and streak_7 ARE earned; all_week is NOT earned because the 7 days spanned 2 weeks!
    expect(member?.badges.streak_5).toBeDefined();
    expect(member?.badges.streak_7).toBeDefined();
    expect(member?.badges.all_week).toBeUndefined();

    // Skip Wed Jun 17 -> roll over on Thu Jun 18 -> streak resets to 0, badges NEVER revoked!
    clock.set(noonPdtIso(parseLocalDay('2026-06-18')));
    await service.rolloverToNow();
    member = await store.getMember(riley.id);
    expect(member?.streak.current).toBe(0);
    expect(member?.badges.streak_5).toBeDefined();
    expect(member?.badges.streak_7).toBeDefined();

    // Now complete a full Monday–Sunday week: Mon 2026-06-22 .. Sun 2026-06-28
    // Skip Tue Jun 23 initially, then have Parent check Tue Jun 23 on Sun Jun 28 so we also test past-day Habit edit!
    const monStart = parseLocalDay('2026-06-22');
    for (let offset = 0; offset < 7; offset += 1) {
      const day = addLocalDays(monStart, offset);
      clock.set(noonPdtIso(day));
      await service.rolloverToNow();
      if (day !== parseLocalDay('2026-06-23')) {
        await service.toggleKidHabitCheck(rileySession, habit.id, true);
      }
    }

    // On Sunday 2026-06-28, Parent retroactively checks past Tuesday 2026-06-23 in the week grid
    await service.toggleParentHabitCheck(
      parentSession,
      riley.id,
      habit.id,
      parseLocalDay('2026-06-23'),
      true
    );
    // Sun Jun 28 hasn't rolled over yet, so still 6 frozen perfect days in Mon–Sun week
    expect((await store.getMember(riley.id))?.badges.all_week).toBeUndefined();

    // Advance to Monday 2026-06-29 and roll over Sun Jun 28 -> all 7 days of Mon Jun 22..Sun Jun 28 are Perfect -> all_week awarded!
    clock.set(noonPdtIso(parseLocalDay('2026-06-29')));
    await service.rolloverToNow();

    const allWeekEarnedAt = (await store.getMember(riley.id))?.badges.all_week;
    expect(allWeekEarnedAt).toBe(noonPdtIso(parseLocalDay('2026-06-29')));
    expect(
      (await store.listUnseenCelebrationsForKid(riley.id)).some(
        (c) => c.id === makeBadgeCelebrationId(riley.id, 'all_week')
      )
    ).toBe(true);

    // Repeating rollover is completely idempotent (no rev bump, no duplicate celebrations)
    const revAfterAllWeek = (await service.getRevision()).rev;
    await service.rolloverToNow();
    expect((await service.getRevision()).rev).toBe(revAfterAllWeek);
    expect(
      (await store.listUnseenCelebrationsForKid(riley.id)).filter(
        (c) => c.id === makeBadgeCelebrationId(riley.id, 'all_week')
      )
    ).toHaveLength(1);

    // Parent unchecks a past habit day in a subsequent week -> NEVER revokes all_week, streak_5, or streak_7!
    await service.toggleKidHabitCheck(rileySession, habit.id, true);
    clock.set(noonPdtIso(parseLocalDay('2026-06-30')));
    await service.rolloverToNow();
    await service.toggleParentHabitCheck(
      parentSession,
      riley.id,
      habit.id,
      parseLocalDay('2026-06-29'),
      false
    );

    member = await store.getMember(riley.id);
    expect(member?.badges.all_week).toBe(allWeekEarnedAt);
    expect(member?.badges.streak_5).toBeDefined();
    expect(member?.badges.streak_7).toBeDefined();
  });

  it('returns all 6 Badges with earned status & timestamps on /progress, respects celebrationsOn, and passes a 30-day fixture earning all 6 Badges', async () => {
    // Start Monday 2026-06-01 12:00 PDT
    const startDay = parseLocalDay('2026-06-01');
    const { db, store, clock, service, parentSession, riley, rileySession } = await seedFamily({
      initialIso: noonPdtIso(startDay)
    });

    // Initially /progress returns all 6 Badges, all upcoming (earned: false, earnedAt: null)
    const initialProgress = await service.getKidProgressView(rileySession);
    expect(initialProgress.badges).toHaveLength(6);
    expect(initialProgress.badges.map((b) => b.key)).toEqual([...BADGE_KEYS]);
    expect(initialProgress.badges.every((b) => !b.earned && b.earnedAt === null)).toBe(true);

    const dailyChore = await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 100,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });
    const goal = await service.createKidGoal(rileySession, {
      name: 'New bike',
      targetCents: 2500
    });

    // 30-day fixture (Mon 2026-06-01 .. Tue 2026-06-30):
    // - Day 1 (Jun 1): check chore at 07:30 PDT -> early_bird; approve $1.00 -> first_dollar
    // - Days 1..7 (Mon Jun 1..Sun Jun 7): all 7 perfect -> streak_5 (Day 5), streak_7 & all_week (Day 7)
    // - Day 12 (Jun 12): deposit $10.00 into goal -> super_saver
    // - Day 15 (Jun 15): skip day -> streak resets to 0 (badges stay!)
    // - Day 20 (Jun 20): pay out goal -> goal balance drops to $0 (super_saver stays!)
    for (let offset = 0; offset < 30; offset += 1) {
      const day = addLocalDays(startDay, offset);
      // Day 1 at 07:30 PDT (14:30 UTC), other days at 12:00 PDT (19:00 UTC)
      clock.set(offset === 0 ? `${day}T14:30:00.000Z` : noonPdtIso(day));
      if (offset > 0) {
        await service.rolloverToNow();
      }

      if (offset === 14) {
        // Skip Jun 15 to reset streak
        continue;
      }

      const comp = await service.checkChore(rileySession, dailyChore.id);
      await service.approveCompletion(parentSession, comp.id);

      if (offset === 11) {
        await service.depositToKidGoal(rileySession, { goalId: goal.id, amountCents: 1000 });
      }
      if (offset === 19) {
        await service.payoutGoal(parentSession, { goalId: goal.id, archiveAfter: false });
      }
    }

    // Roll over Day 30 on Wed 2026-07-01
    clock.set(noonPdtIso(parseLocalDay('2026-07-01')));
    await service.rolloverToNow();

    // Verify all 6 Badges are earned on /progress with non-null ISO timestamps
    const finalProgress = await service.getKidProgressView(rileySession);
    expect(finalProgress.badges).toHaveLength(6);
    for (const badge of finalProgress.badges) {
      expect(badge.earned).toBe(true);
      expect(typeof badge.earnedAt).toBe('string');
      expect(Number.isNaN(new Date(badge.earnedAt!).getTime())).toBe(false);
      expect(badge.name.length).toBeGreaterThan(0);
      expect(badge.description.length).toBeGreaterThan(0);
      expect(badge.icon.length).toBeGreaterThan(0);
    }

    // Exactly 6 badge celebration documents exist for Riley (1 per badge key)
    const celSnap = await db
      .collection(COLLECTIONS.celebrations)
      .where('kidId', '==', riley.id)
      .where('kind', '==', 'badge')
      .get();
    expect(celSnap.size).toBe(6);
    expect(celSnap.docs.map((d) => d.id).sort()).toEqual(
      BADGE_KEYS.map((key) => makeBadgeCelebrationId(riley.id, key)).sort()
    );

    // Celebrations off switch hides Badge Celebrations on Home; turning back on shows them
    await service.setCelebrationsEnabled(rileySession, riley.id, false);
    const mutedHome = await service.getKidHomeView(rileySession);
    expect(mutedHome.unseenCelebrations).toEqual([]);

    await service.setCelebrationsEnabled(rileySession, riley.id, true);
    const activeHome = await service.getKidHomeView(rileySession);
    const badgeCels = activeHome.unseenCelebrations.filter((c) => c.kind === 'badge');
    expect(badgeCels).toHaveLength(6);

    // Ledger remains 100% reconciled
    const reconciliation = await service.reconcileFamilyLedgers();
    expect(reconciliation.ok).toBe(true);
    expect((await store.listDayRecordsForKid(riley.id)).length).toBe(30);
  });

  it('treats transient post-commit badge evaluation failures as non-fatal so committed money operations still succeed', async () => {
    // Thursday 2026-06-18 07:30 PDT (14:30 UTC -> triggers early_bird on checkChore)
    const { store, clock, service, parentSession, riley, rileySession } = await seedFamily({
      initialIso: '2026-06-18T14:30:00.000Z'
    });

    const awardSpy = vi
      .spyOn(store, 'awardKidBadges')
      .mockRejectedValue(new Error('Transient badge store outage'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const chore = await service.createChore(parentSession, {
        name: 'Feed dog',
        icon: 'pet',
        rewardCents: 150,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily'
      });

      // checkChore (early_bird) succeeds despite badge store outage
      const comp = await service.checkChore(rileySession, chore.id);
      expect(comp.status).toBe('pending');

      // approveCompletion (first_dollar) succeeds despite badge store outage
      const approved = await service.approveCompletion(parentSession, comp.id);
      expect(approved.member.spendableCents).toBe(150);

      // approveDidRequest (first_dollar) succeeds despite badge store outage
      const didReq = await service.createRequest(rileySession, {
        kind: 'did',
        name: 'Cleaned patio',
        icon: 'broom',
        amountCents: 1200
      });
      const approvedReq = await service.approveDidRequest(parentSession, didReq.id);
      expect(approvedReq.member.spendableCents).toBe(1350);

      // depositToKidGoal (super_saver) and moveGoalMoneyToGoal (super_saver) succeed despite outage
      const g1 = await service.createKidGoal(rileySession, { name: 'Bike', targetCents: 1500 });
      const g2 = await service.createKidGoal(rileySession, { name: 'Helmet', targetCents: 1500 });
      const deposited = await service.depositToKidGoal(rileySession, {
        goalId: g1.id,
        amountCents: 1000,
        depositId: 'dep-nonfatal-1'
      });
      expect(deposited.depositedCents).toBe(1000);
      const moved = await service.moveGoalMoneyToGoal(parentSession, {
        sourceGoalId: g1.id,
        targetGoalId: g2.id,
        amountCents: 200,
        transferId: 'xfer-nonfatal-1'
      });
      expect(moved.targetGoal.balanceCents).toBe(200);

      // rolloverToNow paying Friday Allowance (first_dollar) succeeds despite outage
      await service.updateKidAllowance(parentSession, riley.id, { cents: 500, payday: 5 });
      clock.set('2026-06-19T14:30:00.000Z');
      const rollover = await service.rolloverToNow();
      expect(rollover.totalAllowancesPaidCount).toBe(1);
      expect((await store.getMember(riley.id))?.spendableCents).toBe(850); // 1350 - 1000 + 500

      expect(awardSpy).toHaveBeenCalled();
      expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
    } finally {
      awardSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});
