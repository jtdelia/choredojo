<script lang="ts">
  import CountUpAmount from '$lib/components/ui/CountUpAmount.svelte';
  import { formatUsdCents } from '$lib/components/ui/count-up';
  import type { KidHomeBalanceTileView } from '$lib/server/family-service';

  interface Props {
    balanceTile: KidHomeBalanceTileView;
  }

  let { balanceTile }: Props = $props();
</script>

<section
  aria-label="Balance"
  data-testid="tile-balance"
  class="flex flex-col justify-between rounded-2xl border border-accent/25 bg-surface p-4 shadow-sm"
>
  <div>
    <p class="text-xs font-semibold tracking-wide text-accent-strong uppercase">Balance</p>
    <p class="mt-1.5 font-display text-3xl font-extrabold tracking-tight text-ink">
      <CountUpAmount cents={balanceTile.balanceCents} />
    </p>
  </div>

  <div class="mt-3 flex flex-wrap items-center gap-2 text-xs font-semibold tabular-nums">
    <span
      class="inline-flex items-center rounded-full bg-accent-soft px-2.5 py-1 text-accent-strong"
    >
      Today +{formatUsdCents(balanceTile.todayEarnedCents)}
    </span>
    <span
      class="inline-flex items-center rounded-full bg-surface-subtle px-2.5 py-1 text-ink-secondary"
    >
      Vault {formatUsdCents(balanceTile.vaultCents)}
    </span>
  </div>
</section>
