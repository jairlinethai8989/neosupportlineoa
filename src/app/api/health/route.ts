import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

export const dynamic = 'force-dynamic';

function isValidOpsToken(req: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const authHeader = req.headers.get('authorization');
  const provided = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Runtime health probe endpoint.
 * - Unauthenticated callers receive safe minimal DB liveness (no internal telemetry or error strings).
 * - Authenticated callers (Bearer CRON_SECRET) receive detailed outbox queue telemetry.
 */
export async function GET(req: Request) {
  const timestamp = new Date().toISOString();
  const version = process.env.npm_package_version || '3.0.1';
  const isOpsAuthorized = isValidOpsToken(req);

  let dbOk = false;
  try {
    const { error } = await supabaseAdmin.from('projects').select('id').limit(1);
    dbOk = !error;
  } catch (err) {
    console.error('[HealthCheck] Database probe error:', err);
    dbOk = false;
  }

  if (!isOpsAuthorized) {
    return NextResponse.json(
      {
        ok: dbOk,
        status: dbOk ? 'healthy' : 'unhealthy',
        version,
        timestamp,
        checks: {
          database: dbOk ? 'ok' : 'error',
        },
      },
      {
        status: dbOk ? 200 : 503,
        headers: { 'Cache-Control': 'no-store' },
      }
    );
  }

  let pending = 0;
  let processing = 0;
  let dead = 0;
  let oldestPendingAt: string | null = null;

  if (dbOk) {
    try {
      const [pendingRes, processingRes, deadRes, oldestRes] = await Promise.all([
        supabaseAdmin
          .from('outbox_events')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending'),
        supabaseAdmin
          .from('outbox_events')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'processing'),
        supabaseAdmin
          .from('outbox_events')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'dead'),
        supabaseAdmin
          .from('outbox_events')
          .select('created_at')
          .eq('status', 'pending')
          .order('created_at', { ascending: true })
          .limit(1)
          .maybeSingle(),
      ]);

      pending = pendingRes.count ?? 0;
      processing = processingRes.count ?? 0;
      dead = deadRes.count ?? 0;
      oldestPendingAt =
        oldestRes.data && typeof oldestRes.data.created_at === 'string'
          ? oldestRes.data.created_at
          : null;
    } catch (err) {
      console.error('[HealthCheck] Outbox probe error:', err);
    }
  }

  const overallStatus = !dbOk ? 'unhealthy' : dead > 0 ? 'degraded' : 'healthy';

  return NextResponse.json(
    {
      ok: dbOk,
      status: overallStatus,
      version,
      timestamp,
      checks: {
        database: dbOk ? 'ok' : 'error',
        outbox: {
          pending,
          processing,
          dead,
          oldestPendingAt,
        },
      },
    },
    {
      status: dbOk ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    }
  );
}
