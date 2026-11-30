import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

export const POST: RequestHandler = async ({ locals }) => {
  if (!locals.session) {
    return json({ error: 'Authentication required.' }, { status: 401, headers: NO_STORE_HEADERS });
  }

  if (locals.session.kind !== 'board') {
    return json(
      { error: 'Only family board sessions can refresh board activity.', code: 'forbidden' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  // hooks.server.ts resolved this non-/api/rev request with { touch: true },
  // refreshing parentUnlockedAt if the board parent was still within the idle window.
  return json(
    {
      ok: true,
      parentUnlocked: locals.session.canAccessParent,
      activeMemberId: locals.session.activeMemberId
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
};
