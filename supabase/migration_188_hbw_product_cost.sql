-- Migration 188: Accounting > HBW - the cost of the product on purchase-order (PUR) lines of the HB -> HBW ledger.
-- (On the HBW -> HBI ledger the cost is the existing unit_price column.) Safe to re-run.
alter table hbw_lines add column if not exists product_cost numeric(12, 4);
