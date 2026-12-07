import { beforeEach, describe, expect, it } from 'vitest';
import {
  checkRateLimit,
  enforcePublicRateLimit,
  getClientIp,
  resetRateLimitStoreForTests,
} from './rateLimit';

describe('rateLimit (Public Endpoint Protection)', () => {
  beforeEach(() => {
    resetRateLimitStoreForTests();
  });

  it('extracts client IP safely from x-forwarded-for or x-real-ip', () => {
    const req1 = new Request('https://example.com/api/test', {
      headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' },
    });
    expect(getClientIp(req1)).toBe('203.0.113.10');

    const req2 = new Request('https://example.com/api/test', {
      headers: { 'x-real-ip': '198.51.100.4' },
    });
    expect(getClientIp(req2)).toBe('198.51.100.4');

    const req3 = new Request('https://example.com/api/test');
    expect(getClientIp(req3)).toBe('unknown');
  });

  it('allows requests within limit, blocks once exceeded, and resets after window expires', () => {
    const t0 = 1_000_000;
    const r1 = checkRateLimit('bucket:1.2.3.4', { limit: 2, windowMs: 10_000, nowMs: t0 });
    const r2 = checkRateLimit('bucket:1.2.3.4', { limit: 2, windowMs: 10_000, nowMs: t0 + 100 });
    const r3 = checkRateLimit('bucket:1.2.3.4', { limit: 2, windowMs: 10_000, nowMs: t0 + 200 });

    expect(r1.allowed).toBe(true);
    expect(r1.remaining).toBe(1);
    expect(r2.allowed).toBe(true);
    expect(r2.remaining).toBe(0);
    expect(r3.allowed).toBe(false);
    expect(r3.retryAfterSeconds).toBeGreaterThanOrEqual(9);

    // After window expires, counter resets
    const r4 = checkRateLimit('bucket:1.2.3.4', { limit: 2, windowMs: 10_000, nowMs: t0 + 10_001 });
    expect(r4.allowed).toBe(true);
    expect(r4.remaining).toBe(1);
  });

  it('enforcePublicRateLimit returns 429 NextResponse with Retry-After and RateLimit headers', async () => {
    const makeReq = () =>
      new Request('https://example.com/api/portal/bootstrap', {
        headers: { 'x-forwarded-for': '203.0.113.99' },
      });

    expect(enforcePublicRateLimit(makeReq(), 'portal:test', 2, 60_000)).toBeNull();
    expect(enforcePublicRateLimit(makeReq(), 'portal:test', 2, 60_000)).toBeNull();

    const blocked = enforcePublicRateLimit(makeReq(), 'portal:test', 2, 60_000);
    expect(blocked).not.toBeNull();
    expect(blocked?.status).toBe(429);
    expect(blocked?.headers.get('Retry-After')).toBeTruthy();
    expect(blocked?.headers.get('X-RateLimit-Limit')).toBe('2');
    expect(blocked?.headers.get('X-RateLimit-Remaining')).toBe('0');

    const body = await blocked?.json();
    expect(body).toEqual({ error: 'คำขอมากเกินกำหนด กรุณารอสักครู่แล้วลองใหม่' });
  });
});
