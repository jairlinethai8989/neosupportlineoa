import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { runProactiveSlaReminders } from '@/modules/notifications/slaReminders';

function isValidCronSecret(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

/**
 * Proactive SLA & stale "Fix Completed" reminder sweep.
 * Invoked by Supabase pg_cron or Vercel Cron (e.g. every 15 minutes).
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

  const warningMinutes = clampInt(searchParams.get('warningMinutes'), 30, 5, 240);
  const fixCompletedHours = clampInt(searchParams.get('fixCompletedHours'), 24, 1, 168);
  const dryRunParam = searchParams.get('dryRun');
  const dryRun = dryRunParam === '1' || dryRunParam === 'true';

  try {
    const summary = await runProactiveSlaReminders({
      warningMinutes,
      fixCompletedHours,
      dryRun,
    });
    return NextResponse.json(summary, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[SlaRemindersCron] Error:', err);
    return NextResponse.json(
      { ok: false, error: 'SLA reminder sweep failed' },
      { status: 500 }
    );
  }
}
