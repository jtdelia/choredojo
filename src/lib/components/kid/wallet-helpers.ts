import { formatUsdCents } from '$lib/components/ui';
import type { LedgerEntryKind, LedgerPlace } from '$lib/server/domain';

function assertNever(value: never): never {
  throw new Error(`Unexpected wallet variant: ${String(value)}`);
}

export function formatSignedUsdCents(cents: number): string {
  const rounded = Number.isFinite(cents) ? Math.round(cents) : 0;
  if (rounded > 0) {
    return `+${formatUsdCents(rounded)}`;
  }
  return formatUsdCents(rounded);
}

export function formatLedgerPlaceLabel(place: LedgerPlace, goalName?: string): string {
  switch (place) {
    case 'spendable':
      return 'Spendable';
    case 'vault':
      return 'Vault';
    case 'goal': {
      const trimmed = typeof goalName === 'string' ? goalName.trim() : '';
      return trimmed.length > 0 ? `Goal · ${trimmed}` : 'Goal';
    }
    default:
      return assertNever(place);
  }
}

export function ledgerPlaceBadgeClasses(place: LedgerPlace): string {
  switch (place) {
    case 'spendable':
      return 'bg-accent-soft text-accent-strong';
    case 'goal':
      return 'bg-status-success-soft text-status-success';
    case 'vault':
      return 'bg-surface-subtle text-ink-secondary border border-border';
    default:
      return assertNever(place);
  }
}

export function formatLedgerKindLabel(kind: LedgerEntryKind): string {
  switch (kind) {
    case 'chore_reward':
      return 'Chore reward';
    case 'request_reward':
      return 'Approved request';
    case 'allowance':
      return 'Allowance';
    case 'cashout':
      return 'Cash-out';
    case 'vault_deposit':
      return 'Vault share';
    case 'vault_release':
      return 'Vault release';
    case 'vault_payout':
      return 'Vault pay-out';
    case 'goal_deposit':
      return 'Goal deposit';
    case 'goal_transfer_in':
      return 'Moved into goal';
    case 'goal_transfer_out':
      return 'Moved out of goal';
    case 'goal_payout':
      return 'Goal paid out';
    case 'penalty':
      return 'Missed chore penalty';
    case 'parent_adjustment':
      return 'Parent adjustment';
    default:
      return assertNever(kind);
  }
}

export function formatLedgerTimestamp(iso: string, timezone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }

  const options: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  };

  try {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone: timezone }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(date);
  }
}
