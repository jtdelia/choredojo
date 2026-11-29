export const CURATED_ICON_IDS = [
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

export type CuratedIconId = (typeof CURATED_ICON_IDS)[number];

export interface CuratedIconDefinition {
  readonly id: CuratedIconId;
  readonly label: string;
  readonly viewBox: string;
  readonly paths: readonly string[];
}

export const DEFAULT_CHORE_ICON: CuratedIconId = 'sparkles';

export const CURATED_ICONS: readonly CuratedIconDefinition[] = Object.freeze([
  Object.freeze({
    id: 'broom',
    label: 'Broom',
    viewBox: '0 0 24 24',
    paths: Object.freeze([
      'M19 3 11 11',
      'M9 9 15 15',
      'M8.5 10.5 4 15c-1 1-1 3 1 4s3 2 4 1l4.5-4.5',
      'M6 17l3-3'
    ])
  }),
  Object.freeze({
    id: 'bed',
    label: 'Bed',
    viewBox: '0 0 24 24',
    paths: Object.freeze([
      'M3 7v11',
      'M21 11v7',
      'M3 15h18',
      'M3 11h15a3 3 0 0 1 3 3v1',
      'M7 11V9a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2'
    ])
  }),
  Object.freeze({
    id: 'toothbrush',
    label: 'Toothbrush',
    viewBox: '0 0 24 24',
    paths: Object.freeze([
      'M4 20 17 7',
      'M14.5 9.5 19 5a1.5 1.5 0 0 1 2.1 2.1l-4.5 4.5',
      'M13 5l2 2',
      'M15.5 3.5l2 2',
      'M11 7l2 2'
    ])
  }),
  Object.freeze({
    id: 'dishes',
    label: 'Dishes',
    viewBox: '0 0 24 24',
    paths: Object.freeze([
      'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z',
      'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z'
    ])
  }),
  Object.freeze({
    id: 'pet',
    label: 'Pet',
    viewBox: '0 0 24 24',
    paths: Object.freeze([
      'M12 13c-2.8 0-5 2.1-5 4.3 0 1.5 1.2 2.7 2.7 2.7 1 0 1.6-.4 2.3-.4s1.3.4 2.3.4c1.5 0 2.7-1.2 2.7-2.7 0-2.2-2.2-4.3-5-4.3Z',
      'M6.5 11.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z',
      'M10 8.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z',
      'M14 8.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z',
      'M17.5 11.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z'
    ])
  }),
  Object.freeze({
    id: 'book',
    label: 'Book',
    viewBox: '0 0 24 24',
    paths: Object.freeze([
      'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z',
      'M4 18.5A2.5 2.5 0 0 1 6.5 16H20',
      'M8 7h8'
    ])
  }),
  Object.freeze({
    id: 'laundry',
    label: 'Laundry',
    viewBox: '0 0 24 24',
    paths: Object.freeze(['M4 7 8 4h2a2 2 0 0 0 4 0h2l4 3-2 4-2-1v10H8V10l-2 1-2-4Z'])
  }),
  Object.freeze({
    id: 'trash',
    label: 'Trash',
    viewBox: '0 0 24 24',
    paths: Object.freeze([
      'M4 7h16',
      'M9 7V4h6v3',
      'M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13',
      'M10 11v6',
      'M14 11v6'
    ])
  }),
  Object.freeze({
    id: 'sparkles',
    label: 'Sparkles',
    viewBox: '0 0 24 24',
    paths: Object.freeze([
      'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z',
      'M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z',
      'M5 3l.6 1.4L7 5l-1.4.6L5 7l-.6-1.4L3 5l1.4-.6L5 3Z'
    ])
  }),
  Object.freeze({
    id: 'plant',
    label: 'Plant',
    viewBox: '0 0 24 24',
    paths: Object.freeze([
      'M12 14V7',
      'M12 11c0-3.5 2.5-6 6-6 0 3.5-2.5 6-6 6Z',
      'M12 12c0-3-2.2-5-5.5-5 0 3 2.2 5 5.5 5Z',
      'M7 14h10l-1.2 6a1.5 1.5 0 0 1-1.5 1.2H9.7A1.5 1.5 0 0 1 8.2 20L7 14Z'
    ])
  }),
  Object.freeze({
    id: 'table',
    label: 'Table',
    viewBox: '0 0 24 24',
    paths: Object.freeze(['M3 10h18', 'M5 10v9', 'M19 10v9', 'M9 6h6'])
  }),
  Object.freeze({
    id: 'star',
    label: 'Star',
    viewBox: '0 0 24 24',
    paths: Object.freeze([
      'M12 3l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.8 6.2 20.9l1.1-6.5-4.7-4.6 6.5-.9L12 3Z'
    ])
  }),
  Object.freeze({
    id: 'gift',
    label: 'Gift',
    viewBox: '0 0 24 24',
    paths: Object.freeze([
      'M3 8h18v4H3V8Z',
      'M5 12h14v9H5v-9Z',
      'M12 8v13',
      'M12 8H8.5a2.5 2.5 0 1 1 0-5C11 3 12 8 12 8Z',
      'M12 8h3.5a2.5 2.5 0 1 0 0-5C13 3 12 8 12 8Z'
    ])
  })
]);

const ICONS_BY_ID = new Map<CuratedIconId, CuratedIconDefinition>(
  CURATED_ICONS.map((icon) => [icon.id, icon])
);

const graphemeSegmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
const EXTENDED_PICTOGRAPHIC_PATTERN = /\p{Extended_Pictographic}/u;
const FLAG_SEQUENCE_PATTERN = /^\p{Regional_Indicator}{2}$/u;
const KEYCAP_EMOJI_PATTERN = /^[0-9#*]\uFE0F?\u20E3$/u;

export type ClassifiedIcon =
  | { kind: 'curated'; icon: CuratedIconDefinition }
  | { kind: 'emoji'; emoji: string }
  | { kind: 'invalid' };

export type ResolvedIcon =
  { kind: 'curated'; icon: CuratedIconDefinition } | { kind: 'emoji'; emoji: string };

export function isCuratedIconId(value: string): value is CuratedIconId {
  return typeof value === 'string' && ICONS_BY_ID.has(value as CuratedIconId);
}

export function getCuratedIcon(id: string): CuratedIconDefinition | undefined {
  if (typeof id !== 'string') {
    return undefined;
  }
  return ICONS_BY_ID.get(id as CuratedIconId);
}

export function isSingleEmoji(value: string): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return false;
  }

  const graphemes = Array.from(graphemeSegmenter.segment(trimmed), (part) => part.segment);
  if (graphemes.length !== 1) {
    return false;
  }

  const grapheme = graphemes[0];
  return (
    EXTENDED_PICTOGRAPHIC_PATTERN.test(grapheme) ||
    FLAG_SEQUENCE_PATTERN.test(grapheme) ||
    KEYCAP_EMOJI_PATTERN.test(grapheme)
  );
}

export function isValidIcon(value: string): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return false;
  }
  return isCuratedIconId(trimmed) || isSingleEmoji(trimmed);
}

export function assertValidIcon(value: string): string {
  if (!isValidIcon(value)) {
    throw new RangeError('Icon must be a curated icon ID or a single emoji.');
  }
  return value.trim();
}

export function classifyIcon(value: string): ClassifiedIcon {
  if (typeof value !== 'string') {
    return { kind: 'invalid' };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { kind: 'invalid' };
  }
  const curated = ICONS_BY_ID.get(trimmed as CuratedIconId);
  if (curated) {
    return { kind: 'curated', icon: curated };
  }
  if (isSingleEmoji(trimmed)) {
    return { kind: 'emoji', emoji: trimmed };
  }
  return { kind: 'invalid' };
}

export function resolveIcon(
  value: string,
  fallbackId: CuratedIconId = DEFAULT_CHORE_ICON
): ResolvedIcon {
  const classified = classifyIcon(value);
  switch (classified.kind) {
    case 'curated':
      return classified;
    case 'emoji':
      return classified;
    case 'invalid': {
      const fallback = ICONS_BY_ID.get(fallbackId) ?? CURATED_ICONS[0];
      return { kind: 'curated', icon: fallback };
    }
    default: {
      const exhaustive: never = classified;
      throw new Error(`Unexpected icon classification: ${String(exhaustive)}`);
    }
  }
}
