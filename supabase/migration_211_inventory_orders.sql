-- Migration 211: sales orders created from Inventory, with the specific lots on each order line.
--
-- sr_so_line_lots: which lot(s) a sales-order line takes product from, and how many cases from each
-- (1000 cs of Red XLG on one line may be 1000 from one lot or 200 from each of five lots).
-- Shipping takes these lots first, then the oldest lots for anything not assigned.
-- Also adds the customer's PO number to a sales order.
--
-- Run migration 071 first. Safe to re-run.

alter table sr_sales_orders add column if not exists customer_po text;

create table if not exists sr_so_line_lots (
  id uuid primary key default gen_random_uuid(),
  so_line_id uuid not null references sr_so_lines (id) on delete cascade,
  lot_id uuid not null references sr_inventory_lots (id) on delete cascade,
  qty numeric not null check (qty > 0),
  created_at timestamptz not null default now()
);
create index if not exists sr_so_line_lots_line_idx on sr_so_line_lots (so_line_id);
create index if not exists sr_so_line_lots_lot_idx on sr_so_line_lots (lot_id);

alter table sr_so_line_lots enable row level security;
drop policy if exists "staff full access" on sr_so_line_lots;
create policy "staff full access" on sr_so_line_lots for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
drop policy if exists "no carrier access" on sr_so_line_lots;
create policy "no carrier access" on sr_so_line_lots as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
