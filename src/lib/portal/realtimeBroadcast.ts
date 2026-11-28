import { supabaseAdmin } from '@/lib/supabaseAdmin';

export function getPortalTicketChannelName(ticketId: string): string {
  return `portal-ticket-live-${ticketId}`;
}

export function getPortalCustomerChannelName(customerId: string): string {
  return `portal-customer-live-${customerId}`;
}

export interface PortalBroadcastMessagePayload {
  id: string;
  ticket_id: string | null;
  conversation_id: string | null;
  sender_type: string;
  content: string;
  media_path?: string | null;
  media_mime_type?: string | null;
  message_type?: string | null;
  is_internal?: boolean;
  created_at: string;
}

export interface PortalBroadcastTicketStatusPayload {
  ticketId: string;
  status: string;
  assigned_agent_id?: string | null;
  resolution_summary?: string | null;
  updated_at?: string;
}

/**
 * Sends an instant Realtime Broadcast event from server code via Supabase REST API.
 * Does NOT depend on Postgres anon RLS, so customer LIFF browsers receive agent replies
 * and status changes in ~100-200ms while keeping strict RLS intact.
 */
async function sendServerBroadcast(topic: string, event: string, payload: Record<string, unknown>) {
  try {
    const channel = supabaseAdmin.channel(topic);
    try {
      await channel.httpSend(event, payload, { timeout: 4000 });
    } finally {
      void supabaseAdmin.removeChannel(channel).catch(() => {});
    }
  } catch (err) {
    console.warn(`[PortalBroadcast] Failed to broadcast ${event} on ${topic}:`, err);
  }
}

export async function broadcastPortalNewMessageServer(
  ticketId: string | null | undefined,
  message: PortalBroadcastMessagePayload
) {
  if (!ticketId || message.is_internal) return;
  await sendServerBroadcast(
    getPortalTicketChannelName(ticketId),
    'new_message',
    message as unknown as Record<string, unknown>
  );
}

export async function broadcastPortalMessageUnsentServer(
  ticketId: string | null | undefined,
  messageId: string
) {
  if (!ticketId || !messageId) return;
  await sendServerBroadcast(getPortalTicketChannelName(ticketId), 'message_unsent', {
    id: messageId,
    content: '[ข้อความถูกยกเลิก]',
    message_type: 'unsent',
  });
}

export const STAFF_NEW_TICKETS_CHANNEL = 'staff-new-tickets';

export interface StaffNewTicketBroadcastPayload {
  id: string;
  ticket_no: string;
  subject: string;
  status: string;
  project_id?: string | null;
  organization_name?: string | null;
  customer_name?: string | null;
  created_at: string;
}

export async function broadcastStaffNewTicketServer(payload: StaffNewTicketBroadcastPayload) {
  await sendServerBroadcast(
    STAFF_NEW_TICKETS_CHANNEL,
    'new_ticket',
    payload as unknown as Record<string, unknown>
  );
}

export async function broadcastPortalTicketStatusServer(input: {
  ticketId: string;
  customerId?: string | null;
  status: string;
  assigned_agent_id?: string | null;
  resolution_summary?: string | null;
}) {
  const payload: PortalBroadcastTicketStatusPayload = {
    ticketId: input.ticketId,
    status: input.status,
    assigned_agent_id: input.assigned_agent_id,
    resolution_summary: input.resolution_summary,
    updated_at: new Date().toISOString(),
  };

  const tasks: Promise<void>[] = [
    sendServerBroadcast(
      getPortalTicketChannelName(input.ticketId),
      'ticket_status',
      payload as unknown as Record<string, unknown>
    ),
  ];

  if (input.customerId) {
    tasks.push(
      sendServerBroadcast(
        getPortalCustomerChannelName(input.customerId),
        'ticket_status',
        payload as unknown as Record<string, unknown>
      )
    );
  }

  await Promise.allSettled(tasks);
}
