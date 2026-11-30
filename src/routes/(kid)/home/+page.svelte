<script lang="ts">
  import type { LayoutData } from '../$types';

  let { data }: { data: LayoutData } = $props();
</script>

<svelte:head>
  <title>Home · ChoreDojo</title>
</svelte:head>

<section class="space-y-4">
  <header class="rounded-2xl border border-accent/25 bg-accent-soft p-5">
    <p class="text-xs font-semibold tracking-wide text-accent-strong uppercase">Today</p>
    <h1 class="mt-1 text-2xl font-bold tracking-tight text-ink">
      Hi{data.activeProfile ? `, ${data.activeProfile.name}` : ''}!
    </h1>
    <p class="mt-1 text-sm text-ink-secondary">
      Your chores, habits, and balance tiles will appear right here.
    </p>
  </header>

  <div class="rounded-2xl border border-border bg-surface p-6 text-center shadow-sm">
    <p class="text-lg font-semibold text-ink">All done for today</p>
    <p class="mt-2 text-sm text-ink-secondary">Daily chores and check-offs arrive in Phase 2.</p>
  </div>
</section>
