import { useEffect, useMemo, useState } from 'react';
import { Download, FileDown, Printer, Search, Upload } from 'lucide-react';
import { api } from '../api/client';
import type {
  Allergen,
  AuditCategory,
  AuditTrailEntry,
  BatchRun,
  ManufacturingDatabase,
  WorkstationUser
} from '../types';
import {
  computeRecipeMetrics,
  downloadCsv,
  formatKg,
  formatWeight,
  formatWeightNumber,
  kgToDisplay
} from '../utils/calculations';
import {
  type CsvDateFormat,
  parseJobOrdersCsv,
  parseLotsCsv,
  parseMaterialsCsv
} from '../utils/csvImport';
import { exportBmrPdf, exportCoaPdf } from '../utils/pdfExport';
import { hasPermission } from '../utils/permissions';
import { StatusLabel } from './StatusLabel';

interface ComplianceViewProps {
  db: ManufacturingDatabase;
  activeUser: WorkstationUser;
  initialBatchId?: string | null;
  onRefresh: () => Promise<void>;
}

const ALLERGENS: Allergen[] = [
  'Wheat',
  'Milk',
  'Eggs',
  'Soy',
  'Tree Nuts',
  'Peanuts',
  'Sesame',
  'Fish',
  'Shellfish'
];

export function ComplianceView({ db, activeUser, initialBatchId, onRefresh }: ComplianceViewProps) {
  const weightUnit = db.systemSettings?.weightUnit ?? 'kg';
  const canExportCompliance = hasPermission(activeUser, 'action:complianceExport');
  const canErpImport = hasPermission(activeUser, 'action:erpImport');
  const [subTab, setSubTab] = useState<'bmr' | 'traceability' | 'allergens' | 'audit' | 'exchange'>('bmr');
  const [selectedBatchId, setSelectedBatchId] = useState<string>(
    initialBatchId ?? db.batches[0]?.id ?? ''
  );
  const [traceLotCode, setTraceLotCode] = useState<string>(db.lots[0]?.lotCode ?? '');
  const [traceSearch, setTraceSearch] = useState('');
  const [auditFilter, setAuditFilter] = useState<'All' | AuditCategory>('All');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditOperator, setAuditOperator] = useState('All');
  const [auditDate, setAuditDate] = useState('');
  const [importKind, setImportKind] = useState<'materials' | 'lots' | 'jobOrders'>('jobOrders');
  const [importFormat, setImportFormat] = useState<'json' | 'csv'>('csv');
  const [csvDateFormat, setCsvDateFormat] = useState<CsvDateFormat>('DMY');
  const [importPayload, setImportPayload] = useState(
    'Recipe Code,Order Ref,Target Qty (kg),Batch Size Limit (kg),Production Line\nFRM-BAR-014,ERP-SAP-77190 (Whole Foods West),500,250,Station 01 - Micro & Bench Scales'
  );
  const [importFileName, setImportFileName] = useState('');
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [xmlExportError, setXmlExportError] = useState<string | null>(null);
  const [pdfExportError, setPdfExportError] = useState<string | null>(null);
  const [bmrDocMode, setBmrDocMode] = useState<'bmr' | 'coa'>('bmr');

  // Paginated Audit Trail & Batches state
  const [extraAuditEntries, setExtraAuditEntries] = useState<AuditTrailEntry[]>([]);
  const [auditHasMore, setAuditHasMore] = useState<boolean>(
    db.pagination?.auditTrail?.hasMore ?? false
  );
  const [auditCursor, setAuditCursor] = useState<string | null>(
    db.pagination?.auditTrail?.nextCursor ?? null
  );
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const [extraBatches, setExtraBatches] = useState<BatchRun[]>([]);
  const [batchesHasMore, setBatchesHasMore] = useState<boolean>(
    db.pagination?.batches?.hasMore ?? false
  );
  const [batchesCursor, setBatchesCursor] = useState<string | null>(
    db.pagination?.batches?.nextCursor ?? null
  );
  const [loadingBatches, setLoadingBatches] = useState(false);

  const handleDownloadXml = async () => {
    setXmlExportError(null);
    try {
      await api.downloadXmlExport();
    } catch (err) {
      setXmlExportError(err instanceof Error ? err.message : 'XML export failed.');
    }
  };

  useEffect(() => {
    if (initialBatchId) {
      setSelectedBatchId(initialBatchId);
      setSubTab('bmr');
    }
  }, [initialBatchId]);

  useEffect(() => {
    setAuditHasMore(db.pagination?.auditTrail?.hasMore ?? false);
    setAuditCursor(db.pagination?.auditTrail?.nextCursor ?? null);
  }, [db.pagination?.auditTrail?.hasMore, db.pagination?.auditTrail?.nextCursor]);

  useEffect(() => {
    setBatchesHasMore(db.pagination?.batches?.hasMore ?? false);
    setBatchesCursor(db.pagination?.batches?.nextCursor ?? null);
  }, [db.pagination?.batches?.hasMore, db.pagination?.batches?.nextCursor]);

  const allBatches = useMemo(() => {
    const map = new Map<string, BatchRun>();
    for (const b of db.batches) map.set(b.id, b);
    for (const b of extraBatches) {
      if (!map.has(b.id)) map.set(b.id, b);
    }
    return Array.from(map.values());
  }, [db.batches, extraBatches]);

  const selectedBatch = allBatches.find((b) => b.id === selectedBatchId) ?? allBatches[0];
  const selectedRecipe = db.recipes.find((r) => r.id === selectedBatch?.recipeId);

  const selectedLot = db.lots.find((l) => l.lotCode === traceLotCode) ?? db.lots[0];
  const selectedLotMaterial = db.materials.find((m) => m.id === selectedLot?.materialId);

  const forwardTraceMatches = useMemo(() => {
    if (!selectedLot) return [];
    const results: {
      batchNumber: string;
      finishedLotCode: string;
      recipeName: string;
      plannedDate: string;
      status: string;
      qtyKg: number;
      verified: boolean;
      expiryDate?: string;
      preWeighed?: boolean;
      operatorNotes?: string;
    }[] = [];

    for (const batch of db.batches) {
      for (const alloc of batch.allocations) {
        for (const lotEntry of alloc.lotsUsed) {
          if (lotEntry.lotId === selectedLot.id || lotEntry.lotCode === selectedLot.lotCode) {
            results.push({
              batchNumber: batch.batchNumber,
              finishedLotCode: batch.finishedLotCode,
              recipeName: batch.recipeName,
              plannedDate: batch.plannedDate,
              status: batch.status,
              qtyKg: lotEntry.actualWeighedKg ?? lotEntry.allocatedKg,
              verified: lotEntry.verified,
              expiryDate: batch.expiryDate,
              preWeighed: lotEntry.preWeighed,
              operatorNotes: lotEntry.operatorNotes
            });
          }
        }
      }
    }
    return results;
  }, [db.batches, selectedLot]);

  const allAuditEntries = useMemo(() => {
    const map = new Map<string, AuditTrailEntry>();
    for (const entry of db.auditTrail ?? []) map.set(entry.id, entry);
    for (const entry of extraAuditEntries) {
      if (!map.has(entry.id)) map.set(entry.id, entry);
    }
    return Array.from(map.values()).sort((a, b) =>
      (b.timestamp || '').localeCompare(a.timestamp || '')
    );
  }, [db.auditTrail, extraAuditEntries]);

  const handleAuditQueryFilter = async (
    nextCategory: 'All' | AuditCategory,
    nextOperator: string
  ) => {
    setAuditFilter(nextCategory);
    setAuditOperator(nextOperator);
    setLoadingAudit(true);
    setAuditError(null);
    try {
      const page = await api.getAuditTrailPage({
        category: nextCategory === 'All' ? undefined : nextCategory,
        operator: nextOperator === 'All' ? undefined : nextOperator,
        limit: 25
      });
      setExtraAuditEntries(page.items);
      setAuditHasMore(page.hasMore);
      setAuditCursor(page.nextCursor);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Failed to load audit entries.');
    } finally {
      setLoadingAudit(false);
    }
  };

  const handleLoadMoreAudit = async () => {
    if (!auditCursor || loadingAudit) return;
    setLoadingAudit(true);
    setAuditError(null);
    try {
      const page = await api.getAuditTrailPage({
        category: auditFilter === 'All' ? undefined : auditFilter,
        operator: auditOperator === 'All' ? undefined : auditOperator,
        limit: 25,
        cursor: auditCursor
      });
      setExtraAuditEntries((prev) => [...prev, ...page.items]);
      setAuditHasMore(page.hasMore);
      setAuditCursor(page.nextCursor);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Failed to load older audit entries.');
    } finally {
      setLoadingAudit(false);
    }
  };

  const handleLoadOlderBatches = async () => {
    if (!batchesCursor || loadingBatches) return;
    setLoadingBatches(true);
    try {
      const page = await api.getBatchesPage({ limit: 25, cursor: batchesCursor });
      setExtraBatches((prev) => [...prev, ...page.items]);
      setBatchesHasMore(page.hasMore);
      setBatchesCursor(page.nextCursor);
    } catch {
      // ignore transient error
    } finally {
      setLoadingBatches(false);
    }
  };

  const auditOperators = useMemo(() => {
    const set = new Set<string>();
    for (const entry of allAuditEntries) {
      if (entry.operator) set.add(entry.operator);
    }
    return Array.from(set).sort();
  }, [allAuditEntries]);

  const filteredAuditEntries = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return allAuditEntries.filter((entry) => {
      if (auditFilter !== 'All' && entry.category !== auditFilter) return false;
      if (auditOperator !== 'All' && entry.operator !== auditOperator) return false;
      if (auditDate && !entry.timestamp.startsWith(auditDate)) return false;
      if (!q) return true;
      return (
        entry.entityRef.toLowerCase().includes(q) ||
        entry.action.toLowerCase().includes(q) ||
        entry.details.toLowerCase().includes(q) ||
        entry.operator.toLowerCase().includes(q) ||
        (entry.secondSigner?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [allAuditEntries, auditFilter, auditOperator, auditDate, auditSearch]);

  const filteredTraceLots = useMemo(() => {
    const q = traceSearch.trim().toLowerCase();
    if (!q) return db.lots;
    return db.lots.filter((l) => {
      const mat = db.materials.find((m) => m.id === l.materialId);
      return (
        l.lotCode.toLowerCase().includes(q) ||
        l.coaNumber.toLowerCase().includes(q) ||
        (mat?.name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [db.lots, db.materials, traceSearch]);

  const exportBmrCsv = () => {
    if (!selectedBatch) return;
    const dec = weightUnit === 'g' ? 1 : 3;
    const rows: (string | number)[][] = [];
    for (const alloc of selectedBatch.allocations) {
      for (const l of alloc.lotsUsed) {
        rows.push([
          selectedBatch.batchNumber,
          selectedBatch.finishedLotCode,
          selectedBatch.recipeCode,
          selectedBatch.recipeRevision,
          alloc.sku,
          alloc.materialName,
          l.lotCode,
          l.coaNumber,
          kgToDisplay(l.allocatedKg, weightUnit).toFixed(dec),
          kgToDisplay(l.actualWeighedKg ?? 0, weightUnit).toFixed(dec),
          l.verified ? 'Verified' : 'Unverified'
        ]);
      }
    }
    downloadCsv(
      `BMR-${selectedBatch.batchNumber}.csv`,
      [
        'Batch #',
        'FG Lot',
        'Formula Code',
        'Revision',
        'Material Code',
        'Ingredient',
        'Raw Lot',
        'COA Number',
        `Target ${weightUnit}`,
        `Actual ${weightUnit}`,
        'Status'
      ],
      rows
    );
  };

  const selectedCoaNutrition = useMemo(() => {
    if (!selectedRecipe || !selectedBatch) return null;
    return computeRecipeMetrics(
      selectedRecipe,
      db.materials,
      db.lots,
      selectedBatch.targetBatchSizeKg
    ).nutrition;
  }, [selectedRecipe, selectedBatch, db.materials, db.lots]);

  const handleExportPdf = (kind: 'bmr' | 'coa') => {
    if (!selectedBatch) return;
    setPdfExportError(null);
    try {
      const options = {
        batch: selectedBatch,
        recipe: selectedRecipe,
        materials: db.materials,
        lots: db.lots,
        weightUnit,
        exportedBy: activeUser.name,
        maskProprietaryFormula: Boolean(
          selectedRecipe?.confidential && activeUser.role === 'Weighing Operator'
        )
      };
      if (kind === 'bmr') {
        exportBmrPdf(options);
      } else {
        exportCoaPdf(options);
      }
    } catch (err) {
      setPdfExportError(
        err instanceof Error ? err.message : `Failed to generate ${kind.toUpperCase()} PDF.`
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Touch Sub-navigation bar */}
      <div className="no-print flex flex-col xl:flex-row xl:items-center justify-between gap-4 border border-slate-300 bg-white p-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded self-start">
          {(
            [
              ['bmr', 'Batch Record (BMR) & COA'],
              ['traceability', 'Mock Recall & Traceability'],
              ['allergens', 'Allergen Matrix'],
              ['audit', 'Regulated Audit Report'],
              ['exchange', 'ERP / MES Import & Export']
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSubTab(key)}
              className={`touch-key px-3.5 py-2 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                subTab === key
                  ? 'bg-[#0047B3] text-white'
                  : 'text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {subTab === 'bmr' && selectedBatch && (
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={selectedBatch.id}
              onChange={(e) => setSelectedBatchId(e.target.value)}
              className="touch-key px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
            >
              {allBatches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.batchNumber} · {b.finishedLotCode} ({b.status})
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded">
              <button
                type="button"
                onClick={() => setBmrDocMode('bmr')}
                className={`touch-key px-2.5 py-1.5 text-xs font-semibold rounded whitespace-nowrap transition-colors ${
                  bmrDocMode === 'bmr'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                BMR View
              </button>
              <button
                type="button"
                onClick={() => setBmrDocMode('coa')}
                className={`touch-key px-2.5 py-1.5 text-xs font-semibold rounded whitespace-nowrap transition-colors ${
                  bmrDocMode === 'coa'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                CoA View
              </button>
            </div>
            {batchesHasMore && (
              <button
                type="button"
                disabled={loadingBatches}
                onClick={() => void handleLoadOlderBatches()}
                className="touch-key px-3 py-2 text-xs font-semibold text-[#0047B3] bg-white border border-slate-300 hover:border-[#0047B3] rounded whitespace-nowrap disabled:opacity-50"
              >
                {loadingBatches ? 'Loading...' : 'Load Older Batches'}
              </button>
            )}
            {canExportCompliance && (
              <>
                <button
                  type="button"
                  onClick={exportBmrCsv}
                  className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-300 hover:bg-slate-200 rounded whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportPdf('bmr')}
                  className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003380] rounded whitespace-nowrap shrink-0"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>Download BMR (PDF)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportPdf('coa')}
                  className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/35 hover:bg-blue-100 rounded whitespace-nowrap shrink-0"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>Download CoA (PDF)</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
          </div>
        )}
      </div>

      {subTab === 'bmr' && pdfExportError && (
        <div className="no-print p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded max-w-5xl mx-auto">
          {pdfExportError}
        </div>
      )}

      {/* Sub-view 1: Printable Paper BMR Sheet */}
      {subTab === 'bmr' && selectedBatch && bmrDocMode === 'bmr' && (
        <article className="print-only-full border border-slate-300 bg-white text-slate-900 p-8 max-w-5xl mx-auto space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-6 border-b border-slate-300">
            <div>
              <div className="text-xs font-mono text-slate-500">
                GMP COMPLIANCE RECORD · 21 CFR PART 117 / FSMA TRACEABILITY
              </div>
              <h1 className="mt-1 text-2xl font-display font-bold text-slate-900">
                Batch Manufacturing Record &amp; Certificate of Analysis
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                {selectedBatch.recipeName} ({selectedBatch.recipeCode} · {selectedBatch.recipeRevision})
              </p>
            </div>
            <div className="text-left sm:text-right text-xs font-mono space-y-1">
              <div>
                <span className="text-slate-500">Batch ID: </span>
                <span className="font-semibold text-slate-900">{selectedBatch.batchNumber}</span>
              </div>
              <div>
                <span className="text-slate-500">Finished Lot: </span>
                <span className="font-semibold text-slate-900">{selectedBatch.finishedLotCode}</span>
              </div>
              <div className="pt-1 font-semibold text-slate-800">{selectedBatch.status}</div>
            </div>
          </div>

          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs pb-6 border-b border-slate-200">
            <div>
              <dt className="text-slate-500">Production Date</dt>
              <dd className="font-mono font-medium text-slate-900 mt-1">{selectedBatch.plannedDate}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Best By / Expiry Date</dt>
              <dd className="font-mono font-medium text-slate-900 mt-1">
                {selectedBatch.expiryDate ?? 'Computed on completion'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Weighing Station &amp; Lead</dt>
              <dd className="font-medium text-slate-900 mt-1">
                {selectedBatch.productionLine} · {selectedBatch.leadOperator}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Mass Balance (Target / Actual)</dt>
              <dd className="font-mono font-medium text-slate-900 mt-1">
                {formatKg(selectedBatch.targetBatchSizeKg, 2, weightUnit)} /{' '}
                {selectedBatch.actualYieldKg !== undefined
                  ? formatKg(selectedBatch.actualYieldKg, 2, weightUnit)
                  : 'In Progress'}
              </dd>
            </div>
          </dl>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs pb-6 border-b border-slate-200">
            <div>
              <div className="text-slate-500">Allergens Declared on Label</div>
              <div className="mt-1 font-semibold text-slate-900">
                {selectedBatch.allergensDeclared.length > 0
                  ? selectedBatch.allergensDeclared.join(', ')
                  : 'None (Top-9 Allergen Free)'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Pre-Op Sanitation Inspection</div>
              <div className="mt-1 font-medium text-emerald-700">
                {selectedBatch.preOpSanitationPassed ? 'PASS — Station Cleared' : 'Pending'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Allergen Changeover Swab</div>
              <div className="mt-1 font-medium text-emerald-700">
                {selectedBatch.allergenCleanVerified ? 'PASS — ATP/Protein Negative' : 'Pending'}
              </div>
            </div>
          </div>

          {selectedBatch.allocations.some((a) =>
            a.lotsUsed.some((l) => l.simulatedPlc)
          ) ||
            db.plcBatchLinks?.some(
              (l) => l.batchId === selectedBatch.id && l.hasSimulatedWeight
            ) ? (
            <div className="p-3 border border-amber-400 bg-amber-50 text-xs text-amber-950 rounded font-medium">
              <strong>SIMULATED PLC WEIGHTS PRESENT:</strong> One or more weights in this batch
              were recorded in Simulate PLC mode. QA release of this batch is blocked.
            </div>
          ) : null}

          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              1. Raw Material Lot Traceability &amp; Weigh-Out Log
            </h2>
            <table className="w-full text-left border-collapse border border-slate-200 text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2 px-3">Material Code</th>
                  <th className="py-2 px-3">Ingredient</th>
                  <th className="py-2 px-3">Raw Lot Code</th>
                  <th className="py-2 px-3">COA #</th>
                  <th className="py-2 px-3 text-right">Target ({weightUnit})</th>
                  <th className="py-2 px-3 text-right">Actual ({weightUnit})</th>
                  <th className="py-2 px-3 text-right">Verified</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {selectedBatch.allocations.map((alloc) =>
                  alloc.lotsUsed.map((lotEntry) => (
                    <tr key={`${alloc.materialId}-${lotEntry.lotId}`}>
                      <td className="py-2 px-3 font-mono text-slate-600">{alloc.sku}</td>
                      <td className="py-2 px-3">
                        <div className="font-medium text-slate-900">{alloc.materialName}</div>
                        {lotEntry.operatorNotes && (
                          <div className="text-[11px] text-[#0047B3] mt-0.5">
                            Comment: {lotEntry.operatorNotes}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-900">
                        <div>{lotEntry.lotCode}</div>
                        {lotEntry.preWeighed && (
                          <div className="text-[10px] font-semibold text-emerald-700">
                            PRE-WEIGHED BAG
                          </div>
                        )}
                        {lotEntry.entryMethod === 'PLC' && (
                          <div className="text-[10px] font-semibold text-[#0047B3]">
                            PLC
                          </div>
                        )}
                        {lotEntry.simulatedPlc && (
                          <div className="inline-block mt-0.5 text-[10px] font-bold text-amber-900 bg-amber-100 border border-amber-300 px-1.5 py-0.5 rounded">
                            SIMULATED
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-600">{lotEntry.coaNumber}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {formatWeightNumber(lotEntry.allocatedKg, weightUnit, 3)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {lotEntry.actualWeighedKg !== undefined
                          ? formatWeightNumber(lotEntry.actualWeighedKg, weightUnit, 3)
                          : '—'}
                      </td>
                      <td className="py-2 px-3 text-right">
                        {lotEntry.verified ? 'Yes' : 'Pending'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              2. Scale Verification &amp; Weighing Checkpoints
            </h2>
            {selectedRecipe && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs p-3 bg-slate-50 border border-slate-200">
                <div>
                  <span className="text-slate-500">Tolerance Spec: </span>
                  <span className="font-mono text-slate-900">{selectedRecipe.targetSpecs.weighingTolerance}</span>
                </div>
                <div>
                  <span className="text-slate-500">Scale Class: </span>
                  <span className="font-mono text-slate-900">
                    {selectedRecipe.targetSpecs.requiredScaleClass}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Sequence: </span>
                  <span className="font-mono text-slate-900">{selectedRecipe.targetSpecs.dosingSequence}</span>
                </div>
                <div>
                  <span className="text-slate-500">Container: </span>
                  <span className="font-mono text-slate-900">
                    {selectedRecipe.targetSpecs.containerTarget}
                  </span>
                </div>
              </div>
            )}
            <table className="w-full text-left border-collapse border border-slate-200 text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2 px-3">Verification Checkpoint</th>
                  <th className="py-2 px-3">Acceptance Limit</th>
                  <th className="py-2 px-3">Actual Reading</th>
                  <th className="py-2 px-3">Result</th>
                  <th className="py-2 px-3">Checked By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {selectedBatch.ccpLogs.length > 0 ? (
                  selectedBatch.ccpLogs.map((log) => (
                    <tr key={log.ccpId}>
                      <td className="py-2 px-3 font-medium text-slate-900">{log.stepName}</td>
                      <td className="py-2 px-3 font-mono text-slate-600">{log.criticalLimit}</td>
                      <td className="py-2 px-3 font-mono text-slate-900">{log.actualReading}</td>
                      <td className="py-2 px-3 font-medium">
                        {log.passed ? (
                          <span className="text-emerald-700">PASS</span>
                        ) : (
                          <span className="text-red-700">FAIL</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-600">
                        {log.checkedBy} · {log.checkedAt.slice(0, 16).replace('T', ' ')}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="py-4 px-3 text-center text-slate-500">
                      No scale verification checks logged yet for this batch.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              3. Step-by-Step Production &amp; Batching Execution Record
              {selectedBatch.jobNumber ? ` (${selectedBatch.jobNumber})` : ''}
            </h2>
            <table className="w-full text-left border-collapse border border-slate-200 text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2 px-3">Step</th>
                  <th className="py-2 px-3">Phase &amp; Operation</th>
                  <th className="py-2 px-3">Target Spec</th>
                  <th className="py-2 px-3">Recorded Observation</th>
                  <th className="py-2 px-3">Operator &amp; Time</th>
                  <th className="py-2 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(selectedBatch.stepRecords ?? []).map((sr) => (
                  <tr key={sr.id}>
                    <td className="py-2 px-3 font-mono text-slate-700">{sr.stepNumber}</td>
                    <td className="py-2 px-3">
                      <div className="font-medium text-slate-900">{sr.title}</div>
                      <div className="text-slate-500">{sr.phase}</div>
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-600">{sr.targetSpec}</td>
                    <td className="py-2 px-3 font-mono text-slate-900">
                      {sr.actualObservation || '—'}
                    </td>
                    <td className="py-2 px-3 text-slate-600">
                      {sr.operator || '—'}
                      {sr.recordedAt ? ` · ${sr.recordedAt.slice(0, 16).replace('T', ' ')}` : ''}
                    </td>
                    <td className="py-2 px-3 font-medium">{sr.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pt-6 border-t border-slate-300 grid grid-cols-1 sm:grid-cols-3 gap-6 text-xs">
            <div>
              <div className="text-slate-500">QA Release Officer</div>
              <div className="mt-1 font-semibold text-slate-900">
                {selectedBatch.qaReleaseBy ?? 'Pending QA Review'}
              </div>
              <div className="text-slate-500 font-mono mt-0.5">
                {selectedBatch.qaReleaseAt
                  ? selectedBatch.qaReleaseAt.slice(0, 19).replace('T', ' ')
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Regulated Second Signature</div>
              <div className="mt-1 font-semibold text-slate-900">
                {selectedBatch.secondSignature
                  ? `${selectedBatch.secondSignature.signedBy} (${selectedBatch.secondSignature.role})`
                  : 'Not required / Pending'}
              </div>
              <div className="text-slate-500 font-mono mt-0.5">
                {selectedBatch.secondSignature
                  ? `${selectedBatch.secondSignature.reason} · ${selectedBatch.secondSignature.signedAt.slice(0, 19).replace('T', ' ')}`
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">QA Disposition Notes</div>
              <div className="mt-1 text-slate-800">
                {selectedBatch.qaReleaseNotes ?? 'Awaiting final batch release sign-off.'}
              </div>
            </div>
          </div>
        </article>
      )}

      {/* Sub-view 1B: Certificate of Analysis (CoA) Preview */}
      {subTab === 'bmr' && selectedBatch && bmrDocMode === 'coa' && (
        <article className="print-only-full border border-slate-300 bg-white text-slate-900 p-8 max-w-5xl mx-auto space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-6 border-b border-slate-300">
            <div>
              <div className="text-xs font-mono text-slate-500">
                BATCHLEDGER QUALITY ASSURANCE · CERTIFICATE OF ANALYSIS
              </div>
              <h1 className="mt-1 text-2xl font-display font-bold text-slate-900">
                Certificate of Analysis (CoA)
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                {selectedBatch.recipeName} ({selectedBatch.recipeCode} · {selectedBatch.recipeRevision})
              </p>
            </div>
            <div className="text-left sm:text-right text-xs font-mono space-y-1">
              <div>
                <span className="text-slate-500">Finished Lot: </span>
                <span className="font-semibold text-slate-900">{selectedBatch.finishedLotCode}</span>
              </div>
              <div>
                <span className="text-slate-500">Batch Ref: </span>
                <span className="font-semibold text-slate-900">{selectedBatch.batchNumber}</span>
              </div>
              <div className="pt-1 font-semibold text-slate-800">{selectedBatch.status}</div>
            </div>
          </div>

          {selectedBatch.status !== 'Released' && (
            <div className="p-3 border border-amber-300 bg-amber-50 text-xs text-amber-900 rounded">
              Preliminary Certificate: Batch disposition is currently{' '}
              <span className="font-semibold">{selectedBatch.status}</span>. Formal QA release sign-off is required prior to shipment.
            </div>
          )}

          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs pb-6 border-b border-slate-200">
            <div>
              <dt className="text-slate-500">Manufacture Date</dt>
              <dd className="font-mono font-medium text-slate-900 mt-1">
                {selectedBatch.completedAt ? selectedBatch.completedAt.slice(0, 10) : selectedBatch.plannedDate}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Best By / Expiry Date</dt>
              <dd className="font-mono font-medium text-slate-900 mt-1">
                {selectedBatch.expiryDate ?? 'Pending completion'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Shelf Life &amp; Storage</dt>
              <dd className="font-medium text-slate-900 mt-1">
                {selectedRecipe
                  ? `${selectedRecipe.shelfLifeDays} days · ${selectedRecipe.storageInstructions}`
                  : 'Per Master Specification'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Allergens Declared</dt>
              <dd className="font-semibold text-slate-900 mt-1">
                {selectedBatch.allergensDeclared.length > 0
                  ? selectedBatch.allergensDeclared.join(', ')
                  : 'None (Top-9 Allergen Free)'}
              </dd>
            </div>
          </dl>

          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              1. Release Specifications &amp; Critical Control Point (CCP) Results
            </h2>
            <table className="w-full text-left border-collapse border border-slate-200 text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2 px-3">Parameter / Test</th>
                  <th className="py-2 px-3">Specification / Limit</th>
                  <th className="py-2 px-3">Observed Result</th>
                  <th className="py-2 px-3">Disposition</th>
                  <th className="py-2 px-3">Verified By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                <tr>
                  <td className="py-2 px-3 font-medium text-slate-900">Batch Mass Balance &amp; Yield</td>
                  <td className="py-2 px-3 font-mono text-slate-600">
                    Target {formatKg(selectedBatch.targetBatchSizeKg, 2, weightUnit)}
                    {selectedRecipe ? ` (${selectedRecipe.expectedYieldPct}%)` : ''}
                  </td>
                  <td className="py-2 px-3 font-mono text-slate-900">
                    {selectedBatch.actualYieldKg !== undefined
                      ? formatKg(selectedBatch.actualYieldKg, 2, weightUnit)
                      : 'In Progress'}
                  </td>
                  <td className="py-2 px-3 font-medium text-emerald-700">
                    {selectedBatch.actualYieldKg !== undefined ? 'PASS' : 'PENDING'}
                  </td>
                  <td className="py-2 px-3 text-slate-600">{selectedBatch.leadOperator}</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-slate-900">Pre-Op Sanitation Clearance</td>
                  <td className="py-2 px-3 font-mono text-slate-600">Station cleaned &amp; inspected</td>
                  <td className="py-2 px-3 font-mono text-slate-900">
                    {selectedBatch.preOpSanitationPassed ? 'Station Cleared' : 'Pending'}
                  </td>
                  <td className="py-2 px-3 font-medium text-emerald-700">
                    {selectedBatch.preOpSanitationPassed ? 'PASS' : 'PENDING'}
                  </td>
                  <td className="py-2 px-3 text-slate-600">{selectedBatch.leadOperator}</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-medium text-slate-900">Allergen Changeover Swab</td>
                  <td className="py-2 px-3 font-mono text-slate-600">ATP / Protein Negative</td>
                  <td className="py-2 px-3 font-mono text-slate-900">
                    {selectedBatch.allergenCleanVerified ? 'Negative / Verified' : 'Pending'}
                  </td>
                  <td className="py-2 px-3 font-medium text-emerald-700">
                    {selectedBatch.allergenCleanVerified ? 'PASS' : 'PENDING'}
                  </td>
                  <td className="py-2 px-3 text-slate-600">{selectedBatch.leadOperator}</td>
                </tr>
                {selectedBatch.ccpLogs.map((log) => (
                  <tr key={log.ccpId}>
                    <td className="py-2 px-3 font-medium text-slate-900">CCP: {log.stepName}</td>
                    <td className="py-2 px-3 font-mono text-slate-600">{log.criticalLimit}</td>
                    <td className="py-2 px-3 font-mono text-slate-900">{log.actualReading}</td>
                    <td className="py-2 px-3 font-medium">
                      {log.passed ? (
                        <span className="text-emerald-700">PASS</span>
                      ) : (
                        <span className="text-red-700">FAIL</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-slate-600">
                      {log.checkedBy} · {log.checkedAt.slice(0, 16).replace('T', ' ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selectedCoaNutrition && (
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">
                2. Calculated Nutritional Composition (per 100g Theoretical)
              </h2>
              <table className="w-full text-center border-collapse border border-slate-200 text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2 px-3">Energy (kcal)</th>
                    <th className="py-2 px-3">Protein (g)</th>
                    <th className="py-2 px-3">Total Fat (g)</th>
                    <th className="py-2 px-3">Carbohydrate (g)</th>
                    <th className="py-2 px-3">Total Sugars (g)</th>
                    <th className="py-2 px-3">Sodium (mg)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="font-mono tabular-nums text-slate-900">
                    <td className="py-2 px-3">{selectedCoaNutrition.calories.toFixed(1)}</td>
                    <td className="py-2 px-3">{selectedCoaNutrition.proteinG.toFixed(2)}</td>
                    <td className="py-2 px-3">{selectedCoaNutrition.fatG.toFixed(2)}</td>
                    <td className="py-2 px-3">{selectedCoaNutrition.carbsG.toFixed(2)}</td>
                    <td className="py-2 px-3">{selectedCoaNutrition.sugarG.toFixed(2)}</td>
                    <td className="py-2 px-3">{selectedCoaNutrition.sodiumMg.toFixed(1)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          <div className="pt-6 border-t border-slate-300 grid grid-cols-1 sm:grid-cols-3 gap-6 text-xs">
            <div>
              <div className="text-slate-500">QA Release Officer</div>
              <div className="mt-1 font-semibold text-slate-900">
                {selectedBatch.qaReleaseBy ?? 'Pending QA Review'}
              </div>
              <div className="text-slate-500 font-mono mt-0.5">
                {selectedBatch.qaReleaseAt
                  ? selectedBatch.qaReleaseAt.slice(0, 19).replace('T', ' ')
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Regulated Second Signature</div>
              <div className="mt-1 font-semibold text-slate-900">
                {selectedBatch.secondSignature
                  ? `${selectedBatch.secondSignature.signedBy} (${selectedBatch.secondSignature.role})`
                  : 'Not required / Pending'}
              </div>
              <div className="text-slate-500 font-mono mt-0.5">
                {selectedBatch.secondSignature
                  ? `${selectedBatch.secondSignature.reason} · ${selectedBatch.secondSignature.signedAt.slice(0, 19).replace('T', ' ')}`
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">QA Disposition Notes</div>
              <div className="mt-1 text-slate-800">
                {selectedBatch.qaReleaseNotes ?? 'Awaiting final batch release sign-off.'}
              </div>
            </div>
          </div>
        </article>
      )}

      {/* Sub-view 2: Recall Traceability */}
      {subTab === 'traceability' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <aside className="lg:col-span-5 border border-slate-300 bg-white">
            <div className="p-4 border-b border-slate-200 bg-slate-100">
              <h2 className="text-sm font-display font-semibold text-slate-900">
                Forward Recall Trace (Raw Lot Lookup)
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Select any raw material lot to trace all affected production batches
              </p>
              <div className="mt-3 relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  value={traceSearch}
                  onChange={(e) => setTraceSearch(e.target.value)}
                  placeholder="Filter by lot code, COA, or ingredient..."
                  className="touch-key w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                />
              </div>
            </div>
            <ul className="divide-y divide-slate-200 max-h-[520px] overflow-y-auto">
              {filteredTraceLots.map((lot) => {
                const mat = db.materials.find((m) => m.id === lot.materialId);
                const active = selectedLot?.id === lot.id;
                return (
                  <li key={lot.id}>
                    <button
                      type="button"
                      onClick={() => setTraceLotCode(lot.lotCode)}
                      className={`touch-key w-full text-left p-3.5 text-xs transition-colors ${
                        active ? 'bg-blue-50 ring-1 ring-inset ring-[#0047B3]' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-[#0047B3]">{lot.lotCode}</span>
                        <StatusLabel status={lot.qaStatus} />
                      </div>
                      <div className="mt-1 text-slate-900 font-medium">{mat?.name}</div>
                      <div className="mt-0.5 text-slate-600 font-mono">
                        {lot.coaNumber} · {lot.storageZone}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          <section className="lg:col-span-7 border border-slate-300 bg-white divide-y divide-slate-200">
            {selectedLot ? (
              <>
                <div className="p-5 flex items-start justify-between gap-4 bg-slate-100">
                  <div>
                    <div className="font-mono text-xs font-semibold text-[#0047B3]">
                      SOURCE LOT · {selectedLot.coaNumber}
                    </div>
                    <h3 className="mt-1 text-lg font-display font-semibold text-slate-900">
                      {selectedLot.lotCode} — {selectedLotMaterial?.name}
                    </h3>
                    <p className="mt-1 text-xs text-slate-600">
                      Zone: {selectedLot.storageZone} · Received {selectedLot.receivedDate} ·
                      Expires {selectedLot.expiryDate}
                    </p>
                  </div>
                  {canExportCompliance && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          `Recall-Trace-${selectedLot.lotCode}.csv`,
                          [
                            'Source Lot',
                            'COA Number',
                            'Batch #',
                            'Finished Lot',
                            'Product',
                            'Date',
                            `Consumed ${weightUnit}`,
                            'Batch Status'
                          ],
                          forwardTraceMatches.map((m) => [
                            selectedLot.lotCode,
                            selectedLot.coaNumber,
                            m.batchNumber,
                            m.finishedLotCode,
                            m.recipeName,
                            m.plannedDate,
                            kgToDisplay(m.qtyKg, weightUnit).toFixed(weightUnit === 'g' ? 1 : 3),
                            m.status
                          ])
                        )
                      }
                      className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-200/70 rounded whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export Recall List</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-3 divide-x divide-slate-200 text-xs">
                  <div className="p-4">
                    <div className="text-slate-500">Initial Received</div>
                    <div className="mt-1 font-mono font-semibold text-slate-900 tabular-nums">
                      {formatKg(selectedLot.qtyInitialKg, 2, weightUnit)}
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-slate-500">Remaining On Hand</div>
                    <div className="mt-1 font-mono font-semibold text-slate-900 tabular-nums">
                      {formatKg(selectedLot.qtyAvailableKg, 2, weightUnit)}
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-slate-500">Impacted Batches</div>
                    <div className="mt-1 font-mono font-semibold text-[#0047B3] tabular-nums">
                      {forwardTraceMatches.length} batch runs
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                        <th className="py-3 px-4">Batch #</th>
                        <th className="py-3 px-4">Finished Lot</th>
                        <th className="py-3 px-4">Product</th>
                        <th className="py-3 px-4 text-right">Mass Used</th>
                        <th className="py-3 px-4">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {forwardTraceMatches.map((m) => (
                        <tr key={`${m.batchNumber}-${m.finishedLotCode}`} className="hover:bg-blue-50/40">
                          <td className="py-3 px-4 font-mono font-semibold text-slate-900">
                            {m.batchNumber}
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-700">
                            {m.finishedLotCode}
                          </td>
                          <td className="py-3 px-4 text-slate-900">
                            <div>{m.recipeName}</div>
                            <div className="text-slate-500 mt-0.5">
                              {m.plannedDate}
                              {m.preWeighed ? ' · [Pre-Weighed Bag]' : ''}
                            </div>
                            {m.operatorNotes && (
                              <div className="text-[11px] text-[#0047B3] mt-0.5">
                                Note: {m.operatorNotes}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {formatWeight(m.qtyKg, weightUnit, 3)}
                          </td>
                          <td className="py-3 px-4 text-slate-700">{m.status}</td>
                        </tr>
                      ))}
                      {forwardTraceMatches.length === 0 && (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-slate-500">
                            This raw material lot has not been allocated to any production batch yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}
          </section>
        </div>
      )}

      {/* Sub-view 3: Allergen Control Matrix */}
      {subTab === 'allergens' && (
        <section className="border border-slate-300 bg-white overflow-x-auto">
          <div className="p-5 border-b border-slate-200 bg-slate-100">
            <h2 className="text-base font-display font-semibold text-slate-900">
              Facility Top-9 Allergen Control Matrix
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Automatically derived from raw material allergen profiles for changeover scheduling &amp; label review
            </p>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-3 px-4">Formulation</th>
                {ALLERGENS.map((al) => (
                  <th key={al} className="py-3 px-3 text-center whitespace-nowrap">
                    {al}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {db.recipes.map((recipe) => {
                const { allergens } = computeRecipeMetrics(recipe, db.materials, db.lots);
                return (
                  <tr key={recipe.id} className="hover:bg-blue-50/40">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{recipe.name}</div>
                      <div className="font-mono text-slate-500 mt-0.5">
                        {recipe.code} · {recipe.revision}
                      </div>
                    </td>
                    {ALLERGENS.map((al) => {
                      const has = allergens.includes(al);
                      return (
                        <td key={al} className="py-3 px-3 text-center">
                          {has ? (
                            <span className="font-semibold text-amber-700">Contains</span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {/* Sub-view 4: Regulated Audit Trail Report */}
      {subTab === 'audit' && (
        <section className="border border-slate-300 bg-white">
          <div className="p-5 border-b border-slate-200 flex flex-col gap-3 bg-slate-100">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-display font-semibold text-slate-900">
                  Regulated Audit Trail &amp; Second Signature Log
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Immutable chronological record of weigh-outs, batch resizes, overdosage recalculations, calibrations, and QA sign-offs
                </p>
              </div>
              {canExportCompliance && (
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      `batchledger-audit-${new Date().toISOString().slice(0, 10)}.csv`,
                      ['Timestamp', 'Category', 'Reference', 'Action', 'Details', 'Operator', 'Second Signature'],
                      filteredAuditEntries.map((a) => [
                        a.timestamp,
                        a.category,
                        a.entityRef,
                        a.action,
                        a.details,
                        a.operator,
                        a.secondSigner ?? '—'
                      ])
                    )
                  }
                  className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-200/70 rounded whitespace-nowrap self-start"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Audit CSV ({filteredAuditEntries.length})</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Search batch, action, details..."
                  className="touch-key w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                />
              </div>
              <select
                value={auditFilter}
                onChange={(e) =>
                  void handleAuditQueryFilter(e.target.value as 'All' | AuditCategory, auditOperator)
                }
                className="touch-key px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
              >
                <option value="All">All Categories</option>
                <option value="Weighing">Weighing</option>
                <option value="Overdosage">Overdosage</option>
                <option value="Batch Resize">Batch Resize</option>
                <option value="Calibration">Calibration</option>
                <option value="Picking">Picking</option>
                <option value="Collation">Collation</option>
                <option value="QA Disposition">QA Disposition</option>
                <option value="Recipe Governance">Recipe Governance</option>
                <option value="Production Step">Production Step</option>
                <option value="Data Exchange">Data Exchange</option>
              </select>
              <select
                value={auditOperator}
                onChange={(e) => void handleAuditQueryFilter(auditFilter, e.target.value)}
                className="touch-key px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
              >
                <option value="All">All Operators</option>
                {auditOperators.map((op) => (
                  <option key={op} value={op}>
                    {op}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={auditDate}
                onChange={(e) => setAuditDate(e.target.value)}
                className="touch-key px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                aria-label="Filter audit trail by date"
              />
            </div>
            {auditError && (
              <div className="p-2.5 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                {auditError}
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Entity Ref</th>
                  <th className="py-3 px-4">Action &amp; Details</th>
                  <th className="py-3 px-4">Primary Operator</th>
                  <th className="py-3 px-4">Second Signature</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredAuditEntries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-blue-50/40">
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {entry.timestamp.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                      {entry.category}
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-[#0047B3] whitespace-nowrap">
                      {entry.entityRef}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{entry.action}</div>
                      <div className="text-slate-600 mt-0.5">{entry.details}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                      {entry.operator}
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-emerald-700 whitespace-nowrap">
                      {entry.secondSigner || '—'}
                    </td>
                  </tr>
                ))}
                {filteredAuditEntries.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      {loadingAudit
                        ? 'Loading audit trail entries...'
                        : 'No audit trail entries match the active filters.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {auditHasMore && (
            <div className="p-3 border-t border-slate-200 bg-slate-50 flex justify-center">
              <button
                type="button"
                disabled={loadingAudit}
                onClick={() => void handleLoadMoreAudit()}
                className="touch-key px-4 py-2 text-xs font-semibold text-[#0047B3] bg-white border border-slate-300 hover:border-[#0047B3] rounded disabled:opacity-50"
              >
                {loadingAudit ? 'Loading...' : 'Load Older Audit Trail Entries'}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Sub-view 5: ERP / MES Data Exchange */}
      {subTab === 'exchange' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-5 border border-slate-300 bg-white p-6 space-y-4">
            <div>
              <h2 className="text-base font-display font-semibold text-slate-900">
                Export Production &amp; Consumption Data
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                XML, CSV, and JSON exports for ERP/MES reconciliation
              </p>
            </div>
            <div className="space-y-2.5">
              {xmlExportError && (
                <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                  {xmlExportError}
                </div>
              )}
              {canExportCompliance ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handleDownloadXml()}
                    className="touch-key w-full flex items-center justify-between px-4 py-3 text-xs font-semibold text-slate-900 bg-slate-50 border border-slate-300 hover:border-[#0047B3] hover:bg-blue-50/40 rounded"
                  >
                    <span>Download ProRecipe XML Consumption Report</span>
                    <Download className="w-4 h-4 text-[#0047B3]" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        `batchledger-consumption-${new Date().toISOString().slice(0, 10)}.csv`,
                        ['Batch #', 'Job Order', 'Recipe', 'Material Code', 'Material', 'Lot Code', `Target ${weightUnit}`, `Actual ${weightUnit}`, 'Status'],
                        db.batches.flatMap((b) =>
                          b.allocations.flatMap((a) =>
                            a.lotsUsed.map((l) => [
                              b.batchNumber,
                              b.jobNumber ?? 'Standalone',
                              b.recipeCode,
                              a.sku,
                              a.materialName,
                              l.lotCode,
                              kgToDisplay(l.allocatedKg, weightUnit).toFixed(weightUnit === 'g' ? 1 : 3),
                              kgToDisplay(l.actualWeighedKg ?? 0, weightUnit).toFixed(weightUnit === 'g' ? 1 : 3),
                              l.verified ? 'Verified' : 'Pending'
                            ])
                          )
                        )
                      )
                    }
                    className="touch-key w-full flex items-center justify-between px-4 py-3 text-xs font-semibold text-slate-900 bg-slate-50 border border-slate-300 hover:border-[#0047B3] hover:bg-blue-50/40 rounded"
                  >
                    <span>Download Material Usage &amp; Consumption CSV</span>
                    <Download className="w-4 h-4 text-[#0047B3]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `batchledger-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="touch-key w-full flex items-center justify-between px-4 py-3 text-xs font-semibold text-slate-900 bg-slate-50 border border-slate-300 hover:border-[#0047B3] hover:bg-blue-50/40 rounded"
                  >
                    <span>Download Complete Plant State (JSON)</span>
                    <Download className="w-4 h-4 text-[#0047B3]" />
                  </button>
                </>
              ) : (
                <div className="p-4 border border-slate-300 bg-slate-50 text-xs text-slate-700">
                  Compliance &amp; ERP consumption exports require{' '}
                  <span className="font-semibold text-slate-900">QA Officer (Level 3)</span> or{' '}
                  <span className="font-semibold text-slate-900">Administrator (Level 4)</span> access.
                </div>
              )}
            </div>
          </section>

          <section className="lg:col-span-7 border border-slate-300 bg-white p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-display font-semibold text-slate-900">
                  Import ERP / MES Master Data, Lots, or Job Orders
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Upload CSV files or paste structured CSV / JSON records to ingest job orders, raw materials, or lots
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded">
                  {(['csv', 'json'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => {
                        setImportFormat(fmt);
                        setImportFileName('');
                        setImportError(null);
                        setImportStatus(null);
                        if (fmt === 'csv') {
                          setImportPayload(
                            importKind === 'jobOrders'
                              ? `Recipe Code,Order Ref,Target Qty (${weightUnit}),Batch Size Limit (${weightUnit}),Production Line\nFRM-BAR-014,ERP-SAP-77190 (Whole Foods West),500,250,Station 01 - Micro & Bench Scales`
                              : importKind === 'lots'
                              ? `Lot Code,Material Code,COA Reference,QA Status,Quantity (${weightUnit}),Expiry Date,Storage Zone\nLOT-1001-01,RM-1001,COA-9001,Quarantine,50,2027-12-31,Receiving Bay R-01`
                              : `Material Code,Material Name,Category,Storage Requirement,Default Tolerance (%),Active Content (%),Reorder Point (${weightUnit})\nRM-7010,Organic Coconut Sugar,Sweeteners,Dry (<55% RH),0.50,100,60`
                          );
                        } else {
                          setImportPayload(
                            importKind === 'jobOrders'
                              ? JSON.stringify(
                                  [
                                    {
                                      recipeCode: 'FRM-BAR-014',
                                      customerOrOrderRef: 'ERP-SAP-77190 (Whole Foods West)',
                                      targetTotalQtyKg: 500,
                                      batchSizeLimitKg: 250,
                                      productionLine: 'Station 01 - Micro & Bench Scales'
                                    }
                                  ],
                                  null,
                                  2
                                )
                              : importKind === 'lots'
                              ? JSON.stringify(
                                  [
                                    {
                                      lotCode: 'LOT-1001-01',
                                      sku: 'RM-1001',
                                      coaNumber: 'COA-9001',
                                      qaStatus: 'Quarantine',
                                      qtyInitialKg: 50,
                                      expiryDate: '2027-12-31',
                                      storageZone: 'Receiving Bay R-01'
                                    }
                                  ],
                                  null,
                                  2
                                )
                              : JSON.stringify(
                                  [
                                    {
                                      sku: 'RM-7010',
                                      name: 'Organic Coconut Sugar',
                                      reorderPointKg: 60,
                                      activeContentPct: 100
                                    }
                                  ],
                                  null,
                                  2
                                )
                          );
                        }
                      }}
                      className={`touch-key px-2.5 py-1 text-xs font-semibold rounded uppercase ${
                        importFormat === fmt
                          ? 'bg-[#0047B3] text-white'
                          : 'text-slate-700 hover:bg-slate-200/70'
                      }`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
                <select
                  value={importKind}
                  onChange={(e) => {
                    const kind = e.target.value as 'materials' | 'lots' | 'jobOrders';
                    setImportKind(kind);
                    setImportFileName('');
                    setImportError(null);
                    setImportStatus(null);
                    if (importFormat === 'csv') {
                      setImportPayload(
                        kind === 'jobOrders'
                          ? `Recipe Code,Order Ref,Target Qty (${weightUnit}),Batch Size Limit (${weightUnit}),Production Line\nFRM-BAR-014,ERP-SAP-77190 (Whole Foods West),500,250,Station 01 - Micro & Bench Scales`
                          : kind === 'lots'
                          ? `Lot Code,Material Code,COA Reference,QA Status,Quantity (${weightUnit}),Expiry Date,Storage Zone\nLOT-1001-01,RM-1001,COA-9001,Quarantine,50,2027-12-31,Receiving Bay R-01`
                          : `Material Code,Material Name,Category,Storage Requirement,Default Tolerance (%),Active Content (%),Reorder Point (${weightUnit})\nRM-7010,Organic Coconut Sugar,Sweeteners,Dry (<55% RH),0.50,100,60`
                      );
                    } else {
                      setImportPayload(
                        kind === 'jobOrders'
                          ? JSON.stringify(
                              [
                                {
                                  recipeCode: 'FRM-BAR-014',
                                  customerOrOrderRef: 'ERP-SAP-77190 (Whole Foods West)',
                                  targetTotalQtyKg: 500,
                                  batchSizeLimitKg: 250,
                                  productionLine: 'Station 01 - Micro & Bench Scales'
                                }
                              ],
                              null,
                              2
                            )
                          : kind === 'lots'
                          ? JSON.stringify(
                              [
                                {
                                  lotCode: 'LOT-1001-01',
                                  sku: 'RM-1001',
                                  coaNumber: 'COA-9001',
                                  qaStatus: 'Quarantine',
                                  qtyInitialKg: 50,
                                  expiryDate: '2027-12-31',
                                  storageZone: 'Receiving Bay R-01'
                                }
                              ],
                              null,
                              2
                            )
                          : JSON.stringify(
                              [
                                {
                                  sku: 'RM-7010',
                                  name: 'Organic Coconut Sugar',
                                  reorderPointKg: 60,
                                  activeContentPct: 100
                                }
                              ],
                              null,
                              2
                            )
                      );
                    }
                  }}
                  className="touch-key px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
                >
                  <option value="jobOrders">Job Orders</option>
                  <option value="materials">Raw Materials</option>
                  <option value="lots">Inventory Lots</option>
                </select>
                {importFormat === 'csv' && (importKind === 'lots' || importKind === 'jobOrders') && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                    <span className="font-medium">Slash Date:</span>
                    <select
                      value={csvDateFormat}
                      onChange={(e) => setCsvDateFormat(e.target.value as CsvDateFormat)}
                      className="touch-key px-2 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
                    >
                      <option value="DMY">D/M/YYYY</option>
                      <option value="MDY">M/D/YYYY</option>
                    </select>
                  </label>
                )}
              </div>
            </div>

            {importStatus && (
              <div className="p-3 border border-emerald-300 bg-emerald-50 text-xs text-emerald-900 rounded">
                {importStatus}
              </div>
            )}
            {importError && (
              <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                {importError}
              </div>
            )}

            {canErpImport ? (
              <>
                {importFormat === 'csv' && (
                  <div className="p-3 border border-dashed border-slate-300 bg-slate-50 rounded flex flex-wrap items-center justify-between gap-3">
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setImportFileName(file.name);
                        setImportPayload(await file.text());
                      }}
                      className="text-xs text-slate-700 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-white file:text-slate-800 hover:file:bg-slate-100 cursor-pointer"
                    />
                    {importFileName && (
                      <span className="text-xs font-mono text-[#0047B3]">{importFileName}</span>
                    )}
                  </div>
                )}

                <textarea
                  rows={9}
                  value={importPayload}
                  onChange={(e) => setImportPayload(e.target.value)}
                  className="w-full p-3 font-mono text-xs border border-slate-300 rounded bg-white text-slate-900"
                />

                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-600">
                    Audited under operator: <span className="font-semibold text-slate-900">{activeUser.name}</span>
                  </span>
                  <button
                    type="button"
                    disabled={importing}
                    onClick={async () => {
                      setImportError(null);
                      setImportStatus(null);
                      setImporting(true);
                      try {
                        let records: Record<string, unknown>[];
                        if (importFormat === 'csv') {
                          const parsedCsv =
                            importKind === 'lots'
                              ? parseLotsCsv(importPayload, weightUnit, csvDateFormat)
                              : importKind === 'materials'
                              ? parseMaterialsCsv(importPayload, weightUnit)
                              : parseJobOrdersCsv(importPayload, weightUnit, csvDateFormat);
                          if (parsedCsv.records.length === 0) {
                            throw new Error(parsedCsv.errors[0] || 'No valid CSV rows found.');
                          }
                          records = parsedCsv.records;
                        } else {
                          const parsed = JSON.parse(importPayload);
                          if (!Array.isArray(parsed)) {
                            throw new Error('JSON payload must be an array of objects.');
                          }
                          records = parsed;
                        }
                        const res = await api.importData({
                          kind: importKind,
                          records,
                          operator: activeUser.name
                        });
                        await onRefresh();
                        setImportStatus(
                          `Imported ${res.importedCount} ${importKind} record(s)${
                            res.skippedCount ? ` (${res.skippedCount} skipped)` : ''
                          } and logged to Audit Trail.`
                        );
                      } catch (err) {
                        setImportError(err instanceof Error ? err.message : 'Import failed.');
                      } finally {
                        setImporting(false);
                      }
                    }}
                    className="touch-key inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003380] rounded disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{importing ? 'Importing...' : `Execute ${importFormat.toUpperCase()} Import`}</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="p-4 border border-slate-300 bg-slate-50 text-xs text-slate-700">
                ERP / MES master data and job order imports require{' '}
                <span className="font-semibold text-slate-900">Administrator (Level 4)</span> access.
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
