import 'server-only';
import { unstable_cache } from 'next/cache';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { CACHE_TAGS } from '@/modules/shared/cache';
import { DomainError } from '@/modules/shared/errors';
import { parseInput } from '@/modules/shared/validation';
import {
  portalRegistrationOptionsInputSchema,
  type PortalRegistrationOptions,
  type PortalRegistrationOptionsInput,
} from './schemas';

/**
 * Fetches master dropdown options for LIFF Portal customer registration
 * (Organizations scoped to project, active organization Departments, Positions).
 * Cached across serverless instances with tag invalidation on master-data / project updates.
 */
export async function getPortalRegistrationOptionsServer(
  input?: PortalRegistrationOptionsInput
): Promise<PortalRegistrationOptions> {
  const parsed = parseInput(portalRegistrationOptionsInputSchema, input ?? {});
  const projectId = parsed.projectId || null;

  const cacheTags = [
    CACHE_TAGS.masterData,
    ...(projectId ? [CACHE_TAGS.project(projectId)] : []),
  ];

  const cachedFetcher = unstable_cache(
    async (): Promise<PortalRegistrationOptions> => {
      let orgQuery = supabaseAdmin
        .from('organizations')
        .select('id, name, code, project_id')
        .order('name', { ascending: true });

      if (projectId) {
        orgQuery = orgQuery.eq('project_id', projectId);
      }

      const [orgRes, deptRes, posRes] = await Promise.all([
        orgQuery,
        supabaseAdmin
          .from('departments')
          .select('id, name, dept_type, is_active')
          .eq('dept_type', 'organization')
          .eq('is_active', true)
          .order('name', { ascending: true }),
        supabaseAdmin
          .from('positions')
          .select('id, name')
          .order('name', { ascending: true }),
      ]);

      if (orgRes.error) throw new DomainError('INTERNAL_ERROR', orgRes.error.message, 500);
      if (deptRes.error) throw new DomainError('INTERNAL_ERROR', deptRes.error.message, 500);
      if (posRes.error) throw new DomainError('INTERNAL_ERROR', posRes.error.message, 500);

      return {
        organizations: (orgRes.data || []) as PortalRegistrationOptions['organizations'],
        departments: (deptRes.data || []) as PortalRegistrationOptions['departments'],
        positions: (posRes.data || []) as PortalRegistrationOptions['positions'],
      };
    },
    ['portal:registration-options', projectId || 'all'],
    {
      revalidate: 60,
      tags: cacheTags,
    }
  );

  return cachedFetcher();
}
