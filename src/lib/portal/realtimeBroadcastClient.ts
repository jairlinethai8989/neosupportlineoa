import { supabase } from '@/lib/supabase';

/**
 * Client-side helper used by authenticated Staff UI (/inbox, /tickets/[id])
 * to immediately notify the customer portal via Supabase Realtime Broadcast (REST)
 * right after inserting a non-internal message, delivering messages in ~150ms.
 */
export async function broadcastPortalMessageFromClient(
  ticketId: string | null | undefined,
  message: {
    id: string;
    ticket_id?: string | null;
    conversation_id?: string | null;
    sender_type: string;
    content: string;
    media_path?: string | null;
    media_mime_type?: string | null;
    message_type?: string | null;
    is_internal?: boolean;
    created_at: string;
  }
) {
  if (!ticketId || message.is_internal) return;
  try {
    const channel = supabase.channel(`portal-ticket-live-${ticketId}`);
    try {
      await channel.httpSend('new_message', message, { timeout: 4000 });
    } finally {
      void supabase.removeChannel(channel).catch(() => {});
    }
  } catch (err) {
    console.warn('[PortalBroadcastClient] Broadcast skipped:', err);
  }
}
