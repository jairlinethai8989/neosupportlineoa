import 'server-only';
import { after } from 'next/server';
import type * as line from '@line/bot-sdk';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  notifyStaffGroupIfConfigured,
  sendLineUserNotification,
} from '@/lib/utils/lineNotifications';

export type OutboxEventType =
  | 'line.staff_group'
  | 'line.user_push'
  | 'realtime.broadcast';

export interface OutboxEnqueueInput {
  eventType: OutboxEventType;
  projectId?: string | null;
  dedupeKey?: string | null;
  payload: Record<string, unknown>;
  maxAttempts?: number;
}

export interface OutboxRow {
  id: string;
  event_type: OutboxEventType;
  project_id: string | null;
  dedupe_key: string | null;
  payload: Record<string, unknown>;
  status: 'pending' | 'processing' | 'sent' | 'dead';
  attempts: number;
  max_attempts: number;
  next_attempt_at: string;
  sent_at: string | null;
  last_error: string | null;
}

const MAX_BACKOFF_MS = 15 * 60 * 1000; // 15 minutes cap

export function computeNextRetryIso(attempts: number, nowMs = Date.now()): string {
  const safeAttempts = Math.max(1, attempts);
  const delayMs = Math.min(MAX_BACKOFF_MS, 30_000 * Math.pow(2, safeAttempts - 1));
  return new Date(nowMs + delayMs).toISOString();
}

function isMissingOutboxTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    String(error.message || '').includes('outbox_events')
  );
}

/**
 * Safely schedules post-response work using Next.js 16 `after()`.
 * Falls back to fire-and-forget microtask outside Next.js request context (e.g. unit tests).
 */
export function runAfterResponse(task: () => Promise<void>): void {
  try {
    after(async () => {
      try {
        await task();
      } catch (err) {
        console.error('[Outbox] after() task error:', err);
      }
    });
  } catch {
    void task().catch((err) => {
      console.error('[Outbox] background fallback task error:', err);
    });
  }
}

async function deliverRealtimeBroadcast(payload: Record<string, unknown>): Promise<void> {
  const topic = typeof payload.topic === 'string' ? payload.topic : '';
  const event = typeof payload.event === 'string' ? payload.event : '';
  const data =
    payload.data && typeof payload.data === 'object'
      ? (payload.data as Record<string, unknown>)
      : {};

  if (!topic || !event) {
    throw new Error('Invalid realtime.broadcast payload: missing topic or event');
  }

  const channel = supabaseAdmin.channel(topic);
  try {
    await channel.httpSend(event, data, { timeout: 4000 });
  } finally {
    void supabaseAdmin.removeChannel(channel).catch(() => {});
  }
}

async function executeOutboxDelivery(
  eventType: OutboxEventType,
  projectId: string | null,
  payload: Record<string, unknown>
): Promise<void> {
  if (eventType === 'realtime.broadcast') {
    await deliverRealtimeBroadcast(payload);
    return;
  }

  if (eventType === 'line.staff_group') {
    const message = typeof payload.message === 'string' ? payload.message : '';
    if (!message) return;
    await notifyStaffGroupIfConfigured(message, projectId);
    return;
  }

  if (eventType === 'line.user_push') {
    const lineUserId = typeof payload.lineUserId === 'string' ? payload.lineUserId : '';
    const messages = payload.messages as line.Message | line.Message[] | undefined;
    if (!lineUserId || !messages) return;
    await sendLineUserNotification(lineUserId, messages, projectId);
  }
}

async function processClaimedRow(row: OutboxRow): Promise<'sent' | 'retried' | 'dead'> {
  try {
    await executeOutboxDelivery(row.event_type, row.project_id, row.payload);
    await supabaseAdmin
      .from('outbox_events')
      .update({
        status: 'sent',
        sent_at: new Date().toISOString(),
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id);
    return 'sent';
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const exhausted = row.attempts >= row.max_attempts;
    await supabaseAdmin
      .from('outbox_events')
      .update({
        status: exhausted ? 'dead' : 'pending',
        last_error: errorMessage.slice(0, 500),
        next_attempt_at: computeNextRetryIso(row.attempts),
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id);
    return exhausted ? 'dead' : 'retried';
  }
}

async function claimAndProcessSingleById(id: string): Promise<void> {
  const { data: claimed, error } = await supabaseAdmin
    .from('outbox_events')
    .update({
      status: 'processing',
      attempts: 1,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('status', 'pending')
    .select('*')
    .maybeSingle();

  if (error || !claimed) return;
  await processClaimedRow(claimed as OutboxRow);
}

/**
 * Enqueues an event in `outbox_events` and schedules immediate post-response
 * delivery via Next.js `after()`. If the `outbox_events` migration has not yet
 * been applied in the target database, degrades gracefully to direct `after()` execution.
 */
export async function enqueueOutboxEvents(inputs: OutboxEnqueueInput[]): Promise<string[]> {
  if (inputs.length === 0) return [];

  const rowsToInsert = inputs.map((item) => ({
    event_type: item.eventType,
    project_id: item.projectId ?? null,
    dedupe_key: item.dedupeKey ?? null,
    payload: item.payload,
    max_attempts: item.maxAttempts ?? 5,
    status: 'pending',
  }));

  const { data, error } = await supabaseAdmin
    .from('outbox_events')
    .insert(rowsToInsert)
    .select('id');

  if (error) {
    if (isMissingOutboxTableError(error)) {
      // Zero-downtime fallback before migration 20261128000009 is applied
      runAfterResponse(async () => {
        await Promise.allSettled(
          inputs.map((item) =>
            executeOutboxDelivery(item.eventType, item.projectId ?? null, item.payload)
          )
        );
      });
      return [];
    }

    // Dedupe conflict (23505) means event is already queued/sent -> safe no-op
    if (error.code === '23505') {
      return [];
    }

    console.warn('[Outbox] Insert failed, falling back to direct after() delivery:', error.message);
    runAfterResponse(async () => {
      await Promise.allSettled(
        inputs.map((item) =>
          executeOutboxDelivery(item.eventType, item.projectId ?? null, item.payload)
        )
      );
    });
    return [];
  }

  const insertedIds = (data || []).map((row: { id: string }) => row.id);
  if (insertedIds.length > 0) {
    runAfterResponse(async () => {
      await Promise.allSettled(insertedIds.map((id) => claimAndProcessSingleById(id)));
    });
  }

  return insertedIds;
}

/**
 * Sweeps pending / stuck outbox events (invoked by /api/cron/outbox-sweep or pg_cron).
 */
export async function sweepPendingOutboxEvents(limit = 25): Promise<{
  claimed: number;
  sent: number;
  retried: number;
  dead: number;
  reclaimed: number;
}> {
  let reclaimed = 0;
  try {
    const { data: reclaimedCount } = await supabaseAdmin.rpc('reclaim_stuck_outbox_events');
    if (typeof reclaimedCount === 'number') reclaimed = reclaimedCount;
  } catch {
    // RPC optional if migration not yet applied
  }

  const { data, error } = await supabaseAdmin.rpc('claim_pending_outbox_events', {
    p_limit: limit,
  });

  if (error) {
    if (isMissingOutboxTableError(error)) {
      return { claimed: 0, sent: 0, retried: 0, dead: 0, reclaimed: 0 };
    }
    throw new Error(`Outbox sweep failed: ${error.message}`);
  }

  const rows = (data || []) as OutboxRow[];
  let sent = 0;
  let retried = 0;
  let dead = 0;

  const outcomes = await Promise.all(rows.map((row) => processClaimedRow(row)));
  for (const outcome of outcomes) {
    if (outcome === 'sent') sent += 1;
    else if (outcome === 'retried') retried += 1;
    else dead += 1;
  }

  return {
    claimed: rows.length,
    sent,
    retried,
    dead,
    reclaimed,
  };
}
