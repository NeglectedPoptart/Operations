-- Migration 208: repack requests - the OUT quantity the warehouse should stop at.
--
--   out_qty_target  cases needed OUT. Null means run all of the IN; a number means stop when that many are out.
--
-- Run migration 184 first. Safe to re-run.

alter table repack_requests add column if not exists out_qty_target numeric;
