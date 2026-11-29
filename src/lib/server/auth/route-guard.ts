import type { SessionContext } from '$lib/server/family-service';

export type RouteCategory =
  | 'bypass'
  | 'auth_api'
  | 'landing'
  | 'login'
  | 'join'
  | 'setup'
  | 'parent_page'
  | 'parent_api'
  | 'kid_page'
  | 'board_page'
  | 'authenticated_api'
  | 'other';

export type RouteAccessDecision =
  | { action: 'allow' }
  | { action: 'redirect'; status: 303; location: string }
  | { action: 'deny'; status: 401 | 403; message: string };

export interface EvaluateRouteAccessInput {
  pathname: string;
  method: string;
  session: SessionContext | null;
  setupNeeded: boolean;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

function normalizePathname(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function classifyRoute(rawPathname: string): RouteCategory {
  const pathname = normalizePathname(rawPathname);

  if (
    pathname === '/healthz' ||
    matchesPrefix(pathname, '/__/auth') ||
    matchesPrefix(pathname, '/internal')
  ) {
    return 'bypass';
  }

  if (matchesPrefix(pathname, '/api/auth')) {
    return 'auth_api';
  }

  if (pathname === '/') {
    return 'landing';
  }

  if (pathname === '/login') {
    return 'login';
  }

  if (matchesPrefix(pathname, '/join')) {
    return 'join';
  }

  if (matchesPrefix(pathname, '/setup')) {
    return 'setup';
  }

  if (matchesPrefix(pathname, '/family/export')) {
    return 'parent_api';
  }

  if (matchesPrefix(pathname, '/family') || matchesPrefix(pathname, '/manage')) {
    return 'parent_page';
  }

  if (
    matchesPrefix(pathname, '/home') ||
    matchesPrefix(pathname, '/progress') ||
    matchesPrefix(pathname, '/wallet')
  ) {
    return 'kid_page';
  }

  if (matchesPrefix(pathname, '/board')) {
    return 'board_page';
  }

  if (matchesPrefix(pathname, '/api')) {
    return 'authenticated_api';
  }

  return 'other';
}

export function defaultDestinationForSession(
  session: SessionContext,
  setupNeeded: boolean
): string {
  if (setupNeeded) {
    return session.kind === 'parent' ? '/setup' : '/login';
  }

  switch (session.kind) {
    case 'parent':
      return session.canAccessParent ? '/manage/approve' : '/home';
    case 'board':
      if (session.canAccessParent) {
        return '/manage/approve';
      }
      return session.activeMemberRole === 'kid' ? '/home' : '/board';
    case 'kid':
      return '/home';
    default:
      return assertNever(session);
  }
}

export function isReadMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper === 'GET' || upper === 'HEAD';
}

export function isSecureRequest(url: URL, headers: Headers): boolean {
  if (url.protocol === 'https:') {
    return true;
  }
  const forwardedProto = headers.get('x-forwarded-proto');
  if (!forwardedProto) {
    return false;
  }
  return forwardedProto.split(',')[0]?.trim().toLowerCase() === 'https';
}

export function evaluateRouteAccess(input: EvaluateRouteAccessInput): RouteAccessDecision {
  const category = classifyRoute(input.pathname);
  const read = isReadMethod(input.method);

  switch (category) {
    case 'bypass':
    case 'auth_api':
    case 'join':
    case 'other':
      return { action: 'allow' };

    case 'landing':
    case 'login': {
      if (!input.session) {
        return { action: 'allow' };
      }
      if (read) {
        return {
          action: 'redirect',
          status: 303,
          location: defaultDestinationForSession(input.session, input.setupNeeded)
        };
      }
      return { action: 'allow' };
    }

    case 'authenticated_api': {
      if (!input.session) {
        return { action: 'deny', status: 401, message: 'Authentication required.' };
      }
      return { action: 'allow' };
    }

    case 'setup': {
      if (!input.session) {
        return read
          ? { action: 'redirect', status: 303, location: '/login' }
          : { action: 'deny', status: 401, message: 'Authentication required.' };
      }

      if (input.setupNeeded) {
        if (input.session.kind === 'parent') {
          return { action: 'allow' };
        }
        return read
          ? { action: 'redirect', status: 303, location: '/login' }
          : { action: 'deny', status: 403, message: 'Only a parent can complete family setup.' };
      }

      if (read) {
        return {
          action: 'redirect',
          status: 303,
          location: defaultDestinationForSession(input.session, false)
        };
      }

      return {
        action: 'deny',
        status: 403,
        message: 'Family setup has already been completed.'
      };
    }

    case 'parent_api': {
      if (!input.session) {
        return { action: 'deny', status: 401, message: 'Authentication required.' };
      }
      if (input.setupNeeded) {
        return { action: 'deny', status: 403, message: 'Family setup must be completed first.' };
      }
      if (!input.session.canAccessParent) {
        return { action: 'deny', status: 403, message: 'Parent access is required.' };
      }
      return { action: 'allow' };
    }

    case 'parent_page': {
      if (!input.session) {
        return read
          ? { action: 'redirect', status: 303, location: '/login' }
          : { action: 'deny', status: 401, message: 'Authentication required.' };
      }

      if (input.setupNeeded) {
        return read
          ? {
              action: 'redirect',
              status: 303,
              location: defaultDestinationForSession(input.session, true)
            }
          : { action: 'deny', status: 403, message: 'Family setup must be completed first.' };
      }

      if (!input.session.canAccessParent) {
        return read
          ? {
              action: 'redirect',
              status: 303,
              location: defaultDestinationForSession(input.session, false)
            }
          : { action: 'deny', status: 403, message: 'Parent access is required.' };
      }

      return { action: 'allow' };
    }

    case 'kid_page': {
      if (!input.session) {
        return read
          ? { action: 'redirect', status: 303, location: '/login' }
          : { action: 'deny', status: 401, message: 'Authentication required.' };
      }

      if (input.setupNeeded) {
        return read
          ? {
              action: 'redirect',
              status: 303,
              location: defaultDestinationForSession(input.session, true)
            }
          : { action: 'deny', status: 403, message: 'Family setup must be completed first.' };
      }

      switch (input.session.kind) {
        case 'kid':
          return { action: 'allow' };
        case 'parent':
        case 'board': {
          if (input.session.activeMemberRole === 'kid') {
            return { action: 'allow' };
          }
          return read
            ? {
                action: 'redirect',
                status: 303,
                location: defaultDestinationForSession(input.session, false)
              }
            : { action: 'deny', status: 403, message: 'Switch to a kid profile first.' };
        }
        default:
          return assertNever(input.session);
      }
    }

    case 'board_page': {
      if (!input.session) {
        return read
          ? { action: 'redirect', status: 303, location: '/login' }
          : { action: 'deny', status: 401, message: 'Authentication required.' };
      }

      if (input.setupNeeded) {
        return read
          ? {
              action: 'redirect',
              status: 303,
              location: defaultDestinationForSession(input.session, true)
            }
          : { action: 'deny', status: 403, message: 'Family setup must be completed first.' };
      }

      if (input.session.kind === 'board') {
        return { action: 'allow' };
      }

      return read
        ? {
            action: 'redirect',
            status: 303,
            location: defaultDestinationForSession(input.session, false)
          }
        : { action: 'deny', status: 403, message: 'Only a family board can access this view.' };
    }

    default:
      return assertNever(category);
  }
}
