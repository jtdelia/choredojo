export const BELT_IDS = [
  'white',
  'yellow',
  'orange',
  'green',
  'blue',
  'purple',
  'brown',
  'black'
] as const;

export type BeltId = (typeof BELT_IDS)[number];

export interface BeltStep {
  id: BeltId;
  name: string;
  minPerfectDays: number;
}

export type BeltLadder = readonly BeltStep[];

const BELT_ID_SET = new Set<string>(BELT_IDS);

export const DEFAULT_BELT_LADDER: BeltLadder = Object.freeze([
  Object.freeze({ id: 'white', name: 'White', minPerfectDays: 0 }),
  Object.freeze({ id: 'yellow', name: 'Yellow', minPerfectDays: 7 }),
  Object.freeze({ id: 'orange', name: 'Orange', minPerfectDays: 20 }),
  Object.freeze({ id: 'green', name: 'Green', minPerfectDays: 40 }),
  Object.freeze({ id: 'blue', name: 'Blue', minPerfectDays: 70 }),
  Object.freeze({ id: 'purple', name: 'Purple', minPerfectDays: 100 }),
  Object.freeze({ id: 'brown', name: 'Brown', minPerfectDays: 150 }),
  Object.freeze({ id: 'black', name: 'Black', minPerfectDays: 200 })
]);

export function isValidBeltId(value: string): value is BeltId {
  return BELT_ID_SET.has(value);
}

export function cloneDefaultBeltLadder(): BeltStep[] {
  return DEFAULT_BELT_LADDER.map((step) => ({ ...step }));
}

export function assertValidBeltLadder(ladder: readonly BeltStep[]): void {
  if (!Array.isArray(ladder) || ladder.length !== BELT_IDS.length) {
    throw new RangeError(`Belt ladder must contain all ${BELT_IDS.length} belts in order.`);
  }

  for (let i = 0; i < BELT_IDS.length; i++) {
    const step = ladder[i];
    const expectedId = BELT_IDS[i];

    if (!step || step.id !== expectedId) {
      throw new RangeError(
        `Belt ladder step ${i} must have id "${expectedId}", received "${String(step?.id)}".`
      );
    }

    if (typeof step.name !== 'string' || step.name.trim().length === 0) {
      throw new RangeError(`Belt "${step.id}" must have a non-empty name.`);
    }

    if (
      typeof step.minPerfectDays !== 'number' ||
      !Number.isSafeInteger(step.minPerfectDays) ||
      step.minPerfectDays < 0
    ) {
      throw new RangeError(
        `Belt "${step.id}" minPerfectDays must be a non-negative integer, received ${String(step.minPerfectDays)}.`
      );
    }

    if (i === 0 && step.minPerfectDays !== 0) {
      throw new RangeError('White belt must start at 0 perfect days.');
    }

    if (i > 0 && step.minPerfectDays <= ladder[i - 1].minPerfectDays) {
      throw new RangeError(
        `Belt "${step.id}" minPerfectDays (${step.minPerfectDays}) must be strictly greater than "${ladder[i - 1].id}" (${ladder[i - 1].minPerfectDays}).`
      );
    }
  }
}

export function computeBeltForPerfectDays(
  perfectDays: number,
  ladder: BeltLadder = DEFAULT_BELT_LADDER,
  currentBelt?: BeltId
): BeltId {
  assertValidBeltLadder(ladder);

  if (typeof perfectDays !== 'number' || !Number.isSafeInteger(perfectDays) || perfectDays < 0) {
    throw new RangeError(
      `perfectDays must be a non-negative integer, received ${String(perfectDays)}.`
    );
  }

  let earnedIndex = 0;
  for (let i = 0; i < ladder.length; i++) {
    if (perfectDays >= ladder[i].minPerfectDays) {
      earnedIndex = i;
    } else {
      break;
    }
  }

  if (currentBelt) {
    const currentIndex = BELT_IDS.indexOf(currentBelt);
    if (currentIndex > earnedIndex) {
      return currentBelt;
    }
  }

  return ladder[earnedIndex].id;
}
