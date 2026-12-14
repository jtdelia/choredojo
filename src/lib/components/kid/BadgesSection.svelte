<script lang="ts">
  import type { KidProgressBadgeView } from '$lib/server/family-service';

  interface Props {
    badges: readonly KidProgressBadgeView[];
  }

  let { badges }: Props = $props();
</script>

<section
  aria-label="Badges"
  data-testid="progress-badges"
  class="rounded-2xl border border-border bg-surface p-5 shadow-sm"
>
  <div class="flex items-center justify-between gap-2">
    <h2 class="text-sm font-bold tracking-wide text-ink-secondary uppercase">Badges</h2>
    <span class="text-xs font-semibold text-ink-muted tabular-nums">
      {badges.length} earned
    </span>
  </div>

  {#if badges.length > 0}
    <ul class="mt-3 grid grid-cols-2 gap-2.5">
      {#each badges as badge (badge.key)}
        <li class="flex items-center gap-2.5 rounded-xl border border-border bg-canvas px-3 py-2.5">
          <span
            aria-hidden="true"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-bold text-accent-strong"
          >
            ★
          </span>
          <span class="truncate text-sm font-semibold text-ink">{badge.key}</span>
        </li>
      {/each}
    </ul>
  {:else}
    <div
      class="mt-3 rounded-xl border border-dashed border-border-strong bg-surface-subtle/40 p-4 text-center"
    >
      <p class="text-sm font-semibold text-ink">No badges yet</p>
      <p class="mt-1 text-xs text-ink-secondary">
        Keep completing chores, habits, and saving toward goals to unlock milestone badges.
      </p>
    </div>
  {/if}
</section>
