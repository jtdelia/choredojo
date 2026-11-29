import type { FamilyService, FamilyStatus, SessionContext } from '$lib/server/family-service';

// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
  namespace App {
    // interface Error {}
    interface Locals {
      familyService?: FamilyService;
      session?: SessionContext | null;
      rawSessionToken?: string | null;
      familyStatus?: FamilyStatus | null;
    }
    // interface PageData {}
    // interface PageState {}
    // interface Platform {}
  }
}

export {};
