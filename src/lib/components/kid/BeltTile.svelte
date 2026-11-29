<script lang="ts">
  import type { KidHomeBeltTileView } from '$lib/server/family-service';
  import { beltBadgeTokens, computeBeltProgress } from './home-helpers';

  interface Props {
    beltTile: KidHomeBeltTileView;
  }

  let { beltTile }: Props = $props();

  const progress = $derived(computeBeltProgress(beltTile));
  const badge = $derived(beltBadgeTokens(beltTile.belt));
</script>

<section
  aria-label="Belt"
  data-testid="tile-belt"
  class="flex flex-col justify-between rounded-2xl border border-border bg-surface p-4 shadow-sm"
>
  <div class="flex items-center justify-between gap-2">
    <p class="text-xs font-semibold tracking-wide text-ink-muted uppercase">Belt</p>
    <span
      class={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${badge.pillClass}`}
    >
      <span aria-hidden="true" class={`h-2.5 w-2.5 rounded-full ${badge.swatchClass}`}></span>
      <span>{beltTile.beltName} belt</span>
    </span>
  </div>

  <div class="mt-3 space-y-1.5">
    <div
      role="progressbar"
      aria-label="Progress toward next belt"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progress.progressPct}
      aria-valuetext={progress.label}
      class="h-2 w-full overflow-hidden rounded-full bg-surface-subtle"
    >
      <div
        style:width={`${progress.progressPct}%`}
        class="h-full rounded-full bg-accent transition-[width] duration-300 ease-out motion-reduce:transition-none"
      ></div>
    </div>
    <p class="text-xs font-medium text-ink-secondary">{progress.label}</p>
  </div>
</section>
