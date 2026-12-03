-- Contract trucks: a list of freight contracts (name, flat price per load, details) and a link from a load.
-- A load marked as a contract takes the contract's price and the price is locked on the load.
create table if not exists load_contracts (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  rate numeric,
  details text,
  active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table load_contracts enable row level security;

drop policy if exists "authenticated full access" on load_contracts;
create policy "authenticated full access" on load_contracts
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- Outside (Broker/Carrier) logins get nothing from this table (same rule as migration 180).
drop policy if exists "no carrier access" on public.load_contracts;
create policy "no carrier access" on public.load_contracts as restrictive for all to authenticated
  using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));

-- contract_name is a copy so every load list can show the badge without a join.
alter table loads add column if not exists contract_id uuid references load_contracts(id) on delete set null;
alter table loads add column if not exists contract_name text;
