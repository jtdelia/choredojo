import { json } from '@sveltejs/kit';
import {
  parseApprovalApiPayload,
  type ApprovalApiPayload
} from '$lib/components/approvals/approvals-helpers';
import { parseLocalDay, type LocalDay } from '$lib/server/domain';
import {
  FamilyServiceError,
  getFamilyService,
  type ChoreFormInput
} from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus, safeErrorCode } from '$lib/server/http-errors';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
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
        const result = await familyService.approveCompletion(locals.session, payload.completionId, {
          expectedSubmittedAt: payload.expectedSubmittedAt,
          expectedKidId: payload.expectedKidId
        });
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
          payload.reason,
          {
            expectedSubmittedAt: payload.expectedSubmittedAt,
            expectedKidId: payload.expectedKidId
          }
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
          kidFilter: payload.kidFilter,
          targets: payload.targets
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

      case 'convertWantRequestToChore': {
        const startsOn = parseOptionalLocalDay(payload.chore.startsOn, 'Starts on');
        if (!startsOn.ok) {
          return json(
            { error: startsOn.error, code: 'validation_error' },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        const endsOn = parseOptionalLocalDay(payload.chore.endsOn, 'Ends on');
        if (!endsOn.ok) {
          return json(
            { error: endsOn.error, code: 'validation_error' },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        const onceOn = parseOptionalLocalDay(payload.chore.onceOn, 'On this date');
        if (!onceOn.ok) {
          return json(
            { error: onceOn.error, code: 'validation_error' },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }

        const choreInput: ChoreFormInput = {
          name: payload.chore.name,
          icon: payload.chore.icon,
          rewardCents: payload.chore.rewardCents,
          mode: payload.chore.mode,
          kidIds: payload.chore.kidIds,
          repeat: payload.chore.repeat,
          days: payload.chore.days
        };
        if (startsOn.value !== undefined) choreInput.startsOn = startsOn.value;
        if (endsOn.value !== undefined) choreInput.endsOn = endsOn.value;
        if (onceOn.value !== undefined) choreInput.onceOn = onceOn.value;
        if (payload.chore.penaltyCents !== undefined) {
          choreInput.penaltyCents = payload.chore.penaltyCents;
        }

        const result = await familyService.convertWantRequestToChore(
          locals.session,
          payload.requestId,
          choreInput
        );
        return json(
          {
            ok: true,
            action: payload.action,
            request: result.request,
            chore: result.chore
          },
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }

      case 'approveCashout': {
        const result = await familyService.approveCashout(locals.session, payload.cashoutId);
        return json(
          {
            ok: true,
            action: payload.action,
            cashout: result.cashout,
            kidCashCents: result.kidCashCents,
            spendableLedgerEntry: result.spendableLedgerEntry,
            vaultLedgerEntry: result.vaultLedgerEntry,
            member: result.member
          },
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }

      case 'denyCashout': {
        const denied = await familyService.denyCashout(locals.session, payload.cashoutId);
        return json(
          {
            ok: true,
            action: payload.action,
            cashout: denied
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
