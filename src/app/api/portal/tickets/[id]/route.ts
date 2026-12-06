import { NextResponse } from 'next/server';
import { getPortalTicketDetailAction } from '@/app/actions/portalActions';
import { enforcePublicRateLimit } from '@/lib/security/rateLimit';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const limited = enforcePublicRateLimit(req, 'portal:ticket-detail', 60, 60_000);
  if (limited) return limited;

  try {
    const { id } = await context.params;
    const body = (await req.json().catch(() => ({}))) as {
      lineUserId?: string | null;
      idToken?: string | null;
    };

    const result = await getPortalTicketDetailAction({
      ticketId: id,
      lineUserId: body.lineUserId,
      idToken: body.idToken,
    });

    return NextResponse.json(result, {
      status: result.forbidden ? 403 : 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err: unknown) {
    console.error('[portal/tickets/[id]]', err);
    return NextResponse.json(
      {
        ticket: null,
        conversationId: null,
        messages: [],
        logs: [],
        survey: { responded: false, value: 0, hasSurveyRecord: false },
        error: 'ไม่สามารถโหลดรายละเอียดใบงานได้',
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
