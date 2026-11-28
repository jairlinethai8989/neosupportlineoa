import { describe, expect, it } from 'vitest';
import {
  createInternalTicketSchema,
  listWorkspaceTicketsSchema,
  transitionTicketSchema,
  updateTicketFieldSchema,
} from './schemas';
import { parseInput } from '@/modules/shared/validation';
import { ValidationError } from '@/modules/shared/errors';

const SAMPLE_UUID = '11111111-2222-3333-4444-555555555555';

describe('modules/tickets schemas', () => {
  it('validates createInternalTicketSchema with defaults', () => {
    const parsed = parseInput(createInternalTicketSchema, {
      organizationId: SAMPLE_UUID,
      subject: '  HIS Printer stuck  ',
      priority: 'High',
    });

    expect(parsed.subject).toBe('HIS Printer stuck');
    expect(parsed.impactLevel).toBe('minor');
    expect(parsed.workgroupCategory).toBe('uncategorized');
    expect(parsed.attachmentUrls).toEqual([]);
  });

  it('rejects empty subjects and non-UUID organizationId', () => {
    expect(() =>
      parseInput(createInternalTicketSchema, {
        organizationId: 'not-a-uuid',
        subject: 'Valid',
      })
    ).toThrow(ValidationError);

    expect(() =>
      parseInput(createInternalTicketSchema, {
        organizationId: SAMPLE_UUID,
        subject: '   ',
      })
    ).toThrow(ValidationError);
  });

  it('validates transitionTicketSchema and rejects illegal status names', () => {
    const valid = parseInput(transitionTicketSchema, {
      ticketId: SAMPLE_UUID,
      targetStatus: 'Escalated',
      note: 'Send to HIS dev team',
    });
    expect(valid.targetStatus).toBe('Escalated');
    expect(valid.expiresInHours).toBe(72);

    expect(() =>
      parseInput(transitionTicketSchema, {
        ticketId: SAMPLE_UUID,
        targetStatus: 'SuperInvalidStatus',
      })
    ).toThrow(ValidationError);
  });

  it('restricts updateTicketFieldSchema to whitelisted metadata columns', () => {
    const ok = parseInput(updateTicketFieldSchema, {
      ticketId: SAMPLE_UUID,
      field: 'priority',
      value: 'Critical',
    });
    expect(ok.field).toBe('priority');

    expect(() =>
      parseInput(updateTicketFieldSchema, {
        ticketId: SAMPLE_UUID,
        field: 'assigned_agent_id',
        value: SAMPLE_UUID,
      })
    ).toThrow(ValidationError);
  });

  it('validates listWorkspaceTicketsSchema bounds', () => {
    const parsed = parseInput(listWorkspaceTicketsSchema, {});
    expect(parsed.limit).toBe(50);
    expect(parsed.page).toBe(1);
    expect(parsed.sortDirection).toBe('desc');

    expect(() =>
      parseInput(listWorkspaceTicketsSchema, { limit: 999 })
    ).toThrow(ValidationError);
  });
});
