import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export type AuthRole = 'viewer' | 'operator' | 'admin';

export interface AuthIdentity {
  email: string;
  role: AuthRole;
}

function parseEmailList(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  );
}

function normalizeIapEmail(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/^accounts\.google\.com:/i, '')
    .trim()
    .toLowerCase();
}

export function resolveAuthIdentity(req: Request): AuthIdentity {
  const iapEmail = normalizeIapEmail(req.header('x-goog-authenticated-user-email'));
  const devEmail =
    process.env.NODE_ENV !== 'production'
      ? (req.header('x-dev-user') || '').trim().toLowerCase()
      : '';

  const email = iapEmail || devEmail || 'anonymous@local';

  const admins = parseEmailList(process.env.ADMIN_EMAILS);
  const operators = parseEmailList(process.env.OPERATOR_EMAILS);

  let role: AuthRole = 'viewer';
  if (email !== 'anonymous@local') {
    if (admins.has(email)) {
      role = 'admin';
    } else if (operators.has(email)) {
      role = 'operator';
    }
  }

  return { email, role };
}

export function requireOperator(req: Request, res: Response, next: NextFunction): void {
  const identity = resolveAuthIdentity(req);
  if (identity.role !== 'operator' && identity.role !== 'admin') {
    res.status(403).json({
      error: 'Forbidden: operator or admin role required.',
      email: identity.email,
      role: identity.role,
    });
    return;
  }
  next();
}

export function requireSimulationOperator(req: Request, res: Response, next: NextFunction): void {
  if (process.env.NODE_ENV !== 'production') {
    next();
    return;
  }
  requireOperator(req, res, next);
}

export function requireIngestKey(req: Request, res: Response, next: NextFunction): void {
  const expected = process.env.INGEST_KEY;
  if (!expected || expected.trim() === '') {
    next();
    return;
  }

  const provided = req.header('x-ingest-key') ?? '';
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const match =
    providedBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(providedBuf, expectedBuf);

  if (!match) {
    res.status(401).json({
      error: 'Unauthorized: valid x-ingest-key header is required.',
    });
    return;
  }

  next();
}
