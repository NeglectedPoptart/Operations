-- Migration 179: priority lanes (Logistics > Freight Rates).
--
-- A lane marked priority shows highlighted on the Freight Rates grid and on the carriers' Broker Rate Entry
-- screen, so carriers know to focus on better rates there. Safe to re-run.

alter table lanes add column if not exists priority boolean not null default false;
