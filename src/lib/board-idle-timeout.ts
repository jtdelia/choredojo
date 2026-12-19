export const BOARD_PARENT_IDLE_TIMEOUT_MS = 5 * 60 * 1000;
export const BOARD_IDLE_RETURN_MS = 2 * 60 * 1000;

export function boardIdleTimeoutMs(canAccessParent: boolean): number {
  return canAccessParent ? BOARD_PARENT_IDLE_TIMEOUT_MS : BOARD_IDLE_RETURN_MS;
}
