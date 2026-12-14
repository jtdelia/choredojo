import { assertValidIcon } from '../../icons';
import {
  addLocalDays,
  compareLocalDays,
  getLocalDayWeekday,
  parseLocalDay,
  type LocalDay
} from './local-day';
import type { Weekday } from './presets';

export const HABIT_NAME_MIN_LENGTH = 1;
export const HABIT_NAME_MAX_LENGTH = 60;
export const MAX_HABITS_PER_KID = 6;

export type WeekDayTemporalStatus = 'past' | 'today' | 'future';

export interface HabitWeekDay {
  date: LocalDay;
  weekday: Weekday;
  shortLabel: string;
  dayNumber: number;
  status: WeekDayTemporalStatus;
  editable: boolean;
}

export interface HabitWeekDateClassification {
  inCurrentWeek: boolean;
  status: WeekDayTemporalStatus;
  editable: boolean;
  weekStart: LocalDay;
  weekEnd: LocalDay;
}

const WEEKDAY_SHORT_LABELS: Readonly<Record<Weekday, string>> = Object.freeze({
  0: 'Sun',
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat'
});

export interface HabitValidationInput {
  name: string;
  icon: string;
}

export interface ValidatedHabitFields {
  name: string;
  icon: string;
}

export function validateHabitInput(input: HabitValidationInput): ValidatedHabitFields {
  if (typeof input.name !== 'string') {
    throw new RangeError('Habit name is required.');
  }
  const name = input.name.trim();
  if (name.length < HABIT_NAME_MIN_LENGTH) {
    throw new RangeError('Habit name is required.');
  }
  if (name.length > HABIT_NAME_MAX_LENGTH) {
    throw new RangeError(`Habit name must be ${HABIT_NAME_MAX_LENGTH} characters or fewer.`);
  }

  const icon = assertValidIcon(input.icon);
  return { name, icon };
}

export function validateKidHabitIds(habitIds: readonly string[]): string[] {
  if (!Array.isArray(habitIds)) {
    throw new RangeError('Habit IDs must be an array.');
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const rawId of habitIds) {
    if (typeof rawId !== 'string' || rawId.trim().length === 0) {
      throw new RangeError('Habit IDs must be non-empty strings.');
    }
    const id = rawId.trim();
    if (!seen.has(id)) {
      seen.add(id);
      normalized.push(id);
    }
  }
  if (normalized.length > MAX_HABITS_PER_KID) {
    throw new RangeError(`A kid can have at most ${MAX_HABITS_PER_KID} habits.`);
  }
  return normalized;
}

export function makeHabitCheckId(kidId: string, habitId: string, date: LocalDay): string {
  const validKidId = typeof kidId === 'string' ? kidId.trim() : '';
  if (validKidId.length === 0) {
    throw new RangeError('Kid ID is required.');
  }
  const validHabitId = typeof habitId === 'string' ? habitId.trim() : '';
  if (validHabitId.length === 0) {
    throw new RangeError('Habit ID is required.');
  }
  const validDate = parseLocalDay(date);
  return `${validKidId}_${validHabitId}_${validDate}`;
}

function getMondayOfWeek(day: LocalDay): LocalDay {
  const weekday = getLocalDayWeekday(day);
  const daysSinceMonday = (weekday + 6) % 7;
  return addLocalDays(day, -daysSinceMonday);
}

function temporalStatus(date: LocalDay, today: LocalDay): WeekDayTemporalStatus {
  const cmp = compareLocalDays(date, today);
  if (cmp < 0) {
    return 'past';
  }
  if (cmp > 0) {
    return 'future';
  }
  return 'today';
}

export function getMondaySundayWeek(today: LocalDay): HabitWeekDay[] {
  const validToday = parseLocalDay(today);
  const monday = getMondayOfWeek(validToday);
  const days: HabitWeekDay[] = [];

  for (let offset = 0; offset < 7; offset += 1) {
    const date = addLocalDays(monday, offset);
    const weekday = getLocalDayWeekday(date);
    const status = temporalStatus(date, validToday);
    days.push({
      date,
      weekday,
      shortLabel: WEEKDAY_SHORT_LABELS[weekday],
      dayNumber: Number.parseInt(date.slice(8, 10), 10),
      status,
      editable: status !== 'future'
    });
  }

  return days;
}

export function classifyHabitWeekDate(
  date: LocalDay,
  today: LocalDay
): HabitWeekDateClassification {
  const validDate = parseLocalDay(date);
  const validToday = parseLocalDay(today);
  const weekStart = getMondayOfWeek(validToday);
  const weekEnd = addLocalDays(weekStart, 6);
  const inCurrentWeek =
    compareLocalDays(validDate, weekStart) >= 0 && compareLocalDays(validDate, weekEnd) <= 0;
  const status = temporalStatus(validDate, validToday);

  return {
    inCurrentWeek,
    status,
    editable: inCurrentWeek && status !== 'future',
    weekStart,
    weekEnd
  };
}
