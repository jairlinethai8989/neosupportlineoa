import 'server-only';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { requireStaffContext, requireStaffUserId } from '@/modules/shared/auth';
import { invalidateProjectCaches } from '@/modules/shared/cache';
import { DomainError, ForbiddenError } from '@/modules/shared/errors';
import { parseInput, uuidSchema } from '@/modules/shared/validation';
import {
  createMasterItemInputSchema,
  listAuditLogsInputSchema,
  masterTableSchema,
  recordAuditLogInputSchema,
  saveBrandingInputSchema,
  saveGoogleSheetsUrlInputSchema,
  saveSlaRulesInputSchema,
  saveTicketNumberConfigInputSchema,
  seedTicketSequenceInputSchema,
  toggleMasterItemInputSchema,
  updateMasterItemInputSchema,
  updateMyProfileInputSchema,
  updateStaffPermissionsInputSchema,
  type CreateMasterItemInput,
  type ListAuditLogsInput,
  type MasterTableName,
  type RecordAuditLogInput,
  type SaveBrandingInput,
  type SaveGoogleSheetsUrlInput,
  type SaveSlaRulesInput,
  type SaveTicketNumberConfigInput,
  type SeedTicketSequenceInput,
  type ToggleMasterItemInput,
  type UpdateMasterItemInput,
  type UpdateMyProfileInput,
  type UpdateStaffPermissionsInput,
} from './schemas';
import {
  computePeriodKey,
  computeScopeKey,
} from '@/modules/tickets/ticketNumbering';
import { resolveTicketNumberConfigServer } from '@/modules/tickets/ticketNumbering.server';

async function assertPermission(
  userId: string,
  scope: { isAdmin: boolean; role: string },
  permissionKey: string,
  requiredLevel: 'view' | 'edit' = 'edit'
): Promise<void> {
  if (scope.isAdmin || scope.role === 'Administrator') return;

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('permissions')
    .eq('id', userId)
    .maybeSingle();

  const permissions = (profile?.permissions || {}) as Record<string, string>;
  const level = permissions[permissionKey];
  if (requiredLevel === 'view' && (level === 'view' || level === 'edit')) return;
  if (requiredLevel === 'edit' && level === 'edit') return;

  throw new ForbiddenError(`Permission "${permissionKey}:${requiredLevel}" required`);
}

async function writeSystemAuditLog(
  performerId: string,
  entry: RecordAuditLogInput
): Promise<void> {
  try {
    await supabaseAdmin.from('system_logs').insert([
      {
        performer_id: performerId,
        action_type: entry.action_type,
        entity_type: entry.entity_type,
        entity_id: entry.entity_id ?? null,
        old_data: entry.old_data ?? null,
        new_data: entry.new_data ?? null,
        note: entry.note ?? null,
      },
    ]);
  } catch (err) {
    console.error('[settings] Failed to write system audit log:', err);
  }
}

export async function recordSystemAuditLogServer(input: RecordAuditLogInput) {
  const parsed = parseInput(recordAuditLogInputSchema, input);
  const userId = await requireStaffUserId();
  await writeSystemAuditLog(userId, parsed);
  return { ok: true };
}

// --- Audit Logs ---
export async function listAuditLogsServer(input: ListAuditLogsInput) {
  const parsed = parseInput(listAuditLogsInputSchema, input);
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_audit', 'view');

  if (parsed.tab === 'ticket') {
    let query = supabaseAdmin
      .from('ticket_logs')
      .select(
        `
          *,
          performer:profiles!performer_id(full_name, avatar_url),
          target_user:profiles!to_user_id(full_name),
          tickets(ticket_no, subject)
        `
      )
      .order('created_at', { ascending: false })
      .limit(parsed.limit);

    if (parsed.agentId && parsed.agentId !== 'all') {
      query = query.eq('performer_id', parsed.agentId);
    }
    if (parsed.actionType && parsed.actionType !== 'all') {
      query = query.eq('action_type', parsed.actionType);
    }

    const { data, error } = await query;
    if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
    return data || [];
  }

  let query = supabaseAdmin
    .from('system_logs')
    .select(
      `
        *,
        performer:profiles!performer_id(full_name, avatar_url, role)
      `
    )
    .order('created_at', { ascending: false })
    .limit(parsed.limit);

  if (parsed.agentId && parsed.agentId !== 'all') {
    query = query.eq('performer_id', parsed.agentId);
  }
  if (parsed.actionType && parsed.actionType !== 'all') {
    query = query.eq('action_type', parsed.actionType);
  }

  const { data, error } = await query;
  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
  return data || [];
}

export async function listAuditAgentsServer() {
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_audit', 'view');

  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('id, full_name')
    .order('full_name', { ascending: true });

  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
  return data || [];
}

// --- Branding ---
export async function getBrandingSettingsServer() {
  await requireStaffContext();
  const { data, error } = await supabaseAdmin
    .from('company_settings')
    .select('id, company_name, logo_url')
    .limit(1)
    .maybeSingle();

  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
  return data;
}

export async function saveBrandingSettingsServer(input: SaveBrandingInput) {
  const parsed = parseInput(saveBrandingInputSchema, input);
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_branding', 'edit');

  if (parsed.id) {
    const { error } = await supabaseAdmin
      .from('company_settings')
      .update({
        company_name: parsed.company_name ?? null,
        logo_url: parsed.logo_url ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', parsed.id);
    if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
  } else {
    const { error } = await supabaseAdmin.from('company_settings').insert([
      {
        company_name: parsed.company_name ?? null,
        logo_url: parsed.logo_url ?? null,
      },
    ]);
    if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
  }

  await writeSystemAuditLog(userId, {
    action_type: 'BRANDING_UPDATE',
    entity_type: 'COMPANY',
    entity_id: parsed.id || undefined,
    new_data: {
      company_name: parsed.company_name,
      logo_url: parsed.logo_url,
      active_threshold_minutes: parsed.active_threshold_minutes || 15,
    },
    note: 'Updated corporate branding and active threshold settings',
  });

  invalidateProjectCaches({ includeMasterData: true });
  return { ok: true };
}

// --- SLA Rules ---
export async function listSlaRulesServer() {
  await requireStaffContext();
  const { data, error } = await supabaseAdmin
    .from('sla_rules')
    .select('*')
    .order('priority', { ascending: true });

  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
  return data || [];
}

export async function deleteSlaRuleServer(rawRuleId: string) {
  const ruleId = parseInput(uuidSchema, rawRuleId);
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_sla', 'edit');

  const { error } = await supabaseAdmin.from('sla_rules').delete().eq('id', ruleId);
  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
  invalidateProjectCaches({ includeMasterData: true });
  return { ok: true };
}

export async function saveSlaRulesServer(input: SaveSlaRulesInput) {
  const parsed = parseInput(saveSlaRulesInputSchema, input);
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_sla', 'edit');

  for (const rule of parsed.rules) {
    if (rule.id) {
      const { error } = await supabaseAdmin
        .from('sla_rules')
        .update({
          priority: rule.priority,
          response_time_minutes: rule.response_time_minutes,
          resolution_time_minutes: rule.resolution_time_minutes,
        })
        .eq('id', rule.id);
      if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
    } else {
      const { error } = await supabaseAdmin.from('sla_rules').insert([
        {
          priority: rule.priority,
          response_time_minutes: rule.response_time_minutes,
          resolution_time_minutes: rule.resolution_time_minutes,
        },
      ]);
      if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
    }
  }

  await writeSystemAuditLog(userId, {
    action_type: 'SLA_UPDATE',
    entity_type: 'SLA',
    new_data: { rules: parsed.rules },
    note: `Updated system SLA priority matrix (${parsed.rules.length} rules)`,
  });

  invalidateProjectCaches({ includeMasterData: true });
  return { ok: true };
}

// --- Master Data ---
export async function listMasterItemsServer(rawTable: MasterTableName) {
  const table = parseInput(masterTableSchema, rawTable);
  await requireStaffContext();

  const { data, error } = await supabaseAdmin
    .from(table)
    .select('*')
    .order('name', { ascending: true });

  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
  return data || [];
}

export async function createMasterItemServer(input: CreateMasterItemInput) {
  const parsed = parseInput(createMasterItemInputSchema, input);
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_master', 'edit');

  const { error } = await supabaseAdmin.from(parsed.table).insert([parsed.payload]);
  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);

  await writeSystemAuditLog(userId, {
    action_type: 'MASTER_CREATE',
    entity_type: parsed.table.toUpperCase(),
    new_data: parsed.payload,
    note: `Created new ${parsed.table}: ${String(parsed.payload.name || '')} (${parsed.activeTab})`,
  });

  invalidateProjectCaches({ includeMasterData: true });
  return { ok: true };
}

export async function updateMasterItemServer(input: UpdateMasterItemInput) {
  const parsed = parseInput(updateMasterItemInputSchema, input);
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_master', 'edit');

  const { error } = await supabaseAdmin
    .from(parsed.table)
    .update(parsed.updateData)
    .eq('id', parsed.id);
  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);

  await writeSystemAuditLog(userId, {
    action_type: 'MASTER_UPDATE',
    entity_type: parsed.table.toUpperCase(),
    entity_id: parsed.id,
    new_data: parsed.updateData,
    note: `Updated ${parsed.table} to: ${String(parsed.updateData.name || '')}`,
  });

  invalidateProjectCaches({ includeMasterData: true });
  return { ok: true };
}

export async function toggleMasterItemStatusServer(input: ToggleMasterItemInput) {
  const parsed = parseInput(toggleMasterItemInputSchema, input);
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_master', 'edit');

  const { error } = await supabaseAdmin
    .from(parsed.table)
    .update({ is_active: parsed.nextActive })
    .eq('id', parsed.id);
  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);

  await writeSystemAuditLog(userId, {
    action_type: 'MASTER_TOGGLE',
    entity_type: parsed.table.toUpperCase(),
    entity_id: parsed.id,
    new_data: { is_active: parsed.nextActive },
    note: `Toggled ${parsed.table} status to: ${parsed.nextActive ? 'Active' : 'Inactive'}`,
  });

  invalidateProjectCaches({ includeMasterData: true });
  return { ok: true };
}

export async function saveGoogleSheetsUrlServer(input: SaveGoogleSheetsUrlInput) {
  const parsed = parseInput(saveGoogleSheetsUrlInputSchema, input);
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_master', 'edit');

  const { error } = await supabaseAdmin
    .from('company_settings')
    .update({ google_sheets_url: parsed.googleSheetsUrl })
    .eq('id', parsed.settingsId);

  if (error) {
    return { ok: false, errorCode: error.code || null, errorMessage: error.message };
  }

  invalidateProjectCaches({ includeMasterData: true });
  return { ok: true, errorCode: null, errorMessage: null };
}

// --- Personal Profile Settings ---
export async function getMyProfileSettingsBundleServer() {
  const userId = await requireStaffUserId();

  const [profileRes, deptsRes] = await Promise.all([
    supabaseAdmin.from('profiles').select('*').eq('id', userId).maybeSingle(),
    supabaseAdmin
      .from('departments')
      .select('name')
      .eq('is_active', true)
      .eq('dept_type', 'organization')
      .order('name', { ascending: true }),
  ]);

  if (profileRes.error) throw new DomainError('INTERNAL_ERROR', profileRes.error.message, 500);
  return {
    profile: profileRes.data,
    companyDepts: (deptsRes.data || []).map((d) => d.name),
  };
}

export async function updateMyProfileSignatureServer(signatureUrl: string) {
  const userId = await requireStaffUserId();
  const { error } = await supabaseAdmin
    .from('profiles')
    .update({
      signature_url: signatureUrl,
      updated_at: new Date().toISOString(),
    })
    .eq('id', userId);

  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
  return { ok: true };
}

export async function updateMyProfileSettingsServer(input: UpdateMyProfileInput) {
  const parsed = parseInput(updateMyProfileInputSchema, input);
  const userId = await requireStaffUserId();

  const updatePayload = {
    ...parsed,
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabaseAdmin
    .from('profiles')
    .update(updatePayload)
    .eq('id', userId);

  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);

  await writeSystemAuditLog(userId, {
    action_type: 'PROFILE_UPDATE',
    entity_type: 'PROFILE',
    entity_id: userId,
    new_data: parsed,
    note: 'Updated own profile information',
  });

  return { ok: true };
}

export async function updateMyProfileTemplatesServer(params: {
  type: 'quick' | 'res';
  items: string[];
  action: 'add' | 'remove';
  detail?: unknown;
}) {
  const userId = await requireStaffUserId();
  const column = params.type === 'quick' ? 'quick_replies' : 'resolution_templates';

  const { error } = await supabaseAdmin
    .from('profiles')
    .update({
      [column]: params.items.slice(0, 100),
      updated_at: new Date().toISOString(),
    })
    .eq('id', userId);

  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);

  await writeSystemAuditLog(userId, {
    action_type: params.action === 'add' ? 'TEMPLATE_ADD' : 'TEMPLATE_DELETE',
    entity_type: 'PROFILE_TEMPLATE',
    new_data: params.detail ?? { type: params.type },
    note: `${params.action === 'add' ? 'Added new' : 'Removed'} ${
      params.type === 'quick' ? 'Quick Reply' : 'Resolution Template'
    }`,
  });

  return { ok: true };
}

// --- Staff Management ---
export async function listStaffManagementBundleServer() {
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_staff', 'view');

  const [staffRes, memberRes, deptsRes] = await Promise.all([
    supabaseAdmin.from('profiles').select('*').order('full_name', { ascending: true }),
    supabaseAdmin.from('project_members').select('profile_id, project_id'),
    supabaseAdmin
      .from('departments')
      .select('name')
      .eq('is_active', true)
      .eq('dept_type', 'organization')
      .order('name', { ascending: true }),
  ]);

  if (staffRes.error) throw new DomainError('INTERNAL_ERROR', staffRes.error.message, 500);

  const staffProjectsMap: Record<string, string[]> = {};
  for (const row of memberRes.data || []) {
    if (!staffProjectsMap[row.profile_id]) staffProjectsMap[row.profile_id] = [];
    staffProjectsMap[row.profile_id].push(row.project_id);
  }

  return {
    staff: staffRes.data || [],
    staffProjectsMap,
    departments: (deptsRes.data || []).map((d) => d.name),
  };
}

export async function deleteStaffProfileServer(rawStaffId: string, staffName: string) {
  const staffId = parseInput(uuidSchema, rawStaffId);
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_staff', 'edit');

  const { error } = await supabaseAdmin.from('profiles').delete().eq('id', staffId);
  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);

  await writeSystemAuditLog(userId, {
    action_type: 'STAFF_DELETE',
    entity_type: 'PROFILE',
    entity_id: staffId,
    note: `Deleted staff member: ${staffName}`,
  });

  return { ok: true };
}

export async function updateStaffPermissionsServer(input: UpdateStaffPermissionsInput) {
  const parsed = parseInput(updateStaffPermissionsInputSchema, input);
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_staff', 'edit');

  const { error } = await supabaseAdmin
    .from('profiles')
    .update({ permissions: parsed.permissions })
    .eq('id', parsed.staffId);
  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);

  await writeSystemAuditLog(userId, {
    action_type: 'STAFF_PERMISSION_UPDATE',
    entity_type: 'PROFILE',
    entity_id: parsed.staffId,
    new_data: { permissions: parsed.permissions },
    note: `Updated permissions for ${parsed.staffName || parsed.staffId}`,
  });

  return { ok: true };
}

// --- Ticket Numbering Settings ---
export async function getTicketNumberSettingsBundleServer(projectId?: string | null) {
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_master', 'view');

  const safeProjectId = projectId ? parseInput(uuidSchema, projectId) : null;
  const { config, isProjectOverride } = await resolveTicketNumberConfigServer(safeProjectId);
  const periodKey = computePeriodKey(config.reset_period);

  let sequences: Array<{ scope_key: string; period_key: string; last_number: number; updated_at: string }> = [];
  let migrationRequired = false;

  try {
    const { data, error } = await supabaseAdmin
      .from('ticket_number_sequences')
      .select('scope_key, period_key, last_number, updated_at')
      .eq('period_key', periodKey)
      .order('updated_at', { ascending: false })
      .limit(100);

    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') {
        migrationRequired = true;
      } else {
        throw new DomainError('INTERNAL_ERROR', error.message, 500);
      }
    } else {
      sequences = (data || []) as Array<{
        scope_key: string;
        period_key: string;
        last_number: number;
        updated_at: string;
      }>;
    }
  } catch (err) {
    if (err instanceof DomainError) throw err;
    migrationRequired = true;
  }

  return {
    config,
    isProjectOverride,
    periodKey,
    sequences,
    migrationRequired,
  };
}

export async function saveTicketNumberConfigServer(input: SaveTicketNumberConfigInput) {
  const parsed = parseInput(saveTicketNumberConfigInputSchema, input);
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_master', 'edit');

  const targetProjectId = parsed.project_id || null;
  const cleanPrefix = parsed.prefix.toUpperCase();

  let existingQuery = supabaseAdmin
    .from('ticket_number_configs')
    .select('id')
    .limit(1);

  if (targetProjectId) {
    existingQuery = existingQuery.eq('project_id', targetProjectId);
  } else {
    existingQuery = existingQuery.is('project_id', null);
  }

  const { data: existing, error: fetchError } = await existingQuery.maybeSingle();
  if (fetchError) {
    throw new DomainError('INTERNAL_ERROR', fetchError.message, 500);
  }

  const payload = {
    project_id: targetProjectId,
    prefix: cleanPrefix,
    include_org: parsed.include_org,
    include_project: parsed.include_project,
    date_format: parsed.date_format,
    separator: parsed.separator,
    reset_period: parsed.reset_period,
    sequence_scope: parsed.sequence_scope,
    seq_digits: parsed.seq_digits,
    updated_by: userId,
    updated_at: new Date().toISOString(),
  };

  if (existing?.id) {
    const { error } = await supabaseAdmin
      .from('ticket_number_configs')
      .update(payload)
      .eq('id', existing.id);
    if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
  } else {
    const { error } = await supabaseAdmin.from('ticket_number_configs').insert([payload]);
    if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);
  }

  await writeSystemAuditLog(userId, {
    action_type: 'TICKET_NUMBER_CONFIG_UPDATE',
    entity_type: 'TICKET_NUMBER_CONFIG',
    entity_id: targetProjectId || 'global',
    new_data: payload,
    note: `Updated ticket numbering format (${cleanPrefix}, ${parsed.date_format}, ${parsed.reset_period}) for ${targetProjectId ? `project ${targetProjectId}` : 'global default'}`,
  });

  invalidateProjectCaches({ projectId: targetProjectId, includeMasterData: true });
  return { ok: true };
}

export async function seedTicketSequenceServer(input: SeedTicketSequenceInput) {
  const parsed = parseInput(seedTicketSequenceInputSchema, input);
  const { userId, scope } = await requireStaffContext();
  await assertPermission(userId, scope, 'settings_master', 'edit');

  const scopeKey = computeScopeKey(
    parsed.sequence_scope,
    parsed.project_id || null,
    parsed.organization_id || null
  );
  const periodKey = computePeriodKey(parsed.reset_period);

  const { error } = await supabaseAdmin
    .from('ticket_number_sequences')
    .upsert(
      [
        {
          scope_key: scopeKey,
          period_key: periodKey,
          last_number: parsed.last_number,
          updated_at: new Date().toISOString(),
        },
      ],
      { onConflict: 'scope_key,period_key' }
    );

  if (error) throw new DomainError('INTERNAL_ERROR', error.message, 500);

  await writeSystemAuditLog(userId, {
    action_type: 'TICKET_SEQUENCE_SEED',
    entity_type: 'TICKET_NUMBER_SEQUENCE',
    entity_id: `${scopeKey}@${periodKey}`,
    new_data: { scopeKey, periodKey, lastNumber: parsed.last_number },
    note: `Set ticket sequence counter ${scopeKey} (${periodKey}) to ${parsed.last_number}`,
  });

  return { ok: true, scopeKey, periodKey, lastNumber: parsed.last_number };
}
