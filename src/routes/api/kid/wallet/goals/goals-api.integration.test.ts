import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import {
  createFamilyService,
  type FamilyService,
  type SessionContext
} from '$lib/server/family-service';
import { createFamilyStore, disposeRuntimeAdminApp } from '$lib/server/store';
import { createFakeClock, type FakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { POST } from './+server';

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

async function seedFamily(service: FamilyService) {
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
    rileySession: rileyDevice.session,
    samSession: samDevice.session
  };
}

async function callGoalsApi(
  service: FamilyService,
  session: SessionContext | null,
  body: Record<string, unknown>
) {
  const request = new Request('https://choredojo.run.app/api/kid/wallet/goals', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  const response = await POST({
    request,
    locals: { familyService: service, session }
  } as Parameters<typeof POST>[0]);
  const payload = (await response.json()) as Record<string, unknown>;
  return { status: response.status, payload };
}

describe('POST /api/kid/wallet/goals (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('creates, updates, and deposits into a Goal while enforcing caps, auth, and parent-only restrictions', async () => {
    const { service } = createHarness();
    const { parentSession, riley, rileySession, samSession } = await seedFamily(service);

    // Give Riley $5.00 via approved chore
    const chore = await service.createChore(parentSession, {
      name: 'Yard work',
      icon: 'plant',
      rewardCents: 500,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });
    const comp = await service.checkChore(rileySession, chore.id);
    await service.approveCompletion(parentSession, comp.id);

    // Unauthenticated -> 401
    const unauth = await callGoalsApi(service, null, {
      action: 'createGoal',
      name: 'Bike',
      targetCents: 1000
    });
    expect(unauth.status).toBe(401);

    // Create Goal -> 200
    const createdRes = await callGoalsApi(service, rileySession, {
      action: 'createGoal',
      name: 'Scooter',
      targetCents: 400
    });
    expect(createdRes.status).toBe(200);
    expect(createdRes.payload.ok).toBe(true);
    const goal = createdRes.payload.goal as {
      id: string;
      name: string;
      targetCents: number;
      balanceCents: number;
    };
    expect(goal).toMatchObject({
      name: 'Scooter',
      targetCents: 400,
      balanceCents: 0
    });

    // Partial deposit ($1.50 into $4.00 goal) + retry with same depositId -> 409 conflict without double-charging
    const partialDep = await callGoalsApi(service, rileySession, {
      action: 'depositToGoal',
      goalId: goal.id,
      amountCents: 150,
      depositId: 'api-dep-partial'
    });
    expect(partialDep.status).toBe(200);
    expect(partialDep.payload).toMatchObject({
      ok: true,
      depositedCents: 150,
      spendableCents: 350,
      availableAfterCents: 350
    });

    const dupPartial = await callGoalsApi(service, rileySession, {
      action: 'depositToGoal',
      goalId: goal.id,
      amountCents: 150,
      depositId: 'api-dep-partial'
    });
    expect(dupPartial.status).toBe(409);

    // Deposit remaining $6.00 into $4.00 goal ($2.50 left, $3.50 Available) -> capped at $2.50 (250c)
    const depRes = await callGoalsApi(service, rileySession, {
      action: 'depositToGoal',
      goalId: goal.id,
      amountCents: 600,
      operationId: 'api-dep-1'
    });
    expect(depRes.status).toBe(200);
    expect(depRes.payload).toMatchObject({
      ok: true,
      depositedCents: 250,
      spendableCents: 100,
      availableAfterCents: 100
    });

    // Duplicate operationId -> 409 conflict
    const dupRes = await callGoalsApi(service, rileySession, {
      action: 'depositToGoal',
      goalId: goal.id,
      amountCents: 100,
      operationId: 'api-dep-1'
    });
    expect(dupRes.status).toBe(409);

    // Rename & raise target -> 200
    const renameRes = await callGoalsApi(service, rileySession, {
      action: 'updateGoal',
      goalId: goal.id,
      name: 'Pro Scooter',
      targetCents: 600
    });
    expect(renameRes.status).toBe(200);
    expect(renameRes.payload.goal).toMatchObject({
      name: 'Pro Scooter',
      targetCents: 600,
      balanceCents: 400
    });

    // Lower target below saved ($3.50 < $4.00) -> 400 validation_error
    const tooLowRes = await callGoalsApi(service, rileySession, {
      action: 'updateGoal',
      goalId: goal.id,
      targetCents: 350
    });
    expect(tooLowRes.status).toBe(400);
    expect(tooLowRes.payload.code).toBe('validation_error');

    // Cross-kid -> 403
    const crossKidRes = await callGoalsApi(service, samSession, {
      action: 'updateGoal',
      goalId: goal.id,
      name: 'Sam Scooter'
    });
    expect(crossKidRes.status).toBe(403);

    // Parent-only restrictions -> 403 forbidden
    for (const restricted of [
      { action: 'withdraw', goalId: goal.id, amountCents: 100 },
      { action: 'moveOut', goalId: goal.id, amountCents: 100 },
      { action: 'payout', goalId: goal.id },
      { action: 'archive', goalId: goal.id },
      { action: 'updateGoal', goalId: goal.id, archivedAt: '2026-06-15T18:00:00.000Z' },
      { action: 'depositToGoal', goalId: goal.id, amountCents: -100 }
    ]) {
      const res = await callGoalsApi(service, rileySession, restricted);
      expect(res.status).toBe(403);
      expect(res.payload.code).toBe('forbidden');
    }

    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });
});
