import { useMemo, useState } from 'react';
import {
  Calendar,
  Download,
  ExternalLink,
  FileDown,
  Filter,
  Printer,
  RotateCcw,
  Search
} from 'lucide-react';
import type { ManufacturingDatabase, WorkstationUser } from '../types';
import {
  downloadCsv,
  formatCurrency,
  formatKg,
  formatWeight
} from '../utils/calculations';
import { exportBmrPdf, exportCoaPdf } from '../utils/pdfExport';
import { hasPermission } from '../utils/permissions';
import {
  buildProductionReport,
  buildProductionReportCsv,
  resolveDatePresetRange,
  type ReportBatchScope,
  type ReportDatePreset
} from '../utils/productionReport';
import { StatusLabel } from './StatusLabel';

interface ProductionReportViewProps {
  db: ManufacturingDatabase;
  activeUser: WorkstationUser;
  onOpenComplianceBmr?: (batchId: string) => void;
}

type ReportSectionFocus = 'all' | 'finished' | 'raw' | 'ledger';

const DATE_PRESETS: { id: Exclude<ReportDatePreset, 'custom'>; label: string }[] = [
  { id: 'all', label: 'All Dates' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 Days' },
  { id: '30d', label: 'Last 30 Days' },
  { id: 'thisMonth', label: 'This Month' },
  { id: 'lastMonth', label: 'Last Month' }
];

function formatSignedWeight(kg: number, unit: 'kg' | 'g', decimals = 2): string {
  if (Math.abs(kg) < 0.0005) return formatWeight(0, unit, decimals);
  const sign = kg > 0 ? '+' : '';
  return `${sign}${formatWeight(kg, unit, decimals)}`;
}

export function ProductionReportView({
  db,
  activeUser,
  onOpenComplianceBmr
}: ProductionReportViewProps) {
  const weightUnit = db.systemSettings?.weightUnit ?? 'kg';
  const canExportCompliance = hasPermission(activeUser, 'action:complianceExport');
  const [datePreset, setDatePreset] = useState<ReportDatePreset>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [batchScope, setBatchScope] = useState<ReportBatchScope>('all_active');
  const [recipeFilterId, setRecipeFilterId] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sectionFocus, setSectionFocus] = useState<ReportSectionFocus>('all');

  const handleSelectPreset = (preset: Exclude<ReportDatePreset, 'custom'>) => {
    setDatePreset(preset);
    const range = resolveDatePresetRange(preset);
    setDateFrom(range.from);
    setDateTo(range.to);
  };

  const handleCustomDateFrom = (value: string) => {
    setDatePreset('custom');
    setDateFrom(value);
  };

  const handleCustomDateTo = (value: string) => {
    setDatePreset('custom');
    setDateTo(value);
  };

  const handleResetFilters = () => {
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setBatchScope('all_active');
    setRecipeFilterId('ALL');
    setSearchQuery('');
  };

  const hasActiveFilters =
    dateFrom !== '' ||
    dateTo !== '' ||
    batchScope !== 'all_active' ||
    recipeFilterId !== 'ALL' ||
    searchQuery.trim() !== '';

  const report = useMemo(
    () =>
      buildProductionReport(db, {
        dateFrom,
        dateTo,
        batchScope,
        searchQuery,
        recipeFilterId
      }),
    [db, dateFrom, dateTo, batchScope, searchQuery, recipeFilterId]
  );

  const { summary, finishedProducts, rawMaterials, batchRows, scrapMovements, qaAdjustments } =
    report;

  const isConfidentialRestricted = activeUser.role === 'Weighing Operator';
  const confidentialRecipeIds = useMemo(() => {
    if (!isConfidentialRestricted) return new Set<string>();
    return new Set(db.recipes.filter((r) => r.confidential).map((r) => r.id));
  }, [db.recipes, isConfidentialRestricted]);

  const handleExportCsv = () => {
    const { headers, rows } = buildProductionReportCsv(report, dateFrom, dateTo);
    const stamp = dateFrom || dateTo ? `${dateFrom || 'start'}_to_${dateTo || 'end'}` : 'all-dates';
    downloadCsv(`batchledger-production-report-${stamp}-${weightUnit}.csv`, headers, rows);
  };

  const massBalanceTotalKg =
    summary.totalFinishedOutputKg +
    summary.totalProcessLossKg +
    summary.totalRejectedKg +
    summary.totalDirectScrapKg;

  const outputSharePct =
    massBalanceTotalKg > 0 ? (summary.totalFinishedOutputKg / massBalanceTotalKg) * 100 : 0;
  const processLossSharePct =
    massBalanceTotalKg > 0 ? (summary.totalProcessLossKg / massBalanceTotalKg) * 100 : 0;
  const scrapRejectedSharePct =
    massBalanceTotalKg > 0
      ? ((summary.totalRejectedKg + summary.totalDirectScrapKg) / massBalanceTotalKg) * 100
      : 0;

  const activeRangeLabel =
    dateFrom || dateTo
      ? `${dateFrom || 'Earliest'} to ${dateTo || 'Latest'}`
      : 'All Recorded Dates';

  const hasAnyResults =
    batchRows.length > 0 || scrapMovements.length > 0 || qaAdjustments.length > 0 || rawMaterials.length > 0;

  return (
    <div className="space-y-6">
      {/* Report Header & Date Filter Bar */}
      <section className="border border-slate-300 bg-white">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-display font-semibold text-slate-900">
              Production Output &amp; Wastage Report
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Period: <span className="font-mono font-semibold text-slate-800">{activeRangeLabel}</span> ·
              Display Unit: <span className="font-mono font-semibold text-[#0047B3]">{weightUnit}</span> ·
              Finished product yields, dosing variances, and raw material scrap
            </p>
          </div>
          <div className="no-print flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0047B3] bg-white border border-slate-300 hover:border-[#0047B3] rounded whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV ({weightUnit})</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] border border-[#003380] rounded whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Report</span>
            </button>
          </div>
        </div>

        <div className="no-print p-4 sm:p-5 space-y-4">
          {/* Quick Date Presets */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 mr-1">
                <Calendar className="w-3.5 h-3.5 text-[#0047B3]" />
                <span>Date Range:</span>
              </span>
              {DATE_PRESETS.map((preset) => {
                const active = datePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded border transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#0047B3] border-[#003380] text-white'
                        : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Filters</span>
              </button>
            )}
          </div>

          {/* Explicit Date Pickers + Batch Scope + Recipe + Search */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <label className="block">
              <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                From Date
              </span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => handleCustomDateFrom(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:border-[#0047B3]"
              />
            </label>

            <label className="block">
              <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                To Date
              </span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => handleCustomDateTo(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:border-[#0047B3]"
              />
            </label>

            <label className="block">
              <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                Batch Scope
              </span>
              <div className="relative">
                <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  value={batchScope}
                  onChange={(e) => setBatchScope(e.target.value as ReportBatchScope)}
                  className="w-full pl-8 pr-3 py-2 text-xs font-medium border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:border-[#0047B3]"
                >
                  <option value="all_active">All Active &amp; Completed</option>
                  <option value="completed">Completed &amp; QA Reviewed</option>
                  <option value="released_only">QA Released Only</option>
                </select>
              </div>
            </label>

            <label className="block">
              <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                Finished Product
              </span>
              <select
                value={recipeFilterId}
                onChange={(e) => setRecipeFilterId(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:border-[#0047B3]"
              >
                <option value="ALL">All Finished Products</option>
                {db.recipes.map((recipe) => (
                  <option key={recipe.id} value={recipe.id}>
                    {recipe.code} · {recipe.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                Search Batch, Lot, or Material
              </span>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Batch #, FG lot, RM material..."
                  className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0047B3]"
                />
              </div>
            </label>
          </div>
        </div>
      </section>

      {/* Summary KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 border border-slate-300 bg-white divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-600">Finished Product Output</div>
          <div className="mt-2 text-2xl font-semibold text-emerald-700 font-mono tabular-nums">
            {formatKg(summary.totalFinishedOutputKg, 2, weightUnit)}
          </div>
          <div className="mt-1 text-xs text-slate-600 font-mono tabular-nums">
            {summary.finishedBatches} finished · {summary.inProgressBatches} in progress ·{' '}
            {summary.overallYieldPct !== null ? `${summary.overallYieldPct.toFixed(1)}% yield` : 'No completed yield'}
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-600">Raw Material Weighed / Consumed</div>
          <div className="mt-2 text-2xl font-semibold text-[#0047B3] font-mono tabular-nums">
            {formatKg(summary.totalRawConsumedKg, 2, weightUnit)}
          </div>
          <div className="mt-1 text-xs text-slate-600 font-mono tabular-nums">
            {rawMaterials.length} materials · Dosing var:{' '}
            <span
              className={
                summary.totalDosingVarianceKg > 0.05
                  ? 'text-amber-700 font-semibold'
                  : 'text-slate-700'
              }
            >
              {formatSignedWeight(summary.totalDosingVarianceKg, weightUnit, 2)}
            </span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-600">Total Production Wastage</div>
          <div
            className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${
              summary.totalCombinedWastageKg > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {formatKg(summary.totalCombinedWastageKg, 2, weightUnit)}
          </div>
          <div className="mt-1 text-xs text-slate-600 font-mono tabular-nums">
            Loss {formatKg(summary.totalProcessLossKg, 2, weightUnit)} · Scrap{' '}
            {formatKg(summary.totalDirectScrapKg + summary.totalRejectedKg, 2, weightUnit)}
            {summary.overallWastagePct !== null ? ` · ${summary.overallWastagePct.toFixed(2)}%` : ''}
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-600">Material Spend &amp; Wastage Cost</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {formatCurrency(summary.totalWastageCost)}
          </div>
          <div className="mt-1 text-xs text-slate-600 font-mono tabular-nums">
            Out of {formatCurrency(summary.totalConsumedCost)} consumed
            {summary.totalConsumedCost > 0
              ? ` (${((summary.totalWastageCost / summary.totalConsumedCost) * 100).toFixed(2)}%)`
              : ''}
          </div>
        </div>
      </section>

      {!hasAnyResults ? (
        <section className="border border-slate-300 bg-white p-10 text-center space-y-3">
          <div className="text-sm font-semibold text-slate-900">
            No production batches or scrap records match the selected date range and filters.
          </div>
          <p className="text-xs text-slate-600">
            Try expanding the date window or switching Batch Scope back to All Active &amp; Completed.
          </p>
          <button
            type="button"
            onClick={handleResetFilters}
            className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Date Filter</span>
          </button>
        </section>
      ) : (
        <>
          {/* Mass Balance Visual Summary + Section Switcher */}
          <section className="border border-slate-300 bg-white p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-display font-semibold text-slate-900">
                  Mass Balance: Finished Output vs. Total Wastage
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Reconciles completed finished product yield against process loss, rejected lots, and direct inventory scrap
                </p>
              </div>
              <div className="no-print inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded self-start">
                {(
                  [
                    { id: 'all', label: 'All Sections' },
                    { id: 'finished', label: `Finished Products (${finishedProducts.length})` },
                    { id: 'raw', label: `Raw Materials (${rawMaterials.length})` },
                    { id: 'ledger', label: `Batch & Scrap Log (${batchRows.length})` }
                  ] as { id: ReportSectionFocus; label: string }[]
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSectionFocus(tab.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                      sectionFocus === tab.id
                        ? 'bg-[#0047B3] text-white'
                        : 'text-slate-700 hover:bg-slate-200/70'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {massBalanceTotalKg > 0 ? (
              <div className="space-y-2.5">
                <div className="h-4 w-full bg-slate-100 border border-slate-300 flex overflow-hidden">
                  {outputSharePct > 0 && (
                    <div
                      className="h-full bg-emerald-600 transition-all"
                      style={{ width: `${outputSharePct}%` }}
                      title={`Finished Output: ${formatKg(summary.totalFinishedOutputKg, 2, weightUnit)}`}
                    />
                  )}
                  {processLossSharePct > 0 && (
                    <div
                      className="h-full bg-amber-500 transition-all"
                      style={{ width: `${processLossSharePct}%` }}
                      title={`Process Yield Loss: ${formatKg(summary.totalProcessLossKg, 2, weightUnit)}`}
                    />
                  )}
                  {scrapRejectedSharePct > 0 && (
                    <div
                      className="h-full bg-red-600 transition-all"
                      style={{ width: `${scrapRejectedSharePct}%` }}
                      title={`Rejected & Direct Scrap: ${formatKg(summary.totalRejectedKg + summary.totalDirectScrapKg, 2, weightUnit)}`}
                    />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs font-mono tabular-nums text-slate-700">
                  <span className="inline-flex items-center gap-2">
                    <span className="w-2.5 h-2.5 bg-emerald-600 inline-block shrink-0" />
                    <span>
                      Finished Output: <strong>{formatKg(summary.totalFinishedOutputKg, 2, weightUnit)}</strong> (
                      {outputSharePct.toFixed(1)}%)
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="w-2.5 h-2.5 bg-amber-500 inline-block shrink-0" />
                    <span>
                      Process Yield Loss: <strong>{formatKg(summary.totalProcessLossKg, 2, weightUnit)}</strong> (
                      {processLossSharePct.toFixed(2)}%)
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="w-2.5 h-2.5 bg-red-600 inline-block shrink-0" />
                    <span>
                      Rejected &amp; Direct Scrap:{' '}
                      <strong>
                        {formatKg(summary.totalRejectedKg + summary.totalDirectScrapKg, 2, weightUnit)}
                      </strong>{' '}
                      ({scrapRejectedSharePct.toFixed(2)}%)
                    </span>
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500 border border-slate-200 bg-slate-50 px-4 py-3">
                Selected batches are currently in progress with no final finished yield or scrap recorded yet.
              </div>
            )}
          </section>

          {/* SECTION 1: Finished Products Output & Wastage */}
          {(sectionFocus === 'all' || sectionFocus === 'finished') && (
            <section className="border border-slate-300 bg-white">
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-display font-semibold text-slate-900">
                    Finished Products Output &amp; Yield Wastage
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Aggregated by formulation · Compares weighed input mass against finished goods output and process loss
                  </p>
                </div>
                <div className="text-xs font-mono tabular-nums text-slate-600">
                  {finishedProducts.length} products · {summary.totalBatches} batches
                </div>
              </div>

              {finishedProducts.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No production batches found in this date range.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600 bg-slate-50">
                        <th className="py-3 px-4">Finished Product</th>
                        <th className="py-3 px-4 text-right">Runs</th>
                        <th className="py-3 px-4 text-right">Target Mass</th>
                        <th className="py-3 px-4 text-right">Weighed Input</th>
                        <th className="py-3 px-4 text-right">Finished Output</th>
                        <th className="py-3 px-4 text-right">Yield %</th>
                        <th className="py-3 px-4 text-right">Process Loss</th>
                        <th className="py-3 px-4 text-right">Rejected</th>
                        <th className="py-3 px-4 text-right">Total Wastage</th>
                        <th className="py-3 px-4 text-right">Est. Waste Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-sm">
                      {finishedProducts.map((fp) => (
                        <tr key={fp.recipeId || fp.recipeCode} className="hover:bg-blue-50/40 transition-colors">
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">{fp.recipeName}</div>
                            <div className="text-xs text-slate-500 font-mono mt-0.5">
                              {fp.recipeCode} · {fp.recipeRevision}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                            <div>{fp.finishedCount} / {fp.batchCount} done</div>
                            <div className="text-[11px] text-slate-500">
                              {fp.releasedCount} rel · {fp.rejectedCount} rej
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatKg(fp.targetBatchKg, 2, weightUnit)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {formatKg(fp.weighedInputKg, 2, weightUnit)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                            {fp.finishedCount > 0
                              ? formatKg(fp.finishedOutputKg, 2, weightUnit)
                              : '—'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {fp.yieldRecoveryPct !== null ? `${fp.yieldRecoveryPct.toFixed(2)}%` : 'In Progress'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                            {fp.finishedCount > 0
                              ? formatKg(fp.processLossKg, 2, weightUnit)
                              : '—'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-red-700 whitespace-nowrap">
                            {fp.rejectedOutputKg > 0
                              ? formatKg(fp.rejectedOutputKg, 2, weightUnit)
                              : formatKg(0, 2, weightUnit)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                            {fp.finishedCount > 0 ? (
                              <div>
                                <div>{formatKg(fp.totalWastageKg, 2, weightUnit)}</div>
                                {fp.wastageRatePct !== null && (
                                  <div className="text-[11px] text-slate-500 font-normal">
                                    {fp.wastageRatePct.toFixed(2)}%
                                  </div>
                                )}
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {formatCurrency(fp.wastageCost)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-300 bg-slate-50 text-xs font-semibold text-slate-900 font-mono tabular-nums">
                        <td className="py-3 px-4 font-sans">Finished Products Total</td>
                        <td className="py-3 px-4 text-right">
                          {summary.finishedBatches} / {summary.totalBatches}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {formatKg(summary.totalTargetBatchKg, 2, weightUnit)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {formatKg(summary.totalWeighedInputKg, 2, weightUnit)}
                        </td>
                        <td className="py-3 px-4 text-right text-emerald-700 whitespace-nowrap">
                          {formatKg(summary.totalFinishedOutputKg, 2, weightUnit)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {summary.overallYieldPct !== null ? `${summary.overallYieldPct.toFixed(2)}%` : '—'}
                        </td>
                        <td className="py-3 px-4 text-right text-amber-700 whitespace-nowrap">
                          {formatKg(summary.totalProcessLossKg, 2, weightUnit)}
                        </td>
                        <td className="py-3 px-4 text-right text-red-700 whitespace-nowrap">
                          {formatKg(summary.totalRejectedKg, 2, weightUnit)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {formatKg(summary.totalProcessLossKg + summary.totalRejectedKg, 2, weightUnit)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {formatCurrency(
                            finishedProducts.reduce((s, p) => s + p.wastageCost, 0)
                          )}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* SECTION 2: Raw Materials Consumption & Wastage */}
          {(sectionFocus === 'all' || sectionFocus === 'raw') && (
            <section className="border border-slate-300 bg-white">
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-display font-semibold text-slate-900">
                    Raw Materials Consumption &amp; Wastage
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Tracks actual weighed consumption, scale dosing variance, pro-rata process loss share, and direct inventory scrap
                  </p>
                </div>
                <div className="text-xs font-mono tabular-nums text-slate-600">
                  {rawMaterials.length} raw materials
                </div>
              </div>

              {rawMaterials.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No raw material usage or scrap events recorded in this date range.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600 bg-slate-50">
                        <th className="py-3 px-4">Raw Material</th>
                        <th className="py-3 px-4">Category</th>
                        <th className="py-3 px-4 text-right">Target Alloc.</th>
                        <th className="py-3 px-4 text-right">Weighed Consumed</th>
                        <th className="py-3 px-4 text-right">Dosing Var.</th>
                        <th className="py-3 px-4 text-right">Process Loss Share</th>
                        <th className="py-3 px-4 text-right">Direct Scrap</th>
                        <th className="py-3 px-4 text-right">Total Wastage</th>
                        <th className="py-3 px-4 text-right">Waste Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-sm">
                      {rawMaterials.map((rm) => {
                        const isMasked =
                          isConfidentialRestricted &&
                          batchRows.some(
                            (b) =>
                              confidentialRecipeIds.has(b.recipeId) &&
                              db.batches
                                .find((orig) => orig.id === b.id)
                                ?.allocations.some((a) => a.materialId === rm.materialId)
                          );
                        return (
                          <tr key={rm.materialId} className="hover:bg-blue-50/40 transition-colors">
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-900">
                                {isMasked ? 'Confidential Ingredient' : rm.materialName}
                              </div>
                              <div className="text-xs text-slate-500 font-mono mt-0.5">
                                {isMasked ? 'MASKED-MAT' : rm.sku} · {rm.batchCount}{' '}
                                {rm.batchCount === 1 ? 'batch' : 'batches'}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                              {rm.category}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {formatWeight(rm.allocatedTargetKg, weightUnit, 3)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {formatWeight(rm.consumedKg, weightUnit, 3)}
                            </td>
                            <td
                              className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                                rm.dosingVarianceKg > 0.01
                                  ? 'text-amber-700 font-semibold'
                                  : rm.dosingVarianceKg < -0.01
                                  ? 'text-[#0047B3]'
                                  : 'text-slate-600'
                              }`}
                            >
                              {formatSignedWeight(rm.dosingVarianceKg, weightUnit, 3)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                              {formatWeight(rm.processLossShareKg, weightUnit, 3)}
                            </td>
                            <td
                              className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                                rm.directScrapKg > 0 ? 'text-red-700 font-semibold' : 'text-slate-500'
                              }`}
                            >
                              {formatWeight(rm.directScrapKg, weightUnit, 3)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              <div>{formatWeight(rm.totalWastageKg, weightUnit, 3)}</div>
                              {rm.wastagePct !== null && (
                                <div className="text-[11px] text-slate-500 font-normal">
                                  {rm.wastagePct.toFixed(2)}%
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                              {formatCurrency(rm.wastageCost)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-300 bg-slate-50 text-xs font-semibold text-slate-900 font-mono tabular-nums">
                        <td className="py-3 px-4 font-sans">Raw Materials Total</td>
                        <td className="py-3 px-4 font-sans text-slate-500">{rawMaterials.length} materials</td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {formatWeight(
                            rawMaterials.reduce((s, r) => s + r.allocatedTargetKg, 0),
                            weightUnit,
                            3
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {formatWeight(summary.totalRawConsumedKg, weightUnit, 3)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {formatSignedWeight(summary.totalDosingVarianceKg, weightUnit, 3)}
                        </td>
                        <td className="py-3 px-4 text-right text-amber-700 whitespace-nowrap">
                          {formatWeight(
                            rawMaterials.reduce((s, r) => s + r.processLossShareKg, 0),
                            weightUnit,
                            3
                          )}
                        </td>
                        <td className="py-3 px-4 text-right text-red-700 whitespace-nowrap">
                          {formatWeight(summary.totalDirectScrapKg, weightUnit, 3)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {formatWeight(summary.totalCombinedWastageKg, weightUnit, 3)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {formatCurrency(summary.totalWastageCost)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* SECTION 3: Batch-Level Output & Wastage + Direct Scrap Log */}
          {(sectionFocus === 'all' || sectionFocus === 'ledger') && (
            <div className="space-y-6">
              <section className="border border-slate-300 bg-white">
                <div className="px-5 py-4 border-b border-slate-200 bg-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-display font-semibold text-slate-900">
                      Batch-Level Production Output &amp; Wastage Detail
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Individual batch runs matching the selected period and scope
                    </p>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-600">
                    {batchRows.length} {batchRows.length === 1 ? 'batch' : 'batches'}
                  </div>
                </div>

                {batchRows.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    No batches match the active date and scope filters.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600 bg-slate-50">
                          <th className="py-3 px-4">Date</th>
                          <th className="py-3 px-4">Batch / FG Lot</th>
                          <th className="py-3 px-4">Finished Product</th>
                          <th className="py-3 px-4 text-right">Target Size</th>
                          <th className="py-3 px-4 text-right">Weighed Input</th>
                          <th className="py-3 px-4 text-right">Actual Output</th>
                          <th className="py-3 px-4 text-right">Wastage</th>
                          <th className="py-3 px-4 text-right">Yield %</th>
                          <th className="py-3 px-4">Status</th>
                          {(onOpenComplianceBmr || canExportCompliance) && (
                            <th className="no-print py-3 px-4 text-right">BMR / CoA</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-sm">
                        {batchRows.map((b) => (
                          <tr key={b.id} className="hover:bg-blue-50/40 transition-colors">
                            <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                              {b.reportDate}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="font-mono text-xs font-semibold text-slate-900">
                                {b.batchNumber}
                              </div>
                              <div className="font-mono text-xs text-slate-500 mt-0.5">
                                {b.finishedLotCode}
                              </div>
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-900">{b.recipeName}</div>
                              <div className="text-xs text-slate-500 font-mono mt-0.5">
                                {b.recipeCode} · {b.recipeRevision} · {b.verifiedLotCount}/{b.totalLotCount} lots
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {formatKg(b.targetBatchSizeKg, 2, weightUnit)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                              <div>{formatKg(b.weighedInputKg, 2, weightUnit)}</div>
                              {Math.abs(b.overdoseVarianceKg) >= 0.005 && (
                                <div className="text-[11px] text-slate-500">
                                  var {formatSignedWeight(b.overdoseVarianceKg, weightUnit, 2)}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                              {b.isFinished ? formatKg(b.finishedOutputKg, 2, weightUnit) : '—'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                              {b.isFinished ? formatKg(b.totalWastageKg, 2, weightUnit) : '—'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                              {b.yieldRecoveryPct !== null ? `${b.yieldRecoveryPct.toFixed(2)}%` : 'In Progress'}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <StatusLabel status={b.status} />
                            </td>
                            {(onOpenComplianceBmr || canExportCompliance) && (
                              <td className="no-print py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  {canExportCompliance && (
                                    <>
                                      <button
                                        type="button"
                                        title={`Download BMR PDF (${b.batchNumber})`}
                                        onClick={() => {
                                          const fullBatch = db.batches.find((item) => item.id === b.id);
                                          if (!fullBatch) return;
                                          const recipe = db.recipes.find((r) => r.id === fullBatch.recipeId);
                                          exportBmrPdf({
                                            batch: fullBatch,
                                            recipe,
                                            materials: db.materials,
                                            lots: db.lots,
                                            weightUnit,
                                            exportedBy: activeUser.name
                                          });
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-[#0047B3] hover:text-[#0047B3] rounded"
                                      >
                                        <FileDown className="w-3 h-3" />
                                        <span>BMR PDF</span>
                                      </button>
                                      <button
                                        type="button"
                                        title={`Download CoA PDF (${b.finishedLotCode})`}
                                        onClick={() => {
                                          const fullBatch = db.batches.find((item) => item.id === b.id);
                                          if (!fullBatch) return;
                                          const recipe = db.recipes.find((r) => r.id === fullBatch.recipeId);
                                          exportCoaPdf({
                                            batch: fullBatch,
                                            recipe,
                                            materials: db.materials,
                                            lots: db.lots,
                                            weightUnit,
                                            exportedBy: activeUser.name
                                          });
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-[#0047B3] hover:text-[#0047B3] rounded"
                                      >
                                        <FileDown className="w-3 h-3" />
                                        <span>CoA PDF</span>
                                      </button>
                                    </>
                                  )}
                                  {onOpenComplianceBmr && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenComplianceBmr(b.id)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded"
                                    >
                                      <span>BMR</span>
                                      <ExternalLink className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Direct Inventory Scrap & QA Adjustments */}
              <section className="border border-slate-300 bg-white">
                <div className="px-5 py-4 border-b border-slate-200 bg-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-display font-semibold text-slate-900">
                      Direct Raw Material Scrap &amp; QA Stock Adjustments
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Inventory write-offs, spillage, expired stock disposal, and QA cycle-count adjustments in period
                    </p>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-600">
                    {scrapMovements.length} scrap · {qaAdjustments.length} QA adjustments
                  </div>
                </div>

                {scrapMovements.length === 0 && qaAdjustments.length === 0 ? (
                  <div className="p-6 text-xs text-slate-500">
                    No direct inventory scrap or QA stock adjustment movements recorded in this date range.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600 bg-slate-50">
                          <th className="py-3 px-4">Timestamp</th>
                          <th className="py-3 px-4">Movement Type</th>
                          <th className="py-3 px-4">Lot Code</th>
                          <th className="py-3 px-4">Raw Material</th>
                          <th className="py-3 px-4 text-right">Delta Mass</th>
                          <th className="py-3 px-4">Operator</th>
                          <th className="py-3 px-4">Reason / Notes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-xs">
                        {[...scrapMovements, ...qaAdjustments]
                          .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
                          .map((mov) => (
                            <tr key={mov.id} className="hover:bg-blue-50/40">
                              <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                                {mov.timestamp.slice(0, 16).replace('T', ' ')}
                              </td>
                              <td
                                className={`py-3 px-4 font-semibold whitespace-nowrap ${
                                  mov.type === 'Scrap / Waste' ? 'text-red-700' : 'text-amber-700'
                                }`}
                              >
                                {mov.type}
                              </td>
                              <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {mov.lotCode}
                              </td>
                              <td className="py-3 px-4 text-slate-800">{mov.materialName}</td>
                              <td
                                className={`py-3 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                                  mov.deltaKg < 0 ? 'text-red-700' : 'text-emerald-700'
                                }`}
                              >
                                {formatSignedWeight(mov.deltaKg, weightUnit, 3)}
                              </td>
                              <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                                {mov.operator}
                              </td>
                              <td className="py-3 px-4 text-slate-600">{mov.notes}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
