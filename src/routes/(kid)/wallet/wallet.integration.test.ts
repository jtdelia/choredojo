import { isHttpError, isRedirect } from '@sveltejs/kit';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import { createFamilyService, type FamilyService } from '$lib/server/family-service';
import { COLLECTIONS, createFamilyStore, disposeRuntimeAdminApp } from '$lib/server/store';
import { createFakeClock, type FakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { load } from './+page.server';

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

function createHarness(initialIso = '2026-06-15T18:00:00.000Z'): {
  clock: FakeClock;
  service: FamilyService;
} {
  const clock = createFakeClock(initialIso);
  const service = createFamilyService({
    store: createFamilyStore(getTestFirestore()),
    clock,
    defaultTimezone: 'America/Los_Angeles',
    googleVerifier: createGoogleIdTokenVerifier({
      auth: getTestAuth(),
      allowlist: ['mom@example.com']
    }),
    allowlistedParentEmails: ['mom@example.com'],
    pinHashParams: FAST_PIN_PARAMS
  });
  return { clock, service };
}

async function seedFamilyWithTwoKids(service: FamilyService) {
  const idToken = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
  const signIn = await service.signInWithGoogle(idToken);
  const setup = await service.completeSetup(signIn.session, {
    familyName: 'The Dojos',
    timezone: 'America/Los_Angeles',
    parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
    kids: [
      { name: 'Riley', age: 9, color: 'ocean', avatar: '🦖', pin: '2468' },
      { name: 'Sam', age: 7, color: 'forest', avatar: '🦊', pin: '1357' }
    ]
  });

  const unlockedLink = await service.createDeviceLinkCode(setup.session);
  const unlockedKidDevice = await service.redeemDeviceLinkCode(unlockedLink.code);

  const rileyLink = await service.createDeviceLinkCode(setup.session, {
    lockedKidId: setup.kids[0].id
  });
  const rileyDevice = await service.redeemDeviceLinkCode(rileyLink.code);

  const samLink = await service.createDeviceLinkCode(setup.session, {
    lockedKidId: setup.kids[1].id
  });
  const samDevice = await service.redeemDeviceLinkCode(samLink.code);

  return {
    parentSession: setup.session,
    riley: setup.kids[0],
    sam: setup.kids[1],
    unlockedKidSession: unlockedKidDevice.session,
    rileySession: rileyDevice.session,
    samSession: samDevice.session
  };
}

describe('/wallet server load (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('loads the active Kid Wallet, handles unlocked profile picker, ignores cross-kid query params, and guards non-kid sessions', async () => {
    const { service } = createHarness();
    const { parentSession, riley, sam, unlockedKidSession, rileySession } =
      await seedFamilyWithTwoKids(service);

    const chore = await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 150,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });
    const comp = await service.checkChore(rileySession, chore.id);
    await service.approveCompletion(parentSession, comp.id);

    const db = getTestFirestore();
    await db.collection(COLLECTIONS.cashouts).doc('co-riley-1').set({
      kidId: riley.id,
      amountCents: 50,
      vaultShareCents: 10,
      status: 'pending',
      createdAt: '2026-06-15T18:00:00.000Z'
    });
    await db.collection(COLLECTIONS.ledger).doc('l-sam-private').set({
      kidId: sam.id,
      place: 'spendable',
      amountCents: 999,
      kind: 'allowance',
      note: 'Sam private allowance',
      at: '2026-06-15T17:00:00.000Z'
    });

    // Unlocked kid device without active profile returns wallet: null for inline profile picker
    const pickerData = await load({
      locals: { familyService: service, session: unlockedKidSession },
      url: new URL('https://choredojo.run.app/wallet')
    } as Parameters<typeof load>[0]);
    expect(pickerData).toEqual({ wallet: null });

    // Active Kid session loads their own real Wallet, even if URL has ?kid=<samId>
    const rileyData = await load({
      locals: { familyService: service, session: rileySession },
      url: new URL(`https://choredojo.run.app/wallet?kid=${sam.id}`)
    } as Parameters<typeof load>[0]);
    if (!rileyData || !rileyData.wallet) {
      throw new Error('Expected /wallet load data for Riley');
    }
    expect(rileyData.wallet.kid.id).toBe(riley.id);
    expect(rileyData.wallet.summary).toMatchObject({
      balanceCents: 150,
      spendableCents: 150,
      pendingCashoutsCents: 50,
      availableCents: 100,
      vaultCents: 0,
      goalsCents: 0
    });
    expect(rileyData.wallet.ledger).toHaveLength(1);
    expect(rileyData.wallet.ledger[0]).toMatchObject({
      place: 'spendable',
      amountCents: 150,
      kind: 'chore_reward',
      note: 'Make bed'
    });

    // Unauthenticated redirects to /login
    let unauthThrown: unknown = null;
    try {
      await load({
        locals: { familyService: service, session: null },
        url: new URL('https://choredojo.run.app/wallet')
      } as Parameters<typeof load>[0]);
    } catch (err) {
      unauthThrown = err;
    }
    expect(isRedirect(unauthThrown)).toBe(true);
    if (isRedirect(unauthThrown)) {
      expect(unauthThrown.location).toBe('/login');
    }

    // Parent session without switching to kid profile gets 403
    let parentThrown: unknown = null;
    try {
      await load({
        locals: { familyService: service, session: parentSession },
        url: new URL('https://choredojo.run.app/wallet')
      } as Parameters<typeof load>[0]);
    } catch (err) {
      parentThrown = err;
    }
    expect(isHttpError(parentThrown, 403)).toBe(true);
  });
});
