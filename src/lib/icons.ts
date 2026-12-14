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
  'gift',
  'vacuum',
  'sponge',
  'spray',
  'bucket',
  'window',
  'dishwasher',
  'cooking',
  'lunchbox',
  'grocery',
  'water',
  'clothes',
  'shoes',
  'toys',
  'recycle',
  'lawn',
  'mail',
  'car',
  'bowl',
  'shower',
  'sun',
  'moon',
  'alarm',
  'backpack',
  'pencil',
  'music',
  'sports',
  'heart'
] as const;

export type CuratedIconId = (typeof CURATED_ICON_IDS)[number];

export interface CuratedIconDefinition {
  readonly id: CuratedIconId;
  readonly label: string;
  readonly viewBox: string;
  readonly paths: readonly string[];
}

export const DEFAULT_CHORE_ICON: CuratedIconId = 'sparkles';

function defineIcon(
  id: CuratedIconId,
  label: string,
  paths: readonly string[]
): CuratedIconDefinition {
  return Object.freeze({
    id,
    label,
    viewBox: '0 0 24 24',
    paths: Object.freeze([...paths])
  });
}

export const CURATED_ICONS: readonly CuratedIconDefinition[] = Object.freeze([
  // Original 13 v1 icons (stable IDs and labels)
  defineIcon('broom', 'Broom', [
    'M19 3 11 11',
    'M9 9 15 15',
    'M8.5 10.5 4 15c-1 1-1 3 1 4s3 2 4 1l4.5-4.5',
    'M6 17l3-3'
  ]),
  defineIcon('bed', 'Bed', [
    'M3 7v11',
    'M21 11v7',
    'M3 15h18',
    'M3 11h15a3 3 0 0 1 3 3v1',
    'M7 11V9a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2'
  ]),
  defineIcon('toothbrush', 'Toothbrush', [
    'M4 20 17 7',
    'M14.5 9.5 19 5a1.5 1.5 0 0 1 2.1 2.1l-4.5 4.5',
    'M13 5l2 2',
    'M15.5 3.5l2 2',
    'M11 7l2 2'
  ]),
  defineIcon('dishes', 'Dishes', [
    'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z',
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z'
  ]),
  defineIcon('pet', 'Pet', [
    'M12 13c-2.8 0-5 2.1-5 4.3 0 1.5 1.2 2.7 2.7 2.7 1 0 1.6-.4 2.3-.4s1.3.4 2.3.4c1.5 0 2.7-1.2 2.7-2.7 0-2.2-2.2-4.3-5-4.3Z',
    'M6.5 11.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z',
    'M10 8.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z',
    'M14 8.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z',
    'M17.5 11.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z'
  ]),
  defineIcon('book', 'Book', [
    'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z',
    'M4 18.5A2.5 2.5 0 0 1 6.5 16H20',
    'M8 7h8'
  ]),
  defineIcon('laundry', 'Laundry', ['M4 7 8 4h2a2 2 0 0 0 4 0h2l4 3-2 4-2-1v10H8V10l-2 1-2-4Z']),
  defineIcon('trash', 'Trash', [
    'M4 7h16',
    'M9 7V4h6v3',
    'M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13',
    'M10 11v6',
    'M14 11v6'
  ]),
  defineIcon('sparkles', 'Sparkles', [
    'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z',
    'M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z',
    'M5 3l.6 1.4L7 5l-1.4.6L5 7l-.6-1.4L3 5l1.4-.6L5 3Z'
  ]),
  defineIcon('plant', 'Plant', [
    'M12 14V7',
    'M12 11c0-3.5 2.5-6 6-6 0 3.5-2.5 6-6 6Z',
    'M12 12c0-3-2.2-5-5.5-5 0 3 2.2 5 5.5 5Z',
    'M7 14h10l-1.2 6a1.5 1.5 0 0 1-1.5 1.2H9.7A1.5 1.5 0 0 1 8.2 20L7 14Z'
  ]),
  defineIcon('table', 'Table', ['M3 10h18', 'M5 10v9', 'M19 10v9', 'M9 6h6']),
  defineIcon('star', 'Star', [
    'M12 3l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.8 6.2 20.9l1.1-6.5-4.7-4.6 6.5-.9L12 3Z'
  ]),
  defineIcon('gift', 'Gift', [
    'M3 8h18v4H3V8Z',
    'M5 12h14v9H5v-9Z',
    'M12 8v13',
    'M12 8H8.5a2.5 2.5 0 1 1 0-5C11 3 12 8 12 8Z',
    'M12 8h3.5a2.5 2.5 0 1 0 0-5C13 3 12 8 12 8Z'
  ]),

  // Expanded Phase 6 household, chore, and daily habit icons (27 more = 40 total)
  defineIcon('vacuum', 'Vacuum', [
    'M15 4h2a2 2 0 0 1 2 2v12',
    'M11 10a4 4 0 0 1 8 0v8H7v-4a4 4 0 0 1 4-4Z',
    'M5 20h14',
    'M9 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z'
  ]),
  defineIcon('sponge', 'Sponge', [
    'M4 10a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-4Z',
    'M8.5 11.5h.01',
    'M12 10.5h.01',
    'M15.5 12.5h.01',
    'M10.5 14h.01'
  ]),
  defineIcon('spray', 'Spray bottle', [
    'M9 4h6v3H9V4Z',
    'M15 5h3l2 2',
    'M10 7h4l3 4v8a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-8l3-4Z',
    'M7 13h10'
  ]),
  defineIcon('bucket', 'Mop bucket', [
    'M5 9h14l-1.5 10a2 2 0 0 1-2 1.7H8.5a2 2 0 0 1-2-1.7L5 9Z',
    'M7 9a5 5 0 0 1 10 0',
    'M8 14c1.3 1 2.7 1 4 0s2.7-1 4 0'
  ]),
  defineIcon('window', 'Windows', ['M4 4h16v16H4V4Z', 'M12 4v16', 'M4 12h16', 'M7 7l2 2']),
  defineIcon('dishwasher', 'Dishwasher', [
    'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z',
    'M3 8h18',
    'M7 5.5h2',
    'M15 5.5h2',
    'M8 16a4 4 0 0 1 8 0H8Z'
  ]),
  defineIcon('cooking', 'Cooking', [
    'M4 11h16',
    'M6 11v6a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3v-6',
    'M2 11h2',
    'M20 11h2',
    'M9 7V5',
    'M12 7V4',
    'M15 7V5'
  ]),
  defineIcon('lunchbox', 'Lunchbox', [
    'M4 9a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9Z',
    'M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2',
    'M4 13h16',
    'M10 13v2h4v-2'
  ]),
  defineIcon('grocery', 'Groceries', [
    'M5 10h14l-1.5 9a2 2 0 0 1-2 1.7H8.5a2 2 0 0 1-2-1.7L5 10Z',
    'M9 10l2-5',
    'M15 10l-2-5',
    'M10 14v3',
    'M14 14v3'
  ]),
  defineIcon('water', 'Water', [
    'M12 3.5C12 3.5 6 10.2 6 14.5a6 6 0 1 0 12 0C18 10.2 12 3.5 12 3.5Z',
    'M9.5 15a2.5 2.5 0 0 0 2.5 2.5'
  ]),
  defineIcon('clothes', 'Hanger', [
    'M12 6a2 2 0 1 1 2 2c0 1-2 1.5-2 2.5',
    'M12 10.5 3.8 16a1.5 1.5 0 0 0 .8 2.8h14.8a1.5 1.5 0 0 0 .8-2.8L12 10.5Z'
  ]),
  defineIcon('shoes', 'Shoes', [
    'M4 15v2a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-1a3 3 0 0 0-3-3h-3l-2.5-3.5A2 2 0 0 0 10.8 9H7a3 3 0 0 0-3 3v3Z',
    'M4 16h17'
  ]),
  defineIcon('toys', 'Toys', ['M4 13h7v7H4v-7Z', 'M13 13h7v7h-7v-7Z', 'M8.5 4h7v7h-7V4Z']),
  defineIcon('recycle', 'Recycle', [
    'M7 19H4.8a1.5 1.5 0 0 1-1.3-2.2L6.5 11.5',
    'M14 4.8a1.5 1.5 0 0 0-2.6 0L8.8 9.2',
    'M17.5 11.5l2.7 4.7a1.5 1.5 0 0 1-1.3 2.3H14',
    'M14 19l-2-2 2-2',
    'M15.3 8.8 14 11l2.4.3',
    'M6.2 14.2 6.5 11.5 4 12.6'
  ]),
  defineIcon('lawn', 'Yard work', [
    'M3 19h18',
    'M6 19c0-4 2-7 5-8',
    'M12 19c0-5 2-9 5-11',
    'M16 19c0-3 1.5-5.5 3.5-7',
    'M9 19c-.5-3-2-5.5-4.5-7'
  ]),
  defineIcon('mail', 'Mail', [
    'M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z',
    'M2.5 8.5 12 14l9.5-5.5'
  ]),
  defineIcon('car', 'Wash car', [
    'M5 12l2-4.5A2 2 0 0 1 8.8 6h6.4a2 2 0 0 1 1.8 1.5L19 12',
    'M3 12h18v5a1 1 0 0 1-1 1h-1a2 2 0 0 1-4 0H9a2 2 0 0 1-4 0H4a1 1 0 0 1-1-1v-5Z',
    'M7 15h.01',
    'M17 15h.01'
  ]),
  defineIcon('bowl', 'Pet bowl', [
    'M5 13h14l1.5 6a1.5 1.5 0 0 1-1.5 1.8H5A1.5 1.5 0 0 1 3.5 19L5 13Z',
    'M7 13a5 3.5 0 0 1 10 0',
    'M9 17h6'
  ]),
  defineIcon('shower', 'Shower', [
    'M4 4h6a5 5 0 0 1 5 5v1H9V9a5 5 0 0 1 5-5',
    'M7 10h10',
    'M9 14v2',
    'M12 14v3',
    'M15 14v2',
    'M10.5 19v1.5',
    'M13.5 19v1.5'
  ]),
  defineIcon('sun', 'Morning', [
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
    'M12 3v2',
    'M12 19v2',
    'M4.9 4.9l1.4 1.4',
    'M17.7 17.7l1.4 1.4',
    'M3 12h2',
    'M19 12h2',
    'M4.9 19.1l1.4-1.4',
    'M17.7 6.3l1.4-1.4'
  ]),
  defineIcon('moon', 'Bedtime', ['M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z']),
  defineIcon('alarm', 'On time', [
    'M12 6a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z',
    'M12 9.5V13l2.5 1.5',
    'M5 4 3 6',
    'M19 4l2 2',
    'M7 19l-1.5 2',
    'M17 19l1.5 2'
  ]),
  defineIcon('backpack', 'Backpack', [
    'M6 10a6 6 0 0 1 12 0v9a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-9Z',
    'M9 4h6v2H9V4Z',
    'M9 14h6v4H9v-4Z',
    'M6 11h12'
  ]),
  defineIcon('pencil', 'Homework', [
    'M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5Z',
    'M14 6l4 4'
  ]),
  defineIcon('music', 'Music', [
    'M9 18V6l11-2v12',
    'M6 18a3 2 0 1 0 6 0 3 2 0 0 0-6 0Z',
    'M14 16a3 2 0 1 0 6 0 3 2 0 0 0-6 0Z'
  ]),
  defineIcon('sports', 'Sports', [
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z',
    'M12 3v18',
    'M3 12h18',
    'M5.6 6.2a12 12 0 0 1 0 11.6',
    'M18.4 6.2a12 12 0 0 0 0 11.6'
  ]),
  defineIcon('heart', 'Helping', [
    'M12 20.5s-7.5-4.7-9-9.2A5 5 0 0 1 12 6.8a5 5 0 0 1 9 4.5c-1.5 4.5-9 9.2-9 9.2Z'
  ])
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
