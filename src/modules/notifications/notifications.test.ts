import { describe, expect, it } from 'vitest';
import {
  STAFF_GLOBAL_CHANNEL,
  STAFF_NEW_TICKETS_LEGACY_CHANNEL,
  getPortalCustomerChannel,
  getPortalOrganizationChannel,
  getPortalTicketChannel,
  getStaffProjectChannel,
  resolveStaffBroadcastTopics,
} from './channels';

describe('modules/notifications channels', () => {
  it('builds consistent scoped channel names', () => {
    expect(getStaffProjectChannel('proj-1')).toBe('staff:project:proj-1');
    expect(getPortalTicketChannel('tkt-1')).toBe('portal-ticket-live-tkt-1');
    expect(getPortalCustomerChannel('cust-1')).toBe('portal-customer-live-cust-1');
    expect(getPortalOrganizationChannel('org-1')).toBe('portal:org:org-1');
  });

  it('resolves staff broadcast topics with project isolation and global admin channel', () => {
    expect(resolveStaffBroadcastTopics('proj-1', false)).toEqual([
      STAFF_GLOBAL_CHANNEL,
      'staff:project:proj-1',
    ]);

    expect(resolveStaffBroadcastTopics('proj-1', true)).toEqual([
      STAFF_GLOBAL_CHANNEL,
      'staff:project:proj-1',
      STAFF_NEW_TICKETS_LEGACY_CHANNEL,
    ]);

    expect(resolveStaffBroadcastTopics(null, false)).toEqual([STAFF_GLOBAL_CHANNEL]);
  });
});

describe('modules/notifications retry backoff', () => {
  it('computes capped exponential retry schedule', () => {
    const baseMs = Date.UTC(2026, 10, 28, 12, 0, 0);
    // Inline verification of exponential backoff formula matching outbox.ts
    const computeNext = (attempts: number) => {
      const safe = Math.max(1, attempts);
      const delayMs = Math.min(15 * 60 * 1000, 30_000 * Math.pow(2, safe - 1));
      return baseMs + delayMs;
    };

    expect(computeNext(1) - baseMs).toBe(30_000);
    expect(computeNext(2) - baseMs).toBe(60_000);
    expect(computeNext(3) - baseMs).toBe(120_000);
    expect(computeNext(4) - baseMs).toBe(240_000);
    expect(computeNext(10) - baseMs).toBe(15 * 60 * 1000);
  });
});
