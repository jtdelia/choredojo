import { json } from '@sveltejs/kit';
import { defaultDestinationForSession } from '$lib/server/auth';
import {
  FamilyServiceError,
  getFamilyService,
  type FamilyServiceErrorCode
} from '$lib/server/family-service';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

function statusForServiceError(code: FamilyServiceErrorCode): number {
  switch (code) {
    case 'unauthenticated':
    case 'invalid_pin':
    case 'auth_failed':
      return 401;
    case 'forbidden':
    case 'setup_required':
    case 'setup_already_completed':
      return 403;
    case 'not_found':
      return 404;
    case 'conflict':
      return 409;
    case 'pin_locked':
      return 423;
    case 'rate_limited':
      return 429;
    case 'validation_error':
    case 'pin_required':
    case 'device_link_invalid':
      return 400;
    default:
      return assertNever(code);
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

  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const targetMemberId =
    typeof record.targetMemberId === 'string' ? record.targetMemberId.trim() : '';
  const pin = typeof record.pin === 'string' ? record.pin : undefined;

  if (targetMemberId.length === 0) {
    return json(
      { error: 'Target profile ID is required.', code: 'validation_error' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const familyService = locals.familyService ?? getFamilyService();

  try {
    const updatedSession = await familyService.switchProfile(locals.session, targetMemberId, pin);
    const redirectTo = defaultDestinationForSession(updatedSession, false);

    return json(
      {
        ok: true,
        session: updatedSession,
        redirectTo
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    if (error instanceof FamilyServiceError) {
      return json(
        {
          error: error.message,
          code: error.code,
          ...(error.pinLockout ? { pinLockout: error.pinLockout } : {}),
          ...(error.switchRejectionReason
            ? { switchRejectionReason: error.switchRejectionReason }
            : {})
        },
        { status: statusForServiceError(error.code), headers: NO_STORE_HEADERS }
      );
    }

    console.error(
      'Profile switch failed:',
      error instanceof Error ? error.message : 'Unknown error'
    );
    return json(
      { error: 'Unable to switch profile right now.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
};
