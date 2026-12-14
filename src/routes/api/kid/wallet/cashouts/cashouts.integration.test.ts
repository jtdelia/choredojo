import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import {
  createFamilyService,
  type FamilyService,
  type SessionContext
} from '$lib/server/family-service';
import { createFamilyStore, disposeRuntimeAdminApp } from '$lib/server/store';
import { createFakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { load as walletLoad } from '../../../../(kid)/wallet/+page.server';
import { POST as cashoutsPost } from './+server';

const FAST_PIN_PARAMS = { t: 1, m: 64, p: 1, dkLen: 32 };

async function issueEmulatorGoogleIdToken(email: string, displayName = 'Alex'): Promise<string> {
  const { authHost } = getEmulatorConfig();
  const postBody = new URLSearchParams({
    id_token: JSON.stringify({
      sub: `google-${email}`,
      email,
      email_verified: true,
      name: displayName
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

async function seedFamily() {
  const service = createFamilyService({
    store: createFamilyStore(getTestFirestore()),
    clock: createFakeClock('2026-06-15T18:00:00.000Z'),
    defaultTimezone: 'America/Los_Angeles',
    googleVerifier: createGoogleIdTokenVerifier({
      auth: getTestAuth(),
      allowlist: ['mom@example.com']
    }),
    allowlistedParentEmails: ['mom@example.com'],
    pinHashParams: FAST_PIN_PARAMS
  });

  const idToken = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
  const signIn = await service.signInWithGoogle(idToken);
  const setup = await service.completeSetup(signIn.session, {
    familyName: 'The Dojos',
    timezone: 'America/Los_Angeles',
    parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
    kids: [{ name: 'Riley', age: 9, color: 'ocean', avatar: '🦖', pin: '2468' }]
  });

  const rileyLink = await service.createDeviceLinkCode(setup.session, {
    lockedKidId: setup.kids[0].id
  });
  const rileyDevice = await service.redeemDeviceLinkCode(rileyLink.code);

  return {
    service,
    parentSession: setup.session,
    riley: setup.kids[0],
    rileySession: rileyDevice.session
  };
}

function callCashoutApi(params: {
  service: FamilyService;
  session: SessionContext | null;
  body: unknown;
}) {
  return cashoutsPost({
    request: new Request('https://choredojo.run.app/api/kid/wallet/cashouts', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://choredojo.run.app'
      },
      body: typeof params.body === 'string' ? params.body : JSON.stringify(params.body)
    }),
    locals: {
      familyService: params.service,
      session: params.session
    }
  } as unknown as Parameters<typeof cashoutsPost>[0]);
}

describe('POST /api/kid/wallet/cashouts (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('guards auth/role, validates amounts against minCashout and Available, and persists pending cash-out visible in /wallet', async () => {
    const { service, parentSession, riley, rileySession } = await seedFamily();

    // Fund Riley with $5.00 and set 20% Vault + $2.00 minimum
    const req = await service.createRequest(rileySession, {
      kind: 'did',
      name: 'Cleaned patio',
      icon: 'broom',
      amountCents: 500
    });
    await service.approveDidRequest(parentSession, req.id, 500);
    await service.updateMember(parentSession, riley.id, {
      vaultPct: 20,
      minCashoutCents: 200
    });

    // Unauthenticated -> 401
    const unauth = await callCashoutApi({
      service,
      session: null,
      body: { amountCents: 200 }
    });
    expect(unauth.status).toBe(401);

    // Parent without switching to Kid profile -> 403
    const parentRes = await callCashoutApi({
      service,
      session: parentSession,
      body: { amountCents: 200 }
    });
    expect(parentRes.status).toBe(403);

    // Invalid JSON -> 400
    const badJson = await callCashoutApi({
      service,
      session: rileySession,
      body: '{invalid'
    });
    expect(badJson.status).toBe(400);

    // Non-integer / zero amount -> 400
    const zeroRes = await callCashoutApi({
      service,
      session: rileySession,
      body: { amountCents: 0 }
    });
    expect(zeroRes.status).toBe(400);

    // Below minCashout -> 400
    const belowMin = await callCashoutApi({
      service,
      session: rileySession,
      body: { amountCents: 150 }
    });
    expect(belowMin.status).toBe(400);

    // Above Available -> 400
    const aboveAvail = await callCashoutApi({
      service,
      session: rileySession,
      body: { amountCents: 600 }
    });
    expect(aboveAvail.status).toBe(400);

    // Valid Cash-out ($5.00 at 20% -> $4.00 cash, $1.00 Vault) -> 200
    const okRes = await callCashoutApi({
      service,
      session: rileySession,
      body: { amountCents: 500 }
    });
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({
      ok: true,
      cashout: {
        kidId: riley.id,
        amountCents: 500,
        vaultShareCents: 100,
        kidCashCents: 400,
        status: 'pending'
      }
    });

    // Wallet page load immediately shows $0.00 Available and the pending cash-out
    const loaded = await walletLoad({
      locals: { familyService: service, session: rileySession },
      url: new URL('https://choredojo.run.app/wallet')
    } as Parameters<typeof walletLoad>[0]);
    if (!loaded || !loaded.wallet) {
      throw new Error('Expected /wallet load data');
    }
    expect(loaded.wallet.summary).toMatchObject({
      balanceCents: 500,
      spendableCents: 500,
      pendingCashoutsCents: 500,
      availableCents: 0
    });
    expect(loaded.wallet.pendingCashouts).toHaveLength(1);
    expect(loaded.wallet.pendingCashouts[0]).toMatchObject({
      amountCents: 500,
      vaultShareCents: 100,
      kidCashCents: 400
    });
  });
});
