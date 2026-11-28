-- ==============================================================================
-- NEO SUPPORT v2.3.0 — Instant-Load Architecture Performance Pack
-- Safe to run multiple times (100% idempotent).
--
-- Includes:
--   1. Partial indexes for hot active working set (fast even at 50,000+ tickets)
--   2. Single-round-trip RPC `public.get_ticket_detail_bundle(p_ticket_id UUID)`
--      returning ticket + active conversation_id + messages + logs + resolver_profile
-- ==============================================================================

-- 1. PARTIAL & COMPOSITE INDEXES FOR HOT PATHS
-- ------------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_tickets_status_new_project
  ON public.tickets (project_id)
  WHERE status = 'New';

CREATE INDEX IF NOT EXISTS idx_tickets_open_project_created
  ON public.tickets (project_id, created_at DESC, id DESC)
  WHERE status NOT IN ('Resolved', 'Closed', 'Canceled');

CREATE INDEX IF NOT EXISTS idx_conversations_active_project_last_msg
  ON public.conversations (project_id, last_message_at DESC NULLS LAST, id DESC)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_conversations_current_ticket_status
  ON public.conversations (current_ticket_id, status);

CREATE INDEX IF NOT EXISTS idx_ticket_logs_ticket_created_desc
  ON public.ticket_logs (ticket_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_messages_ticket_created_asc
  ON public.messages (ticket_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_messages_conv_created_asc
  ON public.messages (conversation_id, created_at ASC);

-- 2. SINGLE-TRIP RPC: public.get_ticket_detail_bundle
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ticket_detail_bundle(p_ticket_id UUID)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT;
  v_ticket_project_id UUID;
  v_customer_id UUID;
  v_conv_id UUID;
  v_resolver_id UUID;
  v_ticket JSON;
  v_logs JSON;
  v_messages JSON;
  v_resolver JSON;
BEGIN
  -- Strict staff authentication & project access check
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT role INTO v_role FROM public.profiles WHERE id = v_uid;
  IF v_role IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT project_id, customer_id
    INTO v_ticket_project_id, v_customer_id
  FROM public.tickets
  WHERE id = p_ticket_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_role <> 'Administrator' AND v_ticket_project_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.project_members
      WHERE profile_id = v_uid
        AND project_id = v_ticket_project_id
    ) THEN
      RETURN NULL;
    END IF;
  END IF;

  -- Resolve active conversation (direct current_ticket_id first, then customer active fallback)
  SELECT id INTO v_conv_id
  FROM public.conversations
  WHERE current_ticket_id = p_ticket_id
    AND LOWER(COALESCE(status, '')) NOT IN ('closed', 'resolved', 'done', 'ended', 'end', 'archived')
  ORDER BY last_message_at DESC NULLS LAST
  LIMIT 1;

  IF v_conv_id IS NULL AND v_customer_id IS NOT NULL THEN
    SELECT id INTO v_conv_id
    FROM public.conversations
    WHERE customer_id = v_customer_id
      AND status = 'active'
    ORDER BY last_message_at DESC NULLS LAST
    LIMIT 1;
  END IF;

  -- Ticket + joined relations
  SELECT json_build_object(
    'id', t.id,
    'ticket_no', t.ticket_no,
    'customer_id', t.customer_id,
    'status', t.status,
    'subject', t.subject,
    'description', t.description,
    'priority', t.priority,
    'module', t.module,
    'issue_type', t.issue_type,
    'created_at', t.created_at,
    'resolved_at', t.resolved_at,
    'assigned_agent_id', t.assigned_agent_id,
    'current_department_id', t.current_department_id,
    'organization_id', t.organization_id,
    'escalation_token', t.escalation_token,
    'resolution_summary', t.resolution_summary,
    'ai_analysis', t.ai_analysis,
    'customers', CASE
      WHEN c.id IS NULL THEN NULL
      ELSE json_build_object(
        'id', c.id,
        'display_name', c.display_name,
        'full_name', c.full_name,
        'line_username', c.line_username,
        'organizations', CASE
          WHEN o.id IS NULL THEN NULL
          ELSE json_build_object('id', o.id, 'name', o.name)
        END
      )
    END,
    'assigned_agent', CASE
      WHEN a.id IS NULL THEN NULL
      ELSE json_build_object('id', a.id, 'display_name', a.full_name)
    END,
    'department_data', CASE
      WHEN d.id IS NULL THEN NULL
      ELSE json_build_object('id', d.id, 'name', d.name)
    END
  )
  INTO v_ticket
  FROM public.tickets t
  LEFT JOIN public.customers c ON c.id = t.customer_id
  LEFT JOIN public.organizations o ON o.id = c.organization_id
  LEFT JOIN public.profiles a ON a.id = t.assigned_agent_id
  LEFT JOIN public.departments d ON d.id = t.current_department_id
  WHERE t.id = p_ticket_id;

  -- Logs
  SELECT COALESCE(
    json_agg(
      json_build_object(
        'id', l.id,
        'created_at', l.created_at,
        'action_type', l.action_type,
        'to_status', l.to_status,
        'note', l.note,
        'performer_id', l.performer_id
      )
      ORDER BY l.created_at DESC
    ),
    '[]'::json
  )
  INTO v_logs
  FROM public.ticket_logs l
  WHERE l.ticket_id = p_ticket_id;

  -- Resolver profile (if resolved)
  SELECT l.performer_id INTO v_resolver_id
  FROM public.ticket_logs l
  WHERE l.ticket_id = p_ticket_id AND l.action_type = 'resolve'
  ORDER BY l.created_at DESC
  LIMIT 1;

  IF v_resolver_id IS NOT NULL THEN
    SELECT json_build_object('full_name', p.full_name, 'signature_url', p.signature_url)
    INTO v_resolver
    FROM public.profiles p
    WHERE p.id = v_resolver_id;
  END IF;

  -- Messages (ticket_id or active conversation_id)
  SELECT COALESCE(
    json_agg(
      json_build_object(
        'id', m.id,
        'conversation_id', m.conversation_id,
        'ticket_id', m.ticket_id,
        'sender_type', m.sender_type,
        'content', m.content,
        'media_path', m.media_path,
        'media_mime_type', m.media_mime_type,
        'message_type', m.message_type,
        'is_internal', m.is_internal,
        'created_at', m.created_at
      )
      ORDER BY m.created_at ASC
    ),
    '[]'::json
  )
  INTO v_messages
  FROM public.messages m
  WHERE m.ticket_id = p_ticket_id
     OR (v_conv_id IS NOT NULL AND m.conversation_id = v_conv_id);

  RETURN json_build_object(
    'ticket', v_ticket,
    'conversation_id', v_conv_id,
    'logs', v_logs,
    'messages', v_messages,
    'resolver_profile', v_resolver
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_ticket_detail_bundle(UUID) TO authenticated;
