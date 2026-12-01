import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase-server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  generatePortalToken,
  getPortalTokenHint,
  hashPortalToken,
  isMissingPortalLinksTableError,
  type HospitalPortalAccessMode,
} from '@/lib/server/hospitalPortalAuth';

async function authorizeMasterSettings(requireEdit: boolean) {
  const supabaseServer = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabaseServer.auth.getUser();
  if (!user) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('role, permissions, full_name')
    .eq('id', user.id)
    .maybeSingle();

  const isAdmin = profile?.role === 'Administrator';
  const perm = (profile?.permissions as Record<string, string> | null)?.settings_master;
  const allowed = isAdmin || (requireEdit ? perm === 'edit' : Boolean(perm && perm !== 'none'));

  if (!allowed) {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }

  return { user, profile };
}

function getBaseUrl(req: Request): string {
  const envUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (envUrl) return envUrl.replace(/\/$/, '');
  const origin = req.headers.get('origin')?.trim();
  if (origin) return origin.replace(/\/$/, '');
  const host = req.headers.get('host')?.trim();
  const proto = req.headers.get('x-forwarded-proto')?.trim() || 'https';
  if (host) return `${proto}://${host}`;
  return 'https://neoworkspace.vercel.app';
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authorizeMasterSettings(false);
    if (auth.error) return auth.error;

    const { id: organizationId } = await context.params;
    if (!organizationId) {
      return NextResponse.json({ error: 'Missing organization id' }, { status: 400 });
    }

    const { data, error } = await supabaseAdmin
      .from('organization_portal_links')
      .select(
        'id, organization_id, project_id, token_hint, access_mode, is_active, expires_at, last_accessed_at, created_at'
      )
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      if (isMissingPortalLinksTableError(error)) {
        return NextResponse.json({
          link: null,
          migrationRequired: true,
          message:
            'ยังไม่ได้สร้างตาราง organization_portal_links กรุณารันไฟล์ supabase/hospital_portal_phase1_v2.2.sql ใน Supabase SQL Editor ก่อนใช้งาน',
        });
      }
      console.error('[portal-link GET]', error);
      return NextResponse.json({ error: 'ไม่สามารถโหลดข้อมูลลิงก์พอร์ทัลได้' }, { status: 500 });
    }

    return NextResponse.json({ link: data || null, migrationRequired: false });
  } catch (err: unknown) {
    console.error('[portal-link GET]', err);
    return NextResponse.json({ error: 'ไม่สามารถโหลดข้อมูลลิงก์พอร์ทัลได้' }, { status: 500 });
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authorizeMasterSettings(true);
    if (auth.error || !auth.user) {
      return auth.error || NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id: organizationId } = await context.params;
    if (!organizationId) {
      return NextResponse.json({ error: 'Missing organization id' }, { status: 400 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      accessMode?: HospitalPortalAccessMode;
      expiresAt?: string | null;
    };
    const accessMode: HospitalPortalAccessMode =
      body.accessMode === 'read_only' ? 'read_only' : 'view_and_respond';

    const { data: org, error: orgError } = await supabaseAdmin
      .from('organizations')
      .select('id, name, project_id')
      .eq('id', organizationId)
      .maybeSingle();

    if (orgError || !org) {
      return NextResponse.json({ error: 'ไม่พบหน่วยงานที่ระบุ' }, { status: 404 });
    }

    // Deactivate any previous portal links for this organization so only the newest token is active
    const { error: deactivateError } = await supabaseAdmin
      .from('organization_portal_links')
      .update({ is_active: false })
      .eq('organization_id', organizationId)
      .eq('is_active', true);

    if (deactivateError) {
      if (isMissingPortalLinksTableError(deactivateError)) {
        return NextResponse.json(
          {
            error:
              'ยังไม่ได้ติดตั้งตาราง organization_portal_links กรุณารันไฟล์ supabase/hospital_portal_phase1_v2.2.sql ใน Supabase SQL Editor',
            migrationRequired: true,
          },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: deactivateError.message }, { status: 500 });
    }

    const rawToken = generatePortalToken();
    const tokenHash = hashPortalToken(rawToken);
    const tokenHint = getPortalTokenHint(rawToken);

    const { data: created, error: insertError } = await supabaseAdmin
      .from('organization_portal_links')
      .insert([
        {
          organization_id: org.id,
          project_id: org.project_id || null,
          token_hash: tokenHash,
          token_hint: tokenHint,
          access_mode: accessMode,
          is_active: true,
          expires_at: body.expiresAt || null,
          created_by: auth.user.id,
        },
      ])
      .select(
        'id, organization_id, project_id, token_hint, access_mode, is_active, expires_at, last_accessed_at, created_at'
      )
      .single();

    if (insertError) {
      return NextResponse.json({ error: insertError.message }, { status: 500 });
    }

    const baseUrl = getBaseUrl(req);
    const rawUrl = `${baseUrl}/hospital#${rawToken}`;

    return NextResponse.json({
      link: created,
      rawUrl,
      organizationName: org.name,
    });
  } catch (err: unknown) {
    console.error('[portal-link POST]', err);
    return NextResponse.json({ error: 'ไม่สามารถสร้างลิงก์พอร์ทัลได้' }, { status: 500 });
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authorizeMasterSettings(true);
    if (auth.error) return auth.error;

    const { id: organizationId } = await context.params;
    const body = (await req.json().catch(() => ({}))) as {
      linkId?: string;
      isActive?: boolean;
      accessMode?: HospitalPortalAccessMode;
    };

    if (!organizationId || !body.linkId) {
      return NextResponse.json({ error: 'Missing organizationId or linkId' }, { status: 400 });
    }

    const updates: Record<string, unknown> = {};
    if (typeof body.isActive === 'boolean') {
      updates.is_active = body.isActive;
    }
    if (body.accessMode === 'read_only' || body.accessMode === 'view_and_respond') {
      updates.access_mode = body.accessMode;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 });
    }

    const { data: updated, error } = await supabaseAdmin
      .from('organization_portal_links')
      .update(updates)
      .eq('id', body.linkId)
      .eq('organization_id', organizationId)
      .select(
        'id, organization_id, project_id, token_hint, access_mode, is_active, expires_at, last_accessed_at, created_at'
      )
      .maybeSingle();

    if (error) {
      console.error('[portal-link PATCH]', error);
      return NextResponse.json({ error: 'ไม่สามารถอัปเดตลิงก์พอร์ทัลได้' }, { status: 500 });
    }
    if (!updated) {
      return NextResponse.json({ error: 'Portal link not found' }, { status: 404 });
    }

    return NextResponse.json({ link: updated });
  } catch (err: unknown) {
    console.error('[portal-link PATCH]', err);
    return NextResponse.json({ error: 'ไม่สามารถอัปเดตลิงก์พอร์ทัลได้' }, { status: 500 });
  }
}
