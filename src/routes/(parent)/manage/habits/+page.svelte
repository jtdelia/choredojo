<script lang="ts">
  import { enhance } from '$app/forms';
  import { resolve } from '$app/paths';
  import type { Pathname } from '$app/types';
  import ChoreEditorSheet from '$lib/components/chores/ChoreEditorSheet.svelte';
  import type { ChorePrefillHabitClientView } from '$lib/components/chores/chore-form-helpers';
  import HabitEditorSheet from '$lib/components/habits/HabitEditorSheet.svelte';
  import HabitWeekGrid from '$lib/components/habits/HabitWeekGrid.svelte';
  import {
    MAX_HABITS_PER_KID,
    toggleKidHabitSelection
  } from '$lib/components/habits/habit-form-helpers';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { ChoreIcon } from '$lib/components/ui';
  import { CURATED_ICONS } from '$lib/icons';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  let habitSheetOpen = $state(false);
  let choreSheetOpen = $state(false);
  let prefillHabit = $state<ChorePrefillHabitClientView | null>(null);

  let selectedHabitIds = $state<string[]>([]);
  let limitWarning = $state(false);
  let savingPicker = $state(false);
  let archivingHabitId = $state<string | null>(null);
  let bannerMessage = $state<string | null>(null);
  let bannerTone = $state<'success' | 'danger'>('success');
  let showChoresLink = $state(false);

  const selectedKidHabits = $derived(
    data.selectedKidId
      ? (data.kidHabits.find((entry) => entry.kid.id === data.selectedKidId) ??
          data.kidHabits[0] ??
          null)
      : (data.kidHabits[0] ?? null)
  );

  const kidById = $derived(new Map(data.kids.map((kid) => [kid.id, kid])));

  $effect(() => {
    selectedHabitIds = selectedKidHabits ? [...selectedKidHabits.habitIds] : [];
    limitWarning = false;
  });

  $effect(() => {
    if (!form) {
      return;
    }
    if (
      'success' in form &&
      form.success &&
      'message' in form &&
      typeof form.message === 'string'
    ) {
      bannerTone = 'success';
      bannerMessage = form.message;
      showChoresLink = 'action' in form && form.action === 'createChore';
    } else if ('error' in form && typeof form.error === 'string') {
      bannerTone = 'danger';
      bannerMessage = form.error;
      showChoresLink = false;
    }
  });

  const pickerChanged = $derived.by(() => {
    if (!selectedKidHabits) {
      return false;
    }
    if (selectedHabitIds.length !== selectedKidHabits.habitIds.length) {
      return true;
    }
    const saved = new Set(selectedKidHabits.habitIds);
    return selectedHabitIds.some((id) => !saved.has(id));
  });

  const atHabitLimit = $derived(selectedHabitIds.length >= data.maxHabitsPerKid);

  function handleToggleHabit(habitId: string): void {
    const result = toggleKidHabitSelection(selectedHabitIds, habitId);
    selectedHabitIds = result.habitIds;
    limitWarning = result.limitReached;
  }

  function openTurnIntoChore(habit: PageData['pool'][number]): void {
    const kid = selectedKidHabits?.kid ?? null;
    prefillHabit = {
      id: habit.id,
      name: habit.name,
      icon: habit.icon,
      kidId: kid?.id ?? null,
      kidName: kid?.name ?? null
    };
    choreSheetOpen = true;
  }

  function handleHabitCreated(message: string): void {
    bannerTone = 'success';
    bannerMessage = message;
    showChoresLink = false;
  }

  function handleChoreCreated(message: string): void {
    bannerTone = 'success';
    bannerMessage = message;
    showChoresLink = true;
  }
</script>

<svelte:head>
  <title>Habits · ChoreDojo</title>
</svelte:head>

<div class="space-y-6">
  <header class="flex flex-wrap items-start justify-between gap-3">
    <div class="min-w-0 space-y-1">
      <h1 class="text-2xl font-bold tracking-tight text-ink">Habits</h1>
      <p class="text-sm text-ink-secondary">
        Daily checklist items that reset each morning and count toward perfect days — never money.
      </p>
    </div>

    <button
      type="button"
      onclick={() => {
        habitSheetOpen = true;
      }}
      class="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      + Add habit
    </button>
  </header>

  {#if bannerMessage}
    <div
      role={bannerTone === 'danger' ? 'alert' : 'status'}
      class={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium ${
        bannerTone === 'danger'
          ? 'border-status-danger/30 bg-status-danger-soft text-status-danger'
          : 'border-status-success/30 bg-status-success-soft text-status-success'
      }`}
    >
      <div class="min-w-0 flex-1 space-y-1">
        <p>{bannerMessage}</p>
        {#if showChoresLink}
          <a
            href={resolve('/manage/chores' as Pathname)}
            class="inline-flex items-center text-xs font-bold underline underline-offset-2 hover:opacity-80"
          >
            View on Chores tab →
          </a>
        {/if}
      </div>
      <button
        type="button"
        onclick={() => {
          bannerMessage = null;
          showChoresLink = false;
        }}
        aria-label="Dismiss notice"
        class="-my-1 -mr-1 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-xs font-bold hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        ✕
      </button>
    </div>
  {/if}

  <section aria-labelledby="kid-habits-picker-heading" class="space-y-4">
    <div class="space-y-1">
      <h2 id="kid-habits-picker-heading" class="text-lg font-bold text-ink">
        Kid habits &amp; week grid
      </h2>
      <p class="text-sm text-ink-secondary">
        Track each kid's Monday–Sunday week, pick up to {data.maxHabitsPerKid} daily habits, or turn any
        habit into a paid chore.
      </p>
    </div>

    {#if data.kids.length === 0}
      <div class="rounded-2xl border border-border bg-surface p-6 text-center shadow-sm">
        <p class="text-base font-semibold text-ink">Add a kid first</p>
        <p class="mt-1.5 text-sm text-ink-secondary">
          Add at least one kid on the
          <a
            href={resolve('/family' as Pathname)}
            class="font-semibold text-accent underline underline-offset-2"
          >
            Family
          </a>
          tab before assigning daily habits.
        </p>
      </div>
    {:else if selectedKidHabits}
      <nav aria-label="Select kid for habits" class="flex flex-wrap items-center gap-2">
        {#each data.kidHabits as entry (entry.kid.id)}
          {@const active = entry.kid.id === selectedKidHabits.kid.id}
          <a
            href={resolve(`/manage/habits?kid=${encodeURIComponent(entry.kid.id)}` as Pathname)}
            aria-current={active ? 'page' : undefined}
            class={`inline-flex min-h-[44px] items-center gap-2 rounded-full border py-1.5 pr-3.5 pl-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              active
                ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                : 'border-border bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink'
            }`}
          >
            <MemberAvatar avatar={entry.kid.avatar} color={entry.kid.color} size="sm" />
            <span class="max-w-[130px] truncate">{entry.kid.name}</span>
            <span
              class="rounded-full bg-surface px-2 py-0.5 text-xs font-bold text-ink-secondary tabular-nums"
            >
              {entry.count}/{entry.maxHabits}
            </span>
          </a>
        {/each}
      </nav>

      <HabitWeekGrid
        kid={selectedKidHabits.kid}
        weekStart={data.weekStart}
        weekEnd={data.weekEnd}
        weekDays={data.weekDays}
        rows={selectedKidHabits.weekRows}
        onError={(message) => {
          bannerTone = 'danger';
          bannerMessage = message;
          showChoresLink = false;
        }}
      />

      <div class="rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div class="flex items-center gap-2.5">
            <MemberAvatar
              avatar={selectedKidHabits.kid.avatar}
              color={selectedKidHabits.kid.color}
              size="sm"
              solid
            />
            <h3 class="text-base font-bold text-ink">
              {selectedKidHabits.kid.name}'s daily habits
            </h3>
          </div>
          <span
            data-testid="kid-habit-count"
            class={`rounded-full px-3 py-1 text-xs font-bold tabular-nums ${
              atHabitLimit
                ? 'bg-status-warning-soft text-status-warning'
                : 'bg-accent-soft text-accent-strong'
            }`}
          >
            {selectedHabitIds.length} / {MAX_HABITS_PER_KID} selected
          </span>
        </div>

        {#if atHabitLimit || limitWarning}
          <p
            id="kid-habit-limit-hint"
            role="status"
            class="mt-3 rounded-xl border border-status-warning/25 bg-status-warning-soft px-3 py-2 text-xs font-medium text-status-warning"
          >
            Maximum {MAX_HABITS_PER_KID} habits reached for {selectedKidHabits.kid.name}. Uncheck
            one to pick another.
          </p>
        {/if}

        {#if data.pool.length === 0}
          <p
            class="mt-4 rounded-xl border border-border bg-canvas px-4 py-3 text-sm text-ink-muted"
          >
            No active habits in the family pool yet. Add a custom habit to start assigning.
          </p>
        {:else}
          <form
            method="POST"
            action="?/setKidHabits"
            use:enhance={() => {
              savingPicker = true;
              return async ({ update }) => {
                savingPicker = false;
                await update({ reset: false });
              };
            }}
            class="mt-4 space-y-4"
          >
            <input type="hidden" name="kidId" value={selectedKidHabits.kid.id} />

            <ul class="space-y-2" aria-label={`Habit picker for ${selectedKidHabits.kid.name}`}>
              {#each data.pool as habit (habit.id)}
                {@const checked = selectedHabitIds.includes(habit.id)}
                {@const disabled = !checked && atHabitLimit}
                <li
                  class={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-colors ${
                    checked ? 'border-accent bg-accent-soft/50' : 'border-border bg-canvas'
                  }`}
                >
                  <label
                    class={`flex min-h-[44px] min-w-0 flex-1 items-center gap-3 ${
                      disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      name="habitIds"
                      value={habit.id}
                      {checked}
                      {disabled}
                      aria-describedby={disabled ? 'kid-habit-limit-hint' : undefined}
                      onchange={() => handleToggleHabit(habit.id)}
                      class="h-5 w-5 shrink-0 accent-accent"
                    />
                    <span
                      class={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                        checked
                          ? 'bg-accent-soft text-accent-strong'
                          : 'bg-surface text-ink-secondary'
                      }`}
                    >
                      <ChoreIcon icon={habit.icon} options={CURATED_ICONS} size="sm" />
                    </span>
                    <span class="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
                      {habit.name}
                    </span>
                  </label>

                  <button
                    type="button"
                    onclick={() => openTurnIntoChore(habit)}
                    aria-label={`Turn into chore: ${habit.name} for ${selectedKidHabits.kid.name}`}
                    class="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-border-strong bg-surface px-3 py-2 text-xs font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    Turn into chore
                  </button>
                </li>
              {/each}
            </ul>

            <div
              class="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3"
            >
              <p class="text-xs text-ink-secondary">
                {#if pickerChanged}
                  Unsaved changes for {selectedKidHabits.kid.name}.
                {:else}
                  Saved for {selectedKidHabits.kid.name}.
                {/if}
              </p>
              <button
                type="submit"
                disabled={savingPicker || !pickerChanged}
                class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-5 py-2 text-sm font-semibold text-on-accent transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
              >
                {savingPicker ? 'Saving…' : 'Save habits'}
              </button>
            </div>
          </form>
        {/if}
      </div>
    {/if}
  </section>

  <section aria-labelledby="family-habit-pool-heading" class="space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <h2 id="family-habit-pool-heading" class="text-lg font-bold text-ink">Family habit pool</h2>
        <span
          class="rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-ink-secondary tabular-nums"
        >
          {data.pool.length}
        </span>
      </div>
      <p class="text-xs text-ink-muted">
        Removing a habit archives it without rewriting past day records.
      </p>
    </div>

    {#if data.pool.length === 0}
      <div class="rounded-2xl border border-border bg-surface p-6 text-center shadow-sm">
        <p class="text-base font-semibold text-ink">No habits in the pool</p>
        <p class="mt-1.5 text-sm text-ink-secondary">
          Add a custom daily habit to make it available in every kid's picker.
        </p>
      </div>
    {:else}
      <ul class="space-y-2.5" aria-label="Family habit pool">
        {#each data.pool as habit (habit.id)}
          {@const assignedKids = habit.assignedKidIds
            .map((id) => kidById.get(id))
            .filter((k): k is NonNullable<typeof k> => k !== undefined)}
          <li
            class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-3.5 shadow-sm"
          >
            <div class="flex min-w-0 flex-1 items-center gap-3">
              <span
                class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-strong"
              >
                <ChoreIcon icon={habit.icon} options={CURATED_ICONS} size="sm" />
              </span>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <p class="truncate text-sm font-bold text-ink">{habit.name}</p>
                  <span
                    class="rounded-full bg-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-ink-secondary"
                  >
                    {habit.starter ? 'Starter' : 'Custom'}
                  </span>
                </div>
                <p class="mt-0.5 truncate text-xs text-ink-secondary">
                  {#if assignedKids.length > 0}
                    Assigned to {assignedKids.map((kid) => kid.name).join(', ')}
                  {:else}
                    Not assigned to any kid
                  {/if}
                </p>
              </div>
            </div>

            <form
              method="POST"
              action="?/archiveHabit"
              use:enhance={() => {
                archivingHabitId = habit.id;
                return async ({ update }) => {
                  archivingHabitId = null;
                  await update();
                };
              }}
            >
              <input type="hidden" name="habitId" value={habit.id} />
              <button
                type="submit"
                disabled={archivingHabitId === habit.id}
                aria-label={`Remove ${habit.name} from pool`}
                class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-status-danger/35 bg-status-danger-soft/60 px-3.5 py-2 text-xs font-semibold text-status-danger transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
              >
                {archivingHabitId === habit.id ? 'Removing…' : 'Remove'}
              </button>
            </form>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>

<HabitEditorSheet bind:open={habitSheetOpen} onSaved={handleHabitCreated} />

<ChoreEditorSheet
  bind:open={choreSheetOpen}
  mode="fromHabit"
  kids={data.kids}
  today={data.today}
  chore={null}
  prefillRequest={null}
  {prefillHabit}
  defaultKidId={selectedKidHabits?.kid.id ?? null}
  onSaved={handleChoreCreated}
/>
