-- Cancel truck (Logistics > List): cancel a load without deleting it, with whose end it fell through on and a note.
-- A canceled load keeps its details, sits under the new Canceled tab, and can be reinstated. Safe to re-run.

-- loads.status only allowed three values; add 'canceled' (drops whichever check lists the old values).
do $$
declare
  r record;
begin
  for r in
    select conname from pg_constraint
    where conrelid = 'loads'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%pending_to_load%'
  loop
    execute format('alter table loads drop constraint %I', r.conname);
  end loop;
end $$;

alter table loads
  add constraint loads_status_check check (status in ('pending_to_load', 'on_the_road', 'complete', 'canceled'));

alter table loads add column if not exists canceled_at timestamptz;
alter table loads add column if not exists canceled_by text;
-- 'us' = canceled on our end, 'carrier' = canceled on the carrier's end.
alter table loads add column if not exists cancel_reason text check (cancel_reason in ('us', 'carrier'));
alter table loads add column if not exists cancel_note text;
-- The stage it was in, so Reinstate can put it back.
alter table loads add column if not exists canceled_from_status text;
