import fs from 'fs';
import path from 'path';
import type {
  Allergen,
  AuditTrailEntry,
  BatchIngredientAllocation,
  BatchRun,
  BatchStepRecord,
  CollationItem,
  InventoryLot,
  JobOrder,
  ManufacturingDatabase,
  PickingItem,
  ProductionEventLog,
  RawMaterial,
  Recipe,
  RecipeProcessStep,
  StockMovement
} from '../src/types.ts';
import { createSeedDatabase } from './seed.ts';
import { getPermissionLabels, ROLE_LEVELS, sanitizePermissionKeys } from '../src/utils/permissions.ts';
import { normalizeTouchscreenSettings } from '../src/utils/touchscreenSettings.ts';
import {
  getActiveUserDb,
  markCloudDirtyIfActive,
  readActiveUserDbSnapshot,
  restoreActiveUserDbSnapshot
} from './firestoreSync.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'manufacturing-db.json');

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function buildPickingItems(
  allocations: BatchIngredientAllocation[],
  lots: InventoryLot[],
  prePicked = false
): PickingItem[] {
  const items: PickingItem[] = [];
  for (const alloc of allocations) {
    for (const l of alloc.lotsUsed) {
      const lotObj = lots.find((x) => x.id === l.lotId);
      items.push({
        materialId: alloc.materialId,
        sku: alloc.sku,
        materialName: alloc.materialName,
        lotCode: l.lotCode,
        storageZone: lotObj?.storageZone ?? 'Warehouse Floor',
        targetKg: l.allocatedKg,
        picked: prePicked
      });
    }
  }
  return items;
}

export function buildCollationItems(batch: BatchRun, preCollated = false): CollationItem[] {
  const existingMap = new Map((batch.collationItems ?? []).map((item) => [item.id, item]));
  const items: CollationItem[] = [];
  const shortBatch = batch.batchNumber.replace(/^B-/, '');
  let seq = 0;

  for (const alloc of batch.allocations) {
    for (const l of alloc.lotsUsed) {
      seq += 1;
      const id = l.entryId ? `${alloc.materialId}:${l.lotId}:${l.entryId}` : `${alloc.materialId}:${l.lotId}`;
      const prev = existingMap.get(id);
      const weighedKg = roundKg(l.actualWeighedKg ?? l.allocatedKg);
      items.push({
        id,
        materialId: alloc.materialId,
        sku: alloc.sku,
        materialName: alloc.materialName,
        stage: alloc.stage,
        lotId: l.lotId,
        lotCode: l.lotCode,
        containerCode: prev?.containerCode ?? `CNT-${shortBatch}-${String(seq).padStart(2, '0')}`,
        weighedKg,
        collated: prev?.collated ?? preCollated,
        collatedBy: prev?.collatedBy,
        collatedAt: prev?.collatedAt,
        vesselRef: prev?.vesselRef ?? batch.collationVessel ?? 'Master Batch Tote #1'
      });
    }
  }
  return items;
}

export function recordAudit(
  db: ManufacturingDatabase,
  entry: Omit<AuditTrailEntry, 'id' | 'timestamp'>
): void {
  if (!Array.isArray(db.auditTrail)) {
    db.auditTrail = [];
  }
  db.auditTrail.unshift({
    ...entry,
    id: makeId('aud'),
    timestamp: new Date().toISOString()
  });
}

export function defaultProcessStepsForRecipe(recipe: Recipe): RecipeProcessStep[] {
  return [
    {
      id: makeId('sop'),
      stepNumber: 1,
      phase: 'Pre-Op & Staging',
      title: 'Pre-Weigh Line Clearance & Scale Zero/Span Check',
      targetParameters: 'Scale tared to 0.000 kg; check-weight deviation within limit'
    },
    {
      id: makeId('sop'),
      stepNumber: 2,
      phase: 'Ingredient Weighing',
      title: 'Multi-Stage FEFO Lot Picking & Container Staging',
      targetParameters: 'All allocated ingredient lots barcode-scanned at station'
    },
    {
      id: makeId('sop'),
      stepNumber: 3,
      phase: 'Ingredient Weighing',
      title: `Weigh & Verify All Ingredients (${recipe.name})`,
      targetParameters: `${recipe.targetSpecs.weighingTolerance} on ${recipe.targetSpecs.requiredScaleClass}`
    },
    {
      id: makeId('sop'),
      stepNumber: 4,
      phase: 'Packaging & Yield',
      title: 'Container Seal, GMP Label Print & Net Yield Reconciliation',
      targetParameters: `Target: ${recipe.targetSpecs.containerTarget}; Expected yield ≥ ${recipe.expectedYieldPct}%`
    }
  ];
}

export function buildBatchStepRecords(
  recipe: Recipe,
  operator: string,
  preOpSanitationPassed: boolean
): BatchStepRecord[] {
  const steps =
    recipe.processSteps && recipe.processSteps.length > 0
      ? recipe.processSteps
      : defaultProcessStepsForRecipe(recipe);

  return steps.map((step, idx) => {
    const isPreOp = idx === 0 && preOpSanitationPassed;
    return {
      id: makeId('sr'),
      stepNumber: step.stepNumber,
      phase: step.phase,
      title: step.title,
      targetSpec: step.targetParameters,
      actualObservation: isPreOp ? 'Pre-op sanitation & scale zero/span check verified at dispatch' : '',
      status: isPreOp ? 'Completed' : 'Pending',
      operator: isPreOp ? operator : '',
      recordedAt: isPreOp ? new Date().toISOString() : undefined
    };
  });
}

function hasLegacyKettleText(value: unknown): boolean {
  if (!value) return false;
  return /kettle|steam|simmer|pasteur|hot-fill|hot fill|extrusion|slab roll|cooling tunnel|ultrasonic|cap torque|brixTarget|°Brix/i.test(
    JSON.stringify(value)
  );
}

export function loadDatabase(): ManufacturingDatabase {
  const activeDb = getActiveUserDb();
  if (activeDb) {
    return activeDb;
  }
  ensureDataDir();
  if (!fs.existsSync(DB_FILE)) {
    const seed = createSeedDatabase();
    saveDatabase(seed);
    return seed;
  }
  const raw = fs.readFileSync(DB_FILE, 'utf-8');
  const parsed = JSON.parse(raw) as Partial<ManufacturingDatabase>;
  const seed = createSeedDatabase();

  let changed = false;
  if (!Array.isArray(parsed.jobOrders)) {
    parsed.jobOrders = seed.jobOrders;
    changed = true;
  }
  if (!Array.isArray(parsed.plcConfigs)) {
    parsed.plcConfigs = [];
    changed = true;
  }
  if (!Array.isArray(parsed.plcMaterialCodes)) {
    parsed.plcMaterialCodes = [];
    changed = true;
  }
  if (!Array.isArray(parsed.plcBatchLinks)) {
    parsed.plcBatchLinks = [];
    changed = true;
  }
  if (!Array.isArray(parsed.plcJobs)) {
    parsed.plcJobs = [];
    changed = true;
  }
  if (!Array.isArray(parsed.plcRecords)) {
    parsed.plcRecords = [];
    changed = true;
  }
  if (!Array.isArray(parsed.scales)) {
    parsed.scales = seed.scales;
    changed = true;
  } else {
    for (const sc of parsed.scales) {
      const seedSc = seed.scales.find((ss) => ss.id === sc.id);
      if (!sc.connectionConfig) {
        sc.connectionConfig = seedSc?.connectionConfig ?? {
          transport: 'Simulated',
          protocol: 'Modbus TCP (FC03/FC04)',
          host: '192.168.10.20',
          port: 502,
          timeoutMs: 1500,
          pollIntervalMs: 500,
          modbusUnitId: 1,
          modbusFunctionCode: 3,
          modbusRegisterAddress: 0,
          modbusDataType: 'FLOAT32',
          modbusByteOrder: 'ABCD',
          scaleFactorToKg: 1,
          baudRate: 9600,
          dataBits: 8,
          parity: 'None',
          stopBits: 1,
          lineEnding: 'CRLF',
          pollCommand: 'SI',
          zeroCommand: 'Z',
          tareCommand: 'T'
        };
        changed = true;
      }
      if (!sc.connectionStatus) {
        sc.connectionStatus =
          sc.connectionConfig.transport === 'Simulated' ? 'Simulated' : 'Disconnected';
        changed = true;
      }
      if (!sc.routineTestPlan) {
        sc.routineTestPlan = seedSc?.routineTestPlan ?? {
          standard: 'GWP™',
          testType: 'Sensitivity & Repeatability',
          frequencyHours: 24,
          lastRoutineTestAt: sc.lastCalibratedAt,
          nextRoutineTestDue: new Date(
            new Date(sc.lastCalibratedAt).getTime() + 24 * 3600 * 1000
          ).toISOString()
        };
        changed = true;
      }
      if (!sc.certificateNumber) {
        sc.certificateNumber = seedSc?.certificateNumber;
        if (sc.certificateNumber) changed = true;
      }
      if (!sc.certificateExpiryDate) {
        sc.certificateExpiryDate =
          seedSc?.certificateExpiryDate ??
          addDaysIso((sc.lastCalibratedAt || new Date().toISOString()).slice(0, 10), 180);
        changed = true;
      }
    }
  }
  if (!Array.isArray(parsed.calibrationLogs)) {
    parsed.calibrationLogs = seed.calibrationLogs;
    changed = true;
  } else {
    for (const log of parsed.calibrationLogs) {
      const seedLog = seed.calibrationLogs.find((sl) => sl.id === log.id);
      if (!log.certificateExpiryDate) {
        log.certificateExpiryDate =
          seedLog?.certificateExpiryDate ??
          addDaysIso((log.timestamp || new Date().toISOString()).slice(0, 10), 180);
        changed = true;
      }
      if (!Array.isArray(log.weightChecks) || log.weightChecks.length === 0) {
        log.weightChecks = seedLog?.weightChecks ?? [
          {
            id: `${log.id}-pt1`,
            label: 'Check Weight',
            weightClass: log.testWeightClass ?? seedLog?.testWeightClass ?? 'M1',
            weightSerial: log.testWeightSerial ?? seedLog?.testWeightSerial,
            referenceWeightKg: log.referenceWeightKg,
            measuredWeightKg: log.measuredWeightKg,
            deviationG: log.deviationG,
            passed: log.passed
          }
        ];
        changed = true;
      }
    }
  }
  if (!Array.isArray(parsed.users)) {
    parsed.users = seed.users;
    changed = true;
  } else {
    for (const usr of parsed.users) {
      if (!Array.isArray(usr.functionAccess)) {
        usr.functionAccess = [...(ROLE_LEVELS[usr.role]?.permissions ?? [])];
        usr.permissions = getPermissionLabels(usr.functionAccess);
        changed = true;
      } else {
        const sanitized = sanitizePermissionKeys(usr.functionAccess);
        if (sanitized.length !== usr.functionAccess.length) {
          usr.functionAccess = sanitized;
          usr.permissions = getPermissionLabels(sanitized);
          changed = true;
        }
      }
    }
  }
  if (!Array.isArray(parsed.auditTrail)) {
    parsed.auditTrail = seed.auditTrail;
    changed = true;
  }
  if (Array.isArray(parsed.materials)) {
    for (const mat of parsed.materials) {
      const seedMat = seed.materials.find((sm) => sm.id === mat.id);
      if (mat.activeContentPct === undefined) {
        mat.activeContentPct = seedMat?.activeContentPct ?? 100;
        changed = true;
      }
      if (mat.defaultTolerancePct === undefined) {
        mat.defaultTolerancePct = seedMat?.defaultTolerancePct ?? 0.5;
        changed = true;
      }
      if (mat.preWeighedBag === undefined && seedMat?.preWeighedBag) {
        mat.preWeighedBag = seedMat.preWeighedBag;
        mat.bagWeightKg = seedMat.bagWeightKg;
        changed = true;
      }
      if (!Array.isArray(mat.ghsHazards)) {
        mat.ghsHazards = seedMat?.ghsHazards ?? ['None'];
        mat.ghsSafetyText = seedMat?.ghsSafetyText;
        changed = true;
      }
      if (!mat.barcode) {
        mat.barcode = seedMat?.barcode ?? `${mat.sku}-RM`;
        changed = true;
      }
    }
  }
  if (Array.isArray(parsed.recipes)) {
    for (const rec of parsed.recipes) {
      const seedRec = seed.recipes.find((sr) => sr.id === rec.id);
      const specs = rec.targetSpecs as unknown as Record<string, string> | undefined;
      if (!specs || !specs.weighingTolerance || hasLegacyKettleText(rec)) {
        if (seedRec) {
          rec.targetSpecs = seedRec.targetSpecs;
          rec.storageInstructions = seedRec.storageInstructions;
          rec.processSteps = seedRec.processSteps;
          rec.ccpSteps = seedRec.ccpSteps;
        } else {
          rec.targetSpecs = {
            weighingTolerance: '±0.5% Macro / ±0.1% Micro',
            requiredScaleClass: 'Micro (PR 5220) + Bench (PR 5410)',
            dosingSequence: 'Dry Blend -> Wet Emulsion -> Inclusion',
            containerTarget: `${rec.standardBatchSizeKg} kg Batch Tote`
          };
          rec.processSteps = defaultProcessStepsForRecipe(rec);
        }
        changed = true;
      } else if (!Array.isArray(rec.processSteps) || rec.processSteps.length === 0) {
        rec.processSteps = seedRec?.processSteps ?? defaultProcessStepsForRecipe(rec);
        changed = true;
      }

      if (!Array.isArray(rec.approvalHistory)) {
        rec.approvalHistory = seedRec?.approvalHistory ?? [
          {
            id: makeId('rah'),
            timestamp: rec.updatedAt ? `${rec.updatedAt}T08:00:00Z` : new Date().toISOString(),
            revision: rec.revision || 'Rev 1.0',
            action: rec.status === 'Approved' ? 'Approved' : 'Created',
            fromStatus: 'Draft',
            toStatus: rec.status,
            actor: rec.approvedBy || 'QA Engineering',
            actorRole: 'Administrator',
            comment: 'Initial baseline imported into recipe governance history.'
          }
        ];
        changed = true;
      }
      if (!Array.isArray(rec.versionHistory)) {
        rec.versionHistory = seedRec?.versionHistory ?? [];
        changed = true;
      }
      if (!rec.submittedForQaAt && seedRec?.submittedForQaAt) {
        rec.submittedForQaAt = seedRec.submittedForQaAt;
        rec.submittedForQaBy = seedRec.submittedForQaBy;
        changed = true;
      }
    }
  }
  if (Array.isArray(parsed.jobOrders)) {
    const todayIso = new Date().toISOString().slice(0, 10);
    for (const jo of parsed.jobOrders) {
      const seedJo = seed.jobOrders.find((sj) => sj.id === jo.id);
      if (seedJo && hasLegacyKettleText(jo)) {
        jo.productionLine = seedJo.productionLine;
        jo.notes = seedJo.notes;
        jo.eventLogs = seedJo.eventLogs;
        changed = true;
      } else if (/Line 01|Line 02|kettle/i.test(jo.productionLine || '')) {
        jo.productionLine = 'Station 01 - Micro & Bench Scales';
        changed = true;
      }
      if (
        jo.status === 'Open' &&
        jo.autoCancelExpired &&
        jo.validUntil &&
        jo.validUntil < todayIso
      ) {
        jo.status = 'Cancelled';
        jo.eventLogs.push({
          id: makeId('evt'),
          timestamp: new Date().toISOString(),
          batchNumber: '—',
          phase: 'Job Dispatch',
          action: 'Auto-Cancelled (Validity Expired)',
          details: `Job order validity date (${jo.validUntil}) elapsed without batch dispatch.`,
          operator: 'System Guard',
          status: 'Deviation'
        });
        recordAudit(parsed as ManufacturingDatabase, {
          category: 'Production Step',
          entityRef: jo.jobNumber,
          action: 'Job Order Auto-Cancelled',
          details: `Order ${jo.jobNumber} expired on ${jo.validUntil} and was auto-cancelled.`,
          operator: 'System Guard'
        });
        changed = true;
      }
    }
  }
  if (Array.isArray(parsed.batches)) {
    for (const bat of parsed.batches) {
      const seedBat = seed.batches.find((sb) => sb.id === bat.id);
      if (seedBat && hasLegacyKettleText(bat)) {
        bat.productionLine = seedBat.productionLine;
        bat.qaReleaseNotes = seedBat.qaReleaseNotes;
        bat.ccpLogs = seedBat.ccpLogs;
        bat.stepRecords = seedBat.stepRecords;
        changed = true;
      } else if (/Line 01|Line 02|kettle/i.test(bat.productionLine || '')) {
        bat.productionLine = 'Station 01 - Micro & Bench Scales';
        changed = true;
      }
      if (!Array.isArray(bat.stepRecords)) {
        const rec = parsed.recipes?.find((r) => r.id === bat.recipeId);
        bat.stepRecords =
          seedBat?.stepRecords ??
          (rec ? buildBatchStepRecords(rec, bat.leadOperator, bat.preOpSanitationPassed) : []);
        if (seedBat?.jobOrderId) {
          bat.jobOrderId = seedBat.jobOrderId;
          bat.jobNumber = seedBat.jobNumber;
          bat.batchSequenceLabel = seedBat.batchSequenceLabel;
        }
        changed = true;
      }
      if (!Array.isArray(bat.pickingItems)) {
        bat.pickingItems =
          seedBat?.pickingItems ??
          buildPickingItems(bat.allocations, parsed.lots ?? [], bat.status === 'Released');
        bat.pickingVerified = seedBat?.pickingVerified ?? bat.status === 'Released';
        changed = true;
      }
      if (!Array.isArray(bat.collationItems)) {
        const preCollated = bat.status === 'Released' || bat.status === 'QA Review';
        bat.collationItems = buildCollationItems(bat, preCollated);
        bat.collationVerified = preCollated;
        bat.collationVessel = bat.collationVessel || 'Master Batch Tote #1';
        changed = true;
      }
    }
  }
  if (Array.isArray(parsed.auditTrail)) {
    for (const entry of parsed.auditTrail) {
      const seedAud = seed.auditTrail.find((sa) => sa.id === entry.id);
      if (seedAud && hasLegacyKettleText(entry)) {
        entry.details = seedAud.details;
        changed = true;
      }
    }
  }

  if (
    !parsed.systemSettings ||
    (parsed.systemSettings.weightUnit !== 'kg' && parsed.systemSettings.weightUnit !== 'g')
  ) {
    parsed.systemSettings = {
      weightUnit: 'kg',
      touchscreenSettings: normalizeTouchscreenSettings(undefined)
    };
    changed = true;
  } else if (!parsed.systemSettings.touchscreenSettings) {
    parsed.systemSettings.touchscreenSettings = normalizeTouchscreenSettings(undefined);
    changed = true;
  } else {
    parsed.systemSettings.touchscreenSettings = normalizeTouchscreenSettings(
      parsed.systemSettings.touchscreenSettings
    );
  }

  if (!parsed.systemSettings.jobHoldAccessBackfilled) {
    if (Array.isArray(parsed.users)) {
      for (const usr of parsed.users) {
        if (
          (usr.role === 'Supervisor' || usr.role === 'Administrator') &&
          (!Array.isArray(usr.functionAccess) || !usr.functionAccess.includes('action:jobHold'))
        ) {
          const nextAccess = sanitizePermissionKeys([
            ...(Array.isArray(usr.functionAccess) ? usr.functionAccess : []),
            'action:jobHold'
          ]);
          usr.functionAccess = nextAccess;
          usr.permissions = getPermissionLabels(nextAccess);
        }
      }
    }
    parsed.systemSettings.jobHoldAccessBackfilled = true;
    changed = true;
  }

  const db = parsed as ManufacturingDatabase;
  if (changed) {
    saveDatabase(db);
  }
  return db;
}

export function readRawDatabaseSnapshot(): string | null {
  const activeSnap = readActiveUserDbSnapshot();
  if (activeSnap !== null) return activeSnap;
  ensureDataDir();
  if (!fs.existsSync(DB_FILE)) return null;
  return fs.readFileSync(DB_FILE, 'utf-8');
}

export function restoreRawDatabaseSnapshot(snapshot: string | null): void {
  if (restoreActiveUserDbSnapshot(snapshot)) return;
  ensureDataDir();
  if (snapshot === null) {
    if (fs.existsSync(DB_FILE)) fs.unlinkSync(DB_FILE);
    return;
  }
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, snapshot, 'utf-8');
  fs.renameSync(tmpFile, DB_FILE);
}

export function writeDatabaseCache(db: ManufacturingDatabase): void {
  ensureDataDir();
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
  fs.renameSync(tmpFile, DB_FILE);
}

export function saveDatabase(db: ManufacturingDatabase): void {
  if (getActiveUserDb()) {
    markCloudDirtyIfActive(db);
    return;
  }
  writeDatabaseCache(db);
  markCloudDirtyIfActive(db);
}

export function roundKg(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function computeRecipeAllergens(recipe: Recipe, materials: RawMaterial[]): Allergen[] {
  const set = new Set<Allergen>();
  for (const item of recipe.ingredients) {
    const mat = materials.find((m) => m.id === item.materialId);
    if (mat) {
      for (const allergen of mat.allergens) {
        set.add(allergen);
      }
    }
  }
  return Array.from(set);
}

export function allocateFefoLots(
  recipe: Recipe,
  targetBatchSizeKg: number,
  materials: RawMaterial[],
  lots: InventoryLot[],
  customAllocations?: { materialId: string; lotsUsed: { lotId: string; allocatedKg: number }[] }[]
): { allocations: BatchIngredientAllocation[]; errors: string[] } {
  const errors: string[] = [];
  const allocations: BatchIngredientAllocation[] = [];
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const runningReservedByLot = new Map<string, number>();

  for (const ing of recipe.ingredients) {
    const mat = materials.find((m) => m.id === ing.materialId);
    if (!mat) {
      errors.push(`Unknown raw material ID: ${ing.materialId}`);
      continue;
    }

    const targetKg = roundKg((targetBatchSizeKg * ing.percentage) / 100);
    const customEntry = customAllocations?.find((c) => c.materialId === ing.materialId);
    const lotsUsed: BatchIngredientAllocation['lotsUsed'] = [];

    if (customEntry && customEntry.lotsUsed.length > 0) {
      let sumAllocated = 0;
      const seenLotIds = new Set<string>();
      for (const req of customEntry.lotsUsed) {
        if (seenLotIds.has(req.lotId)) {
          errors.push(`Duplicate lot ${req.lotId} listed for ${mat.name}. Combine into one allocation entry.`);
          continue;
        }
        seenLotIds.add(req.lotId);
        const lot = lots.find((l) => l.id === req.lotId && l.materialId === ing.materialId);
        if (!lot) {
          errors.push(`Selected lot ${req.lotId} does not belong to ${mat.name}.`);
          continue;
        }
        if (lot.qaStatus !== 'Released') {
          errors.push(
            `Lot ${lot.lotCode} (${mat.name}) is in ${lot.qaStatus} status and cannot be allocated.`
          );
          continue;
        }
        if (lot.expiryDate && lot.expiryDate < todayIso) {
          errors.push(
            `Lot ${lot.lotCode} (${mat.name}) expired on ${lot.expiryDate} and cannot be allocated.`
          );
          continue;
        }
        const alreadyClaimed = runningReservedByLot.get(lot.id) ?? 0;
        const allocKg = roundKg(req.allocatedKg);
        if (!Number.isFinite(allocKg) || allocKg <= 0) {
          continue;
        }
        runningReservedByLot.set(lot.id, roundKg(alreadyClaimed + allocKg));
        sumAllocated = roundKg(sumAllocated + allocKg);
        lotsUsed.push({
          entryId: makeId('le'),
          lotId: lot.id,
          lotCode: lot.lotCode,
          coaNumber: lot.coaNumber,
          allocatedKg: allocKg,
          verified: false,
          unitCostPerKg: lot.unitCostPerKg
        });
      }
      if (Math.abs(sumAllocated - targetKg) > 0.02) {
        errors.push(
          `Allocated quantity for ${mat.name} (${sumAllocated.toFixed(3)} kg) must match target (${targetKg.toFixed(3)} kg).`
        );
      }
    } else {
      const releasedLots = lots
        .filter((l) => l.materialId === ing.materialId && l.qaStatus === 'Released')
        .filter((l) => !l.expiryDate || l.expiryDate >= todayIso)
        .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
      const eligibleLots = releasedLots.filter(
        (l) => roundKg(l.qtyAvailableKg - l.qtyReservedKg - (runningReservedByLot.get(l.id) ?? 0)) > 0
      );

      let remaining = targetKg;
      for (const lot of eligibleLots) {
        if (remaining <= 0.0001) break;
        const alreadyClaimed = runningReservedByLot.get(lot.id) ?? 0;
        const freeKg = roundKg(lot.qtyAvailableKg - lot.qtyReservedKg - alreadyClaimed);
        const takeKg = roundKg(Math.min(remaining, freeKg));
        if (takeKg > 0) {
          runningReservedByLot.set(lot.id, roundKg(alreadyClaimed + takeKg));
          lotsUsed.push({
            entryId: makeId('le'),
            lotId: lot.id,
            lotCode: lot.lotCode,
            coaNumber: lot.coaNumber,
            allocatedKg: takeKg,
            verified: false,
            unitCostPerKg: lot.unitCostPerKg
          });
          remaining = roundKg(remaining - takeKg);
        }
      }

      if (remaining > 0.0001) {
        const fallbackLot = releasedLots[0];

        if (fallbackLot) {
          const existingEntry = lotsUsed.find((entry) => entry.lotId === fallbackLot.id);
          if (existingEntry) {
            existingEntry.allocatedKg = roundKg(existingEntry.allocatedKg + remaining);
          } else {
            lotsUsed.push({
              entryId: makeId('le'),
              lotId: fallbackLot.id,
              lotCode: fallbackLot.lotCode,
              coaNumber: fallbackLot.coaNumber,
              allocatedKg: remaining,
              verified: false,
              unitCostPerKg: fallbackLot.unitCostPerKg
            });
          }
          const alreadyClaimed = runningReservedByLot.get(fallbackLot.id) ?? 0;
          runningReservedByLot.set(fallbackLot.id, roundKg(alreadyClaimed + remaining));
        } else {
          lotsUsed.push({
            entryId: makeId('le'),
            lotId: `open-${mat.id}`,
            lotCode: 'OPEN-STOCK',
            coaNumber: 'N/A',
            allocatedKg: remaining,
            verified: false,
            unitCostPerKg: mat.defaultUnitCostPerKg ?? 0
          });
        }
        remaining = 0;
      }
    }

    const activePct = mat.activeContentPct && mat.activeContentPct > 0 && mat.activeContentPct < 100
      ? mat.activeContentPct
      : 100;
    const potencyAdjustedTargetKg =
      activePct < 100 ? roundKg(targetKg / (activePct / 100)) : undefined;

    allocations.push({
      materialId: mat.id,
      materialName: mat.name,
      sku: mat.sku,
      stage: ing.stage,
      targetKg,
      potencyAdjustedTargetKg,
      tolerancePct: ing.tolerancePct ?? mat.defaultTolerancePct ?? 0.5,
      lotsUsed
    });
  }

  return { allocations, errors };
}

export function appendJobEvent(
  db: ManufacturingDatabase,
  jobOrderId: string | undefined,
  entry: Omit<ProductionEventLog, 'id' | 'timestamp'>
): void {
  if (!jobOrderId) return;
  const jo: JobOrder | undefined = db.jobOrders.find((j) => j.id === jobOrderId);
  if (!jo) return;
  jo.eventLogs.push({
    ...entry,
    id: makeId('evt'),
    timestamp: new Date().toISOString()
  });
}

export function addMovement(
  db: ManufacturingDatabase,
  entry: Omit<StockMovement, 'id' | 'timestamp'>
): void {
  db.movements.unshift({
    ...entry,
    id: makeId('mov'),
    timestamp: new Date().toISOString()
  });
}

export function addDaysIso(dateStr: string, days: number): string {
  const date = new Date(dateStr);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function updateBatchInDb(
  db: ManufacturingDatabase,
  batchId: string,
  updater: (batch: BatchRun) => void
): BatchRun | null {
  const batch = db.batches.find((b) => b.id === batchId);
  if (!batch) return null;
  updater(batch);
  return batch;
}
