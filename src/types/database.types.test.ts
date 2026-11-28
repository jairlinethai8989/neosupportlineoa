import { describe, expect, it } from 'vitest';
import type { Database, DbFunctions, Tables } from './database.types';

describe('types/database.types contract', () => {
  it('defines strict row shapes for core v3.0 tables and RPCs', () => {
    const sampleOutbox: Tables<'outbox_events'> = {
      id: '11111111-1111-4111-8111-111111111111',
      event_type: 'realtime_broadcast',
      dedupe_key: 'ticket:new:1',
      project_id: null,
      ticket_id: null,
      payload: { ok: true },
      status: 'pending',
      attempts: 0,
      max_attempts: 5,
      next_retry_at: '2026-11-28T00:00:00Z',
      locked_at: null,
      processed_at: null,
      last_error: null,
      created_at: '2026-11-28T00:00:00Z',
    };

    const sampleTransitionArgs: DbFunctions<'transition_ticket_status_atomic'>['Args'] = {
      p_ticket_id: '11111111-1111-4111-8111-111111111111',
      p_to_status: 'In Progress',
      p_action_type: 'claim',
    };

    type CoreTableNames = keyof Database['public']['Tables'];
    const verifiedTables: CoreTableNames[] = [
      'tickets',
      'conversations',
      'messages',
      'projects',
      'project_members',
      'organizations',
      'customers',
      'outbox_events',
      'ticket_handoffs',
      'ticket_logs',
      'system_logs',
      'profiles',
      'sla_rules',
      'csat_surveys',
      'staff_evaluations',
      'staff_evaluations_360',
    ];

    expect(sampleOutbox.status).toBe('pending');
    expect(sampleTransitionArgs.p_to_status).toBe('In Progress');
    expect(verifiedTables.length).toBe(16);
  });
});
