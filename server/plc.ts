import crypto from 'crypto';
import type {
  BatchIngredientAllocation,
  BatchRun,
  LotAllocationEntry,
  ManufacturingDatabase,
  PlcBatchLink,
  PlcConfigPublic,
  PlcConfigRecord,
  PlcJob,
  PlcJobStatus,
  PlcLineEligibility,
  PlcRecord,
  ProductionEventLog
} from '../src/types.ts';
import { buildCollationItems, makeId, recordAudit, roundKg } from './store.ts';

export const PLC_HEARTBEAT_TIMEOUT_MS = 30_000;
export const PLC_INT32_MAX = 2_147_483_647;
export const PLC_MATERIAL_CODE_MIN = 1;
export const PLC_MATERIAL_CODE_MAX = 999_999;

export const ACTIVE_PLC_JOB_STATUSES: PlcJobStatus[] = ['Queued', 'Sent', 'Accepted'];
export const LOCKING_PLC_JOB_STATUSES: PlcJobStatus[] = ['Sent', 'Accepted'];
export const RETRYABLE_PLC_JOB_STATUSES: PlcJobStatus[] = ['Rejected', 'Failed', 'Cancelled'];

const STATUS_RANK: Record<PlcJobStatus, number> = {
  Queued: 1,
  Sent: 2,
  Accepted: 3,
  Rejected: 4,
  Failed: 4,
  Cancelled: 4,
  Weighed: 5
};

export function canTransitionPlcJobStatus(from: PlcJobStatus, to: PlcJobStatus): boolean {
  if (from === to) return true;
  if (from === 'Weighed' || from === 'Rejected' || from === 'Failed' || from === 'Cancelled') {
    return false;
  }
  return STATUS_RANK[to] > STATUS_RANK[from];
}

export function kgToGramsInt32(kg: number): number {
  const g = Math.round(Number(kg) * 1000);
  if (!Number.isFinite(g) || g < 0) return 0;
  return Math.min(PLC_INT32_MAX, g);
}

export function computeToleranceGramsInt32(targetKg: number, tolerancePct: number): number {
  const pct = Number.isFinite(tolerancePct) && tolerancePct > 0 ? tolerancePct : 0.5;
  return kgToGramsInt32(targetKg * (pct / 100));
}

export function makePlcRecordId(plcSessionId: string, recordNumber: number): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${plcSessionId}::${recordNumber}`)
    .digest('hex')
    .slice(0, 28);
  return `plcrec-${hash}`;
}

export function ensurePlcCollections(db: ManufacturingDatabase): void {
  if (!Array.isArray(db.plcConfigs)) db.plcConfigs = [];
  if (!Array.isArray(db.plcMaterialCodes)) db.plcMaterialCodes = [];
  if (!Array.isArray(db.plcBatchLinks)) db.plcBatchLinks = [];
  if (!Array.isArray(db.plcJobs)) db.plcJobs = [];
  if (!Array.isArray(db.plcRecords)) db.plcRecords = [];
}

export function ensurePlcConfig(db: ManufacturingDatabase): PlcConfigRecord {
  ensurePlcCollections(db);
  let cfg = db.plcConfigs!.find((c) => c.id === 'default');
  if (!cfg) {
    cfg = {
      id: 'default',
      enabled: false,
      stationName: '',
      simulatePlc: false,
      plcConnected: false,
      nextJobNumber: 1,
      nextBatchNumber: 1
    };
    db.plcConfigs!.push(cfg);
  }
  // Ensure counters never collide with any existing job/batch records
  const maxExistingJob = db.plcJobs!.reduce((m, j) => Math.max(m, j.jobNumber), 0);
  if (cfg.nextJobNumber <= maxExistingJob) {
    cfg.nextJobNumber = maxExistingJob + 1;
  }
  const maxExistingBatch = Math.max(
    db.plcBatchLinks!.reduce((m, l) => Math.max(m, l.plcBatchNumber), 0),
    db.plcJobs!.reduce((m, j) => Math.max(m, j.batchNumber), 0)
  );
  if (cfg.nextBatchNumber <= maxExistingBatch) {
    cfg.nextBatchNumber = maxExistingBatch + 1;
  }
  return cfg;
}

export function isPlcBridgeOnline(cfg: PlcConfigRecord, nowMs = Date.now()): boolean {
  if (cfg.simulatePlc) return true;
  if (!cfg.lastHeartbeatAt) return false;
  const beatMs = Date.parse(cfg.lastHeartbeatAt);
  if (!Number.isFinite(beatMs)) return false;
  return nowMs - beatMs <= PLC_HEARTBEAT_TIMEOUT_MS;
}

export function hasActivePlcLock(db: ManufacturingDatabase): boolean {
  ensurePlcCollections(db);
  return db.plcJobs!.some((j) => LOCKING_PLC_JOB_STATUSES.includes(j.status));
}

export function toPlcConfigPublic(db: ManufacturingDatabase): PlcConfigPublic {
  const cfg = ensurePlcConfig(db);
  const { pairingKeyHash, ...rest } = cfg;
  return {
    ...rest,
    hasPairingKey: Boolean(pairingKeyHash),
    online: isPlcBridgeOnline(cfg),
    locked: hasActivePlcLock(db)
  };
}

export function getMaterialPlcCode(db: ManufacturingDatabase, materialId: string): number | null {
  ensurePlcCollections(db);
  const found = db.plcMaterialCodes!.find((m) => m.materialId === materialId);
  if (!found || !Number.isInteger(found.plcCode)) return null;
  if (found.plcCode < PLC_MATERIAL_CODE_MIN || found.plcCode > PLC_MATERIAL_CODE_MAX) return null;
  return found.plcCode;
}

export function ensureBatchPlcLink(
  db: ManufacturingDatabase,
  batchId: string
): PlcBatchLink {
  ensurePlcCollections(db);
  let link = db.plcBatchLinks!.find((l) => l.batchId === batchId);
  if (!link) {
    const cfg = ensurePlcConfig(db);
    const num = cfg.nextBatchNumber;
    cfg.nextBatchNumber = Math.min(PLC_INT32_MAX, num + 1);
    link = {
      id: batchId,
      batchId,
      plcBatchNumber: num,
      plcPaused: false,
      hasSimulatedWeight: false
    };
    db.plcBatchLinks!.push(link);
  }
  return link;
}

export function getBatchPlcLink(
  db: ManufacturingDatabase,
  batchId: string
): PlcBatchLink | null {
  ensurePlcCollections(db);
  return db.plcBatchLinks!.find((l) => l.batchId === batchId) ?? null;
}

export function allocateNextPlcJobNumber(db: ManufacturingDatabase): number {
  const cfg = ensurePlcConfig(db);
  const num = cfg.nextJobNumber;
  cfg.nextJobNumber = Math.min(PLC_INT32_MAX, num + 1);
  return num;
}

export function ensureLotEntryId(lotEntry: LotAllocationEntry, fallbackIndex: number): string {
  if (!lotEntry.entryId || !lotEntry.entryId.trim()) {
    lotEntry.entryId = `line-${lotEntry.lotId}-${fallbackIndex}`;
  }
  return lotEntry.entryId;
}

export function findActiveJobForLine(
  db: ManufacturingDatabase,
  batchId: string,
  entryId: string
): PlcJob | null {
  ensurePlcCollections(db);
  return (
    db.plcJobs!.find(
      (j) =>
        j.batchId === batchId &&
        j.entryId === entryId &&
        ACTIVE_PLC_JOB_STATUSES.includes(j.status)
    ) ?? null
  );
}

export function findLatestJobForLine(
  db: ManufacturingDatabase,
  batchId: string,
  entryId: string
): PlcJob | null {
  ensurePlcCollections(db);
  const matching = db.plcJobs!
    .filter((j) => j.batchId === batchId && j.entryId === entryId)
    .sort((a, b) => b.jobNumber - a.jobNumber);
  return matching[0] ?? null;
}

export function hasActiveJobForBatch(db: ManufacturingDatabase, batchId: string): boolean {
  ensurePlcCollections(db);
  return db.plcJobs!.some(
    (j) => j.batchId === batchId && ACTIVE_PLC_JOB_STATUSES.includes(j.status)
  );
}

export function getBatchActiveJobLineError(
  db: ManufacturingDatabase,
  batchId: string,
  entryId?: string
): string | null {
  if (!entryId) return null;
  const active = findActiveJobForLine(db, batchId, entryId);
  if (!active) return null;
  return `This line has an active PLC job (#${active.jobNumber}, status: ${active.status}). Manual weighing and lot changes are blocked until it finishes or is stopped at the PLC.`;
}

export function getBatchWholeLockPlcError(db: ManufacturingDatabase, batchId: string): string | null {
  ensurePlcCollections(db);
  const active = db.plcJobs!.find(
    (j) => j.batchId === batchId && ACTIVE_PLC_JOB_STATUSES.includes(j.status)
  );
  if (!active) return null;
  return `Batch has an active PLC job (#${active.jobNumber}, status: ${active.status}). Resizing and overdose recalculation are blocked until all PLC jobs finish or are cancelled.`;
}

export function batchHasSimulatedPlcWeight(db: ManufacturingDatabase, batch: BatchRun): boolean {
  ensurePlcCollections(db);
  const link = db.plcBatchLinks!.find((l) => l.batchId === batch.id);
  if (link?.hasSimulatedWeight) return true;
  if (batch.allocations.some((a) => a.lotsUsed.some((l) => l.simulatedPlc === true))) {
    return true;
  }
  return db.plcJobs!.some(
    (j) => j.batchId === batch.id && j.simulated === true && j.status === 'Weighed'
  );
}

export function isLotExpired(expiryDate: string | undefined, todayIso?: string): boolean {
  if (!expiryDate) return false;
  const today = todayIso || new Date().toISOString().slice(0, 10);
  return expiryDate.slice(0, 10) < today;
}

export function validatePlcBatchCanSend(
  db: ManufacturingDatabase,
  batch: BatchRun,
  options?: { ignorePaused?: boolean; ignoreStationCheck?: boolean; ignoreOnline?: boolean }
): { ok: true } | { ok: false; error: string } {
  const cfg = ensurePlcConfig(db);
  if (!cfg.enabled) {
    return { ok: false, error: 'PLC link is turned off in PLC Bridge settings.' };
  }
  if (!options?.ignoreOnline && !isPlcBridgeOnline(cfg)) {
    return { ok: false, error: 'PLC bridge is offline (no heartbeat within 30 seconds).' };
  }
  if (!options?.ignoreStationCheck) {
    const chosenStation = cfg.stationName.trim();
    if (!chosenStation) {
      return { ok: false, error: 'No PLC station is configured in PLC Bridge settings.' };
    }
    if (batch.productionLine.trim().toLowerCase() !== chosenStation.toLowerCase()) {
      return {
        ok: false,
        error: `Batch station "${batch.productionLine || 'Unassigned'}" does not match the PLC station "${chosenStation}".`
      };
    }
  }
  if (batch.status !== 'In Progress') {
    return {
      ok: false,
      error: `Batch must be In Progress before sending to PLC (current status: ${batch.status}).`
    };
  }
  if (batch.jobOrderId) {
    const jo = db.jobOrders.find((j) => j.id === batch.jobOrderId);
    if (jo?.status === 'On Hold') {
      return {
        ok: false,
        error: `Job order ${jo.jobNumber} is On Hold. Release the hold before sending to PLC.`
      };
    }
  }
  if (!batch.pickingVerified) {
    return {
      ok: false,
      error: 'All picked lots must be confirmed before sending jobs to the PLC.'
    };
  }
  if (!options?.ignorePaused) {
    const link = getBatchPlcLink(db, batch.id);
    if (link?.plcPaused) {
      return {
        ok: false,
        error: `PLC sending is paused for this batch due to an out-of-tolerance deviation: ${link.pauseReason || 'Approval required.'}`
      };
    }
  }
  return { ok: true };
}

export function validatePlcLineEligibility(
  db: ManufacturingDatabase,
  batch: BatchRun,
  alloc: BatchIngredientAllocation,
  lotEntry: LotAllocationEntry,
  lineNumber: number
): PlcLineEligibility {
  const entryId = ensureLotEntryId(lotEntry, lineNumber);
  const materialCode = getMaterialPlcCode(db, alloc.materialId);
  const targetGrams = kgToGramsInt32(lotEntry.allocatedKg);
  const toleranceGrams = computeToleranceGramsInt32(lotEntry.allocatedKg, alloc.tolerancePct);
  const reasons: string[] = [];

  if (materialCode === null) {
    reasons.push('Material has no PLC code assigned (configure 1–999999 in PLC Bridge).');
  }
  if (lotEntry.lotCode.trim().toUpperCase() === 'OPEN-STOCK') {
    reasons.push('Lot code is OPEN-STOCK; receive a traceable lot or select another lot.');
  } else {
    const lot = db.lots.find((l) => l.id === lotEntry.lotId);
    if (!lot) {
      reasons.push(`Lot ${lotEntry.lotCode} does not exist in inventory.`);
    } else {
      if (lot.qaStatus !== 'Released') {
        reasons.push(`Lot ${lot.lotCode} is not Released (current QA status: ${lot.qaStatus}).`);
      }
      if (isLotExpired(lot.expiryDate)) {
        reasons.push(`Lot ${lot.lotCode} expired on ${lot.expiryDate}.`);
      }
      if (lot.qtyAvailableKg < lotEntry.allocatedKg - 0.0005) {
        reasons.push(
          `Lot ${lot.lotCode} has insufficient stock (${lot.qtyAvailableKg.toFixed(3)} kg available vs ${lotEntry.allocatedKg.toFixed(3)} kg target).`
        );
      }
    }
  }
  if (targetGrams < 1) {
    reasons.push('Target weight must round to at least 1 gram.');
  }

  const activeJob = findActiveJobForLine(db, batch.id, entryId);
  const latestJob = findLatestJobForLine(db, batch.id, entryId);

  return {
    entryId,
    materialId: alloc.materialId,
    materialName: alloc.materialName,
    sku: alloc.sku,
    lotId: lotEntry.lotId,
    lotCode: lotEntry.lotCode,
    targetKg: lotEntry.allocatedKg,
    targetGrams,
    toleranceGrams,
    lineNumber,
    materialCode,
    verified: lotEntry.verified,
    entryMethod: lotEntry.entryMethod,
    simulatedPlc: lotEntry.simulatedPlc,
    eligible: reasons.length === 0,
    reasons,
    activeJob,
    latestJob
  };
}

export function buildBatchPlcLines(db: ManufacturingDatabase, batch: BatchRun): PlcLineEligibility[] {
  const lines: PlcLineEligibility[] = [];
  let lineNo = 0;
  for (const alloc of batch.allocations) {
    for (const lotEntry of alloc.lotsUsed) {
      lineNo += 1;
      lines.push(validatePlcLineEligibility(db, batch, alloc, lotEntry, lineNo));
    }
  }
  return lines;
}

export function cancelQueuedJobsForBatch(
  db: ManufacturingDatabase,
  batchId: string,
  reason: string,
  actor: string
): number {
  ensurePlcCollections(db);
  const nowIso = new Date().toISOString();
  let cancelled = 0;
  for (const job of db.plcJobs!) {
    if (job.batchId === batchId && job.status === 'Queued') {
      job.status = 'Cancelled';
      job.errorReason = reason.slice(0, 400);
      job.completedAt = nowIso;
      cancelled += 1;
      recordAudit(db, {
        category: 'PLC',
        entityRef: job.batchCode,
        action: `PLC Job #${job.jobNumber} Cancelled`,
        details: `${job.materialName} (${job.lotCode}) — ${reason}`,
        operator: actor
      });
    }
  }
  return cancelled;
}

export function getNextEligiblePlcJob(
  db: ManufacturingDatabase,
  options?: { allowWhenSimulated?: boolean }
): { job: PlcJob | null; skippedReasons: string[] } {
  const cfg = ensurePlcConfig(db);
  const skippedReasons: string[] = [];

  if (!cfg.enabled) {
    return { job: null, skippedReasons: ['PLC link is disabled.'] };
  }
  if (cfg.simulatePlc && !options?.allowWhenSimulated) {
    return { job: null, skippedReasons: ['PLC simulation mode is active; jobs are held back from real bridges.'] };
  }

  // If any job is already Sent (bridge restarted) or Accepted, return Sent job or wait for Accepted.
  const sentJob = db.plcJobs!
    .filter((j) => j.status === 'Sent')
    .sort((a, b) => a.jobNumber - b.jobNumber)[0];
  if (sentJob) {
    return { job: sentJob, skippedReasons };
  }
  const acceptedJob = db.plcJobs!.find((j) => j.status === 'Accepted');
  if (acceptedJob) {
    return { job: null, skippedReasons: [`Waiting for Accepted job #${acceptedJob.jobNumber} to complete.`] };
  }

  const queuedJobs = db.plcJobs!
    .filter((j) => j.status === 'Queued')
    .sort((a, b) => a.jobNumber - b.jobNumber);

  const nowIso = new Date().toISOString();
  for (const job of queuedJobs) {
    const batch = db.batches.find((b) => b.id === job.batchId);
    if (!batch) {
      job.status = 'Failed';
      job.errorReason = 'Batch record not found.';
      job.completedAt = nowIso;
      skippedReasons.push(`Job #${job.jobNumber}: batch not found.`);
      continue;
    }

    const batchCheck = validatePlcBatchCanSend(db, batch, { ignoreOnline: true });
    if (!batchCheck.ok) {
      const link = getBatchPlcLink(db, batch.id);
      if (link?.plcPaused) {
        // Keep queued while deviation approval is pending
        skippedReasons.push(`Job #${job.jobNumber}: batch paused pending deviation approval.`);
        continue;
      }
      skippedReasons.push(`Job #${job.jobNumber}: ${batchCheck.error}`);
      continue;
    }

    const alloc = batch.allocations.find((a) => a.materialId === job.materialId);
    const lotEntry = alloc?.lotsUsed.find((l) => l.entryId === job.entryId);
    if (!alloc || !lotEntry) {
      job.status = 'Failed';
      job.errorReason = 'Allocated lot line no longer exists on batch.';
      job.completedAt = nowIso;
      skippedReasons.push(`Job #${job.jobNumber}: lot line missing.`);
      continue;
    }
    if (lotEntry.verified) {
      job.status = 'Cancelled';
      job.errorReason = 'Line was already weighed before PLC dispatch.';
      job.completedAt = nowIso;
      skippedReasons.push(`Job #${job.jobNumber}: line already weighed.`);
      continue;
    }

    const lineCheck = validatePlcLineEligibility(db, batch, alloc, lotEntry, job.lineNumber);
    if (!lineCheck.eligible) {
      job.status = 'Failed';
      job.errorReason = lineCheck.reasons.join(' ');
      job.completedAt = nowIso;
      skippedReasons.push(`Job #${job.jobNumber}: ${job.errorReason}`);
      continue;
    }
    if (lineCheck.materialCode !== job.materialCode) {
      job.status = 'Failed';
      job.errorReason = `Material PLC code changed from ${job.materialCode} to ${lineCheck.materialCode}.`;
      job.completedAt = nowIso;
      skippedReasons.push(`Job #${job.jobNumber}: ${job.errorReason}`);
      continue;
    }

    return { job, skippedReasons };
  }

  return { job: null, skippedReasons };
}

export function applyRecordedWeightToBatch(params: {
  db: ManufacturingDatabase;
  batch: BatchRun;
  alloc: BatchIngredientAllocation;
  lotEntry: LotAllocationEntry;
  actualKg: number;
  operatorLabel: string;
  scaleLabel: string;
  entryMethod: 'scale' | 'manual' | 'PLC';
  scaleId?: string;
  isPreWeighed?: boolean;
  isFullPack?: boolean;
  simulated?: boolean;
  notes?: string;
  authorizerLabel?: string;
  appendJobEventFn: (
    db: ManufacturingDatabase,
    jobOrderId: string | undefined,
    evt: Omit<ProductionEventLog, 'id' | 'timestamp'>
  ) => void;
}): {
  isOutOfTolerance: boolean;
  tolKg: number;
  varianceKg: number;
  verifiedLots: number;
  totalLots: number;
} {
  const {
    db,
    batch,
    alloc,
    lotEntry,
    actualKg,
    operatorLabel,
    scaleLabel,
    entryMethod,
    scaleId,
    isPreWeighed = false,
    isFullPack = false,
    simulated = false,
    notes,
    authorizerLabel = '',
    appendJobEventFn
  } = params;

  const tolerancePct =
    Number.isFinite(alloc.tolerancePct) && alloc.tolerancePct > 0 ? alloc.tolerancePct : 0.5;
  const tolKg = roundKg(lotEntry.allocatedKg * (tolerancePct / 100));
  const varianceKg = roundKg(actualKg - lotEntry.allocatedKg);
  const isOutOfTolerance = Math.abs(varianceKg) > Math.max(tolKg, 0.001) + 0.0005;

  const wasAlreadyVerified = lotEntry.verified;
  const previousKg = lotEntry.actualWeighedKg;
  const nowIso = new Date().toISOString();

  lotEntry.actualWeighedKg = actualKg;
  lotEntry.verified = true;
  lotEntry.verifiedAt = nowIso;
  lotEntry.verifiedBy = operatorLabel;
  lotEntry.preWeighed = isPreWeighed;
  lotEntry.entryMethod = entryMethod;
  if (simulated) {
    lotEntry.simulatedPlc = true;
  } else if (lotEntry.simulatedPlc && entryMethod !== 'PLC') {
    delete lotEntry.simulatedPlc;
  }
  if (notes !== undefined) {
    lotEntry.operatorNotes = notes.trim() || undefined;
  }
  if (entryMethod === 'PLC') {
    lotEntry.scaleId = simulated ? 'PLC-SIMULATED' : 'PLC';
  } else if (!isPreWeighed && scaleId) {
    lotEntry.scaleId = scaleId;
  } else if (isFullPack) {
    lotEntry.scaleId = 'FULL-PACK';
  } else if (isPreWeighed) {
    lotEntry.scaleId = 'PRE-WEIGHED-BAG';
  }

  const totalLots = batch.allocations.reduce((s, a) => s + a.lotsUsed.length, 0);
  const verifiedLots = batch.allocations.reduce(
    (s, a) => s + a.lotsUsed.filter((l) => l.verified).length,
    0
  );
  const weighStep = batch.stepRecords.find((s) => s.phase === 'Ingredient Weighing');
  if (weighStep) {
    weighStep.actualObservation = `${verifiedLots} of ${totalLots} allocated lots weighed & verified${
      isOutOfTolerance ? ' (deviation recorded)' : ''
    }${simulated ? ' [SIMULATED]' : ''}`;
    weighStep.status = isOutOfTolerance
      ? 'Deviation'
      : verifiedLots === totalLots
      ? 'Completed'
      : 'In Progress';
    weighStep.operator = operatorLabel;
    weighStep.recordedAt = nowIso;
  }
  batch.collationItems = buildCollationItems(batch, false);
  batch.collationVerified =
    batch.collationItems.length > 0 && batch.collationItems.every((c) => c.collated);

  const simTag = simulated ? ' [SIMULATED]' : '';
  const tolTag = isOutOfTolerance
    ? ` [OUT OF TOLERANCE: ${varianceKg >= 0 ? '+' : ''}${varianceKg.toFixed(3)} kg vs ±${tolKg.toFixed(3)} kg]`
    : '';
  const noteLabel = lotEntry.operatorNotes ? ` — Note: "${lotEntry.operatorNotes}"` : '';
  const reweighPrefix = wasAlreadyVerified
    ? `Re-weighed (prev ${previousKg !== undefined ? previousKg.toFixed(3) : '—'} kg) -> `
    : '';

  appendJobEventFn(db, batch.jobOrderId, {
    batchNumber: batch.batchNumber,
    phase: 'Ingredient Weighing',
    action: `${wasAlreadyVerified ? 'Re-weighed' : isPreWeighed ? 'Verified Pre-Weighed Bag' : 'Weighed'} ${alloc.materialName} (${lotEntry.lotCode})${simTag}${isOutOfTolerance ? ' [Deviation]' : ''}`,
    details: `${reweighPrefix}Target ${lotEntry.allocatedKg.toFixed(3)} kg -> ${actualKg.toFixed(3)} kg${scaleLabel}${simTag}${tolTag} (${verifiedLots}/${totalLots} verified)${authorizerLabel}.${noteLabel}`,
    operator: operatorLabel,
    status: isOutOfTolerance ? 'Deviation' : 'Completed'
  });

  recordAudit(db, {
    category: entryMethod === 'PLC' ? 'PLC' : 'Weighing',
    entityRef: batch.batchNumber,
    action: `${wasAlreadyVerified ? 'Re-weighed' : 'Confirmed'} ${alloc.materialName} (${lotEntry.lotCode})${simTag}${isOutOfTolerance ? ' [Deviation]' : ''}`,
    details: `${reweighPrefix}Target ${lotEntry.allocatedKg.toFixed(3)} kg -> Actual ${actualKg.toFixed(3)} kg${scaleLabel}${simTag}${tolTag}${authorizerLabel}${noteLabel}`,
    operator: operatorLabel
  });

  return { isOutOfTolerance, tolKg, varianceKg, verifiedLots, totalLots };
}

export interface IncomingPlcRecordPayload {
  recordNumber: number;
  plcSessionId: string;
  jobNumber: number;
  batchNumber: number;
  lineNumber: number;
  materialCode: number;
  actualGrams: number;
  alarmCode?: number;
  timestamp?: string;
}

export function processIncomingPlcRecord(params: {
  db: ManufacturingDatabase;
  rawBody: Record<string, unknown>;
  simulated: boolean;
  appendJobEventFn: (
    db: ManufacturingDatabase,
    jobOrderId: string | undefined,
    evt: Omit<ProductionEventLog, 'id' | 'timestamp'>
  ) => void;
}): {
  status: 'accepted' | 'duplicate' | 'failed';
  record: PlcRecord;
  job?: PlcJob | null;
  pausedBatch?: boolean;
  message: string;
} {
  const { db, rawBody, simulated, appendJobEventFn } = params;
  ensurePlcCollections(db);
  const cfg = ensurePlcConfig(db);
  const nowIso = new Date().toISOString();

  const recordNumber = Math.trunc(Number(rawBody.recordNumber));
  const plcSessionId = String(rawBody.plcSessionId ?? '').trim();
  const jobNumber = Math.trunc(Number(rawBody.jobNumber));
  const batchNumber = Math.trunc(Number(rawBody.batchNumber));
  const lineNumber = Math.trunc(Number(rawBody.lineNumber));
  const materialCode = Math.trunc(Number(rawBody.materialCode));
  const actualGrams = Math.trunc(Number(rawBody.actualGrams));
  const alarmCode = Number.isFinite(Number(rawBody.alarmCode))
    ? Math.max(0, Math.trunc(Number(rawBody.alarmCode)))
    : 0;
  const recordTime = String(rawBody.timestamp ?? rawBody.recordTime ?? nowIso).trim().slice(0, 64);

  if (!plcSessionId || !Number.isInteger(recordNumber) || recordNumber < 0) {
    const badRecord: PlcRecord = {
      id: makeId('plcrec-bad'),
      recordKey: `${plcSessionId || 'missing'}::${Number.isFinite(recordNumber) ? recordNumber : 'invalid'}`,
      recordNumber: Number.isFinite(recordNumber) ? Math.max(0, recordNumber) : 0,
      plcSessionId: plcSessionId || 'missing',
      jobNumber: Number.isFinite(jobNumber) ? Math.max(0, jobNumber) : 0,
      batchNumber: Number.isFinite(batchNumber) ? Math.max(0, batchNumber) : 0,
      lineNumber: Number.isFinite(lineNumber) ? Math.max(0, lineNumber) : 0,
      materialCode: Number.isFinite(materialCode) ? Math.max(0, materialCode) : 0,
      actualGrams: Number.isFinite(actualGrams) ? actualGrams : 0,
      alarmCode,
      recordTime,
      rawPayload: { ...rawBody },
      matchStatus: 'Failed',
      failureReason: 'Missing or invalid plcSessionId or recordNumber.',
      simulated,
      processedAtIso: nowIso
    };
    db.plcRecords!.unshift(badRecord);
    cfg.lastRecordReceivedAt = nowIso;
    return {
      status: 'failed',
      record: badRecord,
      message: badRecord.failureReason!
    };
  }

  const recordKey = `${plcSessionId}::${recordNumber}`;
  const deterministicId = makePlcRecordId(plcSessionId, recordNumber);
  const existing = db.plcRecords!.find(
    (r) => r.recordKey === recordKey || r.id === deterministicId
  );
  if (existing) {
    // Duplicate arrival: reply success and change nothing!
    return {
      status: 'duplicate',
      record: existing,
      message: 'Duplicate record ignored (already processed).'
    };
  }

  const failRecord = (reason: string, matchedJob?: PlcJob | null) => {
    const failedRec: PlcRecord = {
      id: deterministicId,
      recordKey,
      recordNumber,
      plcSessionId,
      jobNumber: Number.isFinite(jobNumber) ? Math.max(0, jobNumber) : 0,
      batchNumber: Number.isFinite(batchNumber) ? Math.max(0, batchNumber) : 0,
      lineNumber: Number.isFinite(lineNumber) ? Math.max(0, lineNumber) : 0,
      materialCode: Number.isFinite(materialCode) ? Math.max(0, materialCode) : 0,
      actualGrams: Number.isFinite(actualGrams) ? actualGrams : 0,
      alarmCode,
      recordTime,
      rawPayload: { ...rawBody },
      matchStatus: 'Failed',
      failureReason: reason.slice(0, 400),
      simulated,
      processedAtIso: nowIso
    };
    db.plcRecords!.unshift(failedRec);
    cfg.lastRecordReceivedAt = nowIso;
    recordAudit(db, {
      category: 'PLC',
      entityRef: matchedJob?.batchCode || `JOB-${jobNumber}`,
      action: `PLC Record #${recordNumber} Failed Validation${simulated ? ' [SIMULATED]' : ''}`,
      details: `Session ${plcSessionId}: ${reason}`,
      operator: `PLC ${cfg.stationName || 'Bridge'}`
    });
    return {
      status: 'failed' as const,
      record: failedRec,
      job: matchedJob ?? null,
      message: reason
    };
  };

  // Validate fields match sent job & actualGrams > 0
  if (!Number.isFinite(actualGrams) || actualGrams <= 0) {
    return failRecord(`Actual weight must be greater than 0 g (received ${actualGrams} g).`);
  }

  const job = db.plcJobs!.find((j) => j.jobNumber === jobNumber);
  if (!job) {
    return failRecord(`Job number ${jobNumber} not found.`);
  }
  if (job.batchNumber !== batchNumber) {
    return failRecord(
      `Batch number mismatch: expected ${job.batchNumber}, received ${batchNumber}.`,
      job
    );
  }
  if (job.lineNumber !== lineNumber) {
    return failRecord(
      `Line number mismatch: expected ${job.lineNumber}, received ${lineNumber}.`,
      job
    );
  }
  if (job.materialCode !== materialCode) {
    return failRecord(
      `Material code mismatch: expected ${job.materialCode}, received ${materialCode}.`,
      job
    );
  }
  if (job.status === 'Weighed' || job.status === 'Cancelled' || job.status === 'Rejected' || job.status === 'Failed') {
    return failRecord(
      `Job #${job.jobNumber} is already in terminal status "${job.status}".`,
      job
    );
  }

  const batch = db.batches.find((b) => b.id === job.batchId);
  if (!batch) {
    return failRecord(`Linked batch ${job.batchCode} (${job.batchId}) not found.`, job);
  }
  const alloc = batch.allocations.find((a) => a.materialId === job.materialId);
  const lotEntry = alloc?.lotsUsed.find((l) => l.entryId === job.entryId);
  if (!alloc || !lotEntry) {
    return failRecord(`Linked lot line ${job.entryId} not found on batch ${batch.batchNumber}.`, job);
  }

  const isSim = simulated || job.simulated;
  const actualKg = roundKg(actualGrams / 1000);
  const stationLabel = job.stationName || cfg.stationName || 'PLC';
  const operatorLabel = `PLC ${stationLabel}`;
  const isOutCheck =
    Math.abs(actualGrams - job.targetGrams) > Math.max(job.toleranceGrams, 1);
  const notes = isOutCheck
    ? `PLC out of tolerance (${actualGrams} g vs ${job.targetGrams} g ±${job.toleranceGrams} g, alarm ${alarmCode})${isSim ? ' [SIMULATED]' : ''}`
    : alarmCode > 0
    ? `PLC alarm code ${alarmCode}${isSim ? ' [SIMULATED]' : ''}`
    : isSim
    ? 'SIMULATED PLC weight record'
    : undefined;

  const matchedRecord: PlcRecord = {
    id: deterministicId,
    recordKey,
    recordNumber,
    plcSessionId,
    jobNumber,
    batchNumber,
    lineNumber,
    materialCode,
    actualGrams,
    alarmCode,
    recordTime,
    rawPayload: { ...rawBody },
    matchStatus: 'Matched',
    simulated: isSim,
    processedAtIso: nowIso
  };
  db.plcRecords!.unshift(matchedRecord);
  cfg.lastRecordReceivedAt = nowIso;

  const result = applyRecordedWeightToBatch({
    db,
    batch,
    alloc,
    lotEntry,
    actualKg,
    operatorLabel,
    scaleLabel: ` via Keyence PLC (${stationLabel})`,
    entryMethod: 'PLC',
    simulated: isSim,
    notes,
    appendJobEventFn
  });

  job.status = 'Weighed';
  job.actualGrams = actualGrams;
  job.alarmCode = alarmCode;
  job.simulated = isSim;
  job.completedAt = nowIso;

  const link = ensureBatchPlcLink(db, batch.id);
  if (isSim) {
    link.hasSimulatedWeight = true;
    link.simulatedAt = nowIso;
  }

  let pausedBatch = false;
  if (result.isOutOfTolerance) {
    link.plcPaused = true;
    link.pauseReason = `Out of tolerance on ${alloc.materialName} (${lotEntry.lotCode}): ${actualGrams} g vs target ${job.targetGrams} g ±${job.toleranceGrams} g (Job #${job.jobNumber}).`;
    link.pauseBy = operatorLabel;
    link.pauseAt = nowIso;
    link.pausedJobNumber = job.jobNumber;
    pausedBatch = true;
    recordAudit(db, {
      category: 'PLC',
      entityRef: batch.batchNumber,
      action: `PLC Sending Paused (Out of Tolerance)${isSim ? ' [SIMULATED]' : ''}`,
      details: link.pauseReason,
      operator: operatorLabel
    });
  }

  return {
    status: 'accepted',
    record: matchedRecord,
    job,
    pausedBatch,
    message: pausedBatch
      ? `Record saved; out of tolerance — PLC sending paused for batch ${batch.batchNumber}.`
      : `Record saved to batch ${batch.batchNumber} (${actualGrams} g).`
  };
}
