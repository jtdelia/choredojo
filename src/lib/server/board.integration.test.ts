import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import {
  BOARD_PARENT_IDLE_TIMEOUT_MS,
  BOARD_VIEW_IDLE_TIMEOUT_MS,
  parseLocalDay
} from '$lib/server/domain';
import { createFamilyService, type FamilyService } from '$lib/server/family-service';
import { createFamilyStore, disposeRuntimeAdminApp } from '$lib/server/store';
import { createFakeClock, type FakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from '$lib/server/testing/emulators';

const FAST_TEST_PIN_PARAMS = { t: 1, m: 64, p: 1, dkLen: 32 };

async function issueEmulatorGoogleIdToken(input: {
  email: string;
  displayName?: string;
}): Promise<string> {
  const { authHost } = getEmulatorConfig();
  const postBody = new URLSearchParams({
    id_token: JSON.stringify({
      sub: `google-${input.email}`,
      email: input.email,
      email_verified: true,
      name: input.displayName ?? 'Parent'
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

async function seedBoardFamily(initialIso = '2026-06-15T16:00:00.000Z'): Promise<{
  service: FamilyService;
  clock: FakeClock;
  parentSession: Awaited<ReturnType<FamilyService['completeSetup']>>['session'];
  parentId: string;
  riley: Awaited<ReturnType<FamilyService['completeSetup']>>['kids'][number];
  sam: Awaited<ReturnType<FamilyService['completeSetup']>>['kids'][number];
  boardToken: string;
  boardSession: Awaited<ReturnType<FamilyService['markDeviceAsFamilyBoard']>>['session'];
}> {
  const clock = createFakeClock(initialIso);
  const service = createFamilyService({
    store: createFamilyStore(getTestFirestore()),
    clock,
    defaultTimezone: 'America/Los_Angeles',
    googleVerifier: createGoogleIdTokenVerifier({
      auth: getTestAuth(),
      allowlist: ['mom@family.org', 'dad@family.org']
    }),
    allowlistedParentEmails: ['mom@family.org', 'dad@family.org'],
    pinHashParams: FAST_TEST_PIN_PARAMS
  });

  const momToken = await issueEmulatorGoogleIdToken({
    email: 'mom@family.org',
    displayName: 'Alex'
  });
  const momSignIn = await service.signInWithGoogle(momToken);
  const setup = await service.completeSetup(momSignIn.session, {
    familyName: 'The Tanaka Family',
    timezone: 'America/Los_Angeles',
    parent: { name: 'Alex', color: 'ember', avatar: '🥋', pin: '1234' },
    kids: [
      { name: 'Riley', age: 9, color: 'ocean', avatar: '🦊', pin: '2222' },
      { name: 'Sam', age: 6, color: 'forest', avatar: '🚀', pin: '3333' }
    ]
  });

  // Create a second parent session for co-parent to mark as a Family board so parentSession stays live for setup actions
  const dadToken = await issueEmulatorGoogleIdToken({
    email: 'dad@family.org',
    displayName: 'Jordan'
  });
  const dadSignIn = await service.signInWithGoogle(dadToken);
  const board = await service.markDeviceAsFamilyBoard(dadSignIn.session, {
    label: 'Kitchen tablet'
  });

  return {
    service,
    clock,
    parentSession: setup.session,
    parentId: setup.parent.id,
    riley: setup.kids[0],
    sam: setup.kids[1],
    boardToken: board.token,
    boardSession: board.session
  };
}

describe('Family board service (emulator integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('builds one read-only column per active Kid with Balance (spendable + goals + vault), today progress ring, live Chore statuses (including First-to-finish), live Habit checks, streak, and belt', async () => {
    const { service, parentSession, riley, sam, boardSession } = await seedBoardFamily();

    // Add a third kid and archive them -> must NOT appear on the board
    const archivedKid = await service.addKid(parentSession, {
      name: 'Taylor',
      color: 'berry',
      avatar: 'T',
      pin: '4444'
    });
    await service.archiveKid(parentSession, archivedKid.id);

    // Assign habits to Riley (2) and Sam (1)
    const habitsPool = await service.listFamilyHabits(parentSession);
    const makeBed = habitsPool.find((h) => h.id === 'make-bed') ?? habitsPool[0];
    const tidyRoom = habitsPool.find((h) => h.id === 'tidy-room') ?? habitsPool[1];
    await service.setKidHabits(parentSession, riley.id, [makeBed.id, tidyRoom.id]);
    await service.setKidHabits(parentSession, sam.id, [makeBed.id]);

    // Create chores:
    // 1. Daily each chore for both kids ($1.00)
    const dishes = await service.createChore(parentSession, {
      name: 'Load dishwasher',
      icon: 'dishes',
      rewardCents: 100,
      mode: 'each',
      kidIds: [riley.id, sam.id],
      repeat: 'daily'
    });
    // 2. Daily each chore for Riley only ($0.50) -> will be sent back with reason
    const feedDog = await service.createChore(parentSession, {
      name: 'Feed dog',
      icon: 'pet',
      rewardCents: 50,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });
    // 3. First-to-finish race chore for both kids ($0.75) -> Riley claims it, Sam sees "Riley's on it"
    const takeTrash = await service.createChore(parentSession, {
      name: 'Take out trash',
      icon: 'trash',
      rewardCents: 75,
      mode: 'race',
      kidIds: [riley.id, sam.id],
      repeat: 'daily'
    });
    // 4. Disabled chore -> must not appear
    await service.createChore(parentSession, {
      name: 'Disabled chore',
      icon: 'broom',
      rewardCents: 25,
      enabled: false,
      mode: 'each',
      kidIds: [riley.id, sam.id],
      repeat: 'daily'
    });
    // 5. Future one-time chore -> not due today
    await service.createChore(parentSession, {
      name: 'Future chore',
      icon: 'star',
      rewardCents: 200,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'once',
      onceOn: parseLocalDay('2026-06-20')
    });

    // Give Riley money across spendable, goal, and vault (via cash-out + deposit + chore approval)
    // Credit $10.00 -> cash out $5.00 (20% vault => $1.00 vault, $5.00 spendable left) -> deposit $2.00 to goal ($3.00 spendable, $2.00 goal, $1.00 vault)
    await service.applyManualAdjustment(parentSession, riley.id, {
      direction: 'credit',
      amountCents: 1000,
      note: 'Opening balance'
    });

    const rileyAsKid = await service.switchProfile(boardSession, riley.id, '2222');
    // Riley creates a goal and deposits $2.00, requests $5.00 cash-out
    const bikeGoal = await service.createKidGoal(rileyAsKid, {
      name: 'New Bike',
      targetCents: 5000
    });
    await service.depositToKidGoal(rileyAsKid, {
      goalId: bikeGoal.id,
      amountCents: 200
    });
    const cashout = await service.requestCashout(rileyAsKid, 500);

    // Riley checks dishes (will be approved -> +$1.00 spendable), feedDog (will be sent back), takeTrash (remains pending)
    const rileyDishesComp = await service.checkChore(rileyAsKid, dishes.id);
    const rileyFeedComp = await service.checkChore(rileyAsKid, feedDog.id);
    await service.checkChore(rileyAsKid, takeTrash.id);

    // Riley checks 1 of 2 habits
    await service.toggleKidHabitCheck(rileyAsKid, makeBed.id, true);

    // Lock board back before parent approves via parentSession
    await service.lockBoard(rileyAsKid);

    // Parent approves cash-out ($5.00 at 20% => $1.00 Vault, $4.00 cash handed to kid)
    await service.approveCashout(parentSession, cashout.id);
    // Parent approves Riley's dishes (+$1.00 spendable) and sends back feedDog with reason
    await service.approveCompletion(parentSession, rileyDishesComp.id);
    await service.sendBackCompletion(parentSession, rileyFeedComp.id, 'Refill the water bowl too');

    // Expected Riley balance:
    // spendable: 1000 - 200 (goal) - 500 (cashout) + 100 (dishes) = 400
    // goals: 200
    // vault: 100 (20% of 500)
    // total Balance = 400 + 200 + 100 = 700 cents ($7.00)

    const view = await service.getFamilyBoardView(boardSession);

    expect(view.today).toBe('2026-06-15');
    expect(view.timezone).toBe('America/Los_Angeles');
    expect(view.familyName).toBe('The Tanaka Family');
    expect(view.kids.map((k) => k.name)).toEqual(['Riley', 'Sam']);

    const rileyCol = view.kids[0];
    expect(rileyCol).toMatchObject({
      id: riley.id,
      name: 'Riley',
      age: 9,
      avatar: '🦊',
      color: 'ocean',
      balanceCents: 700,
      // Riley due: 3 chores (dishes approved, takeTrash pending, feedDog sent_back) + 2 habits (1 checked) => done 3 / due 5
      todayProgress: { doneCount: 3, dueCount: 5 },
      streak: { current: 0, best: 0 },
      belt: 'white',
      beltName: 'White'
    });
    expect(rileyCol.habits).toEqual([
      { id: makeBed.id, name: makeBed.name, icon: makeBed.icon, checked: true },
      { id: tidyRoom.id, name: tidyRoom.name, icon: tidyRoom.icon, checked: false }
    ]);
    expect(rileyCol.chores).toEqual([
      {
        choreId: feedDog.id,
        name: 'Feed dog',
        icon: 'pet',
        mode: 'each',
        rewardCents: 50,
        status: 'sent_back',
        countsAsDue: true,
        reason: 'Refill the water bowl too'
      },
      {
        choreId: takeTrash.id,
        name: 'Take out trash',
        icon: 'trash',
        mode: 'race',
        rewardCents: 75,
        status: 'pending',
        countsAsDue: true
      },
      {
        choreId: dishes.id,
        name: 'Load dishwasher',
        icon: 'dishes',
        mode: 'each',
        rewardCents: 100,
        status: 'approved',
        countsAsDue: true
      }
    ]);

    const samCol = view.kids[1];
    // Sam due: dishes (due), takeTrash (taken_by_sibling -> does NOT count as due!) + 1 habit (unchecked) => done 0 / due 2
    expect(samCol).toMatchObject({
      id: sam.id,
      name: 'Sam',
      age: 6,
      avatar: '🚀',
      color: 'forest',
      balanceCents: 0,
      todayProgress: { doneCount: 0, dueCount: 2 },
      streak: { current: 0, best: 0 },
      belt: 'white',
      beltName: 'White'
    });
    expect(samCol.habits).toEqual([
      { id: makeBed.id, name: makeBed.name, icon: makeBed.icon, checked: false }
    ]);
    expect(samCol.chores).toEqual([
      {
        choreId: dishes.id,
        name: 'Load dishwasher',
        icon: 'dishes',
        mode: 'each',
        rewardCents: 100,
        status: 'due',
        countsAsDue: true
      },
      {
        choreId: takeTrash.id,
        name: 'Take out trash',
        icon: 'trash',
        mode: 'race',
        rewardCents: 75,
        status: 'taken_by_sibling',
        countsAsDue: false,
        takenByKidId: riley.id,
        takenByName: 'Riley',
        siblingStatus: 'pending'
      }
    ]);
  });

  it('requires a live board session for getFamilyBoardView and enforces strict read-only access while locked', async () => {
    const { service, parentSession, riley, boardSession } = await seedBoardFamily();

    const habitsPool = await service.listFamilyHabits(parentSession);
    const habit = habitsPool[0];
    await service.setKidHabits(parentSession, riley.id, [habit.id]);

    const chore = await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 50,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });

    // Link a kid device to create a pending completion for approval/undo attempts
    const code = await service.createDeviceLinkCode(parentSession, { lockedKidId: riley.id });
    const kidDevice = await service.redeemDeviceLinkCode(code.code);
    const pendingComp = await service.checkChore(kidDevice.session, chore.id);

    // Non-board sessions cannot call getFamilyBoardView
    await expect(service.getFamilyBoardView(null)).rejects.toMatchObject({
      name: 'FamilyServiceError',
      code: 'unauthenticated'
    });
    await expect(service.getFamilyBoardView(parentSession)).rejects.toMatchObject({
      name: 'FamilyServiceError',
      code: 'forbidden'
    });
    await expect(service.getFamilyBoardView(kidDevice.session)).rejects.toMatchObject({
      name: 'FamilyServiceError',
      code: 'forbidden'
    });

    // Locked board session can read the board view...
    const view = await service.getFamilyBoardView(boardSession);
    expect(view.kids).toHaveLength(2);

    // ...but cannot mutate ANY kid or parent state while locked!
    await expect(service.checkChore(boardSession, chore.id)).rejects.toMatchObject({
      code: 'forbidden'
    });
    await expect(service.undoCompletion(boardSession, pendingComp.id)).rejects.toMatchObject({
      code: 'forbidden'
    });
    await expect(service.toggleKidHabitCheck(boardSession, habit.id, true)).rejects.toMatchObject({
      code: 'forbidden'
    });
    await expect(
      service.createRequest(boardSession, {
        kind: 'did',
        name: 'Swept porch',
        icon: 'broom',
        amountCents: 50
      })
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(service.approveCompletion(boardSession, pendingComp.id)).rejects.toMatchObject({
      code: 'forbidden'
    });
    await expect(
      service.sendBackCompletion(boardSession, pendingComp.id, 'Try again')
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(service.approveAllCompletions(boardSession)).rejects.toMatchObject({
      code: 'forbidden'
    });
  });

  it('supports Kid PIN -> Home and Parent PIN -> Approvals flows and enforces 2-minute Kid and 5-minute Parent idle lockouts', async () => {
    const { service, clock, parentSession, parentId, riley, boardToken, boardSession } =
      await seedBoardFamily();

    const chore = await service.createChore(parentSession, {
      name: 'Brush teeth',
      icon: 'toothbrush',
      rewardCents: 25,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });

    // Kid PIN unlocks Kid Home
    const asRiley = await service.switchProfile(boardSession, riley.id, '2222');
    expect(asRiley).toMatchObject({
      kind: 'board',
      activeMemberId: riley.id,
      activeMemberRole: 'kid',
      canAccessParent: false
    });
    const rileyHome = await service.getKidHomeView(asRiley);
    expect(rileyHome.kid.id).toBe(riley.id);

    // Active within 2 minutes -> still allowed; non-rev resolveSession refreshes lastSeenAt
    clock.advanceMs(BOARD_VIEW_IDLE_TIMEOUT_MS - 10_000);
    const refreshedKid = await service.resolveSession(boardToken);
    expect(refreshedKid?.activeMemberId).toBe(riley.id);
    const completion = await service.checkChore(refreshedKid, chore.id);
    expect(completion.status).toBe('pending');

    // Idle for 2 full minutes -> server-side auto-locks Kid profile back to board
    clock.advanceMs(BOARD_VIEW_IDLE_TIMEOUT_MS);
    await expect(service.getKidHomeView(refreshedKid)).rejects.toMatchObject({
      code: 'forbidden'
    });
    const afterKidTimeout = await service.resolveSession(boardToken);
    expect(afterKidTimeout).toMatchObject({
      kind: 'board',
      activeMemberId: null,
      activeMemberRole: null,
      canAccessParent: false
    });

    // Parent PIN unlocks Approvals
    const asParent = await service.switchProfile(afterKidTimeout, parentId, '1234');
    expect(asParent).toMatchObject({
      kind: 'board',
      activeMemberId: parentId,
      activeMemberRole: 'parent',
      canAccessParent: true
    });
    const queue = await service.getApprovalsQueueView(asParent);
    expect(queue.completions).toHaveLength(1);

    // Still unlocked after 2 minutes (kid timeout does NOT lock parent!)
    clock.advanceMs(BOARD_VIEW_IDLE_TIMEOUT_MS + 30_000);
    const stillParent = await service.resolveSession(boardToken);
    expect(stillParent?.canAccessParent).toBe(true);
    await service.approveCompletion(stillParent, completion.id);

    // Idle for 5 full minutes -> server-side auto-locks Parent back to board
    clock.advanceMs(BOARD_PARENT_IDLE_TIMEOUT_MS);
    await expect(service.getApprovalsQueueView(stillParent)).rejects.toMatchObject({
      code: 'forbidden'
    });
    const afterParentTimeout = await service.resolveSession(boardToken);
    expect(afterParentTimeout).toMatchObject({
      kind: 'board',
      activeMemberId: null,
      activeMemberRole: null,
      parentUnlockedAt: null,
      canAccessParent: false
    });
  });

  it('keeps Firestore store reads strictly O(1) as Kids, Chores, Habits, Completions, and Goals scale up', async () => {
    const clock = createFakeClock('2026-06-15T16:00:00.000Z');
    const rawStore = createFamilyStore(getTestFirestore());

    const readMethods = new Set([
      'getFamily',
      'getRevision',
      'getMember',
      'getMemberByEmail',
      'listMembers',
      'getChore',
      'listChores',
      'getHabit',
      'listHabits',
      'listHabitChecksInRange',
      'listHabitChecksForKidInRange',
      'getCompletion',
      'listCompletionsForDate',
      'listPendingCompletions',
      'listCompletionsForKidOnDate',
      'getRequest',
      'listPendingRequests',
      'listRequestsForKid',
      'listUnseenCelebrationsForKid',
      'listLedgerEntries',
      'listGoals',
      'getGoal',
      'listCashouts',
      'getCashout',
      'listDayRecordsForKid',
      'getDayRecord',
      'getSession',
      'getSessionById',
      'listSessions'
    ]);

    let readCallCount = 0;
    const countingStore = new Proxy(rawStore, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (typeof prop === 'string' && readMethods.has(prop) && typeof value === 'function') {
          return (...args: unknown[]) => {
            readCallCount += 1;
            return value.apply(target, args);
          };
        }
        return value;
      }
    });

    const service = createFamilyService({
      store: countingStore,
      clock,
      defaultTimezone: 'America/Los_Angeles',
      googleVerifier: createGoogleIdTokenVerifier({
        auth: getTestAuth(),
        allowlist: ['mom@family.org', 'dad@family.org']
      }),
      allowlistedParentEmails: ['mom@family.org', 'dad@family.org'],
      pinHashParams: FAST_TEST_PIN_PARAMS
    });

    const momToken = await issueEmulatorGoogleIdToken({
      email: 'mom@family.org',
      displayName: 'Alex'
    });
    const momSignIn = await service.signInWithGoogle(momToken);
    const setup = await service.completeSetup(momSignIn.session, {
      familyName: 'Budget Family',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '2222' }]
    });

    const dadToken = await issueEmulatorGoogleIdToken({
      email: 'dad@family.org',
      displayName: 'Jordan'
    });
    const dadSignIn = await service.signInWithGoogle(dadToken);
    const board = await service.markDeviceAsFamilyBoard(dadSignIn.session);

    // Baseline: 1 kid, 1 chore, 1 habit
    const habitsPool = await service.listFamilyHabits(setup.session);
    await service.setKidHabits(setup.session, setup.kids[0].id, [habitsPool[0].id]);
    await service.createChore(setup.session, {
      name: 'Chore 1',
      icon: 'star',
      rewardCents: 50,
      mode: 'each',
      kidIds: [setup.kids[0].id],
      repeat: 'daily'
    });

    readCallCount = 0;
    const smallView = await service.getFamilyBoardView(board.session);
    const readsSmall = readCallCount;
    expect(smallView.kids).toHaveLength(1);

    // Scale up to 4 kids, 12 chores (including race chores), 6 habits per kid, completions, habit checks, and 8 goals
    const kid2 = await service.addKid(setup.session, {
      name: 'Sam',
      color: 'forest',
      avatar: 'S',
      pin: '3333'
    });
    const kid3 = await service.addKid(setup.session, {
      name: 'Casey',
      color: 'berry',
      avatar: 'C',
      pin: '4444'
    });
    const kid4 = await service.addKid(setup.session, {
      name: 'Morgan',
      color: 'teal',
      avatar: 'M',
      pin: '5555'
    });
    const allKids = [setup.kids[0], kid2, kid3, kid4];
    const allKidIds = allKids.map((k) => k.id);
    const sixHabitIds = habitsPool.slice(0, 6).map((h) => h.id);

    for (const kid of allKids) {
      await service.setKidHabits(setup.session, kid.id, sixHabitIds);
      const kidSession = await service.switchProfile(setup.session, kid.id);
      await service.createKidGoal(kidSession, { name: `${kid.name} Goal 1`, targetCents: 1000 });
      await service.createKidGoal(kidSession, { name: `${kid.name} Goal 2`, targetCents: 2000 });
      await service.toggleKidHabitCheck(kidSession, sixHabitIds[0], true);
      await service.toggleKidHabitCheck(kidSession, sixHabitIds[1], true);
      await service.switchProfile(kidSession, setup.parent.id);
    }

    for (let i = 2; i <= 12; i += 1) {
      const chore = await service.createChore(setup.session, {
        name: `Chore ${i}`,
        icon: 'broom',
        rewardCents: 50,
        mode: i % 3 === 0 ? 'race' : 'each',
        kidIds: allKidIds,
        repeat: 'daily'
      });
      const rileySession = await service.switchProfile(setup.session, setup.kids[0].id);
      await service.checkChore(rileySession, chore.id);
      await service.switchProfile(setup.session, setup.parent.id);
    }

    readCallCount = 0;
    const largeView = await service.getFamilyBoardView(board.session);
    const readsLarge = readCallCount;

    expect(largeView.kids).toHaveLength(4);
    expect(readsSmall).toBeLessThanOrEqual(8);
    expect(readsLarge).toBe(readsSmall);
  });
});
