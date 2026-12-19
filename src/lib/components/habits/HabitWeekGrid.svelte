<script lang="ts">
  import { enhance } from '$app/forms';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { ChoreIcon } from '$lib/components/ui';
  import { CURATED_ICONS } from '$lib/icons';
  import type {
    KidSummary,
    ParentHabitWeekDayView,
    ParentHabitWeekRowView
  } from '$lib/server/family-service';

  interface Props {
    kid: KidSummary;
    weekStart: string;
    weekEnd: string;
    weekDays: readonly ParentHabitWeekDayView[];
    rows: readonly ParentHabitWeekRowView[];
    onError?: (message: string) => void;
  }

  let { kid, weekStart, weekEnd, weekDays, rows, onError }: Props = $props();

  const busyCells = new SvelteSet<string>();
  const optimisticCells = new SvelteMap<string, boolean>();
  let lastKidId = $state<string | null>(null);

  $effect(() => {
    if (kid.id !== lastKidId) {
      lastKidId = kid.id;
      optimisticCells.clear();
    }
  });

  function cellKey(habitId: string, date: string): string {
    return `${kid.id}:${habitId}:${date}`;
  }

  function isChecked(habitId: string, date: string, serverChecked: boolean): boolean {
    const key = cellKey(habitId, date);
    return optimisticCells.has(key) ? (optimisticCells.get(key) ?? serverChecked) : serverChecked;
  }

  function dayByDate(date: string): ParentHabitWeekDayView | undefined {
    return weekDays.find((day) => day.date === date);
  }
</script>

<div
  data-testid="habit-week-grid"
  data-kid-id={kid.id}
  class="rounded-2xl border border-border bg-surface p-2.5 shadow-sm sm:p-5"
>
  <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
    <div class="flex min-w-0 items-center gap-2.5">
      <MemberAvatar avatar={kid.avatar} color={kid.color} size="sm" solid />
      <div class="min-w-0">
        <h3 class="truncate text-base font-bold text-ink">{kid.name}'s week</h3>
        <p class="text-xs text-ink-secondary tabular-nums">
          Mon {weekStart} – Sun {weekEnd}
        </p>
      </div>
    </div>
    <p class="text-xs font-medium text-ink-muted">Tap today or past days to edit</p>
  </div>

  {#if rows.length === 0}
    <p
      data-testid="habit-week-grid-empty"
      class="mt-3 rounded-xl border border-border bg-canvas px-4 py-3 text-sm text-ink-secondary"
    >
      No habits assigned to {kid.name} yet. Pick daily habits below to start tracking this week.
    </p>
  {:else}
    <div class="mt-3 space-y-2.5">
      <div
        class="hidden items-center gap-3 px-2 sm:grid sm:grid-cols-[minmax(160px,1fr)_repeat(7,48px)]"
      >
        <span class="text-xs font-semibold tracking-wide text-ink-muted uppercase">Habit</span>
        {#each weekDays as day (day.date)}
          <div
            data-testid="habit-week-day-header"
            data-date={day.date}
            data-status={day.status}
            class={`flex flex-col items-center rounded-lg py-1 text-center ${
              day.status === 'today'
                ? 'bg-accent-soft text-accent-strong'
                : day.status === 'future'
                  ? 'text-ink-muted opacity-70'
                  : 'text-ink-secondary'
            }`}
          >
            <span class="text-[11px] font-bold">{day.shortLabel}</span>
            <span class="text-xs font-extrabold tabular-nums">{day.dayNumber}</span>
          </div>
        {/each}
      </div>

      <ul class="space-y-2" aria-label={`${kid.name}'s Monday to Sunday habit grid`}>
        {#each rows as row (row.habitId)}
          <li
            data-testid="habit-week-row"
            data-habit-id={row.habitId}
            class="rounded-xl border border-border bg-canvas p-2 sm:grid sm:grid-cols-[minmax(160px,1fr)_repeat(7,48px)] sm:items-center sm:gap-3 sm:px-2.5 sm:py-2"
          >
            <div class="mb-2 flex min-w-0 items-center gap-2.5 sm:mb-0">
              <span
                class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface text-ink-secondary"
              >
                <ChoreIcon icon={row.icon} options={CURATED_ICONS} size="sm" />
              </span>
              <span class="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
                {row.name}
              </span>
            </div>

            <div class="grid grid-cols-7 gap-1 sm:contents">
              {#each row.cells as cell (cell.date)}
                {@const key = cellKey(row.habitId, cell.date)}
                {@const day = dayByDate(cell.date)}
                {@const checked = isChecked(row.habitId, cell.date, cell.checked)}
                {@const busy = busyCells.has(key)}
                {@const dayLabel = day ? `${day.shortLabel} ${day.dayNumber}` : cell.date}
                {#if cell.editable}
                  <form
                    method="POST"
                    action="?/toggleHabitCheck"
                    use:enhance={() => {
                      const nextChecked = !checked;
                      busyCells.add(key);
                      optimisticCells.set(key, nextChecked);
                      return async ({ result, update }) => {
                        busyCells.delete(key);
                        if (result.type === 'failure') {
                          optimisticCells.delete(key);
                          const errMsg =
                            result.data &&
                            typeof result.data === 'object' &&
                            'error' in result.data &&
                            typeof result.data.error === 'string'
                              ? result.data.error
                              : 'Could not update habit check.';
                          onError?.(errMsg);
                        }
                        await update({ reset: false });
                        optimisticCells.delete(key);
                      };
                    }}
                    class="flex flex-col items-center gap-0.5"
                  >
                    <input type="hidden" name="kidId" value={kid.id} />
                    <input type="hidden" name="habitId" value={row.habitId} />
                    <input type="hidden" name="date" value={cell.date} />
                    <input type="hidden" name="checked" value={checked ? 'false' : 'true'} />
                    <span
                      aria-hidden="true"
                      class={`text-[10px] leading-none font-semibold sm:hidden ${
                        cell.status === 'today' ? 'text-accent-strong' : 'text-ink-secondary'
                      }`}
                    >
                      {day?.shortLabel.slice(0, 1) ?? ''}
                      <span class="tabular-nums">{day?.dayNumber ?? ''}</span>
                    </span>
                    <button
                      type="submit"
                      disabled={busy}
                      aria-pressed={checked}
                      aria-label={`${kid.name} ${row.name} ${dayLabel} (${checked ? 'checked' : 'not checked'})`}
                      data-testid="habit-week-cell"
                      data-habit-id={row.habitId}
                      data-date={cell.date}
                      data-status={cell.status}
                      data-checked={checked ? 'true' : 'false'}
                      class={`flex min-h-[44px] w-full items-center justify-center rounded-xl border text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60 sm:w-12 ${
                        checked
                          ? 'border-status-success/40 bg-status-success-soft text-status-success'
                          : cell.status === 'today'
                            ? 'border-accent/50 bg-surface text-accent-strong hover:bg-accent-soft/60'
                            : 'border-border-strong bg-surface text-ink-secondary hover:bg-surface-subtle'
                      }`}
                    >
                      <span class="flex h-5 w-5 items-center justify-center">
                        {#if checked}
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2.75"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            class="h-4 w-4"
                            aria-hidden="true"
                          >
                            <path d="M5 12l5 5L20 7" />
                          </svg>
                        {:else}
                          <span
                            aria-hidden="true"
                            class="h-3.5 w-3.5 rounded border border-current opacity-50"
                          ></span>
                        {/if}
                      </span>
                    </button>
                  </form>
                {:else}
                  <div class="flex flex-col items-center gap-0.5">
                    <span
                      aria-hidden="true"
                      class="text-[10px] leading-none text-ink-muted sm:hidden"
                    >
                      {day?.shortLabel.slice(0, 1) ?? ''}
                      <span class="tabular-nums">{day?.dayNumber ?? ''}</span>
                    </span>
                    <button
                      type="button"
                      disabled
                      aria-disabled="true"
                      aria-label={`${kid.name} ${row.name} ${dayLabel} (${cell.status === 'future' ? 'future day, cannot check' : 'not assigned on this day'})`}
                      data-testid="habit-week-cell"
                      data-habit-id={row.habitId}
                      data-date={cell.date}
                      data-status={cell.status}
                      data-checked="false"
                      class="flex min-h-[44px] w-full cursor-not-allowed items-center justify-center rounded-xl border border-dashed border-border bg-surface-subtle/50 text-xs font-semibold text-ink-muted opacity-50 sm:w-12"
                    >
                      <span aria-hidden="true" class="text-xs leading-none">·</span>
                    </button>
                  </div>
                {/if}
              {/each}
            </div>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</div>
