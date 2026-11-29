import type { RequestEvent } from '@sveltejs/kit';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { handle } from '../../../hooks.server';
import { GET } from './+server';

const FAST_PIN_PARAMS = { t: 1, m: 1024, p: 1, dkLen: 32 };

async function issueEmulatorGoogleIdToken(email: string): Promise<string> {
  const { authHost } = getEmulatorConfig();
  const postBody = new URLSearchParams({
    id_token: JSON.stringify({
      sub: `google-${email}`,
      email,
      email_verified: true,
      name: 'Alex'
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

describe('GET /api/rev (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('returns 401 when unauthenticated', async () => {
    const store = createFamilyStore(getTestFirestore());
    const service = createFamilyService({
      store,
      clock: createFakeClock('2026-06-15T18:00:00.000Z')
    });

    const response = await GET({
      locals: { familyService: service, session: null }
    } as Parameters<typeof GET>[0]);

    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('returns the current family revision in a single getRevision read and updates after writes', async () => {
    const store = createFamilyStore(getTestFirestore());
    const getRevisionSpy = vi.spyOn(store, 'getRevision');
    const getFamilySpy = vi.spyOn(store, 'getFamily');

    const service: FamilyService = createFamilyService({
      store,
      clock: createFakeClock('2026-06-15T18:00:00.000Z'),
      googleVerifier: createGoogleIdTokenVerifier({
        auth: getTestAuth(),
        allowlist: ['mom@example.com']
      }),
      allowlistedParentEmails: ['mom@example.com'],
      pinHashParams: FAST_PIN_PARAMS
    });

    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);
    const setup = await service.completeSetup(signIn.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' }]
    });

    getRevisionSpy.mockClear();
    getFamilySpy.mockClear();

    const first = await GET({
      locals: { familyService: service, session: setup.session }
    } as Parameters<typeof GET>[0]);

    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(await first.json()).toEqual({ rev: 1 });
    expect(getRevisionSpy).toHaveBeenCalledTimes(1);
    expect(getFamilySpy).not.toHaveBeenCalled();

    await service.updateFamilyTimezone(setup.session, 'America/New_York');

    const second = await GET({
      locals: { familyService: service, session: setup.session }
    } as Parameters<typeof GET>[0]);

    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ rev: 2 });
  });

  it('performs zero session writes, zero cookie updates, and strictly bounded reads through hooks.server.ts', async () => {
    const store = createFamilyStore(getTestFirestore());
    const getSessionSpy = vi.spyOn(store, 'getSession');
    const updateSessionSpy = vi.spyOn(store, 'updateSession');
    const deleteSessionSpy = vi.spyOn(store, 'deleteSession');
    const getMemberSpy = vi.spyOn(store, 'getMember');
    const getFamilySpy = vi.spyOn(store, 'getFamily');
    const getRevisionSpy = vi.spyOn(store, 'getRevision');

    const service: FamilyService = createFamilyService({
      store,
      clock: createFakeClock('2026-06-15T18:00:00.000Z'),
      googleVerifier: createGoogleIdTokenVerifier({
        auth: getTestAuth(),
        allowlist: ['mom@example.com']
      }),
      allowlistedParentEmails: ['mom@example.com'],
      pinHashParams: FAST_PIN_PARAMS
    });

    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);
    await service.completeSetup(signIn.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' }]
    });

    getSessionSpy.mockClear();
    updateSessionSpy.mockClear();
    deleteSessionSpy.mockClear();
    getMemberSpy.mockClear();
    getFamilySpy.mockClear();
    getRevisionSpy.mockClear();

    const cookiesSet: string[] = [];
    const url = new URL('http://127.0.0.1:4173/api/rev');
    const event = {
      url,
      request: new Request(url, { method: 'GET' }),
      locals: { familyService: service },
      cookies: {
        get: (name: string) => (name === SESSION_COOKIE_NAME ? signIn.token : undefined),
        set: (name: string) => {
          cookiesSet.push(name);
        },
        delete: (name: string) => {
          cookiesSet.push(name);
        }
      }
    } as unknown as RequestEvent;

    const response = await handle({
      event,
      resolve: async (resolvedEvent) =>
        GET({ locals: resolvedEvent.locals } as Parameters<typeof GET>[0])
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ rev: 1 });
    expect(updateSessionSpy).not.toHaveBeenCalled();
    expect(deleteSessionSpy).not.toHaveBeenCalled();
    expect(getMemberSpy).not.toHaveBeenCalled();
    expect(getFamilySpy).not.toHaveBeenCalled();
    expect(getSessionSpy).toHaveBeenCalledTimes(1);
    expect(getRevisionSpy).toHaveBeenCalledTimes(1);
    expect(cookiesSet).toHaveLength(0);
  });
});
