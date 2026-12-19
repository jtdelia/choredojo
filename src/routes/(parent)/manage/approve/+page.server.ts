import { error as httpError, fail, redirect } from '@sveltejs/kit';
import {
  parseApprovalCompletionTargets,
  parseDollarInputToCents,
  type ApprovalActionName,
  type ApprovalCompletionTarget
} from '$lib/components/approvals/approvals-helpers';
import { FamilyServiceError, getFamilyService } from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus, safeErrorCode } from '$lib/server/http-errors';
import type { Actions, PageServerLoad } from './$types';

function readStringField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function readOptionalTrimmedField(formData: FormData, key: string): string | undefined {
  const value = readStringField(formData, key).trim();
  return value.length > 0 ? value : undefined;
}

function handleActionError(
  action: ApprovalActionName,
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
  console.error('Approvals page action failed', { action, code: safeErrorCode(err) });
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

  try {
    return await familyService.getApprovalsQueueView(locals.session, { kidFilter });
  } catch (err) {
    if (err instanceof FamilyServiceError) {
      if (err.code === 'unauthenticated' || err.code === 'auth_failed') {
        redirect(303, '/login');
      }
      if (err.code === 'setup_required') {
        redirect(303, '/setup');
      }
      httpError(familyServiceErrorToHttpStatus(err.code, err.authCode), err.message);
    }
    throw err;
  }
};

export const actions: Actions = {
  approveCompletion: async ({ request, locals }) => {
    const formData = await request.formData();
    const completionId = readStringField(formData, 'completionId').trim();
    const expectedSubmittedAt = readOptionalTrimmedField(formData, 'expectedSubmittedAt');
    const expectedKidId = readOptionalTrimmedField(formData, 'expectedKidId');
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const result = await familyService.approveCompletion(locals.session, completionId, {
        expectedSubmittedAt,
        expectedKidId
      });
      return {
        action: 'approveCompletion' as const,
        success: true as const,
        completionId: result.completion.id,
        message: 'Approved completion.'
      };
    } catch (err) {
      return handleActionError('approveCompletion', err, { completionId });
    }
  },

  sendBackCompletion: async ({ request, locals }) => {
    const formData = await request.formData();
    const completionId = readStringField(formData, 'completionId').trim();
    const reason = readStringField(formData, 'reason').trim();
    const expectedSubmittedAt = readOptionalTrimmedField(formData, 'expectedSubmittedAt');
    const expectedKidId = readOptionalTrimmedField(formData, 'expectedKidId');
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const updated = await familyService.sendBackCompletion(
        locals.session,
        completionId,
        reason.length > 0 ? reason : undefined,
        {
          expectedSubmittedAt,
          expectedKidId
        }
      );
      return {
        action: 'sendBackCompletion' as const,
        success: true as const,
        completionId: updated.id,
        message: 'Sent chore back.'
      };
    } catch (err) {
      return handleActionError('sendBackCompletion', err, { completionId });
    }
  },

  approveAllCompletions: async ({ request, locals }) => {
    const formData = await request.formData();
    const kidFilter = readStringField(formData, 'kidFilter').trim();
    const targetsJson = readOptionalTrimmedField(formData, 'targetsJson');
    let targets: ApprovalCompletionTarget[] | undefined;

    if (targetsJson !== undefined) {
      let decoded: unknown;
      try {
        decoded = JSON.parse(targetsJson);
      } catch {
        return fail(400, {
          action: 'approveAllCompletions' as const,
          success: false as const,
          error: 'Invalid approval targets payload.'
        });
      }
      const parsedTargets = parseApprovalCompletionTargets(decoded);
      if (!parsedTargets.ok) {
        return fail(400, {
          action: 'approveAllCompletions' as const,
          success: false as const,
          error: parsedTargets.error
        });
      }
      targets = parsedTargets.targets;
    }

    const familyService = locals.familyService ?? getFamilyService();

    try {
      const result = await familyService.approveAllCompletions(locals.session, {
        kidFilter: kidFilter.length > 0 ? kidFilter : undefined,
        targets
      });
      return {
        action: 'approveAllCompletions' as const,
        success: true as const,
        approvedCount: result.approvedCount,
        totalCents: result.totalCents,
        message: `Approved ${result.approvedCount} ${result.approvedCount === 1 ? 'chore' : 'chores'}.`
      };
    } catch (err) {
      return handleActionError('approveAllCompletions', err);
    }
  },

  approveDidRequest: async ({ request, locals }) => {
    const formData = await request.formData();
    const requestId = readStringField(formData, 'requestId').trim();
    const rawAmount = readStringField(formData, 'amount').trim();
    const rawAmountCents = readStringField(formData, 'amountCents').trim();

    let amountCents: number | undefined;
    if (rawAmount.length > 0) {
      const parsed = parseDollarInputToCents(rawAmount);
      if (!parsed.ok) {
        return fail(400, {
          action: 'approveDidRequest' as const,
          success: false as const,
          error: parsed.error,
          requestId
        });
      }
      amountCents = parsed.cents;
    } else if (rawAmountCents.length > 0) {
      const parsedInt = Number.parseInt(rawAmountCents, 10);
      if (!Number.isSafeInteger(parsedInt) || String(parsedInt) !== rawAmountCents) {
        return fail(400, {
          action: 'approveDidRequest' as const,
          success: false as const,
          error: 'Amount must be a whole number of cents.',
          requestId
        });
      }
      amountCents = parsedInt;
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const result = await familyService.approveDidRequest(locals.session, requestId, amountCents);
      return {
        action: 'approveDidRequest' as const,
        success: true as const,
        requestId: result.request.id,
        message: 'Approved and paid request.'
      };
    } catch (err) {
      return handleActionError('approveDidRequest', err, { requestId });
    }
  },

  rejectRequest: async ({ request, locals }) => {
    const formData = await request.formData();
    const requestId = readStringField(formData, 'requestId').trim();
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const rejected = await familyService.rejectRequest(locals.session, requestId);
      return {
        action: 'rejectRequest' as const,
        success: true as const,
        requestId: rejected.id,
        message: 'Rejected request.'
      };
    } catch (err) {
      return handleActionError('rejectRequest', err, { requestId });
    }
  },

  approveCashout: async ({ request, locals }) => {
    const formData = await request.formData();
    const cashoutId = readStringField(formData, 'cashoutId').trim();
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const result = await familyService.approveCashout(locals.session, cashoutId);
      return {
        action: 'approveCashout' as const,
        success: true as const,
        cashoutId: result.cashout.id,
        message: 'Approved cash-out.'
      };
    } catch (err) {
      return handleActionError('approveCashout', err, { cashoutId });
    }
  },

  denyCashout: async ({ request, locals }) => {
    const formData = await request.formData();
    const cashoutId = readStringField(formData, 'cashoutId').trim();
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const denied = await familyService.denyCashout(locals.session, cashoutId);
      return {
        action: 'denyCashout' as const,
        success: true as const,
        cashoutId: denied.id,
        message: 'Denied cash-out.'
      };
    } catch (err) {
      return handleActionError('denyCashout', err, { cashoutId });
    }
  }
};
