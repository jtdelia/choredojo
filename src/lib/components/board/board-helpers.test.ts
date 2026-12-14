import { describe, expect, it } from 'vitest';
import { parseLocalDay } from '$lib/server/domain';
import {
  describeBoardChoreStatus,
  formatBoardDateHeading,
  getBoardGridLayoutClass
} from './board-helpers';

describe('board UI helpers', () => {
  it('formats a LocalDay into a concise weekday + month + day label independent of local timezone', () => {
    expect(formatBoardDateHeading(parseLocalDay('2026-06-15'))).toBe('Mon, Jun 15');
    expect(formatBoardDateHeading(parseLocalDay('2026-01-01'))).toBe('Thu, Jan 1');
    expect(formatBoardDateHeading(parseLocalDay('2026-12-31'))).toBe('Thu, Dec 31');
  });

  it('selects horizontal scroll on mobile and appropriate landscape tablet columns by kid count', () => {
    const one = getBoardGridLayoutClass(1);
    expect(one).toContain('overflow-x-auto');
    expect(one).toContain('snap-x');
    expect(one).toContain('md:grid-cols-1');

    const two = getBoardGridLayoutClass(2);
    expect(two).toContain('overflow-x-auto');
    expect(two).toContain('md:grid-cols-2');

    const three = getBoardGridLayoutClass(3);
    expect(three).toContain('lg:grid-cols-3');

    const four = getBoardGridLayoutClass(4);
    expect(four).toContain('xl:grid-cols-4');
  });

  it('produces clear read-only status badges for every chore state', () => {
    expect(
      describeBoardChoreStatus({
        choreId: 'c1',
        name: 'Dishes',
        icon: 'dishes',
        mode: 'each',
        rewardCents: 100,
        status: 'due',
        countsAsDue: true
      }).label
    ).toBe('To do');

    expect(
      describeBoardChoreStatus({
        choreId: 'c2',
        name: 'Trash',
        icon: 'trash',
        mode: 'each',
        rewardCents: 75,
        status: 'pending',
        countsAsDue: true
      }).label
    ).toBe('Waiting for approval');

    expect(
      describeBoardChoreStatus({
        choreId: 'c3',
        name: 'Make bed',
        icon: 'bed',
        mode: 'each',
        rewardCents: 50,
        status: 'approved',
        countsAsDue: true
      }).label
    ).toBe('Earned $0.50');

    const sentBack = describeBoardChoreStatus({
      choreId: 'c4',
      name: 'Feed dog',
      icon: 'pet',
      mode: 'each',
      rewardCents: 50,
      status: 'sent_back',
      countsAsDue: true,
      reason: 'Refill water bowl'
    });
    expect(sentBack.label).toBe('Sent back');
    expect(sentBack.detail).toBe('Refill water bowl');

    const taken = describeBoardChoreStatus({
      choreId: 'c5',
      name: 'Walk dog',
      icon: 'pet',
      mode: 'race',
      rewardCents: 100,
      status: 'taken_by_sibling',
      countsAsDue: false,
      takenByKidId: 'kid-1',
      takenByName: 'Riley',
      siblingStatus: 'pending'
    });
    expect(taken.label).toBe("Riley's on it");
    expect(taken.muted).toBe(true);
  });
});
