<script lang="ts">
  import { CountUpAmount, formatUsdCents } from '$lib/components/ui';
  import type { WeeklyProgressSummary } from '$lib/server/domain';
  import {
    computeBarHeightPct,
    formatShortDateRange,
    formatWeeklyChartSummary
  } from './progress-helpers';

  interface Props {
    weekly: WeeklyProgressSummary;
  }

  let { weekly }: Props = $props();

  const weekRangeLabel = $derived(formatShortDateRange(weekly.weekStart, weekly.weekEnd));
  const chartSummary = $derived(formatWeeklyChartSummary(weekly.totalEarnedCents, weekly.days));
</script>

<section
  aria-label="Earnings this week"
  data-testid="progress-weekly-earnings"
  class="rounded-2xl border border-accent/25 bg-surface p-5 shadow-sm"
>
  <div class="flex items-start justify-between gap-3">
    <div class="min-w-0">
      <p class="text-xs font-semibold tracking-wide text-accent-strong uppercase">
        Earned this week
      </p>
      <p class="mt-1 font-display text-3xl font-extrabold tracking-tight text-ink tabular-nums">
        <CountUpAmount cents={weekly.totalEarnedCents} />
      </p>
    </div>
    <span
      class="shrink-0 rounded-full border border-border bg-surface-subtle px-2.5 py-1 text-xs font-semibold text-ink-secondary"
    >
      {weekRangeLabel}
    </span>
  </div>

  <!-- Visual 7-day bar chart (Mon–Sun) -->
  <div
    role="img"
    aria-label={chartSummary}
    data-testid="progress-earnings-chart"
    class="mt-5 grid grid-cols-7 items-end gap-1.5"
  >
    {#each weekly.days as day (day.date)}
      {@const heightPct = computeBarHeightPct(day.earnedCents, weekly.maxDayEarnedCents)}
      {@const isToday = day.status === 'today'}
      {@const isFuture = day.status === 'future'}
      <div class="flex min-w-0 flex-col items-center gap-1.5">
        <span
          aria-hidden="true"
          class={`min-h-[1rem] text-[10px] font-bold tabular-nums ${
            day.earnedCents > 0 ? 'text-ink-secondary' : 'text-transparent select-none'
          }`}
        >
          {day.earnedCents > 0 ? formatUsdCents(day.earnedCents) : '$0'}
        </span>

        <div
          aria-hidden="true"
          class={`flex h-28 w-full max-w-[36px] items-end rounded-lg p-1 ${
            isToday
              ? 'border border-accent/40 bg-accent-soft/40'
              : 'border border-border/60 bg-surface-subtle/60'
          }`}
        >
          <div
            style:height={heightPct > 0 ? `${heightPct}%` : '4px'}
            class={`w-full rounded-sm transition-[height] duration-300 ease-out motion-reduce:transition-none ${
              day.earnedCents > 0 ? 'bg-accent' : isFuture ? 'bg-border/40' : 'bg-border-strong/50'
            }`}
          ></div>
        </div>

        <span
          aria-hidden="true"
          class={`text-xs font-semibold ${
            isToday ? 'text-accent-strong' : isFuture ? 'text-ink-muted' : 'text-ink-secondary'
          }`}
        >
          {day.shortLabel}
        </span>
      </div>
    {/each}
  </div>

  <!-- Accessible structured data table for screen readers -->
  <table class="sr-only">
    <caption>Daily earnings for {weekRangeLabel}</caption>
    <thead>
      <tr>
        <th scope="col">Day</th>
        <th scope="col">Date</th>
        <th scope="col">Earned</th>
        <th scope="col">Missed</th>
      </tr>
    </thead>
    <tbody>
      {#each weekly.days as day (day.date)}
        <tr>
          <th scope="row">{day.shortLabel}</th>
          <td>{day.date}</td>
          <td>{formatUsdCents(day.earnedCents)}</td>
          <td>{formatUsdCents(day.missedCents)}</td>
        </tr>
      {/each}
    </tbody>
  </table>

  <div
    data-testid="progress-missed-week"
    class="mt-4 flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle/60 px-3.5 py-2.5"
  >
    <div class="min-w-0">
      <p class="text-xs font-semibold text-ink-secondary">Missed this week</p>
      <p class="text-xs text-ink-muted">
        {weekly.missedCents > 0
          ? 'From unfinished chores on past days'
          : 'Nothing missed so far this week'}
      </p>
    </div>
    <span
      class={`shrink-0 text-sm font-extrabold tabular-nums ${
        weekly.missedCents > 0 ? 'text-status-warning' : 'text-status-success'
      }`}
    >
      {formatUsdCents(weekly.missedCents)}
    </span>
  </div>
</section>
