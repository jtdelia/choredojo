import { json } from '@sveltejs/kit';
import { getFamilyService } from '$lib/server/family-service';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

export const GET: RequestHandler = async ({ locals }) => {
  if (!locals.session) {
    return json({ error: 'Authentication required.' }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const familyService = locals.familyService ?? getFamilyService();
  const revision = await familyService.getRevision();

  return json(revision, { status: 200, headers: NO_STORE_HEADERS });
};
