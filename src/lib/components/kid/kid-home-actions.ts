import type { RequestKind } from '$lib/server/domain';

export type KidHomeActionResult<T extends Record<string, unknown> = Record<string, never>> =
  | ({ readonly ok: true } & T)
  | { readonly ok: false; readonly error: string; readonly code?: string };

async function postKidHomeApi<T extends Record<string, unknown>>(
  body: Record<string, unknown>,
  options: { keepalive?: boolean } = {}
): Promise<KidHomeActionResult<T>> {
  try {
    const response = await fetch('/api/kid/home', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json'
      },
      body: JSON.stringify(body),
      keepalive: options.keepalive ?? false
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
          : 'Could not complete that action. Please try again.',
      code: typeof payload.code === 'string' ? payload.code : undefined
    };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach ChoreDojo. Check your connection and try again.'
    };
  }
}

export function checkChoreRequest(choreId: string): Promise<KidHomeActionResult> {
  return postKidHomeApi({ action: 'checkChore', choreId });
}

export function undoCompletionRequest(completionId: string): Promise<KidHomeActionResult> {
  return postKidHomeApi({ action: 'undoCompletion', completionId });
}

export function toggleHabitRequest(
  habitId: string,
  checked: boolean
): Promise<KidHomeActionResult<{ habitCheck: { habitId: string; checked: boolean } }>> {
  return postKidHomeApi<{ habitCheck: { habitId: string; checked: boolean } }>({
    action: 'toggleHabit',
    habitId,
    checked
  });
}

export function createKidRequest(input: {
  kind: RequestKind;
  name: string;
  icon: string;
  amountCents: number;
}): Promise<KidHomeActionResult> {
  return postKidHomeApi({
    action: 'createRequest',
    kind: input.kind,
    name: input.name,
    icon: input.icon,
    amountCents: input.amountCents
  });
}

export function cancelKidRequest(requestId: string): Promise<KidHomeActionResult> {
  return postKidHomeApi({ action: 'cancelRequest', requestId });
}

export function toggleCelebrationsRequest(
  enabled: boolean
): Promise<KidHomeActionResult<{ celebrationsOn: boolean }>> {
  return postKidHomeApi<{ celebrationsOn: boolean }>({
    action: 'toggleCelebrations',
    enabled
  });
}

export function dismissCelebrationsRequest(
  celebrationIds: readonly string[]
): Promise<KidHomeActionResult<{ markedCount: number }>> {
  return postKidHomeApi<{ markedCount: number }>(
    {
      action: 'dismissCelebrations',
      celebrationIds: [...celebrationIds]
    },
    { keepalive: true }
  );
}
