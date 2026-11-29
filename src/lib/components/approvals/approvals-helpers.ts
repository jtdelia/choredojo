export const COMPLETION_SEND_BACK_REASON_MAX_LENGTH = 160;
export const DID_REQUEST_AMOUNT_MIN_CENTS = 1;
export const DID_REQUEST_AMOUNT_MAX_CENTS = 10_000;

export type ApprovalApiPayload =
  | { action: 'approveCompletion'; completionId: string }
  | { action: 'sendBackCompletion'; completionId: string; reason?: string }
  | { action: 'approveAllCompletions'; kidFilter?: string }
  | { action: 'approveDidRequest'; requestId: string; amountCents?: number }
  | { action: 'rejectRequest'; requestId: string };

export type ApprovalActionName = ApprovalApiPayload['action'];

export type ParseApprovalApiPayloadResult =
  { ok: true; payload: ApprovalApiPayload } | { ok: false; error: string };

export type ParseDollarInputResult = { ok: true; cents: number } | { ok: false; error: string };

export type CommitApprovalActionResult =
  | { ok: true; status: number; data: Record<string, unknown> }
  | { ok: false; status: number; error: string; code?: string };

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
    value === 'rejectRequest'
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
      return { ok: true, payload: { action: 'approveCompletion', completionId } };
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
      return {
        ok: true,
        payload:
          trimmedReason.length > 0
            ? { action: 'sendBackCompletion', completionId, reason: trimmedReason }
            : { action: 'sendBackCompletion', completionId }
      };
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
      return {
        ok: true,
        payload:
          trimmedFilter.length > 0 && trimmedFilter.toLowerCase() !== 'all'
            ? { action: 'approveAllCompletions', kidFilter: trimmedFilter }
            : { action: 'approveAllCompletions' }
      };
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
