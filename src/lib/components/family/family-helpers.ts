import type { AccentColorId } from '$lib/appearance';
import { formatUsdCents } from '$lib/components/ui';
import { formatLockoutMinutes } from '$lib/pin-lockout';
import type { ClientMemberRole, ClientPinLockout, ClientSessionKind } from '$lib/types';

export type ClientWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface ClientMemberAllowance {
  cents: number;
  payday?: ClientWeekday;
}

export const ALLOWANCE_MIN_POSITIVE_CENTS = 1;
export const ALLOWANCE_MAX_CENTS = 100_000;
export const ALLOWANCE_PRESET_CENTS = [100, 500, 1000, 2000] as const;

export const VAULT_PCT_PRESETS = [0, 10, 20, 50] as const;
export const MIN_CASHOUT_MAX_CENTS = 100_000;
export const MIN_CASHOUT_PRESET_CENTS = [0, 100, 500, 1000] as const;
export const MANUAL_ADJUSTMENT_MAX_CENTS = 100_000;
export const ADJUSTMENT_NOTE_MAX_LENGTH = 200;
export const GOAL_TARGET_MAX_CENTS = 1_000_000;

export const ALLOWANCE_WEEKDAY_OPTIONS: readonly {
  readonly day: ClientWeekday;
  readonly label: string;
}[] = [
  { day: 1, label: 'Monday' },
  { day: 2, label: 'Tuesday' },
  { day: 3, label: 'Wednesday' },
  { day: 4, label: 'Thursday' },
  { day: 5, label: 'Friday' },
  { day: 6, label: 'Saturday' },
  { day: 0, label: 'Sunday' }
] as const;

const WEEKDAY_LABEL_BY_DAY: Record<ClientWeekday, string> = {
  0: 'Sunday',
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday'
};

export interface FamilyMemberView {
  id: string;
  role: ClientMemberRole;
  name: string;
  age?: number;
  color: AccentColorId;
  avatar: string;
  email?: string;
  hasPin: boolean;
  pinFails: number;
  pinLockedUntil: string | null;
  pinLockedPermanent: boolean;
  pinLockout: ClientPinLockout;
  celebrationsOn: boolean;
  allowance: ClientMemberAllowance;
  vaultPct: number;
  minCashoutCents: number;
  allowNegative: boolean;
  spendableCents: number;
  vaultCents: number;
  archivedAt?: string;
}

export interface FamilyGoalView {
  id: string;
  kidId: string;
  name: string;
  targetCents: number;
  balanceCents: number;
  archivedAt?: string;
}

export interface FamilyDeviceView {
  id: string;
  kind: ClientSessionKind;
  memberId: string | null;
  lockedKidId: string | null;
  activeMemberId: string | null;
  lastSeenAt: string;
  createdAt: string;
  expiresAt: string;
  label?: string;
  isCurrent: boolean;
}

export type ClientBeltId =
  'white' | 'yellow' | 'orange' | 'green' | 'blue' | 'purple' | 'brown' | 'black';

export interface ClientBeltStep {
  id: ClientBeltId;
  name: string;
  minPerfectDays: number;
}

export const BELT_META: readonly { id: ClientBeltId; name: string; swatchClass: string }[] = [
  { id: 'white', name: 'White', swatchClass: 'bg-belt-white border border-border-strong' },
  { id: 'yellow', name: 'Yellow', swatchClass: 'bg-belt-yellow' },
  { id: 'orange', name: 'Orange', swatchClass: 'bg-belt-orange' },
  { id: 'green', name: 'Green', swatchClass: 'bg-belt-green' },
  { id: 'blue', name: 'Blue', swatchClass: 'bg-belt-blue' },
  { id: 'purple', name: 'Purple', swatchClass: 'bg-belt-purple' },
  { id: 'brown', name: 'Brown', swatchClass: 'bg-belt-brown' },
  { id: 'black', name: 'Black', swatchClass: 'bg-belt-black border border-border-strong' }
] as const;

export const QUICK_AVATAR_EMOJIS = [
  '🦊',
  '🐼',
  '🦁',
  '🐸',
  '🐙',
  '🦄',
  '🚀',
  '⚽',
  '🎨',
  '🎸',
  '⭐',
  '🥋'
] as const;

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

export function getSupportedTimeZones(currentTimezone?: string): string[] {
  const zones = new Set<string>(['UTC']);
  if (typeof Intl.supportedValuesOf === 'function') {
    for (const tz of Intl.supportedValuesOf('timeZone')) {
      zones.add(tz);
    }
  }
  const trimmedCurrent = currentTimezone?.trim();
  if (trimmedCurrent) {
    zones.add(trimmedCurrent);
  }
  return Array.from(zones).sort((a, b) => a.localeCompare(b, 'en-US'));
}

export function formatTimestampInTimezone(iso: string, timezone: string): string {
  const parsedMs = Date.parse(iso);
  if (!Number.isFinite(parsedMs)) {
    return 'Unknown';
  }
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    }).format(new Date(parsedMs));
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    }).format(new Date(parsedMs));
  }
}

export interface DeviceSessionDescription {
  title: string;
  subtitle: string;
}

export function describeDeviceSession(
  device: {
    kind: ClientSessionKind;
    memberId: string | null;
    lockedKidId: string | null;
    label?: string;
  },
  membersById: ReadonlyMap<string, { name: string; role: ClientMemberRole }>
): DeviceSessionDescription {
  switch (device.kind) {
    case 'parent': {
      const parentName = device.memberId ? membersById.get(device.memberId)?.name : undefined;
      const parts: string[] = [];
      if (parentName) {
        parts.push(parentName);
      }
      if (device.label && device.label !== "Parent's phone") {
        parts.push(device.label);
      }
      return {
        title: "Parent's phone",
        subtitle: parts.length > 0 ? parts.join(' · ') : 'Signed-in parent'
      };
    }
    case 'board': {
      const customLabel =
        device.label && device.label !== 'Family board' ? `${device.label} · ` : '';
      return {
        title: 'Family board',
        subtitle: `${customLabel}Shared family view`
      };
    }
    case 'kid': {
      if (device.lockedKidId) {
        const kidName = membersById.get(device.lockedKidId)?.name;
        return {
          title: 'Kid device',
          subtitle: kidName ? `Locked to ${kidName}` : 'Locked to one kid'
        };
      }
      return {
        title: 'Kid device',
        subtitle: 'All kids (choose with PIN)'
      };
    }
    default:
      return assertNever(device.kind);
  }
}

export interface PinStatusBadge {
  tone: 'neutral' | 'warning' | 'danger';
  label: string;
}

export function formatPinStatus(member: {
  hasPin: boolean;
  pinFails: number;
  pinLockout: ClientPinLockout;
}): PinStatusBadge {
  if (member.pinLockout.locked) {
    switch (member.pinLockout.reason) {
      case 'permanent':
        return {
          tone: 'danger',
          label: `PIN permanently locked (${member.pinLockout.attempts} failed attempts) · Reset PIN to unlock`
        };
      case 'temporary': {
        const minutes = formatLockoutMinutes(member.pinLockout.remainingMs);
        return {
          tone: 'danger',
          label: `PIN locked (${minutes} min left · ${member.pinLockout.attempts} failed attempts)`
        };
      }
      default:
        return assertNever(member.pinLockout);
    }
  }

  if (!member.hasPin) {
    return { tone: 'warning', label: 'No PIN set' };
  }

  if (member.pinFails > 0) {
    return {
      tone: 'warning',
      label: `${member.pinFails} failed PIN attempt${member.pinFails === 1 ? '' : 's'}`
    };
  }

  return {
    tone: 'neutral',
    label: 'PIN set · 0 failed attempts'
  };
}

export function parseBeltLadderFormData(
  formData: FormData
): { ok: true; ladder: ClientBeltStep[] } | { ok: false; error: string } {
  const ladder: ClientBeltStep[] = [];

  for (const belt of BELT_META) {
    const raw = formData.get(`belt_${belt.id}`);
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!/^\d+$/.test(trimmed)) {
      return {
        ok: false,
        error: `${belt.name} belt threshold must be a whole non-negative number.`
      };
    }
    const value = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(value) || value < 0) {
      return {
        ok: false,
        error: `${belt.name} belt threshold must be a whole non-negative number.`
      };
    }
    ladder.push({
      id: belt.id,
      name: belt.name,
      minPerfectDays: value
    });
  }

  return { ok: true, ladder };
}

export function parseOptionalKidAgeInput(
  raw: string,
  allowClear: boolean
): { ok: true; value: number | null | undefined } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: allowClear ? null : undefined };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: 'Age must be a whole number between 0 and 120.' };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 120) {
    return { ok: false, error: 'Age must be a whole number between 0 and 120.' };
  }
  return { ok: true, value: parsed };
}

const ALLOWANCE_DOLLAR_PATTERN = /^\$?\s*(\d+)?(?:\.(\d{1,2}))?$/;

export function formatAllowanceSummary(allowance: ClientMemberAllowance): string {
  if (
    !Number.isSafeInteger(allowance.cents) ||
    allowance.cents <= 0 ||
    allowance.payday === undefined ||
    !(allowance.payday in WEEKDAY_LABEL_BY_DAY)
  ) {
    return 'Off';
  }
  return `${formatUsdCents(allowance.cents)} every ${WEEKDAY_LABEL_BY_DAY[allowance.payday]}`;
}

export function formatAllowanceCentsForInput(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    return '';
  }
  const whole = Math.floor(cents / 100);
  const rem = cents % 100;
  return `${whole}.${String(rem).padStart(2, '0')}`;
}

export function parseAllowanceDollarInput(
  raw: string
): { ok: true; cents: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      error: `Weekly allowance amount is required (${formatUsdCents(ALLOWANCE_MIN_POSITIVE_CENTS)}–${formatUsdCents(ALLOWANCE_MAX_CENTS)}).`
    };
  }

  const match = ALLOWANCE_DOLLAR_PATTERN.exec(trimmed);
  if (!match || (match[1] === undefined && match[2] === undefined)) {
    return {
      ok: false,
      error: 'Weekly allowance amount must be a valid dollar amount (for example 5.00).'
    };
  }

  const wholePart = match[1] ? Number.parseInt(match[1], 10) : 0;
  const fracPart = match[2] ? Number.parseInt(match[2].padEnd(2, '0'), 10) : 0;
  if (!Number.isSafeInteger(wholePart) || !Number.isSafeInteger(fracPart)) {
    return { ok: false, error: 'Weekly allowance amount is out of range.' };
  }

  const cents = wholePart * 100 + fracPart;
  if (cents < ALLOWANCE_MIN_POSITIVE_CENTS || cents > ALLOWANCE_MAX_CENTS) {
    return {
      ok: false,
      error: `Weekly allowance amount must be between ${formatUsdCents(ALLOWANCE_MIN_POSITIVE_CENTS)} and ${formatUsdCents(ALLOWANCE_MAX_CENTS)}.`
    };
  }

  return { ok: true, cents };
}

export function parsePaydayInput(
  raw: string
): { ok: true; payday: ClientWeekday } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!/^[0-6]$/.test(trimmed)) {
    return { ok: false, error: 'Choose a payday weekday (Monday–Sunday).' };
  }
  return { ok: true, payday: Number.parseInt(trimmed, 10) as ClientWeekday };
}

export function formatCentsForDollarInput(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    return '0.00';
  }
  const whole = Math.floor(cents / 100);
  const rem = cents % 100;
  return `${whole}.${String(rem).padStart(2, '0')}`;
}

export function formatMoneyRulesSummary(rules: {
  vaultPct: number;
  minCashoutCents: number;
  allowNegative: boolean;
}): string {
  const parts = [
    `Vault ${rules.vaultPct}%`,
    rules.minCashoutCents > 0 ? `Min ${formatUsdCents(rules.minCashoutCents)}` : 'No min cash-out'
  ];
  if (rules.allowNegative) {
    parts.push('Negative allowed');
  }
  return parts.join(' · ');
}

export function parseVaultPctInput(
  raw: string
): { ok: true; vaultPct: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: 'Vault share must be a whole percentage between 0% and 100%.' };
  }
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(value) || value < 0 || value > 100) {
    return { ok: false, error: 'Vault share must be a whole percentage between 0% and 100%.' };
  }
  return { ok: true, vaultPct: value };
}

export function parseMinCashoutDollarInput(
  raw: string
): { ok: true; cents: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      error: `Minimum cash-out is required ($0.00–${formatUsdCents(MIN_CASHOUT_MAX_CENTS)}).`
    };
  }
  const match = ALLOWANCE_DOLLAR_PATTERN.exec(trimmed);
  if (!match || (match[1] === undefined && match[2] === undefined)) {
    return {
      ok: false,
      error: 'Minimum cash-out must be a valid dollar amount (for example 0.00 or 5.00).'
    };
  }
  const wholePart = match[1] ? Number.parseInt(match[1], 10) : 0;
  const fracPart = match[2] ? Number.parseInt(match[2].padEnd(2, '0'), 10) : 0;
  if (!Number.isSafeInteger(wholePart) || !Number.isSafeInteger(fracPart)) {
    return { ok: false, error: 'Minimum cash-out is out of range.' };
  }
  const cents = wholePart * 100 + fracPart;
  if (cents < 0 || cents > MIN_CASHOUT_MAX_CENTS) {
    return {
      ok: false,
      error: `Minimum cash-out must be between $0.00 and ${formatUsdCents(MIN_CASHOUT_MAX_CENTS)}.`
    };
  }
  return { ok: true, cents };
}

export function parsePositiveDollarInput(
  raw: string,
  options: { label: string; maxCents?: number }
): { ok: true; cents: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: `${options.label} is required.` };
  }
  const match = ALLOWANCE_DOLLAR_PATTERN.exec(trimmed);
  if (!match || (match[1] === undefined && match[2] === undefined)) {
    return {
      ok: false,
      error: `${options.label} must be a valid dollar amount (for example 2.50).`
    };
  }
  const wholePart = match[1] ? Number.parseInt(match[1], 10) : 0;
  const fracPart = match[2] ? Number.parseInt(match[2].padEnd(2, '0'), 10) : 0;
  if (!Number.isSafeInteger(wholePart) || !Number.isSafeInteger(fracPart)) {
    return { ok: false, error: `${options.label} is out of range.` };
  }
  const cents = wholePart * 100 + fracPart;
  if (cents <= 0) {
    return { ok: false, error: `${options.label} must be at least $0.01.` };
  }
  if (options.maxCents !== undefined && cents > options.maxCents) {
    return {
      ok: false,
      error: `${options.label} must be ${formatUsdCents(options.maxCents)} or less.`
    };
  }
  return { ok: true, cents };
}
