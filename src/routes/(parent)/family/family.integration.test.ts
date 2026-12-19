import { isActionFailure, isHttpError, isRedirect } from '@sveltejs/kit';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier, SESSION_COOKIE_NAME } from '$lib/server/auth';
import {
  createFamilyService,
  type DeviceSessionView,
  type FamilyService,
  type MemberView,
  type SessionContext
} from '$lib/server/family-service';
import {
  COLLECTIONS,
  createFamilyStore,
  disposeRuntimeAdminApp,
  type GoalRecord
} from '$lib/server/store';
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
      allowlist: ['mom@example.com', 'dad@example.com']
    }),
    allowlistedParentEmails: ['mom@example.com', 'dad@example.com'],
    pinHashParams: FAST_PIN_PARAMS
  });
  return { clock, service };
}

function makeCookieJar(initialToken?: string) {
  const store = new Map<string, { value: string; options: Record<string, unknown> }>();
  if (initialToken) {
    store.set(SESSION_COOKIE_NAME, { value: initialToken, options: {} });
  }
  return {
    store,
    cookies: {
      get(name: string) {
        return store.get(name)?.value;
      },
      set(name: string, value: string, options: Record<string, unknown>) {
        store.set(name, { value, options });
      },
      delete(name: string) {
        store.delete(name);
      }
    }
  };
}

function makeActionEvent(params: {
  service: FamilyService;
  session: SessionContext | null;
  fields?: Record<string, string>;
  url?: string;
  cookieToken?: string;
}) {
  const formData = new FormData();
  for (const [key, value] of Object.entries(params.fields ?? {})) {
    formData.set(key, value);
  }
  const targetUrl = params.url ?? 'https://choredojo.run.app/family';
  const jar = makeCookieJar(params.cookieToken);

  const event = {
    request: new Request(targetUrl, {
      method: 'POST',
      body: formData
    }),
    url: new URL(targetUrl),
    locals: {
      familyService: params.service,
      session: params.session,
      rawSessionToken: params.cookieToken ?? null
    },
    cookies: jar.cookies
  } as unknown as Parameters<typeof actions.addKid>[0];

  return { event, jar };
}

async function seedFamily(service: FamilyService) {
  const idToken = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
  const signIn = await service.signInWithGoogle(idToken);
  const setup = await service.completeSetup(signIn.session, {
    familyName: 'The Dojos',
    timezone: 'America/Los_Angeles',
    parent: { name: 'Alex', color: 'ember', avatar: 'A', pin: '1234' },
    kids: [{ name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' }]
  });
  return { signIn, setup };
}

describe('/family server load and actions (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('loads full family settings for parents and rejects unauthenticated or non-parent callers', async () => {
    const { service } = createHarness();
    const { setup } = await seedFamily(service);

    // Trigger failed PIN attempts on Riley via a board session so load reflects pinFails & lockout
    const idToken2 = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
    const secondSignIn = await service.signInWithGoogle(idToken2);
    const board = await service.markDeviceAsFamilyBoard(secondSignIn.session);
    for (let i = 0; i < 5; i++) {
      await expect(
        service.switchProfile(board.session, setup.kids[0].id, '0000')
      ).rejects.toThrow();
    }

    const data = await load({
      locals: { familyService: service, session: setup.session }
    } as Parameters<typeof load>[0]);

    if (!data) {
      throw new Error('Expected /family load data');
    }

    expect(data.family.name).toBe('The Dojos');
    expect(data.family.timezone).toBe('America/Los_Angeles');
    expect(data.allowlistedParentEmails).toEqual(['mom@example.com', 'dad@example.com']);
    expect(data.timezones).toContain('America/Los_Angeles');
    expect(data.timezones).toContain('UTC');
    expect(data.beltLadder).toHaveLength(8);
    expect(data.devices.some((device: DeviceSessionView) => device.isCurrent)).toBe(true);
    expect(data.devices.some((device: DeviceSessionView) => device.kind === 'board')).toBe(true);

    const riley = data.activeMembers.find((member: MemberView) => member.name === 'Riley');
    expect(riley?.pinFails).toBe(5);
    expect(riley?.pinLockout.locked).toBe(true);

    // Unauthenticated redirects to /login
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

    // Kid session receives 403
    const link = await service.createDeviceLinkCode(setup.session, {
      lockedKidId: setup.kids[0].id
    });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);
    let kidThrown: unknown = null;
    try {
      await load({
        locals: { familyService: service, session: kidDevice.session }
      } as Parameters<typeof load>[0]);
    } catch (err) {
      kidThrown = err;
    }
    expect(isHttpError(kidThrown, 403)).toBe(true);
  });

  it('adds a kid, edits members, and resets PIN clearing failed attempts and lockouts', async () => {
    const { service } = createHarness();
    const { setup } = await seedFamily(service);

    // Add kid
    const addReq = makeActionEvent({
      service,
      session: setup.session,
      fields: {
        name: 'Sam',
        age: '7',
        color: 'forest',
        avatar: '🐸',
        pin: '1357'
      }
    });
    const addRes = await actions.addKid(addReq.event);
    expect(isActionFailure(addRes)).toBe(false);
    expect(addRes).toMatchObject({ action: 'addKid', success: true });

    // Invalid addKid fails with 400 and never echoes PIN
    const badAddReq = makeActionEvent({
      service,
      session: setup.session,
      fields: {
        name: 'Sam',
        age: '7',
        color: 'forest',
        avatar: '🐸',
        pin: '12'
      }
    });
    const badAddRes = await actions.addKid(badAddReq.event);
    expect(isActionFailure(badAddRes)).toBe(true);
    if (isActionFailure(badAddRes)) {
      expect(badAddRes.status).toBe(400);
      expect(JSON.stringify(badAddRes.data)).not.toContain('"pin"');
    }

    // Lock Riley via failed PIN attempts, then edit & reset PIN
    const idToken2 = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
    const secondSignIn = await service.signInWithGoogle(idToken2);
    const board = await service.markDeviceAsFamilyBoard(secondSignIn.session);
    for (let i = 0; i < 5; i++) {
      await expect(
        service.switchProfile(board.session, setup.kids[0].id, '9999')
      ).rejects.toThrow();
    }

    const updateKidReq = makeActionEvent({
      service,
      session: setup.session,
      fields: {
        memberId: setup.kids[0].id,
        role: 'kid',
        name: 'Riley J',
        age: '10',
        color: 'berry',
        avatar: '🦊',
        pin: '4321'
      }
    });
    const updateKidRes = await actions.updateMember(updateKidReq.event);
    expect(isActionFailure(updateKidRes)).toBe(false);
    expect(updateKidRes).toMatchObject({ action: 'updateMember', success: true });

    const settings = await service.getFamilySettings(setup.session);
    const updatedRiley = settings.activeMembers.find((member) => member.id === setup.kids[0].id);
    expect(updatedRiley).toMatchObject({
      name: 'Riley J',
      age: 10,
      color: 'berry',
      avatar: '🦊',
      pinFails: 0,
      pinLockout: { locked: false, attempts: 0 }
    });

    // New PIN works immediately on the board
    const switched = await service.switchProfile(board.session, setup.kids[0].id, '4321');
    expect(switched.activeMemberId).toBe(setup.kids[0].id);

    // Edit parent without changing PIN
    const updateParentReq = makeActionEvent({
      service,
      session: setup.session,
      fields: {
        memberId: setup.parent.id,
        role: 'parent',
        name: 'Alex P',
        color: 'teal',
        avatar: '⭐',
        pin: ''
      }
    });
    const updateParentRes = await actions.updateMember(updateParentReq.event);
    expect(isActionFailure(updateParentRes)).toBe(false);
    const updatedSettings = await service.getFamilySettings(setup.session);
    expect(
      updatedSettings.activeMembers.find((member) => member.id === setup.parent.id)
    ).toMatchObject({
      name: 'Alex P',
      color: 'teal',
      avatar: '⭐'
    });
  });

  it('archives a kid and permanently deletes an archived kid while rejecting invalid deletes', async () => {
    const { service } = createHarness();
    const { setup } = await seedFamily(service);
    const kidId = setup.kids[0].id;

    // Cannot permanently delete an active kid
    const activeDeleteReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { kidId }
    });
    const activeDeleteRes = await actions.deleteArchivedKid(activeDeleteReq.event);
    expect(isActionFailure(activeDeleteRes)).toBe(true);
    if (isActionFailure(activeDeleteRes)) {
      expect(activeDeleteRes.status).toBe(409);
    }

    // Cannot archive a parent
    const archiveParentReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { kidId: setup.parent.id }
    });
    const archiveParentRes = await actions.archiveKid(archiveParentReq.event);
    expect(isActionFailure(archiveParentRes)).toBe(true);
    if (isActionFailure(archiveParentRes)) {
      expect(archiveParentRes.status).toBe(409);
    }

    // Archive kid
    const archiveReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { kidId }
    });
    const archiveRes = await actions.archiveKid(archiveReq.event);
    expect(isActionFailure(archiveRes)).toBe(false);

    let settings = await service.getFamilySettings(setup.session);
    expect(settings.activeMembers.some((member) => member.id === kidId)).toBe(false);
    expect(settings.archivedMembers.some((member) => member.id === kidId)).toBe(true);

    // Permanently delete archived kid
    const deleteReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { kidId }
    });
    const deleteRes = await actions.deleteArchivedKid(deleteReq.event);
    expect(isActionFailure(deleteRes)).toBe(false);

    settings = await service.getFamilySettings(setup.session);
    expect(settings.archivedMembers.some((member) => member.id === kidId)).toBe(false);
  });

  it('updates timezone and belt ladder with validation', async () => {
    const { service } = createHarness();
    const { setup } = await seedFamily(service);

    const tzReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { timezone: 'America/New_York' }
    });
    const tzRes = await actions.updateTimezone(tzReq.event);
    expect(isActionFailure(tzRes)).toBe(false);

    const badTzReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { timezone: 'Mars/Olympus_Mons' }
    });
    const badTzRes = await actions.updateTimezone(badTzReq.event);
    expect(isActionFailure(badTzRes)).toBe(true);
    if (isActionFailure(badTzRes)) {
      expect(badTzRes.status).toBe(400);
    }

    const ladderReq = makeActionEvent({
      service,
      session: setup.session,
      fields: {
        belt_white: '0',
        belt_yellow: '5',
        belt_orange: '15',
        belt_green: '30',
        belt_blue: '60',
        belt_purple: '90',
        belt_brown: '130',
        belt_black: '180'
      }
    });
    const ladderRes = await actions.updateBeltLadder(ladderReq.event);
    expect(isActionFailure(ladderRes)).toBe(false);

    const badLadderReq = makeActionEvent({
      service,
      session: setup.session,
      fields: {
        belt_white: '0',
        belt_yellow: '20',
        belt_orange: '10',
        belt_green: '30',
        belt_blue: '60',
        belt_purple: '90',
        belt_brown: '130',
        belt_black: '180'
      }
    });
    const badLadderRes = await actions.updateBeltLadder(badLadderReq.event);
    expect(isActionFailure(badLadderRes)).toBe(true);
    if (isActionFailure(badLadderRes)) {
      expect(badLadderRes.status).toBe(400);
    }

    const settings = await service.getFamilySettings(setup.session);
    expect(settings.family.timezone).toBe('America/New_York');
    expect(settings.beltLadder.find((step) => step.id === 'black')?.minPerfectDays).toBe(180);
  });

  it('creates link codes, revokes devices, and marks current device as a Family board', async () => {
    const { service } = createHarness();
    const { signIn, setup } = await seedFamily(service);

    // Create link code locked to Riley
    const codeReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { lockedKidId: setup.kids[0].id }
    });
    const codeRes = await actions.createLinkCode(codeReq.event);
    expect(isActionFailure(codeRes)).toBe(false);
    expect(codeRes).toMatchObject({
      action: 'createLinkCode',
      success: true,
      linkCode: {
        lockedKidId: setup.kids[0].id
      }
    });

    const generatedCode =
      codeRes && !isActionFailure(codeRes) && 'linkCode' in codeRes && codeRes.linkCode
        ? codeRes.linkCode.code
        : '';
    expect(generatedCode).toMatch(/^\d{6}$/);

    // Redeem the generated link code and then revoke that kid device
    const kidDevice = await service.redeemDeviceLinkCode(generatedCode);
    const revokeOtherReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { sessionId: kidDevice.session.sessionId }
    });
    const revokeOtherRes = await actions.revokeDevice(revokeOtherReq.event);
    expect(isActionFailure(revokeOtherRes)).toBe(false);
    expect(await service.resolveSession(kidDevice.token)).toBeNull();

    // Mark current parent device as a Family board -> replaces cookie & redirects to /board
    const boardReq = makeActionEvent({
      service,
      session: setup.session,
      cookieToken: signIn.token,
      fields: { label: 'Fridge tablet' }
    });
    let boardThrown: unknown = null;
    try {
      await actions.markFamilyBoard(boardReq.event);
    } catch (err) {
      boardThrown = err;
    }

    expect(isRedirect(boardThrown)).toBe(true);
    if (isRedirect(boardThrown)) {
      expect(boardThrown.status).toBe(303);
      expect(boardThrown.location).toBe('/board');
    }

    const newBoardCookie = boardReq.jar.store.get(SESSION_COOKIE_NAME);
    expect(newBoardCookie).toBeDefined();
    expect(newBoardCookie!.value).not.toBe(signIn.token);
    expect(newBoardCookie!.options).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: true
    });

    // Old parent session revoked; new session is a board session
    expect(await service.resolveSession(signIn.token)).toBeNull();
    const resolvedBoard = await service.resolveSession(newBoardCookie!.value);
    expect(resolvedBoard).toMatchObject({
      kind: 'board',
      activeMemberId: null,
      canAccessParent: false
    });

    // Revoking current device clears cookie and redirects to /login
    const idToken2 = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
    const freshSignIn = await service.signInWithGoogle(idToken2);
    const revokeSelfReq = makeActionEvent({
      service,
      session: freshSignIn.session,
      cookieToken: freshSignIn.token,
      fields: { sessionId: freshSignIn.session.sessionId }
    });
    let selfRevokeThrown: unknown = null;
    try {
      await actions.revokeDevice(revokeSelfReq.event);
    } catch (err) {
      selfRevokeThrown = err;
    }
    expect(isRedirect(selfRevokeThrown)).toBe(true);
    if (isRedirect(selfRevokeThrown)) {
      expect(selfRevokeThrown.location).toBe('/login');
    }
    expect(revokeSelfReq.jar.store.get(SESSION_COOKIE_NAME)?.options.maxAge).toBe(0);
    expect(await service.resolveSession(freshSignIn.token)).toBeNull();
  });

  it('blocks non-parent sessions from mutating /family actions with 403', async () => {
    const { service } = createHarness();
    const { setup } = await seedFamily(service);
    const link = await service.createDeviceLinkCode(setup.session, {
      lockedKidId: setup.kids[0].id
    });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);

    const kidTzReq = makeActionEvent({
      service,
      session: kidDevice.session,
      fields: { timezone: 'UTC' }
    });
    const kidTzRes = await actions.updateTimezone(kidTzReq.event);
    expect(isActionFailure(kidTzRes)).toBe(true);
    if (isActionFailure(kidTzRes)) {
      expect(kidTzRes.status).toBe(403);
    }

    const kidBoardReq = makeActionEvent({
      service,
      session: kidDevice.session
    });
    const kidBoardRes = await actions.markFamilyBoard(kidBoardReq.event);
    expect(isActionFailure(kidBoardRes)).toBe(true);
    if (isActionFailure(kidBoardRes)) {
      expect(kidBoardRes.status).toBe(403);
    }
  });

  it('toggles a kid celebrations setting via toggleCelebrations and enforces validation and authorization', async () => {
    const { service } = createHarness();
    const { setup } = await seedFamily(service);
    const kidId = setup.kids[0].id;

    const link = await service.createDeviceLinkCode(setup.session, {
      lockedKidId: kidId
    });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);

    // Initially celebrations are on
    const initialSettings = await service.getFamilySettings(setup.session);
    expect(initialSettings.activeMembers.find((m) => m.id === kidId)?.celebrationsOn).toBe(true);

    // Parent turns celebrations off for Riley
    const turnOffReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { memberId: kidId, enabled: 'false' }
    });
    const turnOffRes = await actions.toggleCelebrations(turnOffReq.event);
    expect(isActionFailure(turnOffRes)).toBe(false);
    expect(turnOffRes).toMatchObject({
      action: 'toggleCelebrations',
      success: true,
      memberId: kidId,
      celebrationsOn: false
    });

    const settingsAfterOff = await service.getFamilySettings(setup.session);
    expect(settingsAfterOff.activeMembers.find((m) => m.id === kidId)?.celebrationsOn).toBe(false);
    const kidHomeAfterOff = await service.getKidHomeView(kidDevice.session);
    expect(kidHomeAfterOff.celebrationsOn).toBe(false);

    // Parent turns celebrations back on
    const turnOnReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { memberId: kidId, enabled: 'true' }
    });
    const turnOnRes = await actions.toggleCelebrations(turnOnReq.event);
    expect(isActionFailure(turnOnRes)).toBe(false);
    expect(turnOnRes).toMatchObject({
      action: 'toggleCelebrations',
      success: true,
      memberId: kidId,
      celebrationsOn: true
    });

    // Invalid boolean value -> 400
    const badValueReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { memberId: kidId, enabled: 'maybe' }
    });
    const badValueRes = await actions.toggleCelebrations(badValueReq.event);
    expect(isActionFailure(badValueRes)).toBe(true);
    if (isActionFailure(badValueRes)) {
      expect(badValueRes.status).toBe(400);
    }

    // Cannot configure celebrations on a parent member -> 400
    const parentTargetReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { memberId: setup.parent.id, enabled: 'false' }
    });
    const parentTargetRes = await actions.toggleCelebrations(parentTargetReq.event);
    expect(isActionFailure(parentTargetRes)).toBe(true);
    if (isActionFailure(parentTargetRes)) {
      expect(parentTargetRes.status).toBe(400);
    }

    // Kid session cannot use parent /family action even for their own memberId
    const kidSelfReq = makeActionEvent({
      service,
      session: kidDevice.session,
      fields: { memberId: kidId, enabled: 'false' }
    });
    const kidSelfRes = await actions.toggleCelebrations(kidSelfReq.event);
    expect(isActionFailure(kidSelfRes)).toBe(true);
    if (isActionFailure(kidSelfRes)) {
      expect(kidSelfRes.status).toBe(403);
    }

    // Archived kid -> 409
    await service.archiveKid(setup.session, kidId);
    const archivedReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { memberId: kidId, enabled: 'false' }
    });
    const archivedRes = await actions.toggleCelebrations(archivedReq.event);
    expect(isActionFailure(archivedRes)).toBe(true);
    if (isActionFailure(archivedRes)) {
      expect(archivedRes.status).toBe(409);
    }
  });

  it('configures per-Kid allowance via updateAllowance action and enforces validation and authorization', async () => {
    const { service } = createHarness();
    const { setup } = await seedFamily(service);
    const kidId = setup.kids[0].id;

    // Initially Off in /family load
    const initialLoad = await load({
      locals: { familyService: service, session: setup.session }
    } as Parameters<typeof load>[0]);
    const initialRiley = initialLoad?.activeMembers.find((m: MemberView) => m.id === kidId);
    expect(initialRiley?.allowance).toEqual({ cents: 0 });
    expect('payday' in (initialRiley?.allowance ?? {})).toBe(false);

    // Parent enables $5.00 every Friday (weekday 5)
    const enableReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { kidId, enabled: 'true', amount: '5.00', payday: '5' }
    });
    const enableRes = await actions.updateAllowance(enableReq.event);
    expect(isActionFailure(enableRes)).toBe(false);
    expect(enableRes).toMatchObject({
      action: 'updateAllowance',
      success: true,
      memberId: kidId,
      allowance: { cents: 500, payday: 5 }
    });
    if (enableRes && !isActionFailure(enableRes) && 'message' in enableRes) {
      expect(enableRes.message).toContain('$5.00 every Friday');
    }

    // Load reflects updated allowance
    const loadAfterEnable = await load({
      locals: { familyService: service, session: setup.session }
    } as Parameters<typeof load>[0]);
    expect(
      loadAfterEnable?.activeMembers.find((m: MemberView) => m.id === kidId)?.allowance
    ).toEqual({ cents: 500, payday: 5 });

    // Parent updates to $10.25 every Monday (weekday 1)
    const updateReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { kidId, enabled: 'true', amount: '10.25', payday: '1' }
    });
    const updateRes = await actions.updateAllowance(updateReq.event);
    expect(isActionFailure(updateRes)).toBe(false);
    expect(updateRes).toMatchObject({
      action: 'updateAllowance',
      success: true,
      memberId: kidId,
      allowance: { cents: 1025, payday: 1 }
    });

    // Parent turns Allowance Off
    const offReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { kidId, enabled: 'false' }
    });
    const offRes = await actions.updateAllowance(offReq.event);
    expect(isActionFailure(offRes)).toBe(false);
    expect(offRes).toMatchObject({
      action: 'updateAllowance',
      success: true,
      memberId: kidId,
      allowance: { cents: 0 }
    });

    const loadAfterOff = await load({
      locals: { familyService: service, session: setup.session }
    } as Parameters<typeof load>[0]);
    const rileyAfterOff = loadAfterOff?.activeMembers.find((m: MemberView) => m.id === kidId);
    expect(rileyAfterOff?.allowance).toEqual({ cents: 0 });
    expect('payday' in (rileyAfterOff?.allowance ?? {})).toBe(false);

    // Validation errors -> 400
    for (const badFields of [
      { kidId, enabled: 'maybe', amount: '5.00', payday: '5' },
      { kidId, enabled: 'true', amount: '0', payday: '5' },
      { kidId, enabled: 'true', amount: '-5.00', payday: '5' },
      { kidId, enabled: 'true', amount: '1000.01', payday: '5' },
      { kidId, enabled: 'true', amount: '5.123', payday: '5' },
      { kidId, enabled: 'true', amount: '5.00', payday: '' },
      { kidId, enabled: 'true', amount: '5.00', payday: '7' },
      { kidId: setup.parent.id, enabled: 'true', amount: '5.00', payday: '5' }
    ]) {
      const badReq = makeActionEvent({
        service,
        session: setup.session,
        fields: badFields
      });
      const badRes = await actions.updateAllowance(badReq.event);
      expect(isActionFailure(badRes)).toBe(true);
      if (isActionFailure(badRes)) {
        expect(badRes.status).toBe(400);
      }
    }

    // Unauthenticated -> 401
    const unauthReq = makeActionEvent({
      service,
      session: null,
      fields: { kidId, enabled: 'true', amount: '5.00', payday: '5' }
    });
    const unauthRes = await actions.updateAllowance(unauthReq.event);
    expect(isActionFailure(unauthRes)).toBe(true);
    if (isActionFailure(unauthRes)) {
      expect(unauthRes.status).toBe(401);
    }

    // Kid session -> 403
    const link = await service.createDeviceLinkCode(setup.session, { lockedKidId: kidId });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);
    const kidReq = makeActionEvent({
      service,
      session: kidDevice.session,
      fields: { kidId, enabled: 'true', amount: '5.00', payday: '5' }
    });
    const kidRes = await actions.updateAllowance(kidReq.event);
    expect(isActionFailure(kidRes)).toBe(true);
    if (isActionFailure(kidRes)) {
      expect(kidRes.status).toBe(403);
    }

    // Archived kid -> 409
    await service.archiveKid(setup.session, kidId);
    const archivedReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { kidId, enabled: 'true', amount: '5.00', payday: '5' }
    });
    const archivedRes = await actions.updateAllowance(archivedReq.event);
    expect(isActionFailure(archivedRes)).toBe(true);
    if (isActionFailure(archivedRes)) {
      expect(archivedRes.status).toBe(409);
    }
  });

  it('manages per-Kid money rules, Vault release/pay-out, and manual adjustments via /family actions with strict authorization', async () => {
    const { service } = createHarness();
    const { setup } = await seedFamily(service);
    const kidId = setup.kids[0].id;

    // Seed $5.00 in Vault with a matching ledger entry
    const db = getTestFirestore();
    await db.runTransaction(async (tx) => {
      const memberRef = db.collection(COLLECTIONS.members).doc(kidId);
      tx.update(memberRef, { vaultCents: 500 });
      tx.create(db.collection(COLLECTIONS.ledger).doc(`seed_family_vault_${kidId}`), {
        kidId,
        place: 'vault',
        amountCents: 500,
        kind: 'vault_deposit',
        note: 'Seed Vault',
        by: setup.parent.id,
        at: '2026-06-15T17:00:00.000Z'
      });
    });

    // Update money rules: Vault 30%, min cash-out $2.50, allowNegative false
    const rulesReq = makeActionEvent({
      service,
      session: setup.session,
      fields: {
        kidId,
        vaultPct: '30',
        minCashout: '2.50',
        allowNegative: 'false'
      }
    });
    const rulesRes = await actions.updateMoneyRules(rulesReq.event);
    expect(isActionFailure(rulesRes)).toBe(false);
    expect(rulesRes).toMatchObject({
      action: 'updateMoneyRules',
      success: true,
      memberId: kidId
    });

    const loadedAfterRules = await load({
      locals: { familyService: service, session: setup.session }
    } as Parameters<typeof load>[0]);
    expect(loadedAfterRules?.activeMembers.find((m: MemberView) => m.id === kidId)).toMatchObject({
      vaultPct: 30,
      minCashoutCents: 250,
      allowNegative: false,
      vaultCents: 500,
      spendableCents: 0
    });

    // Bad money rules -> 400
    for (const badFields of [
      { kidId, vaultPct: '101', minCashout: '0.00', allowNegative: 'false' },
      { kidId, vaultPct: '-1', minCashout: '0.00', allowNegative: 'false' },
      { kidId, vaultPct: '20', minCashout: '-1.00', allowNegative: 'false' },
      { kidId, vaultPct: '20', minCashout: '0.00', allowNegative: 'maybe' }
    ]) {
      const badReq = makeActionEvent({ service, session: setup.session, fields: badFields });
      const badRes = await actions.updateMoneyRules(badReq.event);
      expect(isActionFailure(badRes)).toBe(true);
      if (isActionFailure(badRes)) {
        expect(badRes.status).toBe(400);
      }
    }

    // Release $2.00 from Vault -> spendable $2.00, Vault $3.00
    const releaseReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { kidId, amount: '2.00', note: 'Camp money' }
    });
    const releaseRes = await actions.releaseVault(releaseReq.event);
    expect(isActionFailure(releaseRes)).toBe(false);

    // Exceeding Vault balance ($3.01) -> 409
    const overReleaseReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { kidId, amount: '3.01' }
    });
    const overReleaseRes = await actions.releaseVault(overReleaseReq.event);
    expect(isActionFailure(overReleaseRes)).toBe(true);
    if (isActionFailure(overReleaseRes)) {
      expect(overReleaseRes.status).toBe(409);
    }

    // Pay out $1.50 from Vault -> Vault $1.50, spendable still $2.00
    const payoutReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { kidId, amount: '1.50', note: 'Cash handed over' }
    });
    const payoutRes = await actions.payoutVault(payoutReq.event);
    expect(isActionFailure(payoutRes)).toBe(false);

    // Manual debit $2.50 with allowNegative off -> 409
    const blockedDebitReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { kidId, direction: 'debit', amount: '2.50', note: 'Overdraw attempt' }
    });
    const blockedDebitRes = await actions.applyAdjustment(blockedDebitReq.event);
    expect(isActionFailure(blockedDebitRes)).toBe(true);
    if (isActionFailure(blockedDebitRes)) {
      expect(blockedDebitRes.status).toBe(409);
    }

    // Missing note -> 400
    const noNoteReq = makeActionEvent({
      service,
      session: setup.session,
      fields: { kidId, direction: 'credit', amount: '1.00', note: '   ' }
    });
    const noNoteRes = await actions.applyAdjustment(noNoteReq.event);
    expect(isActionFailure(noNoteRes)).toBe(true);
    if (isActionFailure(noNoteRes)) {
      expect(noNoteRes.status).toBe(400);
    }

    // Enable allowNegative and debit $3.00 -> spendable -$1.00
    await actions.updateMoneyRules(
      makeActionEvent({
        service,
        session: setup.session,
        fields: { kidId, vaultPct: '30', minCashout: '2.50', allowNegative: 'true' }
      }).event
    );
    const negDebitRes = await actions.applyAdjustment(
      makeActionEvent({
        service,
        session: setup.session,
        fields: { kidId, direction: 'debit', amount: '3.00', note: 'Broken vase' }
      }).event
    );
    expect(isActionFailure(negDebitRes)).toBe(false);

    const loadedFinal = await load({
      locals: { familyService: service, session: setup.session }
    } as Parameters<typeof load>[0]);
    expect(loadedFinal?.activeMembers.find((m: MemberView) => m.id === kidId)).toMatchObject({
      spendableCents: -100,
      vaultCents: 150,
      allowNegative: true
    });

    // Kid session rejected (403) and unauthenticated rejected (401) on all 4 actions
    const link = await service.createDeviceLinkCode(setup.session, { lockedKidId: kidId });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);

    for (const [actionFn, fields] of [
      [
        actions.updateMoneyRules,
        { kidId, vaultPct: '10', minCashout: '0.00', allowNegative: 'false' }
      ],
      [actions.releaseVault, { kidId, amount: '0.50' }],
      [actions.payoutVault, { kidId, amount: '0.50' }],
      [actions.applyAdjustment, { kidId, direction: 'credit', amount: '1.00', note: 'Nope' }]
    ] as const) {
      const kidRes = await actionFn(
        makeActionEvent({ service, session: kidDevice.session, fields }).event
      );
      expect(isActionFailure(kidRes)).toBe(true);
      if (isActionFailure(kidRes)) {
        expect(kidRes.status).toBe(403);
      }

      const unauthRes = await actionFn(makeActionEvent({ service, session: null, fields }).event);
      expect(isActionFailure(unauthRes)).toBe(true);
      if (isActionFailure(unauthRes)) {
        expect(unauthRes.status).toBe(401);
      }
    }

    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });

  it('manages Kid Goals via /family actions (adjust target, move to goal/Vault, Pay out goal, archive) and rejects Kid/unauth callers', async () => {
    const { service } = createHarness();
    const { setup } = await seedFamily(service);
    const kidId = setup.kids[0].id;

    // Link Riley's kid device, earn $10.00, create two Goals, and save $6.00 in Goal 1
    const link = await service.createDeviceLinkCode(setup.session, { lockedKidId: kidId });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);
    const chore = await service.createChore(setup.session, {
      name: 'Yard work',
      icon: 'broom',
      rewardCents: 1000,
      mode: 'each',
      kidIds: [kidId],
      repeat: 'daily'
    });
    const comp = await service.checkChore(kidDevice.session, chore.id);
    await service.approveCompletion(setup.session, comp.id);

    const g1 = await service.createKidGoal(kidDevice.session, {
      name: 'Lego Set',
      targetCents: 1000
    });
    const g2 = await service.createKidGoal(kidDevice.session, {
      name: 'Skateboard',
      targetCents: 800
    });
    await service.depositToKidGoal(kidDevice.session, {
      goalId: g1.id,
      amountCents: 600,
      depositId: 'dep-family-g1'
    });

    // Load includes both active goals
    const loaded1 = await load({
      locals: { familyService: service, session: setup.session }
    } as Parameters<typeof load>[0]);
    expect(loaded1?.activeGoals.map((g: GoalRecord) => g.id).sort()).toEqual([g1.id, g2.id].sort());

    // Parent lowers Lego Set target below saved balance ($4.00 < $6.00)
    const lowerRes = await actions.updateGoalTarget(
      makeActionEvent({
        service,
        session: setup.session,
        fields: { goalId: g1.id, target: '4.00' }
      }).event
    );
    expect(isActionFailure(lowerRes)).toBe(false);
    expect(lowerRes).toMatchObject({ action: 'updateGoalTarget', success: true });

    // Invalid target amount -> 400
    const badTargetRes = await actions.updateGoalTarget(
      makeActionEvent({
        service,
        session: setup.session,
        fields: { goalId: g1.id, target: '0.00' }
      }).event
    );
    expect(isActionFailure(badTargetRes)).toBe(true);
    if (isActionFailure(badTargetRes)) {
      expect(badTargetRes.status).toBe(400);
    }

    // Move $2.50 from Lego Set to Skateboard
    const moveGoalRes = await actions.moveGoalToGoal(
      makeActionEvent({
        service,
        session: setup.session,
        fields: {
          sourceGoalId: g1.id,
          targetGoalId: g2.id,
          amount: '2.50',
          note: 'Rebalanced'
        }
      }).event
    );
    expect(isActionFailure(moveGoalRes)).toBe(false);
    expect(moveGoalRes).toMatchObject({ action: 'moveGoalToGoal', success: true });

    // Move $1.50 from Lego Set to Vault (Lego Set remaining: $2.00)
    const moveVaultRes = await actions.moveGoalToVault(
      makeActionEvent({
        service,
        session: setup.session,
        fields: { goalId: g1.id, amount: '1.50', note: 'Saved to Vault' }
      }).event
    );
    expect(isActionFailure(moveVaultRes)).toBe(false);
    expect(moveVaultRes).toMatchObject({ action: 'moveGoalToVault', success: true });

    // Over-move ($2.01 > $2.00) -> 409
    const overMoveRes = await actions.moveGoalToVault(
      makeActionEvent({
        service,
        session: setup.session,
        fields: { goalId: g1.id, amount: '2.01' }
      }).event
    );
    expect(isActionFailure(overMoveRes)).toBe(true);
    if (isActionFailure(overMoveRes)) {
      expect(overMoveRes.status).toBe(409);
    }

    // Pay out Lego Set WITHOUT archiving
    const payoutKeepRes = await actions.payoutGoal(
      makeActionEvent({
        service,
        session: setup.session,
        fields: { goalId: g1.id, archiveAfter: 'false', note: 'Bought Lego' }
      }).event
    );
    expect(isActionFailure(payoutKeepRes)).toBe(false);
    expect(payoutKeepRes).toMatchObject({ action: 'payoutGoal', success: true });

    // Paying out empty Lego Set -> 409
    const emptyPayoutRes = await actions.payoutGoal(
      makeActionEvent({
        service,
        session: setup.session,
        fields: { goalId: g1.id, archiveAfter: 'false' }
      }).event
    );
    expect(isActionFailure(emptyPayoutRes)).toBe(true);
    if (isActionFailure(emptyPayoutRes)) {
      expect(emptyPayoutRes.status).toBe(409);
    }

    // Pay out Skateboard WITH archiveAfter=true
    const payoutArchiveRes = await actions.payoutGoal(
      makeActionEvent({
        service,
        session: setup.session,
        fields: { goalId: g2.id, archiveAfter: 'true' }
      }).event
    );
    expect(isActionFailure(payoutArchiveRes)).toBe(false);
    expect(payoutArchiveRes).toMatchObject({ action: 'payoutGoal', success: true });

    // Archive Lego Set directly
    const archiveRes = await actions.archiveGoal(
      makeActionEvent({
        service,
        session: setup.session,
        fields: { goalId: g1.id }
      }).event
    );
    expect(isActionFailure(archiveRes)).toBe(false);
    expect(archiveRes).toMatchObject({ action: 'archiveGoal', success: true });

    // Load now has 0 active goals and Riley's Vault holds $1.50
    const loadedFinal = await load({
      locals: { familyService: service, session: setup.session }
    } as Parameters<typeof load>[0]);
    expect(loadedFinal?.activeGoals).toEqual([]);
    expect(loadedFinal?.activeMembers.find((m: MemberView) => m.id === kidId)?.vaultCents).toBe(
      150
    );

    // Kid session (403) and unauthenticated (401) rejected on all 5 actions
    for (const [actionFn, fields] of [
      [actions.updateGoalTarget, { goalId: g1.id, target: '5.00' }],
      [actions.moveGoalToGoal, { sourceGoalId: g1.id, targetGoalId: g2.id, amount: '1.00' }],
      [actions.moveGoalToVault, { goalId: g1.id, amount: '1.00' }],
      [actions.payoutGoal, { goalId: g1.id, archiveAfter: 'false' }],
      [actions.archiveGoal, { goalId: g1.id }]
    ] as const) {
      const kidRes = await actionFn(
        makeActionEvent({ service, session: kidDevice.session, fields }).event
      );
      expect(isActionFailure(kidRes)).toBe(true);
      if (isActionFailure(kidRes)) {
        expect(kidRes.status).toBe(403);
      }

      const unauthRes = await actionFn(makeActionEvent({ service, session: null, fields }).event);
      expect(isActionFailure(unauthRes)).toBe(true);
      if (isActionFailure(unauthRes)) {
        expect(unauthRes.status).toBe(401);
      }
    }

    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });

  it('enforces idempotent operationId on applyAdjustment, releaseVault, payoutVault, moveGoalToGoal, moveGoalToVault, and payoutGoal', async () => {
    const { service } = createHarness();
    const { setup } = await seedFamily(service);
    const kidId = setup.kids[0].id;

    // Seed $10.00 spendable and $6.00 Vault with matching ledger entries
    const db = getTestFirestore();
    await db.runTransaction(async (tx) => {
      const memberRef = db.collection(COLLECTIONS.members).doc(kidId);
      tx.update(memberRef, { spendableCents: 1000, vaultCents: 600 });
      tx.create(db.collection(COLLECTIONS.ledger).doc(`seed_idemp_spend_${kidId}`), {
        kidId,
        place: 'spendable',
        amountCents: 1000,
        kind: 'parent_adjustment',
        note: 'Seed spendable',
        by: setup.parent.id,
        at: '2026-06-15T17:00:00.000Z'
      });
      tx.create(db.collection(COLLECTIONS.ledger).doc(`seed_idemp_vault_${kidId}`), {
        kidId,
        place: 'vault',
        amountCents: 600,
        kind: 'vault_deposit',
        note: 'Seed Vault',
        by: setup.parent.id,
        at: '2026-06-15T17:00:00.000Z'
      });
    });

    // 1. applyAdjustment retry with same operationId -> second attempt returns 409 and does not double-credit
    const adjFields = {
      kidId,
      direction: 'credit',
      amount: '2.50',
      note: 'Bonus',
      operationId: 'op-adj-1'
    };
    const adj1 = await actions.applyAdjustment(
      makeActionEvent({ service, session: setup.session, fields: adjFields }).event
    );
    expect(isActionFailure(adj1)).toBe(false);
    const adj2 = await actions.applyAdjustment(
      makeActionEvent({ service, session: setup.session, fields: adjFields }).event
    );
    expect(isActionFailure(adj2)).toBe(true);
    if (isActionFailure(adj2)) {
      expect(adj2.status).toBe(409);
    }

    // 2. releaseVault retry with same operationId -> second attempt returns 409 and does not double-release
    const releaseFields = {
      kidId,
      amount: '2.00',
      note: 'Trip',
      operationId: 'op-rel-1'
    };
    const rel1 = await actions.releaseVault(
      makeActionEvent({ service, session: setup.session, fields: releaseFields }).event
    );
    expect(isActionFailure(rel1)).toBe(false);
    const rel2 = await actions.releaseVault(
      makeActionEvent({ service, session: setup.session, fields: releaseFields }).event
    );
    expect(isActionFailure(rel2)).toBe(true);
    if (isActionFailure(rel2)) {
      expect(rel2.status).toBe(409);
    }

    // 3. payoutVault retry with same operationId -> second attempt returns 409 and does not double-payout
    const payoutVaultFields = {
      kidId,
      amount: '1.50',
      note: 'Cash',
      operationId: 'op-vp-1'
    };
    const vp1 = await actions.payoutVault(
      makeActionEvent({ service, session: setup.session, fields: payoutVaultFields }).event
    );
    expect(isActionFailure(vp1)).toBe(false);
    const vp2 = await actions.payoutVault(
      makeActionEvent({ service, session: setup.session, fields: payoutVaultFields }).event
    );
    expect(isActionFailure(vp2)).toBe(true);
    if (isActionFailure(vp2)) {
      expect(vp2.status).toBe(409);
    }

    // Check balances: spendable = 1000 + 250 + 200 = 1450; vault = 600 - 200 - 150 = 250
    let settings = await service.getFamilySettings(setup.session);
    expect(settings.activeMembers.find((m) => m.id === kidId)).toMatchObject({
      spendableCents: 1450,
      vaultCents: 250
    });

    // Create two Goals and fund Goal 1 with $8.00
    const link = await service.createDeviceLinkCode(setup.session, { lockedKidId: kidId });
    const kidDevice = await service.redeemDeviceLinkCode(link.code);
    const g1 = await service.createKidGoal(kidDevice.session, { name: 'Bike', targetCents: 1000 });
    const g2 = await service.createKidGoal(kidDevice.session, { name: 'Books', targetCents: 1000 });
    await service.depositToKidGoal(kidDevice.session, {
      goalId: g1.id,
      amountCents: 800,
      depositId: 'dep-idemp-g1'
    });

    // 4. moveGoalToGoal retry with same operationId -> 409 and no double move
    const moveGoalFields = {
      sourceGoalId: g1.id,
      targetGoalId: g2.id,
      amount: '2.00',
      operationId: 'op-mg-1'
    };
    expect(
      isActionFailure(
        await actions.moveGoalToGoal(
          makeActionEvent({ service, session: setup.session, fields: moveGoalFields }).event
        )
      )
    ).toBe(false);
    const mg2 = await actions.moveGoalToGoal(
      makeActionEvent({ service, session: setup.session, fields: moveGoalFields }).event
    );
    expect(isActionFailure(mg2)).toBe(true);
    if (isActionFailure(mg2)) {
      expect(mg2.status).toBe(409);
    }

    // 5. moveGoalToVault retry with same operationId -> 409 and no double move
    const moveVaultFields = {
      goalId: g1.id,
      amount: '1.50',
      operationId: 'op-mv-1'
    };
    expect(
      isActionFailure(
        await actions.moveGoalToVault(
          makeActionEvent({ service, session: setup.session, fields: moveVaultFields }).event
        )
      )
    ).toBe(false);
    const mv2 = await actions.moveGoalToVault(
      makeActionEvent({ service, session: setup.session, fields: moveVaultFields }).event
    );
    expect(isActionFailure(mv2)).toBe(true);
    if (isActionFailure(mv2)) {
      expect(mv2.status).toBe(409);
    }

    // 6. payoutGoal retry with same operationId -> 409
    const payoutGoalFields = {
      goalId: g2.id,
      archiveAfter: 'false',
      operationId: 'op-pg-1'
    };
    expect(
      isActionFailure(
        await actions.payoutGoal(
          makeActionEvent({ service, session: setup.session, fields: payoutGoalFields }).event
        )
      )
    ).toBe(false);
    const pg2 = await actions.payoutGoal(
      makeActionEvent({ service, session: setup.session, fields: payoutGoalFields }).event
    );
    expect(isActionFailure(pg2)).toBe(true);
    if (isActionFailure(pg2)) {
      expect(pg2.status).toBe(409);
    }

    settings = await service.getFamilySettings(setup.session);
    expect(settings.activeMembers.find((m) => m.id === kidId)).toMatchObject({
      spendableCents: 650, // 1450 - 800
      vaultCents: 400 // 250 + 150
    });
    expect(settings.activeGoals.find((g) => g.id === g1.id)?.balanceCents).toBe(450); // 800 - 200 - 150
    expect(settings.activeGoals.find((g) => g.id === g2.id)?.balanceCents).toBe(0);
    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });
});
