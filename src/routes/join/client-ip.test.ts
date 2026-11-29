import { describe, expect, it } from 'vitest';
import { resolveRateLimitKey } from './client-ip';

describe('resolveRateLimitKey', () => {
  it('ignores client-spoofed X-Forwarded-For outside Cloud Run and uses getClientAddress()', () => {
    const request = new Request('http://127.0.0.1:4173/join', {
      method: 'POST',
      headers: {
        'x-forwarded-for': '203.0.113.1, 198.51.100.2'
      }
    });

    expect(resolveRateLimitKey(request, () => '10.0.0.42', { trustCloudRunXff: false })).toBe(
      '10.0.0.42'
    );
  });

  it('uses the rightmost non-private IP under Cloud Run and ignores spoofed leading entries', () => {
    const request = new Request('https://choredojo.run.app/join', {
      method: 'POST',
      headers: {
        'x-forwarded-for': '203.0.113.99, 198.51.100.7, 10.128.0.5'
      }
    });

    expect(resolveRateLimitKey(request, () => '169.254.1.1', { trustCloudRunXff: true })).toBe(
      '198.51.100.7'
    );
  });

  it('falls back safely when getClientAddress throws or is unavailable', () => {
    const request = new Request('http://127.0.0.1:4173/join', { method: 'POST' });

    expect(
      resolveRateLimitKey(
        request,
        () => {
          throw new Error('no client address');
        },
        { trustCloudRunXff: false }
      )
    ).toBe('global');
  });
});
