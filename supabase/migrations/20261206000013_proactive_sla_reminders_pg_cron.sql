-- ============================================================================
-- Migration 013: Proactive SLA & Fix Completed Reminder Cron
-- ============================================================================
-- Schedules an HTTP GET every 15 minutes via pg_cron + pg_net to notify staff
-- LINE groups before SLA breaches and when Fix Completed tickets remain unclosed.
--
-- Activation (run ONCE in Supabase SQL Editor with your production URL & CRON_SECRET):
--
--   SELECT public.configure_sla_reminders_cron(
--     'https://<your-vercel-domain>/api/cron/sla-reminders',
--     '<your-CRON_SECRET>'
--   );
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

CREATE OR REPLACE FUNCTION public.configure_sla_reminders_cron(
  p_endpoint_url TEXT,
  p_cron_secret TEXT,
  p_schedule TEXT DEFAULT '*/15 * * * *'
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
  WHERE jobname = 'neo_sla_reminders_http';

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

  SELECT cron.schedule('neo_sla_reminders_http', p_schedule, v_cmd) INTO v_new_id;

  RETURN jsonb_build_object(
    'ok', true,
    'job_name', 'neo_sla_reminders_http',
    'job_id', v_new_id,
    'schedule', p_schedule,
    'endpoint', btrim(p_endpoint_url)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.configure_sla_reminders_cron(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.configure_sla_reminders_cron(TEXT, TEXT, TEXT) TO service_role;
