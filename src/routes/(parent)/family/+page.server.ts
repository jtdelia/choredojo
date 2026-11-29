import { error as httpError, fail, redirect } from '@sveltejs/kit';
import { defaultAvatarFromName, type AccentColorId } from '$lib/appearance';
import {
  getSupportedTimeZones,
  parseBeltLadderFormData,
  parseOptionalKidAgeInput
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
  type FamilyServiceErrorCode,
  type UpdateMemberInput
} from '$lib/server/family-service';
import type { Actions, PageServerLoad } from './$types';

type FamilyActionName =
  | 'addKid'
  | 'updateMember'
  | 'archiveKid'
  | 'deleteArchivedKid'
  | 'updateTimezone'
  | 'updateBeltLadder'
  | 'createLinkCode'
  | 'revokeDevice'
  | 'markFamilyBoard';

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
    return fail(statusForServiceError(err.code), {
      action,
      success: false as const,
      error: err.message,
      code: err.code,
      ...extra
    });
  }
  console.error(
    `Family action "${action}" failed:`,
    err instanceof Error ? err.message : 'Unknown'
  );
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
      const code: FamilyServiceErrorCode = err.code;
      switch (code) {
        case 'unauthenticated':
        case 'auth_failed':
          return redirect(303, '/login');
        case 'setup_required':
          return redirect(303, '/setup');
        case 'forbidden':
          return httpError(403, err.message);
        case 'not_found':
          return httpError(404, err.message);
        case 'conflict':
        case 'setup_already_completed':
          return httpError(409, err.message);
        case 'pin_locked':
          return httpError(423, err.message);
        case 'rate_limited':
          return httpError(429, err.message);
        case 'validation_error':
        case 'invalid_pin':
        case 'pin_required':
        case 'device_link_invalid':
          return httpError(400, err.message);
        default:
          return assertNever(code);
      }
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
