import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = {
  dbError: null as { message: string } | null,
  pendingCount: 2,
  processingCount: 0,
  deadCount: 0,
  oldestCreatedAt: '2026-12-06T08:00:00.000Z' as string | null,
};

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      if (table === 'projects') {
        return {
          select: () => ({
            limit: async () => ({
              data: mockState.dbError ? null : [{ id: 'proj-1' }],
              error: mockState.dbError,
            }),
          }),
        };
      }
      if (table === 'outbox_events') {
        return {
          select: (_cols: string, opts?: { count?: string; head?: boolean }) => ({
            eq: (_col: string, status: string) => {
              if (opts?.head) {
                const count =
                  status === 'pending'
                    ? mockState.pendingCount
                    : status === 'processing'
                      ? mockState.processingCount
                      : mockState.deadCount;
                return Promise.resolve({ count, error: null });
              }
              return {
                order: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({
                      data: mockState.oldestCreatedAt
                        ? { created_at: mockState.oldestCreatedAt }
                        : null,
                      error: null,
                    }),
                  }),
                }),
              };
            },
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  },
}));

import { GET } from './route';

describe('GET /api/health', () => {
  beforeEach(() => {
    mockState.dbError = null;
    mockState.pendingCount = 2;
    mockState.processingCount = 0;
    mockState.deadCount = 0;
    mockState.oldestCreatedAt = '2026-12-06T08:00:00.000Z';
    process.env.CRON_SECRET = 'test-ops-secret-123';
  });

  it('returns minimal safe status without outbox details for unauthenticated requests', async () => {
    const res = await GET(new Request('https://example.com/api/health'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.status).toBe('healthy');
    expect(body.checks).toEqual({ database: 'ok' });
    expect(body.checks.outbox).toBeUndefined();
  });

  it('returns 503 unhealthy without leaking DB error messages on failure', async () => {
    mockState.dbError = { message: 'password authentication failed for postgres_secret' };
    const res = await GET(new Request('https://example.com/api/health'));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.status).toBe('unhealthy');
    expect(JSON.stringify(body)).not.toContain('postgres_secret');
  });

  it('returns outbox telemetry and degraded status when dead-letter count > 0 for authorized Ops callers', async () => {
    mockState.deadCount = 3;
    const res = await GET(
      new Request('https://example.com/api/health', {
        headers: { authorization: 'Bearer test-ops-secret-123' },
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.status).toBe('degraded');
    expect(body.checks.outbox).toEqual({
      pending: 2,
      processing: 0,
      dead: 3,
      oldestPendingAt: '2026-12-06T08:00:00.000Z',
    });
  });
});
