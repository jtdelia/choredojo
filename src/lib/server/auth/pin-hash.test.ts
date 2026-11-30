import { describe, expect, it } from 'vitest';
import { DEFAULT_ARGON2_PIN_PARAMS, hashPin, verifyPin } from './pin-hash';

describe('PIN hashing with pure-JS argon2id', () => {
  it('hashes valid PINs into PHC argon2id strings with unique random salts and verifies matching PINs', async () => {
    const hashA = await hashPin('1234');
    const hashB = await hashPin('1234');

    expect(hashA).toMatch(/^\$argon2id\$v=19\$m=\d+,t=\d+,p=\d+\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    expect(hashA).not.toBe(hashB);
    expect(hashA).toContain(
      `m=${DEFAULT_ARGON2_PIN_PARAMS.m},t=${DEFAULT_ARGON2_PIN_PARAMS.t},p=${DEFAULT_ARGON2_PIN_PARAMS.p}`
    );

    expect(await verifyPin('1234', hashA)).toBe(true);
    expect(await verifyPin('1234', hashB)).toBe(true);
    expect(await verifyPin('1235', hashA)).toBe(false);
    expect(await verifyPin('12345', hashA)).toBe(false);
  });

  it('supports 8-digit PINs and rejects invalid PINs when hashing', async () => {
    const hash = await hashPin('00429988');
    expect(await verifyPin('00429988', hash)).toBe(true);
    expect(await verifyPin('00429989', hash)).toBe(false);

    await expect(hashPin('123')).rejects.toThrow(RangeError);
    await expect(hashPin('123456789')).rejects.toThrow(RangeError);
    await expect(hashPin('abcd')).rejects.toThrow(RangeError);
  });

  it('returns false without throwing for invalid candidate PINs or malformed stored hashes', async () => {
    const validHash = await hashPin('4321');

    expect(await verifyPin('', validHash)).toBe(false);
    expect(await verifyPin('12', validHash)).toBe(false);
    expect(await verifyPin('abcd', validHash)).toBe(false);

    for (const badHash of [
      '',
      'not-a-hash',
      '$argon2i$v=19$m=19456,t=2,p=1$aaaaaaaaaaaaaaaaaaaaaa$bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      '$argon2id$v=18$m=19456,t=2,p=1$aaaaaaaaaaaaaaaaaaaaaa$bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      '$argon2id$v=19$m=99999999,t=2,p=1$aaaaaaaaaaaaaaaaaaaaaa$bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      '$argon2id$v=19$m=19456,t=2,p=1$short$bbbb'
    ]) {
      expect(await verifyPin('4321', badHash)).toBe(false);
    }
  });
});
