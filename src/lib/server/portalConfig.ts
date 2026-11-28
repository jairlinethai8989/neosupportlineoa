import { unstable_cache } from 'next/cache';
import {
  resolveProjectById,
  resolveProjectBySlug,
  toProjectPublicConfig,
} from '@/lib/projects/projectResolver';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import type { ProjectPublicConfig } from '@/types/project';

export interface PortalPublicConfigBundle {
  project: ProjectPublicConfig;
  organizations: Array<{
    id: string;
    name: string;
    abbreviation?: string | null;
    project_id?: string | null;
  }>;
  subjectTypes: string[];
}

const getCachedProjectAssets = unstable_cache(
  async (realProjectId: string | null) => {
    let orgQuery = supabaseAdmin
      .from('organizations')
      .select('id, name, abbreviation, project_id')
      .order('name', { ascending: true });

    let subjectQuery = supabaseAdmin
      .from('ticket_subject_types')
      .select('id, name, project_id')
      .eq('is_active', true)
      .order('name', { ascending: true });

    if (realProjectId) {
      orgQuery = orgQuery.eq('project_id', realProjectId);
      subjectQuery = subjectQuery.or(`project_id.is.null,project_id.eq.${realProjectId}`);
    }

    const [{ data: organizations }, { data: subjectTypes }] = await Promise.all([
      orgQuery,
      subjectQuery,
    ]);

    return {
      organizations: organizations || [],
      subjectTypes: (subjectTypes || []).map((item) => item.name),
    };
  },
  ['neo-portal-project-assets-v1'],
  { revalidate: 60, tags: ['portal-config', 'master-data'] }
);

export async function getPortalPublicConfigBundle(input?: {
  projectSlug?: string | null;
  ticketId?: string | null;
}): Promise<PortalPublicConfigBundle | null> {
  const slug = input?.projectSlug?.trim() || null;
  const ticketId = input?.ticketId?.trim() || null;

  let project = null;

  if (!slug && ticketId) {
    const { data: ticketRow } = await supabaseAdmin
      .from('tickets')
      .select('project_id')
      .eq('id', ticketId)
      .maybeSingle();

    if (ticketRow?.project_id) {
      project = await resolveProjectById(ticketRow.project_id);
    }
  }

  if (!project) {
    project = await resolveProjectBySlug(slug);
  }

  if (!project) return null;

  const publicConfig = toProjectPublicConfig(project);
  const realProjectId = project.id === 'default-env-fallback' ? null : project.id;
  const assets = await getCachedProjectAssets(realProjectId);

  return {
    project: publicConfig,
    organizations: assets.organizations,
    subjectTypes: assets.subjectTypes,
  };
}
