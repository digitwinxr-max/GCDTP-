import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { resolveAuthIdentity } from './auth.ts';
import { destineDeadline } from './destineRequestManager.ts';

export type DestineAccessCategory = 'discovery' | 'extraction';

export type DestineBucket =
  | 'status'
  | 'capabilities'
  | 'catalog'
  | 'climate'
  | 'grid'
  | 'terrain'
  | 'cmip6-extract'
  | 'cmip6-ensemble'
  | 'sector';

export interface DestineBucketPolicy {
  category: DestineAccessCategory;
  max: number;
  windowMs: number;
}

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const TEN_MINUTES_MS = 10 * 60 * 1000;

/**
 * Discovery buckets are cheap and cached, so they stay reachable for every identity.
 * Extraction buckets fan out to tens or hundreds of Earth Data Hub requests.
 */
const BUCKET_POLICIES: Record<DestineBucket, DestineBucketPolicy> = {
  status: { category: 'discovery', max: 30, windowMs: FIVE_MINUTES_MS },
  capabilities: { category: 'discovery', max: 20, windowMs: FIVE_MINUTES_MS },
  catalog: { category: 'discovery', max: 60, windowMs: FIVE_MINUTES_MS },
  climate: { category: 'extraction', max: 30, windowMs: TEN_MINUTES_MS },
  grid: { category: 'extraction', max: 6, windowMs: TEN_MINUTES_MS },
  terrain: { category: 'extraction', max: 30, windowMs: TEN_MINUTES_MS },
  'cmip6-extract': { category: 'extraction', max: 20, windowMs: TEN_MINUTES_MS },
  'cmip6-ensemble': { category: 'extraction', max: 10, windowMs: TEN_MINUTES_MS },
  sector: { category: 'extraction', max: 6, windowMs: TEN_MINUTES_MS },
};

const DISCOVERY_DEADLINE_MS = 30_000;
const EXTRACTION_DEADLINE_MS = 90_000;

/**
 * Overall operation deadline for a bucket, consumed by the request manager. It bounds
 * the whole route (queueing, retries and per-attempt timeouts), not a single call.
 */
function readOperationDeadlineMs(category: DestineAccessCategory): number {
  const envName =
    category === 'discovery' ? 'DESTINE_DISCOVERY_DEADLINE_MS' : 'DESTINE_EXTRACTION_DEADLINE_MS';
  const raw = Number(process.env[envName]);
  const fallback = category === 'discovery' ? DISCOVERY_DEADLINE_MS : EXTRACTION_DEADLINE_MS;
  return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : fallback;
}

const MAX_TRACKED_IDENTITIES = 5000;
const hitsByIdentity = new Map<string, number[]>();

export function resetDestineAccessState(): void {
  hitsByIdentity.clear();
}

/** Read-only view of what the DestinE policy currently enforces, for diagnostics. */
export function getDestineAccessSnapshot(): {
  policyEnabled: boolean;
  trackedIdentities: number;
  buckets: Record<string, { category: string; max: number; windowSec: number }>;
} {
  const buckets: Record<string, { category: string; max: number; windowSec: number }> = {};
  for (const bucket of Object.keys(BUCKET_POLICIES) as DestineBucket[]) {
    const policy = getDestineBucketPolicy(bucket);
    buckets[bucket] = {
      category: policy.category,
      max: policy.max,
      windowSec: Math.round(policy.windowMs / 1000),
    };
  }
  return {
    policyEnabled: !isPolicyDisabled(),
    trackedIdentities: hitsByIdentity.size,
    buckets,
  };
}

export function getDestineBucketPolicy(bucket: DestineBucket): DestineBucketPolicy {
  const base = BUCKET_POLICIES[bucket];
  return { ...base, max: scaledMax(base.max) };
}

function scaledMax(baseMax: number): number {
  const raw = Number(process.env.DESTINE_RATE_LIMIT_MULTIPLIER ?? '1');
  const multiplier = Number.isFinite(raw) && raw > 0 ? raw : 1;
  return Math.max(1, Math.round(baseMax * multiplier));
}

function isPolicyDisabled(): boolean {
  return (process.env.DESTINE_ACCESS_POLICY ?? '').trim().toLowerCase() === 'off';
}

/**
 * Mirrors the existing `x-dev-user` convention: outside production the process is already
 * trusted, so local workflows keep working without an IAP identity.
 */
function isDevTrusted(): boolean {
  if (process.env.NODE_ENV === 'production') return false;
  return (process.env.DESTINE_DEV_TRUSTED ?? '1').trim() !== '0';
}

export function isForcedRefresh(req: Request): boolean {
  const raw = req.query?.refresh;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === '1' || value === 'true';
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

export function consumeDestineRateLimit(
  identityKey: string,
  limit: number,
  windowMs: number,
  nowMs: number = Date.now()
): RateLimitDecision {
  const cutoff = nowMs - windowMs;
  const hits = (hitsByIdentity.get(identityKey) ?? []).filter((ts) => ts > cutoff);

  if (hits.length >= limit) {
    hitsByIdentity.set(identityKey, hits);
    const retryAfterMs = Math.max(0, hits[0] + windowMs - nowMs);
    return {
      allowed: false,
      limit,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
    };
  }

  if (!hitsByIdentity.has(identityKey) && hitsByIdentity.size >= MAX_TRACKED_IDENTITIES) {
    const oldestKey = hitsByIdentity.keys().next().value;
    if (oldestKey !== undefined) hitsByIdentity.delete(oldestKey);
  }
  hits.push(nowMs);
  hitsByIdentity.set(identityKey, hits);
  return { allowed: true, limit, remaining: Math.max(0, limit - hits.length), retryAfterSec: 0 };
}

function authorize(bucket: DestineBucket): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (isPolicyDisabled()) {
      next();
      return;
    }

    const identity = resolveAuthIdentity(req);
    const devTrusted = isDevTrusted();
    const { category } = BUCKET_POLICIES[bucket];

    if (category === 'extraction' && !devTrusted && identity.email === 'anonymous@local') {
      res.status(401).json({
        error: 'Unauthorized: DestinE extraction requires an authenticated identity.',
        code: 'DESTINE_AUTH_REQUIRED',
        bucket,
      });
      return;
    }

    const canForceRefresh = identity.role === 'operator' || identity.role === 'admin';
    if (isForcedRefresh(req) && !devTrusted && !canForceRefresh) {
      res.status(403).json({
        error: 'Forbidden: forced refresh requires the operator or admin role.',
        code: 'DESTINE_REFRESH_FORBIDDEN',
        bucket,
        email: identity.email,
        role: identity.role,
      });
      return;
    }

    next();
  };
}

function enforceRateLimit(bucket: DestineBucket): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (isPolicyDisabled()) {
      next();
      return;
    }

    const identity = resolveAuthIdentity(req);
    const policy = getDestineBucketPolicy(bucket);
    const decision = consumeDestineRateLimit(
      `${bucket}:${identity.email}`,
      policy.max,
      policy.windowMs
    );

    res.setHeader('X-RateLimit-Limit', String(decision.limit));
    res.setHeader('X-RateLimit-Remaining', String(decision.remaining));

    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSec));
      res.status(429).json({
        error: `Rate limit exceeded: max ${decision.limit} DestinE '${bucket}' requests per ${Math.round(
          policy.windowMs / 60000
        )} minutes.`,
        code: 'DESTINE_RATE_LIMITED',
        bucket,
        limit: decision.limit,
        windowSec: Math.round(policy.windowMs / 1000),
        retryAfterSec: decision.retryAfterSec,
      });
      return;
    }

    next();
  };
}

/**
 * Bulk extractions run at background priority so they cannot starve the fast interactive
 * endpoints (status, catalog, climate, grid) when the shared upstream quota is busy.
 */
const BACKGROUND_BUCKETS: readonly DestineBucket[] = ['cmip6-extract', 'cmip6-ensemble', 'sector'];

export function destineAccess(bucket: DestineBucket): RequestHandler[] {
  const { category } = BUCKET_POLICIES[bucket];
  return [
    authorize(bucket),
    enforceRateLimit(bucket),
    destineDeadline(readOperationDeadlineMs(category), {
      priority: BACKGROUND_BUCKETS.includes(bucket) ? 'background' : 'interactive',
    }),
  ];
}
