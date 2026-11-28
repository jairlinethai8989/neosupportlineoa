import { describe, expect, it } from 'vitest';
import {
  canCustomerViewPortalTicket,
  canTransitionTicketStatus,
  normalizeTicketStatus,
  shouldPreserveStatusOnCustomerReply,
} from './businessRules';
import {
  DomainError,
  ForbiddenError,
  InvalidTransitionError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
  isDomainError,
  toHttpStatus,
} from './errors';
import { nonEmptyText, parseInput, ticketStatusSchema, uuidSchema } from './validation';
import { z } from 'zod';

describe('modules/shared businessRules', () => {
  it('normalizes canonical and legacy ticket statuses', () => {
    expect(normalizeTicketStatus('new')).toBe('New');
    expect(normalizeTicketStatus('IN PROGRESS')).toBe('In Progress');
    expect(normalizeTicketStatus('assigned')).toBe('In Progress');
    expect(normalizeTicketStatus('fix completed')).toBe('Fix Completed');
    expect(normalizeTicketStatus('unknown')).toBeNull();
  });

  it('validates Ticket Handoff State Machine transitions', () => {
    expect(canTransitionTicketStatus('New', 'In Progress')).toBe(true);
    expect(canTransitionTicketStatus('In Progress', 'Escalated')).toBe(true);
    expect(canTransitionTicketStatus('Escalated', 'Fix Completed')).toBe(true);
    expect(canTransitionTicketStatus('Fix Completed', 'In Progress')).toBe(true);
    expect(canTransitionTicketStatus('Fix Completed', 'Resolved')).toBe(true);
    expect(canTransitionTicketStatus('New', 'Fix Completed')).toBe(false);
    expect(canTransitionTicketStatus('Closed', 'Escalated')).toBe(false);
  });

  it('enforces Decision 2A: preserves Pending and Escalated status on customer reply', () => {
    expect(shouldPreserveStatusOnCustomerReply('Pending')).toBe(true);
    expect(shouldPreserveStatusOnCustomerReply('pending')).toBe(true);
    expect(shouldPreserveStatusOnCustomerReply('Escalated')).toBe(true);
    expect(shouldPreserveStatusOnCustomerReply('In Progress')).toBe(false);
    expect(shouldPreserveStatusOnCustomerReply('New')).toBe(false);
    expect(shouldPreserveStatusOnCustomerReply('Resolved')).toBe(false);
  });

  it('enforces Decision 1B: allows same-hospital customers to view organization tickets', () => {
    expect(
      canCustomerViewPortalTicket({
        viewerCustomerId: 'cust-1',
        viewerOrganizationId: 'org-a',
        ticketCustomerId: 'cust-2',
        ticketOrganizationId: 'org-a',
      })
    ).toBe(true);

    expect(
      canCustomerViewPortalTicket({
        viewerCustomerId: 'cust-1',
        viewerOrganizationId: 'org-a',
        ticketCustomerId: 'cust-2',
        ticketOrganizationId: 'org-b',
      })
    ).toBe(false);

    expect(
      canCustomerViewPortalTicket({
        viewerCustomerId: 'cust-1',
        viewerOrganizationId: null,
        ticketCustomerId: 'cust-1',
        ticketOrganizationId: 'org-b',
      })
    ).toBe(true);
  });
});

describe('modules/shared errors & validation', () => {
  it('maps domain errors to expected HTTP status codes', () => {
    expect(toHttpStatus(new UnauthorizedError())).toBe(401);
    expect(toHttpStatus(new ForbiddenError())).toBe(403);
    expect(toHttpStatus(new NotFoundError())).toBe(404);
    expect(toHttpStatus(new ValidationError())).toBe(400);
    expect(toHttpStatus(new InvalidTransitionError('New', 'Closed'))).toBe(422);
    expect(toHttpStatus(new Error('raw'))).toBe(500);
    expect(isDomainError(new DomainError('CONFLICT', 'dup', 409))).toBe(true);
  });

  it('parses valid input and throws typed ValidationError on invalid input', () => {
    const schema = z.object({
      id: uuidSchema,
      subject: nonEmptyText(100),
      status: ticketStatusSchema,
    });

    const valid = parseInput(schema, {
      id: '11111111-2222-3333-4444-555555555555',
      subject: '  Printer offline  ',
      status: 'New',
    });
    expect(valid.subject).toBe('Printer offline');

    expect(() =>
      parseInput(schema, {
        id: 'not-a-uuid',
        subject: '',
        status: 'New',
      })
    ).toThrow(ValidationError);
  });
});
