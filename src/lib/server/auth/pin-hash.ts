import { randomBytes, timingSafeEqual } from 'node:crypto';
import { argon2idAsync } from '@noble/hashes/argon2.js';
import { assertValidPin, isValidPin } from '$lib/server/domain/pin';

export interface Argon2PinParams {
  /** Memory cost in KiB (OWASP minimum: 19456 = 19 MiB). */
  m: number;
  /** Iterations / time cost. */
  t: number;
  /** Parallelism lanes. */
  p: number;
  /** Output key length in bytes. */
  dkLen: number;
}

export const DEFAULT_ARGON2_PIN_PARAMS: Readonly<Argon2PinParams> = Object.freeze({
  m: 19456,
  t: 2,
  p: 1,
  dkLen: 32
});

const SALT_LENGTH_BYTES = 16;
const MIN_SALT_BYTES = 8;
const MAX_SALT_BYTES = 64;
const MIN_DK_LEN = 16;
const MAX_DK_LEN = 64;
const MIN_MEMORY_KIB = 8;
const MAX_MEMORY_KIB = 131072; // 128 MiB cap to keep verification safe within 512 MiB Cloud Run container
const MIN_ITERATIONS = 1;
const MAX_ITERATIONS = 16;
const MIN_PARALLELISM = 1;
const MAX_PARALLELISM = 4;

const PHC_PATTERN =
  /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9_-]+)\$([A-Za-z0-9_-]+)$/;

const textEncoder = new TextEncoder();

interface ParsedPhcHash {
  m: number;
  t: number;
  p: number;
  salt: Buffer;
  digest: Buffer;
}

function parsePhcHash(encoded: string): ParsedPhcHash | null {
  const match = PHC_PATTERN.exec(encoded);
  if (!match) {
    return null;
  }

  const m = Number(match[1]);
  const t = Number(match[2]);
  const p = Number(match[3]);

  if (
    !Number.isSafeInteger(m) ||
    !Number.isSafeInteger(t) ||
    !Number.isSafeInteger(p) ||
    m < MIN_MEMORY_KIB ||
    m > MAX_MEMORY_KIB ||
    t < MIN_ITERATIONS ||
    t > MAX_ITERATIONS ||
    p < MIN_PARALLELISM ||
    p > MAX_PARALLELISM ||
    m < 8 * p
  ) {
    return null;
  }

  const salt = Buffer.from(match[4], 'base64url');
  const digest = Buffer.from(match[5], 'base64url');

  if (
    salt.length < MIN_SALT_BYTES ||
    salt.length > MAX_SALT_BYTES ||
    digest.length < MIN_DK_LEN ||
    digest.length > MAX_DK_LEN
  ) {
    return null;
  }

  return { m, t, p, salt, digest };
}

export async function hashPin(pin: string, overrides?: Partial<Argon2PinParams>): Promise<string> {
  assertValidPin(pin);

  const params: Argon2PinParams = {
    m: overrides?.m ?? DEFAULT_ARGON2_PIN_PARAMS.m,
    t: overrides?.t ?? DEFAULT_ARGON2_PIN_PARAMS.t,
    p: overrides?.p ?? DEFAULT_ARGON2_PIN_PARAMS.p,
    dkLen: overrides?.dkLen ?? DEFAULT_ARGON2_PIN_PARAMS.dkLen
  };

  const salt = randomBytes(SALT_LENGTH_BYTES);
  const derived = await argon2idAsync(textEncoder.encode(pin), salt, {
    m: params.m,
    t: params.t,
    p: params.p,
    dkLen: params.dkLen
  });

  const saltB64 = salt.toString('base64url');
  const digestB64 = Buffer.from(derived).toString('base64url');

  return `$argon2id$v=19$m=${params.m},t=${params.t},p=${params.p}$${saltB64}$${digestB64}`;
}

export async function verifyPin(pin: string, encodedHash: string): Promise<boolean> {
  if (!isValidPin(pin) || typeof encodedHash !== 'string') {
    return false;
  }

  const parsed = parsePhcHash(encodedHash);
  if (!parsed) {
    return false;
  }

  const derived = await argon2idAsync(textEncoder.encode(pin), parsed.salt, {
    m: parsed.m,
    t: parsed.t,
    p: parsed.p,
    dkLen: parsed.digest.length
  });

  const derivedBuf = Buffer.from(derived);
  if (derivedBuf.length !== parsed.digest.length) {
    return false;
  }

  return timingSafeEqual(derivedBuf, parsed.digest);
}
