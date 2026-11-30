import { redirect } from '@sveltejs/kit';
import { defaultDestinationForSession } from '$lib/server/auth';
import { getFamilyService } from '$lib/server/family-service';
import { probeFamilyStatus } from '$lib/server/health';
import type { PageServerLoad } from './$types';

export type HomeFamilyStatus =
  | {
      state: 'ready';
      setupNeeded: boolean;
    }
  | {
      state: 'unavailable';
    };

export const load: PageServerLoad = async ({
  locals
}): Promise<{ familyStatus: HomeFamilyStatus }> => {
  const familyService = locals.familyService ?? getFamilyService();

  if (locals.session) {
    const status = locals.familyStatus ?? (await familyService.getFamilyStatus());
    redirect(303, defaultDestinationForSession(locals.session, status.setupNeeded));
  }

  try {
    const status = locals.familyStatus ?? (await probeFamilyStatus(familyService));
    return {
      familyStatus: {
        state: 'ready',
        setupNeeded: status.setupNeeded
      }
    };
  } catch {
    return {
      familyStatus: {
        state: 'unavailable'
      }
    };
  }
};
