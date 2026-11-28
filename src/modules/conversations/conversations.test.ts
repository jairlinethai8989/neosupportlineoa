import { describe, expect, it } from 'vitest';
import {
  getInboxThreadSchema,
  linkConversationTicketSchema,
  listInboxConversationsSchema,
} from './schemas';
import { parseInput } from '@/modules/shared/validation';
import { ValidationError } from '@/modules/shared/errors';

const SAMPLE_UUID = '11111111-2222-3333-4444-555555555555';
const SAMPLE_UUID_2 = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

describe('modules/conversations schemas', () => {
  it('applies defaults on listInboxConversationsSchema', () => {
    const parsed = parseInput(listInboxConversationsSchema, {});
    expect(parsed.page).toBe(1);
    expect(parsed.pageSize).toBe(10);
    expect(parsed.filter).toBe('all');
    expect(parsed.search).toBe('');
  });

  it('rejects out-of-range pageSize or invalid filter', () => {
    expect(() =>
      parseInput(listInboxConversationsSchema, { pageSize: 200 })
    ).toThrow(ValidationError);

    expect(() =>
      parseInput(listInboxConversationsSchema, { filter: 'invalid' })
    ).toThrow(ValidationError);
  });

  it('validates thread and link schemas', () => {
    const thread = parseInput(getInboxThreadSchema, {
      conversationId: SAMPLE_UUID,
      ticketId: SAMPLE_UUID_2,
    });
    expect(thread.limit).toBe(50);

    const link = parseInput(linkConversationTicketSchema, {
      conversationId: SAMPLE_UUID,
      ticketId: SAMPLE_UUID_2,
    });
    expect(link.ticketId).toBe(SAMPLE_UUID_2);

    expect(() =>
      parseInput(linkConversationTicketSchema, {
        conversationId: 'bad',
        ticketId: SAMPLE_UUID_2,
      })
    ).toThrow(ValidationError);
  });
});
