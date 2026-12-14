<script lang="ts">
  import { ChoreIcon } from '$lib/components/ui';
  import { CURATED_ICONS } from '$lib/icons';
  import type { KidHomeHabitItemView } from '$lib/server/family-service';

  interface Props {
    habits: readonly KidHomeHabitItemView[];
    busyHabitIds?: ReadonlySet<string>;
    recentToggledHabitId?: string | null;
    onToggle?: (habitId: string, nextChecked: boolean) => void;
  }

  let { habits, busyHabitIds, recentToggledHabitId = null, onToggle }: Props = $props();

  const doneCount = $derived(habits.filter((habit) => habit.checked).length);
</script>

<section aria-labelledby="kid-habits-heading" data-testid="kid-habits-section" class="space-y-3">
  <div class="flex items-center justify-between gap-2">
    <div class="flex min-w-0 items-center gap-2">
      <h2 id="kid-habits-heading" class="truncate text-lg font-bold tracking-tight text-ink">
        Today's habits
      </h2>
      {#if habits.length > 0}
        <span
          data-testid="kid-habits-progress"
          class="shrink-0 rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-bold text-ink-secondary tabular-nums"
        >
          {doneCount}/{habits.length}
        </span>
      {/if}
    </div>
    {#if habits.length > 0}
      <p class="shrink-0 text-xs font-medium text-ink-muted">Resets daily</p>
    {/if}
  </div>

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
        {@const busy = busyHabitIds?.has(habit.id) ?? false}
        {@const justChecked = recentToggledHabitId === habit.id && habit.checked}
        <li
          data-testid="kid-habit-card"
          data-habit-id={habit.id}
          data-checked={habit.checked ? 'true' : 'false'}
          class={`rounded-2xl border bg-surface shadow-sm transition-colors duration-200 motion-reduce:transition-none ${
            habit.checked ? 'border-status-success/40' : 'border-border'
          } ${justChecked ? 'habit-check-pop' : ''}`}
        >
          <button
            type="button"
            disabled={busy || !onToggle}
            aria-pressed={habit.checked}
            aria-label={habit.checked ? `Uncheck ${habit.name}` : `Check ${habit.name}`}
            onclick={() => onToggle?.(habit.id, !habit.checked)}
            class="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 text-left transition-colors hover:bg-surface-subtle/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
          >
            <span class="flex min-w-0 flex-1 items-center gap-3">
              <span
                class={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
                  habit.checked
                    ? 'bg-status-success-soft text-status-success'
                    : 'bg-surface-subtle text-ink-secondary'
                }`}
              >
                <ChoreIcon icon={habit.icon} options={CURATED_ICONS} size="sm" />
              </span>
              <span class="min-w-0 flex-1">
                <span
                  class={`block truncate text-sm font-bold ${
                    habit.checked ? 'text-ink-secondary line-through' : 'text-ink'
                  }`}
                >
                  {habit.name}
                </span>
                <span class="mt-0.5 block text-xs text-ink-muted">
                  {habit.checked ? 'Done for today' : 'Tap to check off'}
                </span>
              </span>
            </span>

            <span
              aria-hidden="true"
              class={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                habit.checked
                  ? 'border-status-success/40 bg-status-success-soft text-status-success'
                  : 'border-border-strong bg-canvas text-ink-muted'
              }`}
            >
              {#if habit.checked}
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.75"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="h-5 w-5"
                >
                  <path d="M5 12l5 5L20 7" />
                </svg>
              {:else}
                <span class="h-4 w-4 rounded-md border-2 border-border-strong"></span>
              {/if}
            </span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  @keyframes habit-pop {
    0% {
      transform: scale(1);
    }
    45% {
      transform: scale(1.02);
    }
    100% {
      transform: scale(1);
    }
  }

  .habit-check-pop {
    animation: habit-pop 240ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  @media (prefers-reduced-motion: reduce) {
    .habit-check-pop {
      animation: none;
    }
  }
</style>
