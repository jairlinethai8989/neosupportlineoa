import { NextResponse } from 'next/server';
import { getPortalPublicConfigBundle } from '@/lib/server/portalConfig';
import { enforcePublicRateLimit } from '@/lib/security/rateLimit';

const CACHE_HEADERS = {
  'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
};

export async function GET(req: Request) {
  const limited = enforcePublicRateLimit(req, 'portal:project-config', 120, 60_000);
  if (limited) return limited;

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
    console.error('[portal/project-config]', err);
    return NextResponse.json({ error: 'ไม่สามารถโหลดการตั้งค่าโครงการได้' }, { status: 500 });
  }
}
