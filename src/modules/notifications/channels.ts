/**
 * Client-safe Realtime Broadcast Channel & Event Contracts (NEO Support v3.0).
 * Keeps staff and hospital/LIFF traffic isolated per project/organization/ticket
 * without relying on table-wide postgres_changes RLS scans.
 */

export const STAFF_GLOBAL_CHANNEL = 'staff:global';
export const STAFF_NEW_TICKETS_LEGACY_CHANNEL = 'staff-new-tickets';

export function getStaffProjectChannel(projectId: string): string {
  return `staff:project:${projectId}`;
}

export function getPortalTicketChannel(ticketId: string): string {
  return `portal-ticket-live-${ticketId}`;
}

export function getPortalCustomerChannel(customerId: string): string {
  return `portal-customer-live-${customerId}`;
}

export function getPortalOrganizationChannel(organizationId: string): string {
  return `portal:org:${organizationId}`;
}

export type StaffBroadcastEventType =
  | 'new_ticket'
  | 'customer_message'
  | 'ticket_updated'
  | 'handoff_updated';

export interface StaffNewTicketEventPayload {
  id: string;
  ticket_no: string;
  subject: string;
  status: string;
  project_id?: string | null;
  organization_id?: string | null;
  organization_name?: string | null;
  customer_name?: string | null;
  created_at: string;
}

export interface StaffCustomerMessageEventPayload {
  id: string;
  ticket_id: string;
  ticket_no?: string | null;
  ticket_status?: string | null;
  conversation_id?: string | null;
  project_id?: string | null;
  assigned_agent_id?: string | null;
  customer_name?: string | null;
  content: string;
  message_type: string;
  created_at: string;
}

export interface StaffTicketUpdatedEventPayload {
  id: string;
  ticket_no?: string | null;
  status: string;
  previous_status?: string | null;
  project_id?: string | null;
  assigned_agent_id?: string | null;
  target_agent_id?: string | null;
  note?: string | null;
  updated_at: string;
}

/**
 * Resolves the target staff broadcast channels for a project-scoped event.
 * Always includes `staff:global` (for Super Admins viewing All Projects)
 * plus the project-specific topic when projectId is present.
 */
export function resolveStaffBroadcastTopics(
  projectId: string | null | undefined,
  includeLegacyNewTickets = false
): string[] {
  const topics = new Set<string>([STAFF_GLOBAL_CHANNEL]);
  if (projectId) {
    topics.add(getStaffProjectChannel(projectId));
  }
  if (includeLegacyNewTickets) {
    topics.add(STAFF_NEW_TICKETS_LEGACY_CHANNEL);
  }
  return Array.from(topics);
}
