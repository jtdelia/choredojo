import { json } from '@sveltejs/kit';
import { getFamilyService } from '$lib/server/family-service';
import { probeFamilyStatus } from '$lib/server/health';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

export const GET: RequestHandler = async ({ locals }) => {
  const familyService = locals.familyService ?? getFamilyService();

  try {
    await probeFamilyStatus(familyService);

    return json(
      {
        ok: true
      },
      {
        status: 200,
        headers: NO_STORE_HEADERS
      }
    );
  } catch (error) {
    console.error('Health check failed:', error instanceof Error ? error.message : 'Unknown error');

    return json(
      {
        ok: false,
        error: 'Firestore unavailable'
      },
      {
        status: 503,
        headers: NO_STORE_HEADERS
      }
    );
  }
};
