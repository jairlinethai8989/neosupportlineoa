import { NextResponse } from 'next/server';
import { getPortalTicketDetailAction } from '@/app/actions/portalActions';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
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
    const message = err instanceof Error ? err.message : 'Failed to load ticket detail';
    return NextResponse.json(
      {
        ticket: null,
        conversationId: null,
        messages: [],
        logs: [],
        survey: { responded: false, value: 0, hasSurveyRecord: false },
        error: message,
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
