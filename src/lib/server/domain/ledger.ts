import { parseLocalDay, type LocalDay } from './local-day';
import { assertCents } from './money';
import type { MemberRole } from './session-rules';

export type LedgerPlace = 'spendable' | 'vault' | 'goal';

export type CashoutStatus = 'pending' | 'approved' | 'denied' | 'cancelled';

export type LedgerEntryKind =
  | 'chore_reward'
  | 'request_reward'
  | 'allowance'
  | 'cashout'
  | 'vault_deposit'
  | 'vault_release'
  | 'vault_payout'
  | 'goal_deposit'
  | 'goal_transfer_in'
  | 'goal_transfer_out'
  | 'goal_payout'
  | 'penalty'
  | 'parent_adjustment';

export interface LedgerEntryLike {
  id: string;
  kidId: string;
  place: LedgerPlace;
  goalId?: string;
  amountCents: number;
  kind: LedgerEntryKind;
  refId?: string;
  note?: string;
  by?: string;
  at: string;
}

export interface MemberBalanceLike {
  id: string;
  role?: MemberRole;
  spendableCents: number;
  vaultCents: number;
}

export interface GoalBalanceLike {
  id: string;
  kidId: string;
  balanceCents: number;
}

export type LedgerDiscrepancy =
  | {
      kind: 'member_spendable_mismatch';
      kidId: string;
      expectedCents: number;
      actualCents: number;
      deltaCents: number;
    }
  | {
      kind: 'member_vault_mismatch';
      kidId: string;
      expectedCents: number;
      actualCents: number;
      deltaCents: number;
    }
  | {
      kind: 'goal_balance_mismatch';
      kidId: string;
      goalId: string;
      expectedCents: number;
      actualCents: number;
      deltaCents: number;
    }
  | {
      kind: 'orphan_ledger_member';
      kidId: string;
      place: LedgerPlace;
      goalId?: string;
      ledgerTotalCents: number;
    }
  | {
      kind: 'orphan_ledger_goal';
      kidId: string;
      goalId: string;
      ledgerTotalCents: number;
    }
  | {
      kind: 'invalid_goal_ledger_entry';
      entryId: string;
      kidId: string;
    };

export interface LedgerReconciliationInput {
  entries: readonly LedgerEntryLike[];
  members: readonly MemberBalanceLike[];
  goals: readonly GoalBalanceLike[];
}

export interface LedgerReconciliationResult {
  ok: boolean;
  discrepancies: LedgerDiscrepancy[];
  checkedMembers: number;
  checkedGoals: number;
  checkedEntries: number;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected ledger variant: ${String(value)}`);
}

function requireNonEmptyId(value: string, label: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed.length === 0) {
    throw new RangeError(`${label} must be a non-empty string.`);
  }
  return trimmed;
}

export interface CashoutVaultSplit {
  amountCents: number;
  vaultPct: number;
  vaultShareCents: number;
  kidCashCents: number;
}

export function makeCompletionLedgerId(completionId: string): string {
  return `completion_${requireNonEmptyId(completionId, 'completionId')}`;
}

export function makeRequestLedgerId(requestId: string): string {
  return `request_${requireNonEmptyId(requestId, 'requestId')}`;
}

function requireSafeLedgerKey(value: string, label: string): string {
  const normalized = requireNonEmptyId(value, label);
  if (normalized.includes('/')) {
    throw new RangeError(`${label} must not contain "/".`);
  }
  return normalized;
}

export interface GoalDepositLedgerIds {
  spendableId: string;
  goalId: string;
}

export function makeGoalDepositLedgerIds(depositId: string): GoalDepositLedgerIds {
  const normalized = requireSafeLedgerKey(depositId, 'depositId');
  return {
    spendableId: `goal_deposit_${normalized}_spendable`,
    goalId: `goal_deposit_${normalized}_goal`
  };
}

export interface GoalToGoalTransferLedgerIds {
  sourceGoalId: string;
  targetGoalId: string;
}

export function makeGoalToGoalTransferLedgerIds(transferId: string): GoalToGoalTransferLedgerIds {
  const normalized = requireSafeLedgerKey(transferId, 'transferId');
  return {
    sourceGoalId: `goal_transfer_${normalized}_out`,
    targetGoalId: `goal_transfer_${normalized}_in`
  };
}

export interface GoalToVaultTransferLedgerIds {
  goalId: string;
  vaultId: string;
}

export function makeGoalToVaultTransferLedgerIds(transferId: string): GoalToVaultTransferLedgerIds {
  const normalized = requireSafeLedgerKey(transferId, 'transferId');
  return {
    goalId: `goal_to_vault_${normalized}_out`,
    vaultId: `goal_to_vault_${normalized}_vault`
  };
}

export function makeGoalPayoutLedgerId(payoutId: string): string {
  const normalized = requireSafeLedgerKey(payoutId, 'payoutId');
  return `goal_payout_${normalized}`;
}

export function makeCashoutSpendableLedgerId(cashoutId: string): string {
  return `cashout_${requireNonEmptyId(cashoutId, 'cashoutId')}_spendable`;
}

export function makeCashoutVaultLedgerId(cashoutId: string): string {
  return `cashout_${requireNonEmptyId(cashoutId, 'cashoutId')}_vault`;
}

export function computeCashoutVaultSplit(amountCents: number, vaultPct: number): CashoutVaultSplit {
  assertCents(amountCents);
  if (amountCents <= 0) {
    throw new RangeError(
      `Cash-out amount must be a positive integer of cents, got ${amountCents}.`
    );
  }
  if (
    typeof vaultPct !== 'number' ||
    !Number.isInteger(vaultPct) ||
    vaultPct < 0 ||
    vaultPct > 100
  ) {
    throw new RangeError(`Vault percentage must be an integer between 0 and 100, got ${vaultPct}.`);
  }

  const vaultShareCents = Math.floor((amountCents * vaultPct) / 100);
  const kidCashCents = amountCents - vaultShareCents;

  return {
    amountCents,
    vaultPct,
    vaultShareCents,
    kidCashCents
  };
}

export function makeVaultReleaseOutLedgerId(operationId: string): string {
  return `vault_release_${requireNonEmptyId(operationId, 'operationId')}_out`;
}

export function makeVaultReleaseInLedgerId(operationId: string): string {
  return `vault_release_${requireNonEmptyId(operationId, 'operationId')}_in`;
}

export function makeVaultPayoutLedgerId(operationId: string): string {
  return `vault_payout_${requireNonEmptyId(operationId, 'operationId')}`;
}

export function makeParentAdjustmentLedgerId(operationId: string): string {
  return `adjustment_${requireNonEmptyId(operationId, 'operationId')}`;
}

export function makePenaltyLedgerId(choreId: string, kidId: string, date: LocalDay): string {
  const validChoreId = requireNonEmptyId(choreId, 'choreId');
  const validKidId = requireNonEmptyId(kidId, 'kidId');
  const validDate = parseLocalDay(date);
  return `penalty_${validChoreId}_${validKidId}_${validDate}`;
}

export function makeAllowanceLedgerId(kidId: string, date: LocalDay): string {
  const validKidId = requireNonEmptyId(kidId, 'kidId');
  const validDate = parseLocalDay(date);
  return `allowance_${validKidId}_${validDate}`;
}

export function computeKidTotalBalanceCents(
  spendableCents: number,
  vaultCents: number,
  goalBalancesCents: readonly number[]
): number {
  assertCents(spendableCents);
  assertCents(vaultCents);
  let total = spendableCents + vaultCents;
  for (const goalCents of goalBalancesCents) {
    assertCents(goalCents);
    total += goalCents;
  }
  return total;
}

export function computeKidAvailableCents(
  spendableCents: number,
  pendingCashoutAmountsCents: readonly number[]
): number {
  assertCents(spendableCents);
  let pendingTotal = 0;
  for (const amountCents of pendingCashoutAmountsCents) {
    assertCents(amountCents);
    if (amountCents < 0) {
      throw new RangeError(
        `Pending cash-out amounts must be non-negative cents, received ${amountCents}.`
      );
    }
    pendingTotal += amountCents;
  }
  return spendableCents - pendingTotal;
}

export function reconcileFamilyLedgers(
  input: LedgerReconciliationInput
): LedgerReconciliationResult {
  const discrepancies: LedgerDiscrepancy[] = [];

  const kids = input.members.filter((member) => member.role === undefined || member.role === 'kid');
  const kidById = new Map<string, MemberBalanceLike>();
  for (const kid of kids) {
    assertCents(kid.spendableCents);
    assertCents(kid.vaultCents);
    kidById.set(kid.id, kid);
  }

  const goalByKey = new Map<string, GoalBalanceLike>();
  for (const goal of input.goals) {
    assertCents(goal.balanceCents);
    goalByKey.set(`${goal.kidId}\0${goal.id}`, goal);
  }

  const spendableTotals = new Map<string, number>();
  const vaultTotals = new Map<string, number>();
  const goalTotals = new Map<string, { kidId: string; goalId: string; totalCents: number }>();

  for (const entry of input.entries) {
    assertCents(entry.amountCents);
    switch (entry.place) {
      case 'spendable': {
        spendableTotals.set(
          entry.kidId,
          (spendableTotals.get(entry.kidId) ?? 0) + entry.amountCents
        );
        break;
      }
      case 'vault': {
        vaultTotals.set(entry.kidId, (vaultTotals.get(entry.kidId) ?? 0) + entry.amountCents);
        break;
      }
      case 'goal': {
        if (typeof entry.goalId !== 'string' || entry.goalId.trim().length === 0) {
          discrepancies.push({
            kind: 'invalid_goal_ledger_entry',
            entryId: entry.id,
            kidId: entry.kidId
          });
          break;
        }
        const key = `${entry.kidId}\0${entry.goalId}`;
        const existing = goalTotals.get(key);
        if (existing) {
          existing.totalCents += entry.amountCents;
        } else {
          goalTotals.set(key, {
            kidId: entry.kidId,
            goalId: entry.goalId,
            totalCents: entry.amountCents
          });
        }
        break;
      }
      default:
        assertNever(entry.place);
    }
  }

  for (const kid of kids) {
    const expectedSpendable = spendableTotals.get(kid.id) ?? 0;
    if (kid.spendableCents !== expectedSpendable) {
      discrepancies.push({
        kind: 'member_spendable_mismatch',
        kidId: kid.id,
        expectedCents: expectedSpendable,
        actualCents: kid.spendableCents,
        deltaCents: kid.spendableCents - expectedSpendable
      });
    }

    const expectedVault = vaultTotals.get(kid.id) ?? 0;
    if (kid.vaultCents !== expectedVault) {
      discrepancies.push({
        kind: 'member_vault_mismatch',
        kidId: kid.id,
        expectedCents: expectedVault,
        actualCents: kid.vaultCents,
        deltaCents: kid.vaultCents - expectedVault
      });
    }
  }

  for (const goal of input.goals) {
    const key = `${goal.kidId}\0${goal.id}`;
    const expectedGoal = goalTotals.get(key)?.totalCents ?? 0;
    if (goal.balanceCents !== expectedGoal) {
      discrepancies.push({
        kind: 'goal_balance_mismatch',
        kidId: goal.kidId,
        goalId: goal.id,
        expectedCents: expectedGoal,
        actualCents: goal.balanceCents,
        deltaCents: goal.balanceCents - expectedGoal
      });
    }
  }

  for (const [kidId, totalCents] of spendableTotals.entries()) {
    if (!kidById.has(kidId)) {
      discrepancies.push({
        kind: 'orphan_ledger_member',
        kidId,
        place: 'spendable',
        ledgerTotalCents: totalCents
      });
    }
  }

  for (const [kidId, totalCents] of vaultTotals.entries()) {
    if (!kidById.has(kidId)) {
      discrepancies.push({
        kind: 'orphan_ledger_member',
        kidId,
        place: 'vault',
        ledgerTotalCents: totalCents
      });
    }
  }

  for (const [key, summary] of goalTotals.entries()) {
    if (!kidById.has(summary.kidId)) {
      discrepancies.push({
        kind: 'orphan_ledger_member',
        kidId: summary.kidId,
        place: 'goal',
        goalId: summary.goalId,
        ledgerTotalCents: summary.totalCents
      });
    } else if (!goalByKey.has(key)) {
      discrepancies.push({
        kind: 'orphan_ledger_goal',
        kidId: summary.kidId,
        goalId: summary.goalId,
        ledgerTotalCents: summary.totalCents
      });
    }
  }

  return {
    ok: discrepancies.length === 0,
    discrepancies,
    checkedMembers: kids.length,
    checkedGoals: input.goals.length,
    checkedEntries: input.entries.length
  };
}
