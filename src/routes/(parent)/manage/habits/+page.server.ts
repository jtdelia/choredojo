import { error as httpError, fail, redirect } from '@sveltejs/kit';
import {
  parseChoreCreateFormData,
  type ParsedChoreCreateInput
} from '$lib/components/chores/chore-form-helpers';
import {
  parseHabitCreateFormData,
  parseKidHabitsFormData,
  parseParentHabitCheckFormData
} from '$lib/components/habits/habit-form-helpers';
import { parseLocalDay, type LocalDay } from '$lib/server/domain';
import {
  FamilyServiceError,
  getFamilyService,
  type ChoreFormInput
} from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus, safeErrorCode } from '$lib/server/http-errors';
import type { Actions, PageServerLoad } from './$types';

type HabitActionName =
  'createHabit' | 'archiveHabit' | 'setKidHabits' | 'toggleHabitCheck' | 'createChore';

function readStringField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function parseOptionalLocalDay(
  raw: string | undefined,
  label: string
): { ok: true; value: LocalDay | undefined } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  try {
    return { ok: true, value: parseLocalDay(raw) };
  } catch {
    return { ok: false, error: `${label} must be a valid calendar date (YYYY-MM-DD).` };
  }
}

function toServiceCreateChoreInput(
  input: ParsedChoreCreateInput
): { ok: true; value: ChoreFormInput } | { ok: false; error: string } {
  const startsOn = parseOptionalLocalDay(input.startsOn, 'Starts on');
  if (!startsOn.ok) return startsOn;
  const endsOn = parseOptionalLocalDay(input.endsOn, 'Ends on');
  if (!endsOn.ok) return endsOn;
  const onceOn = parseOptionalLocalDay(input.onceOn, 'On this date');
  if (!onceOn.ok) return onceOn;

  const result: ChoreFormInput = {
    name: input.name,
    icon: input.icon,
    rewardCents: input.rewardCents,
    mode: input.mode,
    kidIds: input.kidIds,
    repeat: input.repeat,
    days: input.days
  };
  if (startsOn.value !== undefined) result.startsOn = startsOn.value;
  if (endsOn.value !== undefined) result.endsOn = endsOn.value;
  if (onceOn.value !== undefined) result.onceOn = onceOn.value;
  if (input.penaltyCents !== undefined) result.penaltyCents = input.penaltyCents;
  return { ok: true, value: result };
}

function handleActionError(action: HabitActionName, err: unknown, extra?: Record<string, unknown>) {
  if (err instanceof FamilyServiceError) {
    return fail(familyServiceErrorToHttpStatus(err.code, err.authCode), {
      action,
      success: false as const,
      error: err.message,
      code: err.code,
      ...extra
    });
  }
  console.error('Habits action failed', { action, code: safeErrorCode(err) });
  return fail(500, {
    action,
    success: false as const,
    error: 'Something went wrong. Please try again.',
    ...extra
  });
}

export const load: PageServerLoad = async ({ locals, url }) => {
  const familyService = locals.familyService ?? getFamilyService();
  const kidId = url.searchParams.get('kid') ?? undefined;

  try {
    return await familyService.getParentHabitsView(locals.session, { kidId });
  } catch (err) {
    if (err instanceof FamilyServiceError) {
      if (err.code === 'unauthenticated' || err.code === 'auth_failed') {
        return redirect(303, '/login');
      }
      if (err.code === 'setup_required') {
        return redirect(303, '/setup');
      }
      return httpError(familyServiceErrorToHttpStatus(err.code, err.authCode), err.message);
    }
    throw err;
  }
};

export const actions: Actions = {
  createHabit: async ({ request, locals }) => {
    const formData = await request.formData();
    const parsed = parseHabitCreateFormData(formData);
    if (!parsed.ok) {
      return fail(400, {
        action: 'createHabit' as const,
        success: false as const,
        error: parsed.error
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const created = await familyService.createHabit(locals.session, parsed.input);
      return {
        action: 'createHabit' as const,
        success: true as const,
        message: `Added "${created.name}" to the family habit pool.`,
        habitId: created.id
      };
    } catch (err) {
      return handleActionError('createHabit', err);
    }
  },

  archiveHabit: async ({ request, locals }) => {
    const formData = await request.formData();
    const habitId = readStringField(formData, 'habitId').trim();
    if (habitId.length === 0) {
      return fail(400, {
        action: 'archiveHabit' as const,
        success: false as const,
        error: 'Habit ID is required.'
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const archived = await familyService.archiveHabit(locals.session, habitId);
      return {
        action: 'archiveHabit' as const,
        success: true as const,
        message: `Removed "${archived.name}" from the family habit pool.`,
        habitId: archived.id
      };
    } catch (err) {
      return handleActionError('archiveHabit', err, { habitId });
    }
  },

  setKidHabits: async ({ request, locals }) => {
    const formData = await request.formData();
    const parsed = parseKidHabitsFormData(formData);
    if (!parsed.ok) {
      return fail(400, {
        action: 'setKidHabits' as const,
        success: false as const,
        error: parsed.error
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const updated = await familyService.setKidHabits(
        locals.session,
        parsed.input.kidId,
        parsed.input.habitIds
      );
      return {
        action: 'setKidHabits' as const,
        success: true as const,
        message: `Saved ${updated.name}'s daily habits (${updated.habitIds.length}).`,
        kidId: updated.id,
        habitIds: updated.habitIds
      };
    } catch (err) {
      return handleActionError('setKidHabits', err, { kidId: parsed.input.kidId });
    }
  },

  toggleHabitCheck: async ({ request, locals }) => {
    const formData = await request.formData();
    const parsed = parseParentHabitCheckFormData(formData);
    if (!parsed.ok) {
      return fail(400, {
        action: 'toggleHabitCheck' as const,
        success: false as const,
        error: parsed.error
      });
    }

    let validDate: LocalDay;
    try {
      validDate = parseLocalDay(parsed.input.date);
    } catch {
      return fail(400, {
        action: 'toggleHabitCheck' as const,
        success: false as const,
        error: 'Date must be a valid calendar date (YYYY-MM-DD).'
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const result = await familyService.toggleParentHabitCheck(
        locals.session,
        parsed.input.kidId,
        parsed.input.habitId,
        validDate,
        parsed.input.checked
      );
      return {
        action: 'toggleHabitCheck' as const,
        success: true as const,
        result
      };
    } catch (err) {
      return handleActionError('toggleHabitCheck', err, {
        kidId: parsed.input.kidId,
        habitId: parsed.input.habitId,
        date: parsed.input.date
      });
    }
  },

  createChore: async ({ request, locals }) => {
    const formData = await request.formData();
    const parsed = parseChoreCreateFormData(formData);
    if (!parsed.ok) {
      return fail(400, {
        action: 'createChore' as const,
        success: false as const,
        error: parsed.error
      });
    }
    const serviceInput = toServiceCreateChoreInput(parsed.input);
    if (!serviceInput.ok) {
      return fail(400, {
        action: 'createChore' as const,
        success: false as const,
        error: serviceInput.error
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const created = await familyService.createChore(locals.session, serviceInput.value);
      return {
        action: 'createChore' as const,
        success: true as const,
        message: `Turned habit into chore "${created.name}".`,
        choreId: created.id
      };
    } catch (err) {
      return handleActionError('createChore', err);
    }
  }
};
