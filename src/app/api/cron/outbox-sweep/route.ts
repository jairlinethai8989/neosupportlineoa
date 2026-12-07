import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { DateTime } from 'luxon';
import { sweepPendingOutboxEvents } from '@/modules/notifications/outbox';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { auditService } from '@/lib/services/auditService';
import { sendLineGroupNotification } from '@/lib/utils/lineNotifications';

function isValidCronSecret(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function checkAndAlertDeadOutboxEvents(): Promise<number> {
  try {
    const { count, error } = await supabaseAdmin
      .from('outbox_events')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'dead');

    if (error || !count || count <= 0) {
      return 0;
    }

    const todayBucket =
      DateTime.now().setZone('Asia/Bangkok').toISODate() ||
      new Date().toISOString().slice(0, 10);
    const alertKey = `outbox_dead:${todayBucket}`;

    const { data: existingAlert } = await supabaseAdmin
      .from('system_logs')
      .select('id')
      .eq('action_type', 'OUTBOX_DEAD_LETTER_ALERT')
      .eq('entity_id', alertKey)
      .limit(1)
      .maybeSingle();

    if (!existingAlert) {
      await auditService.log({
        action_type: 'OUTBOX_DEAD_LETTER_ALERT',
        entity_type: 'outbox_events',
        entity_id: alertKey,
        new_data: { deadCount: count, date: todayBucket },
        note: `Detected ${count} dead-letter event(s) in outbox_events`,
      });

      const opsGroupId = process.env.OPS_LINE_GROUP_ID?.trim();
      if (opsGroupId) {
        await sendLineGroupNotification(
          `🚨 [NEO Support Alert] พบเหตุการณ์ค้างส่งถาวร (outbox dead-letter) จำนวน ${count} รายการ กรุณาตรวจสอบ /api/health และ Supabase outbox_events`,
          opsGroupId
        );
      }
    }

    return count;
  } catch (err) {
    console.warn('[OutboxSweepCron] Dead-letter alert check skipped:', err);
    return 0;
  }
}

/**
 * Sweeps pending / failed / stuck rows in `public.outbox_events` with exponential backoff.
 * Also reports and alerts on dead-letter queue accumulation (IP-MS-15 5.7 Maintain).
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
    const deadCount = await checkAndAlertDeadOutboxEvents();
    return NextResponse.json({ ok: true, ...summary, deadCount });
  } catch (err) {
    console.error('[OutboxSweepCron] Error:', err);
    return NextResponse.json({ ok: false, error: 'Outbox sweep failed' }, { status: 500 });
  }
}
