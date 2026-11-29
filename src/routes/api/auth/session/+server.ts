import { json } from '@sveltejs/kit';
import {
  getSessionCookieOptions,
  isSecureRequest,
  SESSION_COOKIE_NAME,
  type ParentAuthErrorCode
} from '$lib/server/auth';
import { FamilyServiceError, getFamilyService } from '$lib/server/family-service';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

function statusForAuthErrorCode(code: ParentAuthErrorCode | undefined): number {
  if (!code) {
    return 401;
  }
  switch (code) {
    case 'invalid_token':
    case 'missing_email':
      return 401;
    case 'email_unverified':
    case 'email_not_allowed':
      return 403;
    default:
      return assertNever(code);
  }
}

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
      if (error.code === 'auth_failed') {
        return json(
          { error: error.message, code: error.authCode ?? error.code },
          { status: statusForAuthErrorCode(error.authCode), headers: NO_STORE_HEADERS }
        );
      }
      if (error.code === 'conflict') {
        return json(
          { error: error.message, code: error.code },
          { status: 409, headers: NO_STORE_HEADERS }
        );
      }
      return json(
        { error: error.message, code: error.code },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    console.error('Sign-in failed:', error instanceof Error ? error.message : 'Unknown error');
    return json(
      { error: 'Unable to complete sign-in right now.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
};
