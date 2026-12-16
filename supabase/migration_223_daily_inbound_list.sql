-- Migration 223: Supreme Tab > Inbound List - a copy of the day's iSolve inbound grid (Mexico and local), pasted as a screenshot.
-- Every cell is kept as text exactly as printed. Each row can be marked black (not coming), yellow (inbound) or green (arrived)
-- and carries a note. Pasting the day again replaces the rows but keeps the marks and notes of lines that are still on the list.
create table if not exists daily_inbound_rows (
  id uuid primary key default gen_random_uuid(),
  list_date date not null,
  position integer not null default 0,
  whse text,
  type text,
  document text,
  truck_ref text,
  sender text,
  name text,
  from_place text,
  shipped text,
  rec_date text,
  status text,
  eta text,
  qty text,
  pallets text,
  checkin_status text,
  tg text,
  mark text not null default 'none' check (mark in ('none', 'black', 'yellow', 'green')),
  note text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists daily_inbound_rows_date_idx on daily_inbound_rows (list_date, position);

drop trigger if exists daily_inbound_rows_set_updated_at on daily_inbound_rows;
create trigger daily_inbound_rows_set_updated_at
  before update on daily_inbound_rows
  for each row execute function set_updated_at();

alter table daily_inbound_rows enable row level security;
drop policy if exists "staff full access" on daily_inbound_rows;
create policy "staff full access" on daily_inbound_rows
  for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
drop policy if exists "no carrier access" on daily_inbound_rows;
create policy "no carrier access" on daily_inbound_rows
  as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
