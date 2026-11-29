import { SESSION_TTL_SECONDS } from '$lib/server/domain/session-rules';

export const SESSION_COOKIE_NAME = 'choredojo_session';

export interface SessionCookieAttributes {
  httpOnly: true;
  sameSite: 'lax';
  path: '/';
  secure: boolean;
  maxAge: number;
}

export interface SessionCookieOptionsInput {
  secure?: boolean;
  maxAgeSeconds?: number;
}

function resolveSecureFlag(secure?: boolean): boolean {
  if (typeof secure === 'boolean') {
    return secure;
  }
  return process.env.NODE_ENV === 'production';
}

export function getSessionCookieOptions(
  options: SessionCookieOptionsInput = {}
): SessionCookieAttributes {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: resolveSecureFlag(options.secure),
    maxAge: options.maxAgeSeconds ?? SESSION_TTL_SECONDS
  };
}

export function getClearSessionCookieOptions(
  options: Pick<SessionCookieOptionsInput, 'secure'> = {}
): SessionCookieAttributes {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: resolveSecureFlag(options.secure),
    maxAge: 0
  };
}

function formatSetCookie(name: string, value: string, attrs: SessionCookieAttributes): string {
  const parts = [
    `${name}=${value}`,
    `Path=${attrs.path}`,
    `Max-Age=${attrs.maxAge}`,
    'HttpOnly',
    'SameSite=Lax'
  ];

  if (attrs.secure) {
    parts.push('Secure');
  }

  return parts.join('; ');
}

export function serializeSessionCookie(
  token: string,
  options: SessionCookieOptionsInput = {}
): string {
  if (typeof token !== 'string' || token.trim().length === 0) {
    throw new RangeError('Session cookie token must be a non-empty string.');
  }
  return formatSetCookie(SESSION_COOKIE_NAME, token, getSessionCookieOptions(options));
}

export function serializeClearSessionCookie(
  options: Pick<SessionCookieOptionsInput, 'secure'> = {}
): string {
  return formatSetCookie(SESSION_COOKIE_NAME, '', getClearSessionCookieOptions(options));
}

export function parseSessionCookie(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) {
    return null;
  }

  for (const segment of cookieHeader.split(';')) {
    const eqIndex = segment.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }

    const name = segment.slice(0, eqIndex).trim();
    if (name !== SESSION_COOKIE_NAME) {
      continue;
    }

    const value = segment.slice(eqIndex + 1).trim();
    return value.length > 0 ? value : null;
  }

  return null;
}
