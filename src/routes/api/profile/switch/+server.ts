import { json } from '@sveltejs/kit';
import { defaultDestinationForSession } from '$lib/server/auth';
import { FamilyServiceError, getFamilyService } from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus } from '$lib/server/http-errors';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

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
        {
          status: familyServiceErrorToHttpStatus(error.code, error.authCode),
          headers: NO_STORE_HEADERS
        }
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
