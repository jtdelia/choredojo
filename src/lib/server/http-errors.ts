import type { ParentAuthErrorCode } from '$lib/server/auth';
import type { FamilyServiceErrorCode } from '$lib/server/family-service';
import type { StoreErrorCode } from '$lib/server/store';

export type FamilyServiceHttpStatus = 400 | 401 | 403 | 404 | 409 | 423 | 429;

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

const STORE_ERROR_CODES: Record<StoreErrorCode, true> = {
  family_already_exists: true,
  family_not_found: true,
  member_not_found: true,
  member_not_kid: true,
  member_not_archived: true,
  member_archived: true,
  member_email_conflict: true,
  chore_not_found: true,
  chore_not_due: true,
  chore_not_assigned: true,
  habit_not_found: true,
  habit_archived: true,
  habit_not_assigned: true,
  habit_limit_exceeded: true,
  completion_not_found: true,
  completion_already_exists: true,
  completion_already_claimed: true,
  completion_not_owner: true,
  completion_not_pending: true,
  completion_stale: true,
  completion_cannot_redo: true,
  request_not_found: true,
  request_not_owner: true,
  request_not_pending: true,
  request_wrong_kind: true,
  goal_not_found: true,
  goal_not_owner: true,
  goal_archived: true,
  goal_target_below_balance: true,
  goal_already_reached: true,
  goal_same_target: true,
  goal_different_kid: true,
  insufficient_goal_balance: true,
  goal_empty: true,
  insufficient_available: true,
  cashout_not_found: true,
  cashout_not_pending: true,
  cashout_below_minimum: true,
  cashout_exceeds_available: true,
  ledger_entry_already_exists: true,
  insufficient_vault_balance: true,
  negative_balance_not_allowed: true,
  session_not_found: true,
  device_link_already_exists: true,
  device_link_not_found: true,
  device_link_used: true,
  device_link_expired: true,
  invalid_document: true
};

const ALLOWED_ERROR_CODES = new Set<string>([
  ...Object.keys(STORE_ERROR_CODES),
  // Common gRPC / Firestore numeric & symbolic codes
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  '11',
  '12',
  '13',
  '14',
  '15',
  '16',
  'CANCELLED',
  'UNKNOWN',
  'INVALID_ARGUMENT',
  'DEADLINE_EXCEEDED',
  'NOT_FOUND',
  'ALREADY_EXISTS',
  'PERMISSION_DENIED',
  'RESOURCE_EXHAUSTED',
  'FAILED_PRECONDITION',
  'ABORTED',
  'OUT_OF_RANGE',
  'UNIMPLEMENTED',
  'INTERNAL',
  'UNAVAILABLE',
  'DATA_LOSS',
  'UNAUTHENTICATED',
  // Common Node network / system codes
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ERR_HTTP_HEADERS_SENT'
]);

const ALLOWED_ERROR_NAMES = new Set<string>([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'URIError',
  'AbortError',
  'TimeoutError',
  'StoreError',
  'FamilyServiceError',
  'OidcAuthError',
  'FirebaseAuthError',
  'FirebaseAppError'
]);

export function safeErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const rawCode = (error as { code: unknown }).code;
    if (typeof rawCode === 'string' || typeof rawCode === 'number') {
      const normalized = String(rawCode);
      if (ALLOWED_ERROR_CODES.has(normalized)) {
        return normalized;
      }
    }
  }
  if (error instanceof Error && ALLOWED_ERROR_NAMES.has(error.name)) {
    return error.name;
  }
  return 'internal_error';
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
