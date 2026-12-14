import { generateKeyPairSync, sign, type JsonWebKey, type KeyObject } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  createGoogleOidcVerifier,
  extractBearerToken,
  OidcAuthError,
  resolveExpectedTickAudiences,
  schedulerOidcErrorToHttpStatus,
  type GoogleJwksResponse
} from './oidc-verifier';

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function createRsaSigner(kid: string): {
  kid: string;
  privateKey: KeyObject;
  publicJwk: JsonWebKey & { kid: string; alg: string; use: string };
  signJwt: (payload: Record<string, unknown>, headerOverrides?: Record<string, unknown>) => string;
} {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const rawJwk = publicKey.export({ format: 'jwk' });
  const publicJwk = {
    ...rawJwk,
    kid,
    alg: 'RS256',
    use: 'sig'
  };

  function signJwt(
    payload: Record<string, unknown>,
    headerOverrides: Record<string, unknown> = {}
  ): string {
    const header = { alg: 'RS256', typ: 'JWT', kid, ...headerOverrides };
    const encodedHeader = toBase64Url(JSON.stringify(header));
    const encodedPayload = toBase64Url(JSON.stringify(payload));
    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const signature = sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), privateKey);
    return `${signingInput}.${toBase64Url(signature)}`;
  }

  return { kid, privateKey, publicJwk, signJwt };
}

describe('auth/oidc-verifier (Cloud Scheduler Google OIDC)', () => {
  const schedulerEmail = 'choredojo-scheduler@demo-project.iam.gserviceaccount.com';
  const nowSeconds = 1_781_568_000; // 2026-06-16T00:00:00Z
  const nowDate = () => new Date(nowSeconds * 1000);

  it('extracts bearer tokens strictly and maps error codes to HTTP status codes', () => {
    expect(extractBearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(extractBearerToken('bearer   token-123  ')).toBe('token-123');
    expect(extractBearerToken(null)).toBeNull();
    expect(extractBearerToken('')).toBeNull();
    expect(extractBearerToken('Basic dXNlcjpwYXNz')).toBeNull();
    expect(extractBearerToken('Bearer ')).toBeNull();
    expect(extractBearerToken('Bearer one two')).toBeNull();

    expect(schedulerOidcErrorToHttpStatus('missing_token')).toBe(401);
    expect(schedulerOidcErrorToHttpStatus('invalid_token')).toBe(401);
    expect(schedulerOidcErrorToHttpStatus('expired_token')).toBe(401);
    expect(schedulerOidcErrorToHttpStatus('invalid_issuer')).toBe(401);
    expect(schedulerOidcErrorToHttpStatus('invalid_audience')).toBe(401);
    expect(schedulerOidcErrorToHttpStatus('email_unverified')).toBe(403);
    expect(schedulerOidcErrorToHttpStatus('email_not_allowed')).toBe(403);
    expect(schedulerOidcErrorToHttpStatus('scheduler_not_configured')).toBe(503);
  });

  it('strictly pins configured TICK_AUDIENCE or derives audiences from request URL origin without trusting spoofed forwarded headers', () => {
    expect(
      resolveExpectedTickAudiences({
        url: new URL('http://127.0.0.1:8080/internal/tick'),
        headers: new Headers({
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'attacker.example'
        }),
        configuredAudience: 'https://choredojo.run.app/internal/tick'
      })
    ).toEqual(['https://choredojo.run.app/internal/tick']);

    expect(
      resolveExpectedTickAudiences({
        url: new URL('http://127.0.0.1:8080/internal/tick'),
        headers: new Headers({
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'attacker.example',
          host: 'spoofed.example'
        })
      })
    ).toEqual(['http://127.0.0.1:8080', 'http://127.0.0.1:8080/internal/tick']);
  });

  it('verifies a valid RS256 Google OIDC token and caches JWKS across calls', async () => {
    const key1 = createRsaSigner('key-1');
    const fetchJwks = vi.fn(async (): Promise<GoogleJwksResponse> => ({
      keys: [key1.publicJwk],
      maxAgeSeconds: 3600
    }));

    const verifier = createGoogleOidcVerifier({
      expectedEmail: schedulerEmail.toUpperCase(),
      now: nowDate,
      fetchJwks
    });

    const token = key1.signJwt({
      iss: 'https://accounts.google.com',
      aud: 'https://choredojo.run.app/internal/tick',
      sub: '1234567890',
      email: schedulerEmail,
      email_verified: true,
      iat: nowSeconds - 60,
      exp: nowSeconds + 300
    });

    const first = await verifier.verify(token, ['https://choredojo.run.app/internal/tick']);
    const second = await verifier.verify(token, ['https://choredojo.run.app/internal/tick']);

    expect(first).toEqual({
      email: schedulerEmail,
      subject: '1234567890',
      audience: 'https://choredojo.run.app/internal/tick',
      issuer: 'https://accounts.google.com'
    });
    expect(second).toEqual(first);
    expect(fetchJwks).toHaveBeenCalledTimes(1);
  });

  it('refreshes JWKS once on key rotation and rejects unknown kids or tampered signatures', async () => {
    const key1 = createRsaSigner('key-1');
    const key2 = createRsaSigner('key-2');
    let rotated = false;

    const fetchJwks = vi.fn(async (): Promise<GoogleJwksResponse> => ({
      keys: rotated ? [key1.publicJwk, key2.publicJwk] : [key1.publicJwk],
      maxAgeSeconds: 3600
    }));

    const verifier = createGoogleOidcVerifier({
      expectedEmail: schedulerEmail,
      now: nowDate,
      fetchJwks
    });

    const validBase = {
      iss: 'accounts.google.com',
      aud: 'https://choredojo.run.app',
      sub: 'sub-1',
      email: schedulerEmail,
      email_verified: true,
      iat: nowSeconds - 30,
      exp: nowSeconds + 300
    };

    // Prime cache with key-1
    await verifier.verify(key1.signJwt(validBase), ['https://choredojo.run.app']);
    expect(fetchJwks).toHaveBeenCalledTimes(1);

    // Rotate to key-2 -> triggers refresh and succeeds
    rotated = true;
    const rotatedResult = await verifier.verify(key2.signJwt(validBase), [
      'https://choredojo.run.app'
    ]);
    expect(rotatedResult.email).toBe(schedulerEmail);
    expect(fetchJwks).toHaveBeenCalledTimes(2);

    // Tampered payload fails cryptographic signature check
    const goodToken = key2.signJwt(validBase);
    const [h, , sig] = goodToken.split('.');
    const tamperedPayload = toBase64Url(
      JSON.stringify({ ...validBase, email: 'attacker@evil.iam.gserviceaccount.com' })
    );
    await expect(
      verifier.verify(`${h}.${tamperedPayload}.${sig}`, ['https://choredojo.run.app'])
    ).rejects.toMatchObject({ name: 'OidcAuthError', code: 'invalid_token' });

    // Non-RS256 algorithm rejected
    await expect(
      verifier.verify(key2.signJwt(validBase, { alg: 'none' }), ['https://choredojo.run.app'])
    ).rejects.toMatchObject({ name: 'OidcAuthError', code: 'invalid_token' });
  });

  it('rejects expired tokens, wrong issuer, wrong audience, unverified email, wrong service account email, and unconfigured verifier', async () => {
    const key1 = createRsaSigner('key-1');
    const verifier = createGoogleOidcVerifier({
      expectedEmail: schedulerEmail,
      now: nowDate,
      fetchJwks: async () => ({ keys: [key1.publicJwk], maxAgeSeconds: 3600 })
    });

    const base = {
      iss: 'https://accounts.google.com',
      aud: 'https://choredojo.run.app/internal/tick',
      sub: 'sub-1',
      email: schedulerEmail,
      email_verified: true,
      iat: nowSeconds - 60,
      exp: nowSeconds + 300
    };

    await expect(
      verifier.verify(key1.signJwt({ ...base, exp: nowSeconds - 1 }), [base.aud])
    ).rejects.toMatchObject({ name: 'OidcAuthError', code: 'expired_token' });

    await expect(
      verifier.verify(key1.signJwt({ ...base, iss: 'https://evil.example' }), [base.aud])
    ).rejects.toMatchObject({ name: 'OidcAuthError', code: 'invalid_issuer' });

    await expect(
      verifier.verify(key1.signJwt({ ...base, aud: 'https://other-service.run.app' }), [base.aud])
    ).rejects.toMatchObject({ name: 'OidcAuthError', code: 'invalid_audience' });

    await expect(
      verifier.verify(key1.signJwt({ ...base, email_verified: false }), [base.aud])
    ).rejects.toMatchObject({ name: 'OidcAuthError', code: 'email_unverified' });

    await expect(
      verifier.verify(
        key1.signJwt({ ...base, email: 'someone-else@demo-project.iam.gserviceaccount.com' }),
        [base.aud]
      )
    ).rejects.toMatchObject({ name: 'OidcAuthError', code: 'email_not_allowed' });

    const unconfigured = createGoogleOidcVerifier({
      expectedEmail: '',
      now: nowDate,
      fetchJwks: async () => ({ keys: [key1.publicJwk], maxAgeSeconds: 3600 })
    });
    await expect(unconfigured.verify(key1.signJwt(base), [base.aud])).rejects.toBeInstanceOf(
      OidcAuthError
    );
    await expect(unconfigured.verify(key1.signJwt(base), [base.aud])).rejects.toMatchObject({
      code: 'scheduler_not_configured'
    });
  });
});
