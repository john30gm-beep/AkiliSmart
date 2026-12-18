/**
 * Phase 0 Payload-First Security Test Suite for AkiliSmart Firestore Rules.
 * Designed for verification with @firebase/rules-unit-testing against the Dirty Dozen payloads.
 */
export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  { id: 1, name: 'Shadow field injection on users', collection: 'users', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Identity spoofing on subjects', collection: 'subjects', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Unverified email write on learners', collection: 'learners', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Overlong ID poisoning on subjects', collection: 'subjects', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Timestamp forgery on homeworkSessions', collection: 'homeworkSessions', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'PII blanket read on users', collection: 'users', operation: 'get', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Orphaned school class creation', collection: 'schools/missing/classes', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Terminal state mutation on completed session', collection: 'homeworkSessions', operation: 'update', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Immutable parentUid tampering on learners', collection: 'learners', operation: 'update', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Oversized questions array on cachedWorksheets', collection: 'cachedWorksheets', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Unauthorized cache overwrite', collection: 'cachedWorksheets', operation: 'update', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Unscoped list query on pastWorks', collection: 'pastWorks', operation: 'list', expected: 'PERMISSION_DENIED' }
];
