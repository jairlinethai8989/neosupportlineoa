-- ============================================================================
-- Migration 012: Outbox Sweep & Stuck-Event Recovery Cron (v3.0.1)
-- ============================================================================
-- Guarantees Zero Silent Drop even if Vercel Serverless or LINE API experiences
-- a transient outage during Next.js `after()` immediate delivery.
--
-- Part A (Auto-enabled immediately):
--   Runs `public.reclaim_stuck_outbox_events(120)` every 5 minutes inside Postgres
--   so any row stuck in 'processing' for > 2 minutes is automatically returned to
--   'pending' for retry.
--
-- Part B (One-line activation with your production URL & CRON_SECRET):
--   After running this migration, run ONCE in Supabase SQL Editor:
--
--     SELECT public.configure_outbox_sweep_cron(
--       'https://<your-vercel-domain>/api/cron/outbox-sweep',
--       '<your-CRON_SECRET>'
--     );
--
--   This schedules an HTTP GET every 2 minutes via `pg_net` with Bearer auth.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- 1. Schedule DB-native stuck-event reclaimer (idempotent: unschedules old copy first)
DO $$
DECLARE
  v_job_id BIGINT;
BEGIN
  SELECT jobid INTO v_job_id
  FROM cron.job
  WHERE jobname = 'neo_outbox_reclaim_stuck';

  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;

  PERFORM cron.schedule(
    'neo_outbox_reclaim_stuck',
    '*/5 * * * *',
    $cron$SELECT public.reclaim_stuck_outbox_events(120);$cron$
  );
EXCEPTION
  WHEN insufficient_privilege OR undefined_table THEN
    RAISE NOTICE 'pg_cron not available in current role; enable pg_cron in Supabase Dashboard -> Database -> Extensions.';
END $$;

-- 2. Helper function to configure/rotate the 2-minute HTTP outbox sweep safely
CREATE OR REPLACE FUNCTION public.configure_outbox_sweep_cron(
  p_endpoint_url TEXT,
  p_cron_secret TEXT,
  p_schedule TEXT DEFAULT '*/2 * * * *'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron, net
AS $$
DECLARE
  v_existing_id BIGINT;
  v_new_id BIGINT;
  v_cmd TEXT;
BEGIN
  IF p_endpoint_url IS NULL OR btrim(p_endpoint_url) = '' THEN
    RAISE EXCEPTION 'p_endpoint_url is required';
  END IF;
  IF p_cron_secret IS NULL OR btrim(p_cron_secret) = '' THEN
    RAISE EXCEPTION 'p_cron_secret is required';
  END IF;

  SELECT jobid INTO v_existing_id
  FROM cron.job
  WHERE jobname = 'neo_outbox_http_sweep';

  IF v_existing_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_existing_id);
  END IF;

  v_cmd := format(
    $sql$
      SELECT net.http_get(
        url := %L,
        headers := jsonb_build_object(
          'Authorization', %L
        ),
        timeout_milliseconds := 10000
      );
    $sql$,
    btrim(p_endpoint_url),
    'Bearer ' || btrim(p_cron_secret)
  );

  SELECT cron.schedule('neo_outbox_http_sweep', p_schedule, v_cmd) INTO v_new_id;

  RETURN jsonb_build_object(
    'ok', true,
    'job_name', 'neo_outbox_http_sweep',
    'job_id', v_new_id,
    'schedule', p_schedule,
    'endpoint', btrim(p_endpoint_url)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.configure_outbox_sweep_cron(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.configure_outbox_sweep_cron(TEXT, TEXT, TEXT) TO service_role;
