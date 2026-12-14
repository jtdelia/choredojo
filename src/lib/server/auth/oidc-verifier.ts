import { createPublicKey, verify, type JsonWebKey, type KeyObject } from 'node:crypto';
import { normalizeEmail } from '$lib/server/domain';
import { isSecureRequest } from './route-guard';

export const GOOGLE_OIDC_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const DEFAULT_JWKS_MAX_AGE_SECONDS = 3600;
const JWKS_FETCH_TIMEOUT_MS = 5000;

export type OidcAuthErrorCode =
  | 'missing_token'
  | 'invalid_token'
  | 'expired_token'
  | 'invalid_issuer'
  | 'invalid_audience'
  | 'email_unverified'
  | 'email_not_allowed'
  | 'scheduler_not_configured';

export class OidcAuthError extends Error {
  readonly code: OidcAuthErrorCode;

  constructor(code: OidcAuthErrorCode, message: string) {
    super(message);
    this.name = 'OidcAuthError';
    this.code = code;
  }
}

export interface VerifiedSchedulerIdentity {
  email: string;
  subject: string;
  audience: string;
  issuer: string;
}

export interface SchedulerOidcVerifier {
  verify(token: string, expectedAudiences: readonly string[]): Promise<VerifiedSchedulerIdentity>;
}

export interface GoogleJwk extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

export interface GoogleJwksResponse {
  keys: readonly GoogleJwk[];
  maxAgeSeconds?: number;
}

export interface CreateGoogleOidcVerifierOptions {
  expectedEmail?: string;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  fetchJwks?: () => Promise<GoogleJwksResponse>;
}

export interface ResolveExpectedTickAudiencesInput {
  url: URL;
  headers: Headers;
  configuredAudience?: string;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected OIDC error variant: ${String(value)}`);
}

export function schedulerOidcErrorToHttpStatus(code: OidcAuthErrorCode): 401 | 403 | 503 {
  switch (code) {
    case 'missing_token':
    case 'invalid_token':
    case 'expired_token':
    case 'invalid_issuer':
    case 'invalid_audience':
      return 401;
    case 'email_unverified':
    case 'email_not_allowed':
      return 403;
    case 'scheduler_not_configured':
      return 503;
    default:
      return assertNever(code);
  }
}

export function extractBearerToken(authorizationHeader: string | null | undefined): string | null {
  if (typeof authorizationHeader !== 'string') {
    return null;
  }
  const trimmed = authorizationHeader.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(trimmed);
  if (!match || !match[1]) {
    return null;
  }
  return match[1];
}

export function resolveExpectedTickAudiences(input: ResolveExpectedTickAudiencesInput): string[] {
  const configured = input.configuredAudience?.trim();
  if (configured && configured.length > 0) {
    return [configured];
  }

  const scheme = isSecureRequest(input.url, input.headers) ? 'https:' : input.url.protocol;
  const forwardedHost = input.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || input.headers.get('host')?.trim() || input.url.host;
  const origin = host ? `${scheme}//${host}` : input.url.origin;
  const fullPath = `${origin}${input.url.pathname}`;

  return origin === fullPath ? [origin] : [origin, fullPath];
}

function decodeBase64UrlToBuffer(segment: string): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new OidcAuthError('invalid_token', 'Invalid base64url segment in OIDC token.');
  }
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

function parseJsonObjectSegment(segment: string, label: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(decodeBase64UrlToBuffer(segment).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new OidcAuthError('invalid_token', `Invalid OIDC token ${label}.`);
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof OidcAuthError) {
      throw error;
    }
    throw new OidcAuthError('invalid_token', `Malformed OIDC token ${label}.`);
  }
}

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) {
    return DEFAULT_JWKS_MAX_AGE_SECONDS;
  }
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match) {
    return DEFAULT_JWKS_MAX_AGE_SECONDS;
  }
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_JWKS_MAX_AGE_SECONDS;
}

async function defaultFetchGoogleJwks(): Promise<GoogleJwksResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), JWKS_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(GOOGLE_OIDC_CERTS_URL, {
      method: 'GET',
      signal: controller.signal
    });
    if (!response.ok) {
      throw new OidcAuthError('invalid_token', 'Unable to fetch Google OIDC public keys.');
    }
    const body = (await response.json()) as { keys?: unknown };
    if (!Array.isArray(body.keys)) {
      throw new OidcAuthError('invalid_token', 'Google OIDC JWKS payload is invalid.');
    }
    return {
      keys: body.keys as GoogleJwk[],
      maxAgeSeconds: parseMaxAgeSeconds(response.headers.get('cache-control'))
    };
  } catch (error) {
    if (error instanceof OidcAuthError) {
      throw error;
    }
    throw new OidcAuthError('invalid_token', 'Unable to fetch Google OIDC public keys.');
  } finally {
    clearTimeout(timeout);
  }
}

function buildKeyMap(keys: readonly GoogleJwk[]): Map<string, KeyObject> {
  const map = new Map<string, KeyObject>();
  for (const jwk of keys) {
    if (!jwk || typeof jwk.kid !== 'string' || jwk.kid.trim() === '') {
      continue;
    }
    if (jwk.kty !== 'RSA') {
      continue;
    }
    try {
      map.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }));
    } catch {
      // Skip malformed individual JWK entries.
    }
  }
  return map;
}

export function createGoogleOidcVerifier(
  options: CreateGoogleOidcVerifierOptions = {}
): SchedulerOidcVerifier {
  const env = options.env ?? process.env;
  const rawExpectedEmail = options.expectedEmail ?? env.SCHEDULER_SERVICE_ACCOUNT_EMAIL ?? '';
  const expectedEmail = normalizeEmail(rawExpectedEmail);
  const nowFn = options.now ?? (() => new Date());
  const fetchJwks = options.fetchJwks ?? defaultFetchGoogleJwks;

  let cachedKeys: Map<string, KeyObject> | null = null;
  let cacheExpiresAtMs = 0;

  async function getKeyForKid(kid: string, nowMs: number): Promise<KeyObject | null> {
    if (cachedKeys && nowMs < cacheExpiresAtMs) {
      const hit = cachedKeys.get(kid);
      if (hit) {
        return hit;
      }
    }

    const fresh = await fetchJwks();
    const maxAgeSec = fresh.maxAgeSeconds ?? DEFAULT_JWKS_MAX_AGE_SECONDS;
    cachedKeys = buildKeyMap(fresh.keys);
    cacheExpiresAtMs = nowMs + maxAgeSec * 1000;
    return cachedKeys.get(kid) ?? null;
  }

  return {
    async verify(
      token: string,
      expectedAudiences: readonly string[]
    ): Promise<VerifiedSchedulerIdentity> {
      if (expectedEmail.length === 0) {
        throw new OidcAuthError(
          'scheduler_not_configured',
          'Scheduler service account email is not configured.'
        );
      }

      if (typeof token !== 'string' || token.trim().length === 0) {
        throw new OidcAuthError('missing_token', 'OIDC bearer token is required.');
      }

      const parts = token.trim().split('.');
      if (parts.length !== 3) {
        throw new OidcAuthError('invalid_token', 'OIDC token must be a 3-part JWT.');
      }

      const [headerB64, payloadB64, signatureB64] = parts;
      const header = parseJsonObjectSegment(headerB64, 'header');
      const payload = parseJsonObjectSegment(payloadB64, 'payload');

      if (header.alg !== 'RS256') {
        throw new OidcAuthError('invalid_token', 'OIDC token must use RS256.');
      }
      const kid = typeof header.kid === 'string' && header.kid.trim() !== '' ? header.kid : null;
      if (!kid) {
        throw new OidcAuthError('invalid_token', 'OIDC token header is missing "kid".');
      }

      const nowMs = nowFn().getTime();
      const nowSec = Math.floor(nowMs / 1000);

      const publicKey = await getKeyForKid(kid, nowMs);
      if (!publicKey) {
        throw new OidcAuthError('invalid_token', 'OIDC token key ID is unrecognized.');
      }

      const signature = decodeBase64UrlToBuffer(signatureB64);
      const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
      const signatureValid = verify('RSA-SHA256', signingInput, publicKey, signature);
      if (!signatureValid) {
        throw new OidcAuthError('invalid_token', 'OIDC token signature verification failed.');
      }

      const exp = payload.exp;
      if (typeof exp !== 'number' || !Number.isFinite(exp)) {
        throw new OidcAuthError('invalid_token', 'OIDC token is missing valid "exp" claim.');
      }
      if (exp <= nowSec) {
        throw new OidcAuthError('expired_token', 'OIDC token has expired.');
      }

      const nbf = payload.nbf;
      if (nbf !== undefined && (typeof nbf !== 'number' || !Number.isFinite(nbf) || nbf > nowSec)) {
        throw new OidcAuthError('invalid_token', 'OIDC token is not yet valid.');
      }

      const iss = typeof payload.iss === 'string' ? payload.iss : '';
      if (!VALID_GOOGLE_ISSUERS.has(iss)) {
        throw new OidcAuthError('invalid_issuer', 'OIDC token issuer is not Google.');
      }

      const rawAud = payload.aud;
      const tokenAudiences =
        typeof rawAud === 'string'
          ? [rawAud]
          : Array.isArray(rawAud)
            ? rawAud.filter((entry): entry is string => typeof entry === 'string')
            : [];
      const allowedAudSet = new Set(
        expectedAudiences.map((entry) => entry.trim()).filter((entry) => entry.length > 0)
      );
      const matchedAudience = tokenAudiences.find((aud) => allowedAudSet.has(aud));
      if (!matchedAudience) {
        throw new OidcAuthError('invalid_audience', 'OIDC token audience does not match.');
      }

      const rawEmail = typeof payload.email === 'string' ? payload.email.trim() : '';
      if (rawEmail.length === 0) {
        throw new OidcAuthError('invalid_token', 'OIDC token is missing "email" claim.');
      }

      if (payload.email_verified !== true) {
        throw new OidcAuthError('email_unverified', 'OIDC token email is not verified.');
      }

      const normalizedTokenEmail = normalizeEmail(rawEmail);
      if (normalizedTokenEmail !== expectedEmail) {
        throw new OidcAuthError(
          'email_not_allowed',
          'OIDC token identity does not match the configured scheduler service account.'
        );
      }

      const subject = typeof payload.sub === 'string' ? payload.sub : '';
      return {
        email: normalizedTokenEmail,
        subject,
        audience: matchedAudience,
        issuer: iss
      };
    }
  };
}
