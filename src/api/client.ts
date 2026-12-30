import type {
  AuditTrailEntry,
  BatchRun,
  InventoryLot,
  JobOrder,
  JobOrderPriority,
  JobOrderStatus,
  ManufacturingDatabase,
  PermissionKey,
  PlcBatchLink,
  PlcConfigPublic,
  PlcJob,
  PlcLineEligibility,
  PlcMaterialCode,
  PlcRecord,
  PlcSimulationScenario,
  ProductionEventLog,
  QaStatus,
  RawMaterial,
  Recipe,
  RecipeApprovalHistoryEntry,
  RecipeRevisionSnapshot,
  ScaleCalibrationRecord,
  ScaleConnectionConfig,
  ScaleDevice,
  ScaleLiveReading,
  ScaleRoutineTestPlan,
  ScaleTestResult,
  ScaleTestType,
  ScaleVerificationStandard,
  StepRecordStatus,
  StockMovement,
  SystemSettings,
  TouchscreenUiSettings,
  UserGroupRole,
  WeightDisplayUnit,
  WorkstationUser
} from '../types';

import { getFirebaseIdToken } from '../firebase';

// Session token lives strictly in JS memory (never localStorage/sessionStorage)
let inMemoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const buildHeaders = async (forceRefresh = false): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options?.headers as Record<string, string> | undefined)
    };
    if (inMemoryToken) {
      headers.Authorization = `Bearer ${inMemoryToken}`;
    }
    const firebaseToken = await getFirebaseIdToken(forceRefresh);
    if (firebaseToken) {
      headers['X-Firebase-Token'] = firebaseToken;
    }
    return headers;
  };

  let response = await fetch(url, {
    ...options,
    headers: await buildHeaders(false)
  });

  if (response.status === 401) {
    const refreshed = await getFirebaseIdToken(true);
    if (refreshed) {
      response = await fetch(url, {
        ...options,
        headers: await buildHeaders(true)
      });
    }
  }

  if (response.status === 401 && !url.startsWith('/api/auth/login') && !url.startsWith('/api/auth/setup')) {
    unauthorizedHandler?.();
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error((payload as { error?: string }).error || `Request failed (${response.status})`);
  }
  return payload as T;
}

export interface AuthStatusResponse {
  setupRequired: boolean;
  envAdminConfigured: boolean;
  users: WorkstationUser[];
}

export interface AuthSessionResponse {
  token: string;
  user: WorkstationUser;
}

export interface PaginatedResponse<T> {
  items: T[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface RecipeHistoryResponse {
  approvals: RecipeApprovalHistoryEntry[];
  revisions: RecipeRevisionSnapshot[];
}

function buildQuery(params: Record<string, string | number | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      qs.set(k, String(v));
    }
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}

export const api = {
  getAuthStatus: () => requestJson<AuthStatusResponse>('/api/auth/status'),

  setupTerminalAuth: (data: { userPins: Record<string, string>; defaultUserId?: string }) =>
    requestJson<AuthSessionResponse>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  login: (data: { userId?: string; badgeBarcode?: string; pin: string }) =>
    requestJson<AuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  logout: () =>
    requestJson<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST'
    }),

  unlockKeypad: (data: {
    authUserId?: string;
    authPassword: string;
    batchId: string;
    materialId?: string;
    lotId?: string;
  }) =>
    requestJson<{
      ok: boolean;
      authorizedBy: string;
      role: UserGroupRole;
      grantToken: string;
      expiresAt: string;
      batchId: string;
    }>('/api/auth/unlock-keypad', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  createUser: (data: {
    name: string;
    role: UserGroupRole;
    badgeBarcode: string;
    pin: string;
    functionAccess?: PermissionKey[];
  }) =>
    requestJson<WorkstationUser>('/api/users', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  updateUser: (
    userId: string,
    data: {
      name?: string;
      role?: UserGroupRole;
      badgeBarcode?: string;
      pin?: string;
      functionAccess?: PermissionKey[];
    }
  ) =>
    requestJson<WorkstationUser>(`/api/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  unlockUser: (userId: string) =>
    requestJson<{ ok: boolean; userId: string; clearedCount: number }>(
      `/api/users/${userId}/unlock`,
      { method: 'POST' }
    ),

  getState: () => requestJson<ManufacturingDatabase>('/api/state'),

  getLotsPage: (params?: {
    qaStatus?: string;
    materialId?: string;
    limit?: number;
    cursor?: string | null;
  }) =>
    requestJson<PaginatedResponse<InventoryLot>>(
      `/api/lots${buildQuery({
        qaStatus: params?.qaStatus,
        materialId: params?.materialId,
        limit: params?.limit,
        cursor: params?.cursor
      })}`
    ),

  getJobOrdersPage: (params?: { status?: string; limit?: number; cursor?: string | null }) =>
    requestJson<PaginatedResponse<JobOrder>>(
      `/api/job-orders${buildQuery({
        status: params?.status,
        limit: params?.limit,
        cursor: params?.cursor
      })}`
    ),

  getJobOrderEvents: (jobOrderId: string, params?: { limit?: number; cursor?: string | null }) =>
    requestJson<PaginatedResponse<ProductionEventLog>>(
      `/api/job-orders/${jobOrderId}/events${buildQuery({
        limit: params?.limit,
        cursor: params?.cursor
      })}`
    ),

  getRecipeHistory: (recipeId: string, params?: { limit?: number }) =>
    requestJson<RecipeHistoryResponse>(
      `/api/recipes/${recipeId}/history${buildQuery({ limit: params?.limit })}`
    ),

  getBatchesPage: (params?: {
    status?: string;
    jobOrderId?: string;
    limit?: number;
    cursor?: string | null;
  }) =>
    requestJson<PaginatedResponse<BatchRun>>(
      `/api/batches${buildQuery({
        status: params?.status,
        jobOrderId: params?.jobOrderId,
        limit: params?.limit,
        cursor: params?.cursor
      })}`
    ),

  getMovementsPage: (params?: {
    type?: string;
    materialId?: string;
    limit?: number;
    cursor?: string | null;
  }) =>
    requestJson<PaginatedResponse<StockMovement>>(
      `/api/movements${buildQuery({
        type: params?.type,
        materialId: params?.materialId,
        limit: params?.limit,
        cursor: params?.cursor
      })}`
    ),

  getCalibrationLogsPage: (params?: { scaleId?: string; limit?: number; cursor?: string | null }) =>
    requestJson<PaginatedResponse<ScaleCalibrationRecord>>(
      `/api/calibration-logs${buildQuery({
        scaleId: params?.scaleId,
        limit: params?.limit,
        cursor: params?.cursor
      })}`
    ),

  getAuditTrailPage: (params?: {
    category?: string;
    operator?: string;
    limit?: number;
    cursor?: string | null;
  }) =>
    requestJson<PaginatedResponse<AuditTrailEntry>>(
      `/api/audit-trail${buildQuery({
        category: params?.category,
        operator: params?.operator,
        limit: params?.limit,
        cursor: params?.cursor
      })}`
    ),

  updateSystemSettings: (data: {
    weightUnit?: WeightDisplayUnit;
    touchscreenSettings?: TouchscreenUiSettings;
  }) =>
    requestJson<SystemSettings>('/api/system-settings', {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  downloadXmlExport: async () => {
    const headers: Record<string, string> = {};
    if (inMemoryToken) {
      headers.Authorization = `Bearer ${inMemoryToken}`;
    }
    const firebaseToken = await getFirebaseIdToken();
    if (firebaseToken) {
      headers['X-Firebase-Token'] = firebaseToken;
    }
    const res = await fetch('/api/export/xml', { headers });
    if (!res.ok) {
      const payload = await res.json().catch(() => ({}));
      throw new Error((payload as { error?: string }).error || `Export failed (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `batchledger-export-${new Date().toISOString().slice(0, 10)}.xml`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  createMaterial: (data: Omit<RawMaterial, 'id'>) =>
    requestJson<RawMaterial>('/api/materials', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  updateMaterial: (
    materialId: string,
    data: Partial<Omit<RawMaterial, 'id' | 'sku'>> & { syncDraftRecipes?: boolean }
  ) =>
    requestJson<RawMaterial>(`/api/materials/${materialId}`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  receiveLot: (data: {
    materialId: string;
    lotCode: string;
    supplierName?: string;
    coaNumber?: string;
    receivedDate: string;
    expiryDate: string;
    qtyInitialKg: number;
    unitCostPerKg?: number;
    qaStatus: QaStatus;
    storageZone: string;
    poReference?: string;
    operator?: string;
    qaNotes?: string;
  }) =>
    requestJson<InventoryLot>('/api/lots', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  updateLotQa: (
    lotId: string,
    data: {
      qaStatus?: QaStatus;
      qaVerifiedBy?: string;
      qaNotes?: string;
      adjustDeltaKg?: number;
      adjustmentReason?: string;
    }
  ) =>
    requestJson<InventoryLot>(`/api/lots/${lotId}/qa`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  createRecipe: (data: Omit<Recipe, 'id' | 'updatedAt'> & { changeSummary?: string }) =>
    requestJson<Recipe>('/api/recipes', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  updateRecipe: (recipeId: string, data: Partial<Recipe> & { changeSummary?: string }) =>
    requestJson<Recipe>(`/api/recipes/${recipeId}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    }),

  reviseRecipe: (
    recipeId: string,
    data: { newRevision?: string; changeSummary?: string; restoreFromSnapshotId?: string }
  ) =>
    requestJson<Recipe>(`/api/recipes/${recipeId}/revise`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  transitionRecipeWorkflow: (
    recipeId: string,
    data: { action: 'submit_qa' | 'approve' | 'reject' | 'archive'; comment?: string }
  ) =>
    requestJson<Recipe>(`/api/recipes/${recipeId}/workflow`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  createJobOrder: (data: {
    recipeId: string;
    customerOrOrderRef: string;
    priority: JobOrderPriority;
    targetTotalQtyKg: number;
    batchSizeLimitKg: number;
    scheduledDate: string;
    dueDate: string;
    validUntil?: string;
    autoCancelExpired?: boolean;
    productionLine: string;
    supervisor: string;
    notes?: string;
  }) =>
    requestJson<JobOrder>('/api/job-orders', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  spawnBatchFromJobOrder: (
    jobOrderId: string,
    data: {
      batchSizeKg?: number;
      leadOperator?: string;
      productionLine?: string;
      plannedDate?: string;
      preOpSanitationPassed?: boolean;
      allergenCleanVerified?: boolean;
    }
  ) =>
    requestJson<{ jobOrder: JobOrder; batch: BatchRun }>(`/api/job-orders/${jobOrderId}/spawn-batch`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  updateJobOrderStatus: (
    jobOrderId: string,
    data: { status: JobOrderStatus; operator?: string; notes?: string }
  ) =>
    requestJson<JobOrder>(`/api/job-orders/${jobOrderId}/status`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  holdJobOrder: (
    jobOrderId: string,
    data: { action: 'hold' | 'resume'; reason?: string; operator?: string }
  ) =>
    requestJson<{ jobOrder: JobOrder; affectedBatchIds: string[] }>(
      `/api/job-orders/${jobOrderId}/hold`,
      {
        method: 'POST',
        body: JSON.stringify(data)
      }
    ),

  fulfillJobOrder: (
    jobOrderId: string,
    data?: {
      operator?: string;
      notes?: string;
      allowPartial?: boolean;
      authUserId?: string;
      authPassword?: string;
      requireAuthPassword?: boolean;
    }
  ) =>
    requestJson<{
      jobOrder: JobOrder;
      nextBatchId: string | null;
      nextJobOrderId: string | null;
    }>(`/api/job-orders/${jobOrderId}/fulfill`, {
      method: 'POST',
      body: JSON.stringify(data ?? {})
    }),

  startBatch: (data: {
    recipeId: string;
    jobOrderId?: string;
    targetBatchSizeKg: number;
    productionLine: string;
    leadOperator: string;
    plannedDate: string;
    preOpSanitationPassed: boolean;
    allergenCleanVerified: boolean;
    customAllocations?: { materialId: string; lotsUsed: { lotId: string; allocatedKg: number }[] }[];
  }) =>
    requestJson<BatchRun>('/api/batches', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  recordBatchStep: (
    batchId: string,
    stepId: string,
    data: {
      actualObservation: string;
      status: StepRecordStatus;
      operator: string;
      notes?: string;
    }
  ) =>
    requestJson<BatchRun>(`/api/batches/${batchId}/steps/${stepId}`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  weighBatchIngredient: (
    batchId: string,
    data: {
      materialId: string;
      lotId: string;
      entryId?: string;
      actualWeighedKg?: number;
      verified: boolean;
      operator?: string;
      scaleId?: string;
      preWeighed?: boolean;
      fullPack?: boolean;
      entryMethod?: 'scale' | 'manual';
      keypadGrantToken?: string;
      operatorNotes?: string;
      authUserId?: string;
      authPassword?: string;
    }
  ) =>
    requestJson<BatchRun>(`/api/batches/${batchId}/weigh`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  updateBatchIngredientTolerance: (
    batchId: string,
    data: { materialId: string; tolerancePct: number }
  ) =>
    requestJson<BatchRun>(`/api/batches/${batchId}/tolerance`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  partialWeighBatchIngredient: (
    batchId: string,
    data: {
      materialId: string;
      lotId: string;
      entryId?: string;
      partialKg: number;
      nextLotId?: string;
      operator?: string;
      scaleId?: string;
      fullPack?: boolean;
      entryMethod?: 'scale' | 'manual';
      keypadGrantToken?: string;
      operatorNotes?: string;
    }
  ) =>
    requestJson<BatchRun>(`/api/batches/${batchId}/partial-weigh`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  recalculateOverdose: (
    batchId: string,
    data: {
      materialId: string;
      lotId: string;
      entryId?: string;
      actualWeighedKg: number;
      operator: string;
      secondSigner?: string;
      secondSignerUserId?: string;
      secondSignerPassword?: string;
      secondSignerRole?: UserGroupRole;
      scaleId?: string;
    }
  ) =>
    requestJson<BatchRun>(`/api/batches/${batchId}/recalculate-overdose`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  resizeAdjustBatch: (
    batchId: string,
    data: {
      mode: 'resize' | 'check_adjust';
      newTargetBatchSizeKg: number;
      operator: string;
      secondSigner?: string;
      secondSignerUserId?: string;
      secondSignerPassword?: string;
      secondSignerRole?: UserGroupRole;
      checkReadingNote?: string;
      linearCorrection?: boolean;
    }
  ) =>
    requestJson<BatchRun>(`/api/batches/${batchId}/resize-adjust`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  toggleBatchPause: (
    batchId: string,
    data: { paused?: boolean; operator?: string; reason?: string }
  ) =>
    requestJson<BatchRun>(`/api/batches/${batchId}/pause`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  updateBatchPicking: (
    batchId: string,
    data: {
      materialId?: string;
      lotCode?: string;
      picked?: boolean;
      verifyAll?: boolean;
      operator?: string;
    }
  ) =>
    requestJson<BatchRun>(`/api/batches/${batchId}/picking`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  updateBatchCollation: (
    batchId: string,
    data: {
      itemId?: string;
      containerCode?: string;
      collated?: boolean;
      verifyAll?: boolean;
      vesselRef?: string;
      operator?: string;
    }
  ) =>
    requestJson<BatchRun>(`/api/batches/${batchId}/collation`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  signBatchSecondSignature: (
    batchId: string,
    data: {
      signedBy?: string;
      secondSignerUserId?: string;
      secondSignerPassword: string;
      role?: UserGroupRole;
      reason: string;
      primaryOperator?: string;
    }
  ) =>
    requestJson<BatchRun>(`/api/batches/${batchId}/second-signature`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  logBatchCcp: (
    batchId: string,
    data: {
      ccpId?: string;
      stepName?: string;
      criticalLimit?: string;
      actualReading?: string;
      passed?: boolean;
      checkedBy?: string;
      preOpSanitationPassed?: boolean;
      allergenCleanVerified?: boolean;
    }
  ) =>
    requestJson<BatchRun>(`/api/batches/${batchId}/ccp`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  completeBatch: (
    batchId: string,
    data: {
      actualYieldKg?: number;
      operator: string;
      fulfillJobOrder?: boolean;
      notes?: string;
      authUserId?: string;
      authPassword?: string;
      requireAuthPassword?: boolean;
    }
  ) =>
    requestJson<BatchRun & { jobOrderFulfilled?: boolean; nextBatchId?: string | null }>(
      `/api/batches/${batchId}/complete`,
      {
        method: 'POST',
        body: JSON.stringify(data)
      }
    ),

  qaReleaseBatch: (
    batchId: string,
    data: {
      decision: 'Released' | 'Rejected';
      qaReleaseBy?: string;
      qaReleaseNotes: string;
      secondSigner?: string;
      secondSignerUserId?: string;
      secondSignerPassword?: string;
      secondSignerRole?: UserGroupRole;
    }
  ) =>
    requestJson<BatchRun>(`/api/batches/${batchId}/qa-release`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  cancelBatch: (batchId: string) =>
    requestJson<BatchRun>(`/api/batches/${batchId}/cancel`, {
      method: 'POST'
    }),

  createScale: (data: {
    name: string;
    model: string;
    category: ScaleDevice['category'];
    minKg: number;
    maxKg: number;
    readabilityKg: number;
    testWeightKg: number;
    toleranceG: number;
    calibrationStatus?: 'Calibrated' | 'Due Soon';
    certificateNumber?: string;
    certificateExpiryDate?: string;
    routineTestPlan?: ScaleRoutineTestPlan;
    connectionConfig?: ScaleConnectionConfig;
  }) =>
    requestJson<ScaleDevice>('/api/scales', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  deleteScale: (scaleId: string) =>
    requestJson<{ deletedId: string }>(`/api/scales/${scaleId}`, {
      method: 'DELETE'
    }),

  calibrateScale: (
    scaleId: string,
    data: {
      referenceWeightKg?: number;
      measuredWeightKg?: number;
      weightChecks?: {
        label?: string;
        weightClass?: string;
        weightSerial?: string;
        referenceWeightKg: number;
        measuredWeightKg: number;
      }[];
      testWeightClass?: string;
      testWeightSerial?: string;
      certificateNumber?: string;
      certificateExpiryDate?: string;
      operator: string;
      notes?: string;
      standard?: ScaleVerificationStandard;
      testType?: ScaleTestType;
      frequencyHours?: number;
    }
  ) =>
    requestJson<{ scale: ScaleDevice; record: ScaleCalibrationRecord }>(
      `/api/scales/${scaleId}/calibrate`,
      {
        method: 'POST',
        body: JSON.stringify(data)
      }
    ),

  updateScaleConnection: (scaleId: string, config: ScaleConnectionConfig) =>
    requestJson<ScaleDevice>(`/api/scales/${scaleId}/connection`, {
      method: 'PUT',
      body: JSON.stringify(config)
    }),

  testScaleConnection: (scaleId: string, connectionConfig?: ScaleConnectionConfig) =>
    requestJson<ScaleTestResult>(`/api/scales/${scaleId}/test`, {
      method: 'POST',
      body: JSON.stringify(connectionConfig ? { connectionConfig } : {})
    }),

  readScaleLive: (scaleId: string) =>
    requestJson<ScaleLiveReading>(`/api/scales/${scaleId}/read`, {
      method: 'POST'
    }),

  sendScaleCommand: (scaleId: string, command: 'ZERO' | 'TARE') =>
    requestJson<{ ok: boolean; simulated?: boolean; latencyMs: number; rawTx: string; rawRx: string }>(
      `/api/scales/${scaleId}/command`,
      {
        method: 'POST',
        body: JSON.stringify({ command })
      }
    ),

  importData: (data: {
    kind: 'materials' | 'lots' | 'jobOrders';
    records: Record<string, unknown>[];
    operator: string;
  }) =>
    requestJson<{ importedCount: number; skippedCount?: number; errors?: string[] }>('/api/import', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  // --- Keyence PLC Bridge ---
  getPlcIndicator: () =>
    requestJson<{
      enabled: boolean;
      online: boolean;
      stationName: string;
      simulated: boolean;
    }>('/api/plc/indicator'),

  getPlcStatus: () =>
    requestJson<{
      config: PlcConfigPublic;
      materialCodes: PlcMaterialCode[];
      jobs: PlcJob[];
      failedRecords: PlcRecord[];
      recentRecords: PlcRecord[];
      pastStations: string[];
      batchLinks: PlcBatchLink[];
    }>('/api/plc/status'),

  createPlcPairingKey: () =>
    requestJson<{ pairingKey: string; config: PlcConfigPublic }>('/api/plc/pairing-key', {
      method: 'POST'
    }),

  cancelPlcPairingKey: () =>
    requestJson<{ config: PlcConfigPublic }>('/api/plc/pairing-key', {
      method: 'DELETE'
    }),

  updatePlcSettings: (data: {
    enabled?: boolean;
    stationName?: string;
    simulatePlc?: boolean;
  }) =>
    requestJson<{ config: PlcConfigPublic }>('/api/plc/settings', {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),

  savePlcMaterialCodes: (
    codes: Array<{ materialId: string; plcCode: number | string | null | '' }>
  ) =>
    requestJson<{ materialCodes: PlcMaterialCode[] }>('/api/plc/material-codes', {
      method: 'PUT',
      body: JSON.stringify({ codes })
    }),

  retryPlcJob: (jobNumber: number) =>
    requestJson<{ job: PlcJob }>(`/api/plc/jobs/${jobNumber}/retry`, {
      method: 'POST'
    }),

  cancelPlcJob: (jobNumber: number) =>
    requestJson<{ job: PlcJob }>(`/api/plc/jobs/${jobNumber}/cancel`, {
      method: 'POST'
    }),

  runPlcSimulation: (scenario: PlcSimulationScenario) =>
    requestJson<{
      scenario: PlcSimulationScenario;
      job?: PlcJob;
      record?: PlcRecord;
      pausedBatch?: boolean;
      message?: string;
    }>('/api/plc/simulate/run', {
      method: 'POST',
      body: JSON.stringify({ scenario })
    }),

  getBatchPlcState: (batchId: string) =>
    requestJson<{
      enabled: boolean;
      online: boolean;
      stationName: string;
      simulatedMode: boolean;
      canSend: boolean;
      cannotSendReason: string | null;
      batchLink: PlcBatchLink | null;
      hasActiveJobs: boolean;
      hasSimulatedWeight: boolean;
      lines: PlcLineEligibility[];
      jobs: PlcJob[];
    }>(`/api/batches/${batchId}/plc`),

  sendBatchToPlc: (batchId: string) =>
    requestJson<{
      createdJobs: PlcJob[];
      skippedLines: Array<{
        entryId: string;
        materialName: string;
        lotCode: string;
        reasons: string[];
      }>;
    }>(`/api/batches/${batchId}/plc/send`, {
      method: 'POST'
    }),

  resumeBatchPlcDeviation: (batchId: string, data: { pin: string; reason: string }) =>
    requestJson<{ batchLink: PlcBatchLink }>(`/api/batches/${batchId}/plc/resume-deviation`, {
      method: 'POST',
      body: JSON.stringify(data)
    })
};
