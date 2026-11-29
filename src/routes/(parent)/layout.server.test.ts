import { describe, expect, it, vi } from 'vitest';
import { parseLocalDay } from '$lib/server/domain';
import type {
  BoardSessionContext,
  FamilyService,
  FamilyStatus,
  KidSessionContext,
  ParentSessionContext,
  PendingApprovalsCount
} from '$lib/server/family-service';
import { load } from './+layout.server';

const READY_FAMILY_STATUS: FamilyStatus = {
  setupNeeded: false,
  family: { name: 'The Dojos', timezone: 'America/Los_Angeles', rev: 1 },
  timezone: 'America/Los_Angeles',
  localDay: parseLocalDay('2026-06-15')
};

const SETUP_NEEDED_STATUS: FamilyStatus = {
  setupNeeded: true,
  family: null,
  timezone: 'America/Los_Angeles',
  localDay: parseLocalDay('2026-06-15')
};

const PARENT_SESSION: ParentSessionContext = {
  kind: 'parent',
  sessionId: 'sess-parent',
  memberId: 'parent-1',
  lockedKidId: null,
  activeMemberId: 'parent-1',
  activeMemberRole: 'parent',
  parentUnlockedAt: null,
  email: 'mom@example.com',
  canAccessParent: true,
  expiresAt: '2026-09-15T00:00:00.000Z',
  lastSeenAt: '2026-06-15T00:00:00.000Z'
};

const KID_SESSION: KidSessionContext = {
  kind: 'kid',
  sessionId: 'sess-kid',
  memberId: null,
  lockedKidId: 'kid-1',
  activeMemberId: 'kid-1',
  activeMemberRole: 'kid',
  parentUnlockedAt: null,
  canAccessParent: false,
  expiresAt: '2026-09-15T00:00:00.000Z',
  lastSeenAt: '2026-06-15T00:00:00.000Z'
};

const LOCKED_BOARD_SESSION: BoardSessionContext = {
  kind: 'board',
  sessionId: 'sess-board',
  memberId: null,
  lockedKidId: null,
  activeMemberId: null,
  activeMemberRole: null,
  parentUnlockedAt: null,
  canAccessParent: false,
  expiresAt: '2026-09-15T00:00:00.000Z',
  lastSeenAt: '2026-06-15T00:00:00.000Z'
};

function makeStubFamilyService(
  pendingCount: PendingApprovalsCount = { total: 0, completions: 0, requests: 0, cashouts: 0 }
): FamilyService {
  return {
    getPendingApprovalsCount: vi.fn(async () => pendingCount)
  } as unknown as FamilyService;
}

function callLayoutLoad(locals: App.Locals) {
  return load({ locals } as Parameters<typeof load>[0]);
}

describe('(parent)/+layout.server.ts defense-in-depth guard', () => {
  it('redirects unauthenticated requests to /login', async () => {
    await expect(
      callLayoutLoad({ session: null, familyStatus: READY_FAMILY_STATUS })
    ).rejects.toMatchObject({ status: 303, location: '/login' });
  });

  it('redirects pre-setup parents to /setup', async () => {
    await expect(
      callLayoutLoad({
        session: {
          ...PARENT_SESSION,
          memberId: null,
          activeMemberId: null,
          activeMemberRole: null
        },
        familyStatus: SETUP_NEEDED_STATUS
      })
    ).rejects.toMatchObject({ status: 303, location: '/setup' });
  });

  it('blocks kid sessions, parents viewing a kid, and locked board sessions', async () => {
    await expect(
      callLayoutLoad({ session: KID_SESSION, familyStatus: READY_FAMILY_STATUS })
    ).rejects.toMatchObject({ status: 303, location: '/home' });

    await expect(
      callLayoutLoad({
        session: {
          ...PARENT_SESSION,
          activeMemberId: 'kid-1',
          activeMemberRole: 'kid',
          canAccessParent: false
        },
        familyStatus: READY_FAMILY_STATUS
      })
    ).rejects.toMatchObject({ status: 303, location: '/home' });

    await expect(
      callLayoutLoad({ session: LOCKED_BOARD_SESSION, familyStatus: READY_FAMILY_STATUS })
    ).rejects.toMatchObject({ status: 303, location: '/board' });
  });

  it('allows active parent sessions and unlocked board parent sessions and exposes pendingApprovalsCount', async () => {
    const parentService = makeStubFamilyService({
      total: 4,
      completions: 3,
      requests: 1,
      cashouts: 0
    });
    await expect(
      callLayoutLoad({
        session: PARENT_SESSION,
        familyStatus: READY_FAMILY_STATUS,
        familyService: parentService
      })
    ).resolves.toEqual({ pendingApprovalsCount: 4 });
    expect(parentService.getPendingApprovalsCount).toHaveBeenCalledWith(PARENT_SESSION);

    const boardParentSession: BoardSessionContext = {
      ...LOCKED_BOARD_SESSION,
      activeMemberId: 'parent-1',
      activeMemberRole: 'parent',
      parentUnlockedAt: '2026-06-15T18:00:00.000Z',
      canAccessParent: true
    };
    const boardService = makeStubFamilyService({
      total: 0,
      completions: 0,
      requests: 0,
      cashouts: 0
    });
    await expect(
      callLayoutLoad({
        session: boardParentSession,
        familyStatus: READY_FAMILY_STATUS,
        familyService: boardService
      })
    ).resolves.toEqual({ pendingApprovalsCount: 0 });
    expect(boardService.getPendingApprovalsCount).toHaveBeenCalledWith(boardParentSession);
  });
});
