-- Migration 213: when the carrier's latest update came in.
-- loads.eta_note holds the latest carrier location/ETA update (typed in, or read from a carrier
-- reply by the HOPS agent). eta_note_at stamps when it last changed, so the On the Road list can
-- show "Received 12/10 9:14am". A trigger sets it, so every way of changing the note is covered.
-- Existing loads with a note are stamped with their last-updated time.
--
-- Safe to re-run.

alter table loads add column if not exists eta_note_at timestamptz;

create or replace function set_loads_eta_note_at() returns trigger as $$
begin
  if new.eta_note is distinct from old.eta_note then
    new.eta_note_at := case when nullif(trim(coalesce(new.eta_note, '')), '') is null then null else now() end;
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists loads_set_eta_note_at on loads;
create trigger loads_set_eta_note_at
  before update on loads
  for each row execute function set_loads_eta_note_at();

update loads set eta_note_at = updated_at where eta_note_at is null and nullif(trim(coalesce(eta_note, '')), '') is not null;
