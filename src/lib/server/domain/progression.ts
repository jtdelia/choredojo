import {
  assertValidBeltLadder,
  BELT_IDS,
  computeBeltForPerfectDays,
  DEFAULT_BELT_LADDER,
  isValidBeltId,
  type BeltId,
  type BeltLadder
} from './belts';
import { getMondaySundayWeek, type WeekDayTemporalStatus } from './habits';
import type { LedgerEntryKind } from './ledger';
import { compareLocalDays, parseLocalDay, toLocalDay, type LocalDay } from './local-day';
import type { Weekday } from './presets';
import type { DayRecord, DayRecordItem } from './rollover';

export interface BeltProgressInfo {
  belt: BeltId;
  beltName: string;
  beltIndex: number;
  perfectDays: number;
  currentBeltMinDays: number;
  nextBelt: BeltId | null;
  nextBeltName: string | null;
  nextBeltMinDays: number | null;
  daysToNextBelt: number;
  progressRatio: number;
  progressPct: number;
}

export interface ComputeKidProgressionInput {
  dayRecords: readonly Pick<DayRecord, 'date' | 'due' | 'done' | 'perfect'>[];
  currentBelt: BeltId;
  beltLadder: BeltLadder;
}

export interface KidProgressionResult {
  perfectDays: number;
  streak: {
    current: number;
    best: number;
  };
  belt: BeltId;
  promoted: boolean;
  previousBelt: BeltId;
  beltProgress: BeltProgressInfo;
}

export interface HabitToggleDayUpdateInput {
  habitId: string;
  habitName: string;
  checked: boolean;
}

export interface EarningLedgerEntryInput {
  kind: LedgerEntryKind;
  amountCents: number;
}

export interface WeeklyLedgerEntryInput extends EarningLedgerEntryInput {
  at: string;
}

export interface WeeklyEarningsDayBucket {
  date: LocalDay;
  weekday: Weekday;
  shortLabel: string;
  dayNumber: number;
  status: WeekDayTemporalStatus;
  earnedCents: number;
  missedCents: number;
  perfect: boolean | null;
}

export interface WeeklyProgressSummary {
  weekStart: LocalDay;
  weekEnd: LocalDay;
  days: WeeklyEarningsDayBucket[];
  totalEarnedCents: number;
  maxDayEarnedCents: number;
  missedCents: number;
}

export interface ComputeWeeklyProgressSummaryInput {
  today: LocalDay;
  timezone: string;
  ledgerEntries: readonly WeeklyLedgerEntryInput[];
  dayRecords: readonly Pick<DayRecord, 'date' | 'due' | 'perfect' | 'missedCents'>[];
}

function assertNever(value: never): never {
  throw new Error(`Unexpected progression variant: ${String(value)}`);
}

export function makeBeltCelebrationId(kidId: string, belt: BeltId): string {
  const validKidId = typeof kidId === 'string' ? kidId.trim() : '';
  if (validKidId.length === 0) {
    throw new RangeError('kidId must be a non-empty string.');
  }
  if (!isValidBeltId(belt)) {
    throw new RangeError(`Invalid belt id "${String(belt)}".`);
  }
  return `belt_${validKidId}_${belt}`;
}

export function computeBeltProgressInfo(
  belt: BeltId,
  perfectDays: number,
  ladder: BeltLadder = DEFAULT_BELT_LADDER
): BeltProgressInfo {
  const effectiveLadder = ladder.length > 0 ? ladder : DEFAULT_BELT_LADDER;
  assertValidBeltLadder(effectiveLadder);
  if (typeof perfectDays !== 'number' || !Number.isSafeInteger(perfectDays) || perfectDays < 0) {
    throw new RangeError(
      `perfectDays must be a non-negative integer, received ${String(perfectDays)}.`
    );
  }

  const foundIndex = effectiveLadder.findIndex((step) => step.id === belt);
  const currentIndex = foundIndex >= 0 ? foundIndex : 0;
  const currentStep = effectiveLadder[currentIndex];
  const nextStep = effectiveLadder[currentIndex + 1] ?? null;

  if (!nextStep) {
    return {
      belt: currentStep.id,
      beltName: currentStep.name,
      beltIndex: currentIndex,
      perfectDays,
      currentBeltMinDays: currentStep.minPerfectDays,
      nextBelt: null,
      nextBeltName: null,
      nextBeltMinDays: null,
      daysToNextBelt: 0,
      progressRatio: 1,
      progressPct: 100
    };
  }

  const daysToNextBelt = Math.max(0, nextStep.minPerfectDays - perfectDays);
  const span = Math.max(1, nextStep.minPerfectDays - currentStep.minPerfectDays);
  const earnedInTier = Math.max(0, perfectDays - currentStep.minPerfectDays);
  const progressRatio = Math.min(1, Math.max(0, earnedInTier / span));

  return {
    belt: currentStep.id,
    beltName: currentStep.name,
    beltIndex: currentIndex,
    perfectDays,
    currentBeltMinDays: currentStep.minPerfectDays,
    nextBelt: nextStep.id,
    nextBeltName: nextStep.name,
    nextBeltMinDays: nextStep.minPerfectDays,
    daysToNextBelt,
    progressRatio,
    progressPct: Math.round(progressRatio * 100)
  };
}

export function computeKidProgression(input: ComputeKidProgressionInput): KidProgressionResult {
  const effectiveLadder = input.beltLadder.length > 0 ? input.beltLadder : DEFAULT_BELT_LADDER;
  assertValidBeltLadder(effectiveLadder);

  // Deduplicate by date (keeping the latest occurrence) and sort chronologically.
  const byDate = new Map<LocalDay, Pick<DayRecord, 'date' | 'due' | 'done' | 'perfect'>>();
  for (const record of input.dayRecords) {
    const validDate = parseLocalDay(record.date);
    byDate.set(validDate, {
      date: validDate,
      due: record.due,
      done: record.done,
      perfect: record.perfect
    });
  }

  const sorted = Array.from(byDate.values()).sort((a, b) => compareLocalDays(a.date, b.date));

  let perfectDays = 0;
  let currentStreak = 0;
  let bestStreak = 0;

  for (const day of sorted) {
    // Nothing-due days are strictly neutral: neither count nor break the Streak.
    if (day.due <= 0) {
      continue;
    }

    const isPerfect = day.perfect === true && day.done === day.due;
    if (isPerfect) {
      perfectDays += 1;
      currentStreak += 1;
      if (currentStreak > bestStreak) {
        bestStreak = currentStreak;
      }
    } else {
      currentStreak = 0;
    }
  }

  const previousBelt = input.currentBelt;
  const belt = computeBeltForPerfectDays(perfectDays, effectiveLadder, previousBelt);
  const promoted = BELT_IDS.indexOf(belt) > BELT_IDS.indexOf(previousBelt);
  const beltProgress = computeBeltProgressInfo(belt, perfectDays, effectiveLadder);

  return {
    perfectDays,
    streak: {
      current: currentStreak,
      best: bestStreak
    },
    belt,
    promoted,
    previousBelt,
    beltProgress
  };
}

/**
 * Recomputes a frozen DayRecord when a Parent toggles a past Habit day in the week grid.
 * Returns `null` if the toggle produces no change to the record.
 */
export function recomputeDayRecordAfterHabitToggle(
  record: DayRecord,
  input: HabitToggleDayUpdateInput
): DayRecord | null {
  const targetOutcome = input.checked ? 'done' : 'missed';
  let found = false;
  let changed = false;

  const nextItems: DayRecordItem[] = record.items.map((item) => {
    if (item.source === 'habit' && item.id === input.habitId) {
      found = true;
      if (item.outcome !== targetOutcome) {
        changed = true;
        return {
          ...item,
          outcome: targetOutcome
        };
      }
    }
    return item;
  });

  if (!found) {
    if (!input.checked) {
      return null;
    }
    changed = true;
    nextItems.push({
      source: 'habit',
      id: input.habitId,
      name: input.habitName,
      outcome: 'done'
    });
  }

  if (!changed) {
    return null;
  }

  let due = 0;
  let done = 0;
  let missedCents = 0;
  for (const item of nextItems) {
    switch (item.outcome) {
      case 'done':
        due += 1;
        done += 1;
        break;
      case 'missed':
        due += 1;
        if (item.source === 'chore' && item.rewardCents !== undefined) {
          missedCents += item.rewardCents;
        }
        break;
      case 'taken_by_sibling':
        break;
      default:
        assertNever(item.outcome);
    }
  }

  return {
    ...record,
    items: nextItems,
    due,
    done,
    perfect: due > 0 && done === due,
    missedCents
  };
}

export function isEarningLedgerEntry(entry: EarningLedgerEntryInput): boolean {
  const kind: LedgerEntryKind = entry.kind;
  switch (kind) {
    case 'chore_reward':
    case 'request_reward':
    case 'allowance':
    case 'parent_adjustment':
      return entry.amountCents > 0;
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

export function computeWeeklyProgressSummary(
  input: ComputeWeeklyProgressSummaryInput
): WeeklyProgressSummary {
  const validToday = parseLocalDay(input.today);
  const weekDays = getMondaySundayWeek(validToday);
  const weekStart = weekDays[0].date;
  const weekEnd = weekDays[6].date;

  const bucketsByDate = new Map<LocalDay, WeeklyEarningsDayBucket>();
  const days: WeeklyEarningsDayBucket[] = weekDays.map((day) => {
    const bucket: WeeklyEarningsDayBucket = {
      date: day.date,
      weekday: day.weekday,
      shortLabel: day.shortLabel,
      dayNumber: day.dayNumber,
      status: day.status,
      earnedCents: 0,
      missedCents: 0,
      perfect: null
    };
    bucketsByDate.set(day.date, bucket);
    return bucket;
  });

  let totalEarnedCents = 0;
  for (const entry of input.ledgerEntries) {
    if (!isEarningLedgerEntry(entry)) {
      continue;
    }
    const instant = new Date(entry.at);
    if (Number.isNaN(instant.getTime())) {
      continue;
    }
    const entryDay = toLocalDay(instant, input.timezone);
    const bucket = bucketsByDate.get(entryDay);
    if (!bucket) {
      continue;
    }
    bucket.earnedCents += entry.amountCents;
    totalEarnedCents += entry.amountCents;
  }

  let missedCents = 0;
  for (const record of input.dayRecords) {
    const bucket = bucketsByDate.get(parseLocalDay(record.date));
    if (!bucket) {
      continue;
    }
    bucket.missedCents = record.missedCents;
    bucket.perfect = record.due > 0 ? record.perfect : null;
    missedCents += record.missedCents;
  }

  let maxDayEarnedCents = 0;
  for (const bucket of days) {
    if (bucket.earnedCents > maxDayEarnedCents) {
      maxDayEarnedCents = bucket.earnedCents;
    }
  }

  return {
    weekStart,
    weekEnd,
    days,
    totalEarnedCents,
    maxDayEarnedCents,
    missedCents
  };
}
