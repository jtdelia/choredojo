export const ACCENT_COLOR_IDS = [
  'ember',
  'ocean',
  'forest',
  'berry',
  'rose',
  'teal',
  'amber',
  'indigo'
] as const;

export type AccentColorId = (typeof ACCENT_COLOR_IDS)[number];

export interface AccentTokens {
  accent: string;
  accentStrong: string;
  accentSoft: string;
  onAccent: string;
}

export interface AccentColorDefinition {
  id: AccentColorId;
  label: string;
  light: AccentTokens;
  dark: AccentTokens;
}

export const DEFAULT_ACCENT_COLOR: AccentColorId = 'ember';

export const ACCENT_PALETTE: readonly AccentColorDefinition[] = Object.freeze([
  Object.freeze({
    id: 'ember',
    label: 'Ember',
    light: Object.freeze({
      accent: '#c2410c',
      accentStrong: '#9a3412',
      accentSoft: '#ffedd5',
      onAccent: '#ffffff'
    }),
    dark: Object.freeze({
      accent: '#f97316',
      accentStrong: '#fb923c',
      accentSoft: '#3b2212',
      onAccent: '#111214'
    })
  }),
  Object.freeze({
    id: 'ocean',
    label: 'Ocean',
    light: Object.freeze({
      accent: '#1d4ed8',
      accentStrong: '#1e3a8a',
      accentSoft: '#dbeafe',
      onAccent: '#ffffff'
    }),
    dark: Object.freeze({
      accent: '#60a5fa',
      accentStrong: '#93c5fd',
      accentSoft: '#172554',
      onAccent: '#111214'
    })
  }),
  Object.freeze({
    id: 'forest',
    label: 'Forest',
    light: Object.freeze({
      accent: '#15803d',
      accentStrong: '#166534',
      accentSoft: '#dcfce7',
      onAccent: '#ffffff'
    }),
    dark: Object.freeze({
      accent: '#4ade80',
      accentStrong: '#86efac',
      accentSoft: '#122b1d',
      onAccent: '#111214'
    })
  }),
  Object.freeze({
    id: 'berry',
    label: 'Berry',
    light: Object.freeze({
      accent: '#6d28d9',
      accentStrong: '#5b21b6',
      accentSoft: '#ede9fe',
      onAccent: '#ffffff'
    }),
    dark: Object.freeze({
      accent: '#a78bfa',
      accentStrong: '#c4b5fd',
      accentSoft: '#2e1065',
      onAccent: '#111214'
    })
  }),
  Object.freeze({
    id: 'rose',
    label: 'Rose',
    light: Object.freeze({
      accent: '#be123c',
      accentStrong: '#9f1239',
      accentSoft: '#ffe4e6',
      onAccent: '#ffffff'
    }),
    dark: Object.freeze({
      accent: '#fb7185',
      accentStrong: '#fda4af',
      accentSoft: '#4c0519',
      onAccent: '#111214'
    })
  }),
  Object.freeze({
    id: 'teal',
    label: 'Teal',
    light: Object.freeze({
      accent: '#0f766e',
      accentStrong: '#115e59',
      accentSoft: '#ccfbf1',
      onAccent: '#ffffff'
    }),
    dark: Object.freeze({
      accent: '#2dd4bf',
      accentStrong: '#5eead4',
      accentSoft: '#134e4a',
      onAccent: '#111214'
    })
  }),
  Object.freeze({
    id: 'amber',
    label: 'Amber',
    light: Object.freeze({
      accent: '#a16207',
      accentStrong: '#854d0e',
      accentSoft: '#fef9c3',
      onAccent: '#ffffff'
    }),
    dark: Object.freeze({
      accent: '#facc15',
      accentStrong: '#fde047',
      accentSoft: '#422006',
      onAccent: '#111214'
    })
  }),
  Object.freeze({
    id: 'indigo',
    label: 'Indigo',
    light: Object.freeze({
      accent: '#4338ca',
      accentStrong: '#3730a3',
      accentSoft: '#e0e7ff',
      onAccent: '#ffffff'
    }),
    dark: Object.freeze({
      accent: '#818cf8',
      accentStrong: '#a5b4fc',
      accentSoft: '#1e1b4b',
      onAccent: '#111214'
    })
  })
]);

const PALETTE_BY_ID = new Map<AccentColorId, AccentColorDefinition>(
  ACCENT_PALETTE.map((entry) => [entry.id, entry])
);

const graphemeSegmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
const SINGLE_LETTER_PATTERN = /^\p{L}$/u;
const EMOJI_PATTERN = /\p{Extended_Pictographic}/u;

export function isValidAccentColor(color: string): color is AccentColorId {
  return PALETTE_BY_ID.has(color as AccentColorId);
}

export function assertValidAccentColor(color: string): AccentColorId {
  if (!isValidAccentColor(color)) {
    throw new RangeError(
      `Invalid accent color "${String(color)}". Expected one of: ${ACCENT_COLOR_IDS.join(', ')}.`
    );
  }
  return color;
}

export function getAccentColor(color: AccentColorId): AccentColorDefinition {
  const found = PALETTE_BY_ID.get(color);
  if (!found) {
    throw new RangeError(`Unknown accent color "${String(color)}".`);
  }
  return found;
}

export function isValidAvatar(avatar: string): boolean {
  if (typeof avatar !== 'string') {
    return false;
  }

  const trimmed = avatar.trim();
  if (trimmed.length === 0) {
    return false;
  }

  const graphemes = Array.from(graphemeSegmenter.segment(trimmed), (part) => part.segment);
  if (graphemes.length !== 1) {
    return false;
  }

  const grapheme = graphemes[0];
  return SINGLE_LETTER_PATTERN.test(grapheme) || EMOJI_PATTERN.test(grapheme);
}

export function assertValidAvatar(avatar: string): string {
  if (!isValidAvatar(avatar)) {
    throw new RangeError('Avatar must be a single emoji or a single letter initial.');
  }
  return avatar.trim();
}

export function defaultAvatarFromName(name: string): string {
  const trimmed = name.trim();
  for (const part of graphemeSegmenter.segment(trimmed)) {
    const char = part.segment;
    if (SINGLE_LETTER_PATTERN.test(char)) {
      return char.toLocaleUpperCase('en-US');
    }
    break;
  }
  return '⭐';
}
