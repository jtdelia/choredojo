import { error as httpError, fail, redirect } from '@sveltejs/kit';
import { defaultAvatarFromName, type AccentColorId } from '$lib/appearance';
import {
  formatAllowanceSummary,
  getSupportedTimeZones,
  parseAllowanceDollarInput,
  parseBeltLadderFormData,
  parseOptionalKidAgeInput,
  parsePaydayInput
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
