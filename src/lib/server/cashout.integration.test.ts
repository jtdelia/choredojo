import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import {
  createFamilyService,
  FamilyServiceError,
  type FamilyService
} from '$lib/server/family-service';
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

const FAST_TEST_PIN_PARAMS = { t: 1, m: 64, p: 1, dkLen: 32 };

async function issueEmulatorGoogleIdToken(options: {
  email: string;
  displayName?: string;
}): Promise<string> {
  const { authHost } = getEmulatorConfig();
  const postBody = new URLSearchParams({
    id_token: JSON.stringify({
      sub: `google-${options.email}`,
      email: options.email,
      email_verified: true,
      name: options.displayName ?? 'Alex'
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

function createHarness(initialIso = '2026-06-15T18:00:00.000Z'): {
  clock: FakeClock;
  store: FamilyStore;
  service: FamilyService;
} {
  const clock = createFakeClock(initialIso);
  const store = createFamilyStore(getTestFirestore());
  const service = createFamilyService({
    store,
    clock,
    defaultTimezone: 'America/Los_Angeles',
    googleVerifier: createGoogleIdTokenVerifier({
      auth: getTestAuth(),
      allowlist: ['mom@example.com']
    }),
    allowlistedParentEmails: ['mom@example.com'],
    pinHashParams: FAST_TEST_PIN_PARAMS
  });
  return { clock, store, service };
}

async function seedFamilyWithFundedKids(service: FamilyService) {
  const idToken = await issueEmulatorGoogleIdToken({
    email: 'mom@example.com',
    displayName: 'Alex'
  });
  const signIn = await service.signInWithGoogle(idToken);
  const setup = await service.completeSetup(signIn.session, {
    familyName: 'The Dojos',
    timezone: 'America/Los_Angeles',
    parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
    kids: [
      { name: 'Riley', age: 9, color: 'ocean', avatar: '🦖', pin: '2468' },
      { name: 'Sam', age: 7, color: 'forest', avatar: '🦊', pin: '1357' }
    ]
  });

  const [riley, sam] = setup.kids;

  const rileyLink = await service.createDeviceLinkCode(setup.session, {
    lockedKidId: riley.id
  });
  const rileyDevice = await service.redeemDeviceLinkCode(rileyLink.code);

  const samLink = await service.createDeviceLinkCode(setup.session, {
    lockedKidId: sam.id
  });
  const samDevice = await service.redeemDeviceLinkCode(samLink.code);

  return {
    parent: setup.parent,
    parentSession: setup.session,
    riley,
    sam,
    rileySession: rileyDevice.session,
    samSession: samDevice.session
  };
}

async function earnForKid(
  service: FamilyService,
  parentSession: Awaited<ReturnType<typeof seedFamilyWithFundedKids>>['parentSession'],
  kidSession: Awaited<ReturnType<typeof seedFamilyWithFundedKids>>['rileySession'],
  amountCents: number,
  name = 'Extra yard work'
): Promise<void> {
  const req = await service.createRequest(kidSession, {
    kind: 'did',
    name,
    icon: 'sparkles',
    amountCents
  });
  await service.approveDidRequest(parentSession, req.id, amountCents);
}

describe('Cash-out requests, Vault split, and parent Cash-out approvals (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('requests a Cash-out with Vault rounding down to the cent, enforces minimum and Available ceiling across multiple requests (even with allowNegative), and bumps rev', async () => {
    const { service, store } = createHarness('2026-06-15T18:00:00.000Z');
    const { parentSession, riley, rileySession } = await seedFamilyWithFundedKids(service);

    // Fund Riley with $5.00 via approved request so Ledger reconciles cleanly
    await earnForKid(service, parentSession, rileySession, 500, 'Washed the car');

    // Configure Riley with 33% Vault share, $2.00 minimum cash-out, and allowNegative: true
    await service.updateMember(parentSession, riley.id, {
      vaultPct: 33,
      minCashoutCents: 200,
      allowNegative: true
    });

    // Access control: parent session without switching to kid profile cannot request a cash-out
    await expect(service.requestCashout(parentSession, 200)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );
    await expect(service.requestCashout(null, 200)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'unauthenticated'
    );

    // Invalid amounts rejected
    await expect(service.requestCashout(rileySession, 0)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );
    await expect(service.requestCashout(rileySession, -100)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );

    // Below minimum Cash-out ($1.99 < $2.00) rejected
    await expect(service.requestCashout(rileySession, 199)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );

    // Exceeds Available ($5.01 > $5.00) rejected EVEN WITH allowNegative: true
    await expect(service.requestCashout(rileySession, 501)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );

    const revBefore = (await store.getRevision()) ?? 0;

    // Request $3.33 at 33% Vault -> floor(333 * 33 / 100) = 109c Vault, 224c Kid cash
    const first = await service.requestCashout(rileySession, 333);
    expect(first).toMatchObject({
      kidId: riley.id,
      amountCents: 333,
      vaultShareCents: 109,
      status: 'pending'
    });
    expect(await store.getRevision()).toBe(revBefore + 1);

    // Available immediately drops from $5.00 to $1.67 (500 - 333 = 167)
    const walletAfterFirst = await service.getKidWallet(rileySession);
    expect(walletAfterFirst.summary).toMatchObject({
      balanceCents: 500,
      spendableCents: 500,
      pendingCashoutsCents: 333,
      availableCents: 167,
      vaultCents: 0
    });
    expect(walletAfterFirst.pendingCashouts).toHaveLength(1);
    expect(walletAfterFirst.pendingCashouts[0]).toMatchObject({
      id: first.id,
      amountCents: 333,
      vaultShareCents: 109,
      kidCashCents: 224
    });

    // Lower minimum to $1.00 and verify a second Cash-out cannot exceed remaining $1.67 Available
    await service.updateMember(parentSession, riley.id, { minCashoutCents: 100 });
    await expect(service.requestCashout(rileySession, 168)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );

    // Exact remaining Available ($1.67) succeeds, bringing Available to $0.00
    // floor(167 * 33 / 100) = floor(55.11) = 55c Vault, 112c Kid cash
    const second = await service.requestCashout(rileySession, 167);
    expect(second).toMatchObject({
      kidId: riley.id,
      amountCents: 167,
      vaultShareCents: 55,
      status: 'pending'
    });

    const walletAfterSecond = await service.getKidWallet(rileySession);
    expect(walletAfterSecond.summary).toMatchObject({
      balanceCents: 500,
      spendableCents: 500,
      pendingCashoutsCents: 500,
      availableCents: 0
    });

    // Even a $0.01 cashout when min is 0 is rejected when Available is $0.00 (even with allowNegative: true)
    await service.updateMember(parentSession, riley.id, { minCashoutCents: 0 });
    await expect(service.requestCashout(rileySession, 1)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );

    // Negative spendable balance also blocks cash-out even with allowNegative: true
    await getTestFirestore().collection(COLLECTIONS.members).doc(riley.id).update({
      spendableCents: -100
    });
    await expect(service.requestCashout(rileySession, 1)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );
  });

  it('approves a Cash-out atomically with spendable & Vault Ledger entries, handles 0% Vault share, prevents double-payment on concurrent/stale approvals, and reconciles Ledger', async () => {
    const { service, store, clock } = createHarness('2026-06-15T18:00:00.000Z');
    const { parent, parentSession, riley, sam, rileySession, samSession } =
      await seedFamilyWithFundedKids(service);

    // Fund Riley with $5.00 (20% Vault default) and Sam with $3.00 (0% Vault)
    await earnForKid(service, parentSession, rileySession, 500, 'Yard cleanup');
    await earnForKid(service, parentSession, samSession, 300, 'Cleaned garage');
    await service.updateMember(parentSession, sam.id, { vaultPct: 0 });

    const rileyCashout = await service.requestCashout(rileySession, 500);
    expect(rileyCashout.vaultShareCents).toBe(100);

    const samCashout = await service.requestCashout(samSession, 250);
    expect(samCashout.vaultShareCents).toBe(0);

    // Kid cannot approve their own cash-out
    await expect(service.approveCashout(rileySession, rileyCashout.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );

    clock.advanceMs(60_000);
    const revBeforeApprove = (await store.getRevision()) ?? 0;

    // Concurrent double-tap race on Riley's cash-out: exactly ONE succeeds, ONE gets conflict
    const settled = await Promise.allSettled([
      service.approveCashout(parentSession, rileyCashout.id),
      service.approveCashout(parentSession, rileyCashout.id)
    ]);
    const fulfilled = settled.filter((r) => r.status === 'fulfilled');
    const rejected = settled.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
    );

    const approved = fulfilled[0].value;
    expect(approved.cashout).toMatchObject({
      id: rileyCashout.id,
      kidId: riley.id,
      amountCents: 500,
      vaultShareCents: 100,
      status: 'approved',
      decidedBy: parent.id
    });
    expect(approved.kidCashCents).toBe(400);
    expect(approved.spendableLedgerEntry).toMatchObject({
      id: `cashout_${rileyCashout.id}_spendable`,
      kidId: riley.id,
      place: 'spendable',
      amountCents: -500,
      kind: 'cashout',
      refId: rileyCashout.id,
      by: parent.id
    });
    expect(approved.vaultLedgerEntry).toMatchObject({
      id: `cashout_${rileyCashout.id}_vault`,
      kidId: riley.id,
      place: 'vault',
      amountCents: 100,
      kind: 'vault_deposit',
      refId: rileyCashout.id,
      by: parent.id
    });
    expect(approved.member).toMatchObject({
      id: riley.id,
      spendableCents: 0,
      vaultCents: 100
    });
    expect(await store.getRevision()).toBe(revBeforeApprove + 1);

    // Retrying approval sequentially also rejects with conflict and does not double-pay
    await expect(service.approveCashout(parentSession, rileyCashout.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
    );

    // Even if cashout status were tampered back to pending, tx.create() on deterministic ledger key blocks double payment
    await getTestFirestore()
      .collection(COLLECTIONS.cashouts)
      .doc(rileyCashout.id)
      .update({ status: 'pending' });
    await getTestFirestore()
      .collection(COLLECTIONS.members)
      .doc(riley.id)
      .update({ spendableCents: 500 });
    await expect(service.approveCashout(parentSession, rileyCashout.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
    );
    // Restore Riley's member & cashout status so reconciliation test checks clean state
    await getTestFirestore()
      .collection(COLLECTIONS.cashouts)
      .doc(rileyCashout.id)
      .update({ status: 'approved' });
    await getTestFirestore()
      .collection(COLLECTIONS.members)
      .doc(riley.id)
      .update({ spendableCents: 0 });

    // Approving Sam's 0% Vault cash-out creates ONLY the spendable ledger entry (no 0-cent vault entry)
    const samApproved = await service.approveCashout(parentSession, samCashout.id);
    expect(samApproved.kidCashCents).toBe(250);
    expect(samApproved.vaultLedgerEntry).toBeNull();
    expect(samApproved.spendableLedgerEntry).toMatchObject({
      id: `cashout_${samCashout.id}_spendable`,
      place: 'spendable',
      amountCents: -250,
      kind: 'cashout'
    });
    expect(samApproved.member).toMatchObject({
      id: sam.id,
      spendableCents: 50,
      vaultCents: 0
    });

    // Wallet views reflect final Balance = spendable + goals + vault and Ledger reconciles 100%
    const rileyWallet = await service.getKidWallet(rileySession);
    expect(rileyWallet.summary).toMatchObject({
      balanceCents: 100,
      spendableCents: 0,
      pendingCashoutsCents: 0,
      availableCents: 0,
      vaultCents: 100
    });

    const samWallet = await service.getKidWallet(samSession);
    expect(samWallet.summary).toMatchObject({
      balanceCents: 50,
      spendableCents: 50,
      pendingCashoutsCents: 0,
      availableCents: 50,
      vaultCents: 0
    });

    const reconciliation = await service.reconcileFamilyLedgers();
    expect(reconciliation.ok).toBe(true);
    expect(reconciliation.discrepancies).toEqual([]);
  });

  it('denies a pending Cash-out with zero money movement, releases held amount back into Available, and rejects stale deny/approve', async () => {
    const { service, store } = createHarness('2026-06-15T18:00:00.000Z');
    const { parent, parentSession, riley, rileySession } = await seedFamilyWithFundedKids(service);

    await earnForKid(service, parentSession, rileySession, 400, 'Swept porch');

    const cashout = await service.requestCashout(rileySession, 300);

    // Available dropped to $1.00 while pending
    const pendingWallet = await service.getKidWallet(rileySession);
    expect(pendingWallet.summary.availableCents).toBe(100);
    expect(pendingWallet.summary.pendingCashoutsCents).toBe(300);

    // Kid cannot deny cash-out
    await expect(service.denyCashout(rileySession, cashout.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );

    const revBeforeDeny = (await store.getRevision()) ?? 0;
    const denied = await service.denyCashout(parentSession, cashout.id);
    expect(denied).toMatchObject({
      id: cashout.id,
      kidId: riley.id,
      amountCents: 300,
      vaultShareCents: 60,
      status: 'denied',
      decidedBy: parent.id
    });
    expect(await store.getRevision()).toBe(revBeforeDeny + 1);

    // Held amount released back to Available ($4.00) with zero ledger entries added
    const afterDenyWallet = await service.getKidWallet(rileySession);
    expect(afterDenyWallet.summary).toMatchObject({
      balanceCents: 400,
      spendableCents: 400,
      pendingCashoutsCents: 0,
      availableCents: 400,
      vaultCents: 0
    });
    expect(afterDenyWallet.pendingCashouts).toEqual([]);
    expect(afterDenyWallet.ledger).toHaveLength(1); // Only the initial earning entry

    // Denying or approving an already-denied cash-out rejects with conflict
    await expect(service.denyCashout(parentSession, cashout.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
    );
    await expect(service.approveCashout(parentSession, cashout.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
    );

    // Unknown cash-out rejects with not_found
    await expect(service.denyCashout(parentSession, 'missing-cashout')).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'not_found'
    );

    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });

  it('includes pending Cash-outs in Parent Approvals queue, Approvals badge count, and Kid filter', async () => {
    const { service } = createHarness('2026-06-15T18:00:00.000Z');
    const { parentSession, riley, sam, rileySession, samSession } =
      await seedFamilyWithFundedKids(service);

    await earnForKid(service, parentSession, rileySession, 500, 'Yard work');
    await earnForKid(service, parentSession, samSession, 400, 'Folded laundry');

    // Add 1 pending completion for Riley, 1 pending request for Sam, 1 cash-out each
    const chore = await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 50,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });
    await service.checkChore(rileySession, chore.id);
    await service.createRequest(samSession, {
      kind: 'want',
      name: 'Walk dog',
      icon: 'pet',
      amountCents: 100
    });

    const rileyCo = await service.requestCashout(rileySession, 500);
    const samCo = await service.requestCashout(samSession, 200);

    // Approvals nav badge counts completions + requests + cashouts
    const badgeBefore = await service.getPendingApprovalsCount(parentSession);
    expect(badgeBefore).toEqual({
      total: 4,
      completions: 1,
      requests: 1,
      cashouts: 2
    });

    // Unfiltered Approvals queue includes both cashouts with exact split
    const allQueue = await service.getApprovalsQueueView(parentSession);
    expect(allQueue.totalPendingCount).toBe(4);
    expect(allQueue.filteredCount).toBe(4);
    expect(allQueue.cashouts).toHaveLength(2);
    expect(allQueue.cashouts.find((c) => c.id === rileyCo.id)).toMatchObject({
      id: rileyCo.id,
      kidId: riley.id,
      kidName: 'Riley',
      amountCents: 500,
      vaultShareCents: 100,
      kidCashCents: 400
    });
    expect(allQueue.cashouts.find((c) => c.id === samCo.id)).toMatchObject({
      id: samCo.id,
      kidId: sam.id,
      kidName: 'Sam',
      amountCents: 200,
      vaultShareCents: 40,
      kidCashCents: 160
    });

    // Kid filter scopes cashouts, completions, requests, and filteredCount to Riley only
    const rileyQueue = await service.getApprovalsQueueView(parentSession, { kidFilter: riley.id });
    expect(rileyQueue.totalPendingCount).toBe(4);
    expect(rileyQueue.filteredCount).toBe(2); // 1 completion + 1 cashout
    expect(rileyQueue.completions).toHaveLength(1);
    expect(rileyQueue.requests).toHaveLength(0);
    expect(rileyQueue.cashouts.map((c) => c.id)).toEqual([rileyCo.id]);

    // Kid filter for Sam returns 1 request + 1 cashout
    const samQueue = await service.getApprovalsQueueView(parentSession, { kidFilter: sam.id });
    expect(samQueue.filteredCount).toBe(2);
    expect(samQueue.completions).toHaveLength(0);
    expect(samQueue.requests).toHaveLength(1);
    expect(samQueue.cashouts.map((c) => c.id)).toEqual([samCo.id]);

    // Approve Riley's cash-out & deny Sam's cash-out -> cashouts count drops to 0
    await service.approveCashout(parentSession, rileyCo.id);
    await service.denyCashout(parentSession, samCo.id);

    const badgeAfter = await service.getPendingApprovalsCount(parentSession);
    expect(badgeAfter).toEqual({
      total: 2,
      completions: 1,
      requests: 1,
      cashouts: 0
    });
  });
});
