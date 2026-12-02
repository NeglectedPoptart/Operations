-- Migration 189: Accounting > HBW - optional Freight cost and Warehouse cost ($ for the line) on purchase-order (PUR) lines.
-- Safe to re-run.
alter table hbw_lines add column if not exists freight_cost numeric(12, 2);
alter table hbw_lines add column if not exists warehouse_cost numeric(12, 2);
