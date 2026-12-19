<script lang="ts">
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import {
    beltBadgeTokens,
    computeProgressRingGeometry,
    formatStreakLabel
  } from '$lib/components/kid/home-helpers';
  import { ChoreIcon, formatUsdCents } from '$lib/components/ui';
  import { CURATED_ICONS } from '$lib/icons';
  import type { FamilyBoardKidColumnView } from '$lib/server/family-service';
  import { describeBoardChoreStatus } from './board-helpers';

  interface Props {
    kid: FamilyBoardKidColumnView;
    onOpen: (kid: FamilyBoardKidColumnView) => void;
  }

  let { kid, onOpen }: Props = $props();

  const RING_RADIUS = 24;
  const ring = $derived(
    computeProgressRingGeometry(
      kid.todayProgress.doneCount,
      kid.todayProgress.dueCount,
      RING_RADIUS
    )
  );
  const progressText = $derived(
    kid.todayProgress.dueCount === 0
      ? 'Nothing due today'
      : kid.todayProgress.doneCount >= kid.todayProgress.dueCount
        ? 'All done today!'
        : `${kid.todayProgress.doneCount} of ${kid.todayProgress.dueCount} done`
  );
  const beltBadge = $derived(beltBadgeTokens(kid.belt));
  const checkedHabitsCount = $derived(kid.habits.filter((habit) => habit.checked).length);
  const dueChoresCount = $derived(kid.chores.filter((chore) => chore.countsAsDue).length);
  const doneChoresCount = $derived(
    kid.chores.filter((chore) => chore.status === 'pending' || chore.status === 'approved').length
  );
</script>

<article
  data-testid="board-kid-column"
  data-kid-id={kid.id}
  data-accent={kid.color}
  class="relative flex w-[min(84vw,320px)] shrink-0 snap-start flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-sm transition-all focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-2 hover:border-accent hover:shadow-md md:w-auto"
>
  <div aria-hidden="true" class="h-2 w-full bg-accent"></div>

  <div class="flex flex-1 flex-col gap-4 p-4 sm:p-5">
    <!-- Header: Avatar, Name, Belt & Streak -->
    <header class="flex items-start justify-between gap-3">
      <div class="flex min-w-0 items-center gap-3">
        <MemberAvatar avatar={kid.avatar} color={kid.color} size="lg" solid />
        <div class="min-w-0">
          <h2 class="truncate font-display text-xl font-extrabold tracking-tight text-ink">
            {kid.name}
          </h2>
          <div class="mt-1 flex flex-wrap items-center gap-1.5">
            <span
              data-testid="board-kid-belt"
              class={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${beltBadge.pillClass}`}
            >
              <span aria-hidden="true" class={`h-2 w-2 rounded-full ${beltBadge.swatchClass}`}
              ></span>
              <span>{kid.beltName} belt</span>
            </span>
            <span
              data-testid="board-kid-streak"
              class="text-xs font-semibold text-accent-strong tabular-nums"
            >
              {formatStreakLabel(kid.streak.current)}
            </span>
          </div>
        </div>
      </div>
    </header>

    <!-- Progress Ring + Balance -->
    <div
      class="grid grid-cols-[auto_1fr] items-center gap-3.5 rounded-xl border border-border/70 bg-surface-subtle/60 p-3"
    >
      <div
        role="progressbar"
        data-testid="board-kid-progress-ring"
        aria-label={`${kid.name}'s progress today`}
        aria-valuemin={0}
        aria-valuemax={Math.max(1, kid.todayProgress.dueCount)}
        aria-valuenow={Math.min(
          kid.todayProgress.doneCount,
          Math.max(1, kid.todayProgress.dueCount)
        )}
        aria-valuetext={progressText}
        class="relative flex h-16 w-16 shrink-0 items-center justify-center"
      >
        <svg viewBox="0 0 60 60" class="h-16 w-16 -rotate-90" aria-hidden="true">
          <circle
            cx="30"
            cy="30"
            r={RING_RADIUS}
            fill="none"
            stroke="currentColor"
            stroke-width="6"
            class="text-border"
          />
          <circle
            cx="30"
            cy="30"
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
          {kid.todayProgress.doneCount}/{kid.todayProgress.dueCount}
        </span>
      </div>

      <div class="min-w-0">
        <p class="text-[11px] font-semibold tracking-wide text-ink-muted uppercase">Balance</p>
        <p
          data-testid="board-kid-balance"
          class="truncate font-display text-2xl font-extrabold tracking-tight text-ink tabular-nums"
        >
          {formatUsdCents(kid.balanceCents)}
        </p>
        <p class="mt-0.5 truncate text-xs font-medium text-ink-secondary">{progressText}</p>
      </div>
    </div>

    {#if kid.pinLockout.locked}
      <p
        class="rounded-xl border border-status-danger/30 bg-status-danger-soft px-3 py-2 text-xs font-semibold text-status-danger"
      >
        Profile locked · Ask a parent to reset PIN
      </p>
    {/if}

    <!-- Today's Habits (read-only) -->
    <section aria-label={`${kid.name}'s habits`} data-testid="board-kid-habits" class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-xs font-bold tracking-wide text-ink-muted uppercase">Today's habits</h3>
        {#if kid.habits.length > 0}
          <span
            class="rounded-full bg-surface-subtle px-2 py-0.5 text-[11px] font-bold text-ink-secondary tabular-nums"
          >
            {checkedHabitsCount}/{kid.habits.length}
          </span>
        {/if}
      </div>

      {#if kid.habits.length === 0}
        <p class="rounded-xl bg-surface-subtle/50 px-3 py-2 text-xs text-ink-muted">
          No habits assigned
        </p>
      {:else}
        <ul class="space-y-1.5">
          {#each kid.habits as habit (habit.id)}
            <li
              data-testid="board-habit-item"
              data-habit-id={habit.id}
              data-checked={habit.checked ? 'true' : 'false'}
              class={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 ${
                habit.checked
                  ? 'border-status-success/35 bg-status-success-soft/35'
                  : 'border-border bg-canvas/60'
              }`}
            >
              <span class="flex min-w-0 items-center gap-2">
                <span
                  class={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                    habit.checked
                      ? 'bg-status-success-soft text-status-success'
                      : 'bg-surface-subtle text-ink-secondary'
                  }`}
                >
                  <ChoreIcon icon={habit.icon} options={CURATED_ICONS} size="sm" />
                </span>
                <span
                  class={`truncate text-sm font-semibold ${
                    habit.checked ? 'text-ink-secondary line-through' : 'text-ink'
                  }`}
                >
                  {habit.name}
                </span>
              </span>
              <span
                class={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                  habit.checked
                    ? 'bg-status-success-soft text-status-success'
                    : 'bg-surface-subtle text-ink-muted'
                }`}
              >
                {habit.checked ? 'Done' : 'To do'}
              </span>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <!-- Today's Chores (read-only) -->
    <section
      aria-label={`${kid.name}'s chores`}
      data-testid="board-kid-chores"
      class="flex-1 space-y-2"
    >
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-xs font-bold tracking-wide text-ink-muted uppercase">Today's chores</h3>
        {#if dueChoresCount > 0}
          <span
            class="rounded-full bg-surface-subtle px-2 py-0.5 text-[11px] font-bold text-ink-secondary tabular-nums"
          >
            {doneChoresCount}/{dueChoresCount}
          </span>
        {/if}
      </div>

      {#if kid.chores.length === 0}
        <p class="rounded-xl bg-surface-subtle/50 px-3 py-2 text-xs text-ink-muted">
          No chores due today
        </p>
      {:else}
        <ul class="space-y-2">
          {#each kid.chores as chore (chore.choreId)}
            {@const presentation = describeBoardChoreStatus(chore)}
            <li
              data-testid="board-chore-item"
              data-chore-id={chore.choreId}
              data-status={chore.status}
              class={`rounded-xl border px-2.5 py-2 ${
                presentation.muted
                  ? 'border-border bg-canvas/40 opacity-80'
                  : 'border-border bg-canvas/70'
              }`}
            >
              <div class="flex items-start gap-2.5">
                <span
                  class={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${presentation.iconWrapClass}`}
                >
                  <ChoreIcon icon={chore.icon} options={CURATED_ICONS} size="sm" />
                </span>

                <div class="min-w-0 flex-1">
                  <div class="flex items-center justify-between gap-2">
                    <p
                      class={`truncate text-sm font-bold ${
                        presentation.muted ? 'text-ink-secondary' : 'text-ink'
                      }`}
                    >
                      {chore.name}
                    </p>
                    {#if chore.status !== 'approved'}
                      <span class="shrink-0 text-xs font-bold text-ink-secondary tabular-nums">
                        {formatUsdCents(chore.rewardCents)}
                      </span>
                    {/if}
                  </div>

                  <div class="mt-1 flex flex-wrap items-center gap-1.5">
                    <span
                      class={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${presentation.pillClass}`}
                    >
                      {presentation.label}
                    </span>
                    {#if chore.mode === 'race' && chore.status === 'due'}
                      <span class="text-[11px] font-medium text-ink-muted">First to finish</span>
                    {/if}
                  </div>

                  {#if presentation.detail}
                    <p class="mt-1 text-xs font-medium break-words text-status-warning">
                      {presentation.detail}
                    </p>
                  {/if}
                </div>
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <!-- Footer CTA: stretched overlay makes tapping anywhere on the column open the Kid PIN sheet -->
    <div class="pt-1">
      <button
        type="button"
        onclick={() => onOpen(kid)}
        class="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-bold text-on-accent transition-colors after:absolute after:inset-0 after:content-[''] hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Open {kid.name}
      </button>
    </div>
  </div>
</article>
