-- Migration 227: Supreme Tab > Inbound List (Inbounds + Orders tabs) - mark a line "For tomorrow"; it moves to a table at the bottom of the page.
alter table daily_inbound_rows add column if not exists for_tomorrow boolean not null default false;
alter table daily_order_rows add column if not exists for_tomorrow boolean not null default false;
