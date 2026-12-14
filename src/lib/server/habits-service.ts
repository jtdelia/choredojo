import {
  MAX_HABITS_PER_KID,
  STARTER_HABIT_PRESETS,
  toLocalDay,
  validateHabitInput,
  validateKidHabitIds,
  type Clock,
  type LocalDay
} from './domain';
import { mapStoreError, type KidSummary, type ParentAccessContext } from './core-loop-service';
import type {
  FamilyServiceErrorCode,
  FamilyServiceStore,
  MemberView,
  SessionContext
} from './family-service';
import type { FamilyStore, HabitRecord, MemberRecord } from './store';

export interface CreateFamilyHabitInput {
  name: string;
  icon: string;
}

export interface ParentHabitItemView {
  id: string;
  name: string;
  icon: string;
  starter: boolean;
  assignedKidIds: string[];
}

export interface ParentKidHabitsView {
  kid: KidSummary;
  habitIds: string[];
  habits: ParentHabitItemView[];
  count: number;
  maxHabits: number;
}

export interface ParentHabitsViewOptions {
  kidId?: string;
}

export interface ParentHabitsView {
  today: LocalDay;
  maxHabitsPerKid: number;
  selectedKidId: string | null;
  kids: KidSummary[];
  pool: ParentHabitItemView[];
  kidHabits: ParentKidHabitsView[];
}

export interface ChorePrefillHabitView {
  id: string;
  name: string;
  icon: string;
  kidId: string | null;
  kidName: string | null;
}

export interface HabitsRuntimeContext {
  store: FamilyServiceStore;
  clock: Clock;
  createError: (code: FamilyServiceErrorCode, message: string) => Error;
  requireStoreMethod: <K extends keyof FamilyStore>(method: K) => NonNullable<FamilyStore[K]>;
  requireParentAccess: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<ParentAccessContext>;
  toMemberView: (record: MemberRecord, now: Date) => MemberView;
}

export interface HabitsServiceMethods {
  listFamilyHabits(
    session: SessionContext | null | undefined,
    options?: { includeArchived?: boolean }
  ): Promise<HabitRecord[]>;
  getParentHabitsView(
    session: SessionContext | null | undefined,
    options?: ParentHabitsViewOptions
  ): Promise<ParentHabitsView>;
  createHabit(
    session: SessionContext | null | undefined,
    input: CreateFamilyHabitInput
  ): Promise<HabitRecord>;
  archiveHabit(session: SessionContext | null | undefined, habitId: string): Promise<HabitRecord>;
  setKidHabits(
    session: SessionContext | null | undefined,
    kidId: string,
    habitIds: readonly string[]
  ): Promise<MemberView>;
  getHabitForChorePrefill(
    session: SessionContext | null | undefined,
    habitId: string,
    kidId?: string
  ): Promise<ChorePrefillHabitView | null>;
}

const STARTER_ORDER_BY_ID = new Map<string, number>(
  STARTER_HABIT_PRESETS.map((preset, index) => [preset.id, index])
);
const STARTER_ORDER_BY_NAME = new Map<string, number>(
  STARTER_HABIT_PRESETS.map((preset, index) => [preset.name.trim().toLowerCase(), index])
);

function starterRank(habit: HabitRecord): number | null {
  const byId = STARTER_ORDER_BY_ID.get(habit.id);
  if (byId !== undefined) {
    return byId;
  }
  if (habit.starter) {
    const byName = STARTER_ORDER_BY_NAME.get(habit.name.trim().toLowerCase());
    if (byName !== undefined) {
      return byName;
    }
  }
  return null;
}

function sortHabits(a: HabitRecord, b: HabitRecord): number {
  const rankA = starterRank(a);
  const rankB = starterRank(b);
  if (rankA !== null && rankB !== null) {
    return rankA - rankB;
  }
  if (rankA !== null) {
    return -1;
  }
  if (rankB !== null) {
    return 1;
  }
  return a.name.localeCompare(b.name, 'en-US') || a.id.localeCompare(b.id);
}

function hasMissingStarterHabits(existing: readonly HabitRecord[]): boolean {
  const ids = new Set(existing.map((habit) => habit.id));
  const starterNames = new Set(
    existing.filter((habit) => habit.starter).map((habit) => habit.name.trim().toLowerCase())
  );
  for (const preset of STARTER_HABIT_PRESETS) {
    if (!ids.has(preset.id) && !starterNames.has(preset.name.trim().toLowerCase())) {
      return true;
    }
  }
  return false;
}

function toKidSummary(member: MemberRecord): KidSummary {
  return {
    id: member.id,
    name: member.name,
    color: member.color,
    avatar: member.avatar
  };
}

function requireNonEmptyId(
  value: string,
  label: string,
  createError: (code: FamilyServiceErrorCode, message: string) => Error
): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed.length === 0) {
    throw createError('validation_error', `${label} is required.`);
  }
  return trimmed;
}

export function createHabitsMethods(ctx: HabitsRuntimeContext): HabitsServiceMethods {
  async function loadAllHabitsWithStarters(): Promise<HabitRecord[]> {
    const listHabits = ctx.requireStoreMethod('listHabits');
    const existing = await listHabits({ includeArchived: true });
    if (!hasMissingStarterHabits(existing)) {
      return existing;
    }
    const ensureStarterHabits = ctx.requireStoreMethod('ensureStarterHabits');
    try {
      return await ensureStarterHabits(STARTER_HABIT_PRESETS);
    } catch (error) {
      throw mapStoreError(error, ctx.createError);
    }
  }

  return {
    async listFamilyHabits(
      session: SessionContext | null | undefined,
      options: { includeArchived?: boolean } = {}
    ): Promise<HabitRecord[]> {
      const now = ctx.clock.now();
      await ctx.requireParentAccess(session, now);

      const allHabits = await loadAllHabitsWithStarters();
      const filtered =
        options.includeArchived === true
          ? allHabits
          : allHabits.filter((habit) => habit.archivedAt === undefined);
      return [...filtered].sort(sortHabits);
    },

    async getParentHabitsView(
      session: SessionContext | null | undefined,
      options: ParentHabitsViewOptions = {}
    ): Promise<ParentHabitsView> {
      const now = ctx.clock.now();
      const { family } = await ctx.requireParentAccess(session, now);
      const today = toLocalDay(now, family.timezone);

      const listMembers = ctx.requireStoreMethod('listMembers');
      const [activeMembers, allHabits] = await Promise.all([
        listMembers({ includeArchived: false }),
        loadAllHabitsWithStarters()
      ]);

      const activeKids = activeMembers
        .filter((member) => member.role === 'kid')
        .sort((a, b) => a.name.localeCompare(b.name, 'en-US') || a.id.localeCompare(b.id));
      const kids = activeKids.map(toKidSummary);

      const activeHabits = allHabits
        .filter((habit) => habit.archivedAt === undefined)
        .sort(sortHabits);

      const assignedKidsByHabit = new Map<string, string[]>();
      for (const kid of activeKids) {
        for (const habitId of kid.habitIds) {
          const list = assignedKidsByHabit.get(habitId);
          if (list) {
            list.push(kid.id);
          } else {
            assignedKidsByHabit.set(habitId, [kid.id]);
          }
        }
      }

      const pool: ParentHabitItemView[] = activeHabits.map((habit) => ({
        id: habit.id,
        name: habit.name,
        icon: habit.icon,
        starter: habit.starter,
        assignedKidIds: assignedKidsByHabit.get(habit.id) ?? []
      }));
      const poolById = new Map<string, ParentHabitItemView>(pool.map((habit) => [habit.id, habit]));

      const kidHabits: ParentKidHabitsView[] = activeKids.map((kid) => {
        const resolvedHabits: ParentHabitItemView[] = [];
        const resolvedIds: string[] = [];
        for (const habitId of kid.habitIds) {
          const item = poolById.get(habitId);
          if (item) {
            resolvedIds.push(item.id);
            resolvedHabits.push(item);
          }
        }
        return {
          kid: toKidSummary(kid),
          habitIds: resolvedIds,
          habits: resolvedHabits,
          count: resolvedIds.length,
          maxHabits: MAX_HABITS_PER_KID
        };
      });

      const requestedKidId =
        typeof options.kidId === 'string' && options.kidId.trim().length > 0
          ? options.kidId.trim()
          : null;
      const selectedKidId =
        requestedKidId && kids.some((kid) => kid.id === requestedKidId)
          ? requestedKidId
          : (kids[0]?.id ?? null);

      return {
        today,
        maxHabitsPerKid: MAX_HABITS_PER_KID,
        selectedKidId,
        kids,
        pool,
        kidHabits
      };
    },

    async createHabit(
      session: SessionContext | null | undefined,
      input: CreateFamilyHabitInput
    ): Promise<HabitRecord> {
      const now = ctx.clock.now();
      await ctx.requireParentAccess(session, now);

      let validated;
      try {
        validated = validateHabitInput(input);
      } catch (error) {
        throw ctx.createError(
          'validation_error',
          error instanceof Error ? error.message : 'Invalid habit details.'
        );
      }

      const createHabit = ctx.requireStoreMethod('createHabit');
      try {
        return await createHabit({
          name: validated.name,
          icon: validated.icon,
          starter: false
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async archiveHabit(
      session: SessionContext | null | undefined,
      habitId: string
    ): Promise<HabitRecord> {
      const now = ctx.clock.now();
      await ctx.requireParentAccess(session, now);
      const validHabitId = requireNonEmptyId(habitId, 'Habit ID', ctx.createError);

      const archiveHabit = ctx.requireStoreMethod('archiveHabit');
      try {
        return await archiveHabit(validHabitId, now.toISOString());
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async setKidHabits(
      session: SessionContext | null | undefined,
      kidId: string,
      habitIds: readonly string[]
    ): Promise<MemberView> {
      const now = ctx.clock.now();
      await ctx.requireParentAccess(session, now);
      const validKidId = requireNonEmptyId(kidId, 'Kid ID', ctx.createError);

      let normalizedHabitIds: string[];
      try {
        normalizedHabitIds = validateKidHabitIds(habitIds);
      } catch (error) {
        throw ctx.createError(
          'validation_error',
          error instanceof Error ? error.message : 'Invalid habit assignment.'
        );
      }

      const setKidHabits = ctx.requireStoreMethod('setKidHabits');
      try {
        const updated = await setKidHabits(validKidId, normalizedHabitIds);
        return ctx.toMemberView(updated, now);
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async getHabitForChorePrefill(
      session: SessionContext | null | undefined,
      habitId: string,
      kidId?: string
    ): Promise<ChorePrefillHabitView | null> {
      const now = ctx.clock.now();
      await ctx.requireParentAccess(session, now);

      const trimmedHabitId = typeof habitId === 'string' ? habitId.trim() : '';
      if (trimmedHabitId.length === 0) {
        return null;
      }

      const getHabit = ctx.requireStoreMethod('getHabit');
      const trimmedKidId =
        typeof kidId === 'string' && kidId.trim().length > 0 ? kidId.trim() : null;
      const getMember = trimmedKidId ? ctx.requireStoreMethod('getMember') : null;

      const [habit, member] = await Promise.all([
        getHabit(trimmedHabitId),
        trimmedKidId && getMember ? getMember(trimmedKidId) : Promise.resolve(null)
      ]);

      if (!habit || habit.archivedAt !== undefined) {
        return null;
      }

      const activeKid =
        member && member.role === 'kid' && member.archivedAt === undefined ? member : null;

      return {
        id: habit.id,
        name: habit.name,
        icon: habit.icon,
        kidId: activeKid?.id ?? null,
        kidName: activeKid?.name ?? null
      };
    }
  };
}
