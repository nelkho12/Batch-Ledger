import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Calendar, CheckCircle2, Plus, RefreshCw, Scale, Trash2, X } from 'lucide-react';
import { api } from '../api/client';
import type {
  ScaleDevice,
  ScaleTestType,
  ScaleVerificationStandard,
  WeightDisplayUnit,
  WorkstationUser
} from '../types';
import { displayToKg, formatWeight, kgToDisplay } from '../utils/calculations';

interface ScaleCalibrationModalProps {
  scales: ScaleDevice[];
  initialScaleId?: string;
  activeUser: WorkstationUser;
  weightUnit: WeightDisplayUnit;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

interface WeightRowDraft {
  key: string;
  label: string;
  weightClass: string;
  weightSerial: string;
  referenceWeightDisplay: string;
  measuredWeightDisplay: string;
}

function addDaysToIsoDate(days: number): string {
  const dt = new Date();
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

const WEIGHT_CLASSES = ['E2', 'F1', 'F2', 'M1', 'M2', 'Internal'] as const;

export function ScaleCalibrationModal({
  scales,
  initialScaleId,
  activeUser,
  weightUnit,
  onClose,
  onSaved
}: ScaleCalibrationModalProps) {
  const dec = weightUnit === 'g' ? 1 : 3;
  const [selectedScaleId, setSelectedScaleId] = useState<string>(
    initialScaleId || scales[0]?.id || ''
  );

  const selectedScale = useMemo(
    () => scales.find((s) => s.id === selectedScaleId) || scales[0] || null,
    [scales, selectedScaleId]
  );

  const buildDefaultRows = (sc: ScaleDevice | null): WeightRowDraft[] => {
    const refDisp = sc ? kgToDisplay(sc.testWeightKg, weightUnit).toFixed(dec) : '20.000';
    const defaultClass = sc?.category === 'Micro Balance' ? 'F1' : 'M1';
    return [
      {
        key: `pt-${Date.now()}-1`,
        label: 'Mid Span Check',
        weightClass: defaultClass,
        weightSerial: '',
        referenceWeightDisplay: refDisp,
        measuredWeightDisplay: refDisp
      }
    ];
  };

  const [weightRows, setWeightRows] = useState<WeightRowDraft[]>(() =>
    buildDefaultRows(scales.find((s) => s.id === (initialScaleId || scales[0]?.id)) || null)
  );
  const [certNumber, setCertNumber] = useState('');
  const [certExpiryDate, setCertExpiryDate] = useState(() => addDaysToIsoDate(180));
  const [standard, setStandard] = useState<ScaleVerificationStandard>(
    selectedScale?.routineTestPlan?.standard ?? 'GWP™'
  );
  const [testType, setTestType] = useState<ScaleTestType>(
    selectedScale?.routineTestPlan?.testType ?? 'Sensitivity & Repeatability'
  );
  const [freqHours, setFreqHours] = useState<string>(
    String(selectedScale?.routineTestPlan?.frequencyHours ?? 168)
  );
  const [notes, setNotes] = useState('');
  const [readingRowKey, setReadingRowKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedScale) return;
    setStandard(selectedScale.routineTestPlan?.standard ?? 'GWP™');
    setTestType(selectedScale.routineTestPlan?.testType ?? 'Sensitivity & Repeatability');
    setFreqHours(String(selectedScale.routineTestPlan?.frequencyHours ?? 168));
    setWeightRows(buildDefaultRows(selectedScale));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedScaleId]);

  const handleAddWeightRow = () => {
    const defaultClass = selectedScale?.category === 'Micro Balance' ? 'F1' : 'M1';
    const refDisp = selectedScale
      ? kgToDisplay(selectedScale.testWeightKg, weightUnit).toFixed(dec)
      : '1.000';
    setWeightRows((prev) => [
      ...prev,
      {
        key: `pt-${Date.now()}-${prev.length + 1}`,
        label: `Point ${prev.length + 1}`,
        weightClass: defaultClass,
        weightSerial: '',
        referenceWeightDisplay: refDisp,
        measuredWeightDisplay: refDisp
      }
    ]);
  };

  const handleLoadThreePointLinearity = () => {
    if (!selectedScale) return;
    const defaultClass = selectedScale.category === 'Micro Balance' ? 'F1' : 'M1';
    const lowKg = Math.max(selectedScale.minKg, selectedScale.testWeightKg * 0.25);
    const midKg = selectedScale.testWeightKg;
    const highKg = Math.min(selectedScale.maxKg, Math.max(selectedScale.testWeightKg * 2, selectedScale.maxKg * 0.8));

    const pts = [
      { label: 'Low Span', kg: lowKg },
      { label: 'Mid Span', kg: midKg },
      { label: 'High Span', kg: highKg }
    ];
    setWeightRows(
      pts.map((p, idx) => {
        const val = kgToDisplay(p.kg, weightUnit).toFixed(dec);
        return {
          key: `pt-${Date.now()}-${idx}`,
          label: p.label,
          weightClass: defaultClass,
          weightSerial: '',
          referenceWeightDisplay: val,
          measuredWeightDisplay: val
        };
      })
    );
  };

  const handleUpdateRow = (key: string, patch: Partial<WeightRowDraft>) => {
    setWeightRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const handleRemoveRow = (key: string) => {
    setWeightRows((prev) => (prev.length > 1 ? prev.filter((r) => r.key !== key) : prev));
  };

  const handleCaptureLiveReading = async (rowKey: string) => {
    if (!selectedScale) return;
    setError(null);
    setReadingRowKey(rowKey);
    try {
      const reading = await api.readScaleLive(selectedScale.id);
      const disp = kgToDisplay(reading.weightKg, weightUnit).toFixed(dec);
      handleUpdateRow(rowKey, { measuredWeightDisplay: disp });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read live scale indication.');
    } finally {
      setReadingRowKey(null);
    }
  };

  const assessedRows = useMemo(() => {
    const tolG = selectedScale?.toleranceG ?? 5;
    return weightRows.map((row) => {
      const refNum = Number(row.referenceWeightDisplay);
      const measNum = Number(row.measuredWeightDisplay);
      const valid = Number.isFinite(refNum) && refNum > 0 && Number.isFinite(measNum) && measNum > 0;
      const refKg = valid ? displayToKg(refNum, weightUnit) : 0;
      const measKg = valid ? displayToKg(measNum, weightUnit) : 0;
      const deviationG = valid ? Math.round((measKg - refKg) * 1000 * 100) / 100 : 0;
      const passed = valid && Math.abs(deviationG) <= tolG;
      return { ...row, valid, refKg, measKg, deviationG, passed };
    });
  }, [weightRows, weightUnit, selectedScale?.toleranceG]);

  const worstDeviationG = useMemo(() => {
    const valid = assessedRows.filter((r) => r.valid);
    if (valid.length === 0) return 0;
    return valid.reduce(
      (worst, cur) => (Math.abs(cur.deviationG) > Math.abs(worst) ? cur.deviationG : worst),
      valid[0].deviationG
    );
  }, [assessedRows]);

  const allValid = assessedRows.length > 0 && assessedRows.every((r) => r.valid);
  const allPassed = allValid && assessedRows.every((r) => r.passed);
  const passedCount = assessedRows.filter((r) => r.passed).length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedScale) return;
    if (!allValid) {
      setError('Every test weight row must have positive Reference and Measured weights.');
      return;
    }
    if (!certExpiryDate) {
      setError('Please select a certification expiry date.');
      return;
    }

    setError(null);
    setSaving(true);
    try {
      await api.calibrateScale(selectedScale.id, {
        weightChecks: assessedRows.map((r) => ({
          label: r.label.trim() || 'Check Weight',
          weightClass: r.weightClass.trim() || undefined,
          weightSerial: r.weightSerial.trim() || undefined,
          referenceWeightKg: r.refKg,
          measuredWeightKg: r.measKg
        })),
        certificateNumber: certNumber.trim() || undefined,
        certificateExpiryDate: certExpiryDate,
        operator: activeUser.name,
        standard,
        testType,
        frequencyHours: Number(freqHours) || 168,
        notes: notes.trim() || undefined
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to log calibration check.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-300 rounded w-full max-w-4xl my-4 shadow-xl overflow-hidden">
        <div className="px-6 py-4 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between gap-4 text-white">
          <div className="flex items-center gap-3 min-w-0">
            <Scale className="w-5 h-5 text-blue-100 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-display font-bold text-white">
                Log Weigh Scale Calibration Check
              </h2>
              <p className="text-xs text-blue-100 mt-0.5 truncate">
                Record reference check weights, measured deviations, and certification expiry date
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="touch-key px-3 py-2 text-xs font-semibold text-blue-100 hover:text-white border border-blue-400/50 rounded inline-flex items-center gap-1.5 shrink-0"
          >
            <X className="w-4 h-4" />
            <span>Close</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {error && (
            <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
              {error}
            </div>
          )}

          {/* Scale Selection + Specs Banner */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end p-4 border border-slate-300 bg-slate-50 rounded">
            <div className="lg:col-span-6">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Weigh Scale Device
              </label>
              <select
                value={selectedScaleId}
                onChange={(e) => setSelectedScaleId(e.target.value)}
                className="touch-key w-full px-3 py-2 text-sm font-medium border border-slate-300 rounded bg-white text-slate-900"
              >
                {scales.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.name} ({sc.category} · ±{sc.toleranceG} g)
                  </option>
                ))}
              </select>
            </div>
            {selectedScale && (
              <div className="lg:col-span-6 grid grid-cols-3 gap-3 text-xs">
                <div className="p-2.5 bg-white border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Range (d)</div>
                  <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                    {formatWeight(selectedScale.minKg, weightUnit, 2)}–
                    {formatWeight(selectedScale.maxKg, weightUnit, 0)}
                  </div>
                </div>
                <div className="p-2.5 bg-white border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Max Tolerance</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#0047B3] tabular-nums">
                    ±{selectedScale.toleranceG} g
                  </div>
                </div>
                <div className="p-2.5 bg-white border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Current Cert Expiry</div>
                  <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                    {selectedScale.certificateExpiryDate ?? 'Unset'}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Certification & Compliance Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Certificate #
              </label>
              <input
                type="text"
                value={certNumber}
                onChange={(e) => setCertNumber(e.target.value)}
                placeholder="Auto-generate ACC-..."
                className="touch-key w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Certification Expiry Date *
              </label>
              <div className="relative">
                <input
                  required
                  type="date"
                  value={certExpiryDate}
                  onChange={(e) => setCertExpiryDate(e.target.value)}
                  className="touch-key w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                />
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                {[
                  { label: '+30d', days: 30 },
                  { label: '+90d', days: 90 },
                  { label: '+180d', days: 180 },
                  { label: '+1 Yr', days: 365 }
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setCertExpiryDate(addDaysToIsoDate(preset.days))}
                    className="px-2 py-0.5 text-[11px] font-mono font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Verification Standard
              </label>
              <select
                value={standard}
                onChange={(e) => setStandard(e.target.value as ScaleVerificationStandard)}
                className="touch-key w-full px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
              >
                <option value="GWP™">GWP™ (Risk-Based)</option>
                <option value="OIML R76">OIML R76</option>
                <option value="NTEP HB44">NTEP HB44</option>
                <option value="USP <41>">USP &lt;41&gt; Pharma</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Test Method</label>
                <select
                  value={testType}
                  onChange={(e) => setTestType(e.target.value as ScaleTestType)}
                  className="touch-key w-full px-2.5 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
                >
                  <option value="Sensitivity & Repeatability">Sensitivity &amp; Rep.</option>
                  <option value="Eccentricity + Repeatability">Eccentricity + Rep.</option>
                  <option value="Single-Point Check">Single-Point</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Routine (h)
                </label>
                <input
                  type="number"
                  min={1}
                  value={freqHours}
                  onChange={(e) => setFreqHours(e.target.value)}
                  className="touch-key w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Calibration Test Weights Table */}
          <div className="border border-slate-300 rounded overflow-hidden">
            <div className="px-4 py-3 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-display font-semibold text-slate-900">
                  Reference Test Weights &amp; Readings ({weightUnit})
                </h3>
                <p className="text-[11px] text-slate-600">
                  Log single-point or multi-point calibration weights; deviation is checked against ±
                  {selectedScale?.toleranceG ?? 5} g
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleLoadThreePointLinearity}
                  className="touch-key px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap"
                >
                  3-Point Span Preset
                </button>
                <button
                  type="button"
                  onClick={handleAddWeightRow}
                  className="touch-key inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Weight Point</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                    <th className="py-2.5 px-3">Point Label</th>
                    <th className="py-2.5 px-3">Weight Class</th>
                    <th className="py-2.5 px-3">Weight ID / Serial</th>
                    <th className="py-2.5 px-3">Ref Weight ({weightUnit})</th>
                    <th className="py-2.5 px-3">Measured ({weightUnit})</th>
                    <th className="py-2.5 px-3 text-right">Deviation</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3 text-right">Remove</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {assessedRows.map((row) => (
                    <tr key={row.key} className="bg-white">
                      <td className="py-2.5 px-3">
                        <input
                          required
                          value={row.label}
                          onChange={(e) => handleUpdateRow(row.key, { label: e.target.value })}
                          placeholder="Mid Span"
                          className="touch-key w-32 px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white text-slate-900"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <select
                          value={row.weightClass}
                          onChange={(e) => handleUpdateRow(row.key, { weightClass: e.target.value })}
                          className="touch-key px-2 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                        >
                          {WEIGHT_CLASSES.map((cls) => (
                            <option key={cls} value={cls}>
                              {cls}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2.5 px-3">
                        <input
                          value={row.weightSerial}
                          onChange={(e) =>
                            handleUpdateRow(row.key, { weightSerial: e.target.value })
                          }
                          placeholder="WT-M1-20KG"
                          className="touch-key w-28 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <input
                          required
                          type="number"
                          step={weightUnit === 'g' ? '0.1' : '0.001'}
                          min="0.0001"
                          value={row.referenceWeightDisplay}
                          onChange={(e) =>
                            handleUpdateRow(row.key, { referenceWeightDisplay: e.target.value })
                          }
                          className="touch-key w-24 px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5">
                          <input
                            required
                            type="number"
                            step={weightUnit === 'g' ? '0.1' : '0.001'}
                            min="0.0001"
                            value={row.measuredWeightDisplay}
                            onChange={(e) =>
                              handleUpdateRow(row.key, { measuredWeightDisplay: e.target.value })
                            }
                            className="touch-key w-24 px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded bg-white text-slate-900"
                          />
                          <button
                            type="button"
                            disabled={!selectedScale || readingRowKey === row.key}
                            onClick={() => void handleCaptureLiveReading(row.key)}
                            title="Capture live scale reading"
                            className="touch-key px-2 py-1.5 text-[11px] font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${
                                readingRowKey === row.key ? 'animate-spin' : ''
                              }`}
                            />
                            <span>Read</span>
                          </button>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                        {row.valid ? (
                          <span className={row.passed ? 'text-slate-800' : 'text-red-700'}>
                            {row.deviationG >= 0
                              ? `+${row.deviationG.toFixed(2)} g`
                              : `${row.deviationG.toFixed(2)} g`}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {row.valid ? (
                          <span
                            className={`px-2 py-0.5 text-[11px] font-mono font-bold rounded border ${
                              row.passed
                                ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                                : 'bg-red-50 border-red-300 text-red-700'
                            }`}
                          >
                            {row.passed ? 'PASS' : 'FAIL'}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          disabled={assessedRows.length <= 1}
                          onClick={() => handleRemoveRow(row.key)}
                          className="p-1.5 text-slate-400 hover:text-red-600 disabled:opacity-30 disabled:cursor-not-allowed"
                          aria-label="Remove weight point"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Live Summary Banner */}
          <div
            className={`p-3.5 border rounded flex flex-wrap items-center justify-between gap-3 text-xs ${
              allPassed
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : 'bg-red-50 border-red-300 text-red-900'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {allPassed ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
              )}
              <span>
                {allPassed
                  ? `PASS — ${passedCount}/${assessedRows.length} weight checks within ±${selectedScale?.toleranceG ?? 5} g`
                  : `OUT OF TOLERANCE — Exceeds ±${selectedScale?.toleranceG ?? 5} g (scale will lock weighing)`}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
              <span>
                Max Dev: {worstDeviationG >= 0 ? `+${worstDeviationG.toFixed(2)}` : worstDeviationG.toFixed(2)} g
              </span>
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" />
                Expires: {certExpiryDate || 'Unset'}
              </span>
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Calibration Notes &amp; Technician Sign-Off ({activeUser.name})
            </label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="External calibration lab ref, corner load check notes, or adjustment remarks..."
              className="touch-key w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
            />
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="touch-key px-4 py-2.5 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:border-slate-500"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !selectedScale || !allValid}
              className="touch-key px-5 py-2.5 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-50"
            >
              {saving ? 'Recording Calibration...' : 'Record Calibration Check'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
