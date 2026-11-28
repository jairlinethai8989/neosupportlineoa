import { z } from 'zod';
import { TICKET_STATUSES } from './businessRules';
import { ValidationError } from './errors';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const uuidSchema = z
  .string()
  .trim()
  .regex(UUID_PATTERN, 'Invalid UUID format');

export const optionalUuidSchema = uuidSchema.nullish();

export const ticketStatusSchema = z.enum(TICKET_STATUSES);

export const ticketPrioritySchema = z.enum([
  'Low',
  'Medium',
  'High',
  'Critical',
  'ต่ำ',
  'ปกติ',
  'สูง',
  'วิกฤต',
]);

export const impactLevelSchema = z.enum(['major', 'minor']);

export const workgroupCategorySchema = z.enum([
  'system_fix',
  'data_sync',
  'master_config',
  'enhancement',
  'training',
  'report_request',
  'uncategorized',
]);

export function nonEmptyText(maxLength = 2000) {
  return z.string().trim().min(1, 'Field cannot be empty').max(maxLength);
}

/**
 * Parses unknown input with a Zod schema and throws a typed ValidationError
 * containing human-readable field paths and messages on failure.
 */
export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    const first = issues[0];
    const summary = first?.path
      ? `Invalid "${first.path}": ${first.message}`
      : first?.message || 'Invalid input';
    throw new ValidationError(summary, issues);
  }
  return parsed.data;
}
