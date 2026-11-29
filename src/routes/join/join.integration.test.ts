import { isActionFailure, isRedirect } from '@sveltejs/kit';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier, SESSION_COOKIE_NAME } from '$lib/server/auth';
import {
  createDeviceLinkRateLimiter,
  createFamilyService,
  type FamilyService
} from '$lib/server/family-service';
import { createFamilyStore, disposeRuntimeAdminApp } from '$lib/server/store';
import { createFakeClock, type FakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { actions } from './+page.server';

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

function createHarness(initialIso = '2026-06-15T18:00:00.000Z'): {
  clock: FakeClock;
  service: FamilyService;
} {
  const clock = createFakeClock(initialIso);
  const service = createFamilyService({
    store: createFamilyStore(getTestFirestore()),
    clock,
    defaultTimezone: 'America/Los_Angeles',
    googleVerifier: createGoogleIdTokenVerifier({
      auth: getTestAuth(),
      allowlist: ['mom@example.com']
    }),
    allowlistedParentEmails: ['mom@example.com'],
    pinHashParams: FAST_PIN_PARAMS,
    deviceLinkRateLimiter: createDeviceLinkRateLimiter()
  });
  return { clock, service };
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

function makeJoinEvent(params: {
  service: FamilyService;
  code: string;
  currentToken?: string | null;
  url?: string;
  clientAddress?: string;
}) {
  const formData = new FormData();
  formData.set('code', params.code);
  const targetUrl = params.url ?? 'https://choredojo.run.app/join';
  const jar = makeCookieJar(params.currentToken ?? undefined);

  const event = {
    request: new Request(targetUrl, {
      method: 'POST',
      body: formData
    }),
    url: new URL(targetUrl),
    locals: {
      familyService: params.service,
      rawSessionToken: params.currentToken ?? null
    },
    cookies: jar.cookies,
    getClientAddress: () => params.clientAddress ?? '127.0.0.1'
  } as unknown as Parameters<typeof actions.default>[0];

  return { event, jar };
}

function expectActionFailure(result: unknown): {
  status: number;
  data: { error?: string; code?: string; codeInput?: string };
} {
  expect(isActionFailure(result)).toBe(true);
  if (!isActionFailure(result)) {
    throw new Error('Expected ActionFailure');
  }
  return {
    status: result.status,
    data: (result.data ?? {}) as { error?: string; code?: string; codeInput?: string }
  };
}

describe('/join server action (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('redeems a locked link code, revokes the existing parent session, sets HTTP-only kid cookie, and redirects to /home', async () => {
    const { service } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
    const signIn = await service.signInWithGoogle(idToken);
    const setup = await service.completeSetup(signIn.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [
        { name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' },
        { name: 'Sam', color: 'forest', avatar: 'S', pin: '1357' }
      ]
    });

    const link = await service.createDeviceLinkCode(setup.session, {
      lockedKidId: setup.kids[0].id
    });
    const spacedCode = `${link.code.slice(0, 3)} ${link.code.slice(3)}`;

    const { event, jar } = makeJoinEvent({
      service,
      code: spacedCode,
      currentToken: signIn.token
    });

    let thrown: unknown = null;
    try {
      await actions.default(event);
    } catch (err) {
      thrown = err;
    }

    expect(isRedirect(thrown)).toBe(true);
    if (isRedirect(thrown)) {
      expect(thrown.status).toBe(303);
      expect(thrown.location).toBe('/home');
    }

    const cookie = jar.store.get(SESSION_COOKIE_NAME);
    expect(cookie).toBeDefined();
    expect(cookie!.value).not.toBe(signIn.token);
    expect(cookie!.options).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: true
    });

    // Previous parent session must be revoked and cannot keep parent access
    expect(await service.resolveSession(signIn.token)).toBeNull();

    const newSession = await service.resolveSession(cookie!.value);
    expect(newSession).toMatchObject({
      kind: 'kid',
      lockedKidId: setup.kids[0].id,
      activeMemberId: setup.kids[0].id,
      canAccessParent: false
    });
  });

  it('redeems an unlocked link code with activeMemberId null and redirects to /home for profile picking', async () => {
    const { service } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
    const signIn = await service.signInWithGoogle(idToken);
    const setup = await service.completeSetup(signIn.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [
        { name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' },
        { name: 'Sam', color: 'forest', avatar: 'S', pin: '1357' }
      ]
    });

    const link = await service.createDeviceLinkCode(setup.session, { lockedKidId: null });
    const { event, jar } = makeJoinEvent({
      service,
      code: link.code,
      url: 'http://127.0.0.1:4173/join'
    });

    let thrown: unknown = null;
    try {
      await actions.default(event);
    } catch (err) {
      thrown = err;
    }

    expect(isRedirect(thrown)).toBe(true);
    if (isRedirect(thrown)) {
      expect(thrown.status).toBe(303);
      expect(thrown.location).toBe('/home');
    }

    const cookie = jar.store.get(SESSION_COOKIE_NAME);
    expect(cookie?.options.secure).toBe(false);

    const newSession = await service.resolveSession(cookie!.value);
    expect(newSession).toMatchObject({
      kind: 'kid',
      lockedKidId: null,
      activeMemberId: null,
      canAccessParent: false
    });
  });

  it('rejects empty, invalid, already-used, expired, and rate-limited codes cleanly', async () => {
    const { clock, service } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
    const signIn = await service.signInWithGoogle(idToken);
    const setup = await service.completeSetup(signIn.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' }]
    });

    // Empty input
    const emptyReq = makeJoinEvent({ service, code: '   ', clientAddress: '10.0.0.1' });
    const emptyRes = expectActionFailure(await actions.default(emptyReq.event));
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.data.error).toMatch(/6-digit/i);

    // Expired code
    const expiringLink = await service.createDeviceLinkCode(setup.session);
    clock.advanceMs(10 * 60 * 1000 + 1000);
    const expiredReq = makeJoinEvent({
      service,
      code: expiringLink.code,
      clientAddress: '10.0.0.2'
    });
    const expiredRes = expectActionFailure(await actions.default(expiredReq.event));
    expect(expiredRes.status).toBe(400);
    expect(expiredRes.data.error).toMatch(/expired|invalid|used/i);
    expect(expiredReq.jar.store.has(SESSION_COOKIE_NAME)).toBe(false);

    // Already-used code
    const singleUseLink = await service.createDeviceLinkCode(setup.session);
    await service.redeemDeviceLinkCode(singleUseLink.code);
    const usedReq = makeJoinEvent({
      service,
      code: singleUseLink.code,
      clientAddress: '10.0.0.3'
    });
    const usedRes = expectActionFailure(await actions.default(usedReq.event));
    expect(usedRes.status).toBe(400);
    expect(usedRes.data.error).toMatch(/used|invalid|expired/i);

    // Rate limiting after 5 invalid attempts from the same client
    for (let i = 0; i < 5; i++) {
      const badReq = makeJoinEvent({ service, code: '999999', clientAddress: '10.0.0.9' });
      const badRes = expectActionFailure(await actions.default(badReq.event));
      expect(badRes.status).toBe(400);
    }

    const rateLimitedReq = makeJoinEvent({
      service,
      code: '999999',
      clientAddress: '10.0.0.9'
    });
    const rateLimitedRes = expectActionFailure(await actions.default(rateLimitedReq.event));
    expect(rateLimitedRes.status).toBe(429);
    expect(rateLimitedRes.data.error).toMatch(/too many/i);
  });
});
