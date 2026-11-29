<script lang="ts">
  import { resolve } from '$app/paths';
  import type { Pathname } from '$app/types';
</script>

<svelte:head>
  <title>Chores · ChoreDojo</title>
</svelte:head>

<section class="space-y-4">
  <header>
    <h1 class="text-2xl font-bold tracking-tight text-ink">Chores</h1>
    <p class="mt-1 text-sm text-ink-secondary">
      Create and schedule daily, weekly, and one-time chores for your kids.
    </p>
  </header>

  <div class="rounded-2xl border border-border bg-surface p-6 text-center shadow-sm">
    <p class="text-lg font-semibold text-ink">Chore editor coming in Phase 2</p>
    <p class="mt-2 text-sm text-ink-secondary">
      Manage members, devices, and settings from the
      <a
        href={resolve('/family' as Pathname)}
        class="font-semibold text-accent underline underline-offset-2"
      >
        Family
      </a>
      tab in the meantime.
    </p>
  </div>
</section>
