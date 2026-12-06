import 'server-only';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { enqueueOutboxEvents, type OutboxEnqueueInput } from '@/modules/notifications/outbox';

export type ReminderAlertType = 'sla_breached' | 'sla_warning' | 'fix_completed_stale';

export interface ReminderTicketInput {
  id: string;
  ticket_no: string | null;
  subject: string | null;
  status: string | null;
  priority: string | null;
  project_id: string | null;
  sla_due_at: string | null;
  updated_at: string | null;
  organization_name?: string | null;
  assignee_name?: string | null;
}

export interface ClassifiedReminderItem {
  ticket: ReminderTicketInput;
  alertType: ReminderAlertType;
  minutesRemaining: number | null;
  staleHours: number | null;
  dedupeKey: string;
}

export interface ProactiveSlaReminderSummary {
  ok: true;
  dryRun: boolean;
  dateBucket: string;
  scanned: number;
  counts: Record<ReminderAlertType, number>;
  notifiedTickets: number;
  skippedDuplicates: number;
  projectsNotified: number;
}

const DEFAULT_WARNING_MINUTES = 30;
const DEFAULT_FIX_COMPLETED_HOURS = 24;

export function getBangkokDateBucket(nowMs = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(nowMs));
}

export function buildReminderDedupeKey(
  alertType: ReminderAlertType,
  ticketId: string,
  dateBucket: string
): string {
  return `${alertType}:${ticketId}:${dateBucket}`;
}

export function classifyReminderTickets(
  tickets: ReminderTicketInput[],
  options: {
    nowMs?: number;
    warningMinutes?: number;
    fixCompletedHours?: number;
    dateBucket?: string;
  } = {}
): ClassifiedReminderItem[] {
  const nowMs = options.nowMs ?? Date.now();
  const warningMinutes = options.warningMinutes ?? DEFAULT_WARNING_MINUTES;
  const fixCompletedHours = options.fixCompletedHours ?? DEFAULT_FIX_COMPLETED_HOURS;
  const dateBucket = options.dateBucket ?? getBangkokDateBucket(nowMs);
  const warningThresholdMs = warningMinutes * 60_000;
  const fixStaleThresholdMs = fixCompletedHours * 3_600_000;

  const classified: ClassifiedReminderItem[] = [];

  for (const ticket of tickets) {
    const status = String(ticket.status || '').trim().toLowerCase();
    if (status === 'resolved' || status === 'closed') {
      continue;
    }

    if (status === 'fix completed') {
      if (!ticket.updated_at) continue;
      const updatedMs = Date.parse(ticket.updated_at);
      if (!Number.isFinite(updatedMs)) continue;
      const ageMs = nowMs - updatedMs;
      if (ageMs >= fixStaleThresholdMs) {
        classified.push({
          ticket,
          alertType: 'fix_completed_stale',
          minutesRemaining: null,
          staleHours: Math.floor(ageMs / 3_600_000),
          dedupeKey: buildReminderDedupeKey('fix_completed_stale', ticket.id, dateBucket),
        });
      }
      continue;
    }

    if (!ticket.sla_due_at) continue;
    const dueMs = Date.parse(ticket.sla_due_at);
    if (!Number.isFinite(dueMs)) continue;

    const diffMs = dueMs - nowMs;
    const mins = Math.round(diffMs / 60_000);

    if (diffMs < 0) {
      classified.push({
        ticket,
        alertType: 'sla_breached',
        minutesRemaining: mins,
        staleHours: null,
        dedupeKey: buildReminderDedupeKey('sla_breached', ticket.id, dateBucket),
      });
    } else if (diffMs <= warningThresholdMs) {
      classified.push({
        ticket,
        alertType: 'sla_warning',
        minutesRemaining: mins,
        staleHours: null,
        dedupeKey: buildReminderDedupeKey('sla_warning', ticket.id, dateBucket),
      });
    }
  }

  return classified;
}

function truncateText(text: string | null | undefined, maxLen = 45): string {
  const clean = String(text || 'ไม่ระบุหัวข้อ').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function formatLineItem(item: ClassifiedReminderItem): string {
  const no = item.ticket.ticket_no ? `#${item.ticket.ticket_no}` : `#${item.ticket.id.slice(0, 6)}`;
  const org = item.ticket.organization_name ? ` (${item.ticket.organization_name})` : '';
  const owner = item.ticket.assignee_name ? ` • ผู้รับผิดชอบ: ${item.ticket.assignee_name}` : ' • ยังไม่รับงาน';

  let timing = '';
  if (item.alertType === 'sla_breached') {
    const overdueMins = Math.abs(item.minutesRemaining ?? 0);
    timing = overdueMins >= 60 ? `เกินมา ${Math.floor(overdueMins / 60)} ชม.` : `เกินมา ${overdueMins} นาที`;
  } else if (item.alertType === 'sla_warning') {
    timing = `เหลือ ${Math.max(0, item.minutesRemaining ?? 0)} นาที`;
  } else {
    timing = `รอปิดมา ${item.staleHours ?? 0} ชม.`;
  }

  return `- ${no} ${truncateText(item.ticket.subject)}${org} [${timing}]${owner}`;
}

export function formatProjectReminderMessage(items: ClassifiedReminderItem[]): string {
  const breached = items.filter((i) => i.alertType === 'sla_breached');
  const warning = items.filter((i) => i.alertType === 'sla_warning');
  const staleFix = items.filter((i) => i.alertType === 'fix_completed_stale');

  const sections: string[] = ['⚠️ แจ้งเตือนติดตามใบงานอัตโนมัติ (NEO Support)'];

  const appendSection = (title: string, list: ClassifiedReminderItem[]) => {
    if (list.length === 0) return;
    sections.push('');
    sections.push(`${title} (${list.length})`);
    const shown = list.slice(0, 8);
    for (const item of shown) {
      sections.push(formatLineItem(item));
    }
    if (list.length > shown.length) {
      sections.push(`...และอีก ${list.length - shown.length} รายการ`);
    }
  };

  appendSection('🚨 เกินกำหนด SLA', breached);
  appendSection('⏰ ใกล้ครบกำหนด SLA', warning);
  appendSection('✅ แก้เสร็จ · รอปิดงานค้างเกินกำหนด', staleFix);

  return sections.join('\n');
}

function toName(rel: unknown, key: 'name' | 'full_name'): string | null {
  if (!rel) return null;
  const obj = Array.isArray(rel) ? rel[0] : rel;
  if (!obj || typeof obj !== 'object') return null;
  const val = (obj as Record<string, unknown>)[key];
  return typeof val === 'string' && val.trim() ? val.trim() : null;
}

export async function runProactiveSlaReminders(options: {
  warningMinutes?: number;
  fixCompletedHours?: number;
  dryRun?: boolean;
} = {}): Promise<ProactiveSlaReminderSummary> {
  const nowMs = Date.now();
  const dateBucket = getBangkokDateBucket(nowMs);
  const dryRun = Boolean(options.dryRun);

  const { data: rows, error } = await supabaseAdmin
    .from('tickets')
    .select(
      `
      id,
      ticket_no,
      subject,
      status,
      priority,
      project_id,
      sla_due_at,
      updated_at,
      organizations!tickets_organization_id_fkey ( name ),
      assigned_agent:profiles!assigned_agent_id ( full_name )
    `
    )
    .not('status', 'in', '("Resolved","Closed")')
    .order('created_at', { ascending: false })
    .limit(500);

  if (error) {
    throw new Error(`Failed to query open tickets for SLA reminders: ${error.message}`);
  }

  const normalized: ReminderTicketInput[] = (rows || []).map((row) => ({
    id: String(row.id),
    ticket_no: row.ticket_no ?? null,
    subject: row.subject ?? null,
    status: row.status ?? null,
    priority: row.priority ?? null,
    project_id: row.project_id ?? null,
    sla_due_at: row.sla_due_at ?? null,
    updated_at: row.updated_at ?? null,
    organization_name: toName(row.organizations, 'name'),
    assignee_name: toName(row.assigned_agent, 'full_name'),
  }));

  const classified = classifyReminderTickets(normalized, {
    nowMs,
    warningMinutes: options.warningMinutes,
    fixCompletedHours: options.fixCompletedHours,
    dateBucket,
  });

  const counts: Record<ReminderAlertType, number> = {
    sla_breached: classified.filter((c) => c.alertType === 'sla_breached').length,
    sla_warning: classified.filter((c) => c.alertType === 'sla_warning').length,
    fix_completed_stale: classified.filter((c) => c.alertType === 'fix_completed_stale').length,
  };

  if (classified.length === 0) {
    return {
      ok: true,
      dryRun,
      dateBucket,
      scanned: normalized.length,
      counts,
      notifiedTickets: 0,
      skippedDuplicates: 0,
      projectsNotified: 0,
    };
  }

  const candidateKeys = classified.map((c) => c.dedupeKey);
  const { data: existingLogs } = await supabaseAdmin
    .from('system_logs')
    .select('entity_id')
    .eq('action_type', 'cron_sla_reminder')
    .in('entity_id', candidateKeys);

  const sentSet = new Set(
    (existingLogs || [])
      .map((l) => (typeof l.entity_id === 'string' ? l.entity_id : ''))
      .filter(Boolean)
  );

  const pendingItems = classified.filter((item) => !sentSet.has(item.dedupeKey));
  const skippedDuplicates = classified.length - pendingItems.length;

  const byProject = new Map<string, { projectId: string | null; items: ClassifiedReminderItem[] }>();
  for (const item of pendingItems) {
    const key = item.ticket.project_id || 'default';
    const existing = byProject.get(key);
    if (existing) {
      existing.items.push(item);
    } else {
      byProject.set(key, { projectId: item.ticket.project_id, items: [item] });
    }
  }

  if (!dryRun && pendingItems.length > 0) {
    const outboxInputs: OutboxEnqueueInput[] = [];
    for (const [groupKey, group] of byProject.entries()) {
      const message = formatProjectReminderMessage(group.items);
      outboxInputs.push({
        eventType: 'line.staff_group',
        projectId: group.projectId,
        dedupeKey: `sla_group:${groupKey}:${dateBucket}:${group.items.map((i) => i.dedupeKey).join('|').slice(0, 80)}`,
        payload: { message },
      });
    }

    await enqueueOutboxEvents(outboxInputs);

    const logRows = pendingItems.map((item) => ({
      action_type: 'cron_sla_reminder',
      entity_type: 'ticket_sla_reminder',
      entity_id: item.dedupeKey,
      note: `Proactive ${item.alertType} reminder queued for ticket #${item.ticket.ticket_no || item.ticket.id}`,
      created_at: new Date(nowMs).toISOString(),
    }));

    const { error: logError } = await supabaseAdmin.from('system_logs').insert(logRows);
    if (logError) {
      console.warn('[ProactiveSlaReminders] Failed to record dedupe logs:', logError.message);
    }
  }

  return {
    ok: true,
    dryRun,
    dateBucket,
    scanned: normalized.length,
    counts,
    notifiedTickets: pendingItems.length,
    skippedDuplicates,
    projectsNotified: byProject.size,
  };
}
