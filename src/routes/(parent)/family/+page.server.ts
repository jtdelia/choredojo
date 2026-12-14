import { error as httpError, fail, redirect } from '@sveltejs/kit';
import { defaultAvatarFromName, type AccentColorId } from '$lib/appearance';
import { formatUsdCents } from '$lib/components/ui';
import {
  formatAllowanceSummary,
  formatMoneyRulesSummary,
  getSupportedTimeZones,
  GOAL_TARGET_MAX_CENTS,
  MANUAL_ADJUSTMENT_MAX_CENTS,
  parseAllowanceDollarInput,
  parseBeltLadderFormData,
  parseMinCashoutDollarInput,
  parseOptionalKidAgeInput,
  parsePaydayInput,
  parsePositiveDollarInput,
  parseVaultPctInput
} from '$lib/components/family/family-helpers';
import {
  getClearSessionCookieOptions,
  getSessionCookieOptions,
  isSecureRequest,
  SESSION_COOKIE_NAME
} from '$lib/server/auth';
import {
  FamilyServiceError,
  getFamilyService,
  type UpdateMemberInput
} from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus, safeErrorCode } from '$lib/server/http-errors';
import type { Actions, PageServerLoad } from './$types';

type FamilyActionName =
  | 'addKid'
  | 'updateMember'
  | 'updateAllowance'
  | 'updateMoneyRules'
  | 'releaseVault'
  | 'payoutVault'
  | 'applyAdjustment'
  | 'updateGoalTarget'
  | 'moveGoalToGoal'
  | 'moveGoalToVault'
  | 'payoutGoal'
  | 'archiveGoal'
  | 'toggleCelebrations'
  | 'archiveKid'
  | 'deleteArchivedKid'
  | 'updateTimezone'
  | 'updateBeltLadder'
  | 'createLinkCode'
  | 'revokeDevice'
  | 'markFamilyBoard';

function readStringField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function readOptionalIdempotencyKey(formData: FormData, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const trimmed = readStringField(formData, key).trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return undefined;
}

function handleActionError(
  action: FamilyActionName,
  err: unknown,
  extra?: Record<string, unknown>
) {
  if (err instanceof FamilyServiceError) {
    return fail(familyServiceErrorToHttpStatus(err.code, err.authCode), {
      action,
      success: false as const,
      error: err.message,
      code: err.code,
      ...extra
    });
  }
  console.error('Family action failed', { action, code: safeErrorCode(err) });
  return fail(500, {
    action,
    success: false as const,
    error: 'Something went wrong. Please try again.',
    ...extra
  });
}

export const load: PageServerLoad = async ({ locals }) => {
  const familyService = locals.familyService ?? getFamilyService();

  try {
    const settings = await familyService.getFamilySettings(locals.session);
    return {
      ...settings,
      timezones: getSupportedTimeZones(settings.family.timezone)
    };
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
  addKid: async ({ request, locals }) => {
    const formData = await request.formData();
    const name = readStringField(formData, 'name').trim();
    const ageRaw = readStringField(formData, 'age');
    const color = readStringField(formData, 'color').trim();
    const avatar = readStringField(formData, 'avatar').trim();
    const pin = readStringField(formData, 'pin').trim();

    const parsedAge = parseOptionalKidAgeInput(ageRaw, false);
    if (!parsedAge.ok) {
      return fail(400, {
        action: 'addKid' as const,
        success: false as const,
        error: parsedAge.error
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const created = await familyService.addKid(locals.session, {
        name,
        age: typeof parsedAge.value === 'number' ? parsedAge.value : undefined,
        color: color as AccentColorId,
        avatar: avatar.length > 0 ? avatar : undefined,
        pin
      });
      return {
        action: 'addKid' as const,
        success: true as const,
        message: `Added ${created.name}.`,
        memberId: created.id
      };
    } catch (err) {
      return handleActionError('addKid', err);
    }
  },

  updateMember: async ({ request, locals }) => {
    const formData = await request.formData();
    const memberId = readStringField(formData, 'memberId').trim();
    const role = readStringField(formData, 'role').trim();
    const name = readStringField(formData, 'name').trim();
    const ageRaw = readStringField(formData, 'age');
    const color = readStringField(formData, 'color').trim();
    const avatarRaw = readStringField(formData, 'avatar').trim();
    const pin = readStringField(formData, 'pin').trim();

    const input: UpdateMemberInput = {
      name,
      color: color as AccentColorId,
      avatar: avatarRaw.length > 0 ? avatarRaw : defaultAvatarFromName(name)
    };

    if (role === 'kid') {
      const parsedAge = parseOptionalKidAgeInput(ageRaw, true);
      if (!parsedAge.ok) {
        return fail(400, {
          action: 'updateMember' as const,
          success: false as const,
          error: parsedAge.error,
          memberId
        });
      }
      input.age = parsedAge.value;
    }

    const pinWasReset = pin.length > 0;
    if (pinWasReset) {
      input.pin = pin;
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const updated = await familyService.updateMember(locals.session, memberId, input);
      return {
        action: 'updateMember' as const,
        success: true as const,
        message: pinWasReset
          ? `Updated ${updated.name} and reset their PIN.`
          : `Updated ${updated.name}.`,
        memberId: updated.id
      };
    } catch (err) {
      return handleActionError('updateMember', err, { memberId });
    }
  },

  toggleCelebrations: async ({ request, locals }) => {
    if (!locals.session) {
      return fail(401, {
        action: 'toggleCelebrations' as const,
        success: false as const,
        error: 'Authentication required.',
        code: 'unauthenticated' as const
      });
    }
    if (!locals.session.canAccessParent) {
      return fail(403, {
        action: 'toggleCelebrations' as const,
        success: false as const,
        error: 'Only a parent can perform this action.',
        code: 'forbidden' as const
      });
    }

    const formData = await request.formData();
    const memberId = readStringField(formData, 'memberId').trim();
    const enabledRaw = readStringField(formData, 'enabled').trim();

    if (enabledRaw !== 'true' && enabledRaw !== 'false') {
      return fail(400, {
        action: 'toggleCelebrations' as const,
        success: false as const,
        error: 'Celebrations setting must be true or false.',
        memberId
      });
    }

    const enabled = enabledRaw === 'true';
    const familyService = locals.familyService ?? getFamilyService();
    try {
      const updated = await familyService.setCelebrationsEnabled(locals.session, memberId, enabled);
      return {
        action: 'toggleCelebrations' as const,
        success: true as const,
        message: updated.celebrationsOn
          ? `Turned celebrations on for ${updated.name}.`
          : `Turned celebrations off for ${updated.name}.`,
        memberId: updated.id,
        celebrationsOn: updated.celebrationsOn
      };
    } catch (err) {
      return handleActionError('toggleCelebrations', err, { memberId });
    }
  },

  updateAllowance: async ({ request, locals }) => {
    if (!locals.session) {
      return fail(401, {
        action: 'updateAllowance' as const,
        success: false as const,
        error: 'Authentication required.',
        code: 'unauthenticated' as const
      });
    }
    if (!locals.session.canAccessParent) {
      return fail(403, {
        action: 'updateAllowance' as const,
        success: false as const,
        error: 'Only a parent can perform this action.',
        code: 'forbidden' as const
      });
    }

    const formData = await request.formData();
    const kidId = readStringField(formData, 'kidId').trim();
    const enabledRaw = readStringField(formData, 'enabled').trim();

    if (enabledRaw !== 'true' && enabledRaw !== 'false') {
      return fail(400, {
        action: 'updateAllowance' as const,
        success: false as const,
        error: 'Allowance setting must be on or off.',
        memberId: kidId
      });
    }

    const familyService = locals.familyService ?? getFamilyService();

    if (enabledRaw === 'false') {
      try {
        const updated = await familyService.updateKidAllowance(locals.session, kidId, {
          cents: 0
        });
        return {
          action: 'updateAllowance' as const,
          success: true as const,
          message: `Turned allowance off for ${updated.name}.`,
          memberId: updated.id,
          allowance: updated.allowance
        };
      } catch (err) {
        return handleActionError('updateAllowance', err, { memberId: kidId });
      }
    }

    const parsedAmount = parseAllowanceDollarInput(readStringField(formData, 'amount'));
    if (!parsedAmount.ok) {
      return fail(400, {
        action: 'updateAllowance' as const,
        success: false as const,
        error: parsedAmount.error,
        memberId: kidId
      });
    }

    const parsedPayday = parsePaydayInput(readStringField(formData, 'payday'));
    if (!parsedPayday.ok) {
      return fail(400, {
        action: 'updateAllowance' as const,
        success: false as const,
        error: parsedPayday.error,
        memberId: kidId
      });
    }

    try {
      const updated = await familyService.updateKidAllowance(locals.session, kidId, {
        cents: parsedAmount.cents,
        payday: parsedPayday.payday
      });
      return {
        action: 'updateAllowance' as const,
        success: true as const,
        message: `Updated ${updated.name}'s allowance to ${formatAllowanceSummary(updated.allowance)}.`,
        memberId: updated.id,
        allowance: updated.allowance
      };
    } catch (err) {
      return handleActionError('updateAllowance', err, { memberId: kidId });
    }
  },

  updateMoneyRules: async ({ request, locals }) => {
    if (!locals.session) {
      return fail(401, {
        action: 'updateMoneyRules' as const,
        success: false as const,
        error: 'Authentication required.',
        code: 'unauthenticated' as const
      });
    }
    if (!locals.session.canAccessParent) {
      return fail(403, {
        action: 'updateMoneyRules' as const,
        success: false as const,
        error: 'Only a parent can perform this action.',
        code: 'forbidden' as const
      });
    }

    const formData = await request.formData();
    const kidId = readStringField(formData, 'kidId').trim();
    const parsedVaultPct = parseVaultPctInput(readStringField(formData, 'vaultPct'));
    if (!parsedVaultPct.ok) {
      return fail(400, {
        action: 'updateMoneyRules' as const,
        success: false as const,
        error: parsedVaultPct.error,
        memberId: kidId
      });
    }

    const parsedMinCashout = parseMinCashoutDollarInput(readStringField(formData, 'minCashout'));
    if (!parsedMinCashout.ok) {
      return fail(400, {
        action: 'updateMoneyRules' as const,
        success: false as const,
        error: parsedMinCashout.error,
        memberId: kidId
      });
    }

    const allowNegativeRaw = readStringField(formData, 'allowNegative').trim();
    if (allowNegativeRaw !== 'true' && allowNegativeRaw !== 'false') {
      return fail(400, {
        action: 'updateMoneyRules' as const,
        success: false as const,
        error: 'Allow negative balance must be on or off.',
        memberId: kidId
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const updated = await familyService.updateKidMoneyRules(locals.session, kidId, {
        vaultPct: parsedVaultPct.vaultPct,
        minCashoutCents: parsedMinCashout.cents,
        allowNegative: allowNegativeRaw === 'true'
      });
      return {
        action: 'updateMoneyRules' as const,
        success: true as const,
        message: `Updated ${updated.name}'s money rules (${formatMoneyRulesSummary(updated)}).`,
        memberId: updated.id
      };
    } catch (err) {
      return handleActionError('updateMoneyRules', err, { memberId: kidId });
    }
  },

  releaseVault: async ({ request, locals }) => {
    if (!locals.session) {
      return fail(401, {
        action: 'releaseVault' as const,
        success: false as const,
        error: 'Authentication required.',
        code: 'unauthenticated' as const
      });
    }
    if (!locals.session.canAccessParent) {
      return fail(403, {
        action: 'releaseVault' as const,
        success: false as const,
        error: 'Only a parent can perform this action.',
        code: 'forbidden' as const
      });
    }

    const formData = await request.formData();
    const kidId = readStringField(formData, 'kidId').trim();
    const parsedAmount = parsePositiveDollarInput(readStringField(formData, 'amount'), {
      label: 'Vault release amount'
    });
    if (!parsedAmount.ok) {
      return fail(400, {
        action: 'releaseVault' as const,
        success: false as const,
        error: parsedAmount.error,
        memberId: kidId
      });
    }
    const note = readStringField(formData, 'note').trim();
    const operationId = readOptionalIdempotencyKey(formData, 'operationId');

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const result = await familyService.releaseVaultToSpendable(locals.session, kidId, {
        amountCents: parsedAmount.cents,
        note: note.length > 0 ? note : undefined,
        operationId
      });
      return {
        action: 'releaseVault' as const,
        success: true as const,
        message: `Released ${formatUsdCents(parsedAmount.cents)} from ${result.member.name}'s Vault to spendable.`,
        memberId: result.member.id
      };
    } catch (err) {
      return handleActionError('releaseVault', err, { memberId: kidId });
    }
  },

  payoutVault: async ({ request, locals }) => {
    if (!locals.session) {
      return fail(401, {
        action: 'payoutVault' as const,
        success: false as const,
        error: 'Authentication required.',
        code: 'unauthenticated' as const
      });
    }
    if (!locals.session.canAccessParent) {
      return fail(403, {
        action: 'payoutVault' as const,
        success: false as const,
        error: 'Only a parent can perform this action.',
        code: 'forbidden' as const
      });
    }

    const formData = await request.formData();
    const kidId = readStringField(formData, 'kidId').trim();
    const parsedAmount = parsePositiveDollarInput(readStringField(formData, 'amount'), {
      label: 'Vault pay-out amount'
    });
    if (!parsedAmount.ok) {
      return fail(400, {
        action: 'payoutVault' as const,
        success: false as const,
        error: parsedAmount.error,
        memberId: kidId
      });
    }
    const note = readStringField(formData, 'note').trim();
    const operationId = readOptionalIdempotencyKey(formData, 'operationId');

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const result = await familyService.payoutVault(locals.session, kidId, {
        amountCents: parsedAmount.cents,
        note: note.length > 0 ? note : undefined,
        operationId
      });
      return {
        action: 'payoutVault' as const,
        success: true as const,
        message: `Paid out ${formatUsdCents(parsedAmount.cents)} from ${result.member.name}'s Vault.`,
        memberId: result.member.id
      };
    } catch (err) {
      return handleActionError('payoutVault', err, { memberId: kidId });
    }
  },

  applyAdjustment: async ({ request, locals }) => {
    if (!locals.session) {
      return fail(401, {
        action: 'applyAdjustment' as const,
        success: false as const,
        error: 'Authentication required.',
        code: 'unauthenticated' as const
      });
    }
    if (!locals.session.canAccessParent) {
      return fail(403, {
        action: 'applyAdjustment' as const,
        success: false as const,
        error: 'Only a parent can perform this action.',
        code: 'forbidden' as const
      });
    }

    const formData = await request.formData();
    const kidId = readStringField(formData, 'kidId').trim();
    const directionRaw = readStringField(formData, 'direction').trim();
    if (directionRaw !== 'credit' && directionRaw !== 'debit') {
      return fail(400, {
        action: 'applyAdjustment' as const,
        success: false as const,
        error: 'Choose Credit or Debit.',
        memberId: kidId
      });
    }

    const parsedAmount = parsePositiveDollarInput(readStringField(formData, 'amount'), {
      label: 'Adjustment amount',
      maxCents: MANUAL_ADJUSTMENT_MAX_CENTS
    });
    if (!parsedAmount.ok) {
      return fail(400, {
        action: 'applyAdjustment' as const,
        success: false as const,
        error: parsedAmount.error,
        memberId: kidId
      });
    }

    const note = readStringField(formData, 'note').trim();
    if (note.length === 0) {
      return fail(400, {
        action: 'applyAdjustment' as const,
        success: false as const,
        error: 'A note is required for a manual adjustment.',
        memberId: kidId
      });
    }
    const operationId = readOptionalIdempotencyKey(formData, 'operationId');

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const result = await familyService.applyManualAdjustment(locals.session, kidId, {
        direction: directionRaw,
        amountCents: parsedAmount.cents,
        note,
        operationId
      });
      const verb = directionRaw === 'credit' ? 'Credited' : 'Debited';
      return {
        action: 'applyAdjustment' as const,
        success: true as const,
        message: `${verb} ${formatUsdCents(parsedAmount.cents)} ${directionRaw === 'credit' ? 'to' : 'from'} ${result.member.name}'s spendable balance.`,
        memberId: result.member.id
      };
    } catch (err) {
      return handleActionError('applyAdjustment', err, { memberId: kidId });
    }
  },

  updateGoalTarget: async ({ request, locals }) => {
    if (!locals.session) {
      return fail(401, {
        action: 'updateGoalTarget' as const,
        success: false as const,
        error: 'Authentication required.',
        code: 'unauthenticated' as const
      });
    }
    if (!locals.session.canAccessParent) {
      return fail(403, {
        action: 'updateGoalTarget' as const,
        success: false as const,
        error: 'Only a parent can perform this action.',
        code: 'forbidden' as const
      });
    }

    const formData = await request.formData();
    const goalId = readStringField(formData, 'goalId').trim();
    const parsedTarget = parsePositiveDollarInput(readStringField(formData, 'target'), {
      label: 'Goal target',
      maxCents: GOAL_TARGET_MAX_CENTS
    });
    if (!parsedTarget.ok) {
      return fail(400, {
        action: 'updateGoalTarget' as const,
        success: false as const,
        error: parsedTarget.error,
        goalId
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const updated = await familyService.parentUpdateGoalTarget(locals.session, {
        goalId,
        targetCents: parsedTarget.cents
      });
      return {
        action: 'updateGoalTarget' as const,
        success: true as const,
        message: `Updated "${updated.name}" target to ${formatUsdCents(updated.targetCents)}.`,
        goalId: updated.id
      };
    } catch (err) {
      return handleActionError('updateGoalTarget', err, { goalId });
    }
  },

  moveGoalToGoal: async ({ request, locals }) => {
    if (!locals.session) {
      return fail(401, {
        action: 'moveGoalToGoal' as const,
        success: false as const,
        error: 'Authentication required.',
        code: 'unauthenticated' as const
      });
    }
    if (!locals.session.canAccessParent) {
      return fail(403, {
        action: 'moveGoalToGoal' as const,
        success: false as const,
        error: 'Only a parent can perform this action.',
        code: 'forbidden' as const
      });
    }

    const formData = await request.formData();
    const sourceGoalId = readStringField(formData, 'sourceGoalId').trim();
    const targetGoalId = readStringField(formData, 'targetGoalId').trim();
    const parsedAmount = parsePositiveDollarInput(readStringField(formData, 'amount'), {
      label: 'Transfer amount'
    });
    if (!parsedAmount.ok) {
      return fail(400, {
        action: 'moveGoalToGoal' as const,
        success: false as const,
        error: parsedAmount.error,
        goalId: sourceGoalId
      });
    }
    const note = readStringField(formData, 'note').trim();
    const transferId = readOptionalIdempotencyKey(formData, 'operationId', 'transferId');

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const result = await familyService.moveGoalMoneyToGoal(locals.session, {
        sourceGoalId,
        targetGoalId,
        amountCents: parsedAmount.cents,
        note: note.length > 0 ? note : undefined,
        transferId
      });
      return {
        action: 'moveGoalToGoal' as const,
        success: true as const,
        message: `Moved ${formatUsdCents(parsedAmount.cents)} from "${result.sourceGoal.name}" to "${result.targetGoal.name}".`,
        goalId: result.sourceGoal.id
      };
    } catch (err) {
      return handleActionError('moveGoalToGoal', err, { goalId: sourceGoalId });
    }
  },

  moveGoalToVault: async ({ request, locals }) => {
    if (!locals.session) {
      return fail(401, {
        action: 'moveGoalToVault' as const,
        success: false as const,
        error: 'Authentication required.',
        code: 'unauthenticated' as const
      });
    }
    if (!locals.session.canAccessParent) {
      return fail(403, {
        action: 'moveGoalToVault' as const,
        success: false as const,
        error: 'Only a parent can perform this action.',
        code: 'forbidden' as const
      });
    }

    const formData = await request.formData();
    const goalId = readStringField(formData, 'goalId').trim();
    const parsedAmount = parsePositiveDollarInput(readStringField(formData, 'amount'), {
      label: 'Transfer amount'
    });
    if (!parsedAmount.ok) {
      return fail(400, {
        action: 'moveGoalToVault' as const,
        success: false as const,
        error: parsedAmount.error,
        goalId
      });
    }
    const note = readStringField(formData, 'note').trim();
    const transferId = readOptionalIdempotencyKey(formData, 'operationId', 'transferId');

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const result = await familyService.moveGoalMoneyToVault(locals.session, {
        goalId,
        amountCents: parsedAmount.cents,
        note: note.length > 0 ? note : undefined,
        transferId
      });
      return {
        action: 'moveGoalToVault' as const,
        success: true as const,
        message: `Moved ${formatUsdCents(parsedAmount.cents)} from "${result.goal.name}" to ${result.member.name}'s Vault.`,
        goalId: result.goal.id
      };
    } catch (err) {
      return handleActionError('moveGoalToVault', err, { goalId });
    }
  },

  payoutGoal: async ({ request, locals }) => {
    if (!locals.session) {
      return fail(401, {
        action: 'payoutGoal' as const,
        success: false as const,
        error: 'Authentication required.',
        code: 'unauthenticated' as const
      });
    }
    if (!locals.session.canAccessParent) {
      return fail(403, {
        action: 'payoutGoal' as const,
        success: false as const,
        error: 'Only a parent can perform this action.',
        code: 'forbidden' as const
      });
    }

    const formData = await request.formData();
    const goalId = readStringField(formData, 'goalId').trim();
    const archiveAfterRaw = readStringField(formData, 'archiveAfter').trim();
    const archiveAfter = archiveAfterRaw === 'true' || archiveAfterRaw === 'on';
    const note = readStringField(formData, 'note').trim();
    const payoutId = readOptionalIdempotencyKey(formData, 'operationId', 'payoutId');

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const result = await familyService.payoutGoal(locals.session, {
        goalId,
        archiveAfter,
        note: note.length > 0 ? note : undefined,
        payoutId
      });
      return {
        action: 'payoutGoal' as const,
        success: true as const,
        message: archiveAfter
          ? `Paid out ${formatUsdCents(result.paidOutCents)} from "${result.goal.name}" and archived the goal.`
          : `Paid out ${formatUsdCents(result.paidOutCents)} from "${result.goal.name}".`,
        goalId: result.goal.id
      };
    } catch (err) {
      return handleActionError('payoutGoal', err, { goalId });
    }
  },

  archiveGoal: async ({ request, locals }) => {
    if (!locals.session) {
      return fail(401, {
        action: 'archiveGoal' as const,
        success: false as const,
        error: 'Authentication required.',
        code: 'unauthenticated' as const
      });
    }
    if (!locals.session.canAccessParent) {
      return fail(403, {
        action: 'archiveGoal' as const,
        success: false as const,
        error: 'Only a parent can perform this action.',
        code: 'forbidden' as const
      });
    }

    const formData = await request.formData();
    const goalId = readStringField(formData, 'goalId').trim();

    const familyService = locals.familyService ?? getFamilyService();
    try {
      const archived = await familyService.archiveGoal(locals.session, goalId);
      return {
        action: 'archiveGoal' as const,
        success: true as const,
        message: `Archived "${archived.name}". Ledger history is preserved.`,
        goalId: archived.id
      };
    } catch (err) {
      return handleActionError('archiveGoal', err, { goalId });
    }
  },

  archiveKid: async ({ request, locals }) => {
    const formData = await request.formData();
    const kidId = readStringField(formData, 'kidId').trim();
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const archived = await familyService.archiveKid(locals.session, kidId);
      return {
        action: 'archiveKid' as const,
        success: true as const,
        message: `Archived ${archived.name}. Their history is preserved.`
      };
    } catch (err) {
      return handleActionError('archiveKid', err);
    }
  },

  deleteArchivedKid: async ({ request, locals }) => {
    const formData = await request.formData();
    const kidId = readStringField(formData, 'kidId').trim();
    const familyService = locals.familyService ?? getFamilyService();

    try {
      await familyService.permanentlyDeleteArchivedKid(locals.session, kidId);
      return {
        action: 'deleteArchivedKid' as const,
        success: true as const,
        message: 'Permanently deleted kid and all of their records.'
      };
    } catch (err) {
      return handleActionError('deleteArchivedKid', err);
    }
  },

  updateTimezone: async ({ request, locals }) => {
    const formData = await request.formData();
    const timezone = readStringField(formData, 'timezone').trim();
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const updated = await familyService.updateFamilyTimezone(locals.session, timezone);
      return {
        action: 'updateTimezone' as const,
        success: true as const,
        message: `Updated family time zone to ${updated.timezone}.`
      };
    } catch (err) {
      return handleActionError('updateTimezone', err);
    }
  },

  updateBeltLadder: async ({ request, locals }) => {
    const formData = await request.formData();
    const parsed = parseBeltLadderFormData(formData);
    if (!parsed.ok) {
      return fail(400, {
        action: 'updateBeltLadder' as const,
        success: false as const,
        error: parsed.error
      });
    }

    const familyService = locals.familyService ?? getFamilyService();
    try {
      await familyService.updateBeltLadder(locals.session, parsed.ladder);
      return {
        action: 'updateBeltLadder' as const,
        success: true as const,
        message: 'Updated belt ladder thresholds.'
      };
    } catch (err) {
      return handleActionError('updateBeltLadder', err);
    }
  },

  createLinkCode: async ({ request, locals }) => {
    const formData = await request.formData();
    const rawLockedKidId = readStringField(formData, 'lockedKidId').trim();
    const lockedKidId = rawLockedKidId.length > 0 ? rawLockedKidId : null;
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const linkCode = await familyService.createDeviceLinkCode(locals.session, { lockedKidId });
      return {
        action: 'createLinkCode' as const,
        success: true as const,
        message: 'Created 6-digit kid device link code.',
        linkCode
      };
    } catch (err) {
      return handleActionError('createLinkCode', err);
    }
  },

  revokeDevice: async ({ request, url, locals, cookies }) => {
    const formData = await request.formData();
    const sessionId = readStringField(formData, 'sessionId').trim();
    const familyService = locals.familyService ?? getFamilyService();

    let result;
    try {
      result = await familyService.revokeDevice(locals.session, sessionId);
    } catch (err) {
      return handleActionError('revokeDevice', err);
    }

    if (result.isCurrent) {
      cookies.set(
        SESSION_COOKIE_NAME,
        '',
        getClearSessionCookieOptions({
          secure: isSecureRequest(url, request.headers)
        })
      );
      redirect(303, '/login');
    }

    return {
      action: 'revokeDevice' as const,
      success: true as const,
      message: 'Revoked device session.'
    };
  },

  markFamilyBoard: async ({ request, url, locals, cookies }) => {
    const formData = await request.formData();
    const rawLabel = readStringField(formData, 'label').trim();
    const familyService = locals.familyService ?? getFamilyService();

    try {
      const result = await familyService.markDeviceAsFamilyBoard(locals.session, {
        label: rawLabel.length > 0 ? rawLabel : undefined
      });
      cookies.set(
        SESSION_COOKIE_NAME,
        result.token,
        getSessionCookieOptions({
          secure: isSecureRequest(url, request.headers)
        })
      );
    } catch (err) {
      return handleActionError('markFamilyBoard', err);
    }

    redirect(303, '/board');
  }
};
