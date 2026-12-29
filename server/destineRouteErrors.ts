import type { Response as ExpressResponse } from 'express';
import { sanitizeDestineError } from './destineEdh.ts';
import { DestineRequestError, destineRequestManager } from './destineRequestManager.ts';

/**
 * Single mapping from a DestinE failure to an HTTP response, so every route answers the
 * same way: rate limits keep the upstream Retry-After, timeouts and deadlines are 504,
 * client cancellation is 499 and a full queue is a retryable 503.
 */
export function sendDestineRouteError(res: ExpressResponse, err: unknown): ExpressResponse {
  if (err instanceof DestineRequestError) {
    if (err.kind === 'rate-limit') {
      const retryAfterSec = retryAfterSecondsFor(err);
      if (retryAfterSec !== null) res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: sanitizeDestineError(err),
        code: 'DESTINE_UPSTREAM_RATE_LIMITED',
        ...(retryAfterSec === null ? {} : { retryAfterSec }),
      });
    }
    if (err.kind === 'deadline' || err.kind === 'timeout') {
      return res.status(504).json({ error: sanitizeDestineError(err), code: 'DESTINE_TIMEOUT' });
    }
    if (err.kind === 'aborted') {
      return res
        .status(499)
        .json({ error: 'DestinE request cancelled by the client.', code: 'DESTINE_ABORTED' });
    }
    if (err.kind === 'queue-full') {
      res.setHeader('Retry-After', '5');
      return res.status(503).json({ error: sanitizeDestineError(err), code: 'DESTINE_QUEUE_FULL' });
    }
  }
  const msg = sanitizeDestineError(err);
  return res.status(/not configured/i.test(msg) ? 503 : 502).json({ error: msg });
}

// Anchored on the wording our own DestinE layer uses, so a database message that merely
// mentions a destine-named table still counts as internal.
const DESTINE_FAILURE_HINT = /^(DestinE|DESTINE_)/;

/**
 * For routes that also touch the database, such as `/api/destine/status`. A DestinE failure
 * keeps the shared contract; anything else is an internal error, so a database fault is not
 * reported as a bad gateway.
 */
export function sendDestineOrInternalError(res: ExpressResponse, err: unknown): ExpressResponse {
  if (err instanceof DestineRequestError || DESTINE_FAILURE_HINT.test(sanitizeDestineError(err))) {
    return sendDestineRouteError(res, err);
  }
  return res.status(500).json({
    error: 'Unexpected server error while handling a DestinE request.',
    code: 'DESTINE_INTERNAL_ERROR',
  });
}

/**
 * Prefers the value the upstream sent. Only when it is unknown does the active host
 * cooldown answer "when may the caller try again"; nothing is invented otherwise.
 */
function retryAfterSecondsFor(err: DestineRequestError): number | null {
  if (err.retryAfterSec !== null && err.retryAfterSec > 0) return Math.ceil(err.retryAfterSec);
  if (!err.host) return null;
  const cooldownMs = destineRequestManager.hostCooldownRemainingMs(err.host);
  return cooldownMs > 0 ? Math.max(1, Math.ceil(cooldownMs / 1000)) : null;
}
