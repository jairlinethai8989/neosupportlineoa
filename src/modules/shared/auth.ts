import 'server-only';
import { headers } from 'next/headers';
import { createSupabaseServerClient } from '@/lib/supabase-server';
import {
  MIDDLEWARE_USER_HEADER,
  verifyEdgeAuthUserId,
} from '@/lib/auth/edgeAuthHeader';
import {
  getUserProjectScope,
  resolveScopedProjectIds,
  type UserProjectScope,
} from '@/lib/projects/projectAccess';
import { ForbiddenError, UnauthorizedError } from './errors';

export type StaffRole = 'Administrator' | 'Agent' | 'Viewer';

export interface AuthenticatedStaffContext {
  userId: string;
  scope: UserProjectScope;
}

/**
 * Resolves the authenticated staff user ID from the Edge-verified HMAC header
 * (fast path, 0ms) or falls back to Supabase Auth server verification.
 */
export async function requireStaffUserId(): Promise<string> {
  try {
    const headerStore = await headers();
    const verifiedUid = await verifyEdgeAuthUserId(
      headerStore.get(MIDDLEWARE_USER_HEADER)
    );
    if (verifiedUid) {
      return verifiedUid;
    }
  } catch {
    // Fallback to cookie-based auth when headers() is unavailable
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    throw new UnauthorizedError('Unauthorized: invalid or expired session');
  }

  return user.id;
}

export async function requireStaffContext(): Promise<AuthenticatedStaffContext> {
  const userId = await requireStaffUserId();
  const scope = await getUserProjectScope(userId);
  return { userId, scope };
}

export async function requireStaffRole(
  allowedRoles: readonly StaffRole[]
): Promise<AuthenticatedStaffContext> {
  const ctx = await requireStaffContext();
  if (!allowedRoles.includes(ctx.scope.role as StaffRole)) {
    throw new ForbiddenError(
      `Forbidden: requires role ${allowedRoles.join(' or ')}`
    );
  }
  return ctx;
}

export async function requireAgentOrAdmin(): Promise<AuthenticatedStaffContext> {
  return requireStaffRole(['Agent', 'Administrator']);
}

export async function requireAdmin(): Promise<AuthenticatedStaffContext> {
  return requireStaffRole(['Administrator']);
}

export async function requireProjectAccess(
  userId: string,
  projectId: string | null | undefined
): Promise<UserProjectScope> {
  const scope = await getUserProjectScope(userId);
  if (projectId && !scope.isAdmin && !scope.projectIds.includes(projectId)) {
    throw new ForbiddenError('Forbidden: you do not have access to this project');
  }
  return scope;
}

export async function resolveAuthorizedProjectFilter(
  userId: string,
  requestedProjectId?: string | null
): Promise<{ scope: UserProjectScope; projectIds: string[] | null }> {
  try {
    return await resolveScopedProjectIds(userId, requestedProjectId);
  } catch (error) {
    throw new ForbiddenError(
      error instanceof Error ? error.message : 'Forbidden project scope'
    );
  }
}
