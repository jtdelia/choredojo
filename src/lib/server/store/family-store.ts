import type { Firestore } from 'firebase-admin/firestore';
import { createAuthStore } from './auth-store';
import { createCashoutStore } from './cashout-store';
import { createCelebrationStore } from './celebration-store';
import { createChoreStore } from './chore-store';
import { createCompletionStore } from './completion-store';
import { createStoreContext } from './context';
import { createExportStore } from './export-store';
import { createFamilyCoreStore } from './family-core-store';
import { createGoalStore } from './goal-store';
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
  ArchiveGoalStoreInput,
  ApprovalCelebrationPayload,
  ApproveCashoutInput,
  ApproveCashoutResult,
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
  CreateGoalInput,
  CreateHabitInput,
  CreateMemberInput,
  CreateRequestInput,
  CreateSessionInput,
  DenyCashoutInput,
  DepositToGoalInput,
  DepositToGoalResult,
  DeviceLinkRecord,
  ExportedDocument,
  FamilyDataExport,
  FamilyRecord,
  FamilyStore,
  GetOrCreateParentInput,
  GoalRecord,
  HabitCheckRecord,
  HabitRecord,
  LedgerEntryRecord,
  ListCashoutsOptions,
  ListGoalsOptions,
  ListLedgerEntriesOptions,
  MemberAllowance,
  MemberRecord,
  MemberStreak,
  MoveGoalMoneyToGoalStoreInput,
  MoveGoalMoneyToGoalStoreResult,
  MoveGoalMoneyToVaultStoreInput,
  MoveGoalMoneyToVaultStoreResult,
  PayoutGoalStoreInput,
  PayoutGoalStoreResult,
  PayoutVaultInput,
  PayoutVaultResult,
  RateLimitConsumeResult,
  RedeemDeviceLinkInput,
  RedeemDeviceLinkResult,
  RejectRequestInput,
  ReleaseVaultToSpendableInput,
  ReleaseVaultToSpendableResult,
  RequestCashoutInput,
  RequestRecord,
  SendBackCompletionInput,
  SessionRecord,
  SetHabitCheckInput,
  SetHabitCheckResult,
  SetupKidInput,
  SetupParentInput,
  StoreErrorCode,
  SubmitCompletionInput,
  UndoCompletionInput,
  UpdateChorePatch,
  UpdateFamilySettingsPatch,
  UpdateGoalInput,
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
    ...createGoalStore(ctx),
    ...createLedgerStore(ctx),
    ...createCashoutStore(ctx),
    ...createMoneyAdminStore(ctx),
    ...createAuthStore(ctx),
    ...createExportStore(ctx)
  };
}
