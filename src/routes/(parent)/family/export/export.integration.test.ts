import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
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
import { GET } from './+server';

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

describe('GET /family/export (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('returns downloadable sanitized JSON for an authenticated parent', async () => {
    const { service } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
    const signIn = await service.signInWithGoogle(idToken);
    const setup = await service.completeSetup(signIn.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' }]
    });

    await service.createDeviceLinkCode(setup.session, { lockedKidId: setup.kids[0].id });
    await service.updateKidAllowance(setup.session, setup.kids[0].id, {
      cents: 500,
      payday: 5
    });

    const response = await GET({
      locals: {
        familyService: service,
        session: setup.session
      }
    } as Parameters<typeof GET>[0]);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="choredojo-family-export.json"'
    );
    expect(response.headers.get('cache-control')).toBe('no-store');

    const rawText = await response.text();
    expect(rawText).not.toContain('pinHash');
    expect(rawText).not.toContain('tokenHash');
    expect(rawText).not.toContain('codeHash');

    const payload = JSON.parse(rawText) as {
      exportedAt: string;
      family: { name: string; timezone: string };
      members: Array<{
        id: string;
        name: string;
        role: string;
        allowance: { cents: number; payday?: number };
      }>;
      sessions: Array<{ kind: string }>;
      deviceLinks: Array<{ lockedKidId: string | null }>;
    };

    expect(payload.exportedAt).toBe('2026-06-15T18:00:00.000Z');
    expect(payload.family.name).toBe('The Dojos');
    expect(payload.members).toHaveLength(2);
    expect(payload.members.find((m) => m.id === setup.kids[0].id)?.allowance).toEqual({
      cents: 500,
      payday: 5
    });
    expect(payload.sessions.length).toBeGreaterThanOrEqual(1);
    expect(payload.deviceLinks).toHaveLength(1);
  });

  it('rejects unauthenticated requests with 401 and non-parent sessions with 403', async () => {
    const { service } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
    const signIn = await service.signInWithGoogle(idToken);
    const setup = await service.completeSetup(signIn.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' }]
    });

    const unauth = await GET({
      locals: { familyService: service, session: null }
    } as Parameters<typeof GET>[0]);
    expect(unauth.status).toBe(401);

    const link = await service.createDeviceLinkCode(setup.session, {
      lockedKidId: setup.kids[0].id
    });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);
    const kidRes = await GET({
      locals: { familyService: service, session: kidDevice.session }
    } as Parameters<typeof GET>[0]);
    expect(kidRes.status).toBe(403);

    const parentAsKid = await service.switchProfile(setup.session, setup.kids[0].id);
    const parentAsKidRes = await GET({
      locals: { familyService: service, session: parentAsKid }
    } as Parameters<typeof GET>[0]);
    expect(parentAsKidRes.status).toBe(403);

    const parentBack = await service.switchProfile(parentAsKid, setup.parent.id);
    const board = await service.markDeviceAsFamilyBoard(parentBack);
    const lockedBoardRes = await GET({
      locals: { familyService: service, session: board.session }
    } as Parameters<typeof GET>[0]);
    expect(lockedBoardRes.status).toBe(403);

    const unlockedBoard = await service.switchProfile(board.session, setup.parent.id, '1234');
    const unlockedBoardRes = await GET({
      locals: { familyService: service, session: unlockedBoard }
    } as Parameters<typeof GET>[0]);
    expect(unlockedBoardRes.status).toBe(200);
  });

  it('logs only a safe error code and never raw internal exception details on unexpected export failure', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const sensitiveDetail = 'secret-firestore-internal-token-12345';
      const failingService = {
        exportFamilyData: async () => {
          const err = new Error(`Firestore failure: ${sensitiveDetail}`) as Error & {
            code?: string;
          };
          err.code = 'UNAVAILABLE';
          throw err;
        }
      } as unknown as FamilyService;

      const res = await GET({
        locals: { familyService: failingService, session: null }
      } as Parameters<typeof GET>[0]);

      expect(res.status).toBe(500);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      const logged = JSON.stringify(errorSpy.mock.calls);
      expect(logged).toContain('UNAVAILABLE');
      expect(logged).not.toContain(sensitiveDetail);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
