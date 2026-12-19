-- Migration 232: Inbound List - mark a Loading direct line as shipped (it moves to a Shipped list at the bottom).
alter table daily_inbound_rows add column if not exists direct_shipped boolean not null default false;
