import { z } from 'zod';
import {
  impactLevelSchema,
  nonEmptyText,
  optionalUuidSchema,
  ticketPrioritySchema,
  ticketStatusSchema,
  uuidSchema,
  workgroupCategorySchema,
} from '@/modules/shared/validation';

export const createInternalTicketSchema = z.object({
  organizationId: uuidSchema,
  projectId: optionalUuidSchema,
  subject: nonEmptyText(200),
  description: z.string().trim().max(4000).optional().default(''),
  priority: ticketPrioritySchema.default('Medium'),
  impactLevel: impactLevelSchema.default('minor'),
  workgroupCategory: workgroupCategorySchema.default('uncategorized'),
  impactDescription: z.string().trim().max(500).nullish(),
  attachmentUrls: z.array(z.string().trim().url()).max(10).optional().default([]),
});

export const transitionTicketSchema = z.object({
  ticketId: uuidSchema,
  targetStatus: ticketStatusSchema,
  note: z.string().trim().max(2000).nullish(),
  escalationToken: z.string().trim().max(120).nullish(),
  expiresInHours: z.number().int().min(1).max(720).optional().default(72),
});

export const updateTicketFieldSchema = z.object({
  ticketId: uuidSchema,
  field: z.enum(['priority', 'department', 'module']),
  value: z.string().trim().max(200),
});

export const listWorkspaceTicketsSchema = z.object({
  fromIso: z.string().trim().optional(),
  toIso: z.string().trim().optional(),
  limit: z.number().int().min(1).max(200).optional().default(50),
  page: z.number().int().min(1).optional().default(1),
  searchTerm: z.string().trim().max(200).optional().default(''),
  sortKey: z.string().trim().max(50).optional().default('created_at'),
  sortDirection: z.enum(['asc', 'desc']).optional().default('desc'),
  projectIds: z.array(uuidSchema).nullable().optional(),
});

export type CreateInternalTicketInput = z.infer<typeof createInternalTicketSchema>;
export type TransitionTicketInput = z.infer<typeof transitionTicketSchema>;
export type UpdateTicketFieldInput = z.infer<typeof updateTicketFieldSchema>;
export type ListWorkspaceTicketsInput = z.infer<typeof listWorkspaceTicketsSchema>;
