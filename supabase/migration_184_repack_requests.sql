-- Migration 184: Repack Requests agent (Submanagement > Agents) + Warehouse > Repacks requests.
--
-- A repack request is emailed to the warehouse ("Repack Request ... // REF 1840 // Order 0036283") with the HOP@
-- mailbox copied. HOPS reads the thread as it happens:
--   1. the request itself      -> a repack request is entered (repack #, order #, product, tags and cases, instructions)
--   2. the warehouse's price    -> "priced" ($ per case, and the job total)
--   3. your "Confirmed" reply   -> "confirmed"
-- Marking it done on Warehouse > Repacks logs it as a finished repack (the log from migration 157).
--
-- Only a HOPS login can start a request; the warehouse's replies only ever update a request that is already there.
-- Starts switched ON. Run migrations 115 (agents) and 157 (repacks) first. Safe to re-run.

create table if not exists repack_requests (
  id uuid primary key default gen_random_uuid(),
  -- the iSolve "To Repack" number (REF) and the order the repacked product loads on
  repack_no text,
  order_no text,
  product text not null default '',
  total_cases numeric,
  -- the tags being repacked: [{ tag, document, description, size, qty }]
  tags jsonb not null default '[]'::jsonb,
  instructions text,
  warehouse text,
  requested_by text,
  requested_on date not null default current_date,
  status text not null default 'requested' check (status in ('requested', 'priced', 'confirmed', 'completed', 'cancelled')),
  price_per_case numeric(10, 2),
  -- what happened, in order: [{ at, kind, by, text }]
  timeline jsonb not null default '[]'::jsonb,
  conversation_id text,
  request_message_id text,
  -- set when it is logged as a finished repack on Warehouse > Repacks
  repack_id uuid references repacks (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists repack_requests_status_idx on repack_requests (status, requested_on desc);
create index if not exists repack_requests_repack_no_idx on repack_requests (repack_no);

drop trigger if exists repack_requests_set_updated_at on repack_requests;
create trigger repack_requests_set_updated_at
  before update on repack_requests
  for each row execute function set_updated_at();

alter table repack_requests enable row level security;
drop policy if exists "staff full access" on repack_requests;
create policy "staff full access" on repack_requests
  for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
drop policy if exists "no carrier access" on repack_requests;
create policy "no carrier access" on repack_requests
  as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));

insert into agents (key, name, description, enabled, mode, interval_hours, active_start_hour, active_end_hour, config) values
  ('repack_requests', 'Repack Requests',
   'Copy the HOP@ mailbox on a repack request to the warehouse and it enters the request, the warehouse''s price and your confirmation on Warehouse > Repacks.',
   true, 'auto', 1, 0, 24,
   '{"read_replies": false}'::jsonb)
on conflict (key) do nothing;
