import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import {
  createFamilyService,
  FamilyServiceError,
  type FamilyService,
  type SessionContext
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

async function seedFamily(service: FamilyService) {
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

  const unlockedLink = await service.createDeviceLinkCode(setup.session);
  const unlockedDevice = await service.redeemDeviceLinkCode(unlockedLink.code);

  return {
    parent: setup.parent,
    parentSession: setup.session,
    riley,
    sam,
    rileySession: rileyDevice.session,
    unlockedKidSession: unlockedDevice.session
  };
}

async function seedVaultBalance(
  kidId: string,
  parentId: string,
  vaultCents: number
): Promise<void> {
  const db = getTestFirestore();
  await db.runTransaction(async (tx) => {
    const memberRef = db.collection(COLLECTIONS.members).doc(kidId);
    const snap = await tx.get(memberRef);
    const currentVault = (snap.data()?.vaultCents as number | undefined) ?? 0;
    tx.update(memberRef, { vaultCents: currentVault + vaultCents });
    tx.create(db.collection(COLLECTIONS.ledger).doc(`seed_vault_${kidId}_${vaultCents}`), {
      kidId,
      place: 'vault',
      amountCents: vaultCents,
      kind: 'vault_deposit',
      note: 'Seeded Vault share',
      by: parentId,
      at: '2026-06-15T17:00:00.000Z'
    });
  });
}

async function expectServiceError(
  promise: Promise<unknown>,
  code: FamilyServiceError['code']
): Promise<FamilyServiceError> {
  try {
    await promise;
    throw new Error(`Expected FamilyServiceError("${code}") but promise resolved.`);
  } catch (error) {
    expect(error).toBeInstanceOf(FamilyServiceError);
    expect((error as FamilyServiceError).code).toBe(code);
    return error as FamilyServiceError;
  }
}

describe('Money admin service — rules, Vault actions, manual adjustments & reconciliation (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await disposeRuntimeAdminApp();
    await disposeTestAdminApp();
  });

  it('views and updates per-Kid money rules with validation, rev bumps, and member state guards', async () => {
    const { service } = createHarness();
    const { parent, parentSession, riley } = await seedFamily(service);

    const initialSettings = await service.getFamilySettings(parentSession);
    const initialRiley = initialSettings.activeMembers.find((m) => m.id === riley.id);
    expect(initialRiley).toMatchObject({
      vaultPct: 20,
      minCashoutCents: 0,
      allowNegative: false,
      spendableCents: 0,
      vaultCents: 0
    });
    const revBefore = initialSettings.family.rev;

    const updated = await service.updateKidMoneyRules(parentSession, riley.id, {
      vaultPct: 35,
      minCashoutCents: 500,
      allowNegative: true
    });
    expect(updated).toMatchObject({
      id: riley.id,
      vaultPct: 35,
      minCashoutCents: 500,
      allowNegative: true
    });

    const settingsAfter = await service.getFamilySettings(parentSession);
    expect(settingsAfter.family.rev).toBe(revBefore + 1);
    expect(settingsAfter.activeMembers.find((m) => m.id === riley.id)).toMatchObject({
      vaultPct: 35,
      minCashoutCents: 500,
      allowNegative: true
    });

    const walletAfter = await service.getKidWallet(parentSession, riley.id);
    expect(walletAfter.summary).toMatchObject({
      vaultPct: 35,
      minCashoutCents: 500,
      allowNegative: true
    });

    // Boundary values: 0% and 100%
    await service.updateKidMoneyRules(parentSession, riley.id, {
      vaultPct: 0,
      minCashoutCents: 0,
      allowNegative: false
    });
    await service.updateKidMoneyRules(parentSession, riley.id, {
      vaultPct: 100,
      minCashoutCents: 100_000,
      allowNegative: true
    });

    // Invalid rule values rejected with validation_error
    await expectServiceError(
      service.updateKidMoneyRules(parentSession, riley.id, {
        vaultPct: -1,
        minCashoutCents: 0,
        allowNegative: false
      }),
      'validation_error'
    );
    await expectServiceError(
      service.updateKidMoneyRules(parentSession, riley.id, {
        vaultPct: 101,
        minCashoutCents: 0,
        allowNegative: false
      }),
      'validation_error'
    );
    await expectServiceError(
      service.updateKidMoneyRules(parentSession, riley.id, {
        vaultPct: 20,
        minCashoutCents: -10,
        allowNegative: false
      }),
      'validation_error'
    );
    await expectServiceError(
      service.updateKidMoneyRules(parentSession, riley.id, {
        vaultPct: 20,
        minCashoutCents: 100_001,
        allowNegative: false
      }),
      'validation_error'
    );

    // Non-kid target (parent), unknown kid, archived kid
    await expectServiceError(
      service.updateKidMoneyRules(parentSession, parent.id, {
        vaultPct: 20,
        minCashoutCents: 0,
        allowNegative: false
      }),
      'conflict'
    );
    await expectServiceError(
      service.updateKidMoneyRules(parentSession, 'missing-kid', {
        vaultPct: 20,
        minCashoutCents: 0,
        allowNegative: false
      }),
      'not_found'
    );

    await service.archiveKid(parentSession, riley.id);
    await expectServiceError(
      service.updateKidMoneyRules(parentSession, riley.id, {
        vaultPct: 10,
        minCashoutCents: 0,
        allowNegative: false
      }),
      'conflict'
    );
  });

  it('releases part or all of Vault to spendable with paired idempotent Ledger entries and bounds enforcement', async () => {
    const { service } = createHarness();
    const { parent, parentSession, riley } = await seedFamily(service);
    await seedVaultBalance(riley.id, parent.id, 600);

    const revBefore = (await service.getRevision()).rev;

    // Exceeding Vault balance refused
    await expectServiceError(
      service.releaseVaultToSpendable(parentSession, riley.id, { amountCents: 601 }),
      'conflict'
    );
    expect((await service.getRevision()).rev).toBe(revBefore);

    // Non-positive amount refused
    await expectServiceError(
      service.releaseVaultToSpendable(parentSession, riley.id, { amountCents: 0 }),
      'validation_error'
    );

    // Partial release: $2.50 from $6.00 Vault -> $3.50 Vault, $2.50 spendable
    const partial = await service.releaseVaultToSpendable(parentSession, riley.id, {
      amountCents: 250,
      note: 'Summer camp spending money',
      operationId: 'rel-1'
    });
    expect(partial.member.vaultCents).toBe(350);
    expect(partial.member.spendableCents).toBe(250);
    expect(partial.vaultOutEntry).toMatchObject({
      id: 'vault_release_rel-1_out',
      kidId: riley.id,
      place: 'vault',
      amountCents: -250,
      kind: 'vault_release',
      refId: 'rel-1',
      note: 'Summer camp spending money',
      by: parent.id
    });
    expect(partial.spendableInEntry).toMatchObject({
      id: 'vault_release_rel-1_in',
      kidId: riley.id,
      place: 'spendable',
      amountCents: 250,
      kind: 'vault_release',
      refId: 'rel-1',
      note: 'Summer camp spending money',
      by: parent.id
    });
    expect((await service.getRevision()).rev).toBe(revBefore + 1);

    // Replaying same operationId is rejected by strict tx.create() idempotency
    await expectServiceError(
      service.releaseVaultToSpendable(parentSession, riley.id, {
        amountCents: 250,
        operationId: 'rel-1'
      }),
      'conflict'
    );

    // Full release of remaining $3.50 -> $0.00 Vault, $6.00 spendable
    const full = await service.releaseVaultToSpendable(parentSession, riley.id, {
      amountCents: 350,
      operationId: 'rel-2'
    });
    expect(full.member.vaultCents).toBe(0);
    expect(full.member.spendableCents).toBe(600);

    // Total Balance preserved and Ledger reconciles cleanly
    const wallet = await service.getKidWallet(parentSession, riley.id);
    expect(wallet.summary.balanceCents).toBe(600);
    expect(wallet.summary.spendableCents).toBe(600);
    expect(wallet.summary.vaultCents).toBe(0);
    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });

  it('pays out cash from Vault with single immutable Ledger entry and never exceeds Vault balance', async () => {
    const { service } = createHarness();
    const { parent, parentSession, riley } = await seedFamily(service);
    await seedVaultBalance(riley.id, parent.id, 500);

    const revBefore = (await service.getRevision()).rev;

    // Exceeding Vault balance refused
    await expectServiceError(
      service.payoutVault(parentSession, riley.id, { amountCents: 501 }),
      'conflict'
    );
    expect((await service.getRevision()).rev).toBe(revBefore);

    // Partial pay-out: $2.00
    const partial = await service.payoutVault(parentSession, riley.id, {
      amountCents: 200,
      note: 'Handed cash for LEGO set',
      operationId: 'pay-1'
    });
    expect(partial.member.vaultCents).toBe(300);
    expect(partial.member.spendableCents).toBe(0);
    expect(partial.ledgerEntry).toMatchObject({
      id: 'vault_payout_pay-1',
      kidId: riley.id,
      place: 'vault',
      amountCents: -200,
      kind: 'vault_payout',
      refId: 'pay-1',
      note: 'Handed cash for LEGO set',
      by: parent.id
    });
    expect((await service.getRevision()).rev).toBe(revBefore + 1);

    // Duplicate operationId rejected
    await expectServiceError(
      service.payoutVault(parentSession, riley.id, {
        amountCents: 200,
        operationId: 'pay-1'
      }),
      'conflict'
    );

    // Full pay-out of remaining $3.00
    const full = await service.payoutVault(parentSession, riley.id, {
      amountCents: 300,
      operationId: 'pay-2'
    });
    expect(full.member.vaultCents).toBe(0);
    expect(full.member.spendableCents).toBe(0);

    // Now Vault is empty -> any payout fails
    await expectServiceError(
      service.payoutVault(parentSession, riley.id, { amountCents: 1 }),
      'conflict'
    );

    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });

  it('records manual credit/debit adjustments with required note and enforces allowNegative off vs on with negative paydown', async () => {
    const { service } = createHarness('2026-06-15T18:00:00.000Z');
    const { parent, parentSession, riley, rileySession } = await seedFamily(service);

    // Missing or whitespace-only note rejected
    await expectServiceError(
      service.applyManualAdjustment(parentSession, riley.id, {
        direction: 'credit',
        amountCents: 100,
        note: ''
      }),
      'validation_error'
    );
    await expectServiceError(
      service.applyManualAdjustment(parentSession, riley.id, {
        direction: 'credit',
        amountCents: 100,
        note: '   \t  '
      }),
      'validation_error'
    );

    // Credit $3.00
    const credit = await service.applyManualAdjustment(parentSession, riley.id, {
      direction: 'credit',
      amountCents: 300,
      note: '  Grandma birthday bonus  ',
      operationId: 'adj-credit-1'
    });
    expect(credit.member.spendableCents).toBe(300);
    expect(credit.ledgerEntry).toMatchObject({
      id: 'adjustment_adj-credit-1',
      kidId: riley.id,
      place: 'spendable',
      amountCents: 300,
      kind: 'parent_adjustment',
      note: 'Grandma birthday bonus',
      by: parent.id
    });

    // Duplicate operationId rejected
    await expectServiceError(
      service.applyManualAdjustment(parentSession, riley.id, {
        direction: 'credit',
        amountCents: 300,
        note: 'Replay',
        operationId: 'adj-credit-1'
      }),
      'conflict'
    );

    // allowNegative is OFF by default: debit $3.01 is refused, rev and balance unchanged
    const revBeforeRefused = (await service.getRevision()).rev;
    await expectServiceError(
      service.applyManualAdjustment(parentSession, riley.id, {
        direction: 'debit',
        amountCents: 301,
        note: 'Too much'
      }),
      'conflict'
    );
    expect((await service.getRevision()).rev).toBe(revBeforeRefused);
    expect((await service.getKidWallet(parentSession, riley.id)).summary.spendableCents).toBe(300);

    // Debit $2.00 succeeds (leaves $1.00)
    const debitOk = await service.applyManualAdjustment(parentSession, riley.id, {
      direction: 'debit',
      amountCents: 200,
      note: 'Lost water bottle replacement'
    });
    expect(debitOk.member.spendableCents).toBe(100);
    expect(debitOk.ledgerEntry).toMatchObject({
      place: 'spendable',
      amountCents: -200,
      kind: 'parent_adjustment',
      note: 'Lost water bottle replacement',
      by: parent.id
    });

    // Debit exact $1.00 to $0.00 succeeds when allowNegative is OFF
    const debitToZero = await service.applyManualAdjustment(parentSession, riley.id, {
      direction: 'debit',
      amountCents: 100,
      note: 'Settled to zero'
    });
    expect(debitToZero.member.spendableCents).toBe(0);

    // Turn allowNegative ON
    await service.updateKidMoneyRules(parentSession, riley.id, {
      vaultPct: 20,
      minCashoutCents: 0,
      allowNegative: true
    });

    // Debit $3.50 takes spendable to -$3.50
    const negativeDebit = await service.applyManualAdjustment(parentSession, riley.id, {
      direction: 'debit',
      amountCents: 350,
      note: 'Replaced broken window pane'
    });
    expect(negativeDebit.member.spendableCents).toBe(-350);
    expect((await service.getKidWallet(parentSession, riley.id)).summary.spendableCents).toBe(-350);

    // Subsequent earnings pay down the negative balance first
    const chore = await service.createChore(parentSession, {
      name: 'Mow lawn',
      icon: 'sparkles',
      rewardCents: 200,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });
    const completion = await service.checkChore(rileySession, chore.id);
    const approved = await service.approveCompletion(parentSession, completion.id);
    // -$3.50 + $2.00 = -$1.50
    expect(approved.member.spendableCents).toBe(-150);

    // Another earning via approved Did-it request ($2.50) brings spendable positive: -$1.50 + $2.50 = +$1.00
    const req = await service.createRequest(rileySession, {
      kind: 'did',
      name: 'Washed the dog',
      icon: 'pet',
      amountCents: 250
    });
    const approvedReq = await service.approveDidRequest(parentSession, req.id);
    expect(approvedReq.member.spendableCents).toBe(100);

    const walletFinal = await service.getKidWallet(parentSession, riley.id);
    expect(walletFinal.summary.spendableCents).toBe(100);
    expect(walletFinal.summary.balanceCents).toBe(100);
    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });

  it('rejects Kid sessions, unauthenticated sessions, and locked Family boards on every money-admin command while allowing PIN-unlocked Family boards', async () => {
    const { service } = createHarness();
    const { parent, parentSession, riley, rileySession, unlockedKidSession } =
      await seedFamily(service);
    await seedVaultBalance(riley.id, parent.id, 400);

    // Create a Family board session (locked initially)
    const board = await service.markDeviceAsFamilyBoard(parentSession, { label: 'Fridge' });
    const lockedBoardSession = board.session;

    // Sign in parent again so we have a live parent session for checks
    const idToken = await issueEmulatorGoogleIdToken({
      email: 'mom@example.com',
      displayName: 'Alex'
    });
    const freshParentSignIn = await service.signInWithGoogle(idToken);
    const freshParentSession = freshParentSignIn.session;

    const revBefore = (await service.getRevision()).rev;

    const unauthorizedCases: Array<{
      label: string;
      session: SessionContext | null;
      expectedCode: FamilyServiceError['code'];
    }> = [
      { label: 'unauthenticated', session: null, expectedCode: 'unauthenticated' },
      { label: 'locked kid session', session: rileySession, expectedCode: 'forbidden' },
      { label: 'unlocked kid session', session: unlockedKidSession, expectedCode: 'forbidden' },
      { label: 'locked board session', session: lockedBoardSession, expectedCode: 'forbidden' }
    ];

    for (const testCase of unauthorizedCases) {
      await expectServiceError(
        service.updateKidMoneyRules(testCase.session, riley.id, {
          vaultPct: 0,
          minCashoutCents: 0,
          allowNegative: true
        }),
        testCase.expectedCode
      );
      await expectServiceError(
        service.releaseVaultToSpendable(testCase.session, riley.id, { amountCents: 100 }),
        testCase.expectedCode
      );
      await expectServiceError(
        service.payoutVault(testCase.session, riley.id, { amountCents: 100 }),
        testCase.expectedCode
      );
      await expectServiceError(
        service.applyManualAdjustment(testCase.session, riley.id, {
          direction: 'credit',
          amountCents: 100,
          note: 'Sneaky credit'
        }),
        testCase.expectedCode
      );
    }

    // Nothing mutated
    expect((await service.getRevision()).rev).toBe(revBefore);
    const rileyWallet = await service.getKidWallet(freshParentSession, riley.id);
    expect(rileyWallet.summary).toMatchObject({
      vaultPct: 20,
      minCashoutCents: 0,
      allowNegative: false,
      spendableCents: 0,
      vaultCents: 400
    });

    // Unlock Family board with parent PIN -> money-admin commands succeed
    const unlockedBoard = await service.switchProfile(lockedBoardSession, parent.id, '1234');
    const adjusted = await service.applyManualAdjustment(unlockedBoard, riley.id, {
      direction: 'credit',
      amountCents: 150,
      note: 'Board-approved credit'
    });
    expect(adjusted.member.spendableCents).toBe(150);
    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });
});
