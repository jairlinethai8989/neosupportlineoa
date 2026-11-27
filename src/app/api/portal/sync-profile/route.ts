import { NextResponse } from 'next/server';
import { syncLiffCustomerProfileAction } from '@/app/actions/portalActions';

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      lineUserId?: string | null;
      idToken?: string | null;
      projectId?: string | null;
      projectSlug?: string | null;
      displayName?: string;
      pictureUrl?: string | null;
    };

    if (!body.displayName) {
      return NextResponse.json({ success: false }, { status: 400 });
    }

    const result = await syncLiffCustomerProfileAction({
      lineUserId: body.lineUserId,
      idToken: body.idToken,
      projectId: body.projectId,
      projectSlug: body.projectSlug,
      displayName: body.displayName,
      pictureUrl: body.pictureUrl || null,
    });

    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return NextResponse.json({ success: false }, { status: 200 });
  }
}
