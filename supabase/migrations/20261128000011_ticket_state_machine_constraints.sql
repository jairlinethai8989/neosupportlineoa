-- ============================================================================
-- NEO Support v3.0 (Phase 3): Atomic Ticket State Machine Transition RPC
-- Performs ticket status update, conversation closure (when entering terminal/
-- handoff states), and ticket_logs audit insert inside ONE Postgres transaction.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.transition_ticket_status_atomic(
  p_ticket_id uuid,
  p_actor_id uuid,
  p_target_status text,
  p_note text DEFAULT NULL,
  p_escalation_token text DEFAULT NULL,
  p_close_active_conversation boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prev_status text;
  v_updated public.tickets%ROWTYPE;
BEGIN
  SELECT status INTO v_prev_status
  FROM public.tickets
  WHERE id = p_ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ticket not found: %', p_ticket_id;
  END IF;

  UPDATE public.tickets
  SET status = p_target_status,
      escalation_token = COALESCE(p_escalation_token, escalation_token),
      resolved_at = CASE WHEN p_target_status IN ('Resolved', 'Closed') THEN COALESCE(resolved_at, now()) ELSE resolved_at END,
      updated_at = now()
  WHERE id = p_ticket_id
  RETURNING * INTO v_updated;

  IF p_close_active_conversation THEN
    UPDATE public.conversations
    SET status = 'closed',
        current_ticket_id = NULL
    WHERE current_ticket_id = p_ticket_id
      AND status = 'active';
  END IF;

  INSERT INTO public.ticket_logs (
    ticket_id,
    action_type,
    from_status,
    to_status,
    performer_id,
    note
  ) VALUES (
    p_ticket_id,
    'status_change',
    v_prev_status,
    p_target_status,
    p_actor_id,
    COALESCE(NULLIF(trim(p_note), ''), format('Status changed to %s', p_target_status))
  );

  RETURN jsonb_build_object(
    'previous_status', v_prev_status,
    'ticket', to_jsonb(v_updated)
  );
END;
$$;
