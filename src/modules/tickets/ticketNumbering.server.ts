import 'server-only';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  DEFAULT_TICKET_NUMBER_CONFIG,
  computePeriodKey,
  computeScopeKey,
  formatTicketNumber,
  resolveOrganizationToken,
  type TicketDateFormat,
  type TicketNumberConfig,
  type TicketResetPeriod,
  type TicketSeparator,
  type TicketSequenceScope,
} from './ticketNumbering';

function isMissingNumberingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const msg = String(error.message || '');
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    error.code === 'PGRST202' ||
    msg.includes('ticket_number_configs') ||
    msg.includes('ticket_number_sequences') ||
    msg.includes('next_ticket_sequence')
  );
}

function normalizeConfigRow(row: Record<string, unknown> | null | undefined): TicketNumberConfig {
  if (!row) return DEFAULT_TICKET_NUMBER_CONFIG;
  return {
    project_id: typeof row.project_id === 'string' ? row.project_id : null,
    prefix: typeof row.prefix === 'string' ? row.prefix : DEFAULT_TICKET_NUMBER_CONFIG.prefix,
    include_org:
      typeof row.include_org === 'boolean'
        ? row.include_org
        : DEFAULT_TICKET_NUMBER_CONFIG.include_org,
    include_project:
      typeof row.include_project === 'boolean'
        ? row.include_project
        : DEFAULT_TICKET_NUMBER_CONFIG.include_project,
    date_format: (typeof row.date_format === 'string'
      ? row.date_format
      : DEFAULT_TICKET_NUMBER_CONFIG.date_format) as TicketDateFormat,
    separator: (typeof row.separator === 'string'
      ? row.separator
      : DEFAULT_TICKET_NUMBER_CONFIG.separator) as TicketSeparator,
    reset_period: (typeof row.reset_period === 'string'
      ? row.reset_period
      : DEFAULT_TICKET_NUMBER_CONFIG.reset_period) as TicketResetPeriod,
    sequence_scope: (typeof row.sequence_scope === 'string'
      ? row.sequence_scope
      : DEFAULT_TICKET_NUMBER_CONFIG.sequence_scope) as TicketSequenceScope,
    seq_digits:
      typeof row.seq_digits === 'number' && Number.isFinite(row.seq_digits)
        ? Math.max(3, Math.min(6, Math.floor(row.seq_digits)))
        : DEFAULT_TICKET_NUMBER_CONFIG.seq_digits,
  };
}

export async function resolveTicketNumberConfigServer(
  projectId?: string | null
): Promise<{ config: TicketNumberConfig; isProjectOverride: boolean }> {
  try {
    let query = supabaseAdmin
      .from('ticket_number_configs')
      .select(
        'project_id, prefix, include_org, include_project, date_format, separator, reset_period, sequence_scope, seq_digits'
      );

    if (projectId) {
      query = query.or(`project_id.eq.${projectId},project_id.is.null`);
    } else {
      query = query.is('project_id', null);
    }

    const { data, error } = await query;
    if (error) {
      if (!isMissingNumberingTableError(error)) {
        console.warn('[TicketNumbering] Failed to resolve config:', error.message);
      }
      return { config: DEFAULT_TICKET_NUMBER_CONFIG, isProjectOverride: false };
    }

    const rows = (data || []) as Array<Record<string, unknown>>;
    const projectRow = projectId ? rows.find((r) => r.project_id === projectId) : undefined;
    if (projectRow) {
      return { config: normalizeConfigRow(projectRow), isProjectOverride: true };
    }

    const globalRow = rows.find((r) => r.project_id == null);
    if (globalRow) {
      return { config: normalizeConfigRow(globalRow), isProjectOverride: false };
    }

    return { config: DEFAULT_TICKET_NUMBER_CONFIG, isProjectOverride: false };
  } catch (err) {
    console.warn('[TicketNumbering] Config lookup fallback:', err);
    return { config: DEFAULT_TICKET_NUMBER_CONFIG, isProjectOverride: false };
  }
}

export async function generateTicketNumberServer(params: {
  projectId?: string | null;
  organizationId?: string | null;
  orgCodeHint?: string | null;
  projectCodeHint?: string | null;
  nowMs?: number;
}): Promise<string> {
  const nowMs = params.nowMs ?? Date.now();
  const { config } = await resolveTicketNumberConfigServer(params.projectId);

  let orgCode = params.orgCodeHint?.trim() || null;
  if (!orgCode && params.organizationId) {
    try {
      const { data: org } = await supabaseAdmin
        .from('organizations')
        .select('abbreviation, code, ticket_prefix')
        .eq('id', params.organizationId)
        .maybeSingle();
      if (org) {
        orgCode = resolveOrganizationToken(org);
      }
    } catch {
      // Fallback to 'ORG'
    }
  } else if (orgCode) {
    orgCode = resolveOrganizationToken({ abbreviation: orgCode });
  }

  let projectCode = params.projectCodeHint?.trim() || null;
  if (!projectCode && params.projectId) {
    try {
      const { data: project } = await supabaseAdmin
        .from('projects')
        .select('code')
        .eq('id', params.projectId)
        .maybeSingle();
      if (project?.code) {
        projectCode = project.code;
      }
    } catch {
      // Fallback to 'PRJ'
    }
  }

  const scopeKey = computeScopeKey(
    config.sequence_scope,
    params.projectId,
    params.organizationId
  );
  const periodKey = computePeriodKey(config.reset_period, nowMs);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { data: seqData, error: rpcError } = await supabaseAdmin.rpc(
      'next_ticket_sequence',
      {
        p_scope_key: scopeKey,
        p_period_key: periodKey,
      }
    );

    if (rpcError || typeof seqData !== 'number') {
      if (rpcError && !isMissingNumberingTableError(rpcError)) {
        console.warn('[TicketNumbering] RPC next_ticket_sequence error:', rpcError.message);
      }
      const fallbackSeq = Math.floor(1000 + Math.random() * 9000);
      return formatTicketNumber(config, {
        orgCode,
        projectCode,
        seqNumber: fallbackSeq,
        nowMs,
      });
    }

    const candidate = formatTicketNumber(config, {
      orgCode,
      projectCode,
      seqNumber: seqData,
      nowMs,
    });

    const { data: existing } = await supabaseAdmin
      .from('tickets')
      .select('id')
      .eq('ticket_no', candidate)
      .limit(1)
      .maybeSingle();

    if (!existing) {
      return candidate;
    }
  }

  // Emergency fallback if somehow all 5 collided with historical tickets
  const emergencySeq = Math.floor(10000 + Math.random() * 89999);
  return formatTicketNumber(config, {
    orgCode,
    projectCode,
    seqNumber: emergencySeq,
    nowMs,
  });
}
