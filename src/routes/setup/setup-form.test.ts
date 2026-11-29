import { describe, expect, it } from 'vitest';
import { isValidAvatar } from '$lib/appearance';
import {
  AVATAR_EMOJI_PRESETS,
  deriveDisplayNameFromEmail,
  getSupportedTimeZones,
  parseSetupFormData,
  validateKidDraft,
  validateStep1,
  validateStep2
} from './setup-form';

describe('setup-form helpers', () => {
  it('provides curated emoji presets that all pass avatar validation', () => {
    expect(AVATAR_EMOJI_PRESETS.length).toBeGreaterThanOrEqual(8);
    const seen = new Set<string>();
    for (const preset of AVATAR_EMOJI_PRESETS) {
      expect(isValidAvatar(preset.emoji)).toBe(true);
      expect(preset.label.trim().length).toBeGreaterThan(0);
      expect(seen.has(preset.emoji)).toBe(false);
      seen.add(preset.emoji);
    }
  });

  it('returns the full IANA time zone list including UTC and a valid fallback', () => {
    const zones = getSupportedTimeZones('America/Los_Angeles');
    expect(zones.length).toBeGreaterThan(300);
    expect(zones).toContain('America/Los_Angeles');
    expect(zones).toContain('America/New_York');
    expect(zones).toContain('Europe/London');
    expect(zones).toContain('UTC');
    expect(new Set(zones).size).toBe(zones.length);
  });

  it('derives an editable display name from a parent email when available', () => {
    expect(deriveDisplayNameFromEmail('alex.smith@example.com')).toBe('Alex Smith');
    expect(deriveDisplayNameFromEmail('mom@example.com')).toBe('Mom');
    expect(deriveDisplayNameFromEmail('sam_lee-jr@example.com')).toBe('Sam Lee Jr');
    expect(deriveDisplayNameFromEmail('')).toBe('');
    expect(deriveDisplayNameFromEmail(null)).toBe('');
    expect(deriveDisplayNameFromEmail(undefined)).toBe('');
  });

  it('validates Step 1 family name and IANA time zone', () => {
    const validZones = new Set(getSupportedTimeZones('UTC'));

    expect(
      validateStep1({ familyName: 'The Dojos', timezone: 'America/Los_Angeles' }, validZones)
    ).toEqual({ ok: true });

    const missingName = validateStep1(
      { familyName: '   ', timezone: 'America/Los_Angeles' },
      validZones
    );
    expect(missingName.ok).toBe(false);
    if (!missingName.ok) {
      expect(missingName.fieldErrors.familyName).toBeDefined();
    }

    const tooLongName = validateStep1(
      { familyName: 'A'.repeat(61), timezone: 'America/Los_Angeles' },
      validZones
    );
    expect(tooLongName.ok).toBe(false);

    const invalidTz = validateStep1(
      { familyName: 'The Dojos', timezone: 'Mars/Olympus' },
      validZones
    );
    expect(invalidTz.ok).toBe(false);
    if (!invalidTz.ok) {
      expect(invalidTz.fieldErrors.timezone).toBeDefined();
    }
  });

  it('validates Step 2 parent display name, color, avatar, PIN, and PIN confirmation', () => {
    expect(
      validateStep2({
        name: 'Alex',
        color: 'ember',
        avatar: '',
        pin: '1234',
        pinConfirm: '1234'
      })
    ).toEqual({ ok: true });

    const mismatchedPin = validateStep2({
      name: 'Alex',
      color: 'ocean',
      avatar: '🦊',
      pin: '1234',
      pinConfirm: '1235'
    });
    expect(mismatchedPin.ok).toBe(false);
    if (!mismatchedPin.ok) {
      expect(mismatchedPin.fieldErrors.parentPinConfirm).toContain('match');
    }

    const shortPin = validateStep2({
      name: 'Alex',
      color: 'ocean',
      avatar: 'A',
      pin: '123',
      pinConfirm: '123'
    });
    expect(shortPin.ok).toBe(false);
    if (!shortPin.ok) {
      expect(shortPin.fieldErrors.parentPin).toContain('4');
    }

    const badColor = validateStep2({
      name: 'Alex',
      color: 'neon-pink',
      avatar: 'A',
      pin: '1234',
      pinConfirm: '1234'
    });
    expect(badColor.ok).toBe(false);
    if (!badColor.ok) {
      expect(badColor.fieldErrors.parentColor).toBeDefined();
    }

    const badAvatar = validateStep2({
      name: 'Alex',
      color: 'ember',
      avatar: 'too-many',
      pin: '1234',
      pinConfirm: '1234'
    });
    expect(badAvatar.ok).toBe(false);
    if (!badAvatar.ok) {
      expect(badAvatar.fieldErrors.parentAvatar).toBeDefined();
    }
  });

  it('validates a kid draft including optional whole-number age and 4-8 digit PIN', () => {
    expect(
      validateKidDraft({
        name: 'Riley',
        age: '9',
        color: 'ocean',
        avatar: '🚀',
        pin: '2468'
      })
    ).toEqual({
      ok: true,
      kid: {
        name: 'Riley',
        age: 9,
        color: 'ocean',
        avatar: '🚀',
        pin: '2468'
      }
    });

    expect(
      validateKidDraft({
        name: 'Sam',
        age: '',
        color: 'forest',
        avatar: '',
        pin: '12345678'
      })
    ).toEqual({
      ok: true,
      kid: {
        name: 'Sam',
        color: 'forest',
        avatar: undefined,
        pin: '12345678'
      }
    });

    const invalidAge = validateKidDraft({
      name: 'Riley',
      age: '9.5',
      color: 'ocean',
      avatar: '',
      pin: '2468'
    });
    expect(invalidAge.ok).toBe(false);
    if (!invalidAge.ok) {
      expect(invalidAge.fieldErrors.age).toBeDefined();
    }

    const nonDigitPin = validateKidDraft({
      name: 'Riley',
      age: '8',
      color: 'ocean',
      avatar: '',
      pin: '12ab'
    });
    expect(nonDigitPin.ok).toBe(false);
    if (!nonDigitPin.ok) {
      expect(nonDigitPin.fieldErrors.pin).toBeDefined();
    }
  });

  it('parses valid FormData with kids and starter presets, and supports 0 kids', () => {
    const formData = new FormData();
    formData.set('familyName', ' The Dojos ');
    formData.set('timezone', 'America/Los_Angeles');
    formData.set('parentName', ' Alex ');
    formData.set('parentColor', 'ember');
    formData.set('parentAvatar', '🥋');
    formData.set('parentPin', '1234');
    formData.set('parentPinConfirm', '1234');
    formData.set(
      'kidsJson',
      JSON.stringify([
        { name: 'Riley', age: '9', color: 'ocean', avatar: '🚀', pin: '2468' },
        { name: 'Sam', age: '', color: 'forest', avatar: '', pin: '1357' }
      ])
    );
    formData.append('starterChoreIds', 'wipe-counters');
    formData.append('starterChoreIds', 'walk-dog');
    formData.append('starterHabitIds', 'make-bed');

    const parsed = parseSetupFormData(formData);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.input).toEqual({
        familyName: 'The Dojos',
        timezone: 'America/Los_Angeles',
        parent: {
          name: 'Alex',
          color: 'ember',
          avatar: '🥋',
          pin: '1234'
        },
        kids: [
          { name: 'Riley', age: 9, color: 'ocean', avatar: '🚀', pin: '2468' },
          { name: 'Sam', color: 'forest', avatar: undefined, pin: '1357' }
        ],
        starterChoreIds: ['wipe-counters', 'walk-dog'],
        starterHabitIds: ['make-bed']
      });
    }

    const zeroKidsForm = new FormData();
    zeroKidsForm.set('familyName', 'Solo Family');
    zeroKidsForm.set('timezone', 'UTC');
    zeroKidsForm.set('parentName', 'Alex');
    zeroKidsForm.set('parentColor', 'teal');
    zeroKidsForm.set('parentAvatar', '');
    zeroKidsForm.set('parentPin', '5678');
    zeroKidsForm.set('parentPinConfirm', '5678');

    const parsedZeroKids = parseSetupFormData(zeroKidsForm);
    expect(parsedZeroKids.ok).toBe(true);
    if (parsedZeroKids.ok) {
      expect(parsedZeroKids.input.kids).toEqual([]);
      expect(parsedZeroKids.input.starterChoreIds).toEqual([]);
      expect(parsedZeroKids.input.starterHabitIds).toEqual([]);
    }
  });

  it('returns the failing step when FormData has invalid fields or malformed kidsJson', () => {
    const badPinConfirm = new FormData();
    badPinConfirm.set('familyName', 'The Dojos');
    badPinConfirm.set('timezone', 'America/Los_Angeles');
    badPinConfirm.set('parentName', 'Alex');
    badPinConfirm.set('parentColor', 'ember');
    badPinConfirm.set('parentPin', '1234');
    badPinConfirm.set('parentPinConfirm', '9999');

    const resPin = parseSetupFormData(badPinConfirm);
    expect(resPin.ok).toBe(false);
    if (!resPin.ok) {
      expect(resPin.step).toBe(2);
      expect(resPin.fieldErrors.parentPinConfirm).toBeDefined();
    }

    const badKidsJson = new FormData();
    badKidsJson.set('familyName', 'The Dojos');
    badKidsJson.set('timezone', 'America/Los_Angeles');
    badKidsJson.set('parentName', 'Alex');
    badKidsJson.set('parentColor', 'ember');
    badKidsJson.set('parentPin', '1234');
    badKidsJson.set('parentPinConfirm', '1234');
    badKidsJson.set('kidsJson', '{not-json');

    const resKids = parseSetupFormData(badKidsJson);
    expect(resKids.ok).toBe(false);
    if (!resKids.ok) {
      expect(resKids.step).toBe(3);
    }
  });
});
