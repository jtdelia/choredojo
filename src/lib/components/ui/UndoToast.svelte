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

  const pendingItems = $derived([...queue.pending].reverse());
</script>

{#if pendingItems.length > 0}
  <div
    class={`pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4 ${bottomOffsetClass} ${className}`}
  >
    <div class="flex max-h-[55dvh] w-full max-w-[460px] flex-col gap-2 overflow-y-auto">
      {#each pendingItems as item (item.id)}
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-testid="undo-toast-item"
          class="pointer-events-auto relative w-full overflow-hidden rounded-2xl border border-border-strong bg-surface shadow-xl"
        >
          <div class="flex items-center justify-between gap-3 px-4 py-2.5">
            <p class="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{item.label}</p>

            <button
              type="button"
              onclick={() => queue.undo(item.id)}
              class="inline-flex min-h-[44px] min-w-[68px] shrink-0 items-center justify-center rounded-xl bg-accent px-3.5 text-sm font-bold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Undo
              <span class="sr-only"> {item.label}</span>
            </button>
          </div>

          <div aria-hidden="true" class="h-1 w-full bg-surface-subtle">
            <div
              class="undo-countdown-bar h-full origin-left bg-accent motion-reduce:animate-none"
              style={`animation-duration: ${item.durationMs}ms;`}
            ></div>
          </div>
        </div>
      {/each}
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
