<script module lang="ts">
  export type CelebrationItemKind = 'approval' | 'badge' | 'belt';

  export interface CelebrationSummaryItem {
    readonly id: string;
    readonly title: string;
    readonly subtitle?: string;
    readonly amountCents?: number;
    readonly kind?: CelebrationItemKind;
    readonly icon?: string;
  }
</script>

<script lang="ts">
  import type { AccentColorId } from '$lib/appearance';
  import BottomSheet from './BottomSheet.svelte';
  import ChoreIcon from './ChoreIcon.svelte';
  import CountUpAmount from './CountUpAmount.svelte';
  import { formatUsdCents } from './count-up';

  interface Props {
    open: boolean;
    items: readonly CelebrationSummaryItem[];
    oldBalanceCents?: number;
    newBalanceCents?: number;
    title?: string;
    description?: string;
    accent?: AccentColorId;
    dismissLabel?: string;
    onDismiss?: () => void;
  }

  let {
    open = $bindable(false),
    items,
    oldBalanceCents,
    newBalanceCents,
    title = 'Nice work!',
    description = 'Your latest accomplishments are in.',
    accent,
    dismissLabel = 'Awesome!',
    onDismiss
  }: Props = $props();

  const CONFETTI_PIECES = [
    { left: '8%', delay: '0ms', duration: '1400ms', color: 'bg-accent', rotate: '-18deg' },
    { left: '16%', delay: '120ms', duration: '1550ms', color: 'bg-belt-yellow', rotate: '24deg' },
    { left: '25%', delay: '60ms', duration: '1450ms', color: 'bg-belt-green', rotate: '-32deg' },
    { left: '34%', delay: '180ms', duration: '1600ms', color: 'bg-belt-blue', rotate: '15deg' },
    { left: '44%', delay: '40ms', duration: '1500ms', color: 'bg-belt-purple', rotate: '-12deg' },
    { left: '54%', delay: '150ms', duration: '1420ms', color: 'bg-belt-orange', rotate: '28deg' },
    {
      left: '64%',
      delay: '80ms',
      duration: '1580ms',
      color: 'bg-status-success',
      rotate: '-22deg'
    },
    { left: '74%', delay: '200ms', duration: '1460ms', color: 'bg-belt-yellow', rotate: '19deg' },
    { left: '83%', delay: '90ms', duration: '1520ms', color: 'bg-accent', rotate: '-26deg' },
    { left: '91%', delay: '160ms', duration: '1480ms', color: 'bg-belt-blue', rotate: '31deg' }
  ] as const;

  const hasBalanceChange = $derived(oldBalanceCents !== undefined && newBalanceCents !== undefined);

  const deltaCents = $derived(
    hasBalanceChange ? (newBalanceCents ?? 0) - (oldBalanceCents ?? 0) : 0
  );

  function kindLabel(kind: CelebrationItemKind): string {
    switch (kind) {
      case 'approval':
        return 'Approved';
      case 'badge':
        return 'New badge';
      case 'belt':
        return 'New belt';
      default: {
        const exhaustiveCheck: never = kind;
        return exhaustiveCheck;
      }
    }
  }

  function kindBadgeClass(kind: CelebrationItemKind): string {
    switch (kind) {
      case 'approval':
        return 'bg-status-success-soft text-status-success';
      case 'badge':
        return 'bg-accent-soft text-accent-strong';
      case 'belt':
        return 'bg-status-warning-soft text-status-warning';
      default: {
        const exhaustiveCheck: never = kind;
        return exhaustiveCheck;
      }
    }
  }

  function handleDismissClick(): void {
    open = false;
  }
</script>

<BottomSheet
  bind:open
  {title}
  {description}
  {accent}
  closeLabel="Dismiss celebration"
  onClose={onDismiss}
>
  <div class="relative overflow-hidden">
    <div
      aria-hidden="true"
      class="pointer-events-none absolute inset-x-0 top-0 h-28 overflow-hidden motion-reduce:hidden"
    >
      {#each CONFETTI_PIECES as piece, idx (idx)}
        <span
          class={`confetti-piece absolute top-0 h-2.5 w-2 rounded-xs ${piece.color}`}
          style={`left: ${piece.left}; animation-delay: ${piece.delay}; animation-duration: ${piece.duration}; --confetti-rotate: ${piece.rotate};`}
        ></span>
      {/each}
    </div>

    <div class="relative space-y-4 pt-1">
      {#if hasBalanceChange && oldBalanceCents !== undefined && newBalanceCents !== undefined}
        <div class="rounded-2xl border border-accent/25 bg-accent-soft/60 px-4 py-4 text-center">
          <p class="text-xs font-semibold tracking-wide text-ink-secondary uppercase">
            Balance updated
          </p>
          <p class="mt-1 font-display text-3xl font-extrabold text-ink">
            <CountUpAmount fromCents={oldBalanceCents} cents={newBalanceCents} />
          </p>
          <p class="mt-1 text-xs font-medium text-ink-secondary tabular-nums">
            Was {formatUsdCents(oldBalanceCents)}
            {#if deltaCents > 0}
              <span class="ml-1.5 font-bold text-status-success">
                +{formatUsdCents(deltaCents)}
              </span>
            {:else if deltaCents < 0}
              <span class="ml-1.5 font-bold text-status-danger">
                {formatUsdCents(deltaCents)}
              </span>
            {/if}
          </p>
        </div>
      {/if}

      {#if items.length > 0}
        <ul class="space-y-2" aria-label="Celebration highlights">
          {#each items as item (item.id)}
            {@const resolvedKind = item.kind ?? 'approval'}
            <li
              class="flex items-center justify-between gap-3 rounded-xl border border-border bg-canvas px-3.5 py-3"
            >
              <div class="flex min-w-0 items-start gap-2.5">
                {#if item.icon}
                  <span
                    aria-hidden="true"
                    class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-strong"
                  >
                    <ChoreIcon icon={item.icon} size="sm" />
                  </span>
                {/if}
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <span
                      class={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold ${kindBadgeClass(resolvedKind)}`}
                    >
                      {kindLabel(resolvedKind)}
                    </span>
                    <span class="truncate text-sm font-semibold text-ink">{item.title}</span>
                  </div>
                  {#if item.subtitle}
                    <p class="mt-0.5 text-xs text-ink-secondary">{item.subtitle}</p>
                  {/if}
                </div>
              </div>

              {#if item.amountCents !== undefined}
                <span class="shrink-0 text-sm font-bold text-status-success tabular-nums">
                  +{formatUsdCents(item.amountCents)}
                </span>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>

  {#snippet footer()}
    <button
      type="button"
      onclick={handleDismissClick}
      class="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-accent px-5 py-3 text-base font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      {dismissLabel}
    </button>
  {/snippet}
</BottomSheet>

<style>
  @keyframes confetti-fall {
    0% {
      opacity: 0;
      transform: translateY(-10px) rotate(0deg) scale(0.8);
    }
    15% {
      opacity: 1;
    }
    100% {
      opacity: 0;
      transform: translateY(108px) rotate(calc(var(--confetti-rotate, 20deg) * 6)) scale(1);
    }
  }

  .confetti-piece {
    opacity: 0;
    animation-name: confetti-fall;
    animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
    animation-fill-mode: forwards;
  }

  @media (prefers-reduced-motion: reduce) {
    .confetti-piece {
      display: none;
      animation: none;
    }
  }
</style>
