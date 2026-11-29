<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { enhance } from '$app/forms';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { Pathname } from '$app/types';
  import { Button, Separator } from 'bits-ui';
  import {
    ACCENT_COLOR_IDS,
    DEFAULT_ACCENT_COLOR,
    defaultAvatarFromName,
    type AccentColorId
  } from '$lib/appearance';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import AccentColorPicker from '$lib/components/setup/AccentColorPicker.svelte';
  import AvatarPicker from '$lib/components/setup/AvatarPicker.svelte';
  import { logoutRequest } from '$lib/profile-actions';
  import type { PageData } from './$types';
  import {
    MAX_FAMILY_NAME_LENGTH,
    MAX_MEMBER_NAME_LENGTH,
    PIN_MAX_LENGTH,
    PIN_MIN_LENGTH,
    validateKidDraft,
    validateStep1,
    validateStep2,
    type SetupStep
  } from './setup-form';

  interface KidEntry {
    localId: number;
    name: string;
    age: string;
    color: AccentColorId;
    avatar: string;
    pin: string;
  }

  interface SetupActionFailure {
    error?: string;
    step?: SetupStep;
    fieldErrors?: Record<string, string>;
    setupAlreadyCompleted?: boolean;
  }

  type StarterChoreRepeat = PageData['starterChores'][number]['repeat'];

  const STEPS: readonly { id: SetupStep; shortLabel: string; title: string }[] = [
    { id: 1, shortLabel: 'Family', title: 'Name your family' },
    { id: 2, shortLabel: 'Parent', title: 'Set up your profile' },
    { id: 3, shortLabel: 'Kids', title: 'Add kids' },
    { id: 4, shortLabel: 'Starters', title: 'Starter chores & habits' }
  ];

  let { data }: { data: PageData } = $props();

  let step = $state<SetupStep>(1);
  let stepError = $state<string | null>(null);
  let fieldErrors = $state<Record<string, string>>({});
  let submitting = $state(false);
  let signingOut = $state(false);

  // Step 1 state
  let familyName = $state('');
  let timezone = $state(untrack(() => data.defaultTimezone));
  let timezoneTouched = $state(false);
  let timezoneQuery = $state('');
  let detectedBrowserTimezone = $state<string | null>(null);

  // Step 2 state
  let parentName = $state(untrack(() => data.suggestedParentName));
  let parentColor = $state<AccentColorId>(DEFAULT_ACCENT_COLOR);
  let parentAvatar = $state('');
  let parentPin = $state('');
  let parentPinConfirm = $state('');
  let showParentPin = $state(false);

  // Step 3 state
  let nextKidLocalId = $state(1);
  let kids = $state<KidEntry[]>([]);
  let kidEditorOpen = $state(false);
  let editingKidLocalId = $state<number | null>(null);
  let kidDraftName = $state('');
  let kidDraftAge = $state('');
  let kidDraftColor = $state<AccentColorId>('ocean');
  let kidDraftAvatar = $state('');
  let kidDraftPin = $state('');
  let showKidPin = $state(false);
  let kidFieldErrors = $state<Record<string, string>>({});

  // Step 4 state
  let selectedChoreIds = $state<string[]>([]);
  let selectedHabitIds = $state<string[]>(untrack(() => data.starterHabits.map((h) => h.id)));

  const validTimeZoneSet = $derived(new Set(data.timeZones));

  const filteredTimeZones = $derived.by(() => {
    const query = timezoneQuery.trim().toLowerCase();
    if (!query) {
      return data.timeZones;
    }
    const matches = data.timeZones.filter((tz) => tz.toLowerCase().includes(query));
    if (timezone && !matches.includes(timezone)) {
      return [timezone, ...matches];
    }
    return matches;
  });

  const parentPreviewAvatar = $derived(
    parentAvatar.trim().length > 0 ? parentAvatar : defaultAvatarFromName(parentName || 'P')
  );

  const kidDraftPreviewAvatar = $derived(
    kidDraftAvatar.trim().length > 0 ? kidDraftAvatar : defaultAvatarFromName(kidDraftName || 'K')
  );

  const kidsJson = $derived(
    JSON.stringify(
      kids.map((kid) => ({
        name: kid.name,
        age: kid.age,
        color: kid.color,
        avatar: kid.avatar,
        pin: kid.pin
      }))
    )
  );

  const allChoresSelected = $derived(
    data.starterChores.length > 0 && selectedChoreIds.length === data.starterChores.length
  );

  const allHabitsSelected = $derived(
    data.starterHabits.length > 0 && selectedHabitIds.length === data.starterHabits.length
  );

  function assertNever(value: never): never {
    throw new Error(`Unexpected variant: ${String(value)}`);
  }

  function formatRepeatLabel(repeat: StarterChoreRepeat): string {
    switch (repeat) {
      case 'daily':
        return 'Every day';
      case 'weekdays':
        return 'Weekdays';
      case 'weekends':
        return 'Weekends';
      case 'custom':
        return 'Custom days';
      default:
        return assertNever(repeat);
    }
  }

  function pickNextAccentColor(): AccentColorId {
    const used = new Set<AccentColorId>([parentColor, ...kids.map((kid) => kid.color)]);
    for (const color of ACCENT_COLOR_IDS) {
      if (!used.has(color)) {
        return color;
      }
    }
    return ACCENT_COLOR_IDS[(kids.length + 1) % ACCENT_COLOR_IDS.length];
  }

  function clearStepErrors(): void {
    stepError = null;
    fieldErrors = {};
  }

  function openNewKidEditor(): void {
    clearStepErrors();
    editingKidLocalId = null;
    kidDraftName = '';
    kidDraftAge = '';
    kidDraftColor = pickNextAccentColor();
    kidDraftAvatar = '';
    kidDraftPin = '';
    showKidPin = false;
    kidFieldErrors = {};
    kidEditorOpen = true;
  }

  function openEditKidEditor(kid: KidEntry): void {
    clearStepErrors();
    editingKidLocalId = kid.localId;
    kidDraftName = kid.name;
    kidDraftAge = kid.age;
    kidDraftColor = kid.color;
    kidDraftAvatar = kid.avatar;
    kidDraftPin = kid.pin;
    showKidPin = false;
    kidFieldErrors = {};
    kidEditorOpen = true;
  }

  function cancelKidEditor(): void {
    kidEditorOpen = false;
    editingKidLocalId = null;
    kidFieldErrors = {};
  }

  function saveKidDraft(): void {
    const result = validateKidDraft({
      name: kidDraftName,
      age: kidDraftAge,
      color: kidDraftColor,
      avatar: kidDraftAvatar,
      pin: kidDraftPin
    });

    if (!result.ok) {
      kidFieldErrors = result.fieldErrors;
      return;
    }

    const entry: KidEntry = {
      localId: editingKidLocalId ?? nextKidLocalId,
      name: result.kid.name,
      age: result.kid.age !== undefined ? String(result.kid.age) : '',
      color: result.kid.color,
      avatar: result.kid.avatar ?? '',
      pin: result.kid.pin
    };

    if (editingKidLocalId !== null) {
      kids = kids.map((existing) => (existing.localId === editingKidLocalId ? entry : existing));
    } else {
      nextKidLocalId += 1;
      kids = [...kids, entry];
    }

    kidEditorOpen = false;
    editingKidLocalId = null;
    kidFieldErrors = {};
    clearStepErrors();
  }

  function removeKid(localId: number): void {
    kids = kids.filter((kid) => kid.localId !== localId);
    if (editingKidLocalId === localId) {
      cancelKidEditor();
    }
  }

  function toggleAllChores(): void {
    if (allChoresSelected) {
      selectedChoreIds = [];
    } else {
      selectedChoreIds = data.starterChores.map((chore) => chore.id);
    }
  }

  function toggleAllHabits(): void {
    if (allHabitsSelected) {
      selectedHabitIds = [];
    } else {
      selectedHabitIds = data.starterHabits.map((habit) => habit.id);
    }
  }

  function handleNextStep(): void {
    clearStepErrors();

    switch (step) {
      case 1: {
        const res = validateStep1({ familyName, timezone }, validTimeZoneSet);
        if (!res.ok) {
          stepError = res.error;
          fieldErrors = res.fieldErrors;
          return;
        }
        step = 2;
        return;
      }
      case 2: {
        const res = validateStep2({
          name: parentName,
          color: parentColor,
          avatar: parentAvatar,
          pin: parentPin,
          pinConfirm: parentPinConfirm
        });
        if (!res.ok) {
          stepError = res.error;
          fieldErrors = res.fieldErrors;
          return;
        }
        step = 3;
        return;
      }
      case 3: {
        if (kidEditorOpen) {
          stepError = 'Save or cancel the kid form before continuing.';
          return;
        }
        step = 4;
        return;
      }
      case 4:
        return;
      default:
        assertNever(step);
    }
  }

  function handlePreviousStep(): void {
    clearStepErrors();
    switch (step) {
      case 1:
        return;
      case 2:
        step = 1;
        return;
      case 3:
        step = 2;
        return;
      case 4:
        step = 3;
        return;
      default:
        assertNever(step);
    }
  }

  async function handleSignOut(): Promise<void> {
    if (signingOut) {
      return;
    }
    signingOut = true;
    const result = await logoutRequest();
    signingOut = false;
    await goto(resolve(result.redirectTo as Pathname), { invalidateAll: true });
  }

  onMount(() => {
    try {
      const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (browserZone && data.timeZones.includes(browserZone)) {
        detectedBrowserTimezone = browserZone;
        if (!timezoneTouched) {
          timezone = browserZone;
        }
      }
    } catch {
      // Keep server-provided default time zone if Intl detection is unavailable.
    }
  });
</script>

<svelte:head>
  <title>Family setup · ChoreDojo</title>
</svelte:head>

<div class="min-h-dvh bg-canvas text-ink">
  <main class="mx-auto flex w-full max-w-[480px] flex-col px-4 py-6 sm:py-10">
    <header class="flex items-center justify-between gap-3">
      <div class="min-w-0">
        <p
          class="inline-flex items-center rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold tracking-wide text-accent-strong"
        >
          ChoreDojo setup
        </p>
        <h1 class="mt-2 text-2xl font-bold tracking-tight text-ink">
          {STEPS[step - 1].title}
        </h1>
      </div>

      <button
        type="button"
        disabled={signingOut || submitting}
        onclick={handleSignOut}
        class="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-border-strong bg-surface px-3 py-2 text-xs font-semibold text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
      >
        {signingOut ? 'Signing out…' : 'Sign out'}
      </button>
    </header>

    <nav aria-label="Setup progress" class="mt-4">
      <div class="flex items-center justify-between text-xs font-semibold text-ink-secondary">
        <span>Step {step} of 4</span>
        <span>{STEPS[step - 1].shortLabel}</span>
      </div>
      <ol class="mt-2 grid grid-cols-4 gap-1.5" aria-label="Setup steps">
        {#each STEPS as item (item.id)}
          {@const current = item.id === step}
          {@const complete = item.id < step}
          <li aria-current={current ? 'step' : undefined} class="space-y-1">
            <div
              class={`h-1.5 w-full rounded-full transition-colors ${
                current || complete ? 'bg-accent' : 'bg-border'
              }`}
            ></div>
            <span
              class={`block truncate text-[11px] font-medium ${
                current ? 'text-ink' : 'text-ink-muted'
              }`}
            >
              {item.shortLabel}
            </span>
          </li>
        {/each}
      </ol>
    </nav>

    <section class="mt-5 rounded-2xl border border-border bg-surface p-5 shadow-sm">
      {#if stepError}
        <div
          role="alert"
          class="mb-4 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm font-medium text-status-danger"
        >
          {stepError}
        </div>
      {/if}

      <form
        method="POST"
        use:enhance={({ cancel }) => {
          if (step < 4) {
            cancel();
            handleNextStep();
            return;
          }

          clearStepErrors();
          submitting = true;

          return async ({ result, update }) => {
            submitting = false;

            if (result.type === 'failure') {
              const payload = result.data as SetupActionFailure | undefined;
              if (payload?.setupAlreadyCompleted) {
                await goto(resolve('/manage/approve' as Pathname), { invalidateAll: true });
                return;
              }
              if (payload?.step) {
                step = payload.step;
              }
              stepError = payload?.error ?? 'Unable to finish setup. Please review your details.';
              fieldErrors = payload?.fieldErrors ?? {};
              return;
            }

            await update({ reset: false });
          };
        }}
      >
        <!-- Persistent wizard state submitted on Step 4 -->
        <input type="hidden" name="familyName" value={familyName} />
        <input type="hidden" name="timezone" value={timezone} />
        <input type="hidden" name="parentName" value={parentName} />
        <input type="hidden" name="parentColor" value={parentColor} />
        <input type="hidden" name="parentAvatar" value={parentAvatar} />
        <input type="hidden" name="parentPin" value={parentPin} />
        <input type="hidden" name="parentPinConfirm" value={parentPinConfirm} />
        <input type="hidden" name="kidsJson" value={kidsJson} />

        {#if step === 1}
          <div class="space-y-5">
            <p class="text-sm leading-relaxed text-ink-secondary">
              Chores, habits, streaks, and allowance paydays all roll over at midnight in your
              family&apos;s time zone.
            </p>

            <div class="space-y-1.5">
              <label for="setup-family-name" class="block text-sm font-medium text-ink">
                Family name
              </label>
              <input
                id="setup-family-name"
                type="text"
                required
                maxlength={MAX_FAMILY_NAME_LENGTH}
                autocomplete="organization"
                bind:value={familyName}
                placeholder="The Smiths"
                aria-invalid={fieldErrors.familyName ? 'true' : undefined}
                aria-describedby={fieldErrors.familyName ? 'setup-family-name-error' : undefined}
                class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-base text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
              />
              {#if fieldErrors.familyName}
                <p id="setup-family-name-error" class="text-xs font-medium text-status-danger">
                  {fieldErrors.familyName}
                </p>
              {/if}
            </div>

            <div class="space-y-2.5">
              <div class="space-y-1.5">
                <label for="setup-timezone-search" class="block text-sm font-medium text-ink">
                  Search time zones <span class="font-normal text-ink-muted">(optional)</span>
                </label>
                <input
                  id="setup-timezone-search"
                  type="search"
                  bind:value={timezoneQuery}
                  placeholder="Filter by city or region, e.g. Los_Angeles"
                  class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                />
              </div>

              <div class="space-y-1.5">
                <label for="setup-timezone" class="block text-sm font-medium text-ink">
                  Time zone
                </label>
                <select
                  id="setup-timezone"
                  required
                  value={timezone}
                  onchange={(event) => {
                    timezoneTouched = true;
                    timezone = event.currentTarget.value;
                  }}
                  aria-invalid={fieldErrors.timezone ? 'true' : undefined}
                  aria-describedby={fieldErrors.timezone
                    ? 'setup-timezone-error'
                    : 'setup-timezone-hint'}
                  class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                >
                  {#each filteredTimeZones as tz (tz)}
                    <option value={tz}>{tz}</option>
                  {/each}
                </select>

                {#if fieldErrors.timezone}
                  <p id="setup-timezone-error" class="text-xs font-medium text-status-danger">
                    {fieldErrors.timezone}
                  </p>
                {:else}
                  <p id="setup-timezone-hint" class="text-xs text-ink-muted">
                    {#if detectedBrowserTimezone && detectedBrowserTimezone === timezone}
                      Detected from your browser: {detectedBrowserTimezone}
                    {:else}
                      Showing {filteredTimeZones.length} of {data.timeZones.length} IANA time zones.
                    {/if}
                  </p>
                {/if}
              </div>
            </div>
          </div>
        {:else if step === 2}
          <div class="space-y-5">
            <div
              data-accent={parentColor}
              class="flex items-center gap-3 rounded-xl border border-border bg-canvas px-3.5 py-3"
            >
              <MemberAvatar avatar={parentPreviewAvatar} color={parentColor} size="lg" solid />
              <div class="min-w-0">
                <p class="truncate text-base font-bold text-ink">
                  {parentName.trim() || 'Parent'}
                </p>
                {#if data.parentEmail}
                  <p class="truncate text-xs text-ink-muted">{data.parentEmail}</p>
                {/if}
                <p class="mt-0.5 text-xs font-medium text-accent-strong">Parent profile</p>
              </div>
            </div>

            <div class="space-y-1.5">
              <label for="setup-parent-name" class="block text-sm font-medium text-ink">
                Your display name
              </label>
              <input
                id="setup-parent-name"
                type="text"
                required
                maxlength={MAX_MEMBER_NAME_LENGTH}
                autocomplete="name"
                bind:value={parentName}
                placeholder="Alex"
                aria-invalid={fieldErrors.parentName ? 'true' : undefined}
                aria-describedby={fieldErrors.parentName ? 'setup-parent-name-error' : undefined}
                class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-base text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
              />
              {#if fieldErrors.parentName}
                <p id="setup-parent-name-error" class="text-xs font-medium text-status-danger">
                  {fieldErrors.parentName}
                </p>
              {/if}
            </div>

            <AccentColorPicker
              bind:value={parentColor}
              colors={data.accentColors}
              label="Your accent color"
              idPrefix="parent"
            />
            {#if fieldErrors.parentColor}
              <p class="text-xs font-medium text-status-danger">{fieldErrors.parentColor}</p>
            {/if}

            <AvatarPicker
              bind:value={parentAvatar}
              name={parentName || 'P'}
              color={parentColor}
              presets={data.avatarPresets}
              label="Your avatar"
              idPrefix="parent"
            />
            {#if fieldErrors.parentAvatar}
              <p class="text-xs font-medium text-status-danger">{fieldErrors.parentAvatar}</p>
            {/if}

            <Separator.Root class="h-px w-full bg-border" />

            <div class="space-y-3">
              <div class="flex items-center justify-between gap-2">
                <p class="text-sm font-semibold text-ink">Parent PIN</p>
                <button
                  type="button"
                  onclick={() => {
                    showParentPin = !showParentPin;
                  }}
                  aria-pressed={showParentPin}
                  class="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-xs font-semibold text-accent-strong transition-colors hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {showParentPin ? 'Hide PIN' : 'Show PIN'}
                </button>
              </div>
              <p class="text-xs leading-relaxed text-ink-muted">
                Choose a {PIN_MIN_LENGTH}–{PIN_MAX_LENGTH} digit PIN to unlock parent controls on a family
                board.
              </p>

              <div class="space-y-1.5">
                <label for="setup-parent-pin" class="block text-sm font-medium text-ink">
                  PIN ({PIN_MIN_LENGTH}–{PIN_MAX_LENGTH} digits)
                </label>
                <input
                  id="setup-parent-pin"
                  type={showParentPin ? 'text' : 'password'}
                  inputmode="numeric"
                  autocomplete="new-password"
                  minlength={PIN_MIN_LENGTH}
                  maxlength={PIN_MAX_LENGTH}
                  pattern="[0-9]*"
                  required
                  bind:value={parentPin}
                  placeholder="••••"
                  aria-invalid={fieldErrors.parentPin ? 'true' : undefined}
                  aria-describedby={fieldErrors.parentPin ? 'setup-parent-pin-error' : undefined}
                  class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-base tracking-[0.25em] text-ink placeholder:tracking-widest placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                />
                {#if fieldErrors.parentPin}
                  <p id="setup-parent-pin-error" class="text-xs font-medium text-status-danger">
                    {fieldErrors.parentPin}
                  </p>
                {/if}
              </div>

              <div class="space-y-1.5">
                <label for="setup-parent-pin-confirm" class="block text-sm font-medium text-ink">
                  Confirm PIN
                </label>
                <input
                  id="setup-parent-pin-confirm"
                  type={showParentPin ? 'text' : 'password'}
                  inputmode="numeric"
                  autocomplete="new-password"
                  minlength={PIN_MIN_LENGTH}
                  maxlength={PIN_MAX_LENGTH}
                  pattern="[0-9]*"
                  required
                  bind:value={parentPinConfirm}
                  placeholder="••••"
                  aria-invalid={fieldErrors.parentPinConfirm ? 'true' : undefined}
                  aria-describedby={fieldErrors.parentPinConfirm
                    ? 'setup-parent-pin-confirm-error'
                    : undefined}
                  class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-base tracking-[0.25em] text-ink placeholder:tracking-widest placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                />
                {#if fieldErrors.parentPinConfirm}
                  <p
                    id="setup-parent-pin-confirm-error"
                    class="text-xs font-medium text-status-danger"
                  >
                    {fieldErrors.parentPinConfirm}
                  </p>
                {/if}
              </div>
            </div>
          </div>
        {:else if step === 3}
          <div class="space-y-4">
            <p class="text-sm leading-relaxed text-ink-secondary">
              Add your kids now, or continue with 0 kids and add them later in Family settings.
            </p>

            {#if kids.length > 0}
              <ul class="space-y-2" aria-label="Kids to add">
                {#each kids as kid (kid.localId)}
                  <li
                    class="flex items-center justify-between gap-2 rounded-xl border border-border bg-canvas px-3 py-2.5"
                  >
                    <div class="flex min-w-0 items-center gap-3">
                      <MemberAvatar
                        avatar={kid.avatar || defaultAvatarFromName(kid.name)}
                        color={kid.color}
                        size="sm"
                        solid
                      />
                      <div class="min-w-0">
                        <p class="truncate text-sm font-semibold text-ink">{kid.name}</p>
                        <p class="text-xs text-ink-muted">
                          {#if kid.age}
                            Age {kid.age} ·
                          {/if}
                          PIN set
                        </p>
                      </div>
                    </div>

                    <div class="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onclick={() => openEditKidEditor(kid)}
                        aria-label={`Edit ${kid.name}`}
                        class="inline-flex min-h-[44px] items-center justify-center rounded-xl px-3 text-xs font-semibold text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onclick={() => removeKid(kid.localId)}
                        aria-label={`Remove ${kid.name}`}
                        class="inline-flex min-h-[44px] items-center justify-center rounded-xl px-3 text-xs font-semibold text-status-danger transition-colors hover:bg-status-danger-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                {/each}
              </ul>
            {:else if !kidEditorOpen}
              <div
                class="rounded-xl border border-dashed border-border-strong bg-canvas px-4 py-5 text-center"
              >
                <p class="text-sm font-medium text-ink">No kids added yet</p>
                <p class="mt-1 text-xs text-ink-muted">
                  You can add kids right here or skip ahead and add them later on the Family page.
                </p>
              </div>
            {/if}

            {#if kidEditorOpen}
              <div class="space-y-4 rounded-xl border border-border-strong bg-canvas p-4">
                <div class="flex items-center justify-between gap-3">
                  <div class="flex min-w-0 items-center gap-3">
                    <MemberAvatar
                      avatar={kidDraftPreviewAvatar}
                      color={kidDraftColor}
                      size="md"
                      solid
                    />
                    <div class="min-w-0">
                      <h2 class="text-base font-bold text-ink">
                        {editingKidLocalId !== null ? 'Edit kid' : 'Add a kid'}
                      </h2>
                      <p class="truncate text-xs text-ink-muted">
                        {kidDraftName.trim() || 'Kid profile'}
                      </p>
                    </div>
                  </div>
                </div>

                <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div class="space-y-1.5 sm:col-span-2">
                    <label for="setup-kid-name" class="block text-sm font-medium text-ink">
                      Kid name
                    </label>
                    <input
                      id="setup-kid-name"
                      type="text"
                      maxlength={MAX_MEMBER_NAME_LENGTH}
                      bind:value={kidDraftName}
                      placeholder="Riley"
                      aria-invalid={kidFieldErrors.name ? 'true' : undefined}
                      aria-describedby={kidFieldErrors.name ? 'setup-kid-name-error' : undefined}
                      class="min-h-[44px] w-full rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-base text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                    />
                    {#if kidFieldErrors.name}
                      <p id="setup-kid-name-error" class="text-xs font-medium text-status-danger">
                        {kidFieldErrors.name}
                      </p>
                    {/if}
                  </div>

                  <div class="space-y-1.5">
                    <label for="setup-kid-age" class="block text-sm font-medium text-ink">
                      Age <span class="font-normal text-ink-muted">(opt.)</span>
                    </label>
                    <input
                      id="setup-kid-age"
                      type="number"
                      inputmode="numeric"
                      min={0}
                      max={120}
                      bind:value={kidDraftAge}
                      placeholder="8"
                      aria-invalid={kidFieldErrors.age ? 'true' : undefined}
                      aria-describedby={kidFieldErrors.age ? 'setup-kid-age-error' : undefined}
                      class="min-h-[44px] w-full rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-base text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                    />
                    {#if kidFieldErrors.age}
                      <p id="setup-kid-age-error" class="text-xs font-medium text-status-danger">
                        {kidFieldErrors.age}
                      </p>
                    {/if}
                  </div>
                </div>

                <AccentColorPicker
                  bind:value={kidDraftColor}
                  colors={data.accentColors}
                  label="Kid accent color"
                  idPrefix="kid"
                />

                <AvatarPicker
                  bind:value={kidDraftAvatar}
                  name={kidDraftName || 'K'}
                  color={kidDraftColor}
                  presets={data.avatarPresets}
                  label="Kid avatar"
                  idPrefix="kid"
                />

                <div class="space-y-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <label for="setup-kid-pin" class="block text-sm font-medium text-ink">
                      Kid PIN ({PIN_MIN_LENGTH}–{PIN_MAX_LENGTH} digits)
                    </label>
                    <button
                      type="button"
                      onclick={() => {
                        showKidPin = !showKidPin;
                      }}
                      aria-pressed={showKidPin}
                      class="inline-flex min-h-[44px] items-center rounded-lg px-2 text-xs font-semibold text-accent-strong transition-colors hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {showKidPin ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  <input
                    id="setup-kid-pin"
                    type={showKidPin ? 'text' : 'password'}
                    inputmode="numeric"
                    autocomplete="new-password"
                    minlength={PIN_MIN_LENGTH}
                    maxlength={PIN_MAX_LENGTH}
                    pattern="[0-9]*"
                    bind:value={kidDraftPin}
                    placeholder="••••"
                    aria-invalid={kidFieldErrors.pin ? 'true' : undefined}
                    aria-describedby={kidFieldErrors.pin ? 'setup-kid-pin-error' : undefined}
                    class="min-h-[44px] w-full rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-base tracking-[0.25em] text-ink placeholder:tracking-widest placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
                  />
                  {#if kidFieldErrors.pin}
                    <p id="setup-kid-pin-error" class="text-xs font-medium text-status-danger">
                      {kidFieldErrors.pin}
                    </p>
                  {/if}
                </div>

                <div class="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onclick={cancelKidEditor}
                    class="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onclick={saveKidDraft}
                    class="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {editingKidLocalId !== null ? 'Save changes' : 'Save kid'}
                  </button>
                </div>
              </div>
            {:else}
              <button
                type="button"
                onclick={openNewKidEditor}
                class="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-border-strong bg-surface-subtle px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                {kids.length === 0 ? '+ Add a kid' : '+ Add another kid'}
              </button>
            {/if}
          </div>
        {:else if step === 4}
          <div class="space-y-5">
            <p class="text-sm leading-relaxed text-ink-secondary">
              Pick any starter chores and daily habits to include right away. Everything here is
              optional and editable later.
            </p>

            <!-- Starter chores -->
            <fieldset class="space-y-2.5">
              <div class="flex items-center justify-between gap-2">
                <div>
                  <legend class="text-sm font-semibold text-ink">Starter chores</legend>
                  <p class="text-xs text-ink-muted">
                    {selectedChoreIds.length} of {data.starterChores.length} selected
                  </p>
                </div>
                <button
                  type="button"
                  onclick={toggleAllChores}
                  class="inline-flex min-h-[44px] items-center rounded-xl px-3 text-xs font-semibold text-accent-strong transition-colors hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {allChoresSelected ? 'Clear all' : 'Select all'}
                </button>
              </div>

              {#if kids.length === 0}
                <p class="text-xs text-ink-muted">
                  Selected chores will be ready for you to assign once you add kids.
                </p>
              {/if}

              <div class="space-y-2">
                {#each data.starterChores as chore (chore.id)}
                  {@const checked = selectedChoreIds.includes(chore.id)}
                  <label
                    class={`flex min-h-[52px] cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${
                      checked
                        ? 'border-accent bg-accent-soft/60'
                        : 'border-border bg-canvas hover:bg-surface-subtle'
                    }`}
                  >
                    <span class="flex min-w-0 items-center gap-3">
                      <input
                        type="checkbox"
                        name="starterChoreIds"
                        value={chore.id}
                        bind:group={selectedChoreIds}
                        class="h-5 w-5 shrink-0 rounded accent-accent"
                      />
                      <span aria-hidden="true" class="shrink-0 text-xl">{chore.icon}</span>
                      <span class="min-w-0">
                        <span class="block truncate text-sm font-medium text-ink">
                          {chore.name}
                        </span>
                        <span class="block text-xs text-ink-muted">
                          {formatRepeatLabel(chore.repeat)}
                        </span>
                      </span>
                    </span>

                    <span class="shrink-0 text-sm font-semibold text-ink">
                      {chore.rewardFormatted}
                    </span>
                  </label>
                {/each}
              </div>
            </fieldset>

            <Separator.Root class="h-px w-full bg-border" />

            <!-- Starter habits -->
            <fieldset class="space-y-2.5">
              <div class="flex items-center justify-between gap-2">
                <div>
                  <legend class="text-sm font-semibold text-ink">Starter habits</legend>
                  <p class="text-xs text-ink-muted">
                    {selectedHabitIds.length} of {data.starterHabits.length} selected · Daily checklist
                    items
                  </p>
                </div>
                <button
                  type="button"
                  onclick={toggleAllHabits}
                  class="inline-flex min-h-[44px] items-center rounded-xl px-3 text-xs font-semibold text-accent-strong transition-colors hover:bg-accent-soft/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {allHabitsSelected ? 'Clear all' : 'Select all'}
                </button>
              </div>

              <div class="space-y-2">
                {#each data.starterHabits as habit (habit.id)}
                  {@const checked = selectedHabitIds.includes(habit.id)}
                  <label
                    class={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${
                      checked
                        ? 'border-accent bg-accent-soft/60'
                        : 'border-border bg-canvas hover:bg-surface-subtle'
                    }`}
                  >
                    <input
                      type="checkbox"
                      name="starterHabitIds"
                      value={habit.id}
                      bind:group={selectedHabitIds}
                      class="h-5 w-5 shrink-0 rounded accent-accent"
                    />
                    <span aria-hidden="true" class="shrink-0 text-xl">{habit.icon}</span>
                    <span class="min-w-0 truncate text-sm font-medium text-ink">{habit.name}</span>
                  </label>
                {/each}
              </div>
            </fieldset>

            <div
              class="rounded-xl border border-border bg-canvas px-3.5 py-3 text-xs text-ink-secondary"
            >
              Ready to create <strong class="font-semibold text-ink">{familyName.trim()}</strong>
              ({timezone}) with <strong class="font-semibold text-ink">{parentName.trim()}</strong>
              and
              <strong class="font-semibold text-ink">
                {kids.length}
                {kids.length === 1 ? 'kid' : 'kids'}
              </strong>.
            </div>
          </div>
        {/if}

        <div class="mt-6 flex items-center gap-3">
          {#if step > 1}
            <Button.Root
              type="button"
              disabled={submitting}
              onclick={handlePreviousStep}
              class="inline-flex min-h-[48px] flex-1 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            >
              Back
            </Button.Root>
          {/if}

          {#if step < 4}
            <Button.Root
              type="button"
              onclick={handleNextStep}
              class="inline-flex min-h-[48px] flex-1 items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {step === 3 && kids.length === 0 ? 'Continue without kids' : 'Next'}
            </Button.Root>
          {:else}
            <Button.Root
              type="submit"
              disabled={submitting}
              class="inline-flex min-h-[48px] flex-1 items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? 'Creating family…' : 'Finish setup'}
            </Button.Root>
          {/if}
        </div>
      </form>
    </section>
  </main>
</div>
