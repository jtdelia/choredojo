<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Dialog } from 'bits-ui';
  import type { AccentColorId } from '$lib/appearance';
  import { computeSheetDragOffset, shouldDismissSheet } from './bottom-sheet-drag';

  type SheetMaxWidth = 'sm' | 'md' | 'lg';

  interface Props {
    open: boolean;
    title: string;
    description?: string;
    accent?: AccentColorId;
    maxWidth?: SheetMaxWidth;
    closeLabel?: string;
    showDragHandle?: boolean;
    onClose?: () => void;
    headerPrefix?: Snippet;
    footer?: Snippet;
    children: Snippet;
  }

  let {
    open = $bindable(false),
    title,
    description,
    accent,
    maxWidth = 'md',
    closeLabel = 'Close sheet',
    showDragHandle = true,
    onClose,
    headerPrefix,
    footer,
    children
  }: Props = $props();

  let dragPointerId = $state<number | null>(null);
  let dragStartY = $state(0);
  let lastSampleY = $state(0);
  let lastSampleTime = $state(0);
  let dragVelocity = $state(0);
  let dragOffsetY = $state(0);
  let wasOpen = false;

  const maxWidthClass = $derived.by(() => {
    switch (maxWidth) {
      case 'sm':
        return 'max-w-[420px]';
      case 'md':
        return 'max-w-[480px]';
      case 'lg':
        return 'max-w-[540px]';
      default: {
        const exhaustiveCheck: never = maxWidth;
        return exhaustiveCheck;
      }
    }
  });

  const isDragging = $derived(dragPointerId !== null);

  $effect(() => {
    if (open) {
      wasOpen = true;
      dragPointerId = null;
      dragOffsetY = 0;
      dragVelocity = 0;
    } else if (wasOpen) {
      wasOpen = false;
      dragPointerId = null;
      dragOffsetY = 0;
      dragVelocity = 0;
      onClose?.();
    }
  });

  function handleHandlePointerDown(event: PointerEvent): void {
    if (!showDragHandle || (event.pointerType === 'mouse' && event.button !== 0)) {
      return;
    }

    const target = event.currentTarget as HTMLElement | null;
    target?.setPointerCapture?.(event.pointerId);

    dragPointerId = event.pointerId;
    dragStartY = event.clientY;
    lastSampleY = event.clientY;
    lastSampleTime = event.timeStamp;
    dragVelocity = 0;
    dragOffsetY = 0;
  }

  function handleHandlePointerMove(event: PointerEvent): void {
    if (dragPointerId !== event.pointerId) {
      return;
    }

    const rawDy = event.clientY - dragStartY;
    const nextOffset = computeSheetDragOffset(rawDy);
    const dt = event.timeStamp - lastSampleTime;

    if (dt > 0) {
      dragVelocity = (event.clientY - lastSampleY) / dt;
    }

    lastSampleY = event.clientY;
    lastSampleTime = event.timeStamp;
    dragOffsetY = nextOffset;
  }

  function finishDrag(event: PointerEvent, cancelled: boolean): void {
    if (dragPointerId !== event.pointerId) {
      return;
    }

    const target = event.currentTarget as HTMLElement | null;
    if (target?.hasPointerCapture?.(event.pointerId)) {
      target.releasePointerCapture(event.pointerId);
    }

    const finalOffset = dragOffsetY;
    const finalVelocity = dragVelocity;
    dragPointerId = null;
    dragOffsetY = 0;
    dragVelocity = 0;

    if (!cancelled && shouldDismissSheet(finalOffset, finalVelocity)) {
      open = false;
    }
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay
      class="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none"
    />
    <Dialog.Content
      data-accent={accent}
      style={dragOffsetY > 0 ? `transform: translateY(${dragOffsetY}px);` : undefined}
      class={`fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-surface shadow-xl focus:outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl ${maxWidthClass} ${
        isDragging
          ? 'transition-none'
          : 'transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
      }`}
    >
      {#if showDragHandle}
        <div
          aria-hidden="true"
          data-sheet-drag-handle
          onpointerdown={handleHandlePointerDown}
          onpointermove={handleHandlePointerMove}
          onpointerup={(event) => finishDrag(event, false)}
          onpointercancel={(event) => finishDrag(event, true)}
          class="flex shrink-0 cursor-grab touch-none items-center justify-center pt-2.5 pb-1 active:cursor-grabbing sm:hidden"
        >
          <span class="h-1.5 w-11 rounded-full bg-border-strong"></span>
        </div>
      {/if}

      <div class="flex shrink-0 items-start justify-between gap-3 px-5 pt-4 pb-3 sm:pt-5">
        <div class="flex min-w-0 items-start gap-3">
          {#if headerPrefix}
            <div class="shrink-0">
              {@render headerPrefix()}
            </div>
          {/if}
          <div class="min-w-0">
            <Dialog.Title class="text-lg font-bold text-ink">
              {title}
            </Dialog.Title>
            {#if description}
              <Dialog.Description class="mt-0.5 text-sm text-ink-secondary">
                {description}
              </Dialog.Description>
            {/if}
          </div>
        </div>

        <Dialog.Close
          aria-label={closeLabel}
          class="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-sm font-semibold text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          ✕
        </Dialog.Close>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
        {@render children()}
      </div>

      {#if footer}
        <div class="shrink-0 border-t border-border bg-surface px-5 py-3.5">
          {@render footer()}
        </div>
      {/if}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
