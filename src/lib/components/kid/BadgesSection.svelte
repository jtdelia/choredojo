<script lang="ts">
  import { ChoreIcon } from '$lib/components/ui';
  import type { KidProgressBadgeView } from '$lib/server/family-service';
  import { formatBadgeEarnedDate } from './progress-helpers';

  interface Props {
    badges: readonly KidProgressBadgeView[];
    timezone?: string;
  }

  let { badges, timezone = 'UTC' }: Props = $props();

  const earnedCount = $derived(badges.filter((badge) => badge.earned).length);
</script>

<section
  aria-label="Badges"
  data-testid="progress-badges"
  class="rounded-2xl border border-border bg-surface p-5 shadow-sm"
>
  <div class="flex items-center justify-between gap-2">
    <h2 class="text-sm font-bold tracking-wide text-ink-secondary uppercase">Badges</h2>
    <span class="text-xs font-semibold text-ink-muted tabular-nums">
      {earnedCount} of {badges.length} earned
    </span>
  </div>

  <ul class="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
    {#each badges as badge (badge.key)}
      {@const formattedDate =
        badge.earned && badge.earnedAt ? formatBadgeEarnedDate(badge.earnedAt, timezone) : ''}
      <li
        data-testid={`badge-card-${badge.key}`}
        data-badge-earned={badge.earned ? 'true' : 'false'}
        class={`flex items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors ${
          badge.earned
            ? 'border-accent/35 bg-accent-soft/35'
            : 'border-dashed border-border-strong bg-surface-subtle/40'
        }`}
      >
        <span
          aria-hidden="true"
          class={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
            badge.earned
              ? 'bg-accent-soft text-accent-strong'
              : 'bg-surface-subtle text-ink-muted opacity-60 grayscale'
          }`}
        >
          <ChoreIcon icon={badge.icon} size="md" />
        </span>

        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <span
              class={`text-sm ${
                badge.earned ? 'font-bold text-ink' : 'font-semibold text-ink-secondary'
              }`}
            >
              {badge.name}
            </span>
            <span
              class={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                badge.earned
                  ? 'bg-status-success-soft text-status-success'
                  : 'border border-border bg-surface-subtle text-ink-muted'
              }`}
            >
              {badge.earned ? 'Earned' : 'Upcoming'}
            </span>
          </div>

          <p class={`mt-0.5 text-xs ${badge.earned ? 'text-ink-secondary' : 'text-ink-muted'}`}>
            {badge.description}
          </p>

          {#if badge.earned && badge.earnedAt}
            <p class="mt-1.5 text-[11px] font-medium text-ink-secondary tabular-nums">
              <time datetime={badge.earnedAt}>
                {formattedDate ? `Earned ${formattedDate}` : 'Earned'}
              </time>
            </p>
          {/if}
        </div>
      </li>
    {/each}
  </ul>
</section>
