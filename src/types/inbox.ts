export type InboxViewMode = 'list' | 'chat' | 'details';

export interface InboxCustomer {
  id: string;
  display_name: string | null;
  line_user_id: string | null;
  avatar_url?: string | null;
  organization_id?: string | null;
  department_id?: string | null;
  position_id?: string | null;
  organizations?: { id: string; name: string | null } | null;
  departments?: { id: string; name: string | null } | null;
  positions?: { id: string; name: string | null } | null;
}

export interface InboxConversation {
  id: string;
  status: string | null;
  last_message_at: string | null;
  customer_id: string | null;
  current_ticket_id?: string | null;
  project_id?: string | null;
  projects?: {
    id: string;
    name: string | null;
    code: string | null;
    primary_color?: string | null;
  } | null;
  is_active?: boolean | null;
  customers?: InboxCustomer | null;
  ticket_data?: {
    id: string;
    ticket_no: string | null;
    subject: string | null;
    status?: string | null;
    organizations?: { id?: string; name: string | null } | null;
  } | null;
}

export interface InboxMessage {
  id: string;
  content: string | null;
  sender_type: string | null;
  staff_id: string | null;
  conversation_id: string;
  ticket_id: string | null;
  message_type: string | null;
  media_path?: string | null;
  media_mime_type?: string | null;
  is_internal?: boolean;
  created_at: string;
}

export interface InboxTicket {
  id: string;
  ticket_no: string | null;
  customer_id?: string | null;
  subject: string | null;
  description?: string | null;
  status: string | null;
  updated_at?: string | null;
  resolved_at?: string | null;
  priority?: string | null;
  impact_level?: 'major' | 'minor' | null;
  impact_description?: string | null;
  workgroup_category?: string | null;
  sla_due_at?: string | null;
  created_at?: string | null;
  assigned_agent_id: string | null;
  module?: string | null;
  issue_type?: string | null;
  escalation_token?: string | null;
}

export interface InboxAgent {
  id: string;
  role?: string | null;
  permissions?: Partial<Record<string, string>> | null;
  quick_replies?: string[] | null;
  resolution_templates?: string[] | null;
}

export interface InboxCompanySettings {
  modules?: string[] | null;
  issue_types?: string[] | null;
  resolution_templates?: string[] | null;
}
