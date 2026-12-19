import { redirect } from '@sveltejs/kit';
import { defaultDestinationForSession } from '$lib/server/auth';
import { FamilyServiceError, getFamilyService } from '$lib/server/family-service';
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

  try {
    const pending = await familyService.getPendingApprovalsCount(session);
    return {
      pendingApprovalsCount: pending.total
    };
  } catch (err) {
    if (err instanceof FamilyServiceError) {
      if (err.code === 'unauthenticated' || err.code === 'auth_failed') {
        redirect(303, '/login');
      }
      if (err.code === 'setup_required') {
        redirect(303, '/setup');
      }
      if (err.code === 'forbidden') {
        redirect(303, defaultDestinationForSession(session, false));
      }
    }
    throw err;
  }
};
