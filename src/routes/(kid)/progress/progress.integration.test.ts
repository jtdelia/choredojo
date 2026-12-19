import { isHttpError, isRedirect } from '@sveltejs/kit';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import {
  createFamilyService,
  type FamilyService,
  type KidProgressView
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

function createHarness(initialIso = '2026-06-15T19:00:00.000Z'): {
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

describe('/progress server load (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('loads the active Kid Progress view, returns null for unlocked picker, ignores ?kid= query params, and guards non-kid sessions', async () => {
    // Monday 2026-06-15 12:00 PDT
    const { clock, service } = createHarness('2026-06-15T19:00:00.000Z');
    const { parentSession, riley, sam, unlockedKidSession, rileySession } =
      await seedFamilyWithTwoKids(service);

    const makeBed = await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 100,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });
    const dishes = await service.createChore(parentSession, {
      name: 'Dishes',
      icon: 'dishes',
      rewardCents: 50,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });

    // Monday: Riley completes Make bed ($1.00) and misses Dishes ($0.50)
    const monBed = await service.checkChore(rileySession, makeBed.id);
    await service.approveCompletion(parentSession, monBed.id);

    // Advance to Tuesday 2026-06-16 and roll over Monday
    clock.set('2026-06-16T19:00:00.000Z');
    await service.rolloverToNow();

    // Tuesday: Riley completes both chores ($1.50)
    const tueBed = await service.checkChore(rileySession, makeBed.id);
    const tueDishes = await service.checkChore(rileySession, dishes.id);
    await service.approveCompletion(parentSession, tueBed.id);
    await service.approveCompletion(parentSession, tueDishes.id);

    // Advance to Wednesday 2026-06-17 and roll over Tuesday -> 1 perfect day, 1-day streak
    clock.set('2026-06-17T19:00:00.000Z');
    await service.rolloverToNow();

    // Unlocked kid device without active profile returns progress: null
    const pickerData = await load({
      locals: { familyService: service, session: unlockedKidSession },
      url: new URL('https://choredojo.run.app/progress')
    } as Parameters<typeof load>[0]);
    expect(pickerData).toEqual({ progress: null });

    // Active Kid session loads Riley's real Progress, ignoring ?kid=<sam.id>
    const rileyData = await load({
      locals: { familyService: service, session: rileySession },
      url: new URL(`https://choredojo.run.app/progress?kid=${sam.id}`)
    } as Parameters<typeof load>[0]);
    if (!rileyData || !rileyData.progress) {
      throw new Error('Expected /progress load data for Riley');
    }

    const progress: KidProgressView = rileyData.progress;
    expect(progress.kid.id).toBe(riley.id);
    expect(progress.perfectDays).toBe(1);
    expect(progress.streak).toEqual({ current: 1, best: 1 });
    expect(progress.beltProgress.belt).toBe('white');
    expect(progress.beltProgress.daysToNextBelt).toBe(6);
    expect(progress.weekly.totalEarnedCents).toBe(250);
    expect(progress.weekly.missedCents).toBe(50);
    expect(progress.weekly.days).toHaveLength(7);
    expect(progress.badges).toHaveLength(6);
    expect(progress.badges.find((b) => b.key === 'first_dollar')).toMatchObject({
      name: 'First dollar',
      earned: true
    });
    expect(progress.badges.find((b) => b.key === 'first_dollar')?.earnedAt).toBeTruthy();
    expect(progress.badges.find((b) => b.key === 'streak_5')).toMatchObject({
      name: '5-day streak',
      earned: false,
      earnedAt: null
    });

    // Unauthenticated redirects to /login
    let unauthThrown: unknown = null;
    try {
      await load({
        locals: { familyService: service, session: null },
        url: new URL('https://choredojo.run.app/progress')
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
        url: new URL('https://choredojo.run.app/progress')
      } as Parameters<typeof load>[0]);
    } catch (err) {
      parentThrown = err;
    }
    expect(isHttpError(parentThrown, 403)).toBe(true);
  });
});
