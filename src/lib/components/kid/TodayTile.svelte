<script lang="ts">
  import type { KidHomeTodayTileView } from '$lib/server/family-service';
  import { computeProgressRingGeometry, formatStreakLabel } from './home-helpers';

  interface Props {
    todayTile: KidHomeTodayTileView;
  }

  let { todayTile }: Props = $props();

  const RING_RADIUS = 26;
  const ring = $derived(
    computeProgressRingGeometry(todayTile.doneCount, todayTile.dueCount, RING_RADIUS)
  );
  const progressText = $derived(
    todayTile.dueCount === 0
      ? 'Nothing due today'
      : `${todayTile.doneCount} of ${todayTile.dueCount} done`
  );
</script>

<section
  aria-label="Today"
  data-testid="tile-today"
  class="flex items-center gap-3.5 rounded-2xl border border-border bg-surface p-4 shadow-sm"
>
  <div
    role="progressbar"
    aria-label="Today's progress"
    aria-valuemin={0}
    aria-valuemax={Math.max(1, todayTile.dueCount)}
    aria-valuenow={Math.min(todayTile.doneCount, Math.max(1, todayTile.dueCount))}
    aria-valuetext={progressText}
    class="relative flex h-16 w-16 shrink-0 items-center justify-center"
  >
    <svg viewBox="0 0 64 64" class="h-16 w-16 -rotate-90" aria-hidden="true">
      <circle
        cx="32"
        cy="32"
        r={RING_RADIUS}
        fill="none"
        stroke="currentColor"
        stroke-width="6"
        class="text-surface-subtle"
      />
      <circle
        cx="32"
        cy="32"
        r={RING_RADIUS}
        fill="none"
        stroke="currentColor"
        stroke-width="6"
        stroke-linecap="round"
        stroke-dasharray={ring.circumference}
        stroke-dashoffset={ring.dashOffset}
        class="text-accent transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none"
      />
    </svg>
    <span class="absolute font-display text-xs font-extrabold text-ink tabular-nums">
      {todayTile.doneCount}/{todayTile.dueCount}
    </span>
  </div>

  <div class="min-w-0 flex-1">
    <p class="text-xs font-semibold tracking-wide text-ink-muted uppercase">Today</p>
    <p class="mt-0.5 truncate text-base font-bold text-ink">{progressText}</p>
    <p class="mt-1 text-xs font-semibold text-accent-strong">
      {formatStreakLabel(todayTile.streak)}
    </p>
  </div>
</section>
