import { describe, expect, it } from 'vitest';
import {
  familyServiceErrorToHttpStatus,
  parentAuthErrorToHttpStatus,
  safeErrorCode
} from './http-errors';

describe('http-errors mapping', () => {
  it('maps every FamilyServiceErrorCode to the expected HTTP status', () => {
    expect(familyServiceErrorToHttpStatus('validation_error')).toBe(400);
    expect(familyServiceErrorToHttpStatus('pin_required')).toBe(400);
    expect(familyServiceErrorToHttpStatus('device_link_invalid')).toBe(400);
    expect(familyServiceErrorToHttpStatus('unauthenticated')).toBe(401);
    expect(familyServiceErrorToHttpStatus('invalid_pin')).toBe(401);
    expect(familyServiceErrorToHttpStatus('auth_failed')).toBe(401);
    expect(familyServiceErrorToHttpStatus('auth_failed', 'email_not_allowed')).toBe(403);
    expect(familyServiceErrorToHttpStatus('auth_failed', 'invalid_provider')).toBe(403);
    expect(familyServiceErrorToHttpStatus('forbidden')).toBe(403);
    expect(familyServiceErrorToHttpStatus('setup_required')).toBe(403);
    expect(familyServiceErrorToHttpStatus('setup_already_completed')).toBe(403);
    expect(familyServiceErrorToHttpStatus('not_found')).toBe(404);
    expect(familyServiceErrorToHttpStatus('conflict')).toBe(409);
    expect(familyServiceErrorToHttpStatus('pin_locked')).toBe(423);
    expect(familyServiceErrorToHttpStatus('rate_limited')).toBe(429);
  });

  it('maps every ParentAuthErrorCode to 401 or 403', () => {
    expect(parentAuthErrorToHttpStatus(undefined)).toBe(401);
    expect(parentAuthErrorToHttpStatus('invalid_token')).toBe(401);
    expect(parentAuthErrorToHttpStatus('missing_email')).toBe(401);
    expect(parentAuthErrorToHttpStatus('email_unverified')).toBe(403);
    expect(parentAuthErrorToHttpStatus('email_not_allowed')).toBe(403);
    expect(parentAuthErrorToHttpStatus('invalid_provider')).toBe(403);
  });

  it('extracts allowlisted error codes/names and falls back to internal_error for unrecognized values', () => {
    const errWithSecretMsg = new TypeError('sensitive token=abc123 failed');
    expect(safeErrorCode(errWithSecretMsg)).toBe('TypeError');
    expect(safeErrorCode({ code: 'ECONNRESET', message: 'secret detail' })).toBe('ECONNRESET');
    expect(safeErrorCode({ code: 'DEADLINE_EXCEEDED' })).toBe('DEADLINE_EXCEEDED');
    expect(safeErrorCode({ code: 14 })).toBe('14');

    // Unrecognized custom codes or spoofed error names must never be logged verbatim
    expect(safeErrorCode({ code: 'secret_token=xyz123' })).toBe('internal_error');
    const customNameErr = new Error('msg');
    customNameErr.name = 'CustomSecret=9999';
    expect(safeErrorCode(customNameErr)).toBe('internal_error');
    expect(safeErrorCode('raw secret string')).toBe('internal_error');
  });

  it('allows every Phase 2 StoreErrorCode in safeErrorCode', () => {
    const phase2Codes = [
      'member_archived',
      'chore_not_found',
      'chore_not_due',
      'chore_not_assigned',
      'completion_not_found',
      'completion_already_exists',
      'completion_already_claimed',
      'completion_not_owner',
      'completion_not_pending',
      'completion_stale',
      'request_not_found',
      'request_not_owner',
      'request_not_pending',
      'request_wrong_kind',
      'ledger_entry_already_exists',
      'session_not_found',
      'invalid_document'
    ] as const;

    for (const code of phase2Codes) {
      expect(safeErrorCode({ code })).toBe(code);
    }
  });
});
