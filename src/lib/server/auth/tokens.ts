import { createHash, randomBytes, randomInt } from 'node:crypto';
import { DEVICE_LINK_CODE_LENGTH } from '$lib/server/domain/session-rules';

const SESSION_TOKEN_BYTES = 32;
const DEVICE_LINK_MAX_EXCLUSIVE = 10 ** DEVICE_LINK_CODE_LENGTH;
const DEVICE_LINK_CLEAN_PATTERN = /[\s-]+/g;
const DEVICE_LINK_VALID_PATTERN = /^[0-9]{6}$/;

const SESSION_TOKEN_HASH_PREFIX = 'choredojo:session:';
const DEVICE_LINK_HASH_PREFIX = 'choredojo:device-link:';

export interface GeneratedSessionToken {
  token: string;
  tokenHash: string;
}

export interface GeneratedDeviceLinkCode {
  code: string;
  codeHash: string;
}

export function hashSessionToken(token: string): string {
  if (typeof token !== 'string' || token.trim().length === 0) {
    throw new RangeError('Session token must be a non-empty string.');
  }
  return createHash('sha256').update(`${SESSION_TOKEN_HASH_PREFIX}${token}`, 'utf8').digest('hex');
}

export function generateSessionToken(): GeneratedSessionToken {
  const token = randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
  return {
    token,
    tokenHash: hashSessionToken(token)
  };
}

export function normalizeDeviceLinkCode(raw: string): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const cleaned = raw.replace(DEVICE_LINK_CLEAN_PATTERN, '');
  if (!DEVICE_LINK_VALID_PATTERN.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function hashDeviceLinkCode(code: string): string {
  const normalized = normalizeDeviceLinkCode(code);
  if (!normalized) {
    throw new RangeError(`Device link code must be ${DEVICE_LINK_CODE_LENGTH} numeric digits.`);
  }
  return createHash('sha256')
    .update(`${DEVICE_LINK_HASH_PREFIX}${normalized}`, 'utf8')
    .digest('hex');
}

export function generateDeviceLinkCode(): GeneratedDeviceLinkCode {
  const numeric = randomInt(0, DEVICE_LINK_MAX_EXCLUSIVE);
  const code = String(numeric).padStart(DEVICE_LINK_CODE_LENGTH, '0');
  return {
    code,
    codeHash: hashDeviceLinkCode(code)
  };
}
