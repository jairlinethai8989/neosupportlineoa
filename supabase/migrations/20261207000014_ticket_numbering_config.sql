-- ============================================================================
-- Migration 014: Configurable Ticket Numbering & Atomic Sequence Counter
-- ============================================================================
-- Supports formats such as:
--   SRS_NANGRONG_IPD_69_3777  (Option 1 default: 2-digit BE year + yearly reset)
--   SRS_NANGRONG_OPD_69_0001
-- With atomic sequence generation (`next_ticket_sequence`) and per-project overrides.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.ticket_number_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
  prefix TEXT NOT NULL DEFAULT 'SRS',
  include_org BOOLEAN NOT NULL DEFAULT true,
  include_project BOOLEAN NOT NULL DEFAULT true,
  date_format TEXT NOT NULL DEFAULT 'TH_YY'
    CHECK (date_format IN ('TH_YY', 'YY', 'TH_YYMM', 'YYMM', 'YYYYMM', 'YYMMDD', 'NONE')),
  separator TEXT NOT NULL DEFAULT '_'
    CHECK (separator IN ('_', '-', '/', '')),
  reset_period TEXT NOT NULL DEFAULT 'yearly'
    CHECK (reset_period IN ('yearly', 'monthly', 'never')),
  sequence_scope TEXT NOT NULL DEFAULT 'per_org_project'
    CHECK (sequence_scope IN ('per_org_project', 'per_organization', 'per_project')),
  seq_digits INTEGER NOT NULL DEFAULT 4
    CHECK (seq_digits BETWEEN 3 AND 6),
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ticket_number_configs_project
  ON public.ticket_number_configs (project_id)
  WHERE project_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ticket_number_configs_global
  ON public.ticket_number_configs ((1))
  WHERE project_id IS NULL;

INSERT INTO public.ticket_number_configs (
  project_id,
  prefix,
  include_org,
  include_project,
  date_format,
  separator,
  reset_period,
  sequence_scope,
  seq_digits
)
SELECT
  NULL,
  'SRS',
  true,
  true,
  'TH_YY',
  '_',
  'yearly',
  'per_org_project',
  4
WHERE NOT EXISTS (
  SELECT 1 FROM public.ticket_number_configs WHERE project_id IS NULL
);

CREATE TABLE IF NOT EXISTS public.ticket_number_sequences (
  scope_key TEXT NOT NULL,
  period_key TEXT NOT NULL,
  last_number INTEGER NOT NULL DEFAULT 0 CHECK (last_number >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_key, period_key)
);

CREATE OR REPLACE FUNCTION public.next_ticket_sequence(
  p_scope_key TEXT,
  p_period_key TEXT
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next INTEGER;
BEGIN
  IF p_scope_key IS NULL OR btrim(p_scope_key) = '' THEN
    RAISE EXCEPTION 'p_scope_key is required';
  END IF;
  IF p_period_key IS NULL OR btrim(p_period_key) = '' THEN
    RAISE EXCEPTION 'p_period_key is required';
  END IF;

  INSERT INTO public.ticket_number_sequences (
    scope_key,
    period_key,
    last_number,
    updated_at
  )
  VALUES (
    btrim(p_scope_key),
    btrim(p_period_key),
    1,
    now()
  )
  ON CONFLICT (scope_key, period_key)
  DO UPDATE SET
    last_number = public.ticket_number_sequences.last_number + 1,
    updated_at = now()
  RETURNING last_number INTO v_next;

  RETURN v_next;
END;
$$;

REVOKE ALL ON FUNCTION public.next_ticket_sequence(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.next_ticket_sequence(TEXT, TEXT) TO service_role;

ALTER TABLE public.ticket_number_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ticket_number_sequences ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'ticket_number_configs' AND policyname = 'service_role_all_ticket_number_configs'
  ) THEN
    CREATE POLICY service_role_all_ticket_number_configs
      ON public.ticket_number_configs
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'ticket_number_sequences' AND policyname = 'service_role_all_ticket_number_sequences'
  ) THEN
    CREATE POLICY service_role_all_ticket_number_sequences
      ON public.ticket_number_sequences
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;
