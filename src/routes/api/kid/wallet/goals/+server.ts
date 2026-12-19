import { json } from '@sveltejs/kit';
import {
  FamilyServiceError,
  getFamilyService,
  type ParentOnlyGoalAction
} from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus, safeErrorCode } from '$lib/server/http-errors';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

type KidGoalApiCommand =
  | { action: 'createGoal'; name: string; targetCents: number }
  | { action: 'updateGoal'; goalId: string; name?: string; targetCents?: number }
  | { action: 'depositToGoal'; goalId: string; amountCents: number; depositId?: string }
  | { action: 'parentOnlyRestricted'; restrictedAction: ParentOnlyGoalAction };

function assertNever(value: never): never {
  throw new Error(`Unexpected kid goal command: ${String(value)}`);
}

function parseCommand(
  body: unknown
):
  | { ok: true; command: KidGoalApiCommand }
  | { ok: false; status: 400 | 403; code: 'validation_error' | 'forbidden'; error: string } {
  if (typeof body !== 'object' || body === null) {
    return {
      ok: false,
      status: 400,
      code: 'validation_error',
      error: 'Request body must be a JSON object.'
    };
  }

  const record = body as Record<string, unknown>;
  const action = typeof record.action === 'string' ? record.action : '';

  switch (action) {
    case 'createGoal': {
      const name = typeof record.name === 'string' ? record.name : '';
      const targetCents = typeof record.targetCents === 'number' ? record.targetCents : NaN;
      if (!Number.isSafeInteger(targetCents)) {
        return {
          ok: false,
          status: 400,
          code: 'validation_error',
          error: 'Goal target must be a whole number of cents.'
        };
      }
      return { ok: true, command: { action: 'createGoal', name, targetCents } };
    }
    case 'updateGoal': {
      if (record.archivedAt !== undefined || record.archive !== undefined) {
        return {
          ok: true,
          command: { action: 'parentOnlyRestricted', restrictedAction: 'archive' }
        };
      }
      const goalId = typeof record.goalId === 'string' ? record.goalId.trim() : '';
      let name: string | undefined;
      if (record.name !== undefined) {
        if (typeof record.name !== 'string') {
          return {
            ok: false,
            status: 400,
            code: 'validation_error',
            error: 'Goal name must be a string.'
          };
        }
        name = record.name;
      }
      let targetCents: number | undefined;
      if (record.targetCents !== undefined) {
        if (typeof record.targetCents !== 'number' || !Number.isSafeInteger(record.targetCents)) {
          return {
            ok: false,
            status: 400,
            code: 'validation_error',
            error: 'Goal target must be a whole number of cents.'
          };
        }
        targetCents = record.targetCents;
      }
      return { ok: true, command: { action: 'updateGoal', goalId, name, targetCents } };
    }
    case 'depositToGoal': {
      const goalId = typeof record.goalId === 'string' ? record.goalId.trim() : '';
      const amountCents = typeof record.amountCents === 'number' ? record.amountCents : NaN;
      if (!Number.isSafeInteger(amountCents)) {
        return {
          ok: false,
          status: 400,
          code: 'validation_error',
          error: 'Deposit amount must be a whole number of cents.'
        };
      }
      const rawDepositId =
        typeof record.depositId === 'string'
          ? record.depositId
          : typeof record.operationId === 'string'
            ? record.operationId
            : undefined;
      const depositId = rawDepositId !== undefined ? rawDepositId.trim() : undefined;
      return {
        ok: true,
        command: { action: 'depositToGoal', goalId, amountCents, depositId }
      };
    }
    case 'withdraw':
    case 'withdrawFromGoal':
      return {
        ok: true,
        command: { action: 'parentOnlyRestricted', restrictedAction: 'withdraw' }
      };
    case 'moveOut':
    case 'moveGoalMoney':
    case 'transferOut':
      return {
        ok: true,
        command: { action: 'parentOnlyRestricted', restrictedAction: 'move_out' }
      };
    case 'payout':
    case 'payoutGoal':
      return {
        ok: true,
        command: { action: 'parentOnlyRestricted', restrictedAction: 'payout' }
      };
    case 'archive':
    case 'archiveGoal':
      return {
        ok: true,
        command: { action: 'parentOnlyRestricted', restrictedAction: 'archive' }
      };
    default:
      return {
        ok: false,
        status: 400,
        code: 'validation_error',
        error: 'Unsupported goal action.'
      };
  }
}

export const POST: RequestHandler = async ({ request, locals }) => {
  if (!locals.session) {
    return json({ error: 'Authentication required.' }, { status: 401, headers: NO_STORE_HEADERS });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(
      { error: 'Invalid JSON request body.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = parseCommand(body);
  if (!parsed.ok) {
    return json(
      { error: parsed.error, code: parsed.code },
      { status: parsed.status, headers: NO_STORE_HEADERS }
    );
  }

  const familyService = locals.familyService ?? getFamilyService();
  const command = parsed.command;

  try {
    switch (command.action) {
      case 'createGoal': {
        const goal = await familyService.createKidGoal(locals.session, {
          name: command.name,
          targetCents: command.targetCents
        });
        return json({ ok: true, goal }, { status: 200, headers: NO_STORE_HEADERS });
      }
      case 'updateGoal': {
        const goal = await familyService.updateKidGoal(locals.session, {
          goalId: command.goalId,
          name: command.name,
          targetCents: command.targetCents
        });
        return json({ ok: true, goal }, { status: 200, headers: NO_STORE_HEADERS });
      }
      case 'depositToGoal': {
        const result = await familyService.depositToKidGoal(locals.session, {
          goalId: command.goalId,
          amountCents: command.amountCents,
          depositId: command.depositId
        });
        return json(
          {
            ok: true,
            goal: result.goal,
            depositedCents: result.depositedCents,
            spendableCents: result.spendableCents,
            availableBeforeCents: result.availableBeforeCents,
            availableAfterCents: result.availableAfterCents,
            remainingBeforeCents: result.remainingBeforeCents
          },
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }
      case 'parentOnlyRestricted': {
        return await familyService.rejectKidParentOnlyGoalAction(
          locals.session,
          command.restrictedAction
        );
      }
      default:
        return assertNever(command);
    }
  } catch (error) {
    if (error instanceof FamilyServiceError) {
      return json(
        { error: error.message, code: error.code },
        {
          status: familyServiceErrorToHttpStatus(error.code, error.authCode),
          headers: NO_STORE_HEADERS
        }
      );
    }

    console.error('Kid wallet goals API failed', {
      action: command.action,
      code: safeErrorCode(error)
    });
    return json(
      { error: 'Unable to complete goal request right now.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
};
