import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { sweepPendingOutboxEvents } from '@/modules/notifications/outbox';

function isValidCronSecret(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Sweeps pending / failed / stuck rows in `public.outbox_events` with exponential backoff.
 * Designed to be triggered by Supabase pg_cron or Vercel Cron every 1-2 minutes.
 */
export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return NextResponse.json({ error: 'System not configured for cron' }, { status: 500 });
  }

  const { searchParams } = new URL(req.url);
  const queryKey = searchParams.get('key');
  const authHeader = req.headers.get('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!isValidCronSecret(bearerToken, cronSecret) && !isValidCronSecret(queryKey, cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const limitParam = Number(searchParams.get('limit') || '25');
  const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(100, Math.floor(limitParam))) : 25;

  try {
    const summary = await sweepPendingOutboxEvents(limit);
    return NextResponse.json({ ok: true, ...summary });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Outbox sweep failed';
    console.error('[OutboxSweepCron] Error:', message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
