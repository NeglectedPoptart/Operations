-- Migration 233: Orders list - mark an order as shipped (it moves to a Shipped list at the bottom).
-- The green circle now means Ready instead.
alter table daily_order_rows add column if not exists shipped boolean not null default false;
