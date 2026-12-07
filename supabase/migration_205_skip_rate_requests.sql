-- Carriers that should not get rate request emails (the weekly Monday request or an on-the-spot request from Freight
-- Rates). Set per carrier on Database > Carriers. Safe to re-run.
alter table brokers add column if not exists skip_rate_requests boolean not null default false;
