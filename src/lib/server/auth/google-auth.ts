import type { Auth, DecodedIdToken } from 'firebase-admin/auth';
import {
  isParentEmailAllowed,
  normalizeEmail,
  parseParentEmails
} from '$lib/server/domain/allowlist';
import { getRuntimeAuth } from '$lib/server/store/firestore';

export type ParentAuthErrorCode =
  'invalid_token' | 'invalid_provider' | 'missing_email' | 'email_unverified' | 'email_not_allowed';

export class ParentAuthError extends Error {
  readonly code: ParentAuthErrorCode;

  constructor(code: ParentAuthErrorCode, message: string) {
    super(message);
    this.name = 'ParentAuthError';
    this.code = code;
  }
}

export interface VerifiedParentIdentity {
  uid: string;
  email: string;
  displayName: string | null;
}

export interface VerifyParentGoogleIdTokenOptions {
  auth?: Auth;
  allowlist: readonly string[];
  requireVerifiedEmail?: boolean;
}

export interface GoogleIdTokenVerifier {
  readonly allowlist: readonly string[];
  verify(idToken: string): Promise<VerifiedParentIdentity>;
}

export async function verifyParentGoogleIdToken(
  idToken: string,
  options: VerifyParentGoogleIdTokenOptions
): Promise<VerifiedParentIdentity> {
  if (typeof idToken !== 'string' || idToken.trim().length === 0) {
    throw new ParentAuthError('invalid_token', 'Google ID token is required.');
  }

  const auth = options.auth ?? getRuntimeAuth();
  let decoded: DecodedIdToken;
  try {
    decoded = await auth.verifyIdToken(idToken);
  } catch {
    throw new ParentAuthError('invalid_token', 'Invalid or expired Google ID token.');
  }

  if (decoded.firebase?.sign_in_provider !== 'google.com') {
    throw new ParentAuthError(
      'invalid_provider',
      'Only Google sign-in is allowed for parent accounts.'
    );
  }

  if (typeof decoded.email !== 'string' || decoded.email.trim().length === 0) {
    throw new ParentAuthError('missing_email', 'Google account did not provide an email address.');
  }

  const requireVerifiedEmail = options.requireVerifiedEmail ?? true;
  if (requireVerifiedEmail && decoded.email_verified !== true) {
    throw new ParentAuthError('email_unverified', 'Google account email address is not verified.');
  }

  const normalizedEmail = normalizeEmail(decoded.email);
  if (!isParentEmailAllowed(normalizedEmail, options.allowlist)) {
    throw new ParentAuthError(
      'email_not_allowed',
      'This Google account is not on the family parent allowlist.'
    );
  }

  const rawName = typeof decoded.name === 'string' ? decoded.name.trim() : '';

  return {
    uid: decoded.uid,
    email: normalizedEmail,
    displayName: rawName.length > 0 ? rawName : null
  };
}

export function createGoogleIdTokenVerifier(
  deps: {
    auth?: Auth;
    allowlist?: readonly string[];
    env?: NodeJS.ProcessEnv;
  } = {}
): GoogleIdTokenVerifier {
  const allowlist = deps.allowlist
    ? deps.allowlist.map(normalizeEmail).filter((entry) => entry.length > 0)
    : parseParentEmails((deps.env ?? process.env).PARENT_EMAILS);

  return {
    allowlist,
    verify(idToken: string): Promise<VerifiedParentIdentity> {
      return verifyParentGoogleIdToken(idToken, {
        auth: deps.auth,
        allowlist
      });
    }
  };
}
