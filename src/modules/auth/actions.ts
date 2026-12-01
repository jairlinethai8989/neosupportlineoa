'use server';

import { headers } from 'next/headers';
import { createSupabaseServerClient } from '@/lib/supabase-server';
import { auditService } from '@/lib/services/auditService';

function maskIdentifier(raw: string): string {
  const cleaned = raw.trim().slice(0, 120);
  const atIndex = cleaned.indexOf('@');
  if (atIndex > 1) {
    const local = cleaned.slice(0, atIndex);
    const domain = cleaned.slice(atIndex);
    const visible = local.slice(0, Math.min(2, local.length));
    return `${visible}***${domain}`;
  }
  if (cleaned.length <= 2) return '***';
  return `${cleaned.slice(0, 2)}***`;
}

async function getRequestMeta() {
  try {
    const hdrs = await headers();
    const forwardedFor = hdrs.get('x-forwarded-for');
    const ip = forwardedFor ? forwardedFor.split(',')[0]?.trim() : hdrs.get('x-real-ip') || 'unknown';
    const userAgent = (hdrs.get('user-agent') || 'unknown').slice(0, 200);
    return { ip, userAgent };
  } catch {
    return { ip: 'unknown', userAgent: 'unknown' };
  }
}

/**
 * Record authenticated user login success in system_logs (IP-MS-15 5.2.3).
 */
export async function recordLoginSuccessAction(): Promise<void> {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;

    const meta = await getRequestMeta();
    await auditService.log({
      performer_id: user.id,
      action_type: 'AUTH_LOGIN_SUCCESS',
      entity_type: 'auth',
      entity_id: user.id,
      new_data: {
        ip: meta.ip,
        user_agent: meta.userAgent,
      },
      note: `User signed in successfully (IP: ${meta.ip})`,
    });
  } catch (err) {
    console.error('[recordLoginSuccessAction]', err);
  }
}

/**
 * Record failed login attempt in system_logs without storing passwords or full PII (IP-MS-15 5.2.3).
 */
export async function recordLoginFailureAction(identifier: string): Promise<void> {
  try {
    const meta = await getRequestMeta();
    const masked = maskIdentifier(identifier || 'unknown');
    await auditService.log({
      action_type: 'AUTH_LOGIN_FAILED',
      entity_type: 'auth',
      new_data: {
        identifier_masked: masked,
        ip: meta.ip,
        user_agent: meta.userAgent,
      },
      note: `Failed login attempt for ${masked} (IP: ${meta.ip})`,
    });
  } catch (err) {
    console.error('[recordLoginFailureAction]', err);
  }
}

/**
 * Record user sign-out event in system_logs (IP-MS-15 5.2.3).
 */
export async function recordLogoutAction(): Promise<void> {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;

    const meta = await getRequestMeta();
    await auditService.log({
      performer_id: user.id,
      action_type: 'AUTH_LOGOUT',
      entity_type: 'auth',
      entity_id: user.id,
      new_data: {
        ip: meta.ip,
      },
      note: `User signed out (IP: ${meta.ip})`,
    });
  } catch (err) {
    console.error('[recordLogoutAction]', err);
  }
}
