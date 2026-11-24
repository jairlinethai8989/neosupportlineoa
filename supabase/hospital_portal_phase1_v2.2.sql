-- ==============================================================================
-- Neo Support v2.2 (Phase 1): Clinical Triage, Workgroups & Hospital Shared Portal
-- Safe, Additive, Idempotent Migration (Zero Breaking Changes to Existing Flows)
-- ==============================================================================
-- Run this script in Supabase SQL Editor.
-- Note: Existing tickets default to impact_level = 'minor' and
--       workgroup_category = 'uncategorized'. Staff can re-classify anytime.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. CLINICAL IMPACT & HIS WORKGROUP COLUMNS ON public.tickets
-- ------------------------------------------------------------------------------

ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS impact_level TEXT NOT NULL DEFAULT 'minor',
  ADD COLUMN IF NOT EXISTS impact_description TEXT,
  ADD COLUMN IF NOT EXISTS workgroup_category TEXT NOT NULL DEFAULT 'uncategorized';

ALTER TABLE public.tickets
  DROP CONSTRAINT IF EXISTS tickets_impact_level_check;

ALTER TABLE public.tickets
  ADD CONSTRAINT tickets_impact_level_check
  CHECK (impact_level IN ('major', 'minor'));

ALTER TABLE public.tickets
  DROP CONSTRAINT IF EXISTS tickets_workgroup_category_check;

ALTER TABLE public.tickets
  ADD CONSTRAINT tickets_workgroup_category_check
  CHECK (workgroup_category IN (
    'system_fix',
    'data_sync',
    'master_config',
    'enhancement',
    'training',
    'report_request',
    'uncategorized'
  ));

CREATE INDEX IF NOT EXISTS idx_tickets_org_impact_status
  ON public.tickets (organization_id, impact_level, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tickets_workgroup_status
  ON public.tickets (workgroup_category, status, created_at DESC);

-- ------------------------------------------------------------------------------
-- 2. ORGANIZATION SHARED PORTAL TOKENS (/hospital#<token>)
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.organization_portal_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_hint TEXT,
  access_mode TEXT NOT NULL DEFAULT 'view_and_respond'
    CHECK (access_mode IN ('read_only', 'view_and_respond')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_accessed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_org_portal_links_org_active
  ON public.organization_portal_links (organization_id, is_active);

-- Enforce Server-Only Access (Token verification runs exclusively via supabaseAdmin)
ALTER TABLE public.organization_portal_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organization_portal_links FROM anon, authenticated;

COMMIT;

ANALYZE public.tickets;
ANALYZE public.organization_portal_links;
