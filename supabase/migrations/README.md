# Supabase Versioned Migrations (NEO Support v3.0)

All schema changes from v3.0 onward MUST be added as timestamped SQL migrations in this directory rather than ad-hoc SQL files in `supabase/`.

## Baseline Order

1. `20260501000001_add_landing_page_column.sql`
2. `20260501000002_dashboard_performance_indexes.sql`
3. `20260515000003_performance_pack_v2.sql`
4. `20260520000004_update_dashboard_summary_rpc.sql`
5. `20260601000005_multi_project_saas_v1.sql`
6. `20261124000006_hospital_portal_phase1_v2_2.sql`
7. `20261127000007_portal_performance_indexes.sql`
8. `20261127000008_instant_load_performance_v2_3.sql`
9. `20261128000009_outbox_events_v3.sql` — Phase 1 Transactional Outbox + atomic claim RPC (`claim_pending_outbox_events`)
10. `20261128000010_hospital_shared_portal_indexes.sql` — Phase 2 Multi-Hospital shared visibility composite indexes
11. `20261128000011_ticket_state_machine_constraints.sql` — Phase 3 Atomic Ticket State Machine transition RPC (`transition_ticket_status_atomic`)
12. `20261128000012_outbox_sweep_pg_cron.sql` — v3.0.1 Outbox stuck-event reclaimer (`*/5`) & `configure_outbox_sweep_cron(...)` helper for 2-minute HTTP sweep via `pg_cron` + `pg_net`
13. `20261206000013_proactive_sla_reminders_pg_cron.sql` — `configure_sla_reminders_cron(...)` helper for 15-minute proactive SLA & stale Fix Completed LINE group reminders via `pg_cron` + `pg_net`
14. `20261207000014_ticket_numbering_config.sql` — Configurable ticket numbering (`ticket_number_configs`, `ticket_number_sequences`, and atomic `next_ticket_sequence` RPC)

## Useful Commands

```bash
# Link your Supabase project once
npx supabase link --project-ref <YOUR_PROJECT_REF>

# Mark baseline migrations already applied in production
npx supabase migration repair --status applied 20260501000001 20260501000002 20260515000003 20260520000004 20260601000005 20261124000006 20261127000007 20261127000008

# Push new migrations
npx supabase db push

# Regenerate strict TypeScript database types
npm run db:types
```
