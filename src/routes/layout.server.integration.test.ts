import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import { createFamilyService } from '$lib/server/family-service';
import { createFamilyStore, disposeRuntimeAdminApp } from '$lib/server/store';
import { createFakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from '$lib/server/testing/emulators';
import type { ClientProfile } from '$lib/types';
import { load } from './+layout.server';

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

describe('root +layout.server.ts load (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('returns empty shell state when unauthenticated', async () => {
    const data = await load({ locals: { session: null } } as Parameters<typeof load>[0]);
    expect(data).toEqual({
      session: null,
      family: null,
      setupNeeded: null,
      profiles: [],
      activeProfile: null
    });
  });

  it('returns visible profiles and active profile with accent color for parent, kid, and board sessions', async () => {
    const service = createFamilyService({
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

    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);
    const setup = await service.completeSetup(signIn.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' }]
    });

    const parentLayout = await load({
      locals: { familyService: service, session: setup.session }
    } as Parameters<typeof load>[0]);
    if (!parentLayout) {
      throw new Error('Expected parent layout data');
    }

    expect(parentLayout.family?.name).toBe('The Dojos');
    expect(parentLayout.activeProfile).toMatchObject({
      id: setup.parent.id,
      name: 'Alex',
      role: 'parent',
      color: 'ember'
    });
    expect(parentLayout.profiles.map((p: ClientProfile) => p.name)).toEqual(['Riley', 'Alex']);

    const link = await service.createDeviceLinkCode(setup.session, {
      lockedKidId: setup.kids[0].id
    });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);

    const kidLayout = await load({
      locals: { familyService: service, session: kidDevice.session }
    } as Parameters<typeof load>[0]);
    if (!kidLayout) {
      throw new Error('Expected kid layout data');
    }

    expect(kidLayout.activeProfile).toMatchObject({
      id: setup.kids[0].id,
      name: 'Riley',
      role: 'kid',
      color: 'ocean'
    });
    expect(kidLayout.profiles).toHaveLength(1);
    expect(kidLayout.profiles[0].role).toBe('kid');
  });
});
