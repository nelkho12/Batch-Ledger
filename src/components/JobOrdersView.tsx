import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, ChevronDown, Download, Eye, EyeOff, Lock, PauseCircle, Play, PlayCircle, Plus, Printer, Search, X } from 'lucide-react';
import { api } from '../api/client';
import type {
  JobOrder,
  JobOrderPriority,
  JobOrderStatus,
  ManufacturingDatabase,
  ProductionEventLog,
  WorkstationUser
} from '../types';
import {
  computePackBreakdown,
  displayToKg,
  downloadCsv,
  formatKg,
  formatPackingSize,
  formatWeight,
  formatWeightNumber,
  getMaterialStockSummary,
  kgToDisplay
} from '../utils/calculations';
import { hasPermission } from '../utils/permissions';
import { StatusLabel } from './StatusLabel';

interface JobOrdersViewProps {
  db: ManufacturingDatabase;
  activeUser: WorkstationUser;
  initialSelectedId?: string | null;
  onRefresh: () => Promise<void>;
  onOpenBatch: (batchId: string) => void;
}

export function JobOrdersView({
  db,
  activeUser,
  initialSelectedId,
  onRefresh,
  onOpenBatch
}: JobOrdersViewProps) {
  const weightUnit = db.systemSettings?.weightUnit ?? 'kg';
  const canDispatch = hasPermission(activeUser, 'action:jobDispatch');
  const canHoldJobOrder = hasPermission(activeUser, 'action:jobHold');
  const [selectedId, setSelectedId] = useState<string>(
    initialSelectedId ?? db.jobOrders[0]?.id ?? ''
  );
  const [statusFilter, setStatusFilter] = useState<'All' | JobOrderStatus>('All');
  const [joSearch, setJoSearch] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Paginated Job Orders + lazy-loaded eventLogs subcollection state
  const [extraJobOrders, setExtraJobOrders] = useState<JobOrder[]>([]);
  const [joHasMore, setJoHasMore] = useState<boolean>(db.pagination?.jobOrders?.hasMore ?? false);
  const [joCursor, setJoCursor] = useState<string | null>(
    db.pagination?.jobOrders?.nextCursor ?? null
  );
  const [loadingMoreJo, setLoadingMoreJo] = useState(false);
  const [eventsByJo, setEventsByJo] = useState<
    Record<string, { items: ProductionEventLog[]; hasMore: boolean; nextCursor: string | null }>
  >({});
  const [loadingEvents, setLoadingEvents] = useState(false);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const firstApprovedRecipe = db.recipes.find((r) => r.status === 'Approved') ?? db.recipes[0];
  const [joRecipeId, setJoRecipeId] = useState(firstApprovedRecipe?.id ?? '');
  const [joRecipeQuery, setJoRecipeQuery] = useState('');
  const [joRecipeMenuOpen, setJoRecipeMenuOpen] = useState(false);
  const [joRecipeHighlightIdx, setJoRecipeHighlightIdx] = useState(0);
  const joRecipePickerRef = useRef<HTMLDivElement | null>(null);
  const [joOrderRef, setJoOrderRef] = useState('');
  const [joPriority, setJoPriority] = useState<JobOrderPriority>('Standard');
  const [joTargetQty, setJoTargetQty] = useState(() => String(kgToDisplay(500, weightUnit)));
  const [joBatchLimit, setJoBatchLimit] = useState(() =>
    String(kgToDisplay(firstApprovedRecipe?.standardBatchSizeKg ?? 250, weightUnit))
  );
  const offsetLocalDate = (daysAhead: number) => {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const [joScheduledDate, setJoScheduledDate] = useState(() => offsetLocalDate(0));
  const [joDueDate, setJoDueDate] = useState(() => offsetLocalDate(7));
  const [joValidUntil, setJoValidUntil] = useState(() => offsetLocalDate(30));
  const [joAutoCancelExpired, setJoAutoCancelExpired] = useState(true);
  const [joLine, setJoLine] = useState('Station 01 - Micro & Bench Scales');
  const [joSupervisor, setJoSupervisor] = useState('R. Chen');
  const [joNotes, setJoNotes] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  const [showSpawnModal, setShowSpawnModal] = useState(false);
  const [spawnSizeKg, setSpawnSizeKg] = useState('250');
  const [spawnOperator, setSpawnOperator] = useState('R. Chen');
  const [spawnLine, setSpawnLine] = useState('Station 01 - Micro & Bench Scales');
  const [spawnPreOp, setSpawnPreOp] = useState(true);
  const [spawnAllergenClean, setSpawnAllergenClean] = useState(true);
  const [spawnError, setSpawnError] = useState<string | null>(null);

  const [showHoldModal, setShowHoldModal] = useState(false);
  const [holdReason, setHoldReason] = useState('');
  const [holdError, setHoldError] = useState<string | null>(null);

  const [showFulfillModal, setShowFulfillModal] = useState(false);
  const [fulfillAuthUserId, setFulfillAuthUserId] = useState('');
  const [fulfillAuthPassword, setFulfillAuthPassword] = useState('');
  const [fulfillShowPassword, setFulfillShowPassword] = useState(false);
  const [fulfillError, setFulfillError] = useState<string | null>(null);

  useEffect(() => {
    if (initialSelectedId) {
      setSelectedId(initialSelectedId);
    }
  }, [initialSelectedId]);

  useEffect(() => {
    setJoHasMore(db.pagination?.jobOrders?.hasMore ?? false);
    setJoCursor(db.pagination?.jobOrders?.nextCursor ?? null);
  }, [db.pagination?.jobOrders?.hasMore, db.pagination?.jobOrders?.nextCursor]);

  useEffect(() => {
    if (!joRecipeMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (joRecipePickerRef.current && !joRecipePickerRef.current.contains(e.target as Node)) {
        setJoRecipeMenuOpen(false);
        setJoRecipeQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [joRecipeMenuOpen]);

  const selectedJoRecipe = useMemo(
    () => db.recipes.find((r) => r.id === joRecipeId),
    [db.recipes, joRecipeId]
  );

  const joRecipeFilteredList = useMemo(() => {
    const trimmed = joRecipeQuery.trim().toLowerCase();
    if (trimmed.length < 3) return db.recipes;
    return db.recipes.filter(
      (r) =>
        r.code.toLowerCase().includes(trimmed) ||
        r.name.toLowerCase().includes(trimmed) ||
        r.revision.toLowerCase().includes(trimmed) ||
        r.category.toLowerCase().includes(trimmed)
    );
  }, [db.recipes, joRecipeQuery]);

  const formatRecipeOptionLabel = (r: ManufacturingDatabase['recipes'][number]) =>
    `${r.code} (${r.revision}) — ${r.name}`;

  const allJobOrders = useMemo(() => {
    const map = new Map<string, JobOrder>();
    for (const jo of db.jobOrders) map.set(jo.id, jo);
    for (const jo of extraJobOrders) {
      if (!map.has(jo.id)) map.set(jo.id, jo);
    }
    return Array.from(map.values());
  }, [db.jobOrders, extraJobOrders]);

  const filteredJobOrders = useMemo(() => {
    const q = joSearch.trim().toLowerCase();
    return allJobOrders
      .filter((jo) => (statusFilter === 'All' ? true : jo.status === statusFilter))
      .filter((jo) => {
        if (!q) return true;
        return (
          jo.jobNumber.toLowerCase().includes(q) ||
          jo.recipeName.toLowerCase().includes(q) ||
          jo.recipeCode.toLowerCase().includes(q) ||
          jo.customerOrOrderRef.toLowerCase().includes(q) ||
          jo.productionLine.toLowerCase().includes(q)
        );
      });
  }, [allJobOrders, statusFilter, joSearch]);

  const selectedJo =
    allJobOrders.find((jo) => jo.id === selectedId) ?? filteredJobOrders[0] ?? allJobOrders[0];

  useEffect(() => {
    if (!selectedJo?.id) return;
    let cancelled = false;
    setLoadingEvents(true);
    api
      .getJobOrderEvents(selectedJo.id, { limit: 25 })
      .then((res) => {
        if (cancelled) return;
        setEventsByJo((prev) => ({
          ...prev,
          [selectedJo.id]: {
            items: res.items,
            hasMore: res.hasMore,
            nextCursor: res.nextCursor
          }
        }));
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingEvents(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedJo?.id]);

  const selectedJoEvents = useMemo(() => {
    if (!selectedJo) return [];
    const fetched = eventsByJo[selectedJo.id]?.items ?? [];
    const map = new Map<string, ProductionEventLog>();
    for (const evt of selectedJo.eventLogs ?? []) map.set(evt.id, evt);
    for (const evt of fetched) {
      if (!map.has(evt.id)) map.set(evt.id, evt);
    }
    return Array.from(map.values()).sort((a, b) =>
      (b.timestamp || '').localeCompare(a.timestamp || '')
    );
  }, [selectedJo, eventsByJo]);

  const selectedJoEventsMeta = selectedJo ? eventsByJo[selectedJo.id] : undefined;

  const handleLoadMoreJobOrders = async () => {
    if (!joCursor || loadingMoreJo) return;
    setLoadingMoreJo(true);
    try {
      const page = await api.getJobOrdersPage({
        status: statusFilter === 'All' ? undefined : statusFilter,
        limit: 25,
        cursor: joCursor
      });
      setExtraJobOrders((prev) => [...prev, ...page.items]);
      setJoHasMore(page.hasMore);
      setJoCursor(page.nextCursor);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load more job orders.');
    } finally {
      setLoadingMoreJo(false);
    }
  };

  const handleLoadMoreEvents = async () => {
    if (!selectedJo || !selectedJoEventsMeta?.nextCursor || loadingEvents) return;
    setLoadingEvents(true);
    try {
      const page = await api.getJobOrderEvents(selectedJo.id, {
        limit: 25,
        cursor: selectedJoEventsMeta.nextCursor
      });
      setEventsByJo((prev) => {
        const cur = prev[selectedJo.id]?.items ?? [];
        const existingIds = new Set(cur.map((e) => e.id));
        const merged = [...cur, ...page.items.filter((e) => !existingIds.has(e.id))];
        return {
          ...prev,
          [selectedJo.id]: {
            items: merged,
            hasMore: page.hasMore,
            nextCursor: page.nextCursor
          }
        };
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load more events.');
    } finally {
      setLoadingEvents(false);
    }
  };

  const linkedBatches = useMemo(() => {
    if (!selectedJo) return [];
    return db.batches.filter((b) => b.jobOrderId === selectedJo.id);
  }, [db.batches, selectedJo]);

  const activeLinkedBatches = linkedBatches.filter((b) => b.status !== 'Cancelled');
  const batchedMassKg = activeLinkedBatches.reduce((s, b) => s + b.targetBatchSizeKg, 0);
  const releasedYieldKg = activeLinkedBatches
    .filter((b) => b.status === 'Released')
    .reduce((s, b) => s + (b.actualYieldKg ?? 0), 0);
  const remainingToBatchKg = selectedJo
    ? Math.max(0, Math.round((selectedJo.targetTotalQtyKg - batchedMassKg) * 1000) / 1000)
    : 0;

  const spawnPreview = useMemo(() => {
    if (!selectedJo) return [];
    const recipe = db.recipes.find((r) => r.id === selectedJo.recipeId);
    const sizeKg = displayToKg(Number(spawnSizeKg) || 0, weightUnit);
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
        packBreakdown: computePackBreakdown(targetKg, mat?.bagWeightKg, mat?.packingUnit),
        picked,
        shortfallKg: Math.max(0, rem)
      };
    });
  }, [db.recipes, db.materials, db.lots, selectedJo, spawnSizeKg, weightUnit]);

  const joPackPlan = useMemo(() => {
    if (!selectedJo) return [];
    const recipe = db.recipes.find((r) => r.id === selectedJo.recipeId);
    if (!recipe) return [];
    return recipe.ingredients.map((ing) => {
      const mat = db.materials.find((m) => m.id === ing.materialId);
      const targetKg = Math.round(((selectedJo.targetTotalQtyKg * ing.percentage) / 100) * 1000) / 1000;
      const packBreakdown = computePackBreakdown(targetKg, mat?.bagWeightKg, mat?.packingUnit);
      const packSizeLabel = formatPackingSize(mat?.bagWeightKg, mat?.packingUnit, weightUnit);
      const weighTargetKg = packBreakdown ? packBreakdown.remainderKg : targetKg;
      const suggestedScale =
        weighTargetKg > 0
          ? db.scales.find((s) => weighTargetKg >= s.minKg && weighTargetKg <= s.maxKg) ??
            db.scales[db.scales.length - 1]
          : undefined;
      return {
        materialId: ing.materialId,
        sku: mat?.sku ?? '',
        materialName: mat?.name ?? ing.materialId,
        targetKg,
        packSizeLabel,
        packBreakdown,
        suggestedScaleName: suggestedScale?.name
      };
    });
  }, [db.recipes, db.materials, db.scales, selectedJo, weightUnit]);

  const spawnHasShortfall = false;

  const handleCreateJobOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    const chosenRecipe = db.recipes.find((r) => r.id === joRecipeId);
    if (!chosenRecipe || chosenRecipe.status !== 'Approved') {
      setCreateError('Select an Approved master formulation from the list.');
      return;
    }
    setSaving(true);
    try {
      const created = await api.createJobOrder({
        recipeId: joRecipeId,
        customerOrOrderRef: joOrderRef,
        priority: joPriority,
        targetTotalQtyKg: displayToKg(Number(joTargetQty), weightUnit),
        batchSizeLimitKg: displayToKg(Number(joBatchLimit), weightUnit),
        scheduledDate: joScheduledDate,
        dueDate: joDueDate,
        validUntil: joValidUntil || undefined,
        autoCancelExpired: joAutoCancelExpired,
        productionLine: joLine,
        supervisor: joSupervisor,
        notes: joNotes
      });
      await onRefresh();
      setSelectedId(created.id);
      setShowCreateModal(false);
      setJoOrderRef('');
      setJoNotes('');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create job order.');
    } finally {
      setSaving(false);
    }
  };

  const openSpawnModal = () => {
    if (!selectedJo) return;
    const nextQty =
      remainingToBatchKg > 0
        ? Math.min(selectedJo.batchSizeLimitKg, remainingToBatchKg)
        : selectedJo.batchSizeLimitKg;
    setSpawnSizeKg(String(kgToDisplay(nextQty, weightUnit)));
    setSpawnOperator(selectedJo.supervisor);
    setSpawnLine(selectedJo.productionLine);
    setSpawnError(null);
    setShowSpawnModal(true);
  };

  const handleSpawnBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedJo) return;
    setSpawnError(null);
    setSaving(true);
    try {
      const result = await api.spawnBatchFromJobOrder(selectedJo.id, {
        batchSizeKg: displayToKg(Number(spawnSizeKg), weightUnit),
        leadOperator: spawnOperator,
        productionLine: spawnLine,
        plannedDate: selectedJo.scheduledDate,
        preOpSanitationPassed: spawnPreOp,
        allergenCleanVerified: spawnAllergenClean
      });
      await onRefresh();
      setShowSpawnModal(false);
      onOpenBatch(result.batch.id);
    } catch (err) {
      setSpawnError(err instanceof Error ? err.message : 'Failed to spawn batch from job order.');
    } finally {
      setSaving(false);
    }
  };

  const authorizedFulfillUsers = useMemo(
    () =>
      db.users.filter(
        (u) => hasPermission(u, 'action:weigh') || hasPermission(u, 'action:jobDispatch')
      ),
    [db.users]
  );

  const openFulfillModal = () => {
    const preferred =
      authorizedFulfillUsers.find((u) => u.id === activeUser.id && u.hasPin) ??
      authorizedFulfillUsers.find((u) => u.hasPin) ??
      authorizedFulfillUsers[0];
    setFulfillAuthUserId(preferred?.id ?? activeUser.id);
    setFulfillAuthPassword('');
    setFulfillShowPassword(false);
    setFulfillError(null);
    setShowFulfillModal(true);
  };

  const handleCompleteJobOrder = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedJo) return;
    if (!fulfillAuthPassword.trim()) {
      setFulfillError('Enter your password or terminal PIN to sign off and fulfill this job order.');
      return;
    }
    setFulfillError(null);
    setActionError(null);
    setSaving(true);
    try {
      const result = await api.fulfillJobOrder(selectedJo.id, {
        operator: activeUser.name,
        notes: 'Production job order fulfilled and finished after batch weighing verification.',
        authUserId: fulfillAuthUserId,
        authPassword: fulfillAuthPassword.trim()
      });
      setShowFulfillModal(false);
      setFulfillAuthPassword('');
      await onRefresh();
      if (result.nextJobOrderId) {
        setSelectedId(result.nextJobOrderId);
      }
    } catch (err) {
      setFulfillError(err instanceof Error ? err.message : 'Failed to fulfill job order.');
    } finally {
      setSaving(false);
    }
  };

  const openHoldModal = () => {
    setHoldReason('');
    setHoldError(null);
    setShowHoldModal(true);
  };

  const handleHoldJobOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedJo) return;
    setHoldError(null);
    setActionError(null);
    setSaving(true);
    try {
      await api.holdJobOrder(selectedJo.id, {
        action: 'hold',
        reason: holdReason.trim() || undefined,
        operator: activeUser.name
      });
      await onRefresh();
      setShowHoldModal(false);
      setHoldReason('');
    } catch (err) {
      setHoldError(err instanceof Error ? err.message : 'Failed to place job order on hold.');
    } finally {
      setSaving(false);
    }
  };

  const handleResumeJobOrder = async () => {
    if (!selectedJo) return;
    setActionError(null);
    setSaving(true);
    try {
      await api.holdJobOrder(selectedJo.id, {
        action: 'resume',
        operator: activeUser.name
      });
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to resume job order.');
    } finally {
      setSaving(false);
    }
  };

  const exportJobOrderLogCsv = () => {
    if (!selectedJo) return;
    downloadCsv(
      `${selectedJo.jobNumber}-batching-records.csv`,
      ['Timestamp', 'Job Order', 'Batch #', 'Phase', 'Action', 'Details', 'Operator', 'Status'],
      selectedJoEvents.map((evt) => [
        evt.timestamp,
        selectedJo.jobNumber,
        evt.batchNumber,
        evt.phase,
        evt.action,
        evt.details,
        evt.operator,
        evt.status
      ])
    );
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Job Order Queue */}
        <aside className="no-print lg:col-span-4 border border-slate-300 bg-white">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-100">
            <div>
              <h2 className="text-sm font-display font-semibold text-slate-900">Production Job Orders</h2>
              <p className="text-xs text-slate-600">{allJobOrders.length} work orders loaded</p>
            </div>
            {canDispatch && (
              <button
                type="button"
                onClick={() => {
                  setCreateError(null);
                  setJoSupervisor(activeUser.name);
                  const rec = db.recipes.find((r) => r.id === joRecipeId) ?? firstApprovedRecipe;
                  if (rec && rec.id !== joRecipeId) setJoRecipeId(rec.id);
                  setJoRecipeQuery('');
                  setJoRecipeMenuOpen(false);
                  setJoTargetQty(String(kgToDisplay(500, weightUnit)));
                  setJoBatchLimit(String(kgToDisplay(rec?.standardBatchSizeKg ?? 250, weightUnit)));
                  setShowCreateModal(true);
                }}
                className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Job Order</span>
              </button>
            )}
          </div>

          <div className="p-2.5 border-b border-slate-200 bg-slate-50 space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={joSearch}
                onChange={(e) => setJoSearch(e.target.value)}
                placeholder="Search job #, recipe, PO, line..."
                className="touch-key w-full pl-8 pr-8 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0047B3]"
              />
              {joSearch && (
                <button
                  type="button"
                  onClick={() => setJoSearch('')}
                  aria-label="Clear job order search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(['All', 'Open', 'In Production', 'On Hold', 'Completed'] as const).map((st) => {
                const count =
                  st === 'All'
                    ? allJobOrders.length
                    : allJobOrders.filter((jo) => jo.status === st).length;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`touch-key px-2.5 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap tabular-nums ${
                      statusFilter === st
                        ? 'bg-[#0047B3] text-white'
                        : st === 'On Hold' && count > 0
                        ? 'text-red-800 bg-red-50 border border-red-300 hover:bg-red-100'
                        : 'text-slate-700 bg-white border border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {st} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          <ul className="divide-y divide-slate-200 max-h-[680px] overflow-y-auto">
            {filteredJobOrders.map((jo) => {
              const active = selectedJo?.id === jo.id;
              const joBatches = db.batches.filter(
                (b) => b.jobOrderId === jo.id && b.status !== 'Cancelled'
              );
              const batchedKg = joBatches.reduce((s, b) => s + b.targetBatchSizeKg, 0);
              return (
                <li key={jo.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(jo.id)}
                    className={`touch-key w-full text-left p-4 transition-colors ${
                      jo.status === 'In Production'
                        ? 'blink-in-production'
                        : active
                        ? 'bg-blue-50'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[#0047B3]">
                        {jo.jobNumber}
                      </span>
                      <StatusLabel status={jo.status} textClassName="text-sm" />
                    </div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">{jo.recipeName}</div>
                    <div className="mt-1 text-xs text-slate-600 truncate">
                      {jo.customerOrOrderRef}
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs font-mono tabular-nums text-slate-700">
                      <span>
                        {formatWeightNumber(batchedKg, weightUnit, 0)} / {formatWeight(jo.targetTotalQtyKg, weightUnit, 0)} batched
                      </span>
                      <span>
                        {jo.validUntil ? `Valid ${jo.validUntil}` : `${joBatches.length} batch${joBatches.length === 1 ? '' : 'es'}`}
                      </span>
                    </div>
                  </button>
                </li>
              );
            })}
            {filteredJobOrders.length === 0 && (
              <li className="p-8 text-center text-xs text-slate-500 space-y-2">
                <div>No job orders match your current filter.</div>
                {(statusFilter !== 'All' || joSearch.trim() !== '') && (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('All');
                      setJoSearch('');
                    }}
                    className="touch-key px-3 py-1.5 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded"
                  >
                    Clear Filters
                  </button>
                )}
              </li>
            )}
          </ul>
          {joHasMore && (
            <div className="p-3 border-t border-slate-200 bg-slate-50 text-center">
              <button
                type="button"
                disabled={loadingMoreJo}
                onClick={() => void handleLoadMoreJobOrders()}
                className="touch-key w-full px-3 py-2 text-xs font-semibold text-[#0047B3] bg-white border border-slate-300 hover:border-[#0047B3] rounded disabled:opacity-50"
              >
                {loadingMoreJo ? 'Loading...' : 'Load More Job Orders'}
              </button>
            </div>
          )}
        </aside>

        {/* Right Job Order Detail */}
        {selectedJo ? (
          <section className="print-only-full lg:col-span-8 border border-slate-300 bg-white divide-y divide-slate-200">
            <div className="p-6 bg-slate-100">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="font-mono font-semibold text-[#0047B3]">
                    {selectedJo.jobNumber}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedJo.priority} Priority</span>
                  <span aria-hidden="true">·</span>
                  <StatusLabel status={selectedJo.status} />
                </div>
                <h1 className="mt-1.5 text-xl font-display font-bold text-slate-900">
                  {selectedJo.recipeName}
                </h1>
                <p className="mt-1 text-xs text-slate-600">
                  {selectedJo.customerOrOrderRef} · {selectedJo.recipeCode} ({selectedJo.recipeRevision}) ·
                  Supervisor: {selectedJo.supervisor}
                </p>
              </div>

              <div className="no-print mt-4 pt-3.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={exportJobOrderLogCsv}
                    className="touch-key h-9 inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Log</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="touch-key h-9 inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap shrink-0"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(selectedJo.status === 'Open' || selectedJo.status === 'In Production') && (
                    <button
                      type="button"
                      disabled={saving || !canHoldJobOrder}
                      onClick={openHoldModal}
                      title={
                        canHoldJobOrder
                          ? 'Place this job order on urgent hold before or during weighing'
                          : 'Enable "Hold / Resume Job Orders" in Users & Access for this user ID'
                      }
                      className="touch-key h-9 inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-300 hover:bg-red-100 rounded whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <PauseCircle className="w-3.5 h-3.5" />
                      <span>Hold Job Order</span>
                    </button>
                  )}
                  {selectedJo.status === 'On Hold' && (
                    <button
                      type="button"
                      disabled={saving || !canHoldJobOrder}
                      onClick={() => void handleResumeJobOrder()}
                      title={
                        canHoldJobOrder
                          ? 'Release hold and resume this job order'
                          : 'Enable "Hold / Resume Job Orders" in Users & Access for this user ID'
                      }
                      className="touch-key h-9 inline-flex items-center justify-center gap-1.5 px-4 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <PlayCircle className="w-3.5 h-3.5" />
                      <span>{saving ? 'Resuming...' : 'Resume Job Order'}</span>
                    </button>
                  )}
                  {canDispatch &&
                    selectedJo.status !== 'Completed' &&
                    selectedJo.status !== 'Cancelled' &&
                    selectedJo.status !== 'On Hold' && (
                      <button
                        type="button"
                        onClick={openSpawnModal}
                        className="touch-key h-9 inline-flex items-center justify-center gap-1.5 px-4 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded whitespace-nowrap shrink-0"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>
                          {remainingToBatchKg > 0
                            ? `Send Batch to Floor (${formatWeight(Math.min(selectedJo.batchSizeLimitKg, remainingToBatchKg), weightUnit, 0)})`
                            : 'Spawn Additional Batch'}
                        </span>
                      </button>
                    )}
                  {!canDispatch &&
                    selectedJo.status !== 'Completed' &&
                    selectedJo.status !== 'Cancelled' &&
                    selectedJo.status !== 'On Hold' && (
                      <span className="h-9 inline-flex items-center px-3 text-xs text-slate-600 border border-slate-300 bg-white rounded whitespace-nowrap">
                        Dispatch: Supervisor / Admin only
                      </span>
                    )}
                </div>
              </div>
            </div>

            {selectedJo.status === 'On Hold' && (
              <div className="px-6 py-4 bg-red-50 border-y border-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs text-red-950">
                  <PauseCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="text-sm font-display font-bold text-red-800">
                      JOB ORDER ON HOLD — Batch Dispatch &amp; Weighing Paused
                    </div>
                    <div className="text-red-900">
                      {selectedJo.holdReason
                        ? `Reason: ${selectedJo.holdReason}`
                        : 'Paused for urgent hold — operator weighing is locked until resumed.'}
                    </div>
                    <div className="font-mono text-[11px] text-red-700">
                      {selectedJo.heldBy ? `Held by ${selectedJo.heldBy}` : 'On Hold'}
                      {selectedJo.heldAt
                        ? ` · ${selectedJo.heldAt.slice(0, 19).replace('T', ' ')}`
                        : ''}
                      {selectedJo.previousStatus
                        ? ` · Previous status: ${selectedJo.previousStatus}`
                        : ''}
                    </div>
                  </div>
                </div>
                {!canHoldJobOrder && (
                  <span className="px-3 py-1.5 text-[11px] font-medium text-red-800 bg-white border border-red-300 rounded shrink-0">
                    Hold release requires Hold / Resume Job Orders access in Users &amp; Access.
                  </span>
                )}
              </div>
            )}

            {actionError && (
              <div className="px-6 py-3 bg-red-50 text-xs text-red-800">{actionError}</div>
            )}

            {/* Production Progress Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-slate-200 text-xs">
              <div className="p-4">
                <div className="text-slate-600">Order Target Qty</div>
                <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
                  {formatKg(selectedJo.targetTotalQtyKg, 2, weightUnit)}
                </div>
                <div className="text-slate-500 mt-0.5 font-mono">
                  Max {formatKg(selectedJo.batchSizeLimitKg, 0, weightUnit)} / batch
                </div>
              </div>
              <div className="p-4">
                <div className="text-slate-600">Dispatched to Batching</div>
                <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-[#0047B3]">
                  {formatKg(batchedMassKg, 2, weightUnit)}
                </div>
                <div className="text-slate-500 mt-0.5 font-mono">
                  {remainingToBatchKg > 0
                    ? `${formatKg(remainingToBatchKg, 2, weightUnit)} unbatched`
                    : '100% dispatched'}
                </div>
              </div>
              <div className="p-4">
                <div className="text-slate-600">Released Finished Yield</div>
                <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-emerald-700">
                  {formatKg(releasedYieldKg, 2, weightUnit)}
                </div>
                <div className="text-slate-500 mt-0.5">
                  {activeLinkedBatches.filter((b) => b.status === 'Released').length} of{' '}
                  {activeLinkedBatches.length} batches released
                </div>
              </div>
              <div className="p-4">
                <div className="text-slate-600">Due &amp; Validity Window</div>
                <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
                  {selectedJo.dueDate}
                </div>
                <div className="text-slate-500 mt-0.5 font-mono">
                  {selectedJo.validUntil
                    ? `Valid til ${selectedJo.validUntil}${selectedJo.autoCancelExpired ? ' (Auto-cancel)' : ''}`
                    : selectedJo.productionLine}
                </div>
              </div>
            </div>

            {/* Auto-Detected Ingredient Packing Breakdown */}
            {joPackPlan.length > 0 && (
              <div className="p-6 space-y-3 border-b border-slate-200">
                <div>
                  <h2 className="text-sm font-display font-semibold text-slate-900">
                    Ingredient Pack-Size Plan
                  </h2>
                  <p className="text-xs text-slate-600">
                    Auto-detected full packs plus scale-weighed balance based on each raw material&apos;s registered packing size
                  </p>
                </div>
                <div className="overflow-x-auto border border-slate-300">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-200 text-slate-600 font-semibold">
                        <th className="py-2.5 px-4">Ingredient</th>
                        <th className="py-2.5 px-4">Pack Size</th>
                        <th className="py-2.5 px-4 text-right">Total Required</th>
                        <th className="py-2.5 px-4">Auto-Detected Split</th>
                        <th className="py-2.5 px-4">Scale Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {joPackPlan.map((item) => {
                        const pb = item.packBreakdown;
                        return (
                          <tr key={item.materialId} className="hover:bg-blue-50/40">
                            <td className="py-2.5 px-4">
                              <div className="font-medium text-slate-900">{item.materialName}</div>
                              <div className="font-mono text-[11px] text-slate-500">{item.sku}</div>
                            </td>
                            <td className="py-2.5 px-4 font-mono text-slate-700">
                              {item.packSizeLabel ?? '—'}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {formatWeight(item.targetKg, weightUnit, 2)}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-slate-800">
                              {pb?.hasFullPacks ? (
                                <span className="inline-flex flex-wrap items-center gap-1.5">
                                  <span className="px-2 py-0.5 rounded bg-blue-50 border border-[#0047B3]/30 text-[#0047B3] font-semibold">
                                    {pb.fullPacks} × {formatWeight(pb.packSizeKg, weightUnit, 2)} {pb.unitLabel}
                                  </span>
                                  {pb.remainderKg > 0 && (
                                    <span className="text-slate-700">
                                      + {formatWeight(pb.remainderKg, weightUnit, 2)} balance
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className="text-slate-500">Weigh full qty on scale</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-slate-600">
                              {pb?.isExactMultiple
                                ? 'No balance weigh needed'
                                : item.suggestedScaleName
                                ? `${formatWeight(pb ? pb.remainderKg : item.targetKg, weightUnit, 2)} · ${item.suggestedScaleName}`
                                : formatWeight(pb ? pb.remainderKg : item.targetKg, weightUnit, 2)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Linked Batch Runs */}
            <div className="p-6 space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-display font-semibold text-slate-900">
                    Linked Production Batch Runs
                  </h2>
                  <p className="text-xs text-slate-600">
                    Individual weighed batch runs spawned from {selectedJo.jobNumber}
                  </p>
                </div>
                {canDispatch &&
                  selectedJo.status !== 'Completed' &&
                  selectedJo.status !== 'Cancelled' &&
                  selectedJo.status !== 'On Hold' &&
                  activeLinkedBatches.length > 0 &&
                  activeLinkedBatches.every(
                    (b) => b.status === 'QA Review' || b.status === 'Released'
                  ) && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={openFulfillModal}
                      className="no-print touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded whitespace-nowrap disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {saving ? 'Finishing...' : 'Finish & Fulfill Job Order'}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
              </div>

              {linkedBatches.length === 0 ? (
                <div className="p-6 border border-slate-200 bg-slate-50 text-center text-xs text-slate-600">
                  No batches dispatched yet. Tap &ldquo;Send Batch to Floor&rdquo; to prepare the weighing list and start Batch 1.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-300">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-200 text-slate-600 font-semibold">
                        <th className="py-3 px-4 whitespace-nowrap">Sequence &amp; Batch #</th>
                        <th className="py-3 px-4 whitespace-nowrap">Finished Lot</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Target</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Actual Yield</th>
                        <th className="py-3 px-4 whitespace-nowrap">Steps Recorded</th>
                        <th className="py-3 px-4 whitespace-nowrap">Status</th>
                        <th className="no-print py-3 px-4 text-right whitespace-nowrap">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {linkedBatches.map((b) => {
                        const totalSteps = b.stepRecords?.length ?? 0;
                        const doneSteps =
                          b.stepRecords?.filter((s) => s.status === 'Completed').length ?? 0;
                        return (
                          <tr key={b.id} className="hover:bg-blue-50/40">
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="font-mono font-semibold text-slate-900">
                                {b.batchNumber}
                              </div>
                              <div className="text-slate-500 mt-0.5">
                                {b.batchSequenceLabel ?? 'Batch Run'} · {b.leadOperator}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono text-slate-800 whitespace-nowrap">
                              {b.finishedLotCode}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                              {formatKg(b.targetBatchSizeKg, 2, weightUnit)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                              {b.actualYieldKg !== undefined
                                ? formatKg(b.actualYieldKg, 2, weightUnit)
                                : 'In Progress'}
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {doneSteps} / {totalSteps} SOP steps
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <StatusLabel status={b.status} />
                            </td>
                            <td className="no-print py-3 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => onOpenBatch(b.id)}
                                className="touch-key inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded whitespace-nowrap"
                              >
                                <span>Open Scale</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Unified Event Log */}
            <div className="p-6 space-y-3">
              <div>
                <h2 className="text-sm font-display font-semibold text-slate-900">
                  Recorded Production Steps &amp; Batching Event Log
                </h2>
                <p className="text-xs text-slate-600">
                  Chronological audit trail of every job dispatch, weigh-out verification, SOP step, scale check, and QA sign-off
                </p>
              </div>

              <div className="overflow-x-auto border border-slate-300">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-3 px-4 whitespace-nowrap">Timestamp</th>
                      <th className="py-3 px-4 whitespace-nowrap">Batch #</th>
                      <th className="py-3 px-4 whitespace-nowrap">Phase</th>
                      <th className="py-3 px-4 whitespace-nowrap">Step / Action Recorded</th>
                      <th className="py-3 px-4 whitespace-nowrap">Operator</th>
                      <th className="py-3 px-4 whitespace-nowrap">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 align-top">
                    {selectedJoEvents.map((evt) => (
                      <tr key={evt.id} className="hover:bg-blue-50/40">
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {evt.timestamp.slice(0, 19).replace('T', ' ')}
                        </td>
                        <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {evt.batchNumber}
                        </td>
                        <td className="py-3 px-4 text-slate-700 whitespace-nowrap">{evt.phase}</td>
                        <td className="py-3 px-4 min-w-[240px] leading-relaxed">
                          <div className="font-semibold text-slate-900">{evt.action}</div>
                          <div className="text-slate-600 mt-0.5">{evt.details}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                          {evt.operator}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <StatusLabel status={evt.status} />
                        </td>
                      </tr>
                    ))}
                    {selectedJoEvents.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-6 px-4 text-center text-xs text-slate-500">
                          {loadingEvents ? 'Loading production events...' : 'No production events logged yet.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {selectedJoEventsMeta?.hasMore && (
                <div className="no-print flex justify-center pt-1">
                  <button
                    type="button"
                    disabled={loadingEvents}
                    onClick={() => void handleLoadMoreEvents()}
                    className="touch-key px-4 py-2 text-xs font-semibold text-[#0047B3] bg-white border border-slate-300 hover:border-[#0047B3] rounded disabled:opacity-50"
                  >
                    {loadingEvents ? 'Loading...' : 'Load Older Production Events'}
                  </button>
                </div>
              )}
            </div>
          </section>
        ) : (
          <div className="lg:col-span-8 p-12 border border-slate-300 bg-white text-center text-sm text-slate-500">
            Select or create a production job order to dispatch batches and record every step.
          </div>
        )}
      </div>

      {/* Create Job Order Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-lg max-w-xl w-full max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b-2 border-[#003380] bg-[#0047B3] text-white flex items-center justify-between">
              <h2 className="text-base font-display font-semibold text-white">
                Create Production Job Order
              </h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="touch-key px-3 py-1.5 text-xs font-medium text-blue-100 hover:text-white"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleCreateJobOrder} className="p-6 overflow-y-auto space-y-4">
              {createError && (
                <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                  {createError}
                </div>
              )}

              <div ref={joRecipePickerRef} className="relative">
                <label
                  htmlFor="jo-recipe-combobox"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Master Formulation (Approved Only)
                </label>
                <div className="relative flex items-center">
                  <Search className="w-4 h-4 text-slate-400 pointer-events-none absolute left-3" />
                  <input
                    id="jo-recipe-combobox"
                    type="text"
                    role="combobox"
                    aria-expanded={joRecipeMenuOpen}
                    aria-autocomplete="list"
                    aria-controls="jo-recipe-listbox"
                    value={
                      joRecipeMenuOpen
                        ? joRecipeQuery
                        : selectedJoRecipe
                          ? formatRecipeOptionLabel(selectedJoRecipe)
                          : ''
                    }
                    onFocus={() => {
                      setJoRecipeMenuOpen(true);
                      setJoRecipeQuery('');
                      setJoRecipeHighlightIdx(0);
                    }}
                    onChange={(e) => {
                      setJoRecipeMenuOpen(true);
                      setJoRecipeQuery(e.target.value);
                      setJoRecipeHighlightIdx(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setJoRecipeMenuOpen(false);
                        setJoRecipeQuery('');
                        return;
                      }
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        if (!joRecipeMenuOpen) {
                          setJoRecipeMenuOpen(true);
                          return;
                        }
                        setJoRecipeHighlightIdx((prev) =>
                          joRecipeFilteredList.length === 0
                            ? 0
                            : (prev + 1) % joRecipeFilteredList.length
                        );
                        return;
                      }
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        if (!joRecipeMenuOpen) {
                          setJoRecipeMenuOpen(true);
                          return;
                        }
                        setJoRecipeHighlightIdx((prev) =>
                          joRecipeFilteredList.length === 0
                            ? 0
                            : (prev - 1 + joRecipeFilteredList.length) % joRecipeFilteredList.length
                        );
                        return;
                      }
                      if (e.key === 'Enter' && joRecipeMenuOpen) {
                        const target = joRecipeFilteredList[joRecipeHighlightIdx];
                        if (target && target.status === 'Approved') {
                          e.preventDefault();
                          setJoRecipeId(target.id);
                          setJoBatchLimit(String(kgToDisplay(target.standardBatchSizeKg, weightUnit)));
                          setJoRecipeMenuOpen(false);
                          setJoRecipeQuery('');
                        }
                      }
                    }}
                    placeholder={
                      selectedJoRecipe
                        ? `Search 3+ letters (current: ${selectedJoRecipe.code})`
                        : 'Type 3+ letters or pick from list...'
                    }
                    className="touch-key w-full pl-9 pr-16 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0047B3]"
                  />
                  <div className="absolute right-1.5 flex items-center gap-0.5">
                    {joRecipeMenuOpen && joRecipeQuery.length > 0 && (
                      <button
                        type="button"
                        aria-label="Clear search"
                        onClick={() => {
                          setJoRecipeQuery('');
                          setJoRecipeHighlightIdx(0);
                        }}
                        className="p-1.5 text-slate-400 hover:text-slate-700 rounded"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={joRecipeMenuOpen ? 'Close formulation list' : 'Open formulation list'}
                      onClick={() => {
                        setJoRecipeMenuOpen((open) => !open);
                        setJoRecipeQuery('');
                        setJoRecipeHighlightIdx(0);
                      }}
                      className="p-1.5 text-slate-500 hover:text-slate-800 rounded"
                    >
                      <ChevronDown
                        className={`w-4 h-4 transition-transform ${joRecipeMenuOpen ? 'rotate-180' : ''}`}
                      />
                    </button>
                  </div>
                </div>

                {joRecipeMenuOpen && (
                  <div
                    id="jo-recipe-listbox"
                    role="listbox"
                    className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-slate-300 rounded shadow-lg overflow-hidden"
                  >
                    <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px] text-slate-600">
                      <span>
                        {joRecipeQuery.trim().length >= 3
                          ? `Showing ${joRecipeFilteredList.length} matching "${joRecipeQuery.trim()}"`
                          : `Showing all ${db.recipes.length} formulations · type 3+ letters to filter`}
                      </span>
                      {selectedJoRecipe && (
                        <span className="font-mono text-[#0047B3] font-semibold">
                          Selected: {selectedJoRecipe.code}
                        </span>
                      )}
                    </div>
                    <ul className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                      {joRecipeFilteredList.length === 0 ? (
                        <li className="px-3 py-4 text-center text-xs text-slate-500">
                          No formulations match &ldquo;{joRecipeQuery.trim()}&rdquo;.
                        </li>
                      ) : (
                        joRecipeFilteredList.map((r, idx) => {
                          const isApproved = r.status === 'Approved';
                          const isSelected = r.id === joRecipeId;
                          const isHighlighted = idx === joRecipeHighlightIdx;
                          return (
                            <li key={r.id}>
                              <button
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                disabled={!isApproved}
                                onMouseEnter={() => setJoRecipeHighlightIdx(idx)}
                                onClick={() => {
                                  setJoRecipeId(r.id);
                                  setJoBatchLimit(String(kgToDisplay(r.standardBatchSizeKg, weightUnit)));
                                  setJoRecipeMenuOpen(false);
                                  setJoRecipeQuery('');
                                }}
                                className={`w-full px-3 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                                  !isApproved
                                    ? 'bg-slate-50 text-slate-400 cursor-not-allowed'
                                    : isSelected
                                      ? 'bg-blue-50 text-[#0047B3] font-semibold'
                                      : isHighlighted
                                        ? 'bg-slate-100 text-slate-900'
                                        : 'bg-white text-slate-900 hover:bg-blue-50/50'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-medium">
                                    <span className="font-mono font-semibold">{r.code}</span>{' '}
                                    <span className="font-mono text-[11px] opacity-80">({r.revision})</span>{' '}
                                    — {r.name}
                                  </div>
                                  <div className="text-[11px] opacity-75 mt-0.5">
                                    {r.category} · Std {formatKg(r.standardBatchSizeKg, 0, weightUnit)}
                                  </div>
                                </div>
                                <span
                                  className={`shrink-0 text-[11px] font-mono px-1.5 py-0.5 rounded border ${
                                    isApproved
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : 'bg-slate-100 text-slate-500 border-slate-200'
                                  }`}
                                >
                                  {isApproved ? 'Approved' : `${r.status} · Locked`}
                                </span>
                              </button>
                            </li>
                          );
                        })
                      )}
                    </ul>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Customer PO / Production Reference
                  </label>
                  <input
                    required
                    value={joOrderRef}
                    onChange={(e) => setJoOrderRef(e.target.value)}
                    placeholder="e.g., PO-10420 (Whole Foods West)"
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
                  <select
                    value={joPriority}
                    onChange={(e) => setJoPriority(e.target.value as JobOrderPriority)}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  >
                    <option value="Standard">Standard</option>
                    <option value="Rush">Rush</option>
                    <option value="Scheduled">Scheduled</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Total Order Qty ({weightUnit})
                  </label>
                  <input
                    required
                    type="number"
                    step="any"
                    min="1"
                    value={joTargetQty}
                    onChange={(e) => setJoTargetQty(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Max Batch Size ({weightUnit})
                  </label>
                  <input
                    required
                    type="number"
                    step="any"
                    min="1"
                    value={joBatchLimit}
                    onChange={(e) => setJoBatchLimit(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Planned Batches
                  </label>
                  <div className="touch-key px-3 py-2 text-sm font-mono tabular-nums bg-slate-100 border border-slate-300 rounded text-slate-900 flex items-center">
                    {Math.max(
                      1,
                      Math.ceil((Number(joTargetQty) || 0) / Math.max(1, Number(joBatchLimit) || 1))
                    )}{' '}
                    batches
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Scheduled Start
                  </label>
                  <input
                    required
                    type="date"
                    value={joScheduledDate}
                    onChange={(e) => setJoScheduledDate(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Due Date</label>
                  <input
                    required
                    type="date"
                    value={joDueDate}
                    onChange={(e) => setJoDueDate(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Order Valid Until
                  </label>
                  <input
                    type="date"
                    value={joValidUntil}
                    onChange={(e) => setJoValidUntil(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Supervisor</label>
                  <input
                    required
                    value={joSupervisor}
                    onChange={(e) => setJoSupervisor(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Weighing Station
                  </label>
                  <input
                    required
                    value={joLine}
                    onChange={(e) => setJoLine(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <label className="touch-key inline-flex items-center gap-2 px-3 py-2 border border-slate-300 bg-slate-50 rounded text-xs text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={joAutoCancelExpired}
                    onChange={(e) => setJoAutoCancelExpired(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-400 text-[#0047B3]"
                  />
                  <span>Auto-cancel Open order if past Valid Until date</span>
                </label>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Work Order Instructions / Notes
                </label>
                <input
                  value={joNotes}
                  onChange={(e) => setJoNotes(e.target.value)}
                  placeholder="Packaging format, tote configuration, allergen changeover notes..."
                  className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                />
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="touch-key px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="touch-key px-5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-50"
                >
                  {saving ? 'Creating...' : 'Create Job Order'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Spawn Batch Modal */}
      {showSpawnModal && selectedJo && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-lg max-w-3xl w-full max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b-2 border-[#003380] bg-[#0047B3] text-white flex items-center justify-between">
              <div>
                <h2 className="text-base font-display font-semibold text-white">
                  Dispatch Next Batch from {selectedJo.jobNumber}
                </h2>
                <p className="text-xs text-blue-100 mt-0.5">
                  {selectedJo.recipeName} · Remaining unbatched: {formatKg(remainingToBatchKg, 2, weightUnit)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSpawnModal(false)}
                className="touch-key px-3 py-1.5 text-xs font-medium text-blue-100 hover:text-white"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSpawnBatch} className="p-6 overflow-y-auto space-y-5">
              {spawnError && (
                <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                  {spawnError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Batch Weight ({weightUnit})
                  </label>
                  <input
                    required
                    type="number"
                    step="any"
                    min="1"
                    value={spawnSizeKg}
                    onChange={(e) => setSpawnSizeKg(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Lead Operator
                  </label>
                  <input
                    required
                    value={spawnOperator}
                    onChange={(e) => setSpawnOperator(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Weighing Station
                  </label>
                  <input
                    required
                    value={spawnLine}
                    onChange={(e) => setSpawnLine(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-6 py-2.5 border-y border-slate-200 text-xs">
                <label className="inline-flex items-center gap-2 text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={spawnPreOp}
                    onChange={(e) => setSpawnPreOp(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-400 bg-white text-[#0047B3]"
                  />
                  <span>Pre-Op Sanitation Verified</span>
                </label>
                <label className="inline-flex items-center gap-2 text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={spawnAllergenClean}
                    onChange={(e) => setSpawnAllergenClean(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-400 bg-white text-[#0047B3]"
                  />
                  <span>Allergen Changeover Swab Verified</span>
                </label>
              </div>

              <div className="border border-slate-300 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2 px-3">Ingredient</th>
                      <th className="py-2 px-3 text-right">Required</th>
                      <th className="py-2 px-3">Pack Split</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {spawnPreview.map((row) => (
                      <tr key={row.sku}>
                        <td className="py-2 px-3 font-medium text-slate-900">{row.materialName}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">
                          {formatWeight(row.targetKg, weightUnit, 3)}
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-700">
                          {row.packBreakdown?.hasFullPacks
                            ? `${row.packBreakdown.fullPacks} × ${formatWeight(row.packBreakdown.packSizeKg, weightUnit, 1)} ${row.packBreakdown.unitLabel}${
                                row.packBreakdown.remainderKg > 0
                                  ? ` + ${formatWeight(row.packBreakdown.remainderKg, weightUnit, 2)}`
                                  : ''
                              }`
                            : 'Scale weigh'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSpawnModal(false)}
                  className="touch-key px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || spawnHasShortfall}
                  className="touch-key inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-40"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{saving ? 'Dispatching...' : 'Start Batch'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Hold Job Order Modal */}
      {showHoldModal && selectedJo && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="hold-jo-title"
        >
          <div className="bg-white border border-slate-300 rounded-lg max-w-md w-full shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 bg-red-700 border-b border-red-800 text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <PauseCircle className="w-4 h-4 shrink-0" />
                <h2 id="hold-jo-title" className="text-sm font-display font-bold truncate">
                  Place Job Order On Hold
                </h2>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setShowHoldModal(false)}
                aria-label="Close hold job order dialog"
                className="p-1 text-red-100 hover:text-white rounded disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleHoldJobOrder} className="p-5 space-y-4 text-xs">
              <div className="p-3 bg-red-50 border border-red-200 rounded text-red-950 space-y-1">
                <div className="font-mono font-bold text-red-800">{selectedJo.jobNumber}</div>
                <div className="font-semibold text-slate-900">{selectedJo.recipeName}</div>
                <div className="text-red-800">
                  Holding pauses all active weighing batches for this job order immediately (both before and during weighing) and locks them on the Touchscreen until resumed.
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-slate-700">Quick Reason</div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Urgent line pause',
                    'Material quality check',
                    'Customer order change',
                    'Equipment issue'
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setHoldReason(preset)}
                      className={`px-2.5 py-1.5 rounded border text-xs font-medium transition-colors ${
                        holdReason === preset
                          ? 'bg-red-700 border-red-800 text-white'
                          : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-red-50 hover:border-red-300'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="hold-jo-reason"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Hold Reason / Instructions
                </label>
                <input
                  id="hold-jo-reason"
                  type="text"
                  maxLength={350}
                  value={holdReason}
                  onChange={(e) => setHoldReason(e.target.value)}
                  placeholder="Enter reason for pausing this job order..."
                  className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:border-red-600"
                />
              </div>

              {holdError && (
                <div className="p-2.5 border border-red-300 bg-red-50 text-red-800 rounded font-medium">
                  {holdError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setShowHoldModal(false)}
                  className="touch-key px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded disabled:opacity-40"
                >
                  <PauseCircle className="w-3.5 h-3.5" />
                  <span>{saving ? 'Placing on Hold...' : 'Confirm Hold'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Fulfill Job Order PIN Sign-Off Modal */}
      {showFulfillModal && selectedJo && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="fulfill-jo-title"
        >
          <div className="bg-white border border-slate-300 rounded-lg max-w-md w-full shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 bg-emerald-700 border-b border-emerald-800 text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Lock className="w-4 h-4 shrink-0" />
                <h2 id="fulfill-jo-title" className="text-sm font-display font-bold truncate">
                  Authorize Job Order Fulfillment
                </h2>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setShowFulfillModal(false)}
                aria-label="Close fulfill dialog"
                className="p-1 text-emerald-100 hover:text-white rounded disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCompleteJobOrder} className="p-5 space-y-4 text-xs">
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-emerald-950 space-y-1">
                <div className="font-mono font-bold text-emerald-800">{selectedJo.jobNumber}</div>
                <div className="font-semibold text-slate-900">{selectedJo.recipeName}</div>
                <div className="text-emerald-800">
                  Electronic sign-off is required to mark this job order Completed.
                </div>
              </div>
              <div>
                <label htmlFor="fulfill-jo-user" className="block font-semibold text-slate-700 mb-1">
                  Authorizing User
                </label>
                <select
                  id="fulfill-jo-user"
                  value={fulfillAuthUserId}
                  onChange={(e) => setFulfillAuthUserId(e.target.value)}
                  className="touch-key w-full px-3 py-2 border border-slate-300 rounded bg-white text-slate-900"
                >
                  {authorizedFulfillUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role}){u.hasPin ? '' : ' — No PIN set'}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="fulfill-jo-pin" className="block font-semibold text-slate-700 mb-1">
                  Password / Terminal PIN
                </label>
                <div className="relative">
                  <input
                    id="fulfill-jo-pin"
                    type={fulfillShowPassword ? 'text' : 'password'}
                    value={fulfillAuthPassword}
                    onChange={(e) => setFulfillAuthPassword(e.target.value)}
                    placeholder="Enter PIN or passcode"
                    autoFocus
                    className="touch-key w-full px-3 py-2 pr-10 font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setFulfillShowPassword((v) => !v)}
                    aria-label="Toggle PIN visibility"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800"
                  >
                    {fulfillShowPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              {fulfillError && (
                <div className="p-2.5 border border-red-300 bg-red-50 text-red-800 rounded font-medium">
                  {fulfillError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setShowFulfillModal(false)}
                  className="touch-key px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !fulfillAuthPassword.trim()}
                  className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{saving ? 'Signing Off...' : 'Sign Off & Fulfill'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
