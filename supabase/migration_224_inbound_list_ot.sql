-- Migration 224: Supreme Tab > Inbound List - mark a line "OT required" (shown circled in red, on top of its colour).
alter table daily_inbound_rows add column if not exists ot_required boolean not null default false;
