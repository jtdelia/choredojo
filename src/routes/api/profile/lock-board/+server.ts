import { json } from '@sveltejs/kit';
import { FamilyServiceError, getFamilyService } from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus } from '$lib/server/http-errors';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

export const POST: RequestHandler = async ({ locals }) => {
  if (!locals.session) {
    return json({ error: 'Authentication required.' }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const familyService = locals.familyService ?? getFamilyService();

  try {
    const updatedSession = await familyService.lockBoard(locals.session);
    return json(
      {
        ok: true,
        session: updatedSession,
        redirectTo: '/board'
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

    console.error('Lock board failed:', error instanceof Error ? error.message : 'Unknown error');
    return json(
      { error: 'Unable to return to the family board right now.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
};
