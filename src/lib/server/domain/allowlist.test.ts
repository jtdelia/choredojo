import { describe, expect, it } from 'vitest';
import { isParentEmailAllowed, normalizeEmail, parseParentEmails } from './allowlist';

describe('PARENT_EMAILS allowlist', () => {
  it('parses comma-separated emails, trims whitespace, lowercases, and deduplicates', () => {
    expect(parseParentEmails('Alice@Example.com, bob@example.com , ALICE@example.com, ')).toEqual([
      'alice@example.com',
      'bob@example.com'
    ]);
  });

  it('handles undefined, empty, and whitespace-only values', () => {
    expect(parseParentEmails(undefined)).toEqual([]);
    expect(parseParentEmails('')).toEqual([]);
    expect(parseParentEmails('  , , \n ')).toEqual([]);
  });

  it('parses newline- or semicolon-separated entries cleanly', () => {
    expect(parseParentEmails('parent1@example.com\nParent2@Example.com')).toEqual([
      'parent1@example.com',
      'parent2@example.com'
    ]);
  });

  it('normalizes an email by trimming and lowercasing', () => {
    expect(normalizeEmail('  Parent@Example.COM  ')).toBe('parent@example.com');
  });

  it('matches allowlisted parent emails case-insensitively and rejects others', () => {
    const allowlist = parseParentEmails('Mom@Family.org, dad@family.org');

    expect(isParentEmailAllowed('mom@family.org', allowlist)).toBe(true);
    expect(isParentEmailAllowed('MOM@FAMILY.ORG', allowlist)).toBe(true);
    expect(isParentEmailAllowed('  Dad@Family.org ', allowlist)).toBe(true);

    expect(isParentEmailAllowed('stranger@family.org', allowlist)).toBe(false);
    expect(isParentEmailAllowed('', allowlist)).toBe(false);
    expect(isParentEmailAllowed('   ', allowlist)).toBe(false);
    expect(isParentEmailAllowed(null, allowlist)).toBe(false);
    expect(isParentEmailAllowed(undefined, allowlist)).toBe(false);
    expect(isParentEmailAllowed('mom@family.org', [])).toBe(false);
  });

  it('matches even when given an unnormalized allowlist array', () => {
    expect(isParentEmailAllowed('parent@example.com', ['  PARENT@Example.COM '])).toBe(true);
  });
});
