import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { disposeRuntimeAdminApp, getRuntimeAuth } from '$lib/server/store';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth
} from '$lib/server/testing/emulators';
import {
  createGoogleIdTokenVerifier,
  ParentAuthError,
  verifyParentGoogleIdToken
} from './google-auth';

async function issueEmulatorGoogleIdToken(params: {
  email: string;
  displayName?: string;
  emailVerified?: boolean;
}): Promise<string> {
  const { authHost } = getEmulatorConfig();
  const postBody = new URLSearchParams({
    id_token: JSON.stringify({
      sub: `google-${params.email}`,
      email: params.email,
      email_verified: params.emailVerified ?? true,
      name: params.displayName ?? 'Parent User'
    }),
    providerId: 'google.com'
  }).toString();

  const response = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        postBody,
        requestUri: 'http://localhost',
        returnIdpCredential: true,
        returnSecureToken: true
      })
    }
  );

  if (!response.ok) {
    throw new Error(
      `Auth emulator signInWithIdp failed (${response.status}): ${await response.text()}`
    );
  }

  const data = (await response.json()) as { idToken: string };
  return data.idToken;
}

describe('Google ID-token verification and PARENT_EMAILS allowlist (Auth emulator)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('verifies a valid Google ID token and matches PARENT_EMAILS case-insensitively', async () => {
    const idToken = await issueEmulatorGoogleIdToken({
      email: 'Mom@Family.ORG',
      displayName: 'Alex'
    });

    const verified = await verifyParentGoogleIdToken(idToken, {
      auth: getTestAuth(),
      allowlist: ['mom@family.org', 'dad@family.org']
    });

    expect(verified.email).toBe('mom@family.org');
    expect(verified.displayName).toBe('Alex');
    expect(verified.uid.length).toBeGreaterThan(0);
  });

  it('supports the shared runtime Admin Auth instance via getRuntimeAuth() and PARENT_EMAILS env', async () => {
    const idToken = await issueEmulatorGoogleIdToken({
      email: 'parent@example.com',
      displayName: 'Sam'
    });

    const verifier = createGoogleIdTokenVerifier({
      auth: getRuntimeAuth(),
      env: { PARENT_EMAILS: 'Parent@Example.com, coparent@example.com' }
    });

    const verified = await verifier.verify(idToken);
    expect(verified.email).toBe('parent@example.com');
    expect(verified.displayName).toBe('Sam');
  });

  it('rejects a valid Google ID token whose email is not on PARENT_EMAILS', async () => {
    const idToken = await issueEmulatorGoogleIdToken({
      email: 'intruder@example.com',
      displayName: 'Intruder'
    });

    await expect(
      verifyParentGoogleIdToken(idToken, {
        auth: getTestAuth(),
        allowlist: ['mom@family.org']
      })
    ).rejects.toMatchObject({
      name: 'ParentAuthError',
      code: 'email_not_allowed'
    });
  });

  it('rejects unverified email accounts from matching PARENT_EMAILS', async () => {
    const idToken = await issueEmulatorGoogleIdToken({
      email: 'mom@family.org',
      displayName: 'Alex',
      emailVerified: false
    });

    await expect(
      verifyParentGoogleIdToken(idToken, {
        auth: getTestAuth(),
        allowlist: ['mom@family.org']
      })
    ).rejects.toMatchObject({
      name: 'ParentAuthError',
      code: 'email_unverified'
    });
  });

  it('rejects non-Google sign-in provider tokens even when email is on PARENT_EMAILS', async () => {
    const { authHost } = getEmulatorConfig();
    const response = await fetch(
      `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'mom@family.org',
          password: 'password123',
          returnSecureToken: true
        })
      }
    );
    expect(response.ok).toBe(true);
    const { idToken } = (await response.json()) as { idToken: string };

    await expect(
      verifyParentGoogleIdToken(idToken, {
        auth: getTestAuth(),
        allowlist: ['mom@family.org'],
        requireVerifiedEmail: false
      })
    ).rejects.toMatchObject({
      name: 'ParentAuthError',
      code: 'invalid_provider'
    });
  });

  it('rejects empty and malformed ID tokens with invalid_token', async () => {
    await expect(
      verifyParentGoogleIdToken('', {
        auth: getTestAuth(),
        allowlist: ['mom@family.org']
      })
    ).rejects.toBeInstanceOf(ParentAuthError);

    await expect(
      verifyParentGoogleIdToken('not-a-valid-jwt', {
        auth: getTestAuth(),
        allowlist: ['mom@family.org']
      })
    ).rejects.toMatchObject({
      name: 'ParentAuthError',
      code: 'invalid_token'
    });
  });
});
