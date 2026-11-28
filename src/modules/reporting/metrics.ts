import { DateTime } from 'luxon';

export interface AgentStats {
  activeCount: number;
  resolvedCount: number;
  totalClaimed: number;
  reworkCount: number;
  reworkRate: number;
  avgResolutionTime: number; // hours
  slaCompliantCount: number;
  slaComplianceRate: number; // 0-100
  avgCsat: number;
}

export interface ChartDataPoint {
  name: string;
  value: number;
}

export interface SlaDataPoint {
  name: string;
  value: number;
}

export interface AgentTimelineItem {
  id: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  note: string | null;
  createdAt: string;
  ticketNo: string;
  subject: string;
}

export interface WorkloadTrendPoint {
  name: string;
  received: number;
  closed: number;
}

export interface AgentAnalyticsData {
  stats: AgentStats;
  resolutionTrend: ChartDataPoint[];
  workloadTrend: WorkloadTrendPoint[];
  priorityData: ChartDataPoint[];
  categoryData: ChartDataPoint[];
  hospitalData: ChartDataPoint[];
  slaData: SlaDataPoint[];
  timeline: AgentTimelineItem[];
}

export interface TeamMemberStats {
  id: string;
  name: string;
  activeCount: number;
  resolvedCount: number;
  avgResolutionTime: number;
}

export interface Evaluation360KpiStats {
  totalClaimed: number;
  resolvedCount: number;
  avgResolutionTime: number;
  slaComplianceRate: number;
  reworkRate: number;
  avgCsat: number;
}

export interface Evaluation360Scores {
  system_data_expertise: number;
  troubleshooting_sla: number;
  shift_availability: number;
  handover_quality: number;
  knowledge_sharing: number;
  crisis_communication: number;
  emotional_regulation: number;
  learning_agility: number;
}

export interface AnalyticsTicketRow {
  id: string;
  ticket_no?: string | null;
  subject?: string | null;
  status: string;
  priority: string;
  issue_type?: string | null;
  created_at: string;
  resolved_at?: string | null;
  sla_due_at?: string | null;
  organizations?: { name: string } | { name: string }[] | null;
}

export interface ReceiveLogRow {
  created_at: string;
  action_type: string;
  to_user_id?: string | null;
  performer_id?: string | null;
}

export interface TimelineLogRow {
  id: string;
  action_type: string;
  from_status: string | null;
  to_status: string | null;
  note: string | null;
  created_at: string;
  ticket?: { ticket_no: string; subject: string } | { ticket_no: string; subject: string }[] | null;
}

export interface TeamTicketRow {
  assigned_agent_id: string | null;
  status: string;
  created_at: string;
  resolved_at: string | null;
}

export interface Evaluation360TicketRow {
  id: string;
  status: string;
  created_at: string;
  updated_at?: string | null;
  priority?: string | null;
  csat_score?: { score: number }[] | { score: number } | null;
}

export function computeAgentAnalyticsMetrics(params: {
  agentId: string;
  startDateStr: string;
  endDateStr: string;
  activeRows: AnalyticsTicketRow[];
  resolvedRows: AnalyticsTicketRow[];
  totalClaimed: number;
  reworkCount: number;
  csatScores: number[];
  receiveLogs: ReceiveLogRow[];
  timelineLogs: TimelineLogRow[];
}): AgentAnalyticsData {
  const {
    agentId,
    startDateStr,
    endDateStr,
    activeRows,
    resolvedRows,
    totalClaimed,
    reworkCount,
    csatScores,
    receiveLogs,
    timelineLogs,
  } = params;

  const start = DateTime.fromISO(startDateStr).startOf('day').toJSDate();
  const end = DateTime.fromISO(endDateStr).endOf('day').toJSDate();

  const agentTickets = [...activeRows, ...resolvedRows];
  const activeCount = activeRows.length;

  const resolvedTickets = resolvedRows.filter((t) => {
    if (!t.resolved_at) return false;
    const resDate = new Date(t.resolved_at);
    return resDate >= start && resDate <= end;
  });

  const resolvedCount = resolvedTickets.length;
  const reworkRate = resolvedCount > 0 ? parseFloat(((reworkCount / resolvedCount) * 100).toFixed(1)) : 0;

  let totalResolutionHours = 0;
  let slaCompliantCount = 0;
  let slaRatedTicketsCount = 0;

  resolvedTickets.forEach((t) => {
    const created = new Date(t.created_at);
    const resolved = new Date(t.resolved_at!);
    totalResolutionHours += (resolved.getTime() - created.getTime()) / (1000 * 60 * 60);

    if (t.sla_due_at) {
      slaRatedTicketsCount++;
      if (resolved <= new Date(t.sla_due_at)) {
        slaCompliantCount++;
      }
    }
  });

  const avgResolutionTime =
    resolvedCount > 0 ? parseFloat((totalResolutionHours / resolvedCount).toFixed(1)) : 0;
  const slaComplianceRate =
    slaRatedTicketsCount > 0 ? Math.round((slaCompliantCount / slaRatedTicketsCount) * 100) : 100;

  const validScores = csatScores.filter((score) => Number.isFinite(score) && score > 0);
  const avgCsat =
    validScores.length > 0
      ? parseFloat((validScores.reduce((acc, score) => acc + score, 0) / validScores.length).toFixed(1))
      : 0;

  const receivedTicketsLogs = receiveLogs.filter((log) => {
    if (log.action_type === 'claim') {
      return log.performer_id === agentId || log.to_user_id === agentId;
    }
    if (log.action_type === 'assign' || log.action_type === 'transfer') {
      return log.to_user_id === agentId;
    }
    return false;
  });

  const dailyCounts: Record<string, number> = {};
  const dailyReceivedCounts: Record<string, number> = {};

  let cursor = DateTime.fromISO(startDateStr).startOf('day');
  const endLimit = DateTime.fromISO(endDateStr).endOf('day');
  while (cursor.isValid && endLimit.isValid && cursor.toMillis() <= endLimit.toMillis()) {
    const dayStr = cursor.toFormat('dd MMM');
    dailyCounts[dayStr] = 0;
    dailyReceivedCounts[dayStr] = 0;
    cursor = cursor.plus({ days: 1 });
  }

  resolvedTickets.forEach((t) => {
    const dateStr = DateTime.fromISO(t.resolved_at!).toFormat('dd MMM');
    if (dailyCounts[dateStr] !== undefined) {
      dailyCounts[dateStr]++;
    }
  });

  receivedTicketsLogs.forEach((log) => {
    const dateStr = DateTime.fromISO(log.created_at).toFormat('dd MMM');
    if (dailyReceivedCounts[dateStr] !== undefined) {
      dailyReceivedCounts[dateStr]++;
    }
  });

  const resolutionTrend = Object.entries(dailyCounts).map(([name, value]) => ({ name, value }));
  const workloadTrend = Object.entries(dailyCounts).map(([name, value]) => ({
    name,
    received: dailyReceivedCounts[name] || 0,
    closed: value,
  }));

  const priorityCounts: Record<string, number> = { Critical: 0, High: 0, Medium: 0, Low: 0 };
  agentTickets.forEach((t) => {
    if (priorityCounts[t.priority] !== undefined) {
      priorityCounts[t.priority]++;
    }
  });
  const priorityData = Object.entries(priorityCounts).map(([name, value]) => ({ name, value }));

  const categoryCounts: Record<string, number> = {};
  agentTickets.forEach((t) => {
    const cat = t.issue_type || 'General/Other';
    categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
  });
  const categoryData = Object.entries(categoryCounts)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 10);

  const hospitalCounts: Record<string, number> = {};
  resolvedTickets.forEach((t) => {
    const orgs = t.organizations;
    const orgName =
      (Array.isArray(orgs) ? orgs[0]?.name : orgs?.name) || 'General/Other (ไม่มีระบุ)';
    hospitalCounts[orgName] = (hospitalCounts[orgName] || 0) + 1;
  });
  const hospitalData = Object.entries(hospitalCounts)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 10);

  const slaData = [
    { name: 'Compliant (ผ่านเกณฑ์)', value: slaCompliantCount },
    { name: 'Breached (เกินกำหนด)', value: slaRatedTicketsCount - slaCompliantCount },
  ];

  const timeline = timelineLogs.map((l) => {
    const ticketObj = Array.isArray(l.ticket) ? l.ticket[0] : l.ticket;
    return {
      id: l.id,
      action: l.action_type,
      fromStatus: l.from_status,
      toStatus: l.to_status,
      note: l.note,
      createdAt: l.created_at,
      ticketNo: ticketObj?.ticket_no || 'N/A',
      subject: ticketObj?.subject || 'N/A',
    };
  });

  return {
    stats: {
      activeCount,
      resolvedCount,
      totalClaimed,
      reworkCount,
      reworkRate,
      avgResolutionTime,
      slaCompliantCount,
      slaComplianceRate,
      avgCsat,
    },
    resolutionTrend,
    workloadTrend,
    priorityData,
    categoryData,
    hospitalData,
    slaData,
    timeline,
  };
}

export function computeTeamAnalyticsMetrics(params: {
  profiles: Array<{ id: string; full_name: string }>;
  tickets: TeamTicketRow[];
  startDateStr: string;
  endDateStr: string;
}): TeamMemberStats[] {
  const { profiles, tickets, startDateStr, endDateStr } = params;
  const start = DateTime.fromISO(startDateStr).startOf('day').toJSDate();
  const end = DateTime.fromISO(endDateStr).endOf('day').toJSDate();

  return profiles.map((p) => {
    const agentTickets = tickets.filter((t) => t.assigned_agent_id === p.id);
    const activeCount = agentTickets.filter((t) =>
      ['Assigned', 'In Progress', 'Escalated', 'Pending'].includes(t.status)
    ).length;

    const resolvedTickets = agentTickets.filter((t) => {
      if (!['Resolved', 'Closed'].includes(t.status) || !t.resolved_at) return false;
      const resDate = new Date(t.resolved_at);
      return resDate >= start && resDate <= end;
    });

    let totalHours = 0;
    resolvedTickets.forEach((t) => {
      const created = new Date(t.created_at);
      const resolved = new Date(t.resolved_at!);
      totalHours += (resolved.getTime() - created.getTime()) / (1000 * 60 * 60);
    });

    const avgResolutionTime =
      resolvedTickets.length > 0 ? parseFloat((totalHours / resolvedTickets.length).toFixed(1)) : 0;

    return {
      id: p.id,
      name: p.full_name,
      activeCount,
      resolvedCount: resolvedTickets.length,
      avgResolutionTime,
    };
  });
}

export function computeEvaluation360Kpis(tickets: Evaluation360TicketRow[]): Evaluation360KpiStats {
  const totalClaimed = tickets.length;
  const resolvedCount = tickets.filter((t) => t.status === 'Resolved' || t.status === 'Closed').length;

  let resolvedHoursSum = 0;
  let resolvedWithTimeCount = 0;
  let slaCompliantCount = 0;
  let reworkCount = 0;

  tickets.forEach((t) => {
    if (t.created_at && t.updated_at && (t.status === 'Resolved' || t.status === 'Closed')) {
      const hours = (new Date(t.updated_at).getTime() - new Date(t.created_at).getTime()) / (1000 * 60 * 60);
      resolvedHoursSum += hours;
      resolvedWithTimeCount++;
      const isHighCritical = t.priority === 'Critical' || t.priority === 'High';
      if (isHighCritical && hours <= 4) slaCompliantCount++;
      else if (!isHighCritical && hours <= 24) slaCompliantCount++;
    }
    if (t.status === 'Rejected' || t.status === 'Escalated') {
      reworkCount++;
    }
  });

  const avgResolutionTime =
    resolvedWithTimeCount > 0 ? parseFloat((resolvedHoursSum / resolvedWithTimeCount).toFixed(1)) : 0;
  const slaComplianceRate = resolvedCount > 0 ? Math.round((slaCompliantCount / resolvedCount) * 100) : 100;
  const reworkRate = totalClaimed > 0 ? Math.round((reworkCount / totalClaimed) * 100) : 0;

  let csatSum = 0;
  let csatCount = 0;
  tickets.forEach((t) => {
    const score = Array.isArray(t.csat_score) ? t.csat_score[0]?.score : t.csat_score?.score;
    if (score) {
      csatSum += score;
      csatCount++;
    }
  });
  const avgCsat = csatCount > 0 ? parseFloat((csatSum / csatCount).toFixed(2)) : 0;

  return {
    totalClaimed,
    resolvedCount,
    avgResolutionTime,
    slaComplianceRate,
    reworkRate,
    avgCsat,
  };
}
