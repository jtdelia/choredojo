import { assertValidIcon } from '../../icons';

export const HABIT_NAME_MIN_LENGTH = 1;
export const HABIT_NAME_MAX_LENGTH = 60;
export const MAX_HABITS_PER_KID = 6;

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
