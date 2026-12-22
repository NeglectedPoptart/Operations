-- Migration 236: age of product on Cold Inventory.
-- The date each line came into storage, worked out from the report's "Days In Storage" row, so the
-- age keeps counting up between reports.
-- Safe to re-run.

alter table cold_inventory_items add column if not exists received_date date;
