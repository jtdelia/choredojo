import type { GoalRecord } from '$lib/server/store';

export type KidWalletActionResult<T extends Record<string, unknown> = Record<string, never>> =
  | ({ readonly ok: true } & T)
  | { readonly ok: false; readonly error: string; readonly code?: string };

async function postKidGoalsApi<T extends Record<string, unknown>>(
  body: Record<string, unknown>
): Promise<KidWalletActionResult<T>> {
  try {
    const response = await fetch('/api/kid/wallet/goals', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json'
      },
      body: JSON.stringify(body)
    });

    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (response.ok && payload.ok === true) {
      return payload as { readonly ok: true } & T;
    }

    return {
      ok: false,
      error:
        typeof payload.error === 'string' && payload.error.length > 0
          ? payload.error
          : 'Could not update your goal. Please try again.',
      code: typeof payload.code === 'string' ? payload.code : undefined
    };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach ChoreDojo. Check your connection and try again.'
    };
  }
}

export function createKidGoalRequest(input: {
  name: string;
  targetCents: number;
}): Promise<KidWalletActionResult<{ goal: GoalRecord }>> {
  return postKidGoalsApi<{ goal: GoalRecord }>({
    action: 'createGoal',
    name: input.name,
    targetCents: input.targetCents
  });
}

export function updateKidGoalRequest(input: {
  goalId: string;
  name?: string;
  targetCents?: number;
}): Promise<KidWalletActionResult<{ goal: GoalRecord }>> {
  return postKidGoalsApi<{ goal: GoalRecord }>({
    action: 'updateGoal',
    goalId: input.goalId,
    name: input.name,
    targetCents: input.targetCents
  });
}

export function depositToKidGoalRequest(input: {
  goalId: string;
  amountCents: number;
  depositId?: string;
}): Promise<
  KidWalletActionResult<{
    goal: GoalRecord;
    depositedCents: number;
    spendableCents: number;
    availableBeforeCents: number;
    availableAfterCents: number;
    remainingBeforeCents: number;
  }>
> {
  return postKidGoalsApi({
    action: 'depositToGoal',
    goalId: input.goalId,
    amountCents: input.amountCents,
    depositId: input.depositId
  });
}
