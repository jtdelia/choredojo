import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from './auth';
import { parseLocalDay } from './domain';
import { createFamilyService } from './family-service';
import { createFamilyStore } from './store';
import { createFakeClock } from './testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from './testing/emulators';

async function issueEmulatorGoogleIdToken(params: {
  email: string;
  displayName?: string;
  emailVerified?: boolean;
}): Promise<string> {
  const { authHost } = getEmulatorConfig();
  const postBody = new URLSearchParams({
    id_token: JSON.stringify({
      sub: `google-${params.email}`,
      email: params.email,
      email_verified: params.emailVerified ?? true,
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
    throw new Error(
      `Auth emulator signInWithIdp failed (${response.status}): ${await response.text()}`
    );
  }

  const data = (await response.json()) as { idToken: string };
  return data.idToken;
}

const FAST_TEST_PIN_PARAMS = { m: 64, t: 1, p: 1, dkLen: 32 } as const;

async function setupCoreLoopFamily(options: { now?: string; timezone?: string } = {}) {
  const clock = createFakeClock(options.now ?? '2026-06-15T16:00:00.000Z');
  const db = getTestFirestore();
  const store = createFamilyStore(db);
  const allowlist = ['mom@family.org', 'dad@family.org'];
  const googleVerifier = createGoogleIdTokenVerifier({
    auth: getTestAuth(),
    allowlist
  });
  const service = createFamilyService({
    store,
    clock,
    defaultTimezone: options.timezone ?? 'America/Los_Angeles',
    googleVerifier,
    pinHashParams: FAST_TEST_PIN_PARAMS
  });

  const momToken = await issueEmulatorGoogleIdToken({
    email: 'mom@family.org',
    displayName: 'Alex'
  });
  const signedIn = await service.signInWithGoogle(momToken, { label: 'Alex Phone' });
  const setup = await service.completeSetup(signedIn.session, {
    familyName: 'The Dojos',
    timezone: options.timezone ?? 'America/Los_Angeles',
    parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
    kids: [
      { name: 'Riley', age: 9, color: 'ocean', avatar: '🦖', pin: '4321' },
      { name: 'Sam', age: 7, color: 'forest', avatar: '🦊', pin: '5678' }
    ]
  });

  const linkCode = await service.createDeviceLinkCode(setup.session);
  const kidDevice = await service.redeemDeviceLinkCode(linkCode.code, null, {
    label: 'Kids Tablet'
  });
  const rileySession = await service.switchProfile(kidDevice.session, setup.kids[0].id, '4321');
  const samLinkCode = await service.createDeviceLinkCode(setup.session, {
    lockedKidId: setup.kids[1].id
  });
  const samDevice = await service.redeemDeviceLinkCode(samLinkCode.code, null, {
    label: 'Sam Tablet'
  });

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

describe('Phase 2 Core Loop — FamilyService Seam 1 (emulator integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await disposeTestAdminApp();
  });

  describe('Parent Chore CRUD and next-day assignment edits', () => {
    it('creates, groups into Daily/Weekly, filters by kid, toggles enabled, schedules next-day mode/kid edits, and archives chores', async () => {
      // 2026-06-15 is a Monday in America/Los_Angeles (09:00 PDT)
      const { service, parentSession, rileySession, riley, sam, clock } = await setupCoreLoopFamily(
        { now: '2026-06-15T16:00:00.000Z' }
      );

      // Kids cannot create chores
      await expect(
        service.createChore(rileySession, {
          name: 'Sneaky chore',
          icon: 'star',
          rewardCents: 100,
          mode: 'each',
          kidIds: [riley.id],
          repeat: 'daily'
        })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'forbidden' });

      const brushTeeth = await service.createChore(parentSession, {
        name: 'Brush teeth',
        icon: 'sparkles',
        rewardCents: 50,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily'
      });
      const trash = await service.createChore(parentSession, {
        name: 'Take out trash',
        icon: 'trash',
        rewardCents: 100,
        mode: 'race',
        kidIds: [riley.id, sam.id],
        repeat: 'custom',
        days: [1, 4]
      });
      const washCar = await service.createChore(parentSession, {
        name: 'Wash car',
        icon: '🧽',
        rewardCents: 250,
        mode: 'each',
        kidIds: [sam.id],
        repeat: 'once',
        onceOn: parseLocalDay('2026-06-20'),
        penaltyCents: 50
      });

      const allView = await service.getParentChoresView(parentSession);
      expect(allView.today).toBe('2026-06-15');
      expect(allView.kids.map((k) => k.name)).toEqual(['Riley', 'Sam']);
      expect(allView.daily.map((c) => c.id)).toEqual([brushTeeth.id]);
      expect(allView.weekly.map((c) => c.id)).toEqual([trash.id, washCar.id]);
      expect(allView.totalCount).toBe(3);

      // Filter by Sam -> excludes Riley-only brushTeeth
      const samView = await service.getParentChoresView(parentSession, { kidFilter: sam.id });
      expect(samView.kidFilter).toBe(sam.id);
      expect(samView.daily).toEqual([]);
      expect(samView.weekly.map((c) => c.id)).toEqual([trash.id, washCar.id]);

      // Update name & reward immediately while deferring mode/kidIds change to tomorrow
      const edited = await service.updateChore(parentSession, brushTeeth.id, {
        name: 'Brush teeth well',
        rewardCents: 75,
        mode: 'race',
        kidIds: [riley.id, sam.id]
      });
      expect(edited.name).toBe('Brush teeth well');
      expect(edited.rewardCents).toBe(75);
      // Today's active assignment stays each + [riley]
      expect(edited.mode).toBe('each');
      expect(edited.kidIds).toEqual([riley.id]);
      expect(edited.pendingAssignment).toEqual({
        effectiveFrom: '2026-06-16',
        mode: 'race',
        kidIds: [riley.id, sam.id]
      });

      // Parent chores view today shows effective assignment + pendingAssignment note
      const viewToday = await service.getParentChoresView(parentSession);
      const brushToday = viewToday.daily.find((c) => c.id === brushTeeth.id);
      expect(brushToday?.mode).toBe('each');
      expect(brushToday?.kidIds).toEqual([riley.id]);
      expect(brushToday?.pendingAssignment).toMatchObject({
        effectiveFrom: '2026-06-16',
        mode: 'race',
        kidIds: [riley.id, sam.id]
      });

      // Next Local day -> effective assignment switches to race + [riley, sam] and pending note clears
      clock.advanceMs(24 * 60 * 60 * 1000);
      const viewTomorrow = await service.getParentChoresView(parentSession);
      expect(viewTomorrow.today).toBe('2026-06-16');
      const brushTomorrow = viewTomorrow.daily.find((c) => c.id === brushTeeth.id);
      expect(brushTomorrow?.mode).toBe('race');
      expect(brushTomorrow?.kidIds).toEqual([riley.id, sam.id]);
      expect(brushTomorrow?.pendingAssignment).toBeNull();

      // Disable and archive chore
      const disabled = await service.setChoreEnabled(parentSession, washCar.id, false);
      expect(disabled.enabled).toBe(false);
      const archived = await service.archiveChore(parentSession, washCar.id);
      expect(archived.archivedAt).toBeDefined();

      const afterArchive = await service.getParentChoresView(parentSession);
      expect(afterArchive.weekly.map((c) => c.id)).toEqual([trash.id]);
    });

    it('rejects invalid chore inputs, archived kids, and editing archived chores, and switches between repeating and once schedules cleanly', async () => {
      const { service, parentSession, riley, sam } = await setupCoreLoopFamily({
        now: '2026-06-15T16:00:00.000Z'
      });

      await service.archiveKid(parentSession, sam.id);

      await expect(
        service.createChore(parentSession, {
          name: 'Bad assignment',
          icon: 'star',
          rewardCents: 50,
          mode: 'each',
          kidIds: [sam.id],
          repeat: 'daily'
        })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });

      const chore = await service.createChore(parentSession, {
        name: 'Clean room',
        icon: 'broom',
        rewardCents: 100,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily',
        startsOn: parseLocalDay('2026-06-01'),
        endsOn: parseLocalDay('2026-06-30')
      });

      // Switch repeating -> once clears startsOn/endsOn and sets onceOn/penaltyCents
      const asOnce = await service.updateChore(parentSession, chore.id, {
        repeat: 'once',
        onceOn: parseLocalDay('2026-06-22'),
        penaltyCents: 25
      });
      expect(asOnce.repeat).toBe('once');
      expect(asOnce.startsOn).toBeUndefined();
      expect(asOnce.endsOn).toBeUndefined();
      expect(asOnce.onceOn).toBe('2026-06-22');
      expect(asOnce.penaltyCents).toBe(25);

      await service.archiveChore(parentSession, chore.id);
      await expect(
        service.updateChore(parentSession, chore.id, { name: 'Edited archived' })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'conflict' });
      await expect(service.setChoreEnabled(parentSession, chore.id, true)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'conflict'
      });
    });
  });

  describe('Kid chore check, undo, schedules, DST, and First-to-finish', () => {
    it('evaluates daily, weekdays, weekends, custom, date bounds, one-time, and DST spring-forward/fall-back boundaries accurately', async () => {
      // 2026-03-08 is US DST spring-forward day in America/Los_Angeles (02:00 PST -> 03:00 PDT)
      // 2026-03-08T07:30:00Z is 2026-03-07 23:30 PST (Saturday!)
      const { service, parentSession, rileySession, riley, clock } = await setupCoreLoopFamily({
        now: '2026-03-08T07:30:00.000Z',
        timezone: 'America/Los_Angeles'
      });

      const weekdayChore = await service.createChore(parentSession, {
        name: 'Pack backpack',
        icon: 'book',
        rewardCents: 50,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'weekdays'
      });
      const weekendChore = await service.createChore(parentSession, {
        name: 'Water plants',
        icon: 'plant',
        rewardCents: 75,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'weekends'
      });
      const boundedChore = await service.createChore(parentSession, {
        name: 'Spring cleanup',
        icon: 'broom',
        rewardCents: 100,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily',
        startsOn: parseLocalDay('2026-03-08'),
        endsOn: parseLocalDay('2026-03-09')
      });
      const customSundayChore = await service.createChore(parentSession, {
        name: 'Practice piano',
        icon: '🎹',
        rewardCents: 50,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'custom',
        days: [0] // Sunday
      });
      const oneTimeMondayChore = await service.createChore(parentSession, {
        name: 'Sort Legos',
        icon: 'star',
        rewardCents: 125,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'once',
        onceOn: parseLocalDay('2026-03-09')
      });

      // Saturday 2026-03-07 23:30 PST: only weekendChore is due
      const satHome = await service.getKidHomeView(rileySession);
      expect(satHome.today).toBe('2026-03-07');
      expect(satHome.chores.map((c) => c.choreId)).toEqual([weekendChore.id]);
      await expect(service.checkChore(rileySession, weekdayChore.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'conflict'
      });

      // Advance 1 hour -> 2026-03-08T08:30:00Z = 2026-03-08 00:30 PST (Sunday, DST spring-forward day)
      clock.set('2026-03-08T08:30:00.000Z');
      const sunHome = await service.getKidHomeView(rileySession);
      expect(sunHome.today).toBe('2026-03-08');
      expect(sunHome.chores.map((c) => c.choreId).sort()).toEqual(
        [weekendChore.id, boundedChore.id, customSundayChore.id].sort()
      );

      // DST spring-forward day is only 23 hours long:
      // 2026-03-09T06:30:00Z is 2026-03-08 23:30 PDT (still Sunday!)
      clock.set('2026-03-09T06:30:00.000Z');
      expect((await service.getKidHomeView(rileySession)).today).toBe('2026-03-08');

      // 2026-03-09T07:30:00Z is 2026-03-09 00:30 PDT (Monday!)
      clock.set('2026-03-09T07:30:00.000Z');
      const monHome = await service.getKidHomeView(rileySession);
      expect(monHome.today).toBe('2026-03-09');
      expect(monHome.chores.map((c) => c.choreId).sort()).toEqual(
        [weekdayChore.id, boundedChore.id, oneTimeMondayChore.id].sort()
      );

      // Tuesday 2026-03-10 -> boundedChore ended, oneTimeMondayChore passed; only weekdayChore remains
      clock.set('2026-03-10T16:00:00.000Z');
      const tueHome = await service.getKidHomeView(rileySession);
      expect(tueHome.today).toBe('2026-03-10');
      expect(tueHome.chores.map((c) => c.choreId)).toEqual([weekdayChore.id]);
    });

    it('respects DST fall-back 25-hour local day boundary cleanly', async () => {
      // DST fall-back day 2026-11-01 in America/Los_Angeles (02:00 PDT -> 01:00 PST)
      // 2026-11-02T07:30:00Z is 2026-11-01 23:30 PST (still Sunday!)
      const { service, parentSession, rileySession, riley, clock } = await setupCoreLoopFamily({
        now: '2026-11-02T07:30:00.000Z',
        timezone: 'America/Los_Angeles'
      });

      const weekendChore = await service.createChore(parentSession, {
        name: 'Sunday stretch',
        icon: 'star',
        rewardCents: 50,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'weekends'
      });

      const lateSunday = await service.getKidHomeView(rileySession);
      expect(lateSunday.today).toBe('2026-11-01');
      expect(lateSunday.chores.map((c) => c.choreId)).toEqual([weekendChore.id]);

      // 2026-11-02T08:30:00Z is 2026-11-02 00:30 PST (Monday)
      clock.set('2026-11-02T08:30:00.000Z');
      const earlyMonday = await service.getKidHomeView(rileySession);
      expect(earlyMonday.today).toBe('2026-11-02');
      expect(earlyMonday.chores).toEqual([]);
    });

    it('snapshots reward on check, enforces next-day mode/kid edits, and handles First-to-finish claim, undo, sibling exclusion from dueCount, and send-back reopen', async () => {
      const { service, parentSession, rileySession, samSession, riley, sam, clock } =
        await setupCoreLoopFamily({ now: '2026-06-15T16:00:00.000Z' });

      const raceChore = await service.createChore(parentSession, {
        name: 'Feed dog',
        icon: 'pet',
        rewardCents: 100,
        mode: 'race',
        kidIds: [riley.id, sam.id],
        repeat: 'daily'
      });
      const rileyOnlyChore = await service.createChore(parentSession, {
        name: 'Make bed',
        icon: 'bed',
        rewardCents: 50,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily'
      });

      // Parent edits rileyOnlyChore to add Sam -> takes effect TOMORROW, not today
      await service.updateChore(parentSession, rileyOnlyChore.id, {
        kidIds: [riley.id, sam.id],
        mode: 'each'
      });
      // Sam cannot check rileyOnlyChore today
      await expect(service.checkChore(samSession, rileyOnlyChore.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });

      // Riley checks raceChore -> reward snapshotted at 100
      const claimed = await service.checkChore(rileySession, raceChore.id);
      expect(claimed.rewardCents).toBe(100);
      expect(claimed.status).toBe('pending');

      // Parent edits rewardCents afterwards -> Riley's pending completion keeps 100
      await service.updateChore(parentSession, raceChore.id, { rewardCents: 150 });

      // Sam sees "Riley" took it, cannot check it, and it does NOT count as due for Sam
      const samHomeAfterClaim = await service.getKidHomeView(samSession);
      const samRaceItem = samHomeAfterClaim.chores.find((c) => c.choreId === raceChore.id);
      expect(samRaceItem).toMatchObject({
        status: 'taken_by_sibling',
        takenByKidId: riley.id,
        takenByName: 'Riley',
        countsAsDue: false,
        canSubmit: false
      });
      expect(samHomeAfterClaim.todayTile.dueCount).toBe(0);
      expect(samHomeAfterClaim.todayTile.doneCount).toBe(0);

      await expect(service.checkChore(samSession, raceChore.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'conflict'
      });

      // Sam cannot undo Riley's completion
      await expect(service.undoCompletion(samSession, claimed.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });

      // Riley undoes -> raceChore reopens for Sam
      await service.undoCompletion(rileySession, claimed.id);
      const samReopened = await service.checkChore(samSession, raceChore.id);
      expect(samReopened.kidId).toBe(sam.id);
      // Picks up updated reward 150!
      expect(samReopened.rewardCents).toBe(150);

      // Parent sends back Sam's completion with reason -> reopens for BOTH Sam and Riley
      const sentBack = await service.sendBackCompletion(
        parentSession,
        samReopened.id,
        'Water bowl still empty'
      );
      expect(sentBack.status).toBe('sent_back');
      expect(sentBack.reason).toBe('Water bowl still empty');

      const samHomeSentBack = await service.getKidHomeView(samSession);
      expect(samHomeSentBack.chores.find((c) => c.choreId === raceChore.id)).toMatchObject({
        status: 'sent_back',
        reason: 'Water bowl still empty',
        canSubmit: true,
        countsAsDue: true
      });
      const rileyHomeReopened = await service.getKidHomeView(rileySession);
      expect(rileyHomeReopened.chores.find((c) => c.choreId === raceChore.id)).toMatchObject({
        status: 'due',
        canSubmit: true,
        countsAsDue: true
      });

      // Riley can now claim the sent-back race chore
      const rileyReclaim = await service.checkChore(rileySession, raceChore.id);
      expect(rileyReclaim.kidId).toBe(riley.id);
      expect(rileyReclaim.status).toBe('pending');

      // Advance to next Local day -> rileyOnlyChore now includes Sam!
      clock.advanceMs(24 * 60 * 60 * 1000);
      const samBedTomorrow = await service.checkChore(samSession, rileyOnlyChore.id);
      expect(samBedTomorrow.kidId).toBe(sam.id);
      expect(samBedTomorrow.date).toBe('2026-06-16');
    });
  });

  describe('Parent approvals, idempotency, Approve all scoping, kid self-approval guard, and ledger reconciliation', () => {
    it('approves completion atomically with idempotent double-approve protection and strictly forbids kid self-approval', async () => {
      const { service, parentSession, rileySession, riley, store } = await setupCoreLoopFamily({
        now: '2026-06-15T16:00:00.000Z'
      });

      const chore = await service.createChore(parentSession, {
        name: 'Sweep porch',
        icon: 'broom',
        rewardCents: 125,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily'
      });

      const completion = await service.checkChore(rileySession, chore.id);

      // Kid device session cannot approve or send back
      await expect(service.approveCompletion(rileySession, completion.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });
      await expect(
        service.sendBackCompletion(rileySession, completion.id, 'nope')
      ).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });
      await expect(service.approveAllCompletions(rileySession)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });

      // Even a parent phone currently switched into Riley's profile cannot approve!
      const parentAsRiley = await service.switchProfile(parentSession, riley.id);
      await expect(service.approveCompletion(parentAsRiley, completion.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });

      // Switch back to parent profile -> concurrent double approve pays ONLY ONCE
      const backToParent = await service.switchProfile(parentAsRiley, parentSession.memberId!);
      const [first, second] = await Promise.allSettled([
        service.approveCompletion(backToParent, completion.id),
        service.approveCompletion(backToParent, completion.id)
      ]);
      const fulfilled = [first, second].filter((r) => r.status === 'fulfilled');
      const rejected = [first, second].filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      // Subsequent sequential retry also never pays twice
      await expect(service.approveCompletion(backToParent, completion.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'conflict'
      });

      const rileyRecord = await store.getMember(riley.id);
      expect(rileyRecord?.spendableCents).toBe(125);
      const ledger = await store.listLedgerEntries({ kidId: riley.id });
      expect(ledger).toHaveLength(1);
      expect(ledger[0].amountCents).toBe(125);

      const reconciliation = await service.reconcileFamilyLedgers();
      expect(reconciliation).toEqual({
        ok: true,
        discrepancies: [],
        checkedMembers: 2,
        checkedGoals: 0,
        checkedEntries: 1
      });
    });

    it('scopes approveAllCompletions strictly to the current kid filter and completions only (never requests), and detects ledger drift in reconcileFamilyLedgers', async () => {
      const { service, parentSession, rileySession, samSession, riley, sam, db } =
        await setupCoreLoopFamily({ now: '2026-06-15T16:00:00.000Z' });

      const choreA = await service.createChore(parentSession, {
        name: 'Make bed',
        icon: 'bed',
        rewardCents: 50,
        mode: 'each',
        kidIds: [riley.id, sam.id],
        repeat: 'daily'
      });
      const choreB = await service.createChore(parentSession, {
        name: 'Put away dishes',
        icon: 'dishes',
        rewardCents: 75,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily'
      });

      await service.checkChore(rileySession, choreA.id);
      await service.checkChore(rileySession, choreB.id);
      await service.checkChore(samSession, choreA.id);

      // Riley also creates a pending 'did' request — approveAllCompletions must NOT approve it!
      const rileyReq = await service.createRequest(rileySession, {
        kind: 'did',
        name: 'Organized toys',
        icon: 'sparkles',
        amountCents: 200
      });

      // Approve all filtered to Riley only -> approves Riley's 2 completions ($1.25), leaves Sam's completion & Riley's request pending
      const rileyResult = await service.approveAllCompletions(parentSession, {
        kidFilter: riley.id
      });
      expect(rileyResult.approvedCount).toBe(2);
      expect(rileyResult.totalCents).toBe(125);
      expect(rileyResult.completionIds).toHaveLength(2);

      // Verify Sam's completion and Riley's request are still pending
      const queueAll = await service.getApprovalsQueueView(parentSession);
      expect(queueAll.completions.map((c) => c.kidId)).toEqual([sam.id]);
      expect(queueAll.requests.map((r) => r.id)).toEqual([rileyReq.id]);
      expect(queueAll.totalPendingCount).toBe(2);

      // Verify exact ledger reconciliation
      expect((await service.reconcileFamilyLedgers()).ok).toBe(true);

      // Simulate corrupted spendableCents -> reconcileFamilyLedgers catches discrepancy
      await db.doc(`members/${riley.id}`).update({ spendableCents: 999 });
      const drifted = await service.reconcileFamilyLedgers();
      expect(drifted.ok).toBe(false);
      expect(drifted.discrepancies).toEqual([
        {
          kind: 'member_spendable_mismatch',
          kidId: riley.id,
          expectedCents: 125,
          actualCents: 999,
          deltaCents: 874
        }
      ]);
    });
  });

  describe('Kid requests, parent request decisions, prefill, and pending nav badge count', () => {
    it('supports did editable amount approval, want -> chore conversion with prefill lookup, cancel, reject, and nav badge count', async () => {
      const { service, parentSession, rileySession, samSession, riley } = await setupCoreLoopFamily(
        { now: '2026-06-15T16:00:00.000Z' }
      );

      const didReq = await service.createRequest(rileySession, {
        kind: 'did',
        name: 'Weed garden',
        icon: 'plant',
        amountCents: 150
      });
      const wantReq = await service.createRequest(rileySession, {
        kind: 'want',
        name: 'Wash windows',
        icon: 'sparkles',
        amountCents: 200
      });
      const samCancelReq = await service.createRequest(samSession, {
        kind: 'want',
        name: 'Vacuum stairs',
        icon: 'broom',
        amountCents: 100
      });
      const samRejectReq = await service.createRequest(samSession, {
        kind: 'did',
        name: 'Played video games',
        icon: 'star',
        amountCents: 500
      });

      // Badge count includes all 4 pending requests
      expect(await service.getPendingApprovalsCount(parentSession)).toEqual({
        total: 4,
        completions: 0,
        requests: 4,
        cashouts: 0
      });

      // Riley cannot cancel Sam's request; Sam can cancel their own
      await expect(service.cancelRequest(rileySession, samCancelReq.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });
      const cancelled = await service.cancelRequest(samSession, samCancelReq.id);
      expect(cancelled.status).toBe('cancelled');

      // Kid cannot approve or reject requests
      await expect(service.approveDidRequest(rileySession, didReq.id, 300)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });
      await expect(service.rejectRequest(rileySession, samRejectReq.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });

      // Parent approves 'did' request with edited amount ($2.25 instead of $1.50)
      const approvedDid = await service.approveDidRequest(parentSession, didReq.id, 225);
      expect(approvedDid.request.status).toBe('approved');
      expect(approvedDid.request.approvedAmountCents).toBe(225);
      expect(approvedDid.ledgerEntry.amountCents).toBe(225);
      expect(approvedDid.member.spendableCents).toBe(225);
      expect(approvedDid.celebration.kind).toBe('approval');

      // Double approve 'did' request never pays twice
      await expect(service.approveDidRequest(parentSession, didReq.id, 225)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'conflict'
      });

      // Prefill lookup for 'want' request works both directly and via getParentChoresView
      const prefill = await service.getRequestForChorePrefill(parentSession, wantReq.id);
      expect(prefill).toEqual({
        id: wantReq.id,
        kidId: riley.id,
        kidName: 'Riley',
        name: 'Wash windows',
        icon: 'sparkles',
        amountCents: 200
      });
      const choresViewWithPrefill = await service.getParentChoresView(parentSession, {
        fromRequestId: wantReq.id
      });
      expect(choresViewWithPrefill.prefillRequest).toEqual(prefill);

      // Converting want request to chore resolves request & creates chore atomically
      const converted = await service.convertWantRequestToChore(parentSession, wantReq.id, {
        name: 'Wash downstairs windows',
        icon: 'sparkles',
        rewardCents: 250,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'once',
        onceOn: parseLocalDay('2026-06-15')
      });
      expect(converted.request.status).toBe('approved');
      expect(converted.request.createdChoreId).toBe(converted.chore.id);
      expect(await service.getRequestForChorePrefill(parentSession, wantReq.id)).toBeNull();

      // Parent rejects Sam's did request (no money moves)
      const rejected = await service.rejectRequest(parentSession, samRejectReq.id);
      expect(rejected.status).toBe('rejected');

      // Badge count is now 0, and ledger reconciles cleanly
      expect(await service.getPendingApprovalsCount(parentSession)).toEqual({
        total: 0,
        completions: 0,
        requests: 0,
        cashouts: 0
      });
      expect((await service.reconcileFamilyLedgers()).ok).toBe(true);

      // Riley's Home view reflects the $2.25 earned today and the newly converted chore!
      const rileyHome = await service.getKidHomeView(rileySession);
      expect(rileyHome.balanceTile).toEqual({
        balanceCents: 225,
        spendableCents: 225,
        vaultCents: 0,
        goalsCents: 0,
        todayEarnedCents: 225
      });
      expect(rileyHome.chores.map((c) => c.choreId)).toEqual([converted.chore.id]);
      expect(rileyHome.pendingRequests).toEqual([]);
    });
  });

  describe('Celebrations toggle, mark-seen, and Kid Home tiles', () => {
    it('allows parent or active kid (self only) to toggle celebrationsOn, hides unseen celebrations when off, and marks seen cleanly', async () => {
      const { service, parentSession, rileySession, samSession, riley } = await setupCoreLoopFamily(
        { now: '2026-06-15T16:00:00.000Z' }
      );

      const chore = await service.createChore(parentSession, {
        name: 'Set table',
        icon: 'table',
        rewardCents: 75,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily'
      });

      const comp = await service.checkChore(rileySession, chore.id);
      const approved = await service.approveCompletion(parentSession, comp.id);

      // By default celebrationsOn is true -> Riley sees the unseen celebration + Belt/Goal/Today tiles
      const homeBefore = await service.getKidHomeView(rileySession);
      expect(homeBefore.celebrationsOn).toBe(true);
      expect(homeBefore.unseenCelebrations).toHaveLength(1);
      expect(homeBefore.unseenCelebrations[0].id).toBe(approved.celebration.id);
      expect(homeBefore.beltTile).toMatchObject({
        belt: 'white',
        perfectDays: 0,
        nextBelt: 'yellow',
        nextBeltDays: 7,
        daysToNextBelt: 7
      });
      expect(homeBefore.goalTile).toEqual({ nearestGoal: null });
      expect(homeBefore.todayTile).toEqual({
        doneCount: 1,
        dueCount: 1,
        streak: 0,
        bestStreak: 0
      });

      // Sam cannot toggle Riley's celebrations setting
      await expect(
        service.setCelebrationsEnabled(samSession, riley.id, false)
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'forbidden' });

      // Riley can turn off their own celebrations -> Home suppresses unseenCelebrations
      const rileyOff = await service.setCelebrationsEnabled(rileySession, riley.id, false);
      expect(rileyOff.celebrationsOn).toBe(false);
      const homeWhileOff = await service.getKidHomeView(rileySession);
      expect(homeWhileOff.celebrationsOn).toBe(false);
      expect(homeWhileOff.unseenCelebrations).toEqual([]);

      // Parent can turn Riley's celebrations back on
      const rileyOn = await service.setCelebrationsEnabled(parentSession, riley.id, true);
      expect(rileyOn.celebrationsOn).toBe(true);
      const homeBackOn = await service.getKidHomeView(rileySession);
      expect(homeBackOn.unseenCelebrations).toHaveLength(1);

      // Sam cannot mark Riley's celebration seen (0 marked)
      const samAttempt = await service.markCelebrationsSeen(samSession, [approved.celebration.id]);
      expect(samAttempt.markedCount).toBe(0);

      // Riley marks celebration seen -> no longer returned on next Home load
      const marked = await service.markCelebrationsSeen(rileySession, [approved.celebration.id]);
      expect(marked.markedCount).toBe(1);
      const homeAfterSeen = await service.getKidHomeView(rileySession);
      expect(homeAfterSeen.unseenCelebrations).toEqual([]);
    });
  });

  describe('Read-budget checks for getKidHomeView and getApprovalsQueueView', () => {
    it('keeps store read operations strictly bounded and O(1) as chores, completions, and requests grow', async () => {
      const clock = createFakeClock('2026-06-15T16:00:00.000Z');
      const db = getTestFirestore();
      const rawStore = createFamilyStore(db);

      const readMethods = new Set([
        'getFamily',
        'getRevision',
        'getMember',
        'getMemberByEmail',
        'listMembers',
        'getChore',
        'listChores',
        'listHabits',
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

      const googleVerifier = createGoogleIdTokenVerifier({
        auth: getTestAuth(),
        allowlist: ['mom@family.org']
      });
      const service = createFamilyService({
        store: countingStore,
        clock,
        defaultTimezone: 'America/Los_Angeles',
        googleVerifier,
        pinHashParams: FAST_TEST_PIN_PARAMS
      });

      const momToken = await issueEmulatorGoogleIdToken({
        email: 'mom@family.org',
        displayName: 'Alex'
      });
      const signedIn = await service.signInWithGoogle(momToken);
      const setup = await service.completeSetup(signedIn.session, {
        familyName: 'Budget Family',
        timezone: 'America/Los_Angeles',
        parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
        kids: [
          { name: 'Riley', color: 'ocean', avatar: 'R', pin: '4321' },
          { name: 'Sam', color: 'forest', avatar: 'S', pin: '5678' }
        ]
      });
      const [riley, sam] = setup.kids;
      const code = await service.createDeviceLinkCode(setup.session, { lockedKidId: riley.id });
      const rileyDevice = await service.redeemDeviceLinkCode(code.code);
      const samCode = await service.createDeviceLinkCode(setup.session, { lockedKidId: sam.id });
      const samDevice = await service.redeemDeviceLinkCode(samCode.code);

      // Measure baseline with 1 chore + 1 request
      const firstChore = await service.createChore(setup.session, {
        name: 'Chore 1',
        icon: 'star',
        rewardCents: 50,
        mode: 'each',
        kidIds: [riley.id, sam.id],
        repeat: 'daily'
      });
      await service.checkChore(rileyDevice.session, firstChore.id);
      await service.createRequest(rileyDevice.session, {
        kind: 'did',
        name: 'Extra help 1',
        icon: 'sparkles',
        amountCents: 100
      });

      readCallCount = 0;
      await service.getKidHomeView(rileyDevice.session);
      const homeReadsSmall = readCallCount;

      readCallCount = 0;
      await service.getApprovalsQueueView(setup.session);
      const queueReadsSmall = readCallCount;

      // Scale up to 10 chores, 10 completions, and 6 requests
      for (let i = 2; i <= 10; i++) {
        const c = await service.createChore(setup.session, {
          name: `Chore ${i}`,
          icon: 'broom',
          rewardCents: 50,
          mode: 'each',
          kidIds: [riley.id, sam.id],
          repeat: 'daily'
        });
        await service.checkChore(rileyDevice.session, c.id);
        await service.checkChore(samDevice.session, c.id);
      }
      for (let i = 2; i <= 6; i++) {
        await service.createRequest(rileyDevice.session, {
          kind: 'want',
          name: `Extra request ${i}`,
          icon: 'gift',
          amountCents: 100
        });
      }

      readCallCount = 0;
      const homeLarge = await service.getKidHomeView(rileyDevice.session);
      const homeReadsLarge = readCallCount;

      readCallCount = 0;
      const queueLarge = await service.getApprovalsQueueView(setup.session);
      const queueReadsLarge = readCallCount;

      expect(homeLarge.chores).toHaveLength(10);
      expect(queueLarge.completions).toHaveLength(19);
      expect(queueLarge.requests).toHaveLength(6);

      // O(1) read count: zero N+1 growth as items scale 10x, and strictly bounded <= 10 store calls
      expect(homeReadsSmall).toBeLessThanOrEqual(10);
      expect(homeReadsLarge).toBe(homeReadsSmall);
      expect(queueReadsSmall).toBeLessThanOrEqual(8);
      expect(queueReadsLarge).toBe(queueReadsSmall);
    });
  });

  describe('Board session access, approvals queue filtering, and validation edge cases', () => {
    it('supports family board kid check + PIN-unlocked parent approve with 5-minute idle timeout and kid-filtered queue totals', async () => {
      const { service, parentSession, rileySession, samSession, parent, riley, sam, clock } =
        await setupCoreLoopFamily({ now: '2026-06-15T16:00:00.000Z' });

      const chore = await service.createChore(parentSession, {
        name: 'Unload dishwasher',
        icon: 'dishes',
        rewardCents: 80,
        mode: 'each',
        kidIds: [riley.id, sam.id],
        repeat: 'daily'
      });

      // Mark device as family board
      const board = await service.markDeviceAsFamilyBoard(parentSession);

      // Locked board cannot check chores or approve
      await expect(service.checkChore(board.session, chore.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });
      await expect(service.getApprovalsQueueView(board.session)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });

      // Riley unlocks board with PIN and checks chore; Sam checks on their device + makes a request
      const boardAsRiley = await service.switchProfile(board.session, riley.id, '4321');
      const rileyComp = await service.checkChore(boardAsRiley, chore.id);
      const samComp = await service.checkChore(samSession, chore.id);
      const samReq = await service.createRequest(samSession, {
        kind: 'did',
        name: 'Cleaned garage',
        icon: 'broom',
        amountCents: 300
      });

      // Parent unlocks board with PIN and inspects kid-filtered queue
      const boardAsParent = await service.switchProfile(boardAsRiley, parent.id, '1234');
      const samQueue = await service.getApprovalsQueueView(boardAsParent, { kidFilter: sam.id });
      expect(samQueue.kidFilter).toBe(sam.id);
      expect(samQueue.completions.map((c) => c.id)).toEqual([samComp.id]);
      expect(samQueue.requests.map((r) => r.id)).toEqual([samReq.id]);
      expect(samQueue.filteredCount).toBe(2);
      expect(samQueue.filteredCompletionsTotalCents).toBe(80);
      expect(samQueue.totalPendingCount).toBe(3);

      // Validation edge cases
      await expect(
        service.sendBackCompletion(boardAsParent, rileyComp.id, 'x'.repeat(161))
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });
      await expect(service.approveDidRequest(boardAsParent, samReq.id, 0)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'validation_error'
      });
      await expect(
        service.approveDidRequest(boardAsParent, samReq.id, 10_001)
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'validation_error' });
      await expect(
        service.convertWantRequestToChore(boardAsParent, samReq.id, {
          name: 'Cleaned garage',
          icon: 'broom',
          rewardCents: 100,
          mode: 'each',
          kidIds: [sam.id],
          repeat: 'daily'
        })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'conflict' });

      // Parent approves Riley's completion on unlocked board
      const approved = await service.approveCompletion(boardAsParent, rileyComp.id);
      expect(approved.member.spendableCents).toBe(80);

      // After >5 minutes idle, board parent access times out and cannot approve Sam's completion
      clock.advanceMs(5 * 60 * 1000 + 1000);
      await expect(service.approveCompletion(boardAsParent, samComp.id)).rejects.toMatchObject({
        name: 'FamilyServiceError',
        code: 'forbidden'
      });

      // Riley's home view shows approved chore and $0.80 earned today
      const rileyHome = await service.getKidHomeView(rileySession);
      expect(rileyHome.chores[0]).toMatchObject({
        choreId: chore.id,
        status: 'approved',
        rewardCents: 80,
        canSubmit: false,
        canUndo: false
      });
      expect(rileyHome.balanceTile.todayEarnedCents).toBe(80);
    });

    it('rejects stale approveCompletion / sendBackCompletion with conflict and approves only captured targets in approveAllCompletions while skipping stale or deleted items', async () => {
      const { service, clock, parentSession, riley, sam, rileySession, samSession } =
        await setupCoreLoopFamily();

      const eachChoreA = await service.createChore(parentSession, {
        name: 'Make bed',
        icon: 'bed',
        rewardCents: 50,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily'
      });
      const eachChoreB = await service.createChore(parentSession, {
        name: 'Feed pet',
        icon: 'pet',
        rewardCents: 75,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily'
      });
      const eachChoreC = await service.createChore(parentSession, {
        name: 'Water plants',
        icon: 'plant',
        rewardCents: 40,
        mode: 'each',
        kidIds: [riley.id],
        repeat: 'daily'
      });
      const raceChore = await service.createChore(parentSession, {
        name: 'Empty dishwasher',
        icon: 'dishes',
        rewardCents: 100,
        mode: 'race',
        kidIds: [riley.id, sam.id],
        repeat: 'daily'
      });

      const compA = await service.checkChore(rileySession, eachChoreA.id);
      const compB = await service.checkChore(rileySession, eachChoreB.id);
      const rileyRaceComp = await service.checkChore(rileySession, raceChore.id);

      // Riley undoes raceChore and Sam claims it at a later timestamp
      await service.undoCompletion(rileySession, rileyRaceComp.id);
      clock.advanceMs(30_000);
      const samRaceComp = await service.checkChore(samSession, raceChore.id);

      // Stale approveCompletion & sendBackCompletion for Riley's old race snapshot fail with 409 conflict
      await expect(
        service.approveCompletion(parentSession, rileyRaceComp.id, {
          expectedSubmittedAt: rileyRaceComp.submittedAt,
          expectedKidId: riley.id
        })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'conflict' });
      await expect(
        service.sendBackCompletion(parentSession, rileyRaceComp.id, 'Still wet', {
          expectedSubmittedAt: rileyRaceComp.submittedAt,
          expectedKidId: riley.id
        })
      ).rejects.toMatchObject({ name: 'FamilyServiceError', code: 'conflict' });

      // Riley undoes compB before approveAllCompletions runs, and submits compC AFTER targets were captured
      await service.undoCompletion(rileySession, compB.id);
      const compC = await service.checkChore(rileySession, eachChoreC.id);

      // approveAllCompletions with captured targets:
      // - compA: valid -> approved ($0.50)
      // - compB: deleted/undone (completion_not_found) -> skipped cleanly
      // - rileyRaceComp: stale owner/timestamp (completion_stale) -> skipped cleanly (Sam NOT paid!)
      // - compC: not in targets -> NOT approved!
      const batchResult = await service.approveAllCompletions(parentSession, {
        targets: [
          {
            completionId: compB.id,
            expectedSubmittedAt: compB.submittedAt,
            expectedKidId: compB.kidId
          },
          {
            completionId: rileyRaceComp.id,
            expectedSubmittedAt: rileyRaceComp.submittedAt,
            expectedKidId: rileyRaceComp.kidId
          },
          {
            completionId: compA.id,
            expectedSubmittedAt: compA.submittedAt,
            expectedKidId: compA.kidId
          }
        ]
      });

      expect(batchResult).toEqual({
        approvedCount: 1,
        totalCents: 50,
        completionIds: [compA.id]
      });

      // Sam's race completion and Riley's newly submitted compC must still be pending
      const remainingQueue = await service.getApprovalsQueueView(parentSession);
      expect(remainingQueue.completions.map((c) => c.id).sort()).toEqual(
        [samRaceComp.id, compC.id].sort()
      );
      expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
    });
  });
});
