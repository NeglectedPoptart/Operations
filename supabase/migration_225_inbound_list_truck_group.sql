-- Migration 225: Supreme Tab > Inbound List - lines that arrive on the same truck share a truck number (billing is per truck).
alter table daily_inbound_rows add column if not exists truck_group integer;
