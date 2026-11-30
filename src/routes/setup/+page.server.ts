import { fail, redirect } from '@sveltejs/kit';
import { ACCENT_PALETTE, type AccentColorDefinition } from '$lib/appearance';
import { defaultDestinationForSession } from '$lib/server/auth';
import {
  STARTER_CHORE_PRESETS,
  STARTER_HABIT_PRESETS,
  type StarterChorePreset
} from '$lib/server/domain';
import { FamilyServiceError, getFamilyService } from '$lib/server/family-service';
import { familyServiceErrorToHttpStatus } from '$lib/server/http-errors';
import type { Actions, PageServerLoad } from './$types';
import {
  AVATAR_EMOJI_PRESETS,
  deriveDisplayNameFromEmail,
  getSupportedTimeZones,
  MAX_MEMBER_NAME_LENGTH,
  parseSetupFormData,
  type AvatarEmojiPreset,
  type SetupStep
} from './setup-form';

export interface SetupStarterChoreOption {
  id: string;
  name: string;
  icon: string;
  rewardCents: number;
  rewardFormatted: string;
  repeat: StarterChorePreset['repeat'];
}

export interface SetupStarterHabitOption {
  id: string;
  name: string;
  icon: string;
}

export interface SetupPageLoadData {
  timeZones: string[];
  defaultTimezone: string;
  parentEmail: string;
  suggestedParentName: string;
  accentColors: readonly AccentColorDefinition[];
  avatarPresets: readonly AvatarEmojiPreset[];
  starterChores: SetupStarterChoreOption[];
  starterHabits: SetupStarterHabitOption[];
}

export const load: PageServerLoad = async ({ locals }): Promise<SetupPageLoadData> => {
  const familyService = locals.familyService ?? getFamilyService();
  const session = locals.session ?? null;

  if (!session) {
    redirect(303, '/login');
  }

  const familyStatus = locals.familyStatus ?? (await familyService.getFamilyStatus());

  if (!familyStatus.setupNeeded) {
    redirect(303, defaultDestinationForSession(session, false));
  }

  if (session.kind !== 'parent') {
    redirect(303, '/login');
  }

  const timeZones = getSupportedTimeZones(familyStatus.timezone);
  const googleDisplayName = session.displayName?.trim() ?? '';
  const suggestedParentName =
    googleDisplayName.length > 0
      ? googleDisplayName.slice(0, MAX_MEMBER_NAME_LENGTH)
      : deriveDisplayNameFromEmail(session.email);

  return {
    timeZones,
    defaultTimezone: familyStatus.timezone,
    parentEmail: session.email ?? '',
    suggestedParentName,
    accentColors: ACCENT_PALETTE,
    avatarPresets: AVATAR_EMOJI_PRESETS,
    starterChores: STARTER_CHORE_PRESETS.map((preset) => ({
      id: preset.id,
      name: preset.name,
      icon: preset.icon,
      rewardCents: preset.rewardCents,
      rewardFormatted: familyService.formatCents(preset.rewardCents),
      repeat: preset.repeat
    })),
    starterHabits: STARTER_HABIT_PRESETS.map((preset) => ({
      id: preset.id,
      name: preset.name,
      icon: preset.icon
    }))
  };
};

export const actions: Actions = {
  default: async ({ locals, request }) => {
    const familyService = locals.familyService ?? getFamilyService();
    const session = locals.session ?? null;

    if (!session) {
      return fail(401, {
        error: 'Authentication is required.',
        step: 1 as SetupStep,
        fieldErrors: {} as Record<string, string>,
        setupAlreadyCompleted: false
      });
    }

    if (session.kind !== 'parent') {
      return fail(403, {
        error: 'Only a parent can complete family setup.',
        step: 1 as SetupStep,
        fieldErrors: {} as Record<string, string>,
        setupAlreadyCompleted: false
      });
    }

    const familyStatus = await familyService.getFamilyStatus();
    if (!familyStatus.setupNeeded) {
      return fail(403, {
        error: 'Family setup has already been completed.',
        step: 1 as SetupStep,
        fieldErrors: {} as Record<string, string>,
        setupAlreadyCompleted: true
      });
    }

    const formData = await request.formData();
    const validTimeZones = new Set(getSupportedTimeZones(familyStatus.timezone));
    const parsed = parseSetupFormData(formData, validTimeZones);

    if (!parsed.ok) {
      return fail(400, {
        error: parsed.error,
        step: parsed.step,
        fieldErrors: parsed.fieldErrors,
        setupAlreadyCompleted: false
      });
    }

    try {
      await familyService.completeSetup(session, parsed.input);
    } catch (error) {
      if (error instanceof FamilyServiceError) {
        const status = familyServiceErrorToHttpStatus(error.code, error.authCode);
        return fail(status, {
          error: error.message,
          step: (error.code === 'validation_error' ? 4 : 1) as SetupStep,
          fieldErrors: {} as Record<string, string>,
          setupAlreadyCompleted: error.code === 'setup_already_completed'
        });
      }
      throw error;
    }

    redirect(303, '/manage/approve');
  }
};
