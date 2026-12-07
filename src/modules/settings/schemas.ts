import { z } from 'zod';
import { optionalUuidSchema, uuidSchema } from '@/modules/shared/validation';

export const MASTER_TABLES = [
  'organizations',
  'departments',
  'positions',
  'ticket_modules',
  'ticket_issue_types',
  'ticket_subject_types',
  'line_groups',
] as const;

export type MasterTableName = (typeof MASTER_TABLES)[number];

export const masterTableSchema = z.enum(MASTER_TABLES);

export const listAuditLogsInputSchema = z.object({
  tab: z.enum(['ticket', 'system']),
  agentId: z.string().trim().optional().default('all'),
  actionType: z.string().trim().optional().default('all'),
  limit: z.number().int().min(1).max(500).optional().default(100),
});

export const saveBrandingInputSchema = z.object({
  id: optionalUuidSchema,
  company_name: z.string().trim().max(200).nullish(),
  logo_url: z.string().trim().max(2000).nullish(),
  active_threshold_minutes: z.number().int().min(1).max(1440).optional(),
});

export const slaRuleInputSchema = z.object({
  id: optionalUuidSchema,
  priority: z.string().trim().min(1).max(40),
  response_time_minutes: z.coerce.number().int().min(1).max(100000),
  resolution_time_minutes: z.coerce.number().int().min(1).max(500000),
});

export const saveSlaRulesInputSchema = z.object({
  rules: z.array(slaRuleInputSchema).max(50),
});

export const createMasterItemInputSchema = z.object({
  table: masterTableSchema,
  activeTab: z.string().trim().max(40),
  payload: z.record(z.string(), z.unknown()),
});

export const updateMasterItemInputSchema = z.object({
  table: masterTableSchema,
  activeTab: z.string().trim().max(40),
  id: uuidSchema,
  updateData: z.record(z.string(), z.unknown()),
});

export const toggleMasterItemInputSchema = z.object({
  table: masterTableSchema,
  id: uuidSchema,
  nextActive: z.boolean(),
});

export const saveGoogleSheetsUrlInputSchema = z.object({
  settingsId: uuidSchema,
  googleSheetsUrl: z.string().trim().max(2000),
});

export const updateMyProfileInputSchema = z.object({
  full_name: z.string().trim().max(200).optional(),
  avatar_url: z.string().trim().max(2000).nullish(),
  department: z.string().trim().max(200).nullish(),
  landing_page: z.string().trim().max(40).nullish(),
  theme_color: z.string().trim().max(40).nullish(),
  signature_url: z.string().trim().max(2000).nullish(),
  quick_replies: z.array(z.string()).max(100).optional(),
  resolution_templates: z.array(z.string()).max(100).optional(),
  auto_logout_minutes: z.number().int().min(0).max(1440).optional(),
});

export const updateStaffPermissionsInputSchema = z.object({
  staffId: uuidSchema,
  staffName: z.string().trim().max(200).optional(),
  permissions: z.record(z.string(), z.string()),
});

export const recordAuditLogInputSchema = z.object({
  action_type: z.string().trim().min(1).max(100),
  entity_type: z.string().trim().min(1).max(100),
  entity_id: z.string().trim().max(120).optional(),
  old_data: z.unknown().optional(),
  new_data: z.unknown().optional(),
  note: z.string().trim().max(1000).optional(),
});

export const saveTicketNumberConfigInputSchema = z.object({
  project_id: optionalUuidSchema,
  prefix: z
    .string()
    .trim()
    .max(16)
    .regex(/^[A-Za-z0-9]*$/, 'Prefix ต้องเป็นตัวอักษรภาษาอังกฤษหรือตัวเลขเท่านั้น')
    .default('SRS'),
  include_org: z.boolean(),
  include_project: z.boolean(),
  date_format: z.enum(['TH_YY', 'YY', 'TH_YYMM', 'YYMM', 'YYYYMM', 'YYMMDD', 'NONE']),
  separator: z.enum(['_', '-', '/', '']),
  reset_period: z.enum(['yearly', 'monthly', 'never']),
  sequence_scope: z.enum(['per_org_project', 'per_organization', 'per_project']),
  seq_digits: z.coerce.number().int().min(3).max(6),
});

export const seedTicketSequenceInputSchema = z.object({
  project_id: optionalUuidSchema,
  organization_id: optionalUuidSchema,
  sequence_scope: z.enum(['per_org_project', 'per_organization', 'per_project']),
  reset_period: z.enum(['yearly', 'monthly', 'never']),
  last_number: z.coerce.number().int().min(0).max(9_999_999),
});

export type ListAuditLogsInput = z.infer<typeof listAuditLogsInputSchema>;
export type SaveBrandingInput = z.infer<typeof saveBrandingInputSchema>;
export type SaveSlaRulesInput = z.infer<typeof saveSlaRulesInputSchema>;
export type CreateMasterItemInput = z.infer<typeof createMasterItemInputSchema>;
export type UpdateMasterItemInput = z.infer<typeof updateMasterItemInputSchema>;
export type ToggleMasterItemInput = z.infer<typeof toggleMasterItemInputSchema>;
export type SaveGoogleSheetsUrlInput = z.infer<typeof saveGoogleSheetsUrlInputSchema>;
export type SaveTicketNumberConfigInput = z.infer<typeof saveTicketNumberConfigInputSchema>;
export type SeedTicketSequenceInput = z.infer<typeof seedTicketSequenceInputSchema>;
export type UpdateMyProfileInput = z.infer<typeof updateMyProfileInputSchema>;
export type UpdateStaffPermissionsInput = z.infer<typeof updateStaffPermissionsInputSchema>;
export type RecordAuditLogInput = z.infer<typeof recordAuditLogInputSchema>;
