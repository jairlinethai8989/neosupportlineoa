import { describe, expect, it } from 'vitest';
import {
  listAuditLogsInputSchema,
  masterTableSchema,
  saveSlaRulesInputSchema,
} from './schemas';

describe('modules/settings schemas', () => {
  it('only allows whitelisted master tables (blocks arbitrary table injection)', () => {
    expect(masterTableSchema.safeParse('organizations').success).toBe(true);
    expect(masterTableSchema.safeParse('ticket_modules').success).toBe(true);
    expect(masterTableSchema.safeParse('profiles').success).toBe(false);
    expect(masterTableSchema.safeParse('outbox_events').success).toBe(false);
  });

  it('validates SLA rules and audit log filters', () => {
    const sla = saveSlaRulesInputSchema.safeParse({
      rules: [
        {
          priority: 'Critical',
          response_time_minutes: '15',
          resolution_time_minutes: '120',
        },
      ],
    });
    expect(sla.success).toBe(true);

    const badAudit = listAuditLogsInputSchema.safeParse({
      tab: 'unknown',
      limit: 1000,
    });
    expect(badAudit.success).toBe(false);
  });
});
