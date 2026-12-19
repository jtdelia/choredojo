import {
  validateChoreCreateInput,
  type ParsedChoreCreateInput
} from '$lib/components/chores/chore-form-helpers';

export const COMPLETION_SEND_BACK_REASON_MAX_LENGTH = 160;
export const DID_REQUEST_AMOUNT_MIN_CENTS = 1;
export const DID_REQUEST_AMOUNT_MAX_CENTS = 10_000;

export const DEFERRED_COMMIT_NOTICES_KEY = 'choredojo:deferred-commit-notices';
export const DEFERRED_COMMIT_NOTICE_EVENT = 'choredojo:deferred-commit-notice';
const MAX_DEFERRED_COMMIT_NOTICES = 10;

export interface ApprovalCompletionTarget {
  completionId: string;
  expectedSubmittedAt: string;
  expectedKidId: string;
}

export type ApprovalApiPayload =
  | {
      action: 'approveCompletion';
      completionId: string;
      expectedSubmittedAt?: string;
      expectedKidId?: string;
    }
  | {
      action: 'sendBackCompletion';
      completionId: string;
      reason?: string;
      expectedSubmittedAt?: string;
      expectedKidId?: string;
    }
  | {
      action: 'approveAllCompletions';
      kidFilter?: string;
      targets?: ApprovalCompletionTarget[];
    }
  | { action: 'approveDidRequest'; requestId: string; amountCents?: number }
  | { action: 'rejectRequest'; requestId: string }
  | {
      action: 'convertWantRequestToChore';
      requestId: string;
      chore: ParsedChoreCreateInput;
    }
  | { action: 'approveCashout'; cashoutId: string }
  | { action: 'denyCashout'; cashoutId: string };

export type ApprovalActionName = ApprovalApiPayload['action'];

export type ParseApprovalApiPayloadResult =
  { ok: true; payload: ApprovalApiPayload } | { ok: false; error: string };

export type ParseDollarInputResult = { ok: true; cents: number } | { ok: false; error: string };

export type CommitApprovalActionResult =
  | { ok: true; status: number; data: Record<string, unknown> }
  | { ok: false; status: number; error: string; code?: string };

export interface DeferredCommitNotice {
  id: string;
  actionLabel: string;
  error: string;
  retryHref: string;
  createdAt: number;
}

export interface DeferredNoticeStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface DeferredNoticeOptions {
  storage?: DeferredNoticeStorageLike | null;
  eventTarget?: Pick<EventTarget, 'dispatchEvent'> | null;
  now?: () => number;
}

const DOLLAR_INPUT_PATTERN = /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/;
const LOCAL_DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const shortDateFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC'
});

function assertNever(value: never): never {
  throw new Error(`Unexpected variant: ${String(value)}`);
}

function isApprovalActionName(value: string): value is ApprovalActionName {
  return (
    value === 'approveCompletion' ||
    value === 'sendBackCompletion' ||
    value === 'approveAllCompletions' ||
    value === 'approveDidRequest' ||
    value === 'rejectRequest' ||
    value === 'convertWantRequestToChore' ||
    value === 'approveCashout' ||
    value === 'denyCashout'
  );
}

function readRequiredId(record: Record<string, unknown>, field: string): string | null {
  const raw = record[field];
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readOptionalNonEmptyString(
  record: Record<string, unknown>,
  field: string,
  label: string
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  const raw = record[field];
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return { ok: false, error: `${label} must be a non-empty string.` };
  }
  return { ok: true, value: raw.trim() };
}

export function parseApprovalCompletionTargets(
  raw: unknown
): { ok: true; targets: ApprovalCompletionTarget[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Approval targets must be an array.' };
  }
  const targets: ApprovalCompletionTarget[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) {
      return { ok: false, error: 'Each approval target must be an object.' };
    }
    const item = entry as Record<string, unknown>;
    const completionId = readRequiredId(item, 'completionId');
    const expectedSubmittedAt = readRequiredId(item, 'expectedSubmittedAt');
    const expectedKidId = readRequiredId(item, 'expectedKidId');
    if (!completionId || !expectedSubmittedAt || !expectedKidId) {
      return {
        ok: false,
        error: 'Each approval target requires completionId, expectedSubmittedAt, and expectedKidId.'
      };
    }
    targets.push({ completionId, expectedSubmittedAt, expectedKidId });
  }
  return { ok: true, targets };
}

export function parseDollarInputToCents(raw: string): ParseDollarInputResult {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Enter a dollar amount between $0.01 and $100.00.' };
  }

  const trimmed = raw.trim().replace(/^\$/, '').trim();
  if (!DOLLAR_INPUT_PATTERN.test(trimmed)) {
    return { ok: false, error: 'Enter a valid dollar amount (for example, 2.50).' };
  }

  const [wholePart = '', fractionalPart = ''] = trimmed.split('.');
  const dollars = wholePart.length > 0 ? Number.parseInt(wholePart, 10) : 0;
  const centsPart =
    fractionalPart.length > 0 ? Number.parseInt(fractionalPart.padEnd(2, '0'), 10) : 0;
  const cents = dollars * 100 + centsPart;

  if (
    !Number.isSafeInteger(cents) ||
    cents < DID_REQUEST_AMOUNT_MIN_CENTS ||
    cents > DID_REQUEST_AMOUNT_MAX_CENTS
  ) {
    return { ok: false, error: 'Amount must be between $0.01 and $100.00.' };
  }

  return { ok: true, cents };
}

export function formatCentsForInput(cents: number): string {
  const safeCents = Number.isFinite(cents) ? Math.max(0, Math.round(cents)) : 0;
  const dollars = Math.floor(safeCents / 100);
  const remainder = safeCents % 100;
  return `${dollars}.${String(remainder).padStart(2, '0')}`;
}

function localDayToUtcMs(day: string): number | null {
  const match = LOCAL_DAY_PATTERN.exec(day);
  if (!match) {
    return null;
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const date = Number.parseInt(match[3], 10);
  return Date.UTC(year, month - 1, date);
}

export function formatApprovalDateLabel(date: string, today: string): string {
  if (date === today) {
    return 'Today';
  }
  const dateMs = localDayToUtcMs(date);
  const todayMs = localDayToUtcMs(today);
  if (dateMs === null) {
    return date;
  }
  if (todayMs !== null && todayMs - dateMs === 86_400_000) {
    return 'Yesterday';
  }
  return shortDateFormatter.format(dateMs);
}

export function parseApprovalApiPayload(body: unknown): ParseApprovalApiPayloadResult {
  if (typeof body !== 'object' || body === null) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const record = body as Record<string, unknown>;
  const rawAction = typeof record.action === 'string' ? record.action.trim() : '';
  if (!isApprovalActionName(rawAction)) {
    return { ok: false, error: 'Unknown approval action.' };
  }

  switch (rawAction) {
    case 'approveCompletion': {
      const completionId = readRequiredId(record, 'completionId');
      if (!completionId) {
        return { ok: false, error: 'Completion ID is required.' };
      }
      const expectedSubmittedAt = readOptionalNonEmptyString(
        record,
        'expectedSubmittedAt',
        'Expected submitted timestamp'
      );
      if (!expectedSubmittedAt.ok) {
        return expectedSubmittedAt;
      }
      const expectedKidId = readOptionalNonEmptyString(record, 'expectedKidId', 'Expected kid ID');
      if (!expectedKidId.ok) {
        return expectedKidId;
      }
      const payload: Extract<ApprovalApiPayload, { action: 'approveCompletion' }> = {
        action: 'approveCompletion',
        completionId
      };
      if (expectedSubmittedAt.value !== undefined) {
        payload.expectedSubmittedAt = expectedSubmittedAt.value;
      }
      if (expectedKidId.value !== undefined) {
        payload.expectedKidId = expectedKidId.value;
      }
      return { ok: true, payload };
    }

    case 'sendBackCompletion': {
      const completionId = readRequiredId(record, 'completionId');
      if (!completionId) {
        return { ok: false, error: 'Completion ID is required.' };
      }
      if (record.reason !== undefined && typeof record.reason !== 'string') {
        return { ok: false, error: 'Send-back reason must be text.' };
      }
      const trimmedReason = typeof record.reason === 'string' ? record.reason.trim() : '';
      if (trimmedReason.length > COMPLETION_SEND_BACK_REASON_MAX_LENGTH) {
        return {
          ok: false,
          error: `Send-back reason must be ${COMPLETION_SEND_BACK_REASON_MAX_LENGTH} characters or fewer.`
        };
      }
      const expectedSubmittedAt = readOptionalNonEmptyString(
        record,
        'expectedSubmittedAt',
        'Expected submitted timestamp'
      );
      if (!expectedSubmittedAt.ok) {
        return expectedSubmittedAt;
      }
      const expectedKidId = readOptionalNonEmptyString(record, 'expectedKidId', 'Expected kid ID');
      if (!expectedKidId.ok) {
        return expectedKidId;
      }
      const payload: Extract<ApprovalApiPayload, { action: 'sendBackCompletion' }> = {
        action: 'sendBackCompletion',
        completionId
      };
      if (trimmedReason.length > 0) {
        payload.reason = trimmedReason;
      }
      if (expectedSubmittedAt.value !== undefined) {
        payload.expectedSubmittedAt = expectedSubmittedAt.value;
      }
      if (expectedKidId.value !== undefined) {
        payload.expectedKidId = expectedKidId.value;
      }
      return { ok: true, payload };
    }

    case 'approveAllCompletions': {
      if (
        record.kidFilter !== undefined &&
        record.kidFilter !== null &&
        typeof record.kidFilter !== 'string'
      ) {
        return { ok: false, error: 'Kid filter must be a string.' };
      }
      const trimmedFilter = typeof record.kidFilter === 'string' ? record.kidFilter.trim() : '';
      const payload: Extract<ApprovalApiPayload, { action: 'approveAllCompletions' }> = {
        action: 'approveAllCompletions'
      };
      if (trimmedFilter.length > 0 && trimmedFilter.toLowerCase() !== 'all') {
        payload.kidFilter = trimmedFilter;
      }
      if (record.targets !== undefined) {
        const parsedTargets = parseApprovalCompletionTargets(record.targets);
        if (!parsedTargets.ok) {
          return parsedTargets;
        }
        payload.targets = parsedTargets.targets;
      }
      return { ok: true, payload };
    }

    case 'approveDidRequest': {
      const requestId = readRequiredId(record, 'requestId');
      if (!requestId) {
        return { ok: false, error: 'Request ID is required.' };
      }
      if (record.amountCents !== undefined) {
        if (
          typeof record.amountCents !== 'number' ||
          !Number.isSafeInteger(record.amountCents) ||
          record.amountCents < DID_REQUEST_AMOUNT_MIN_CENTS ||
          record.amountCents > DID_REQUEST_AMOUNT_MAX_CENTS
        ) {
          return { ok: false, error: 'Amount must be between $0.01 and $100.00.' };
        }
        return {
          ok: true,
          payload: {
            action: 'approveDidRequest',
            requestId,
            amountCents: record.amountCents
          }
        };
      }
      return { ok: true, payload: { action: 'approveDidRequest', requestId } };
    }

    case 'rejectRequest': {
      const requestId = readRequiredId(record, 'requestId');
      if (!requestId) {
        return { ok: false, error: 'Request ID is required.' };
      }
      return { ok: true, payload: { action: 'rejectRequest', requestId } };
    }

    case 'convertWantRequestToChore': {
      const requestId = readRequiredId(record, 'requestId');
      if (!requestId) {
        return { ok: false, error: 'Request ID is required.' };
      }
      if (typeof record.chore !== 'object' || record.chore === null) {
        return { ok: false, error: 'Chore details are required.' };
      }
      const validated = validateChoreCreateInput(record.chore as ParsedChoreCreateInput);
      if (!validated.ok) {
        return validated;
      }
      return {
        ok: true,
        payload: {
          action: 'convertWantRequestToChore',
          requestId,
          chore: validated.input
        }
      };
    }

    case 'approveCashout': {
      const cashoutId = readRequiredId(record, 'cashoutId');
      if (!cashoutId) {
        return { ok: false, error: 'Cash-out ID is required.' };
      }
      return { ok: true, payload: { action: 'approveCashout', cashoutId } };
    }

    case 'denyCashout': {
      const cashoutId = readRequiredId(record, 'cashoutId');
      if (!cashoutId) {
        return { ok: false, error: 'Cash-out ID is required.' };
      }
      return { ok: true, payload: { action: 'denyCashout', cashoutId } };
    }

    default:
      return assertNever(rawAction);
  }
}

export async function commitApprovalAction(
  payload: ApprovalApiPayload,
  options: { keepalive?: boolean; fetchImpl?: typeof fetch } = {}
): Promise<CommitApprovalActionResult> {
  const fetchFn = options.fetchImpl ?? fetch;

  try {
    const response = await fetchFn('/api/approvals', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: options.keepalive ?? false
    });

    let body: Record<string, unknown> = {};
    try {
      const parsed = (await response.json()) as unknown;
      if (typeof parsed === 'object' && parsed !== null) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      body = {};
    }

    if (!response.ok) {
      const message =
        typeof body.error === 'string' && body.error.length > 0
          ? body.error
          : 'Unable to save approval action.';
      const code = typeof body.code === 'string' ? body.code : undefined;
      return code !== undefined
        ? { ok: false, status: response.status, error: message, code }
        : { ok: false, status: response.status, error: message };
    }

    return { ok: true, status: response.status, data: body };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'Network error while saving approval action.'
    };
  }
}

function resolveNoticeStorage(
  storage?: DeferredNoticeStorageLike | null
): DeferredNoticeStorageLike | null {
  if (storage !== undefined) {
    return storage;
  }
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function notifyDeferredNoticesChanged(
  eventTarget?: Pick<EventTarget, 'dispatchEvent'> | null
): void {
  const target =
    eventTarget !== undefined ? eventTarget : typeof window !== 'undefined' ? window : null;
  if (!target || typeof CustomEvent === 'undefined') {
    return;
  }
  try {
    target.dispatchEvent(new CustomEvent(DEFERRED_COMMIT_NOTICE_EVENT));
  } catch {
    // Ignore environments without full CustomEvent support
  }
}

function isValidDeferredNotice(value: unknown): value is DeferredCommitNotice {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === 'string' &&
    record.id.length > 0 &&
    typeof record.actionLabel === 'string' &&
    record.actionLabel.length > 0 &&
    typeof record.error === 'string' &&
    record.error.length > 0 &&
    typeof record.retryHref === 'string' &&
    record.retryHref.startsWith('/') &&
    typeof record.createdAt === 'number' &&
    Number.isFinite(record.createdAt)
  );
}

export function readDeferredCommitNotices(
  options: Pick<DeferredNoticeOptions, 'storage'> = {}
): DeferredCommitNotice[] {
  const storage = resolveNoticeStorage(options.storage);
  if (!storage) {
    return [];
  }
  try {
    const raw = storage.getItem(DEFERRED_COMMIT_NOTICES_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(isValidDeferredNotice);
  } catch {
    return [];
  }
}

function writeDeferredCommitNotices(
  notices: readonly DeferredCommitNotice[],
  options: Pick<DeferredNoticeOptions, 'storage' | 'eventTarget'> = {}
): void {
  const storage = resolveNoticeStorage(options.storage);
  if (storage) {
    try {
      if (notices.length === 0) {
        storage.removeItem(DEFERRED_COMMIT_NOTICES_KEY);
      } else {
        storage.setItem(DEFERRED_COMMIT_NOTICES_KEY, JSON.stringify(notices));
      }
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }
  notifyDeferredNoticesChanged(options.eventTarget);
}

let noticeSequence = 0;

export function recordDeferredCommitNotice(
  input: {
    actionLabel: string;
    error: string;
    retryHref?: string;
  },
  options: DeferredNoticeOptions = {}
): DeferredCommitNotice {
  const now = options.now ?? (() => Date.now());
  const createdAt = now();
  const retryHref =
    typeof input.retryHref === 'string' && input.retryHref.startsWith('/')
      ? input.retryHref
      : '/manage/approve';
  const notice: DeferredCommitNotice = {
    id: `notice-${createdAt}-${++noticeSequence}`,
    actionLabel: input.actionLabel.trim() || 'Approval action',
    error: input.error.trim() || 'Unable to save action. Please retry.',
    retryHref,
    createdAt
  };

  const existing = readDeferredCommitNotices(options);
  const next = [...existing, notice].slice(-MAX_DEFERRED_COMMIT_NOTICES);
  writeDeferredCommitNotices(next, options);
  return notice;
}

export function dismissDeferredCommitNotice(
  id: string,
  options: Pick<DeferredNoticeOptions, 'storage' | 'eventTarget'> = {}
): DeferredCommitNotice[] {
  const existing = readDeferredCommitNotices(options);
  const next = existing.filter((item) => item.id !== id);
  writeDeferredCommitNotices(next, options);
  return next;
}

export function clearDeferredCommitNotices(
  options: Pick<DeferredNoticeOptions, 'storage' | 'eventTarget'> = {}
): void {
  writeDeferredCommitNotices([], options);
}

export interface CommitWithDeferredNoticeInput {
  payload: ApprovalApiPayload;
  actionLabel: string;
  retryHref?: string;
  reason: 'timeout' | 'flush' | 'manual';
  keepalive: boolean;
  isDestroyed: () => boolean;
  commitFn?: typeof commitApprovalAction;
  noticeOptions?: DeferredNoticeOptions;
}

const UNCONFIRMED_FLUSH_ERROR =
  'Action was sent while leaving the page and could not be confirmed. Check the queue and retry if needed.';

export async function commitWithDeferredNotice(
  input: CommitWithDeferredNoticeInput
): Promise<CommitApprovalActionResult> {
  const commitFn = input.commitFn ?? commitApprovalAction;
  const noticeOptions = input.noticeOptions ?? {};
  const retryHref = input.retryHref ?? '/manage/approve';
  const isFlush = input.reason === 'flush';

  const provisionalNotice = isFlush
    ? recordDeferredCommitNotice(
        {
          actionLabel: input.actionLabel,
          error: UNCONFIRMED_FLUSH_ERROR,
          retryHref
        },
        noticeOptions
      )
    : null;

  let result: CommitApprovalActionResult;
  try {
    result = await commitFn(input.payload, { keepalive: input.keepalive });
  } catch {
    result = {
      ok: false,
      status: 0,
      error: 'Network error while saving approval action.'
    };
  }

  if (result.ok) {
    if (provisionalNotice) {
      dismissDeferredCommitNotice(provisionalNotice.id, noticeOptions);
    }
    return result;
  }

  if (provisionalNotice) {
    dismissDeferredCommitNotice(provisionalNotice.id, noticeOptions);
  }
  if (isFlush || input.isDestroyed()) {
    recordDeferredCommitNotice(
      {
        actionLabel: input.actionLabel,
        error: result.error,
        retryHref
      },
      noticeOptions
    );
  }

  return result;
}
