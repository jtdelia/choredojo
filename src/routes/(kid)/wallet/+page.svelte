<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import AddGoalMoneySheet from '$lib/components/kid/AddGoalMoneySheet.svelte';
  import CashoutSheet from '$lib/components/kid/CashoutSheet.svelte';
  import GoalEditorSheet from '$lib/components/kid/GoalEditorSheet.svelte';
  import GoalJarVisual from '$lib/components/kid/GoalJarVisual.svelte';
  import {
    formatLedgerKindLabel,
    formatLedgerPlaceLabel,
    formatLedgerTimestamp,
    formatSignedUsdCents,
    ledgerPlaceBadgeClasses
  } from '$lib/components/kid/wallet-helpers';
  import { CountUpAmount, formatUsdCents } from '$lib/components/ui';
  import type { KidWalletGoalItemView } from '$lib/server/family-service';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  const wallet = $derived(data.wallet);

  let editorOpen = $state(false);
  let editingGoal = $state<KidWalletGoalItemView | null>(null);
  let depositOpen = $state(false);
  let depositingGoal = $state<KidWalletGoalItemView | null>(null);
  let cashoutSheetOpen = $state(false);

  function openNewGoal(): void {
    editingGoal = null;
    editorOpen = true;
  }

  function openEditGoal(goal: KidWalletGoalItemView): void {
    editingGoal = goal;
    editorOpen = true;
  }

  function openAddMoney(goal: KidWalletGoalItemView): void {
    depositingGoal = goal;
    depositOpen = true;
  }

  async function refreshWallet(): Promise<void> {
    await invalidateAll();
  }
</script>

<svelte:head>
  <title>Wallet · ChoreDojo</title>
</svelte:head>

{#if wallet}
  <div class="space-y-5" data-testid="kid-wallet">
    <header>
      <p class="text-xs font-semibold tracking-wide text-accent-strong uppercase">
        {wallet.kid.name}'s money
      </p>
      <h1 class="mt-0.5 text-2xl font-extrabold tracking-tight text-ink">Wallet</h1>
    </header>

    <section
      aria-label="Wallet summary"
      data-testid="wallet-balance-card"
      class="rounded-2xl border border-accent/25 bg-surface p-5 shadow-sm"
    >
      <p class="text-xs font-semibold tracking-wide text-accent-strong uppercase">Balance</p>
      <p class="mt-1 font-display text-4xl font-extrabold tracking-tight text-ink">
        <CountUpAmount cents={wallet.summary.balanceCents} />
      </p>
      <p class="mt-1 text-xs text-ink-secondary">Spendable, goals, and Vault combined</p>

      <div class="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div
          data-testid="wallet-available"
          class="rounded-xl border border-border bg-surface-subtle/60 p-3.5"
        >
          <p class="text-xs font-semibold tracking-wide text-ink-muted uppercase">Available</p>
          <p class="mt-1 font-display text-xl font-bold tracking-tight text-ink tabular-nums">
            {formatUsdCents(wallet.summary.availableCents)}
          </p>
          {#if wallet.summary.pendingCashoutsCents > 0}
            <p class="mt-1 text-xs text-ink-secondary tabular-nums">
              {formatUsdCents(wallet.summary.spendableCents)} spendable − {formatUsdCents(
                wallet.summary.pendingCashoutsCents
              )} pending cash-out
            </p>
          {:else if wallet.summary.availableCents < 0}
            <p class="mt-1 text-xs text-status-danger">New earnings pay this down first</p>
          {:else}
            <p class="mt-1 text-xs text-ink-secondary">Ready to save or cash out</p>
          {/if}
        </div>

        <div
          data-testid="wallet-vault"
          class="rounded-xl border border-border bg-surface-subtle/60 p-3.5"
        >
          <p class="text-xs font-semibold tracking-wide text-ink-muted uppercase">Vault</p>
          <p class="mt-1 font-display text-xl font-bold tracking-tight text-ink tabular-nums">
            {formatUsdCents(wallet.summary.vaultCents)}
          </p>
          <p class="mt-1 text-xs text-ink-secondary tabular-nums">
            {wallet.summary.vaultPct}% share on cash-outs
          </p>
        </div>
      </div>

      <div class="mt-4">
        <button
          type="button"
          data-testid="wallet-cashout-button"
          onclick={() => {
            cashoutSheetOpen = true;
          }}
          class="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-bold text-on-accent shadow-sm transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Cash out
        </button>
      </div>
    </section>

    {#if wallet.pendingCashouts.length > 0}
      <section
        aria-label="Pending cash-outs"
        data-testid="wallet-pending-cashouts"
        class="space-y-2.5"
      >
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-sm font-bold tracking-wide text-ink-secondary uppercase">
            Waiting on a parent
          </h2>
          <span
            class="rounded-full bg-status-warning-soft px-2.5 py-0.5 text-xs font-semibold text-status-warning tabular-nums"
          >
            {formatUsdCents(wallet.summary.pendingCashoutsCents)} held
          </span>
        </div>

        <ul class="space-y-2">
          {#each wallet.pendingCashouts as cashout (cashout.id)}
            <li
              data-testid="wallet-pending-cashout-item"
              class="flex items-center justify-between gap-3 rounded-2xl border border-status-warning/30 bg-surface p-3.5 shadow-sm"
            >
              <div class="min-w-0">
                <p class="text-sm font-bold text-ink">Cash-out request</p>
                <p class="mt-0.5 text-xs text-ink-secondary tabular-nums">
                  {formatUsdCents(cashout.kidCashCents)} cash · {formatUsdCents(
                    cashout.vaultShareCents
                  )} Vault
                </p>
                <time datetime={cashout.createdAt} class="mt-0.5 block text-xs text-ink-muted">
                  {formatLedgerTimestamp(cashout.createdAt, wallet.timezone)}
                </time>
              </div>
              <span class="shrink-0 text-base font-bold text-status-warning tabular-nums">
                {formatUsdCents(cashout.amountCents)}
              </span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    <section aria-label="Goals" data-testid="wallet-goals-section" class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <h2 class="text-sm font-bold tracking-wide text-ink-secondary uppercase">Goals</h2>
          <span
            data-testid="wallet-goals-total"
            class="rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-ink-secondary tabular-nums"
          >
            {formatUsdCents(wallet.summary.goalsCents)} saved
          </span>
        </div>

        <button
          type="button"
          onclick={openNewGoal}
          data-testid="wallet-new-goal-button"
          class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-3.5 py-2 text-sm font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          New goal
        </button>
      </div>

      {#if wallet.goals.length > 0}
        <ul class="space-y-2.5">
          {#each wallet.goals as goal (goal.id)}
            <li
              data-testid="wallet-goal-card"
              class="rounded-2xl border border-border bg-surface p-4 shadow-sm"
            >
              <div class="flex items-center gap-4">
                <GoalJarVisual
                  name={goal.name}
                  balanceCents={goal.balanceCents}
                  targetCents={goal.targetCents}
                  size="md"
                />

                <div class="min-w-0 flex-1 space-y-1.5">
                  <div class="flex items-baseline justify-between gap-2">
                    <p class="min-w-0 truncate text-base font-bold text-ink">{goal.name}</p>
                    <span
                      class="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 font-display text-xs font-bold text-accent-strong tabular-nums"
                    >
                      {goal.progressPct}%
                    </span>
                  </div>

                  <p
                    class="font-display text-lg font-extrabold tracking-tight text-ink tabular-nums"
                  >
                    {formatUsdCents(goal.balanceCents)}
                    <span class="text-xs font-semibold text-ink-secondary">
                      / {formatUsdCents(goal.targetCents)}
                    </span>
                  </p>

                  <p class="text-xs font-medium text-ink-secondary tabular-nums">
                    {goal.reached
                      ? 'Target reached!'
                      : `${formatUsdCents(goal.remainingCents)} to go`}
                  </p>
                </div>
              </div>

              <div class="mt-3.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onclick={() => openAddMoney(goal)}
                  disabled={goal.reached}
                  data-testid="wallet-goal-add-money-button"
                  aria-label={`Add money to ${goal.name}`}
                  class="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl bg-accent-soft px-3.5 py-2 text-sm font-bold text-accent-strong transition-colors hover:bg-accent hover:text-on-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {goal.reached ? 'Target reached' : 'Add money'}
                </button>
                <button
                  type="button"
                  onclick={() => openEditGoal(goal)}
                  data-testid="wallet-goal-edit-button"
                  aria-label={`Edit ${goal.name}`}
                  class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Edit
                </button>
              </div>
            </li>
          {/each}
        </ul>
      {:else}
        <div
          data-testid="wallet-goals-empty"
          class="rounded-2xl border border-dashed border-border-strong bg-surface p-5 text-center"
        >
          <p class="text-sm font-bold text-ink">No goals yet</p>
          <p class="mt-1 text-xs text-ink-secondary">
            Goals let you set money aside toward something you want to save up for.
          </p>
          <button
            type="button"
            onclick={openNewGoal}
            class="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Create your first goal
          </button>
        </div>
      {/if}
    </section>

    <section aria-label="Activity ledger" data-testid="wallet-ledger-section" class="space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-sm font-bold tracking-wide text-ink-secondary uppercase">Activity</h2>
        <span class="text-xs font-medium text-ink-muted tabular-nums">
          {wallet.ledger.length}
          {wallet.ledger.length === 1 ? 'entry' : 'entries'}
        </span>
      </div>

      {#if wallet.ledger.length > 0}
        <ol
          class="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface shadow-sm"
        >
          {#each wallet.ledger as entry (entry.id)}
            <li
              data-testid="wallet-ledger-entry"
              class="flex items-start justify-between gap-3 px-4 py-3.5"
            >
              <div class="min-w-0 flex-1 space-y-1">
                <p class="text-sm font-bold break-words text-ink">
                  {entry.note ?? formatLedgerKindLabel(entry.kind)}
                </p>

                <div class="flex flex-wrap items-center gap-1.5 text-xs">
                  <span
                    data-testid="ledger-entry-place"
                    class={`inline-flex max-w-full items-center truncate rounded-full px-2 py-0.5 font-semibold ${ledgerPlaceBadgeClasses(entry.place)}`}
                  >
                    {formatLedgerPlaceLabel(entry.place, entry.goalName)}
                  </span>

                  {#if entry.note}
                    <span class="text-ink-secondary">{formatLedgerKindLabel(entry.kind)}</span>
                  {/if}
                </div>

                <time datetime={entry.at} class="block text-xs text-ink-muted">
                  {formatLedgerTimestamp(entry.at, wallet.timezone)}
                </time>
              </div>

              <span
                data-testid="ledger-entry-amount"
                class={`shrink-0 text-sm font-bold tabular-nums ${
                  entry.amountCents > 0
                    ? 'text-status-success'
                    : entry.amountCents < 0
                      ? 'text-status-danger'
                      : 'text-ink-secondary'
                }`}
              >
                {formatSignedUsdCents(entry.amountCents)}
              </span>
            </li>
          {/each}
        </ol>
      {:else}
        <div
          data-testid="wallet-ledger-empty"
          class="rounded-2xl border border-dashed border-border-strong bg-surface p-6 text-center"
        >
          <p class="text-sm font-bold text-ink">No activity yet</p>
          <p class="mt-1 text-xs text-ink-secondary">
            Every approved chore, goal deposit, Vault move, and cash-out will show up here.
          </p>
        </div>
      {/if}
    </section>
  </div>

  <GoalEditorSheet
    bind:open={editorOpen}
    accent={wallet.kid.color}
    goal={editingGoal}
    onSaved={refreshWallet}
  />

  <AddGoalMoneySheet
    bind:open={depositOpen}
    accent={wallet.kid.color}
    goal={depositingGoal}
    availableCents={wallet.summary.availableCents}
    onDeposited={refreshWallet}
  />

  <CashoutSheet
    bind:open={cashoutSheetOpen}
    accent={wallet.kid.color}
    availableCents={wallet.summary.availableCents}
    minCashoutCents={wallet.summary.minCashoutCents}
    vaultPct={wallet.summary.vaultPct}
    onRequested={refreshWallet}
  />
{:else}
  <section class="rounded-2xl border border-border bg-surface p-6 text-center shadow-sm">
    <h1 class="text-lg font-bold text-ink">Choose a kid profile</h1>
    <p class="mt-1 text-sm text-ink-secondary">Select a profile to view your Wallet and ledger.</p>
  </section>
{/if}
