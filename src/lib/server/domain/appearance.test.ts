import { describe, expect, it } from 'vitest';
import {
  ACCENT_COLOR_IDS,
  ACCENT_PALETTE,
  assertValidAccentColor,
  assertValidAvatar,
  DEFAULT_ACCENT_COLOR,
  defaultAvatarFromName,
  getAccentColor,
  isValidAccentColor,
  isValidAvatar
} from './appearance';

function hexToRgb(hex: string): [number, number, number] {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('curated accent color palette', () => {
  it('provides at least 8 curated accent colors including the default', () => {
    expect(ACCENT_COLOR_IDS.length).toBeGreaterThanOrEqual(8);
    expect(ACCENT_PALETTE).toHaveLength(ACCENT_COLOR_IDS.length);
    expect(isValidAccentColor(DEFAULT_ACCENT_COLOR)).toBe(true);
    expect(assertValidAccentColor(DEFAULT_ACCENT_COLOR)).toBe(DEFAULT_ACCENT_COLOR);
  });

  it('rejects unknown accent color IDs', () => {
    expect(isValidAccentColor('neon-puke')).toBe(false);
    expect(isValidAccentColor('#ff0000')).toBe(false);
    expect(() => assertValidAccentColor('neon-puke')).toThrow(RangeError);
  });

  it('meets WCAG 2.2 AA (>= 4.5:1) contrast for all light and dark token pairs', () => {
    const LIGHT_SURFACE = '#ffffff';
    const DARK_SURFACE = '#1b1d21';

    for (const id of ACCENT_COLOR_IDS) {
      const def = getAccentColor(id);

      // Light mode: text on accent button, accent text on surface, strong accent text on soft surface
      expect(
        contrastRatio(def.light.onAccent, def.light.accent),
        `${id} light onAccent/accent`
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(def.light.accent, LIGHT_SURFACE),
        `${id} light accent/surface`
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(def.light.accentStrong, def.light.accentSoft),
        `${id} light accentStrong/accentSoft`
      ).toBeGreaterThanOrEqual(4.5);

      // Dark mode: text on accent button, accent text on surface, strong accent text on soft surface
      expect(
        contrastRatio(def.dark.onAccent, def.dark.accent),
        `${id} dark onAccent/accent`
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(def.dark.accent, DARK_SURFACE),
        `${id} dark accent/surface`
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(def.dark.accentStrong, def.dark.accentSoft),
        `${id} dark accentStrong/accentSoft`
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('avatar validation', () => {
  it('accepts a single letter initial or a single emoji (including ZWJ and variation selectors)', () => {
    for (const good of ['A', 'z', 'É', '🌟', '🦖', '❤️', '🧑‍🚀', '⚽', '🐶']) {
      expect(isValidAvatar(good), `expected "${good}" to be valid`).toBe(true);
      expect(assertValidAvatar(good)).toBe(good);
    }
    expect(assertValidAvatar('  M  ')).toBe('M');
  });

  it('rejects empty strings, multi-character initials, multiple emojis, digits, and punctuation', () => {
    for (const bad of ['', '   ', 'AB', 'Alex', '🐶🐱', '1', '!', 'A🌟', '<script>']) {
      expect(isValidAvatar(bad), `expected "${bad}" to be invalid`).toBe(false);
      expect(() => assertValidAvatar(bad)).toThrow(RangeError);
    }
  });

  it('derives a valid default initial avatar from a member name', () => {
    expect(defaultAvatarFromName('riley')).toBe('R');
    expect(defaultAvatarFromName('  Alex ')).toBe('A');
    expect(defaultAvatarFromName('123')).toBe('⭐');
    expect(defaultAvatarFromName('')).toBe('⭐');
  });
});
