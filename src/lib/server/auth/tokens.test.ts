import { describe, expect, it } from 'vitest';
import {
  generateDeviceLinkCode,
  generateSessionToken,
  hashDeviceLinkCode,
  hashSessionToken,
  normalizeDeviceLinkCode
} from './tokens';

describe('opaque session tokens and SHA-256 hashing', () => {
  it('generates cryptographically random URL-safe opaque tokens with deterministic SHA-256 hashes', () => {
    const first = generateSessionToken();
    const second = generateSessionToken();

    expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first.token).not.toBe(second.token);

    expect(first.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(first.tokenHash).toBe(hashSessionToken(first.token));
    expect(first.tokenHash).not.toBe(second.tokenHash);
    expect(first.tokenHash).not.toBe(first.token);
  });

  it('rejects empty session tokens when hashing', () => {
    expect(() => hashSessionToken('')).toThrow(RangeError);
    expect(() => hashSessionToken('   ')).toThrow(RangeError);
  });
});

describe('6-digit device link codes and SHA-256 hashing', () => {
  it('generates zero-padded 6-digit numeric codes with SHA-256 hashes', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const { code, codeHash } = generateDeviceLinkCode();
      expect(code).toMatch(/^\d{6}$/);
      expect(codeHash).toMatch(/^[0-9a-f]{64}$/);
      expect(codeHash).toBe(hashDeviceLinkCode(code));
      seen.add(code);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('normalizes whitespace and hyphens in 6-digit link codes and rejects invalid inputs', () => {
    expect(normalizeDeviceLinkCode('123456')).toBe('123456');
    expect(normalizeDeviceLinkCode('004 299')).toBe('004299');
    expect(normalizeDeviceLinkCode(' 123-456 ')).toBe('123456');

    expect(normalizeDeviceLinkCode('12345')).toBeNull();
    expect(normalizeDeviceLinkCode('1234567')).toBeNull();
    expect(normalizeDeviceLinkCode('12a456')).toBeNull();
    expect(normalizeDeviceLinkCode('')).toBeNull();

    expect(hashDeviceLinkCode('123-456')).toBe(hashDeviceLinkCode('123456'));
    expect(() => hashDeviceLinkCode('abc')).toThrow(RangeError);
  });

  it('domain-separates device link code hashes from session token hashes', () => {
    expect(hashDeviceLinkCode('123456')).not.toBe(hashSessionToken('123456'));
  });
});
