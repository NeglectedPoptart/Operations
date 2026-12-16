-- Migration 226: Supreme Tab > Inbound List > Orders tab - a copy of the day's iSolve orders grid, pasted as a screenshot.
-- Every cell is kept as text exactly as printed. Each row can be marked black / yellow / green, flagged OT required, and carry a note.
-- Pasting the day again replaces the rows but keeps the marks and notes of orders that are still on the list.
create table if not exists daily_order_rows (
  id uuid primary key default gen_random_uuid(),
  list_date date not null,
  position integer not null default 0,
  wh text,
  order_no text,
  inst text,
  po text,
  customer text,
  name text,
  rank text,
  slsp text,
  terms text,
  orig_ship text,
  ship_to text,
  status text,
  truck_load text,
  truck_id text,
  eta text,
  door text,
  order_type text,
  qty text,
  pallets text,
  mark text not null default 'none' check (mark in ('none', 'black', 'yellow', 'green')),
  ot_required boolean not null default false,
  note text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists daily_order_rows_date_idx on daily_order_rows (list_date, position);

drop trigger if exists daily_order_rows_set_updated_at on daily_order_rows;
create trigger daily_order_rows_set_updated_at
  before update on daily_order_rows
  for each row execute function set_updated_at();

alter table daily_order_rows enable row level security;
drop policy if exists "staff full access" on daily_order_rows;
create policy "staff full access" on daily_order_rows
  for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
drop policy if exists "no carrier access" on daily_order_rows;
create policy "no carrier access" on daily_order_rows
  as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
