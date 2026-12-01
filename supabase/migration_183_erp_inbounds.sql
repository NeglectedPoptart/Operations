-- Migration 183: ERP inbounds (ERP > Inbounds).
--
-- One place to enter product coming in, Local or Mexican, with how it is being paid for:
--   Local   : standard (we buy it, cost known), consignment (vendor's product, paid after it sells),
--             PAS (price as sale - priced when it sells)
--   Mexican : consignment, hard_money (price agreed up front)
-- Receiving an inbound creates real inventory lots (migration 071), tagged with where they came from and the terms,
-- and marks the linked Local Inbounds / Mexico Arrivals row as arrived so nothing is entered twice.
--
-- Run migrations 021, 069 and 071 first. Safe to re-run.

create table if not exists sr_inbounds (
  id uuid primary key default gen_random_uuid(),
  origin text not null check (origin in ('local', 'mexican')),
  terms text not null check (terms in ('standard', 'consignment', 'pas', 'hard_money')),
  -- Local vendors live in sr_vendors; Mexican growers in mx_growers
  vendor_id uuid references sr_vendors (id) on delete set null,
  grower_id uuid references mx_growers (id) on delete set null,
  -- the vendor PO # (local) or manifesto (Mexican)
  reference text,
  expected_date date,
  received_date date,
  warehouse text,
  status text not null default 'expected' check (status in ('expected', 'partial', 'received', 'cancelled')),
  notes text,
  linked_local_inbound_id uuid references local_inbounds (id) on delete set null,
  linked_mx_arrival_id uuid references mx_arrivals (id) on delete set null,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- the terms have to belong to the origin
  constraint sr_inbounds_terms_origin check (
    (origin = 'local' and terms in ('standard', 'consignment', 'pas'))
    or (origin = 'mexican' and terms in ('consignment', 'hard_money'))
  )
);
create index if not exists sr_inbounds_status_idx on sr_inbounds (status, created_at desc);

create table if not exists sr_inbound_lines (
  id uuid primary key default gen_random_uuid(),
  inbound_id uuid not null references sr_inbounds (id) on delete cascade,
  position int not null default 1,
  item_id uuid references sr_items (id) on delete set null,
  qty_expected numeric,
  -- only for standard / hard money; consignment and PAS are priced later
  unit_cost numeric,
  qty_received numeric not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists sr_inbound_lines_inbound_idx on sr_inbound_lines (inbound_id);

alter table sr_inventory_lots add column if not exists inbound_id uuid references sr_inbounds (id) on delete set null;
alter table sr_inventory_lots add column if not exists origin text;
alter table sr_inventory_lots add column if not exists terms text;

do $$
declare t text;
begin
  foreach t in array array['sr_inbounds', 'sr_inbound_lines'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "staff full access" on %I', t);
    execute format('create policy "staff full access" on %I for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()))', t);
    execute format('drop policy if exists "no carrier access" on %I', t);
    execute format('create policy "no carrier access" on %I as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()))', t);
  end loop;
end $$;
