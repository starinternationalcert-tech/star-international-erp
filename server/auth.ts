import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';

export type UserRole = 'admin' | 'manager' | 'accountant' | 'employee' | 'partner';

export interface AuthUser {
  id: number;
  full_name: string;
  email: string;
  role: UserRole;
  department: string;
  job_title: string;
  phone: string;
  partner_id: number | null;
  is_active: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionTokenHash?: string;
    }
  }
}

const SESSION_TTL_HOURS = Math.max(1, Number(process.env.SESSION_TTL_HOURS || '24'));

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, expectedHash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: number): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000).toISOString();

  // Clean up expired sessions periodically
  db.prepare(`DELETE FROM sessions WHERE expires_at <= ?`).run(new Date().toISOString());
  db.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)`).run(
    tokenHash,
    userId,
    expiresAt
  );
  return { token, expiresAt };
}

export function revokeSession(tokenHash: string): void {
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken || rawToken.length < 32) {
    res.status(401).json({ error: 'Invalid session token' });
    return;
  }

  const tokenHash = hashSessionToken(rawToken);
  const row = db.prepare(`
    SELECT u.id, u.full_name, u.email, u.role, u.department, u.job_title, u.phone, u.partner_id, u.is_active, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(tokenHash) as (AuthUser & { expires_at: string }) | undefined;

  if (!row) {
    res.status(401).json({ error: 'Session not found or expired' });
    return;
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    revokeSession(tokenHash);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }
  if (!row.is_active) {
    revokeSession(tokenHash);
    res.status(403).json({ error: 'Account is deactivated' });
    return;
  }

  req.user = {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    role: row.role,
    department: row.department,
    job_title: row.job_title,
    phone: row.phone,
    partner_id: row.partner_id,
    is_active: row.is_active,
  };
  req.sessionTokenHash = tokenHash;
  next();
}

export function requireRoles(...allowed: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowed.includes(req.user.role)) {
      res.status(403).json({ error: 'You do not have permission to perform this action' });
      return;
    }
    next();
  };
}

export function isPartnerUser(user: AuthUser): boolean {
  return user.role === 'partner';
}

export function getPartnerScopeId(user: AuthUser): number | null {
  if (user.role === 'partner') {
    return user.partner_id ?? -1; // -1 ensures zero rows leaked if partner record unlinked
  }
  return null;
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160;
}

export function isStrongPassword(password: string): boolean {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128;
}
