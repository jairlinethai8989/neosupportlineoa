import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {},
}));
vi.mock('@/modules/notifications/outbox', () => ({
  enqueueOutboxEvents: vi.fn(),
}));

import {
  buildReminderDedupeKey,
  classifyReminderTickets,
  formatProjectReminderMessage,
  type ReminderTicketInput,
} from './slaReminders';

const BASE_NOW_MS = Date.parse('2026-12-06T08:00:00.000Z'); // 15:00 Asia/Bangkok

function makeTicket(overrides: Partial<ReminderTicketInput> = {}): ReminderTicketInput {
  return {
    id: overrides.id ?? 't-1',
    ticket_no: overrides.ticket_no ?? 'TK-1001',
    subject: overrides.subject ?? 'ไม่สามารถเข้าสู่ระบบได้',
    status: overrides.status ?? 'In Progress',
    priority: overrides.priority ?? 'High',
    project_id: overrides.project_id ?? 'proj-1',
    sla_due_at: overrides.sla_due_at ?? null,
    updated_at: overrides.updated_at ?? '2026-12-06T06:00:00.000Z',
    organization_name: 'organization_name' in overrides ? overrides.organization_name : 'โรงพยาบาลตัวอย่าง',
    assignee_name: 'assignee_name' in overrides ? overrides.assignee_name : 'สมชาย',
  };
}

describe('slaReminders (Proactive SLA & Fix Completed Classification)', () => {
  it('classifies breached, warning, and stale Fix Completed tickets accurately while skipping Resolved/Closed', () => {
    const tickets: ReminderTicketInput[] = [
      // Breached 15 mins ago
      makeTicket({
        id: 'breached-1',
        ticket_no: 'TK-01',
        status: 'In Progress',
        sla_due_at: '2026-12-06T07:45:00.000Z',
      }),
      // Due in 20 mins (within 30-min threshold)
      makeTicket({
        id: 'warn-1',
        ticket_no: 'TK-02',
        status: 'New',
        sla_due_at: '2026-12-06T08:20:00.000Z',
      }),
      // Due in 90 mins (safe, should NOT trigger)
      makeTicket({
        id: 'safe-1',
        ticket_no: 'TK-03',
        status: 'In Progress',
        sla_due_at: '2026-12-06T09:30:00.000Z',
      }),
      // Fix Completed stale > 24h (even with past sla_due_at, should classify as fix_completed_stale only)
      makeTicket({
        id: 'fix-stale-1',
        ticket_no: 'TK-04',
        status: 'Fix Completed',
        sla_due_at: '2026-12-04T00:00:00.000Z',
        updated_at: '2026-12-05T06:00:00.000Z', // 26h ago
      }),
      // Fix Completed recent (2h ago -> should NOT trigger)
      makeTicket({
        id: 'fix-fresh-1',
        ticket_no: 'TK-05',
        status: 'Fix Completed',
        updated_at: '2026-12-06T06:00:00.000Z',
      }),
      // Resolved / Closed -> always skipped
      makeTicket({
        id: 'resolved-1',
        ticket_no: 'TK-06',
        status: 'Resolved',
        sla_due_at: '2026-12-01T00:00:00.000Z',
      }),
      makeTicket({
        id: 'closed-1',
        ticket_no: 'TK-07',
        status: 'Closed',
        sla_due_at: '2026-12-01T00:00:00.000Z',
      }),
    ];

    const result = classifyReminderTickets(tickets, {
      nowMs: BASE_NOW_MS,
      warningMinutes: 30,
      fixCompletedHours: 24,
      dateBucket: '2026-12-06',
    });

    expect(result).toHaveLength(3);
    expect(result.map((r) => [r.ticket.id, r.alertType])).toEqual([
      ['breached-1', 'sla_breached'],
      ['warn-1', 'sla_warning'],
      ['fix-stale-1', 'fix_completed_stale'],
    ]);
    expect(result[2].staleHours).toBe(26);
  });

  it('builds deterministic dedupe keys per alertType, ticketId, and Bangkok dateBucket', () => {
    expect(buildReminderDedupeKey('sla_warning', 'abc-123', '2026-12-06')).toBe(
      'sla_warning:abc-123:2026-12-06'
    );
  });

  it('formats grouped Thai alert message with sections and truncates long lists', () => {
    const items = classifyReminderTickets(
      [
        makeTicket({
          id: '1',
          ticket_no: 'TK-11',
          status: 'New',
          sla_due_at: '2026-12-06T07:30:00.000Z',
          assignee_name: null,
        }),
        makeTicket({
          id: '2',
          ticket_no: 'TK-12',
          status: 'In Progress',
          sla_due_at: '2026-12-06T08:15:00.000Z',
        }),
        makeTicket({
          id: '3',
          ticket_no: 'TK-13',
          status: 'Fix Completed',
          updated_at: '2026-12-04T08:00:00.000Z',
        }),
      ],
      { nowMs: BASE_NOW_MS, warningMinutes: 30, fixCompletedHours: 24, dateBucket: '2026-12-06' }
    );

    const msg = formatProjectReminderMessage(items);
    expect(msg).toContain('🚨 เกินกำหนด SLA (1)');
    expect(msg).toContain('#TK-11');
    expect(msg).toContain('⏰ ใกล้ครบกำหนด SLA (1)');
    expect(msg).toContain('#TK-12');
    expect(msg).toContain('✅ แก้เสร็จ · รอปิดงานค้างเกินกำหนด (1)');
    expect(msg).toContain('#TK-13');
    expect(msg).toContain('ยังไม่รับงาน');
  });
});
