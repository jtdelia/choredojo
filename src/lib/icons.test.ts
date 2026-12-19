import { describe, expect, it } from 'vitest';
import {
  assertValidIcon,
  classifyIcon,
  CURATED_ICON_IDS,
  CURATED_ICONS,
  DEFAULT_CHORE_ICON,
  getCuratedIcon,
  isCuratedIconId,
  isSingleEmoji,
  isValidIcon,
  resolveIcon
} from './icons';
import { STARTER_CHORE_PRESETS, STARTER_HABIT_PRESETS } from './server/domain/presets';

describe('v1 icon catalog (src/lib/icons.ts)', () => {
  it('exposes the curated v1 set of inline SVG icons with clean labels and path data', () => {
    expect(CURATED_ICON_IDS).toEqual([
      'broom',
      'bed',
      'toothbrush',
      'dishes',
      'pet',
      'book',
      'laundry',
      'trash',
      'sparkles',
      'plant',
      'table',
      'star',
      'gift'
    ]);
    expect(CURATED_ICONS).toHaveLength(13);
    expect(isCuratedIconId(DEFAULT_CHORE_ICON)).toBe(true);

    const seenIds = new Set<string>();
    for (const icon of CURATED_ICONS) {
      expect(seenIds.has(icon.id)).toBe(false);
      seenIds.add(icon.id);
      expect(icon.label.trim().length).toBeGreaterThan(0);
      expect(icon.viewBox).toBe('0 0 24 24');
      expect(icon.paths.length).toBeGreaterThan(0);
      for (const path of icon.paths) {
        expect(path.trim().length).toBeGreaterThan(0);
      }
      expect(getCuratedIcon(icon.id)).toEqual(icon);
      expect(isCuratedIconId(icon.id)).toBe(true);
      expect(isValidIcon(icon.id)).toBe(true);
    }

    expect(getCuratedIcon('not-an-icon')).toBeUndefined();
    expect(isCuratedIconId('not-an-icon')).toBe(false);
  });

  it('validates single emojis including ZWJ sequences, variation selectors, flags, and all starter preset icons', () => {
    const validEmojis = [
      '🧹',
      '🛏️',
      '♻️',
      '⭐',
      '✨',
      '🫧',
      '🪴',
      '👍🏽',
      '👨‍👩‍👧',
      '🇺🇸',
      '1️⃣',
      '❤️',
      ...STARTER_CHORE_PRESETS.map((p) => p.icon),
      ...STARTER_HABIT_PRESETS.map((p) => p.icon)
    ];

    for (const emoji of validEmojis) {
      expect(isSingleEmoji(emoji), `Expected "${emoji}" to be a valid single emoji`).toBe(true);
      expect(isValidIcon(emoji), `Expected "${emoji}" to be a valid icon`).toBe(true);
      expect(assertValidIcon(` ${emoji} `)).toBe(emoji);
    }
  });

  it('rejects empty strings, ASCII text, numbers, unknown IDs, and multiple emojis', () => {
    const invalidIcons = [
      '',
      '   ',
      'a',
      'A',
      '1',
      '99',
      'broomstick',
      '🧹🧹',
      '⭐✨',
      'hello',
      '<svg>',
      '🧹 a'
    ];

    for (const bad of invalidIcons) {
      expect(isSingleEmoji(bad), `Expected "${bad}" NOT to be a valid single emoji`).toBe(false);
      expect(isValidIcon(bad), `Expected "${bad}" NOT to be a valid icon`).toBe(false);
      expect(() => assertValidIcon(bad)).toThrow(RangeError);
    }
  });

  it('classifies and resolves curated icons, emojis, and invalid values cleanly for rendering', () => {
    const curated = classifyIcon('broom');
    expect(curated.kind).toBe('curated');
    if (curated.kind === 'curated') {
      expect(curated.icon.id).toBe('broom');
    }

    const emoji = classifyIcon(' 🪴 ');
    expect(emoji).toEqual({ kind: 'emoji', emoji: '🪴' });

    const invalid = classifyIcon('not-valid');
    expect(invalid).toEqual({ kind: 'invalid' });

    const resolvedCurated = resolveIcon('gift');
    expect(resolvedCurated.kind).toBe('curated');
    if (resolvedCurated.kind === 'curated') {
      expect(resolvedCurated.icon.id).toBe('gift');
    }

    expect(resolveIcon('🐕')).toEqual({ kind: 'emoji', emoji: '🐕' });

    const fallback = resolveIcon('invalid-icon', 'star');
    expect(fallback.kind).toBe('curated');
    if (fallback.kind === 'curated') {
      expect(fallback.icon.id).toBe('star');
    }
  });
});
