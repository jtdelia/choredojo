import { json } from '@sveltejs/kit';
import {
  FamilyServiceError,
  getFamilyService,
  type FamilyServiceErrorCode
} from '$lib/server/family-service';
import type { RequestHandler } from './$types';

const EXPORT_FILENAME = 'choredojo-family-export.json';

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

function statusForServiceError(code: FamilyServiceErrorCode): number {
  switch (code) {
    case 'unauthenticated':
    case 'auth_failed':
      return 401;
    case 'forbidden':
    case 'setup_required':
      return 403;
    case 'not_found':
      return 404;
    case 'conflict':
    case 'setup_already_completed':
      return 409;
    case 'pin_locked':
      return 423;
    case 'rate_limited':
      return 429;
    case 'validation_error':
    case 'invalid_pin':
    case 'pin_required':
    case 'device_link_invalid':
      return 400;
    default:
      return assertNever(code);
  }
}

export const GET: RequestHandler = async ({ locals }) => {
  const familyService = locals.familyService ?? getFamilyService();

  try {
    const exported = await familyService.exportFamilyData(locals.session);
    return new Response(JSON.stringify(exported, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${EXPORT_FILENAME}"`,
        'Cache-Control': 'no-store'
      }
    });
  } catch (error) {
    if (error instanceof FamilyServiceError) {
      return json(
        { error: error.message, code: error.code },
        {
          status: statusForServiceError(error.code),
          headers: { 'Cache-Control': 'no-store' }
        }
      );
    }

    console.error(
      'Family export failed:',
      error instanceof Error ? error.message : 'Unknown error'
    );
    return json(
      { error: 'Unable to export family data right now.' },
      {
        status: 500,
        headers: { 'Cache-Control': 'no-store' }
      }
    );
  }
};
