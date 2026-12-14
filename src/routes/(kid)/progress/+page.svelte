<script lang="ts">
  import BadgesSection from '$lib/components/kid/BadgesSection.svelte';
  import BeltLadderCard from '$lib/components/kid/BeltLadderCard.svelte';
  import WeeklyEarningsChart from '$lib/components/kid/WeeklyEarningsChart.svelte';
  import { formatDayCountLabel } from '$lib/components/kid/progress-helpers';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  const progress = $derived(data.progress);
</script>

<svelte:head>
  <title>Progress · ChoreDojo</title>
</svelte:head>

{#if progress}
  <div class="space-y-5" data-testid="kid-progress">
    <header>
      <p class="text-xs font-semibold tracking-wide text-accent-strong uppercase">
        {progress.kid.name}'s dojo journey
      </p>
      <h1 class="mt-0.5 text-2xl font-extrabold tracking-tight text-ink">Progress</h1>
    </header>

    <WeeklyEarningsChart weekly={progress.weekly} />

    <section aria-label="Streaks" class="grid grid-cols-2 gap-3">
      <div
        data-testid="progress-current-streak"
        class="rounded-2xl border border-border bg-surface p-4 shadow-sm"
      >
        <p class="text-xs font-semibold tracking-wide text-ink-muted uppercase">Current streak</p>
        <p class="mt-1 font-display text-2xl font-extrabold tracking-tight text-ink tabular-nums">
          {formatDayCountLabel(progress.streak.current)}
        </p>
        <p class="mt-1 text-xs text-ink-secondary">
          {progress.streak.current > 0 ? 'Consecutive perfect days' : 'Finish all due items today'}
        </p>
      </div>

      <div
        data-testid="progress-best-streak"
        class="rounded-2xl border border-border bg-surface p-4 shadow-sm"
      >
        <p class="text-xs font-semibold tracking-wide text-ink-muted uppercase">Best streak</p>
        <p class="mt-1 font-display text-2xl font-extrabold tracking-tight text-ink tabular-nums">
          {formatDayCountLabel(progress.streak.best)}
        </p>
        <p class="mt-1 text-xs text-ink-secondary">All-time personal record</p>
      </div>
    </section>

    <BeltLadderCard
      perfectDays={progress.perfectDays}
      beltProgress={progress.beltProgress}
      beltLadder={progress.beltLadder}
    />

    <BadgesSection badges={progress.badges} timezone={progress.timezone} />
  </div>
{:else}
  <section class="rounded-2xl border border-border bg-surface p-6 text-center shadow-sm">
    <h1 class="text-lg font-bold text-ink">Choose a kid profile</h1>
    <p class="mt-1 text-sm text-ink-secondary">
      Select a profile to view streaks, belts, and weekly earnings.
    </p>
  </section>
{/if}
