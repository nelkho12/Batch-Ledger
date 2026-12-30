import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import type {
  AuditTrailEntry,
  BatchRun,
  InventoryLot,
  JobOrder,
  ManufacturingDatabase,
  PlcBatchLink,
  PlcConfigRecord,
  PlcJob,
  PlcMaterialCode,
  PlcRecord,
  ProductionEventLog,
  RawMaterial,
  Recipe,
  RecipeApprovalHistoryEntry,
  RecipeRevisionSnapshot,
  ScaleCalibrationRecord,
  ScaleDevice,
  StockMovement,
  WorkstationUser
} from '../src/types.ts';
import { createSeedDatabase } from './seed.ts';
import { getPermissionLabels, sanitizePermissionKeys } from '../src/utils/permissions.ts';
import { normalizeTouchscreenSettings } from '../src/utils/touchscreenSettings.ts';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;

const adminApp = getApps().length ? getApp() : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAdminAuth(adminApp);

const DOCS_PARENT = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents`;
const REST_BASE = `https://firestore.googleapis.com/v1/${DOCS_PARENT}`;

type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

interface FirestoreDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

interface FirestoreCommitWrite {
  update?: {
    name: string;
    fields: Record<string, FirestoreValue>;
  };
  delete?: string;
  updateMask?: {
    fieldPaths: string[];
  };
  updateTransforms?: {
    fieldPath: string;
    setToServerValue: 'REQUEST_TIME';
  }[];
  currentDocument?: {
    exists: boolean;
  };
}

interface StructuredOrder {
  field: string;
  direction: 'ASCENDING' | 'DESCENDING';
}

interface StructuredFilter {
  field: string;
  op: 'EQUAL' | 'GREATER_THAN' | 'LESS_THAN';
  value: unknown;
}

export interface PageMeta {
  hasMore: boolean;
  nextCursor: string | null;
}

export interface PaginatedResult<T> {
  items: T[];
  hasMore: boolean;
  nextCursor: string | null;
}

interface RequestFirebaseContext {
  token: string;
  uid: string;
  email?: string;
  pendingDirtyDb?: ManufacturingDatabase;
}

const requestStorage = new AsyncLocalStorage<RequestFirebaseContext>();

export type CloudSubcollection =
  | 'workstationUsers'
  | 'materials'
  | 'lots'
  | 'recipes'
  | 'jobOrders'
  | 'batches'
  | 'movements'
  | 'scales'
  | 'calibrationLogs'
  | 'auditTrail'
  | 'plcConfigs'
  | 'plcMaterialCodes'
  | 'plcBatchLinks'
  | 'plcJobs'
  | 'plcRecords';

const ORDERED_MUTABLE_COLLECTIONS: CloudSubcollection[] = [
  'workstationUsers',
  'materials',
  'recipes',
  'scales',
  'lots',
  'jobOrders',
  'batches',
  'plcConfigs',
  'plcMaterialCodes',
  'plcBatchLinks',
  'plcJobs'
];

const ORDERED_APPEND_COLLECTIONS: CloudSubcollection[] = [
  'movements',
  'calibrationLogs',
  'auditTrail',
  'plcRecords'
];

const INITIAL_PAGE_LIMITS = {
  materials: 200,
  scales: 50,
  recipes: 100,
  workstationUsers: 100,
  lots: 100,
  jobOrders: 50,
  batches: 50,
  movements: 25,
  calibrationLogs: 25,
  auditTrail: 25,
  plcConfigs: 5,
  plcMaterialCodes: 500,
  plcBatchLinks: 300,
  plcJobs: 300,
  plcRecords: 200
} as const;

interface SyncedDocSnapshot {
  json: string;
  ownerUid: string;
  fields: Record<string, unknown>;
}

interface UserWorkspaceState {
  uid: string;
  authHydrated: boolean;
  workspaceHydrated: boolean;
  db: ManufacturingDatabase | null;
  syncedPlantJson: string;
  syncedPlantFields: Record<string, unknown>;
  collections: Record<CloudSubcollection, Map<string, SyncedDocSnapshot>>;
  subcollections: Map<string, Map<string, SyncedDocSnapshot>>;
  pagination: {
    lots: PageMeta;
    jobOrders: PageMeta;
    batches: PageMeta;
    movements: PageMeta;
    calibrationLogs: PageMeta;
    auditTrail: PageMeta;
  };
  authHydrationPromise: Promise<void> | null;
  workspaceHydrationPromise: Promise<void> | null;
  writeChain: Promise<void>;
}

function createEmptyCollectionsMap(): Record<CloudSubcollection, Map<string, SyncedDocSnapshot>> {
  return {
    workstationUsers: new Map(),
    materials: new Map(),
    lots: new Map(),
    recipes: new Map(),
    jobOrders: new Map(),
    batches: new Map(),
    movements: new Map(),
    scales: new Map(),
    calibrationLogs: new Map(),
    auditTrail: new Map(),
    plcConfigs: new Map(),
    plcMaterialCodes: new Map(),
    plcBatchLinks: new Map(),
    plcJobs: new Map(),
    plcRecords: new Map()
  };
}

function createDefaultPagination(): UserWorkspaceState['pagination'] {
  return {
    lots: { hasMore: false, nextCursor: null },
    jobOrders: { hasMore: false, nextCursor: null },
    batches: { hasMore: false, nextCursor: null },
    movements: { hasMore: false, nextCursor: null },
    calibrationLogs: { hasMore: false, nextCursor: null },
    auditTrail: { hasMore: false, nextCursor: null }
  };
}

const userWorkspaces = new Map<string, UserWorkspaceState>();

function getOrCreateUserWorkspace(uid: string): UserWorkspaceState {
  let state = userWorkspaces.get(uid);
  if (!state) {
    state = {
      uid,
      authHydrated: false,
      workspaceHydrated: false,
      db: null,
      syncedPlantJson: '',
      syncedPlantFields: {},
      collections: createEmptyCollectionsMap(),
      subcollections: new Map(),
      pagination: createDefaultPagination(),
      authHydrationPromise: null,
      workspaceHydrationPromise: null,
      writeChain: Promise.resolve()
    };
    userWorkspaces.set(uid, state);
  }
  return state;
}

function plantDocNameForUid(uid: string): string {
  return `${DOCS_PARENT}/plants/${uid}`;
}

export class FirebaseAuthError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 401) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface VerifiedFirebaseToken {
  uid: string;
  email?: string;
  emailVerified: boolean;
}

const verifiedTokenCache = new Map<string, { claims: VerifiedFirebaseToken; cacheUntilMs: number }>();

function tokenCacheKey(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function getCachedVerifiedToken(token: string): VerifiedFirebaseToken | null {
  const key = tokenCacheKey(token);
  const hit = verifiedTokenCache.get(key);
  if (!hit) return null;
  if (Date.now() >= hit.cacheUntilMs) {
    verifiedTokenCache.delete(key);
    return null;
  }
  return hit.claims;
}

export async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseToken> {
  if (!token || token.split('.').length !== 3) {
    throw new FirebaseAuthError('Invalid Firebase authentication token.', 401);
  }
  const cached = getCachedVerifiedToken(token);
  if (cached) return cached;

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.uid) {
      throw new FirebaseAuthError('Firebase token missing user subject.', 401);
    }
    if (decoded.email_verified !== true) {
      throw new FirebaseAuthError('Verified Google email is required for cloud access.', 403);
    }
    const claims: VerifiedFirebaseToken = {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: true
    };
    const expMs = decoded.exp ? decoded.exp * 1000 : Date.now() + 60_000;
    const cacheUntilMs = Math.min(expMs - 5_000, Date.now() + 60_000);
    if (cacheUntilMs > Date.now()) {
      if (verifiedTokenCache.size > 500) {
        const now = Date.now();
        for (const [k, v] of verifiedTokenCache) {
          if (now >= v.cacheUntilMs) verifiedTokenCache.delete(k);
        }
      }
      verifiedTokenCache.set(tokenCacheKey(token), { claims, cacheUntilMs });
    }
    return claims;
  } catch (err) {
    if (err instanceof FirebaseAuthError) throw err;
    throw new FirebaseAuthError('Invalid or expired Google sign-in token. Please sign in again.', 401);
  }
}

export function decodeFirebaseToken(token: string): VerifiedFirebaseToken {
  const ctx = requestStorage.getStore();
  if (ctx && ctx.token === token) {
    return { uid: ctx.uid, email: ctx.email, emailVerified: true };
  }
  const cached = getCachedVerifiedToken(token);
  if (!cached) {
    throw new FirebaseAuthError('Firebase authentication token has not been verified.', 401);
  }
  return cached;
}

async function resolveVerifiedFirebaseClaims(token: string): Promise<VerifiedFirebaseToken> {
  const ctx = requestStorage.getStore();
  if (ctx && ctx.token === token) {
    return { uid: ctx.uid, email: ctx.email, emailVerified: true };
  }
  return verifyFirebaseIdToken(token);
}

export function runWithFirebaseContext<T>(
  token: string,
  verified: VerifiedFirebaseToken,
  fn: () => T
): T {
  return requestStorage.run(
    {
      token,
      uid: verified.uid,
      email: verified.email
    },
    fn
  );
}

export function getActiveFirebaseContext(): { token: string; uid: string; email?: string } | null {
  const ctx = requestStorage.getStore();
  if (!ctx) return null;
  return { token: ctx.token, uid: ctx.uid, email: ctx.email };
}

export function getActiveUserDb(): ManufacturingDatabase | null {
  const ctx = requestStorage.getStore();
  if (!ctx) return null;
  const state = userWorkspaces.get(ctx.uid);
  return state?.db ?? null;
}

export function setActiveUserDb(db: ManufacturingDatabase): boolean {
  const ctx = requestStorage.getStore();
  if (!ctx) return false;
  const state = getOrCreateUserWorkspace(ctx.uid);
  state.db = db;
  ctx.pendingDirtyDb = db;
  return true;
}

export function readActiveUserDbSnapshot(): string | null {
  const db = getActiveUserDb();
  if (!db) return null;
  return JSON.stringify(db);
}

export function restoreActiveUserDbSnapshot(snapshot: string | null): boolean {
  const ctx = requestStorage.getStore();
  if (!ctx) return false;
  const state = getOrCreateUserWorkspace(ctx.uid);
  state.db = snapshot ? (JSON.parse(snapshot) as ManufacturingDatabase) : null;
  return true;
}

export function markCloudDirtyIfActive(db: ManufacturingDatabase): void {
  const ctx = requestStorage.getStore();
  if (ctx) {
    const state = getOrCreateUserWorkspace(ctx.uid);
    state.db = db;
    ctx.pendingDirtyDb = db;
  }
}

export function consumePendingDirtyDb(): ManufacturingDatabase | undefined {
  const ctx = requestStorage.getStore();
  if (!ctx?.pendingDirtyDb) return undefined;
  const dirty = ctx.pendingDirtyDb;
  ctx.pendingDirtyDb = undefined;
  return dirty;
}

function stableStringify(val: unknown): string {
  if (val === null || typeof val !== 'object') {
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return `[${val.map((item) => stableStringify(item)).join(',')}]`;
  }
  const keys = Object.keys(val as Record<string, unknown>).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify((val as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

function stripUndefinedDeep(val: unknown): unknown {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string' || typeof val === 'boolean') return val;
  if (Array.isArray(val)) {
    return val
      .map((item) => stripUndefinedDeep(item))
      .filter((item) => item !== undefined);
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const cleaned = stripUndefinedDeep(v);
      if (cleaned !== undefined) {
        out[k] = cleaned;
      }
    }
    return out;
  }
  return undefined;
}

function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    if (Number.isInteger(val) && Math.abs(val) <= Number.MAX_SAFE_INTEGER) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((item) => item !== undefined).map(toFirestoreValue)
      }
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFirestoreFields(obj: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

function fromFirestoreValue(val: FirestoreValue): unknown {
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('stringValue' in val) return val.stringValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values ?? []).map(fromFirestoreValue);
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields ?? {})) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

function fromFirestoreFields(fields?: Record<string, FirestoreValue>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

function docIdFromName(name: string): string {
  const parts = name.split('/');
  return parts[parts.length - 1] || '';
}

function clampStr(val: unknown, maxLen: number): string {
  const s = typeof val === 'string' ? val : String(val ?? '');
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function clampOptStr(val: unknown, maxLen: number): string | undefined {
  if (val === undefined || val === null) return undefined;
  const s = typeof val === 'string' ? val : String(val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function clampArr<T>(val: unknown, maxLen: number): T[] {
  return Array.isArray(val) ? (val.slice(0, maxLen) as T[]) : [];
}

function toPlantFields(db: ManufacturingDatabase, ownerUid: string): Record<string, unknown> {
  return stripUndefinedDeep({
    id: ownerUid,
    ownerUid,
    name: 'BatchLedger Plant',
    weightUnit: db.systemSettings?.weightUnit === 'g' ? 'g' : 'kg',
    touchscreenSettings: normalizeTouchscreenSettings(db.systemSettings?.touchscreenSettings),
    ...(db.systemSettings?.jobHoldAccessBackfilled ? { jobHoldAccessBackfilled: true } : {}),
    ...(db.systemSettings?.counters ? { counters: db.systemSettings.counters } : {}),
    authSetupComplete: Boolean(db.authSetupComplete),
    updatedBy: clampOptStr(db.systemSettings?.updatedBy, 120),
    updatedAtIso: clampOptStr(db.systemSettings?.updatedAt, 40)
  }) as Record<string, unknown>;
}

function toCollectionDocFields(
  col: CloudSubcollection,
  item: Record<string, unknown>,
  ownerUid: string
): Record<string, unknown> {
  if (col === 'materials') {
    return stripUndefinedDeep({
      ...item,
      ownerUid,
      sku: clampStr(item.sku, 64),
      name: clampStr(item.name, 160),
      category: clampStr(item.category, 80),
      storageRequirement: clampStr(item.storageRequirement, 80),
      allergens: clampArr<string>(item.allergens, 15).map((a) => clampStr(a, 128)),
      ...(item.ghsHazards !== undefined
        ? { ghsHazards: clampArr<string>(item.ghsHazards, 10).map((g) => clampStr(g, 128)) }
        : {}),
      ghsSafetyText: clampOptStr(item.ghsSafetyText, 300),
      barcode: clampOptStr(item.barcode, 120)
    }) as Record<string, unknown>;
  }
  if (col === 'lots') {
    return stripUndefinedDeep({
      ...item,
      ownerUid,
      lotCode: clampStr(item.lotCode, 80),
      supplierName: clampOptStr(item.supplierName, 160),
      coaNumber: clampStr(item.coaNumber, 100),
      receivedDate: clampStr(item.receivedDate, 32),
      expiryDate: clampStr(item.expiryDate, 32),
      qaVerifiedBy: clampOptStr(item.qaVerifiedBy, 120),
      qaNotes: clampOptStr(item.qaNotes, 400),
      storageZone: clampStr(item.storageZone, 100)
    }) as Record<string, unknown>;
  }
  if (col === 'recipes') {
    const { updatedAt, approvalHistory, versionHistory, ...rest } = item;
    void approvalHistory;
    void versionHistory;
    return stripUndefinedDeep({
      ...rest,
      ownerUid,
      code: clampStr(rest.code, 64),
      name: clampStr(rest.name, 160),
      revision: clampStr(rest.revision, 32),
      category: clampStr(rest.category, 80),
      storageInstructions: clampStr(rest.storageInstructions, 400),
      ingredients: clampArr(rest.ingredients, 100),
      ...(rest.processSteps !== undefined ? { processSteps: clampArr(rest.processSteps, 60) } : {}),
      ccpSteps: clampArr(rest.ccpSteps, 40),
      approvedBy: clampStr(rest.approvedBy, 120),
      submittedForQaAt: clampOptStr(rest.submittedForQaAt, 40),
      submittedForQaBy: clampOptStr(rest.submittedForQaBy, 120),
      submittedForQaById: clampOptStr(rest.submittedForQaById, 128),
      updatedAtIso: clampStr(updatedAt || new Date().toISOString().slice(0, 10), 40)
    }) as Record<string, unknown>;
  }
  if (col === 'jobOrders') {
    const { createdAt, eventLogs, ...rest } = item;
    void eventLogs;
    return stripUndefinedDeep({
      ...rest,
      ownerUid,
      jobNumber: clampStr(rest.jobNumber, 64),
      recipeCode: clampStr(rest.recipeCode, 64),
      recipeName: clampStr(rest.recipeName, 160),
      recipeRevision: clampStr(rest.recipeRevision, 32),
      customerOrOrderRef: clampStr(rest.customerOrOrderRef, 200),
      scheduledDate: clampStr(rest.scheduledDate, 32),
      dueDate: clampStr(rest.dueDate, 32),
      validUntil: clampOptStr(rest.validUntil, 32),
      productionLine: clampStr(rest.productionLine, 120),
      supervisor: clampStr(rest.supervisor, 120),
      notes: clampStr(rest.notes, 1500),
      completedAt: clampOptStr(rest.completedAt, 40),
      heldAt: clampOptStr(rest.heldAt, 40),
      heldBy: clampOptStr(rest.heldBy, 120),
      holdReason: clampOptStr(rest.holdReason, 400),
      batchIds: clampArr<string>(rest.batchIds, 100).map((b) => clampStr(b, 128)),
      createdAtIso: clampStr(createdAt || new Date().toISOString(), 40)
    }) as Record<string, unknown>;
  }
  if (col === 'batches') {
    return stripUndefinedDeep({
      ...item,
      ownerUid,
      batchNumber: clampStr(item.batchNumber, 64),
      finishedLotCode: clampStr(item.finishedLotCode, 80),
      jobOrderId: clampOptStr(item.jobOrderId, 128),
      jobNumber: clampOptStr(item.jobNumber, 64),
      batchSequenceLabel: clampOptStr(item.batchSequenceLabel, 64),
      recipeCode: clampStr(item.recipeCode, 64),
      recipeName: clampStr(item.recipeName, 160),
      recipeRevision: clampStr(item.recipeRevision, 32),
      productionLine: clampStr(item.productionLine, 120),
      leadOperator: clampStr(item.leadOperator, 120),
      plannedDate: clampStr(item.plannedDate, 32),
      startedAt: clampOptStr(item.startedAt, 40),
      completedAt: clampOptStr(item.completedAt, 40),
      expiryDate: clampOptStr(item.expiryDate, 32),
      allergensDeclared: clampArr<string>(item.allergensDeclared, 15).map((a) => clampStr(a, 128)),
      allocations: clampArr(item.allocations, 150),
      stepRecords: clampArr(item.stepRecords, 60),
      ccpLogs: clampArr(item.ccpLogs, 40),
      pausedAt: clampOptStr(item.pausedAt, 40),
      pausedBy: clampOptStr(item.pausedBy, 120),
      checkAndAdjustNotes: clampOptStr(item.checkAndAdjustNotes, 400),
      ...(item.pickingItems !== undefined ? { pickingItems: clampArr(item.pickingItems, 150) } : {}),
      ...(item.collationItems !== undefined ? { collationItems: clampArr(item.collationItems, 150) } : {}),
      collationVessel: clampOptStr(item.collationVessel, 120),
      qaReleaseBy: clampOptStr(item.qaReleaseBy, 120),
      qaReleaseAt: clampOptStr(item.qaReleaseAt, 40),
      qaReleaseNotes: clampOptStr(item.qaReleaseNotes, 400)
    }) as Record<string, unknown>;
  }
  if (col === 'movements') {
    return stripUndefinedDeep({
      ...item,
      ownerUid,
      timestamp: clampStr(item.timestamp, 40),
      lotCode: clampStr(item.lotCode, 80),
      materialName: clampStr(item.materialName, 160),
      referenceId: clampStr(item.referenceId, 120),
      operator: clampStr(item.operator, 120),
      notes: clampStr(item.notes, 400)
    }) as Record<string, unknown>;
  }
  if (col === 'workstationUsers') {
    const { hasPin, ...rest } = item;
    void hasPin;
    const functionAccess = Array.isArray(rest.functionAccess)
      ? sanitizePermissionKeys(rest.functionAccess as string[]).slice(0, 40)
      : [];
    const permissions = Array.isArray(rest.permissions)
      ? clampArr<string>(rest.permissions, 40).map((p) => clampStr(p, 128))
      : getPermissionLabels(functionAccess).slice(0, 40);
    return stripUndefinedDeep({
      ...rest,
      ownerUid,
      name: clampStr(rest.name, 120),
      badgeBarcode: clampStr(rest.badgeBarcode, 64),
      functionAccess,
      permissions,
      pinHash: clampOptStr(rest.pinHash, 300)
    }) as Record<string, unknown>;
  }
  if (col === 'scales') {
    const scale = { ...item };
    if (!scale.nextCalibrationDue) {
      scale.nextCalibrationDue = String(scale.lastCalibratedAt || new Date().toISOString()).slice(0, 10);
    }
    return stripUndefinedDeep({
      ...scale,
      ownerUid,
      name: clampStr(scale.name, 120),
      model: clampStr(scale.model, 120),
      lastCalibratedAt: clampStr(scale.lastCalibratedAt, 40),
      nextCalibrationDue: clampStr(scale.nextCalibrationDue, 40),
      certificateNumber: clampOptStr(scale.certificateNumber, 80),
      certificateExpiryDate: clampOptStr(scale.certificateExpiryDate, 32),
      lastCommunicationAt: clampOptStr(scale.lastCommunicationAt, 40),
      lastError: clampOptStr(scale.lastError, 480)
    }) as Record<string, unknown>;
  }
  if (col === 'calibrationLogs') {
    return stripUndefinedDeep({
      ...item,
      ownerUid,
      scaleName: clampStr(item.scaleName, 120),
      timestamp: clampStr(item.timestamp, 40),
      operator: clampStr(item.operator, 120),
      standard: clampOptStr(item.standard, 64),
      testType: clampOptStr(item.testType, 80),
      certificateNumber: clampOptStr(item.certificateNumber, 80),
      certificateExpiryDate: clampOptStr(item.certificateExpiryDate, 32),
      testWeightClass: clampOptStr(item.testWeightClass, 32),
      testWeightSerial: clampOptStr(item.testWeightSerial, 80),
      ...(item.weightChecks !== undefined ? { weightChecks: clampArr(item.weightChecks, 20) } : {}),
      notes: clampOptStr(item.notes, 400)
    }) as Record<string, unknown>;
  }
  if (col === 'auditTrail') {
    return stripUndefinedDeep({
      ...item,
      ownerUid,
      timestamp: clampStr(item.timestamp, 40),
      category: clampStr(item.category, 64),
      entityRef: clampStr(item.entityRef, 120),
      action: clampStr(item.action, 160),
      details: clampStr(item.details, 1950),
      operator: clampStr(item.operator, 120),
      secondSigner: clampOptStr(item.secondSigner, 120)
    }) as Record<string, unknown>;
  }
  if (col === 'plcConfigs') {
    return stripUndefinedDeep({
      id: clampStr(item.id || 'default', 128),
      ownerUid,
      enabled: Boolean(item.enabled),
      stationName: clampStr(item.stationName, 120),
      pairingKeyHash: clampOptStr(item.pairingKeyHash, 300),
      pairingKeyPrefix: clampOptStr(item.pairingKeyPrefix, 32),
      pairingKeyCreatedAt: clampOptStr(item.pairingKeyCreatedAt, 40),
      simulatePlc: Boolean(item.simulatePlc),
      bridgeVersion: clampOptStr(item.bridgeVersion, 64),
      plcConnected: Boolean(item.plcConnected),
      lastHeartbeatAt: clampOptStr(item.lastHeartbeatAt, 40),
      lastRecordReceivedAt: clampOptStr(item.lastRecordReceivedAt, 40),
      nextJobNumber: Math.max(1, Math.trunc(Number(item.nextJobNumber) || 1)),
      nextBatchNumber: Math.max(1, Math.trunc(Number(item.nextBatchNumber) || 1)),
      updatedBy: clampOptStr(item.updatedBy, 120),
      updatedAtIso: clampOptStr(item.updatedAtIso, 40)
    }) as Record<string, unknown>;
  }
  if (col === 'plcMaterialCodes') {
    return stripUndefinedDeep({
      id: clampStr(item.id || item.materialId, 128),
      ownerUid,
      materialId: clampStr(item.materialId, 128),
      plcCode: Math.min(999999, Math.max(1, Math.trunc(Number(item.plcCode) || 1)))
    }) as Record<string, unknown>;
  }
  if (col === 'plcBatchLinks') {
    return stripUndefinedDeep({
      id: clampStr(item.id || item.batchId, 128),
      ownerUid,
      batchId: clampStr(item.batchId, 128),
      plcBatchNumber: Math.max(1, Math.trunc(Number(item.plcBatchNumber) || 1)),
      plcPaused: Boolean(item.plcPaused),
      pauseReason: clampOptStr(item.pauseReason, 400),
      pauseBy: clampOptStr(item.pauseBy, 120),
      pauseAt: clampOptStr(item.pauseAt, 40),
      ...(item.pausedJobNumber !== undefined
        ? { pausedJobNumber: Math.max(0, Math.trunc(Number(item.pausedJobNumber) || 0)) }
        : {}),
      hasSimulatedWeight: Boolean(item.hasSimulatedWeight),
      simulatedAt: clampOptStr(item.simulatedAt, 40)
    }) as Record<string, unknown>;
  }
  if (col === 'plcJobs') {
    return stripUndefinedDeep({
      id: clampStr(item.id, 128),
      ownerUid,
      jobNumber: Math.max(1, Math.trunc(Number(item.jobNumber) || 1)),
      batchNumber: Math.max(1, Math.trunc(Number(item.batchNumber) || 1)),
      lineNumber: Math.max(1, Math.trunc(Number(item.lineNumber) || 1)),
      materialCode: Math.min(999999, Math.max(1, Math.trunc(Number(item.materialCode) || 1))),
      targetGrams: Math.max(1, Math.trunc(Number(item.targetGrams) || 1)),
      toleranceGrams: Math.max(0, Math.trunc(Number(item.toleranceGrams) || 0)),
      batchId: clampStr(item.batchId, 128),
      batchCode: clampStr(item.batchCode, 64),
      materialId: clampStr(item.materialId, 128),
      materialName: clampStr(item.materialName, 160),
      sku: clampStr(item.sku, 64),
      lotId: clampStr(item.lotId, 128),
      lotCode: clampStr(item.lotCode, 80),
      entryId: clampStr(item.entryId, 128),
      stationName: clampStr(item.stationName, 120),
      status: item.status,
      ...(item.actualGrams !== undefined
        ? { actualGrams: Math.max(0, Math.trunc(Number(item.actualGrams) || 0)) }
        : {}),
      ...(item.alarmCode !== undefined
        ? { alarmCode: Math.max(0, Math.trunc(Number(item.alarmCode) || 0)) }
        : {}),
      errorReason: clampOptStr(item.errorReason, 400),
      simulated: Boolean(item.simulated),
      ...(item.retryOfJobNumber !== undefined
        ? { retryOfJobNumber: Math.max(0, Math.trunc(Number(item.retryOfJobNumber) || 0)) }
        : {}),
      sentAt: clampOptStr(item.sentAt, 40),
      acceptedAt: clampOptStr(item.acceptedAt, 40),
      completedAt: clampOptStr(item.completedAt, 40),
      createdBy: clampStr(item.createdBy, 120),
      createdAtIso: clampStr(item.createdAtIso, 40)
    }) as Record<string, unknown>;
  }
  if (col === 'plcRecords') {
    const rawPayloadObj =
      item.rawPayload && typeof item.rawPayload === 'object' && !Array.isArray(item.rawPayload)
        ? (item.rawPayload as Record<string, unknown>)
        : {};
    const limitedRaw: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rawPayloadObj).slice(0, 40)) {
      if (v !== undefined) {
        limitedRaw[clampStr(k, 64)] = typeof v === 'string' ? clampStr(v, 400) : v;
      }
    }
    return stripUndefinedDeep({
      id: clampStr(item.id, 128),
      ownerUid,
      recordKey: clampStr(item.recordKey, 200),
      recordNumber: Math.max(0, Math.trunc(Number(item.recordNumber) || 0)),
      plcSessionId: clampStr(item.plcSessionId, 128),
      jobNumber: Math.max(0, Math.trunc(Number(item.jobNumber) || 0)),
      batchNumber: Math.max(0, Math.trunc(Number(item.batchNumber) || 0)),
      lineNumber: Math.max(0, Math.trunc(Number(item.lineNumber) || 0)),
      materialCode: Math.max(0, Math.trunc(Number(item.materialCode) || 0)),
      actualGrams: Math.trunc(Number(item.actualGrams) || 0),
      alarmCode: Math.max(0, Math.trunc(Number(item.alarmCode) || 0)),
      recordTime: clampStr(item.recordTime, 64),
      rawPayload: limitedRaw,
      matchStatus: item.matchStatus,
      failureReason: clampOptStr(item.failureReason, 400),
      simulated: Boolean(item.simulated),
      processedAtIso: clampStr(item.processedAtIso, 40)
    }) as Record<string, unknown>;
  }
  return stripUndefinedDeep({
    ...item,
    ownerUid
  }) as Record<string, unknown>;
}

function toRecipeApprovalFields(
  entry: RecipeApprovalHistoryEntry,
  recipeId: string,
  ownerUid: string
): Record<string, unknown> {
  return stripUndefinedDeep({
    id: entry.id,
    ownerUid,
    recipeId,
    timestamp: clampStr(entry.timestamp, 40),
    revision: clampStr(entry.revision, 32),
    action: clampStr(entry.action, 64),
    fromStatus: clampOptStr(entry.fromStatus, 32),
    toStatus: entry.toStatus,
    actor: clampStr(entry.actor, 120),
    actorRole: clampStr(entry.actorRole, 64),
    comment: clampOptStr(entry.comment, 400)
  }) as Record<string, unknown>;
}

function toRecipeRevisionFields(
  snap: RecipeRevisionSnapshot,
  recipeId: string,
  ownerUid: string
): Record<string, unknown> {
  return stripUndefinedDeep({
    id: snap.id,
    ownerUid,
    recipeId,
    revision: clampStr(snap.revision, 32),
    status: snap.status,
    updatedAtIso: clampStr(snap.updatedAt, 40),
    approvedBy: clampStr(snap.approvedBy, 120),
    standardBatchSizeKg: snap.standardBatchSizeKg,
    expectedYieldPct: snap.expectedYieldPct,
    shelfLifeDays: snap.shelfLifeDays,
    confidential: snap.confidential,
    ingredients: clampArr(snap.ingredients, 100),
    changeSummary: clampStr(snap.changeSummary, 400),
    savedBy: clampStr(snap.savedBy, 120)
  }) as Record<string, unknown>;
}

function toJobOrderEventFields(
  evt: ProductionEventLog,
  jobOrderId: string,
  ownerUid: string
): Record<string, unknown> {
  return stripUndefinedDeep({
    id: evt.id,
    ownerUid,
    jobOrderId,
    timestamp: clampStr(evt.timestamp, 40),
    batchNumber: clampStr(evt.batchNumber, 64),
    phase: clampStr(evt.phase, 64),
    action: clampStr(evt.action, 160),
    details: clampStr(evt.details, 580),
    operator: clampStr(evt.operator, 120),
    status: evt.status
  }) as Record<string, unknown>;
}

function fromCollectionDocFields<T>(col: CloudSubcollection, raw: Record<string, unknown>): T {
  const { ownerUid, createdAt, updatedAt, ...rest } = raw;
  void ownerUid;
  void createdAt;
  void updatedAt;

  if (col === 'recipes') {
    const { updatedAtIso, ...recipeRest } = rest;
    return {
      ...recipeRest,
      updatedAt: String(updatedAtIso || new Date().toISOString().slice(0, 10)),
      approvalHistory: Array.isArray(recipeRest.approvalHistory) ? recipeRest.approvalHistory : [],
      versionHistory: Array.isArray(recipeRest.versionHistory) ? recipeRest.versionHistory : []
    } as T;
  }
  if (col === 'jobOrders') {
    const { createdAtIso, ...joRest } = rest;
    return {
      ...joRest,
      createdAt: String(createdAtIso || new Date().toISOString()),
      eventLogs: Array.isArray(joRest.eventLogs) ? joRest.eventLogs : []
    } as T;
  }
  return rest as T;
}

function fromSubcollectionDoc<T>(kind: 'approvals' | 'revisions' | 'eventLogs', raw: Record<string, unknown>): T {
  const { ownerUid, createdAt, updatedAt, recipeId, jobOrderId, ...rest } = raw;
  void ownerUid;
  void createdAt;
  void updatedAt;
  void recipeId;
  void jobOrderId;

  if (kind === 'revisions') {
    const { updatedAtIso, ...revRest } = rest;
    return {
      ...revRest,
      updatedAt: String(updatedAtIso || new Date().toISOString().slice(0, 10))
    } as T;
  }
  return rest as T;
}

function getCollectionArray(db: ManufacturingDatabase, col: CloudSubcollection): { id: string }[] {
  switch (col) {
    case 'workstationUsers':
      return db.users;
    case 'materials':
      return db.materials;
    case 'lots':
      return db.lots;
    case 'recipes':
      return db.recipes;
    case 'jobOrders':
      return db.jobOrders;
    case 'batches':
      return db.batches;
    case 'movements':
      return db.movements;
    case 'scales':
      return db.scales;
    case 'calibrationLogs':
      return db.calibrationLogs;
    case 'auditTrail':
      return db.auditTrail;
    case 'plcConfigs':
      return (db.plcConfigs ??= []);
    case 'plcMaterialCodes':
      return (db.plcMaterialCodes ??= []);
    case 'plcBatchLinks':
      return (db.plcBatchLinks ??= []);
    case 'plcJobs':
      return (db.plcJobs ??= []);
    case 'plcRecords':
      return (db.plcRecords ??= []);
  }
}

async function parseFirestoreError(res: Response): Promise<string> {
  try {
    const json = (await res.json()) as { error?: { message?: string; status?: string } };
    return json?.error?.message || `Firestore request failed (${res.status})`;
  } catch {
    return `Firestore request failed (${res.status})`;
  }
}

function buildCompositeFilter(filters: StructuredFilter[]) {
  const mapped = filters.map((f) => ({
    fieldFilter: {
      field: { fieldPath: f.field },
      op: f.op,
      value: toFirestoreValue(f.value)
    }
  }));
  if (mapped.length === 1) return mapped[0];
  return {
    compositeFilter: {
      op: 'AND',
      filters: mapped
    }
  };
}

async function executeRunQuery(
  parentDocRelativePath: string,
  collectionId: string,
  token: string,
  options: {
    filters: StructuredFilter[];
    orderBy?: StructuredOrder[];
    limit?: number;
    startAfterValues?: unknown[];
    selectFields?: string[];
  }
): Promise<FirestoreDocument[]> {
  const parentName = parentDocRelativePath ? `${DOCS_PARENT}/${parentDocRelativePath}` : DOCS_PARENT;
  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId }],
    where: buildCompositeFilter(options.filters)
  };
  if (options.orderBy && options.orderBy.length > 0) {
    structuredQuery.orderBy = options.orderBy.map((o) => ({
      field: { fieldPath: o.field },
      direction: o.direction
    }));
  }
  if (options.startAfterValues && options.startAfterValues.length > 0) {
    structuredQuery.startAt = {
      values: options.startAfterValues.map(toFirestoreValue),
      before: false
    };
  }
  if (options.limit && options.limit > 0) {
    structuredQuery.limit = options.limit;
  }
  if (options.selectFields && options.selectFields.length > 0) {
    structuredQuery.select = {
      fields: options.selectFields.map((fieldPath) => ({ fieldPath }))
    };
  }

  const res = await fetch(`${REST_BASE}/${parentDocRelativePath ? `${parentDocRelativePath}:runQuery` : ':runQuery'}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ structuredQuery })
  });

  if (!res.ok) {
    const msg = await parseFirestoreError(res);
    // Fallback if composite index from firestore.indexes.json has not been provisioned yet
    if (res.status === 400 && /index|FAILED_PRECONDITION/i.test(msg)) {
      const ownerFilter = options.filters.find((f) => f.field === 'ownerUid');
      if (ownerFilter && (options.filters.length > 1 || (options.orderBy?.length ?? 0) > 0)) {
        const fallbackBody = {
          structuredQuery: {
            from: [{ collectionId }],
            where: buildCompositeFilter([ownerFilter]),
            limit: Math.max(options.limit ? options.limit * 4 : 200, 200)
          }
        };
        const fallbackRes = await fetch(
          `${REST_BASE}/${parentDocRelativePath ? `${parentDocRelativePath}:runQuery` : ':runQuery'}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`
            },
            body: JSON.stringify(fallbackBody)
          }
        );
        if (fallbackRes.ok) {
          const rows = (await fallbackRes.json()) as { document?: FirestoreDocument }[];
          let docs = rows.map((r) => r.document).filter((d): d is FirestoreDocument => Boolean(d));
          // Apply remaining filters & sort in memory so UI & security stay exact
          const extraFilters = options.filters.filter((f) => f.field !== 'ownerUid');
          if (extraFilters.length > 0) {
            docs = docs.filter((doc) => {
              const fields = fromFirestoreFields(doc.fields);
              return extraFilters.every((ef) => {
                const v = fields[ef.field];
                if (ef.op === 'EQUAL') return v === ef.value;
                return true;
              });
            });
          }
          if (options.orderBy && options.orderBy.length > 0) {
            const ord = options.orderBy[0];
            docs.sort((a, b) => {
              const va = String(fromFirestoreFields(a.fields)[ord.field] ?? '');
              const vb = String(fromFirestoreFields(b.fields)[ord.field] ?? '');
              return ord.direction === 'DESCENDING' ? vb.localeCompare(va) : va.localeCompare(vb);
            });
          }
          if (options.startAfterValues && options.startAfterValues.length > 0 && options.orderBy?.[0]) {
            const cursorVal = String(options.startAfterValues[0] ?? '');
            const ord = options.orderBy[0];
            const idx = docs.findIndex((d) => {
              const v = String(fromFirestoreFields(d.fields)[ord.field] ?? '');
              return ord.direction === 'DESCENDING' ? v < cursorVal : v > cursorVal;
            });
            docs = idx >= 0 ? docs.slice(idx) : [];
          }
          if (options.limit && options.limit > 0) {
            docs = docs.slice(0, options.limit);
          }
          return docs;
        }
      }
    }

    throw new FirebaseAuthError(
      `Failed loading ${collectionId}: ${msg}`,
      res.status === 401 || res.status === 403 ? res.status : 500
    );
  }

  void parentName;
  const rows = (await res.json()) as { document?: FirestoreDocument }[];
  return rows.map((r) => r.document).filter((d): d is FirestoreDocument => Boolean(d));
}

async function queryOwnerCollectionPage(
  plantId: string,
  col: CloudSubcollection,
  uid: string,
  token: string,
  options: {
    extraFilters?: StructuredFilter[];
    orderBy?: StructuredOrder[];
    limit: number;
    cursor?: string | null;
  }
): Promise<{ docs: FirestoreDocument[]; hasMore: boolean; nextCursor: string | null }> {
  const fetchLimit = options.limit + 1;
  const startAfterValues = options.cursor ? [options.cursor] : undefined;
  const docs = await executeRunQuery(`plants/${plantId}`, col, token, {
    filters: [{ field: 'ownerUid', op: 'EQUAL', value: uid }, ...(options.extraFilters ?? [])],
    orderBy: options.orderBy,
    limit: fetchLimit,
    startAfterValues
  });

  const hasMore = docs.length > options.limit;
  const pageDocs = hasMore ? docs.slice(0, options.limit) : docs;
  let nextCursor: string | null = null;
  if (hasMore && pageDocs.length > 0 && options.orderBy?.[0]) {
    const lastFields = fromFirestoreFields(pageDocs[pageDocs.length - 1].fields);
    const ordField = options.orderBy[0].field;
    const rawVal = lastFields[ordField];
    nextCursor = rawVal !== undefined && rawVal !== null ? String(rawVal) : null;
  }

  return { docs: pageDocs, hasMore, nextCursor };
}

function summarizeCommitWrite(w: FirestoreCommitWrite): string {
  const prefix = `${DOCS_PARENT}/`;
  const stripPrefix = (name: string) => (name.startsWith(prefix) ? name.slice(prefix.length) : name);
  if (w.delete) return `delete ${stripPrefix(w.delete)}`;
  const docPath = w.update?.name ? stripPrefix(w.update.name) : 'unknown';
  const op = w.currentDocument?.exists === false ? 'create' : 'update';
  const fields = w.updateMask?.fieldPaths ?? Object.keys(w.update?.fields ?? {});
  return `${op} ${docPath} [${fields.slice(0, 12).join(',')}${fields.length > 12 ? ',...' : ''}]`;
}

async function commitWrites(writes: FirestoreCommitWrite[], token: string): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < writes.length; i += CHUNK_SIZE) {
    const chunk = writes.slice(i, i + CHUNK_SIZE);
    const res = await fetch(`${REST_BASE}:commit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ writes: chunk })
    });
    if (!res.ok) {
      const msg = await parseFirestoreError(res);
      console.error(
        `Firestore commit failed (${res.status}): ${msg} | writes:`,
        chunk.slice(0, 15).map(summarizeCommitWrite)
      );
      throw new FirebaseAuthError(
        `Cloud save failed: ${msg}`,
        res.status === 401 || res.status === 403 ? res.status : 500
      );
    }
  }
}

function buildCreateWrite(docName: string, fieldsObj: Record<string, unknown>): FirestoreCommitWrite {
  return {
    update: {
      name: docName,
      fields: toFirestoreFields(fieldsObj)
    },
    updateTransforms: [
      { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }
    ],
    currentDocument: { exists: false }
  };
}

function buildMinimalUpdateWrite(
  docName: string,
  nextFields: Record<string, unknown>,
  prevFields: Record<string, unknown>
): FirestoreCommitWrite | null {
  const allKeys = new Set([...Object.keys(prevFields), ...Object.keys(nextFields)]);
  const changedFieldPaths: string[] = [];
  const partialFields: Record<string, unknown> = {};

  for (const key of allKeys) {
    if (key === 'createdAt' || key === 'updatedAt') continue;
    const nextVal = nextFields[key];
    const prevVal = prevFields[key];
    if (stableStringify(nextVal) !== stableStringify(prevVal)) {
      changedFieldPaths.push(key);
      if (nextVal !== undefined) {
        partialFields[key] = nextVal;
      }
    }
  }

  if (changedFieldPaths.length === 0) return null;

  return {
    update: {
      name: docName,
      fields: toFirestoreFields(partialFields)
    },
    updateMask: {
      fieldPaths: changedFieldPaths
    },
    updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    currentDocument: { exists: true }
  };
}

function getOrCreateSubcolMap(
  state: UserWorkspaceState,
  subcolPath: string
): Map<string, SyncedDocSnapshot> {
  let map = state.subcollections.get(subcolPath);
  if (!map) {
    map = new Map();
    state.subcollections.set(subcolPath, map);
  }
  return map;
}

function snapshotAllSeededState(
  state: UserWorkspaceState,
  db: ManufacturingDatabase,
  ownerUid: string
): FirestoreCommitWrite[] {
  const plantFields = toPlantFields(db, ownerUid);
  state.syncedPlantFields = plantFields;
  state.syncedPlantJson = stableStringify(plantFields);
  state.collections = createEmptyCollectionsMap();
  state.subcollections = new Map();

  const plantName = plantDocNameForUid(ownerUid);
  const writes: FirestoreCommitWrite[] = [buildCreateWrite(plantName, plantFields)];

  const allCols = [...ORDERED_MUTABLE_COLLECTIONS, ...ORDERED_APPEND_COLLECTIONS];
  for (const col of allCols) {
    const items = getCollectionArray(db, col);
    for (const item of items) {
      const fields = toCollectionDocFields(col, item as unknown as Record<string, unknown>, ownerUid);
      state.collections[col].set(item.id, {
        json: stableStringify(fields),
        ownerUid,
        fields
      });
      writes.push(buildCreateWrite(`${plantName}/${col}/${item.id}`, fields));

      if (col === 'recipes') {
        const rec = item as unknown as Recipe;
        for (const apr of rec.approvalHistory ?? []) {
          const aprFields = toRecipeApprovalFields(apr, rec.id, ownerUid);
          const subPath = `recipes/${rec.id}/approvals`;
          getOrCreateSubcolMap(state, subPath).set(apr.id, {
            json: stableStringify(aprFields),
            ownerUid,
            fields: aprFields
          });
          writes.push(buildCreateWrite(`${plantName}/${subPath}/${apr.id}`, aprFields));
        }
        for (const rev of rec.versionHistory ?? []) {
          const revFields = toRecipeRevisionFields(rev, rec.id, ownerUid);
          const subPath = `recipes/${rec.id}/revisions`;
          getOrCreateSubcolMap(state, subPath).set(rev.id, {
            json: stableStringify(revFields),
            ownerUid,
            fields: revFields
          });
          writes.push(buildCreateWrite(`${plantName}/${subPath}/${rev.id}`, revFields));
        }
      }

      if (col === 'jobOrders') {
        const jo = item as unknown as JobOrder;
        for (const evt of jo.eventLogs ?? []) {
          const evtFields = toJobOrderEventFields(evt, jo.id, ownerUid);
          const subPath = `jobOrders/${jo.id}/eventLogs`;
          getOrCreateSubcolMap(state, subPath).set(evt.id, {
            json: stableStringify(evtFields),
            ownerUid,
            fields: evtFields
          });
          writes.push(buildCreateWrite(`${plantName}/${subPath}/${evt.id}`, evtFields));
        }
      }
    }
  }

  return writes;
}

async function tryMigrateLegacyMainPlant(
  uid: string,
  token: string,
  state: UserWorkspaceState
): Promise<boolean> {
  const legacyRes = await fetch(`${REST_BASE}/plants/main`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!legacyRes.ok) return false;

  const plantDoc = (await legacyRes.json()) as FirestoreDocument;
  const plantRaw = fromFirestoreFields(plantDoc.fields);
  if (plantRaw.ownerUid !== uid) return false;

  const allCols: CloudSubcollection[] = [...ORDERED_MUTABLE_COLLECTIONS, ...ORDERED_APPEND_COLLECTIONS];
  const docArrays = await Promise.all(
    allCols.map((col) =>
      executeRunQuery('plants/main', col, token, {
        filters: [{ field: 'ownerUid', op: 'EQUAL', value: uid }],
        limit: 500
      })
    )
  );

  const parsedByCol = {} as Record<CloudSubcollection, unknown[]>;
  allCols.forEach((col, idx) => {
    parsedByCol[col] = docArrays[idx].map((doc) =>
      fromCollectionDocFields(col, fromFirestoreFields(doc.fields))
    );
  });

  const legacyUsers = parsedByCol.workstationUsers as WorkstationUser[];
  const legacyDb: ManufacturingDatabase = {
    systemSettings: {
      weightUnit: plantRaw.weightUnit === 'g' ? 'g' : 'kg',
      touchscreenSettings: normalizeTouchscreenSettings(plantRaw.touchscreenSettings),
      updatedBy: plantRaw.updatedBy ? String(plantRaw.updatedBy) : undefined,
      updatedAt: plantRaw.updatedAtIso ? String(plantRaw.updatedAtIso) : undefined
    },
    authSetupComplete: Boolean(plantRaw.authSetupComplete),
    materials: parsedByCol.materials as RawMaterial[],
    lots: parsedByCol.lots as InventoryLot[],
    recipes: parsedByCol.recipes as Recipe[],
    jobOrders: parsedByCol.jobOrders as JobOrder[],
    batches: parsedByCol.batches as BatchRun[],
    movements: parsedByCol.movements as StockMovement[],
    scales: parsedByCol.scales as ScaleDevice[],
    calibrationLogs: parsedByCol.calibrationLogs as ScaleCalibrationRecord[],
    users: legacyUsers.length > 0 ? legacyUsers : createSeedDatabase().users,
    auditTrail: parsedByCol.auditTrail as AuditTrailEntry[]
  };

  const writes = snapshotAllSeededState(state, legacyDb, uid);
  await commitWrites(writes, token);
  state.db = legacyDb;
  state.authHydrated = true;
  state.workspaceHydrated = true;
  return true;
}

/**
 * Lightweight pre-login hydration: fetches ONLY the owner's /plants/{uid} doc
 * and /plants/{uid}/workstationUsers (never scanning manufacturing logs/recipes/inventory).
 */
export async function ensureAuthHydratedFromFirestore(token: string): Promise<void> {
  const decoded = await verifyFirebaseIdToken(token);
  const uid = decoded.uid;
  const state = getOrCreateUserWorkspace(uid);
  if (state.authHydrated && state.db) return;

  if (state.authHydrationPromise) {
    await state.authHydrationPromise;
    return;
  }

  state.authHydrationPromise = (async () => {
    const plantRes = await fetch(`${REST_BASE}/plants/${uid}`, {
      headers: { Authorization: `Bearer ${token}` }
    });

    if (plantRes.status === 404) {
      const migrated = await tryMigrateLegacyMainPlant(uid, token, state);
      if (migrated) return;

      const seedDb = createSeedDatabase();
      const writes = snapshotAllSeededState(state, seedDb, uid);
      await commitWrites(writes, token);
      state.db = seedDb;
      state.authHydrated = true;
      state.workspaceHydrated = true;
      return;
    }

    if (!plantRes.ok) {
      const msg = await parseFirestoreError(plantRes);
      throw new FirebaseAuthError(
        `Unable to access Firebase plant workspace: ${msg}`,
        plantRes.status === 401 || plantRes.status === 403 ? plantRes.status : 500
      );
    }

    const plantDoc = (await plantRes.json()) as FirestoreDocument;
    const plantRaw = fromFirestoreFields(plantDoc.fields);
    const { createdAt: _pC, updatedAt: _pU, ...plantWithoutTime } = plantRaw;
    void _pC;
    void _pU;
    state.syncedPlantFields = plantWithoutTime;
    state.syncedPlantJson = stableStringify(plantWithoutTime);

    const userPage = await queryOwnerCollectionPage(uid, 'workstationUsers', uid, token, {
      limit: INITIAL_PAGE_LIMITS.workstationUsers
    });

    const userMap = new Map<string, SyncedDocSnapshot>();
    const users: WorkstationUser[] = [];
    for (const doc of userPage.docs) {
      const raw = fromFirestoreFields(doc.fields);
      const id = String(raw.id || docIdFromName(doc.name));
      const { createdAt, updatedAt, ...fieldsNoTime } = raw;
      void createdAt;
      void updatedAt;
      userMap.set(id, {
        json: stableStringify(fieldsNoTime),
        ownerUid: uid,
        fields: fieldsNoTime
      });
      users.push(fromCollectionDocFields<WorkstationUser>('workstationUsers', raw));
    }

    let effectiveUsers = users;
    if (users.length === 0) {
      effectiveUsers = createSeedDatabase().users;
      const plantName = plantDocNameForUid(uid);
      const userWrites = effectiveUsers.map((usr) => {
        const fields = toCollectionDocFields(
          'workstationUsers',
          usr as unknown as Record<string, unknown>,
          uid
        );
        userMap.set(usr.id, {
          json: stableStringify(fields),
          ownerUid: uid,
          fields
        });
        return buildCreateWrite(`${plantName}/workstationUsers/${usr.id}`, fields);
      });
      await commitWrites(userWrites, token);
    }

    let jobHoldAccessBackfilled = plantRaw.jobHoldAccessBackfilled === true;
    if (users.length > 0 && !jobHoldAccessBackfilled) {
      const plantName = plantDocNameForUid(uid);
      const backfillWrites: FirestoreCommitWrite[] = [];
      effectiveUsers = effectiveUsers.map((usr) => {
        if (
          (usr.role === 'Supervisor' || usr.role === 'Administrator') &&
          (!Array.isArray(usr.functionAccess) || !usr.functionAccess.includes('action:jobHold'))
        ) {
          const nextAccess = sanitizePermissionKeys([
            ...(Array.isArray(usr.functionAccess) ? usr.functionAccess : []),
            'action:jobHold'
          ]);
          const nextUsr: WorkstationUser = {
            ...usr,
            functionAccess: nextAccess,
            permissions: getPermissionLabels(nextAccess)
          };
          const prevSnap = userMap.get(usr.id);
          const nextFields = toCollectionDocFields(
            'workstationUsers',
            nextUsr as unknown as Record<string, unknown>,
            uid
          );
          if (prevSnap) {
            const w = buildMinimalUpdateWrite(
              `${plantName}/workstationUsers/${usr.id}`,
              nextFields,
              prevSnap.fields
            );
            if (w) backfillWrites.push(w);
          }
          userMap.set(usr.id, {
            json: stableStringify(nextFields),
            ownerUid: uid,
            fields: nextFields
          });
          return nextUsr;
        }
        return usr;
      });
      const nextPlantFields: Record<string, unknown> = {
        ...plantWithoutTime,
        jobHoldAccessBackfilled: true
      };
      const plantBackfillWrite = buildMinimalUpdateWrite(
        plantName,
        nextPlantFields,
        plantWithoutTime
      );
      if (plantBackfillWrite) {
        backfillWrites.push(plantBackfillWrite);
      }
      if (backfillWrites.length > 0) {
        await commitWrites(backfillWrites, token);
      }
      state.syncedPlantFields = nextPlantFields;
      state.syncedPlantJson = stableStringify(nextPlantFields);
      jobHoldAccessBackfilled = true;
    }

    state.collections.workstationUsers = userMap;
    const rawCounters =
      plantRaw.counters && typeof plantRaw.counters === 'object' && !Array.isArray(plantRaw.counters)
        ? (plantRaw.counters as { batchSeq?: number; jobOrderSeq?: number; calSeq?: number })
        : undefined;
    if (!state.db) {
      state.db = {
        systemSettings: {
          weightUnit: plantRaw.weightUnit === 'g' ? 'g' : 'kg',
          touchscreenSettings: normalizeTouchscreenSettings(plantRaw.touchscreenSettings),
          jobHoldAccessBackfilled,
          ...(rawCounters ? { counters: rawCounters } : {}),
          updatedBy: plantRaw.updatedBy ? String(plantRaw.updatedBy) : undefined,
          updatedAt: plantRaw.updatedAtIso ? String(plantRaw.updatedAtIso) : undefined
        },
        authSetupComplete: Boolean(plantRaw.authSetupComplete),
        materials: [],
        lots: [],
        recipes: [],
        jobOrders: [],
        batches: [],
        movements: [],
        scales: [],
        calibrationLogs: [],
        users: effectiveUsers,
        auditTrail: []
      };
    } else {
      state.db.users = effectiveUsers;
      state.db.authSetupComplete = Boolean(plantRaw.authSetupComplete);
      state.db.systemSettings = {
        weightUnit: plantRaw.weightUnit === 'g' ? 'g' : 'kg',
        touchscreenSettings: normalizeTouchscreenSettings(plantRaw.touchscreenSettings),
        jobHoldAccessBackfilled,
        ...(rawCounters ? { counters: rawCounters } : {}),
        updatedBy: plantRaw.updatedBy ? String(plantRaw.updatedBy) : undefined,
        updatedAt: plantRaw.updatedAtIso ? String(plantRaw.updatedAtIso) : undefined
      };
    }
    state.authHydrated = true;
  })().finally(() => {
    state.authHydrationPromise = null;
  });

  await state.authHydrationPromise;
}

/**
 * Post-login workspace hydration: queries ONLY bounded operational slices using
 * ownerUid-scoped structured queries and loads initial compact pages of large logs.
 */
export async function ensureWorkspaceHydratedFromFirestore(token: string): Promise<void> {
  await ensureAuthHydratedFromFirestore(token);
  const decoded = await verifyFirebaseIdToken(token);
  const uid = decoded.uid;
  const state = getOrCreateUserWorkspace(uid);
  if (state.workspaceHydrated && state.db) return;

  if (state.workspaceHydrationPromise) {
    await state.workspaceHydrationPromise;
    return;
  }

  state.workspaceHydrationPromise = (async () => {
    const [
      materialsRes,
      scalesRes,
      recipesRes,
      lotsRes,
      jobOrdersRes,
      batchesRes,
      movementsRes,
      calibrationLogsRes,
      auditTrailRes,
      plcConfigsRes,
      plcMaterialCodesRes,
      plcBatchLinksRes,
      plcJobsRes,
      plcRecordsRes,
      activeQueuedJobsRes,
      activeSentJobsRes,
      activeAcceptedJobsRes
    ] = await Promise.all([
      queryOwnerCollectionPage(uid, 'materials', uid, token, {
        orderBy: [{ field: 'sku', direction: 'ASCENDING' }],
        limit: INITIAL_PAGE_LIMITS.materials
      }),
      queryOwnerCollectionPage(uid, 'scales', uid, token, {
        limit: INITIAL_PAGE_LIMITS.scales
      }),
      queryOwnerCollectionPage(uid, 'recipes', uid, token, {
        orderBy: [{ field: 'code', direction: 'ASCENDING' }],
        limit: INITIAL_PAGE_LIMITS.recipes
      }),
      queryOwnerCollectionPage(uid, 'lots', uid, token, {
        orderBy: [{ field: 'expiryDate', direction: 'ASCENDING' }],
        limit: INITIAL_PAGE_LIMITS.lots
      }),
      queryOwnerCollectionPage(uid, 'jobOrders', uid, token, {
        orderBy: [{ field: 'createdAtIso', direction: 'DESCENDING' }],
        limit: INITIAL_PAGE_LIMITS.jobOrders
      }),
      queryOwnerCollectionPage(uid, 'batches', uid, token, {
        orderBy: [{ field: 'plannedDate', direction: 'DESCENDING' }],
        limit: INITIAL_PAGE_LIMITS.batches
      }),
      queryOwnerCollectionPage(uid, 'movements', uid, token, {
        orderBy: [{ field: 'timestamp', direction: 'DESCENDING' }],
        limit: INITIAL_PAGE_LIMITS.movements
      }),
      queryOwnerCollectionPage(uid, 'calibrationLogs', uid, token, {
        orderBy: [{ field: 'timestamp', direction: 'DESCENDING' }],
        limit: INITIAL_PAGE_LIMITS.calibrationLogs
      }),
      queryOwnerCollectionPage(uid, 'auditTrail', uid, token, {
        orderBy: [{ field: 'timestamp', direction: 'DESCENDING' }],
        limit: INITIAL_PAGE_LIMITS.auditTrail
      }),
      queryOwnerCollectionPage(uid, 'plcConfigs', uid, token, {
        limit: INITIAL_PAGE_LIMITS.plcConfigs
      }).catch(() => ({ docs: [], hasMore: false, nextCursor: null })),
      queryOwnerCollectionPage(uid, 'plcMaterialCodes', uid, token, {
        limit: INITIAL_PAGE_LIMITS.plcMaterialCodes
      }).catch(() => ({ docs: [], hasMore: false, nextCursor: null })),
      queryOwnerCollectionPage(uid, 'plcBatchLinks', uid, token, {
        limit: INITIAL_PAGE_LIMITS.plcBatchLinks
      }).catch(() => ({ docs: [], hasMore: false, nextCursor: null })),
      queryOwnerCollectionPage(uid, 'plcJobs', uid, token, {
        orderBy: [{ field: 'jobNumber', direction: 'DESCENDING' }],
        limit: INITIAL_PAGE_LIMITS.plcJobs
      }).catch(() => ({ docs: [], hasMore: false, nextCursor: null })),
      queryOwnerCollectionPage(uid, 'plcRecords', uid, token, {
        orderBy: [{ field: 'processedAtIso', direction: 'DESCENDING' }],
        limit: INITIAL_PAGE_LIMITS.plcRecords
      }).catch(() => ({ docs: [], hasMore: false, nextCursor: null })),
      executeRunQuery(`plants/${uid}`, 'plcJobs', token, {
        filters: [
          { field: 'ownerUid', op: 'EQUAL', value: uid },
          { field: 'status', op: 'EQUAL', value: 'Queued' }
        ],
        orderBy: [{ field: 'jobNumber', direction: 'ASCENDING' }],
        limit: 200
      }).catch(() => []),
      executeRunQuery(`plants/${uid}`, 'plcJobs', token, {
        filters: [
          { field: 'ownerUid', op: 'EQUAL', value: uid },
          { field: 'status', op: 'EQUAL', value: 'Sent' }
        ],
        orderBy: [{ field: 'jobNumber', direction: 'ASCENDING' }],
        limit: 50
      }).catch(() => []),
      executeRunQuery(`plants/${uid}`, 'plcJobs', token, {
        filters: [
          { field: 'ownerUid', op: 'EQUAL', value: uid },
          { field: 'status', op: 'EQUAL', value: 'Accepted' }
        ],
        orderBy: [{ field: 'jobNumber', direction: 'ASCENDING' }],
        limit: 50
      }).catch(() => [])
    ]);

    const ingest = <T>(
      col: CloudSubcollection,
      docs: FirestoreDocument[]
    ): T[] => {
      const map = new Map<string, SyncedDocSnapshot>();
      const items: T[] = [];
      for (const doc of docs) {
        const raw = fromFirestoreFields(doc.fields);
        const id = String(raw.id || docIdFromName(doc.name));
        const { createdAt, updatedAt, ...withoutTime } = raw;
        void createdAt;
        void updatedAt;
        map.set(id, {
          json: stableStringify(withoutTime),
          ownerUid: uid,
          fields: withoutTime
        });
        items.push(fromCollectionDocFields<T>(col, raw));
      }
      state.collections[col] = map;
      return items;
    };

    const materials = ingest<RawMaterial>('materials', materialsRes.docs).sort((a, b) =>
      a.sku.localeCompare(b.sku)
    );
    const scales = ingest<ScaleDevice>('scales', scalesRes.docs);
    const recipes = ingest<Recipe>('recipes', recipesRes.docs).sort((a, b) =>
      a.code.localeCompare(b.code)
    );
    const lots = ingest<InventoryLot>('lots', lotsRes.docs).sort((a, b) =>
      a.expiryDate.localeCompare(b.expiryDate)
    );
    const jobOrders = ingest<JobOrder>('jobOrders', jobOrdersRes.docs).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || '')
    );
    const batches = ingest<BatchRun>('batches', batchesRes.docs).sort((a, b) =>
      (b.startedAt || b.plannedDate || '').localeCompare(a.startedAt || a.plannedDate || '')
    );
    const movements = ingest<StockMovement>('movements', movementsRes.docs).sort((a, b) =>
      (b.timestamp || '').localeCompare(a.timestamp || '')
    );
    const calibrationLogs = ingest<ScaleCalibrationRecord>(
      'calibrationLogs',
      calibrationLogsRes.docs
    ).sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
    const auditTrail = ingest<AuditTrailEntry>('auditTrail', auditTrailRes.docs).sort((a, b) =>
      (b.timestamp || '').localeCompare(a.timestamp || '')
    );
    const plcConfigs = ingest<PlcConfigRecord>('plcConfigs', plcConfigsRes.docs);
    const plcMaterialCodes = ingest<PlcMaterialCode>('plcMaterialCodes', plcMaterialCodesRes.docs);
    const plcBatchLinks = ingest<PlcBatchLink>('plcBatchLinks', plcBatchLinksRes.docs);
    const mergedPlcJobDocsMap = new Map<string, FirestoreDocument>();
    for (const d of [
      ...plcJobsRes.docs,
      ...activeQueuedJobsRes,
      ...activeSentJobsRes,
      ...activeAcceptedJobsRes
    ]) {
      mergedPlcJobDocsMap.set(docIdFromName(d.name), d);
    }
    const plcJobs = ingest<PlcJob>('plcJobs', Array.from(mergedPlcJobDocsMap.values())).sort(
      (a, b) => b.jobNumber - a.jobNumber
    );
    const plcRecords = ingest<PlcRecord>('plcRecords', plcRecordsRes.docs).sort((a, b) =>
      (b.processedAtIso || '').localeCompare(a.processedAtIso || '')
    );

    state.pagination = {
      lots: { hasMore: lotsRes.hasMore, nextCursor: lotsRes.nextCursor },
      jobOrders: { hasMore: jobOrdersRes.hasMore, nextCursor: jobOrdersRes.nextCursor },
      batches: { hasMore: batchesRes.hasMore, nextCursor: batchesRes.nextCursor },
      movements: { hasMore: movementsRes.hasMore, nextCursor: movementsRes.nextCursor },
      calibrationLogs: {
        hasMore: calibrationLogsRes.hasMore,
        nextCursor: calibrationLogsRes.nextCursor
      },
      auditTrail: { hasMore: auditTrailRes.hasMore, nextCursor: auditTrailRes.nextCursor }
    };

    state.db = {
      ...(state.db as ManufacturingDatabase),
      materials,
      lots,
      recipes,
      jobOrders,
      batches,
      movements,
      scales,
      calibrationLogs,
      auditTrail,
      plcConfigs,
      plcMaterialCodes,
      plcBatchLinks,
      plcJobs,
      plcRecords,
      pagination: state.pagination
    };
    state.workspaceHydrated = true;
  })().finally(() => {
    state.workspaceHydrationPromise = null;
  });

  await state.workspaceHydrationPromise;
}

export async function fetchPaginatedCollection<T>(
  token: string,
  col: 'lots' | 'jobOrders' | 'batches' | 'movements' | 'calibrationLogs' | 'auditTrail',
  params: {
    limit?: number;
    cursor?: string | null;
    filters?: Record<string, string | undefined>;
  }
): Promise<PaginatedResult<T>> {
  const decoded = await resolveVerifiedFirebaseClaims(token);
  const uid = decoded.uid;
  const state = getOrCreateUserWorkspace(uid);
  const limit = Math.min(Math.max(params.limit ?? 25, 1), 100);
  const extraFilters: StructuredFilter[] = [];
  let orderBy: StructuredOrder[] = [];

  if (col === 'lots') {
    if (params.filters?.qaStatus && params.filters.qaStatus !== 'All') {
      extraFilters.push({ field: 'qaStatus', op: 'EQUAL', value: params.filters.qaStatus });
    }
    if (params.filters?.materialId) {
      extraFilters.push({ field: 'materialId', op: 'EQUAL', value: params.filters.materialId });
    }
    orderBy = [{ field: 'expiryDate', direction: 'ASCENDING' }];
  } else if (col === 'jobOrders') {
    if (params.filters?.status && params.filters.status !== 'All') {
      extraFilters.push({ field: 'status', op: 'EQUAL', value: params.filters.status });
    }
    orderBy = [{ field: 'createdAtIso', direction: 'DESCENDING' }];
  } else if (col === 'batches') {
    if (params.filters?.status && params.filters.status !== 'All') {
      extraFilters.push({ field: 'status', op: 'EQUAL', value: params.filters.status });
    }
    if (params.filters?.jobOrderId) {
      extraFilters.push({ field: 'jobOrderId', op: 'EQUAL', value: params.filters.jobOrderId });
    }
    orderBy = [{ field: 'plannedDate', direction: 'DESCENDING' }];
  } else if (col === 'movements') {
    if (params.filters?.type && params.filters.type !== 'All') {
      extraFilters.push({ field: 'type', op: 'EQUAL', value: params.filters.type });
    }
    if (params.filters?.materialId) {
      extraFilters.push({ field: 'materialId', op: 'EQUAL', value: params.filters.materialId });
    }
    orderBy = [{ field: 'timestamp', direction: 'DESCENDING' }];
  } else if (col === 'calibrationLogs') {
    if (params.filters?.scaleId && params.filters.scaleId !== 'All') {
      extraFilters.push({ field: 'scaleId', op: 'EQUAL', value: params.filters.scaleId });
    }
    orderBy = [{ field: 'timestamp', direction: 'DESCENDING' }];
  } else if (col === 'auditTrail') {
    if (params.filters?.category && params.filters.category !== 'All') {
      extraFilters.push({ field: 'category', op: 'EQUAL', value: params.filters.category });
    }
    if (params.filters?.operator && params.filters.operator !== 'All') {
      extraFilters.push({ field: 'operator', op: 'EQUAL', value: params.filters.operator });
    }
    orderBy = [{ field: 'timestamp', direction: 'DESCENDING' }];
  }

  const page = await queryOwnerCollectionPage(uid, col, uid, token, {
    extraFilters,
    orderBy,
    limit,
    cursor: params.cursor
  });

  const items: T[] = [];
  for (const doc of page.docs) {
    const raw = fromFirestoreFields(doc.fields);
    const id = String(raw.id || docIdFromName(doc.name));
    const { createdAt, updatedAt, ...withoutTime } = raw;
    void createdAt;
    void updatedAt;
    state.collections[col].set(id, {
      json: stableStringify(withoutTime),
      ownerUid: uid,
      fields: withoutTime
    });
    const parsed = fromCollectionDocFields<T>(col, raw);
    items.push(parsed);
    // Keep active user DB cache merged for lookups/BMR exports
    if (state.db) {
      const arr = getCollectionArray(state.db, col) as { id: string }[];
      const existingIdx = arr.findIndex((x) => x.id === id);
      if (existingIdx >= 0) {
        arr[existingIdx] = parsed as unknown as { id: string };
      } else {
        arr.push(parsed as unknown as { id: string });
      }
    }
  }

  return {
    items,
    hasMore: page.hasMore,
    nextCursor: page.nextCursor
  };
}

export async function fetchJobOrderEvents(
  token: string,
  jobOrderId: string,
  limit = 25,
  cursor?: string | null
): Promise<PaginatedResult<ProductionEventLog>> {
  const decoded = await resolveVerifiedFirebaseClaims(token);
  const uid = decoded.uid;
  const state = getOrCreateUserWorkspace(uid);
  const subPath = `jobOrders/${jobOrderId}/eventLogs`;
  const docs = await executeRunQuery(`plants/${uid}/jobOrders/${jobOrderId}`, 'eventLogs', token, {
    filters: [{ field: 'ownerUid', op: 'EQUAL', value: uid }],
    orderBy: [{ field: 'timestamp', direction: 'DESCENDING' }],
    limit: limit + 1,
    startAfterValues: cursor ? [cursor] : undefined
  });

  const hasMore = docs.length > limit;
  const pageDocs = hasMore ? docs.slice(0, limit) : docs;
  const subMap = getOrCreateSubcolMap(state, subPath);
  const items: ProductionEventLog[] = [];
  for (const doc of pageDocs) {
    const raw = fromFirestoreFields(doc.fields);
    const id = String(raw.id || docIdFromName(doc.name));
    const { createdAt, updatedAt, ...withoutTime } = raw;
    void createdAt;
    void updatedAt;
    subMap.set(id, {
      json: stableStringify(withoutTime),
      ownerUid: uid,
      fields: withoutTime
    });
    items.push(fromSubcollectionDoc<ProductionEventLog>('eventLogs', raw));
  }

  const nextCursor =
    hasMore && items.length > 0 ? items[items.length - 1].timestamp : null;

  return { items, hasMore, nextCursor };
}

export async function fetchRecipeHistory(
  token: string,
  recipeId: string,
  limit = 25
): Promise<{
  approvals: RecipeApprovalHistoryEntry[];
  revisions: RecipeRevisionSnapshot[];
}> {
  const decoded = await resolveVerifiedFirebaseClaims(token);
  const uid = decoded.uid;
  const state = getOrCreateUserWorkspace(uid);

  const [approvalDocs, revisionDocs] = await Promise.all([
    executeRunQuery(`plants/${uid}/recipes/${recipeId}`, 'approvals', token, {
      filters: [{ field: 'ownerUid', op: 'EQUAL', value: uid }],
      orderBy: [{ field: 'timestamp', direction: 'DESCENDING' }],
      limit
    }),
    executeRunQuery(`plants/${uid}/recipes/${recipeId}`, 'revisions', token, {
      filters: [{ field: 'ownerUid', op: 'EQUAL', value: uid }],
      orderBy: [{ field: 'updatedAtIso', direction: 'DESCENDING' }],
      limit
    })
  ]);

  const aprMap = getOrCreateSubcolMap(state, `recipes/${recipeId}/approvals`);
  const approvals: RecipeApprovalHistoryEntry[] = [];
  for (const doc of approvalDocs) {
    const raw = fromFirestoreFields(doc.fields);
    const id = String(raw.id || docIdFromName(doc.name));
    const { createdAt, updatedAt, ...withoutTime } = raw;
    void createdAt;
    void updatedAt;
    aprMap.set(id, { json: stableStringify(withoutTime), ownerUid: uid, fields: withoutTime });
    approvals.push(fromSubcollectionDoc<RecipeApprovalHistoryEntry>('approvals', raw));
  }

  const revMap = getOrCreateSubcolMap(state, `recipes/${recipeId}/revisions`);
  const revisions: RecipeRevisionSnapshot[] = [];
  for (const doc of revisionDocs) {
    const raw = fromFirestoreFields(doc.fields);
    const id = String(raw.id || docIdFromName(doc.name));
    const { createdAt, updatedAt, ...withoutTime } = raw;
    void createdAt;
    void updatedAt;
    revMap.set(id, { json: stableStringify(withoutTime), ownerUid: uid, fields: withoutTime });
    revisions.push(fromSubcollectionDoc<RecipeRevisionSnapshot>('revisions', raw));
  }

  return { approvals, revisions };
}

export async function flushDatabaseToFirestore(
  nextDb: ManufacturingDatabase,
  token: string
): Promise<void> {
  const decoded = await resolveVerifiedFirebaseClaims(token);
  const uid = decoded.uid;
  const state = getOrCreateUserWorkspace(uid);

  const runWrite = async () => {
    const writes: FirestoreCommitWrite[] = [];
    const plantName = plantDocNameForUid(uid);

    const nextPlantFields = toPlantFields(nextDb, uid);
    const nextPlantJson = stableStringify(nextPlantFields);
    if (nextPlantJson !== state.syncedPlantJson) {
      const plantUpdate = buildMinimalUpdateWrite(
        plantName,
        nextPlantFields,
        state.syncedPlantFields
      );
      if (plantUpdate) writes.push(plantUpdate);
    }

    const nextCollectionMaps = createEmptyCollectionsMap();
    const pendingSubcolUpdates: {
      subPath: string;
      id: string;
      snap: SyncedDocSnapshot;
    }[] = [];

    for (const col of ORDERED_MUTABLE_COLLECTIONS) {
      const prevMap = state.collections[col];
      const nextItems = getCollectionArray(nextDb, col);
      const nextIds = new Set<string>();

      for (const item of nextItems) {
        nextIds.add(item.id);
        const prevSnap = prevMap.get(item.id);
        const fields = toCollectionDocFields(col, item as unknown as Record<string, unknown>, uid);
        const json = stableStringify(fields);
        nextCollectionMaps[col].set(item.id, { json, ownerUid: uid, fields });

        const docName = `${plantName}/${col}/${item.id}`;
        if (!prevSnap) {
          writes.push(buildCreateWrite(docName, fields));
        } else if (json !== prevSnap.json) {
          const updateWrite = buildMinimalUpdateWrite(docName, fields, prevSnap.fields);
          if (updateWrite) writes.push(updateWrite);
        }

        // Batch append-only history subcollection writes atomically with parent changes
        if (col === 'recipes') {
          const rec = item as unknown as Recipe;
          const aprSubPath = `recipes/${rec.id}/approvals`;
          const prevAprMap = getOrCreateSubcolMap(state, aprSubPath);
          for (const apr of rec.approvalHistory ?? []) {
            if (!prevAprMap.has(apr.id)) {
              const aprFields = toRecipeApprovalFields(apr, rec.id, uid);
              const aprSnap = { json: stableStringify(aprFields), ownerUid: uid, fields: aprFields };
              pendingSubcolUpdates.push({ subPath: aprSubPath, id: apr.id, snap: aprSnap });
              writes.push(buildCreateWrite(`${plantName}/${aprSubPath}/${apr.id}`, aprFields));
            }
          }
          const revSubPath = `recipes/${rec.id}/revisions`;
          const prevRevMap = getOrCreateSubcolMap(state, revSubPath);
          for (const rev of rec.versionHistory ?? []) {
            if (!prevRevMap.has(rev.id)) {
              const revFields = toRecipeRevisionFields(rev, rec.id, uid);
              const revSnap = { json: stableStringify(revFields), ownerUid: uid, fields: revFields };
              pendingSubcolUpdates.push({ subPath: revSubPath, id: rev.id, snap: revSnap });
              writes.push(buildCreateWrite(`${plantName}/${revSubPath}/${rev.id}`, revFields));
            }
          }
        }

        if (col === 'jobOrders') {
          const jo = item as unknown as JobOrder;
          const evtSubPath = `jobOrders/${jo.id}/eventLogs`;
          const prevEvtMap = getOrCreateSubcolMap(state, evtSubPath);
          for (const evt of jo.eventLogs ?? []) {
            if (!prevEvtMap.has(evt.id)) {
              const evtFields = toJobOrderEventFields(evt, jo.id, uid);
              const evtSnap = { json: stableStringify(evtFields), ownerUid: uid, fields: evtFields };
              pendingSubcolUpdates.push({ subPath: evtSubPath, id: evt.id, snap: evtSnap });
              writes.push(buildCreateWrite(`${plantName}/${evtSubPath}/${evt.id}`, evtFields));
            }
          }
        }
      }

      // Only delete explicit deletions on non-paginated master collections or if workspace hydrated
      if (
        col === 'scales' ||
        col === 'workstationUsers' ||
        col === 'materials' ||
        col === 'recipes' ||
        col === 'plcMaterialCodes'
      ) {
        for (const prevId of prevMap.keys()) {
          if (!nextIds.has(prevId)) {
            writes.push({ delete: `${plantName}/${col}/${prevId}` });
          }
        }
      }
    }

    // Append-only audit/history logs: create new records only inside the same atomic batch
    for (const col of ORDERED_APPEND_COLLECTIONS) {
      const prevMap = state.collections[col];
      const nextItems = getCollectionArray(nextDb, col);
      for (const item of nextItems) {
        const prevSnap = prevMap.get(item.id);
        if (prevSnap) {
          nextCollectionMaps[col].set(item.id, prevSnap);
          continue;
        }
        const fields = toCollectionDocFields(col, item as unknown as Record<string, unknown>, uid);
        const json = stableStringify(fields);
        nextCollectionMaps[col].set(item.id, { json, ownerUid: uid, fields });
        writes.push(buildCreateWrite(`${plantName}/${col}/${item.id}`, fields));
      }
    }

    if (writes.length === 0) return;

    await commitWrites(writes, token);

    state.syncedPlantJson = nextPlantJson;
    state.syncedPlantFields = nextPlantFields;
    // Preserve un-fetched paginated entries in collections map while updating active ones
    for (const col of ORDERED_MUTABLE_COLLECTIONS) {
      if (
        col === 'lots' ||
        col === 'jobOrders' ||
        col === 'batches' ||
        col === 'plcJobs' ||
        col === 'plcBatchLinks'
      ) {
        for (const [k, v] of nextCollectionMaps[col]) {
          state.collections[col].set(k, v);
        }
      } else {
        state.collections[col] = nextCollectionMaps[col];
      }
    }
    for (const col of ORDERED_APPEND_COLLECTIONS) {
      for (const [k, v] of nextCollectionMaps[col]) {
        state.collections[col].set(k, v);
      }
    }
    for (const sub of pendingSubcolUpdates) {
      getOrCreateSubcolMap(state, sub.subPath).set(sub.id, sub.snap);
    }
  };

  const task = state.writeChain.then(runWrite, runWrite);
  state.writeChain = task.catch(() => undefined);
  await task;
}

function mergeDocIntoWorkspace<T>(
  state: UserWorkspaceState,
  col: CloudSubcollection,
  doc: FirestoreDocument
): T {
  const raw = fromFirestoreFields(doc.fields);
  const id = String(raw.id || docIdFromName(doc.name));
  const { createdAt, updatedAt, ...withoutTime } = raw;
  void createdAt;
  void updatedAt;
  state.collections[col].set(id, {
    json: stableStringify(withoutTime),
    ownerUid: state.uid,
    fields: withoutTime
  });
  const parsed = fromCollectionDocFields<T>(col, raw);
  if (state.db) {
    const arr = getCollectionArray(state.db, col) as { id: string }[];
    const idx = arr.findIndex((x) => x.id === id);
    if (idx >= 0) {
      arr[idx] = parsed as unknown as { id: string };
    } else {
      arr.push(parsed as unknown as { id: string });
    }
  }
  return parsed;
}

export async function ensureDocsLoaded(
  token: string,
  col: CloudSubcollection,
  ids: string[]
): Promise<void> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return;
  const decoded = await verifyFirebaseIdToken(token);
  const uid = decoded.uid;
  const state = getOrCreateUserWorkspace(uid);
  const missing = uniqueIds.filter((id) => {
    if (!state.db) return true;
    const arr = getCollectionArray(state.db, col);
    return !arr.some((item) => item.id === id);
  });
  if (missing.length === 0) return;

  await Promise.all(
    missing.map(async (id) => {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return;
      const res = await fetch(`${REST_BASE}/plants/${uid}/${col}/${id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) return;
      const doc = (await res.json()) as FirestoreDocument;
      mergeDocIntoWorkspace(state, col, doc);
    })
  );
}

export async function findLotByCodeInFirestore(
  token: string,
  lotCode: string
): Promise<InventoryLot | null> {
  const normalized = lotCode.trim().toUpperCase();
  if (!normalized) return null;
  const decoded = await verifyFirebaseIdToken(token);
  const uid = decoded.uid;
  const state = getOrCreateUserWorkspace(uid);
  const cached = state.db?.lots.find((l) => l.lotCode.toUpperCase() === normalized);
  if (cached) return cached;

  const docs = await executeRunQuery(`plants/${uid}`, 'lots', token, {
    filters: [
      { field: 'ownerUid', op: 'EQUAL', value: uid },
      { field: 'lotCode', op: 'EQUAL', value: normalized }
    ],
    limit: 1
  });
  if (docs.length === 0) return null;
  return mergeDocIntoWorkspace<InventoryLot>(state, 'lots', docs[0]);
}

export async function ensureBatchesForJobOrderLoaded(
  token: string,
  jobOrderId: string
): Promise<BatchRun[]> {
  const decoded = await verifyFirebaseIdToken(token);
  const uid = decoded.uid;
  const state = getOrCreateUserWorkspace(uid);
  const docs = await executeRunQuery(`plants/${uid}`, 'batches', token, {
    filters: [
      { field: 'ownerUid', op: 'EQUAL', value: uid },
      { field: 'jobOrderId', op: 'EQUAL', value: jobOrderId }
    ],
    limit: 500
  });
  const items: BatchRun[] = [];
  for (const doc of docs) {
    items.push(mergeDocIntoWorkspace<BatchRun>(state, 'batches', doc));
  }
  return items;
}

export async function fetchAllCollectionDocs<T>(
  token: string,
  col: CloudSubcollection
): Promise<T[]> {
  const decoded = await verifyFirebaseIdToken(token);
  const uid = decoded.uid;
  const state = getOrCreateUserWorkspace(uid);
  const docs = await executeRunQuery(`plants/${uid}`, col, token, {
    filters: [{ field: 'ownerUid', op: 'EQUAL', value: uid }],
    limit: 5000
  });
  const items: T[] = [];
  for (const doc of docs) {
    items.push(mergeDocIntoWorkspace<T>(state, col, doc));
  }
  return items;
}
