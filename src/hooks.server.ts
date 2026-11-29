import { json, type Handle } from '@sveltejs/kit';
import {
  classifyRoute,
  evaluateRouteAccess,
  getClearSessionCookieOptions,
  isSecureRequest,
  serializeClearSessionCookie,
  SESSION_COOKIE_NAME,
  type RouteAccessDecision
} from '$lib/server/auth';
import { getFamilyService } from '$lib/server/family-service';

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

function createEarlyHeaders(clearCookieHeader: string | null): Headers {
  const headers = new Headers({
    'Cache-Control': 'no-store'
  });
  if (clearCookieHeader) {
    headers.append('Set-Cookie', clearCookieHeader);
  }
  return headers;
}

function respondForGuardDecision(
  decision: Exclude<RouteAccessDecision, { action: 'allow' }>,
  clearCookieHeader: string | null
): Response {
  const headers = createEarlyHeaders(clearCookieHeader);

  switch (decision.action) {
    case 'redirect':
      headers.set('Location', decision.location);
      return new Response(null, {
        status: decision.status,
        headers
      });
    case 'deny':
      return json(
        { error: decision.message },
        {
          status: decision.status,
          headers
        }
      );
    default:
      return assertNever(decision);
  }
}

export const handle: Handle = async ({ event, resolve }) => {
  const familyService = event.locals.familyService ?? getFamilyService();
  event.locals.familyService = familyService;

  const category = classifyRoute(event.url.pathname);
  if (category === 'bypass') {
    event.locals.session = null;
    event.locals.rawSessionToken = null;
    event.locals.familyStatus = null;
    return resolve(event);
  }

  const rawSessionToken = event.cookies.get(SESSION_COOKIE_NAME) ?? null;
  event.locals.rawSessionToken = rawSessionToken;

  if (category === 'auth_api' || category === 'join' || category === 'other') {
    event.locals.session = null;
    event.locals.familyStatus = null;
    return resolve(event);
  }

  const secureCookie = isSecureRequest(event.url, event.request.headers);
  let clearCookieHeader: string | null = null;
  let session = null;

  if (rawSessionToken) {
    session = await familyService.resolveSession(rawSessionToken);
    if (!session) {
      event.cookies.set(
        SESSION_COOKIE_NAME,
        '',
        getClearSessionCookieOptions({ secure: secureCookie })
      );
      clearCookieHeader = serializeClearSessionCookie({ secure: secureCookie });
      event.locals.rawSessionToken = null;
    }
  }
  event.locals.session = session;

  // Keep /api/rev and authenticated API routes to a single Firestore read in the route handler.
  if (category === 'authenticated_api') {
    event.locals.familyStatus = null;
    const decision = evaluateRouteAccess({
      pathname: event.url.pathname,
      method: event.request.method,
      session,
      setupNeeded: false
    });
    if (decision.action !== 'allow') {
      return respondForGuardDecision(decision, clearCookieHeader);
    }
    return resolve(event);
  }

  // Unauthenticated requests to protected routes redirect/401 without needing a Firestore read.
  if (!session) {
    event.locals.familyStatus = null;
    const decision = evaluateRouteAccess({
      pathname: event.url.pathname,
      method: event.request.method,
      session: null,
      setupNeeded: false
    });
    if (decision.action !== 'allow') {
      return respondForGuardDecision(decision, clearCookieHeader);
    }
    return resolve(event);
  }

  const familyStatus = await familyService.getFamilyStatus();
  event.locals.familyStatus = familyStatus;

  const decision = evaluateRouteAccess({
    pathname: event.url.pathname,
    method: event.request.method,
    session,
    setupNeeded: familyStatus.setupNeeded
  });

  if (decision.action !== 'allow') {
    return respondForGuardDecision(decision, clearCookieHeader);
  }

  return resolve(event);
};
