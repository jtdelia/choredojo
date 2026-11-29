import { redirect } from '@sveltejs/kit';
import { defaultDestinationForSession } from '$lib/server/auth';
import { getFamilyService } from '$lib/server/family-service';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals }) => {
  const session = locals.session ?? null;
  if (!session) {
    redirect(303, '/login');
  }

  const familyService = locals.familyService ?? getFamilyService();
  const familyStatus = locals.familyStatus ?? (await familyService.getFamilyStatus());

  if (familyStatus.setupNeeded) {
    redirect(303, defaultDestinationForSession(session, true));
  }

  if (!session.canAccessParent) {
    redirect(303, defaultDestinationForSession(session, false));
  }

  return {};
};
