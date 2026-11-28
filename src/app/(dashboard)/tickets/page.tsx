import React from 'react';
import { TicketsWorkspaceClient } from '@/components/tickets/TicketsWorkspaceClient';
import { getRequestDashboardBootstrap } from '@/lib/server/dashboardBootstrap';
import {
  getInitialTicketsWorkspaceBootstrap,
  type InitialTicketsWorkspaceBootstrap,
} from '@/lib/server/ticketsWorkspaceBootstrap';

export const dynamic = 'force-dynamic';

export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<{ customerId?: string }>;
}) {
  const resolvedParams = await searchParams;
  let initialWorkspace: InitialTicketsWorkspaceBootstrap | null = null;

  if (!resolvedParams?.customerId) {
    try {
      const bootstrap = await getRequestDashboardBootstrap();
      if (bootstrap) {
        initialWorkspace = await getInitialTicketsWorkspaceBootstrap({
          selectedProjectId: bootstrap.initialSelectedProjectId,
          scopedProjectIds: bootstrap.scopedProjectIds,
          pageSize: 50,
        });
      }
    } catch (err) {
      if (
        err &&
        typeof err === 'object' &&
        'digest' in err &&
        (err as { digest?: string }).digest === 'DYNAMIC_SERVER_USAGE'
      ) {
        throw err;
      }
      console.warn('TicketsPage SSR bootstrap fallback to client:', err);
    }
  }

  return <TicketsWorkspaceClient initialWorkspace={initialWorkspace} />;
}
