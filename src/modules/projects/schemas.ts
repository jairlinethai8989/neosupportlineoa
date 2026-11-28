import { z } from 'zod';
import { nonEmptyText, uuidSchema } from '@/modules/shared/validation';

const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export function sanitizeProjectSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export const createProjectSchema = z.object({
  name: nonEmptyText(120),
  code: z
    .string()
    .trim()
    .min(2, 'Project code must be at least 2 characters')
    .max(16)
    .transform((v) => v.toUpperCase()),
  slug: z
    .string()
    .trim()
    .min(2, 'Slug must be at least 2 characters')
    .max(64)
    .transform(sanitizeProjectSlug)
    .refine((v) => v.length >= 2, 'Slug must contain alphanumeric characters'),
  organization_label: z.string().trim().max(60).optional().default('โรงพยาบาล'),
  logo_url: z.string().trim().url().nullish().or(z.literal('')),
  primary_color: z
    .string()
    .trim()
    .regex(HEX_COLOR_PATTERN, 'Invalid hex color')
    .optional()
    .default('#0066ff'),
  line_channel_id: z.string().trim().max(120).nullish(),
  line_channel_secret: z.string().trim().max(256).nullish(),
  line_channel_access_token: z.string().trim().max(512).nullish(),
  line_liff_id: z.string().trim().max(120).nullish(),
  line_bot_id: z.string().trim().max(120).nullish(),
  line_staff_group_id: z.string().trim().max(120).nullish(),
  notify_on_customer_message: z.boolean().optional().default(false),
});

export const updateProjectSchema = z.object({
  id: uuidSchema,
  name: nonEmptyText(120).optional(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(16)
    .transform((v) => v.toUpperCase())
    .optional(),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .transform(sanitizeProjectSlug)
    .refine((v) => v.length >= 2, 'Slug must contain alphanumeric characters')
    .optional(),
  organization_label: z.string().trim().max(60).optional(),
  logo_url: z.string().trim().nullish(),
  primary_color: z.string().trim().regex(HEX_COLOR_PATTERN).optional(),
  line_channel_id: z.string().trim().max(120).nullish(),
  line_channel_secret: z.string().trim().max(256).nullish(),
  line_channel_access_token: z.string().trim().max(512).nullish(),
  line_liff_id: z.string().trim().max(120).nullish(),
  line_bot_id: z.string().trim().max(120).nullish(),
  line_staff_group_id: z.string().trim().max(120).nullish(),
  notify_on_customer_message: z.boolean().optional(),
  is_active: z.boolean().optional(),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
