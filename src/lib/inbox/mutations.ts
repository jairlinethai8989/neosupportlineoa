import {
  closeConversationAction,
  deleteMessageAction,
  pushAgentReplyToLineAction,
} from '@/app/actions/messageActions';
import { ticketService } from '@/lib/services/ticketService';
import { supabase } from '@/lib/supabase';
import { normalizeInboxTicket } from '@/lib/inbox/normalizers';
import { invalidateAllPreviewCaches } from '@/lib/reports/previewCache';
import type { InboxTicket } from '@/types/inbox';
import { compressImage } from '@/lib/utils/imageCompression';
import { broadcastPortalMessageFromClient } from '@/lib/portal/realtimeBroadcastClient';

export interface InboxDeleteMessageResult {
  success: boolean;
  error?: string;
}

export interface ResolveInboxTicketInput {
  ticketId: string;
  agentId?: string;
  resolutionSummary: string;
  module?: string;
  issueType?: string;
}

function requireNormalizedTicket(ticket: unknown, context: string): InboxTicket {
  const normalizedTicket = normalizeInboxTicket(ticket);
  if (!normalizedTicket) {
    throw new Error(`Invalid ticket payload returned from ${context}`);
  }
  return normalizedTicket;
}

export async function sendInboxAgentMessage(input: {
  conversationId: string;
  ticketId: string | null;
  staffId: string;
  content: string;
  messageType?: string;
  mediaMimeType?: string;
  isInternal?: boolean;
}) {
  const messageType = input.messageType || 'text';
  const isInternal = Boolean(input.isInternal);
  const baseMessage = {
    conversation_id: input.conversationId,
    ticket_id: input.ticketId,
    sender_type: 'agent',
    staff_id: input.staffId,
    content: messageType === 'text' ? input.content : `[${messageType.toUpperCase()} Attachment]`,
    message_type: messageType,
    is_internal: isInternal,
  };
  const messageWithMedia =
    messageType === 'text'
      ? baseMessage
      : {
          ...baseMessage,
          media_path: input.content,
          media_mime_type: input.mediaMimeType || null,
        };

  const messageSelectCols =
    'id, conversation_id, ticket_id, sender_type, content, media_path, media_mime_type, message_type, is_internal, created_at';

  let { data: insertedMessage, error: insertError } = await supabase
    .from('messages')
    .insert([messageWithMedia])
    .select(messageSelectCols)
    .single();

  if (
    insertError?.code === 'PGRST204' &&
    /media_mime_type/i.test(insertError.message || '') &&
    messageType !== 'text'
  ) {
    const retry = await supabase
      .from('messages')
      .insert([
        {
          ...baseMessage,
          media_path: input.content,
        },
      ])
      .select('id, conversation_id, ticket_id, sender_type, content, media_path, message_type, is_internal, created_at')
      .single();
    insertedMessage = retry.data ? { ...retry.data, media_mime_type: null } : null;
    insertError = retry.error;
  }

  if (
    insertError?.code === 'PGRST204' &&
    /media_path/i.test(insertError.message || '') &&
    messageType !== 'text'
  ) {
    // Legacy schema fallback: keep media URL in content when media_path column is unavailable.
    // This keeps image/file send working on environments where messages.media_path is not deployed yet.
    const retry = await supabase
      .from('messages')
      .insert([
        {
          ...baseMessage,
          content: input.content,
        },
      ])
      .select('id, conversation_id, ticket_id, sender_type, content, message_type, is_internal, created_at')
      .single();
    insertedMessage = retry.data
      ? { ...retry.data, media_path: input.content, media_mime_type: null }
      : null;
    insertError = retry.error;
  }

  if (insertError) {
    const detailSuffix = [
      insertError.code ? `code=${insertError.code}` : null,
      insertError.details || null,
      insertError.hint || null,
    ]
      .filter(Boolean)
      .join(' | ');
    throw new Error(
      detailSuffix ? `${insertError.message} (${detailSuffix})` : insertError.message
    );
  }

  if (!isInternal) {
    // Instant customer portal delivery (~150ms) via Realtime Broadcast (bypasses anon RLS)
    if (input.ticketId && insertedMessage) {
      void broadcastPortalMessageFromClient(input.ticketId, insertedMessage);
    }

    const { error: updateError } = await supabase
      .from('conversations')
      .update({ last_message_at: new Date().toISOString() })
      .eq('id', input.conversationId);

    if (updateError) {
      // Do not fail send flow when metadata timestamp update is blocked (e.g., RLS).
      console.warn('Inbox: last_message_at update skipped:', updateError);
    }
    void pushAgentReplyToLineAction(
      input.conversationId,
      input.ticketId,
      input.content,
      messageType
    ).catch((err) => {
      console.warn('Inbox: outbound LINE push skipped:', err);
    });
  }
  return { success: true as const };
}

export async function sendInboxSystemMessage(conversationId: string, content: string) {
  const { error } = await supabase.from('messages').insert([
    {
      conversation_id: conversationId,
      sender_type: 'system',
      content,
      message_type: 'text',
    },
  ]);
  if (error) {
    const detailSuffix = [error.code ? `code=${error.code}` : null, error.details || null, error.hint || null]
      .filter(Boolean)
      .join(' | ');
    throw new Error(detailSuffix ? `${error.message} (${detailSuffix})` : error.message);
  }
  invalidateAllPreviewCaches();
  return { success: true as const };
}

export async function closeInboxConversation(conversationId: string) {
  const result = await closeConversationAction(conversationId);
  invalidateAllPreviewCaches();
  return result;
}

export async function deleteInboxMessage(messageId: string): Promise<InboxDeleteMessageResult> {
  return deleteMessageAction(messageId);
}

export async function claimInboxTicket(ticketId: string, agentId?: string): Promise<InboxTicket> {
  const ticket = await ticketService.claimTicket(ticketId, agentId);
  invalidateAllPreviewCaches();
  return requireNormalizedTicket(ticket, 'claimInboxTicket');
}

export async function resolveInboxTicket(input: ResolveInboxTicketInput & { conversationId?: string }): Promise<InboxTicket> {
  const ticket = await ticketService.resolve(
    input.ticketId,
    input.agentId,
    input.resolutionSummary,
    input.module,
    input.issueType,
    input.conversationId
  );
  invalidateAllPreviewCaches();
  return requireNormalizedTicket(ticket, 'resolveInboxTicket');
}

export async function linkConversationToTicket(conversationId: string, ticketId: string) {
  const { data: duplicateActiveConversation, error: duplicateCheckError } = await supabase
    .from('conversations')
    .select('id')
    .eq('current_ticket_id', ticketId)
    .eq('status', 'active')
    .neq('id', conversationId)
    .limit(1)
    .maybeSingle();

  if (duplicateCheckError) throw duplicateCheckError;
  if (duplicateActiveConversation) {
    throw new Error('Ticket is already linked to another active conversation');
  }

  const { error } = await supabase
    .from('conversations')
    .update({ current_ticket_id: ticketId })
    .eq('id', conversationId);

  if (error) throw error;
  invalidateAllPreviewCaches();
}

export async function uploadInboxChatMedia(input: {
  file?: File;
  blob?: Blob;
  conversationId: string;
  ticketId: string | null;
  staffId: string;
  filePrefix?: string;
}) {
  let media = input.file || input.blob;
  if (!media) throw new Error('No media provided for upload');

  // Compress if it's an image
  if (media.type.startsWith('image/')) {
    try {
      media = await compressImage(media, { quality: 1.0 });
    } catch (err) {
      console.error('Image compression failed, uploading original:', err);
    }
  }

  const isImage = media.type.startsWith('image/') || media.type === 'image/webp';
  const fileExt = isImage ? 'webp' : (input.file ? input.file.name.split('.').pop() : 'bin');
  const fileName = `${input.filePrefix || 'inbox'}_${input.conversationId}_${Date.now()}.${fileExt}`;
  
  const { error: uploadError } = await supabase.storage
    .from('chat_media')
    .upload(fileName, media, { 
      contentType: media.type,
      upsert: true
    });

  if (uploadError) throw uploadError;

  const {
    data: { publicUrl },
  } = supabase.storage.from('chat_media').getPublicUrl(fileName);

  const messageType = (input.file?.type.startsWith('image/') || input.blob) ? 'image' : 'file';

  await sendInboxAgentMessage({
    conversationId: input.conversationId,
    ticketId: input.ticketId,
    staffId: input.staffId,
    content: publicUrl,
    messageType,
    mediaMimeType: input.file ? input.file.type : 'image/jpeg',
  });

  return publicUrl;
}
