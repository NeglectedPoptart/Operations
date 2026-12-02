-- Migration 187: Accounting > HBW - the HB / HBW / HBI profit-split ledgers (replaces the "HB-HBW 2026.xlsx" workbook).
--
-- Two ledgers in one table (hbw_lines.ledger):
--   'hb'   what HB sells to HBW   (the monthly tabs: gross profit = 10% of the sale, split 40% HB / 60% HBW, HBW invoiced the rest)
--   'hbi'  what HBW sells to HBI  (the "HBW-HBI" tab: split 40% HBW / 60% HBI)
-- Only the entered values are stored; totals, profit splits and invoice amounts are worked out on the page, so a fix
-- to one cell fixes every number that depends on it.
--
-- hbw_rates is the "Commodity Formulas" sheet: per-case Customs / QC / Admin / In & Out by commodity, used to
-- pre-fill the fees on a new line (they stay editable on the line).
-- Safe to re-run.

create table if not exists hbw_lines (
  id uuid primary key default gen_random_uuid(),
  ledger text not null check (ledger in ('hb', 'hbi')),
  status text not null default 'active' check (status in ('active', 'void', 'freight_only')),
  -- hb: HB Sale Order#            hbi: HBW Sale Order#
  order_ref text,
  -- HBW Purchase Order# (both ledgers)
  po_ref text,
  -- hb: HBW Sales Order #         hbi: HBI Purchase Order#
  so_ref text,
  -- hbi: HBI Sales Order #
  so2_ref text,
  sale_date date,
  cases numeric,
  commodity text not null default '',
  -- which row of hbw_rates the fees come from (hb ledger)
  rate_group text,
  -- 'Grower' or 'PUR'
  source text not null default 'Grower',
  -- hb: HBW Sales Price           hbi: HBI FOB Sales Price
  price numeric(12, 4),
  -- hb ledger fees ($ for the line)
  customs numeric(12, 2),
  qc numeric(12, 2),
  admin numeric(12, 2),
  in_out numeric(12, 2),
  temp_recorder numeric(12, 2),
  other_expenses numeric(12, 2),
  -- hbi ledger
  unit_price numeric(12, 4),
  additional_charges numeric(12, 2),
  cooling_carton boolean,
  notes text,
  imported_from text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists hbw_lines_ledger_date_idx on hbw_lines (ledger, sale_date desc);
create index if not exists hbw_lines_order_idx on hbw_lines (ledger, order_ref);

drop trigger if exists hbw_lines_set_updated_at on hbw_lines;
create trigger hbw_lines_set_updated_at
  before update on hbw_lines
  for each row execute function set_updated_at();

create table if not exists hbw_rates (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  position int not null default 0,
  customs numeric(8, 4) not null default 0,
  qc numeric(8, 4) not null default 0,
  admin numeric(8, 4) not null default 0,
  in_out numeric(8, 4) not null default 0
);

insert into hbw_rates (name, position, customs, qc, admin, in_out) values
  ('Bell Peppers 11lbs', 1, 0.12, 0.04, 0.25, 0.17),
  ('Bell Peppers 25lbs', 2, 0.12, 0.04, 0.25, 0.30),
  ('Broccoli', 3, 0.20, 0.055, 0.25, 0.30),
  ('Carrots', 4, 0.32, 0.09, 0.25, 0.34),
  ('Cauliflower', 5, 0.20, 0.055, 0.25, 0.30),
  ('Celery', 6, 0.33, 0.09, 0.25, 0.53),
  ('Cilantro', 7, 0.20, 0.055, 0.25, 0.30),
  ('Cucumbers', 8, 0.27, 0.07, 0.25, 0.42),
  ('Lettuce', 9, 0.29, 0.08, 0.25, 0.43)
on conflict (name) do nothing;

alter table hbw_lines enable row level security;
drop policy if exists "staff full access" on hbw_lines;
create policy "staff full access" on hbw_lines
  for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
drop policy if exists "no carrier access" on hbw_lines;
create policy "no carrier access" on hbw_lines
  as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));

alter table hbw_rates enable row level security;
drop policy if exists "staff full access" on hbw_rates;
create policy "staff full access" on hbw_rates
  for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
drop policy if exists "no carrier access" on hbw_rates;
create policy "no carrier access" on hbw_rates
  as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
