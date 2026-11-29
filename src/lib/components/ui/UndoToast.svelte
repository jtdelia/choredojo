<script lang="ts">
  import type { UndoQueue } from './undo-queue.svelte';

  interface Props {
    queue: UndoQueue;
    bottomOffsetClass?: string;
    class?: string;
  }

  let {
    queue,
    bottomOffsetClass = 'bottom-20 sm:bottom-6',
    class: className = ''
  }: Props = $props();

  const active = $derived(queue.active);
  const extraCount = $derived(Math.max(0, queue.pending.length - 1));
</script>

{#if active}
  <div
    class={`pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4 ${bottomOffsetClass} ${className}`}
  >
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      class="pointer-events-auto relative w-full max-w-[460px] overflow-hidden rounded-2xl border border-border-strong bg-surface shadow-xl"
    >
      <div class="flex items-center justify-between gap-3 px-4 py-2.5">
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-semibold text-ink">{active.label}</p>
          {#if extraCount > 0}
            <p class="text-xs text-ink-muted">
              +{extraCount} more pending {extraCount === 1 ? 'action' : 'actions'}
            </p>
          {/if}
        </div>

        <button
          type="button"
          onclick={() => queue.undo(active.id)}
          class="inline-flex min-h-[44px] min-w-[68px] shrink-0 items-center justify-center rounded-xl bg-accent px-3.5 text-sm font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Undo
        </button>
      </div>

      {#key active.id}
        <div aria-hidden="true" class="h-1 w-full bg-surface-subtle">
          <div
            class="undo-countdown-bar h-full origin-left bg-accent motion-reduce:animate-none"
            style={`animation-duration: ${active.durationMs}ms;`}
          ></div>
        </div>
      {/key}
    </div>
  </div>
{/if}

<style>
  @keyframes undo-countdown {
    from {
      transform: scaleX(1);
    }
    to {
      transform: scaleX(0);
    }
  }

  .undo-countdown-bar {
    animation-name: undo-countdown;
    animation-timing-function: linear;
    animation-fill-mode: forwards;
  }

  @media (prefers-reduced-motion: reduce) {
    .undo-countdown-bar {
      animation: none;
    }
  }
</style>
