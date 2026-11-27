import { NextResponse } from 'next/server';
import {
  resolveProjectById,
  resolveProjectBySlug,
  toProjectPublicConfig,
} from '@/lib/projects/projectResolver';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import type { ProjectPublicConfig } from '@/types/project';

interface CachedPortalPayload {
  project: ProjectPublicConfig;
  organizations: Array<{
    id: string;
    name: string;
    abbreviation?: string | null;
    project_id?: string | null;
  }>;
  subjectTypes: string[];
  expiresAt: number;
}

const PORTAL_CONFIG_CACHE_TTL_MS = 60_000;
const portalConfigCache = new Map<string, CachedPortalPayload>();

const CACHE_HEADERS = {
  'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
};

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const slug = searchParams.get('project');
    const ticketId = searchParams.get('ticketId');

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

    if (!project) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    const cacheKey = project.id || 'default-env-fallback';
    const cached = portalConfigCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return NextResponse.json(
        {
          project: cached.project,
          organizations: cached.organizations,
          subjectTypes: cached.subjectTypes,
        },
        { headers: CACHE_HEADERS }
      );
    }

    const publicConfig = toProjectPublicConfig(project);
    const realProjectId = project.id === 'default-env-fallback' ? null : project.id;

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

    const payload = {
      project: publicConfig,
      organizations: organizations || [],
      subjectTypes: (subjectTypes || []).map((item) => item.name),
    };

    portalConfigCache.set(cacheKey, {
      ...payload,
      expiresAt: Date.now() + PORTAL_CONFIG_CACHE_TTL_MS,
    });

    return NextResponse.json(payload, { headers: CACHE_HEADERS });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load project config';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
