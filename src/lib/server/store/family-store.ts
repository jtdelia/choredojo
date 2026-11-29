import type { Firestore } from 'firebase-admin/firestore';
import { getRuntimeFirestore } from './firestore';

export const FAMILY_DOC_PATH = 'family/main';

export interface FamilyRecord {
  name: string;
  timezone: string;
  rev: number;
}

export interface FamilyStore {
  getFamily(): Promise<FamilyRecord | null>;
}

function parseFamilyRecord(data: Record<string, unknown>): FamilyRecord {
  const { name, timezone, rev } = data;
  if (typeof name !== 'string' || name.trim() === '') {
    throw new Error(`Invalid ${FAMILY_DOC_PATH} document: "name" must be a non-empty string.`);
  }
  if (typeof timezone !== 'string' || timezone.trim() === '') {
    throw new Error(`Invalid ${FAMILY_DOC_PATH} document: "timezone" must be a non-empty string.`);
  }
  if (typeof rev !== 'number' || !Number.isInteger(rev) || rev < 0) {
    throw new Error(`Invalid ${FAMILY_DOC_PATH} document: "rev" must be a non-negative integer.`);
  }

  return { name, timezone, rev };
}

export function createFamilyStore(db?: Firestore): FamilyStore {
  let cachedDb = db;

  function resolveDb(): Firestore {
    if (!cachedDb) {
      cachedDb = getRuntimeFirestore();
    }
    return cachedDb;
  }

  return {
    async getFamily(): Promise<FamilyRecord | null> {
      const snapshot = await resolveDb().doc(FAMILY_DOC_PATH).get();
      if (!snapshot.exists) {
        return null;
      }

      const data = snapshot.data();
      if (!data) {
        return null;
      }

      return parseFamilyRecord(data);
    }
  };
}
