import { json } from '@sveltejs/kit';
import {
  parseApprovalApiPayload,
  type ApprovalApiPayload
} from '$lib/components/approvals/approvals-helpers';
import { FamilyServiceError, getFamilyService } from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus, safeErrorCode } from '$lib/server/http-errors';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

export const POST: RequestHandler = async ({ request, locals }) => {
  if (!locals.session) {
    return json({ error: 'Authentication required.' }, { status: 401, headers: NO_STORE_HEADERS });
  }

  if (!locals.session.canAccessParent) {
    return json(
      { error: 'Only a parent can perform this action.', code: 'forbidden' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(
      { error: 'Invalid JSON request body.', code: 'validation_error' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = parseApprovalApiPayload(body);
  if (!parsed.ok) {
    return json(
      { error: parsed.error, code: 'validation_error' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const payload: ApprovalApiPayload = parsed.payload;
  const familyService = locals.familyService ?? getFamilyService();

  try {
    switch (payload.action) {
      case 'approveCompletion': {
        const result = await familyService.approveCompletion(locals.session, payload.completionId);
        return json(
          {
            ok: true,
            action: payload.action,
            completion: result.completion,
            ledgerEntry: result.ledgerEntry,
            member: result.member
          },
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }

      case 'sendBackCompletion': {
        const completion = await familyService.sendBackCompletion(
          locals.session,
          payload.completionId,
          payload.reason
        );
        return json(
          {
            ok: true,
            action: payload.action,
            completion
          },
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }

      case 'approveAllCompletions': {
        const result = await familyService.approveAllCompletions(locals.session, {
          kidFilter: payload.kidFilter
        });
        return json(
          {
            ok: true,
            action: payload.action,
            approvedCount: result.approvedCount,
            totalCents: result.totalCents,
            completionIds: result.completionIds
          },
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }

      case 'approveDidRequest': {
        const result = await familyService.approveDidRequest(
          locals.session,
          payload.requestId,
          payload.amountCents
        );
        return json(
          {
            ok: true,
            action: payload.action,
            request: result.request,
            ledgerEntry: result.ledgerEntry,
            member: result.member
          },
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }

      case 'rejectRequest': {
        const rejected = await familyService.rejectRequest(locals.session, payload.requestId);
        return json(
          {
            ok: true,
            action: payload.action,
            request: rejected
          },
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }

      default:
        return assertNever(payload);
    }
  } catch (error) {
    if (error instanceof FamilyServiceError) {
      return json(
        {
          error: error.message,
          code: error.code
        },
        {
          status: familyServiceErrorToHttpStatus(error.code, error.authCode),
          headers: NO_STORE_HEADERS
        }
      );
    }

    console.error('Approvals API action failed', {
      action: payload.action,
      code: safeErrorCode(error)
    });
    return json(
      { error: 'Unable to complete approval action right now.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
};
