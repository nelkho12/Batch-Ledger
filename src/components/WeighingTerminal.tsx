import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Barcode,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Delete,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Layers,
  Lock,
  MessageSquare,
  Network,
  PackageCheck,
  Pause,
  Play,
  Printer,
  RotateCcw,
  Scale,
  Sliders,
  Split,
  Target,
  Unlock,
  UserCheck,
  X,
  Zap
} from 'lucide-react';
import { api } from '../api/client';
import type {
  BatchRun,
  InterfaceMode,
  ManufacturingDatabase,
  ScaleDevice,
  TouchscreenUiSettings,
  UserGroupRole,
  WeightDisplayUnit,
  WorkstationUser
} from '../types';
import {
  computePackBreakdown,
  displayToKg,
  formatPackingSize,
  formatWeight,
  formatWeightNumber,
  formatWeightPlain
} from '../utils/calculations';
import { hasPermission } from '../utils/permissions';
import { GhsDiamondIcon, type PrintableLabelData } from './LabelPrintModal';
import { RadialTargetGauge } from './RadialTargetGauge';
import { DEFAULT_FALLBACK_SCALE, RadialCapacityGauge } from './ScaleWeightIndicator';

interface WeighingTerminalProps {
  db: ManufacturingDatabase;
  batch?: BatchRun | null;
  activeUser: WorkstationUser;
  interfaceMode?: InterfaceMode;
  touchSettings?: TouchscreenUiSettings;
  onSelectBatch: (batchId: string) => void;
  onRequestSwitchUser: (badgeBarcode: string) => void;
  onRefresh: () => Promise<void>;
  onOpenLabel: (label: PrintableLabelData) => void;
  statusBanner?: string;
}

interface WeighTargetRow {
  batchId: string;
  batchNumber: string;
  finishedLotCode: string;
  jobNumber?: string;
  recipeName: string;
  materialId: string;
  materialName: string;
  sku: string;
  stage: string;
  lotId: string;
  entryId?: string;
  lotCode: string;
  coaNumber: string;
  allocatedKg: number;
  potencyAdjustedKg?: number;
  activeContentPct: number;
  tolerancePct: number;
  verified: boolean;
  actualWeighedKg?: number;
  joSeq?: number;
}

function getRowKey(r: Pick<WeighTargetRow, 'batchId' | 'materialId' | 'lotId' | 'entryId'>): string {
  return r.entryId
    ? `${r.batchId}:${r.materialId}:${r.lotId}:${r.entryId}`
    : `${r.batchId}:${r.materialId}:${r.lotId}`;
}

export function WeighingTerminal({
  db,
  batch = null,
  activeUser,
  interfaceMode = 'touchscreen',
  touchSettings,
  onSelectBatch,
  onRequestSwitchUser,
  onRefresh,
  onOpenLabel,
  statusBanner
}: WeighingTerminalProps) {
  const isTouchscreen = interfaceMode === 'touchscreen';
  const showRadialGauge = !isTouchscreen || !touchSettings ? true : touchSettings.showRadialGauge;
  const showBarcodeScanner =
    !isTouchscreen || !touchSettings ? true : touchSettings.showBarcodeScanner;
  const showScaleSelector =
    !isTouchscreen || !touchSettings ? true : touchSettings.showScaleSelector;
  const showSopStrip = !isTouchscreen || !touchSettings ? true : touchSettings.showSopStrip;
  const showJobOrderProgress =
    !isTouchscreen || !touchSettings ? true : touchSettings.showJobOrderProgress;
  const showLoadCellControls = touchSettings ? touchSettings.showLoadCellControls : true;
  const showManualKeypad =
    !isTouchscreen || !touchSettings ? true : touchSettings.showManualKeypad;
  const showOperatorNotes =
    !isTouchscreen || !touchSettings ? true : touchSettings.showOperatorNotes;
  const showComponentQueue =
    !isTouchscreen || !touchSettings ? true : touchSettings.showComponentQueue;
  const readoutSize = isTouchscreen && touchSettings ? touchSettings.readoutSize : 'standard';
  const weightUnit: WeightDisplayUnit = db.systemSettings?.weightUnit ?? 'kg';
  const canWeigh = hasPermission(activeUser, 'action:weigh');
  const canOverdoseRecalc = hasPermission(activeUser, 'action:overdoseRecalc');
  const [weighMode, setWeighMode] = useState<'vertical' | 'horizontal' | 'chaotic'>('vertical');
  const [campaignMaterialId, setCampaignMaterialId] = useState<string>(
    batch?.allocations[0]?.materialId ?? ''
  );

  // Free-Weigh Check-Weigh & Display Hold controls
  const [holdActive, setHoldActive] = useState(false);
  const [heldSnapshot, setHeldSnapshot] = useState<{ grossKg: number; tareKg: number } | null>(null);
  const [checkWeighEnabled, setCheckWeighEnabled] = useState(false);
  const [targetWeightInput, setTargetWeightInput] = useState(formatWeightPlain(1, weightUnit, 2));
  const [tolerancePct, setTolerancePct] = useState<number>(1.0);
  const prevUnitRef = useRef<WeightDisplayUnit>(weightUnit);
  useEffect(() => {
    if (prevUnitRef.current !== weightUnit) {
      const currentVal = Number(targetWeightInput);
      if (Number.isFinite(currentVal) && currentVal > 0) {
        setTargetWeightInput(
          formatWeightPlain(displayToKg(currentVal, prevUnitRef.current), weightUnit, 2)
        );
      } else {
        setTargetWeightInput(formatWeightPlain(1, weightUnit, 2));
      }
      prevUnitRef.current = weightUnit;
    }
  }, [weightUnit, targetWeightInput]);

  useEffect(() => {
    if (isTouchscreen && weighMode !== 'vertical') {
      setWeighMode('vertical');
    }
  }, [isTouchscreen, weighMode]);

  // Confidential mode masking for Level 1 Weighing Operators
  const activeRecipe = batch ? db.recipes.find((r) => r.id === batch.recipeId) : undefined;
  const maskConfidential = Boolean(
    activeRecipe?.confidential && activeUser.role === 'Weighing Operator'
  );

  // Build rows for Vertical (Batch Sequential), Horizontal (Campaign Cross-Weigh), or Chaotic (Free-Order)
  const queueRows: WeighTargetRow[] = useMemo(() => {
    if (!batch) return [];
    const sourceBatches =
      weighMode === 'horizontal'
        ? db.batches.filter(
            (b) =>
              b.recipeId === batch.recipeId &&
              (b.status === 'In Progress' || b.status === 'Planned')
          )
        : [batch];

    const rows: WeighTargetRow[] = [];
    for (const b of sourceBatches) {
      const linkedJo =
        (b.jobOrderId ? db.jobOrders.find((j) => j.id === b.jobOrderId) : undefined) ??
        (b.jobNumber ? db.jobOrders.find((j) => j.jobNumber === b.jobNumber) : undefined);
      const recObj = db.recipes.find((r) => r.id === (linkedJo?.recipeId ?? b.recipeId));
      const joOrderMap = new Map<string, number>();
      if (recObj) {
        recObj.ingredients.forEach((ing, i) => {
          if (!joOrderMap.has(ing.materialId)) {
            joOrderMap.set(ing.materialId, i);
          }
        });
      }

      const orderedAllocs = b.allocations
        .map((alloc, origIdx) => ({
          alloc,
          orderIdx: joOrderMap.get(alloc.materialId) ?? 10000 + origIdx
        }))
        .sort((a, z) => a.orderIdx - z.orderIdx);

      let componentIdx = 0;
      for (const { alloc, orderIdx } of orderedAllocs) {
        if (weighMode === 'horizontal' && campaignMaterialId && alloc.materialId !== campaignMaterialId) {
          continue;
        }
        componentIdx += 1;
        const joSeq = orderIdx < 10000 ? orderIdx + 1 : componentIdx;
        const mat = db.materials.find((m) => m.id === alloc.materialId);
        const activePct = mat?.activeContentPct ?? 100;
        const shouldMask = Boolean(
          recObj?.confidential && activeUser.role === 'Weighing Operator'
        );
        const safeName = shouldMask
          ? `Confidential Component #${joSeq}`
          : alloc.materialName;
        for (const l of alloc.lotsUsed) {
          rows.push({
            batchId: b.id,
            batchNumber: b.batchNumber,
            finishedLotCode: b.finishedLotCode,
            jobNumber: b.jobNumber,
            recipeName: b.recipeName,
            materialId: alloc.materialId,
            materialName: safeName,
            sku: alloc.sku,
            stage: alloc.stage,
            lotId: l.lotId,
            entryId: l.entryId,
            lotCode: l.lotCode,
            coaNumber: l.coaNumber,
            allocatedKg: l.allocatedKg,
            potencyAdjustedKg: alloc.potencyAdjustedTargetKg,
            activeContentPct: activePct,
            tolerancePct: alloc.tolerancePct,
            verified: l.verified,
            actualWeighedKg: l.actualWeighedKg,
            joSeq
          });
        }
      }
    }
    return rows;
  }, [weighMode, campaignMaterialId, batch, db.batches, db.jobOrders, db.materials, db.recipes, activeUser.role]);

  const [selectedKey, setSelectedKey] = useState<string>('');
  const selectedRowIndex = useMemo(() => {
    if (queueRows.length === 0) return -1;
    const idx = queueRows.findIndex((r) => getRowKey(r) === selectedKey);
    if (idx >= 0) return idx;
    const firstPending = queueRows.findIndex((r) => !r.verified);
    return firstPending >= 0 ? firstPending : 0;
  }, [queueRows, selectedKey]);

  const selectedRow = selectedRowIndex >= 0 ? queueRows[selectedRowIndex] : undefined;
  const currentRowKey = selectedRow ? getRowKey(selectedRow) : '';
  const isFreeWeigh = !batch || !selectedRow;

  const groupedQueueCards = useMemo(() => {
    const groups = new Map<string, WeighTargetRow[]>();
    for (const row of queueRows) {
      const groupKey = `${row.batchId}:${row.materialId}`;
      const existing = groups.get(groupKey);
      if (existing) {
        existing.push(row);
      } else {
        groups.set(groupKey, [row]);
      }
    }

    return Array.from(groups.entries()).map(([groupKey, rows]) => {
      const primaryRow = rows.find((r) => !r.verified) ?? rows[rows.length - 1];
      const allVerified = rows.every((r) => r.verified);
      const totalAllocatedKg =
        Math.round(rows.reduce((sum, r) => sum + r.allocatedKg, 0) * 1000) / 1000;
      const verifiedWeighedKg =
        Math.round(
          rows.reduce((sum, r) => sum + (r.verified ? r.actualWeighedKg ?? r.allocatedKg : 0), 0) *
            1000
        ) / 1000;
      const distinctLots = Array.from(new Set(rows.map((r) => r.lotCode)));
      return {
        groupKey,
        rows,
        primaryRow,
        allVerified,
        totalAllocatedKg,
        verifiedWeighedKg,
        distinctLots
      };
    });
  }, [queueRows]);

  const activeMaterial = db.materials.find((m) => m.id === selectedRow?.materialId);
  const activeLot = db.lots.find((l) => l.id === selectedRow?.lotId);
  const targetBatch: BatchRun | null = batch
    ? db.batches.find((b) => b.id === (selectedRow?.batchId ?? batch.id)) ?? batch
    : null;
  const targetJobOrder = targetBatch?.jobOrderId
    ? db.jobOrders.find((j) => j.id === targetBatch.jobOrderId)
    : undefined;
  const isTargetJobOnHold = targetJobOrder?.status === 'On Hold';

  // Potency toggle & Lot scan confirmation tracking
  const [usePotencyTarget, setUsePotencyTarget] = useState(false);
  const [verifiedLotKeys, setVerifiedLotKeys] = useState<Record<string, boolean>>({});

  const checkWeighTargetKg = Math.max(0, displayToKg(Number(targetWeightInput) || 0, weightUnit));
  const effectiveTargetKg = useMemo(() => {
    if (!selectedRow) {
      return checkWeighEnabled ? checkWeighTargetKg : 0;
    }
    if (
      usePotencyTarget &&
      selectedRow.potencyAdjustedKg &&
      selectedRow.activeContentPct < 100
    ) {
      return selectedRow.potencyAdjustedKg;
    }
    return selectedRow.allocatedKg;
  }, [selectedRow, usePotencyTarget, checkWeighEnabled, checkWeighTargetKg]);

  const selectedPackInfo = useMemo(() => {
    if (!targetBatch || !selectedRow || !activeMaterial) return null;
    const alloc = targetBatch.allocations.find((a) => a.materialId === selectedRow.materialId);
    const confirmedFullPacks = alloc
      ? alloc.lotsUsed.filter((l) => l.verified && l.scaleId === 'FULL-PACK').length
      : 0;
    const confirmedFullPackKg = alloc
      ? alloc.lotsUsed
          .filter((l) => l.verified && l.scaleId === 'FULL-PACK')
          .reduce((s, l) => s + (l.actualWeighedKg ?? l.allocatedKg), 0)
      : 0;
    const breakdown = computePackBreakdown(
      selectedRow.allocatedKg,
      activeMaterial.bagWeightKg,
      activeMaterial.packingUnit
    );
    const packSizeLabel = formatPackingSize(
      activeMaterial.bagWeightKg,
      activeMaterial.packingUnit,
      weightUnit
    );
    const totalPlannedPacks = confirmedFullPacks + (breakdown?.fullPacks ?? 0);
    const unitLabel = breakdown?.unitLabel ?? activeMaterial.packingUnit ?? 'Bag';
    const isOnlyBalanceLeft =
      confirmedFullPacks > 0 && !selectedRow.verified && !(breakdown?.hasFullPacks);

    if (!breakdown?.hasFullPacks && !isOnlyBalanceLeft) {
      return null;
    }

    return {
      breakdown,
      packSizeLabel,
      unitLabel,
      confirmedFullPacks,
      confirmedFullPackKg: Math.round(confirmedFullPackKg * 1000) / 1000,
      totalPlannedPacks,
      isOnlyBalanceLeft
    };
  }, [targetBatch, selectedRow, activeMaterial, weightUnit]);

  const availableScales = db.scales.length > 0 ? db.scales : [DEFAULT_FALLBACK_SCALE];
  const hasConfiguredScales = db.scales.length > 0;

  // Automatic scale selection based on target mass
  const autoSelectedScale = useMemo((): ScaleDevice => {
    if (effectiveTargetKg > 0) {
      const match = availableScales.find(
        (s) => effectiveTargetKg >= s.minKg && effectiveTargetKg <= s.maxKg
      );
      if (match) return match;
    }
    return availableScales[0];
  }, [availableScales, effectiveTargetKg]);

  const [autoScaleEnabled, setAutoScaleEnabled] = useState(true);
  const [autoTareEnabled, setAutoTareEnabled] = useState(false);
  const [autoAcceptEnabled, setAutoAcceptEnabled] = useState(false);
  const [autoPrintLabel, setAutoPrintLabel] = useState(false);
  const [hasWeightActivity, setHasWeightActivity] = useState(false);
  const [autoAcceptCountdown, setAutoAcceptCountdown] = useState<number | null>(null);

  const [manualScaleId, setManualScaleId] = useState<string>('');
  const activeScale = autoScaleEnabled
    ? autoSelectedScale
    : availableScales.find((s) => s.id === manualScaleId) ?? autoSelectedScale;

  // Scale-appropriate fine adjustment increments
  const stepDeltas = useMemo(() => {
    const refKg = effectiveTargetKg > 0 ? effectiveTargetKg : activeScale.maxKg / 4;
    if (refKg <= 2) return [-0.1, -0.01, -0.001, 0.001, 0.01, 0.1];
    if (refKg <= 25) return [-1.0, -0.1, -0.01, 0.01, 0.1, 1.0];
    return [-5.0, -0.5, -0.05, 0.05, 0.5, 5.0];
  }, [effectiveTargetKg, activeScale.maxKg]);

  // Live scale reading, tare offset & operator notes
  const [scaleGrossKg, setScaleGrossKg] = useState<number>(0);
  const [tareOffsetKg, setTareOffsetKg] = useState<number>(0);
  const [keypadBuffer, setKeypadBuffer] = useState<string>('');
  const [keypadLocked, setKeypadLocked] = useState<boolean>(true);
  const [keypadGrantToken, setKeypadGrantToken] = useState<string | null>(null);
  const [lastEntryMethod, setLastEntryMethod] = useState<'scale' | 'manual'>('scale');
  const [keypadUnlockPromptOpen, setKeypadUnlockPromptOpen] = useState(false);
  const [keypadAuthUserId, setKeypadAuthUserId] = useState<string>('');
  const [keypadUnlockPassword, setKeypadUnlockPassword] = useState('');
  const [keypadShowPassword, setKeypadShowPassword] = useState(false);
  const [keypadUnlockError, setKeypadUnlockError] = useState<string | null>(null);
  const [keypadUnlocking, setKeypadUnlocking] = useState(false);

  const openKeypadUnlockPrompt = () => {
    const preferredUser =
      (activeUser.hasPin ? activeUser.id : undefined) ??
      authorizedReweighUsers.find((u) => u.hasPin)?.id ??
      authorizedReweighUsers[0]?.id ??
      activeUser.id;
    setKeypadAuthUserId(preferredUser);
    setKeypadUnlockPassword('');
    setKeypadShowPassword(false);
    setKeypadUnlockError(null);
    setKeypadUnlockPromptOpen(true);
  };

  const lockKeypad = () => {
    setKeypadLocked(true);
    setKeypadGrantToken(null);
    setKeypadBuffer('');
  };

  const toggleKeypadLock = () => {
    if (keypadLocked) {
      openKeypadUnlockPrompt();
    } else {
      lockKeypad();
    }
  };

  const handleSubmitKeypadUnlock = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!keypadUnlockPassword.trim()) {
      setKeypadUnlockError('Enter your password or terminal PIN to unlock the keypad.');
      return;
    }
    setKeypadUnlockError(null);
    setKeypadUnlocking(true);
    try {
      const res = await api.unlockKeypad({
        authUserId: keypadAuthUserId,
        authPassword: keypadUnlockPassword.trim(),
        batchId: targetBatch?.id ?? 'free-weigh',
        materialId: selectedRow?.materialId,
        lotId: selectedRow?.lotId
      });
      setKeypadGrantToken(res.grantToken);
      setKeypadLocked(false);
      setKeypadUnlockPromptOpen(false);
      setKeypadUnlockPassword('');
      setBarcodeFeedback(`Manual keypad unlocked (authorized by ${res.authorizedBy}).`);
    } catch (err) {
      setKeypadUnlockError(
        err instanceof Error ? err.message : 'Password verification failed. Keypad remains locked.'
      );
    } finally {
      setKeypadUnlocking(false);
    }
  };
  const [barcodeInput, setBarcodeInput] = useState('');
  const [barcodeFeedback, setBarcodeFeedback] = useState<string | null>(null);
  const [operatorNote, setOperatorNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Hardware LAN / Modbus scale live telemetry
  const activeScaleCfg = activeScale?.connectionConfig;
  const isHardwareScale = Boolean(activeScaleCfg && activeScaleCfg.transport !== 'Simulated');
  const [autoPollHardware, setAutoPollHardware] = useState(false);
  const [readingHardware, setReadingHardware] = useState(false);
  const [liveLinkInfo, setLiveLinkInfo] = useState<{
    status: 'idle' | 'ok' | 'error';
    latencyMs?: number;
    stable?: boolean;
    message?: string;
  }>({ status: 'idle' });

  // Partial Weigh Panel & Form+ Check-and-Adjust / Linear Resize Drawer
  const [showPartialPanel, setShowPartialPanel] = useState(false);
  const [nextLotId, setNextLotId] = useState('');
  const [showResizePanel, setShowResizePanel] = useState(false);
  const [resizeMode, setResizeMode] = useState<'resize' | 'check_adjust'>('resize');
  const [resizeTargetInput, setResizeTargetInput] = useState(
    formatWeightPlain(batch?.targetBatchSizeKg ?? 250, weightUnit, 1)
  );
  const [checkAdjustNote, setCheckAdjustNote] = useState('');

  // Overdosage Second Signature
  const availableVerifiers = db.users.filter((u) => u.id !== activeUser.id);
  const [secondSignerName, setSecondSignerName] = useState(
    availableVerifiers[0]?.name ?? ''
  );
  const [secondSignerRole, setSecondSignerRole] = useState<UserGroupRole>(
    availableVerifiers[0]?.role ?? 'Supervisor'
  );
  const [secondSignerPassword, setSecondSignerPassword] = useState('');

  // Password Authorization Frame Pop-up for Re-weigh
  const authorizedReweighUsers = useMemo(
    () =>
      db.users.filter(
        (u) =>
          hasPermission(u, 'action:weigh') ||
          hasPermission(u, 'action:batchManage') ||
          hasPermission(u, 'action:overdoseRecalc')
      ),
    [db.users]
  );
  const [reweighPrompt, setReweighPrompt] = useState<{
    mode: 'reset' | 'overwrite';
    row: WeighTargetRow;
    asPreWeighed?: boolean;
    weightToCommit?: number;
  } | null>(null);
  const [reweighAuthUserId, setReweighAuthUserId] = useState<string>(() => {
    if (activeUser.hasPin) return activeUser.id;
    return (
      authorizedReweighUsers.find((u) => u.hasPin)?.id ??
      authorizedReweighUsers[0]?.id ??
      activeUser.id
    );
  });
  const [reweighPassword, setReweighPassword] = useState('');
  const [reweighShowPassword, setReweighShowPassword] = useState(false);
  const [reweighReason, setReweighReason] = useState('');
  const [reweighError, setReweighError] = useState<string | null>(null);

  const reweighZeroRef = useRef<string | null>(null);

  // Reset simulated scale reading & re-lock manual keypad whenever switching batch or component
  useEffect(() => {
    setKeypadLocked(true);
    setKeypadGrantToken(null);
    setLastEntryMethod('scale');
    if (!selectedRow) {
      setHoldActive(false);
      setHeldSnapshot(null);
      setKeypadBuffer('');
      setHasWeightActivity(false);
      setAutoAcceptCountdown(null);
      setShowPartialPanel(false);
      setErrorMsg(null);
      return;
    }
    setHoldActive(false);
    setHeldSnapshot(null);
    if (!autoTareEnabled) {
      setTareOffsetKg(0);
    }
    if (!isHardwareScale || !autoPollHardware) {
      if (reweighZeroRef.current === currentRowKey) {
        reweighZeroRef.current = null;
        setScaleGrossKg(autoTareEnabled ? tareOffsetKg : 0);
      } else {
        const nextGross = selectedRow.actualWeighedKg ?? effectiveTargetKg;
        setScaleGrossKg(autoTareEnabled ? nextGross + tareOffsetKg : nextGross);
      }
    }
    setKeypadBuffer('');
    setOperatorNote('');
    setHasWeightActivity(false);
    setAutoAcceptCountdown(null);
    setShowPartialPanel(false);
    setErrorMsg(null);
  }, [
    currentRowKey,
    selectedRow?.batchId,
    selectedRow?.materialId,
    selectedRow?.lotId,
    selectedRow?.entryId,
    effectiveTargetKg,
    isHardwareScale,
    autoPollHardware
  ]);

  useEffect(() => {
    if (targetBatch) {
      setResizeTargetInput(formatWeightPlain(targetBatch.targetBatchSizeKg, weightUnit, 1));
    }
  }, [targetBatch?.id, targetBatch?.targetBatchSizeKg, weightUnit]);

  // Reset auto-poll if scale switches back to simulated or changes
  useEffect(() => {
    setLiveLinkInfo({ status: 'idle' });
    if (!isHardwareScale) {
      setAutoPollHardware(false);
    }
  }, [activeScale?.id, isHardwareScale]);

  // Periodic live read from LAN / Modbus scale when Auto-Poll is enabled
  useEffect(() => {
    if (!autoPollHardware || !isHardwareScale || !activeScale || !canWeigh || targetBatch?.paused) {
      return;
    }
    let cancelled = false;
    const pollMs = Math.max(300, activeScaleCfg?.pollIntervalMs ?? 500);
    const timer = setInterval(async () => {
      try {
        const reading = await api.readScaleLive(activeScale.id);
        if (cancelled) return;
        setScaleGrossKg(reading.weightKg);
        setLastEntryMethod('scale');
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
  }, [
    autoPollHardware,
    isHardwareScale,
    activeScale,
    activeScaleCfg?.pollIntervalMs,
    canWeigh,
    targetBatch?.paused
  ]);

  useEffect(() => {
    if (availableVerifiers.length > 0 && !availableVerifiers.some((u) => u.name === secondSignerName)) {
      setSecondSignerName(availableVerifiers[0].name);
      setSecondSignerRole(availableVerifiers[0].role);
    }
  }, [activeUser.name, availableVerifiers, secondSignerName]);

  const displayedGrossKg = holdActive && heldSnapshot ? heldSnapshot.grossKg : scaleGrossKg;
  const displayedTareKg = holdActive && heldSnapshot ? heldSnapshot.tareKg : tareOffsetKg;
  const netScaleKg = Math.max(0, Math.round((displayedGrossKg - displayedTareKg) * 1000) / 1000);

  const scaleMaxKg = activeScale?.maxKg || 60;
  const isOverload = displayedGrossKg > scaleMaxKg + 0.0001;
  const capacityPct =
    scaleMaxKg > 0 ? Math.min(100, Math.max(0, (displayedGrossKg / scaleMaxKg) * 100)) : 0;

  const activeTolerancePct = selectedRow
    ? selectedRow.tolerancePct
    : checkWeighEnabled
    ? tolerancePct
    : 0;
  const lowerLimitKg =
    effectiveTargetKg > 0
      ? Math.round(effectiveTargetKg * (1 - activeTolerancePct / 100) * 1000) / 1000
      : 0;
  const upperLimitKg =
    effectiveTargetKg > 0
      ? Math.round(effectiveTargetKg * (1 + activeTolerancePct / 100) * 1000) / 1000
      : 0;
  const variancePct =
    effectiveTargetKg > 0 ? ((netScaleKg - effectiveTargetKg) / effectiveTargetKg) * 100 : 0;
  const hasToleranceTarget = Boolean(
    (selectedRow && effectiveTargetKg > 0) || (isFreeWeigh && checkWeighEnabled && effectiveTargetKg > 0)
  );
  const inTolerance = hasToleranceTarget
    ? netScaleKg >= lowerLimitKg && netScaleKg <= upperLimitKg
    : false;
  const isOverdose = hasToleranceTarget ? netScaleKg > upperLimitKg + 0.0001 : false;
  const isUnderdose = hasToleranceTarget ? netScaleKg < lowerLimitKg - 0.0001 : false;
  const alarmActive =
    !targetBatch?.paused && activeScale?.calibrationStatus !== 'Out of Tolerance';
  const overdoseAlarm = alarmActive && isOverdose;
  const underdoseAlarm = alarmActive && isUnderdose;

  const gaugePct = useMemo(() => {
    if (!hasToleranceTarget || effectiveTargetKg <= 0) return capacityPct;
    const span = Math.max(activeTolerancePct * 2.5, 0.5);
    const ratio = (variancePct + span) / (span * 2);
    return Math.min(98, Math.max(2, ratio * 100));
  }, [hasToleranceTarget, effectiveTargetKg, activeTolerancePct, variancePct, capacityPct]);

  const handleKeypadPress = (key: string) => {
    if (targetBatch?.paused || !canWeigh || keypadLocked) return;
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
        setLastEntryMethod('manual');
        setHasWeightActivity(true);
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

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = barcodeInput.trim().toUpperCase();
    if (!code) return;
    setBarcodeFeedback(null);

    const matchedUser = db.users.find((u) => u.badgeBarcode.toUpperCase() === code);
    if (matchedUser) {
      onRequestSwitchUser(matchedUser.badgeBarcode);
      setBarcodeInput('');
      return;
    }

    const matchedRow = queueRows.find(
      (r) =>
        r.lotCode.toUpperCase() === code ||
        r.sku.toUpperCase() === code ||
        db.materials.find((m) => m.id === r.materialId)?.barcode?.toUpperCase() === code
    );
    if (matchedRow) {
      const key = getRowKey(matchedRow);
      setSelectedKey(key);
      setVerifiedLotKeys((prev) => ({ ...prev, [key]: true }));
      if (batch && matchedRow.batchId !== batch.id) {
        onSelectBatch(matchedRow.batchId);
      }
      setBarcodeFeedback(`Lot verified: ${matchedRow.materialName} (${matchedRow.lotCode}).`);
      setBarcodeInput('');
      return;
    }

    const matchedBatch = db.batches.find(
      (b) => b.batchNumber.toUpperCase() === code || b.jobNumber?.toUpperCase() === code
    );
    if (matchedBatch) {
      onSelectBatch(matchedBatch.id);
      setBarcodeFeedback(`Loaded batch ${matchedBatch.batchNumber}.`);
      setBarcodeInput('');
      return;
    }

    setBarcodeFeedback(`No matching lot, material, batch, or operator badge for "${code}".`);
  };

  const advanceToNextPending = (justConfirmedKey: string) => {
    if (autoTareEnabled) {
      setTareOffsetKg(scaleGrossKg);
    }
    const nextRow = queueRows.find(
      (r) => !r.verified && getRowKey(r) !== justConfirmedKey
    );
    if (nextRow) {
      setSelectedKey(getRowKey(nextRow));
    }
  };

  const handleConfirmWeight = async (asPreWeighed = false) => {
    if (!selectedRow) return;
    const confirmedKey = getRowKey(selectedRow);
    const weightToCommit = asPreWeighed ? selectedRow.allocatedKg : netScaleKg;

    if (selectedRow.verified) {
      openReweighPrompt(selectedRow, 'overwrite', asPreWeighed, weightToCommit);
      return;
    }

    setErrorMsg(null);
    setSaving(true);
    setAutoAcceptCountdown(null);
    try {
      await api.weighBatchIngredient(selectedRow.batchId, {
        materialId: selectedRow.materialId,
        lotId: selectedRow.lotId,
        entryId: selectedRow.entryId,
        actualWeighedKg: weightToCommit,
        verified: true,
        operator: activeUser.name,
        scaleId: asPreWeighed ? undefined : activeScale?.id,
        preWeighed: asPreWeighed,
        entryMethod: asPreWeighed ? undefined : lastEntryMethod,
        keypadGrantToken: (asPreWeighed || lastEntryMethod === 'manual') ? keypadGrantToken ?? undefined : undefined,
        operatorNotes: operatorNote.trim() || undefined
      });
      lockKeypad();
      setLastEntryMethod('scale');
      await onRefresh();
      if (autoPrintLabel) {
        handlePrintWeighLabel({
          ...selectedRow,
          actualWeighedKg: weightToCommit,
          verified: true
        });
      }
      advanceToNextPending(confirmedKey);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to confirm weight.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmFullPack = async (overrideRow?: WeighTargetRow) => {
    const row = overrideRow ?? selectedRow;
    if (!row || !targetBatch) return;
    const rowMat = db.materials.find((m) => m.id === row.materialId);
    const breakdown = computePackBreakdown(
      row.allocatedKg,
      rowMat?.bagWeightKg,
      rowMat?.packingUnit
    );
    if (!breakdown?.hasFullPacks) return;

    const alloc = targetBatch.allocations.find((a) => a.materialId === row.materialId);
    const confirmedFullPacks = alloc
      ? alloc.lotsUsed.filter((l) => l.verified && l.scaleId === 'FULL-PACK').length
      : 0;
    const totalPlannedPacks = confirmedFullPacks + breakdown.fullPacks;
    const unitLabel = breakdown.unitLabel;
    const confirmedKey = getRowKey(row);
    const packKg = breakdown.packSizeKg;
    const isFinalExactPack = row.allocatedKg <= packKg + 0.005;

    setSelectedKey(confirmedKey);
    setErrorMsg(null);
    setSaving(true);
    setAutoAcceptCountdown(null);
    try {
      const nextPackNum = confirmedFullPacks + 1;
      const packLabel = `${formatWeight(packKg, weightUnit, 2)} ${unitLabel}`;
      if (isFinalExactPack) {
        await api.weighBatchIngredient(row.batchId, {
          materialId: row.materialId,
          lotId: row.lotId,
          entryId: row.entryId,
          actualWeighedKg: packKg,
          verified: true,
          preWeighed: true,
          fullPack: true,
          operator: activeUser.name,
          operatorNotes:
            operatorNote.trim() || `Full pack #${nextPackNum} (${packKg} kg ${unitLabel})`
        });
        lockKeypad();
        setLastEntryMethod('scale');
        await onRefresh();
        if (autoPrintLabel) {
          handlePrintWeighLabel({
            ...row,
            actualWeighedKg: packKg,
            verified: true
          });
        }
        setBarcodeFeedback(
          `Confirmed ${packLabel} (${nextPackNum}/${totalPlannedPacks}) — ingredient complete.`
        );
        advanceToNextPending(confirmedKey);
      } else {
        const updatedBatch = await api.partialWeighBatchIngredient(row.batchId, {
          materialId: row.materialId,
          lotId: row.lotId,
          entryId: row.entryId,
          partialKg: packKg,
          fullPack: true,
          nextLotId: row.lotId,
          operator: activeUser.name,
          operatorNotes:
            operatorNote.trim() || `Full pack #${nextPackNum} (${packKg} kg ${unitLabel})`
        });
        lockKeypad();
        setLastEntryMethod('scale');

        const updatedAlloc = updatedBatch.allocations.find(
          (a) => a.materialId === row.materialId
        );
        const nextPendingEntry =
          updatedAlloc?.lotsUsed.find(
            (l) => !l.verified && l.lotId === row.lotId && l.entryId !== row.entryId
          ) ?? updatedAlloc?.lotsUsed.find((l) => !l.verified);

        await onRefresh();

        if (nextPendingEntry) {
          setSelectedKey(
            getRowKey({
              batchId: updatedBatch.id,
              materialId: row.materialId,
              lotId: nextPendingEntry.lotId,
              entryId: nextPendingEntry.entryId
            })
          );
          const remKg = nextPendingEntry.allocatedKg;
          const remBreakdown = computePackBreakdown(
            remKg,
            rowMat?.bagWeightKg,
            rowMat?.packingUnit
          );
          if (remBreakdown?.hasFullPacks) {
            setBarcodeFeedback(
              `Confirmed ${packLabel} (${nextPackNum}/${totalPlannedPacks}) — ${remBreakdown.fullPacks} more ${unitLabel.toLowerCase()}${
                remBreakdown.remainderKg > 0
                  ? ` + ${formatWeight(remBreakdown.remainderKg, weightUnit, 2)} balance`
                  : ''
              } left.`
            );
          } else {
            setBarcodeFeedback(
              `Confirmed all ${nextPackNum} × ${packLabel} — weigh remaining ${formatWeight(remKg, weightUnit, 3)} balance on scale.`
            );
          }
        } else {
          setBarcodeFeedback(
            `Confirmed ${packLabel} (${nextPackNum}/${totalPlannedPacks}).`
          );
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to confirm full pack.');
    } finally {
      setSaving(false);
    }
  };

  const openReweighPrompt = (
    row: WeighTargetRow,
    mode: 'reset' | 'overwrite' = 'reset',
    asPreWeighed = false,
    weightToCommit?: number
  ) => {
    setAutoAcceptCountdown(null);
    setReweighError(null);
    setReweighPassword('');
    setReweighShowPassword(false);
    setReweighReason(operatorNote.trim() || 'Accidental wrong weight — re-weigh required');
    const preferredUser =
      (activeUser.hasPin ? activeUser.id : undefined) ??
      authorizedReweighUsers.find((u) => u.hasPin)?.id ??
      authorizedReweighUsers[0]?.id ??
      activeUser.id;
    setReweighAuthUserId(preferredUser);
    setReweighPrompt({ mode, row, asPreWeighed, weightToCommit });
  };

  const handleSubmitReweighAuth = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!reweighPrompt) return;
    if (!reweighPassword.trim()) {
      setReweighError('Enter your password or terminal PIN to authorize re-weigh.');
      return;
    }

    const { mode, row, asPreWeighed = false, weightToCommit } = reweighPrompt;
    const rowKey = getRowKey(row);
    setReweighError(null);
    setErrorMsg(null);
    setSaving(true);

    try {
      if (mode === 'overwrite') {
        const nextKg = weightToCommit ?? (asPreWeighed ? row.allocatedKg : netScaleKg);
        await api.weighBatchIngredient(row.batchId, {
          materialId: row.materialId,
          lotId: row.lotId,
          entryId: row.entryId,
          actualWeighedKg: nextKg,
          verified: true,
          operator: activeUser.name,
          scaleId: asPreWeighed ? undefined : activeScale?.id,
          preWeighed: asPreWeighed,
          entryMethod: asPreWeighed ? undefined : lastEntryMethod,
          keypadGrantToken: (asPreWeighed || lastEntryMethod === 'manual') ? keypadGrantToken ?? undefined : undefined,
          operatorNotes: reweighReason.trim() || operatorNote.trim() || undefined,
          authUserId: reweighAuthUserId,
          authPassword: reweighPassword.trim()
        });
        lockKeypad();
        setLastEntryMethod('scale');
        await onRefresh();
        if (autoPrintLabel) {
          handlePrintWeighLabel({
            ...row,
            actualWeighedKg: nextKg,
            verified: true
          });
        }
        setReweighPrompt(null);
        setReweighPassword('');
        setBarcodeFeedback(
          `Re-weigh confirmed for ${row.materialName} (${row.lotCode}): ${formatWeight(nextKg, weightUnit, 3)}.`
        );
        advanceToNextPending(rowKey);
      } else {
        await api.weighBatchIngredient(row.batchId, {
          materialId: row.materialId,
          lotId: row.lotId,
          entryId: row.entryId,
          verified: false,
          operator: activeUser.name,
          operatorNotes: reweighReason.trim() || 'Re-weigh requested from Component Weigh Queue',
          authUserId: reweighAuthUserId,
          authPassword: reweighPassword.trim()
        });
        lockKeypad();
        setLastEntryMethod('scale');
        await onRefresh();
        reweighZeroRef.current = rowKey;
        setSelectedKey(rowKey);
        if (batch && row.batchId !== batch.id) {
          onSelectBatch(row.batchId);
        }
        if (!isHardwareScale || !autoPollHardware) {
          setScaleGrossKg(autoTareEnabled ? tareOffsetKg : 0);
        }
        setKeypadBuffer('');
        setHasWeightActivity(false);
        setReweighPrompt(null);
        setReweighPassword('');
        setBarcodeFeedback(
          `Re-weigh unlocked for ${row.materialName} (${row.lotCode}). Place container on scale to weigh again.`
        );
      }
    } catch (err) {
      setReweighError(
        err instanceof Error ? err.message : 'Password verification failed for re-weigh.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handlePartialWeigh = async () => {
    if (!selectedRow) return;
    setErrorMsg(null);
    setSaving(true);
    try {
      await api.partialWeighBatchIngredient(selectedRow.batchId, {
        materialId: selectedRow.materialId,
        lotId: selectedRow.lotId,
        entryId: selectedRow.entryId,
        partialKg: netScaleKg,
        nextLotId: nextLotId || undefined,
        operator: activeUser.name,
        scaleId: activeScale?.id,
        entryMethod: lastEntryMethod,
        keypadGrantToken: lastEntryMethod === 'manual' ? keypadGrantToken ?? undefined : undefined
      });
      lockKeypad();
      setLastEntryMethod('scale');
      setShowPartialPanel(false);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Partial weigh split failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleOverdoseRecalc = async () => {
    if (!selectedRow) return;
    const signer = availableVerifiers.find((u) => u.name === secondSignerName);
    if (!signer) {
      setErrorMsg('Select a valid second signer user.');
      return;
    }
    if (!secondSignerPassword.trim()) {
      setErrorMsg(`Enter ${signer.name}'s PIN to authorize overdosage recalculation.`);
      return;
    }
    setErrorMsg(null);
    setSaving(true);
    try {
      await api.recalculateOverdose(selectedRow.batchId, {
        materialId: selectedRow.materialId,
        lotId: selectedRow.lotId,
        entryId: selectedRow.entryId,
        actualWeighedKg: netScaleKg,
        operator: activeUser.name,
        secondSigner: signer.name,
        secondSignerUserId: signer.id,
        secondSignerPassword: secondSignerPassword.trim(),
        secondSignerRole: signer.role,
        scaleId: activeScale?.id
      });
      setSecondSignerPassword('');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Overdosage recalculation failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleResizeAdjust = async () => {
    if (!targetBatch) return;
    const signer = availableVerifiers.find((u) => u.name === secondSignerName);
    const includeSecond = Boolean(secondSignerPassword.trim() && signer);
    setErrorMsg(null);
    setSaving(true);
    try {
      await api.resizeAdjustBatch(targetBatch.id, {
        mode: resizeMode,
        newTargetBatchSizeKg: displayToKg(Number(resizeTargetInput), weightUnit),
        operator: activeUser.name,
        ...(includeSecond && signer
          ? {
              secondSigner: signer.name,
              secondSignerUserId: signer.id,
              secondSignerPassword: secondSignerPassword.trim(),
              secondSignerRole: signer.role
            }
          : {}),
        checkReadingNote: checkAdjustNote.trim() || undefined,
        linearCorrection: true
      });
      setSecondSignerPassword('');
      setShowResizePanel(false);
      setCheckAdjustNote('');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to resize or adjust batch.');
    } finally {
      setSaving(false);
    }
  };

  const handleReadHardwareOnce = async () => {
    if (!activeScale) return;
    setReadingHardware(true);
    setErrorMsg(null);
    try {
      const reading = await api.readScaleLive(activeScale.id);
      setScaleGrossKg(reading.weightKg);
      setLastEntryMethod('scale');
      setHasWeightActivity(true);
      setLiveLinkInfo({
        status: 'ok',
        latencyMs: reading.latencyMs,
        stable: reading.stable
      });
    } catch (err) {
      setLiveLinkInfo({
        status: 'error',
        message: err instanceof Error ? err.message : 'Unable to read LAN/Modbus scale.'
      });
    } finally {
      setReadingHardware(false);
    }
  };

  const handleScaleZero = async () => {
    setHoldActive(false);
    setHeldSnapshot(null);
    setScaleGrossKg(0);
    setTareOffsetKg(0);
    setKeypadBuffer('');
    if (isHardwareScale && activeScale) {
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

  const handleScaleTare = async () => {
    setHoldActive(false);
    setHeldSnapshot(null);
    setTareOffsetKg(scaleGrossKg);
    if (isHardwareScale && activeScale) {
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

  const handlePrintFreeWeighTicket = () => {
    onOpenLabel({
      title: `Scale Weight Ticket · ${activeScale.name}`,
      subtitle: `${activeScale.model} (${
        displayedTareKg > 0
          ? `Gross ${formatWeight(displayedGrossKg, weightUnit, 3)} / Tare ${formatWeight(displayedTareKg, weightUnit, 3)}`
          : 'Direct Gross Reading'
      })`,
      code: `WT-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`,
      batchNumber: checkWeighEnabled && effectiveTargetKg > 0 ? 'CHECK-WEIGH' : 'SCALE-READ',
      netWeightKg: netScaleKg,
      targetWeightKg: checkWeighEnabled && effectiveTargetKg > 0 ? effectiveTargetKg : undefined,
      weightUnit,
      allergens: [],
      operator: activeUser.name,
      timestamp: new Date().toISOString()
    });
  };

  const handleTogglePause = async () => {
    if (!targetBatch) return;
    setErrorMsg(null);
    setSaving(true);
    try {
      await api.toggleBatchPause(targetBatch.id, {
        paused: !targetBatch.paused,
        operator: activeUser.name,
        reason: targetBatch.paused ? 'Operator resumed scale station' : 'Operator paused station'
      });
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update pause state.');
    } finally {
      setSaving(false);
    }
  };

  const handlePrintWeighLabel = (row: WeighTargetRow) => {
    const mat = db.materials.find((m) => m.id === row.materialId);
    const lotObj = db.lots.find((l) => l.id === row.lotId);
    onOpenLabel({
      title: row.materialName,
      subtitle: `${row.recipeName} · ${row.stage}`,
      code: row.lotCode,
      batchNumber: row.batchNumber,
      sku: row.sku,
      coaNumber: row.coaNumber,
      netWeightKg: row.actualWeighedKg ?? netScaleKg,
      targetWeightKg: row.allocatedKg,
      weightUnit,
      expiryDate: lotObj?.expiryDate,
      storageRequirement: mat?.storageRequirement,
      allergens: mat?.allergens ?? [],
      ghsHazards: mat?.ghsHazards,
      ghsSafetyText: mat?.ghsSafetyText,
      operator: activeUser.name,
      timestamp: new Date().toISOString()
    });
  };

  const otherReleasedLots = useMemo(() => {
    if (!selectedRow) return [];
    return db.lots.filter(
      (l) =>
        l.materialId === selectedRow.materialId &&
        l.qaStatus === 'Released' &&
        l.id !== selectedRow.lotId &&
        l.qtyAvailableKg - l.qtyReservedKg > 0.001
    );
  }, [db.lots, selectedRow]);

  const activeGhs = (activeMaterial?.ghsHazards ?? []).filter((g) => g !== 'None');
  const editable = targetBatch
    ? targetBatch.status === 'In Progress' || targetBatch.status === 'Planned'
    : true;
  const canOperateScale = editable && canWeigh;
  const isLotVerified = Boolean(verifiedLotKeys[currentRowKey] || selectedRow?.verified);

  // Smart Auto-Accept timer when weight stabilizes inside tolerance after operator input/poll
  useEffect(() => {
    if (
      !autoAcceptEnabled ||
      !hasWeightActivity ||
      !canOperateScale ||
      !selectedRow ||
      selectedRow.verified ||
      !inTolerance ||
      saving ||
      targetBatch?.paused ||
      activeScale?.calibrationStatus === 'Out of Tolerance'
    ) {
      setAutoAcceptCountdown(null);
      return;
    }
    setAutoAcceptCountdown(1.2);
    const interval = setInterval(() => {
      setAutoAcceptCountdown((prev) => {
        if (prev === null) return null;
        const next = Math.round((prev - 0.3) * 10) / 10;
        return next > 0 ? next : 0;
      });
    }, 300);
    const timeout = setTimeout(() => {
      void handleConfirmWeight(false);
    }, 1200);
    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
  }, [
    autoAcceptEnabled,
    hasWeightActivity,
    inTolerance,
    netScaleKg,
    canOperateScale,
    selectedRow?.lotId,
    selectedRow?.verified,
    saving,
    targetBatch?.paused,
    activeScale?.calibrationStatus
  ]);

  const activeSopStep = useMemo(() => {
    if (!activeRecipe?.processSteps || !selectedRow) return null;
    return (
      activeRecipe.processSteps.find(
        (s) =>
          s.phase === 'Ingredient Weighing' &&
          (s.title.toLowerCase().includes(selectedRow.stage.toLowerCase()) ||
            s.targetParameters.toLowerCase().includes(selectedRow.stage.toLowerCase()))
      ) ?? activeRecipe.processSteps.find((s) => s.phase === 'Ingredient Weighing')
    );
  }, [activeRecipe, selectedRow]);

  const routineCheckDueScales = useMemo(() => {
    const now = Date.now();
    return db.scales.filter(
      (s) =>
        s.routineTestPlan?.nextRoutineTestDue &&
        new Date(s.routineTestPlan.nextRoutineTestDue).getTime() <= now
    );
  }, [db.scales]);

  const statusText = targetBatch?.paused
    ? 'STATION PAUSED'
    : activeScale?.calibrationStatus === 'Out of Tolerance'
    ? 'SCALE LOCKED · OUT OF TOLERANCE'
    : holdActive
    ? 'DISPLAY HELD'
    : isOverload
    ? 'OVERLOAD'
    : hasToleranceTarget
    ? inTolerance
      ? 'IN TOLERANCE'
      : isOverdose
      ? 'OVERDOSE · ABOVE LIMIT'
      : 'UNDERDOSE · BELOW LIMIT'
    : liveLinkInfo.status === 'ok'
    ? liveLinkInfo.stable
      ? 'STABLE · LIVE'
      : 'MOTION · LIVE'
    : isHardwareScale
    ? 'SCALE READY'
    : 'FREE-WEIGH READY';

  const totalSumWeighedKg = queueRows.reduce(
    (sum, r) => sum + (r.verified ? r.actualWeighedKg ?? r.allocatedKg : 0),
    0
  );

  const activeJobOrder = useMemo(() => {
    if (!targetBatch) return undefined;
    if (targetBatch.jobOrderId) {
      const byId = db.jobOrders.find((j) => j.id === targetBatch.jobOrderId);
      if (byId) return byId;
    }
    if (targetBatch.jobNumber) {
      return db.jobOrders.find((j) => j.jobNumber === targetBatch.jobNumber);
    }
    return undefined;
  }, [db.jobOrders, targetBatch]);

  const jobOrderBatches = useMemo(() => {
    if (!targetBatch) return [];
    if (!activeJobOrder) return [targetBatch];
    const matches = db.batches.filter(
      (b) =>
        b.status !== 'Cancelled' &&
        (b.jobOrderId === activeJobOrder.id ||
          (b.jobNumber && b.jobNumber === activeJobOrder.jobNumber) ||
          activeJobOrder.batchIds.includes(b.id))
    );
    return matches.length > 0 ? matches : [targetBatch];
  }, [activeJobOrder, db.batches, targetBatch]);

  const jobOrderTargetKg = activeJobOrder
    ? activeJobOrder.targetTotalQtyKg
    : targetBatch?.targetBatchSizeKg ?? 0;

  const confirmedJobWeighedKg = useMemo(() => {
    let sum = 0;
    for (const b of jobOrderBatches) {
      for (const alloc of b.allocations) {
        for (const lot of alloc.lotsUsed) {
          if (lot.verified) {
            sum += lot.actualWeighedKg ?? lot.allocatedKg;
          }
        }
      }
    }
    return Math.round(sum * 1000) / 1000;
  }, [jobOrderBatches]);

  const liveScaleDeltaKg = useMemo(() => {
    if (!selectedRow) return 0;
    if (!selectedRow.verified) return netScaleKg;
    if (hasWeightActivity) {
      return netScaleKg - (selectedRow.actualWeighedKg ?? selectedRow.allocatedKg);
    }
    return 0;
  }, [selectedRow, netScaleKg, hasWeightActivity]);

  const liveProjectedAccumulatedKg = Math.max(
    0,
    Math.round((confirmedJobWeighedKg + liveScaleDeltaKg) * 1000) / 1000
  );
  const jobConfirmedPct =
    jobOrderTargetKg > 0
      ? Math.min(100, Math.max(0, (confirmedJobWeighedKg / jobOrderTargetKg) * 100))
      : 0;
  const jobLiveTotalPct =
    jobOrderTargetKg > 0
      ? Math.min(100, Math.max(0, (liveProjectedAccumulatedKg / jobOrderTargetKg) * 100))
      : 0;
  const jobProgressRawPct =
    jobOrderTargetKg > 0 ? (liveProjectedAccumulatedKg / jobOrderTargetKg) * 100 : 0;
  const jobRemainingKg = Math.max(
    0,
    Math.round((jobOrderTargetKg - liveProjectedAccumulatedKg) * 1000) / 1000
  );
  const jobOverTargetKg = Math.max(
    0,
    Math.round((liveProjectedAccumulatedKg - jobOrderTargetKg) * 1000) / 1000
  );

  const lastVerifiedRow = [...queueRows].reverse().find((r) => r.verified);
  const stepToQueueIndex = (nextIdx: number) => {
    const target = queueRows[nextIdx];
    if (target) {
      setSelectedKey(`${target.batchId}:${target.materialId}:${target.lotId}`);
    }
  };
  const scaleDecimals = activeScale.readabilityKg < 0.01 ? 3 : 2;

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

      {/* Barcode Scanner Bar (plus Campaign/Mode Switcher in PC Monitor) */}
      {(showBarcodeScanner || !isTouchscreen) && (
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 border border-slate-300 bg-white p-3">
        {!isTouchscreen ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex flex-wrap items-center border border-slate-300 bg-slate-100 rounded p-1 gap-1">
              {(
                [
                  ['vertical', 'Vertical (Batch)'],
                  ['horizontal', 'Horizontal (Campaign)'],
                  ['chaotic', 'Chaotic (Free-Order)']
                ] as const
              ).map(([modeKey, label]) => (
                <button
                  key={modeKey}
                  type="button"
                  onClick={() => setWeighMode(modeKey)}
                  className={`touch-key px-3.5 py-2 text-xs font-semibold rounded transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                    weighMode === modeKey
                      ? 'bg-[#0047B3] text-white'
                      : 'text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  {modeKey === 'horizontal' && <Layers className="w-3.5 h-3.5" />}
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {weighMode === 'horizontal' && batch && (
              <select
                value={campaignMaterialId}
                onChange={(e) => setCampaignMaterialId(e.target.value)}
                className="touch-key px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900"
              >
                {batch.allocations.map((a, idx) => (
                  <option key={a.materialId} value={a.materialId}>
                    Cross-weigh:{' '}
                    {maskConfidential
                      ? `Confidential Component #${idx + 1} (${a.sku})`
                      : `${a.materialName} (${a.sku})`}
                  </option>
                ))}
              </select>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-slate-800">Lot &amp; Badge Scanner</span>
            {maskConfidential && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-100 border border-amber-300 text-amber-900 font-semibold rounded">
                <EyeOff className="w-3.5 h-3.5" />
                <span>Confidential Formula Mode</span>
              </span>
            )}
          </div>
        )}

        <form onSubmit={handleBarcodeSubmit} className="flex items-center gap-2">
          <div className="relative flex-1 sm:flex-initial">
            <Barcode className="w-4 h-4 text-[#0047B3] absolute left-3 top-3" />
            <input
              type="text"
              value={barcodeInput}
              onChange={(e) => setBarcodeInput(e.target.value)}
              placeholder="Scan lot, material, batch, or badge..."
              className="touch-key w-full sm:w-72 pl-9 pr-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0047B3]"
            />
          </div>
          <button
            type="submit"
            className="touch-key px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] border border-[#003380] rounded whitespace-nowrap"
          >
            Scan
          </button>
        </form>
      </div>
      )}

      {/* Form+ Smart Automatic Station Strip + Check & Adjust (PC Monitor Only) */}
      {!isTouchscreen && !isFreeWeigh && (
      <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono font-bold text-slate-600 inline-flex items-center gap-1 mr-1">
            <Zap className="w-3.5 h-3.5 text-[#0047B3]" />
            SMART ACTIONS:
          </span>
          {(
            [
              ['Auto-Scale', autoScaleEnabled, () => setAutoScaleEnabled((v) => !v)],
              ['Auto-Tare', autoTareEnabled, () => setAutoTareEnabled((v) => !v)],
              ['Auto-Accept', autoAcceptEnabled, () => setAutoAcceptEnabled((v) => !v)],
              ['Auto-Print Label', autoPrintLabel, () => setAutoPrintLabel((v) => !v)]
            ] as const
          ).map(([label, active, toggle]) => (
            <button
              key={label}
              type="button"
              onClick={toggle}
              className={`touch-key px-3 py-1.5 font-semibold rounded border transition-colors ${
                active
                  ? 'bg-[#0047B3] border-[#003380] text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {label}: {active ? 'ON' : 'OFF'}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {maskConfidential && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-amber-100 border border-amber-300 text-amber-900 font-semibold rounded">
              <EyeOff className="w-3.5 h-3.5" />
              <span>Confidential Formula Mode</span>
            </span>
          )}
          {canOverdoseRecalc && editable && (
            <button
              type="button"
              onClick={() => setShowResizePanel((v) => !v)}
              className={`touch-key inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold rounded border ${
                showResizePanel
                  ? 'bg-[#0047B3] border-[#003380] text-white'
                  : 'bg-white border-slate-300 text-[#0047B3] hover:bg-blue-50'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Resize / Check &amp; Adjust</span>
            </button>
          )}
        </div>
      </div>
      )}

      {routineCheckDueScales.length > 0 && (
        <div className="px-4 py-2.5 border border-amber-300 bg-amber-50 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Proactive Routine Scale Verification Due ({routineCheckDueScales[0].routineTestPlan?.standard ?? 'GWP™'}):{' '}
              <span className="font-semibold">
                {routineCheckDueScales.map((s) => s.name).join(', ')}
              </span>
            </span>
          </div>
          <span className="font-mono text-[11px] font-semibold text-amber-800">
            Run check-weight in Scales &amp; Calibration
          </span>
        </div>
      )}

      {!isTouchscreen && targetBatch && showResizePanel && canOverdoseRecalc && editable && (
        <div className="p-4 border-2 border-[#0047B3] bg-blue-50/70 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-display font-bold text-sm text-slate-900">
              Mid-Process Batch Linear Resize &amp; Check-and-Adjust
            </div>
            <div className="flex items-center gap-1 p-1 bg-white border border-slate-300 rounded">
              <button
                type="button"
                onClick={() => setResizeMode('resize')}
                className={`touch-key px-3 py-1 rounded font-semibold ${
                  resizeMode === 'resize' ? 'bg-[#0047B3] text-white' : 'text-slate-700'
                }`}
              >
                Linear Batch Resize
              </button>
              <button
                type="button"
                onClick={() => setResizeMode('check_adjust')}
                className={`touch-key px-3 py-1 rounded font-semibold ${
                  resizeMode === 'check_adjust' ? 'bg-[#0047B3] text-white' : 'text-slate-700'
                }`}
              >
                Check &amp; Adjust Setpoint
              </button>
            </div>
          </div>
          <p className="text-slate-700">
            Linearly adjusts all remaining unweighed ingredients in {targetBatch.batchNumber} to meet a revised batch target weight or in-process quality check (moisture/potency/brix/viscosity) without wasting material.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                New Batch Size ({weightUnit})
              </label>
              <input
                type="number"
                step={weightUnit === 'g' ? '100' : '0.5'}
                min="1"
                value={resizeTargetInput}
                onChange={(e) => setResizeTargetInput(e.target.value)}
                className="touch-key w-full px-3 py-2 font-mono bg-white border border-slate-300 rounded text-slate-900"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">
                {resizeMode === 'check_adjust'
                  ? 'Quality Check Reading / Adjustment Reason'
                  : 'Resize Reason / Material Lot Note'}
              </label>
              <input
                type="text"
                value={checkAdjustNote}
                onChange={(e) => setCheckAdjustNote(e.target.value)}
                placeholder={
                  resizeMode === 'check_adjust'
                    ? 'e.g., Assay 91.2% vs 90% -> scaled wet & carrier solids'
                    : 'e.g., Limiting lot capped at 180 kg batch output'
                }
                className="touch-key w-full px-3 py-2 bg-white border border-slate-300 rounded text-slate-900"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleResizeAdjust}
                className="touch-key flex-1 px-4 py-2 bg-[#0047B3] hover:bg-[#003994] text-white font-semibold rounded disabled:opacity-40"
              >
                Apply Linear Correction
              </button>
              <button
                type="button"
                onClick={() => setShowResizePanel(false)}
                className="touch-key px-3 py-2 bg-white border border-slate-300 rounded text-slate-700"
              >
                Close
              </button>
            </div>
          </div>
          {availableVerifiers.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-blue-200/80">
              <UserCheck className="w-4 h-4 text-[#0047B3]" />
              <span className="font-medium text-slate-700">Optional 2nd Signature:</span>
              <select
                value={secondSignerName}
                onChange={(e) => {
                  const u = availableVerifiers.find((x) => x.name === e.target.value);
                  setSecondSignerName(e.target.value);
                  if (u) setSecondSignerRole(u.role);
                }}
                className="touch-key px-2.5 py-1.5 bg-white border border-slate-300 rounded text-slate-900"
              >
                {availableVerifiers.map((u) => (
                  <option key={u.id} value={u.name}>
                    {u.name} ({u.role})
                  </option>
                ))}
              </select>
              <input
                type="password"
                value={secondSignerPassword}
                onChange={(e) => setSecondSignerPassword(e.target.value)}
                placeholder="2nd signer PIN (if co-signing)"
                className="touch-key px-2.5 py-1.5 bg-white border border-slate-300 rounded text-slate-900 font-mono w-48"
              />
            </div>
          )}
        </div>
      )}

      {barcodeFeedback && (
        <div className="px-4 py-2.5 border border-blue-300 bg-blue-50 text-xs font-medium text-[#0047B3] flex items-center justify-between gap-3">
          <span>{barcodeFeedback}</span>
          <button
            type="button"
            onClick={() => setBarcodeFeedback(null)}
            aria-label="Dismiss scan message"
            className="p-0.5 text-[#0047B3]/70 hover:text-[#0047B3] shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="px-4 py-2.5 border border-red-300 bg-red-50 text-xs font-medium text-red-800 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Dismiss error message"
            className="p-0.5 text-red-700/70 hover:text-red-900 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Full-Width Scale Station + Bottom Component Weigh Queue */}
      <div className="flex flex-col gap-4">
        {/* Unified Scale Weight Indicator & Weighing Station */}
        <div className="w-full border border-slate-300 bg-white text-slate-900">
          {/* Guided Step Prompt Bar OR Free-Weigh Scale Header */}
          <div className="px-5 py-3.5 border-b-2 border-[#003380] bg-[#0047B3] text-white space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {!isFreeWeigh && targetBatch && selectedRow ? (
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                  <span className="px-2 py-1 bg-white/15 border border-white/25 rounded text-white font-semibold">
                    Recipe: {targetBatch.recipeCode}
                  </span>
                  <span className="px-2 py-1 bg-white text-[#0047B3] rounded font-bold">
                    Batch: {targetBatch.batchNumber}
                  </span>
                  {queueRows.length > 0 && (
                    <div className="inline-flex items-center gap-1 bg-white/15 border border-white/30 rounded p-0.5">
                      <button
                        type="button"
                        disabled={selectedRowIndex <= 0}
                        onClick={() => stepToQueueIndex(Math.max(0, selectedRowIndex - 1))}
                        className="touch-key px-2 py-1 min-h-[34px] rounded bg-white text-[#0047B3] hover:bg-blue-50 disabled:opacity-40"
                        aria-label="Previous component"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="px-2.5 py-1 bg-emerald-600 text-white font-bold rounded">
                        {String(selectedRowIndex + 1).padStart(2, '0')} of{' '}
                        {String(queueRows.length).padStart(2, '0')}
                      </span>
                      <button
                        type="button"
                        disabled={selectedRowIndex >= queueRows.length - 1}
                        onClick={() =>
                          stepToQueueIndex(Math.min(queueRows.length - 1, selectedRowIndex + 1))
                        }
                        className="touch-key px-2 py-1 min-h-[34px] rounded bg-white text-[#0047B3] hover:bg-blue-50 disabled:opacity-40"
                        aria-label="Next component"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                      {queueRows.some((r, idx) => !r.verified && idx !== selectedRowIndex) && (
                        <button
                          type="button"
                          onClick={() => {
                            const nextAfter = queueRows.findIndex(
                              (r, idx) => !r.verified && idx > selectedRowIndex
                            );
                            const nextIdx =
                              nextAfter >= 0
                                ? nextAfter
                                : queueRows.findIndex(
                                    (r, idx) => !r.verified && idx !== selectedRowIndex
                                  );
                            if (nextIdx >= 0) stepToQueueIndex(nextIdx);
                          }}
                          className="touch-key px-2.5 py-1 min-h-[34px] rounded bg-amber-400 hover:bg-amber-300 text-slate-950 font-sans font-semibold text-xs whitespace-nowrap"
                        >
                          Next Pending
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                  <span className="px-2 py-1 bg-white text-[#0047B3] rounded font-bold">
                    WEIGHT INDICATOR
                  </span>
                  <span className="px-2 py-1 bg-white/15 border border-white/25 rounded text-white">
                    {activeScale.category}
                  </span>
                  <span className="px-2 py-1 bg-white/15 border border-white/25 rounded text-white">
                    Unit: {weightUnit}
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {!isFreeWeigh && selectedRow && (
                  <button
                    type="button"
                    disabled={!canOperateScale}
                    onClick={() =>
                      setVerifiedLotKeys((prev) => ({
                        ...prev,
                        [currentRowKey]: !prev[currentRowKey]
                      }))
                    }
                    className={`touch-key inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border rounded disabled:opacity-50 ${
                      isLotVerified
                        ? 'border-emerald-300 bg-emerald-600 text-white'
                        : 'border-white/40 bg-white/15 text-white hover:bg-white/25'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{isLotVerified ? 'Lot Verified' : 'Verify Lot Match'}</span>
                  </button>
                )}

                <div
                  className={`px-3 py-2 text-xs font-mono font-bold border rounded ${
                    targetBatch?.paused ||
                    activeScale.calibrationStatus === 'Out of Tolerance' ||
                    holdActive
                      ? 'border-amber-300 bg-amber-100 text-amber-900'
                      : isOverload
                      ? 'blink-overdose-badge'
                      : inTolerance || (!hasToleranceTarget && liveLinkInfo.status === 'ok')
                      ? 'border-emerald-300 bg-emerald-100 text-emerald-900'
                      : overdoseAlarm
                      ? 'blink-overdose-badge'
                      : underdoseAlarm
                      ? 'blink-underdose-badge'
                      : 'border-white bg-white text-[#0047B3]'
                  }`}
                >
                  {statusText}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="text-lg font-display font-bold text-white">
                {isTargetJobOnHold
                  ? 'Job Order On Hold — Release hold from PC App to resume'
                  : targetBatch?.paused
                  ? 'Weighing Paused — Tap Resume to continue dosing'
                  : !isFreeWeigh && selectedRow
                  ? `Fill ${formatWeight(effectiveTargetKg, weightUnit, 3)} · ${selectedRow.materialName}`
                  : `${activeScale.name} · Free-Weigh Scale Mode`}
              </div>
              {!isFreeWeigh && selectedRow ? (
                <div className="flex flex-wrap items-center gap-2 text-xs text-blue-100 font-mono">
                  <span>Trace: {selectedRow.lotCode}</span>
                  <span aria-hidden="true">·</span>
                  <span>Zone: {activeLot?.storageZone ?? 'Floor'}</span>
                  <span aria-hidden="true">·</span>
                  <span>Tol ±{selectedRow.tolerancePct}%</span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-xs text-blue-100 font-mono">
                  <span>Max {formatWeight(scaleMaxKg, weightUnit, 0)}</span>
                  <span aria-hidden="true">·</span>
                  <span>d = {formatWeight(activeScale.readabilityKg, weightUnit, 3)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{isHardwareScale ? activeScaleCfg?.protocol : 'Built-in / Simulated'}</span>
                </div>
              )}
            </div>
          </div>

          {/* Direct 1-Tap Scale Selector Strip */}
          {showScaleSelector && (
          <div className="px-5 py-3 border-b border-slate-200 bg-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-2">
            {availableScales.map((s) => {
              const isSelected = activeScale.id === s.id;
              const isAuto = autoSelectedScale.id === s.id;
              const isCalOk = s.calibrationStatus === 'Calibrated';
              const sCfg = s.connectionConfig;
              const isHw = Boolean(hasConfiguredScales && sCfg && sCfg.transport !== 'Simulated');
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setAutoScaleEnabled(false);
                    setManualScaleId(s.id);
                  }}
                  className={`touch-key px-3 py-2 rounded border text-left transition-colors ${
                    isSelected
                      ? 'bg-white border-2 border-[#0047B3] text-slate-900 shadow-sm'
                      : 'bg-white/80 border-slate-300 text-slate-700 hover:border-slate-400'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold truncate inline-flex items-center gap-1.5">
                      <Scale className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-[#0047B3]' : 'text-slate-500'}`} />
                      <span className="truncate">{s.name}</span>
                    </span>
                    <span
                      className={`font-mono text-[11px] font-semibold shrink-0 ${
                        isCalOk ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {!hasConfiguredScales
                        ? 'BUILT-IN'
                        : isCalOk
                        ? isAuto && autoScaleEnabled
                          ? 'AUTO · OK'
                          : 'CAL OK'
                        : 'LOCKED'}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 mt-0.5 flex items-center justify-between gap-2">
                    <span>
                      {formatWeightNumber(s.minKg, weightUnit, s.minKg < 1 ? 3 : 0)}–
                      {formatWeight(s.maxKg, weightUnit, 0)} · d=
                      {formatWeight(s.readabilityKg, weightUnit, 3)}
                    </span>
                    {!isTouchscreen && (
                      <span className={isHw ? 'text-[#0047B3] font-semibold' : 'text-slate-500'}>
                        {isHw ? `${sCfg?.host}:${sCfg?.port}` : 'Sim'}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
          )}

          {/* Individual SOP & Process Instruction Strip */}
          {!isFreeWeigh &&
            showSopStrip &&
            selectedRow &&
            (activeSopStep || activeRecipe?.storageInstructions) && (
            <div className="px-5 py-2.5 border-b border-slate-200 bg-blue-50/50 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-800">
                <FileText className="w-3.5 h-3.5 text-[#0047B3] shrink-0" />
                <span className="font-semibold text-[#0047B3]">SOP:</span>
                <span>
                  {activeSopStep
                    ? `${activeSopStep.title} — ${activeSopStep.targetParameters}`
                    : activeRecipe?.storageInstructions}
                </span>
              </div>
              {activeMaterial?.preWeighedBag && (
                <span className="font-mono text-[11px] font-semibold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded">
                  Pre-Weighed Supplier {activeMaterial.packingUnit ?? 'Bag'} (
                  {formatWeight(activeMaterial.bagWeightKg ?? 25, weightUnit, 1)}/
                  {(activeMaterial.packingUnit ?? 'bag').toLowerCase()})
                </span>
              )}
            </div>
          )}

            <div className="p-5 sm:p-6 space-y-5">
              {/* Dual Touchscreen Instrument Display: Left White IND890 Digital Readout + Right Radial Target Gauge */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
                {/* Left: Crisp White IND890-Style Digital Panel + Linear Tolerance/Capacity Bar */}
                <div
                  className={`${showRadialGauge ? 'xl:col-span-7' : 'xl:col-span-12'} h-full border-2 p-5 flex flex-col justify-between gap-4 transition-colors ${
                    overdoseAlarm || isOverload
                      ? 'blink-overdose-panel'
                      : underdoseAlarm
                      ? 'blink-underdose-panel'
                      : alarmActive && inTolerance
                      ? 'border-emerald-500 bg-white'
                      : 'border-slate-300 bg-white'
                  }`}
                >
                  {/* Top Digital Weight Row */}
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-200 pb-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        <span className="font-semibold">
                          {displayedTareKg > 0 ? 'Net Scale Readout' : 'Gross Scale Readout'}
                        </span>
                        <span className="font-mono font-bold px-2 py-0.5 rounded border border-slate-300 bg-slate-100 text-[#0047B3]">
                          {displayedTareKg > 0 ? 'NET' : 'GROSS'}
                        </span>
                        {holdActive && (
                          <span className="font-mono font-bold px-2 py-0.5 rounded border border-amber-400 bg-amber-100 text-amber-900">
                            HOLD
                          </span>
                        )}
                        {hasToleranceTarget && (
                          <span
                            className={`font-mono font-bold px-2 py-0.5 rounded border ${
                              overdoseAlarm
                                ? 'blink-overdose-badge'
                                : underdoseAlarm
                                ? 'blink-underdose-badge'
                                : inTolerance
                                ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                                : 'border-slate-300 bg-slate-100 text-[#0047B3]'
                            }`}
                          >
                            {variancePct >= 0
                              ? `+${variancePct.toFixed(2)}%`
                              : `${variancePct.toFixed(2)}%`}{' '}
                            ({netScaleKg - effectiveTargetKg >= 0 ? '+' : ''}
                            {formatWeight(netScaleKg - effectiveTargetKg, weightUnit, scaleDecimals)})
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
                        {formatWeightNumber(netScaleKg, weightUnit, scaleDecimals)}{' '}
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
                      <div>Gross {formatWeight(displayedGrossKg, weightUnit, scaleDecimals)}</div>
                      <div>Tare {formatWeight(displayedTareKg, weightUnit, scaleDecimals)}</div>
                    </div>
                  </div>

                  {/* IND-Style Metrology Spec Grid */}
                  {!isFreeWeigh && selectedRow ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono bg-slate-50 border border-slate-200 p-3.5">
                      <div className="space-y-1 text-slate-800">
                        <div>
                          <span className="text-slate-500">Product:</span>{' '}
                          <span className="font-semibold text-slate-900">{selectedRow.materialName}</span>
                        </div>
                        <div>
                          <span className="text-slate-500">Lot / COA:</span>{' '}
                          <span className="font-semibold text-slate-900">
                            {selectedRow.lotCode} · {selectedRow.coaNumber}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Last Result:</span>{' '}
                          <span className="font-semibold text-slate-900">
                            {lastVerifiedRow
                              ? formatWeight(
                                  lastVerifiedRow.actualWeighedKg ?? lastVerifiedRow.allocatedKg,
                                  weightUnit,
                                  3
                                )
                              : '—'}
                          </span>
                        </div>
                        {selectedRow.activeContentPct < 100 && (
                          <button
                            type="button"
                            onClick={() => setUsePotencyTarget((v) => !v)}
                            className={`touch-key mt-1 px-2.5 py-1 text-[11px] font-medium rounded border text-left ${
                              usePotencyTarget
                                ? 'bg-[#0047B3] border-[#003380] text-white'
                                : 'bg-white border-slate-300 text-slate-700'
                            }`}
                          >
                            Potency {selectedRow.activeContentPct}% comp (
                            {formatWeight(
                              selectedRow.potencyAdjustedKg ?? selectedRow.allocatedKg,
                              weightUnit,
                              3
                            )}
                            )
                          </button>
                        )}
                      </div>

                      <div className="space-y-1 text-slate-800 sm:text-right">
                        <div>
                          <span className="text-slate-500">Target:</span>{' '}
                          <span className="font-bold text-slate-900">
                            {formatWeight(effectiveTargetKg, weightUnit, 3)}
                          </span>{' '}
                          <span className="text-slate-500">Items: {queueRows.length}</span>
                        </div>
                        <div>
                          <span className="text-slate-500">Min Limit:</span>{' '}
                          <span className="font-semibold text-slate-900">
                            {formatWeight(lowerLimitKg, weightUnit, 3)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Max Limit:</span>{' '}
                          <span className="font-semibold text-slate-900">
                            {formatWeight(upperLimitKg, weightUnit, 3)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Tol +/-:</span>{' '}
                          <span className="font-semibold text-slate-900">
                            {formatWeight(
                              effectiveTargetKg * (selectedRow.tolerancePct / 100),
                              weightUnit,
                              4
                            )}
                          </span>{' '}
                          <span className="text-slate-500">
                            Σ: {formatWeight(totalSumWeighedKg, weightUnit, 3)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono bg-slate-50 border border-slate-200 p-3.5">
                      <div>
                        <div className="text-[11px] font-sans text-slate-500">Gross Weight</div>
                        <div className="font-semibold text-slate-900 mt-0.5">
                          {formatWeight(displayedGrossKg, weightUnit, scaleDecimals)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] font-sans text-slate-500">Tare Offset</div>
                        <div className="font-semibold text-slate-900 mt-0.5">
                          {formatWeight(displayedTareKg, weightUnit, scaleDecimals)}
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
                  )}

                  {/* Bottom Linear Bar: 3-Zone Tolerance Bar OR Scale Load Capacity Bar */}
                  {hasToleranceTarget ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-3 gap-2 text-center font-mono text-xs font-bold">
                        <div
                          className={`py-1.5 px-2 border rounded transition-colors ${
                            underdoseAlarm
                              ? 'blink-underdose-badge'
                              : 'border-slate-300 bg-slate-100 text-slate-400'
                          }`}
                        >
                          {isFreeWeigh ? 'UNDER' : 'UNDERDOSE'} &lt;{' '}
                          {formatWeight(lowerLimitKg, weightUnit, scaleDecimals)}
                        </div>
                        <div
                          className={`py-1.5 px-2 border rounded transition-colors ${
                            alarmActive && inTolerance
                              ? 'border-emerald-700 bg-emerald-600 text-white'
                              : 'border-slate-300 bg-slate-100 text-slate-400'
                          }`}
                        >
                          IN TOLERANCE
                        </div>
                        <div
                          className={`py-1.5 px-2 border rounded transition-colors ${
                            overdoseAlarm
                              ? 'blink-overdose-badge'
                              : 'border-slate-300 bg-slate-100 text-slate-400'
                          }`}
                        >
                          {isFreeWeigh ? 'OVER' : 'OVERDOSE'} &gt;{' '}
                          {formatWeight(upperLimitKg, weightUnit, scaleDecimals)}
                        </div>
                      </div>

                      <div className="relative h-8 bg-slate-200 border border-slate-300 overflow-hidden">
                        {underdoseAlarm && (
                          <div
                            className="absolute top-0 bottom-0 left-0 bg-amber-400/35 blink-alarm-indicator"
                            style={{ width: '30%' }}
                          />
                        )}
                        <div
                          className="absolute top-0 bottom-0 bg-emerald-100 border-x-2 border-emerald-600"
                          style={{ left: '30%', width: '40%' }}
                        />
                        {overdoseAlarm && (
                          <div
                            className="absolute top-0 bottom-0 right-0 bg-red-500/35 blink-alarm-indicator"
                            style={{ left: '70%' }}
                          />
                        )}
                        <div className="absolute top-0 bottom-0 left-1/2 w-0.5 bg-slate-900" />
                        <div
                          className={`absolute top-0 bottom-0 w-3 transition-all duration-150 ${
                            inTolerance
                              ? 'bg-emerald-600'
                              : isOverdose
                              ? `bg-red-600 ${overdoseAlarm ? 'blink-alarm-indicator' : ''}`
                              : `bg-amber-600 ${underdoseAlarm ? 'blink-alarm-indicator' : ''}`
                          }`}
                          style={{ left: `calc(${gaugePct}% - 6px)` }}
                        />
                      </div>

                      {overdoseAlarm && !isFreeWeigh && (
                        <div className="text-xs font-mono font-bold text-red-700">
                          OVERDOSE: Remove {formatWeight(netScaleKg - upperLimitKg, weightUnit, 3)} to re-enter tolerance
                        </div>
                      )}
                      {underdoseAlarm && !isFreeWeigh && (
                        <div className="text-xs font-mono font-bold text-amber-800">
                          UNDERDOSE: Add {formatWeight(lowerLimitKg - netScaleKg, weightUnit, 3)} to reach min tolerance
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-mono text-slate-600">
                        <span>Scale Load Capacity</span>
                        <span>
                          {formatWeight(displayedGrossKg, weightUnit, scaleDecimals)} /{' '}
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

                {/* Right: Circular Radial Target OR Capacity Dial */}
                {showRadialGauge && (
                  <div className="xl:col-span-5 flex flex-col">
                    {!isFreeWeigh && selectedRow ? (
                      <RadialTargetGauge
                        targetKg={effectiveTargetKg}
                        actualKg={netScaleKg}
                        lowerLimitKg={lowerLimitKg}
                        upperLimitKg={upperLimitKg}
                        tolerancePct={selectedRow.tolerancePct}
                        inTolerance={inTolerance}
                        isOverdose={isOverdose}
                        isUnderdose={isUnderdose}
                        overdoseAlarm={overdoseAlarm}
                        underdoseAlarm={underdoseAlarm}
                        sku={selectedRow.sku}
                        materialName={selectedRow.materialName}
                        stage={selectedRow.stage}
                        scaleCategory={activeScale.category}
                        weightUnit={weightUnit}
                      />
                    ) : checkWeighEnabled && effectiveTargetKg > 0 ? (
                      <RadialTargetGauge
                        targetKg={effectiveTargetKg}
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
                        stage="Free-Weigh Scale"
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

              {/* Ergonomic Operator Touch Controls */}
              {editable && !canWeigh && (
                <div className="p-4 border border-slate-300 bg-slate-50 text-xs text-slate-700">
                  Scale dosing and weight confirmation are read-only for{' '}
                  <span className="font-semibold text-slate-900">{activeUser.role}</span>. Switch to an Operator, Supervisor, or Administrator to weigh ingredients.
                </div>
              )}
              {canOperateScale && (
                <div className="space-y-4">
                  {/* Standalone Scale Hardware Link Status & Live Read Bar (Hidden for simulated scales on Touchscreen) */}
                  {(!isTouchscreen || isHardwareScale) && (
                    <div className="space-y-2">
                      <div className="px-3.5 py-2 border border-slate-300 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs min-w-0 flex-1">
                          <Network className="w-4 h-4 text-[#0047B3] shrink-0" />
                          <div className="truncate min-w-0">
                            <span className="font-semibold text-slate-900">
                              {isTouchscreen
                                ? activeScale?.name ?? 'Connected Scale'
                                : activeScaleCfg?.transport ?? 'Simulated'}
                            </span>
                            {!isTouchscreen && (
                              <span className="font-mono text-[11px] text-slate-600 ml-2">
                                {isHardwareScale
                                  ? `${activeScaleCfg?.host}:${activeScaleCfg?.port} · ${activeScaleCfg?.protocol}`
                                  : `Protocol Ready: ${activeScaleCfg?.protocol ?? 'Simulated Load Cell'}`}
                              </span>
                            )}
                          </div>
                        </div>

                        {isHardwareScale && (
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={readingHardware || Boolean(targetBatch?.paused)}
                              onClick={handleReadHardwareOnce}
                              className="touch-key px-3 py-1.5 text-xs font-semibold bg-white hover:bg-slate-100 border border-slate-300 rounded text-slate-800 disabled:opacity-40"
                            >
                              {readingHardware ? 'Reading...' : 'Read Scale'}
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(targetBatch?.paused)}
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
                          {!isTouchscreen && <span>{liveLinkInfo.latencyMs} ms</span>}
                        </div>
                      )}
                      {liveLinkInfo.status === 'error' && liveLinkInfo.message && (
                        <div className="p-2 rounded border border-red-300 bg-red-50 text-[11px] font-mono text-red-800">
                          Scale Link Error: {liveLinkInfo.message}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Job Order Total Weight & Live Accumulation Bar (Batch Weighing Only) */}
                  {!isFreeWeigh && targetBatch && selectedRow && showJobOrderProgress && (
                    <div className="bg-white border border-slate-300 p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-semibold text-slate-900">
                            {activeJobOrder
                              ? `Job Order ${activeJobOrder.jobNumber}`
                              : `Batch ${targetBatch.batchNumber}`}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">
                            ({jobOrderBatches.length} batch{jobOrderBatches.length === 1 ? '' : 'es'})
                          </span>
                        </div>
                        <div className="text-xs font-mono tabular-nums text-slate-700">
                          <span className="text-slate-500">Job Target:</span>{' '}
                          <span className="font-bold text-slate-900">
                            {formatWeight(jobOrderTargetKg, weightUnit, 2)}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                        <div>
                          <div className="text-[11px] font-sans text-slate-500">Accumulated</div>
                          <div
                            className={`text-sm font-bold ${
                              liveProjectedAccumulatedKg >= jobOrderTargetKg
                                ? 'text-emerald-700'
                                : 'text-[#0047B3]'
                            }`}
                          >
                            {formatWeight(liveProjectedAccumulatedKg, weightUnit, 3)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-sans text-slate-500">Confirmed</div>
                          <div className="text-sm font-semibold text-slate-800">
                            {formatWeight(confirmedJobWeighedKg, weightUnit, 3)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] font-sans text-slate-500">
                            {jobOverTargetKg > 0 ? 'Over Target' : 'Remaining'}
                          </div>
                          <div
                            className={`text-sm font-semibold ${
                              jobOverTargetKg > 0
                                ? 'text-amber-700'
                                : jobRemainingKg === 0
                                ? 'text-emerald-700'
                                : 'text-slate-800'
                            }`}
                          >
                            {jobOverTargetKg > 0
                              ? `+${formatWeight(jobOverTargetKg, weightUnit, 3)}`
                              : formatWeight(jobRemainingKg, weightUnit, 3)}
                          </div>
                        </div>
                      </div>

                      <div className="relative h-7 w-full bg-slate-200 rounded-sm overflow-hidden border border-slate-300">
                        <div
                          className={`absolute top-0 bottom-0 left-0 transition-all duration-150 ${
                            confirmedJobWeighedKg >= jobOrderTargetKg
                              ? 'bg-emerald-600'
                              : 'bg-[#0047B3]'
                          }`}
                          style={{ width: `${jobConfirmedPct}%` }}
                        />
                        {jobLiveTotalPct > jobConfirmedPct && (
                          <div
                            className="absolute top-0 bottom-0 bg-sky-400 transition-all duration-150"
                            style={{
                              left: `${jobConfirmedPct}%`,
                              width: `${Math.max(0, jobLiveTotalPct - jobConfirmedPct)}%`
                            }}
                          />
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600">
                        <span>
                          {jobProgressRawPct.toFixed(1)}% of Job Order Target
                          {!selectedRow.verified && netScaleKg > 0
                            ? ` (incl. +${formatWeight(netScaleKg, weightUnit, 3)} on scale)`
                            : ''}
                        </span>
                        <span>
                          Batch {targetBatch.batchNumber}: {formatWeight(totalSumWeighedKg, weightUnit, 3)} /{' '}
                          {formatWeight(targetBatch.targetBatchSizeKg, weightUnit, 2)}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Check-Weigh Target Strip (Free-Weigh / Standalone Scale Mode) */}
                  {isFreeWeigh && (
                    <div className="p-3.5 border border-slate-300 bg-slate-50 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <button
                        type="button"
                        onClick={() => setCheckWeighEnabled((v) => !v)}
                        className={`touch-key inline-flex items-center gap-2 px-3.5 py-2 font-semibold rounded border ${
                          checkWeighEnabled
                            ? 'bg-[#0047B3] border-[#003380] text-white'
                            : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                        }`}
                      >
                        <Target className="w-4 h-4 shrink-0" />
                        <span>Check-Weigh Target: {checkWeighEnabled ? 'ON' : 'OFF'}</span>
                      </button>

                      {checkWeighEnabled && (
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="text-slate-700 font-medium">
                            Target ({weightUnit}):
                          </label>
                          <input
                            type="number"
                            min="0.001"
                            step={weightUnit === 'g' ? '1' : '0.1'}
                            value={targetWeightInput}
                            onChange={(e) => setTargetWeightInput(e.target.value)}
                            className="touch-key w-28 px-2.5 py-1.5 font-mono text-xs bg-white border border-slate-300 rounded text-slate-900"
                          />
                          <label className="text-slate-700 font-medium ml-1">Tol:</label>
                          <select
                            value={tolerancePct}
                            onChange={(e) => setTolerancePct(Number(e.target.value))}
                            className="touch-key px-2.5 py-1.5 font-mono text-xs bg-white border border-slate-300 rounded text-slate-900"
                          >
                            {[0.5, 1, 2, 5].map((pct) => (
                              <option key={pct} value={pct}>
                                ±{pct}%
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Essential Scale Function Keys (Always available even when dosing slider/keypad are hidden) */}
                  <div className="p-3 border border-slate-300 bg-slate-50 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={Boolean(targetBatch?.paused)}
                      onClick={handleScaleZero}
                      className="touch-key inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold bg-white hover:bg-slate-100 border border-slate-300 rounded text-slate-800 disabled:opacity-40 whitespace-nowrap"
                    >
                      <svg
                        viewBox="0 0 26 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="w-5 h-3.5 shrink-0 text-slate-700"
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
                      disabled={Boolean(targetBatch?.paused)}
                      onClick={handleScaleTare}
                      className="touch-key inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold bg-white hover:bg-slate-100 border border-slate-300 rounded text-slate-800 disabled:opacity-40 whitespace-nowrap"
                    >
                      <svg
                        viewBox="0 0 26 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="w-5 h-3.5 shrink-0 text-slate-700"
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
                      disabled={tareOffsetKg <= 0 || Boolean(targetBatch?.paused)}
                      onClick={handleClearTare}
                      className="touch-key inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold bg-white hover:bg-slate-100 border border-slate-300 rounded text-slate-800 disabled:opacity-40 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Clear Tare</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleHold}
                      className={`touch-key inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold rounded border whitespace-nowrap ${
                        holdActive
                          ? 'bg-amber-600 border-amber-700 text-white'
                          : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
                      }`}
                    >
                      {holdActive ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                      <span>{holdActive ? 'Release Hold' : 'Hold Display'}</span>
                    </button>

                    {!isFreeWeigh && targetBatch && selectedRow ? (
                      <>
                        <button
                          type="button"
                          disabled={targetBatch.paused}
                          onClick={() => {
                            setHoldActive(false);
                            setHeldSnapshot(null);
                            setScaleGrossKg(effectiveTargetKg + tareOffsetKg);
                            setHasWeightActivity(true);
                          }}
                          className="touch-key px-3.5 py-2.5 text-xs font-semibold bg-blue-50 hover:bg-blue-100 border border-[#0047B3]/40 rounded text-[#0047B3] disabled:opacity-40 whitespace-nowrap"
                        >
                          Auto-Target
                        </button>
                        <button
                          type="button"
                          disabled={saving || isTargetJobOnHold}
                          onClick={handleTogglePause}
                          className={`touch-key inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border rounded whitespace-nowrap disabled:opacity-50 ${
                            isTargetJobOnHold
                              ? 'bg-red-100 border-red-400 text-red-800'
                              : targetBatch.paused
                              ? 'bg-amber-600 border-amber-700 text-white'
                              : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
                          }`}
                        >
                          {isTargetJobOnHold ? (
                            <Lock className="w-4 h-4" />
                          ) : targetBatch.paused ? (
                            <Play className="w-4 h-4" />
                          ) : (
                            <Pause className="w-4 h-4" />
                          )}
                          <span>
                            {isTargetJobOnHold
                              ? 'On Hold'
                              : targetBatch.paused
                              ? 'Resume'
                              : 'Pause'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={
                            targetBatch.paused ||
                            saving ||
                            !(netScaleKg > 0 && netScaleKg < selectedRow.allocatedKg)
                          }
                          onClick={() => setShowPartialPanel((v) => !v)}
                          className="touch-key inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold bg-white hover:bg-blue-50 border border-slate-300 rounded text-[#0047B3] disabled:opacity-35 whitespace-nowrap"
                        >
                          <Split className="w-4 h-4" />
                          <span>Partial Split Lot</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={handlePrintFreeWeighTicket}
                        className="touch-key inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-[#0047B3] hover:bg-[#003380] border border-[#003380] rounded text-white whitespace-nowrap ml-auto"
                      >
                        <Printer className="w-4 h-4" />
                        <span>Print Ticket</span>
                      </button>
                    )}
                  </div>

                  {/* Optional Load Cell Dosing Slider + Manual Touch Numpad */}
                  {(showLoadCellControls || showManualKeypad) && (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                      {showLoadCellControls && (
                        <div
                          className={`${
                            showManualKeypad ? 'lg:col-span-7' : 'lg:col-span-12'
                          } flex flex-col justify-between gap-3 border border-slate-300 bg-slate-50 p-4`}
                        >
                          <div className="space-y-3">
                            <div className="flex items-center justify-between text-xs text-slate-600">
                              <span className="font-medium">Load Cell Dosing Control</span>
                              <span className="font-mono font-semibold text-slate-800">
                                Readability d = {formatWeight(activeScale?.readabilityKg ?? 0.005, weightUnit, 3)}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={
                                effectiveTargetKg > 0
                                  ? Math.max(5, Math.round(effectiveTargetKg * 1.25 * 100) / 100)
                                  : Math.max(10, Math.min(250, scaleMaxKg))
                              }
                              step={activeScale?.readabilityKg ?? 0.005}
                              value={scaleGrossKg}
                              disabled={Boolean(targetBatch?.paused)}
                              onChange={(e) => {
                                setHoldActive(false);
                                setHeldSnapshot(null);
                                setScaleGrossKg(Number(e.target.value));
                                setHasWeightActivity(true);
                              }}
                              className="w-full h-3 accent-[#0047B3] cursor-pointer"
                            />

                            <div className="grid grid-cols-3 gap-2 text-xs font-mono">
                              {stepDeltas.map((delta) => (
                                <button
                                  key={delta}
                                  type="button"
                                  disabled={Boolean(targetBatch?.paused)}
                                  onClick={() => {
                                    setHoldActive(false);
                                    setHeldSnapshot(null);
                                    setScaleGrossKg((prev) =>
                                      Math.max(0, Math.round((prev + delta) * 1000) / 1000)
                                    );
                                    setHasWeightActivity(true);
                                  }}
                                  className="touch-key py-3 bg-white hover:bg-blue-50 border border-slate-300 rounded text-slate-900 font-semibold disabled:opacity-40"
                                >
                                  {delta > 0
                                    ? `+${formatWeight(delta, weightUnit, 3)}`
                                    : formatWeight(delta, weightUnit, 3)}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}

                      {showManualKeypad && (
                        <div
                          className={`${
                            showLoadCellControls ? 'lg:col-span-5' : 'lg:col-span-12'
                          } border border-slate-300 bg-slate-50 p-4 flex flex-col justify-between gap-2.5`}
                        >
                          <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white border border-slate-300 rounded">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`text-[11px] font-mono font-semibold ${
                                  keypadLocked ? 'text-amber-700' : 'text-slate-500'
                                }`}
                              >
                                {keypadLocked ? 'KEYPAD LOCKED' : `KEYPAD ${weightUnit.toUpperCase()}`}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`font-mono tabular-nums text-lg font-bold ${
                                  keypadLocked ? 'text-slate-400' : 'text-[#0047B3]'
                                }`}
                              >
                                {keypadLocked
                                  ? '—'
                                  : keypadBuffer || formatWeightNumber(netScaleKg, weightUnit, 3)}
                              </span>
                              <button
                                type="button"
                                onClick={toggleKeypadLock}
                                title={
                                  keypadLocked
                                    ? 'Unlock manual keypad entry'
                                    : 'Lock keypad to require live scale weighing'
                                }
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

                          {keypadLocked && (
                            <div className="px-2.5 py-1.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-300 rounded flex items-center gap-1.5">
                              <Lock className="w-3.5 h-3.5 shrink-0" />
                              <span>Manual number entry locked. Weigh material on scale.</span>
                            </div>
                          )}

                          <div className="grid grid-cols-3 gap-2 font-mono text-sm font-semibold">
                            {['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', 'BACK'].map((k) => (
                              <button
                                key={k}
                                type="button"
                                disabled={Boolean(targetBatch?.paused) || keypadLocked}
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
                              disabled={Boolean(targetBatch?.paused) || keypadLocked}
                              onClick={() => handleKeypadPress('CLR')}
                              className="touch-key py-2.5 bg-white hover:bg-slate-100 border border-slate-300 rounded text-slate-700 disabled:opacity-40"
                            >
                              Clear
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(targetBatch?.paused) || keypadLocked || !keypadBuffer}
                              onClick={() => handleKeypadPress('APPLY')}
                              className="touch-key py-2.5 bg-[#0047B3] hover:bg-[#003994] border border-[#003380] rounded text-white disabled:opacity-40"
                            >
                              Apply Weight
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Operator Comment + Primary Confirm / Pre-Weighed Bag Bar (Batch Mode) */}
              {!isFreeWeigh && targetBatch && selectedRow && canOperateScale && (
                <div className="space-y-3">
                  {showOperatorNotes && (
                    <div className="flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-slate-500 shrink-0" />
                      <input
                        type="text"
                        value={operatorNote}
                        onChange={(e) => setOperatorNote(e.target.value)}
                        placeholder="Optional operator comment for BMR & Recall Log (e.g., seal checked, free-flowing)..."
                        className="touch-key flex-1 px-3 py-2 text-xs border border-slate-300 rounded bg-white text-slate-900 placeholder:text-slate-400"
                      />
                    </div>
                  )}

                  {/* Auto-Detected Full-Pack Check-Off & Balance Guidance */}
                  {!isFreeWeigh && targetBatch && selectedRow && !selectedRow.verified && (
                    selectedPackInfo ? (
                      selectedPackInfo.breakdown?.hasFullPacks ? (
                        <div className="p-3.5 rounded border-2 border-[#0047B3]/35 bg-blue-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-1 text-xs min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-900">
                                Auto-Detected Packing: {selectedPackInfo.packSizeLabel}
                              </span>
                              <span className="font-mono font-bold px-2 py-0.5 rounded bg-white border border-[#0047B3]/30 text-[#0047B3] tabular-nums">
                                {selectedPackInfo.confirmedFullPacks} / {selectedPackInfo.totalPlannedPacks} {selectedPackInfo.unitLabel}{selectedPackInfo.totalPlannedPacks === 1 ? '' : 's'}
                              </span>
                            </div>
                            <div className="text-slate-700 font-mono tabular-nums">
                              {selectedPackInfo.breakdown.fullPacks} × {formatWeight(selectedPackInfo.breakdown.packSizeKg, weightUnit, 2)} {selectedPackInfo.unitLabel} remaining
                              {selectedPackInfo.breakdown.remainderKg > 0
                                ? ` + ${formatWeight(selectedPackInfo.breakdown.remainderKg, weightUnit, 2)} balance to weigh on scale`
                                : ' (exact full packs — no balance weigh needed)'}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={saving || targetBatch.paused}
                            onClick={() => void handleConfirmFullPack()}
                            className="touch-key min-h-[52px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold bg-[#0047B3] hover:bg-[#003380] border border-[#003380] text-white rounded disabled:opacity-40 shadow-sm whitespace-nowrap shrink-0"
                          >
                            <PackageCheck className="w-5 h-5" />
                            <span>
                              Confirm 1 × {formatWeight(selectedPackInfo.breakdown.packSizeKg, weightUnit, 2)} {selectedPackInfo.unitLabel} (
                              {selectedPackInfo.confirmedFullPacks + 1}/{selectedPackInfo.totalPlannedPacks})
                            </span>
                          </button>
                        </div>
                      ) : (
                        <div className="px-4 py-2.5 rounded border border-emerald-300 bg-emerald-50 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
                          <span className="inline-flex items-center gap-2 font-semibold">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>
                              All {selectedPackInfo.confirmedFullPacks} × {selectedPackInfo.packSizeLabel ?? selectedPackInfo.unitLabel} confirmed ({formatWeight(selectedPackInfo.confirmedFullPackKg, weightUnit, 2)})
                            </span>
                          </span>
                          <span className="font-mono font-semibold text-emerald-800">
                            Weigh balance {formatWeight(selectedRow.allocatedKg, weightUnit, 3)} on {activeScale?.name}
                          </span>
                        </div>
                      )
                    ) : (
                      activeMaterial &&
                      activeMaterial.packingUnit !== 'Bulk' &&
                      (!activeMaterial.bagWeightKg || activeMaterial.bagWeightKg <= 0) &&
                      selectedRow.allocatedKg >= 10 && (
                        <div className="px-3.5 py-2 rounded border border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                          No packing size set for <span className="font-semibold text-slate-800">{activeMaterial.name}</span>. Set its Packing Size (e.g. 25 kg or 50 kg per bag) in Inventory to enable full-pack check-off buttons.
                        </div>
                      )
                    )
                  )}

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <button
                      type="button"
                      disabled={
                        saving ||
                        targetBatch.paused ||
                        activeScale?.calibrationStatus === 'Out of Tolerance'
                      }
                      onClick={() => void handleConfirmWeight(false)}
                      className="touch-key flex-1 min-h-[60px] inline-flex items-center justify-center gap-2.5 px-6 py-4 text-base font-semibold bg-[#059669] hover:bg-[#047857] border border-emerald-700 text-white rounded disabled:opacity-40 shadow-sm"
                    >
                      <Check className="w-5 h-5" />
                      <span>
                        {saving
                          ? 'Recording Weight...'
                          : autoAcceptCountdown !== null
                          ? `Auto-Accepting ${formatWeight(netScaleKg, weightUnit, 3)} (${autoAcceptCountdown.toFixed(1)}s)...`
                          : selectedRow.verified
                          ? `Update Weight · Confirm ${formatWeight(netScaleKg, weightUnit, 3)}`
                          : `OK · Confirm ${formatWeight(netScaleKg, weightUnit, 3)} & Advance`}
                      </span>
                    </button>

                    {selectedRow.verified && (
                      <button
                        type="button"
                        disabled={saving || targetBatch.paused}
                        onClick={() => openReweighPrompt(selectedRow, 'reset')}
                        title="Enter password to clear accidental weight and re-weigh this component from zero"
                        className="touch-key min-h-[60px] inline-flex items-center justify-center gap-2 px-4 py-3 text-xs font-semibold bg-amber-50 hover:bg-amber-100 border-2 border-amber-500 text-amber-900 rounded disabled:opacity-40 whitespace-nowrap"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>Re-weigh</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={saving || targetBatch.paused}
                      onClick={() => void handleConfirmWeight(true)}
                      title="Verify pre-weighed bag/drum by COA & label weight without scale capture"
                      className="touch-key min-h-[60px] inline-flex items-center justify-center gap-2 px-4 py-3 text-xs font-semibold bg-white hover:bg-blue-50 border-2 border-[#0047B3] text-[#0047B3] rounded disabled:opacity-40 whitespace-nowrap"
                    >
                      <PackageCheck className="w-4 h-4" />
                      <span>Pre-Weighed Bag ({formatWeight(selectedRow.allocatedKg, weightUnit, 2)})</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Partial Weighing Lot Split Drawer */}
              {!isFreeWeigh && targetBatch && selectedRow && showPartialPanel && canOperateScale && (
                <div className="p-4 bg-blue-50 border border-[#0047B3]/40 space-y-3 text-xs">
                  <div className="font-semibold text-[#0047B3]">
                    Partial Weighing Split: {formatWeight(netScaleKg, weightUnit, 3)} on {selectedRow.lotCode}
                  </div>
                  <p className="text-slate-700">
                    Remaining {formatWeight(selectedRow.allocatedKg - netScaleKg, weightUnit, 3)} will be transferred to
                    another Released FEFO lot:
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={nextLotId}
                      onChange={(e) => setNextLotId(e.target.value)}
                      className="touch-key flex-1 min-w-[220px] px-3 py-2 bg-white border border-slate-300 rounded text-slate-900 font-mono"
                    >
                      <option value="">Auto-select next FEFO Released lot (or split bag)</option>
                      {otherReleasedLots.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.lotCode} (Free {formatWeight(l.qtyAvailableKg - l.qtyReservedKg, weightUnit, 2)} · exp {l.expiryDate})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handlePartialWeigh}
                      className="touch-key px-4 py-2 bg-[#0047B3] hover:bg-[#003994] text-white font-semibold rounded"
                    >
                      Confirm Partial &amp; Split Remainder
                    </button>
                  </div>
                </div>
              )}

              {/* Overdosage Recalculation Alert + Second Signature */}
              {!isFreeWeigh && targetBatch && selectedRow && isOverdose && canOperateScale && (
                <div className="p-4 bg-red-50 border-2 border-red-500 space-y-3 text-xs">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5 blink-alarm-indicator" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 font-mono font-bold border rounded blink-overdose-badge">
                          OVERDOSE ALARM
                        </span>
                        <span className="font-semibold text-red-900">
                          +{variancePct.toFixed(2)}% above upper tolerance limit
                        </span>
                      </div>
                      <p className="text-red-800 mt-1">
                        {isTouchscreen ? (
                          <>
                            Remove{' '}
                            <span className="font-mono font-bold">
                              {formatWeight(netScaleKg - upperLimitKg, weightUnit, 3)}
                            </span>{' '}
                            to return within tolerance, or notify a Supervisor to recalculate in the PC App.
                          </>
                        ) : (
                          <>
                            Proportionally recalculate all remaining unweighed ingredients in{' '}
                            {targetBatch.batchNumber} to preserve formula ratios. Regulated mode requires Supervisor, QA Officer, or Administrator authorization and a Second Signature.
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                  {!isTouchscreen &&
                    (canOverdoseRecalc ? (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <UserCheck className="w-4 h-4 text-red-700" />
                        <select
                          value={secondSignerName}
                          onChange={(e) => {
                            const u = db.users.find((x) => x.name === e.target.value);
                            setSecondSignerName(e.target.value);
                            if (u) setSecondSignerRole(u.role);
                          }}
                          className="touch-key px-3 py-2 bg-white border border-red-300 rounded text-slate-900"
                        >
                          {availableVerifiers.map((u) => (
                            <option key={u.id} value={u.name}>
                              2nd Sig: {u.name} ({u.role})
                            </option>
                          ))}
                        </select>
                        <input
                          type="password"
                          value={secondSignerPassword}
                          onChange={(e) => setSecondSignerPassword(e.target.value)}
                          placeholder="2nd signer PIN"
                          className="touch-key px-3 py-2 bg-white border border-red-300 rounded text-slate-900 font-mono w-36"
                        />
                        <button
                          type="button"
                          disabled={saving || !secondSignerPassword.trim()}
                          onClick={handleOverdoseRecalc}
                          className="touch-key inline-flex items-center gap-1.5 px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-semibold rounded disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Recalculate Entire Recipe</span>
                        </button>
                      </div>
                    ) : (
                      <div className="px-3 py-2 bg-white border border-red-300 rounded text-red-800 font-medium">
                        Overdosage recalculation requires Supervisor, QA Officer, or Administrator role. Lock terminal and sign in with an authorized account to approve.
                      </div>
                    ))}
                </div>
              )}

              {/* GHS Safety Symbols & Operator Text */}
              {!isFreeWeigh && (activeGhs.length > 0 || activeMaterial?.ghsSafetyText) && (
                <div className="p-3 bg-white text-slate-900 border border-slate-300 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    {activeGhs.map((hz) => (
                      <GhsDiamondIcon key={hz} hazard={hz} />
                    ))}
                    {activeMaterial?.ghsSafetyText && (
                      <span className="text-slate-700 font-medium">{activeMaterial.ghsSafetyText}</span>
                    )}
                  </div>
                </div>
              )}
            </div>
        </div>

        {/* Bottom Touch Queue of Weigh Steps */}
        {showComponentQueue && !isFreeWeigh && targetBatch && queueRows.length > 0 && (
        <div className="w-full border border-slate-300 bg-white">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-100">
            <div>
              <h3 className="text-sm font-display font-semibold text-slate-900">
                {weighMode === 'horizontal'
                  ? 'Campaign Weighing Queue'
                  : weighMode === 'chaotic'
                  ? 'Chaotic Mode (Pick Any Order)'
                  : 'Component Weigh Queue'}
              </h3>
              <p className="text-xs text-slate-600 font-mono tabular-nums">
                {groupedQueueCards.filter((g) => g.allVerified).length} / {groupedQueueCards.length} ingredients verified
                {targetBatch.jobNumber ? ` · Ordered by ${targetBatch.jobNumber}` : ''}
              </p>
            </div>
            {(targetBatch.overdosageRecalculated || targetBatch.linearResizeApplied) && (
              <span className="font-mono text-xs text-amber-700 font-semibold">
                {targetBatch.linearResizeApplied ? 'Resized' : 'Recalc'} ×{targetBatch.recalcFactor}
              </span>
            )}
          </div>

          <ul className="p-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 max-h-[460px] overflow-y-auto">
            {groupedQueueCards.map((card, idx) => {
              const row = card.primaryRow;
              const rowKey = getRowKey(row);
              const isSelected = card.rows.some((r) => getRowKey(r) === currentRowKey);
              const targetForScale = card.allVerified ? card.totalAllocatedKg : row.allocatedKg;
              const matchedScale =
                db.scales.find((s) => targetForScale >= s.minKg && targetForScale <= s.maxKg) ??
                db.scales[db.scales.length - 1];
              const scaleBadgeLabel =
                matchedScale?.category === 'Micro Balance'
                  ? 'Fine Scales'
                  : matchedScale?.category === 'Floor Scale'
                  ? 'Bulk Scales'
                  : 'Bench Scales';
              const headerBg =
                matchedScale?.category === 'Micro Balance'
                  ? 'bg-[#0047B3] text-white'
                  : matchedScale?.category === 'Floor Scale'
                  ? 'bg-[#0F766E] text-white'
                  : 'bg-[#6D28D9] text-white';
              const weighedVal = card.allVerified
                ? card.verifiedWeighedKg
                : isSelected
                ? Math.round((card.verifiedWeighedKg + netScaleKg) * 1000) / 1000
                : card.verifiedWeighedKg;
              const remainingVal = Math.max(
                0,
                Math.round((card.totalAllocatedKg - weighedVal) * 1000) / 1000
              );

              const rowMat = db.materials.find((m) => m.id === row.materialId);
              const rowAlloc = targetBatch.allocations.find((a) => a.materialId === row.materialId);
              const rowConfirmedPacks = rowAlloc
                ? rowAlloc.lotsUsed.filter((l) => l.verified && l.scaleId === 'FULL-PACK').length
                : 0;
              const rowPackBreakdown = !card.allVerified
                ? computePackBreakdown(row.allocatedKg, rowMat?.bagWeightKg, rowMat?.packingUnit)
                : null;
              const rowTotalPacks = rowConfirmedPacks + (rowPackBreakdown?.fullPacks ?? 0);
              const lotSummary =
                card.distinctLots.length > 1
                  ? `${card.distinctLots[0]} (+${card.distinctLots.length - 1} lot${card.distinctLots.length - 1 === 1 ? '' : 's'})`
                  : row.lotCode;
              const packUnitLabel =
                rowPackBreakdown?.unitLabel ?? rowMat?.packingUnit ?? 'Bag';

              return (
                <li
                  key={card.groupKey}
                  className={`border rounded overflow-hidden flex flex-col justify-between transition-colors ${
                    isSelected
                      ? 'border-2 border-[#0047B3] bg-blue-50/70 shadow-sm'
                      : 'border-slate-300 bg-white hover:border-slate-400'
                  }`}
                >
                  {/* Scale-Category Color-Coded Strip (Reference 2) */}
                  <div className={`px-3 py-1 text-[11px] font-semibold flex items-center justify-between gap-2 ${headerBg}`}>
                    <span className="truncate">
                      {scaleBadgeLabel}
                      {!card.allVerified && rowPackBreakdown?.hasFullPacks
                        ? ` · ${rowPackBreakdown.fullPacks}×${formatWeight(rowPackBreakdown.packSizeKg, weightUnit, 0)}`
                        : rowConfirmedPacks > 0 && !card.allVerified
                        ? ` · ${rowConfirmedPacks} ${packUnitLabel} done`
                        : ''}
                    </span>
                    <span className="font-mono shrink-0">
                      #{row.joSeq ?? idx + 1} · {row.sku}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedKey(rowKey)}
                    className="touch-key p-3 text-left flex-1 flex flex-col justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-sm text-slate-900 truncate">
                        {row.materialName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-600 mt-0.5">
                        {lotSummary}
                        {weighMode === 'horizontal' ? ` · ${row.batchNumber}` : ''}
                        {isSelected ? ' · ACTIVE' : ''}
                      </div>
                      {!card.allVerified && rowPackBreakdown?.hasFullPacks ? (
                        <div className="font-mono text-[11px] font-semibold text-[#0047B3] mt-1">
                          {rowConfirmedPacks > 0 ? `${rowConfirmedPacks}/${rowTotalPacks} done · ` : ''}
                          {rowPackBreakdown.fullPacks} × {formatWeight(rowPackBreakdown.packSizeKg, weightUnit, 1)} {rowPackBreakdown.unitLabel}
                          {rowPackBreakdown.remainderKg > 0 ? ` + ${formatWeight(rowPackBreakdown.remainderKg, weightUnit, 2)} bal` : ''}
                        </div>
                      ) : !card.allVerified && rowConfirmedPacks > 0 ? (
                        <div className="font-mono text-[11px] font-semibold text-emerald-700 mt-1">
                          {rowConfirmedPacks}/{rowConfirmedPacks} {packUnitLabel} done · Weigh {formatWeight(row.allocatedKg, weightUnit, 2)} bal
                        </div>
                      ) : null}
                    </div>
                  </button>

                  {/* Bottom Weight & Remaining Footer Strip */}
                  <div
                    className={`px-3 py-2 text-[11px] font-mono tabular-nums flex items-center justify-between gap-2 border-t ${
                      card.allVerified
                        ? 'bg-emerald-600 border-emerald-700 text-white'
                        : isSelected
                        ? 'bg-[#0047B3]/10 border-[#0047B3]/25 text-slate-900'
                        : 'bg-slate-100 border-slate-200 text-slate-700'
                    }`}
                  >
                    <div className="min-w-0">
                      <div>
                        Weight: {formatWeightNumber(weighedVal, weightUnit, 3)} /{' '}
                        {formatWeight(card.totalAllocatedKg, weightUnit, 3)}
                      </div>
                      <div className={card.allVerified ? 'text-emerald-100' : 'text-slate-600'}>
                        Remaining: {formatWeight(remainingVal, weightUnit, 3)}
                      </div>
                    </div>
                    {card.allVerified ? (
                      <button
                        type="button"
                        onClick={() =>
                          handlePrintWeighLabel({
                            ...row,
                            allocatedKg: card.totalAllocatedKg,
                            actualWeighedKg: card.verifiedWeighedKg,
                            verified: true
                          })
                        }
                        className="touch-key inline-flex items-center gap-1 px-2.5 py-1 min-h-[34px] text-[11px] font-semibold bg-white border border-emerald-800 rounded text-emerald-800 hover:bg-emerald-50 whitespace-nowrap shrink-0"
                      >
                        <Printer className="w-3 h-3" />
                        <span>Label</span>
                      </button>
                    ) : canOperateScale && rowPackBreakdown?.hasFullPacks ? (
                      <button
                        type="button"
                        disabled={saving || targetBatch.paused}
                        onClick={() => void handleConfirmFullPack(row)}
                        className="touch-key inline-flex items-center gap-1 px-2.5 py-1 min-h-[34px] text-[11px] font-semibold bg-[#0047B3] hover:bg-[#003380] border border-[#003380] rounded text-white disabled:opacity-40 whitespace-nowrap shrink-0"
                      >
                        <PackageCheck className="w-3.5 h-3.5" />
                        <span>
                          +1 {rowPackBreakdown.unitLabel} ({rowConfirmedPacks + 1}/{rowTotalPacks})
                        </span>
                      </button>
                    ) : (
                      <span className="font-semibold text-[10px]">
                        {isSelected ? 'WEIGHING' : 'PENDING'}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
        )}
      </div>

      {/* Password Authorization Pop-up Frame for Re-weigh */}
      {reweighPrompt && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reweigh-auth-title"
        >
          <div className="w-full max-w-md bg-white border-2 border-[#0047B3] rounded shadow-xl overflow-hidden text-slate-900">
            <div className="px-4 py-3 bg-[#0047B3] text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <KeyRound className="w-4 h-4 shrink-0" />
                <h3 id="reweigh-auth-title" className="text-sm font-display font-bold truncate">
                  Password Required to Re-weigh
                </h3>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setReweighPrompt(null);
                  setReweighPassword('');
                  setReweighError(null);
                }}
                aria-label="Close password dialog"
                className="p-1 rounded hover:bg-white/15 text-white disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitReweighAuth(e)} className="p-4 space-y-3.5 text-xs">
              <div className="p-3 bg-amber-50 border border-amber-300 rounded space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 truncate">
                    {reweighPrompt.row.materialName}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[#0047B3] shrink-0">
                    {reweighPrompt.row.sku}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-slate-700 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>Lot: {reweighPrompt.row.lotCode}</span>
                  <span>·</span>
                  <span>
                    Recorded:{' '}
                    <strong className="text-slate-900">
                      {formatWeight(
                        reweighPrompt.row.actualWeighedKg ?? reweighPrompt.row.allocatedKg,
                        weightUnit,
                        3
                      )}
                    </strong>
                  </span>
                  {reweighPrompt.mode === 'overwrite' && reweighPrompt.weightToCommit !== undefined && (
                    <>
                      <span>-&gt;</span>
                      <span>
                        New:{' '}
                        <strong className="text-[#0047B3]">
                          {formatWeight(reweighPrompt.weightToCommit, weightUnit, 3)}
                        </strong>
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div>
                <label
                  htmlFor="reweigh-auth-user"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Authorizing User
                </label>
                <select
                  id="reweigh-auth-user"
                  value={reweighAuthUserId}
                  onChange={(e) => {
                    setReweighAuthUserId(e.target.value);
                    setReweighError(null);
                  }}
                  className="touch-key w-full px-3 py-2 bg-white border border-slate-300 rounded text-slate-900 font-medium"
                >
                  {authorizedReweighUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role}){u.hasPin ? '' : ' — No PIN set'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="reweigh-auth-password"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Password / Terminal PIN
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    id="reweigh-auth-password"
                    type={reweighShowPassword ? 'text' : 'password'}
                    autoFocus
                    autoComplete="off"
                    value={reweighPassword}
                    onChange={(e) => {
                      setReweighPassword(e.target.value);
                      setReweighError(null);
                    }}
                    placeholder="Enter password or PIN..."
                    className="touch-key w-full pl-9 pr-10 py-2 font-mono text-sm bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-[#0047B3]"
                  />
                  <button
                    type="button"
                    onClick={() => setReweighShowPassword((v) => !v)}
                    aria-label={reweighShowPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-2.5 p-1 text-slate-500 hover:text-slate-800"
                  >
                    {reweighShowPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {/* Compact Touch PIN Keypad */}
                <div className="mt-2 grid grid-cols-6 gap-1.5 font-mono text-xs font-semibold">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((digit) => (
                    <button
                      key={digit}
                      type="button"
                      onClick={() => {
                        setReweighPassword((prev) => (prev.length >= 24 ? prev : prev + digit));
                        setReweighError(null);
                      }}
                      className="py-2 bg-slate-100 hover:bg-blue-50 border border-slate-300 rounded text-slate-900 active:scale-[0.97]"
                    >
                      {digit}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setReweighPassword((prev) => prev.slice(0, -1));
                      setReweighError(null);
                    }}
                    aria-label="Backspace password"
                    className="py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-slate-700 flex items-center justify-center"
                  >
                    <Delete className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReweighPassword('');
                      setReweighError(null);
                    }}
                    className="py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-slate-700 text-[11px]"
                  >
                    CLR
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="reweigh-auth-reason"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Re-weigh Reason (Audit Log)
                </label>
                <input
                  id="reweigh-auth-reason"
                  type="text"
                  value={reweighReason}
                  onChange={(e) => setReweighReason(e.target.value)}
                  placeholder="Reason for re-weighing this component..."
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-[#0047B3]"
                />
              </div>

              {reweighError && (
                <div className="p-2.5 bg-red-50 border border-red-300 rounded text-red-800 font-medium">
                  {reweighError}
                </div>
              )}

              <div className="pt-1 flex items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setReweighPrompt(null);
                    setReweighPassword('');
                    setReweighError(null);
                  }}
                  className="touch-key px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !reweighPassword.trim()}
                  className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] border border-[#003380] rounded disabled:opacity-40"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>
                    {saving
                      ? 'Verifying...'
                      : reweighPrompt.mode === 'overwrite'
                      ? 'Authorize & Update Weight'
                      : 'Authorize & Re-weigh'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Password Authorization Frame Pop-up for Unlocking Manual Keypad */}
      {keypadUnlockPromptOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="keypad-unlock-modal-title"
        >
          <div className="bg-white border border-slate-300 rounded-lg shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-[#0047B3] border-b border-[#003380] flex items-center justify-between text-white">
              <div className="flex items-center gap-2 min-w-0">
                <KeyRound className="w-4 h-4 shrink-0" />
                <h3 id="keypad-unlock-modal-title" className="text-sm font-display font-bold truncate">
                  Unlock Manual Keypad Entry
                </h3>
              </div>
              <button
                type="button"
                disabled={keypadUnlocking}
                onClick={() => {
                  setKeypadUnlockPromptOpen(false);
                  setKeypadUnlockPassword('');
                  setKeypadUnlockError(null);
                }}
                aria-label="Close keypad unlock authorization dialog"
                className="p-1 text-blue-100 hover:text-white rounded disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitKeypadUnlock} className="p-5 space-y-4 text-xs">
              <div className="p-3 bg-amber-50 border border-amber-300 rounded text-amber-900 flex items-start gap-2">
                <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                <span>
                  Authorized password or terminal PIN required to unlock manual numpad entry.
                </span>
              </div>

              <div>
                <label
                  htmlFor="keypad-auth-user"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Authorizing User
                </label>
                <select
                  id="keypad-auth-user"
                  value={keypadAuthUserId}
                  onChange={(e) => {
                    setKeypadAuthUserId(e.target.value);
                    setKeypadUnlockError(null);
                  }}
                  className="touch-key w-full px-3 py-2 bg-white border border-slate-300 rounded text-slate-900 font-medium"
                >
                  {authorizedReweighUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role}){u.hasPin ? '' : ' — No PIN set'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="keypad-auth-password"
                  className="block font-semibold text-slate-700 mb-1"
                >
                  Password / Terminal PIN
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    id="keypad-auth-password"
                    type={keypadShowPassword ? 'text' : 'password'}
                    autoFocus
                    autoComplete="off"
                    value={keypadUnlockPassword}
                    onChange={(e) => {
                      setKeypadUnlockPassword(e.target.value);
                      setKeypadUnlockError(null);
                    }}
                    placeholder="Enter password or PIN..."
                    className="touch-key w-full pl-9 pr-10 py-2 font-mono text-sm bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-[#0047B3]"
                  />
                  <button
                    type="button"
                    onClick={() => setKeypadShowPassword((v) => !v)}
                    aria-label={keypadShowPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-2.5 p-1 text-slate-500 hover:text-slate-800"
                  >
                    {keypadShowPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                <div className="mt-2 grid grid-cols-6 gap-1.5 font-mono text-xs font-semibold">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((digit) => (
                    <button
                      key={digit}
                      type="button"
                      onClick={() => {
                        setKeypadUnlockPassword((prev) => (prev.length >= 24 ? prev : prev + digit));
                        setKeypadUnlockError(null);
                      }}
                      className="py-2 bg-slate-100 hover:bg-blue-50 border border-slate-300 rounded text-slate-900 active:scale-[0.97]"
                    >
                      {digit}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setKeypadUnlockPassword((prev) => prev.slice(0, -1));
                      setKeypadUnlockError(null);
                    }}
                    aria-label="Backspace password"
                    className="py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-slate-700 flex items-center justify-center"
                  >
                    <Delete className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setKeypadUnlockPassword('');
                      setKeypadUnlockError(null);
                    }}
                    className="py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-slate-700 text-[11px]"
                  >
                    CLR
                  </button>
                </div>
              </div>

              {keypadUnlockError && (
                <div className="p-2.5 bg-red-50 border border-red-300 rounded text-red-800 font-medium">
                  {keypadUnlockError}
                </div>
              )}

              <div className="pt-1 flex items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={keypadUnlocking}
                  onClick={() => {
                    setKeypadUnlockPromptOpen(false);
                    setKeypadUnlockPassword('');
                    setKeypadUnlockError(null);
                  }}
                  className="touch-key px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={keypadUnlocking || !keypadUnlockPassword.trim()}
                  className="touch-key inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0047B3] hover:bg-[#003994] border border-[#003380] rounded disabled:opacity-40"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>{keypadUnlocking ? 'Verifying...' : 'Authorize & Unlock'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
