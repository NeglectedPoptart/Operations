-- Migration 251: which warehouse a line's OT is for on the In/Out lists. Null = Envision (email), 'vita' = Vita Cold Storage
-- (WhatsApp). Safe to re-run.
alter table daily_inbound_rows add column if not exists ot_warehouse text;
alter table daily_order_rows add column if not exists ot_warehouse text;
alter table erp_inbound_rows add column if not exists ot_warehouse text;
alter table erp_order_rows add column if not exists ot_warehouse text;
