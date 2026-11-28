import { NextResponse } from 'next/server';
import { getPortalPublicConfigBundle } from '@/lib/server/portalConfig';

const CACHE_HEADERS = {
  'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
};

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const slug = searchParams.get('project');
    const ticketId = searchParams.get('ticketId');

    const bundle = await getPortalPublicConfigBundle({
      projectSlug: slug,
      ticketId,
    });

    if (!bundle) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    return NextResponse.json(bundle, { headers: CACHE_HEADERS });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load project config';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
