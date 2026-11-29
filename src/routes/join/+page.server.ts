import { fail, redirect } from '@sveltejs/kit';
import { getSessionCookieOptions, isSecureRequest, SESSION_COOKIE_NAME } from '$lib/server/auth';
import {
  FamilyServiceError,
  getFamilyService,
  type FamilyServiceErrorCode
} from '$lib/server/family-service';
import type { Actions, PageServerLoad } from './$types';

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

function resolveRateLimitKey(request: Request, getClientAddress?: () => string): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (forwarded) {
    return forwarded;
  }
  if (typeof getClientAddress === 'function') {
    try {
      const address = getClientAddress().trim();
      if (address.length > 0) {
        return address;
      }
    } catch {
      // Fall through to default key when adapter address is unavailable.
    }
  }
  return 'global';
}

function mapJoinError(error: FamilyServiceError, codeInput: string) {
  const code: FamilyServiceErrorCode = error.code;
  switch (code) {
    case 'rate_limited': {
      const retryMinutes =
        error.retryAfterMs !== undefined
          ? Math.max(1, Math.ceil(error.retryAfterMs / 60_000))
          : null;
      const message =
        retryMinutes !== null
          ? `Too many invalid link code attempts. Try again in ${retryMinutes} minute${retryMinutes === 1 ? '' : 's'}.`
          : error.message;
      return fail(429, { error: message, code, codeInput });
    }
    case 'device_link_invalid':
    case 'validation_error':
    case 'invalid_pin':
    case 'pin_required':
      return fail(400, { error: error.message, code, codeInput });
    case 'unauthenticated':
    case 'auth_failed':
      return fail(401, { error: error.message, code, codeInput });
    case 'forbidden':
    case 'setup_required':
      return fail(403, { error: error.message, code, codeInput });
    case 'not_found':
      return fail(404, { error: error.message, code, codeInput });
    case 'conflict':
    case 'setup_already_completed':
      return fail(409, { error: error.message, code, codeInput });
    case 'pin_locked':
      return fail(423, { error: error.message, code, codeInput });
    default:
      return assertNever(code);
  }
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
