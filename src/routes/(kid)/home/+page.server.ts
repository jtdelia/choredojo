import { error as httpError, fail, redirect } from '@sveltejs/kit';
import {
  parseCelebrationIdsFromFormData,
  parseDollarAmountToCents
} from '$lib/components/kid/home-helpers';
import type { RequestKind } from '$lib/server/domain';
import { FamilyServiceError, getFamilyService, type KidHomeView } from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus, safeErrorCode } from '$lib/server/http-errors';
import type { Actions, PageServerLoad } from './$types';

type KidHomeActionName =
  | 'checkChore'
  | 'undoCompletion'
  | 'toggleHabit'
  | 'createRequest'
  | 'cancelRequest'
  | 'toggleCelebrations'
  | 'dismissCelebrations';

function readStringField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function parseRequestKind(raw: string): RequestKind | null {
  switch (raw) {
    case 'want':
    case 'did':
      return raw;
    default:
      return null;
  }
}

function parseBooleanField(raw: string): boolean | null {
  switch (raw.trim().toLowerCase()) {
    case 'true':
    case '1':
    case 'on':
      return true;
    case 'false':
    case '0':
    case 'off':
      return false;
    default:
      return null;
  }
}

function parseAmountCentsFromFormData(
  formData: FormData
): { ok: true; cents: number } | { ok: false; error: string } {
  const rawCents = readStringField(formData, 'amountCents').trim();
  if (rawCents.length > 0) {
    if (!/^\d+$/.test(rawCents)) {
      return { ok: false, error: 'Suggested amount must be a whole number of cents.' };
    }
    const parsed = Number.parseInt(rawCents, 10);
    if (!Number.isSafeInteger(parsed)) {
      return { ok: false, error: 'Suggested amount is invalid.' };
    }
    return { ok: true, cents: parsed };
  }

  return parseDollarAmountToCents(readStringField(formData, 'amount'));
}

function handleActionError(
  action: KidHomeActionName,
  err: unknown,
  extra?: Record<string, unknown>
) {
  if (err instanceof FamilyServiceError) {
    return fail(familyServiceErrorToHttpStatus(err.code, err.authCode), {
      action,
      success: false as const,
      error: err.message,
      code: err.code,
      ...extra
    });
  }
  console.error('Kid home action failed', { action, code: safeErrorCode(err) });
  return fail(500, {
    action,
    success: false as const,
    error: 'Something went wrong. Please try again.',
    ...extra
  });
}

export const load: PageServerLoad = async ({ locals }): Promise<{ home: KidHomeView | null }> => {
  const session = locals.session ?? null;
  if (!session) {
    return redirect(303, '/login');
  }

  if (session.kind === 'kid' && session.activeMemberId === null) {
    return { home: null };
  }

  const familyService = locals.familyService ?? getFamilyService();
  try {
    const home = await familyService.getKidHomeView(session);
    return { home };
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
  checkChore: async ({ request, locals }) => {
    const formData = await request.formData();
    const choreId = readStringField(formData, 'choreId').trim();
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const completion = await familyService.checkChore(locals.session, choreId);
      return {
        action: 'checkChore' as const,
        success: true as const,
        completion
      };
    } catch (err) {
      return handleActionError('checkChore', err, { choreId });
    }
  },

  undoCompletion: async ({ request, locals }) => {
    const formData = await request.formData();
    const completionId = readStringField(formData, 'completionId').trim();
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const completion = await familyService.undoCompletion(locals.session, completionId);
      return {
        action: 'undoCompletion' as const,
        success: true as const,
        completion
      };
    } catch (err) {
      return handleActionError('undoCompletion', err, { completionId });
    }
  },

  toggleHabit: async ({ request, locals }) => {
    const formData = await request.formData();
    const habitId = readStringField(formData, 'habitId').trim();
    const checked = parseBooleanField(readStringField(formData, 'checked'));
    if (checked === null) {
      return fail(400, {
        action: 'toggleHabit' as const,
        success: false as const,
        error: 'Habit checked state must be on or off.',
        habitId
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const habitCheck = await familyService.toggleKidHabitCheck(locals.session, habitId, checked);
      return {
        action: 'toggleHabit' as const,
        success: true as const,
        habitCheck
      };
    } catch (err) {
      return handleActionError('toggleHabit', err, { habitId });
    }
  },

  createRequest: async ({ request, locals }) => {
    const formData = await request.formData();
    const kind = parseRequestKind(readStringField(formData, 'kind').trim());
    const name = readStringField(formData, 'name').trim();
    const icon = readStringField(formData, 'icon').trim();

    if (kind === null) {
      return fail(400, {
        action: 'createRequest' as const,
        success: false as const,
        error: 'Choose whether you want to do it or already did it.'
      });
    }

    const parsedAmount = parseAmountCentsFromFormData(formData);
    if (!parsedAmount.ok) {
      return fail(400, {
        action: 'createRequest' as const,
        success: false as const,
        error: parsedAmount.error
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const created = await familyService.createRequest(locals.session, {
        kind,
        name,
        icon,
        amountCents: parsedAmount.cents
      });
      return {
        action: 'createRequest' as const,
        success: true as const,
        request: created
      };
    } catch (err) {
      return handleActionError('createRequest', err);
    }
  },

  cancelRequest: async ({ request, locals }) => {
    const formData = await request.formData();
    const requestId = readStringField(formData, 'requestId').trim();
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const cancelled = await familyService.cancelRequest(locals.session, requestId);
      return {
        action: 'cancelRequest' as const,
        success: true as const,
        request: cancelled
      };
    } catch (err) {
      return handleActionError('cancelRequest', err, { requestId });
    }
  },

  toggleCelebrations: async ({ request, locals }) => {
    if (!locals.session) {
      return fail(401, {
        action: 'toggleCelebrations' as const,
        success: false as const,
        error: 'Authentication is required.'
      });
    }

    const formData = await request.formData();
    const enabled = parseBooleanField(readStringField(formData, 'enabled'));
    if (enabled === null) {
      return fail(400, {
        action: 'toggleCelebrations' as const,
        success: false as const,
        error: 'Celebrations toggle must be on or off.'
      });
    }

    const memberId =
      readStringField(formData, 'memberId').trim() || locals.session.activeMemberId || '';
    if (memberId.length === 0) {
      return fail(403, {
        action: 'toggleCelebrations' as const,
        success: false as const,
        error: 'Select a kid profile first.'
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const updated = await familyService.setCelebrationsEnabled(locals.session, memberId, enabled);
      return {
        action: 'toggleCelebrations' as const,
        success: true as const,
        celebrationsOn: updated.celebrationsOn
      };
    } catch (err) {
      return handleActionError('toggleCelebrations', err);
    }
  },

  dismissCelebrations: async ({ request, locals }) => {
    const formData = await request.formData();
    const celebrationIds = parseCelebrationIdsFromFormData(formData);
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const result = await familyService.markCelebrationsSeen(locals.session, celebrationIds);
      return {
        action: 'dismissCelebrations' as const,
        success: true as const,
        markedCount: result.markedCount
      };
    } catch (err) {
      return handleActionError('dismissCelebrations', err);
    }
  }
};
