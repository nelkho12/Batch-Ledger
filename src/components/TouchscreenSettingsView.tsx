import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  LayoutGrid,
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
          {/* Card 4: What to Display in Touchscreen */}
          <section className="border border-slate-300 bg-white divide-y divide-slate-200">
            <div className="px-4 py-3 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <LayoutGrid className="w-4 h-4 text-[#0047B3]" />
                <h3 className="text-xs font-display font-bold text-slate-900">
                  4. What to Display in Touchscreen Indicator
                </h3>
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                Applies to Unified Scale Indicator &amp; Batch Terminal
              </span>
            </div>

            <div className="p-4 space-y-4">
              {/* Quick Display Profiles */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-800">
                  Quick Display Profiles
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        showSessionBar: true,
                        showBatchSelector: true,
                        showStageAndPick: true,
                        showBarcodeScanner: true,
                        showScaleSelector: true,
                        showSopStrip: true,
                        showRadialGauge: true,
                        showJobOrderProgress: true,
                        showLoadCellControls: true,
                        showManualKeypad: true,
                        showOperatorNotes: true,
                        showComponentQueue: true,
                        showPcSwitchButton: true
                      }))
                    }
                    className="touch-key p-2.5 rounded border border-slate-300 bg-slate-50 hover:border-[#0047B3] hover:bg-blue-50 text-left transition-colors"
                  >
                    <div className="text-xs font-semibold text-slate-900">
                      Full Batching Station
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      All weighing, staging, SOP, queue &amp; PC App switch modules ON.
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        showSessionBar: false,
                        showBatchSelector: false,
                        showStageAndPick: false,
                        showBarcodeScanner: false,
                        showScaleSelector: true,
                        showSopStrip: false,
                        showRadialGauge: true,
                        showJobOrderProgress: false,
                        showLoadCellControls: false,
                        showManualKeypad: false,
                        showOperatorNotes: false,
                        showComponentQueue: false,
                        showPcSwitchButton: false
                      }))
                    }
                    className="touch-key p-2.5 rounded border border-slate-300 bg-slate-50 hover:border-[#0047B3] hover:bg-blue-50 text-left transition-colors"
                  >
                    <div className="text-xs font-semibold text-slate-900">
                      Pure Scale Indicator
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Dedicated readout, scale switcher &amp; Zero/Tare/Hold keys only.
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        showSessionBar: true,
                        showBatchSelector: true,
                        showStageAndPick: true,
                        showBarcodeScanner: true,
                        showScaleSelector: true,
                        showSopStrip: true,
                        showRadialGauge: true,
                        showJobOrderProgress: true,
                        showLoadCellControls: true,
                        showManualKeypad: false,
                        showOperatorNotes: false,
                        showComponentQueue: true,
                        showPcSwitchButton: false
                      }))
                    }
                    className="touch-key p-2.5 rounded border border-slate-300 bg-slate-50 hover:border-[#0047B3] hover:bg-blue-50 text-left transition-colors"
                  >
                    <div className="text-xs font-semibold text-slate-900">
                      Shop-Floor (No Keypad)
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Hides manual keypad, comment box &amp; PC switch for strict weighing.
                    </div>
                  </button>
                </div>
              </div>

              {/* Per-Module Visibility Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {(
                  [
                    {
                      key: 'showSessionBar',
                      label: 'Session & User Bar',
                      desc: 'Language, unit badge & current operator bar under header.'
                    },
                    {
                      key: 'showBatchSelector',
                      label: 'Batch / Free-Weigh Strip',
                      desc: 'Switch between Free-Weigh scale mode and active batches.'
                    },
                    {
                      key: 'showStageAndPick',
                      label: '1. Stage & Pick / Header',
                      desc: 'Recipe instructions banner and 2-step picking/weighing tabs.'
                    },
                    {
                      key: 'showBarcodeScanner',
                      label: 'Lot & Badge Scanner',
                      desc: 'Barcode scan bar for lots, batches & operator badges.'
                    },
                    {
                      key: 'showScaleSelector',
                      label: 'Scale Selector Strip',
                      desc: '1-tap buttons to switch Micro / Bench / Floor scales.'
                    },
                    {
                      key: 'showSopStrip',
                      label: 'SOP Instruction Strip',
                      desc: 'Current ingredient SOP parameters & pre-weighed bag tag.'
                    },
                    {
                      key: 'showJobOrderProgress',
                      label: 'Job Order Progress Bar',
                      desc: 'Cumulative job target, remaining & batch progress bar.'
                    },
                    {
                      key: 'showLoadCellControls',
                      label: 'Load Cell Slider & Steps',
                      desc: 'Simulated dosing slider and +/- step weight buttons.'
                    },
                    {
                      key: 'showManualKeypad',
                      label: 'Manual Touch Numpad',
                      desc: 'On-screen numeric keypad & password unlock control.'
                    },
                    {
                      key: 'showOperatorNotes',
                      label: 'Operator Comment Box',
                      desc: 'Optional BMR & recall comment input before confirming.'
                    },
                    {
                      key: 'showComponentQueue',
                      label: 'Component Weigh Queue',
                      desc: 'Bottom color-coded ingredient cards for batch steps.'
                    },
                    {
                      key: 'showPcSwitchButton',
                      label: '"PC App" Header Button',
                      desc: 'Allow switching back to PC App from touchscreen top bar.'
                    }
                  ] as const
                ).map((item) => {
                  const enabled = Boolean(draft[item.key]);
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                      }
                      className={`touch-key p-3 rounded border text-left transition-colors ${
                        enabled
                          ? 'bg-blue-50 border-[#0047B3] text-slate-900'
                          : 'bg-slate-50 border-slate-300 text-slate-600'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                        <span className="truncate">{item.label}</span>
                        <span
                          className={`font-mono text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${
                            enabled
                              ? 'bg-[#0047B3] border-[#003380] text-white'
                              : 'bg-white border-slate-300 text-slate-500'
                          }`}
                        >
                          {enabled ? 'ON' : 'OFF'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1 leading-snug">
                        {item.desc}
                      </div>
                    </button>
                  );
                })}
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
                  maxHeight: '500px'
                }}
              >
                {/* Simulated Top Bar */}
                <div
                  className={`${
                    draft.compactHeader ? 'px-2.5 py-1.5' : 'px-3 py-2.5'
                  } bg-[#0047B3] border-b-2 border-[#003380] text-white flex items-center justify-between text-[11px]`}
                >
                  <span className="font-display font-bold">BatchLedger</span>
                  <span className="font-mono text-blue-100 truncate px-2">
                    Touchscreen Scale Indicator
                  </span>
                  {draft.showPcSwitchButton ? (
                    <span className="px-1.5 py-0.5 bg-white text-[#0047B3] font-semibold rounded text-[10px] shrink-0">
                      PC App
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 bg-[#059669] text-white font-semibold rounded text-[10px] shrink-0">
                      Lock / User
                    </span>
                  )}
                </div>

                {/* Simulated Operator Body scaled visually */}
                <div
                  className={`flex-1 p-2.5 overflow-y-auto flex flex-col gap-1.5 ${
                    draft.highContrast ? 'bg-slate-200' : 'bg-[#F4F6FA]'
                  }`}
                  style={{ zoom: Math.min(1.08, Math.max(0.76, draft.uiScalePct / 100)) }}
                >
                  {draft.showSessionBar && (
                    <div className="bg-white border border-slate-300 px-2 py-1 flex items-center justify-between text-[9px] font-mono text-slate-600">
                      <span className="font-semibold text-slate-800">Session &amp; Operator</span>
                      <span>{weightUnit} · Badge · Lock</span>
                    </div>
                  )}

                  {draft.showBatchSelector && (
                    <div className="bg-white border border-slate-300 px-2 py-1 flex items-center gap-1 text-[9px] font-mono">
                      <span className="px-1.5 py-0.5 bg-[#0047B3] text-white rounded font-semibold">
                        Free-Weigh
                      </span>
                      <span className="px-1.5 py-0.5 bg-slate-100 border border-slate-300 text-slate-700 rounded">
                        Batch Queue
                      </span>
                    </div>
                  )}

                  {draft.showStageAndPick && (
                    <div className="bg-slate-100 border border-slate-300 px-2 py-1 flex items-center justify-between text-[9px] font-mono text-slate-700">
                      <span>1. Stage &amp; Pick</span>
                      <span className="font-bold text-[#0047B3]">2. Scale Weighing</span>
                    </div>
                  )}

                  {draft.showBarcodeScanner && (
                    <div className="bg-white border border-slate-300 px-2 py-1 flex items-center justify-between text-[9px] font-mono text-slate-500">
                      <span>Lot &amp; Badge Scanner</span>
                      <span className="px-1.5 bg-[#0047B3] text-white rounded">Scan</span>
                    </div>
                  )}

                  {/* Mock Indicator Card */}
                  <div
                    className={`bg-white ${
                      draft.highContrast ? 'border-2 border-slate-900' : 'border border-slate-300'
                    } p-2 flex-1 flex flex-col justify-between gap-1.5`}
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-600">
                      <span className="font-semibold text-slate-900 flex items-center gap-1 truncate">
                        <Scale className="w-3 h-3 text-[#0047B3] shrink-0" />
                        <span className="truncate">{activeScale?.name ?? 'Station Bench Scale'}</span>
                      </span>
                      <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 border border-emerald-300 rounded font-bold shrink-0">
                        IN TOLERANCE
                      </span>
                    </div>

                    {(draft.showScaleSelector || draft.showSopStrip) && (
                      <div className="flex flex-wrap gap-1 text-[8px] font-mono">
                        {draft.showScaleSelector && (
                          <span className="px-1.5 py-0.5 bg-slate-100 border border-slate-300 text-slate-700 rounded">
                            Scale Selector
                          </span>
                        )}
                        {draft.showSopStrip && (
                          <span className="px-1.5 py-0.5 bg-blue-50 border border-blue-200 text-[#0047B3] rounded">
                            SOP Strip
                          </span>
                        )}
                      </div>
                    )}

                    <div
                      className={`grid gap-1.5 items-stretch flex-1 ${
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
                        <div className="h-2 bg-slate-200 border border-slate-300 relative overflow-hidden">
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
                        <div className="col-span-5 bg-slate-800 border border-slate-700 flex flex-col items-center justify-center p-1.5 text-center">
                          <div className="w-10 h-10 rounded-full border-4 border-emerald-500 flex items-center justify-center font-mono text-[9px] font-bold text-white">
                            100%
                          </div>
                          <div className="text-[8px] font-mono text-slate-300 mt-0.5">
                            Radial Gauge
                          </div>
                        </div>
                      )}
                    </div>

                    {draft.showJobOrderProgress && (
                      <div className="h-2 bg-slate-200 border border-slate-300 relative overflow-hidden">
                        <div className="h-full w-3/5 bg-[#0047B3]" />
                      </div>
                    )}

                    {/* Mock Essential Scale Keys */}
                    <div className="grid grid-cols-4 gap-1 font-semibold">
                      {['Zero', 'Tare', 'Clear Tare', 'Hold'].map((label) => (
                        <div
                          key={label}
                          className={`text-center rounded border bg-slate-50 border-slate-300 text-slate-800 truncate px-1 ${densityButtonClass}`}
                        >
                          {label}
                        </div>
                      ))}
                    </div>

                    {(draft.showLoadCellControls || draft.showManualKeypad || draft.showOperatorNotes) && (
                      <div className="grid grid-cols-3 gap-1 text-[8px] font-mono text-center">
                        {draft.showLoadCellControls && (
                          <div className="px-1 py-0.5 bg-slate-100 border border-slate-300 text-slate-700 rounded truncate">
                            Dosing Steps
                          </div>
                        )}
                        {draft.showManualKeypad && (
                          <div className="px-1 py-0.5 bg-slate-100 border border-slate-300 text-slate-700 rounded truncate">
                            Touch Numpad
                          </div>
                        )}
                        {draft.showOperatorNotes && (
                          <div className="px-1 py-0.5 bg-slate-100 border border-slate-300 text-slate-700 rounded truncate">
                            Notes Input
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {draft.showComponentQueue && (
                    <div className="bg-white border border-slate-300 px-2 py-1 text-[9px] font-mono text-slate-600 flex items-center justify-between">
                      <span>Component Weigh Queue</span>
                      <span>Cards ON</span>
                    </div>
                  )}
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
                <span className="text-slate-600">Visible Touchscreen Modules:</span>
                <span className="font-mono font-semibold text-slate-900">
                  {[
                    draft.showSessionBar,
                    draft.showBatchSelector,
                    draft.showStageAndPick,
                    draft.showBarcodeScanner,
                    draft.showScaleSelector,
                    draft.showSopStrip,
                    draft.showRadialGauge,
                    draft.showJobOrderProgress,
                    draft.showLoadCellControls,
                    draft.showManualKeypad,
                    draft.showOperatorNotes,
                    draft.showComponentQueue,
                    draft.showPcSwitchButton
                  ].filter(Boolean).length}{' '}
                  / 13 enabled
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Top Bar PC Switch Button:</span>
                <span className="font-mono font-semibold text-slate-900">
                  {draft.showPcSwitchButton ? 'Shown' : 'Hidden (Operator Lock Only)'}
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
