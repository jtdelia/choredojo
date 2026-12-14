import { isActionFailure, isHttpError, isRedirect } from '@sveltejs/kit';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import { MAX_HABITS_PER_KID, STARTER_HABIT_PRESETS } from '$lib/server/domain';
import {
  createFamilyService,
  type FamilyService,
  type KidSummary,
  type ParentHabitItemView,
  type SessionContext
} from '$lib/server/family-service';
import { COLLECTIONS, createFamilyStore, disposeRuntimeAdminApp } from '$lib/server/store';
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
    url: new URL(params.url ?? 'https://choredojo.run.app/manage/habits'),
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
  const targetUrl = params.url ?? 'https://choredojo.run.app/manage/habits';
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
  } as unknown as Parameters<typeof actions.createHabit>[0];
}

describe('/manage/habits server load and actions (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('enforces parent auth, seeds 8 starters, and selects kid via ?kid=', async () => {
    const { service } = createHarness();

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

    const view = await load(
      makeLoadEvent({
        service,
        session: parentSession,
        url: `https://choredojo.run.app/manage/habits?kid=${sam.id}`
      })
    );
    if (!view) throw new Error('Expected load data');
    expect(view.pool).toHaveLength(STARTER_HABIT_PRESETS.length);
    expect(view.selectedKidId).toBe(sam.id);
    expect(view.kids.map((k: KidSummary) => k.name)).toEqual(['Riley', 'Sam']);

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

  it('handles pool CRUD, 6-habit cap, turn-into-Chore creation, zero ledger entries, and kid 403s', async () => {
    const db = getTestFirestore();
    const store = createFamilyStore(db);
    const { service } = createHarness();
    const { parentSession, riley } = await seedFamilyWithTwoKids(service);

    const initial = await load(makeLoadEvent({ service, session: parentSession }));
    if (!initial) throw new Error('Expected load data');

    // Add custom habit
    const createRes = await actions.createHabit(
      makeActionEvent({
        service,
        session: parentSession,
        fields: { name: 'Practice guitar', icon: '🎸' }
      })
    );
    expect(isActionFailure(createRes)).toBe(false);
    expect(createRes).toMatchObject({ action: 'createHabit', success: true });
    const customHabitId = (createRes as { habitId: string }).habitId;

    // Invalid custom habit -> 400
    const badCreate = await actions.createHabit(
      makeActionEvent({
        service,
        session: parentSession,
        fields: { name: '', icon: 'bed' }
      })
    );
    expect(isActionFailure(badCreate)).toBe(true);
    if (isActionFailure(badCreate)) {
      expect(badCreate.status).toBe(400);
    }

    // Assign 6 habits -> succeeds
    const sixIds = [
      ...initial.pool.slice(0, MAX_HABITS_PER_KID - 1).map((h: ParentHabitItemView) => h.id),
      customHabitId
    ];
    const assignOk = await actions.setKidHabits(
      makeActionEvent({
        service,
        session: parentSession,
        fields: [['kidId', riley.id], ...sixIds.map((id): [string, string] => ['habitIds', id])]
      })
    );
    expect(isActionFailure(assignOk)).toBe(false);
    expect(assignOk).toMatchObject({ action: 'setKidHabits', success: true });

    // Assign 7 habits -> rejected 400 and preserves previous 6
    const sevenIds = [...sixIds, initial.pool[6].id];
    const assignTooMany = await actions.setKidHabits(
      makeActionEvent({
        service,
        session: parentSession,
        fields: [['kidId', riley.id], ...sevenIds.map((id): [string, string] => ['habitIds', id])]
      })
    );
    expect(isActionFailure(assignTooMany)).toBe(true);
    if (isActionFailure(assignTooMany)) {
      expect(assignTooMany.status).toBe(400);
    }
    expect((await store.getMember(riley.id))?.habitIds).toEqual(sixIds);

    // Turn habit into chore via createChore action
    const turnIntoChoreRes = await actions.createChore(
      makeActionEvent({
        service,
        session: parentSession,
        fields: [
          ['name', 'Practice guitar'],
          ['icon', '🎸'],
          ['reward', '1.00'],
          ['kidIds', riley.id],
          ['mode', 'each'],
          ['repeat', 'daily']
        ]
      })
    );
    expect(isActionFailure(turnIntoChoreRes)).toBe(false);
    expect(turnIntoChoreRes).toMatchObject({ action: 'createChore', success: true });

    const choresView = await service.getParentChoresView(parentSession);
    expect(choresView.daily.some((c) => c.name === 'Practice guitar' && c.icon === '🎸')).toBe(
      true
    );

    // Archive custom habit without rewriting past day records
    const pastDayRef = db.collection(COLLECTIONS.days).doc(`${riley.id}_2026-06-14`);
    const pastDayPayload = {
      items: [{ source: 'habit', id: customHabitId, name: 'Practice guitar', outcome: 'done' }],
      due: 1,
      done: 1,
      perfect: true,
      missedCents: 0
    };
    await pastDayRef.set(pastDayPayload);

    const archiveRes = await actions.archiveHabit(
      makeActionEvent({
        service,
        session: parentSession,
        fields: { habitId: customHabitId }
      })
    );
    expect(isActionFailure(archiveRes)).toBe(false);
    expect((await pastDayRef.get()).data()).toEqual(pastDayPayload);
    expect((await store.getHabit(customHabitId))?.archivedAt).toBeDefined();

    // Kid session blocked with 403 on all actions
    const link = await service.createDeviceLinkCode(parentSession, { lockedKidId: riley.id });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);

    const kidCreate = await actions.createHabit(
      makeActionEvent({
        service,
        session: kidDevice.session,
        fields: { name: 'Kid habit', icon: 'star' }
      })
    );
    expect(isActionFailure(kidCreate) && kidCreate.status === 403).toBe(true);

    const kidAssign = await actions.setKidHabits(
      makeActionEvent({
        service,
        session: kidDevice.session,
        fields: [
          ['kidId', riley.id],
          ['habitIds', initial.pool[0].id]
        ]
      })
    );
    expect(isActionFailure(kidAssign) && kidAssign.status === 403).toBe(true);

    const kidArchive = await actions.archiveHabit(
      makeActionEvent({
        service,
        session: kidDevice.session,
        fields: { habitId: initial.pool[0].id }
      })
    );
    expect(isActionFailure(kidArchive) && kidArchive.status === 403).toBe(true);

    // Zero ledger entries across all habit operations
    expect(await store.listLedgerEntries()).toEqual([]);
  });

  it('loads the Monday–Sunday week grid and supports parent-only toggleHabitCheck for past/today days while rejecting future days and kids', async () => {
    const store = createFamilyStore(getTestFirestore());
    // Wednesday 2026-06-17 11:00 PDT
    const { service } = createHarness('2026-06-17T18:00:00.000Z');
    const { parentSession, riley } = await seedFamilyWithTwoKids(service);

    const initial = await load(makeLoadEvent({ service, session: parentSession }));
    if (!initial) throw new Error('Expected load data');
    expect(initial.weekStart).toBe('2026-06-15');
    expect(initial.weekEnd).toBe('2026-06-21');
    expect(initial.weekDays).toHaveLength(7);
    expect(initial.weekDays.map((d: { status: string }) => d.status)).toEqual([
      'past',
      'past',
      'today',
      'future',
      'future',
      'future',
      'future'
    ]);

    const makeBed = initial.pool.find((h: ParentHabitItemView) => h.name === 'Make bed')!;
    await service.setKidHabits(parentSession, riley.id, [makeBed.id]);

    // Parent checks Monday (past) and Wednesday (today)
    const togglePast = await actions.toggleHabitCheck(
      makeActionEvent({
        service,
        session: parentSession,
        fields: {
          kidId: riley.id,
          habitId: makeBed.id,
          date: '2026-06-15',
          checked: 'true'
        }
      })
    );
    expect(isActionFailure(togglePast)).toBe(false);
    expect(togglePast).toMatchObject({
      action: 'toggleHabitCheck',
      success: true,
      result: { kidId: riley.id, habitId: makeBed.id, date: '2026-06-15', checked: true }
    });

    const toggleToday = await actions.toggleHabitCheck(
      makeActionEvent({
        service,
        session: parentSession,
        fields: {
          kidId: riley.id,
          habitId: makeBed.id,
          date: '2026-06-17',
          checked: 'true'
        }
      })
    );
    expect(isActionFailure(toggleToday)).toBe(false);

    const refreshed = await load(
      makeLoadEvent({
        service,
        session: parentSession,
        url: `https://choredojo.run.app/manage/habits?kid=${riley.id}`
      })
    );
    const rileyEntry = refreshed?.kidHabits.find(
      (entry: { kid: { id: string } }) => entry.kid.id === riley.id
    );
    expect(rileyEntry?.weekRows).toHaveLength(1);
    expect(rileyEntry?.weekRows[0].cells.map((c: { checked: boolean }) => c.checked)).toEqual([
      true,
      false,
      true,
      false,
      false,
      false,
      false
    ]);

    // Reject future date & out-of-week date -> 400
    for (const blockedDate of ['2026-06-18', '2026-06-14', '2026-06-22', 'not-a-date']) {
      const res = await actions.toggleHabitCheck(
        makeActionEvent({
          service,
          session: parentSession,
          fields: {
            kidId: riley.id,
            habitId: makeBed.id,
            date: blockedDate,
            checked: 'true'
          }
        })
      );
      expect(isActionFailure(res)).toBe(true);
      if (isActionFailure(res)) {
        expect(res.status).toBe(400);
      }
    }

    // Kid session blocked with 403
    const link = await service.createDeviceLinkCode(parentSession, { lockedKidId: riley.id });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);
    const kidToggle = await actions.toggleHabitCheck(
      makeActionEvent({
        service,
        session: kidDevice.session,
        fields: {
          kidId: riley.id,
          habitId: makeBed.id,
          date: '2026-06-15',
          checked: 'false'
        }
      })
    );
    expect(isActionFailure(kidToggle) && kidToggle.status === 403).toBe(true);

    // Zero ledger entries
    expect(await store.listLedgerEntries()).toEqual([]);
  });
});
