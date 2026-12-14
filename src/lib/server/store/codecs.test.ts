import { describe, expect, it } from 'vitest';
import { DEFAULT_BELT_LADDER, parseLocalDay } from '$lib/server/domain';
import {
  buildNewMemberRecord,
  compareCelebrations,
  parseCashoutRecord,
  parseCelebrationRecord,
  parseChoreRecord,
  parseCompletionRecord,
  parseDayRecord,
  parseDeviceLinkRecord,
  parseFamilyRecord,
  parseGoalRecord,
  serializeGoalRecord,
  parseHabitRecord,
  parseJobRunRecord,
  parseLedgerEntryRecord,
  parseMemberRecord,
  parseRequestRecord,
  parseSessionRecord,
  pickUnusedAccentColorFromMembers,
  serializeCashoutRecord,
  serializeCelebrationRecord,
  serializeChoreRecord,
  serializeCompletionRecord,
  serializeDayRecord,
  serializeDeviceLinkRecord,
  serializeFamilyRecord,
  serializeHabitRecord,
  serializeJobRunRecord,
  serializeLedgerEntryRecord,
  serializeMemberRecord,
  serializeRequestRecord,
  serializeSessionRecord
} from './codecs';
import { StoreError, type CelebrationRecord } from './types';

describe('store codecs', () => {
  describe('family codec', () => {
    it('round-trips a full FamilyRecord and defaults beltLadder for legacy docs', () => {
      const legacy = parseFamilyRecord({
        name: 'The Dojos',
        timezone: 'America/Los_Angeles',
        rev: 3
      });
      expect(legacy).toEqual({
        name: 'The Dojos',
        timezone: 'America/Los_Angeles',
        rev: 3,
        beltLadder: DEFAULT_BELT_LADDER
      });

      const full = parseFamilyRecord({
        ...serializeFamilyRecord({
          ...legacy,
          lastRolledOverDate: parseLocalDay('2026-06-14'),
          createdAt: '2026-06-01T00:00:00.000Z'
        })
      });
      expect(full.lastRolledOverDate).toBe('2026-06-14');
      expect(full.createdAt).toBe('2026-06-01T00:00:00.000Z');
    });

    it('rejects invalid family fields and non-array beltLadder', () => {
      expect(() => parseFamilyRecord({ name: '', timezone: 'UTC', rev: 0 })).toThrow(/"name"/);
      expect(() => parseFamilyRecord({ name: 'Family', timezone: '', rev: 0 })).toThrow(
        /"timezone"/
      );
      expect(() => parseFamilyRecord({ name: 'Family', timezone: 'UTC', rev: -1 })).toThrow(
        /"rev"/
      );
      expect(() =>
        parseFamilyRecord({ name: 'Family', timezone: 'UTC', rev: 1, beltLadder: 'bad' })
      ).toThrow(StoreError);
    });
  });

  describe('member codec', () => {
    it('builds, serializes, and parses members with normalized emails and safe defaults', () => {
      const built = buildNewMemberRecord('m-1', {
        role: 'parent',
        name: 'Alex',
        email: '  Alex@Example.COM ',
        color: 'ember',
        avatar: 'A',
        pinHash: 'hash-1',
        createdAt: '2026-06-15T12:00:00.000Z'
      });

      expect(built.email).toBe('alex@example.com');
      expect(built.vaultPct).toBe(20);
      expect(built.belt).toBe('white');

      const parsed = parseMemberRecord('m-1', serializeMemberRecord(built));
      expect(parsed).toEqual(built);
    });

    it('picks the first unused accent color and rejects invalid member documents', () => {
      const first = buildNewMemberRecord('m-1', {
        role: 'parent',
        name: 'Alex',
        color: 'ember',
        avatar: 'A',
        pinHash: 'h',
        createdAt: '2026-06-15T12:00:00.000Z'
      });
      expect(pickUnusedAccentColorFromMembers([first])).toBe('ocean');

      expect(() => parseMemberRecord('bad', { role: 'guest', name: 'Bad' })).toThrow(StoreError);
      expect(() => parseMemberRecord('bad', { role: 'kid', name: '   ' })).toThrow(StoreError);
    });
  });

  describe('chore, completion, request, ledger, goal, and habit codecs', () => {
    it('round-trips chores with pendingAssignment and date bounds', () => {
      const raw = serializeChoreRecord({
        id: 'c-1',
        name: 'Sweep',
        icon: 'broom',
        rewardCents: 100,
        enabled: true,
        mode: 'race',
        kidIds: ['k-1', 'k-2'],
        repeat: 'custom',
        days: [1, 3, 5],
        startsOn: parseLocalDay('2026-06-01'),
        endsOn: parseLocalDay('2026-06-30'),
        penaltyCents: 25,
        pendingAssignment: {
          effectiveFrom: parseLocalDay('2026-06-16'),
          mode: 'each',
          kidIds: ['k-1']
        }
      });
      expect(parseChoreRecord('c-1', raw)).toEqual({
        id: 'c-1',
        name: 'Sweep',
        icon: 'broom',
        rewardCents: 100,
        enabled: true,
        mode: 'race',
        kidIds: ['k-1', 'k-2'],
        repeat: 'custom',
        days: [1, 3, 5],
        startsOn: '2026-06-01',
        endsOn: '2026-06-30',
        penaltyCents: 25,
        pendingAssignment: {
          effectiveFrom: '2026-06-16',
          mode: 'each',
          kidIds: ['k-1']
        }
      });
    });

    it('round-trips completions and rejects invalid status', () => {
      const raw = serializeCompletionRecord({
        id: 'comp-1',
        choreId: 'c-1',
        kidId: 'k-1',
        date: parseLocalDay('2026-06-15'),
        mode: 'each',
        status: 'sent_back',
        rewardCents: 75,
        submittedAt: '2026-06-15T10:00:00.000Z',
        decidedAt: '2026-06-15T11:00:00.000Z',
        decidedBy: 'p-1',
        reason: 'Missed corner'
      });
      expect(parseCompletionRecord('comp-1', raw).reason).toBe('Missed corner');
      expect(() =>
        parseCompletionRecord('comp-2', {
          choreId: 'c-1',
          kidId: 'k-1',
          date: '2026-06-15',
          status: 'unknown'
        })
      ).toThrow(StoreError);
    });

    it('round-trips requests, ledger entries, goals, and habits', () => {
      const req = parseRequestRecord(
        'r-1',
        serializeRequestRecord({
          id: 'r-1',
          kidId: 'k-1',
          kind: 'did',
          name: 'Washed car',
          icon: 'sparkles',
          amountCents: 500,
          status: 'approved',
          createdAt: '2026-06-15T10:00:00.000Z',
          decidedAt: '2026-06-15T11:00:00.000Z',
          decidedBy: 'p-1',
          approvedAmountCents: 450
        })
      );
      expect(req.approvedAmountCents).toBe(450);

      const ledger = parseLedgerEntryRecord(
        'l-1',
        serializeLedgerEntryRecord({
          id: 'l-1',
          kidId: 'k-1',
          place: 'spendable',
          amountCents: 450,
          kind: 'request_reward',
          refId: 'r-1',
          note: 'Washed car',
          by: 'p-1',
          at: '2026-06-15T11:00:00.000Z'
        })
      );
      expect(ledger.amountCents).toBe(450);
      expect(() =>
        parseLedgerEntryRecord('l-bad', {
          kidId: 'k-1',
          place: 'spendable',
          amountCents: 100,
          kind: 'not_real'
        })
      ).toThrow(StoreError);

      const goal = parseGoalRecord(
        'g-1',
        serializeGoalRecord({
          id: 'g-1',
          kidId: 'k-1',
          name: 'Lego Set',
          targetCents: 2500,
          balanceCents: 400
        })
      );
      expect(goal).toEqual({
        id: 'g-1',
        kidId: 'k-1',
        name: 'Lego Set',
        targetCents: 2500,
        balanceCents: 400
      });

      const archivedGoal = parseGoalRecord(
        'g-2',
        serializeGoalRecord({
          id: 'g-2',
          kidId: 'k-1',
          name: 'Old Bike',
          targetCents: 5000,
          balanceCents: 0,
          archivedAt: '2026-06-15T12:00:00.000Z'
        })
      );
      expect(archivedGoal).toEqual({
        id: 'g-2',
        kidId: 'k-1',
        name: 'Old Bike',
        targetCents: 5000,
        balanceCents: 0,
        archivedAt: '2026-06-15T12:00:00.000Z'
      });

      const habit = parseHabitRecord(
        'h-1',
        serializeHabitRecord({
          id: 'h-1',
          name: 'Brush teeth',
          icon: 'toothbrush',
          starter: true
        })
      );
      expect(habit).toEqual({
        id: 'h-1',
        name: 'Brush teeth',
        icon: 'toothbrush',
        starter: true
      });
    });

    it('round-trips cashouts and rejects invalid cashout fields', () => {
      const pending = parseCashoutRecord(
        'co-1',
        serializeCashoutRecord({
          id: 'co-1',
          kidId: 'k-1',
          amountCents: 500,
          vaultShareCents: 100,
          status: 'pending',
          createdAt: '2026-06-15T12:00:00.000Z'
        })
      );
      expect(pending).toEqual({
        id: 'co-1',
        kidId: 'k-1',
        amountCents: 500,
        vaultShareCents: 100,
        status: 'pending',
        createdAt: '2026-06-15T12:00:00.000Z'
      });

      const approved = parseCashoutRecord(
        'co-2',
        serializeCashoutRecord({
          id: 'co-2',
          kidId: 'k-1',
          amountCents: 400,
          vaultShareCents: 80,
          status: 'approved',
          createdAt: '2026-06-15T12:00:00.000Z',
          decidedAt: '2026-06-15T12:05:00.000Z',
          decidedBy: 'p-1'
        })
      );
      expect(approved).toEqual({
        id: 'co-2',
        kidId: 'k-1',
        amountCents: 400,
        vaultShareCents: 80,
        status: 'approved',
        createdAt: '2026-06-15T12:00:00.000Z',
        decidedAt: '2026-06-15T12:05:00.000Z',
        decidedBy: 'p-1'
      });

      expect(() =>
        parseCashoutRecord('co-bad-kid', {
          kidId: '',
          amountCents: 500,
          vaultShareCents: 100,
          status: 'pending'
        })
      ).toThrow(StoreError);
      expect(() =>
        parseCashoutRecord('co-bad-amount', {
          kidId: 'k-1',
          amountCents: -10,
          vaultShareCents: 0,
          status: 'pending'
        })
      ).toThrow(StoreError);
      expect(() =>
        parseCashoutRecord('co-bad-status', {
          kidId: 'k-1',
          amountCents: 500,
          vaultShareCents: 100,
          status: 'unknown'
        })
      ).toThrow(StoreError);
    });
  });

  describe('celebration, session, and device link codecs', () => {
    it('orders same-timestamp approval celebrations by balance progression and kind rank', () => {
      const a: CelebrationRecord = {
        id: 'z-second',
        kidId: 'k-1',
        kind: 'approval',
        payload: {
          source: 'completion',
          refId: 'c-2',
          title: 'Second',
          amountCents: 50,
          oldBalanceCents: 150,
          newBalanceCents: 200
        },
        createdAt: '2026-06-15T12:00:00.000Z'
      };
      const b: CelebrationRecord = {
        id: 'a-first',
        kidId: 'k-1',
        kind: 'approval',
        payload: {
          source: 'completion',
          refId: 'c-1',
          title: 'First',
          amountCents: 50,
          oldBalanceCents: 100,
          newBalanceCents: 150
        },
        createdAt: '2026-06-15T12:00:00.000Z'
      };
      const belt: CelebrationRecord = {
        id: '0-belt',
        kidId: 'k-1',
        kind: 'belt',
        payload: { belt: 'yellow' },
        createdAt: '2026-06-15T12:00:00.000Z'
      };

      const sorted = [belt, a, b].sort(compareCelebrations);
      expect(sorted.map((item) => item.id)).toEqual(['a-first', 'z-second', '0-belt']);

      expect(parseCelebrationRecord('a-first', serializeCelebrationRecord(b))).toEqual(b);
    });

    it('round-trips sessions and device links', () => {
      const session = parseSessionRecord(
        'tok-hash',
        serializeSessionRecord({
          id: 'sess-1',
          tokenHash: 'tok-hash',
          kind: 'parent',
          memberId: 'p-1',
          lockedKidId: null,
          activeMemberId: 'p-1',
          parentUnlockedAt: null,
          expiresAt: '2026-09-13T12:00:00.000Z',
          lastSeenAt: '2026-06-15T12:00:00.000Z',
          createdAt: '2026-06-15T12:00:00.000Z',
          email: 'Alex@Example.com',
          displayName: 'Alex',
          label: 'Phone'
        })
      );
      expect(session.email).toBe('alex@example.com');

      const link = parseDeviceLinkRecord(
        'code-hash',
        serializeDeviceLinkRecord({
          codeHash: 'code-hash',
          lockedKidId: 'k-1',
          expiresAt: '2026-06-15T12:15:00.000Z',
          usedAt: null,
          createdAt: '2026-06-15T12:00:00.000Z',
          createdBy: 'p-1'
        })
      );
      expect(link.lockedKidId).toBe('k-1');
    });

    it('round-trips DayRecord, JobRunRecord, and past-day cannotRedo on CompletionRecord', () => {
      const dayRecord = parseDayRecord(
        'k-1_2026-06-15',
        serializeDayRecord({
          id: 'k-1_2026-06-15',
          kidId: 'k-1',
          date: parseLocalDay('2026-06-15'),
          items: [
            {
              source: 'chore',
              id: 'c-1',
              name: 'Clean room',
              outcome: 'missed',
              rewardCents: 150,
              penaltyCents: 50
            },
            { source: 'habit', id: 'h-1', name: 'Make bed', outcome: 'done' }
          ],
          due: 2,
          done: 1,
          perfect: false,
          missedCents: 150
        })
      );
      expect(dayRecord).toEqual({
        id: 'k-1_2026-06-15',
        kidId: 'k-1',
        date: '2026-06-15',
        items: [
          {
            source: 'chore',
            id: 'c-1',
            name: 'Clean room',
            outcome: 'missed',
            rewardCents: 150,
            penaltyCents: 50
          },
          { source: 'habit', id: 'h-1', name: 'Make bed', outcome: 'done' }
        ],
        due: 2,
        done: 1,
        perfect: false,
        missedCents: 150
      });

      const jobRun = parseJobRunRecord(
        'allowance_2026-06-16',
        serializeJobRunRecord({
          id: 'allowance_2026-06-16',
          step: 'allowance',
          date: parseLocalDay('2026-06-16'),
          ranAt: '2026-06-16T07:00:00.000Z'
        })
      );
      expect(jobRun).toEqual({
        id: 'allowance_2026-06-16',
        step: 'allowance',
        date: '2026-06-16',
        ranAt: '2026-06-16T07:00:00.000Z'
      });

      const pastSentBack = parseCompletionRecord(
        'c-1_k-1_2026-06-15',
        serializeCompletionRecord({
          id: 'c-1_k-1_2026-06-15',
          choreId: 'c-1',
          kidId: 'k-1',
          date: parseLocalDay('2026-06-15'),
          mode: 'each',
          status: 'sent_back',
          rewardCents: 100,
          penaltyCents: 75,
          submittedAt: '2026-06-15T18:00:00.000Z',
          decidedAt: '2026-06-16T10:00:00.000Z',
          decidedBy: 'p-1',
          cannotRedo: true
        })
      );
      expect(pastSentBack.cannotRedo).toBe(true);
      expect(pastSentBack.penaltyCents).toBe(75);
    });
  });
});
