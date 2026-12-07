import { unstable_cache } from 'next/cache';
import { DateTime } from 'luxon';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  ticketWorkspaceConversationSelect,
  ticketWorkspaceTicketSelect,
  ticketWorkspaceTicketSelectLegacy,
} from '@/lib/tickets/queries';
import {
  normalizeTicketWorkspaceConversations,
  normalizeTicketWorkspaceTickets,
} from '@/lib/tickets/normalizers';
import { isMissingTriageColumnError } from '@/lib/tickets/triage';
import type {
  TicketWorkspaceConversation,
  TicketWorkspaceTicket,
} from '@/types/tickets';

export interface InitialTicketsWorkspaceBootstrap {
  tickets: TicketWorkspaceTicket[];
  conversations: TicketWorkspaceConversation[];
  hasNextPage: boolean;
  scopeKey: string;
}

const PERSISTENT_OPEN_STATUSES = 'New,Assigned,In Progress,Escalated,Fix Completed,Pending';

export async function getInitialTicketsWorkspaceBootstrap(input: {
  selectedProjectId: string;
  scopedProjectIds: string[] | null;
  pageSize?: number;
}): Promise<InitialTicketsWorkspaceBootstrap> {
  const pageSize = input.pageSize || 50;
  const scopeKey = `${input.selectedProjectId}:${
    input.scopedProjectIds ? input.scopedProjectIds.join(',') : 'all'
  }`;

  if (Array.isArray(input.scopedProjectIds) && input.scopedProjectIds.length === 0) {
    return {
      tickets: [],
      conversations: [],
      hasNextPage: false,
      scopeKey,
    };
  }

  const bangkokNow = DateTime.now().setZone('Asia/Bangkok');
  const bangkokDayKey = bangkokNow.toISODate() || new Date().toISOString().slice(0, 10);
  const fromIso = bangkokNow.startOf('day').toUTC().toISO() || new Date().toISOString();
  const toIso = bangkokNow.endOf('day').toUTC().toISO() || new Date().toISOString();

  const loadCachedTickets = unstable_cache(
    async () => {
      const buildQuery = (selectClause: string) => {
        let query = supabaseAdmin.from('tickets').select(selectClause);
        if (input.scopedProjectIds && input.scopedProjectIds.length > 0) {
          query = query.in('project_id', input.scopedProjectIds);
        }
        query = query
          .or(`and(created_at.gte.${fromIso},created_at.lte.${toIso}),status.in.(${PERSISTENT_OPEN_STATUSES})`)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(0, pageSize);
        return query;
      };

      let ticketRes = await buildQuery(ticketWorkspaceTicketSelect);
      if (ticketRes.error && isMissingTriageColumnError(ticketRes.error)) {
        ticketRes = await buildQuery(ticketWorkspaceTicketSelectLegacy);
      }
      if (ticketRes.error) {
        throw ticketRes.error;
      }

      const allNormalized = normalizeTicketWorkspaceTickets(ticketRes.data || []);
      const hasNextPage = allNormalized.length > pageSize;
      const pageTickets = allNormalized.slice(0, pageSize);

      let conversations: TicketWorkspaceConversation[] = [];
      if (pageTickets.length > 0) {
        const ticketIds = pageTickets.map((t) => t.id);
        const customerIds = Array.from(
          new Set(
            pageTickets
              .map((t) => t.customer_id)
              .filter((id): id is string => Boolean(id))
          )
        );

        let convQuery = supabaseAdmin
          .from('conversations')
          .select(ticketWorkspaceConversationSelect);

        if (customerIds.length > 0) {
          convQuery = convQuery.or(
            `current_ticket_id.in.(${ticketIds.join(',')}),and(customer_id.in.(${customerIds.join(',')}),status.eq.active)`
          );
        } else {
          convQuery = convQuery.in('current_ticket_id', ticketIds);
        }

        const { data: convData } = await convQuery.order('last_message_at', { ascending: false });
        conversations = normalizeTicketWorkspaceConversations(convData || []);
      }

      return {
        tickets: pageTickets,
        conversations,
        hasNextPage,
        scopeKey,
      };
    },
    ['neo-tickets-bootstrap-v1', scopeKey, String(pageSize), bangkokDayKey],
    {
      revalidate: 15,
      tags: [
        'tickets-all',
        ...(input.scopedProjectIds || []).map((id) => `project:${id}:tickets`),
      ],
    }
  );

  return loadCachedTickets();
}
