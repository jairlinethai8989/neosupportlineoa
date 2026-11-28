import 'server-only';
import { unstable_cache } from 'next/cache';
import { DateTime } from 'luxon';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireProjectAccess, requireStaffContext } from '@/modules/shared/auth';
import { CACHE_TAGS } from '@/modules/shared/cache';
import { DomainError, ForbiddenError } from '@/modules/shared/errors';
import { parseInput } from '@/modules/shared/validation';
import {
  computeAgentAnalyticsMetrics,
  computeEvaluation360Kpis,
  computeTeamAnalyticsMetrics,
  type AgentAnalyticsData,
  type AnalyticsTicketRow,
  type Evaluation360KpiStats,
  type Evaluation360Scores,
  type Evaluation360TicketRow,
  type ReceiveLogRow,
  type TeamMemberStats,
  type TeamTicketRow,
  type TimelineLogRow,
} from './metrics';
import {
  agentAnalyticsInputSchema,
  analyticsDashboardInputSchema,
  analyticsExportTicketsInputSchema,
  customerHistoryInputSchema,
  customersListInputSchema,
  dashboardExportTicketsInputSchema,
  evaluation360LookupInputSchema,
  staffEvaluationLookupInputSchema,
  teamAnalyticsInputSchema,
  type AgentAnalyticsInput,
  type AnalyticsDashboardInput,
  type AnalyticsExportTicketsInput,
  type CustomerHistoryInput,
  type CustomersListInput,
  type DashboardExportTicketsInput,
  type Evaluation360LookupInput,
  type StaffEvaluationLookupInput,
  type TeamAnalyticsInput,
} from './schemas';

export interface StaffProfileSummary {
  id: string;
  full_name: string;
  role: string;
  status: string;
}

export interface Evaluation360Bundle {
  kpiStats: Evaluation360KpiStats;
  existing: {
    scores: Evaluation360Scores;
    comments: string;
    isAiGenerated: boolean;
  } | null;
}

export interface DailySummaryStats {
  total: number;
  new: number;
  resolved: number;
  inProgress: number;
  transferred: number;
  breached: number;
}

const EMPTY_ANALYTICS_DASHBOARD = {
  total_records: 0,
  status_data: [],
  priority_data: [],
  trend_data: [],
  category_data: [],
  peak_data: [],
  resolution_data: [],
  csat_data: [],
  sla_data: [],
};

async function assertSupervisorAnalyticsAccess(
  userId: string,
  scope: { isAdmin: boolean; role: string }
): Promise<void> {
  if (scope.isAdmin || scope.role === 'Administrator') return;

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('permissions')
    .eq('id', userId)
    .maybeSingle();

  const permissions = (profile?.permissions || {}) as Record<string, string>;
  const perm = permissions.analytics_staff;
  if (perm !== 'view' && perm !== 'edit') {
    throw new ForbiddenError('Supervisor analytics access required');
  }
}

function resolveEffectiveProjectScope(
  scope: { isAdmin: boolean; projectIds: string[] },
  requestedProjectIds?: string[] | null
): { empty: boolean; projectIds: string[] | null } {
  if (Array.isArray(requestedProjectIds)) {
    if (requestedProjectIds.length === 0) {
      return { empty: true, projectIds: [] };
    }
    const allowed = requestedProjectIds.filter((projectId) =>
      scope.isAdmin ? true : scope.projectIds.includes(projectId)
    );
    if (allowed.length === 0) {
      return { empty: true, projectIds: [] };
    }
    return { empty: false, projectIds: allowed };
  }

  if (scope.isAdmin) {
    return { empty: false, projectIds: null };
  }
  if (scope.projectIds.length === 0) {
    return { empty: true, projectIds: [] };
  }
  return { empty: false, projectIds: scope.projectIds };
}

export async function getAnalyticsDashboardServer(input: AnalyticsDashboardInput) {
  const parsed = parseInput(analyticsDashboardInputSchema, input);
  const { scope } = await requireStaffContext();
  const projectScope = resolveEffectiveProjectScope(scope, parsed.projectIds);

  if (projectScope.empty) {
    return EMPTY_ANALYTICS_DASHBOARD;
  }

  const normalizedScope = projectScope.projectIds ? [...projectScope.projectIds].sort() : null;
  const cacheTags = [
    CACHE_TAGS.reporting,
    ...(normalizedScope ? normalizedScope.map((id) => CACHE_TAGS.projectTickets(id)) : []),
  ];

  const cachedFetcher = unstable_cache(
    async () => {
      const { data, error } = await supabaseAdmin.rpc('get_analytics_dashboard_v2', {
        start_date: parsed.startDate,
        end_date: parsed.endDate,
        p_project_ids: normalizedScope,
      });
      if (error) {
        throw new DomainError('INTERNAL_ERROR', error.message, 500);
      }
      return data ?? EMPTY_ANALYTICS_DASHBOARD;
    },
    [
      'reporting:analytics-dashboard-v2',
      parsed.startDate,
      parsed.endDate,
      normalizedScope ? normalizedScope.join(',') : 'all',
    ],
    {
      revalidate: 30,
      tags: cacheTags,
    }
  );

  return cachedFetcher();
}

export async function exportDashboardTicketsServer(input: DashboardExportTicketsInput) {
  const parsed = parseInput(dashboardExportTicketsInputSchema, input);
  const { scope } = await requireStaffContext();
  const projectScope = resolveEffectiveProjectScope(scope, parsed.projectIds);

  if (projectScope.empty) return [];

  let query = supabaseAdmin
    .from('tickets')
    .select(
      `
        id,
        ticket_no,
        subject,
        status,
        priority,
        created_at,
        updated_at,
        customers!tickets_customer_id_fkey (display_name),
        assigned_agent:profiles!assigned_agent_id (full_name)
      `
    )
    .gte('created_at', parsed.fromIso)
    .lte('created_at', parsed.toIso);

  if (projectScope.projectIds && projectScope.projectIds.length > 0) {
    query = query.in('project_id', projectScope.projectIds);
  }
  if (parsed.organizationId) {
    query = query.eq('organization_id', parsed.organizationId);
  }
  if (parsed.module) {
    query = query.eq('module', parsed.module);
  }
  if (parsed.issueType) {
    query = query.eq('issue_type', parsed.issueType);
  }

  const { data, error } = await query.order('created_at', { ascending: false }).limit(5000);
  if (error) {
    throw new DomainError('INTERNAL_ERROR', error.message, 500);
  }

  return (data || []).map((row) => {
    const rec = row as Record<string, unknown>;
    const cust = Array.isArray(rec.customers) ? rec.customers[0] : rec.customers;
    const agent = Array.isArray(rec.assigned_agent) ? rec.assigned_agent[0] : rec.assigned_agent;
    return {
      ...rec,
      customer_name: (cust as { display_name?: string | null } | null)?.display_name || '-',
      agent_name: (agent as { full_name?: string | null } | null)?.full_name || '-',
      resolved_at: rec.updated_at,
    };
  });
}

export async function exportAnalyticsTicketsServer(input: AnalyticsExportTicketsInput) {
  const parsed = parseInput(analyticsExportTicketsInputSchema, input);
  const { scope } = await requireStaffContext();
  const projectScope = resolveEffectiveProjectScope(scope, parsed.projectIds);

  if (projectScope.empty) return [];

  let query = supabaseAdmin
    .from('tickets')
    .select('id, ticket_no, subject, status, priority, created_at, resolved_at')
    .gte('created_at', parsed.startDate)
    .lte('created_at', parsed.endDate);

  if (projectScope.projectIds && projectScope.projectIds.length > 0) {
    query = query.in('project_id', projectScope.projectIds);
  }

  const { data, error } = await query.order('created_at', { ascending: false }).limit(5000);
  if (error) {
    throw new DomainError('INTERNAL_ERROR', error.message, 500);
  }
  return data || [];
}

export async function listAnalyticsStaffProfilesServer(): Promise<StaffProfileSummary[]> {
  const { userId, scope } = await requireStaffContext();
  await assertSupervisorAnalyticsAccess(userId, scope);

  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('id, full_name, role, status')
    .order('full_name', { ascending: true });

  if (error) {
    throw new DomainError('INTERNAL_ERROR', error.message, 500);
  }

  return (data || []) as StaffProfileSummary[];
}

export async function getAgentAnalyticsServer(input: AgentAnalyticsInput): Promise<AgentAnalyticsData> {
  const parsed = parseInput(agentAnalyticsInputSchema, input);
  const { userId, scope } = await requireStaffContext();

  if (parsed.agentId !== userId) {
    await assertSupervisorAnalyticsAccess(userId, scope);
  }

  const start = DateTime.fromISO(parsed.startDate).startOf('day').toJSDate();
  const end = DateTime.fromISO(parsed.endDate).endOf('day').toJSDate();

  const [
    activeResult,
    resolvedResult,
    countResult,
    reworkResult,
    csatResult,
    receiveResult,
    timelineResult,
  ] = await Promise.all([
    supabaseAdmin
      .from('tickets')
      .select(
        `
          id,
          ticket_no,
          subject,
          status,
          priority,
          issue_type,
          created_at,
          resolved_at,
          sla_due_at,
          organizations:organization_id ( name )
        `
      )
      .eq('assigned_agent_id', parsed.agentId)
      .in('status', ['Assigned', 'In Progress', 'Escalated', 'Pending']),
    supabaseAdmin
      .from('tickets')
      .select(
        `
          id,
          ticket_no,
          subject,
          status,
          priority,
          issue_type,
          created_at,
          resolved_at,
          sla_due_at,
          organizations:organization_id ( name )
        `
      )
      .eq('assigned_agent_id', parsed.agentId)
      .in('status', ['Resolved', 'Closed'])
      .gte('resolved_at', start.toISOString())
      .lte('resolved_at', end.toISOString()),
    supabaseAdmin
      .from('tickets')
      .select('*', { count: 'exact', head: true })
      .eq('assigned_agent_id', parsed.agentId),
    supabaseAdmin
      .from('ticket_logs')
      .select('id, ticket:tickets!inner(assigned_agent_id)')
      .eq('tickets.assigned_agent_id', parsed.agentId)
      .eq('from_status', 'Fix Completed')
      .in('to_status', ['In Progress', 'Pending', 'Escalated', 'Assigned'])
      .gte('created_at', start.toISOString())
      .lte('created_at', end.toISOString()),
    supabaseAdmin
      .from('csat_surveys')
      .select('score, tickets!inner(assigned_agent_id)')
      .eq('tickets.assigned_agent_id', parsed.agentId)
      .not('score', 'is', null)
      .gte('created_at', start.toISOString())
      .lte('created_at', end.toISOString()),
    supabaseAdmin
      .from('ticket_logs')
      .select('created_at, action_type, to_user_id, performer_id')
      .or(`to_user_id.eq.${parsed.agentId},performer_id.eq.${parsed.agentId}`)
      .in('action_type', ['claim', 'assign', 'transfer'])
      .gte('created_at', start.toISOString())
      .lte('created_at', end.toISOString()),
    supabaseAdmin
      .from('ticket_logs')
      .select(
        `
          id,
          action_type,
          from_status,
          to_status,
          note,
          created_at,
          ticket:tickets(ticket_no, subject)
        `
      )
      .eq('performer_id', parsed.agentId)
      .order('created_at', { ascending: false })
      .limit(100),
  ]);

  const firstError =
    activeResult.error ||
    resolvedResult.error ||
    countResult.error ||
    reworkResult.error ||
    csatResult.error ||
    receiveResult.error ||
    timelineResult.error;

  if (firstError) {
    throw new DomainError('INTERNAL_ERROR', firstError.message, 500);
  }

  return computeAgentAnalyticsMetrics({
    agentId: parsed.agentId,
    startDateStr: parsed.startDate,
    endDateStr: parsed.endDate,
    activeRows: (activeResult.data || []) as unknown as AnalyticsTicketRow[],
    resolvedRows: (resolvedResult.data || []) as unknown as AnalyticsTicketRow[],
    totalClaimed: countResult.count || 0,
    reworkCount: reworkResult.data?.length || 0,
    csatScores: (csatResult.data || [])
      .map((c) => Number((c as { score?: number | null }).score))
      .filter((s) => Number.isFinite(s) && s > 0),
    receiveLogs: (receiveResult.data || []) as unknown as ReceiveLogRow[],
    timelineLogs: (timelineResult.data || []) as unknown as TimelineLogRow[],
  });
}

export async function getTeamAnalyticsServer(input: TeamAnalyticsInput): Promise<TeamMemberStats[]> {
  const parsed = parseInput(teamAnalyticsInputSchema, input);
  const { userId, scope } = await requireStaffContext();
  await assertSupervisorAnalyticsAccess(userId, scope);

  const start = DateTime.fromISO(parsed.startDate).startOf('day').toJSDate();
  const end = DateTime.fromISO(parsed.endDate).endOf('day').toJSDate();

  const [profilesRes, activeRes, resolvedRes] = await Promise.all([
    supabaseAdmin.from('profiles').select('id, full_name'),
    supabaseAdmin
      .from('tickets')
      .select('assigned_agent_id, status, created_at, resolved_at')
      .not('assigned_agent_id', 'is', null)
      .in('status', ['Assigned', 'In Progress', 'Escalated', 'Pending']),
    supabaseAdmin
      .from('tickets')
      .select('assigned_agent_id, status, created_at, resolved_at')
      .not('assigned_agent_id', 'is', null)
      .in('status', ['Resolved', 'Closed'])
      .gte('resolved_at', start.toISOString())
      .lte('resolved_at', end.toISOString()),
  ]);

  const firstError = profilesRes.error || activeRes.error || resolvedRes.error;
  if (firstError) {
    throw new DomainError('INTERNAL_ERROR', firstError.message, 500);
  }

  return computeTeamAnalyticsMetrics({
    profiles: (profilesRes.data || []) as Array<{ id: string; full_name: string }>,
    tickets: [
      ...((activeRes.data || []) as TeamTicketRow[]),
      ...((resolvedRes.data || []) as TeamTicketRow[]),
    ],
    startDateStr: parsed.startDate,
    endDateStr: parsed.endDate,
  });
}

export async function getStaffEvaluationServer(input: StaffEvaluationLookupInput) {
  const parsed = parseInput(staffEvaluationLookupInputSchema, input);
  const { userId, scope } = await requireStaffContext();
  if (parsed.agentId !== userId) {
    await assertSupervisorAnalyticsAccess(userId, scope);
  }

  const { data, error } = await supabaseAdmin
    .from('staff_evaluations')
    .select('evaluation_data')
    .eq('agent_id', parsed.agentId)
    .eq('start_date', parsed.startDate)
    .eq('end_date', parsed.endDate)
    .maybeSingle();

  if (error) {
    throw new DomainError('INTERNAL_ERROR', error.message, 500);
  }

  return data?.evaluation_data ?? null;
}

export async function getEvaluation360BundleServer(
  input: Evaluation360LookupInput
): Promise<Evaluation360Bundle> {
  const parsed = parseInput(evaluation360LookupInputSchema, input);
  const { userId, scope } = await requireStaffContext();
  await assertSupervisorAnalyticsAccess(userId, scope);

  const [ticketsRes, existingRes] = await Promise.all([
    supabaseAdmin
      .from('tickets')
      .select('id, status, created_at, updated_at, priority, csat_score:csat_surveys(score)')
      .eq('assigned_agent_id', parsed.agentId)
      .gte('created_at', parsed.startDate)
      .lte('created_at', parsed.endDate),
    supabaseAdmin
      .from('staff_evaluations_360')
      .select('*')
      .eq('agent_id', parsed.agentId)
      .eq('evaluation_period', parsed.period)
      .eq('evaluator_role', parsed.evaluatorRole)
      .maybeSingle(),
  ]);

  if (ticketsRes.error) {
    throw new DomainError('INTERNAL_ERROR', ticketsRes.error.message, 500);
  }

  const kpiStats = computeEvaluation360Kpis(
    (ticketsRes.data || []) as unknown as Evaluation360TicketRow[]
  );

  const existingRow = existingRes.data;
  return {
    kpiStats,
    existing: existingRow
      ? {
          scores: {
            system_data_expertise: existingRow.system_data_expertise || 3,
            troubleshooting_sla: existingRow.troubleshooting_sla || 3,
            shift_availability: existingRow.shift_availability || 3,
            handover_quality: existingRow.handover_quality || 3,
            knowledge_sharing: existingRow.knowledge_sharing || 3,
            crisis_communication: existingRow.crisis_communication || 3,
            emotional_regulation: existingRow.emotional_regulation || 3,
            learning_agility: existingRow.learning_agility || 3,
          },
          comments: existingRow.comments || '',
          isAiGenerated: Boolean(existingRow.is_ai_generated),
        }
      : null,
  };
}

export async function listCustomersServer(input: CustomersListInput) {
  const parsed = parseInput(customersListInputSchema, input);
  const { scope } = await requireStaffContext();
  const projectScope = resolveEffectiveProjectScope(scope, parsed.projectIds);

  if (projectScope.empty) {
    return { rows: [], totalCount: 0 };
  }

  const from = (parsed.page - 1) * parsed.pageSize;
  const to = from + parsed.pageSize - 1;
  const sortColumn = parsed.sortKey === 'display_name' ? 'display_name' : 'created_at';
  const ascending = parsed.sortDirection === 'asc';

  const customerListSelect = `
    id,
    display_name,
    full_name,
    line_username,
    line_user_id,
    avatar_url,
    project_id,
    organization_id,
    department_id,
    position_id,
    status,
    created_at,
    projects:project_id (id, name, code, primary_color),
    organizations (name),
    departments (name),
    positions (name)
  `;

  let query = supabaseAdmin.from('customers').select(customerListSelect, { count: 'exact' });
  if (projectScope.projectIds && projectScope.projectIds.length > 0) {
    query = query.in('project_id', projectScope.projectIds);
  }
  if (parsed.search) {
    query = query.or(
      `display_name.ilike.%${parsed.search}%,full_name.ilike.%${parsed.search}%,line_username.ilike.%${parsed.search}%`
    );
  }

  const { data, count, error } = await query
    .order(sortColumn, { ascending })
    .range(from, to);

  if (!error) {
    return { rows: data || [], totalCount: count || 0 };
  }

  let fallbackQuery = supabaseAdmin
    .from('customers')
    .select(
      'id, display_name, full_name, line_username, line_user_id, project_id, organization_id, department_id, position_id, created_at',
      { count: 'exact' }
    );

  if (projectScope.projectIds && projectScope.projectIds.length > 0) {
    fallbackQuery = fallbackQuery.in('project_id', projectScope.projectIds);
  }
  if (parsed.search) {
    fallbackQuery = fallbackQuery.or(
      `display_name.ilike.%${parsed.search}%,full_name.ilike.%${parsed.search}%,line_username.ilike.%${parsed.search}%`
    );
  }

  const fallback = await fallbackQuery.order(sortColumn, { ascending }).range(from, to);
  if (fallback.error) {
    throw new DomainError('INTERNAL_ERROR', fallback.error.message, 500);
  }
  return { rows: fallback.data || [], totalCount: fallback.count || 0 };
}

export async function getCustomerTicketHistoryServer(input: CustomerHistoryInput) {
  const parsed = parseInput(customerHistoryInputSchema, input);
  const { userId, scope } = await requireStaffContext();

  const { data: customer, error: customerError } = await supabaseAdmin
    .from('customers')
    .select('id, project_id')
    .eq('id', parsed.customerId)
    .maybeSingle();

  if (customerError) {
    throw new DomainError('INTERNAL_ERROR', customerError.message, 500);
  }
  if (!customer) {
    return [];
  }

  if (customer.project_id) {
    await requireProjectAccess(userId, customer.project_id);
  }

  let query = supabaseAdmin
    .from('tickets')
    .select('id, ticket_no, subject, status, priority, module, created_at, resolved_at')
    .eq('customer_id', parsed.customerId)
    .order('created_at', { ascending: false })
    .limit(50);

  if (!scope.isAdmin && scope.projectIds.length > 0) {
    query = query.in('project_id', scope.projectIds);
  }

  const { data, error } = await query;
  if (error) {
    throw new DomainError('INTERNAL_ERROR', error.message, 500);
  }
  return data || [];
}

/**
 * Server-side daily summary stats for scheduled cron broadcasts (uses supabaseAdmin).
 */
export async function getDailySummaryStatsServer(
  startDate: string,
  endDate: string
): Promise<DailySummaryStats> {
  const [newTicketsRes, resolvedRes, inProgressRes, escalatedRes, pendingRes, breachedRes] =
    await Promise.all([
      supabaseAdmin
        .from('tickets')
        .select('*', { count: 'exact', head: true })
        .gte('created_at', startDate)
        .lte('created_at', endDate),
      supabaseAdmin
        .from('tickets')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'Resolved')
        .gte('resolved_at', startDate)
        .lte('resolved_at', endDate),
      supabaseAdmin
        .from('tickets')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'In Progress'),
      supabaseAdmin
        .from('tickets')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'Escalated'),
      supabaseAdmin
        .from('tickets')
        .select('*', { count: 'exact', head: true })
        .not('status', 'in', '("Resolved","Closed")'),
      supabaseAdmin
        .from('tickets')
        .select('*', { count: 'exact', head: true })
        .lt('sla_due_at', endDate)
        .not('status', 'in', '("Resolved","Closed")'),
    ]);

  return {
    total: pendingRes.count || 0,
    new: newTicketsRes.count || 0,
    resolved: resolvedRes.count || 0,
    inProgress: inProgressRes.count || 0,
    transferred: escalatedRes.count || 0,
    breached: breachedRes.count || 0,
  };
}

/**
 * Server-side detailed daily ticket list for scheduled cron broadcasts (uses supabaseAdmin).
 */
export async function getDailyDetailedSummaryServer(startDate: string, endDate: string) {
  const { data, error } = await supabaseAdmin
    .from('tickets')
    .select(
      `
        id,
        ticket_no,
        subject,
        status,
        created_at,
        resolved_at,
        organization_id,
        organizations(name),
        profiles!assigned_agent_id (full_name)
      `
    )
    .or(`created_at.gte."${startDate}",resolved_at.gte."${startDate}"`)
    .order('created_at', { ascending: true });

  if (error) {
    console.error('[reporting] Detailed Summary Fetch Error:', error);
    return [];
  }

  return (data || []).filter((t) => {
    const isNew = t.created_at >= startDate && t.created_at <= endDate;
    const isResolved = Boolean(t.resolved_at && t.resolved_at >= startDate && t.resolved_at <= endDate);
    return isNew || isResolved;
  });
}
