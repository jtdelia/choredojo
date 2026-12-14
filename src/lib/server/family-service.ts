import { randomUUID } from 'node:crypto';
import { formatPinLockoutMessage } from '$lib/pin-lockout';
import { createBadgesController } from './badges-service';
import {
  createBoardMethods,
  type BoardServiceMethods,
  type FamilyBoardChoreItemView,
  type FamilyBoardChoreStatus,
  type FamilyBoardHabitItemView,
  type FamilyBoardKidColumnView,
  type FamilyBoardTodayProgressView,
  type FamilyBoardView
} from './board-service';
import {
  createCashoutMethods,
  type ApproveCashoutServiceResult,
  type CashoutServiceMethods
} from './cashout-service';
import {
  createCoreLoopMethods,
  type ActiveKidAccessContext,
  type ApprovalCashoutItemView,
  type ApprovalCompletionItemView,
  type ApprovalRequestItemView,
  type ApprovalsQueueView,
  type ApprovalsQueueViewOptions,
  type ApproveAllCompletionsOptions,
  type ApproveAllCompletionsResult,
  type ApproveCompletionServiceResult,
  type ApproveCompletionTarget,
  type ApproveDidRequestServiceResult,
  type ChoreFormInput,
  type ChorePrefillRequestView,
  type CompletionVersionExpectation,
  type CoreLoopServiceMethods,
  type CreateKidRequestInput,
  type KidHomeBalanceTileView,
  type KidHomeBeltTileView,
  type KidHomeChoreItemView,
  type KidHomeChoreStatus,
  type KidHomeGoalTileView,
  type KidHomeHabitItemView,
  type KidHomeNearestGoalView,
  type KidHomeRequestItemView,
  type KidHomeTodayTileView,
  type KidHomeView,
  type KidSummary,
  type MarkCelebrationsSeenResult,
  type ParentAccessContext,
  type ParentChoreItemView,
  type ParentChorePendingChangeView,
  type ParentChoresView,
  type ParentChoresViewOptions,
  type PendingApprovalsCount,
  type UpdateChoreInput
} from './core-loop-service';
import {
  createGoalsMethods,
  type CreateKidGoalInput,
  type DepositToKidGoalInput,
  type DepositToKidGoalResult,
  type GoalsServiceMethods,
  type ListKidGoalsForParentOptions,
  type MoveGoalMoneyToGoalInput,
  type MoveGoalMoneyToGoalResult,
  type MoveGoalMoneyToVaultInput,
  type MoveGoalMoneyToVaultResult,
  type ParentOnlyGoalAction,
  type ParentUpdateGoalTargetInput,
  type PayoutGoalInput,
  type PayoutGoalResult,
  type UpdateKidGoalInput
} from './goals-service';
import {
  createHabitsMethods,
  type ChorePrefillHabitView,
  type CreateFamilyHabitInput,
  type HabitsServiceMethods,
  type ParentHabitItemView,
  type ParentHabitsView,
  type ParentHabitsViewOptions,
  type ParentHabitWeekCellView,
  type ParentHabitWeekDayView,
  type ParentHabitWeekRowView,
  type ParentKidHabitsView,
  type ParentKidHabitWeekGridView,
  type PastHabitCheckChangedEvent,
  type ToggleHabitCheckResult
} from './habits-service';
import {
  createMoneyAdminMethods,
  type ManualAdjustmentCommandInput,
  type ManualAdjustmentServiceResult,
  type MoneyAdminServiceMethods,
  type PayoutVaultServiceResult,
  type ReleaseVaultServiceResult,
  type VaultActionCommandInput
} from './money-admin-service';
import {
  createProgressionController,
  type KidProgressBadgeView,
  type KidProgressBeltLadderStepView,
  type KidProgressionUpdatedEvent,
  type KidProgressView,
  type ProgressionServiceMethods
} from './progression-service';
import {
  createRolloverMethods,
  type RolloverDayResult,
  type RolloverLogger,
  type RolloverProgressionHook,
  type RolloverProgressionHookContext,
  type RolloverResult,
  type RolloverServiceMethods
} from './rollover-service';
import {
  createWalletMethods,
  type KidWalletGoalItemView,
  type KidWalletLedgerEntryView,
  type KidWalletPendingCashoutView,
  type KidWalletSummaryView,
  type KidWalletView,
  type WalletServiceMethods
} from './wallet-service';
import {
  createGoogleIdTokenVerifier,
  generateDeviceLinkCode,
  generateSessionToken,
  hashDeviceLinkCode,
  hashPin,
  hashSessionToken,
  normalizeDeviceLinkCode,
  ParentAuthError,
  verifyPin,
  type Argon2PinParams,
  type GoogleIdTokenVerifier,
  type ParentAuthErrorCode,
  type VerifiedParentIdentity
} from './auth';
import {
  addLocalDays as shiftLocalDays,
  ALLOWANCE_MAX_CENTS,
  assertValidAccentColor,
  assertValidAvatar,
  assertValidBeltLadder,
  assertValidPin,
  assertValidTimeZone,
  canAccessParentFeatures,
  computeDeviceLinkExpiry,
  computeSessionExpiry,
  computeUnprocessedEndedDays,
  createSystemClock,
  DEFAULT_TIMEZONE,
  defaultAvatarFromName,
  evaluateProfileSwitch,
  formatCents as formatUsdCents,
  getPinLockoutStatus,
  getStarterChorePreset,
  getStarterHabitPreset,
  isBoardKidIdle,
  isBoardParentIdle,
  isParentEmailAllowed,
  isSessionExpired,
  normalizeEmail,
  resetPinLockout,
  resolveTimeZone,
  toLocalDay,
  validateAllowanceInput,
  type AccentColorId,
  type AllowanceInput,
  type BeltId,
  type BeltStep,
  type Clock,
  type LocalDay,
  type MemberRole,
  type PinLockoutStatus,
  type ProfileSwitchRejectionReason,
  type StarterChorePreset,
  type StarterHabitPreset
} from './domain';
import {
  createFamilyStore,
  StoreError,
  type ChoreRecord,
  type CreateSessionInput,
  type DeviceLinkRecord,
  type ExportedDocument,
  type FamilyRecord,
  type FamilyStore,
  type GoalRecord,
  type HabitRecord,
  type MemberAllowance,
  type MemberRecord,
  type MemberStreak,
  type SessionRecord,
  type SetupKidInput,
  type UpdateMemberPatch,
  type UpdateSessionPatch
} from './store';

export type FamilyServiceErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'validation_error'
  | 'setup_already_completed'
  | 'setup_required'
  | 'not_found'
  | 'conflict'
  | 'invalid_pin'
  | 'pin_required'
  | 'pin_locked'
  | 'device_link_invalid'
  | 'rate_limited'
  | 'auth_failed';

export interface FamilyServiceErrorDetails {
  authCode?: ParentAuthErrorCode;
  pinLockout?: PinLockoutStatus;
  retryAfterMs?: number;
  switchRejectionReason?: ProfileSwitchRejectionReason;
}

export class FamilyServiceError extends Error {
  readonly code: FamilyServiceErrorCode;
  readonly authCode?: ParentAuthErrorCode;
  readonly pinLockout?: PinLockoutStatus;
  readonly retryAfterMs?: number;
  readonly switchRejectionReason?: ProfileSwitchRejectionReason;

  constructor(
    code: FamilyServiceErrorCode,
    message: string,
    details: FamilyServiceErrorDetails = {}
  ) {
    super(message);
    this.name = 'FamilyServiceError';
    this.code = code;
    this.authCode = details.authCode;
    this.pinLockout = details.pinLockout;
    this.retryAfterMs = details.retryAfterMs;
    this.switchRejectionReason = details.switchRejectionReason;
  }
}

export interface FamilySummary {
  name: string;
  timezone: string;
  rev: number;
}

export type FamilyStatus =
  | {
      setupNeeded: true;
      family: null;
      timezone: string;
      localDay: LocalDay;
    }
  | {
      setupNeeded: false;
      family: FamilySummary;
      timezone: string;
      localDay: LocalDay;
    };

export interface FamilyRevision {
  rev: number;
}

export interface MemberView {
  id: string;
  role: MemberRole;
  name: string;
  age?: number;
  color: AccentColorId;
  avatar: string;
  email?: string;
  hasPin: boolean;
  pinFails: number;
  pinLockedUntil: string | null;
  pinLockedPermanent: boolean;
  pinLockout: PinLockoutStatus;
  celebrationsOn: boolean;
  archivedAt?: string;
  allowance: MemberAllowance;
  vaultPct: number;
  minCashoutCents: number;
  allowNegative: boolean;
  habitIds: string[];
  spendableCents: number;
  vaultCents: number;
  streak: MemberStreak;
  perfectDays: number;
  belt: BeltId;
  badges: Record<string, string>;
  createdAt: string;
}

interface BaseSessionContext {
  sessionId: string;
  activeMemberId: string | null;
  activeMemberRole: MemberRole | null;
  canAccessParent: boolean;
  expiresAt: string;
  lastSeenAt: string;
  label?: string;
}

export interface ParentSessionContext extends BaseSessionContext {
  kind: 'parent';
  memberId: string | null;
  lockedKidId: null;
  parentUnlockedAt: null;
  email: string | null;
  displayName?: string | null;
}

export interface ResolveSessionOptions {
  touch?: boolean;
}

export interface BoardSessionContext extends BaseSessionContext {
  kind: 'board';
  memberId: null;
  lockedKidId: null;
  parentUnlockedAt: string | null;
}

export interface KidSessionContext extends BaseSessionContext {
  kind: 'kid';
  memberId: null;
  lockedKidId: string | null;
  parentUnlockedAt: null;
  canAccessParent: false;
}

export type SessionContext = ParentSessionContext | BoardSessionContext | KidSessionContext;

export interface GoogleSignInOptions {
  label?: string;
}

export interface GoogleSignInResult {
  token: string;
  session: ParentSessionContext;
  setupNeeded: boolean;
  identity: VerifiedParentIdentity;
}

export interface SignOutResult {
  signedOut: boolean;
}

export interface SetupParentFormInput {
  name: string;
  color: AccentColorId;
  avatar?: string;
  pin: string;
  email?: string;
}

export interface SetupKidFormInput {
  name: string;
  age?: number;
  color: AccentColorId;
  avatar?: string;
  pin: string;
}

export interface CompleteSetupInput {
  familyName: string;
  timezone: string;
  parent: SetupParentFormInput;
  kids: readonly SetupKidFormInput[];
  starterChoreIds?: readonly string[];
  starterHabitIds?: readonly string[];
  beltLadder?: readonly BeltStep[];
}

export interface CompleteSetupResult {
  family: FamilyRecord;
  parent: MemberView;
  kids: MemberView[];
  chores: ChoreRecord[];
  habits: HabitRecord[];
  session: ParentSessionContext;
}

export interface CreateDeviceLinkCodeInput {
  lockedKidId?: string | null;
}

export interface CreateDeviceLinkCodeResult {
  code: string;
  expiresAt: string;
  lockedKidId: string | null;
}

export interface RedeemDeviceLinkCodeOptions {
  rateLimitKey?: string;
  label?: string;
}

export interface RedeemDeviceLinkCodeResult {
  token: string;
  session: KidSessionContext;
}

export interface MarkDeviceAsFamilyBoardOptions {
  label?: string;
}

export interface MarkDeviceAsFamilyBoardResult {
  token: string;
  session: BoardSessionContext;
}

export interface RevokeDeviceResult {
  revoked: true;
  isCurrent: boolean;
}

export interface ProfileSummary {
  id: string;
  role: MemberRole;
  name: string;
  age?: number;
  color: AccentColorId;
  avatar: string;
  hasPin: boolean;
  pinRequired: boolean;
  pinLockout: PinLockoutStatus;
  isActive: boolean;
}

export interface DeviceSessionView {
  id: string;
  kind: SessionRecord['kind'];
  memberId: string | null;
  lockedKidId: string | null;
  activeMemberId: string | null;
  lastSeenAt: string;
  createdAt: string;
  expiresAt: string;
  label?: string;
  isCurrent: boolean;
}

export interface FamilySettingsView {
  family: FamilyRecord;
  activeMembers: MemberView[];
  archivedMembers: MemberView[];
  activeGoals: GoalRecord[];
  allowlistedParentEmails: string[];
  devices: DeviceSessionView[];
  beltLadder: BeltStep[];
}

export interface AddKidInput {
  name: string;
  age?: number;
  color: AccentColorId;
  avatar?: string;
  pin: string;
  celebrationsOn?: boolean;
  vaultPct?: number;
  minCashoutCents?: number;
  allowNegative?: boolean;
}

export interface UpdateMemberInput {
  name?: string;
  age?: number | null;
  color?: AccentColorId;
  avatar?: string;
  pin?: string;
  celebrationsOn?: boolean;
  vaultPct?: number;
  minCashoutCents?: number;
  allowNegative?: boolean;
}

export type UpdateKidAllowanceInput = AllowanceInput;
export { ALLOWANCE_MAX_CENTS };

export type SanitizedExportedMember = Omit<MemberRecord, 'pinHash'>;
export type SanitizedExportedSession = Omit<SessionRecord, 'tokenHash'>;
export type SanitizedExportedDeviceLink = Omit<DeviceLinkRecord, 'codeHash'>;

export interface SanitizedFamilyDataExport {
  exportedAt: string;
  family: FamilyRecord | null;
  members: SanitizedExportedMember[];
  chores: ChoreRecord[];
  completions: ExportedDocument[];
  requests: ExportedDocument[];
  cashouts: ExportedDocument[];
  goals: ExportedDocument[];
  habits: HabitRecord[];
  habitChecks: ExportedDocument[];
  ledger: ExportedDocument[];
  days: ExportedDocument[];
  celebrations: ExportedDocument[];
  sessions: SanitizedExportedSession[];
  deviceLinks: SanitizedExportedDeviceLink[];
  jobRuns: ExportedDocument[];
}

export interface DeviceLinkRateLimitStatus {
  allowed: boolean;
  retryAfterMs: number;
}

export interface DeviceLinkRateLimiter {
  check(key: string, now: Date): DeviceLinkRateLimitStatus;
  recordFailure(key: string, now: Date): void;
  reset(key: string): void;
}

export const DEVICE_LINK_RATE_LIMIT_MAX_ATTEMPTS = 5;
export const DEVICE_LINK_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const DEVICE_LINK_RATE_LIMIT_MAX_KEYS = 1000;

export function createDeviceLinkRateLimiter(
  options: { maxAttempts?: number; windowMs?: number } = {}
): DeviceLinkRateLimiter {
  const maxAttempts = options.maxAttempts ?? DEVICE_LINK_RATE_LIMIT_MAX_ATTEMPTS;
  const windowMs = options.windowMs ?? DEVICE_LINK_RATE_LIMIT_WINDOW_MS;
  const attemptsByKey = new Map<string, number[]>();

  function prune(key: string, nowMs: number): number[] {
    const existing = attemptsByKey.get(key);
    if (!existing) {
      return [];
    }
    const cutoff = nowMs - windowMs;
    const recent = existing.filter((timestamp) => timestamp > cutoff);
    if (recent.length === 0) {
      attemptsByKey.delete(key);
    } else {
      attemptsByKey.set(key, recent);
    }
    return recent;
  }

  return {
    check(key: string, now: Date): DeviceLinkRateLimitStatus {
      const nowMs = now.getTime();
      const recent = prune(key, nowMs);
      if (recent.length >= maxAttempts) {
        const retryAfterMs = Math.max(1, recent[0] + windowMs - nowMs);
        return { allowed: false, retryAfterMs };
      }
      return { allowed: true, retryAfterMs: 0 };
    },
    recordFailure(key: string, now: Date): void {
      const nowMs = now.getTime();
      const recent = prune(key, nowMs);
      if (!attemptsByKey.has(key) && attemptsByKey.size >= DEVICE_LINK_RATE_LIMIT_MAX_KEYS) {
        const oldestKey = attemptsByKey.keys().next().value;
        if (oldestKey !== undefined) {
          attemptsByKey.delete(oldestKey);
        }
      }
      recent.push(nowMs);
      attemptsByKey.set(key, recent);
    },
    reset(key: string): void {
      attemptsByKey.delete(key);
    }
  };
}

export type FamilyServiceStore = Pick<FamilyStore, 'getFamily'> & Partial<FamilyStore>;

export interface FamilyServiceDependencies {
  store: FamilyServiceStore;
  clock: Clock;
  defaultTimezone?: string;
  googleVerifier?: GoogleIdTokenVerifier;
  allowlistedParentEmails?: readonly string[];
  pinHashParams?: Partial<Argon2PinParams>;
  deviceLinkRateLimiter?: DeviceLinkRateLimiter;
  onPastHabitCheckChanged?: (event: PastHabitCheckChangedEvent) => Promise<void>;
  onProgressionDay?: RolloverProgressionHook;
  onKidProgressionUpdated?: (event: KidProgressionUpdatedEvent) => Promise<void>;
  logger?: RolloverLogger;
}

export type {
  ApprovalCompletionItemView,
  ApprovalRequestItemView,
  ApprovalsQueueView,
  ApprovalsQueueViewOptions,
  ApproveAllCompletionsOptions,
  ApproveAllCompletionsResult,
  ApproveCompletionServiceResult,
  ApproveCompletionTarget,
  ApproveDidRequestServiceResult,
  BoardServiceMethods,
  ChoreFormInput,
  ChorePrefillHabitView,
  ChorePrefillRequestView,
  CompletionVersionExpectation,
  CreateFamilyHabitInput,
  CreateKidRequestInput,
  FamilyBoardChoreItemView,
  FamilyBoardChoreStatus,
  FamilyBoardHabitItemView,
  FamilyBoardKidColumnView,
  FamilyBoardTodayProgressView,
  FamilyBoardView,
  KidHomeBalanceTileView,
  KidHomeBeltTileView,
  KidHomeChoreItemView,
  KidHomeChoreStatus,
  KidHomeGoalTileView,
  KidHomeHabitItemView,
  KidHomeNearestGoalView,
  KidHomeRequestItemView,
  KidHomeTodayTileView,
  KidHomeView,
  KidSummary,
  MarkCelebrationsSeenResult,
  ParentChoreItemView,
  ParentChorePendingChangeView,
  ParentChoresView,
  ParentChoresViewOptions,
  ParentHabitItemView,
  ParentHabitsView,
  ParentHabitsViewOptions,
  ParentHabitWeekCellView,
  ParentHabitWeekDayView,
  ParentHabitWeekRowView,
  ParentKidHabitsView,
  ParentKidHabitWeekGridView,
  PastHabitCheckChangedEvent,
  PendingApprovalsCount,
  ToggleHabitCheckResult,
  UpdateChoreInput,
  CreateKidGoalInput,
  DepositToKidGoalInput,
  DepositToKidGoalResult,
  GoalsServiceMethods,
  ListKidGoalsForParentOptions,
  MoveGoalMoneyToGoalInput,
  MoveGoalMoneyToGoalResult,
  MoveGoalMoneyToVaultInput,
  MoveGoalMoneyToVaultResult,
  ParentOnlyGoalAction,
  ParentUpdateGoalTargetInput,
  PayoutGoalInput,
  PayoutGoalResult,
  UpdateKidGoalInput,
  KidWalletGoalItemView,
  KidWalletLedgerEntryView,
  KidWalletPendingCashoutView,
  KidWalletSummaryView,
  KidWalletView,
  ApprovalCashoutItemView,
  ApproveCashoutServiceResult,
  CashoutServiceMethods,
  ManualAdjustmentCommandInput,
  ManualAdjustmentServiceResult,
  MoneyAdminServiceMethods,
  PayoutVaultServiceResult,
  ReleaseVaultServiceResult,
  KidProgressBadgeView,
  KidProgressBeltLadderStepView,
  KidProgressionUpdatedEvent,
  KidProgressView,
  ProgressionServiceMethods,
  RolloverDayResult,
  RolloverLogger,
  RolloverProgressionHook,
  RolloverProgressionHookContext,
  RolloverResult,
  RolloverServiceMethods,
  VaultActionCommandInput,
  WalletServiceMethods
};

export interface FamilyService
  extends
    CoreLoopServiceMethods,
    BoardServiceMethods,
    HabitsServiceMethods,
    WalletServiceMethods,
    GoalsServiceMethods,
    CashoutServiceMethods,
    MoneyAdminServiceMethods,
    RolloverServiceMethods,
    ProgressionServiceMethods {
  getFamilyStatus(): Promise<FamilyStatus>;
  getFamilyStatusWithCatchUp(): Promise<FamilyStatus>;
  getRevision(): Promise<FamilyRevision>;
  addLocalDays(day: LocalDay, deltaDays: number): LocalDay;
  formatCents(cents: number): string;

  signInWithGoogle(idToken: string, options?: GoogleSignInOptions): Promise<GoogleSignInResult>;
  resolveSession(
    rawToken: string | null | undefined,
    options?: ResolveSessionOptions
  ): Promise<SessionContext | null>;
  signOut(rawToken: string | null | undefined): Promise<SignOutResult>;

  completeSetup(
    session: SessionContext | null | undefined,
    input: CompleteSetupInput
  ): Promise<CompleteSetupResult>;

  getFamilySettings(session: SessionContext | null | undefined): Promise<FamilySettingsView>;
  addKid(session: SessionContext | null | undefined, input: AddKidInput): Promise<MemberView>;
  updateMember(
    session: SessionContext | null | undefined,
    memberId: string,
    input: UpdateMemberInput
  ): Promise<MemberView>;
  updateKidAllowance(
    session: SessionContext | null | undefined,
    kidId: string,
    input: UpdateKidAllowanceInput
  ): Promise<MemberView>;
  archiveKid(session: SessionContext | null | undefined, kidId: string): Promise<MemberView>;
  permanentlyDeleteArchivedKid(
    session: SessionContext | null | undefined,
    kidId: string
  ): Promise<void>;
  updateFamilyTimezone(
    session: SessionContext | null | undefined,
    timezone: string
  ): Promise<FamilyRecord>;
  updateBeltLadder(
    session: SessionContext | null | undefined,
    ladder: readonly BeltStep[]
  ): Promise<FamilyRecord>;
  exportFamilyData(session: SessionContext | null | undefined): Promise<SanitizedFamilyDataExport>;

  createDeviceLinkCode(
    session: SessionContext | null | undefined,
    input?: CreateDeviceLinkCodeInput
  ): Promise<CreateDeviceLinkCodeResult>;
  redeemDeviceLinkCode(
    code: string,
    currentRawToken?: string | null,
    options?: RedeemDeviceLinkCodeOptions
  ): Promise<RedeemDeviceLinkCodeResult>;
  markDeviceAsFamilyBoard(
    session: SessionContext | null | undefined,
    options?: MarkDeviceAsFamilyBoardOptions
  ): Promise<MarkDeviceAsFamilyBoardResult>;
  revokeDevice(
    session: SessionContext | null | undefined,
    sessionId: string
  ): Promise<RevokeDeviceResult>;

  switchProfile(
    session: SessionContext | null | undefined,
    targetMemberId: string,
    pin?: string
  ): Promise<SessionContext>;
  lockBoard(session: SessionContext | null | undefined): Promise<BoardSessionContext>;
  listVisibleProfiles(session: SessionContext | null | undefined): Promise<ProfileSummary[]>;
}

const MAX_FAMILY_NAME_LENGTH = 60;
const MAX_MEMBER_NAME_LENGTH = 40;
const MIN_KID_AGE = 0;
const MAX_KID_AGE = 120;

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

function profileSwitchRejectionMessage(reason: ProfileSwitchRejectionReason): string {
  switch (reason) {
    case 'archived':
      return 'Archived profiles cannot be opened.';
    case 'forbidden_parent_on_kid_device':
      return 'Parent profiles cannot be opened on a kid device.';
    case 'forbidden_other_parent':
      return 'Only the signed-in parent profile can be opened on this device.';
    case 'locked_to_other_kid':
      return 'This kid device is locked to another kid profile.';
    default:
      return assertNever(reason);
  }
}

function requireStoreMethod<K extends keyof FamilyStore>(
  store: FamilyServiceStore,
  method: K
): FamilyStore[K] {
  const fn = store[method];
  if (typeof fn !== 'function') {
    throw new Error(`FamilyStore method "${String(method)}" is not configured.`);
  }
  return fn.bind(store) as FamilyStore[K];
}

function validateNonEmptyName(value: string, label: string, maxLength: number): string {
  if (typeof value !== 'string') {
    throw new FamilyServiceError('validation_error', `${label} is required.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new FamilyServiceError('validation_error', `${label} is required.`);
  }
  if (trimmed.length > maxLength) {
    throw new FamilyServiceError(
      'validation_error',
      `${label} must be ${maxLength} characters or fewer.`
    );
  }
  return trimmed;
}

function validateOptionalKidAge(age: number | undefined): number | undefined {
  if (age === undefined) {
    return undefined;
  }
  if (typeof age !== 'number' || !Number.isInteger(age) || age < MIN_KID_AGE || age > MAX_KID_AGE) {
    throw new FamilyServiceError(
      'validation_error',
      `Age must be a whole number between ${MIN_KID_AGE} and ${MAX_KID_AGE}.`
    );
  }
  return age;
}

function validateOptionalVaultPct(vaultPct: number | undefined): number | undefined {
  if (vaultPct === undefined) {
    return undefined;
  }
  if (
    typeof vaultPct !== 'number' ||
    !Number.isInteger(vaultPct) ||
    vaultPct < 0 ||
    vaultPct > 100
  ) {
    throw new FamilyServiceError(
      'validation_error',
      'Vault share percentage must be a whole number between 0 and 100.'
    );
  }
  return vaultPct;
}

function validateOptionalMinCashoutCents(cents: number | undefined): number | undefined {
  if (cents === undefined) {
    return undefined;
  }
  if (typeof cents !== 'number' || !Number.isSafeInteger(cents) || cents < 0) {
    throw new FamilyServiceError(
      'validation_error',
      'Minimum cash-out must be a non-negative whole cent amount.'
    );
  }
  return cents;
}

function toDeviceSessionView(record: SessionRecord, currentSessionId: string): DeviceSessionView {
  const view: DeviceSessionView = {
    id: record.id,
    kind: record.kind,
    memberId: record.memberId,
    lockedKidId: record.lockedKidId,
    activeMemberId: record.activeMemberId,
    lastSeenAt: record.lastSeenAt,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    isCurrent: record.id === currentSessionId
  };
  if (record.label !== undefined) {
    view.label = record.label;
  }
  return view;
}

function stripMemberPinHash(member: MemberRecord): SanitizedExportedMember {
  const { pinHash: _omittedPinHash, ...rest } = member;
  void _omittedPinHash;
  return rest;
}

function stripSessionTokenHash(session: SessionRecord): SanitizedExportedSession {
  const { tokenHash: _omittedTokenHash, ...rest } = session;
  void _omittedTokenHash;
  return rest;
}

function stripDeviceLinkCodeHash(link: DeviceLinkRecord): SanitizedExportedDeviceLink {
  const { codeHash: _omittedCodeHash, ...rest } = link;
  void _omittedCodeHash;
  return rest;
}

function resolveAllowlistedParentEmails(
  deps: Pick<FamilyServiceDependencies, 'allowlistedParentEmails' | 'googleVerifier'>
): string[] {
  const raw = deps.allowlistedParentEmails ?? deps.googleVerifier?.allowlist ?? [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const email of raw) {
    const normalized = normalizeEmail(email);
    if (normalized.length === 0 || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function validateColorOrThrow(color: string): AccentColorId {
  try {
    return assertValidAccentColor(color);
  } catch (error) {
    throw new FamilyServiceError(
      'validation_error',
      error instanceof Error ? error.message : 'Invalid accent color.'
    );
  }
}

function validateAvatarOrDefault(avatar: string | undefined, fallbackName: string): string {
  if (avatar === undefined || avatar.trim().length === 0) {
    return defaultAvatarFromName(fallbackName);
  }
  try {
    return assertValidAvatar(avatar);
  } catch (error) {
    throw new FamilyServiceError(
      'validation_error',
      error instanceof Error ? error.message : 'Invalid avatar.'
    );
  }
}

function validatePinOrThrow(pin: string): string {
  try {
    assertValidPin(pin);
    return pin;
  } catch (error) {
    throw new FamilyServiceError(
      'validation_error',
      error instanceof Error ? error.message : 'Invalid PIN.'
    );
  }
}

function validateTimezoneOrThrow(timezone: string): string {
  if (typeof timezone !== 'string' || timezone.trim().length === 0) {
    throw new FamilyServiceError('validation_error', 'Time zone is required.');
  }
  const trimmed = timezone.trim();
  try {
    assertValidTimeZone(trimmed);
    return trimmed;
  } catch (error) {
    throw new FamilyServiceError(
      'validation_error',
      error instanceof Error ? error.message : 'Invalid time zone.'
    );
  }
}

function validateBeltLadderOrThrow(ladder: readonly BeltStep[]): BeltStep[] {
  try {
    assertValidBeltLadder(ladder);
    return ladder.map((step) => ({
      id: step.id,
      name: step.name.trim(),
      minPerfectDays: step.minPerfectDays
    }));
  } catch (error) {
    throw new FamilyServiceError(
      'validation_error',
      error instanceof Error ? error.message : 'Invalid belt ladder.'
    );
  }
}

function sanitizeOptionalLabel(label: string | undefined): string | undefined {
  if (label === undefined) {
    return undefined;
  }
  const trimmed = label.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  return trimmed.slice(0, 60);
}

function sanitizeOptionalDisplayName(displayName: string | null | undefined): string | undefined {
  if (!displayName) {
    return undefined;
  }
  const trimmed = displayName.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  return trimmed.slice(0, MAX_MEMBER_NAME_LENGTH);
}

function deriveCoParentName(identity: VerifiedParentIdentity): string {
  if (identity.displayName && identity.displayName.trim().length > 0) {
    return identity.displayName.trim().slice(0, MAX_MEMBER_NAME_LENGTH);
  }
  const localPart = identity.email.split('@')[0]?.trim() ?? '';
  if (localPart.length > 0) {
    return localPart.slice(0, MAX_MEMBER_NAME_LENGTH);
  }
  return 'Parent';
}

function toMemberView(record: MemberRecord, now: Date): MemberView {
  const view: MemberView = {
    id: record.id,
    role: record.role,
    name: record.name,
    color: record.color,
    avatar: record.avatar,
    hasPin: record.pinHash.length > 0,
    pinFails: record.pinFails,
    pinLockedUntil: record.pinLockedUntil,
    pinLockedPermanent: record.pinLockedPermanent,
    pinLockout: getPinLockoutStatus(
      {
        pinFails: record.pinFails,
        pinLockedUntil: record.pinLockedUntil,
        pinLockedPermanent: record.pinLockedPermanent
      },
      now
    ),
    celebrationsOn: record.celebrationsOn,
    allowance:
      record.allowance.cents > 0 && record.allowance.payday !== undefined
        ? { cents: record.allowance.cents, payday: record.allowance.payday }
        : { cents: 0 },
    vaultPct: record.vaultPct,
    minCashoutCents: record.minCashoutCents,
    allowNegative: record.allowNegative,
    habitIds: [...record.habitIds],
    spendableCents: record.spendableCents,
    vaultCents: record.vaultCents,
    streak: { ...record.streak },
    perfectDays: record.perfectDays,
    belt: record.belt,
    badges: { ...record.badges },
    createdAt: record.createdAt
  };
  if (record.age !== undefined) {
    view.age = record.age;
  }
  if (record.email !== undefined) {
    view.email = record.email;
  }
  if (record.archivedAt !== undefined) {
    view.archivedAt = record.archivedAt;
  }
  return view;
}

function toParentSessionContext(
  record: SessionRecord,
  activeMemberRole: MemberRole | null,
  now: Date
): ParentSessionContext {
  const canAccessParent =
    record.memberId === null
      ? true
      : canAccessParentFeatures('parent', activeMemberRole, null, now);
  const context: ParentSessionContext = {
    kind: 'parent',
    sessionId: record.id,
    memberId: record.memberId,
    lockedKidId: null,
    activeMemberId: record.activeMemberId,
    activeMemberRole,
    parentUnlockedAt: null,
    email: record.email ?? null,
    displayName: record.displayName ?? null,
    canAccessParent,
    expiresAt: record.expiresAt,
    lastSeenAt: record.lastSeenAt
  };
  if (record.label !== undefined) {
    context.label = record.label;
  }
  return context;
}

function toBoardSessionContext(
  record: SessionRecord,
  activeMemberRole: MemberRole | null,
  now: Date
): BoardSessionContext {
  const context: BoardSessionContext = {
    kind: 'board',
    sessionId: record.id,
    memberId: null,
    lockedKidId: null,
    activeMemberId: record.activeMemberId,
    activeMemberRole,
    parentUnlockedAt: record.parentUnlockedAt,
    canAccessParent: canAccessParentFeatures(
      'board',
      activeMemberRole,
      record.parentUnlockedAt,
      now
    ),
    expiresAt: record.expiresAt,
    lastSeenAt: record.lastSeenAt
  };
  if (record.label !== undefined) {
    context.label = record.label;
  }
  return context;
}

function toKidSessionContext(
  record: SessionRecord,
  activeMemberRole: MemberRole | null
): KidSessionContext {
  const context: KidSessionContext = {
    kind: 'kid',
    sessionId: record.id,
    memberId: null,
    lockedKidId: record.lockedKidId,
    activeMemberId: record.activeMemberId,
    activeMemberRole,
    parentUnlockedAt: null,
    canAccessParent: false,
    expiresAt: record.expiresAt,
    lastSeenAt: record.lastSeenAt
  };
  if (record.label !== undefined) {
    context.label = record.label;
  }
  return context;
}

export function createFamilyService(deps: FamilyServiceDependencies): FamilyService {
  const fallbackTimezone = resolveTimeZone(deps.defaultTimezone, DEFAULT_TIMEZONE);
  const customDeviceLinkRateLimiter = deps.deviceLinkRateLimiter ?? null;
  const allowlistedParentEmails = resolveAllowlistedParentEmails(deps);

  function requireGoogleVerifier(): GoogleIdTokenVerifier {
    if (!deps.googleVerifier) {
      throw new Error('GoogleIdTokenVerifier is not configured on FamilyService.');
    }
    return deps.googleVerifier;
  }

  async function requireLiveSession(
    session: SessionContext | null | undefined,
    now: Date
  ): Promise<SessionRecord> {
    if (!session) {
      throw new FamilyServiceError('unauthenticated', 'Authentication is required.');
    }
    const getSessionById = requireStoreMethod(deps.store, 'getSessionById');
    const deleteSession = requireStoreMethod(deps.store, 'deleteSession');
    const stored = await getSessionById(session.sessionId);
    if (!stored) {
      throw new FamilyServiceError('unauthenticated', 'Session is invalid or has been revoked.');
    }
    if (isSessionExpired(stored.expiresAt, now)) {
      await deleteSession(stored.tokenHash);
      throw new FamilyServiceError('unauthenticated', 'Session has expired.');
    }
    return stored;
  }

  async function requireParentAccess(
    session: SessionContext | null | undefined,
    now: Date
  ): Promise<{ storedSession: SessionRecord; actor: MemberRecord; family: FamilyRecord }> {
    const storedSession = await requireLiveSession(session, now);
    const family = await deps.store.getFamily();
    if (!family) {
      throw new FamilyServiceError('setup_required', 'Family setup must be completed first.');
    }

    const getMember = requireStoreMethod(deps.store, 'getMember');
    const updateSession = requireStoreMethod(deps.store, 'updateSession');
    const deleteSession = requireStoreMethod(deps.store, 'deleteSession');

    switch (storedSession.kind) {
      case 'kid':
        throw new FamilyServiceError('forbidden', 'Only a parent can perform this action.');
      case 'board': {
        if (!storedSession.activeMemberId) {
          throw new FamilyServiceError(
            'forbidden',
            'Unlock the family board with a parent PIN to perform this action.'
          );
        }
        const active = await getMember(storedSession.activeMemberId);
        if (!active || active.role !== 'parent' || active.archivedAt !== undefined) {
          throw new FamilyServiceError(
            'forbidden',
            'Unlock the family board with a parent PIN to perform this action.'
          );
        }
        if (isBoardParentIdle(storedSession.parentUnlockedAt, now)) {
          await updateSession(storedSession.tokenHash, {
            activeMemberId: null,
            parentUnlockedAt: null
          });
          throw new FamilyServiceError(
            'forbidden',
            'Parent access on this family board has timed out. Please unlock with your PIN again.'
          );
        }
        return { storedSession, actor: active, family };
      }
      case 'parent': {
        if (!storedSession.memberId || !storedSession.activeMemberId) {
          throw new FamilyServiceError(
            'forbidden',
            'Parent profile must be active to perform this action.'
          );
        }
        const active = await getMember(storedSession.activeMemberId);
        if (!active || active.role !== 'parent' || active.archivedAt !== undefined) {
          throw new FamilyServiceError(
            'forbidden',
            'Switch back to your parent profile to perform this action.'
          );
        }
        const ownerEmail = active.email ?? storedSession.email ?? null;
        if (!ownerEmail || !isParentEmailAllowed(ownerEmail, allowlistedParentEmails)) {
          await deleteSession(storedSession.tokenHash);
          throw new FamilyServiceError(
            'unauthenticated',
            'This Google account is no longer on the family parent allowlist.'
          );
        }
        return { storedSession, actor: active, family };
      }
      default:
        return assertNever(storedSession.kind);
    }
  }

  async function tryParentAccess(
    session: SessionContext | null | undefined,
    now: Date
  ): Promise<ParentAccessContext | null> {
    try {
      return await requireParentAccess(session, now);
    } catch (error) {
      if (error instanceof FamilyServiceError && error.code === 'forbidden') {
        return null;
      }
      throw error;
    }
  }

  async function requireActiveKidAccess(
    session: SessionContext | null | undefined,
    now: Date
  ): Promise<ActiveKidAccessContext> {
    const storedSession = await requireLiveSession(session, now);
    const family = await deps.store.getFamily();
    if (!family) {
      throw new FamilyServiceError('setup_required', 'Family setup must be completed first.');
    }
    if (!storedSession.activeMemberId) {
      throw new FamilyServiceError(
        'forbidden',
        'Select a kid profile before performing this action.'
      );
    }
    if (
      storedSession.kind === 'kid' &&
      storedSession.lockedKidId !== null &&
      storedSession.activeMemberId !== storedSession.lockedKidId
    ) {
      throw new FamilyServiceError('forbidden', 'This kid device is locked to another kid.');
    }

    const getMember = requireStoreMethod(deps.store, 'getMember');
    const active = await getMember(storedSession.activeMemberId);
    if (!active || active.role !== 'kid' || active.archivedAt !== undefined) {
      throw new FamilyServiceError(
        'forbidden',
        'An active kid profile is required to perform this action.'
      );
    }

    if (storedSession.kind === 'board' && isBoardKidIdle(storedSession.lastSeenAt, now)) {
      const updateSession = requireStoreMethod(deps.store, 'updateSession');
      await updateSession(storedSession.tokenHash, {
        activeMemberId: null,
        parentUnlockedAt: null
      });
      throw new FamilyServiceError(
        'forbidden',
        'Kid profile on this family board has timed out. Please enter your PIN again.'
      );
    }

    return {
      storedSession,
      kid: active,
      family,
      today: toLocalDay(now, family.timezone)
    };
  }

  const badges = createBadgesController({
    store: deps.store,
    createError: (code, message) => new FamilyServiceError(code, message),
    requireStoreMethod: (method) => requireStoreMethod(deps.store, method)
  });

  const progression = createProgressionController({
    store: deps.store,
    clock: deps.clock,
    createError: (code, message) => new FamilyServiceError(code, message),
    requireStoreMethod: (method) => requireStoreMethod(deps.store, method),
    requireActiveKidAccess,
    tryParentAccess,
    onKidProgressionUpdated: async (event) => {
      await badges.handleKidProgressionUpdated(event);
      if (deps.onKidProgressionUpdated) {
        await deps.onKidProgressionUpdated(event);
      }
    }
  });

  const coreLoop = createCoreLoopMethods({
    store: deps.store,
    clock: deps.clock,
    createError: (code, message) => new FamilyServiceError(code, message),
    requireStoreMethod: (method) => requireStoreMethod(deps.store, method),
    requireLiveSession,
    requireParentAccess,
    requireActiveKidAccess,
    tryParentAccess,
    toMemberView,
    onChoreChecked: async (event) => {
      await badges.handleChoreChecked(event);
    },
    onKidEarnedMoney: async (event) => {
      await badges.handleKidEarnedMoney(event);
    },
    onPastDayCompletionSentBack: async (event) => {
      await progression.recalculateKidProgression(event.kidId, event.now);
    }
  });

  const habits = createHabitsMethods({
    store: deps.store,
    clock: deps.clock,
    createError: (code, message) => new FamilyServiceError(code, message),
    requireStoreMethod: (method) => requireStoreMethod(deps.store, method),
    requireParentAccess,
    requireActiveKidAccess,
    toMemberView,
    onPastHabitCheckChanged: async (event) => {
      await progression.handlePastHabitCheckChanged(event);
      if (deps.onPastHabitCheckChanged) {
        await deps.onPastHabitCheckChanged(event);
      }
    }
  });

  const wallet = createWalletMethods({
    store: deps.store,
    clock: deps.clock,
    createError: (code, message) => new FamilyServiceError(code, message),
    requireStoreMethod: (method) => requireStoreMethod(deps.store, method),
    requireActiveKidAccess,
    tryParentAccess
  });

  const goals = createGoalsMethods({
    store: deps.store,
    clock: deps.clock,
    createError: (code, message) => new FamilyServiceError(code, message),
    requireStoreMethod: (method) => requireStoreMethod(deps.store, method),
    requireLiveSession,
    requireParentAccess,
    requireActiveKidAccess,
    toMemberView,
    onKidGoalBalanceChanged: async (event) => {
      await badges.handleKidGoalBalanceChanged(event);
    }
  });

  const cashout = createCashoutMethods({
    store: deps.store,
    clock: deps.clock,
    createError: (code, message) => new FamilyServiceError(code, message),
    requireStoreMethod: (method) => requireStoreMethod(deps.store, method),
    requireActiveKidAccess,
    requireParentAccess,
    toMemberView
  });

  const moneyAdmin = createMoneyAdminMethods({
    store: deps.store,
    clock: deps.clock,
    createError: (code, message) => new FamilyServiceError(code, message),
    requireStoreMethod: (method) => requireStoreMethod(deps.store, method),
    requireParentAccess,
    toMemberView
  });

  const rollover = createRolloverMethods({
    store: deps.store,
    clock: deps.clock,
    fallbackTimezone,
    requireStoreMethod: (method) => requireStoreMethod(deps.store, method),
    reconcileFamilyLedgers: coreLoop.reconcileFamilyLedgers,
    onProgressionDay: async (hookCtx) => {
      await progression.handleRolloverProgressionDay(hookCtx);
      if (deps.onProgressionDay) {
        await deps.onProgressionDay(hookCtx);
      }
    },
    onAllowancePaid: async (event) => {
      await badges.handleKidEarnedMoney({ kidId: event.kidId, now: event.now });
    },
    logger: deps.logger
  });

  const board = createBoardMethods({
    store: deps.store,
    clock: deps.clock,
    createError: (code, message) => new FamilyServiceError(code, message),
    requireStoreMethod: (method) => requireStoreMethod(deps.store, method),
    requireLiveSession
  });

  return {
    ...coreLoop,
    ...board,
    ...habits,
    ...wallet,
    ...goals,
    ...cashout,
    ...moneyAdmin,
    ...rollover,
    ...progression.serviceMethods,
    async getFamilyStatus(): Promise<FamilyStatus> {
      const family = await deps.store.getFamily();
      const now = deps.clock.now();

      if (!family) {
        return {
          setupNeeded: true,
          family: null,
          timezone: fallbackTimezone,
          localDay: toLocalDay(now, fallbackTimezone)
        };
      }

      assertValidTimeZone(family.timezone);

      return {
        setupNeeded: false,
        family: {
          name: family.name,
          timezone: family.timezone,
          rev: family.rev
        },
        timezone: family.timezone,
        localDay: toLocalDay(now, family.timezone)
      };
    },

    async getFamilyStatusWithCatchUp(): Promise<FamilyStatus> {
      const family = await deps.store.getFamily();
      const now = deps.clock.now();

      if (!family) {
        return {
          setupNeeded: true,
          family: null,
          timezone: fallbackTimezone,
          localDay: toLocalDay(now, fallbackTimezone)
        };
      }

      assertValidTimeZone(family.timezone);
      const localDay = toLocalDay(now, family.timezone);
      const unprocessed = computeUnprocessedEndedDays({
        today: localDay,
        timezone: family.timezone,
        lastRolledOverDate: family.lastRolledOverDate,
        familyCreatedAt: family.createdAt
      });

      if (unprocessed.length === 0) {
        return {
          setupNeeded: false,
          family: {
            name: family.name,
            timezone: family.timezone,
            rev: family.rev
          },
          timezone: family.timezone,
          localDay
        };
      }

      await rollover.rolloverToNow();
      const refreshed = (await deps.store.getFamily()) ?? family;

      return {
        setupNeeded: false,
        family: {
          name: refreshed.name,
          timezone: refreshed.timezone,
          rev: refreshed.rev
        },
        timezone: refreshed.timezone,
        localDay
      };
    },

    async getRevision(): Promise<FamilyRevision> {
      const getRev = requireStoreMethod(deps.store, 'getRevision');
      const rev = await getRev();
      return { rev: rev ?? 0 };
    },

    addLocalDays(day: LocalDay, deltaDays: number): LocalDay {
      return shiftLocalDays(day, deltaDays);
    },

    formatCents(cents: number): string {
      return formatUsdCents(cents);
    },

    async signInWithGoogle(
      idToken: string,
      options: GoogleSignInOptions = {}
    ): Promise<GoogleSignInResult> {
      const verifier = requireGoogleVerifier();
      let identity: VerifiedParentIdentity;
      try {
        identity = await verifier.verify(idToken);
      } catch (error) {
        if (error instanceof ParentAuthError) {
          throw new FamilyServiceError('auth_failed', error.message, {
            authCode: error.code
          });
        }
        throw error;
      }

      const now = deps.clock.now();
      const nowIso = now.toISOString();
      const expiresAt = computeSessionExpiry(now).toISOString();
      const normalizedEmail = normalizeEmail(identity.email);
      const family = await deps.store.getFamily();
      const createSession = requireStoreMethod(deps.store, 'createSession');
      const generated = generateSessionToken();
      const label = sanitizeOptionalLabel(options.label);
      const displayName = sanitizeOptionalDisplayName(identity.displayName);

      let memberId: string | null = null;
      let activeMemberId: string | null = null;
      let activeRole: MemberRole | null = null;

      if (family !== null) {
        const getOrCreateParentByEmail = requireStoreMethod(deps.store, 'getOrCreateParentByEmail');
        const coParentName = deriveCoParentName(identity);
        let parentMember: MemberRecord;
        try {
          parentMember = await getOrCreateParentByEmail({
            email: normalizedEmail,
            name: coParentName,
            avatar: defaultAvatarFromName(coParentName),
            createdAt: nowIso
          });
        } catch (error) {
          if (error instanceof StoreError && error.code === 'member_email_conflict') {
            throw new FamilyServiceError(
              'conflict',
              'Email address is already associated with a non-parent profile.'
            );
          }
          throw error;
        }

        memberId = parentMember.id;
        activeMemberId = parentMember.id;
        activeRole = parentMember.role;
      }

      const sessionInput: CreateSessionInput = {
        id: randomUUID(),
        tokenHash: generated.tokenHash,
        kind: 'parent',
        memberId,
        lockedKidId: null,
        activeMemberId,
        parentUnlockedAt: null,
        expiresAt,
        lastSeenAt: nowIso,
        createdAt: nowIso,
        email: normalizedEmail
      };
      if (displayName !== undefined) {
        sessionInput.displayName = displayName;
      }
      if (label !== undefined) {
        sessionInput.label = label;
      }

      const stored = await createSession(sessionInput);

      return {
        token: generated.token,
        session: toParentSessionContext(stored, activeRole, now),
        setupNeeded: family === null,
        identity
      };
    },

    async resolveSession(
      rawToken: string | null | undefined,
      options: ResolveSessionOptions = {}
    ): Promise<SessionContext | null> {
      if (typeof rawToken !== 'string' || rawToken.trim().length === 0) {
        return null;
      }

      const touch = options.touch ?? true;
      const getSession = requireStoreMethod(deps.store, 'getSession');
      const deleteSession = requireStoreMethod(deps.store, 'deleteSession');
      const updateSession = requireStoreMethod(deps.store, 'updateSession');
      const getMember = requireStoreMethod(deps.store, 'getMember');

      const tokenHash = hashSessionToken(rawToken);
      const record = await getSession(tokenHash);
      if (!record) {
        return null;
      }

      const now = deps.clock.now();
      if (isSessionExpired(record.expiresAt, now)) {
        if (touch) {
          await deleteSession(tokenHash);
        }
        return null;
      }

      if (!touch) {
        switch (record.kind) {
          case 'parent': {
            let ownerEmail = record.email ?? null;
            if (!ownerEmail && record.memberId !== null) {
              const owner = await getMember(record.memberId);
              ownerEmail = owner?.email ?? null;
            }
            if (!ownerEmail || !isParentEmailAllowed(ownerEmail, allowlistedParentEmails)) {
              return null;
            }
            const activeRole: MemberRole | null =
              record.memberId === null
                ? null
                : record.activeMemberId === record.memberId
                  ? 'parent'
                  : null;
            return toParentSessionContext(record, activeRole, now);
          }
          case 'board':
            return toBoardSessionContext(record, null, now);
          case 'kid':
            return toKidSessionContext(record, record.lockedKidId !== null ? 'kid' : null);
          default:
            return assertNever(record.kind);
        }
      }

      const nowIso = now.toISOString();
      const nextExpiresAt = computeSessionExpiry(now).toISOString();
      const patch: UpdateSessionPatch = {
        lastSeenAt: nowIso,
        expiresAt: nextExpiresAt
      };

      switch (record.kind) {
        case 'parent': {
          let activeRole: MemberRole | null = null;
          if (record.memberId !== null) {
            const owner = await getMember(record.memberId);
            if (!owner || owner.role !== 'parent' || owner.archivedAt !== undefined) {
              await deleteSession(tokenHash);
              return null;
            }
            const ownerEmail = owner.email ?? record.email ?? null;
            if (!ownerEmail || !isParentEmailAllowed(ownerEmail, allowlistedParentEmails)) {
              await deleteSession(tokenHash);
              return null;
            }
            if (record.activeMemberId === null || record.activeMemberId === owner.id) {
              if (record.activeMemberId !== owner.id) {
                patch.activeMemberId = owner.id;
              }
              activeRole = owner.role;
            } else {
              const active = await getMember(record.activeMemberId);
              if (!active || active.archivedAt !== undefined) {
                patch.activeMemberId = owner.id;
                activeRole = owner.role;
              } else {
                activeRole = active.role;
              }
            }
          } else {
            if (!record.email || !isParentEmailAllowed(record.email, allowlistedParentEmails)) {
              await deleteSession(tokenHash);
              return null;
            }
            const family = await deps.store.getFamily();
            if (family !== null) {
              const getOrCreateParentByEmail = requireStoreMethod(
                deps.store,
                'getOrCreateParentByEmail'
              );
              const coParentName = deriveCoParentName({
                uid: '',
                email: record.email,
                displayName: record.displayName ?? null
              });
              try {
                const matchedParent = await getOrCreateParentByEmail({
                  email: record.email,
                  name: coParentName,
                  avatar: defaultAvatarFromName(coParentName),
                  createdAt: nowIso
                });
                patch.memberId = matchedParent.id;
                patch.activeMemberId = matchedParent.id;
                activeRole = matchedParent.role;
              } catch (error) {
                if (error instanceof StoreError && error.code === 'member_email_conflict') {
                  await deleteSession(tokenHash);
                  return null;
                }
                throw error;
              }
            }
          }

          const updated = await updateSession(tokenHash, patch);
          if (!updated) {
            return null;
          }
          return toParentSessionContext(updated, activeRole, now);
        }
        case 'board': {
          let activeRole: MemberRole | null = null;
          if (record.activeMemberId !== null) {
            const active = await getMember(record.activeMemberId);
            if (!active || active.archivedAt !== undefined) {
              patch.activeMemberId = null;
              patch.parentUnlockedAt = null;
            } else if (active.role === 'parent') {
              if (isBoardParentIdle(record.parentUnlockedAt, now)) {
                patch.activeMemberId = null;
                patch.parentUnlockedAt = null;
              } else {
                activeRole = 'parent';
                patch.parentUnlockedAt = nowIso;
              }
            } else if (isBoardKidIdle(record.lastSeenAt, now)) {
              patch.activeMemberId = null;
              patch.parentUnlockedAt = null;
            } else {
              activeRole = 'kid';
            }
          }

          const updated = await updateSession(tokenHash, patch);
          if (!updated) {
            return null;
          }
          return toBoardSessionContext(updated, activeRole, now);
        }
        case 'kid': {
          let activeRole: MemberRole | null = null;
          if (record.lockedKidId !== null) {
            const lockedKid = await getMember(record.lockedKidId);
            if (!lockedKid || lockedKid.role !== 'kid' || lockedKid.archivedAt !== undefined) {
              await deleteSession(tokenHash);
              return null;
            }
            if (record.activeMemberId !== lockedKid.id) {
              patch.activeMemberId = lockedKid.id;
            }
            activeRole = 'kid';
          } else if (record.activeMemberId !== null) {
            const active = await getMember(record.activeMemberId);
            if (!active || active.role !== 'kid' || active.archivedAt !== undefined) {
              patch.activeMemberId = null;
            } else {
              activeRole = 'kid';
            }
          }

          const updated = await updateSession(tokenHash, patch);
          if (!updated) {
            return null;
          }
          return toKidSessionContext(updated, activeRole);
        }
        default:
          return assertNever(record.kind);
      }
    },

    async signOut(rawToken: string | null | undefined): Promise<SignOutResult> {
      if (typeof rawToken !== 'string' || rawToken.trim().length === 0) {
        return { signedOut: false };
      }
      const deleteSession = requireStoreMethod(deps.store, 'deleteSession');
      const tokenHash = hashSessionToken(rawToken);
      const deleted = await deleteSession(tokenHash);
      return { signedOut: deleted };
    },

    async completeSetup(
      session: SessionContext | null | undefined,
      input: CompleteSetupInput
    ): Promise<CompleteSetupResult> {
      const now = deps.clock.now();
      const storedSession = await requireLiveSession(session, now);

      if (storedSession.kind !== 'parent') {
        throw new FamilyServiceError('forbidden', 'Only a parent can complete family setup.');
      }

      const existingFamily = await deps.store.getFamily();
      if (existingFamily !== null) {
        throw new FamilyServiceError('setup_already_completed', 'Family has already been set up.');
      }

      const familyName = validateNonEmptyName(
        input.familyName,
        'Family name',
        MAX_FAMILY_NAME_LENGTH
      );
      const timezone = validateTimezoneOrThrow(input.timezone);
      const beltLadder =
        input.beltLadder !== undefined ? validateBeltLadderOrThrow(input.beltLadder) : undefined;

      const parentName = validateNonEmptyName(
        input.parent.name,
        'Parent name',
        MAX_MEMBER_NAME_LENGTH
      );
      const parentColor = validateColorOrThrow(input.parent.color);
      const parentAvatar = validateAvatarOrDefault(input.parent.avatar, parentName);
      const parentPin = validatePinOrThrow(input.parent.pin);

      const sessionEmail = storedSession.email ? normalizeEmail(storedSession.email) : null;
      const requestedEmail = input.parent.email ? normalizeEmail(input.parent.email) : null;
      if (sessionEmail && requestedEmail && requestedEmail !== sessionEmail) {
        throw new FamilyServiceError(
          'forbidden',
          'Parent email must match the signed-in Google account.'
        );
      }
      const parentEmail = sessionEmail ?? requestedEmail;
      if (!parentEmail) {
        throw new FamilyServiceError('validation_error', 'Parent email is required for setup.');
      }

      const validatedKids: Array<{
        name: string;
        age?: number;
        color: AccentColorId;
        avatar: string;
        pin: string;
      }> = [];
      for (const kidInput of input.kids) {
        const kidName = validateNonEmptyName(kidInput.name, 'Kid name', MAX_MEMBER_NAME_LENGTH);
        const kidAge = validateOptionalKidAge(kidInput.age);
        const kidColor = validateColorOrThrow(kidInput.color);
        const kidAvatar = validateAvatarOrDefault(kidInput.avatar, kidName);
        const kidPin = validatePinOrThrow(kidInput.pin);
        validatedKids.push({
          name: kidName,
          age: kidAge,
          color: kidColor,
          avatar: kidAvatar,
          pin: kidPin
        });
      }

      const starterChores: StarterChorePreset[] = [];
      const seenChores = new Set<string>();
      for (const id of input.starterChoreIds ?? []) {
        if (seenChores.has(id)) {
          continue;
        }
        const preset = getStarterChorePreset(id);
        if (!preset) {
          throw new FamilyServiceError(
            'validation_error',
            `Unknown starter chore preset "${String(id)}".`
          );
        }
        seenChores.add(id);
        starterChores.push(preset);
      }

      const starterHabits: StarterHabitPreset[] = [];
      const seenHabits = new Set<string>();
      for (const id of input.starterHabitIds ?? []) {
        if (seenHabits.has(id)) {
          continue;
        }
        const preset = getStarterHabitPreset(id);
        if (!preset) {
          throw new FamilyServiceError(
            'validation_error',
            `Unknown starter habit preset "${String(id)}".`
          );
        }
        seenHabits.add(id);
        starterHabits.push(preset);
      }

      const [parentPinHash, ...kidPinHashes] = await Promise.all([
        hashPin(parentPin, deps.pinHashParams),
        ...validatedKids.map((kid) => hashPin(kid.pin, deps.pinHashParams))
      ]);

      const setupKids: SetupKidInput[] = validatedKids.map((kid, index) => {
        const entry: SetupKidInput = {
          name: kid.name,
          color: kid.color,
          avatar: kid.avatar,
          pinHash: kidPinHashes[index]
        };
        if (kid.age !== undefined) {
          entry.age = kid.age;
        }
        return entry;
      });

      const createFamilySetup = requireStoreMethod(deps.store, 'createFamilySetup');
      let created;
      try {
        created = await createFamilySetup({
          family: {
            name: familyName,
            timezone,
            beltLadder,
            createdAt: now.toISOString()
          },
          parent: {
            name: parentName,
            email: parentEmail,
            color: parentColor,
            avatar: parentAvatar,
            pinHash: parentPinHash
          },
          kids: setupKids,
          starterChores,
          starterHabits,
          parentSessionTokenHash: storedSession.tokenHash
        });
      } catch (error) {
        if (error instanceof StoreError && error.code === 'family_already_exists') {
          throw new FamilyServiceError(
            'setup_already_completed',
            'Family has already been set up.'
          );
        }
        throw error;
      }

      const updatedSessionRecord: SessionRecord = {
        ...storedSession,
        memberId: created.parent.id,
        activeMemberId: created.parent.id
      };

      return {
        family: created.family,
        parent: toMemberView(created.parent, now),
        kids: created.kids.map((kid) => toMemberView(kid, now)),
        chores: created.chores,
        habits: created.habits,
        session: toParentSessionContext(updatedSessionRecord, 'parent', now)
      };
    },

    async getFamilySettings(
      session: SessionContext | null | undefined
    ): Promise<FamilySettingsView> {
      const now = deps.clock.now();
      const { storedSession, family } = await requireParentAccess(session, now);

      const listMembers = requireStoreMethod(deps.store, 'listMembers');
      const listSessions = requireStoreMethod(deps.store, 'listSessions');
      const listGoalsFn =
        typeof deps.store.listGoals === 'function' ? deps.store.listGoals.bind(deps.store) : null;

      const [allMembers, allSessions, rawActiveGoals] = await Promise.all([
        listMembers({ includeArchived: true }),
        listSessions(),
        listGoalsFn ? listGoalsFn({ includeArchived: false }) : Promise.resolve([])
      ]);

      const activeGoals = [...rawActiveGoals].sort(
        (a, b) => a.name.localeCompare(b.name, 'en-US') || a.id.localeCompare(b.id)
      );

      const sortMembers = (a: MemberView, b: MemberView) => {
        if (a.role !== b.role) {
          return a.role === 'parent' ? -1 : 1;
        }
        return a.name.localeCompare(b.name, 'en-US');
      };

      const activeMembers = allMembers
        .filter((member) => member.archivedAt === undefined)
        .map((member) => toMemberView(member, now))
        .sort(sortMembers);

      const archivedMembers = allMembers
        .filter((member) => member.archivedAt !== undefined)
        .map((member) => toMemberView(member, now))
        .sort(sortMembers);

      const devices = allSessions
        .filter((record) => !isSessionExpired(record.expiresAt, now))
        .map((record) => toDeviceSessionView(record, storedSession.id))
        .sort((a, b) => {
          if (a.isCurrent !== b.isCurrent) {
            return a.isCurrent ? -1 : 1;
          }
          return b.lastSeenAt.localeCompare(a.lastSeenAt);
        });

      return {
        family: {
          ...family,
          beltLadder: family.beltLadder.map((step) => ({ ...step }))
        },
        activeMembers,
        archivedMembers,
        activeGoals,
        allowlistedParentEmails: [...allowlistedParentEmails],
        devices,
        beltLadder: family.beltLadder.map((step) => ({ ...step }))
      };
    },

    async addKid(
      session: SessionContext | null | undefined,
      input: AddKidInput
    ): Promise<MemberView> {
      const now = deps.clock.now();
      await requireParentAccess(session, now);

      const name = validateNonEmptyName(input.name, 'Kid name', MAX_MEMBER_NAME_LENGTH);
      const age = validateOptionalKidAge(input.age);
      const color = validateColorOrThrow(input.color);
      const avatar = validateAvatarOrDefault(input.avatar, name);
      const pin = validatePinOrThrow(input.pin);
      const vaultPct = validateOptionalVaultPct(input.vaultPct);
      const minCashoutCents = validateOptionalMinCashoutCents(input.minCashoutCents);

      const pinHash = await hashPin(pin, deps.pinHashParams);
      const createMember = requireStoreMethod(deps.store, 'createMember');

      const created = await createMember({
        role: 'kid',
        name,
        age,
        color,
        avatar,
        pinHash,
        celebrationsOn: input.celebrationsOn,
        vaultPct,
        minCashoutCents,
        allowNegative: input.allowNegative,
        createdAt: now.toISOString()
      });

      return toMemberView(created, now);
    },

    async updateMember(
      session: SessionContext | null | undefined,
      memberId: string,
      input: UpdateMemberInput
    ): Promise<MemberView> {
      const now = deps.clock.now();
      await requireParentAccess(session, now);

      const trimmedId = typeof memberId === 'string' ? memberId.trim() : '';
      if (trimmedId.length === 0) {
        throw new FamilyServiceError('validation_error', 'Member ID is required.');
      }

      const getMember = requireStoreMethod(deps.store, 'getMember');
      const existing = await getMember(trimmedId);
      if (!existing) {
        throw new FamilyServiceError('not_found', `Member "${trimmedId}" does not exist.`);
      }

      const patch: UpdateMemberPatch = {};

      if (input.name !== undefined) {
        patch.name = validateNonEmptyName(input.name, 'Name', MAX_MEMBER_NAME_LENGTH);
      }
      if (input.age !== undefined) {
        if (input.age === null) {
          patch.age = null;
        } else {
          if (existing.role !== 'kid') {
            throw new FamilyServiceError('validation_error', 'Age can only be set for a kid.');
          }
          patch.age = validateOptionalKidAge(input.age);
        }
      }
      if (input.color !== undefined) {
        patch.color = validateColorOrThrow(input.color);
      }
      if (input.avatar !== undefined) {
        try {
          patch.avatar = assertValidAvatar(input.avatar);
        } catch (error) {
          throw new FamilyServiceError(
            'validation_error',
            error instanceof Error ? error.message : 'Invalid avatar.'
          );
        }
      }
      if (input.pin !== undefined) {
        const pin = validatePinOrThrow(input.pin);
        patch.pinHash = await hashPin(pin, deps.pinHashParams);
        const cleared = resetPinLockout();
        patch.pinFails = cleared.pinFails;
        patch.pinLockedUntil = cleared.pinLockedUntil;
        patch.pinLockedPermanent = cleared.pinLockedPermanent;
      }
      if (input.celebrationsOn !== undefined) {
        patch.celebrationsOn = Boolean(input.celebrationsOn);
      }
      if (input.vaultPct !== undefined) {
        patch.vaultPct = validateOptionalVaultPct(input.vaultPct);
      }
      if (input.minCashoutCents !== undefined) {
        patch.minCashoutCents = validateOptionalMinCashoutCents(input.minCashoutCents);
      }
      if (input.allowNegative !== undefined) {
        patch.allowNegative = Boolean(input.allowNegative);
      }

      const updateMember = requireStoreMethod(deps.store, 'updateMember');
      try {
        const updated = await updateMember(trimmedId, patch);
        return toMemberView(updated, now);
      } catch (error) {
        if (error instanceof StoreError) {
          if (error.code === 'member_not_found') {
            throw new FamilyServiceError('not_found', error.message);
          }
          if (error.code === 'family_not_found') {
            throw new FamilyServiceError('setup_required', error.message);
          }
        }
        throw error;
      }
    },

    async updateKidAllowance(
      session: SessionContext | null | undefined,
      kidId: string,
      input: UpdateKidAllowanceInput
    ): Promise<MemberView> {
      const now = deps.clock.now();
      await requireParentAccess(session, now);

      const trimmedId = typeof kidId === 'string' ? kidId.trim() : '';
      if (trimmedId.length === 0) {
        throw new FamilyServiceError('validation_error', 'Kid ID is required.');
      }

      let allowance: MemberAllowance;
      try {
        allowance = validateAllowanceInput(input);
      } catch (error) {
        throw new FamilyServiceError(
          'validation_error',
          error instanceof Error ? error.message : 'Invalid allowance settings.'
        );
      }

      const getMember = requireStoreMethod(deps.store, 'getMember');
      const existing = await getMember(trimmedId);
      if (!existing) {
        throw new FamilyServiceError('not_found', `Kid "${trimmedId}" does not exist.`);
      }
      if (existing.role !== 'kid') {
        throw new FamilyServiceError(
          'validation_error',
          'Allowance can only be configured for a kid.'
        );
      }
      if (existing.archivedAt !== undefined) {
        throw new FamilyServiceError('conflict', 'Cannot update allowance for an archived kid.');
      }

      const updateMember = requireStoreMethod(deps.store, 'updateMember');
      try {
        const updated = await updateMember(trimmedId, { allowance });
        return toMemberView(updated, now);
      } catch (error) {
        if (error instanceof StoreError) {
          if (error.code === 'member_not_found') {
            throw new FamilyServiceError('not_found', error.message);
          }
          if (error.code === 'family_not_found') {
            throw new FamilyServiceError('setup_required', error.message);
          }
        }
        throw error;
      }
    },

    async archiveKid(
      session: SessionContext | null | undefined,
      kidId: string
    ): Promise<MemberView> {
      const now = deps.clock.now();
      await requireParentAccess(session, now);

      const trimmedId = typeof kidId === 'string' ? kidId.trim() : '';
      if (trimmedId.length === 0) {
        throw new FamilyServiceError('validation_error', 'Kid ID is required.');
      }

      const archiveKid = requireStoreMethod(deps.store, 'archiveKid');
      try {
        const archived = await archiveKid(trimmedId, now.toISOString());
        return toMemberView(archived, now);
      } catch (error) {
        if (error instanceof StoreError) {
          if (error.code === 'member_not_found') {
            throw new FamilyServiceError('not_found', error.message);
          }
          if (error.code === 'member_not_kid') {
            throw new FamilyServiceError('conflict', error.message);
          }
          if (error.code === 'family_not_found') {
            throw new FamilyServiceError('setup_required', error.message);
          }
        }
        throw error;
      }
    },

    async permanentlyDeleteArchivedKid(
      session: SessionContext | null | undefined,
      kidId: string
    ): Promise<void> {
      const now = deps.clock.now();
      await requireParentAccess(session, now);

      const trimmedId = typeof kidId === 'string' ? kidId.trim() : '';
      if (trimmedId.length === 0) {
        throw new FamilyServiceError('validation_error', 'Kid ID is required.');
      }

      const deleteArchivedKid = requireStoreMethod(deps.store, 'permanentlyDeleteArchivedKid');
      try {
        await deleteArchivedKid(trimmedId);
      } catch (error) {
        if (error instanceof StoreError) {
          if (error.code === 'member_not_found') {
            throw new FamilyServiceError('not_found', error.message);
          }
          if (error.code === 'member_not_kid' || error.code === 'member_not_archived') {
            throw new FamilyServiceError('conflict', error.message);
          }
          if (error.code === 'family_not_found') {
            throw new FamilyServiceError('setup_required', error.message);
          }
        }
        throw error;
      }
    },

    async updateFamilyTimezone(
      session: SessionContext | null | undefined,
      timezone: string
    ): Promise<FamilyRecord> {
      const now = deps.clock.now();
      const { family } = await requireParentAccess(session, now);

      const validTimezone = validateTimezoneOrThrow(timezone);
      const updateFamilySettings = requireStoreMethod(deps.store, 'updateFamilySettings');
      if (family.lastRolledOverDate === undefined && family.createdAt !== undefined) {
        const createdInstant = new Date(family.createdAt);
        if (!Number.isNaN(createdInstant.getTime())) {
          const createdLocalDay = toLocalDay(createdInstant, family.timezone);
          return updateFamilySettings({
            timezone: validTimezone,
            lastRolledOverDate: shiftLocalDays(createdLocalDay, -1)
          });
        }
      }
      return updateFamilySettings({ timezone: validTimezone });
    },

    async updateBeltLadder(
      session: SessionContext | null | undefined,
      ladder: readonly BeltStep[]
    ): Promise<FamilyRecord> {
      const now = deps.clock.now();
      await requireParentAccess(session, now);

      const validLadder = validateBeltLadderOrThrow(ladder);
      const updateFamilySettings = requireStoreMethod(deps.store, 'updateFamilySettings');
      const updatedFamily = await updateFamilySettings({ beltLadder: validLadder });
      const promoted = await progression.evaluateBeltsForFamily(updatedFamily, now);
      if (promoted) {
        return (await deps.store.getFamily()) ?? updatedFamily;
      }
      return updatedFamily;
    },

    async exportFamilyData(
      session: SessionContext | null | undefined
    ): Promise<SanitizedFamilyDataExport> {
      const now = deps.clock.now();
      await requireParentAccess(session, now);

      const exportAllFamilyData = requireStoreMethod(deps.store, 'exportAllFamilyData');
      const raw = await exportAllFamilyData();

      return {
        exportedAt: now.toISOString(),
        family: raw.family,
        members: raw.members.map(stripMemberPinHash),
        chores: raw.chores,
        completions: raw.completions,
        requests: raw.requests,
        cashouts: raw.cashouts,
        goals: raw.goals,
        habits: raw.habits,
        habitChecks: raw.habitChecks,
        ledger: raw.ledger,
        days: raw.days,
        celebrations: raw.celebrations,
        sessions: raw.sessions.map(stripSessionTokenHash),
        deviceLinks: raw.deviceLinks.map(stripDeviceLinkCodeHash),
        jobRuns: raw.jobRuns
      };
    },

    async createDeviceLinkCode(
      session: SessionContext | null | undefined,
      input: CreateDeviceLinkCodeInput = {}
    ): Promise<CreateDeviceLinkCodeResult> {
      const now = deps.clock.now();
      const { actor } = await requireParentAccess(session, now);

      const lockedKidId = input.lockedKidId ?? null;
      if (lockedKidId !== null) {
        const getMember = requireStoreMethod(deps.store, 'getMember');
        const target = await getMember(lockedKidId);
        if (!target) {
          throw new FamilyServiceError('not_found', `Kid "${lockedKidId}" does not exist.`);
        }
        if (target.role !== 'kid') {
          throw new FamilyServiceError(
            'validation_error',
            'Device link codes can only be locked to a kid profile.'
          );
        }
        if (target.archivedAt !== undefined) {
          throw new FamilyServiceError(
            'validation_error',
            'Device link codes cannot be locked to an archived kid.'
          );
        }
      }

      const createDeviceLink = requireStoreMethod(deps.store, 'createDeviceLink');
      const expiresAt = computeDeviceLinkExpiry(now).toISOString();
      const createdAt = now.toISOString();

      for (let attempt = 0; attempt < 5; attempt++) {
        const generated = generateDeviceLinkCode();
        try {
          await createDeviceLink({
            codeHash: generated.codeHash,
            lockedKidId,
            expiresAt,
            createdAt,
            createdBy: actor.id
          });
          return {
            code: generated.code,
            expiresAt,
            lockedKidId
          };
        } catch (error) {
          if (error instanceof StoreError && error.code === 'device_link_already_exists') {
            continue;
          }
          throw error;
        }
      }

      throw new FamilyServiceError(
        'conflict',
        'Could not generate a unique link code. Please try again.'
      );
    },

    async redeemDeviceLinkCode(
      code: string,
      currentRawToken?: string | null,
      options: RedeemDeviceLinkCodeOptions = {}
    ): Promise<RedeemDeviceLinkCodeResult> {
      const now = deps.clock.now();
      const rateLimitKey = options.rateLimitKey?.trim() || 'global';
      const DEVICE_LINK_RATE_LIMIT_SCOPE = 'device_link';

      if (customDeviceLinkRateLimiter) {
        const rateStatus = customDeviceLinkRateLimiter.check(rateLimitKey, now);
        if (!rateStatus.allowed) {
          throw new FamilyServiceError(
            'rate_limited',
            'Too many invalid link code attempts. Please try again later.',
            { retryAfterMs: rateStatus.retryAfterMs }
          );
        }
      } else {
        const consumeRateLimitAttempt = requireStoreMethod(deps.store, 'consumeRateLimitAttempt');
        const rateStatus = await consumeRateLimitAttempt({
          scope: DEVICE_LINK_RATE_LIMIT_SCOPE,
          key: rateLimitKey,
          nowMs: now.getTime(),
          maxAttempts: DEVICE_LINK_RATE_LIMIT_MAX_ATTEMPTS,
          windowMs: DEVICE_LINK_RATE_LIMIT_WINDOW_MS
        });
        if (!rateStatus.allowed) {
          throw new FamilyServiceError(
            'rate_limited',
            'Too many invalid link code attempts. Please try again later.',
            { retryAfterMs: rateStatus.retryAfterMs }
          );
        }
      }

      const recordCustomFailure = () => {
        customDeviceLinkRateLimiter?.recordFailure(rateLimitKey, now);
      };

      const normalizedCode = normalizeDeviceLinkCode(code);
      if (!normalizedCode) {
        recordCustomFailure();
        throw new FamilyServiceError('device_link_invalid', 'Link code must be 6 digits.');
      }

      const codeHash = hashDeviceLinkCode(normalizedCode);
      const getDeviceLink = requireStoreMethod(deps.store, 'getDeviceLink');
      const getMember = requireStoreMethod(deps.store, 'getMember');
      const redeemDeviceLink = requireStoreMethod(deps.store, 'redeemDeviceLink');

      const existingLink = await getDeviceLink(codeHash);
      if (
        !existingLink ||
        existingLink.usedAt !== null ||
        isSessionExpired(existingLink.expiresAt, now)
      ) {
        recordCustomFailure();
        throw new FamilyServiceError(
          'device_link_invalid',
          'Link code is invalid, already used, or expired.'
        );
      }

      if (existingLink.lockedKidId !== null) {
        const lockedKid = await getMember(existingLink.lockedKidId);
        if (!lockedKid || lockedKid.role !== 'kid' || lockedKid.archivedAt !== undefined) {
          recordCustomFailure();
          throw new FamilyServiceError('device_link_invalid', 'This link code is no longer valid.');
        }
      }

      const nowIso = now.toISOString();
      const expiresAt = computeSessionExpiry(now).toISOString();
      const generated = generateSessionToken();
      const label = sanitizeOptionalLabel(options.label);
      const revokeSessionTokenHash =
        typeof currentRawToken === 'string' && currentRawToken.trim().length > 0
          ? hashSessionToken(currentRawToken)
          : null;

      const newSession: CreateSessionInput = {
        id: randomUUID(),
        tokenHash: generated.tokenHash,
        kind: 'kid',
        memberId: null,
        lockedKidId: existingLink.lockedKidId,
        activeMemberId: existingLink.lockedKidId,
        parentUnlockedAt: null,
        expiresAt,
        lastSeenAt: nowIso,
        createdAt: nowIso
      };
      if (label !== undefined) {
        newSession.label = label;
      }

      let redeemed;
      try {
        redeemed = await redeemDeviceLink({
          codeHash,
          nowIso,
          newSession,
          revokeSessionTokenHash
        });
      } catch (error) {
        if (
          error instanceof StoreError &&
          (error.code === 'device_link_not_found' ||
            error.code === 'device_link_used' ||
            error.code === 'device_link_expired')
        ) {
          recordCustomFailure();
          throw new FamilyServiceError(
            'device_link_invalid',
            'Link code is invalid, already used, or expired.'
          );
        }
        throw error;
      }

      if (customDeviceLinkRateLimiter) {
        try {
          customDeviceLinkRateLimiter.reset(rateLimitKey);
        } catch {
          // Best-effort cleanup; link redemption already committed.
        }
      } else {
        try {
          const resetRateLimit = requireStoreMethod(deps.store, 'resetRateLimit');
          await resetRateLimit(DEVICE_LINK_RATE_LIMIT_SCOPE, rateLimitKey);
        } catch {
          // Best-effort cleanup; never drop the newly issued kid session token after commit.
        }
      }

      return {
        token: generated.token,
        session: toKidSessionContext(
          redeemed.session,
          redeemed.session.activeMemberId !== null ? 'kid' : null
        )
      };
    },

    async markDeviceAsFamilyBoard(
      session: SessionContext | null | undefined,
      options: MarkDeviceAsFamilyBoardOptions = {}
    ): Promise<MarkDeviceAsFamilyBoardResult> {
      const now = deps.clock.now();
      const { storedSession } = await requireParentAccess(session, now);

      const nowIso = now.toISOString();
      const expiresAt = computeSessionExpiry(now).toISOString();
      const generated = generateSessionToken();
      const label = sanitizeOptionalLabel(options.label) ?? 'Family board';

      const newBoardSession: CreateSessionInput = {
        id: randomUUID(),
        tokenHash: generated.tokenHash,
        kind: 'board',
        memberId: null,
        lockedKidId: null,
        activeMemberId: null,
        parentUnlockedAt: null,
        expiresAt,
        lastSeenAt: nowIso,
        createdAt: nowIso,
        label
      };

      const replaceSession = requireStoreMethod(deps.store, 'replaceSession');
      const created = await replaceSession(storedSession.tokenHash, newBoardSession);

      return {
        token: generated.token,
        session: toBoardSessionContext(created, null, now)
      };
    },

    async revokeDevice(
      session: SessionContext | null | undefined,
      sessionId: string
    ): Promise<RevokeDeviceResult> {
      const now = deps.clock.now();
      const { storedSession } = await requireParentAccess(session, now);

      const trimmedId = typeof sessionId === 'string' ? sessionId.trim() : '';
      if (trimmedId.length === 0) {
        throw new FamilyServiceError('validation_error', 'Session ID is required.');
      }

      const deleteSessionById = requireStoreMethod(deps.store, 'deleteSessionById');
      const deleted = await deleteSessionById(trimmedId);
      if (!deleted) {
        throw new FamilyServiceError('not_found', 'Device session was not found.');
      }

      return {
        revoked: true,
        isCurrent: trimmedId === storedSession.id
      };
    },

    async switchProfile(
      session: SessionContext | null | undefined,
      targetMemberId: string,
      pin?: string
    ): Promise<SessionContext> {
      const now = deps.clock.now();
      const storedSession = await requireLiveSession(session, now);

      const trimmedTargetId = typeof targetMemberId === 'string' ? targetMemberId.trim() : '';
      if (trimmedTargetId.length === 0) {
        throw new FamilyServiceError('validation_error', 'Target profile ID is required.');
      }

      const getMember = requireStoreMethod(deps.store, 'getMember');
      const recordMemberPinFailure = requireStoreMethod(deps.store, 'recordMemberPinFailure');
      const completeProfileSwitchWithPin = requireStoreMethod(
        deps.store,
        'completeProfileSwitchWithPin'
      );
      const updateSession = requireStoreMethod(deps.store, 'updateSession');

      const target = await getMember(trimmedTargetId);
      if (!target) {
        throw new FamilyServiceError('not_found', 'Profile was not found.');
      }

      const decision = evaluateProfileSwitch(
        {
          sessionKind: storedSession.kind,
          sessionMemberId: storedSession.memberId,
          lockedKidId: storedSession.lockedKidId,
          activeMemberId: storedSession.activeMemberId
        },
        {
          memberId: target.id,
          role: target.role,
          archived: target.archivedAt !== undefined
        }
      );

      if (!decision.allowed) {
        throw new FamilyServiceError('forbidden', profileSwitchRejectionMessage(decision.reason), {
          switchRejectionReason: decision.reason
        });
      }

      const nowIso = now.toISOString();
      const nextExpiresAt = computeSessionExpiry(now).toISOString();
      const nextParentUnlockedAt =
        storedSession.kind === 'board' && target.role === 'parent' ? nowIso : null;
      const sessionPatch = {
        activeMemberId: target.id,
        parentUnlockedAt: nextParentUnlockedAt,
        lastSeenAt: nowIso,
        expiresAt: nextExpiresAt
      };

      let updated: SessionRecord | null;

      if (decision.pinRequired) {
        const currentLockoutState = {
          pinFails: target.pinFails,
          pinLockedUntil: target.pinLockedUntil,
          pinLockedPermanent: target.pinLockedPermanent
        };
        const currentStatus = getPinLockoutStatus(currentLockoutState, now);
        if (currentStatus.locked) {
          throw new FamilyServiceError('pin_locked', formatPinLockoutMessage(currentStatus), {
            pinLockout: currentStatus
          });
        }

        if (typeof pin !== 'string' || pin.length === 0) {
          throw new FamilyServiceError(
            'pin_required',
            'PIN is required to switch to this profile.'
          );
        }

        if (target.pinHash.length === 0) {
          throw new FamilyServiceError(
            'forbidden',
            'This profile does not have a PIN set yet. Set a PIN in Family settings first.'
          );
        }

        const matched = await verifyPin(pin, target.pinHash);
        if (!matched) {
          const updatedTarget = await recordMemberPinFailure(target.id, nowIso);
          const nextStatus = getPinLockoutStatus(
            {
              pinFails: updatedTarget.pinFails,
              pinLockedUntil: updatedTarget.pinLockedUntil,
              pinLockedPermanent: updatedTarget.pinLockedPermanent
            },
            now
          );
          if (nextStatus.locked) {
            throw new FamilyServiceError('pin_locked', formatPinLockoutMessage(nextStatus), {
              pinLockout: nextStatus
            });
          }
          throw new FamilyServiceError('invalid_pin', 'Incorrect PIN.', {
            pinLockout: nextStatus
          });
        }

        const switched = await completeProfileSwitchWithPin({
          memberId: target.id,
          expectedPinHash: target.pinHash,
          sessionTokenHash: storedSession.tokenHash,
          sessionPatch,
          nowIso
        });
        if (!switched.ok) {
          switch (switched.reason) {
            case 'locked': {
              const latestStatus = switched.member
                ? getPinLockoutStatus(
                    {
                      pinFails: switched.member.pinFails,
                      pinLockedUntil: switched.member.pinLockedUntil,
                      pinLockedPermanent: switched.member.pinLockedPermanent
                    },
                    now
                  )
                : ({ locked: false, attempts: 0 } as const);
              const message = latestStatus.locked
                ? formatPinLockoutMessage(latestStatus)
                : 'Too many wrong PIN attempts. Please try again later.';
              throw new FamilyServiceError('pin_locked', message, {
                pinLockout: latestStatus
              });
            }
            case 'pin_changed':
              throw new FamilyServiceError(
                'invalid_pin',
                'PIN was updated. Please enter the current PIN.'
              );
            case 'archived':
              throw new FamilyServiceError('forbidden', 'Archived profiles cannot be selected.', {
                switchRejectionReason: 'archived'
              });
            case 'session_missing':
              throw new FamilyServiceError(
                'unauthenticated',
                'Session is invalid or has been revoked.'
              );
            default:
              return assertNever(switched.reason);
          }
        }
        updated = switched.session;
      } else {
        updated = await updateSession(storedSession.tokenHash, sessionPatch);
      }

      if (!updated) {
        throw new FamilyServiceError('unauthenticated', 'Session is invalid or has been revoked.');
      }

      switch (updated.kind) {
        case 'parent':
          return toParentSessionContext(updated, target.role, now);
        case 'board':
          return toBoardSessionContext(updated, target.role, now);
        case 'kid':
          return toKidSessionContext(updated, target.role);
        default:
          return assertNever(updated.kind);
      }
    },

    async lockBoard(session: SessionContext | null | undefined): Promise<BoardSessionContext> {
      const now = deps.clock.now();
      const storedSession = await requireLiveSession(session, now);

      if (storedSession.kind !== 'board') {
        throw new FamilyServiceError(
          'forbidden',
          'Only family board sessions can be locked to the board view.'
        );
      }

      const nowIso = now.toISOString();
      const updateSession = requireStoreMethod(deps.store, 'updateSession');
      const updated = await updateSession(storedSession.tokenHash, {
        activeMemberId: null,
        parentUnlockedAt: null,
        lastSeenAt: nowIso,
        expiresAt: computeSessionExpiry(now).toISOString()
      });

      if (!updated) {
        throw new FamilyServiceError('unauthenticated', 'Session is invalid or has been revoked.');
      }

      return toBoardSessionContext(updated, null, now);
    },

    async listVisibleProfiles(
      session: SessionContext | null | undefined
    ): Promise<ProfileSummary[]> {
      const now = deps.clock.now();
      const storedSession = await requireLiveSession(session, now);
      const listMembers = requireStoreMethod(deps.store, 'listMembers');
      const members = await listMembers({ includeArchived: false });

      const visible: ProfileSummary[] = [];
      for (const member of members) {
        const decision = evaluateProfileSwitch(
          {
            sessionKind: storedSession.kind,
            sessionMemberId: storedSession.memberId,
            lockedKidId: storedSession.lockedKidId,
            activeMemberId: storedSession.activeMemberId
          },
          {
            memberId: member.id,
            role: member.role,
            archived: member.archivedAt !== undefined
          }
        );

        if (!decision.allowed) {
          continue;
        }

        const summary: ProfileSummary = {
          id: member.id,
          role: member.role,
          name: member.name,
          color: member.color,
          avatar: member.avatar,
          hasPin: member.pinHash.length > 0,
          pinRequired: decision.pinRequired,
          pinLockout: getPinLockoutStatus(
            {
              pinFails: member.pinFails,
              pinLockedUntil: member.pinLockedUntil,
              pinLockedPermanent: member.pinLockedPermanent
            },
            now
          ),
          isActive: storedSession.activeMemberId === member.id
        };
        if (member.age !== undefined) {
          summary.age = member.age;
        }
        visible.push(summary);
      }

      return visible.sort((a, b) => {
        if (a.role !== b.role) {
          return a.role === 'kid' ? -1 : 1;
        }
        return a.name.localeCompare(b.name, 'en-US');
      });
    }
  };
}

export function getFamilyService(env: NodeJS.ProcessEnv = process.env): FamilyService {
  const googleVerifier = createGoogleIdTokenVerifier({ env });
  return createFamilyService({
    store: createFamilyStore(),
    clock: createSystemClock(),
    defaultTimezone: env.TZ_DEFAULT,
    googleVerifier,
    allowlistedParentEmails: googleVerifier.allowlist
  });
}
