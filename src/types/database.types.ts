/**
 * NEO Support v3.0 — Strict Supabase Database Type Definitions
 *
 * Covers all 27 public tables and 8 PostgreSQL RPC functions defined across
 * `supabase/migrations/20260501000001_...` through `20261128000012_...`.
 *
 * To regenerate directly from a linked live Supabase project:
 *   npm run db:types         (via Supabase CLI)
 *   npm run db:types:live    (via PostgREST OpenAPI using .env.local)
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

type TableDef<Row, Insert = Partial<Row>, Update = Partial<Row>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: Array<{
    foreignKeyName: string;
    columns: string[];
    isOneToOne?: boolean;
    referencedRelation: string;
    referencedColumns: string[];
  }>;
};

export interface Database {
  public: {
    Tables: {
      company_settings: TableDef<{
        id: string;
        company_name: string | null;
        logo_url: string | null;
        active_threshold_minutes: number | null;
        google_sheets_url: string | null;
        gemini_api_key: string | null;
        resolution_templates: Json | null;
        report_broadcast_settings: Json | null;
        created_at: string | null;
        updated_at: string | null;
      }>;
      conversations: TableDef<{
        id: string;
        customer_id: string | null;
        current_ticket_id: string | null;
        project_id: string | null;
        status: string;
        is_active: boolean | null;
        last_message_at: string | null;
        created_at: string;
        updated_at: string | null;
      }>;
      csat_surveys: TableDef<{
        id: string;
        ticket_id: string;
        customer_id: string | null;
        score: number | null;
        comment: string | null;
        created_at: string;
      }>;
      customers: TableDef<{
        id: string;
        project_id: string | null;
        organization_id: string | null;
        department_id: string | null;
        position_id: string | null;
        line_user_id: string | null;
        line_username: string | null;
        display_name: string | null;
        full_name: string | null;
        avatar_url: string | null;
        phone: string | null;
        email: string | null;
        status: string | null;
        metadata: Json | null;
        created_at: string;
        updated_at: string | null;
      }>;
      departments: TableDef<{
        id: string;
        name: string;
        dept_type: string | null;
        is_active: boolean | null;
        created_at: string | null;
      }>;
      line_groups: TableDef<{
        id: string;
        name: string;
        group_id: string;
        is_active: boolean | null;
        created_at: string | null;
      }>;
      messages: TableDef<{
        id: string;
        conversation_id: string | null;
        ticket_id: string | null;
        sender_type: string;
        staff_id: string | null;
        customer_id: string | null;
        content: string | null;
        message_type: string | null;
        media_path: string | null;
        media_mime_type: string | null;
        is_internal: boolean | null;
        metadata: Json | null;
        created_at: string;
      }>;
      notifications: TableDef<{
        id: string;
        user_id: string | null;
        ticket_id: string | null;
        type: string | null;
        title: string | null;
        body: string | null;
        is_read: boolean | null;
        created_at: string;
      }>;
      organization_portal_links: TableDef<{
        id: string;
        organization_id: string;
        project_id: string | null;
        token_hash: string;
        access_mode: string;
        is_active: boolean;
        created_by: string | null;
        last_accessed_at: string | null;
        revoked_at: string | null;
        created_at: string;
      }>;
      organizations: TableDef<{
        id: string;
        project_id: string | null;
        name: string;
        code: string | null;
        abbreviation: string | null;
        ticket_prefix: string | null;
        is_active: boolean | null;
        created_at: string | null;
      }>;
      outbox_events: TableDef<{
        id: string;
        event_type: string;
        dedupe_key: string | null;
        project_id: string | null;
        ticket_id: string | null;
        payload: Json;
        status: 'pending' | 'processing' | 'sent' | 'dead';
        attempts: number;
        max_attempts: number;
        next_retry_at: string;
        locked_at: string | null;
        processed_at: string | null;
        last_error: string | null;
        created_at: string;
      }>;
      positions: TableDef<{
        id: string;
        name: string;
        is_active: boolean | null;
        created_at: string | null;
      }>;
      profiles: TableDef<{
        id: string;
        full_name: string | null;
        email: string | null;
        role: string;
        department: string | null;
        avatar_url: string | null;
        signature_url: string | null;
        theme_color: string | null;
        landing_page: string | null;
        status: string | null;
        last_seen: string | null;
        permissions: Json | null;
        quick_replies: Json | null;
        resolution_templates: Json | null;
        auto_logout_minutes: number | null;
        notif_sound_enabled: boolean | null;
        notif_sound_mode: string | null;
        notif_sound_voice: string | null;
        notif_event_new_ticket: boolean | null;
        notif_event_new_message: boolean | null;
        notif_event_transfer: boolean | null;
        notif_event_sla_warning: boolean | null;
        created_at: string | null;
        updated_at: string | null;
      }>;
      project_members: TableDef<{
        id: string;
        project_id: string;
        profile_id: string;
        project_role: 'lead' | 'agent' | 'viewer' | string;
        created_at: string | null;
      }>;
      projects: TableDef<{
        id: string;
        slug: string;
        name: string;
        code: string | null;
        organization_label: string | null;
        logo_url: string | null;
        primary_color: string | null;
        line_liff_id: string | null;
        line_bot_id: string | null;
        line_channel_access_token: string | null;
        line_channel_secret: string | null;
        line_staff_group_id: string | null;
        notify_on_customer_message: boolean | null;
        is_default: boolean;
        is_active: boolean;
        created_at: string;
        updated_at: string | null;
      }>;
      sla_rules: TableDef<{
        id: string;
        priority: string;
        response_time_minutes: number;
        resolution_time_minutes: number;
        created_at: string | null;
      }>;
      staff_evaluations: TableDef<{
        id: string;
        agent_id: string;
        start_date: string;
        end_date: string;
        evaluation_data: Json;
        created_at: string;
        updated_at: string | null;
      }>;
      staff_evaluations_360: TableDef<{
        id: string;
        agent_id: string;
        evaluation_period: string;
        evaluator_role: 'lead' | 'peer' | 'user' | 'self' | string;
        system_data_expertise: number | null;
        troubleshooting_sla: number | null;
        shift_availability: number | null;
        handover_quality: number | null;
        knowledge_sharing: number | null;
        crisis_communication: number | null;
        emotional_regulation: number | null;
        learning_agility: number | null;
        comments: string | null;
        is_ai_generated: boolean | null;
        created_at: string;
        updated_at: string | null;
      }>;
      system_logs: TableDef<{
        id: string;
        performer_id: string | null;
        action_type: string;
        entity_type: string | null;
        entity_id: string | null;
        old_data: Json | null;
        new_data: Json | null;
        note: string | null;
        created_at: string;
      }>;
      ticket_handoff_reports: TableDef<{
        id: string;
        handoff_id: string;
        ticket_id: string;
        reporter_name: string | null;
        status: string;
        summary: string | null;
        attachments: Json | null;
        created_at: string;
      }>;
      ticket_handoffs: TableDef<{
        id: string;
        ticket_id: string;
        token: string;
        secure_pin: string;
        status: string;
        target_name: string | null;
        note: string | null;
        claimed_by_name: string | null;
        claimed_at: string | null;
        expires_at: string;
        created_by: string | null;
        created_at: string;
      }>;
      ticket_issue_types: TableDef<{
        id: string;
        project_id: string | null;
        name: string;
        is_active: boolean | null;
        created_at: string | null;
      }>;
      ticket_logs: TableDef<{
        id: string;
        ticket_id: string;
        performer_id: string | null;
        from_user_id: string | null;
        to_user_id: string | null;
        action_type: string;
        from_status: string | null;
        to_status: string | null;
        note: string | null;
        metadata: Json | null;
        created_at: string;
      }>;
      ticket_modules: TableDef<{
        id: string;
        project_id: string | null;
        name: string;
        is_active: boolean | null;
        created_at: string | null;
      }>;
      ticket_subject_types: TableDef<{
        id: string;
        project_id: string | null;
        name: string;
        is_active: boolean | null;
        created_at: string | null;
      }>;
      ticket_verifications: TableDef<{
        id: string;
        ticket_id: string;
        handoff_id: string | null;
        verifier_id: string | null;
        decision: string;
        note: string | null;
        created_at: string;
      }>;
      tickets: TableDef<{
        id: string;
        ticket_no: string;
        project_id: string | null;
        organization_id: string | null;
        current_department_id: string | null;
        customer_id: string | null;
        assigned_agent_id: string | null;
        subject: string;
        description: string | null;
        status: string;
        priority: string;
        module: string | null;
        issue_type: string | null;
        impact_level: 'major' | 'minor' | null;
        impact_description: string | null;
        workgroup_category: string | null;
        resolution_summary: string | null;
        escalation_token: string | null;
        attachments: Json | null;
        sla_due_at: string | null;
        resolved_at: string | null;
        closed_at: string | null;
        created_at: string;
        updated_at: string | null;
      }>;
    };
    Views: Record<string, never>;
    Functions: {
      claim_pending_outbox_events: {
        Args: { p_limit?: number };
        Returns: Array<Database['public']['Tables']['outbox_events']['Row']>;
      };
      reclaim_stuck_outbox_events: {
        Args: { p_stuck_seconds?: number };
        Returns: number;
      };
      configure_outbox_sweep_cron: {
        Args: { p_endpoint_url: string; p_cron_secret: string; p_schedule?: string };
        Returns: Json;
      };
      claim_ticket_secure: {
        Args: { p_ticket_id: string; p_agent_id: string };
        Returns: Json;
      };
      transition_ticket_status_atomic: {
        Args: {
          p_ticket_id: string;
          p_to_status: string;
          p_performer_id?: string | null;
          p_action_type?: string;
          p_note?: string | null;
          p_resolution_summary?: string | null;
          p_module?: string | null;
          p_issue_type?: string | null;
          p_to_user_id?: string | null;
          p_close_conversation_id?: string | null;
        };
        Returns: Json;
      };
      get_analytics_dashboard_v2: {
        Args: {
          start_date: string;
          end_date: string;
          p_project_ids?: string[] | null;
        };
        Returns: Json;
      };
      get_dashboard_summary: {
        Args: {
          p_from: string;
          p_to: string;
          p_organization_id?: string | null;
          p_module?: string | null;
          p_issue_type?: string | null;
          p_project_ids?: string[] | null;
        };
        Returns: Json;
      };
      get_conversation_id_by_ticket_id: {
        Args: { p_ticket_id: string };
        Returns: string | null;
      };
      get_ticket_detail_bundle: {
        Args: { p_ticket_id: string };
        Returns: Json;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

export type Tables<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Row'];
export type TablesInsert<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Insert'];
export type TablesUpdate<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Update'];
export type DbFunctions<T extends keyof Database['public']['Functions']> =
  Database['public']['Functions'][T];
