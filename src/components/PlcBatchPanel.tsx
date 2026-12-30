import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Lock, Send, Wifi, WifiOff } from 'lucide-react';
import { api } from '../api/client';
import type { PlcBatchLink, PlcJob, PlcLineEligibility } from '../types';

interface PlcBatchPanelProps {
  batchId?: string | null;
  canWeigh: boolean;
  canOverdoseRecalc: boolean;
  onChanged?: () => Promise<void>;
}

interface BatchPlcState {
  enabled: boolean;
  online: boolean;
  stationName: string;
  simulatedMode: boolean;
  canSend: boolean;
  cannotSendReason: string | null;
  batchLink: PlcBatchLink | null;
  hasActiveJobs: boolean;
  hasSimulatedWeight: boolean;
  lines: PlcLineEligibility[];
  jobs: PlcJob[];
}

export function PlcBatchPanel({
  batchId,
  canWeigh,
  canOverdoseRecalc,
  onChanged
}: PlcBatchPanelProps) {
  const [indicator, setIndicator] = useState<{
    enabled: boolean;
    online: boolean;
    stationName: string;
    simulated: boolean;
  } | null>(null);
  const [state, setState] = useState<BatchPlcState | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Deviation resume approval state (PIN is cleared immediately after submit)
  const [showResume, setShowResume] = useState(false);
  const [resumePin, setResumePin] = useState('');
  const [resumeReason, setResumeReason] = useState('');
  const [resuming, setResuming] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const ind = await api.getPlcIndicator();
      setIndicator(ind);
      if (batchId) {
        const bState = await api.getBatchPlcState(batchId);
        setState(bState);
      } else {
        setState(null);
      }
    } catch {
      // Fail softly so operator weighing screen keeps working
    }
  }, [batchId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Refresh every 5 seconds while this batch has Queued, Sent, or Accepted PLC jobs
  useEffect(() => {
    if (!batchId || !state?.hasActiveJobs) return;
    const timer = window.setInterval(() => {
      void loadData();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [batchId, state?.hasActiveJobs, loadData]);

  const handleSendToPlc = async () => {
    if (!batchId) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.sendBatchToPlc(batchId);
      setNotice(
        `Queued ${res.createdJobs.length} job${res.createdJobs.length === 1 ? '' : 's'} for PLC.${
          res.skippedLines.length > 0
            ? ` ${res.skippedLines.length} line${res.skippedLines.length === 1 ? '' : 's'} skipped — see reasons below.`
            : ''
        }`
      );
      await loadData();
      if (onChanged) await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send jobs to PLC.');
      await loadData();
    } finally {
      setSending(false);
    }
  };

  const handleResumeDeviation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!batchId) return;
    setResuming(true);
    setError(null);
    setNotice(null);
    const pinToSubmit = resumePin;
    setResumePin(''); // Clear PIN from state immediately
    try {
      await api.resumeBatchPlcDeviation(batchId, {
        pin: pinToSubmit,
        reason: resumeReason.trim()
      });
      setResumeReason('');
      setShowResume(false);
      setNotice('PLC deviation pause approved. Sending resumed for this batch.');
      await loadData();
      if (onChanged) await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setResuming(false);
    }
  };

  const online = state?.online ?? indicator?.online ?? false;
  const enabled = state?.enabled ?? indicator?.enabled ?? false;
  const simulatedMode = state?.simulatedMode ?? indicator?.simulated ?? false;
  const problemOrActiveLines =
    state?.lines.filter(
      (l) => (!l.verified && !l.eligible) || Boolean(l.activeJob) || Boolean(l.simulatedPlc)
    ) ?? [];

  return (
    <div className="px-5 py-2.5 border-b border-slate-200 bg-slate-50 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded border ${
              online
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-slate-200 text-slate-700 border-slate-300'
            }`}
          >
            {online ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {online ? 'PLC online' : 'PLC offline'}
          </span>
          {simulatedMode && (
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded border border-amber-300 bg-amber-100 text-amber-900">
              SIMULATED
            </span>
          )}
          {state?.hasActiveJobs && (
            <span className="text-[11px] font-medium text-blue-700 inline-flex items-center gap-1">
              <Lock className="w-3 h-3" />
              Active PLC job(s) — auto-refreshing every 5s
            </span>
          )}
          {state?.hasSimulatedWeight && (
            <span className="text-[11px] font-semibold text-amber-800">
              Contains SIMULATED weight (QA release blocked)
            </span>
          )}
        </div>

        {batchId && canWeigh && enabled && (
          <button
            type="button"
            disabled={sending || !state?.canSend}
            title={state?.cannotSendReason || 'Send eligible unweighed lines to the Keyence PLC'}
            onClick={() => void handleSendToPlc()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#0047B3] text-white hover:bg-[#003994] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Send className="w-3.5 h-3.5" />
            {sending ? 'Sending...' : 'Send to PLC'}
          </button>
        )}
      </div>

      {batchId && enabled && state && !state.canSend && state.cannotSendReason && (
        <div className="text-[11px] text-slate-600">{state.cannotSendReason}</div>
      )}

      {state?.batchLink?.plcPaused && (
        <div className="border border-amber-300 bg-amber-50 rounded p-2.5 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-1.5 text-amber-950">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <div>
                <strong>PLC Sending Paused (Out of Tolerance):</strong>{' '}
                {state.batchLink.pauseReason || 'Approval required before sending more jobs.'}
              </div>
            </div>
            {canOverdoseRecalc && !showResume && (
              <button
                type="button"
                onClick={() => setShowResume(true)}
                className="px-2.5 py-1 rounded bg-amber-700 text-white font-semibold hover:bg-amber-800"
              >
                Approve &amp; Resume PLC
              </button>
            )}
          </div>
          {canOverdoseRecalc && showResume && (
            <form onSubmit={(e) => void handleResumeDeviation(e)} className="flex flex-wrap items-end gap-2 pt-1">
              <div className="flex-1 min-w-[200px]">
                <label className="block text-[10px] font-semibold text-amber-900 mb-0.5">
                  Approval Reason
                </label>
                <input
                  type="text"
                  required
                  minLength={5}
                  value={resumeReason}
                  onChange={(e) => setResumeReason(e.target.value)}
                  placeholder="Why it is safe to continue weighing"
                  className="w-full border border-amber-300 rounded px-2 py-1 text-xs bg-white text-slate-900"
                />
              </div>
              <div className="w-36">
                <label className="block text-[10px] font-semibold text-amber-900 mb-0.5">
                  Your PIN
                </label>
                <input
                  type="password"
                  required
                  value={resumePin}
                  onChange={(e) => setResumePin(e.target.value)}
                  autoComplete="off"
                  placeholder="PIN"
                  className="w-full border border-amber-300 rounded px-2 py-1 text-xs bg-white text-slate-900"
                />
              </div>
              <button
                type="submit"
                disabled={resuming}
                className="px-3 py-1 rounded bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50"
              >
                {resuming ? 'Approving...' : 'Approve'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowResume(false);
                  setResumePin('');
                }}
                className="px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
            </form>
          )}
        </div>
      )}

      {error && (
        <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded px-2.5 py-1.5 flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1.5 flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {batchId && problemOrActiveLines.length > 0 && (
        <div className="space-y-1">
          {problemOrActiveLines.map((line) => (
            <div
              key={line.entryId}
              className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-2.5 py-1 rounded border border-slate-200 bg-white"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-slate-900">
                  L{line.lineNumber}: {line.materialName}
                </span>
                <span className="font-mono text-slate-500">({line.lotCode})</span>
                {line.activeJob && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800 font-semibold">
                    <Lock className="w-2.5 h-2.5" />
                    PLC Job #{line.activeJob.jobNumber} · {line.activeJob.status}
                  </span>
                )}
                {line.simulatedPlc && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 font-bold text-[10px]">
                    SIMULATED
                  </span>
                )}
              </div>
              {!line.verified && !line.eligible && (
                <div className="text-rose-700 font-medium">{line.reasons.join(' ')}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
