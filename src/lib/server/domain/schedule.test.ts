import { describe, expect, it } from 'vitest';
import { addLocalDays, getLocalDayWeekday, parseLocalDay, toLocalDay } from './local-day';
import {
  computeKidChoreDayState,
  computeNextAssignmentUpdate,
  isChoreDueForKidOnDay,
  isChoreDueOnDay,
  makeCompletionId,
  resolveChoreAssignmentForDay,
  validateChoreInput,
  validateRequestInput,
  type ChoreScheduleInput,
  type CompletionLike
} from './schedule';

function makeBaseChore(overrides: Partial<ChoreScheduleInput> = {}): ChoreScheduleInput {
  return {
    id: 'chore-1',
    name: 'Wipe kitchen counters',
    icon: 'sparkles',
    rewardCents: 50,
    enabled: true,
    mode: 'each',
    kidIds: ['kid-1', 'kid-2'],
    repeat: 'daily',
    days: [],
    ...overrides
  };
}

describe('getLocalDayWeekday', () => {
  it('returns the exact UTC calendar weekday (0=Sun..6=Sat) independent of local timezone', () => {
    expect(getLocalDayWeekday(parseLocalDay('2026-06-14'))).toBe(0); // Sunday
    expect(getLocalDayWeekday(parseLocalDay('2026-06-15'))).toBe(1); // Monday
    expect(getLocalDayWeekday(parseLocalDay('2026-06-16'))).toBe(2); // Tuesday
    expect(getLocalDayWeekday(parseLocalDay('2026-06-17'))).toBe(3); // Wednesday
    expect(getLocalDayWeekday(parseLocalDay('2026-06-18'))).toBe(4); // Thursday
    expect(getLocalDayWeekday(parseLocalDay('2026-06-19'))).toBe(5); // Friday
    expect(getLocalDayWeekday(parseLocalDay('2026-06-20'))).toBe(6); // Saturday
  });
});

describe('validateChoreInput (Spec §3.3)', () => {
  it('accepts valid repeating chores with curated icon or single emoji and normalizes fields', () => {
    const validated = validateChoreInput({
      name: '  Feed the dog  ',
      icon: 'pet',
      rewardCents: 75,
      enabled: true,
      mode: 'race',
      kidIds: ['kid-1', 'kid-2', 'kid-1'],
      repeat: 'custom',
      days: [5, 1, 3, 1],
      startsOn: parseLocalDay('2026-06-01'),
      endsOn: parseLocalDay('2026-06-30')
    });

    expect(validated).toEqual({
      name: 'Feed the dog',
      icon: 'pet',
      rewardCents: 75,
      enabled: true,
      mode: 'race',
      kidIds: ['kid-1', 'kid-2'],
      repeat: 'custom',
      days: [1, 3, 5],
      startsOn: '2026-06-01',
      endsOn: '2026-06-30'
    });

    const withEmoji = validateChoreInput({
      name: 'Water plants',
      icon: ' 🪴 ',
      rewardCents: 1,
      mode: 'each',
      kidIds: ['kid-1'],
      repeat: 'weekends',
      days: []
    });
    expect(withEmoji.icon).toBe('🪴');
    expect(withEmoji.enabled).toBe(true);
    expect(withEmoji.rewardCents).toBe(1);
  });

  it('accepts valid one-time chores with onceOn and optional penaltyCents (0..10000)', () => {
    const validated = validateChoreInput({
      name: 'Clean garage',
      icon: 'broom',
      rewardCents: 10_000,
      enabled: true,
      mode: 'each',
      kidIds: ['kid-1'],
      repeat: 'once',
      days: [],
      onceOn: parseLocalDay('2026-07-04'),
      penaltyCents: 250
    });

    expect(validated.onceOn).toBe('2026-07-04');
    expect(validated.penaltyCents).toBe(250);
    expect(validated.startsOn).toBeUndefined();
    expect(validated.endsOn).toBeUndefined();

    const zeroPenalty = validateChoreInput({
      name: 'Wash car',
      icon: 'sparkles',
      rewardCents: 500,
      mode: 'each',
      kidIds: ['kid-1'],
      repeat: 'once',
      days: [],
      onceOn: parseLocalDay('2026-07-05'),
      penaltyCents: 0
    });
    expect(zeroPenalty.penaltyCents).toBe(0);
  });

  it('rejects invalid name, icon, rewardCents, kidIds, mode, repeat, date bounds, and one-time fields', () => {
    const base = {
      name: 'Sweep floor',
      icon: 'broom',
      rewardCents: 50,
      enabled: true,
      mode: 'each' as const,
      kidIds: ['kid-1'],
      repeat: 'daily' as const,
      days: [] as const
    };

    // Name bounds
    expect(() => validateChoreInput({ ...base, name: '   ' })).toThrow(RangeError);
    expect(() => validateChoreInput({ ...base, name: 'x'.repeat(61) })).toThrow(RangeError);
    expect(validateChoreInput({ ...base, name: 'x'.repeat(60) }).name).toHaveLength(60);

    // Icon validation
    expect(() => validateChoreInput({ ...base, icon: 'not-an-icon' })).toThrow(RangeError);
    expect(() => validateChoreInput({ ...base, icon: '🧹🧹' })).toThrow(RangeError);

    // Reward bounds (1..10000 whole cents)
    expect(() => validateChoreInput({ ...base, rewardCents: 0 })).toThrow(RangeError);
    expect(() => validateChoreInput({ ...base, rewardCents: -25 })).toThrow(RangeError);
    expect(() => validateChoreInput({ ...base, rewardCents: 10_001 })).toThrow(RangeError);
    expect(() => validateChoreInput({ ...base, rewardCents: 50.5 })).toThrow(RangeError);

    // Kids & mode
    expect(() => validateChoreInput({ ...base, kidIds: [] })).toThrow(RangeError);
    expect(() => validateChoreInput({ ...base, kidIds: ['  '] })).toThrow(RangeError);
    expect(() => validateChoreInput({ ...base, mode: 'race', kidIds: ['kid-1'] })).toThrow(
      RangeError
    );

    // Custom days requires >=1 valid weekday
    expect(() => validateChoreInput({ ...base, repeat: 'custom', days: [] })).toThrow(RangeError);

    // startsOn/endsOn repeating only and startsOn <= endsOn
    expect(() =>
      validateChoreInput({
        ...base,
        startsOn: parseLocalDay('2026-06-20'),
        endsOn: parseLocalDay('2026-06-19')
      })
    ).toThrow(RangeError);

    // onceOn/penaltyCents forbidden on repeating chores
    expect(() => validateChoreInput({ ...base, onceOn: parseLocalDay('2026-06-20') })).toThrow(
      RangeError
    );
    expect(() => validateChoreInput({ ...base, penaltyCents: 100 })).toThrow(RangeError);

    // One-time chore requires onceOn, forbids startsOn/endsOn, validates penaltyCents
    expect(() => validateChoreInput({ ...base, repeat: 'once' })).toThrow(RangeError);
    expect(() =>
      validateChoreInput({
        ...base,
        repeat: 'once',
        onceOn: parseLocalDay('2026-06-20'),
        startsOn: parseLocalDay('2026-06-01')
      })
    ).toThrow(RangeError);
    expect(() =>
      validateChoreInput({
        ...base,
        repeat: 'once',
        onceOn: parseLocalDay('2026-06-20'),
        endsOn: parseLocalDay('2026-06-30')
      })
    ).toThrow(RangeError);
    expect(() =>
      validateChoreInput({
        ...base,
        repeat: 'once',
        onceOn: parseLocalDay('2026-06-20'),
        penaltyCents: -1
      })
    ).toThrow(RangeError);
    expect(() =>
      validateChoreInput({
        ...base,
        repeat: 'once',
        onceOn: parseLocalDay('2026-06-20'),
        penaltyCents: 10_001
      })
    ).toThrow(RangeError);
  });
});

describe('validateRequestInput (Spec §§3.4, 3.5)', () => {
  it('validates want and did requests and rejects out-of-range amounts or bad icons', () => {
    expect(
      validateRequestInput({
        kind: 'did',
        name: '  Washed the car  ',
        icon: 'sparkles',
        amountCents: 250
      })
    ).toEqual({
      kind: 'did',
      name: 'Washed the car',
      icon: 'sparkles',
      amountCents: 250
    });

    expect(() =>
      validateRequestInput({ kind: 'want', name: '', icon: 'star', amountCents: 100 })
    ).toThrow(RangeError);
    expect(() =>
      validateRequestInput({ kind: 'want', name: 'Mow lawn', icon: 'bad', amountCents: 100 })
    ).toThrow(RangeError);
    expect(() =>
      validateRequestInput({ kind: 'did', name: 'Mow lawn', icon: 'star', amountCents: 0 })
    ).toThrow(RangeError);
    expect(() =>
      validateRequestInput({ kind: 'did', name: 'Mow lawn', icon: 'star', amountCents: 10_001 })
    ).toThrow(RangeError);
  });
});

describe('next-day pendingAssignment resolution (Spec §3.3)', () => {
  it('keeps current mode/kidIds on days before effectiveFrom and switches on/after effectiveFrom', () => {
    const chore = makeBaseChore({
      mode: 'each',
      kidIds: ['kid-1'],
      pendingAssignment: {
        effectiveFrom: parseLocalDay('2026-06-16'),
        mode: 'race',
        kidIds: ['kid-1', 'kid-2']
      }
    });

    expect(resolveChoreAssignmentForDay(chore, parseLocalDay('2026-06-15'))).toEqual({
      mode: 'each',
      kidIds: ['kid-1']
    });
    expect(resolveChoreAssignmentForDay(chore, parseLocalDay('2026-06-16'))).toEqual({
      mode: 'race',
      kidIds: ['kid-1', 'kid-2']
    });
    expect(resolveChoreAssignmentForDay(chore, parseLocalDay('2026-06-20'))).toEqual({
      mode: 'race',
      kidIds: ['kid-1', 'kid-2']
    });
  });

  it('stages mode/kid changes for tomorrow, cancels pendingAssignment if reverted same-day, and promotes matured assignments on later days', () => {
    const today = parseLocalDay('2026-06-15');
    const tomorrow = parseLocalDay('2026-06-16');

    // Change mode/kids today -> deferred to tomorrow
    const staged = computeNextAssignmentUpdate(
      { mode: 'each', kidIds: ['kid-1'] },
      { mode: 'race', kidIds: ['kid-1', 'kid-2'] },
      today
    );
    expect(staged).toEqual({
      mode: 'each',
      kidIds: ['kid-1'],
      pendingAssignment: {
        effectiveFrom: tomorrow,
        mode: 'race',
        kidIds: ['kid-1', 'kid-2']
      }
    });

    // Revert back to today's active assignment on the same day -> clears pendingAssignment
    const reverted = computeNextAssignmentUpdate(
      staged,
      { mode: 'each', kidIds: ['kid-1'] },
      today
    );
    expect(reverted).toEqual({
      mode: 'each',
      kidIds: ['kid-1'],
      pendingAssignment: undefined
    });

    // On tomorrow, staged assignment has matured -> editing to same keeps matured without pendingAssignment
    const promoted = computeNextAssignmentUpdate(
      staged,
      { mode: 'race', kidIds: ['kid-1', 'kid-2'] },
      tomorrow
    );
    expect(promoted).toEqual({
      mode: 'race',
      kidIds: ['kid-1', 'kid-2'],
      pendingAssignment: undefined
    });

    // On tomorrow, changing again promotes today's active and stages next change for day after tomorrow
    const chained = computeNextAssignmentUpdate(
      staged,
      { mode: 'each', kidIds: ['kid-2'] },
      tomorrow
    );
    expect(chained).toEqual({
      mode: 'race',
      kidIds: ['kid-1', 'kid-2'],
      pendingAssignment: {
        effectiveFrom: parseLocalDay('2026-06-17'),
        mode: 'each',
        kidIds: ['kid-2']
      }
    });
  });
});

describe('isChoreDueOnDay & isChoreDueForKidOnDay (Spec §3.3)', () => {
  it('handles daily, weekdays, weekends, custom days, and one-time chores', () => {
    const sun = parseLocalDay('2026-06-14');
    const mon = parseLocalDay('2026-06-15');
    const wed = parseLocalDay('2026-06-17');
    const fri = parseLocalDay('2026-06-19');
    const sat = parseLocalDay('2026-06-20');

    const daily = makeBaseChore({ repeat: 'daily' });
    expect([sun, mon, wed, fri, sat].every((d) => isChoreDueOnDay(daily, d))).toBe(true);

    const weekdays = makeBaseChore({ repeat: 'weekdays' });
    expect(isChoreDueOnDay(weekdays, sun)).toBe(false);
    expect(isChoreDueOnDay(weekdays, mon)).toBe(true);
    expect(isChoreDueOnDay(weekdays, wed)).toBe(true);
    expect(isChoreDueOnDay(weekdays, fri)).toBe(true);
    expect(isChoreDueOnDay(weekdays, sat)).toBe(false);

    const weekends = makeBaseChore({ repeat: 'weekends' });
    expect(isChoreDueOnDay(weekends, sun)).toBe(true);
    expect(isChoreDueOnDay(weekends, mon)).toBe(false);
    expect(isChoreDueOnDay(weekends, fri)).toBe(false);
    expect(isChoreDueOnDay(weekends, sat)).toBe(true);

    const custom = makeBaseChore({ repeat: 'custom', days: [1, 3, 5] });
    expect(isChoreDueOnDay(custom, sun)).toBe(false);
    expect(isChoreDueOnDay(custom, mon)).toBe(true);
    expect(isChoreDueOnDay(custom, parseLocalDay('2026-06-16'))).toBe(false);
    expect(isChoreDueOnDay(custom, wed)).toBe(true);
    expect(isChoreDueOnDay(custom, fri)).toBe(true);
    expect(isChoreDueOnDay(custom, sat)).toBe(false);

    const once = makeBaseChore({ repeat: 'once', onceOn: wed });
    expect(isChoreDueOnDay(once, mon)).toBe(false);
    expect(isChoreDueOnDay(once, wed)).toBe(true);
    expect(isChoreDueOnDay(once, fri)).toBe(false);
  });

  it('respects startsOn/endsOn inclusive bounds, enabled flag, archivedAt, and pendingAssignment kidIds', () => {
    const bounded = makeBaseChore({
      repeat: 'daily',
      startsOn: parseLocalDay('2026-06-15'),
      endsOn: parseLocalDay('2026-06-17'),
      kidIds: ['kid-1'],
      pendingAssignment: {
        effectiveFrom: parseLocalDay('2026-06-16'),
        mode: 'each',
        kidIds: ['kid-2']
      }
    });

    expect(isChoreDueOnDay(bounded, parseLocalDay('2026-06-14'))).toBe(false);
    expect(isChoreDueOnDay(bounded, parseLocalDay('2026-06-15'))).toBe(true);
    expect(isChoreDueOnDay(bounded, parseLocalDay('2026-06-17'))).toBe(true);
    expect(isChoreDueOnDay(bounded, parseLocalDay('2026-06-18'))).toBe(false);

    // Kid assignment rolls over on 2026-06-16
    expect(isChoreDueForKidOnDay(bounded, 'kid-1', parseLocalDay('2026-06-15'))).toBe(true);
    expect(isChoreDueForKidOnDay(bounded, 'kid-2', parseLocalDay('2026-06-15'))).toBe(false);
    expect(isChoreDueForKidOnDay(bounded, 'kid-1', parseLocalDay('2026-06-16'))).toBe(false);
    expect(isChoreDueForKidOnDay(bounded, 'kid-2', parseLocalDay('2026-06-16'))).toBe(true);

    // Disabled and archived chores are never due
    expect(isChoreDueOnDay(makeBaseChore({ enabled: false }), parseLocalDay('2026-06-15'))).toBe(
      false
    );
    expect(
      isChoreDueOnDay(
        makeBaseChore({ archivedAt: '2026-06-14T12:00:00.000Z' }),
        parseLocalDay('2026-06-15')
      )
    ).toBe(false);
  });

  it('stays accurate across DST spring-forward (23h) and fall-back (25h) transitions', () => {
    const tz = 'America/Los_Angeles';
    const weekendChore = makeBaseChore({ repeat: 'weekends' });
    const weekdayChore = makeBaseChore({ repeat: 'weekdays' });

    // Spring-forward Sunday 2026-03-08 (23h day in America/Los_Angeles)
    const beforeSpring = toLocalDay(new Date('2026-03-08T07:59:59.000Z'), tz); // Sat 23:59 PST
    const springDayMorning = toLocalDay(new Date('2026-03-08T10:30:00.000Z'), tz); // Sun 03:30 PDT
    const afterSpring = toLocalDay(new Date('2026-03-09T07:00:00.000Z'), tz); // Mon 00:00 PDT

    expect(beforeSpring).toBe('2026-03-07');
    expect(springDayMorning).toBe('2026-03-08');
    expect(addLocalDays(beforeSpring, 1)).toBe(springDayMorning);
    expect(addLocalDays(springDayMorning, 1)).toBe(afterSpring);
    expect(isChoreDueOnDay(weekendChore, beforeSpring)).toBe(true); // Sat
    expect(isChoreDueOnDay(weekendChore, springDayMorning)).toBe(true); // Sun
    expect(isChoreDueOnDay(weekendChore, afterSpring)).toBe(false); // Mon
    expect(isChoreDueOnDay(weekdayChore, afterSpring)).toBe(true); // Mon

    // Fall-back Sunday 2026-11-01 (25h day in America/Los_Angeles)
    const beforeFall = toLocalDay(new Date('2026-11-01T06:59:59.000Z'), tz); // Sat 23:59 PDT
    const fallRepeatedHour = toLocalDay(new Date('2026-11-01T09:30:00.000Z'), tz); // Sun 01:30 PST
    const fallLateNight = toLocalDay(new Date('2026-11-02T07:59:59.000Z'), tz); // Sun 23:59 PST
    const afterFall = toLocalDay(new Date('2026-11-02T08:00:00.000Z'), tz); // Mon 00:00 PST

    expect(beforeFall).toBe('2026-10-31');
    expect(fallRepeatedHour).toBe('2026-11-01');
    expect(fallLateNight).toBe('2026-11-01');
    expect(afterFall).toBe('2026-11-02');
    expect(addLocalDays(beforeFall, 1)).toBe('2026-11-01');
    expect(addLocalDays(fallLateNight, 1)).toBe('2026-11-02');
    expect(isChoreDueOnDay(weekendChore, fallRepeatedHour)).toBe(true);
    expect(isChoreDueOnDay(weekdayChore, fallLateNight)).toBe(false);
    expect(isChoreDueOnDay(weekdayChore, afterFall)).toBe(true);
  });
});

describe('makeCompletionId (Spec §§3.3, 5.1)', () => {
  it('builds deterministic IDs for each mode and race mode', () => {
    const day = parseLocalDay('2026-06-15');
    expect(makeCompletionId({ choreId: 'chore-1', mode: 'each', kidId: 'kid-1', date: day })).toBe(
      'chore-1_kid-1_2026-06-15'
    );
    expect(makeCompletionId({ choreId: 'chore-1', mode: 'race', kidId: 'kid-1', date: day })).toBe(
      'chore-1_race_2026-06-15'
    );
    expect(makeCompletionId({ choreId: 'chore-1', mode: 'race', kidId: 'kid-2', date: day })).toBe(
      'chore-1_race_2026-06-15'
    );
  });

  it('rejects empty choreId, empty kidId in each mode, or invalid date', () => {
    const day = parseLocalDay('2026-06-15');
    expect(() =>
      makeCompletionId({ choreId: '  ', mode: 'each', kidId: 'kid-1', date: day })
    ).toThrow(RangeError);
    expect(() =>
      makeCompletionId({ choreId: 'chore-1', mode: 'each', kidId: '', date: day })
    ).toThrow(RangeError);
    expect(() =>
      makeCompletionId({
        choreId: 'chore-1',
        mode: 'each',
        kidId: 'kid-1',
        date: 'not-a-date' as ReturnType<typeof parseLocalDay>
      })
    ).toThrow(RangeError);
  });
});

describe('computeKidChoreDayState (Spec §3.3)', () => {
  const day = parseLocalDay('2026-06-15');
  const kidNames: Record<string, string> = { 'kid-1': 'Riley', 'kid-2': 'Sam' };
  const resolveKidName = (id: string) => kidNames[id] ?? id;

  it('computes due, pending, approved, and sent_back states in each mode', () => {
    const chore = makeBaseChore({ mode: 'each', kidIds: ['kid-1', 'kid-2'] });

    expect(computeKidChoreDayState(chore, 'kid-1', day, null, resolveKidName)).toEqual({
      status: 'due',
      completionId: 'chore-1_kid-1_2026-06-15',
      countsAsDue: true,
      canSubmit: true,
      canUndo: false
    });

    const pending: CompletionLike = {
      id: 'chore-1_kid-1_2026-06-15',
      choreId: 'chore-1',
      kidId: 'kid-1',
      date: day,
      mode: 'each',
      status: 'pending',
      rewardCents: 50,
      submittedAt: '2026-06-15T15:00:00.000Z'
    };
    expect(computeKidChoreDayState(chore, 'kid-1', day, pending, resolveKidName)).toEqual({
      status: 'pending',
      completionId: 'chore-1_kid-1_2026-06-15',
      countsAsDue: true,
      canSubmit: false,
      canUndo: true,
      rewardCents: 50,
      submittedAt: '2026-06-15T15:00:00.000Z'
    });
    // Kid 2 is unaffected by Kid 1's completion in each mode
    expect(computeKidChoreDayState(chore, 'kid-2', day, pending, resolveKidName)).toEqual({
      status: 'due',
      completionId: 'chore-1_kid-2_2026-06-15',
      countsAsDue: true,
      canSubmit: true,
      canUndo: false
    });

    const approved: CompletionLike = {
      ...pending,
      status: 'approved',
      decidedAt: '2026-06-15T16:00:00.000Z',
      decidedBy: 'parent-1'
    };
    expect(computeKidChoreDayState(chore, 'kid-1', day, approved, resolveKidName)).toEqual({
      status: 'approved',
      completionId: 'chore-1_kid-1_2026-06-15',
      countsAsDue: true,
      canSubmit: false,
      canUndo: false,
      rewardCents: 50,
      submittedAt: '2026-06-15T15:00:00.000Z',
      decidedAt: '2026-06-15T16:00:00.000Z'
    });

    const sentBack: CompletionLike = {
      ...pending,
      status: 'sent_back',
      decidedAt: '2026-06-15T15:30:00.000Z',
      decidedBy: 'parent-1',
      reason: 'Missed behind the toaster'
    };
    expect(computeKidChoreDayState(chore, 'kid-1', day, sentBack, resolveKidName)).toEqual({
      status: 'sent_back',
      completionId: 'chore-1_kid-1_2026-06-15',
      countsAsDue: true,
      canSubmit: true,
      canUndo: false,
      rewardCents: 50,
      submittedAt: '2026-06-15T15:00:00.000Z',
      decidedAt: '2026-06-15T15:30:00.000Z',
      reason: 'Missed behind the toaster'
    });
  });

  it('computes taken_by_sibling (countsAsDue=false) in race mode and reopens for siblings on sent_back', () => {
    const raceChore = makeBaseChore({ mode: 'race', kidIds: ['kid-1', 'kid-2'] });

    const rileyPending: CompletionLike = {
      id: 'chore-1_race_2026-06-15',
      choreId: 'chore-1',
      kidId: 'kid-1',
      date: day,
      mode: 'race',
      status: 'pending',
      rewardCents: 50,
      submittedAt: '2026-06-15T15:00:00.000Z'
    };

    // Riley sees pending
    expect(computeKidChoreDayState(raceChore, 'kid-1', day, rileyPending, resolveKidName)).toEqual({
      status: 'pending',
      completionId: 'chore-1_race_2026-06-15',
      countsAsDue: true,
      canSubmit: false,
      canUndo: true,
      rewardCents: 50,
      submittedAt: '2026-06-15T15:00:00.000Z'
    });

    // Sam sees taken_by_sibling, cannot submit, and it does NOT count as due
    expect(computeKidChoreDayState(raceChore, 'kid-2', day, rileyPending, resolveKidName)).toEqual({
      status: 'taken_by_sibling',
      completionId: 'chore-1_race_2026-06-15',
      countsAsDue: false,
      canSubmit: false,
      canUndo: false,
      takenByKidId: 'kid-1',
      takenByKidName: 'Riley',
      siblingStatus: 'pending'
    });

    // When Riley's completion is approved, Sam still sees taken_by_sibling (approved)
    const rileyApproved: CompletionLike = {
      ...rileyPending,
      status: 'approved',
      decidedAt: '2026-06-15T16:00:00.000Z',
      decidedBy: 'parent-1'
    };
    expect(computeKidChoreDayState(raceChore, 'kid-2', day, rileyApproved, resolveKidName)).toEqual(
      {
        status: 'taken_by_sibling',
        completionId: 'chore-1_race_2026-06-15',
        countsAsDue: false,
        canSubmit: false,
        canUndo: false,
        takenByKidId: 'kid-1',
        takenByKidName: 'Riley',
        siblingStatus: 'approved'
      }
    );

    // When sent back, Riley sees sent_back with reason, and Sam sees due (reopened!)
    const rileySentBack: CompletionLike = {
      ...rileyPending,
      status: 'sent_back',
      decidedAt: '2026-06-15T15:30:00.000Z',
      decidedBy: 'parent-1',
      reason: 'Still soapy'
    };
    expect(computeKidChoreDayState(raceChore, 'kid-1', day, rileySentBack, resolveKidName)).toEqual(
      {
        status: 'sent_back',
        completionId: 'chore-1_race_2026-06-15',
        countsAsDue: true,
        canSubmit: true,
        canUndo: false,
        rewardCents: 50,
        submittedAt: '2026-06-15T15:00:00.000Z',
        decidedAt: '2026-06-15T15:30:00.000Z',
        reason: 'Still soapy'
      }
    );
    expect(computeKidChoreDayState(raceChore, 'kid-2', day, rileySentBack, resolveKidName)).toEqual(
      {
        status: 'due',
        completionId: 'chore-1_race_2026-06-15',
        countsAsDue: true,
        canSubmit: true,
        canUndo: false
      }
    );
  });

  it('returns null when chore is not due or kid is not assigned, while preserving own pending/approved completions', () => {
    const disabledChore = makeBaseChore({ enabled: false });
    expect(computeKidChoreDayState(disabledChore, 'kid-1', day, null, resolveKidName)).toBeNull();

    const unassignedChore = makeBaseChore({ kidIds: ['kid-2'] });
    expect(computeKidChoreDayState(unassignedChore, 'kid-1', day, null, resolveKidName)).toBeNull();

    // If kid already had an approved completion today before chore was disabled, preserve it
    const alreadyApproved: CompletionLike = {
      id: 'chore-1_kid-1_2026-06-15',
      choreId: 'chore-1',
      kidId: 'kid-1',
      date: day,
      mode: 'each',
      status: 'approved',
      rewardCents: 50,
      submittedAt: '2026-06-15T10:00:00.000Z',
      decidedAt: '2026-06-15T11:00:00.000Z'
    };
    expect(
      computeKidChoreDayState(disabledChore, 'kid-1', day, alreadyApproved, resolveKidName)?.status
    ).toBe('approved');
  });
});
