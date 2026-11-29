import { json } from '@sveltejs/kit';
import {
  getClearSessionCookieOptions,
  isSecureRequest,
  SESSION_COOKIE_NAME
} from '$lib/server/auth';
import { getFamilyService } from '$lib/server/family-service';
import { safeErrorCode } from '$lib/server/http-errors';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

export const POST: RequestHandler = async ({ request, url, locals, cookies }) => {
  const familyService = locals.familyService ?? getFamilyService();
  const rawToken = locals.rawSessionToken ?? cookies.get(SESSION_COOKIE_NAME) ?? null;

  if (rawToken) {
    try {
      await familyService.signOut(rawToken);
    } catch (error) {
      console.error('Sign-out failed', { code: safeErrorCode(error) });
    }
  }

  cookies.set(
    SESSION_COOKIE_NAME,
    '',
    getClearSessionCookieOptions({
      secure: isSecureRequest(url, request.headers)
    })
  );

  return json({ ok: true, redirectTo: '/login' }, { status: 200, headers: NO_STORE_HEADERS });
};
