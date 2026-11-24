import type {
  TicketImpactLevel,
  TicketWorkgroupCategory,
} from '@/lib/tickets/triage';

export type HospitalPortalStatusFilter = 'open' | 'closed_30d' | 'all';

export interface HospitalPortalReplyItem {
  id: string;
  senderType: 'customer' | 'agent' | 'system';
  content: string;
  createdAt: string;
}

export interface HospitalPortalTicketItem {
  id: string;
  ticketNo: string;
  subject: string;
  description: string;
  status: string;
  statusGroup: 'unassigned' | 'in_progress' | 'closed';
  priority: string;
  impactLevel: TicketImpactLevel;
  impactDescription: string | null;
  workgroupCategory: TicketWorkgroupCategory;
  reporterName: string;
  departmentName: string | null;
  assignedAgentName: string | null;
  resolutionSummary: string | null;
  createdAt: string;
  updatedAt: string | null;
  resolvedAt: string | null;
  ageDays: number;
  attachments: string[];
  recentReplies: HospitalPortalReplyItem[];
}

export interface HospitalPortalKpi {
  majorOpen: number;
  minorOpen: number;
  openTotal: number;
  unassigned: number;
  inProgress: number;
  closed30d: number;
  total: number;
}

export interface HospitalPortalOverviewResponse {
  organization: {
    id: string;
    name: string;
    abbreviation: string | null;
  };
  project: {
    id: string;
    code: string | null;
    name: string;
    primaryColor: string | null;
  } | null;
  accessMode: 'read_only' | 'view_and_respond';
  generatedAt: string;
  kpi: HospitalPortalKpi;
  tickets: HospitalPortalTicketItem[];
}
