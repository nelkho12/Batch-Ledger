import crypto from 'crypto';
import type { ManufacturingDatabase, UserGroupRole, WorkstationUser } from '../src/types.ts';

const RUNTIME_SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const revokedTokenIds = new Set<string>();

export interface SessionPayload {
  jti: string;
  userId: string;
  name: string;
  role: UserGroupRole;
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

export function signSessionToken(user: WorkstationUser): string {
  const payload: SessionPayload = {
    jti: crypto.randomUUID(),
    userId: user.id,
    name: user.name,
    role: user.role,
    exp: Date.now() + SESSION_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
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
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as SessionPayload;
    if (!parsed.userId || !parsed.role || !parsed.jti || !parsed.exp) return null;
    if (Date.now() > parsed.exp) return null;
    if (revokedTokenIds.has(parsed.jti)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string): void {
  const payload = verifySessionToken(token);
  if (payload?.jti) {
    revokedTokenIds.add(payload.jti);
  }
}

export function sanitizeUser(user: WorkstationUser): WorkstationUser {
  const { pinHash, ...rest } = user;
  return {
    ...rest,
    hasPin: Boolean(pinHash) || (user.role === 'Administrator' && isEnvAdminConfigured())
  };
}

export function sanitizeDatabase(db: ManufacturingDatabase): ManufacturingDatabase {
  return {
    ...db,
    users: db.users.map(sanitizeUser)
  };
}
