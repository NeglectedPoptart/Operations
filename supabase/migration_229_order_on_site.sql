-- Migration 229: Supreme Tab > Inbound List > Orders - mark that the truck for an order is on site (and when).
alter table daily_order_rows add column if not exists on_site boolean not null default false;
alter table daily_order_rows add column if not exists on_site_at timestamptz;
