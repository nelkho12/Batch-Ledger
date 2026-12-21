import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Delete,
  Lock,
  Network,
  Pause,
  Play,
  Printer,
  RotateCcw,
  Scale,
  Target,
  Unlock
} from 'lucide-react';
import { api } from '../api/client';
import type {
  ManufacturingDatabase,
  ScaleDevice,
  TouchscreenUiSettings,
  WeightDisplayUnit,
  WorkstationUser
} from '../types';
import {
  displayToKg,
  formatWeight,
  formatWeightNumber,
  formatWeightPlain
} from '../utils/calculations';
import { hasPermission } from '../utils/permissions';
import type { PrintableLabelData } from './LabelPrintModal';
import { RadialTargetGauge } from './RadialTargetGauge';

interface ScaleWeightIndicatorProps {
  db: ManufacturingDatabase;
  activeUser: WorkstationUser;
  onOpenLabel: (label: PrintableLabelData) => void;
  variant?: 'full' | 'compact';
  onOpenFullTerminal?: () => void;
  statusBanner?: string;
  touchSettings?: TouchscreenUiSettings;
}

export const DEFAULT_FALLBACK_SCALE: ScaleDevice = {
  id: 'virtual-station-scale',
  name: 'Station Bench Scale',
  model: 'Standard Weight Indicator · 0.005–60 kg',
  category: 'Bench Scale',
  minKg: 0.005,
  maxKg: 60,
  readabilityKg: 0.005,
  lastCalibratedAt: new Date().toISOString().slice(0, 10),
  nextCalibrationDue: new Date(Date.now() + 180 * 24 * 3600 * 1000).toISOString().slice(0, 10),
  calibrationStatus: 'Calibrated',
  testWeightKg: 20,
  toleranceG: 5,
  connectionConfig: {
    transport: 'Simulated',
    protocol: 'Modbus TCP (FC03/FC04)',
    host: 'localhost',
    port: 502,
    timeoutMs: 1500,
    pollIntervalMs: 500,
    modbusUnitId: 1,
    modbusFunctionCode: 3,
    modbusRegisterAddress: 0,
    modbusDataType: 'FLOAT32',
    modbusByteOrder: 'ABCD',
    scaleFactorToKg: 1
  }
};

function polarToCartesian(cx: number, cy: number, r: number, compassDeg: number) {
  const rad = ((compassDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad)
  };
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number
): string {
  const start = polarToCartesian(cx, cy, r, endDeg);
  const end = polarToCartesian(cx, cy, r, startDeg);
  const largeArcFlag = endDeg - startDeg <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export function RadialCapacityGauge({
  netKg,
  grossKg,
  tareKg,
  maxKg,
  readabilityKg,
  scaleName,
  scaleCategory,
  weightUnit,
  isOverload
}: {
  netKg: number;
  grossKg: number;
  tareKg: number;
  maxKg: number;
  readabilityKg: number;
  scaleName: string;
  scaleCategory: string;
  weightUnit: WeightDisplayUnit;
  isOverload: boolean;
}) {
  const cx = 160;
  const cy = 148;
  const radius = 96;
  const decimals = readabilityKg <= 0.001 ? 3 : maxKg <= 10 ? 3 : 2;
  const loadPct = maxKg > 0 ? Math.min(105, Math.max(0, (grossKg / maxKg) * 100)) : 0;
  const needleDeg = -140 + (Math.min(103, loadPct) / 100) * 280;

  const ticks = Array.from({ length: 11 }, (_, idx) => {
    const ratio = idx / 10;
    const deg = -140 + ratio * 280;
    const val = maxKg * ratio;
    const inner = polarToCartesian(cx, cy, radius + 11, deg);
    const outer = polarToCartesian(cx, cy, radius + 17, deg);
    const labelPt = polarToCartesian(cx, cy, radius + 30, deg);
    return { idx, deg, val, inner, outer, labelPt };
  });

  return (
    <div className="h-full flex-1 border border-slate-300 bg-white flex flex-col justify-between">
      <div className="bg-slate-800 px-3 pt-3 pb-2 flex-1 flex flex-col items-center justify-center">
        <svg
          viewBox="0 0 320 268"
          className="w-full max-w-[320px] h-auto select-none"
          role="img"
          aria-label={`Scale capacity indicator ${formatWeight(netKg, weightUnit, decimals)} of ${formatWeight(maxKg, weightUnit, 0)}`}
        >
          <circle cx={cx} cy={cy} r={radius + 12} fill="#334155" stroke="#64748b" strokeWidth="2" />
          <circle cx={cx} cy={cy} r={radius - 13} fill="#1e293b" />

          {/* Normal Load Arc (0% - 85%) */}
          <path
            d={describeArc(cx, cy, radius, -140, 98)}
            fill="none"
            stroke="#0284c7"
            strokeWidth="20"
          />

          {/* High Load Warning Arc (85% - 95%) */}
          <path
            d={describeArc(cx, cy, radius, 98, 126)}
            fill="none"
            stroke="#f59e0b"
            strokeWidth="20"
          />

          {/* Overload Zone (95% - 100%) */}
          <path
            d={describeArc(cx, cy, radius, 126, 140)}
            fill="none"
            stroke="#b91c1c"
            strokeWidth="20"
            className={isOverload ? 'blink-alarm-indicator' : undefined}
          />

          {ticks.map((t) => (
            <g key={t.idx}>
              <line
                x1={t.inner.x}
                y1={t.inner.y}
                x2={t.outer.x}
                y2={t.outer.y}
                stroke="#cbd5e1"
                strokeWidth="1.5"
              />
              <text
                x={t.labelPt.x}
                y={t.labelPt.y}
                textAnchor="middle"
                dominantBaseline="middle"
                fill={t.idx === 0 || t.idx === 10 ? '#ffffff' : '#cbd5e1'}
                fontSize="9.5"
                fontWeight={t.idx === 0 || t.idx === 10 ? '700' : '500'}
                fontFamily="JetBrains Mono, monospace"
              >
                {formatWeightPlain(t.val, weightUnit, maxKg <= 5 ? 1 : 0)}
              </text>
            </g>
          ))}

          <text
            x={cx}
            y={cy + 14}
            textAnchor="middle"
            fill="#facc15"
            fontSize="13"
            fontWeight="700"
            fontFamily="JetBrains Mono, monospace"
          >
            NET {formatWeight(netKg, weightUnit, 3)}
          </text>
          <text
            x={cx}
            y={cy + 32}
            textAnchor="middle"
            fill="#e2e8f0"
            fontSize="10.5"
            fontFamily="JetBrains Mono, monospace"
          >
            Tare {formatWeight(tareKg, weightUnit, 3)} · Max {formatWeight(maxKg, weightUnit, 0)}
          </text>
          <text
            x={cx}
            y={cy + 50}
            textAnchor="middle"
            fill={isOverload ? '#fca5a5' : loadPct > 85 ? '#fcd34d' : '#38bdf8'}
            fontSize="10.5"
            fontWeight="700"
            fontFamily="JetBrains Mono, monospace"
          >
            {isOverload ? 'OVERLOAD' : `${loadPct.toFixed(1)}% CAPACITY`}
          </text>

          <g
            style={{
              transform: `rotate(${needleDeg}deg)`,
              transformOrigin: `${cx}px ${cy}px`,
              transition: 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)'
            }}
          >
            <polygon
              points={`${cx - 2.2},${cy + 12} ${cx + 2.2},${cy + 12} ${cx + 0.9},${cy - radius + 4} ${cx - 0.9},${cy - radius + 4}`}
              fill="#ef4444"
            />
          </g>
          <circle cx={cx} cy={cy} r="6.5" fill="#dc2626" stroke="#fee2e2" strokeWidth="1.5" />
        </svg>
      </div>

      <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-300 text-xs space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">Active Scale:</span>
          <span className="font-semibold text-slate-900 truncate">{scaleName}</span>
        </div>
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
          <span>
            Mode: <span className="font-semibold text-slate-900">Free-Weigh Indicator</span>
          </span>
          <span>
            Class: <span className="font-semibold text-[#0047B3]">{scaleCategory}</span>
          </span>
        </div>
      </div>
    </div>
  );
}

export function ScaleWeightIndicator({
  db,
  activeUser,
  onOpenLabel,
  variant = 'full',
  onOpenFullTerminal,
  statusBanner,
  touchSettings
}: ScaleWeightIndicatorProps) {
  const showRadialGauge = touchSettings ? touchSettings.showRadialGauge : true;
  const readoutSize = touchSettings?.readoutSize ?? 'standard';
  const weightUnit: WeightDisplayUnit = db.systemSettings?.weightUnit ?? 'kg';
  const canWeigh = hasPermission(activeUser, 'action:weigh');

  const scales = db.scales.length > 0 ? db.scales : [DEFAULT_FALLBACK_SCALE];
  const hasConfiguredScales = db.scales.length > 0;

  const [selectedScaleId, setSelectedScaleId] = useState<string>(scales[0].id);
  const activeScale = scales.find((s) => s.id === selectedScaleId) ?? scales[0];
  const activeScaleCfg = activeScale.connectionConfig;
  const isHardwareScale = Boolean(
    hasConfiguredScales && activeScaleCfg && activeScaleCfg.transport !== 'Simulated'
  );

  const [scaleGrossKg, setScaleGrossKg] = useState<number>(0);
  const [tareOffsetKg, setTareOffsetKg] = useState<number>(0);
  const [holdActive, setHoldActive] = useState(false);
  const [heldSnapshot, setHeldSnapshot] = useState<{ grossKg: number; tareKg: number } | null>(null);

  const [autoPollHardware, setAutoPollHardware] = useState(false);
  const [readingHardware, setReadingHardware] = useState(false);
  const [liveLinkInfo, setLiveLinkInfo] = useState<{
    status: 'idle' | 'ok' | 'error';
    latencyMs?: number;
    stable?: boolean;
    message?: string;
  }>({ status: 'idle' });

  // Optional Check-Weigh Target Mode
  const [checkWeighEnabled, setCheckWeighEnabled] = useState(false);
  const [targetWeightInput, setTargetWeightInput] = useState(
    formatWeightPlain(1, weightUnit, 2)
  );
  const [tolerancePct, setTolerancePct] = useState<number>(1.0);

  // Numpad for simulated / check-weigh testing
  const [keypadBuffer, setKeypadBuffer] = useState('');
  const [keypadLocked, setKeypadLocked] = useState<boolean>(() => {
    try {
      return localStorage.getItem('weighing_keypad_locked') === 'true';
    } catch {
      return false;
    }
  });

  const prevUnitRef = useRef<WeightDisplayUnit>(weightUnit);
  useEffect(() => {
    if (prevUnitRef.current !== weightUnit) {
      const currentVal = Number(targetWeightInput);
      if (Number.isFinite(currentVal) && currentVal > 0) {
        const valKg = displayToKg(currentVal, prevUnitRef.current);
        setTargetWeightInput(formatWeightPlain(valKg, weightUnit, 2));
      } else {
        setTargetWeightInput(formatWeightPlain(1, weightUnit, 2));
      }
      prevUnitRef.current = weightUnit;
    }
  }, [weightUnit, targetWeightInput]);

  useEffect(() => {
    if (scales.length > 0 && !scales.some((s) => s.id === selectedScaleId)) {
      setSelectedScaleId(scales[0].id);
    }
  }, [scales, selectedScaleId]);

  useEffect(() => {
    setLiveLinkInfo({ status: 'idle' });
    if (!isHardwareScale) {
      setAutoPollHardware(false);
    }
  }, [activeScale.id, isHardwareScale]);

  useEffect(() => {
    if (!autoPollHardware || !isHardwareScale || !canWeigh) {
      return;
    }
    let cancelled = false;
    const pollMs = Math.max(300, activeScaleCfg?.pollIntervalMs ?? 500);
    const timer = setInterval(async () => {
      try {
        const reading = await api.readScaleLive(activeScale.id);
        if (cancelled) return;
        setScaleGrossKg(reading.weightKg);
        setLiveLinkInfo({
          status: 'ok',
          latencyMs: reading.latencyMs,
          stable: reading.stable
        });
      } catch (err) {
        if (cancelled) return;
        setAutoPollHardware(false);
        setLiveLinkInfo({
          status: 'error',
          message: err instanceof Error ? err.message : 'Hardware poll failed.'
        });
      }
    }, pollMs);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [autoPollHardware, isHardwareScale, activeScale.id, activeScaleCfg?.pollIntervalMs, canWeigh]);

  const displayedGrossKg = holdActive && heldSnapshot ? heldSnapshot.grossKg : scaleGrossKg;
  const displayedTareKg = holdActive && heldSnapshot ? heldSnapshot.tareKg : tareOffsetKg;
  const netScaleKg = Math.max(0, Math.round((displayedGrossKg - displayedTareKg) * 1000) / 1000);

  const scaleMaxKg = activeScale.maxKg || 60;
  const isOverload = displayedGrossKg > scaleMaxKg + 0.0001;
  const capacityPct = scaleMaxKg > 0 ? Math.min(100, Math.max(0, (displayedGrossKg / scaleMaxKg) * 100)) : 0;

  const targetKg = Math.max(0, displayToKg(Number(targetWeightInput) || 0, weightUnit));
  const lowerLimitKg = Math.round(targetKg * (1 - tolerancePct / 100) * 1000) / 1000;
  const upperLimitKg = Math.round(targetKg * (1 + tolerancePct / 100) * 1000) / 1000;
  const variancePct = targetKg > 0 ? ((netScaleKg - targetKg) / targetKg) * 100 : 0;
  const inTolerance =
    checkWeighEnabled && targetKg > 0
      ? netScaleKg >= lowerLimitKg && netScaleKg <= upperLimitKg
      : false;
  const isOverdose = checkWeighEnabled && targetKg > 0 ? netScaleKg > upperLimitKg + 0.0001 : false;
  const isUnderdose = checkWeighEnabled && targetKg > 0 ? netScaleKg < lowerLimitKg - 0.0001 : false;
  const isOutOfCal = activeScale.calibrationStatus === 'Out of Tolerance';

  const gaugePct = useMemo(() => {
    if (!checkWeighEnabled || targetKg <= 0) return capacityPct;
    const span = Math.max(tolerancePct * 2.5, 0.5);
    const ratio = (variancePct + span) / (span * 2);
    return Math.min(98, Math.max(2, ratio * 100));
  }, [checkWeighEnabled, targetKg, tolerancePct, variancePct, capacityPct]);

  const stepDeltas = useMemo(() => {
    if (scaleMaxKg <= 5) return [-0.1, -0.01, -0.001, 0.001, 0.01, 0.1];
    if (scaleMaxKg <= 100) return [-1.0, -0.1, -0.01, 0.01, 0.1, 1.0];
    return [-10.0, -1.0, -0.1, 0.1, 1.0, 10.0];
  }, [scaleMaxKg]);

  const handleReadHardwareOnce = async () => {
    if (!isHardwareScale || !canWeigh) return;
    setReadingHardware(true);
    try {
      const reading = await api.readScaleLive(activeScale.id);
      setScaleGrossKg(reading.weightKg);
      setLiveLinkInfo({
        status: 'ok',
        latencyMs: reading.latencyMs,
        stable: reading.stable
      });
    } catch (err) {
      setLiveLinkInfo({
        status: 'error',
        message: err instanceof Error ? err.message : 'Unable to read scale.'
      });
    } finally {
      setReadingHardware(false);
    }
  };

  const handleZero = async () => {
    if (!canWeigh) return;
    setHoldActive(false);
    setHeldSnapshot(null);
    setScaleGrossKg(0);
    setTareOffsetKg(0);
    setKeypadBuffer('');
    if (isHardwareScale) {
      try {
        const res = await api.sendScaleCommand(activeScale.id, 'ZERO');
        setLiveLinkInfo({
          status: 'ok',
          latencyMs: res.latencyMs,
          stable: true,
          message: 'Hardware ZERO sent'
        });
      } catch (err) {
        setLiveLinkInfo({
          status: 'error',
          message: err instanceof Error ? err.message : 'Hardware ZERO command failed.'
        });
      }
    }
  };

  const handleTare = async () => {
    if (!canWeigh) return;
    setHoldActive(false);
    setHeldSnapshot(null);
    setTareOffsetKg(scaleGrossKg);
    if (isHardwareScale) {
      try {
        const res = await api.sendScaleCommand(activeScale.id, 'TARE');
        setLiveLinkInfo({
          status: 'ok',
          latencyMs: res.latencyMs,
          stable: true,
          message: 'Hardware TARE sent'
        });
      } catch (err) {
        setLiveLinkInfo({
          status: 'error',
          message: err instanceof Error ? err.message : 'Hardware TARE command failed.'
        });
      }
    }
  };

  const handleClearTare = () => {
    if (!canWeigh) return;
    setHoldActive(false);
    setHeldSnapshot(null);
    setTareOffsetKg(0);
  };

  const handleToggleHold = () => {
    if (holdActive) {
      setHoldActive(false);
      setHeldSnapshot(null);
    } else {
      setHeldSnapshot({ grossKg: scaleGrossKg, tareKg: tareOffsetKg });
      setHoldActive(true);
    }
  };

  const toggleKeypadLock = () => {
    setKeypadLocked((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('weighing_keypad_locked', String(next));
      } catch {
        // ignore storage failures
      }
      if (next) setKeypadBuffer('');
      return next;
    });
  };

  const handleKeypadPress = (key: string) => {
    if (!canWeigh || keypadLocked) return;
    if (key === 'CLR') {
      setKeypadBuffer('');
      return;
    }
    if (key === 'BACK') {
      setKeypadBuffer((prev) => prev.slice(0, -1));
      return;
    }
    if (key === 'APPLY') {
      const rawVal = Number(keypadBuffer);
      if (Number.isFinite(rawVal) && rawVal >= 0) {
        const valKg = displayToKg(rawVal, weightUnit);
        setHoldActive(false);
        setHeldSnapshot(null);
        setScaleGrossKg(Math.round((valKg + tareOffsetKg) * 1000) / 1000);
      }
      setKeypadBuffer('');
      return;
    }
    if (key === '.' && keypadBuffer.includes('.')) return;
    setKeypadBuffer((prev) => {
      if (prev === '0' && key !== '.') return key;
      if (prev.length >= 9) return prev;
      return prev + key;
    });
  };

  const handlePrintTicket = () => {
    onOpenLabel({
      title: `Scale Weight Ticket · ${activeScale.name}`,
      subtitle: `${activeScale.model} (${
        displayedTareKg > 0
          ? `Gross ${formatWeight(displayedGrossKg, weightUnit, 3)} / Tare ${formatWeight(displayedTareKg, weightUnit, 3)}`
          : 'Direct Gross Reading'
      })`,
      code: `WT-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`,
      batchNumber: checkWeighEnabled && targetKg > 0 ? 'CHECK-WEIGH' : 'SCALE-READ',
      netWeightKg: netScaleKg,
      targetWeightKg: checkWeighEnabled && targetKg > 0 ? targetKg : undefined,
      weightUnit,
      allergens: [],
      operator: activeUser.name,
      timestamp: new Date().toISOString()
    });
  };

  const decimals = activeScale.readabilityKg < 0.01 ? 3 : 2;

  // Compact Persistent Strip for Touchscreen non-weighing steps
  if (variant === 'compact') {
    return (
      <div className="border border-slate-300 bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="inline-flex items-center gap-2">
            <div className="w-8 h-8 rounded bg-[#0047B3] text-white flex items-center justify-center shrink-0">
              <Scale className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-slate-500 leading-none">
                Scale Weight Indicator
              </div>
              {hasConfiguredScales && scales.length > 1 ? (
                <select
                  aria-label="Select active scale"
                  value={activeScale.id}
                  onChange={(e) => setSelectedScaleId(e.target.value)}
                  className="mt-0.5 text-xs font-semibold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
                >
                  {scales.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.calibrationStatus})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="mt-0.5 text-xs font-semibold text-slate-900 truncate">
                  {activeScale.name}
                </div>
              )}
            </div>
          </div>

          <div className="h-8 w-px bg-slate-200 hidden sm:block" />

          <div className="flex items-baseline gap-3">
            <div className="font-mono tabular-nums text-2xl font-bold text-[#0047B3] leading-none">
              {formatWeightNumber(netScaleKg, weightUnit, decimals)}{' '}
              <span className="text-sm font-semibold text-slate-500">{weightUnit}</span>
            </div>
            <div className="hidden md:flex items-center gap-2 text-[11px] font-mono text-slate-600">
              <span>{displayedTareKg > 0 ? 'NET' : 'GROSS'}</span>
              <span>·</span>
              <span>Tare {formatWeight(displayedTareKg, weightUnit, decimals)}</span>
              {liveLinkInfo.status === 'ok' && (
                <>
                  <span>·</span>
                  <span className="text-emerald-700 font-semibold">
                    {liveLinkInfo.stable ? 'STABLE' : 'MOTION'}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWeigh && (
            <>
              <button
                type="button"
                onClick={() => void handleZero()}
                className="touch-key px-3 py-1.5 text-xs font-semibold bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded text-slate-800"
              >
                Zero
              </button>
              <button
                type="button"
                onClick={() => void handleTare()}
                className="touch-key px-3 py-1.5 text-xs font-semibold bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded text-slate-800"
              >
                Tare
              </button>
              {isHardwareScale && (
                <button
                  type="button"
                  disabled={readingHardware}
                  onClick={() => void handleReadHardwareOnce()}
                  className="touch-key px-3 py-1.5 text-xs font-semibold bg-blue-50 hover:bg-blue-100 border border-[#0047B3]/30 rounded text-[#0047B3] disabled:opacity-40"
                >
                  {readingHardware ? 'Reading...' : 'Read'}
                </button>
              )}
            </>
          )}
          {onOpenFullTerminal && (
            <button
              type="button"
              onClick={onOpenFullTerminal}
              className="touch-key inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded"
            >
              <Scale className="w-3.5 h-3.5" />
              <span>Scale View</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  // Full Touchscreen Industrial Weight Indicator
  const statusBadgeText = isOutOfCal
    ? 'OUT OF TOLERANCE'
    : holdActive
    ? 'DISPLAY HELD'
    : isOverload
    ? 'OVERLOAD'
    : checkWeighEnabled && targetKg > 0
    ? inTolerance
      ? 'IN TOLERANCE'
      : isOverdose
      ? 'OVER TARGET'
      : 'UNDER TARGET'
    : liveLinkInfo.status === 'ok'
    ? liveLinkInfo.stable
      ? 'STABLE · LIVE'
      : 'MOTION · LIVE'
    : isHardwareScale
    ? 'SCALE READY'
    : 'SIMULATED INDICATOR';

  return (
    <div className="space-y-4">
      {statusBanner && (
        <div className="px-4 py-2.5 border border-blue-200 bg-blue-50/70 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
          <span>{statusBanner}</span>
          {!hasConfiguredScales && (
            <span className="font-mono text-[11px] font-semibold text-[#0047B3]">
              Built-in Virtual Indicator Active
            </span>
          )}
        </div>
      )}

      <div className="w-full border border-slate-300 bg-white text-slate-900">
        {/* Top Industrial Scale Indicator Header */}
        <div className="px-5 py-3.5 border-b-2 border-[#003380] bg-[#0047B3] text-white flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span className="px-2 py-0.5 bg-white text-[#0047B3] rounded font-bold">
                WEIGHT INDICATOR
              </span>
              <span className="px-2 py-0.5 bg-white/15 border border-white/25 rounded text-white">
                {activeScale.category}
              </span>
              <span className="px-2 py-0.5 bg-white/15 border border-white/25 rounded text-white">
                Unit: {weightUnit}
              </span>
            </div>
            <h2 className="mt-1.5 text-lg sm:text-xl font-display font-bold text-white truncate">
              {activeScale.name}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className={`px-3 py-2 text-xs font-mono font-bold border rounded ${
                isOutOfCal || isOverload || isOverdose
                  ? 'blink-overdose-badge'
                  : isUnderdose || holdActive
                  ? 'border-amber-300 bg-amber-100 text-amber-900'
                  : inTolerance || liveLinkInfo.status === 'ok'
                  ? 'border-emerald-300 bg-emerald-100 text-emerald-900'
                  : 'border-white bg-white text-[#0047B3]'
              }`}
            >
              {statusBadgeText}
            </div>
          </div>
        </div>

        {/* 1-Tap Scale Selector Strip */}
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-2">
          {scales.map((s) => {
            const isSelected = activeScale.id === s.id;
            const isCalOk = s.calibrationStatus === 'Calibrated';
            const sCfg = s.connectionConfig;
            const isHw = Boolean(hasConfiguredScales && sCfg && sCfg.transport !== 'Simulated');
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedScaleId(s.id)}
                className={`touch-key px-3 py-2 rounded border text-left transition-colors ${
                  isSelected
                    ? 'bg-white border-2 border-[#0047B3] text-slate-900 shadow-sm'
                    : 'bg-white/80 border-slate-300 text-slate-700 hover:border-slate-400'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold truncate inline-flex items-center gap-1.5">
                    <Scale
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isSelected ? 'text-[#0047B3]' : 'text-slate-500'
                      }`}
                    />
                    <span className="truncate">{s.name}</span>
                  </span>
                  <span
                    className={`font-mono text-[11px] font-semibold shrink-0 ${
                      isCalOk ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {!hasConfiguredScales ? 'BUILT-IN' : isCalOk ? 'CAL OK' : s.calibrationStatus.toUpperCase()}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-slate-500 mt-0.5 flex items-center justify-between gap-2">
                  <span>
                    {formatWeightNumber(s.minKg, weightUnit, s.minKg < 1 ? 3 : 0)}–
                    {formatWeight(s.maxKg, weightUnit, 0)} · d=
                    {formatWeight(s.readabilityKg, weightUnit, 3)}
                  </span>
                  <span className={isHw ? 'text-[#0047B3] font-semibold' : 'text-slate-500'}>
                    {isHw ? `${sCfg?.transport}` : 'Sim'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Main Indicator Body */}
        <div className="p-5 sm:p-6 space-y-5">
          {/* Hardware Scale Live Link Bar (when connected scale is configured) */}
          {isHardwareScale && (
            <div className="space-y-2">
              <div className="px-3.5 py-2 border border-slate-300 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs min-w-0 flex-1">
                  <Network className="w-4 h-4 text-[#0047B3] shrink-0" />
                  <div className="truncate min-w-0">
                    <span className="font-semibold text-slate-900">{activeScale.name}</span>
                    <span className="font-mono text-[11px] text-slate-600 ml-2">
                      {activeScaleCfg?.host}:{activeScaleCfg?.port} · {activeScaleCfg?.protocol}
                    </span>
                  </div>
                </div>
                {canWeigh && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={readingHardware}
                      onClick={() => void handleReadHardwareOnce()}
                      className="touch-key px-3 py-1.5 text-xs font-semibold bg-white hover:bg-slate-100 border border-slate-300 rounded text-slate-800 disabled:opacity-40"
                    >
                      {readingHardware ? 'Reading...' : 'Read Scale'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoPollHardware((v) => !v)}
                      className={`touch-key px-3 py-1.5 text-xs font-semibold rounded border inline-flex items-center gap-1.5 ${
                        autoPollHardware
                          ? 'bg-[#0047B3] border-[#003380] text-white'
                          : 'bg-white border-slate-300 text-slate-800'
                      }`}
                    >
                      <Activity className="w-3.5 h-3.5" />
                      <span>{autoPollHardware ? 'Polling Live' : 'Auto-Poll'}</span>
                    </button>
                  </div>
                )}
              </div>

              {liveLinkInfo.status === 'ok' && (
                <div className="text-[11px] font-mono text-emerald-700 font-semibold flex items-center justify-between px-1">
                  <span>
                    {liveLinkInfo.message ?? 'Live frame received'} ·{' '}
                    {liveLinkInfo.stable ? 'STABLE' : 'MOTION'}
                  </span>
                  {liveLinkInfo.latencyMs !== undefined && <span>{liveLinkInfo.latencyMs} ms</span>}
                </div>
              )}
              {liveLinkInfo.status === 'error' && liveLinkInfo.message && (
                <div className="p-2 rounded border border-red-300 bg-red-50 text-[11px] font-mono text-red-800">
                  Scale Link Error: {liveLinkInfo.message}
                </div>
              )}
            </div>
          )}

          {/* Dual Digital Readout + Radial Dial */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
            {/* Left: IND890-Style Digital Weight Readout */}
            <div
              className={`${showRadialGauge ? 'xl:col-span-7' : 'xl:col-span-12'} h-full border-2 p-5 flex flex-col justify-between gap-4 transition-colors ${
                isOverload || isOverdose
                  ? 'blink-overdose-panel'
                  : isUnderdose
                  ? 'blink-underdose-panel'
                  : inTolerance
                  ? 'border-emerald-500 bg-white'
                  : 'border-slate-300 bg-white'
              }`}
            >
              {/* Top Digital Readout */}
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-200 pb-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span className="font-semibold">
                      {displayedTareKg > 0 ? 'Net Scale Weight' : 'Gross Scale Weight'}
                    </span>
                    <span className="font-mono font-bold px-2 py-0.5 rounded border border-slate-300 bg-slate-100 text-[#0047B3]">
                      {displayedTareKg > 0 ? 'NET' : 'GROSS'}
                    </span>
                    {holdActive && (
                      <span className="font-mono font-bold px-2 py-0.5 rounded border border-amber-400 bg-amber-100 text-amber-900">
                        HOLD
                      </span>
                    )}
                    {checkWeighEnabled && targetKg > 0 && (
                      <span
                        className={`font-mono font-bold px-2 py-0.5 rounded border ${
                          isOverdose
                            ? 'blink-overdose-badge'
                            : isUnderdose
                            ? 'blink-underdose-badge'
                            : inTolerance
                            ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                            : 'border-slate-300 bg-slate-100 text-[#0047B3]'
                        }`}
                      >
                        {variancePct >= 0
                          ? `+${variancePct.toFixed(2)}%`
                          : `${variancePct.toFixed(2)}%`}{' '}
                        ({netScaleKg - targetKg >= 0 ? '+' : ''}
                        {formatWeight(netScaleKg - targetKg, weightUnit, decimals)})
                      </span>
                    )}
                  </div>

                  <div
                    className={`pt-1 font-mono tabular-nums font-bold tracking-tight leading-none whitespace-nowrap ${
                      readoutSize === 'compact'
                        ? 'text-4xl sm:text-5xl xl:text-6xl'
                        : readoutSize === 'large'
                        ? 'text-6xl sm:text-8xl xl:text-[6.25rem]'
                        : 'text-6xl sm:text-7xl xl:text-[5.25rem]'
                    } ${
                      isOverload || isOverdose
                        ? 'text-red-600'
                        : inTolerance
                        ? 'text-emerald-700'
                        : isUnderdose
                        ? 'text-amber-700'
                        : 'text-[#0047B3]'
                    }`}
                  >
                    {formatWeightNumber(netScaleKg, weightUnit, decimals)}{' '}
                    <span
                      className={`font-semibold text-slate-500 ${
                        readoutSize === 'compact'
                          ? 'text-xl sm:text-2xl xl:text-3xl'
                          : 'text-3xl sm:text-4xl xl:text-5xl'
                      }`}
                    >
                      {weightUnit}
                    </span>
                  </div>
                </div>

                <div className="sm:text-right font-mono text-xs text-slate-600 space-y-1 shrink-0">
                  <div className="font-bold text-[#0047B3]">
                    Max {formatWeight(scaleMaxKg, weightUnit, 0)}
                  </div>
                  <div>Gross {formatWeight(displayedGrossKg, weightUnit, decimals)}</div>
                  <div>Tare {formatWeight(displayedTareKg, weightUnit, decimals)}</div>
                </div>
              </div>

              {/* 4-Cell Metrology Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono bg-slate-50 border border-slate-200 p-3.5">
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Gross Weight</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {formatWeight(displayedGrossKg, weightUnit, decimals)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Tare Offset</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {formatWeight(displayedTareKg, weightUnit, decimals)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Readability (d)</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {formatWeight(activeScale.readabilityKg, weightUnit, 3)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">Capacity Used</div>
                  <div
                    className={`font-semibold mt-0.5 ${
                      isOverload
                        ? 'text-red-700'
                        : capacityPct > 85
                        ? 'text-amber-700'
                        : 'text-[#0047B3]'
                    }`}
                  >
                    {capacityPct.toFixed(1)}%
                  </div>
                </div>
              </div>

              {/* Bottom Bar: Check-Weigh Tolerance Bar OR Scale Capacity Bar */}
              {checkWeighEnabled && targetKg > 0 ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-2 text-center font-mono text-xs font-bold">
                    <div
                      className={`py-1.5 px-2 border rounded transition-colors ${
                        isUnderdose
                          ? 'blink-underdose-badge'
                          : 'border-slate-300 bg-slate-100 text-slate-400'
                      }`}
                    >
                      UNDER &lt; {formatWeight(lowerLimitKg, weightUnit, decimals)}
                    </div>
                    <div
                      className={`py-1.5 px-2 border rounded transition-colors ${
                        inTolerance
                          ? 'border-emerald-700 bg-emerald-600 text-white'
                          : 'border-slate-300 bg-slate-100 text-slate-400'
                      }`}
                    >
                      IN TOLERANCE (±{tolerancePct}%)
                    </div>
                    <div
                      className={`py-1.5 px-2 border rounded transition-colors ${
                        isOverdose
                          ? 'blink-overdose-badge'
                          : 'border-slate-300 bg-slate-100 text-slate-400'
                      }`}
                    >
                      OVER &gt; {formatWeight(upperLimitKg, weightUnit, decimals)}
                    </div>
                  </div>

                  <div className="relative h-8 bg-slate-200 border border-slate-300 overflow-hidden">
                    <div
                      className="absolute top-0 bottom-0 bg-emerald-100 border-x-2 border-emerald-600"
                      style={{ left: '30%', width: '40%' }}
                    />
                    <div className="absolute top-0 bottom-0 left-1/2 w-0.5 bg-slate-900" />
                    <div
                      className={`absolute top-0 bottom-0 w-3 transition-all duration-150 ${
                        inTolerance
                          ? 'bg-emerald-600'
                          : isOverdose
                          ? 'bg-red-600'
                          : 'bg-amber-600'
                      }`}
                      style={{ left: `calc(${gaugePct}% - 6px)` }}
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono text-slate-600">
                    <span>Scale Load Capacity</span>
                    <span>
                      {formatWeight(displayedGrossKg, weightUnit, decimals)} /{' '}
                      {formatWeight(scaleMaxKg, weightUnit, 0)}
                    </span>
                  </div>
                  <div className="relative h-7 bg-slate-200 border border-slate-300 overflow-hidden">
                    <div
                      className={`absolute top-0 bottom-0 left-0 transition-all duration-150 ${
                        isOverload
                          ? 'bg-red-600 blink-alarm-indicator'
                          : capacityPct > 85
                          ? 'bg-amber-500'
                          : 'bg-[#0047B3]'
                      }`}
                      style={{ width: `${capacityPct}%` }}
                    />
                  </div>
                  {isOverload && (
                    <div className="text-xs font-mono font-bold text-red-700 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>
                        OVERLOAD: Weight exceeds scale max capacity of{' '}
                        {formatWeight(scaleMaxKg, weightUnit, 0)}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right: Radial Dial + Check-Weigh Target Control */}
            {showRadialGauge && (
              <div className="xl:col-span-5 flex flex-col gap-3">
                {checkWeighEnabled && targetKg > 0 ? (
                  <RadialTargetGauge
                    targetKg={targetKg}
                    actualKg={netScaleKg}
                    lowerLimitKg={lowerLimitKg}
                    upperLimitKg={upperLimitKg}
                    tolerancePct={tolerancePct}
                    inTolerance={inTolerance}
                    isOverdose={isOverdose}
                    isUnderdose={isUnderdose}
                    overdoseAlarm={isOverdose}
                    underdoseAlarm={isUnderdose}
                    sku="CHECK"
                    materialName="Check-Weigh Target"
                    stage="Standalone Scale"
                    scaleCategory={activeScale.category}
                    weightUnit={weightUnit}
                  />
                ) : (
                  <RadialCapacityGauge
                    netKg={netScaleKg}
                    grossKg={displayedGrossKg}
                    tareKg={displayedTareKg}
                    maxKg={scaleMaxKg}
                    readabilityKg={activeScale.readabilityKg}
                    scaleName={activeScale.name}
                    scaleCategory={activeScale.category}
                    weightUnit={weightUnit}
                    isOverload={isOverload}
                  />
                )}
              </div>
            )}
          </div>

          {/* Primary Scale Indicator Function Keys */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <button
              type="button"
              disabled={!canWeigh}
              onClick={() => void handleZero()}
              className="touch-key inline-flex items-center justify-center gap-2 px-4 py-3 text-xs font-semibold bg-white hover:bg-slate-100 border border-slate-300 rounded text-slate-900 disabled:opacity-40"
            >
              <svg
                viewBox="0 0 26 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="w-5 h-3.5 shrink-0 text-[#0047B3]"
                aria-hidden="true"
              >
                <path d="M1 8h5m0 0-2-2m2 2-2 2" />
                <rect x="9.5" y="3" width="7" height="10" rx="3.5" />
                <path d="M25 8h-5m0 0 2-2m-2 2 2 2" />
              </svg>
              <span>Zero</span>
            </button>

            <button
              type="button"
              disabled={!canWeigh}
              onClick={() => void handleTare()}
              className="touch-key inline-flex items-center justify-center gap-2 px-4 py-3 text-xs font-semibold bg-white hover:bg-slate-100 border border-slate-300 rounded text-slate-900 disabled:opacity-40"
            >
              <svg
                viewBox="0 0 26 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="w-5 h-3.5 shrink-0 text-[#0047B3]"
                aria-hidden="true"
              >
                <path d="M1 8h5m0 0-2-2m2 2-2 2" />
                <path d="M9.5 3.5h7M13 3.5v9" />
                <path d="M25 8h-5m0 0 2-2m-2 2 2 2" />
              </svg>
              <span>Tare</span>
            </button>

            <button
              type="button"
              disabled={!canWeigh || tareOffsetKg === 0}
              onClick={handleClearTare}
              className="touch-key inline-flex items-center justify-center gap-1.5 px-4 py-3 text-xs font-semibold bg-white hover:bg-slate-100 border border-slate-300 rounded text-slate-700 disabled:opacity-40"
            >
              <RotateCcw className="w-4 h-4 text-slate-600" />
              <span>Clear Tare</span>
            </button>

            <button
              type="button"
              onClick={handleToggleHold}
              className={`touch-key inline-flex items-center justify-center gap-1.5 px-4 py-3 text-xs font-semibold rounded border ${
                holdActive
                  ? 'bg-amber-600 border-amber-700 text-white'
                  : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-900'
              }`}
            >
              {holdActive ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              <span>{holdActive ? 'Release Hold' : 'Hold Display'}</span>
            </button>

            <button
              type="button"
              onClick={handlePrintTicket}
              className="touch-key col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 px-4 py-3 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] border border-[#003380] rounded"
            >
              <Printer className="w-4 h-4" />
              <span>Print Ticket</span>
            </button>
          </div>

          {/* Optional Check-Weigh Target Strip */}
          <div className="border border-slate-300 bg-slate-50 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setCheckWeighEnabled((v) => !v)}
                className={`touch-key inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold rounded border transition-colors ${
                  checkWeighEnabled
                    ? 'bg-[#0047B3] border-[#003380] text-white'
                    : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                }`}
              >
                <Target className="w-4 h-4" />
                <span>Check-Weigh Target: {checkWeighEnabled ? 'ON' : 'OFF'}</span>
              </button>
              <span className="text-slate-600 hidden sm:inline">
                {checkWeighEnabled
                  ? 'Dial & tolerance bar track your target check-weight'
                  : 'Enable to check-weigh bags or containers against a target weight'}
              </span>
            </div>

            {checkWeighEnabled && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                  <span>Target ({weightUnit}):</span>
                  <input
                    type="number"
                    min="0.001"
                    step={weightUnit === 'g' ? '10' : '0.1'}
                    value={targetWeightInput}
                    onChange={(e) => setTargetWeightInput(e.target.value)}
                    className="touch-key w-24 px-2.5 py-1.5 font-mono bg-white border border-slate-300 rounded text-slate-900"
                  />
                </label>
                <div className="inline-flex items-center gap-1 p-1 bg-white border border-slate-300 rounded">
                  {[0.5, 1, 2, 5].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setTolerancePct(pct)}
                      className={`px-2.5 py-2 text-[11px] font-mono font-semibold rounded transition-colors ${
                        tolerancePct === pct
                          ? 'bg-[#0047B3] text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      ±{pct}%
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Load Cell Simulator + Touch Keypad (for testing or manual weight entry) */}
          {canWeigh && !autoPollHardware && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              <div className="lg:col-span-7 flex flex-col justify-between gap-3 border border-slate-300 bg-slate-50 p-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span className="font-medium">
                      {isHardwareScale ? 'Manual Test Override' : 'Load Cell Weight Input'}
                    </span>
                    <span className="font-mono font-semibold text-slate-800">
                      Readability d = {formatWeight(activeScale.readabilityKg, weightUnit, 3)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.min(scaleMaxKg, checkWeighEnabled && targetKg > 0 ? Math.max(5, targetKg * 1.5) : scaleMaxKg)}
                    step={activeScale.readabilityKg || 0.005}
                    value={Math.min(scaleGrossKg, scaleMaxKg)}
                    onChange={(e) => {
                      setHoldActive(false);
                      setHeldSnapshot(null);
                      setScaleGrossKg(Number(e.target.value));
                    }}
                    className="w-full h-3 accent-[#0047B3] cursor-pointer"
                  />
                  <div className="grid grid-cols-3 gap-2 text-xs font-mono">
                    {stepDeltas.map((delta) => (
                      <button
                        key={delta}
                        type="button"
                        onClick={() => {
                          setHoldActive(false);
                          setHeldSnapshot(null);
                          setScaleGrossKg((prev) =>
                            Math.max(0, Math.round((prev + delta) * 1000) / 1000)
                          );
                        }}
                        className="touch-key py-3 bg-white hover:bg-blue-50 border border-slate-300 rounded text-slate-900 font-semibold"
                      >
                        {delta > 0
                          ? `+${formatWeight(delta, weightUnit, 3)}`
                          : formatWeight(delta, weightUnit, 3)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="lg:col-span-5 border border-slate-300 bg-slate-50 p-4 flex flex-col justify-between gap-2.5">
                <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white border border-slate-300 rounded">
                  <span
                    className={`text-[11px] font-mono font-semibold ${
                      keypadLocked ? 'text-amber-700' : 'text-slate-500'
                    }`}
                  >
                    {keypadLocked ? 'KEYPAD LOCKED' : `KEYPAD ${weightUnit.toUpperCase()}`}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`font-mono tabular-nums text-lg font-bold ${
                        keypadLocked ? 'text-slate-400' : 'text-[#0047B3]'
                      }`}
                    >
                      {keypadLocked
                        ? '—'
                        : keypadBuffer || formatWeightNumber(netScaleKg, weightUnit, decimals)}
                    </span>
                    <button
                      type="button"
                      onClick={toggleKeypadLock}
                      className={`touch-key inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded border whitespace-nowrap ${
                        keypadLocked
                          ? 'bg-amber-600 hover:bg-amber-700 border-amber-700 text-white'
                          : 'bg-slate-100 hover:bg-amber-50 border-slate-300 text-slate-800'
                      }`}
                    >
                      {keypadLocked ? (
                        <>
                          <Unlock className="w-3.5 h-3.5" />
                          <span>Unlock</span>
                        </>
                      ) : (
                        <>
                          <Lock className="w-3.5 h-3.5" />
                          <span>Lock</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 font-mono text-sm font-semibold">
                  {['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', 'BACK'].map((k) => (
                    <button
                      key={k}
                      type="button"
                      disabled={keypadLocked}
                      onClick={() => handleKeypadPress(k)}
                      className="touch-key py-2.5 bg-white hover:bg-blue-50 border border-slate-300 rounded text-slate-900 flex items-center justify-center disabled:opacity-40"
                    >
                      {k === 'BACK' ? <Delete className="w-4 h-4" /> : k}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs font-semibold">
                  <button
                    type="button"
                    disabled={keypadLocked}
                    onClick={() => handleKeypadPress('CLR')}
                    className="touch-key py-2.5 bg-white hover:bg-slate-100 border border-slate-300 rounded text-slate-700 disabled:opacity-40"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={keypadLocked || !keypadBuffer}
                    onClick={() => handleKeypadPress('APPLY')}
                    className="touch-key py-2.5 bg-[#0047B3] hover:bg-[#003994] border border-[#003380] rounded text-white disabled:opacity-40"
                  >
                    Apply Weight
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
