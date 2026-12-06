export interface ChoreIconOption {
  readonly id: string;
  readonly label: string;
  readonly viewBox?: string;
  readonly paths: readonly string[];
}

export type ResolvedChoreIcon =
  | { readonly kind: 'svg'; readonly option: ChoreIconOption }
  | { readonly kind: 'emoji'; readonly value: string };

export const FALLBACK_CHORE_EMOJI = '✨';

export const DEFAULT_CHORE_ICONS: readonly ChoreIconOption[] = [
  {
    id: 'bed',
    label: 'Make bed',
    viewBox: '0 0 24 24',
    paths: [
      'M3 18v-8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v8',
      'M3 14h18',
      'M7 10h3a1 1 0 0 1 1 1v3H6v-3a1 1 0 0 1 1-1z'
    ]
  },
  {
    id: 'sparkles',
    label: 'Tidy up',
    viewBox: '0 0 24 24',
    paths: [
      'M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z',
      'M19 16l.8 1.9L21.7 18.7l-1.9.8L19 21.4l-.8-1.9-1.9-.8 1.9-.8L19 16z'
    ]
  },
  {
    id: 'dishes',
    label: 'Dishes',
    viewBox: '0 0 24 24',
    paths: ['M4 12h16', 'M6 12a6 6 0 0 0 12 0', 'M9 19h6', 'M12 18v1']
  },
  {
    id: 'trash',
    label: 'Take out trash',
    viewBox: '0 0 24 24',
    paths: [
      'M4 7h16',
      'M9 7V4h6v3',
      'M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13',
      'M10 11v6',
      'M14 11v6'
    ]
  },
  {
    id: 'laundry',
    label: 'Laundry',
    viewBox: '0 0 24 24',
    paths: ['M8 4l2 2h4l2-2 4 3-2 4-2-1v10H8V10l-2 1-2-4 4-3z']
  },
  {
    id: 'pet',
    label: 'Feed pet',
    viewBox: '0 0 24 24',
    paths: [
      'M12 13c-2.8 0-5 2-5 4.2C7 19 8.6 20 12 20s5-1 5-2.8C17 15 14.8 13 12 13z',
      'M7.5 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
      'M16.5 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
      'M10.5 7.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
      'M13.5 7.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z'
    ]
  },
  {
    id: 'book',
    label: 'Homework & reading',
    viewBox: '0 0 24 24',
    paths: [
      'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22V5.5z',
      'M4 19.5A2.5 2.5 0 0 1 6.5 17H20'
    ]
  },
  {
    id: 'broom',
    label: 'Sweep floor',
    viewBox: '0 0 24 24',
    paths: ['M18 3l-8 8', 'M7 11l6 6', 'M5 13l-2 6 6 2 6-2-2-6-8 0z']
  },
  {
    id: 'table',
    label: 'Set table',
    viewBox: '0 0 24 24',
    paths: ['M3 10h18', 'M5 10v9', 'M19 10v9', 'M9 6h6']
  },
  {
    id: 'plant',
    label: 'Water plants',
    viewBox: '0 0 24 24',
    paths: [
      'M12 20v-8',
      'M12 12c0-4 3-7 7-7 0 4-3 7-7 7z',
      'M12 14c0-3.5-2.8-6-6.5-6 0 3.5 2.8 6 6.5 6z',
      'M8 20h8'
    ]
  },
  {
    id: 'toothbrush',
    label: 'Brush teeth',
    viewBox: '0 0 24 24',
    paths: ['M4 16l13-13', 'M14 6l3 3', 'M16 4l3 3', 'M3 17l4 4']
  },
  {
    id: 'star',
    label: 'Bonus chore',
    viewBox: '0 0 24 24',
    paths: ['M12 3l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.8 6.2 20.9l1.1-6.5L2.6 9.8l6.5-.9L12 3z']
  }
];

export const DEFAULT_QUICK_EMOJIS: readonly string[] = [
  '🧹',
  '🛏️',
  '🍽️',
  '🗑️',
  '🧺',
  '🐶',
  '📚',
  '🪴',
  '🪥',
  '🎒',
  '⚽',
  '⭐'
];

export function resolveChoreIcon(
  icon: string,
  options: readonly ChoreIconOption[] = DEFAULT_CHORE_ICONS
): ResolvedChoreIcon {
  const trimmed = icon.trim();
  if (trimmed.length === 0) {
    return { kind: 'emoji', value: FALLBACK_CHORE_EMOJI };
  }

  const matched = options.find((option) => option.id === trimmed);
  if (matched) {
    return { kind: 'svg', option: matched };
  }

  return { kind: 'emoji', value: trimmed };
}
