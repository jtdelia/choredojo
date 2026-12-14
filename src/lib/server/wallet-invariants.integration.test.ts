import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import { reconcileFamilyLedgers as reconcileLedgersDomain } from '$lib/server/domain';
import {
  createFamilyService,
  FamilyServiceError,
  type FamilyService,
  type SessionContext
} from '$lib/server/family-service';
import { createFamilyStore, disposeRuntimeAdminApp, type FamilyStore } from '$lib/server/store';
import { createFakeClock, type FakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from '$lib/server/testing/emulators';

const FAST_TEST_PIN_PARAMS = { t: 1, m: 64, p: 1, dkLen: 32 };
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

interface SeededRng {
  next(): number;
  int(min: number, max: number): number;
  bool(probability?: number): boolean;
  pick<T>(items: readonly T[]): T;
}

function createSeededRng(seed: number): SeededRng {
  let state = seed >>> 0;
  function next(): number {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  return {
    next,
    int(min: number, max: number): number {
      return min + Math.floor(next() * (max - min + 1));
    },
    bool(probability = 0.5): boolean {
      return next() < probability;
    },
    pick<T>(items: readonly T[]): T {
      return items[Math.floor(next() * items.length)];
    }
  };
}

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

async function seedFamilyWithTwoKids(service: FamilyService) {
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

interface ShadowGoal {
  id: string;
  name: string;
  targetCents: number;
  balanceCents: number;
  archived: boolean;
}

interface ShadowCashout {
  id: string;
  amountCents: number;
  vaultShareCents: number;
}

interface ShadowKidWallet {
  kidId: string;
  session: SessionContext;
  spendableCents: number;
  vaultCents: number;
  vaultPct: number;
  minCashoutCents: number;
  allowNegative: boolean;
  goals: Map<string, ShadowGoal>;
  pendingCashouts: Map<string, ShadowCashout>;
}

function getShadowPendingTotal(shadow: ShadowKidWallet): number {
  let total = 0;
  for (const cashout of shadow.pendingCashouts.values()) {
    total += cashout.amountCents;
  }
  return total;
}

function getShadowAvailable(shadow: ShadowKidWallet): number {
  return shadow.spendableCents - getShadowPendingTotal(shadow);
}

function getShadowGoalsTotal(shadow: ShadowKidWallet): number {
  let total = 0;
  for (const goal of shadow.goals.values()) {
    total += goal.balanceCents;
  }
  return total;
}

function getActiveShadowGoals(shadow: ShadowKidWallet): ShadowGoal[] {
  return [...shadow.goals.values()].filter((goal) => !goal.archived);
}

async function assertWalletInvariants(options: {
  service: FamilyService;
  store: FamilyStore;
  shadow: ShadowKidWallet;
  enforceNonNegativeSpendable: boolean;
  stepContext: string;
}): Promise<void> {
  const { service, store, shadow, enforceNonNegativeSpendable, stepContext } = options;

  // 1. Full-family Ledger reconciliation must report zero discrepancies
  const reconciliation = await service.reconcileFamilyLedgers();
  expect(reconciliation.discrepancies, `reconcileFamilyLedgers mismatch at ${stepContext}`).toEqual(
    []
  );
  expect(reconciliation.ok, `reconcileFamilyLedgers failed at ${stepContext}`).toBe(true);

  // 2. Wallet view model must match independent shadow state and all money invariants
  const wallet = await service.getKidWallet(shadow.session);
  const expectedPending = getShadowPendingTotal(shadow);
  const expectedAvailable = shadow.spendableCents - expectedPending;
  const expectedGoalsTotal = getShadowGoalsTotal(shadow);
  const expectedBalance = shadow.spendableCents + expectedGoalsTotal + shadow.vaultCents;

  expect(wallet.summary.spendableCents, `spendableCents at ${stepContext}`).toBe(
    shadow.spendableCents
  );
  expect(wallet.summary.vaultCents, `vaultCents at ${stepContext}`).toBe(shadow.vaultCents);
  expect(wallet.summary.goalsCents, `goalsCents at ${stepContext}`).toBe(expectedGoalsTotal);
  expect(wallet.summary.pendingCashoutsCents, `pendingCashoutsCents at ${stepContext}`).toBe(
    expectedPending
  );
  expect(wallet.summary.availableCents, `availableCents at ${stepContext}`).toBe(expectedAvailable);
  expect(wallet.summary.balanceCents, `balanceCents at ${stepContext}`).toBe(expectedBalance);
  expect(wallet.summary.vaultPct, `vaultPct at ${stepContext}`).toBe(shadow.vaultPct);
  expect(wallet.summary.minCashoutCents, `minCashoutCents at ${stepContext}`).toBe(
    shadow.minCashoutCents
  );
  expect(wallet.summary.allowNegative, `allowNegative at ${stepContext}`).toBe(
    shadow.allowNegative
  );

  // 3. Non-negative invariants
  expect(wallet.summary.vaultCents, `vaultCents >= 0 at ${stepContext}`).toBeGreaterThanOrEqual(0);
  if (enforceNonNegativeSpendable) {
    expect(
      wallet.summary.spendableCents,
      `spendableCents >= 0 (allowNegative=false) at ${stepContext}`
    ).toBeGreaterThanOrEqual(0);
  }

  // 4. Every Goal (active + archived) has balanceCents >= 0 and matches shadow
  const allGoals = await store.listGoals({ kidId: shadow.kidId, includeArchived: true });
  expect(allGoals.length, `total goals count at ${stepContext}`).toBe(shadow.goals.size);
  for (const goal of allGoals) {
    expect(goal.balanceCents, `goal ${goal.id} >= 0 at ${stepContext}`).toBeGreaterThanOrEqual(0);
    const expectedGoal = shadow.goals.get(goal.id);
    expect(expectedGoal, `tracked shadow goal ${goal.id} at ${stepContext}`).toBeDefined();
    expect(goal.balanceCents, `goal ${goal.id} balance at ${stepContext}`).toBe(
      expectedGoal!.balanceCents
    );
    expect(goal.targetCents, `goal ${goal.id} target at ${stepContext}`).toBe(
      expectedGoal!.targetCents
    );
    expect(goal.archivedAt !== undefined, `goal ${goal.id} archived at ${stepContext}`).toBe(
      expectedGoal!.archived
    );
  }

  // 5. Independent Ledger sum check directly over wallet.ledger entries
  let ledgerSpendableSum = 0;
  let ledgerVaultSum = 0;
  const ledgerGoalSums = new Map<string, number>();
  for (const entry of wallet.ledger) {
    if (entry.place === 'spendable') {
      ledgerSpendableSum += entry.amountCents;
    } else if (entry.place === 'vault') {
      ledgerVaultSum += entry.amountCents;
    } else {
      expect(entry.goalId, `goal ledger entry ${entry.id} has goalId`).toBeTruthy();
      ledgerGoalSums.set(
        entry.goalId!,
        (ledgerGoalSums.get(entry.goalId!) ?? 0) + entry.amountCents
      );
    }
  }
  expect(ledgerSpendableSum, `ledger spendable sum at ${stepContext}`).toBe(
    wallet.summary.spendableCents
  );
  expect(ledgerVaultSum, `ledger vault sum at ${stepContext}`).toBe(wallet.summary.vaultCents);
  let totalLedgerGoals = 0;
  for (const goal of allGoals) {
    const goalSum = ledgerGoalSums.get(goal.id) ?? 0;
    expect(goalSum, `ledger sum for goal ${goal.id} at ${stepContext}`).toBe(goal.balanceCents);
    totalLedgerGoals += goalSum;
  }
  expect(totalLedgerGoals, `ledger goals sum at ${stepContext}`).toBe(wallet.summary.goalsCents);
  expect(
    ledgerSpendableSum + ledgerVaultSum + totalLedgerGoals,
    `ledger total balance at ${stepContext}`
  ).toBe(wallet.summary.balanceCents);
}

type CommandKind =
  | 'chore_reward'
  | 'request_reward'
  | 'create_goal'
  | 'kid_update_goal'
  | 'parent_update_goal_target'
  | 'deposit_goal'
  | 'move_goal_to_goal'
  | 'move_goal_to_vault'
  | 'payout_goal'
  | 'archive_goal'
  | 'request_cashout'
  | 'approve_cashout'
  | 'deny_cashout'
  | 'release_vault'
  | 'payout_vault'
  | 'manual_credit'
  | 'manual_debit'
  | 'update_rules';

interface RandomizedRunStats {
  counts: Record<CommandKind, number>;
  sawNegativeSpendable: boolean;
  blockedNegativeDebits: number;
  blockedCashoutsOverAvailable: number;
  blockedGoalDepositsWhenUnavailable: number;
}

async function runRandomizedMoneySequence(options: {
  seed: number;
  steps: number;
  allowNegativeMode: 'always_false' | 'always_true' | 'toggle';
}): Promise<RandomizedRunStats> {
  const { seed, steps, allowNegativeMode } = options;
  const rng = createSeededRng(seed);
  const { clock, store, service } = createHarness('2026-06-01T16:00:00.000Z');
  const { parentSession, riley, rileySession } = await seedFamilyWithTwoKids(service);

  const initialAllowNegative = allowNegativeMode === 'always_true';
  await service.updateKidMoneyRules(parentSession, riley.id, {
    vaultPct: 20,
    minCashoutCents: 100,
    allowNegative: initialAllowNegative
  });

  // Seed 2 daily chores so chore rewards can be earned repeatedly as days advance
  const choreA = await service.createChore(parentSession, {
    name: 'Sweep dojo',
    icon: 'broom',
    rewardCents: 250,
    mode: 'each',
    kidIds: [riley.id],
    repeat: 'daily'
  });
  const choreB = await service.createChore(parentSession, {
    name: 'Wash dishes',
    icon: 'dishes',
    rewardCents: 175,
    mode: 'each',
    kidIds: [riley.id],
    repeat: 'daily'
  });
  const chores = [choreA, choreB];
  let choreCursor = 0;

  const shadow: ShadowKidWallet = {
    kidId: riley.id,
    session: rileySession,
    spendableCents: 0,
    vaultCents: 0,
    vaultPct: 20,
    minCashoutCents: 100,
    allowNegative: initialAllowNegative,
    goals: new Map(),
    pendingCashouts: new Map()
  };

  const executedCounts: Record<CommandKind, number> = {
    chore_reward: 0,
    request_reward: 0,
    create_goal: 0,
    kid_update_goal: 0,
    parent_update_goal_target: 0,
    deposit_goal: 0,
    move_goal_to_goal: 0,
    move_goal_to_vault: 0,
    payout_goal: 0,
    archive_goal: 0,
    request_cashout: 0,
    approve_cashout: 0,
    deny_cashout: 0,
    release_vault: 0,
    payout_vault: 0,
    manual_credit: 0,
    manual_debit: 0,
    update_rules: 0
  };

  let sawNegativeSpendable = false;
  let blockedNegativeDebits = 0;
  let blockedCashoutsOverAvailable = 0;
  let blockedGoalDepositsWhenUnavailable = 0;

  let goalSeq = 0;
  let stepSeq = 0;

  for (let step = 0; step < steps; step++) {
    stepSeq += 1;
    clock.advanceMs(60_000);

    const activeGoals = getActiveShadowGoals(shadow);
    const fundedActiveGoals = activeGoals.filter((goal) => goal.balanceCents > 0);
    const pendingCashouts = [...shadow.pendingCashouts.values()];
    const available = getShadowAvailable(shadow);

    // Weighted choice of commands tailored to exercise every command type and boundary condition
    const candidates: CommandKind[] = [
      'chore_reward',
      'request_reward',
      'manual_credit',
      'manual_debit',
      'manual_debit',
      'request_cashout',
      'request_cashout',
      'update_rules'
    ];
    if (activeGoals.length < 4) {
      candidates.push('create_goal', 'create_goal');
    }
    if (activeGoals.length > 0) {
      candidates.push(
        'deposit_goal',
        'deposit_goal',
        'kid_update_goal',
        'parent_update_goal_target'
      );
      if (activeGoals.length >= 2) {
        candidates.push('archive_goal');
      }
    }
    if (fundedActiveGoals.length > 0) {
      candidates.push('move_goal_to_vault', 'payout_goal');
      if (activeGoals.length >= 2) {
        candidates.push('move_goal_to_goal');
      }
    }
    if (pendingCashouts.length > 0) {
      candidates.push('approve_cashout', 'approve_cashout', 'deny_cashout');
    }
    if (shadow.vaultCents > 0 || rng.bool(0.15)) {
      candidates.push('release_vault', 'payout_vault');
    }

    // Seed initial earnings & goals early in the run so subsequent steps exercise rich state
    let command: CommandKind;
    if (step === 0) {
      command = 'chore_reward';
    } else if (step === 1) {
      command = 'create_goal';
    } else if (step === 2) {
      command = 'request_reward';
    } else if (step === 3 && activeGoals.length < 2) {
      command = 'create_goal';
    } else {
      command = rng.pick(candidates);
    }

    const stepContext = `seed=${seed} step=${step} command=${command}`;

    switch (command) {
      case 'chore_reward': {
        const chore = chores[choreCursor % chores.length];
        choreCursor += 1;
        // Advance to next local day whenever we wrap around our 2 daily chores
        if (choreCursor > chores.length && choreCursor % chores.length === 1) {
          clock.advanceMs(ONE_DAY_MS);
        }
        const completion = await service.checkChore(rileySession, chore.id);
        await service.approveCompletion(parentSession, completion.id);
        shadow.spendableCents += chore.rewardCents;
        executedCounts.chore_reward += 1;
        break;
      }

      case 'request_reward': {
        const amountCents = rng.int(50, 600);
        const request = await service.createRequest(rileySession, {
          kind: 'did',
          name: `Extra task ${stepSeq}`,
          icon: 'sparkles',
          amountCents
        });
        await service.approveDidRequest(parentSession, request.id, amountCents);
        shadow.spendableCents += amountCents;
        executedCounts.request_reward += 1;
        break;
      }

      case 'create_goal': {
        goalSeq += 1;
        const targetCents = rng.pick([200, 350, 500, 800, 1200]);
        const created = await service.createKidGoal(rileySession, {
          name: `Goal ${goalSeq}`,
          targetCents
        });
        shadow.goals.set(created.id, {
          id: created.id,
          name: created.name,
          targetCents: created.targetCents,
          balanceCents: 0,
          archived: false
        });
        executedCounts.create_goal += 1;
        break;
      }

      case 'kid_update_goal': {
        const goal = rng.pick(activeGoals);
        const tryBelowBalance = goal.balanceCents > 1 && rng.bool(0.35);
        const nextTarget = tryBelowBalance
          ? rng.int(1, goal.balanceCents - 1)
          : Math.max(goal.balanceCents, rng.pick([300, 600, 1000, 1500]));
        const nextName = `${goal.name.split('#')[0]}#${stepSeq}`;

        if (nextTarget < goal.balanceCents) {
          await expect(
            service.updateKidGoal(rileySession, {
              goalId: goal.id,
              name: nextName,
              targetCents: nextTarget
            }),
            `kid lowering target below balance must reject at ${stepContext}`
          ).rejects.toSatisfy(
            (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
          );
        } else {
          const updated = await service.updateKidGoal(rileySession, {
            goalId: goal.id,
            name: nextName,
            targetCents: nextTarget
          });
          goal.name = updated.name;
          goal.targetCents = updated.targetCents;
        }
        executedCounts.kid_update_goal += 1;
        break;
      }

      case 'parent_update_goal_target': {
        const goal = rng.pick(activeGoals);
        const nextTarget =
          goal.balanceCents > 50 && rng.bool(0.4)
            ? rng.int(25, goal.balanceCents - 1)
            : rng.pick([250, 500, 900, 1400]);
        const updated = await service.parentUpdateGoalTarget(parentSession, {
          goalId: goal.id,
          targetCents: nextTarget
        });
        goal.targetCents = updated.targetCents;
        executedCounts.parent_update_goal_target += 1;
        break;
      }

      case 'deposit_goal': {
        const goal = rng.pick(activeGoals);
        const remaining = Math.max(0, goal.targetCents - goal.balanceCents);
        const tryExceedAvailable = rng.bool(0.4);
        const requestedCents = tryExceedAvailable
          ? Math.max(1, available) + rng.int(50, 400)
          : rng.int(25, Math.max(25, Math.min(400, Math.max(25, available))));

        if (remaining <= 0) {
          await expect(
            service.depositToKidGoal(rileySession, {
              goalId: goal.id,
              amountCents: requestedCents
            }),
            `deposit to reached goal must reject at ${stepContext}`
          ).rejects.toSatisfy(
            (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
          );
        } else if (available <= 0) {
          // Even when allowNegative is true, Goal deposits must NEVER proceed when Available <= 0
          await expect(
            service.depositToKidGoal(rileySession, {
              goalId: goal.id,
              amountCents: requestedCents
            }),
            `deposit with Available <= 0 must reject at ${stepContext}`
          ).rejects.toSatisfy(
            (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
          );
          blockedGoalDepositsWhenUnavailable += 1;
        } else {
          const result = await service.depositToKidGoal(rileySession, {
            goalId: goal.id,
            amountCents: requestedCents
          });
          const expectedDeposit = Math.min(requestedCents, available, remaining);
          expect(result.depositedCents, `capped deposit at ${stepContext}`).toBe(expectedDeposit);
          expect(result.depositedCents).toBeLessThanOrEqual(available);
          expect(result.availableAfterCents).toBeGreaterThanOrEqual(0);
          shadow.spendableCents -= expectedDeposit;
          goal.balanceCents += expectedDeposit;
        }
        executedCounts.deposit_goal += 1;
        break;
      }

      case 'move_goal_to_goal': {
        const source = rng.pick(fundedActiveGoals);
        const otherTargets = activeGoals.filter((g) => g.id !== source.id);
        const target = rng.pick(otherTargets);
        const tryOverdraw = rng.bool(0.3);
        const amountCents = tryOverdraw
          ? source.balanceCents + rng.int(1, 200)
          : rng.int(1, source.balanceCents);

        if (amountCents > source.balanceCents) {
          await expect(
            service.moveGoalMoneyToGoal(parentSession, {
              sourceGoalId: source.id,
              targetGoalId: target.id,
              amountCents
            }),
            `overdrawing source goal must reject at ${stepContext}`
          ).rejects.toSatisfy(
            (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
          );
        } else {
          await service.moveGoalMoneyToGoal(parentSession, {
            sourceGoalId: source.id,
            targetGoalId: target.id,
            amountCents
          });
          source.balanceCents -= amountCents;
          target.balanceCents += amountCents;
        }
        executedCounts.move_goal_to_goal += 1;
        break;
      }

      case 'move_goal_to_vault': {
        const source = rng.pick(fundedActiveGoals);
        const tryOverdraw = rng.bool(0.3);
        const amountCents = tryOverdraw
          ? source.balanceCents + rng.int(1, 200)
          : rng.int(1, source.balanceCents);

        if (amountCents > source.balanceCents) {
          await expect(
            service.moveGoalMoneyToVault(parentSession, {
              goalId: source.id,
              amountCents
            }),
            `overdrawing goal to vault must reject at ${stepContext}`
          ).rejects.toSatisfy(
            (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
          );
        } else {
          await service.moveGoalMoneyToVault(parentSession, {
            goalId: source.id,
            amountCents
          });
          source.balanceCents -= amountCents;
          shadow.vaultCents += amountCents;
        }
        executedCounts.move_goal_to_vault += 1;
        break;
      }

      case 'payout_goal': {
        const goal = rng.bool(0.8) ? rng.pick(fundedActiveGoals) : rng.pick(activeGoals);
        const archiveAfter = rng.bool(0.45);
        if (goal.balanceCents <= 0) {
          await expect(
            service.payoutGoal(parentSession, { goalId: goal.id, archiveAfter }),
            `payout empty goal must reject at ${stepContext}`
          ).rejects.toSatisfy(
            (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
          );
        } else {
          const result = await service.payoutGoal(parentSession, { goalId: goal.id, archiveAfter });
          expect(result.paidOutCents).toBe(goal.balanceCents);
          goal.balanceCents = 0;
          if (archiveAfter) {
            goal.archived = true;
          }
        }
        executedCounts.payout_goal += 1;
        break;
      }

      case 'archive_goal': {
        const goal = rng.pick(activeGoals);
        await service.archiveGoal(parentSession, goal.id);
        goal.archived = true;
        // Verify archived goal rejects any subsequent deposit
        await expect(
          service.depositToKidGoal(rileySession, { goalId: goal.id, amountCents: 10 }),
          `deposit into archived goal must reject at ${stepContext}`
        ).rejects.toSatisfy(
          (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
        );
        executedCounts.archive_goal += 1;
        break;
      }

      case 'request_cashout': {
        const minAllowed = Math.max(1, shadow.minCashoutCents);
        const tryInvalid = rng.bool(0.35);

        let amountCents: number;
        if (tryInvalid || available < minAllowed) {
          if (shadow.minCashoutCents > 1 && rng.bool(0.4)) {
            // Below minimum cash-out
            amountCents = rng.int(1, shadow.minCashoutCents - 1);
          } else {
            // Exceeds Available (must fail even when allowNegative is true!)
            amountCents = Math.max(minAllowed, Math.max(0, available) + rng.int(1, 200));
          }
        } else {
          amountCents = rng.int(minAllowed, available);
        }

        const shouldReject =
          amountCents < shadow.minCashoutCents || amountCents > available || available <= 0;
        if (shouldReject) {
          await expect(
            service.requestCashout(rileySession, amountCents),
            `invalid cash-out (${amountCents}c, available=${available}c, min=${shadow.minCashoutCents}c) must reject at ${stepContext}`
          ).rejects.toSatisfy(
            (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
          );
          if (amountCents > available || available <= 0) {
            blockedCashoutsOverAvailable += 1;
          }
        } else {
          const created = await service.requestCashout(rileySession, amountCents);
          const expectedVaultShare = Math.floor((amountCents * shadow.vaultPct) / 100);
          expect(created.vaultShareCents, `vault share floor rounding at ${stepContext}`).toBe(
            expectedVaultShare
          );
          shadow.pendingCashouts.set(created.id, {
            id: created.id,
            amountCents: created.amountCents,
            vaultShareCents: created.vaultShareCents
          });
        }
        executedCounts.request_cashout += 1;
        break;
      }

      case 'approve_cashout': {
        const cashout = rng.pick(pendingCashouts);
        if (shadow.spendableCents < cashout.amountCents) {
          // Can happen if a manual debit reduced spendable below an earlier pending cash-out
          await expect(
            service.approveCashout(parentSession, cashout.id),
            `approving cashout above spendable must reject at ${stepContext}`
          ).rejects.toSatisfy(
            (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
          );
        } else {
          const approved = await service.approveCashout(parentSession, cashout.id);
          expect(approved.kidCashCents).toBe(cashout.amountCents - cashout.vaultShareCents);
          shadow.pendingCashouts.delete(cashout.id);
          shadow.spendableCents -= cashout.amountCents;
          shadow.vaultCents += cashout.vaultShareCents;
        }
        executedCounts.approve_cashout += 1;
        break;
      }

      case 'deny_cashout': {
        const cashout = rng.pick(pendingCashouts);
        await service.denyCashout(parentSession, cashout.id);
        shadow.pendingCashouts.delete(cashout.id);
        executedCounts.deny_cashout += 1;
        break;
      }

      case 'release_vault': {
        const tryOverdraw = shadow.vaultCents === 0 || rng.bool(0.35);
        const amountCents = tryOverdraw
          ? shadow.vaultCents + rng.int(1, 200)
          : rng.int(1, shadow.vaultCents);

        if (amountCents > shadow.vaultCents) {
          await expect(
            service.releaseVaultToSpendable(parentSession, riley.id, {
              amountCents,
              note: `Release attempt ${stepSeq}`
            }),
            `overdrawing vault release must reject at ${stepContext}`
          ).rejects.toSatisfy(
            (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
          );
        } else {
          await service.releaseVaultToSpendable(parentSession, riley.id, {
            amountCents,
            note: `Release ${stepSeq}`
          });
          shadow.vaultCents -= amountCents;
          shadow.spendableCents += amountCents;
        }
        executedCounts.release_vault += 1;
        break;
      }

      case 'payout_vault': {
        const tryOverdraw = shadow.vaultCents === 0 || rng.bool(0.35);
        const amountCents = tryOverdraw
          ? shadow.vaultCents + rng.int(1, 200)
          : rng.int(1, shadow.vaultCents);

        if (amountCents > shadow.vaultCents) {
          await expect(
            service.payoutVault(parentSession, riley.id, {
              amountCents,
              note: `Vault payout attempt ${stepSeq}`
            }),
            `overdrawing vault payout must reject at ${stepContext}`
          ).rejects.toSatisfy(
            (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
          );
        } else {
          await service.payoutVault(parentSession, riley.id, {
            amountCents,
            note: `Vault payout ${stepSeq}`
          });
          shadow.vaultCents -= amountCents;
        }
        executedCounts.payout_vault += 1;
        break;
      }

      case 'manual_credit': {
        const amountCents = rng.int(25, 450);
        await service.applyManualAdjustment(parentSession, riley.id, {
          direction: 'credit',
          amountCents,
          note: `Bonus ${stepSeq}`
        });
        shadow.spendableCents += amountCents;
        executedCounts.manual_credit += 1;
        break;
      }

      case 'manual_debit': {
        const tryBelowZero = rng.bool(0.5);
        const amountCents = tryBelowZero
          ? Math.max(0, shadow.spendableCents) + rng.int(25, 300)
          : rng.int(10, Math.max(10, Math.min(250, Math.max(10, shadow.spendableCents))));

        const nextSpendable = shadow.spendableCents - amountCents;
        if (!shadow.allowNegative && nextSpendable < 0) {
          await expect(
            service.applyManualAdjustment(parentSession, riley.id, {
              direction: 'debit',
              amountCents,
              note: `Blocked debit ${stepSeq}`
            }),
            `debit below zero with allowNegative=false must reject at ${stepContext}`
          ).rejects.toSatisfy(
            (err: unknown) => err instanceof FamilyServiceError && err.code === 'conflict'
          );
          blockedNegativeDebits += 1;
        } else {
          await service.applyManualAdjustment(parentSession, riley.id, {
            direction: 'debit',
            amountCents,
            note: `Correction ${stepSeq}`
          });
          shadow.spendableCents = nextSpendable;
          if (nextSpendable < 0) {
            sawNegativeSpendable = true;
          }
        }
        executedCounts.manual_debit += 1;
        break;
      }

      case 'update_rules': {
        const nextVaultPct = rng.pick([0, 10, 20, 33, 50, 100]);
        const nextMinCashout = rng.pick([0, 50, 100, 250]);
        const nextAllowNegative =
          allowNegativeMode === 'always_false'
            ? false
            : allowNegativeMode === 'always_true'
              ? true
              : rng.bool(0.5);

        await service.updateKidMoneyRules(parentSession, riley.id, {
          vaultPct: nextVaultPct,
          minCashoutCents: nextMinCashout,
          allowNegative: nextAllowNegative
        });
        shadow.vaultPct = nextVaultPct;
        shadow.minCashoutCents = nextMinCashout;
        shadow.allowNegative = nextAllowNegative;
        executedCounts.update_rules += 1;
        break;
      }

      default: {
        const exhaustive: never = command;
        throw new Error(`Unhandled command kind: ${String(exhaustive)}`);
      }
    }

    // Assert every invariant after EVERY single command
    await assertWalletInvariants({
      service,
      store,
      shadow,
      enforceNonNegativeSpendable: allowNegativeMode === 'always_false',
      stepContext
    });
  }

  return {
    counts: executedCounts,
    sawNegativeSpendable,
    blockedNegativeDebits,
    blockedCashoutsOverAvailable,
    blockedGoalDepositsWhenUnavailable
  };
}

describe('Phase 3 Wallet ledger invariants & reference reconciliation (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('reproduces the Spec reference wallet state ($9.25 Balance, $4.00 Goals, $1.00 Vault, $4.00 pending Cash-out, $0.25 Available) through real FamilyService commands and reconciles with zero discrepancy', async () => {
    const { clock, store, service } = createHarness('2026-06-15T18:00:00.000Z');
    const { parentSession, riley, rileySession } = await seedFamilyWithTwoKids(service);

    // Confirm Riley starts at $0.00 with 20% Vault share
    const initialWallet = await service.getKidWallet(rileySession);
    expect(initialWallet.summary).toMatchObject({
      balanceCents: 0,
      spendableCents: 0,
      goalsCents: 0,
      vaultCents: 0,
      pendingCashoutsCents: 0,
      availableCents: 0,
      vaultPct: 20
    });

    // 1. Earn $13.25 total spendable through real Chore rewards and an approved Kid Request
    const bigChore = await service.createChore(parentSession, {
      name: 'Mow lawn',
      icon: 'broom',
      rewardCents: 500,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });
    const detailChore = await service.createChore(parentSession, {
      name: 'Organize garage',
      icon: 'sparkles',
      rewardCents: 325,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });

    const c1 = await service.checkChore(rileySession, bigChore.id);
    await service.approveCompletion(parentSession, c1.id);

    clock.advanceMs(60_000);
    const c2 = await service.checkChore(rileySession, detailChore.id);
    await service.approveCompletion(parentSession, c2.id);

    clock.advanceMs(60_000);
    const req = await service.createRequest(rileySession, {
      kind: 'did',
      name: 'Washed family car',
      icon: 'sparkles',
      amountCents: 500
    });
    await service.approveDidRequest(parentSession, req.id, 500);

    // 2. Create a Goal and deposit $4.00 -> spendable=$9.25, goals=$4.00
    clock.advanceMs(60_000);
    const bikeGoal = await service.createKidGoal(rileySession, {
      name: 'New Bike',
      targetCents: 1000
    });
    await service.depositToKidGoal(rileySession, {
      goalId: bikeGoal.id,
      amountCents: 400
    });

    // 3. Request & approve a $5.00 Cash-out at 20% Vault ($4.00 cash, $1.00 Vault) -> spendable=$4.25, vault=$1.00, Balance=$9.25
    clock.advanceMs(60_000);
    const approvedCashout = await service.requestCashout(rileySession, 500);
    expect(approvedCashout.vaultShareCents).toBe(100);
    clock.advanceMs(60_000);
    await service.approveCashout(parentSession, approvedCashout.id);

    // 4. Request a $4.00 Cash-out and leave it pending -> pending=$4.00, Available=$0.25
    clock.advanceMs(60_000);
    const pendingCashout = await service.requestCashout(rileySession, 400);
    expect(pendingCashout).toMatchObject({
      kidId: riley.id,
      amountCents: 400,
      vaultShareCents: 80,
      status: 'pending'
    });

    // 5. Verify Available ceiling is strictly enforced at $0.25 ($0.26 Cash-out must fail)
    await expect(service.requestCashout(rileySession, 26)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'validation_error'
    );

    // 6. Verify exact Spec reference wallet view model
    const wallet = await service.getKidWallet(rileySession);
    expect(wallet.summary).toMatchObject({
      balanceCents: 925, // $9.25 Balance
      spendableCents: 425, // $4.25 spendable
      goalsCents: 400, // $4.00 in Goals
      vaultCents: 100, // $1.00 in Vault
      pendingCashoutsCents: 400, // $4.00 pending Cash-out
      availableCents: 25 // $0.25 Available
    });
    expect(wallet.goals).toEqual([
      {
        id: bikeGoal.id,
        name: 'New Bike',
        targetCents: 1000,
        balanceCents: 400,
        remainingCents: 600,
        progressPct: 40,
        reached: false
      }
    ]);
    expect(wallet.pendingCashouts).toEqual([
      {
        id: pendingCashout.id,
        amountCents: 400,
        vaultShareCents: 80,
        kidCashCents: 320,
        createdAt: pendingCashout.createdAt
      }
    ]);

    // 7. Verify both full-family reconciliation and Kid-scoped Ledger reconciliation report zero discrepancies
    const familyReconciliation = await service.reconcileFamilyLedgers();
    expect(familyReconciliation.ok).toBe(true);
    expect(familyReconciliation.discrepancies).toEqual([]);

    const [rileyMember, rileyGoals, rileyEntries] = await Promise.all([
      store.getMember(riley.id),
      store.listGoals({ kidId: riley.id, includeArchived: true }),
      store.listLedgerEntries({ kidId: riley.id })
    ]);
    expect(rileyMember).not.toBeNull();
    const kidReconciliation = reconcileLedgersDomain({
      entries: rileyEntries,
      members: [rileyMember!],
      goals: rileyGoals
    });
    expect(kidReconciliation.ok).toBe(true);
    expect(kidReconciliation.discrepancies).toEqual([]);
    expect(kidReconciliation.checkedEntries).toBe(7); // 2 chores + 1 request + 2 goal deposit + 2 cashout

    // 8. Independent sum of wallet.ledger entries confirms every bucket matches to the cent
    const spendableLedgerSum = wallet.ledger
      .filter((e) => e.place === 'spendable')
      .reduce((sum, e) => sum + e.amountCents, 0);
    const goalLedgerSum = wallet.ledger
      .filter((e) => e.place === 'goal')
      .reduce((sum, e) => sum + e.amountCents, 0);
    const vaultLedgerSum = wallet.ledger
      .filter((e) => e.place === 'vault')
      .reduce((sum, e) => sum + e.amountCents, 0);

    expect(spendableLedgerSum).toBe(425);
    expect(goalLedgerSum).toBe(400);
    expect(vaultLedgerSum).toBe(100);
    expect(spendableLedgerSum + goalLedgerSum + vaultLedgerSum).toBe(925);
  });

  it('randomized property test (allowNegative = false): preserves Ledger reconciliation, Available ceiling, and non-negative balances across multi-seed command sequences', async () => {
    const seeds = [101, 2026, 4099];
    const aggregateCounts = {} as Record<CommandKind, number>;
    let totalBlockedNegativeDebits = 0;
    let totalBlockedCashouts = 0;

    for (const seed of seeds) {
      await clearEmulators();
      const stats = await runRandomizedMoneySequence({
        seed,
        steps: 60,
        allowNegativeMode: 'always_false'
      });

      expect(stats.sawNegativeSpendable).toBe(false);
      totalBlockedNegativeDebits += stats.blockedNegativeDebits;
      totalBlockedCashouts += stats.blockedCashoutsOverAvailable;

      for (const [kind, count] of Object.entries(stats.counts) as Array<[CommandKind, number]>) {
        aggregateCounts[kind] = (aggregateCounts[kind] ?? 0) + count;
      }
    }

    // Confirm every single money command type was exercised across the multi-seed run
    for (const [kind, count] of Object.entries(aggregateCounts)) {
      expect(count, `expected command "${kind}" to execute across seeds`).toBeGreaterThan(0);
    }
    expect(totalBlockedNegativeDebits).toBeGreaterThan(0);
    expect(totalBlockedCashouts).toBeGreaterThan(0);
  }, 60_000);

  it('randomized property test (allowNegative = true and toggling): allows negative spendable via debits while still forbidding Cash-outs/Goal deposits above Available and preserving Ledger reconciliation', async () => {
    const runs: Array<{ seed: number; mode: 'always_true' | 'toggle' }> = [
      { seed: 303, mode: 'always_true' },
      { seed: 777, mode: 'always_true' },
      { seed: 9001, mode: 'toggle' }
    ];
    const aggregateCounts = {} as Record<CommandKind, number>;
    let sawAnyNegativeSpendable = false;
    let totalBlockedCashouts = 0;
    let totalBlockedGoalDeposits = 0;

    for (const run of runs) {
      await clearEmulators();
      const stats = await runRandomizedMoneySequence({
        seed: run.seed,
        steps: 60,
        allowNegativeMode: run.mode
      });

      sawAnyNegativeSpendable = sawAnyNegativeSpendable || stats.sawNegativeSpendable;
      totalBlockedCashouts += stats.blockedCashoutsOverAvailable;
      totalBlockedGoalDeposits += stats.blockedGoalDepositsWhenUnavailable;

      for (const [kind, count] of Object.entries(stats.counts) as Array<[CommandKind, number]>) {
        aggregateCounts[kind] = (aggregateCounts[kind] ?? 0) + count;
      }
    }

    // Confirm negative spendable was reached AND Available ceilings were still enforced
    expect(sawAnyNegativeSpendable).toBe(true);
    expect(totalBlockedCashouts).toBeGreaterThan(0);
    expect(totalBlockedGoalDeposits).toBeGreaterThan(0);

    for (const [kind, count] of Object.entries(aggregateCounts)) {
      expect(count, `expected command "${kind}" to execute across seeds`).toBeGreaterThan(0);
    }
  }, 60_000);
});
