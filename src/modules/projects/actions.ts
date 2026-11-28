'use server';

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireStaffContext, requireStaffUserId } from '@/modules/shared/auth';

export async function getMyLandingPageAction(): Promise<{
  role: string | null;
  landing_page: string | null;
}> {
  const userId = await requireStaffUserId();
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('role, landing_page')
    .eq('id', userId)
    .maybeSingle();

  return {
    role: data?.role ?? null,
    landing_page: data?.landing_page ?? null,
  };
}

export async function getMyProfileAction() {
  const userId = await requireStaffUserId();
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data;
}

export async function getCompanySettingsFallbackAction() {
  await requireStaffContext();

  const [settingsRes, modulesRes, issuesRes, subjectsRes] = await Promise.all([
    supabaseAdmin.from('company_settings').select('*').limit(1).maybeSingle(),
    supabaseAdmin.from('ticket_modules').select('name').eq('is_active', true),
    supabaseAdmin.from('ticket_issue_types').select('name').eq('is_active', true),
    supabaseAdmin.from('ticket_subject_types').select('name').eq('is_active', true),
  ]);

  if (settingsRes.error) throw new Error(settingsRes.error.message);

  const raw = (settingsRes.data || {}) as Record<string, unknown>;
  const { gemini_api_key: _geminiApiKey, ...safeData } = raw;
  void _geminiApiKey;

  safeData.modules = (modulesRes.data || []).map((d) => d.name);
  safeData.issue_types = (issuesRes.data || []).map((d) => d.name);
  safeData.subject_types = (subjectsRes.data || []).map((d) => d.name);
  return safeData;
}

export async function listOrganizationsAction() {
  await requireStaffContext();
  const { data, error } = await supabaseAdmin
    .from('organizations')
    .select('*')
    .order('name', { ascending: true });

  if (error) throw new Error(error.message);
  return data || [];
}

export async function listDepartmentsAction() {
  await requireStaffContext();
  const { data, error } = await supabaseAdmin
    .from('departments')
    .select('*')
    .order('name', { ascending: true });

  if (error) throw new Error(error.message);
  return data || [];
}

export async function updateMyPresenceStatusAction(status: 'Active' | 'Busy' | 'Offline') {
  const userId = await requireStaffUserId();
  const payload: Record<string, unknown> = { status };
  if (status !== 'Offline') {
    payload.last_seen = new Date().toISOString();
  }
  const { error } = await supabaseAdmin
    .from('profiles')
    .update(payload)
    .eq('id', userId);

  if (error) throw new Error(error.message);
  return { ok: true };
}

export async function sendMyPresenceHeartbeatAction() {
  const userId = await requireStaffUserId();
  const { error } = await supabaseAdmin
    .from('profiles')
    .update({ last_seen: new Date().toISOString() })
    .eq('id', userId);

  if (error) throw new Error(error.message);
  return { ok: true };
}
