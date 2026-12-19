export interface SheetDismissOptions {
  thresholdPx?: number;
  velocityThresholdPxPerMs?: number;
  minFlickOffsetPx?: number;
}

export const DEFAULT_SHEET_DISMISS_THRESHOLD_PX = 96;
export const DEFAULT_SHEET_DISMISS_VELOCITY = 0.55;
export const DEFAULT_SHEET_MIN_FLICK_OFFSET_PX = 24;

export function computeSheetDragOffset(rawDy: number): number {
  if (!Number.isFinite(rawDy) || rawDy <= 0) {
    return 0;
  }

  return rawDy;
}

export function shouldDismissSheet(
  offsetY: number,
  velocityPxPerMs: number,
  options: SheetDismissOptions = {}
): boolean {
  if (!Number.isFinite(offsetY) || offsetY <= 0) {
    return false;
  }

  const threshold = Math.max(1, options.thresholdPx ?? DEFAULT_SHEET_DISMISS_THRESHOLD_PX);
  const velocityThreshold = Math.max(
    0.05,
    options.velocityThresholdPxPerMs ?? DEFAULT_SHEET_DISMISS_VELOCITY
  );
  const minFlickOffset = Math.max(0, options.minFlickOffsetPx ?? DEFAULT_SHEET_MIN_FLICK_OFFSET_PX);

  if (offsetY >= threshold) {
    return true;
  }

  return (
    Number.isFinite(velocityPxPerMs) &&
    offsetY >= minFlickOffset &&
    velocityPxPerMs >= velocityThreshold
  );
}
