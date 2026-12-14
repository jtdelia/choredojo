export interface GoalJarProgress {
  readonly fillPct: number;
  readonly percent: number;
  readonly remainingCents: number;
  readonly reached: boolean;
}

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeGoalJarProgress(balanceCents: number, targetCents: number): GoalJarProgress {
  const safeTarget = Number.isFinite(targetCents) && targetCents > 0 ? targetCents : 0;
  const safeBalance = Number.isFinite(balanceCents) && balanceCents > 0 ? balanceCents : 0;

  if (safeTarget <= 0) {
    return {
      fillPct: 0,
      percent: 0,
      remainingCents: 0,
      reached: false
    };
  }

  const ratio = Math.min(1, Math.max(0, safeBalance / safeTarget));
  const fillPct = roundTwoDecimals(ratio * 100);
  const percent = Math.min(100, Math.max(0, Math.round(ratio * 100)));
  const remainingCents = Math.max(0, safeTarget - safeBalance);
  const reached = safeBalance >= safeTarget;

  return {
    fillPct,
    percent,
    remainingCents,
    reached
  };
}
