-- Migration 240: sales terms, charges, per-line notes and printable documents on sales orders.
-- Database > Charges and Database > Warehouses (with what each warehouse charges us), and addresses on customers.

create table if not exists warehouses (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  address text,
  phone text,
  fax text,
  directions text,
  hours text,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists charge_types (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  -- flat: shows on the confirmation / invoice as its own line. net: taken out of the delivered price, per case.
  method text not null default 'flat' check (method in ('flat', 'net')),
  -- what the quantity counts
  basis text not null default 'each' check (basis in ('each', 'case', 'pallet')),
  price numeric not null default 0,
  cost numeric not null default 0,
  needs_vendor boolean not null default true,
  -- set on the charges HOPS adds by itself
  code text unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists warehouse_charge_prices (
  warehouse_id uuid not null references warehouses (id) on delete cascade,
  charge_type_id uuid not null references charge_types (id) on delete cascade,
  cost numeric not null,
  id uuid not null default gen_random_uuid(),
  primary key (warehouse_id, charge_type_id)
);

create table if not exists sr_so_charges (
  id uuid primary key default gen_random_uuid(),
  so_id uuid not null references sr_sales_orders (id) on delete cascade,
  position int not null default 1,
  charge_type_id uuid references charge_types (id) on delete set null,
  name text not null,
  method text not null check (method in ('flat', 'net')),
  qty numeric not null default 1,
  price numeric not null default 0,
  vendor text,
  cost numeric not null default 0,
  auto_key text,
  -- order line positions a net charge comes out of (null = all of them)
  applies_to jsonb,
  created_at timestamptz not null default now()
);
create index if not exists sr_so_charges_so_idx on sr_so_charges (so_id);

alter table sr_sales_orders add column if not exists db_customer_id uuid references customers (id) on delete set null;
alter table sr_sales_orders add column if not exists warehouse_id uuid references warehouses (id) on delete set null;
alter table sr_sales_orders add column if not exists salesperson text;
alter table sr_sales_orders add column if not exists buyer text;
alter table sr_sales_orders add column if not exists pay_terms text;
alter table sr_sales_orders add column if not exists ship_to text;
alter table sr_sales_orders add column if not exists sales_terms text not null default 'fob';
alter table sr_sales_orders add column if not exists delivery_type text;
alter table sr_sales_orders add column if not exists delivery_date date;
alter table sr_sales_orders add column if not exists delivery_time text;
alter table sr_sales_orders add column if not exists freight_vendor text;
alter table sr_sales_orders add column if not exists freight_cost numeric;
alter table sr_sales_orders add column if not exists temp_recorder text;
alter table sr_sales_orders add column if not exists bags jsonb;
alter table sr_sales_orders add column if not exists order_notes jsonb not null default '[]'::jsonb;
alter table sr_sales_orders add column if not exists shipping jsonb not null default '{}'::jsonb;

alter table customers add column if not exists bill_address text;
alter table customers add column if not exists ship_address text;
alter table customers add column if not exists buyer text;

do $$
declare t text;
begin
  foreach t in array array['warehouses', 'charge_types', 'warehouse_charge_prices', 'sr_so_charges'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "staff full access" on %I', t);
    execute format('create policy "staff full access" on %I for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()))', t);
    execute format('drop policy if exists "no carrier access" on %I', t);
    execute format('create policy "no carrier access" on %I as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()))', t);
  end loop;
end $$;

insert into warehouses (name, address, phone, hours, is_default) values
  ('Envision', E'1400 W Hi-Line Rd\nPharr TX 78577, USA', '(956) 783-0088', E'LAST CHECK-IN TIMES:\nMonday - Friday: 8:30pm\nSaturday: 4:30pm\nSunday: CLOSED', true)
on conflict (name) do nothing;

insert into charge_types (name, method, basis, price, cost, needs_vendor, code) values
  ('Temp Recorder - GPS', 'flat', 'each', 50, 0, false, 'temp_gps'),
  ('Temp Recorder - Non GPS', 'flat', 'each', 25, 0, false, 'temp_nongps'),
  ('Bags', 'flat', 'pallet', 15, 10, true, 'bags'),
  ('Freight', 'net', 'case', 0, 0, true, 'freight'),
  ('Restack', 'flat', 'pallet', 0, 0, true, 'restack'),
  ('Rearrange', 'flat', 'each', 0, 0, true, 'rearrange'),
  ('Overtime', 'flat', 'each', 0, 0, true, 'overtime')
on conflict (name) do nothing;

insert into warehouse_charge_prices (warehouse_id, charge_type_id, cost)
select w.id, c.id, 10 from warehouses w, charge_types c where w.name = 'Envision' and c.code = 'bags'
on conflict do nothing;

select attach_change_log();
