'use server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { invalidateAllLiveCaches } from '@/lib/cache/liveCache';
import { invalidateAllPreviewCaches } from '@/lib/reports/previewCache';
import {
  dispatchPortalNewMessage,
  dispatchPortalTicketStatus,
  dispatchStaffTicketUpdatedNotification,
} from '@/modules/notifications/service';
import { transitionTicketStatus } from '@/modules/tickets/service';
import { normalizeTicketStatus } from '@/modules/shared/businessRules';
import crypto from 'crypto';

type TicketUpdatePayload = Record<string, string | null>;

// Helper to authenticate session dynamically on server
async function getSessionUser() {
  const cookieStore = await cookies();
  const supabaseAuth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll(); },
      },
    }
  );
  
  const { data: { user }, error } = await supabaseAuth.auth.getUser();
  if (error || !user) throw new Error('Unauthorized Access. Invalid Session.');
  return user;
}

async function verifyAgentRole(userId: string) {
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .single();

  if (!profile || !['Agent', 'Administrator'].includes(profile.role)) {
    throw new Error('Unauthorized: Agent role required');
  }
  return profile.role;
}

export async function claimTicketServerAction(ticketId: string) {
  const user = await getSessionUser();
  const agentId = user.id;

  const { data, error } = await supabaseAdmin.rpc('claim_ticket_secure', {
    p_ticket_id: ticketId,
    p_agent_id: agentId
  });

  if (error) throw new Error(error.message);

  const result = data as { ticket: Record<string, unknown>; conversationId: string | null };

  await dispatchPortalTicketStatus({
    ticketId,
    customerId: (result.ticket?.customer_id as string | null) || null,
    organizationId: (result.ticket?.organization_id as string | null) || null,
    projectId: (result.ticket?.project_id as string | null) || null,
    status: String(result.ticket?.status || 'In Progress'),
    assigned_agent_id: agentId,
  });

  invalidateAllLiveCaches();
  invalidateAllPreviewCaches();
  
  return { ticket: result.ticket, conversationId: result.conversationId };
}

async function createHandoffRecord(
  ticketId: string,
  status: 'Escalated' | 'Pending',
  agentId: string,
  escalationToken?: string,
  expiresInHours?: number
) {
  const tokenToUse = escalationToken || crypto.randomUUID();
  const securePin = Math.floor(1000 + Math.random() * 9000).toString();
  const expiresAt = new Date(Date.now() + (expiresInHours || 72) * 60 * 60 * 1000).toISOString();

  // Mark previous active/claimed handoffs for this ticket as Expired
  await supabaseAdmin
    .from('ticket_handoffs')
    .update({ status: 'Expired', updated_at: new Date().toISOString() })
    .eq('ticket_id', ticketId)
    .in('status', ['Active', 'Claimed']);

  const { error } = await supabaseAdmin
    .from('ticket_handoffs')
    .insert([{
      ticket_id: ticketId,
      handoff_type: status,
      token: tokenToUse,
      secure_pin: securePin,
      status: 'Active',
      created_by: agentId,
      expires_at: expiresAt,
    }]);

  if (error) {
    console.error('Error inserting handoff record:', error);
  }
  return { token: tokenToUse, pin: securePin };
}

export async function updateTicketStatusAction(
  ticketId: string,
  newStatus: string,
  note?: string,
  escalationToken?: string,
  expiresInHours?: number
) {
  const normalizedTarget = normalizeTicketStatus(newStatus);
  if (!normalizedTarget) {
    throw new Error(`Invalid ticket status: "${newStatus}"`);
  }

  return transitionTicketStatus({
    ticketId,
    targetStatus: normalizedTarget,
    note: note ?? null,
    escalationToken: escalationToken ?? null,
    expiresInHours: expiresInHours ?? 72,
  });
}

export async function transferTicketAction(ticketId: string, toAgentId?: string, toTeamId?: string, reason?: string) {
   const user = await getSessionUser();
   await verifyAgentRole(user.id);
   const fromAgentId = user.id;

   const updateData: TicketUpdatePayload = { 
     updated_at: new Date().toISOString(),
     status: 'Escalated' 
   };
   if (toAgentId) updateData.assigned_agent_id = toAgentId;
   if (toTeamId) updateData.assigned_team_id = toTeamId;

   const { data: ticket, error: transferError } = await supabaseAdmin
     .from('tickets')
     .update(updateData)
     .eq('id', ticketId)
     .select()
     .single();

   if (transferError) throw new Error(transferError.message);

   const handoff = await createHandoffRecord(ticketId, 'Escalated', fromAgentId);

   await supabaseAdmin.from('ticket_logs').insert([{
     ticket_id: ticketId,
     action_type: 'transfer',
     to_status: 'Escalated',
     performer_id: fromAgentId,
     to_user_id: toAgentId,
     to_team_id: toTeamId,
     note: reason || 'Ticket transferred securely'
   }]);

   // v3.1: Close active conversations on transfer (since status becomes Escalated)
   await supabaseAdmin
     .from('conversations')
     .update({ 
       status: 'closed',
       current_ticket_id: null 
     })
     .eq('current_ticket_id', ticketId)
     .eq('status', 'active');

   const ticketMeta = ticket as {
     customer_id?: string | null;
     organization_id?: string | null;
     project_id?: string | null;
     assigned_agent_id?: string | null;
     ticket_no?: string | null;
   };

   await Promise.all([
     dispatchPortalTicketStatus({
       ticketId,
       customerId: ticketMeta?.customer_id || null,
       organizationId: ticketMeta?.organization_id || null,
       projectId: ticketMeta?.project_id || null,
       status: 'Escalated',
       assigned_agent_id: ticketMeta?.assigned_agent_id || null,
     }),
     dispatchStaffTicketUpdatedNotification({
       event: 'handoff_updated',
       update: {
         id: ticketId,
         ticket_no: ticketMeta?.ticket_no || null,
         status: 'Escalated',
         project_id: ticketMeta?.project_id || null,
         assigned_agent_id: toAgentId || ticketMeta?.assigned_agent_id || null,
         target_agent_id: toAgentId || null,
         note: reason || 'มีการโอนงานใหม่ให้คุณ',
         updated_at: new Date().toISOString(),
       },
     }),
   ]);

   invalidateAllLiveCaches();
   invalidateAllPreviewCaches();
   
   return {
     ...ticket,
     escalation_token: handoff.token,
     escalation_pin: handoff.pin
   };
}

export async function resolveTicketAction(
   ticketId: string, 
   resolutionSummary: string, 
   module?: string, 
   issueType?: string,
   conversationId?: string
) {
   const user = await getSessionUser();
   const agentId = user.id;

   // Query current status of the ticket
   const { data: currentTicket, error: fetchError } = await supabaseAdmin
     .from('tickets')
     .select('status')
     .eq('id', ticketId)
     .single();

   if (fetchError || !currentTicket) {
     throw new Error('ไม่พบข้อมูลใบงานในระบบ');
   }

   const currentStatus = currentTicket.status;
   let targetStatus = 'Resolved';

   // Special routing: Escalated or Pending tickets go to Fix Completed first
   if (currentStatus === 'Escalated' || currentStatus === 'Pending') {
     targetStatus = 'Fix Completed';
   }

   const updateData: TicketUpdatePayload = { 
     status: targetStatus,
     resolved_at: targetStatus === 'Resolved' ? new Date().toISOString() : null,
     resolution_summary: resolutionSummary,
     updated_at: new Date().toISOString()
   };

   if (module) updateData.module = module;
   if (issueType) updateData.issue_type = issueType;

    let ticket, resolveError;
    try {
      const result = await supabaseAdmin
        .from('tickets')
        .update(updateData)
        .eq('id', ticketId)
        .select()
        .single();
      ticket = result.data;
      resolveError = result.error;
    } catch (e: unknown) {
      console.error('[ResolveAction] Unexpected Database Error:', e);
      const errorMessage = e instanceof Error ? e.message : String(e);
      throw new Error(`เกิดข้อผิดพลาดในการเชื่อมต่อฐานข้อมูล: ${errorMessage}`);
    }

    if (resolveError) {
      console.error('[ResolveAction] DB Update Error:', resolveError);
      if (resolveError.code === '22P02') {
        throw new Error(`ประเภทงาน "${issueType}" ไม่สอดคล้องกับค่าที่ฐานข้อมูลยอมรับ (Enum Mismatch) กรุณาตรวจสอบและรันสคริปต์ SQL Migration`);
      }
      throw new Error(resolveError.message);
    }

   try {
      // Record Log
      await supabaseAdmin.from('ticket_logs').insert([{
        ticket_id: ticketId,
        action_type: 'resolve',
        from_status: currentStatus,
        to_status: targetStatus,
        performer_id: agentId,
        note: resolutionSummary
      }]);

      // Only handle CSAT and Conversations if there is a customer linked
      if (ticket?.customer_id) {
         // 1. Create CSAT Survey record when ticket is fully Resolved (not on Fix Completed awaiting QA).
         // Outbound LINE push on ticket resolution is disabled to stay within LINE OA Free Plan quota;
         // customers see the resolved status and CSAT prompt in real time inside the LIFF Portal.
         if (targetStatus === 'Resolved') {
           try {
             await supabaseAdmin.from('csat_surveys').upsert({
                ticket_id: ticketId,
                sent_at: new Date().toISOString()
             }, { onConflict: 'ticket_id' });
           } catch (csatErr) {
             console.error('[ResolveAction] Silent CSAT Error:', csatErr);
           }
         }

         // 2. Close only the conversation that belongs to this ticket resolution if NOT going to Fix Completed.
         // Never close every active conversation of the same customer.
         if (targetStatus !== 'Fix Completed') {
           if (conversationId) {
             await supabaseAdmin
               .from('conversations')
               .update({
                 status: 'closed',
                 current_ticket_id: null,
               })
               .eq('id', conversationId)
               .eq('status', 'active');
           } else {
             await supabaseAdmin
               .from('conversations')
               .update({
                 status: 'closed',
                 current_ticket_id: null,
               })
               .eq('current_ticket_id', ticketId)
               .eq('status', 'active');
           }
         }
     }

     // 3. Send system message if requested (Atomic)
     if (conversationId) {
        const content =
          targetStatus === 'Fix Completed'
            ? `[SYSTEM] ส่งมอบงานแก้ไขแล้ว (รอตรวจสอบคุณภาพ): ${resolutionSummary}\nโมดูล: ${module || 'N/A'}`
            : `[SYSTEM] งานได้รับการแก้ไขแล้ว: ${resolutionSummary}\n` +
              `โมดูล: ${module || 'N/A'}\n` +
              `กรุณาประเมินความพึงพอใจจากหน้าพอร์ทัลลูกค้า`;
        const { data: sysMsg } = await supabaseAdmin
          .from('messages')
          .insert([{
             conversation_id: conversationId,
             ticket_id: ticketId,
             sender_type: 'system',
             content: content,
             staff_id: agentId,
             message_type: 'text'
          }])
          .select('id, conversation_id, ticket_id, sender_type, content, media_path, media_mime_type, message_type, is_internal, created_at')
          .single();
        if (sysMsg) {
          await dispatchPortalNewMessage(ticketId, sysMsg, (ticket as { project_id?: string | null })?.project_id || null);
        }
     }

     const resolvedTicketMeta = ticket as {
       customer_id?: string | null;
       organization_id?: string | null;
       project_id?: string | null;
       assigned_agent_id?: string | null;
     };

     await dispatchPortalTicketStatus({
       ticketId,
       customerId: resolvedTicketMeta?.customer_id || null,
       organizationId: resolvedTicketMeta?.organization_id || null,
       projectId: resolvedTicketMeta?.project_id || null,
       status: targetStatus,
       assigned_agent_id: resolvedTicketMeta?.assigned_agent_id || null,
       resolution_summary: resolutionSummary,
     });
   } catch (postError) {
     // Even if logs/CSAT/conv fails, we already updated the ticket status.
     // We log it but don't necessarily crash the whole resolve action.
     console.error('[ResolveAction] Post-update processing error:', postError);
   }

    // Record QA Approval verification if transitioning from Fix Completed
    if (currentStatus === 'Fix Completed') {
      try {
        const { data: latestHandoff } = await supabaseAdmin
          .from('ticket_handoffs')
          .select('id, status')
          .eq('ticket_id', ticketId)
          .in('status', ['Active', 'Claimed', 'Completed'])
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        await supabaseAdmin.from('ticket_verifications').insert([{
          ticket_id: ticketId,
          reviewer_id: agentId,
          decision: 'Approved',
          feedback_notes: resolutionSummary || null,
          handoff_id: latestHandoff?.id || null
        }]);

        if (latestHandoff && latestHandoff.status !== 'Completed') {
          await supabaseAdmin
            .from('ticket_handoffs')
            .update({ status: 'Completed', updated_at: new Date().toISOString() })
            .eq('id', latestHandoff.id);
        }
      } catch (verError) {
        console.error('[ResolveAction] Failed to record QA approval verification:', verError);
      }
    }

    invalidateAllLiveCaches();
    invalidateAllPreviewCaches();
    return ticket;
}

export async function reviewFixCompletedAction(
  ticketId: string,
  decision: 'accept' | 'reject',
  note?: string
) {
  const user = await getSessionUser();
  await verifyAgentRole(user.id);

  const { data: currentTicket, error: currentError } = await supabaseAdmin
    .from('tickets')
    .select('id, status, assigned_agent_id')
    .eq('id', ticketId)
    .single();

  if (currentError || !currentTicket) {
    throw new Error(currentError?.message || 'Ticket not found');
  }

  if (currentTicket.status !== 'Fix Completed') {
    throw new Error('Ticket is not in Fix Completed state');
  }

  if (decision === 'accept') {
    // Accept path intentionally keeps flow on existing resolve modal.
    return currentTicket;
  }

  // 1. Find the latest handoff (Active, Claimed, or Completed by external team) and previous status
  const { data: latestHandoff } = await supabaseAdmin
    .from('ticket_handoffs')
    .select('id, handoff_type')
    .eq('ticket_id', ticketId)
    .in('status', ['Active', 'Claimed', 'Completed'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: lastFixLog } = await supabaseAdmin
    .from('ticket_logs')
    .select('from_status')
    .eq('ticket_id', ticketId)
    .eq('to_status', 'Fix Completed')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const targetStatus = latestHandoff?.handoff_type || lastFixLog?.from_status || 'In Progress';

  // 2. Record QA Rejection verification
  await supabaseAdmin.from('ticket_verifications').insert([{
    ticket_id: ticketId,
    reviewer_id: user.id,
    decision: 'Rejected',
    feedback_notes: note || null,
    handoff_id: latestHandoff?.id || null
  }]);

  // 3. Mark handoff as Rejected
  if (latestHandoff) {
    await supabaseAdmin
      .from('ticket_handoffs')
      .update({ status: 'Rejected', updated_at: new Date().toISOString() })
      .eq('id', latestHandoff.id);
  }

  const { data: updated, error: updateError } = await supabaseAdmin
    .from('tickets')
    .update({
      status: targetStatus,
      resolved_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', ticketId)
    .select()
    .single();

  if (updateError) throw new Error(updateError.message);

  await supabaseAdmin.from('ticket_logs').insert([
    {
      ticket_id: ticketId,
      action_type: 'status_change',
      from_status: 'Fix Completed',
      to_status: targetStatus,
      performer_id: user.id,
      note: note?.trim() || `Owner requested more work after verification review, returned to ${targetStatus}`,
    },
  ]);

  if (currentTicket.assigned_agent_id && currentTicket.assigned_agent_id !== user.id) {
    await supabaseAdmin.from('notifications').insert([
      {
        user_id: currentTicket.assigned_agent_id,
        title: `Ticket ${ticketId} returned for rework`,
        body: note?.trim() || `Owner requested more work after verification review. Status returned to ${targetStatus}`,
        type: 'ticket',
        metadata: { ticket_id: ticketId, decision: 'reject', return_status: targetStatus },
      },
    ]);
  }

  const updatedMeta = updated as {
    customer_id?: string | null;
    organization_id?: string | null;
    project_id?: string | null;
    assigned_agent_id?: string | null;
    ticket_no?: string | null;
  };

  await Promise.all([
    dispatchPortalTicketStatus({
      ticketId,
      customerId: updatedMeta?.customer_id || null,
      organizationId: updatedMeta?.organization_id || null,
      projectId: updatedMeta?.project_id || null,
      status: targetStatus,
      assigned_agent_id: updatedMeta?.assigned_agent_id || null,
    }),
    dispatchStaffTicketUpdatedNotification({
      event: 'handoff_updated',
      update: {
        id: ticketId,
        ticket_no: updatedMeta?.ticket_no || null,
        status: targetStatus,
        previous_status: 'Fix Completed',
        project_id: updatedMeta?.project_id || null,
        assigned_agent_id: updatedMeta?.assigned_agent_id || null,
        target_agent_id:
          currentTicket.assigned_agent_id && currentTicket.assigned_agent_id !== user.id
            ? currentTicket.assigned_agent_id
            : null,
        note:
          note?.trim() ||
          `Owner requested more work after verification review. Status returned to ${targetStatus}`,
        updated_at: new Date().toISOString(),
      },
    }),
  ]);

  invalidateAllLiveCaches();
  invalidateAllPreviewCaches();
  return updated;
}

export async function updateTicketTriageAction(input: {
  ticketId: string;
  impactLevel: 'major' | 'minor';
  workgroupCategory: string;
  impactDescription?: string | null;
}) {
  const user = await getSessionUser();
  await verifyAgentRole(user.id);

  const impactLevel = input.impactLevel === 'major' ? 'major' : 'minor';
  const workgroupCategory = input.workgroupCategory?.trim() || 'uncategorized';
  const impactDescription = input.impactDescription?.trim() || null;

  const { data, error } = await supabaseAdmin
    .from('tickets')
    .update({
      impact_level: impactLevel,
      workgroup_category: workgroupCategory,
      impact_description: impactDescription,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.ticketId)
    .select('id, impact_level, workgroup_category, impact_description')
    .single();

  if (error) {
    if (error.code === '42703' || error.code === 'PGRST204') {
      throw new Error(
        'ฐานข้อมูลยังไม่ได้รันสคริปต์ SQL Migration (supabase/hospital_portal_phase1_v2.2.sql)'
      );
    }
    throw new Error(error.message);
  }

  await supabaseAdmin.from('ticket_logs').insert([
    {
      ticket_id: input.ticketId,
      action_type: 'triage_update',
      performer_id: user.id,
      note: `Updated triage: ${impactLevel === 'major' ? 'เรื่องหลัก' : 'เรื่องรอง'} · ${workgroupCategory}`,
    },
  ]);

  invalidateAllLiveCaches();
  invalidateAllPreviewCaches();
  return data;
}
