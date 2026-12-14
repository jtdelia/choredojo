import type { Pathname, PathnameWithSearchOrHash, ResolvedPathname } from '$app/types';
import type { SchedulerOidcVerifier } from '$lib/server/auth';
import type { FamilyService, FamilyStatus, SessionContext } from '$lib/server/family-service';

// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
  namespace App {
    // interface Error {}
    interface Locals {
      familyService?: FamilyService;
      schedulerOidcVerifier?: SchedulerOidcVerifier;
      session?: SessionContext | null;
      rawSessionToken?: string | null;
      familyStatus?: FamilyStatus | null;
    }
    // interface PageData {}
    // interface PageState {}
    // interface Platform {}
  }
}

// TypeScript stops distributing tuple-of-union (`[Pathname]`) over union-of-tuples
// (`ResolveArgs<Pathname>`) once an app exceeds 25 routes. This overload keeps
// `resolve(path as Pathname)` type-safe without weakening route checks.
declare module '$app/paths' {
  export function resolve(route: Pathname | PathnameWithSearchOrHash): ResolvedPathname;
}

export {};
