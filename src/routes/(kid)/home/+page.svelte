<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import type { Component } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import type { AccentColorId } from '$lib/appearance';
  import BalanceTile from '$lib/components/kid/BalanceTile.svelte';
  import BeltTile from '$lib/components/kid/BeltTile.svelte';
  import CelebrationsToggle from '$lib/components/kid/CelebrationsToggle.svelte';
  import ChoreList from '$lib/components/kid/ChoreList.svelte';
  import GoalTile from '$lib/components/kid/GoalTile.svelte';
  import HabitsSection from '$lib/components/kid/HabitsSection.svelte';
  import PendingRequestsSection from '$lib/components/kid/PendingRequestsSection.svelte';
  import TodayTile from '$lib/components/kid/TodayTile.svelte';
  import { summarizeCelebrations } from '$lib/components/kid/home-helpers';
  import {
    cancelKidRequest,
    checkChoreRequest,
    dismissCelebrationsRequest,
    toggleCelebrationsRequest,
    toggleHabitRequest,
    undoCompletionRequest
  } from '$lib/components/kid/kid-home-actions';
  import type { CelebrationSummaryItem } from '$lib/components/ui/ConfettiCelebrationSheet.svelte';
  import type { PageData } from './$types';

  type RequestSheetModule = typeof import('$lib/components/kid/RequestSheet.svelte');
  type CelebrationSheetModule = typeof import('$lib/components/ui/ConfettiCelebrationSheet.svelte');

  // Lazy-loaded modal sheets so Kid Home initial JS stays strictly under the 100 KB budget.
  const loadRequestSheet = (): Promise<RequestSheetModule> =>
    import('$lib/components/kid/RequestSheet.svelte');
  const loadCelebrationSheet = (): Promise<CelebrationSheetModule> =>
    import('$lib/components/ui/ConfettiCelebrationSheet.svelte');

  let { data }: { data: PageData } = $props();

  let RequestSheetComponent = $state<Component<{
    open: boolean;
    accent: AccentColorId;
    onCreated: () => Promise<void> | void;
  }> | null>(null);
  let CelebrationSheetComponent = $state<Component<{
    open: boolean;
    items: readonly CelebrationSummaryItem[];
    oldBalanceCents?: number;
    newBalanceCents?: number;
    title?: string;
    description?: string;
    accent?: AccentColorId;
    dismissLabel?: string;
    onDismiss?: () => void;
  }> | null>(null);

  let requestSheetOpen = $state(false);
  let celebrationSheetOpen = $state(false);

  async function openRequestSheet(): Promise<void> {
    if (!RequestSheetComponent) {
      const mod = await loadRequestSheet();
      RequestSheetComponent = mod.default;
    }
    requestSheetOpen = true;
  }

  async function openCelebrationSheet(): Promise<void> {
    if (!CelebrationSheetComponent) {
      const mod = await loadCelebrationSheet();
      CelebrationSheetComponent = mod.default;
    }
    celebrationSheetOpen = true;
  }
  let actionError = $state<string | null>(null);
  const busyChoreIds = new SvelteSet<string>();
  const busyHabitIds = new SvelteSet<string>();
  const busyRequestIds = new SvelteSet<string>();
  const optimisticHabitChecks = new SvelteMap<string, boolean>();
  let togglingCelebrations = $state(false);
  let recentCheckedChoreId = $state<string | null>(null);
  let recentToggledHabitId = $state<string | null>(null);
  const dismissedCelebrationIds = new SvelteSet<string>();
  let lastOpenedBatchKey = $state<string | null>(null);

  const home = $derived(data.home);
  let lastKidId = $state<string | null>(null);

  $effect(() => {
    const currentKidId = home?.kid.id ?? null;
    if (currentKidId !== lastKidId) {
      lastKidId = currentKidId;
      actionError = null;
      recentCheckedChoreId = null;
      recentToggledHabitId = null;
      optimisticHabitChecks.clear();
      requestSheetOpen = false;
      celebrationSheetOpen = false;
      lastOpenedBatchKey = null;
    }
  });

  const effectiveHabits = $derived(
    home
      ? home.habits.map((habit) => ({
          ...habit,
          checked: optimisticHabitChecks.has(habit.id)
            ? (optimisticHabitChecks.get(habit.id) ?? habit.checked)
            : habit.checked
        }))
      : []
  );

  const effectiveTodayTile = $derived.by(() => {
    if (!home) {
      return null;
    }
    let delta = 0;
    for (const habit of home.habits) {
      if (optimisticHabitChecks.has(habit.id)) {
        const next = optimisticHabitChecks.get(habit.id) ?? habit.checked;
        delta += (next ? 1 : 0) - (habit.checked ? 1 : 0);
      }
    }
    if (delta === 0) {
      return home.todayTile;
    }
    return {
      ...home.todayTile,
      doneCount: Math.max(0, Math.min(home.todayTile.dueCount, home.todayTile.doneCount + delta))
    };
  });

  const choreProgress = $derived.by(() => {
    if (!home) {
      return { doneCount: 0, dueCount: 0 };
    }
    let dueCount = 0;
    let doneCount = 0;
    for (const chore of home.chores) {
      if (chore.countsAsDue) {
        dueCount += 1;
      }
      if (chore.status === 'pending' || chore.status === 'approved') {
        doneCount += 1;
      }
    }
    return { doneCount, dueCount };
  });

  const visibleCelebrations = $derived(
    home && home.celebrationsOn
      ? home.unseenCelebrations.filter((item) => !dismissedCelebrationIds.has(item.id))
      : []
  );

  const celebrationSummary = $derived(summarizeCelebrations(visibleCelebrations));
  const activeBatchKey = $derived(celebrationSummary.celebrationIds.join(','));

  $effect(() => {
    if (home && home.celebrationsOn && activeBatchKey.length > 0) {
      if (activeBatchKey !== lastOpenedBatchKey) {
        lastOpenedBatchKey = activeBatchKey;
        void openCelebrationSheet();
      }
    } else if (activeBatchKey.length === 0) {
      lastOpenedBatchKey = null;
    }
  });

  function setChoreBusy(choreId: string, busy: boolean): void {
    if (busy) {
      busyChoreIds.add(choreId);
    } else {
      busyChoreIds.delete(choreId);
    }
  }

  function setRequestBusy(requestId: string, busy: boolean): void {
    if (busy) {
      busyRequestIds.add(requestId);
    } else {
      busyRequestIds.delete(requestId);
    }
  }

  function setHabitBusy(habitId: string, busy: boolean): void {
    if (busy) {
      busyHabitIds.add(habitId);
    } else {
      busyHabitIds.delete(habitId);
    }
  }

  async function handleToggleHabit(habitId: string, nextChecked: boolean): Promise<void> {
    if (busyHabitIds.has(habitId)) {
      return;
    }
    actionError = null;
    optimisticHabitChecks.set(habitId, nextChecked);
    recentToggledHabitId = nextChecked ? habitId : null;
    setHabitBusy(habitId, true);

    const result = await toggleHabitRequest(habitId, nextChecked);
    setHabitBusy(habitId, false);

    if (!result.ok) {
      optimisticHabitChecks.delete(habitId);
      if (recentToggledHabitId === habitId) {
        recentToggledHabitId = null;
      }
      actionError = result.error;
      return;
    }

    await invalidateAll();
    optimisticHabitChecks.delete(habitId);
  }

  async function handleCheckChore(choreId: string): Promise<void> {
    if (busyChoreIds.has(choreId)) {
      return;
    }
    actionError = null;
    setChoreBusy(choreId, true);
    const result = await checkChoreRequest(choreId);
    setChoreBusy(choreId, false);

    if (!result.ok) {
      actionError = result.error;
      return;
    }

    recentCheckedChoreId = choreId;
    await invalidateAll();
  }

  async function handleUndoCompletion(completionId: string, choreId: string): Promise<void> {
    if (busyChoreIds.has(choreId)) {
      return;
    }
    actionError = null;
    setChoreBusy(choreId, true);
    const result = await undoCompletionRequest(completionId);
    setChoreBusy(choreId, false);

    if (!result.ok) {
      actionError = result.error;
      return;
    }

    if (recentCheckedChoreId === choreId) {
      recentCheckedChoreId = null;
    }
    await invalidateAll();
  }

  async function handleCancelRequest(requestId: string): Promise<void> {
    if (busyRequestIds.has(requestId)) {
      return;
    }
    actionError = null;
    setRequestBusy(requestId, true);
    const result = await cancelKidRequest(requestId);
    setRequestBusy(requestId, false);

    if (!result.ok) {
      actionError = result.error;
      return;
    }

    await invalidateAll();
  }

  async function handleToggleCelebrations(nextEnabled: boolean): Promise<void> {
    if (togglingCelebrations) {
      return;
    }
    actionError = null;
    togglingCelebrations = true;
    const result = await toggleCelebrationsRequest(nextEnabled);
    togglingCelebrations = false;

    if (!result.ok) {
      actionError = result.error;
      return;
    }

    await invalidateAll();
  }

  async function handleDismissCelebrations(): Promise<void> {
    const ids = celebrationSummary.celebrationIds;
    if (ids.length === 0) {
      return;
    }

    for (const id of ids) {
      dismissedCelebrationIds.add(id);
    }
    celebrationSheetOpen = false;

    const result = await dismissCelebrationsRequest(ids);
    if (!result.ok) {
      actionError = result.error;
      return;
    }

    await invalidateAll();
  }
</script>

<svelte:head>
  <title>Home · ChoreDojo</title>
</svelte:head>

{#if home}
  <div class="space-y-5" data-testid="kid-home">
    <header class="flex items-end justify-between gap-3">
      <div class="min-w-0">
        <p class="text-xs font-semibold tracking-wide text-accent-strong uppercase">
          {home.today}
        </p>
        <h1 class="mt-0.5 truncate text-2xl font-extrabold tracking-tight text-ink">
          Hi, {home.kid.name}!
        </h1>
      </div>
    </header>

    {#if actionError}
      <div
        role="alert"
        class="flex items-center justify-between gap-2 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-2.5 text-sm font-medium text-status-danger"
      >
        <span class="min-w-0 break-words">{actionError}</span>
        <button
          type="button"
          onclick={() => {
            actionError = null;
          }}
          aria-label="Dismiss error"
          class="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-xs font-bold hover:bg-status-danger/10"
        >
          ✕
        </button>
      </div>
    {/if}

    <div data-testid="kid-home-tiles" class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <BalanceTile balanceTile={home.balanceTile} />
      <TodayTile todayTile={effectiveTodayTile ?? home.todayTile} />
      <BeltTile beltTile={home.beltTile} />
      <GoalTile goalTile={home.goalTile} />
    </div>

    <ChoreList
      chores={home.chores}
      doneCount={choreProgress.doneCount}
      dueCount={choreProgress.dueCount}
      {busyChoreIds}
      {recentCheckedChoreId}
      onCheck={handleCheckChore}
      onUndo={handleUndoCompletion}
      onOpenRequest={() => {
        void openRequestSheet();
      }}
    />

    <PendingRequestsSection
      requests={home.pendingRequests}
      {busyRequestIds}
      onCancel={handleCancelRequest}
    />

    <HabitsSection
      habits={effectiveHabits}
      {busyHabitIds}
      {recentToggledHabitId}
      onToggle={handleToggleHabit}
    />

    <CelebrationsToggle
      celebrationsOn={home.celebrationsOn}
      busy={togglingCelebrations}
      onToggle={handleToggleCelebrations}
    />
  </div>

  {#if RequestSheetComponent}
    <RequestSheetComponent
      bind:open={requestSheetOpen}
      accent={home.kid.color}
      onCreated={async () => {
        await invalidateAll();
      }}
    />
  {/if}

  {#if CelebrationSheetComponent}
    <CelebrationSheetComponent
      bind:open={celebrationSheetOpen}
      items={celebrationSummary.items}
      oldBalanceCents={celebrationSummary.oldBalanceCents}
      newBalanceCents={celebrationSummary.newBalanceCents}
      title={celebrationSummary.title}
      description={celebrationSummary.description}
      accent={home.kid.color}
      onDismiss={handleDismissCelebrations}
    />
  {/if}
{:else}
  <section class="rounded-2xl border border-border bg-surface p-6 text-center shadow-sm">
    <h1 class="text-lg font-bold text-ink">Choose a kid profile</h1>
    <p class="mt-1 text-sm text-ink-secondary">Select a profile to view chores and balance.</p>
  </section>
{/if}
