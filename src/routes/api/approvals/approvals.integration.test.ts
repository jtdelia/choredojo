import { isActionFailure, isHttpError, isRedirect } from '@sveltejs/kit';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleIdTokenVerifier } from '$lib/server/auth';
import {
  createFamilyService,
  type FamilyService,
  type ParentSessionContext,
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
import { load as parentLayoutLoad } from '../../(parent)/+layout.server';
import {
  actions as approvePageActions,
  load as approvePageLoad
} from '../../(parent)/manage/approve/+page.server';
import { POST as approvalsPost } from './+server';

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

async function seedFamilyWithKids(): Promise<{
  service: FamilyService;
  parentId: string;
  kid1Id: string;
  kid2Id: string;
  parentSession: ParentSessionContext;
  kid1Session: SessionContext;
  kid2Session: SessionContext;
}> {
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
    kids: [
      { name: 'Riley', color: 'ocean', avatar: 'R', pin: '2468' },
      { name: 'Sam', color: 'forest', avatar: 'S', pin: '1357' }
    ]
  });

  const kid1Link = await service.createDeviceLinkCode(setup.session, {
    lockedKidId: setup.kids[0].id
  });
  const kid1Device = await service.redeemDeviceLinkCode(kid1Link.code);

  const kid2Link = await service.createDeviceLinkCode(setup.session, {
    lockedKidId: setup.kids[1].id
  });
  const kid2Device = await service.redeemDeviceLinkCode(kid2Link.code);

  return {
    service,
    parentId: setup.parent.id,
    kid1Id: setup.kids[0].id,
    kid2Id: setup.kids[1].id,
    parentSession: setup.session,
    kid1Session: kid1Device.session,
    kid2Session: kid2Device.session
  };
}

function callApprovalsApi(params: {
  service: FamilyService;
  session: SessionContext | null;
  body: unknown;
}) {
  return approvalsPost({
    request: new Request('https://choredojo.run.app/api/approvals', {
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
  } as unknown as Parameters<typeof approvalsPost>[0]);
}

function makeFormActionEvent(params: {
  service: FamilyService;
  session: SessionContext | null;
  fields: Record<string, string>;
}) {
  const formData = new FormData();
  for (const [key, value] of Object.entries(params.fields)) {
    formData.set(key, value);
  }
  const url = 'https://choredojo.run.app/manage/approve';
  return {
    request: new Request(url, {
      method: 'POST',
      body: formData
    }),
    url: new URL(url),
    locals: {
      familyService: params.service,
      session: params.session
    }
  } as unknown as Parameters<typeof approvePageActions.approveCompletion>[0];
}

describe('Approvals API (/api/approvals) and /manage/approve server (integration)', () => {
  beforeEach(async () => {
    await clearEmulators();
  });

  afterAll(async () => {
    await Promise.all([disposeTestAdminApp(), disposeRuntimeAdminApp()]);
  });

  it('rejects unauthenticated (401), kid sessions (403), and invalid payloads (400)', async () => {
    const { service, parentSession, kid1Session, kid1Id } = await seedFamilyWithKids();

    const chore = await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 50,
      mode: 'each',
      kidIds: [kid1Id],
      repeat: 'daily'
    });
    const completion = await service.checkChore(kid1Session, chore.id);

    const unauthRes = await callApprovalsApi({
      service,
      session: null,
      body: { action: 'approveCompletion', completionId: completion.id }
    });
    expect(unauthRes.status).toBe(401);

    const kidRes = await callApprovalsApi({
      service,
      session: kid1Session,
      body: { action: 'approveCompletion', completionId: completion.id }
    });
    expect(kidRes.status).toBe(403);
    expect(await kidRes.json()).toMatchObject({ code: 'forbidden' });

    const parentViewingKidRes = await callApprovalsApi({
      service,
      session: {
        ...parentSession,
        activeMemberId: kid1Id,
        activeMemberRole: 'kid',
        canAccessParent: false
      },
      body: { action: 'approveCompletion', completionId: completion.id }
    });
    expect(parentViewingKidRes.status).toBe(403);

    const badJsonRes = await callApprovalsApi({
      service,
      session: parentSession,
      body: '{bad json'
    });
    expect(badJsonRes.status).toBe(400);

    const unknownActionRes = await callApprovalsApi({
      service,
      session: parentSession,
      body: { action: 'deleteEverything' }
    });
    expect(unknownActionRes.status).toBe(400);
  });

  it('handles approveCompletion, sendBackCompletion (with reason), approveDidRequest (with editable amount), and rejectRequest', async () => {
    const { service, parentSession, kid1Session, kid1Id } = await seedFamilyWithKids();

    const choreA = await service.createChore(parentSession, {
      name: 'Brush teeth',
      icon: 'toothbrush',
      rewardCents: 75,
      mode: 'each',
      kidIds: [kid1Id],
      repeat: 'daily'
    });
    const choreB = await service.createChore(parentSession, {
      name: 'Tidy room',
      icon: 'broom',
      rewardCents: 100,
      mode: 'each',
      kidIds: [kid1Id],
      repeat: 'daily'
    });

    const compA = await service.checkChore(kid1Session, choreA.id);
    const compB = await service.checkChore(kid1Session, choreB.id);
    const didReq = await service.createRequest(kid1Session, {
      kind: 'did',
      name: 'Washed the car',
      icon: 'sparkles',
      amountCents: 300
    });
    const wantReq = await service.createRequest(kid1Session, {
      kind: 'want',
      name: 'Walk the dog',
      icon: 'pet',
      amountCents: 200
    });

    // Parent layout badge count starts at 4
    const initialLayout = await parentLayoutLoad({
      locals: { familyService: service, session: parentSession }
    } as Parameters<typeof parentLayoutLoad>[0]);
    expect(initialLayout).toEqual({ pendingApprovalsCount: 4 });

    // 1. Approve completion A ($0.75)
    const approveRes = await callApprovalsApi({
      service,
      session: parentSession,
      body: { action: 'approveCompletion', completionId: compA.id }
    });
    expect(approveRes.status).toBe(200);
    expect(await approveRes.json()).toMatchObject({
      ok: true,
      action: 'approveCompletion',
      completion: { id: compA.id, status: 'approved', rewardCents: 75 },
      member: { id: kid1Id, spendableCents: 75 }
    });

    // 2. Send back completion B with reason
    const sendBackRes = await callApprovalsApi({
      service,
      session: parentSession,
      body: {
        action: 'sendBackCompletion',
        completionId: compB.id,
        reason: 'Please put shoes away too'
      }
    });
    expect(sendBackRes.status).toBe(200);
    expect(await sendBackRes.json()).toMatchObject({
      ok: true,
      action: 'sendBackCompletion',
      completion: {
        id: compB.id,
        status: 'sent_back',
        reason: 'Please put shoes away too'
      }
    });

    // 3. Approve "Already did it" request with edited amount ($4.25 instead of $3.00)
    const badAmountRes = await callApprovalsApi({
      service,
      session: parentSession,
      body: {
        action: 'approveDidRequest',
        requestId: didReq.id,
        amountCents: 0
      }
    });
    expect(badAmountRes.status).toBe(400);

    const approveDidRes = await callApprovalsApi({
      service,
      session: parentSession,
      body: {
        action: 'approveDidRequest',
        requestId: didReq.id,
        amountCents: 425
      }
    });
    expect(approveDidRes.status).toBe(200);
    expect(await approveDidRes.json()).toMatchObject({
      ok: true,
      action: 'approveDidRequest',
      request: {
        id: didReq.id,
        status: 'approved',
        approvedAmountCents: 425
      },
      member: { id: kid1Id, spendableCents: 500 }
    });

    // 4. Reject "Want to do it" request
    const rejectRes = await callApprovalsApi({
      service,
      session: parentSession,
      body: { action: 'rejectRequest', requestId: wantReq.id }
    });
    expect(rejectRes.status).toBe(200);
    expect(await rejectRes.json()).toMatchObject({
      ok: true,
      action: 'rejectRequest',
      request: { id: wantReq.id, status: 'rejected' }
    });

    // Parent layout badge count drops to 0 and ledger reconciles cleanly
    const finalLayout = await parentLayoutLoad({
      locals: { familyService: service, session: parentSession }
    } as Parameters<typeof parentLayoutLoad>[0]);
    expect(finalLayout).toEqual({ pendingApprovalsCount: 0 });

    const reconciliation = await service.reconcileFamilyLedgers();
    expect(reconciliation.ok).toBe(true);
  });

  it('scopes approveAllCompletions strictly to completions matching kidFilter and leaves requests untouched', async () => {
    const { service, parentSession, kid1Session, kid2Session, kid1Id, kid2Id } =
      await seedFamilyWithKids();

    const chore1 = await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 50,
      mode: 'each',
      kidIds: [kid1Id, kid2Id],
      repeat: 'daily'
    });
    const chore2 = await service.createChore(parentSession, {
      name: 'Feed pet',
      icon: 'pet',
      rewardCents: 100,
      mode: 'each',
      kidIds: [kid1Id],
      repeat: 'daily'
    });

    const rileyComp1 = await service.checkChore(kid1Session, chore1.id);
    const rileyComp2 = await service.checkChore(kid1Session, chore2.id);
    const samComp1 = await service.checkChore(kid2Session, chore1.id);
    const rileyDidReq = await service.createRequest(kid1Session, {
      kind: 'did',
      name: 'Swept patio',
      icon: 'broom',
      amountCents: 250
    });

    // Approve all for Riley only
    const res = await callApprovalsApi({
      service,
      session: parentSession,
      body: { action: 'approveAllCompletions', kidFilter: kid1Id }
    });
    expect(res.status).toBe(200);
    const payload = (await res.json()) as {
      ok: boolean;
      action: string;
      approvedCount: number;
      totalCents: number;
      completionIds: string[];
    };
    expect(payload.ok).toBe(true);
    expect(payload.approvedCount).toBe(2);
    expect(payload.totalCents).toBe(150);
    expect(payload.completionIds.sort()).toEqual([rileyComp1.id, rileyComp2.id].sort());

    // Sam's completion and Riley's request must still be pending!
    const remaining = await service.getApprovalsQueueView(parentSession);
    expect(remaining.completions.map((item) => item.id)).toEqual([samComp1.id]);
    expect(remaining.requests.map((item) => item.id)).toEqual([rileyDidReq.id]);
    expect(remaining.totalPendingCount).toBe(2);

    const reconciliation = await service.reconcileFamilyLedgers();
    expect(reconciliation.ok).toBe(true);
  });

  it('loads /manage/approve with ?kid filter and supports progressive-enhancement form actions', async () => {
    const { service, parentSession, kid1Session, kid2Session, kid1Id, kid2Id } =
      await seedFamilyWithKids();

    const chore = await service.createChore(parentSession, {
      name: 'Set table',
      icon: 'table',
      rewardCents: 60,
      mode: 'each',
      kidIds: [kid1Id, kid2Id],
      repeat: 'daily'
    });

    const rileyComp = await service.checkChore(kid1Session, chore.id);
    await service.checkChore(kid2Session, chore.id);
    const rileyDidReq = await service.createRequest(kid1Session, {
      kind: 'did',
      name: 'Folded towels',
      icon: 'laundry',
      amountCents: 150
    });

    // Filtered load for Riley
    const rileyView = await approvePageLoad({
      url: new URL(`https://choredojo.run.app/manage/approve?kid=${kid1Id}`),
      locals: { familyService: service, session: parentSession }
    } as Parameters<typeof approvePageLoad>[0]);

    if (!rileyView) {
      throw new Error('Expected /manage/approve load data');
    }
    expect(rileyView.kidFilter).toBe(kid1Id);
    expect(rileyView.completions).toHaveLength(1);
    expect(rileyView.completions[0].id).toBe(rileyComp.id);
    expect(rileyView.requests).toHaveLength(1);
    expect(rileyView.totalPendingCount).toBe(3);

    // Unauthenticated load redirects to /login
    let unauthThrown: unknown = null;
    try {
      await approvePageLoad({
        url: new URL('https://choredojo.run.app/manage/approve'),
        locals: { familyService: service, session: null }
      } as Parameters<typeof approvePageLoad>[0]);
    } catch (err) {
      unauthThrown = err;
    }
    expect(isRedirect(unauthThrown)).toBe(true);
    if (isRedirect(unauthThrown)) {
      expect(unauthThrown.location).toBe('/login');
    }

    // Kid session receives 403
    let kidThrown: unknown = null;
    try {
      await approvePageLoad({
        url: new URL('https://choredojo.run.app/manage/approve'),
        locals: { familyService: service, session: kid1Session }
      } as Parameters<typeof approvePageLoad>[0]);
    } catch (err) {
      kidThrown = err;
    }
    expect(isHttpError(kidThrown, 403)).toBe(true);

    // Progressive-enhancement approveDidRequest action with edited dollar amount
    const badDollarRes = await approvePageActions.approveDidRequest(
      makeFormActionEvent({
        service,
        session: parentSession,
        fields: { requestId: rileyDidReq.id, amount: '0.00' }
      })
    );
    expect(isActionFailure(badDollarRes)).toBe(true);
    if (isActionFailure(badDollarRes)) {
      expect(badDollarRes.status).toBe(400);
    }

    const approveDidActionRes = await approvePageActions.approveDidRequest(
      makeFormActionEvent({
        service,
        session: parentSession,
        fields: { requestId: rileyDidReq.id, amount: '2.75' }
      })
    );
    expect(isActionFailure(approveDidActionRes)).toBe(false);
    expect(approveDidActionRes).toMatchObject({
      action: 'approveDidRequest',
      success: true
    });

    // Progressive-enhancement approveCompletion blocked for kid session with 403
    const kidActionRes = await approvePageActions.approveCompletion(
      makeFormActionEvent({
        service,
        session: kid1Session,
        fields: { completionId: rileyComp.id }
      })
    );
    expect(isActionFailure(kidActionRes)).toBe(true);
    if (isActionFailure(kidActionRes)) {
      expect(kidActionRes.status).toBe(403);
    }

    // Progressive-enhancement approveAllCompletions for all kids
    const approveAllRes = await approvePageActions.approveAllCompletions(
      makeFormActionEvent({
        service,
        session: parentSession,
        fields: { kidFilter: 'all' }
      })
    );
    expect(isActionFailure(approveAllRes)).toBe(false);
    expect(approveAllRes).toMatchObject({
      action: 'approveAllCompletions',
      success: true,
      approvedCount: 2
    });

    const afterAll = await service.getPendingApprovalsCount(parentSession);
    expect(afterAll.total).toBe(0);

    const reconciliation = await service.reconcileFamilyLedgers();
    expect(reconciliation.ok).toBe(true);
  });

  it('enforces family board parent unlock and supports sendBackCompletion and rejectRequest form actions', async () => {
    const { service, parentId, parentSession, kid1Session, kid1Id } = await seedFamilyWithKids();

    const chore = await service.createChore(parentSession, {
      name: 'Water plants',
      icon: 'plant',
      rewardCents: 40,
      mode: 'each',
      kidIds: [kid1Id],
      repeat: 'daily'
    });
    const comp = await service.checkChore(kid1Session, chore.id);
    const didReq = await service.createRequest(kid1Session, {
      kind: 'did',
      name: 'Cleaned garage',
      icon: 'broom',
      amountCents: 200
    });
    const wantReq = await service.createRequest(kid1Session, {
      kind: 'want',
      name: 'Mow lawn',
      icon: 'plant',
      amountCents: 500
    });

    // Mark a second session as a family board; locked board -> 403, unlocked board -> 200
    const idToken2 = await issueEmulatorGoogleIdToken('mom@example.com', 'Alex');
    const secondSignIn = await service.signInWithGoogle(idToken2);
    const board = await service.markDeviceAsFamilyBoard(secondSignIn.session);

    const lockedBoardRes = await callApprovalsApi({
      service,
      session: board.session,
      body: { action: 'approveDidRequest', requestId: didReq.id }
    });
    expect(lockedBoardRes.status).toBe(403);

    const unlockedBoardSession = await service.switchProfile(board.session, parentId, '1234');
    const unlockedBoardRes = await callApprovalsApi({
      service,
      session: unlockedBoardSession,
      body: { action: 'approveDidRequest', requestId: didReq.id }
    });
    expect(unlockedBoardRes.status).toBe(200);
    expect(await unlockedBoardRes.json()).toMatchObject({
      ok: true,
      action: 'approveDidRequest',
      request: { id: didReq.id, status: 'approved', approvedAmountCents: 200 },
      member: { id: kid1Id, spendableCents: 200 }
    });

    // Progressive-enhancement sendBackCompletion and rejectRequest form actions
    const sendBackActionRes = await approvePageActions.sendBackCompletion(
      makeFormActionEvent({
        service,
        session: unlockedBoardSession,
        fields: { completionId: comp.id, reason: 'Check the fern too' }
      })
    );
    expect(isActionFailure(sendBackActionRes)).toBe(false);
    expect(sendBackActionRes).toMatchObject({
      action: 'sendBackCompletion',
      success: true,
      completionId: comp.id
    });

    const rejectActionRes = await approvePageActions.rejectRequest(
      makeFormActionEvent({
        service,
        session: unlockedBoardSession,
        fields: { requestId: wantReq.id }
      })
    );
    expect(isActionFailure(rejectActionRes)).toBe(false);
    expect(rejectActionRes).toMatchObject({
      action: 'rejectRequest',
      success: true,
      requestId: wantReq.id
    });

    const pendingAfter = await service.getPendingApprovalsCount(unlockedBoardSession);
    expect(pendingAfter.total).toBe(0);

    const reconciliation = await service.reconcileFamilyLedgers();
    expect(reconciliation.ok).toBe(true);
  });

  it('rejects stale completion approvals/send-backs with 409, approves only captured targets skipping stale/deleted items, and supports convertWantRequestToChore via /api/approvals', async () => {
    const { service, parentSession, kid1Session, kid2Session, kid1Id, kid2Id } =
      await seedFamilyWithKids();

    const raceChore = await service.createChore(parentSession, {
      name: 'Empty dishwasher',
      icon: 'dishes',
      rewardCents: 100,
      mode: 'race',
      kidIds: [kid1Id, kid2Id],
      repeat: 'daily'
    });
    const choreA = await service.createChore(parentSession, {
      name: 'Make bed',
      icon: 'bed',
      rewardCents: 50,
      mode: 'each',
      kidIds: [kid1Id],
      repeat: 'daily'
    });
    const choreB = await service.createChore(parentSession, {
      name: 'Feed pet',
      icon: 'pet',
      rewardCents: 75,
      mode: 'each',
      kidIds: [kid1Id],
      repeat: 'daily'
    });

    // Riley submits race chore, then undoes, then Sam claims it
    const rileyRace = await service.checkChore(kid1Session, raceChore.id);
    await service.undoCompletion(kid1Session, rileyRace.id);
    const samRace = await service.checkChore(kid2Session, raceChore.id);

    // Delayed API approveCompletion & sendBackCompletion with Riley's snapshot return 409
    const staleApproveRes = await callApprovalsApi({
      service,
      session: parentSession,
      body: {
        action: 'approveCompletion',
        completionId: rileyRace.id,
        expectedSubmittedAt: rileyRace.submittedAt,
        expectedKidId: kid1Id
      }
    });
    expect(staleApproveRes.status).toBe(409);
    expect(await staleApproveRes.json()).toMatchObject({ code: 'conflict' });

    const staleSendBackForm = await approvePageActions.sendBackCompletion(
      makeFormActionEvent({
        service,
        session: parentSession,
        fields: {
          completionId: rileyRace.id,
          expectedSubmittedAt: rileyRace.submittedAt,
          expectedKidId: kid1Id,
          reason: 'Try again'
        }
      })
    );
    expect(isActionFailure(staleSendBackForm)).toBe(true);
    if (isActionFailure(staleSendBackForm)) {
      expect(staleSendBackForm.status).toBe(409);
    }

    // approveAllCompletions with explicit targets skips stale/deleted targets and ignores uncaptured new completions
    const compA = await service.checkChore(kid1Session, choreA.id);
    const compB = await service.checkChore(kid1Session, choreB.id);
    await service.undoCompletion(kid1Session, compB.id);

    const approveAllRes = await callApprovalsApi({
      service,
      session: parentSession,
      body: {
        action: 'approveAllCompletions',
        targets: [
          {
            completionId: compB.id,
            expectedSubmittedAt: compB.submittedAt,
            expectedKidId: compB.kidId
          },
          {
            completionId: rileyRace.id,
            expectedSubmittedAt: rileyRace.submittedAt,
            expectedKidId: rileyRace.kidId
          },
          {
            completionId: compA.id,
            expectedSubmittedAt: compA.submittedAt,
            expectedKidId: compA.kidId
          }
        ]
      }
    });
    expect(approveAllRes.status).toBe(200);
    expect(await approveAllRes.json()).toMatchObject({
      ok: true,
      action: 'approveAllCompletions',
      approvedCount: 1,
      totalCents: 50,
      completionIds: [compA.id]
    });

    // Sam's race completion is still pending
    const queue = await service.getApprovalsQueueView(parentSession);
    expect(queue.completions.map((c) => c.id)).toEqual([samRace.id]);

    // convertWantRequestToChore via POST /api/approvals
    const wantReq = await service.createRequest(kid1Session, {
      kind: 'want',
      name: 'Mow the lawn',
      icon: 'plant',
      amountCents: 500
    });

    const kidConvertRes = await callApprovalsApi({
      service,
      session: kid1Session,
      body: {
        action: 'convertWantRequestToChore',
        requestId: wantReq.id,
        chore: {
          name: 'Mow the lawn',
          icon: 'plant',
          rewardCents: 500,
          mode: 'each',
          kidIds: [kid1Id],
          repeat: 'daily',
          days: []
        }
      }
    });
    expect(kidConvertRes.status).toBe(403);

    const convertRes = await callApprovalsApi({
      service,
      session: parentSession,
      body: {
        action: 'convertWantRequestToChore',
        requestId: wantReq.id,
        chore: {
          name: 'Mow the lawn',
          icon: 'plant',
          rewardCents: 500,
          mode: 'each',
          kidIds: [kid1Id],
          repeat: 'daily',
          days: []
        }
      }
    });
    expect(convertRes.status).toBe(200);
    expect(await convertRes.json()).toMatchObject({
      ok: true,
      action: 'convertWantRequestToChore',
      request: { id: wantReq.id, status: 'approved' },
      chore: { name: 'Mow the lawn', rewardCents: 500 }
    });

    // Second conversion of the same request returns 409 conflict
    const repeatConvertRes = await callApprovalsApi({
      service,
      session: parentSession,
      body: {
        action: 'convertWantRequestToChore',
        requestId: wantReq.id,
        chore: {
          name: 'Mow the lawn',
          icon: 'plant',
          rewardCents: 500,
          mode: 'each',
          kidIds: [kid1Id],
          repeat: 'daily',
          days: []
        }
      }
    });
    expect(repeatConvertRes.status).toBe(409);

    expect((await service.reconcileFamilyLedgers()).ok).toBe(true);
  });

  it('handles approveCashout and denyCashout via /api/approvals and /manage/approve actions, updating badge count and Ledger reconciliation', async () => {
    const { service, parentSession, kid1Session, kid2Session, kid1Id } = await seedFamilyWithKids();

    // Fund Riley ($5.00) and Sam ($3.00)
    const rReq = await service.createRequest(kid1Session, {
      kind: 'did',
      name: 'Yard work',
      icon: 'broom',
      amountCents: 500
    });
    await service.approveDidRequest(parentSession, rReq.id, 500);

    const sReq = await service.createRequest(kid2Session, {
      kind: 'did',
      name: 'Washed dishes',
      icon: 'dishes',
      amountCents: 300
    });
    await service.approveDidRequest(parentSession, sReq.id, 300);

    const rileyCashout = await service.requestCashout(kid1Session, 500);
    const samCashout = await service.requestCashout(kid2Session, 200);

    // Parent layout badge counts both pending cash-outs
    const layoutBefore = await parentLayoutLoad({
      locals: { familyService: service, session: parentSession }
    } as Parameters<typeof parentLayoutLoad>[0]);
    expect(layoutBefore).toEqual({ pendingApprovalsCount: 2 });

    // /manage/approve with ?kid filter shows only Riley's cash-out
    const filteredLoad = await approvePageLoad({
      url: new URL(`https://choredojo.run.app/manage/approve?kid=${kid1Id}`),
      locals: { familyService: service, session: parentSession }
    } as Parameters<typeof approvePageLoad>[0]);
    if (!filteredLoad) {
      throw new Error('Expected /manage/approve load data');
    }
    expect(filteredLoad.cashouts).toHaveLength(1);
    expect(filteredLoad.cashouts[0]).toMatchObject({
      id: rileyCashout.id,
      kidId: kid1Id,
      amountCents: 500,
      vaultShareCents: 100,
      kidCashCents: 400
    });
    expect(filteredLoad.totalPendingCount).toBe(2);

    // Kid cannot call approveCashout or denyCashout on /api/approvals
    const kidApproveRes = await callApprovalsApi({
      service,
      session: kid1Session,
      body: { action: 'approveCashout', cashoutId: rileyCashout.id }
    });
    expect(kidApproveRes.status).toBe(403);

    // Parent approves Riley's cash-out via /api/approvals
    const approveRes = await callApprovalsApi({
      service,
      session: parentSession,
      body: { action: 'approveCashout', cashoutId: rileyCashout.id }
    });
    expect(approveRes.status).toBe(200);
    expect(await approveRes.json()).toMatchObject({
      ok: true,
      action: 'approveCashout',
      kidCashCents: 400,
      cashout: { id: rileyCashout.id, status: 'approved', amountCents: 500, vaultShareCents: 100 },
      member: { id: kid1Id, spendableCents: 0, vaultCents: 100 }
    });

    // Duplicate approveCashout returns 409 conflict
    const duplicateApprove = await callApprovalsApi({
      service,
      session: parentSession,
      body: { action: 'approveCashout', cashoutId: rileyCashout.id }
    });
    expect(duplicateApprove.status).toBe(409);

    // Parent denies Sam's cash-out via /api/approvals -> releases held funds back into Available
    const denyRes = await callApprovalsApi({
      service,
      session: parentSession,
      body: { action: 'denyCashout', cashoutId: samCashout.id }
    });
    expect(denyRes.status).toBe(200);
    expect(await denyRes.json()).toMatchObject({
      ok: true,
      action: 'denyCashout',
      cashout: { id: samCashout.id, status: 'denied' }
    });

    const samWallet = await service.getKidWallet(kid2Session);
    expect(samWallet.summary).toMatchObject({
      balanceCents: 300,
      spendableCents: 300,
      pendingCashoutsCents: 0,
      availableCents: 300
    });

    // Progressive-enhancement form actions for approveCashout and denyCashout
    const samCashout2 = await service.requestCashout(kid2Session, 100);
    const approveActionRes = await approvePageActions.approveCashout(
      makeFormActionEvent({
        service,
        session: parentSession,
        fields: { cashoutId: samCashout2.id }
      })
    );
    expect(isActionFailure(approveActionRes)).toBe(false);
    expect(approveActionRes).toMatchObject({
      action: 'approveCashout',
      success: true,
      cashoutId: samCashout2.id
    });

    const samCashout3 = await service.requestCashout(kid2Session, 100);
    const denyActionRes = await approvePageActions.denyCashout(
      makeFormActionEvent({
        service,
        session: parentSession,
        fields: { cashoutId: samCashout3.id }
      })
    );
    expect(isActionFailure(denyActionRes)).toBe(false);
    expect(denyActionRes).toMatchObject({
      action: 'denyCashout',
      success: true,
      cashoutId: samCashout3.id
    });

    const layoutAfter = await parentLayoutLoad({
      locals: { familyService: service, session: parentSession }
    } as Parameters<typeof parentLayoutLoad>[0]);
    expect(layoutAfter).toEqual({ pendingApprovalsCount: 0 });

    const reconciliation = await service.reconcileFamilyLedgers();
    expect(reconciliation.ok).toBe(true);
    expect(reconciliation.discrepancies).toEqual([]);
  });
});
