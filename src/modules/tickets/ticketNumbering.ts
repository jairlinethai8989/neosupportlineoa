export type TicketDateFormat =
  | 'TH_YY'
  | 'YY'
  | 'TH_YYMM'
  | 'YYMM'
  | 'YYYYMM'
  | 'YYMMDD'
  | 'NONE';

export type TicketSeparator = '_' | '-' | '/' | '';

export type TicketResetPeriod = 'yearly' | 'monthly' | 'never';

export type TicketSequenceScope =
  | 'per_org_project'
  | 'per_organization'
  | 'per_project';

export interface TicketNumberConfig {
  project_id?: string | null;
  prefix: string;
  include_org: boolean;
  include_project: boolean;
  date_format: TicketDateFormat;
  separator: TicketSeparator;
  reset_period: TicketResetPeriod;
  sequence_scope: TicketSequenceScope;
  seq_digits: number;
}

export const DEFAULT_TICKET_NUMBER_CONFIG: TicketNumberConfig = {
  project_id: null,
  prefix: 'SRS',
  include_org: true,
  include_project: true,
  date_format: 'TH_YY',
  separator: '_',
  reset_period: 'yearly',
  sequence_scope: 'per_org_project',
  seq_digits: 4,
};

export function sanitizeCodeToken(
  raw: string | null | undefined,
  fallback: string
): string {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 20);
  return cleaned || fallback;
}

/**
 * Normalizes legacy `ticket_prefix` values like `SRS_NANGRONG_` or `NANGRONG`
 * while preferring clean `abbreviation` / `code` first.
 */
export function resolveOrganizationToken(
  org: {
    abbreviation?: string | null;
    code?: string | null;
    ticket_prefix?: string | null;
  } | null | undefined,
  fallback = 'ORG'
): string {
  if (!org) return fallback;
  const abbr = sanitizeCodeToken(org.abbreviation, '');
  if (abbr) return abbr;
  const code = sanitizeCodeToken(org.code, '');
  if (code) return code;
  const rawPrefix = String(org.ticket_prefix || '')
    .trim()
    .replace(/^SRS[_-]?/i, '')
    .replace(/[_-]+$/g, '');
  return sanitizeCodeToken(rawPrefix, fallback);
}

export function computeBangkokDateParts(nowMs = Date.now()): {
  yearAD: number;
  yearBE: number;
  month: string;
  day: string;
} {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(new Date(nowMs));
  const yearStr = parts.find((p) => p.type === 'year')?.value || '2026';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  const yearAD = Number(yearStr);
  return {
    yearAD,
    yearBE: yearAD + 543,
    month,
    day,
  };
}

export function formatDateToken(
  dateFormat: TicketDateFormat,
  nowMs = Date.now()
): string {
  if (dateFormat === 'NONE') return '';
  const { yearAD, yearBE, month, day } = computeBangkokDateParts(nowMs);
  const yyAD = String(yearAD).slice(-2);
  const yyBE = String(yearBE).slice(-2);

  switch (dateFormat) {
    case 'TH_YY':
      return yyBE;
    case 'YY':
      return yyAD;
    case 'TH_YYMM':
      return `${yyBE}${month}`;
    case 'YYMM':
      return `${yyAD}${month}`;
    case 'YYYYMM':
      return `${yearAD}${month}`;
    case 'YYMMDD':
      return `${yyAD}${month}${day}`;
    default:
      return yyBE;
  }
}

export function computePeriodKey(
  resetPeriod: TicketResetPeriod,
  nowMs = Date.now()
): string {
  if (resetPeriod === 'never') return 'ALL';
  const { yearAD, month } = computeBangkokDateParts(nowMs);
  if (resetPeriod === 'monthly') {
    return `M${yearAD}${month}`;
  }
  return `Y${yearAD}`;
}

export function computeScopeKey(
  scope: TicketSequenceScope,
  projectId: string | null | undefined,
  organizationId: string | null | undefined
): string {
  const orgPart = organizationId?.trim() || 'none';
  const projPart = projectId?.trim() || 'default';

  switch (scope) {
    case 'per_organization':
      return `org:${orgPart}`;
    case 'per_project':
      return `proj:${projPart}`;
    case 'per_org_project':
    default:
      return `org:${orgPart}:proj:${projPart}`;
  }
}

export function formatTicketNumber(
  config: TicketNumberConfig,
  params: {
    orgCode?: string | null;
    projectCode?: string | null;
    seqNumber: number;
    nowMs?: number;
  }
): string {
  const segments: string[] = [];

  const cleanPrefix = String(config.prefix || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 16);
  if (cleanPrefix) {
    segments.push(cleanPrefix);
  }

  if (config.include_org) {
    segments.push(sanitizeCodeToken(params.orgCode, 'ORG'));
  }

  if (config.include_project) {
    segments.push(sanitizeCodeToken(params.projectCode, 'PRJ'));
  }

  const dateToken = formatDateToken(config.date_format, params.nowMs);
  if (dateToken) {
    segments.push(dateToken);
  }

  const digits = Math.max(3, Math.min(6, Math.floor(config.seq_digits || 4)));
  const seqNum = Math.max(1, Math.floor(params.seqNumber));
  segments.push(String(seqNum).padStart(digits, '0'));

  return segments.join(config.separator ?? '_');
}

export function hasResetCollisionRisk(
  config: Pick<TicketNumberConfig, 'reset_period' | 'date_format'>
): boolean {
  if (config.reset_period === 'yearly' && config.date_format === 'NONE') {
    return true;
  }
  if (
    config.reset_period === 'monthly' &&
    (config.date_format === 'NONE' ||
      config.date_format === 'YY' ||
      config.date_format === 'TH_YY')
  ) {
    return true;
  }
  return false;
}
