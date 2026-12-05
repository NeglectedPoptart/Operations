-- Migration 198: Carrier profiles (Logistics > Carriers) and the weekly Statement Requests agent.
--
-- The carrier (brokers table) gets a full profile: a broker contact and an accounting contact (name, phone, email),
-- where the carrier is located and where payments go, MC and DOT numbers, payment terms and notes. The broker
-- contact's email is the same "follow-up email" the agents already use (Submanagement > Agents > Carrier emails), so
-- nothing that emails carriers changes. Safe to re-run.

alter table brokers add column if not exists broker_contact_name text;
alter table brokers add column if not exists broker_contact_phone text;
-- Accounting contact: where statement requests go. Several addresses can be comma separated.
alter table brokers add column if not exists accounting_contact_name text;
alter table brokers add column if not exists accounting_contact_email text;
alter table brokers add column if not exists accounting_contact_phone text;

alter table brokers add column if not exists location_address text;
alter table brokers add column if not exists location_city text;
alter table brokers add column if not exists location_state text;
alter table brokers add column if not exists location_zip text;

-- Where we send payments (billing / remit-to address).
alter table brokers add column if not exists billing_address text;
alter table brokers add column if not exists billing_city text;
alter table brokers add column if not exists billing_state text;
alter table brokers add column if not exists billing_zip text;

alter table brokers add column if not exists mc_number text;
alter table brokers add column if not exists dot_number text;
alter table brokers add column if not exists payment_terms text;
alter table brokers add column if not exists profile_notes text;

-- Statement requests: one row per carrier per round. A round starts on a Monday morning and keeps going every
-- weekday until the carrier's statement arrives.
create table if not exists statement_requests (
  id uuid primary key default gen_random_uuid(),
  broker_id uuid not null references brokers(id) on delete cascade,
  round_start date not null,
  sends integer not null default 0,
  first_sent_at timestamptz,
  last_sent_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (broker_id, round_start)
);

alter table statement_requests enable row level security;
drop policy if exists "authenticated full access" on statement_requests;
create policy "authenticated full access" on statement_requests
  for all to authenticated using (true) with check (true);

insert into agents (key, name, description, enabled, mode, interval_hours, active_start_hour, active_end_hour, config) values
  ('statement_requests', 'Statement Requests',
   'Every Monday morning asks each carrier''s accounting contact for their statement, and keeps asking until it arrives.',
   false, 'auto', 24, 0, 24,
   '{"read_replies": false, "window_start": "07:00", "window_end": "18:00", "repeat_minutes": 120}'::jsonb)
on conflict (key) do nothing;
