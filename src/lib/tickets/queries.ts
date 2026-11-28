import { supabase } from '@/lib/supabase';
import { normalizeTicketWorkspaceTicket } from '@/lib/tickets/normalizers';

export const ticketWorkspaceConversationSelect = `
  id,
  customer_id,
  current_ticket_id,
  status,
  last_message_at
`;

export const ticketWorkspaceTicketSelectLegacy = `
  id,
  ticket_no,
  customer_id,
  subject,
  description,
  status,
  priority,
  created_at,
  module,
  issue_type,
  organizations!tickets_organization_id_fkey (id, name),
  customers!tickets_customer_id_fkey (id, display_name),
  assigned_agent:profiles!assigned_agent_id (id, display_name:full_name, theme_color)
`;

export const ticketWorkspaceTicketSelect = `
  ${ticketWorkspaceTicketSelectLegacy},
  impact_level,
  impact_description,
  workgroup_category
`;

export const ticketWorkspaceTicketDetailSelectLegacy = `
  id,
  ticket_no,
  customer_id,
  subject,
  status,
  priority,
  created_at,
  module,
  issue_type,
  organization_id,
  current_department_id,
  organizations!tickets_organization_id_fkey (id, name),
  customers!tickets_customer_id_fkey (id, display_name),
  assigned_agent:profiles!assigned_agent_id (id, display_name:full_name, theme_color)
`;

export const ticketWorkspaceTicketDetailSelect = `
  ${ticketWorkspaceTicketDetailSelectLegacy},
  impact_level,
  impact_description,
  workgroup_category
`;

export async function getTicketWorkspaceUser() {
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error) throw error;
  return user;
}

export function requireTicketWorkspaceTicket(ticket: unknown, context: string) {
  const normalized = normalizeTicketWorkspaceTicket(ticket);
  if (!normalized) {
    throw new Error(`Invalid ticket payload returned from ${context}`);
  }
  return normalized;
}
