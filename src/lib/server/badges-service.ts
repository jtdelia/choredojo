import { mapStoreError } from './core-loop-service';
import {
  evaluateNewBadges,
  getBadgeDefinition,
  makeBadgeCelebrationId,
  type BadgeKey
} from './domain';
import type { FamilyServiceErrorCode, FamilyServiceStore } from './family-service';
import type { KidProgressionUpdatedEvent } from './progression-service';
import type {
  BadgeCelebrationInput,
  CompletionRecord,
  FamilyRecord,
  FamilyStore,
  GoalRecord,
  LedgerEntryRecord,
  MemberRecord
} from './store';

export interface ChoreCheckedBadgeEvent {
  kid: MemberRecord;
  completion: CompletionRecord;
  family: FamilyRecord;
  now: Date;
}

export interface KidEarnedMoneyBadgeEvent {
  kid?: MemberRecord;
  kidId: string;
  now: Date;
}

export interface KidGoalBalanceChangedBadgeEvent {
  kid?: MemberRecord;
  kidId: string;
  now: Date;
}

export interface BadgesRuntimeContext {
  store: FamilyServiceStore;
  createError: (code: FamilyServiceErrorCode, message: string) => Error;
  requireStoreMethod: <K extends keyof FamilyStore>(method: K) => FamilyStore[K];
}

export interface BadgesController {
  handleChoreChecked(event: ChoreCheckedBadgeEvent): Promise<BadgeKey[]>;
  handleKidEarnedMoney(event: KidEarnedMoneyBadgeEvent): Promise<BadgeKey[]>;
  handleKidGoalBalanceChanged(event: KidGoalBalanceChangedBadgeEvent): Promise<BadgeKey[]>;
  handleKidProgressionUpdated(event: KidProgressionUpdatedEvent): Promise<BadgeKey[]>;
}

function buildBadgeCelebrationInput(
  kidId: string,
  key: BadgeKey,
  createdAt: string
): BadgeCelebrationInput {
  const def = getBadgeDefinition(key);
  return {
    id: makeBadgeCelebrationId(kidId, key),
    payload: {
      badgeKey: def.key,
      badgeName: def.name,
      description: def.description,
      icon: def.icon,
      title: def.name,
      subtitle: def.description
    },
    createdAt
  };
}

export function createBadgesController(ctx: BadgesRuntimeContext): BadgesController {
  async function resolveActiveKid(
    kidId: string,
    provided?: MemberRecord
  ): Promise<MemberRecord | null> {
    const candidate =
      provided ??
      (typeof ctx.store.getMember === 'function' ? await ctx.store.getMember(kidId) : null);
    if (!candidate || candidate.role !== 'kid' || candidate.archivedAt !== undefined) {
      return null;
    }
    return candidate;
  }

  async function awardBadgesForKid(
    kidId: string,
    badgeKeys: readonly BadgeKey[],
    now: Date
  ): Promise<BadgeKey[]> {
    if (badgeKeys.length === 0 || typeof ctx.store.awardKidBadges !== 'function') {
      return [];
    }

    const earnedAt = now.toISOString();
    const newBadges: Record<string, string> = {};
    const badgeCelebrations: BadgeCelebrationInput[] = [];
    for (const key of badgeKeys) {
      newBadges[key] = earnedAt;
      badgeCelebrations.push(buildBadgeCelebrationInput(kidId, key, earnedAt));
    }

    const awardKidBadges = ctx.requireStoreMethod('awardKidBadges');
    try {
      const result = await awardKidBadges({
        kidId,
        newBadges,
        badgeCelebrations
      });
      return result.awardedKeys as BadgeKey[];
    } catch (error) {
      throw mapStoreError(error, ctx.createError);
    }
  }

  return {
    async handleChoreChecked(event: ChoreCheckedBadgeEvent): Promise<BadgeKey[]> {
      if (event.kid.badges.early_bird !== undefined) {
        return [];
      }

      const newlyEarned = evaluateNewBadges({
        existingBadges: event.kid.badges,
        submittedChoreTimestamps: [event.completion.submittedAt],
        timezone: event.family.timezone
      });
      return awardBadgesForKid(event.kid.id, newlyEarned, event.now);
    },

    async handleKidEarnedMoney(event: KidEarnedMoneyBadgeEvent): Promise<BadgeKey[]> {
      const member = await resolveActiveKid(event.kidId, event.kid);
      if (!member || member.badges.first_dollar !== undefined) {
        return [];
      }
      if (typeof ctx.store.listLedgerEntries !== 'function') {
        return [];
      }

      const ledgerEntries = await ctx.store.listLedgerEntries({ kidId: member.id });
      const newlyEarned = evaluateNewBadges({
        existingBadges: member.badges,
        ledgerEntries
      });
      return awardBadgesForKid(member.id, newlyEarned, event.now);
    },

    async handleKidGoalBalanceChanged(event: KidGoalBalanceChangedBadgeEvent): Promise<BadgeKey[]> {
      const member = await resolveActiveKid(event.kidId, event.kid);
      if (!member || member.badges.super_saver !== undefined) {
        return [];
      }
      if (typeof ctx.store.listGoals !== 'function') {
        return [];
      }

      const goals = await ctx.store.listGoals({ kidId: member.id, includeArchived: false });
      const newlyEarned = evaluateNewBadges({
        existingBadges: member.badges,
        goals
      });
      return awardBadgesForKid(member.id, newlyEarned, event.now);
    },

    async handleKidProgressionUpdated(event: KidProgressionUpdatedEvent): Promise<BadgeKey[]> {
      const { kid, progression, dayRecords, now } = event;
      const shouldCheckFirstDollar =
        kid.badges.first_dollar === undefined && typeof ctx.store.listLedgerEntries === 'function';
      const shouldCheckSuperSaver =
        kid.badges.super_saver === undefined && typeof ctx.store.listGoals === 'function';

      const [ledgerEntries, goals] = await Promise.all([
        shouldCheckFirstDollar
          ? ctx.store.listLedgerEntries!({ kidId: kid.id })
          : Promise.resolve<LedgerEntryRecord[] | undefined>(undefined),
        shouldCheckSuperSaver
          ? ctx.store.listGoals!({ kidId: kid.id, includeArchived: false })
          : Promise.resolve<GoalRecord[] | undefined>(undefined)
      ]);

      const newlyEarned = evaluateNewBadges({
        existingBadges: kid.badges,
        streak: {
          current: progression.streak.current,
          best: Math.max(progression.streak.best, kid.streak.best)
        },
        dayRecords,
        ...(ledgerEntries !== undefined ? { ledgerEntries } : {}),
        ...(goals !== undefined ? { goals } : {})
      });
      return awardBadgesForKid(kid.id, newlyEarned, now);
    }
  };
}
