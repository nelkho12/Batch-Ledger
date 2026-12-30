import express from 'express';
import fs from 'fs';
import path from 'path';
import {
  addDaysIso,
  addMovement,
  allocateFefoLots,
  appendJobEvent,
  buildBatchStepRecords,
  buildCollationItems,
  buildPickingItems,
  computeRecipeAllergens,
  defaultProcessStepsForRecipe,
  loadDatabase,
  makeId,
  readRawDatabaseSnapshot,
  recordAudit,
  restoreRawDatabaseSnapshot,
  roundKg,
  saveDatabase
} from './server/store.ts';
import {
  consumePendingDirtyDb,
  ensureAuthHydratedFromFirestore,
  ensureBatchesForJobOrderLoaded,
  ensureDocsLoaded,
  ensureWorkspaceHydratedFromFirestore,
  fetchAllCollectionDocs,
  fetchJobOrderEvents,
  fetchPaginatedCollection,
  fetchRecipeHistory,
  findLotByCodeInFirestore,
  FirebaseAuthError,
  flushDatabaseToFirestore,
  getActiveFirebaseContext,
  runWithFirebaseContext,
  verifyFirebaseIdToken
} from './server/firestoreSync.ts';
import {
  checkAuthRateLimit,
  clearAuthFailures,
  clearUserLockouts,
  generateBridgeKey,
  hashPin,
  isEnvAdminConfigured,
  isSetupRequired,
  issueKeypadGrantToken,
  recordAuthFailure,
  revokeSessionToken,
  sanitizeDatabase,
  sanitizeUser,
  signSessionToken,
  verifyBridgeKey,
  verifyEnvAdminPasscode,
  verifyKeypadGrantToken,
  verifyPin,
  verifySessionToken
} from './server/auth.ts';
import {
  ACTIVE_PLC_JOB_STATUSES,
  allocateNextPlcJobNumber,
  applyRecordedWeightToBatch,
  batchHasSimulatedPlcWeight,
  buildBatchPlcLines,
  cancelQueuedJobsForBatch,
  canTransitionPlcJobStatus,
  ensureBatchPlcLink,
  ensureLotEntryId,
  ensurePlcCollections,
  ensurePlcConfig,
  findActiveJobForLine,
  getBatchActiveJobLineError,
  getBatchPlcLink,
  getBatchWholeLockPlcError,
  getNextEligiblePlcJob,
  hasActivePlcLock,
  isPlcBridgeOnline,
  PLC_MATERIAL_CODE_MAX,
  PLC_MATERIAL_CODE_MIN,
  processIncomingPlcRecord,
  RETRYABLE_PLC_JOB_STATUSES,
  toPlcConfigPublic,
  validatePlcBatchCanSend
} from './server/plc.ts';
import type { PlcJob, PlcJobStatus, PlcSimulationScenario } from './src/types.ts';
import {
  probeAndReadScale,
  sendScaleCommand,
  validateScaleConnectionConfig
} from './server/scaleGateway.ts';
import {
  getPermissionLabels,
  hasPermission,
  ROLE_LEVELS,
  sanitizePermissionKeys,
  type PermissionKey
} from './src/utils/permissions.ts';
import { normalizeTouchscreenSettings } from './src/utils/touchscreenSettings.ts';
import { isValidIsoDate } from './src/utils/csvImport.ts';
import type {
  Allergen,
  AuditTrailEntry,
  BatchRun,
  GhsHazard,
  InventoryLot,
  JobOrder,
  JobOrderPriority,
  JobOrderStatus,
  MaterialCategory,
  QaStatus,
  RawMaterial,
  Recipe,
  RecipeApprovalHistoryEntry,
  RecipeIngredient,
  RecipeRevisionSnapshot,
  RecipeStatus,
  RecipeWorkflowAction,
  ScaleCalibrationRecord,
  ScaleDevice,
  ScaleWeightCheckPoint,
  StepRecordStatus,
  StockMovement,
  StorageRequirement,
  SystemSettings,
  TouchscreenUiSettings,
  UserGroupRole,
  WeightDisplayUnit,
  WorkstationUser
} from './src/types.ts';

declare global {
  namespace Express {
    interface Request {
      authUser?: WorkstationUser;
      authToken?: string;
      firebaseUid?: string;
    }
  }
}

function getClientIp(req: express.Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

const asyncHandler =
  (
    fn: (
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => Promise<void> | void
  ): express.RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

interface ScaleGatewayReading {
  weightKg: number;
  stable: boolean;
  simulated: boolean;
  recordedAtMs: number;
}
const lastScaleReadings = new Map<string, ScaleGatewayReading>();
const SCALE_READING_MAX_AGE_MS = 2 * 60 * 1000;

function recordScaleGatewayReading(
  firebaseUid: string,
  scaleId: string,
  weightKg: number,
  stable: boolean,
  simulated: boolean
): void {
  if (!Number.isFinite(weightKg)) return;
  if (lastScaleReadings.size > 1000) {
    const cutoff = Date.now() - SCALE_READING_MAX_AGE_MS * 2;
    for (const [k, v] of lastScaleReadings) {
      if (v.recordedAtMs < cutoff) lastScaleReadings.delete(k);
    }
  }
  lastScaleReadings.set(`${firebaseUid}|${scaleId}`, {
    weightKg,
    stable,
    simulated,
    recordedAtMs: Date.now()
  });
}

async function verifyWeighSource(params: {
  req: express.Request;
  db: ReturnType<typeof loadDatabase>;
  batchId: string;
  materialId: string;
  lotId: string;
  weightKg: number;
  entryMethod?: 'scale' | 'manual';
  scaleId?: string;
  preWeighed?: boolean;
  fullPack?: boolean;
  keypadGrantToken?: string;
}): Promise<{
  ok: true;
  scaleObj?: ScaleDevice;
  labelSuffix: string;
} | {
  ok: false;
  status: number;
  error: string;
}> {
  const { req, db, batchId, materialId, lotId, weightKg, entryMethod, scaleId, preWeighed, fullPack, keypadGrantToken } = params;
  const checkGrant = () =>
    verifyKeypadGrantToken(keypadGrantToken, {
      operatorId: req.authUser!.id,
      batchId,
      materialId,
      lotId,
      firebaseUid: req.firebaseUid
    });

  if (fullPack) {
    const mat = db.materials.find((m) => m.id === materialId);
    const bagKg = mat?.bagWeightKg;
    if (!mat || mat.packingUnit === 'Bulk' || typeof bagKg !== 'number' || !Number.isFinite(bagKg) || bagKg <= 0) {
      return {
        ok: false,
        status: 400,
        error: 'Full-pack check-off requires a raw material with a registered packing size (non-bulk).'
      };
    }
    if (Math.abs(weightKg - bagKg) > 0.005) {
      return {
        ok: false,
        status: 400,
        error: `Full-pack weight must match exactly 1 × ${bagKg} kg (${mat.packingUnit ?? 'Bag'}).`
      };
    }
    return {
      ok: true,
      labelSuffix: ` · Full Pack Verified (${bagKg} kg ${mat.packingUnit ?? 'Bag'})`
    };
  }

  if (preWeighed) {
    const mat = db.materials.find((m) => m.id === materialId);
    const bagKg = mat?.bagWeightKg;
    const isExactBagMultiple =
      Boolean(mat?.preWeighedBag) &&
      typeof bagKg === 'number' &&
      bagKg > 0 &&
      weightKg > 0 &&
      Math.abs(weightKg - bagKg * Math.max(1, Math.round(weightKg / bagKg))) <= 0.005;

    if (isExactBagMultiple) {
      return { ok: true, labelSuffix: ' · Pre-Weighed Pack Verified' };
    }
    const grant = checkGrant();
    if (!grant) {
      return {
        ok: false,
        status: 403,
        error:
          'Pre-weighed bypass requires a material flagged as pre-weighed with a matching pack-size multiple, or a valid keypad unlock grant.'
      };
    }
    return { ok: true, labelSuffix: ` · Keypad granted by ${grant.authorizedBy}` };
  }

  const isManualEntry = entryMethod === 'manual' || !scaleId;
  if (isManualEntry) {
    const grant = checkGrant();
    if (!grant) {
      return {
        ok: false,
        status: 403,
        error: 'Manual weight entry requires a valid, unexpired keypad unlock grant for this batch and component.'
      };
    }
    return { ok: true, labelSuffix: ` · Keypad granted by ${grant.authorizedBy}` };
  }

  const scaleObj = db.scales.find((s) => s.id === scaleId);
  if (!scaleObj) {
    return { ok: false, status: 404, error: 'Selected weighing scale not found.' };
  }
  const scaleErr = checkScaleEligibility(scaleObj);
  if (scaleErr) {
    return { ok: false, status: 400, error: scaleErr };
  }

  const transport = scaleObj.connectionConfig?.transport;
  if (transport && transport !== 'Simulated') {
    const key = `${req.firebaseUid || ''}|${scaleObj.id}`;
    let reading = lastScaleReadings.get(key);
    const isStale = !reading || Date.now() - reading.recordedAtMs > SCALE_READING_MAX_AGE_MS;
    if (isStale) {
      const validated = validateScaleConnectionConfig(scaleObj.connectionConfig, scaleObj.connectionConfig);
      if (validated.error || !validated.config) {
        return { ok: false, status: 400, error: validated.error || 'Scale connection configuration is invalid.' };
      }
      const live = await probeAndReadScale(scaleObj.id, validated.config, 0);
      if (!live.reachable || typeof live.weightKg !== 'number') {
        return {
          ok: false,
          status: 502,
          error: live.error || `Scale ${scaleObj.name} is unreachable; unlock keypad for manual entry.`
        };
      }
      recordScaleGatewayReading(
        req.firebaseUid || '',
        scaleObj.id,
        live.weightKg,
        live.stable ?? true,
        Boolean(live.simulated)
      );
      reading = lastScaleReadings.get(key);
    }

    const maxDiffKg = Math.max((scaleObj.readabilityKg || 0.001) * 5, 0.01);
    if (!reading || Math.abs(weightKg - reading.weightKg) > maxDiffKg) {
      const grant = checkGrant();
      if (!grant) {
        return {
          ok: false,
          status: 403,
          error: `Submitted weight (${weightKg.toFixed(3)} kg) does not match the latest ${scaleObj.name} reading (${reading ? reading.weightKg.toFixed(3) : 'none'} kg). Capture from the scale or unlock the keypad.`
        };
      }
      return { ok: true, scaleObj, labelSuffix: ` · Keypad granted by ${grant.authorizedBy}` };
    }
    return { ok: true, scaleObj, labelSuffix: ' · Gateway Verified' };
  }

  return { ok: true, scaleObj, labelSuffix: '' };
}

function getFirebaseToken(req: express.Request): string {
  const tokenHeader = req.headers['x-firebase-token'];
  const rawToken = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader;
  return rawToken?.trim() || '';
}

function localTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function nextSeq(
  db: ReturnType<typeof loadDatabase>,
  key: 'batchSeq' | 'jobOrderSeq' | 'calSeq',
  existingCodes: string[],
  pattern: RegExp
): number {
  let maxParsed = 0;
  for (const code of existingCodes) {
    const match = code.match(pattern);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxParsed) maxParsed = n;
    }
  }
  const current = db.systemSettings?.counters?.[key] ?? 0;
  const next = Math.max(current, maxParsed, existingCodes.length) + 1;
  db.systemSettings = {
    weightUnit: db.systemSettings?.weightUnit ?? 'kg',
    touchscreenSettings: normalizeTouchscreenSettings(db.systemSettings?.touchscreenSettings),
    ...(db.systemSettings?.jobHoldAccessBackfilled ? { jobHoldAccessBackfilled: true } : {}),
    ...(db.systemSettings?.updatedBy ? { updatedBy: db.systemSettings.updatedBy } : {}),
    ...(db.systemSettings?.updatedAt ? { updatedAt: db.systemSettings.updatedAt } : {}),
    counters: {
      ...(db.systemSettings?.counters ?? {}),
      [key]: next
    }
  };
  return next;
}

function checkScaleEligibility(scale: ScaleDevice): string | null {
  if (scale.calibrationStatus === 'Out of Tolerance') {
    return `${scale.name} is Out of Tolerance and locked for regulated weighing until recalibrated.`;
  }
  const nowMs = Date.now();
  const todayIso = localTodayIso();
  if (scale.routineTestPlan?.nextRoutineTestDue) {
    const dueMs = Date.parse(scale.routineTestPlan.nextRoutineTestDue);
    if (Number.isFinite(dueMs) && dueMs < nowMs) {
      return `${scale.name} routine verification test is overdue (due ${scale.routineTestPlan.nextRoutineTestDue.slice(0, 16).replace('T', ' ')}). Recalibrate before weighing.`;
    }
  }
  if (scale.nextCalibrationDue) {
    const nextCalStr = scale.nextCalibrationDue;
    const calDueMs = /^\d{4}-\d{2}-\d{2}$/.test(nextCalStr)
      ? Date.parse(`${nextCalStr}T23:59:59.999Z`)
      : Date.parse(nextCalStr);
    if (Number.isFinite(calDueMs) && calDueMs < nowMs) {
      return `${scale.name} calibration is overdue (due ${nextCalStr}). Recalibrate before weighing.`;
    }
  }
  if (scale.certificateExpiryDate && isValidIsoDate(scale.certificateExpiryDate) && scale.certificateExpiryDate < todayIso) {
    return `${scale.name} calibration certificate expired on ${scale.certificateExpiryDate}. Recalibrate before weighing.`;
  }
  return null;
}

function verifyUserPinWithRateLimit(
  db: ReturnType<typeof loadDatabase>,
  req: express.Request,
  authorizer: WorkstationUser,
  pin: string,
  entityRef: string,
  actionLabel: string
): { ok: true } | { ok: false; status: number; error: string } {
  const ip = getClientIp(req);
  const limit = checkAuthRateLimit('pin', authorizer.id, ip);
  if (!limit.allowed) {
    recordAudit(db, {
      category: 'Data Exchange',
      entityRef,
      action: `${actionLabel} Blocked (Rate Limit)`,
      details: `Locked out attempt for ${authorizer.name} (${authorizer.role}) from ${ip}.`,
      operator: req.authUser?.name ?? authorizer.name
    });
    saveDatabase(db);
    return { ok: false, status: 429, error: limit.error };
  }

  let valid = false;
  if (authorizer.role === 'Administrator' && isEnvAdminConfigured()) {
    valid = verifyEnvAdminPasscode(pin);
  } else if (authorizer.pinHash) {
    valid = verifyPin(pin, authorizer.pinHash);
  } else {
    return {
      ok: false,
      status: 403,
      error: `No password/PIN configured for ${authorizer.name}. Select an authorized user with a PIN or ask an Administrator to set one.`
    };
  }

  if (!valid) {
    const failure = recordAuthFailure('pin', authorizer.id, ip);
    recordAudit(db, {
      category: 'Data Exchange',
      entityRef,
      action: `${actionLabel} Failed`,
      details: `Invalid PIN for ${authorizer.name} (${authorizer.role}) from ${ip}.${failure.locked ? ' Account/workstation locked for 15 minutes.' : ''}`,
      operator: req.authUser?.name ?? authorizer.name
    });
    saveDatabase(db);
    return {
      ok: false,
      status: failure.locked ? 429 : 403,
      error: failure.locked
        ? 'Too many failed PIN attempts. Locked for 15 minutes.'
        : 'Invalid password / PIN.'
    };
  }

  clearAuthFailures('pin', authorizer.id);
  return { ok: true };
}

function verifySecondSignerPin(
  db: ReturnType<typeof loadDatabase>,
  req: express.Request,
  body: {
    secondSigner?: string;
    secondSignerUserId?: string;
    secondSignerPassword?: string;
  },
  primaryUser: WorkstationUser,
  required: boolean,
  entityRef: string,
  actionLabel: string
):
  | { ok: true; signer?: WorkstationUser }
  | { ok: false; status: number; error: string } {
  const hasSignerHint = Boolean(body.secondSignerUserId?.trim() || body.secondSigner?.trim() || body.secondSignerPassword?.trim());
  if (!required && !hasSignerHint) {
    return { ok: true };
  }

  const signerId = body.secondSignerUserId?.trim();
  const signerName = body.secondSigner?.trim();
  const signerPin = (body.secondSignerPassword ?? '').trim();

  const signer = signerId
    ? db.users.find((u) => u.id === signerId)
    : signerName
    ? db.users.find((u) => u.name.toLowerCase() === signerName.toLowerCase())
    : undefined;

  if (!signer) {
    return {
      ok: false,
      status: 400,
      error: 'Select a valid registered second signer account.'
    };
  }
  if (signer.id === primaryUser.id) {
    return {
      ok: false,
      status: 400,
      error: 'Second signature must be executed by a different qualified user than the primary operator.'
    };
  }
  if (!signerPin) {
    return {
      ok: false,
      status: 400,
      error: `Second signer PIN is required for ${signer.name}.`
    };
  }
  const canCoSign =
    hasPermission(signer, 'action:overdoseRecalc') ||
    hasPermission(signer, 'action:batchQaRelease') ||
    hasPermission(signer, 'action:batchManage') ||
    hasPermission(signer, 'action:jobDispatch');
  if (!canCoSign) {
    return {
      ok: false,
      status: 403,
      error: `${signer.name} (${signer.role}) does not have permission to provide a regulated second signature.`
    };
  }

  const pinCheck = verifyUserPinWithRateLimit(db, req, signer, signerPin, entityRef, actionLabel);
  if (!pinCheck.ok) {
    return pinCheck;
  }
  return { ok: true, signer };
}

function findLotEntry(
  alloc: BatchRun['allocations'][number],
  ref: { entryId?: string; lotId?: string }
) {
  if (ref.entryId) {
    const byEntry = alloc.lotsUsed.find((l) => l.entryId === ref.entryId);
    if (byEntry) return byEntry;
  }
  return alloc.lotsUsed.find((l) => l.lotId === ref.lotId);
}

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.use(express.json({ limit: '2mb' }));

// Health check (does not require Firebase user token)
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

// Hydrate plant database lazily from Firestore and atomically sync mutations using forwarded user token
const AUTH_LIGHT_PATHS = new Set(['/auth/status', '/auth/setup', '/auth/login', '/auth/logout']);

app.use('/api', async (req, res, next) => {
  if (req.path === '/health') {
    next();
    return;
  }

  const tokenHeader = req.headers['x-firebase-token'];
  const rawToken = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader;
  const firebaseToken = rawToken?.trim() || '';
  if (!firebaseToken) {
    res.status(401).json({
      error: 'Google Cloud sign-in is required to access persistent plant storage.'
    });
    return;
  }

  let verifiedToken;
  try {
    verifiedToken = await verifyFirebaseIdToken(firebaseToken);
    if (AUTH_LIGHT_PATHS.has(req.path)) {
      await ensureAuthHydratedFromFirestore(firebaseToken);
    } else {
      await ensureWorkspaceHydratedFromFirestore(firebaseToken);
    }
  } catch (err) {
    const status = err instanceof FirebaseAuthError ? err.statusCode : 500;
    res.status(status).json({
      error: err instanceof Error ? err.message : 'Unable to connect to Firebase cloud database.'
    });
    return;
  }

  req.firebaseUid = verifiedToken.uid;

  const runInsideContext = () => {
    const prevSnapshot = readRawDatabaseSnapshot();
    const origJson = res.json.bind(res);
    res.json = ((body?: unknown) => {
      const pendingDb = consumePendingDirtyDb();
      if (!pendingDb) {
        return origJson(body);
      }
      flushDatabaseToFirestore(pendingDb, firebaseToken)
        .then(() => origJson(body))
        .catch((err) => {
          console.error('Firestore persistence error:', err);
          restoreRawDatabaseSnapshot(prevSnapshot);
          const status = err instanceof FirebaseAuthError ? err.statusCode : 500;
          res.status(status);
          origJson({
            error: err instanceof Error ? err.message : 'Failed to save changes to Firebase.'
          });
        });
      return res;
    }) as typeof res.json;

    next();
  };

  try {
    runWithFirebaseContext(firebaseToken, verifiedToken, runInsideContext);
  } catch (err) {
    const status = err instanceof FirebaseAuthError ? err.statusCode : 401;
    res.status(status).json({
      error: err instanceof Error ? err.message : 'Invalid Firebase session token.'
    });
  }
});

function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in on the terminal.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifySessionToken(token, req.firebaseUid);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  const db = loadDatabase();
  const user = db.users.find((u) => u.id === payload.userId);
  if (!user) {
    res.status(401).json({ error: 'User account no longer exists.' });
    return;
  }
  if ((payload.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
    res.status(401).json({ error: 'Credentials were changed. Please sign in again.' });
    return;
  }
  req.authUser = user;
  req.authToken = token;
  next();
}

function requirePerm(perm: PermissionKey) {
  return (req: express.Request, res: express.Response, next: express.NextFunction): void => {
    requireAuth(req, res, () => {
      const user = req.authUser;
      if (!user || !hasPermission(user, perm)) {
        res.status(403).json({
          error: `Access denied for ${user?.name ?? 'current user'} (${user?.role ?? 'Unknown'}). Required permission: ${perm}.`
        });
        return;
      }
      next();
    });
  };
}

function requireAnyPerm(perms: PermissionKey[]) {
  return (req: express.Request, res: express.Response, next: express.NextFunction): void => {
    requireAuth(req, res, () => {
      const user = req.authUser;
      if (!user || !perms.some((perm) => hasPermission(user, perm))) {
        res.status(403).json({
          error: `Access denied for ${user?.name ?? 'current user'} (${user?.role ?? 'Unknown'}).`
        });
        return;
      }
      next();
    });
  };
}

// Public pre-login terminal status & directory (no manufacturing data or secrets)
app.get('/api/auth/status', (_req, res) => {
  try {
    const db = loadDatabase();
    res.json({
      setupRequired: isSetupRequired(db),
      envAdminConfigured: isEnvAdminConfigured(),
      users: db.users.map(sanitizeUser)
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load terminal status.' });
  }
});

// One-time atomic first-run passcode setup (locks automatically once claimed)
app.post('/api/auth/setup', (req, res) => {
  const db = loadDatabase();
  if (!isSetupRequired(db)) {
    res.status(403).json({ error: 'Terminal access passcodes have already been configured.' });
    return;
  }

  const body = req.body as {
    userPins?: Record<string, string>;
    defaultUserId?: string;
  };
  const pins = body.userPins ?? {};

  const adminUsers = db.users.filter((u) => u.role === 'Administrator');
  const adminHasPin = adminUsers.some((u) => (pins[u.id] ?? '').trim().length >= 4);
  if (!adminHasPin) {
    res.status(400).json({
      error: 'Enter an Administrator passcode (minimum 4 characters) to initialize terminal security.'
    });
    return;
  }

  for (const user of db.users) {
    const raw = (pins[user.id] ?? '').trim();
    if (raw) {
      if (raw.length < 4) {
        res.status(400).json({ error: `Passcode for ${user.name} must be at least 4 characters.` });
        return;
      }
      user.pinHash = hashPin(raw);
      user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    }
  }

  db.authSetupComplete = true;
  const loginUser =
    db.users.find((u) => u.id === body.defaultUserId && Boolean(u.pinHash)) ??
    adminUsers.find((u) => Boolean(u.pinHash)) ??
    db.users[0];

  recordAudit(db, {
    category: 'Data Exchange',
    entityRef: loginUser.badgeBarcode,
    action: 'Terminal Access Control Initialized',
    details: 'Role-based PIN credentials configured for workstation users.',
    operator: loginUser.name
  });
  saveDatabase(db);

  const token = signSessionToken(loginUser, req.firebaseUid);
  res.status(201).json({ token, user: sanitizeUser(loginUser) });
});

// Authenticate operator/supervisor/QA/admin by user ID or badge barcode + PIN
app.post('/api/auth/login', (req, res) => {
  const body = req.body as { userId?: string; badgeBarcode?: string; pin?: string };
  const pin = (body.pin ?? '').trim();
  if (!pin) {
    res.status(400).json({ error: 'Enter your terminal PIN or passcode.' });
    return;
  }

  const db = loadDatabase();
  const ip = getClientIp(req);
  const lookupKey = body.userId?.trim() || body.badgeBarcode?.trim().toUpperCase() || 'unknown';
  const preLimit = checkAuthRateLimit('login', lookupKey, ip);
  if (!preLimit.allowed) {
    res.status(429).json({ error: preLimit.error });
    return;
  }

  const user = body.userId
    ? db.users.find((u) => u.id === body.userId)
    : body.badgeBarcode
    ? db.users.find((u) => u.badgeBarcode.toUpperCase() === body.badgeBarcode?.trim().toUpperCase())
    : undefined;

  if (!user) {
    const failure = recordAuthFailure('login', lookupKey, ip);
    recordAudit(db, {
      category: 'Data Exchange',
      entityRef: lookupKey,
      action: 'Terminal Login Failed',
      details: `Unknown user/badge login attempt from ${ip}.${failure.locked ? ' Locked for 15 minutes.' : ''}`,
      operator: 'Unauthenticated'
    });
    saveDatabase(db);
    res.status(failure.locked ? 429 : 401).json({
      error: failure.locked
        ? 'Too many failed login attempts. Locked for 15 minutes.'
        : 'User or badge barcode not found.'
    });
    return;
  }

  const userLimit = checkAuthRateLimit('login', user.id, ip);
  if (!userLimit.allowed) {
    res.status(429).json({ error: userLimit.error });
    return;
  }

  let valid = false;
  if (user.role === 'Administrator' && isEnvAdminConfigured()) {
    valid = verifyEnvAdminPasscode(pin);
  } else if (user.pinHash) {
    valid = verifyPin(pin, user.pinHash);
  } else {
    res.status(403).json({
      error: `No PIN configured for ${user.name}. Ask an Administrator to assign a PIN.`
    });
    return;
  }

  if (!valid) {
    const failure = recordAuthFailure('login', user.id, ip);
    recordAudit(db, {
      category: 'Data Exchange',
      entityRef: user.badgeBarcode,
      action: 'Terminal Login Failed',
      details: `Invalid PIN login attempt for ${user.name} (${user.role}) from ${ip}.${failure.locked ? ' Account locked for 15 minutes.' : ''}`,
      operator: user.name
    });
    saveDatabase(db);
    res.status(failure.locked ? 429 : 401).json({
      error: failure.locked
        ? 'Too many failed login attempts. Account locked for 15 minutes.'
        : 'Invalid PIN or passcode. Try again.'
    });
    return;
  }

  clearAuthFailures('login', user.id);
  clearAuthFailures('login', lookupKey);
  const token = signSessionToken(user, req.firebaseUid);
  res.json({ token, user: sanitizeUser(user) });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  if (req.authToken) {
    revokeSessionToken(req.authToken);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: sanitizeUser(req.authUser!) });
});

// Verify authorized user password/PIN to unlock manual keypad weight entry
app.post('/api/auth/unlock-keypad', requireAuth, (req, res) => {
  const body = req.body as {
    authUserId?: string;
    authPassword?: string;
    batchId?: string;
    materialId?: string;
    lotId?: string;
  };
  const authPassword = (body.authPassword ?? '').trim();
  if (!authPassword) {
    res.status(400).json({ error: 'Password / PIN is required to unlock manual keypad entry.' });
    return;
  }
  if (!body.batchId?.trim()) {
    res.status(400).json({ error: 'Batch ID is required to issue a manual keypad unlock grant.' });
    return;
  }

  const db = loadDatabase();
  const authorizer = body.authUserId
    ? db.users.find((u) => u.id === body.authUserId)
    : req.authUser
    ? db.users.find((u) => u.id === req.authUser!.id)
    : undefined;

  if (!authorizer) {
    res.status(403).json({ error: 'Authorizing user not found.' });
    return;
  }

  const canAuthorizeUnlock =
    hasPermission(authorizer, 'action:weigh') ||
    hasPermission(authorizer, 'action:batchManage') ||
    hasPermission(authorizer, 'action:overdoseRecalc');

  if (!canAuthorizeUnlock) {
    res.status(403).json({
      error: `${authorizer.name} (${authorizer.role}) does not have permission to unlock manual keypad entry.`
    });
    return;
  }

  const targetBatch = db.batches.find((b) => b.id === body.batchId);
  const entityRef = targetBatch?.batchNumber ?? 'SCALE-STATION';

  const pinCheck = verifyUserPinWithRateLimit(
    db,
    req,
    authorizer,
    authPassword,
    entityRef,
    'Manual Keypad Unlock'
  );
  if (!pinCheck.ok) {
    res.status(pinCheck.status).json({ error: pinCheck.error });
    return;
  }

  const grant = issueKeypadGrantToken({
    operatorId: req.authUser!.id,
    authorizer,
    batchId: body.batchId.trim(),
    materialId: body.materialId?.trim() || undefined,
    lotId: body.lotId?.trim() || undefined,
    firebaseUid: req.firebaseUid
  });

  recordAudit(db, {
    category: 'Weighing',
    entityRef,
    action: 'Manual Keypad Unlocked',
    details: `Manual weighing keypad unlocked (expires ${grant.expiresAt}) · Authorized by ${authorizer.name} (${authorizer.role}).`,
    operator: req.authUser!.name
  });
  saveDatabase(db);

  res.json({
    ok: true,
    authorizedBy: authorizer.name,
    role: authorizer.role,
    grantToken: grant.token,
    expiresAt: grant.expiresAt,
    batchId: body.batchId.trim()
  });
});

// Admin-only workstation user, role level & ticked function access management
app.post('/api/users', requirePerm('action:userAdmin'), (req, res) => {
  const body = req.body as {
    name?: string;
    role?: UserGroupRole;
    badgeBarcode?: string;
    pin?: string;
    functionAccess?: PermissionKey[];
  };
  if (!body.name?.trim() || !body.role || !body.badgeBarcode?.trim() || !body.pin?.trim()) {
    res.status(400).json({ error: 'Name, role level, badge barcode, and initial PIN are required.' });
    return;
  }
  if (!ROLE_LEVELS[body.role]) {
    res.status(400).json({ error: 'Invalid role level.' });
    return;
  }
  if (body.pin.trim().length < 4) {
    res.status(400).json({ error: 'PIN must be at least 4 characters.' });
    return;
  }
  const db = loadDatabase();
  const badge = body.badgeBarcode.trim().toUpperCase();
  if (db.users.some((u) => u.badgeBarcode.toUpperCase() === badge)) {
    res.status(409).json({ error: `Badge ${badge} is already assigned.` });
    return;
  }
  const effectiveAccess = Array.isArray(body.functionAccess)
    ? sanitizePermissionKeys(body.functionAccess)
    : [...ROLE_LEVELS[body.role].permissions];

  const newUser: WorkstationUser = {
    id: makeId('usr'),
    name: body.name.trim(),
    role: body.role,
    badgeBarcode: badge,
    permissions: getPermissionLabels(effectiveAccess),
    functionAccess: effectiveAccess,
    pinHash: hashPin(body.pin.trim())
  };
  db.users.push(newUser);
  recordAudit(db, {
    category: 'Data Exchange',
    entityRef: newUser.badgeBarcode,
    action: `User Account Created (${newUser.role})`,
    details: `${newUser.name} assigned ${newUser.role} with ${effectiveAccess.length} enabled function(s).`,
    operator: req.authUser!.name
  });
  saveDatabase(db);
  res.status(201).json(sanitizeUser(newUser));
});

app.patch('/api/users/:id', requirePerm('action:userAdmin'), (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    name?: string;
    role?: UserGroupRole;
    badgeBarcode?: string;
    pin?: string;
    functionAccess?: PermissionKey[];
  };
  const db = loadDatabase();
  const user = db.users.find((u) => u.id === id);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (body.role && !ROLE_LEVELS[body.role]) {
    res.status(400).json({ error: 'Invalid role level.' });
    return;
  }

  let nextAccess: PermissionKey[] = Array.isArray(user.functionAccess)
    ? [...user.functionAccess]
    : [...(ROLE_LEVELS[user.role]?.permissions ?? [])];

  if (Array.isArray(body.functionAccess)) {
    nextAccess = sanitizePermissionKeys(body.functionAccess);
  } else if (body.role && body.role !== user.role) {
    nextAccess = [...ROLE_LEVELS[body.role].permissions];
  }

  // Ensure at least one workstation user retains User & Access Administration
  const otherHasAdmin = db.users.some(
    (u) => u.id !== user.id && hasPermission(u, 'action:userAdmin')
  );
  if (!otherHasAdmin && !nextAccess.includes('action:userAdmin')) {
    res.status(400).json({
      error: 'At least one workstation account must retain User & Access Administration.'
    });
    return;
  }

  // Validate ALL fields before mutating ANY field
  const nextBadge = body.badgeBarcode?.trim() ? body.badgeBarcode.trim().toUpperCase() : undefined;
  if (nextBadge && db.users.some((u) => u.id !== id && u.badgeBarcode.toUpperCase() === nextBadge)) {
    res.status(409).json({ error: `Badge ${nextBadge} is already in use.` });
    return;
  }
  const nextPin = body.pin?.trim();
  if (nextPin && nextPin.length < 4) {
    res.status(400).json({ error: 'PIN must be at least 4 characters.' });
    return;
  }

  if (body.name?.trim()) user.name = body.name.trim();
  if (body.role) user.role = body.role;
  user.functionAccess = nextAccess;
  user.permissions = getPermissionLabels(nextAccess);
  if (nextBadge) user.badgeBarcode = nextBadge;
  if (nextPin) {
    user.pinHash = hashPin(nextPin);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    clearUserLockouts(user.id, user.badgeBarcode);
  }

  recordAudit(db, {
    category: 'Data Exchange',
    entityRef: user.badgeBarcode,
    action: `User Access Updated (${user.role})`,
    details: `Updated credentials and function ticks (${nextAccess.length} enabled) for ${user.name}${nextPin ? ' (PIN rotated; existing sessions invalidated; lockouts cleared)' : ''}.`,
    operator: req.authUser!.name
  });
  saveDatabase(db);
  res.json(sanitizeUser(user));
});

app.post('/api/users/:id/unlock', requirePerm('action:userAdmin'), (req, res) => {
  const { id } = req.params;
  const db = loadDatabase();
  const user = db.users.find((u) => u.id === id);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const clearedCount = clearUserLockouts(user.id, user.badgeBarcode);
  recordAudit(db, {
    category: 'Data Exchange',
    entityRef: user.badgeBarcode,
    action: 'Account Lockout Cleared',
    details: `Cleared ${clearedCount} failed-attempt lockout entry(ies) for ${user.name} (${user.role}).`,
    operator: req.authUser!.name
  });
  saveDatabase(db);
  res.json({ ok: true, userId: user.id, clearedCount });
});

// Get bounded operational manufacturing state (authenticated, credential hashes stripped)
app.get('/api/state', requireAuth, (_req, res) => {
  try {
    const db = loadDatabase();
    res.json(sanitizeDatabase(db));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load database.' });
  }
});

// Cursor-paginated Firestore query endpoints for large/historical collections & subcollections
app.get('/api/lots', requireAuth, async (req, res) => {
  try {
    const token = String(req.headers['x-firebase-token'] || '').trim();
    const limit = Number(req.query.limit) || 25;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const qaStatus = typeof req.query.qaStatus === 'string' ? req.query.qaStatus : undefined;
    const materialId = typeof req.query.materialId === 'string' ? req.query.materialId : undefined;
    const page = await fetchPaginatedCollection<InventoryLot>(token, 'lots', {
      limit,
      cursor,
      filters: { qaStatus, materialId }
    });
    res.json(page);
  } catch (err) {
    const status = err instanceof FirebaseAuthError ? err.statusCode : 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to load inventory lots.' });
  }
});

app.get('/api/job-orders', requireAuth, async (req, res) => {
  try {
    const token = String(req.headers['x-firebase-token'] || '').trim();
    const limit = Number(req.query.limit) || 25;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const page = await fetchPaginatedCollection<JobOrder>(token, 'jobOrders', {
      limit,
      cursor,
      filters: { status }
    });
    res.json(page);
  } catch (err) {
    const code = err instanceof FirebaseAuthError ? err.statusCode : 500;
    res.status(code).json({ error: err instanceof Error ? err.message : 'Failed to load job orders.' });
  }
});

app.get('/api/job-orders/:id/events', requireAuth, async (req, res) => {
  try {
    const token = String(req.headers['x-firebase-token'] || '').trim();
    const limit = Number(req.query.limit) || 25;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const page = await fetchJobOrderEvents(token, req.params.id, limit, cursor);
    res.json(page);
  } catch (err) {
    const code = err instanceof FirebaseAuthError ? err.statusCode : 500;
    res.status(code).json({ error: err instanceof Error ? err.message : 'Failed to load job order events.' });
  }
});

app.get('/api/recipes/:id/history', requireAuth, async (req, res) => {
  try {
    const token = String(req.headers['x-firebase-token'] || '').trim();
    const limit = Number(req.query.limit) || 25;
    const history = await fetchRecipeHistory(token, req.params.id, limit);
    res.json(history);
  } catch (err) {
    const code = err instanceof FirebaseAuthError ? err.statusCode : 500;
    res.status(code).json({ error: err instanceof Error ? err.message : 'Failed to load recipe history.' });
  }
});

app.get('/api/batches', requireAuth, async (req, res) => {
  try {
    const token = String(req.headers['x-firebase-token'] || '').trim();
    const limit = Number(req.query.limit) || 25;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const jobOrderId = typeof req.query.jobOrderId === 'string' ? req.query.jobOrderId : undefined;
    const page = await fetchPaginatedCollection<BatchRun>(token, 'batches', {
      limit,
      cursor,
      filters: { status, jobOrderId }
    });
    res.json(page);
  } catch (err) {
    const code = err instanceof FirebaseAuthError ? err.statusCode : 500;
    res.status(code).json({ error: err instanceof Error ? err.message : 'Failed to load batches.' });
  }
});

app.get('/api/movements', requireAuth, async (req, res) => {
  try {
    const token = String(req.headers['x-firebase-token'] || '').trim();
    const limit = Number(req.query.limit) || 25;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const type = typeof req.query.type === 'string' ? req.query.type : undefined;
    const materialId = typeof req.query.materialId === 'string' ? req.query.materialId : undefined;
    const page = await fetchPaginatedCollection<StockMovement>(token, 'movements', {
      limit,
      cursor,
      filters: { type, materialId }
    });
    res.json(page);
  } catch (err) {
    const code = err instanceof FirebaseAuthError ? err.statusCode : 500;
    res.status(code).json({ error: err instanceof Error ? err.message : 'Failed to load stock movements.' });
  }
});

app.get('/api/calibration-logs', requireAuth, async (req, res) => {
  try {
    const token = String(req.headers['x-firebase-token'] || '').trim();
    const limit = Number(req.query.limit) || 25;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const scaleId = typeof req.query.scaleId === 'string' ? req.query.scaleId : undefined;
    const page = await fetchPaginatedCollection<ScaleCalibrationRecord>(token, 'calibrationLogs', {
      limit,
      cursor,
      filters: { scaleId }
    });
    res.json(page);
  } catch (err) {
    const code = err instanceof FirebaseAuthError ? err.statusCode : 500;
    res.status(code).json({ error: err instanceof Error ? err.message : 'Failed to load calibration logs.' });
  }
});

app.get('/api/audit-trail', requireAuth, async (req, res) => {
  try {
    const token = String(req.headers['x-firebase-token'] || '').trim();
    const limit = Number(req.query.limit) || 25;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const operator = typeof req.query.operator === 'string' ? req.query.operator : undefined;
    const page = await fetchPaginatedCollection<AuditTrailEntry>(token, 'auditTrail', {
      limit,
      cursor,
      filters: { category, operator }
    });
    res.json(page);
  } catch (err) {
    const code = err instanceof FirebaseAuthError ? err.statusCode : 500;
    res.status(code).json({ error: err instanceof Error ? err.message : 'Failed to load audit trail.' });
  }
});

// Update global display weight unit ('kg' | 'g', Master Admin only) and/or touchscreen resolution & UI settings
app.patch('/api/system-settings', requireAuth, (req, res) => {
  const user = req.authUser!;
  const body = (req.body ?? {}) as {
    weightUnit?: WeightDisplayUnit;
    touchscreenSettings?: TouchscreenUiSettings;
  };

  if (body.weightUnit === undefined && body.touchscreenSettings === undefined) {
    res.status(400).json({ error: 'Provide weightUnit or touchscreenSettings to update.' });
    return;
  }

  if (body.weightUnit !== undefined) {
    if (user.role !== 'Administrator') {
      res.status(403).json({
        error: 'Only Master Admin (Administrator) can change the system weight display unit.'
      });
      return;
    }
    if (body.weightUnit !== 'kg' && body.weightUnit !== 'g') {
      res.status(400).json({ error: 'Invalid weight unit. Choose "kg" or "g".' });
      return;
    }
  }

  const canConfigureTouchscreen =
    user.role === 'Administrator' ||
    user.role === 'Supervisor' ||
    hasPermission(user, 'action:scaleConfig') ||
    hasPermission(user, 'action:userAdmin');

  if (body.touchscreenSettings !== undefined) {
    if (!canConfigureTouchscreen) {
      res.status(403).json({
        error:
          'Only Administrators, Supervisors, or users with Scale/Admin access can change touchscreen display settings.'
      });
      return;
    }
    if (
      !body.touchscreenSettings ||
      typeof body.touchscreenSettings !== 'object' ||
      Array.isArray(body.touchscreenSettings)
    ) {
      res.status(400).json({ error: 'Invalid touchscreen settings payload.' });
      return;
    }
  }

  const db = loadDatabase();
  const prevUnit = db.systemSettings?.weightUnit ?? 'kg';
  const nextUnit = body.weightUnit ?? prevUnit;
  const nextTouchscreen =
    body.touchscreenSettings !== undefined
      ? normalizeTouchscreenSettings(body.touchscreenSettings)
      : normalizeTouchscreenSettings(db.systemSettings?.touchscreenSettings);

  const nextSettings: SystemSettings = {
    weightUnit: nextUnit,
    touchscreenSettings: nextTouchscreen,
    ...(db.systemSettings?.jobHoldAccessBackfilled ? { jobHoldAccessBackfilled: true } : {}),
    ...(db.systemSettings?.counters ? { counters: db.systemSettings.counters } : {}),
    updatedBy: user.name,
    updatedAt: new Date().toISOString()
  };
  db.systemSettings = nextSettings;

  if (body.weightUnit !== undefined && body.weightUnit !== prevUnit) {
    recordAudit(db, {
      category: 'Data Exchange',
      entityRef: 'SYSTEM-UNIT',
      action: `Display Weight Unit Changed (${prevUnit} → ${nextUnit})`,
      details: `Master Admin ${user.name} set global display weight unit to ${nextUnit === 'g' ? 'grams (g)' : 'kilograms (kg)'}.`,
      operator: user.name
    });
  }

  if (body.touchscreenSettings !== undefined) {
    const resLabel =
      nextTouchscreen.resolutionPreset === 'custom'
        ? `${nextTouchscreen.customWidthPx}x${nextTouchscreen.customHeightPx}`
        : nextTouchscreen.resolutionPreset;
    recordAudit(db, {
      category: 'Calibration',
      entityRef: 'TOUCHSCREEN-UI',
      action: `Touchscreen Display & UI Settings Updated (${resLabel})`,
      details: `${user.name} set resolution preset to ${resLabel}, fit mode ${nextTouchscreen.fitMode}, UI zoom ${nextTouchscreen.uiScalePct}%, density ${nextTouchscreen.density}, readout ${nextTouchscreen.readoutSize}, radial gauge ${nextTouchscreen.showRadialGauge ? 'shown' : 'hidden'}.`,
      operator: user.name
    });
  }

  saveDatabase(db);
  res.json(nextSettings);
});

// Create a new raw material SKU (Administrator)
app.post('/api/materials', requirePerm('action:skuCreate'), (req, res) => {
  const body = req.body as Partial<RawMaterial>;
  if (!body.sku?.trim() || !body.name?.trim() || !body.category) {
    res.status(400).json({ error: 'SKU, material name, and category are required.' });
    return;
  }

  const db = loadDatabase();
  const skuUpper = body.sku.trim().toUpperCase();
  if (db.materials.some((m) => m.sku.toUpperCase() === skuUpper)) {
    res.status(409).json({ error: `Material SKU ${skuUpper} already exists.` });
    return;
  }

  const rawTol = Number(body.defaultTolerancePct);
  const defaultTolerancePct =
    Number.isFinite(rawTol) && rawTol > 0
      ? Math.round(Math.min(25, Math.max(0.01, rawTol)) * 100) / 100
      : 0.5;

  const validPackingUnits = ['Bag', 'Drum', 'Pail', 'Carton', 'Box', 'Tote', 'Bulk'] as const;
  const requestedPackUnit =
    typeof body.packingUnit === 'string'
      ? validPackingUnits.find((u) => u.toLowerCase() === body.packingUnit!.trim().toLowerCase())
      : undefined;
  const rawBagWeight = Number(body.bagWeightKg);
  const bagWeightKg =
    Number.isFinite(rawBagWeight) && rawBagWeight > 0
      ? Math.round(Math.min(100000, rawBagWeight) * 1000) / 1000
      : undefined;
  const packingUnit = requestedPackUnit ?? (bagWeightKg ? 'Bag' : undefined);
  const preWeighedBag = Boolean(body.preWeighedBag && bagWeightKg);

  const newMaterial: RawMaterial = {
    id: makeId('mat'),
    sku: skuUpper,
    name: body.name.trim(),
    category: body.category,
    defaultUnitCostPerKg: Math.max(0, Number(body.defaultUnitCostPerKg) || 0),
    reorderPointKg: Math.max(0, Number(body.reorderPointKg) || 0),
    allergens: Array.isArray(body.allergens) ? (body.allergens as Allergen[]) : [],
    storageRequirement: body.storageRequirement || 'Dry (<55% RH)',
    defaultTolerancePct,
    activeContentPct: Math.min(100, Math.max(1, Number(body.activeContentPct) || 100)),
    ...(packingUnit ? { packingUnit } : {}),
    ...(bagWeightKg ? { bagWeightKg } : {}),
    ...(preWeighedBag ? { preWeighedBag: true } : {}),
    ghsHazards: Array.isArray(body.ghsHazards) && body.ghsHazards.length > 0
      ? (body.ghsHazards as GhsHazard[])
      : ['None'],
    ghsSafetyText: body.ghsSafetyText?.trim() || undefined,
    barcode: body.barcode?.trim() || `${skuUpper}-RM`,
    nutritionPer100g: {
      calories: Number(body.nutritionPer100g?.calories) || 0,
      proteinG: Number(body.nutritionPer100g?.proteinG) || 0,
      fatG: Number(body.nutritionPer100g?.fatG) || 0,
      carbsG: Number(body.nutritionPer100g?.carbsG) || 0,
      sugarG: Number(body.nutritionPer100g?.sugarG) || 0,
      sodiumMg: Number(body.nutritionPer100g?.sodiumMg) || 0
    }
  };

  db.materials.push(newMaterial);
  const packSummary = bagWeightKg
    ? `, ${bagWeightKg} kg/${packingUnit ?? 'Bag'}`
    : packingUnit === 'Bulk'
    ? ', Bulk'
    : '';
  recordAudit(db, {
    category: 'Data Exchange',
    entityRef: newMaterial.sku,
    action: 'Raw Material SKU Registered',
    details: `${newMaterial.name} (${newMaterial.activeContentPct}% active, ±${defaultTolerancePct}% tol${packSummary})`,
    operator: req.authUser?.name || 'Administrator'
  });
  saveDatabase(db);
  res.status(201).json(newMaterial);
});

// Update an individual raw material SKU's tolerance and specs
app.patch(
  '/api/materials/:id',
  requireAnyPerm(['action:skuCreate', 'action:recipeEdit', 'action:lotQa']),
  (req, res) => {
    const { id } = req.params;
    const body = req.body as Partial<RawMaterial> & { syncDraftRecipes?: boolean };

    const db = loadDatabase();
    const mat = db.materials.find((m) => m.id === id);
    if (!mat) {
      res.status(404).json({ error: 'Raw material SKU not found.' });
      return;
    }

    const prevTol = mat.defaultTolerancePct ?? 0.5;
    if (body.defaultTolerancePct !== undefined) {
      const parsedTol = Number(body.defaultTolerancePct);
      if (!Number.isFinite(parsedTol) || parsedTol < 0.01 || parsedTol > 25) {
        res.status(400).json({
          error: 'Individual raw material tolerance must be between ±0.01% and ±25.00%.'
        });
        return;
      }
      mat.defaultTolerancePct = Math.round(parsedTol * 100) / 100;
    }

    if (body.name !== undefined && body.name.trim()) {
      mat.name = body.name.trim();
    }
    if (body.category !== undefined) {
      mat.category = body.category;
    }
    if (body.defaultUnitCostPerKg !== undefined && Number.isFinite(Number(body.defaultUnitCostPerKg))) {
      mat.defaultUnitCostPerKg = Math.max(0, Number(body.defaultUnitCostPerKg));
    }
    if (body.reorderPointKg !== undefined && Number.isFinite(Number(body.reorderPointKg))) {
      mat.reorderPointKg = Math.max(0, Number(body.reorderPointKg));
    }
    if (body.storageRequirement !== undefined) {
      mat.storageRequirement = body.storageRequirement;
    }
    if (body.activeContentPct !== undefined && Number.isFinite(Number(body.activeContentPct))) {
      mat.activeContentPct = Math.min(100, Math.max(1, Number(body.activeContentPct)));
    }
    if (Array.isArray(body.allergens)) {
      mat.allergens = body.allergens;
    }
    if (Array.isArray(body.ghsHazards) && body.ghsHazards.length > 0) {
      mat.ghsHazards = body.ghsHazards;
    }
    if (body.ghsSafetyText !== undefined) {
      mat.ghsSafetyText = body.ghsSafetyText.trim() || undefined;
    }
    const validPackingUnits = ['Bag', 'Drum', 'Pail', 'Carton', 'Box', 'Tote', 'Bulk'] as const;
    if (body.packingUnit !== undefined) {
      const matched =
        typeof body.packingUnit === 'string'
          ? validPackingUnits.find((u) => u.toLowerCase() === body.packingUnit!.trim().toLowerCase())
          : undefined;
      if (matched) {
        mat.packingUnit = matched;
      } else {
        delete mat.packingUnit;
      }
    }
    if (body.bagWeightKg !== undefined) {
      const parsedBag = Number(body.bagWeightKg);
      if (Number.isFinite(parsedBag) && parsedBag > 0) {
        mat.bagWeightKg = Math.round(Math.min(100000, parsedBag) * 1000) / 1000;
        if (!mat.packingUnit) mat.packingUnit = 'Bag';
      } else {
        delete mat.bagWeightKg;
        delete mat.preWeighedBag;
      }
    }
    if (body.preWeighedBag !== undefined) {
      if (body.preWeighedBag && mat.bagWeightKg && mat.bagWeightKg > 0) {
        mat.preWeighedBag = true;
      } else {
        delete mat.preWeighedBag;
      }
    }

    let syncedDraftCount = 0;
    if (body.syncDraftRecipes && mat.defaultTolerancePct !== undefined) {
      for (const recipe of db.recipes) {
        if (recipe.status === 'Draft') {
          let touched = false;
          for (const ing of recipe.ingredients) {
            if (ing.materialId === mat.id) {
              ing.tolerancePct = mat.defaultTolerancePct;
              touched = true;
            }
          }
          if (touched) syncedDraftCount += 1;
        }
      }
    }

    const nextTol = mat.defaultTolerancePct ?? 0.5;
    const packDesc = mat.bagWeightKg
      ? `, Packing ${mat.bagWeightKg} kg/${mat.packingUnit ?? 'Bag'}`
      : mat.packingUnit === 'Bulk'
      ? ', Packing Bulk'
      : '';
    recordAudit(db, {
      category: 'Data Exchange',
      entityRef: mat.sku,
      action: 'Raw Material Tolerance & Specs Updated',
      details: `${mat.name}: Default tolerance ±${prevTol}% -> ±${nextTol}%${packDesc}${
        syncedDraftCount > 0 ? ` (synced to ${syncedDraftCount} draft recipe(s))` : ''
      }.`,
      operator: req.authUser?.name || 'Administrator'
    });

    saveDatabase(db);
    res.json(mat);
  }
);

// Receive a new raw material inventory lot
app.post('/api/lots', requirePerm('action:receiveLot'), asyncHandler(async (req, res) => {
  const body = req.body as Partial<InventoryLot> & { poReference?: string };
  if (!body.materialId || !body.lotCode?.trim() || !body.expiryDate) {
    res.status(400).json({
      error: 'Material, lot code, and expiry date are required.'
    });
    return;
  }

  const expiryDate = String(body.expiryDate).trim();
  if (!isValidIsoDate(expiryDate)) {
    res.status(400).json({ error: 'Expiry date must be a valid calendar date in YYYY-MM-DD format.' });
    return;
  }

  const receivedDate = body.receivedDate ? String(body.receivedDate).trim() : localTodayIso();
  if (!isValidIsoDate(receivedDate)) {
    res.status(400).json({ error: 'Received date must be a valid calendar date in YYYY-MM-DD format.' });
    return;
  }

  const qtyKg = roundKg(Number(body.qtyInitialKg));
  if (!Number.isFinite(qtyKg) || qtyKg <= 0) {
    res.status(400).json({ error: 'Received quantity must be greater than 0 kg.' });
    return;
  }

  const normalizedCode = body.lotCode.trim().toUpperCase();
  const firebaseToken = getFirebaseToken(req);
  if (firebaseToken) {
    const existingCloud = await findLotByCodeInFirestore(firebaseToken, normalizedCode);
    if (existingCloud) {
      res.status(409).json({ error: `Lot code ${normalizedCode} already exists.` });
      return;
    }
  }

  const db = loadDatabase();
  const material = db.materials.find((m) => m.id === body.materialId);
  if (!material) {
    res.status(404).json({ error: 'Selected raw material SKU was not found.' });
    return;
  }

  if (db.lots.some((l) => l.lotCode.toUpperCase() === normalizedCode)) {
    res.status(409).json({ error: `Lot code ${normalizedCode} already exists.` });
    return;
  }

  const canDirectRelease = hasPermission(req.authUser, 'action:lotQa');
  const qaStatus: QaStatus =
    canDirectRelease && body.qaStatus === 'Released'
      ? 'Released'
      : body.qaStatus === 'Hold'
      ? 'Hold'
      : 'Quarantine';
  const coaNumber = body.coaNumber?.trim() ? body.coaNumber.trim().toUpperCase() : 'N/A';

  const rawCostProvided =
    body.unitCostPerKg !== undefined &&
    body.unitCostPerKg !== null &&
    String(body.unitCostPerKg).trim() !== '';
  const parsedCost = rawCostProvided ? Number(body.unitCostPerKg) : NaN;
  const unitCostPerKg =
    rawCostProvided && Number.isFinite(parsedCost) && parsedCost >= 0
      ? parsedCost
      : material.defaultUnitCostPerKg ?? 0;

  const newLot: InventoryLot = {
    id: makeId('lot'),
    lotCode: normalizedCode,
    materialId: material.id,
    supplierName: body.supplierName?.trim() || '',
    coaNumber,
    receivedDate,
    expiryDate,
    qtyInitialKg: qtyKg,
    qtyAvailableKg: qtyKg,
    qtyReservedKg: 0,
    unitCostPerKg,
    qaStatus,
    qaVerifiedBy: qaStatus === 'Released' ? req.authUser!.name : undefined,
    qaNotes: body.qaNotes?.trim() || undefined,
    storageZone: body.storageZone?.trim() || 'Receiving Bay'
  };

  db.lots.unshift(newLot);
  addMovement(db, {
    type: 'Receive',
    lotId: newLot.id,
    lotCode: newLot.lotCode,
    materialId: material.id,
    materialName: material.name,
    deltaKg: qtyKg,
    balanceAfterKg: qtyKg,
    referenceId: body.poReference?.trim() || newLot.coaNumber,
    operator: req.authUser!.name,
    notes: `Received lot ${newLot.lotCode} (${newLot.qaStatus})`
  });

  saveDatabase(db);
  res.status(201).json(newLot);
}));

// Update lot QA status or perform an audited inventory adjustment
app.patch('/api/lots/:id/qa', requirePerm('action:lotQa'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    qaStatus?: QaStatus;
    qaNotes?: string;
    adjustDeltaKg?: number;
    adjustmentReason?: string;
  };

  const firebaseToken = getFirebaseToken(req);
  if (firebaseToken) {
    await ensureDocsLoaded(firebaseToken, 'lots', [id]);
  }

  const db = loadDatabase();
  const lot = db.lots.find((l) => l.id === id);
  if (!lot) {
    res.status(404).json({ error: 'Inventory lot not found.' });
    return;
  }

  const VALID_QA_STATUSES: QaStatus[] = ['Released', 'Quarantine', 'Hold'];
  if (body.qaStatus !== undefined) {
    if (!VALID_QA_STATUSES.includes(body.qaStatus)) {
      res.status(400).json({ error: 'Invalid QA status. Must be Released, Quarantine, or Hold.' });
      return;
    }
    if (lot.qtyReservedKg > 0 && body.qaStatus !== 'Released') {
      res.status(400).json({
        error: `Cannot change status to ${body.qaStatus} while ${lot.qtyReservedKg.toFixed(3)} kg is reserved for an active batch.`
      });
      return;
    }
  }

  let hasDelta = false;
  let delta = 0;
  let nextQty = lot.qtyAvailableKg;
  if (body.adjustDeltaKg !== undefined && String(body.adjustDeltaKg).trim() !== '') {
    const rawDelta = Number(body.adjustDeltaKg);
    if (!Number.isFinite(rawDelta)) {
      res.status(400).json({ error: 'Adjustment quantity must be a finite number.' });
      return;
    }
    if (rawDelta !== 0) {
      hasDelta = true;
      delta = roundKg(rawDelta);
      nextQty = roundKg(lot.qtyAvailableKg + delta);
      if (nextQty < lot.qtyReservedKg) {
        res.status(400).json({
          error: `Cannot reduce stock below reserved batch quantity (${lot.qtyReservedKg.toFixed(3)} kg).`
        });
        return;
      }
    }
  }

  const actorName = req.authUser!.name;
  const material = db.materials.find((m) => m.id === lot.materialId);

  if (body.qaStatus !== undefined) {
    lot.qaStatus = body.qaStatus;
    lot.qaVerifiedBy = actorName;
    if (body.qaNotes !== undefined) {
      lot.qaNotes = body.qaNotes.trim();
    }
  }

  if (hasDelta) {
    lot.qtyAvailableKg = nextQty;
    addMovement(db, {
      type: delta < 0 ? 'Scrap / Waste' : 'QA Adjustment',
      lotId: lot.id,
      lotCode: lot.lotCode,
      materialId: lot.materialId,
      materialName: material?.name || lot.materialId,
      deltaKg: delta,
      balanceAfterKg: nextQty,
      referenceId: 'QA-ADJ',
      operator: actorName,
      notes: body.adjustmentReason?.trim() || 'Manual lot cycle-count / QA adjustment'
    });
  }

  saveDatabase(db);
  res.json(lot);
}));

function suggestNextRevision(currentRevision: string): string {
  const match = currentRevision.trim().match(/^(.*?)(\d+)(?:\.(\d+))?$/);
  if (match) {
    const prefix = match[1] ?? '';
    const major = Number(match[2]);
    const minor = match[3] !== undefined ? Number(match[3]) : null;
    if (minor !== null && Number.isFinite(minor)) {
      return `${prefix}${major}.${minor + 1}`;
    }
    if (Number.isFinite(major)) {
      return `${prefix}${major + 1}.0`;
    }
  }
  return `${currentRevision.trim()}.1`;
}

function summarizeRecipeChanges(
  prev: Recipe,
  next: {
    standardBatchSizeKg?: number;
    expectedYieldPct?: number;
    shelfLifeDays?: number;
    confidential?: boolean;
    ingredients?: RecipeIngredient[];
    revision?: string;
  },
  materials: RawMaterial[]
): string {
  const notes: string[] = [];
  if (next.revision && next.revision !== prev.revision) {
    notes.push(`Revision ${prev.revision} → ${next.revision}`);
  }
  if (
    typeof next.standardBatchSizeKg === 'number' &&
    Math.abs(next.standardBatchSizeKg - prev.standardBatchSizeKg) > 0.001
  ) {
    notes.push(`Std batch ${prev.standardBatchSizeKg} kg → ${next.standardBatchSizeKg} kg`);
  }
  if (
    typeof next.expectedYieldPct === 'number' &&
    Math.abs(next.expectedYieldPct - prev.expectedYieldPct) > 0.01
  ) {
    notes.push(`Yield ${prev.expectedYieldPct}% → ${next.expectedYieldPct}%`);
  }
  if (typeof next.shelfLifeDays === 'number' && next.shelfLifeDays !== prev.shelfLifeDays) {
    notes.push(`Shelf life ${prev.shelfLifeDays}d → ${next.shelfLifeDays}d`);
  }
  if (typeof next.confidential === 'boolean' && next.confidential !== Boolean(prev.confidential)) {
    notes.push(`Confidential mode ${next.confidential ? 'enabled' : 'disabled'}`);
  }
  if (Array.isArray(next.ingredients)) {
    const prevMap = new Map(prev.ingredients.map((i) => [i.materialId, i]));
    const nextMap = new Map(next.ingredients.map((i) => [i.materialId, i]));
    let ingDiffs = 0;
    for (const [matId, nIng] of nextMap) {
      const pIng = prevMap.get(matId);
      const matName = materials.find((m) => m.id === matId)?.sku ?? matId;
      if (!pIng) {
        ingDiffs += 1;
        if (ingDiffs <= 3) notes.push(`Added ${matName} (${nIng.percentage.toFixed(2)}%)`);
      } else if (Math.abs(pIng.percentage - nIng.percentage) > 0.001) {
        ingDiffs += 1;
        if (ingDiffs <= 3) {
          notes.push(`${matName}: ${pIng.percentage.toFixed(2)}% → ${nIng.percentage.toFixed(2)}%`);
        }
      }
    }
    for (const [matId] of prevMap) {
      if (!nextMap.has(matId)) {
        ingDiffs += 1;
        const matName = materials.find((m) => m.id === matId)?.sku ?? matId;
        if (ingDiffs <= 3) notes.push(`Removed ${matName}`);
      }
    }
    if (ingDiffs > 3) {
      notes.push(`+${ingDiffs - 3} more ingredient change(s)`);
    }
  }
  return notes.length > 0 ? notes.join('; ') : 'Updated formulation parameters.';
}

// Create a master formulation
app.post('/api/recipes', requirePerm('action:recipeEdit'), (req, res) => {
  const actor = req.authUser!;
  const body = req.body as Partial<Recipe> & { changeSummary?: string };
  if (!body.code?.trim() || !body.name?.trim() || !Array.isArray(body.ingredients) || body.ingredients.length === 0) {
    res.status(400).json({ error: 'Formulation code, name, and at least one ingredient are required.' });
    return;
  }

  const requestedStatus: RecipeStatus = body.status || 'Draft';
  if (requestedStatus !== 'Draft' && requestedStatus !== 'Pending QA') {
    res.status(400).json({
      error: 'New formulations can only be created as Draft or Pending QA. Approve them through the QA workflow.'
    });
    return;
  }

  const db = loadDatabase();
  const normalizedCode = body.code.trim().toUpperCase();
  const revision = body.revision?.trim() || 'Rev 1.0';
  if (db.recipes.some((r) => r.code.toUpperCase() === normalizedCode && r.revision === revision)) {
    res.status(409).json({ error: `Formulation ${normalizedCode} (${revision}) already exists.` });
    return;
  }

  const sumPct = body.ingredients.reduce((acc, item) => acc + Number(item.percentage || 0), 0);
  if (Math.abs(sumPct - 100) > 0.05) {
    res.status(400).json({
      error: `Formulation ingredient percentages must total 100.00% (currently ${sumPct.toFixed(2)}%).`
    });
    return;
  }

  const standardBatchSizeKg = roundKg(Number(body.standardBatchSizeKg));
  if (!Number.isFinite(standardBatchSizeKg) || standardBatchSizeKg <= 0) {
    res.status(400).json({ error: 'Standard batch size must be greater than 0 kg.' });
    return;
  }

  const validIngredients: RecipeIngredient[] = [];
  for (const ing of body.ingredients) {
    const mat = db.materials.find((m) => m.id === ing.materialId);
    if (!mat) {
      res.status(400).json({ error: `Invalid raw material ID: ${ing.materialId}` });
      return;
    }
    const rawTol = Number(ing.tolerancePct);
    const tol =
      Number.isFinite(rawTol) && rawTol > 0
        ? Math.round(Math.min(25, Math.max(0.01, rawTol)) * 100) / 100
        : (mat.defaultTolerancePct ?? 0.5);
    validIngredients.push({
      materialId: ing.materialId,
      percentage: Math.round(Number(ing.percentage) * 1000) / 1000,
      tolerancePct: tol,
      stage: ing.stage || 'Dry Blend'
    });
  }

  const nowIso = new Date().toISOString();
  const initialAction: RecipeWorkflowAction =
    requestedStatus === 'Pending QA' ? 'Submitted for QA' : 'Created';

  const initialHistory: RecipeApprovalHistoryEntry = {
    id: makeId('rah'),
    timestamp: nowIso,
    revision,
    action: initialAction,
    fromStatus: 'Draft',
    toStatus: requestedStatus,
    actor: actor.name,
    actorRole: actor.role,
    comment: body.changeSummary?.trim() || 'Created master formulation record.'
  };

  const newRecipe: Recipe = {
    id: makeId('rec'),
    code: normalizedCode,
    name: body.name.trim(),
    revision,
    status: requestedStatus,
    confidential: Boolean(body.confidential),
    category: body.category?.trim() || 'General Production',
    standardBatchSizeKg,
    expectedYieldPct: Math.min(100, Math.max(50, Number(body.expectedYieldPct) || 96.0)),
    shelfLifeDays: Math.max(1, Math.round(Number(body.shelfLifeDays) || 180)),
    targetSpecs: {
      weighingTolerance: body.targetSpecs?.weighingTolerance || '±0.5% Macro / ±0.1% Micro',
      requiredScaleClass: body.targetSpecs?.requiredScaleClass || 'Micro (PR 5220) + Bench (PR 5410)',
      dosingSequence: body.targetSpecs?.dosingSequence || 'Dry Blend -> Wet Emulsion -> Inclusion',
      containerTarget: body.targetSpecs?.containerTarget || `${standardBatchSizeKg} kg Batch Tote`
    },
    storageInstructions: body.storageInstructions?.trim() || 'Seal weighed containers immediately; store at 15–22°C.',
    ingredients: validIngredients,
    ccpSteps: Array.isArray(body.ccpSteps) && body.ccpSteps.length > 0
      ? body.ccpSteps
      : [
          {
            id: makeId('ccp'),
            stepName: 'Scale Zero & Check-Weight Span Verification',
            criticalLimit: 'Deviation ≤ ±1.0 g (Micro) / ±5.0 g (Bench)',
            monitoringMethod: 'F1/M1 Reference Check Weight'
          }
        ],
    updatedAt: nowIso.slice(0, 10),
    approvedBy: 'Pending QA Approval',
    submittedForQaAt: requestedStatus === 'Pending QA' ? nowIso : undefined,
    submittedForQaBy: requestedStatus === 'Pending QA' ? actor.name : undefined,
    submittedForQaById: requestedStatus === 'Pending QA' ? actor.id : undefined,
    approvalHistory: [initialHistory],
    versionHistory: []
  };

  newRecipe.processSteps =
    Array.isArray(body.processSteps) && body.processSteps.length > 0
      ? body.processSteps
      : defaultProcessStepsForRecipe(newRecipe as Recipe);

  db.recipes.unshift(newRecipe);
  recordAudit(db, {
    category: 'Recipe Governance',
    entityRef: `${newRecipe.code} (${newRecipe.revision})`,
    action: `Recipe ${initialAction}`,
    details: `Created ${newRecipe.name} in ${newRecipe.status} status (${newRecipe.ingredients.length} ingredients, ${newRecipe.standardBatchSizeKg} kg std batch).`,
    operator: actor.name
  });
  saveDatabase(db);
  res.status(201).json(newRecipe);
});

// Update an existing recipe formulation (automatically snapshots previous revision on formula/spec changes)
app.put('/api/recipes/:id', requirePerm('action:recipeEdit'), (req, res) => {
  const actor = req.authUser!;
  const { id } = req.params;
  const body = req.body as Partial<Recipe> & { changeSummary?: string };
  const db = loadDatabase();
  const recipe = db.recipes.find((r) => r.id === id);
  if (!recipe) {
    res.status(404).json({ error: 'Recipe formulation not found.' });
    return;
  }

  if (recipe.status === 'Archived') {
    res.status(400).json({
      error: 'Archived formulations are locked and cannot be modified. Create a new revision instead.'
    });
    return;
  }

  if (body.status === 'Approved' && recipe.status !== 'Approved') {
    res.status(400).json({
      error: 'Approve formulations through POST /api/recipes/:id/workflow after QA review.'
    });
    return;
  }

  let nextIngredients: RecipeIngredient[] | undefined;
  if (Array.isArray(body.ingredients)) {
    const sumPct = body.ingredients.reduce((acc, item) => acc + Number(item.percentage || 0), 0);
    if (Math.abs(sumPct - 100) > 0.05) {
      res.status(400).json({
        error: `Formulation percentages must sum to 100.00% (currently ${sumPct.toFixed(2)}%).`
      });
      return;
    }
    for (const ing of body.ingredients) {
      if (!db.materials.some((m) => m.id === ing.materialId)) {
        res.status(400).json({ error: `Invalid raw material ID: ${ing.materialId}` });
        return;
      }
    }
    nextIngredients = body.ingredients.map((ing) => {
      const mat = db.materials.find((m) => m.id === ing.materialId);
      const rawTol = Number(ing.tolerancePct);
      const tol =
        Number.isFinite(rawTol) && rawTol > 0
          ? Math.round(Math.min(25, Math.max(0.01, rawTol)) * 100) / 100
          : (mat?.defaultTolerancePct ?? 0.5);
      return {
        materialId: ing.materialId,
        percentage: Math.round(Number(ing.percentage) * 1000) / 1000,
        tolerancePct: tol,
        stage: ing.stage || 'Dry Blend'
      };
    });
  }

  const nextRevision = body.revision?.trim() || recipe.revision;
  const nextBatchSize = body.standardBatchSizeKg ? roundKg(Number(body.standardBatchSizeKg)) : recipe.standardBatchSizeKg;
  const nextYield = body.expectedYieldPct ? Number(body.expectedYieldPct) : recipe.expectedYieldPct;
  const nextShelfLife = body.shelfLifeDays ? Math.round(Number(body.shelfLifeDays)) : recipe.shelfLifeDays;
  const nextConfidential = body.confidential !== undefined ? Boolean(body.confidential) : Boolean(recipe.confidential);

  const formulaChanged =
    nextRevision !== recipe.revision ||
    Math.abs(nextBatchSize - recipe.standardBatchSizeKg) > 0.001 ||
    Math.abs(nextYield - recipe.expectedYieldPct) > 0.01 ||
    nextShelfLife !== recipe.shelfLifeDays ||
    nextConfidential !== Boolean(recipe.confidential) ||
    (nextIngredients !== undefined &&
      JSON.stringify(nextIngredients) !== JSON.stringify(recipe.ingredients));

  const autoSummary = summarizeRecipeChanges(
    recipe,
    {
      revision: nextRevision,
      standardBatchSizeKg: nextBatchSize,
      expectedYieldPct: nextYield,
      shelfLifeDays: nextShelfLife,
      confidential: nextConfidential,
      ingredients: nextIngredients
    },
    db.materials
  );
  const summaryText = body.changeSummary?.trim() || autoSummary;

  if (!Array.isArray(recipe.versionHistory)) {
    recipe.versionHistory = [];
  }
  if (!Array.isArray(recipe.approvalHistory)) {
    recipe.approvalHistory = [];
  }

  if (formulaChanged) {
    const snapshot: RecipeRevisionSnapshot = {
      id: makeId('rvh'),
      revision: recipe.revision,
      status: recipe.status,
      updatedAt: recipe.updatedAt,
      approvedBy: recipe.approvedBy,
      standardBatchSizeKg: recipe.standardBatchSizeKg,
      expectedYieldPct: recipe.expectedYieldPct,
      shelfLifeDays: recipe.shelfLifeDays,
      confidential: recipe.confidential,
      ingredients: recipe.ingredients.map((i) => ({ ...i })),
      changeSummary: summaryText,
      savedBy: actor.name
    };
    recipe.versionHistory.unshift(snapshot);
  }

  const prevStatus = recipe.status;
  if (nextIngredients) recipe.ingredients = nextIngredients;
  if (body.name) recipe.name = body.name.trim();
  recipe.revision = nextRevision;
  if (body.status) recipe.status = body.status;
  recipe.confidential = nextConfidential;
  if (body.category) recipe.category = body.category.trim();
  recipe.standardBatchSizeKg = nextBatchSize;
  recipe.expectedYieldPct = nextYield;
  recipe.shelfLifeDays = nextShelfLife;
  if (body.targetSpecs) recipe.targetSpecs = body.targetSpecs;
  if (body.storageInstructions) recipe.storageInstructions = body.storageInstructions.trim();
  if (Array.isArray(body.ccpSteps)) recipe.ccpSteps = body.ccpSteps;

  const nowIso = new Date().toISOString();
  recipe.updatedAt = nowIso.slice(0, 10);

  if (recipe.status === 'Pending QA' && prevStatus !== 'Pending QA') {
    recipe.submittedForQaAt = nowIso;
    recipe.submittedForQaBy = actor.name;
    recipe.submittedForQaById = actor.id;
  }

  const historyAction: RecipeWorkflowAction =
    prevStatus !== recipe.status && recipe.status === 'Approved'
      ? 'Approved'
      : prevStatus !== recipe.status && recipe.status === 'Pending QA'
        ? 'Submitted for QA'
        : prevStatus !== recipe.status && recipe.status === 'Archived'
          ? 'Archived'
          : 'Updated';

  recipe.approvalHistory.unshift({
    id: makeId('rah'),
    timestamp: nowIso,
    revision: recipe.revision,
    action: historyAction,
    fromStatus: prevStatus,
    toStatus: recipe.status,
    actor: actor.name,
    actorRole: actor.role,
    comment: summaryText
  });

  recordAudit(db, {
    category: 'Recipe Governance',
    entityRef: `${recipe.code} (${recipe.revision})`,
    action: `Recipe ${historyAction}`,
    details: summaryText,
    operator: actor.name
  });

  saveDatabase(db);
  res.json(recipe);
});

// Create a new controlled revision snapshot (and optionally restore an archived snapshot into a Draft)
app.post('/api/recipes/:id/revise', requirePerm('action:recipeEdit'), asyncHandler(async (req, res) => {
  const actor = req.authUser!;
  const { id } = req.params;
  const body = req.body as {
    newRevision?: string;
    changeSummary?: string;
    restoreFromSnapshotId?: string;
  };
  const db = loadDatabase();
  const recipe = db.recipes.find((r) => r.id === id);
  if (!recipe) {
    res.status(404).json({ error: 'Recipe formulation not found.' });
    return;
  }
  if (recipe.status === 'Archived') {
    res.status(400).json({
      error: 'Archived formulations are locked and cannot be revised in place.'
    });
    return;
  }

  if (!Array.isArray(recipe.versionHistory)) {
    recipe.versionHistory = [];
  }
  if (!Array.isArray(recipe.approvalHistory)) {
    recipe.approvalHistory = [];
  }

  const targetRevision = body.newRevision?.trim() || suggestNextRevision(recipe.revision);
  if (targetRevision === recipe.revision) {
    res.status(400).json({ error: `New revision label must differ from active revision (${recipe.revision}).` });
    return;
  }

  let restoredSnapshot: RecipeRevisionSnapshot | undefined;
  if (body.restoreFromSnapshotId) {
    restoredSnapshot = recipe.versionHistory.find((v) => v.id === body.restoreFromSnapshotId);
    if (!restoredSnapshot) {
      const token = String(req.headers['x-firebase-token'] || '').trim();
      const loaded = await fetchRecipeHistory(token, recipe.id, 50);
      restoredSnapshot = loaded.revisions.find((v) => v.id === body.restoreFromSnapshotId);
    }
    if (!restoredSnapshot) {
      res.status(404).json({ error: 'Historical snapshot not found for restoration.' });
      return;
    }
  }

  const summary =
    body.changeSummary?.trim() ||
    (restoredSnapshot
      ? `Branched ${targetRevision} from historical ${restoredSnapshot.revision} snapshot.`
      : `Created ${targetRevision} draft revision from ${recipe.revision}.`);

  const archivedCurrent: RecipeRevisionSnapshot = {
    id: makeId('rvh'),
    revision: recipe.revision,
    status: recipe.status,
    updatedAt: recipe.updatedAt,
    approvedBy: recipe.approvedBy,
    standardBatchSizeKg: recipe.standardBatchSizeKg,
    expectedYieldPct: recipe.expectedYieldPct,
    shelfLifeDays: recipe.shelfLifeDays,
    confidential: recipe.confidential,
    ingredients: recipe.ingredients.map((i) => ({ ...i })),
    changeSummary: summary,
    savedBy: actor.name
  };
  recipe.versionHistory.unshift(archivedCurrent);

  const prevStatus = recipe.status;
  if (restoredSnapshot) {
    recipe.ingredients = restoredSnapshot.ingredients.map((i) => ({ ...i }));
    recipe.standardBatchSizeKg = restoredSnapshot.standardBatchSizeKg;
    recipe.expectedYieldPct = restoredSnapshot.expectedYieldPct;
    recipe.shelfLifeDays = restoredSnapshot.shelfLifeDays;
    recipe.confidential = restoredSnapshot.confidential;
  }

  const nowIso = new Date().toISOString();
  recipe.revision = targetRevision;
  recipe.status = 'Draft';
  recipe.approvedBy = 'Pending QA Approval';
  recipe.submittedForQaAt = undefined;
  recipe.submittedForQaBy = undefined;
  recipe.submittedForQaById = undefined;
  recipe.updatedAt = nowIso.slice(0, 10);

  recipe.approvalHistory.unshift({
    id: makeId('rah'),
    timestamp: nowIso,
    revision: recipe.revision,
    action: 'New Revision',
    fromStatus: prevStatus,
    toStatus: 'Draft',
    actor: actor.name,
    actorRole: actor.role,
    comment: summary
  });

  recordAudit(db, {
    category: 'Recipe Governance',
    entityRef: `${recipe.code} (${recipe.revision})`,
    action: 'New Recipe Revision',
    details: summary,
    operator: actor.name
  });

  saveDatabase(db);
  res.json(recipe);
}));

// Transition recipe approval workflow status (submit_qa | approve | reject | archive)
app.post('/api/recipes/:id/workflow', requireAuth, (req, res) => {
  const actor = req.authUser!;
  const { id } = req.params;
  const body = req.body as {
    action?: 'submit_qa' | 'approve' | 'reject' | 'archive';
    comment?: string;
  };

  if (!body.action || !['submit_qa', 'approve', 'reject', 'archive'].includes(body.action)) {
    res.status(400).json({ error: 'Valid workflow action (submit_qa, approve, reject, archive) is required.' });
    return;
  }

  const db = loadDatabase();
  const recipe = db.recipes.find((r) => r.id === id);
  if (!recipe) {
    res.status(404).json({ error: 'Recipe formulation not found.' });
    return;
  }

  if (!Array.isArray(recipe.approvalHistory)) {
    recipe.approvalHistory = [];
  }

  const prevStatus = recipe.status;
  const comment = body.comment?.trim() || '';
  const nowIso = new Date().toISOString();
  let historyAction: RecipeWorkflowAction;
  let nextStatus: RecipeStatus;
  let defaultComment: string;

  if (body.action === 'submit_qa') {
    if (!hasPermission(actor, 'action:recipeEdit') && !hasPermission(actor, 'action:jobDispatch')) {
      res.status(403).json({ error: 'Permission denied: Supervisor or Administrator required to submit for QA.' });
      return;
    }
    if (recipe.status !== 'Draft') {
      res.status(400).json({ error: `Only Draft formulations can be submitted for QA review (currently ${recipe.status}).` });
      return;
    }
    const sumPct = recipe.ingredients.reduce((acc, item) => acc + Number(item.percentage || 0), 0);
    if (Math.abs(sumPct - 100) > 0.05) {
      res.status(400).json({
        error: `Cannot submit for QA: formulation percentages must sum to 100.00% (currently ${sumPct.toFixed(2)}%).`
      });
      return;
    }
    nextStatus = 'Pending QA';
    historyAction = 'Submitted for QA';
    recipe.submittedForQaAt = nowIso;
    recipe.submittedForQaBy = actor.name;
    recipe.submittedForQaById = actor.id;
    defaultComment = 'Submitted formulation revision for QA verification and release.';
  } else if (body.action === 'approve') {
    if (!hasPermission(actor, 'action:recipeApprove')) {
      res.status(403).json({ error: 'Permission denied: QA Officer or Administrator required to approve formulations.' });
      return;
    }
    if (recipe.status !== 'Pending QA') {
      res.status(400).json({ error: `Only Pending QA formulations can be approved (currently ${recipe.status}). Submit for QA first.` });
      return;
    }
    const isSelfApproval =
      (recipe.submittedForQaById && recipe.submittedForQaById === actor.id) ||
      (!recipe.submittedForQaById &&
        recipe.submittedForQaBy &&
        recipe.submittedForQaBy.toLowerCase() === actor.name.toLowerCase());
    if (isSelfApproval) {
      res.status(403).json({
        error: 'Separation of duties: the submitter cannot approve their own formulation.'
      });
      return;
    }
    const sumPct = recipe.ingredients.reduce((acc, item) => acc + Number(item.percentage || 0), 0);
    if (Math.abs(sumPct - 100) > 0.05) {
      res.status(400).json({
        error: `Cannot approve formulation: ingredient percentages must sum to 100.00% (currently ${sumPct.toFixed(2)}%).`
      });
      return;
    }
    nextStatus = 'Approved';
    historyAction = 'Approved';
    recipe.approvedBy = `${actor.name} (${actor.role})`;
    defaultComment = 'QA verified ingredient tolerances, CCP checkpoints, and released for production.';
  } else if (body.action === 'reject') {
    if (!hasPermission(actor, 'action:recipeApprove')) {
      res.status(403).json({ error: 'Permission denied: QA Officer or Administrator required to return formulations to Draft.' });
      return;
    }
    if (recipe.status !== 'Pending QA' && recipe.status !== 'Approved') {
      res.status(400).json({ error: `Only Pending QA or Approved formulations can be returned to Draft (currently ${recipe.status}).` });
      return;
    }
    if (!comment) {
      res.status(400).json({ error: 'A QA review comment is required when returning a formulation to Draft.' });
      return;
    }
    nextStatus = 'Draft';
    historyAction = 'Rejected to Draft';
    recipe.approvedBy = 'Returned to Draft by QA';
    defaultComment = comment;
  } else {
    if (!hasPermission(actor, 'action:recipeEdit') && !hasPermission(actor, 'action:recipeApprove')) {
      res.status(403).json({ error: 'Permission denied: QA Officer or Administrator required to archive formulations.' });
      return;
    }
    if (recipe.status === 'Archived') {
      res.status(400).json({ error: 'Formulation is already archived.' });
      return;
    }
    nextStatus = 'Archived';
    historyAction = 'Archived';
    defaultComment = 'Formulation revision archived and locked from new batch dispatch.';
  }

  recipe.status = nextStatus;
  recipe.updatedAt = nowIso.slice(0, 10);

  const finalComment = comment || defaultComment;
  recipe.approvalHistory.unshift({
    id: makeId('rah'),
    timestamp: nowIso,
    revision: recipe.revision,
    action: historyAction,
    fromStatus: prevStatus,
    toStatus: nextStatus,
    actor: actor.name,
    actorRole: actor.role,
    comment: finalComment
  });

  recordAudit(db, {
    category: 'Recipe Governance',
    entityRef: `${recipe.code} (${recipe.revision})`,
    action: `Recipe ${historyAction}`,
    details: `${prevStatus} → ${nextStatus}: ${finalComment}`,
    operator: actor.name
  });

  saveDatabase(db);
  res.json(recipe);
});

// Create a Production Job Order
app.post('/api/job-orders', requirePerm('action:jobDispatch'), (req, res) => {
  const body = req.body as {
    recipeId?: string;
    customerOrOrderRef?: string;
    priority?: JobOrderPriority;
    targetTotalQtyKg?: number;
    batchSizeLimitKg?: number;
    scheduledDate?: string;
    dueDate?: string;
    validUntil?: string;
    autoCancelExpired?: boolean;
    productionLine?: string;
    supervisor?: string;
    notes?: string;
  };

  if (!body.recipeId || !body.supervisor?.trim() || !body.customerOrOrderRef?.trim()) {
    res.status(400).json({
      error: 'Formulation, customer/order reference, and supervisor are required.'
    });
    return;
  }

  const db = loadDatabase();
  const recipe = db.recipes.find((r) => r.id === body.recipeId);
  if (!recipe) {
    res.status(404).json({ error: 'Selected formulation not found.' });
    return;
  }
  if (recipe.status !== 'Approved') {
    res.status(400).json({
      error: `Formulation ${recipe.code} is in ${recipe.status} status and cannot be dispatched until Approved.`
    });
    return;
  }

  const targetTotalQtyKg = roundKg(Number(body.targetTotalQtyKg));
  const batchSizeLimitKg = roundKg(Number(body.batchSizeLimitKg) || recipe.standardBatchSizeKg);
  if (!Number.isFinite(targetTotalQtyKg) || targetTotalQtyKg <= 0) {
    res.status(400).json({ error: 'Target total quantity must be greater than 0 kg.' });
    return;
  }
  if (!Number.isFinite(batchSizeLimitKg) || batchSizeLimitKg <= 0) {
    res.status(400).json({ error: 'Max batch size must be greater than 0 kg.' });
    return;
  }

  const scheduledDate = body.scheduledDate || localTodayIso();
  const dueDate = body.dueDate || addDaysIso(scheduledDate, 2);
  const validUntil = body.validUntil?.trim() || addDaysIso(dueDate, 7);
  const autoCancelExpired = body.autoCancelExpired ?? true;
  const dateStamp = scheduledDate.replace(/-/g, '').slice(2);
  const seq = String(
    nextSeq(
      db,
      'jobOrderSeq',
      db.jobOrders.map((j) => j.jobNumber),
      /(\d+)$/
    )
  ).padStart(2, '0');
  const plannedBatchCount = Math.ceil(targetTotalQtyKg / batchSizeLimitKg);
  const actorName = req.authUser!.name;

  const newJobOrder: JobOrder = {
    id: makeId('jo'),
    jobNumber: `JO-${dateStamp}-${seq}`,
    recipeId: recipe.id,
    recipeCode: recipe.code,
    recipeName: recipe.name,
    recipeRevision: recipe.revision,
    customerOrOrderRef: body.customerOrOrderRef.trim(),
    priority: body.priority || 'Standard',
    status: 'Open',
    targetTotalQtyKg,
    batchSizeLimitKg,
    scheduledDate,
    dueDate,
    validUntil,
    autoCancelExpired,
    productionLine: body.productionLine?.trim() || 'Station 01 - Micro & Bench Scales',
    supervisor: body.supervisor.trim(),
    notes: body.notes?.trim() || '',
    createdAt: new Date().toISOString(),
    batchIds: [],
    eventLogs: [
      {
        id: makeId('evt'),
        timestamp: new Date().toISOString(),
        batchNumber: '—',
        phase: 'Job Dispatch',
        action: 'Job Order Created',
        details: `Scheduled ${targetTotalQtyKg.toFixed(2)} kg (${plannedBatchCount} planned batch${plannedBatchCount > 1 ? 'es' : ''} ≤ ${batchSizeLimitKg.toFixed(0)} kg) for ${body.customerOrOrderRef.trim()}. Valid until ${validUntil}.`,
        operator: actorName,
        status: 'Completed'
      }
    ]
  };

  db.jobOrders.unshift(newJobOrder);
  saveDatabase(db);
  res.status(201).json(newJobOrder);
});

// Spawn the next Batch Run from a Job Order with FEFO allocation
app.post('/api/job-orders/:id/spawn-batch', requirePerm('action:jobDispatch'), (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    batchSizeKg?: number;
    leadOperator?: string;
    productionLine?: string;
    plannedDate?: string;
    preOpSanitationPassed?: boolean;
    allergenCleanVerified?: boolean;
  };

  const db = loadDatabase();
  const jo = db.jobOrders.find((j) => j.id === id);
  if (!jo) {
    res.status(404).json({ error: 'Job order not found.' });
    return;
  }
  if (jo.status === 'Completed' || jo.status === 'Cancelled' || jo.status === 'On Hold') {
    res.status(400).json({ error: `Cannot spawn a batch from a ${jo.status} job order.` });
    return;
  }

  const recipe = db.recipes.find((r) => r.id === jo.recipeId);
  if (!recipe) {
    res.status(404).json({ error: 'Linked formulation not found.' });
    return;
  }
  if (recipe.status !== 'Approved') {
    res.status(400).json({
      error: `Formulation ${recipe.code} is ${recipe.status} and cannot be batched until Approved.`
    });
    return;
  }

  const existingBatches = db.batches.filter(
    (b) => b.jobOrderId === jo.id && b.status !== 'Cancelled'
  );
  const alreadyBatchedKg = existingBatches.reduce((s, b) => s + b.targetBatchSizeKg, 0);
  const remainingKg = Math.max(0, roundKg(jo.targetTotalQtyKg - alreadyBatchedKg));
  const defaultNextKg = Math.min(jo.batchSizeLimitKg, remainingKg > 0 ? remainingKg : jo.batchSizeLimitKg);
  const targetBatchSizeKg = roundKg(Number(body.batchSizeKg) || defaultNextKg);

  if (!Number.isFinite(targetBatchSizeKg) || targetBatchSizeKg <= 0) {
    res.status(400).json({ error: 'Batch weight must be greater than 0 kg.' });
    return;
  }

  const { allocations, errors } = allocateFefoLots(
    recipe,
    targetBatchSizeKg,
    db.materials,
    db.lots
  );
  if (errors.length > 0) {
    res.status(400).json({ error: errors[0], details: errors });
    return;
  }

  for (const alloc of allocations) {
    for (const lotEntry of alloc.lotsUsed) {
      const lot = db.lots.find((l) => l.id === lotEntry.lotId);
      if (lot) {
        lot.qtyReservedKg = roundKg(lot.qtyReservedKg + lotEntry.allocatedKg);
      }
    }
  }

  const plannedDate = body.plannedDate || jo.scheduledDate || localTodayIso();
  const dateStamp = plannedDate.replace(/-/g, '').slice(2);
  const seq = String(
    nextSeq(
      db,
      'batchSeq',
      db.batches.map((b) => b.batchNumber),
      /(\d+)$/
    )
  ).padStart(2, '0');
  const shortCode = recipe.code.replace(/^FRM-/, '').replace(/-/g, '');
  const totalPlannedBatches = Math.max(
    existingBatches.length + 1,
    Math.ceil(jo.targetTotalQtyKg / jo.batchSizeLimitKg)
  );
  const operator = req.authUser!.name;
  const preOp = body.preOpSanitationPassed ?? true;

  const newBatch: BatchRun = {
    id: makeId('bat'),
    batchNumber: `B-${dateStamp}-${seq}`,
    finishedLotCode: `FG-${shortCode}-${dateStamp}-${seq}`,
    jobOrderId: jo.id,
    jobNumber: jo.jobNumber,
    batchSequenceLabel: `Batch ${existingBatches.length + 1} of ${totalPlannedBatches}`,
    recipeId: recipe.id,
    recipeCode: recipe.code,
    recipeName: recipe.name,
    recipeRevision: recipe.revision,
    status: 'In Progress',
    productionLine: body.productionLine?.trim() || jo.productionLine,
    leadOperator: operator,
    plannedDate,
    startedAt: new Date().toISOString(),
    targetBatchSizeKg,
    allergensDeclared: computeRecipeAllergens(recipe, db.materials),
    allocations,
    stepRecords: buildBatchStepRecords(recipe, operator, preOp),
    ccpLogs: [],
    preOpSanitationPassed: preOp,
    allergenCleanVerified: body.allergenCleanVerified ?? true,
    pickingVerified: false,
    pickingItems: buildPickingItems(allocations, db.lots, false)
  };

  db.batches.unshift(newBatch);
  jo.batchIds.push(newBatch.id);
  jo.status = 'In Production';

  appendJobEvent(db, jo.id, {
    batchNumber: newBatch.batchNumber,
    phase: 'Job Dispatch',
    action: `${newBatch.batchSequenceLabel} Spawned & FEFO Reserved`,
    details: `Spawned ${newBatch.batchNumber} (${targetBatchSizeKg.toFixed(2)} kg) with ${allocations.length} ingredient allocations.`,
    operator,
    status: 'Completed'
  });

  recordAudit(db, {
    category: 'Production Step',
    entityRef: newBatch.batchNumber,
    action: 'Batch Spawned from Job Order',
    details: `${jo.jobNumber} -> ${newBatch.batchNumber} (${targetBatchSizeKg.toFixed(2)} kg)`,
    operator
  });

  saveDatabase(db);
  res.status(201).json({ jobOrder: jo, batch: newBatch });
});

// Update Job Order Status (e.g. Open, In Production, QA Hold, Completed, Cancelled; use /hold for On Hold)
app.patch('/api/job-orders/:id/status', requirePerm('action:jobDispatch'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const body = req.body as { status?: JobOrderStatus; notes?: string };
  const VALID_JOB_STATUSES: JobOrderStatus[] = [
    'Open',
    'In Production',
    'On Hold',
    'QA Hold',
    'Completed',
    'Cancelled'
  ];
  if (!body.status || !VALID_JOB_STATUSES.includes(body.status)) {
    res.status(400).json({ error: 'Provide a valid job order status.' });
    return;
  }

  const firebaseToken = getFirebaseToken(req);
  if (firebaseToken) {
    await ensureDocsLoaded(firebaseToken, 'jobOrders', [id]);
    const linked = await ensureBatchesForJobOrderLoaded(firebaseToken, id);
    const lotIds = linked.flatMap((b) =>
      b.allocations.flatMap((a) => a.lotsUsed.map((l) => l.lotId))
    );
    if (lotIds.length > 0) {
      await ensureDocsLoaded(firebaseToken, 'lots', lotIds);
    }
  }

  const db = loadDatabase();
  const jo = db.jobOrders.find((j) => j.id === id);
  if (!jo) {
    res.status(404).json({ error: 'Job order not found.' });
    return;
  }

  if (body.status === 'On Hold' || jo.status === 'On Hold') {
    res.status(400).json({
      error: 'Use the /api/job-orders/:id/hold endpoint to place or release a job order hold.'
    });
    return;
  }
  if (jo.status === 'Completed' || jo.status === 'Cancelled') {
    res.status(400).json({
      error: `Cannot change status of a ${jo.status} job order.`
    });
    return;
  }

  const joBatches = db.batches.filter(
    (b) => b.jobOrderId === jo.id && b.status !== 'Cancelled'
  );
  const op = req.authUser!.name;
  const nowIso = new Date().toISOString();
  const cancelledBatchNumbers: string[] = [];

  if (body.status === 'Completed') {
    const activeBatches = joBatches.filter(
      (b) => b.status === 'Planned' || b.status === 'In Progress'
    );
    if (activeBatches.length > 0) {
      res.status(400).json({
        error: `Finish or cancel remaining batch(es) before completing: ${activeBatches.map((b) => b.batchNumber).join(', ')}.`
      });
      return;
    }
    jo.completedAt = nowIso;
  } else if (body.status === 'Cancelled') {
    for (const batch of joBatches) {
      if (batch.status === 'Planned' || batch.status === 'In Progress') {
        for (const alloc of batch.allocations) {
          for (const lotEntry of alloc.lotsUsed) {
            const lot = db.lots.find((l) => l.id === lotEntry.lotId);
            if (lot) {
              lot.qtyReservedKg = Math.max(0, roundKg(lot.qtyReservedKg - lotEntry.allocatedKg));
            }
          }
        }
        batch.status = 'Cancelled';
        cancelledBatchNumbers.push(batch.batchNumber);
      }
    }
  }

  jo.status = body.status;
  const cancelSuffix =
    cancelledBatchNumbers.length > 0
      ? ` Cancelled ${cancelledBatchNumbers.length} linked batch(es) and released stock reservations: ${cancelledBatchNumbers.join(', ')}.`
      : '';
  appendJobEvent(db, jo.id, {
    batchNumber: cancelledBatchNumbers[0] ?? '—',
    phase: 'Job Dispatch',
    action: `Job Order Status -> ${body.status}`,
    details: `${body.notes?.trim() || `Job order marked as ${body.status}.`}${cancelSuffix}`,
    operator: op,
    status: body.status === 'Cancelled' ? 'Deviation' : 'Completed'
  });

  saveDatabase(db);
  res.json(jo);
}));

// Place a Job Order On Hold (before or during weighing) or release Hold to resume
app.post('/api/job-orders/:id/hold', requirePerm('action:jobHold'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    action?: 'hold' | 'resume';
    reason?: string;
  };
  const action = body.action === 'resume' ? 'resume' : 'hold';
  const rawReason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 350) : '';

  const firebaseToken = getFirebaseToken(req);
  if (firebaseToken) {
    await ensureDocsLoaded(firebaseToken, 'jobOrders', [id]);
    await ensureBatchesForJobOrderLoaded(firebaseToken, id);
  }

  const db = loadDatabase();
  const jo = db.jobOrders.find((j) => j.id === id);
  if (!jo) {
    res.status(404).json({ error: 'Job order not found.' });
    return;
  }
  if (jo.status === 'Completed' || jo.status === 'Cancelled') {
    res.status(400).json({ error: `Cannot ${action} a ${jo.status} job order.` });
    return;
  }

  const nowIso = new Date().toISOString();
  const op = req.authUser!.name;
  const linkedActiveBatches = db.batches.filter(
    (b) => b.jobOrderId === jo.id && (b.status === 'In Progress' || b.status === 'Planned')
  );
  const affectedBatchIds: string[] = [];

  if (action === 'hold') {
    if (jo.status === 'On Hold') {
      res.json({ jobOrder: jo, affectedBatchIds });
      return;
    }
    const prevStatus =
      jo.status === 'Open' || jo.status === 'In Production' || jo.status === 'QA Hold'
        ? jo.status
        : linkedActiveBatches.length > 0
        ? 'In Production'
        : 'Open';
    const holdReason = rawReason || 'Urgent hold requested from PC App.';

    jo.previousStatus = prevStatus;
    jo.status = 'On Hold';
    jo.heldAt = nowIso;
    jo.heldBy = op;
    jo.holdReason = holdReason;

    for (const batch of linkedActiveBatches) {
      if (!batch.paused) {
        batch.paused = true;
        batch.pausedAt = nowIso;
        batch.pausedBy = `${op} (Job Hold)`;
        affectedBatchIds.push(batch.id);
      }
      cancelQueuedJobsForBatch(
        db,
        batch.id,
        `Job order ${jo.jobNumber} placed On Hold: ${holdReason}`,
        op
      );
    }

    appendJobEvent(db, jo.id, {
      batchNumber: linkedActiveBatches[0]?.batchNumber ?? '—',
      phase: 'Job Dispatch',
      action: 'Job Order Placed On Hold',
      details: `Paused from ${prevStatus} by ${op}. Reason: ${holdReason}${
        affectedBatchIds.length > 0
          ? ` (${affectedBatchIds.length} active batch${affectedBatchIds.length === 1 ? '' : 'es'} paused.)`
          : ''
      }`.slice(0, 580),
      operator: op,
      status: 'Deviation'
    });

    recordAudit(db, {
      category: 'Production Step',
      entityRef: jo.jobNumber,
      action: 'Job Order Placed On Hold',
      details: `Placed ${jo.jobNumber} On Hold from ${prevStatus}. Reason: ${holdReason}${
        affectedBatchIds.length > 0 ? ` Paused batches: ${linkedActiveBatches.filter((b) => affectedBatchIds.includes(b.id)).map((b) => b.batchNumber).join(', ')}.` : ''
      }`,
      operator: op
    });
  } else {
    if (jo.status !== 'On Hold') {
      res.status(400).json({ error: `Job order ${jo.jobNumber} is not currently On Hold.` });
      return;
    }
    const hasNonCancelledBatch = db.batches.some(
      (b) => b.jobOrderId === jo.id && b.status !== 'Cancelled'
    );
    const restoredStatus: JobOrderStatus =
      jo.previousStatus === 'Open' ||
      jo.previousStatus === 'In Production' ||
      jo.previousStatus === 'QA Hold'
        ? jo.previousStatus
        : hasNonCancelledBatch
        ? 'In Production'
        : 'Open';

    jo.status = restoredStatus;
    delete jo.heldAt;
    delete jo.heldBy;
    delete jo.holdReason;
    delete jo.previousStatus;

    for (const batch of linkedActiveBatches) {
      if (batch.paused && Boolean(batch.pausedBy?.includes('(Job Hold)'))) {
        batch.paused = false;
        delete batch.pausedAt;
        delete batch.pausedBy;
        affectedBatchIds.push(batch.id);
      }
    }

    const resumeNote = rawReason ? ` Note: ${rawReason}` : '';
    appendJobEvent(db, jo.id, {
      batchNumber: linkedActiveBatches[0]?.batchNumber ?? '—',
      phase: 'Job Dispatch',
      action: 'Job Order Hold Released / Resumed',
      details: `Restored ${jo.jobNumber} to ${restoredStatus} by ${op}.${resumeNote}${
        affectedBatchIds.length > 0
          ? ` Resumed ${affectedBatchIds.length} batch${affectedBatchIds.length === 1 ? '' : 'es'}.`
          : ''
      }`.slice(0, 580),
      operator: op,
      status: 'Completed'
    });

    recordAudit(db, {
      category: 'Production Step',
      entityRef: jo.jobNumber,
      action: 'Job Order Hold Released',
      details: `Released hold on ${jo.jobNumber} -> ${restoredStatus}.${resumeNote}`,
      operator: op
    });
  }

  saveDatabase(db);
  res.json({ jobOrder: jo, affectedBatchIds });
}));

function verifyFinishJobOrderAuth(
  db: ReturnType<typeof loadDatabase>,
  req: express.Request,
  reqUser: WorkstationUser | undefined,
  body: { authUserId?: string; authPassword?: string },
  entityRef: string
): { ok: true; authorizer: WorkstationUser } | { ok: false; status: number; error: string } {
  const authPassword = typeof body.authPassword === 'string' ? body.authPassword.trim() : '';
  if (!authPassword) {
    return {
      ok: false,
      status: 400,
      error: 'Password / PIN sign-off is required to complete or fulfill this record.'
    };
  }

  const authUserId = typeof body.authUserId === 'string' ? body.authUserId.trim() : '';
  const authorizer = authUserId
    ? db.users.find((u) => u.id === authUserId)
    : reqUser
    ? db.users.find((u) => u.id === reqUser.id)
    : undefined;

  if (!authorizer) {
    return {
      ok: false,
      status: 403,
      error: 'Authorizing user not found.'
    };
  }

  const canAuthorize =
    hasPermission(authorizer, 'action:weigh') || hasPermission(authorizer, 'action:jobDispatch');
  if (!canAuthorize) {
    return {
      ok: false,
      status: 403,
      error: `${authorizer.name} (${authorizer.role}) does not have permission to finish this job order.`
    };
  }

  const pinCheck = verifyUserPinWithRateLimit(
    db,
    req,
    authorizer,
    authPassword,
    entityRef,
    'Finish Sign-Off Authorization'
  );
  if (!pinCheck.ok) {
    return pinCheck;
  }

  return { ok: true, authorizer };
}

function getJobOrderHoldError(
  db: ReturnType<typeof loadDatabase>,
  jobOrderId: string | undefined
): string | null {
  if (!jobOrderId) return null;
  const jo = db.jobOrders.find((j) => j.id === jobOrderId);
  if (!jo || jo.status !== 'On Hold') return null;
  const reasonSuffix = jo.holdReason ? ` Reason: ${jo.holdReason}` : '';
  return `Job Order ${jo.jobNumber} is currently On Hold${jo.heldBy ? ` (by ${jo.heldBy})` : ''}.${reasonSuffix} Release the hold from the PC App before continuing.`;
}

function findNextActiveBatch(
  db: ReturnType<typeof loadDatabase>,
  opts: { excludeBatchId?: string; excludeJobOrderId?: string; onlyJobOrderId?: string }
) {
  return db.batches.find((b) => {
    if (opts.excludeBatchId && b.id === opts.excludeBatchId) return false;
    if (opts.onlyJobOrderId && b.jobOrderId !== opts.onlyJobOrderId) return false;
    if (opts.excludeJobOrderId && b.jobOrderId === opts.excludeJobOrderId) return false;
    if (b.status !== 'In Progress' && b.status !== 'Planned') return false;
    if (b.jobOrderId) {
      const jo = db.jobOrders.find((j) => j.id === b.jobOrderId);
      if (jo && (jo.status === 'Completed' || jo.status === 'Cancelled' || jo.status === 'On Hold')) {
        return false;
      }
    }
    return true;
  });
}

// Fulfill / Finish a Job Order once its active batches are weighed (QA Review / Released)
app.post('/api/job-orders/:id/fulfill', requireAuth, asyncHandler(async (req, res) => {
  const user = req.authUser;
  if (!user || (!hasPermission(user, 'action:weigh') && !hasPermission(user, 'action:jobDispatch'))) {
    res.status(403).json({
      error: `Access denied for ${user?.name ?? 'current user'} (${user?.role ?? 'Unknown'}). Required permission: action:weigh or action:jobDispatch.`
    });
    return;
  }

  const { id } = req.params;
  const body = req.body as {
    notes?: string;
    allowPartial?: boolean;
    authUserId?: string;
    authPassword?: string;
  };

  const firebaseToken = getFirebaseToken(req);
  if (firebaseToken) {
    await ensureDocsLoaded(firebaseToken, 'jobOrders', [id]);
    const linked = await ensureBatchesForJobOrderLoaded(firebaseToken, id);
    const lotIds = linked.flatMap((b) =>
      b.allocations.flatMap((a) => a.lotsUsed.map((l) => l.lotId))
    );
    if (lotIds.length > 0) {
      await ensureDocsLoaded(firebaseToken, 'lots', lotIds);
    }
  }

  const db = loadDatabase();
  const jo = db.jobOrders.find((j) => j.id === id);
  if (!jo) {
    res.status(404).json({ error: 'Job order not found.' });
    return;
  }
  if (jo.status === 'Cancelled') {
    res.status(400).json({ error: 'Cannot fulfill a cancelled job order.' });
    return;
  }
  if (jo.status === 'On Hold') {
    res.status(400).json({
      error: getJobOrderHoldError(db, jo.id) ?? 'Cannot fulfill a job order that is On Hold.'
    });
    return;
  }

  const authCheck = verifyFinishJobOrderAuth(db, req, user, body, jo.jobNumber);
  if (!authCheck.ok) {
    res.status(authCheck.status).json({ error: authCheck.error });
    return;
  }

  if (jo.status === 'Completed') {
    const nextBatch = findNextActiveBatch(db, { excludeJobOrderId: jo.id });
    const nextJobOrder = db.jobOrders.find(
      (j) => j.id !== jo.id && (j.status === 'Open' || j.status === 'In Production')
    );
    res.json({
      jobOrder: jo,
      nextBatchId: nextBatch?.id ?? null,
      nextJobOrderId: nextJobOrder?.id ?? null
    });
    return;
  }

  const joBatches = db.batches.filter(
    (b) => b.jobOrderId === jo.id && b.status !== 'Cancelled'
  );
  if (joBatches.length === 0) {
    res.status(400).json({ error: 'No production batches found for this job order.' });
    return;
  }
  const unfinishedBatches = joBatches.filter(
    (b) => b.status === 'In Progress' || b.status === 'Planned'
  );
  if (unfinishedBatches.length > 0 && !body.allowPartial) {
    res.status(400).json({
      error: `Finish weighing remaining batch(es) first: ${unfinishedBatches.map((b) => b.batchNumber).join(', ')}.`
    });
    return;
  }
  const rejectedBatches = joBatches.filter((b) => b.status === 'Rejected');
  if (rejectedBatches.length > 0 && !body.allowPartial) {
    res.status(400).json({
      error: `Cannot fulfill job order with rejected batch(es): ${rejectedBatches.map((b) => b.batchNumber).join(', ')}.`
    });
    return;
  }

  const cancelledBatchNumbers: string[] = [];
  if (unfinishedBatches.length > 0 && body.allowPartial) {
    for (const batch of unfinishedBatches) {
      for (const alloc of batch.allocations) {
        for (const lotEntry of alloc.lotsUsed) {
          const lot = db.lots.find((l) => l.id === lotEntry.lotId);
          if (lot) {
            lot.qtyReservedKg = Math.max(0, roundKg(lot.qtyReservedKg - lotEntry.allocatedKg));
          }
        }
      }
      batch.status = 'Cancelled';
      cancelledBatchNumbers.push(batch.batchNumber);
    }
  }

  const nowIso = new Date().toISOString();
  const op = user.name;
  const authNote = ` Authorized by ${authCheck.authorizer.name} (${authCheck.authorizer.role}).`;
  const completedBatchCount = joBatches.length - cancelledBatchNumbers.length;
  const partialNote =
    cancelledBatchNumbers.length > 0
      ? ` Cancelled ${cancelledBatchNumbers.length} unfinished batch(es) and released stock reservations: ${cancelledBatchNumbers.join(', ')}.`
      : '';
  jo.status = 'Completed';
  jo.completedAt = nowIso;

  appendJobEvent(db, jo.id, {
    batchNumber: joBatches[joBatches.length - 1]?.batchNumber ?? '—',
    phase: 'Job Dispatch',
    action: 'Job Order Fulfilled & Finished',
    details: `${
      body.notes?.trim() ||
      `Job order ${jo.jobNumber} fulfilled by ${op} (${completedBatchCount} batch${completedBatchCount === 1 ? '' : 'es'} completed).`
    }${partialNote}${authNote}`,
    operator: op,
    status: 'Completed'
  });

  recordAudit(db, {
    category: 'Production Step',
    entityRef: jo.jobNumber,
    action: 'Job Order Fulfilled & Finished',
    details: `Marked ${jo.jobNumber} Completed (${completedBatchCount} batch${completedBatchCount === 1 ? '' : 'es'} finished).${partialNote}${authNote}`,
    operator: op
  });

  saveDatabase(db);

  const nextBatch = findNextActiveBatch(db, { excludeJobOrderId: jo.id });
  const nextJobOrder = db.jobOrders.find(
    (j) => j.id !== jo.id && (j.status === 'Open' || j.status === 'In Production')
  );

  res.json({
    jobOrder: jo,
    cancelledBatchNumbers,
    nextBatchId: nextBatch?.id ?? null,
    nextJobOrderId: nextJobOrder?.id ?? null
  });
}));

// Start / Plan a new production batch with FEFO lot allocation & inventory reservation
app.post('/api/batches', requirePerm('action:batchManage'), asyncHandler(async (req, res) => {
  const body = req.body as {
    recipeId?: string;
    jobOrderId?: string;
    targetBatchSizeKg?: number;
    productionLine?: string;
    leadOperator?: string;
    plannedDate?: string;
    preOpSanitationPassed?: boolean;
    allergenCleanVerified?: boolean;
    customAllocations?: { materialId: string; lotsUsed: { lotId: string; allocatedKg: number }[] }[];
  };

  if (!body.recipeId) {
    res.status(400).json({ error: 'Formulation is required.' });
    return;
  }

  const firebaseToken = getFirebaseToken(req);
  if (firebaseToken) {
    if (body.jobOrderId) {
      await ensureDocsLoaded(firebaseToken, 'jobOrders', [body.jobOrderId]);
    }
    const customLotIds =
      body.customAllocations?.flatMap((c) => c.lotsUsed.map((l) => l.lotId)) ?? [];
    if (customLotIds.length > 0) {
      await ensureDocsLoaded(firebaseToken, 'lots', customLotIds);
    }
  }

  const db = loadDatabase();
  const linkedJo = body.jobOrderId ? db.jobOrders.find((j) => j.id === body.jobOrderId) : undefined;
  if (body.jobOrderId && !linkedJo) {
    res.status(404).json({ error: 'Linked job order not found.' });
    return;
  }
  if (
    linkedJo &&
    (linkedJo.status === 'On Hold' || linkedJo.status === 'Completed' || linkedJo.status === 'Cancelled')
  ) {
    res.status(400).json({
      error: `Cannot create a batch for job order ${linkedJo.jobNumber} while it is ${linkedJo.status}.`
    });
    return;
  }

  const recipe = db.recipes.find((r) => r.id === body.recipeId);
  if (!recipe) {
    res.status(404).json({ error: 'Selected formulation not found.' });
    return;
  }
  if (recipe.status !== 'Approved') {
    res.status(400).json({
      error: `Formulation ${recipe.code} is in ${recipe.status} status. Draft/Archived recipes cannot be started.`
    });
    return;
  }

  const targetBatchSizeKg = roundKg(Number(body.targetBatchSizeKg) || recipe.standardBatchSizeKg);
  if (!Number.isFinite(targetBatchSizeKg) || targetBatchSizeKg <= 0) {
    res.status(400).json({ error: 'Target batch weight must be greater than 0 kg.' });
    return;
  }

  const { allocations, errors } = allocateFefoLots(
    recipe,
    targetBatchSizeKg,
    db.materials,
    db.lots,
    body.customAllocations
  );

  if (errors.length > 0) {
    res.status(400).json({ error: errors[0], details: errors });
    return;
  }

  // Reserve allocated lot quantities immediately
  for (const alloc of allocations) {
    for (const lotEntry of alloc.lotsUsed) {
      const lot = db.lots.find((l) => l.id === lotEntry.lotId);
      if (lot) {
        lot.qtyReservedKg = roundKg(lot.qtyReservedKg + lotEntry.allocatedKg);
      }
    }
  }

  const plannedDate = body.plannedDate || localTodayIso();
  const dateStamp = plannedDate.replace(/-/g, '').slice(2);
  const seq = String(
    nextSeq(
      db,
      'batchSeq',
      db.batches.map((b) => b.batchNumber),
      /(\d+)$/
    )
  ).padStart(2, '0');
  const shortCode = recipe.code.replace(/^FRM-/, '').replace(/-/g, '');
  const preOp = body.preOpSanitationPassed ?? true;
  const operatorName = req.authUser!.name;

  const newBatch: BatchRun = {
    id: makeId('bat'),
    batchNumber: `B-${dateStamp}-${seq}`,
    finishedLotCode: `FG-${shortCode}-${dateStamp}-${seq}`,
    jobOrderId: linkedJo?.id,
    jobNumber: linkedJo?.jobNumber,
    recipeId: recipe.id,
    recipeCode: recipe.code,
    recipeName: recipe.name,
    recipeRevision: recipe.revision,
    status: 'In Progress',
    productionLine: body.productionLine?.trim() || 'Station 01 - Micro & Bench Scales',
    leadOperator: operatorName,
    plannedDate,
    startedAt: new Date().toISOString(),
    targetBatchSizeKg,
    allergensDeclared: computeRecipeAllergens(recipe, db.materials),
    allocations,
    stepRecords: buildBatchStepRecords(recipe, operatorName, preOp),
    ccpLogs: [],
    preOpSanitationPassed: preOp,
    allergenCleanVerified: body.allergenCleanVerified ?? true,
    pickingVerified: false,
    pickingItems: buildPickingItems(allocations, db.lots, false)
  };

  db.batches.unshift(newBatch);
  if (linkedJo) {
    linkedJo.batchIds.push(newBatch.id);
    linkedJo.status = 'In Production';
    appendJobEvent(db, linkedJo.id, {
      batchNumber: newBatch.batchNumber,
      phase: 'Job Dispatch',
      action: 'Batch Spawned & FEFO Reserved',
      details: `Started ${newBatch.batchNumber} (${targetBatchSizeKg.toFixed(2)} kg).`,
      operator: operatorName,
      status: 'Completed'
    });
  }

  recordAudit(db, {
    category: 'Production Step',
    entityRef: newBatch.batchNumber,
    action: 'Batch Run Created',
    details: `${newBatch.recipeName} (${targetBatchSizeKg.toFixed(2)} kg) started.`,
    operator: operatorName
  });

  saveDatabase(db);
  res.status(201).json(newBatch);
}));

// Record or update a specific SOP production step on a batch
app.patch('/api/batches/:id/steps/:stepId', requirePerm('action:weigh'), (req, res) => {
  const { id, stepId } = req.params;
  const body = req.body as {
    actualObservation?: string;
    status?: StepRecordStatus;
    operator?: string;
    notes?: string;
  };

  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  if (batch.status === 'Released' || batch.status === 'Rejected' || batch.status === 'Cancelled') {
    res.status(400).json({ error: `Cannot update production steps on a ${batch.status} batch.` });
    return;
  }

  const step = batch.stepRecords.find((s) => s.id === stepId);
  if (!step) {
    res.status(404).json({ error: 'Production step not found.' });
    return;
  }

  if (!body.actualObservation?.trim() && body.status === 'Completed') {
    res.status(400).json({ error: 'Enter an actual observation or measurement to record this step.' });
    return;
  }

  step.actualObservation = body.actualObservation?.trim() ?? step.actualObservation;
  step.status = body.status || 'Completed';
  step.operator = req.authUser!.name;
  step.recordedAt = new Date().toISOString();
  if (body.notes !== undefined) {
    step.notes = body.notes.trim();
  }

  appendJobEvent(db, batch.jobOrderId, {
    batchNumber: batch.batchNumber,
    phase: step.phase,
    action: `Step ${step.stepNumber}: ${step.title}`,
    details: `${step.actualObservation}${step.notes ? ` (${step.notes})` : ''}`,
    operator: step.operator,
    status: step.status
  });

  saveDatabase(db);
  res.json(batch);
});

// Record actual weigh-out quantity for an allocated ingredient lot
app.patch('/api/batches/:id/weigh', requirePerm('action:weigh'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    materialId?: string;
    lotId?: string;
    entryId?: string;
    actualWeighedKg?: number;
    verified?: boolean;
    scaleId?: string;
    preWeighed?: boolean;
    fullPack?: boolean;
    entryMethod?: 'scale' | 'manual';
    keypadGrantToken?: string;
    operatorNotes?: string;
    authUserId?: string;
    authPassword?: string;
  };

  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  if (batch.status !== 'In Progress' && batch.status !== 'Planned') {
    res.status(400).json({ error: 'Weigh-out can only be modified on Planned or In Progress batches.' });
    return;
  }
  const joHoldError = getJobOrderHoldError(db, batch.jobOrderId);
  if (joHoldError) {
    res.status(400).json({ error: joHoldError });
    return;
  }
  if (batch.paused) {
    res.status(400).json({ error: 'Batch weighing is currently paused. Resume weighing before confirming weights.' });
    return;
  }

  const alloc = batch.allocations.find((a) => a.materialId === body.materialId);
  if (!alloc) {
    res.status(404).json({ error: 'Ingredient allocation not found in batch.' });
    return;
  }

  const lotEntry = findLotEntry(alloc, body);
  if (!lotEntry) {
    res.status(404).json({ error: 'Allocated lot not found in batch.' });
    return;
  }

  const plcLineErr = getBatchActiveJobLineError(db, batch.id, lotEntry.entryId);
  if (plcLineErr) {
    res.status(409).json({ error: plcLineErr });
    return;
  }

  const op = req.authUser!.name;
  const shouldVerify = body.verified ?? true;
  const requiresReweighPassword = !shouldVerify || lotEntry.verified;
  let authorizerLabel = '';

  if (requiresReweighPassword) {
    const authPassword = (body.authPassword ?? '').trim();
    if (!authPassword) {
      res.status(400).json({
        error: 'Password / PIN is required to re-weigh or overwrite a recorded component.'
      });
      return;
    }

    const authorizer = body.authUserId
      ? db.users.find((u) => u.id === body.authUserId)
      : req.authUser
      ? db.users.find((u) => u.id === req.authUser!.id)
      : undefined;

    if (!authorizer) {
      res.status(403).json({ error: 'Authorizing user not found.' });
      return;
    }

    const canAuthorizeReweigh =
      hasPermission(authorizer, 'action:weigh') ||
      hasPermission(authorizer, 'action:batchManage') ||
      hasPermission(authorizer, 'action:overdoseRecalc');

    if (!canAuthorizeReweigh) {
      res.status(403).json({
        error: `${authorizer.name} (${authorizer.role}) does not have permission to authorize re-weighing.`
      });
      return;
    }

    const pinCheck = verifyUserPinWithRateLimit(
      db,
      req,
      authorizer,
      authPassword,
      batch.batchNumber,
      'Re-Weigh Authorization'
    );
    if (!pinCheck.ok) {
      res.status(pinCheck.status).json({ error: pinCheck.error });
      return;
    }

    authorizerLabel = ` · Authorized by ${authorizer.name} (${authorizer.role})`;
  }

  if (!shouldVerify) {
    const prevActualKg = lotEntry.actualWeighedKg;
    delete lotEntry.actualWeighedKg;
    lotEntry.verified = false;
    delete lotEntry.verifiedAt;
    delete lotEntry.verifiedBy;
    lotEntry.preWeighed = false;
    delete lotEntry.scaleId;
    if (body.operatorNotes !== undefined) {
      lotEntry.operatorNotes = body.operatorNotes.trim() || undefined;
    }

    const totalLots = batch.allocations.reduce((s, a) => s + a.lotsUsed.length, 0);
    const verifiedLots = batch.allocations.reduce(
      (s, a) => s + a.lotsUsed.filter((l) => l.verified).length,
      0
    );
    const weighStep = batch.stepRecords.find((s) => s.phase === 'Ingredient Weighing');
    if (weighStep) {
      weighStep.actualObservation = `${verifiedLots} of ${totalLots} allocated lots weighed & verified`;
      weighStep.status =
        verifiedLots === totalLots
          ? 'Completed'
          : verifiedLots > 0
          ? 'In Progress'
          : 'Pending';
      weighStep.operator = op;
      weighStep.recordedAt = new Date().toISOString();
    }
    batch.collationItems = buildCollationItems(batch, false);
    batch.collationVerified =
      batch.collationItems.length > 0 && batch.collationItems.every((c) => c.collated);

    const prevText =
      prevActualKg !== undefined ? `${prevActualKg.toFixed(3)} kg` : 'unrecorded weight';
    const noteLabel = lotEntry.operatorNotes ? ` — Reason: "${lotEntry.operatorNotes}"` : '';

    appendJobEvent(db, batch.jobOrderId, {
      batchNumber: batch.batchNumber,
      phase: 'Ingredient Weighing',
      action: `Re-weigh Requested ${alloc.materialName} (${lotEntry.lotCode})`,
      details: `Cleared previous ${prevText} (target ${lotEntry.allocatedKg.toFixed(3)} kg) for re-weighing (${verifiedLots}/${totalLots} verified)${authorizerLabel}.${noteLabel}`,
      operator: op,
      status: 'In Progress'
    });

    recordAudit(db, {
      category: 'Weighing',
      entityRef: batch.batchNumber,
      action: `Re-weigh Requested: ${alloc.materialName} (${lotEntry.lotCode})`,
      details: `Previous weight ${prevText} cleared for re-weighing (target ${lotEntry.allocatedKg.toFixed(3)} kg)${authorizerLabel}${noteLabel}`,
      operator: op
    });

    saveDatabase(db);
    res.json(batch);
    return;
  }

  const actualKg = roundKg(Number(body.actualWeighedKg));
  if (!Number.isFinite(actualKg) || actualKg <= 0) {
    res.status(400).json({ error: 'Weighed quantity must be greater than 0 kg.' });
    return;
  }

  const isFullPack = Boolean(body.fullPack);
  if (isFullPack && Math.abs(actualKg - lotEntry.allocatedKg) > 0.005) {
    res.status(400).json({
      error: `Full-pack confirmation on /weigh requires allocated quantity (${lotEntry.allocatedKg.toFixed(3)} kg) to match 1 pack (${actualKg.toFixed(3)} kg). Use /partial-weigh to split full packs.`
    });
    return;
  }
  const isPreWeighed = Boolean(body.preWeighed) || isFullPack;
  const weighSource = await verifyWeighSource({
    req,
    db,
    batchId: batch.id,
    materialId: alloc.materialId,
    lotId: lotEntry.lotId,
    weightKg: actualKg,
    entryMethod: body.entryMethod,
    scaleId: body.scaleId,
    preWeighed: isPreWeighed,
    fullPack: isFullPack,
    keypadGrantToken: body.keypadGrantToken
  });
  if (!weighSource.ok) {
    res.status(weighSource.status).json({ error: weighSource.error });
    return;
  }
  if (weighSource.labelSuffix) {
    authorizerLabel = `${authorizerLabel}${weighSource.labelSuffix}`;
  }
  const scaleObj = weighSource.scaleObj;

  // Enforce tolerance window on the server
  const tolerancePct = Number.isFinite(alloc.tolerancePct) && alloc.tolerancePct > 0 ? alloc.tolerancePct : 0.5;
  const tolKg = roundKg(lotEntry.allocatedKg * (tolerancePct / 100));
  const varianceKg = roundKg(actualKg - lotEntry.allocatedKg);
  const isOutOfTolerance = Math.abs(varianceKg) > Math.max(tolKg, 0.001) + 0.0005;
  const notesTrimmed = (body.operatorNotes?.trim() || '').slice(0, 300);
  if (isOutOfTolerance && notesTrimmed.length < 5) {
    res.status(400).json({
      error: `Weight ${actualKg.toFixed(3)} kg is outside tolerance (±${tolerancePct}% / ±${tolKg.toFixed(3)} kg around ${lotEntry.allocatedKg.toFixed(3)} kg). Enter a deviation reason (at least 5 characters) to record.`
    });
    return;
  }

  const scaleLabel = isPreWeighed
    ? ' [Pre-Weighed Bag]'
    : scaleObj
    ? ` on ${scaleObj.name}`
    : ' [Manual Entry]';

  applyRecordedWeightToBatch({
    db,
    batch,
    alloc,
    lotEntry,
    actualKg,
    operatorLabel: op,
    scaleLabel,
    entryMethod: isPreWeighed ? 'scale' : body.entryMethod === 'manual' ? 'manual' : 'scale',
    scaleId: body.scaleId,
    isPreWeighed,
    isFullPack,
    notes: body.operatorNotes !== undefined ? notesTrimmed : undefined,
    authorizerLabel,
    appendJobEventFn: appendJobEvent
  });

  saveDatabase(db);
  res.json(batch);
}));

// Update individual raw material weighing tolerance on an active batch allocation
app.patch(
  '/api/batches/:id/tolerance',
  requireAnyPerm(['action:batchManage', 'action:overdoseRecalc', 'action:recipeEdit']),
  (req, res) => {
    const { id } = req.params;
    const body = req.body as { materialId?: string; tolerancePct?: number };

    const db = loadDatabase();
    const batch = db.batches.find((b) => b.id === id);
    if (!batch) {
      res.status(404).json({ error: 'Batch run not found.' });
      return;
    }
    if (batch.status !== 'Planned' && batch.status !== 'In Progress') {
      res.status(400).json({
        error: 'Ingredient tolerances can only be adjusted on Planned or In Progress batches.'
      });
      return;
    }

    const alloc = batch.allocations.find((a) => a.materialId === body.materialId);
    if (!alloc) {
      res.status(404).json({ error: 'Ingredient allocation not found in batch.' });
      return;
    }

    const parsedTol = Number(body.tolerancePct);
    if (!Number.isFinite(parsedTol) || parsedTol < 0.01 || parsedTol > 25) {
      res.status(400).json({
        error: 'Tolerance must be between ±0.01% and ±25.00%.'
      });
      return;
    }

    const prevTol = alloc.tolerancePct;
    const nextTol = Math.round(parsedTol * 100) / 100;
    alloc.tolerancePct = nextTol;
    const op = req.authUser?.name || batch.leadOperator;

    appendJobEvent(db, batch.jobOrderId, {
      batchNumber: batch.batchNumber,
      phase: 'Ingredient Weighing',
      action: `Tolerance Updated (${alloc.sku})`,
      details: `${alloc.materialName} weighing tolerance set from ±${prevTol}% to ±${nextTol}%.`,
      operator: op,
      status: 'Completed'
    });

    recordAudit(db, {
      category: 'Weighing',
      entityRef: batch.batchNumber,
      action: `Batch Material Tolerance Updated (${alloc.sku})`,
      details: `${alloc.materialName}: ±${prevTol}% -> ±${nextTol}%`,
      operator: op
    });

    saveDatabase(db);
    res.json(batch);
  }
);

// Partial weighing: confirm partial weight on current lot and split remainder onto another Released lot
app.post('/api/batches/:id/partial-weigh', requirePerm('action:weigh'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    materialId?: string;
    lotId?: string;
    entryId?: string;
    partialKg?: number;
    nextLotId?: string;
    scaleId?: string;
    fullPack?: boolean;
    entryMethod?: 'scale' | 'manual';
    keypadGrantToken?: string;
    operatorNotes?: string;
  };

  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  if (batch.status !== 'In Progress' && batch.status !== 'Planned') {
    res.status(400).json({ error: 'Partial weighing only permitted on active batches.' });
    return;
  }
  const joHoldError = getJobOrderHoldError(db, batch.jobOrderId);
  if (joHoldError) {
    res.status(400).json({ error: joHoldError });
    return;
  }
  if (batch.paused) {
    res.status(400).json({ error: 'Resume weighing session before logging partial weight.' });
    return;
  }

  const alloc = batch.allocations.find((a) => a.materialId === body.materialId);
  if (!alloc) {
    res.status(404).json({ error: 'Ingredient allocation not found.' });
    return;
  }
  const lotEntry = findLotEntry(alloc, body);
  if (!lotEntry) {
    res.status(404).json({ error: 'Lot allocation entry not found.' });
    return;
  }

  const plcLineErr = getBatchActiveJobLineError(db, batch.id, lotEntry.entryId);
  if (plcLineErr) {
    res.status(409).json({ error: plcLineErr });
    return;
  }

  const isFullPack = Boolean(body.fullPack);
  const partialKg = roundKg(Number(body.partialKg));
  if (!Number.isFinite(partialKg) || partialKg <= 0 || partialKg >= lotEntry.allocatedKg) {
    res.status(400).json({
      error: `Partial weight must be > 0 kg and less than current lot target (${lotEntry.allocatedKg.toFixed(3)} kg).`
    });
    return;
  }

  const partialSource = await verifyWeighSource({
    req,
    db,
    batchId: batch.id,
    materialId: alloc.materialId,
    lotId: lotEntry.lotId,
    weightKg: partialKg,
    entryMethod: body.entryMethod,
    scaleId: body.scaleId,
    preWeighed: isFullPack,
    fullPack: isFullPack,
    keypadGrantToken: body.keypadGrantToken
  });
  if (!partialSource.ok) {
    res.status(partialSource.status).json({ error: partialSource.error });
    return;
  }

  const remainderKg = roundKg(lotEntry.allocatedKg - partialKg);
  const currentLot = db.lots.find((l) => l.id === lotEntry.lotId);
  const matForPack = isFullPack ? db.materials.find((m) => m.id === alloc.materialId) : undefined;

  // Locate next Released lot with enough free stock (for full-pack check-off, stay on the same lot unless explicitly overridden)
  let nextLot = body.nextLotId
    ? db.lots.find((l) => l.id === body.nextLotId && l.materialId === alloc.materialId)
    : isFullPack
    ? currentLot
    : db.lots
        .filter(
          (l) =>
            l.materialId === alloc.materialId &&
            l.qaStatus === 'Released' &&
            l.id !== lotEntry.lotId &&
            roundKg(l.qtyAvailableKg - l.qtyReservedKg) >= remainderKg - 0.001
        )
        .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate))[0];

  if (!nextLot) {
    nextLot = currentLot;
  }
  const isOpenStockFallback = !nextLot && !currentLot && lotEntry.lotId.startsWith('open-');
  if (!isOpenStockFallback && (!nextLot || nextLot.qaStatus !== 'Released')) {
    res.status(400).json({ error: 'No Released inventory lot available to absorb remainder.' });
    return;
  }

  if (nextLot && nextLot.id !== currentLot?.id) {
    if (currentLot) {
      currentLot.qtyReservedKg = Math.max(0, roundKg(currentLot.qtyReservedKg - remainderKg));
    }
    nextLot.qtyReservedKg = roundKg(nextLot.qtyReservedKg + remainderKg);
  }

  const op = req.authUser!.name;
  if (!lotEntry.entryId) {
    lotEntry.entryId = makeId('le');
  }
  const confirmedPacksSoFar = alloc.lotsUsed.filter((l) => l.verified && l.scaleId === 'FULL-PACK').length;
  const packUnitLabel = matForPack?.packingUnit ?? 'Bag';
  const noteTrimmed = body.operatorNotes?.trim().slice(0, 300);

  lotEntry.allocatedKg = partialKg;
  lotEntry.actualWeighedKg = partialKg;
  lotEntry.verified = true;
  lotEntry.verifiedAt = new Date().toISOString();
  lotEntry.verifiedBy = op;
  if (isFullPack) {
    lotEntry.preWeighed = true;
    lotEntry.scaleId = 'FULL-PACK';
    lotEntry.operatorNotes =
      noteTrimmed || `Full pack #${confirmedPacksSoFar + 1} (${partialKg} kg ${packUnitLabel})`;
  } else {
    lotEntry.scaleId = body.scaleId;
    if (noteTrimmed) lotEntry.operatorNotes = noteTrimmed;
  }
  lotEntry.partialWeighCount = (lotEntry.partialWeighCount ?? 0) + 1;

  const nextTarget = nextLot
    ? {
        id: nextLot.id,
        lotCode: nextLot.lotCode,
        coaNumber: nextLot.coaNumber,
        unitCostPerKg: nextLot.unitCostPerKg
      }
    : {
        id: lotEntry.lotId,
        lotCode: lotEntry.lotCode,
        coaNumber: lotEntry.coaNumber,
        unitCostPerKg: lotEntry.unitCostPerKg
      };

  const existingSecond = alloc.lotsUsed.find(
    (l) => l.lotId === nextTarget.id && !l.verified && l.entryId !== lotEntry.entryId
  );
  if (existingSecond) {
    if (!existingSecond.entryId) existingSecond.entryId = makeId('le');
    existingSecond.allocatedKg = roundKg(existingSecond.allocatedKg + remainderKg);
  } else {
    alloc.lotsUsed.push({
      entryId: makeId('le'),
      lotId: nextTarget.id,
      lotCode: nextTarget.lotCode,
      coaNumber: nextTarget.coaNumber,
      allocatedKg: remainderKg,
      verified: false,
      unitCostPerKg: nextTarget.unitCostPerKg,
      partialWeighCount: (lotEntry.partialWeighCount ?? 1)
    });
  }

  const totalLots = batch.allocations.reduce((s, a) => s + a.lotsUsed.length, 0);
  const verifiedLots = batch.allocations.reduce(
    (s, a) => s + a.lotsUsed.filter((l) => l.verified).length,
    0
  );
  const weighStep = batch.stepRecords.find((s) => s.phase === 'Ingredient Weighing');
  if (weighStep) {
    weighStep.actualObservation = `${verifiedLots} of ${totalLots} allocated entries weighed & verified`;
    weighStep.status = verifiedLots === totalLots ? 'Completed' : 'In Progress';
    weighStep.operator = op;
    weighStep.recordedAt = new Date().toISOString();
  }
  batch.collationItems = buildCollationItems(batch, false);
  batch.collationVerified =
    batch.collationItems.length > 0 && batch.collationItems.every((c) => c.collated);

  appendJobEvent(db, batch.jobOrderId, {
    batchNumber: batch.batchNumber,
    phase: 'Ingredient Weighing',
    action: isFullPack
      ? `Full ${packUnitLabel} Confirmed: ${alloc.materialName}`
      : `Partial Weigh Split: ${alloc.materialName}`,
    details: isFullPack
      ? `Confirmed 1 × ${partialKg.toFixed(3)} kg ${packUnitLabel} (#${confirmedPacksSoFar + 1}) from ${lotEntry.lotCode}; remaining balance ${remainderKg.toFixed(3)} kg on ${nextTarget.lotCode}.`
      : `Confirmed ${partialKg.toFixed(3)} kg from ${lotEntry.lotCode}; split remaining ${remainderKg.toFixed(3)} kg onto ${nextTarget.lotCode}.`,
    operator: op,
    status: 'Completed'
  });

  recordAudit(db, {
    category: 'Weighing',
    entityRef: batch.batchNumber,
    action: isFullPack
      ? `Full Pack Confirmed (${alloc.materialName})`
      : `Partial Weighing Split (${alloc.materialName})`,
    details: isFullPack
      ? `1 × ${partialKg.toFixed(3)} kg ${packUnitLabel} (#${confirmedPacksSoFar + 1}) on ${lotEntry.lotCode} -> ${remainderKg.toFixed(3)} kg remaining on ${nextTarget.lotCode}`
      : `${partialKg.toFixed(3)} kg on ${lotEntry.lotCode} -> ${remainderKg.toFixed(3)} kg split to ${nextTarget.lotCode}`,
    operator: op
  });

  saveDatabase(db);
  res.json(batch);
}));

// ProRecipe XT Overdosage Recalculation across the entire recipe
app.post('/api/batches/:id/recalculate-overdose', requirePerm('action:overdoseRecalc'), (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    materialId?: string;
    lotId?: string;
    entryId?: string;
    actualWeighedKg?: number;
    secondSigner?: string;
    secondSignerUserId?: string;
    secondSignerPassword?: string;
    scaleId?: string;
  };

  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  if (batch.status !== 'In Progress' && batch.status !== 'Planned') {
    res.status(400).json({ error: 'Overdosage recalculation only applies to active batches.' });
    return;
  }
  const plcBatchLockErr = getBatchWholeLockPlcError(db, batch.id);
  if (plcBatchLockErr) {
    res.status(409).json({ error: plcBatchLockErr });
    return;
  }

  const scaleObj = body.scaleId ? db.scales.find((s) => s.id === body.scaleId) : undefined;
  if (body.scaleId && !scaleObj) {
    res.status(404).json({ error: 'Selected weighing scale not found.' });
    return;
  }
  if (scaleObj) {
    const scaleErr = checkScaleEligibility(scaleObj);
    if (scaleErr) {
      res.status(400).json({ error: scaleErr });
      return;
    }
  }

  const opUser = req.authUser!;
  const op = opUser.name;
  const secondCheck = verifySecondSignerPin(
    db,
    req,
    body,
    opUser,
    true,
    batch.batchNumber,
    'Overdosage Recalculation Co-Sign'
  );
  if (!secondCheck.ok || !secondCheck.signer) {
    res.status(!secondCheck.ok ? secondCheck.status : 400).json({
      error: !secondCheck.ok
        ? secondCheck.error
        : 'Regulated Overdosage Recalculation requires a verified second signature.'
    });
    return;
  }
  const secondSigner = secondCheck.signer;

  const targetAlloc = batch.allocations.find((a) => a.materialId === body.materialId);
  const targetLotEntry = targetAlloc ? findLotEntry(targetAlloc, body) : undefined;
  if (!targetAlloc || !targetLotEntry) {
    res.status(404).json({ error: 'Overdosed ingredient lot entry not found.' });
    return;
  }

  const actualKg = roundKg(Number(body.actualWeighedKg));
  if (!Number.isFinite(actualKg) || actualKg <= targetLotEntry.allocatedKg) {
    res.status(400).json({ error: 'Overdosage actual weight must exceed allocated target weight.' });
    return;
  }

  // Factor scales based on the ingredient's total target mass (handles split-lot materials correctly)
  const excessKg = roundKg(actualKg - targetLotEntry.allocatedKg);
  const materialTargetKg = roundKg(
    targetAlloc.lotsUsed.reduce((sum, l) => sum + l.allocatedKg, 0)
  );
  const factor = (materialTargetKg + excessKg) / materialTargetKg;

  // Apply reservations & scaled targets (no free-stock volume block)
  const nowIso = new Date().toISOString();
  for (const alloc of batch.allocations) {
    let allocSum = 0;
    for (const l of alloc.lotsUsed) {
      const lotObj = db.lots.find((x) => x.id === l.lotId);
      const isTarget =
        alloc.materialId === targetAlloc.materialId &&
        (targetLotEntry.entryId ? l.entryId === targetLotEntry.entryId : l.lotId === targetLotEntry.lotId);
      if (isTarget) {
        const extra = roundKg(actualKg - l.allocatedKg);
        if (lotObj) lotObj.qtyReservedKg = roundKg(lotObj.qtyReservedKg + extra);
        l.allocatedKg = actualKg;
        l.actualWeighedKg = actualKg;
        l.verified = true;
        l.verifiedAt = nowIso;
        l.verifiedBy = op;
        l.scaleId = body.scaleId;
      } else if (!l.verified) {
        const nextAllocKg = roundKg(l.allocatedKg * factor);
        const extra = roundKg(nextAllocKg - l.allocatedKg);
        if (lotObj) lotObj.qtyReservedKg = roundKg(lotObj.qtyReservedKg + extra);
        l.allocatedKg = nextAllocKg;
      }
      allocSum = roundKg(allocSum + l.allocatedKg);
    }
    alloc.targetKg = allocSum;
  }

  const prevBatchSize = batch.targetBatchSizeKg;
  batch.targetBatchSizeKg = roundKg(
    batch.allocations.reduce((sum, a) => sum + a.targetKg, 0)
  );
  batch.overdosageRecalculated = true;
  batch.recalcFactor = Math.round(factor * 10000) / 10000;
  batch.secondSignature = {
    signedBy: secondSigner.name,
    role: secondSigner.role,
    reason: `Overdosage recalculation (${((factor - 1) * 100).toFixed(2)}% scale-up from ${targetAlloc.materialName})`,
    signedAt: nowIso
  };

  batch.stepRecords.push({
    id: makeId('sr'),
    stepNumber: batch.stepRecords.length + 1,
    phase: 'Ingredient Weighing',
    title: 'Overdosage Recipe Set-Point Recalculation',
    targetSpec: `Proportional ratio lock (${((factor - 1) * 100).toFixed(2)}% adjustment)`,
    actualObservation: `Batch scaled ${prevBatchSize.toFixed(2)} kg -> ${batch.targetBatchSizeKg.toFixed(2)} kg (Co-signed by ${secondSigner.name})`,
    status: 'Deviation',
    operator: op,
    recordedAt: nowIso
  });

  appendJobEvent(db, batch.jobOrderId, {
    batchNumber: batch.batchNumber,
    phase: 'Ingredient Weighing',
    action: `Overdosage Recalculation (${((factor - 1) * 100).toFixed(2)}%)`,
    details: `${targetAlloc.materialName} weighed ${actualKg.toFixed(3)} kg. Unweighed recipe targets scaled ${prevBatchSize.toFixed(2)} -> ${batch.targetBatchSizeKg.toFixed(2)} kg. 2nd Sig: ${secondSigner.name}.`,
    operator: op,
    status: 'Deviation'
  });

  recordAudit(db, {
    category: 'Overdosage',
    entityRef: batch.batchNumber,
    action: 'Overdosage Recipe Recalculated',
    details: `${targetAlloc.materialName} (${targetLotEntry.lotCode}) scaled batch ${prevBatchSize.toFixed(2)} -> ${batch.targetBatchSizeKg.toFixed(2)} kg (factor ${batch.recalcFactor}).`,
    operator: op,
    secondSigner: secondSigner.name
  });

  saveDatabase(db);
  res.json(batch);
});

// Form+ Mid-Process Batch Resizing (Linear Correction) & Check-and-Adjust Setpoint Correction
app.post('/api/batches/:id/resize-adjust', requirePerm('action:overdoseRecalc'), (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    mode?: 'resize' | 'check_adjust';
    newTargetBatchSizeKg?: number;
    secondSigner?: string;
    secondSignerUserId?: string;
    secondSignerPassword?: string;
    checkReadingNote?: string;
    linearCorrection?: boolean;
  };

  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  if (batch.status !== 'In Progress' && batch.status !== 'Planned') {
    res.status(400).json({ error: 'Mid-process resize & adjustment only applies to active batches.' });
    return;
  }
  const plcBatchLockErr = getBatchWholeLockPlcError(db, batch.id);
  if (plcBatchLockErr) {
    res.status(409).json({ error: plcBatchLockErr });
    return;
  }

  const newTargetKg = roundKg(Number(body.newTargetBatchSizeKg));
  if (!Number.isFinite(newTargetKg) || newTargetKg <= 0) {
    res.status(400).json({ error: 'New target batch weight must be greater than 0 kg.' });
    return;
  }

  const opUser = req.authUser!;
  const op = opUser.name;
  const mode = body.mode || 'resize';
  const linearCorrection = body.linearCorrection ?? true;

  const secondCheck = verifySecondSignerPin(
    db,
    req,
    body,
    opUser,
    false,
    batch.batchNumber,
    'Batch Resize Co-Sign'
  );
  if (!secondCheck.ok) {
    res.status(secondCheck.status).json({ error: secondCheck.error });
    return;
  }
  const verifiedSecond = secondCheck.signer;

  const weighedSumKg = batch.allocations.reduce(
    (sum, a) =>
      sum +
      a.lotsUsed.reduce(
        (ls, l) => ls + (l.verified ? l.actualWeighedKg ?? l.allocatedKg : 0),
        0
      ),
    0
  );
  const unweighedSumKg = batch.allocations.reduce(
    (sum, a) => sum + a.lotsUsed.reduce((ls, l) => ls + (!l.verified ? l.allocatedKg : 0), 0),
    0
  );

  if (unweighedSumKg <= 0.001) {
    res.status(400).json({
      error: 'All ingredients have already been weighed. No unweighed targets remain to resize.'
    });
    return;
  }

  let scaleFactor = newTargetKg / batch.targetBatchSizeKg;
  if (linearCorrection) {
    const desiredRemainingKg = roundKg(newTargetKg - weighedSumKg);
    if (desiredRemainingKg <= 0) {
      res.status(400).json({
        error: `New target (${newTargetKg.toFixed(2)} kg) must exceed already-weighed mass (${weighedSumKg.toFixed(2)} kg).`
      });
      return;
    }
    scaleFactor = desiredRemainingKg / unweighedSumKg;
  }

  const nowIso = new Date().toISOString();
  const prevSize = batch.targetBatchSizeKg;

  for (const alloc of batch.allocations) {
    let allocSum = 0;
    for (const l of alloc.lotsUsed) {
      if (!l.verified) {
        const nextAllocKg = roundKg(l.allocatedKg * scaleFactor);
        const delta = roundKg(nextAllocKg - l.allocatedKg);
        const lotObj = db.lots.find((x) => x.id === l.lotId);
        if (lotObj) {
          lotObj.qtyReservedKg = Math.max(0, roundKg(lotObj.qtyReservedKg + delta));
        }
        l.allocatedKg = nextAllocKg;
      }
      allocSum = roundKg(allocSum + (l.verified ? l.actualWeighedKg ?? l.allocatedKg : l.allocatedKg));
    }
    alloc.targetKg = allocSum;
  }

  batch.targetBatchSizeKg = roundKg(
    batch.allocations.reduce((sum, a) => sum + a.targetKg, 0)
  );
  batch.linearResizeApplied = true;
  batch.recalcFactor = Math.round(scaleFactor * 10000) / 10000;
  if (body.checkReadingNote?.trim()) {
    batch.checkAndAdjustNotes = body.checkReadingNote.trim();
  }

  if (verifiedSecond) {
    batch.secondSignature = {
      signedBy: verifiedSecond.name,
      role: verifiedSecond.role,
      reason:
        mode === 'check_adjust'
          ? `Check & Adjust setpoint correction (${prevSize.toFixed(1)} -> ${batch.targetBatchSizeKg.toFixed(1)} kg)`
          : `Linear batch resize (${prevSize.toFixed(1)} -> ${batch.targetBatchSizeKg.toFixed(1)} kg)`,
      signedAt: nowIso
    };
  }

  const actionTitle =
    mode === 'check_adjust'
      ? 'Check & Adjust Quality Correction'
      : 'Mid-Process Linear Batch Resize';
  const noteSuffix = body.checkReadingNote?.trim()
    ? ` · Check reading: ${body.checkReadingNote.trim()}`
    : '';

  batch.stepRecords.push({
    id: makeId('sr'),
    stepNumber: batch.stepRecords.length + 1,
    phase: 'Ingredient Weighing',
    title: actionTitle,
    targetSpec: `${linearCorrection ? 'Linear remaining correction' : 'Proportional scaling'} (${prevSize.toFixed(2)} -> ${batch.targetBatchSizeKg.toFixed(2)} kg)`,
    actualObservation: `Remaining unweighed targets scaled by ×${batch.recalcFactor}${noteSuffix}`,
    status: 'Completed',
    operator: op,
    recordedAt: nowIso
  });

  appendJobEvent(db, batch.jobOrderId, {
    batchNumber: batch.batchNumber,
    phase: 'Ingredient Weighing',
    action: actionTitle,
    details: `Target batch mass adjusted ${prevSize.toFixed(2)} kg -> ${batch.targetBatchSizeKg.toFixed(2)} kg (factor ×${batch.recalcFactor}).${noteSuffix}`,
    operator: op,
    status: 'Completed'
  });

  recordAudit(db, {
    category: 'Batch Resize',
    entityRef: batch.batchNumber,
    action: actionTitle,
    details: `${prevSize.toFixed(2)} kg -> ${batch.targetBatchSizeKg.toFixed(2)} kg (linear remaining ×${batch.recalcFactor})${noteSuffix}`,
    operator: op,
    secondSigner: verifiedSecond?.name
  });

  saveDatabase(db);
  res.json(batch);
});

// Pause or Resume active weighing session
app.patch('/api/batches/:id/pause', requirePerm('action:weigh'), (req, res) => {
  const { id } = req.params;
  const body = req.body as { paused?: boolean; operator?: string; reason?: string };
  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  if (batch.status === 'Released' || batch.status === 'Rejected' || batch.status === 'Cancelled') {
    res.status(400).json({ error: `Cannot pause or resume a ${batch.status} batch.` });
    return;
  }

  const nextPaused = typeof body.paused === 'boolean' ? body.paused : !batch.paused;
  if (!nextPaused) {
    const joHoldError = getJobOrderHoldError(db, batch.jobOrderId);
    if (joHoldError) {
      res.status(400).json({ error: joHoldError });
      return;
    }
  }
  const op = req.authUser!.name;
  const nowIso = new Date().toISOString();

  batch.paused = nextPaused;
  batch.pausedAt = nextPaused ? nowIso : undefined;
  batch.pausedBy = nextPaused ? op : undefined;

  appendJobEvent(db, batch.jobOrderId, {
    batchNumber: batch.batchNumber,
    phase: 'Ingredient Weighing',
    action: nextPaused ? 'Weighing Session Paused' : 'Weighing Session Resumed',
    details: body.reason?.trim() || (nextPaused ? 'Operator paused scale terminal.' : 'Operator resumed weighing terminal.'),
    operator: op,
    status: 'Completed'
  });

  recordAudit(db, {
    category: 'Weighing',
    entityRef: batch.batchNumber,
    action: nextPaused ? 'Weighing Paused' : 'Weighing Resumed',
    details: body.reason?.trim() || (nextPaused ? 'Session paused by operator' : 'Session resumed by operator'),
    operator: op
  });

  saveDatabase(db);
  res.json(batch);
});

// Multi-stage picking & pre-weigh completeness verification
app.patch('/api/batches/:id/picking', requirePerm('action:weigh'), (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    materialId?: string;
    lotCode?: string;
    picked?: boolean;
    verifyAll?: boolean;
    operator?: string;
  };

  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  if (batch.status === 'Released' || batch.status === 'Rejected' || batch.status === 'Cancelled') {
    res.status(400).json({ error: `Cannot update picking checks on a ${batch.status} batch.` });
    return;
  }
  const joHoldError = getJobOrderHoldError(db, batch.jobOrderId);
  if (joHoldError) {
    res.status(400).json({ error: joHoldError });
    return;
  }

  if (!Array.isArray(batch.pickingItems) || batch.pickingItems.length === 0) {
    batch.pickingItems = buildPickingItems(batch.allocations, db.lots, false);
  }

  const op = req.authUser!.name;
  const nowIso = new Date().toISOString();

  if (body.verifyAll) {
    for (const item of batch.pickingItems) {
      item.picked = true;
      item.pickedBy = item.pickedBy || op;
      item.pickedAt = item.pickedAt || nowIso;
    }
  } else if (body.materialId && body.lotCode) {
    const alloc = batch.allocations.find((a) => a.materialId === body.materialId);
    const matchingLot = alloc?.lotsUsed.find((l) => l.lotCode === body.lotCode);
    if (matchingLot) {
      const plcLineErr = getBatchActiveJobLineError(db, batch.id, matchingLot.entryId);
      if (plcLineErr) {
        res.status(409).json({ error: plcLineErr });
        return;
      }
    }
    const item = batch.pickingItems.find(
      (p) => p.materialId === body.materialId && p.lotCode === body.lotCode
    );
    if (item) {
      item.picked = body.picked ?? !item.picked;
      item.pickedBy = item.picked ? op : undefined;
      item.pickedAt = item.picked ? nowIso : undefined;
    }
  }

  const total = batch.pickingItems.length;
  const pickedCount = batch.pickingItems.filter((p) => p.picked).length;
  batch.pickingVerified = total > 0 && pickedCount === total;

  if (batch.pickingVerified || body.verifyAll) {
    appendJobEvent(db, batch.jobOrderId, {
      batchNumber: batch.batchNumber,
      phase: 'Pre-Op & Staging',
      action: 'Multi-Stage Picking Completeness Checked',
      details: `${pickedCount}/${total} staged FEFO lots verified for weighing.`,
      operator: op,
      status: 'Completed'
    });
    recordAudit(db, {
      category: 'Picking',
      entityRef: batch.batchNumber,
      action: 'Staging Picking Completeness Verified',
      details: `${pickedCount}/${total} ingredient lots staged & scanned.`,
      operator: op
    });
  }

  saveDatabase(db);
  res.json(batch);
});

// Batch Collation verification (assembling weighed containers into master batch vessel/tote)
app.patch('/api/batches/:id/collation', requirePerm('action:weigh'), (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    itemId?: string;
    containerCode?: string;
    collated?: boolean;
    verifyAll?: boolean;
    vesselRef?: string;
    operator?: string;
  };

  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  if (batch.status === 'Released' || batch.status === 'Rejected' || batch.status === 'Cancelled') {
    res.status(400).json({ error: `Cannot update collation checks on a ${batch.status} batch.` });
    return;
  }
  const joHoldError = getJobOrderHoldError(db, batch.jobOrderId);
  if (joHoldError) {
    res.status(400).json({ error: joHoldError });
    return;
  }

  const vessel = body.vesselRef?.trim() || batch.collationVessel || 'Master Batch Tote #1';
  batch.collationVessel = vessel;
  batch.collationItems = buildCollationItems(batch, false);

  const op = req.authUser!.name;
  const nowIso = new Date().toISOString();

  if (body.verifyAll) {
    for (const item of batch.collationItems) {
      item.collated = true;
      item.collatedBy = item.collatedBy || op;
      item.collatedAt = item.collatedAt || nowIso;
      item.vesselRef = vessel;
    }
  } else if (body.containerCode?.trim()) {
    const query = body.containerCode.trim().toUpperCase();
    const match = batch.collationItems.find(
      (c) =>
        c.containerCode.toUpperCase() === query ||
        c.lotCode.toUpperCase() === query ||
        c.sku.toUpperCase() === query
    );
    if (!match) {
      res.status(404).json({ error: `No weighed container or lot matches barcode "${query}".` });
      return;
    }
    match.collated = true;
    match.collatedBy = op;
    match.collatedAt = nowIso;
    match.vesselRef = vessel;
  } else if (body.itemId) {
    const match = batch.collationItems.find((c) => c.id === body.itemId);
    if (match) {
      match.collated = body.collated ?? !match.collated;
      match.collatedBy = match.collated ? op : undefined;
      match.collatedAt = match.collated ? nowIso : undefined;
      match.vesselRef = vessel;
    }
  } else {
    for (const item of batch.collationItems) {
      item.vesselRef = vessel;
    }
  }

  const total = batch.collationItems.length;
  const collatedCount = batch.collationItems.filter((c) => c.collated).length;
  batch.collationVerified = total > 0 && collatedCount === total;

  if (batch.collationVerified || body.verifyAll || body.containerCode || body.itemId) {
    appendJobEvent(db, batch.jobOrderId, {
      batchNumber: batch.batchNumber,
      phase: 'Packaging & Yield',
      action: 'Weighed Containers Collated',
      details: `${collatedCount}/${total} weighed containers collated into ${vessel}.`,
      operator: op,
      status: batch.collationVerified ? 'Completed' : 'In Progress'
    });
    if (batch.collationVerified) {
      recordAudit(db, {
        category: 'Collation',
        entityRef: batch.batchNumber,
        action: 'Batch Component Collation Verified',
        details: `All ${total} weighed ingredient containers collated into ${vessel}.`,
        operator: op
      });
    }
  }

  saveDatabase(db);
  res.json(batch);
});

// Regulated Second Signature sign-off
app.patch('/api/batches/:id/second-signature', requirePerm('action:overdoseRecalc'), (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    signedBy?: string;
    secondSigner?: string;
    secondSignerUserId?: string;
    secondSignerPassword?: string;
    reason?: string;
  };
  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  if (batch.status === 'Released' || batch.status === 'Rejected' || batch.status === 'Cancelled') {
    res.status(400).json({ error: `Cannot record a second signature on a ${batch.status} batch.` });
    return;
  }

  const primaryUser = req.authUser!;
  const secondCheck = verifySecondSignerPin(
    db,
    req,
    {
      secondSigner: body.secondSigner ?? body.signedBy,
      secondSignerUserId: body.secondSignerUserId,
      secondSignerPassword: body.secondSignerPassword
    },
    primaryUser,
    true,
    batch.batchNumber,
    'Regulated Second Signature'
  );
  if (!secondCheck.ok || !secondCheck.signer) {
    res.status(!secondCheck.ok ? secondCheck.status : 400).json({
      error: !secondCheck.ok
        ? secondCheck.error
        : 'Second signature must be executed by a different qualified user with a valid PIN.'
    });
    return;
  }

  const verifiedSigner = secondCheck.signer;
  const nowIso = new Date().toISOString();
  batch.secondSignature = {
    signedBy: verifiedSigner.name,
    role: verifiedSigner.role,
    reason: body.reason?.trim() || 'Regulated Batch Co-Verification',
    signedAt: nowIso
  };

  recordAudit(db, {
    category: 'QA Disposition',
    entityRef: batch.batchNumber,
    action: 'Regulated Second Signature Recorded',
    details: batch.secondSignature.reason,
    operator: primaryUser.name,
    secondSigner: verifiedSigner.name
  });

  saveDatabase(db);
  res.json(batch);
});

// Log CCP & sanitation check on a batch
app.patch('/api/batches/:id/ccp', requirePerm('action:weigh'), (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    ccpId?: string;
    stepName?: string;
    criticalLimit?: string;
    actualReading?: string;
    passed?: boolean;
    preOpSanitationPassed?: boolean;
    allergenCleanVerified?: boolean;
  };

  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  if (batch.status === 'Released' || batch.status === 'Rejected' || batch.status === 'Cancelled') {
    res.status(400).json({ error: `Cannot update CCP logs on a ${batch.status} batch.` });
    return;
  }

  if (typeof body.preOpSanitationPassed === 'boolean') {
    batch.preOpSanitationPassed = body.preOpSanitationPassed;
  }
  if (typeof body.allergenCleanVerified === 'boolean') {
    batch.allergenCleanVerified = body.allergenCleanVerified;
  }

  if (body.ccpId && body.stepName && body.actualReading?.trim()) {
    const existingIdx = batch.ccpLogs.findIndex((c) => c.ccpId === body.ccpId);
    const entry = {
      ccpId: body.ccpId,
      stepName: body.stepName,
      criticalLimit: body.criticalLimit || '',
      actualReading: body.actualReading.trim(),
      passed: Boolean(body.passed),
      checkedBy: req.authUser!.name,
      checkedAt: new Date().toISOString()
    };
    if (existingIdx >= 0) {
      batch.ccpLogs[existingIdx] = entry;
    } else {
      batch.ccpLogs.push(entry);
    }

    appendJobEvent(db, batch.jobOrderId, {
      batchNumber: batch.batchNumber,
      phase: 'CCP Verification',
      action: `CCP Logged: ${entry.stepName}`,
      details: `Reading: ${entry.actualReading} (${entry.passed ? 'PASS' : 'FAIL'} vs ${entry.criticalLimit}).`,
      operator: entry.checkedBy,
      status: entry.passed ? 'Completed' : 'Deviation'
    });
  }

  saveDatabase(db);
  res.json(batch);
});

// Complete batch execution: deduct inventory, release reservations, log StockMovements, move to QA Review
// Optionally fulfill the linked Job Order when all its active batches are finished
app.post('/api/batches/:id/complete', requirePerm('action:weigh'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    actualYieldKg?: number;
    fulfillJobOrder?: boolean;
    notes?: string;
    authUserId?: string;
    authPassword?: string;
  };

  const firebaseToken = getFirebaseToken(req);
  if (firebaseToken) {
    await ensureDocsLoaded(firebaseToken, 'batches', [id]);
    const preDb = loadDatabase();
    const preBatch = preDb.batches.find((b) => b.id === id);
    if (preBatch) {
      const lotIds = preBatch.allocations.flatMap((a) => a.lotsUsed.map((l) => l.lotId));
      if (lotIds.length > 0) {
        await ensureDocsLoaded(firebaseToken, 'lots', lotIds);
      }
      if (preBatch.jobOrderId) {
        await ensureDocsLoaded(firebaseToken, 'jobOrders', [preBatch.jobOrderId]);
        if (body.fulfillJobOrder) {
          await ensureBatchesForJobOrderLoaded(firebaseToken, preBatch.jobOrderId);
        }
      }
    }
  }

  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  if (batch.status !== 'In Progress' && batch.status !== 'Planned') {
    res.status(400).json({ error: `Batch is already ${batch.status}.` });
    return;
  }
  const joHoldError = getJobOrderHoldError(db, batch.jobOrderId);
  if (joHoldError) {
    res.status(400).json({ error: joHoldError });
    return;
  }

  const allVerified = batch.allocations.every((a) => a.lotsUsed.every((l) => l.verified));
  if (!allVerified) {
    res.status(400).json({
      error: 'All allocated ingredient lots must be weighed and verified before completing the batch.'
    });
    return;
  }

  const weighedSumKg = roundKg(
    batch.allocations.reduce(
      (sum, alloc) =>
        sum +
        alloc.lotsUsed.reduce(
          (lotSum, entry) => lotSum + (entry.actualWeighedKg ?? entry.allocatedKg),
          0
        ),
      0
    )
  );
  const rawYield =
    body.actualYieldKg !== undefined && Number.isFinite(Number(body.actualYieldKg)) && Number(body.actualYieldKg) > 0
      ? Number(body.actualYieldKg)
      : weighedSumKg > 0
      ? weighedSumKg
      : batch.targetBatchSizeKg;
  const actualYieldKg = roundKg(rawYield);
  if (!Number.isFinite(actualYieldKg) || actualYieldKg <= 0) {
    res.status(400).json({ error: 'Actual yield weight must be greater than 0 kg.' });
    return;
  }

  // Verify password/PIN authorization strictly before deducting inventory or mutating state
  const authCheck = verifyFinishJobOrderAuth(db, req, req.authUser, body, batch.batchNumber);
  if (!authCheck.ok) {
    res.status(authCheck.status).json({ error: authCheck.error });
    return;
  }
  const authNote = ` Authorized by ${authCheck.authorizer.name} (${authCheck.authorizer.role}).`;

  const recipe = db.recipes.find((r) => r.id === batch.recipeId);
  const shelfLifeDays = recipe?.shelfLifeDays ?? 180;
  const op = req.authUser!.name;
  const nowIso = new Date().toISOString();

  // Deduct actual weighed quantities from lots and clear reservations
  for (const alloc of batch.allocations) {
    for (const lotEntry of alloc.lotsUsed) {
      const lot = db.lots.find((l) => l.id === lotEntry.lotId);
      if (lot) {
        const consumedKg = roundKg(lotEntry.actualWeighedKg ?? lotEntry.allocatedKg);
        lot.qtyReservedKg = Math.max(0, roundKg(lot.qtyReservedKg - lotEntry.allocatedKg));
        lot.qtyAvailableKg = Math.max(0, roundKg(lot.qtyAvailableKg - consumedKg));

        addMovement(db, {
          type: 'Batch Consume',
          lotId: lot.id,
          lotCode: lot.lotCode,
          materialId: alloc.materialId,
          materialName: alloc.materialName,
          deltaKg: -consumedKg,
          balanceAfterKg: lot.qtyAvailableKg,
          referenceId: batch.batchNumber,
          operator: op,
          notes: `Consumed in ${batch.recipeName} (${batch.finishedLotCode})`
        });
      }
    }
  }

  batch.actualYieldKg = actualYieldKg;
  batch.yieldVariancePct =
    Math.round((((actualYieldKg - batch.targetBatchSizeKg) / batch.targetBatchSizeKg) * 100) * 100) /
    100;
  batch.completedAt = nowIso;
  batch.expiryDate = addDaysIso(batch.plannedDate, shelfLifeDays);
  batch.status = 'QA Review';

  const yieldStep = batch.stepRecords.find((s) => s.phase === 'Packaging & Yield');
  if (yieldStep && yieldStep.status !== 'Completed') {
    yieldStep.actualObservation = `Net yield ${actualYieldKg.toFixed(2)} kg (${batch.yieldVariancePct.toFixed(2)}% variance)`;
    yieldStep.status = 'Completed';
    yieldStep.operator = op;
    yieldStep.recordedAt = batch.completedAt;
  }

  appendJobEvent(db, batch.jobOrderId, {
    batchNumber: batch.batchNumber,
    phase: 'Packaging & Yield',
    action: 'Batch Completed & Inventory Deducted',
    details: `Yield ${actualYieldKg.toFixed(2)} kg (${batch.yieldVariancePct.toFixed(2)}%); submitted ${batch.finishedLotCode} to QA Review.${authNote}`,
    operator: op,
    status: 'Completed'
  });

  recordAudit(db, {
    category: 'Production Step',
    entityRef: batch.batchNumber,
    action: 'Batch Completed & Stock Deducted',
    details: `Net yield ${actualYieldKg.toFixed(2)} kg (${batch.yieldVariancePct.toFixed(2)}%); ${batch.finishedLotCode} moved to QA Review.${authNote}`,
    operator: op
  });

  let jobOrderFulfilled = false;
  if (body.fulfillJobOrder && batch.jobOrderId) {
    const jo = db.jobOrders.find((j) => j.id === batch.jobOrderId);
    if (jo && jo.status !== 'Cancelled' && jo.status !== 'Completed') {
      const joBatches = db.batches.filter(
        (b) => b.jobOrderId === jo.id && b.status !== 'Cancelled'
      );
      const allBatchesDone =
        joBatches.length > 0 &&
        joBatches.every((b) => b.status === 'QA Review' || b.status === 'Released');
      if (allBatchesDone) {
        jo.status = 'Completed';
        jo.completedAt = nowIso;
        jobOrderFulfilled = true;
        appendJobEvent(db, jo.id, {
          batchNumber: batch.batchNumber,
          phase: 'Job Dispatch',
          action: 'Job Order Fulfilled & Finished',
          details: `${
            body.notes?.trim() ||
            `Job order ${jo.jobNumber} fulfilled by ${op} after finishing ${batch.batchNumber}.`
          }${authNote}`,
          operator: op,
          status: 'Completed'
        });
        recordAudit(db, {
          category: 'Production Step',
          entityRef: jo.jobNumber,
          action: 'Job Order Fulfilled & Finished',
          details: `Marked ${jo.jobNumber} Completed after finishing ${batch.batchNumber}.${authNote}`,
          operator: op
        });
      }
    }
  }

  saveDatabase(db);

  const sameJoNext = batch.jobOrderId
    ? findNextActiveBatch(db, {
        excludeBatchId: batch.id,
        onlyJobOrderId: batch.jobOrderId
      })
    : undefined;
  const otherJoNext = findNextActiveBatch(db, {
    excludeBatchId: batch.id,
    excludeJobOrderId: batch.jobOrderId
  });

  res.json({
    ...batch,
    jobOrderFulfilled,
    nextBatchId: sameJoNext?.id ?? otherJoNext?.id ?? null
  });
}));

// QA Release or Reject a completed batch
app.patch('/api/batches/:id/qa-release', requirePerm('action:batchQaRelease'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    decision?: 'Released' | 'Rejected';
    qaReleaseNotes?: string;
    secondSigner?: string;
    secondSignerUserId?: string;
    secondSignerPassword?: string;
  };

  const firebaseToken = getFirebaseToken(req);
  if (firebaseToken) {
    await ensureDocsLoaded(firebaseToken, 'batches', [id]);
    const preDb = loadDatabase();
    const preBatch = preDb.batches.find((b) => b.id === id);
    if (preBatch?.jobOrderId) {
      await ensureDocsLoaded(firebaseToken, 'jobOrders', [preBatch.jobOrderId]);
      await ensureBatchesForJobOrderLoaded(firebaseToken, preBatch.jobOrderId);
    }
  }

  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  if (batch.status !== 'QA Review') {
    res.status(400).json({ error: 'Only batches in QA Review can be released or rejected.' });
    return;
  }

  const decision = body.decision === 'Rejected' ? 'Rejected' : 'Released';
  if (decision === 'Released' && batchHasSimulatedPlcWeight(db, batch)) {
    res.status(400).json({
      error: 'QA release is blocked because this batch contains one or more SIMULATED PLC weights. Reject the batch or re-weigh with verified hardware.'
    });
    return;
  }
  const qaUser = req.authUser!;
  const qaOfficer = qaUser.name;
  const notes = body.qaReleaseNotes?.trim() || 'Batch specifications verified.';
  const nowIso = new Date().toISOString();

  const secondCheck = verifySecondSignerPin(
    db,
    req,
    body,
    qaUser,
    false,
    batch.batchNumber,
    `QA ${decision} Co-Sign`
  );
  if (!secondCheck.ok) {
    res.status(secondCheck.status).json({ error: secondCheck.error });
    return;
  }

  batch.status = decision;
  batch.qaReleaseBy = qaOfficer;
  batch.qaReleaseAt = nowIso;
  batch.qaReleaseNotes = notes;

  if (secondCheck.signer) {
    batch.secondSignature = {
      signedBy: secondCheck.signer.name,
      role: secondCheck.signer.role,
      reason: `QA ${decision} co-verification`,
      signedAt: nowIso
    };
  }

  batch.stepRecords.push({
    id: makeId('sr'),
    stepNumber: batch.stepRecords.length + 1,
    phase: 'QA Disposition',
    title: 'Finished Lot QA Sign-Off & Disposition',
    targetSpec: 'All BMR weigh-outs, CCPs & seal checks verified',
    actualObservation: `${decision}: ${notes}${batch.secondSignature ? ` (2nd Sig: ${batch.secondSignature.signedBy})` : ''}`,
    status: decision === 'Released' ? 'Completed' : 'Deviation',
    operator: qaOfficer,
    recordedAt: nowIso
  });

  if (batch.jobOrderId) {
    appendJobEvent(db, batch.jobOrderId, {
      batchNumber: batch.batchNumber,
      phase: 'QA Disposition',
      action: `Finished Lot ${decision}`,
      details: `${batch.finishedLotCode}: ${notes}`,
      operator: qaOfficer,
      status: decision === 'Released' ? 'Completed' : 'Deviation'
    });

    const jo = db.jobOrders.find((j) => j.id === batch.jobOrderId);
    if (jo && jo.status !== 'Completed' && jo.status !== 'Cancelled') {
      const joBatches = db.batches.filter(
        (b) => b.jobOrderId === jo.id && b.status !== 'Cancelled'
      );
      const batchedMass = joBatches.reduce((s, b) => s + b.targetBatchSizeKg, 0);
      const allReleased = joBatches.length > 0 && joBatches.every((b) => b.status === 'Released');
      if (decision === 'Rejected') {
        if (jo.status === 'On Hold') {
          jo.previousStatus = 'QA Hold';
        } else {
          jo.status = 'QA Hold';
        }
      } else if (allReleased && batchedMass >= jo.targetTotalQtyKg - 0.01) {
        if (jo.status !== 'On Hold') {
          jo.status = 'Completed';
          jo.completedAt = nowIso;
        }
      }
    }
  }

  recordAudit(db, {
    category: 'QA Disposition',
    entityRef: batch.batchNumber,
    action: `Finished Lot ${decision}`,
    details: `${batch.finishedLotCode}: ${notes}`,
    operator: qaOfficer,
    secondSigner: batch.secondSignature?.signedBy
  });

  saveDatabase(db);
  res.json(batch);
}));

// Cancel an active/planned batch and release reserved stock
app.post('/api/batches/:id/cancel', requirePerm('action:batchManage'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const firebaseToken = getFirebaseToken(req);
  if (firebaseToken) {
    await ensureDocsLoaded(firebaseToken, 'batches', [id]);
    const preDb = loadDatabase();
    const preBatch = preDb.batches.find((b) => b.id === id);
    if (preBatch) {
      const lotIds = preBatch.allocations.flatMap((a) => a.lotsUsed.map((l) => l.lotId));
      if (lotIds.length > 0) {
        await ensureDocsLoaded(firebaseToken, 'lots', lotIds);
      }
    }
  }

  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  if (batch.status !== 'Planned' && batch.status !== 'In Progress') {
    res.status(400).json({ error: 'Only Planned or In Progress batches can be cancelled.' });
    return;
  }

  for (const alloc of batch.allocations) {
    for (const lotEntry of alloc.lotsUsed) {
      const lot = db.lots.find((l) => l.id === lotEntry.lotId);
      if (lot) {
        lot.qtyReservedKg = Math.max(0, roundKg(lot.qtyReservedKg - lotEntry.allocatedKg));
      }
    }
  }

  batch.status = 'Cancelled';
  cancelQueuedJobsForBatch(db, batch.id, `Batch ${batch.batchNumber} cancelled.`, req.authUser!.name);
  appendJobEvent(db, batch.jobOrderId, {
    batchNumber: batch.batchNumber,
    phase: 'Job Dispatch',
    action: 'Batch Cancelled & Reservations Released',
    details: `Cancelled ${batch.batchNumber}; reserved raw lot quantities returned to available pool.`,
    operator: req.authUser!.name,
    status: 'Deviation'
  });

  saveDatabase(db);
  res.json(batch);
}));

// Scale calibration & routine verification test (GWP™ / OIML R76 / NTEP HB44)
app.post('/api/scales/:id/calibrate', requirePerm('action:calibrateScale'), (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    referenceWeightKg?: number;
    measuredWeightKg?: number;
    weightChecks?: {
      label?: string;
      weightClass?: string;
      weightSerial?: string;
      referenceWeightKg?: number;
      measuredWeightKg?: number;
    }[];
    testWeightClass?: string;
    testWeightSerial?: string;
    certificateNumber?: string;
    certificateExpiryDate?: string;
    operator?: string;
    notes?: string;
    standard?: ScaleDevice['routineTestPlan'] extends infer T
      ? T extends { standard: infer S }
        ? S
        : never
      : never;
    testType?: 'Sensitivity & Repeatability' | 'Eccentricity + Repeatability' | 'Single-Point Check';
    frequencyHours?: number;
  };

  const db = loadDatabase();
  const scale = db.scales.find((s) => s.id === id);
  if (!scale) {
    res.status(404).json({ error: 'Scale device not found.' });
    return;
  }

  const rawPoints =
    Array.isArray(body.weightChecks) && body.weightChecks.length > 0
      ? body.weightChecks
      : [
          {
            label: 'Check Weight',
            weightClass: body.testWeightClass,
            weightSerial: body.testWeightSerial,
            referenceWeightKg: body.referenceWeightKg ?? scale.testWeightKg,
            measuredWeightKg: body.measuredWeightKg
          }
        ];

  const computedChecks: ScaleWeightCheckPoint[] = [];
  for (let i = 0; i < rawPoints.length; i++) {
    const pt = rawPoints[i];
    const refKg = roundKg(Number(pt.referenceWeightKg));
    const measKg = roundKg(Number(pt.measuredWeightKg));
    if (!Number.isFinite(refKg) || refKg <= 0 || !Number.isFinite(measKg) || measKg <= 0) {
      res.status(400).json({
        error: `Weight point ${i + 1} requires valid positive reference and measured weights.`
      });
      return;
    }
    const devG = Math.round((measKg - refKg) * 1000 * 100) / 100;
    const ptPassed = Math.abs(devG) <= scale.toleranceG;
    computedChecks.push({
      id: makeId('wpt'),
      label: String(pt.label || `Point ${i + 1}`).trim() || `Point ${i + 1}`,
      weightClass: pt.weightClass ? String(pt.weightClass).trim() : undefined,
      weightSerial: pt.weightSerial ? String(pt.weightSerial).trim() : undefined,
      referenceWeightKg: refKg,
      measuredWeightKg: measKg,
      deviationG: devG,
      passed: ptPassed
    });
  }

  const worstPoint = computedChecks.reduce((worst, cur) =>
    Math.abs(cur.deviationG) > Math.abs(worst.deviationG) ? cur : worst
  );
  const passed = computedChecks.every((c) => c.passed);
  const nowIso = new Date().toISOString();
  const todayIso = localTodayIso();

  let certExpiryDate = addDaysIso(todayIso, 180);
  if (body.certificateExpiryDate !== undefined && String(body.certificateExpiryDate).trim() !== '') {
    const rawDate = String(body.certificateExpiryDate).trim();
    if (!isValidIsoDate(rawDate)) {
      res.status(400).json({ error: 'Certification expiry date must be a valid calendar date in YYYY-MM-DD format.' });
      return;
    }
    certExpiryDate = rawDate;
  }

  const op = req.authUser!.name;
  const standard = body.standard || scale.routineTestPlan?.standard || 'GWP™';
  const testType = body.testType || scale.routineTestPlan?.testType || 'Sensitivity & Repeatability';
  const freqHours = Math.max(
    1,
    Number(body.frequencyHours) || scale.routineTestPlan?.frequencyHours || 24
  );
  const calSeq = String(
    nextSeq(
      db,
      'calSeq',
      db.calibrationLogs.map((c) => c.certificateNumber || ''),
      /(\d+)$/
    )
  ).padStart(2, '0');
  const defaultCertNum = `ACC-${todayIso.slice(2).replace(/-/g, '')}-${calSeq}`;
  const certNum = body.certificateNumber?.trim() || defaultCertNum;
  const nextDueIso = new Date(Date.now() + freqHours * 3600 * 1000).toISOString();

  const record: ScaleCalibrationRecord = {
    id: makeId('cal'),
    scaleId: scale.id,
    scaleName: scale.name,
    timestamp: nowIso,
    referenceWeightKg: worstPoint.referenceWeightKg,
    measuredWeightKg: worstPoint.measuredWeightKg,
    deviationG: worstPoint.deviationG,
    passed,
    operator: op,
    standard,
    testType,
    certificateNumber: certNum,
    certificateExpiryDate: certExpiryDate,
    testWeightClass: computedChecks[0]?.weightClass || body.testWeightClass?.trim() || undefined,
    testWeightSerial: computedChecks[0]?.weightSerial || body.testWeightSerial?.trim() || undefined,
    weightChecks: computedChecks,
    notes:
      body.notes?.trim() ||
      (passed
        ? `${standard} ${testType} (${computedChecks.length} weight${computedChecks.length > 1 ? 's' : ''}) within ±${scale.toleranceG}g`
        : `Deviation exceeds ±${scale.toleranceG}g tolerance`)
  };

  db.calibrationLogs.unshift(record);
  scale.calibrationStatus = passed ? 'Calibrated' : 'Out of Tolerance';
  scale.lastCalibratedAt = nowIso;
  scale.nextCalibrationDue = nextDueIso;
  scale.certificateNumber = certNum;
  scale.certificateExpiryDate = certExpiryDate;
  scale.routineTestPlan = {
    standard,
    testType,
    frequencyHours: freqHours,
    lastRoutineTestAt: nowIso,
    nextRoutineTestDue: nextDueIso
  };

  const weightSummary = computedChecks
    .map(
      (c) =>
        `${c.label}: ${c.referenceWeightKg.toFixed(3)} -> ${c.measuredWeightKg.toFixed(3)} kg (${c.deviationG >= 0 ? '+' : ''}${c.deviationG.toFixed(2)}g)`
    )
    .join('; ');

  recordAudit(db, {
    category: 'Calibration',
    entityRef: scale.id,
    action: `${scale.name} ${standard} Verification ${passed ? 'Passed' : 'FAILED'} (${certNum})`,
    details: `${testType} [${weightSummary}] vs ±${scale.toleranceG}g · Cert expires ${certExpiryDate}.`,
    operator: op
  });

  saveDatabase(db);
  res.status(201).json({ scale, record });
});

// Register a new weighing scale device (Administrator)
app.post('/api/scales', requirePerm('action:scaleConfig'), (req, res) => {
  const body = (req.body || {}) as {
    name?: string;
    model?: string;
    category?: ScaleDevice['category'];
    minKg?: number;
    maxKg?: number;
    readabilityKg?: number;
    testWeightKg?: number;
    toleranceG?: number;
    calibrationStatus?: 'Calibrated' | 'Due Soon';
    certificateNumber?: string;
    certificateExpiryDate?: string;
    routineTestPlan?: ScaleDevice['routineTestPlan'];
    connectionConfig?: unknown;
  };

  const name = String(body.name || '').trim();
  const model = String(body.model || '').trim();
  const validCategories: ScaleDevice['category'][] = ['Micro Balance', 'Bench Scale', 'Floor Scale'];
  const category = validCategories.includes(body.category as ScaleDevice['category'])
    ? (body.category as ScaleDevice['category'])
    : null;

  if (!name || name.length > 80) {
    res.status(400).json({ error: 'Scale name is required (max 80 characters).' });
    return;
  }
  if (!model || model.length > 100) {
    res.status(400).json({ error: 'Scale model description is required (max 100 characters).' });
    return;
  }
  if (!category) {
    res.status(400).json({ error: 'Scale category must be Micro Balance, Bench Scale, or Floor Scale.' });
    return;
  }

  const minKg = Number(body.minKg);
  const maxKg = Number(body.maxKg);
  const readabilityKg = Number(body.readabilityKg);
  const testWeightKg = Number(body.testWeightKg);
  const toleranceG = Number(body.toleranceG);

  if (!Number.isFinite(minKg) || minKg < 0 || !Number.isFinite(maxKg) || maxKg <= minKg) {
    res.status(400).json({ error: 'Max capacity must be greater than Min capacity (and Min ≥ 0).' });
    return;
  }
  if (!Number.isFinite(readabilityKg) || readabilityKg <= 0 || readabilityKg > maxKg) {
    res.status(400).json({ error: 'Readability (d) must be a positive number smaller than Max capacity.' });
    return;
  }
  if (!Number.isFinite(testWeightKg) || testWeightKg <= 0 || !Number.isFinite(toleranceG) || toleranceG <= 0) {
    res.status(400).json({ error: 'Check weight (kg) and tolerance (g) must be positive numbers.' });
    return;
  }

  const { config, error } = validateScaleConnectionConfig(body.connectionConfig);
  if (error || !config) {
    res.status(400).json({ error: error || 'Invalid scale connection configuration.' });
    return;
  }

  const db = loadDatabase();
  if (db.scales.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
    res.status(409).json({ error: `Scale "${name}" already exists.` });
    return;
  }

  const nowIso = new Date().toISOString();
  const initialStatus: ScaleDevice['calibrationStatus'] =
    body.calibrationStatus === 'Due Soon' ? 'Due Soon' : 'Calibrated';
  const freqH = Math.max(1, Number(body.routineTestPlan?.frequencyHours) || 24);
  const rawExpiry = String(body.certificateExpiryDate || '').trim();
  const certExpiry = /^\d{4}-\d{2}-\d{2}$/.test(rawExpiry)
    ? rawExpiry
    : addDaysIso(nowIso.slice(0, 10), 180);

  const newScale: ScaleDevice = {
    id: makeId('scale'),
    name,
    model,
    category,
    minKg: roundKg(minKg),
    maxKg: roundKg(maxKg),
    readabilityKg: Math.round(readabilityKg * 10000) / 10000,
    calibrationStatus: initialStatus,
    lastCalibratedAt: nowIso,
    nextCalibrationDue: addDaysIso(nowIso.slice(0, 10), initialStatus === 'Calibrated' ? 7 : 0),
    certificateNumber: body.certificateNumber?.trim() || undefined,
    certificateExpiryDate: certExpiry,
    testWeightKg: roundKg(testWeightKg),
    toleranceG: Math.round(toleranceG * 100) / 100,
    routineTestPlan: {
      standard: body.routineTestPlan?.standard || 'GWP™',
      testType: body.routineTestPlan?.testType || 'Sensitivity & Repeatability',
      frequencyHours: freqH,
      lastRoutineTestAt: nowIso,
      nextRoutineTestDue:
        initialStatus === 'Calibrated'
          ? new Date(Date.now() + freqH * 3600 * 1000).toISOString()
          : nowIso
    },
    connectionConfig: config,
    connectionStatus: config.transport === 'Simulated' ? 'Simulated' : 'Disconnected'
  };

  db.scales.push(newScale);

  const linkDesc =
    config.transport === 'Simulated'
      ? 'Simulated Load Cell'
      : `${config.transport} · ${config.protocol} @ ${config.host}:${config.port}`;

  recordAudit(db, {
    category: 'Calibration',
    entityRef: newScale.id,
    action: `Scale Device Registered (${newScale.name})`,
    details: `${newScale.category} (${newScale.minKg}–${newScale.maxKg} kg, d=${newScale.readabilityKg} kg) via ${linkDesc}.`,
    operator: req.authUser?.name || 'Administrator'
  });

  saveDatabase(db);
  res.status(201).json(newScale);
});

// Remove a registered weighing scale device (Administrator)
app.delete('/api/scales/:id', requirePerm('action:scaleConfig'), (req, res) => {
  const { id } = req.params;
  const db = loadDatabase();
  if (db.scales.length <= 1) {
    res.status(400).json({ error: 'At least one weighing scale must remain registered in the plant.' });
    return;
  }
  const idx = db.scales.findIndex((s) => s.id === id);
  if (idx === -1) {
    res.status(404).json({ error: 'Scale device not found.' });
    return;
  }
  const [removed] = db.scales.splice(idx, 1);

  recordAudit(db, {
    category: 'Calibration',
    entityRef: removed.id,
    action: `Scale Device Removed (${removed.name})`,
    details: `Decommissioned ${removed.model} (${removed.category}).`,
    operator: req.authUser?.name || 'Administrator'
  });

  saveDatabase(db);
  res.json({ deletedId: removed.id });
});

// Save scale LAN / protocol / Modbus TCP configuration (Administrator)
app.put('/api/scales/:id/connection', requirePerm('action:scaleConfig'), (req, res) => {
  const { id } = req.params;
  const db = loadDatabase();
  const scale = db.scales.find((s) => s.id === id);
  if (!scale) {
    res.status(404).json({ error: 'Scale device not found.' });
    return;
  }

  const { config, error } = validateScaleConnectionConfig(req.body, scale.connectionConfig);
  if (error || !config) {
    res.status(400).json({ error: error || 'Invalid scale connection configuration.' });
    return;
  }

  scale.connectionConfig = config;
  scale.connectionStatus = config.transport === 'Simulated' ? 'Simulated' : 'Disconnected';
  scale.lastError = undefined;

  const endpointDesc =
    config.transport === 'Simulated'
      ? 'Simulated Load Cell'
      : `${config.transport} · ${config.protocol} @ ${config.host}:${config.port}`;

  recordAudit(db, {
    category: 'Calibration',
    entityRef: scale.id,
    action: `${scale.name} Communication Updated`,
    details: `${endpointDesc}${config.transport === 'Modbus TCP' || config.protocol === 'Modbus TCP (FC03/FC04)' ? ` (Unit ${config.modbusUnitId}, FC0${config.modbusFunctionCode}, Reg ${config.modbusRegisterAddress}, ${config.modbusDataType}/${config.modbusByteOrder})` : ''}.`,
    operator: req.authUser?.name || 'Administrator'
  });

  saveDatabase(db);
  res.json(scale);
});

// Test LAN / Modbus scale connection and inspect raw TX/RX frame
app.post('/api/scales/:id/test', requirePerm('action:calibrateScale'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const db = loadDatabase();
  const scale = db.scales.find((s) => s.id === id);
  if (!scale) {
    res.status(404).json({ error: 'Scale device not found.' });
    return;
  }

  const body = (req.body || {}) as { connectionConfig?: unknown };
  const isDraftTest = body.connectionConfig !== undefined;
  const validated = validateScaleConnectionConfig(
    isDraftTest ? body.connectionConfig : scale.connectionConfig,
    scale.connectionConfig
  );
  if (validated.error || !validated.config) {
    res.status(400).json({ error: validated.error || 'Invalid scale connection configuration.' });
    return;
  }

  const result = await probeAndReadScale(scale.id, validated.config, scale.testWeightKg);

  if (!isDraftTest) {
    scale.connectionStatus = result.simulated
      ? 'Simulated'
      : result.reachable
      ? 'Connected'
      : 'Error';
    scale.lastCommunicationAt = result.testedAt;
    scale.lastError = result.error;
    saveDatabase(db);
  }

  res.json(result);
}));

// Read live weight from configured LAN / Modbus scale
app.post('/api/scales/:id/read', requirePerm('action:weigh'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const db = loadDatabase();
  const scale = db.scales.find((s) => s.id === id);
  if (!scale) {
    res.status(404).json({ error: 'Scale device not found.' });
    return;
  }

  const validated = validateScaleConnectionConfig(scale.connectionConfig, scale.connectionConfig);
  if (validated.error || !validated.config) {
    res.status(400).json({ error: validated.error || 'Scale connection configuration is invalid.' });
    return;
  }

  const cfg = validated.config;
  const result = await probeAndReadScale(scale.id, cfg, 0);

  if (!result.reachable) {
    scale.connectionStatus = 'Error';
    scale.lastCommunicationAt = result.testedAt;
    scale.lastError = result.error;
    saveDatabase(db);
    res.status(502).json({
      error: result.error || `Scale ${scale.name} unreachable at ${result.endpoint}.`,
      result
    });
    return;
  }

  const nextStatus = result.simulated ? 'Simulated' : 'Connected';
  if (scale.connectionStatus !== nextStatus || scale.lastError) {
    scale.connectionStatus = nextStatus;
    scale.lastError = undefined;
    scale.lastCommunicationAt = result.testedAt;
    saveDatabase(db);
  }

  recordScaleGatewayReading(
    req.firebaseUid || '',
    scale.id,
    result.weightKg ?? 0,
    result.stable ?? true,
    Boolean(result.simulated)
  );

  res.json({
    scaleId: scale.id,
    simulated: result.simulated,
    transport: result.transport,
    protocol: result.protocol,
    weightKg: result.weightKg ?? 0,
    unit: result.unit ?? 'kg',
    stable: result.stable ?? true,
    latencyMs: result.latencyMs,
    rawRx: result.rawRx,
    timestamp: result.testedAt
  });
}));

// Send hardware Zero or Tare command to configured scale
app.post('/api/scales/:id/command', requirePerm('action:weigh'), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const body = (req.body || {}) as { command?: string };
  const cmd = body.command === 'ZERO' || body.command === 'TARE' ? body.command : null;
  if (!cmd) {
    res.status(400).json({ error: 'Command must be ZERO or TARE.' });
    return;
  }

  const db = loadDatabase();
  const scale = db.scales.find((s) => s.id === id);
  if (!scale) {
    res.status(404).json({ error: 'Scale device not found.' });
    return;
  }

  const validated = validateScaleConnectionConfig(scale.connectionConfig, scale.connectionConfig);
  if (validated.error || !validated.config) {
    res.status(400).json({ error: validated.error || 'Scale connection configuration is invalid.' });
    return;
  }

  const execRes = await sendScaleCommand(scale.id, validated.config, cmd);
  if (!execRes.ok) {
    res.status(502).json({
      error: execRes.error || `Failed to send ${cmd} command to ${scale.name}.`,
      ...execRes
    });
    return;
  }

  res.json(execRes);
}));

// Import master materials, inventory lots, or production job orders (CSV / ERP/MES interface)
app.post('/api/import', requireAuth, asyncHandler(async (req, res) => {
  const body = req.body as {
    kind?: 'materials' | 'lots' | 'jobOrders';
    records?: Record<string, unknown>[];
  };

  if (!body.kind || !Array.isArray(body.records) || body.records.length === 0) {
    res.status(400).json({ error: 'Provide import kind (materials | lots | jobOrders) and non-empty records.' });
    return;
  }

  const allowed =
    hasPermission(req.authUser, 'action:erpImport') ||
    (body.kind === 'materials' && hasPermission(req.authUser, 'action:skuCreate')) ||
    (body.kind === 'lots' && hasPermission(req.authUser, 'action:receiveLot')) ||
    (body.kind === 'jobOrders' && hasPermission(req.authUser, 'action:jobDispatch'));

  if (!allowed) {
    res.status(403).json({
      error: `Insufficient permissions to import ${body.kind}.`
    });
    return;
  }

  const db = loadDatabase();
  const firebaseToken = getFirebaseToken(req);
  const op = req.authUser!.name;
  let importedCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  if (body.kind === 'materials') {
    for (const row of body.records) {
      const sku = String(row.sku || '').trim().toUpperCase();
      const name = String(row.name || '').trim();
      if (!sku || !name) {
        skippedCount += 1;
        errors.push('Skipped material row missing SKU or name.');
        continue;
      }
      if (db.materials.some((m) => m.sku.toUpperCase() === sku)) {
        skippedCount += 1;
        errors.push(`Skipped duplicate SKU ${sku}.`);
        continue;
      }

      const rawTol = Number(row.defaultTolerancePct);
      const defaultTolerancePct =
        Number.isFinite(rawTol) && rawTol > 0
          ? Math.round(Math.min(25, Math.max(0.01, rawTol)) * 100) / 100
          : 0.5;

      const parsedCost = Number(row.defaultUnitCostPerKg);
      const validCategories: MaterialCategory[] = [
        'Dry Goods',
        'Dairy & Fats',
        'Sweeteners',
        'Proteins',
        'Hydrocolloids & Acids',
        'Flavors & Extracts'
      ];
      const matchedCat =
        validCategories.find((c) => c.toLowerCase() === String(row.category || '').trim().toLowerCase()) ??
        'Dry Goods';
      const validStorage: StorageRequirement[] = [
        'Dry (<55% RH)',
        'Ambient (15-22°C)',
        'Refrigerated (2-4°C)',
        'Frozen (-18°C)'
      ];
      const matchedStorage =
        validStorage.find(
          (s) => s.toLowerCase() === String(row.storageRequirement || '').trim().toLowerCase()
        ) ?? 'Dry (<55% RH)';

      const validPackUnits = ['Bag', 'Drum', 'Pail', 'Carton', 'Box', 'Tote', 'Bulk'] as const;
      const matchedPackUnit = validPackUnits.find(
        (u) => u.toLowerCase() === String(row.packingUnit || '').trim().toLowerCase()
      );
      const rawPackKg = Number(row.bagWeightKg);
      const bagWeightKg =
        Number.isFinite(rawPackKg) && rawPackKg > 0
          ? Math.round(Math.min(100000, rawPackKg) * 1000) / 1000
          : undefined;
      const packingUnit = matchedPackUnit ?? (bagWeightKg ? 'Bag' : undefined);

      db.materials.push({
        id: makeId('mat'),
        sku,
        name,
        category: matchedCat,
        defaultUnitCostPerKg: Number.isFinite(parsedCost) && parsedCost >= 0 ? parsedCost : 0,
        reorderPointKg: Math.max(0, Number(row.reorderPointKg) || 25),
        allergens: Array.isArray(row.allergens) ? (row.allergens as Allergen[]) : [],
        storageRequirement: matchedStorage,
        defaultTolerancePct,
        activeContentPct: Math.min(100, Math.max(1, Number(row.activeContentPct) || 100)),
        ...(packingUnit ? { packingUnit } : {}),
        ...(bagWeightKg ? { bagWeightKg } : {}),
        ghsHazards:
          Array.isArray(row.ghsHazards) && row.ghsHazards.length > 0
            ? (row.ghsHazards as GhsHazard[])
            : ['None'],
        barcode: String(row.barcode || '').trim() || `${sku}-RM`,
        nutritionPer100g: { calories: 0, proteinG: 0, fatG: 0, carbsG: 0, sugarG: 0, sodiumMg: 0 }
      });
      importedCount += 1;
    }
  } else if (body.kind === 'lots') {
    const canDirectRelease = hasPermission(req.authUser, 'action:lotQa');
    const todayIso = localTodayIso();

    for (const row of body.records) {
      const lotCode = String(row.lotCode || '').trim().toUpperCase();
      const rawMatId = String(row.materialId || '').trim();
      const rawSku = String(row.sku || '').trim().toUpperCase();
      const material =
        db.materials.find((m) => m.id === rawMatId) ??
        db.materials.find((m) => m.sku.toUpperCase() === rawSku);

      if (!lotCode || !material) {
        skippedCount += 1;
        errors.push(`Skipped lot ${lotCode || '(blank)'}: unknown SKU ${rawSku || rawMatId || '(none)'}.`);
        continue;
      }
      let duplicateLot = db.lots.some((l) => l.lotCode.toUpperCase() === lotCode);
      if (!duplicateLot && firebaseToken) {
        const cloudMatch = await findLotByCodeInFirestore(firebaseToken, lotCode);
        duplicateLot = Boolean(cloudMatch);
      }
      if (duplicateLot) {
        skippedCount += 1;
        errors.push(`Skipped duplicate lot ${lotCode}.`);
        continue;
      }

      const qtyKg = roundKg(Number(row.qtyInitialKg));
      const expiryDate = String(row.expiryDate || '').trim();
      if (!Number.isFinite(qtyKg) || qtyKg <= 0 || !isValidIsoDate(expiryDate)) {
        skippedCount += 1;
        errors.push(`Skipped lot ${lotCode}: valid quantity and expiry date (YYYY-MM-DD) required.`);
        continue;
      }

      const rawReceived = String(row.receivedDate || '').trim();
      const receivedDate = rawReceived ? rawReceived : todayIso;
      if (!isValidIsoDate(receivedDate)) {
        skippedCount += 1;
        errors.push(`Skipped lot ${lotCode}: invalid received date "${rawReceived}".`);
        continue;
      }

      const rawCostProvided =
        row.unitCostPerKg !== undefined &&
        row.unitCostPerKg !== null &&
        String(row.unitCostPerKg).trim() !== '';
      const parsedCost = rawCostProvided ? Number(row.unitCostPerKg) : NaN;
      const unitCostPerKg =
        rawCostProvided && Number.isFinite(parsedCost) && parsedCost >= 0
          ? parsedCost
          : material.defaultUnitCostPerKg ?? 0;

      const requestedQa = String(row.qaStatus || 'Quarantine').trim();
      const qaStatus: QaStatus =
        canDirectRelease && requestedQa === 'Released'
          ? 'Released'
          : requestedQa === 'Hold'
          ? 'Hold'
          : 'Quarantine';

      const newLot: InventoryLot = {
        id: makeId('lot'),
        lotCode,
        materialId: material.id,
        supplierName: '',
        coaNumber: String(row.coaNumber || '').trim().toUpperCase() || 'N/A',
        receivedDate,
        expiryDate,
        qtyInitialKg: qtyKg,
        qtyAvailableKg: qtyKg,
        qtyReservedKg: 0,
        unitCostPerKg,
        qaStatus,
        qaVerifiedBy: qaStatus === 'Released' ? op : undefined,
        qaNotes: row.qaNotes ? String(row.qaNotes).trim() : undefined,
        storageZone: String(row.storageZone || '').trim() || 'Receiving Bay R-01'
      };

      db.lots.unshift(newLot);
      addMovement(db, {
        type: 'Receive',
        lotId: newLot.id,
        lotCode: newLot.lotCode,
        materialId: material.id,
        materialName: material.name,
        deltaKg: qtyKg,
        balanceAfterKg: qtyKg,
        referenceId: newLot.coaNumber,
        operator: op,
        notes: `CSV/Batch import (${newLot.qaStatus})`
      });
      importedCount += 1;
    }
  } else if (body.kind === 'jobOrders') {
    const todayIso = localTodayIso();
    for (const row of body.records) {
      const recipeCode = String(row.recipeCode || '').trim().toUpperCase();
      const recipe = db.recipes.find((r) => r.code.toUpperCase() === recipeCode);
      if (!recipe) {
        skippedCount += 1;
        errors.push(`Skipped job order row: unknown recipe code "${recipeCode || '(blank)'}".`);
        continue;
      }
      if (recipe.status !== 'Approved') {
        skippedCount += 1;
        errors.push(`Skipped job order row: recipe ${recipe.code} is ${recipe.status} (must be Approved).`);
        continue;
      }
      const targetTotalQtyKg = roundKg(Number(row.targetTotalQtyKg) || recipe.standardBatchSizeKg);
      if (!Number.isFinite(targetTotalQtyKg) || targetTotalQtyKg <= 0) {
        skippedCount += 1;
        errors.push(`Skipped job order row for ${recipe.code}: quantity must be > 0 kg.`);
        continue;
      }

      const rawScheduled = String(row.scheduledDate || '').trim();
      const scheduledDate = rawScheduled && isValidIsoDate(rawScheduled) ? rawScheduled : todayIso;
      const rawDue = String(row.dueDate || '').trim();
      const dueDate = rawDue && isValidIsoDate(rawDue) ? rawDue : addDaysIso(scheduledDate, 2);
      const seq = String(
        nextSeq(
          db,
          'jobOrderSeq',
          db.jobOrders.map((j) => j.jobNumber),
          /(\d+)$/
        )
      ).padStart(2, '0');
      const dateStamp = scheduledDate.replace(/-/g, '').slice(2);
      const batchSizeLimitKg = roundKg(Number(row.batchSizeLimitKg) || recipe.standardBatchSizeKg);

      const jo: JobOrder = {
        id: makeId('jo'),
        jobNumber: `JO-${dateStamp}-${seq}`,
        recipeId: recipe.id,
        recipeCode: recipe.code,
        recipeName: recipe.name,
        recipeRevision: recipe.revision,
        customerOrOrderRef: String(row.customerOrOrderRef || 'ERP-IMPORT').trim(),
        priority: 'Standard',
        status: 'Open',
        targetTotalQtyKg,
        batchSizeLimitKg,
        scheduledDate,
        dueDate,
        productionLine: String(row.productionLine || 'Station 01 - Micro & Bench Scales'),
        supervisor: op,
        notes: 'Imported via CSV / ERP data interface.',
        createdAt: new Date().toISOString(),
        batchIds: [],
        eventLogs: [
          {
            id: makeId('evt'),
            timestamp: new Date().toISOString(),
            batchNumber: '—',
            phase: 'Job Dispatch',
            action: 'Job Order Imported',
            details: `Imported ${targetTotalQtyKg.toFixed(2)} kg for ${recipe.code}.`,
            operator: op,
            status: 'Completed'
          }
        ]
      };
      db.jobOrders.unshift(jo);
      importedCount += 1;
    }
  }

  recordAudit(db, {
    category: 'Data Exchange',
    entityRef: body.kind,
    action: `Data Import (${body.kind})`,
    details: `Imported ${importedCount} record(s)${skippedCount > 0 ? `, skipped ${skippedCount}` : ''}.`,
    operator: op
  });

  saveDatabase(db);
  res.json({ importedCount, skippedCount, errors: errors.slice(0, 10) });
}));

function escapeXml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Export consumption, jobs & audit data in ProRecipe XT XML format
app.get('/api/export/xml', requirePerm('action:complianceExport'), asyncHandler(async (req, res) => {
  const firebaseToken = getFirebaseToken(req);
  const db = loadDatabase();
  const batches = firebaseToken
    ? await fetchAllCollectionDocs<BatchRun>(firebaseToken, 'batches')
    : db.batches;
  const lots = firebaseToken
    ? await fetchAllCollectionDocs<InventoryLot>(firebaseToken, 'lots')
    : db.lots;
  const jobOrders = firebaseToken
    ? await fetchAllCollectionDocs<JobOrder>(firebaseToken, 'jobOrders')
    : db.jobOrders;

  const batchesXml = batches
    .map((b) => {
      const lotsXml = b.allocations
        .flatMap((a) =>
          a.lotsUsed.map(
            (l) =>
              `        <Consumption sku="${escapeXml(a.sku)}" material="${escapeXml(a.materialName)}" lot="${escapeXml(l.lotCode)}" coa="${escapeXml(l.coaNumber)}" targetKg="${l.allocatedKg.toFixed(3)}" actualKg="${(l.actualWeighedKg ?? 0).toFixed(3)}" verified="${l.verified}" />`
          )
        )
        .join('\n');
      return `      <Batch id="${escapeXml(b.batchNumber)}" finishedLot="${escapeXml(b.finishedLotCode)}" job="${escapeXml(b.jobNumber ?? '')}" recipe="${escapeXml(b.recipeCode)}" status="${escapeXml(b.status)}" targetKg="${b.targetBatchSizeKg.toFixed(3)}" actualYieldKg="${(b.actualYieldKg ?? 0).toFixed(3)}">\n${lotsXml}\n      </Batch>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<BatchLedgerExport generatedAt="${escapeXml(new Date().toISOString())}" standard="21CFR117-GAMP5">\n  <Summary materials="${db.materials.length}" lots="${lots.length}" recipes="${db.recipes.length}" jobOrders="${jobOrders.length}" batches="${batches.length}" />\n  <ProductionBatches>\n${batchesXml}\n  </ProductionBatches>\n</BatchLedgerExport>\n`;

  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="batchledger-export-${localTodayIso()}.xml"`);
  res.send(xml);
}));

// =========================================================================
// KEYENCE PLC BRIDGE (Admin/Config + Weighing + External Bridge API)
// =========================================================================

// Lightweight status indicator for weighing operators (does NOT expose config/keys)
app.get('/api/plc/indicator', requireAuth, (_req, res) => {
  const db = loadDatabase();
  const cfg = ensurePlcConfig(db);
  res.json({
    enabled: cfg.enabled,
    online: isPlcBridgeOnline(cfg),
    stationName: cfg.stationName,
    simulated: cfg.simulatePlc
  });
});

// Full PLC Bridge status & data (strictly action:scaleConfig)
app.get('/api/plc/status', requirePerm('action:scaleConfig'), (_req, res) => {
  const db = loadDatabase();
  ensurePlcCollections(db);
  const pastStations = Array.from(
    new Set(
      [
        ...db.batches.map((b) => b.productionLine?.trim()),
        ...db.jobOrders.map((j) => j.productionLine?.trim())
      ].filter((s): s is string => Boolean(s))
    )
  ).sort((a, b) => a.localeCompare(b));

  res.json({
    config: toPlcConfigPublic(db),
    materialCodes: db.plcMaterialCodes ?? [],
    jobs: [...(db.plcJobs ?? [])].sort((a, b) => b.jobNumber - a.jobNumber),
    failedRecords: [...(db.plcRecords ?? [])]
      .filter((r) => r.matchStatus === 'Failed')
      .sort((a, b) => (b.processedAtIso || '').localeCompare(a.processedAtIso || '')),
    recentRecords: [...(db.plcRecords ?? [])]
      .sort((a, b) => (b.processedAtIso || '').localeCompare(a.processedAtIso || ''))
      .slice(0, 50),
    pastStations,
    batchLinks: db.plcBatchLinks ?? []
  });
});

// Create / replace pairing key (locked while any job is Sent or Accepted; key shown ONCE)
app.post('/api/plc/pairing-key', requirePerm('action:scaleConfig'), (req, res) => {
  const db = loadDatabase();
  if (hasActivePlcLock(db)) {
    res.status(409).json({
      error: 'Pairing key cannot be changed while a PLC job is Sent or Accepted. Stop it at the PLC first.'
    });
    return;
  }
  const cfg = ensurePlcConfig(db);
  const { key, hash, prefix } = generateBridgeKey();
  const nowIso = new Date().toISOString();
  const replaced = Boolean(cfg.pairingKeyHash);

  cfg.pairingKeyHash = hash;
  cfg.pairingKeyPrefix = prefix;
  cfg.pairingKeyCreatedAt = nowIso;
  cfg.updatedBy = req.authUser!.name;
  cfg.updatedAtIso = nowIso;

  recordAudit(db, {
    category: 'PLC',
    entityRef: 'PLC Bridge',
    action: replaced ? 'Pairing Key Replaced' : 'Pairing Key Created',
    details: `Key prefix ${prefix}... generated by ${req.authUser!.name}. Plaintext shown once and stored as scrypt hash only.`,
    operator: req.authUser!.name
  });

  saveDatabase(db);
  res.json({
    pairingKey: key,
    config: toPlcConfigPublic(db)
  });
});

// Cancel active pairing key (locked while any job is Sent or Accepted)
app.delete('/api/plc/pairing-key', requirePerm('action:scaleConfig'), (req, res) => {
  const db = loadDatabase();
  if (hasActivePlcLock(db)) {
    res.status(409).json({
      error: 'Pairing key cannot be cancelled while a PLC job is Sent or Accepted. Stop it at the PLC first.'
    });
    return;
  }
  const cfg = ensurePlcConfig(db);
  const hadKey = Boolean(cfg.pairingKeyHash);
  delete cfg.pairingKeyHash;
  delete cfg.pairingKeyPrefix;
  delete cfg.pairingKeyCreatedAt;
  cfg.updatedBy = req.authUser!.name;
  cfg.updatedAtIso = new Date().toISOString();

  if (hadKey) {
    recordAudit(db, {
      category: 'PLC',
      entityRef: 'PLC Bridge',
      action: 'Pairing Key Cancelled',
      details: `Active pairing key revoked by ${req.authUser!.name}.`,
      operator: req.authUser!.name
    });
  }

  saveDatabase(db);
  res.json({ config: toPlcConfigPublic(db) });
});

// Update PLC link enabled, station name, or simulation mode
app.patch('/api/plc/settings', requirePerm('action:scaleConfig'), (req, res) => {
  const body = req.body as {
    enabled?: boolean;
    stationName?: string;
    simulatePlc?: boolean;
  };
  const db = loadDatabase();
  const cfg = ensurePlcConfig(db);
  const locked = hasActivePlcLock(db);
  const changes: string[] = [];

  if (body.enabled !== undefined || body.stationName !== undefined) {
    if (locked) {
      res.status(409).json({
        error: 'PLC link and station settings are locked while a job is Sent or Accepted.'
      });
      return;
    }
  }

  if (body.enabled !== undefined && Boolean(body.enabled) !== cfg.enabled) {
    cfg.enabled = Boolean(body.enabled);
    changes.push(`Link ${cfg.enabled ? 'enabled' : 'disabled'}`);
  }
  if (body.stationName !== undefined) {
    const cleanStation = String(body.stationName).trim().slice(0, 120);
    if (cleanStation !== cfg.stationName) {
      changes.push(`Station "${cfg.stationName || 'Unassigned'}" -> "${cleanStation || 'Unassigned'}"`);
      cfg.stationName = cleanStation;
    }
  }
  if (body.simulatePlc !== undefined && Boolean(body.simulatePlc) !== cfg.simulatePlc) {
    if (req.authUser!.role !== 'Administrator') {
      res.status(403).json({
        error: 'Only Administrators can turn Simulate PLC on or off.'
      });
      return;
    }
    cfg.simulatePlc = Boolean(body.simulatePlc);
    changes.push(`Simulate PLC ${cfg.simulatePlc ? 'turned ON' : 'turned OFF'}`);
  }

  if (changes.length > 0) {
    cfg.updatedBy = req.authUser!.name;
    cfg.updatedAtIso = new Date().toISOString();
    recordAudit(db, {
      category: 'PLC',
      entityRef: 'PLC Bridge',
      action: 'PLC Settings Updated',
      details: changes.join('; '),
      operator: req.authUser!.name
    });
    saveDatabase(db);
  }

  res.json({ config: toPlcConfigPublic(db) });
});

// Save material PLC codes (integers 1..999999, unique, no duplicates, locked while Sent/Accepted)
app.put('/api/plc/material-codes', requirePerm('action:scaleConfig'), (req, res) => {
  const body = req.body as {
    codes?: Array<{ materialId: string; plcCode: number | string | null | '' }>;
  };
  const db = loadDatabase();
  if (hasActivePlcLock(db)) {
    res.status(409).json({
      error: 'Material PLC codes are locked while a job is Sent or Accepted.'
    });
    return;
  }
  ensurePlcCollections(db);

  if (!Array.isArray(body.codes)) {
    res.status(400).json({ error: 'codes array is required.' });
    return;
  }

  const validMaterialIds = new Set(db.materials.map((m) => m.id));
  const nextMap = new Map<string, number>();

  for (const item of db.plcMaterialCodes!) {
    if (validMaterialIds.has(item.materialId)) {
      nextMap.set(item.materialId, item.plcCode);
    }
  }

  for (const entry of body.codes) {
    const matId = String(entry.materialId ?? '').trim();
    if (!validMaterialIds.has(matId)) {
      res.status(400).json({ error: `Material ${matId} not found.` });
      return;
    }
    const rawVal = entry.plcCode;
    if (rawVal === null || rawVal === '' || rawVal === undefined) {
      nextMap.delete(matId);
      continue;
    }
    const num = Number(rawVal);
    if (
      !Number.isInteger(num) ||
      num < PLC_MATERIAL_CODE_MIN ||
      num > PLC_MATERIAL_CODE_MAX
    ) {
      res.status(400).json({
        error: `PLC code must be a whole number from ${PLC_MATERIAL_CODE_MIN} to ${PLC_MATERIAL_CODE_MAX}.`
      });
      return;
    }
    nextMap.set(matId, num);
  }

  // Enforce strict uniqueness across all materials
  const seenCodes = new Map<number, string>();
  for (const [matId, code] of nextMap.entries()) {
    if (seenCodes.has(code)) {
      const firstMat = db.materials.find((m) => m.id === seenCodes.get(code));
      const secondMat = db.materials.find((m) => m.id === matId);
      res.status(400).json({
        error: `Duplicate PLC code ${code}: already assigned to ${firstMat?.name || seenCodes.get(code)} and ${secondMat?.name || matId}.`
      });
      return;
    }
    seenCodes.set(code, matId);
  }

  db.plcMaterialCodes = Array.from(nextMap.entries()).map(([materialId, plcCode]) => ({
    id: materialId,
    materialId,
    plcCode
  }));

  recordAudit(db, {
    category: 'PLC',
    entityRef: 'Material PLC Codes',
    action: 'Updated Material PLC Codes',
    details: `${db.plcMaterialCodes.length} of ${db.materials.length} raw materials have PLC codes assigned.`,
    operator: req.authUser!.name
  });

  saveDatabase(db);
  res.json({ materialCodes: db.plcMaterialCodes });
});

// Retry a Rejected, Failed, or Cancelled job (creates a NEW job number)
app.post('/api/plc/jobs/:jobNumber/retry', requirePerm('action:scaleConfig'), (req, res) => {
  const jobNumber = Number(req.params.jobNumber);
  const db = loadDatabase();
  ensurePlcCollections(db);
  const oldJob = db.plcJobs!.find((j) => j.jobNumber === jobNumber);
  if (!oldJob) {
    res.status(404).json({ error: `PLC job #${jobNumber} not found.` });
    return;
  }
  if (!RETRYABLE_PLC_JOB_STATUSES.includes(oldJob.status)) {
    res.status(400).json({
      error: `Retry is only allowed for Rejected, Failed, or Cancelled jobs (current status: ${oldJob.status}).`
    });
    return;
  }

  const batch = db.batches.find((b) => b.id === oldJob.batchId);
  if (!batch) {
    res.status(404).json({ error: 'Linked batch not found.' });
    return;
  }
  const batchCheck = validatePlcBatchCanSend(db, batch);
  if (!batchCheck.ok) {
    res.status(400).json({ error: batchCheck.error });
    return;
  }

  const lines = buildBatchPlcLines(db, batch);
  const line = lines.find((l) => l.entryId === oldJob.entryId);
  if (!line) {
    res.status(404).json({ error: 'Linked lot line not found on batch.' });
    return;
  }
  if (line.verified) {
    res.status(400).json({ error: 'This line is already weighed.' });
    return;
  }
  if (line.activeJob) {
    res.status(409).json({
      error: `Cannot retry: line already has active job #${line.activeJob.jobNumber} (${line.activeJob.status}).`
    });
    return;
  }
  if (!line.eligible || line.materialCode === null) {
    res.status(400).json({
      error: `Line cannot be sent: ${line.reasons.join(' ')}`
    });
    return;
  }

  const link = ensureBatchPlcLink(db, batch.id);
  const nextJobNo = allocateNextPlcJobNumber(db);
  const nowIso = new Date().toISOString();
  const cfg = ensurePlcConfig(db);

  const newJob: PlcJob = {
    id: `plcjob-${nextJobNo}`,
    jobNumber: nextJobNo,
    batchNumber: link.plcBatchNumber,
    lineNumber: line.lineNumber,
    materialCode: line.materialCode,
    targetGrams: line.targetGrams,
    toleranceGrams: line.toleranceGrams,
    batchId: batch.id,
    batchCode: batch.batchNumber,
    materialId: line.materialId,
    materialName: line.materialName,
    sku: line.sku,
    lotId: line.lotId,
    lotCode: line.lotCode,
    entryId: line.entryId,
    stationName: cfg.stationName || batch.productionLine,
    status: 'Queued',
    simulated: false,
    retryOfJobNumber: oldJob.jobNumber,
    createdBy: req.authUser!.name,
    createdAtIso: nowIso
  };
  db.plcJobs!.unshift(newJob);

  recordAudit(db, {
    category: 'PLC',
    entityRef: batch.batchNumber,
    action: `Retried PLC Job #${oldJob.jobNumber} -> #${newJob.jobNumber}`,
    details: `${line.materialName} (${line.lotCode}), target ${line.targetGrams} g ±${line.toleranceGrams} g.`,
    operator: req.authUser!.name
  });

  saveDatabase(db);
  res.status(201).json({ job: newJob });
});

// Cancel a Queued job only; refuse Sent/Accepted with exact prompt message
app.post('/api/plc/jobs/:jobNumber/cancel', requirePerm('action:scaleConfig'), (req, res) => {
  const jobNumber = Number(req.params.jobNumber);
  const db = loadDatabase();
  ensurePlcCollections(db);
  const job = db.plcJobs!.find((j) => j.jobNumber === jobNumber);
  if (!job) {
    res.status(404).json({ error: `PLC job #${jobNumber} not found.` });
    return;
  }
  if (job.status === 'Sent' || job.status === 'Accepted') {
    res.status(409).json({ error: 'Stop it at the PLC first' });
    return;
  }
  if (job.status !== 'Queued') {
    res.status(400).json({
      error: `Only Queued jobs can be cancelled (current status: ${job.status}).`
    });
    return;
  }

  job.status = 'Cancelled';
  job.errorReason = `Cancelled by ${req.authUser!.name}.`;
  job.completedAt = new Date().toISOString();

  recordAudit(db, {
    category: 'PLC',
    entityRef: job.batchCode,
    action: `PLC Job #${job.jobNumber} Cancelled`,
    details: `${job.materialName} (${job.lotCode}) cancelled from queue.`,
    operator: req.authUser!.name
  });

  saveDatabase(db);
  res.json({ job });
});

// Batch-specific PLC state for weighing terminal & 5-second polling
app.get('/api/batches/:id/plc', requireAuth, (req, res) => {
  const { id } = req.params;
  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  const cfg = ensurePlcConfig(db);
  const lines = buildBatchPlcLines(db, batch);
  const batchCheck = validatePlcBatchCanSend(db, batch);
  const link = getBatchPlcLink(db, batch.id);
  const hasActiveJobs = lines.some((l) => Boolean(l.activeJob));
  const hasSimulatedWeight = batchHasSimulatedPlcWeight(db, batch);

  res.json({
    enabled: cfg.enabled,
    online: isPlcBridgeOnline(cfg),
    stationName: cfg.stationName,
    simulatedMode: cfg.simulatePlc,
    canSend: batchCheck.ok,
    cannotSendReason: batchCheck.ok ? null : batchCheck.error,
    batchLink: link,
    hasActiveJobs,
    hasSimulatedWeight,
    lines,
    jobs: (db.plcJobs ?? [])
      .filter((j) => j.batchId === batch.id)
      .sort((a, b) => b.jobNumber - a.jobNumber)
  });
});

// Send unweighed eligible lines of a batch to the PLC queue
app.post('/api/batches/:id/plc/send', requirePerm('action:weigh'), (req, res) => {
  const { id } = req.params;
  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  const batchCheck = validatePlcBatchCanSend(db, batch);
  if (!batchCheck.ok) {
    res.status(400).json({ error: batchCheck.error });
    return;
  }

  const cfg = ensurePlcConfig(db);
  const lines = buildBatchPlcLines(db, batch);
  const link = ensureBatchPlcLink(db, batch.id);
  const nowIso = new Date().toISOString();
  const createdJobs: PlcJob[] = [];
  const skippedLines: Array<{ entryId: string; materialName: string; lotCode: string; reasons: string[] }> = [];

  for (const line of lines) {
    if (line.verified) continue;
    if (line.activeJob) {
      skippedLines.push({
        entryId: line.entryId,
        materialName: line.materialName,
        lotCode: line.lotCode,
        reasons: [`Already queued/active as PLC job #${line.activeJob.jobNumber} (${line.activeJob.status}).`]
      });
      continue;
    }
    if (!line.eligible || line.materialCode === null) {
      skippedLines.push({
        entryId: line.entryId,
        materialName: line.materialName,
        lotCode: line.lotCode,
        reasons: line.reasons
      });
      continue;
    }

    // Persist generated entryId onto the batch lot line so links remain exact
    const alloc = batch.allocations.find((a) => a.materialId === line.materialId);
    const entryObj = alloc?.lotsUsed.find((l) => l.lotId === line.lotId && (l.entryId === line.entryId || !l.entryId));
    if (entryObj) ensureLotEntryId(entryObj, line.lineNumber);

    const jobNo = allocateNextPlcJobNumber(db);
    const job: PlcJob = {
      id: `plcjob-${jobNo}`,
      jobNumber: jobNo,
      batchNumber: link.plcBatchNumber,
      lineNumber: line.lineNumber,
      materialCode: line.materialCode,
      targetGrams: line.targetGrams,
      toleranceGrams: line.toleranceGrams,
      batchId: batch.id,
      batchCode: batch.batchNumber,
      materialId: line.materialId,
      materialName: line.materialName,
      sku: line.sku,
      lotId: line.lotId,
      lotCode: line.lotCode,
      entryId: line.entryId,
      stationName: cfg.stationName || batch.productionLine,
      status: 'Queued',
      simulated: false,
      createdBy: req.authUser!.name,
      createdAtIso: nowIso
    };
    db.plcJobs!.unshift(job);
    createdJobs.push(job);
  }

  if (createdJobs.length > 0) {
    recordAudit(db, {
      category: 'PLC',
      entityRef: batch.batchNumber,
      action: `Queued ${createdJobs.length} PLC Job${createdJobs.length === 1 ? '' : 's'}`,
      details: `Jobs #${createdJobs.map((j) => j.jobNumber).join(', #')} sent to station "${cfg.stationName || batch.productionLine}".`,
      operator: req.authUser!.name
    });
    saveDatabase(db);
  }

  res.status(createdJobs.length > 0 ? 201 : 400).json({
    error:
      createdJobs.length === 0
        ? skippedLines.length > 0
          ? 'No eligible unweighed lines could be sent to the PLC. Check the reasons next to each line.'
          : 'All lines in this batch are already weighed.'
        : undefined,
    createdJobs,
    skippedLines
  });
});

// Resume PLC sending after out-of-tolerance deviation (action:overdoseRecalc + PIN + reason, NEVER save PIN)
app.post('/api/batches/:id/plc/resume-deviation', requirePerm('action:overdoseRecalc'), (req, res) => {
  const { id } = req.params;
  const body = req.body as {
    pin?: string;
    reason?: string;
  };
  const db = loadDatabase();
  const batch = db.batches.find((b) => b.id === id);
  if (!batch) {
    res.status(404).json({ error: 'Batch run not found.' });
    return;
  }
  const link = getBatchPlcLink(db, batch.id);
  if (!link || !link.plcPaused) {
    res.status(400).json({ error: 'PLC sending is not paused for this batch.' });
    return;
  }

  const reason = String(body.reason ?? '').trim().slice(0, 350);
  if (reason.length < 5) {
    res.status(400).json({ error: 'Please enter an approval reason (at least 5 characters).' });
    return;
  }
  const pin = String(body.pin ?? '').trim();
  if (!pin) {
    res.status(400).json({ error: 'PIN is required to approve resuming PLC sending.' });
    return;
  }
  const approver = db.users.find((u) => u.id === req.authUser!.id);
  if (!approver) {
    res.status(403).json({ error: 'Approving user not found.' });
    return;
  }
  const pinCheck = verifyUserPinWithRateLimit(
    db,
    req,
    approver,
    pin,
    batch.batchNumber,
    'PLC Deviation Resume Approval'
  );
  if (!pinCheck.ok) {
    res.status(pinCheck.status).json({ error: pinCheck.error });
    return;
  }

  const previousPauseReason = link.pauseReason || 'Out of tolerance deviation';
  link.plcPaused = false;
  delete link.pauseReason;
  delete link.pauseBy;
  delete link.pauseAt;
  delete link.pausedJobNumber;

  recordAudit(db, {
    category: 'PLC',
    entityRef: batch.batchNumber,
    action: 'PLC Deviation Pause Approved & Resumed',
    details: `Approved by ${approver.name} (${approver.role}). Previous pause: "${previousPauseReason}". Reason: "${reason}".`,
    operator: approver.name
  });

  saveDatabase(db);
  res.json({ batchLink: link });
});

// Admin-only PLC Simulator: processes next job using the exact same server logic
app.post('/api/plc/simulate/run', requirePerm('action:scaleConfig'), (req, res) => {
  if (req.authUser!.role !== 'Administrator') {
    res.status(403).json({ error: 'Only Administrators can run the PLC simulator.' });
    return;
  }
  const body = req.body as {
    scenario?: PlcSimulationScenario;
  };
  const scenario: PlcSimulationScenario =
    body.scenario === 'out_of_tolerance' ||
    body.scenario === 'rejected' ||
    body.scenario === 'duplicate'
      ? body.scenario
      : 'normal';

  const db = loadDatabase();
  const cfg = ensurePlcConfig(db);
  if (!cfg.simulatePlc) {
    res.status(400).json({ error: 'Turn on "Simulate PLC" first before running a simulated step.' });
    return;
  }

  if (scenario === 'duplicate') {
    const lastMatched = (db.plcRecords ?? []).find((r) => r.matchStatus === 'Matched');
    if (!lastMatched) {
      res.status(400).json({
        error: 'No previous matched PLC record exists to duplicate. Run a normal simulated weight first.'
      });
      return;
    }
    const dupResult = processIncomingPlcRecord({
      db,
      rawBody: { ...lastMatched.rawPayload },
      simulated: true,
      appendJobEventFn: appendJobEvent
    });
    saveDatabase(db);
    res.json({
      scenario,
      result: dupResult
    });
    return;
  }

  const next = getNextEligiblePlcJob(db, { allowWhenSimulated: true });
  if (!next.job) {
    res.status(404).json({
      error: next.skippedReasons[0] || 'No eligible Queued or Sent PLC jobs waiting.'
    });
    return;
  }
  const job = next.job;
  const nowIso = new Date().toISOString();
  job.simulated = true;
  if (job.status === 'Queued') {
    job.status = 'Sent';
    job.sentAt = nowIso;
  }

  if (scenario === 'rejected') {
    job.status = 'Rejected';
    job.errorReason = 'SIMULATED PLC rejection (operator test).';
    job.completedAt = nowIso;
    recordAudit(db, {
      category: 'PLC',
      entityRef: job.batchCode,
      action: `PLC Job #${job.jobNumber} Rejected [SIMULATED]`,
      details: `${job.materialName} (${job.lotCode}): ${job.errorReason}`,
      operator: `${req.authUser!.name} (PLC Simulator)`
    });
    saveDatabase(db);
    res.json({
      scenario,
      job,
      message: `Simulated rejection recorded for Job #${job.jobNumber}.`
    });
    return;
  }

  // Accept then weigh
  if (job.status === 'Sent') {
    job.status = 'Accepted';
    job.acceptedAt = nowIso;
  }

  const actualGrams =
    scenario === 'out_of_tolerance'
      ? job.targetGrams + Math.max(job.toleranceGrams + 50, Math.round(job.targetGrams * 0.1))
      : job.targetGrams;

  const recNumber = (db.plcRecords?.length ?? 0) + 1;
  const recordResult = processIncomingPlcRecord({
    db,
    rawBody: {
      recordNumber: recNumber,
      plcSessionId: 'SIM-KEYENCE-01',
      jobNumber: job.jobNumber,
      batchNumber: job.batchNumber,
      lineNumber: job.lineNumber,
      materialCode: job.materialCode,
      actualGrams,
      alarmCode: scenario === 'out_of_tolerance' ? 102 : 0,
      timestamp: nowIso
    },
    simulated: true,
    appendJobEventFn: appendJobEvent
  });

  saveDatabase(db);
  res.json({
    scenario,
    job,
    record: recordResult.record,
    pausedBatch: Boolean(recordResult.pausedBatch),
    message: recordResult.message
  });
});

// -------------------------------------------------------------------------
// EXTERNAL BRIDGE API (/api/bridge/*)
// Requires BOTH x-firebase-token (verified by middleware above) AND
// X-Bridge-Key header verified against stored scrypt hash. No user PIN.
// -------------------------------------------------------------------------
function requireBridgeKey(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  const firebaseUid = getActiveFirebaseContext()?.uid || 'default';
  const rateCheck = checkAuthRateLimit('bridge', firebaseUid, clientIp);
  if (!rateCheck.allowed) {
    res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
    res.status(429).json({ error: rateCheck.error });
    return;
  }

  const providedKey = String(req.headers['x-bridge-key'] ?? '').trim();
  const db = loadDatabase();
  const cfg = ensurePlcConfig(db);

  if (!providedKey || !cfg.pairingKeyHash || !verifyBridgeKey(providedKey, cfg.pairingKeyHash)) {
    const failure = recordAuthFailure('bridge', firebaseUid, clientIp);
    if (failure.locked) {
      res.setHeader('Retry-After', String(failure.retryAfterSec));
      res.status(429).json({
        error: 'Too many invalid bridge pairing keys. Access temporarily locked.'
      });
      return;
    }
    res.status(401).json({ error: 'Invalid or missing X-Bridge-Key header.' });
    return;
  }

  clearAuthFailures('bridge', firebaseUid, clientIp);
  next();
}

// 1) POST /api/bridge/heartbeat
app.post('/api/bridge/heartbeat', requireBridgeKey, (req, res) => {
  const body = req.body as {
    version?: string;
    bridgeVersion?: string;
    plcConnected?: boolean;
  };
  const db = loadDatabase();
  const cfg = ensurePlcConfig(db);
  const nowIso = new Date().toISOString();

  cfg.bridgeVersion = String(body.version ?? body.bridgeVersion ?? cfg.bridgeVersion ?? 'unknown')
    .trim()
    .slice(0, 64);
  cfg.plcConnected = Boolean(body.plcConnected);
  cfg.lastHeartbeatAt = nowIso;

  saveDatabase(db);
  res.json({
    ok: true,
    serverTime: nowIso,
    enabled: cfg.enabled,
    stationName: cfg.stationName,
    simulatePlc: cfg.simulatePlc
  });
});

// 2) GET /api/bridge/jobs/next
app.get('/api/bridge/jobs/next', requireBridgeKey, (_req, res) => {
  const db = loadDatabase();
  const result = getNextEligiblePlcJob(db);
  if (result.skippedReasons.length > 0) {
    saveDatabase(db);
  }
  if (!result.job) {
    res.json({ job: null, reason: result.skippedReasons[0] ?? null });
    return;
  }
  const j = result.job;
  res.json({
    job: {
      jobNumber: j.jobNumber,
      batchNumber: j.batchNumber,
      lineNumber: j.lineNumber,
      materialCode: j.materialCode,
      targetGrams: j.targetGrams,
      toleranceGrams: j.toleranceGrams,
      status: j.status,
      batchCode: j.batchCode,
      materialName: j.materialName,
      lotCode: j.lotCode
    }
  });
});

// 3) POST /api/bridge/jobs/:jobNumber/status
app.post('/api/bridge/jobs/:jobNumber/status', requireBridgeKey, (req, res) => {
  const jobNumber = Number(req.params.jobNumber);
  const body = req.body as {
    status?: string;
    reason?: string;
    errorReason?: string;
  };
  const nextStatus = String(body.status ?? '').trim() as PlcJobStatus;
  if (
    nextStatus !== 'Sent' &&
    nextStatus !== 'Accepted' &&
    nextStatus !== 'Rejected' &&
    nextStatus !== 'Failed'
  ) {
    res.status(400).json({
      error: 'Bridge status must be one of: Sent, Accepted, Rejected, Failed.'
    });
    return;
  }

  const db = loadDatabase();
  ensurePlcCollections(db);
  const cfg = ensurePlcConfig(db);
  if (cfg.simulatePlc) {
    res.status(409).json({
      error: 'PLC simulation mode is enabled; real bridge status updates are disabled.'
    });
    return;
  }

  const job = db.plcJobs!.find((j) => j.jobNumber === jobNumber);
  if (!job) {
    res.status(404).json({ error: `PLC job #${jobNumber} not found.` });
    return;
  }
  if (!canTransitionPlcJobStatus(job.status, nextStatus)) {
    res.status(409).json({
      error: `Cannot move PLC job #${jobNumber} backwards or out of terminal state (${job.status} -> ${nextStatus}).`
    });
    return;
  }

  const nowIso = new Date().toISOString();
  const reason = String(body.reason ?? body.errorReason ?? '').trim().slice(0, 400);
  const changed = job.status !== nextStatus;
  job.status = nextStatus;

  if (nextStatus === 'Sent' && !job.sentAt) {
    job.sentAt = nowIso;
  }
  if (nextStatus === 'Accepted' && !job.acceptedAt) {
    job.acceptedAt = nowIso;
  }
  if (nextStatus === 'Rejected' || nextStatus === 'Failed') {
    job.errorReason = reason || `Reported ${nextStatus} by bridge.`;
    job.completedAt = nowIso;
  }

  if (changed && (nextStatus === 'Rejected' || nextStatus === 'Failed')) {
    recordAudit(db, {
      category: 'PLC',
      entityRef: job.batchCode,
      action: `PLC Job #${job.jobNumber} ${nextStatus}`,
      details: `${job.materialName} (${job.lotCode}): ${job.errorReason}`,
      operator: `PLC ${cfg.stationName || 'Bridge'}`
    });
  }

  saveDatabase(db);
  res.json({
    ok: true,
    jobNumber: job.jobNumber,
    status: job.status,
    errorReason: job.errorReason ?? null
  });
});

// 4) POST /api/bridge/records
app.post('/api/bridge/records', requireBridgeKey, (req, res) => {
  const db = loadDatabase();
  const cfg = ensurePlcConfig(db);
  if (cfg.simulatePlc) {
    res.status(409).json({
      error: 'PLC simulation mode is enabled; real bridge records are not accepted.'
    });
    return;
  }
  const rawBody = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const result = processIncomingPlcRecord({
    db,
    rawBody,
    simulated: false,
    appendJobEventFn: appendJobEvent
  });

  saveDatabase(db);
  res.status(result.status === 'failed' ? 200 : result.status === 'duplicate' ? 200 : 201).json({
    ok: result.status !== 'failed',
    status: result.status,
    duplicate: result.status === 'duplicate',
    pausedBatch: Boolean(result.pausedBatch),
    recordId: result.record.id,
    recordKey: result.record.recordKey,
    failureReason: result.record.failureReason ?? null,
    message: result.message
  });
});

app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled API error:', err);
  if (res.headersSent) return;
  const status = err instanceof FirebaseAuthError ? err.statusCode : 500;
  res.status(status).json({
    error: err instanceof Error ? err.message : 'Unexpected server error.'
  });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build artifacts not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BatchLedger server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
