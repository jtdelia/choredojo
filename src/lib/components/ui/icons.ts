import { CURATED_ICONS } from '$lib/icons';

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

export const DEFAULT_CHORE_ICONS: readonly ChoreIconOption[] = CURATED_ICONS;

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
