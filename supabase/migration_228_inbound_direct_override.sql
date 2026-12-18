-- Migration 228: Supreme Tab > Inbound List - move a line between the Warehouse 01 table and the Loading direct table by hand.
-- null = automatic (any warehouse other than 01 is loading direct); true = always loading direct; false = always the main table.
alter table daily_inbound_rows add column if not exists direct_override boolean;
