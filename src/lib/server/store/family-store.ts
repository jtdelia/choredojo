import type { Firestore } from 'firebase-admin/firestore';
import { createAuthStore } from './auth-store';
import { createCelebrationStore } from './celebration-store';
import { createChoreStore } from './chore-store';
import { createCompletionStore } from './completion-store';
import { createStoreContext } from './context';
import { createExportStore } from './export-store';
import { createFamilyCoreStore } from './family-core-store';
import { createHabitStore } from './habit-store';
import { createLedgerStore } from './ledger-store';
import { createMemberStore } from './member-store';
import { createMoneyAdminStore } from './money-admin-store';
import { createRequestStore } from './request-store';
import type { FamilyStore } from './types';

export { COLLECTIONS, FAMILY_DOC_PATH, StoreError } from './types';
export type {
  ApplyManualAdjustmentInput,
  ApplyManualAdjustmentResult,
  ApprovalCelebrationPayload,
  ApproveCompletionInput,
  ApproveCompletionResult,
  ApproveDidRequestInput,
  ApproveDidRequestResult,
  CancelRequestInput,
  CashoutRecord,
  CelebrationKind,
  CelebrationRecord,
  ChoreRecord,
  CompletePinSwitchInput,
  CompletePinSwitchResult,
  CompletionRecord,
  ConsumeRateLimitInput,
  ConvertWantRequestToChoreInput,
  ConvertWantRequestToChoreResult,
  CreateChoreInput,
  CreateDeviceLinkInput,
  CreateFamilySetupInput,
  CreateFamilySetupResult,
  CreateHabitInput,
  CreateMemberInput,
  CreateRequestInput,
  CreateSessionInput,
  DeviceLinkRecord,
  ExportedDocument,
  FamilyDataExport,
  FamilyRecord,
  FamilyStore,
  GetOrCreateParentInput,
  GoalRecord,
  HabitRecord,
  LedgerEntryRecord,
  ListCashoutsOptions,
  ListGoalsOptions,
  ListLedgerEntriesOptions,
  MemberAllowance,
  MemberRecord,
  MemberStreak,
  PayoutVaultInput,
  PayoutVaultResult,
  RateLimitConsumeResult,
  RedeemDeviceLinkInput,
  RedeemDeviceLinkResult,
  RejectRequestInput,
  ReleaseVaultToSpendableInput,
  ReleaseVaultToSpendableResult,
  RequestRecord,
  SendBackCompletionInput,
  SessionRecord,
  SetupKidInput,
  SetupParentInput,
  StoreErrorCode,
  SubmitCompletionInput,
  UndoCompletionInput,
  UpdateChorePatch,
  UpdateFamilySettingsPatch,
  UpdateKidMoneyRulesInput,
  UpdateMemberPatch,
  UpdateSessionPatch
} from './types';

export function createFamilyStore(db?: Firestore): FamilyStore {
  const ctx = createStoreContext(db);

  return {
    ...createFamilyCoreStore(ctx),
    ...createMemberStore(ctx),
    ...createChoreStore(ctx),
    ...createHabitStore(ctx),
    ...createCompletionStore(ctx),
    ...createRequestStore(ctx),
    ...createCelebrationStore(ctx),
    ...createLedgerStore(ctx),
    ...createMoneyAdminStore(ctx),
    ...createAuthStore(ctx),
    ...createExportStore(ctx)
  };
}
