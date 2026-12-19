export type SwipeDirection = 'right' | 'left';
export type SwipeGestureAxis = 'undecided' | 'horizontal' | 'vertical';

export type SwipeDecision = { kind: 'none' } | { kind: 'trigger'; direction: SwipeDirection };

export interface SwipeConfig {
  canSwipeRight: boolean;
  canSwipeLeft: boolean;
  thresholdPx?: number;
  maxTravelPx?: number;
  lockAxisPx?: number;
  velocityThresholdPxPerMs?: number;
  minFlickOffsetPx?: number;
  rubberBandFactor?: number;
}

export const DEFAULT_SWIPE_THRESHOLD_PX = 84;
export const DEFAULT_SWIPE_MAX_TRAVEL_PX = 128;
export const DEFAULT_SWIPE_LOCK_AXIS_PX = 10;
export const DEFAULT_SWIPE_VELOCITY_THRESHOLD = 0.6;
export const DEFAULT_SWIPE_MIN_FLICK_OFFSET_PX = 28;
export const DEFAULT_SWIPE_RUBBER_BAND_FACTOR = 0.25;

export function classifySwipeAxis(
  dx: number,
  dy: number,
  lockAxisPx = DEFAULT_SWIPE_LOCK_AXIS_PX
): SwipeGestureAxis {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);

  if (absX < lockAxisPx && absY < lockAxisPx) {
    return 'undecided';
  }

  return absX >= absY ? 'horizontal' : 'vertical';
}

export function computeSwipeOffset(rawDx: number, config: SwipeConfig): number {
  if (!Number.isFinite(rawDx) || rawDx === 0) {
    return 0;
  }

  if (rawDx > 0 && !config.canSwipeRight) {
    return 0;
  }

  if (rawDx < 0 && !config.canSwipeLeft) {
    return 0;
  }

  const maxTravel = Math.max(1, config.maxTravelPx ?? DEFAULT_SWIPE_MAX_TRAVEL_PX);
  const rubberBand = Math.max(
    0,
    Math.min(1, config.rubberBandFactor ?? DEFAULT_SWIPE_RUBBER_BAND_FACTOR)
  );
  const absDx = Math.abs(rawDx);
  const sign = rawDx > 0 ? 1 : -1;

  if (absDx <= maxTravel) {
    return rawDx;
  }

  const extra = absDx - maxTravel;
  return sign * (maxTravel + extra * rubberBand);
}

export function computeSwipeProgress(
  offsetPx: number,
  thresholdPx = DEFAULT_SWIPE_THRESHOLD_PX
): number {
  if (!Number.isFinite(offsetPx) || thresholdPx <= 0) {
    return 0;
  }

  return Math.max(0, Math.min(1, Math.abs(offsetPx) / thresholdPx));
}

export function resolveSwipeDecision(
  offsetPx: number,
  velocityPxPerMs: number,
  config: SwipeConfig
): SwipeDecision {
  const threshold = Math.max(1, config.thresholdPx ?? DEFAULT_SWIPE_THRESHOLD_PX);
  const velocityThreshold = Math.max(
    0.05,
    config.velocityThresholdPxPerMs ?? DEFAULT_SWIPE_VELOCITY_THRESHOLD
  );
  const minFlickOffset = Math.max(0, config.minFlickOffsetPx ?? DEFAULT_SWIPE_MIN_FLICK_OFFSET_PX);

  if (
    config.canSwipeRight &&
    (offsetPx >= threshold || (offsetPx >= minFlickOffset && velocityPxPerMs >= velocityThreshold))
  ) {
    return { kind: 'trigger', direction: 'right' };
  }

  if (
    config.canSwipeLeft &&
    (offsetPx <= -threshold ||
      (offsetPx <= -minFlickOffset && velocityPxPerMs <= -velocityThreshold))
  ) {
    return { kind: 'trigger', direction: 'left' };
  }

  return { kind: 'none' };
}
