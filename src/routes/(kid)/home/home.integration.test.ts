import { isActionFailure, isHttpError, isRedirect } from '@sveltejs/kit';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import {
  createFamilyService,
  FamilyServiceError,
  type FamilyService,
  type KidHomeChoreItemView,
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
import { POST as kidHomeApiPost } from '../../api/kid/home/+server';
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

function makeActionEvent(params: {
  service: FamilyService;
  session: SessionContext | null;
  fields?: Record<string, string | string[]>;
  url?: string;
}) {
  const formData = new FormData();
  for (const [key, value] of Object.entries(params.fields ?? {})) {
    if (Array.isArray(value)) {
      for (const item of value) {
        formData.append(key, item);
      }
    } else {
      formData.set(key, value);
    }
  }
  const targetUrl = params.url ?? 'https://choredojo.run.app/home';
  return {
    request: new Request(targetUrl, {
      method: 'POST',
      body: formData
    }),
    url: new URL(targetUrl),
    locals: {
      familyService: params.service,
      session: params.session,
      rawSessionToken: null
    }
  } as unknown as Parameters<typeof actions.checkChore>[0];
}

function makeJsonApiEvent(params: {
  service: FamilyService;
  session: SessionContext | null;
  body: unknown;
  rawBody?: string;
}) {
  const targetUrl = 'https://choredojo.run.app/api/kid/home';
  return {
    request: new Request(targetUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: params.rawBody ?? JSON.stringify(params.body)
    }),
    url: new URL(targetUrl),
    locals: {
      familyService: params.service,
      session: params.session,
      rawSessionToken: null
    }
  } as unknown as Parameters<typeof kidHomeApiPost>[0];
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

describe('/home server load, actions, and /api/kid/home (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('loads kid home tiles cleanly, handles activeMemberId null for profile picker, and guards non-kid sessions', async () => {
    const { service } = createHarness();
    const { parentSession, riley, unlockedKidSession, rileySession } =
      await seedFamilyWithTwoKids(service);

    await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 50,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });

    // Kid device with no active profile yet returns home: null so (kid)/+layout.svelte shows picker
    const pickerData = await load({
      locals: { familyService: service, session: unlockedKidSession }
    } as Parameters<typeof load>[0]);
    expect(pickerData).toEqual({ home: null });

    // Active kid session loads full KidHomeView
    const rileyData = await load({
      locals: { familyService: service, session: rileySession }
    } as Parameters<typeof load>[0]);
    if (!rileyData || !rileyData.home) {
      throw new Error('Expected /home load data for Riley');
    }
    expect(rileyData.home.kid.name).toBe('Riley');
    expect(rileyData.home.balanceTile).toEqual({
      balanceCents: 0,
      spendableCents: 0,
      vaultCents: 0,
      goalsCents: 0,
      todayEarnedCents: 0
    });
    expect(rileyData.home.todayTile).toEqual({
      doneCount: 0,
      dueCount: 1,
      streak: 0,
      bestStreak: 0
    });
    expect(rileyData.home.beltTile.belt).toBe('white');
    expect(rileyData.home.beltTile.nextBeltName).toBe('Yellow');
    expect(rileyData.home.beltTile.nextBeltDays).toBe(7);
    expect(rileyData.home.goalTile.nearestGoal).toBeNull();
    expect(rileyData.home.chores).toHaveLength(1);
    expect(rileyData.home.chores[0]).toMatchObject({
      name: 'Make bed',
      status: 'due',
      rewardCents: 50,
      canSubmit: true,
      canUndo: false
    });

    // Unauthenticated caller redirects to /login
    let unauthThrown: unknown = null;
    try {
      await load({
        locals: { familyService: service, session: null }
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
        locals: { familyService: service, session: parentSession }
      } as Parameters<typeof load>[0]);
    } catch (err) {
      parentThrown = err;
    }
    expect(isHttpError(parentThrown, 403)).toBe(true);
  });

  it('checks chores, undoes pending completions, shows sent-back reason, and handles sibling race state', async () => {
    const { service } = createHarness();
    const { parentSession, riley, sam, rileySession, samSession } =
      await seedFamilyWithTwoKids(service);

    const eachChore = await service.createChore(parentSession, {
      name: 'Brush teeth',
      icon: 'toothbrush',
      rewardCents: 25,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });
    const raceChore = await service.createChore(parentSession, {
      name: 'Take out trash',
      icon: 'trash',
      rewardCents: 100,
      mode: 'race',
      kidIds: [riley.id, sam.id],
      repeat: 'daily'
    });

    // Riley checks eachChore
    const checkRes = await actions.checkChore(
      makeActionEvent({
        service,
        session: rileySession,
        fields: { choreId: eachChore.id }
      })
    );
    expect(isActionFailure(checkRes)).toBe(false);
    expect(checkRes).toMatchObject({
      action: 'checkChore',
      success: true,
      completion: { choreId: eachChore.id, status: 'pending' }
    });

    const completionId =
      checkRes && !isActionFailure(checkRes) && 'completion' in checkRes
        ? checkRes.completion.id
        : '';

    // Parent sends back with reason -> Riley sees sent_back + reason and can redo
    await service.sendBackCompletion(parentSession, completionId, 'Check behind the faucet');
    const afterSendBack = await load({
      locals: { familyService: service, session: rileySession }
    } as Parameters<typeof load>[0]);
    const sentBackItem = afterSendBack?.home?.chores.find(
      (c: KidHomeChoreItemView) => c.choreId === eachChore.id
    );
    expect(sentBackItem).toMatchObject({
      status: 'sent_back',
      reason: 'Check behind the faucet',
      canSubmit: true,
      canUndo: false
    });

    // Riley re-checks the sent-back chore, then undoes it
    const redoRes = await actions.checkChore(
      makeActionEvent({
        service,
        session: rileySession,
        fields: { choreId: eachChore.id }
      })
    );
    expect(isActionFailure(redoRes)).toBe(false);

    const undoRes = await actions.undoCompletion(
      makeActionEvent({
        service,
        session: rileySession,
        fields: { completionId }
      })
    );
    expect(isActionFailure(undoRes)).toBe(false);

    const afterUndo = await load({
      locals: { familyService: service, session: rileySession }
    } as Parameters<typeof load>[0]);
    expect(
      afterUndo?.home?.chores.find((c: KidHomeChoreItemView) => c.choreId === eachChore.id)?.status
    ).toBe('due');

    // Race mode: Riley claims it -> Sam sees "Riley's on it" and cannot claim
    const raceCheck = await actions.checkChore(
      makeActionEvent({
        service,
        session: rileySession,
        fields: { choreId: raceChore.id }
      })
    );
    expect(isActionFailure(raceCheck)).toBe(false);
    const raceCompletionId =
      raceCheck && !isActionFailure(raceCheck) && 'completion' in raceCheck
        ? raceCheck.completion.id
        : '';

    const samHome = await load({
      locals: { familyService: service, session: samSession }
    } as Parameters<typeof load>[0]);
    const samRaceItem = samHome?.home?.chores.find(
      (c: KidHomeChoreItemView) => c.choreId === raceChore.id
    );
    expect(samRaceItem).toMatchObject({
      status: 'taken_by_sibling',
      takenByKidId: riley.id,
      takenByName: 'Riley',
      countsAsDue: false,
      canSubmit: false
    });
    expect(samHome?.home?.todayTile.dueCount).toBe(0);

    const samAttempt = await actions.checkChore(
      makeActionEvent({
        service,
        session: samSession,
        fields: { choreId: raceChore.id }
      })
    );
    expect(isActionFailure(samAttempt)).toBe(true);
    if (isActionFailure(samAttempt)) {
      expect(samAttempt.status).toBe(409);
    }

    // Riley undoes race chore -> reopens for Sam
    const raceUndo = await actions.undoCompletion(
      makeActionEvent({
        service,
        session: rileySession,
        fields: { completionId: raceCompletionId }
      })
    );
    expect(isActionFailure(raceUndo)).toBe(false);

    const samHomeReopened = await load({
      locals: { familyService: service, session: samSession }
    } as Parameters<typeof load>[0]);
    expect(
      samHomeReopened?.home?.chores.find((c: KidHomeChoreItemView) => c.choreId === raceChore.id)
    ).toMatchObject({
      status: 'due',
      countsAsDue: true,
      canSubmit: true
    });
  });

  it('creates want/did requests with validation and lets the kid cancel only their own request', async () => {
    const { service } = createHarness();
    const { rileySession, samSession } = await seedFamilyWithTwoKids(service);

    // Invalid amount fails with 400
    const badAmount = await actions.createRequest(
      makeActionEvent({
        service,
        session: rileySession,
        fields: {
          kind: 'want',
          name: 'Wash car',
          icon: 'sparkles',
          amount: '0.00'
        }
      })
    );
    expect(isActionFailure(badAmount)).toBe(true);
    if (isActionFailure(badAmount)) {
      expect(badAmount.status).toBe(400);
    }

    // Create 'want' request using dollar string
    const wantRes = await actions.createRequest(
      makeActionEvent({
        service,
        session: rileySession,
        fields: {
          kind: 'want',
          name: 'Wash the car',
          icon: 'sparkles',
          amount: '2.50'
        }
      })
    );
    expect(isActionFailure(wantRes)).toBe(false);
    expect(wantRes).toMatchObject({
      action: 'createRequest',
      success: true,
      request: { kind: 'want', name: 'Wash the car', amountCents: 250 }
    });

    // Create 'did' request using emoji icon
    const didRes = await actions.createRequest(
      makeActionEvent({
        service,
        session: rileySession,
        fields: {
          kind: 'did',
          name: 'Swept the porch',
          icon: '🧹',
          amount: '1.25'
        }
      })
    );
    expect(isActionFailure(didRes)).toBe(false);

    const rileyHome = await load({
      locals: { familyService: service, session: rileySession }
    } as Parameters<typeof load>[0]);
    expect(rileyHome?.home?.pendingRequests).toHaveLength(2);

    const wantRequestId =
      wantRes && !isActionFailure(wantRes) && 'request' in wantRes ? wantRes.request.id : '';

    // Sam cannot cancel Riley's request
    const samCancel = await actions.cancelRequest(
      makeActionEvent({
        service,
        session: samSession,
        fields: { requestId: wantRequestId }
      })
    );
    expect(isActionFailure(samCancel)).toBe(true);
    if (isActionFailure(samCancel)) {
      expect(samCancel.status).toBe(403);
    }

    // Riley cancels their own request
    const rileyCancel = await actions.cancelRequest(
      makeActionEvent({
        service,
        session: rileySession,
        fields: { requestId: wantRequestId }
      })
    );
    expect(isActionFailure(rileyCancel)).toBe(false);

    const afterCancel = await load({
      locals: { familyService: service, session: rileySession }
    } as Parameters<typeof load>[0]);
    expect(afterCancel?.home?.pendingRequests).toHaveLength(1);
    expect(afterCancel?.home?.pendingRequests[0].name).toBe('Swept the porch');
  });

  it('toggles celebrations, displays unseen celebrations after parent approval, marks them seen on dismiss, and blocks kids from approving their own chores', async () => {
    const { service } = createHarness();
    const { parentSession, riley, sam, rileySession } = await seedFamilyWithTwoKids(service);

    const chore = await service.createChore(parentSession, {
      name: 'Feed dog',
      icon: 'pet',
      rewardCents: 75,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });

    const checked = await actions.checkChore(
      makeActionEvent({
        service,
        session: rileySession,
        fields: { choreId: chore.id }
      })
    );
    const completionId =
      checked && !isActionFailure(checked) && 'completion' in checked ? checked.completion.id : '';

    // Security invariant: kid cannot approve their own chore
    await expect(service.approveCompletion(rileySession, completionId)).rejects.toSatisfy(
      (err: unknown) => err instanceof FamilyServiceError && err.code === 'forbidden'
    );
    expect('approveCompletion' in actions).toBe(false);

    // Parent approves completion -> balance increases and unseen celebration is queued
    const approved = await service.approveCompletion(parentSession, completionId);

    const homeWithCelebration = await load({
      locals: { familyService: service, session: rileySession }
    } as Parameters<typeof load>[0]);
    expect(homeWithCelebration?.home?.balanceTile.balanceCents).toBe(75);
    expect(homeWithCelebration?.home?.balanceTile.todayEarnedCents).toBe(75);
    expect(homeWithCelebration?.home?.chores[0]).toMatchObject({
      status: 'approved',
      rewardCents: 75
    });
    expect(homeWithCelebration?.home?.unseenCelebrations).toHaveLength(1);
    expect(homeWithCelebration?.home?.unseenCelebrations[0].id).toBe(approved.celebration.id);

    // Kid cannot toggle sibling's celebrations setting
    const toggleSibling = await actions.toggleCelebrations(
      makeActionEvent({
        service,
        session: rileySession,
        fields: { memberId: sam.id, enabled: 'false' }
      })
    );
    expect(isActionFailure(toggleSibling)).toBe(true);
    if (isActionFailure(toggleSibling)) {
      expect(toggleSibling.status).toBe(403);
    }

    // Kid toggles their own celebrations off -> unseenCelebrations suppressed on load
    const toggleOff = await actions.toggleCelebrations(
      makeActionEvent({
        service,
        session: rileySession,
        fields: { enabled: 'false' }
      })
    );
    expect(isActionFailure(toggleOff)).toBe(false);
    expect(toggleOff).toMatchObject({
      action: 'toggleCelebrations',
      success: true,
      celebrationsOn: false
    });

    const homeWhileOff = await load({
      locals: { familyService: service, session: rileySession }
    } as Parameters<typeof load>[0]);
    expect(homeWhileOff?.home?.celebrationsOn).toBe(false);
    expect(homeWhileOff?.home?.unseenCelebrations).toEqual([]);

    // Turn back on -> unseen celebration reappears until dismissed
    const toggleOn = await actions.toggleCelebrations(
      makeActionEvent({
        service,
        session: rileySession,
        fields: { enabled: 'true' }
      })
    );
    expect(isActionFailure(toggleOn)).toBe(false);

    const homeBackOn = await load({
      locals: { familyService: service, session: rileySession }
    } as Parameters<typeof load>[0]);
    expect(homeBackOn?.home?.celebrationsOn).toBe(true);
    expect(homeBackOn?.home?.unseenCelebrations).toHaveLength(1);

    // Dismiss celebrations -> marked seen and never reappears
    const dismissRes = await actions.dismissCelebrations(
      makeActionEvent({
        service,
        session: rileySession,
        fields: { celebrationId: [approved.celebration.id] }
      })
    );
    expect(isActionFailure(dismissRes)).toBe(false);
    expect(dismissRes).toMatchObject({
      action: 'dismissCelebrations',
      success: true,
      markedCount: 1
    });

    const homeAfterDismiss = await load({
      locals: { familyService: service, session: rileySession }
    } as Parameters<typeof load>[0]);
    expect(homeAfterDismiss?.home?.unseenCelebrations).toEqual([]);
  });

  it('supports POST /api/kid/home JSON mutations for smooth swipe/dismiss UX and rejects invalid calls', async () => {
    const { service } = createHarness();
    const { parentSession, riley, rileySession } = await seedFamilyWithTwoKids(service);

    const chore = await service.createChore(parentSession, {
      name: 'Water plants',
      icon: 'plant',
      rewardCents: 50,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });

    // Unauthenticated returns 401
    const unauthRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: null,
        body: { action: 'checkChore', choreId: chore.id }
      })
    );
    expect(unauthRes.status).toBe(401);

    // Unknown action (such as trying to approve a chore) returns 400
    const unknownRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: rileySession,
        body: { action: 'approveCompletion', completionId: 'any' }
      })
    );
    expect(unknownRes.status).toBe(400);

    // Check chore via JSON API
    const checkRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: rileySession,
        body: { action: 'checkChore', choreId: chore.id }
      })
    );
    expect(checkRes.status).toBe(200);
    const checkJson = (await checkRes.json()) as {
      ok: boolean;
      completion: { id: string; status: string };
    };
    expect(checkJson.ok).toBe(true);
    expect(checkJson.completion.status).toBe('pending');

    // Undo via JSON API
    const undoRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: rileySession,
        body: { action: 'undoCompletion', completionId: checkJson.completion.id }
      })
    );
    expect(undoRes.status).toBe(200);

    // Re-check, parent approves, then dismiss celebration via JSON API
    const recheckRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: rileySession,
        body: { action: 'checkChore', choreId: chore.id }
      })
    );
    const recheckJson = (await recheckRes.json()) as { completion: { id: string } };
    const approved = await service.approveCompletion(parentSession, recheckJson.completion.id);

    const dismissRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: rileySession,
        body: { action: 'dismissCelebrations', celebrationIds: [approved.celebration.id] }
      })
    );
    expect(dismissRes.status).toBe(200);
    const dismissJson = (await dismissRes.json()) as { ok: boolean; markedCount: number };
    expect(dismissJson).toEqual({ ok: true, markedCount: 1 });

    // Create & cancel request via JSON API
    const reqRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: rileySession,
        body: {
          action: 'createRequest',
          kind: 'did',
          name: 'Folded towels',
          icon: 'laundry',
          amountCents: 100
        }
      })
    );
    expect(reqRes.status).toBe(200);
    const reqJson = (await reqRes.json()) as { ok: boolean; request: { id: string } };
    expect(reqJson.ok).toBe(true);

    const cancelRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: rileySession,
        body: { action: 'cancelRequest', requestId: reqJson.request.id }
      })
    );
    expect(cancelRes.status).toBe(200);

    // Toggle celebrations via JSON API
    const toggleRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: rileySession,
        body: { action: 'toggleCelebrations', enabled: false }
      })
    );
    expect(toggleRes.status).toBe(200);
    const toggleJson = (await toggleRes.json()) as { ok: boolean; celebrationsOn: boolean };
    expect(toggleJson).toMatchObject({ ok: true, celebrationsOn: false });
  });

  it('checks and unchecks today habits via /api/kid/home and /home action, updates Today progress ring, and enforces kid scoping', async () => {
    const store = createFamilyStore(getTestFirestore());
    const { service } = createHarness();
    const { parentSession, riley, rileySession, samSession } = await seedFamilyWithTwoKids(service);

    const habitsView = await service.getParentHabitsView(parentSession);
    const makeBed = habitsView.pool.find((h) => h.name === 'Make bed')!;
    const feedPet = habitsView.pool.find((h) => h.name === 'Feed pet')!;
    await service.setKidHabits(parentSession, riley.id, [makeBed.id]);

    await service.createChore(parentSession, {
      name: 'Wipe table',
      icon: 'table',
      rewardCents: 50,
      mode: 'each',
      kidIds: [riley.id],
      repeat: 'daily'
    });

    // Initial Today ring: 1 chore + 1 habit = 2 due, 0 done
    const beforeLoad = await load({
      locals: { familyService: service, session: rileySession }
    } as Parameters<typeof load>[0]);
    expect(beforeLoad?.home?.todayTile).toMatchObject({ doneCount: 0, dueCount: 2 });
    expect(beforeLoad?.home?.habits).toEqual([
      { id: makeBed.id, name: 'Make bed', icon: makeBed.icon, checked: false }
    ]);

    // Check habit via JSON API
    const checkRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: rileySession,
        body: { action: 'toggleHabit', habitId: makeBed.id, checked: true }
      })
    );
    expect(checkRes.status).toBe(200);
    const checkJson = (await checkRes.json()) as {
      ok: boolean;
      habitCheck: { habitId: string; checked: boolean };
    };
    expect(checkJson).toMatchObject({
      ok: true,
      habitCheck: { habitId: makeBed.id, checked: true }
    });

    // Today ring updates to 1 of 2 done and balance remains $0.00
    const afterCheckLoad = await load({
      locals: { familyService: service, session: rileySession }
    } as Parameters<typeof load>[0]);
    expect(afterCheckLoad?.home?.todayTile).toMatchObject({ doneCount: 1, dueCount: 2 });
    expect(afterCheckLoad?.home?.habits[0]?.checked).toBe(true);
    expect(afterCheckLoad?.home?.balanceTile.balanceCents).toBe(0);

    // Invalid boolean checked -> 400
    const badCheckRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: rileySession,
        body: { action: 'toggleHabit', habitId: makeBed.id, checked: 'yes' }
      })
    );
    expect(badCheckRes.status).toBe(400);

    // Unassigned habit -> 403; Sam cannot check Riley's habit -> 403; parent session -> 403
    const unassignedRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: rileySession,
        body: { action: 'toggleHabit', habitId: feedPet.id, checked: true }
      })
    );
    expect(unassignedRes.status).toBe(403);

    const samRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: samSession,
        body: { action: 'toggleHabit', habitId: makeBed.id, checked: true }
      })
    );
    expect(samRes.status).toBe(403);

    const parentRes = await kidHomeApiPost(
      makeJsonApiEvent({
        service,
        session: parentSession,
        body: { action: 'toggleHabit', habitId: makeBed.id, checked: true }
      })
    );
    expect(parentRes.status).toBe(403);

    // Uncheck habit via form action
    const uncheckAction = await actions.toggleHabit(
      makeActionEvent({
        service,
        session: rileySession,
        fields: { habitId: makeBed.id, checked: 'false' }
      })
    );
    expect(isActionFailure(uncheckAction)).toBe(false);
    expect(uncheckAction).toMatchObject({
      action: 'toggleHabit',
      success: true,
      habitCheck: { habitId: makeBed.id, checked: false }
    });

    const afterUncheckLoad = await load({
      locals: { familyService: service, session: rileySession }
    } as Parameters<typeof load>[0]);
    expect(afterUncheckLoad?.home?.todayTile).toMatchObject({ doneCount: 0, dueCount: 2 });
    expect(afterUncheckLoad?.home?.habits[0]?.checked).toBe(false);

    // Zero ledger entries
    expect(await store.listLedgerEntries()).toEqual([]);
  });
});
