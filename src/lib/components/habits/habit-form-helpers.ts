import { isValidIcon } from '$lib/icons';

export const HABIT_NAME_MAX_LENGTH = 60;
export const MAX_HABITS_PER_KID = 6;

export interface ParsedHabitCreateInput {
  name: string;
  icon: string;
}

export interface ParsedKidHabitsInput {
  kidId: string;
  habitIds: string[];
}

export interface ParsedParentHabitCheckInput {
  kidId: string;
  habitId: string;
  date: string;
  checked: boolean;
}

function readStringField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function readStringArray(formData: FormData, key: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of formData.getAll(key)) {
    if (typeof entry !== 'string') {
      continue;
    }
    const trimmed = entry.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

export function parseHabitCreateFormData(
  formData: FormData
): { ok: true; input: ParsedHabitCreateInput } | { ok: false; error: string } {
  const name = readStringField(formData, 'name').trim();
  if (name.length === 0) {
    return { ok: false, error: 'Habit name is required.' };
  }
  if (name.length > HABIT_NAME_MAX_LENGTH) {
    return {
      ok: false,
      error: `Habit name must be ${HABIT_NAME_MAX_LENGTH} characters or fewer.`
    };
  }

  const icon = readStringField(formData, 'icon').trim();
  if (!isValidIcon(icon)) {
    return { ok: false, error: 'Icon must be a curated icon ID or a single emoji.' };
  }

  return { ok: true, input: { name, icon } };
}

export function parseKidHabitsFormData(
  formData: FormData
): { ok: true; input: ParsedKidHabitsInput } | { ok: false; error: string } {
  const kidId = readStringField(formData, 'kidId').trim();
  if (kidId.length === 0) {
    return { ok: false, error: 'Kid is required.' };
  }

  const habitIds = readStringArray(formData, 'habitIds');
  if (habitIds.length > MAX_HABITS_PER_KID) {
    return {
      ok: false,
      error: `A kid can have at most ${MAX_HABITS_PER_KID} habits.`
    };
  }

  return { ok: true, input: { kidId, habitIds } };
}

export function toggleKidHabitSelection(
  currentHabitIds: readonly string[],
  habitId: string
): { habitIds: string[]; limitReached: boolean } {
  if (currentHabitIds.includes(habitId)) {
    return {
      habitIds: currentHabitIds.filter((id) => id !== habitId),
      limitReached: false
    };
  }
  if (currentHabitIds.length >= MAX_HABITS_PER_KID) {
    return {
      habitIds: [...currentHabitIds],
      limitReached: true
    };
  }
  return {
    habitIds: [...currentHabitIds, habitId],
    limitReached: false
  };
}

export function parseParentHabitCheckFormData(
  formData: FormData
): { ok: true; input: ParsedParentHabitCheckInput } | { ok: false; error: string } {
  const kidId = readStringField(formData, 'kidId').trim();
  if (kidId.length === 0) {
    return { ok: false, error: 'Kid is required.' };
  }

  const habitId = readStringField(formData, 'habitId').trim();
  if (habitId.length === 0) {
    return { ok: false, error: 'Habit is required.' };
  }

  const date = readStringField(formData, 'date').trim();
  if (date.length === 0) {
    return { ok: false, error: 'Date is required.' };
  }

  const rawChecked = readStringField(formData, 'checked').trim().toLowerCase();
  let checked: boolean;
  if (rawChecked === 'true' || rawChecked === '1' || rawChecked === 'on') {
    checked = true;
  } else if (rawChecked === 'false' || rawChecked === '0' || rawChecked === 'off') {
    checked = false;
  } else {
    return { ok: false, error: 'Checked state must be true or false.' };
  }

  return {
    ok: true,
    input: { kidId, habitId, date, checked }
  };
}
