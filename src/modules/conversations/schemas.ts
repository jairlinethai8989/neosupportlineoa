import { z } from 'zod';
import { optionalUuidSchema, uuidSchema } from '@/modules/shared/validation';

export const listInboxConversationsSchema = z.object({
  page: z.number().int().min(1).optional().default(1),
  pageSize: z.number().int().min(1).max(50).optional().default(10),
  filter: z.enum(['all', 'active', 'tickets']).optional().default('all'),
  search: z.string().trim().max(200).optional().default(''),
  projectIds: z.array(uuidSchema).nullable().optional(),
  cursor: z
    .object({
      lastMessageAt: z.string().trim(),
      id: uuidSchema,
    })
    .nullable()
    .optional(),
});

export const getInboxThreadSchema = z.object({
  conversationId: uuidSchema,
  ticketId: optionalUuidSchema,
  limit: z.number().int().min(1).max(200).optional().default(50),
  beforeCreatedAt: z.string().trim().nullish(),
});

export const linkConversationTicketSchema = z.object({
  conversationId: uuidSchema,
  ticketId: uuidSchema,
});

export type ListInboxConversationsInput = z.infer<typeof listInboxConversationsSchema>;
export type GetInboxThreadInput = z.infer<typeof getInboxThreadSchema>;
export type LinkConversationTicketInput = z.infer<typeof linkConversationTicketSchema>;
