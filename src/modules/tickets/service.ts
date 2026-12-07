import 'server-only';
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { calculateSlaDeadline } from '@/lib/utils/slaUtils';
import { isMissingTriageColumnError } from '@/lib/tickets/triage';
import {
  normalizeTicketWorkspaceConversations,
  normalizeTicketWorkspaceTicket,
  normalizeTicketWorkspaceTickets,
} from '@/lib/tickets/normalizers';
import {
  requireAgentOrAdmin,
  requireProjectAccess,
  requireStaffContext,
} from '@/modules/shared/auth';
import {
  canTransitionTicketStatus,
  normalizeTicketStatus,
  type TicketStatus,
} from '@/modules/shared/businessRules';
import { invalidateProjectCaches } from '@/modules/shared/cache';
import { InvalidTransitionError, NotFoundError } from '@/modules/shared/errors';
import { parseInput, uuidSchema } from '@/modules/shared/validation';
import {
  dispatchNewTicketNotification,
  dispatchPortalTicketStatus,
  dispatchStaffTicketUpdatedNotification,
} from '@/modules/notifications/service';
import type {
  TicketWorkspaceConversation,
  TicketWorkspaceTicket,
} from '@/types/tickets';
import {
  createInternalTicketSchema,
  listWorkspaceTicketsSchema,
  transitionTicketSchema,
  updateTicketFieldSchema,
  type CreateInternalTicketInput,
  type ListWorkspaceTicketsInput,
  type TransitionTicketInput,
  type UpdateTicketFieldInput,
} from './schemas';
import { generateTicketNumberServer } from './ticketNumbering.server';

const WORKSPACE_TICKET_SELECT_LEGACY = `
  id,
  ticket_no,
  customer_id,
  subject,
  description,
  status,
  priority,
  created_at,
  resolved_at,
  module,
  issue_type,
  project_id,
  organizations!tickets_organization_id_fkey (id, name),
  customers!tickets_customer_id_fkey (id, display_name),
  assigned_agent:profiles!assigned_agent_id (id, display_name:full_name, theme_color)
`;

const WORKSPACE_TICKET_SELECT = `
  ${WORKSPACE_TICKET_SELECT_LEGACY},
  impact_level,
  impact_description,
  workgroup_category
`;

const DETAIL_TICKET_SELECT = `
  *,
  customers (id, display_name, line_user_id, organization_id, organizations (name)),
  organizations!tickets_organization_id_fkey (id, name),
  assigned_agent:profiles!assigned_agent_id (id, full_name, avatar_url, department, role),
  departments:departments!current_department_id (id, name)
`;

const DETAIL_LOG_SELECT = `
  *,
  performer:profiles!performer_id (id, full_name, avatar_url, role),
  to_user:profiles!to_user_id (id, full_name)
`;

const DETAIL_MESSAGE_SELECT = `
  *,
  staff:profiles!staff_id (id, full_name, avatar_url),
  customers (id, display_name, avatar_url)
`;

let missingTriageColumnCache = false;

async function createHandoffRecordServer(
  ticketId: string,
  status: 'Escalated' | 'Pending',
  agentId: string,
  escalationToken?: string | null,
  expiresInHours = 72
) {
  const tokenToUse = escalationToken?.trim() || crypto.randomUUID();
  const securePin = Math.floor(1000 + Math.random() * 9000).toString();
  const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000).toISOString();

  await supabaseAdmin
    .from('ticket_handoffs')
    .update({ status: 'Expired', updated_at: new Date().toISOString() })
    .eq('ticket_id', ticketId)
    .in('status', ['Active', 'Claimed']);

  const { error } = await supabaseAdmin.from('ticket_handoffs').insert([
    {
      ticket_id: ticketId,
      handoff_type: status,
      token: tokenToUse,
      secure_pin: securePin,
      status: 'Active',
      created_by: agentId,
      expires_at: expiresAt,
    },
  ]);

  if (error) {
    console.error('[TicketsModule] Error inserting handoff record:', error);
  }
  return { token: tokenToUse, pin: securePin };
}

/**
 * Central Ticket Handoff State Machine transition (Phase 3).
 * Validates staff role, project scope, and legal transition before executing
 * atomically via `transition_ticket_status_atomic` (with graceful fallback).
 */
export async function transitionTicketStatus(rawInput: TransitionTicketInput) {
  const input = parseInput(transitionTicketSchema, rawInput);
  const { userId } = await requireAgentOrAdmin();

  const { data: existing, error: fetchError } = await supabaseAdmin
    .from('tickets')
    .select('id, ticket_no, status, project_id, customer_id, organization_id, assigned_agent_id, escalation_token')
    .eq('id', input.ticketId)
    .maybeSingle();

  if (fetchError || !existing) {
    throw new NotFoundError('Ticket not found');
  }

  const projectId = (existing as { project_id?: string | null }).project_id || null;
  await requireProjectAccess(userId, projectId);

  const currentStatus = normalizeTicketStatus(existing.status) ?? 'New';
  const targetStatus: TicketStatus = input.targetStatus;

  if (currentStatus !== targetStatus && !canTransitionTicketStatus(currentStatus, targetStatus)) {
    throw new InvalidTransitionError(currentStatus, targetStatus);
  }

  let handoffInfo: { token: string; pin: string } | null = null;
  if (targetStatus === 'Escalated' || targetStatus === 'Pending') {
    handoffInfo = await createHandoffRecordServer(
      input.ticketId,
      targetStatus,
      userId,
      input.escalationToken,
      input.expiresInHours
    );
  }

  const tokenToPersist = handoffInfo?.token || input.escalationToken?.trim() || null;
  const shouldCloseConv = ['Resolved', 'Escalated', 'Pending', 'Closed'].includes(targetStatus);

  let updatedTicket: Record<string, unknown> | null = null;

  const rpcRes = await supabaseAdmin.rpc('transition_ticket_status_atomic', {
    p_ticket_id: input.ticketId,
    p_actor_id: userId,
    p_target_status: targetStatus,
    p_note: input.note?.trim() || null,
    p_escalation_token: tokenToPersist,
    p_close_active_conversation: shouldCloseConv,
  });

  if (!rpcRes.error && rpcRes.data) {
    const payload = rpcRes.data as { ticket?: Record<string, unknown> };
    updatedTicket = payload.ticket || null;
  } else {
    // Graceful fallback if migration 20261128000011 has not yet been applied
    const updatePayload: Record<string, unknown> = {
      status: targetStatus,
      updated_at: new Date().toISOString(),
    };
    if (tokenToPersist) updatePayload.escalation_token = tokenToPersist;

    const { data: fallbackTicket, error: updateError } = await supabaseAdmin
      .from('tickets')
      .update(updatePayload)
      .eq('id', input.ticketId)
      .select('*')
      .single();

    if (updateError) throw new Error(updateError.message);
    updatedTicket = fallbackTicket as Record<string, unknown>;

    if (shouldCloseConv) {
      await supabaseAdmin
        .from('conversations')
        .update({ status: 'closed', current_ticket_id: null })
        .eq('current_ticket_id', input.ticketId)
        .eq('status', 'active');
    }

    await supabaseAdmin.from('ticket_logs').insert([
      {
        ticket_id: input.ticketId,
        action_type: 'status_change',
        from_status: currentStatus,
        to_status: targetStatus,
        performer_id: userId,
        note: input.note?.trim() || `Status changed to ${targetStatus}`,
      },
    ]);
  }

  await Promise.all([
    dispatchPortalTicketStatus({
      ticketId: input.ticketId,
      customerId: (existing as { customer_id?: string | null }).customer_id || null,
      organizationId: (existing as { organization_id?: string | null }).organization_id || null,
      projectId,
      status: targetStatus,
      assigned_agent_id: (existing as { assigned_agent_id?: string | null }).assigned_agent_id || null,
    }),
    dispatchStaffTicketUpdatedNotification({
      event: 'ticket_updated',
      update: {
        id: input.ticketId,
        ticket_no: (existing as { ticket_no?: string | null }).ticket_no || null,
        status: targetStatus,
        previous_status: currentStatus,
        project_id: projectId,
        assigned_agent_id: (existing as { assigned_agent_id?: string | null }).assigned_agent_id || null,
        note: input.note?.trim() || null,
        updated_at: new Date().toISOString(),
      },
    }),
  ]);

  invalidateProjectCaches({
    projectId,
    ticketId: input.ticketId,
    organizationId: (existing as { organization_id?: string | null }).organization_id || null,
  });

  return {
    ...(updatedTicket || existing),
    escalation_token: handoffInfo?.token || tokenToPersist || existing.escalation_token,
    escalation_pin: handoffInfo?.pin,
  };
}

/**
 * Updates a whitelisted metadata field (priority, department, module) server-side
 * with role/project checks, audit logging, and scoped cache invalidation.
 */
export async function updateTicketMetadataField(rawInput: UpdateTicketFieldInput) {
  const input = parseInput(updateTicketFieldSchema, rawInput);
  const { userId } = await requireAgentOrAdmin();

  const { data: existing, error: fetchError } = await supabaseAdmin
    .from('tickets')
    .select('id, ticket_no, status, project_id, organization_id, assigned_agent_id')
    .eq('id', input.ticketId)
    .maybeSingle();

  if (fetchError || !existing) {
    throw new NotFoundError('Ticket not found');
  }

  const projectId = (existing as { project_id?: string | null }).project_id || null;
  await requireProjectAccess(userId, projectId);

  const dbField = input.field === 'department' ? 'current_department_id' : input.field;
  const cleanValue = input.value.trim() || null;

  const { data: updated, error: updateError } = await supabaseAdmin
    .from('tickets')
    .update({
      [dbField]: cleanValue,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.ticketId)
    .select('*')
    .single();

  if (updateError) {
    throw new Error(updateError.message);
  }

  await supabaseAdmin.from('ticket_logs').insert([
    {
      ticket_id: input.ticketId,
      action_type: 'update',
      performer_id: userId,
      note: `Updated ${input.field} to ${cleanValue || '-'}`,
    },
  ]);

  await dispatchStaffTicketUpdatedNotification({
    event: 'ticket_updated',
    update: {
      id: input.ticketId,
      ticket_no: (existing as { ticket_no?: string | null }).ticket_no || null,
      status: String(existing.status || 'In Progress'),
      project_id: projectId,
      assigned_agent_id: (existing as { assigned_agent_id?: string | null }).assigned_agent_id || null,
      note: `Updated ${input.field}`,
      updated_at: new Date().toISOString(),
    },
  });

  invalidateProjectCaches({
    projectId,
    ticketId: input.ticketId,
    organizationId: (existing as { organization_id?: string | null }).organization_id || null,
  });

  return updated;
}

/**
 * Server-first Internal Ticket creation for /tickets/new (replaces 9 browser DB calls).
 */
export async function createInternalTicket(rawInput: CreateInternalTicketInput) {
  const input = parseInput(createInternalTicketSchema, rawInput);
  const { userId } = await requireAgentOrAdmin();
  const effectiveProjectId = input.projectId || null;

  await requireProjectAccess(userId, effectiveProjectId);

  const [staffRes, projectRes, orgRes] = await Promise.all([
    supabaseAdmin
      .from('profiles')
      .select('id, full_name')
      .eq('id', userId)
      .maybeSingle(),
    effectiveProjectId
      ? supabaseAdmin
          .from('projects')
          .select('id, code, name')
          .eq('id', effectiveProjectId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabaseAdmin
      .from('organizations')
      .select('id, name')
      .eq('id', input.organizationId)
      .maybeSingle(),
  ]);

  const staffName = staffRes.data?.full_name || 'Internal Staff';
  const orgName = orgRes.data?.name || 'หน่วยงาน';

  // Resolve or create internal staff reporter record in customers table
  const staffCustomerKey = effectiveProjectId
    ? `STAFF_INTERNAL_${userId}_${effectiveProjectId.slice(0, 8)}`
    : `STAFF_INTERNAL_${userId}`;

  let customerLookup = supabaseAdmin
    .from('customers')
    .select('id')
    .eq('line_user_id', staffCustomerKey);
  if (effectiveProjectId) {
    customerLookup = customerLookup.eq('project_id', effectiveProjectId);
  }
  const { data: existingCust } = await customerLookup.limit(1).maybeSingle();

  let staffCustomerId: string | null = existingCust?.id || null;
  if (!staffCustomerId) {
    const customerInsert: Record<string, unknown> = {
      line_user_id: staffCustomerKey,
      display_name: `${staffName} (Internal)`,
      full_name: staffName,
      organization_id: input.organizationId,
    };
    if (effectiveProjectId) {
      customerInsert.project_id = effectiveProjectId;
    }
    const { data: newCust } = await supabaseAdmin
      .from('customers')
      .insert([customerInsert])
      .select('id')
      .single();
    staffCustomerId = newCust?.id || null;
  }

  const now = new Date();
  const ticketNo = await generateTicketNumberServer({
    projectId: effectiveProjectId,
    organizationId: input.organizationId,
    projectCodeHint: projectRes.data?.code || null,
    nowMs: now.getTime(),
  });

  let slaDueAt: string | null = null;
  try {
    let slaQuery = supabaseAdmin
      .from('sla_rules')
      .select('response_time_minutes, resolution_time_minutes, project_id')
      .eq('priority', input.priority);
    if (effectiveProjectId) {
      slaQuery = slaQuery.or(`project_id.is.null,project_id.eq.${effectiveProjectId}`);
    }
    const { data: slaRules } = await slaQuery;
    const rule =
      (slaRules || []).find((r) => r.project_id === effectiveProjectId) ||
      (slaRules || [])[0] ||
      null;
    if (rule) {
      const duration = rule.resolution_time_minutes || rule.response_time_minutes || 60;
      slaDueAt = calculateSlaDeadline(now, duration).toISOString();
    }
  } catch (err) {
    console.warn('[TicketsModule] SLA calculation skipped:', err);
  }

  const basePayload: Record<string, unknown> = {
    ticket_no: ticketNo,
    customer_id: staffCustomerId,
    organization_id: input.organizationId,
    subject: `[Private] ${input.subject}`,
    description: input.description || input.subject,
    status: 'New',
    priority: input.priority,
    assigned_agent_id: userId,
    source: 'Internal',
    sla_due_at: slaDueAt,
    ...(effectiveProjectId ? { project_id: effectiveProjectId } : {}),
  };

  const enrichedPayload: Record<string, unknown> = {
    ...basePayload,
    impact_level: input.impactLevel,
    workgroup_category: input.workgroupCategory,
    impact_description: input.impactDescription?.trim() || null,
  };

  let insertResult = await supabaseAdmin
    .from('tickets')
    .insert([enrichedPayload])
    .select('*')
    .single();

  if (insertResult.error && isMissingTriageColumnError(insertResult.error)) {
    insertResult = await supabaseAdmin
      .from('tickets')
      .insert([basePayload])
      .select('*')
      .single();
  }

  if (insertResult.error || !insertResult.data) {
    throw new Error(`สร้างใบงานไม่สำเร็จ: ${insertResult.error?.message || 'Unknown error'}`);
  }

  const createdTicket = insertResult.data as Record<string, unknown> & { id: string };

  const attachmentUrls = input.attachmentUrls || [];
  const logNote =
    attachmentUrls.length > 0
      ? `Internal Ticket created with ${attachmentUrls.length} attachments.\nURLs: ${attachmentUrls.join('\n')}`
      : `Internal Ticket created by ${staffName}`;

  const postTasks: Promise<unknown>[] = [
    Promise.resolve(
      supabaseAdmin.from('ticket_logs').insert([
        {
          ticket_id: createdTicket.id,
          action_type: 'create',
          performer_id: userId,
          note: logNote,
        },
      ])
    ),
  ];

  if (attachmentUrls.length > 0) {
    postTasks.push(
      Promise.resolve(
        supabaseAdmin.from('messages').insert(
          attachmentUrls.map((url) => ({
            ticket_id: createdTicket.id,
            sender_type: 'system',
            content: url,
            message_type: 'image',
          }))
        )
      )
    );
  }

  await Promise.all(postTasks);

  await dispatchNewTicketNotification({
    ticket: {
      id: createdTicket.id,
      ticket_no: ticketNo,
      subject: `[Private] ${input.subject}`,
      status: 'New',
      project_id: effectiveProjectId,
      organization_id: input.organizationId,
      organization_name: orgName,
      customer_name: staffName,
      created_at: now.toISOString(),
    },
  });

  invalidateProjectCaches({
    projectId: effectiveProjectId,
    ticketId: createdTicket.id,
    organizationId: input.organizationId,
  });

  return createdTicket;
}

/**
 * Server-side metadata loader for /tickets/new (organizations & subject types scoped by project).
 */
export async function getCreateTicketMetaServer(projectId?: string | null) {
  const { userId } = await requireStaffContext();
  const cleanProjectId = projectId?.trim() || null;
  await requireProjectAccess(userId, cleanProjectId);

  let orgQuery = supabaseAdmin
    .from('organizations')
    .select('id, name, abbreviation, project_id')
    .eq('is_active', true)
    .order('name', { ascending: true });

  let subjectQuery = supabaseAdmin
    .from('ticket_subject_types')
    .select('name')
    .eq('is_active', true)
    .order('name', { ascending: true });

  if (cleanProjectId) {
    orgQuery = orgQuery.eq('project_id', cleanProjectId);
    subjectQuery = subjectQuery.or(`project_id.is.null,project_id.eq.${cleanProjectId}`);
  }

  const [orgRes, subjectRes] = await Promise.all([orgQuery, subjectQuery]);

  return {
    organizations: orgRes.data || [],
    subjectTypes: (subjectRes.data || []).map((row) => String(row.name)),
  };
}

/**
 * Server-first paginated ticket + conversation loader for /tickets workspace.
 */
export async function listWorkspaceTicketsServer(rawInput: ListWorkspaceTicketsInput): Promise<{
  tickets: TicketWorkspaceTicket[];
  conversations: TicketWorkspaceConversation[];
}> {
  const input = parseInput(listWorkspaceTicketsSchema, rawInput);
  const { scope } = await requireStaffContext();

  let effectiveProjectIds: string[] | null = null;
  if (input.projectIds && input.projectIds.length > 0) {
    if (!scope.isAdmin) {
      effectiveProjectIds = input.projectIds.filter((pid) => scope.projectIds.includes(pid));
    } else {
      effectiveProjectIds = input.projectIds;
    }
  } else if (!scope.isAdmin) {
    effectiveProjectIds = scope.projectIds;
  }

  if (Array.isArray(effectiveProjectIds) && effectiveProjectIds.length === 0) {
    return { tickets: [], conversations: [] };
  }

  const fromOffset = (input.page - 1) * input.limit;
  const toOffset = input.page * input.limit - 1;

  const buildQuery = (selectClause: string) => {
    let query = supabaseAdmin.from('tickets').select(selectClause);

    if (effectiveProjectIds && effectiveProjectIds.length > 0) {
      query = query.in('project_id', effectiveProjectIds);
    }

    if (input.searchTerm) {
      const term = input.searchTerm;
      let searchFilter = `subject.ilike.%${term}%,description.ilike.%${term}%`;
      if (/^\d+$/.test(term)) {
        searchFilter += `,ticket_no.eq.${term}`;
      } else {
        searchFilter += `,ticket_no.ilike.%${term}%`;
      }
      query = query.or(searchFilter);
    }

    if (input.fromIso && input.toIso) {
      const persistentStatuses = 'New,Assigned,In Progress,Escalated,Fix Completed,Pending';
      query = query.or(
        `and(created_at.gte.${input.fromIso},created_at.lte.${input.toIso}),status.in.(${persistentStatuses})`
      );
    } else if (input.fromIso) {
      query = query.gte('created_at', input.fromIso);
    } else if (input.toIso) {
      query = query.lte('created_at', input.toIso);
    }

    let sortColumn = input.sortKey || 'created_at';
    if (sortColumn === 'organization') sortColumn = 'organization_id';
    else if (sortColumn === 'customer') sortColumn = 'customer_id';
    else if (sortColumn === 'agent') sortColumn = 'assigned_agent_id';

    return query
      .order(sortColumn, { ascending: input.sortDirection === 'asc' })
      .order('id', { ascending: false })
      .range(fromOffset, toOffset);
  };

  const selectClause = missingTriageColumnCache
    ? WORKSPACE_TICKET_SELECT_LEGACY
    : WORKSPACE_TICKET_SELECT;
  let primary = await buildQuery(selectClause);

  if (primary.error && !missingTriageColumnCache && isMissingTriageColumnError(primary.error)) {
    missingTriageColumnCache = true;
    primary = await buildQuery(WORKSPACE_TICKET_SELECT_LEGACY);
  }

  if (primary.error) {
    throw new Error(primary.error.message);
  }

  const tickets = normalizeTicketWorkspaceTickets(primary.data || []);
  const ticketIds = tickets.map((t) => t.id);
  const customerIds = Array.from(
    new Set(tickets.map((t) => t.customer_id).filter((id): id is string => Boolean(id)))
  );

  let conversations: TicketWorkspaceConversation[] = [];
  if (ticketIds.length > 0) {
    let convQuery = supabaseAdmin
      .from('conversations')
      .select('id, customer_id, current_ticket_id, status, last_message_at');

    if (customerIds.length > 0) {
      convQuery = convQuery.or(
        `current_ticket_id.in.(${ticketIds.join(',')}),and(customer_id.in.(${customerIds.join(',')}),status.eq.active)`
      );
    } else {
      convQuery = convQuery.in('current_ticket_id', ticketIds);
    }

    const { data: convData } = await convQuery.order('last_message_at', { ascending: false });
    conversations = normalizeTicketWorkspaceConversations(convData || []);
  }

  return { tickets, conversations };
}

/**
 * Server-first single ticket lookup for real-time workspace upsert.
 */
export async function getWorkspaceTicketByIdServer(
  rawTicketId: string
): Promise<TicketWorkspaceTicket | null> {
  const ticketId = parseInput(uuidSchema, rawTicketId);
  const { userId } = await requireStaffContext();

  const selectClause = missingTriageColumnCache
    ? WORKSPACE_TICKET_SELECT_LEGACY
    : WORKSPACE_TICKET_SELECT;
  let primary = await supabaseAdmin
    .from('tickets')
    .select(selectClause)
    .eq('id', ticketId)
    .maybeSingle();

  if (primary.error && !missingTriageColumnCache && isMissingTriageColumnError(primary.error)) {
    missingTriageColumnCache = true;
    primary = await supabaseAdmin
      .from('tickets')
      .select(WORKSPACE_TICKET_SELECT_LEGACY)
      .eq('id', ticketId)
      .maybeSingle();
  }

  if (primary.error || !primary.data) return null;
  const projectId = (primary.data as unknown as { project_id?: string | null }).project_id || null;
  await requireProjectAccess(userId, projectId);

  return normalizeTicketWorkspaceTicket(primary.data);
}

/**
 * Server-first single-trip loader for /tickets/[id] detail page.
 * Replaces browser RPC + 5 direct browser fallback table queries.
 */
export async function getTicketDetailBundleServer(rawTicketId: string): Promise<{
  ticket: Record<string, unknown> | null;
  conversation_id: string | null;
  messages: Record<string, unknown>[];
  logs: Record<string, unknown>[];
  resolver_profile: { full_name: string; signature_url: string | null } | null;
}> {
  const ticketId = parseInput(uuidSchema, rawTicketId);
  const { userId } = await requireStaffContext();

  const rpcRes = await supabaseAdmin.rpc('get_ticket_detail_bundle', {
    p_ticket_id: ticketId,
  });

  if (!rpcRes.error && rpcRes.data) {
    const bundle = (
      typeof rpcRes.data === 'string' ? JSON.parse(rpcRes.data) : rpcRes.data
    ) as {
      ticket?: (Record<string, unknown> & { project_id?: string | null }) | null;
      conversation_id?: string | null;
      messages?: Record<string, unknown>[];
      logs?: Record<string, unknown>[];
      resolver_profile?: { full_name?: string; signature_url?: string | null } | null;
    };

    if (bundle.ticket) {
      await requireProjectAccess(userId, bundle.ticket.project_id || null);
      return {
        ticket: bundle.ticket,
        conversation_id: bundle.conversation_id || null,
        messages: Array.isArray(bundle.messages) ? bundle.messages : [],
        logs: Array.isArray(bundle.logs) ? bundle.logs : [],
        resolver_profile: bundle.resolver_profile?.full_name
          ? {
              full_name: bundle.resolver_profile.full_name,
              signature_url: bundle.resolver_profile.signature_url ?? null,
            }
          : null,
      };
    }
  }

  // Parallel server fallback
  const [ticketRes, logRes, directConvRes, ticketMsgsRes] = await Promise.all([
    supabaseAdmin.from('tickets').select(DETAIL_TICKET_SELECT).eq('id', ticketId).maybeSingle(),
    supabaseAdmin
      .from('ticket_logs')
      .select(DETAIL_LOG_SELECT)
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: false }),
    supabaseAdmin
      .from('conversations')
      .select('id, status')
      .eq('current_ticket_id', ticketId)
      .maybeSingle(),
    supabaseAdmin
      .from('messages')
      .select(DETAIL_MESSAGE_SELECT)
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: true }),
  ]);

  if (ticketRes.error || !ticketRes.data) {
    return {
      ticket: null,
      conversation_id: null,
      messages: [],
      logs: [],
      resolver_profile: null,
    };
  }

  const ticketRow = ticketRes.data as Record<string, unknown> & {
    project_id?: string | null;
    customer_id?: string | null;
  };
  await requireProjectAccess(userId, ticketRow.project_id || null);

  let cid: string | null =
    directConvRes.data &&
    ['active', 'open', 'new', 'pending'].includes(String(directConvRes.data.status || '').toLowerCase())
      ? directConvRes.data.id
      : null;

  if (!cid && ticketRow.customer_id) {
    const { data: fallbackConv } = await supabaseAdmin
      .from('conversations')
      .select('id')
      .eq('customer_id', ticketRow.customer_id)
      .eq('status', 'active')
      .order('last_message_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    cid = fallbackConv?.id || null;
  }

  let messages = (ticketMsgsRes.data || []) as Record<string, unknown>[];
  if (cid) {
    const { data: convMsgs } = await supabaseAdmin
      .from('messages')
      .select(DETAIL_MESSAGE_SELECT)
      .or(`ticket_id.eq.${ticketId},conversation_id.eq.${cid}`)
      .order('created_at', { ascending: true });
    if (convMsgs) {
      messages = convMsgs as Record<string, unknown>[];
    }
  }

  const logs = (logRes.data || []) as Array<Record<string, unknown> & { action_type?: string; performer_id?: string }>;
  const resolveLog = logs.find((l) => l.action_type === 'resolve');
  let resolverProfile: { full_name: string; signature_url: string | null } | null = null;
  if (resolveLog?.performer_id) {
    const { data: rp } = await supabaseAdmin
      .from('profiles')
      .select('full_name, signature_url')
      .eq('id', resolveLog.performer_id)
      .maybeSingle();
    if (rp?.full_name) {
      resolverProfile = {
        full_name: rp.full_name,
        signature_url: rp.signature_url ?? null,
      };
    }
  }

  return {
    ticket: ticketRow,
    conversation_id: cid,
    messages,
    logs,
    resolver_profile: resolverProfile,
  };
}
