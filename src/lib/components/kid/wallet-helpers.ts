import { formatUsdCents } from '$lib/components/ui';
import type { LedgerEntryKind, LedgerPlace } from '$lib/server/domain';

export const GOAL_NAME_MAX_LENGTH = 60;
export const GOAL_TARGET_MIN_CENTS = 1;
export const GOAL_TARGET_MAX_CENTS = 1_000_000;
export const GOAL_TARGET_PRESET_CENTS = [500, 1000, 2000, 5000] as const;

export type ParseGoalDollarResult =
  { readonly ok: true; readonly cents: number } | { readonly ok: false; readonly error: string };

export interface GoalDepositPreview {
  readonly maxDepositCents: number;
  readonly appliedCents: number;
  readonly cappedBy: 'none' | 'available' | 'remaining' | 'both';
}

const GOAL_DOLLAR_PATTERN = /^\$?\s*(\d+)(?:\.(\d{1,2}))?$/;

function assertNever(value: never): never {
  throw new Error(`Unexpected wallet variant: ${String(value)}`);
}

function parsePositiveDollarString(
  raw: string,
  emptyError: string,
  invalidError: string
): ParseGoalDollarResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: emptyError };
  }

  const match = GOAL_DOLLAR_PATTERN.exec(trimmed);
  if (!match) {
    return { ok: false, error: invalidError };
  }

  const dollars = Number.parseInt(match[1], 10);
  const centsPart = (match[2] ?? '').padEnd(2, '0');
  const fractionalCents = Number.parseInt(centsPart, 10);
  const totalCents = dollars * 100 + fractionalCents;

  if (!Number.isSafeInteger(totalCents) || totalCents < GOAL_TARGET_MIN_CENTS) {
    return { ok: false, error: invalidError };
  }

  return { ok: true, cents: totalCents };
}

export function parseGoalTargetToCents(raw: string, minCents = 0): ParseGoalDollarResult {
  const parsed = parsePositiveDollarString(
    raw,
    'Enter a goal target of at least $0.01.',
    'Enter a valid dollar target (up to 2 decimals).'
  );
  if (!parsed.ok) {
    return parsed;
  }
  if (parsed.cents > GOAL_TARGET_MAX_CENTS) {
    return {
      ok: false,
      error: `Goal target must be ${formatUsdCents(GOAL_TARGET_MAX_CENTS)} or less.`
    };
  }
  if (minCents > 0 && parsed.cents < minCents) {
    return {
      ok: false,
      error: `Target cannot be lower than the ${formatUsdCents(minCents)} already saved.`
    };
  }
  return parsed;
}

export function parseGoalDepositInputToCents(raw: string): ParseGoalDollarResult {
  const parsed = parsePositiveDollarString(
    raw,
    'Enter an amount to add.',
    'Enter a valid dollar amount of at least $0.01.'
  );
  if (!parsed.ok) {
    return parsed;
  }
  if (parsed.cents > GOAL_TARGET_MAX_CENTS) {
    return {
      ok: false,
      error: `Amount must be ${formatUsdCents(GOAL_TARGET_MAX_CENTS)} or less.`
    };
  }
  return parsed;
}

export function computeGoalDepositPreview(
  requestedCents: number,
  availableCents: number,
  remainingCents: number
): GoalDepositPreview {
  const safeAvailable = Math.max(0, Math.trunc(availableCents));
  const safeRemaining = Math.max(0, Math.trunc(remainingCents));
  const safeRequested = Math.max(0, Math.trunc(requestedCents));
  const maxDepositCents = Math.min(safeAvailable, safeRemaining);
  const appliedCents = Math.min(safeRequested, maxDepositCents);

  if (safeRequested <= maxDepositCents) {
    return { maxDepositCents, appliedCents, cappedBy: 'none' };
  }
  if (safeAvailable < safeRemaining) {
    return { maxDepositCents, appliedCents, cappedBy: 'available' };
  }
  if (safeRemaining < safeAvailable) {
    return { maxDepositCents, appliedCents, cappedBy: 'remaining' };
  }
  return { maxDepositCents, appliedCents, cappedBy: 'both' };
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
