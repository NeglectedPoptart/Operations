-- Migration 246: which pallet goes in which spot on a shared truck.
alter table sr_trucks add column if not exists load_plan jsonb;
