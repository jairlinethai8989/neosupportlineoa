import type {
  InboxAgent,
  InboxCompanySettings,
  InboxConversation,
  InboxCustomer,
  InboxMessage,
  InboxTicket,
} from '@/types/inbox';

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function asPermissions(value: unknown): Partial<Record<string, string>> | null {
  if (!isRecord(value)) return null;

  return Object.fromEntries(
    Object.entries(value).filter(([, permission]) => typeof permission === 'string')
  ) as Partial<Record<string, string>>;
}

export function normalizeInboxCustomer(value: unknown): InboxCustomer | null {
  if (!isRecord(value)) return null;

  const metadata = isRecord(value.metadata) ? value.metadata : null;
  const lineProfile = metadata && isRecord(metadata.line_profile) ? metadata.line_profile : null;
  const avatarFromMetadata = lineProfile ? asString(lineProfile.picture_url) : null;
  const displayNameFromMetadata = lineProfile ? asString(lineProfile.display_name) : null;

  const organizations = isRecord(value.organizations)
    ? { id: asString(value.organizations.id) || '', name: asString(value.organizations.name) }
    : null;
  const departments = isRecord(value.departments)
    ? { id: asString(value.departments.id) || '', name: asString(value.departments.name) }
    : null;
  const positions = isRecord(value.positions)
    ? { id: asString(value.positions.id) || '', name: asString(value.positions.name) }
    : null;

  const rawDisplayName = asString(value.display_name);
  const displayName = !rawDisplayName || rawDisplayName.toLowerCase() === 'line user'
    ? displayNameFromMetadata || rawDisplayName
    : rawDisplayName;

  return {
    id: asString(value.id) || '',
    display_name: displayName,
    line_user_id: asString(value.line_user_id),
    avatar_url: asString(value.avatar_url) || avatarFromMetadata,
    organization_id: asString(value.organization_id),
    department_id: asString(value.department_id),
    position_id: asString(value.position_id),
    organizations,
    departments,
    positions,
  };
}

function isFallbackInboxCustomerName(name: string | null | undefined) {
  if (!name) return true;

  const normalizedName = name.trim().toLowerCase();
  return normalizedName === 'line user';
}

function mergeInboxCustomerSources(
  primaryCustomer: InboxCustomer | null,
  fallbackCustomer: InboxCustomer | null
): InboxCustomer | null {
  if (!primaryCustomer) return fallbackCustomer;
  if (!fallbackCustomer) return primaryCustomer;

  return {
    id: primaryCustomer.id || fallbackCustomer.id,
    display_name:
      !isFallbackInboxCustomerName(primaryCustomer.display_name)
        ? primaryCustomer.display_name
        : fallbackCustomer.display_name || primaryCustomer.display_name,
    line_user_id: primaryCustomer.line_user_id || fallbackCustomer.line_user_id,
    avatar_url: primaryCustomer.avatar_url || fallbackCustomer.avatar_url,
    organization_id: primaryCustomer.organization_id || fallbackCustomer.organization_id,
    department_id: primaryCustomer.department_id || fallbackCustomer.department_id,
    position_id: primaryCustomer.position_id || fallbackCustomer.position_id,
    organizations: primaryCustomer.organizations || fallbackCustomer.organizations,
    departments: primaryCustomer.departments || fallbackCustomer.departments,
    positions: primaryCustomer.positions || fallbackCustomer.positions,
  };
}

export function normalizeInboxConversation(value: unknown): InboxConversation | null {
  if (!isRecord(value)) return null;

  const conversationCustomer = normalizeInboxCustomer(value.customers);
  const ticketData = isRecord(value.ticket_data) ? value.ticket_data : null;
  const ticketCustomer = ticketData ? normalizeInboxCustomer(ticketData.customers) : null;
  const projectData = isRecord(value.projects) ? value.projects : null;

  return {
    id: asString(value.id) || '',
    status: asString(value.status),
    last_message_at: asString(value.last_message_at),
    customer_id: asString(value.customer_id),
    current_ticket_id: asString(value.current_ticket_id),
    project_id: asString(value.project_id),
    projects: projectData
      ? {
          id: asString(projectData.id) || '',
          name: asString(projectData.name),
          code: asString(projectData.code),
          primary_color: asString(projectData.primary_color),
        }
      : null,
    is_active: asBoolean(value.is_active),
    customers: mergeInboxCustomerSources(conversationCustomer, ticketCustomer),
    ticket_data: ticketData ? {
      id: asString(ticketData.id) || '',
      ticket_no: asString(ticketData.ticket_no),
      subject: asString(ticketData.subject),
      status: asString(ticketData.status),
      organizations: isRecord(ticketData.organizations)
        ? { id: asString(ticketData.organizations.id) || '', name: asString(ticketData.organizations.name) }
        : null,
    } : null,
  };
}

export function normalizeInboxConversations(values: unknown[]): InboxConversation[] {
  return values
    .map((value) => normalizeInboxConversation(value))
    .filter((value): value is InboxConversation => Boolean(value?.id));
}

export function normalizeInboxMessage(value: unknown): InboxMessage | null {
  if (!isRecord(value)) return null;

  return {
    id: asString(value.id) || '',
    content: asString(value.content),
    sender_type: asString(value.sender_type),
    staff_id: asString(value.staff_id),
    conversation_id: asString(value.conversation_id) || '',
    ticket_id: asString(value.ticket_id),
    message_type: asString(value.message_type),
    media_path: asString(value.media_path),
    media_mime_type: asString(value.media_mime_type),
    is_internal: Boolean(value.is_internal),
    created_at: asString(value.created_at) || new Date(0).toISOString(),
  };
}

export function normalizeInboxMessages(values: unknown[]): InboxMessage[] {
  return values
    .map((value) => normalizeInboxMessage(value))
    .filter((value): value is InboxMessage => Boolean(value?.id));
}

export function normalizeInboxTicket(value: unknown): InboxTicket | null {
  if (!isRecord(value)) return null;

  return {
    id: asString(value.id) || '',
    ticket_no: asString(value.ticket_no),
    customer_id: asString(value.customer_id),
    subject: asString(value.subject),
    description: asString(value.description),
    status: asString(value.status),
    priority: asString(value.priority),
    impact_level: value.impact_level === 'major' ? 'major' : value.impact_level === 'minor' ? 'minor' : null,
    impact_description: asString(value.impact_description),
    workgroup_category: asString(value.workgroup_category),
    sla_due_at: asString(value.sla_due_at),
    created_at: asString(value.created_at),
    assigned_agent_id: asString(value.assigned_agent_id),
    module: asString(value.module),
    issue_type: asString(value.issue_type),
    escalation_token: asString(value.escalation_token),
  };
}

export function normalizeInboxAgent(value: unknown, fallbackId?: string): InboxAgent | null {
  if (!isRecord(value)) {
    return fallbackId ? { id: fallbackId } : null;
  }

  const id = asString(value.id) || fallbackId || '';
  if (!id) return null;

  return {
    id,
    role: asString(value.role),
    permissions: asPermissions(value.permissions),
    quick_replies: asStringArray(value.quick_replies),
    resolution_templates: asStringArray(value.resolution_templates),
  };
}

export function normalizeInboxCompanySettings(value: unknown): InboxCompanySettings {
  if (!isRecord(value)) {
    return { modules: [], issue_types: [] };
  }

  return {
    modules: asStringArray(value.modules),
    issue_types: asStringArray(value.issue_types),
  };
}
