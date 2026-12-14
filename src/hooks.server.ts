import { json, type Handle } from '@sveltejs/kit';
import {
  classifyRoute,
  evaluateRouteAccess,
  getClearSessionCookieOptions,
  getSessionCookieOptions,
  isRevisionPollRequest,
  isSameOriginApiMutation,
  isSecureRequest,
  normalizePathname,
  serializeClearSessionCookie,
  serializeSessionCookie,
  SESSION_COOKIE_NAME,
  type RouteAccessDecision
} from '$lib/server/auth';
import { getFamilyService } from '$lib/server/family-service';

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

function createEarlyHeaders(setCookieHeader: string | null): Headers {
  const headers = new Headers({
    'Cache-Control': 'no-store'
  });
  if (setCookieHeader) {
    headers.append('Set-Cookie', setCookieHeader);
  }
  return headers;
}

function respondForGuardDecision(
  decision: Exclude<RouteAccessDecision, { action: 'allow' }>,
  setCookieHeader: string | null
): Response {
  const headers = createEarlyHeaders(setCookieHeader);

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
  if (category === 'invalid') {
    event.locals.session = null;
    event.locals.rawSessionToken = null;
    event.locals.familyStatus = null;
    return respondForGuardDecision(
      { action: 'deny', status: 400, message: 'Malformed request path.' },
      null
    );
  }

  if (category === 'bypass') {
    event.locals.session = null;
    event.locals.rawSessionToken = null;
    event.locals.familyStatus = null;
    return resolve(event);
  }

  if (
    (category === 'auth_api' || category === 'authenticated_api') &&
    !isSameOriginApiMutation(event.url, event.request.method, event.request.headers)
  ) {
    event.locals.session = null;
    event.locals.rawSessionToken = null;
    event.locals.familyStatus = null;
    return respondForGuardDecision(
      { action: 'deny', status: 403, message: 'Cross-origin request forbidden.' },
      null
    );
  }

  const rawSessionToken = event.cookies.get(SESSION_COOKIE_NAME) ?? null;
  event.locals.rawSessionToken = rawSessionToken;

  if (category === 'auth_api' || category === 'join' || category === 'other') {
    event.locals.session = null;
    event.locals.familyStatus = null;
    return resolve(event);
  }

  const secureCookie = isSecureRequest(event.url, event.request.headers);
  const isRevPoll = isRevisionPollRequest(event.url.pathname, event.request.method);
  let earlyCookieHeader: string | null = null;
  let session = null;

  if (rawSessionToken) {
    session = await familyService.resolveSession(rawSessionToken, {
      touch: !isRevPoll
    });
    if (!session) {
      event.cookies.set(
        SESSION_COOKIE_NAME,
        '',
        getClearSessionCookieOptions({ secure: secureCookie })
      );
      earlyCookieHeader = serializeClearSessionCookie({ secure: secureCookie });
      event.locals.rawSessionToken = null;
    } else if (!isRevPoll) {
      event.cookies.set(
        SESSION_COOKIE_NAME,
        rawSessionToken,
        getSessionCookieOptions({ secure: secureCookie })
      );
      earlyCookieHeader = serializeSessionCookie(rawSessionToken, { secure: secureCookie });
    }
  }
  event.locals.session = session;

  // Keep /api/rev to a single Firestore read in the route handler; run midnight catch-up on other authenticated API routes.
  if (category === 'authenticated_api') {
    const decision = evaluateRouteAccess({
      pathname: event.url.pathname,
      method: event.request.method,
      session,
      setupNeeded: false
    });
    if (decision.action !== 'allow') {
      event.locals.familyStatus = null;
      return respondForGuardDecision(decision, earlyCookieHeader);
    }
    if (isRevPoll || normalizePathname(event.url.pathname) === '/api/rev') {
      event.locals.familyStatus = null;
      return resolve(event);
    }
    event.locals.familyStatus = familyService.getFamilyStatusWithCatchUp
      ? await familyService.getFamilyStatusWithCatchUp()
      : await familyService.getFamilyStatus();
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
      return respondForGuardDecision(decision, earlyCookieHeader);
    }
    return resolve(event);
  }

  const familyStatus = familyService.getFamilyStatusWithCatchUp
    ? await familyService.getFamilyStatusWithCatchUp()
    : await familyService.getFamilyStatus();
  event.locals.familyStatus = familyStatus;

  const decision = evaluateRouteAccess({
    pathname: event.url.pathname,
    method: event.request.method,
    session,
    setupNeeded: familyStatus.setupNeeded
  });

  if (decision.action !== 'allow') {
    return respondForGuardDecision(decision, earlyCookieHeader);
  }

  return resolve(event);
};
