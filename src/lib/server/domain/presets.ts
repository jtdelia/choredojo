export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type ChoreMode = 'each' | 'race';
export type ChoreRepeat = 'daily' | 'weekdays' | 'weekends' | 'custom' | 'once';

export interface StarterHabitPreset {
  id: string;
  name: string;
  icon: string;
}

export interface StarterChorePreset {
  id: string;
  name: string;
  icon: string;
  rewardCents: number;
  repeat: Exclude<ChoreRepeat, 'once'>;
  days: readonly Weekday[];
  mode: ChoreMode;
}

export const STARTER_HABIT_PRESETS: readonly StarterHabitPreset[] = Object.freeze([
  Object.freeze({ id: 'make-bed', name: 'Make bed', icon: '🛏️' }),
  Object.freeze({ id: 'tidy-room', name: 'Tidy room', icon: '🧹' }),
  Object.freeze({ id: 'feed-pet', name: 'Feed pet', icon: '🐾' }),
  Object.freeze({ id: 'homework-reading', name: 'Homework or reading', icon: '📚' }),
  Object.freeze({ id: 'set-clear-table', name: 'Set or clear table', icon: '🍽️' }),
  Object.freeze({ id: 'put-away-laundry', name: 'Put away laundry', icon: '👕' }),
  Object.freeze({ id: 'take-out-trash', name: 'Take out trash', icon: '🗑️' }),
  Object.freeze({ id: 'dishwasher', name: 'Load or empty dishwasher', icon: '🫧' })
]);

export const STARTER_CHORE_PRESETS: readonly StarterChorePreset[] = Object.freeze([
  Object.freeze({
    id: 'wipe-counters',
    name: 'Wipe kitchen counters',
    icon: '🧽',
    rewardCents: 50,
    repeat: 'daily',
    days: Object.freeze([]),
    mode: 'each'
  }),
  Object.freeze({
    id: 'sweep-floor',
    name: 'Sweep kitchen floor',
    icon: '🧹',
    rewardCents: 75,
    repeat: 'daily',
    days: Object.freeze([]),
    mode: 'each'
  }),
  Object.freeze({
    id: 'walk-dog',
    name: 'Walk the dog',
    icon: '🐕',
    rewardCents: 100,
    repeat: 'daily',
    days: Object.freeze([]),
    mode: 'each'
  }),
  Object.freeze({
    id: 'pack-lunch',
    name: 'Pack school lunch',
    icon: '🥪',
    rewardCents: 50,
    repeat: 'weekdays',
    days: Object.freeze([]),
    mode: 'each'
  }),
  Object.freeze({
    id: 'vacuum-living-room',
    name: 'Vacuum living room',
    icon: '🌀',
    rewardCents: 100,
    repeat: 'weekends',
    days: Object.freeze([]),
    mode: 'each'
  }),
  Object.freeze({
    id: 'water-plants',
    name: 'Water plants',
    icon: '🪴',
    rewardCents: 50,
    repeat: 'weekends',
    days: Object.freeze([]),
    mode: 'each'
  }),
  Object.freeze({
    id: 'fold-towels',
    name: 'Fold towels',
    icon: '🧺',
    rewardCents: 75,
    repeat: 'weekends',
    days: Object.freeze([]),
    mode: 'each'
  }),
  Object.freeze({
    id: 'take-out-recycling',
    name: 'Take out recycling',
    icon: '♻️',
    rewardCents: 50,
    repeat: 'weekends',
    days: Object.freeze([]),
    mode: 'each'
  })
]);

const HABIT_PRESETS_BY_ID = new Map<string, StarterHabitPreset>(
  STARTER_HABIT_PRESETS.map((preset) => [preset.id, preset])
);

const CHORE_PRESETS_BY_ID = new Map<string, StarterChorePreset>(
  STARTER_CHORE_PRESETS.map((preset) => [preset.id, preset])
);

export function getStarterHabitPreset(id: string): StarterHabitPreset | undefined {
  return HABIT_PRESETS_BY_ID.get(id);
}

export function getStarterChorePreset(id: string): StarterChorePreset | undefined {
  return CHORE_PRESETS_BY_ID.get(id);
}
