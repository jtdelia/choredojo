import { fail, redirect } from '@sveltejs/kit';
import { formatLockoutMinutes } from '$lib/pin-lockout';
import { getSessionCookieOptions, isSecureRequest, SESSION_COOKIE_NAME } from '$lib/server/auth';
import { FamilyServiceError, getFamilyService } from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus } from '$lib/server/http-errors';
import type { Actions, PageServerLoad } from './$types';
import { resolveRateLimitKey } from './client-ip';

function mapJoinError(error: FamilyServiceError, codeInput: string) {
  const status = familyServiceErrorToHttpStatus(error.code, error.authCode);
  if (error.code === 'rate_limited') {
    const retryMinutes =
      error.retryAfterMs !== undefined ? formatLockoutMinutes(error.retryAfterMs) : null;
    const message =
      retryMinutes !== null
        ? `Too many invalid link code attempts. Try again in ${retryMinutes} minute${retryMinutes === 1 ? '' : 's'}.`
        : error.message;
    return fail(status, { error: message, code: error.code, codeInput });
  }
  return fail(status, { error: error.message, code: error.code, codeInput });
}

export const load: PageServerLoad = async ({ locals, cookies }) => {
  const hasExistingSession = Boolean(
    locals.rawSessionToken ?? cookies.get(SESSION_COOKIE_NAME) ?? null
  );
  return { hasExistingSession };
};

export const actions: Actions = {
  default: async ({ request, url, locals, cookies, getClientAddress }) => {
    const formData = await request.formData();
    const rawCode = formData.get('code');
    const codeInput = typeof rawCode === 'string' ? rawCode.trim() : '';

    if (codeInput.length === 0) {
      return fail(400, {
        error: 'Enter the 6-digit link code from Family settings.',
        code: 'validation_error' as const,
        codeInput: ''
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    const currentRawToken = locals.rawSessionToken ?? cookies.get(SESSION_COOKIE_NAME) ?? null;
    const rateLimitKey = resolveRateLimitKey(request, getClientAddress);

    try {
      const result = await familyService.redeemDeviceLinkCode(codeInput, currentRawToken, {
        rateLimitKey
      });

      cookies.set(
        SESSION_COOKIE_NAME,
        result.token,
        getSessionCookieOptions({
          secure: isSecureRequest(url, request.headers)
        })
      );
    } catch (error) {
      if (error instanceof FamilyServiceError) {
        return mapJoinError(error, codeInput);
      }
      console.error(
        'Device link redemption failed:',
        error instanceof Error ? error.message : 'Unknown error'
      );
      return fail(500, {
        error: 'Unable to link this device right now. Please try again.',
        code: 'internal_error' as const,
        codeInput
      });
    }

    redirect(303, '/home');
  }
};
