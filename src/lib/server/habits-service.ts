import {
  classifyHabitWeekDate,
  getMondaySundayWeek,
  MAX_HABITS_PER_KID,
  parseLocalDay,
  STARTER_HABIT_PRESETS,
  toLocalDay,
  validateHabitInput,
  validateKidHabitIds,
  type Clock,
  type HabitWeekDay,
  type LocalDay,
  type WeekDayTemporalStatus
} from './domain';
import {
  mapStoreError,
  type ActiveKidAccessContext,
  type KidSummary,
  type ParentAccessContext
} from './core-loop-service';
import type {
  FamilyServiceErrorCode,
  FamilyServiceStore,
  MemberView,
  SessionContext
} from './family-service';
import type { DayRecord, FamilyStore, HabitCheckRecord, HabitRecord, MemberRecord } from './store';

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

export type ParentHabitWeekDayView = HabitWeekDay;

export interface ParentHabitWeekCellView {
  date: LocalDay;
  status: WeekDayTemporalStatus;
  editable: boolean;
  checked: boolean;
}

export interface ParentHabitWeekRowView {
  habitId: string;
  name: string;
  icon: string;
  cells: ParentHabitWeekCellView[];
}

export interface ParentKidHabitsView {
  kid: KidSummary;
  habitIds: string[];
  habits: ParentHabitItemView[];
  weekRows: ParentHabitWeekRowView[];
  count: number;
  maxHabits: number;
}

export interface ParentKidHabitWeekGridView {
  today: LocalDay;
  weekStart: LocalDay;
  weekEnd: LocalDay;
  weekDays: ParentHabitWeekDayView[];
  kid: KidSummary;
  rows: ParentHabitWeekRowView[];
}

export interface ParentHabitsViewOptions {
  kidId?: string;
}

export interface ParentHabitsView {
  today: LocalDay;
  weekStart: LocalDay;
  weekEnd: LocalDay;
  weekDays: ParentHabitWeekDayView[];
  maxHabitsPerKid: number;
  selectedKidId: string | null;
  kids: KidSummary[];
  pool: ParentHabitItemView[];
  kidHabits: ParentKidHabitsView[];
}

export interface ToggleHabitCheckResult {
  id: string;
  kidId: string;
  habitId: string;
  date: LocalDay;
  checked: boolean;
  changed: boolean;
  isPastDay: boolean;
  checkedAt?: string;
  checkedBy?: string;
}

export interface PastHabitCheckChangedEvent {
  kidId: string;
  habitId: string;
  date: LocalDay;
  checked: boolean;
  actorId: string;
  now: Date;
  timezone: string;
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
  requireActiveKidAccess: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<ActiveKidAccessContext>;
  toMemberView: (record: MemberRecord, now: Date) => MemberView;
  onPastHabitCheckChanged?: (event: PastHabitCheckChangedEvent) => Promise<void>;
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
  getParentHabitWeekGrid(
    session: SessionContext | null | undefined,
    kidId: string
  ): Promise<ParentKidHabitWeekGridView>;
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
  toggleKidHabitCheck(
    session: SessionContext | null | undefined,
    habitId: string,
    checked: boolean
  ): Promise<ToggleHabitCheckResult>;
  toggleParentHabitCheck(
    session: SessionContext | null | undefined,
    kidId: string,
    habitId: string,
    date: LocalDay,
    checked: boolean
  ): Promise<ToggleHabitCheckResult>;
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

function buildWeekRowsForKid(
  kidId: string,
  assignedHabits: readonly Pick<HabitRecord, 'id' | 'name' | 'icon'>[],
  weekDays: readonly ParentHabitWeekDayView[],
  checkedKeys: ReadonlySet<string>,
  frozenDayByDate?: ReadonlyMap<LocalDay, DayRecord>
): ParentHabitWeekRowView[] {
  return assignedHabits.map((habit) => ({
    habitId: habit.id,
    name: habit.name,
    icon: habit.icon,
    cells: weekDays.map((day) => {
      let editable = day.editable;
      if (editable && day.status === 'past' && frozenDayByDate) {
        const frozenDay = frozenDayByDate.get(day.date);
        if (frozenDay !== undefined) {
          editable = frozenDay.items.some(
            (item) => item.source === 'habit' && item.id === habit.id
          );
        }
      }
      return {
        date: day.date,
        status: day.status,
        editable,
        checked: checkedKeys.has(`${kidId}:${habit.id}:${day.date}`)
      };
    })
  }));
}

function buildCheckedKeySet(checks: readonly HabitCheckRecord[]): Set<string> {
  const keys = new Set<string>();
  for (const check of checks) {
    keys.add(`${check.kidId}:${check.habitId}:${check.date}`);
  }
  return keys;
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
      const weekDays = getMondaySundayWeek(today);
      const weekStart = weekDays[0].date;
      const weekEnd = weekDays[6].date;

      const listMembers = ctx.requireStoreMethod('listMembers');
      const listHabitChecksInRange = ctx.requireStoreMethod('listHabitChecksInRange');
      const [activeMembers, allHabits, weekChecks] = await Promise.all([
        listMembers({ includeArchived: false }),
        loadAllHabitsWithStarters(),
        listHabitChecksInRange(weekStart, weekEnd)
      ]);

      const checkedKeys = buildCheckedKeySet(weekChecks);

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

      const hasPastWeekDays = weekDays.some((day) => day.status === 'past');
      const listDayRecordsForKid =
        hasPastWeekDays && typeof ctx.store.listDayRecordsForKid === 'function'
          ? ctx.store.listDayRecordsForKid.bind(ctx.store)
          : null;
      const frozenDaysByKid = new Map<string, Map<LocalDay, DayRecord>>();
      if (listDayRecordsForKid && activeKids.length > 0) {
        const perKidDays = await Promise.all(
          activeKids.map((kid) =>
            listDayRecordsForKid(kid.id, { startDate: weekStart, endDate: weekEnd })
          )
        );
        for (let i = 0; i < activeKids.length; i += 1) {
          const dayMap = new Map<LocalDay, DayRecord>();
          for (const rec of perKidDays[i]) {
            dayMap.set(rec.date, rec);
          }
          frozenDaysByKid.set(activeKids[i].id, dayMap);
        }
      }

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
          weekRows: buildWeekRowsForKid(
            kid.id,
            resolvedHabits,
            weekDays,
            checkedKeys,
            frozenDaysByKid.get(kid.id)
          ),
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
        weekStart,
        weekEnd,
        weekDays,
        maxHabitsPerKid: MAX_HABITS_PER_KID,
        selectedKidId,
        kids,
        pool,
        kidHabits
      };
    },

    async getParentHabitWeekGrid(
      session: SessionContext | null | undefined,
      kidId: string
    ): Promise<ParentKidHabitWeekGridView> {
      const now = ctx.clock.now();
      const { family } = await ctx.requireParentAccess(session, now);
      const validKidId = requireNonEmptyId(kidId, 'Kid ID', ctx.createError);
      const today = toLocalDay(now, family.timezone);
      const weekDays = getMondaySundayWeek(today);
      const weekStart = weekDays[0].date;
      const weekEnd = weekDays[6].date;

      const getMember = ctx.requireStoreMethod('getMember');
      const listHabits = ctx.requireStoreMethod('listHabits');
      const listHabitChecksForKidInRange = ctx.requireStoreMethod('listHabitChecksForKidInRange');
      const hasPastWeekDays = weekDays.some((day) => day.status === 'past');
      const listDayRecordsForKid =
        hasPastWeekDays && typeof ctx.store.listDayRecordsForKid === 'function'
          ? ctx.store.listDayRecordsForKid.bind(ctx.store)
          : null;

      const [member, allHabits, weekChecks, weekDayRecords] = await Promise.all([
        getMember(validKidId),
        listHabits({ includeArchived: false }),
        listHabitChecksForKidInRange(validKidId, weekStart, weekEnd),
        listDayRecordsForKid
          ? listDayRecordsForKid(validKidId, { startDate: weekStart, endDate: weekEnd })
          : Promise.resolve<DayRecord[]>([])
      ]);

      if (!member) {
        throw ctx.createError('not_found', `Member "${validKidId}" does not exist.`);
      }
      if (member.role !== 'kid') {
        throw ctx.createError('conflict', `Member "${validKidId}" is not a kid.`);
      }
      if (member.archivedAt !== undefined) {
        throw ctx.createError('forbidden', `Kid "${validKidId}" is archived.`);
      }

      const habitById = new Map<string, HabitRecord>(allHabits.map((habit) => [habit.id, habit]));
      const assignedHabits: HabitRecord[] = [];
      for (const habitId of member.habitIds) {
        const habit = habitById.get(habitId);
        if (habit) {
          assignedHabits.push(habit);
        }
      }

      const frozenDayByDate = new Map<LocalDay, DayRecord>(
        weekDayRecords.map((rec) => [rec.date, rec])
      );
      const checkedKeys = buildCheckedKeySet(weekChecks);
      return {
        today,
        weekStart,
        weekEnd,
        weekDays,
        kid: toKidSummary(member),
        rows: buildWeekRowsForKid(member.id, assignedHabits, weekDays, checkedKeys, frozenDayByDate)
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

    async toggleKidHabitCheck(
      session: SessionContext | null | undefined,
      habitId: string,
      checked: boolean
    ): Promise<ToggleHabitCheckResult> {
      const now = ctx.clock.now();
      const { kid, today } = await ctx.requireActiveKidAccess(session, now);
      const validHabitId = requireNonEmptyId(habitId, 'Habit ID', ctx.createError);
      if (typeof checked !== 'boolean') {
        throw ctx.createError('validation_error', 'Habit checked state must be a boolean.');
      }

      const setHabitCheck = ctx.requireStoreMethod('setHabitCheck');
      try {
        const result = await setHabitCheck({
          kidId: kid.id,
          habitId: validHabitId,
          date: today,
          checked,
          checkedBy: kid.id,
          checkedAt: now.toISOString()
        });
        return {
          id: result.id,
          kidId: result.kidId,
          habitId: result.habitId,
          date: result.date,
          checked: result.checked,
          changed: result.changed,
          isPastDay: false,
          ...(result.record
            ? { checkedAt: result.record.checkedAt, checkedBy: result.record.checkedBy }
            : {})
        };
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }
    },

    async toggleParentHabitCheck(
      session: SessionContext | null | undefined,
      kidId: string,
      habitId: string,
      date: LocalDay,
      checked: boolean
    ): Promise<ToggleHabitCheckResult> {
      const now = ctx.clock.now();
      const { actor, family } = await ctx.requireParentAccess(session, now);
      const validKidId = requireNonEmptyId(kidId, 'Kid ID', ctx.createError);
      const validHabitId = requireNonEmptyId(habitId, 'Habit ID', ctx.createError);
      if (typeof checked !== 'boolean') {
        throw ctx.createError('validation_error', 'Habit checked state must be a boolean.');
      }

      let validDate: LocalDay;
      try {
        validDate = parseLocalDay(date);
      } catch {
        throw ctx.createError('validation_error', 'Date must be a valid local day (YYYY-MM-DD).');
      }

      const today = toLocalDay(now, family.timezone);
      const classification = classifyHabitWeekDate(validDate, today);
      if (!classification.inCurrentWeek) {
        throw ctx.createError(
          'validation_error',
          'Only days in the current Monday–Sunday week can be edited.'
        );
      }
      if (classification.status === 'future') {
        throw ctx.createError('validation_error', 'Future days cannot be checked.');
      }

      const isPastDay = classification.status === 'past';
      if (isPastDay && typeof ctx.store.getDayRecord === 'function') {
        const frozenDay = await ctx.store.getDayRecord(validKidId, validDate);
        if (
          frozenDay !== null &&
          !frozenDay.items.some((item) => item.source === 'habit' && item.id === validHabitId)
        ) {
          throw ctx.createError(
            'conflict',
            'This habit was not assigned on that day and cannot be changed retroactively.'
          );
        }
      }

      const setHabitCheck = ctx.requireStoreMethod('setHabitCheck');
      let result;
      try {
        result = await setHabitCheck({
          kidId: validKidId,
          habitId: validHabitId,
          date: validDate,
          checked,
          checkedBy: actor.id,
          checkedAt: now.toISOString()
        });
      } catch (error) {
        throw mapStoreError(error, ctx.createError);
      }

      if (result.changed && isPastDay && ctx.onPastHabitCheckChanged) {
        await ctx.onPastHabitCheckChanged({
          kidId: result.kidId,
          habitId: result.habitId,
          date: result.date,
          checked: result.checked,
          actorId: actor.id,
          now,
          timezone: family.timezone
        });
      }

      return {
        id: result.id,
        kidId: result.kidId,
        habitId: result.habitId,
        date: result.date,
        checked: result.checked,
        changed: result.changed,
        isPastDay,
        ...(result.record
          ? { checkedAt: result.record.checkedAt, checkedBy: result.record.checkedBy }
          : {})
      };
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
