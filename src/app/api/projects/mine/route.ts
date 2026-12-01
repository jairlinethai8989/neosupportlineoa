import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase-server';
import { getUserProjectScope } from '@/lib/projects/projectAccess';

export async function GET() {
  try {
    const supabaseServer = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabaseServer.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const scope = await getUserProjectScope(user.id);
    return NextResponse.json({
      isAdmin: scope.isAdmin,
      projects: scope.projects,
      projectIds: scope.projectIds,
    });
  } catch (err: unknown) {
    console.error('[projects/mine]', err);
    return NextResponse.json({ error: 'ไม่สามารถโหลดรายชื่อโครงการได้' }, { status: 500 });
  }
}
