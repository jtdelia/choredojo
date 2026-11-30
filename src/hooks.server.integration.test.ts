import type { RequestEvent } from '@sveltejs/kit';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier, SESSION_COOKIE_NAME } from '$lib/server/auth';
import { createFamilyService, type FamilyService } from '$lib/server/family-service';
import { createFamilyStore, disposeRuntimeAdminApp } from '$lib/server/store';
import { createFakeClock, type FakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { handle } from './hooks.server';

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
    pinHashParams: FAST_PIN_PARAMS
  });
  return { clock, service };
}

function runHandle(params: {
  service: FamilyService;
  pathname: string;
  method?: string;
  cookieToken?: string | null;
  headers?: Record<string, string>;
}): Promise<{
  response: Response;
  resolved: boolean;
  locals: App.Locals;
  cookiesSet: Array<{ name: string; value: string; options?: Record<string, unknown> }>;
}> {
  const url = new URL(params.pathname, 'http://127.0.0.1:4173');
  const method = params.method ?? 'GET';
  const request = new Request(url, { method, headers: params.headers });
  const locals: App.Locals = { familyService: params.service };
  const cookiesSet: Array<{ name: string; value: string; options?: Record<string, unknown> }> = [];

  const cookies = {
    get(name: string) {
      if (name === SESSION_COOKIE_NAME) {
        return params.cookieToken ?? undefined;
      }
      return undefined;
    },
    set(name: string, value: string, options?: Record<string, unknown>) {
      cookiesSet.push({ name, value, options });
    },
    delete(name: string) {
      cookiesSet.push({ name, value: '' });
    },
    getAll() {
      return params.cookieToken ? [{ name: SESSION_COOKIE_NAME, value: params.cookieToken }] : [];
    },
    serialize() {
      return '';
    }
  };

  let resolved = false;
  const event = {
    url,
    request,
    locals,
    cookies
  } as unknown as RequestEvent;

  return Promise.resolve(
    handle({
      event,
      resolve: async () => {
        resolved = true;
        return new Response('ok', { status: 200 });
      }
    })
  ).then((response) => ({ response, resolved, locals, cookiesSet }));
}

describe('src/hooks.server.ts (integration against emulators)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('redirects unauthenticated requests to /login and clears invalid cookies', async () => {
    const { service } = createHarness();

    const unauth = await runHandle({ service, pathname: '/manage/approve' });
    expect(unauth.resolved).toBe(false);
    expect(unauth.response.status).toBe(303);
    expect(unauth.response.headers.get('location')).toBe('/login');

    const badCookie = await runHandle({
      service,
      pathname: '/manage/approve',
      cookieToken: 'non-existent-session-token'
    });
    expect(badCookie.resolved).toBe(false);
    expect(badCookie.response.status).toBe(303);
    expect(badCookie.response.headers.get('location')).toBe('/login');
    expect(badCookie.response.headers.get('set-cookie')).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(badCookie.response.headers.get('set-cookie')).toContain('Max-Age=0');
  });

  it('routes allowlisted parent to /setup before setup, then blocks /setup once complete', async () => {
    const { service } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);

    const beforeSetupApprove = await runHandle({
      service,
      pathname: '/manage/approve',
      cookieToken: signIn.token
    });
    expect(beforeSetupApprove.resolved).toBe(false);
    expect(beforeSetupApprove.response.status).toBe(303);
    expect(beforeSetupApprove.response.headers.get('location')).toBe('/setup');

    const beforeSetupPage = await runHandle({
      service,
      pathname: '/setup',
      cookieToken: signIn.token
    });
    expect(beforeSetupPage.resolved).toBe(true);
    expect(beforeSetupPage.locals.session?.kind).toBe('parent');

    await service.completeSetup(signIn.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' }]
    });

    const afterSetupPage = await runHandle({
      service,
      pathname: '/setup',
      cookieToken: signIn.token
    });
    expect(afterSetupPage.resolved).toBe(false);
    expect(afterSetupPage.response.status).toBe(303);
    expect(afterSetupPage.response.headers.get('location')).toBe('/manage/approve');

    const afterSetupPost = await runHandle({
      service,
      pathname: '/setup',
      method: 'POST',
      cookieToken: signIn.token
    });
    expect(afterSetupPost.resolved).toBe(false);
    expect(afterSetupPost.response.status).toBe(403);
  });

  it('blocks kid sessions and un-unlocked board sessions from parent pages, actions, and export', async () => {
    const { clock, service } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);
    const setup = await service.completeSetup(signIn.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' }]
    });

    const link = await service.createDeviceLinkCode(setup.session, {
      lockedKidId: setup.kids[0].id
    });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);

    // Kid session can access /home and /api/rev
    const kidHome = await runHandle({
      service,
      pathname: '/home',
      cookieToken: kidDevice.token
    });
    expect(kidHome.resolved).toBe(true);
    expect(kidHome.locals.session?.kind).toBe('kid');

    // Kid session cannot reach /setup, /family, /manage/approve (redirect on GET, 403 on POST/export)
    for (const pathname of ['/setup', '/family', '/manage/approve', '/manage/chores', '/board']) {
      const getRes = await runHandle({ service, pathname, cookieToken: kidDevice.token });
      expect(getRes.resolved).toBe(false);
      expect(getRes.response.status).toBe(303);
      expect(getRes.response.headers.get('location')).toBe('/home');

      const postRes = await runHandle({
        service,
        pathname,
        method: 'POST',
        cookieToken: kidDevice.token
      });
      expect(postRes.resolved).toBe(false);
      expect(postRes.response.status).toBe(403);
    }

    const kidExport = await runHandle({
      service,
      pathname: '/family/export',
      cookieToken: kidDevice.token
    });
    expect(kidExport.resolved).toBe(false);
    expect(kidExport.response.status).toBe(403);

    // Board session: blocked until unlocked with parent PIN, and blocked again after 5 minutes idle
    const board = await service.markDeviceAsFamilyBoard(setup.session);

    const lockedBoardFamily = await runHandle({
      service,
      pathname: '/family',
      cookieToken: board.token
    });
    expect(lockedBoardFamily.resolved).toBe(false);
    expect(lockedBoardFamily.response.status).toBe(303);
    expect(lockedBoardFamily.response.headers.get('location')).toBe('/board');

    await service.switchProfile(board.session, setup.parent.id, '1234');
    const unlockedBoardFamily = await runHandle({
      service,
      pathname: '/family',
      cookieToken: board.token
    });
    expect(unlockedBoardFamily.resolved).toBe(true);
    expect(unlockedBoardFamily.locals.session?.canAccessParent).toBe(true);

    // Advance 5 minutes -> idle timeout locks parent out of board automatically
    clock.advanceMs(5 * 60 * 1000);
    const timedOutBoardFamily = await runHandle({
      service,
      pathname: '/family',
      cookieToken: board.token
    });
    expect(timedOutBoardFamily.resolved).toBe(false);
    expect(timedOutBoardFamily.response.status).toBe(303);
    expect(timedOutBoardFamily.response.headers.get('location')).toBe('/board');
  });

  it('keeps /healthz reachable without session resolution', async () => {
    const { service } = createHarness();
    const res = await runHandle({ service, pathname: '/healthz' });
    expect(res.resolved).toBe(true);
    expect(res.locals.familyService).toBe(service);
  });

  it('blocks percent-encoded parent/setup routes and rejects malformed encodings with 400', async () => {
    const { service } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);
    const setup = await service.completeSetup(signIn.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' }]
    });

    const link = await service.createDeviceLinkCode(setup.session, {
      lockedKidId: setup.kids[0].id
    });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);

    for (const encodedPath of ['/%66amily', '/%6danage/approve', '/%73etup']) {
      const unauth = await runHandle({ service, pathname: encodedPath });
      expect(unauth.resolved).toBe(false);
      expect(unauth.response.status).toBe(303);
      expect(unauth.response.headers.get('location')).toBe('/login');

      const kidGet = await runHandle({
        service,
        pathname: encodedPath,
        cookieToken: kidDevice.token
      });
      expect(kidGet.resolved).toBe(false);
      expect(kidGet.response.status).toBe(303);
      expect(kidGet.response.headers.get('location')).toBe('/home');

      const kidPost = await runHandle({
        service,
        pathname: encodedPath,
        method: 'POST',
        cookieToken: kidDevice.token
      });
      expect(kidPost.resolved).toBe(false);
      expect(kidPost.response.status).toBe(403);
    }

    const encodedExport = await runHandle({
      service,
      pathname: '/%66amily/%65xport',
      cookieToken: kidDevice.token
    });
    expect(encodedExport.resolved).toBe(false);
    expect(encodedExport.response.status).toBe(403);

    const malformed = await runHandle({ service, pathname: '/%ZZ' });
    expect(malformed.resolved).toBe(false);
    expect(malformed.response.status).toBe(400);
  });

  it('rejects cross-origin POST mutations to /api/* with 403 and allows same-origin requests', async () => {
    const { service } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);

    for (const apiPath of [
      '/api/auth/logout',
      '/api/auth/session',
      '/api/profile/lock-board',
      '/api/profile/switch'
    ]) {
      const crossOrigin = await runHandle({
        service,
        pathname: apiPath,
        method: 'POST',
        cookieToken: signIn.token,
        headers: {
          origin: 'https://evil.example',
          'sec-fetch-site': 'cross-site'
        }
      });
      expect(crossOrigin.resolved).toBe(false);
      expect(crossOrigin.response.status).toBe(403);

      const missingOriginBrowser = await runHandle({
        service,
        pathname: apiPath,
        method: 'POST',
        cookieToken: signIn.token,
        headers: {
          'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
        }
      });
      expect(missingOriginBrowser.resolved).toBe(false);
      expect(missingOriginBrowser.response.status).toBe(403);

      const sameOrigin = await runHandle({
        service,
        pathname: apiPath,
        method: 'POST',
        cookieToken: signIn.token,
        headers: {
          origin: 'http://127.0.0.1:4173',
          'sec-fetch-site': 'same-origin'
        }
      });
      expect(sameOrigin.resolved).toBe(true);
    }
  });

  it('slides the 90-day session cookie on authenticated non-/api/rev requests but not on GET /api/rev', async () => {
    const { service } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);
    await service.completeSetup(signIn.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' }]
    });

    const pageRes = await runHandle({
      service,
      pathname: '/manage/approve',
      cookieToken: signIn.token
    });
    expect(pageRes.resolved).toBe(true);
    expect(pageRes.cookiesSet).toHaveLength(1);
    expect(pageRes.cookiesSet[0]).toMatchObject({
      name: SESSION_COOKIE_NAME,
      value: signIn.token,
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 90 * 24 * 60 * 60
      }
    });

    const revRes = await runHandle({
      service,
      pathname: '/api/rev',
      cookieToken: signIn.token
    });
    expect(revRes.resolved).toBe(true);
    expect(revRes.cookiesSet).toHaveLength(0);
  });
});
