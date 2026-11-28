'use server';

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireStaffContext } from '@/modules/shared/auth';

const ALLOWED_NOTIF_PREF_KEYS = new Set([
  'new_ticket',
  'new_message',
  'transfer',
  'sla_warning',
  'resolved',
]);

export async function updateMyNotificationSettingsAction(updates: {
  notif_sound_enabled?: boolean;
  notif_sound_mode?: string;
  notif_sound_voice?: string;
  eventKey?: string;
  eventValue?: boolean;
}) {
  const { userId } = await requireStaffContext();
  const payload: Record<string, unknown> = {};

  if (typeof updates.notif_sound_enabled === 'boolean') {
    payload.notif_sound_enabled = updates.notif_sound_enabled;
  }
  if (typeof updates.notif_sound_mode === 'string') {
    payload.notif_sound_mode = updates.notif_sound_mode;
  }
  if (typeof updates.notif_sound_voice === 'string') {
    payload.notif_sound_voice = updates.notif_sound_voice;
  }
  if (
    updates.eventKey &&
    ALLOWED_NOTIF_PREF_KEYS.has(updates.eventKey) &&
    typeof updates.eventValue === 'boolean'
  ) {
    payload[`notif_event_${updates.eventKey}`] = updates.eventValue;
  }

  if (Object.keys(payload).length === 0) return { ok: true };

  const { error } = await supabaseAdmin
    .from('profiles')
    .update(payload)
    .eq('id', userId);

  if (error) {
    throw new Error(error.message);
  }
  return { ok: true };
}

export async function listMyNotificationLogsAction() {
  const { userId, scope } = await requireStaffContext();
  let query = supabaseAdmin
    .from('ticket_logs')
    .select('*, tickets(ticket_no, subject)')
    .order('created_at', { ascending: false })
    .limit(30);

  if (!scope.isAdmin) {
    query = query.or(`to_user_id.eq.${userId},performer_id.eq.${userId}`);
  }

  const { data, error } = await query;
  if (error) {
    console.error('[notifications] listMyNotificationLogsAction error:', error.message);
    return [];
  }
  return data || [];
}

function resolveProjectFilter(
  scope: { isAdmin: boolean; projectIds: string[] },
  requested?: string[] | null
): { empty: boolean; ids: string[] | null } {
  if (Array.isArray(requested)) {
    if (requested.length === 0) return { empty: true, ids: [] };
    const allowed = scope.isAdmin
      ? requested
      : requested.filter((id) => scope.projectIds.includes(id));
    if (allowed.length === 0) return { empty: true, ids: [] };
    return { empty: false, ids: allowed };
  }
  if (scope.isAdmin) return { empty: false, ids: null };
  if (scope.projectIds.length === 0) return { empty: true, ids: [] };
  return { empty: false, ids: scope.projectIds };
}

export async function getNewTicketsCountAction(projectIds?: string[] | null): Promise<number> {
  const { scope } = await requireStaffContext();
  const filter = resolveProjectFilter(scope, projectIds);
  if (filter.empty) return 0;

  let query = supabaseAdmin
    .from('tickets')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'New');

  if (filter.ids && filter.ids.length > 0) {
    query = query.in('project_id', filter.ids);
  }

  const { count } = await query;
  return count ?? 0;
}

export async function getActiveInboxCountAction(projectIds?: string[] | null): Promise<number> {
  const { scope } = await requireStaffContext();
  const filter = resolveProjectFilter(scope, projectIds);
  if (filter.empty) return 0;

  let query = supabaseAdmin
    .from('conversations')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'active');

  if (filter.ids && filter.ids.length > 0) {
    query = query.in('project_id', filter.ids);
  }

  const { count } = await query;
  return count ?? 0;
}

export async function listSlaWatchTicketsAction() {
  const { scope } = await requireStaffContext();
  const twoHoursFromNow = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

  let query = supabaseAdmin
    .from('tickets')
    .select('id, ticket_no, subject, sla_due_at, status, priority')
    .lt('sla_due_at', twoHoursFromNow)
    .not('status', 'in', '("Resolved","Closed")')
    .order('sla_due_at', { ascending: true })
    .limit(20);

  if (!scope.isAdmin && scope.projectIds.length > 0) {
    query = query.in('project_id', scope.projectIds);
  }

  const { data } = await query;
  return data || [];
}
