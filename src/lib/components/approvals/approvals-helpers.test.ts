import { describe, expect, it, vi } from 'vitest';
import {
  commitApprovalAction,
  formatApprovalDateLabel,
  formatCentsForInput,
  parseApprovalApiPayload,
  parseDollarInputToCents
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
    });

    it('rejects unknown actions and invalid parameters', () => {
      expect(parseApprovalApiPayload(null).ok).toBe(false);
      expect(parseApprovalApiPayload({ action: 'unknown' }).ok).toBe(false);
      expect(parseApprovalApiPayload({ action: 'approveCompletion', completionId: '' }).ok).toBe(
        false
      );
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
});
