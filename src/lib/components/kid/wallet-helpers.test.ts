import { describe, expect, it } from 'vitest';
import type { LedgerEntryKind } from '$lib/server/domain';
import {
  computeCashoutSplitPreview,
  computeGoalDepositPreview,
  formatLedgerKindLabel,
  formatLedgerPlaceLabel,
  formatLedgerTimestamp,
  formatSignedUsdCents,
  parseCashoutDollarAmountToCents,
  parseGoalDepositInputToCents,
  parseGoalTargetToCents
} from './wallet-helpers';

describe('wallet-helpers', () => {
  it('formats signed USD cents with explicit + for credits, - for debits, and no sign for zero', () => {
    expect(formatSignedUsdCents(125)).toBe('+$1.25');
    expect(formatSignedUsdCents(100000)).toBe('+$1,000.00');
    expect(formatSignedUsdCents(-400)).toBe('-$4.00');
    expect(formatSignedUsdCents(-5)).toBe('-$0.05');
    expect(formatSignedUsdCents(0)).toBe('$0.00');
  });

  it('formats Ledger places clearly for spendable, Vault, and Goal (with or without goal name)', () => {
    expect(formatLedgerPlaceLabel('spendable')).toBe('Spendable');
    expect(formatLedgerPlaceLabel('vault')).toBe('Vault');
    expect(formatLedgerPlaceLabel('goal', 'Lego Set')).toBe('Goal · Lego Set');
    expect(formatLedgerPlaceLabel('goal')).toBe('Goal');
    expect(formatLedgerPlaceLabel('goal', '   ')).toBe('Goal');
  });

  it('maps every LedgerEntryKind to a clear human-readable label', () => {
    const allKinds: LedgerEntryKind[] = [
      'chore_reward',
      'request_reward',
      'allowance',
      'cashout',
      'vault_deposit',
      'vault_release',
      'vault_payout',
      'goal_deposit',
      'goal_transfer_in',
      'goal_transfer_out',
      'goal_payout',
      'penalty',
      'parent_adjustment'
    ];

    for (const kind of allKinds) {
      const label = formatLedgerKindLabel(kind);
      expect(label.trim().length).toBeGreaterThan(0);
    }

    expect(formatLedgerKindLabel('chore_reward')).toBe('Chore reward');
    expect(formatLedgerKindLabel('request_reward')).toBe('Approved request');
    expect(formatLedgerKindLabel('cashout')).toBe('Cash-out');
    expect(formatLedgerKindLabel('vault_deposit')).toBe('Vault share');
    expect(formatLedgerKindLabel('goal_deposit')).toBe('Goal deposit');
    expect(formatLedgerKindLabel('parent_adjustment')).toBe('Parent adjustment');
  });

  it('formats ISO timestamps into the family local timezone and gracefully handles invalid inputs', () => {
    // 2026-06-15T18:05:00.000Z is 11:05 AM PDT in America/Los_Angeles
    const formatted = formatLedgerTimestamp('2026-06-15T18:05:00.000Z', 'America/Los_Angeles');
    expect(formatted).toContain('Jun 15');
    expect(formatted).toContain('11:05');

    // Invalid date falls back to original string without throwing
    expect(formatLedgerTimestamp('not-a-date', 'America/Los_Angeles')).toBe('not-a-date');
    // Invalid timezone falls back cleanly to UTC
    const utcFallback = formatLedgerTimestamp('2026-06-15T18:05:00.000Z', 'Invalid/Zone');
    expect(utcFallback).toContain('Jun 15');
  });

  it('parses goal targets in USD and enforces minimum saved-balance floor', () => {
    expect(parseGoalTargetToCents('10')).toEqual({ ok: true, cents: 1000 });
    expect(parseGoalTargetToCents('$12.5')).toEqual({ ok: true, cents: 1250 });
    expect(parseGoalTargetToCents('0.01')).toEqual({ ok: true, cents: 1 });
    expect(parseGoalTargetToCents('4.00', 400)).toEqual({ ok: true, cents: 400 });

    expect(parseGoalTargetToCents('3.99', 400).ok).toBe(false);
    expect(parseGoalTargetToCents('0').ok).toBe(false);
    expect(parseGoalTargetToCents('-5').ok).toBe(false);
    expect(parseGoalTargetToCents('10000.01').ok).toBe(false);
    expect(parseGoalTargetToCents('abc').ok).toBe(false);
    expect(parseGoalTargetToCents('').ok).toBe(false);
  });

  it('parses deposit inputs and previews capped amounts against Available and remaining to target', () => {
    expect(parseGoalDepositInputToCents('2.50')).toEqual({ ok: true, cents: 250 });
    expect(parseGoalDepositInputToCents('$0.25')).toEqual({ ok: true, cents: 25 });
    expect(parseGoalDepositInputToCents('0').ok).toBe(false);
    expect(parseGoalDepositInputToCents('-1').ok).toBe(false);

    // Uncapped
    expect(computeGoalDepositPreview(100, 500, 600)).toEqual({
      maxDepositCents: 500,
      appliedCents: 100,
      cappedBy: 'none'
    });
    // Capped by Available
    expect(computeGoalDepositPreview(500, 25, 600)).toEqual({
      maxDepositCents: 25,
      appliedCents: 25,
      cappedBy: 'available'
    });
    // Capped by remaining to target
    expect(computeGoalDepositPreview(500, 1000, 200)).toEqual({
      maxDepositCents: 200,
      appliedCents: 200,
      cappedBy: 'remaining'
    });
    // Capped equally by both
    expect(computeGoalDepositPreview(500, 200, 200)).toEqual({
      maxDepositCents: 200,
      appliedCents: 200,
      cappedBy: 'both'
    });
    // Negative Available clamps to 0
    expect(computeGoalDepositPreview(100, -50, 600)).toEqual({
      maxDepositCents: 0,
      appliedCents: 0,
      cappedBy: 'available'
    });
  });

  it('parses cash-out dollar amounts and computes Vault split previews rounded down to the cent', () => {
    expect(parseCashoutDollarAmountToCents('5')).toEqual({ ok: true, cents: 500 });
    expect(parseCashoutDollarAmountToCents('$12.34')).toEqual({ ok: true, cents: 1234 });
    expect(parseCashoutDollarAmountToCents('.5')).toEqual({ ok: true, cents: 50 });
    expect(parseCashoutDollarAmountToCents('250.00')).toEqual({ ok: true, cents: 25000 });

    expect(parseCashoutDollarAmountToCents('').ok).toBe(false);
    expect(parseCashoutDollarAmountToCents('0').ok).toBe(false);
    expect(parseCashoutDollarAmountToCents('0.00').ok).toBe(false);
    expect(parseCashoutDollarAmountToCents('-5').ok).toBe(false);
    expect(parseCashoutDollarAmountToCents('1.234').ok).toBe(false);
    expect(parseCashoutDollarAmountToCents('abc').ok).toBe(false);

    expect(computeCashoutSplitPreview(500, 20)).toEqual({
      amountCents: 500,
      vaultShareCents: 100,
      kidCashCents: 400
    });
    expect(computeCashoutSplitPreview(333, 33)).toEqual({
      amountCents: 333,
      vaultShareCents: 109,
      kidCashCents: 224
    });
    expect(computeCashoutSplitPreview(250, 0)).toEqual({
      amountCents: 250,
      vaultShareCents: 0,
      kidCashCents: 250
    });
    expect(computeCashoutSplitPreview(250, 100)).toEqual({
      amountCents: 250,
      vaultShareCents: 250,
      kidCashCents: 0
    });
  });
});
