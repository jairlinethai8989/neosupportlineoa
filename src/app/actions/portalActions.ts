'use server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  shouldNotifyStaffGroupOnMessage,
} from '@/lib/utils/lineNotifications';
import { verifyLiffIdentity } from '@/lib/auth/verifyLiffToken';
import {
  readPortalSessionFromCookies,
  writePortalSessionCookie,
} from '@/lib/auth/portalSession';
import { calculateSlaDeadline } from '@/lib/utils/slaUtils';
import {
  invalidateAllLiveCaches,
  invalidateLiveCacheForProject,
} from '@/lib/cache/liveCache';
import { invalidateAllPreviewCaches } from '@/lib/reports/previewCache';
import { resolveProjectById, resolveProjectBySlug } from '@/lib/projects/projectResolver';
import {
  isMissingTriageColumnError,
  normalizeImpactLevel,
  normalizeWorkgroupCategory,
} from '@/lib/tickets/triage';
import {
  dispatchCustomerMessageNotification,
  dispatchNewTicketNotification,
} from '@/modules/notifications/service';
import { canCustomerViewPortalTicket } from '@/modules/shared/businessRules';
import { generateTicketNumberServer } from '@/modules/tickets/ticketNumbering.server';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APP_BASE_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://neoworkspace.vercel.app').replace(/\/$/, '');

/**
 * Securely creates a new support ticket from the Customer Portal.
 * Verifies LINE LIFF ID token server-side against the project's LINE channel,
 * calculates hybrid SLA, creates ticket/conversation/messages scoped by project_id,
 * and pushes a notification to the project's internal LINE staff group if configured.
 */
export async function createPortalTicketAction(input: {
  lineUserId?: string | null;
  idToken?: string | null;
  projectId?: string | null;
  projectSlug?: string | null;
  subject: string;
  description: string;
  attachmentUrl?: string | null;
  impactLevel?: 'major' | 'minor' | null;
  impactDescription?: string | null;
  workgroupCategory?: string | null;
}) {
  const subject = input.subject?.trim();
  const description = input.description?.trim();
  const impactLevel = normalizeImpactLevel(input.impactLevel);
  const impactDescription = input.impactDescription?.trim() || null;
  const workgroupCategory = normalizeWorkgroupCategory(input.workgroupCategory);
  if (!subject) throw new Error('กรุณาเลือกหัวข้อปัญหา');
  if (!description) throw new Error('กรุณาระบุรายละเอียดเพิ่มเติม');

  const [project, cookieSession] = await Promise.all([
    input.projectId
      ? resolveProjectById(input.projectId)
      : resolveProjectBySlug(input.projectSlug),
    readPortalSessionFromCookies(),
  ]);
  const realProjectId = project && project.id !== 'default-env-fallback' ? project.id : null;

  const identity = await verifyLiffIdentity({
    lineUserId: input.lineUserId,
    idToken: input.idToken,
    channelId: project?.line_channel_id,
    liffId: project?.line_liff_id,
    sessionLineUserId: cookieSession?.lineUserId || null,
  });

  let customerQuery = supabaseAdmin
    .from('customers')
    .select('id, display_name, organization_id, department_id, project_id, organizations(name, abbreviation, code, ticket_prefix)')
    .eq('line_user_id', identity.lineUserId);

  if (realProjectId) {
    customerQuery = customerQuery.eq('project_id', realProjectId);
  }

  const { data: customer, error: customerError } = await customerQuery.limit(1).maybeSingle();

  if (customerError || !customer) {
    throw new Error('ไม่พบข้อมูลลูกค้าในระบบ กรุณาลงทะเบียนก่อนใช้งาน');
  }
  if (!customer.organization_id) {
    throw new Error('กรุณาลงทะเบียนหน่วยงานก่อนเปิดใบงาน');
  }

  const effectiveProjectId = (customer as { project_id?: string | null }).project_id || realProjectId;

  const orgRel = Array.isArray(customer.organizations)
    ? customer.organizations[0]
    : customer.organizations;
  const orgTyped = orgRel as {
    name?: string | null;
    abbreviation?: string | null;
    code?: string | null;
    ticket_prefix?: string | null;
  } | null;
  const orgName = orgTyped?.name || 'ไม่ระบุหน่วยงาน';

  const now = new Date();
  const ticketNo = await generateTicketNumberServer({
    projectId: effectiveProjectId,
    organizationId: customer.organization_id,
    orgCodeHint: orgTyped?.abbreviation || orgTyped?.code || orgTyped?.ticket_prefix || null,
    projectCodeHint: project?.code || null,
    nowMs: now.getTime(),
  });

  const resolvedPriority = impactLevel === 'major' ? 'High' : 'Medium';

  let slaDueAt: string | null = null;
  try {
    let slaQuery = supabaseAdmin
      .from('sla_rules')
      .select('response_time_minutes, resolution_time_minutes, project_id')
      .eq('priority', resolvedPriority);

    if (effectiveProjectId) {
      slaQuery = slaQuery.or(`project_id.is.null,project_id.eq.${effectiveProjectId}`);
    }

    const { data: slaRules } = await slaQuery;
    const projectSpecificRule = (slaRules || []).find((r) => r.project_id === effectiveProjectId);
    const slaRule = projectSpecificRule || (slaRules || [])[0] || null;

    if (slaRule) {
      const duration = slaRule.resolution_time_minutes || slaRule.response_time_minutes || 60;
      slaDueAt = calculateSlaDeadline(now, duration).toISOString();
    }
  } catch (slaErr) {
    console.warn('Portal create SLA calculation skipped:', slaErr);
  }

  const baseTicketPayload: Record<string, unknown> = {
    ticket_no: ticketNo,
    customer_id: customer.id,
    organization_id: customer.organization_id,
    current_department_id: customer.department_id,
    subject,
    description,
    status: 'New',
    priority: resolvedPriority,
    created_at: now.toISOString(),
    sla_due_at: slaDueAt,
  };
  if (effectiveProjectId) {
    baseTicketPayload.project_id = effectiveProjectId;
  }

  const enrichedTicketPayload: Record<string, unknown> = {
    ...baseTicketPayload,
    impact_level: impactLevel,
    impact_description: impactDescription,
    workgroup_category: workgroupCategory,
  };

  let { data: createdTicket, error: ticketError } = await supabaseAdmin
    .from('tickets')
    .insert([enrichedTicketPayload])
    .select()
    .single();

  if (ticketError && isMissingTriageColumnError(ticketError)) {
    const fallbackRes = await supabaseAdmin
      .from('tickets')
      .insert([baseTicketPayload])
      .select()
      .single();
    createdTicket = fallbackRes.data;
    ticketError = fallbackRes.error;
  }

  if (ticketError || !createdTicket) {
    throw new Error(`Ticket Creation Failed: ${ticketError?.message || 'Unknown error'}`);
  }

  const convInsertPayload: Record<string, unknown> = {
    customer_id: customer.id,
    status: 'active',
    current_ticket_id: createdTicket.id,
    last_message_at: now.toISOString(),
  };
  if (effectiveProjectId) {
    convInsertPayload.project_id = effectiveProjectId;
  }

  const { data: newConv } = await supabaseAdmin
    .from('conversations')
    .insert([convInsertPayload])
    .select('id')
    .single();

  const conversationId = newConv?.id || null;

  if (conversationId) {
    if (input.attachmentUrl) {
      await supabaseAdmin.from('messages').insert([{
        ticket_id: createdTicket.id,
        conversation_id: conversationId,
        sender_type: 'customer',
        customer_id: customer.id,
        message_type: 'image',
        content: input.attachmentUrl,
        media_path: input.attachmentUrl,
        is_internal: false,
      }]);
    }

    await supabaseAdmin.from('messages').insert([{
      ticket_id: createdTicket.id,
      conversation_id: conversationId,
      sender_type: 'customer',
      customer_id: customer.id,
      message_type: 'text',
      content: description,
      is_internal: false,
    }]);
  }

  invalidateAllLiveCaches();
  invalidateAllPreviewCaches();

  const preview = description.length > 140 ? `${description.slice(0, 140)}...` : description;
  const projectLabel = project?.name ? `[${project.name}] ` : '';
  const impactTag = impactLevel === 'major' ? '🔴 [ด่วน / เรื่องหลัก] ' : '';

  await dispatchNewTicketNotification({
    ticket: {
      id: createdTicket.id,
      ticket_no: ticketNo,
      subject,
      status: 'New',
      project_id: effectiveProjectId,
      organization_id: customer.organization_id || null,
      organization_name: orgName,
      customer_name: customer.display_name || null,
      created_at: now.toISOString(),
    },
    lineStaffGroupMessage:
      `🆕 ${impactTag}${projectLabel}ใบงานใหม่ #${ticketNo}\n` +
      `หน่วยงาน: ${orgName}\n` +
      `ผู้แจ้ง: ${customer.display_name || 'ลูกค้า'}\n` +
      `หัวข้อ: ${subject}\n` +
      (impactDescription ? `ผลกระทบ: ${impactDescription}\n` : '') +
      `รายละเอียด: ${preview}\n` +
      `เปิดดู: ${APP_BASE_URL}/tickets/${createdTicket.id}`,
  });

  return { ticket: createdTicket };
}

/**
 * Securely sends a message from the Portal (Customer side).
 * Verifies LINE LIFF ID token against the ticket's project channel and checks ticket ownership.
 * Optionally pushes LINE staff group alert only when the project enables message-level alerts.
 */
export async function sendPortalMessageAction(
  ticketId: string,
  lineUserId: string,
  content: string,
  messageType: string = 'text',
  idToken?: string | null
) {
  if (!ticketId || !content) {
    throw new Error('Missing required fields');
  }

  // 1. Resolve ticket first so we can verify LIFF token against the ticket's project channel
  const { data: ticket, error: ticketError } = await supabaseAdmin
    .from('tickets')
    .select('id, customer_id, organization_id, ticket_no, project_id, status, assigned_agent_id')
    .eq('id', ticketId)
    .single();

  if (ticketError || !ticket) {
    throw new Error('Ticket not found');
  }

  const projectId = (ticket as { project_id?: string | null }).project_id || null;
  const [project, cookieSession] = await Promise.all([
    projectId ? resolveProjectById(projectId) : resolveProjectBySlug(null),
    readPortalSessionFromCookies(),
  ]);

  const identity = await verifyLiffIdentity({
    lineUserId,
    idToken,
    channelId: project?.line_channel_id,
    liffId: project?.line_liff_id,
    sessionLineUserId: cookieSession?.lineUserId || null,
  });

  // 2. Verify Access (Decision 1B: reporter OR colleague from same hospital within same project)
  let customerQuery = supabaseAdmin
    .from('customers')
    .select('id, display_name, organization_id')
    .eq('line_user_id', identity.lineUserId);

  if (projectId) {
    customerQuery = customerQuery.eq('project_id', projectId);
  }

  const { data: customer, error: customerError } = await customerQuery.limit(1).maybeSingle();

  if (customerError || !customer) {
    throw new Error('Unauthorized: Customer not found');
  }

  const canReply = canCustomerViewPortalTicket({
    viewerCustomerId: customer.id,
    viewerOrganizationId: (customer as { organization_id?: string | null }).organization_id,
    ticketCustomerId: ticket.customer_id,
    ticketOrganizationId: (ticket as { organization_id?: string | null }).organization_id,
  });

  if (!canReply) {
    throw new Error('Unauthorized: You do not have access to this hospital ticket');
  }

  // 3. Resolve Conversation ID (with fallback to customer's latest conversation)
  let { data: conversation } = await supabaseAdmin
    .from('conversations')
    .select('id')
    .eq('current_ticket_id', ticketId)
    .order('last_message_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!conversation) {
    const { data: fallbackConv } = await supabaseAdmin
      .from('conversations')
      .select('id')
      .eq('customer_id', customer.id)
      .order('last_message_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    conversation = fallbackConv;
  }

  // 4. Insert Message Securely
  const { data: message, error: insertError } = await supabaseAdmin
    .from('messages')
    .insert([{
      ticket_id: ticketId,
      conversation_id: conversation?.id || null,
      sender_type: 'customer',
      customer_id: customer.id,
      content: content,
      media_path: messageType !== 'text' ? content : null,
      message_type: messageType,
      is_internal: false,
    }])
    .select()
    .single();

  if (insertError) {
    throw new Error('Failed to send message: ' + insertError.message);
  }

  // 5. Update conversation timestamp and ensure active linkage if exists
  if (conversation) {
    await supabaseAdmin
      .from('conversations')
      .update({
        last_message_at: new Date().toISOString(),
        current_ticket_id: ticketId,
        status: 'active',
      })
      .eq('id', conversation.id);
  }

  // 6. Notify staff via Scoped Realtime Broadcast + optional LINE staff group alert.
  // Per Decision 2A: if ticket is Pending or Escalated, ticket status stays preserved
  // while the message enters the timeline and immediately alerts the responsible staff.
  const shouldNotify = await shouldNotifyStaffGroupOnMessage(projectId);
  const preview =
    messageType === 'text'
      ? content.length > 120
        ? `${content.slice(0, 120)}...`
        : content
      : `[ส่งไฟล์แนบ: ${messageType}]`;
  const projectLabel = project?.name ? `[${project.name}] ` : '';
  const ticketMeta = ticket as {
    status?: string | null;
    assigned_agent_id?: string | null;
  };

  await dispatchCustomerMessageNotification({
    message: {
      id: message.id,
      ticket_id: ticket.id,
      ticket_no: ticket.ticket_no,
      ticket_status: ticketMeta.status ?? null,
      conversation_id: conversation?.id || null,
      project_id: projectId,
      assigned_agent_id: ticketMeta.assigned_agent_id ?? null,
      customer_name: customer.display_name || null,
      content: preview,
      message_type: messageType,
      created_at: message.created_at || new Date().toISOString(),
    },
    lineStaffGroupMessage: shouldNotify
      ? `💬 ${projectLabel}ข้อความใหม่จากลูกค้า (#${ticket.ticket_no})\n` +
        `จาก: ${customer.display_name || 'ลูกค้า'}\n` +
        `ข้อความ: ${preview}\n` +
        `ตอบกลับ: ${APP_BASE_URL}/inbox?tid=${ticket.id}`
      : null,
  });

  return message;
}

/**
 * Loads ticket details and existing CSAT submission status for /survey/[id].
 */
export async function getSurveyTicketAction(ticketId: string) {
  if (!ticketId || !UUID_REGEX.test(ticketId)) {
    return { ticket: null, alreadySubmitted: false, existingScore: null as number | null };
  }

  const [{ data: ticket }, { data: existingSurvey }] = await Promise.all([
    supabaseAdmin
      .from('tickets')
      .select('id, ticket_no, module, status, customers(display_name)')
      .eq('id', ticketId)
      .maybeSingle(),
    supabaseAdmin
      .from('csat_surveys')
      .select('score, comment, responded_at')
      .eq('ticket_id', ticketId)
      .maybeSingle(),
  ]);

  const existingScore = typeof existingSurvey?.score === 'number' ? existingSurvey.score : null;
  const alreadySubmitted = Boolean(
    existingSurvey?.responded_at || (existingScore !== null && existingScore > 0)
  );

  return {
    ticket: ticket || null,
    alreadySubmitted,
    existingScore,
  };
}

/**
 * Submits a CSAT survey score once per ticket. Blocks duplicate overwrites if already responded.
 */
export async function submitSurveyAction(
  ticketId: string,
  score: number,
  comment: string
): Promise<{ success: boolean; alreadySubmitted?: boolean; error?: string }> {
  if (!ticketId || !UUID_REGEX.test(ticketId)) {
    return { success: false, error: 'รหัสใบงานไม่ถูกต้อง' };
  }
  const normalizedScore = Math.floor(Number(score));
  if (!Number.isFinite(normalizedScore) || normalizedScore < 1 || normalizedScore > 5) {
    return { success: false, error: 'กรุณาให้คะแนนระหว่าง 1 ถึง 5 ดาว' };
  }

  const { data: ticket } = await supabaseAdmin
    .from('tickets')
    .select('id, status')
    .eq('id', ticketId)
    .maybeSingle();

  if (!ticket) {
    return { success: false, error: 'ไม่พบข้อมูลใบงานในระบบ' };
  }

  const { data: existing } = await supabaseAdmin
    .from('csat_surveys')
    .select('responded_at')
    .eq('ticket_id', ticketId)
    .maybeSingle();

  if (existing?.responded_at) {
    return {
      success: false,
      alreadySubmitted: true,
      error: 'ใบงานนี้ได้รับการประเมินความพึงพอใจเรียบร้อยแล้ว ไม่สามารถส่งซ้ำได้',
    };
  }

  const nowIso = new Date().toISOString();
  const cleanComment = (comment || '').trim();
  const { error } = await supabaseAdmin
    .from('csat_surveys')
    .upsert(
      {
        ticket_id: ticketId,
        score: normalizedScore,
        comment: cleanComment,
        responded_at: nowIso,
      },
      { onConflict: 'ticket_id' }
    );

  if (error) {
    return { success: false, error: `ไม่สามารถบันทึกการประเมินได้: ${error.message}` };
  }

  // Transition ticket from Resolved -> Closed and log completion
  const prevStatus = String((ticket as { status?: string | null }).status || 'Resolved');
  if (prevStatus.toLowerCase() === 'resolved') {
    await supabaseAdmin
      .from('tickets')
      .update({ status: 'Closed', updated_at: nowIso })
      .eq('id', ticketId);
  }

  await supabaseAdmin.from('ticket_logs').insert([
    {
      ticket_id: ticketId,
      action_type: 'status_change',
      from_status: prevStatus,
      to_status: 'Closed',
      note: `ลูกค้าประเมินความพึงพอใจ ${normalizedScore}/5 ดาว${
        cleanComment ? ` (${cleanComment})` : ''
      } — ปิดจบใบงานสมบูรณ์`,
    },
  ]);

  invalidateAllLiveCaches();
  invalidateAllPreviewCaches();
  return { success: true };
}

/**
 * Securely loads ticket details, conversationId, non-internal messages, logs, and CSAT status
 * for /portal/tickets/[id] using supabaseAdmin + LIFF identity verification (bypassing anon RLS issues).
 */
export async function getPortalTicketDetailAction(input: {
  ticketId: string;
  lineUserId?: string | null;
  idToken?: string | null;
}): Promise<{
  ticket: Record<string, unknown> | null;
  conversationId: string | null;
  messages: Record<string, unknown>[];
  logs: Record<string, unknown>[];
  survey: { responded: boolean; value: number; hasSurveyRecord: boolean };
  forbidden?: boolean;
  error?: string;
}> {
  const emptySurvey = { responded: false, value: 0, hasSurveyRecord: false };
  try {
    if (!input.ticketId || !UUID_REGEX.test(input.ticketId)) {
      return {
        ticket: null,
        conversationId: null,
        messages: [],
        logs: [],
        survey: emptySurvey,
        error: 'Invalid ticket ID',
      };
    }

    const { data: ticketData, error: ticketErr } = await supabaseAdmin
      .from('tickets')
      .select(
        '*, assigned_agent:profiles!assigned_agent_id(id, full_name, avatar_url, department, role)'
      )
      .eq('id', input.ticketId)
      .maybeSingle();

    if (ticketErr || !ticketData) {
      return {
        ticket: null,
        conversationId: null,
        messages: [],
        logs: [],
        survey: emptySurvey,
      };
    }

    const projectId = (ticketData as { project_id?: string | null }).project_id || null;
    const customerId = (ticketData as { customer_id?: string | null }).customer_id || null;
    const ticketOrgId = (ticketData as { organization_id?: string | null }).organization_id || null;

    // Run project resolution, conversation lookup, logs, and survey in parallel
    // while strictly verifying access (Decision 1B: reporter OR same-hospital colleague in same project).
    const needsAuthCheck = Boolean((input.lineUserId || input.idToken) && customerId);

    const verifyAccess = async (): Promise<boolean> => {
      if (!needsAuthCheck) return true;

      const [project, cookieSession] = await Promise.all([
        projectId
          ? resolveProjectById(projectId)
          : resolveProjectBySlug(null),
        readPortalSessionFromCookies(),
      ]);

      const identity = await verifyLiffIdentity({
        lineUserId: input.lineUserId,
        idToken: input.idToken,
        channelId: project?.line_channel_id,
        liffId: project?.line_liff_id,
        sessionLineUserId: cookieSession?.lineUserId || null,
      });

      let ownerQuery = supabaseAdmin
        .from('customers')
        .select('id, organization_id')
        .eq('line_user_id', identity.lineUserId);

      if (projectId) {
        ownerQuery = ownerQuery.eq('project_id', projectId);
      }

      const { data: ownerCustomer } = await ownerQuery.limit(1).maybeSingle();
      if (!ownerCustomer) return false;

      return canCustomerViewPortalTicket({
        viewerCustomerId: ownerCustomer.id,
        viewerOrganizationId: (ownerCustomer as { organization_id?: string | null }).organization_id,
        ticketCustomerId: customerId,
        ticketOrganizationId: ticketOrgId,
      });
    };

    const resolveConversationId = async (): Promise<string | null> => {
      const { data: convData } = await supabaseAdmin
        .from('conversations')
        .select('id')
        .eq('current_ticket_id', input.ticketId)
        .order('last_message_at', { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle();

      if (convData?.id) return convData.id;

      if (customerId) {
        const { data: convFallback } = await supabaseAdmin
          .from('conversations')
          .select('id')
          .eq('customer_id', customerId)
          .order('last_message_at', { ascending: false, nullsFirst: false })
          .limit(1)
          .maybeSingle();
        return convFallback?.id || null;
      }
      return null;
    };

    const [isOwner, cid, logsRes, surveyRes] = await Promise.all([
      verifyAccess(),
      resolveConversationId(),
      supabaseAdmin
        .from('ticket_logs')
        .select('id, created_at, action_type, to_status')
        .eq('ticket_id', input.ticketId)
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('csat_surveys')
        .select('score, responded_at')
        .eq('ticket_id', input.ticketId)
        .maybeSingle(),
    ]);

    if (!isOwner) {
      return {
        ticket: null,
        conversationId: null,
        messages: [],
        logs: [],
        survey: emptySurvey,
        forbidden: true,
        error: 'Access denied: user does not own this ticket',
      };
    }

    let messagesQuery = supabaseAdmin
      .from('messages')
      .select(
        'id, content, media_path, media_mime_type, sender_type, message_type, is_internal, created_at, ticket_id, conversation_id'
      )
      .neq('is_internal', true);

    if (cid) {
      messagesQuery = messagesQuery.or(
        `ticket_id.eq.${input.ticketId},conversation_id.eq.${cid}`
      );
    } else {
      messagesQuery = messagesQuery.eq('ticket_id', input.ticketId);
    }

    const messagesRes = await messagesQuery.order('created_at', { ascending: true });

    const sData = surveyRes.data as {
      score?: number | null;
      responded_at?: string | null;
    } | null;
    const sValue = typeof sData?.score === 'number' ? sData.score : 0;
    const sResponded = Boolean(sData?.responded_at || sValue > 0);

    return {
      ticket: ticketData as Record<string, unknown>,
      conversationId: cid,
      messages: (messagesRes.data || []) as Record<string, unknown>[],
      logs: (logsRes.data || []) as Record<string, unknown>[],
      survey: {
        responded: sResponded,
        value: sValue,
        hasSurveyRecord: Boolean(sData),
      },
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load portal ticket';
    return {
      ticket: null,
      conversationId: null,
      messages: [],
      logs: [],
      survey: emptySurvey,
      error: message,
    };
  }
}

/**
 * Registers or updates a customer profile from the Customer Portal / LINE LIFF.
 * Uses supabaseAdmin after verifying LINE LIFF identity to safely bypass anon RLS restrictions.
 */
export async function registerPortalCustomerAction(input: {
  lineUserId?: string | null;
  idToken?: string | null;
  projectId?: string | null;
  projectSlug?: string | null;
  displayName: string;
  lineUsername?: string | null;
  pictureUrl?: string | null;
  organizationId: string;
  departmentId: string;
  positionId: string;
}): Promise<{ success: boolean; customerId?: string; error?: string }> {
  try {
    const displayName = input.displayName?.trim();
    if (!displayName) {
      return { success: false, error: 'กรุณาระบุชื่อ-นามสกุลผู้ใช้งาน' };
    }
    if (!input.organizationId || !input.departmentId || !input.positionId) {
      return { success: false, error: 'กรุณาระบุข้อมูลหน่วยงาน แผนก และตำแหน่งให้ครบถ้วน' };
    }

    const [project, cookieSession] = await Promise.all([
      input.projectId
        ? resolveProjectById(input.projectId)
        : resolveProjectBySlug(input.projectSlug),
      readPortalSessionFromCookies(),
    ]);
    const realProjectId = project && project.id !== 'default-env-fallback' ? project.id : null;

    const identity = await verifyLiffIdentity({
      lineUserId: input.lineUserId,
      idToken: input.idToken,
      channelId: project?.line_channel_id,
      liffId: project?.line_liff_id,
      sessionLineUserId: cookieSession?.lineUserId || null,
    });

    if (identity.verified) {
      void writePortalSessionCookie({
        lineUserId: identity.lineUserId,
        projectId: realProjectId,
        projectSlug: project?.slug || input.projectSlug || null,
        displayName,
        pictureUrl: input.pictureUrl || null,
      });
    }

    let existingQuery = supabaseAdmin
      .from('customers')
      .select('id')
      .eq('line_user_id', identity.lineUserId);

    if (realProjectId) {
      existingQuery = existingQuery.eq('project_id', realProjectId);
    }

    const { data: existing } = await existingQuery.limit(1).maybeSingle();

    const payload: Record<string, unknown> = {
      line_user_id: identity.lineUserId,
      display_name: displayName,
      full_name: displayName,
      line_username: input.lineUsername || null,
      organization_id: input.organizationId,
      department_id: input.departmentId,
      position_id: input.positionId,
      updated_at: new Date().toISOString(),
    };

    if (input.pictureUrl) {
      payload.avatar_url = input.pictureUrl;
    }
    if (realProjectId) {
      payload.project_id = realProjectId;
    }

    const writeCustomer = async (row: Record<string, unknown>) => {
      if (existing?.id) {
        return supabaseAdmin
          .from('customers')
          .update(row)
          .eq('id', existing.id)
          .select('id')
          .single();
      }
      return supabaseAdmin
        .from('customers')
        .insert([row])
        .select('id')
        .single();
    };

    let { data: saved, error: saveError } = await writeCustomer(payload);

    if (saveError?.code === 'PGRST204' && String(saveError.message || '').includes('avatar_url')) {
      const fallbackPayload = { ...payload };
      delete fallbackPayload.avatar_url;
      const fallback = await writeCustomer(fallbackPayload);
      saved = fallback.data;
      saveError = fallback.error;
    }

    if (saveError) {
      return { success: false, error: saveError.message || 'ไม่สามารถบันทึกข้อมูลผู้ใช้งานได้' };
    }

    invalidateLiveCacheForProject(realProjectId);
    invalidateAllPreviewCaches();
    return { success: true, customerId: saved?.id };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'ไม่สามารถบันทึกข้อมูลผู้ใช้งานได้';
    return { success: false, error: message };
  }
}

/**
 * Syncs basic LINE profile metadata (avatar, LINE display name) upon LIFF initialization.
 * Preserves existing registered display_name if customer is already registered.
 */
export async function syncLiffCustomerProfileAction(input: {
  lineUserId?: string | null;
  idToken?: string | null;
  projectId?: string | null;
  projectSlug?: string | null;
  displayName: string;
  pictureUrl?: string | null;
}): Promise<{ success: boolean }> {
  try {
    const [project, cookieSession] = await Promise.all([
      input.projectId
        ? resolveProjectById(input.projectId)
        : resolveProjectBySlug(input.projectSlug),
      readPortalSessionFromCookies(),
    ]);
    const realProjectId = project && project.id !== 'default-env-fallback' ? project.id : null;

    const identity = await verifyLiffIdentity({
      lineUserId: input.lineUserId,
      idToken: input.idToken,
      channelId: project?.line_channel_id,
      liffId: project?.line_liff_id,
      sessionLineUserId: cookieSession?.lineUserId || null,
    });

    if (identity.verified && (!cookieSession || cookieSession.lineUserId !== identity.lineUserId)) {
      await writePortalSessionCookie({
        lineUserId: identity.lineUserId,
        projectId: realProjectId,
        projectSlug: project?.slug || input.projectSlug || null,
        displayName: input.displayName,
        pictureUrl: input.pictureUrl || null,
      });
    }

    let existingQuery = supabaseAdmin
      .from('customers')
      .select('id, display_name, organization_id')
      .eq('line_user_id', identity.lineUserId);

    if (realProjectId) {
      existingQuery = existingQuery.eq('project_id', realProjectId);
    }

    const { data: existing } = await existingQuery.limit(1).maybeSingle();

    const metadata = {
      line_profile: {
        display_name: input.displayName,
        picture_url: input.pictureUrl || null,
        synced_at: new Date().toISOString(),
      },
    };

    const payload: Record<string, unknown> = {
      line_user_id: identity.lineUserId,
      avatar_url: input.pictureUrl || null,
      line_username: input.displayName,
      metadata,
      updated_at: new Date().toISOString(),
    };

    if (!existing?.organization_id || !existing?.display_name) {
      payload.display_name = input.displayName;
    }
    if (realProjectId) {
      payload.project_id = realProjectId;
    }

    const writeRow = async (row: Record<string, unknown>) => {
      if (existing?.id) {
        return supabaseAdmin.from('customers').update(row).eq('id', existing.id);
      }
      return supabaseAdmin.from('customers').insert([row]);
    };

    let { error: syncError } = await writeRow(payload);

    if (syncError?.code === 'PGRST204' && String(syncError.message || '').includes('avatar_url')) {
      const fallbackPayload = { ...payload };
      delete fallbackPayload.avatar_url;
      const fallback = await writeRow(fallbackPayload);
      syncError = fallback.error;
    }

    if (syncError) {
      console.warn('syncLiffCustomerProfileAction warning:', syncError.message);
      return { success: false };
    }

    return { success: true };
  } catch (err) {
    console.warn('syncLiffCustomerProfileAction skipped:', err);
    return { success: false };
  }
}

/**
 * Fetches the verified customer profile and paginated tickets for the Portal home page.
 * Uses supabaseAdmin after verifying LIFF identity so RLS never blocks legitimate LINE users.
 */
export async function getPortalBootstrapAction(input: {
  lineUserId?: string | null;
  idToken?: string | null;
  projectId?: string | null;
  projectSlug?: string | null;
  page?: number;
  pageSize?: number;
  searchQuery?: string;
  mode?: 'full' | 'customer_only';
  scope?: 'mine' | 'organization';
  skipSurveyCheck?: boolean;
}): Promise<{
  customer: Record<string, unknown> | null;
  activeTickets: Record<string, unknown>[];
  pastTickets: Record<string, unknown>[];
  totalHistory: number;
  orgActiveCount: number;
  pendingSurveyTicket: Record<string, unknown> | null;
  error?: string;
}> {
  try {
    const [project, cookieSession] = await Promise.all([
      input.projectId
        ? resolveProjectById(input.projectId)
        : resolveProjectBySlug(input.projectSlug),
      readPortalSessionFromCookies(),
    ]);
    const realProjectId = project && project.id !== 'default-env-fallback' ? project.id : null;

    const identity = await verifyLiffIdentity({
      lineUserId: input.lineUserId,
      idToken: input.idToken,
      channelId: project?.line_channel_id,
      liffId: project?.line_liff_id,
      sessionLineUserId: cookieSession?.lineUserId || null,
    });

    let custQuery = supabaseAdmin
      .from('customers')
      .select(
        'id, display_name, full_name, organization_id, department_id, position_id, project_id, organizations(name, abbreviation)'
      )
      .eq('line_user_id', identity.lineUserId);

    if (realProjectId) {
      custQuery = custQuery.eq('project_id', realProjectId);
    }

    const { data: customer, error: custError } = await custQuery.limit(1).maybeSingle();
    if (custError) {
      return {
        customer: null,
        activeTickets: [],
        pastTickets: [],
        totalHistory: 0,
        orgActiveCount: 0,
        pendingSurveyTicket: null,
        error: custError.message,
      };
    }

    if (
      identity.verified &&
      (!cookieSession ||
        cookieSession.lineUserId !== identity.lineUserId ||
        (customer?.id && cookieSession.customerId !== customer.id))
    ) {
      await writePortalSessionCookie({
        lineUserId: identity.lineUserId,
        customerId: (customer?.id as string | null) || null,
        projectId: realProjectId,
        projectSlug: project?.slug || input.projectSlug || null,
        displayName:
          (customer?.display_name as string | null) ||
          cookieSession?.displayName ||
          null,
        pictureUrl: cookieSession?.pictureUrl || null,
      });
    }

    if (!customer || !customer.organization_id || input.mode === 'customer_only') {
      return {
        customer: (customer as Record<string, unknown>) || null,
        activeTickets: [],
        pastTickets: [],
        totalHistory: 0,
        orgActiveCount: 0,
        pendingSurveyTicket: null,
      };
    }

    const page = Math.max(1, input.page || 1);
    const pageSize = Math.max(1, input.pageSize || 5);
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const cleanQuery = (input.searchQuery || '').trim();
    const scope = input.scope === 'organization' ? 'organization' : 'mine';
    const shouldCheckSurvey = !input.skipSurveyCheck && page === 1 && !cleanQuery;

    // Decision 1B: Hospital-shared LIFF visibility supports toggling between
    // personal tickets (`mine`) and all hospital tickets (`organization`) within the same project.
    let activeQuery = supabaseAdmin
      .from('tickets')
      .select(
        'id, ticket_no, subject, status, customer_id, assigned_agent_id, assigned_agent:profiles!assigned_agent_id(full_name), reporter:customers!customer_id(id, display_name, full_name), created_at, resolved_at'
      )
      .not('status', 'in', '("Resolved","Closed","Canceled","resolved","closed","canceled")');

    let pastQuery = supabaseAdmin
      .from('tickets')
      .select(
        'id, ticket_no, subject, status, customer_id, reporter:customers!customer_id(id, display_name, full_name), created_at, resolved_at',
        { count: 'exact' }
      )
      .in('status', ['Resolved', 'Closed', 'Canceled', 'resolved', 'closed', 'canceled']);

    if (scope === 'organization') {
      activeQuery = activeQuery.eq('organization_id', customer.organization_id);
      pastQuery = pastQuery.eq('organization_id', customer.organization_id);
      if (realProjectId) {
        activeQuery = activeQuery.eq('project_id', realProjectId);
        pastQuery = pastQuery.eq('project_id', realProjectId);
      }
    } else {
      activeQuery = activeQuery.eq('customer_id', customer.id);
      pastQuery = pastQuery.eq('customer_id', customer.id);
    }

    if (cleanQuery) {
      pastQuery = pastQuery.or(`ticket_no.ilike.%${cleanQuery}%,subject.ilike.%${cleanQuery}%`);
    }

    let orgActiveCountQuery = supabaseAdmin
      .from('tickets')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', customer.organization_id)
      .not('status', 'in', '("Resolved","Closed","Canceled","resolved","closed","canceled")');

    if (realProjectId) {
      orgActiveCountQuery = orgActiveCountQuery.eq('project_id', realProjectId);
    }

    const [activeRes, pastRes, orgCountRes, recentResolvedRes] = await Promise.all([
      activeQuery.order('created_at', { ascending: false }).limit(scope === 'organization' ? 40 : 25),
      pastQuery.order('created_at', { ascending: false }).range(from, to),
      orgActiveCountQuery,
      // Only prompt CSAT survey for tickets reported by the current user
      shouldCheckSurvey
        ? supabaseAdmin
            .from('tickets')
            .select('id, ticket_no, subject, status, created_at, resolved_at')
            .eq('customer_id', customer.id)
            .in('status', ['Resolved', 'resolved'])
            .order('resolved_at', { ascending: false, nullsFirst: false })
            .limit(5)
        : Promise.resolve({ data: [], error: null }),
    ]);

    let pendingSurveyTicket: Record<string, unknown> | null = null;
    const resolvedCandidates = (recentResolvedRes.data || []) as Array<{
      id: string;
      ticket_no?: string | null;
      subject?: string | null;
      status?: string | null;
      created_at?: string | null;
      resolved_at?: string | null;
    }>;

    if (resolvedCandidates.length > 0) {
      const candidateIds = resolvedCandidates.map((t) => t.id);
      const { data: surveyRows, error: surveyErr } = await supabaseAdmin
        .from('csat_surveys')
        .select('ticket_id, score, responded_at')
        .in('ticket_id', candidateIds);

      if (!surveyErr) {
        const surveyByTicketId = new Map(
          (surveyRows || []).map((row) => [String(row.ticket_id), row])
        );
        const unrated = resolvedCandidates.find((ticket) => {
          const survey = surveyByTicketId.get(ticket.id);
          const hasScore = typeof survey?.score === 'number' && survey.score > 0;
          return !survey || (!survey.responded_at && !hasScore);
        });
        pendingSurveyTicket = (unrated as Record<string, unknown>) || null;
      }
    }

    const activeRows = (activeRes.data || []) as Record<string, unknown>[];
    return {
      customer: customer as Record<string, unknown>,
      activeTickets: activeRows,
      pastTickets: (pastRes.data || []) as Record<string, unknown>[],
      totalHistory: pastRes.count || 0,
      orgActiveCount:
        typeof orgCountRes.count === 'number'
          ? orgCountRes.count
          : scope === 'organization'
            ? activeRows.length
            : 0,
      pendingSurveyTicket,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load portal data';
    return {
      customer: null,
      activeTickets: [],
      pastTickets: [],
      totalHistory: 0,
      orgActiveCount: 0,
      pendingSurveyTicket: null,
      error: message,
    };
  }
}
