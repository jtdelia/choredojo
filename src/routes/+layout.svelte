<script lang="ts">
  import '../app.css';
  import { goto, invalidateAll, onNavigate } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { Pathname } from '$app/types';
  import { getBoardIdleTimeoutMs, startBoardIdleTimer } from '$lib/board-idle.svelte';
  import { startLiveUpdates, type LiveUpdatesController } from '$lib/live-updates.svelte';
  import { runViewTransition } from '$lib/motion';
  import { lockBoardRequest, touchBoardActivityRequest } from '$lib/profile-actions';
  import type { LayoutData } from './$types';
  import type { Snippet } from 'svelte';

  let { data, children }: { data: LayoutData; children: Snippet } = $props();

  onNavigate((navigation) => {
    if (navigation.willUnload) {
      return;
    }
    return runViewTransition(navigation.complete);
  });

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
    const timeoutMs = getBoardIdleTimeoutMs(isBoardParentUnlocked);

    const stop = startBoardIdleTimer({
      timeoutMs,
      onActivity: async () => {
        const result = await touchBoardActivityRequest();
        if (
          result.ok &&
          (result.activeMemberId === null ||
            (isBoardParentUnlocked && result.parentUnlocked === false))
        ) {
          stop();
          await goto(resolve('/board'), { invalidateAll: true });
        }
      },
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
