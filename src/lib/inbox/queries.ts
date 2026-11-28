import 'server-only';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import type { InboxConversation, InboxCustomer } from '@/types/inbox';

export const inboxConversationSelect = `
  id,
  status,
  last_message_at,
  customer_id,
  current_ticket_id,
  project_id,
  projects:project_id (id, name, code, primary_color),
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
  ticket_data:current_ticket_id (
    id,
    ticket_no,
    subject,
    status,
    organization_id,
    current_department_id,
    organizations:organization_id (id, name),
    departments:current_department_id (id, name)
  )
`;

export const inboxConversationSelectLegacy = `
  id,
  status,
  last_message_at,
  customer_id,
  current_ticket_id,
  project_id,
  projects:project_id (id, name, code, primary_color),
  customers (
    id,
    display_name,
    line_user_id,
    organization_id,
    department_id,
    position_id,
    organizations:organization_id (id, name),
    departments:department_id (id, name),
    positions:position_id (id, name)
  ),
  ticket_data:current_ticket_id (
    id,
    ticket_no,
    subject,
    status,
    organization_id,
    current_department_id,
    organizations:organization_id (id, name),
    departments:current_department_id (id, name)
  )
`;

export const inboxConversationSelectForList = `
  id,
  status,
  last_message_at,
  customer_id,
  current_ticket_id,
  project_id,
  projects:project_id (id, name, code, primary_color),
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
  ticket_data:current_ticket_id (
    id,
    ticket_no,
    subject,
    status,
    organization_id,
    organizations:organization_id (id, name)
  )
`;

export const inboxConversationSelectForListLegacy = `
  id,
  status,
  last_message_at,
  customer_id,
  current_ticket_id,
  project_id,
  projects:project_id (id, name, code, primary_color),
  customers (
    id,
    display_name,
    line_user_id,
    organization_id,
    department_id,
    position_id,
    organizations:organization_id (id, name),
    departments:department_id (id, name),
    positions:position_id (id, name)
  ),
  ticket_data:current_ticket_id (
    id,
    ticket_no,
    subject,
    status,
    organization_id,
    organizations:organization_id (id, name)
  )
`;

export const inboxConversationSelectMinimal = `
  id,
  status,
  last_message_at,
  customer_id,
  current_ticket_id,
  project_id
`;

let missingAvatarColumnCache = false;

export function isMissingAvatarColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const maybe = error as { code?: string; message?: string };
  const message = String(maybe.message || '').toLowerCase();
  return (
    (maybe.code === 'PGRST204' || maybe.code === '42703') &&
    (message.includes('avatar_url') || message.includes('column'))
  );
}

export async function runConversationQueryWithAvatarFallback<T>(
  runQuery: (
    selectClause: string
  ) => PromiseLike<{ data: T | null; error: unknown }> | { data: T | null; error: unknown },
  options?: { isList?: boolean }
): Promise<{ data: T | null; error: unknown }> {
  const selectPrimary = options?.isList
    ? missingAvatarColumnCache
      ? inboxConversationSelectForListLegacy
      : inboxConversationSelectForList
    : missingAvatarColumnCache
      ? inboxConversationSelectLegacy
      : inboxConversationSelect;

  const primary = await runQuery(selectPrimary);
  if (!primary.error) return primary;

  if (!missingAvatarColumnCache && isMissingAvatarColumnError(primary.error)) {
    missingAvatarColumnCache = true;
    const selectLegacy = options?.isList
      ? inboxConversationSelectForListLegacy
      : inboxConversationSelectLegacy;
    const legacy = await runQuery(selectLegacy);
    if (!legacy.error) return legacy;
  }

  console.warn('Primary inbox query failed, trying minimal select:', primary.error);
  const minimal = await runQuery(inboxConversationSelectMinimal);
  if (!minimal.error) return minimal;

  return primary;
}

export const inboxMessageSelect = `
  id,
  content,
  sender_type,
  staff_id,
  conversation_id,
  ticket_id,
  message_type,
  media_path,
  media_mime_type,
  is_internal,
  created_at
`;

export const inboxTicketSelectLegacy = `
  id,
  ticket_no,
  customer_id,
  subject,
  description,
  status,
  priority,
  sla_due_at,
  created_at,
  assigned_agent_id,
  module,
  issue_type,
  escalation_token
`;

export const inboxTicketSelect = `
  ${inboxTicketSelectLegacy},
  impact_level,
  impact_description,
  workgroup_category
`;

export const inboxProfileSelect = `
  id,
  role,
  permissions,
  quick_replies,
  resolution_templates
`;

type EnrichCustomerRow = {
  id: string;
  display_name: string | null;
  line_user_id: string | null;
  avatar_url?: string | null;
  organization_id?: string | null;
  department_id?: string | null;
  position_id?: string | null;
  organizations?: { id: string; name: string | null } | null;
  departments?: { id: string; name: string | null } | null;
  positions?: { id: string; name: string | null } | null;
};

type EnrichTicketRow = {
  id: string;
  ticket_no: string | null;
  subject: string | null;
  status: string | null;
  customer_id: string | null;
  organization_id?: string | null;
  current_department_id?: string | null;
  organizations?: { id: string; name: string | null } | null;
  departments?: { id: string; name: string | null } | null;
};

export async function enrichConversationsIfNeeded(
  conversations: InboxConversation[],
  dbClient: { from: typeof supabaseAdmin.from } = supabaseAdmin
): Promise<InboxConversation[]> {
  const needsCustomer = conversations.some((item) => item.customer_id && !item.customers);
  const needsTicket = conversations.some(
    (item) => item.current_ticket_id && !item.ticket_data
  );
  if (!needsCustomer && !needsTicket) return conversations;

  const customerIds = Array.from(
    new Set(
      conversations
        .map((item) => item.customer_id)
        .filter((id): id is string => Boolean(id))
    )
  );

  const ticketIds = Array.from(
    new Set(
      conversations
        .map((item) => item.current_ticket_id)
        .filter((id): id is string => Boolean(id))
    )
  );

  const [customerResult, ticketResult] = await Promise.all([
    customerIds.length
      ? (async () => {
          const primaryCustomer = await dbClient
            .from('customers')
            .select(`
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
            `)
            .in('id', customerIds);
          if (!primaryCustomer.error) return primaryCustomer;
          if (isMissingAvatarColumnError(primaryCustomer.error)) {
            return dbClient
              .from('customers')
              .select(`
                id,
                display_name,
                line_user_id,
                organization_id,
                department_id,
                position_id,
                organizations:organization_id (id, name),
                departments:department_id (id, name),
                positions:position_id (id, name)
              `)
              .in('id', customerIds);
          }
          return primaryCustomer;
        })()
      : Promise.resolve({ data: [], error: null }),
    ticketIds.length
      ? dbClient
          .from('tickets')
          .select(
            'id,ticket_no,subject,status,customer_id,organization_id,current_department_id,organizations:organization_id(id,name),departments:current_department_id(id,name)'
          )
          .in('id', ticketIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const customerMap = new Map<string, EnrichCustomerRow>();
  ((customerResult.data as Array<Record<string, unknown>> | null) || []).forEach((row) => {
    if (typeof row?.id === 'string') {
      customerMap.set(row.id, {
        id: row.id,
        display_name: typeof row.display_name === 'string' ? row.display_name : null,
        line_user_id: typeof row.line_user_id === 'string' ? row.line_user_id : null,
        organization_id: typeof row.organization_id === 'string' ? row.organization_id : null,
        department_id: typeof row.department_id === 'string' ? row.department_id : null,
        position_id: typeof row.position_id === 'string' ? row.position_id : null,
        organizations:
          row.organizations && typeof row.organizations === 'object'
            ? {
                id:
                  typeof (row.organizations as Record<string, unknown>).id === 'string'
                    ? ((row.organizations as Record<string, unknown>).id as string)
                    : '',
                name:
                  typeof (row.organizations as Record<string, unknown>).name === 'string'
                    ? ((row.organizations as Record<string, unknown>).name as string)
                    : null,
              }
            : null,
        departments:
          row.departments && typeof row.departments === 'object'
            ? {
                id:
                  typeof (row.departments as Record<string, unknown>).id === 'string'
                    ? ((row.departments as Record<string, unknown>).id as string)
                    : '',
                name:
                  typeof (row.departments as Record<string, unknown>).name === 'string'
                    ? ((row.departments as Record<string, unknown>).name as string)
                    : null,
              }
            : null,
        positions:
          row.positions && typeof row.positions === 'object'
            ? {
                id:
                  typeof (row.positions as Record<string, unknown>).id === 'string'
                    ? ((row.positions as Record<string, unknown>).id as string)
                    : '',
                name:
                  typeof (row.positions as Record<string, unknown>).name === 'string'
                    ? ((row.positions as Record<string, unknown>).name as string)
                    : null,
              }
            : null,
        avatar_url:
          typeof row.avatar_url === 'string'
            ? row.avatar_url
            : typeof (row.metadata as Record<string, unknown> | null)?.line_profile === 'object'
              ? (row.metadata as { line_profile?: { picture_url?: unknown } }).line_profile &&
                typeof (row.metadata as { line_profile?: { picture_url?: unknown } }).line_profile
                  ?.picture_url === 'string'
                ? ((row.metadata as { line_profile?: { picture_url?: string } }).line_profile
                    ?.picture_url || null)
                : null
              : null,
      });
    }
  });

  const ticketMap = new Map<string, EnrichTicketRow>();
  ((ticketResult.data as Array<Record<string, unknown>> | null) || []).forEach((row) => {
    if (typeof row?.id === 'string') {
      ticketMap.set(row.id, {
        id: row.id,
        ticket_no: typeof row.ticket_no === 'string' ? row.ticket_no : null,
        subject: typeof row.subject === 'string' ? row.subject : null,
        status: typeof row.status === 'string' ? row.status : null,
        customer_id: typeof row.customer_id === 'string' ? row.customer_id : null,
        organization_id: typeof row.organization_id === 'string' ? row.organization_id : null,
        current_department_id:
          typeof row.current_department_id === 'string' ? row.current_department_id : null,
        organizations:
          row.organizations && typeof row.organizations === 'object'
            ? {
                id:
                  typeof (row.organizations as Record<string, unknown>).id === 'string'
                    ? ((row.organizations as Record<string, unknown>).id as string)
                    : '',
                name:
                  typeof (row.organizations as Record<string, unknown>).name === 'string'
                    ? ((row.organizations as Record<string, unknown>).name as string)
                    : null,
              }
            : null,
        departments:
          row.departments && typeof row.departments === 'object'
            ? {
                id:
                  typeof (row.departments as Record<string, unknown>).id === 'string'
                    ? ((row.departments as Record<string, unknown>).id as string)
                    : '',
                name:
                  typeof (row.departments as Record<string, unknown>).name === 'string'
                    ? ((row.departments as Record<string, unknown>).name as string)
                    : null,
              }
            : null,
      });
    }
  });

  return conversations.map((conversation) => {
    const ticketFromMap = conversation.current_ticket_id
      ? ticketMap.get(conversation.current_ticket_id)
      : null;
    const customerFromMap = conversation.customer_id
      ? customerMap.get(conversation.customer_id)
      : ticketFromMap?.customer_id
        ? customerMap.get(ticketFromMap.customer_id)
        : null;

    return {
      ...conversation,
      customers:
        conversation.customers?.display_name || !customerFromMap
          ? ({
              ...conversation.customers,
              line_user_id:
                conversation.customers?.line_user_id || customerFromMap?.line_user_id || null,
              avatar_url:
                conversation.customers?.avatar_url || customerFromMap?.avatar_url || null,
              organization_id:
                ticketFromMap?.organization_id ||
                conversation.customers?.organization_id ||
                customerFromMap?.organization_id ||
                null,
              department_id:
                ticketFromMap?.current_department_id ||
                conversation.customers?.department_id ||
                customerFromMap?.department_id ||
                null,
              position_id:
                conversation.customers?.position_id || customerFromMap?.position_id || null,
              organizations:
                ticketFromMap?.organizations ||
                conversation.customers?.organizations ||
                customerFromMap?.organizations ||
                null,
              departments:
                ticketFromMap?.departments ||
                conversation.customers?.departments ||
                customerFromMap?.departments ||
                null,
              positions:
                conversation.customers?.positions || customerFromMap?.positions || null,
            } as InboxCustomer)
          : {
              id: customerFromMap.id,
              display_name: customerFromMap.display_name,
              line_user_id: customerFromMap.line_user_id,
              avatar_url:
                conversation.customers?.avatar_url || customerFromMap.avatar_url || null,
              organization_id:
                ticketFromMap?.organization_id || customerFromMap.organization_id || null,
              department_id:
                ticketFromMap?.current_department_id || customerFromMap.department_id || null,
              position_id: customerFromMap.position_id || null,
              organizations:
                ticketFromMap?.organizations || customerFromMap.organizations || null,
              departments: ticketFromMap?.departments || customerFromMap.departments || null,
              positions: customerFromMap.positions || null,
            },
      ticket_data:
        conversation.ticket_data?.ticket_no || !ticketFromMap
          ? conversation.ticket_data
            ? {
                ...conversation.ticket_data,
                organizations:
                  conversation.ticket_data.organizations ||
                  ticketFromMap?.organizations ||
                  null,
              }
            : null
          : {
              id: ticketFromMap.id,
              ticket_no: ticketFromMap.ticket_no,
              subject: ticketFromMap.subject,
              status: ticketFromMap.status,
              organizations: ticketFromMap.organizations || null,
            },
    };
  });
}
