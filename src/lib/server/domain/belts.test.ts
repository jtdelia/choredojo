import { describe, expect, it } from 'vitest';
import {
  assertValidBeltLadder,
  BELT_IDS,
  cloneDefaultBeltLadder,
  computeBeltForPerfectDays,
  DEFAULT_BELT_LADDER,
  isValidBeltId
} from './belts';

describe('belt ladder', () => {
  it('defines the Spec section 3.8 default belt ladder', () => {
    expect(BELT_IDS).toEqual([
      'white',
      'yellow',
      'orange',
      'green',
      'blue',
      'purple',
      'brown',
      'black'
    ]);

    expect(DEFAULT_BELT_LADDER).toEqual([
      { id: 'white', name: 'White', minPerfectDays: 0 },
      { id: 'yellow', name: 'Yellow', minPerfectDays: 7 },
      { id: 'orange', name: 'Orange', minPerfectDays: 20 },
      { id: 'green', name: 'Green', minPerfectDays: 40 },
      { id: 'blue', name: 'Blue', minPerfectDays: 70 },
      { id: 'purple', name: 'Purple', minPerfectDays: 100 },
      { id: 'brown', name: 'Brown', minPerfectDays: 150 },
      { id: 'black', name: 'Black', minPerfectDays: 200 }
    ]);

    expect(() => assertValidBeltLadder(DEFAULT_BELT_LADDER)).not.toThrow();
    expect(cloneDefaultBeltLadder()).toEqual(DEFAULT_BELT_LADDER);
    expect(cloneDefaultBeltLadder()).not.toBe(DEFAULT_BELT_LADDER);
  });

  it('validates custom strictly increasing ladders starting at White = 0', () => {
    const custom = cloneDefaultBeltLadder().map((step, i) => ({
      ...step,
      minPerfectDays: i * 10
    }));
    expect(() => assertValidBeltLadder(custom)).not.toThrow();
  });

  it('rejects invalid ladders (wrong length, wrong order, non-zero White, non-increasing, fractional, or empty names)', () => {
    // Missing belt
    expect(() => assertValidBeltLadder(DEFAULT_BELT_LADDER.slice(0, 7))).toThrow(RangeError);

    // Non-zero White
    const nonZeroWhite = cloneDefaultBeltLadder();
    nonZeroWhite[0] = { ...nonZeroWhite[0], minPerfectDays: 1 };
    expect(() => assertValidBeltLadder(nonZeroWhite)).toThrow(RangeError);

    // Equal adjacent thresholds (not strictly increasing)
    const duplicateThreshold = cloneDefaultBeltLadder();
    duplicateThreshold[2] = { ...duplicateThreshold[2], minPerfectDays: 7 };
    expect(() => assertValidBeltLadder(duplicateThreshold)).toThrow(RangeError);

    // Decreasing thresholds
    const decreasing = cloneDefaultBeltLadder();
    decreasing[3] = { ...decreasing[3], minPerfectDays: 15 };
    expect(() => assertValidBeltLadder(decreasing)).toThrow(RangeError);

    // Wrong belt order
    const swapped = cloneDefaultBeltLadder();
    [swapped[1], swapped[2]] = [swapped[2], swapped[1]];
    expect(() => assertValidBeltLadder(swapped)).toThrow(RangeError);

    // Fractional threshold
    const fractional = cloneDefaultBeltLadder();
    fractional[1] = { ...fractional[1], minPerfectDays: 7.5 };
    expect(() => assertValidBeltLadder(fractional)).toThrow(RangeError);

    // Empty name
    const emptyName = cloneDefaultBeltLadder();
    emptyName[1] = { ...emptyName[1], name: '   ' };
    expect(() => assertValidBeltLadder(emptyName)).toThrow(RangeError);
  });

  it('computes belt rank from perfect days and never demotes below currentBelt', () => {
    expect(computeBeltForPerfectDays(0)).toBe('white');
    expect(computeBeltForPerfectDays(6)).toBe('white');
    expect(computeBeltForPerfectDays(7)).toBe('yellow');
    expect(computeBeltForPerfectDays(20)).toBe('orange');
    expect(computeBeltForPerfectDays(40)).toBe('green');
    expect(computeBeltForPerfectDays(70)).toBe('blue');
    expect(computeBeltForPerfectDays(100)).toBe('purple');
    expect(computeBeltForPerfectDays(150)).toBe('brown');
    expect(computeBeltForPerfectDays(200)).toBe('black');
    expect(computeBeltForPerfectDays(999)).toBe('black');

    // Raising ladder thresholds never demotes an existing belt
    const harderLadder = cloneDefaultBeltLadder().map((step, i) => ({
      ...step,
      minPerfectDays: i * 50
    }));
    expect(computeBeltForPerfectDays(40, harderLadder, 'green')).toBe('green');
    expect(computeBeltForPerfectDays(200, harderLadder, 'green')).toBe('blue');
  });

  it('validates belt IDs', () => {
    expect(isValidBeltId('white')).toBe(true);
    expect(isValidBeltId('black')).toBe(true);
    expect(isValidBeltId('gold')).toBe(false);
  });
});
