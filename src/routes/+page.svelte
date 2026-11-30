<script lang="ts">
  import { resolve } from '$app/paths';
  import type { Pathname } from '$app/types';
  import { Separator } from 'bits-ui';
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
      Family chore &amp; allowance dojo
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
              Ready for first-run family setup
            {:else}
              Family ready · Sign in or link a kid device
            {/if}
          </p>
        </div>
      {:else}
        <span aria-hidden="true" class="mt-1 h-2 w-2 shrink-0 rounded-full bg-status-warning"
        ></span>
        <div class="min-w-0 space-y-0.5">
          <p class="font-medium text-ink">Database unavailable</p>
          <p class="text-ink-muted">Check your Firestore connection and try again</p>
        </div>
      {/if}
    </div>

    <div aria-label="Belt ladder" class="space-y-2.5">
      <div class="flex items-center justify-between text-xs font-medium text-ink-muted">
        <span>Belt ladder</span>
        <span>White to Black</span>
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

    <div class="mt-6 space-y-3">
      <a
        href={resolve('/login')}
        class="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {data.familyStatus.state === 'ready' && data.familyStatus.setupNeeded
          ? 'Sign in to set up family'
          : 'Sign in as parent'}
      </a>

      <a
        href={resolve('/join' as Pathname)}
        class="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Link a kid device
      </a>
    </div>
  </section>
</main>
