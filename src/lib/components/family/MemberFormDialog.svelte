<script lang="ts">
  import { enhance } from '$app/forms';
  import { Button, Dialog } from 'bits-ui';
  import {
    ACCENT_PALETTE,
    DEFAULT_ACCENT_COLOR,
    defaultAvatarFromName,
    type AccentColorId
  } from '$lib/appearance';
  import MemberAvatar from '$lib/components/MemberAvatar.svelte';
  import { QUICK_AVATAR_EMOJIS, type FamilyMemberView } from './family-helpers';

  interface Props {
    open: boolean;
    mode: 'add' | 'edit';
    member: FamilyMemberView | null;
    onSaved?: (message: string) => void;
  }

  let { open = $bindable(false), mode, member, onSaved }: Props = $props();

  let name = $state('');
  let age = $state('');
  let color = $state<AccentColorId>(DEFAULT_ACCENT_COLOR);
  let avatar = $state('');
  let pin = $state('');
  let submitting = $state(false);
  let errorMessage = $state<string | null>(null);

  const isKid = $derived(mode === 'add' || member?.role === 'kid');
  const previewAvatar = $derived(
    avatar.trim().length > 0 ? avatar.trim() : defaultAvatarFromName(name || 'K')
  );

  $effect(() => {
    if (!open) {
      submitting = false;
      errorMessage = null;
      pin = '';
      return;
    }

    errorMessage = null;
    pin = '';

    if (mode === 'edit' && member) {
      name = member.name;
      age = member.age !== undefined ? String(member.age) : '';
      color = member.color;
      avatar = member.avatar;
    } else {
      name = '';
      age = '';
      color = 'ocean';
      avatar = '';
    }
  });

  function clearAvatarToInitial(): void {
    avatar = defaultAvatarFromName(name || 'K');
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px]" />
    <Dialog.Content
      data-accent={color}
      class="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[90dvh] w-full max-w-[520px] overflow-y-auto rounded-t-2xl border border-border bg-surface p-5 shadow-xl focus:outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-3">
          <MemberAvatar avatar={previewAvatar} {color} size="md" solid />
          <div>
            <Dialog.Title class="text-lg font-bold text-ink">
              {#if mode === 'add'}
                Add a kid
              {:else}
                Edit {member?.name ?? 'member'}
              {/if}
            </Dialog.Title>
            <Dialog.Description class="text-sm text-ink-secondary">
              {#if mode === 'add'}
                Create a kid profile with their own accent color, avatar, and 4–8 digit PIN.
              {:else}
                Update profile details or enter a new PIN to reset it and clear lockouts.
              {/if}
            </Dialog.Description>
          </div>
        </div>

        <Dialog.Close
          aria-label="Close member form"
          class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-sm font-semibold text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          ✕
        </Dialog.Close>
      </div>

      {#if errorMessage}
        <div
          role="alert"
          class="mt-4 rounded-xl border border-status-danger/30 bg-status-danger-soft px-3.5 py-3 text-sm font-medium text-status-danger"
        >
          {errorMessage}
        </div>
      {/if}

      <form
        method="POST"
        action={mode === 'add' ? '?/addKid' : '?/updateMember'}
        use:enhance={() => {
          submitting = true;
          errorMessage = null;
          return async ({ result, update }) => {
            submitting = false;
            if (result.type === 'failure') {
              const data = result.data as { error?: string } | undefined;
              errorMessage = data?.error ?? 'Please check the form fields and try again.';
              return;
            }
            if (result.type === 'success') {
              const data = result.data as { message?: string } | undefined;
              open = false;
              await update();
              if (data?.message) {
                onSaved?.(data.message);
              }
              return;
            }
            await update();
          };
        }}
        class="mt-5 space-y-4"
      >
        {#if mode === 'edit' && member}
          <input type="hidden" name="memberId" value={member.id} />
          <input type="hidden" name="role" value={member.role} />
        {/if}

        <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div class={isKid ? 'space-y-1.5 sm:col-span-2' : 'space-y-1.5 sm:col-span-3'}>
            <label for="member-form-name" class="block text-sm font-medium text-ink">Name</label>
            <input
              id="member-form-name"
              name="name"
              type="text"
              required
              maxlength={40}
              bind:value={name}
              placeholder={isKid ? 'Riley' : 'Alex'}
              class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
            />
          </div>

          {#if isKid}
            <div class="space-y-1.5">
              <label for="member-form-age" class="block text-sm font-medium text-ink">
                Age <span class="font-normal text-ink-muted">(optional)</span>
              </label>
              <input
                id="member-form-age"
                name="age"
                type="number"
                inputmode="numeric"
                min={0}
                max={120}
                step={1}
                bind:value={age}
                placeholder="8"
                class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
              />
            </div>
          {/if}
        </div>

        <fieldset class="space-y-2">
          <legend class="text-sm font-medium text-ink">Accent color</legend>
          <div class="grid grid-cols-4 gap-2">
            {#each ACCENT_PALETTE as entry (entry.id)}
              <label
                data-accent={entry.id}
                class={`flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                  color === entry.id
                    ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent'
                    : 'border-border bg-canvas text-ink-secondary hover:bg-surface-subtle'
                }`}
              >
                <input
                  type="radio"
                  name="color"
                  value={entry.id}
                  checked={color === entry.id}
                  onchange={() => {
                    color = entry.id;
                  }}
                  class="sr-only"
                />
                <span class="h-3.5 w-3.5 shrink-0 rounded-full bg-accent" aria-hidden="true"></span>
                <span class="truncate">{entry.label}</span>
              </label>
            {/each}
          </div>
        </fieldset>

        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <label for="member-form-avatar" class="block text-sm font-medium text-ink">
              Avatar <span class="font-normal text-ink-muted">(emoji or 1 letter)</span>
            </label>
            <button
              type="button"
              onclick={clearAvatarToInitial}
              class="min-h-[44px] rounded-lg px-2 text-xs font-semibold text-accent hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Use initial
            </button>
          </div>
          <input
            id="member-form-avatar"
            name="avatar"
            type="text"
            maxlength={8}
            bind:value={avatar}
            placeholder={defaultAvatarFromName(name || 'K')}
            class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />
          <div class="flex flex-wrap gap-1.5" role="group" aria-label="Quick avatar emojis">
            {#each QUICK_AVATAR_EMOJIS as emoji (emoji)}
              <button
                type="button"
                onclick={() => {
                  avatar = emoji;
                }}
                aria-label={`Choose ${emoji} avatar`}
                aria-pressed={avatar === emoji}
                class={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border text-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  avatar === emoji
                    ? 'border-accent bg-accent-soft'
                    : 'border-border bg-canvas hover:bg-surface-subtle'
                }`}
              >
                {emoji}
              </button>
            {/each}
          </div>
        </div>

        <div class="space-y-1.5">
          <label for="member-form-pin" class="block text-sm font-medium text-ink">
            {#if mode === 'add'}
              PIN <span class="font-normal text-ink-muted">(4–8 digits)</span>
            {:else}
              Reset PIN <span class="font-normal text-ink-muted">(optional, 4–8 digits)</span>
            {/if}
          </label>
          <input
            id="member-form-pin"
            name="pin"
            type="password"
            inputmode="numeric"
            autocomplete="new-password"
            minlength={mode === 'add' ? 4 : undefined}
            maxlength={8}
            pattern="[0-9]*"
            required={mode === 'add'}
            bind:value={pin}
            placeholder={mode === 'add' ? '4–8 digits' : 'Leave blank to keep current PIN'}
            class="min-h-[44px] w-full rounded-xl border border-border-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />
          {#if mode === 'edit'}
            <p class="text-xs text-ink-muted">
              Setting a new PIN immediately clears failed PIN attempts and unlocks this profile.
            </p>
          {/if}
        </div>

        <div class="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Dialog.Close
            type="button"
            class="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Cancel
          </Dialog.Close>

          <Button.Root
            type="submit"
            disabled={submitting}
            class="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-5 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
          >
            {#if submitting}
              Saving…
            {:else if mode === 'add'}
              Add kid
            {:else}
              Save changes
            {/if}
          </Button.Root>
        </div>
      </form>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
