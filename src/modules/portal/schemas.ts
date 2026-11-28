import { z } from 'zod';
import { optionalUuidSchema } from '@/modules/shared/validation';

export const portalRegistrationOptionsInputSchema = z.object({
  projectId: optionalUuidSchema,
});

export type PortalRegistrationOptionsInput = z.infer<
  typeof portalRegistrationOptionsInputSchema
>;

export interface PortalRegistrationOptions {
  organizations: Array<{
    id: string;
    name: string;
    code?: string | null;
    project_id?: string | null;
  }>;
  departments: Array<{
    id: string;
    name: string;
    dept_type?: string | null;
    is_active?: boolean | null;
  }>;
  positions: Array<{
    id: string;
    name: string;
  }>;
}
