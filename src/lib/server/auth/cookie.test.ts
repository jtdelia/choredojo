import { describe, expect, it } from 'vitest';
import { SESSION_TTL_SECONDS } from '$lib/server/domain/session-rules';
import {
  getClearSessionCookieOptions,
  getSessionCookieOptions,
  parseSessionCookie,
  serializeClearSessionCookie,
  serializeSessionCookie,
  SESSION_COOKIE_NAME
} from './cookie';

describe('HTTP-only session cookie helpers', () => {
  it('builds 90-day HttpOnly SameSite=Lax Path=/ cookie attributes with Secure in production', () => {
    expect(getSessionCookieOptions({ secure: true })).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: true,
      maxAge: SESSION_TTL_SECONDS
    });

    expect(getSessionCookieOptions({ secure: false })).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: false,
      maxAge: SESSION_TTL_SECONDS
    });

    expect(getClearSessionCookieOptions({ secure: true })).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: true,
      maxAge: 0
    });
  });

  it('serializes Set-Cookie headers for setting and clearing the session cookie', () => {
    const header = serializeSessionCookie('opaque-token_123', { secure: true });
    expect(header).toBe(
      `${SESSION_COOKIE_NAME}=opaque-token_123; Path=/; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; SameSite=Lax; Secure`
    );

    const devHeader = serializeSessionCookie('opaque-token_123', { secure: false });
    expect(devHeader).toBe(
      `${SESSION_COOKIE_NAME}=opaque-token_123; Path=/; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; SameSite=Lax`
    );

    const clearHeader = serializeClearSessionCookie({ secure: true });
    expect(clearHeader).toBe(
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure`
    );
  });

  it('parses the session cookie from a Cookie header and ignores unrelated cookies', () => {
    expect(parseSessionCookie(null)).toBeNull();
    expect(parseSessionCookie(undefined)).toBeNull();
    expect(parseSessionCookie('')).toBeNull();
    expect(parseSessionCookie('other=1; theme=dark')).toBeNull();
    expect(parseSessionCookie(`${SESSION_COOKIE_NAME}=`)).toBeNull();

    expect(parseSessionCookie(`theme=dark; ${SESSION_COOKIE_NAME}=abc_123-XYZ; foo=bar`)).toBe(
      'abc_123-XYZ'
    );
  });
});
