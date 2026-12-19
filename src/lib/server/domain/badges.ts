import { getMondaySundayWeek } from './habits';
import type { LedgerEntryKind } from './ledger';
import { getLocalHour, parseLocalDay, type LocalDay } from './local-day';
import type { EarningLedgerEntryInput } from './progression';
import type { DayRecord } from './rollover';

export const BADGE_KEYS = [
  'first_dollar',
  'streak_5',
  'streak_7',
  'super_saver',
  'early_bird',
  'all_week'
] as const;

export type BadgeKey = (typeof BADGE_KEYS)[number];

export interface BadgeDefinition {
  readonly key: BadgeKey;
  readonly name: string;
  readonly description: string;
  readonly icon: string;
}

export const FIRST_DOLLAR_THRESHOLD_CENTS = 100;
export const STREAK_5_THRESHOLD_DAYS = 5;
export const STREAK_7_THRESHOLD_DAYS = 7;
export const SUPER_SAVER_THRESHOLD_CENTS = 1000;
export const EARLY_BIRD_CUTOFF_HOUR = 8;
export const ALL_WEEK_PERFECT_DAYS = 7;

export const BADGE_CATALOG: readonly BadgeDefinition[] = Object.freeze([
  Object.freeze({
    key: 'first_dollar',
    name: 'First dollar',
    description: 'Earn $1.00 or more in total.',
    icon: '💵'
  }),
  Object.freeze({
    key: 'streak_5',
    name: '5-day streak',
    description: 'Reach a 5-day perfect streak.',
    icon: '🔥'
  }),
  Object.freeze({
    key: 'streak_7',
    name: '7-day streak',
    description: 'Reach a 7-day perfect streak.',
    icon: '⚡'
  }),
  Object.freeze({
    key: 'super_saver',
    name: 'Super saver',
    description: 'Hold $10.00 or more across goals at once.',
    icon: '🏦'
  }),
  Object.freeze({
    key: 'early_bird',
    name: 'Early bird',
    description: 'Check off a chore before 8:00 AM.',
    icon: '🌅'
  }),
  Object.freeze({
    key: 'all_week',
    name: 'All week',
    description: 'Complete 7 perfect days in a Monday–Sunday week.',
    icon: '🌟'
  })
]);

const BADGE_DEFINITION_MAP = new Map<BadgeKey, BadgeDefinition>(
  BADGE_CATALOG.map((badge) => [badge.key, badge])
);

export interface BadgeGoalInput {
  readonly balanceCents: number;
  readonly archivedAt?: string;
}

export type BadgeDayRecordInput = Pick<DayRecord, 'date' | 'due' | 'done' | 'perfect'>;

export interface EvaluateNewBadgesInput {
  readonly existingBadges: Readonly<Record<string, string>>;
  readonly lifetimeEarningsCents?: number;
  readonly ledgerEntries?: readonly EarningLedgerEntryInput[];
  readonly streak?: {
    readonly current: number;
    readonly best: number;
  };
  readonly activeGoalsTotalCents?: number;
  readonly goals?: readonly BadgeGoalInput[];
  readonly submittedChoreTimestamps?: readonly (Date | string)[];
  readonly timezone?: string;
  readonly dayRecords?: readonly BadgeDayRecordInput[];
}

function assertNever(value: never): never {
  throw new Error(`Unexpected badge variant: ${String(value)}`);
}

export function isValidBadgeKey(value: string): value is BadgeKey {
  return typeof value === 'string' && BADGE_DEFINITION_MAP.has(value as BadgeKey);
}

export function getBadgeDefinition(key: BadgeKey): BadgeDefinition {
  const definition = BADGE_DEFINITION_MAP.get(key);
  if (!definition) {
    throw new RangeError(`Unknown badge key "${String(key)}".`);
  }
  return definition;
}

export function makeBadgeCelebrationId(kidId: string, badgeKey: BadgeKey): string {
  const validKidId = typeof kidId === 'string' ? kidId.trim() : '';
  if (validKidId.length === 0) {
    throw new RangeError('kidId must be a non-empty string.');
  }
  if (!isValidBadgeKey(badgeKey)) {
    throw new RangeError(`Invalid badge key "${String(badgeKey)}".`);
  }
  return `badge_${validKidId}_${badgeKey}`;
}

export function isBadgeEarningLedgerEntry(entry: EarningLedgerEntryInput): boolean {
  const kind: LedgerEntryKind = entry.kind;
  switch (kind) {
    case 'chore_reward':
    case 'request_reward':
    case 'allowance':
      return entry.amountCents > 0;
    case 'parent_adjustment':
    case 'cashout':
    case 'vault_deposit':
    case 'vault_release':
    case 'vault_payout':
    case 'goal_deposit':
    case 'goal_transfer_in':
    case 'goal_transfer_out':
    case 'goal_payout':
    case 'penalty':
      return false;
    default:
      return assertNever(kind);
  }
}

export function computeLifetimeEarningsCents(entries: readonly EarningLedgerEntryInput[]): number {
  let total = 0;
  for (const entry of entries) {
    if (isBadgeEarningLedgerEntry(entry)) {
      total += entry.amountCents;
    }
  }
  return total;
}

export function computeActiveGoalsTotalCents(goals: readonly BadgeGoalInput[]): number {
  let total = 0;
  for (const goal of goals) {
    if (goal.archivedAt !== undefined) {
      continue;
    }
    if (goal.balanceCents > 0) {
      total += goal.balanceCents;
    }
  }
  return total;
}

export function isBeforeEarlyBirdCutoff(instant: Date | string, timezone: string): boolean {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Submitted chore timestamp must be a valid Date or ISO string.');
  }
  return getLocalHour(date, timezone) < EARLY_BIRD_CUTOFF_HOUR;
}

export function hasPerfectMondaySundayWeek(dayRecords: readonly BadgeDayRecordInput[]): boolean {
  if (dayRecords.length < ALL_WEEK_PERFECT_DAYS) {
    return false;
  }

  // Deduplicate by date (keeping the latest record for each date).
  const byDate = new Map<LocalDay, BadgeDayRecordInput>();
  for (const record of dayRecords) {
    const validDate = parseLocalDay(record.date);
    byDate.set(validDate, {
      date: validDate,
      due: record.due,
      done: record.done,
      perfect: record.perfect
    });
  }

  const perfectDaysByWeekStart = new Map<LocalDay, Set<LocalDay>>();
  for (const record of byDate.values()) {
    if (record.due <= 0 || record.perfect !== true || record.done !== record.due) {
      continue;
    }
    const weekStart = getMondaySundayWeek(record.date)[0].date;
    let dates = perfectDaysByWeekStart.get(weekStart);
    if (!dates) {
      dates = new Set<LocalDay>();
      perfectDaysByWeekStart.set(weekStart, dates);
    }
    dates.add(record.date);
    if (dates.size >= ALL_WEEK_PERFECT_DAYS) {
      return true;
    }
  }

  return false;
}

function isAlreadyEarned(existingBadges: Readonly<Record<string, string>>, key: BadgeKey): boolean {
  return (
    Object.prototype.hasOwnProperty.call(existingBadges, key) &&
    typeof existingBadges[key] === 'string' &&
    existingBadges[key].length > 0
  );
}

/**
 * Evaluates which Badges are newly earned for a Kid.
 * Strictly monotonic: returns ONLY badge keys not already in `existingBadges`,
 * and never revokes an already-earned Badge.
 */
export function evaluateNewBadges(input: EvaluateNewBadgesInput): BadgeKey[] {
  const newlyEarned: BadgeKey[] = [];

  for (const definition of BADGE_CATALOG) {
    const key = definition.key;
    if (isAlreadyEarned(input.existingBadges, key)) {
      continue;
    }

    switch (key) {
      case 'first_dollar': {
        const earningsCents =
          input.lifetimeEarningsCents ??
          (input.ledgerEntries !== undefined
            ? computeLifetimeEarningsCents(input.ledgerEntries)
            : undefined);
        if (earningsCents !== undefined && earningsCents >= FIRST_DOLLAR_THRESHOLD_CENTS) {
          newlyEarned.push(key);
        }
        break;
      }
      case 'streak_5': {
        if (
          input.streak !== undefined &&
          Math.max(input.streak.current, input.streak.best) >= STREAK_5_THRESHOLD_DAYS
        ) {
          newlyEarned.push(key);
        }
        break;
      }
      case 'streak_7': {
        if (
          input.streak !== undefined &&
          Math.max(input.streak.current, input.streak.best) >= STREAK_7_THRESHOLD_DAYS
        ) {
          newlyEarned.push(key);
        }
        break;
      }
      case 'super_saver': {
        const goalsTotalCents =
          input.activeGoalsTotalCents ??
          (input.goals !== undefined ? computeActiveGoalsTotalCents(input.goals) : undefined);
        if (goalsTotalCents !== undefined && goalsTotalCents >= SUPER_SAVER_THRESHOLD_CENTS) {
          newlyEarned.push(key);
        }
        break;
      }
      case 'early_bird': {
        if (
          input.submittedChoreTimestamps !== undefined &&
          input.submittedChoreTimestamps.length > 0 &&
          input.timezone !== undefined
        ) {
          const tz = input.timezone;
          const qualified = input.submittedChoreTimestamps.some((ts) =>
            isBeforeEarlyBirdCutoff(ts, tz)
          );
          if (qualified) {
            newlyEarned.push(key);
          }
        }
        break;
      }
      case 'all_week': {
        if (input.dayRecords !== undefined && hasPerfectMondaySundayWeek(input.dayRecords)) {
          newlyEarned.push(key);
        }
        break;
      }
      default:
        assertNever(key);
    }
  }

  return newlyEarned;
}
