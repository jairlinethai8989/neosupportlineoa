export const TICKET_STATUSES = [
  'New',
  'In Progress',
  'Escalated',
  'Pending',
  'Fix Completed',
  'Resolved',
  'Closed',
] as const;

export type TicketStatus = (typeof TICKET_STATUSES)[number];

const STATUS_LOOKUP = new Map<string, TicketStatus>(
  TICKET_STATUSES.map((status) => [status.toLowerCase(), status])
);

export function normalizeTicketStatus(raw: string | null | undefined): TicketStatus | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'assigned' || trimmed === 'open') return 'In Progress';
  return STATUS_LOOKUP.get(trimmed) ?? null;
}

/**
 * Approved v3.0 Ticket Handoff State Machine transitions.
 * Guarantees consistent handoff workflow across Claim, Transfer, Escalate,
 * Pending, External Magic-Link Fix Completed, Reject Rework, and Resolve.
 */
export const TICKET_ALLOWED_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  New: ['In Progress', 'Escalated', 'Pending', 'Resolved'],
  'In Progress': ['In Progress', 'Escalated', 'Pending', 'Fix Completed', 'Resolved'],
  Escalated: ['In Progress', 'Pending', 'Fix Completed', 'Resolved'],
  Pending: ['In Progress', 'Escalated', 'Fix Completed', 'Resolved'],
  'Fix Completed': ['In Progress', 'Resolved'],
  Resolved: ['In Progress', 'Closed'],
  Closed: ['In Progress'],
};

export function canTransitionTicketStatus(
  from: TicketStatus | string | null | undefined,
  to: TicketStatus | string | null | undefined
): boolean {
  const fromNorm = normalizeTicketStatus(from);
  const toNorm = normalizeTicketStatus(to);
  if (!fromNorm || !toNorm) return false;
  return TICKET_ALLOWED_TRANSITIONS[fromNorm].includes(toNorm);
}

/**
 * Approved Business Rule (Decision 2A):
 * When a customer sends a follow-up message or attachment while a ticket is
 * in `Pending` or `Escalated`, preserve the ticket status (so active Magic Links
 * and handoff workflows remain intact), ingest the message into the timeline,
 * and notify the assigned staff member.
 */
export function shouldPreserveStatusOnCustomerReply(
  status: string | null | undefined
): boolean {
  const normalized = normalizeTicketStatus(status);
  return normalized === 'Pending' || normalized === 'Escalated';
}

/**
 * Approved Business Rule (Decision 1B):
 * Users belonging to the same hospital/organization (10-20 users per hospital)
 * can view shared hospital tickets inside LIFF Portal to prevent duplicate reports.
 */
export const LIFF_PORTAL_VISIBILITY_SCOPE = 'organization' as const;

export function canCustomerViewPortalTicket(params: {
  viewerCustomerId: string;
  viewerOrganizationId?: string | null;
  ticketCustomerId?: string | null;
  ticketOrganizationId?: string | null;
}): boolean {
  if (params.ticketCustomerId && params.ticketCustomerId === params.viewerCustomerId) {
    return true;
  }
  if (
    params.viewerOrganizationId &&
    params.ticketOrganizationId &&
    params.viewerOrganizationId === params.ticketOrganizationId
  ) {
    return true;
  }
  return false;
}
