import { describe, expect, it } from 'vitest';
import type {
  BoardSessionContext,
  KidSessionContext,
  ParentSessionContext
} from '$lib/server/family-service';
import {
  classifyRoute,
  defaultDestinationForSession,
  evaluateRouteAccess,
  isSecureRequest
} from './route-guard';

function makeParentSession(overrides: Partial<ParentSessionContext> = {}): ParentSessionContext {
  return {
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
    lastSeenAt: '2026-06-15T00:00:00.000Z',
    ...overrides
  };
}

function makeKidSession(overrides: Partial<KidSessionContext> = {}): KidSessionContext {
  return {
    kind: 'kid',
    sessionId: 'sess-kid',
    memberId: null,
    lockedKidId: 'kid-1',
    activeMemberId: 'kid-1',
    activeMemberRole: 'kid',
    parentUnlockedAt: null,
    canAccessParent: false,
    expiresAt: '2026-09-15T00:00:00.000Z',
    lastSeenAt: '2026-06-15T00:00:00.000Z',
    ...overrides
  };
}

function makeBoardSession(overrides: Partial<BoardSessionContext> = {}): BoardSessionContext {
  return {
    kind: 'board',
    sessionId: 'sess-board',
    memberId: null,
    lockedKidId: null,
    activeMemberId: null,
    activeMemberRole: null,
    parentUnlockedAt: null,
    canAccessParent: false,
    expiresAt: '2026-09-15T00:00:00.000Z',
    lastSeenAt: '2026-06-15T00:00:00.000Z',
    ...overrides
  };
}

describe('route classification & guard policy', () => {
  it('classifies infrastructure, public, auth, parent, kid, board, and API routes accurately', () => {
    expect(classifyRoute('/healthz')).toBe('bypass');
    expect(classifyRoute('/__/auth/handler')).toBe('bypass');
    expect(classifyRoute('/__/auth/iframe')).toBe('bypass');
    expect(classifyRoute('/internal/tick')).toBe('bypass');
    expect(classifyRoute('/api/auth/session')).toBe('auth_api');
    expect(classifyRoute('/api/auth/logout')).toBe('auth_api');
    expect(classifyRoute('/')).toBe('landing');
    expect(classifyRoute('/login')).toBe('login');
    expect(classifyRoute('/join')).toBe('join');
    expect(classifyRoute('/setup')).toBe('setup');
    expect(classifyRoute('/family')).toBe('parent_page');
    expect(classifyRoute('/family/export')).toBe('parent_api');
    expect(classifyRoute('/manage/approve')).toBe('parent_page');
    expect(classifyRoute('/manage/chores')).toBe('parent_page');
    expect(classifyRoute('/home')).toBe('kid_page');
    expect(classifyRoute('/progress')).toBe('kid_page');
    expect(classifyRoute('/wallet')).toBe('kid_page');
    expect(classifyRoute('/board')).toBe('board_page');
    expect(classifyRoute('/api/rev')).toBe('authenticated_api');
    expect(classifyRoute('/api/profile/switch')).toBe('authenticated_api');
    expect(classifyRoute('/api/profile/lock-board')).toBe('authenticated_api');
  });

  it('redirects unauthenticated page requests to /login and returns 401 on APIs and actions', () => {
    expect(
      evaluateRouteAccess({ pathname: '/', method: 'GET', session: null, setupNeeded: false })
    ).toEqual({ action: 'allow' });
    expect(
      evaluateRouteAccess({ pathname: '/login', method: 'GET', session: null, setupNeeded: false })
    ).toEqual({ action: 'allow' });
    expect(
      evaluateRouteAccess({ pathname: '/join', method: 'POST', session: null, setupNeeded: false })
    ).toEqual({ action: 'allow' });

    for (const pathname of [
      '/setup',
      '/family',
      '/manage/approve',
      '/manage/chores',
      '/home',
      '/progress',
      '/wallet',
      '/board'
    ]) {
      expect(
        evaluateRouteAccess({ pathname, method: 'GET', session: null, setupNeeded: false })
      ).toEqual({ action: 'redirect', status: 303, location: '/login' });

      expect(
        evaluateRouteAccess({ pathname, method: 'POST', session: null, setupNeeded: false })
      ).toMatchObject({ action: 'deny', status: 401 });
    }

    for (const pathname of ['/family/export', '/api/rev', '/api/profile/switch']) {
      expect(
        evaluateRouteAccess({ pathname, method: 'GET', session: null, setupNeeded: false })
      ).toMatchObject({ action: 'deny', status: 401 });
    }
  });

  it('routes allowlisted parents to /setup before family exists and blocks /setup afterwards', () => {
    const preSetupParent = makeParentSession({
      memberId: null,
      activeMemberId: null,
      activeMemberRole: null,
      canAccessParent: true
    });

    expect(defaultDestinationForSession(preSetupParent, true)).toBe('/setup');
    expect(
      evaluateRouteAccess({
        pathname: '/setup',
        method: 'GET',
        session: preSetupParent,
        setupNeeded: true
      })
    ).toEqual({ action: 'allow' });
    expect(
      evaluateRouteAccess({
        pathname: '/setup',
        method: 'POST',
        session: preSetupParent,
        setupNeeded: true
      })
    ).toEqual({ action: 'allow' });
    expect(
      evaluateRouteAccess({
        pathname: '/manage/approve',
        method: 'GET',
        session: preSetupParent,
        setupNeeded: true
      })
    ).toEqual({ action: 'redirect', status: 303, location: '/setup' });
    expect(
      evaluateRouteAccess({
        pathname: '/login',
        method: 'GET',
        session: preSetupParent,
        setupNeeded: true
      })
    ).toEqual({ action: 'redirect', status: 303, location: '/setup' });

    const activeParent = makeParentSession();
    expect(
      evaluateRouteAccess({
        pathname: '/setup',
        method: 'GET',
        session: activeParent,
        setupNeeded: false
      })
    ).toEqual({ action: 'redirect', status: 303, location: '/manage/approve' });
    expect(
      evaluateRouteAccess({
        pathname: '/setup',
        method: 'POST',
        session: activeParent,
        setupNeeded: false
      })
    ).toMatchObject({ action: 'deny', status: 403 });
  });

  it('strictly blocks kid sessions from /setup, /family, /family/export, /manage/*, and /board', () => {
    const kid = makeKidSession();
    expect(defaultDestinationForSession(kid, false)).toBe('/home');

    for (const pathname of ['/home', '/progress', '/wallet', '/api/rev', '/api/profile/switch']) {
      expect(
        evaluateRouteAccess({ pathname, method: 'GET', session: kid, setupNeeded: false })
      ).toEqual({ action: 'allow' });
    }

    for (const pathname of ['/setup', '/family', '/manage/approve', '/manage/chores', '/board']) {
      expect(
        evaluateRouteAccess({ pathname, method: 'GET', session: kid, setupNeeded: false })
      ).toEqual({ action: 'redirect', status: 303, location: '/home' });

      expect(
        evaluateRouteAccess({ pathname, method: 'POST', session: kid, setupNeeded: false })
      ).toMatchObject({ action: 'deny', status: 403 });
    }

    expect(
      evaluateRouteAccess({
        pathname: '/family/export',
        method: 'GET',
        session: kid,
        setupNeeded: false
      })
    ).toMatchObject({ action: 'deny', status: 403 });
  });

  it('blocks un-unlocked board sessions from parent routes and allows unlocked board parents', () => {
    const lockedBoard = makeBoardSession();
    expect(defaultDestinationForSession(lockedBoard, false)).toBe('/board');
    expect(
      evaluateRouteAccess({
        pathname: '/board',
        method: 'GET',
        session: lockedBoard,
        setupNeeded: false
      })
    ).toEqual({ action: 'allow' });

    for (const pathname of ['/setup', '/family', '/manage/approve', '/manage/chores', '/home']) {
      expect(
        evaluateRouteAccess({ pathname, method: 'GET', session: lockedBoard, setupNeeded: false })
      ).toEqual({ action: 'redirect', status: 303, location: '/board' });

      expect(
        evaluateRouteAccess({ pathname, method: 'POST', session: lockedBoard, setupNeeded: false })
      ).toMatchObject({ action: 'deny', status: 403 });
    }

    expect(
      evaluateRouteAccess({
        pathname: '/family/export',
        method: 'GET',
        session: lockedBoard,
        setupNeeded: false
      })
    ).toMatchObject({ action: 'deny', status: 403 });

    const boardWithKid = makeBoardSession({
      activeMemberId: 'kid-1',
      activeMemberRole: 'kid',
      canAccessParent: false
    });
    expect(
      evaluateRouteAccess({
        pathname: '/home',
        method: 'GET',
        session: boardWithKid,
        setupNeeded: false
      })
    ).toEqual({ action: 'allow' });
    expect(
      evaluateRouteAccess({
        pathname: '/board',
        method: 'GET',
        session: boardWithKid,
        setupNeeded: false
      })
    ).toEqual({ action: 'allow' });
    expect(
      evaluateRouteAccess({
        pathname: '/manage/approve',
        method: 'GET',
        session: boardWithKid,
        setupNeeded: false
      })
    ).toEqual({ action: 'redirect', status: 303, location: '/home' });

    const unlockedBoard = makeBoardSession({
      activeMemberId: 'parent-1',
      activeMemberRole: 'parent',
      parentUnlockedAt: '2026-06-15T00:00:00.000Z',
      canAccessParent: true
    });
    expect(
      evaluateRouteAccess({
        pathname: '/manage/approve',
        method: 'GET',
        session: unlockedBoard,
        setupNeeded: false
      })
    ).toEqual({ action: 'allow' });
    expect(
      evaluateRouteAccess({
        pathname: '/family',
        method: 'POST',
        session: unlockedBoard,
        setupNeeded: false
      })
    ).toEqual({ action: 'allow' });
    expect(
      evaluateRouteAccess({
        pathname: '/family/export',
        method: 'GET',
        session: unlockedBoard,
        setupNeeded: false
      })
    ).toEqual({ action: 'allow' });
  });

  it('allows parents on their own phone to access kid routes when switched to a kid profile', () => {
    const parentViewingKid = makeParentSession({
      activeMemberId: 'kid-1',
      activeMemberRole: 'kid',
      canAccessParent: false
    });

    expect(
      evaluateRouteAccess({
        pathname: '/home',
        method: 'GET',
        session: parentViewingKid,
        setupNeeded: false
      })
    ).toEqual({ action: 'allow' });
    expect(
      evaluateRouteAccess({
        pathname: '/family',
        method: 'GET',
        session: parentViewingKid,
        setupNeeded: false
      })
    ).toEqual({ action: 'redirect', status: 303, location: '/home' });
    expect(
      evaluateRouteAccess({
        pathname: '/family',
        method: 'POST',
        session: parentViewingKid,
        setupNeeded: false
      })
    ).toMatchObject({ action: 'deny', status: 403 });
  });

  it('detects HTTPS and x-forwarded-proto for secure cookies', () => {
    expect(isSecureRequest(new URL('https://app.example.com/login'), new Headers())).toBe(true);
    expect(
      isSecureRequest(
        new URL('http://127.0.0.1:4173/login'),
        new Headers({ 'x-forwarded-proto': 'https' })
      )
    ).toBe(true);
    expect(isSecureRequest(new URL('http://127.0.0.1:4173/login'), new Headers())).toBe(false);
  });
});
