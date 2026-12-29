-- Migration 242: purchase orders get a warehouse and charges (local freight, in and out, restack, new pallets).
-- Charges are a cost: each line's cost price is its price plus its share of them, split by pallet.

alter table sr_purchase_orders add column if not exists warehouse text;
alter table sr_po_lines add column if not exists cost_price numeric;

create table if not exists sr_po_charges (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references sr_purchase_orders (id) on delete cascade,
  position int not null default 1,
  charge_type_id uuid references charge_types (id) on delete set null,
  name text not null,
  vendor text,
  qty numeric not null default 1,
  rate numeric not null default 0,
  auto_key text,
  created_at timestamptz not null default now()
);
create index if not exists sr_po_charges_po_idx on sr_po_charges (po_id);

alter table sr_po_charges enable row level security;
drop policy if exists "staff full access" on sr_po_charges;
create policy "staff full access" on sr_po_charges for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
drop policy if exists "no carrier access" on sr_po_charges;
create policy "no carrier access" on sr_po_charges as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));

insert into charge_types (name, method, basis, price, cost, needs_vendor, code) values
  ('Local Freight', 'flat', 'each', 0, 0, true, 'localfreight'),
  ('In and Out', 'flat', 'pallet', 0, 0, true, 'inout'),
  ('New Pallets', 'flat', 'pallet', 0, 0, true, 'newpallet')
on conflict (name) do nothing;

insert into warehouse_charge_prices (warehouse_id, charge_type_id, cost)
select w.id, c.id, v.cost
from warehouses w
join (values ('inout', 16.5), ('restack', 22)) as v (code, cost) on true
join charge_types c on c.code = v.code
where w.name = 'Envision'
on conflict (warehouse_id, charge_type_id) do update set cost = excluded.cost;

select attach_change_log();
