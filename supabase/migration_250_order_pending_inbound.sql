-- Migration 250: mark an order Pending on the In/Out List and link the inbound(s) it is waiting on. Safe to re-run.
-- pending_on: null = not pending, [] = pending with nothing linked yet, otherwise [{doc, ref, label}].
alter table daily_order_rows add column if not exists pending_on jsonb;
alter table erp_order_rows add column if not exists pending_on jsonb;
