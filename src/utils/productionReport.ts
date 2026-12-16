import type {
  BatchRun,
  ManufacturingDatabase,
  MaterialCategory,
  StockMovement,
  WeightDisplayUnit
} from '../types';
import { getMaterialStockSummary, kgToDisplay } from './calculations';

export type ReportDatePreset = 'all' | 'today' | '7d' | '30d' | 'thisMonth' | 'lastMonth' | 'custom';
export type ReportBatchScope = 'all_active' | 'completed' | 'released_only';

export interface BatchReportRow {
  id: string;
  reportDate: string;
  batchNumber: string;
  finishedLotCode: string;
  recipeId: string;
  recipeCode: string;
  recipeName: string;
  recipeRevision: string;
  status: BatchRun['status'];
  targetBatchSizeKg: number;
  weighedTargetKg: number;
  weighedInputKg: number;
  overdoseVarianceKg: number;
  finishedOutputKg: number;
  processLossKg: number;
  rejectedOutputKg: number;
  totalWastageKg: number;
  yieldRecoveryPct: number | null;
  wastageRatePct: number | null;
  inputCost: number;
  wastageCost: number;
  isFinished: boolean;
  verifiedLotCount: number;
  totalLotCount: number;
}

export interface FinishedProductReportRow {
  recipeId: string;
  recipeCode: string;
  recipeName: string;
  recipeRevision: string;
  batchCount: number;
  finishedCount: number;
  releasedCount: number;
  rejectedCount: number;
  inProgressCount: number;
  targetBatchKg: number;
  weighedInputKg: number;
  completedInputKg: number;
  finishedOutputKg: number;
  processLossKg: number;
  rejectedOutputKg: number;
  totalWastageKg: number;
  overdoseVarianceKg: number;
  yieldRecoveryPct: number | null;
  wastageRatePct: number | null;
  wastageCost: number;
}

export interface RawMaterialReportRow {
  materialId: string;
  sku: string;
  materialName: string;
  category: MaterialCategory | 'Other';
  avgUnitCostPerKg: number;
  allocatedTargetKg: number;
  weighedTargetKg: number;
  consumedKg: number;
  dosingVarianceKg: number;
  processLossShareKg: number;
  directScrapKg: number;
  qaAdjustmentNetKg: number;
  receivedKg: number;
  totalWastageKg: number;
  wastagePct: number | null;
  consumedCost: number;
  wastageCost: number;
  batchCount: number;
}

export interface ProductionReportSummary {
  totalBatches: number;
  finishedBatches: number;
  releasedBatches: number;
  rejectedBatches: number;
  inProgressBatches: number;
  totalTargetBatchKg: number;
  totalWeighedInputKg: number;
  completedInputKg: number;
  totalFinishedOutputKg: number;
  totalProcessLossKg: number;
  totalRejectedKg: number;
  totalDirectScrapKg: number;
  totalCombinedWastageKg: number;
  totalDosingVarianceKg: number;
  totalRawConsumedKg: number;
  totalReceivedKg: number;
  overallYieldPct: number | null;
  overallWastagePct: number | null;
  totalConsumedCost: number;
  totalWastageCost: number;
}

export interface ProductionReportResult {
  summary: ProductionReportSummary;
  batchRows: BatchReportRow[];
  finishedProducts: FinishedProductReportRow[];
  rawMaterials: RawMaterialReportRow[];
  scrapMovements: StockMovement[];
  qaAdjustments: StockMovement[];
  unit: WeightDisplayUnit;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatLocalIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function resolveDatePresetRange(
  preset: Exclude<ReportDatePreset, 'custom'>,
  anchorDate = new Date()
): { from: string; to: string } {
  const todayStr = formatLocalIsoDate(anchorDate);
  if (preset === 'all') {
    return { from: '', to: '' };
  }
  if (preset === 'today') {
    return { from: todayStr, to: todayStr };
  }
  if (preset === '7d') {
    const start = new Date(anchorDate);
    start.setDate(start.getDate() - 6);
    return { from: formatLocalIsoDate(start), to: todayStr };
  }
  if (preset === '30d') {
    const start = new Date(anchorDate);
    start.setDate(start.getDate() - 29);
    return { from: formatLocalIsoDate(start), to: todayStr };
  }
  if (preset === 'thisMonth') {
    const start = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
    const end = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 0);
    return { from: formatLocalIsoDate(start), to: formatLocalIsoDate(end) };
  }
  // lastMonth
  const start = new Date(anchorDate.getFullYear(), anchorDate.getMonth() - 1, 1);
  const end = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 0);
  return { from: formatLocalIsoDate(start), to: formatLocalIsoDate(end) };
}

export function getBatchReportDate(batch: BatchRun): string {
  return (batch.completedAt ?? batch.startedAt ?? batch.plannedDate).slice(0, 10);
}

function isDateInRange(dateIso: string, dateFrom: string, dateTo: string): boolean {
  const day = dateIso.slice(0, 10);
  if (dateFrom && day < dateFrom) return false;
  if (dateTo && day > dateTo) return false;
  return true;
}

export function buildProductionReport(
  db: ManufacturingDatabase,
  options: {
    dateFrom: string;
    dateTo: string;
    batchScope: ReportBatchScope;
    searchQuery?: string;
    recipeFilterId?: string;
  }
): ProductionReportResult {
  const unit: WeightDisplayUnit = db.systemSettings?.weightUnit ?? 'kg';
  const { dateFrom, dateTo, batchScope, searchQuery = '', recipeFilterId = 'ALL' } = options;
  const query = searchQuery.trim().toLowerCase();

  // Filter batches by date, status scope, recipe, and search query
  const filteredBatches = db.batches.filter((batch) => {
    if (batch.status === 'Cancelled') return false;
    if (batchScope === 'completed') {
      if (batch.status !== 'QA Review' && batch.status !== 'Released' && batch.status !== 'Rejected') {
        return false;
      }
    } else if (batchScope === 'released_only') {
      if (batch.status !== 'Released') return false;
    }

    const reportDate = getBatchReportDate(batch);
    if (!isDateInRange(reportDate, dateFrom, dateTo)) return false;

    if (recipeFilterId !== 'ALL' && batch.recipeId !== recipeFilterId) return false;

    if (query) {
      const hitBatch =
        batch.batchNumber.toLowerCase().includes(query) ||
        batch.finishedLotCode.toLowerCase().includes(query) ||
        batch.recipeCode.toLowerCase().includes(query) ||
        batch.recipeName.toLowerCase().includes(query) ||
        batch.allocations.some(
          (a) =>
            a.materialName.toLowerCase().includes(query) ||
            a.sku.toLowerCase().includes(query)
        );
      if (!hitBatch) return false;
    }
    return true;
  });

  // Filter movements by date (and search query if applicable)
  const filteredMovements = db.movements.filter((mov) => {
    if (!isDateInRange(mov.timestamp, dateFrom, dateTo)) return false;
    if (query) {
      const mat = db.materials.find((m) => m.id === mov.materialId);
      const hitMov =
        mov.materialName.toLowerCase().includes(query) ||
        (mat?.sku.toLowerCase().includes(query) ?? false) ||
        mov.lotCode.toLowerCase().includes(query) ||
        mov.referenceId.toLowerCase().includes(query);
      if (!hitMov) return false;
    }
    return true;
  });

  const scrapMovements = filteredMovements.filter(
    (m) => m.type === 'Scrap / Waste' && m.deltaKg < 0
  );
  const qaAdjustments = filteredMovements.filter((m) => m.type === 'QA Adjustment');

  // Build Batch Rows + accumulate raw material usage & pro-rata process loss
  const materialMap = new Map<
    string,
    {
      materialId: string;
      sku: string;
      materialName: string;
      category: MaterialCategory | 'Other';
      avgUnitCostPerKg: number;
      allocatedTargetKg: number;
      weighedTargetKg: number;
      consumedKg: number;
      dosingVarianceKg: number;
      processLossShareKg: number;
      directScrapKg: number;
      qaAdjustmentNetKg: number;
      receivedKg: number;
      consumedCost: number;
      processLossCost: number;
      batchIds: Set<string>;
    }
  >();

  const ensureMaterialEntry = (materialId: string, fallbackName?: string, fallbackSku?: string) => {
    const existing = materialMap.get(materialId);
    if (existing) return existing;
    const mat = db.materials.find((m) => m.id === materialId);
    const stockSummary = getMaterialStockSummary(materialId, db.lots);
    const avgCost = stockSummary.avgCostPerKg ?? mat?.defaultUnitCostPerKg ?? 0;
    const entry = {
      materialId,
      sku: mat?.sku ?? fallbackSku ?? materialId,
      materialName: mat?.name ?? fallbackName ?? materialId,
      category: mat?.category ?? ('Other' as const),
      avgUnitCostPerKg: avgCost,
      allocatedTargetKg: 0,
      weighedTargetKg: 0,
      consumedKg: 0,
      dosingVarianceKg: 0,
      processLossShareKg: 0,
      directScrapKg: 0,
      qaAdjustmentNetKg: 0,
      receivedKg: 0,
      consumedCost: 0,
      processLossCost: 0,
      batchIds: new Set<string>()
    };
    materialMap.set(materialId, entry);
    return entry;
  };

  const batchRows: BatchReportRow[] = [];
  const productMap = new Map<string, FinishedProductReportRow>();

  for (const batch of filteredBatches) {
    const reportDate = getBatchReportDate(batch);
    const isFinished =
      batch.status === 'QA Review' ||
      batch.status === 'Released' ||
      batch.status === 'Rejected';

    let weighedInputKg = 0;
    let weighedTargetKg = 0;
    let inputCost = 0;
    let verifiedLotCount = 0;
    let totalLotCount = 0;

    const batchLotConsumptions: {
      materialId: string;
      materialName: string;
      sku: string;
      allocatedKg: number;
      consumedKg: number;
      verified: boolean;
      unitCostPerKg: number;
    }[] = [];

    for (const alloc of batch.allocations) {
      for (const lotEntry of alloc.lotsUsed) {
        totalLotCount += 1;
        const entry = ensureMaterialEntry(alloc.materialId, alloc.materialName, alloc.sku);
        entry.allocatedTargetKg += lotEntry.allocatedKg;
        entry.batchIds.add(batch.id);

        if (lotEntry.verified) {
          verifiedLotCount += 1;
          const actual = lotEntry.actualWeighedKg ?? lotEntry.allocatedKg;
          weighedInputKg += actual;
          weighedTargetKg += lotEntry.allocatedKg;
          const lotCost = actual * lotEntry.unitCostPerKg;
          inputCost += lotCost;

          entry.weighedTargetKg += lotEntry.allocatedKg;
          entry.consumedKg += actual;
          entry.dosingVarianceKg += actual - lotEntry.allocatedKg;
          entry.consumedCost += lotCost;

          batchLotConsumptions.push({
            materialId: alloc.materialId,
            materialName: alloc.materialName,
            sku: alloc.sku,
            allocatedKg: lotEntry.allocatedKg,
            consumedKg: actual,
            verified: true,
            unitCostPerKg: lotEntry.unitCostPerKg
          });
        }
      }
    }

    const overdoseVarianceKg = round3(weighedInputKg - weighedTargetKg);
    const inputRef = weighedInputKg > 0 ? weighedInputKg : batch.targetBatchSizeKg;

    let finishedOutputKg = 0;
    let processLossKg = 0;
    let rejectedOutputKg = 0;
    let totalWastageKg = 0;
    let yieldRecoveryPct: number | null = null;
    let wastageRatePct: number | null = null;
    let wastageCost = 0;

    if (isFinished) {
      const recordedYield = batch.actualYieldKg ?? 0;
      if (batch.status === 'Rejected') {
        finishedOutputKg = 0;
        rejectedOutputKg = recordedYield > 0 ? recordedYield : inputRef;
        processLossKg = Math.max(0, round3(inputRef - rejectedOutputKg));
        totalWastageKg = round3(processLossKg + rejectedOutputKg);
        yieldRecoveryPct = 0;
        wastageRatePct = inputRef > 0 ? (totalWastageKg / inputRef) * 100 : 100;
      } else {
        finishedOutputKg = recordedYield;
        rejectedOutputKg = 0;
        processLossKg = Math.max(0, round3(inputRef - finishedOutputKg));
        totalWastageKg = processLossKg;
        yieldRecoveryPct = inputRef > 0 ? (finishedOutputKg / inputRef) * 100 : 0;
        wastageRatePct = inputRef > 0 ? (totalWastageKg / inputRef) * 100 : 0;
      }

      if (inputRef > 0 && totalWastageKg > 0) {
        wastageCost = (totalWastageKg / inputRef) * inputCost;
      }

      // Attribute batch wastage pro-rata across consumed materials so RM wastage reconciles
      if (totalWastageKg > 0 && weighedInputKg > 0) {
        for (const item of batchLotConsumptions) {
          const share = item.consumedKg / weighedInputKg;
          const entry = ensureMaterialEntry(item.materialId, item.materialName, item.sku);
          const lossShare = totalWastageKg * share;
          entry.processLossShareKg += lossShare;
          entry.processLossCost += lossShare * item.unitCostPerKg;
        }
      }
    }

    batchRows.push({
      id: batch.id,
      reportDate,
      batchNumber: batch.batchNumber,
      finishedLotCode: batch.finishedLotCode,
      recipeId: batch.recipeId,
      recipeCode: batch.recipeCode,
      recipeName: batch.recipeName,
      recipeRevision: batch.recipeRevision,
      status: batch.status,
      targetBatchSizeKg: batch.targetBatchSizeKg,
      weighedTargetKg: round3(weighedTargetKg),
      weighedInputKg: round3(weighedInputKg),
      overdoseVarianceKg,
      finishedOutputKg: round3(finishedOutputKg),
      processLossKg: round3(processLossKg),
      rejectedOutputKg: round3(rejectedOutputKg),
      totalWastageKg: round3(totalWastageKg),
      yieldRecoveryPct,
      wastageRatePct,
      inputCost,
      wastageCost,
      isFinished,
      verifiedLotCount,
      totalLotCount
    });

    const prodKey = batch.recipeId || batch.recipeCode;
    const prod = productMap.get(prodKey) ?? {
      recipeId: batch.recipeId,
      recipeCode: batch.recipeCode,
      recipeName: batch.recipeName,
      recipeRevision: batch.recipeRevision,
      batchCount: 0,
      finishedCount: 0,
      releasedCount: 0,
      rejectedCount: 0,
      inProgressCount: 0,
      targetBatchKg: 0,
      weighedInputKg: 0,
      completedInputKg: 0,
      finishedOutputKg: 0,
      processLossKg: 0,
      rejectedOutputKg: 0,
      totalWastageKg: 0,
      overdoseVarianceKg: 0,
      yieldRecoveryPct: null,
      wastageRatePct: null,
      wastageCost: 0
    };

    prod.batchCount += 1;
    prod.targetBatchKg += batch.targetBatchSizeKg;
    prod.weighedInputKg += weighedInputKg;
    prod.overdoseVarianceKg += overdoseVarianceKg;

    if (isFinished) {
      prod.finishedCount += 1;
      prod.completedInputKg += inputRef;
      prod.finishedOutputKg += finishedOutputKg;
      prod.processLossKg += processLossKg;
      prod.rejectedOutputKg += rejectedOutputKg;
      prod.totalWastageKg += totalWastageKg;
      prod.wastageCost += wastageCost;
      if (batch.status === 'Released') prod.releasedCount += 1;
      if (batch.status === 'Rejected') prod.rejectedCount += 1;
    } else {
      prod.inProgressCount += 1;
    }

    productMap.set(prodKey, prod);
  }

  // Merge date-filtered inventory movements (Scrap / Waste, QA Adjustment, Receive)
  // Note: If recipeFilterId !== 'ALL', only include movements tied to materials used in that recipe
  const recipeMaterialIds =
    recipeFilterId !== 'ALL'
      ? new Set(
          db.recipes.find((r) => r.id === recipeFilterId)?.ingredients.map((i) => i.materialId) ?? []
        )
      : null;

  const scopedScrapMovements: StockMovement[] = [];
  const scopedQaAdjustments: StockMovement[] = [];

  for (const mov of filteredMovements) {
    if (recipeMaterialIds && !recipeMaterialIds.has(mov.materialId)) {
      continue;
    }
    if (mov.type === 'Scrap / Waste' && mov.deltaKg < 0) {
      scopedScrapMovements.push(mov);
      const entry = ensureMaterialEntry(mov.materialId, mov.materialName);
      entry.directScrapKg += Math.abs(mov.deltaKg);
    } else if (mov.type === 'QA Adjustment') {
      scopedQaAdjustments.push(mov);
      const entry = ensureMaterialEntry(mov.materialId, mov.materialName);
      entry.qaAdjustmentNetKg += mov.deltaKg;
    } else if (mov.type === 'Receive' && mov.deltaKg > 0) {
      const entry = ensureMaterialEntry(mov.materialId, mov.materialName);
      entry.receivedKg += mov.deltaKg;
    }
  }

  const finishedProducts: FinishedProductReportRow[] = Array.from(productMap.values())
    .map((p) => ({
      ...p,
      targetBatchKg: round3(p.targetBatchKg),
      weighedInputKg: round3(p.weighedInputKg),
      completedInputKg: round3(p.completedInputKg),
      finishedOutputKg: round3(p.finishedOutputKg),
      processLossKg: round3(p.processLossKg),
      rejectedOutputKg: round3(p.rejectedOutputKg),
      totalWastageKg: round3(p.totalWastageKg),
      overdoseVarianceKg: round3(p.overdoseVarianceKg),
      yieldRecoveryPct:
        p.completedInputKg > 0 ? (p.finishedOutputKg / p.completedInputKg) * 100 : null,
      wastageRatePct:
        p.completedInputKg > 0 ? (p.totalWastageKg / p.completedInputKg) * 100 : null
    }))
    .sort((a, b) => b.finishedOutputKg - a.finishedOutputKg || b.weighedInputKg - a.weighedInputKg);

  const rawMaterials: RawMaterialReportRow[] = Array.from(materialMap.values())
    .filter(
      (m) =>
        m.consumedKg > 0 ||
        m.allocatedTargetKg > 0 ||
        m.directScrapKg > 0 ||
        m.qaAdjustmentNetKg !== 0 ||
        m.receivedKg > 0
    )
    .map((m) => {
      const totalWastageKg = round3(m.processLossShareKg + m.directScrapKg);
      const totalThroughputKg = m.consumedKg + m.directScrapKg;
      const scrapCost = m.directScrapKg * m.avgUnitCostPerKg;
      return {
        materialId: m.materialId,
        sku: m.sku,
        materialName: m.materialName,
        category: m.category,
        avgUnitCostPerKg: m.avgUnitCostPerKg,
        allocatedTargetKg: round3(m.allocatedTargetKg),
        weighedTargetKg: round3(m.weighedTargetKg),
        consumedKg: round3(m.consumedKg),
        dosingVarianceKg: round3(m.dosingVarianceKg),
        processLossShareKg: round3(m.processLossShareKg),
        directScrapKg: round3(m.directScrapKg),
        qaAdjustmentNetKg: round3(m.qaAdjustmentNetKg),
        receivedKg: round3(m.receivedKg),
        totalWastageKg,
        wastagePct: totalThroughputKg > 0 ? (totalWastageKg / totalThroughputKg) * 100 : null,
        consumedCost: m.consumedCost,
        wastageCost: m.processLossCost + scrapCost,
        batchCount: m.batchIds.size
      };
    })
    .sort(
      (a, b) =>
        b.totalWastageKg - a.totalWastageKg || b.consumedKg - a.consumedKg
    );

  // Sort batch rows newest first
  batchRows.sort((a, b) => b.reportDate.localeCompare(a.reportDate));

  const totalTargetBatchKg = round3(batchRows.reduce((s, b) => s + b.targetBatchSizeKg, 0));
  const totalWeighedInputKg = round3(batchRows.reduce((s, b) => s + b.weighedInputKg, 0));
  const completedInputKg = round3(
    finishedProducts.reduce((s, p) => s + p.completedInputKg, 0)
  );
  const totalFinishedOutputKg = round3(
    batchRows.reduce((s, b) => s + b.finishedOutputKg, 0)
  );
  const totalProcessLossKg = round3(batchRows.reduce((s, b) => s + b.processLossKg, 0));
  const totalRejectedKg = round3(batchRows.reduce((s, b) => s + b.rejectedOutputKg, 0));
  const totalDirectScrapKg = round3(
    scopedScrapMovements.reduce((s, m) => s + Math.abs(m.deltaKg), 0)
  );
  const totalCombinedWastageKg = round3(
    totalProcessLossKg + totalRejectedKg + totalDirectScrapKg
  );
  const totalDosingVarianceKg = round3(
    batchRows.reduce((s, b) => s + b.overdoseVarianceKg, 0)
  );
  const totalRawConsumedKg = round3(
    rawMaterials.reduce((s, r) => s + r.consumedKg, 0)
  );
  const totalReceivedKg = round3(
    rawMaterials.reduce((s, r) => s + r.receivedKg, 0)
  );
  const totalConsumedCost = rawMaterials.reduce((s, r) => s + r.consumedCost, 0);
  const totalWastageCost = rawMaterials.reduce((s, r) => s + r.wastageCost, 0);

  const denominatorMass = completedInputKg + totalDirectScrapKg;

  return {
    summary: {
      totalBatches: batchRows.length,
      finishedBatches: batchRows.filter((b) => b.isFinished).length,
      releasedBatches: batchRows.filter((b) => b.status === 'Released').length,
      rejectedBatches: batchRows.filter((b) => b.status === 'Rejected').length,
      inProgressBatches: batchRows.filter((b) => !b.isFinished).length,
      totalTargetBatchKg,
      totalWeighedInputKg,
      completedInputKg,
      totalFinishedOutputKg,
      totalProcessLossKg,
      totalRejectedKg,
      totalDirectScrapKg,
      totalCombinedWastageKg,
      totalDosingVarianceKg,
      totalRawConsumedKg,
      totalReceivedKg,
      overallYieldPct:
        completedInputKg > 0 ? (totalFinishedOutputKg / completedInputKg) * 100 : null,
      overallWastagePct:
        denominatorMass > 0 ? (totalCombinedWastageKg / denominatorMass) * 100 : null,
      totalConsumedCost,
      totalWastageCost
    },
    batchRows,
    finishedProducts,
    rawMaterials,
    scrapMovements: scopedScrapMovements,
    qaAdjustments: scopedQaAdjustments,
    unit
  };
}

export function buildProductionReportCsv(
  report: ProductionReportResult,
  dateFrom: string,
  dateTo: string
): { headers: string[]; rows: (string | number)[][] } {
  const u = report.unit;
  const uVal = (kg: number) => Number(kgToDisplay(kg, u).toFixed(u === 'g' ? 1 : 3));
  const periodLabel = `${dateFrom || 'All Start'} to ${dateTo || 'All End'}`;

  const headers = [
    'Section',
    'Code / ID',
    'Name / Product',
    'Category / Status',
    'Date / Runs',
    `Target / Allocated (${u})`,
    `Weighed Input / Consumed (${u})`,
    `Finished Output (${u})`,
    `Process Loss (${u})`,
    `Rejected / Direct Scrap (${u})`,
    `Total Wastage (${u})`,
    `Dosing Variance (${u})`,
    'Yield / Waste %',
    'Estimated Waste Cost (USD)'
  ];

  const rows: (string | number)[][] = [];

  rows.push([
    'SUMMARY',
    'ALL',
    'Production Period Totals',
    `${report.summary.finishedBatches} Finished / ${report.summary.totalBatches} Total Batches`,
    periodLabel,
    uVal(report.summary.totalTargetBatchKg),
    uVal(report.summary.totalWeighedInputKg),
    uVal(report.summary.totalFinishedOutputKg),
    uVal(report.summary.totalProcessLossKg),
    uVal(report.summary.totalRejectedKg + report.summary.totalDirectScrapKg),
    uVal(report.summary.totalCombinedWastageKg),
    uVal(report.summary.totalDosingVarianceKg),
    report.summary.overallYieldPct !== null
      ? `${report.summary.overallYieldPct.toFixed(2)}% yield`
      : '—',
    report.summary.totalWastageCost.toFixed(2)
  ]);

  for (const fp of report.finishedProducts) {
    rows.push([
      'FINISHED PRODUCT',
      fp.recipeCode,
      `${fp.recipeName} (${fp.recipeRevision})`,
      `${fp.releasedCount} Released / ${fp.rejectedCount} Rejected / ${fp.inProgressCount} Active`,
      `${fp.batchCount} batches`,
      uVal(fp.targetBatchKg),
      uVal(fp.weighedInputKg),
      uVal(fp.finishedOutputKg),
      uVal(fp.processLossKg),
      uVal(fp.rejectedOutputKg),
      uVal(fp.totalWastageKg),
      uVal(fp.overdoseVarianceKg),
      fp.yieldRecoveryPct !== null ? `${fp.yieldRecoveryPct.toFixed(2)}%` : 'In Progress',
      fp.wastageCost.toFixed(2)
    ]);
  }

  for (const rm of report.rawMaterials) {
    rows.push([
      'RAW MATERIAL',
      rm.sku,
      rm.materialName,
      rm.category,
      `${rm.batchCount} batches`,
      uVal(rm.allocatedTargetKg),
      uVal(rm.consumedKg),
      0,
      uVal(rm.processLossShareKg),
      uVal(rm.directScrapKg),
      uVal(rm.totalWastageKg),
      uVal(rm.dosingVarianceKg),
      rm.wastagePct !== null ? `${rm.wastagePct.toFixed(2)}% waste` : '—',
      rm.wastageCost.toFixed(2)
    ]);
  }

  for (const b of report.batchRows) {
    rows.push([
      'BATCH RUN',
      b.batchNumber,
      `${b.recipeName} (${b.finishedLotCode})`,
      b.status,
      b.reportDate,
      uVal(b.targetBatchSizeKg),
      uVal(b.weighedInputKg),
      uVal(b.finishedOutputKg),
      uVal(b.processLossKg),
      uVal(b.rejectedOutputKg),
      uVal(b.totalWastageKg),
      uVal(b.overdoseVarianceKg),
      b.yieldRecoveryPct !== null ? `${b.yieldRecoveryPct.toFixed(2)}%` : 'In Progress',
      b.wastageCost.toFixed(2)
    ]);
  }

  return { headers, rows };
}
