import { useEffect, useState } from 'react';
import {
  Barcode,
  CheckCircle2,
  Delete,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Monitor,
  ShieldCheck,
  Tablet,
  Unlock
} from 'lucide-react';
import { api } from '../api/client';
import type { InterfaceMode, WorkstationUser } from '../types';
import {
  canAccessPcInterface,
  getDefaultInterfaceForUser,
  getPermissionLabels,
  getUserFunctionAccess,
  hasCustomFunctionAccess,
  PERMISSION_CATALOG,
  ROLE_LEVELS
} from '../utils/permissions';

interface TerminalLoginScreenProps {
  setupRequired: boolean;
  envAdminConfigured: boolean;
  users: WorkstationUser[];
  initialBadge?: string | null;
  cloudEmail?: string | null;
  onCloudSignOut?: () => void;
  onAuthenticated: (token: string, user: WorkstationUser, interfaceMode: InterfaceMode) => void;
}

export function TerminalLoginScreen({
  setupRequired,
  envAdminConfigured,
  users,
  initialBadge,
  cloudEmail,
  onCloudSignOut,
  onAuthenticated
}: TerminalLoginScreenProps) {
  const sortedUsers = [...users].sort(
    (a, b) => (ROLE_LEVELS[b.role]?.level ?? 1) - (ROLE_LEVELS[a.role]?.level ?? 1)
  );

  const [selectedUserId, setSelectedUserId] = useState<string>(() => {
    if (initialBadge) {
      const found = users.find((u) => u.badgeBarcode.toUpperCase() === initialBadge.toUpperCase());
      if (found) return found.id;
    }
    return sortedUsers[0]?.id ?? '';
  });

  // Standard login state
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [badgeScan, setBadgeScan] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // First-run setup state
  const [setupPins, setSetupPins] = useState<Record<string, string>>({});
  const [focusedSetupUserId, setFocusedSetupUserId] = useState<string>(
    sortedUsers.find((u) => u.role === 'Administrator')?.id ?? sortedUsers[0]?.id ?? ''
  );
  const [signInAsId, setSignInAsId] = useState<string>(
    sortedUsers.find((u) => u.role === 'Administrator')?.id ?? sortedUsers[0]?.id ?? ''
  );

  useEffect(() => {
    if (initialBadge) {
      const found = users.find((u) => u.badgeBarcode.toUpperCase() === initialBadge.toUpperCase());
      if (found) {
        setSelectedUserId(found.id);
      }
    }
  }, [initialBadge, users]);

  const selectedUser = sortedUsers.find((u) => u.id === selectedUserId) ?? sortedUsers[0];
  const roleInfo = selectedUser ? ROLE_LEVELS[selectedUser.role] : undefined;
  const userCanPc = canAccessPcInterface(selectedUser);
  const [selectedInterface, setSelectedInterface] = useState<InterfaceMode>(() =>
    getDefaultInterfaceForUser(sortedUsers[0])
  );

  useEffect(() => {
    setSelectedInterface(getDefaultInterfaceForUser(selectedUser));
  }, [selectedUser?.id]);

  const handleNumpadTap = (key: string) => {
    setErrorMsg(null);
    if (setupRequired) {
      if (!focusedSetupUserId) return;
      setSetupPins((prev) => {
        const current = prev[focusedSetupUserId] ?? '';
        if (key === 'CLR') return { ...prev, [focusedSetupUserId]: '' };
        if (key === 'BACK') return { ...prev, [focusedSetupUserId]: current.slice(0, -1) };
        if (current.length >= 12) return prev;
        return { ...prev, [focusedSetupUserId]: current + key };
      });
      return;
    }

    if (key === 'CLR') {
      setPin('');
      return;
    }
    if (key === 'BACK') {
      setPin((prev) => prev.slice(0, -1));
      return;
    }
    setPin((prev) => (prev.length >= 16 ? prev : prev + key));
  };

  const handleBadgeLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const code = badgeScan.trim().toUpperCase();
    if (!code) return;
    const match = users.find((u) => u.badgeBarcode.toUpperCase() === code);
    if (match) {
      setSelectedUserId(match.id);
      setBadgeScan('');
      setErrorMsg(null);
    } else {
      setErrorMsg(`No workstation user registered to badge "${code}".`);
    }
  };

  const handleLogin = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedUser) return;
    if (!pin.trim()) {
      setErrorMsg('Enter your PIN or passcode to unlock the terminal.');
      return;
    }
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.login({ userId: selectedUser.id, pin: pin.trim() });
      setPin('');
      const targetMode = canAccessPcInterface(res.user) ? selectedInterface : 'touchscreen';
      onAuthenticated(res.token, res.user, targetMode);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.setupTerminalAuth({
        userPins: setupPins,
        defaultUserId: signInAsId
      });
      onAuthenticated(res.token, res.user, getDefaultInterfaceForUser(res.user));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to initialize access passcodes.');
    } finally {
      setSubmitting(false);
    }
  };

  if (setupRequired) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] text-slate-900 flex items-center justify-center p-4 sm:p-6">
        <div className="max-w-5xl w-full border border-slate-300 bg-white divide-y divide-slate-200 shadow-sm">
          <div className="px-6 py-5 bg-[#0047B3] border-b-2 border-[#003380] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="font-mono text-xs text-blue-100">
                BATCHLEDGER · INITIAL SECURITY PROVISIONING
              </div>
              <h1 className="mt-1 font-display text-2xl font-bold text-white">
                Claim Terminal Access Passcodes
              </h1>
              <p className="mt-1 text-xs text-blue-100">
                Set an Administrator passcode (required, 4+ chars) and optional floor PINs for Supervisor, QA Officer, and Weighing Operator levels.
              </p>
            </div>
            <ShieldCheck className="w-8 h-8 text-white shrink-0" />
          </div>

          <form onSubmit={handleSetupSubmit} className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-3">
              {errorMsg && (
                <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                  {errorMsg}
                </div>
              )}

              {sortedUsers.map((u) => {
                const info = ROLE_LEVELS[u.role];
                const isFocused = focusedSetupUserId === u.id;
                const isAdmin = u.role === 'Administrator';
                return (
                  <div
                    key={u.id}
                    onClick={() => setFocusedSetupUserId(u.id)}
                    className={`p-3.5 border rounded transition-colors cursor-pointer ${
                      isFocused
                        ? 'border-[#0047B3] bg-blue-50'
                        : 'border-slate-200 bg-slate-50 hover:border-slate-400'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs font-mono">
                          <span className="text-[#0047B3] font-semibold">{info.label}</span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-600">{u.badgeBarcode}</span>
                          {isAdmin && <span className="text-amber-700 font-semibold">· Required</span>}
                        </div>
                        <div className="text-sm font-semibold text-slate-900 mt-0.5">{u.name}</div>
                        <div className="text-[11px] text-slate-600 mt-0.5">{info.summary}</div>
                      </div>

                      <div className="shrink-0">
                        <input
                          type={showPin ? 'text' : 'password'}
                          value={setupPins[u.id] ?? ''}
                          onFocus={() => setFocusedSetupUserId(u.id)}
                          onChange={(e) =>
                            setSetupPins((prev) => ({ ...prev, [u.id]: e.target.value }))
                          }
                          placeholder={isAdmin ? 'Admin PIN (4+ chars)' : 'Optional PIN'}
                          className="touch-key w-44 px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0047B3]"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-slate-700">Unlock terminal as:</label>
                  <select
                    value={signInAsId}
                    onChange={(e) => setSignInAsId(e.target.value)}
                    className="touch-key px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
                  >
                    {sortedUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.role})
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => setShowPin((v) => !v)}
                  className="touch-key inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded"
                >
                  {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{showPin ? 'Hide PINs' : 'Show PINs'}</span>
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 border border-slate-200 bg-slate-50 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="text-xs font-mono text-slate-600">
                  TOUCH KEYPAD →{' '}
                  <span className="text-[#0047B3] font-semibold">
                    {sortedUsers.find((u) => u.id === focusedSetupUserId)?.name ?? 'Select row'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono text-base font-semibold">
                  {['7', '8', '9', '4', '5', '6', '1', '2', '3', 'CLR', '0', 'BACK'].map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => handleNumpadTap(k)}
                      className="touch-key py-3.5 bg-white hover:bg-blue-50 border border-slate-300 rounded text-slate-900 flex items-center justify-center"
                    >
                      {k === 'BACK' ? <Delete className="w-4 h-4" /> : k}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="touch-key w-full min-h-[56px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#0047B3] hover:bg-[#003994] border border-[#003380] rounded disabled:opacity-40"
              >
                <KeyRound className="w-4 h-4" />
                <span>{submitting ? 'Saving Credentials...' : 'Save Passcodes & Unlock'}</span>
              </button>
            </div>
          </form>

          {cloudEmail && onCloudSignOut && (
            <div className="px-6 py-3 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                Cloud Workspace: <span className="font-mono font-semibold text-slate-800">{cloudEmail}</span>
              </span>
              <button
                type="button"
                onClick={onCloudSignOut}
                className="text-[#0047B3] hover:underline font-medium"
              >
                Switch Google Account
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F6FA] text-slate-900 flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-5xl w-full border border-slate-300 bg-white divide-y divide-slate-200 shadow-sm">
        {/* Sharp Cobalt Header Bar */}
        <div className="px-6 py-5 bg-[#0047B3] border-b-2 border-[#003380] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="font-mono text-xs text-blue-100">
              BATCHLEDGER · ROLE-BASED TERMINAL AUTHENTICATION
            </div>
            <h1 className="mt-1 font-display text-2xl font-bold text-white">
              Sign In to Workstation
            </h1>
            <p className="mt-1 text-xs text-blue-100">
              Select your operator account or scan badge barcode, then enter your PIN to unlock level-specific functions
            </p>
          </div>

          <form onSubmit={handleBadgeLookup} className="flex items-center gap-2 shrink-0">
            <div className="relative">
              <Barcode className="w-4 h-4 text-[#0047B3] absolute left-3 top-3" />
              <input
                type="text"
                value={badgeScan}
                onChange={(e) => setBadgeScan(e.target.value)}
                placeholder="Badge (USR-201)..."
                className="touch-key w-44 pl-9 pr-3 py-2 text-xs font-mono border border-blue-200 rounded bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-white"
              />
            </div>
            <button
              type="submit"
              className="touch-key px-3.5 py-2 text-xs font-semibold text-[#0047B3] bg-white hover:bg-blue-50 border border-white rounded"
            >
              Find
            </button>
          </form>
        </div>

        {/* Main 2-Column Touch Sign-In */}
        <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left: Account / Access Level Selector */}
          <div className="lg:col-span-6 space-y-3">
            <div className="text-xs font-semibold text-slate-600">
              Select Workstation User &amp; Access Level
            </div>
            <div className="space-y-2">
              {sortedUsers.map((u) => {
                const info = ROLE_LEVELS[u.role];
                const selected = u.id === selectedUser?.id;
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => {
                      setSelectedUserId(u.id);
                      setErrorMsg(null);
                      setPin('');
                    }}
                    className={`touch-key w-full p-3.5 rounded border text-left transition-colors flex items-center justify-between gap-3 ${
                      selected
                        ? 'bg-[#0047B3] border-[#003380] text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-800 hover:border-slate-400'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-mono">
                        <span className={`font-semibold ${selected ? 'text-blue-100' : 'text-[#0047B3]'}`}>
                          {info.label}
                        </span>
                        <span className={selected ? 'text-blue-200' : 'text-slate-400'}>·</span>
                        <span className={selected ? 'text-blue-100' : 'text-slate-600'}>
                          {u.badgeBarcode}
                        </span>
                      </div>
                      <div className={`text-sm font-semibold mt-0.5 truncate ${selected ? 'text-white' : 'text-slate-900'}`}>
                        {u.name}
                      </div>
                    </div>
                    <span
                      className={`font-mono text-[11px] font-semibold shrink-0 ${
                        selected
                          ? 'text-white'
                          : u.hasPin
                          ? 'text-emerald-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {u.hasPin ? 'PIN Active' : 'No PIN Set'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Role Access Preview + PIN Keypad */}
          <form
            onSubmit={handleLogin}
            className="lg:col-span-6 border border-slate-200 bg-slate-50 p-5 flex flex-col justify-between gap-4"
          >
            {selectedUser && roleInfo && (() => {
              const userKeys = getUserFunctionAccess(selectedUser);
              const userKeySet = new Set(userKeys);
              const permittedLabels = getPermissionLabels(userKeys);
              const restrictedLabels = PERMISSION_CATALOG
                .filter((item) => !userKeySet.has(item.key))
                .map((item) => item.label);
              const isCustom = hasCustomFunctionAccess(selectedUser);

              return (
                <div className="space-y-3 border-b border-slate-200 pb-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-mono text-xs font-semibold text-[#0047B3]">
                        {roleInfo.label}
                        {isCustom ? ' · Custom Functions' : ''}
                      </div>
                      <div className="text-base font-display font-bold text-slate-900">
                        {selectedUser.name}
                      </div>
                    </div>
                    <span className="font-mono text-xs text-slate-600 tabular-nums">
                      {selectedUser.badgeBarcode} · {userKeys.length}/{PERMISSION_CATALOG.length}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                    <div className="space-y-1">
                      <div className="font-semibold text-emerald-700">
                        Enabled Functions ({permittedLabels.length})
                      </div>
                      {permittedLabels.length === 0 ? (
                        <div className="text-slate-500">No functions enabled</div>
                      ) : (
                        permittedLabels.slice(0, 6).map((item) => (
                          <div key={item} className="flex items-start gap-1.5 text-slate-700">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{item}</span>
                          </div>
                        ))
                      )}
                      {permittedLabels.length > 6 && (
                        <div className="text-slate-500 font-mono">
                          +{permittedLabels.length - 6} more enabled
                        </div>
                      )}
                    </div>
                    <div className="space-y-1">
                      <div className="font-semibold text-slate-600">
                        Locked Functions ({restrictedLabels.length})
                      </div>
                      {restrictedLabels.length === 0 ? (
                        <div className="text-[#0047B3] font-medium">Unrestricted access to all functions</div>
                      ) : (
                        <>
                          {restrictedLabels.slice(0, 6).map((item) => (
                            <div key={item} className="flex items-start gap-1.5 text-slate-600">
                              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                              <span>{item}</span>
                            </div>
                          ))}
                          {restrictedLabels.length > 6 && (
                            <div className="text-slate-500 font-mono">
                              +{restrictedLabels.length - 6} more locked
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="space-y-3">
              {errorMsg && (
                <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
                  {errorMsg}
                </div>
              )}

              {selectedUser?.role === 'Administrator' && envAdminConfigured && (
                <div className="p-2.5 border border-blue-300 bg-blue-50 text-[11px] text-[#0047B3] rounded">
                  Server environment passcode override is active for Administrator sign-in.
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  type={showPin ? 'text' : 'password'}
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder="Enter PIN or passcode..."
                  autoFocus
                  className="touch-key flex-1 px-4 py-3 text-lg font-mono tracking-widest border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400 placeholder:tracking-normal placeholder:text-sm focus:outline-none focus:border-[#0047B3]"
                />
                <button
                  type="button"
                  onClick={() => setShowPin((v) => !v)}
                  className="touch-key px-3.5 py-3 text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded"
                  aria-label="Toggle PIN visibility"
                >
                  {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2 font-mono text-base font-semibold">
                {['7', '8', '9', '4', '5', '6', '1', '2', '3', 'CLR', '0', 'BACK'].map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => handleNumpadTap(k)}
                    className="touch-key py-3 bg-white hover:bg-blue-50 border border-slate-300 rounded text-slate-900 flex items-center justify-center"
                  >
                    {k === 'BACK' ? <Delete className="w-4 h-4" /> : k}
                  </button>
                ))}
              </div>
            </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-700">
                  Launch Workstation Interface
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!userCanPc}
                    onClick={() => setSelectedInterface('pc')}
                    className={`touch-key p-2.5 rounded border text-left transition-colors flex items-start gap-2.5 disabled:opacity-45 ${
                      selectedInterface === 'pc' && userCanPc
                        ? 'bg-[#0047B3] border-[#003380] text-white'
                        : 'bg-white border-slate-300 text-slate-800 hover:border-slate-500'
                    }`}
                  >
                    <Monitor
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        selectedInterface === 'pc' && userCanPc ? 'text-white' : 'text-[#0047B3]'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold">1. PC Application</div>
                      <div
                        className={`text-[10px] leading-tight mt-0.5 ${
                          selectedInterface === 'pc' && userCanPc ? 'text-blue-100' : 'text-slate-500'
                        }`}
                      >
                        {userCanPc ? 'Recipes & process controls' : 'Supervisor / QA / Admin only'}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedInterface('touchscreen')}
                    className={`touch-key p-2.5 rounded border text-left transition-colors flex items-start gap-2.5 ${
                      selectedInterface === 'touchscreen' || !userCanPc
                        ? 'bg-[#0047B3] border-[#003380] text-white'
                        : 'bg-white border-slate-300 text-slate-800 hover:border-slate-500'
                    }`}
                  >
                    <Tablet
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        selectedInterface === 'touchscreen' || !userCanPc ? 'text-white' : 'text-[#0047B3]'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold">2. Touchscreen App</div>
                      <div
                        className={`text-[10px] leading-tight mt-0.5 ${
                          selectedInterface === 'touchscreen' || !userCanPc
                            ? 'text-blue-100'
                            : 'text-slate-500'
                        }`}
                      >
                        Weighing, SOP &amp; collation
                      </div>
                    </div>
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || !pin}
                className="touch-key w-full min-h-[56px] inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#059669] hover:bg-[#047857] border border-emerald-700 rounded disabled:opacity-40"
              >
                <Unlock className="w-4 h-4" />
                <span>
                  {submitting
                    ? 'Verifying...'
                    : selectedInterface === 'pc' && userCanPc
                    ? 'Unlock PC Application'
                    : 'Unlock Touchscreen Terminal'}
                </span>
              </button>
          </form>
        </div>

        {cloudEmail && onCloudSignOut && (
          <div className="px-6 py-3 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              Cloud Workspace: <span className="font-mono font-semibold text-slate-800">{cloudEmail}</span>
            </span>
            <button
              type="button"
              onClick={onCloudSignOut}
              className="text-[#0047B3] hover:underline font-medium"
            >
              Switch Google Account
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
