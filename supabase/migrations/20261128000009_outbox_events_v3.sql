-- ============================================================================
-- NEO Support v3.0 (Phase 1): Transactional Outbox for Reliable Delivery
-- Ensures LINE Push notifications and Scoped Realtime Broadcasts are never
-- silently dropped by serverless termination or transient network errors.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL CHECK (event_type IN ('line.staff_group', 'line.user_push', 'realtime.broadcast')),
  project_id uuid NULL REFERENCES public.projects(id) ON DELETE SET NULL,
  dedupe_key text NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'dead')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz NULL,
  last_error text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Fast partial index for pending sweep worker (only scans pending rows)
CREATE INDEX IF NOT EXISTS idx_outbox_events_pending
  ON public.outbox_events (next_attempt_at, created_at)
  WHERE status = 'pending';

-- Idempotency guard when callers provide a dedupe_key
CREATE UNIQUE INDEX IF NOT EXISTS idx_outbox_events_dedupe
  ON public.outbox_events (dedupe_key)
  WHERE dedupe_key IS NOT NULL;

-- Cleanup index for retention jobs
CREATE INDEX IF NOT EXISTS idx_outbox_events_sent_cleanup
  ON public.outbox_events (sent_at)
  WHERE status IN ('sent', 'dead');

-- Strict RLS: service_role only (no browser client read/write access)
ALTER TABLE public.outbox_events ENABLE ROW LEVEL SECURITY;

-- Atomic claim RPC using FOR UPDATE SKIP LOCKED to prevent duplicate delivery
CREATE OR REPLACE FUNCTION public.claim_pending_outbox_events(p_limit integer DEFAULT 25)
RETURNS SETOF public.outbox_events
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  WITH picked AS (
    SELECT id
    FROM public.outbox_events
    WHERE status = 'pending'
      AND next_attempt_at <= now()
    ORDER BY next_attempt_at ASC, created_at ASC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 25), 100))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.outbox_events o
  SET status = 'processing',
      attempts = o.attempts + 1,
      updated_at = now()
  FROM picked
  WHERE o.id = picked.id
  RETURNING o.*;
END;
$$;

-- Reclaim stuck 'processing' rows older than 5 minutes (e.g. crashed serverless function)
CREATE OR REPLACE FUNCTION public.reclaim_stuck_outbox_events()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  reclaimed_count integer;
BEGIN
  UPDATE public.outbox_events
  SET status = CASE WHEN attempts >= max_attempts THEN 'dead' ELSE 'pending' END,
      last_error = COALESCE(last_error, 'Reclaimed after processing timeout'),
      next_attempt_at = now() + interval '30 seconds',
      updated_at = now()
  WHERE status = 'processing'
    AND updated_at < now() - interval '5 minutes';

  GET DIAGNOSTICS reclaimed_count = ROW_COUNT;
  RETURN reclaimed_count;
END;
$$;

-- Optional: Clean up sent/dead outbox records older than 30 days
-- SELECT cron.schedule('neo-outbox-prune', '0 3 * * *',
--   $$DELETE FROM public.outbox_events WHERE status IN ('sent', 'dead') AND updated_at < now() - interval '30 days';$$
-- );
