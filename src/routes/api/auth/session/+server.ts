import { json } from '@sveltejs/kit';
import { getSessionCookieOptions, isSecureRequest, SESSION_COOKIE_NAME } from '$lib/server/auth';
import { FamilyServiceError, getFamilyService } from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus } from '$lib/server/http-errors';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

export const POST: RequestHandler = async ({ request, url, locals, cookies }) => {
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
  const idToken = typeof record.idToken === 'string' ? record.idToken.trim() : '';
  const label = typeof record.label === 'string' ? record.label : undefined;

  if (idToken.length === 0) {
    return json(
      { error: 'Google ID token is required.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const familyService = locals.familyService ?? getFamilyService();

  try {
    const result = await familyService.signInWithGoogle(idToken, { label });
    cookies.set(
      SESSION_COOKIE_NAME,
      result.token,
      getSessionCookieOptions({
        secure: isSecureRequest(url, request.headers)
      })
    );

    return json(
      {
        ok: true,
        setupNeeded: result.setupNeeded,
        redirectTo: result.setupNeeded ? '/setup' : '/manage/approve'
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    if (error instanceof FamilyServiceError) {
      return json(
        {
          error: error.message,
          code: error.code === 'auth_failed' ? (error.authCode ?? error.code) : error.code
        },
        {
          status: familyServiceErrorToHttpStatus(error.code, error.authCode),
          headers: NO_STORE_HEADERS
        }
      );
    }

    console.error('Sign-in failed:', error instanceof Error ? error.message : 'Unknown error');
    return json(
      { error: 'Unable to complete sign-in right now.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
};
