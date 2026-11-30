import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier, SESSION_COOKIE_NAME } from '$lib/server/auth';
import { createFamilyService, type FamilyService } from '$lib/server/family-service';
import { createFamilyStore, disposeRuntimeAdminApp } from '$lib/server/store';
import { createFakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { POST as logoutPost } from './logout/+server';
import { POST as sessionPost } from './session/+server';

const FAST_PIN_PARAMS = { t: 1, m: 1024, p: 1, dkLen: 32 };

async function issueEmulatorGoogleIdToken(email: string, displayName = 'Alex'): Promise<string> {
  const { authHost } = getEmulatorConfig();
  const postBody = new URLSearchParams({
    id_token: JSON.stringify({
      sub: `google-${email}`,
      email,
      email_verified: true,
      name: displayName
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
    throw new Error(`Emulator signInWithIdp failed: ${await response.text()}`);
  }
  const data = (await response.json()) as { idToken: string };
  return data.idToken;
}

function makeService(): FamilyService {
  return createFamilyService({
    store: createFamilyStore(getTestFirestore()),
    clock: createFakeClock('2026-06-15T18:00:00.000Z'),
    defaultTimezone: 'America/Los_Angeles',
    googleVerifier: createGoogleIdTokenVerifier({
      auth: getTestAuth(),
      allowlist: ['mom@example.com']
    }),
    allowlistedParentEmails: ['mom@example.com'],
    pinHashParams: FAST_PIN_PARAMS
  });
}

function makeCookieJar(initialToken?: string) {
  const store = new Map<string, { value: string; options: Record<string, unknown> }>();
  if (initialToken) {
    store.set(SESSION_COOKIE_NAME, { value: initialToken, options: {} });
  }
  return {
    store,
    cookies: {
      get(name: string) {
        return store.get(name)?.value;
      },
      set(name: string, value: string, options: Record<string, unknown>) {
        store.set(name, { value, options });
      },
      delete(name: string) {
        store.delete(name);
      }
    }
  };
}

describe('POST /api/auth/session and POST /api/auth/logout (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('verifies an allowlisted Google ID token, sets HTTP-only cookie, and returns /setup before setup', async () => {
    const service = makeService();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
    const jar = makeCookieJar();

    const response = await sessionPost({
      request: new Request('https://choredojo.run.app/api/auth/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idToken })
      }),
      url: new URL('https://choredojo.run.app/api/auth/session'),
      locals: { familyService: service },
      cookies: jar.cookies
    } as unknown as Parameters<typeof sessionPost>[0]);

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      ok: true,
      setupNeeded: true,
      redirectTo: '/setup'
    });

    const cookie = jar.store.get(SESSION_COOKIE_NAME);
    expect(cookie).toBeDefined();
    expect(cookie!.value.length).toBeGreaterThan(20);
    expect(cookie!.options).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: true
    });

    const resolved = await service.resolveSession(cookie!.value);
    expect(resolved?.kind).toBe('parent');
  });

  it('returns /manage/approve after setup and revokes session on logout', async () => {
    const service = makeService();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
    const initial = await service.signInWithGoogle(idToken);
    await service.completeSetup(initial.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' }]
    });

    const jar = makeCookieJar();
    const response = await sessionPost({
      request: new Request('http://127.0.0.1:4173/api/auth/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idToken })
      }),
      url: new URL('http://127.0.0.1:4173/api/auth/session'),
      locals: { familyService: service },
      cookies: jar.cookies
    } as unknown as Parameters<typeof sessionPost>[0]);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      setupNeeded: false,
      redirectTo: '/manage/approve'
    });

    const token = jar.store.get(SESSION_COOKIE_NAME)!.value;
    expect(jar.store.get(SESSION_COOKIE_NAME)!.options.secure).toBe(false);

    const logoutRes = await logoutPost({
      request: new Request('http://127.0.0.1:4173/api/auth/logout', { method: 'POST' }),
      url: new URL('http://127.0.0.1:4173/api/auth/logout'),
      locals: { familyService: service, rawSessionToken: token },
      cookies: jar.cookies
    } as unknown as Parameters<typeof logoutPost>[0]);

    expect(logoutRes.status).toBe(200);
    expect(await logoutRes.json()).toEqual({ ok: true, redirectTo: '/login' });
    expect(jar.store.get(SESSION_COOKIE_NAME)!.options.maxAge).toBe(0);
    expect(await service.resolveSession(token)).toBeNull();
  });

  it('rejects non-allowlisted accounts with 403, invalid tokens with 401, and missing body with 400', async () => {
    const service = makeService();
    const intruderToken = await issueEmulatorGoogleIdToken('intruder@example.com', 'Intruder');
    const jar = makeCookieJar();

    const forbidden = await sessionPost({
      request: new Request('http://127.0.0.1:4173/api/auth/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idToken: intruderToken })
      }),
      url: new URL('http://127.0.0.1:4173/api/auth/session'),
      locals: { familyService: service },
      cookies: jar.cookies
    } as unknown as Parameters<typeof sessionPost>[0]);

    expect(forbidden.status).toBe(403);
    expect(jar.store.has(SESSION_COOKIE_NAME)).toBe(false);

    const invalid = await sessionPost({
      request: new Request('http://127.0.0.1:4173/api/auth/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idToken: 'not-a-jwt' })
      }),
      url: new URL('http://127.0.0.1:4173/api/auth/session'),
      locals: { familyService: service },
      cookies: jar.cookies
    } as unknown as Parameters<typeof sessionPost>[0]);

    expect(invalid.status).toBe(401);

    const missing = await sessionPost({
      request: new Request('http://127.0.0.1:4173/api/auth/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({})
      }),
      url: new URL('http://127.0.0.1:4173/api/auth/session'),
      locals: { familyService: service },
      cookies: jar.cookies
    } as unknown as Parameters<typeof sessionPost>[0]);

    expect(missing.status).toBe(400);

    // Non-Google provider (email/password) token must be rejected with 403 invalid_provider
    const { authHost } = getEmulatorConfig();
    const pwRes = await fetch(
      `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'mom@example.com',
          password: 'password123',
          returnSecureToken: true
        })
      }
    );
    expect(pwRes.ok).toBe(true);
    const { idToken: passwordToken } = (await pwRes.json()) as { idToken: string };

    const wrongProvider = await sessionPost({
      request: new Request('http://127.0.0.1:4173/api/auth/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idToken: passwordToken })
      }),
      url: new URL('http://127.0.0.1:4173/api/auth/session'),
      locals: { familyService: service },
      cookies: jar.cookies
    } as unknown as Parameters<typeof sessionPost>[0]);

    expect(wrongProvider.status).toBe(403);
    expect(await wrongProvider.json()).toMatchObject({ code: 'invalid_provider' });
  });
});
