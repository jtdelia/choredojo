import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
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
});
