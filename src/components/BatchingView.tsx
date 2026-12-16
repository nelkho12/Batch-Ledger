import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Barcode,
  Check,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Layers,
  PackageCheck,
  Play,
  Plus,
  Printer,
  Scale,
  Tablet,
  XCircle
} from 'lucide-react';
import { api } from '../api/client';
import type {
  BatchRun,
  CollationItem,
  InterfaceMode,
  ManufacturingDatabase,
  StepRecordStatus,
  UserGroupRole,
  WeightDisplayUnit,
  WorkstationUser
} from '../types';
import {
  displayToKg,
  formatWeight,
  formatWeightNumber,
  formatWeightPlain,
  getMaterialStockSummary
} from '../utils/calculations';
import { hasPermission } from '../utils/permissions';
import { LabelPrintModal, type PrintableLabelData } from './LabelPrintModal';
import { ScaleWeightIndicator } from './ScaleWeightIndicator';
import { StatusLabel } from './StatusLabel';
import { WeighingTerminal } from './WeighingTerminal';

interface BatchingViewProps {
  db: ManufacturingDatabase;
  activeUser: WorkstationUser;
  interfaceMode?: InterfaceMode;
  onRequestSwitchUser: (badgeBarcode: string) => void;
  initialSelectedBatchId?: string | null;
  newBatchPreset?: { recipeId: string; batchSizeKg: number } | null;
  onClearPreset: () => void;
  onRefresh: () => Promise<void>;
  onOpenComplianceBmr: (batchId: string) => void;
  onOpenJobOrder?: (jobOrderId: string) => void;
  onLaunchTouchscreen?: (batchId: string) => void;
}

type ExecStepTab = 'picking' | 'terminal' | 'sop' | 'finish';

export function BatchingView({
  db,
  activeUser,
  interfaceMode = 'touchscreen',
  onRequestSwitchUser,
  initialSelectedBatchId,
  newBatchPreset,
  onClearPreset,
  onRefresh,
  onOpenComplianceBmr,
  onOpenJobOrder,
  onLaunchTouchscreen
}: BatchingViewProps) {
  const weightUnit: WeightDisplayUnit = db.systemSettings?.weightUnit ?? 'kg';
  const isTouchscreen = interfaceMode === 'touchscreen';
  const canBatchManage = hasPermission(activeUser, 'action:batchManage');
  const canWeigh = hasPermission(activeUser, 'action:weigh');
  const canQaRelease = hasPermission(activeUser, 'action:batchQaRelease');
  const canEditBatchTolerance =
    canBatchManage ||
    hasPermission(activeUser, 'action:overdoseRecalc') ||
    hasPermission(activeUser, 'action:recipeEdit');
  const defaultActiveBatch =
    db.batches.find((b) => b.status === 'In Progress' || b.status === 'Planned') ??
    db.batches[0];

  const [selectedBatchId, setSelectedBatchId] = useState<string>(
    initialSelectedBatchId ?? defaultActiveBatch?.id ?? ''
  );
  const [statusFilter, setStatusFilter] = useState<'Active' | 'Released' | 'All'>('Active');
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [extraBatches, setExtraBatches] = useState<BatchRun[]>([]);
  const [batchesHasMore, setBatchesHasMore] = useState<boolean>(
    db.pagination?.batches?.hasMore ?? false
  );
  const [batchesCursor, setBatchesCursor] = useState<string | null>(
    db.pagination?.batches?.nextCursor ?? null
  );
  const [loadingMoreBatches, setLoadingMoreBatches] = useState(false);
  const [editingTolMaterialId, setEditingTolMaterialId] = useState<string | null>(null);
  const [editingTolValue, setEditingTolValue] = useState<string>('');

  const [execTab, setExecTab] = useState<ExecStepTab>('terminal');
  const [standaloneScaleMode, setStandaloneScaleMode] = useState(false);
  const [printLabel, setPrintLabel] = useState<PrintableLabelData | null>(null);

  const [weighInputs, setWeighInputs] = useState<Record<string, string>>({});
  const [stepObsInputs, setStepObsInputs] = useState<Record<string, string>>({});
  const [ccpReadings, setCcpReadings] = useState<Record<string, string>>({});
  const [collationScanInput, setCollationScanInput] = useState('');
  const [collationVesselInput, setCollationVesselInput] = useState('Master Batch Tote #1');
  const [actualYieldInput, setActualYieldInput] = useState('');
  const [qaOfficer, setQaOfficer] = useState(activeUser.name);
  const [qaSecondSigner, setQaSecondSigner] = useState(
    db.users.find((u) => u.name !== activeUser.name)?.name ?? 'R. Chen'
  );
  const [qaSecondRole, setQaSecondRole] = useState<UserGroupRole>('Supervisor');
  const [qaNotes, setQaNotes] = useState('');

  // Start Batch Modal
  const [showNewModal, setShowNewModal] = useState(false);
  const firstApproved = db.recipes.find((r) => r.status === 'Approved') ?? db.recipes[0];
  const [newRecipeId, setNewRecipeId] = useState(firstApproved?.id ?? '');
  const [newJobOrderId, setNewJobOrderId] = useState('');
  const [newBatchSizeInput, setNewBatchSizeInput] = useState(
    formatWeightPlain(firstApproved?.standardBatchSizeKg ?? 250, weightUnit, 1)
  );
  const [newLine, setNewLine] = useState('Station 01 - Micro & Bench Scales');
  const [newOperator, setNewOperator] = useState(activeUser.name);
  const [newDate, setNewDate] = useState(new Date().toISOString().slice(0, 10));
  const [newPreOp, setNewPreOp] = useState(true);
  const [newAllergenClean, setNewAllergenClean] = useState(true);
  const [newError, setNewError] = useState<string | null>(null);

  useEffect(() => {
    if (initialSelectedBatchId) {
      setStandaloneScaleMode(false);
      setSelectedBatchId(initialSelectedBatchId);
      const target = db.batches.find((b) => b.id === initialSelectedBatchId);
      if (target) {
        if (target.status === 'Released' || target.status === 'Rejected') {
          setStatusFilter('All');
          setExecTab('finish');
        } else if (target.status === 'QA Review') {
          setStatusFilter('Active');
          setExecTab('finish');
        } else {
          setStatusFilter('Active');
          setExecTab('terminal');
        }
      }
    }
  }, [initialSelectedBatchId, db.batches]);

  useEffect(() => {
    setQaOfficer(activeUser.name);
    setNewOperator(activeUser.name);
  }, [activeUser.name]);

  useEffect(() => {
    if (newBatchPreset) {
      setNewRecipeId(newBatchPreset.recipeId);
      setNewBatchSizeInput(formatWeightPlain(newBatchPreset.batchSizeKg, weightUnit, 1));
      setNewError(null);
      setShowNewModal(true);
      onClearPreset();
    }
  }, [newBatchPreset, onClearPreset, weightUnit]);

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

  const handleLoadMoreBatches = async () => {
    if (!batchesCursor || loadingMoreBatches) return;
    setLoadingMoreBatches(true);
    try {
      const page = await api.getBatchesPage({
        status: statusFilter === 'Released' ? 'Released' : undefined,
        limit: 25,
        cursor: batchesCursor
      });
      setExtraBatches((prev) => [...prev, ...page.items]);
      setBatchesHasMore(page.hasMore);
      setBatchesCursor(page.nextCursor);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load older batches.');
    } finally {
      setLoadingMoreBatches(false);
    }
  };

  const filteredBatches = useMemo(() => {
    if (isTouchscreen || statusFilter === 'Active') {
      return allBatches.filter(
        (b) => b.status === 'In Progress' || b.status === 'Planned' || b.status === 'QA Review'
      );
    }
    if (statusFilter === 'Released') {
      return allBatches.filter((b) => b.status === 'Released');
    }
    return allBatches;
  }, [allBatches, isTouchscreen, statusFilter]);

  const selectedBatch: BatchRun | undefined = isTouchscreen
    ? allBatches.find((b) => b.id === selectedBatchId) ?? filteredBatches[0]
    : allBatches.find((b) => b.id === selectedBatchId) ?? filteredBatches[0] ?? allBatches[0];

  const selectedRecipe = db.recipes.find((r) => r.id === selectedBatch?.recipeId);
  const isConfidentialMasked =
    Boolean(selectedRecipe?.confidential) && activeUser.role === 'Weighing Operator';

  useEffect(() => {
    if (!selectedBatch) return;
    const nextWeigh: Record<string, string> = {};
    for (const alloc of selectedBatch.allocations) {
      for (const lot of alloc.lotsUsed) {
        nextWeigh[`${alloc.materialId}:${lot.lotId}`] = formatWeightPlain(
          lot.actualWeighedKg ?? lot.allocatedKg,
          weightUnit,
          3
        );
      }
    }
    setWeighInputs(nextWeigh);
    const defaultYieldPct = selectedRecipe?.expectedYieldPct ?? 97;
    const yieldKg =
      selectedBatch.actualYieldKg !== undefined
        ? selectedBatch.actualYieldKg
        : Math.round(selectedBatch.targetBatchSizeKg * (defaultYieldPct / 100) * 100) / 100;
    setActualYieldInput(formatWeightPlain(yieldKg, weightUnit, 2));
    setCollationVesselInput(
      selectedBatch.collationVessel ||
        selectedRecipe?.targetSpecs?.containerTarget ||
        'Master Batch Tote #1'
    );
    setCollationScanInput('');
    setActionError(null);
  }, [selectedBatch?.id, selectedRecipe?.expectedYieldPct, weightUnit]);

  useEffect(() => {
    const rec = db.recipes.find((r) => r.id === newRecipeId);
    if (rec && !showNewModal) {
      setNewBatchSizeInput(formatWeightPlain(rec.standardBatchSizeKg, weightUnit, 1));
    }
  }, [weightUnit]);

  // Preview FEFO feasibility for the Start Batch Modal
  const modalPreview = useMemo(() => {
    const recipe = db.recipes.find((r) => r.id === newRecipeId);
    const sizeKg = displayToKg(Number(newBatchSizeInput) || 0, weightUnit);
    if (!recipe || sizeKg <= 0) return [];
    return recipe.ingredients.map((ing) => {
      const mat = db.materials.find((m) => m.id === ing.materialId);
      const targetKg = Math.round(((sizeKg * ing.percentage) / 100) * 1000) / 1000;
      const stock = getMaterialStockSummary(ing.materialId, db.lots);
      const eligible = db.lots
        .filter((l) => l.materialId === ing.materialId && l.qaStatus === 'Released')
        .filter((l) => l.qtyAvailableKg - l.qtyReservedKg > 0)
        .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
      let rem = targetKg;
      const picked: { lotCode: string; takeKg: number; expiryDate: string }[] = [];
      for (const lot of eligible) {
        if (rem <= 0.0001) break;
        const free = Math.max(0, lot.qtyAvailableKg - lot.qtyReservedKg);
        const take = Math.round(Math.min(rem, free) * 1000) / 1000;
        if (take > 0) {
          picked.push({ lotCode: lot.lotCode, takeKg: take, expiryDate: lot.expiryDate });
          rem = Math.round((rem - take) * 1000) / 1000;
        }
      }
      return {
        materialName: mat?.name ?? ing.materialId,
        sku: mat?.sku ?? '',
        targetKg,
        availableKg: stock.unreservedReleasedKg,
        quarantineKg: stock.quarantineKg,
        picked,
        shortfallKg: Math.max(0, rem)
      };
    });
  }, [db.recipes, db.materials, db.lots, newRecipeId, newBatchSizeInput, weightUnit]);

  const modalHasShortfall = modalPreview.some((p) => p.shortfallKg > 0.01);

  const handleStartBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewError(null);
    setSaving(true);
    try {
      const created = await api.startBatch({
        recipeId: newRecipeId,
        jobOrderId: newJobOrderId || undefined,
        targetBatchSizeKg: displayToKg(Number(newBatchSizeInput), weightUnit),
        productionLine: newLine,
        leadOperator: newOperator,
        plannedDate: newDate,
        preOpSanitationPassed: newPreOp,
        allergenCleanVerified: newAllergenClean
      });
      await onRefresh();
      setStatusFilter('Active');
      setSelectedBatchId(created.id);
      setExecTab('picking');
      setShowNewModal(false);
    } catch (err) {
      setNewError(err instanceof Error ? err.message : 'Failed to start batch.');
    } finally {
      setSaving(false);
    }
  };

  const handleRecordStep = async (
    stepId: string,
    defaultTitle: string,
    statusOverride?: StepRecordStatus,
    obsOverride?: string
  ) => {
    if (!selectedBatch) return;
    const obs = (obsOverride ?? stepObsInputs[stepId] ?? '').trim();
    const st = statusOverride ?? 'Completed';
    if (!obs && st === 'Completed') {
      setActionError(`Enter an observation or tap Quick Complete for "${defaultTitle}".`);
      return;
    }
    setActionError(null);
    setSaving(true);
    try {
      await api.recordBatchStep(selectedBatch.id, stepId, {
        actualObservation: obs || 'Recorded on operator terminal',
        status: st,
        operator: activeUser.name
      });
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to record production step.');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyWeighOut = async (materialId: string, lotId: string, verified: boolean) => {
    if (!selectedBatch) return;
    setActionError(null);
    const rawVal = Number(weighInputs[`${materialId}:${lotId}`]);
    if (!Number.isFinite(rawVal) || rawVal < 0) {
      setActionError(`Enter a valid non-negative weight in ${weightUnit}.`);
      return;
    }
    const valKg = displayToKg(rawVal, weightUnit);
    setSaving(true);
    try {
      await api.weighBatchIngredient(selectedBatch.id, {
        materialId,
        lotId,
        actualWeighedKg: valKg,
        verified,
        operator: activeUser.name
      });
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to record weigh-out.');
    } finally {
      setSaving(false);
    }
  };

  const handleLogCcp = async (
    ccpId: string,
    stepName: string,
    criticalLimit: string,
    passed: boolean,
    readingOverride?: string
  ) => {
    if (!selectedBatch) return;
    const reading = (readingOverride ?? ccpReadings[ccpId] ?? '').trim();
    if (!reading) {
      setActionError(`Enter a check value or tap Pass Within Spec for "${stepName}".`);
      return;
    }
    setActionError(null);
    setSaving(true);
    try {
      await api.logBatchCcp(selectedBatch.id, {
        ccpId,
        stepName,
        criticalLimit,
        actualReading: reading,
        passed,
        checkedBy: activeUser.name
      });
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to log scale verification.');
    } finally {
      setSaving(false);
    }
  };

  const handleCompleteBatch = async () => {
    if (!selectedBatch) return;
    setActionError(null);
    setSaving(true);
    try {
      await api.completeBatch(selectedBatch.id, {
        actualYieldKg: displayToKg(Number(actualYieldInput), weightUnit),
        operator: activeUser.name
      });
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to complete batch.');
    } finally {
      setSaving(false);
    }
  };

  const handleQaDecision = async (decision: 'Released' | 'Rejected') => {
    if (!selectedBatch) return;
    setActionError(null);
    setSaving(true);
    try {
      await api.qaReleaseBatch(selectedBatch.id, {
        decision,
        qaReleaseBy: qaOfficer,
        qaReleaseNotes:
          qaNotes ||
          (decision === 'Released'
            ? 'All scale weigh-outs & verification checks passed.'
            : 'Failed QA review.'),
        secondSigner: qaSecondSigner,
        secondSignerRole: qaSecondRole
      });
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to record QA decision.');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePick = async (materialId?: string, lotCode?: string, verifyAll?: boolean) => {
    if (!selectedBatch) return;
    setActionError(null);
    setSaving(true);
    try {
      await api.updateBatchPicking(selectedBatch.id, {
        materialId,
        lotCode,
        verifyAll,
        operator: activeUser.name
      });
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update picking status.');
    } finally {
      setSaving(false);
    }
  };

  const handleCollationUpdate = async (opts: {
    itemId?: string;
    containerCode?: string;
    collated?: boolean;
    verifyAll?: boolean;
  }) => {
    if (!selectedBatch) return;
    setActionError(null);
    setSaving(true);
    try {
      await api.updateBatchCollation(selectedBatch.id, {
        ...opts,
        vesselRef: collationVesselInput.trim() || 'Master Batch Tote #1',
        operator: activeUser.name
      });
      if (opts.containerCode) {
        setCollationScanInput('');
      }
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update batch collation.');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenCollationManifest = () => {
    if (!selectedBatch) return;
    setPrintLabel({
      title: `Collation Manifest · ${selectedBatch.recipeName}`,
      subtitle: `Vessel: ${collationVesselInput} (${collatedCount}/${totalCollation} containers)`,
      code: `COL-${selectedBatch.batchNumber}`,
      batchNumber: selectedBatch.batchNumber,
      netWeightKg: collationItems.reduce((sum, item) => sum + item.weighedKg, 0),
      targetWeightKg: selectedBatch.targetBatchSizeKg,
      weightUnit,
      expiryDate: selectedBatch.expiryDate,
      storageRequirement: selectedRecipe?.storageInstructions,
      allergens: selectedBatch.allergensDeclared,
      operator: activeUser.name,
      timestamp: new Date().toISOString()
    });
  };

  const handleOpenBatchLabel = () => {
    if (!selectedBatch) return;
    setPrintLabel({
      title: selectedBatch.recipeName,
      subtitle: `${selectedBatch.recipeCode} (${selectedBatch.recipeRevision})`,
      code: selectedBatch.finishedLotCode,
      batchNumber: selectedBatch.batchNumber,
      netWeightKg: selectedBatch.actualYieldKg ?? selectedBatch.targetBatchSizeKg,
      targetWeightKg: selectedBatch.targetBatchSizeKg,
      weightUnit,
      expiryDate: selectedBatch.expiryDate,
      storageRequirement: selectedRecipe?.storageInstructions,
      allergens: selectedBatch.allergensDeclared,
      operator: selectedBatch.qaReleaseBy || selectedBatch.leadOperator,
      timestamp: selectedBatch.qaReleaseAt || selectedBatch.startedAt || new Date().toISOString()
    });
  };

  const handleCancelBatch = async () => {
    if (!selectedBatch) return;
    setActionError(null);
    setSaving(true);
    try {
      await api.cancelBatch(selectedBatch.id);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to cancel batch.');
    } finally {
      setSaving(false);
    }
  };

  // Derived progress counts for the 4-step workflow
  const pickingItems = selectedBatch?.pickingItems ?? [];
  const pickedCount = pickingItems.filter((p) => p.picked).length;
  const totalLots =
    selectedBatch?.allocations.reduce((sum, a) => sum + a.lotsUsed.length, 0) ?? 0;
  const weighedLots =
    selectedBatch?.allocations.reduce(
      (sum, a) => sum + a.lotsUsed.filter((l) => l.verified).length,
      0
    ) ?? 0;
  const allWeighed = totalLots > 0 && weighedLots === totalLots;
  const collationItems: CollationItem[] = useMemo(() => {
    if (!selectedBatch) return [];
    if (Array.isArray(selectedBatch.collationItems) && selectedBatch.collationItems.length > 0) {
      return selectedBatch.collationItems;
    }
    const shortBatch = selectedBatch.batchNumber.replace(/^B-/, '');
    let seq = 0;
    const derived: CollationItem[] = [];
    for (const alloc of selectedBatch.allocations) {
      for (const l of alloc.lotsUsed) {
        seq += 1;
        derived.push({
          id: `${alloc.materialId}:${l.lotId}`,
          materialId: alloc.materialId,
          sku: alloc.sku,
          materialName: alloc.materialName,
          stage: alloc.stage,
          lotId: l.lotId,
          lotCode: l.lotCode,
          containerCode: `CNT-${shortBatch}-${String(seq).padStart(2, '0')}`,
          weighedKg: l.actualWeighedKg ?? l.allocatedKg,
          collated: selectedBatch.status === 'Released' || selectedBatch.status === 'QA Review',
          vesselRef: selectedBatch.collationVessel || 'Master Batch Tote #1'
        });
      }
    }
    return derived;
  }, [selectedBatch]);
  const totalCollation = collationItems.length;
  const collatedCount = collationItems.filter((c) => c.collated).length;
  const allCollated = totalCollation > 0 && collatedCount === totalCollation;
  const totalCcp = selectedRecipe?.ccpSteps.length ?? 0;
  const doneCcp = selectedBatch?.ccpLogs.length ?? 0;
  const totalSop = selectedBatch?.stepRecords?.length ?? 0;
  const doneSop =
    selectedBatch?.stepRecords?.filter((s) => s.status === 'Completed').length ?? 0;
  const isEditable =
    selectedBatch?.status === 'In Progress' || selectedBatch?.status === 'Planned';

  const adjustYield = (deltaKg: number) => {
    const curKg = displayToKg(Number(actualYieldInput) || 0, weightUnit);
    const nextKg = Math.max(0, Math.round((curKg + deltaKg) * 1000) / 1000);
    setActualYieldInput(formatWeightPlain(nextKg, weightUnit, 2));
  };

  const setYieldPct = (pct: number) => {
    if (!selectedBatch) return;
    const valKg = Math.round(selectedBatch.targetBatchSizeKg * (pct / 100) * 100) / 100;
    setActualYieldInput(formatWeightPlain(valKg, weightUnit, 2));
  };

  return (
    <div className="space-y-4">
      {/* Compact Touch Batch Selector Bar */}
      <section className="border border-slate-300 bg-white p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          {!isTouchscreen && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded shrink-0">
              {(['Active', 'Released', 'All'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`touch-key px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                    statusFilter === st
                      ? 'bg-[#0047B3] text-white'
                      : 'text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          )}

          {isTouchscreen && (
            <button
              type="button"
              onClick={() => setStandaloneScaleMode(true)}
              className={`touch-key px-3.5 py-2 text-xs rounded border text-left transition-colors inline-flex items-center gap-2.5 shrink-0 ${
                standaloneScaleMode || !selectedBatch
                  ? 'bg-[#0047B3] border-[#003380] text-white shadow-sm'
                  : 'bg-slate-50 border-slate-300 text-slate-800 hover:border-[#0047B3]'
              }`}
            >
              <Scale
                className={`w-4 h-4 shrink-0 ${
                  standaloneScaleMode || !selectedBatch ? 'text-white' : 'text-[#0047B3]'
                }`}
              />
              <div>
                <div className="font-semibold leading-tight">Weight Indicator</div>
                <div
                  className={`text-[11px] font-mono ${
                    standaloneScaleMode || !selectedBatch ? 'text-blue-100' : 'text-slate-500'
                  }`}
                >
                  Scale Mode
                </div>
              </div>
            </button>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {filteredBatches.map((batch) => {
              const active = (!isTouchscreen || !standaloneScaleMode) && selectedBatch?.id === batch.id;
              const bTotal = batch.allocations.reduce((s, a) => s + a.lotsUsed.length, 0);
              const bDone = batch.allocations.reduce(
                (s, a) => s + a.lotsUsed.filter((l) => l.verified).length,
                0
              );
              return (
                <button
                  key={batch.id}
                  type="button"
                  onClick={() => {
                    setStandaloneScaleMode(false);
                    setSelectedBatchId(batch.id);
                    if (batch.status === 'QA Review' || batch.status === 'Released') {
                      setExecTab('finish');
                    } else {
                      setExecTab('terminal');
                    }
                  }}
                  className={`touch-key px-3.5 py-2 text-xs rounded border text-left transition-colors ${
                    active
                      ? 'bg-blue-50 border-[#0047B3] text-slate-900 ring-1 ring-[#0047B3]'
                      : 'bg-slate-50 border-slate-300 text-slate-800 hover:border-slate-500'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-900">{batch.batchNumber}</span>
                    <span className="font-mono text-[11px] font-semibold text-[#0047B3]">
                      {bDone}/{bTotal}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 truncate max-w-[200px]">
                    {batch.recipeName} · {formatWeight(batch.targetBatchSizeKg, weightUnit, 0)}
                  </div>
                </button>
              );
            })}
            {!isTouchscreen && batchesHasMore && (
              <button
                type="button"
                disabled={loadingMoreBatches}
                onClick={() => void handleLoadMoreBatches()}
                className="touch-key px-3 py-2 text-xs font-semibold text-[#0047B3] bg-white border border-slate-300 hover:border-[#0047B3] rounded whitespace-nowrap disabled:opacity-50"
              >
                {loadingMoreBatches ? 'Loading...' : 'Load Older Batches'}
              </button>
            )}
            {isTouchscreen && filteredBatches.length === 0 && (
              <span className="text-xs text-slate-500 px-1">
                No active batches queued — using standalone scale weight indicator
              </span>
            )}
          </div>
        </div>

        {!isTouchscreen && canBatchManage && (
          <button
            type="button"
            onClick={() => {
              setNewError(null);
              setShowNewModal(true);
            }}
            className="touch-key inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] border border-[#047857] rounded whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>New Batch</span>
          </button>
        )}
      </section>

      {/* Main Guided Operator Station or Touchscreen Scale Weight Indicator */}
      {isTouchscreen && (standaloneScaleMode || !selectedBatch) ? (
        <ScaleWeightIndicator
          db={db}
          activeUser={activeUser}
          onOpenLabel={(lbl) => setPrintLabel(lbl)}
          statusBanner={
            !selectedBatch
              ? db.batches.length === 0
                ? 'No production batches created yet. Scale weight indicator is active for weighing; start batch jobs in the PC App.'
                : 'No active batches in queue. Scale weight indicator is active for standalone weighing.'
              : undefined
          }
        />
      ) : selectedBatch ? (
        <section className="border border-slate-300 bg-white divide-y divide-slate-200">
          {/* Streamlined Batch Context Header + 4-Step Touch Stepper */}
          <div className="p-4 sm:p-5 bg-slate-100 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="font-mono font-semibold text-slate-900">
                    {selectedBatch.batchNumber}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{selectedBatch.finishedLotCode}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono font-semibold text-slate-800">
                    {formatWeight(selectedBatch.targetBatchSizeKg, weightUnit, 1)}
                  </span>
                  {selectedBatch.jobNumber && (
                    <>
                      <span aria-hidden="true">·</span>
                      {isTouchscreen ? (
                        <span className="font-mono font-semibold text-[#0047B3]">
                          {selectedBatch.jobNumber}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            selectedBatch.jobOrderId && onOpenJobOrder?.(selectedBatch.jobOrderId)
                          }
                          className="font-mono font-semibold text-[#0047B3] hover:underline"
                        >
                          {selectedBatch.jobNumber}
                        </button>
                      )}
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <StatusLabel status={selectedBatch.status} />
                  {selectedBatch.allergensDeclared.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-700 font-semibold">
                        Allergens: {selectedBatch.allergensDeclared.join(', ')}
                      </span>
                    </>
                  )}
                </div>
                <h1 className="mt-1 text-lg sm:text-xl font-display font-bold text-slate-900 truncate">
                  {selectedBatch.recipeName}
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {interfaceMode === 'pc' && onLaunchTouchscreen && (
                  <button
                    type="button"
                    onClick={() => onLaunchTouchscreen(selectedBatch.id)}
                    className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded whitespace-nowrap"
                  >
                    <Tablet className="w-3.5 h-3.5" />
                    <span>Open in Touchscreen</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleOpenBatchLabel}
                  className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Label</span>
                </button>
                {!isTouchscreen && (
                  <button
                    type="button"
                    onClick={() => onOpenComplianceBmr(selectedBatch.id)}
                    className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>BMR / COA</span>
                  </button>
                )}
                {!isTouchscreen && isEditable && canBatchManage && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleCancelBatch}
                    className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-300 hover:bg-red-100 rounded whitespace-nowrap"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </button>
                )}
              </div>
            </div>

            {selectedRecipe && interfaceMode === 'touchscreen' && (
              <div className="px-3.5 py-2.5 bg-white border border-slate-300 text-xs flex flex-wrap items-center gap-x-5 gap-y-1">
                <span className="font-semibold text-[#0047B3]">Recipe Instructions:</span>
                <span className="text-slate-700">
                  Sequence: <span className="font-semibold text-slate-900">{selectedRecipe.targetSpecs.dosingSequence}</span>
                </span>
                <span className="text-slate-700">
                  Scale Class: <span className="font-mono text-slate-900">{selectedRecipe.targetSpecs.requiredScaleClass}</span>
                </span>
                <span className="text-slate-700">
                  Target Vessel: <span className="font-semibold text-slate-900">{selectedRecipe.targetSpecs.containerTarget}</span>
                </span>
              </div>
            )}

            {/* 4-Step Touch Execution Stepper */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => setExecTab('picking')}
                className={`touch-key px-3.5 py-2.5 rounded border text-left transition-colors flex items-center justify-between gap-2 ${
                  execTab === 'picking'
                    ? 'bg-[#0047B3] border-[#003380] text-white'
                    : 'bg-white border-slate-300 text-slate-800 hover:border-slate-500'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    <PackageCheck className="w-4 h-4 shrink-0" />
                    <span>1. Stage &amp; Pick</span>
                  </div>
                  <div
                    className={`font-mono text-[11px] mt-0.5 ${
                      execTab === 'picking' ? 'text-blue-100' : 'text-slate-600'
                    }`}
                  >
                    {pickedCount}/{pickingItems.length} lots staged
                  </div>
                </div>
                {pickingItems.length > 0 && pickedCount === pickingItems.length && (
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      execTab === 'picking' ? 'text-white' : 'text-emerald-600'
                    }`}
                  />
                )}
              </button>

              <button
                type="button"
                onClick={() => setExecTab('terminal')}
                className={`touch-key px-3.5 py-2.5 rounded border text-left transition-colors flex items-center justify-between gap-2 ${
                  execTab === 'terminal'
                    ? 'bg-[#0047B3] border-[#003380] text-white'
                    : 'bg-white border-slate-300 text-slate-800 hover:border-slate-500'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    <Scale className="w-4 h-4 shrink-0" />
                    <span>2. Scale Weighing</span>
                  </div>
                  <div
                    className={`font-mono text-[11px] mt-0.5 ${
                      execTab === 'terminal' ? 'text-blue-100' : 'text-slate-600'
                    }`}
                  >
                    {weighedLots}/{totalLots} weighed
                  </div>
                </div>
                {allWeighed && (
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      execTab === 'terminal' ? 'text-white' : 'text-emerald-600'
                    }`}
                  />
                )}
              </button>

              <button
                type="button"
                onClick={() => setExecTab('sop')}
                className={`touch-key px-3.5 py-2.5 rounded border text-left transition-colors flex items-center justify-between gap-2 ${
                  execTab === 'sop'
                    ? 'bg-[#0047B3] border-[#003380] text-white'
                    : 'bg-white border-slate-300 text-slate-800 hover:border-slate-500'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    <ClipboardCheck className="w-4 h-4 shrink-0" />
                    <span>3. Checks &amp; SOP</span>
                  </div>
                  <div
                    className={`font-mono text-[11px] mt-0.5 ${
                      execTab === 'sop' ? 'text-blue-100' : 'text-slate-600'
                    }`}
                  >
                    {doneCcp}/{totalCcp} checks · {doneSop}/{totalSop} steps
                  </div>
                </div>
                {doneCcp >= totalCcp && totalSop > 0 && doneSop === totalSop && (
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      execTab === 'sop' ? 'text-white' : 'text-emerald-600'
                    }`}
                  />
                )}
              </button>

              <button
                type="button"
                onClick={() => setExecTab('finish')}
                className={`touch-key px-3.5 py-2.5 rounded border text-left transition-colors flex items-center justify-between gap-2 ${
                  execTab === 'finish'
                    ? 'bg-[#0047B3] border-[#003380] text-white'
                    : 'bg-white border-slate-300 text-slate-800 hover:border-slate-500'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    <Layers className="w-4 h-4 shrink-0" />
                    <span>
                      {selectedBatch.status === 'QA Review'
                        ? '4. Collation & QA'
                        : selectedBatch.status === 'Released'
                        ? '4. Collated & Released'
                        : '4. Collation & Yield'}
                    </span>
                  </div>
                  <div
                    className={`font-mono text-[11px] mt-0.5 ${
                      execTab === 'finish' ? 'text-blue-100' : 'text-slate-600'
                    }`}
                  >
                    {selectedBatch.actualYieldKg !== undefined
                      ? `${collatedCount}/${totalCollation} collated · ${formatWeight(selectedBatch.actualYieldKg, weightUnit, 1)}`
                      : `${collatedCount}/${totalCollation} collated${allWeighed ? ' · Ready' : ''}`}
                  </div>
                </div>
                {(selectedBatch.status === 'Released' || allCollated) && (
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      execTab === 'finish' ? 'text-white' : 'text-emerald-600'
                    }`}
                  />
                )}
              </button>
            </div>
          </div>

          {isTouchscreen && execTab !== 'terminal' && (
            <div className="p-3 sm:p-4 bg-slate-50">
              <ScaleWeightIndicator
                db={db}
                activeUser={activeUser}
                variant="compact"
                onOpenLabel={(lbl) => setPrintLabel(lbl)}
                onOpenFullTerminal={() => setExecTab('terminal')}
              />
            </div>
          )}

          {actionError && (
            <div className="px-5 py-3 bg-red-50 border-y border-red-200 text-xs text-red-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{actionError}</span>
            </div>
          )}

          {/* STEP 1: Multi-Stage Picking & Completeness Check */}
          {execTab === 'picking' && (
            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-display font-semibold text-slate-900">
                    Step 1 · Stage &amp; Pick Warehouse Lots
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Tap any ingredient card to confirm it has been staged from warehouse racks to the weighing station
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isEditable && canWeigh && (
                    <button
                      type="button"
                      disabled={saving || selectedBatch.pickingVerified}
                      onClick={() => handleTogglePick(undefined, undefined, true)}
                      className="touch-key px-4 py-2 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded disabled:opacity-40"
                    >
                      {selectedBatch.pickingVerified ? 'All Lots Verified' : 'Verify All Staged'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setExecTab('terminal')}
                    className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded"
                  >
                    <span>Next: Scale Weighing</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {isEditable && !canWeigh && (
                <div className="p-3 border border-slate-300 bg-slate-50 text-xs text-slate-700">
                  Lot staging &amp; picking verification is read-only for{' '}
                  <span className="font-semibold text-slate-900">{activeUser.role}</span>.
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {pickingItems.map((item, pickIdx) => (
                  <button
                    key={`${item.materialId}-${item.lotCode}`}
                    type="button"
                    disabled={saving || !isEditable || !canWeigh}
                    onClick={() => handleTogglePick(item.materialId, item.lotCode)}
                    className={`touch-key p-4 rounded border text-left transition-colors flex items-center justify-between gap-4 disabled:opacity-70 ${
                      item.picked
                        ? 'bg-emerald-50 border-emerald-400'
                        : 'bg-white border-slate-300 hover:border-[#0047B3]'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 text-xs font-mono">
                        <span className="text-[#0047B3] font-semibold">
                          {isConfidentialMasked ? `CONF-${pickIdx + 1}` : item.sku}
                        </span>
                        <span className="text-slate-600">· {item.storageZone}</span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 truncate">
                        {isConfidentialMasked ? `Confidential Component #${pickIdx + 1}` : item.materialName}
                      </div>
                      <div className="text-xs font-mono text-slate-600">
                        Lot {item.lotCode} · Pick{' '}
                        <span className="text-slate-900 font-semibold">
                          {formatWeight(item.targetKg, weightUnit, 3)}
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      {item.picked ? (
                        <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded bg-emerald-600 text-white text-xs font-semibold">
                          <Check className="w-4 h-4" />
                          <span>Staged</span>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded bg-slate-100 border border-slate-300 text-slate-800 text-xs font-semibold">
                          <span>Tap to Stage</span>
                        </div>
                      )}
                      {item.pickedBy && (
                        <div className="text-[11px] font-mono text-slate-600 mt-1">
                          {item.pickedBy}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* STEP 2: Touch Weighing Terminal */}
          {execTab === 'terminal' && (
            <div className="p-4 sm:p-5 space-y-4">
              {selectedBatch.status === 'QA Review' && (
                <div className="p-4 border border-amber-300 bg-amber-50 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-amber-900">
                    <span className="font-semibold text-slate-900">Weigh-out complete — awaiting QA Sign-Off.</span>{' '}
                    Proceed to Step 4 to release or hold finished lot {selectedBatch.finishedLotCode}.
                  </div>
                  <button
                    type="button"
                    onClick={() => setExecTab('finish')}
                    className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded"
                  >
                    <span>Open QA Sign-Off</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}

              <WeighingTerminal
                db={db}
                batch={selectedBatch}
                activeUser={activeUser}
                interfaceMode={interfaceMode}
                onSelectBatch={(id) => setSelectedBatchId(id)}
                onRequestSwitchUser={onRequestSwitchUser}
                onRefresh={onRefresh}
                onOpenLabel={(lbl) => setPrintLabel(lbl)}
              />

              {allWeighed && isEditable && (
                <div className="p-4 border border-emerald-300 bg-emerald-50 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-emerald-900">
                    <span className="font-semibold text-slate-900">All {totalLots} ingredients weighed and verified!</span>{' '}
                    Proceed to Step 3 for scale verification checks and SOP sign-off, or jump to Step 4 to enter yield.
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setExecTab('sop')}
                      className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-emerald-800 bg-white border border-emerald-400 hover:bg-emerald-100 rounded"
                    >
                      <span>Step 3: Scale Checks &amp; SOP</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setExecTab('finish')}
                      className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded"
                    >
                      <span>Step 4: Yield &amp; Finish</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 3: Scale Checks, SOP Records & Direct Lot Table */}
          {execTab === 'sop' && (
            <div className="p-5 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-display font-semibold text-slate-900">
                    Step 3 · Scale Verification Checks &amp; Production SOP
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Tap 1-click Pass/Complete buttons to verify checks without typing, or add custom readings when needed
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setExecTab('finish')}
                  className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded"
                >
                  <span>Next: Yield &amp; Finish</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              {/* Scale & Pre-Weigh Verification Checks (1-Tap Touch Cards) */}
              <div className="space-y-3">
                <h3 className="text-sm font-display font-semibold text-slate-900">
                  Scale &amp; Pre-Weigh Verification Checks ({doneCcp}/{totalCcp})
                </h3>
                <div className="divide-y divide-slate-200 border border-slate-300">
                  {(selectedRecipe?.ccpSteps ?? []).map((ccp) => {
                    const logged = selectedBatch.ccpLogs.find((l) => l.ccpId === ccp.id);
                    return (
                      <div
                        key={ccp.id}
                        className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs bg-slate-50"
                      >
                        <div className="space-y-1">
                          <div className="font-semibold text-sm text-slate-900">{ccp.stepName}</div>
                          <div className="text-slate-600">
                            Acceptance Limit:{' '}
                            <span className="font-mono text-slate-900 font-medium">{ccp.criticalLimit}</span> ·{' '}
                            {ccp.monitoringMethod}
                          </div>
                          {logged && (
                            <div
                              className={`font-semibold ${
                                logged.passed ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              Recorded: <span className="font-mono">{logged.actualReading}</span> ·{' '}
                              {logged.passed ? 'PASS' : 'FAIL'} by {logged.checkedBy}
                            </div>
                          )}
                        </div>

                        {isEditable && canWeigh && (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <input
                              type="text"
                              value={ccpReadings[ccp.id] ?? ''}
                              onChange={(e) =>
                                setCcpReadings((prev) => ({ ...prev, [ccp.id]: e.target.value }))
                              }
                              placeholder="Optional reading (e.g. 20.001 kg)..."
                              className="touch-key w-52 px-3 py-2 font-mono border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                            />
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() =>
                                handleLogCcp(
                                  ccp.id,
                                  ccp.stepName,
                                  ccp.criticalLimit,
                                  true,
                                  ccpReadings[ccp.id]?.trim() || `Verified OK (${ccp.criticalLimit})`
                                )
                              }
                              className="touch-key inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded whitespace-nowrap"
                            >
                              <Check className="w-4 h-4" />
                              <span>Pass Check</span>
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() =>
                                handleLogCcp(
                                  ccp.id,
                                  ccp.stepName,
                                  ccp.criticalLimit,
                                  false,
                                  ccpReadings[ccp.id]?.trim() || 'Out of specification'
                                )
                              }
                              className="touch-key px-3.5 py-2 font-semibold text-red-700 bg-red-50 border border-red-300 hover:bg-red-100 rounded whitespace-nowrap"
                            >
                              Flag Fail
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Step-by-Step Production SOP (1-Tap Touch Complete) */}
              <div className="space-y-3">
                <h3 className="text-sm font-display font-semibold text-slate-900">
                  Step-by-Step Production SOP &amp; Batching Records ({doneSop}/{totalSop})
                </h3>
                <div className="divide-y divide-slate-200 border border-slate-300">
                  {(selectedBatch.stepRecords ?? []).map((step) => (
                    <div key={step.id} className="p-4 flex flex-col gap-3 text-xs bg-white">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-[#0047B3]">
                              Step {step.stepNumber}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-600">{step.phase}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-sm text-slate-900">{step.title}</span>
                          </div>
                          <div className="text-slate-600 mt-0.5">
                            Target Spec: <span className="font-mono text-slate-900 font-medium">{step.targetSpec}</span>
                          </div>
                        </div>
                        <StatusLabel status={step.status} />
                      </div>

                      {step.actualObservation && (
                        <div className="text-slate-700 bg-slate-50 px-3 py-2 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                          <span>
                            Recorded: <span className="font-mono font-semibold text-slate-900">{step.actualObservation}</span>
                          </span>
                          <span className="text-slate-600 font-mono">
                            {step.operator}
                            {step.recordedAt ? ` · ${step.recordedAt.slice(0, 16).replace('T', ' ')}` : ''}
                          </span>
                        </div>
                      )}

                      {isEditable && canWeigh && (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={stepObsInputs[step.id] ?? ''}
                            onChange={(e) =>
                              setStepObsInputs((prev) => ({ ...prev, [step.id]: e.target.value }))
                            }
                            placeholder="Optional note or measurement..."
                            className="touch-key flex-1 min-w-[200px] px-3 py-2 font-mono border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                          />
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() =>
                              handleRecordStep(
                                step.id,
                                step.title,
                                'Completed',
                                stepObsInputs[step.id]?.trim() || `Verified within spec (${step.targetSpec})`
                              )
                            }
                            className="touch-key inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded whitespace-nowrap"
                          >
                            <Check className="w-4 h-4" />
                            <span>Complete Step</span>
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() =>
                              handleRecordStep(
                                step.id,
                                step.title,
                                'Deviation',
                                stepObsInputs[step.id]?.trim() || 'Operator flagged deviation'
                              )
                            }
                            className="touch-key px-3.5 py-2 font-semibold text-red-700 bg-red-50 border border-red-300 hover:bg-red-100 rounded whitespace-nowrap"
                          >
                            Deviation
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Direct Tabular Weight Review (PC Monitor Only — Operators weigh via Step 2 Terminal) */}
              {!isTouchscreen && (
              <div className="space-y-3">
                <h3 className="text-sm font-display font-semibold text-slate-900">
                  Ingredient Weigh-Out Audit Table ({weighedLots}/{totalLots} verified)
                </h3>
                <div className="overflow-x-auto border border-slate-300">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-medium text-slate-600 bg-slate-50">
                        <th className="py-3 px-4">Ingredient &amp; Stage</th>
                        <th className="py-3 px-4">Allocated Lot / COA</th>
                        <th className="py-3 px-4 text-right">Target ({weightUnit})</th>
                        <th className="py-3 px-4 text-right">Actual Scale ({weightUnit})</th>
                        <th className="py-3 px-4 text-right">Var %</th>
                        <th className="py-3 px-4 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-xs">
                      {selectedBatch.allocations.map((alloc, allocIdx) =>
                        alloc.lotsUsed.map((lotEntry) => {
                          const key = `${alloc.materialId}:${lotEntry.lotId}`;
                          const inputValKg = displayToKg(
                            Number(weighInputs[key] ?? formatWeightPlain(lotEntry.allocatedKg, weightUnit, 3)),
                            weightUnit
                          );
                          const variancePct =
                            lotEntry.allocatedKg > 0
                              ? ((inputValKg - lotEntry.allocatedKg) / lotEntry.allocatedKg) * 100
                              : 0;
                          const isRowOverdose = variancePct > alloc.tolerancePct;
                          const isRowUnderdose = variancePct < -alloc.tolerancePct;
                          const outOfTolerance = isRowOverdose || isRowUnderdose;

                          return (
                            <tr key={key} className="hover:bg-blue-50/40">
                              <td className="py-3 px-4">
                                <div className="font-medium text-slate-900">
                                  {isConfidentialMasked
                                    ? `Confidential Component #${allocIdx + 1}`
                                    : alloc.materialName}
                                </div>
                                <div className="text-slate-600 mt-0.5 flex flex-wrap items-center gap-1.5">
                                  <span>
                                    {isConfidentialMasked ? `CONF-${allocIdx + 1}` : alloc.sku} · {alloc.stage} ·
                                  </span>
                                  {editingTolMaterialId === alloc.materialId && isEditable && canEditBatchTolerance ? (
                                    <span className="inline-flex items-center gap-1">
                                      <span>Tol ±</span>
                                      <input
                                        type="number"
                                        step="0.01"
                                        min="0.01"
                                        max="25"
                                        value={editingTolValue}
                                        onChange={(e) => setEditingTolValue(e.target.value)}
                                        className="w-16 px-1.5 py-0.5 text-xs font-mono tabular-nums border border-[#0047B3] rounded bg-white text-slate-900 text-right"
                                      />
                                      <span>%</span>
                                      <button
                                        type="button"
                                        disabled={saving}
                                        onClick={async () => {
                                          const tol = Number(editingTolValue);
                                          if (!Number.isFinite(tol) || tol < 0.01 || tol > 25) {
                                            setActionError('Tolerance must be between ±0.01% and ±25.00%.');
                                            return;
                                          }
                                          setActionError(null);
                                          setSaving(true);
                                          try {
                                            await api.updateBatchIngredientTolerance(selectedBatch.id, {
                                              materialId: alloc.materialId,
                                              tolerancePct: tol
                                            });
                                            setEditingTolMaterialId(null);
                                            await onRefresh();
                                          } catch (err) {
                                            setActionError(
                                              err instanceof Error ? err.message : 'Failed to update batch tolerance.'
                                            );
                                          } finally {
                                            setSaving(false);
                                          }
                                        }}
                                        className="px-2 py-0.5 text-[11px] font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded"
                                      >
                                        Save
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingTolMaterialId(null)}
                                        className="px-1.5 py-0.5 text-[11px] font-semibold text-slate-600 hover:text-slate-900"
                                      >
                                        Cancel
                                      </button>
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1.5">
                                      <span className="font-mono font-semibold text-slate-800">
                                        Tol ±{alloc.tolerancePct}%
                                      </span>
                                      {isEditable && canEditBatchTolerance && !isConfidentialMasked && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingTolMaterialId(alloc.materialId);
                                            setEditingTolValue(String(alloc.tolerancePct));
                                          }}
                                          className="text-[11px] font-semibold text-[#0047B3] hover:underline"
                                        >
                                          Edit Tol
                                        </button>
                                      )}
                                    </span>
                                  )}
                                </div>
                                {lotEntry.operatorNotes && (
                                  <div className="text-[11px] text-[#0047B3] mt-0.5">
                                    Note: {lotEntry.operatorNotes}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4 font-mono">
                                <div className="text-slate-900 font-semibold">{lotEntry.lotCode}</div>
                                <div className="text-slate-500">
                                  {lotEntry.coaNumber}
                                  {lotEntry.preWeighed ? ' · [PRE-WEIGHED BAG]' : ''}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800">
                                {formatWeightNumber(lotEntry.allocatedKg, weightUnit, 3)}
                              </td>
                              <td className="py-3 px-4 text-right">
                                {isEditable && canWeigh ? (
                                  <input
                                    type="number"
                                    step={weightUnit === 'g' ? '1' : '0.001'}
                                    min="0"
                                    value={weighInputs[key] ?? ''}
                                    onChange={(e) =>
                                      setWeighInputs((prev) => ({
                                        ...prev,
                                        [key]: e.target.value
                                      }))
                                    }
                                    className="touch-key w-28 px-3 py-1.5 text-right font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                                  />
                                ) : (
                                  <span className="font-mono tabular-nums text-slate-900">
                                    {formatWeightNumber(
                                      lotEntry.actualWeighedKg ?? lotEntry.allocatedKg,
                                      weightUnit,
                                      3
                                    )}
                                  </span>
                                )}
                              </td>
                              <td
                                className={`py-3 px-4 text-right font-mono tabular-nums ${
                                  isRowOverdose
                                    ? 'text-red-700 font-semibold'
                                    : isRowUnderdose
                                    ? 'text-amber-700 font-semibold'
                                    : 'text-slate-700'
                                }`}
                              >
                                <div className="inline-flex flex-col items-end gap-1">
                                  <span>
                                    {variancePct >= 0
                                      ? `+${variancePct.toFixed(2)}%`
                                      : `${variancePct.toFixed(2)}%`}
                                  </span>
                                  {outOfTolerance && (
                                    <span
                                      className={`px-1.5 py-0.5 text-[10px] font-bold border rounded ${
                                        isRowOverdose
                                          ? 'blink-overdose-badge'
                                          : 'blink-underdose-badge'
                                      }`}
                                    >
                                      {isRowOverdose ? 'OVERDOSE' : 'UNDERDOSE'}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right">
                                {lotEntry.verified ? (
                                  <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                    <Check className="w-4 h-4" />
                                    <span>Verified</span>
                                  </span>
                                ) : isEditable && canWeigh ? (
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() =>
                                      handleVerifyWeighOut(alloc.materialId, lotEntry.lotId, true)
                                    }
                                    className="touch-key px-3.5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded whitespace-nowrap"
                                  >
                                    Confirm Weight
                                  </button>
                                ) : (
                                  <span className="text-slate-500">Unverified</span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              )}
            </div>
          )}

          {/* STEP 4: Batch Collation, Yield Entry & QA Disposition */}
          {execTab === 'finish' && (
            <div className="p-5 sm:p-6 space-y-6">
              {/* Readiness Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-4 border border-slate-300 bg-slate-50">
                  <div className="text-slate-600">1. Staging &amp; Picking</div>
                  <div
                    className={`mt-1 font-mono text-base font-bold ${
                      pickedCount === pickingItems.length ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {pickedCount}/{pickingItems.length} Staged
                  </div>
                </div>
                <div className="p-4 border border-slate-300 bg-slate-50">
                  <div className="text-slate-600">2. Scale Weigh-Out</div>
                  <div
                    className={`mt-1 font-mono text-base font-bold ${
                      allWeighed ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {weighedLots}/{totalLots} Verified
                  </div>
                </div>
                <div className="p-4 border border-slate-300 bg-slate-50">
                  <div className="text-slate-600">3. Recipe SOP &amp; Checks</div>
                  <div className="mt-1 font-mono text-base font-bold text-slate-900">
                    {doneCcp}/{totalCcp} · {doneSop}/{totalSop}
                  </div>
                </div>
                <div className="p-4 border border-slate-300 bg-slate-50">
                  <div className="text-slate-600">4. Container Collation</div>
                  <div
                    className={`mt-1 font-mono text-base font-bold ${
                      allCollated ? 'text-emerald-700' : 'text-[#0047B3]'
                    }`}
                  >
                    {collatedCount}/{totalCollation} Collated
                  </div>
                </div>
              </div>

              {/* Touch Batch Collation Assembly Panel */}
              <div className="border border-slate-300 bg-white p-5 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-display font-semibold text-slate-900">
                      Step 4A · Batch Container Collation &amp; Vessel Assembly
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Scan or tap each weighed ingredient container to verify collation into the master mixing vessel or staging tote
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleOpenCollationManifest}
                      className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Collation Manifest</span>
                    </button>
                    {isEditable && canWeigh && (
                      <button
                        type="button"
                        disabled={saving || allCollated}
                        onClick={() => void handleCollationUpdate({ verifyAll: true })}
                        className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-40 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{allCollated ? 'All Containers Collated' : 'Verify All Collated'}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                  <div className="md:col-span-5">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Target Mixing Vessel / Master Tote
                    </label>
                    <input
                      type="text"
                      disabled={!isEditable || !canWeigh}
                      value={collationVesselInput}
                      onChange={(e) => setCollationVesselInput(e.target.value)}
                      placeholder="Master Batch Tote #1"
                      className="touch-key w-full px-3 py-2 text-xs font-medium border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-50"
                    />
                  </div>

                  {isEditable && canWeigh && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!collationScanInput.trim()) return;
                        void handleCollationUpdate({ containerCode: collationScanInput.trim() });
                      }}
                      className="md:col-span-7 flex items-end gap-2"
                    >
                      <div className="flex-1">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Scan Weighed Container / Lot Barcode
                        </label>
                        <div className="relative">
                          <Barcode className="w-4 h-4 text-[#0047B3] absolute left-3 top-3" />
                          <input
                            type="text"
                            value={collationScanInput}
                            onChange={(e) => setCollationScanInput(e.target.value)}
                            placeholder={`Scan ${collationItems[0]?.containerCode ?? 'CNT-...'} or lot code...`}
                            className="touch-key w-full pl-9 pr-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                          />
                        </div>
                      </div>
                      <button
                        type="submit"
                        disabled={saving || !collationScanInput.trim()}
                        className="touch-key px-4 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded disabled:opacity-40 whitespace-nowrap"
                      >
                        Scan &amp; Collate
                      </button>
                    </form>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {collationItems.map((item, idx) => {
                    const maskedName = isConfidentialMasked
                      ? `Confidential Component #${idx + 1}`
                      : item.materialName;
                    const maskedSku = isConfidentialMasked ? `CONF-${idx + 1}` : item.sku;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={saving || !isEditable || !canWeigh}
                        onClick={() =>
                          void handleCollationUpdate({
                            itemId: item.id,
                            collated: !item.collated
                          })
                        }
                        className={`touch-key p-3.5 rounded border text-left transition-colors flex items-center justify-between gap-3 disabled:opacity-75 ${
                          item.collated
                            ? 'bg-emerald-50 border-emerald-400'
                            : 'bg-slate-50 border-slate-300 hover:border-[#0047B3]'
                        }`}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5 text-[11px] font-mono">
                            <span className="font-bold text-[#0047B3]">{item.containerCode}</span>
                            <span className="text-slate-400">·</span>
                            <span className="text-slate-600">{item.stage}</span>
                          </div>
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {maskedName}
                          </div>
                          <div className="text-[11px] font-mono text-slate-600 tabular-nums">
                            {maskedSku} · {item.lotCode} ·{' '}
                            <span className="font-semibold text-slate-900">
                              {formatWeight(item.weighedKg, weightUnit, 3)}
                            </span>
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          {item.collated ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-emerald-600 text-white text-[11px] font-semibold">
                              <Check className="w-3.5 h-3.5" />
                              <span>Collated</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2.5 py-1.5 rounded bg-white border border-slate-300 text-slate-800 text-[11px] font-semibold">
                              Tap to Collate
                            </span>
                          )}
                          {item.collatedBy && (
                            <div className="text-[10px] font-mono text-slate-600 mt-1">
                              {item.collatedBy}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {isEditable && !canWeigh && (
                <div className="p-5 border border-slate-300 bg-slate-50 text-xs text-slate-700">
                  Batch completion &amp; yield submission requires{' '}
                  <span className="font-semibold text-slate-900">Weighing Operator, Supervisor, or Administrator</span> access.
                </div>
              )}

              {isEditable && canWeigh && (
                <div className="border border-slate-300 bg-white p-5 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <h2 className="text-base font-display font-semibold text-slate-900">
                        Step 4B · Record Reconciled Yield &amp; Deduct Lot Inventory
                      </h2>
                      <p className="text-xs text-slate-600 mt-1">
                        {allWeighed
                          ? 'All raw materials weighed. Tap a yield preset or fine-adjust actual net weight, then submit to QA.'
                          : 'Complete all ingredient weigh-outs in Step 2 before finalizing batch production.'}
                      </p>
                    </div>
                    {!allWeighed && (
                      <button
                        type="button"
                        onClick={() => setExecTab('terminal')}
                        className="touch-key px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded"
                      >
                        Go to Scale Weighing ({totalLots - weighedLots} left)
                      </button>
                    )}
                  </div>

                  {/* Touch Yield Entry */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                    <div className="lg:col-span-5 border border-slate-300 bg-slate-50 p-4">
                      <div className="text-xs text-slate-600">Actual Reconciled Yield</div>
                      <div className="mt-1 flex items-baseline gap-2">
                        <input
                          type="number"
                          step={weightUnit === 'g' ? '10' : '0.01'}
                          min="0"
                          value={actualYieldInput}
                          onChange={(e) => setActualYieldInput(e.target.value)}
                          className="w-40 bg-transparent font-mono tabular-nums text-4xl font-bold text-[#0047B3] focus:outline-none border-b border-slate-400 focus:border-[#0047B3] pb-1"
                        />
                        <span className="text-lg font-mono text-slate-600">{weightUnit}</span>
                      </div>
                      <div className="mt-2 text-xs font-mono text-slate-600">
                        Target {formatWeight(selectedBatch.targetBatchSizeKg, weightUnit, 2)} · Variance{' '}
                        {selectedBatch.targetBatchSizeKg > 0
                          ? (
                              (((displayToKg(Number(actualYieldInput) || 0, weightUnit)) -
                                selectedBatch.targetBatchSizeKg) /
                                selectedBatch.targetBatchSizeKg) *
                              100
                            ).toFixed(2)
                          : '0.00'}
                        %
                      </div>
                    </div>

                    <div className="lg:col-span-7 space-y-2.5">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                        <button
                          type="button"
                          onClick={() => setYieldPct(100)}
                          className="touch-key py-2.5 bg-white hover:bg-blue-50 border border-slate-300 rounded text-slate-900 font-semibold"
                        >
                          100% ({formatWeightNumber(selectedBatch.targetBatchSizeKg, weightUnit, 1)})
                        </button>
                        <button
                          type="button"
                          onClick={() => setYieldPct(selectedRecipe?.expectedYieldPct ?? 97)}
                          className="touch-key py-2.5 bg-blue-50 hover:bg-blue-100 border border-[#0047B3]/40 rounded text-[#0047B3] font-semibold"
                        >
                          Spec {selectedRecipe?.expectedYieldPct ?? 97}%
                        </button>
                        <button
                          type="button"
                          onClick={() => setYieldPct(95)}
                          className="touch-key py-2.5 bg-white hover:bg-blue-50 border border-slate-300 rounded text-slate-900 font-semibold"
                        >
                          95%
                        </button>
                        <button
                          type="button"
                          onClick={() => setYieldPct(90)}
                          className="touch-key py-2.5 bg-white hover:bg-blue-50 border border-slate-300 rounded text-slate-900 font-semibold"
                        >
                          90%
                        </button>
                      </div>

                      <div className="grid grid-cols-4 gap-2 text-xs font-mono">
                        {[-1.0, -0.1, 0.1, 1.0].map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => adjustYield(d)}
                            className="touch-key py-2.5 bg-white hover:bg-blue-50 border border-slate-300 rounded text-slate-900 font-semibold"
                          >
                            {d > 0 ? `+${formatWeight(d, weightUnit, 1)}` : formatWeight(d, weightUnit, 1)}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={!allWeighed || saving}
                    onClick={handleCompleteBatch}
                    className="touch-key w-full min-h-[56px] inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#059669] hover:bg-[#047857] border border-[#047857] rounded disabled:opacity-40"
                  >
                    <ClipboardCheck className="w-5 h-5" />
                    <span>
                      Complete Batch &amp; Submit to QA ({actualYieldInput} {weightUnit})
                    </span>
                  </button>
                </div>
              )}

              {selectedBatch.status === 'QA Review' && (
                <div className="p-5 border border-amber-300 bg-amber-50 space-y-4">
                  <div>
                    <h2 className="text-base font-display font-semibold text-slate-900">
                      Step 4 · {isTouchscreen ? 'Submitted to Quality Assurance' : 'QA Disposition & Dual-Signature Release'}
                    </h2>
                    <p className="text-xs text-slate-700 mt-0.5">
                      {isTouchscreen ? (
                        <>
                          Batch weigh-outs and yield have been recorded. Finished lot{' '}
                          <span className="font-mono font-semibold text-amber-800">
                            {selectedBatch.finishedLotCode}
                          </span>{' '}
                          is awaiting QA Officer review and release in the PC App.
                        </>
                      ) : (
                        <>
                          Lot inventory has been deducted. Verify weigh-outs and release finished lot{' '}
                          <span className="font-mono font-semibold text-amber-800">
                            {selectedBatch.finishedLotCode}
                          </span>.
                        </>
                      )}
                    </p>
                  </div>
                  {!isTouchscreen && (
                    canQaRelease ? (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <input
                          value={qaOfficer}
                          onChange={(e) => setQaOfficer(e.target.value)}
                          placeholder="Primary QA Officer"
                          className="touch-key px-3 py-2 text-xs bg-white border border-slate-300 rounded text-slate-900"
                        />
                        <select
                          value={qaSecondSigner}
                          onChange={(e) => {
                            const u = db.users.find((x) => x.name === e.target.value);
                            setQaSecondSigner(e.target.value);
                            if (u) setQaSecondRole(u.role);
                          }}
                          className="touch-key px-3 py-2 text-xs bg-white border border-slate-300 rounded text-slate-900"
                        >
                          {db.users
                            .filter((u) => u.name !== qaOfficer)
                            .map((u) => (
                              <option key={u.id} value={u.name}>
                                2nd Sig: {u.name} ({u.role})
                              </option>
                            ))}
                        </select>
                        <input
                          value={qaNotes}
                          onChange={(e) => setQaNotes(e.target.value)}
                          placeholder="Release notes (container seals, tote count)..."
                          className="touch-key sm:col-span-2 px-3 py-2 text-xs bg-white border border-slate-300 rounded text-slate-900 placeholder:text-slate-400"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-3">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleQaDecision('Rejected')}
                          className="touch-key px-5 py-3 text-xs font-semibold text-red-700 bg-red-50 border border-red-300 hover:bg-red-100 rounded"
                        >
                          Reject / Quarantine Lot
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleQaDecision('Released')}
                          className="touch-key px-6 py-3 text-sm font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded"
                        >
                          Approve &amp; Release Finished Lot
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="p-3 border border-amber-300 bg-white text-xs text-amber-900">
                      Finished lot QA release or rejection requires{' '}
                      <span className="font-semibold text-slate-900">QA Officer (Level 3)</span> or{' '}
                      <span className="font-semibold text-slate-900">Administrator (Level 4)</span> access.
                    </div>
                  ))}
                </div>
              )}

              {(selectedBatch.status === 'Released' ||
                selectedBatch.status === 'Rejected' ||
                selectedBatch.status === 'Cancelled') && (
                <div className="p-5 border border-slate-300 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1 text-xs">
                    <div className="text-sm font-display font-semibold text-slate-900">
                      Batch Execution Closed ({selectedBatch.status})
                    </div>
                    <div className="text-slate-600">
                      Finished Lot <span className="font-mono font-semibold text-slate-900">{selectedBatch.finishedLotCode}</span> ·
                      Yield{' '}
                      <span className="font-mono font-semibold text-emerald-700">
                        {selectedBatch.actualYieldKg !== undefined
                          ? `${formatWeight(selectedBatch.actualYieldKg, weightUnit, 2)} (${selectedBatch.yieldVariancePct?.toFixed(2)}%)`
                          : 'N/A'}
                      </span>
                      {selectedBatch.qaReleaseBy ? ` · Signed by ${selectedBatch.qaReleaseBy}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenBatchLabel}
                      className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded"
                    >
                      <Printer className="w-4 h-4" />
                      <span>Print Finished Label</span>
                    </button>
                    {!isTouchscreen && (
                      <button
                        type="button"
                        onClick={() => onOpenComplianceBmr(selectedBatch.id)}
                        className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded"
                      >
                        <FileText className="w-4 h-4" />
                        <span>Open BMR / COA</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      ) : (
        <div className="p-12 border border-slate-300 bg-white text-center text-sm text-slate-600 space-y-3">
          <div>
            {db.batches.length === 0
              ? 'No production batches created yet. Add raw materials, formulations, scales, and job orders in the PC App to start batching.'
              : 'No batches match the selected filter.'}
          </div>
          {!isTouchscreen && db.batches.length > 0 && (
            <button
              type="button"
              onClick={() => setStatusFilter('All')}
              className="touch-key px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded"
            >
              Show All Batches
            </button>
          )}
        </div>
      )}

      {/* Start New Batch Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-lg shadow-xl overflow-hidden max-w-3xl w-full max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between text-white">
              <h2 className="text-base font-display font-semibold text-white">
                Start Production Batch (Automated FEFO Lot Allocation)
              </h2>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="touch-key px-3 py-1.5 text-xs font-semibold text-blue-100 hover:text-white"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleStartBatch} className="p-6 overflow-y-auto space-y-5">
              {newError && (
                <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                  {newError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Master Formulation (Approved Only)
                  </label>
                  <select
                    value={newRecipeId}
                    onChange={(e) => {
                      const rec = db.recipes.find((r) => r.id === e.target.value);
                      setNewRecipeId(e.target.value);
                      if (rec) {
                        setNewBatchSizeInput(formatWeightPlain(rec.standardBatchSizeKg, weightUnit, 1));
                      }
                    }}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  >
                    {db.recipes.map((r) => (
                      <option key={r.id} value={r.id} disabled={r.status !== 'Approved'}>
                        {r.code} ({r.revision}) — {r.name} {r.status !== 'Approved' ? `[${r.status} - Locked]` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Link to Job Order (Optional)
                  </label>
                  <select
                    value={newJobOrderId}
                    onChange={(e) => setNewJobOrderId(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  >
                    <option value="">Standalone Batch (No Job Order)</option>
                    {db.jobOrders
                      .filter((j) => j.status === 'Open' || j.status === 'In Production')
                      .map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.jobNumber} — {j.recipeName} ({j.customerOrOrderRef})
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Target Batch Weight ({weightUnit})
                  </label>
                  <input
                    required
                    type="number"
                    step={weightUnit === 'g' ? '100' : '0.5'}
                    min="1"
                    value={newBatchSizeInput}
                    onChange={(e) => setNewBatchSizeInput(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Production Date
                  </label>
                  <input
                    required
                    type="date"
                    value={newDate}
                    onChange={(e) => setNewDate(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Weighing Station
                  </label>
                  <input
                    required
                    value={newLine}
                    onChange={(e) => setNewLine(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Lead Operator
                  </label>
                  <input
                    required
                    value={newOperator}
                    onChange={(e) => setNewOperator(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-6 py-2.5 border-y border-slate-200 text-xs">
                <label className="inline-flex items-center gap-2 text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newPreOp}
                    onChange={(e) => setNewPreOp(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 bg-white text-[#0047B3]"
                  />
                  <span>Pre-Op Sanitation Inspection Passed</span>
                </label>
                <label className="inline-flex items-center gap-2 text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newAllergenClean}
                    onChange={(e) => setNewAllergenClean(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 bg-white text-[#0047B3]"
                  />
                  <span>Allergen Changeover Swab Verified</span>
                </label>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-900 mb-2">
                  Live FEFO Lot Allocation Preview (Released Stock Only)
                </h3>
                <div className="border border-slate-300 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                        <th className="py-2 px-3">Ingredient</th>
                        <th className="py-2 px-3 text-right">Required</th>
                        <th className="py-2 px-3">FEFO Lot(s) Selected</th>
                        <th className="py-2 px-3 text-right">Stock Check</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {modalPreview.map((row) => (
                        <tr key={row.sku}>
                          <td className="py-2 px-3">
                            <span className="font-medium text-slate-900">{row.materialName}</span>
                            <span className="font-mono text-slate-500 ml-1.5">{row.sku}</span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">
                            {formatWeight(row.targetKg, weightUnit, 3)}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-700">
                            {row.picked.length > 0
                              ? row.picked
                                  .map(
                                    (p) =>
                                      `${p.lotCode} (${formatWeight(p.takeKg, weightUnit, 2)} · exp ${p.expiryDate})`
                                  )
                                  .join(', ')
                              : 'None eligible'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {row.shortfallKg > 0.01 ? (
                              <span className="text-red-700 font-semibold">
                                Short {formatWeight(row.shortfallKg, weightUnit, 2)}
                                {row.quarantineKg > 0
                                  ? ` (${formatWeight(row.quarantineKg, weightUnit, 1)} in Quarantine)`
                                  : ''}
                              </span>
                            ) : (
                              <span className="text-emerald-700 font-semibold">OK</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="touch-key px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:border-slate-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || modalHasShortfall}
                  className="touch-key inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded disabled:opacity-40"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{saving ? 'Allocating Lots...' : 'Reserve FEFO Lots & Start Batch'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <LabelPrintModal label={printLabel} onClose={() => setPrintLabel(null)} />
    </div>
  );
}
