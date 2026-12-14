import { createHash } from 'node:crypto';
import {
  FieldValue,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
  type WriteBatch
} from 'firebase-admin/firestore';
import { parseFamilyRecord } from './codecs';
import { getRuntimeFirestore } from './firestore';
import { FAMILY_DOC_PATH, StoreError, type FamilyRecord, type StoreErrorCode } from './types';

export const MAX_BATCH_OPERATIONS = 450;

export type BatchMutation =
  | { kind: 'delete'; ref: DocumentReference }
  | { kind: 'update'; ref: DocumentReference; data: Record<string, unknown> };

export interface StoreContext {
  resolveDb(): Firestore;
  familyRef(firestore?: Firestore): DocumentReference;
}

export interface FamilyTransactionContext {
  firestore: Firestore;
  tx: Transaction;
  famRef: DocumentReference;
}

export function createStoreContext(db?: Firestore): StoreContext {
  let cachedDb = db;

  function resolveDb(): Firestore {
    if (!cachedDb) {
      cachedDb = getRuntimeFirestore();
    }
    return cachedDb;
  }

  function familyRef(firestore?: Firestore): DocumentReference {
    return (firestore ?? resolveDb()).doc(FAMILY_DOC_PATH);
  }

  return {
    resolveDb,
    familyRef
  };
}

export function assertNever(value: never): never {
  throw new Error(`Unexpected store variant: ${String(value)}`);
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function isAlreadyExistsError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = 'code' in error ? (error as { code: unknown }).code : undefined;
  if (code === 6 || code === 'already-exists' || code === 'ALREADY_EXISTS') {
    return true;
  }
  const message = 'message' in error ? String((error as { message: unknown }).message) : '';
  return message.includes('ALREADY_EXISTS') || message.includes('Document already exists');
}

export function prefixUpperBound(prefix: string): string {
  const lastCharCode = prefix.charCodeAt(prefix.length - 1);
  return prefix.slice(0, -1) + String.fromCharCode(lastCharCode + 1);
}

export async function readOptionalDoc<T>(
  ref: DocumentReference,
  parse: (id: string, data: Record<string, unknown>) => T
): Promise<T | null> {
  const snap = await ref.get();
  if (!snap.exists) {
    return null;
  }
  const data = snap.data();
  if (!data) {
    return null;
  }
  return parse(snap.id, data);
}

export function requireFamilyFromSnapshot(snap: DocumentSnapshot): FamilyRecord {
  const data = snap.data();
  if (!snap.exists || !data) {
    throw new StoreError('family_not_found', 'Family has not been set up.');
  }
  return parseFamilyRecord(data);
}

export async function readRequiredFamily(
  tx: Transaction,
  famRef: DocumentReference
): Promise<FamilyRecord> {
  const famSnap = await tx.get(famRef);
  return requireFamilyFromSnapshot(famSnap);
}

export function requireDocFromSnapshot<T>(
  snap: DocumentSnapshot,
  parse: (id: string, data: Record<string, unknown>) => T,
  notFoundCode: StoreErrorCode,
  notFoundMessage: string
): T {
  const data = snap.data();
  if (!snap.exists || !data) {
    throw new StoreError(notFoundCode, notFoundMessage);
  }
  return parse(snap.id, data);
}

export function bumpFamilyRevision(
  tx: Transaction,
  famRef: DocumentReference,
  family: FamilyRecord
): number {
  const nextRev = family.rev + 1;
  tx.update(famRef, { rev: nextRev });
  return nextRev;
}

export function bumpFamilyRevisionInBatch(batch: WriteBatch, famRef: DocumentReference): void {
  batch.update(famRef, { rev: FieldValue.increment(1) });
}

export function runFamilyTransaction<T>(
  ctx: StoreContext,
  fn: (txCtx: FamilyTransactionContext) => Promise<T>
): Promise<T> {
  const firestore = ctx.resolveDb();
  const famRef = ctx.familyRef(firestore);
  return firestore.runTransaction((tx) => fn({ firestore, tx, famRef }));
}
