-- Migration 218: replacing the carrier on a load (the truck fell out and a different carrier recovers it).
-- The old carrier's rate confirmation, signed copy, PODs and charge requests are ARCHIVED on the load: staff still see them,
-- but nothing archived is ever shown to the new carrier. loads.replaced_carriers keeps who it was, the rate and why.
alter table load_documents add column if not exists archived_at timestamptz;
alter table load_documents add column if not exists archived_note text;
alter table broker_charge_requests add column if not exists archived_at timestamptz;
alter table loads add column if not exists replaced_carriers jsonb not null default '[]'::jsonb;
