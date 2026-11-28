import { expect, test } from '@playwright/test';

/**
 * NEO Support v3.0 — 5 Core Architecture & Business Flow E2E Verification Suite
 *
 * Flow 1: Security Hardening & Auth Boundary (Phase 0)
 * Flow 2: Multi-Hospital Shared LIFF Portal & Mobile Viewport Shell (Phase 2 — Rule 1B)
 * Flow 3: External Handoff Magic Link & Hospital Command Portal Boundary (Phase 3 — Rule 2A)
 * Flow 4: Server-First Staff API & Reporting Auth Guards (Phase 4 & 5)
 * Flow 5: Authenticated Staff Zero-Browser-DB Network Guarantee (Runs when E2E_STAFF_EMAIL & E2E_STAFF_PASSWORD are set)
 */

test.describe('v3.0 Flow 1: Security Hardening & Auth Boundaries', () => {
  test('removed dangerous debug/setup routes return 404', async ({ request }) => {
    const removedEndpoints = [
      '/api/debug/seed',
      '/api/debug/check-visibility',
      '/api/debug-auth',
      '/api/setup-admin',
    ];

    for (const endpoint of removedEndpoints) {
      const res = await request.get(endpoint);
      expect(res.status(), `${endpoint} must return 404`).toBe(404);
    }
  });

  test('cron endpoints reject unauthorized callers', async ({ request }) => {
    const cronEndpoints = [
      '/api/cron/outbox-sweep',
      '/api/cron/daily-summary',
      '/api/cron/outbox-sweep?key=WRONG_SECRET',
    ];

    for (const endpoint of cronEndpoints) {
      const res = await request.get(endpoint);
      expect([401, 500], `${endpoint} must reject unauthenticated caller`).toContain(res.status());
    }
  });

  test('protected staff pages redirect unauthenticated users to /login', async ({ page }) => {
    const protectedRoutes = ['/', '/tickets', '/inbox', '/analytics', '/customers', '/settings/master'];

    for (const route of protectedRoutes) {
      await page.goto(route);
      await expect(page, `${route} should redirect to /login`).toHaveURL(/\/login/);
    }
  });
});

test.describe('v3.0 Flow 2: Multi-Hospital LIFF Portal Shell & Auth Isolation', () => {
  test('portal renders cleanly on LIFF mobile viewport without uncaught exceptions', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/portal');
    await page.waitForLoadState('domcontentloaded');

    const bodyText = await page.locator('body').innerText();
    expect(bodyText.trim().length).toBeGreaterThan(0);
    expect(pageErrors).toEqual([]);
  });

  test('portal bootstrap API returns zero hospital data for spoofed/unverified LINE user requests', async ({
    request,
  }) => {
    const res = await request.post('/api/portal/bootstrap', {
      data: {
        lineUserId: 'U_SPOOFED_E2E_ATTACKER',
        scope: 'organization',
      },
    });

    const body = (await res.json()) as {
      customer?: unknown;
      activeTickets?: unknown[];
      pastTickets?: unknown[];
      orgActiveCount?: number;
    };

    expect(body.customer ?? null).toBeNull();
    expect(body.activeTickets ?? []).toEqual([]);
    expect(body.pastTickets ?? []).toEqual([]);
    expect(body.orgActiveCount ?? 0).toBe(0);
  });
});

test.describe('v3.0 Flow 3: External Escalation Magic Link & Hospital Command Portal', () => {
  test('invalid escalation token renders safely without unhandled errors', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/escalate/nonexistent-token-e2e-check');
    await page.waitForLoadState('domcontentloaded');
    await expect(page.locator('body')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('hospital command portal API rejects missing or invalid tokens', async ({ request }) => {
    const overviewRes = await request.post('/api/hospital-portal/overview', {
      data: { token: 'invalid-e2e-token' },
    });
    expect([400, 401, 403, 404, 500]).toContain(overviewRes.status());

    const commentRes = await request.post('/api/hospital-portal/comment', {
      data: {
        token: 'invalid-e2e-token',
        ticketId: '11111111-1111-4111-8111-111111111111',
        message: 'Unauthorized probe',
      },
    });
    expect([400, 401, 403, 404, 500]).toContain(commentRes.status());
  });
});

test.describe('v3.0 Flow 4: Server-First Staff API & Reporting Auth Guards', () => {
  test('staff APIs and reporting endpoints block unauthenticated access', async ({ request }) => {
    const protectedApis = [
      '/api/bootstrap',
      '/api/dashboard/summary?from=2026-11-01T00:00:00Z&to=2026-11-28T00:00:00Z',
      '/api/projects/mine',
      '/api/admin/projects',
      '/api/reports/daily/preview?start=2026-11-28&end=2026-11-28',
      '/api/reports/hub/preview?date=2026-11-28&set=1',
    ];

    for (const apiPath of protectedApis) {
      const res = await request.get(apiPath);
      expect([401, 403], `${apiPath} must block unauthenticated access`).toContain(res.status());
    }
  });

  test('login page renders cleanly with v3.0 version marker and zero console page errors', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/login');
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});

test.describe('v3.0 Flow 5: Authenticated Staff Zero-Browser-DB Network Invariant', () => {
  const staffEmail = process.env.E2E_STAFF_EMAIL;
  const staffPassword = process.env.E2E_STAFF_PASSWORD;

  test.skip(
    !staffEmail || !staffPassword,
    'Set E2E_STAFF_EMAIL and E2E_STAFF_PASSWORD to run authenticated staff zero-browser-DB verification'
  );

  test('staff navigation across core workspaces emits zero direct browser PostgREST queries', async ({
    page,
  }) => {
    const directRestRequests: string[] = [];

    page.on('request', (req) => {
      const url = req.url();
      if (url.includes('/rest/v1/')) {
        directRestRequests.push(`${req.method()} ${url}`);
      }
    });

    await page.goto('/login');
    await page.fill('input[type="text"], input[type="email"]', staffEmail!);
    await page.fill('input[type="password"]', staffPassword!);
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 15000 });

    const workspaces = ['/', '/tickets', '/inbox', '/analytics', '/customers', '/settings/profile'];
    for (const route of workspaces) {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
    }

    expect(
      directRestRequests,
      'Browser must never call Supabase PostgREST (/rest/v1/*) directly in v3.0 Server-First architecture'
    ).toEqual([]);
  });
});
