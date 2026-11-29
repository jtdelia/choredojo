import { getFamilyService, type SessionContext } from '$lib/server/family-service';
import type { ClientFamilySummary, ClientProfile, ClientSession } from '$lib/types';
import type { LayoutServerLoad } from './$types';

function toClientSession(session: SessionContext): ClientSession {
  const result: ClientSession = {
    kind: session.kind,
    sessionId: session.sessionId,
    memberId: session.memberId,
    lockedKidId: session.lockedKidId,
    activeMemberId: session.activeMemberId,
    activeMemberRole: session.activeMemberRole,
    canAccessParent: session.canAccessParent
  };
  if (session.label !== undefined) {
    result.label = session.label;
  }
  return result;
}

export const load: LayoutServerLoad = async ({
  locals
}): Promise<{
  session: ClientSession | null;
  family: ClientFamilySummary | null;
  setupNeeded: boolean | null;
  profiles: ClientProfile[];
  activeProfile: ClientProfile | null;
}> => {
  const session = locals.session ?? null;
  if (!session) {
    return {
      session: null,
      family: null,
      setupNeeded: null,
      profiles: [],
      activeProfile: null
    };
  }

  const familyService = locals.familyService ?? getFamilyService();
  const familyStatus = locals.familyStatus ?? (await familyService.getFamilyStatus());

  if (familyStatus.setupNeeded) {
    return {
      session: toClientSession(session),
      family: null,
      setupNeeded: true,
      profiles: [],
      activeProfile: null
    };
  }

  const profiles = await familyService.listVisibleProfiles(session);
  const activeProfile = profiles.find((profile) => profile.isActive) ?? null;

  return {
    session: toClientSession(session),
    family: familyStatus.family,
    setupNeeded: false,
    profiles,
    activeProfile
  };
};
