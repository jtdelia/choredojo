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
  isRevisionPollRequest,
  isSameOriginApiMutation,
  isSecureRequest,
  normalizePathname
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

  it('decodes percent-encoded pathnames and rejects malformed encodings to prevent guard bypass', () => {
    expect(normalizePathname('/%66amily')).toBe('/family');
    expect(normalizePathname('/%6danage/approve')).toBe('/manage/approve');
    expect(normalizePathname('/%73etup')).toBe('/setup');
    expect(normalizePathname('/%66amily/%65xport')).toBe('/family/export');
    expect(normalizePathname('/foo/../family//')).toBe('/family');
    expect(normalizePathname('/%ZZ')).toBeNull();
    expect(normalizePathname('/family%00')).toBeNull();

    expect(classifyRoute('/%66amily')).toBe('parent_page');
    expect(classifyRoute('/%6danage/approve')).toBe('parent_page');
    expect(classifyRoute('/%73etup')).toBe('setup');
    expect(classifyRoute('/%66amily/%65xport')).toBe('parent_api');
    expect(classifyRoute('/%61pi/rev')).toBe('authenticated_api');
    expect(classifyRoute('/%ZZ')).toBe('invalid');
    expect(isRevisionPollRequest('/%61pi/%72ev', 'GET')).toBe(true);
    expect(isRevisionPollRequest('/api/rev', 'POST')).toBe(false);

    const kid = makeKidSession();
    for (const encodedPath of ['/%66amily', '/%6danage/approve', '/%73etup']) {
      expect(
        evaluateRouteAccess({
          pathname: encodedPath,
          method: 'GET',
          session: kid,
          setupNeeded: false
        })
      ).toEqual({ action: 'redirect', status: 303, location: '/home' });
      expect(
        evaluateRouteAccess({
          pathname: encodedPath,
          method: 'POST',
          session: kid,
          setupNeeded: false
        })
      ).toMatchObject({ action: 'deny', status: 403 });
    }

    expect(
      evaluateRouteAccess({ pathname: '/%ZZ', method: 'GET', session: null, setupNeeded: false })
    ).toMatchObject({ action: 'deny', status: 400 });
  });

  it('enforces same-origin CSRF checks on /api/* mutations while allowing safe reads and same-origin requests', () => {
    const localUrl = new URL('http://127.0.0.1:4173/api/auth/logout');
    const prodUrl = new URL('http://choredojo.run.app/api/profile/lock-board');

    expect(
      isSameOriginApiMutation(localUrl, 'GET', new Headers({ origin: 'https://evil.test' }))
    ).toBe(true);
    expect(
      isSameOriginApiMutation(
        localUrl,
        'POST',
        new Headers({ origin: 'http://127.0.0.1:4173', 'sec-fetch-site': 'same-origin' })
      )
    ).toBe(true);
    expect(
      isSameOriginApiMutation(localUrl, 'POST', new Headers({ 'sec-fetch-site': 'same-origin' }))
    ).toBe(true);
    expect(
      isSameOriginApiMutation(
        prodUrl,
        'POST',
        new Headers({
          'x-forwarded-proto': 'https',
          origin: 'https://choredojo.run.app',
          'sec-fetch-site': 'same-origin'
        })
      )
    ).toBe(true);
    // Non-browser integration test request without browser/origin headers
    expect(isSameOriginApiMutation(localUrl, 'POST', new Headers())).toBe(true);

    // Cross-origin and missing-origin browser mutations must be rejected
    expect(
      isSameOriginApiMutation(localUrl, 'POST', new Headers({ origin: 'https://evil.test' }))
    ).toBe(false);
    expect(isSameOriginApiMutation(localUrl, 'POST', new Headers({ origin: 'null' }))).toBe(false);
    expect(
      isSameOriginApiMutation(localUrl, 'POST', new Headers({ 'sec-fetch-site': 'cross-site' }))
    ).toBe(false);
    expect(
      isSameOriginApiMutation(
        localUrl,
        'POST',
        new Headers({ 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' })
      )
    ).toBe(false);
    expect(
      isSameOriginApiMutation(
        localUrl,
        'POST',
        new Headers({ referer: 'https://evil.test/attack' })
      )
    ).toBe(false);
  });
});
