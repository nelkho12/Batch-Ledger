import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Delete,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Lock,
  PackageCheck,
  PauseCircle,
  Play,
  Plus,
  Printer,
  Scale,
  Tablet,
  Unlock,
  X,
  XCircle
} from 'lucide-react';
import { api } from '../api/client';
import type {
  BatchRun,
  InterfaceMode,
  ManufacturingDatabase,
  TouchscreenUiSettings,
  WeightDisplayUnit,
  WorkstationUser
} from '../types';
import {
  displayToKg,
  formatWeight,
  formatWeightPlain,
  getMaterialStockSummary
} from '../utils/calculations';
import { hasPermission } from '../utils/permissions';
import { LabelPrintModal, type PrintableLabelData } from './LabelPrintModal';
import { StatusLabel } from './StatusLabel';
import { WeighingTerminal } from './WeighingTerminal';

interface BatchingViewProps {
  db: ManufacturingDatabase;
  activeUser: WorkstationUser;
  interfaceMode?: InterfaceMode;
  touchSettings?: TouchscreenUiSettings;
  onRequestSwitchUser: (badgeBarcode: string) => void;
  initialSelectedBatchId?: string | null;
  onClearInitialBatch?: () => void;
  newBatchPreset?: { recipeId: string; batchSizeKg: number } | null;
  onClearPreset: () => void;
  onRefresh: () => Promise<void>;
  onOpenComplianceBmr: (batchId: string) => void;
  onOpenJobOrder?: (jobOrderId: string) => void;
  onLaunchTouchscreen?: (batchId: string) => void;
}

type ExecStepTab = 'picking' | 'terminal';

export function BatchingView({
  db,
  activeUser,
  interfaceMode = 'touchscreen',
  touchSettings,
  onRequestSwitchUser,
  initialSelectedBatchId,
  onClearInitialBatch,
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
  const canJobDispatch = hasPermission(activeUser, 'action:jobDispatch');
  const canWeigh = hasPermission(activeUser, 'action:weigh');
  const defaultActiveBatch =
    db.batches.find((b) => b.status === 'In Progress' || b.status === 'Planned') ??
    db.batches[0];

  const [selectedBatchId, setSelectedBatchId] = useState<string>(
    initialSelectedBatchId ?? defaultActiveBatch?.id ?? ''
  );
  const [statusFilter, setStatusFilter] = useState<'Active' | 'Released' | 'All'>('Active');
  const [actionError, setActionError] = useState<string | null>(null);
  const [finishNotice, setFinishNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [extraBatches, setExtraBatches] = useState<BatchRun[]>([]);
  const [batchesHasMore, setBatchesHasMore] = useState<boolean>(
    db.pagination?.batches?.hasMore ?? false
  );
  const [batchesCursor, setBatchesCursor] = useState<string | null>(
    db.pagination?.batches?.nextCursor ?? null
  );
  const [loadingMoreBatches, setLoadingMoreBatches] = useState(false);

  const [execTab, setExecTab] = useState<ExecStepTab>('terminal');
  const [standaloneScaleMode, setStandaloneScaleMode] = useState(false);
  const [printLabel, setPrintLabel] = useState<PrintableLabelData | null>(null);

  // Touchscreen Finish Job Order Password Authorization Modal
  const [finishAuthModalOpen, setFinishAuthModalOpen] = useState(false);
  const [finishAuthUserId, setFinishAuthUserId] = useState('');
  const [finishAuthPassword, setFinishAuthPassword] = useState('');
  const [finishAuthShowPassword, setFinishAuthShowPassword] = useState(false);
  const [finishAuthError, setFinishAuthError] = useState<string | null>(null);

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
        } else {
          setStatusFilter('Active');
        }
        setExecTab('terminal');
      }
      onClearInitialBatch?.();
    }
  }, [initialSelectedBatchId, db.batches, onClearInitialBatch]);

  useEffect(() => {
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
      return allBatches.filter((b) => {
        if (b.status === 'In Progress' || b.status === 'Planned') return true;
        if (b.status === 'QA Review') {
          if (!isTouchscreen) return true;
          const jo = b.jobOrderId ? db.jobOrders.find((j) => j.id === b.jobOrderId) : undefined;
          return !jo || (jo.status !== 'Completed' && jo.status !== 'Cancelled');
        }
        return false;
      });
    }
    if (statusFilter === 'Released') {
      return allBatches.filter((b) => b.status === 'Released');
    }
    return allBatches;
  }, [allBatches, db.jobOrders, isTouchscreen, statusFilter]);

  const selectedBatch: BatchRun | undefined = isTouchscreen
    ? filteredBatches.find((b) => b.id === selectedBatchId) ?? filteredBatches[0]
    : allBatches.find((b) => b.id === selectedBatchId) ?? filteredBatches[0] ?? allBatches[0];

  const selectedRecipe = db.recipes.find((r) => r.id === selectedBatch?.recipeId);
  const isConfidentialMasked =
    Boolean(selectedRecipe?.confidential) && activeUser.role === 'Weighing Operator';

  useEffect(() => {
    if (!selectedBatch) return;
    setActionError(null);
    setFinishAuthModalOpen(false);
    setFinishAuthPassword('');
    setFinishAuthError(null);
  }, [selectedBatch?.id]);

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

  // Derived progress counts for the 2-step workflow
  const pickingItems = selectedBatch?.pickingItems ?? [];
  const pickedCount = pickingItems.filter((p) => p.picked).length;
  const totalLots =
    selectedBatch?.allocations.reduce((sum, a) => sum + a.lotsUsed.length, 0) ?? 0;
  const weighedLots =
    selectedBatch?.allocations.reduce(
      (sum, a) => sum + a.lotsUsed.filter((l) => l.verified).length,
      0
    ) ?? 0;
  const weighedSumKg =
    selectedBatch?.allocations.reduce(
      (sum, a) =>
        sum +
        a.lotsUsed.reduce((s, l) => s + (l.actualWeighedKg ?? l.allocatedKg), 0),
      0
    ) ?? 0;
  const allWeighed = totalLots > 0 && weighedLots === totalLots;
  const isEditable =
    selectedBatch?.status === 'In Progress' || selectedBatch?.status === 'Planned';

  const linkedJobOrder = selectedBatch?.jobOrderId
    ? db.jobOrders.find((j) => j.id === selectedBatch.jobOrderId)
    : undefined;
  const isJobOrderOnHold = linkedJobOrder?.status === 'On Hold';
  const joActiveBatches = useMemo(() => {
    if (!linkedJobOrder) return [];
    return allBatches.filter(
      (b) => b.jobOrderId === linkedJobOrder.id && b.status !== 'Cancelled'
    );
  }, [allBatches, linkedJobOrder]);
  const otherNotDoneJoBatches = selectedBatch
    ? joActiveBatches.filter(
        (b) =>
          b.id !== selectedBatch.id &&
          b.status !== 'QA Review' &&
          b.status !== 'Released'
      )
    : [];
  const otherUnfinishedJoBatches = selectedBatch
    ? joActiveBatches.filter(
        (b) =>
          b.id !== selectedBatch.id &&
          (b.status === 'In Progress' || b.status === 'Planned')
      )
    : [];
  const isLastUnfinishedInJo =
    Boolean(linkedJobOrder) &&
    linkedJobOrder?.status !== 'Completed' &&
    linkedJobOrder?.status !== 'Cancelled' &&
    otherNotDoneJoBatches.length === 0;
  const canFulfillAlreadyWeighedJo =
    Boolean(selectedBatch) &&
    selectedBatch?.status === 'QA Review' &&
    isLastUnfinishedInJo &&
    (canWeigh || canJobDispatch);
  const canFinishNow = Boolean(selectedBatch) && canWeigh && allWeighed && isEditable;
  const shouldShowFinishBar =
    !isJobOrderOnHold && (canFinishNow || canFulfillAlreadyWeighedJo);

  const nextQueuedBatch = useMemo(() => {
    if (!selectedBatch) return undefined;
    if (!isJobOrderOnHold && otherUnfinishedJoBatches.length > 0) {
      return otherUnfinishedJoBatches[0];
    }
    return allBatches.find((b) => {
      if (b.id === selectedBatch.id) return false;
      if (selectedBatch.jobOrderId && b.jobOrderId === selectedBatch.jobOrderId) return false;
      if (b.status !== 'In Progress' && b.status !== 'Planned') return false;
      if (b.jobOrderId) {
        const jo = db.jobOrders.find((j) => j.id === b.jobOrderId);
        if (
          jo &&
          (jo.status === 'Completed' || jo.status === 'Cancelled' || jo.status === 'On Hold')
        ) {
          return false;
        }
      }
      return true;
    });
  }, [allBatches, db.jobOrders, isJobOrderOnHold, otherUnfinishedJoBatches, selectedBatch]);

  const authorizedFinishUsers = useMemo(() => {
    return db.users
      .filter(
        (u) => hasPermission(u, 'action:weigh') || hasPermission(u, 'action:jobDispatch')
      )
      .slice()
      .sort((a, b) => {
        if (a.id === activeUser.id && a.hasPin) return -1;
        if (b.id === activeUser.id && b.hasPin) return 1;
        if (Boolean(a.hasPin) !== Boolean(b.hasPin)) return a.hasPin ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [db.users, activeUser.id]);

  const openFinishAuthPrompt = () => {
    if (!selectedBatch) return;
    const preferred =
      authorizedFinishUsers.find((u) => u.id === activeUser.id && u.hasPin) ??
      authorizedFinishUsers.find((u) => u.hasPin) ??
      authorizedFinishUsers[0];
    setFinishAuthUserId(preferred?.id ?? activeUser.id);
    setFinishAuthPassword('');
    setFinishAuthShowPassword(false);
    setFinishAuthError(null);
    setFinishAuthModalOpen(true);
  };

  const executeFinishAndAdvance = async (auth?: {
    authUserId: string;
    authPassword: string;
  }) => {
    if (!selectedBatch) return;
    setActionError(null);
    setFinishNotice(null);
    if (auth) {
      setFinishAuthError(null);
    }
    setSaving(true);
    try {
      let fulfilled = false;
      let nextBatchId: string | null = nextQueuedBatch?.id ?? null;

      if (canFinishNow) {
        const result = await api.completeBatch(selectedBatch.id, {
          actualYieldKg:
            weighedSumKg > 0
              ? Math.round(weighedSumKg * 1000) / 1000
              : selectedBatch.targetBatchSizeKg,
          operator: activeUser.name,
          fulfillJobOrder: isLastUnfinishedInJo,
          ...(auth
            ? {
                requireAuthPassword: true,
                authUserId: auth.authUserId,
                authPassword: auth.authPassword
              }
            : {})
        });
        fulfilled = Boolean(result.jobOrderFulfilled);
        nextBatchId = result.nextBatchId ?? nextBatchId;
      } else if (canFulfillAlreadyWeighedJo && linkedJobOrder) {
        const result = await api.fulfillJobOrder(linkedJobOrder.id, {
          operator: activeUser.name,
          ...(auth
            ? {
                requireAuthPassword: true,
                authUserId: auth.authUserId,
                authPassword: auth.authPassword
              }
            : {})
        });
        fulfilled = true;
        nextBatchId = result.nextBatchId ?? nextBatchId;
      }

      setFinishAuthModalOpen(false);
      setFinishAuthPassword('');
      setFinishAuthShowPassword(false);
      setFinishAuthError(null);

      await onRefresh();

      const nextBatchLabel = nextBatchId
        ? allBatches.find((b) => b.id === nextBatchId)
        : undefined;

      if (nextBatchId) {
        setStandaloneScaleMode(false);
        setSelectedBatchId(nextBatchId);
        setExecTab('terminal');
        setFinishNotice(
          fulfilled && linkedJobOrder
            ? `Job Order ${linkedJobOrder.jobNumber} fulfilled — moved to next job order${
                nextBatchLabel?.jobNumber
                  ? ` (${nextBatchLabel.jobNumber} · ${nextBatchLabel.batchNumber})`
                  : nextBatchLabel
                  ? ` (${nextBatchLabel.batchNumber})`
                  : ''
              }.`
            : `Batch ${selectedBatch.batchNumber} finished — moved to ${
                nextBatchLabel ? nextBatchLabel.batchNumber : 'next batch'
              }.`
        );
      } else {
        setSelectedBatchId('');
        if (isTouchscreen) {
          setStandaloneScaleMode(true);
        }
        setFinishNotice(
          fulfilled && linkedJobOrder
            ? `Job Order ${linkedJobOrder.jobNumber} fulfilled! No more active job orders queued.`
            : `Batch ${selectedBatch.batchNumber} finished! No more active batches queued.`
        );
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to finish and fulfill job order.';
      if (auth) {
        setFinishAuthError(message);
      } else {
        setActionError(message);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitFinishAuth = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = finishAuthPassword.trim();
    if (!trimmed) {
      setFinishAuthError('Password / PIN is required to proceed.');
      return;
    }
    void executeFinishAndAdvance({
      authUserId: finishAuthUserId || activeUser.id,
      authPassword: trimmed
    });
  };

  const renderFinishBanner = () => {
    if (!selectedBatch || !shouldShowFinishBar) return null;
    const isFulfillAction = isLastUnfinishedInJo;
    return (
      <div className="p-4 border-2 border-emerald-600 bg-emerald-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded">
        <div className="space-y-0.5 text-xs text-emerald-950 min-w-0">
          <div className="text-sm font-display font-bold text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              {isFulfillAction && linkedJobOrder
                ? `Job Order ${linkedJobOrder.jobNumber} Done — Ready to Finish`
                : `All ${totalLots} Ingredients Weighed — Ready to Finish`}
            </span>
          </div>
          <p className="text-emerald-800">
            {canFinishNow
              ? `Weighed total ${formatWeight(weighedSumKg, weightUnit, 2)}. Press Finish to deduct stock${
                  isFulfillAction && linkedJobOrder
                    ? `, fulfill ${linkedJobOrder.jobNumber},`
                    : ''
                } and ${nextQueuedBatch ? 'go to the next job order.' : 'complete the queue.'}`
              : `Press Finish to mark ${linkedJobOrder?.jobNumber ?? 'this job order'} fulfilled and ${
                  nextQueuedBatch ? 'go to the next job order.' : 'clear the active queue.'
                }`}
          </p>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => {
            if (isTouchscreen) {
              openFinishAuthPrompt();
            } else {
              void executeFinishAndAdvance();
            }
          }}
          className="touch-key min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#059669] hover:bg-[#047857] border border-emerald-800 rounded whitespace-nowrap shrink-0 shadow-sm disabled:opacity-50"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            {saving
              ? 'Finishing...'
              : isFulfillAction
              ? nextQueuedBatch
                ? 'Finish & Next Job Order'
                : 'Finish & Fulfill Job Order'
              : nextQueuedBatch
              ? 'Finish Batch & Next'
              : 'Finish Batch'}
          </span>
          {!saving && nextQueuedBatch && <ArrowRight className="w-4 h-4 shrink-0" />}
        </button>
      </div>
    );
  };

  const renderHoldBanner = () => {
    if (!isJobOrderOnHold || !linkedJobOrder) return null;
    return (
      <div className="p-4 border-2 border-red-600 bg-red-50 flex items-start gap-3 rounded">
        <PauseCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
        <div className="space-y-0.5 text-xs text-red-950 min-w-0">
          <div className="text-sm font-display font-bold text-red-800">
            JOB ORDER ON HOLD — Weighing Paused ({linkedJobOrder.jobNumber})
          </div>
          <div className="text-red-900">
            {linkedJobOrder.holdReason
              ? `Reason: ${linkedJobOrder.holdReason}`
              : 'This job order has been paused from the PC App due to an urgent hold.'}
          </div>
          <div className="font-mono text-[11px] text-red-700">
            {linkedJobOrder.heldBy ? `Held by ${linkedJobOrder.heldBy}` : 'On Hold'}
            {linkedJobOrder.heldAt
              ? ` · ${linkedJobOrder.heldAt.slice(0, 19).replace('T', ' ')}`
              : ''}
            {' · '}Release the hold from the PC App to resume weighing.
          </div>
        </div>
      </div>
    );
  };

  const showBatchSelector =
    !isTouchscreen || !touchSettings ? true : touchSettings.showBatchSelector;
  const showStageAndPick =
    !isTouchscreen || !touchSettings ? true : touchSettings.showStageAndPick;
  const effectiveExecTab: ExecStepTab =
    isTouchscreen && !showStageAndPick ? 'terminal' : execTab;

  return (
    <div className="space-y-4">
      {finishNotice && (
        <div className="px-4 py-3 border border-emerald-400 bg-emerald-50 text-xs font-medium text-emerald-900 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{finishNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setFinishNotice(null)}
            className="text-emerald-800 hover:text-emerald-950 font-semibold whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Compact Touch Batch Selector Bar */}
      {showBatchSelector && (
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
                <div className="font-semibold leading-tight">Free-Weigh Scale</div>
                <div
                  className={`text-[11px] font-mono ${
                    standaloneScaleMode || !selectedBatch ? 'text-blue-100' : 'text-slate-500'
                  }`}
                >
                  Indicator Mode
                </div>
              </div>
            </button>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {filteredBatches.map((batch) => {
              const active = (!isTouchscreen || !standaloneScaleMode) && selectedBatch?.id === batch.id;
              const cardJo = batch.jobOrderId
                ? db.jobOrders.find((j) => j.id === batch.jobOrderId)
                : undefined;
              const cardOnHold = cardJo?.status === 'On Hold';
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
                    setExecTab('terminal');
                  }}
                  className={`touch-key px-3.5 py-2 text-xs rounded border text-left transition-colors ${
                    cardOnHold
                      ? active
                        ? 'bg-red-50 border-red-600 text-slate-900 ring-1 ring-red-600'
                        : 'bg-red-50/70 border-red-300 text-slate-900 hover:border-red-500'
                      : active
                      ? 'bg-blue-50 border-[#0047B3] text-slate-900 ring-1 ring-[#0047B3]'
                      : 'bg-slate-50 border-slate-300 text-slate-800 hover:border-slate-500'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-900">{batch.batchNumber}</span>
                    {cardOnHold ? (
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold text-red-700">
                        <PauseCircle className="w-3 h-3" />
                        <span>ON HOLD</span>
                      </span>
                    ) : (
                      <span className="font-mono text-[11px] font-semibold text-[#0047B3]">
                        {bDone}/{bTotal}
                      </span>
                    )}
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
      )}

      {/* Unified Touchscreen Scale Indicator & Batch Weighing Terminal */}
      {isTouchscreen && (standaloneScaleMode || !selectedBatch) ? (
        <WeighingTerminal
          db={db}
          batch={null}
          activeUser={activeUser}
          interfaceMode="touchscreen"
          touchSettings={touchSettings}
          onSelectBatch={(id) => {
            setStandaloneScaleMode(false);
            setSelectedBatchId(id);
          }}
          onRequestSwitchUser={onRequestSwitchUser}
          onRefresh={onRefresh}
          onOpenLabel={(lbl) => setPrintLabel(lbl)}
          statusBanner={
            !selectedBatch
              ? db.batches.length === 0
                ? 'No production batches queued — unified touchscreen scale weight indicator is ready for Free-Weigh / Check-Weigh.'
                : 'No active batches in queue — unified touchscreen scale weight indicator is ready for Free-Weigh / Check-Weigh.'
              : 'Free-Weigh Scale Indicator Mode active — tap any batch card above to resume recipe weighing.'
          }
        />
      ) : selectedBatch && isTouchscreen && !showStageAndPick ? (
        <div className="space-y-4">
          {actionError && (
            <div className="px-5 py-3 bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{actionError}</span>
            </div>
          )}

          {renderHoldBanner()}

          {renderFinishBanner()}

          {selectedBatch.status === 'QA Review' && !shouldShowFinishBar && (
            <div className="p-4 border border-amber-300 bg-amber-50 text-xs text-amber-900">
              <span className="font-semibold text-slate-900">Weigh-out complete — awaiting QA Sign-Off.</span>{' '}
              Finished lot <span className="font-mono font-semibold">{selectedBatch.finishedLotCode}</span> is queued for QA release.
            </div>
          )}

          <WeighingTerminal
            db={db}
            batch={selectedBatch}
            activeUser={activeUser}
            interfaceMode="touchscreen"
            touchSettings={touchSettings}
            onSelectBatch={(id) => setSelectedBatchId(id)}
            onRequestSwitchUser={onRequestSwitchUser}
            onRefresh={onRefresh}
            onOpenLabel={(lbl) => setPrintLabel(lbl)}
          />

          {renderFinishBanner()}
        </div>
      ) : selectedBatch ? (
        <section className="border border-slate-300 bg-white divide-y divide-slate-200">
          {/* Streamlined Batch Context Header + 2-Step Touch Stepper */}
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

            {/* 2-Step Touch Execution Stepper */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setExecTab('picking')}
                className={`touch-key px-3.5 py-2.5 rounded border text-left transition-colors flex items-center justify-between gap-2 ${
                  effectiveExecTab === 'picking'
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
                      effectiveExecTab === 'picking' ? 'text-blue-100' : 'text-slate-600'
                    }`}
                  >
                    {pickedCount}/{pickingItems.length} lots staged
                  </div>
                </div>
                {pickingItems.length > 0 && pickedCount === pickingItems.length && (
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      effectiveExecTab === 'picking' ? 'text-white' : 'text-emerald-600'
                    }`}
                  />
                )}
              </button>

              <button
                type="button"
                onClick={() => setExecTab('terminal')}
                className={`touch-key px-3.5 py-2.5 rounded border text-left transition-colors flex items-center justify-between gap-2 ${
                  effectiveExecTab === 'terminal'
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
                      effectiveExecTab === 'terminal' ? 'text-blue-100' : 'text-slate-600'
                    }`}
                  >
                    {weighedLots}/{totalLots} weighed
                  </div>
                </div>
                {allWeighed && (
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      effectiveExecTab === 'terminal' ? 'text-white' : 'text-emerald-600'
                    }`}
                  />
                )}
              </button>
            </div>
          </div>

          {actionError && (
            <div className="px-5 py-3 bg-red-50 border-y border-red-200 text-xs text-red-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{actionError}</span>
            </div>
          )}

          {/* STEP 1: Multi-Stage Picking & Completeness Check */}
          {effectiveExecTab === 'picking' && (
            <div className="p-5 space-y-4">
              {renderHoldBanner()}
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
                  {isEditable && canWeigh && !isJobOrderOnHold && (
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
                    disabled={saving || !isEditable || !canWeigh || isJobOrderOnHold}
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
          {effectiveExecTab === 'terminal' && (
            <div className="p-4 sm:p-5 space-y-4">
              {renderHoldBanner()}
              {selectedBatch.status === 'QA Review' && !shouldShowFinishBar && (
                <div className="p-4 border border-amber-300 bg-amber-50 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-amber-900">
                    <span className="font-semibold text-slate-900">Weigh-out complete — awaiting QA Sign-Off.</span>{' '}
                    Finished lot <span className="font-mono font-semibold">{selectedBatch.finishedLotCode}</span> is queued for QA release.
                  </div>
                  {!isTouchscreen && (
                    <button
                      type="button"
                      onClick={() => onOpenComplianceBmr(selectedBatch.id)}
                      className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded"
                    >
                      <span>Open BMR / COA</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}

              {renderFinishBanner()}

              <WeighingTerminal
                db={db}
                batch={selectedBatch}
                activeUser={activeUser}
                interfaceMode={interfaceMode}
                touchSettings={isTouchscreen ? touchSettings : undefined}
                onSelectBatch={(id) => setSelectedBatchId(id)}
                onRequestSwitchUser={onRequestSwitchUser}
                onRefresh={onRefresh}
                onOpenLabel={(lbl) => setPrintLabel(lbl)}
              />

              {renderFinishBanner()}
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

      {/* Password Authorization Pop-up for Finishing Job Order / Batch in Touchscreen App */}
      {finishAuthModalOpen && selectedBatch && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="finish-jo-auth-title"
        >
          <div className="bg-white border border-slate-300 rounded-lg shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-[#0047B3] border-b border-[#003380] flex items-center justify-between text-white">
              <div className="flex items-center gap-2 min-w-0">
                <KeyRound className="w-4 h-4 shrink-0" />
                <h3
                  id="finish-jo-auth-title"
                  className="text-sm font-display font-bold truncate"
                >
                  {isLastUnfinishedInJo
                    ? 'Password Required to Finish Job Order'
                    : 'Password Required to Finish Batch'}
                </h3>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setFinishAuthModalOpen(false);
                  setFinishAuthPassword('');
                  setFinishAuthError(null);
                }}
                aria-label="Close finish authorization dialog"
                className="p-1 text-blue-100 hover:text-white rounded disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitFinishAuth} className="p-5 space-y-4 text-xs">
              <div className="p-3 bg-emerald-50 border border-emerald-300 rounded text-emerald-950 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-emerald-900">
                    {linkedJobOrder ? linkedJobOrder.jobNumber : selectedBatch.batchNumber}
                  </span>
                  <span className="font-mono font-semibold text-emerald-800">
                    {formatWeight(
                      weighedSumKg > 0 ? weighedSumKg : selectedBatch.targetBatchSizeKg,
                      weightUnit,
                      2
                    )}
                  </span>
                </div>
                <div className="font-semibold text-slate-900 truncate">
                  {selectedBatch.recipeName}
                </div>
                <div className="text-[11px] font-mono text-emerald-800">
                  Batch {selectedBatch.batchNumber}
                  {isLastUnfinishedInJo && linkedJobOrder
                    ? ` · Marks ${linkedJobOrder.jobNumber} Completed`
                    : ''}
                </div>
              </div>

              <div>
                <label
                  htmlFor="finish-auth-user"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Authorizing User
                </label>
                <select
                  id="finish-auth-user"
                  value={finishAuthUserId}
                  onChange={(e) => {
                    setFinishAuthUserId(e.target.value);
                    setFinishAuthError(null);
                  }}
                  className="touch-key w-full px-3 py-2 bg-white border border-slate-300 rounded text-slate-900 font-medium"
                >
                  {authorizedFinishUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role}){u.hasPin ? '' : ' — No PIN set'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="finish-auth-password"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Password / Terminal PIN
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    id="finish-auth-password"
                    type={finishAuthShowPassword ? 'text' : 'password'}
                    autoFocus
                    autoComplete="off"
                    value={finishAuthPassword}
                    onChange={(e) => {
                      setFinishAuthPassword(e.target.value);
                      setFinishAuthError(null);
                    }}
                    placeholder="Enter password or PIN..."
                    className="touch-key w-full pl-9 pr-10 py-2 font-mono text-sm bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-[#0047B3]"
                  />
                  <button
                    type="button"
                    onClick={() => setFinishAuthShowPassword((v) => !v)}
                    aria-label={finishAuthShowPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-2.5 p-1 text-slate-500 hover:text-slate-800"
                  >
                    {finishAuthShowPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>

                {/* Compact Touch PIN Keypad */}
                <div className="mt-2 grid grid-cols-6 gap-1.5 font-mono text-xs font-semibold">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((digit) => (
                    <button
                      key={digit}
                      type="button"
                      onClick={() => {
                        setFinishAuthPassword((prev) =>
                          prev.length >= 24 ? prev : prev + digit
                        );
                        setFinishAuthError(null);
                      }}
                      className="py-2 bg-slate-100 hover:bg-blue-50 border border-slate-300 rounded text-slate-900 active:scale-[0.97]"
                    >
                      {digit}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setFinishAuthPassword((prev) => prev.slice(0, -1));
                      setFinishAuthError(null);
                    }}
                    aria-label="Backspace password"
                    className="py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-slate-700 flex items-center justify-center"
                  >
                    <Delete className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFinishAuthPassword('');
                      setFinishAuthError(null);
                    }}
                    className="py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-slate-700 text-[11px]"
                  >
                    CLR
                  </button>
                </div>
              </div>

              {finishAuthError && (
                <div className="p-2.5 bg-red-50 border border-red-300 rounded text-red-800 font-medium">
                  {finishAuthError}
                </div>
              )}

              <div className="pt-1 flex items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setFinishAuthModalOpen(false);
                    setFinishAuthPassword('');
                    setFinishAuthError(null);
                  }}
                  className="touch-key px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !finishAuthPassword.trim()}
                  className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] border border-emerald-800 rounded disabled:opacity-40"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>{saving ? 'Verifying...' : 'Authorize & Finish'}</span>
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
