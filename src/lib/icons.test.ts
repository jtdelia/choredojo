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

const ORIGINAL_V1_ICON_IDS = [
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
] as const;

describe('v1 icon catalog (src/lib/icons.ts)', () => {
  it('exposes an expanded curated catalog of 40 distinct inline SVG icons with full backward compatibility', () => {
    expect(CURATED_ICON_IDS).toHaveLength(40);
    expect(CURATED_ICONS).toHaveLength(40);
    expect(CURATED_ICONS.map((icon) => icon.id)).toEqual([...CURATED_ICON_IDS]);
    expect(isCuratedIconId(DEFAULT_CHORE_ICON)).toBe(true);

    // All 13 original icon IDs remain supported with stable IDs
    for (const legacyId of ORIGINAL_V1_ICON_IDS) {
      expect(isCuratedIconId(legacyId), `Expected legacy icon "${legacyId}" to exist`).toBe(true);
      expect(getCuratedIcon(legacyId)?.id).toBe(legacyId);
    }

    // Spot-check original labels preserved for existing UI & E2E selectors
    expect(getCuratedIcon('plant')?.label).toBe('Plant');
    expect(getCuratedIcon('broom')?.label).toBe('Broom');
    expect(getCuratedIcon('sparkles')?.label).toBe('Sparkles');
    expect(getCuratedIcon('gift')?.label).toBe('Gift');

    const seenIds = new Set<string>();
    const seenLabels = new Set<string>();
    for (const icon of CURATED_ICONS) {
      expect(seenIds.has(icon.id), `Duplicate icon id "${icon.id}"`).toBe(false);
      seenIds.add(icon.id);

      const normalizedLabel = icon.label.trim().toLowerCase();
      expect(normalizedLabel.length).toBeGreaterThan(0);
      expect(seenLabels.has(normalizedLabel), `Duplicate icon label "${icon.label}"`).toBe(false);
      seenLabels.add(normalizedLabel);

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

    const expandedCurated = classifyIcon('recycle');
    expect(expandedCurated.kind).toBe('curated');
    if (expandedCurated.kind === 'curated') {
      expect(expandedCurated.icon.id).toBe('recycle');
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
