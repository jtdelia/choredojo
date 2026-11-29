import { isValidAccentColor, isValidAvatar, type AccentColorId } from '$lib/appearance';

export type SetupStep = 1 | 2 | 3 | 4;

export interface AvatarEmojiPreset {
  readonly emoji: string;
  readonly label: string;
}

export interface KidDraft {
  name: string;
  age: string;
  color: AccentColorId;
  avatar: string;
  pin: string;
}

export interface ValidatedKidEntry {
  name: string;
  age?: number;
  color: AccentColorId;
  avatar?: string;
  pin: string;
}

export interface ParsedSetupPayload {
  familyName: string;
  timezone: string;
  parent: {
    name: string;
    color: AccentColorId;
    avatar?: string;
    pin: string;
  };
  kids: ValidatedKidEntry[];
  starterChoreIds: string[];
  starterHabitIds: string[];
}

export type StepValidationResult =
  { ok: true } | { ok: false; error: string; fieldErrors: Record<string, string> };

export type KidValidationResult =
  | { ok: true; kid: ValidatedKidEntry }
  | { ok: false; error: string; fieldErrors: Record<string, string> };

export type ParseSetupResult =
  | { ok: true; input: ParsedSetupPayload }
  | { ok: false; step: SetupStep; error: string; fieldErrors: Record<string, string> };

export const MAX_FAMILY_NAME_LENGTH = 60;
export const MAX_MEMBER_NAME_LENGTH = 40;
export const MIN_KID_AGE = 0;
export const MAX_KID_AGE = 120;
export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 8;

const PIN_PATTERN = /^[0-9]{4,8}$/;
const FIXED_OFFSET_PATTERN = /^[+-]\d/;

export const AVATAR_EMOJI_PRESETS: readonly AvatarEmojiPreset[] = Object.freeze([
  Object.freeze({ emoji: '🦊', label: 'Fox' }),
  Object.freeze({ emoji: '🐻', label: 'Bear' }),
  Object.freeze({ emoji: '🦁', label: 'Lion' }),
  Object.freeze({ emoji: '🐼', label: 'Panda' }),
  Object.freeze({ emoji: '🐸', label: 'Frog' }),
  Object.freeze({ emoji: '🦄', label: 'Unicorn' }),
  Object.freeze({ emoji: '🐙', label: 'Octopus' }),
  Object.freeze({ emoji: '🚀', label: 'Rocket' }),
  Object.freeze({ emoji: '🌟', label: 'Star' }),
  Object.freeze({ emoji: '⚡', label: 'Lightning' }),
  Object.freeze({ emoji: '🎨', label: 'Palette' }),
  Object.freeze({ emoji: '🥋', label: 'Dojo uniform' })
]);

const FALLBACK_TIMEZONES: readonly string[] = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
  'Europe/London',
  'Europe/Paris',
  'Asia/Tokyo',
  'Australia/Sydney'
];

export function getSupportedTimeZones(fallbackTimezone?: string): string[] {
  const zones = new Set<string>();

  if (typeof Intl.supportedValuesOf === 'function') {
    for (const tz of Intl.supportedValuesOf('timeZone')) {
      zones.add(tz);
    }
  } else {
    for (const tz of FALLBACK_TIMEZONES) {
      zones.add(tz);
    }
  }

  zones.add('UTC');
  const trimmedFallback = fallbackTimezone?.trim();
  if (trimmedFallback) {
    zones.add(trimmedFallback);
  }

  return Array.from(zones).sort((a, b) => a.localeCompare(b, 'en-US'));
}

export function deriveDisplayNameFromEmail(email: string | null | undefined): string {
  if (!email) {
    return '';
  }
  const localPart = email.split('@')[0]?.trim() ?? '';
  if (!localPart) {
    return '';
  }

  const words = localPart
    .split(/[._+-]+/)
    .map((part) => part.trim())
    .filter((part) => /\p{L}/u.test(part))
    .map(
      (word) =>
        word.slice(0, 1).toLocaleUpperCase('en-US') + word.slice(1).toLocaleLowerCase('en-US')
    );

  if (words.length === 0) {
    return '';
  }

  return words.join(' ').slice(0, MAX_MEMBER_NAME_LENGTH).trim();
}

function isValidTimeZoneName(timezone: string, validTimeZones?: ReadonlySet<string>): boolean {
  if (!timezone || FIXED_OFFSET_PATTERN.test(timezone)) {
    return false;
  }
  if (validTimeZones) {
    return validTimeZones.has(timezone);
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function validateStep1(
  data: { familyName: string; timezone: string },
  validTimeZones?: ReadonlySet<string>
): StepValidationResult {
  const fieldErrors: Record<string, string> = {};
  const familyName = data.familyName.trim();
  const timezone = data.timezone.trim();

  if (familyName.length === 0) {
    fieldErrors.familyName = 'Family name is required.';
  } else if (familyName.length > MAX_FAMILY_NAME_LENGTH) {
    fieldErrors.familyName = `Family name must be ${MAX_FAMILY_NAME_LENGTH} characters or fewer.`;
  }

  if (timezone.length === 0) {
    fieldErrors.timezone = 'Time zone is required.';
  } else if (!isValidTimeZoneName(timezone, validTimeZones)) {
    fieldErrors.timezone = 'Choose a valid IANA time zone.';
  }

  const firstError = Object.values(fieldErrors)[0];
  if (firstError) {
    return { ok: false, error: firstError, fieldErrors };
  }
  return { ok: true };
}

export function validateStep2(data: {
  name: string;
  color: string;
  avatar: string;
  pin: string;
  pinConfirm: string;
}): StepValidationResult {
  const fieldErrors: Record<string, string> = {};
  const name = data.name.trim();
  const color = data.color.trim();
  const avatar = data.avatar.trim();
  const pin = data.pin.trim();
  const pinConfirm = data.pinConfirm.trim();

  if (name.length === 0) {
    fieldErrors.parentName = 'Your display name is required.';
  } else if (name.length > MAX_MEMBER_NAME_LENGTH) {
    fieldErrors.parentName = `Display name must be ${MAX_MEMBER_NAME_LENGTH} characters or fewer.`;
  }

  if (!isValidAccentColor(color)) {
    fieldErrors.parentColor = 'Choose an accent color.';
  }

  if (avatar.length > 0 && !isValidAvatar(avatar)) {
    fieldErrors.parentAvatar = 'Avatar must be a single emoji or initial.';
  }

  if (!PIN_PATTERN.test(pin)) {
    fieldErrors.parentPin = `PIN must be ${PIN_MIN_LENGTH} to ${PIN_MAX_LENGTH} numeric digits.`;
  } else if (pinConfirm !== pin) {
    fieldErrors.parentPinConfirm = 'PINs do not match.';
  }

  const firstError = Object.values(fieldErrors)[0];
  if (firstError) {
    return { ok: false, error: firstError, fieldErrors };
  }
  return { ok: true };
}

export function validateKidDraft(raw: {
  name: string;
  age?: string | number | null;
  color: string;
  avatar?: string;
  pin: string;
}): KidValidationResult {
  const fieldErrors: Record<string, string> = {};
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const color = typeof raw.color === 'string' ? raw.color.trim() : '';
  const avatar = typeof raw.avatar === 'string' ? raw.avatar.trim() : '';
  const pin = typeof raw.pin === 'string' ? raw.pin.trim() : '';

  if (name.length === 0) {
    fieldErrors.name = 'Kid name is required.';
  } else if (name.length > MAX_MEMBER_NAME_LENGTH) {
    fieldErrors.name = `Kid name must be ${MAX_MEMBER_NAME_LENGTH} characters or fewer.`;
  }

  let parsedAge: number | undefined;
  const ageStr =
    raw.age === undefined || raw.age === null
      ? ''
      : typeof raw.age === 'number'
        ? String(raw.age)
        : raw.age.trim();

  if (ageStr.length > 0) {
    if (!/^\d+$/.test(ageStr)) {
      fieldErrors.age = `Age must be a whole number between ${MIN_KID_AGE} and ${MAX_KID_AGE}.`;
    } else {
      const num = Number(ageStr);
      if (!Number.isInteger(num) || num < MIN_KID_AGE || num > MAX_KID_AGE) {
        fieldErrors.age = `Age must be a whole number between ${MIN_KID_AGE} and ${MAX_KID_AGE}.`;
      } else {
        parsedAge = num;
      }
    }
  }

  if (!isValidAccentColor(color)) {
    fieldErrors.color = 'Choose an accent color.';
  }

  if (avatar.length > 0 && !isValidAvatar(avatar)) {
    fieldErrors.avatar = 'Avatar must be a single emoji or initial.';
  }

  if (!PIN_PATTERN.test(pin)) {
    fieldErrors.pin = `PIN must be ${PIN_MIN_LENGTH} to ${PIN_MAX_LENGTH} numeric digits.`;
  }

  const firstError = Object.values(fieldErrors)[0];
  if (firstError) {
    return { ok: false, error: firstError, fieldErrors };
  }

  const kid: ValidatedKidEntry = {
    name,
    color: color as AccentColorId,
    avatar: avatar.length > 0 ? avatar : undefined,
    pin
  };
  if (parsedAge !== undefined) {
    kid.age = parsedAge;
  }

  return { ok: true, kid };
}

function readFormString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function readFormStringList(formData: FormData, key: string): string[] {
  const values: string[] = [];
  const seen = new Set<string>();
  for (const entry of formData.getAll(key)) {
    if (typeof entry !== 'string') {
      continue;
    }
    const trimmed = entry.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    values.push(trimmed);
  }
  return values;
}

export function parseSetupFormData(
  formData: FormData,
  validTimeZones?: ReadonlySet<string>
): ParseSetupResult {
  const familyName = readFormString(formData, 'familyName').trim();
  const timezone = readFormString(formData, 'timezone').trim();

  const step1 = validateStep1({ familyName, timezone }, validTimeZones);
  if (!step1.ok) {
    return { ok: false, step: 1, error: step1.error, fieldErrors: step1.fieldErrors };
  }

  const parentName = readFormString(formData, 'parentName').trim();
  const parentColor = readFormString(formData, 'parentColor').trim();
  const parentAvatar = readFormString(formData, 'parentAvatar').trim();
  const parentPin = readFormString(formData, 'parentPin').trim();
  const parentPinConfirm = readFormString(formData, 'parentPinConfirm').trim();

  const step2 = validateStep2({
    name: parentName,
    color: parentColor,
    avatar: parentAvatar,
    pin: parentPin,
    pinConfirm: parentPinConfirm
  });
  if (!step2.ok) {
    return { ok: false, step: 2, error: step2.error, fieldErrors: step2.fieldErrors };
  }

  const kidsJsonRaw = readFormString(formData, 'kidsJson').trim();
  const validatedKids: ValidatedKidEntry[] = [];

  if (kidsJsonRaw.length > 0) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(kidsJsonRaw);
    } catch {
      return {
        ok: false,
        step: 3,
        error: 'Kid list data is invalid. Please review your kids and try again.',
        fieldErrors: { kids: 'Kid list data is invalid.' }
      };
    }

    if (!Array.isArray(parsed)) {
      return {
        ok: false,
        step: 3,
        error: 'Kid list data must be a list.',
        fieldErrors: { kids: 'Kid list data must be a list.' }
      };
    }

    for (let i = 0; i < parsed.length; i++) {
      const entry = parsed[i];
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        return {
          ok: false,
          step: 3,
          error: `Kid #${i + 1} is invalid.`,
          fieldErrors: { kids: `Kid #${i + 1} is invalid.` }
        };
      }
      const record = entry as Record<string, unknown>;
      const kidCheck = validateKidDraft({
        name: typeof record.name === 'string' ? record.name : '',
        age:
          typeof record.age === 'string' || typeof record.age === 'number' ? record.age : undefined,
        color: typeof record.color === 'string' ? record.color : '',
        avatar: typeof record.avatar === 'string' ? record.avatar : '',
        pin: typeof record.pin === 'string' ? record.pin : ''
      });
      if (!kidCheck.ok) {
        return {
          ok: false,
          step: 3,
          error: `Kid #${i + 1}: ${kidCheck.error}`,
          fieldErrors: { kids: `Kid #${i + 1}: ${kidCheck.error}` }
        };
      }
      validatedKids.push(kidCheck.kid);
    }
  }

  const starterChoreIds = readFormStringList(formData, 'starterChoreIds');
  const starterHabitIds = readFormStringList(formData, 'starterHabitIds');

  return {
    ok: true,
    input: {
      familyName,
      timezone,
      parent: {
        name: parentName,
        color: parentColor as AccentColorId,
        avatar: parentAvatar.length > 0 ? parentAvatar : undefined,
        pin: parentPin
      },
      kids: validatedKids,
      starterChoreIds,
      starterHabitIds
    }
  };
}
