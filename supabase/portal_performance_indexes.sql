-- ==============================================================================
-- Neo Support v2.2.2: Customer Portal Performance Indexes
-- Safe, Additive, Idempotent Migration (Zero Breaking Changes)
-- ==============================================================================
-- Run in Supabase SQL Editor to speed up customer ticket list, CSAT survey check,
-- customer profile lookup, and conversation resolution on /portal/*.
-- ==============================================================================

BEGIN;

-- 1. Customer active & past tickets lookup (ORDER BY created_at DESC)
CREATE INDEX IF NOT EXISTS idx_tickets_customer_created_at_desc
  ON public.tickets (customer_id, created_at DESC)
  WHERE customer_id IS NOT NULL;

-- 2. Customer resolved tickets lookup for pending CSAT survey check
CREATE INDEX IF NOT EXISTS idx_tickets_customer_status_resolved_at_desc
  ON public.tickets (customer_id, status, resolved_at DESC NULLS LAST)
  WHERE customer_id IS NOT NULL;

-- 3. Customer fallback conversation lookup (ORDER BY last_message_at DESC)
CREATE INDEX IF NOT EXISTS idx_conversations_customer_last_msg_desc
  ON public.conversations (customer_id, last_message_at DESC NULLS LAST)
  WHERE customer_id IS NOT NULL;

-- 4. Direct LINE user lookup when project_id is not explicitly filtered
CREATE INDEX IF NOT EXISTS idx_customers_line_user_id
  ON public.customers (line_user_id)
  WHERE line_user_id IS NOT NULL;

COMMIT;

ANALYZE public.tickets;
ANALYZE public.conversations;
ANALYZE public.customers;
