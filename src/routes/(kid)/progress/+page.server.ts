import { error as httpError, redirect } from '@sveltejs/kit';
import {
  FamilyServiceError,
  getFamilyService,
  type KidProgressView
} from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus } from '$lib/server/http-errors';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({
  locals
}): Promise<{ progress: KidProgressView | null }> => {
  const session = locals.session ?? null;
  if (!session) {
    return redirect(303, '/login');
  }

  if (session.kind === 'kid' && session.activeMemberId === null) {
    return { progress: null };
  }

  const familyService = locals.familyService ?? getFamilyService();
  try {
    const progress = await familyService.getKidProgressView(session);
    return { progress };
  } catch (err) {
    if (err instanceof FamilyServiceError) {
      if (err.code === 'unauthenticated' || err.code === 'auth_failed') {
        return redirect(303, '/login');
      }
      if (err.code === 'setup_required') {
        return redirect(303, '/setup');
      }
      return httpError(familyServiceErrorToHttpStatus(err.code, err.authCode), err.message);
    }
    throw err;
  }
};
