<script lang="ts">
  import { computeCountUpDurationMs, formatUsdCents, interpolateCents } from './count-up';

  interface Props {
    cents: number;
    fromCents?: number;
    durationMs?: number;
    reducedMotion?: boolean;
    class?: string;
  }

  let { cents, fromCents, durationMs, reducedMotion, class: className = '' }: Props = $props();

  let displayedCents = $state<number | null>(null);
  let lastTargetCents: number | null = null;
  let currentRenderedCents = 0;

  const targetFormatted = $derived(formatUsdCents(cents));
  const displayedFormatted = $derived(formatUsdCents(displayedCents ?? cents));

  function isReducedMotionActive(override: boolean | undefined): boolean {
    if (override !== undefined) {
      return override;
    }
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  $effect(() => {
    const target = cents;
    const start =
      lastTargetCents === null
        ? fromCents !== undefined
          ? fromCents
          : target
        : currentRenderedCents;
    lastTargetCents = target;

    const reduced = isReducedMotionActive(reducedMotion);
    const totalDuration =
      durationMs !== undefined
        ? reduced
          ? 0
          : Math.max(0, durationMs)
        : computeCountUpDurationMs(start, target, { reducedMotion: reduced });

    if (totalDuration <= 0 || start === target || typeof requestAnimationFrame !== 'function') {
      currentRenderedCents = target;
      displayedCents = target;
      return;
    }

    currentRenderedCents = start;
    displayedCents = start;

    let frameId: number | null = null;
    let startedAt: number | null = null;

    const step = (timestamp: number) => {
      if (startedAt === null) {
        startedAt = timestamp;
      }

      const elapsed = timestamp - startedAt;
      const progress = Math.min(1, elapsed / totalDuration);
      const nextValue = interpolateCents(start, target, progress, { reducedMotion: reduced });

      currentRenderedCents = nextValue;
      displayedCents = nextValue;

      if (progress < 1) {
        frameId = requestAnimationFrame(step);
      } else {
        frameId = null;
      }
    };

    frameId = requestAnimationFrame(step);

    return () => {
      if (frameId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frameId);
      }
    };
  });
</script>

<span class={`inline-block tabular-nums ${className}`}>
  <span class="sr-only">{targetFormatted}</span>
  <span aria-hidden="true">{displayedFormatted}</span>
</span>
