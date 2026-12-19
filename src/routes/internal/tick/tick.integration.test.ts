import { generateKeyPairSync, sign, type JsonWebKey, type KeyObject } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createGoogleIdTokenVerifier,
  createGoogleOidcVerifier,
  type SchedulerOidcVerifier
} from '$lib/server/auth';
import { parseLocalDay } from '$lib/server/domain';
import { createFamilyService, type FamilyService } from '$lib/server/family-service';
import { createFamilyStore, disposeRuntimeAdminApp } from '$lib/server/store';
import { createFakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { handle } from '../../../hooks.server';
import { POST } from './+server';

const FAST_PIN_PARAMS = { t: 1, m: 64, p: 1, dkLen: 32 };
const SCHEDULER_EMAIL = 'choredojo-scheduler@demo-choredojo.iam.gserviceaccount.com';
const TICK_URL = 'https://choredojo.us-west1.run.app/internal/tick';

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function createRsaSigner(kid = 'tick-key-1'): {
  publicJwk: JsonWebKey & { kid: string; alg: string; use: string };
  signJwt: (payload: Record<string, unknown>) => string;
} {
  const { publicKey, privateKey }: { publicKey: KeyObject; privateKey: KeyObject } =
    generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicJwk = {
    ...publicKey.export({ format: 'jwk' }),
    kid,
    alg: 'RS256',
    use: 'sig'
  };

  function signJwt(payload: Record<string, unknown>): string {
    const encodedHeader = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
    const encodedPayload = toBase64Url(JSON.stringify(payload));
    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const signature = sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), privateKey);
    return `${signingInput}.${toBase64Url(signature)}`;
  }

  return { publicJwk, signJwt };
}

async function issueEmulatorGoogleIdToken(email: string): Promise<string> {
  const { authHost } = getEmulatorConfig();
  const postBody = new URLSearchParams({
    id_token: JSON.stringify({
      sub: `google-${email}`,
      email,
      email_verified: true,
      name: 'Alex'
    }),
    providerId: 'google.com'
  }).toString();

  const response = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        postBody,
        requestUri: 'http://localhost',
        returnIdpCredential: true,
        returnSecureToken: true
      })
    }
  );
  if (!response.ok) {
    throw new Error(`Emulator signInWithIdp failed: ${await response.text()}`);
  }
  const data = (await response.json()) as { idToken: string };
  return data.idToken;
}

async function callTickThroughHooks(params: {
  service: FamilyService;
  verifier: SchedulerOidcVerifier;
  authorization?: string;
}): Promise<Response> {
  const url = new URL(TICK_URL);
  const headers = new Headers();
  if (params.authorization !== undefined) {
    headers.set('authorization', params.authorization);
  }
  const request = new Request(url, { method: 'POST', headers });
  const locals: App.Locals = {
    familyService: params.service,
    schedulerOidcVerifier: params.verifier
  };

  const event = {
    url,
    request,
    locals,
    cookies: {
      get: () => undefined,
      set: () => {},
      delete: () => {},
      getAll: () => [],
      serialize: () => ''
    }
  } as unknown as RequestEvent;

  return handle({
    event,
    resolve: async (resolvedEvent) =>
      POST({
        request: resolvedEvent.request,
        url: resolvedEvent.url,
        locals: resolvedEvent.locals
      } as Parameters<typeof POST>[0])
  });
}

describe('POST /internal/tick (emulator integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('rejects missing, invalid, expired, wrong-audience, wrong-email, and unconfigured scheduler tokens', async () => {
    const signer = createRsaSigner();
    const clock = createFakeClock('2026-06-19T08:00:00.000Z');
    const nowSec = Math.floor(clock.now().getTime() / 1000);
    const service = createFamilyService({
      store: createFamilyStore(getTestFirestore()),
      clock
    });

    const verifier = createGoogleOidcVerifier({
      expectedEmail: SCHEDULER_EMAIL,
      now: () => clock.now(),
      fetchJwks: async () => ({ keys: [signer.publicJwk], maxAgeSeconds: 3600 })
    });

    // 1. Missing Authorization header -> 401
    const missing = await callTickThroughHooks({ service, verifier });
    expect(missing.status).toBe(401);
    expect(missing.headers.get('cache-control')).toBe('no-store');
    expect(await missing.json()).toMatchObject({ ok: false, code: 'missing_token' });

    // 2. Invalid/malformed token -> 401
    const malformed = await callTickThroughHooks({
      service,
      verifier,
      authorization: 'Bearer not-a-jwt'
    });
    expect(malformed.status).toBe(401);
    expect(await malformed.json()).toMatchObject({ ok: false, code: 'invalid_token' });

    // 3. Expired token -> 401
    const expiredJwt = signer.signJwt({
      iss: 'https://accounts.google.com',
      aud: TICK_URL,
      sub: 'sa-1',
      email: SCHEDULER_EMAIL,
      email_verified: true,
      iat: nowSec - 600,
      exp: nowSec - 10
    });
    const expired = await callTickThroughHooks({
      service,
      verifier,
      authorization: `Bearer ${expiredJwt}`
    });
    expect(expired.status).toBe(401);
    expect(await expired.json()).toMatchObject({ ok: false, code: 'expired_token' });

    // 4. Wrong audience -> 401
    const wrongAudJwt = signer.signJwt({
      iss: 'https://accounts.google.com',
      aud: 'https://other.run.app/internal/tick',
      sub: 'sa-1',
      email: SCHEDULER_EMAIL,
      email_verified: true,
      iat: nowSec - 60,
      exp: nowSec + 300
    });
    const wrongAud = await callTickThroughHooks({
      service,
      verifier,
      authorization: `Bearer ${wrongAudJwt}`
    });
    expect(wrongAud.status).toBe(401);
    expect(await wrongAud.json()).toMatchObject({ ok: false, code: 'invalid_audience' });

    // 5. Wrong service account email -> 403
    const wrongEmailJwt = signer.signJwt({
      iss: 'https://accounts.google.com',
      aud: TICK_URL,
      sub: 'sa-other',
      email: 'attacker@evil-project.iam.gserviceaccount.com',
      email_verified: true,
      iat: nowSec - 60,
      exp: nowSec + 300
    });
    const wrongEmail = await callTickThroughHooks({
      service,
      verifier,
      authorization: `Bearer ${wrongEmailJwt}`
    });
    expect(wrongEmail.status).toBe(403);
    expect(await wrongEmail.json()).toMatchObject({ ok: false, code: 'email_not_allowed' });

    // 6. Unconfigured expected email fails closed -> 503
    const unconfiguredVerifier = createGoogleOidcVerifier({
      expectedEmail: '',
      now: () => clock.now(),
      fetchJwks: async () => ({ keys: [signer.publicJwk], maxAgeSeconds: 3600 })
    });
    const validJwt = signer.signJwt({
      iss: 'https://accounts.google.com',
      aud: TICK_URL,
      sub: 'sa-1',
      email: SCHEDULER_EMAIL,
      email_verified: true,
      iat: nowSec - 60,
      exp: nowSec + 300
    });
    const unconfigured = await callTickThroughHooks({
      service,
      verifier: unconfiguredVerifier,
      authorization: `Bearer ${validJwt}`
    });
    expect(unconfigured.status).toBe(503);
    expect(await unconfigured.json()).toMatchObject({
      ok: false,
      code: 'scheduler_not_configured'
    });
  });

  it('accepts a valid scheduler OIDC token without session cookies, runs idempotent rollover, and returns JSON summary', async () => {
    const signer = createRsaSigner();
    // Thursday 2026-06-18 10:00 PDT
    const clock = createFakeClock('2026-06-18T17:00:00.000Z');
    const store = createFamilyStore(getTestFirestore());
    const service = createFamilyService({
      store,
      clock,
      defaultTimezone: 'America/Los_Angeles',
      googleVerifier: createGoogleIdTokenVerifier({
        auth: getTestAuth(),
        allowlist: ['mom@family.org']
      }),
      allowlistedParentEmails: ['mom@family.org'],
      pinHashParams: FAST_PIN_PARAMS
    });

    const momToken = await issueEmulatorGoogleIdToken('mom@family.org');
    const signIn = await service.signInWithGoogle(momToken);
    const setup = await service.completeSetup(signIn.session, {
      familyName: 'Tick Family',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '4321' }]
    });
    const riley = setup.kids[0];
    await service.updateKidAllowance(setup.session, riley.id, { cents: 500, payday: 5 });

    // Advance to Friday 2026-06-19 00:10 PDT (07:10 UTC)
    clock.set('2026-06-19T07:10:00.000Z');
    const nowSec = Math.floor(clock.now().getTime() / 1000);
    const verifier = createGoogleOidcVerifier({
      expectedEmail: SCHEDULER_EMAIL,
      now: () => clock.now(),
      fetchJwks: async () => ({ keys: [signer.publicJwk], maxAgeSeconds: 3600 })
    });

    const validJwt = signer.signJwt({
      iss: 'https://accounts.google.com',
      aud: TICK_URL,
      sub: 'sa-scheduler',
      email: SCHEDULER_EMAIL,
      email_verified: true,
      iat: nowSec - 30,
      exp: nowSec + 300
    });

    const firstRes = await callTickThroughHooks({
      service,
      verifier,
      authorization: `Bearer ${validJwt}`
    });
    expect(firstRes.status).toBe(200);
    expect(firstRes.headers.get('cache-control')).toBe('no-store');
    expect(await firstRes.json()).toEqual({
      ok: true,
      ran: true,
      today: '2026-06-19',
      timezone: 'America/Los_Angeles',
      processedDays: ['2026-06-18'],
      totalDayRecordsWritten: 1,
      totalPenaltiesChargedCount: 0,
      totalPenaltiesChargedCents: 0,
      totalAllowancesPaidCount: 1,
      totalAllowancesPaidCents: 500,
      reconciliationOk: true,
      discrepancyCount: 0
    });
    expect((await store.getMember(riley.id))?.spendableCents).toBe(500);
    expect(await store.getDayRecord(riley.id, parseLocalDay('2026-06-18'))).not.toBeNull();

    // Second identical tick is a zero-write idempotent no-op
    const revBeforeSecond = await store.getRevision();
    const secondRes = await callTickThroughHooks({
      service,
      verifier,
      authorization: `Bearer ${validJwt}`
    });
    expect(secondRes.status).toBe(200);
    expect(await secondRes.json()).toMatchObject({
      ok: true,
      ran: true,
      processedDays: [],
      totalDayRecordsWritten: 0,
      totalAllowancesPaidCount: 0,
      reconciliationOk: true,
      discrepancyCount: 0
    });
    expect(await store.getRevision()).toBe(revBeforeSecond);
    expect((await store.getMember(riley.id))?.spendableCents).toBe(500);
  });
});
