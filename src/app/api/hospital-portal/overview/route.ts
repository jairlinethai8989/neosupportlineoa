import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  extractPortalTokenFromRequest,
  resolveHospitalPortalToken,
} from '@/lib/server/hospitalPortalAuth';
import { maskSensitivePatientData } from '@/lib/security/pdpaMasker';
import { enforcePublicRateLimit } from '@/lib/security/rateLimit';
import {
  getTicketAgeDays,
  isMissingTriageColumnError,
  normalizeImpactLevel,
  normalizeWorkgroupCategory,
} from '@/lib/tickets/triage';
import type {
  HospitalPortalOverviewResponse,
  HospitalPortalReplyItem,
  HospitalPortalStatusFilter,
  HospitalPortalTicketItem,
} from '@/types/hospitalPortal';

type RawPortalTicketRow = {
  id: string;
  ticket_no?: string | null;
  subject?: string | null;
  description?: string | null;
  status?: string | null;
  priority?: string | null;
  impact_level?: string | null;
  impact_description?: string | null;
  workgroup_category?: string | null;
  resolution_summary?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  resolved_at?: string | null;
  assigned_agent_id?: string | null;
  customers?: { id?: string; display_name?: string | null; full_name?: string | null } | Array<{ id?: string; display_name?: string | null; full_name?: string | null }> | null;
  assigned_agent?: { id?: string; full_name?: string | null } | Array<{ id?: string; full_name?: string | null }> | null;
  department_data?: { id?: string; name?: string | null } | Array<{ id?: string; name?: string | null }> | null;
};

type RawPortalMessageRow = {
  id: string;
  ticket_id?: string | null;
  sender_type?: string | null;
  content?: string | null;
  message_type?: string | null;
  media_path?: string | null;
  is_internal?: boolean | null;
  created_at?: string | null;
};

const TICKET_SELECT_WITH_TRIAGE = `
  id,
  ticket_no,
  subject,
  description,
  status,
  priority,
  impact_level,
  impact_description,
  workgroup_category,
  resolution_summary,
  created_at,
  updated_at,
  resolved_at,
  assigned_agent_id,
  customers!tickets_customer_id_fkey ( id, display_name, full_name ),
  assigned_agent:profiles!assigned_agent_id ( id, full_name ),
  department_data:departments!current_department_id ( id, name )
`;

const TICKET_SELECT_LEGACY = `
  id,
  ticket_no,
  subject,
  description,
  status,
  priority,
  resolution_summary,
  created_at,
  updated_at,
  resolved_at,
  assigned_agent_id,
  customers!tickets_customer_id_fkey ( id, display_name, full_name ),
  assigned_agent:profiles!assigned_agent_id ( id, full_name ),
  department_data:departments!current_department_id ( id, name )
`;

function pickSingle<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function classifyStatusGroup(
  status?: string | null,
  assignedAgentId?: string | null
): 'unassigned' | 'in_progress' | 'closed' {
  const normalized = String(status || '').toLowerCase().trim();
  if (normalized === 'resolved' || normalized === 'closed') {
    return 'closed';
  }
  if (normalized === 'new' || !assignedAgentId) {
    return 'unassigned';
  }
  return 'in_progress';
}

function isWithinLastDays(isoDate: string | null | undefined, days: number): boolean {
  if (!isoDate) return false;
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts <= days * 24 * 60 * 60 * 1000;
}

function extractImageUrl(row: RawPortalMessageRow): string | null {
  const mediaPath = typeof row.media_path === 'string' ? row.media_path.trim() : '';
  if (mediaPath && /^https?:\/\//i.test(mediaPath)) {
    return mediaPath;
  }
  const content = typeof row.content === 'string' ? row.content.trim() : '';
  if (
    row.message_type === 'image' &&
    content &&
    /^https?:\/\//i.test(content)
  ) {
    return content;
  }
  return null;
}

export async function POST(req: Request) {
  const limited = enforcePublicRateLimit(req, 'hospital:overview', 60, 60_000);
  if (limited) return limited;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      token?: string;
      statusFilter?: HospitalPortalStatusFilter;
      startDate?: string;
      endDate?: string;
      search?: string;
    };

    const rawToken = extractPortalTokenFromRequest(req, body.token);
    const resolved = await resolveHospitalPortalToken(rawToken);
    if (!resolved.context) {
      return NextResponse.json(
        {
          error: resolved.error || 'Unauthorized',
          migrationRequired: Boolean(resolved.migrationRequired),
        },
        { status: resolved.status || 401 }
      );
    }

    const { link, organization, project } = resolved.context;

    // Fetch all tickets for this organization (with graceful fallback if triage columns don't exist yet)
    const primaryRes = await supabaseAdmin
      .from('tickets')
      .select(TICKET_SELECT_WITH_TRIAGE)
      .eq('organization_id', organization.id)
      .order('created_at', { ascending: false })
      .limit(500);

    let rawTickets: RawPortalTicketRow[] = [];
    if (primaryRes.error && isMissingTriageColumnError(primaryRes.error)) {
      const legacyRes = await supabaseAdmin
        .from('tickets')
        .select(TICKET_SELECT_LEGACY)
        .eq('organization_id', organization.id)
        .order('created_at', { ascending: false })
        .limit(500);
      if (legacyRes.error) {
        console.error('[hospital-portal/overview legacy]', legacyRes.error);
        return NextResponse.json(
          { error: 'ไม่สามารถโหลดรายการใบงานได้' },
          { status: 500 }
        );
      }
      rawTickets = (legacyRes.data || []) as unknown as RawPortalTicketRow[];
    } else if (primaryRes.error) {
      console.error('[hospital-portal/overview primary]', primaryRes.error);
      return NextResponse.json(
        { error: 'ไม่สามารถโหลดรายการใบงานได้' },
        { status: 500 }
      );
    } else {
      rawTickets = (primaryRes.data || []) as unknown as RawPortalTicketRow[];
    }

    // 1. Classify tickets & compute overall KPI counts first (no messages needed for KPIs)
    type ClassifiedTicket = {
      row: RawPortalTicketRow;
      customer: { id?: string; display_name?: string | null; full_name?: string | null } | null;
      assignedAgent: { id?: string; full_name?: string | null } | null;
      dept: { id?: string; name?: string | null } | null;
      statusGroup: 'unassigned' | 'in_progress' | 'closed';
      impactLevel: ReturnType<typeof normalizeImpactLevel>;
      workgroupCategory: ReturnType<typeof normalizeWorkgroupCategory>;
      ageDays: number;
      subject: string;
      description: string;
      impactDescription: string | null;
      reporterName: string;
      departmentName: string | null;
      assignedAgentName: string | null;
      resolutionSummary: string | null;
      createdAt: string;
      updatedAt: string | null;
      resolvedAt: string | null;
    };

    let majorOpen = 0;
    let minorOpen = 0;
    let unassigned = 0;
    let inProgress = 0;
    let closed30d = 0;

    const classified: ClassifiedTicket[] = rawTickets.map((row) => {
      const customer = pickSingle(row.customers);
      const assignedAgent = pickSingle(row.assigned_agent);
      const dept = pickSingle(row.department_data);

      const statusGroup = classifyStatusGroup(row.status, row.assigned_agent_id);
      const impactLevel = normalizeImpactLevel(row.impact_level);
      const workgroupCategory = normalizeWorkgroupCategory(row.workgroup_category);
      const closedTimestamp = statusGroup === 'closed' ? row.resolved_at || row.updated_at : null;
      const ageDays = getTicketAgeDays(row.created_at, closedTimestamp) ?? 0;

      const rawSubject = String(row.subject || '').replace(/^\[Private\]\s*/i, '');
      const rawDesc = String(row.description || '');
      const createdAt = String(row.created_at || new Date().toISOString());
      const updatedAt = row.updated_at ? String(row.updated_at) : null;
      const resolvedAt = row.resolved_at ? String(row.resolved_at) : null;

      if (statusGroup === 'closed') {
        if (isWithinLastDays(resolvedAt || updatedAt || createdAt, 30)) {
          closed30d += 1;
        }
      } else {
        if (impactLevel === 'major') majorOpen += 1;
        else minorOpen += 1;

        if (statusGroup === 'unassigned') unassigned += 1;
        else inProgress += 1;
      }

      return {
        row,
        customer,
        assignedAgent,
        dept,
        statusGroup,
        impactLevel,
        workgroupCategory,
        ageDays,
        subject: maskSensitivePatientData(rawSubject),
        description: maskSensitivePatientData(rawDesc),
        impactDescription: row.impact_description
          ? maskSensitivePatientData(String(row.impact_description))
          : null,
        reporterName: String(customer?.full_name || customer?.display_name || 'เจ้าหน้าที่ รพ.'),
        departmentName: dept?.name ? String(dept.name) : null,
        assignedAgentName: assignedAgent?.full_name ? String(assignedAgent.full_name) : null,
        resolutionSummary: row.resolution_summary
          ? maskSensitivePatientData(String(row.resolution_summary))
          : null,
        createdAt,
        updatedAt,
        resolvedAt,
      };
    });

    // 2. Apply server-side filters BEFORE querying messages (avoids scanning messages for hidden/closed tickets)
    const statusFilter: HospitalPortalStatusFilter =
      body.statusFilter === 'closed_30d' || body.statusFilter === 'all'
        ? body.statusFilter
        : 'open';

    const startMs = body.startDate ? new Date(`${body.startDate}T00:00:00`).getTime() : null;
    const endMs = body.endDate ? new Date(`${body.endDate}T23:59:59`).getTime() : null;
    const searchQuery = (body.search || '').trim().toLowerCase();

    const matchedTickets = classified.filter((item) => {
      if (statusFilter === 'open' && item.statusGroup === 'closed') return false;
      if (
        statusFilter === 'closed_30d' &&
        (item.statusGroup !== 'closed' ||
          !isWithinLastDays(item.resolvedAt || item.updatedAt || item.createdAt, 30))
      ) {
        return false;
      }

      const createdMs = new Date(item.createdAt).getTime();
      if (startMs && !Number.isNaN(startMs) && createdMs < startMs) return false;
      if (endMs && !Number.isNaN(endMs) && createdMs > endMs) return false;

      if (searchQuery) {
        const haystack = [
          String(item.row.ticket_no || item.row.id.slice(0, 8)),
          item.subject,
          item.description,
          item.impactDescription || '',
          item.reporterName,
          item.departmentName || '',
          item.assignedAgentName || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(searchQuery)) return false;
      }

      return true;
    });

    // 3. Fetch non-internal messages ONLY for the visible filtered tickets
    const visibleTicketIds = matchedTickets.map((t) => t.row.id).filter(Boolean);
    const attachmentsByTicket = new Map<string, string[]>();
    const repliesByTicket = new Map<string, HospitalPortalReplyItem[]>();

    if (visibleTicketIds.length > 0) {
      const { data: msgRows } = await supabaseAdmin
        .from('messages')
        .select('id, ticket_id, sender_type, content, message_type, media_path, is_internal, created_at')
        .in('ticket_id', visibleTicketIds)
        .or('is_internal.is.null,is_internal.eq.false')
        .order('created_at', { ascending: true })
        .limit(2000);

      for (const row of (msgRows || []) as RawPortalMessageRow[]) {
        const tid = row.ticket_id;
        if (!tid || row.is_internal) continue;

        const imgUrl = extractImageUrl(row);
        if (imgUrl) {
          const existing = attachmentsByTicket.get(tid) || [];
          if (!existing.includes(imgUrl) && existing.length < 8) {
            existing.push(imgUrl);
            attachmentsByTicket.set(tid, existing);
          }
          continue;
        }

        const textContent = typeof row.content === 'string' ? row.content.trim() : '';
        if (!textContent) continue;

        const sender: 'customer' | 'agent' | 'system' =
          row.sender_type === 'agent'
            ? 'agent'
            : row.sender_type === 'system'
              ? 'system'
              : 'customer';

        if (sender === 'system' && /^https?:\/\//i.test(textContent)) continue;

        const list = repliesByTicket.get(tid) || [];
        list.push({
          id: String(row.id),
          senderType: sender,
          content: maskSensitivePatientData(textContent),
          createdAt: String(row.created_at || new Date().toISOString()),
        });
        repliesByTicket.set(tid, list);
      }
    }

    // 4. Assemble final filtered items
    const filtered: HospitalPortalTicketItem[] = matchedTickets.map((item) => {
      const replies = repliesByTicket.get(item.row.id) || [];
      return {
        id: String(item.row.id),
        ticketNo: String(item.row.ticket_no || item.row.id.slice(0, 8)),
        subject: item.subject,
        description: item.description,
        status: String(item.row.status || 'New'),
        statusGroup: item.statusGroup,
        priority: String(item.row.priority || 'Medium'),
        impactLevel: item.impactLevel,
        impactDescription: item.impactDescription,
        workgroupCategory: item.workgroupCategory,
        reporterName: item.reporterName,
        departmentName: item.departmentName,
        assignedAgentName: item.assignedAgentName,
        resolutionSummary: item.resolutionSummary,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        resolvedAt: item.resolvedAt,
        ageDays: item.ageDays,
        attachments: attachmentsByTicket.get(item.row.id) || [],
        recentReplies: replies.slice(-6),
      };
    });

    // Sort: Major first, then oldest first for open work (so aging cases surface on top)
    filtered.sort((a, b) => {
      if (a.impactLevel !== b.impactLevel) {
        return a.impactLevel === 'major' ? -1 : 1;
      }
      const aClosed = a.statusGroup === 'closed';
      const bClosed = b.statusGroup === 'closed';
      if (aClosed !== bClosed) return aClosed ? 1 : -1;

      const aTime = new Date(a.createdAt).getTime();
      const bTime = new Date(b.createdAt).getTime();
      return aClosed ? bTime - aTime : aTime - bTime;
    });

    const response: HospitalPortalOverviewResponse = {
      organization: {
        id: organization.id,
        name: organization.name,
        abbreviation: organization.abbreviation,
      },
      project: project
        ? {
            id: project.id,
            code: project.code,
            name: project.name,
            primaryColor: project.primary_color,
          }
        : null,
      accessMode: link.access_mode,
      generatedAt: new Date().toISOString(),
      kpi: {
        majorOpen,
        minorOpen,
        openTotal: majorOpen + minorOpen,
        unassigned,
        inProgress,
        closed30d,
        total: rawTickets.length,
      },
      tickets: filtered,
    };

    return NextResponse.json(response);
  } catch (err: unknown) {
    console.error('[hospital-portal/overview]', err);
    return NextResponse.json({ error: 'ไม่สามารถโหลดข้อมูลพอร์ทัลโรงพยาบาลได้' }, { status: 500 });
  }
}
