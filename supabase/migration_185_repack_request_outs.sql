-- Migration 185: repack requests - name, OUT quantities (kept per tag in the tags JSON), notes and materials used.
--
--   name       what this repack is called ("Dump decay / repack") - asked for when the price is saved
--   out_notes  notes added when the repack is finished
--   materials  what was used up: [{ itemId, qty }] - items from Repack Inventory, taken off the shelf when the repack is logged
--
-- Run migration 184 first. Safe to re-run.

alter table repack_requests add column if not exists name text;
alter table repack_requests add column if not exists out_notes text;
alter table repack_requests add column if not exists materials jsonb not null default '[]'::jsonb;
