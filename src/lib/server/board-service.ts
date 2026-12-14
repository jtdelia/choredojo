import {
  computeBeltProgressInfo,
  computeKidChoreDayState,
  computeKidTotalBalanceCents,
  DEFAULT_BELT_LADDER,
  getPinLockoutStatus,
  makeCompletionId,
  resolveChoreAssignmentForDay,
  toLocalDay,
  type AccentColorId,
  type BeltId,
  type ChoreMode,
  type Clock,
  type LocalDay,
  type PinLockoutStatus
} from './domain';
import type { FamilyServiceErrorCode, FamilyServiceStore, SessionContext } from './family-service';
import type {
  CompletionRecord,
  FamilyStore,
  HabitRecord,
  MemberRecord,
  SessionRecord
} from './store';

export type FamilyBoardChoreStatus =
  'due' | 'pending' | 'approved' | 'sent_back' | 'taken_by_sibling';

export interface FamilyBoardChoreItemView {
  choreId: string;
  name: string;
  icon: string;
  mode: ChoreMode;
  rewardCents: number;
  status: FamilyBoardChoreStatus;
  countsAsDue: boolean;
  reason?: string;
  takenByKidId?: string;
  takenByName?: string;
  siblingStatus?: 'pending' | 'approved';
}

export interface FamilyBoardHabitItemView {
  id: string;
  name: string;
  icon: string;
  checked: boolean;
}

export interface FamilyBoardTodayProgressView {
  doneCount: number;
  dueCount: number;
}

export interface FamilyBoardKidColumnView {
  id: string;
  name: string;
  age?: number;
  avatar: string;
  color: AccentColorId;
  pinLockout: PinLockoutStatus;
  balanceCents: number;
  todayProgress: FamilyBoardTodayProgressView;
  chores: FamilyBoardChoreItemView[];
  habits: FamilyBoardHabitItemView[];
  streak: {
    current: number;
    best: number;
  };
  belt: BeltId;
  beltName: string;
}

export interface FamilyBoardView {
  today: LocalDay;
  timezone: string;
  familyName: string;
  kids: FamilyBoardKidColumnView[];
}

export interface BoardRuntimeContext {
  store: FamilyServiceStore;
  clock: Clock;
  createError: (code: FamilyServiceErrorCode, message: string) => Error;
  requireStoreMethod: <K extends keyof FamilyStore>(method: K) => FamilyStore[K];
  requireLiveSession: (
    session: SessionContext | null | undefined,
    now: Date
  ) => Promise<SessionRecord>;
}

export interface BoardServiceMethods {
  getFamilyBoardView(session: SessionContext | null | undefined): Promise<FamilyBoardView>;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

function choreStatusSortOrder(status: FamilyBoardChoreStatus): number {
  switch (status) {
    case 'sent_back':
      return 0;
    case 'due':
      return 1;
    case 'pending':
      return 2;
    case 'approved':
      return 3;
    case 'taken_by_sibling':
      return 4;
    default:
      return assertNever(status);
  }
}

export function createBoardMethods(ctx: BoardRuntimeContext): BoardServiceMethods {
  return {
    async getFamilyBoardView(session: SessionContext | null | undefined): Promise<FamilyBoardView> {
      const now = ctx.clock.now();
      const storedSession = await ctx.requireLiveSession(session, now);

      if (storedSession.kind !== 'board') {
        throw ctx.createError(
          'forbidden',
          'Only a family board session can view the family board.'
        );
      }

      const family = await ctx.store.getFamily();
      if (!family) {
        throw ctx.createError('setup_required', 'Family setup must be completed first.');
      }

      const today = toLocalDay(now, family.timezone);
      const listMembers = ctx.requireStoreMethod('listMembers');
      const listChores = ctx.requireStoreMethod('listChores');
      const listCompletionsForDate = ctx.requireStoreMethod('listCompletionsForDate');
      const listHabits = ctx.requireStoreMethod('listHabits');
      const listHabitChecksInRange = ctx.requireStoreMethod('listHabitChecksInRange');
      const listGoals = ctx.requireStoreMethod('listGoals');

      const [allMembers, allChores, todayCompletions, activeHabits, todayHabitChecks, activeGoals] =
        await Promise.all([
          listMembers({ includeArchived: true }),
          listChores({ includeArchived: true }),
          listCompletionsForDate(today),
          listHabits({ includeArchived: false }),
          listHabitChecksInRange(today, today),
          listGoals({ includeArchived: false })
        ]);

      const memberNameById = new Map<string, string>(
        allMembers.map((member) => [member.id, member.name])
      );
      const resolveKidName = (id: string) => memberNameById.get(id) ?? 'Sibling';

      const activeKids: MemberRecord[] = allMembers
        .filter((member) => member.role === 'kid' && member.archivedAt === undefined)
        .sort((a, b) => a.name.localeCompare(b.name, 'en-US') || a.id.localeCompare(b.id));

      const completionById = new Map<string, CompletionRecord>(
        todayCompletions.map((comp) => [comp.id, comp])
      );

      const habitById = new Map<string, HabitRecord>(
        activeHabits.map((habit) => [habit.id, habit])
      );

      const checkedHabitKeys = new Set<string>(
        todayHabitChecks.map((check) => `${check.kidId}:${check.habitId}`)
      );

      const goalBalancesByKid = new Map<string, number[]>();
      for (const goal of activeGoals) {
        const list = goalBalancesByKid.get(goal.kidId);
        if (list) {
          list.push(goal.balanceCents);
        } else {
          goalBalancesByKid.set(goal.kidId, [goal.balanceCents]);
        }
      }

      const effectiveLadder =
        family.beltLadder.length > 0 ? family.beltLadder : DEFAULT_BELT_LADDER;

      const kids: FamilyBoardKidColumnView[] = activeKids.map((kid) => {
        const chores: FamilyBoardChoreItemView[] = [];
        let dueCount = 0;
        let doneCount = 0;

        for (const chore of allChores) {
          const effective = resolveChoreAssignmentForDay(chore, today);
          const expectedId = makeCompletionId({
            choreId: chore.id,
            mode: effective.mode,
            kidId: kid.id,
            date: today
          });
          const matchingCompletion = completionById.get(expectedId) ?? null;
          const state = computeKidChoreDayState(
            chore,
            kid.id,
            today,
            matchingCompletion,
            resolveKidName
          );
          if (!state) {
            continue;
          }

          if (state.countsAsDue) {
            dueCount += 1;
          }
          if (state.status === 'pending' || state.status === 'approved') {
            doneCount += 1;
          }

          switch (state.status) {
            case 'due':
              chores.push({
                choreId: chore.id,
                name: chore.name,
                icon: chore.icon,
                mode: effective.mode,
                rewardCents: chore.rewardCents,
                status: 'due',
                countsAsDue: true
              });
              break;
            case 'pending':
              chores.push({
                choreId: chore.id,
                name: chore.name,
                icon: chore.icon,
                mode: effective.mode,
                rewardCents: state.rewardCents,
                status: 'pending',
                countsAsDue: true
              });
              break;
            case 'approved':
              chores.push({
                choreId: chore.id,
                name: chore.name,
                icon: chore.icon,
                mode: effective.mode,
                rewardCents: state.rewardCents,
                status: 'approved',
                countsAsDue: true
              });
              break;
            case 'sent_back': {
              const item: FamilyBoardChoreItemView = {
                choreId: chore.id,
                name: chore.name,
                icon: chore.icon,
                mode: effective.mode,
                rewardCents: chore.rewardCents,
                status: 'sent_back',
                countsAsDue: true
              };
              if (state.reason !== undefined) {
                item.reason = state.reason;
              }
              chores.push(item);
              break;
            }
            case 'taken_by_sibling':
              chores.push({
                choreId: chore.id,
                name: chore.name,
                icon: chore.icon,
                mode: effective.mode,
                rewardCents: chore.rewardCents,
                status: 'taken_by_sibling',
                countsAsDue: false,
                takenByKidId: state.takenByKidId,
                takenByName: state.takenByKidName,
                siblingStatus: state.siblingStatus
              });
              break;
            default:
              assertNever(state);
          }
        }

        chores.sort(
          (a, b) =>
            choreStatusSortOrder(a.status) - choreStatusSortOrder(b.status) ||
            a.name.localeCompare(b.name, 'en-US') ||
            a.choreId.localeCompare(b.choreId)
        );

        const habits: FamilyBoardHabitItemView[] = [];
        for (const habitId of kid.habitIds) {
          const habit = habitById.get(habitId);
          if (!habit) {
            continue;
          }
          const checked = checkedHabitKeys.has(`${kid.id}:${habit.id}`);
          dueCount += 1;
          if (checked) {
            doneCount += 1;
          }
          habits.push({
            id: habit.id,
            name: habit.name,
            icon: habit.icon,
            checked
          });
        }

        const balanceCents = computeKidTotalBalanceCents(
          kid.spendableCents,
          kid.vaultCents,
          goalBalancesByKid.get(kid.id) ?? []
        );
        const beltInfo = computeBeltProgressInfo(kid.belt, kid.perfectDays, effectiveLadder);

        const column: FamilyBoardKidColumnView = {
          id: kid.id,
          name: kid.name,
          avatar: kid.avatar,
          color: kid.color,
          pinLockout: getPinLockoutStatus(
            {
              pinFails: kid.pinFails,
              pinLockedUntil: kid.pinLockedUntil,
              pinLockedPermanent: kid.pinLockedPermanent
            },
            now
          ),
          balanceCents,
          todayProgress: {
            doneCount,
            dueCount
          },
          chores,
          habits,
          streak: {
            current: kid.streak.current,
            best: kid.streak.best
          },
          belt: beltInfo.belt,
          beltName: beltInfo.beltName
        };
        if (kid.age !== undefined) {
          column.age = kid.age;
        }
        return column;
      });

      return {
        today,
        timezone: family.timezone,
        familyName: family.name,
        kids
      };
    }
  };
}
