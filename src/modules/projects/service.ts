import 'server-only';
import {
  invalidateProjectResolverCache,
  resolveProjectById,
  resolveProjectBySlug,
  toProjectPublicConfig,
} from '@/lib/projects/projectResolver';
import {
  assertUserProjectAccess,
  getUserProjectScope,
  resolveScopedProjectIds,
  type UserProjectScope,
} from '@/lib/projects/projectAccess';
import { invalidateProjectCaches, invalidateTagSafe } from '@/modules/shared/cache';

export const PROJECT_CACHE_TAGS = {
  all: 'projects',
  portalConfig: 'portal-config',
} as const;

export function invalidateAllProjectCaches(projectId?: string | null): void {
  invalidateProjectResolverCache();
  invalidateTagSafe(PROJECT_CACHE_TAGS.all);
  invalidateTagSafe(PROJECT_CACHE_TAGS.portalConfig);
  invalidateProjectCaches({
    projectId: projectId ?? null,
    includeMasterData: true,
  });
}

export {
  assertUserProjectAccess,
  getUserProjectScope,
  resolveProjectById,
  resolveProjectBySlug,
  resolveScopedProjectIds,
  toProjectPublicConfig,
  type UserProjectScope,
};
