import type { ParentAuthErrorCode } from '$lib/server/auth';
import type { FamilyServiceErrorCode } from '$lib/server/family-service';

export type FamilyServiceHttpStatus = 400 | 401 | 403 | 404 | 409 | 423 | 429;

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

export function safeErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code;
    if (typeof code === 'string' || typeof code === 'number') {
      return String(code);
    }
  }
  if (error instanceof Error && error.name) {
    return error.name;
  }
  return 'unknown';
}

export function parentAuthErrorToHttpStatus(code: ParentAuthErrorCode | undefined): 401 | 403 {
  if (!code) {
    return 401;
  }
  switch (code) {
    case 'invalid_token':
    case 'missing_email':
      return 401;
    case 'email_unverified':
    case 'email_not_allowed':
    case 'invalid_provider':
      return 403;
    default:
      return assertNever(code);
  }
}

export function familyServiceErrorToHttpStatus(
  code: FamilyServiceErrorCode,
  authCode?: ParentAuthErrorCode
): FamilyServiceHttpStatus {
  switch (code) {
    case 'unauthenticated':
    case 'invalid_pin':
      return 401;
    case 'auth_failed':
      return parentAuthErrorToHttpStatus(authCode);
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
