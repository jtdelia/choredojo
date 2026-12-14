import { error as httpError, fail, redirect } from '@sveltejs/kit';
import {
  formatLocalDayShort,
  parseChoreCreateFormData,
  parseChoreUpdateFormData,
  type ParsedChoreCreateInput,
  type ParsedChoreUpdateInput
} from '$lib/components/chores/chore-form-helpers';
import { parseLocalDay, type LocalDay } from '$lib/server/domain';
import {
  FamilyServiceError,
  getFamilyService,
  type ChoreFormInput,
  type UpdateChoreInput
} from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus, safeErrorCode } from '$lib/server/http-errors';
import type { Actions, PageServerLoad } from './$types';

type ChoreActionName =
  'createChore' | 'updateChore' | 'toggleEnabled' | 'archiveChore' | 'convertRequestToChore';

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

function toServiceCreateInput(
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

function toServiceUpdateInput(
  input: ParsedChoreUpdateInput
): { ok: true; value: UpdateChoreInput } | { ok: false; error: string } {
  const startsOn = parseOptionalLocalDay(input.startsOn ?? undefined, 'Starts on');
  if (!startsOn.ok) return startsOn;
  const endsOn = parseOptionalLocalDay(input.endsOn ?? undefined, 'Ends on');
  if (!endsOn.ok) return endsOn;
  const onceOn = parseOptionalLocalDay(input.onceOn ?? undefined, 'On this date');
  if (!onceOn.ok) return onceOn;

  return {
    ok: true,
    value: {
      name: input.name,
      icon: input.icon,
      rewardCents: input.rewardCents,
      mode: input.mode,
      kidIds: input.kidIds,
      repeat: input.repeat,
      days: input.days,
      startsOn: startsOn.value ?? null,
      endsOn: endsOn.value ?? null,
      onceOn: onceOn.value ?? null,
      penaltyCents: input.penaltyCents
    }
  };
}

function handleActionError(action: ChoreActionName, err: unknown, extra?: Record<string, unknown>) {
  if (err instanceof FamilyServiceError) {
    return fail(familyServiceErrorToHttpStatus(err.code, err.authCode), {
      action,
      success: false as const,
      error: err.message,
      code: err.code,
      ...extra
    });
  }
  console.error('Chores action failed', { action, code: safeErrorCode(err) });
  return fail(500, {
    action,
    success: false as const,
    error: 'Something went wrong. Please try again.',
    ...extra
  });
}

export const load: PageServerLoad = async ({ locals, url }) => {
  const familyService = locals.familyService ?? getFamilyService();
  const kidFilter = url.searchParams.get('kid') ?? undefined;
  const fromRequestId = url.searchParams.get('fromRequest') ?? undefined;
  const fromHabitId = url.searchParams.get('fromHabit') ?? undefined;

  try {
    return await familyService.getParentChoresView(locals.session, {
      kidFilter,
      fromRequestId,
      fromHabitId
    });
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
    const serviceInput = toServiceCreateInput(parsed.input);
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
        message: `Added "${created.name}".`,
        choreId: created.id
      };
    } catch (err) {
      return handleActionError('createChore', err);
    }
  },

  updateChore: async ({ request, locals }) => {
    const formData = await request.formData();
    const choreId = readStringField(formData, 'choreId').trim();
    const parsed = parseChoreUpdateFormData(formData);
    if (!parsed.ok) {
      return fail(400, {
        action: 'updateChore' as const,
        success: false as const,
        error: parsed.error,
        choreId
      });
    }
    const serviceInput = toServiceUpdateInput(parsed.input);
    if (!serviceInput.ok) {
      return fail(400, {
        action: 'updateChore' as const,
        success: false as const,
        error: serviceInput.error,
        choreId
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const updated = await familyService.updateChore(locals.session, choreId, serviceInput.value);
      const pendingNote = updated.pendingAssignment
        ? ` Kid/mode changes start ${formatLocalDayShort(updated.pendingAssignment.effectiveFrom)}.`
        : '';
      return {
        action: 'updateChore' as const,
        success: true as const,
        message: `Updated "${updated.name}".${pendingNote}`,
        choreId: updated.id
      };
    } catch (err) {
      return handleActionError('updateChore', err, { choreId });
    }
  },

  toggleEnabled: async ({ request, locals }) => {
    const formData = await request.formData();
    const choreId = readStringField(formData, 'choreId').trim();
    const enabledRaw = readStringField(formData, 'enabled').trim();

    if (enabledRaw !== 'true' && enabledRaw !== 'false') {
      return fail(400, {
        action: 'toggleEnabled' as const,
        success: false as const,
        error: 'Enabled flag must be true or false.',
        choreId
      });
    }

    const enabled = enabledRaw === 'true';
    const familyService = locals.familyService ?? getFamilyService();
    try {
      const updated = await familyService.setChoreEnabled(locals.session, choreId, enabled);
      return {
        action: 'toggleEnabled' as const,
        success: true as const,
        message: updated.enabled ? `Enabled "${updated.name}".` : `Paused "${updated.name}".`,
        choreId: updated.id,
        enabled: updated.enabled
      };
    } catch (err) {
      return handleActionError('toggleEnabled', err, { choreId });
    }
  },

  archiveChore: async ({ request, locals }) => {
    const formData = await request.formData();
    const choreId = readStringField(formData, 'choreId').trim();
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const archived = await familyService.archiveChore(locals.session, choreId);
      return {
        action: 'archiveChore' as const,
        success: true as const,
        message: `Archived "${archived.name}".`,
        choreId: archived.id
      };
    } catch (err) {
      return handleActionError('archiveChore', err, { choreId });
    }
  },

  convertRequestToChore: async ({ request, locals }) => {
    const formData = await request.formData();
    const requestId = readStringField(formData, 'requestId').trim();
    const parsed = parseChoreCreateFormData(formData);
    if (!parsed.ok) {
      return fail(400, {
        action: 'convertRequestToChore' as const,
        success: false as const,
        error: parsed.error,
        requestId
      });
    }
    const serviceInput = toServiceCreateInput(parsed.input);
    if (!serviceInput.ok) {
      return fail(400, {
        action: 'convertRequestToChore' as const,
        success: false as const,
        error: serviceInput.error,
        requestId
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const result = await familyService.convertWantRequestToChore(
        locals.session,
        requestId,
        serviceInput.value
      );
      return {
        action: 'convertRequestToChore' as const,
        success: true as const,
        message: `Added "${result.chore.name}" from request.`,
        choreId: result.chore.id,
        requestId: result.request.id
      };
    } catch (err) {
      return handleActionError('convertRequestToChore', err, { requestId });
    }
  }
};
