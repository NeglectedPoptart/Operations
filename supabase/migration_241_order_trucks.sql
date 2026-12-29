-- Migration 241: several orders on one truck, pallets per order line, freight split by pallet and the dispatch charge.

create table if not exists sr_trucks (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity,
  total_freight numeric not null default 0,
  created_at timestamptz not null default now()
);

alter table sr_sales_orders add column if not exists truck_id uuid references sr_trucks (id) on delete set null;
alter table sr_sales_orders add column if not exists drop_no int;
alter table sr_so_lines add column if not exists pallets numeric;
alter table sr_so_charges add column if not exists split text not null default 'cases';

alter table sr_trucks enable row level security;
drop policy if exists "staff full access" on sr_trucks;
create policy "staff full access" on sr_trucks for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
drop policy if exists "no carrier access" on sr_trucks;
create policy "no carrier access" on sr_trucks as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));

insert into charge_types (name, method, basis, price, cost, needs_vendor, code) values
  ('Dispatch', 'net', 'each', 27.5, 0, false, 'dispatch')
on conflict (name) do nothing;

select attach_change_log();
