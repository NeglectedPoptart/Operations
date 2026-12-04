-- Local freight (Freight Rates > Local Freight): what each local carrier charges for each truck size, typed in by the
-- buyer for our records. One row per carrier per truck size; "no_truck" means the carrier doesn't have that truck (no price).
create table if not exists local_freight_costs (
  id uuid primary key default gen_random_uuid(),
  broker_id uuid not null references brokers(id) on delete cascade,
  truck_type text not null check (truck_type in ('bobtail', 'med', 'semi')),
  price numeric,
  no_truck boolean not null default false,
  updated_by text,
  updated_at timestamptz not null default now(),
  unique (broker_id, truck_type)
);

-- Every change, so the history of a carrier's prices is kept.
create table if not exists local_freight_cost_log (
  id uuid primary key default gen_random_uuid(),
  broker_id uuid not null references brokers(id) on delete cascade,
  truck_type text not null check (truck_type in ('bobtail', 'med', 'semi')),
  price numeric,
  no_truck boolean not null default false,
  changed_by text,
  changed_at timestamptz not null default now()
);
create index if not exists local_freight_cost_log_broker_idx on local_freight_cost_log (broker_id, changed_at desc);

alter table local_freight_costs enable row level security;
alter table local_freight_cost_log enable row level security;

drop policy if exists "authenticated full access" on local_freight_costs;
create policy "authenticated full access" on local_freight_costs
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
drop policy if exists "authenticated full access" on local_freight_cost_log;
create policy "authenticated full access" on local_freight_cost_log
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- Outside (Broker/Carrier) logins get nothing from these tables (same rule as migration 180).
drop policy if exists "no carrier access" on public.local_freight_costs;
create policy "no carrier access" on public.local_freight_costs as restrictive for all to authenticated
  using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
drop policy if exists "no carrier access" on public.local_freight_cost_log;
create policy "no carrier access" on public.local_freight_cost_log as restrictive for all to authenticated
  using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
