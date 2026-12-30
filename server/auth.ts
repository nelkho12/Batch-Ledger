import crypto from 'crypto';
import type { ManufacturingDatabase, UserGroupRole, WorkstationUser } from '../src/types.ts';

const RUNTIME_SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const KEYPAD_GRANT_TTL_MS = 5 * 60 * 1000;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_LOCKOUT_MS = 15 * 60 * 1000;
const MAX_USER_FAILURES = 5;
const MAX_IP_FAILURES = 20;

const revokedTokenIds = new Map<string, number>();

interface FailureTracker {
  failures: number[];
  lockedUntil: number;
}

const userFailures = new Map<string, FailureTracker>();
const ipFailures = new Map<string, FailureTracker>();

function pruneRevokedTokens(): void {
  const now = Date.now();
  for (const [jti, exp] of revokedTokenIds) {
    if (now > exp) revokedTokenIds.delete(jti);
  }
}

function getTracker(map: Map<string, FailureTracker>, key: string): FailureTracker {
  let tracker = map.get(key);
  if (!tracker) {
    tracker = { failures: [], lockedUntil: 0 };
    map.set(key, tracker);
  }
  const cutoff = Date.now() - AUTH_WINDOW_MS;
  tracker.failures = tracker.failures.filter((t) => t > cutoff);
  if (tracker.lockedUntil && Date.now() >= tracker.lockedUntil) {
    tracker.lockedUntil = 0;
  }
  return tracker;
}

function pruneTrackers(map: Map<string, FailureTracker>): void {
  if (map.size < 200) return;
  const now = Date.now();
  const cutoff = now - AUTH_WINDOW_MS;
  for (const [key, tracker] of map) {
    if (tracker.lockedUntil <= now && tracker.failures.every((t) => t <= cutoff)) {
      map.delete(key);
    }
  }
}

export function checkAuthRateLimit(
  scope: 'login' | 'pin' | 'bridge',
  userKey: string,
  ip: string
): { allowed: true } | { allowed: false; retryAfterSec: number; error: string } {
  const now = Date.now();
  const pairKey = `${scope}:${userKey}|${ip}`;
  const uTracker = getTracker(userFailures, pairKey);
  if (uTracker.lockedUntil > now) {
    const retryAfterSec = Math.max(1, Math.ceil((uTracker.lockedUntil - now) / 1000));
    return {
      allowed: false,
      retryAfterSec,
      error: `Too many failed attempts for this account from this workstation. Try again in ${Math.ceil(retryAfterSec / 60)} min.`
    };
  }
  const iTracker = getTracker(ipFailures, `${scope}:${ip}`);
  if (iTracker.lockedUntil > now) {
    const retryAfterSec = Math.max(1, Math.ceil((iTracker.lockedUntil - now) / 1000));
    return {
      allowed: false,
      retryAfterSec,
      error: `Too many failed authentication attempts from this workstation. Try again in ${Math.ceil(retryAfterSec / 60)} min.`
    };
  }
  return { allowed: true };
}

export function recordAuthFailure(
  scope: 'login' | 'pin' | 'bridge',
  userKey: string,
  ip: string
): { locked: boolean; attempts: number; retryAfterSec: number } {
  const now = Date.now();
  const pairKey = `${scope}:${userKey}|${ip}`;
  const uTracker = getTracker(userFailures, pairKey);
  uTracker.failures.push(now);
  let locked = false;
  let retryAfterSec = 0;

  if (uTracker.failures.length >= MAX_USER_FAILURES) {
    uTracker.lockedUntil = now + AUTH_LOCKOUT_MS;
    uTracker.failures = [];
    locked = true;
    retryAfterSec = Math.ceil(AUTH_LOCKOUT_MS / 1000);
  }

  const iTracker = getTracker(ipFailures, `${scope}:${ip}`);
  iTracker.failures.push(now);
  if (iTracker.failures.length >= MAX_IP_FAILURES) {
    iTracker.lockedUntil = now + AUTH_LOCKOUT_MS;
    iTracker.failures = [];
    locked = true;
    retryAfterSec = Math.max(retryAfterSec, Math.ceil(AUTH_LOCKOUT_MS / 1000));
  }

  pruneTrackers(userFailures);
  pruneTrackers(ipFailures);

  return { locked, attempts: uTracker.failures.length, retryAfterSec };
}

export function clearAuthFailures(scope: 'login' | 'pin' | 'bridge', userKey: string, ip?: string): void {
  if (ip !== undefined) {
    userFailures.delete(`${scope}:${userKey}|${ip}`);
    return;
  }
  const prefix = `${scope}:${userKey}|`;
  for (const key of userFailures.keys()) {
    if (key.startsWith(prefix)) {
      userFailures.delete(key);
    }
  }
}

export function clearUserLockouts(userKey?: string, badgeOrEmail?: string): number {
  let cleared = 0;
  const targets = [userKey, badgeOrEmail?.trim().toLowerCase()].filter(
    (t): t is string => Boolean(t)
  );
  if (targets.length === 0) {
    cleared = userFailures.size + ipFailures.size;
    userFailures.clear();
    ipFailures.clear();
    return cleared;
  }
  for (const key of Array.from(userFailures.keys())) {
    const [, rest = ''] = key.split(':');
    const [storedUserKey = '', storedIp = ''] = rest.split('|');
    if (targets.includes(storedUserKey) || targets.includes(storedUserKey.toLowerCase())) {
      userFailures.delete(key);
      cleared += 1;
      if (storedIp) {
        ipFailures.delete(`login:${storedIp}`);
        ipFailures.delete(`pin:${storedIp}`);
      }
    }
  }
  return cleared;
}

export interface SessionPayload {
  jti: string;
  userId: string;
  name: string;
  role: UserGroupRole;
  firebaseUid?: string;
  tokenVersion: number;
  exp: number;
}

export interface KeypadGrantPayload {
  jti: string;
  purpose: 'keypad-unlock';
  operatorId: string;
  authorizedBy: string;
  authorizedById: string;
  batchId: string;
  materialId?: string;
  lotId?: string;
  firebaseUid?: string;
  exp: number;
}

export function isEnvAdminConfigured(): boolean {
  return Boolean(process.env.TERMINAL_ADMIN_PASSCODE?.trim());
}

export function isSetupRequired(db: ManufacturingDatabase): boolean {
  if (isEnvAdminConfigured()) return false;
  if (db.authSetupComplete) return false;
  return !db.users.some((u) => Boolean(u.pinHash));
}

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPin(pin: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(pin, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function verifyEnvAdminPasscode(pin: string): boolean {
  const configured = process.env.TERMINAL_ADMIN_PASSCODE?.trim();
  if (!configured) return false;
  const a = crypto.createHash('sha256').update(pin).digest();
  const b = crypto.createHash('sha256').update(configured).digest();
  return crypto.timingSafeEqual(a, b);
}

function signPayload(payload: object): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySignedPayload<T>(token: string): T | null {
  if (!token) return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as T;
  } catch {
    return null;
  }
}

export function signSessionToken(user: WorkstationUser, firebaseUid?: string): string {
  const payload: SessionPayload = {
    jti: crypto.randomUUID(),
    userId: user.id,
    name: user.name,
    role: user.role,
    firebaseUid,
    tokenVersion: user.tokenVersion ?? 0,
    exp: Date.now() + SESSION_TTL_MS
  };
  return signPayload(payload);
}

export function verifySessionToken(
  token: string,
  expectedFirebaseUid?: string
): SessionPayload | null {
  const parsed = verifySignedPayload<SessionPayload>(token);
  if (!parsed) return null;
  if (!parsed.userId || !parsed.role || !parsed.jti || !parsed.exp) return null;
  if (Date.now() > parsed.exp) return null;
  pruneRevokedTokens();
  if (revokedTokenIds.has(parsed.jti)) return null;
  if (expectedFirebaseUid) {
    if (!parsed.firebaseUid || parsed.firebaseUid !== expectedFirebaseUid) {
      return null;
    }
  }
  return parsed;
}

export function revokeSessionToken(token: string): void {
  const payload = verifySignedPayload<SessionPayload>(token);
  if (payload?.jti && payload.exp) {
    pruneRevokedTokens();
    revokedTokenIds.set(payload.jti, payload.exp);
  }
}

export function issueKeypadGrantToken(params: {
  operatorId: string;
  authorizer: WorkstationUser;
  batchId: string;
  materialId?: string;
  lotId?: string;
  firebaseUid?: string;
}): { token: string; expiresAt: string } {
  const exp = Date.now() + KEYPAD_GRANT_TTL_MS;
  const payload: KeypadGrantPayload = {
    jti: crypto.randomUUID(),
    purpose: 'keypad-unlock',
    operatorId: params.operatorId,
    authorizedBy: params.authorizer.name,
    authorizedById: params.authorizer.id,
    batchId: params.batchId,
    materialId: params.materialId || undefined,
    lotId: params.lotId || undefined,
    firebaseUid: params.firebaseUid,
    exp
  };
  return {
    token: signPayload(payload),
    expiresAt: new Date(exp).toISOString()
  };
}

export function verifyKeypadGrantToken(
  token: string | undefined,
  expected: {
    operatorId: string;
    batchId: string;
    materialId?: string;
    lotId?: string;
    firebaseUid?: string;
  }
): KeypadGrantPayload | null {
  if (!token) return null;
  const parsed = verifySignedPayload<KeypadGrantPayload>(token);
  if (!parsed || parsed.purpose !== 'keypad-unlock') return null;
  if (!parsed.jti || !parsed.exp || Date.now() > parsed.exp) return null;
  if (parsed.operatorId !== expected.operatorId) return null;
  if (parsed.batchId !== expected.batchId) return null;
  if (expected.firebaseUid && parsed.firebaseUid && parsed.firebaseUid !== expected.firebaseUid) {
    return null;
  }
  if (parsed.materialId && expected.materialId && parsed.materialId !== expected.materialId) {
    return null;
  }
  if (parsed.lotId && expected.lotId && parsed.lotId !== expected.lotId) {
    return null;
  }
  return parsed;
}

export function sanitizeUser(user: WorkstationUser): WorkstationUser {
  const { pinHash, ...rest } = user;
  return {
    ...rest,
    hasPin: Boolean(pinHash) || (user.role === 'Administrator' && isEnvAdminConfigured())
  };
}

export function generateBridgeKey(): { key: string; hash: string; prefix: string } {
  const key = `blk_${crypto.randomBytes(32).toString('base64url')}`;
  const hash = hashBridgeKey(key);
  return {
    key,
    hash,
    prefix: key.slice(0, 10)
  };
}

export function hashBridgeKey(key: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(key, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyBridgeKey(key: string | undefined, storedHash: string | undefined): boolean {
  if (!key || !storedHash) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const expected = Buffer.from(hexHash, 'hex');
    const actual = crypto.scryptSync(key, salt, expected.length);
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function sanitizeDatabase(db: ManufacturingDatabase): ManufacturingDatabase {
  return {
    ...db,
    users: db.users.map(sanitizeUser),
    plcConfigs: Array.isArray(db.plcConfigs)
      ? db.plcConfigs.map(({ pairingKeyHash: _omit, ...rest }) => {
          void _omit;
          return rest;
        })
      : undefined
  };
}
