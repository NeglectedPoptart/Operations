-- Migration 186: real warehouse names instead of codes. Everything that was "01" (or blank) is Envision.
-- Safe to re-run.
update sr_inventory_lots set warehouse = 'Envision' where warehouse is null or btrim(warehouse) in ('', '01') or lower(btrim(warehouse)) = 'unassigned';
update sr_inbounds set warehouse = 'Envision' where warehouse is null or btrim(warehouse) in ('', '01') or lower(btrim(warehouse)) = 'unassigned';
alter table sr_inventory_lots alter column warehouse set default 'Envision';
