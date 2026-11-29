import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createFamilyService } from '$lib/server/family-service';
import { createFamilyStore, type FamilyStore } from '$lib/server/store';
import { createFakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { load } from './+page.server';

function callHomeLoad(locals: App.Locals = {}) {
  return load({ locals } as Parameters<typeof load>[0]);
}

describe('GET / (+page.server.ts load)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await disposeTestAdminApp();
  });

  it('reports ready and setupNeeded true before a Family document exists', async () => {
    const familyService = createFamilyService({
      store: createFamilyStore(getTestFirestore()),
      clock: createFakeClock('2026-06-15T03:30:00Z'),
      defaultTimezone: 'America/Los_Angeles'
    });

    const data = await callHomeLoad({ familyService });

    expect(data).toEqual({
      familyStatus: {
        state: 'ready',
        setupNeeded: true
      }
    });
  });

  it('reports ready and setupNeeded false when family/main exists without exposing family details unauthenticated', async () => {
    await getTestFirestore().doc('family/main').set({
      name: 'The Smiths',
      timezone: 'America/Los_Angeles',
      rev: 2
    });

    const familyService = createFamilyService({
      store: createFamilyStore(getTestFirestore()),
      clock: createFakeClock('2026-06-15T03:30:00Z'),
      defaultTimezone: 'UTC'
    });

    const data = await callHomeLoad({ familyService });

    expect(data).toEqual({
      familyStatus: {
        state: 'ready',
        setupNeeded: false
      }
    });
    expect(JSON.stringify(data)).not.toContain('The Smiths');
    expect(JSON.stringify(data)).not.toContain('America/Los_Angeles');
  });

  it('degrades gracefully when Firestore is unavailable', async () => {
    const failingStore: Pick<FamilyStore, 'getFamily'> = {
      async getFamily() {
        throw new Error('14 UNAVAILABLE: emulator not running');
      }
    };
    const familyService = createFamilyService({
      store: failingStore,
      clock: createFakeClock('2026-06-15T12:00:00Z')
    });

    const data = await callHomeLoad({ familyService });

    expect(data).toEqual({
      familyStatus: {
        state: 'unavailable'
      }
    });
  });

  it('redirects signed-in sessions to their default destination', async () => {
    const familyService = createFamilyService({
      store: createFamilyStore(getTestFirestore()),
      clock: createFakeClock('2026-06-15T12:00:00Z')
    });

    await expect(
      callHomeLoad({
        familyService,
        session: {
          kind: 'parent',
          sessionId: 'sess-1',
          memberId: null,
          lockedKidId: null,
          activeMemberId: null,
          activeMemberRole: null,
          parentUnlockedAt: null,
          email: 'mom@example.com',
          canAccessParent: true,
          expiresAt: '2026-09-15T12:00:00Z',
          lastSeenAt: '2026-06-15T12:00:00Z'
        }
      })
    ).rejects.toMatchObject({ status: 303, location: '/setup' });

    await getTestFirestore().doc('family/main').set({
      name: 'The Smiths',
      timezone: 'America/Los_Angeles',
      rev: 1
    });

    await expect(
      callHomeLoad({
        familyService,
        session: {
          kind: 'kid',
          sessionId: 'sess-2',
          memberId: null,
          lockedKidId: 'kid-1',
          activeMemberId: 'kid-1',
          activeMemberRole: 'kid',
          parentUnlockedAt: null,
          canAccessParent: false,
          expiresAt: '2026-09-15T12:00:00Z',
          lastSeenAt: '2026-06-15T12:00:00Z'
        }
      })
    ).rejects.toMatchObject({ status: 303, location: '/home' });

    await expect(
      callHomeLoad({
        familyService,
        session: {
          kind: 'board',
          sessionId: 'sess-3',
          memberId: null,
          lockedKidId: null,
          activeMemberId: null,
          activeMemberRole: null,
          parentUnlockedAt: null,
          canAccessParent: false,
          expiresAt: '2026-09-15T12:00:00Z',
          lastSeenAt: '2026-06-15T12:00:00Z'
        }
      })
    ).rejects.toMatchObject({ status: 303, location: '/board' });
  });
});
