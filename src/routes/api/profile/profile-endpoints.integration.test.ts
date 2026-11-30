import { afterAll, beforeEach, describe, expect, it } from 'vitest';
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
import { POST as lockBoardPost } from './lock-board/+server';
import { POST as switchPost } from './switch/+server';
import { POST as touchBoardPost } from './touch-board/+server';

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

async function seedFamily(): Promise<{
  service: FamilyService;
  parentId: string;
  kid1Id: string;
  kid2Id: string;
  parentSession: Awaited<ReturnType<FamilyService['completeSetup']>>['session'];
}> {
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
    kids: [
      { name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' },
      { name: 'Sam', color: 'forest', avatar: 'S', pin: '1357' }
    ]
  });

  return {
    service,
    parentId: setup.parent.id,
    kid1Id: setup.kids[0].id,
    kid2Id: setup.kids[1].id,
    parentSession: setup.session
  };
}

describe('POST /api/profile/switch and POST /api/profile/lock-board (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('allows parent session to switch to a kid and back without PIN', async () => {
    const { service, parentId, kid1Id, parentSession } = await seedFamily();

    const toKid = await switchPost({
      request: new Request('http://127.0.0.1/api/profile/switch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetMemberId: kid1Id })
      }),
      locals: { familyService: service, session: parentSession }
    } as unknown as Parameters<typeof switchPost>[0]);

    expect(toKid.status).toBe(200);
    const toKidBody = (await toKid.json()) as {
      ok: boolean;
      redirectTo: string;
      session: { activeMemberId: string; activeMemberRole: string };
    };
    expect(toKidBody.ok).toBe(true);
    expect(toKidBody.redirectTo).toBe('/home');
    expect(toKidBody.session.activeMemberId).toBe(kid1Id);

    const backToParent = await switchPost({
      request: new Request('http://127.0.0.1/api/profile/switch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetMemberId: parentId })
      }),
      locals: {
        familyService: service,
        session: {
          ...parentSession,
          activeMemberId: kid1Id,
          activeMemberRole: 'kid',
          canAccessParent: false
        }
      }
    } as unknown as Parameters<typeof switchPost>[0]);

    expect(backToParent.status).toBe(200);
    const backBody = (await backToParent.json()) as { ok: boolean; redirectTo: string };
    expect(backBody.redirectTo).toBe('/manage/approve');
  });

  it('enforces PIN, lockout escalation, and blocks parent access on kid devices', async () => {
    const { service, parentId, kid1Id, parentSession } = await seedFamily();

    const link = await service.createDeviceLinkCode(parentSession, { lockedKidId: null });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);

    // Kid device cannot switch to parent -> 403
    const forbidden = await switchPost({
      request: new Request('http://127.0.0.1/api/profile/switch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetMemberId: parentId, pin: '1234' })
      }),
      locals: { familyService: service, session: kidDevice.session }
    } as unknown as Parameters<typeof switchPost>[0]);
    expect(forbidden.status).toBe(403);

    // Switching to kid1 without PIN -> 400 pin_required
    const missingPin = await switchPost({
      request: new Request('http://127.0.0.1/api/profile/switch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetMemberId: kid1Id })
      }),
      locals: { familyService: service, session: kidDevice.session }
    } as unknown as Parameters<typeof switchPost>[0]);
    expect(missingPin.status).toBe(400);
    expect(await missingPin.json()).toMatchObject({ code: 'pin_required' });

    // 4 wrong PINs -> 401 invalid_pin; 5th wrong PIN -> 423 pin_locked
    for (let i = 1; i <= 4; i++) {
      const wrong = await switchPost({
        request: new Request('http://127.0.0.1/api/profile/switch', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ targetMemberId: kid1Id, pin: '0000' })
        }),
        locals: { familyService: service, session: kidDevice.session }
      } as unknown as Parameters<typeof switchPost>[0]);
      expect(wrong.status).toBe(401);
      expect(await wrong.json()).toMatchObject({ code: 'invalid_pin' });
    }

    const locked = await switchPost({
      request: new Request('http://127.0.0.1/api/profile/switch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetMemberId: kid1Id, pin: '0000' })
      }),
      locals: { familyService: service, session: kidDevice.session }
    } as unknown as Parameters<typeof switchPost>[0]);
    expect(locked.status).toBe(423);
    expect(await locked.json()).toMatchObject({
      code: 'pin_locked',
      pinLockout: { locked: true, reason: 'temporary' }
    });
  });

  it('locks a family board back to /board and rejects lock-board on non-board sessions', async () => {
    const { service, parentId, parentSession } = await seedFamily();

    const nonBoard = await lockBoardPost({
      locals: { familyService: service, session: parentSession }
    } as unknown as Parameters<typeof lockBoardPost>[0]);
    expect(nonBoard.status).toBe(403);

    const board = await service.markDeviceAsFamilyBoard(parentSession);
    const unlocked = await service.switchProfile(board.session, parentId, '1234');
    expect(unlocked.canAccessParent).toBe(true);

    const locked = await lockBoardPost({
      locals: { familyService: service, session: unlocked }
    } as unknown as Parameters<typeof lockBoardPost>[0]);
    expect(locked.status).toBe(200);
    expect(await locked.json()).toMatchObject({
      ok: true,
      redirectTo: '/board',
      session: {
        kind: 'board',
        activeMemberId: null,
        canAccessParent: false
      }
    });
  });

  it('allows board sessions to refresh activity via touch-board and rejects non-board sessions', async () => {
    const { service, parentId, parentSession } = await seedFamily();

    const nonBoard = await touchBoardPost({
      locals: { familyService: service, session: parentSession }
    } as unknown as Parameters<typeof touchBoardPost>[0]);
    expect(nonBoard.status).toBe(403);

    const board = await service.markDeviceAsFamilyBoard(parentSession);
    const unlocked = await service.switchProfile(board.session, parentId, '1234');

    const touched = await touchBoardPost({
      locals: { familyService: service, session: unlocked }
    } as unknown as Parameters<typeof touchBoardPost>[0]);
    expect(touched.status).toBe(200);
    expect(await touched.json()).toMatchObject({
      ok: true,
      parentUnlocked: true,
      activeMemberId: parentId
    });
  });
});
