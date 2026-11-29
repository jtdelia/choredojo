import type { FamilyService, FamilyStatus } from './family-service';

export const DEFAULT_HEALTH_TIMEOUT_MS = 3500;

export async function probeFamilyStatus(
  familyService: FamilyService,
  timeoutMs: number = DEFAULT_HEALTH_TIMEOUT_MS
): Promise<FamilyStatus> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const statusPromise = familyService.getFamilyStatus();
  // Prevent unhandled rejection if the timeout wins and Firestore rejects later.
  statusPromise.catch(() => {});

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Firestore status check timed out after ${timeoutMs}ms.`));
    }, timeoutMs);
    timer.unref?.();
  });

  try {
    return await Promise.race([statusPromise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
