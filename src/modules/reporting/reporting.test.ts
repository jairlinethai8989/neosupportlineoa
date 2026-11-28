import { describe, expect, it } from 'vitest';
import {
  computeAgentAnalyticsMetrics,
  computeEvaluation360Kpis,
  computeTeamAnalyticsMetrics,
} from './metrics';
import {
  agentAnalyticsInputSchema,
  customersListInputSchema,
  evaluation360LookupInputSchema,
} from './schemas';

const AGENT_ID = '11111111-1111-4111-8111-111111111111';

describe('modules/reporting schemas', () => {
  it('validates agent analytics inputs and rejects invalid UUIDs', () => {
    const valid = agentAnalyticsInputSchema.safeParse({
      agentId: AGENT_ID,
      startDate: '2026-11-01',
      endDate: '2026-11-30',
    });
    expect(valid.success).toBe(true);

    const invalid = agentAnalyticsInputSchema.safeParse({
      agentId: 'not-a-uuid',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
    });
    expect(invalid.success).toBe(false);
  });

  it('applies defaults for paginated customer lists and validates 360 evaluator roles', () => {
    const parsedCustomers = customersListInputSchema.parse({});
    expect(parsedCustomers.page).toBe(1);
    expect(parsedCustomers.pageSize).toBe(30);
    expect(parsedCustomers.sortDirection).toBe('desc');

    const badRole = evaluation360LookupInputSchema.safeParse({
      agentId: AGENT_ID,
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      period: '2026-11',
      evaluatorRole: 'external',
    });
    expect(badRole.success).toBe(false);
  });
});

describe('modules/reporting KPI & analytics calculations', () => {
  it('computes agent stats, SLA compliance, rework rate, CSAT, and hospital breakdown', () => {
    const result = computeAgentAnalyticsMetrics({
      agentId: AGENT_ID,
      startDateStr: '2026-11-01',
      endDateStr: '2026-11-03',
      activeRows: [
        {
          id: 't-active-1',
          status: 'In Progress',
          priority: 'High',
          issue_type: 'HIS Sync',
          created_at: '2026-11-02T02:00:00.000Z',
        },
      ],
      resolvedRows: [
        {
          id: 't-res-1',
          status: 'Resolved',
          priority: 'Critical',
          issue_type: 'HIS Sync',
          created_at: '2026-11-01T00:00:00.000Z',
          resolved_at: '2026-11-01T02:00:00.000Z',
          sla_due_at: '2026-11-01T04:00:00.000Z',
          organizations: { name: 'Saraphi Hospital' },
        },
        {
          id: 't-res-2',
          status: 'Resolved',
          priority: 'Medium',
          issue_type: 'Report',
          created_at: '2026-11-02T00:00:00.000Z',
          resolved_at: '2026-11-02T06:00:00.000Z',
          sla_due_at: '2026-11-02T04:00:00.000Z',
          organizations: [{ name: 'Saraphi Hospital' }],
        },
      ],
      totalClaimed: 10,
      reworkCount: 1,
      csatScores: [5, 4],
      receiveLogs: [
        {
          created_at: '2026-11-01T00:10:00.000Z',
          action_type: 'claim',
          performer_id: AGENT_ID,
        },
        {
          created_at: '2026-11-02T00:10:00.000Z',
          action_type: 'transfer',
          to_user_id: AGENT_ID,
        },
      ],
      timelineLogs: [
        {
          id: 'log-1',
          action_type: 'resolve',
          from_status: 'In Progress',
          to_status: 'Resolved',
          note: 'Fixed sync',
          created_at: '2026-11-01T02:00:00.000Z',
          ticket: { ticket_no: 'TK-101', subject: 'Sync failed' },
        },
      ],
    });

    expect(result.stats.activeCount).toBe(1);
    expect(result.stats.resolvedCount).toBe(2);
    expect(result.stats.totalClaimed).toBe(10);
    expect(result.stats.reworkRate).toBe(50);
    expect(result.stats.avgResolutionTime).toBe(4);
    expect(result.stats.slaCompliantCount).toBe(1);
    expect(result.stats.slaComplianceRate).toBe(50);
    expect(result.stats.avgCsat).toBe(4.5);
    expect(result.hospitalData).toEqual([{ name: 'Saraphi Hospital', value: 2 }]);
    expect(result.timeline[0]?.ticketNo).toBe('TK-101');
  });

  it('computes team capacity and average resolution hours per agent', () => {
    const team = computeTeamAnalyticsMetrics({
      profiles: [
        { id: 'a1', full_name: 'Alice' },
        { id: 'a2', full_name: 'Bob' },
      ],
      tickets: [
        {
          assigned_agent_id: 'a1',
          status: 'In Progress',
          created_at: '2026-11-01T00:00:00.000Z',
          resolved_at: null,
        },
        {
          assigned_agent_id: 'a1',
          status: 'Resolved',
          created_at: '2026-11-01T00:00:00.000Z',
          resolved_at: '2026-11-01T03:00:00.000Z',
        },
      ],
      startDateStr: '2026-11-01',
      endDateStr: '2026-11-02',
    });

    expect(team).toEqual([
      { id: 'a1', name: 'Alice', activeCount: 1, resolvedCount: 1, avgResolutionTime: 3 },
      { id: 'a2', name: 'Bob', activeCount: 0, resolvedCount: 0, avgResolutionTime: 0 },
    ]);
  });

  it('computes 360 evaluation KPI metrics accurately', () => {
    const kpis = computeEvaluation360Kpis([
      {
        id: '1',
        status: 'Resolved',
        priority: 'High',
        created_at: '2026-11-01T00:00:00.000Z',
        updated_at: '2026-11-01T02:00:00.000Z',
        csat_score: [{ score: 5 }],
      },
      {
        id: '2',
        status: 'Escalated',
        priority: 'Medium',
        created_at: '2026-11-01T00:00:00.000Z',
        updated_at: '2026-11-01T05:00:00.000Z',
        csat_score: null,
      },
    ]);

    expect(kpis).toEqual({
      totalClaimed: 2,
      resolvedCount: 1,
      avgResolutionTime: 2,
      slaComplianceRate: 100,
      reworkRate: 50,
      avgCsat: 5,
    });
  });
});
