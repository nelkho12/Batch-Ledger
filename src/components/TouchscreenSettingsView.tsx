import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Maximize2,
  Monitor,
  RotateCcw,
  Save,
  Scale,
  Sliders,
  Tablet
} from 'lucide-react';
import type {
  ManufacturingDatabase,
  TouchscreenDensity,
  TouchscreenFitMode,
  TouchscreenReadoutSize,
  TouchscreenUiSettings,
  WeightDisplayUnit,
  WorkstationUser
} from '../types';
import { formatWeightNumber } from '../utils/calculations';
import { hasPermission } from '../utils/permissions';
import {
  DEFAULT_TOUCHSCREEN_SETTINGS,
  normalizeTouchscreenSettings,
  resolveTouchscreenDimensions,
  TOUCHSCREEN_RESOLUTION_PRESETS
} from '../utils/touchscreenSettings';

interface TouchscreenSettingsViewProps {
  db: ManufacturingDatabase;
  activeUser: WorkstationUser;
  currentSettings: TouchscreenUiSettings;
  onSaveSettings: (next: TouchscreenUiSettings, saveLocalOnly?: boolean) => Promise<void>;
  onLaunchTouchscreen: () => void;
}

export function TouchscreenSettingsView({
  db,
  activeUser,
  currentSettings,
  onSaveSettings,
  onLaunchTouchscreen
}: TouchscreenSettingsViewProps) {
  const [draft, setDraft] = useState<TouchscreenUiSettings>(() =>
    normalizeTouchscreenSettings(currentSettings)
  );
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [viewportInfo, setViewportInfo] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800
  }));

  useEffect(() => {
    setDraft(normalizeTouchscreenSettings(currentSettings));
  }, [currentSettings]);

  useEffect(() => {
    const handleResize = () => {
      setViewportInfo({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const weightUnit: WeightDisplayUnit = db.systemSettings?.weightUnit ?? 'kg';
  const canPersistPlantSettings =
    activeUser.role === 'Administrator' ||
    activeUser.role === 'Supervisor' ||
    hasPermission(activeUser, 'action:scaleConfig') ||
    hasPermission(activeUser, 'action:userAdmin');

  const activeScale = db.scales[0];
  const resolvedDims = useMemo(() => resolveTouchscreenDimensions(draft), [draft]);
  const previewAspectRatio = useMemo(() => {
    if (!resolvedDims) return 16 / 10;
    return Math.min(2.2, Math.max(0.48, resolvedDims.width / resolvedDims.height));
  }, [resolvedDims]);

  const isDirty = useMemo(
    () =>
      JSON.stringify(normalizeTouchscreenSettings(draft)) !==
      JSON.stringify(normalizeTouchscreenSettings(currentSettings)),
    [draft, currentSettings]
  );

  const handleSave = async (launchAfter = false) => {
    setFeedback(null);
    setSaving(true);
    try {
      const normalized = normalizeTouchscreenSettings(draft);
      await onSaveSettings(normalized, !canPersistPlantSettings);
      setFeedback({
        type: 'ok',
        text: canPersistPlantSettings
          ? 'Touchscreen display & UI settings saved and synced to all shop-floor indicators.'
          : 'Touchscreen display & UI settings applied to this workstation.'
      });
      if (launchAfter) {
        onLaunchTouchscreen();
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save touchscreen display settings.'
      });
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = () => {
    setDraft({ ...DEFAULT_TOUCHSCREEN_SETTINGS });
    setFeedback(null);
  };

  const readoutTextClass =
    draft.readoutSize === 'compact'
      ? 'text-xl sm:text-2xl'
      : draft.readoutSize === 'large'
      ? 'text-3xl sm:text-4xl'
      : 'text-2xl sm:text-3xl';

  const densityButtonClass =
    draft.density === 'compact'
      ? 'py-1 text-[10px]'
      : draft.density === 'glove'
      ? 'py-2.5 text-xs'
      : 'py-1.5 text-[11px]';

  return (
    <div className="space-y-5">
      {/* Top Action & Status Bar */}
      <section className="border border-slate-300 bg-white p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-display font-bold text-slate-900">
              Touchscreen Indicator Resolution &amp; UI Fit Settings
            </h2>
            <span className="px-2 py-0.5 text-[11px] font-mono font-semibold bg-blue-50 text-[#0047B3] border border-[#0047B3]/30 rounded">
              {resolvedDims ? `${resolvedDims.width} × ${resolvedDims.height} px` : 'Auto Responsive'}
            </span>
            <span className="px-2 py-0.5 text-[11px] font-mono font-semibold bg-slate-100 text-slate-700 border border-slate-300 rounded">
              Zoom {draft.uiScalePct}%
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            Configure the shop-floor Touchscreen Scale Indicator resolution, screen fit behavior, touch key sizing, and layout density to match different touchscreen monitors.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={handleResetDefaults}
            className="touch-key inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-white hover:bg-slate-100 border border-slate-300 rounded text-slate-700 disabled:opacity-40"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Defaults</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave(false)}
            className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003380] rounded disabled:opacity-40"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : isDirty ? 'Save Settings' : 'Saved'}</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave(true)}
            className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded disabled:opacity-40"
          >
            <Tablet className="w-3.5 h-3.5" />
            <span>Apply &amp; Open Touchscreen</span>
          </button>
        </div>
      </section>

      {feedback && (
        <div
          className={`px-4 py-3 border text-xs font-medium flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
              : 'border-red-300 bg-red-50 text-red-800'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Resolution, Fit Mode, Scale & UI Options */}
        <div className="xl:col-span-7 space-y-5">
          {/* Card 1: Monitor Resolution Presets */}
          <section className="border border-slate-300 bg-white divide-y divide-slate-200">
            <div className="px-4 py-3 bg-slate-50 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Monitor className="w-4 h-4 text-[#0047B3]" />
                <h3 className="text-xs font-display font-bold text-slate-900">
                  1. Touchscreen Monitor Resolution
                </h3>
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                This PC Window: {viewportInfo.width} × {viewportInfo.height} px
              </span>
            </div>

            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {TOUCHSCREEN_RESOLUTION_PRESETS.map((preset) => {
                  const selected = draft.resolutionPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          resolutionPreset: preset.id,
                          fitMode:
                            preset.id === 'auto'
                              ? 'responsive'
                              : prev.resolutionPreset === 'auto'
                              ? 'fit'
                              : prev.fitMode
                        }))
                      }
                      className={`touch-key p-3 rounded border text-left transition-colors ${
                        selected
                          ? 'bg-blue-50 border-2 border-[#0047B3] text-slate-900 shadow-xs'
                          : 'bg-white border-slate-300 text-slate-700 hover:border-slate-400 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900">{preset.label}</span>
                        <span
                          className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                            selected
                              ? 'bg-[#0047B3] text-white border-[#003380]'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          {preset.dimensionsLabel}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              {draft.resolutionPreset === 'custom' && (
                <div className="p-3.5 border border-[#0047B3]/30 bg-blue-50/50 rounded grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Screen Width (px)
                    </label>
                    <input
                      type="number"
                      min={480}
                      max={3840}
                      step={10}
                      value={draft.customWidthPx}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          customWidthPx: Number(e.target.value) || 1280
                        }))
                      }
                      className="touch-key w-full px-3 py-2 font-mono text-xs bg-white border border-slate-300 rounded text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Screen Height (px)
                    </label>
                    <input
                      type="number"
                      min={480}
                      max={3840}
                      step={10}
                      value={draft.customHeightPx}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          customHeightPx: Number(e.target.value) || 800
                        }))
                      }
                      className="touch-key w-full px-3 py-2 font-mono text-xs bg-white border border-slate-300 rounded text-slate-900"
                    />
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Card 2: Screen Fit Mode & UI Scale / Zoom */}
          <section className="border border-slate-300 bg-white divide-y divide-slate-200">
            <div className="px-4 py-3 bg-slate-50 flex items-center gap-2">
              <Maximize2 className="w-4 h-4 text-[#0047B3]" />
              <h3 className="text-xs font-display font-bold text-slate-900">
                2. Screen Fit Mode &amp; UI Zoom
              </h3>
            </div>

            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {(
                  [
                    {
                      id: 'responsive',
                      title: 'Responsive Fill',
                      desc: 'Fluid layout fills the full physical screen width automatically.'
                    },
                    {
                      id: 'fit',
                      title: 'Scale to Fit Frame',
                      desc: 'Fits the chosen resolution proportionally inside any monitor.'
                    },
                    {
                      id: 'scroll',
                      title: 'Fixed Resolution',
                      desc: 'Locks exact target width & height (scrolls if screen is smaller).'
                    }
                  ] as { id: TouchscreenFitMode; title: string; desc: string }[]
                ).map((mode) => {
                  const active = draft.fitMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, fitMode: mode.id }))}
                      className={`touch-key p-3 rounded border text-left transition-colors ${
                        active
                          ? 'bg-[#0047B3] border-[#003380] text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-xs font-semibold">{mode.title}</div>
                      <div
                        className={`text-[11px] mt-1 leading-snug ${
                          active ? 'text-blue-100' : 'text-slate-500'
                        }`}
                      >
                        {mode.desc}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="p-3.5 border border-slate-200 bg-slate-50 rounded space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Touchscreen UI Zoom / Scaling
                  </span>
                  <span className="font-mono text-xs font-bold text-[#0047B3]">
                    {draft.uiScalePct}%
                  </span>
                </div>

                <input
                  type="range"
                  min={75}
                  max={125}
                  step={5}
                  value={draft.uiScalePct}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, uiScalePct: Number(e.target.value) }))
                  }
                  className="w-full h-3 accent-[#0047B3] cursor-pointer"
                />

                <div className="flex flex-wrap items-center gap-2">
                  {[75, 85, 90, 100, 110, 120].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, uiScalePct: pct }))}
                      className={`touch-key px-3 py-1 text-xs font-mono font-semibold rounded border ${
                        draft.uiScalePct === pct
                          ? 'bg-[#0047B3] border-[#003380] text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Card 3: Operator Touch Ergonomics & Layout Options */}
          <section className="border border-slate-300 bg-white divide-y divide-slate-200">
            <div className="px-4 py-3 bg-slate-50 flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#0047B3]" />
              <h3 className="text-xs font-display font-bold text-slate-900">
                3. Operator UI Layout &amp; Touch Ergonomics
              </h3>
            </div>

            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    Touch Key Size / Density
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'compact', label: 'Compact', sub: '36px' },
                        { id: 'standard', label: 'Standard', sub: '44px' },
                        { id: 'glove', label: 'Glove', sub: '54px' }
                      ] as { id: TouchscreenDensity; label: string; sub: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, density: opt.id }))}
                        className={`touch-key px-2 py-2 rounded border text-center ${
                          draft.density === opt.id
                            ? 'bg-[#0047B3] border-[#003380] text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.label}</div>
                        <div
                          className={`text-[10px] font-mono ${
                            draft.density === opt.id ? 'text-blue-100' : 'text-slate-500'
                          }`}
                        >
                          {opt.sub}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    Weight Readout Display Size
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'compact', label: 'Compact', sub: 'Small UI' },
                        { id: 'standard', label: 'Standard', sub: 'Balanced' },
                        { id: 'large', label: 'Oversized', sub: 'Far View' }
                      ] as { id: TouchscreenReadoutSize; label: string; sub: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, readoutSize: opt.id }))}
                        className={`touch-key px-2 py-2 rounded border text-center ${
                          draft.readoutSize === opt.id
                            ? 'bg-[#0047B3] border-[#003380] text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.label}</div>
                        <div
                          className={`text-[10px] font-mono ${
                            draft.readoutSize === opt.id ? 'text-blue-100' : 'text-slate-500'
                          }`}
                        >
                          {opt.sub}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, showRadialGauge: !prev.showRadialGauge }))
                  }
                  className={`touch-key p-3 rounded border text-left transition-colors ${
                    draft.showRadialGauge
                      ? 'bg-blue-50 border-[#0047B3] text-slate-900'
                      : 'bg-slate-50 border-slate-300 text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    <span>Radial Target Dial</span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-300">
                      {draft.showRadialGauge ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    Turn OFF on 800×600 / 1024×768 screens to expand digital readout.
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, compactHeader: !prev.compactHeader }))
                  }
                  className={`touch-key p-3 rounded border text-left transition-colors ${
                    draft.compactHeader
                      ? 'bg-blue-50 border-[#0047B3] text-slate-900'
                      : 'bg-slate-50 border-slate-300 text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    <span>Compact Header Bar</span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-300">
                      {draft.compactHeader ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    Saves vertical screen height on short widescreen 768px displays.
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, highContrast: !prev.highContrast }))
                  }
                  className={`touch-key p-3 rounded border text-left transition-colors ${
                    draft.highContrast
                      ? 'bg-blue-50 border-[#0047B3] text-slate-900'
                      : 'bg-slate-50 border-slate-300 text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    <span>High-Contrast Mode</span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-300">
                      {draft.highContrast ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    Stronger borders and dark indicator bezel for high-glare plant lighting.
                  </div>
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Right: Live Screen Fit & Scale Indicator Preview */}
        <div className="xl:col-span-5 space-y-4">
          <section className="border border-slate-300 bg-white divide-y divide-slate-200">
            <div className="px-4 py-3 bg-slate-50 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-[#0047B3]" />
                <h3 className="text-xs font-display font-bold text-slate-900">
                  Live Touchscreen Monitor Preview
                </h3>
              </div>
              <span className="font-mono text-[11px] font-semibold text-[#0047B3]">
                {resolvedDims ? `${resolvedDims.width}×${resolvedDims.height}` : 'Fluid'} ·{' '}
                {draft.fitMode.toUpperCase()}
              </span>
            </div>

            <div className="p-4 bg-slate-800 flex flex-col items-center justify-center">
              {/* Simulated Touchscreen Bezel */}
              <div
                className="w-full bg-[#F4F6FA] border-4 border-slate-950 rounded shadow-lg overflow-hidden flex flex-col"
                style={{
                  aspectRatio: String(previewAspectRatio),
                  maxHeight: '460px'
                }}
              >
                {/* Simulated Top Bar */}
                <div
                  className={`${
                    draft.compactHeader ? 'px-2.5 py-1.5' : 'px-3 py-2.5'
                  } bg-[#0047B3] border-b-2 border-[#003380] text-white flex items-center justify-between text-[11px]`}
                >
                  <span className="font-display font-bold">BatchLedger</span>
                  <span className="font-mono text-blue-100">Touchscreen Scale Indicator</span>
                  <span className="px-1.5 py-0.5 bg-white text-[#0047B3] font-semibold rounded text-[10px]">
                    PC App
                  </span>
                </div>

                {/* Simulated Operator Body scaled visually */}
                <div
                  className={`flex-1 p-2.5 overflow-hidden flex flex-col justify-between gap-2 ${
                    draft.highContrast ? 'bg-slate-200' : 'bg-[#F4F6FA]'
                  }`}
                  style={{ zoom: Math.min(1.08, Math.max(0.76, draft.uiScalePct / 100)) }}
                >
                  {/* Mock Indicator Card */}
                  <div
                    className={`bg-white ${
                      draft.highContrast ? 'border-2 border-slate-900' : 'border border-slate-300'
                    } p-2.5 flex-1 flex flex-col justify-between gap-2`}
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-600">
                      <span className="font-semibold text-slate-900 flex items-center gap-1">
                        <Scale className="w-3 h-3 text-[#0047B3]" />
                        <span>{activeScale?.name ?? 'Station Bench Scale'}</span>
                      </span>
                      <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 border border-emerald-300 rounded font-bold">
                        IN TOLERANCE
                      </span>
                    </div>

                    <div
                      className={`grid gap-2 items-stretch flex-1 ${
                        draft.showRadialGauge ? 'grid-cols-12' : 'grid-cols-1'
                      }`}
                    >
                      <div
                        className={`${
                          draft.showRadialGauge ? 'col-span-7' : 'col-span-1'
                        } border border-slate-300 p-2 flex flex-col justify-between bg-white`}
                      >
                        <div className="text-[10px] text-slate-500 font-semibold">
                          Net Scale Readout
                        </div>
                        <div
                          className={`font-mono tabular-nums font-bold text-[#0047B3] leading-none ${readoutTextClass}`}
                        >
                          {formatWeightNumber(12.5, weightUnit, 3)}{' '}
                          <span className="text-xs text-slate-500">{weightUnit}</span>
                        </div>
                        <div className="h-2.5 bg-slate-200 border border-slate-300 relative overflow-hidden">
                          <div
                            className="absolute top-0 bottom-0 bg-emerald-200"
                            style={{ left: '30%', width: '40%' }}
                          />
                          <div
                            className="absolute top-0 bottom-0 w-1.5 bg-emerald-600"
                            style={{ left: '49%' }}
                          />
                        </div>
                      </div>

                      {draft.showRadialGauge && (
                        <div className="col-span-5 bg-slate-800 border border-slate-700 flex flex-col items-center justify-center p-2 text-center">
                          <div className="w-12 h-12 rounded-full border-4 border-emerald-500 flex items-center justify-center font-mono text-[10px] font-bold text-white">
                            100%
                          </div>
                          <div className="text-[9px] font-mono text-slate-300 mt-1">
                            Radial Gauge
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Mock Touch Keys */}
                    <div className="grid grid-cols-4 gap-1.5 font-semibold">
                      {['Zero', 'Tare', 'Hold', 'Confirm'].map((label, idx) => (
                        <div
                          key={label}
                          className={`text-center rounded border ${densityButtonClass} ${
                            idx === 3
                              ? 'bg-[#059669] border-emerald-700 text-white'
                              : 'bg-slate-50 border-slate-300 text-slate-800'
                          }`}
                        >
                          {label}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="p-4 bg-slate-50 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Target Screen Profile:</span>
                <span className="font-mono font-semibold text-slate-900">
                  {resolvedDims ? `${resolvedDims.width} × ${resolvedDims.height} px` : 'Auto Responsive'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Touch Target Height:</span>
                <span className="font-mono font-semibold text-slate-900">
                  {draft.density === 'compact'
                    ? '36px (Compact)'
                    : draft.density === 'glove'
                    ? '54px (Glove-Friendly)'
                    : '44px (Standard)'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Radial Gauge Panel:</span>
                <span className="font-mono font-semibold text-slate-900">
                  {draft.showRadialGauge ? 'Visible (Split View)' : 'Hidden (Wide Digital Readout)'}
                </span>
              </div>
              {db.systemSettings?.updatedBy && (
                <div className="pt-2 border-t border-slate-200 text-[11px] font-mono text-slate-500">
                  Last plant sync by {db.systemSettings.updatedBy}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
