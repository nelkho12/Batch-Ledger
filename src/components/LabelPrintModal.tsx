import { Printer, X } from 'lucide-react';
import type { Allergen, GhsHazard, WeightDisplayUnit } from '../types';
import { formatWeight } from '../utils/calculations';

export interface PrintableLabelData {
  title: string;
  subtitle: string;
  code: string;
  batchNumber: string;
  sku?: string;
  coaNumber?: string;
  netWeightKg: number;
  targetWeightKg?: number;
  weightUnit?: WeightDisplayUnit;
  expiryDate?: string;
  storageRequirement?: string;
  allergens: Allergen[];
  ghsHazards?: GhsHazard[];
  ghsSafetyText?: string;
  operator: string;
  timestamp: string;
}

interface LabelPrintModalProps {
  label: PrintableLabelData | null;
  onClose: () => void;
}

export function GhsDiamondIcon({ hazard }: { hazard: GhsHazard }) {
  if (hazard === 'None') return null;
  const symbol =
    hazard === 'Flammable'
      ? 'FLM'
      : hazard === 'Corrosive'
      ? 'COR'
      : hazard === 'Health Hazard'
      ? 'HTH'
      : '!';
  return (
    <span
      title={`GHS: ${hazard}`}
      className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold text-red-700"
    >
      <svg width="24" height="24" viewBox="0 0 28 28" aria-hidden="true" className="shrink-0">
        <polygon
          points="14,2 26,14 14,26 2,14"
          fill="#ffffff"
          stroke="#dc2626"
          strokeWidth="2.4"
        />
        <text
          x="14"
          y="17.5"
          textAnchor="middle"
          fontSize={symbol === '!' ? '14' : '7.5'}
          fontWeight="700"
          fill="#0f172a"
          fontFamily="monospace"
        >
          {symbol}
        </text>
      </svg>
      <span>{hazard}</span>
    </span>
  );
}

function BarcodeGraphic({ value }: { value: string }) {
  const bars: { x: number; w: number }[] = [];
  let cursor = 4;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    const w1 = (code % 3) + 1.2;
    const gap1 = ((code >> 2) % 2) + 1.2;
    const w2 = ((code >> 4) % 2) + 1.5;
    const gap2 = ((code >> 5) % 2) + 1.4;
    bars.push({ x: cursor, w: w1 });
    cursor += w1 + gap1;
    bars.push({ x: cursor, w: w2 });
    cursor += w2 + gap2;
  }
  const totalWidth = Math.max(220, cursor + 4);

  return (
    <div className="bg-white p-2 border border-slate-300 inline-block">
      <svg
        width="100%"
        height="42"
        viewBox={`0 0 ${totalWidth} 42`}
        preserveAspectRatio="none"
        aria-label={`Barcode for ${value}`}
      >
        {bars.map((b, idx) => (
          <rect key={idx} x={b.x} y={2} width={b.w} height={38} fill="#0f172a" />
        ))}
      </svg>
      <div className="text-center font-mono text-[11px] font-semibold tracking-wider text-slate-900 mt-1">
        {value}
      </div>
    </div>
  );
}

export function LabelPrintModal({ label, onClose }: LabelPrintModalProps) {
  if (!label) return null;

  const weightUnit: WeightDisplayUnit = label.weightUnit ?? 'kg';
  const activeHazards = (label.ghsHazards ?? []).filter((h) => h !== 'None');

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-300 rounded-lg shadow-xl max-w-lg w-full overflow-hidden">
        <div className="no-print px-5 py-3.5 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between text-white">
          <div>
            <h2 className="text-sm font-display font-semibold text-white">
              Container &amp; Lot Label Preview
            </h2>
            <p className="text-xs text-blue-100">Thermal 4×6 in GMP compliance label</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Label</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="touch-key p-2 text-blue-100 hover:text-white"
              aria-label="Close label preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 bg-slate-100">
          <div className="print-only-full bg-white border-2 border-slate-900 p-5 space-y-4 text-slate-900">
            <div className="flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-3">
              <div>
                <div className="font-mono text-[11px] uppercase tracking-wider text-slate-600">
                  BatchLedger GMP Label · {label.sku || label.batchNumber}
                </div>
                <h3 className="text-lg font-bold leading-tight mt-0.5">{label.title}</h3>
                <div className="text-xs text-slate-700 mt-0.5">{label.subtitle}</div>
              </div>
              <div className="text-right font-mono shrink-0">
                <div className="text-[11px] text-slate-500">NET WEIGHT</div>
                <div className="text-xl font-bold tabular-nums">
                  {formatWeight(label.netWeightKg, weightUnit, 3)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs font-mono">
              <div>
                <span className="text-slate-500 block text-[10px]">LOT / BATCH CODE</span>
                <span className="font-bold">{label.code}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">BATCH RUN ID</span>
                <span className="font-semibold">{label.batchNumber}</span>
              </div>
              {label.coaNumber && (
                <div>
                  <span className="text-slate-500 block text-[10px]">SUPPLIER COA</span>
                  <span>{label.coaNumber}</span>
                </div>
              )}
              {label.expiryDate && (
                <div>
                  <span className="text-slate-500 block text-[10px]">EXPIRY / BEST BY</span>
                  <span>{label.expiryDate}</span>
                </div>
              )}
              {label.targetWeightKg !== undefined && (
                <div>
                  <span className="text-slate-500 block text-[10px]">TARGET MASS</span>
                  <span>{formatWeight(label.targetWeightKg, weightUnit, 3)}</span>
                </div>
              )}
              <div>
                <span className="text-slate-500 block text-[10px]">OPERATOR / VERIFIED</span>
                <span>{label.operator}</span>
              </div>
            </div>

            {(label.allergens.length > 0 || activeHazards.length > 0) && (
              <div className="border-t border-slate-300 pt-3 space-y-2 text-xs">
                {label.allergens.length > 0 && (
                  <div className="font-semibold text-amber-900 bg-amber-50 border border-amber-300 px-2.5 py-1.5">
                    CONTAINS ALLERGENS: {label.allergens.join(', ').toUpperCase()}
                  </div>
                )}
                {activeHazards.length > 0 && (
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    {activeHazards.map((hz) => (
                      <GhsDiamondIcon key={hz} hazard={hz} />
                    ))}
                    {label.ghsSafetyText && (
                      <span className="text-[11px] text-slate-700">{label.ghsSafetyText}</span>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="pt-2 border-t border-slate-300 flex items-end justify-between gap-4">
              <BarcodeGraphic value={label.code} />
              <div className="text-[10px] font-mono text-slate-500 text-right">
                <div>{label.storageRequirement ?? 'Store per SOP'}</div>
                <div className="mt-0.5">{label.timestamp.slice(0, 19).replace('T', ' ')}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
