<script lang="ts">
  import { enhance } from '$app/forms';
  import { Button, Dialog } from 'bits-ui';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { formatUsdCents } from '$lib/components/ui';
  import {
    ADJUSTMENT_NOTE_MAX_LENGTH,
    formatCentsForDollarInput,
    type FamilyGoalView,
    type FamilyMemberView
  } from './family-helpers';

  type GoalActionTab = 'target' | 'move' | 'payout' | 'archive';

  interface Props {
    open: boolean;
    kid: FamilyMemberView | null;
    goals: readonly FamilyGoalView[];
    onSaved?: (message: string) => void;
  }

  let { open = $bindable(false), kid, goals, onSaved }: Props = $props();

  let selectedGoalId = $state<string | null>(null);
  let activeTab = $state<GoalActionTab>('target');
  let submitting = $state(false);
  let errorMessage = $state<string | null>(null);

  // Target tab state
  let targetAmount = $state('');

  // Move tab state
  let moveDestination = $state<'goal' | 'vault'>('vault');
  let targetGoalId = $state('');
  let moveAmount = $state('');
  let moveNote = $state('');
  let moveOperationId = $state('');

  // Pay out tab state
  let payoutArchiveAfter = $state(true);
  let payoutNote = $state('');
  let payoutOperationId = $state('');

  let initializedForKey = $state<string | null>(null);

  function generateOperationId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `op_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  const selectedGoal = $derived.by(() => {
    if (goals.length === 0) {
      return null;
    }
    return goals.find((goal) => goal.id === selectedGoalId) ?? goals[0];
  });

  const otherGoals = $derived.by(() => {
    if (!selectedGoal) {
      return [] as FamilyGoalView[];
    }
    return goals.filter((goal) => goal.id !== selectedGoal.id);
  });

  $effect(() => {
    if (!open || !kid) {
      submitting = false;
      errorMessage = null;
      initializedForKey = null;
      selectedGoalId = null;
      return;
    }

    const activeGoal =
      goals.find((goal) => goal.id === selectedGoalId) ?? (goals.length > 0 ? goals[0] : null);
    if (activeGoal && activeGoal.id !== selectedGoalId) {
      selectedGoalId = activeGoal.id;
    }

    const key = `${kid.id}:${activeGoal?.id ?? 'none'}`;
    if (initializedForKey !== key) {
      initializedForKey = key;
      errorMessage = null;
      if (activeGoal) {
        const siblings = goals.filter((goal) => goal.id !== activeGoal.id);
        targetAmount = formatCentsForDollarInput(activeGoal.targetCents);
        moveDestination = siblings.length > 0 ? 'goal' : 'vault';
        targetGoalId = siblings[0]?.id ?? '';
        moveAmount =
          activeGoal.balanceCents > 0 ? formatCentsForDollarInput(activeGoal.balanceCents) : '';
        moveNote = '';
        moveOperationId = generateOperationId();
        payoutArchiveAfter = true;
        payoutNote = '';
        payoutOperationId = generateOperationId();
      }
    }
  });

  function selectGoal(goalId: string): void {
    selectedGoalId = goalId;
    errorMessage = null;
  }

  function switchTab(next: GoalActionTab): void {
    activeTab = next;
    errorMessage = null;
  }

  function progressPctFor(goal: FamilyGoalView): number {
    if (goal.targetCents <= 0) {
      return 100;
    }
    return Math.min(100, Math.round((Math.max(0, goal.balanceCents) / goal.targetCents) * 100));
  }

  function makeFormEnhancer(fallbackError: string) {
    return () => {
      submitting = true;
      errorMessage = null;
      return async ({
        result,
        update
      }: {
        result: { type: string; data?: Record<string, unknown> };
        update: () => Promise<void>;
      }) => {
        submitting = false;
        if (result.type === 'failure') {
          errorMessage = typeof result.data?.error === 'string' ? result.data.error : fallbackError;
          return;
        }
        if (result.type === 'success') {
          const message = typeof result.data?.message === 'string' ? result.data.message : null;
          moveOperationId = generateOperationId();
          payoutOperationId = generateOperationId();
          open = false;
          await update();
          if (message) {
            onSaved?.(message);
          }
          return;
        }
        await update();
      };
    };
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px]" />
    <Dialog.Content
      data-accent={kid?.color ?? 'ocean'}
      class="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[90dvh] w-full max-w-[520px] overflow-y-auto rounded-t-2xl border border-border bg-surface p-5 shadow-xl focus:outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
    >
      {#if kid}
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-center gap-3">
            <MemberAvatar avatar={kid.avatar} color={kid.color} size="md" solid />
            <div>
              <Dialog.Title class="text-lg font-bold text-ink">
                Goals for {kid.name}
              </Dialog.Title>
              <Dialog.Description class="text-sm text-ink-secondary">
                Adjust targets, move money to another goal or Vault, pay out a goal, or archive.
              </Dialog.Description>
            </div>
          </div>

          <Dialog.Close
            aria-label="Close goals dialog"
            class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-sm font-semibold text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            ✕
          </Dialog.Close>
        </div>

        {#if goals.length === 0}
          <div
            class="mt-4 rounded-xl border border-border bg-canvas px-4 py-4 text-sm text-ink-secondary"
          >
            <p class="font-semibold text-ink">{kid.name} has no active goals yet.</p>
            <p class="mt-1">
              {kid.name} can create a goal anytime from their Wallet, and it will appear here for parent
              management.
            </p>
          </div>

          <div class="mt-4 flex justify-end">
            <Dialog.Close
              type="button"
              class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Close
            </Dialog.Close>
          </div>
        {:else if selectedGoal}
          <!-- Active goals picker -->
          <div class="mt-4 space-y-2" role="radiogroup" aria-label={`Active goals for ${kid.name}`}>
            {#each goals as goal (goal.id)}
              {@const isSelected = goal.id === selectedGoal.id}
              {@const pct = progressPctFor(goal)}
              <button
                type="button"
                role="radio"
                aria-checked={isSelected}
                data-testid={`manage-goal-item-${goal.id}`}
                onclick={() => selectGoal(goal.id)}
                class={`w-full rounded-xl border px-3.5 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  isSelected
                    ? 'border-accent bg-accent-soft/60 ring-1 ring-accent'
                    : 'border-border bg-canvas hover:bg-surface-subtle'
                }`}
              >
                <div class="flex items-center justify-between gap-3">
                  <span class="truncate text-sm font-bold text-ink">{goal.name}</span>
                  <span class="shrink-0 text-sm font-semibold text-ink tabular-nums">
                    {formatUsdCents(goal.balanceCents)}
                    <span class="font-normal text-ink-secondary">
                      / {formatUsdCents(goal.targetCents)}
                    </span>
                  </span>
                </div>
                <div
                  class="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-subtle"
                  aria-hidden="true"
                >
                  <div
                    class="h-full rounded-full bg-accent transition-all motion-reduce:transition-none"
                    style={`width: ${pct}%`}
                  ></div>
                </div>
              </button>
            {/each}
          </div>

          <!-- Action tabs -->
          <div
            role="tablist"
            aria-label="Goal management actions"
            class="mt-4 grid grid-cols-4 gap-1 rounded-xl bg-surface-subtle p-1"
          >
            <button
              type="button"
              role="tab"
              id="goal-tab-target"
              aria-selected={activeTab === 'target'}
              aria-controls="goal-panel-target"
              onclick={() => switchTab('target')}
              class={`min-h-[44px] rounded-lg px-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:text-sm ${
                activeTab === 'target'
                  ? 'bg-surface text-ink shadow-sm'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              Target
            </button>
            <button
              type="button"
              role="tab"
              id="goal-tab-move"
              aria-selected={activeTab === 'move'}
              aria-controls="goal-panel-move"
              onclick={() => switchTab('move')}
              class={`min-h-[44px] rounded-lg px-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:text-sm ${
                activeTab === 'move'
                  ? 'bg-surface text-ink shadow-sm'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              Move
            </button>
            <button
              type="button"
              role="tab"
              id="goal-tab-payout"
              aria-selected={activeTab === 'payout'}
              aria-controls="goal-panel-payout"
              onclick={() => switchTab('payout')}
              class={`min-h-[44px] rounded-lg px-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:text-sm ${
                activeTab === 'payout'
                  ? 'bg-surface text-ink shadow-sm'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              Pay out
            </button>
            <button
              type="button"
              role="tab"
              id="goal-tab-archive"
              aria-selected={activeTab === 'archive'}
              aria-controls="goal-panel-archive"
              onclick={() => switchTab('archive')}
              class={`min-h-[44px] rounded-lg px-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:text-sm ${
                activeTab === 'archive'
                  ? 'bg-surface text-ink shadow-sm'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              Archive
            </button>
          </div>

          {#if errorMessage}
            <div
              role="alert"
              class="mt-4 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm font-medium text-status-danger"
            >
              {errorMessage}
            </div>
          {/if}

          <!-- Panel 1: Adjust Target -->
          {#if activeTab === 'target'}
            <div id="goal-panel-target" role="tabpanel" aria-labelledby="goal-tab-target">
              <form
                method="POST"
                action="?/updateGoalTarget"
                use:enhance={makeFormEnhancer('Could not update goal target.')}
                class="mt-4 space-y-4"
              >
                <input type="hidden" name="goalId" value={selectedGoal.id} />

                <div class="space-y-1.5">
                  <label for="parent-goal-target" class="block text-sm font-medium text-ink">
                    New target for "{selectedGoal.name}" (USD)
                  </label>
                  <div class="relative">
                    <span
                      aria-hidden="true"
                      class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm font-semibold text-ink-muted"
                    >
                      $
                    </span>
                    <input
                      id="parent-goal-target"
                      name="target"
                      type="text"
                      inputmode="decimal"
                      required
                      bind:value={targetAmount}
                      placeholder={formatCentsForDollarInput(selectedGoal.targetCents)}
                      class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas py-2 pr-3.5 pl-7 text-sm font-semibold text-ink tabular-nums placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                    />
                  </div>
                  <p class="text-xs text-ink-secondary">
                    Currently saved:
                    <strong class="font-semibold text-ink tabular-nums">
                      {formatUsdCents(selectedGoal.balanceCents)}
                    </strong>. Parents can raise or lower the target freely, including below the
                    amount saved.
                  </p>
                </div>

                <div class="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                  <Dialog.Close
                    type="button"
                    class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    Cancel
                  </Dialog.Close>

                  <Button.Root
                    type="submit"
                    disabled={submitting}
                    class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-5 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {submitting ? 'Saving…' : 'Save target'}
                  </Button.Root>
                </div>
              </form>
            </div>
          {/if}

          <!-- Panel 2: Move Money -->
          {#if activeTab === 'move'}
            <div id="goal-panel-move" role="tabpanel" aria-labelledby="goal-tab-move">
              {#if selectedGoal.balanceCents <= 0}
                <p class="mt-4 rounded-xl bg-surface-subtle px-3.5 py-3 text-sm text-ink-secondary">
                  "{selectedGoal.name}" currently holds $0.00, so there is no saved balance to move.
                </p>
                <div class="mt-4 flex justify-end">
                  <Dialog.Close
                    type="button"
                    class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    Close
                  </Dialog.Close>
                </div>
              {:else}
                <form
                  method="POST"
                  action={moveDestination === 'goal' ? '?/moveGoalToGoal' : '?/moveGoalToVault'}
                  use:enhance={makeFormEnhancer('Could not move money from this goal.')}
                  class="mt-4 space-y-4"
                >
                  {#if moveDestination === 'goal'}
                    <input type="hidden" name="sourceGoalId" value={selectedGoal.id} />
                  {:else}
                    <input type="hidden" name="goalId" value={selectedGoal.id} />
                  {/if}
                  <input type="hidden" name="operationId" value={moveOperationId} />

                  <fieldset class="space-y-2">
                    <legend class="text-sm font-medium text-ink">Move money to</legend>
                    <div class="grid grid-cols-2 gap-2">
                      <label
                        class={`flex min-h-[44px] items-center justify-center rounded-xl border px-3 py-2 text-sm font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                          otherGoals.length === 0
                            ? 'cursor-not-allowed border-border bg-surface-subtle text-ink-muted opacity-60'
                            : moveDestination === 'goal'
                              ? 'cursor-pointer border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                              : 'cursor-pointer border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                        }`}
                      >
                        <input
                          type="radio"
                          name="moveDestination"
                          value="goal"
                          disabled={otherGoals.length === 0}
                          checked={moveDestination === 'goal'}
                          onchange={() => {
                            moveDestination = 'goal';
                            moveOperationId = generateOperationId();
                            errorMessage = null;
                          }}
                          class="sr-only"
                        />
                        <span>Another goal</span>
                      </label>

                      <label
                        class={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border px-3 py-2 text-sm font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                          moveDestination === 'vault'
                            ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                            : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                        }`}
                      >
                        <input
                          type="radio"
                          name="moveDestination"
                          value="vault"
                          checked={moveDestination === 'vault'}
                          onchange={() => {
                            moveDestination = 'vault';
                            moveOperationId = generateOperationId();
                            errorMessage = null;
                          }}
                          class="sr-only"
                        />
                        <span>{kid.name}'s Vault</span>
                      </label>
                    </div>
                  </fieldset>

                  {#if moveDestination === 'goal' && otherGoals.length > 0}
                    <div class="space-y-1.5">
                      <label for="move-target-goal" class="block text-sm font-medium text-ink">
                        Destination goal
                      </label>
                      <select
                        id="move-target-goal"
                        name="targetGoalId"
                        bind:value={targetGoalId}
                        required
                        class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm font-medium text-ink focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                      >
                        {#each otherGoals as sibling (sibling.id)}
                          <option value={sibling.id}>
                            {sibling.name} ({formatUsdCents(sibling.balanceCents)} / {formatUsdCents(
                              sibling.targetCents
                            )})
                          </option>
                        {/each}
                      </select>
                    </div>
                  {/if}

                  <div class="space-y-1.5">
                    <div class="flex items-center justify-between gap-2">
                      <label for="move-goal-amount" class="block text-sm font-medium text-ink">
                        Amount to move (USD)
                      </label>
                      <button
                        type="button"
                        onclick={() => {
                          moveAmount = formatCentsForDollarInput(selectedGoal.balanceCents);
                        }}
                        class="inline-flex min-h-[44px] items-center rounded-lg px-2 text-xs font-semibold text-accent-strong hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        Move all ({formatUsdCents(selectedGoal.balanceCents)})
                      </button>
                    </div>
                    <div class="relative">
                      <span
                        aria-hidden="true"
                        class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm font-semibold text-ink-muted"
                      >
                        $
                      </span>
                      <input
                        id="move-goal-amount"
                        name="amount"
                        type="text"
                        inputmode="decimal"
                        required
                        bind:value={moveAmount}
                        oninput={() => {
                          moveOperationId = generateOperationId();
                        }}
                        placeholder={formatCentsForDollarInput(selectedGoal.balanceCents)}
                        class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas py-2 pr-3.5 pl-7 text-sm font-semibold text-ink tabular-nums placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                      />
                    </div>
                  </div>

                  <div class="space-y-1.5">
                    <label for="move-goal-note" class="block text-sm font-medium text-ink">
                      Note <span class="font-normal text-ink-muted">(optional)</span>
                    </label>
                    <input
                      id="move-goal-note"
                      name="note"
                      type="text"
                      maxlength={ADJUSTMENT_NOTE_MAX_LENGTH}
                      bind:value={moveNote}
                      placeholder={moveDestination === 'goal'
                        ? 'e.g. Switched to new bike goal'
                        : 'e.g. Moved extra money to Vault'}
                      class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                    />
                  </div>

                  <div class="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                    <Dialog.Close
                      type="button"
                      class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      Cancel
                    </Dialog.Close>

                    <Button.Root
                      type="submit"
                      disabled={submitting}
                      class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-5 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {#if submitting}
                        Moving…
                      {:else if moveDestination === 'goal'}
                        Move to goal
                      {:else}
                        Move to Vault
                      {/if}
                    </Button.Root>
                  </div>
                </form>
              {/if}
            </div>
          {/if}

          <!-- Panel 3: Pay out goal -->
          {#if activeTab === 'payout'}
            <div id="goal-panel-payout" role="tabpanel" aria-labelledby="goal-tab-payout">
              {#if selectedGoal.balanceCents <= 0}
                <p class="mt-4 rounded-xl bg-surface-subtle px-3.5 py-3 text-sm text-ink-secondary">
                  "{selectedGoal.name}" currently holds $0.00. There is nothing to pay out.
                </p>
                <div class="mt-4 flex justify-end">
                  <Dialog.Close
                    type="button"
                    class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    Close
                  </Dialog.Close>
                </div>
              {:else}
                <form
                  method="POST"
                  action="?/payoutGoal"
                  use:enhance={makeFormEnhancer('Could not pay out this goal.')}
                  class="mt-4 space-y-4"
                >
                  <input type="hidden" name="goalId" value={selectedGoal.id} />
                  <input type="hidden" name="operationId" value={payoutOperationId} />

                  <div
                    class="rounded-xl border border-border bg-canvas px-3.5 py-3 text-sm text-ink-secondary"
                  >
                    <p>
                      Use <strong class="font-semibold text-ink">Pay out goal</strong> when {kid.name}
                      buys "{selectedGoal.name}". This empties the full
                      <strong class="font-semibold text-ink tabular-nums">
                        {formatUsdCents(selectedGoal.balanceCents)}
                      </strong>
                      saved balance to $0.00 in one ledger entry.
                    </p>
                  </div>

                  <label
                    class="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-border bg-canvas px-3.5 py-2.5 text-sm font-medium text-ink"
                  >
                    <input
                      type="checkbox"
                      name="archiveAfter"
                      value="true"
                      bind:checked={payoutArchiveAfter}
                      class="h-5 w-5 rounded border-border-strong accent-accent"
                    />
                    <span>Archive this goal after paying out</span>
                  </label>

                  <div class="space-y-1.5">
                    <label for="payout-goal-note" class="block text-sm font-medium text-ink">
                      Note <span class="font-normal text-ink-muted">(optional)</span>
                    </label>
                    <input
                      id="payout-goal-note"
                      name="note"
                      type="text"
                      maxlength={ADJUSTMENT_NOTE_MAX_LENGTH}
                      bind:value={payoutNote}
                      placeholder={`e.g. Bought ${selectedGoal.name}`}
                      class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                    />
                  </div>

                  <div class="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                    <Dialog.Close
                      type="button"
                      class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      Cancel
                    </Dialog.Close>

                    <Button.Root
                      type="submit"
                      disabled={submitting}
                      class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-5 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {submitting
                        ? 'Paying out…'
                        : `Pay out goal (${formatUsdCents(selectedGoal.balanceCents)})`}
                    </Button.Root>
                  </div>
                </form>
              {/if}
            </div>
          {/if}

          <!-- Panel 4: Archive -->
          {#if activeTab === 'archive'}
            <div id="goal-panel-archive" role="tabpanel" aria-labelledby="goal-tab-archive">
              <form
                method="POST"
                action="?/archiveGoal"
                use:enhance={makeFormEnhancer('Could not archive this goal.')}
                class="mt-4 space-y-4"
              >
                <input type="hidden" name="goalId" value={selectedGoal.id} />

                <div
                  class="space-y-2 rounded-xl border border-border bg-canvas px-3.5 py-3 text-sm text-ink-secondary"
                >
                  <p>
                    Archiving <strong class="font-semibold text-ink">"{selectedGoal.name}"</strong>
                    hides it from {kid.name}'s Wallet and Home screen and stops new deposits. All
                    past ledger entries stay intact.
                  </p>
                  {#if selectedGoal.balanceCents > 0}
                    <p
                      class="rounded-lg border border-status-warning/30 bg-status-warning-soft px-3 py-2 text-xs font-medium text-status-warning"
                    >
                      This goal still holds {formatUsdCents(selectedGoal.balanceCents)}. Consider
                      moving it to another goal or Vault, or using Pay out goal first.
                    </p>
                  {/if}
                </div>

                <div class="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                  <Dialog.Close
                    type="button"
                    class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    Cancel
                  </Dialog.Close>

                  <Button.Root
                    type="submit"
                    disabled={submitting}
                    class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-status-danger/30 bg-status-danger-soft px-5 py-2 text-sm font-semibold text-status-danger transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {submitting ? 'Archiving…' : 'Archive goal'}
                  </Button.Root>
                </div>
              </form>
            </div>
          {/if}
        {/if}
      {/if}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
