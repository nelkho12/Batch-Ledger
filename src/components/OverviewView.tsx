import { ArrowRight, AlertTriangle, PackageCheck, PauseCircle, Scale } from 'lucide-react';
import type { ManufacturingDatabase, WorkstationUser } from '../types';
import {
  daysUntil,
  formatKg,
  formatWeight,
  formatWeightNumber,
  getMaterialStockSummary
} from '../utils/calculations';
import { hasPermission } from '../utils/permissions';
import { StatusLabel } from './StatusLabel';

interface OverviewViewProps {
  db: ManufacturingDatabase;
  activeUser: WorkstationUser;
  onNavigate: (
    tab: 'jobOrders' | 'recipes' | 'batches' | 'inventory' | 'scales' | 'compliance' | 'reports',
    selectedId?: string
  ) => void;
  onOpenNewBatch: () => void;
}

export function OverviewView({ db, activeUser, onNavigate, onOpenNewBatch }: OverviewViewProps) {
  const weightUnit = db.systemSettings?.weightUnit ?? 'kg';
  const canManageBatch = hasPermission(activeUser, 'action:batchManage');
  const activeBatches = db.batches.filter(
    (b) => b.status === 'In Progress' || b.status === 'Planned' || b.status === 'QA Review'
  );
  const releasedBatches = db.batches.filter((b) => b.status === 'Released');
  const quarantineLots = db.lots.filter((l) => l.qaStatus !== 'Released' && l.qtyAvailableKg > 0);

  const lowStockMaterials = db.materials
    .map((m) => ({
      material: m,
      stock: getMaterialStockSummary(m.id, db.lots)
    }))
    .filter((item) => item.stock.unreservedReleasedKg < item.material.reorderPointKg);

  const expiringLots = db.lots
    .filter((l) => l.qtyAvailableKg > 0 && daysUntil(l.expiryDate) <= 90)
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));

  const totalReleasedInventoryKg = db.lots
    .filter((l) => l.qaStatus === 'Released')
    .reduce((sum, l) => sum + l.qtyAvailableKg, 0);

  const dueRoutineScales = (db.scales ?? []).filter((sc) => {
    if (sc.calibrationStatus !== 'Calibrated') return true;
    const due = sc.routineTestPlan?.nextRoutineTestDue;
    return due ? new Date(due).getTime() <= Date.now() : false;
  });

  const heldJobOrders = db.jobOrders.filter((j) => j.status === 'On Hold');
  const qaReviewCount = db.batches.filter((b) => b.status === 'QA Review').length;
  const yieldBatches = db.batches.filter(
    (b) => b.targetBatchSizeKg > 0 && typeof b.actualYieldKg === 'number' && b.actualYieldKg > 0
  );
  const avgYieldPct =
    yieldBatches.length > 0
      ? yieldBatches.reduce((sum, b) => sum + ((b.actualYieldKg ?? 0) / b.targetBatchSizeKg) * 100, 0) /
        yieldBatches.length
      : null;

  return (
    <div className="space-y-6">
      {heldJobOrders.length > 0 && (
        <section className="border border-red-300 bg-red-50 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <PauseCircle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-display font-semibold text-red-950">
                {heldJobOrders.length} Job {heldJobOrders.length === 1 ? 'Order' : 'Orders'} on Hold
              </div>
              <p className="text-xs text-red-900 mt-0.5">
                {heldJobOrders
                  .slice(0, 3)
                  .map((j) => `${j.jobNumber}${j.holdReason ? ` (${j.holdReason})` : ''}`)
                  .join(' · ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('jobOrders', heldJobOrders[0].id)}
            className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded whitespace-nowrap shrink-0"
          >
            <span>Review Hold</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </section>
      )}
      {dueRoutineScales.length > 0 && (
        <section className="border border-amber-400 bg-amber-50 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-display font-semibold text-amber-950">
                Routine Scale Verification Due ({dueRoutineScales.length}{' '}
                {dueRoutineScales.length === 1 ? 'scale' : 'scales'})
              </div>
              <p className="text-xs text-amber-900 mt-0.5">
                {dueRoutineScales
                  .map(
                    (s) =>
                      `${s.name} (${s.routineTestPlan?.standard ?? 'GWP™'} · ${s.calibrationStatus})`
                  )
                  .join(' · ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('scales')}
            className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded whitespace-nowrap shrink-0"
          >
            <Scale className="w-3.5 h-3.5" />
            <span>Open Scales &amp; Verify</span>
          </button>
        </section>
      )}

      {/* Operator 1-Tap Floor Station Launchpad */}
      <section className="border border-slate-300 bg-white">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-display font-semibold text-slate-900">
              Operator Station Launchpad
            </h2>
            <p className="text-xs text-slate-600">
              Tap an active batch card to jump directly into Picking, Scale Weighing, or QA Sign-Off
            </p>
          </div>
          {canManageBatch && (
            <button
              type="button"
              onClick={onOpenNewBatch}
              className="touch-key px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] border border-[#003380] rounded whitespace-nowrap"
            >
              Start New Batch Run
            </button>
          )}
        </div>

        {activeBatches.length === 0 ? (
          <div className="p-6 text-sm text-slate-600 flex flex-wrap items-center justify-between gap-4">
            <span>No active or pending batches on the floor right now.</span>
            {canManageBatch && (
              <button
                type="button"
                onClick={onOpenNewBatch}
                className="touch-key px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded"
              >
                Start Batch Run
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-px bg-slate-200">
            {activeBatches.map((batch) => {
              const totalLots = batch.allocations.reduce((s, a) => s + a.lotsUsed.length, 0);
              const verifiedLots = batch.allocations.reduce(
                (s, a) => s + a.lotsUsed.filter((l) => l.verified).length,
                0
              );
              const pct = totalLots > 0 ? Math.round((verifiedLots / totalLots) * 100) : 0;
              return (
                <button
                  key={batch.id}
                  type="button"
                  onClick={() => onNavigate('batches', batch.id)}
                  className="touch-key p-5 text-left bg-white hover:bg-blue-50/70 transition-colors flex flex-col justify-between gap-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0047B3]"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[#0047B3]">
                        {batch.batchNumber} · {formatKg(batch.targetBatchSizeKg, 0, weightUnit)}
                      </span>
                      <StatusLabel status={batch.status} />
                    </div>
                    <div className="text-base font-display font-semibold text-slate-900">
                      {batch.recipeName}
                    </div>
                    <div className="text-xs text-slate-600">
                      {batch.productionLine} · Lead: {batch.leadOperator}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-slate-700">
                        {verifiedLots} / {totalLots} lots weighed
                      </span>
                      <span className="text-[#0047B3] font-bold">{pct}%</span>
                    </div>
                    <div className="h-2.5 bg-slate-200 border border-slate-300 overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          pct === 100 ? 'bg-emerald-600' : 'bg-[#0047B3]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="pt-1 flex items-center justify-between text-xs font-semibold text-[#0047B3]">
                      <span>
                        {batch.status === 'QA Review' ? 'Open QA Sign-Off' : 'Resume Scale Station'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 border border-slate-300 bg-slate-200 gap-px">
        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="p-5 bg-white text-left hover:bg-blue-50/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0047B3]"
        >
          <div className="text-xs font-medium text-slate-600">Released Raw Inventory</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {formatKg(totalReleasedInventoryKg, 1, weightUnit)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {db.lots.filter((l) => l.qaStatus === 'Released' && l.qtyAvailableKg > 0).length} active lots ·{' '}
            {db.materials.length} materials
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('batches')}
          className="p-5 bg-white text-left hover:bg-blue-50/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0047B3]"
        >
          <div className="text-xs font-medium text-slate-600">Active &amp; Pending Batches</div>
          <div className="mt-2 text-2xl font-semibold text-[#0047B3] font-mono tabular-nums">
            {activeBatches.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {qaReviewCount > 0 ? `${qaReviewCount} awaiting QA · ` : ''}
            {releasedBatches.length} released{avgYieldPct !== null ? ` · ${avgYieldPct.toFixed(1)}% avg yield` : ''}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="p-5 bg-white text-left hover:bg-blue-50/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0047B3]"
        >
          <div className="text-xs font-medium text-slate-600">QA Quarantine / Hold Lots</div>
          <div className="mt-2 text-2xl font-semibold text-amber-700 font-mono tabular-nums">
            {quarantineLots.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {formatKg(
              quarantineLots.reduce((acc, l) => acc + l.qtyAvailableKg, 0),
              1,
              weightUnit
            )}{' '}
            awaiting clearance
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="p-5 bg-white text-left hover:bg-blue-50/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0047B3]"
        >
          <div className="text-xs font-medium text-slate-600">Low-Stock &amp; 90-Day Expiry</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {lowStockMaterials.length} / {expiringLots.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Reorder alerts / FEFO expiry watchlist
          </div>
        </button>
      </section>

      {/* Main Split: Active Job Orders & Scale Queue + Alerts */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        <div className="xl:col-span-2 space-y-6">
          <section className="border border-slate-300 bg-white">
            <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 bg-slate-100">
              <div>
                <h2 className="text-base font-display font-semibold text-slate-900">
                  Scale Weighing Queue
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Live weigh-out progress, allocated FEFO lots, and connected scale calibration readiness
                </p>
              </div>
              {canManageBatch && (
                <button
                  type="button"
                  onClick={onOpenNewBatch}
                  className="touch-key px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] border border-[#003380] rounded transition-colors whitespace-nowrap shrink-0"
                >
                  Start Batch Run
                </button>
              )}
            </div>

            {db.scales && db.scales.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 bg-slate-50 text-xs">
                {db.scales.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => onNavigate('scales')}
                    className="p-3.5 flex items-center justify-between gap-2 text-left hover:bg-blue-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{sc.name}</div>
                      <div className="font-mono text-slate-500 mt-0.5">
                        {formatWeightNumber(sc.minKg, weightUnit, 3)}–{formatWeightNumber(sc.maxKg, weightUnit, 2)} {weightUnit} (d={formatWeight(sc.readabilityKg, weightUnit, 3)})
                      </div>
                    </div>
                    <span
                      className={`font-mono font-semibold shrink-0 ${
                        sc.calibrationStatus === 'Calibrated' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {sc.calibrationStatus}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {db.batches.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No production batches recorded yet. Start a batch run from any approved formulation.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600 bg-slate-50">
                      <th className="py-3 px-4">Batch / FG Lot</th>
                      <th className="py-3 px-4">Formulation</th>
                      <th className="py-3 px-4 text-right">Target Mass</th>
                      <th className="py-3 px-4">Weigh-Out</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Terminal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {db.batches.slice(0, 6).map((batch) => {
                      const totalLots = batch.allocations.reduce((s, a) => s + a.lotsUsed.length, 0);
                      const verifiedLots = batch.allocations.reduce(
                        (s, a) => s + a.lotsUsed.filter((l) => l.verified).length,
                        0
                      );
                      return (
                        <tr key={batch.id} className="hover:bg-blue-50/40 transition-colors">
                          <td className="py-3 px-4">
                            <div className="font-mono text-xs font-semibold text-slate-900">
                              {batch.batchNumber}
                            </div>
                            <div className="font-mono text-xs text-slate-500 mt-0.5">
                              {batch.finishedLotCode}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">{batch.recipeName}</div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              {batch.recipeCode} · {batch.recipeRevision} · {batch.leadOperator}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                            {formatKg(batch.targetBatchSizeKg, 2, weightUnit)}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700">
                            {verifiedLots} / {totalLots} lots verified
                          </td>
                          <td className="py-3 px-4">
                            <StatusLabel status={batch.status} />
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => onNavigate('batches', batch.id)}
                              className="touch-key inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded whitespace-nowrap"
                            >
                              <span>Open Touchscreen</span>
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
          </section>

          <section className="border border-slate-300 bg-white">
            <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 bg-slate-100">
              <div>
                <h2 className="text-base font-display font-semibold text-slate-900">
                  Production Job Orders
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Customer work orders scheduled into floor batches with full step &amp; batching logs
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('jobOrders')}
                className="touch-key px-3.5 py-2 text-xs font-semibold text-[#0047B3] bg-white border border-slate-300 hover:border-[#0047B3] rounded whitespace-nowrap shrink-0"
              >
                Manage Job Orders
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600 bg-slate-50">
                    <th className="py-3 px-4">Job Order</th>
                    <th className="py-3 px-4">Product &amp; PO</th>
                    <th className="py-3 px-4 text-right">Order Target</th>
                    <th className="py-3 px-4">Batches</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {db.jobOrders.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 px-4 text-center text-sm text-slate-500">
                        No job orders scheduled yet. Create a job order to dispatch floor batches.
                      </td>
                    </tr>
                  ) : (
                    db.jobOrders.slice(0, 4).map((jo) => {
                      const joBatches = db.batches.filter(
                        (b) => b.jobOrderId === jo.id && b.status !== 'Cancelled'
                      );
                      const batchedKg = joBatches.reduce((s, b) => s + b.targetBatchSizeKg, 0);
                      return (
                        <tr key={jo.id} className="hover:bg-blue-50/40 transition-colors">
                          <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">
                            {jo.jobNumber}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">{jo.recipeName}</div>
                            <div className="text-xs text-slate-500 mt-0.5">{jo.customerOrOrderRef}</div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-900">
                            {formatWeightNumber(batchedKg, weightUnit, 0)} / {formatWeight(jo.targetTotalQtyKg, weightUnit, 0)}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700">
                            {joBatches.length} spawned
                          </td>
                          <td className="py-3 px-4">
                            <StatusLabel status={jo.status} />
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => onNavigate('jobOrders', jo.id)}
                              className="touch-key inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded whitespace-nowrap"
                            >
                              <span>Open</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* Inventory & QA Attention Panel */}
        <section className="border border-slate-300 bg-white divide-y divide-slate-200">
          <div className="px-5 py-4 bg-slate-100">
            <h2 className="text-base font-display font-semibold text-slate-900">
              QA &amp; Inventory Watchlist
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Items requiring QA release, replenishment, or FEFO prioritization
            </p>
          </div>

          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                Lots in Quarantine / Hold
              </span>
              <button
                type="button"
                onClick={() => onNavigate('inventory')}
                className="touch-key px-3 py-1.5 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 rounded hover:bg-blue-100"
              >
                Review Lots
              </button>
            </div>
            {quarantineLots.length === 0 ? (
              <p className="text-xs text-slate-500">All active raw material lots are QA Released.</p>
            ) : (
              <ul className="divide-y divide-slate-200 text-xs">
                {quarantineLots.map((lot) => {
                  const mat = db.materials.find((m) => m.id === lot.materialId);
                  return (
                    <li key={lot.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-slate-900 truncate">
                          {lot.lotCode}
                        </div>
                        <div className="text-slate-600 truncate">{mat?.name}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <StatusLabel status={lot.qaStatus} />
                        <div className="font-mono tabular-nums text-slate-600 mt-0.5">
                          {formatKg(lot.qtyAvailableKg, 1, weightUnit)}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Scale className="w-3.5 h-3.5 text-slate-500" />
                Below Reorder Point
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {lowStockMaterials.length} materials
              </span>
            </div>
            {lowStockMaterials.length === 0 ? (
              <p className="text-xs text-slate-500">
                All raw materials meet minimum safety stock thresholds.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200 text-xs">
                {lowStockMaterials.map(({ material, stock }) => (
                  <li key={material.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{material.name}</div>
                      <div className="font-mono text-slate-500">
                        {material.sku} · Min {formatKg(material.reorderPointKg, 0, weightUnit)}
                      </div>
                    </div>
                    <div className="font-mono tabular-nums font-semibold text-amber-700 shrink-0">
                      {formatKg(stock.unreservedReleasedKg, 1, weightUnit)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
                <PackageCheck className="w-3.5 h-3.5 text-slate-500" />
                Expiring Within 90 Days
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {expiringLots.length} lots
              </span>
            </div>
            {expiringLots.length === 0 ? (
              <p className="text-xs text-slate-500">No active lots expire within 90 days.</p>
            ) : (
              <ul className="divide-y divide-slate-200 text-xs">
                {expiringLots.slice(0, 4).map((lot) => {
                  const mat = db.materials.find((m) => m.id === lot.materialId);
                  const days = daysUntil(lot.expiryDate);
                  return (
                    <li key={lot.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-slate-900 truncate">
                          {lot.lotCode}
                        </div>
                        <div className="text-slate-600 truncate">{mat?.name}</div>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className={days <= 30 ? 'text-red-700 font-semibold' : 'text-amber-700 font-semibold'}>
                          {days}d left
                        </div>
                        <div className="text-slate-500">{lot.expiryDate}</div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </div>

      {/* Recent Stock Ledger Audit */}
      <section className="border border-slate-300 bg-white">
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 bg-slate-100">
          <div>
            <h2 className="text-base font-display font-semibold text-slate-900">
              Recent Mass-Balance Ledger
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Immutable lot-level receipts, batch consumptions, and QA adjustments
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="touch-key px-3.5 py-2 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded whitespace-nowrap shrink-0"
            >
              Production &amp; Wastage Report
            </button>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="touch-key px-3.5 py-2 text-xs font-semibold text-[#0047B3] bg-white border border-slate-300 hover:border-[#0047B3] rounded whitespace-nowrap shrink-0"
            >
              View Full Ledger
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600 bg-slate-50">
                <th className="py-3 px-4">Timestamp</th>
                <th className="py-3 px-4">Event</th>
                <th className="py-3 px-4">Lot Code</th>
                <th className="py-3 px-4">Raw Material</th>
                <th className="py-3 px-4 text-right">Delta Mass</th>
                <th className="py-3 px-4 text-right">Balance After</th>
                <th className="py-3 px-4">Reference / Operator</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {db.movements.slice(0, 6).map((mov) => (
                <tr key={mov.id} className="hover:bg-blue-50/40">
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {mov.timestamp.slice(0, 16).replace('T', ' ')}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                    {mov.type}
                  </td>
                  <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                    {mov.lotCode}
                  </td>
                  <td className="py-3 px-4 text-slate-700">{mov.materialName}</td>
                  <td
                    className={`py-3 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                      mov.deltaKg >= 0 ? 'text-emerald-700' : 'text-slate-900'
                    }`}
                  >
                    {mov.deltaKg >= 0 ? `+${formatWeight(mov.deltaKg, weightUnit, 3)}` : formatWeight(mov.deltaKg, weightUnit, 3)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    {formatWeight(mov.balanceAfterKg, weightUnit, 3)}
                  </td>
                  <td className="py-3 px-4 text-slate-600">
                    <span className="font-mono text-slate-900">{mov.referenceId}</span> · {mov.operator}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
