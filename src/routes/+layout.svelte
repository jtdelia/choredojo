<script lang="ts">
  import '../app.css';
  import { goto, invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { Pathname } from '$app/types';
  import { boardIdleTimeoutMs } from '$lib/board-idle-timeout';
  import { startBoardIdleTimer } from '$lib/board-idle.svelte';
  import { startLiveUpdates, type LiveUpdatesController } from '$lib/live-updates.svelte';
  import { lockBoardRequest, touchBoardActivityRequest } from '$lib/profile-actions';
  import type { LayoutData } from './$types';
  import type { Snippet } from 'svelte';

  let { data, children }: { data: LayoutData; children: Snippet } = $props();

  let liveUpdatesController: LiveUpdatesController | null = null;

  $effect(() => {
    const isAuthenticatedFamily = data.session !== null && data.family !== null;
    if (!isAuthenticatedFamily) {
      liveUpdatesController?.stop();
      liveUpdatesController = null;
      return;
    }

    const controller = startLiveUpdates({
      initialRev: data.family?.rev ?? null,
      invalidateAll
    });
    liveUpdatesController = controller;

    return () => {
      controller.stop();
      if (liveUpdatesController === controller) {
        liveUpdatesController = null;
      }
    };
  });

  $effect(() => {
    if (liveUpdatesController && data.family) {
      liveUpdatesController.updateKnownRev(data.family.rev);
    }
  });

  $effect(() => {
    const isActiveProfileOnBoard =
      data.session?.kind === 'board' && data.session.activeMemberId !== null;
    if (!isActiveProfileOnBoard) {
      return;
    }

    const isBoardParentUnlocked = data.session?.kind === 'board' && data.session.canAccessParent;

    const stop = startBoardIdleTimer({
      timeoutMs: boardIdleTimeoutMs(isBoardParentUnlocked),
      onActivity: isBoardParentUnlocked
        ? async () => {
            const result = await touchBoardActivityRequest();
            if (result.ok && result.parentUnlocked === false) {
              stop();
              await invalidateAll();
            }
          }
        : undefined,
      onIdle: async () => {
        const result = await lockBoardRequest();
        if (result.ok) {
          await goto(resolve(result.redirectTo as Pathname), { invalidateAll: true });
          return true;
        }
        return false;
      }
    });
    return stop;
  });
</script>

{@render children()}
