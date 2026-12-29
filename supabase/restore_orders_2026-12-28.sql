-- Puts back the 12/28 orders list (lines, marks and notes) removed by the failed paste at 6:14 PM on 12/28.
-- Taken from Change History. Safe to run twice.
-- If you already pasted again, give those lines their notes and marks back.
with gone as (
  select changes from change_log
  where table_name = 'daily_order_rows' and action = 'DELETE' and changes ->> 'list_date' = '2026-12-28'
    and at >= '2026-12-28 18:14:00-06' and at < '2026-12-28 18:15:00-06'
)
update daily_order_rows r set
  note = coalesce(r.note, g.changes ->> 'note'),
  mark = case when r.mark = 'none' then coalesce(g.changes ->> 'mark', 'none') else r.mark end,
  ot_required = r.ot_required or coalesce((g.changes ->> 'ot_required')::boolean, false),
  for_tomorrow = r.for_tomorrow or coalesce((g.changes ->> 'for_tomorrow')::boolean, false),
  shipped = r.shipped or coalesce((g.changes ->> 'shipped')::boolean, false),
  on_site = r.on_site or coalesce((g.changes ->> 'on_site')::boolean, false),
  on_site_at = coalesce(r.on_site_at, (g.changes ->> 'on_site_at')::timestamptz)
from gone g
where r.list_date = '2026-12-28' and r.order_no is not distinct from (g.changes ->> 'order_no');

-- Put back the lines that are missing.
with gone as (
  select changes from change_log
  where table_name = 'daily_order_rows' and action = 'DELETE' and changes ->> 'list_date' = '2026-12-28'
    and at >= '2026-12-28 18:14:00-06' and at < '2026-12-28 18:15:00-06'
)
insert into daily_order_rows
select (jsonb_populate_record(null::daily_order_rows, g.changes || jsonb_build_object('created_at', now(), 'updated_at', now()))).*
from gone g
where not exists (
  select 1 from daily_order_rows r where r.list_date = '2026-12-28' and r.order_no is not distinct from (g.changes ->> 'order_no')
);

select count(*) as orders_on_12_28, count(note) as with_notes from daily_order_rows where list_date = '2026-12-28';
