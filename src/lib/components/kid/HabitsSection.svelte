<script lang="ts">
  import { ChoreIcon } from '$lib/components/ui';
  import { CURATED_ICONS } from '$lib/icons';
  import type { KidHomeHabitItemView } from '$lib/server/family-service';

  interface Props {
    habits: readonly KidHomeHabitItemView[];
  }

  let { habits }: Props = $props();
</script>

<section aria-labelledby="kid-habits-heading" data-testid="kid-habits-section" class="space-y-3">
  <h2 id="kid-habits-heading" class="text-lg font-bold tracking-tight text-ink">Today's habits</h2>

  {#if habits.length === 0}
    <div class="rounded-2xl border border-border bg-surface px-4 py-4 shadow-sm">
      <p class="text-sm font-semibold text-ink">No habits yet</p>
      <p class="mt-0.5 text-xs text-ink-secondary">
        Daily habits will show up here once a parent sets them up.
      </p>
    </div>
  {:else}
    <ul class="space-y-2">
      {#each habits as habit (habit.id)}
        <li
          class="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-3.5 py-3 shadow-sm"
        >
          <div class="flex min-w-0 items-center gap-3">
            <span
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-subtle text-ink-secondary"
            >
              <ChoreIcon icon={habit.icon} options={CURATED_ICONS} size="sm" />
            </span>
            <span class="truncate text-sm font-semibold text-ink">{habit.name}</span>
          </div>
          <span
            class={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              habit.checked
                ? 'bg-status-success-soft text-status-success'
                : 'bg-surface-subtle text-ink-secondary'
            }`}
          >
            {habit.checked ? 'Done' : 'Daily'}
          </span>
        </li>
      {/each}
    </ul>
  {/if}
</section>
