-- Migration 248: move an order to the Loading direct table by hand (true), back to the main list (false),
-- or leave it to its warehouse (null).
alter table daily_order_rows add column if not exists direct_override boolean;
alter table erp_order_rows add column if not exists direct_override boolean;
