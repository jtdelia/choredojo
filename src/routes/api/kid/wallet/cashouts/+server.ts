import { json } from '@sveltejs/kit';
import { FamilyServiceError, getFamilyService } from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus, safeErrorCode } from '$lib/server/http-errors';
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
      { error: 'Invalid JSON request body.', code: 'validation_error' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (typeof body !== 'object' || body === null) {
    return json(
      { error: 'Request body must be a JSON object.', code: 'validation_error' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const amountCents = (body as Record<string, unknown>).amountCents;
  if (typeof amountCents !== 'number' || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
    return json(
      { error: 'Cash-out amount must be at least $0.01.', code: 'validation_error' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const familyService = locals.familyService ?? getFamilyService();
  try {
    const cashout = await familyService.requestCashout(locals.session, amountCents);
    return json(
      {
        ok: true,
        cashout: {
          ...cashout,
          kidCashCents: Math.max(0, cashout.amountCents - cashout.vaultShareCents)
        }
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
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

    console.error('Kid wallet cash-out API failed', { code: safeErrorCode(error) });
    return json(
      { error: 'Unable to request cash-out right now.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
};
