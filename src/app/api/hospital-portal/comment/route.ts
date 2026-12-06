import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  extractPortalTokenFromRequest,
  resolveHospitalPortalToken,
} from '@/lib/server/hospitalPortalAuth';
import { maskSensitivePatientData } from '@/lib/security/pdpaMasker';
import { invalidateAllLiveCaches } from '@/lib/cache/liveCache';
import { invalidateAllPreviewCaches } from '@/lib/reports/previewCache';
import { notifyStaffGroupIfConfigured } from '@/lib/utils/lineNotifications';
import { enforcePublicRateLimit } from '@/lib/security/rateLimit';

const APP_BASE_URL = (
  process.env.NEXT_PUBLIC_APP_URL || 'https://neoworkspace.vercel.app'
).replace(/\/$/, '');

export async function POST(req: Request) {
  const limited = enforcePublicRateLimit(req, 'hospital:comment', 20, 60_000);
  if (limited) return limited;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      token?: string;
      ticketId?: string;
      authorName?: string;
      message?: string;
    };

    const rawToken = extractPortalTokenFromRequest(req, body.token);
    const resolved = await resolveHospitalPortalToken(rawToken);
    if (!resolved.context) {
      return NextResponse.json(
        { error: resolved.error || 'Unauthorized' },
        { status: resolved.status || 401 }
      );
    }

    const { link, organization, project } = resolved.context;

    if (link.access_mode !== 'view_and_respond') {
      return NextResponse.json(
        { error: 'ลิงก์นี้ถูกตั้งค่าให้ดูสถานะอย่างเดียว (Read-Only)' },
        { status: 403 }
      );
    }

    const ticketId = (body.ticketId || '').trim();
    const authorName = (body.authorName || '').trim().slice(0, 80);
    const rawMessage = (body.message || '').trim().slice(0, 2000);

    if (!ticketId) {
      return NextResponse.json({ error: 'กรุณาระบุใบงาน' }, { status: 400 });
    }
    if (authorName.length < 2) {
      return NextResponse.json({ error: 'กรุณาระบุชื่อผู้ส่งข้อมูลอย่างน้อย 2 ตัวอักษร' }, { status: 400 });
    }
    if (rawMessage.length < 2) {
      return NextResponse.json({ error: 'กรุณากรอกข้อความที่ต้องการส่งเพิ่มเติม' }, { status: 400 });
    }

    // Verify ticket belongs to the token's organization
    const { data: ticket, error: ticketErr } = await supabaseAdmin
      .from('tickets')
      .select('id, ticket_no, subject, customer_id, organization_id, project_id, status')
      .eq('id', ticketId)
      .eq('organization_id', organization.id)
      .maybeSingle();

    if (ticketErr || !ticket) {
      return NextResponse.json(
        { error: 'ไม่พบใบงานนี้ในหน่วยงานของคุณ' },
        { status: 404 }
      );
    }

    // Find or create a conversation so the reply appears immediately in staff /inbox
    let conversationId: string | null = null;
    const { data: existingConv } = await supabaseAdmin
      .from('conversations')
      .select('id')
      .eq('current_ticket_id', ticket.id)
      .order('last_message_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingConv?.id) {
      conversationId = String(existingConv.id);
    } else {
      const { data: msgConv } = await supabaseAdmin
        .from('messages')
        .select('conversation_id')
        .eq('ticket_id', ticket.id)
        .not('conversation_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (msgConv?.conversation_id) {
        conversationId = String(msgConv.conversation_id);
      }
    }

    const nowIso = new Date().toISOString();
    if (conversationId) {
      await supabaseAdmin
        .from('conversations')
        .update({
          status: 'active',
          current_ticket_id: ticket.id,
          last_message_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', conversationId);
    } else if (ticket.customer_id) {
      const convPayload: Record<string, unknown> = {
        customer_id: ticket.customer_id,
        current_ticket_id: ticket.id,
        status: 'active',
        last_message_at: nowIso,
        updated_at: nowIso,
      };
      if (ticket.project_id) {
        convPayload.project_id = ticket.project_id;
      }
      const { data: createdConv } = await supabaseAdmin
        .from('conversations')
        .insert([convPayload])
        .select('id')
        .maybeSingle();
      if (createdConv?.id) {
        conversationId = String(createdConv.id);
      }
    }

    const formattedContent = `[ผู้แจ้ง: ${authorName} · Hospital Portal]\n${rawMessage}`;
    const { data: insertedMsg, error: msgErr } = await supabaseAdmin
      .from('messages')
      .insert([
        {
          ticket_id: ticket.id,
          conversation_id: conversationId,
          sender_type: 'customer',
          content: formattedContent,
          message_type: 'text',
          is_internal: false,
        },
      ])
      .select('id, created_at')
      .single();

    if (msgErr) {
      return NextResponse.json(
        { error: msgErr.message || 'ไม่สามารถบันทึกข้อความได้' },
        { status: 500 }
      );
    }

    // Write audit trail in ticket_logs
    await supabaseAdmin.from('ticket_logs').insert([
      {
        ticket_id: ticket.id,
        action_type: 'hospital_portal_reply',
        note: `Hospital Portal follow-up from ${authorName}: ${rawMessage.slice(0, 300)}`,
      },
    ]);

    invalidateAllLiveCaches();
    invalidateAllPreviewCaches();

    // Notify staff LINE group (non-blocking)
    const inboxUrl = conversationId
      ? `${APP_BASE_URL}/inbox?cid=${conversationId}&tid=${ticket.id}`
      : `${APP_BASE_URL}/tickets/${ticket.id}`;

    const staffMessage = [
      `🏥 [Hospital Portal] มีข้อมูลเพิ่มเติมจาก รพ.`,
      `ใบงาน: #${ticket.ticket_no}`,
      `หน่วยงาน: ${organization.name}`,
      `เรื่อง: ${maskSensitivePatientData(String(ticket.subject || ''))}`,
      `ผู้ส่ง: ${authorName}`,
      `ข้อความ: ${maskSensitivePatientData(rawMessage).slice(0, 220)}`,
      `เปิดดูและตอบกลับ: ${inboxUrl}`,
    ].join('\n');

    void notifyStaffGroupIfConfigured(
      staffMessage,
      ticket.project_id || project?.id || null
    ).catch((err) => {
      console.error('Hospital Portal LINE staff notification failed:', err);
    });

    return NextResponse.json({
      success: true,
      reply: {
        id: String(insertedMsg.id),
        senderType: 'customer' as const,
        content: maskSensitivePatientData(formattedContent),
        createdAt: String(insertedMsg.created_at || nowIso),
      },
    });
  } catch (err: unknown) {
    console.error('[hospital-portal/comment]', err);
    return NextResponse.json({ error: 'ไม่สามารถส่งข้อความตอบกลับได้' }, { status: 500 });
  }
}
