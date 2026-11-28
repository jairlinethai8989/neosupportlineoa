import { NextResponse } from 'next/server';
import { getPortalBootstrapAction } from '@/app/actions/portalActions';

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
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
    };

    const result = await getPortalBootstrapAction(body);
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load portal data';
    return NextResponse.json(
      {
        customer: null,
        activeTickets: [],
        pastTickets: [],
        totalHistory: 0,
        orgActiveCount: 0,
        pendingSurveyTicket: null,
        error: message,
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
