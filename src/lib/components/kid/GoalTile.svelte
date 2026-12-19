<script lang="ts">
  import { formatUsdCents } from '$lib/components/ui/count-up';
  import type { KidHomeGoalTileView } from '$lib/server/family-service';
  import GoalJarVisual from './GoalJarVisual.svelte';

  interface Props {
    goalTile: KidHomeGoalTileView;
  }

  let { goalTile }: Props = $props();
</script>

<section
  aria-label="Goal"
  data-testid="tile-goal"
  class="flex flex-col justify-between rounded-2xl border border-border bg-surface p-4 shadow-sm"
>
  <p class="text-xs font-semibold tracking-wide text-ink-muted uppercase">Goal</p>

  {#if goalTile.nearestGoal}
    {@const goal = goalTile.nearestGoal}
    <div class="mt-2.5 flex items-center gap-3.5">
      <GoalJarVisual
        name={goal.name}
        balanceCents={goal.balanceCents}
        targetCents={goal.targetCents}
        size="sm"
      />

      <div class="min-w-0 flex-1 space-y-1">
        <div class="flex items-baseline justify-between gap-2">
          <p class="min-w-0 truncate text-sm font-bold text-ink">{goal.name}</p>
          <span class="shrink-0 font-display text-xs font-bold text-accent-strong tabular-nums">
            {goal.progressPct}%
          </span>
        </div>

        <p class="font-display text-sm font-bold text-ink tabular-nums">
          {formatUsdCents(goal.balanceCents)}
          <span class="text-xs font-semibold text-ink-secondary">
            / {formatUsdCents(goal.targetCents)}
          </span>
        </p>

        <p class="text-xs text-ink-secondary tabular-nums">
          {goal.remainingCents === 0
            ? 'Target reached!'
            : `${formatUsdCents(goal.remainingCents)} to go`}
        </p>
      </div>
    </div>
  {:else}
    <div class="mt-2">
      <p class="text-sm font-bold text-ink">No goals yet</p>
      <p class="mt-0.5 text-xs text-ink-secondary">Start saving toward something fun in Wallet.</p>
    </div>
  {/if}
</section>
