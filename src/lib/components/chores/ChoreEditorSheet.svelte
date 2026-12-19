<script lang="ts">
  import { enhance } from '$app/forms';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { BottomSheet, ChoreIcon, IconPicker, formatUsdCents } from '$lib/components/ui';
  import { CURATED_ICONS, DEFAULT_CHORE_ICON } from '$lib/icons';
  import {
    CHORE_NAME_MAX_LENGTH,
    CHORE_REWARD_MAX_CENTS,
    CHORE_REWARD_MIN_CENTS,
    CHORE_REWARD_PRESETS_CENTS,
    REPEAT_OPTIONS,
    WEEKDAY_OPTIONS,
    formatCentsToDollarInput,
    formatLocalDayShort,
    parseChoreCreateFormData,
    parseDollarAmountToCents,
    validateChoreCreateInput,
    type ChorePrefillHabitClientView,
    type ChorePrefillRequestClientView,
    type ClientChoreMode,
    type ClientChoreRepeat,
    type ClientLocalDay,
    type ClientWeekday,
    type KidSummaryClientView,
    type ParentChoreItemClientView,
    type ParsedChoreCreateInput
  } from './chore-form-helpers';

  export type ChoreEditorMode = 'create' | 'edit' | 'fromRequest' | 'fromHabit';
  export type ChoreEditorSavedAction =
    'createChore' | 'updateChore' | 'archiveChore' | 'convertRequestToChore';

  interface Props {
    open: boolean;
    mode: ChoreEditorMode;
    kids: readonly KidSummaryClientView[];
    today: ClientLocalDay;
    chore: ParentChoreItemClientView | null;
    prefillRequest: ChorePrefillRequestClientView | null;
    prefillHabit?: ChorePrefillHabitClientView | null;
    defaultKidId?: string | null;
    onSaved?: (message: string, action: ChoreEditorSavedAction) => void;
    onQueueFromRequest?: (payload: { requestId: string; chore: ParsedChoreCreateInput }) => void;
    onClose?: () => void;
  }

  let {
    open = $bindable(false),
    mode,
    kids,
    today,
    chore,
    prefillRequest,
    prefillHabit = null,
    defaultKidId = null,
    onSaved,
    onQueueFromRequest,
    onClose
  }: Props = $props();

  let selectedKidIds = $state<string[]>([]);
  let choreMode = $state<ClientChoreMode>('each');
  let name = $state('');
  let icon = $state<string>(DEFAULT_CHORE_ICON);
  let reward = $state('0.50');
  let repeat = $state<ClientChoreRepeat>('daily');
  let selectedDays = $state<ClientWeekday[]>([]);
  let startsOn = $state('');
  let endsOn = $state('');
  let onceOn = $state('');
  let penalty = $state('');
  let submitting = $state(false);
  let archiving = $state(false);
  let errorMessage = $state<string | null>(null);

  function assertNever(value: never): never {
    throw new Error(`Unexpected editor mode: ${String(value)}`);
  }

  const sheetTitle = $derived.by(() => {
    switch (mode) {
      case 'create':
        return 'Add chore';
      case 'edit':
        return chore ? `Edit ${chore.name}` : 'Edit chore';
      case 'fromRequest':
        return 'Add request as chore';
      case 'fromHabit':
        return 'Turn habit into chore';
      default:
        return assertNever(mode);
    }
  });

  const sheetDescription = $derived.by(() => {
    switch (mode) {
      case 'create':
        return 'Assign kids, set the reward, and pick how often this chore repeats.';
      case 'edit':
        return 'Update chore details, schedule, or assigned kids.';
      case 'fromRequest':
        return prefillRequest
          ? `Requested by ${prefillRequest.kidName}. Pick a schedule to add it as a chore.`
          : 'Pick a schedule to add this request as a chore.';
      case 'fromHabit':
        return prefillHabit?.kidName
          ? `Set the reward and schedule to add this as a paid chore for ${prefillHabit.kidName}.`
          : 'Set the reward and schedule to add this habit as a paid chore.';
      default:
        return assertNever(mode);
    }
  });

  const formAction = $derived.by(() => {
    switch (mode) {
      case 'create':
      case 'fromHabit':
        return '?/createChore';
      case 'edit':
        return '?/updateChore';
      case 'fromRequest':
        return '?/convertRequestToChore';
      default:
        return assertNever(mode);
    }
  });

  const submitLabel = $derived.by(() => {
    if (submitting) {
      return 'Saving…';
    }
    switch (mode) {
      case 'create':
        return 'Add chore';
      case 'edit':
        return 'Save changes';
      case 'fromRequest':
      case 'fromHabit':
        return 'Add as chore';
      default:
        return assertNever(mode);
    }
  });

  const showModePicker = $derived(selectedKidIds.length >= 2);

  const activeRewardPresetCents = $derived.by(() => {
    const parsed = parseDollarAmountToCents(reward, {
      minCents: CHORE_REWARD_MIN_CENTS,
      maxCents: CHORE_REWARD_MAX_CENTS
    });
    return parsed.ok && parsed.cents !== undefined ? parsed.cents : null;
  });

  const assignmentDiffersFromToday = $derived.by(() => {
    if (mode !== 'edit' || !chore) {
      return false;
    }
    const effectiveMode: ClientChoreMode = selectedKidIds.length >= 2 ? choreMode : 'each';
    if (effectiveMode !== chore.mode || selectedKidIds.length !== chore.kidIds.length) {
      return true;
    }
    const currentSet = new Set(chore.kidIds);
    return selectedKidIds.some((id) => !currentSet.has(id));
  });

  $effect(() => {
    if (!open) {
      submitting = false;
      archiving = false;
      errorMessage = null;
      return;
    }

    errorMessage = null;
    submitting = false;
    archiving = false;

    switch (mode) {
      case 'edit': {
        if (!chore) {
          break;
        }
        const initialKids = chore.pendingAssignment
          ? [...chore.pendingAssignment.kidIds]
          : [...chore.kidIds];
        const initialMode = chore.pendingAssignment ? chore.pendingAssignment.mode : chore.mode;
        selectedKidIds = initialKids;
        choreMode = initialKids.length >= 2 ? initialMode : 'each';
        name = chore.name;
        icon = chore.icon;
        reward = formatCentsToDollarInput(chore.rewardCents);
        repeat = chore.repeat;
        selectedDays = [...chore.days];
        startsOn = chore.startsOn ?? '';
        endsOn = chore.endsOn ?? '';
        onceOn = chore.onceOn ?? today;
        penalty =
          chore.penaltyCents !== undefined ? formatCentsToDollarInput(chore.penaltyCents) : '';
        break;
      }
      case 'fromRequest': {
        if (!prefillRequest) {
          break;
        }
        selectedKidIds = [prefillRequest.kidId];
        choreMode = 'each';
        name = prefillRequest.name;
        icon = prefillRequest.icon;
        reward = formatCentsToDollarInput(prefillRequest.amountCents);
        repeat = 'daily';
        selectedDays = [];
        startsOn = '';
        endsOn = '';
        onceOn = today;
        penalty = '';
        break;
      }
      case 'fromHabit': {
        if (!prefillHabit) {
          break;
        }
        const preselectedKid =
          prefillHabit.kidId && kids.some((k) => k.id === prefillHabit.kidId)
            ? [prefillHabit.kidId]
            : defaultKidId && kids.some((k) => k.id === defaultKidId)
              ? [defaultKidId]
              : kids.length === 1
                ? [kids[0].id]
                : [];
        selectedKidIds = preselectedKid;
        choreMode = 'each';
        name = prefillHabit.name;
        icon = prefillHabit.icon;
        reward = '0.50';
        repeat = 'daily';
        selectedDays = [];
        startsOn = '';
        endsOn = '';
        onceOn = today;
        penalty = '';
        break;
      }
      case 'create': {
        const preselectedKid =
          defaultKidId && kids.some((k) => k.id === defaultKidId)
            ? [defaultKidId]
            : kids.length === 1
              ? [kids[0].id]
              : [];
        selectedKidIds = preselectedKid;
        choreMode = 'each';
        name = '';
        icon = DEFAULT_CHORE_ICON;
        reward = '0.50';
        repeat = 'daily';
        selectedDays = [];
        startsOn = '';
        endsOn = '';
        onceOn = today;
        penalty = '';
        break;
      }
      default:
        assertNever(mode);
    }
  });

  function toggleKid(kidId: string): void {
    const next = selectedKidIds.includes(kidId)
      ? selectedKidIds.filter((id) => id !== kidId)
      : [...selectedKidIds, kidId];
    selectedKidIds = next;
    if (next.length < 2) {
      choreMode = 'each';
    }
  }

  function toggleWeekday(day: ClientWeekday): void {
    selectedDays = selectedDays.includes(day)
      ? selectedDays.filter((item) => item !== day)
      : [...selectedDays, day].sort((a, b) => a - b);
  }

  function selectRepeat(nextRepeat: ClientChoreRepeat): void {
    repeat = nextRepeat;
    if (nextRepeat === 'once' && onceOn.trim().length === 0) {
      onceOn = today;
    }
  }
</script>

<BottomSheet
  bind:open
  title={sheetTitle}
  description={sheetDescription}
  maxWidth="lg"
  closeLabel="Close chore editor"
  {onClose}
>
  {#snippet headerPrefix()}
    <span
      class="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-accent-strong"
    >
      <ChoreIcon {icon} options={CURATED_ICONS} size="md" />
    </span>
  {/snippet}

  {#if errorMessage}
    <div
      role="alert"
      class="mb-4 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm font-medium text-status-danger"
    >
      {errorMessage}
    </div>
  {/if}

  {#if mode === 'fromRequest' && prefillRequest}
    <div
      class="mb-4 rounded-xl border border-accent/25 bg-accent-soft/60 px-3.5 py-2.5 text-sm text-ink"
    >
      Prefilled from <span class="font-semibold">{prefillRequest.kidName}</span>'s request ({formatUsdCents(
        prefillRequest.amountCents
      )}). Adjust any fields below and save.
    </div>
  {:else if mode === 'fromHabit' && prefillHabit}
    <div
      class="mb-4 rounded-xl border border-accent/25 bg-accent-soft/60 px-3.5 py-2.5 text-sm text-ink"
    >
      Prefilled from daily habit <span class="font-semibold">{prefillHabit.name}</span
      >{#if prefillHabit.kidName}
        for <span class="font-semibold">{prefillHabit.kidName}</span>
      {/if}. Set a reward and schedule below.
    </div>
  {/if}

  <form
    id="chore-editor-form"
    method="POST"
    action={formAction}
    use:enhance={({ formData, cancel }) => {
      if (mode === 'fromRequest' && prefillRequest && onQueueFromRequest) {
        const parsed = parseChoreCreateFormData(formData);
        if (!parsed.ok) {
          cancel();
          errorMessage = parsed.error;
          return;
        }
        const validated = validateChoreCreateInput(parsed.input);
        if (!validated.ok) {
          cancel();
          errorMessage = validated.error;
          return;
        }
        cancel();
        errorMessage = null;
        const requestId = prefillRequest.id;
        open = false;
        onQueueFromRequest({ requestId, chore: validated.input });
        return;
      }

      submitting = true;
      errorMessage = null;
      const submittedAction: ChoreEditorSavedAction =
        mode === 'edit'
          ? 'updateChore'
          : mode === 'fromRequest'
            ? 'convertRequestToChore'
            : 'createChore';

      return async ({ result, update }) => {
        submitting = false;
        if (result.type === 'failure') {
          const data = result.data as { error?: string } | undefined;
          errorMessage = data?.error ?? 'Please check the chore details and try again.';
          return;
        }
        if (result.type === 'success') {
          const data = result.data as { message?: string } | undefined;
          await update();
          open = false;
          if (data?.message) {
            onSaved?.(data.message, submittedAction);
          }
          return;
        }
        await update();
      };
    }}
    class="space-y-5"
  >
    {#if mode === 'edit' && chore}
      <input type="hidden" name="choreId" value={chore.id} />
    {/if}
    {#if mode === 'fromRequest' && prefillRequest}
      <input type="hidden" name="requestId" value={prefillRequest.id} />
    {/if}

    <fieldset class="space-y-2">
      <legend class="text-sm font-semibold text-ink">Kids</legend>
      {#if kids.length === 0}
        <p class="rounded-xl border border-border bg-canvas px-3.5 py-3 text-sm text-ink-secondary">
          Add at least one kid on the Family tab before creating chores.
        </p>
      {:else}
        <div class="flex flex-wrap gap-2">
          {#each kids as kid (kid.id)}
            {@const checked = selectedKidIds.includes(kid.id)}
            <label
              class={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-sm font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                checked
                  ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                  : 'border-border bg-canvas text-ink hover:bg-surface-subtle'
              }`}
            >
              <input
                type="checkbox"
                name="kidIds"
                value={kid.id}
                {checked}
                onchange={() => toggleKid(kid.id)}
                class="h-4 w-4 accent-accent"
              />
              <MemberAvatar avatar={kid.avatar} color={kid.color} size="sm" />
              <span class="max-w-[140px] truncate">{kid.name}</span>
            </label>
          {/each}
        </div>
      {/if}
    </fieldset>

    {#if showModePicker}
      <fieldset class="space-y-2">
        <legend class="text-sm font-semibold text-ink">Mode</legend>
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label
            class={`flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
              choreMode === 'each'
                ? 'border-accent bg-accent-soft text-ink ring-1 ring-accent'
                : 'border-border bg-canvas text-ink hover:bg-surface-subtle'
            }`}
          >
            <input
              type="radio"
              name="mode"
              value="each"
              checked={choreMode === 'each'}
              onchange={() => {
                choreMode = 'each';
              }}
              class="mt-1 h-4 w-4 shrink-0 accent-accent"
            />
            <span class="min-w-0">
              <span class="block text-sm font-semibold text-ink">Each does their own</span>
              <span class="mt-0.5 block text-xs text-ink-secondary">
                Every assigned kid can complete it and earn the reward.
              </span>
            </span>
          </label>

          <label
            class={`flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
              choreMode === 'race'
                ? 'border-accent bg-accent-soft text-ink ring-1 ring-accent'
                : 'border-border bg-canvas text-ink hover:bg-surface-subtle'
            }`}
          >
            <input
              type="radio"
              name="mode"
              value="race"
              checked={choreMode === 'race'}
              onchange={() => {
                choreMode = 'race';
              }}
              class="mt-1 h-4 w-4 shrink-0 accent-accent"
            />
            <span class="min-w-0">
              <span class="block text-sm font-semibold text-ink">First to finish</span>
              <span class="mt-0.5 block text-xs text-ink-secondary">
                Whoever checks it off first claims it for the day.
              </span>
            </span>
          </label>
        </div>
      </fieldset>
    {:else}
      <input type="hidden" name="mode" value="each" />
    {/if}

    {#if mode === 'edit' && chore && assignmentDiffersFromToday}
      <p
        class="rounded-xl border border-status-warning/30 bg-status-warning-soft px-3.5 py-2.5 text-xs font-medium text-status-warning"
      >
        Changes to assigned kids or mode take effect starting tomorrow. Today's assignment stays as
        is.
      </p>
    {:else if mode === 'edit' && chore?.pendingAssignment}
      <p
        class="rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5 text-xs text-ink-secondary"
      >
        Scheduled change starts {formatLocalDayShort(chore.pendingAssignment.effectiveFrom)}.
      </p>
    {/if}

    <div class="space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <label for="chore-editor-name" class="text-sm font-semibold text-ink">Name</label>
        <span class="text-xs text-ink-muted tabular-nums">
          {name.trim().length}/{CHORE_NAME_MAX_LENGTH}
        </span>
      </div>
      <input
        id="chore-editor-name"
        name="name"
        type="text"
        required
        maxlength={CHORE_NAME_MAX_LENGTH}
        bind:value={name}
        placeholder="Brush teeth"
        class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-base text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
      />
    </div>

    <IconPicker
      bind:value={icon}
      options={CURATED_ICONS}
      name="icon"
      label="Icon"
      idPrefix="chore-editor-icon"
    />

    <div class="space-y-2">
      <label for="chore-editor-reward" class="block text-sm font-semibold text-ink">Reward</label>

      <div class="grid grid-cols-4 gap-2" role="group" aria-label="Reward presets">
        {#each CHORE_REWARD_PRESETS_CENTS as presetCents (presetCents)}
          {@const selected = activeRewardPresetCents === presetCents}
          <button
            type="button"
            aria-pressed={selected}
            onclick={() => {
              reward = formatCentsToDollarInput(presetCents);
            }}
            class={`inline-flex min-h-[44px] items-center justify-center rounded-xl border px-2 py-2 text-sm font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              selected
                ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                : 'border-border bg-canvas text-ink hover:bg-surface-subtle'
            }`}
          >
            {formatUsdCents(presetCents)}
          </button>
        {/each}
      </div>

      <div class="relative">
        <span
          aria-hidden="true"
          class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-base font-semibold text-ink-muted"
        >
          $
        </span>
        <input
          id="chore-editor-reward"
          name="reward"
          type="text"
          inputmode="decimal"
          required
          bind:value={reward}
          placeholder="0.50"
          aria-describedby="chore-editor-reward-hint"
          class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas py-2 pr-3.5 pl-8 text-base text-ink tabular-nums placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
        />
      </div>
      <p id="chore-editor-reward-hint" class="text-xs text-ink-muted">
        Custom amount from $0.01 to $100.00.
      </p>
    </div>

    <fieldset class="space-y-2.5">
      <legend class="text-sm font-semibold text-ink">Repeat</legend>
      <div class="flex flex-wrap gap-2">
        {#each REPEAT_OPTIONS as option (option.value)}
          {@const checked = repeat === option.value}
          <label
            class={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
              checked
                ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                : 'border-border bg-canvas text-ink hover:bg-surface-subtle'
            }`}
          >
            <input
              type="radio"
              name="repeat"
              value={option.value}
              {checked}
              onchange={() => selectRepeat(option.value)}
              class="h-4 w-4 accent-accent"
            />
            <span>{option.label}</span>
          </label>
        {/each}
      </div>

      {#if repeat === 'custom'}
        <div class="space-y-1.5 pt-1">
          <p class="text-xs font-semibold text-ink-secondary">Pick at least one day</p>
          <div class="flex flex-wrap gap-1.5" role="group" aria-label="Custom repeat days">
            {#each WEEKDAY_OPTIONS as option (option.day)}
              {@const checked = selectedDays.includes(option.day)}
              <label
                class={`inline-flex min-h-[44px] min-w-[44px] flex-1 basis-[44px] cursor-pointer items-center justify-center rounded-xl border px-2 py-2 text-xs font-bold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                  checked
                    ? 'border-accent bg-accent text-on-accent'
                    : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle hover:text-ink'
                }`}
              >
                <input
                  type="checkbox"
                  name="days"
                  value={String(option.day)}
                  {checked}
                  aria-label={option.full}
                  onchange={() => toggleWeekday(option.day)}
                  class="sr-only"
                />
                <span aria-hidden="true">{option.short}</span>
              </label>
            {/each}
          </div>
        </div>
      {/if}
    </fieldset>

    {#if repeat === 'once'}
      <div
        class="grid grid-cols-1 gap-4 rounded-xl border border-border bg-canvas/70 p-3.5 sm:grid-cols-2"
      >
        <div class="space-y-1.5">
          <label for="chore-editor-once-on" class="block text-sm font-semibold text-ink">
            On this date
          </label>
          <input
            id="chore-editor-once-on"
            name="onceOn"
            type="date"
            required
            bind:value={onceOn}
            class="min-h-[44px] w-full rounded-xl border border-border-strong bg-surface px-3 py-2 text-base text-ink focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />
        </div>

        <div class="space-y-1.5">
          <label for="chore-editor-penalty" class="block text-sm font-semibold text-ink">
            Penalty if missed <span class="font-normal text-ink-muted">(optional)</span>
          </label>
          <div class="relative">
            <span
              aria-hidden="true"
              class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-base font-semibold text-ink-muted"
            >
              $
            </span>
            <input
              id="chore-editor-penalty"
              name="penalty"
              type="text"
              inputmode="decimal"
              bind:value={penalty}
              placeholder="0.00"
              class="min-h-[44px] w-full rounded-xl border border-border-strong bg-surface py-2 pr-3 pl-8 text-base text-ink tabular-nums placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
            />
          </div>
        </div>
      </div>
    {:else}
      <div
        class="grid grid-cols-1 gap-4 rounded-xl border border-border bg-canvas/70 p-3.5 sm:grid-cols-2"
      >
        <div class="space-y-1.5">
          <label for="chore-editor-starts-on" class="block text-sm font-semibold text-ink">
            Starts on <span class="font-normal text-ink-muted">(optional)</span>
          </label>
          <input
            id="chore-editor-starts-on"
            name="startsOn"
            type="date"
            bind:value={startsOn}
            class="min-h-[44px] w-full rounded-xl border border-border-strong bg-surface px-3 py-2 text-base text-ink focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />
        </div>

        <div class="space-y-1.5">
          <label for="chore-editor-ends-on" class="block text-sm font-semibold text-ink">
            Ends on <span class="font-normal text-ink-muted">(optional)</span>
          </label>
          <input
            id="chore-editor-ends-on"
            name="endsOn"
            type="date"
            bind:value={endsOn}
            class="min-h-[44px] w-full rounded-xl border border-border-strong bg-surface px-3 py-2 text-base text-ink focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />
        </div>
      </div>
    {/if}
  </form>

  {#if mode === 'edit' && chore}
    <div
      class="mt-6 flex flex-col gap-3 rounded-xl border border-status-danger/25 bg-status-danger-soft/40 p-3.5 sm:flex-row sm:items-center sm:justify-between"
    >
      <div class="min-w-0">
        <p class="text-sm font-semibold text-ink">Archive this chore</p>
        <p class="mt-0.5 text-xs text-ink-secondary">
          Hides it from future days while keeping past completion history.
        </p>
      </div>

      <form
        method="POST"
        action="?/archiveChore"
        use:enhance={() => {
          archiving = true;
          errorMessage = null;
          return async ({ result, update }) => {
            archiving = false;
            if (result.type === 'failure') {
              const data = result.data as { error?: string } | undefined;
              errorMessage = data?.error ?? 'Could not archive chore. Please try again.';
              return;
            }
            if (result.type === 'success') {
              const data = result.data as { message?: string } | undefined;
              await update();
              open = false;
              if (data?.message) {
                onSaved?.(data.message, 'archiveChore');
              }
              return;
            }
            await update();
          };
        }}
        class="shrink-0"
      >
        <input type="hidden" name="choreId" value={chore.id} />
        <button
          type="submit"
          disabled={archiving || submitting}
          class="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-status-danger/40 bg-status-danger-soft px-3.5 py-2 text-sm font-semibold text-status-danger transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60 sm:w-auto"
        >
          {archiving ? 'Archiving…' : 'Archive chore'}
        </button>
      </form>
    </div>
  {/if}

  {#snippet footer()}
    <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <button
        type="button"
        disabled={submitting || archiving}
        onclick={() => {
          open = false;
        }}
        class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
      >
        Cancel
      </button>
      <button
        type="submit"
        form="chore-editor-form"
        disabled={submitting || archiving || kids.length === 0}
        class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-5 py-2 text-sm font-semibold text-on-accent transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
      >
        {submitLabel}
      </button>
    </div>
  {/snippet}
</BottomSheet>
