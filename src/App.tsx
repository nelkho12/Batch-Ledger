import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BarChart3,
  Boxes,
  ClipboardList,
  Cloud,
  Cpu,
  FileCheck2,
  FlaskConical,
  Gauge,
  Globe,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Monitor,
  Play,
  Scale,
  Shield,
  Sliders,
  Tablet,
  UserCheck,
  X
} from 'lucide-react';
import {
  api,
  setAuthToken,
  setUnauthorizedHandler,
  type AuthStatusResponse
} from './api/client';
import { auth, signInWithGoogle, signOutGoogle } from './firebase';
import { BatchingView } from './components/BatchingView';
import { ComplianceView } from './components/ComplianceView';
import { InventoryView } from './components/InventoryView';
import { JobOrdersView } from './components/JobOrdersView';
import { OverviewView } from './components/OverviewView';
import { PlcBridgeView } from './components/PlcBridgeView';
import { ProductionReportView } from './components/ProductionReportView';
import { RecipesView } from './components/RecipesView';
import { ScalesView } from './components/ScalesView';
import { TerminalLoginScreen } from './components/TerminalLoginScreen';
import { TouchscreenSettingsView } from './components/TouchscreenSettingsView';
import { UserAccessModal } from './components/UserAccessModal';
import type {
  InterfaceMode,
  ManufacturingDatabase,
  TouchscreenUiSettings,
  WeightDisplayUnit,
  WorkstationUser
} from './types';
import { HUD_TEXT, SUPPORTED_LANGS, type TerminalLang } from './utils/i18n';
import {
  canAccessPcInterface,
  getDefaultInterfaceForUser,
  hasPermission,
  ROLE_LEVELS
} from './utils/permissions';
import {
  loadLocalTouchscreenSettings,
  normalizeTouchscreenSettings,
  resolveTouchscreenDimensions,
  saveLocalTouchscreenSettings
} from './utils/touchscreenSettings';

type WorkspaceTab =
  | 'overview'
  | 'batches'
  | 'jobOrders'
  | 'recipes'
  | 'inventory'
  | 'scales'
  | 'plcBridge'
  | 'compliance'
  | 'reports'
  | 'settings';

const PC_SIDEBAR_GROUPS: {
  label: string;
  items: { id: WorkspaceTab; icon: typeof LayoutDashboard; labelKey: WorkspaceTab }[];
}[] = [
  {
    label: 'Recipes & Process Controls',
    items: [
      { id: 'recipes', icon: FlaskConical, labelKey: 'recipes' },
      { id: 'jobOrders', icon: ClipboardList, labelKey: 'jobOrders' },
      { id: 'overview', icon: LayoutDashboard, labelKey: 'overview' }
    ]
  },
  {
    label: 'Materials & Weighing Hardware',
    items: [
      { id: 'inventory', icon: Boxes, labelKey: 'inventory' },
      { id: 'scales', icon: Gauge, labelKey: 'scales' },
      { id: 'plcBridge', icon: Cpu, labelKey: 'plcBridge' }
    ]
  },
  {
    label: 'Quality, Reports & Floor Runs',
    items: [
      { id: 'reports', icon: BarChart3, labelKey: 'reports' },
      { id: 'compliance', icon: FileCheck2, labelKey: 'compliance' },
      { id: 'batches', icon: Scale, labelKey: 'batches' }
    ]
  },
  {
    label: 'System & Display',
    items: [{ id: 'settings', icon: Sliders, labelKey: 'settings' }]
  }
];

const PC_HEADER_NAV: WorkspaceTab[] = [
  'recipes',
  'jobOrders',
  'reports',
  'inventory',
  'scales',
  'settings'
];

export default function App() {
  const [firebaseReady, setFirebaseReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [googleSigningIn, setGoogleSigningIn] = useState(false);
  const [googleAuthError, setGoogleAuthError] = useState<string | null>(null);

  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [activeUser, setActiveUser] = useState<WorkstationUser | null>(null);
  const [pendingSwitchBadge, setPendingSwitchBadge] = useState<string | null>(null);
  const [showUserAdminModal, setShowUserAdminModal] = useState(false);

  const [interfaceMode, setInterfaceMode] = useState<InterfaceMode>('touchscreen');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('batches');
  const [lang, setLang] = useState<TerminalLang>(() => {
    try {
      const saved = localStorage.getItem('batchledger_lang') as TerminalLang | null;
      return saved && ['en', 'de', 'fr', 'es'].includes(saved) ? saved : 'en';
    } catch {
      return 'en';
    }
  });
  const [db, setDb] = useState<ManufacturingDatabase | null>(null);
  const [loading, setLoading] = useState(false);
  const [unitUpdating, setUnitUpdating] = useState(false);
  const [localTouchOverride, setLocalTouchOverride] = useState<TouchscreenUiSettings | null>(() =>
    loadLocalTouchscreenSettings()
  );
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [error, setError] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const changeLang = (next: TerminalLang) => {
    setLang(next);
    try {
      localStorage.setItem('batchledger_lang', next);
    } catch {
      // Ignore storage failures
    }
  };

  const [selectedJobOrderId, setSelectedJobOrderId] = useState<string | null>(null);
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [complianceBatchId, setComplianceBatchId] = useState<string | null>(null);
  const [newBatchPreset, setNewBatchPreset] = useState<{
    recipeId: string;
    batchSizeKg: number;
  } | null>(null);

  const loadAuthStatus = useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      setAuthStatus(status);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach terminal server.');
    } finally {
      setAuthChecking(false);
    }
  }, []);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const [data, status] = await Promise.all([api.getState(), api.getAuthStatus()]);
      setDb(data);
      setAuthStatus(status);
      setActiveUser((prev) => {
        if (!prev) return prev;
        return data.users.find((u) => u.id === prev.id) ?? prev;
      });
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load manufacturing records.');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshStateSilently = useCallback(async () => {
    try {
      const data = await api.getState();
      setDb(data);
    } catch {
      // Ignore transient poll errors
    }
  }, []);

  // Poll silently every 5 seconds while any batch has a Queued, Sent, or Accepted PLC job
  const hasActivePlcJobs = Boolean(
    db?.plcJobs?.some(
      (j) => j.status === 'Queued' || j.status === 'Sent' || j.status === 'Accepted'
    )
  );
  useEffect(() => {
    if (!activeUser || !hasActivePlcJobs) return;
    const timer = window.setInterval(() => {
      void refreshStateSilently();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [activeUser, hasActivePlcJobs, refreshStateSilently]);

  const handleLockTerminal = useCallback(
    async (preselectBadge?: string) => {
      try {
        await api.logout();
      } catch {
        // Ignore network errors during lock
      }
      setAuthToken(null);
      setActiveUser(null);
      setDb(null);
      setShowUserAdminModal(false);
      setPendingSwitchBadge(preselectBadge ?? null);
      await loadAuthStatus();
    },
    [loadAuthStatus]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setFirebaseReady(true);
      if (!user) {
        setAuthToken(null);
        setActiveUser(null);
        setDb(null);
        setAuthStatus(null);
        setAuthChecking(false);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!firebaseReady || !firebaseUser) return;
    setAuthChecking(true);
    setUnauthorizedHandler(() => {
      setAuthToken(null);
      setActiveUser(null);
      setDb(null);
      void loadAuthStatus();
    });
    void loadAuthStatus();
    return () => setUnauthorizedHandler(null);
  }, [firebaseReady, firebaseUser, loadAuthStatus]);

  const handleGoogleSignIn = async () => {
    setGoogleSigningIn(true);
    setGoogleAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setGoogleAuthError(
        err instanceof Error ? err.message : 'Google sign-in was cancelled or blocked.'
      );
    } finally {
      setGoogleSigningIn(false);
    }
  };

  const handleGoogleSignOut = async () => {
    try {
      if (activeUser) {
        await api.logout();
      }
    } catch {
      // Ignore logout errors during Google sign-out
    }
    setAuthToken(null);
    setActiveUser(null);
    setDb(null);
    setAuthStatus(null);
    setShowUserAdminModal(false);
    await signOutGoogle();
  };

  const handleAuthenticated = (
    token: string,
    user: WorkstationUser,
    preferredMode: InterfaceMode
  ) => {
    setAuthToken(token);
    setActiveUser(user);
    setPendingSwitchBadge(null);
    const resolvedMode =
      preferredMode === 'pc' && canAccessPcInterface(user)
        ? 'pc'
        : preferredMode === 'touchscreen'
        ? 'touchscreen'
        : getDefaultInterfaceForUser(user);
    setInterfaceMode(resolvedMode);
    if (resolvedMode === 'touchscreen') {
      setActiveTab('batches');
    } else if (user.role === 'QA Officer') {
      setActiveTab('compliance');
    } else if (hasPermission(user, 'action:recipeEdit')) {
      setActiveTab('recipes');
    } else {
      setActiveTab('overview');
    }
    void loadState();
  };

  const handleSwitchInterface = (mode: InterfaceMode, batchId?: string) => {
    if (mode === 'pc' && activeUser && !canAccessPcInterface(activeUser)) {
      return;
    }
    setInterfaceMode(mode);
    setMobileMenuOpen(false);
    if (mode === 'touchscreen') {
      if (batchId) setSelectedBatchId(batchId);
      setActiveTab('batches');
    } else if (activeTab === 'batches') {
      setActiveTab(activeUser?.role === 'QA Officer' ? 'compliance' : 'recipes');
    }
  };

  const handleNavigate = (tab: WorkspaceTab, itemId?: string) => {
    setMobileMenuOpen(false);
    if (tab === 'batches') {
      if (itemId) setSelectedBatchId(itemId);
      setActiveTab('batches');
      return;
    }
    if (activeUser && canAccessPcInterface(activeUser)) {
      setInterfaceMode('pc');
    }
    setActiveTab(tab);
    if (tab === 'jobOrders' && itemId) {
      setSelectedJobOrderId(itemId);
    }
    if (tab === 'compliance' && itemId) {
      setComplianceBatchId(itemId);
    }
  };

  const handleStartBatchFromRecipe = (recipeId: string, batchSizeKg: number) => {
    if (!activeUser || !hasPermission(activeUser, 'action:batchManage')) {
      return;
    }
    setNewBatchPreset({ recipeId, batchSizeKg });
    setInterfaceMode('touchscreen');
    setActiveTab('batches');
  };

  const handleQuickNewBatch = () => {
    if (activeUser && hasPermission(activeUser, 'action:batchManage')) {
      const defaultRecipe = db?.recipes.find((r) => r.status === 'Approved') ?? db?.recipes[0];
      if (defaultRecipe) {
        setNewBatchPreset({
          recipeId: defaultRecipe.id,
          batchSizeKg: defaultRecipe.standardBatchSizeKg
        });
      }
      setInterfaceMode('touchscreen');
      setActiveTab('batches');
      return;
    }
    setInterfaceMode('touchscreen');
    setActiveTab('batches');
  };

  const handleChangeWeightUnit = async (unit: WeightDisplayUnit) => {
    setUnitUpdating(true);
    try {
      const updated = await api.updateSystemSettings({ weightUnit: unit });
      setDb((prev) => (prev ? { ...prev, systemSettings: updated } : prev));
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update weight display unit.');
      throw err;
    } finally {
      setUnitUpdating(false);
    }
  };

  const handleSaveTouchscreenSettings = async (
    nextSettings: TouchscreenUiSettings,
    saveLocalOnly = false
  ) => {
    const normalized = normalizeTouchscreenSettings(nextSettings);
    saveLocalTouchscreenSettings(normalized);
    if (saveLocalOnly) {
      setLocalTouchOverride(normalized);
      return;
    }
    const updated = await api.updateSystemSettings({ touchscreenSettings: normalized });
    setLocalTouchOverride(null);
    setDb((prev) => (prev ? { ...prev, systemSettings: updated } : prev));
    await loadState();
  };

  if (!firebaseReady) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] text-slate-900 flex items-center justify-center p-6">
        <div className="w-full max-w-md border border-slate-300 bg-white p-6 space-y-3 shadow-sm">
          <div className="font-display text-lg font-bold text-[#0047B3]">BatchLedger</div>
          <div className="text-xs font-mono text-slate-600">Checking cloud session...</div>
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] text-slate-900 flex items-center justify-center p-6">
        <div className="w-full max-w-md border border-slate-300 bg-white shadow-sm divide-y divide-slate-200">
          <div className="px-6 py-5 bg-[#0047B3] border-b-2 border-[#003380] text-white">
            <div className="font-mono text-xs text-blue-100">BATCHLEDGER · CLOUD STORAGE</div>
            <h1 className="mt-1 font-display text-xl font-bold text-white">
              Connect Plant Workspace
            </h1>
            <p className="mt-1 text-xs text-blue-100">
              Sign in with Google to load your permanent materials, lots, formulations, batches, and audit records.
            </p>
          </div>
          <div className="p-6 space-y-4">
            {googleAuthError && (
              <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                {googleAuthError}
              </div>
            )}
            <button
              type="button"
              disabled={googleSigningIn}
              onClick={() => void handleGoogleSignIn()}
              className="touch-key w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0047B3] hover:bg-[#003380] rounded disabled:opacity-50"
            >
              <Cloud className="w-4 h-4" />
              <span>{googleSigningIn ? 'Signing in...' : 'Sign in with Google'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] text-slate-900 flex items-center justify-center p-6">
        <div className="w-full max-w-md border border-slate-300 bg-white p-6 space-y-3 shadow-sm">
          <div className="font-display text-lg font-bold text-[#0047B3]">BatchLedger</div>
          <div className="text-xs font-mono text-slate-600">Loading plant cloud workspace...</div>
        </div>
      </div>
    );
  }

  if (!activeUser) {
    if (!authStatus) {
      return (
        <div className="min-h-screen bg-[#F4F6FA] text-slate-900 flex items-center justify-center p-6">
          <div className="w-full max-w-md border border-red-300 bg-red-50 p-6 space-y-4 text-sm text-red-800">
            <div>{error || 'Terminal server unreachable.'}</div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={loadAuthStatus}
                className="touch-key px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 rounded text-white"
              >
                Retry Connection
              </button>
              <button
                type="button"
                onClick={() => void handleGoogleSignOut()}
                className="touch-key px-4 py-2 text-xs font-semibold bg-white border border-red-300 hover:bg-red-100 rounded text-red-800"
              >
                Switch Google Account
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <TerminalLoginScreen
        setupRequired={authStatus.setupRequired}
        envAdminConfigured={authStatus.envAdminConfigured}
        users={authStatus.users}
        initialBadge={pendingSwitchBadge}
        cloudEmail={firebaseUser.email}
        onCloudSignOut={() => void handleGoogleSignOut()}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const roleInfo = ROLE_LEVELS[activeUser.role];
  const userCanPc = canAccessPcInterface(activeUser);
  const canManageBatch = hasPermission(activeUser, 'action:batchManage');
  const canAdminUsers = hasPermission(activeUser, 'action:userAdmin');
  const isMasterAdmin = activeUser.role === 'Administrator';
  const weightUnit: WeightDisplayUnit = db?.systemSettings?.weightUnit ?? 'kg';
  const activeTouchSettings = normalizeTouchscreenSettings(
    localTouchOverride ?? db?.systemSettings?.touchscreenSettings
  );
  const touchDimensions = resolveTouchscreenDimensions(activeTouchSettings);
  const t = HUD_TEXT[lang];
  const isTouchscreenMode = interfaceMode === 'touchscreen' || !userCanPc;
  const touchCompactHeader = isTouchscreenMode && activeTouchSettings.compactHeader;
  const touchZoomRatio = activeTouchSettings.uiScalePct / 100;
  const touchEffectiveZoom =
    !isTouchscreenMode
      ? 1
      : activeTouchSettings.fitMode === 'fit' && touchDimensions
      ? Math.max(0.35, Math.min(2, (viewportWidth / touchDimensions.width) * touchZoomRatio))
      : touchZoomRatio;
  const touchFrameStyle: React.CSSProperties | undefined = !isTouchscreenMode
    ? undefined
    : touchDimensions &&
      (activeTouchSettings.fitMode === 'fit' || activeTouchSettings.fitMode === 'scroll')
    ? {
        width: `${touchDimensions.width}px`,
        minHeight: `${touchDimensions.height}px`,
        zoom: touchEffectiveZoom,
        margin: '0 auto'
      }
    : {
        zoom: touchEffectiveZoom
      };

  return (
    <div
      className={`min-h-screen flex flex-col bg-[#F4F6FA] text-slate-900 ${
        isTouchscreenMode ? 'touchscreen-viewport overflow-x-auto' : ''
      }`}
      data-touch-density={isTouchscreenMode ? activeTouchSettings.density : undefined}
      data-touch-contrast={
        isTouchscreenMode ? (activeTouchSettings.highContrast ? 'high' : 'standard') : undefined
      }
    >
      <div className="min-h-screen flex flex-col w-full" style={touchFrameStyle}>
      {/* Top 3-Zone Bar */}
      <header
        className={`no-print border-b-2 border-[#003380] bg-[#0047B3] text-white flex items-center justify-between gap-8 shadow-sm ${
          touchCompactHeader ? 'h-12 px-3 sm:px-5' : 'h-16 px-4 sm:px-6 lg:px-8'
        }`}
      >
        {/* Zone 1: Single-line Brand Title */}
        <div className="flex items-center gap-3 shrink-0">
          {!isTouchscreenMode && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden touch-key px-2.5 text-white hover:bg-white/15 border border-white/30 bg-white/10 rounded"
              aria-label="Open PC navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              isTouchscreenMode ? handleSwitchInterface('touchscreen') : handleNavigate('recipes')
            }
            className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            BatchLedger
          </button>
        </div>

        {/* Zone 2: Interface-Specific Single-Line Links */}
        {isTouchscreenMode ? (
          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-blue-100">
            <span className="text-white font-semibold whitespace-nowrap shrink-0">
              Touchscreen Scale Indicator
            </span>
            {activeTouchSettings.showStageAndPick && (
              <>
                <span className="text-blue-200 whitespace-nowrap shrink-0">
                  1. Stage &amp; Pick
                </span>
                <span className="text-blue-200 whitespace-nowrap shrink-0">
                  2. Scale Weighing
                </span>
              </>
            )}
          </nav>
        ) : (
          <nav className="hidden lg:flex items-center gap-6 text-xs font-medium text-blue-100 min-w-0">
            {PC_HEADER_NAV.map((tabId) => {
              const active = activeTab === tabId;
              return (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => handleNavigate(tabId)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-white text-white font-semibold'
                      : 'border-transparent text-blue-100 hover:text-white hover:border-blue-200'
                  }`}
                >
                  {t.nav[tabId]}
                </button>
              );
            })}
          </nav>
        )}

        {/* Zone 3: Primary Action(s) */}
        <div className="flex items-center gap-2 shrink-0">
          {isTouchscreenMode ? (
            <>
              {(userCanPc || activeTouchSettings.showPcSwitchButton) && (
                <button
                  type="button"
                  onClick={() =>
                    userCanPc ? handleSwitchInterface('pc') : void handleLockTerminal()
                  }
                  title={
                    userCanPc
                      ? 'Switch to PC Application'
                      : 'Authorized login required to switch to PC Application'
                  }
                  className="touch-key inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#0047B3] bg-white hover:bg-blue-50 border border-white rounded whitespace-nowrap shrink-0 shadow-sm"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>{t.actions.openPcApp}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleLockTerminal()}
                className="touch-key inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] border border-emerald-400/50 rounded whitespace-nowrap shrink-0 shadow-sm"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{t.actions.lockSwitch}</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => handleSwitchInterface('touchscreen')}
              className="touch-key inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] border border-emerald-400/50 rounded whitespace-nowrap shrink-0 shadow-sm"
            >
              <Tablet className="w-3.5 h-3.5" />
              <span>{t.actions.openTouchscreen}</span>
            </button>
          )}
        </div>
      </header>

      {/* Mobile Drawer for PC Application */}
      {mobileMenuOpen && !isTouchscreenMode && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white border-r border-slate-300 flex flex-col z-10 shadow-xl">
            <div className="h-16 px-4 flex items-center justify-between border-b-2 border-[#003380] bg-[#0047B3] text-white">
              <span className="font-display text-base font-bold text-white">PC Process Control</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="touch-key px-2.5 text-blue-100 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 space-y-4 overflow-y-auto flex-1">
              {PC_SIDEBAR_GROUPS.map((group) => (
                <div key={group.label} className="space-y-1.5">
                  <div className="px-2 text-[11px] font-semibold text-slate-500">
                    {group.label}
                  </div>
                  {group.items
                    .filter(
                      (item) =>
                        item.id !== 'plcBridge' || hasPermission(activeUser, 'action:scaleConfig')
                    )
                    .map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleNavigate(item.id)}
                        className={`touch-key w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-semibold rounded border ${
                          active
                            ? 'bg-[#0047B3] border-[#003380] text-white'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.id === 'batches' ? 'Batch Monitor' : t.nav[item.labelKey]}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}

      {/* Main Workspace */}
      <main
        className={`flex-1 w-full mx-auto ${
          isTouchscreenMode
            ? touchDimensions &&
              (activeTouchSettings.fitMode === 'fit' ||
                activeTouchSettings.fitMode === 'scroll' ||
                touchDimensions.width > 1440)
              ? 'max-w-none'
              : 'max-w-[1440px]'
            : 'max-w-[1440px]'
        } ${touchCompactHeader ? 'p-2.5 sm:p-4 space-y-3' : 'p-4 sm:p-6 space-y-5'}`}
      >
        {/* Session, Interface Mode Switcher & Operator Context Bar */}
        {(!isTouchscreenMode || activeTouchSettings.showSessionBar) && (() => {
          const rawTitle = isTouchscreenMode ? t.titles.batches : t.titles[activeTab];
          const [headingTitle, ...headingRest] = rawTitle.split(' · ');
          const headingSub =
            headingRest.length > 0
              ? headingRest.join(' · ')
              : isTouchscreenMode
              ? t.interfaces.touchDesc
              : t.interfaces.pcDesc;

          return (
            <section
              className={`no-print border border-slate-300 bg-white flex flex-col xl:flex-row xl:items-center justify-between gap-3 ${
                touchCompactHeader ? 'px-3 py-2' : 'px-4 py-3'
              }`}
            >
              {/* Left: Page Title & Role Context */}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-base font-display font-bold text-slate-900 leading-tight">
                    {headingTitle}
                  </h1>
                  {!isTouchscreenMode && (
                    <span className="px-2 py-0.5 text-[11px] font-mono font-semibold bg-slate-100 text-[#0047B3] border border-slate-300 rounded whitespace-nowrap">
                      {t.interfaces.pcLabel}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 mt-0.5">
                  {isTouchscreenMode ? (
                    'Guided operator weighing, picking, SOP steps & collation'
                  ) : (
                    <>
                      {headingSub} · <span className="font-medium text-slate-700">{roleInfo.label}</span>
                    </>
                  )}
                </p>
              </div>

              {/* Right: Uniform Height Controls & Operator Session */}
              <div className="flex flex-wrap items-center gap-2 min-w-0 xl:justify-end">
                {userCanPc && !isTouchscreenMode && (
                  <div className="inline-flex items-center h-9 p-0.5 bg-slate-100 border border-slate-300 rounded shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSwitchInterface('pc')}
                      className={`h-full inline-flex items-center gap-1.5 px-2.5 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                        !isTouchscreenMode
                          ? 'bg-[#0047B3] text-white shadow-sm'
                          : 'text-slate-700 hover:bg-slate-200/70'
                      }`}
                    >
                      <Monitor className="w-3.5 h-3.5 shrink-0" />
                      <span>1. {t.interfaces.pcLabel}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSwitchInterface('touchscreen')}
                      className={`h-full inline-flex items-center gap-1.5 px-2.5 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                        isTouchscreenMode
                          ? 'bg-[#0047B3] text-white shadow-sm'
                          : 'text-slate-700 hover:bg-slate-200/70'
                      }`}
                    >
                      <Tablet className="w-3.5 h-3.5 shrink-0" />
                      <span>2. {t.interfaces.touchLabel}</span>
                    </button>
                  </div>
                )}

                {/* Language & Weight Unit Preferences */}
                <div className="inline-flex items-center h-9 border border-slate-300 bg-slate-50 rounded divide-x divide-slate-300 shrink-0">
                  <label className="inline-flex items-center gap-1.5 px-2.5 h-full text-xs text-slate-700 cursor-pointer">
                    <Globe className="w-3.5 h-3.5 text-[#0047B3] shrink-0" />
                    <select
                      aria-label="Terminal language"
                      value={lang}
                      onChange={(e) => changeLang(e.target.value as TerminalLang)}
                      className="bg-transparent text-xs font-mono font-semibold text-slate-900 focus:outline-none cursor-pointer"
                    >
                      {SUPPORTED_LANGS.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  {db &&
                    (isMasterAdmin && !isTouchscreenMode ? (
                      <div
                        className="inline-flex items-center gap-1 px-1.5 h-full"
                        title="Master Admin: Set global display weight unit (kg or g)"
                      >
                        <Scale className="w-3.5 h-3.5 text-[#0047B3] ml-0.5 shrink-0" />
                        {(['kg', 'g'] as const).map((u) => (
                          <button
                            key={u}
                            type="button"
                            disabled={unitUpdating || weightUnit === u}
                            onClick={() => void handleChangeWeightUnit(u)}
                            className={`px-2 py-1 text-[11px] font-mono font-semibold rounded transition-colors ${
                              weightUnit === u
                                ? 'bg-[#0047B3] text-white'
                                : 'text-slate-700 hover:bg-slate-200'
                            }`}
                          >
                            {u}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div
                        className="inline-flex items-center gap-1.5 px-2.5 h-full text-[11px] font-mono font-semibold text-slate-700"
                        title="Display weight unit set by Master Admin"
                      >
                        <Scale className="w-3.5 h-3.5 text-[#0047B3] shrink-0" />
                        <span>{weightUnit}</span>
                      </div>
                    ))}
                </div>

                {/* Active Operator Badge */}
                <div className="inline-flex items-center gap-2 h-9 px-3 border border-slate-300 bg-slate-50 rounded text-xs max-w-full min-w-0">
                  <UserCheck className="w-3.5 h-3.5 text-[#0047B3] shrink-0" />
                  <span className="font-semibold text-slate-900 truncate">{activeUser.name}</span>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0">
                    {activeUser.badgeBarcode}
                  </span>
                </div>

                {canAdminUsers && db && !isTouchscreenMode && (
                  <button
                    type="button"
                    onClick={() => setShowUserAdminModal(true)}
                    className="h-9 inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-[#0047B3] bg-blue-50 border border-[#0047B3]/30 hover:bg-blue-100 rounded whitespace-nowrap shrink-0"
                  >
                    <Shield className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.actions.usersAccess}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleLockTerminal()}
                  className="h-9 inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded whitespace-nowrap shrink-0"
                >
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.actions.lockSwitch}</span>
                </button>

                {!isTouchscreenMode && (
                  <button
                    type="button"
                    onClick={() => void handleGoogleSignOut()}
                    title={`Signed in as ${firebaseUser.email || 'Google user'}`}
                    className="h-9 inline-flex items-center gap-1.5 px-2.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 hover:bg-slate-200 rounded whitespace-nowrap shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden xl:inline">Sign Out</span>
                  </button>
                )}
              </div>
            </section>
          );
        })()}

        {loading && !db ? (
          <div className="space-y-4">
            <div className="h-28 bg-white border border-slate-200 animate-pulse" />
            <div className="h-80 bg-white border border-slate-200 animate-pulse" />
          </div>
        ) : error || !db ? (
          <div className="p-6 border border-red-300 bg-red-50 text-sm text-red-800 flex items-center justify-between">
            <span>{error || 'Database unavailable.'}</span>
            <button
              type="button"
              onClick={loadState}
              className="touch-key px-4 py-2 text-xs font-semibold border border-red-400 bg-white hover:bg-red-100 rounded text-red-700"
            >
              Retry
            </button>
          </div>
        ) : isTouchscreenMode ? (
          /* INTERFACE 2: TOUCHSCREEN APPLICATION (Shop-Floor Execution, Weighing & Collation) */
          <BatchingView
            db={db}
            activeUser={activeUser}
            interfaceMode="touchscreen"
            touchSettings={activeTouchSettings}
            onRequestSwitchUser={(badge) => void handleLockTerminal(badge)}
            initialSelectedBatchId={selectedBatchId}
            onClearInitialBatch={() => setSelectedBatchId(null)}
            newBatchPreset={newBatchPreset}
            onClearPreset={() => setNewBatchPreset(null)}
            onRefresh={loadState}
            onOpenComplianceBmr={(batchId) => handleNavigate('compliance', batchId)}
            onOpenJobOrder={(joId) => handleNavigate('jobOrders', joId)}
          />
        ) : (
          /* INTERFACE 1: PC APPLICATION (Recipe Management & Process Controls Sidebar + Workspace) */
          <div className="flex flex-col lg:flex-row gap-5 items-start">
            <aside className="no-print hidden lg:flex w-64 shrink-0 flex-col border border-slate-300 bg-white divide-y divide-slate-200">
              <div className="px-4 py-3.5 bg-slate-100">
                <div className="text-xs font-semibold text-slate-900">
                  PC Process Control Suite
                </div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Formulations, Weighing &amp; Scales
                </div>
              </div>

              <div className="p-3 space-y-5">
                {PC_SIDEBAR_GROUPS.map((group) => (
                  <div key={group.label} className="space-y-1.5">
                    <div className="px-2 text-[11px] font-semibold text-slate-500">
                      {group.label}
                    </div>
                    {group.items
                      .filter(
                        (item) =>
                          item.id !== 'plcBridge' || hasPermission(activeUser, 'action:scaleConfig')
                      )
                      .map((item) => {
                      const Icon = item.icon;
                      const active = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNavigate(item.id)}
                          className={`touch-key w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold rounded border text-left transition-colors ${
                            active
                              ? 'bg-[#0047B3] border-[#003380] text-white'
                              : 'bg-white border-transparent text-slate-700 hover:bg-slate-100 hover:border-slate-200'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">
                            {item.id === 'batches' ? 'Batch Execution Monitor' : t.nav[item.labelKey]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>

              <div className="p-3 bg-slate-50 space-y-2">
                {canManageBatch && (
                  <button
                    type="button"
                    onClick={handleQuickNewBatch}
                    className="touch-key w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{t.actions.startBatch}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleSwitchInterface('touchscreen')}
                  className="touch-key w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold text-[#0047B3] bg-blue-50 hover:bg-blue-100 border border-[#0047B3]/30 rounded"
                >
                  <Tablet className="w-3.5 h-3.5" />
                  <span>Switch to Touchscreen App</span>
                </button>
              </div>
            </aside>

            <div className="flex-1 min-w-0 w-full">
              {activeTab === 'overview' && (
                <OverviewView
                  db={db}
                  activeUser={activeUser}
                  onNavigate={(tab, id) => {
                    if (tab === 'batches') {
                      handleSwitchInterface('touchscreen', id);
                    } else {
                      handleNavigate(tab, id);
                    }
                  }}
                  onOpenNewBatch={handleQuickNewBatch}
                />
              )}
              {activeTab === 'batches' && (
                <BatchingView
                  db={db}
                  activeUser={activeUser}
                  interfaceMode="pc"
                  touchSettings={activeTouchSettings}
                  onRequestSwitchUser={(badge) => void handleLockTerminal(badge)}
                  initialSelectedBatchId={selectedBatchId}
                  onClearInitialBatch={() => setSelectedBatchId(null)}
                  newBatchPreset={newBatchPreset}
                  onClearPreset={() => setNewBatchPreset(null)}
                  onRefresh={loadState}
                  onOpenComplianceBmr={(batchId) => handleNavigate('compliance', batchId)}
                  onOpenJobOrder={(joId) => handleNavigate('jobOrders', joId)}
                  onLaunchTouchscreen={(batchId) => handleSwitchInterface('touchscreen', batchId)}
                />
              )}
              {activeTab === 'jobOrders' && (
                <JobOrdersView
                  db={db}
                  activeUser={activeUser}
                  initialSelectedId={selectedJobOrderId}
                  onRefresh={loadState}
                  onOpenBatch={(batchId) => handleSwitchInterface('touchscreen', batchId)}
                />
              )}
              {activeTab === 'recipes' && (
                <RecipesView
                  db={db}
                  activeUser={activeUser}
                  onRefresh={loadState}
                  onStartBatchFromRecipe={handleStartBatchFromRecipe}
                />
              )}
              {activeTab === 'inventory' && (
                <InventoryView db={db} activeUser={activeUser} onRefresh={loadState} />
              )}
              {activeTab === 'scales' && (
                <ScalesView db={db} activeUser={activeUser} onRefresh={loadState} />
              )}
              {activeTab === 'plcBridge' && hasPermission(activeUser, 'action:scaleConfig') && (
                <PlcBridgeView
                  db={db}
                  activeUser={activeUser}
                  onRefresh={refreshStateSilently}
                />
              )}
              {activeTab === 'compliance' && (
                <ComplianceView
                  db={db}
                  activeUser={activeUser}
                  initialBatchId={complianceBatchId}
                  onRefresh={loadState}
                />
              )}
              {activeTab === 'reports' && (
                <ProductionReportView
                  db={db}
                  activeUser={activeUser}
                  onOpenComplianceBmr={(batchId) => handleNavigate('compliance', batchId)}
                />
              )}
              {activeTab === 'settings' && (
                <TouchscreenSettingsView
                  db={db}
                  activeUser={activeUser}
                  currentSettings={activeTouchSettings}
                  onSaveSettings={handleSaveTouchscreenSettings}
                  onLaunchTouchscreen={() => handleSwitchInterface('touchscreen')}
                />
              )}
            </div>
          </div>
        )}
      </main>
      </div>

      {showUserAdminModal && db && (
        <UserAccessModal
          users={db.users}
          currentUser={activeUser}
          systemSettings={db.systemSettings}
          onChangeWeightUnit={handleChangeWeightUnit}
          onClose={() => setShowUserAdminModal(false)}
          onRefresh={loadState}
        />
      )}
    </div>
  );
}
