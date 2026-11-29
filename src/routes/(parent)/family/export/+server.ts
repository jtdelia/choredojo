import { json } from '@sveltejs/kit';
import { FamilyServiceError, getFamilyService } from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus } from '$lib/server/http-errors';
import type { RequestHandler } from './$types';

const EXPORT_FILENAME = 'choredojo-family-export.json';

function safeErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code;
    if (typeof code === 'string' || typeof code === 'number') {
      return String(code);
    }
  }
  if (error instanceof Error && error.name) {
    return error.name;
  }
  return 'unknown';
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
          status: familyServiceErrorToHttpStatus(error.code, error.authCode),
          headers: { 'Cache-Control': 'no-store' }
        }
      );
    }

    console.error('Family export failed', { code: safeErrorCode(error) });
    return json(
      { error: 'Unable to export family data right now.' },
      {
        status: 500,
        headers: { 'Cache-Control': 'no-store' }
      }
    );
  }
};
