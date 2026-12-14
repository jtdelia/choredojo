import { describe, expect, it, vi } from 'vitest';
import {
  DEFERRED_COMMIT_NOTICE_EVENT,
  clearDeferredCommitNotices,
  commitApprovalAction,
  commitWithDeferredNotice,
  dismissDeferredCommitNotice,
  formatApprovalDateLabel,
  formatCentsForInput,
  parseApprovalApiPayload,
  parseApprovalCompletionTargets,
  parseDollarInputToCents,
  readDeferredCommitNotices,
  recordDeferredCommitNotice,
  type DeferredNoticeStorageLike
} from './approvals-helpers';

describe('approvals-helpers', () => {
  describe('parseDollarInputToCents', () => {
    it('parses valid dollar amounts without floating-point drift', () => {
      expect(parseDollarInputToCents('2.50')).toEqual({ ok: true, cents: 250 });
      expect(parseDollarInputToCents('$0.75')).toEqual({ ok: true, cents: 75 });
      expect(parseDollarInputToCents(' 5 ')).toEqual({ ok: true, cents: 500 });
      expect(parseDollarInputToCents('.5')).toEqual({ ok: true, cents: 50 });
      expect(parseDollarInputToCents('19.99')).toEqual({ ok: true, cents: 1999 });
      expect(parseDollarInputToCents('100.00')).toEqual({ ok: true, cents: 10000 });
      expect(parseDollarInputToCents('0.01')).toEqual({ ok: true, cents: 1 });
    });

    it('rejects empty, non-numeric, zero, negative, over-max, or sub-cent inputs', () => {
      expect(parseDollarInputToCents('').ok).toBe(false);
      expect(parseDollarInputToCents('   ').ok).toBe(false);
      expect(parseDollarInputToCents('abc').ok).toBe(false);
      expect(parseDollarInputToCents('0').ok).toBe(false);
      expect(parseDollarInputToCents('0.00').ok).toBe(false);
      expect(parseDollarInputToCents('-1.00').ok).toBe(false);
      expect(parseDollarInputToCents('100.01').ok).toBe(false);
      expect(parseDollarInputToCents('1.234').ok).toBe(false);
    });
  });

  describe('formatCentsForInput', () => {
    it('formats whole cents to two-decimal dollar strings', () => {
      expect(formatCentsForInput(0)).toBe('0.00');
      expect(formatCentsForInput(25)).toBe('0.25');
      expect(formatCentsForInput(250)).toBe('2.50');
      expect(formatCentsForInput(10000)).toBe('100.00');
    });
  });

  describe('formatApprovalDateLabel', () => {
    it('formats today, yesterday, and older local days', () => {
      expect(formatApprovalDateLabel('2026-06-15', '2026-06-15')).toBe('Today');
      expect(formatApprovalDateLabel('2026-06-14', '2026-06-15')).toBe('Yesterday');
      expect(formatApprovalDateLabel('2026-06-01', '2026-06-15')).toBe('Jun 1');
      expect(formatApprovalDateLabel('2026-05-31', '2026-06-01')).toBe('Yesterday');
    });
  });

  describe('parseApprovalApiPayload', () => {
    it('validates all five approval actions', () => {
      expect(parseApprovalApiPayload({ action: 'approveCompletion', completionId: 'c1' })).toEqual({
        ok: true,
        payload: { action: 'approveCompletion', completionId: 'c1' }
      });

      expect(
        parseApprovalApiPayload({
          action: 'sendBackCompletion',
          completionId: 'c1',
          reason: '  Missed under the bed  '
        })
      ).toEqual({
        ok: true,
        payload: {
          action: 'sendBackCompletion',
          completionId: 'c1',
          reason: 'Missed under the bed'
        }
      });

      expect(
        parseApprovalApiPayload({
          action: 'sendBackCompletion',
          completionId: 'c1',
          reason: '   '
        })
      ).toEqual({
        ok: true,
        payload: { action: 'sendBackCompletion', completionId: 'c1' }
      });

      expect(
        parseApprovalApiPayload({ action: 'approveAllCompletions', kidFilter: 'kid-1' })
      ).toEqual({
        ok: true,
        payload: { action: 'approveAllCompletions', kidFilter: 'kid-1' }
      });

      expect(parseApprovalApiPayload({ action: 'approveAllCompletions' })).toEqual({
        ok: true,
        payload: { action: 'approveAllCompletions' }
      });

      expect(
        parseApprovalApiPayload({
          action: 'approveDidRequest',
          requestId: 'req-1',
          amountCents: 325
        })
      ).toEqual({
        ok: true,
        payload: { action: 'approveDidRequest', requestId: 'req-1', amountCents: 325 }
      });

      expect(parseApprovalApiPayload({ action: 'rejectRequest', requestId: 'req-2' })).toEqual({
        ok: true,
        payload: { action: 'rejectRequest', requestId: 'req-2' }
      });

      expect(parseApprovalApiPayload({ action: 'approveCashout', cashoutId: 'co-1' })).toEqual({
        ok: true,
        payload: { action: 'approveCashout', cashoutId: 'co-1' }
      });

      expect(parseApprovalApiPayload({ action: 'denyCashout', cashoutId: 'co-2' })).toEqual({
        ok: true,
        payload: { action: 'denyCashout', cashoutId: 'co-2' }
      });

      expect(
        parseApprovalApiPayload({
          action: 'approveCompletion',
          completionId: 'c1',
          expectedSubmittedAt: '2026-06-15T18:00:00.000Z',
          expectedKidId: 'kid-1'
        })
      ).toEqual({
        ok: true,
        payload: {
          action: 'approveCompletion',
          completionId: 'c1',
          expectedSubmittedAt: '2026-06-15T18:00:00.000Z',
          expectedKidId: 'kid-1'
        }
      });

      expect(
        parseApprovalApiPayload({
          action: 'sendBackCompletion',
          completionId: 'c1',
          reason: 'Redo',
          expectedSubmittedAt: '2026-06-15T18:00:00.000Z',
          expectedKidId: 'kid-1'
        })
      ).toEqual({
        ok: true,
        payload: {
          action: 'sendBackCompletion',
          completionId: 'c1',
          reason: 'Redo',
          expectedSubmittedAt: '2026-06-15T18:00:00.000Z',
          expectedKidId: 'kid-1'
        }
      });

      expect(
        parseApprovalApiPayload({
          action: 'approveAllCompletions',
          kidFilter: 'kid-1',
          targets: [
            {
              completionId: 'c1',
              expectedSubmittedAt: '2026-06-15T18:00:00.000Z',
              expectedKidId: 'kid-1'
            }
          ]
        })
      ).toEqual({
        ok: true,
        payload: {
          action: 'approveAllCompletions',
          kidFilter: 'kid-1',
          targets: [
            {
              completionId: 'c1',
              expectedSubmittedAt: '2026-06-15T18:00:00.000Z',
              expectedKidId: 'kid-1'
            }
          ]
        }
      });

      expect(
        parseApprovalApiPayload({
          action: 'convertWantRequestToChore',
          requestId: 'req-want-1',
          chore: {
            name: 'Mow the lawn',
            icon: 'plant',
            rewardCents: 500,
            mode: 'each',
            kidIds: ['kid-1'],
            repeat: 'daily',
            days: []
          }
        })
      ).toEqual({
        ok: true,
        payload: {
          action: 'convertWantRequestToChore',
          requestId: 'req-want-1',
          chore: {
            name: 'Mow the lawn',
            icon: 'plant',
            rewardCents: 500,
            mode: 'each',
            kidIds: ['kid-1'],
            repeat: 'daily',
            days: []
          }
        }
      });
    });

    it('rejects unknown actions and invalid parameters', () => {
      expect(parseApprovalApiPayload(null).ok).toBe(false);
      expect(parseApprovalApiPayload({ action: 'unknown' }).ok).toBe(false);
      expect(parseApprovalApiPayload({ action: 'approveCompletion', completionId: '' }).ok).toBe(
        false
      );
      expect(
        parseApprovalApiPayload({
          action: 'approveCompletion',
          completionId: 'c1',
          expectedSubmittedAt: '   '
        }).ok
      ).toBe(false);
      expect(
        parseApprovalApiPayload({
          action: 'sendBackCompletion',
          completionId: 'c1',
          expectedKidId: ''
        }).ok
      ).toBe(false);
      expect(
        parseApprovalApiPayload({
          action: 'approveAllCompletions',
          targets: [{ completionId: 'c1', expectedSubmittedAt: '2026-06-15T18:00:00.000Z' }]
        }).ok
      ).toBe(false);
      expect(parseApprovalCompletionTargets('not-an-array').ok).toBe(false);
      expect(
        parseApprovalApiPayload({
          action: 'convertWantRequestToChore',
          requestId: '',
          chore: {
            name: 'Mow lawn',
            icon: 'plant',
            rewardCents: 100,
            mode: 'each',
            kidIds: ['kid-1'],
            repeat: 'daily',
            days: []
          }
        }).ok
      ).toBe(false);
      expect(
        parseApprovalApiPayload({
          action: 'convertWantRequestToChore',
          requestId: 'req-1',
          chore: {
            name: '',
            icon: 'plant',
            rewardCents: 100,
            mode: 'each',
            kidIds: ['kid-1'],
            repeat: 'daily',
            days: []
          }
        }).ok
      ).toBe(false);
      expect(
        parseApprovalApiPayload({
          action: 'sendBackCompletion',
          completionId: 'c1',
          reason: 'x'.repeat(161)
        }).ok
      ).toBe(false);
      expect(
        parseApprovalApiPayload({
          action: 'approveDidRequest',
          requestId: 'req-1',
          amountCents: 1.5
        }).ok
      ).toBe(false);
      expect(
        parseApprovalApiPayload({
          action: 'approveDidRequest',
          requestId: 'req-1',
          amountCents: 0
        }).ok
      ).toBe(false);
      expect(
        parseApprovalApiPayload({
          action: 'approveDidRequest',
          requestId: 'req-1',
          amountCents: 10001
        }).ok
      ).toBe(false);
      expect(parseApprovalApiPayload({ action: 'approveCashout', cashoutId: '' }).ok).toBe(false);
      expect(parseApprovalApiPayload({ action: 'denyCashout', cashoutId: '   ' }).ok).toBe(false);
    });
  });

  describe('commitApprovalAction', () => {
    it('posts JSON to /api/approvals with keepalive option and returns parsed result', async () => {
      const fetchImpl = vi.fn(async () => {
        return new Response(JSON.stringify({ ok: true, action: 'approveCompletion' }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      });

      const result = await commitApprovalAction(
        { action: 'approveCompletion', completionId: 'comp-1' },
        { keepalive: true, fetchImpl }
      );

      expect(result).toEqual({
        ok: true,
        status: 200,
        data: { ok: true, action: 'approveCompletion' }
      });
      expect(fetchImpl).toHaveBeenCalledWith('/api/approvals', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'approveCompletion', completionId: 'comp-1' }),
        keepalive: true
      });
    });

    it('returns error details when the server responds with a non-2xx status', async () => {
      const fetchImpl = vi.fn(async () => {
        return new Response(
          JSON.stringify({ error: 'Completion is not pending.', code: 'conflict' }),
          {
            status: 409,
            headers: { 'content-type': 'application/json' }
          }
        );
      });

      const result = await commitApprovalAction(
        { action: 'approveCompletion', completionId: 'comp-1' },
        { fetchImpl }
      );

      expect(result).toEqual({
        ok: false,
        status: 409,
        error: 'Completion is not pending.',
        code: 'conflict'
      });
    });
  });

  describe('deferred commit notices', () => {
    function createMemoryStorage(): DeferredNoticeStorageLike {
      const map = new Map<string, string>();
      return {
        getItem(key) {
          return map.get(key) ?? null;
        },
        setItem(key, value) {
          map.set(key, value);
        },
        removeItem(key) {
          map.delete(key);
        }
      };
    }

    it('records, reads, dismisses, and clears notices while dispatching change events', () => {
      const storage = createMemoryStorage();
      const dispatched: string[] = [];
      const eventTarget: Pick<EventTarget, 'dispatchEvent'> = {
        dispatchEvent(event) {
          dispatched.push(event.type);
          return true;
        }
      };

      const first = recordDeferredCommitNotice(
        {
          actionLabel: 'Approved Make bed ($0.50)',
          error: 'This completion changed since you loaded the approvals queue.'
        },
        { storage, eventTarget, now: () => 1_700_000_000_000 }
      );
      const second = recordDeferredCommitNotice(
        {
          actionLabel: 'Added "Mow lawn" as chore',
          error: 'Network error while saving approval action.',
          retryHref: '/manage/approve'
        },
        { storage, eventTarget, now: () => 1_700_000_001_000 }
      );

      expect(readDeferredCommitNotices({ storage })).toEqual([first, second]);
      expect(dispatched).toEqual([DEFERRED_COMMIT_NOTICE_EVENT, DEFERRED_COMMIT_NOTICE_EVENT]);

      const remaining = dismissDeferredCommitNotice(first.id, { storage, eventTarget });
      expect(remaining).toEqual([second]);
      expect(readDeferredCommitNotices({ storage })).toEqual([second]);

      clearDeferredCommitNotices({ storage, eventTarget });
      expect(readDeferredCommitNotices({ storage })).toEqual([]);
    });

    it('gracefully handles corrupt sessionStorage JSON', () => {
      const storage = createMemoryStorage();
      storage.setItem('choredojo:deferred-commit-notices', '{broken json');
      expect(readDeferredCommitNotices({ storage })).toEqual([]);
    });

    it('persists a provisional notice before flush settles and removes it on success', async () => {
      const storage = createMemoryStorage();
      let noticesDuringFlight = 0;

      const result = await commitWithDeferredNotice({
        payload: { action: 'approveCompletion', completionId: 'c1' },
        actionLabel: 'Approved Make bed ($0.50)',
        reason: 'flush',
        keepalive: true,
        isDestroyed: () => false,
        noticeOptions: { storage, eventTarget: null, now: () => 1_700_000_010_000 },
        commitFn: async () => {
          noticesDuringFlight = readDeferredCommitNotices({ storage }).length;
          return { ok: true, status: 200, data: {} };
        }
      });

      expect(result.ok).toBe(true);
      expect(noticesDuringFlight).toBe(1);
      expect(readDeferredCommitNotices({ storage })).toEqual([]);
    });

    it('persists the error notice on flush failure even when the component is not destroyed', async () => {
      const storage = createMemoryStorage();

      const result = await commitWithDeferredNotice({
        payload: { action: 'approveCompletion', completionId: 'c1' },
        actionLabel: 'Approved Make bed ($0.50)',
        reason: 'flush',
        keepalive: true,
        isDestroyed: () => false,
        noticeOptions: { storage, eventTarget: null, now: () => 1_700_000_020_000 },
        commitFn: async () => ({
          ok: false,
          status: 503,
          error: 'Service temporarily unavailable.'
        })
      });

      expect(result.ok).toBe(false);
      expect(readDeferredCommitNotices({ storage })).toMatchObject([
        {
          actionLabel: 'Approved Make bed ($0.50)',
          error: 'Service temporarily unavailable.',
          retryHref: '/manage/approve'
        }
      ]);
    });

    it('does not persist a sessionStorage notice for timeout failures while component is mounted', async () => {
      const storage = createMemoryStorage();

      const result = await commitWithDeferredNotice({
        payload: { action: 'approveCompletion', completionId: 'c1' },
        actionLabel: 'Approved Make bed ($0.50)',
        reason: 'timeout',
        keepalive: false,
        isDestroyed: () => false,
        noticeOptions: { storage, eventTarget: null },
        commitFn: async () => ({
          ok: false,
          status: 409,
          error: 'Completion changed.'
        })
      });

      expect(result.ok).toBe(false);
      expect(readDeferredCommitNotices({ storage })).toEqual([]);
    });
  });
});
