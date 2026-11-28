import 'server-only';
import {
  getPortalCustomerChannel,
  getPortalOrganizationChannel,
  getPortalTicketChannel,
  resolveStaffBroadcastTopics,
  type StaffCustomerMessageEventPayload,
  type StaffNewTicketEventPayload,
  type StaffTicketUpdatedEventPayload,
} from './channels';
import { enqueueOutboxEvents, type OutboxEnqueueInput } from './outbox';
import type { PortalBroadcastMessagePayload } from '@/lib/portal/realtimeBroadcast';

/**
 * Dispatches a new-ticket notification via Transactional Outbox + Next.js after():
 * - Scoped Realtime Broadcasts (`staff:project:{projectId}`, `staff:global`, and legacy `staff-new-tickets`)
 * - Optional LINE Staff Group text alert (persisted with retry on transient LINE API errors)
 */
export async function dispatchNewTicketNotification(input: {
  ticket: StaffNewTicketEventPayload;
  lineStaffGroupMessage?: string | null;
}): Promise<void> {
  const topics = resolveStaffBroadcastTopics(input.ticket.project_id, true);
  const events: OutboxEnqueueInput[] = topics.map((topic) => ({
    eventType: 'realtime.broadcast',
    projectId: input.ticket.project_id ?? null,
    dedupeKey: `new_ticket:${input.ticket.id}:${topic}`,
    payload: {
      topic,
      event: 'new_ticket',
      data: input.ticket as unknown as Record<string, unknown>,
    },
    maxAttempts: 3,
  }));

  if (input.ticket.organization_id) {
    events.push({
      eventType: 'realtime.broadcast',
      projectId: input.ticket.project_id ?? null,
      dedupeKey: `portal_org_new_ticket:${input.ticket.id}`,
      payload: {
        topic: getPortalOrganizationChannel(input.ticket.organization_id),
        event: 'ticket_status',
        data: {
          ticketId: input.ticket.id,
          status: input.ticket.status,
          updated_at: input.ticket.created_at,
        },
      },
      maxAttempts: 2,
    });
  }

  if (input.lineStaffGroupMessage) {
    events.push({
      eventType: 'line.staff_group',
      projectId: input.ticket.project_id ?? null,
      dedupeKey: `line_new_ticket:${input.ticket.id}`,
      payload: { message: input.lineStaffGroupMessage },
      maxAttempts: 5,
    });
  }

  await enqueueOutboxEvents(events);
}

/**
 * Dispatches a customer follow-up message notification to staff (including when
 * the ticket status is preserved as Pending or Escalated per Decision 2A).
 */
export async function dispatchCustomerMessageNotification(input: {
  message: StaffCustomerMessageEventPayload;
  lineStaffGroupMessage?: string | null;
}): Promise<void> {
  const topics = resolveStaffBroadcastTopics(input.message.project_id, false);
  const events: OutboxEnqueueInput[] = topics.map((topic) => ({
    eventType: 'realtime.broadcast',
    projectId: input.message.project_id ?? null,
    dedupeKey: `cust_msg:${input.message.id}:${topic}`,
    payload: {
      topic,
      event: 'customer_message',
      data: input.message as unknown as Record<string, unknown>,
    },
    maxAttempts: 3,
  }));

  if (input.lineStaffGroupMessage) {
    events.push({
      eventType: 'line.staff_group',
      projectId: input.message.project_id ?? null,
      dedupeKey: `line_cust_msg:${input.message.id}`,
      payload: { message: input.lineStaffGroupMessage },
      maxAttempts: 5,
    });
  }

  await enqueueOutboxEvents(events);
}

/**
 * Dispatches a staff-facing ticket status / handoff update (e.g. external developer
 * returning Fix Completed via Magic Link, transfer to another agent, or status transition).
 */
export async function dispatchStaffTicketUpdatedNotification(input: {
  update: StaffTicketUpdatedEventPayload;
  event?: 'ticket_updated' | 'handoff_updated';
  lineStaffGroupMessage?: string | null;
  dedupeSuffix?: string;
}): Promise<void> {
  const eventName = input.event ?? 'ticket_updated';
  const suffix = input.dedupeSuffix || `${input.update.status}:${input.update.updated_at}`;
  const topics = resolveStaffBroadcastTopics(input.update.project_id, false);

  const events: OutboxEnqueueInput[] = topics.map((topic) => ({
    eventType: 'realtime.broadcast',
    projectId: input.update.project_id ?? null,
    dedupeKey: `${eventName}:${input.update.id}:${suffix}:${topic}`,
    payload: {
      topic,
      event: eventName,
      data: input.update as unknown as Record<string, unknown>,
    },
    maxAttempts: 3,
  }));

  if (input.lineStaffGroupMessage) {
    events.push({
      eventType: 'line.staff_group',
      projectId: input.update.project_id ?? null,
      dedupeKey: `line_${eventName}:${input.update.id}:${suffix}`,
      payload: { message: input.lineStaffGroupMessage },
      maxAttempts: 5,
    });
  }

  await enqueueOutboxEvents(events);
}

/**
 * Dispatches a portal-facing ticket status change to the ticket channel,
 * the reporting customer's channel, and (Decision 1B) the hospital organization channel.
 */
export async function dispatchPortalTicketStatus(input: {
  ticketId: string;
  customerId?: string | null;
  organizationId?: string | null;
  projectId?: string | null;
  status: string;
  assigned_agent_id?: string | null;
  resolution_summary?: string | null;
}): Promise<void> {
  const updatedAt = new Date().toISOString();
  const payloadData: Record<string, unknown> = {
    ticketId: input.ticketId,
    status: input.status,
    assigned_agent_id: input.assigned_agent_id ?? null,
    resolution_summary: input.resolution_summary ?? null,
    updated_at: updatedAt,
  };

  const topics = [getPortalTicketChannel(input.ticketId)];
  if (input.customerId) topics.push(getPortalCustomerChannel(input.customerId));
  if (input.organizationId) topics.push(getPortalOrganizationChannel(input.organizationId));

  await enqueueOutboxEvents(
    topics.map((topic) => ({
      eventType: 'realtime.broadcast' as const,
      projectId: input.projectId ?? null,
      payload: {
        topic,
        event: 'ticket_status',
        data: payloadData,
      },
      maxAttempts: 2,
    }))
  );
}

/**
 * Dispatches an instant portal new-message broadcast via Next.js after() + Outbox.
 */
export async function dispatchPortalNewMessage(
  ticketId: string | null | undefined,
  message: PortalBroadcastMessagePayload,
  projectId?: string | null
): Promise<void> {
  if (!ticketId || message.is_internal) return;
  await enqueueOutboxEvents([
    {
      eventType: 'realtime.broadcast',
      projectId: projectId ?? null,
      dedupeKey: message.id ? `portal_msg:${message.id}` : null,
      payload: {
        topic: getPortalTicketChannel(ticketId),
        event: 'new_message',
        data: message as unknown as Record<string, unknown>,
      },
      maxAttempts: 2,
    },
  ]);
}

/**
 * Dispatches a portal message-unsent broadcast via Next.js after() + Outbox.
 */
export async function dispatchPortalMessageUnsent(
  ticketId: string | null | undefined,
  messageId: string,
  projectId?: string | null
): Promise<void> {
  if (!ticketId || !messageId) return;
  await enqueueOutboxEvents([
    {
      eventType: 'realtime.broadcast',
      projectId: projectId ?? null,
      dedupeKey: `portal_unsent:${messageId}`,
      payload: {
        topic: getPortalTicketChannel(ticketId),
        event: 'message_unsent',
        data: {
          id: messageId,
          content: '[ข้อความถูกยกเลิก]',
          message_type: 'unsent',
        },
      },
      maxAttempts: 2,
    },
  ]);
}
