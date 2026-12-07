import { revalidateTag } from 'next/cache';
import {
  invalidateAllLiveCaches,
  invalidateLiveCacheForProject,
} from '@/lib/cache/liveCache';
import { invalidateAllPreviewCaches } from '@/lib/reports/previewCache';

export const CACHE_TAGS = {
  masterData: 'master-data',
  reporting: 'reporting',
  liveCounts: 'live-counts',
  ticketsAll: 'tickets-all',
  inboxAll: 'inbox-all',
  userScope: (userId: string) => `user:${userId}:scope`,
  project: (projectId: string) => `project:${projectId}`,
  projectTickets: (projectId: string) => `project:${projectId}:tickets`,
  projectInbox: (projectId: string) => `project:${projectId}:inbox`,
  ticket: (ticketId: string) => `ticket:${ticketId}`,
  organizationTickets: (orgId: string) => `org:${orgId}:tickets`,
} as const;

/**
 * Next.js 16 requires a cacheLife profile as the 2nd argument to revalidateTag.
 * Safely wrapped so unit tests running outside Next.js request context do not throw.
 */
export function invalidateTagSafe(tag: string): void {
  try {
    revalidateTag(tag, { expire: 0 });
  } catch {
    // Outside Next.js request lifecycle (e.g. Vitest or CLI scripts)
  }
}

export function invalidateProjectCaches(params?: {
  projectId?: string | null;
  ticketId?: string | null;
  organizationId?: string | null;
  includeMasterData?: boolean;
}): void {
  const projectId = params?.projectId || null;

  if (projectId) {
    invalidateTagSafe(CACHE_TAGS.project(projectId));
    invalidateTagSafe(CACHE_TAGS.projectTickets(projectId));
    invalidateTagSafe(CACHE_TAGS.projectInbox(projectId));
    invalidateLiveCacheForProject(projectId);
  } else {
    invalidateAllLiveCaches();
  }

  if (params?.ticketId) {
    invalidateTagSafe(CACHE_TAGS.ticket(params.ticketId));
  }

  if (params?.organizationId) {
    invalidateTagSafe(CACHE_TAGS.organizationTickets(params.organizationId));
  }

  if (params?.includeMasterData) {
    invalidateTagSafe(CACHE_TAGS.masterData);
  }

  invalidateTagSafe(CACHE_TAGS.liveCounts);
  invalidateTagSafe(CACHE_TAGS.ticketsAll);
  invalidateTagSafe(CACHE_TAGS.inboxAll);
  invalidateTagSafe(CACHE_TAGS.reporting);
  invalidateAllPreviewCaches();
}
