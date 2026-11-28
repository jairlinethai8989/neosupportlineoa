-- ============================================================================
-- NEO Support v3.0 (Phase 2): Multi-Hospital LIFF Portal Shared Visibility
-- Fast composite indexes for hospital-scoped queries (10-20 users per hospital)
-- and multi-project isolation.
-- ============================================================================

-- Active & historical tickets scoped by organization + project (Decision 1B)
CREATE INDEX IF NOT EXISTS idx_tickets_org_project_created
  ON public.tickets (organization_id, project_id, created_at DESC)
  WHERE organization_id IS NOT NULL;

-- Fast count & listing of active tickets within a hospital
CREATE INDEX IF NOT EXISTS idx_tickets_org_active_created
  ON public.tickets (organization_id, created_at DESC)
  WHERE organization_id IS NOT NULL
    AND status NOT IN ('Resolved', 'Closed', 'Canceled', 'resolved', 'closed', 'canceled');

-- Fast lookup of project organizations for LIFF registration & portal config
CREATE INDEX IF NOT EXISTS idx_organizations_project_name
  ON public.organizations (project_id, name);
