import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
  Wifi,
  WifiOff,
  XCircle
} from 'lucide-react';
import { api } from '../api/client';
import type {
  ManufacturingDatabase,
  PlcConfigPublic,
  PlcJob,
  PlcMaterialCode,
  PlcRecord,
  PlcSimulationScenario,
  WorkstationUser
} from '../types';

interface PlcBridgeViewProps {
  db: ManufacturingDatabase;
  activeUser: WorkstationUser;
  onRefresh: () => Promise<void>;
}

const JOB_STATUS_CLASSES: Record<string, string> = {
  Queued: 'bg-blue-50 text-blue-800 border-blue-200',
  Sent: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  Accepted: 'bg-cyan-50 text-cyan-800 border-cyan-200',
  Weighed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Rejected: 'bg-rose-50 text-rose-800 border-rose-200',
  Failed: 'bg-rose-50 text-rose-800 border-rose-200',
  Cancelled: 'bg-slate-100 text-slate-700 border-slate-300'
};

function fmtTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

export function PlcBridgeView({ db, activeUser, onRefresh }: PlcBridgeViewProps) {
  const isAdmin = activeUser.role === 'Administrator';

  const [config, setConfig] = useState<PlcConfigPublic | null>(null);
  const [materialCodes, setMaterialCodes] = useState<PlcMaterialCode[]>([]);
  const [jobs, setJobs] = useState<PlcJob[]>([]);
  const [failedRecords, setFailedRecords] = useState<PlcRecord[]>([]);
  const [pastStations, setPastStations] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Pairing key once-only modal / confirmation state
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [confirmKeyAction, setConfirmKeyAction] = useState<'create' | 'cancel' | null>(null);

  // Station draft (never overwritten by 5s polling when dirty)
  const [stationDraft, setStationDraft] = useState('');
  const stationDirtyRef = useRef(false);

  // Material code drafts (never overwritten by 5s polling when dirty)
  const [codeDrafts, setCodeDrafts] = useState<Record<string, string>>({});
  const codesDirtyRef = useRef(false);

  const loadPlc = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await api.getPlcStatus();
      setConfig(data.config);
      setMaterialCodes(data.materialCodes);
      setJobs(data.jobs);
      setFailedRecords(data.failedRecords);
      setPastStations(data.pastStations);
      if (!stationDirtyRef.current) {
        setStationDraft(data.config.stationName || '');
      }
      if (!codesDirtyRef.current) {
        const nextDrafts: Record<string, string> = {};
        for (const entry of data.materialCodes) {
          nextDrafts[entry.materialId] = String(entry.plcCode);
        }
        setCodeDrafts(nextDrafts);
      }
      setError(null);
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : 'Unable to load PLC Bridge settings.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlc(false);
  }, [loadPlc]);

  const hasActiveJobs = useMemo(
    () => jobs.some((j) => j.status === 'Queued' || j.status === 'Sent' || j.status === 'Accepted'),
    [jobs]
  );

  // Poll every 5 seconds while any job is Queued, Sent, or Accepted
  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = window.setInterval(() => {
      void loadPlc(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs, loadPlc]);

  const isLocked = Boolean(config?.locked);
  const missingCodeCount = useMemo(
    () =>
      db.materials.filter((m) => !materialCodes.some((c) => c.materialId === m.id)).length,
    [db.materials, materialCodes]
  );

  const duplicateDraftCodes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const mat of db.materials) {
      const v = (codeDrafts[mat.id] ?? '').trim();
      if (!v) continue;
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    return new Set(Array.from(counts.entries()).filter(([, c]) => c > 1).map(([k]) => k));
  }, [db.materials, codeDrafts]);

  const handleCreateOrReplaceKey = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.createPlcPairingKey();
      setConfig(res.config);
      setRevealedKey(res.pairingKey);
      setCopiedKey(false);
      setConfirmKeyAction(null);
      setNotice('New pairing key created. Copy it now — it will not be shown again.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create pairing key.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelKey = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.cancelPlcPairingKey();
      setConfig(res.config);
      setRevealedKey(null);
      setConfirmKeyAction(null);
      setNotice('Active pairing key cancelled.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel pairing key.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyKey = async () => {
    if (!revealedKey) return;
    try {
      await navigator.clipboard.writeText(revealedKey);
      setCopiedKey(true);
      window.setTimeout(() => setCopiedKey(false), 2500);
    } catch {
      setError('Could not copy automatically. Please select and copy the key manually.');
    }
  };

  const handleToggleEnabled = async () => {
    if (!config) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updatePlcSettings({ enabled: !config.enabled });
      setConfig(res.config);
      setNotice(`PLC link turned ${res.config.enabled ? 'ON' : 'OFF'}.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update PLC link setting.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveStation = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updatePlcSettings({ stationName: stationDraft.trim() });
      setConfig(res.config);
      stationDirtyRef.current = false;
      setStationDraft(res.config.stationName || '');
      setNotice(`PLC station saved as "${res.config.stationName || 'Unassigned'}".`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save station.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSimulate = async () => {
    if (!config || !isAdmin) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updatePlcSettings({ simulatePlc: !config.simulatePlc });
      setConfig(res.config);
      setNotice(
        `Simulate PLC turned ${res.config.simulatePlc ? 'ON (real bridges will not receive jobs)' : 'OFF'}.`
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle Simulate PLC.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunSimulation = async (scenario: PlcSimulationScenario) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.runPlcSimulation(scenario);
      setNotice(res.message || `Simulation "${scenario}" completed.`);
      await Promise.all([loadPlc(true), onRefresh()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulation step failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMaterialCodes = async () => {
    if (duplicateDraftCodes.size > 0) {
      setError(
        `Duplicate PLC code(s): ${Array.from(duplicateDraftCodes).join(', ')}. Every material must have a unique whole number between 1 and 999999.`
      );
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload = db.materials.map((m) => ({
        materialId: m.id,
        plcCode: (codeDrafts[m.id] ?? '').trim() === '' ? null : Number(codeDrafts[m.id].trim())
      }));
      const res = await api.savePlcMaterialCodes(payload);
      setMaterialCodes(res.materialCodes);
      codesDirtyRef.current = false;
      const refreshed: Record<string, string> = {};
      for (const entry of res.materialCodes) {
        refreshed[entry.materialId] = String(entry.plcCode);
      }
      setCodeDrafts(refreshed);
      setNotice('Material PLC codes saved.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save material PLC codes.');
    } finally {
      setBusy(false);
    }
  };

  const handleRetryJob = async (jobNumber: number) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.retryPlcJob(jobNumber);
      setNotice(`Created retry PLC Job #${res.job.jobNumber} (from #${jobNumber}).`);
      await Promise.all([loadPlc(true), onRefresh()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to retry PLC job.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelJob = async (jobNumber: number) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.cancelPlcJob(jobNumber);
      setNotice(`PLC Job #${jobNumber} cancelled.`);
      await Promise.all([loadPlc(true), onRefresh()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel PLC job.');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !config) {
    return (
      <div className="bg-white border border-slate-300 rounded-md p-6 text-sm text-slate-600">
        Loading Keyence PLC Bridge settings...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Keyence PLC Bridge</h2>
          <p className="text-xs text-slate-600">
            Configure the Windows bridge link, station assignment, material codes, and weighing jobs.
            BatchLedger never connects directly to the PLC.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {hasActiveJobs && (
            <span className="text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded">
              Auto-refreshing every 5s
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadPlc(false)}
            disabled={loading || busy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {isLocked && (
        <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
          <div>
            <strong>Configuration Locked:</strong> Sections B (Pairing Key), C (Station), and D
            (Material Codes) are locked while a PLC job is <strong>Sent</strong> or{' '}
            <strong>Accepted</strong>. Stop active jobs at the PLC first.
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-md border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-start gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
          <Check className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {/* A. Status */}
      <section className="bg-white border border-slate-300 rounded-md p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-900">A. Bridge &amp; PLC Status</h3>
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded border ${
              config?.online
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-slate-100 text-slate-700 border-slate-300'
            }`}
          >
            {config?.online ? (
              <>
                <Wifi className="w-3.5 h-3.5" />
                {config.simulatePlc ? 'Online (SIMULATED)' : 'Bridge Online'}
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5" />
                Bridge Offline
              </>
            )}
          </span>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
          <div className="border border-slate-200 rounded p-2.5 bg-slate-50">
            <div className="text-slate-500">Bridge Link</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {config?.online ? 'Online' : 'Offline (>30s)'}
            </div>
          </div>
          <div className="border border-slate-200 rounded p-2.5 bg-slate-50">
            <div className="text-slate-500">PLC Connected</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {config?.simulatePlc ? 'Simulated' : config?.plcConnected ? 'Connected' : 'Not Connected'}
            </div>
          </div>
          <div className="border border-slate-200 rounded p-2.5 bg-slate-50">
            <div className="text-slate-500">Bridge Version</div>
            <div className="font-semibold text-slate-900 mt-0.5 font-mono">
              {config?.bridgeVersion || '—'}
            </div>
          </div>
          <div className="border border-slate-200 rounded p-2.5 bg-slate-50">
            <div className="text-slate-500">Last Heartbeat</div>
            <div className="font-semibold text-slate-900 mt-0.5 font-mono">
              {fmtTime(config?.lastHeartbeatAt)}
            </div>
          </div>
          <div className="border border-slate-200 rounded p-2.5 bg-slate-50">
            <div className="text-slate-500">Last Record Received</div>
            <div className="font-semibold text-slate-900 mt-0.5 font-mono">
              {fmtTime(config?.lastRecordReceivedAt)}
            </div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* B. Pairing key */}
        <section className="bg-white border border-slate-300 rounded-md p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-[#0047B3]" />
              B. Pairing Key
            </h3>
            {isLocked && <Lock className="w-3.5 h-3.5 text-amber-600" />}
          </div>
          <p className="text-xs text-slate-600">
            Only one pairing key is active at a time. The server stores only its scrypt hash. The
            full key is shown once when created.
          </p>
          <div className="border border-slate-200 rounded p-2.5 bg-slate-50 text-xs flex items-center justify-between">
            <div>
              <div className="text-slate-500">Current Active Key</div>
              <div className="font-mono font-semibold text-slate-900 mt-0.5">
                {config?.hasPairingKey
                  ? `${config.pairingKeyPrefix || 'blk_'}•••••••••••• (created ${fmtTime(
                      config.pairingKeyCreatedAt
                    )})`
                  : 'None configured'}
              </div>
            </div>
          </div>

          {revealedKey && (
            <div className="border border-blue-300 bg-blue-50 rounded p-3 space-y-2">
              <div className="text-xs font-semibold text-blue-900">
                Copy this key now — it will never be shown again:
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={revealedKey}
                  className="flex-1 bg-white border border-blue-300 rounded px-2.5 py-1.5 text-xs font-mono text-slate-900"
                />
                <button
                  type="button"
                  onClick={() => void handleCopyKey()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-[#0047B3] text-white text-xs font-semibold hover:bg-[#003994]"
                >
                  {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}

          {confirmKeyAction ? (
            <div className="border border-amber-300 bg-amber-50 rounded p-3 text-xs space-y-2">
              <div className="text-amber-900 font-medium">
                {confirmKeyAction === 'create'
                  ? 'Replace the current active pairing key? The existing Windows bridge will stop authenticating until updated.'
                  : 'Cancel the active pairing key? The Windows bridge will lose access immediately.'}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void (confirmKeyAction === 'create'
                      ? handleCreateOrReplaceKey()
                      : handleCancelKey())
                  }
                  className="px-3 py-1.5 rounded bg-rose-700 text-white font-semibold hover:bg-rose-800 disabled:opacity-50"
                >
                  Confirm {confirmKeyAction === 'create' ? 'Replace' : 'Cancel Key'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmKeyAction(null)}
                  className="px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50"
                >
                  Keep Current
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy || isLocked}
                onClick={() => {
                  if (config?.hasPairingKey) {
                    setConfirmKeyAction('create');
                  } else {
                    void handleCreateOrReplaceKey();
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#0047B3] text-white text-xs font-semibold hover:bg-[#003994] disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {config?.hasPairingKey ? 'Create Key (Replace)' : 'Create Key'}
              </button>
              <button
                type="button"
                disabled={busy || isLocked || !config?.hasPairingKey}
                onClick={() => setConfirmKeyAction('cancel')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-rose-300 bg-white text-rose-700 text-xs font-semibold hover:bg-rose-50 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Cancel Key
              </button>
            </div>
          )}
        </section>

        {/* C. Station */}
        <section className="bg-white border border-slate-300 rounded-md p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">C. Station &amp; Link Toggle</h3>
            {isLocked && <Lock className="w-3.5 h-3.5 text-amber-600" />}
          </div>
          <div className="flex items-center justify-between border border-slate-200 rounded p-2.5 bg-slate-50">
            <div>
              <div className="text-xs font-semibold text-slate-900">PLC Link</div>
              <div className="text-[11px] text-slate-600">
                When off, operators cannot send jobs to the PLC.
              </div>
            </div>
            <button
              type="button"
              disabled={busy || isLocked}
              onClick={() => void handleToggleEnabled()}
              className={`px-3 py-1.5 rounded text-xs font-semibold border disabled:opacity-50 ${
                config?.enabled
                  ? 'bg-emerald-700 border-emerald-700 text-white hover:bg-emerald-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {config?.enabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Weighing Station (matches batch productionLine)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                list="plc-past-stations"
                value={stationDraft}
                disabled={isLocked || busy}
                onChange={(e) => {
                  stationDirtyRef.current = true;
                  setStationDraft(e.target.value);
                }}
                placeholder="Type station name or pick from past batches"
                className="flex-1 border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900 bg-white disabled:bg-slate-100"
              />
              <datalist id="plc-past-stations">
                {pastStations.map((st) => (
                  <option key={st} value={st} />
                ))}
              </datalist>
              <button
                type="button"
                disabled={isLocked || busy}
                onClick={() => void handleSaveStation()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-[#0047B3] text-white text-xs font-semibold hover:bg-[#003994] disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                Save
              </button>
            </div>
            {pastStations.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {pastStations.slice(0, 8).map((st) => (
                  <button
                    key={st}
                    type="button"
                    disabled={isLocked || busy}
                    onClick={() => {
                      stationDirtyRef.current = true;
                      setStationDraft(st);
                    }}
                    className="text-[11px] px-2 py-0.5 rounded border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {st}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Admin-only Simulate PLC */}
      {isAdmin && (
        <section className="bg-amber-50 border border-amber-300 rounded-md p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-amber-950 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-amber-700" />
                Simulate PLC (Administrators Only)
              </h3>
              <p className="text-xs text-amber-900">
                Off by default. When on, BatchLedger counts the bridge as online, holds jobs back
                from real bridges, marks every simulated weight as <strong>SIMULATED</strong>, and
                blocks QA release of affected batches.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleToggleSimulate()}
              className={`px-3 py-1.5 rounded text-xs font-semibold border disabled:opacity-50 ${
                config?.simulatePlc
                  ? 'bg-amber-700 border-amber-700 text-white hover:bg-amber-800'
                  : 'bg-white border-amber-400 text-amber-900 hover:bg-amber-100'
              }`}
            >
              {config?.simulatePlc ? 'Simulate PLC: ON' : 'Simulate PLC: OFF'}
            </button>
          </div>
          {config?.simulatePlc && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRunSimulation('normal')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                Accept &amp; Weigh Normal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRunSimulation('out_of_tolerance')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-amber-700 text-white text-xs font-semibold hover:bg-amber-800 disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                Weigh Out of Tolerance
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRunSimulation('rejected')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-rose-700 text-white text-xs font-semibold hover:bg-rose-800 disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                Reject Next Job
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRunSimulation('duplicate')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-400 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                Send Duplicate Record
              </button>
            </div>
          )}
        </section>
      )}

      {/* D. Material codes */}
      <section className="bg-white border border-slate-300 rounded-md p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              D. Material PLC Codes
              {isLocked && <Lock className="w-3.5 h-3.5 text-amber-600" />}
            </h3>
            <p className="text-xs text-slate-600">
              Assign a unique whole number from 1 to 999999 for each raw material.{' '}
              {missingCodeCount > 0 ? (
                <span className="text-amber-700 font-semibold">
                  {missingCodeCount} material{missingCodeCount === 1 ? '' : 's'} missing a PLC code.
                </span>
              ) : (
                <span className="text-emerald-700 font-semibold">All materials have PLC codes.</span>
              )}
            </p>
          </div>
          <button
            type="button"
            disabled={isLocked || busy || duplicateDraftCodes.size > 0}
            onClick={() => void handleSaveMaterialCodes()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#0047B3] text-white text-xs font-semibold hover:bg-[#003994] disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            Save Material Codes
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3 font-semibold">SKU</th>
                <th className="py-2 px-3 font-semibold">Raw Material</th>
                <th className="py-2 px-3 font-semibold">Category</th>
                <th className="py-2 px-3 font-semibold w-48">PLC Code (1–999999)</th>
                <th className="py-2 px-3 font-semibold w-36">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {db.materials.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-4 px-3 text-slate-500 text-center">
                    No raw materials registered yet.
                  </td>
                </tr>
              ) : (
                db.materials.map((mat) => {
                  const val = codeDrafts[mat.id] ?? '';
                  const trimmed = val.trim();
                  const isMissing = trimmed === '';
                  const isDuplicate = !isMissing && duplicateDraftCodes.has(trimmed);
                  return (
                    <tr
                      key={mat.id}
                      className={
                        isDuplicate
                          ? 'bg-rose-50'
                          : isMissing
                          ? 'bg-amber-50/70'
                          : 'bg-white'
                      }
                    >
                      <td className="py-1.5 px-3 font-mono text-slate-700">{mat.sku}</td>
                      <td className="py-1.5 px-3 font-medium text-slate-900">{mat.name}</td>
                      <td className="py-1.5 px-3 text-slate-600">{mat.category}</td>
                      <td className="py-1.5 px-3">
                        <input
                          type="number"
                          min={1}
                          max={999999}
                          step={1}
                          disabled={isLocked || busy}
                          value={val}
                          onChange={(e) => {
                            codesDirtyRef.current = true;
                            setCodeDrafts((prev) => ({ ...prev, [mat.id]: e.target.value }));
                          }}
                          placeholder="Not assigned"
                          className={`w-full border rounded px-2 py-1 text-xs font-mono bg-white disabled:bg-slate-100 ${
                            isDuplicate
                              ? 'border-rose-400 text-rose-800'
                              : isMissing
                              ? 'border-amber-400'
                              : 'border-slate-300'
                          }`}
                        />
                      </td>
                      <td className="py-1.5 px-3">
                        {isDuplicate ? (
                          <span className="text-rose-700 font-semibold">Duplicate code</span>
                        ) : isMissing ? (
                          <span className="text-amber-700 font-semibold">No PLC code</span>
                        ) : (
                          <span className="text-emerald-700 font-semibold">Assigned</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* E. Jobs and records */}
      <section className="bg-white border border-slate-300 rounded-md p-4 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">E. PLC Jobs &amp; Failed Records</h3>
          <p className="text-xs text-slate-600">
            Retry is available for Rejected, Failed, or Cancelled jobs (creates a new job number).
            Only Queued jobs can be cancelled.
          </p>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
              <tr>
                <th className="py-2 px-2.5 font-semibold">Job #</th>
                <th className="py-2 px-2.5 font-semibold">Batch</th>
                <th className="py-2 px-2.5 font-semibold">Material</th>
                <th className="py-2 px-2.5 font-semibold">Lot</th>
                <th className="py-2 px-2.5 font-semibold text-right">Target (g)</th>
                <th className="py-2 px-2.5 font-semibold text-right">Tol (g)</th>
                <th className="py-2 px-2.5 font-semibold text-right">Actual (g)</th>
                <th className="py-2 px-2.5 font-semibold">Status</th>
                <th className="py-2 px-2.5 font-semibold">Error</th>
                <th className="py-2 px-2.5 font-semibold">Time</th>
                <th className="py-2 px-2.5 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {jobs.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-4 px-3 text-slate-500 text-center">
                    No PLC jobs queued yet.
                  </td>
                </tr>
              ) : (
                jobs.map((job) => {
                  const canRetry =
                    job.status === 'Rejected' ||
                    job.status === 'Failed' ||
                    job.status === 'Cancelled';
                  const canCancel = job.status === 'Queued';
                  const activeOnPlc = job.status === 'Sent' || job.status === 'Accepted';
                  return (
                    <tr key={job.id} className="bg-white hover:bg-slate-50">
                      <td className="py-1.5 px-2.5 font-mono font-semibold text-slate-900">
                        #{job.jobNumber}
                        {job.simulated && (
                          <span className="ml-1 text-[10px] font-bold text-amber-800 bg-amber-100 border border-amber-300 px-1 rounded">
                            SIMULATED
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono text-slate-700">{job.batchCode}</td>
                      <td className="py-1.5 px-2.5 text-slate-900">
                        {job.materialName}{' '}
                        <span className="text-[11px] font-mono text-slate-500">
                          (#{job.materialCode})
                        </span>
                      </td>
                      <td className="py-1.5 px-2.5 font-mono text-slate-700">{job.lotCode}</td>
                      <td className="py-1.5 px-2.5 font-mono text-right">{job.targetGrams}</td>
                      <td className="py-1.5 px-2.5 font-mono text-right">±{job.toleranceGrams}</td>
                      <td className="py-1.5 px-2.5 font-mono text-right">
                        {job.actualGrams !== undefined ? job.actualGrams : '—'}
                      </td>
                      <td className="py-1.5 px-2.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold ${
                            JOB_STATUS_CLASSES[job.status] || 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {job.status}
                        </span>
                      </td>
                      <td className="py-1.5 px-2.5 text-rose-700 max-w-[220px] truncate" title={job.errorReason || ''}>
                        {job.errorReason || '—'}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {fmtTime(job.completedAt || job.acceptedAt || job.sentAt || job.createdAtIso)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                        {canRetry && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRetryJob(job.jobNumber)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-blue-300 bg-blue-50 text-blue-800 font-semibold hover:bg-blue-100 disabled:opacity-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Retry
                          </button>
                        )}
                        {canCancel && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleCancelJob(job.jobNumber)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-300 bg-rose-50 text-rose-800 font-semibold hover:bg-rose-100 disabled:opacity-50"
                          >
                            <XCircle className="w-3 h-3" />
                            Cancel
                          </button>
                        )}
                        {activeOnPlc && (
                          <span className="text-[11px] font-medium text-amber-800">
                            Stop it at the PLC first
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="space-y-2 pt-2">
          <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
            Failed Records for Review ({failedRecords.length})
          </h4>
          <div className="overflow-x-auto border border-slate-200 rounded">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-2.5 font-semibold">Session / Record</th>
                  <th className="py-2 px-2.5 font-semibold">Job #</th>
                  <th className="py-2 px-2.5 font-semibold">Batch #</th>
                  <th className="py-2 px-2.5 font-semibold">Line</th>
                  <th className="py-2 px-2.5 font-semibold">Mat Code</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Actual (g)</th>
                  <th className="py-2 px-2.5 font-semibold">Reason</th>
                  <th className="py-2 px-2.5 font-semibold">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {failedRecords.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-3 px-3 text-slate-500 text-center">
                      No failed PLC records.
                    </td>
                  </tr>
                ) : (
                  failedRecords.map((rec) => (
                    <tr key={rec.id} className="bg-rose-50/40">
                      <td className="py-1.5 px-2.5 font-mono text-slate-800">{rec.recordKey}</td>
                      <td className="py-1.5 px-2.5 font-mono">#{rec.jobNumber}</td>
                      <td className="py-1.5 px-2.5 font-mono">#{rec.batchNumber}</td>
                      <td className="py-1.5 px-2.5 font-mono">{rec.lineNumber}</td>
                      <td className="py-1.5 px-2.5 font-mono">{rec.materialCode}</td>
                      <td className="py-1.5 px-2.5 font-mono text-right">{rec.actualGrams}</td>
                      <td className="py-1.5 px-2.5 text-rose-800">{rec.failureReason || 'Invalid record'}</td>
                      <td className="py-1.5 px-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {fmtTime(rec.processedAtIso)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
