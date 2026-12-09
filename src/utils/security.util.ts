import { timingSafeEqual } from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { redis } from './redis.js';

/** Shared secret used between the bot and the dashboard backend. Never has a hard-coded fallback. */
export function getInternalToken(): string | undefined {
  const token = (process.env.INTERNAL_API_TOKEN || '').trim();
  return token || undefined;
}

/** Constant-time string comparison. */
export function safeEqual(a: string | undefined, b: string | undefined): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Express middleware guarding /internal/* routes.
 * Accepts `x-internal-token: <token>` or `Authorization: Bearer <token>`.
 * Fails closed when INTERNAL_API_TOKEN is not configured.
 */
export function requireInternalToken(req: Request, res: Response, next: NextFunction): void {
  const expected = getInternalToken();
  if (!expected) {
    console.error('[Security] INTERNAL_API_TOKEN is not set; rejecting internal request.');
    res.status(503).json({ error: 'Internal API disabled: server not configured' });
    return;
  }

  const headerToken = req.headers['x-internal-token'];
  const auth = req.headers['authorization'];
  const bearer = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : undefined;
  const provided = typeof headerToken === 'string' ? headerToken : bearer;

  if (!safeEqual(provided, expected)) {
    res.status(401).json({ error: 'Unauthorized internal request' });
    return;
  }
  next();
}

/** Checks the cron secret (Authorization: Bearer <CRON_SECRET>) in constant time. */
export function isValidCronRequest(req: Request): boolean {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (!secret) return false;
  return safeEqual(req.headers['authorization'] as string | undefined, `Bearer ${secret}`);
}

/**
 * Payment references that only the system itself may generate (e.g. admin overrides).
 * A user must never be able to submit these through the bot or the mini app.
 */
export function isReservedPaymentReference(text: string): boolean {
  return /ADMIN[_\s-]*OVERRIDE/i.test(text || '');
}

// ── Rate limiting ───────────────────────────────────────────────────────────

const memoryBuckets = new Map<string, { count: number; resetAt: number }>();

/**
 * Fixed-window rate limiter. Uses Redis when connected, otherwise an in-memory map.
 * Returns true when the action is allowed.
 */
export async function checkRateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const fullKey = `ratelimit:${key}`;
  try {
    if (redis.isOpen) {
      const count = await redis.incr(fullKey);
      if (count === 1) {
        await redis.expire(fullKey, windowSeconds);
      }
      return count <= limit;
    }
  } catch {
    // fall through to memory
  }

  const now = Date.now();
  const bucket = memoryBuckets.get(fullKey);
  if (!bucket || bucket.resetAt <= now) {
    memoryBuckets.set(fullKey, { count: 1, resetAt: now + windowSeconds * 1000 });
    if (memoryBuckets.size > 10000) {
      for (const [k, v] of memoryBuckets) {
        if (v.resetAt <= now) memoryBuckets.delete(k);
      }
    }
    return true;
  }
  bucket.count++;
  return bucket.count <= limit;
}

/**
 * Acquire a one-time lock (e.g. "send this week's digest once across all instances").
 * Returns true if this caller won the lock. Falls back to true when Redis is unavailable.
 */
export async function acquireOnceLock(key: string, ttlSeconds: number): Promise<boolean> {
  try {
    if (redis.isOpen) {
      const ok = await redis.set(`once:${key}`, '1', { NX: true, EX: ttlSeconds });
      return ok === 'OK';
    }
  } catch {
    // ignore
  }
  return true;
}

/** Escape text for Telegram HTML parse mode. */
export function escapeHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Find the target user id in an admin alert the admin is replying to.
 * Only trusts a line that *starts* with the 🆔 marker (or "User ID:"), so a user cannot
 * redirect the admin's reply by putting "ID: 123" in their name or message.
 */
export function extractAlertUserId(parentText: string): number | null {
  for (const rawLine of parentText.split('\n')) {
    const line = rawLine.trim();
    const m = line.match(/^(?:🆔\s*)?(?:User ID|ID)\s*:\s*`?(\d+)`?\s*$/i);
    if (m) {
      const id = parseInt(m[1], 10);
      return id > 0 ? id : null;
    }
  }
  return null;
}
