import { makeAllowanceLedgerId, makePenaltyLedgerId } from './ledger';
import {
  addLocalDays,
  compareLocalDays,
  getLocalDayWeekday,
  parseLocalDay,
  toLocalDay,
  type LocalDay
} from './local-day';
import { assertCents } from './money';
import type { Weekday } from './presets';
import {
  computeKidChoreDayState,
  isChoreDueOnDay,
  makeCompletionId,
  resolveChoreAssignmentForDay,
  type ChoreScheduleInput,
  type CompletionLike
} from './schedule';

export { makeAllowanceLedgerId, makePenaltyLedgerId };

export const ROLLOVER_JOB_STEPS = ['days', 'penalties', 'progression', 'allowance'] as const;
export type RolloverJobStep = (typeof ROLLOVER_JOB_STEPS)[number];

export type DayRecordItemSource = 'chore' | 'habit';
export type DayRecordItemOutcome = 'done' | 'missed' | 'taken_by_sibling';

export interface DayRecordItem {
  source: DayRecordItemSource;
  id: string;
  name: string;
  outcome: DayRecordItemOutcome;
  rewardCents?: number;
  penaltyCents?: number;
}

export interface DayRecord {
  id: string;
  kidId: string;
  date: LocalDay;
  items: DayRecordItem[];
  due: number;
  done: number;
  perfect: boolean;
  missedCents: number;
}

export interface RolloverAllowanceInput {
  cents: number;
  payday?: Weekday;
}

export interface RolloverKidInput {
  id: string;
  name: string;
  habitIds: readonly string[];
  allowance: RolloverAllowanceInput;
  spendableCents: number;
  allowNegative: boolean;
}

export type RolloverChoreInput = ChoreScheduleInput;
export type RolloverCompletionInput = CompletionLike;

export interface RolloverHabitInput {
  id: string;
  name: string;
  archivedAt?: string;
}

export interface RolloverHabitCheckInput {
  kidId: string;
  habitId: string;
  date: LocalDay;
}

export interface UnprocessedEndedDaysInput {
  today: LocalDay;
  timezone: string;
  lastRolledOverDate?: LocalDay;
  familyCreatedAt?: string;
}

export interface ComputeKidDayRecordInput {
  kid: RolloverKidInput;
  date: LocalDay;
  chores: readonly RolloverChoreInput[];
  completions: readonly RolloverCompletionInput[];
  habits: readonly RolloverHabitInput[];
  habitChecks: readonly RolloverHabitCheckInput[];
}

export interface ComputeMissedPenaltiesInput {
  date: LocalDay;
  chores: readonly RolloverChoreInput[];
  completions: readonly RolloverCompletionInput[];
  activeKids: readonly RolloverKidInput[];
}

export interface MissedOneTimePenalty {
  ledgerId: string;
  choreId: string;
  choreName: string;
  kidId: string;
  date: LocalDay;
  penaltyCents: number;
}

export interface ComputePaydayAllowancesInput {
  newDay: LocalDay;
  activeKids: readonly RolloverKidInput[];
}

export interface PaydayAllowancePayment {
  ledgerId: string;
  kidId: string;
  date: LocalDay;
  amountCents: number;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected rollover variant: ${String(value)}`);
}

function requireNonEmptyId(value: string, label: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed.length === 0) {
    throw new RangeError(`${label} must be a non-empty string.`);
  }
  return trimmed;
}

export function isValidRolloverJobStep(value: unknown): value is RolloverJobStep {
  return typeof value === 'string' && (ROLLOVER_JOB_STEPS as readonly string[]).includes(value);
}

export function makeDayRecordId(kidId: string, date: LocalDay): string {
  const validKidId = requireNonEmptyId(kidId, 'kidId');
  const validDate = parseLocalDay(date);
  return `${validKidId}_${validDate}`;
}

export function makeJobRunId(step: RolloverJobStep, date: LocalDay): string {
  if (!isValidRolloverJobStep(step)) {
    throw new RangeError(`Invalid rollover job step "${String(step)}".`);
  }
  const validDate = parseLocalDay(date);
  return `${step}_${validDate}`;
}

/**
 * Returns every ended Local day strictly after `lastRolledOverDate`
 * (or starting from `familyCreatedAt`'s Local day when `lastRolledOverDate` is unset)
 * through `yesterday(today)`, ordered oldest first.
 *
 * Uses pure LocalDay calendar math, so DST transitions (23h / 25h days) and
 * timezone changes never skip or repeat days.
 */
export function computeUnprocessedEndedDays(input: UnprocessedEndedDaysInput): LocalDay[] {
  const validToday = parseLocalDay(input.today);
  const yesterday = addLocalDays(validToday, -1);

  let anchor: LocalDay | null = null;
  if (input.lastRolledOverDate !== undefined) {
    anchor = parseLocalDay(input.lastRolledOverDate);
  } else if (typeof input.familyCreatedAt === 'string' && input.familyCreatedAt.trim() !== '') {
    const createdInstant = new Date(input.familyCreatedAt);
    if (!Number.isNaN(createdInstant.getTime())) {
      const createdLocalDay = toLocalDay(createdInstant, input.timezone);
      anchor = addLocalDays(createdLocalDay, -1);
    }
  }

  if (anchor === null || compareLocalDays(anchor, yesterday) >= 0) {
    return [];
  }

  const endedDays: LocalDay[] = [];
  let cursor = addLocalDays(anchor, 1);
  while (compareLocalDays(cursor, yesterday) <= 0) {
    endedDays.push(cursor);
    cursor = addLocalDays(cursor, 1);
  }

  return endedDays;
}

export interface DayRecordTotals {
  due: number;
  done: number;
  perfect: boolean;
  missedCents: number;
}

export function recomputeDayRecordTotals(items: readonly DayRecordItem[]): DayRecordTotals {
  let due = 0;
  let done = 0;
  let missedCents = 0;
  for (const item of items) {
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
    due,
    done,
    perfect: due > 0 && done === due,
    missedCents
  };
}

export function computeKidDayRecord(input: ComputeKidDayRecordInput): DayRecord {
  const validDate = parseLocalDay(input.date);
  const kidId = requireNonEmptyId(input.kid.id, 'kidId');

  const completionById = new Map<string, RolloverCompletionInput>();
  for (const completion of input.completions) {
    if (completion.date === validDate) {
      completionById.set(completion.id, completion);
    }
  }

  const choreItems: DayRecordItem[] = [];

  const sortedChores = [...input.chores].sort(
    (a, b) => a.name.localeCompare(b.name, 'en-US') || a.id.localeCompare(b.id)
  );

  for (const chore of sortedChores) {
    const effective = resolveChoreAssignmentForDay(chore, validDate);
    const expectedCompletionId = makeCompletionId({
      choreId: chore.id,
      mode: effective.mode,
      kidId,
      date: validDate
    });
    const matchingCompletion = completionById.get(expectedCompletionId) ?? null;
    const state = computeKidChoreDayState(chore, kidId, validDate, matchingCompletion);
    if (!state) {
      continue;
    }

    let outcome: DayRecordItemOutcome;
    let rewardCents = chore.rewardCents;

    switch (state.status) {
      case 'pending':
      case 'approved':
        outcome = 'done';
        rewardCents = state.rewardCents;
        break;
      case 'due':
      case 'sent_back':
        outcome = 'missed';
        break;
      case 'taken_by_sibling':
        outcome = 'taken_by_sibling';
        break;
      default:
        assertNever(state);
    }

    const item: DayRecordItem = {
      source: 'chore',
      id: chore.id,
      name: chore.name,
      outcome,
      rewardCents
    };
    if (chore.repeat === 'once' && chore.penaltyCents !== undefined && chore.penaltyCents > 0) {
      item.penaltyCents = chore.penaltyCents;
    }
    choreItems.push(item);
  }

  const activeHabitById = new Map<string, RolloverHabitInput>();
  for (const habit of input.habits) {
    if (habit.archivedAt === undefined || habit.archivedAt === '') {
      activeHabitById.set(habit.id, habit);
    }
  }

  const checkedHabitIds = new Set<string>();
  for (const check of input.habitChecks) {
    if (check.kidId === kidId && check.date === validDate) {
      checkedHabitIds.add(check.habitId);
    }
  }

  const habitItems: DayRecordItem[] = [];
  for (const habitId of input.kid.habitIds) {
    const habit = activeHabitById.get(habitId);
    if (!habit) {
      continue;
    }
    const isChecked = checkedHabitIds.has(habit.id);
    habitItems.push({
      source: 'habit',
      id: habit.id,
      name: habit.name,
      outcome: isChecked ? 'done' : 'missed'
    });
  }

  const items = [...choreItems, ...habitItems];
  const totals = recomputeDayRecordTotals(items);

  return {
    id: makeDayRecordId(kidId, validDate),
    kidId,
    date: validDate,
    items,
    ...totals
  };
}

/**
 * Updates a frozen DayRecord when a past-day Chore completion is sent back
 * (switching that Chore item from `done` to `missed` and recomputing totals).
 * Returns `null` if no matching `done` chore item exists in the record.
 */
export function recomputeDayRecordAfterChoreMissed(
  record: DayRecord,
  choreId: string,
  fallbackRewardCents?: number
): DayRecord | null {
  let changed = false;
  const nextItems = record.items.map((item) => {
    if (item.source === 'chore' && item.id === choreId && item.outcome === 'done') {
      changed = true;
      const updatedItem: DayRecordItem = {
        ...item,
        outcome: 'missed'
      };
      if (updatedItem.rewardCents === undefined && fallbackRewardCents !== undefined) {
        updatedItem.rewardCents = fallbackRewardCents;
      }
      return updatedItem;
    }
    return item;
  });

  if (!changed) {
    return null;
  }

  return {
    ...record,
    items: nextItems,
    ...recomputeDayRecordTotals(nextItems)
  };
}

export function computePenaltyChargeCents(params: {
  penaltyCents: number;
  spendableCents: number;
  allowNegative: boolean;
}): number {
  assertCents(params.penaltyCents);
  assertCents(params.spendableCents);
  if (params.penaltyCents <= 0) {
    return 0;
  }
  if (params.allowNegative) {
    return params.penaltyCents;
  }
  return Math.min(params.penaltyCents, Math.max(0, params.spendableCents));
}

export function computeMissedOneTimePenalties(
  input: ComputeMissedPenaltiesInput
): MissedOneTimePenalty[] {
  const validDate = parseLocalDay(input.date);
  const activeKidIds = new Set(input.activeKids.map((kid) => kid.id));

  const completionsOnDate = input.completions.filter((c) => c.date === validDate);
  const penalties: MissedOneTimePenalty[] = [];

  for (const chore of input.chores) {
    if (chore.repeat !== 'once') {
      continue;
    }
    if (!isChoreDueOnDay(chore, validDate)) {
      continue;
    }
    if (chore.penaltyCents === undefined || chore.penaltyCents <= 0) {
      continue;
    }
    assertCents(chore.penaltyCents);

    const effective = resolveChoreAssignmentForDay(chore, validDate);
    const assignedActiveKidIds = effective.kidIds.filter((id) => activeKidIds.has(id));
    if (assignedActiveKidIds.length === 0) {
      continue;
    }

    const doneCompletions = completionsOnDate.filter(
      (c) => c.choreId === chore.id && (c.status === 'pending' || c.status === 'approved')
    );

    switch (effective.mode) {
      case 'each': {
        const doneKidIds = new Set(doneCompletions.map((c) => c.kidId));
        for (const kidId of assignedActiveKidIds) {
          if (!doneKidIds.has(kidId)) {
            penalties.push({
              ledgerId: makePenaltyLedgerId(chore.id, kidId, validDate),
              choreId: chore.id,
              choreName: chore.name,
              kidId,
              date: validDate,
              penaltyCents: chore.penaltyCents
            });
          }
        }
        break;
      }
      case 'race': {
        if (doneCompletions.length === 0) {
          for (const kidId of assignedActiveKidIds) {
            penalties.push({
              ledgerId: makePenaltyLedgerId(chore.id, kidId, validDate),
              choreId: chore.id,
              choreName: chore.name,
              kidId,
              date: validDate,
              penaltyCents: chore.penaltyCents
            });
          }
        }
        break;
      }
      default:
        assertNever(effective.mode);
    }
  }

  return penalties;
}

export function computePaydayAllowances(
  input: ComputePaydayAllowancesInput
): PaydayAllowancePayment[] {
  const validNewDay = parseLocalDay(input.newDay);
  const weekday = getLocalDayWeekday(validNewDay);
  const payments: PaydayAllowancePayment[] = [];

  for (const kid of input.activeKids) {
    const cents = kid.allowance.cents;
    const payday = kid.allowance.payday;
    if (cents > 0 && payday !== undefined && payday === weekday) {
      assertCents(cents);
      payments.push({
        ledgerId: makeAllowanceLedgerId(kid.id, validNewDay),
        kidId: kid.id,
        date: validNewDay,
        amountCents: cents
      });
    }
  }

  return payments;
}
