<script lang="ts">
  import { Button, Separator } from 'bits-ui';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  const belts = [
    { name: 'White', swatchClass: 'bg-belt-white border border-border-strong' },
    { name: 'Yellow', swatchClass: 'bg-belt-yellow' },
    { name: 'Orange', swatchClass: 'bg-belt-orange' },
    { name: 'Green', swatchClass: 'bg-belt-green' },
    { name: 'Blue', swatchClass: 'bg-belt-blue' },
    { name: 'Purple', swatchClass: 'bg-belt-purple' },
    { name: 'Brown', swatchClass: 'bg-belt-brown' },
    { name: 'Black', swatchClass: 'bg-belt-black border border-border-strong' }
  ] as const;

  let showPhaseNote = $state(false);
</script>

<svelte:head>
  <title>ChoreDojo</title>
  <meta name="description" content="Self-hosted chore and allowance tracker for one family." />
</svelte:head>

<main class="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col justify-center px-5 py-10">
  <section
    data-testid="dojo-card"
    class="rounded-2xl border border-border bg-surface p-6 shadow-sm"
  >
    <p
      class="inline-flex items-center rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold tracking-wide text-accent"
    >
      Phase 0 · Foundation
    </p>

    <h1 class="mt-4 text-3xl font-bold tracking-tight text-ink">ChoreDojo</h1>

    <p class="mt-2 text-base leading-relaxed text-ink-secondary">
      Self-hosted chore and allowance tracker for one family. Parents set chores and money rules;
      kids check them off, earn, save, and climb belts.
    </p>

    <Separator.Root class="my-5 h-px w-full bg-border" />

    <div
      data-testid="firestore-status"
      class="mb-5 flex items-start gap-2.5 rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5 text-xs"
    >
      {#if data.familyStatus.state === 'ready'}
        <span aria-hidden="true" class="mt-1 h-2 w-2 shrink-0 rounded-full bg-status-success"
        ></span>
        <div class="min-w-0 space-y-0.5">
          <p class="font-medium text-ink">
            {#if data.familyStatus.setupNeeded}
              Firestore connected · Setup needed
            {:else}
              Firestore connected · Family ready
            {/if}
          </p>
        </div>
      {:else}
        <span aria-hidden="true" class="mt-1 h-2 w-2 shrink-0 rounded-full bg-status-warning"
        ></span>
        <div class="min-w-0 space-y-0.5">
          <p class="font-medium text-ink">Firestore unavailable</p>
          <p class="text-ink-muted">Preview mode without a live database connection</p>
        </div>
      {/if}
    </div>

    <div aria-label="Belt ladder" class="space-y-2.5">
      <div class="flex items-center justify-between text-xs font-medium text-ink-muted">
        <span>Belt ladder</span>
        <span>Light &amp; dark tokens</span>
      </div>
      <ol class="grid grid-cols-8 gap-1.5">
        {#each belts as belt (belt.name)}
          <li title={`${belt.name} belt`} class="flex flex-col items-center gap-1">
            <span
              class={`h-3 w-full rounded-full ${belt.swatchClass}`}
              aria-label={`${belt.name} belt`}
            ></span>
          </li>
        {/each}
      </ol>
    </div>

    <div class="mt-6">
      <Button.Root
        type="button"
        onclick={() => {
          showPhaseNote = !showPhaseNote;
        }}
        class="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Ready for setup
      </Button.Root>

      {#if showPhaseNote}
        <p
          class="mt-3 rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5 text-sm text-ink-secondary"
        >
          First-run family setup arrives in Phase 1. Theme colors follow your system appearance
          automatically.
        </p>
      {/if}
    </div>
  </section>
</main>
