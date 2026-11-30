-- Migration 181: load rejections (Logistics > List).
--
-- When a customer rejects all or part of a delivery and the freight is sent on to someone else, the load records it:
-- which drop was rejected, what and why, and the new order it was redelivered under (added to the load as another
-- drop, with its own Delivery BOL). Charges for the rejection / redelivery are ordinary load charges (migration 155).
--
-- Run migrations 049, 155 and 172 first. Safe to re-run.

create table if not exists load_rejections (
  id uuid primary key default gen_random_uuid(),
  load_id uuid not null references loads (id) on delete cascade,
  -- the drop that rejected it, and the new drop it was redelivered on (both kept even if a drop is later removed)
  stop_id uuid references load_stops (id) on delete set null,
  redelivery_stop_id uuid references load_stops (id) on delete set null,
  rejected_customer text,
  rejected_order text,
  -- what was rejected ("6 of 22 pallets") and why
  what text,
  reason text,
  rejected_on date not null default current_date,
  redelivery_customer text,
  redelivery_order text,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists load_rejections_load_idx on load_rejections (load_id);

alter table load_rejections enable row level security;
drop policy if exists "staff full access" on load_rejections;
create policy "staff full access" on load_rejections
  for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
drop policy if exists "no carrier access" on load_rejections;
create policy "no carrier access" on load_rejections
  as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
