-- Migration 231: Inbound List - mark a line as needed (true) or not needed (false) that day. null = not marked.
alter table daily_inbound_rows add column if not exists need_today boolean;
