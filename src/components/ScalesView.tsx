import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Clock,
  Download,
  FileCheck,
  Network,
  Plus,
  Printer,
  Scale,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react';
import { api } from '../api/client';
import type {
  ManufacturingDatabase,
  ModbusByteOrder,
  ModbusDataType,
  ScaleCalibrationRecord,
  ScaleConnectionConfig,
  ScaleDevice,
  ScaleProtocolType,
  ScaleTestType,
  ScaleTransportMode,
  ScaleVerificationStandard,
  WorkstationUser
} from '../types';
import {
  displayToKg,
  downloadCsv,
  formatWeight,
  formatWeightNumber,
  kgToDisplay
} from '../utils/calculations';
import { hasPermission } from '../utils/permissions';
import { ScaleCalibrationModal } from './ScaleCalibrationModal';
import { ScaleConnectionModal } from './ScaleConnectionModal';

function getCertExpiryInfo(expiryDate?: string): {
  status: 'valid' | 'expiring' | 'expired' | 'unset';
  daysLeft: number | null;
  label: string;
} {
  if (!expiryDate) {
    return { status: 'unset', daysLeft: null, label: 'No Expiry Set' };
  }
  const todayStr = new Date().toISOString().slice(0, 10);
  const diffMs =
    new Date(`${expiryDate}T00:00:00Z`).getTime() - new Date(`${todayStr}T00:00:00Z`).getTime();
  const daysLeft = Math.round(diffMs / (24 * 3600 * 1000));
  if (daysLeft < 0) {
    return { status: 'expired', daysLeft, label: `Expired ${Math.abs(daysLeft)}d ago` };
  }
  if (daysLeft <= 14) {
    return {
      status: 'expiring',
      daysLeft,
      label: daysLeft === 0 ? 'Expires Today' : `Expires in ${daysLeft}d`
    };
  }
  return { status: 'valid', daysLeft, label: `Valid (${daysLeft}d left)` };
}

interface ScalesViewProps {
  db: ManufacturingDatabase;
  activeUser: WorkstationUser;
  onRefresh: () => Promise<void>;
}

const DEFAULT_CONNECTION: ScaleConnectionConfig = {
  transport: 'Simulated',
  protocol: 'Modbus TCP (FC03/FC04)',
  host: '192.168.10.25',
  port: 502,
  timeoutMs: 1500,
  pollIntervalMs: 500,
  modbusUnitId: 1,
  modbusFunctionCode: 3,
  modbusRegisterAddress: 0,
  modbusDataType: 'FLOAT32',
  modbusByteOrder: 'ABCD',
  scaleFactorToKg: 1,
  modbusZeroCoil: 0,
  modbusTareCoil: 1,
  baudRate: 9600,
  dataBits: 8,
  parity: 'None',
  stopBits: 1,
  lineEnding: 'CRLF',
  pollCommand: 'SI',
  zeroCommand: 'Z',
  tareCommand: 'T'
};

const CATEGORY_DEFAULTS: Record<
  ScaleDevice['category'],
  {
    model: string;
    minKg: string;
    maxKg: string;
    readabilityKg: string;
    testWeightKg: string;
    toleranceG: string;
  }
> = {
  'Micro Balance': {
    model: 'Minebea Intec PR 5220 · 0.001–5 kg',
    minKg: '0.001',
    maxKg: '5',
    readabilityKg: '0.001',
    testWeightKg: '2.0',
    toleranceG: '1.0'
  },
  'Bench Scale': {
    model: 'Mettler Toledo ICS685 · 1–60 kg',
    minKg: '1',
    maxKg: '60',
    readabilityKg: '0.005',
    testWeightKg: '20.0',
    toleranceG: '5.0'
  },
  'Floor Scale': {
    model: 'Minebea Intec Maxxis 5 · 50–1500 kg',
    minKg: '50',
    maxKg: '1500',
    readabilityKg: '0.05',
    testWeightKg: '50.0',
    toleranceG: '20.0'
  }
};

export function ScalesView({ db, activeUser, onRefresh }: ScalesViewProps) {
  const weightUnit = db.systemSettings?.weightUnit ?? 'kg';
  const canCalibrate = hasPermission(activeUser, 'action:calibrateScale');
  const canConfigureScale = hasPermission(activeUser, 'action:scaleConfig');

  const [activeSubTab, setActiveSubTab] = useState<'devices' | 'calibration'>('devices');
  const [categoryFilter, setCategoryFilter] = useState<'All' | ScaleDevice['category']>('All');
  const [search, setSearch] = useState('');

  // Calibration tab filters + cursor pagination
  const [calScaleFilter, setCalScaleFilter] = useState<string>('All');
  const [calResultFilter, setCalResultFilter] = useState<'All' | 'Passed' | 'Failed'>('All');
  const [calSearch, setCalSearch] = useState('');
  const [extraCalLogs, setExtraCalLogs] = useState<ScaleCalibrationRecord[]>([]);
  const [calHasMore, setCalHasMore] = useState<boolean>(
    db.pagination?.calibrationLogs?.hasMore ?? false
  );
  const [calCursor, setCalCursor] = useState<string | null>(
    db.pagination?.calibrationLogs?.nextCursor ?? null
  );
  const [loadingCalLogs, setLoadingCalLogs] = useState(false);

  // Active modals
  const [connScale, setConnScale] = useState<ScaleDevice | null>(null);
  const [calModalScaleId, setCalModalScaleId] = useState<string | null>(null);
  const [certRecord, setCertRecord] = useState<ScaleCalibrationRecord | null>(null);

  // Remove device 2-tap confirm
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  // Add Device modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [devName, setDevName] = useState('');
  const [devCategory, setDevCategory] = useState<ScaleDevice['category']>('Bench Scale');
  const [devModel, setDevModel] = useState(CATEGORY_DEFAULTS['Bench Scale'].model);
  const [devMinKg, setDevMinKg] = useState(CATEGORY_DEFAULTS['Bench Scale'].minKg);
  const [devMaxKg, setDevMaxKg] = useState(CATEGORY_DEFAULTS['Bench Scale'].maxKg);
  const [devReadabilityKg, setDevReadabilityKg] = useState(
    CATEGORY_DEFAULTS['Bench Scale'].readabilityKg
  );
  const [devTestWeightKg, setDevTestWeightKg] = useState(
    CATEGORY_DEFAULTS['Bench Scale'].testWeightKg
  );
  const [devToleranceG, setDevToleranceG] = useState(CATEGORY_DEFAULTS['Bench Scale'].toleranceG);
  const [devInitialCal, setDevInitialCal] = useState<'Calibrated' | 'Due Soon'>('Calibrated');
  const [devCertNumber, setDevCertNumber] = useState('');
  const [devCertExpiryDate, setDevCertExpiryDate] = useState(() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + 180);
    return d.toISOString().slice(0, 10);
  });
  const [devStandard, setDevStandard] = useState<ScaleVerificationStandard>('GWP™');
  const [devTestType, setDevTestType] = useState<ScaleTestType>('Sensitivity & Repeatability');
  const [devFreqHours, setDevFreqHours] = useState('168');
  const [devConn, setDevConn] = useState<ScaleConnectionConfig>(DEFAULT_CONNECTION);
  const [addError, setAddError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const filteredScales = useMemo(() => {
    const q = search.trim().toLowerCase();
    return db.scales.filter((sc) => {
      if (categoryFilter !== 'All' && sc.category !== categoryFilter) return false;
      if (!q) return true;
      const cfg = sc.connectionConfig;
      return (
        sc.name.toLowerCase().includes(q) ||
        sc.model.toLowerCase().includes(q) ||
        sc.category.toLowerCase().includes(q) ||
        (sc.certificateNumber || '').toLowerCase().includes(q) ||
        (cfg?.host || '').toLowerCase().includes(q) ||
        (cfg?.protocol || '').toLowerCase().includes(q) ||
        (cfg?.transport || '').toLowerCase().includes(q)
      );
    });
  }, [db.scales, categoryFilter, search]);

  useEffect(() => {
    setCalHasMore(db.pagination?.calibrationLogs?.hasMore ?? false);
    setCalCursor(db.pagination?.calibrationLogs?.nextCursor ?? null);
  }, [db.pagination?.calibrationLogs?.hasMore, db.pagination?.calibrationLogs?.nextCursor]);

  const allCalLogs = useMemo(() => {
    const map = new Map<string, ScaleCalibrationRecord>();
    for (const log of db.calibrationLogs) map.set(log.id, log);
    for (const log of extraCalLogs) {
      if (!map.has(log.id)) map.set(log.id, log);
    }
    return Array.from(map.values()).sort((a, b) =>
      (b.timestamp || '').localeCompare(a.timestamp || '')
    );
  }, [db.calibrationLogs, extraCalLogs]);

  const handleScaleFilterChange = async (nextScaleId: string) => {
    setCalScaleFilter(nextScaleId);
    setLoadingCalLogs(true);
    try {
      const page = await api.getCalibrationLogsPage({
        scaleId: nextScaleId === 'All' ? undefined : nextScaleId,
        limit: 25
      });
      setExtraCalLogs(page.items);
      setCalHasMore(page.hasMore);
      setCalCursor(page.nextCursor);
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Failed to load calibration logs.');
    } finally {
      setLoadingCalLogs(false);
    }
  };

  const handleLoadMoreCalLogs = async () => {
    if (!calCursor || loadingCalLogs) return;
    setLoadingCalLogs(true);
    try {
      const page = await api.getCalibrationLogsPage({
        scaleId: calScaleFilter === 'All' ? undefined : calScaleFilter,
        limit: 25,
        cursor: calCursor
      });
      setExtraCalLogs((prev) => [...prev, ...page.items]);
      setCalHasMore(page.hasMore);
      setCalCursor(page.nextCursor);
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Failed to load older calibration logs.');
    } finally {
      setLoadingCalLogs(false);
    }
  };

  const filteredCalLogs = useMemo(() => {
    const q = calSearch.trim().toLowerCase();
    return allCalLogs.filter((log) => {
      if (calScaleFilter !== 'All' && log.scaleId !== calScaleFilter) return false;
      if (calResultFilter === 'Passed' && !log.passed) return false;
      if (calResultFilter === 'Failed' && log.passed) return false;
      if (!q) return true;
      const weightsText = (log.weightChecks ?? [])
        .map((w) => `${w.label} ${w.weightClass ?? ''} ${w.weightSerial ?? ''}`)
        .join(' ')
        .toLowerCase();
      return (
        log.scaleName.toLowerCase().includes(q) ||
        log.operator.toLowerCase().includes(q) ||
        (log.certificateNumber || '').toLowerCase().includes(q) ||
        (log.certificateExpiryDate || '').toLowerCase().includes(q) ||
        (log.notes || '').toLowerCase().includes(q) ||
        weightsText.includes(q)
      );
    });
  }, [allCalLogs, calScaleFilter, calResultFilter, calSearch]);

  const calibratedCount = db.scales.filter((s) => s.calibrationStatus === 'Calibrated').length;
  const networkedCount = db.scales.filter(
    (s) => s.connectionConfig && s.connectionConfig.transport !== 'Simulated'
  ).length;
  const calLogsPassed = allCalLogs.filter((l) => l.passed).length;
  const certAlertCount = db.scales.filter((sc) => {
    const exp = getCertExpiryInfo(sc.certificateExpiryDate);
    return exp.status === 'expired' || exp.status === 'expiring';
  }).length;

  const openAddDeviceModal = () => {
    const nextNum = db.scales.length + 1;
    const defaults = CATEGORY_DEFAULTS['Bench Scale'];
    setDevName(`Station ${nextNum} Bench Scale`);
    setDevCategory('Bench Scale');
    setDevModel(defaults.model);
    setDevMinKg(String(kgToDisplay(Number(defaults.minKg), weightUnit)));
    setDevMaxKg(String(kgToDisplay(Number(defaults.maxKg), weightUnit)));
    setDevReadabilityKg(String(kgToDisplay(Number(defaults.readabilityKg), weightUnit)));
    setDevTestWeightKg(String(kgToDisplay(Number(defaults.testWeightKg), weightUnit)));
    setDevToleranceG(defaults.toleranceG);
    setDevInitialCal('Calibrated');
    setDevCertNumber('');
    const nextSixMo = new Date();
    nextSixMo.setUTCDate(nextSixMo.getUTCDate() + 180);
    setDevCertExpiryDate(nextSixMo.toISOString().slice(0, 10));
    setDevConn({
      ...DEFAULT_CONNECTION,
      host: `192.168.10.${20 + nextNum}`
    });
    setAddError(null);
    setShowAddModal(true);
  };

  const handleCategorySwitch = (cat: ScaleDevice['category']) => {
    setDevCategory(cat);
    const d = CATEGORY_DEFAULTS[cat];
    setDevModel(d.model);
    setDevMinKg(String(kgToDisplay(Number(d.minKg), weightUnit)));
    setDevMaxKg(String(kgToDisplay(Number(d.maxKg), weightUnit)));
    setDevReadabilityKg(String(kgToDisplay(Number(d.readabilityKg), weightUnit)));
    setDevTestWeightKg(String(kgToDisplay(Number(d.testWeightKg), weightUnit)));
    setDevToleranceG(d.toleranceG);
  };

  const handleCreateDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    setSaving(true);
    try {
      await api.createScale({
        name: devName,
        model: devModel,
        category: devCategory,
        minKg: displayToKg(Number(devMinKg), weightUnit),
        maxKg: displayToKg(Number(devMaxKg), weightUnit),
        readabilityKg: displayToKg(Number(devReadabilityKg), weightUnit),
        testWeightKg: displayToKg(Number(devTestWeightKg), weightUnit),
        toleranceG: Number(devToleranceG),
        calibrationStatus: devInitialCal,
        certificateNumber: devCertNumber.trim() || undefined,
        certificateExpiryDate: devCertExpiryDate || undefined,
        routineTestPlan: {
          standard: devStandard,
          testType: devTestType,
          frequencyHours: Number(devFreqHours) || 168
        },
        connectionConfig: devConn
      });
      await onRefresh();
      setShowAddModal(false);
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Failed to register scale device.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDevice = async (scaleId: string) => {
    setPageError(null);
    setSaving(true);
    try {
      await api.deleteScale(scaleId);
      setConfirmDeleteId(null);
      await onRefresh();
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Failed to remove scale device.');
    } finally {
      setSaving(false);
    }
  };

  const exportCalibrationCsv = () => {
    const dec = weightUnit === 'g' ? 1 : 3;
    downloadCsv(
      `batchledger-scale-calibration-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Timestamp',
        'Certificate #',
        'Cert Expiry Date',
        'Scale ID',
        'Scale Name',
        'Standard',
        'Test Method',
        `Reference (${weightUnit})`,
        `Measured (${weightUnit})`,
        'Max Deviation (g)',
        'Weight Points',
        'Passed',
        'Operator',
        'Notes'
      ],
      db.calibrationLogs.map((log) => [
        log.timestamp,
        log.certificateNumber ?? log.id,
        log.certificateExpiryDate ?? '',
        log.scaleId,
        log.scaleName,
        log.standard ?? 'GWP™',
        log.testType ?? 'Sensitivity & Repeatability',
        kgToDisplay(log.referenceWeightKg, weightUnit).toFixed(dec),
        kgToDisplay(log.measuredWeightKg, weightUnit).toFixed(dec),
        log.deviationG.toFixed(2),
        (log.weightChecks ?? [])
          .map(
            (w) =>
              `${w.label}${w.weightClass ? ` [${w.weightClass}]` : ''}: ${kgToDisplay(w.referenceWeightKg, weightUnit).toFixed(dec)}->${kgToDisplay(w.measuredWeightKg, weightUnit).toFixed(dec)} ${weightUnit} (${w.deviationG >= 0 ? '+' : ''}${w.deviationG.toFixed(2)}g)`
          )
          .join(' | '),
        log.passed ? 'PASS' : 'FAIL',
        log.operator,
        log.notes ?? ''
      ])
    );
  };

  const isAddModbus =
    devConn.transport === 'Modbus TCP' || devConn.protocol === 'Modbus TCP (FC03/FC04)';
  const isAddSimulated = devConn.transport === 'Simulated';

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 border border-slate-300 bg-white divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-600">Registered Scale Devices</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {db.scales.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Micro, bench &amp; floor load-cell terminals
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-600">Calibration Readiness</div>
          <div className="mt-2 text-2xl font-semibold text-emerald-700 font-mono tabular-nums">
            {calibratedCount} / {db.scales.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Out-of-tolerance devices lock weighing automatically
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-600">LAN / Modbus Connected</div>
          <div className="mt-2 text-2xl font-semibold text-[#0047B3] font-mono tabular-nums">
            {networkedCount} / {db.scales.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {db.scales.length - networkedCount} in simulated mode
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-600">Verification Log Entries</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {db.calibrationLogs.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {calLogsPassed} passed check-weight tests
          </div>
        </div>
      </section>

      {/* Dedicated Sub-Tabs + Global Calibration Check CTA */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-slate-300 bg-white px-4 py-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded">
          <button
            type="button"
            onClick={() => setActiveSubTab('devices')}
            className={`touch-key inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
              activeSubTab === 'devices'
                ? 'bg-[#0047B3] text-white'
                : 'text-slate-700 hover:bg-slate-200/70'
            }`}
          >
            <Network className="w-3.5 h-3.5" />
            <span>Scale Devices &amp; Links ({db.scales.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('calibration')}
            className={`touch-key inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
              activeSubTab === 'calibration'
                ? 'bg-[#0047B3] text-white'
                : 'text-slate-700 hover:bg-slate-200/70'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Calibration Checks &amp; Certs ({db.calibrationLogs.length})</span>
            {certAlertCount > 0 && (
              <span
                className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded ${
                  activeSubTab === 'calibration'
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-amber-100 text-amber-900 border border-amber-300'
                }`}
              >
                {certAlertCount} Due
              </span>
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={exportCalibrationCsv}
            className="touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Cal Log</span>
          </button>
          {canCalibrate && db.scales.length > 0 && (
            <button
              type="button"
              onClick={() => setCalModalScaleId(db.scales[0].id)}
              className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded whitespace-nowrap"
            >
              <Scale className="w-3.5 h-3.5" />
              <span>Log Calibration Check</span>
            </button>
          )}
          {canConfigureScale && (
            <button
              type="button"
              onClick={openAddDeviceModal}
              className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Scale Device</span>
            </button>
          )}
        </div>
      </div>

      {pageError && (
        <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded flex items-center justify-between">
          <span>{pageError}</span>
          <button
            type="button"
            onClick={() => setPageError(null)}
            className="text-xs underline text-red-800 font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {activeSubTab === 'devices' ? (
        <>
          {/* Device Filter Toolbar */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border border-slate-300 bg-white p-4">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded">
              {(['All', 'Micro Balance', 'Bench Scale', 'Floor Scale'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`touch-key px-3.5 py-2 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                    categoryFilter === cat
                      ? 'bg-[#0047B3] text-white'
                      : 'text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search scale, cert #, IP, protocol..."
              className="touch-key w-full sm:w-72 px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0047B3]"
            />
          </div>

          {/* Registered Scale Devices Table */}
          <section className="border border-slate-300 bg-white overflow-x-auto">
            <div className="p-4 border-b border-slate-200 bg-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-display font-semibold text-slate-900">
                  Registered Weighing Scales &amp; Balances
                </h2>
                <p className="text-xs text-slate-600">
                  Auto-selected by target setpoint weight in the Weighing Terminal; configure LAN, Modbus TCP, or log calibration checks
                </p>
              </div>
              {!canConfigureScale && (
                <span className="text-xs text-slate-600">
                  Administrator (Level 4) required to add devices or edit LAN/Modbus settings
                </span>
              )}
            </div>

            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  <th className="py-3 px-4">Scale &amp; Model</th>
                  <th className="py-3 px-4">Communication &amp; LAN / Modbus</th>
                  <th className="py-3 px-4">Range &amp; Readability</th>
                  <th className="py-3 px-4">Test Weight / Tol</th>
                  <th className="py-3 px-4">Last Calibrated &amp; Cert Expiry</th>
                  <th className="py-3 px-4">Cal Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredScales.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 px-4 text-center text-slate-600">
                      No scale devices match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredScales.map((sc) => {
                    const cfg = sc.connectionConfig;
                    const connStatus =
                      sc.connectionStatus ??
                      (cfg?.transport === 'Simulated' || !cfg ? 'Simulated' : 'Disconnected');
                    const isConfirmingDelete = confirmDeleteId === sc.id;
                    const certInfo = getCertExpiryInfo(sc.certificateExpiryDate);

                    return (
                      <tr key={sc.id} className="hover:bg-blue-50/40">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{sc.name}</div>
                          <div className="text-[11px] text-slate-600 mt-0.5">
                            {sc.category} · <span className="font-mono">{sc.model}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-slate-900">
                              {cfg?.transport ?? 'Simulated'}
                            </span>
                            <span
                              className={`font-mono text-[11px] font-semibold ${
                                connStatus === 'Connected'
                                  ? 'text-emerald-700'
                                  : connStatus === 'Error'
                                  ? 'text-red-700'
                                  : connStatus === 'Simulated'
                                  ? 'text-[#0047B3]'
                                  : 'text-amber-700'
                              }`}
                            >
                              [{connStatus}]
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-slate-600 mt-0.5">
                            {cfg && cfg.transport !== 'Simulated'
                              ? `${cfg.host}:${cfg.port} · ${cfg.protocol}`
                              : `Preset: ${cfg?.protocol ?? 'Simulated Load Cell'}`}
                          </div>
                          {cfg &&
                            (cfg.transport === 'Modbus TCP' ||
                              cfg.protocol === 'Modbus TCP (FC03/FC04)') && (
                              <div className="font-mono text-[11px] text-slate-500">
                                Unit {cfg.modbusUnitId} · FC0{cfg.modbusFunctionCode} · Reg{' '}
                                {cfg.modbusRegisterAddress} ({cfg.modbusDataType}/{cfg.modbusByteOrder})
                              </div>
                            )}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-800">
                          {formatWeightNumber(sc.minKg, weightUnit, 3)}–{formatWeightNumber(sc.maxKg, weightUnit, 2)} {weightUnit} (d = {formatWeight(sc.readabilityKg, weightUnit, 3)})
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-800">
                          {formatWeight(sc.testWeightKg, weightUnit, 1)} · ±{sc.toleranceG} g
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-700">
                          <div>{sc.lastCalibratedAt.slice(0, 16).replace('T', ' ')}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="text-slate-600">
                              Cert Exp: {sc.certificateExpiryDate ?? 'Unset'}
                            </span>
                            <span
                              className={`font-semibold ${
                                certInfo.status === 'expired'
                                  ? 'text-red-700'
                                  : certInfo.status === 'expiring'
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                              }`}
                            >
                              ({certInfo.label})
                            </span>
                          </div>
                          {sc.routineTestPlan && (
                            <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#0047B3]">
                              <Clock className="w-3 h-3" />
                              <span>
                                {sc.routineTestPlan.standard} · Every {sc.routineTestPlan.frequencyHours}h
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`font-semibold ${
                              sc.calibrationStatus === 'Calibrated'
                                ? 'text-emerald-700'
                                : sc.calibrationStatus === 'Due Soon'
                                ? 'text-amber-700'
                                : 'text-red-700'
                            }`}
                          >
                            {sc.calibrationStatus}
                          </span>
                          {sc.certificateNumber && (
                            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                              {sc.certificateNumber}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            {(canConfigureScale || canCalibrate) && (
                              <button
                                type="button"
                                onClick={() => setConnScale(sc)}
                                className="touch-key inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-[#0047B3] hover:text-[#0047B3] rounded whitespace-nowrap"
                              >
                                <Network className="w-3.5 h-3.5 text-[#0047B3]" />
                                <span>{canConfigureScale ? 'LAN / Modbus' : 'Test Link'}</span>
                              </button>
                            )}
                            {canCalibrate && (
                              <button
                                type="button"
                                onClick={() => setCalModalScaleId(sc.id)}
                                className="touch-key inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded whitespace-nowrap"
                              >
                                <Scale className="w-3.5 h-3.5" />
                                <span>Log Check</span>
                              </button>
                            )}
                            {canConfigureScale && db.scales.length > 1 && (
                              isConfirmingDelete ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => void handleDeleteDevice(sc.id)}
                                    className="touch-key px-2.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded whitespace-nowrap"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="touch-key px-2.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:border-slate-500"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(sc.id)}
                                  title="Remove scale device"
                                  aria-label={`Remove ${sc.name}`}
                                  className="touch-key px-2.5 py-2 text-xs font-semibold text-slate-500 hover:text-red-700 bg-white border border-slate-300 hover:border-red-400 rounded"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )
                            )}
                            {!canCalibrate && !canConfigureScale && (
                              <span className="text-xs text-slate-500">Read-Only</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </section>
        </>
      ) : (
        /* Dedicated Calibration Checks & Certification Expiry Tab */
        <div className="space-y-6">
          {/* Active Scale Certification Expiry Matrix */}
          <section className="border border-slate-300 bg-white overflow-hidden">
            <div className="p-4 border-b border-slate-200 bg-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-display font-semibold text-slate-900">
                  Scale Certification Expiry &amp; Check Readiness
                </h2>
                <p className="text-xs text-slate-600">
                  Track external/internal calibration certificates, expiry dates, and launch new check-weight verifications
                </p>
              </div>
              {certAlertCount > 0 && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <span>{certAlertCount} scale certificate(s) expiring within 14 days or expired</span>
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200">
              {db.scales.map((sc) => {
                const certInfo = getCertExpiryInfo(sc.certificateExpiryDate);
                return (
                  <div key={sc.id} className="p-4 flex flex-col justify-between gap-3">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-slate-900">{sc.name}</div>
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                            {sc.category} · Tol ±{sc.toleranceG} g
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-mono font-bold rounded border shrink-0 ${
                            sc.calibrationStatus === 'Out of Tolerance' || certInfo.status === 'expired'
                              ? 'bg-red-50 border-red-300 text-red-700'
                              : certInfo.status === 'expiring' || sc.calibrationStatus === 'Due Soon'
                              ? 'bg-amber-50 border-amber-300 text-amber-800'
                              : 'bg-emerald-50 border-emerald-300 text-emerald-700'
                          }`}
                        >
                          {certInfo.status === 'expired'
                            ? 'CERT EXPIRED'
                            : certInfo.status === 'expiring'
                            ? 'EXPIRING SOON'
                            : sc.calibrationStatus.toUpperCase()}
                        </span>
                      </div>

                      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <dt className="text-[11px] text-slate-500">Active Certificate</dt>
                          <dd className="font-mono font-semibold text-slate-900">
                            {sc.certificateNumber ?? '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-slate-500">Cert Expiry Date</dt>
                          <dd
                            className={`font-mono font-semibold ${
                              certInfo.status === 'expired'
                                ? 'text-red-700'
                                : certInfo.status === 'expiring'
                                ? 'text-amber-700'
                                : 'text-slate-900'
                            }`}
                          >
                            {sc.certificateExpiryDate ?? 'Unset'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-slate-500">Default Check Weight</dt>
                          <dd className="font-mono text-slate-800">
                            {formatWeight(sc.testWeightKg, weightUnit, 2)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-slate-500">Last Verified</dt>
                          <dd className="font-mono text-slate-700">
                            {sc.lastCalibratedAt.slice(0, 10)}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    {canCalibrate && (
                      <button
                        type="button"
                        onClick={() => setCalModalScaleId(sc.id)}
                        className="touch-key w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded"
                      >
                        <Scale className="w-3.5 h-3.5" />
                        <span>Log Calibration Check</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Calibration Log Filters */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border border-slate-300 bg-white p-4">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={calScaleFilter}
                onChange={(e) => void handleScaleFilterChange(e.target.value)}
                className="touch-key px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
              >
                <option value="All">All Weigh Scales</option>
                {db.scales.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.name}
                  </option>
                ))}
              </select>

              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-300 rounded">
                {(['All', 'Passed', 'Failed'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setCalResultFilter(r)}
                    className={`touch-key px-3 py-1.5 text-xs font-semibold rounded transition-colors ${
                      calResultFilter === r
                        ? 'bg-[#0047B3] text-white'
                        : 'text-slate-700 hover:bg-slate-200/70'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <input
              type="text"
              value={calSearch}
              onChange={(e) => setCalSearch(e.target.value)}
              placeholder="Search cert #, weight serial, operator..."
              className="touch-key w-full sm:w-72 px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0047B3]"
            />
          </div>

          {/* Scale Calibration Test History */}
          <section className="border border-slate-300 bg-white overflow-x-auto">
            <div className="p-4 border-b border-slate-200 bg-slate-100 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-display font-semibold text-slate-900">
                Scale Calibration Checks &amp; Weight Verification Log
              </h2>
              <span className="text-xs font-mono text-slate-600">
                Showing {filteredCalLogs.length} of {db.calibrationLogs.length} record(s)
              </span>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Scale &amp; Standard</th>
                  <th className="py-3 px-4">Test Weights Logged ({weightUnit})</th>
                  <th className="py-3 px-4 text-right">Max Deviation</th>
                  <th className="py-3 px-4">Result</th>
                  <th className="py-3 px-4">Cert Expiry</th>
                  <th className="py-3 px-4">Operator &amp; Notes</th>
                  <th className="py-3 px-4 text-right">Certificate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredCalLogs.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 px-4 text-center text-slate-600">
                      No calibration check entries match the current filters.
                    </td>
                  </tr>
                ) : (
                  filteredCalLogs.map((log) => {
                    const weights = log.weightChecks ?? [];
                    const certInfo = getCertExpiryInfo(log.certificateExpiryDate);
                    return (
                      <tr key={log.id} className="hover:bg-blue-50/40 align-top">
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {log.timestamp.slice(0, 16).replace('T', ' ')}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{log.scaleName}</div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {log.standard ?? 'GWP™'} · {log.testType ?? 'Sensitivity & Repeatability'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {weights.length > 0 ? (
                            <div className="space-y-1">
                              {weights.map((pt) => (
                                <div
                                  key={pt.id}
                                  className="font-mono text-[11px] tabular-nums text-slate-800 flex flex-wrap items-center gap-1.5"
                                >
                                  <span className="font-semibold text-slate-700">{pt.label}:</span>
                                  <span>
                                    {formatWeightNumber(pt.referenceWeightKg, weightUnit, 3)} →{' '}
                                    {formatWeightNumber(pt.measuredWeightKg, weightUnit, 3)}{' '}
                                    {weightUnit}
                                  </span>
                                  {pt.weightClass && (
                                    <span className="px-1 py-0.2 bg-slate-100 border border-slate-300 rounded text-[10px]">
                                      {pt.weightClass}
                                      {pt.weightSerial ? ` · ${pt.weightSerial}` : ''}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="font-mono text-[11px] tabular-nums text-slate-800">
                              {formatWeightNumber(log.referenceWeightKg, weightUnit, 3)} →{' '}
                              {formatWeightNumber(log.measuredWeightKg, weightUnit, 3)} {weightUnit}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          {log.deviationG >= 0
                            ? `+${log.deviationG.toFixed(2)}g`
                            : `${log.deviationG.toFixed(2)}g`}
                        </td>
                        <td className="py-3 px-4 font-semibold whitespace-nowrap">
                          {log.passed ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700">
                              <Check className="w-3.5 h-3.5" /> PASS
                            </span>
                          ) : (
                            <span className="text-red-700">FAIL</span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono whitespace-nowrap">
                          <div className="text-slate-900 font-medium">
                            {log.certificateExpiryDate ?? '—'}
                          </div>
                          {log.certificateExpiryDate && (
                            <div
                              className={`text-[11px] ${
                                certInfo.status === 'expired'
                                  ? 'text-red-700 font-semibold'
                                  : certInfo.status === 'expiring'
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-slate-500'
                              }`}
                            >
                              {certInfo.label}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          <div className="font-medium text-slate-900">{log.operator}</div>
                          {log.notes && (
                            <div className="text-[11px] text-slate-600 mt-0.5">{log.notes}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setCertRecord(log)}
                            className="touch-key inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded whitespace-nowrap"
                          >
                            <FileCheck className="w-3.5 h-3.5" />
                            <span>{log.certificateNumber ?? 'View ACC'}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            {calHasMore && (
              <div className="p-3 border-t border-slate-200 bg-slate-50 flex justify-center">
                <button
                  type="button"
                  disabled={loadingCalLogs}
                  onClick={() => void handleLoadMoreCalLogs()}
                  className="touch-key px-4 py-2 text-xs font-semibold text-[#0047B3] bg-white border border-slate-300 hover:border-[#0047B3] rounded disabled:opacity-50"
                >
                  {loadingCalLogs ? 'Loading...' : 'Load Older Calibration Records'}
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Add Scale Device Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-300 rounded w-full max-w-3xl my-4 shadow-xl overflow-hidden">
            <div className="px-5 py-4 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between text-white">
              <div>
                <h2 className="text-base font-display font-bold text-white">
                  Add Weighing Scale Device
                </h2>
                <p className="text-xs text-blue-100 mt-0.5">
                  Register scale capacity, calibration check-weight limits, and LAN / Modbus interface
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="touch-key px-3 py-2 text-xs font-semibold text-blue-100 hover:text-white border border-blue-400/50 rounded inline-flex items-center gap-1.5"
              >
                <X className="w-4 h-4" />
                <span>Close</span>
              </button>
            </div>

            <form onSubmit={handleCreateDevice} className="p-5 space-y-5 max-h-[82vh] overflow-y-auto">
              {addError && (
                <div className="p-3 bg-red-50 border border-red-300 rounded text-xs text-red-800">
                  {addError}
                </div>
              )}

              {/* Scale Class Quick Fill */}
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-2">Scale Class</div>
                <div className="grid grid-cols-3 gap-2">
                  {(['Micro Balance', 'Bench Scale', 'Floor Scale'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleCategorySwitch(cat)}
                      className={`touch-key px-3 py-2.5 text-xs font-semibold rounded border text-center transition-colors ${
                        devCategory === cat
                          ? 'bg-[#0047B3] border-[#003380] text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:border-slate-500'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {/* Identity & Specs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Station / Scale Name
                  </label>
                  <input
                    required
                    value={devName}
                    onChange={(e) => setDevName(e.target.value)}
                    placeholder="Station 2 Checkweigher"
                    className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Manufacturer &amp; Model
                  </label>
                  <input
                    required
                    value={devModel}
                    onChange={(e) => setDevModel(e.target.value)}
                    placeholder="Mettler Toledo ICS685 · 1–60 kg"
                    className="touch-key w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Min ({weightUnit})</label>
                  <input
                    required
                    type="number"
                    step={weightUnit === 'g' ? '0.1' : '0.001'}
                    min="0"
                    value={devMinKg}
                    onChange={(e) => setDevMinKg(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Max ({weightUnit})</label>
                  <input
                    required
                    type="number"
                    step={weightUnit === 'g' ? '1' : '0.1'}
                    min="0.1"
                    value={devMaxKg}
                    onChange={(e) => setDevMaxKg(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Readability d ({weightUnit})</label>
                  <input
                    required
                    type="number"
                    step={weightUnit === 'g' ? '0.1' : '0.0001'}
                    min="0.0001"
                    value={devReadabilityKg}
                    onChange={(e) => setDevReadabilityKg(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Check Weight ({weightUnit})</label>
                  <input
                    required
                    type="number"
                    step={weightUnit === 'g' ? '1' : '0.001'}
                    min="0.001"
                    value={devTestWeightKg}
                    onChange={(e) => setDevTestWeightKg(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Tolerance (±g)</label>
                  <input
                    required
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={devToleranceG}
                    onChange={(e) => setDevToleranceG(e.target.value)}
                    className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
              </div>

              {/* Routine Verification Plan & Initial Certification */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 p-3.5 border border-slate-300 bg-slate-50 rounded items-end">
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">
                    Verification Standard
                  </label>
                  <select
                    value={devStandard}
                    onChange={(e) => setDevStandard(e.target.value as ScaleVerificationStandard)}
                    className="touch-key w-full h-11 px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
                  >
                    <option value="GWP™">GWP™ (Risk-Based)</option>
                    <option value="OIML R76">OIML R76</option>
                    <option value="NTEP HB44">NTEP HB44</option>
                    <option value="USP <41>">USP &lt;41&gt; Pharma</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Routine Test Type</label>
                  <select
                    value={devTestType}
                    onChange={(e) => setDevTestType(e.target.value as ScaleTestType)}
                    className="touch-key w-full h-11 px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
                  >
                    <option value="Sensitivity & Repeatability">Sensitivity &amp; Repeatability</option>
                    <option value="Eccentricity + Repeatability">Eccentricity + Repeatability</option>
                    <option value="Single-Point Check">Single-Point Check</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">
                    Check Frequency
                  </label>
                  <select
                    value={devFreqHours}
                    onChange={(e) => setDevFreqHours(e.target.value)}
                    className="touch-key w-full h-11 px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                  >
                    <option value="24">Every 24h (Daily)</option>
                    <option value="168">Every 168h (Weekly)</option>
                    <option value="720">Every 720h (Monthly)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Initial Cert #</label>
                  <input
                    value={devCertNumber}
                    onChange={(e) => setDevCertNumber(e.target.value)}
                    placeholder="ACC-..."
                    className="touch-key w-full h-11 px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Cert Expiry Date</label>
                  <input
                    type="date"
                    value={devCertExpiryDate}
                    onChange={(e) => setDevCertExpiryDate(e.target.value)}
                    className="touch-key w-full h-11 px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                  />
                </div>
              </div>

              {/* Communication Setup */}
              <div className="p-4 border border-slate-300 bg-slate-50 rounded space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900">
                    Initial Communication Link (LAN / Protocol / Modbus)
                  </div>
                  <select
                    value={devInitialCal}
                    onChange={(e) =>
                      setDevInitialCal(e.target.value === 'Due Soon' ? 'Due Soon' : 'Calibrated')
                    }
                    className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white text-slate-800"
                  >
                    <option value="Calibrated">Initial Status: Calibrated (Ready)</option>
                    <option value="Due Soon">Initial Status: Due Soon (Needs Check)</option>
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Transport Mode</label>
                    <select
                      value={devConn.transport}
                      onChange={(e) => {
                        const transport = e.target.value as ScaleTransportMode;
                        setDevConn((prev) => ({
                          ...prev,
                          transport,
                          protocol:
                            transport === 'Simulated'
                              ? 'Simulated Load Cell'
                              : transport === 'Modbus TCP'
                              ? 'Modbus TCP (FC03/FC04)'
                              : 'Mettler Toledo MT-SICS',
                          port:
                            transport === 'Modbus TCP'
                              ? 502
                              : transport === 'Serial-to-LAN Gateway'
                              ? 4001
                              : 1701
                        }));
                      }}
                      className="touch-key w-full px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
                    >
                      <option value="Simulated">Simulated (In-Memory)</option>
                      <option value="Modbus TCP">Modbus TCP (Ethernet)</option>
                      <option value="LAN TCP Socket">LAN TCP Socket</option>
                      <option value="Serial-to-LAN Gateway">Serial-to-LAN Gateway</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Protocol</label>
                    <select
                      disabled={isAddSimulated}
                      value={devConn.protocol}
                      onChange={(e) =>
                        setDevConn((prev) => ({
                          ...prev,
                          protocol: e.target.value as ScaleProtocolType
                        }))
                      }
                      className="touch-key w-full px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      <option value="Simulated Load Cell">Simulated Load Cell</option>
                      <option value="Modbus TCP (FC03/FC04)">Modbus TCP (FC03/FC04)</option>
                      <option value="Minebea Intec SBI / xBPI">Minebea Intec SBI / xBPI</option>
                      <option value="Mettler Toledo MT-SICS">Mettler Toledo MT-SICS</option>
                      <option value="Toledo Continuous">Toledo Continuous Output</option>
                      <option value="OHAUS / Generic ASCII">OHAUS / Generic ASCII</option>
                    </select>
                  </div>
                </div>

                {!isAddSimulated && (
                  <>
                    <div className="grid grid-cols-3 gap-3">
                      <div className="col-span-2">
                        <label className="block text-[11px] text-slate-600 mb-1">
                          Scale IP / Hostname
                        </label>
                        <input
                          value={devConn.host}
                          onChange={(e) =>
                            setDevConn((prev) => ({ ...prev, host: e.target.value }))
                          }
                          placeholder="192.168.10.25"
                          className="touch-key w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">TCP Port</label>
                        <input
                          type="number"
                          min={1}
                          max={65535}
                          value={devConn.port}
                          onChange={(e) =>
                            setDevConn((prev) => ({ ...prev, port: Number(e.target.value) || 502 }))
                          }
                          className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                        />
                      </div>
                    </div>

                    {isAddModbus && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">Unit ID</label>
                          <input
                            type="number"
                            min={1}
                            max={247}
                            value={devConn.modbusUnitId}
                            onChange={(e) =>
                              setDevConn((prev) => ({
                                ...prev,
                                modbusUnitId: Number(e.target.value) || 1
                              }))
                            }
                            className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">Reg Addr</label>
                          <input
                            type="number"
                            min={0}
                            max={65535}
                            value={devConn.modbusRegisterAddress}
                            onChange={(e) =>
                              setDevConn((prev) => ({
                                ...prev,
                                modbusRegisterAddress: Number(e.target.value) || 0
                              }))
                            }
                            className="touch-key w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">Data Type</label>
                          <select
                            value={devConn.modbusDataType}
                            onChange={(e) =>
                              setDevConn((prev) => ({
                                ...prev,
                                modbusDataType: e.target.value as ModbusDataType
                              }))
                            }
                            className="touch-key w-full px-2 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                          >
                            <option value="FLOAT32">FLOAT32</option>
                            <option value="INT32">INT32</option>
                            <option value="UINT32">UINT32</option>
                            <option value="INT16">INT16</option>
                            <option value="UINT16">UINT16</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">Byte Order</label>
                          <select
                            value={devConn.modbusByteOrder}
                            onChange={(e) =>
                              setDevConn((prev) => ({
                                ...prev,
                                modbusByteOrder: e.target.value as ModbusByteOrder
                              }))
                            }
                            className="touch-key w-full px-2 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                          >
                            <option value="ABCD">ABCD</option>
                            <option value="CDAB">CDAB</option>
                            <option value="BADC">BADC</option>
                            <option value="DCBA">DCBA</option>
                          </select>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="touch-key px-4 py-2.5 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:border-slate-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="touch-key px-5 py-2.5 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-50"
                >
                  {saving ? 'Adding Device...' : 'Register Scale Device'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dedicated Scale Calibration Check Modal */}
      {calModalScaleId !== null && (
        <ScaleCalibrationModal
          scales={db.scales}
          initialScaleId={calModalScaleId || undefined}
          activeUser={activeUser}
          weightUnit={weightUnit}
          onClose={() => setCalModalScaleId(null)}
          onSaved={onRefresh}
        />
      )}

      {connScale && (
        <ScaleConnectionModal
          scale={connScale}
          canEdit={canConfigureScale}
          weightUnit={weightUnit}
          onClose={() => setConnScale(null)}
          onSaved={onRefresh}
        />
      )}

      {/* Printable Accuracy Calibration Certificate (ACC) Modal */}
      {certRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="print-only-full bg-white border border-slate-300 rounded-lg shadow-xl max-w-xl w-full overflow-hidden my-4">
            <div className="no-print px-6 py-4 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between text-white">
              <div>
                <h2 className="text-base font-display font-semibold text-white">
                  Accuracy Calibration Certificate (ACC)
                </h2>
                <p className="text-xs font-mono text-blue-100 mt-0.5">
                  {certRecord.certificateNumber ?? certRecord.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCertRecord(null)}
                className="touch-key px-3 py-1.5 text-xs font-semibold text-blue-100 hover:text-white"
              >
                Close
              </button>
            </div>
            <div className="p-6 space-y-5 text-xs text-slate-800">
              <div className="pb-4 border-b border-slate-300 flex items-start justify-between gap-4">
                <div>
                  <div className="font-mono text-[11px] text-slate-500">
                    METROLOGY VERIFICATION CERTIFICATE
                  </div>
                  <div className="mt-1 text-lg font-display font-bold text-slate-900">
                    {certRecord.scaleName}
                  </div>
                  <div className="font-mono text-slate-600 mt-0.5">
                    Cert #: {certRecord.certificateNumber ?? certRecord.id}
                  </div>
                </div>
                <div
                  className={`px-3 py-1.5 font-mono font-bold border rounded ${
                    certRecord.passed
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-800'
                      : 'bg-red-50 border-red-400 text-red-800'
                  }`}
                >
                  {certRecord.passed ? 'CERTIFIED PASS' : 'OUT OF TOLERANCE'}
                </div>
              </div>

              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                <div>
                  <dt className="text-slate-500">Verification Standard</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-slate-900">
                    {certRecord.standard ?? 'GWP™'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Test Procedure</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {certRecord.testType ?? 'Sensitivity & Repeatability'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Certification Expiry Date</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-[#0047B3] flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>{certRecord.certificateExpiryDate ?? 'Unset'}</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Primary Reference Weight</dt>
                  <dd className="mt-0.5 font-mono tabular-nums font-semibold text-slate-900">
                    {formatWeight(certRecord.referenceWeightKg, weightUnit, 3)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Primary Measured Indication</dt>
                  <dd className="mt-0.5 font-mono tabular-nums font-semibold text-slate-900">
                    {formatWeight(certRecord.measuredWeightKg, weightUnit, 3)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Max Deviation</dt>
                  <dd className="mt-0.5 font-mono tabular-nums font-semibold text-[#0047B3]">
                    {certRecord.deviationG >= 0
                      ? `+${certRecord.deviationG.toFixed(2)} g`
                      : `${certRecord.deviationG.toFixed(2)} g`}
                  </dd>
                </div>
                <div className="col-span-2 sm:col-span-3">
                  <dt className="text-slate-500">Verified By &amp; Timestamp</dt>
                  <dd className="mt-0.5 font-mono text-slate-900">
                    {certRecord.operator} · {certRecord.timestamp.slice(0, 19).replace('T', ' ')}
                  </dd>
                </div>
              </dl>

              {certRecord.weightChecks && certRecord.weightChecks.length > 0 && (
                <div className="border border-slate-200 rounded overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-semibold text-slate-800">
                    Test Weight Points Verified ({certRecord.weightChecks.length})
                  </div>
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 px-3">Point</th>
                        <th className="py-2 px-3">Class / Serial</th>
                        <th className="py-2 px-3 text-right">Ref ({weightUnit})</th>
                        <th className="py-2 px-3 text-right">Meas ({weightUnit})</th>
                        <th className="py-2 px-3 text-right">Dev (g)</th>
                        <th className="py-2 px-3 text-center">Result</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {certRecord.weightChecks.map((pt) => (
                        <tr key={pt.id}>
                          <td className="py-2 px-3 font-medium text-slate-900">{pt.label}</td>
                          <td className="py-2 px-3 font-mono text-slate-600">
                            {pt.weightClass ?? '—'}
                            {pt.weightSerial ? ` · ${pt.weightSerial}` : ''}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {formatWeightNumber(pt.referenceWeightKg, weightUnit, 3)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {formatWeightNumber(pt.measuredWeightKg, weightUnit, 3)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {pt.deviationG >= 0
                              ? `+${pt.deviationG.toFixed(2)}`
                              : pt.deviationG.toFixed(2)}
                          </td>
                          <td className="py-2 px-3 text-center font-mono font-bold">
                            <span className={pt.passed ? 'text-emerald-700' : 'text-red-700'}>
                              {pt.passed ? 'PASS' : 'FAIL'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {certRecord.notes && (
                <div className="p-3 bg-slate-50 border border-slate-200 text-slate-700">
                  <span className="font-semibold text-slate-900">Test Notes: </span>
                  {certRecord.notes}
                </div>
              )}

              <div className="no-print flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setCertRecord(null)}
                  className="touch-key px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:border-slate-500"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print ACC</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
