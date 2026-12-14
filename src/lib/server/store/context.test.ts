import {
  FieldValue,
  type DocumentReference,
  type DocumentSnapshot,
  type Transaction,
  type WriteBatch
} from 'firebase-admin/firestore';
import { describe, expect, it, vi } from 'vitest';
import { cloneDefaultBeltLadder, DEFAULT_BELT_LADDER } from '$lib/server/domain';
import {
  bumpFamilyRevision,
  bumpFamilyRevisionInBatch,
  isAlreadyExistsError,
  prefixUpperBound,
  requireDocFromSnapshot,
  requireFamilyFromSnapshot,
  sha256Hex
} from './context';
import { StoreError, type FamilyRecord } from './types';

function makeSnapshot(
  exists: boolean,
  id: string,
  data?: Record<string, unknown>
): DocumentSnapshot {
  return {
    exists,
    id,
    data: () => data
  } as unknown as DocumentSnapshot;
}

describe('store context helpers', () => {
  it('computes deterministic SHA-256 hex digests', () => {
    // Known FIPS 180-4 test vector for "abc"
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('detects Firestore ALREADY_EXISTS errors across code and message variants', () => {
    expect(isAlreadyExistsError({ code: 6 })).toBe(true);
    expect(isAlreadyExistsError({ code: 'already-exists' })).toBe(true);
    expect(isAlreadyExistsError({ code: 'ALREADY_EXISTS' })).toBe(true);
    expect(isAlreadyExistsError(new Error('6 ALREADY_EXISTS: doc exists'))).toBe(true);
    expect(isAlreadyExistsError(new Error('Document already exists'))).toBe(true);
    expect(isAlreadyExistsError({ code: 5, message: 'NOT_FOUND' })).toBe(false);
    expect(isAlreadyExistsError(null)).toBe(false);
    expect(isAlreadyExistsError('ALREADY_EXISTS')).toBe(false);
  });

  it('computes exclusive upper bounds for prefix range queries', () => {
    expect(prefixUpperBound('kid1_')).toBe('kid1`');
    expect(prefixUpperBound('abc')).toBe('abd');
  });

  it('parses an existing family snapshot or throws family_not_found', () => {
    const snap = makeSnapshot(true, 'main', {
      name: 'The Dojos',
      timezone: 'UTC',
      rev: 4
    });
    expect(requireFamilyFromSnapshot(snap)).toEqual({
      name: 'The Dojos',
      timezone: 'UTC',
      rev: 4,
      beltLadder: DEFAULT_BELT_LADDER
    });

    expect(() => requireFamilyFromSnapshot(makeSnapshot(false, 'main'))).toThrow(StoreError);
    try {
      requireFamilyFromSnapshot(makeSnapshot(false, 'main'));
    } catch (error) {
      expect(error).toMatchObject({ name: 'StoreError', code: 'family_not_found' });
    }
  });

  it('parses a required document snapshot or throws the requested StoreErrorCode', () => {
    const snap = makeSnapshot(true, 'doc-1', { label: 'hello' });
    const parsed = requireDocFromSnapshot(
      snap,
      (id, data) => ({ id, label: String(data.label) }),
      'chore_not_found',
      'missing'
    );
    expect(parsed).toEqual({ id: 'doc-1', label: 'hello' });

    expect(() =>
      requireDocFromSnapshot(
        makeSnapshot(false, 'doc-2'),
        (id) => id,
        'chore_not_found',
        'Chore missing'
      )
    ).toThrow(expect.objectContaining({ name: 'StoreError', code: 'chore_not_found' }));
  });

  it('increments family revision in transactions and write batches', () => {
    const famRef = { path: 'family/main' } as unknown as DocumentReference;
    const family: FamilyRecord = {
      name: 'The Dojos',
      timezone: 'UTC',
      rev: 7,
      beltLadder: cloneDefaultBeltLadder()
    };

    const txUpdate = vi.fn();
    const tx = { update: txUpdate } as unknown as Transaction;
    expect(bumpFamilyRevision(tx, famRef, family)).toBe(8);
    expect(txUpdate).toHaveBeenCalledWith(famRef, { rev: 8 });

    const batchUpdate = vi.fn();
    const batch = { update: batchUpdate } as unknown as WriteBatch;
    bumpFamilyRevisionInBatch(batch, famRef);
    expect(batchUpdate).toHaveBeenCalledWith(famRef, { rev: FieldValue.increment(1) });
  });
});
