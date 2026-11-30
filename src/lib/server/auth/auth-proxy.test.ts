import { describe, expect, it, vi } from 'vitest';
import {
  buildFirebaseAuthProxyUrl,
  proxyFirebaseAuthRequest,
  resolveFirebaseAuthUpstreamHost,
  sanitizeFirebaseAuthPath,
  stripAppSessionCookie
} from './auth-proxy';

describe('Firebase /__/auth/* reverse proxy', () => {
  it('resolves upstream host from PUBLIC_FIREBASE_AUTH_DOMAIN or project ID', () => {
    expect(
      resolveFirebaseAuthUpstreamHost({
        PUBLIC_FIREBASE_AUTH_DOMAIN: 'my-family-app.firebaseapp.com'
      })
    ).toBe('my-family-app.firebaseapp.com');

    expect(
      resolveFirebaseAuthUpstreamHost({
        PUBLIC_FIREBASE_PROJECT_ID: 'my-family-app'
      })
    ).toBe('my-family-app.firebaseapp.com');

    expect(
      resolveFirebaseAuthUpstreamHost({
        GOOGLE_CLOUD_PROJECT: 'cloud-family-123'
      })
    ).toBe('cloud-family-123.firebaseapp.com');

    expect(resolveFirebaseAuthUpstreamHost({})).toBeNull();
  });

  it('rejects malformed or unsafe auth domain env values', () => {
    for (const bad of [
      'https://evil.com',
      'evil.com/path',
      'evil.com:8080',
      'user@evil.com',
      '127.0.0.1',
      'localhost',
      'bad host.com'
    ]) {
      expect(resolveFirebaseAuthUpstreamHost({ PUBLIC_FIREBASE_AUTH_DOMAIN: bad })).toBeNull();
    }
  });

  it('sanitizes /__/auth paths and blocks traversal or SSRF payloads', () => {
    expect(sanitizeFirebaseAuthPath('handler')).toBe('handler');
    expect(sanitizeFirebaseAuthPath('iframe')).toBe('iframe');
    expect(sanitizeFirebaseAuthPath('experiments.js')).toBe('experiments.js');
    expect(sanitizeFirebaseAuthPath('v2/iframe.html')).toBe('v2/iframe.html');

    for (const malicious of [
      '',
      '../secret',
      'handler/../../etc/passwd',
      '%2e%2e/secret',
      '%2E%2E%2Fsecret',
      '//evil.com/handler',
      'https://evil.com/handler',
      'handler\\..\\secret',
      'handler\0.js',
      'user@evil.com',
      'handler with spaces'
    ]) {
      expect(
        sanitizeFirebaseAuthPath(malicious),
        `expected "${malicious}" to be rejected`
      ).toBeNull();
    }
  });

  it('builds a locked-down https upstream URL preserving query string', () => {
    const url = buildFirebaseAuthProxyUrl({
      upstreamHost: 'my-family-app.firebaseapp.com',
      path: 'handler',
      search: '?apiKey=abc&mode=select'
    });
    expect(url).not.toBeNull();
    expect(url!.toString()).toBe(
      'https://my-family-app.firebaseapp.com/__/auth/handler?apiKey=abc&mode=select'
    );
  });

  it('strips choredojo_session cookie before forwarding to Firebase', () => {
    expect(stripAppSessionCookie('choredojo_session=secret-token')).toBeNull();
    expect(stripAppSessionCookie('fb_state=123; choredojo_session=secret-token; theme=dark')).toBe(
      'fb_state=123; theme=dark'
    );
    expect(stripAppSessionCookie('fb_state=123')).toBe('fb_state=123');
    expect(stripAppSessionCookie(null)).toBeNull();
  });

  it('forwards GET/POST requests safely, preserves 302 redirects, and strips hop-by-hop headers', async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const targetUrl = typeof input === 'string' ? input : input.toString();
      const reqHeaders = new Headers(init?.headers);
      expect(targetUrl).toBe('https://my-family-app.firebaseapp.com/__/auth/handler?state=xyz');
      expect(init?.method).toBe('POST');
      expect(init?.redirect).toBe('manual');
      expect(reqHeaders.get('cookie')).toBe('firebase_auth=1');
      expect(reqHeaders.get('host')).toBeNull();
      expect(reqHeaders.get('content-type')).toBe('application/x-www-form-urlencoded');

      return new Response(null, {
        status: 302,
        headers: {
          location: 'https://accounts.google.com/o/oauth2/auth?client_id=123',
          'cache-control': 'no-cache',
          'content-encoding': 'gzip',
          'content-length': '0'
        }
      });
    });

    const request = new Request('https://choredojo.run.app/__/auth/handler?state=xyz', {
      method: 'POST',
      headers: {
        host: 'choredojo.run.app',
        cookie: 'choredojo_session=super-secret; firebase_auth=1',
        'content-type': 'application/x-www-form-urlencoded'
      },
      body: 'code=abc'
    });

    const response = await proxyFirebaseAuthRequest({
      request,
      url: new URL(request.url),
      path: 'handler',
      env: { PUBLIC_FIREBASE_AUTH_DOMAIN: 'my-family-app.firebaseapp.com' },
      fetchFn: mockFetch
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      'https://accounts.google.com/o/oauth2/auth?client_id=123'
    );
    expect(response.headers.get('content-encoding')).toBeNull();
    expect(response.headers.get('content-length')).toBeNull();
  });

  it('returns 400 on invalid path, 503 when unconfigured, and 502 on upstream failure', async () => {
    const req = new Request('https://choredojo.run.app/__/auth/handler');

    const unconfigured = await proxyFirebaseAuthRequest({
      request: req,
      url: new URL(req.url),
      path: 'handler',
      env: {},
      fetchFn: vi.fn()
    });
    expect(unconfigured.status).toBe(503);

    const badPath = await proxyFirebaseAuthRequest({
      request: req,
      url: new URL(req.url),
      path: '../evil',
      env: { PUBLIC_FIREBASE_AUTH_DOMAIN: 'my-family-app.firebaseapp.com' },
      fetchFn: vi.fn()
    });
    expect(badPath.status).toBe(400);

    const upstreamError = await proxyFirebaseAuthRequest({
      request: req,
      url: new URL(req.url),
      path: 'handler',
      env: { PUBLIC_FIREBASE_AUTH_DOMAIN: 'my-family-app.firebaseapp.com' },
      fetchFn: vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      })
    });
    expect(upstreamError.status).toBe(502);
  });
});
