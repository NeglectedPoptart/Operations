-- Migration 209: a load's Source City is only the lane; every load lists its own pickups.
--
-- Before, a load's Source City counted as its first pickup (unless "Buying from vendors" was ticked), with extra
-- pickups listed below it. Now the Source City is always just the lane and the pickups are the load's own list.
-- This turns each old "Source City is the first pickup" load into a real first pickup (location = the Source City,
-- the existing pickups move down one) and switches the flag off everywhere.
--
-- Safe to re-run: a load is only converted while its flag is still on.

update load_pickups p
set position = p.position + 1
from loads l
where l.id = p.load_id and l.source_is_pickup is not false and l.source is not null and btrim(l.source) <> '';

insert into load_pickups (load_id, position, location)
select id, 1, source
from loads
where source_is_pickup is not false and source is not null and btrim(source) <> '';

update loads set source_is_pickup = false where source_is_pickup is not false;

alter table loads alter column source_is_pickup set default false;
