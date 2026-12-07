import { NextResponse } from 'next/server';

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

const MAX_STORE_SIZE = 2000;
const rateLimitStore = new Map<string, RateLimitEntry>();

function pruneExpiredEntries(nowMs: number): void {
  if (rateLimitStore.size <= MAX_STORE_SIZE) return;
  for (const [key, entry] of rateLimitStore.entries()) {
    if (entry.resetAt <= nowMs) {
      rateLimitStore.delete(key);
    }
  }
  // If still oversized under heavy flood, evict oldest entries
  while (rateLimitStore.size > MAX_STORE_SIZE) {
    const oldestKey = rateLimitStore.keys().next().value;
    if (!oldestKey) break;
    rateLimitStore.delete(oldestKey);
  }
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first.slice(0, 100);
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp.slice(0, 100);
  return 'unknown';
}

export function checkRateLimit(
  key: string,
  options: { limit: number; windowMs: number; nowMs?: number }
): RateLimitResult {
  const nowMs = options.nowMs ?? Date.now();
  const limit = Math.max(1, options.limit);
  const windowMs = Math.max(1000, options.windowMs);

  pruneExpiredEntries(nowMs);

  const existing = rateLimitStore.get(key);
  if (!existing || existing.resetAt <= nowMs) {
    const resetAt = nowMs + windowMs;
    rateLimitStore.set(key, { count: 1, resetAt });
    return {
      allowed: true,
      limit,
      remaining: limit - 1,
      resetAt,
      retryAfterSeconds: 0,
    };
  }

  existing.count += 1;
  const remaining = Math.max(0, limit - existing.count);
  const allowed = existing.count <= limit;
  const retryAfterSeconds = allowed
    ? 0
    : Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));

  return {
    allowed,
    limit,
    remaining,
    resetAt: existing.resetAt,
    retryAfterSeconds,
  };
}

export function rateLimitExceededResponse(result: RateLimitResult) {
  return NextResponse.json(
    { error: 'คำขอมากเกินกำหนด กรุณารอสักครู่แล้วลองใหม่' },
    {
      status: 429,
      headers: {
        'Retry-After': String(result.retryAfterSeconds),
        'X-RateLimit-Limit': String(result.limit),
        'X-RateLimit-Remaining': String(result.remaining),
        'X-RateLimit-Reset': String(Math.ceil(result.resetAt / 1000)),
        'Cache-Control': 'no-store',
      },
    }
  );
}

/**
 * Enforces an IP-scoped sliding/fixed window rate limit for public endpoints.
 * Returns a 429 NextResponse if exceeded, otherwise null.
 */
export function enforcePublicRateLimit(
  req: Request,
  bucket: string,
  limit: number,
  windowMs = 60_000
) {
  const ip = getClientIp(req);
  const key = `${bucket}:${ip}`;
  const result = checkRateLimit(key, { limit, windowMs });
  if (!result.allowed) {
    return rateLimitExceededResponse(result);
  }
  return null;
}

export function resetRateLimitStoreForTests(): void {
  rateLimitStore.clear();
}
