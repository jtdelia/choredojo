import { json } from '@sveltejs/kit';
import {
  createGoogleOidcVerifier,
  extractBearerToken,
  OidcAuthError,
  resolveExpectedTickAudiences,
  schedulerOidcErrorToHttpStatus,
  type SchedulerOidcVerifier
} from '$lib/server/auth';
import { getFamilyService } from '$lib/server/family-service';
import { safeErrorCode } from '$lib/server/http-errors';
import type { RequestHandler } from './$types';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store'
} as const;

let cachedDefaultEmail: string | undefined;
let cachedDefaultVerifier: SchedulerOidcVerifier | null = null;

function getDefaultSchedulerOidcVerifier(): SchedulerOidcVerifier {
  const configuredEmail = process.env.SCHEDULER_SERVICE_ACCOUNT_EMAIL ?? '';
  if (cachedDefaultVerifier && cachedDefaultEmail === configuredEmail) {
    return cachedDefaultVerifier;
  }
  cachedDefaultEmail = configuredEmail;
  cachedDefaultVerifier = createGoogleOidcVerifier({ expectedEmail: configuredEmail });
  return cachedDefaultVerifier;
}

export const POST: RequestHandler = async ({ request, url, locals }) => {
  const token = extractBearerToken(request.headers.get('authorization'));
  if (!token) {
    return json(
      { ok: false, error: 'Missing OIDC bearer token.', code: 'missing_token' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const verifier = locals.schedulerOidcVerifier ?? getDefaultSchedulerOidcVerifier();
  const expectedAudiences = resolveExpectedTickAudiences({
    url,
    headers: request.headers,
    configuredAudience: process.env.TICK_AUDIENCE
  });

  try {
    await verifier.verify(token, expectedAudiences);
  } catch (error) {
    if (error instanceof OidcAuthError) {
      return json(
        { ok: false, error: error.message, code: error.code },
        { status: schedulerOidcErrorToHttpStatus(error.code), headers: NO_STORE_HEADERS }
      );
    }

    console.error('Internal tick OIDC verification error', {
      code: safeErrorCode(error)
    });
    return json(
      { ok: false, error: 'Unable to verify scheduler identity.', code: 'invalid_token' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const familyService = locals.familyService ?? getFamilyService();
  try {
    const result = await familyService.rolloverToNow();
    return json(
      {
        ok: true,
        ran: result.ran,
        today: result.today,
        timezone: result.timezone,
        processedDays: result.processedDays,
        totalDayRecordsWritten: result.totalDayRecordsWritten,
        totalPenaltiesChargedCount: result.totalPenaltiesChargedCount,
        totalPenaltiesChargedCents: result.totalPenaltiesChargedCents,
        totalAllowancesPaidCount: result.totalAllowancesPaidCount,
        totalAllowancesPaidCents: result.totalAllowancesPaidCents,
        reconciliationOk: result.reconciliation?.ok ?? true,
        discrepancyCount: result.reconciliation?.discrepancies.length ?? 0
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error('Internal tick rollover failed', {
      code: safeErrorCode(error)
    });
    return json(
      { ok: false, error: 'Rollover tick failed.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
};
