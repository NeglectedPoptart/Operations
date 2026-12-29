-- Puts back the 12/28 orders list (lines, marks and notes) that a failed screenshot paste removed.
-- Taken from Change History. It only adds lines that are missing, so running it twice does nothing extra.
with gone as (
  select changes, at from change_log
  where table_name = 'daily_order_rows' and action = 'DELETE' and changes ->> 'list_date' = '2026-12-28'
), wipe as (
  -- the last time several lines came out at once
  select at from gone group by at having count(*) > 1 order by at desc limit 1
)
insert into daily_order_rows
select (jsonb_populate_record(null::daily_order_rows, g.changes || jsonb_build_object('created_at', now(), 'updated_at', now()))).*
from gone g join wipe w on w.at = g.at
where not exists (
  select 1 from daily_order_rows r where r.list_date = '2026-12-28' and r.order_no is not distinct from (g.changes ->> 'order_no')
);

select count(*) as orders_on_12_28, count(note) as with_notes from daily_order_rows where list_date = '2026-12-28';
