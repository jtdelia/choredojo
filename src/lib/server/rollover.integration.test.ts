import type { RequestEvent } from '@sveltejs/kit';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleIdTokenVerifier, SESSION_COOKIE_NAME } from '$lib/server/auth';
import {
  addLocalDays,
  makeAllowanceLedgerId,
  makeCompletionId,
  makeDayRecordId,
  makeJobRunId,
  makePenaltyLedgerId,
  parseLocalDay,
  toLocalDay,
  type LocalDay
} from '$lib/server/domain';
import { createFamilyService, type FamilyService } from '$lib/server/family-service';
import {
  COLLECTIONS,
  createFamilyStore,
  disposeRuntimeAdminApp,
  type DayRecord,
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
import { handle } from '../../hooks.server';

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

async function seedTestFamily(options: {
  initialIso: string;
  timezone: string;
  onProgressionDay?: (ctx: { date: LocalDay; dayRecords: readonly DayRecord[] }) => Promise<void>;
  logger?: { error: (...args: unknown[]) => void };
}) {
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
    defaultTimezone: options.timezone,
    googleVerifier,
    allowlistedParentEmails: ['mom@family.org'],
    pinHashParams: FAST_PIN_PARAMS,
    onProgressionDay: options.onProgressionDay,
    logger: options.logger
  });

  const momToken = await issueEmulatorGoogleIdToken('mom@family.org', 'Alex');
  const signedIn = await service.signInWithGoogle(momToken);
  const setup = await service.completeSetup(signedIn.session, {
    familyName: 'Dojo Family',
    timezone: options.timezone,
    parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
    kids: [
      { name: 'Riley', color: 'ocean', avatar: 'R', pin: '4321' },
      { name: 'Sam', color: 'forest', avatar: 'S', pin: '5678' }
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
    parentToken: signedIn.token,
    parentSession: setup.session,
    riley,
    sam,
    rileySession: rileyDevice.session,
    rileyToken: rileyDevice.token,
    samSession: samDevice.session,
    samToken: samDevice.token
  };
}

function runHandleRequest(params: {
  service: FamilyService;
  pathname: string;
  cookieToken: string;
}) {
  const url = new URL(params.pathname, 'http://127.0.0.1:4173');
  const event = {
    url,
    request: new Request(url, { method: 'GET' }),
    locals: { familyService: params.service },
    cookies: {
      get: (name: string) => (name === SESSION_COOKIE_NAME ? params.cookieToken : undefined),
      set: () => {},
      delete: () => {},
      getAll: () => [{ name: SESSION_COOKIE_NAME, value: params.cookieToken }],
      serialize: () => ''
    }
  } as unknown as RequestEvent;

  return handle({
    event,
    resolve: async () => new Response('ok', { status: 200 })
  });
}

describe('Day rollover engine, missed one-time penalties, Allowance on Payday, and catch-up (emulator integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('fast-forwards two weeks paying Allowance once per Payday, charging each missed penalty once, freezing DayRecords, and maintaining zero ledger discrepancies', async () => {
    // Monday 2026-06-15 09:00 PDT
    const progressionDates: LocalDay[] = [];
    const { store, clock, service, parentSession, riley, sam, rileySession } = await seedTestFamily(
      {
        initialIso: '2026-06-15T16:00:00.000Z',
        timezone: 'America/Los_Angeles',
        onProgressionDay: async ({ date }) => {
          progressionDates.push(date);
        }
      }
    );

    // Configure Allowance: Riley gets $5.00 every Friday (5); Sam gets $3.00 every Monday (1)
    await service.updateKidAllowance(parentSession, riley.id, { cents: 500, payday: 5 });
    await service.updateKidAllowance(parentSession, sam.id, { cents: 300, payday: 1 });

    // Sam has allowNegative=true; Riley keeps allowNegative=false
    await service.updateKidMoneyRules(parentSession, sam.id, {
      vaultPct: 20,
      minCashoutCents: 0,
      allowNegative: true
    });

    // Seed a habit and assign to Riley
    const readHabit = await service.createHabit(parentSession, { name: 'Read book', icon: 'book' });
    await service.setKidHabits(parentSession, riley.id, [readHabit.id]);

    // Seed a daily chore and a one-time chore with penalty on Wednesday 2026-06-17
    const dailyChore = await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 100,
      mode: 'each',
      kidIds: [riley.id, sam.id],
      repeat: 'daily'
    });
    const wednesday = parseLocalDay('2026-06-17');
    const onceChore = await service.createChore(parentSession, {
      name: 'Clean desk',
      icon: 'broom',
      rewardCents: 200,
      mode: 'each',
      kidIds: [riley.id, sam.id],
      repeat: 'once',
      onceOn: wednesday,
      penaltyCents: 150
    });
    // Also a First-to-finish one-time chore on Thursday 2026-06-18
    const thursday = parseLocalDay('2026-06-18');
    const raceOnceChore = await service.createChore(parentSession, {
      name: 'Take bins out',
      icon: 'trash',
      rewardCents: 100,
      mode: 'race',
      kidIds: [riley.id, sam.id],
      repeat: 'once',
      onceOn: thursday,
      penaltyCents: 100
    });

    // Give Riley $1.00 spendable so Wednesday's $1.50 penalty clamps to $0 (allowNegative=false)
    await service.applyManualAdjustment(parentSession, riley.id, {
      direction: 'credit',
      amountCents: 100,
      note: 'Opening balance'
    });

    // On Monday 2026-06-15: Riley checks daily chore (still pending at midnight) and habit -> Perfect day!
    await service.checkChore(rileySession, dailyChore.id);
    await service.toggleKidHabitCheck(rileySession, readHabit.id, true);

    // Advance to Thursday 2026-06-18 10:00 PDT (3 ended days: Mon 15, Tue 16, Wed 17)
    clock.set('2026-06-18T17:00:00.000Z');
    const midRollover = await service.rolloverToNow();
    expect(midRollover.processedDays).toEqual(['2026-06-15', '2026-06-16', '2026-06-17']);

    // Riley claims Thursday's race one-time chore (left pending at midnight -> NOBODY charged!)
    await service.checkChore(rileySession, raceOnceChore.id);

    // Later rename dailyChore and archive readHabit -> frozen Monday record MUST NOT change!
    await service.updateChore(parentSession, dailyChore.id, { name: 'Make bed nicely' });
    await service.archiveHabit(parentSession, readHabit.id);

    // Fast-forward to Monday 2026-06-29 10:00 PDT (14 full days after 2026-06-15!)
    clock.set('2026-06-29T17:00:00.000Z');
    const endRollover = await service.rolloverToNow();
    expect(endRollover.processedDays).toHaveLength(11); // Jun 18..28
    expect(endRollover.reconciliation?.ok).toBe(true);

    // Total 14 ended days processed oldest-first
    expect(progressionDates).toHaveLength(14);
    expect(progressionDates[0]).toBe('2026-06-15');
    expect(progressionDates[13]).toBe('2026-06-28');

    // Verify Monday's frozen DayRecord for Riley still has original names and perfect=true
    const rileyMon = await store.getDayRecord(riley.id, parseLocalDay('2026-06-15'));
    expect(rileyMon).not.toBeNull();
    expect(rileyMon?.perfect).toBe(true);
    expect(rileyMon?.due).toBe(2);
    expect(rileyMon?.done).toBe(2);
    expect(rileyMon?.missedCents).toBe(0);
    expect(rileyMon?.items).toEqual([
      { source: 'chore', id: dailyChore.id, name: 'Make bed', outcome: 'done', rewardCents: 100 },
      { source: 'habit', id: readHabit.id, name: 'Read book', outcome: 'done' }
    ]);

    // Verify Thursday's DayRecord for Sam has raceOnceChore as taken_by_sibling (NOT due, NOT missed!)
    const samThu = await store.getDayRecord(sam.id, thursday);
    expect(samThu?.items.find((item) => item.id === raceOnceChore.id)?.outcome).toBe(
      'taken_by_sibling'
    );

    // Verify Payday Allowances across two weeks:
    // Fridays in Jun 16..29: 2026-06-19, 2026-06-26 -> Riley paid 2 * $5.00 = $10.00
    // Mondays in Jun 16..29: 2026-06-22, 2026-06-29 -> Sam paid 2 * $3.00 = $6.00
    const allLedger = await store.listLedgerEntries();
    const rileyAllowances = allLedger.filter((e) => e.kidId === riley.id && e.kind === 'allowance');
    const samAllowances = allLedger.filter((e) => e.kidId === sam.id && e.kind === 'allowance');

    expect(rileyAllowances.map((e) => e.id).sort()).toEqual([
      makeAllowanceLedgerId(riley.id, parseLocalDay('2026-06-19')),
      makeAllowanceLedgerId(riley.id, parseLocalDay('2026-06-26'))
    ]);
    expect(samAllowances.map((e) => e.id).sort()).toEqual([
      makeAllowanceLedgerId(sam.id, parseLocalDay('2026-06-22')),
      makeAllowanceLedgerId(sam.id, parseLocalDay('2026-06-29'))
    ]);

    // Verify missed penalties:
    // Wednesday onceChore: Riley clamped from $1.00 to $0 (-$1.00), Sam went negative (-$1.50)
    // Thursday raceOnceChore: Riley had pending completion -> ZERO penalty entries!
    const penalties = allLedger.filter((e) => e.kind === 'penalty');
    expect(penalties).toHaveLength(2);
    expect(
      penalties.find((e) => e.id === makePenaltyLedgerId(onceChore.id, riley.id, wednesday))
        ?.amountCents
    ).toBe(-100);
    expect(
      penalties.find((e) => e.id === makePenaltyLedgerId(onceChore.id, sam.id, wednesday))
        ?.amountCents
    ).toBe(-150);

    // Final spendable balances:
    // Riley: +100 (opening) - 100 (clamped penalty) + 500 (Fri 19) + 500 (Fri 26) = 1000
    // Sam: -150 (full penalty) + 300 (Mon 22) + 300 (Mon 29) = 450
    const finalRiley = await store.getMember(riley.id);
    const finalSam = await store.getMember(sam.id);
    expect(finalRiley?.spendableCents).toBe(1000);
    expect(finalSam?.spendableCents).toBe(450);

    const recon = await service.reconcileFamilyLedgers();
    expect(recon.ok).toBe(true);
    expect(recon.discrepancies).toEqual([]);
  });

  it('produces zero duplicate writes, charges, payments, or rev bumps when the same tick runs twice', async () => {
    // Thursday 2026-06-18 10:00 PDT
    const { store, clock, service, parentSession, riley } = await seedTestFamily({
      initialIso: '2026-06-18T17:00:00.000Z',
      timezone: 'America/Los_Angeles'
    });

    await service.updateKidAllowance(parentSession, riley.id, { cents: 500, payday: 5 });
    await service.applyManualAdjustment(parentSession, riley.id, {
      direction: 'credit',
      amountCents: 200,
      note: 'Seed'
    });
    await service.createChore(parentSession, {
      name: 'One-time task',
      icon: 'star',
      rewardCents: 100,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'once',
      onceOn: parseLocalDay('2026-06-18'),
      penaltyCents: 50
    });

    // Advance to Friday 2026-06-19 01:00 PDT
    clock.set('2026-06-19T08:00:00.000Z');
    const firstTick = await service.rolloverToNow();
    expect(firstTick.processedDays).toEqual(['2026-06-18']);
    expect(firstTick.totalPenaltiesChargedCount).toBe(1);
    expect(firstTick.totalAllowancesPaidCount).toBe(1);

    const revAfterFirst = await store.getRevision();
    const ledgerAfterFirst = await store.listLedgerEntries();

    // Spy on every write method in store
    const writeDaySpy = vi.spyOn(store, 'writeDayRecordIfAbsent');
    const chargePenaltySpy = vi.spyOn(store, 'chargeMissedPenaltyIdempotent');
    const payAllowanceSpy = vi.spyOn(store, 'payAllowanceIdempotent');
    const recordJobRunSpy = vi.spyOn(store, 'recordJobRunIfAbsent');
    const advanceDateSpy = vi.spyOn(store, 'advanceLastRolledOverDate');

    const secondTick = await service.rolloverToNow();
    expect(secondTick.processedDays).toEqual([]);
    expect(secondTick.totalDayRecordsWritten).toBe(0);
    expect(secondTick.totalPenaltiesChargedCount).toBe(0);
    expect(secondTick.totalAllowancesPaidCount).toBe(0);
    expect(secondTick.reconciliation?.ok).toBe(true);

    expect(writeDaySpy).not.toHaveBeenCalled();
    expect(chargePenaltySpy).not.toHaveBeenCalled();
    expect(payAllowanceSpy).not.toHaveBeenCalled();
    expect(recordJobRunSpy).not.toHaveBeenCalled();
    expect(advanceDateSpy).not.toHaveBeenCalled();
    expect(await store.getRevision()).toBe(revAfterFirst);
    expect(await store.listLedgerEntries()).toEqual(ledgerAfterFirst);
  });

  it('handles mid-week timezone shifts (forward and backward) without repeating or skipping days', async () => {
    // Start in America/Los_Angeles on Tuesday 2026-06-16 15:00 PDT (22:00 UTC)
    const { store, clock, service, parentSession, riley } = await seedTestFamily({
      initialIso: '2026-06-16T22:00:00.000Z',
      timezone: 'America/Los_Angeles'
    });
    // Payday = Wednesday (3)
    await service.updateKidAllowance(parentSession, riley.id, { cents: 400, payday: 3 });

    // Switch forward to Asia/Tokyo (UTC+9): 2026-06-16T22:00:00Z is ALREADY Wednesday 2026-06-17 07:00 JST!
    await service.updateFamilyTimezone(parentSession, 'Asia/Tokyo');
    const forwardTick = await service.rolloverToNow();
    expect(forwardTick.today).toBe('2026-06-17');
    expect(forwardTick.processedDays).toEqual(['2026-06-16']);
    expect(forwardTick.totalAllowancesPaidCount).toBe(1);
    expect((await store.getMember(riley.id))?.spendableCents).toBe(400);

    // Now switch BACKWARD to America/Los_Angeles: at 2026-06-16T22:30:00Z it is Tuesday 2026-06-16 15:30 PDT!
    clock.set('2026-06-16T22:30:00.000Z');
    await service.updateFamilyTimezone(parentSession, 'America/Los_Angeles');
    const backwardSameDayTick = await service.rolloverToNow();
    expect(backwardSameDayTick.today).toBe('2026-06-16');
    expect(backwardSameDayTick.processedDays).toEqual([]);

    // Next morning in LA: Wednesday 2026-06-17 01:00 PDT -> 2026-06-16 was ALREADY rolled over and Wed 17 allowance ALREADY paid!
    clock.set('2026-06-17T08:00:00.000Z');
    const wedLaTick = await service.rolloverToNow();
    expect(wedLaTick.today).toBe('2026-06-17');
    expect(wedLaTick.processedDays).toEqual([]);
    expect(wedLaTick.totalAllowancesPaidCount).toBe(0);
    expect((await store.getMember(riley.id))?.spendableCents).toBe(400);

    // Thursday 2026-06-18 01:00 PDT -> resumes cleanly with 2026-06-17!
    clock.set('2026-06-18T08:00:00.000Z');
    const thuLaTick = await service.rolloverToNow();
    expect(thuLaTick.processedDays).toEqual(['2026-06-17']);
    expect(await store.getDayRecord(riley.id, parseLocalDay('2026-06-16'))).not.toBeNull();
    expect(await store.getDayRecord(riley.id, parseLocalDay('2026-06-17'))).not.toBeNull();
    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });

  it('rolls over cleanly across DST spring-forward (23h) and fall-back (25h) boundaries', async () => {
    // Spring forward: Saturday 2026-03-07 18:00 PST (2026-03-08T02:00:00Z)
    const { store, clock, service, parentSession, riley } = await seedTestFamily({
      initialIso: '2026-03-08T02:00:00.000Z',
      timezone: 'America/Los_Angeles'
    });
    // Sunday payday (0)
    await service.updateKidAllowance(parentSession, riley.id, { cents: 500, payday: 0 });

    // Sunday 2026-03-08 00:05 PST (08:05Z) -> rolls over Sat Mar 7, pays Sunday Mar 8 allowance
    clock.set('2026-03-08T08:05:00.000Z');
    const sunTick = await service.rolloverToNow();
    expect(sunTick.today).toBe('2026-03-08');
    expect(sunTick.processedDays).toEqual(['2026-03-07']);
    expect(sunTick.totalAllowancesPaidCount).toBe(1);

    // 23 hours later: Monday 2026-03-09 00:05 PDT (07:05Z) -> rolls over Sun Mar 8!
    clock.set('2026-03-09T07:05:00.000Z');
    const monTick = await service.rolloverToNow();
    expect(monTick.today).toBe('2026-03-09');
    expect(monTick.processedDays).toEqual(['2026-03-08']);

    // Jump to fall-back weekend: set lastRolledOverDate to 2026-10-30, clock to Sat 2026-10-31 23:30 PDT
    await store.updateFamilySettings({ lastRolledOverDate: parseLocalDay('2026-10-30') });
    clock.set('2026-11-01T06:30:00.000Z');
    expect(toLocalDay(clock.now(), 'America/Los_Angeles')).toBe('2026-10-31');
    expect((await service.rolloverToNow()).processedDays).toEqual([]);

    // Sunday 2026-11-01 00:05 PDT (07:05Z) -> rolls over Oct 31, pays Sun Nov 1 allowance
    clock.set('2026-11-01T07:05:00.000Z');
    const fallSunTick = await service.rolloverToNow();
    expect(fallSunTick.processedDays).toEqual(['2026-10-31']);
    expect(fallSunTick.totalAllowancesPaidCount).toBe(1);

    // 24 hours later (2026-11-02T07:05Z) is STILL Sunday 2026-11-01 23:05 PST -> MUST NOT roll over Nov 1 yet!
    clock.set('2026-11-02T07:05:00.000Z');
    const stillSunTick = await service.rolloverToNow();
    expect(stillSunTick.today).toBe('2026-11-01');
    expect(stillSunTick.processedDays).toEqual([]);

    // 1 hour later (25h after Nov 1 midnight): Monday 2026-11-02 00:05 PST (08:05Z) -> rolls over Nov 1!
    clock.set('2026-11-02T08:05:00.000Z');
    const fallMonTick = await service.rolloverToNow();
    expect(fallMonTick.today).toBe('2026-11-02');
    expect(fallMonTick.processedDays).toEqual(['2026-11-01']);
    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });

  it('runs catch-up safely on the first incoming app request after local midnight when the scheduler tick was missed', async () => {
    // Thursday 2026-06-18 16:00 PDT
    const { store, clock, service, parentSession, riley, rileyToken } = await seedTestFamily({
      initialIso: '2026-06-18T23:00:00.000Z',
      timezone: 'America/Los_Angeles'
    });
    await service.updateKidAllowance(parentSession, riley.id, { cents: 600, payday: 5 });

    // Same-day request incurs zero rollover runs
    const rolloverSpy = vi.spyOn(service, 'rolloverToNow');
    const sameDayRes = await runHandleRequest({
      service,
      pathname: '/home',
      cookieToken: rileyToken
    });
    expect(sameDayRes.status).toBe(200);
    expect(rolloverSpy).not.toHaveBeenCalled();

    // Advance past midnight to Friday 2026-06-19 07:30 PDT without calling /internal/tick!
    clock.set('2026-06-19T14:30:00.000Z');
    const morningRes = await runHandleRequest({
      service,
      pathname: '/home',
      cookieToken: rileyToken
    });
    expect(morningRes.status).toBe(200);

    // Catch-up rolled over Thursday and paid Friday allowance automatically!
    expect(await store.getDayRecord(riley.id, parseLocalDay('2026-06-18'))).not.toBeNull();
    expect((await store.getMember(riley.id))?.spendableCents).toBe(600);
    expect((await store.getFamily())?.lastRolledOverDate).toBe('2026-06-18');
    expect(await store.getJobRun('allowance', parseLocalDay('2026-06-19'))).not.toBeNull();

    // Second request on the same morning does NOT re-run rollover
    const secondMorningRes = await runHandleRequest({
      service,
      pathname: '/home',
      cookieToken: rileyToken
    });
    expect(secondMorningRes.status).toBe(200);
    expect((await store.getMember(riley.id))?.spendableCents).toBe(600);
  });

  it('runs midnight catch-up on authenticated app API requests while keeping /api/rev, /healthz, /api/auth/*, /__/auth/*, and /internal/* untouched', async () => {
    // Thursday 2026-06-18 16:00 PDT
    const { store, clock, service, parentSession, parentToken, riley, rileyToken } =
      await seedTestFamily({
        initialIso: '2026-06-18T23:00:00.000Z',
        timezone: 'America/Los_Angeles'
      });
    await service.updateKidAllowance(parentSession, riley.id, { cents: 600, payday: 5 });

    // Advance past midnight to Friday 2026-06-19 07:30 PDT without calling /internal/tick
    clock.set('2026-06-19T14:30:00.000Z');

    // Excluded routes must NOT trigger catch-up rollover
    for (const skippedPath of ['/api/rev', '/healthz', '/api/auth/logout', '/__/auth/handler']) {
      const skippedRes = await runHandleRequest({
        service,
        pathname: skippedPath,
        cookieToken: rileyToken
      });
      expect(skippedRes.status).toBe(200);
    }
    expect(await store.getDayRecord(riley.id, parseLocalDay('2026-06-18'))).toBeNull();
    expect((await store.getMember(riley.id))?.spendableCents).toBe(0);

    // Authenticated API request (/api/kid/home) triggers catch-up rollover before serving
    const kidApiRes = await runHandleRequest({
      service,
      pathname: '/api/kid/home',
      cookieToken: rileyToken
    });
    expect(kidApiRes.status).toBe(200);
    expect(await store.getDayRecord(riley.id, parseLocalDay('2026-06-18'))).not.toBeNull();
    expect((await store.getMember(riley.id))?.spendableCents).toBe(600);
    expect((await store.getFamily())?.lastRolledOverDate).toBe('2026-06-18');

    // Advance another day to Saturday 2026-06-20 and verify /api/approvals triggers catch-up too
    clock.set('2026-06-20T14:30:00.000Z');
    const approvalsApiRes = await runHandleRequest({
      service,
      pathname: '/api/approvals',
      cookieToken: parentToken
    });
    expect(approvalsApiRes.status).toBe(200);
    expect(await store.getDayRecord(riley.id, parseLocalDay('2026-06-19'))).not.toBeNull();
    expect((await store.getFamily())?.lastRolledOverDate).toBe('2026-06-19');
  });

  it('blocks redoing a sent-back past-day Completion, charges its one-time penalty immediately (honoring allowNegative), and updates the frozen DayRecord', async () => {
    // Monday 2026-06-15 10:00 PDT
    const { store, clock, service, parentSession, riley, sam, rileySession, samSession } =
      await seedTestFamily({
        initialIso: '2026-06-15T17:00:00.000Z',
        timezone: 'America/Los_Angeles'
      });

    // Riley: allowNegative=false, spendable=$0.40 -> $1.00 penalty must clamp to $0.00 (-$0.40)
    // Sam: allowNegative=true, spendable=$0.40 -> $1.00 penalty must charge full -$1.00 (-$0.60)
    await service.updateKidMoneyRules(parentSession, sam.id, {
      vaultPct: 20,
      minCashoutCents: 0,
      allowNegative: true
    });
    await service.applyManualAdjustment(parentSession, riley.id, {
      direction: 'credit',
      amountCents: 40,
      note: 'Seed Riley'
    });
    await service.applyManualAdjustment(parentSession, sam.id, {
      direction: 'credit',
      amountCents: 40,
      note: 'Seed Sam'
    });

    const monday = parseLocalDay('2026-06-15');
    const onceChore = await service.createChore(parentSession, {
      name: 'Organize closet',
      icon: 'broom',
      rewardCents: 200,
      mode: 'each',
      kidIds: [riley.id, sam.id],
      repeat: 'once',
      onceOn: monday,
      penaltyCents: 100
    });

    // Both kids submit on Monday and leave completions pending past midnight
    const rileyComp = await service.checkChore(rileySession, onceChore.id);
    const samComp = await service.checkChore(samSession, onceChore.id);

    // Advance to Tuesday 2026-06-16 08:00 PDT and run rollover
    clock.set('2026-06-16T15:00:00.000Z');
    await service.rolloverToNow();

    // At midnight, pending counted as done -> no penalties charged yet, Monday DayRecord has perfect=true
    expect((await store.getMember(riley.id))?.spendableCents).toBe(40);
    expect((await store.getMember(sam.id))?.spendableCents).toBe(40);
    expect((await store.getDayRecord(riley.id, monday))?.perfect).toBe(true);

    // Parent sends back BOTH past-day completions on Tuesday!
    const rileySentBack = await service.sendBackCompletion(
      parentSession,
      rileyComp.id,
      'Clothes still on floor'
    );
    const samSentBack = await service.sendBackCompletion(
      parentSession,
      samComp.id,
      'Shoes scattered'
    );
    expect(rileySentBack.status).toBe('sent_back');
    expect(rileySentBack.cannotRedo).toBe(true);
    expect(samSentBack.status).toBe('sent_back');
    expect(samSentBack.cannotRedo).toBe(true);

    // Past-day completions CANNOT be redone via store.submitCompletion!
    await expect(
      store.submitCompletion({
        choreId: onceChore.id,
        kidId: riley.id,
        date: monday,
        submittedAt: clock.now().toISOString()
      })
    ).rejects.toMatchObject({ name: 'StoreError', code: 'completion_cannot_redo' });

    // Verify immediate penalty charges:
    // Riley clamped to $0 (charged 40c); Sam charged full 100c -> -60c
    expect((await store.getMember(riley.id))?.spendableCents).toBe(0);
    expect((await store.getMember(sam.id))?.spendableCents).toBe(-60);

    const ledger = await store.listLedgerEntries();
    const rileyPenalty = ledger.find(
      (e) => e.id === makePenaltyLedgerId(onceChore.id, riley.id, monday)
    );
    const samPenalty = ledger.find(
      (e) => e.id === makePenaltyLedgerId(onceChore.id, sam.id, monday)
    );
    expect(rileyPenalty?.amountCents).toBe(-40);
    expect(samPenalty?.amountCents).toBe(-100);

    // Verify frozen DayRecord updated from done -> missed, perfect -> false, missedCents -> 200
    const updatedRileyDay = await store.getDayRecord(riley.id, monday);
    expect(updatedRileyDay?.done).toBe(0);
    expect(updatedRileyDay?.due).toBe(1);
    expect(updatedRileyDay?.perfect).toBe(false);
    expect(updatedRileyDay?.missedCents).toBe(200);
    expect(updatedRileyDay?.items[0]?.outcome).toBe('missed');

    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);

    // Ensure expected completion IDs remain deterministic
    expect(rileyComp.id).toBe(
      makeCompletionId({ choreId: onceChore.id, mode: 'each', kidId: riley.id, date: monday })
    );
    expect(addLocalDays(monday, 1)).toBe('2026-06-16');
    expect(makeDayRecordId(riley.id, monday)).toBe(`${riley.id}_${monday}`);
    expect(makeJobRunId('days', monday)).toBe(`days_${monday}`);
  });

  it('logs an error when ledger reconciliation detects a balance discrepancy during rollover', async () => {
    const logger = { error: vi.fn() };
    const { db, clock, service, riley } = await seedTestFamily({
      initialIso: '2026-06-15T17:00:00.000Z',
      timezone: 'America/Los_Angeles',
      logger
    });

    // Tamper spendableCents out-of-band without a matching ledger entry
    await db.collection(COLLECTIONS.members).doc(riley.id).update({ spendableCents: 999 });

    clock.set('2026-06-16T10:00:00.000Z');
    const result = await service.rolloverToNow();
    expect(result.reconciliation?.ok).toBe(false);
    expect(result.reconciliation?.discrepancies).toHaveLength(1);
    expect(result.reconciliation?.discrepancies[0]).toMatchObject({
      kind: 'member_spendable_mismatch',
      kidId: riley.id,
      expectedCents: 0,
      actualCents: 999
    });
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('never double-charges a one-time penalty when a past-day Completion is sent back before rollover runs, and pays Payday Allowance once even if yesterday was already marked rolled over', async () => {
    // Thursday 2026-06-18 10:00 PDT
    const { store, clock, service, parentSession, riley, rileySession } = await seedTestFamily({
      initialIso: '2026-06-18T17:00:00.000Z',
      timezone: 'America/Los_Angeles'
    });

    await service.updateKidAllowance(parentSession, riley.id, { cents: 500, payday: 5 });
    await service.applyManualAdjustment(parentSession, riley.id, {
      direction: 'credit',
      amountCents: 200,
      note: 'Opening'
    });

    const thursday = parseLocalDay('2026-06-18');
    const onceChore = await service.createChore(parentSession, {
      name: 'Wash bike',
      icon: 'sparkles',
      rewardCents: 150,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'once',
      onceOn: thursday,
      penaltyCents: 75
    });
    const comp = await service.checkChore(rileySession, onceChore.id);

    // Advance to Friday 2026-06-19 08:00 PDT — Parent sends back BEFORE rollover runs!
    clock.set('2026-06-19T15:00:00.000Z');
    const sentBack = await service.sendBackCompletion(parentSession, comp.id, 'Still muddy');
    expect(sentBack.cannotRedo).toBe(true);
    expect((await store.getMember(riley.id))?.spendableCents).toBe(125); // 200 - 75

    // Now rollover runs for Thursday -> MUST NOT double-charge penalty, pays Friday allowance, freezes missed DayRecord
    const rollover = await service.rolloverToNow();
    expect(rollover.processedDays).toEqual(['2026-06-18']);
    expect(rollover.totalPenaltiesChargedCount).toBe(0);
    expect(rollover.totalAllowancesPaidCount).toBe(1);
    expect((await store.getMember(riley.id))?.spendableCents).toBe(625); // 125 + 500
    const thuDay = await store.getDayRecord(riley.id, thursday);
    expect(thuDay?.missedCents).toBe(150);
    expect(thuDay?.items[0]?.outcome).toBe('missed');

    // Edge case: if lastRolledOverDate was already yesterday (Thu 2026-06-25) without allowance_2026-06-26,
    // rolloverToNow() on Friday morning still pays Friday's Payday Allowance once.
    await store.updateFamilySettings({ lastRolledOverDate: parseLocalDay('2026-06-25') });
    clock.set('2026-06-26T15:00:00.000Z');
    const paydaySafety = await service.rolloverToNow();
    expect(paydaySafety.processedDays).toEqual([]);
    expect(paydaySafety.totalAllowancesPaidCount).toBe(1);
    expect((await store.getMember(riley.id))?.spendableCents).toBe(1125);

    const repeatSafety = await service.rolloverToNow();
    expect(repeatSafety.totalAllowancesPaidCount).toBe(0);
    expect((await store.getMember(riley.id))?.spendableCents).toBe(1125);
    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });

  it('charges the original snapshotted penalty when a one-time Chore penalty or repeat is edited before sending back yesterday completion', async () => {
    // Monday 2026-06-15 10:00 PDT
    const { store, clock, service, parentSession, riley, sam, rileySession, samSession } =
      await seedTestFamily({
        initialIso: '2026-06-15T17:00:00.000Z',
        timezone: 'America/Los_Angeles'
      });

    await service.applyManualAdjustment(parentSession, riley.id, {
      direction: 'credit',
      amountCents: 500,
      note: 'Opening Riley'
    });
    await service.applyManualAdjustment(parentSession, sam.id, {
      direction: 'credit',
      amountCents: 500,
      note: 'Opening Sam'
    });

    const monday = parseLocalDay('2026-06-15');
    // Case A: Chore rolled over into frozen DayRecord, then parent edits penaltyCents and repeat to daily before send-back
    const rolledChore = await service.createChore(parentSession, {
      name: 'Clean garage',
      icon: 'broom',
      rewardCents: 200,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'once',
      onceOn: monday,
      penaltyCents: 125
    });
    // Case B: Chore NOT rolled over yet when parent edits penaltyCents & repeat before send-back (uses completion snapshot)
    const preRolloverChore = await service.createChore(parentSession, {
      name: 'Sweep porch',
      icon: 'broom',
      rewardCents: 150,
      mode: 'each',
      kidIds: [sam.id],
      repeat: 'once',
      onceOn: monday,
      penaltyCents: 90
    });

    const rileyComp = await service.checkChore(rileySession, rolledChore.id);
    const samComp = await service.checkChore(samSession, preRolloverChore.id);
    expect(rileyComp.penaltyCents).toBe(125);
    expect(samComp.penaltyCents).toBe(90);

    // Advance to Tuesday 2026-06-16 08:00 PDT
    clock.set('2026-06-16T15:00:00.000Z');

    // Case B: BEFORE rollover runs, edit preRolloverChore to daily (clears penaltyCents) and send back Sam's completion
    await service.updateChore(parentSession, preRolloverChore.id, {
      repeat: 'daily',
      onceOn: null,
      penaltyCents: null
    });
    await service.sendBackCompletion(parentSession, samComp.id, 'Still dusty');
    expect((await store.getMember(sam.id))?.spendableCents).toBe(410); // 500 - 90

    // Now run rollover so Riley's Monday DayRecord is frozen with penaltyCents=125
    await service.rolloverToNow();

    // Case A: AFTER rollover, edit rolledChore's penaltyCents to $0.10 (and change name) before sending back Riley's completion
    await service.updateChore(parentSession, rolledChore.id, {
      name: 'Renamed garage chore',
      penaltyCents: 10
    });
    await service.sendBackCompletion(parentSession, rileyComp.id, 'Not finished');
    expect((await store.getMember(riley.id))?.spendableCents).toBe(375); // 500 - 125

    const ledger = await store.listLedgerEntries();
    expect(
      ledger.find((e) => e.id === makePenaltyLedgerId(rolledChore.id, riley.id, monday))
    ).toMatchObject({
      amountCents: -125,
      note: 'Missed: Clean garage'
    });
    expect(
      ledger.find((e) => e.id === makePenaltyLedgerId(preRolloverChore.id, sam.id, monday))
    ).toMatchObject({
      amountCents: -90
    });
    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });
});
