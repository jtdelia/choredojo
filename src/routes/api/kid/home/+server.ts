import { json } from '@sveltejs/kit';
import type { RequestKind } from '$lib/server/domain';
import { FamilyServiceError, getFamilyService } from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus, safeErrorCode } from '$lib/server/http-errors';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

type KidHomeApiCommand =
  | { action: 'checkChore'; choreId: string }
  | { action: 'undoCompletion'; completionId: string }
  | { action: 'toggleHabit'; habitId: string; checked: boolean }
  | { action: 'createRequest'; kind: RequestKind; name: string; icon: string; amountCents: number }
  | { action: 'cancelRequest'; requestId: string }
  | { action: 'toggleCelebrations'; enabled: boolean; memberId?: string }
  | { action: 'dismissCelebrations'; celebrationIds: string[] };

function assertNever(value: never): never {
  throw new Error(`Unexpected kid home command: ${String(value)}`);
}

function parseCommand(
  body: unknown
): { ok: true; command: KidHomeApiCommand } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const record = body as Record<string, unknown>;
  const action = typeof record.action === 'string' ? record.action : '';

  switch (action) {
    case 'checkChore': {
      const choreId = typeof record.choreId === 'string' ? record.choreId.trim() : '';
      return { ok: true, command: { action: 'checkChore', choreId } };
    }
    case 'undoCompletion': {
      const completionId =
        typeof record.completionId === 'string' ? record.completionId.trim() : '';
      return { ok: true, command: { action: 'undoCompletion', completionId } };
    }
    case 'toggleHabit': {
      const habitId = typeof record.habitId === 'string' ? record.habitId.trim() : '';
      if (typeof record.checked !== 'boolean') {
        return { ok: false, error: 'Habit checked state must be a boolean.' };
      }
      return { ok: true, command: { action: 'toggleHabit', habitId, checked: record.checked } };
    }
    case 'createRequest': {
      const kind = record.kind === 'want' || record.kind === 'did' ? record.kind : null;
      if (kind === null) {
        return { ok: false, error: 'Choose whether you want to do it or already did it.' };
      }
      const name = typeof record.name === 'string' ? record.name : '';
      const icon = typeof record.icon === 'string' ? record.icon : '';
      const amountCents = typeof record.amountCents === 'number' ? record.amountCents : NaN;
      if (!Number.isSafeInteger(amountCents)) {
        return { ok: false, error: 'Suggested amount must be a whole number of cents.' };
      }
      return {
        ok: true,
        command: { action: 'createRequest', kind, name, icon, amountCents }
      };
    }
    case 'cancelRequest': {
      const requestId = typeof record.requestId === 'string' ? record.requestId.trim() : '';
      return { ok: true, command: { action: 'cancelRequest', requestId } };
    }
    case 'toggleCelebrations': {
      if (typeof record.enabled !== 'boolean') {
        return { ok: false, error: 'Celebrations enabled flag must be a boolean.' };
      }
      const memberId = typeof record.memberId === 'string' ? record.memberId.trim() : undefined;
      return {
        ok: true,
        command: { action: 'toggleCelebrations', enabled: record.enabled, memberId }
      };
    }
    case 'dismissCelebrations': {
      if (!Array.isArray(record.celebrationIds)) {
        return { ok: false, error: 'celebrationIds must be an array.' };
      }
      const celebrationIds = record.celebrationIds.filter(
        (id): id is string => typeof id === 'string'
      );
      return { ok: true, command: { action: 'dismissCelebrations', celebrationIds } };
    }
    default:
      return { ok: false, error: 'Unsupported kid home action.' };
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
      { error: parsed.error, code: 'validation_error' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const familyService = locals.familyService ?? getFamilyService();
  const command = parsed.command;

  try {
    switch (command.action) {
      case 'checkChore': {
        const completion = await familyService.checkChore(locals.session, command.choreId);
        return json({ ok: true, completion }, { status: 200, headers: NO_STORE_HEADERS });
      }
      case 'undoCompletion': {
        const completion = await familyService.undoCompletion(locals.session, command.completionId);
        return json({ ok: true, completion }, { status: 200, headers: NO_STORE_HEADERS });
      }
      case 'toggleHabit': {
        const habitCheck = await familyService.toggleKidHabitCheck(
          locals.session,
          command.habitId,
          command.checked
        );
        return json({ ok: true, habitCheck }, { status: 200, headers: NO_STORE_HEADERS });
      }
      case 'createRequest': {
        const created = await familyService.createRequest(locals.session, {
          kind: command.kind,
          name: command.name,
          icon: command.icon,
          amountCents: command.amountCents
        });
        return json({ ok: true, request: created }, { status: 200, headers: NO_STORE_HEADERS });
      }
      case 'cancelRequest': {
        const cancelled = await familyService.cancelRequest(locals.session, command.requestId);
        return json({ ok: true, request: cancelled }, { status: 200, headers: NO_STORE_HEADERS });
      }
      case 'toggleCelebrations': {
        const memberId = command.memberId || locals.session.activeMemberId || '';
        if (memberId.length === 0) {
          return json(
            { error: 'Select a kid profile first.', code: 'forbidden' },
            { status: 403, headers: NO_STORE_HEADERS }
          );
        }
        const updated = await familyService.setCelebrationsEnabled(
          locals.session,
          memberId,
          command.enabled
        );
        return json(
          { ok: true, celebrationsOn: updated.celebrationsOn },
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }
      case 'dismissCelebrations': {
        const result = await familyService.markCelebrationsSeen(
          locals.session,
          command.celebrationIds
        );
        return json(
          { ok: true, markedCount: result.markedCount },
          { status: 200, headers: NO_STORE_HEADERS }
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

    console.error('Kid home API failed', { action: command.action, code: safeErrorCode(error) });
    return json(
      { error: 'Unable to complete request right now.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
};
