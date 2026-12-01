import { describe, expect, it, vi } from 'vitest';
import type { InboxConversation } from '@/types/inbox';

vi.mock('@/modules/conversations/actions', () => ({
  listInboxConversationsAction: vi.fn(),
  getInboxConversationByIdAction: vi.fn(),
}));

vi.mock('@/modules/projects/actions', () => ({
  getCompanySettingsFallbackAction: vi.fn(),
  getMyProfileAction: vi.fn(),
  listDepartmentsAction: vi.fn(),
  listOrganizationsAction: vi.fn(),
  sendMyPresenceHeartbeatAction: vi.fn(),
  updateMyPresenceStatusAction: vi.fn(),
}));

vi.mock('@/modules/auth/actions', () => ({
  recordLoginSuccessAction: vi.fn(),
  recordLoginFailureAction: vi.fn(),
  recordLogoutAction: vi.fn(),
}));

import { isConversationActiveLike, sortConversations, upsertConversation } from './useRealtimeInbox';

function makeConversation(
  overrides: Partial<InboxConversation> = {}
): InboxConversation {
  return {
    id: overrides.id ?? 'conv-1',
    customer_id: overrides.customer_id ?? 'cust-1',
    status: overrides.status ?? 'active',
    current_ticket_id: overrides.current_ticket_id ?? null,
    is_active: overrides.is_active ?? true,
    last_message_at: overrides.last_message_at ?? new Date(0).toISOString(),
    customers: overrides.customers ?? null,
    ticket_data: overrides.ticket_data ?? null,
  };
}

describe('useRealtimeInbox helpers', () => {
  it('detects active-like conversations by status', () => {
    expect(isConversationActiveLike(makeConversation({ status: 'in_progress', is_active: false }))).toBe(true);
    expect(isConversationActiveLike(makeConversation({ status: 'closed', is_active: false }))).toBe(false);
  });

  it('excludes conversations with closed or resolved tickets', () => {
    const activeConv = makeConversation({
      status: 'active',
      ticket_data: { id: 't1', ticket_no: 'T-100', subject: 'Problem', status: 'In Progress' }
    });
    const closedConv = makeConversation({
      status: 'active',
      ticket_data: { id: 't2', ticket_no: 'T-200', subject: 'Solved', status: 'Resolved' }
    });
    
    expect(isConversationActiveLike(activeConv)).toBe(true);
    expect(isConversationActiveLike(closedConv)).toBe(false);
  });

  it('sorts by last_message_at desc', () => {
    const items = [
      makeConversation({ id: 'a', last_message_at: '2026-01-01T00:00:00.000Z' }),
      makeConversation({ id: 'b', last_message_at: '2026-01-02T00:00:00.000Z' }),
    ];
    expect(sortConversations(items).map((item) => item.id)).toEqual(['b', 'a']);
  });

  it('upserts and caps max items', () => {
    const current = [
      makeConversation({ id: 'a', last_message_at: '2026-01-01T00:00:00.000Z' }),
      makeConversation({ id: 'b', last_message_at: '2026-01-02T00:00:00.000Z' }),
    ];
    const updated = makeConversation({ id: 'a', last_message_at: '2026-01-03T00:00:00.000Z' });

    const result = upsertConversation(current, updated, 2);
    expect(result.map((item) => item.id)).toEqual(['a', 'b']);
  });
});
