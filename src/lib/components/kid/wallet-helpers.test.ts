import { describe, expect, it } from 'vitest';
import type { LedgerEntryKind } from '$lib/server/domain';
import {
  formatLedgerKindLabel,
  formatLedgerPlaceLabel,
  formatLedgerTimestamp,
  formatSignedUsdCents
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
});
