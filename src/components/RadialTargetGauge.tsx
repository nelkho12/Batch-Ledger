import type { WeightDisplayUnit } from '../types';
import { formatWeight, formatWeightPlain } from '../utils/calculations';

interface RadialTargetGaugeProps {
  targetKg: number;
  actualKg: number;
  lowerLimitKg: number;
  upperLimitKg: number;
  tolerancePct: number;
  inTolerance: boolean;
  isOverdose: boolean;
  isUnderdose: boolean;
  overdoseAlarm: boolean;
  underdoseAlarm: boolean;
  sku: string;
  materialName: string;
  stage: string;
  scaleCategory: string;
  weightUnit?: WeightDisplayUnit;
}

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

export function RadialTargetGauge({
  targetKg,
  actualKg,
  lowerLimitKg,
  upperLimitKg,
  tolerancePct,
  inTolerance,
  isOverdose,
  isUnderdose,
  overdoseAlarm,
  underdoseAlarm,
  sku,
  materialName,
  stage,
  scaleCategory,
  weightUnit = 'kg'
}: RadialTargetGaugeProps) {
  const cx = 160;
  const cy = 148;
  const radius = 96;
  const decimals = targetKg < 5 ? 3 : 2;

  const dialSpanPct = Math.max(tolerancePct * 8, 9);
  const greenHalfDeg = Math.min(42, Math.max(12, (tolerancePct / dialSpanPct) * 140));
  const variancePct = targetKg > 0 ? ((actualKg - targetKg) / targetKg) * 100 : -dialSpanPct;
  const rawAngle = targetKg > 0 ? (variancePct / dialSpanPct) * 140 : -140;
  const needleDeg = Math.max(-146, Math.min(146, rawAngle));

  const ticks = Array.from({ length: 11 }, (_, idx) => {
    const stepRatio = (idx - 5) / 5; // -1 to +1
    const deg = stepRatio * 140;
    const val = Math.max(0, targetKg * (1 + (stepRatio * dialSpanPct) / 100));
    const inner = polarToCartesian(cx, cy, radius + 11, deg);
    const outer = polarToCartesian(cx, cy, radius + 17, deg);
    const labelPt = polarToCartesian(cx, cy, radius + 30, deg);
    return { idx, deg, val, inner, outer, labelPt };
  });

  const scaleClassLabel =
    scaleCategory === 'Micro Balance'
      ? 'Fine Scales'
      : scaleCategory === 'Floor Scale'
      ? 'Bulk Scales'
      : 'Bench Scales';

  return (
    <div className="h-full flex-1 border border-slate-300 bg-white flex flex-col justify-between">
      <div className="bg-slate-800 px-3 pt-3 pb-2 flex-1 flex flex-col items-center justify-center">
        <svg
          viewBox="0 0 320 268"
          className="w-full max-w-[320px] h-auto select-none"
          role="img"
          aria-label={`Target dial ${formatWeight(targetKg, weightUnit, decimals)}, actual ${formatWeight(actualKg, weightUnit, decimals)}`}
        >
          {/* Outer Metallic Ring & Dark Instrument Face */}
          <circle cx={cx} cy={cy} r={radius + 12} fill="#334155" stroke="#64748b" strokeWidth="2" />
          <circle cx={cx} cy={cy} r={radius - 13} fill="#1e293b" />

          {/* Left Zone: Underdose / Coarse Fill (Amber) */}
          <path
            d={describeArc(cx, cy, radius, -140, -greenHalfDeg)}
            fill="none"
            stroke="#f59e0b"
            strokeWidth="20"
            className={underdoseAlarm ? 'blink-alarm-indicator' : undefined}
          />

          {/* Top Center Zone: Within Tolerance (Bright Green) */}
          <path
            d={describeArc(cx, cy, radius, -greenHalfDeg, greenHalfDeg)}
            fill="none"
            stroke="#22c55e"
            strokeWidth="20"
          />

          {/* Right Zone: Overdose (Crimson Red) */}
          <path
            d={describeArc(cx, cy, radius, greenHalfDeg, 140)}
            fill="none"
            stroke="#b91c1c"
            strokeWidth="20"
            className={overdoseAlarm ? 'blink-alarm-indicator' : undefined}
          />

          {/* Tolerance boundary hairlines */}
          {[-greenHalfDeg, 0, greenHalfDeg].map((markDeg) => {
            const p1 = polarToCartesian(cx, cy, radius - 11, markDeg);
            const p2 = polarToCartesian(cx, cy, radius + 11, markDeg);
            return (
              <line
                key={markDeg}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={markDeg === 0 ? '#ffffff' : '#0f172a'}
                strokeWidth={markDeg === 0 ? '2' : '1.5'}
              />
            );
          })}

          {/* Scale Tick Marks & Numeric Graduations */}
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
                fill={t.idx === 5 ? '#ffffff' : '#cbd5e1'}
                fontSize={t.idx === 5 ? '11.5' : '9.5'}
                fontWeight={t.idx === 5 ? '700' : '500'}
                fontFamily="JetBrains Mono, monospace"
              >
                {formatWeightPlain(t.val, weightUnit, decimals)}
              </text>
            </g>
          ))}

          {/* Center Target & Spec Readout */}
          <text
            x={cx}
            y={cy + 14}
            textAnchor="middle"
            fill="#facc15"
            fontSize="13"
            fontWeight="700"
            fontFamily="JetBrains Mono, monospace"
          >
            Target - {formatWeight(targetKg, weightUnit, decimals)}
          </text>
          <text
            x={cx}
            y={cy + 32}
            textAnchor="middle"
            fill="#e2e8f0"
            fontSize="10.5"
            fontFamily="JetBrains Mono, monospace"
          >
            {formatWeight(lowerLimitKg, weightUnit, decimals)} ↔{' '}
            {formatWeight(upperLimitKg, weightUnit, decimals)}
          </text>
          <text
            x={cx}
            y={cy + 50}
            textAnchor="middle"
            fill={
              inTolerance
                ? '#4ade80'
                : isOverdose
                ? '#fca5a5'
                : isUnderdose
                ? '#fcd34d'
                : '#94a3b8'
            }
            fontSize="10.5"
            fontWeight="700"
            fontFamily="JetBrains Mono, monospace"
          >
            {inTolerance
              ? 'IN TOLERANCE'
              : isOverdose
              ? 'OVERDOSE'
              : isUnderdose
              ? 'UNDERDOSE'
              : 'READY'}
          </text>

          {/* Live Red Needle */}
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

      {/* Component & Measurement Type Strip matching Reference 2 */}
      <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-300 text-xs space-y-1">
        <div className="grid grid-cols-12 gap-2 items-center">
          <span className="col-span-2 text-slate-500">Code:</span>
          <span className="col-span-4 px-2 py-0.5 bg-white border border-slate-300 font-mono font-semibold text-slate-900 truncate">
            {sku}
          </span>
          <span className="col-span-2 text-slate-500 text-right">Item:</span>
          <span className="col-span-4 px-2 py-0.5 bg-white border border-slate-300 font-semibold text-slate-900 truncate">
            {materialName}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 pt-0.5">
          <span>
            Ingredient Stage: <span className="font-semibold text-slate-900">{stage}</span>
          </span>
          <span>
            Scale Class: <span className="font-semibold text-[#0047B3]">{scaleClassLabel}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
