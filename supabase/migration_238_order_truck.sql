-- Migration 238: In/Out List > Orders - orders that ship on the same truck share a truck number (like inbounds, migration 225).
alter table daily_order_rows add column if not exists truck_group integer;
