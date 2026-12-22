import { useMemo, useState } from 'react';
import { CheckSquare, KeyRound, Plus, RotateCcw, Scale, Shield, Square, Unlock, UserPlus, X } from 'lucide-react';
import { api } from '../api/client';
import type {
  PermissionKey,
  SystemSettings,
  UserGroupRole,
  WeightDisplayUnit,
  WorkstationUser
} from '../types';
import {
  ALL_PERMISSION_KEYS,
  getUserFunctionAccess,
  hasCustomFunctionAccess,
  PERMISSION_CATALOG,
  type PermissionGroupName,
  ROLE_LEVELS
} from '../utils/permissions';

interface UserAccessModalProps {
  users: WorkstationUser[];
  currentUser: WorkstationUser;
  systemSettings?: SystemSettings;
  onChangeWeightUnit: (unit: WeightDisplayUnit) => Promise<void>;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

const ROLES: UserGroupRole[] = ['Weighing Operator', 'Supervisor', 'QA Officer', 'Administrator'];

const PERMISSION_GROUPS: PermissionGroupName[] = [
  'Production & Weighing',
  'Formulations & Recipes',
  'Inventory & Warehouse',
  'Scales & Calibration',
  'Compliance & System Admin'
];

export function UserAccessModal({
  users,
  currentUser,
  systemSettings,
  onChangeWeightUnit,
  onClose,
  onRefresh
}: UserAccessModalProps) {
  const isMasterAdmin = currentUser.role === 'Administrator';
  const currentUnit: WeightDisplayUnit = systemSettings?.weightUnit ?? 'kg';
  const [unitSaving, setUnitSaving] = useState(false);
  const [mode, setMode] = useState<'edit' | 'create'>('edit');
  const [selectedUserId, setSelectedUserId] = useState<string>(users[0]?.id ?? '');

  // Edit user state
  const selectedUser = users.find((u) => u.id === selectedUserId) ?? users[0];
  const [editName, setEditName] = useState<string>(selectedUser?.name ?? '');
  const [editBadge, setEditBadge] = useState<string>(selectedUser?.badgeBarcode ?? '');
  const [editRole, setEditRole] = useState<UserGroupRole>(selectedUser?.role ?? 'Weighing Operator');
  const [editPin, setEditPin] = useState('');
  const [editTicks, setEditTicks] = useState<PermissionKey[]>(() =>
    getUserFunctionAccess(selectedUser)
  );

  // Create user state
  const [newName, setNewName] = useState('');
  const [newBadge, setNewBadge] = useState('');
  const [newRole, setNewRole] = useState<UserGroupRole>('Weighing Operator');
  const [newPin, setNewPin] = useState('');
  const [newTicks, setNewTicks] = useState<PermissionKey[]>([
    ...ROLE_LEVELS['Weighing Operator'].permissions
  ]);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const selectUserForEdit = (u: WorkstationUser) => {
    setMode('edit');
    setSelectedUserId(u.id);
    setEditName(u.name);
    setEditBadge(u.badgeBarcode);
    setEditRole(u.role);
    setEditPin('');
    setEditTicks(getUserFunctionAccess(u));
    setErrorMsg(null);
    setNoticeMsg(null);
  };

  const otherAdminExists = useMemo(() => {
    if (!selectedUser) return false;
    return users.some(
      (u) => u.id !== selectedUser.id && getUserFunctionAccess(u).includes('action:userAdmin')
    );
  }, [users, selectedUser]);

  const toggleTick = (
    current: PermissionKey[],
    setter: (next: PermissionKey[]) => void,
    key: PermissionKey,
    lockAdminGuard: boolean
  ) => {
    setErrorMsg(null);
    setNoticeMsg(null);
    if (lockAdminGuard && key === 'action:userAdmin' && current.includes(key)) {
      setErrorMsg('At least one workstation account must retain User & Access Administration.');
      return;
    }
    if (current.includes(key)) {
      setter(current.filter((k) => k !== key));
    } else {
      setter([...current, key]);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    setSaving(true);
    try {
      const updated = await api.updateUser(selectedUser.id, {
        name: editName.trim(),
        badgeBarcode: editBadge.trim(),
        role: editRole,
        functionAccess: editTicks,
        ...(editPin.trim() ? { pin: editPin.trim() } : {})
      });
      setEditPin('');
      await onRefresh();
      setNoticeMsg(
        `Saved ${updated.name} (${updated.role}) with ${getUserFunctionAccess(updated).length} ticked function(s).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update user access.');
    } finally {
      setSaving(false);
    }
  };

  const handleUnlockUser = async (target: WorkstationUser) => {
    setErrorMsg(null);
    setNoticeMsg(null);
    setSaving(true);
    try {
      const res = await api.unlockUser(target.id);
      await onRefresh();
      setNoticeMsg(
        res.clearedCount > 0
          ? `Cleared ${res.clearedCount} failed-attempt lockout(s) for ${target.name}.`
          : `${target.name} has no active lockout.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to clear lockout.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    setSaving(true);
    try {
      const created = await api.createUser({
        name: newName.trim(),
        role: newRole,
        badgeBarcode: newBadge.trim(),
        pin: newPin.trim(),
        functionAccess: newTicks
      });
      setNewName('');
      setNewBadge('');
      setNewPin('');
      await onRefresh();
      selectUserForEdit(created);
      setNoticeMsg(
        `Created account for ${created.name} with ${getUserFunctionAccess(created).length} ticked function(s).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create user.');
    } finally {
      setSaving(false);
    }
  };

  const activeTicks = mode === 'edit' ? editTicks : newTicks;
  const setActiveTicks = mode === 'edit' ? setEditTicks : setNewTicks;
  const activeRole = mode === 'edit' ? editRole : newRole;
  const lockAdminTick = mode === 'edit' && !otherAdminExists;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-300 rounded-lg shadow-xl overflow-hidden max-w-5xl w-full max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 bg-[#0047B3] border-b-2 border-[#003380] flex items-center justify-between text-white">
          <div className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-blue-100 shrink-0" />
            <h2 className="text-base font-display font-semibold text-white">
              Workstation Users, Role Levels &amp; Function Access Ticks
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="touch-key px-3 py-1.5 text-blue-100 hover:text-white"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {errorMsg && (
            <div className="p-3 border border-red-300 bg-red-50 text-xs text-red-800 rounded">
              {errorMsg}
            </div>
          )}
          {noticeMsg && (
            <div className="p-3 border border-emerald-300 bg-emerald-50 text-xs text-emerald-900 rounded">
              {noticeMsg}
            </div>
          )}

          {/* Master Admin System Display Weight Unit Control */}
          <div className="p-4 border border-slate-300 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <Scale className="w-4 h-4 text-[#0047B3]" />
                <span>Master Admin · System Weight Display Unit</span>
              </div>
              <p className="text-[11px] text-slate-600">
                Controls whether weights across the touchscreen scale terminal, batch screens, inventory, and labels display in kilograms (kg) or grams (g).
                {systemSettings?.updatedBy && (
                  <span className="font-mono text-slate-500 ml-1">
                    · Last set to {currentUnit} by {systemSettings.updatedBy}
                  </span>
                )}
              </p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 bg-white border border-slate-300 rounded shrink-0 self-start sm:self-center">
              {(['kg', 'g'] as const).map((unit) => {
                const active = currentUnit === unit;
                return (
                  <button
                    key={unit}
                    type="button"
                    disabled={!isMasterAdmin || unitSaving || active}
                    onClick={async () => {
                      setErrorMsg(null);
                      setNoticeMsg(null);
                      setUnitSaving(true);
                      try {
                        await onChangeWeightUnit(unit);
                        setNoticeMsg(
                          `Global display weight unit updated to ${unit === 'g' ? 'Grams (g)' : 'Kilograms (kg)'}.`
                        );
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : 'Failed to update weight unit.');
                      } finally {
                        setUnitSaving(false);
                      }
                    }}
                    className={`touch-key px-3.5 py-1.5 text-xs font-mono font-semibold rounded transition-colors whitespace-nowrap disabled:opacity-60 ${
                      active
                        ? 'bg-[#0047B3] text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {unit === 'kg' ? 'Kilograms (kg)' : 'Grams (g)'}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Existing Users Table */}
          <div className="border border-slate-300 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  <th className="py-3 px-4">Operator</th>
                  <th className="py-3 px-4">Badge</th>
                  <th className="py-3 px-4">Role Preset</th>
                  <th className="py-3 px-4">Ticked Functions</th>
                  <th className="py-3 px-4">PIN Status</th>
                  <th className="py-3 px-4 text-right">Configure</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {users.map((u) => {
                  const isEditingThis = mode === 'edit' && selectedUser?.id === u.id;
                  const info = ROLE_LEVELS[u.role];
                  const userAccess = getUserFunctionAccess(u);
                  const isCustom = hasCustomFunctionAccess(u);
                  return (
                    <tr
                      key={u.id}
                      className={isEditingThis ? 'bg-blue-50/70' : 'hover:bg-blue-50/40'}
                    >
                      <td className="py-3 px-4 font-semibold text-slate-900">{u.name}</td>
                      <td className="py-3 px-4 font-mono text-slate-700">{u.badgeBarcode}</td>
                      <td className="py-3 px-4">
                        <span className="font-mono font-semibold text-[#0047B3]">{info.label}</span>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-800">
                        <span>
                          {userAccess.length} / {PERMISSION_CATALOG.length}
                        </span>
                        {isCustom && (
                          <span className="ml-2 text-[11px] font-sans font-semibold text-amber-700">
                            · Custom
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`font-semibold ${u.hasPin ? 'text-emerald-700' : 'text-amber-700'}`}
                        >
                          {u.hasPin ? 'Configured' : 'Unset'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleUnlockUser(u)}
                            title={`Clear failed-attempt lockouts for ${u.name}`}
                            className="touch-key inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold rounded border border-slate-300 bg-white hover:border-[#0047B3] hover:text-[#0047B3] text-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <Unlock className="w-3.5 h-3.5" />
                            <span>Unlock</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => selectUserForEdit(u)}
                            className={`touch-key inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold rounded border whitespace-nowrap shrink-0 ${
                              isEditingThis
                                ? 'bg-[#0047B3] text-white border-[#0047B3]'
                                : 'bg-blue-50 border-[#0047B3]/30 hover:bg-blue-100 text-[#0047B3]'
                            }`}
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>{isEditingThis ? 'Editing Access' : 'Edit Access / PIN'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mode Header: Edit User vs Register New User */}
          <div className="border border-slate-300 bg-white divide-y divide-slate-200">
            <div className="px-5 py-3.5 bg-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (selectedUser) selectUserForEdit(selectedUser);
                    else setMode('edit');
                  }}
                  className={`touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded border whitespace-nowrap shrink-0 ${
                    mode === 'edit'
                      ? 'bg-[#0047B3] text-white border-[#0047B3]'
                      : 'bg-white text-slate-700 border-slate-300 hover:border-slate-500'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Edit User Access ({selectedUser?.name ?? '—'})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('create');
                    setErrorMsg(null);
                    setNoticeMsg(null);
                  }}
                  className={`touch-key inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded border whitespace-nowrap shrink-0 ${
                    mode === 'create'
                      ? 'bg-[#0047B3] text-white border-[#0047B3]'
                      : 'bg-white text-slate-700 border-slate-300 hover:border-slate-500'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Register New User</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono tabular-nums font-semibold text-slate-800">
                  {activeTicks.length} / {PERMISSION_CATALOG.length} ticked
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTicks([...ROLE_LEVELS[activeRole].permissions]);
                    setErrorMsg(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset to Role Defaults</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTicks([...ALL_PERMISSION_KEYS]);
                    setErrorMsg(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#0047B3] bg-white border border-[#0047B3]/30 hover:bg-blue-50 rounded whitespace-nowrap shrink-0"
                >
                  <CheckSquare className="w-3 h-3" />
                  <span>Tick All</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (lockAdminTick) {
                      setActiveTicks(['action:userAdmin']);
                      setErrorMsg('Retained User & Access Administration for the sole admin account.');
                    } else {
                      setActiveTicks([]);
                      setErrorMsg(null);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-slate-500 rounded whitespace-nowrap shrink-0"
                >
                  <Square className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              </div>
            </div>

            <form
              onSubmit={mode === 'edit' ? handleSaveEdit : handleCreate}
              className="p-5 space-y-5"
            >
              {/* User Identity & Role Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Operator Name
                  </label>
                  <input
                    required
                    value={mode === 'edit' ? editName : newName}
                    onChange={(e) =>
                      mode === 'edit' ? setEditName(e.target.value) : setNewName(e.target.value)
                    }
                    placeholder="Full Name (e.g. T. Nguyen)"
                    className="touch-key w-full px-3 py-2 bg-white border border-slate-300 rounded text-slate-900 placeholder:text-slate-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Badge Barcode
                  </label>
                  <input
                    required
                    value={mode === 'edit' ? editBadge : newBadge}
                    onChange={(e) =>
                      mode === 'edit' ? setEditBadge(e.target.value) : setNewBadge(e.target.value)
                    }
                    placeholder="Badge (e.g. USR-305)"
                    className="touch-key w-full px-3 py-2 font-mono bg-white border border-slate-300 rounded text-slate-900 placeholder:text-slate-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Access Level Preset
                  </label>
                  <select
                    value={activeRole}
                    onChange={(e) => {
                      const nextRole = e.target.value as UserGroupRole;
                      if (mode === 'edit') {
                        setEditRole(nextRole);
                        const preset = [...ROLE_LEVELS[nextRole].permissions];
                        if (lockAdminTick && !preset.includes('action:userAdmin')) {
                          preset.push('action:userAdmin');
                        }
                        setEditTicks(preset);
                      } else {
                        setNewRole(nextRole);
                        setNewTicks([...ROLE_LEVELS[nextRole].permissions]);
                      }
                    }}
                    className="touch-key w-full px-3 py-2 bg-white border border-slate-300 rounded text-slate-900"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LEVELS[r].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {mode === 'edit' ? 'Reset PIN (Optional)' : 'Initial PIN (4+ chars)'}
                  </label>
                  <input
                    required={mode === 'create'}
                    type="password"
                    value={mode === 'edit' ? editPin : newPin}
                    onChange={(e) =>
                      mode === 'edit' ? setEditPin(e.target.value) : setNewPin(e.target.value)
                    }
                    placeholder={mode === 'edit' ? 'Leave blank to keep PIN' : 'Initial PIN (4+ chars)'}
                    className="touch-key w-full px-3 py-2 font-mono bg-white border border-slate-300 rounded text-slate-900 placeholder:text-slate-400"
                  />
                </div>
              </div>

              {/* Function Access Checkboxes ("Ticks") Grouped by Module */}
              <div className="space-y-4 pt-2 border-t border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900">
                      Function Access Matrix (Tick functions permitted for this user)
                    </h3>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Changing the Access Level Preset auto-ticks default functions; tick or untick individual capabilities below to customize.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {PERMISSION_GROUPS.map((groupName) => {
                    const items = PERMISSION_CATALOG.filter((p) => p.group === groupName);
                    const groupCheckedCount = items.filter((p) => activeTicks.includes(p.key)).length;
                    return (
                      <div key={groupName} className="border border-slate-200 bg-slate-50/70">
                        <div className="px-3.5 py-2 bg-slate-100 border-b border-slate-200 flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-900">{groupName}</span>
                          <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                            {groupCheckedCount}/{items.length}
                          </span>
                        </div>
                        <div className="divide-y divide-slate-200 bg-white">
                          {items.map((perm) => {
                            const checked = activeTicks.includes(perm.key);
                            const isGuardedAdmin =
                              lockAdminTick && perm.key === 'action:userAdmin' && checked;
                            return (
                              <label
                                key={perm.key}
                                className={`flex items-start gap-3 px-3.5 py-2.5 text-xs cursor-pointer transition-colors ${
                                  checked ? 'bg-blue-50/50' : 'hover:bg-slate-50'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={isGuardedAdmin}
                                  onChange={() =>
                                    toggleTick(activeTicks, setActiveTicks, perm.key, lockAdminTick)
                                  }
                                  className="mt-0.5 w-4 h-4 rounded border-slate-400 text-[#0047B3] focus:ring-[#0047B3] shrink-0"
                                />
                                <span className="min-w-0">
                                  <span className="block font-semibold text-slate-900">
                                    {perm.label}
                                    {isGuardedAdmin && (
                                      <span className="ml-1.5 text-[10px] font-mono text-[#0047B3]">
                                        (Required)
                                      </span>
                                    )}
                                  </span>
                                  <span className="block text-[11px] text-slate-600 leading-snug">
                                    {perm.description}
                                  </span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
                <button
                  type="submit"
                  disabled={saving}
                  className="touch-key inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] rounded disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  {mode === 'edit' ? (
                    <>
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>{saving ? 'Saving...' : 'Save User Access & Ticks'}</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      <span>{saving ? 'Creating...' : 'Create User Account'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
