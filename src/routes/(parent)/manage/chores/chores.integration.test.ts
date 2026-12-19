import { isActionFailure, isHttpError, isRedirect } from '@sveltejs/kit';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import { parseLocalDay } from '$lib/server/domain';
import {
  createFamilyService,
  type FamilyService,
  type KidSummary,
  type ParentChoreItemView,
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
import { actions, load } from './+page.server';

const FAST_PIN_PARAMS = { t: 1, m: 1024, p: 1, dkLen: 32 };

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
      { name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' },
      { name: 'Sam', color: 'forest', avatar: 'S', pin: '1357' }
    ]
  });
  return {
    parentSession: setup.session,
    parent: setup.parent,
    riley: setup.kids[0],
    sam: setup.kids[1]
  };
}

function makeLoadEvent(params: {
  service: FamilyService;
  session: SessionContext | null;
  url?: string;
}) {
  return {
    url: new URL(params.url ?? 'https://choredojo.run.app/manage/chores'),
    locals: {
      familyService: params.service,
      session: params.session
    }
  } as unknown as Parameters<typeof load>[0];
}

function makeActionEvent(params: {
  service: FamilyService;
  session: SessionContext | null;
  fields?: Array<[string, string]> | Record<string, string>;
  url?: string;
}) {
  const formData = new FormData();
  if (Array.isArray(params.fields)) {
    for (const [key, value] of params.fields) {
      formData.append(key, value);
    }
  } else {
    for (const [key, value] of Object.entries(params.fields ?? {})) {
      formData.set(key, value);
    }
  }
  const targetUrl = params.url ?? 'https://choredojo.run.app/manage/chores';
  return {
    request: new Request(targetUrl, {
      method: 'POST',
      body: formData
    }),
    url: new URL(targetUrl),
    locals: {
      familyService: params.service,
      session: params.session
    }
  } as unknown as Parameters<typeof actions.createChore>[0];
}

describe('/manage/chores server load and actions (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('loads grouped Daily and Weekly chores, filters by ?kid, and enforces parent auth', async () => {
    const { service } = createHarness();

    // Unauthenticated redirects to /login
    let unauthThrown: unknown = null;
    try {
      await load(makeLoadEvent({ service, session: null }));
    } catch (err) {
      unauthThrown = err;
    }
    expect(isRedirect(unauthThrown)).toBe(true);
    if (isRedirect(unauthThrown)) {
      expect(unauthThrown.location).toBe('/login');
    }

    // Authenticated parent before setup redirects to /setup
    const preSetupToken = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
    const preSetupSignIn = await service.signInWithGoogle(preSetupToken);
    let setupThrown: unknown = null;
    try {
      await load(makeLoadEvent({ service, session: preSetupSignIn.session }));
    } catch (err) {
      setupThrown = err;
    }
    expect(isRedirect(setupThrown)).toBe(true);
    if (isRedirect(setupThrown)) {
      expect(setupThrown.location).toBe('/setup');
    }

    await clearEmulators();
    const { parentSession, riley, sam } = await seedFamilyWithTwoKids(service);

    await service.createChore(parentSession, {
      name: 'Brush teeth',
      icon: 'toothbrush',
      rewardCents: 25,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });
    await service.createChore(parentSession, {
      name: 'Take out trash',
      icon: 'trash',
      rewardCents: 75,
      mode: 'race',
      kidIds: [riley.id, sam.id],
      repeat: 'custom',
      days: [1, 4]
    });
    await service.createChore(parentSession, {
      name: 'Water plants',
      icon: 'plant',
      rewardCents: 50,
      mode: 'each',
      kidIds: [sam.id],
      repeat: 'weekends'
    });

    const allView = await load(
      makeLoadEvent({
        service,
        session: parentSession,
        url: 'https://choredojo.run.app/manage/chores?kid=all'
      })
    );
    if (!allView) throw new Error('Expected load data');

    expect(allView.kidFilter).toBeNull();
    expect(allView.kids.map((k: KidSummary) => k.name)).toEqual(['Riley', 'Sam']);
    expect(allView.daily.map((c: ParentChoreItemView) => c.name)).toEqual([
      'Brush teeth',
      'Water plants'
    ]);
    expect(allView.weekly.map((c: ParentChoreItemView) => c.name)).toEqual(['Take out trash']);
    expect(allView.totalCount).toBe(3);

    const rileyView = await load(
      makeLoadEvent({
        service,
        session: parentSession,
        url: `https://choredojo.run.app/manage/chores?kid=${riley.id}`
      })
    );
    if (!rileyView) throw new Error('Expected filtered load data');

    expect(rileyView.kidFilter).toBe(riley.id);
    expect(rileyView.daily.map((c: ParentChoreItemView) => c.name)).toEqual(['Brush teeth']);
    expect(rileyView.weekly.map((c: ParentChoreItemView) => c.name)).toEqual(['Take out trash']);
    expect(rileyView.totalCount).toBe(2);

    // Kid session receives 403
    const link = await service.createDeviceLinkCode(parentSession, { lockedKidId: riley.id });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);
    let kidThrown: unknown = null;
    try {
      await load(makeLoadEvent({ service, session: kidDevice.session }));
    } catch (err) {
      kidThrown = err;
    }
    expect(isHttpError(kidThrown, 403)).toBe(true);
  });

  it('creates repeating, race, and one-time chores via createChore and validates errors', async () => {
    const { service } = createHarness();
    const { parentSession, riley, sam } = await seedFamilyWithTwoKids(service);

    const repeatingRes = await actions.createChore(
      makeActionEvent({
        service,
        session: parentSession,
        fields: [
          ['name', 'Sweep porch'],
          ['icon', 'broom'],
          ['reward', '0.75'],
          ['kidIds', riley.id],
          ['kidIds', sam.id],
          ['mode', 'race'],
          ['repeat', 'custom'],
          ['days', '1'],
          ['days', '5'],
          ['startsOn', '2026-06-15'],
          ['endsOn', '2026-07-15']
        ]
      })
    );
    expect(isActionFailure(repeatingRes)).toBe(false);
    expect(repeatingRes).toMatchObject({ action: 'createChore', success: true });

    const onceRes = await actions.createChore(
      makeActionEvent({
        service,
        session: parentSession,
        fields: [
          ['name', 'Wash bike'],
          ['icon', '🚲'],
          ['reward', '2.50'],
          ['kidIds', riley.id],
          ['mode', 'each'],
          ['repeat', 'once'],
          ['onceOn', '2026-06-20'],
          ['penalty', '0.50']
        ]
      })
    );
    expect(isActionFailure(onceRes)).toBe(false);

    const view = await service.getParentChoresView(parentSession);
    expect(view.weekly).toHaveLength(2);
    const sweep = view.weekly.find((c) => c.name === 'Sweep porch');
    expect(sweep).toMatchObject({
      icon: 'broom',
      rewardCents: 75,
      mode: 'race',
      repeat: 'custom',
      days: [1, 5],
      startsOn: '2026-06-15',
      endsOn: '2026-07-15'
    });
    const washBike = view.weekly.find((c) => c.name === 'Wash bike');
    expect(washBike).toMatchObject({
      icon: '🚲',
      rewardCents: 250,
      repeat: 'once',
      onceOn: '2026-06-20',
      penaltyCents: 50
    });

    // Validation failures -> 400
    const badReward = await actions.createChore(
      makeActionEvent({
        service,
        session: parentSession,
        fields: [
          ['name', 'Bad reward'],
          ['icon', 'star'],
          ['reward', '0.00'],
          ['kidIds', riley.id],
          ['repeat', 'daily']
        ]
      })
    );
    expect(isActionFailure(badReward)).toBe(true);
    if (isActionFailure(badReward)) {
      expect(badReward.status).toBe(400);
    }

    const raceOneKid = await actions.createChore(
      makeActionEvent({
        service,
        session: parentSession,
        fields: [
          ['name', 'Race with one kid'],
          ['icon', 'star'],
          ['reward', '0.50'],
          ['kidIds', riley.id],
          ['mode', 'race'],
          ['repeat', 'daily']
        ]
      })
    );
    expect(isActionFailure(raceOneKid)).toBe(true);
    if (isActionFailure(raceOneKid)) {
      expect(raceOneKid.status).toBe(400);
    }

    const customNoDays = await actions.createChore(
      makeActionEvent({
        service,
        session: parentSession,
        fields: [
          ['name', 'No days'],
          ['icon', 'star'],
          ['reward', '0.50'],
          ['kidIds', riley.id],
          ['repeat', 'custom']
        ]
      })
    );
    expect(isActionFailure(customNoDays)).toBe(true);
    if (isActionFailure(customNoDays)) {
      expect(customNoDays.status).toBe(400);
    }
  });

  it('updates chores, switches repeat types, and schedules next-day assignment changes', async () => {
    const { service } = createHarness('2026-06-15T18:00:00.000Z');
    const { parentSession, riley, sam } = await seedFamilyWithTwoKids(service);

    const created = await service.createChore(parentSession, {
      name: 'Brush teeth',
      icon: 'toothbrush',
      rewardCents: 25,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily',
      startsOn: parseLocalDay('2026-06-01'),
      endsOn: parseLocalDay('2026-06-30')
    });

    // Update name, reward, switch to one-time, AND change kids + mode -> next-day pendingAssignment
    const updateRes = await actions.updateChore(
      makeActionEvent({
        service,
        session: parentSession,
        fields: [
          ['choreId', created.id],
          ['name', 'Deep clean sink'],
          ['icon', 'sparkles'],
          ['reward', '1.00'],
          ['kidIds', riley.id],
          ['kidIds', sam.id],
          ['mode', 'race'],
          ['repeat', 'once'],
          ['onceOn', '2026-06-22'],
          ['penalty', '0.25']
        ]
      })
    );
    expect(isActionFailure(updateRes)).toBe(false);
    expect(updateRes).toMatchObject({ action: 'updateChore', success: true });

    const view = await service.getParentChoresView(parentSession);
    expect(view.daily).toHaveLength(0);
    expect(view.weekly).toHaveLength(1);
    const updated = view.weekly[0];
    expect(updated).toMatchObject({
      id: created.id,
      name: 'Deep clean sink',
      icon: 'sparkles',
      rewardCents: 100,
      repeat: 'once',
      onceOn: '2026-06-22',
      penaltyCents: 25,
      // Active today remains Riley + each
      mode: 'each',
      kidIds: [riley.id]
    });
    expect(updated.startsOn).toBeUndefined();
    expect(updated.endsOn).toBeUndefined();
    expect(updated.pendingAssignment).toMatchObject({
      effectiveFrom: '2026-06-16',
      mode: 'race',
      kidIds: [riley.id, sam.id]
    });

    // Missing chore returns 404
    const missingRes = await actions.updateChore(
      makeActionEvent({
        service,
        session: parentSession,
        fields: [
          ['choreId', 'nonexistent-chore'],
          ['name', 'Test'],
          ['icon', 'star'],
          ['reward', '0.50'],
          ['kidIds', riley.id],
          ['repeat', 'daily']
        ]
      })
    );
    expect(isActionFailure(missingRes)).toBe(true);
    if (isActionFailure(missingRes)) {
      expect(missingRes.status).toBe(404);
    }
  });

  it('toggles enabled status and archives chores cleanly', async () => {
    const { service } = createHarness();
    const { parentSession, riley } = await seedFamilyWithTwoKids(service);

    const created = await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 50,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });

    const disableRes = await actions.toggleEnabled(
      makeActionEvent({
        service,
        session: parentSession,
        fields: { choreId: created.id, enabled: 'false' }
      })
    );
    expect(isActionFailure(disableRes)).toBe(false);
    expect(disableRes).toMatchObject({
      action: 'toggleEnabled',
      success: true,
      enabled: false
    });

    let view = await service.getParentChoresView(parentSession);
    expect(view.daily[0].enabled).toBe(false);

    const enableRes = await actions.toggleEnabled(
      makeActionEvent({
        service,
        session: parentSession,
        fields: { choreId: created.id, enabled: 'true' }
      })
    );
    expect(isActionFailure(enableRes)).toBe(false);
    expect(enableRes).toMatchObject({
      action: 'toggleEnabled',
      success: true,
      enabled: true
    });

    const badToggleRes = await actions.toggleEnabled(
      makeActionEvent({
        service,
        session: parentSession,
        fields: { choreId: created.id, enabled: 'maybe' }
      })
    );
    expect(isActionFailure(badToggleRes)).toBe(true);
    if (isActionFailure(badToggleRes)) {
      expect(badToggleRes.status).toBe(400);
    }

    const archiveRes = await actions.archiveChore(
      makeActionEvent({
        service,
        session: parentSession,
        fields: { choreId: created.id }
      })
    );
    expect(isActionFailure(archiveRes)).toBe(false);
    expect(archiveRes).toMatchObject({ action: 'archiveChore', success: true });

    view = await service.getParentChoresView(parentSession);
    expect(view.totalCount).toBe(0);
  });

  it('prefills from ?fromRequest=<id> and converts want request into a chore', async () => {
    const { service } = createHarness();
    const { parentSession, riley } = await seedFamilyWithTwoKids(service);

    const link = await service.createDeviceLinkCode(parentSession, { lockedKidId: riley.id });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);

    const wantReq = await service.createRequest(kidDevice.session, {
      kind: 'want',
      name: 'Wash the car',
      icon: 'sparkles',
      amountCents: 300
    });
    const didReq = await service.createRequest(kidDevice.session, {
      kind: 'did',
      name: 'Cleaned garage',
      icon: 'broom',
      amountCents: 200
    });

    // Load with ?fromRequest=<wantReq.id> returns prefillRequest
    const prefillView = await load(
      makeLoadEvent({
        service,
        session: parentSession,
        url: `https://choredojo.run.app/manage/chores?fromRequest=${wantReq.id}`
      })
    );
    if (!prefillView) throw new Error('Expected load data');
    expect(prefillView.prefillRequest).toEqual({
      id: wantReq.id,
      kidId: riley.id,
      kidName: 'Riley',
      name: 'Wash the car',
      icon: 'sparkles',
      amountCents: 300
    });

    // Load with ?fromRequest=<didReq.id> ignores did requests
    const didView = await load(
      makeLoadEvent({
        service,
        session: parentSession,
        url: `https://choredojo.run.app/manage/chores?fromRequest=${didReq.id}`
      })
    );
    expect(didView?.prefillRequest).toBeNull();

    // Convert want request to a chore
    const convertRes = await actions.convertRequestToChore(
      makeActionEvent({
        service,
        session: parentSession,
        fields: [
          ['requestId', wantReq.id],
          ['name', 'Wash the car'],
          ['icon', 'sparkles'],
          ['reward', '3.00'],
          ['kidIds', riley.id],
          ['mode', 'each'],
          ['repeat', 'once'],
          ['onceOn', '2026-06-21']
        ]
      })
    );
    expect(isActionFailure(convertRes)).toBe(false);
    expect(convertRes).toMatchObject({
      action: 'convertRequestToChore',
      success: true,
      requestId: wantReq.id
    });

    // Subsequent load with same ?fromRequest returns null prefill and shows the new chore
    const afterView = await load(
      makeLoadEvent({
        service,
        session: parentSession,
        url: `https://choredojo.run.app/manage/chores?fromRequest=${wantReq.id}`
      })
    );
    expect(afterView?.prefillRequest).toBeNull();
    expect(afterView?.weekly.some((c: ParentChoreItemView) => c.name === 'Wash the car')).toBe(
      true
    );

    // Trying to convert a did request fails with 409
    const badConvert = await actions.convertRequestToChore(
      makeActionEvent({
        service,
        session: parentSession,
        fields: [
          ['requestId', didReq.id],
          ['name', 'Cleaned garage'],
          ['icon', 'broom'],
          ['reward', '2.00'],
          ['kidIds', riley.id],
          ['repeat', 'daily']
        ]
      })
    );
    expect(isActionFailure(badConvert)).toBe(true);
    if (isActionFailure(badConvert)) {
      expect(badConvert.status).toBe(409);
    }

    // Kid session is blocked from chore actions with 403
    const kidCreate = await actions.createChore(
      makeActionEvent({
        service,
        session: kidDevice.session,
        fields: [
          ['name', 'Free money'],
          ['icon', 'star'],
          ['reward', '10.00'],
          ['kidIds', riley.id],
          ['repeat', 'daily']
        ]
      })
    );
    expect(isActionFailure(kidCreate)).toBe(true);
    if (isActionFailure(kidCreate)) {
      expect(kidCreate.status).toBe(403);
    }

    const createdChore = afterView?.weekly[0];
    if (!createdChore) throw new Error('Expected created chore');

    const kidToggle = await actions.toggleEnabled(
      makeActionEvent({
        service,
        session: kidDevice.session,
        fields: { choreId: createdChore.id, enabled: 'false' }
      })
    );
    expect(isActionFailure(kidToggle)).toBe(true);
    if (isActionFailure(kidToggle)) {
      expect(kidToggle.status).toBe(403);
    }

    const kidArchive = await actions.archiveChore(
      makeActionEvent({
        service,
        session: kidDevice.session,
        fields: { choreId: createdChore.id }
      })
    );
    expect(isActionFailure(kidArchive)).toBe(true);
    if (isActionFailure(kidArchive)) {
      expect(kidArchive.status).toBe(403);
    }
  });

  it('prefills ChoreEditorSheet from ?fromHabit=<id>&kid=<kidId>', async () => {
    const { service } = createHarness();
    const { parentSession, riley } = await seedFamilyWithTwoKids(service);

    const habit = await service.createHabit(parentSession, {
      name: 'Practice piano',
      icon: '🎹'
    });

    const view = await load(
      makeLoadEvent({
        service,
        session: parentSession,
        url: `https://choredojo.run.app/manage/chores?fromHabit=${habit.id}&kid=${riley.id}`
      })
    );
    if (!view) throw new Error('Expected load data');
    expect(view.prefillHabit).toEqual({
      id: habit.id,
      name: 'Practice piano',
      icon: '🎹',
      kidId: riley.id,
      kidName: 'Riley'
    });
  });
});
