import type {
  TouchscreenDensity,
  TouchscreenFitMode,
  TouchscreenReadoutSize,
  TouchscreenResolutionPreset,
  TouchscreenUiSettings
} from '../types';

export interface ResolutionPresetOption {
  id: TouchscreenResolutionPreset;
  label: string;
  dimensionsLabel: string;
  description: string;
  width: number | null;
  height: number | null;
}

export const TOUCHSCREEN_RESOLUTION_PRESETS: ResolutionPresetOption[] = [
  {
    id: 'auto',
    label: 'Auto / Responsive',
    dimensionsLabel: 'Fluid Screen',
    description: 'Adapts automatically to fill any connected monitor or tablet screen.',
    width: null,
    height: null
  },
  {
    id: '800x600',
    label: '800 × 600 (SVGA)',
    dimensionsLabel: '800 × 600 · 4:3',
    description: 'Legacy 8"–10" compact industrial scale panel monitors.',
    width: 800,
    height: 600
  },
  {
    id: '1024x768',
    label: '1024 × 768 (XGA)',
    dimensionsLabel: '1024 × 768 · 4:3',
    description: 'Standard 12"–15" shop-floor industrial panel PCs.',
    width: 1024,
    height: 768
  },
  {
    id: '1280x800',
    label: '1280 × 800 (WXGA)',
    dimensionsLabel: '1280 × 800 · 16:10',
    description: '10.1"–12.1" widescreen HMI touch terminals and industrial tablets.',
    width: 1280,
    height: 800
  },
  {
    id: '1366x768',
    label: '1366 × 768 (HD)',
    dimensionsLabel: '1366 × 768 · 16:9',
    description: '15.6" POS and bench-side touchscreen monitors.',
    width: 1366,
    height: 768
  },
  {
    id: '1920x1080',
    label: '1920 × 1080 (Full HD)',
    dimensionsLabel: '1920 × 1080 · 16:9',
    description: '21.5"–24" stainless steel cleanroom touch monitors.',
    width: 1920,
    height: 1080
  },
  {
    id: '1080x1920',
    label: '1080 × 1920 (Portrait)',
    dimensionsLabel: '1080 × 1920 · 9:16',
    description: 'Vertical kiosk or upright pedestal weighing terminal.',
    width: 1080,
    height: 1920
  },
  {
    id: 'custom',
    label: 'Custom Resolution',
    dimensionsLabel: 'User Defined',
    description: 'Specify exact horizontal and vertical pixel dimensions.',
    width: null,
    height: null
  }
];

export const DEFAULT_TOUCHSCREEN_SETTINGS: TouchscreenUiSettings = {
  resolutionPreset: 'auto',
  customWidthPx: 1280,
  customHeightPx: 800,
  fitMode: 'responsive',
  uiScalePct: 100,
  density: 'standard',
  readoutSize: 'standard',
  showRadialGauge: true,
  compactHeader: false,
  highContrast: false
};

const VALID_PRESETS = new Set<TouchscreenResolutionPreset>([
  'auto',
  '800x600',
  '1024x768',
  '1280x800',
  '1366x768',
  '1920x1080',
  '1080x1920',
  'custom'
]);

const VALID_FIT_MODES = new Set<TouchscreenFitMode>(['responsive', 'fit', 'scroll']);
const VALID_DENSITIES = new Set<TouchscreenDensity>(['compact', 'standard', 'glove']);
const VALID_READOUT_SIZES = new Set<TouchscreenReadoutSize>(['compact', 'standard', 'large']);

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function normalizeTouchscreenSettings(raw: unknown): TouchscreenUiSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_TOUCHSCREEN_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  const resolutionPreset = VALID_PRESETS.has(obj.resolutionPreset as TouchscreenResolutionPreset)
    ? (obj.resolutionPreset as TouchscreenResolutionPreset)
    : DEFAULT_TOUCHSCREEN_SETTINGS.resolutionPreset;
  const fitMode = VALID_FIT_MODES.has(obj.fitMode as TouchscreenFitMode)
    ? (obj.fitMode as TouchscreenFitMode)
    : DEFAULT_TOUCHSCREEN_SETTINGS.fitMode;
  const density = VALID_DENSITIES.has(obj.density as TouchscreenDensity)
    ? (obj.density as TouchscreenDensity)
    : DEFAULT_TOUCHSCREEN_SETTINGS.density;
  const readoutSize = VALID_READOUT_SIZES.has(obj.readoutSize as TouchscreenReadoutSize)
    ? (obj.readoutSize as TouchscreenReadoutSize)
    : DEFAULT_TOUCHSCREEN_SETTINGS.readoutSize;

  return {
    resolutionPreset,
    customWidthPx: clampInt(obj.customWidthPx, 480, 3840, DEFAULT_TOUCHSCREEN_SETTINGS.customWidthPx),
    customHeightPx: clampInt(
      obj.customHeightPx,
      480,
      3840,
      DEFAULT_TOUCHSCREEN_SETTINGS.customHeightPx
    ),
    fitMode,
    uiScalePct: clampInt(obj.uiScalePct, 75, 125, DEFAULT_TOUCHSCREEN_SETTINGS.uiScalePct),
    density,
    readoutSize,
    showRadialGauge:
      typeof obj.showRadialGauge === 'boolean'
        ? obj.showRadialGauge
        : DEFAULT_TOUCHSCREEN_SETTINGS.showRadialGauge,
    compactHeader:
      typeof obj.compactHeader === 'boolean'
        ? obj.compactHeader
        : DEFAULT_TOUCHSCREEN_SETTINGS.compactHeader,
    highContrast:
      typeof obj.highContrast === 'boolean'
        ? obj.highContrast
        : DEFAULT_TOUCHSCREEN_SETTINGS.highContrast
  };
}

export function resolveTouchscreenDimensions(
  settings: TouchscreenUiSettings
): { width: number; height: number } | null {
  if (settings.resolutionPreset === 'auto') {
    return null;
  }
  if (settings.resolutionPreset === 'custom') {
    return {
      width: settings.customWidthPx,
      height: settings.customHeightPx
    };
  }
  const found = TOUCHSCREEN_RESOLUTION_PRESETS.find((p) => p.id === settings.resolutionPreset);
  if (found && found.width && found.height) {
    return { width: found.width, height: found.height };
  }
  return null;
}

const LOCAL_STORAGE_KEY = 'batchledger_touchscreen_settings_v1';

export function loadLocalTouchscreenSettings(): TouchscreenUiSettings | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    return normalizeTouchscreenSettings(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveLocalTouchscreenSettings(settings: TouchscreenUiSettings): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(normalizeTouchscreenSettings(settings)));
  } catch {
    // Ignore storage failures
  }
}
