import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ACCENT_PALETTE } from '$lib/appearance';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import { STARTER_CHORE_PRESETS, STARTER_HABIT_PRESETS } from '$lib/server/domain';
import {
  createFamilyService,
  type FamilyService,
  type SessionContext
} from '$lib/server/family-service';
import { createFamilyStore, disposeRuntimeAdminApp, type FamilyStore } from '$lib/server/store';
import { createFakeClock, type FakeClock } from '$lib/server/testing/clock';
import {
  clearEmulators,
  disposeTestAdminApp,
  getEmulatorConfig,
  getTestAuth,
  getTestFirestore
} from '$lib/server/testing/emulators';
import { actions, load } from './+page.server';
import { AVATAR_EMOJI_PRESETS } from './setup-form';

const FAST_PIN_PARAMS = { t: 1, m: 1024, p: 1, dkLen: 32 };

async function issueEmulatorGoogleIdToken(email: string, displayName?: string): Promise<string> {
  const { authHost } = getEmulatorConfig();
  const profile: Record<string, unknown> = {
    sub: `google-${email}`,
    email,
    email_verified: true
  };
  if (displayName !== undefined) {
    profile.name = displayName;
  }
  const postBody = new URLSearchParams({
    id_token: JSON.stringify(profile),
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

function createHarness(): {
  clock: FakeClock;
  store: FamilyStore;
  service: FamilyService;
} {
  const clock = createFakeClock('2026-06-15T18:00:00.000Z');
  const store = createFamilyStore(getTestFirestore());
  const service = createFamilyService({
    store,
    clock,
    defaultTimezone: 'America/Los_Angeles',
    googleVerifier: createGoogleIdTokenVerifier({
      auth: getTestAuth(),
      allowlist: ['mom@example.com', 'dad@example.com', 'dad.tanaka@example.com']
    }),
    allowlistedParentEmails: ['mom@example.com', 'dad@example.com', 'dad.tanaka@example.com'],
    pinHashParams: FAST_PIN_PARAMS
  });
  return { clock, store, service };
}

function callSetupLoad(locals: App.Locals) {
  return load({ locals } as Parameters<typeof load>[0]);
}

function callSetupAction(locals: App.Locals, formData: FormData) {
  const request = new Request('http://127.0.0.1:4173/setup', {
    method: 'POST',
    body: formData
  });
  return actions.default({
    locals,
    request
  } as unknown as Parameters<typeof actions.default>[0]);
}

describe('/setup (+page.server.ts integration against emulators)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('redirects unauthenticated or non-parent sessions away from GET /setup', async () => {
    const { service } = createHarness();

    await expect(callSetupLoad({ familyService: service, session: null })).rejects.toMatchObject({
      status: 303,
      location: '/login'
    });

    const nonParentSession: SessionContext = {
      kind: 'kid',
      sessionId: 'kid-sess',
      memberId: null,
      lockedKidId: 'kid-1',
      activeMemberId: 'kid-1',
      activeMemberRole: 'kid',
      parentUnlockedAt: null,
      canAccessParent: false,
      expiresAt: '2026-09-15T18:00:00.000Z',
      lastSeenAt: '2026-06-15T18:00:00.000Z'
    };

    await expect(
      callSetupLoad({ familyService: service, session: nonParentSession })
    ).rejects.toMatchObject({
      status: 303,
      location: '/login'
    });
  });

  it('loads IANA time zones, accent colors, avatar presets, starter chores, and starter habits for an allowlisted parent', async () => {
    const { service } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
    const signIn = await service.signInWithGoogle(idToken);

    const data = await callSetupLoad({
      familyService: service,
      session: signIn.session
    });

    if (!data) {
      throw new Error('Expected /setup load to return page data');
    }
    expect(data.defaultTimezone).toBe('America/Los_Angeles');
    expect(data.timeZones.length).toBeGreaterThan(300);
    expect(data.timeZones).toContain('America/Los_Angeles');
    expect(data.timeZones).toContain('UTC');
    expect(data.parentEmail).toBe('mom@example.com');
    expect(data.suggestedParentName).toBe('Alex');
    expect(data.accentColors).toEqual(ACCENT_PALETTE);
    expect(data.avatarPresets).toEqual(AVATAR_EMOJI_PRESETS);
    expect(data.starterChores.map((c: { id: string }) => c.id)).toEqual(
      STARTER_CHORE_PRESETS.map((c) => c.id)
    );
    expect(data.starterHabits.map((h: { id: string }) => h.id)).toEqual(
      STARTER_HABIT_PRESETS.map((h) => h.id)
    );
  });

  it('falls back to email-derived display name when Google ID token omits a display name', async () => {
    const { service } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('dad.tanaka@example.com');
    const signIn = await service.signInWithGoogle(idToken);

    const data = await callSetupLoad({
      familyService: service,
      session: signIn.session
    });

    if (!data) {
      throw new Error('Expected /setup load to return page data');
    }
    expect(data.parentEmail).toBe('dad.tanaka@example.com');
    expect(data.suggestedParentName).toBe('Dad Tanaka');
  });

  it('redirects GET /setup to /manage/approve once the family exists', async () => {
    const { service } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);

    const completed = await service.completeSetup(signIn.session, {
      familyName: 'The Dojos',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: []
    });

    await expect(
      callSetupLoad({
        familyService: service,
        session: completed.session
      })
    ).rejects.toMatchObject({
      status: 303,
      location: '/manage/approve'
    });
  });

  it('submits complete setup with kids and starter presets and redirects to /manage/approve', async () => {
    const { service, store } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);

    const formData = new FormData();
    formData.set('familyName', 'The Dojos');
    formData.set('timezone', 'America/New_York');
    formData.set('parentName', 'Alex');
    formData.set('parentColor', 'ember');
    formData.set('parentAvatar', '🥋');
    formData.set('parentPin', '1234');
    formData.set('parentPinConfirm', '1234');
    formData.set(
      'kidsJson',
      JSON.stringify([
        { name: 'Riley', age: '9', color: 'ocean', avatar: '🚀', pin: '2468' },
        { name: 'Sam', age: '', color: 'forest', avatar: '', pin: '1357' }
      ])
    );
    formData.append('starterChoreIds', 'wipe-counters');
    formData.append('starterChoreIds', 'walk-dog');
    formData.append('starterHabitIds', 'make-bed');
    formData.append('starterHabitIds', 'feed-pet');

    await expect(
      callSetupAction({ familyService: service, session: signIn.session }, formData)
    ).rejects.toMatchObject({
      status: 303,
      location: '/manage/approve'
    });

    const family = await store.getFamily();
    expect(family?.name).toBe('The Dojos');
    expect(family?.timezone).toBe('America/New_York');
    expect(family?.rev).toBe(1);

    const members = await store.listMembers();
    expect(members).toHaveLength(3);
    const parent = members.find((m) => m.role === 'parent');
    expect(parent?.name).toBe('Alex');
    expect(parent?.email).toBe('mom@example.com');
    expect(parent?.avatar).toBe('🥋');

    const kids = members.filter((m) => m.role === 'kid');
    expect(kids.map((k) => k.name).sort()).toEqual(['Riley', 'Sam']);
    expect(kids.find((k) => k.name === 'Riley')?.age).toBe(9);
    expect(kids.find((k) => k.name === 'Sam')?.avatar).toBe('S');

    const chores = await store.listChores();
    expect(chores.map((c) => c.name).sort()).toEqual(['Walk the dog', 'Wipe kitchen counters']);

    const habits = await store.listHabits();
    expect(habits.map((h) => h.name).sort()).toEqual(['Feed pet', 'Make bed']);
  });

  it('allows completing setup with 0 kids and no starter presets', async () => {
    const { service, store } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);

    const formData = new FormData();
    formData.set('familyName', 'Just Us');
    formData.set('timezone', 'UTC');
    formData.set('parentName', 'Alex');
    formData.set('parentColor', 'teal');
    formData.set('parentAvatar', '');
    formData.set('parentPin', '4321');
    formData.set('parentPinConfirm', '4321');
    formData.set('kidsJson', '[]');

    await expect(
      callSetupAction({ familyService: service, session: signIn.session }, formData)
    ).rejects.toMatchObject({
      status: 303,
      location: '/manage/approve'
    });

    const members = await store.listMembers();
    expect(members).toHaveLength(1);
    expect(members[0]?.role).toBe('parent');
    expect(members[0]?.avatar).toBe('A');
    expect(await store.listChores()).toHaveLength(0);
    expect(await store.listHabits()).toHaveLength(0);
  });

  it('returns validation failure without creating a family when POST data is invalid', async () => {
    const { service, store } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);

    const formData = new FormData();
    formData.set('familyName', 'The Dojos');
    formData.set('timezone', 'America/Los_Angeles');
    formData.set('parentName', 'Alex');
    formData.set('parentColor', 'ember');
    formData.set('parentPin', '1234');
    formData.set('parentPinConfirm', '5678');

    const result = await callSetupAction(
      { familyService: service, session: signIn.session },
      formData
    );
    expect(result).toMatchObject({
      status: 400,
      data: {
        step: 2,
        error: 'PINs do not match.'
      }
    });
    expect(await store.getFamily()).toBeNull();
  });

  it('rejects POST /setup with 403 once family exists without modifying any existing data', async () => {
    const { service, store } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);

    const completed = await service.completeSetup(signIn.session, {
      familyName: 'Original Family',
      timezone: 'America/Los_Angeles',
      parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
      kids: [{ name: 'Riley', age: 8, color: 'ocean', avatar: 'R', pin: '2468' }]
    });

    const formData = new FormData();
    formData.set('familyName', 'Overwritten Family');
    formData.set('timezone', 'Europe/London');
    formData.set('parentName', 'Mallory');
    formData.set('parentColor', 'rose');
    formData.set('parentPin', '9999');
    formData.set('parentPinConfirm', '9999');
    formData.set('kidsJson', '[]');

    const result = await callSetupAction(
      { familyService: service, session: completed.session },
      formData
    );

    expect(result).toMatchObject({
      status: 403,
      data: {
        setupAlreadyCompleted: true
      }
    });

    const family = await store.getFamily();
    expect(family?.name).toBe('Original Family');
    expect(family?.timezone).toBe('America/Los_Angeles');
    expect(family?.rev).toBe(1);
    const members = await store.listMembers();
    expect(members).toHaveLength(2);
    expect(members.find((m) => m.role === 'parent')?.name).toBe('Alex');
  });

  it('rejects unauthenticated POST /setup with 401', async () => {
    const { service, store } = createHarness();
    const formData = new FormData();
    formData.set('familyName', 'The Dojos');

    const result = await callSetupAction({ familyService: service, session: null }, formData);
    expect(result).toMatchObject({
      status: 401
    });
    expect(await store.getFamily()).toBeNull();
  });

  it('rejects unknown starter preset IDs with 400 without creating a family', async () => {
    const { service, store } = createHarness();
    const idToken = await issueEmulatorGoogleIdToken('mom@example.com');
    const signIn = await service.signInWithGoogle(idToken);

    const formData = new FormData();
    formData.set('familyName', 'The Dojos');
    formData.set('timezone', 'America/Los_Angeles');
    formData.set('parentName', 'Alex');
    formData.set('parentColor', 'ember');
    formData.set('parentPin', '1234');
    formData.set('parentPinConfirm', '1234');
    formData.append('starterChoreIds', 'non-existent-chore');

    const result = await callSetupAction(
      { familyService: service, session: signIn.session },
      formData
    );
    expect(result).toMatchObject({
      status: 400,
      data: {
        step: 4
      }
    });
    expect(await store.getFamily()).toBeNull();
  });
});
