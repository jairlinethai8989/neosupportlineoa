'use server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { invalidateAllLiveCaches } from '@/lib/cache/liveCache';
import { invalidateAllPreviewCaches } from '@/lib/reports/previewCache';
import {
  dispatchPortalMessageUnsent,
  dispatchPortalNewMessage,
} from '@/modules/notifications/service';

/**
 * Syncs an agent reply to the customer's LIFF Portal via Supabase Realtime Broadcast
 * when the caller did not have an explicit ticketId.
 *
 * Outbound LINE pushMessage on routine chat replies is intentionally disabled to save
 * LINE OA message quota — customers receive replies in real time (~150ms) inside LIFF Portal,
 * while LINE push notifications are reserved for ticket resolution / CSAT (ticketActions.ts).
 */
async function syncAgentReplyToPortalInternal(
  conversationId: string,
  ticketId: string | null,
  content: string,
  messageType: string
) {
  try {
    if (ticketId) {
      // Callers with an explicit ticketId already broadcast directly to the portal channel.
      return true;
    }

    const { data: conversation } = await supabaseAdmin
      .from('conversations')
      .select('current_ticket_id')
      .eq('id', conversationId)
      .maybeSingle();

    const resolvedTicketId = conversation?.current_ticket_id || null;
    if (!resolvedTicketId) return false;

    await dispatchPortalNewMessage(resolvedTicketId, {
      id: `sync_${Date.now()}`,
      ticket_id: resolvedTicketId,
      conversation_id: conversationId,
      sender_type: 'agent',
      content: messageType === 'text' ? content : `[${messageType.toUpperCase()} Attachment]`,
      media_path: messageType !== 'text' ? content : null,
      message_type: messageType,
      is_internal: false,
      created_at: new Date().toISOString(),
    });
    return true;
  } catch (err) {
    console.error('[PortalSync] Failed to sync agent reply to portal:', err);
    return false;
  }
}

export async function pushAgentReplyToLineAction(
  conversationId: string,
  ticketId: string | null,
  content: string,
  messageType: string = 'text'
) {
  const user = await getSessionUser();
  await verifyAgentRole(user.id);
  return syncAgentReplyToPortalInternal(conversationId, ticketId, content, messageType);
}

async function getSessionUser() {
  const cookieStore = await cookies();
  const supabaseAuth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll(); },
      },
    }
  );
  
  const { data: { user }, error } = await supabaseAuth.auth.getUser();
  if (error || !user) throw new Error('Unauthorized Access. Invalid Session.');
  return user;
}

async function verifyAgentRole(userId: string) {
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .single();

  if (!profile || !['Agent', 'Administrator'].includes(profile.role)) {
    throw new Error('Unauthorized: Agent role required');
  }
  return profile.role;
}

export async function sendAgentMessageAction(
  conversationId: string | null, 
  ticketId: string | null, 
  content: string, 
  messageType: string = 'text',
  mediaMimeType?: string,
  isInternal: boolean = false
) {
  const user = await getSessionUser();
  await verifyAgentRole(user.id);

  const { data: insertedMsg, error: dbError } = await supabaseAdmin
    .from('messages')
    .insert([{
      conversation_id: conversationId,
      ticket_id: ticketId,
      sender_type: 'agent',
      staff_id: user.id,
      content: messageType === 'text' ? content : `[${messageType.toUpperCase()} Attachment]`,
      message_type: messageType,
      media_path: messageType !== 'text' ? content : null,
      media_mime_type: mediaMimeType || null,
      is_internal: isInternal,
    }])
    .select('id, conversation_id, ticket_id, sender_type, content, media_path, media_mime_type, message_type, is_internal, created_at')
    .single();
  
  if (dbError) throw new Error(dbError.message);

  if (!isInternal) {
    if (insertedMsg && ticketId) {
      await dispatchPortalNewMessage(ticketId, insertedMsg);
    }

    if (conversationId) {
      await supabaseAdmin.from('conversations').update({
        last_message_at: new Date().toISOString()
      }).eq('id', conversationId);

      if (!ticketId) {
        await syncAgentReplyToPortalInternal(conversationId, ticketId, content, messageType);
      }
    }
  }

  return insertedMsg;
}

export async function sendSystemMessageAction(
  conversationId: string, 
  content: string
) {
  const user = await getSessionUser();
  await verifyAgentRole(user.id);

  const { error: dbError } = await supabaseAdmin.from('messages').insert([{
    conversation_id: conversationId,
    sender_type: 'system',
    content: content,
    message_type: 'text'
  }]);
  
  if (dbError) throw new Error(dbError.message);
}

export async function closeConversationAction(conversationId: string) {
  const user = await getSessionUser();
  await verifyAgentRole(user.id);

  await supabaseAdmin.from('conversations')
    .update({ status: 'closed', current_ticket_id: null })
    .eq('id', conversationId);
  
  await supabaseAdmin.from('messages').insert([{
    conversation_id: conversationId,
    sender_type: 'system',
    content: '[SYSTEM] จบการสนทนาโดยเจ้าหน้าที่',
    message_type: 'text'
  }]);
  invalidateAllLiveCaches();
  invalidateAllPreviewCaches();
}

export async function deleteMessageAction(messageId: string) {
  try {
    const user = await getSessionUser();
    await verifyAgentRole(user.id);

    // Get message details
    const { data: message, error: fetchError } = await supabaseAdmin
      .from('messages')
      .select('staff_id, sender_type, ticket_id')
      .eq('id', messageId)
      .single();

    if (fetchError || !message) {
      return { success: false, error: 'Message not found' };
    }
    
    // Authorization check
    const { data: profile } = await supabaseAdmin.from('profiles').select('role').eq('id', user.id).single();
    const isAdmin = profile?.role === 'Administrator';
    
    if (message.staff_id !== user.id && !isAdmin) {
      return { success: false, error: 'Unauthorized: You can only unsend your own messages.' };
    }

    // Process unsending (soft delete)
    const { error: dbError } = await supabaseAdmin
      .from('messages')
      .update({ 
        message_type: 'unsent',
        content: '[ข้อความถูกยกเลิก]'
      })
      .eq('id', messageId);
      
    if (dbError) {
      return { success: false, error: dbError.message };
    }

    if (message.ticket_id) {
      await dispatchPortalMessageUnsent(message.ticket_id, messageId);
    }

    invalidateAllLiveCaches();
    invalidateAllPreviewCaches();
    return { success: true };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Server Error';
    console.error('Delete Action Error:', err);
    return { success: false, error: message };
  }
}
