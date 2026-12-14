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

export type ParseCashoutDollarResult =
  { readonly ok: true; readonly cents: number } | { readonly ok: false; readonly error: string };

export interface CashoutSplitPreview {
  readonly amountCents: number;
  readonly vaultShareCents: number;
  readonly kidCashCents: number;
}

const CASHOUT_DOLLAR_PATTERN = /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/;

export function parseCashoutDollarAmountToCents(raw: string): ParseCashoutDollarResult {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Enter a cash-out amount of at least $0.01.' };
  }

  const trimmed = raw.trim().replace(/^\$/, '').trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'Enter a cash-out amount.' };
  }

  if (!CASHOUT_DOLLAR_PATTERN.test(trimmed)) {
    return { ok: false, error: 'Enter a valid dollar amount (for example, 5.00).' };
  }

  const [wholePart = '', fractionalPart = ''] = trimmed.split('.');
  const dollars = wholePart.length > 0 ? Number.parseInt(wholePart, 10) : 0;
  const centsPart =
    fractionalPart.length > 0 ? Number.parseInt(fractionalPart.padEnd(2, '0'), 10) : 0;
  const cents = dollars * 100 + centsPart;

  if (!Number.isSafeInteger(cents) || cents <= 0) {
    return { ok: false, error: 'Cash-out amount must be at least $0.01.' };
  }

  return { ok: true, cents };
}

export function computeCashoutSplitPreview(
  amountCents: number,
  vaultPct: number
): CashoutSplitPreview {
  const safeAmount = Number.isSafeInteger(amountCents) && amountCents > 0 ? amountCents : 0;
  const clampedPct = Number.isFinite(vaultPct)
    ? Math.min(100, Math.max(0, Math.floor(vaultPct)))
    : 0;
  const vaultShareCents = Math.floor((safeAmount * clampedPct) / 100);
  return {
    amountCents: safeAmount,
    vaultShareCents,
    kidCashCents: safeAmount - vaultShareCents
  };
}
