-- Migration 212: Cold Inventory version history.
-- One saved copy of the whole Cold Inventory list per day, so Warehouse > Cold Inventory can
-- page back and forth through earlier days (Prev Day / Next Day, like the QC Agenda).
-- A snapshot is written on every import and refreshed whenever a status or note is changed, so
-- the day's last state is what stays. The emailed reports already on file are loaded in as
-- history (lines only - the Good/Issue/Dump marks of past days were not kept).
--
-- Safe to re-run.

create table if not exists cold_inventory_snapshots (
  snapshot_date date primary key,
  items jsonb not null default '[]'::jsonb,
  items_count integer not null default 0,
  saved_at timestamptz not null default now()
);

alter table cold_inventory_snapshots enable row level security;
drop policy if exists "authenticated full access" on cold_inventory_snapshots;
create policy "authenticated full access" on cold_inventory_snapshots
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- Back-fill from the emailed reports that were applied (newest file per report date).
insert into cold_inventory_snapshots (snapshot_date, items, items_count)
select report_date,
       (select coalesce(jsonb_agg(jsonb_build_object(
                 'id', md5(report_date::text || '|' || (e->>'manifest') || '|' || (e->>'commodity') || '|' || (e->>'size')),
                 'manifest', e->>'manifest',
                 'commodity', e->>'commodity',
                 'size', e->>'size',
                 'qty', (e->>'qty')::numeric,
                 'manifest_order', coalesce((e->>'manifestOrder')::int, 0),
                 'column_order', coalesce((e->>'columnOrder')::int, 0),
                 'status', null,
                 'notes', null,
                 'carried_over', false)), '[]'::jsonb)
          from jsonb_array_elements(i.items) e),
       i.items_count
from (
  select distinct on (report_date) report_date, items, items_count
  from cold_inventory_imports
  where status = 'applied' and report_date is not null
  order by report_date, received_at desc
) i
on conflict (snapshot_date) do nothing;
