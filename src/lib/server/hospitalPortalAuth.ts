import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

export type HospitalPortalAccessMode = 'read_only' | 'view_and_respond';

export interface HospitalPortalLinkRecord {
  id: string;
  organization_id: string;
  project_id: string | null;
  token_hint: string | null;
  access_mode: HospitalPortalAccessMode;
  is_active: boolean;
  expires_at: string | null;
  last_accessed_at: string | null;
  created_at: string;
}

export interface ResolvedHospitalPortalContext {
  link: HospitalPortalLinkRecord;
  organization: {
    id: string;
    name: string;
    abbreviation: string | null;
    project_id: string | null;
  };
  project: {
    id: string;
    code: string | null;
    name: string;
    primary_color: string | null;
  } | null;
}

export function generatePortalToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function hashPortalToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
}

export function getPortalTokenHint(rawToken: string): string {
  const trimmed = rawToken.trim();
  if (trimmed.length <= 4) return trimmed;
  return trimmed.slice(-4);
}

export function isMissingPortalLinksTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; message?: string; details?: string };
  const text = `${err.code || ''} ${err.message || ''} ${err.details || ''}`.toLowerCase();
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    text.includes('organization_portal_links') &&
      (text.includes('does not exist') ||
        text.includes('could not find') ||
        text.includes('schema cache'))
  );
}

export function extractPortalTokenFromRequest(
  req: Request,
  bodyToken?: unknown
): string {
  const headerToken = req.headers.get('x-hospital-portal-token')?.trim() || '';
  if (headerToken) return headerToken;
  if (typeof bodyToken === 'string' && bodyToken.trim()) {
    return bodyToken.trim();
  }
  return '';
}

export async function resolveHospitalPortalToken(rawToken: string): Promise<{
  context?: ResolvedHospitalPortalContext;
  error?: string;
  status?: number;
  migrationRequired?: boolean;
}> {
  const token = rawToken.trim();
  if (!token || token.length < 12) {
    return {
      error: 'ลิงก์ไม่ถูกต้องหรือไม่มีรหัสเข้าถึง (Token)',
      status: 401,
    };
  }

  const tokenHash = hashPortalToken(token);
  const { data: linkRow, error: linkErr } = await supabaseAdmin
    .from('organization_portal_links')
    .select(
      'id, organization_id, project_id, token_hint, access_mode, is_active, expires_at, last_accessed_at, created_at'
    )
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (linkErr) {
    if (isMissingPortalLinksTableError(linkErr)) {
      return {
        error:
          'ระบบยังไม่ได้ติดตั้งตาราง Hospital Portal (กรุณารัน supabase/hospital_portal_phase1_v2.2.sql)',
        status: 503,
        migrationRequired: true,
      };
    }
    return { error: linkErr.message || 'ไม่สามารถตรวจสอบสิทธิ์เข้าถึงได้', status: 500 };
  }

  if (!linkRow) {
    return {
      error: 'ไม่พบลิงก์ติดตามงานนี้ หรือลิงก์อาจถูกออกใหม่แล้ว',
      status: 401,
    };
  }

  if (!linkRow.is_active) {
    return {
      error: 'ลิงก์ติดตามงานนี้ถูกปิดการใช้งานชั่วคราว กรุณาติดต่อทีมงาน Neo Support',
      status: 403,
    };
  }

  if (linkRow.expires_at && new Date(linkRow.expires_at).getTime() < Date.now()) {
    return {
      error: 'ลิงก์ติดตามงานนี้หมดอายุแล้ว กรุณาขอลิงก์ใหม่จากทีมงาน Neo Support',
      status: 403,
    };
  }

  const { data: orgRow, error: orgErr } = await supabaseAdmin
    .from('organizations')
    .select('id, name, abbreviation, project_id')
    .eq('id', linkRow.organization_id)
    .maybeSingle();

  if (orgErr || !orgRow) {
    return {
      error: 'ไม่พบข้อมูลหน่วยงานของลิงก์นี้',
      status: 404,
    };
  }

  const resolvedProjectId = linkRow.project_id || orgRow.project_id || null;
  let projectRow: {
    id: string;
    code: string | null;
    name: string;
    primary_color: string | null;
  } | null = null;

  if (resolvedProjectId) {
    const { data: pData } = await supabaseAdmin
      .from('projects')
      .select('id, code, name, primary_color')
      .eq('id', resolvedProjectId)
      .maybeSingle();
    if (pData) {
      projectRow = {
        id: String(pData.id),
        code: pData.code ? String(pData.code) : null,
        name: String(pData.name || ''),
        primary_color: pData.primary_color ? String(pData.primary_color) : null,
      };
    }
  }

  // Update last_accessed_at without blocking response
  void supabaseAdmin
    .from('organization_portal_links')
    .update({ last_accessed_at: new Date().toISOString() })
    .eq('id', linkRow.id)
    .then(() => undefined, () => undefined);

  const accessMode: HospitalPortalAccessMode =
    linkRow.access_mode === 'read_only' ? 'read_only' : 'view_and_respond';

  return {
    context: {
      link: {
        id: String(linkRow.id),
        organization_id: String(linkRow.organization_id),
        project_id: resolvedProjectId ? String(resolvedProjectId) : null,
        token_hint: linkRow.token_hint ? String(linkRow.token_hint) : null,
        access_mode: accessMode,
        is_active: Boolean(linkRow.is_active),
        expires_at: linkRow.expires_at ? String(linkRow.expires_at) : null,
        last_accessed_at: linkRow.last_accessed_at ? String(linkRow.last_accessed_at) : null,
        created_at: String(linkRow.created_at),
      },
      organization: {
        id: String(orgRow.id),
        name: String(orgRow.name || ''),
        abbreviation: orgRow.abbreviation ? String(orgRow.abbreviation) : null,
        project_id: orgRow.project_id ? String(orgRow.project_id) : null,
      },
      project: projectRow,
    },
  };
}
