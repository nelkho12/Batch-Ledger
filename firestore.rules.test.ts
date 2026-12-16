/**
 * Phase 0 Security Test Specification for BatchLedger Firestore Rules.
 * Documents the 12 adversarial "Dirty Dozen" assertions verified against firestore.rules.
 */
export interface DirtyDozenCase {
  id: string;
  targetPath: string;
  operation: 'create' | 'update' | 'delete' | 'get' | 'list';
  expectedOutcome: 'PERMISSION_DENIED';
  description: string;
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 'DD-01',
    targetPath: '/plants/uid-owner-1/materials/mat-test-1',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Reject unauthenticated material creation.'
  },
  {
    id: 'DD-02',
    targetPath: '/plants/uid-owner-1',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Reject email_verified == false workspace initialization.'
  },
  {
    id: 'DD-03',
    targetPath: '/plants/uid-victim-2/workstationUsers',
    operation: 'list',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Reject reading another user plant workspace or workstationUsers.'
  },
  {
    id: 'DD-04',
    targetPath: '/plants/uid-owner-1/materials/mat-test-2',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Reject ghost field (shadow update) not in keys().hasOnly().',
    payload: { id: 'mat-test-2', ghostFlag: true }
  },
  {
    id: 'DD-05',
    targetPath: '/plants/uid-owner-1/materials/mat-test-3',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Reject forged ownerUid != request.auth.uid.',
    payload: { id: 'mat-test-3', ownerUid: 'someone-else' }
  },
  {
    id: 'DD-06',
    targetPath: '/plants/uid-owner-1/materials/bad$id.with.dots',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Reject invalid document ID via isValidId().'
  },
  {
    id: 'DD-07',
    targetPath: '/plants/uid-owner-1/materials/mat-test-4',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Reject forged createdAt/updatedAt not equal to request.time.'
  },
  {
    id: 'DD-08',
    targetPath: '/plants/uid-owner-1/materials/mat-test-4',
    operation: 'update',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Reject mutation of immutable ownerUid or createdAt.'
  },
  {
    id: 'DD-09',
    targetPath: '/plants/uid-owner-1/batches/bat-released-1',
    operation: 'update',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Reject modification of a terminal Released BatchRun.'
  },
  {
    id: 'DD-10',
    targetPath: '/plants/uid-owner-1/jobOrders/jo-1/eventLogs/evt-1',
    operation: 'delete',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Reject deletion of immutable StockMovement or ProductionEventLog records.'
  },
  {
    id: 'DD-11',
    targetPath: '/plants/uid-owner-1/materials/mat-test-5',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Reject oversized name string > 160 chars or allergens > 15 items.'
  },
  {
    id: 'DD-12',
    targetPath: '/plants/uid-owner-1/workstationUsers',
    operation: 'list',
    expectedOutcome: 'PERMISSION_DENIED',
    description: 'Reject unfiltered list query missing ownerUid == request.auth.uid filter.'
  }
];
