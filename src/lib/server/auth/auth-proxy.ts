import { SESSION_COOKIE_NAME } from './cookie';

const VALID_AUTH_DOMAIN_PATTERN =
  /^(?!\d+\.\d+\.\d+\.\d+$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const VALID_PROJECT_ID_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const SAFE_SEGMENT_PATTERN = /^[a-zA-Z0-9._-]+$/;

const REQUEST_HEADERS_TO_FORWARD = new Set([
  'accept',
  'accept-language',
  'content-type',
  'user-agent',
  'origin',
  'referer',
  'x-requested-with'
]);

const RESPONSE_HEADERS_TO_STRIP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-encoding',
  'content-length'
]);

export function resolveFirebaseAuthUpstreamHost(
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const configuredDomain = env.PUBLIC_FIREBASE_AUTH_DOMAIN?.trim().toLowerCase();
  if (configuredDomain) {
    if (!VALID_AUTH_DOMAIN_PATTERN.test(configuredDomain)) {
      return null;
    }
    return configuredDomain;
  }

  const projectId =
    env.PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
    env.GOOGLE_CLOUD_PROJECT?.trim() ||
    env.GCLOUD_PROJECT?.trim();

  if (projectId && VALID_PROJECT_ID_PATTERN.test(projectId)) {
    return `${projectId}.firebaseapp.com`;
  }

  return null;
}

export function sanitizeFirebaseAuthPath(rawPath: string | null | undefined): string | null {
  if (typeof rawPath !== 'string') {
    return null;
  }

  if (
    rawPath.length === 0 ||
    rawPath.length > 512 ||
    rawPath.startsWith('/') ||
    rawPath.includes('//')
  ) {
    return null;
  }

  const trimmed = rawPath;

  // Reject encoded traversal, backslashes, null bytes, or schemes before decoding.
  if (
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    trimmed.includes('@') ||
    trimmed.includes(':') ||
    /%2e|%2f|%5c|%00/i.test(trimmed)
  ) {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    return null;
  }

  if (decoded.includes('\\') || decoded.includes('\0') || decoded.includes('@')) {
    return null;
  }

  const segments = decoded.split('/');
  if (segments.length === 0) {
    return null;
  }

  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === '.' ||
      segment === '..' ||
      !SAFE_SEGMENT_PATTERN.test(segment)
    ) {
      return null;
    }
  }

  return segments.join('/');
}

export function buildFirebaseAuthProxyUrl(params: {
  upstreamHost: string;
  path: string;
  search?: string;
}): URL | null {
  if (!VALID_AUTH_DOMAIN_PATTERN.test(params.upstreamHost)) {
    return null;
  }

  const safePath = sanitizeFirebaseAuthPath(params.path);
  if (!safePath) {
    return null;
  }

  const expectedOrigin = `https://${params.upstreamHost.toLowerCase()}`;
  const search = params.search && params.search.startsWith('?') ? params.search : '';
  const url = new URL(`/__/auth/${safePath}${search}`, expectedOrigin);

  if (url.origin !== expectedOrigin || !url.pathname.startsWith('/__/auth/')) {
    return null;
  }

  return url;
}

export function stripAppSessionCookie(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) {
    return null;
  }

  const kept: string[] = [];
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const eqIndex = trimmed.indexOf('=');
    const name = eqIndex > 0 ? trimmed.slice(0, eqIndex).trim() : trimmed;
    if (name === SESSION_COOKIE_NAME) {
      continue;
    }
    kept.push(trimmed);
  }

  return kept.length > 0 ? kept.join('; ') : null;
}

export interface ProxyFirebaseAuthRequestParams {
  request: Request;
  url: URL;
  path: string;
  env?: NodeJS.ProcessEnv;
  fetchFn?: typeof fetch;
}

export async function proxyFirebaseAuthRequest(
  params: ProxyFirebaseAuthRequestParams
): Promise<Response> {
  const upstreamHost = resolveFirebaseAuthUpstreamHost(params.env);
  if (!upstreamHost) {
    return new Response(JSON.stringify({ error: 'Firebase auth proxy is not configured.' }), {
      status: 503,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store'
      }
    });
  }

  const targetUrl = buildFirebaseAuthProxyUrl({
    upstreamHost,
    path: params.path,
    search: params.url.search
  });

  if (!targetUrl) {
    return new Response(JSON.stringify({ error: 'Invalid Firebase auth path.' }), {
      status: 400,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store'
      }
    });
  }

  const forwardHeaders = new Headers();
  for (const [key, value] of params.request.headers.entries()) {
    const lower = key.toLowerCase();
    if (REQUEST_HEADERS_TO_FORWARD.has(lower)) {
      forwardHeaders.set(key, value);
    }
  }

  const sanitizedCookies = stripAppSessionCookie(params.request.headers.get('cookie'));
  if (sanitizedCookies) {
    forwardHeaders.set('cookie', sanitizedCookies);
  }

  const method = params.request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const body = hasBody ? await params.request.arrayBuffer() : undefined;

  const fetchFn = params.fetchFn ?? fetch;
  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetchFn(targetUrl, {
      method,
      headers: forwardHeaders,
      body: body && body.byteLength > 0 ? body : undefined,
      redirect: 'manual'
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Unable to reach Firebase auth upstream.' }), {
      status: 502,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store'
      }
    });
  }

  const responseHeaders = new Headers();
  for (const [key, value] of upstreamResponse.headers.entries()) {
    const lower = key.toLowerCase();
    if (RESPONSE_HEADERS_TO_STRIP.has(lower) || lower === 'set-cookie') {
      continue;
    }
    responseHeaders.append(key, value);
  }

  const getSetCookie = upstreamResponse.headers.getSetCookie?.bind(upstreamResponse.headers);
  if (getSetCookie) {
    for (const cookie of getSetCookie()) {
      // Drop upstream firebaseapp.com Domain attribute so auth helper cookies bind to our own host.
      const rewritten = cookie.replace(/;\s*domain=[^;]+/gi, '');
      responseHeaders.append('set-cookie', rewritten);
    }
  } else {
    const singleCookie = upstreamResponse.headers.get('set-cookie');
    if (singleCookie) {
      responseHeaders.append('set-cookie', singleCookie.replace(/;\s*domain=[^;]+/gi, ''));
    }
  }

  return new Response(method === 'HEAD' ? null : upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers: responseHeaders
  });
}
