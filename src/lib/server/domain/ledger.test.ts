import { describe, expect, it } from 'vitest';
import {
  computeKidAvailableCents,
  computeKidTotalBalanceCents,
  makeCompletionLedgerId,
  makeParentAdjustmentLedgerId,
  makeRequestLedgerId,
  makeVaultPayoutLedgerId,
  makeVaultReleaseInLedgerId,
  makeVaultReleaseOutLedgerId,
  reconcileFamilyLedgers,
  type GoalBalanceLike,
  type LedgerEntryLike,
  type MemberBalanceLike
} from './ledger';

describe('ledger idempotency keys and balance calculation (Spec §§3.6, 5.1)', () => {
  it('builds deterministic ledger document IDs for completions, requests, Vault actions, and adjustments', () => {
    expect(makeCompletionLedgerId('chore-1_kid-1_2026-06-15')).toBe(
      'completion_chore-1_kid-1_2026-06-15'
    );
    expect(makeCompletionLedgerId('chore-1_race_2026-06-15')).toBe(
      'completion_chore-1_race_2026-06-15'
    );
    expect(makeRequestLedgerId('req-42')).toBe('request_req-42');
    expect(makeVaultReleaseOutLedgerId('op-1')).toBe('vault_release_op-1_out');
    expect(makeVaultReleaseInLedgerId('op-1')).toBe('vault_release_op-1_in');
    expect(makeVaultPayoutLedgerId('op-2')).toBe('vault_payout_op-2');
    expect(makeParentAdjustmentLedgerId('op-3')).toBe('adjustment_op-3');

    expect(() => makeCompletionLedgerId('  ')).toThrow(RangeError);
    expect(() => makeRequestLedgerId('')).toThrow(RangeError);
    expect(() => makeVaultReleaseOutLedgerId(' ')).toThrow(RangeError);
    expect(() => makeVaultReleaseInLedgerId('')).toThrow(RangeError);
    expect(() => makeVaultPayoutLedgerId('')).toThrow(RangeError);
    expect(() => makeParentAdjustmentLedgerId('   ')).toThrow(RangeError);
  });

  it('computes total kid Balance as spendable + vault + all goals', () => {
    expect(computeKidTotalBalanceCents(350, 200, [100, 450])).toBe(1100);
    expect(computeKidTotalBalanceCents(-50, 200, [])).toBe(150);
    expect(() => computeKidTotalBalanceCents(10.5, 0, [])).toThrow(RangeError);
  });

  it('computes Available as spendable minus pending cash-outs (including reference wallet state)', () => {
    // Reference wallet state from docs/PLAN.md:
    // $4.25 spendable, $4.00 goals, $1.00 Vault -> $9.25 Balance; $4.00 pending cash-out -> $0.25 Available
    expect(computeKidTotalBalanceCents(425, 100, [400])).toBe(925);
    expect(computeKidAvailableCents(425, [400])).toBe(25);

    expect(computeKidAvailableCents(500, [])).toBe(500);
    expect(computeKidAvailableCents(500, [150, 200])).toBe(150);
    expect(computeKidAvailableCents(-75, [])).toBe(-75);
    expect(computeKidAvailableCents(-75, [100])).toBe(-175);

    expect(() => computeKidAvailableCents(12.5, [])).toThrow(RangeError);
    expect(() => computeKidAvailableCents(500, [-10])).toThrow(RangeError);
    expect(() => computeKidAvailableCents(500, [1.5])).toThrow(RangeError);
  });
});

describe('reconcileFamilyLedgers (Spec §§3.6, 5.1)', () => {
  it('returns ok=true when spendableCents, vaultCents, and every goal.balanceCents exactly match their ledger sums', () => {
    const members: MemberBalanceLike[] = [
      { id: 'parent-1', role: 'parent', spendableCents: 0, vaultCents: 0 },
      { id: 'kid-1', role: 'kid', spendableCents: 225, vaultCents: 100 },
      { id: 'kid-2', role: 'kid', spendableCents: -50, vaultCents: 0 }
    ];
    const goals: GoalBalanceLike[] = [
      { id: 'goal-1', kidId: 'kid-1', balanceCents: 150 },
      { id: 'goal-2', kidId: 'kid-2', balanceCents: 0 }
    ];
    const entries: LedgerEntryLike[] = [
      {
        id: 'completion_c1',
        kidId: 'kid-1',
        place: 'spendable',
        amountCents: 500,
        kind: 'chore_reward',
        at: '2026-06-15T12:00:00.000Z'
      },
      {
        id: 'request_r1',
        kidId: 'kid-1',
        place: 'spendable',
        amountCents: 75,
        kind: 'request_reward',
        at: '2026-06-15T12:05:00.000Z'
      },
      {
        id: 'goal_dep_1_spend',
        kidId: 'kid-1',
        place: 'spendable',
        amountCents: -150,
        kind: 'goal_deposit',
        at: '2026-06-15T12:10:00.000Z'
      },
      {
        id: 'goal_dep_1_goal',
        kidId: 'kid-1',
        place: 'goal',
        goalId: 'goal-1',
        amountCents: 150,
        kind: 'goal_deposit',
        at: '2026-06-15T12:10:00.000Z'
      },
      {
        id: 'cashout_1_spend',
        kidId: 'kid-1',
        place: 'spendable',
        amountCents: -200,
        kind: 'cashout',
        at: '2026-06-15T12:15:00.000Z'
      },
      {
        id: 'cashout_1_vault',
        kidId: 'kid-1',
        place: 'vault',
        amountCents: 100,
        kind: 'vault_deposit',
        at: '2026-06-15T12:15:00.000Z'
      },
      {
        id: 'penalty_1',
        kidId: 'kid-2',
        place: 'spendable',
        amountCents: -50,
        kind: 'penalty',
        at: '2026-06-15T23:59:59.000Z'
      }
    ];

    const result = reconcileFamilyLedgers({ entries, members, goals });
    expect(result).toEqual({
      ok: true,
      discrepancies: [],
      checkedMembers: 2,
      checkedGoals: 2,
      checkedEntries: 7
    });
  });

  it('detects spendable, vault, and goal balance mismatches with exact deltas', () => {
    const members: MemberBalanceLike[] = [
      { id: 'kid-1', role: 'kid', spendableCents: 120, vaultCents: 50 }
    ];
    const goals: GoalBalanceLike[] = [{ id: 'goal-1', kidId: 'kid-1', balanceCents: 90 }];
    const entries: LedgerEntryLike[] = [
      {
        id: 'completion_c1',
        kidId: 'kid-1',
        place: 'spendable',
        amountCents: 100,
        kind: 'chore_reward',
        at: '2026-06-15T12:00:00.000Z'
      },
      {
        id: 'vault_1',
        kidId: 'kid-1',
        place: 'vault',
        amountCents: 80,
        kind: 'vault_deposit',
        at: '2026-06-15T12:01:00.000Z'
      },
      {
        id: 'goal_1',
        kidId: 'kid-1',
        place: 'goal',
        goalId: 'goal-1',
        amountCents: 100,
        kind: 'goal_deposit',
        at: '2026-06-15T12:02:00.000Z'
      }
    ];

    const result = reconcileFamilyLedgers({ entries, members, goals });
    expect(result.ok).toBe(false);
    expect(result.discrepancies).toEqual([
      {
        kind: 'member_spendable_mismatch',
        kidId: 'kid-1',
        expectedCents: 100,
        actualCents: 120,
        deltaCents: 20
      },
      {
        kind: 'member_vault_mismatch',
        kidId: 'kid-1',
        expectedCents: 80,
        actualCents: 50,
        deltaCents: -30
      },
      {
        kind: 'goal_balance_mismatch',
        kidId: 'kid-1',
        goalId: 'goal-1',
        expectedCents: 100,
        actualCents: 90,
        deltaCents: -10
      }
    ]);
  });

  it('detects orphan member entries, orphan goal entries, and goal ledger entries missing goalId', () => {
    const members: MemberBalanceLike[] = [
      { id: 'kid-1', role: 'kid', spendableCents: 0, vaultCents: 0 }
    ];
    const goals: GoalBalanceLike[] = [];
    const entries: LedgerEntryLike[] = [
      {
        id: 'orphan-member-spend',
        kidId: 'missing-kid',
        place: 'spendable',
        amountCents: 50,
        kind: 'chore_reward',
        at: '2026-06-15T12:00:00.000Z'
      },
      {
        id: 'orphan-goal',
        kidId: 'kid-1',
        place: 'goal',
        goalId: 'missing-goal',
        amountCents: 75,
        kind: 'goal_deposit',
        at: '2026-06-15T12:01:00.000Z'
      },
      {
        id: 'missing-goal-id',
        kidId: 'kid-1',
        place: 'goal',
        amountCents: 25,
        kind: 'goal_deposit',
        at: '2026-06-15T12:02:00.000Z'
      }
    ];

    const result = reconcileFamilyLedgers({ entries, members, goals });
    expect(result.ok).toBe(false);
    expect(result.discrepancies).toEqual([
      {
        kind: 'invalid_goal_ledger_entry',
        entryId: 'missing-goal-id',
        kidId: 'kid-1'
      },
      {
        kind: 'orphan_ledger_member',
        kidId: 'missing-kid',
        place: 'spendable',
        ledgerTotalCents: 50
      },
      {
        kind: 'orphan_ledger_goal',
        kidId: 'kid-1',
        goalId: 'missing-goal',
        ledgerTotalCents: 75
      }
    ]);
  });
});
