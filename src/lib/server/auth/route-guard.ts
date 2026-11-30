import type { SessionContext } from '$lib/server/family-service';

export type RouteCategory =
  | 'invalid'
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
  | { action: 'deny'; status: 400 | 401 | 403; message: string };

export interface EvaluateRouteAccessInput {
  pathname: string;
  method: string;
  session: SessionContext | null;
  setupNeeded: boolean;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

export function normalizePathname(rawPathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }

  if (decoded.includes('\0')) {
    return null;
  }

  const collapsed = decoded.replace(/\/{2,}/g, '/');
  const rawSegments = collapsed.split('/');
  const resolved: string[] = [];

  for (const segment of rawSegments) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }

  return `/${resolved.join('/')}`;
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function classifyRoute(rawPathname: string): RouteCategory {
  const pathname = normalizePathname(rawPathname);
  if (pathname === null) {
    return 'invalid';
  }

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

export function isSafeHttpMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS';
}

export function isRevisionPollRequest(rawPathname: string, method: string): boolean {
  return isReadMethod(method) && normalizePathname(rawPathname) === '/api/rev';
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

function getAllowedOrigins(url: URL, headers: Headers): Set<string> {
  const allowed = new Set<string>([url.origin]);
  const scheme = isSecureRequest(url, headers) ? 'https:' : url.protocol;
  const forwardedHost = headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || headers.get('host')?.trim() || url.host;
  if (host) {
    allowed.add(`${scheme}//${host}`);
  }
  return allowed;
}

function isLikelyBrowserUserAgent(userAgent: string | null): boolean {
  if (!userAgent) {
    return false;
  }
  return /\b(Mozilla|Chrome|Safari|Firefox|Edg|Opera|WebKit)\b/i.test(userAgent);
}

export function isSameOriginApiMutation(url: URL, method: string, headers: Headers): boolean {
  if (isSafeHttpMethod(method)) {
    return true;
  }

  const allowedOrigins = getAllowedOrigins(url, headers);
  const origin = headers.get('origin')?.trim() ?? null;
  const fetchSite = headers.get('sec-fetch-site')?.trim().toLowerCase() ?? null;
  const referer = headers.get('referer')?.trim() ?? null;

  if (origin !== null && origin.length > 0) {
    if (origin === 'null' || !allowedOrigins.has(origin)) {
      return false;
    }
    if (fetchSite !== null && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      return false;
    }
    return true;
  }

  if (fetchSite !== null && fetchSite.length > 0) {
    return fetchSite === 'same-origin';
  }

  if (referer !== null && referer.length > 0) {
    try {
      return allowedOrigins.has(new URL(referer).origin);
    } catch {
      return false;
    }
  }

  if (isLikelyBrowserUserAgent(headers.get('user-agent'))) {
    return false;
  }

  return true;
}

export function evaluateRouteAccess(input: EvaluateRouteAccessInput): RouteAccessDecision {
  const category = classifyRoute(input.pathname);
  const read = isReadMethod(input.method);

  switch (category) {
    case 'invalid':
      return { action: 'deny', status: 400, message: 'Malformed request path.' };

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
