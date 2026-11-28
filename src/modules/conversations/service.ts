import 'server-only';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  normalizeInboxConversation,
  normalizeInboxConversations,
  normalizeInboxMessages,
  normalizeInboxTicket,
} from '@/lib/inbox/normalizers';
import { enrichConversationsIfNeeded } from '@/lib/inbox/queries';
import { isMissingTriageColumnError } from '@/lib/tickets/triage';
import {
  requireAgentOrAdmin,
  requireProjectAccess,
  requireStaffContext,
} from '@/modules/shared/auth';
import { invalidateProjectCaches } from '@/modules/shared/cache';
import { parseInput, uuidSchema } from '@/modules/shared/validation';
import type { InboxConversation, InboxMessage, InboxTicket } from '@/types/inbox';
import {
  getInboxThreadSchema,
  linkConversationTicketSchema,
  listInboxConversationsSchema,
  type GetInboxThreadInput,
  type LinkConversationTicketInput,
  type ListInboxConversationsInput,
} from './schemas';

const INBOX_CONVERSATION_SELECT = `
  id,
  customer_id,
  project_id,
  status,
  is_active,
  current_ticket_id,
  last_message_at,
  customers (
    id,
    display_name,
    line_user_id,
    avatar_url,
    organization_id,
    department_id,
    position_id,
    organizations:organization_id (id, name),
    departments:department_id (id, name),
    positions:position_id (id, name)
  ),
  ticket_data:tickets!conversations_current_ticket_id_fkey (
    id,
    ticket_no,
    subject,
    status,
    customer_id,
    organization_id,
    current_department_id,
    organizations:organization_id (id, name),
    departments:current_department_id (id, name)
  )
`;

const INBOX_MESSAGE_SELECT = `
  id,
  conversation_id,
  ticket_id,
  sender_type,
  content,
  media_path,
  media_mime_type,
  message_type,
  is_internal,
  created_at,
  staff_id,
  customer_id,
  staff:profiles!staff_id (id, full_name, avatar_url)
`;

const INBOX_TICKET_SELECT_LEGACY = `
  id,
  ticket_no,
  subject,
  description,
  status,
  priority,
  assigned_agent_id,
  escalation_token,
  sla_due_at,
  created_at,
  resolved_at,
  customer_id,
  project_id,
  organization_id,
  organizations:organization_id (id, name)
`;

const INBOX_TICKET_SELECT = `
  ${INBOX_TICKET_SELECT_LEGACY},
  impact_level,
  impact_description,
  workgroup_category
`;

let missingInboxTriageCache = false;

/**
 * Server-first paginated inbox conversations list with strict project scoping.
 */
export async function listInboxConversationsServer(rawInput: ListInboxConversationsInput): Promise<{
  data: InboxConversation[];
  hasNext: boolean;
  nextCursor: { lastMessageAt: string; id: string } | null;
}> {
  const input = parseInput(listInboxConversationsSchema, rawInput);
  const { scope } = await requireStaffContext();

  let effectiveProjectIds: string[] | null = null;
  if (input.projectIds && input.projectIds.length > 0) {
    effectiveProjectIds = scope.isAdmin
      ? input.projectIds
      : input.projectIds.filter((pid) => scope.projectIds.includes(pid));
  } else if (!scope.isAdmin) {
    effectiveProjectIds = scope.projectIds;
  }

  if (Array.isArray(effectiveProjectIds) && effectiveProjectIds.length === 0) {
    return { data: [], hasNext: false, nextCursor: null };
  }

  const pageSize = input.pageSize;
  const searchTerm = input.search;
  let customerIdsForSearch: string[] | null = null;

  if (searchTerm) {
    let custSearchQuery = supabaseAdmin
      .from('customers')
      .select('id')
      .or(`display_name.ilike.%${searchTerm}%,full_name.ilike.%${searchTerm}%`)
      .limit(100);
    if (effectiveProjectIds && effectiveProjectIds.length > 0) {
      custSearchQuery = custSearchQuery.in('project_id', effectiveProjectIds);
    }
    const { data: matchedCustomers } = await custSearchQuery;
    customerIdsForSearch = (matchedCustomers || []).map((c) => String(c.id));
    if (customerIdsForSearch.length === 0) {
      return { data: [], hasNext: false, nextCursor: null };
    }
  }

  let query = supabaseAdmin
    .from('conversations')
    .select(INBOX_CONVERSATION_SELECT)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .order('id', { ascending: false });

  if (effectiveProjectIds && effectiveProjectIds.length > 0) {
    query = query.in('project_id', effectiveProjectIds);
  }

  if (input.filter === 'active') {
    query = query.or('status.eq.active,is_active.eq.true');
  } else if (input.filter === 'tickets') {
    query = query.not('current_ticket_id', 'is', null);
  } else {
    query = query.or('status.eq.active,is_active.eq.true,current_ticket_id.not.is.null');
  }

  if (customerIdsForSearch && customerIdsForSearch.length > 0) {
    query = query.in('customer_id', customerIdsForSearch);
  }

  if (input.cursor?.lastMessageAt && input.cursor?.id) {
    query = query
      .or(
        `last_message_at.lt.${input.cursor.lastMessageAt},and(last_message_at.eq.${input.cursor.lastMessageAt},id.lt.${input.cursor.id})`
      )
      .limit(pageSize + 1);
  } else {
    const from = (input.page - 1) * pageSize;
    const to = from + pageSize;
    query = query.range(from, to);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(`Failed to list inbox conversations: ${error.message}`);
  }

  const rows = Array.isArray(data) ? data : [];
  const normalized = await enrichConversationsIfNeeded(
    normalizeInboxConversations(rows.slice(0, pageSize)),
    supabaseAdmin as unknown as Parameters<typeof enrichConversationsIfNeeded>[1]
  );
  const hasNext = rows.length > pageSize;
  const lastRow = normalized[normalized.length - 1];

  return {
    data: normalized,
    hasNext,
    nextCursor:
      hasNext && lastRow?.last_message_at
        ? { lastMessageAt: lastRow.last_message_at, id: lastRow.id }
        : null,
  };
}

export async function getInboxConversationByIdServer(
  rawId: string
): Promise<InboxConversation | null> {
  const id = parseInput(uuidSchema, rawId);
  const { userId } = await requireStaffContext();

  const { data, error } = await supabaseAdmin
    .from('conversations')
    .select(INBOX_CONVERSATION_SELECT)
    .eq('id', id)
    .maybeSingle();

  if (error || !data) return null;
  const projectId = (data as { project_id?: string | null }).project_id || null;
  await requireProjectAccess(userId, projectId);

  const normalized = normalizeInboxConversation(data);
  if (!normalized) return null;
  const enriched = await enrichConversationsIfNeeded(
    [normalized],
    supabaseAdmin as unknown as Parameters<typeof enrichConversationsIfNeeded>[1]
  );
  return enriched[0] || normalized;
}

export async function getInboxConversationByTicketIdServer(
  rawTicketId: string
): Promise<InboxConversation | null> {
  const ticketId = parseInput(uuidSchema, rawTicketId);
  const { userId } = await requireStaffContext();

  const { data: rpcId, error: rpcErr } = await supabaseAdmin.rpc(
    'get_conversation_id_by_ticket_id',
    { p_ticket_id: ticketId }
  );

  if (!rpcErr && typeof rpcId === 'string' && rpcId) {
    return getInboxConversationByIdServer(rpcId);
  }

  const { data: direct } = await supabaseAdmin
    .from('conversations')
    .select(INBOX_CONVERSATION_SELECT)
    .eq('current_ticket_id', ticketId)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();

  if (direct) {
    await requireProjectAccess(userId, (direct as { project_id?: string | null }).project_id || null);
    return normalizeInboxConversation(direct);
  }

  const { data: msgRow } = await supabaseAdmin
    .from('messages')
    .select('conversation_id')
    .eq('ticket_id', ticketId)
    .not('conversation_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (msgRow?.conversation_id) {
    return getInboxConversationByIdServer(String(msgRow.conversation_id));
  }

  return null;
}

async function fetchInboxTicketByIdInternal(ticketId: string): Promise<InboxTicket | null> {
  const selectClause = missingInboxTriageCache ? INBOX_TICKET_SELECT_LEGACY : INBOX_TICKET_SELECT;
  let primary = await supabaseAdmin
    .from('tickets')
    .select(selectClause)
    .eq('id', ticketId)
    .maybeSingle();

  if (primary.error && !missingInboxTriageCache && isMissingTriageColumnError(primary.error)) {
    missingInboxTriageCache = true;
    primary = await supabaseAdmin
      .from('tickets')
      .select(INBOX_TICKET_SELECT_LEGACY)
      .eq('id', ticketId)
      .maybeSingle();
  }

  if (primary.error || !primary.data) return null;
  return normalizeInboxTicket(primary.data);
}

/**
 * Single-trip Inbox Thread bundle (messages + active ticket) via supabaseAdmin.
 */
export async function getInboxThreadServer(rawInput: GetInboxThreadInput): Promise<{
  messages: InboxMessage[];
  ticket: InboxTicket | null;
}> {
  const input = parseInput(getInboxThreadSchema, rawInput);
  const { userId } = await requireStaffContext();

  const before = input.beforeCreatedAt || '9999-12-31T23:59:59.999Z';

  const [convRes, msgsRes, ticketRes] = await Promise.all([
    supabaseAdmin
      .from('conversations')
      .select('id, project_id, current_ticket_id')
      .eq('id', input.conversationId)
      .maybeSingle(),
    supabaseAdmin
      .from('messages')
      .select(INBOX_MESSAGE_SELECT)
      .eq('conversation_id', input.conversationId)
      .lt('created_at', before)
      .order('created_at', { ascending: false })
      .limit(input.limit),
    input.ticketId
      ? fetchInboxTicketByIdInternal(input.ticketId)
      : Promise.resolve(null),
  ]);

  if (convRes.data) {
    await requireProjectAccess(
      userId,
      (convRes.data as { project_id?: string | null }).project_id || null
    );
  }

  if (msgsRes.error) {
    throw new Error(`Failed to fetch messages: ${msgsRes.error.message}`);
  }

  const messages = normalizeInboxMessages((msgsRes.data || []).reverse());

  let ticket = ticketRes;
  if (!ticket && !input.beforeCreatedAt) {
    const resolvedTicketId =
      (convRes.data as { current_ticket_id?: string | null } | null)?.current_ticket_id ||
      [...messages].reverse().find((m) => m.ticket_id)?.ticket_id ||
      null;
    if (resolvedTicketId) {
      ticket = await fetchInboxTicketByIdInternal(resolvedTicketId);
    }
  }

  return { messages, ticket };
}

export async function listInboxMessagesPageServer(
  rawInput: GetInboxThreadInput
): Promise<InboxMessage[]> {
  const { messages } = await getInboxThreadServer(rawInput);
  return messages;
}

export async function linkConversationToTicketServer(
  rawInput: LinkConversationTicketInput
): Promise<void> {
  const input = parseInput(linkConversationTicketSchema, rawInput);
  await requireAgentOrAdmin();

  const { data: conv } = await supabaseAdmin
    .from('conversations')
    .select('project_id')
    .eq('id', input.conversationId)
    .maybeSingle();

  const { error } = await supabaseAdmin
    .from('conversations')
    .update({ current_ticket_id: input.ticketId })
    .eq('id', input.conversationId);

  if (error) {
    throw new Error(`Failed to link conversation to ticket: ${error.message}`);
  }

  invalidateProjectCaches({
    projectId: (conv as { project_id?: string | null } | null)?.project_id || null,
    ticketId: input.ticketId,
  });
}

/**
 * Replaces direct browser `ticket_handoffs` query in TicketSidebar.tsx.
 */
export async function getActiveTicketHandoffServer(rawTicketId: string): Promise<{
  secure_pin: string;
  token: string;
  expires_at: string;
} | null> {
  const ticketId = parseInput(uuidSchema, rawTicketId);
  await requireStaffContext();

  const { data } = await supabaseAdmin
    .from('ticket_handoffs')
    .select('secure_pin, token, expires_at')
    .eq('ticket_id', ticketId)
    .in('status', ['Active', 'Claimed'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return (data as { secure_pin: string; token: string; expires_at: string } | null) || null;
}

/**
 * Replaces direct browser `profiles` query in TicketSidebar.tsx (Transfer modal).
 */
export async function listStaffTransferTargetsServer(): Promise<
  Array<{ id: string; full_name: string }>
> {
  await requireStaffContext();

  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('id, full_name')
    .order('full_name', { ascending: true });

  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    full_name: String(row.full_name || row.id),
  }));
}

/**
 * Resolves the active conversation ID for a ticket (by ticket_id first, then active customer session).
 * Replaces direct browser `conversations` lookups in Ticket Detail page.
 */
export async function resolveActiveConversationForTicketServer(
  rawTicketId: string,
  rawCustomerId: string | null
): Promise<string | null> {
  const ticketId = parseInput(uuidSchema, rawTicketId);
  await requireStaffContext();

  const isActiveStatus = (status: string | null | undefined) => {
    const normalized = String(status || '').trim().toLowerCase();
    return normalized === 'active' || normalized === 'open' || normalized === 'in_progress' || normalized === 'in progress';
  };

  const { data: convByTicket } = await supabaseAdmin
    .from('conversations')
    .select('id, status')
    .eq('current_ticket_id', ticketId)
    .maybeSingle();

  if (convByTicket && isActiveStatus(convByTicket.status)) {
    return convByTicket.id;
  }

  if (!rawCustomerId) return null;

  const { data: convByCustomer } = await supabaseAdmin
    .from('conversations')
    .select('id, status')
    .eq('customer_id', rawCustomerId)
    .eq('status', 'active')
    .maybeSingle();

  if (convByCustomer && isActiveStatus(convByCustomer.status)) {
    return convByCustomer.id;
  }

  return null;
}

/**
 * Updates the signed-in staff user's personal quick replies and resolution templates.
 * Replaces direct browser `profiles` update in useInboxProfileSettings.ts.
 */
export async function updateMyProfileQuickRepliesServer(input: {
  quickReplies?: string[];
  resolutionTemplates?: string[];
}): Promise<void> {
  const { userId } = await requireStaffContext();
  const payload: Record<string, unknown> = {};

  if (Array.isArray(input.quickReplies)) {
    payload.quick_replies = input.quickReplies.slice(0, 100);
  }
  if (Array.isArray(input.resolutionTemplates)) {
    payload.resolution_templates = input.resolutionTemplates.slice(0, 100);
  }

  if (Object.keys(payload).length === 0) return;

  const { error } = await supabaseAdmin
    .from('profiles')
    .update(payload)
    .eq('id', userId);

  if (error) {
    throw new Error(error.message);
  }
}
