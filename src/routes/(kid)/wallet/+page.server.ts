import { error as httpError, fail, redirect } from '@sveltejs/kit';
import { parseCashoutDollarAmountToCents } from '$lib/components/kid/wallet-helpers';
import {
  FamilyServiceError,
  getFamilyService,
  type KidWalletView
} from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus, safeErrorCode } from '$lib/server/http-errors';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({
  locals
}): Promise<{ wallet: KidWalletView | null }> => {
  const session = locals.session ?? null;
  if (!session) {
    return redirect(303, '/login');
  }

  if (session.kind === 'kid' && session.activeMemberId === null) {
    return { wallet: null };
  }

  const familyService = locals.familyService ?? getFamilyService();
  try {
    const wallet = await familyService.getKidWallet(session);
    return { wallet };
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

export const actions: Actions = {
  requestCashout: async ({ request, locals }) => {
    const formData = await request.formData();
    const rawAmount = formData.get('amount');
    const parsed = parseCashoutDollarAmountToCents(typeof rawAmount === 'string' ? rawAmount : '');
    if (!parsed.ok) {
      return fail(400, {
        action: 'requestCashout' as const,
        success: false as const,
        error: parsed.error
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const cashout = await familyService.requestCashout(locals.session, parsed.cents);
      return {
        action: 'requestCashout' as const,
        success: true as const,
        cashoutId: cashout.id
      };
    } catch (err) {
      if (err instanceof FamilyServiceError) {
        return fail(familyServiceErrorToHttpStatus(err.code, err.authCode), {
          action: 'requestCashout' as const,
          success: false as const,
          error: err.message,
          code: err.code
        });
      }
      console.error('Wallet requestCashout form action failed', { code: safeErrorCode(err) });
      return fail(500, {
        action: 'requestCashout' as const,
        success: false as const,
        error: 'Unable to request cash-out right now.'
      });
    }
  }
};
