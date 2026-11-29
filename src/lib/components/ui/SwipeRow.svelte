<script lang="ts">
  import type { Snippet } from 'svelte';
  import {
    DEFAULT_SWIPE_MAX_TRAVEL_PX,
    DEFAULT_SWIPE_THRESHOLD_PX,
    classifySwipeAxis,
    computeSwipeOffset,
    computeSwipeProgress,
    resolveSwipeDecision,
    type SwipeGestureAxis
  } from './swipe-math';

  type RightTone = 'success' | 'accent';
  type LeftTone = 'danger' | 'warning';

  interface Props {
    onSwipeRight?: () => void;
    onSwipeLeft?: () => void;
    rightLabel?: string;
    leftLabel?: string;
    rightTone?: RightTone;
    leftTone?: LeftTone;
    disabled?: boolean;
    thresholdPx?: number;
    maxTravelPx?: number;
    vibrateOnTrigger?: boolean;
    class?: string;
    children: Snippet;
    actions?: Snippet;
  }

  let {
    onSwipeRight,
    onSwipeLeft,
    rightLabel = 'Approve',
    leftLabel = 'Send back',
    rightTone = 'success',
    leftTone = 'danger',
    disabled = false,
    thresholdPx = DEFAULT_SWIPE_THRESHOLD_PX,
    maxTravelPx = DEFAULT_SWIPE_MAX_TRAVEL_PX,
    vibrateOnTrigger = true,
    class: className = '',
    children,
    actions
  }: Props = $props();

  const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, label, [data-no-swipe]';

  let activePointerId = $state<number | null>(null);
  let gestureAxis = $state<SwipeGestureAxis>('undecided');
  let startX = $state(0);
  let startY = $state(0);
  let lastX = $state(0);
  let lastTime = $state(0);
  let velocityX = $state(0);
  let offsetX = $state(0);

  const canSwipeRight = $derived(!disabled && typeof onSwipeRight === 'function');
  const canSwipeLeft = $derived(!disabled && typeof onSwipeLeft === 'function');
  const isSwipeable = $derived(canSwipeRight || canSwipeLeft);
  const isDragging = $derived(activePointerId !== null && gestureAxis === 'horizontal');
  const progress = $derived(computeSwipeProgress(offsetX, thresholdPx));

  const rightSurfaceClass = $derived.by(() => {
    switch (rightTone) {
      case 'success':
        return 'bg-status-success-soft text-status-success';
      case 'accent':
        return 'bg-accent-soft text-accent-strong';
      default: {
        const exhaustiveCheck: never = rightTone;
        return exhaustiveCheck;
      }
    }
  });

  const leftSurfaceClass = $derived.by(() => {
    switch (leftTone) {
      case 'danger':
        return 'bg-status-danger-soft text-status-danger';
      case 'warning':
        return 'bg-status-warning-soft text-status-warning';
      default: {
        const exhaustiveCheck: never = leftTone;
        return exhaustiveCheck;
      }
    }
  });

  function prefersReducedMotion(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function triggerHaptic(): void {
    if (!vibrateOnTrigger || prefersReducedMotion()) {
      return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(12);
    }
  }

  function isInteractiveTarget(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest(INTERACTIVE_SELECTOR) !== null;
  }

  function handlePointerDown(event: PointerEvent): void {
    if (!isSwipeable) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    if (isInteractiveTarget(event.target)) {
      return;
    }

    activePointerId = event.pointerId;
    gestureAxis = 'undecided';
    startX = event.clientX;
    startY = event.clientY;
    lastX = event.clientX;
    lastTime = event.timeStamp;
    velocityX = 0;
    offsetX = 0;
  }

  function handlePointerMove(event: PointerEvent): void {
    if (activePointerId !== event.pointerId) {
      return;
    }

    const dx = event.clientX - startX;
    const dy = event.clientY - startY;

    if (gestureAxis === 'undecided') {
      const nextAxis = classifySwipeAxis(dx, dy);
      switch (nextAxis) {
        case 'undecided':
          return;
        case 'vertical':
          activePointerId = null;
          gestureAxis = 'vertical';
          offsetX = 0;
          return;
        case 'horizontal': {
          gestureAxis = 'horizontal';
          const currentTarget = event.currentTarget as HTMLElement | null;
          currentTarget?.setPointerCapture?.(event.pointerId);
          break;
        }
        default: {
          const exhaustiveCheck: never = nextAxis;
          return exhaustiveCheck;
        }
      }
    }

    if (gestureAxis !== 'horizontal') {
      return;
    }

    const dt = event.timeStamp - lastTime;
    if (dt > 0) {
      velocityX = (event.clientX - lastX) / dt;
    }
    lastX = event.clientX;
    lastTime = event.timeStamp;

    offsetX = computeSwipeOffset(dx, {
      canSwipeRight,
      canSwipeLeft,
      thresholdPx,
      maxTravelPx
    });
  }

  function finishGesture(event: PointerEvent, cancelled: boolean): void {
    if (activePointerId !== event.pointerId) {
      return;
    }

    const currentTarget = event.currentTarget as HTMLElement | null;
    if (currentTarget?.hasPointerCapture?.(event.pointerId)) {
      currentTarget.releasePointerCapture(event.pointerId);
    }

    const finalOffset = offsetX;
    const finalVelocity = velocityX;
    const wasHorizontal = gestureAxis === 'horizontal';

    activePointerId = null;
    gestureAxis = 'undecided';
    offsetX = 0;
    velocityX = 0;

    if (cancelled || !wasHorizontal) {
      return;
    }

    const decision = resolveSwipeDecision(finalOffset, finalVelocity, {
      canSwipeRight,
      canSwipeLeft,
      thresholdPx,
      maxTravelPx
    });

    switch (decision.kind) {
      case 'none':
        return;
      case 'trigger':
        switch (decision.direction) {
          case 'right':
            triggerHaptic();
            onSwipeRight?.();
            return;
          case 'left':
            triggerHaptic();
            onSwipeLeft?.();
            return;
          default: {
            const exhaustiveDir: never = decision.direction;
            return exhaustiveDir;
          }
        }
      default: {
        const exhaustiveDecision: never = decision;
        return exhaustiveDecision;
      }
    }
  }
  function swipeListeners(node: HTMLElement) {
    const onPointerUp = (event: PointerEvent) => finishGesture(event, false);
    const onPointerCancel = (event: PointerEvent) => finishGesture(event, true);

    node.addEventListener('pointerdown', handlePointerDown);
    node.addEventListener('pointermove', handlePointerMove);
    node.addEventListener('pointerup', onPointerUp);
    node.addEventListener('pointercancel', onPointerCancel);

    return {
      destroy() {
        node.removeEventListener('pointerdown', handlePointerDown);
        node.removeEventListener('pointermove', handlePointerMove);
        node.removeEventListener('pointerup', onPointerUp);
        node.removeEventListener('pointercancel', onPointerCancel);
      }
    };
  }
</script>

<div class={`relative overflow-hidden rounded-2xl ${className}`}>
  {#if canSwipeRight || canSwipeLeft}
    <div
      aria-hidden="true"
      class="pointer-events-none absolute inset-0 flex items-stretch justify-between"
    >
      <div
        class={`flex items-center gap-2 px-4 text-sm font-bold transition-opacity duration-150 motion-reduce:transition-none ${rightSurfaceClass}`}
        style:opacity={offsetX > 4 ? Math.max(0.25, progress) : 0}
      >
        {#if canSwipeRight}
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="h-5 w-5 shrink-0"
          >
            <path d="M5 12l5 5L20 7" />
          </svg>
          <span>{rightLabel}</span>
        {/if}
      </div>

      <div
        class={`flex items-center gap-2 px-4 text-sm font-bold transition-opacity duration-150 motion-reduce:transition-none ${leftSurfaceClass}`}
        style:opacity={offsetX < -4 ? Math.max(0.25, progress) : 0}
      >
        {#if canSwipeLeft}
          <span>{leftLabel}</span>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="h-5 w-5 shrink-0"
          >
            <path d="M9 14L4 9l5-5" />
            <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
          </svg>
        {/if}
      </div>
    </div>
  {/if}

  <div
    data-swipe-surface
    use:swipeListeners
    style:transform={offsetX !== 0 ? `translate3d(${offsetX}px, 0, 0)` : undefined}
    class={`relative touch-pan-y bg-surface ${
      isDragging
        ? 'transition-none select-none'
        : 'transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
    }`}
  >
    {@render children()}
    {#if actions}
      <div class="mt-3 flex flex-wrap items-center gap-2" data-no-swipe>
        {@render actions()}
      </div>
    {/if}
  </div>
</div>
