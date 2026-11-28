import { z } from 'zod';
import { optionalUuidSchema, uuidSchema } from '@/modules/shared/validation';

const isoDateStringSchema = z.string().trim().min(8).max(40);

export const analyticsDashboardInputSchema = z.object({
  startDate: isoDateStringSchema,
  endDate: isoDateStringSchema,
  projectIds: z.array(uuidSchema).nullable().optional(),
});

export const dashboardExportTicketsInputSchema = z.object({
  fromIso: isoDateStringSchema,
  toIso: isoDateStringSchema,
  projectIds: z.array(uuidSchema).nullable().optional(),
  organizationId: z.string().trim().max(80).optional(),
  module: z.string().trim().max(120).optional(),
  issueType: z.string().trim().max(120).optional(),
});

export const analyticsExportTicketsInputSchema = z.object({
  startDate: isoDateStringSchema,
  endDate: isoDateStringSchema,
  projectIds: z.array(uuidSchema).nullable().optional(),
});

export const agentAnalyticsInputSchema = z.object({
  agentId: uuidSchema,
  startDate: isoDateStringSchema,
  endDate: isoDateStringSchema,
});

export const teamAnalyticsInputSchema = z.object({
  startDate: isoDateStringSchema,
  endDate: isoDateStringSchema,
});

export const staffEvaluationLookupInputSchema = z.object({
  agentId: uuidSchema,
  startDate: isoDateStringSchema,
  endDate: isoDateStringSchema,
});

export const evaluation360LookupInputSchema = z.object({
  agentId: uuidSchema,
  startDate: isoDateStringSchema,
  endDate: isoDateStringSchema,
  period: z.string().trim().min(4).max(32),
  evaluatorRole: z.enum(['lead', 'peer', 'user', 'self']),
});

export const customersListInputSchema = z.object({
  page: z.number().int().min(1).optional().default(1),
  pageSize: z.number().int().min(1).max(100).optional().default(30),
  search: z.string().trim().max(200).optional().default(''),
  sortKey: z.string().trim().max(50).optional().default('created_at'),
  sortDirection: z.enum(['asc', 'desc']).optional().default('desc'),
  projectIds: z.array(uuidSchema).nullable().optional(),
});

export const customerHistoryInputSchema = z.object({
  customerId: uuidSchema,
  projectIds: z.array(uuidSchema).nullable().optional(),
});

export const updateProfileQuickRepliesInputSchema = z.object({
  quickReplies: z.array(z.string().trim().max(1000)).max(100).optional(),
  resolutionTemplates: z.array(z.string().trim().max(1000)).max(100).optional(),
});

export const optionalOrganizationIdSchema = optionalUuidSchema;

export type AnalyticsDashboardInput = z.infer<typeof analyticsDashboardInputSchema>;
export type DashboardExportTicketsInput = z.infer<typeof dashboardExportTicketsInputSchema>;
export type AnalyticsExportTicketsInput = z.infer<typeof analyticsExportTicketsInputSchema>;
export type AgentAnalyticsInput = z.infer<typeof agentAnalyticsInputSchema>;
export type TeamAnalyticsInput = z.infer<typeof teamAnalyticsInputSchema>;
export type StaffEvaluationLookupInput = z.infer<typeof staffEvaluationLookupInputSchema>;
export type Evaluation360LookupInput = z.infer<typeof evaluation360LookupInputSchema>;
export type CustomersListInput = z.infer<typeof customersListInputSchema>;
export type CustomerHistoryInput = z.infer<typeof customerHistoryInputSchema>;
export type UpdateProfileQuickRepliesInput = z.infer<typeof updateProfileQuickRepliesInputSchema>;
